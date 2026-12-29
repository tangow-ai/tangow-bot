import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { memoryDate, memoryOrigin } from "@tangow/chat-ui/memory";
import type { MemoryRecord } from "@tangow/contracts";
import { memorySaveInput } from "@tangow/core";
import { Button, SettingRow, Textarea } from "@tangow/ui-web";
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
        if ((await refresh()).some((row) => row.id === id)) throw error;
        return;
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

export function useMemoryEditor(refresh: () => Promise<unknown>) {
  const { t } = useLingui();
  const [openId, setOpenId] = useState<string>();
  // A refresh can drop the open memory while its draft is still unsaved.
  const [record, setRecord] = useState<MemoryRecord>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  function open(id?: string, record?: MemoryRecord) {
    setOpenId(id);
    setRecord(record);
    setDirty(false);
  }
  async function close(reload: boolean) {
    open();
    if (!reload) return;
    setError(undefined);
    setBusy(true);
    try {
      await refresh();
    } catch {
      setError(t`Could not load`);
    } finally {
      setBusy(false);
    }
  }
  return { openId, open, record, locked: busy || dirty, setDirty, busy, setBusy, error, close };
}

type LineProps = {
  editor: ReturnType<typeof useMemoryEditor>;
  remove: (id: string) => Promise<void>;
  onSource?: (source: MemorySource) => void;
  groupId?: string;
  record: MemoryRecord;
};

export function MemoryLine(props: LineProps) {
  const { record, editor } = props;
  if (record.scope === "team" || editor.openId === record.id) return <MemoryEditor {...props} />;
  return (
    <SettingRow
      phoneRows={record.scope !== "bot"}
      className={record.scope === "bot" ? "ps-2.5 pe-2.5" : undefined}
      label={
        <span dir="auto" className="block wrap-anywhere whitespace-pre-wrap">
          {record.text}
        </span>
      }
      disabled={editor.locked}
      chevron
      onClick={() => editor.open(record.id, record)}
    />
  );
}

export function MemoryEditor(
  props:
    | LineProps
    | {
        spaceId: string | null;
        groupId?: string;
        editor: ReturnType<typeof useMemoryEditor>;
      },
) {
  const { editor } = props;
  const existing = "record" in props ? props : undefined;
  const record = existing?.record;
  const { t, i18n } = useLingui();
  const { confirm, dialog } = useConfirm();
  const { busy, setBusy, close } = editor;
  const [draft, setDraft] = useState(record?.text ?? "");
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = draft.trim();
  const canSave = !busy && !conflict && !!text && text !== record?.text;
  useEffect(() => {
    // The field loses focus while it is disabled, so a failed save takes it back.
    if (busy || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(field.current.value.length, field.current.value.length);
  }, [busy]);

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError(undefined);
    try {
      await rpc.memory.save(
        memorySaveInput(
          text,
          record?.id,
          props.groupId,
          "spaceId" in props ? props.spaceId : undefined,
        ),
      );
      await close(true);
    } catch (failure) {
      const stale = failure instanceof ORPCError && failure.code === "CONFLICT";
      setConflict(stale);
      setError(stale ? t`Memory changed elsewhere. Your edits weren’t saved.` : t`Could not save`);
      setBusy(false);
    }
  }

  async function forget() {
    if (!existing || !(await confirm(t`Delete this memory?`, t`Delete`))) return;
    setBusy(true);
    setError(undefined);
    try {
      await existing.remove(existing.record.id);
      await close(false);
    } catch {
      setError(t`Could not delete memory`);
    } finally {
      setBusy(false);
    }
  }

  const team = record?.scope === "team";
  const personal = record?.scope !== "bot";
  const name = record && memoryOrigin(record);
  const source = record?.source;
  const metadata = record ? (
    <span className="flex flex-wrap items-baseline gap-x-3 text-meta text-muted-foreground">
      <span>
        {name ? `${name}, ` : null}
        <time dateTime={record.createdAt}>
          {new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" }).format(
            new Date(record.createdAt),
          )}
        </time>
      </span>
      {source && existing?.onSource ? (
        <button
          type="button"
          className="rk-press hover:text-foreground underline underline-offset-2 max-md:min-h-11"
          disabled={editor.locked}
          aria-label={`${t`Open in chat`} ${record.text}`}
          onClick={() => existing.onSource?.(source)}
        >{t`Open in chat`}</button>
      ) : null}
    </span>
  ) : null;
  const action = record?.canDelete ? (
    <Button
      type="button"
      variant="tertiary"
      size={team ? "icon" : "capsule"}
      disabled={busy || conflict}
      className={team ? "max-md:size-11" : "text-destructive max-md:min-h-11"}
      aria-label={t`Delete ${record.text}`}
      onClick={() => void forget()}
    >
      {team ? <Trash2 aria-hidden="true" /> : t`Delete`}
    </Button>
  ) : null;

  return (
    <>
      {record && team ? (
        <SettingRow
          className="ps-2.5 pe-2.5"
          label={
            <span dir="auto" className="block wrap-anywhere whitespace-pre-wrap">
              {record.text}
            </span>
          }
          subline={metadata}
        >
          {action}
        </SettingRow>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: catches Escape from the field and its buttons
        <div
          className={personal ? "px-4 py-3 md:px-3.5" : "px-2.5 py-3"}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            event.preventDefault();
            event.stopPropagation();
            void close(!!error);
          }}
        >
          <Textarea
            ref={field}
            aria-label={t`Memory`}
            dir="auto"
            rows={1}
            className="min-h-9 resize-none"
            value={draft}
            disabled={busy}
            onChange={(event) => {
              setDraft(event.target.value);
              editor.setDirty(event.target.value.trim() !== (record?.text ?? ""));
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void save();
              }
            }}
          />
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {metadata}
            <div className="ms-auto flex items-center gap-2">
              {action}
              <Button
                type="button"
                variant="tertiary"
                size="capsule"
                className="text-foreground max-md:min-h-11"
                disabled={busy}
                onClick={() => void close(!!error)}
              >{t`Cancel`}</Button>
              <Button
                type="button"
                variant="capsule"
                size="capsule"
                className="max-md:min-h-11"
                disabled={!canSave}
                onClick={() => void save()}
              >{t`Save`}</Button>
            </div>
          </div>
        </div>
      )}
      {error ? (
        <p role="alert" className="px-3.5 pb-3 text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {dialog}
    </>
  );
}
