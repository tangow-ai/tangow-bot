import { expect, it } from "vitest";
import { buildSendPrompt } from "./artifacts.js";

it("warns before a microphone transcript and leaves typed prompts alone", () => {
  expect(buildSendPrompt({ text: "Delete it", voice: true }, [])).toMatch(
    /microphone.*misheard.*someone else.*confirm.*hard to undo\.\n\nDelete it$/i,
  );
  expect(buildSendPrompt({ text: "Delete it" }, [])).toBe("Delete it");
});
