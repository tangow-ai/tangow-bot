import { Stack, useTheme } from "expo-router";
import { useInbox } from "../../../components/home/inbox-provider";
import { useI18n } from "../../../lib/i18n";
import { primaryInboxBot } from "../../../lib/inbox-spaces";
import { stackScreenOptions } from "../../../lib/stack-screen-options";

export const unstable_settings = { initialRouteName: "index" };

/** The primary bot's tab: its conversation is the root, and chats opened from it stack above. */
export default function PrimaryStack() {
  const theme = useTheme();
  const { t } = useI18n();
  const { me, spaces } = useInbox();
  const bot = primaryInboxBot(spaces, me?.primaryBotId);
  if (!bot) return null;
  return (
    // A new primary bot remounts the tab: its root's params are only read when it is created.
    <Stack key={bot.id} screenOptions={stackScreenOptions(theme)}>
      <Stack.Screen
        name="index"
        options={{ title: t("Thread") }}
        initialParams={{ botId: bot.id, name: bot.name, spaceId: bot.spaceId }}
      />
      <Stack.Screen name="thread" options={{ title: t("Thread") }} />
      <Stack.Screen name="group-thread" options={{ title: t("Channel") }} />
    </Stack>
  );
}
