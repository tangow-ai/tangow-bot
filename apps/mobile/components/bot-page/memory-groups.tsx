import { memoryAppNames, memoryDate, memoryOrigin, useObservations } from "@tangow/chat-ui/memory";
import type { BotSharing, MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { channelMemoryGroup, memoryGroupLines, showsTeamMemory } from "@tangow/core";
import { useIsFocused, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Platform } from "react-native";
import { accountMemory, observations } from "../../lib/account-memory";
import { rpc } from "../../lib/api";
import { dateLocaleForUi, t, useI18n } from "../../lib/i18n";
import { openChat } from "../../lib/tab-navigation";
import { Group, GroupAction, LoadFailed, LoadingRows, QuietLine, Row, useFocusedRead } from "./kit";

export function MemoryGroups({
  botId,
  groupId,
  supportsRemoved,
  epoch,
  readOnly,
}: {
  botId?: string;
  groupId?: string;
  supportsRemoved?: boolean;
  epoch?: number;
  readOnly?: boolean;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string | null>());
  const { read, retry, reload } = useFocusedRead(async () => {
    if (groupId)
      return {
        groups: [channelMemoryGroup(await rpc<MemoryRecord[]>("memory/listRecords", { groupId }))],
      };
    if (!botId) return { groups: await accountMemory() };
    const [records, notes, sharing, removed] = await Promise.all([
      rpc<MemoryRecord[]>("memory/listRecords", { botId }).catch(() => null),
      rpc<MemoryDocument[]>("memory/list", { botId }),
      rpc<BotSharing>("bots/sharing", { botId }).catch(() => null),
      supportsRemoved
        ? rpc<MemoryRecord[]>("memory/listRecords", { botId, removed: true }).catch(() => [])
        : [],
    ]);
    return { records, notes, sharing, removed };
  }, [botId, groupId, epoch, supportsRemoved]);
  if (read.kind !== "ready")
    return (
      <Group label={t("Memory")}>
        {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
      </Group>
    );

  const date = new Intl.DateTimeFormat(dateLocaleForUi(), { dateStyle: "medium" });
  async function deleteTeam(id: string) {
    try {
      await rpc("memory/delete", { id });
      reload();
    } catch {
      retry();
      Alert.alert(t("Could not delete memory"));
    }
  }

  function line(record: MemoryRecord) {
    if (record.scope === "team")
      return (
        <MemoryDetails
          key={record.id}
          record={record}
          readOnly={readOnly}
          onDelete={() => void deleteTeam(record.id)}
        />
      );
    return (
      <Row
        key={record.id}
        label={record.text}
        labelLines={0}
        chevron
        onPress={() =>
          router.push({ pathname: "/bot-memory", params: { botId, groupId, recordId: record.id } })
        }
      />
    );
  }
  function note(doc: MemoryDocument) {
    return (
      <Row
        key={doc.id}
        label={doc.path}
        subline={botId ? date.format(new Date(doc.updatedAt)) : null}
        chevron
        onPress={() =>
          router.push({ pathname: "/bot-memory", params: { botId, documentId: doc.id } })
        }
      />
    );
  }

  if (read.value.groups) {
    const { groups } = read.value;
    return groups.map((group) => {
      const { spaceId, spaceName } = group;
      const { visible, count } = memoryGroupLines(group, expanded.has(spaceId));
      return (
        <Group
          key={spaceId ?? "user"}
          label={
            groupId
              ? t("Memory")
              : spaceName === null
                ? t("About you")
                : t("About {spaceName}", { spaceName })
          }
          trailing={
            <GroupAction
              label={t("Add")}
              onPress={() =>
                router.push({
                  pathname: "/bot-memory",
                  params: { add: "1", groupId, spaceId: spaceId ?? undefined },
                })
              }
            />
          }
        >
          {!count ? <Row muted label={t("Nothing yet")} /> : null}
          {visible.map((item) => ("text" in item ? line(item) : note(item)))}
          {visible.length < count ? (
            <Row
              muted
              label={t("Show all {count}", { count })}
              onPress={() => setExpanded((current) => new Set(current).add(spaceId))}
            />
          ) : null}
        </Group>
      );
    });
  }

  async function restore(id: string) {
    setRestoring(true);
    try {
      await rpc("memory/restore", { id });
      reload();
    } catch {
      Alert.alert(t("Could not save"));
    } finally {
      setRestoring(false);
    }
  }

  const { records, notes, sharing, removed } = read.value;
  const failure = records === null ? <LoadFailed onRetry={retry} /> : null;
  function section(
    scope: "bot" | "team",
    label: string,
    docs: MemoryDocument[] = [],
    showEmpty = false,
  ) {
    const rows = records?.filter((record) => record.scope === scope) ?? [];
    const count = scope === "bot" && !readOnly ? removed.length : 0;
    const empty = !rows.length && !docs.length && !count;
    if (empty && (!showEmpty || !records)) return null;
    return (
      <Group label={label}>
        {empty ? <QuietLine>{t("Nothing remembered yet")}</QuietLine> : null}
        {rows.map(line)}
        {docs.map(note)}
        {count ? (
          <MemoryDisclosure
            label={t("Removed {count}", { count })}
            collapsed={t("Removed {count}, collapsed", { count })}
            open={open}
            onToggle={() => setOpen(!open)}
          />
        ) : null}
        {count && open
          ? removed.map(({ id, text, endedAt }) => (
              <Row
                key={id}
                muted
                label={text}
                labelLines={0}
                subline={t("Removed {date}", { date: memoryDate(endedAt!, locale) })}
                control={
                  <GroupAction
                    emphasized
                    label={t("Restore")}
                    accessibilityLabel={t("Restore {name}", { name: text })}
                    disabled={restoring}
                    onPress={() => void restore(id)}
                  />
                }
              />
            ))
          : null}
      </Group>
    );
  }
  const teamNotes = notes.filter((doc) => doc.scope === "team");
  return (
    <>
      {failure}
      {section(
        "bot",
        t("Memory"),
        notes.filter((doc) => doc.scope === "bot"),
        true,
      )}
      {section(
        "team",
        t("Team memory"),
        teamNotes,
        !!sharing && showsTeamMemory(sharing, teamNotes),
      )}
    </>
  );
}

export function MemoryDetails({
  record,
  readOnly,
  onDelete,
  onLeave,
}: {
  record: MemoryRecord;
  readOnly?: boolean;
  onDelete: () => void;
  onLeave?: (leave: () => void) => void;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const { t } = useI18n();
  const { text, source, createdAt, canDelete } = record;
  const name = memoryOrigin(record);
  const date = new Intl.DateTimeFormat(dateLocaleForUi(), { dateStyle: "medium" });
  const origin = [name, date.format(new Date(createdAt))].filter(Boolean).join(", ");
  const team = record.scope === "team";
  function showSource() {
    if (!source) return;
    openChat(router, navigation.getState(), {
      pathname: "/thread",
      params: {
        botId: source.botId,
        ...(source.spaceId && { spaceId: source.spaceId }),
        ...(source.messageId && { messageId: source.messageId }),
      },
    });
  }
  return (
    <Row
      label={team ? text : origin}
      muted={!team}
      labelLines={0}
      subline={team ? origin : null}
      meta={
        source ? (
          <GroupAction
            label={t("Open in chat")}
            accessibilityLabel={`${t("Open in chat")} ${text}`}
            onPress={() => (onLeave ? onLeave(showSource) : showSource())}
          />
        ) : null
      }
      control={
        canDelete && !readOnly ? (
          <GroupAction
            label={t("Delete")}
            destructive
            accessibilityLabel={t("Delete {name}", { name: text })}
            onPress={() => confirmDelete(onDelete)}
          />
        ) : null
      }
    />
  );
}

function confirmDelete(onPress: () => void) {
  Alert.alert(t("Delete this memory?"), undefined, [
    { text: t("Cancel"), style: "cancel" },
    { text: t("Delete"), style: "destructive", onPress },
  ]);
}

function MemoryDisclosure({
  label,
  collapsed,
  open,
  onToggle,
}: {
  label: string;
  collapsed: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Row
      muted
      label={label}
      accessibilityLabel={Platform.OS === "ios" && !open ? collapsed : undefined}
      expanded={open}
      chevron={open ? "down" : true}
      onPress={onToggle}
    />
  );
}

export function Observations() {
  const { t, locale } = useI18n();
  const { rows, busy, resolve, failed } = useObservations(useIsFocused(), observations);
  const [open, setOpen] = useState(false);
  const count = rows.length;
  if (failed)
    return (
      <Group>
        <Row label={t("Could not load")} />
      </Group>
    );
  if (!count) return null;

  async function act(id: string, save: boolean) {
    try {
      await resolve(id, (input) =>
        rpc(save ? "memory/promoteObservation" : "memory/dismissObservation", input),
      );
    } catch {
      Alert.alert(save ? t("Could not save") : t("Could not delete memory"));
    }
  }

  return (
    <Group>
      <MemoryDisclosure
        label={t("Noticed in your apps {count}", { count })}
        collapsed={t("Noticed in your apps {count}, collapsed", { count })}
        open={open}
        onToggle={() => setOpen(!open)}
      />
      {open
        ? rows.map(({ id, text, apps, firstSeenAt }) => (
            <Row
              key={id}
              label={text}
              labelLines={0}
              subline={`${memoryAppNames(apps)} · ${t("since {date}", { date: memoryDate(firstSeenAt, locale) })}`}
              sublineLines={0}
              actions={
                <>
                  <GroupAction
                    emphasized
                    label={t("Save to memory")}
                    accessibilityLabel={`${t("Save to memory")} ${text}`}
                    hitSlop={13}
                    disabled={busy}
                    onPress={() => void act(id, true)}
                  />
                  <GroupAction
                    destructive
                    label={t("Delete")}
                    accessibilityLabel={t("Delete {name}", { name: text })}
                    hitSlop={13}
                    disabled={busy}
                    onPress={() => confirmDelete(() => void act(id, false))}
                  />
                </>
              }
            />
          ))
        : null}
    </Group>
  );
}
