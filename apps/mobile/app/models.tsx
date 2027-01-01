import { useHarnessSignedIn } from "@tangow/chat-ui/harness-auth";
import type {
  ModelCategory,
  ModelRouting,
  SpaceDecisionConfig,
  ThinkingLevel,
} from "@tangow/contracts";
import { parseModelOptionKey, spaceModelChoices, thinkingChoices } from "@tangow/core";
import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChoiceSections, Group, Row } from "../components/bot-page/kit";
import { NativeMenu } from "../components/native-menu";
import type {
  MobileMe,
  MobileModel,
  MobileModelCredential,
  MobileSpaceNavigation,
} from "../lib/api";
import { harnessAuth, rpc, selectedSpaceId } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { modelCatalogRead } from "../lib/bot-page-state";
import { decisionModelValue } from "../lib/decision-model";
import { failureText } from "../lib/failure-text";
import { useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";
import { thinkingLevelLabel } from "../lib/thinking-level";

/** The space's model choice; keys are connected once in Connections. */
function useModels() {
  const { t } = useI18n();
  const [routing, setRouting] = useState<ModelRouting>({
    auto: false,
    claudeAutoAvailable: false,
    categories: [],
  });
  const [routingBusy, setRoutingBusy] = useState(false);
  const [catalog, setCatalog] = useState<MobileModel[]>([]);
  const [credentials, setCredentials] = useState<MobileModelCredential[]>([]);
  const [me, setMe] = useState<MobileMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [nextMe, nextCatalog, nextCredentials, nextRouting] = await Promise.all([
      rpc<MobileMe>("me"),
      rpc<MobileModel[]>("models/list"),
      rpc<MobileModelCredential[]>("models/credentials"),
      rpc<ModelRouting>("models/routing"),
    ]);
    setMe(nextMe);
    setRouting(nextRouting);
    setCatalog(nextCatalog);
    setCredentials(nextCredentials);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load()
        .catch((err: unknown) => setError(failureText(err, t("Could not load model settings"))))
        .finally(() => setLoading(false));
    }, [load]),
  );

  async function saveRouting(action: () => Promise<unknown>, refresh = true) {
    setRoutingBusy(true);
    setError(null);
    try {
      await action();
      modelCatalogRead(selectedSpaceId() ?? "").reset();
    } catch (error) {
      setError(failureText(error, t("Could not save")));
      setRoutingBusy(false);
      return false;
    }
    if (refresh) {
      await load().catch((error: unknown) =>
        setError(failureText(error, t("Could not load model settings"))),
      );
    }
    setRoutingBusy(false);
    return true;
  }
  return { routing, catalog, credentials, me, routingBusy, loading, error, saveRouting };
}

