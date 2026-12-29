import type {
  VaultItem as Key,
  SharedVaultItem,
  VaultBots,
  VaultList,
  VaultPutInput,
  VaultUpdateInput,
} from "@tangow/contracts";
import type { VaultApiAuthType, VaultEntryKind } from "@tangow/core";
import {
  keyName,
  loginSiteOrigin,
  maxVaultInstructions,
  maxVaultSites,
  vaultAuthField,
  vaultBotLabel,
  vaultFormAuth,
  vaultInstructionsChange,
  vaultItemTitle,
  vaultLoginSubtitle,
  vaultNeedsNewValue,
} from "@tangow/core";
import { radii } from "@tangow/ui-tokens";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  Group,
  GroupAction,
  InkSwitch,
  LoadFailed,
  LoadingRows,
  Row,
  useFocusedRead,
} from "../components/bot-page/kit";
import { SpokenError } from "../components/bot-page/spoken-error";
import { SegmentedPicker } from "../components/segmented-picker";
import { UserAvatar } from "../components/user-avatar";
import type { MobileBot } from "../lib/api";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { userInitials } from "../lib/inbox";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { serverMessage } from "../lib/server-error";
import { nativeTextStyle } from "../lib/typography";
import type { VaultScreen } from "../lib/vault";
import { readSpacePeople } from "../lib/vault";

type VaultBot = Pick<MobileBot, "id" | "name">;

async function readVaultBots() {
  const bots = await rpc<MobileBot[]>("bots/list");
  return bots.filter((bot) => bot.isOwner && !bot.archivedAt);
}

export default function VaultItem() {
  const { name, owner, origin, kind } = useLocalSearchParams<{
    name?: string;
    owner?: string;
    origin?: string;
    kind?: VaultEntryKind;
  }>();
  if (name === undefined) return <VaultItemScreen kind={kind} selected={null} />;
  return (
    <SavedVaultItem
      key={JSON.stringify([name, owner, origin])}
      name={name}
      owner={owner}
      origin={origin}
    />
  );
}

function SavedVaultItem({
  name,
  owner,
  origin,
}: {
  name: string;
  owner?: string;
  origin?: string;
}) {
  const styles = useThemedStyles(createVaultItemStyles);
  const { read, retry } = useFocusedRead(async () => {
    const vault = await rpc<VaultList>("vault/list");
    const selected =
      owner === undefined
        ? vault.mine.find((item) => item.name === name)
        : vault.shared.find(
            (item) => item.name === name && item.ownerName === owner && item.origin === origin,
          );
    if (!selected) throw new Error("Vault item not found");
    return selected;
  }, [name, owner, origin]);
  if (read.kind === "ready") return <VaultItemScreen selected={read.value} />;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
    </ScrollView>
  );
}

