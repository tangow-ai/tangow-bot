import type { RunDetails } from "@tangow/core";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../lib/appearance";
import { formatShortDuration } from "../lib/format-elapsed";
import { dateLocaleForUi, useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { createAgentStepsStyles, StepCalls } from "./agent-steps";
import { NativeSymbol } from "./native-symbol";

/**
 * What a run recorded about itself, folded under its model, duration and step count, then its
 * tool calls. Web counterpart: apps/web/src/components/RunFacts.tsx.
 */
export function RunFacts({ details: { run, model, calls } }: { details: RunDetails }) {
  const { t } = useI18n();
  const steps = useThemedStyles(createAgentStepsStyles);
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const [expanded, setExpanded] = useState(false);
  const count = (value: number) => value.toLocaleString(dateLocaleForUi());
  const summary = [
    model,
    run.durationMs === null ? null : formatShortDuration(run.durationMs),
    calls.length === 0
      ? null
      : calls.length === 1
        ? t("1 step")
        : t("{count} steps", { count: calls.length }),
  ]
    .filter((fact) => fact !== null)
    .join(" · ");
  const { routing } = run;
  // What the run recorded, as recorded: only the labels are translated.
  const rows: [label: string, value: string | null | undefined][] = [
    [t("Model"), model],
    [t("Effort"), run.effort ?? "—"],
    [t("Routing"), routing?.mode],
    [t("Requested"), routing?.requestedCategory],
    [t("Category"), routing?.category],
    [t("Fallback"), routing?.fallback],
    [t("Trigger"), run.trigger],
    [
      t("Tokens"),
      run.usage
        ? t("{input} in · {output} out", {
            input: count(run.usage.inputTokens),
            output: count(run.usage.outputTokens),
          })
        : null,
    ],
    [t("Started"), new Date(run.startedAt).toLocaleTimeString(dateLocaleForUi())],
    [t("Run"), run.runId],
  ];
  return (
    <View style={steps.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary}
        accessibilityState={{ expanded }}
        hitSlop={12}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => [steps.toggle, pressed && steps.pressed]}
      >
        <NativeSymbol
          ios={expanded ? "chevron.down" : "chevron.right"}
          android={expanded ? "chevron-down-outline" : "chevron-forward-outline"}
          size={12}
          color={tokens.mutedForeground}
        />
        <Text style={[steps.toggleLabel, styles.shrink]}>{summary}</Text>
      </Pressable>
      {expanded ? (
        <View style={[steps.callList, styles.panel]}>
          {rows.map(([label, value]) =>
            value ? (
              <View key={label} style={styles.fact}>
                <Text style={styles.label}>{label}</Text>
                <Text selectable style={styles.value}>
                  {value}
                </Text>
              </View>
            ) : null,
          )}
          <StepCalls calls={calls} />
        </View>
      ) : null}
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    shrink: { flexShrink: 1 },
    panel: { alignSelf: "stretch" },
    fact: { flexDirection: "row", gap: 12 },
    label: { width: 104, color: tokens.mutedForeground, ...nativeTextStyle("reasoning") },
    value: { flex: 1, color: tokens.foreground, ...nativeTextStyle("reasoning") },
  });
}
