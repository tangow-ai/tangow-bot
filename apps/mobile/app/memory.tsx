import { useHarnessSignedIn } from "@tangow/chat-ui/harness-auth";
import { nightAppSwitchLabel, useNightApps, useNightReview } from "@tangow/chat-ui/memory";
import { memoryModelChoices, parseModelOptionKey } from "@tangow/core";
import { Stack, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChoiceSections, Group, GroupAction, InkSwitch, Row } from "../components/bot-page/kit";
import { MemoryGroups, Observations } from "../components/bot-page/memory-groups";
import { useModelProviders } from "../components/providers/use-model-providers";
import { nightApps, setNightRead } from "../lib/account-memory";
import type { MobileMe } from "../lib/api";
import { harnessAuth, rpc } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";

const readMe = () => rpc<MobileMe>("me");

export default function MemoryScreen() {
  const styles = useThemedStyles(createStyles);
  const { t, locale } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const settings = useModelProviders();
  const { me, setMe, error, setError } = settings;
  const review = useNightReview(view ? null : me, locale, readMe, setMe);
  const focused = useIsFocused();
  const {
    groups,
    enabled,
    total,
    saving: savingApp,
    toggle: toggleApp,
    error: appError,
  } = useNightApps(
    focused && (view === "apps" || (!view && !!me?.dreamOn)),
    nightApps,
    setNightRead,
  );
  const signedIn = useHarnessSignedIn(me?.userId ?? "", harnessAuth);
  const [saving, setSaving] = useState(false);
  const labels = { own: t("Each bot's own"), unavailable: t("Unavailable") };
  const search = memoryModelChoices(settings, signedIn, labels);
  const night = memoryModelChoices(settings, signedIn, labels, "nightModel");
  const choices = view === "night" ? night : search;
  const label = t("Review every night");
  async function toggle(dreamOn: boolean) {
    setSaving(true);
    setError(null);
    try {
      setMe(await rpc<MobileMe>("preferences/update", { dreamOn }));
    } catch {
      setError(t("Could not save"));
    } finally {
      setSaving(false);
    }
  }

  async function choose(key: string) {
    setSaving(true);
    setError(null);
    try {
      if (key !== choices?.value)
        await rpc("preferences/update", {
          [view === "night" ? "nightModel" : "memoryModel"]: parseModelOptionKey(key),
        });
      if (navigation.isFocused()) router.back();
    } catch {
      setError(t("Could not save"));
    } finally {
      setSaving(false);
    }
  }
  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        {view === "apps" ? (
          <>
            <Stack.Screen options={{ title: t("Apps read at night") }} />
            {groups.map(({ spaceId, label, apps }) => (
              <Group key={spaceId} label={label}>
                {apps.map((app) => (
                  <Row
                    key={app.id}
                    label={app.name}
                    subline={app.accountName}
                    control={
                      <InkSwitch
                        accessibilityLabel={nightAppSwitchLabel(app, label)}
                        value={app.nightRead}
                        disabled={savingApp}
                        onValueChange={(checked) => void toggleApp(app, checked)}
                      />
                    }
                  />
                ))}
              </Group>
            ))}
          </>
        ) : view === "model" || view === "night" ? (
          <>
            <Stack.Screen options={{ title: view === "night" ? t("Model") : t("Search model") }} />
            {choices ? (
              <ChoiceSections
                options={choices.options.map(({ value, group, label }) => ({
                  id: value,
                  group,
                  label,
                }))}
                selected={choices.value}
                disabled={saving}
                onChoose={choose}
              />
            ) : null}
          </>
        ) : (
          <>
            {me?.dreamOn !== undefined ? (
              <Group label={t("At night")}>
                <Row
                  label={label}
                  subline={
                    review?.state === "failed"
                      ? review.bots
                        ? t("Last review failed for {bots}", { bots: review.bots })
                        : t("Last review failed")
                      : review?.state === "running"
                        ? t("Reviewing now")
                        : review
                          ? t("Last review {date}", { date: review.date })
                          : null
                  }
                  sublineTone={review?.state === "failed" ? "destructive" : "muted"}
                  sublineLines={0}
                  sublineAction={
                    review?.state === "failed" ? (
                      <GroupAction
                        emphasized
                        hitSlop={13}
                        label={t("Retry")}
                        disabled={saving}
                        onPress={() => void toggle(true)}
                      />
                    ) : null
                  }
                  control={
                    <InkSwitch
                      accessibilityLabel={label}
                      value={me.dreamOn}
                      disabled={saving}
                      onValueChange={toggle}
                    />
                  }
                />
                {me.dreamOn && night ? (
                  <Row
                    label={t("Model")}
                    value={night.label}
                    chevron
                    onPress={() => router.push({ pathname: "/memory", params: { view: "night" } })}
                  />
                ) : null}
                {me.dreamOn && total ? (
                  <Row
                    label={t("Apps")}
                    value={
                      enabled === total ? t("All") : t("{enabled} of {total}", { enabled, total })
                    }
                    chevron
                    onPress={() => router.push({ pathname: "/memory", params: { view: "apps" } })}
                  />
                ) : null}
              </Group>
            ) : null}
            {search ? (
              <Group>
                <Row
                  label={t("Search model")}
                  value={search.label}
                  chevron
                  onPress={() => router.push({ pathname: "/memory", params: { view: "model" } })}
                />
              </Group>
            ) : null}
            <MemoryGroups />
            {me?.dreamOn ? <Observations /> : null}
          </>
        )}
        {error || appError ? (
          <Group>
            <Row
              label={error ?? (appError === "save" ? t("Could not save") : t("Could not load"))}
            />
          </Group>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 20, gap: 24 },
  });
}
