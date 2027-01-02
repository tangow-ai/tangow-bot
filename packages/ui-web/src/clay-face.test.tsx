// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ClayFace } from "./clay-face.js";
import { faceFor } from "./clay-face-data.js";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("blinks in a window opened long after the page", async () => {
  const frame = document.body.appendChild(document.createElement("iframe"));
  const view = frame.contentWindow as Window & typeof globalThis;
  let draw: FrameRequestCallback = () => {};
  Object.assign(view, {
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (next: FrameRequestCallback) => {
      draw = next;
      return 1;
    },
    cancelAnimationFrame: () => {},
  });
  vi.spyOn(performance, "now").mockReturnValue(3_600_000);
  vi.spyOn(view.performance, "now").mockReturnValue(0);
  const root = createRoot(view.document.body.appendChild(view.document.createElement("div")));
  await act(async () =>
    root.render(
      <ClayFace
        face={faceFor("scout")}
        body=""
        crop={{ x: 0, y: 0, side: 1024 }}
        state={{ expression: faceFor("scout").defaut, gaze: "user", motion: "still" }}
      />,
    ),
  );
  const face = view.document.querySelector(".tangow-clay-face")!;
  for (let t = 16; t < 700; t += 16) draw(t);
  const open = face.innerHTML;
  const drawn = new Set<string>();
  for (let t = 700; t < 4_000; t += 16) {
    draw(t);
    drawn.add(face.innerHTML);
  }
  expect([...drawn].some((now) => now !== open)).toBe(true);
  await act(async () => root.unmount());
});
