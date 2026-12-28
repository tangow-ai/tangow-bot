import { requireOptionalNativeModule } from "expo";
import type { RefObject } from "react";
import { useEffect, useEffectEvent, useState } from "react";
import type { TextInput } from "react-native";
import { findNodeHandle } from "react-native";
import type { PastedImage } from "./pick-attachments";

type ImagePaste = { viewTag: number; images: PastedImage[] };

const native = requireOptionalNativeModule<{
  setEnabled(viewTag: number, enabled: boolean): Promise<void>;
  addListener(event: "onImagePaste", listener: (event: ImagePaste) => void): { remove(): void };
}>("TangowImagePaste");

export function useImagePaste(
  input: RefObject<TextInput | null>,
  enabled: boolean,
  onPaste: (images: PastedImage[]) => void,
) {
  const [tag, setTag] = useState<number | null>(null);
  const receive = useEffectEvent(onPaste);
  useEffect(() => {
    if (!native || !enabled || tag == null || findNodeHandle(input.current) !== tag) return;
    const subscription = native.addListener("onImagePaste", ({ viewTag, images }) => {
      if (viewTag === tag) receive(images);
    });
    void native.setEnabled(tag, true);
    return () => {
      subscription.remove();
      void native.setEnabled(tag, false);
    };
  }, [input, enabled, tag]);

  // Wait for Fabric to mount the native field before looking it up by tag.
  return () => setTag(findNodeHandle(input.current));
}