export default function Models() {
  const styles = useThemedStyles(createModelsStyles);
  const settings = useModels();
  const { loading, catalog, me, error } = settings;
  if (loading && catalog.length === 0) {
    return (
      <SafeAreaView edges={["bottom"]} style={[styles.screen, styles.centered]}>
        <ActivityIndicator color={native.secondaryLabel} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {me ? <ModelRows settings={settings} userId={me.userId} /> : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function ModelRows({
  settings,
  userId,
}: {
  settings: ReturnType<typeof useModels>;
  userId: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const { routing, routingBusy, saveRouting } = settings;
  const [ownerDecision, setOwnerDecision] = useState<SpaceDecisionConfig | null>();
  useFocusEffect(
    useCallback(() => {
      if (view) return;
      setOwnerDecision(undefined);
      let active = true;
      void Promise.all([
        rpc<MobileSpaceNavigation>("spaces/list"),
        rpc<SpaceDecisionConfig | null>("decision/providerConfig"),
      ])
        .then(([{ spaces, current }, decision]) => {
          const isOwner = spaces.find((space) => space.id === current.id)?.canRename;
          if (active && isOwner) setOwnerDecision(decision);
        })
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, [view]),
  );
  const signedIn = useHarnessSignedIn(userId, harnessAuth);
  const choices = spaceModelChoices(settings, signedIn ?? false, t("Auto"));
  if (view === "default") {
    async function choose(key: string) {
      const model = parseModelOptionKey(key);
      const saved =
        key === choices.value ||
        (await saveRouting(
          () =>
            model ? rpc("models/setDefault", model) : rpc("models/setAuto", { enabled: true }),
          false,
        ));
      if (saved && navigation.isFocused()) router.back();
    }
    return (
      <>
        <Stack.Screen options={{ title: t("Your default") }} />
        <ChoiceSections
          options={choices.options.map(({ value, label, group }) => ({ id: value, label, group }))}
          selected={choices.value}
          disabled={routingBusy}
          onChoose={choose}
        />
      </>
    );
  }
  if (view === "auto" && routing.auto) {
    return (
      <>
        <Stack.Screen options={{ title: t("How Auto chooses") }} />
        <AutoCategories settings={settings} connectedOptions={choices.categoryOptions} />
      </>
    );
  }
  return (
    <Group>
      <Row
        label={t("Your default")}
        value={choices.label ?? t("Deployment default")}
        chevron
        onPress={() => router.push({ pathname: "/models", params: { view: "default" } })}
      />
      {routing.auto ? (
        <Row
          label={t("How Auto chooses")}
          chevron
          onPress={() => router.push({ pathname: "/models", params: { view: "auto" } })}
        />
      ) : null}
      {ownerDecision !== undefined ? (
        <Row
          label={t("Decision model")}
          value={decisionModelValue(ownerDecision, settings.catalog)}
          subline={
            ownerDecision
              ? t("Space owner only")
              : `${t("Space owner only")}\n${t("Set up on the web")}`
          }
          sublineLines={3}
        />
      ) : null}
    </Group>
  );
}

function AutoCategories({
  settings,
  connectedOptions,
}: {
  settings: ReturnType<typeof useModels>;
  connectedOptions: ReturnType<typeof spaceModelChoices>["categoryOptions"];
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createModelsStyles);
  const { routing, catalog, credentials, me, routingBusy, saveRouting } = settings;
  const categoryLabels: Array<{ category: ModelCategory; label: string }> = [
    { category: "fast", label: t("Quick") },
    { category: "everyday", label: t("Everyday") },
    { category: "complex", label: t("Complex") },
  ];
  function assignCategory(
    category: ModelCategory,
    key: string,
    thinkingLevel: ThinkingLevel | null = null,
  ) {
    const model = parseModelOptionKey(key);
    return saveRouting(() =>
      model
        ? rpc("models/setCategory", { category, ...model, thinkingLevel })
        : rpc("models/clearCategory", { category }),
    );
  }

  return (
    <View style={styles.card}>
      {categoryLabels.map(({ category, label }) => {
        const assignment = routing.categories.find((item) => item.category === category);
        const key = assignment ? `${assignment.provider}::${assignment.modelId}` : "";
        const { levels } = thinkingChoices({ catalog, credentials, me }, key);
        return (
          <View key={category}>
            <NativeMenu
              title={label}
              accessibilityLabel={label}
              disabled={routingBusy}
              selected={key}
              options={[
                { value: "", label: t("Default") },
                ...connectedOptions.map((option) => ({
                  value: option.key,
                  label: option.label,
                })),
              ]}
              onSelect={(value) => void assignCategory(category, value)}
              style={styles.modelRow}
            >
              <Text style={styles.modelLabel}>{label}</Text>
              <Text style={styles.secondary}>
                {connectedOptions.find((option) => option.key === key)?.label ??
                  assignment?.modelId ??
                  t("Default")}
              </Text>
            </NativeMenu>
            {assignment && levels.length ? (
              <NativeMenu
                title={t("Reasoning effort")}
                accessibilityLabel={t("Reasoning effort")}
                disabled={routingBusy}
                selected={assignment.thinkingLevel ?? ""}
                options={[
                  { value: "", label: t("Default") },
                  ...levels.map((level) => ({
                    value: level,
                    label: thinkingLevelLabel(level),
                  })),
                ]}
                onSelect={(value) =>
                  void assignCategory(
                    category,
                    key,
                    levels.find((level) => level === value) ?? null,
                  )
                }
                style={styles.modelRow}
              >
                <Text style={styles.modelLabel}>{t("Reasoning effort")}</Text>
                <Text style={styles.secondary}>
                  {assignment.thinkingLevel
                    ? thinkingLevelLabel(assignment.thinkingLevel)
                    : t("Default")}
                </Text>
              </NativeMenu>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function createModelsStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: native.page,
    },
    centered: {
      alignItems: "center",
      justifyContent: "center",
    },
    content: {
      padding: 20,
      gap: 12,
      paddingBottom: 40,
    },
    secondary: {
      color: native.secondaryLabel,
      fontSize: 14,
      lineHeight: 20,
      marginTop: 4,
    },
    card: {
      borderRadius: 14,
      backgroundColor: native.fill,
      overflow: "hidden",
    },
    modelRow: {
      minHeight: 54,
      paddingHorizontal: 16,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: native.fillPressed,
    },
    modelLabel: {
      flex: 1,
      color: native.label,
      fontSize: 15,
    },
    error: {
      color: tokens.destructive,
      fontSize: 14,
      marginTop: 4,
    },
  });
}
