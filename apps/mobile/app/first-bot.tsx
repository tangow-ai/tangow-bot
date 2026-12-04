import type { AvatarCharacterId } from "@tangow/contracts";
import { BOT_NAME_MAX_LENGTH, characterById, ONBOARDING_BOTS } from "@tangow/contracts";
import { motion, radii, sizes } from "@tangow/ui-tokens";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import type { ImageStyle, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { AccessibilityInfo, Image, Pressable, ScrollView, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { OnboardingField, OnboardingFrame } from "../components/onboarding-frame";
import { PlateScene } from "../components/plate-scene";
import { selectionHaptic } from "../lib/haptics";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { pickerImageTop } from "../lib/onboarding-card";
import { emptyPlate, family } from "../lib/onboarding-family";
import { dressPrimaryBot, finishOnboarding, firstBotName } from "../lib/primary-onboarding";
import { nativeTextStyle } from "../lib/typography";

type Phase = "choosing" | "dressing" | "failed";

const STEP = sizes.onboardingBot + sizes.onboardingBotGap;
/** The ring of the chosen bot reaches past its avatar: the strip keeps room for it. */
const RING = 3 * sizes.selectedRing;
/** The title's lines, whatever the bot or the name, so nothing under it moves. */
const TITLE_LINES = 3;

/**
 * Who the primary bot is, chosen at first arrival, and the screen that follows it. The scene is
 * the plate's last frame while the first bot is chosen, then the empty plate with the chosen
 * bot's cut-out on top.
 */
export default function FirstBot() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  const { botId = "" } = useLocalSearchParams<{ botId: string }>();
  const [chosen, setChosen] = useState(0);
  /** What the person typed, `null` until they touch the field: the field then follows the bot. */
  const [typed, setTyped] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("choosing");

  const bot = ONBOARDING_BOTS[chosen] ?? ONBOARDING_BOTS[0];
  const character = characterById(bot.id);
  const name = firstBotName(typed, bot.id);
  const dressing = phase === "dressing";
  const titleStyle = {
    color: tokens.foreground,
    ...(dressing && fitsPoster(name)
      ? nativeTextStyle("poster", { weight: 800 })
      : nativeTextStyle("largeTitleCompact", { weight: 700 })),
  };
  const stretching = t("{name} is stretching", { name });

  useEffect(() => {
    if (dressing) AccessibilityInfo.announceForAccessibility(stretching);
  }, [dressing, stretching]);

  async function submit() {
    if (dressing) return;
    setPhase("dressing");
    try {
      await dressPrimaryBot(botId, name, bot.id);
      await finishOnboarding(botId, router, name);
    } catch {
      setPhase("failed");
    }
  }

  const [before = "", after = ""] = t("{name} is stretching").split("{name}");
  const title = (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={dressing ? stretching : undefined}
      style={{ height: TITLE_LINES * (titleStyle.lineHeight ?? 0), overflow: "hidden" }}
    >
      {dressing ? (
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          numberOfLines={TITLE_LINES}
          style={titleStyle}
        >
          {before}
          {name}
          {after}
          <Dots />
        </Text>
      ) : (
        <>
          <Text numberOfLines={1} style={titleStyle}>
            {t("Meet {name}.", { name })}
          </Text>
          <Text style={titleStyle}>{bot.line}</Text>
        </>
      )}
    </View>
  );

  return (
    <OnboardingFrame
      scene={(style) => <FirstBotScene style={style} chosen={chosen} />}
      title={title}
      poster={dressing}
      status={phase === "failed" ? t("Couldn't set up {name}.", { name }) : null}
      action={
        dressing
          ? undefined
          : {
              label: phase === "failed" ? t("Try again") : t("Continue"),
              onPress: () => void submit(),
              busy: false,
            }
      }
    >
      {phase === "choosing" ? (
        <>
          <BotStrip chosen={chosen} onChoose={setChosen} />
          <OnboardingField
            accessibilityLabel={t("Bot name")}
            autoComplete="off"
            autoCorrect={false}
            clearButtonMode="while-editing"
            maxLength={BOT_NAME_MAX_LENGTH}
            returnKeyType="go"
            value={typed ?? character.name}
            onChangeText={setTyped}
            onSubmitEditing={() => void submit()}
          />
        </>
      ) : null}
    </OnboardingFrame>
  );
}

/**
 * The poster type breaks a word longer than about nine letters on a small iPhone, so a long name
 * says it stretches in the title type instead.
 */
const fitsPoster = (name: string) =>
  name.length <= 20 && name.split(/\s+/).every((word) => word.length <= 9);

/** Dan's last frame while the first bot is chosen; any other bot stands on the empty plate. */
function FirstBotScene({ style, chosen }: { style: ImageStyle; chosen: number }) {
  const pictureStyle = { ...style, top: pickerImageTop(Number(style.top ?? 0)) };
  const id: AvatarCharacterId = ONBOARDING_BOTS[chosen]?.id ?? ONBOARDING_BOTS[0].id;
  return (
    <>
      <Image
        source={emptyPlate}
        style={[pictureStyle, { opacity: chosen === 0 ? 0 : 1 }]}
        accessible={false}
      />
      {chosen === 0 ? (
        <PlateScene scene="picker" style={pictureStyle} />
      ) : (
        <Image key={id} source={family[id].layer} style={pictureStyle} accessible={false} />
      )}
    </>
  );
}

/** The bots in a row, as many whole ones as fit; the rest scroll in, a bot at a time. */
function BotStrip({ chosen, onChoose }: { chosen: number; onChoose: (index: number) => void }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [width, setWidth] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const first = useRef(0);
  const count = Math.max(
    1,
    Math.min(ONBOARDING_BOTS.length, Math.floor((width + sizes.onboardingBotGap) / STEP)),
  );

  // A drag that settles on a snap point may have no momentum, so both ends record the first chip.
  function settle(event: NativeSyntheticEvent<NativeScrollEvent>) {
    first.current = Math.round(event.nativeEvent.contentOffset.x / STEP);
  }

  function choose(index: number) {
    if (index === chosen) return;
    selectionHaptic();
    onChoose(index);
    const lastShown = first.current + count - 1;
    if (index >= first.current && index <= lastShown) return;
    first.current = index < first.current ? index : index - count + 1;
    scroll.current?.scrollTo({ x: first.current * STEP, animated: true });
  }

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <ScrollView
        ref={scroll}
        horizontal
        accessibilityRole="radiogroup"
        accessibilityLabel={t("Bot")}
        showsHorizontalScrollIndicator={false}
        snapToInterval={STEP}
        decelerationRate="fast"
        onScrollEndDrag={settle}
        onMomentumScrollEnd={settle}
        style={{
          width: count * STEP - sizes.onboardingBotGap + 2 * RING,
          marginLeft: -RING,
          marginVertical: -RING,
        }}
        contentContainerStyle={{ padding: RING, gap: sizes.onboardingBotGap }}
      >
        {ONBOARDING_BOTS.map(({ id }, index) => {
          const selected = index === chosen;
          return (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityLabel={characterById(id).name}
              accessibilityState={{ selected }}
              onPress={() => choose(index)}
              style={{
                borderRadius: radii.pill,
                boxShadow: selected
                  ? `0 0 0 ${sizes.selectedRing}px ${tokens.background}, 0 0 0 ${2 * sizes.selectedRing}px ${tokens.foreground}`
                  : undefined,
              }}
            >
              <Image
                source={family[id].mini}
                accessible={false}
                style={{
                  width: sizes.onboardingBot,
                  height: sizes.onboardingBot,
                  borderRadius: radii.pill,
                  backgroundColor: tokens.muted,
                }}
              />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Three dots that come in one by one over a cycle; all three at rest under reduced motion. */
function Dots() {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(3);
  useEffect(() => {
    if (reduced) return;
    setShown(0);
    const id = setInterval(() => setShown((n) => (n + 1) % 4), motion.dots / 4);
    return () => clearInterval(id);
  }, [reduced]);
  return (
    <>
      {[0, 1, 2].map((dot) => (
        <Text key={dot} style={shown > dot ? undefined : { color: "transparent" }}>
          .
        </Text>
      ))}
    </>
  );
}
