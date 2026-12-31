import { memoryDate } from "@tangow/chat-ui/memory";
import type { BotSharing, MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { memoryGroupLines, showsTeamMemory } from "@tangow/core";
import { useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Platform } from "react-native";
import { accountMemory, deleteAccountMemory } from "../../lib/account-memory";
import { rpc } from "../../lib/api";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import { openChat } from "../../lib/tab-navigation";
import { Group, GroupAction, LoadFailed, LoadingRows, QuietLine, Row, useFocusedRead } from "./kit";

export function MemoryGroups({
  botId,
  supportsRemoved,
  epoch,
  recordId,
}: {
  botId?: string;
  supportsRemoved?: boolean;
  epoch?: number;
  recordId?: string;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const [open, setOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string | null>());
  const { read, write, retry, reload } = useFocusedRead(async () => {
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
  }, [botId, epoch, supportsRemoved]);
  if (read.kind !== "ready")
    return (
      <Group label={t("Memory")}>
        {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
      </Group>
    );

  const date = new Intl.DateTimeFormat(dateLocaleForUi(), { dateStyle: "medium" });
  function forget(id: string) {
    Alert.alert(t("Delete this memory?"), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Delete"),
        style: "destructive",
        onPress: () => {
          const settle = write();
          (botId ? rpc("memory/delete", { id }) : deleteAccountMemory(id))
            .then(() => {
              if (!botId) {
                if (navigation.isFocused()) router.back();
                return;
              }
              settle((current) =>
                current.kind === "ready" && current.value.records
                  ? {
                      kind: "ready",
                      value: {
                        ...current.value,
                        records: current.value.records.filter((row) => row.id !== id),
                      },
                    }
                  : current,
              );
            })
            .catch(() => {
              retry();
              Alert.alert(t("Could not delete memory"));
            });
        },
      },
    ]);
  }
  function detail({ id, text, source, createdAt, canDelete, scope: recordScope }: MemoryRecord) {
    return (
      <Row
        key={id}
        label={text}
        labelLines={0}
        subline={[source?.botName, date.format(new Date(createdAt))].filter(Boolean).join(", ")}
        meta={
          source ? (
            <GroupAction
              label={t("Open in chat")}
              accessibilityLabel={`${t("Open in chat")} ${text}`}
              onPress={() =>
                openChat(router, navigation.getState(), {
                  pathname: "/thread",
                  params: {
                    botId: source.botId,
                    ...(source.spaceId && { spaceId: source.spaceId }),
                    ...(source.messageId && { messageId: source.messageId }),
                  },
                })
              }
            />
          ) : null
        }
        control={
          canDelete ? (
            <GroupAction
              label={t("Delete")}
              emphasized={recordScope === "bot"}
              destructive={!botId}
              accessibilityLabel={t("Delete {name}", { name: text })}
              onPress={() => forget(id)}
            />
          ) : null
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
    if (recordId) {
      const row = groups.flatMap((group) => group.records).find((record) => record.id === recordId);
      return <Group>{row ? detail(row) : <QuietLine>{t("Nothing yet")}</QuietLine>}</Group>;
    }
    return groups.map((group) => {
      const { spaceId, spaceName } = group;
      const { visible, count } = memoryGroupLines(group, expanded.has(spaceId));
      return (
        <Group
          key={spaceId ?? "user"}
          label={spaceName === null ? t("About you") : t("About {spaceName}", { spaceName })}
        >
          {!count ? <Row muted label={t("Nothing yet")} /> : null}
          {visible.map((line) =>
            "text" in line ? (
              <Row
                key={line.id}
                label={line.text}
                labelLines={0}
                chevron
                onPress={() => router.push({ pathname: "/memory", params: { recordId: line.id } })}
              />
            ) : (
              note(line)
            ),
          )}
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
    const count = scope === "bot" ? removed.length : 0;
    const empty = !rows.length && !docs.length && !count;
    if (empty && (!showEmpty || !records)) return null;
    return (
      <Group label={label}>
        {empty ? <QuietLine>{t("Nothing remembered yet")}</QuietLine> : null}
        {rows.map(detail)}
        {docs.map(note)}
        {count ? (
          <Row
            muted
            label={t("Removed {count}", { count })}
            accessibilityLabel={
              Platform.OS === "ios" && !open
                ? t("Removed {count}, collapsed", { count })
                : undefined
            }
            expanded={open}
            chevron={open ? "down" : true}
            onPress={() => setOpen(!open)}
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
