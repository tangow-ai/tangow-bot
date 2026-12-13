import { missingModelAccount } from "@tangow/core";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { Group, Row, SaveMeta } from "../components/bot-page/kit";
import type { BotChoiceKind } from "../lib/bot-choices";
import { modelChoice, thinkingChoice, useModelFields } from "../lib/bot-choices";
import type { BotPageContext } from "../lib/bot-page";
import { useBotPageContext, useModelCatalog } from "../lib/bot-page";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";

/** The model the bot runs and how hard it thinks; each opens its list, which saves when picked. */
export default function BotModelScreen() {
  const { botId = "" } = useLocalSearchParams<{ botId: string }>();
  const page = useBotPageContext(botId);
  const tokens = useMobileTokens();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: tokens.background }}
      contentContainerStyle={{ padding: 16, paddingTop: 24 }}
    >
      {page ? <ModelChoices page={page} /> : null}
    </ScrollView>
  );
}

function ModelChoices({ page }: { page: BotPageContext }) {
  const { t } = useI18n();
  const router = useRouter();
  // Back from Connections, the connections and the Claude sign-in are read again.
  const [focus, setFocus] = useState(0);
  const fields = useModelFields(page, focus);
  const { retry: reread } = useModelCatalog();
  const retry = useRef(reread);
  retry.current = reread;
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) {
        setFocus((count) => count + 1);
        retry.current();
      }
      shown.current = true;
    }, []),
  );
  const model = modelChoice(page, fields);
  const missing = fields.catalog
    ? missingModelAccount(fields.catalog, fields.signedIn, fields.model.value)
    : null;
  const thinking = thinkingChoice(page, fields);
  const open = (kind: BotChoiceKind) =>
    router.push({ pathname: "/bot-choice", params: { botId: page.bot.id, kind } });
  return (
    <Group>
      <Row
        label={model.title}
        subline={
          fields.load.kind === "failed"
            ? t("Could not load model settings")
            : missing?.name
              ? t("{bot} can't reply until {account} is connected.", {
                  bot: page.bot.name,
                  account: missing.name,
                })
              : missing
                ? t("{bot} can't reply until its model's account is connected.", {
                    bot: page.bot.name,
                  })
                : null
        }
        sublineTone={missing && fields.load.kind !== "failed" ? "destructive" : "muted"}
        sublineLines={4}
        value={model.selected?.label}
        meta={<SaveMeta state={model.save.state} onRetry={() => void model.save.retry()} />}
        chevron
        disabled={model.disabled}
        onPress={() => open("model")}
      />
      {missing ? (
        <Row
          label={
            missing.name ? t("Connect {account}", { account: missing.name }) : t("Connect account")
          }
          chevron
          onPress={() =>
            router.push({ pathname: "/providers", params: { provider: missing.provider } })
          }
        />
      ) : null}
      {thinking?.load.kind === "ready" ? (
        <Row
          label={thinking.title}
          value={thinking.selected?.label}
          meta={<SaveMeta state={thinking.save.state} onRetry={() => void thinking.save.retry()} />}
          chevron
          disabled={thinking.disabled}
          onPress={() => open("thinking")}
        />
      ) : null}
    </Group>
  );
}
