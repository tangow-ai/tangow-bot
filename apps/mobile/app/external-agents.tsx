import type { AgentClient } from "@tangow/chat-ui/external-agents";
import {
  agentAccess,
  agentClients,
  agentDates,
  agentHelp,
  agentSetup,
  claudeConnectors,
} from "@tangow/chat-ui/external-agents";
import type { ExternalAgent } from "@tangow/contracts";
import { sizes } from "@tangow/ui-tokens";
import * as Clipboard from "expo-clipboard";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CapsuleButton } from "../components/AskActions";
import {
  Group,
  LoadFailed,
  LoadingRows,
  QuietLine,
  Row,
  useFocusedRead,
} from "../components/bot-page/kit";
import { NativeSymbol } from "../components/native-symbol";
import { rpc } from "../lib/api";
import { dateLocaleForUi, t, useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";

const nameOf = (agent: ExternalAgent) => agent.clientName?.trim() || t("Unnamed agent");
const clientName = (client: AgentClient) => (client === "Other" ? t("Other") : client);
const accessOf = (agent: ExternalAgent) =>
  agentAccess(
    agent,
    {
      label: t("Read your memory"),
      subline: t("Your memories and your conversations with your bots, in all your spaces."),
    },
    {
      label: t("Configure {spaceName}", { spaceName: agent.spaceName }),
      subline: t("View, create and update your bots, channels, routines and skills in this space."),
    },
  );

export default function ExternalAgents() {
  useI18n();
  const { grantId, connect, client } = useLocalSearchParams<{
    grantId?: string;
    connect?: string;
    client?: string;
  }>();
  const styles = useThemedStyles(createStyles);
  const choice = agentClients.find((value) => value === client);
  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        {choice ? <Help client={choice} /> : connect ? <Choices /> : <Grants grantId={grantId} />}
      </ScrollView>
    </SafeAreaView>
  );
}

function Grants({ grantId }: { grantId?: string }) {
  const router = useRouter();
  const { read, retry, reload } = useFocusedRead(
    () => rpc<ExternalAgent[]>("oauthGrants/list"),
    [],
  );
  useFocusEffect(
    useCallback(() => {
      const listener = AppState.addEventListener("change", (state) => {
        if (state === "active") reload();
      });
      return () => listener.remove();
    }, [reload]),
  );
  if (read.kind === "loading")
    return (
      <Group>
        <LoadingRows />
      </Group>
    );
  if (read.kind === "failed") return <LoadFailed onRetry={retry} />;
  if (grantId) {
    const agent = read.value.find((item) => item.id === grantId);
    return agent ? <Detail agent={agent} /> : <QuietLine>{t("Unavailable")}</QuietLine>;
  }
  if (!read.value.length) return <Choices />;
  const add = () => router.push({ pathname: "/external-agents", params: { connect: "1" } });
  return (
    <>
      <Stack.Screen
        options={{
          title: t("External agents"),
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Connect an agent")}
              onPress={add}
              style={styles.add}
            >
              <NativeSymbol ios="plus" android="add" size={sizes.stack} />
            </Pressable>
          ),
          unstable_headerRightItems: () => [
            {
              type: "button",
              label: t("Connect an agent"),
              icon: { type: "sfSymbol", name: "plus" },
              onPress: add,
            },
          ],
        }}
      />
      <Group>
        {read.value.map((agent) => (
          <Row
            key={agent.id}
            label={nameOf(agent)}
            subline={accessOf(agent)
              .map((row) => row.label)
              .join(" · ")}
            sublineLines={0}
            chevron
            onPress={() =>
              router.push({ pathname: "/external-agents", params: { grantId: agent.id } })
            }
          />
        ))}
      </Group>
    </>
  );
}

function Choices() {
  const router = useRouter();
  return (
    <>
      <Stack.Screen
        options={{
          title: t("Connect an agent"),
          headerRight: () => null,
          unstable_headerRightItems: () => [],
        }}
      />
      <Group>
        {agentClients.map((client) => (
          <Row
            key={client}
            label={clientName(client)}
            chevron
            onPress={() => router.push({ pathname: "/external-agents", params: { client } })}
          />
        ))}
      </Group>
    </>
  );
}

