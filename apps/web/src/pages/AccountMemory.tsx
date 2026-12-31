import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import {
  memoryAppNames,
  memoryDate,
  nightAppSwitchLabel,
  useNightApps,
  useObservations,
} from "@tangow/chat-ui/memory";
import type { AccountMemoryGroup, MemoryDocument } from "@tangow/contracts";
import { channelMemoryGroup, legacyMemoryGroups, memoryGroupLines } from "@tangow/core";
import { Button, SettingRow, Switch } from "@tangow/ui-web";
import { useEffect, useState } from "react";
import { downloadArtifactBytes } from "../lib/artifact-open";
import { rpc } from "../lib/rpc";
import { SettingsGroup, useConfirm } from "./bot-page/page-kit";
import { MemoryDocumentEditor } from "./KnowledgeSection";
import type { MemorySource } from "./MemoryLines";
import { MemoryDisclosure, MemoryEditor, MemoryLine, useMemoryEditor } from "./MemoryLines";
import { MemoryModelSetting } from "./model-settings/memory-model-setting";
import { useModelSettings } from "./model-settings/use-model-settings";

async function loadGroups(groupId?: string) {
  if (groupId) return [channelMemoryGroup(await rpc.memory.listRecords({ groupId }))];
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

function missingRoute(error: unknown): never[] {
  if (error instanceof ORPCError && error.status === 404) return [];
  throw error;
}

const readApps = () => rpc.memory.nightApps().catch(missingRoute);
const readObservations = () => rpc.memory.observations().catch(missingRoute);

export function AccountMemory({
  appsOpen,
  onOpenApps,
  onSource,
}: {
  onSource: (source: MemorySource) => void;
  appsOpen: boolean;
  onOpenApps: () => void;
}) {
  const { t } = useLingui();
  const settings = useModelSettings();
  const night = useNightApps(!!settings.me?.dreamOn, readApps, rpc.memory.setNightRead);
  return (
    <>
      {appsOpen ? (
        <div className="flex flex-col gap-6">
          {night.groups.map(({ spaceId, label, apps }) => (
            <SettingsGroup key={spaceId} phoneRows label={label}>
              {apps.map((app) => (
                <SettingRow key={app.id} phoneRows label={app.name} subline={app.accountName}>
                  <Switch
                    aria-label={nightAppSwitchLabel(app, label)}
                    checked={app.nightRead}
                    disabled={night.saving}
                    onCheckedChange={(checked) => void night.toggle(app, checked)}
                  />
                </SettingRow>
              ))}
            </SettingsGroup>
          ))}
        </div>
      ) : null}
      {night.error ? (
        <p role="alert" className="text-meta text-destructive">
          {night.error === "save" ? t`Could not save` : t`Could not load`}
        </p>
      ) : null}
      <div data-testid="account-memory" className={appsOpen ? "hidden" : "flex flex-col gap-6"}>
        <MemoryModelSetting
          settings={settings}
          enabled={night.enabled}
          total={night.total}
          onOpenApps={onOpenApps}
        />
        <MemoryGroups
          onSource={onSource}
          showObservations={!!settings.me?.dreamOn && !appsOpen && !night.saving}
        />
      </div>
    </>
  );
}

export function MemoryGroups({
  groupId,
  onSource,
  showObservations,
}: {
  groupId?: string;
  onSource?: (source: MemorySource) => void;
  showObservations?: boolean;
}) {
  const { t } = useLingui();
  const [groups, setGroups] = useState<AccountMemoryGroup[]>([]);
  const [expanded, setExpanded] = useState(new Set<string | null>());
  const editor = useMemoryEditor(async () => setGroups(await loadGroups(groupId)));
  const { openId, open, locked, setDirty, busy, setBusy } = editor;
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    loadGroups(groupId).then(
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
  }, [groupId, t]);

  function heading({ spaceName }: AccountMemoryGroup) {
    if (groupId) return t`Memory`;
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
    await rpc.memory.delete(groupId ? { id, groupId } : { id, account: true });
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
    <>
      {error || editor.error ? (
        <p role="alert" className="text-meta text-destructive">
          {error ?? editor.error}
        </p>
      ) : null}
      {groups.map((group) => {
        const { spaceId } = group;
        const addId = `add:${spaceId ?? ""}`;
        const adding = openId === addId;
        const { visible, count } = memoryGroupLines(group, expanded.has(spaceId));
        return (
          <SettingsGroup
            phoneRows
            key={spaceId ?? "user"}
            label={heading(group)}
            trailing={
              <button
                type="button"
                className="rk-press relative hover:text-foreground after:absolute after:-inset-y-3 after:-inset-x-2"
                disabled={locked || adding}
                onClick={() => open(addId)}
              >{t`Add`}</button>
            }
          >
            {adding ? (
              <MemoryEditor key={addId} groupId={groupId} spaceId={spaceId} editor={editor} />
            ) : null}
            {!count && !adding ? (
              <SettingRow
                phoneRows
                label={<span className="text-muted-foreground">{t`Nothing yet`}</span>}
              />
            ) : null}
            {visible.map((line) =>
              "text" in line ? (
                <MemoryLine
                  key={line.id}
                  groupId={groupId}
                  record={line}
                  editor={editor}
                  onSource={onSource}
                  remove={remove}
                />
              ) : (
                <div key={line.id}>
                  <SettingRow
                    phoneRows
                    label={line.path}
                    disabled={locked}
                    aria-expanded={openId === line.id}
                    chevron={openId !== line.id}
                    onClick={() => open(openId === line.id ? undefined : line.id)}
                  />
                  {openId === line.id ? (
                    <MemoryDocumentEditor
                      account
                      doc={line}
                      onDirty={setDirty}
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
                        open();
                      }}
                      onCancel={() => open()}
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
      {showObservations ? <Observations /> : null}
      {!groupId && groups.some((group) => group.records.length || group.documents.length) ? (
        <button
          type="button"
          className="rk-press mx-3.5 self-start text-meta text-muted-foreground hover:text-foreground"
          disabled={busy || !!openId}
          onClick={() => void download()}
        >{t`Download as markdown`}</button>
      ) : null}
    </>
  );
}

function Observations() {
  const { t, i18n } = useLingui();
  const { rows, busy, resolve, failed } = useObservations(true, readObservations);
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const count = rows.length;
  if (failed) return <p role="alert" className="text-meta text-destructive">{t`Could not load`}</p>;
  if (!count) return null;

  async function act(id: string, save: boolean) {
    if (!save && !(await confirm(t`Delete this memory?`, t`Delete`))) return;
    setError(undefined);
    try {
      await resolve(id, save ? rpc.memory.promoteObservation : rpc.memory.dismissObservation);
    } catch {
      setError(save ? t`Could not save` : t`Could not delete memory`);
    }
  }

  return (
    <>
      <SettingsGroup phoneRows>
        <MemoryDisclosure
          phoneRows
          label={t`Noticed in your apps ${count}`}
          open={open}
          onToggle={() => setOpen(!open)}
        />
        {open
          ? rows.map((row) => {
              const { id, text, apps, firstSeenAt } = row;
              const date = memoryDate(firstSeenAt, i18n.locale);
              return (
                <SettingRow
                  key={id}
                  phoneRows
                  label={
                    <span dir="auto" className="block wrap-anywhere whitespace-pre-wrap">
                      {text}
                    </span>
                  }
                  subline={
                    <>
                      {memoryAppNames(apps)} · {t`since ${date}`}
                      <span className="mt-1 flex flex-wrap items-center gap-1 -ms-3">
                        <Button
                          type="button"
                          variant="tertiary"
                          size="capsule"
                          className="text-foreground max-md:min-h-11"
                          disabled={busy}
                          aria-label={`${t`Save to memory`} ${text}`}
                          onClick={() => void act(id, true)}
                        >{t`Save to memory`}</Button>
                        <Button
                          type="button"
                          variant="tertiary"
                          size="capsule"
                          className="text-destructive max-md:min-h-11"
                          disabled={busy}
                          aria-label={t`Delete ${row.text}`}
                          onClick={() => void act(id, false)}
                        >{t`Delete`}</Button>
                      </span>
                    </>
                  }
                />
              );
            })
          : null}
      </SettingsGroup>
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {dialog}
    </>
  );
}
