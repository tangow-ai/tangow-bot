import {
  Host,
  HStack,
  List,
  RNHostView,
  Section,
  Spacer,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  contentShape,
  environment,
  foregroundStyle,
  onTapGesture,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import type { BotSection } from "@tangow/contracts";
import { SECTION_ICONS, sectionIconOrDefault } from "@tangow/contracts";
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
import { NativeSymbol } from "../components/native-symbol";
import { SectionIcon } from "../components/section-icon";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { native, useMobileTokens, useResolvedAppearance, useThemedStyles } from "../lib/native";
import { moveItems } from "../lib/sections";

const ICON_ROWS = [SECTION_ICONS.slice(0, 4), SECTION_ICONS.slice(4)];

type Editing = { section: BotSection | null } | null;

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

/** The person's sections: reorder, rename, pick the object, delete. */
export default function Sections() {
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const { t } = useI18n();
  const [sections, setSections] = useState<BotSection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  /** SwiftUI drops a swiped row before we confirm; a new key puts it back when the delete is cancelled or fails. */
  const [listKey, setListKey] = useState(0);
  const latest = useRef<BotSection[] | null>(null);
  latest.current = sections;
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
      setSections(await rpc<BotSection[]>("botSections/list"));
      setError(null);
    } catch (reason) {
      setError(errorMessage(reason, t("Could not load sections")));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (opened.current || !requested || sections === null) return;
    opened.current = true;
    if (requested === "new") return setEditing({ section: null });
    const target = sections.find((section) => section.id === requested);
    if (target) setEditing({ section: target });
  }, [requested, sections]);

  async function reorder(next: BotSection[]) {
    const previous = latest.current;
    setSections(next);
    try {
      await rpc("botSections/reorder", { sectionIds: next.map((section) => section.id) });
    } catch (reason) {
      setSections(previous);
      setListKey((key) => key + 1);
      Alert.alert(errorMessage(reason, t("Could not update sections")));
      await load();
    }
  }

  function confirmDelete(section: BotSection) {
    Alert.alert(
      t("Delete “{name}”?", { name: section.name }),
      t("Its conversations move to Other."),
      [
        { text: t("Cancel"), style: "cancel", onPress: () => setListKey((key) => key + 1) },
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
    } catch (reason) {
      Alert.alert(errorMessage(reason, t("Could not update sections")));
      setListKey((key) => key + 1);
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
          <List key={listKey} modifiers={[environment({ key: "editMode", value: "active" })]}>
            {list.length > 0 ? (
              <Section>
                <List.ForEach
                  onMove={(from, to) => void reorder(moveItems(latest.current ?? [], from, to))}
                  onDelete={(indices) => {
                    const target = latest.current?.[indices[0] ?? -1];
                    if (target) confirmDelete(target);
                  }}
                >
                  {list.map((section) => (
                    <HStack
                      key={section.id}
                      spacing={12}
                      modifiers={[
                        contentShape(shapes.rectangle()),
                        onTapGesture(() => setEditing({ section })),
                      ]}
                    >
                      <RNHostView matchContents>
                        <SectionIcon id={section.icon} size={28} />
                      </RNHostView>
                      <SwiftText>{section.name}</SwiftText>
                      <Spacer />
                    </HStack>
                  ))}
                </List.ForEach>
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
