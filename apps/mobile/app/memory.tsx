import { useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MemoryGroups } from "../components/bot-page/memory-groups";
import { native, useThemedStyles } from "../lib/native";

export default function MemoryScreen() {
  const styles = useThemedStyles(createStyles);
  const { spaceName } = useLocalSearchParams<{ spaceName: string }>();
  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <MemoryGroups spaceName={spaceName} />
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 20, gap: 20 },
  });
}
