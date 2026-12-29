import type { MessageBlock } from "@tangow/contracts";
import { Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { NativeSymbol } from "./native-symbol";
import { proposalCardStyles } from "./routine-card-preview";

type ChannelPreview = NonNullable<Extract<MessageBlock, { kind: "ask" }>["channel"]>;

/**
 * What a channel card creates: its space when not the personal one, its name, section and bots,
 * and the whole brief the first bot reads. The routine card's anatomy.
 */
export function ChannelCardPreview({ channel }: { channel: ChannelPreview }) {
  const { t } = useI18n();
  const styles = useThemedStyles(proposalCardStyles);
  const tokens = useMobileTokens();
  return (
    <View style={styles.box}>
      {channel.space ? <Text style={styles.meta}>{channel.space}</Text> : null}
      <View style={styles.nameRow}>
        <NativeSymbol
          ios="number"
          android="chatbubbles-outline"
          size={13}
          color={tokens.foreground}
        />
        <Text style={styles.name}>{channel.name}</Text>
      </View>
      {channel.section ? (
        <Text style={styles.meta}>{`${t("Section")} · ${channel.section}`}</Text>
      ) : null}
      <Text style={styles.meta}>
        {`${t("Bots")} · ${channel.bots.map((bot) => bot.name).join(", ")}`}
      </Text>
      <Text style={styles.body}>{channel.brief}</Text>
    </View>
  );
}
