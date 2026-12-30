import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Modal, SafeAreaView } from "react-native";
import type { MobileArtifactTarget } from "../lib/artifact-open";
import { readMobileArtifactText } from "../lib/artifact-open";
import { useMobileTokens } from "../lib/native";
import { ViewerHeader } from "./viewer-header";

type WidgetHtml = { status: "loading" } | { status: "ready"; html: string } | { status: "error" };

/** A widget's document, read through the thread (and space) it was stored in. */
export function useWidgetHtml(
  artifactTarget: MobileArtifactTarget,
  artifactId: string,
): WidgetHtml {
  const [state, setState] = useState<WidgetHtml>({ status: "loading" });
  const botId = "botId" in artifactTarget ? artifactTarget.botId : undefined;
  const groupId = "groupId" in artifactTarget ? artifactTarget.groupId : undefined;
  const spaceId = artifactTarget.spaceId;
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const target: MobileArtifactTarget =
      botId !== undefined ? { botId, spaceId } : { groupId: groupId!, spaceId };
    void readMobileArtifactText(target, artifactId, "text/html").then(
      (html) => {
        if (!cancelled) setState({ status: "ready", html });
      },
      () => {
        if (!cancelled) setState({ status: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [botId, groupId, spaceId, artifactId]);
  return state;
}

export function WidgetViewer({
  children,
  ...header
}: ComponentProps<typeof ViewerHeader> & { children: ReactNode }) {
  const tokens = useMobileTokens();
  return (
    <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={header.onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
        <ViewerHeader {...header} />
        {children}
      </SafeAreaView>
    </Modal>
  );
}
