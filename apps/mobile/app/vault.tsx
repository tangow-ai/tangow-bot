import type { BotSecretDestination, SharedVaultItem, VaultItem } from "@tangow/contracts";
import type { VaultEntryKind } from "@tangow/core";
import {
  keyAudienceLabel,
  vaultInitial,
  vaultItemTitle,
  vaultLoginSubtitle,
  vaultTypeView,
} from "@tangow/core";
import { radii, sizes } from "@tangow/ui-tokens";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Group, LoadFailed, LoadingRows, Row, useFocusedRead } from "../components/bot-page/kit";
import { SegmentedPicker } from "../components/segmented-picker";
import { VaultAddMenu } from "../components/vault-add-menu";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { readVaultScreen } from "../lib/vault";

export default function Vault() {
  const { t } = useI18n();
  const router = useRouter();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createVaultStyles);
  const { read, retry } = useFocusedRead(readVaultScreen, []);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<"all" | VaultEntryKind>("all");
  const vault = read.kind === "ready" ? read.value.vault : null;
  const view = vault && vaultTypeView(vault, query, type);
  const hasItems = vault !== null && (vault.mine.length > 0 || vault.shared.length > 0);
  const open = (item: VaultItem | SharedVaultItem) =>
    router.push({
      pathname: "/vault-item",
      params:
        "ownerName" in item
          ? { name: item.name, owner: item.ownerName, origin: item.origin }
          : { name: item.name },
    });
  const add = (kind: VaultEntryKind) => router.push({ pathname: "/vault-item", params: { kind } });

  const tile = (item: BotSecretDestination) => (
    <View
      style={styles.tile}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={styles.initial}>{vaultInitial(item)}</Text>
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => <VaultAddMenu onAdd={add} />,
        }}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {read.kind === "loading" ? (
          <LoadingRows />
        ) : read.kind === "failed" ? (
          <LoadFailed onRetry={retry} />
        ) : view && hasItems ? (
          <>
            <SegmentedPicker
              label={t("Type")}
              selection={type}
              onChange={setType}
              options={[
                { value: "all", label: t("All {count}", { count: view.counts.all }) },
                { value: "api", label: t("API keys {count}", { count: view.counts.api }) },
                ...(view.hasLogins
                  ? [
                      {
                        value: "login" as const,
                        label: t("Logins {count}", { count: view.counts.login }),
                      },
                    ]
                  : []),
              ]}
            />
            <TextInput
              accessibilityLabel={t("Search the vault")}
              placeholder={t("Search")}
              placeholderTextColor={tokens.mutedForeground}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              returnKeyType="search"
              style={styles.search}
            />
            {view.visible.mine.length === 0 && view.visible.shared.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle} accessibilityLiveRegion="polite">
                  {t("No match")}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  style={styles.action}
                  onPress={() => {
                    setQuery("");
                    setType("all");
                  }}
                >
                  <Text style={styles.actionLabel}>{t("Clear")}</Text>
                </Pressable>
              </View>
            ) : null}
            {view.visible.mine.length > 0 ? (
              <Group>
                {view.visible.mine.map((item) => (
                  <Row
                    key={item.name}
                    leading={tile(item)}
                    label={vaultItemTitle(item)}
                    subline={
                      item.auth.type === "login"
                        ? vaultLoginSubtitle(item)
                        : [
                            new URL(item.origin).host,
                            t("API key"),
                            keyAudienceLabel(item, read.value.people, t("Everyone")),
                          ]
                            .filter(Boolean)
                            .join(" · ")
                    }
                    chevron
                    onPress={() => open(item)}
                  />
                ))}
              </Group>
            ) : null}
            {view.visible.shared.length > 0 ? (
              <Group label={t("Shared with you")}>
                {view.visible.shared.map((item) => (
                  <Row
                    key={`${item.ownerName}:${item.name}:${item.origin}`}
                    leading={tile(item)}
                    label={item.name}
                    subline={`${new URL(item.origin).host} · ${item.ownerName}`}
                    chevron
                    onPress={() => open(item)}
                  />
                ))}
              </Group>
            ) : null}
          </>
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t("Nothing in your vault yet")}</Text>
            <Text style={styles.note}>{t("Add a key, or let a bot ask you for one.")}</Text>
          </View>
        )}
      </ScrollView>
    </>
  );
}

function createVaultStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: tokens.background },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 16 },
    search: {
      minHeight: sizes.mobileStack,
      borderRadius: radii.row,
      backgroundColor: tokens.muted,
      paddingHorizontal: 12,
      color: tokens.foreground,
      ...nativeTextStyle("body"),
    },
    empty: {
      alignItems: "center",
      paddingVertical: 32,
      paddingHorizontal: 16,
      gap: 4,
      borderRadius: radii.card,
      backgroundColor: tokens.group,
    },
    action: { minHeight: sizes.mobileStack, paddingHorizontal: 12, justifyContent: "center" },
    actionLabel: { color: tokens.foreground, ...nativeTextStyle("body") },
    emptyTitle: { color: tokens.foreground, textAlign: "center", ...nativeTextStyle("body") },
    note: { color: tokens.mutedForeground, textAlign: "center", ...nativeTextStyle("meta") },
    tile: {
      width: sizes.message,
      height: sizes.message,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.row,
      backgroundColor: tokens.muted,
    },
    initial: { color: tokens.foreground, ...nativeTextStyle("label") },
  });
}
