import type { BotSharing, MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { showsTeamMemory } from "@tangow/core";
import { useNavigation, useRouter } from "expo-router";
import { Alert } from "react-native";
import type { MobileSpaceNavigation } from "../../lib/api";
import { rpc } from "../../lib/api";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import { openChat } from "../../lib/tab-navigation";
import { Group, GroupAction, LoadFailed, LoadingRows, QuietLine, Row, useFocusedRead } from "./kit";

export function MemoryGroups({ botId, epoch }: { botId?: string; epoch?: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const { read, write, retry } = useFocusedRead(
    () =>
      Promise.all([
        rpc<MemoryRecord[]>("memory/listRecords", { botId }).catch(() => null),
        rpc<MemoryDocument[]>("memory/list", botId ? { botId } : { scope: "user" }),
        botId ? rpc<BotSharing>("bots/sharing", { botId }).catch(() => null) : null,
        botId ? null : rpc<MobileSpaceNavigation>("spaces/list"),
      ]).then(([records, notes, sharing, spaces]) => ({
        records,
        notes,
        sharing,
        spaceName: spaces?.current.name,
      })),
    [botId, epoch],
  );
  if (read.kind !== "ready")
    return (
      <Group label={t("Memory")}>
        {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
      </Group>
    );
  const { records, notes, sharing, spaceName } = read.value;
  const failure = records === null ? <LoadFailed onRetry={retry} /> : null;
  const date = new Intl.DateTimeFormat(dateLocaleForUi(), { dateStyle: "medium" });
  function forget(id: string) {
    Alert.alert(t("Delete this memory?"), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Delete"),
        style: "destructive",
        onPress: () => {
          const settle = write();
          rpc("memory/delete", { id })
            .then(() => {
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
  function section(
    scope: MemoryRecord["scope"] | null,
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
        {rows.map(({ id, text, source, createdAt, canDelete }) => (
          <Row
            key={id}
            label={text}
            labelLines={0}
            subline={date.format(new Date(createdAt))}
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
        ))}
        {docs.map((doc) => (
          <Row
            key={doc.id}
            label={doc.path}
            subline={date.format(new Date(doc.updatedAt))}
            chevron
            onPress={() =>
              router.push({ pathname: "/bot-memory", params: { botId, documentId: doc.id } })
            }
          />
        ))}
      </Group>
    );
  }
  if (!botId)
    return (
      <>
        {failure}
        {section("user", t("About you"))}
        {spaceName ? section("space", t("About {spaceName}", { spaceName })) : null}
        {section(null, t("Memory"), notes, records?.length === 0)}
      </>
    );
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
