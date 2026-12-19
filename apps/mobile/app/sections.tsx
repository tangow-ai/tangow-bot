import {
  Host,
  HStack,
  List,
  RNHostView,
  Section,
  Spacer,
  Text as SwiftText,
  Toggle,
} from "@expo/ui/swift-ui";
import {
  contentShape,
  deleteDisabled,
  foregroundStyle,
  frame,
  labelsHidden,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  moveDisabled,
  onLongPressGesture,
  onTapGesture,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import type { BotSection, Space } from "@tangow/contracts";
import { BOTS_SECTION_ICON, SECTION_ICONS, sectionIconOrDefault } from "@tangow/contracts";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BotAvatar } from "../components/bot-avatar";
import { noteOrganized } from "../components/home/inbox-provider";
import { createHomeStyles, ROW_MARK_SIZE, SECTION_OBJECT_SIZE } from "../components/home/styles";
import { NativeSymbol } from "../components/native-symbol";
import { SectionIcon } from "../components/section-icon";
import type { MobileMe, MobileSpaceNavigation } from "../lib/api";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { spaceInboxItems } from "../lib/inbox-spaces";
import { native, useMobileTokens, useResolvedAppearance, useThemedStyles } from "../lib/native";
import { chatId, foldSection, organizeDrop } from "../lib/sections";

const ICON_ROWS = [SECTION_ICONS.slice(0, 4), SECTION_ICONS.slice(4)];

type Editing = { section: BotSection | null } | null;
type DirectMessages = Space["directMessages"];
type Chats = Pick<MobileSpaceNavigation["current"], "id" | "bots" | "groups">;

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

/** At least a chat row's height, so the room left for folded chats never falls short. */
const FOLDED_ROW_ROOM = 56;
/** About how long iOS takes to settle a dropped row into its slot. */
const DROP_SETTLE_MS = 350;

/**
 * Organize: one list of the space's headings and chats. A held section or Direct messages folds its
 * chats into its heading and moves with them; a chat moves to the heading it is dropped under; a tap
 * on a section opens its editor.
 */