function VaultItemScreen({
  selected,
  kind,
}: {
  selected: Key | SharedVaultItem | null;
  kind?: VaultEntryKind;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createVaultItemStyles);
  const item = selected && !("ownerName" in selected) ? selected : null;
  const { read, retry } = useFocusedRead(readVaultBots, []);
  const bots = read.kind === "ready" ? read.value : null;
  const login = item ? item.auth.type === "login" : kind !== "api";
  const [allowedBots, setAllowedBots] = useState<VaultBots>(item?.bots ?? (login ? [] : "all"));
  const [botsPending, setBotsPending] = useState(false);
  const botsLabel = vaultBotLabel(allowedBots, bots, {
    all: t("All bots"),
    none: t("No bots"),
    selected: t("Selected bots"),
  });
  const [editing, setEditing] = useState(false);
  const [sites, setSites] = useState(() =>
    item ? [item.origin, ...item.otherOrigins].map((site) => new URL(site).host) : [""],
  );
  const [name, setName] = useState(item?.name ?? "");
  const [authType, setAuthType] = useState<VaultApiAuthType>(
    item && item.auth.type !== "login" ? item.auth.type : "bearer",
  );
  const [authField, setAuthField] = useState(vaultAuthField(item?.auth));
  const [value, setValue] = useState("");
  const [instructions, setInstructions] = useState(item?.instructions ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const auth = vaultFormAuth(login ? "login" : authType, authField, item?.auth);
  const [origin, ...otherOrigins] = sites.map(loginSiteOrigin);
  const validSites = Boolean(origin) && otherOrigins.every((site) => site !== null);
  const needsReplacement =
    item && origin && validSites ? vaultNeedsNewValue(item, origin, otherOrigins, auth) : false;
  const ready =
    sites.every((site) => site.trim()) &&
    (login || (name && (authType === "bearer" || authField.trim()))) &&
    ((item && !needsReplacement) || Boolean(value));
  const secretHint = needsReplacement
    ? login
      ? t("Enter the password to change websites")
      : t("Enter the key to change where or how it is sent")
    : item
      ? t("Leave blank to keep the current value")
      : login
        ? t("You will not see this password again after saving")
        : t("You will not see this key again after saving");

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace("/vault");
  }

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      close();
    } catch (cause) {
      setError(serverMessage(cause) || fallback);
      setBusy(false);
    }
  }

  async function changeBots(next: VaultBots) {
    if (busy || botsPending) return;
    if (!item) {
      setAllowedBots(next);
      return;
    }
    setBotsPending(true);
    setError(null);
    try {
      await rpc("vault/setBots", { name: item.name, bots: next });
      setAllowedBots(next);
    } catch (cause) {
      setError(serverMessage(cause) || t("Could not save"));
    } finally {
      setBotsPending(false);
    }
  }

  function save() {
    if (!ready || busy || botsPending) return;
    if (!origin || !validSites) {
      setError(t("Enter an HTTPS site address."));
      return;
    }
    const destination = {
      origin,
      otherOrigins,
      auth,
      instructions: vaultInstructionsChange(item, instructions),
    };
    setValue("");
    if (item) {
      const input: VaultUpdateInput = {
        ...destination,
        name: item.name,
        value: value || undefined,
      };
      void run(() => rpc("vault/update", input), t("Could not save"));
    } else {
      const input: VaultPutInput = {
        ...destination,
        ...(login ? {} : { name }),
        value,
        bots: allowedBots,
      };
      void run(() => rpc("vault/put", input), t("Could not save"));
    }
  }

  function remove() {
    if (!item || busy) return;
    Alert.alert(t("Remove {name}?", { name: item.name }), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Remove"),
        style: "destructive",
        onPress: () =>
          void run(() => rpc("vault/remove", { name: item.name }), t("Could not remove")),
      },
    ]);
  }

  if (selected && !editing) {
    const auth = selected.auth;
    return (
      <>
        <Stack.Screen
          options={{
            title: vaultItemTitle(selected),
            headerBackVisible: false,
            unstable_headerLeftItems: () =>
              item
                ? [
                    {
                      type: "button",
                      label: t("Edit"),
                      disabled: busy,
                      onPress: () => {
                        setError(null);
                        setEditing(true);
                      },
                    },
                  ]
                : [],
            unstable_headerRightItems: () => [
              { type: "button", label: t("Done"), variant: "done", disabled: busy, onPress: close },
            ],
          }}
        />
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.content}
          contentInsetAdjustmentBehavior="automatic"
        >
          {auth.type === "login" ? (
            <Text style={styles.subtitle}>{vaultLoginSubtitle(selected)}</Text>
          ) : null}
          <Group>
            <Row
              label={auth.type === "login" ? t("Website") : t("Site")}
              subline={new URL(selected.origin).host}
            />
            {item?.otherOrigins.map((site, index) => (
              <Row
                key={site}
                label={t("Website {number}", { number: index + 2 })}
                subline={new URL(site).host}
              />
            ))}
            {auth.type !== "login" ? (
              <Row
                label={t("Sent as")}
                subline={
                  auth.type === "bearer" ? "Bearer" : auth.type === "basic" ? "Basic" : t("Header")
                }
              />
            ) : null}
            {auth.type === "header" ? <Row label={t("Header name")} subline={auth.name} /> : null}
            {auth.type === "basic" || (auth.type === "login" && auth.username) ? (
              <Row
                label={auth.type === "login" ? t("Username or email") : t("Username")}
                subline={auth.username}
              />
            ) : null}
            <Row label={auth.type === "login" ? t("Password") : t("Key")} subline="••••••••••••" />
            <Row
              label={t("Bots")}
              subline={
                "allBots" in selected
                  ? selected.allBots
                    ? t("All bots")
                    : t("Selected bots")
                  : botsLabel
              }
              sublineLines={2}
            />
            {"ownerName" in selected ? (
              <Row label={t("Shared by")} subline={selected.ownerName} />
            ) : null}
          </Group>
          {item?.instructions ? (
            <Group label={t("Instructions")}>
              <Text style={styles.metadata}>{item.instructions}</Text>
            </Group>
          ) : null}
          <SpokenError>{error}</SpokenError>
          {item ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={remove}
              style={({ pressed }) => [styles.delete, pressed && styles.pressed]}
            >
              <Text style={styles.deleteLabel}>{t("Remove")}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </>
    );
  }

  const field = (
    label: string,
    text: string,
    onChange: (next: string) => void,
    extra: Partial<ComponentProps<typeof TextInput>> = {},
    hint?: string,
    trailing?: ReactNode,
    key?: number,
  ) => (
    <View key={key} style={styles.fieldGroup}>
      <Group label={label} trailing={trailing}>
        <View style={styles.field}>
          <TextInput
            accessibilityLabel={label}
            accessibilityHint={hint}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            value={text}
            onChangeText={onChange}
            placeholderTextColor={tokens.mutedForeground}
            style={styles.input}
            {...extra}
          />
        </View>
      </Group>
      {hint ? <Text style={styles.note}>{hint}</Text> : null}
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: item ? vaultItemTitle(item) : login ? t("New login") : t("New API key"),
          headerBackVisible: false,
          unstable_headerLeftItems: () => [
            {
              type: "button",
              label: t("Cancel"),
              variant: "plain",
              hidesSharedBackground: true,
              disabled: busy || botsPending,
              onPress: close,
            },
          ],
          unstable_headerRightItems: () => [
            {
              type: "button",
              label: t("Save"),
              variant: "done",
              disabled: busy || botsPending || !ready,
              onPress: save,
            },
          ],
        }}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {sites.map((site, index) => {
          const number = index + 1;
          return field(
            login ? (index === 0 ? t("Website") : t("Website {number}", { number })) : t("Site"),
            site,
            (next) => {
              setError(null);
              setSites(sites.map((current, position) => (position === index ? next : current)));
            },
            {
              placeholder: login
                ? index === 0
                  ? "example.com"
                  : "example.org"
                : "api.example.com",
              keyboardType: "url",
            },
            undefined,
            index > 0 ? (
              <GroupAction
                label={t("Remove")}
                accessibilityLabel={t("Remove website {number}", { number })}
                disabled={busy}
                onPress={() => setSites(sites.filter((_, position) => position !== index))}
              />
            ) : undefined,
            index,
          );
        })}
        {login && sites.length < maxVaultSites ? (
          <Group>
            <Row
              label={t("Add a website")}
              leading={<Text style={styles.addIcon}>+</Text>}
              onPress={busy ? undefined : () => setSites([...sites, ""])}
            />
          </Group>
        ) : null}
        {!login ? (
          <>
            {field(t("Name"), name, (next) => setName(keyName(next)), {
              placeholder: "example_api",
              editable: !busy && !item,
            })}
            <Group label={t("Sent as")}>
              <SegmentedPicker
                label={t("Sent as")}
                selection={authType}
                onChange={(next) => {
                  if (busy) return;
                  setAuthType(next);
                  setAuthField("");
                }}
                options={[
                  { value: "bearer", label: "Bearer" },
                  { value: "header", label: t("Header") },
                  { value: "basic", label: "Basic" },
                ]}
              />
            </Group>
          </>
        ) : null}
        {login || authType === "basic"
          ? field(
              login ? t("Username or email (Optional)") : t("Username"),
              authField,
              setAuthField,
              {
                placeholder: login ? "name@example.com" : undefined,
              },
            )
          : authType === "header"
            ? field(t("Header name"), authField, setAuthField, { placeholder: "X-Api-Key" })
            : null}
        {field(
          login ? t("Password") : t("Key"),
          value,
          setValue,
          { secureTextEntry: true, autoComplete: "off" },
          secretHint,
        )}
        {field(
          t("Instructions (Optional)"),
          instructions,
          setInstructions,
          { multiline: true, maxLength: maxVaultInstructions },
          t("Bots read this to know when to use this entry"),
        )}
        {login && allowedBots !== "all" && allowedBots.length > 0 ? (
          <Text style={styles.info}>{t("Your bots can use this login to sign in for you")}</Text>
        ) : null}
        <VaultBotPicker
          selection={allowedBots}
          allowAll={!login}
          label={botsLabel}
          bots={bots}
          failed={read.kind === "failed"}
          onRetry={retry}
          disabled={busy || botsPending}
          onChange={(next) => void changeBots(next)}
        />
        {item && !login ? <KeySharing item={item} allBots={allowedBots === "all"} /> : null}
        <SpokenError>{error}</SpokenError>
      </ScrollView>
    </>
  );
}

