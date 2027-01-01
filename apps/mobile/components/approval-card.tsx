import type { MessageBlock } from "@tangow/contracts";
import {
  canEditSpawnBotCard,
  isApprovalAskBlock,
  routineCardSettlement,
  selectedAskActionLabel,
} from "@tangow/core";
import { sizes } from "@tangow/ui-tokens";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";
import { mobileTokens } from "../lib/appearance";
import type { CardEdits } from "../lib/draft-edit";
import { t, useI18n } from "../lib/i18n";
import { openSpawnBotEdit } from "../lib/spawn-bot-edit";
import { openChat } from "../lib/tab-navigation";
import { nativeTextStyle } from "../lib/typography";
import { AskActions, CapsuleButton } from "./AskActions";
import { ChannelCardPreview } from "./channel-card-preview";
import { DraftCard } from "./draft-card";
import { FramedBlock } from "./framed-block";
import type { MessageActionProps } from "./message-actions-sheet";
import { NativeSymbol } from "./native-symbol";
import { RoutineCardPreview } from "./routine-card-preview";

type AskAction = NonNullable<Extract<MessageBlock, { kind: "ask" }>["actions"]>[number];

function formatApprovalAnswer(
  answer: string | undefined,
  actions: AskAction[] | undefined,
  approval: boolean,
): string {
  if (!answer) return t("Answered");
  const selectedAction = actions?.find((action) => action.id === answer);
  const outcome = selectedAction?.outcome;
  if (approval && outcome === "created") return t("Created");
  if (approval && outcome === "cancelled") return t("Cancelled");
  if (approval && answer === "allow") return t("Allowed once");
  if (approval && answer === "always") return t("Always allowed");
  if (approval && answer === "deny") return t("Denied");
  return t("Answered: {answer}", {
    answer: selectedAskActionLabel(answer, actions),
  });
}

export function ApprovalCard({
  threadKey,
  block,
  cardId,
  cardBotId,
  routineLinks,
  canAnswer,
  viewerUserId,
  actionProps,
  onAnswer,
}: {
  /** The thread the card shows in: a draft's Edit message sheet belongs to it. */
  threadKey: string;
  block: Extract<MessageBlock, { kind: "ask" }>;
  cardId: string;
  cardBotId: string;
  /** False on a bot shared with you: its routine screens are its owner's. */
  routineLinks: boolean;
  canAnswer: boolean;
  viewerUserId?: string;
  actionProps: MessageActionProps;
  onAnswer: (answer: string, edits?: CardEdits) => Promise<void>;
}) {
  const tokens = mobileTokens();
  const { t } = useI18n();
  const router = useRouter();
  if (block.draft) {
    return (
      <DraftCard
        key={cardId}
        threadKey={threadKey}
        block={block}
        draft={block.draft}
        messageId={cardId}
        canAnswer={canAnswer}
        viewerUserId={viewerUserId}
        onAnswer={onAnswer}
        onReconnect={() => router.push("/integrations")}
      />
    );
  }
  const approval = isApprovalAskBlock(block);
  const routineCard = approval ? block.routine : undefined;
  const channelCard = approval ? block.channel : undefined;
  const proposalCard = Boolean(routineCard || channelCard);
  const header = approval && !proposalCard ? { who: t("Needs your call") } : undefined;
  const created = block.created;
  const proposalSettled = (): ReactNode => {
    if (!created) {
      switch (routineCardSettlement(block)) {
        case "failed":
          return t("Couldn't create");
        case "not_now":
          return t("Not now");
        case "creating":
          return t("Creating…");
        default:
          return t("Answered");
      }
    }
    const channel = created.kind === "channel";
    const line = (
      <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("meta") }}>
        {channel
          ? t("Channel created")
          : block.confirms === "updated"
            ? t("Routine updated")
            : t("Routine created")}{" "}
        · <Text style={{ color: tokens.foreground, fontWeight: "600" }}>{created.label}</Text>
      </Text>
    );
    // A channel opens from its own button; a shared bot's routine screen is its owner's, so the
    // routine is managed by asking the bot.
    if (channel || !routineLinks) return line;
    return (
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          router.push({
            pathname: "/bot-routine",
            params: { botId: cardBotId, routineId: created.id },
          })
        }
        style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}
      >
        {line}
        <NativeSymbol
          ios="chevron.right"
          android="chevron-forward"
          size={11}
          color={tokens.mutedForeground}
        />
      </Pressable>
    );
  };
  const answeredLine =
    block.status === "answered"
      ? proposalCard
        ? proposalSettled()
        : formatApprovalAnswer(block.answer, block.actions, approval)
      : !canAnswer
        ? t("No longer active")
        : undefined;
  return (
    <FramedBlock
      header={header ? { ...header, dot: answeredLine === undefined } : undefined}
      question={<Text {...actionProps}>{channelCard ? t("Create channel?") : block.text}</Text>}
      consequence={proposalCard ? undefined : block.detail}
      answered={answeredLine}
      answeredAction={
        answeredLine !== undefined && created?.kind === "channel" ? (
          <CapsuleButton
            kind="secondary"
            height={sizes.capsule}
            hitSlop={OPEN_CHANNEL_HIT_SLOP}
            label={t("Open channel")}
            // The primary bot's thread runs in the personal space; a channel the card put in
            // another space opens there.
            onPress={() =>
              openChat({
                pathname: "/group-thread",
                params: {
                  groupId: created.id,
                  name: created.label,
                  ...(created.spaceId ? { spaceId: created.spaceId } : {}),
                },
              })
            }
          />
        ) : undefined
      }
      actions={
        answeredLine === undefined && approval ? (
          <AskActions
            actions={block.actions ?? []}
            consequential={!proposalCard}
            accessibilityActions={actionProps.accessibilityActions}
            onAccessibilityAction={actionProps.onAccessibilityAction}
            onAnswer={(answer) => onAnswer(answer)}
            onEdit={
              block.spawnBot && canAnswer && canEditSpawnBotCard(block.spawnBot, viewerUserId)
                ? () =>
                    openSpawnBotEdit(router, {
                      messageId: cardId,
                      spawnBot: block.spawnBot!,
                      submit: (edits) => onAnswer("allow", edits),
                    })
                : undefined
            }
          />
        ) : undefined
      }
    >
      {routineCard && answeredLine === undefined ? (
        <RoutineCardPreview routine={routineCard} />
      ) : null}
      {channelCard && answeredLine === undefined ? (
        <ChannelCardPreview channel={channelCard} />
      ) : null}
    </FramedBlock>
  );
}

/** Extends the 36 pt "Open channel" capsule to the 44 pt touch target. */
const OPEN_CHANNEL_HIT_SLOP = { top: 4, bottom: 4 };
