import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type {
  AgentSecret,
  Bot,
  BotSecretDestination,
  SharedVaultItem,
  SpaceMembers,
  VaultBots,
  VaultItem,
  VaultList,
  VaultRecordKind,
  VaultRecordSummary,
} from "@tangow/contracts";
import type { VaultApiAuthType, VaultEntryKind, VaultFilter } from "@tangow/core";
import {
  keyAudienceLabel,
  keyName,
  loginSiteOrigin,
  maskedVaultCard,
  maxVaultInstructions,
  maxVaultSites,
  vaultAuthField,
  vaultBotLabel,
  vaultFormAuth,
  vaultInitial,
  vaultInstructionsChange,
  vaultItemTitle,
  vaultLoginSubtitle,
  vaultNeedsNewValue,
  vaultTypeView,
} from "@tangow/core";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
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
  Textarea,
  UserAvatar,
} from "@tangow/ui-web";
import {
  ChevronDown,
  Contact,
  CreditCard,
  KeyRound,
  LockKeyhole,
  Plus,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { rpc } from "../lib/rpc";
import { userInitials } from "../lib/user-initials";
import { PendingRead, SettingsGroup, useConfirm } from "./bot-page/page-kit";
import { VaultBotPicker } from "./VaultBotPicker";
import { VaultEnvironmentSecretDialog } from "./VaultEnvironmentSecretDialog";
import { VaultRecordDialog, VaultRecordIcon } from "./VaultRecordDialog";
import { LabeledInput, VaultDetailRow } from "./vault-fields";

type VaultBot = Pick<Bot, "id" | "name">;
type Member = SpaceMembers["members"][number];
type Space = { id: string; name: string; canRename?: boolean };
type VaultDialog =
  | { kind: "new"; type: VaultEntryKind }
  | { kind: "detail"; item: VaultItem | SharedVaultItem }
  | { kind: "edit"; item: VaultItem }
  | { kind: "environment"; item?: AgentSecret }
  | { kind: "new-record"; type: VaultRecordKind }
  | { kind: "record"; item: VaultRecordSummary };

/**
 * The person's credentials in this space, then the ones others share with them (read-only).
 * Values are write-only: never read back.
 */
export function VaultSettingsPanel({
  space,
  userId,
  bots,
  primaryBotId,
}: {
  space?: Space;
  userId?: string;
  bots: readonly Bot[];
  primaryBotId?: string | null;
}) {
  const { t } = useLingui();
  const [vault, setVault] = useState<VaultList | null>(null);
  const [environmentSecrets, setEnvironmentSecrets] = useState<AgentSecret[]>([]);
  const isOwner = space?.canRename === true;
  const [records, setRecords] = useState<VaultRecordSummary[]>([]);
  const [people, setPeople] = useState<Member[]>([]);
  const ownedBots = bots.filter((bot) => bot.isOwner && !bot.archivedAt);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<VaultDialog | null>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<VaultFilter>("all");
  const ownerSecrets = isOwner ? environmentSecrets : [];
  const view = vault && vaultTypeView(vault, records, query, type, ownerSecrets);
  const visible = view?.visible;
  const hasItems =
    vault !== null &&
    (vault.mine.length > 0 ||
      vault.shared.length > 0 ||
      records.length > 0 ||
      ownerSecrets.length > 0);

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
    Promise.all([
      rpc.vault.list(),
      rpc.vaultRecords.list(),
      isOwner ? rpc.agentSecrets.list() : Promise.resolve([]),
    ])
      .then(([items, records, environmentSecrets]) => {
        setVault(items);
        setRecords(records);
        setEnvironmentSecrets(environmentSecrets);
      })
      .catch(() => setFailed(true));
  }, [isOwner]);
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
          <div className="me-auto min-w-0 max-w-full overflow-x-auto">
            <SegmentedControl
              aria-label={t`Type`}
              className="w-max whitespace-nowrap max-sm:*:px-2"
              value={view.filter}
              onValueChange={setType}
              options={[
                { value: "all", label: t`All ${view.counts.all}` },
                { value: "api", label: t`API keys ${view.counts.api}` },
                ...(view.hasLogins
                  ? [{ value: "login" as const, label: t`Logins ${view.counts.login}` }]
                  : []),
                ...(view.hasCards
                  ? [{ value: "card" as const, label: t`Cards ${view.counts.card}` }]
                  : []),
                ...(view.hasContacts
                  ? [{ value: "contact" as const, label: t`Contacts ${view.counts.contact}` }]
                  : []),
                ...(view.hasEnvironmentSecrets
                  ? [
                      {
                        value: "environment" as const,
                        label: t`Environment secrets ${view.counts.environment}`,
                      },
                    ]
                  : []),
              ]}
            />
          </div>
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
            <DropdownMenuItem onClick={() => setSelection({ kind: "new-record", type: "card" })}>
              <CreditCard aria-hidden />
              {t`Card`}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setSelection({ kind: "new-record", type: "contact" })}>
              <Contact aria-hidden />
              {t`Contact details`}
            </DropdownMenuItem>
            {isOwner ? (
              <DropdownMenuItem onClick={() => setSelection({ kind: "environment" })}>
                <Terminal aria-hidden />
                {t`Environment secret`}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!visible || !view ? (
        <PendingRead failed={failed} onRetry={load} />
      ) : !hasItems ? (
        <div className="flex flex-col items-center gap-1 rounded-card bg-group px-6 py-8 text-center shadow-group">
          <p className="text-row-name">{t`Nothing in your vault yet`}</p>
        </div>
      ) : visible.mine.length === 0 &&
        visible.shared.length === 0 &&
        view.records.length === 0 &&
        view.environmentSecrets.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-card bg-group px-6 py-8 shadow-group">
          <p className="text-row-name" role="status">{t`No match`}</p>
          <Button variant="ghost" onClick={clearFilters}>{t`Clear`}</Button>
        </div>
      ) : (
        <>
          {visible.mine.length + view.records.length + view.environmentSecrets.length > 0 ? (
            <SettingsGroup>
              {view.environmentSecrets.map((item) => (
                <SettingRow
                  key={item.id}
                  leading={<Terminal aria-hidden className="size-4 text-muted-foreground" />}
                  label={item.name}
                  subline={item.bots === "all" ? t`All bots` : t`Environment secret`}
                  chevron
                  className="break-all"
                  onClick={() => setSelection({ kind: "environment", item })}
                />
              ))}
              {view.records.map((item) => (
                <SettingRow
                  key={item.id}
                  leading={<VaultRecordIcon kind={item.kind} />}
                  label={item.label || t`Card`}
                  subline={item.kind === "card" ? maskedVaultCard(item.last4) : t`Contact details`}
                  chevron
                  className="break-all"
                  onClick={() => setSelection({ kind: "record", item })}
                />
              ))}
              {visible.mine.map((item) => (
                <SettingRow
                  key={item.name}
                  leading={<VaultTile item={item} />}
                  label={vaultItemTitle(item)}
                  subline={
                    item.auth.type === "login"
                      ? vaultLoginSubtitle(item)
                      : [new URL(item.origin).host, t`API key`, sharedWith(item)]
                          .filter(Boolean)
                          .join(" · ")
                  }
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
      {selection?.kind === "environment" ? (
        isOwner ? (
          <VaultEnvironmentSecretDialog
            key={selection.item?.id ?? "new-environment"}
            item={selection.item}
            bots={bots.filter((bot) => bot.spaceId === space?.id && !bot.archivedAt)}
            onClose={() => setSelection(null)}
            onSaved={onSaved}
            onExisting={(item) => setSelection({ kind: "environment", item })}
          />
        ) : null
      ) : selection?.kind === "record" || selection?.kind === "new-record" ? (
        <VaultRecordDialog
          kind={selection.kind === "record" ? selection.item.kind : selection.type}
          summary={selection.kind === "record" ? selection.item : undefined}
          contacts={records.filter((item) => item.kind === "contact")}
          bots={ownedBots}
          onClose={() => setSelection(null)}
          onSaved={onSaved}
        />
      ) : selection?.kind === "detail" ? (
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
          primaryBotId={
            ownedBots.find((bot) => bot.id === primaryBotId && bot.spaceId === space?.id)?.id
          }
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
    if (!owned || busy) return;
    const name = vaultItemTitle(owned);
    if (!(await confirm(t`Remove ${name}?`, t`Remove`))) return;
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
          <div className="min-w-0 break-all">
            <DialogTitle>{vaultItemTitle(item)}</DialogTitle>
            {auth.type === "login" ? (
              <DialogDescription>{vaultLoginSubtitle(item)}</DialogDescription>
            ) : null}
          </div>
        </DialogHeader>
        <dl className="divide-y divide-border overflow-hidden rounded-card border border-border">
          <VaultDetailRow label={auth.type === "login" ? t`Website` : t`Site`}>
            {new URL(item.origin).host}
          </VaultDetailRow>
          {owned?.otherOrigins.map((site, index) => {
            const number = index + 2;
            return (
              <VaultDetailRow key={site} label={t`Website ${number}`}>
                {new URL(site).host}
              </VaultDetailRow>
            );
          })}
          {auth.type !== "login" ? (
            <VaultDetailRow label={t`Sent as`}>
              {auth.type === "bearer" ? "Bearer" : auth.type === "basic" ? "Basic" : t`Header`}
            </VaultDetailRow>
          ) : null}
          {auth.type === "header" ? (
            <VaultDetailRow label={t`Header name`}>{auth.name}</VaultDetailRow>
          ) : null}
          {auth.type === "basic" || (auth.type === "login" && auth.username) ? (
            <VaultDetailRow label={auth.type === "login" ? t`Username or email` : t`Username`}>
              {auth.username}
            </VaultDetailRow>
          ) : null}
          <VaultDetailRow label={auth.type === "login" ? t`Password` : t`Key`}>
            <span aria-hidden>••••••••••••</span>
          </VaultDetailRow>
          {owned?.instructions ? (
            <VaultDetailRow label={t`Instructions`}>
              <span className="whitespace-pre-wrap">{owned.instructions}</span>
            </VaultDetailRow>
          ) : null}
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

function VaultItemDialog({
  selection,
  space,
  people,
  bots,
  primaryBotId,
  onShared,
  onClose,
  onSaved,
}: {
  selection: Extract<VaultDialog, { kind: "new" | "edit" }>;
  space?: Space;
  people: Member[];
  bots: readonly VaultBot[];
  primaryBotId?: string;
  onShared: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const item = selection.kind === "edit" ? selection.item : null;
  const login =
    selection.kind === "edit" ? selection.item.auth.type === "login" : selection.type === "login";
  const [chosenBots, setAllowedBots] = useState<VaultBots | undefined>(item?.bots);
  const allowedBots = chosenBots ?? (!login && primaryBotId ? [primaryBotId] : []);
  const [botsPending, setBotsPending] = useState(false);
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
  const instructionsId = useId();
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
      ? t`Enter the password to change websites`
      : t`Enter the key to change where or how it is sent`
    : item
      ? t`Leave blank to keep the current value`
      : login
        ? t`You will not see this password again after saving`
        : t`You will not see this key again after saving`;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof ORPCError && cause.code === "CONFLICT"
          ? t`Name already in use`
          : cause instanceof Error
            ? cause.message
            : t`Could not save`,
      );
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
    if (!origin || !validSites) {
      setError(t`Enter an HTTPS site address.`);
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
      void run(() =>
        rpc.vault.update({ ...destination, name: item.name, value: value || undefined }),
      );
    } else {
      void run(() =>
        rpc.vault.put({
          ...destination,
          ...(login ? {} : { name, createOnly: true }),
          value,
          bots: allowedBots,
        }),
      );
    }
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
        className="flex max-h-11/12 flex-col overflow-hidden"
        showCloseButton={false}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {item ? vaultItemTitle(item) : login ? t`New login` : t`New API key`}
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="-mx-1 min-h-0 overflow-y-auto px-1 py-1">
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
              {sites.map((site, index) => {
                const number = index + 1;
                return (
                  <div key={index} className="flex items-end gap-2">
                    <LabeledInput
                      label={login ? (index === 0 ? t`Website` : t`Website ${number}`) : t`Site`}
                      value={site}
                      onChange={(next) => {
                        setError(null);
                        setSites(
                          sites.map((current, position) => (position === index ? next : current)),
                        );
                      }}
                      placeholder={
                        login ? (index === 0 ? "example.com" : "example.org") : "api.example.com"
                      }
                      autoFocus={index === 0}
                    />
                    {index > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t`Remove website ${number}`}
                        onClick={() => {
                          setError(null);
                          setSites(sites.filter((_, position) => position !== index));
                        }}
                      >
                        <X aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                );
              })}
              {login && sites.length < maxVaultSites ? (
                <Button type="button" variant="outline" onClick={() => setSites([...sites, ""])}>
                  <Plus aria-hidden />
                  {t`Add a website`}
                </Button>
              ) : null}
              {!login ? (
                <>
                  <LabeledInput
                    label={t`Name`}
                    value={name}
                    onChange={(next) => setName(keyName(next))}
                    placeholder="example_api"
                    readOnly={item !== null}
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
                </>
              ) : null}
              {login || authType === "basic" ? (
                <LabeledInput
                  label={login ? t`Username or email (Optional)` : t`Username`}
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
              <LabeledInput
                label={login ? t`Password` : t`Key`}
                type="password"
                hint={secretHint}
                autoComplete="new-password"
                value={value}
                onChange={setValue}
              />
              <div className="flex flex-col gap-2">
                <Label htmlFor={instructionsId}>{t`Instructions (Optional)`}</Label>
                <Textarea
                  id={instructionsId}
                  aria-describedby={`${instructionsId}-hint`}
                  maxLength={maxVaultInstructions}
                  className="min-h-8 resize-none"
                  rows={1}
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                />
                <p id={`${instructionsId}-hint`} className="text-meta text-muted-foreground">
                  {t`Bots read this to know when to use this entry`}
                </p>
              </div>
              {login && allowedBots !== "all" && allowedBots.length > 0 ? (
                <p className="rounded-row bg-muted px-4 py-3 text-meta text-foreground">
                  {t`Your bots can use this login to sign in for you`}
                </p>
              ) : null}
              <VaultBotPicker
                selection={allowedBots}
                allowAll={!login}
                bots={bots}
                disabled={busy || botsPending}
                onChange={(next) => void changeBots(next)}
              />
              {item && item.auth.type !== "login" && space ? (
                <KeySharing
                  item={item}
                  allBots={allowedBots === "all"}
                  space={space}
                  people={people}
                  onShared={onShared}
                />
              ) : null}
              {error ? (
                <p role="alert" className="text-meta text-destructive">
                  {error}
                </p>
              ) : null}
            </fieldset>
          </div>
          <DialogFooter className="shrink-0 flex-row justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={busy || botsPending}
              onClick={onClose}
            >
              {t`Cancel`}
            </Button>
            <Button type="submit" disabled={busy || botsPending || !ready}>
              {t`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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

  if (!share.space && people.length === 0) return null;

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
