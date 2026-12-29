import { useLingui } from "@lingui/react/macro";
import type {
  VaultBots,
  VaultRecordDetail,
  VaultRecordKind,
  VaultRecordSummary,
} from "@tangow/contracts";
import { vaultRecordLimits } from "@tangow/contracts";
import {
  maskedVaultCard,
  vaultBotLabel,
  vaultCountries,
  vaultCountryName,
  vaultExpiryIssue,
  vaultRecordDraft,
  vaultRecordInput,
  vaultRecordReady,
  vaultSecurityCodeInvalid,
} from "@tangow/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InputGroupButton,
  Label,
  NativeSelect,
  NativeSelectOption,
} from "@tangow/ui-web";
import { Contact, CreditCard, Eye, EyeOff, Plus, X } from "lucide-react";
import type { ComponentProps } from "react";
import { useEffect, useId, useMemo, useState } from "react";
import { rpc } from "../lib/rpc";
import { PendingRead, useConfirm } from "./bot-page/page-kit";
import { VaultBotPicker } from "./VaultBotPicker";
import { LabeledInput, VaultDetailRow } from "./vault-fields";

export function VaultRecordIcon({ kind }: { kind: VaultRecordKind }) {
  const Icon = kind === "card" ? CreditCard : Contact;
  return (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-row bg-muted text-muted-foreground"
    >
      <Icon className="size-4" />
    </span>
  );
}

type Bot = { id: string; name: string };
type ContactSummary = Extract<VaultRecordSummary, { kind: "contact" }>;

