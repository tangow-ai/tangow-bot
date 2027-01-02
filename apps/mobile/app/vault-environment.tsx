import type { AgentSecret, Bot, VaultBots } from "@tangow/contracts";
import { AGENT_SECRET_NAME_PATTERN } from "@tangow/contracts";
import { keepHiddenVaultBots, sameVaultBots, vaultBotLabel } from "@tangow/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";
import {
  Group,
  GroupAction,
  LoadFailed,
  LoadingRows,
  useFocusedRead,
} from "../components/bot-page/kit";
import { SpokenError } from "../components/bot-page/spoken-error";
import { VaultBotPicker } from "../components/vault-bot-picker";
import { VaultField } from "../components/vault-field";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { readEnvironmentSecretEditor } from "../lib/vault";

export default function VaultEnvironmentSecret() {
  const { name } = useLocalSearchParams<{ name?: string }>();
  const styles = useThemedStyles(createStyles);
  const { read, retry } = useFocusedRead(() => readEnvironmentSecretEditor(name), [name]);
  if (read.kind === "ready") {
    return <EnvironmentSecretScreen key={read.value.item?.id ?? "new"} {...read.value} />;
  }
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
    </ScrollView>
  );
}

function EnvironmentSecretScreen({ item, bots }: { item?: AgentSecret; bots: readonly Bot[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const [name, setName] = useState(item?.name ?? "");
  const [value, setValue] = useState("");
  const [selection, setSelection] = useState<VaultBots>(item?.bots ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validName = AGENT_SECRET_NAME_PATTERN.test(name.trim());
  const changedBots = item !== undefined && !sameVaultBots(selection, item.bots);

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace("/vault");
  }

  async function save() {
    if (busy) return;
    setSubmitted(true);
    if (!validName || (!value && (!item || !changedBots))) return;
    setBusy(true);
    setError(null);
    try {
      if (!item) {
        await rpc("agentSecrets/put", { name, value, bots: selection, createOnly: true });
      } else if (value) {
        await rpc("agentSecrets/put", {
          name: item.name,
          value,
          bots: changedBots ? selection : undefined,
        });
      } else {
        await rpc("agentSecrets/setBots", { id: item.id, bots: selection });
      }
      close();
    } catch (cause) {
      if (!item && cause instanceof Error && "status" in cause && cause.status === 409) {
        Alert.alert(t("An environment secret with this name already exists."), undefined, [
          { text: t("Cancel"), style: "cancel" },
          {
            text: t("Edit existing secret"),
            onPress: () =>
              router.replace({ pathname: "/vault-environment", params: { name: name.trim() } }),
          },
        ]);
      } else {
        setError(t("Could not save"));
      }
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    if (!item || busy) return;
    Alert.alert(t("Remove {name}?", { name: item.name }), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Remove"),
        style: "destructive",
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            await rpc("agentSecrets/remove", { id: item.id });
            close();
          } catch {
            setError(t("Could not remove"));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  const left = { label: t("Cancel"), disabled: busy, onPress: close };
  const right = {
    label: t("Save"),
    disabled: busy || (!value && (!item || !changedBots)),
    onPress: save,
  };
  const botLabel = vaultBotLabel(selection, bots, {
    all: t("All bots"),
    none: t("No bots"),
    selected: t("Selected bots"),
  });

  return (
    <>
      <Stack.Screen
        options={{
          title: item ? t("Edit environment secret") : t("New environment secret"),
          headerBackVisible: false,
          headerLeft: () => <GroupAction {...left} />,
          headerRight: () => <GroupAction {...right} emphasized />,
          unstable_headerLeftItems: () => [{ type: "button", ...left }],
          unstable_headerRightItems: () => [{ type: "button", variant: "done", ...right }],
        }}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <VaultField
          label={t("Name")}
          testID="vault-environment-name"
          value={name}
          onChangeText={setName}
          editable={!item && !busy}
          error={
            submitted && !validName
              ? t(
                  "Use uppercase letters, digits or underscores, starting with a letter or underscore (64 characters max).",
                )
              : undefined
          }
        />
        <VaultField
          label={t("Value")}
          testID="vault-environment-value"
          secureTextEntry
          value={value}
          onChangeText={setValue}
          editable={!busy}
          maxLength={16_384}
        />
        <VaultBotPicker
          selection={selection}
          allowAll
          label={botLabel}
          bots={bots}
          failed={false}
          onRetry={() => undefined}
          disabled={busy}
          onChange={(next) => setSelection(keepHiddenVaultBots(next, item?.bots ?? [], bots))}
        />
        <Text style={styles.note}>
          {t("Anyone in this space who uses the selected bots can use this value.")}
        </Text>
        <SpokenError>{error}</SpokenError>
        {item ? (
          <Group>
            <GroupAction label={t("Remove")} destructive disabled={busy} onPress={remove} />
          </Group>
        ) : null}
      </ScrollView>
    </>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: tokens.background },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 16 },
    note: { paddingHorizontal: 16, color: tokens.mutedForeground, ...nativeTextStyle("meta") },
  });
}
