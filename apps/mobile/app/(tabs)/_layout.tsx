import type { Href } from "expo-router";
import { Redirect, Tabs, useNavigation, useRouter } from "expo-router";
import { useLayoutEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { InboxProvider, useInbox } from "../../components/home/inbox-provider";
import { createHomeStyles } from "../../components/home/styles";
import { HomeTabBar } from "../../components/home/tab-bar";
import { native, useThemedStyles } from "../../lib/native";
import { usePhoneVoice, useRootStack } from "../../lib/phone-voice";
import {
  botInTabs,
  chatAction,
  chatRoute,
  clearPendingChat,
  coversTabs,
  selectedTab,
  usePendingChat,
} from "../../lib/tab-navigation";
import { useVoicePlace } from "../../lib/use-voice-place";

function TabsGate() {
  const styles = useThemedStyles(createHomeStyles);
  const { ready, hasSession, me, primaryBot, error, unreachable } = useInbox();
  const navigation = useNavigation();
  const router = useRouter();
  const pending = usePendingChat();
  const primaryId = primaryBot?.id;
  const voiceId = usePhoneVoice()?.bot.id;
  useVoicePlace(useRootStack((root) => voiceId !== undefined && botInTabs(root) === voiceId));
  const waiting = pending?.to.pathname === "/thread" && !me;

  useLayoutEffect(() => {
    if (!pending || !ready) return;
    if (!hasSession) return clearPendingChat();
    const root = navigation.getState();
    if (waiting) {
      // The inbox refreshes on focus, including when a sheet was covering it at launch.
      if (coversTabs(root)) router.dismissAll();
      return;
    }
    const route = chatRoute(root, pending.to, primaryId);
    if ("screen" in route) {
      navigation.dispatch({
        type: "NAVIGATE",
        payload: { name: "(tabs)", params: route, pop: true },
      });
    } else {
      if (coversTabs(root)) router.dismissAll();
      router[chatAction(root, pending.to, pending.via)](route as Href);
    }
    clearPendingChat();
  }, [pending, ready, hasSession, waiting, primaryId, navigation, router]);

  // Mount a cold link directly in its tab. If offline, show the inbox's retry screen
  // and resolve the link when the inbox recovers.
  const coldLink = pending && !selectedTab(navigation.getState())?.key;
  if (!ready || (hasSession && coldLink && !error && !unreachable)) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <ActivityIndicator color={native.secondaryLabel} />
      </View>
    );
  }
  if (!hasSession) return <Redirect href="/sign-in" />;
  return (
    <Tabs
      screenOptions={{ headerShown: false, animation: "none" }}
      tabBar={(props) => <HomeTabBar {...props} />}
    >
      <Tabs.Screen name="(home)" />
      <Tabs.Screen name="(your-turn)" />
      <Tabs.Screen name="(library)" />
      <Tabs.Screen name="(search)" />
      <Tabs.Screen name="(primary)" />
    </Tabs>
  );
}

export default function TabsLayout() {
  return (
    <InboxProvider>
      <TabsGate />
    </InboxProvider>
  );
}
