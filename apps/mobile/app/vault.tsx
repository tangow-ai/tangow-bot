import type {
  BotSecretDestination,
  SharedVaultItem,
  VaultItem,
  VaultRecordKind,
} from "@tangow/contracts";
import type { VaultEntryKind, VaultFilter } from "@tangow/core";
import {
  keyAudienceLabel,
  maskedVaultCard,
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
import { NativeMenu } from "../components/native-menu";
import { NativeSymbol } from "../components/native-symbol";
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
  const [type, setType] = useState<VaultFilter>("all");
  const vault = read.kind === "ready" ? read.value.vault : null;
  const view =
    read.kind === "ready" &&
    vaultTypeView(read.value.vault, read.value.records, query, type, read.value.environmentSecrets);
  const filters: { value: VaultFilter; label: string }[] = view
    ? [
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
        ...(view.hasCards
          ? [
              {
                value: "card" as const,
                label: t("Cards {count}", { count: view.counts.card }),
              },
            ]
          : []),
        ...(view.hasContacts
          ? [
              {
                value: "contact" as const,
                label: t("Contacts {count}", { count: view.counts.contact }),
              },
            ]
          : []),
        ...(view.hasEnvironmentSecrets
          ? [
              {
                value: "environment" as const,
                label: t("Environment secrets {count}", { count: view.counts.environment }),
              },
            ]
          : []),
      ]
    : [];
  const hasItems =
    vault !== null &&
    (vault.mine.length > 0 ||
      vault.shared.length > 0 ||
      (read.kind === "ready" &&
        read.value.records.length + read.value.environmentSecrets.length > 0));
  const open = (item: VaultItem | SharedVaultItem) =>
    router.push({
      pathname: "/vault-item",
      params:
        "ownerName" in item
          ? { name: item.name, owner: item.ownerName, origin: item.origin }
          : { name: item.name },
    });
  const add = (kind: VaultEntryKind | VaultRecordKind | "environment") => {
    setType("all");
    setQuery("");
    if (kind === "environment") {
      router.push("/vault-environment");
    } else if (kind === "card" || kind === "contact") {
      router.push({ pathname: "/vault-record", params: { kind } });
    } else {
      router.push({ pathname: "/vault-item", params: { kind } });
    }
  };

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
          headerRight: () => (
            <VaultAddMenu
              onAdd={add}
              canManageEnvironmentSecrets={
                read.kind === "ready" && read.value.canManageEnvironmentSecrets
              }
            />
          ),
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
            {filters.length >= 5 ? (
              <Group>
                <NativeMenu
                  title={t("Type")}
                  accessibilityLabel={t("Type")}
                  options={filters}
                  selected={view.filter}
                  onSelect={(value) => {
                    const filter = filters.find((option) => option.value === value);
                    if (filter) setType(filter.value);
                  }}
                >
                  <Row
                    label={filters.find(({ value }) => value === view.filter)?.label ?? t("Type")}
                    chevron="down"
                  />
                </NativeMenu>
              </Group>
            ) : (
              <SegmentedPicker
                label={t("Type")}
                selection={view.filter}
                onChange={setType}
                options={filters}
              />
            )}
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
            {view.visible.mine.length === 0 &&
            view.visible.shared.length === 0 &&
            view.records.length === 0 &&
            view.environmentSecrets.length === 0 ? (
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
            {view.visible.mine.length + view.records.length + view.environmentSecrets.length > 0 ? (
              <Group>
                {view.environmentSecrets.map((item) => (
                  <Row
                    key={item.id}
                    leading={
                      <View
                        style={styles.tile}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      >
                        <NativeSymbol
                          ios="terminal"
                          android="terminal"
                          color={tokens.mutedForeground}
                        />
                      </View>
                    }
                    label={item.name}
                    subline={item.bots === "all" ? t("All bots") : t("Environment secret")}
                    chevron
                    onPress={() =>
                      router.push({ pathname: "/vault-environment", params: { name: item.name } })
                    }
                  />
                ))}
                {view.records.map((item) => (
                  <Row
                    key={item.id}
                    leading={
                      <View
                        style={styles.tile}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      >
                        <NativeSymbol
                          ios={item.kind === "card" ? "creditcard" : "person.crop.rectangle"}
                          android={item.kind === "card" ? "card" : "person"}
                          color={tokens.mutedForeground}
                        />
                      </View>
                    }
                    label={item.label || t("Card")}
                    subline={
                      item.kind === "card" ? maskedVaultCard(item.last4) : t("Contact details")
                    }
                    chevron
                    onPress={() =>
                      router.push({ pathname: "/vault-record", params: { id: item.id } })
                    }
                  />
                ))}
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
