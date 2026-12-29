import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { MemoryRecord } from "@tangow/contracts";
import { Button, SettingRow } from "@tangow/ui-web";
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "../lib/rpc";
import { useConfirm } from "./bot-page/page-kit";

export type MemorySource = NonNullable<MemoryRecord["source"]>;

export function useMemoryRecords(botId: string, epoch?: number) {
  const { t } = useLingui();
  const [records, setRecords] = useState<MemoryRecord[]>([]);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    const rows = await rpc.memory.listRecords({ botId }).catch((error) => {
      // Servers predating records expose only the existing notes.
      if (error instanceof ORPCError && error.code === "NOT_FOUND") return [];
      throw error;
    });
    if (generation.current === current) {
      setRecords(rows);
      setError(undefined);
    }
    return rows;
  }, [botId]);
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
    error,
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
  const { id, text, createdAt, source, canDelete } = record;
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
        {source?.botName ? `${source.botName}, ` : null}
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
  const action = canDelete ? (
    <Button
      type="button"
      variant="tertiary"
      size={personal ? "capsule" : "icon"}
      disabled={disabled}
      className={personal ? "text-destructive" : "max-md:size-11"}
      aria-label={t`Delete ${record.text}`}
      onClick={() => void forget()}
    >
      {personal ? t`Delete` : <Trash2 aria-hidden="true" />}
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
