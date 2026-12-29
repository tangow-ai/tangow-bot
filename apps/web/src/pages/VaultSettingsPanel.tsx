import { useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotSecretDestination,
  SharedVaultItem,
  SpaceMembers,
  VaultBots,
  VaultItem,
  VaultList,
} from "@tangow/contracts";
import {
  filterVault,
  keyAudienceLabel,
  keyName,
  siteOrigin,
  vaultBotLabel,
  vaultInitial,
} from "@tangow/core";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  SegmentedControl,
  SettingRow,
  Switch,
  UserAvatar,
} from "@tangow/ui-web";
import { Plus, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import { rpc } from "../lib/rpc";
import { userInitials } from "../lib/user-initials";
import { PendingRead, SettingsGroup, useConfirm } from "./bot-page/page-kit";

type AuthType = Exclude<BotSecretDestination["auth"]["type"], "login">;

type VaultBot = Pick<Bot, "id" | "name">;
type Member = SpaceMembers["members"][number];
type Space = { id: string; name: string };
type VaultDialog =
  | { kind: "new" }
  | { kind: "detail"; item: VaultItem | SharedVaultItem }
  | { kind: "edit"; item: VaultItem };

/**
 * The person's credentials in this space, then the ones others share with them (read-only).
 * Values are write-only: never read back.
 */
export function VaultSettingsPanel({
  space,
  userId,
  bots,
}: {
  space?: Space;
  userId?: string;
  bots: readonly Bot[];
}) {
  const { t } = useLingui();
  const [vault, setVault] = useState<VaultList | null>(null);
  const [people, setPeople] = useState<Member[]>([]);
  const ownedBots = bots.filter((bot) => bot.isOwner && !bot.archivedAt);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<VaultDialog | null>(null);
  const [query, setQuery] = useState("");
  const visible = vault && filterVault(vault, query);
  const hasItems = vault !== null && (vault.mine.length > 0 || vault.shared.length > 0);

  function onSaved() {
    setSelection(null);
    setQuery("");
    load();
  }

  const load = useCallback(() => {
    setFailed(false);
    rpc.vault
      .list()
      .then(setVault)
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!space) return;
    let live = true;
    rpc.spaces.members({ spaceId: space.id }).then(
      (view) => live && setPeople(view.members.filter((member) => member.userId !== userId)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [space, userId]);

  const sharedWith = (item: VaultItem) => keyAudienceLabel(item, people, t`Everyone`);

  return (
    <div data-testid="vault-settings" className="flex flex-col gap-4">
      <div className="flex items-center justify-end gap-2">
        {hasItems ? (
          <div className="relative min-w-0 flex-1 sm:max-w-56">
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label={t`Search the vault`}
              placeholder={t`Search`}
              className="ps-8"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        ) : null}
        <Button onClick={() => setSelection({ kind: "new" })}>
          <Plus />
          {t`Add`}
        </Button>
      </div>
      {!visible ? (
        <PendingRead failed={failed} onRetry={load} />
      ) : !hasItems ? (
        <div className="flex flex-col items-center gap-1 rounded-card bg-group px-6 py-8 text-center shadow-group">
          <p className="text-row-name">{t`Nothing in your vault yet`}</p>
          <p className="text-meta text-muted-foreground">{t`Add a key, or let a bot ask you for one.`}</p>
        </div>
      ) : visible.mine.length === 0 && visible.shared.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6">
          <p className="text-meta text-muted-foreground" role="status">{t`No match`}</p>
          <Button variant="ghost" onClick={() => setQuery("")}>{t`Clear`}</Button>
        </div>
      ) : (
        <>
          {visible.mine.length > 0 ? (
            <SettingsGroup>
              {visible.mine.map((item) => (
                <SettingRow
                  key={item.name}
                  leading={<VaultTile item={item} />}
                  label={item.name}
                  subline={[new URL(item.origin).host, sharedWith(item)]
                    .filter(Boolean)
                    .join(" · ")}
                  chevron
                  className="break-all"
                  onClick={() => setSelection({ kind: "detail", item })}
                />
              ))}
            </SettingsGroup>
          ) : null}
          {visible.shared.length > 0 ? (
            <SettingsGroup label={t`Shared with you`}>
              {visible.shared.map((item) => (
                <SettingRow
                  key={`${item.ownerName}:${item.name}:${item.origin}`}
                  leading={<VaultTile item={item} />}
                  label={item.name}
                  subline={`${new URL(item.origin).host} · ${item.ownerName}`}
                  chevron
                  className="break-all"
                  onClick={() => setSelection({ kind: "detail", item })}
                />
              ))}
            </SettingsGroup>
          ) : null}
        </>
      )}
      {selection?.kind === "detail" ? (
        <VaultDetailDialog
          item={selection.item}
          bots={ownedBots}
          sharedWith={"ownerName" in selection.item ? "" : sharedWith(selection.item)}
          onClose={() => setSelection(null)}
          onRemoved={onSaved}
          onEdit={(item) => setSelection({ kind: "edit", item })}
        />
      ) : selection ? (
        <VaultItemDialog
          item={selection.kind === "edit" ? selection.item : null}
          space={space}
          people={people}
          bots={ownedBots}
          onShared={load}
          onClose={() => setSelection(null)}
          onSaved={onSaved}
        />
      ) : null}
    </div>
  );
}

const vaultDialogClass = "max-h-11/12 overflow-y-auto sm:max-w-md";

function VaultTile({ item }: { item: BotSecretDestination }) {
  return (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-row bg-muted text-label font-semibold text-muted-foreground"
    >
      {vaultInitial(item)}
    </span>
  );
}

function VaultDetailDialog({
  item,
  sharedWith,
  bots,
  onClose,
  onRemoved,
  onEdit,
}: {
  item: VaultItem | SharedVaultItem;
  sharedWith: string;
  bots: readonly VaultBot[];
  onClose: () => void;
  onRemoved: () => void;
  onEdit: (item: VaultItem) => void;
}) {
  const { t } = useLingui();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owned = "ownerName" in item ? null : item;
  const auth = item.auth;
  const botsLabel = owned
    ? vaultBotLabel(owned.bots, bots, {
        all: t`All bots`,
        none: t`No bots`,
        selected: t`Selected bots`,
      })
    : "allBots" in item && item.allBots
      ? t`All bots`
      : t`Selected bots`;

  async function remove() {
    if (!owned || busy || !(await confirm(t`Remove ${owned.name}?`, t`Remove`))) return;
    setBusy(true);
    setError(null);
    try {
      await rpc.vault.remove({ name: owned.name });
      onRemoved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t`Could not remove key`);
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        data-testid="vault-item-dialog"
        className={vaultDialogClass}
        showCloseButton={false}
      >
        <DialogHeader className="flex-row items-center">
          <VaultTile item={item} />
          <DialogTitle className="break-all">{item.name}</DialogTitle>
        </DialogHeader>
        <SettingsGroup>
          <SettingRow label={t`Site`} subline={new URL(item.origin).host} className="break-all" />
          {auth.type !== "login" ? (
            <SettingRow
              label={t`Sent as`}
              subline={
                auth.type === "bearer" ? "Bearer" : auth.type === "basic" ? "Basic" : t`Header`
              }
            />
          ) : null}
          {auth.type === "header" ? (
            <SettingRow label={t`Header name`} subline={auth.name} className="break-all" />
          ) : null}
          {auth.type === "basic" || auth.type === "login" ? (
            <SettingRow label={t`Username`} subline={auth.username} className="break-all" />
          ) : null}
          <SettingRow
            label={auth.type === "login" ? t`Password` : t`Key`}
            subline={<span aria-hidden>••••••••••••</span>}
          />
          <SettingRow label={t`Bots`} subline={botsLabel} />
          {"ownerName" in item ? (
            <SettingRow label={t`Shared by`} subline={item.ownerName} />
          ) : null}
          {sharedWith ? <SettingRow label={t`Shared with`} subline={sharedWith} /> : null}
        </SettingsGroup>
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter className="flex-row justify-end">
          {owned ? (
            <>
              <Button
                variant="ghost"
                className="me-auto text-destructive"
                disabled={busy}
                onClick={() => void remove()}
              >{t`Remove`}</Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => onEdit(owned)}
              >{t`Edit`}</Button>
            </>
          ) : null}
          <Button disabled={busy} onClick={onClose}>{t`Done`}</Button>
        </DialogFooter>
        {dialog}
      </DialogContent>
    </Dialog>
  );
}

function VaultItemDialog({
  item,
  space,
  people,
  bots,
  onShared,
  onClose,
  onSaved,
}: {
  item: VaultItem | null;
  space?: Space;
  people: Member[];
  bots: readonly VaultBot[];
  onShared: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const [allowedBots, setAllowedBots] = useState<VaultBots>(item?.bots ?? "all");
  const [botsPending, setBotsPending] = useState(false);
  const [site, setSite] = useState("");
  const [name, setName] = useState("");
  const [authType, setAuthType] = useState<AuthType>("bearer");
  const [authField, setAuthField] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready =
    Boolean(value) &&
    (item !== null ||
      (Boolean(site.trim() && name) && (authType === "bearer" || Boolean(authField.trim()))));

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t`Could not save`);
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
      await rpc.vault.setBots({ name: item.name, bots: next });
      setAllowedBots(next);
      onShared();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t`Couldn't save`);
    } finally {
      setBotsPending(false);
    }
  }

  function save() {
    if (!ready || busy || botsPending) return;
    const auth: BotSecretDestination["auth"] =
      authType === "header"
        ? { type: "header", name: authField.trim() }
        : authType === "basic"
          ? { type: "basic", username: authField.trim() }
          : { type: "bearer" };
    const destination = item
      ? { name: item.name, origin: item.origin, auth: item.auth }
      : { name, origin: siteOrigin(site), auth, bots: allowedBots };
    // Cleared before the request, so the value is never shown again.
    setValue("");
    void run(() => rpc.vault.put({ ...destination, value }));
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !botsPending) onClose();
      }}
    >
      <DialogContent
        data-testid="vault-item-dialog"
        className={vaultDialogClass}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{item ? item.name : t`New API key`}</DialogTitle>
        </DialogHeader>
        <VaultBotPicker
          selection={allowedBots}
          bots={bots}
          disabled={busy || botsPending}
          onChange={(next) => void changeBots(next)}
        />
        {item && item.auth.type !== "login" && space && people.length > 0 ? (
          <KeySharing
            item={item}
            allBots={allowedBots === "all"}
            space={space}
            people={people}
            onShared={onShared}
          />
        ) : null}
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {item ? null : (
            <>
              <LabeledInput
                label={t`Site`}
                value={site}
                onChange={setSite}
                placeholder="api.example.com"
                autoFocus
              />
              <LabeledInput
                label={t`Name`}
                value={name}
                onChange={(next) => setName(keyName(next))}
                placeholder="example_api"
              />
              <div className="flex flex-col gap-2">
                <Label>{t`Sent as`}</Label>
                <SegmentedControl
                  aria-label={t`Sent as`}
                  value={authType}
                  onValueChange={(next) => {
                    setAuthType(next);
                    setAuthField("");
                  }}
                  options={[
                    { value: "bearer", label: "Bearer" },
                    { value: "header", label: t`Header` },
                    { value: "basic", label: "Basic" },
                  ]}
                  className="self-start"
                />
              </div>
              {authType === "header" ? (
                <LabeledInput
                  label={t`Header name`}
                  value={authField}
                  onChange={setAuthField}
                  placeholder="X-Api-Key"
                />
              ) : authType === "basic" ? (
                <LabeledInput label={t`Username`} value={authField} onChange={setAuthField} />
              ) : null}
            </>
          )}
          <LabeledInput
            label={item?.auth.type === "login" ? t`Password` : t`Key`}
            type="password"
            autoComplete="new-password"
            value={value}
            onChange={setValue}
            autoFocus={item !== null}
          />
          {error ? <p className="text-meta text-destructive">{error}</p> : null}
          <DialogFooter className="flex-row justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={busy || botsPending}
              onClick={onClose}
            >
              {t`Cancel`}
            </Button>
            <Button type="submit" disabled={busy || botsPending || !ready}>
              {item && item.auth.type !== "login" ? t`Replace key` : t`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VaultBotPicker({
  selection,
  bots,
  disabled,
  onChange,
}: {
  selection: VaultBots;
  bots: readonly VaultBot[];
  disabled: boolean;
  onChange: (selection: VaultBots) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const label = vaultBotLabel(selection, bots, {
    all: t`All bots`,
    none: t`No bots`,
    selected: t`Selected bots`,
  });
  const selected = bots
    .filter((bot) => selection !== "all" && selection.includes(bot.id))
    .map((bot) => bot.id);

  return (
    <SettingsGroup>
      <SettingRow
        label={t`Bots`}
        subline={label}
        chevron
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open ? (
        <SettingRow label={t`All bots`}>
          <Switch
            checked={selection === "all"}
            aria-label={t`All bots`}
            disabled={disabled}
            onCheckedChange={(checked) => onChange(checked ? "all" : [])}
          />
        </SettingRow>
      ) : null}
      {open && selection !== "all"
        ? bots.map((bot) => (
            <SettingRow key={bot.id} label={bot.name}>
              <Checkbox
                aria-label={bot.name}
                checked={selected.includes(bot.id)}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  onChange(checked ? [...selected, bot.id] : selected.filter((id) => id !== bot.id))
                }
              />
            </SettingRow>
          ))
        : null}
    </SettingsGroup>
  );
}

/**
 * Who the owner shares one key with; each change saves itself. "Everyone" is the owner's explicit
 * choice and also covers people who join the space later.
 */
function KeySharing({
  item,
  allBots,
  space,
  people,
  onShared,
}: {
  item: VaultItem;
  allBots: boolean;
  space: Space;
  people: Member[];
  onShared: () => void;
}) {
  const { t } = useLingui();
  const [share, setShare] = useState({ userIds: item.userIds, space: item.space });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: typeof share) {
    const previous = share;
    setShare(next);
    setPending(true);
    setError(null);
    try {
      await rpc.vault.share({ name: item.name, ...next });
      onShared();
    } catch {
      setShare(previous);
      setError(t`Couldn't save`);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Label>{t`Shared with`}</Label>
      <SettingsGroup>
        <SettingRow label={t`Everyone in ${space.name}`}>
          <Switch
            aria-label={t`Everyone in ${space.name}`}
            checked={share.space}
            disabled={pending}
            onCheckedChange={(checked) => void save({ ...share, space: checked })}
          />
        </SettingRow>
        {share.space
          ? null
          : people.map((member) => (
              <SettingRow
                key={member.userId}
                leading={
                  <UserAvatar
                    initials={userInitials(member.name)}
                    image={member.image}
                    className="size-7 text-label"
                  />
                }
                label={member.name}
              >
                <Checkbox
                  aria-label={member.name}
                  checked={share.userIds.includes(member.userId)}
                  disabled={pending}
                  onCheckedChange={(checked) =>
                    void save({
                      ...share,
                      userIds: checked
                        ? [...share.userIds, member.userId]
                        : share.userIds.filter((id) => id !== member.userId),
                    })
                  }
                />
              </SettingRow>
            ))}
      </SettingsGroup>
      {share.space ? (
        <p className="text-meta text-muted-foreground">
          {allBots
            ? t`Every current and future member of ${space.name} can use this key on its site, from their bots and yours that you can see, including webhooks and routines.`
            : t`Current and future members of ${space.name} can use this key on its site through the selected bots they can access.`}
        </p>
      ) : share.userIds.length > 0 ? (
        <p className="text-meta text-muted-foreground">
          {allBots
            ? t`These people can use this key on its site, from their bots and yours that you can see, including webhooks and routines.`
            : t`These people can use this key on its site through the selected bots they can access.`}
        </p>
      ) : null}
      {error ? <p className="text-meta text-destructive">{error}</p> : null}
    </div>
  );
}

function LabeledInput({
  label,
  onChange,
  ...props
}: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  autoComplete?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} onChange={(event) => onChange(event.target.value)} {...props} />
    </div>
  );
}
