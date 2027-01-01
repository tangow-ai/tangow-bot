import { Stack, useTheme } from "expo-router";
import { useInbox } from "../../../components/home/inbox-provider";
import { useI18n } from "../../../lib/i18n";
import { stackScreenOptions } from "../../../lib/stack-screen-options";

export const unstable_settings = { initialRouteName: "index" };

/** The primary bot's conversation is the only screen in its tab. */
export default function PrimaryStack() {
  const theme = useTheme();
  const { t } = useI18n();
  const { primaryBot: bot } = useInbox();
  if (!bot) return null;
  return (
    // A new primary bot remounts the tab: its root's params are only read when it is created.
    <Stack key={bot.id} screenOptions={stackScreenOptions(theme)}>
      <Stack.Screen
        name="index"
        options={{ title: t("Thread") }}
        initialParams={{ botId: bot.id, name: bot.name, spaceId: bot.spaceId }}
      />
    </Stack>
  );
}
