import { useLingui } from "@lingui/react/macro";
import type { MemoryRecord } from "@tangow/contracts";
import { Button, SettingRow } from "@tangow/ui-web";
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "../lib/rpc";
import { SettingsGroup, useConfirm } from "./bot-page/page-kit";

export type MemorySource = NonNullable<MemoryRecord["source"]>;

export function useMemoryRecords(botId?: string, epoch?: number) {
  const { t } = useLingui();
  const [records, setRecords] = useState<MemoryRecord[]>([]);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    const rows = await rpc.memory.listRecords({ botId });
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
      await rpc.memory.delete({ id });
      generation.current += 1;
      setRecords((current) => current.filter((row) => row.id !== id));
    },
  };
}

export function MemoryLines({
  records,
  remove,
  onSource,
  spaceName,
}: {
  records: MemoryRecord[];
  remove: (id: string) => Promise<void>;
  onSource: (source: MemorySource) => void;
  spaceName?: string;
}) {
  const { t, i18n } = useLingui();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string>();
  async function forget(id: string) {
    if (!(await confirm(t`Delete this memory?`, t`Delete`))) return;
    setError(undefined);
    try {
      await remove(id);
    } catch {
      setError(t`Could not delete memory`);
    }
  }
  const date = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" });
  function row({ id, text, createdAt, source, canDelete }: MemoryRecord) {
    return (
      <SettingRow
        key={id}
        label={
          <span dir="auto" className="block wrap-anywhere whitespace-pre-wrap">
            {text}
          </span>
        }
        subline={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <time dateTime={createdAt}>{date.format(new Date(createdAt))}</time>
            {source ? (
              <button
                type="button"
                className="rk-press hover:text-foreground underline underline-offset-2"
                onClick={() => onSource(source)}
              >{t`Open source`}</button>
            ) : null}
          </span>
        }
      >
        {canDelete ? (
          <Button
            type="button"
            variant="tertiary"
            size="icon"
            className="max-md:size-11"
            aria-label={t`Delete`}
            onClick={() => void forget(id)}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        ) : null}
      </SettingRow>
    );
  }
  const user = records.filter((record) => record.scope === "user");
  const space = records.filter((record) => record.scope === "space");
  return (
    <>
      {user.length ? <SettingsGroup label={t`About you`}>{user.map(row)}</SettingsGroup> : null}
      {space.length ? (
        <SettingsGroup label={t`About ${spaceName}`}>{space.map(row)}</SettingsGroup>
      ) : null}
      {records.filter((record) => record.scope === "bot" || record.scope === "team").map(row)}
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {dialog}
    </>
  );
}
