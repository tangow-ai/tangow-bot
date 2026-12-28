import { Stack, useTheme } from "expo-router";
import { useI18n } from "../../../lib/i18n";
import { stackScreenOptions } from "../../../lib/stack-screen-options";

// Each tab keeps its own stack, so a conversation opens in the tab it came from with the bar under it.
export const unstable_settings = {
  initialRouteName: "index",
  "your-turn": { initialRouteName: "your-turn" },
  library: { initialRouteName: "library" },
  search: { initialRouteName: "search" },
};

export default function TabStack({ segment }: { segment: string }) {
  const theme = useTheme();
  const { t } = useI18n();
  const root =
    segment === "(your-turn)"
      ? "your-turn"
      : segment === "(library)"
        ? "library"
        : segment === "(search)"
          ? "search"
          : "index";
  return (
    <Stack screenOptions={stackScreenOptions(theme)}>
      <Stack.Screen name={root} options={{ headerShown: false }} />
      <Stack.Screen name="thread" options={{ title: t("Thread") }} />
      <Stack.Screen name="group-thread" options={{ title: t("Channel") }} />
    </Stack>
  );
}