export function VaultRecordDialog({
  kind,
  summary,
  bots,
  contacts,
  onClose,
  onSaved,
}: {
  kind: VaultRecordKind;
  summary?: VaultRecordSummary;
  bots: readonly Bot[];
  contacts: readonly ContactSummary[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, i18n } = useLingui();
  const [detail, setDetail] = useState<VaultRecordDetail>();
  const [editing, setEditing] = useState(!summary);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const id = summary?.id;
  const title = summary
    ? summary.label || t`Card`
    : kind === "card"
      ? t`New card`
      : t`New contact details`;

  useEffect(() => {
    if (!id) return;
    let active = true;
    setFailed(false);
    rpc.vaultRecords.get({ id }).then(
      (item) => {
        if (active) setDetail(item);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, attempt]);

  async function save(draft: ReturnType<typeof vaultRecordInput>) {
    setBusy(true);
    setError("");
    try {
      if (id) await rpc.vaultRecords.update({ ...draft, id });
      else await rpc.vaultRecords.create(draft);
      onSaved();
    } catch {
      setError(t`Check the fields and try again.`);
      setBusy(false);
    }
  }

  async function remove() {
    if (!summary || busy) return;
    const name = summary.kind === "card" ? `${title} ${maskedVaultCard(summary.last4)}` : title;
    if (!(await confirm(t`Remove ${name}?`, t`Remove`))) return;
    setBusy(true);
    setError("");
    try {
      await rpc.vaultRecords.remove({ id: summary.id });
      onSaved();
    } catch {
      setError(t`Could not remove`);
      setBusy(false);
    }
  }

  function cancelEdit() {
    if (!summary) onClose();
    else {
      setError("");
      setEditing(false);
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
        className="flex max-h-11/12 flex-col sm:max-w-lg"
        showCloseButton={false}
      >
        <DialogHeader className={editing ? undefined : "flex-row items-center"}>
          {editing ? null : <VaultRecordIcon kind={kind} />}
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
        </DialogHeader>
        {editing ? (
          <VaultRecordForm
            kind={kind}
            detail={detail}
            bots={bots}
            contacts={contacts}
            busy={busy}
            onSave={(draft) => void save(draft)}
            onCancel={cancelEdit}
            error={error}
          />
        ) : detail ? (
          <>
            <dl className="divide-y divide-border overflow-y-auto rounded-card border border-border">
              {detail.kind === "card" ? (
                <>
                  <VaultDetailRow label={t`Card number`}>
                    {maskedVaultCard(detail.last4)}
                  </VaultDetailRow>
                  {detail.holder ? (
                    <VaultDetailRow label={t`Name on card`}>{detail.holder}</VaultDetailRow>
                  ) : null}
                  <VaultDetailRow label={t`Expires`}>{detail.expiry}</VaultDetailRow>
                  {detail.nickname ? (
                    <VaultDetailRow label={t`Nickname`}>{detail.nickname}</VaultDetailRow>
                  ) : null}
                  {detail.billingContactId ? (
                    <VaultDetailRow label={t`Billing address`}>
                      {contacts.find(({ id }) => id === detail.billingContactId)?.label}
                    </VaultDetailRow>
                  ) : null}
                </>
              ) : (
                <>
                  <VaultDetailRow label={t`Full name`}>{detail.fullName}</VaultDetailRow>
                  {[
                    [t`Address`, detail.address],
                    [t`Address line 2`, detail.addressLine2],
                    [t`City`, detail.city],
                    [t`State or region`, detail.region],
                    [t`Country`, vaultCountryName(detail.country, i18n.locale)],
                    [t`Postal code`, detail.postalCode],
                    [t`Phone`, detail.phones?.join("\n")],
                    [t`Email`, detail.emails?.join("\n")],
                    [t`Label`, detail.contactLabel],
                  ].map(([label, value]) =>
                    label && value ? (
                      <VaultDetailRow key={label} label={label}>
                        {value}
                      </VaultDetailRow>
                    ) : null,
                  )}
                </>
              )}
              {detail.instructions ? (
                <VaultDetailRow label={t`Instructions`}>{detail.instructions}</VaultDetailRow>
              ) : null}
              <VaultDetailRow label={t`Bots`}>
                {vaultBotLabel(detail.bots, bots, {
                  all: t`All bots`,
                  none: t`No bots`,
                  selected: t`Selected bots`,
                })}
              </VaultDetailRow>
            </dl>
            {error ? (
              <p role="alert" className="text-meta text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter className="flex-row justify-end">
              <Button
                variant="ghost"
                className="me-auto text-destructive"
                disabled={busy}
                onClick={() => void remove()}
              >
                {t`Remove`}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setEditing(true)}
              >{t`Edit`}</Button>
              <Button disabled={busy} onClick={onClose}>{t`Done`}</Button>
            </DialogFooter>
            {dialog}
          </>
        ) : (
          <PendingRead failed={failed} onRetry={() => setAttempt((count) => count + 1)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function VaultRecordForm({
  kind,
  detail,
  bots,
  contacts,
  busy,
  error,
  onSave,
  onCancel,
}: {
  kind: VaultRecordKind;
  detail?: VaultRecordDetail;
  bots: readonly Bot[];
  contacts: readonly ContactSummary[];
  busy: boolean;
  error: string;
  onSave: (draft: ReturnType<typeof vaultRecordInput>) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  const [draft, setDraft] = useState(() => vaultRecordDraft(kind, detail));
  const [submitted, setSubmitted] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const countries = useMemo(() => vaultCountries(i18n.locale), [i18n.locale]);
  const ready = vaultRecordReady(draft, Boolean(detail));
  const expiryIssue =
    draft.kind === "card" &&
    vaultExpiryIssue(draft.expiry, detail?.kind === "card" ? detail.expiry : undefined);

  const codeInvalid =
    draft.kind === "card" &&
    vaultSecurityCodeInvalid(draft.securityCode, !detail || Boolean(draft.number.trim()));

  return (
    <form
      className="flex min-h-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !ready) return;
        setSubmitted(true);
        if (!expiryIssue && !codeInvalid) onSave(vaultRecordInput(draft));
      }}
    >
      <div className="min-h-0 overflow-y-auto px-1 pb-1">
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
          {draft.kind === "card" ? (
            <>
              <LabeledInput
                label={t`Card number`}
                value={draft.number}
                inputMode="numeric"
                autoComplete="cc-number"
                maxLength={vaultRecordLimits.number}
                placeholder={detail?.kind === "card" ? maskedVaultCard(detail.last4) : undefined}
                hint={detail ? t`Leave blank to keep the current number` : undefined}
                onChange={(number) => setDraft({ ...draft, number })}
              />
              <div className="grid grid-cols-2 gap-4">
                <LabeledInput
                  label={t`Expiry date`}
                  value={draft.expiry}
                  placeholder="MM / YY"
                  autoComplete="cc-exp"
                  maxLength={vaultRecordLimits.expiry}
                  error={
                    submitted && expiryIssue
                      ? expiryIssue === "format"
                        ? t`Enter an expiry date in MM / YY format`
                        : t`Enter a current card expiry date`
                      : undefined
                  }
                  onChange={(expiry) => setDraft({ ...draft, expiry })}
                />
                <LabeledInput
                  label={t`Security code`}
                  value={draft.securityCode}
                  type={showCode ? "text" : "password"}
                  autoComplete="cc-csc"
                  inputMode="numeric"
                  maxLength={vaultRecordLimits.securityCode}
                  hint={
                    detail && !draft.number.trim()
                      ? t`Leave blank to keep the security code`
                      : undefined
                  }
                  error={
                    submitted && codeInvalid ? t`Enter a 3 or 4 digit security code` : undefined
                  }
                  onChange={(securityCode) => setDraft({ ...draft, securityCode })}
                  trailing={
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={showCode ? t`Hide security code` : t`Show security code`}
                      onClick={() => setShowCode(!showCode)}
                    >
                      {showCode ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                    </InputGroupButton>
                  }
                />
              </div>
              <div className="grid grid-cols-2 items-end gap-4">
                <LabeledInput
                  label={t`Name on card (Optional)`}
                  value={draft.holder}
                  autoComplete="cc-name"
                  maxLength={vaultRecordLimits.name}
                  onChange={(holder) => setDraft({ ...draft, holder })}
                />
                <LabeledInput
                  label={t`Nickname (Optional)`}
                  value={draft.nickname}
                  maxLength={vaultRecordLimits.name}
                  onChange={(nickname) => setDraft({ ...draft, nickname })}
                />
              </div>
              <RecordSelect
                label={t`Billing address (Optional)`}
                value={draft.billingContactId ?? ""}
                onChange={(event) =>
                  setDraft({ ...draft, billingContactId: event.target.value || null })
                }
              >
                <NativeSelectOption value="">{t`No billing address`}</NativeSelectOption>
                {contacts.map(({ id, label }) => (
                  <NativeSelectOption key={id} value={id}>
                    {label}
                  </NativeSelectOption>
                ))}
              </RecordSelect>
              <LabeledInput
                label={t`Instructions (Optional)`}
                hint={t`Bots read this to know when to use this entry`}
                value={draft.instructions}
                maxLength={vaultRecordLimits.instructions}
                onChange={(instructions) => setDraft({ ...draft, instructions })}
              />
            </>
          ) : (
            <>
              <LabeledInput
                label={t`Full name`}
                value={draft.fullName}
                required
                autoComplete="name"
                maxLength={vaultRecordLimits.name}
                onChange={(fullName) => setDraft({ ...draft, fullName })}
              />
              <LabeledInput
                label={t`Address`}
                value={draft.address}
                autoComplete="address-line1"
                maxLength={vaultRecordLimits.address}
                onChange={(address) => setDraft({ ...draft, address })}
              />
              <LabeledInput
                label={t`Address line 2`}
                value={draft.addressLine2}
                autoComplete="address-line2"
                maxLength={vaultRecordLimits.address}
                onChange={(addressLine2) => setDraft({ ...draft, addressLine2 })}
              />
              <div className="grid grid-cols-2 gap-4">
                <LabeledInput
                  label={t`City`}
                  value={draft.city}
                  autoComplete="address-level2"
                  maxLength={vaultRecordLimits.name}
                  onChange={(city) => setDraft({ ...draft, city })}
                />
                <LabeledInput
                  label={t`State or region`}
                  value={draft.region}
                  autoComplete="address-level1"
                  maxLength={vaultRecordLimits.name}
                  onChange={(region) => setDraft({ ...draft, region })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <RecordSelect
                  label={t`Country`}
                  autoComplete="country"
                  value={draft.country}
                  onChange={(event) => setDraft({ ...draft, country: event.target.value })}
                >
                  <NativeSelectOption value="">—</NativeSelectOption>
                  {countries.map(({ value, label }) => (
                    <NativeSelectOption key={value} value={value}>
                      {label}
                    </NativeSelectOption>
                  ))}
                </RecordSelect>
                <LabeledInput
                  label={t`Postal code`}
                  value={draft.postalCode}
                  autoComplete="postal-code"
                  maxLength={vaultRecordLimits.phone}
                  onChange={(postalCode) => setDraft({ ...draft, postalCode })}
                />
              </div>
              <ContactMethods
                type="tel"
                values={draft.phones}
                onChange={(phones) => setDraft({ ...draft, phones })}
              />
              <ContactMethods
                type="email"
                values={draft.emails}
                onChange={(emails) => setDraft({ ...draft, emails })}
              />
              <div className="grid grid-cols-2 gap-4">
                <LabeledInput
                  label={t`Label`}
                  value={draft.label}
                  maxLength={vaultRecordLimits.name}
                  onChange={(label) => setDraft({ ...draft, label })}
                />
                <LabeledInput
                  label={t`Instructions`}
                  hint={t`Bots read this to know when to use this entry`}
                  value={draft.instructions}
                  maxLength={vaultRecordLimits.instructions}
                  onChange={(instructions) => setDraft({ ...draft, instructions })}
                />
              </div>
            </>
          )}
          <VaultBotPicker
            selection={draft.bots}
            allowAll
            bots={bots}
            disabled={busy}
            onChange={(bots: VaultBots) => setDraft({ ...draft, bots })}
          />
          {error ? (
            <p role="alert" className="text-meta text-destructive">
              {error}
            </p>
          ) : null}
        </fieldset>
      </div>
      <DialogFooter className="flex-row justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onCancel}
        >{t`Cancel`}</Button>
        <Button type="submit" disabled={busy || !ready}>{t`Save`}</Button>
      </DialogFooter>
    </form>
  );
}

function RecordSelect({
  label,
  ...props
}: ComponentProps<typeof NativeSelect> & { label: string }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} className="w-full" {...props} />
    </div>
  );
}

function ContactMethods({
  type,
  values,
  onChange,
}: {
  type: "email" | "tel";
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const { t } = useLingui();
  const email = type === "email";
  const label = email ? t`Email` : t`Phone`;
  return (
    <div className="flex flex-col gap-2">
      {values.map((value, index) => (
        <div className="flex items-end gap-2" key={index}>
          <LabeledInput
            label={index === 0 ? label : `${label} ${index + 1}`}
            type={type}
            autoComplete={index === 0 ? type : `section-contact${index} ${type}`}
            maxLength={email ? vaultRecordLimits.email : vaultRecordLimits.phone}
            value={value}
            onChange={(next) =>
              onChange(values.map((current, position) => (position === index ? next : current)))
            }
          />
          {index > 0 ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={email ? t`Remove email` : t`Remove phone`}
              onClick={() => onChange(values.filter((_, position) => position !== index))}
            >
              <X aria-hidden />
            </Button>
          ) : null}
        </div>
      ))}
      {values.length < vaultRecordLimits.contactMethods ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => onChange([...values, ""])}
        >
          <Plus aria-hidden />
          {email ? t`Add an email` : t`Add a phone`}
        </Button>
      ) : null}
    </div>
  );
}
