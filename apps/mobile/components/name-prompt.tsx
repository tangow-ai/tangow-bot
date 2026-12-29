import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";

/** Android has no text prompt: a small native dialog stands in for iOS's Alert.prompt. */
export function NamePrompt({
  title,
  message,
  initialValue,
  maxLength = 60,
  onCancel,
  onSave,
}: {
  title: string;
  message?: string;
  initialValue: string;
  maxLength?: number;
  onCancel: () => void;
  onSave: (value: string) => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [value, setValue] = useState(initialValue);
  return (
    <Modal transparent animationType="fade" onRequestClose={onCancel}>
      <View style={[promptStyles.backdrop, { backgroundColor: tokens.overlay }]}>
        <View style={[promptStyles.card, { backgroundColor: tokens.card }]}>
          <Text style={[promptStyles.title, { color: tokens.foreground }]}>{title}</Text>
          {message ? (
            <Text style={[promptStyles.message, { color: tokens.mutedForeground }]}>{message}</Text>
          ) : null}
          <TextInput
            autoFocus
            selectTextOnFocus
            value={value}
            maxLength={maxLength}
            onChangeText={setValue}
            onSubmitEditing={() => onSave(value)}
            returnKeyType="done"
            style={[promptStyles.input, { color: tokens.foreground, borderColor: tokens.border }]}
          />
          <View style={promptStyles.actions}>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={onCancel}>
              <Text style={[promptStyles.action, { color: tokens.mutedForeground }]}>
                {t("Cancel")}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => onSave(value)}>
              <Text style={[promptStyles.action, { color: tokens.foreground }]}>{t("Save")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const promptStyles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "center", padding: 32 },
  card: { borderRadius: 16, padding: 20, gap: 16 },
  title: { fontSize: 18, fontWeight: "600" },
  message: { fontSize: 14, marginTop: -8 },
  input: { borderBottomWidth: StyleSheet.hairlineWidth * 2, paddingVertical: 8, fontSize: 16 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 24 },
  action: { fontSize: 15, fontWeight: "600" },
});
