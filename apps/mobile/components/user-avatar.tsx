import { useState } from "react";
import type { ViewStyle } from "react-native";
import { Image, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../lib/appearance";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { NativeSymbol } from "./native-symbol";

/**
 * The person, in the colour of their own bubbles. Mirrors
 * `packages/ui-web/src/user-avatar.tsx`.
 */
export function UserAvatar({
  initials,
  image,
  size,
  fontSize = Math.max(8, Math.round(size * 0.4)),
  quiet = false,
  style,
}: {
  /** `null` until the person is known: a silhouette holds the place. */
  initials: string | null;
  /** Profile photo shown instead of the initials, initials on failure. */
  image?: string | null;
  size: number;
  fontSize?: number;
  /** The account's own disc in a header: as light as the controls around it, like the web rail's. */
  quiet?: boolean;
  style?: ViewStyle;
}) {
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createUserAvatarStyles);
  // Tracking the failed source (not a boolean) retries on the next photo.
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const photo = image && image !== failedImage ? image : null;
  return (
    <View
      style={[
        styles.disc,
        quiet && styles.quietDisc,
        { width: size, height: size, borderRadius: size / 2 },
        style,
      ]}
    >
      {photo ? (
        <Image
          source={{ uri: photo }}
          style={{ width: size, height: size }}
          resizeMode="cover"
          onError={() => setFailedImage(photo)}
        />
      ) : initials === null ? (
        <NativeSymbol
          ios="person.fill"
          android="person"
          size={Math.round(size * 0.42)}
          color={quiet ? tokens.secondaryForeground : tokens.chatUserForeground}
        />
      ) : (
        <Text style={[styles.initials, quiet && styles.quietInitials, { fontSize }]}>
          {initials}
        </Text>
      )}
    </View>
  );
}

function createUserAvatarStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    disc: {
      backgroundColor: tokens.chatUser,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    initials: {
      color: tokens.chatUserForeground,
      fontWeight: "600",
    },
    quietDisc: {
      backgroundColor: tokens.secondary,
    },
    quietInitials: {
      color: tokens.secondaryForeground,
    },
  });
}