function VaultBotPicker({
  selection,
  allowAll,
  label,
  bots,
  failed,
  onRetry,
  disabled,
  onChange,
}: {
  selection: VaultBots;
  allowAll: boolean;
  label: string;
  bots: readonly VaultBot[] | null;
  failed: boolean;
  onRetry: () => void;
  disabled: boolean;
  onChange: (selection: VaultBots) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const selected =
    bots?.filter((bot) => selection !== "all" && selection.includes(bot.id)).map((bot) => bot.id) ??
    [];

  return (
    <Group>
      <Row
        label={t("Bots")}
        subline={label}
        chevron={open ? "down" : true}
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open && (allowAll || selection === "all") ? (
        <Row
          label={t("All bots")}
          control={
            <InkSwitch
              accessibilityLabel={t("All bots")}
              value={selection === "all"}
              disabled={disabled}
              onValueChange={(checked) => onChange(checked ? "all" : [])}
            />
          }
        />
      ) : null}
      {open && selection !== "all" ? (
        bots ? (
          bots.map((bot) => (
            <Row
              key={bot.id}
              label={bot.name}
              control={
                <InkSwitch
                  accessibilityLabel={bot.name}
                  value={selected.includes(bot.id)}
                  disabled={disabled}
                  onValueChange={(checked) =>
                    onChange(
                      checked ? [...selected, bot.id] : selected.filter((id) => id !== bot.id),
                    )
                  }
                />
              }
            />
          ))
        ) : failed ? (
          <LoadFailed onRetry={onRetry} />
        ) : (
          <LoadingRows />
        )
      ) : null}
    </Group>
  );
}

