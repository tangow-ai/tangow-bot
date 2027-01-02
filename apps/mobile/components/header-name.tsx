import MaskedView from "@react-native-masked-view/masked-view";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useMobileTokens } from "../lib/native";
import { HEADER_NAME, NAME_FADE, NAME_FONT_SCALE, TITLE } from "../lib/voice-pill-shape";

/** A conversation's name in its header, cut as the voice's pill cuts it: a short fade, no ellipsis. */
export function HeaderName({ children }: { children: string }) {
  const tokens = useMobileTokens();
  const [room, setRoom] = useState(0);
  const [name, setName] = useState(0);
  const cut = name > room + 1;
  return (
    <MaskedView
      style={styles.room}
      onLayout={(event) => setRoom(event.nativeEvent.layout.width)}
      maskElement={
        <View style={styles.mask}>
          <View style={styles.solid} />
          <View style={cut ? styles.fade : styles.end} />
        </View>
      }
    >
      <Text
        numberOfLines={1}
        ellipsizeMode="clip"
        maxFontSizeMultiplier={NAME_FONT_SCALE}
        style={[HEADER_NAME, { color: tokens.foreground }]}
      >
        {children}
      </Text>
      {/* Measured apart: a line that is cut reports the width it was given, not its own. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.measure}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={NAME_FONT_SCALE}
          onLayout={(event) => setName(event.nativeEvent.layout.width)}
          style={HEADER_NAME}
        >
          {children}
        </Text>
      </View>
    </MaskedView>
  );
}

const styles = StyleSheet.create({
  room: { flexShrink: 1 },
  /** Wider than the title ever gets. */
  measure: { position: "absolute", width: TITLE + NAME_FADE, flexDirection: "row", opacity: 0 },
  mask: { flex: 1, flexDirection: "row" },
  solid: { flex: 1, backgroundColor: "#000" },
  end: { width: NAME_FADE, backgroundColor: "#000" },
  fade: {
    width: NAME_FADE,
    experimental_backgroundImage: "linear-gradient(to right, #000, transparent)",
  },
});
