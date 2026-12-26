import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { AccountMemoryGroup, MemoryDocument } from "@tangow/contracts";
import { legacyMemoryGroups, memoryGroupLines } from "@tangow/core";
import { SettingRow } from "@tangow/ui-web";
import { useEffect, useState } from "react";
import { downloadArtifactBytes } from "../lib/artifact-open";
import { rpc } from "../lib/rpc";
import { SettingsGroup } from "./bot-page/page-kit";
import { MemoryDocumentEditor } from "./KnowledgeSection";
import type { MemorySource } from "./MemoryLines";
import { MemoryLine } from "./MemoryLines";
import { MemoryModelSetting } from "./model-settings/memory-model-setting";

async function loadGroups() {
  try {
    return await rpc.memory.account();
  } catch (error) {
    if (!(error instanceof ORPCError && error.status === 404)) throw error;
    const [spaces, records, documents] = await Promise.all([
      rpc.spaces.list(),
      rpc.memory.listRecords({}).catch((error) => {
        if (error instanceof ORPCError && error.status === 404) return [];
        throw error;
      }),
      rpc.memory.list({ scope: "user" }),
    ]);
    return legacyMemoryGroups(spaces.current, records, documents);
  }
}

export function AccountMemory({ onSource }: { onSource: (source: MemorySource) => void }) {
  const { t } = useLingui();
  const [groups, setGroups] = useState<AccountMemoryGroup[]>([]);
  const [expanded, setExpanded] = useState(new Set<string | null>());
  const [openId, setOpenId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    loadGroups().then(
      (groups) => {
        if (active) setGroups(groups);
      },
      () => {
        if (active) setError(t`Could not load`);
      },
    );
    return () => {
      active = false;
    };
  }, [t]);

  function heading({ spaceName }: AccountMemoryGroup) {
    return spaceName === null ? t`About you` : t`About ${spaceName}`;
  }

  function replaceDocument(updated: MemoryDocument) {
    setGroups((groups) =>
      groups.map((group) => ({
        ...group,
        documents: group.documents.map((doc) => (doc.id === updated.id ? updated : doc)),
      })),
    );
  }

  async function refreshDraft(doc: MemoryDocument) {
    try {
      // Keep the editor in place even if the newer revision changed the note's sort position.
      const current = (await loadGroups())
        .flatMap((group) => group.documents)
        .find((item) => item.id === doc.id);
      if (current) replaceDocument(current);
    } catch {
      setError(t`Could not load`);
    }
  }

  async function remove(id: string) {
    try {
      await rpc.memory.delete({ id, account: true });
    } catch (error) {
      setGroups(await loadGroups());
      throw error;
    }
    setGroups((groups) =>
      groups
        .map((group) => ({
          ...group,
          records: group.records.filter((record) => record.id !== id),
        }))
        .filter(
          (group) => group.spaceId === null || group.records.length || group.documents.length,
        ),
    );
  }

  async function download() {
    setBusy(true);
    setError(undefined);
    try {
      const fresh = await loadGroups();
      setGroups(fresh);
      const markdown = fresh
        .map((group) =>
          [
            `# ${heading(group)}`,
            group.records.map((row) => `- ${row.createdAt.slice(0, 10)} ${row.text}`).join("\n"),
            ...group.documents.map((doc) => `## ${doc.path}\n\n${doc.content}`),
          ]
            .filter(Boolean)
            .join("\n\n"),
        )
        .join("\n\n");
      downloadArtifactBytes("memory.md", "text/markdown", new TextEncoder().encode(markdown));
    } catch {
      setError(t`Could not load`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="account-memory" className="flex flex-col gap-6">
      <MemoryModelSetting />
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {groups.map((group) => {
        const { spaceId } = group;
        const { visible, count } = memoryGroupLines(group, expanded.has(spaceId));
        return (
          <SettingsGroup phoneRows key={spaceId ?? "user"} label={heading(group)}>
            {!count ? (
              <SettingRow
                phoneRows
                label={<span className="text-muted-foreground">{t`Nothing remembered yet`}</span>}
              />
            ) : null}
            {visible.map((line) =>
              "text" in line ? (
                <MemoryLine
                  key={line.id}
                  record={line}
                  disabled={busy}
                  onSource={onSource}
                  remove={remove}
                />
              ) : (
                <div key={line.id}>
                  <SettingRow
                    phoneRows
                    label={line.path}
                    disabled={busy}
                    aria-expanded={openId === line.id}
                    chevron={openId !== line.id}
                    onClick={() => setOpenId(openId === line.id ? undefined : line.id)}
                  />
                  {openId === line.id ? (
                    <MemoryDocumentEditor
                      account
                      doc={line}
                      onSaving={setBusy}
                      onConflict={() => refreshDraft(line)}
                      onSaved={async (updated) => {
                        // A cleared note can remove the entire group.
                        try {
                          setGroups(await loadGroups());
                        } catch {
                          replaceDocument(updated);
                          setError(t`Could not load`);
                        }
                        setOpenId(undefined);
                      }}
                      onCancel={() => setOpenId(undefined)}
                    />
                  ) : null}
                </div>
              ),
            )}
            {visible.length < count ? (
              <SettingRow
                phoneRows
                label={<span className="text-muted-foreground">{t`Show all ${count}`}</span>}
                onClick={() => setExpanded((current) => new Set(current).add(spaceId))}
              />
            ) : null}
          </SettingsGroup>
        );
      })}
      {groups.some((group) => group.records.length || group.documents.length) ? (
        <button
          type="button"
          className="rk-press mx-3.5 self-start text-meta text-muted-foreground hover:text-foreground"
          disabled={busy || !!openId}
          onClick={() => void download()}
        >{t`Download as markdown`}</button>
      ) : null}
    </div>
  );
}
