// @vitest-environment jsdom
import { EntryId } from "@tangow/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

function identityTag(strings: TemplateStringsArray, ...values: unknown[]) {
  return String.raw({ raw: strings }, ...values);
}
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: identityTag }) }));
vi.mock("../../lib/artifact-open", async (original) => ({
  ...(await original<typeof import("../../lib/artifact-open")>()),
  fetchArtifactBytes: async () => new TextEncoder().encode("<p>Widget</p>"),
}));

import { ConversationCover } from "./conversation-cover";
import { ImageStack } from "./image-stack";
import { WidgetBlockView } from "./widget-block";

const target = { botId: "bot", spaceId: "space" };
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each<[string, ReactNode, string, string]>([
  [
    "image viewer",
    <ImageStack
      key="image"
      target={target}
      images={[
        {
          messageId: EntryId.parse("message"),
          artifactId: "image",
          mimeType: "image/png",
          name: "image.png",
          ts: "2026-01-01T00:00:00.000Z",
        },
      ]}
      side="bot"
      widthCap=""
      author="Bot"
      label={() => "Image"}
    />,
    '[data-slot="image-stack"]',
    '[aria-label="Close image preview"]',
  ],
  [
    "enlarged widget",
    <WidgetBlockView
      key="widget"
      block={{ kind: "widget", artifactId: "widget", title: "Widget" }}
      artifactTarget={target}
    />,
    '[aria-label="Open in full screen"]',
    '[aria-label="Close"]',
  ],
])("covers the conversation while the %s is open", async (_name, view, opener, closer) => {
  const cover = vi.fn();
  const click = (selector: string) =>
    act(async () => document.querySelector<HTMLElement>(selector)!.click());
  await act(async () => root.render(<ConversationCover value={cover}>{view}</ConversationCover>));
  expect(cover).not.toHaveBeenCalled();
  await click(opener);
  expect(cover).toHaveBeenLastCalledWith(true);
  await click(closer);
  expect(cover).toHaveBeenLastCalledWith(false);
});
