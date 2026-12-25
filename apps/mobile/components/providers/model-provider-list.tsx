import { useHarnessAuth } from "@tangow/chat-ui/harness-auth";
import type { modelProviderGroups } from "@tangow/core";
import { Alert, Linking, Pressable, Text, TextInput, View } from "react-native";
import { harnessAuth } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../../lib/native";
import { createProvidersStyles } from "./styles";

/** The model providers, connected first, with the rest behind Show more. */
export function ModelProviderList({
  groups,
  userId,
  claudeSelected,
  onSelectClaude,
  selected,
  expandable,
  expanded,
  onToggleExpanded,
  onSelect,
}: {
  groups: ReturnType<typeof modelProviderGroups>;
  userId: string | undefined;
  claudeSelected: boolean;
  onSelectClaude: () => void;
  selected: string | null;
  expandable: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onSelect: (provider: string) => void;
}) {
  const styles = useThemedStyles(createProvidersStyles);
  const { t } = useI18n();
  const open = (url: string) => void Linking.openURL(url).catch(() => Alert.alert(t("Try again")));
  const auth = useHarnessAuth(userId, harnessAuth, open);
  return (
    <>
      <Text style={styles.sectionTitle}>{t("Models")}</Text>
      <View style={styles.card}>
        {userId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: claudeSelected }}
            onPress={onSelectClaude}
            style={({ pressed }) => [
              styles.providerRow,
              claudeSelected && styles.selectedRow,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.providerName, styles.providerCopy]}>
              {t("Claude subscription")}
            </Text>
            {auth.connected ? (
              <Text style={styles.connected}>{t("Connected")}</Text>
            ) : auth.expired ? (
              <Text style={styles.reconnect}>{t("Reconnect")}</Text>
            ) : null}
          </Pressable>
        ) : null}
        {claudeSelected ? <ClaudeSignIn auth={auth} open={open} /> : null}
        {groups.map((group) => (
          <Pressable
            key={group.id}
            accessibilityRole="button"
            accessibilityState={{ selected: group.id === selected }}
            onPress={() => onSelect(group.id)}
            style={({ pressed }) => [
              styles.providerRow,
              group.id === selected && styles.selectedRow,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.providerCopy}>
              <Text style={styles.providerName}>{group.name}</Text>
              {group.id !== "anthropic" ? (
                <Text style={styles.secondary}>
                  {t(group.entries.length === 1 ? "{count} model" : "{count} models", {
                    count: group.entries.length,
                  })}
                </Text>
              ) : null}
            </View>
            {group.needsReconnect ? (
              <Text style={styles.reconnect}>{t("Reconnect")}</Text>
            ) : group.connected ? (
              <Text style={styles.connected}>{t("Connected")}</Text>
            ) : null}
          </Pressable>
        ))}
        {expandable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={onToggleExpanded}
            style={styles.providerRow}
          >
            <Text style={styles.providerName}>{expanded ? t("Show less") : t("Show more")}</Text>
          </Pressable>
        ) : null}
      </View>
    </>
  );
}

function ClaudeSignIn({
  auth,
  open,
}: {
  auth: ReturnType<typeof useHarnessAuth>;
  open: (url: string) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createProvidersStyles);
  const tokens = useMobileTokens();
  const link = auth.pending?.verificationUri;
  return (
    <>
      <Pressable
        style={styles.modelRow}
        accessibilityRole="button"
        disabled={auth.busy}
        onPress={() => (link ? open(link) : void auth.toggle())}
      >
        <Text style={styles.modelLabel}>Claude Code</Text>
        <Text style={styles.secondary}>
          {link ? "claude.ai" : auth.connected ? t("Sign out") : t("Sign in")}
        </Text>
      </Pressable>
      {auth.pending ? (
        <View style={styles.modelRow}>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={styles.modelLabel}
            placeholderTextColor={tokens.mutedForeground}
            placeholder={t("Authorization code")}
            accessibilityLabel={t("Authorization code")}
            value={auth.code}
            onChangeText={auth.setCode}
          />
          <Pressable
            accessibilityRole="button"
            disabled={auth.busy || !auth.code.trim()}
            onPress={() => void auth.submit()}
          >
            <Text style={styles.secondary}>{t("Submit")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={auth.cancel}>
            <Text style={styles.secondary}>{t("Cancel")}</Text>
          </Pressable>
        </View>
      ) : null}
      {auth.error ? (
        <View style={styles.modelRow}>
          <Text style={styles.secondary}>{t("Try again")}</Text>
        </View>
      ) : null}
    </>
  );
}
