import type { Theme } from "expo-router";
import { native } from "./native";

/** The look every stack shares: the root one and each tab's own. */
export function stackScreenOptions(theme: Theme) {
  return {
    headerStyle: { backgroundColor: theme.colors.background },
    headerTintColor: theme.colors.text,
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal" as const,
    contentStyle: { backgroundColor: String(native.page) },
  };
}
