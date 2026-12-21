import { BOT_NAME_MAX_LENGTH, characterById, ONBOARDING_BOTS } from "@tangow/contracts";
import { motion, radii, sizes } from "@tangow/ui-tokens";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import type { ImageStyle, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import {
  AccessibilityInfo,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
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
/** The cut-outs slide in discrete steps, a hand pushing the figurine between two shots. */
const SLIDE_STEPS = 6;
/** A horizontal drag on the scene changes the bot past this distance. */
const SWIPE = 40;
const BOTS = ONBOARDING_BOTS.length;

type Side = 1 | -1;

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
  /** The bot chosen, and the side it comes in from on the plate. */
  const [choice, setChoice] = useState<{ index: number; from: Side }>({ index: 0, from: 1 });
  const chosen = choice.index;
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

  function choose(index: number, from: Side = index > chosen ? 1 : -1) {
    if (index !== chosen) setChoice({ index, from });
  }

  /** The bot a step away, the strip wrapping round. */
  function go(side: Side) {
    selectionHaptic();
    choose((chosen + side + BOTS) % BOTS, side);
  }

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
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            numberOfLines={TITLE_LINES - 1}
            style={titleStyle}
          >
            {t(bot.line)}
          </Text>
        </>
      )}
    </View>
  );

  return (
    <OnboardingFrame
      scene={(style) => (
        <FirstBotScene
          style={style}
          chosen={chosen}
          from={choice.from}
          onSwipe={phase === "choosing" ? go : undefined}
        />
      )}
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
          <BotStrip chosen={chosen} onChoose={choose} />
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

/**
 * Dan's last frame while the first bot is chosen; any other bot stands on the empty plate. A new
 * choice slides the outgoing cut-out away and the incoming one in, six steps over `motion.slide`;
 * a choice mid-slide starts from the bot that was on its way in.
 */
function FirstBotScene({
  style,
  chosen,
  from,
  onSwipe,
}: {
  style: ImageStyle;
  chosen: number;
  from: Side;
  onSwipe?: (side: Side) => void;
}) {
  const reduced = useReducedMotion();
  const [tracked, setTracked] = useState(chosen);
  const [slide, setSlide] = useState<{ out: number; from: Side } | null>(null);
  const [step, setStep] = useState(0);
  /** The cut-outs decoded so far: a slide starts only once both of its layers are. */
  const [loaded, setLoaded] = useState<readonly number[]>([]);
  if (tracked !== chosen) {
    setTracked(chosen);
    setSlide(reduced ? null : { out: tracked, from });
    setStep(0);
  }
  const ready = (index: number) => loaded.includes(index);
  const started = slide !== null && ready(slide.out) && ready(chosen);
  useEffect(() => {
    if (!slide || !started) return;
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      if (n < SLIDE_STEPS) setStep(n);
      else setSlide(null);
    }, motion.slide / SLIDE_STEPS);
    return () => clearInterval(id);
  }, [slide, started]);

  const swipe = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-12, 12])
    .failOffsetY([-12, 12])
    .onEnd((event) => {
      if (Math.abs(event.translationX) > SWIPE) onSwipe?.(event.translationX < 0 ? 1 : -1);
    });

  const pictureStyle = { ...style, top: pickerImageTop(Number(style.top ?? 0)) };
  const layer = (index: number, offset: number) => {
    const done = () => setLoaded((all) => (all.includes(index) ? all : [...all, index]));
    return (
      <Image
        key={ONBOARDING_BOTS[index]?.id}
        source={family[ONBOARDING_BOTS[index]?.id ?? ONBOARDING_BOTS[0].id].layer}
        style={[pictureStyle, { transform: [{ translateX: offset * Number(style.width) }] }]}
        onLoad={done}
        onError={done}
        accessible={false}
      />
    );
  };
  // The overlay shows what stands on the plate once its picture is decoded; until then, or while
  // Dan rests, the PlateScene under it stays on screen, mounted for good so it is never re-decoded.
  const shownBot = slide ? slide.out : chosen;
  const overlay = shownBot !== 0 || slide ? ready(shownBot) : false;
  return (
    <GestureDetector gesture={swipe}>
      <View style={StyleSheet.absoluteFill}>
        <PlateScene scene="picker" style={pictureStyle} />
        <View style={[StyleSheet.absoluteFill, { opacity: overlay ? 1 : 0 }]}>
          <Image source={emptyPlate} style={pictureStyle} accessible={false} />
          {/* One keyed list, so the incoming cut-out is the same image once the slide ends. */}
          {slide
            ? [
                layer(slide.out, started ? (-slide.from * step) / SLIDE_STEPS : 0),
                layer(chosen, (slide.from * (SLIDE_STEPS - (started ? step : 0))) / SLIDE_STEPS),
              ]
            : [layer(chosen, 0)]}
        </View>
      </View>
    </GestureDetector>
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

  useEffect(() => {
    const lastShown = first.current + count - 1;
    if (chosen >= first.current && chosen <= lastShown) return;
    first.current = chosen < first.current ? chosen : chosen - count + 1;
    scroll.current?.scrollTo({ x: first.current * STEP, animated: true });
  }, [chosen, count]);

  function choose(index: number) {
    if (index === chosen) return;
    selectionHaptic();
    onChoose(index);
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
