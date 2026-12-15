import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { MobileBot, MobileBotSection } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";
import { NativeSymbol } from "./native-symbol";
import { SectionIcon } from "./section-icon";

export type BotOrganizationUpdate = {
  pinned?: boolean;
  sectionId?: string | null;
  notifyOnFinish?: boolean;
};

/** Pin, silence or file a group; silence a bot. Shown in the native sheet on a long press. */
export function BotOrganizeSheet({
  bot,
  kind,
  pinned,
  sections,
  onClose,
  onUpdate,
  onCreateSection,
  onRenameSection,
}: {
  bot: Pick<MobileBot, "name" | "sectionId"> & Partial<Pick<MobileBot, "notifyOnFinish">>;
  /** Sections hold channels only: a direct chat with a bot always sits in Bots. */
  kind: "bot" | "group";
  /** Groups only: the primary bot is the one bot pinned, and always. */
  pinned?: boolean;
  sections: MobileBotSection[];
  onClose: () => void;
  onUpdate: (update: BotOrganizationUpdate) => Promise<void>;
  onCreateSection: (name: string) => Promise<void>;
  onRenameSection: (sectionId: string, name: string) => Promise<void>;
}) {
  const styles = useThemedStyles(createBotOrganizeStyles);
  const { t } = useI18n();
  const router = useRouter();
  const currentSection = sections.find((section) => section.id === bot.sectionId) ?? null;
  const [mode, setMode] = useState<"idle" | "create" | "rename">("idle");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(request: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await request();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not update chat"));
      setSaving(false);
    }
  }

  function startCreate() {
    setMode("create");
    setName("");
    setError(null);
  }

  function startRename() {
    if (!currentSection) return;
    setMode("rename");
    setName(currentSection.name);
    setError(null);
  }

  return (
    <View style={styles.sheet}>
      <Text style={styles.title} numberOfLines={1}>
        {bot.name}
      </Text>
      {pinned !== undefined ? (
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void save(() => onUpdate({ pinned: !pinned }))}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <View style={styles.optionIcon}>
            <NativeSymbol
              ios={pinned ? "pin.slash" : "pin"}
              android={pinned ? "pin-outline" : "pin"}
              size={18}
            />
          </View>
          <Text style={styles.actionLabel}>{pinned ? t("Unpin") : t("Pin")}</Text>
        </Pressable>
      ) : null}
      {typeof bot.notifyOnFinish === "boolean" ? (
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void save(() => onUpdate({ notifyOnFinish: !bot.notifyOnFinish }))}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <View style={styles.optionIcon}>
            <NativeSymbol
              ios={bot.notifyOnFinish ? "bell.slash" : "bell"}
              android={bot.notifyOnFinish ? "notifications-off-outline" : "notifications-outline"}
              size={18}
            />
          </View>
          <Text style={styles.actionLabel}>
            {bot.notifyOnFinish ? t("Silence notifications") : t("Resume notifications")}
          </Text>
        </Pressable>
      ) : null}
      {kind === "group" ? (
        <>
          <Text style={styles.sectionLabel}>{t("Move to")}</Text>
          {/* Not a ScrollView: the native sheet stretches the first one it finds
              over its whole height, drawing the sections on top of everything. */}
          <View>
            {sections.map((section) => (
              <SectionOption
                key={section.id}
                label={section.name}
                icon={<SectionIcon id={section.icon} size={24} />}
                selected={bot.sectionId === section.id}
                disabled={saving || bot.sectionId === section.id}
                onPress={() => void save(() => onUpdate({ sectionId: section.id }))}
              />
            ))}
            <SectionOption
              label={t("Other")}
              selected={bot.sectionId === null}
              disabled={saving || bot.sectionId === null}
              onPress={() => void save(() => onUpdate({ sectionId: null }))}
            />
          </View>
        </>
      ) : null}
      {mode === "create" || mode === "rename" ? (
        <View style={styles.newSectionRow}>
          <TextInput
            autoFocus
            value={name}
            onChangeText={setName}
            maxLength={60}
            placeholder={t("Section name")}
            placeholderTextColor={native.secondaryLabel}
            style={styles.newSectionInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mode === "rename" ? t("Save section name") : t("Create section")}
            disabled={
              saving || !name.trim() || (mode === "rename" && name.trim() === currentSection?.name)
            }
            onPress={() => {
              const trimmed = name.trim();
              if (mode === "rename" && currentSection) {
                void save(() => onRenameSection(currentSection.id, trimmed));
                return;
              }
              void save(() => onCreateSection(trimmed));
            }}
            style={styles.newSectionSubmit}
          >
            <Text style={styles.newSectionSubmitLabel}>
              {mode === "rename" ? t("Save") : t("Create")}
            </Text>
          </Pressable>
        </View>
      ) : (
        <>
          {kind === "group" ? (
            <Pressable
              disabled={saving}
              onPress={startCreate}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            >
              <View style={styles.optionIcon}>
                <NativeSymbol ios="folder.badge.plus" android="folder-outline" size={18} />
              </View>
              <Text style={styles.actionLabel}>{t("New section")}</Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={saving}
            onPress={() => {
              onClose();
              router.push("/sections");
            }}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <View style={styles.optionIcon}>
              <NativeSymbol ios="slider.horizontal.3" android="options-outline" size={18} />
            </View>
            <Text style={styles.actionLabel}>{t("Edit sections")}</Text>
          </Pressable>
          {kind === "group" && currentSection ? (
            <Pressable
              disabled={saving}
              onPress={startRename}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            >
              <View style={styles.optionIcon}>
                <NativeSymbol ios="pencil" android="pencil-outline" size={18} />
              </View>
              <Text style={styles.actionLabel}>{t("Rename section")}</Text>
            </Pressable>
          ) : null}
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable onPress={onClose} style={styles.cancel}>
        <Text style={styles.cancelLabel}>{t("Cancel")}</Text>
      </Pressable>
    </View>
  );
}

function SectionOption({
  label,
  icon,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  icon?: ReactNode;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createBotOrganizeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.sectionOption, pressed && styles.pressed]}
    >
      <View style={styles.optionIcon}>
        {icon ?? <NativeSymbol ios="folder" android="folder-outline" size={18} />}
      </View>
      <Text style={styles.actionLabel} numberOfLines={1}>
        {label}
      </Text>
      {selected ? <NativeSymbol ios="checkmark" android="checkmark" size={17} /> : null}
    </Pressable>
  );
}

