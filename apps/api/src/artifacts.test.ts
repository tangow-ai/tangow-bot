import { expect, it } from "vitest";
import { buildSendPrompt } from "./artifacts.js";

it("warns before a microphone transcript and leaves typed prompts alone", () => {
  expect(buildSendPrompt({ text: "Delete it", voice: true }, [])).toMatch(
    /microphone.*misheard.*someone else.*hard to undo.*once to confirm.*clear yes settles it\.\n\nDelete it$/i,
  );
  expect(buildSendPrompt({ text: "Delete it" }, [])).toBe("Delete it");
});
