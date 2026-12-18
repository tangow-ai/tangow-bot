import { Redirect, Tabs } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { InboxProvider, useInbox } from "../../components/home/inbox-provider";
import { createHomeStyles } from "../../components/home/styles";
import { HomeTabBar } from "../../components/home/tab-bar";
import { native, useThemedStyles } from "../../lib/native";

function TabsGate() {
  const styles = useThemedStyles(createHomeStyles);
  const { ready, hasSession } = useInbox();
  if (!ready) {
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