function Help({ client }: { client: AgentClient }) {
  const { read, retry } = useFocusedRead(() => rpc<string | null>("oauthGrants/endpoint"), []);
  const [copied, setCopied] = useState(false);
  const styles = useThemedStyles(createStyles);
  const text = read.kind === "ready" ? agentSetup(client, read.value) : null;
  return (
    <>
      <Stack.Screen options={{ title: clientName(client) }} />
      {read.kind === "loading" ? (
        <Group>
          <LoadingRows />
        </Group>
      ) : read.kind === "failed" ? (
        <LoadFailed onRetry={retry} />
      ) : text ? (
        <>
          <View style={styles.help}>
            <Group>
              <Text selectable style={styles.code}>
                {text}
              </Text>
            </Group>
            <Text style={styles.note}>{t(agentHelp(client, true))}</Text>
          </View>
          <View style={styles.actions}>
            <CapsuleButton
              label={t("Share")}
              kind="primary"
              height={sizes.mobileAction}
              onPress={() => {
                void Share.share({ message: text }).catch(() => Alert.alert(t("Try again.")));
              }}
            />
            <CapsuleButton
              label={copied ? t("Copied") : t("Copy")}
              kind="secondary"
              height={sizes.mobileAction}
              onPress={() => {
                void Clipboard.setStringAsync(text).then(
                  () => setCopied(true),
                  () => Alert.alert(t("Couldn't copy.")),
                );
              }}
            />
            {client === "Claude" ? (
              <CapsuleButton
                label={t("Open Claude")}
                kind="secondary"
                height={sizes.mobileAction}
                onPress={() => {
                  void Linking.openURL(claudeConnectors).catch(() => Alert.alert(t("Try again.")));
                }}
              />
            ) : null}
          </View>
        </>
      ) : (
        <QuietLine>
          {read.value && client === "Claude"
            ? t("Claude can't reach this server over the internet.")
            : t("Unavailable")}
        </QuietLine>
      )}
    </>
  );
}

function Detail({ agent }: { agent: ExternalAgent }) {
  const router = useRouter();
  const [revoking, setRevoking] = useState(false);
  const name = nameOf(agent);
  const dates = agentDates(agent, dateLocaleForUi(), t("Today"), t("Never used"));
  async function revoke() {
    setRevoking(true);
    try {
      await rpc("oauthGrants/revoke", { grantId: agent.id });
      router.back();
    } catch {
      setRevoking(false);
      Alert.alert(t("Couldn't revoke access."));
    }
  }
  function confirm() {
    Alert.alert(t("Revoke access for {revokingName}?", { revokingName: name }), undefined, [
      { text: t("Cancel"), style: "cancel" },
      { text: t("Revoke"), style: "destructive", onPress: () => void revoke() },
    ]);
  }
  return (
    <>
      <Stack.Screen options={{ title: name }} />
      <Group>
        {accessOf(agent).map((row) => (
          <Row key={row.label} {...row} sublineLines={0} />
        ))}
      </Group>
      <Group>
        <Row label={t("Connected")} value={dates.shortConnected} />
        <Row label={t("Last used")} value={dates.shortLastUsed} />
      </Group>
      <Group>
        <Row label={t("Revoke access")} destructive disabled={revoking} onPress={confirm} />
      </Group>
    </>
  );
}

const styles = StyleSheet.create({
  add: {
    width: sizes.composerTarget,
    height: sizes.composerTarget,
    alignItems: "center",
    justifyContent: "center",
  },
});
function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: sizes.stackXs, gap: sizes.stack },
    help: { gap: sizes.stackXs / 2 },
    code: {
      ...nativeTextStyle("mono"),
      fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
      color: native.label,
      padding: sizes.stackXs,
    },
    note: {
      ...nativeTextStyle("meta"),
      color: native.secondaryLabel,
      paddingHorizontal: sizes.stackXs,
    },
    actions: { gap: sizes.stackXs / 2 },
  });
}
