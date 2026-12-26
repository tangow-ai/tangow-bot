import { useHarnessSignedIn } from "@tangow/chat-ui/harness-auth";
import { memoryModelChoices, parseModelOptionKey } from "@tangow/core";
import { Stack, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChoiceSections, Group, Row } from "../components/bot-page/kit";
import { MemoryGroups } from "../components/bot-page/memory-groups";
import { useModelProviders } from "../components/providers/use-model-providers";
import { harnessAuth, rpc } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";

export default function MemoryScreen() {
  const styles = useThemedStyles(createStyles);
  const { t } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const { view, recordId } = useLocalSearchParams<{ view?: string; recordId?: string }>();
  const settings = useModelProviders();
  const { me, error, setError } = settings;
  const signedIn = useHarnessSignedIn(me?.userId ?? "", harnessAuth);
  const [saving, setSaving] = useState(false);
  const choices = memoryModelChoices(settings, signedIn, {
    own: t("Each bot's own"),
    unavailable: t("Unavailable"),
  });

  async function choose(key: string) {
    setSaving(true);
    setError(null);
    try {
      if (key !== choices?.value)
        await rpc("preferences/update", { memoryModel: parseModelOptionKey(key) });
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
        {recordId ? (
          <MemoryGroups recordId={recordId} />
        ) : view === "model" ? (
          <>
            <Stack.Screen options={{ title: t("Search model") }} />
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
            {choices ? (
              <Group>
                <Row
                  label={t("Search model")}
                  value={choices.label}
                  chevron
                  onPress={() => router.push({ pathname: "/memory", params: { view: "model" } })}
                />
              </Group>
            ) : null}
            <MemoryGroups />
          </>
        )}
        {error ? (
          <Group>
            <Row label={error} />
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
