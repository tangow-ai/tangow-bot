import type { ComponentProps, ReactNode } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { mobileTokens } from "../lib/appearance";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { Group } from "./bot-page/kit";

export function VaultField({
  label,
  hint,
  error,
  trailing,
  ...input
}: ComponentProps<typeof TextInput> & {
  label: string;
  hint?: string;
  error?: string;
  trailing?: ReactNode;
}) {
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.group}>
      <Group label={label} trailing={trailing}>
        <View style={styles.field}>
          <TextInput
            accessibilityLabel={label}
            accessibilityHint={error ?? hint}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={tokens.mutedForeground}
            style={styles.input}
            {...input}
          />
        </View>
      </Group>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[styles.note, { color: tokens.destructive }]}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.note}>{hint}</Text>
      ) : null}
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    group: { gap: 8 },
    field: { paddingHorizontal: 16, paddingVertical: 14 },
    input: { padding: 0, color: tokens.foreground, ...nativeTextStyle("composer") },
    note: {
      paddingHorizontal: 16,
      color: tokens.mutedForeground,
      ...nativeTextStyle("meta", { size: 14 }),
    },
  });
}
