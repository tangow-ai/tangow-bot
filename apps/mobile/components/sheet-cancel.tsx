import type { Stack } from "expo-router";
import { useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { Pressable, Text } from "react-native";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";

type ScreenOptions = Extract<ComponentProps<typeof Stack.Screen>["options"], object>;

/** Header options giving a creation sheet its way out: a native cross on iOS, a plain Cancel elsewhere. */
export function useSheetCancel() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();

  function onPress() {
    if (router.canDismiss()) router.dismiss();
    else if (router.canGoBack()) router.back();
    // Opened from a link: there is no screen underneath.
    else router.replace("/");
  }

  return {
    headerBackVisible: false,
    headerLeft: () => (
      <Pressable
        onPress={onPress}
        hitSlop={8}
        style={{ paddingEnd: 20, paddingVertical: 8 }}
        accessibilityRole="button"
        accessibilityLabel={t("Cancel")}
      >
        <Text style={{ color: tokens.foreground, fontSize: 17 }}>{t("Cancel")}</Text>
      </Pressable>
    ),
    unstable_headerLeftItems: () => [
      {
        type: "button",
        label: t("Cancel"),
        icon: { type: "sfSymbol", name: "xmark" },
        variant: "plain",
        onPress,
      },
    ],
  } satisfies ScreenOptions;
}