/**
 * Who the owner shares one key with; each change saves itself. "Everyone" is the owner's explicit
 * choice and also covers people who join the space later.
 */
function KeySharing({ item, allBots }: { item: Key; allBots: boolean }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createVaultItemStyles);
  const [others, setOthers] = useState<Omit<VaultScreen, "vault"> | null>(null);
  const [share, setShare] = useState({ userIds: item.userIds, space: item.space });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readSpacePeople().then(
      (read) => live && setOthers(read),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  async function save(next: typeof share) {
    const previous = share;
    setShare(next);
    setPending(true);
    setError(null);
    try {
      await rpc("vault/share", { name: item.name, ...next });
    } catch {
      setShare(previous);
      setError(t("Could not save"));
    } finally {
      setPending(false);
    }
  }

  if (!others || others.people.length === 0) return null;
  const everyone = t("Everyone in {space}", { space: others.space.name });
  return (
    <>
      <Group label={t("Shared with")}>
        <Row
          label={everyone}
          control={
            <InkSwitch
              accessibilityLabel={everyone}
              value={share.space}
              disabled={pending}
              onValueChange={(checked) => void save({ ...share, space: checked })}
            />
          }
        />
        {share.space
          ? null
          : others.people.map((member) => (
              <Row
                key={member.userId}
                leading={
                  <UserAvatar initials={userInitials(member.name)} image={member.image} size={28} />
                }
                label={member.name}
                control={
                  <InkSwitch
                    accessibilityLabel={member.name}
                    value={share.userIds.includes(member.userId)}
                    disabled={pending}
                    onValueChange={(checked) =>
                      void save({
                        ...share,
                        userIds: checked
                          ? [...share.userIds, member.userId]
                          : share.userIds.filter((id) => id !== member.userId),
                      })
                    }
                  />
                }
              />
            ))}
      </Group>
      {share.space ? (
        <Text style={styles.note}>
          {allBots
            ? t(
                "Every current and future member of {space} can use this key on its site, from their bots and yours that you can see, including webhooks and routines.",
                { space: others.space.name },
              )
            : t(
                "Current and future members of {space} can use this key on its site through the selected bots they can access.",
                { space: others.space.name },
              )}
        </Text>
      ) : share.userIds.length > 0 ? (
        <Text style={styles.note}>
          {allBots
            ? t(
                "These people can use this key on its site, from their bots and yours that you can see, including webhooks and routines.",
              )
            : t(
                "These people can use this key on its site through the selected bots they can access.",
              )}
        </Text>
      ) : null}
      <SpokenError>{error}</SpokenError>
    </>
  );
}

function createVaultItemStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: tokens.background },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 16 },
    fieldGroup: { gap: 8 },
    field: { paddingHorizontal: 16, paddingVertical: 14 },
    input: { padding: 0, color: tokens.foreground, ...nativeTextStyle("composer") },
    delete: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 16 },
    deleteLabel: { color: tokens.destructive, ...nativeTextStyle("body") },
    pressed: { opacity: 0.6 },
    subtitle: { color: tokens.mutedForeground, textAlign: "center", ...nativeTextStyle("body") },
    addIcon: { color: tokens.foreground, ...nativeTextStyle("body") },
    metadata: {
      paddingHorizontal: 16,
      paddingVertical: 14,
      color: tokens.foreground,
      ...nativeTextStyle("body"),
    },
    info: {
      borderRadius: radii.row,
      backgroundColor: tokens.muted,
      color: tokens.foreground,
      padding: 12,
      ...nativeTextStyle("meta"),
    },
    note: {
      paddingHorizontal: 16,
      color: tokens.mutedForeground,
      ...nativeTextStyle("meta", { size: 14 }),
    },
  });
}
