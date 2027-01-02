import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { AgentSecret, Bot, VaultBots } from "@tangow/contracts";
import { AGENT_SECRET_NAME_PATTERN } from "@tangow/contracts";
import { keepHiddenVaultBots, sameVaultBots } from "@tangow/core";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@tangow/ui-web";
import { useState } from "react";
import { rpc } from "../lib/rpc";
import { useConfirm } from "./bot-page/page-kit";
import { VaultBotPicker } from "./VaultBotPicker";
import { LabeledInput } from "./vault-fields";

export function VaultEnvironmentSecretDialog({
  item,
  bots,
  onClose,
  onSaved,
  onExisting,
}: {
  item?: AgentSecret;
  bots: readonly Pick<Bot, "id" | "name">[];
  onClose: () => void;
  onSaved: () => void;
  onExisting: (item: AgentSecret) => void;
}) {
  const { t } = useLingui();
  const { confirm, dialog } = useConfirm();
  const [name, setName] = useState(item?.name ?? "");
  const [value, setValue] = useState("");
  const [selection, setSelection] = useState<VaultBots>(item?.bots ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const validName = AGENT_SECRET_NAME_PATTERN.test(name.trim());
  const changedBots = item !== undefined && !sameVaultBots(selection, item.bots);

  async function save() {
    if (busy) return;
    setSubmitted(true);
    if (!validName || (!value && (!item || !changedBots))) return;
    setBusy(true);
    setError("");
    try {
      if (!item) {
        await rpc.agentSecrets.put({ name, value, bots: selection, createOnly: true });
      } else if (value) {
        await rpc.agentSecrets.put({
          name: item.name,
          value,
          bots: changedBots ? selection : undefined,
        });
      } else {
        await rpc.agentSecrets.setBots({ id: item.id, bots: selection });
      }
      onSaved();
    } catch (cause) {
      if (!item && cause instanceof ORPCError && cause.code === "CONFLICT") setConflict(true);
      else setError(t`Could not save`);
    } finally {
      setBusy(false);
    }
  }

  async function openExisting() {
    setConflict(false);
    setBusy(true);
    try {
      const existing = (await rpc.agentSecrets.list()).find(
        (secret) => secret.name === name.trim(),
      );
      if (existing) onExisting(existing);
      else setError(t`Could not load`);
    } catch {
      setError(t`Could not load`);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!item || busy || !(await confirm(t`Remove ${item.name}?`, t`Remove`))) return;
    setBusy(true);
    setError("");
    try {
      await rpc.agentSecrets.remove({ id: item.id });
      onSaved();
    } catch {
      setError(t`Could not remove`);
    } finally {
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
        data-testid="vault-environment-secret-dialog"
        className="max-h-11/12 overflow-y-auto"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{item ? t`Edit environment secret` : t`New environment secret`}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset className="flex min-w-0 flex-col gap-4" disabled={busy}>
            <LabeledInput
              label={t`Name`}
              value={name}
              onChange={setName}
              error={
                submitted && !validName
                  ? t`Use uppercase letters, digits or underscores, starting with a letter or underscore (64 characters max).`
                  : undefined
              }
              readOnly={Boolean(item)}
              autoComplete="off"
            />
            <LabeledInput
              label={t`Value`}
              type="password"
              autoComplete="new-password"
              value={value}
              onChange={setValue}
              maxLength={16_384}
            />
            <VaultBotPicker
              selection={selection}
              allowAll
              bots={bots}
              disabled={busy}
              onChange={(next) => setSelection(keepHiddenVaultBots(next, item?.bots ?? [], bots))}
            />
            <p className="text-meta text-muted-foreground">{t`Anyone in this space who uses the selected bots can use this value.`}</p>
            {error ? (
              <p role="alert" className="text-meta text-destructive">
                {error}
              </p>
            ) : null}
          </fieldset>
          <DialogFooter className="flex-row justify-end">
            {item ? (
              <Button
                type="button"
                variant="ghost"
                className="me-auto text-destructive"
                disabled={busy}
                onClick={() => void remove()}
              >{t`Remove`}</Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >{t`Cancel`}</Button>
            <Button
              type="submit"
              disabled={busy || (!value && (!item || !changedBots))}
            >{t`Save`}</Button>
          </DialogFooter>
        </form>
        {dialog}
        <AlertDialog open={conflict} onOpenChange={setConflict}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t`An environment secret with this name already exists.`}</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t`Cancel`}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => void openExisting()}
              >{t`Edit existing secret`}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
