import type {
  AccountMemoryGroup,
  BotSharing,
  MemoryDocument,
  MemoryRecord,
} from "@tangow/contracts";
import { legacyMemoryGroups, memoryGroupLines, showsTeamMemory } from "@tangow/core";
import { useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import type { MobileSpaceNavigation } from "../../lib/api";
import { rpc } from "../../lib/api";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import { openChat } from "../../lib/tab-navigation";
import { Group, GroupAction, LoadFailed, LoadingRows, QuietLine, Row, useFocusedRead } from "./kit";

export async function accountMemory() {
  try {
    return await rpc<AccountMemoryGroup[]>("memory/account");
  } catch (error) {
    // Older servers answer an unknown route with a plain-text 404.
    if (!(error instanceof SyntaxError)) throw error;
    const [spaces, records, notes] = await Promise.all([
      rpc<MobileSpaceNavigation>("spaces/list"),
      rpc<MemoryRecord[]>("memory/listRecords", {}).catch(() => []),
      rpc<MemoryDocument[]>("memory/list", { scope: "user" }),
    ]);
    return legacyMemoryGroups(spaces.current, records, notes);
  }
}

export function MemoryGroups({
  botId,
  epoch,
  recordId,
}: {
  botId?: string;
  epoch?: number;
  recordId?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const [expanded, setExpanded] = useState(new Set<string | null>());
  const { read, write, retry } = useFocusedRead(async () => {
    if (!botId) return { groups: await accountMemory() };
    const [records, notes, sharing] = await Promise.all([
      rpc<MemoryRecord[]>("memory/listRecords", { botId }).catch(() => null),
      rpc<MemoryDocument[]>("memory/list", { botId }),
      rpc<BotSharing>("bots/sharing", { botId }).catch(() => null),
    ]);
    return { records, notes, sharing };
  }, [botId, epoch]);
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
          rpc("memory/delete", botId ? { id } : { id, account: true })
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
  function detail({ id, text, source, createdAt, canDelete }: MemoryRecord) {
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
      return (
        <Group>{row ? detail(row) : <QuietLine>{t("Nothing remembered yet")}</QuietLine>}</Group>
      );
    }
    return groups.map((group) => {
      const { spaceId, spaceName } = group;
      const { visible, count } = memoryGroupLines(group, expanded.has(spaceId));
      return (
        <Group
          key={spaceId ?? "user"}
          label={spaceName === null ? t("About you") : t("About {spaceName}", { spaceName })}
        >
          {!count ? <Row muted label={t("Nothing remembered yet")} /> : null}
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

  const { records, notes, sharing } = read.value;
  const failure = records === null ? <LoadFailed onRetry={retry} /> : null;
  function section(
    scope: "bot" | "team",
    label: string,
    docs: MemoryDocument[] = [],
    showEmpty = false,
  ) {
    const rows = records?.filter((record) => record.scope === scope) ?? [];
    const empty = !rows.length && !docs.length;
    if (empty && (!showEmpty || !records)) return null;
    return (
      <Group label={label}>
        {empty ? <QuietLine>{t("Nothing remembered yet")}</QuietLine> : null}
        {rows.map(detail)}
        {docs.map(note)}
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
