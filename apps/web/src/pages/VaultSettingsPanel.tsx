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
import type { VaultEntryKind } from "@tangow/core";
import {
  keyAudienceLabel,
  keyName,
  loginSiteOrigin,
  siteOrigin,
  vaultBotLabel,
  vaultInitial,
  vaultTypeView,
} from "@tangow/core";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  SegmentedControl,
  SettingRow,
  Switch,
  UserAvatar,
} from "@tangow/ui-web";
import { ChevronDown, KeyRound, LockKeyhole, Plus, Search } from "lucide-react";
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
  | { kind: "new"; type: VaultEntryKind }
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
  const [type, setType] = useState<"all" | VaultEntryKind>("all");
  const view = vault && vaultTypeView(vault, query, type);
  const visible = view?.visible;
  const hasItems = vault !== null && (vault.mine.length > 0 || vault.shared.length > 0);

  function clearFilters() {
    setQuery("");
    setType("all");
  }

  function onSaved() {
    setSelection(null);
    clearFilters();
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

  const sharedWith = (item: VaultItem) =>
    item.auth.type === "login" ? "" : keyAudienceLabel(item, people, t`Everyone`);

  return (
    <div data-testid="vault-settings" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {hasItems && view ? (
          <SegmentedControl
            aria-label={t`Type`}
            className="me-auto"
            value={type}
            onValueChange={setType}
            options={[
              { value: "all", label: t`All ${view.counts.all}` },
              { value: "api", label: t`API keys ${view.counts.api}` },
              ...(view.hasLogins
                ? [{ value: "login" as const, label: t`Logins ${view.counts.login}` }]
                : []),
            ]}
          />
        ) : null}
        {hasItems ? (
          <div className="relative min-w-36 flex-1 sm:max-w-60">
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
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger render={<Button />}>
            <Plus />
            {t`Add`}
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto">
            {(
              [
                { type: "api", label: t`API key`, Icon: KeyRound },
                { type: "login", label: t`Login`, Icon: LockKeyhole },
              ] as const
            ).map(({ type, label, Icon }) => (
              <DropdownMenuItem key={type} onClick={() => setSelection({ kind: "new", type })}>
                <Icon aria-hidden />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!visible ? (
        <PendingRead failed={failed} onRetry={load} />
      ) : !hasItems ? (
        <div className="flex flex-col items-center gap-1 rounded-card bg-group px-6 py-8 text-center shadow-group">
          <p className="text-row-name">{t`Nothing in your vault yet`}</p>
          <p className="text-meta text-muted-foreground">{t`Add a key, or let a bot ask you for one.`}</p>
        </div>
      ) : visible.mine.length === 0 && visible.shared.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-card bg-group px-6 py-8 shadow-group">
          <p className="text-row-name" role="status">{t`No match`}</p>
          <Button variant="ghost" onClick={clearFilters}>{t`Clear`}</Button>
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
                  subline={[
                    new URL(item.origin).host,
                    item.auth.type === "login" ? t`Login` : t`API key`,
                    sharedWith(item),
                  ]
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
          selection={selection}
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

const vaultDialogClass = "max-h-11/12 overflow-y-auto";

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
      setError(cause instanceof Error ? cause.message : t`Could not remove`);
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
        <dl className="divide-y divide-border overflow-hidden rounded-card border border-border">
          <VaultDetailRow label={auth.type === "login" ? t`Website` : t`Site`}>
            {new URL(item.origin).host}
          </VaultDetailRow>
          {auth.type !== "login" ? (
            <VaultDetailRow label={t`Sent as`}>
              {auth.type === "bearer" ? "Bearer" : auth.type === "basic" ? "Basic" : t`Header`}
            </VaultDetailRow>
          ) : null}
          {auth.type === "header" ? (
            <VaultDetailRow label={t`Header name`}>{auth.name}</VaultDetailRow>
          ) : null}
          {auth.type === "basic" || auth.type === "login" ? (
            <VaultDetailRow label={auth.type === "login" ? t`Username or email` : t`Username`}>
              {auth.username}
            </VaultDetailRow>
          ) : null}
          <VaultDetailRow label={auth.type === "login" ? t`Password` : t`Key`}>
            <span aria-hidden>••••••••••••</span>
          </VaultDetailRow>
          <VaultDetailRow label={t`Bots`}>{botsLabel}</VaultDetailRow>
          {"ownerName" in item ? (
            <VaultDetailRow label={t`Shared by`}>{item.ownerName}</VaultDetailRow>
          ) : null}
          {sharedWith ? <VaultDetailRow label={t`Shared with`}>{sharedWith}</VaultDetailRow> : null}
        </dl>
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

function VaultDetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-4 px-3.5 py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="col-span-2 min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

function VaultItemDialog({
  selection,
  space,
  people,
  bots,
  onShared,
  onClose,
  onSaved,
}: {
  selection: Exclude<VaultDialog, { kind: "detail" }>;
  space?: Space;
  people: Member[];
  bots: readonly VaultBot[];
  onShared: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const item = selection.kind === "edit" ? selection.item : null;
  const login =
    selection.kind === "edit" ? selection.item.auth.type === "login" : selection.type === "login";
  const [allowedBots, setAllowedBots] = useState<VaultBots>(item?.bots ?? (login ? [] : "all"));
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
      (Boolean(site.trim() && name) &&
        ((!login && authType === "bearer") || Boolean(authField.trim()))));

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
      login || authType === "basic"
        ? { type: login ? "login" : "basic", username: authField.trim() }
        : authType === "header"
          ? { type: "header", name: authField.trim() }
          : { type: "bearer" };
    const origin = item?.origin ?? (login ? loginSiteOrigin(site) : siteOrigin(site));
    if (origin === null) {
      setError(t`Enter an HTTPS site address.`);
      return;
    }
    const destination = item
      ? { name: item.name, origin: item.origin, auth: item.auth }
      : { name, origin, auth, bots: allowedBots };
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
          <DialogTitle>{item ? item.name : login ? t`New login` : t`New API key`}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className={item ? "flex flex-col gap-4" : "flex min-h-120 flex-col gap-4"}>
            {item ? null : (
              <>
                <LabeledInput
                  label={login ? t`Website` : t`Site`}
                  value={site}
                  onChange={setSite}
                  placeholder={login ? "example.com" : "api.example.com"}
                  autoFocus
                />
                <LabeledInput
                  label={t`Name`}
                  value={name}
                  onChange={(next) => setName(keyName(next))}
                  placeholder={login ? "example" : "example_api"}
                />
                {login ? null : (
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
                )}
                {login || authType === "basic" ? (
                  <LabeledInput
                    label={login ? t`Username or email` : t`Username`}
                    placeholder={login ? "name@example.com" : undefined}
                    value={authField}
                    onChange={setAuthField}
                  />
                ) : authType === "header" ? (
                  <LabeledInput
                    label={t`Header name`}
                    value={authField}
                    onChange={setAuthField}
                    placeholder="X-Api-Key"
                  />
                ) : null}
              </>
            )}
            {item?.auth.type === "login" ? (
              <SettingsGroup>
                <SettingRow
                  label={t`Username`}
                  subline={item.auth.username}
                  className="break-all"
                />
              </SettingsGroup>
            ) : null}
            <LabeledInput
              label={login ? t`Password` : t`Key`}
              type="password"
              hint={
                login
                  ? t`You will not see this password again after saving`
                  : t`You will not see this key again after saving`
              }
              autoComplete="new-password"
              value={value}
              onChange={setValue}
              autoFocus={item !== null}
            />
            <VaultBotPicker
              selection={allowedBots}
              allowAll={!login}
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
            {login && allowedBots !== "all" && allowedBots.length > 0 ? (
              <p className="rounded-row bg-muted px-4 py-3 text-meta text-foreground">
                {t`Your bots can use this login to sign in for you`}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-meta text-destructive">
                {error}
              </p>
            ) : null}
          </div>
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
              {item ? (login ? t`Replace password` : t`Replace key`) : t`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VaultBotPicker({
  selection,
  allowAll,
  bots,
  disabled,
  onChange,
}: {
  selection: VaultBots;
  allowAll: boolean;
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
      {open && (allowAll || selection === "all") ? (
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
  hint,
  onChange,
  ...props
}: {
  label: ReactNode;
  hint?: string;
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
      <Input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value)}
        {...props}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-meta text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