export default function Sections() {
  const styles = useThemedStyles(createStyles);
  const homeStyles = useThemedStyles(createHomeStyles);
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const { t } = useI18n();
  const [sections, setSections] = useState<BotSection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  // A held heading folds its chats into it, so the section visibly leaves with them.
  const [folded, setFolded] = useState<string | null>(null);
  // A drop's pending unfold, cleared when another heading is held before it runs.
  const unfoldLater = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(unfoldLater.current), []);
  /**
   * SwiftUI moves or drops a row before we accept it; a new key puts that row back alone when the
   * change is refused, cancelled or fails, so the list keeps where it was scrolled.
   */
  const [putBack, setPutBack] = useState<Record<string, number>>({});
  const bounce = (id: string) =>
    setPutBack((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
  const rowKey = (id: string) => `${id}:${putBack[id] ?? 0}`;
  const latest = useRef<BotSection[] | null>(null);
  latest.current = sections;
  // Where Direct messages sits and whether it shows; null on a server older than this app.
  const [directMessages, setDirectMessages] = useState<DirectMessages | null>(null);
  const latestDirect = useRef(directMessages);
  latestDirect.current = directMessages;
  // The space's bots and channels; the primary bot has its own tab, as on Home.
  const [chats, setChats] = useState<Chats | null>(null);
  const [primaryBotId, setPrimaryBotId] = useState<string | null>(null);
  // Home opens one section's editor (`<id>`) or the creation one (`new`), once.
  const { section: requested } = useLocalSearchParams<{ section?: string }>();
  const opened = useRef(false);
  const router = useRouter();

  // An editor opened from Home closes back to Home, not to this list.
  function closeEditor() {
    setEditing(null);
    if (requested && router.canGoBack()) router.back();
  }

  const load = useCallback(async () => {
    try {
      const [list, navigation, me] = await Promise.all([
        rpc<BotSection[]>("botSections/list"),
        rpc<MobileSpaceNavigation>("spaces/list"),
        rpc<MobileMe>("me"),
      ]);
      setSections(list);
      setChats(navigation.current);
      setPrimaryBotId(me.primaryBotId ?? null);
      setDirectMessages(
        navigation.spaces.find((space) => space.id === navigation.current.id)?.directMessages ??
          null,
      );
      setError(null);
    } catch (reason) {
      setError(errorMessage(reason, t("Could not load sections")));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Home, under this screen, follows every change as it happens.
  useEffect(() => {
    if (!sections || !chats) return;
    noteOrganized({
      spaceId: chats.id,
      botSections: sections,
      sectionOf: new Map(
        [...chats.bots, ...chats.groups].map((chat) => [chat.id, chat.sectionId ?? null]),
      ),
      ...(directMessages ? { directMessages } : {}),
    });
  }, [sections, chats, directMessages]);

  useEffect(() => {
    if (opened.current || !requested || sections === null) return;
    opened.current = true;
    if (requested === "new") return setEditing({ section: null });
    const target = sections.find((section) => section.id === requested);
    if (target) setEditing({ section: target });
  }, [requested, sections]);

  async function showDirectMessages(shown: boolean) {
    const previous = latestDirect.current;
    if (!previous) return;
    setDirectMessages({ ...previous, hidden: !shown });
    try {
      await rpc("botSections/setDirectMessagesHidden", { hidden: !shown });
    } catch (reason) {
      setDirectMessages(previous);
      Alert.alert(errorMessage(reason, t("Could not update sections")));
    }
  }

  async function reorder(order: { sectionIds: string[]; directMessagesAt?: number }) {
    const previous = { sections: latest.current, directMessages: latestDirect.current };
    const { sectionIds, directMessagesAt } = order;
    setSections(
      sectionIds.flatMap((id) => (latest.current ?? []).filter((section) => section.id === id)),
    );
    if (previous.directMessages && directMessagesAt !== undefined) {
      setDirectMessages({
        ...previous.directMessages,
        position: directMessagesAt === sectionIds.length ? null : directMessagesAt,
      });
    }
    try {
      await rpc("botSections/reorder", order);
    } catch (reason) {
      setSections(previous.sections);
      setDirectMessages(previous.directMessages);
      Alert.alert(errorMessage(reason, t("Could not update sections")));
      await load();
    }
  }

  /** A heading moves its section, a chat moves to the heading above; a refused drop goes back. */
  async function drop(from: number[], to: number) {
    const dragged = chatItems[from[0] ?? -1];
    const result = organizeDrop(chatItems, from, to);
    if (!result || !chats) {
      if (dragged) bounce(dragged.type === "heading" ? dragged.key : chatId(dragged));
      return;
    }
    if (result.type === "sections") return reorder(result);
    const move = result;
    const place = <T extends { id: string; sectionId?: string | null }>(chat: T): T =>
      chat.id === move.id ? { ...chat, sectionId: move.sectionId } : chat;
    setChats({
      ...chats,
      bots: move.kind === "bot" ? chats.bots.map(place) : chats.bots,
      groups: move.kind === "group" ? chats.groups.map(place) : chats.groups,
    });
    try {
      await rpc(`${move.kind}s/update`, { [`${move.kind}Id`]: move.id, sectionId: move.sectionId });
    } catch (reason) {
      setChats(chats);
      bounce(move.id);
      Alert.alert(errorMessage(reason, t("Could not update sections")));
    }
    await load();
  }

  function confirmDelete(section: BotSection) {
    Alert.alert(
      t("Delete “{name}”?", { name: section.name }),
      t("Its conversations move to Other."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Delete section"),
          style: "destructive",
          onPress: () => void remove(section),
        },
      ],
    );
  }

  async function remove(section: BotSection) {
    try {
      await rpc("botSections/remove", { sectionId: section.id });
      closeEditor();
      setSections((current) => current?.filter((item) => item.id !== section.id) ?? current);
      // The server shifts Direct messages' place when a section before it goes: read it back.
      await load();
    } catch (reason) {
      Alert.alert(errorMessage(reason, t("Could not update sections")));
      await load();
    }
  }

  function saved(section: BotSection) {
    closeEditor();
    setSections((current) => {
      if (!current) return current;
      return current.some((item) => item.id === section.id)
        ? current.map((item) => (item.id === section.id ? section : item))
        : [...current, section];
    });
  }

  const list = sections ?? [];
  // Direct messages keeps its heading here while hidden on Home, as long as a bot sits in it.
  const allItems =
    chats && list.length > 0
      ? spaceInboxItems(
          {
            ...chats,
            botSections: list,
            directMessages: directMessages ? { ...directMessages, hidden: false } : undefined,
          },
          primaryBotId,
        )
      : [];
  const { items: chatItems, carried } = foldSection(allItems, folded);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      {sections === null && !error ? (
        <View style={styles.center}>
          <ActivityIndicator color={native.secondaryLabel} />
        </View>
      ) : error && sections === null ? (
        <View style={styles.center}>
          <Text style={styles.error}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()}>
            <Text style={styles.headerAction}>{t("Retry")}</Text>
          </Pressable>
        </View>
      ) : Platform.OS === "ios" ? (
        <Host style={styles.host} colorScheme={scheme}>
          <List>
            {chatItems.length > 0 ? (
              <Section>
                <List.ForEach
                  onMove={(from, to) => {
                    // The chats unfold once the heading has landed, not on top of its drop.
                    unfoldLater.current = setTimeout(() => setFolded(null), DROP_SETTLE_MS);
                    void drop(from, to);
                  }}
                >
                  {chatItems.map((item, index) => {
                    if (item.type === "heading") {
                      const { zone, icon, id } = item.section;
                      const section = list.find((candidate) => candidate.id === id);
                      // Pinned and Other keep their place; a section and Direct messages move, unless
                      // the server is older than Direct messages' place.
                      const fixed =
                        zone === "pinned" ||
                        zone === "unassigned" ||
                        (zone === "bots" && !directMessages);
                      return (
                        <HStack
                          key={rowKey(item.key)}
                          modifiers={[
                            ...(fixed ? [moveDisabled()] : []),
                            deleteDisabled(),
                            listRowBackground("clear"),
                            listRowSeparator("hidden"),
                            // Air above a heading, close to its chats, so a section reads as one group.
                            listRowInsets({
                              top: index === 0 ? 4 : 24,
                              bottom: 0,
                              leading: 0,
                              trailing: 0,
                            }),
                            contentShape(shapes.rectangle()),
                            // Held, a heading folds its chats just before iOS lifts it; a tap unfolds them.
                            ...(fixed
                              ? []
                              : [
                                  onLongPressGesture(() => {
                                    clearTimeout(unfoldLater.current);
                                    setFolded(item.key);
                                  }, 0.25),
                                ]),
                            onTapGesture(() => {
                              if (folded === item.key) setFolded(null);
                              else if (section) setEditing({ section });
                            }),
                          ]}
                        >
                          <RNHostView matchContents>
                            <View style={styles.chatHeading}>
                              {zone === "named" || zone === "bots" ? (
                                <SectionIcon
                                  id={zone === "bots" ? BOTS_SECTION_ICON : icon}
                                  size={SECTION_OBJECT_SIZE}
                                />
                              ) : (
                                <View style={styles.chatHeadingObject} />
                              )}
                              <Text style={homeStyles.sectionName} numberOfLines={1}>
                                {zone === "pinned"
                                  ? t("Pinned")
                                  : zone === "unassigned"
                                    ? t("Other")
                                    : zone === "bots"
                                      ? t("Direct messages")
                                      : item.title}
                              </Text>
                              {folded === item.key && carried > 0 ? (
                                <Text style={[homeStyles.sectionName, styles.carried]}>
                                  {carried}
                                </Text>
                              ) : null}
                            </View>
                          </RNHostView>
                          <Spacer />
                          {zone === "bots" && directMessages ? (
                            <Toggle
                              label={t("Direct messages")}
                              isOn={!directMessages.hidden}
                              onIsOnChange={(shown) => void showDirectMessages(shown)}
                              modifiers={[labelsHidden()]}
                            />
                          ) : null}
                        </HStack>
                      );
                    }
                    const pinned = item.type === "group" && item.group.pinned;
                    return (
                      <HStack
                        key={rowKey(chatId(item))}
                        spacing={12}
                        // Pinned stays on top whatever its section; unpin from a long press on Home.
                        modifiers={[
                          ...(pinned ? [moveDisabled()] : []),
                          deleteDisabled(),
                          listRowBackground("clear"),
                          listRowSeparator("hidden"),
                          listRowInsets({ top: 0, bottom: 0, leading: 16, trailing: 16 }),
                        ]}
                      >
                        {item.type === "bot" ? (
                          <RNHostView matchContents>
                            <BotAvatar
                              character={item.bot.avatarCharacter}
                              size={ROW_MARK_SIZE}
                              still
                            />
                          </RNHostView>
                        ) : (
                          <RNHostView matchContents>
                            <View style={homeStyles.mark}>
                              <Text accessibilityElementsHidden style={homeStyles.hash}>
                                #
                              </Text>
                            </View>
                          </RNHostView>
                        )}
                        <SwiftText>
                          {item.type === "bot" ? item.bot.name : item.group.name}
                        </SwiftText>
                        <Spacer />
                      </HStack>
                    );
                  })}
                </List.ForEach>
              </Section>
            ) : null}
            {carried > 0 ? (
              // Room for the folded chats: a list scrolled to its end keeps its offset, so the
              // held heading stays under the finger instead of the list jumping to another one.
              <Section>
                <HStack
                  modifiers={[
                    frame({ height: carried * FOLDED_ROW_ROOM }),
                    listRowBackground("clear"),
                    listRowSeparator("hidden"),
                  ]}
                >
                  <Spacer />
                </HStack>
              </Section>
            ) : null}
            <Section>
              <HStack
                spacing={12}
                modifiers={[
                  contentShape(shapes.rectangle()),
                  onTapGesture(() => setEditing({ section: null })),
                ]}
              >
                <RNHostView matchContents>
                  <NativeSymbol ios="plus.circle.fill" android="add-circle" size={26} />
                </RNHostView>
                <SwiftText modifiers={[foregroundStyle(tokens.primary)]}>
                  {t("New section")}
                </SwiftText>
                <Spacer />
              </HStack>
            </Section>
          </List>
        </Host>
      ) : (
        <ScrollView contentContainerStyle={styles.androidList}>
          <View style={styles.group}>
            {list.map((section) => (
              <Pressable
                key={section.id}
                accessibilityRole="button"
                onPress={() => setEditing({ section })}
                style={styles.row}
              >
                <SectionIcon id={section.icon} size={28} />
                <Text style={styles.rowLabel} numberOfLines={1}>
                  {section.name}
                </Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={() => setEditing({ section: null })}
              style={styles.row}
            >
              <NativeSymbol ios="plus.circle.fill" android="add-circle" size={26} />
              <Text style={[styles.rowLabel, { color: tokens.primary }]}>{t("New section")}</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
      {editing ? (
        <SectionEditor
          section={editing.section}
          onClose={closeEditor}
          onSaved={saved}
          onDelete={confirmDelete}
        />
      ) : null}
    </SafeAreaView>
  );
}

function SectionEditor({
  section,
  onClose,
  onSaved,
  onDelete,
}: {
  section: BotSection | null;
  onClose: () => void;
  onSaved: (section: BotSection) => void;
  onDelete: (section: BotSection) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const [name, setName] = useState(section?.name ?? "");
  const [icon, setIcon] = useState<string | undefined>(
    section ? sectionIconOrDefault(section.icon) : undefined,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const changed = section
    ? trimmed !== section.name || icon !== sectionIconOrDefault(section.icon)
    : true;

  async function save() {
    if (saving || !trimmed) return;
    setSaving(true);
    setError(null);
    try {
      if (section) {
        const body: { sectionId: string; name?: string; icon?: string } = { sectionId: section.id };
        if (trimmed !== section.name) body.name = trimmed;
        if (icon !== sectionIconOrDefault(section.icon)) body.icon = icon;
        onSaved(await rpc<BotSection>("botSections/update", body));
      } else {
        onSaved(
          await rpc<BotSection>("botSections/create", { name: trimmed, ...(icon ? { icon } : {}) }),
        );
      }
    } catch (reason) {
      setError(errorMessage(reason, t("Could not save")));
      setSaving(false);
    }
  }

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.editor}>
        <View style={styles.editorBar}>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onClose}>
            <Text style={styles.headerAction}>{t("Cancel")}</Text>
          </Pressable>
          <Text style={styles.editorTitle}>{section ? t("Section") : t("New section")}</Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            disabled={saving || !trimmed || !changed}
            onPress={() => void save()}
          >
            <Text
              style={[
                styles.headerAction,
                styles.headerActionBold,
                (saving || !trimmed || !changed) && styles.disabled,
              ]}
            >
              {t("Save")}
            </Text>
          </Pressable>
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.editorContent}
        >
          <View style={styles.group}>
            <TextInput
              autoFocus={!section}
              value={name}
              onChangeText={setName}
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={() => void save()}
              placeholder={t("Section name")}
              placeholderTextColor={native.secondaryLabel}
              style={styles.nameInput}
            />
          </View>
          <Text style={styles.groupLabel}>{t("Object")}</Text>
          <View style={styles.group}>
            {ICON_ROWS.map((row) => (
              <View key={row[0]?.id} style={styles.gridRow}>
                {row.map(({ id }) => {
                  const selected = (icon ?? "") === id;
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="button"
                      accessibilityLabel={iconLabel(id, t)}
                      accessibilityState={{ selected }}
                      onPress={() => setIcon(id)}
                      style={({ pressed }) => [styles.cell, pressed && styles.pressed]}
                    >
                      <View>
                        <SectionIcon id={id} size={44} />
                        {/* Same mark as the character picker. */}
                        {selected ? (
                          <View style={styles.check}>
                            <NativeSymbol
                              ios="checkmark"
                              android="checkmark"
                              size={11}
                              weight="bold"
                              color={tokens.background}
                            />
                          </View>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {section ? (
            <View style={[styles.group, styles.deleteGroup]}>
              <Pressable
                accessibilityRole="button"
                onPress={() => onDelete(section)}
                style={styles.row}
              >
                <Text style={styles.destructive}>{t("Delete section")}</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function iconLabel(id: string, t: (key: string) => string) {
  switch (id) {
    case "briefcase":
      return t("Briefcase");
    case "house":
      return t("House");
    case "beanies":
      return t("Beanies");
    case "safe":
      return t("Safe");
    case "suitcase":
      return t("Suitcase");
    case "book":
      return t("Book");
    case "bulb":
      return t("Light bulb");
    default:
      return t("Clay");
  }
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    chatHeading: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32 },
    // Other and Pinned have no object; their name still lines up with the others.
    chatHeadingObject: { width: SECTION_OBJECT_SIZE },
    carried: { color: native.secondaryLabel, fontWeight: "400" },
    host: { flex: 1 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
    headerAction: { color: tokens.primary, fontSize: 17 },
    headerActionBold: { fontWeight: "600" },
    disabled: { opacity: 0.4 },
    error: { color: tokens.destructive, fontSize: 14, paddingHorizontal: 20, paddingTop: 8 },
    androidList: { padding: 16 },
    group: { borderRadius: 12, backgroundColor: native.fill, overflow: "hidden" },
    row: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
    },
    rowLabel: { flex: 1, color: native.label, fontSize: 17 },
    editor: { flex: 1, backgroundColor: native.page },
    editorBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    editorTitle: { color: native.label, fontSize: 17, fontWeight: "600" },
    editorContent: { padding: 16, gap: 8 },
    nameInput: { minHeight: 48, paddingHorizontal: 16, color: native.label, fontSize: 17 },
    groupLabel: {
      color: native.secondaryLabel,
      fontSize: 13,
      paddingHorizontal: 16,
      paddingTop: 16,
    },
    gridRow: { flexDirection: "row", padding: 4 },
    cell: {
      flex: 1,
      aspectRatio: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 12,
    },
    pressed: { opacity: 0.6 },
    check: {
      position: "absolute",
      right: -6,
      bottom: -6,
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: native.fill,
      backgroundColor: tokens.foreground,
      alignItems: "center",
      justifyContent: "center",
    },
    deleteGroup: { marginTop: 24 },
    destructive: { color: tokens.destructive, fontSize: 17 },
  });
}