function createBotOrganizeStyles() {
  return StyleSheet.create({
    sheet: {
      paddingHorizontal: 16,
      paddingTop: 24,
      paddingBottom: 8,
    },
    title: {
      color: native.label,
      fontSize: 18,
      fontWeight: "600",
      paddingHorizontal: 8,
      paddingBottom: 10,
    },
    action: {
      minHeight: 46,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 11,
      paddingHorizontal: 10,
    },
    pressed: {
      backgroundColor: native.fill,
    },
    actionLabel: {
      flex: 1,
      color: native.label,
      fontSize: 16,
    },
    sectionLabel: {
      color: native.secondaryLabel,
      fontSize: 13,
      fontWeight: "600",
      paddingHorizontal: 10,
      paddingTop: 12,
      paddingBottom: 6,
    },
    sectionOption: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 11,
      paddingHorizontal: 10,
    },
    // One icon slot for every row, so clay objects and symbols share a label edge.
    optionIcon: { width: 24, alignItems: "center" },
    newSectionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    newSectionInput: {
      flex: 1,
      height: 40,
      borderRadius: 10,
      backgroundColor: native.fill,
      color: native.label,
      paddingHorizontal: 12,
      fontSize: 16,
    },
    newSectionSubmit: {
      minHeight: 40,
      justifyContent: "center",
      borderRadius: 10,
      backgroundColor: native.label,
      paddingHorizontal: 14,
    },
    newSectionSubmitLabel: {
      color: native.page,
      fontSize: 14,
      fontWeight: "600",
    },
    cancel: {
      alignItems: "center",
      paddingTop: 14,
      paddingBottom: 2,
    },
    cancelLabel: {
      color: native.secondaryLabel,
      fontSize: 16,
      fontWeight: "600",
    },
    error: {
      color: "#EF4444",
      fontSize: 13,
      paddingHorizontal: 10,
      paddingTop: 8,
    },
  });
}
