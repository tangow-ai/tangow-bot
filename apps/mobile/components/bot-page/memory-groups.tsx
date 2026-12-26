import type { BotSharing, MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { showsTeamMemory } from "@tangow/core";
import { useRouter } from "expo-router";
import { Alert } from "react-native";
import { rpc } from "../../lib/api";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import { Group, GroupAction, LoadFailed, LoadingRows, QuietLine, Row, useFocusedRead } from "./kit";

export function MemoryGroups({
  botId,
  epoch,
  spaceName,
}: {
  botId?: string;
  epoch?: number;
  spaceName?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const { read, retry } = useFocusedRead(
    () =>
      Promise.all([
        rpc<MemoryRecord[]>("memory/listRecords", { botId }),
        rpc<MemoryDocument[]>("memory/list", botId ? { botId } : { scope: "user" }),
        botId ? rpc<BotSharing>("bots/sharing", { botId }).catch(() => null) : null,
      ]),
    [botId, epoch],
  );
  if (read.kind !== "ready")
    return (
      <Group label={t("Memory")}>
        {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
      </Group>
    );
  const [records, notes, sharing] = read.value;
  const date = new Intl.DateTimeFormat(dateLocaleForUi(), { dateStyle: "medium" });
  function forget(id: string) {
    Alert.alert(t("Delete this memory?"), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Delete"),
        style: "destructive",
        onPress: () => {
          rpc("memory/delete", { id })
            .then(() => retry())
            .catch(() => Alert.alert(t("Could not delete memory")));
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
    const rows = records.filter((record) => record.scope === scope);
    const empty = !rows.length && !docs.length;
    if (empty && !showEmpty) return null;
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
                  label={t("Open source")}
                  onPress={() =>
                    router.push({
                      pathname: "/thread",
                      params: { botId: source.botId, messageId: source.messageId ?? undefined },
                    })
                  }
                />
              ) : null
            }
            control={
              canDelete ? <GroupAction label={t("Delete")} onPress={() => forget(id)} /> : null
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
        {section("user", t("About you"))}
        {section("space", t("About {spaceName}", { spaceName: spaceName ?? t("Space") }))}
        {section(null, t("Memory"), notes, records.length === 0)}
      </>
    );
  const teamNotes = notes.filter((doc) => doc.scope === "team");
  return (
    <>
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
