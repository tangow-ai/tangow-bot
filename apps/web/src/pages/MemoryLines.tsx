import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { memoryDate, memoryOrigin } from "@tangow/chat-ui/memory";
import type { MemoryRecord } from "@tangow/contracts";
import { Button, SettingRow } from "@tangow/ui-web";
import { ChevronDown, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "../lib/rpc";
import { useConfirm } from "./bot-page/page-kit";

export type MemorySource = NonNullable<MemoryRecord["source"]>;

export function useMemoryRecords(botId: string, owner: boolean, epoch?: number) {
  const { t } = useLingui();
  const [removed, setRemoved] = useState<MemoryRecord[]>([]);
  const [records, setRecords] = useState<MemoryRecord[]>([]);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    const [rows, past] = await Promise.all([
      rpc.memory.listRecords({ botId }).catch((error) => {
        // Servers predating records expose only the existing notes.
        if (error instanceof ORPCError && error.code === "NOT_FOUND") return [];
        throw error;
      }),
      owner
        ? rpc
            .me()
            .then((me) =>
              me.dreamOn === undefined ? [] : rpc.memory.listRecords({ botId, removed: true }),
            )
            .catch(() => [])
        : [],
    ]);
    if (generation.current === current) {
      setRemoved(past);
      setRecords(rows);
      setError(undefined);
    }
    return rows;
  }, [botId, owner]);
  useEffect(() => {
    let current = true;
    refresh().catch(() => {
      if (current) setError(t`Could not load`);
    });
    return () => {
      current = false;
      generation.current += 1;
    };
  }, [refresh, epoch, t]);
  return {
    records,
    removed,
    error,
    async restore(id: string) {
      const restored = await rpc.memory.restore({ id }).catch(() => null);
      try {
        await refresh();
        if (!restored) setError(t`Could not save`);
      } catch {
        setError(t`Could not load`);
      }
    },
    refresh,
    async remove(id: string) {
      try {
        await rpc.memory.delete({ id });
      } catch (error) {
        // Another device may already have removed this memory.
        await refresh();
        throw error;
      }
      generation.current += 1;
      setRecords((current) => current.filter((row) => row.id !== id));
    },
  };
}

export function MemoryDisclosure({
  label,
  open,
  onToggle,
  phoneRows,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  phoneRows?: boolean;
}) {
  return (
    <SettingRow
      phoneRows={phoneRows}
      className={phoneRows ? undefined : "ps-2.5 pe-2.5"}
      label={<span className="text-muted-foreground">{label}</span>}
      chevron={!open}
      value={open ? <ChevronDown aria-hidden className="size-4" /> : null}
      aria-expanded={open}
      onClick={onToggle}
    />
  );
}

export function RemovedMemories({ removed, restore }: ReturnType<typeof useMemoryRecords>) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = removed.length;
  if (!count) return null;
  return (
    <>
      <MemoryDisclosure label={t`Removed ${count}`} open={open} onToggle={() => setOpen(!open)} />
      {open
        ? removed.map(({ id, text, endedAt }) => {
            const date = memoryDate(endedAt!, i18n.locale);
            return (
              <SettingRow
                key={id}
                className="ps-2.5 pe-2.5"
                label={
                  <span
                    dir="auto"
                    className="block wrap-anywhere whitespace-pre-wrap text-muted-foreground"
                  >
                    {text}
                  </span>
                }
                subline={t`Removed ${date}`}
              >
                <Button
                  type="button"
                  variant="tertiary"
                  size="capsule"
                  className="text-foreground max-md:min-h-11"
                  disabled={busy}
                  aria-label={t`Restore ${text}`}
                  onClick={() => {
                    setBusy(true);
                    void restore(id).finally(() => setBusy(false));
                  }}
                >{t`Restore`}</Button>
              </SettingRow>
            );
          })
        : null}
    </>
  );
}

export function MemoryLine({
  record,
  remove,
  onSource,
  disabled,
}: {
  record: MemoryRecord;
  remove: (id: string) => Promise<void>;
  onSource: (source: MemorySource) => void;
  disabled?: boolean;
}) {
  const { t, i18n } = useLingui();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const { id, text, source, createdAt, canDelete } = record;
  const name = memoryOrigin(record);
  async function forget() {
    if (!(await confirm(t`Delete this memory?`, t`Delete`))) return;
    setError(undefined);
    try {
      await remove(id);
    } catch {
      setError(t`Could not delete memory`);
    }
  }
  const personal = record.scope === "user" || record.scope === "space";
  const label = (
    <span dir="auto" className="block wrap-anywhere whitespace-pre-wrap">
      {text}
    </span>
  );
  const metadata = (
    <span className="flex flex-wrap items-baseline gap-x-3">
      <span>
        {name ? `${name}, ` : null}
        <time dateTime={createdAt}>
          {new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" }).format(
            new Date(createdAt),
          )}
        </time>
      </span>
      {source ? (
        <button
          type="button"
          className="rk-press hover:text-foreground underline underline-offset-2"
          disabled={disabled}
          aria-label={`${t`Open in chat`} ${text}`}
          onClick={() => onSource(source)}
        >{t`Open in chat`}</button>
      ) : null}
    </span>
  );
  const textAction = record.scope !== "team";
  const action = canDelete ? (
    <Button
      type="button"
      variant="tertiary"
      size={textAction ? "capsule" : "icon"}
      disabled={disabled}
      className={
        personal
          ? "text-destructive"
          : textAction
            ? "text-foreground max-md:min-h-11"
            : "max-md:size-11"
      }
      aria-label={t`Delete ${record.text}`}
      onClick={() => void forget()}
    >
      {textAction ? t`Delete` : <Trash2 aria-hidden="true" />}
    </Button>
  ) : null;
  return (
    <>
      {personal ? (
        <>
          <SettingRow
            phoneRows
            label={label}
            chevron={!open}
            disabled={disabled}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          />
          {open ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pb-3 text-meta text-muted-foreground">
              {metadata}
              {action}
            </div>
          ) : null}
        </>
      ) : (
        <SettingRow className="ps-2.5 pe-2.5" label={label} subline={metadata}>
          {action}
        </SettingRow>
      )}
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {dialog}
    </>
  );
}
