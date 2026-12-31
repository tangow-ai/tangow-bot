import type { MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { channelMemoryGroup, memorySaveInput } from "@tangow/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, TextInput, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { LoadFailed } from "../components/bot-page/kit";
import { MemoryDetails } from "../components/bot-page/memory-groups";
import { accountMemory, deleteAccountMemory } from "../lib/account-memory";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useBotPageContext } from "../lib/bot-page";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { serverMessage } from "../lib/server-error";
import { nativeTextStyle } from "../lib/typography";

type Read =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; item: MemoryDocument | MemoryRecord | null };

const conflictMessage = "Memory changed elsewhere. Your edits weren’t saved.";

export default function BotMemoryScreen() {
  const {
    botId = "",
    groupId,
    documentId,
    recordId,
    add,
    spaceId,
  } = useLocalSearchParams<{
    botId?: string;
    groupId?: string;
    documentId?: string;
    recordId?: string;
    add?: string;
    spaceId?: string;
  }>();
  const styles = useThemedStyles(createMemoryStyles);
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const router = useRouter();
  // Read only until the bot is known, so an archived bot never opens editable.
  const page = useBotPageContext(botId);
  const readOnly = Boolean(botId) && page?.readOnly !== false;
  const insets = useSafeAreaInsets();
  // The keyboard covers the bottom inset the safe area already pads.
  const keyboardInset = useKeyboardState((state) =>
    state.isVisible ? Math.max(0, state.height - insets.bottom) : 0,
  );
  const [read, setRead] = useState<Read>({ kind: "loading" });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (add && !botId) return null;
      if (recordId) {
        const records = groupId
          ? channelMemoryGroup(await rpc<MemoryRecord[]>("memory/listRecords", { groupId })).records
          : botId
            ? await rpc<MemoryRecord[]>("memory/listRecords", { botId })
            : (await accountMemory()).flatMap((group) => group.records);
        return records.find((item) => item.id === recordId && item.scope !== "team");
      }
      const docs = botId
        ? await rpc<MemoryDocument[]>("memory/list", { botId })
        : (await accountMemory()).flatMap((group) => group.documents);
      return docs.find((item) => item.id === documentId);
    }
    load()
      .then((item) => {
        if (cancelled) return;
        if (item === undefined) {
          router.back();
          return;
        }
        setRead({ kind: "ready", item });
        setDraft(item ? ("text" in item ? item.text : item.content) : "");
      })
      .catch(() => {
        if (!cancelled) setRead({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [botId, groupId, documentId, recordId, add, attempt]);

  const item = read.kind === "ready" ? read.item : null;
  const doc = item && "content" in item ? item : null;
  const record = item && "text" in item ? item : null;
  const dirty = draft !== (doc?.content ?? record?.text ?? "");
  const text = draft.trim();
  const canSave =
    !readOnly && !busy && dirty && !conflict && (doc || (text && text !== record?.text));
  async function save() {
    if (!canSave) return;
    setBusy(true);
    setFailed(null);
    try {
      if (doc) {
        await rpc("memory/update", {
          documentId: doc.id,
          ...(!botId && { account: true }),
          content: draft,
          revision: doc.revision,
        });
      } else {
        await rpc("memory/save", memorySaveInput(text, record?.id, groupId, spaceId));
      }
      if (mounted.current) router.back();
    } catch (error) {
      if (!mounted.current) return;
      const message = serverMessage(error);
      const stale = message === conflictMessage;
      setConflict(stale);
      setFailed(t((doc || stale) && message ? message : "Could not save"));
      setBusy(false);
    }
  }

  async function forget() {
    if (!record || busy || readOnly) return;
    setBusy(true);
    try {
      if (groupId || botId) await rpc("memory/delete", { id: record.id, groupId });
      else await deleteAccountMemory(record.id);
      if (mounted.current) router.back();
    } catch {
      setFailed(t("Could not delete memory"));
      setBusy(false);
    }
  }

  function leave(action: () => void) {
    if (busy) return;
    if (!dirty) return action();
    Alert.alert(t("Discard changes?"), undefined, [
      { text: t("Keep editing"), style: "cancel" },
      { text: t("Discard"), style: "destructive", onPress: action },
    ]);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <Stack.Screen
        options={{
          title: doc?.path ?? t("Memory"),
          headerBackVisible: false,
          // Unsaved edits or a save in flight close only through Cancel or Save.
          gestureEnabled: !busy && !dirty,
          unstable_headerLeftItems: () => [
            readOnly
              ? {
                  type: "button",
                  label: t("Close"),
                  variant: "plain",
                  onPress: () => router.back(),
                }
              : {
                  type: "button",
                  label: t("Cancel"),
                  variant: "plain",
                  disabled: busy,
                  onPress: () => leave(() => router.back()),
                },
          ],
          unstable_headerRightItems: () =>
            readOnly
              ? []
              : [
                  {
                    type: "button",
                    label: busy ? t("Saving…") : t("Save"),
                    variant: "done",
                    disabled: !canSave,
                    onPress: () => void save(),
                  },
                ],
        }}
      />
      {read.kind === "failed" ? (
        <LoadFailed
          onRetry={() => {
            setRead({ kind: "loading" });
            setAttempt((value) => value + 1);
          }}
        />
      ) : read.kind === "ready" ? (
        <View style={[styles.screen, { paddingBottom: keyboardInset }]}>
          {failed ? <Text style={styles.error}>{failed}</Text> : null}
          <TextInput
            accessibilityLabel={doc?.path ?? t("Memory")}
            autoFocus={!!add}
            value={draft}
            onChangeText={setDraft}
            editable={!readOnly && !busy}
            multiline
            textAlignVertical="top"
            placeholderTextColor={tokens.mutedForeground}
            style={styles.field}
          />
          {record ? (
            <MemoryDetails
              record={record}
              readOnly={readOnly || busy || conflict}
              onDelete={() => void forget()}
              onLeave={leave}
            />
          ) : null}
        </View>
      ) : (
        <View />
      )}
    </SafeAreaView>
  );
}

function createMemoryStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: tokens.background },
    error: {
      paddingHorizontal: 20,
      paddingTop: 12,
      color: tokens.destructive,
      ...nativeTextStyle("meta", { size: 14 }),
    },
    field: {
      flex: 1,
      paddingHorizontal: 20,
      paddingVertical: 16,
      color: tokens.foreground,
      ...nativeTextStyle("body", { size: 16, leading: 1.5 }),
    },
  });
}
