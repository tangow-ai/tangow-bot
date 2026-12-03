import { wordmark } from "@tangow/avatars/brand/wordmark";
import { radii, sceneBrightness, sizes } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent, TextInputProps } from "react-native";
import {
  AccessibilityInfo,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { sceneCardSize } from "../lib/onboarding-card";
import { nativeTextStyle } from "../lib/typography";
import type { Scene } from "./plate-scene";
import { PlateScene } from "./plate-scene";
import { ShimmerText } from "./shimmer-text";

/** Below this height the form closes up and the scene card gives up height, keeping 10:9. */
const SHORT_SCREEN = 760;
const PAD = 24;
const PAD_SHORT = 16;

export type OnboardingFrameProps = {
  scene: Scene;
  title: string;
  /** The welcome statement, set as a poster. */
  poster?: boolean;
  /** The step's fields, or its one line of text. */
  children?: ReactNode;
  action?: {
    label: string;
    onPress: () => void;
    busy: boolean;
    /** Done for now, as "Sent" is, without the busy shimmer. */
    disabled?: boolean;
    outline?: boolean;
  };
  /** One line under the main button, such as an error. */
  status?: string | null;
  links?: ReactNode;
  /** A quiet control on the wordmark's line, at the other end. */
  corner?: ReactNode;
};

/**
 * Every step before an account exists: the wordmark, the clay scene card, the title
 * and fields, and the actions at the foot so the main button lands at the same place
 * on every step. The card takes the height the column leaves, up to its full width.
 */
export function OnboardingFrame({
  scene,
  title,
  poster = false,
  children,
  action,
  status,
  links,
  corner,
}: OnboardingFrameProps) {
  const tokens = useMobileTokens();
  const appearance = useResolvedAppearance();
  const window = useWindowDimensions();
  const short = window.height < SHORT_SCREEN;
  const pad = short ? PAD_SHORT : PAD;
  const scroll = useRef<ScrollView>(null);
  const keyboard = useKeyboardShown();
  const insets = useSafeAreaInsets();
  const Label = action?.busy ? ShimmerText : Text;
  const [viewport, setViewport] = useState(0);
  const [column, setColumn] = useState(0);

  useEffect(() => {
    if (status) AccessibilityInfo.announceForAccessibility(status);
  }, [status]);

  const logo = short
    ? { top: sizes.logoTopShort, height: sizes.logoShort, bottom: sizes.logoBottomShort }
    : { top: sizes.logoTop, height: sizes.logo, bottom: sizes.logoBottom };
  const above = logo.top + logo.height + logo.bottom;
  const gap = short ? 12 : 16;
  // The card keeps one size across the steps, as if each had three fields: the stop-motion plays
  // in a card that does not move, and a step with fewer fields leaves room above the button.
  const threeFields =
    pad +
    nativeTextStyle("largeTitleCompact").lineHeight +
    3 * ((short ? sizes.fieldShort : sizes.field) + gap);
  const card = sceneCardSize({
    width: window.width - 2 * PAD,
    viewport,
    column: Math.max(column, threeFields),
    above,
  });
  const cardBottom = above + card.height;
  const sceneWidth = Math.min(card.width, 2 * card.square);

  // The keyboard shrinks the scroll view: keep the card's size and scroll it off whole, so the
  // title opens the column and the fields sit above the button; never a sliver of the card.
  function onViewport(event: LayoutChangeEvent) {
    if (keyboard.up.current) scroll.current?.scrollTo({ y: cardBottom, animated: true });
    else {
      setViewport(event.nativeEvent.layout.height);
      scroll.current?.scrollTo({ y: 0, animated: false });
    }
  }

  // The main button and its status line: anchored at the foot, or under the fields while typing.
  const actions = (
    <>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          accessibilityState={{ busy: action.busy, disabled: action.busy || action.disabled }}
          disabled={action.busy || action.disabled}
          onPress={action.onPress}
          style={{
            height: sizes.primaryButton,
            borderRadius: radii.pill,
            borderWidth: 1,
            // The outline button is made of the fields' matter, so it holds on the page in both modes.
            borderColor: action.outline ? tokens.input : tokens.primary,
            backgroundColor: action.outline ? tokens.card : tokens.primary,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Label
            style={{
              color: action.outline ? tokens.foreground : tokens.primaryForeground,
              fontSize: 17,
            }}
          >
            {action.label}
          </Label>
        </Pressable>
      ) : null}
      <Text
        style={{
          color: tokens.destructive,
          textAlign: "center",
          minHeight: nativeTextStyle("rowName").lineHeight,
          marginVertical: 8,
          ...nativeTextStyle("rowName"),
        }}
      >
        {status ?? ""}
      </Text>
    </>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View style={{ flex: 1 }}>
            <ScrollView
              ref={scroll}
              onLayout={onViewport}
              // The column fits the screen until the keyboard comes up: nothing to drag at rest.
              alwaysBounceVertical={false}
              contentContainerStyle={{
                flexGrow: 1,
                paddingBottom: keyboard.shown ? cardBottom : 0,
              }}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 16,
                  marginTop: logo.top,
                  marginBottom: logo.bottom,
                  paddingHorizontal: PAD,
                }}
              >
                <Svg
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel="Tangow"
                  viewBox={wordmark.viewBox}
                  height={logo.height}
                  width={logo.height * wordmarkRatio}
                >
                  <Path fill={tokens.foreground} fillRule="evenodd" d={wordmark.path} />
                </Svg>
                {corner}
              </View>
              <View
                style={{
                  alignSelf: "center",
                  width: card.width,
                  height: card.height,
                  borderRadius: radii.scene,
                  overflow: "hidden",
                  backgroundColor: tokens.plate,
                  filter: [{ brightness: sceneBrightness[appearance] }],
                }}
              >
                <PlateScene
                  scene={scene}
                  style={{
                    position: "absolute",
                    top: card.imageTop,
                    left: (card.width - sceneWidth) / 2,
                    width: sceneWidth,
                    height: card.square,
                    resizeMode: "cover",
                  }}
                />
              </View>
              <View
                onLayout={(event) => setColumn(event.nativeEvent.layout.height)}
                style={{ paddingTop: pad, paddingHorizontal: PAD, gap }}
              >
                <Text
                  accessibilityRole="header"
                  style={{
                    color: tokens.foreground,
                    ...(poster
                      ? nativeTextStyle("poster", { weight: 800 })
                      : nativeTextStyle("largeTitleCompact", { weight: 700 })),
                  }}
                >
                  {title}
                </Text>
                {children}
              </View>
              {keyboard.shown ? (
                <View style={{ paddingHorizontal: PAD, paddingTop: pad }}>{actions}</View>
              ) : null}
            </ScrollView>
            {keyboard.shown ? null : (
              <View
                style={{
                  paddingHorizontal: PAD,
                  paddingTop: pad,
                  // Without a home indicator the links would touch the screen's foot.
                  paddingBottom: insets.bottom ? pad / 2 : pad,
                }}
              >
                {actions}
                <View style={{ minHeight: 2 * sizes.mobileStack }}>{links}</View>
              </View>
            )}
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const [, , viewWidth, viewHeight] = wordmark.viewBox.split(" ").map(Number);
const wordmarkRatio = (viewWidth ?? 1) / (viewHeight ?? 1);

/** The keyboard's state, as soon as it starts moving: a ref for layout callbacks, a flag for rendering. */
function useKeyboardShown() {
  const up = useRef(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const set = (value: boolean) => () => {
      up.current = value;
      setShown(value);
    };
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", set(true));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", set(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return { up, shown };
}

/** A native field with a placeholder; the caller passes its content type and autofill. */
export function OnboardingField({
  invalid = false,
  ...props
}: TextInputProps & { invalid?: boolean }) {
  const tokens = useMobileTokens();
  const short = useWindowDimensions().height < SHORT_SCREEN;
  return (
    <TextInput
      placeholderTextColor={tokens.mutedForeground}
      {...props}
      style={{
        height: short ? sizes.fieldShort : sizes.field,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: invalid ? tokens.foreground : "transparent",
        backgroundColor: tokens.card,
        paddingHorizontal: 14,
        color: tokens.foreground,
        fontSize: 17,
      }}
    />
  );
}

/** A link under the main button, after an optional prompt in muted text. */
export function OnboardingLink({
  prompt,
  label,
  onPress,
}: {
  prompt?: string;
  label: string;
  onPress: () => void;
}) {
  const tokens = useMobileTokens();
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        alignItems: "center",
        minHeight: sizes.mobileStack,
      }}
    >
      {prompt ? (
        <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("rowName") }}>
          {prompt}{" "}
        </Text>
      ) : null}
      <Pressable accessibilityRole="link" hitSlop={8} onPress={onPress}>
        <Text
          style={{
            color: tokens.foreground,
            textDecorationLine: "underline",
            ...nativeTextStyle("link"),
          }}
        >
          {label}
        </Text>
      </Pressable>
    </View>
  );
}
