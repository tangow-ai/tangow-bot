import { useLingui } from "@lingui/react/macro";
import type { VaultRecordDetail, VaultRecordKind, VaultRecordSummary } from "@tangow/contracts";
import { vaultRecordLimits } from "@tangow/contracts";
import { maskedVaultCard, vaultRecordDraft, vaultRecordReady } from "@tangow/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@tangow/ui-web";
import { Contact, CreditCard, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";
import { PendingRead, useConfirm } from "./bot-page/page-kit";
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

export function VaultRecordDialog({
  kind,
  summary,
  onClose,
  onSaved,
}: {
  kind: VaultRecordKind;
  summary?: VaultRecordSummary;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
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

  async function save(draft: ReturnType<typeof vaultRecordDraft>) {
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
    if (!summary || busy || !(await confirm(t`Remove ${summary.label || t`Card`}?`, t`Remove`)))
      return;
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
        className="flex max-h-11/12 flex-col overflow-y-auto"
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
            busy={busy}
            onSave={(draft) => void save(draft)}
            onCancel={cancelEdit}
            error={error}
          />
        ) : detail ? (
          <>
            <dl className="divide-y divide-border overflow-hidden rounded-card border border-border">
              {detail.kind === "card" ? (
                <>
                  <VaultDetailRow label={t`Card number`}>
                    {maskedVaultCard(detail.last4)}
                  </VaultDetailRow>
                  {detail.holder ? (
                    <VaultDetailRow label={t`Name on card`}>{detail.holder}</VaultDetailRow>
                  ) : null}
                  <VaultDetailRow label={t`Expires`}>{detail.expiry}</VaultDetailRow>
                  {detail.billingAddress ? (
                    <VaultDetailRow label={t`Billing address`}>
                      {detail.billingAddress}
                    </VaultDetailRow>
                  ) : null}
                </>
              ) : (
                <>
                  <VaultDetailRow label={t`Email`}>{detail.email}</VaultDetailRow>
                  <VaultDetailRow label={t`Phone`}>{detail.phone}</VaultDetailRow>
                  {detail.address ? (
                    <VaultDetailRow label={t`Address`}>{detail.address}</VaultDetailRow>
                  ) : null}
                </>
              )}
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
  busy,
  error,
  onSave,
  onCancel,
}: {
  kind: VaultRecordKind;
  detail?: VaultRecordDetail;
  busy: boolean;
  error: string;
  onSave: (draft: ReturnType<typeof vaultRecordDraft>) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState(() => vaultRecordDraft(kind, detail));
  const [billingOpen, setBillingOpen] = useState(
    Boolean(detail?.kind === "card" && detail.billingAddress),
  );
  const ready = vaultRecordReady(draft, Boolean(detail));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && ready)
          onSave(draft.kind === "card" ? { ...draft, number: draft.number.trim() } : draft);
      }}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
        {draft.kind === "card" ? (
          <>
            <LabeledInput
              label={t`Card number`}
              value={draft.number}
              type="password"
              inputMode="numeric"
              autoComplete="off"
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
                maxLength={vaultRecordLimits.expiry}
                onChange={(expiry) => setDraft({ ...draft, expiry })}
              />
            </div>
            <div className="grid grid-cols-2 items-end gap-4">
              <LabeledInput
                label={t`Name on card (Optional)`}
                value={draft.holder}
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
            {billingOpen ? (
              <LabeledInput
                label={t`Billing address (Optional)`}
                value={draft.billingAddress}
                maxLength={vaultRecordLimits.address}
                onChange={(billingAddress) => setDraft({ ...draft, billingAddress })}
              />
            ) : (
              <Button
                type="button"
                className="self-start"
                variant="outline"
                onClick={() => setBillingOpen(true)}
              >
                <Plus aria-hidden />
                {t`Add a billing address (Optional)`}
              </Button>
            )}
          </>
        ) : (
          <>
            <LabeledInput
              label={t`Full name`}
              value={draft.fullName}
              maxLength={vaultRecordLimits.name}
              onChange={(fullName) => setDraft({ ...draft, fullName })}
            />
            <div className="grid grid-cols-2 gap-4">
              <LabeledInput
                label={t`Email`}
                value={draft.email}
                placeholder="a@example.com"
                type="email"
                maxLength={vaultRecordLimits.email}
                onChange={(email) => setDraft({ ...draft, email })}
              />
              <LabeledInput
                label={t`Phone`}
                value={draft.phone}
                type="tel"
                maxLength={vaultRecordLimits.phone}
                onChange={(phone) => setDraft({ ...draft, phone })}
              />
            </div>
            <LabeledInput
              label={t`Address (Optional)`}
              value={draft.address}
              maxLength={vaultRecordLimits.address}
              onChange={(address) => setDraft({ ...draft, address })}
            />
          </>
        )}
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
      </fieldset>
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
