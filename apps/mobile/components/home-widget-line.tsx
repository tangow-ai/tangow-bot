import { radii, sizes } from "@tangow/ui-tokens";
import { useRouter } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { refreshHomeWidgets } from "../lib/api";
import type { WidgetInstructions } from "../lib/home-widgets";
import { homeWidgetLine, homeWidgets } from "../lib/home-widgets";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { openSheet } from "../lib/sheet";
import { nativeTextStyle } from "../lib/typography";
import { CapsuleButton } from "./AskActions";
import { Group } from "./bot-page/kit";
import { NativeSymbol } from "./native-symbol";

export function HomeWidgetLine({ id, closeViewer }: { id: string; closeViewer?: () => void }) {
  const router = useRouter();
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const state = useSyncExternalStore(homeWidgets.subscribe, homeWidgets.state);
  useEffect(() => {
    void refreshHomeWidgets(id);
  }, [id]);
  const line = homeWidgetLine(state.kind === "ready" ? state.value : null, id, t);
  if (!line) return null;
  const color = tokens.mutedForeground;
  const label = line === "shown" ? t("On Home Screen") : t("Show on Home Screen");
  function show(instructions: WidgetInstructions) {
    closeViewer?.();
    openSheet(router, (close) => <HomeWidgetSheet instructions={instructions} close={close} />, {
      background: tokens.sheet,
    });
  }
  if (closeViewer) {
    return line === "shown" ? null : (
      <CapsuleButton
        label={label}
        kind="primary"
        height={sizes.primaryButton}
        onPress={() => show(line)}
      />
    );
  }
  const content = (
    <>
      <NativeSymbol
        ios="iphone"
        android="phone-portrait-outline"
        size={sizes.receipt}
        color={color}
      />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </>
  );
  if (line === "shown") return <View style={styles.line}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
      onPress={() => show(line)}
    >
      {content}
      <Text style={[styles.label, { color }]}>›</Text>
    </Pressable>
  );
}

function HomeWidgetSheet({
  instructions,
  close,
}: {
  instructions: WidgetInstructions;
  close: () => void;
}) {
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const ink = { color: tokens.foreground };
  return (
    <View style={styles.sheet}>
      <Text accessibilityRole="header" style={[styles.title, ink]}>
        {instructions.title}
      </Text>
      <Group>
        {instructions.steps.map((step, index) => (
          <View key={step} accessible style={styles.step}>
            <View style={[styles.badge, { backgroundColor: tokens.well }]}>
              <Text style={[styles.number, ink]}>{index + 1}</Text>
            </View>
            <Text style={[styles.stepText, ink]}>{step}</Text>
          </View>
        ))}
      </Group>
      {instructions.note ? (
        <Text style={[styles.note, { color: tokens.mutedForeground }]}>{instructions.note}</Text>
      ) : null}
      <View style={styles.action}>
        <CapsuleButton
          label={t("Got it")}
          kind="primary"
          height={sizes.primaryButton}
          onPress={close}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 16,
    minHeight: sizes.mobileStack,
  },
  label: { ...nativeTextStyle("meta"), flexShrink: 1 },
  pressed: { opacity: 0.6 },
  sheet: { paddingTop: 35, paddingHorizontal: 16 },
  title: { ...nativeTextStyle("shelfTitle"), marginHorizontal: 4, marginBottom: 14 },
  step: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: sizes.mobilePrimary,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  badge: {
    minWidth: sizes.row,
    minHeight: sizes.row,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
  number: nativeTextStyle("rowName", { weight: 600 }),
  stepText: { flex: 1, ...nativeTextStyle("body", { leading: 22 / 16 }) },
  note: { ...nativeTextStyle("meta"), marginTop: 12, marginHorizontal: 4 },
  action: { paddingTop: 20 },
});
