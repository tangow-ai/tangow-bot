import { wordmark } from "@tangow/avatars/brand/wordmark";
import { radii, sceneBrightness, sizes } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Image,
  type ImageSourcePropType,
  Keyboard,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextInputProps,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { ShimmerText } from "./shimmer-text";

/** Below this height the form closes up and the scene card gives up height, keeping 10:9. */
const SHORT_SCREEN = 760;
const SCENE_RATIO = 10 / 9;
const CARD_INSET = 16;
const PAD = 24;
const PAD_SHORT = 16;

export type OnboardingFrameProps = {
  scene: ImageSourcePropType;
  title: string;
  /** The step's fields, or its one line of text. */
  children?: ReactNode;
  action?: { label: string; onPress: () => void; busy: boolean };
  /** One line under the main button, such as an error. */
  status?: string | null;
  links: ReactNode;
  /** Under the actions, hidden while the keyboard is up. */
  footer?: ReactNode;
};

/**
 * Every step before an account exists: the wordmark, the clay scene card, the title
 * and fields, and the actions at the foot so the main button lands at the same place
 * on every step. The card takes the height the column leaves, up to its full width.
 */
export function OnboardingFrame({
  scene,
  title,
  children,
  action,
  status,
  links,
  footer,
}: OnboardingFrameProps) {
  const tokens = useMobileTokens();
  const appearance = useResolvedAppearance();
  const window = useWindowDimensions();
  const short = window.height < SHORT_SCREEN;
  const pad = short ? PAD_SHORT : PAD;
  const scroll = useRef<ScrollView>(null);
  const keyboard = useKeyboardShown();
  const Label = action?.busy ? ShimmerText : Text;
  const [viewport, setViewport] = useState(0);
  const [column, setColumn] = useState(0);

  useEffect(() => {
    if (status) AccessibilityInfo.announceForAccessibility(status);
  }, [status]);

  const logo = short
    ? { top: sizes.logoTopShort, height: sizes.logoShort, bottom: sizes.logoBottomShort }
    : { top: sizes.logoTop, height: sizes.logo, bottom: sizes.logoBottom };
  const fullHeight = (window.width - 2 * CARD_INSET) / SCENE_RATIO;
  const room = viewport - column - logo.top - logo.height - logo.bottom - pad;
  const cardHeight =
    viewport && column ? Math.max(Math.min(fullHeight, room), fullHeight / 2) : fullHeight;

  // The keyboard shrinks the scroll view: keep the card's size and bring the fields above the button.
  function onViewport(event: LayoutChangeEvent) {
    if (keyboard.current) scroll.current?.scrollToEnd({ animated: true });
    else {
      setViewport(event.nativeEvent.layout.height);
      scroll.current?.scrollTo({ y: 0, animated: false });
    }
  }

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
              contentContainerStyle={{ flexGrow: 1 }}
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
            >
              <Svg
                accessible
                accessibilityRole="image"
                accessibilityLabel="Tangow"
                viewBox={wordmark.viewBox}
                height={logo.height}
                width={logo.height * wordmarkRatio}
                style={{ marginTop: logo.top, marginBottom: logo.bottom, marginLeft: PAD }}
              >
                <Path fill={tokens.foreground} fillRule="evenodd" d={wordmark.path} />
              </Svg>
              <View
                style={{
                  alignSelf: "center",
                  width: cardHeight * SCENE_RATIO,
                  height: cardHeight,
                  borderRadius: radii.scene,
                  overflow: "hidden",
                  backgroundColor: tokens.plate,
                  filter: [{ brightness: sceneBrightness[appearance] }],
                }}
              >
                <Image
                  source={scene}
                  resizeMode="cover"
                  style={{ width: "100%", height: "100%" }}
                />
              </View>
              <View
                onLayout={(event) => setColumn(event.nativeEvent.layout.height)}
                style={{ paddingTop: pad, paddingHorizontal: PAD, gap: short ? 12 : 16 }}
              >
                <Text
                  accessibilityRole="header"
                  style={{
                    color: tokens.foreground,
                    ...nativeTextStyle("largeTitleCompact", { weight: 700 }),
                  }}
                >
                  {title}
                </Text>
                {children}
              </View>
            </ScrollView>
            <View style={{ paddingHorizontal: PAD, paddingTop: 8, paddingBottom: pad / 2 }}>
              {action ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  accessibilityState={{ busy: action.busy, disabled: action.busy }}
                  disabled={action.busy}
                  onPress={action.onPress}
                  style={{
                    height: sizes.primaryButton,
                    borderRadius: radii.pill,
                    backgroundColor: tokens.primary,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Label style={{ color: tokens.primaryForeground, fontSize: 17 }}>
                    {action.label}
                  </Label>
                </Pressable>
              ) : null}
              <Text
                accessibilityLiveRegion="polite"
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
              {keyboard.shown ? null : (
                <View style={{ minHeight: 2 * sizes.mobileStack }}>{links}</View>
              )}
            </View>
            {keyboard.shown ? null : footer}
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
  const current = useRef(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const set = (value: boolean) => () => {
      current.current = value;
      setShown(value);
    };
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", set(true));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", set(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return { current, shown };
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
