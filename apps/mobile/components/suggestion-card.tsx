import { suggestionCard as card } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useMobileTokens } from "../lib/native";

export function SuggestionCard({ children }: { children: ReactNode }) {
  const tokens = useMobileTokens();
  return (
    <View style={{ width: card.width, padding: card.padding + card.borderWidth, gap: card.gap }}>
      <View
        pointerEvents="none"
        style={{
          ...StyleSheet.absoluteFill,
          borderStyle: card.borderStyle,
          borderRadius: card.radius,
          borderColor: tokens.foreground,
          borderWidth: card.borderWidth,
          opacity: card.borderOpacity,
        }}
      />
      {children}
    </View>
  );
}
