import { expect, it } from "vitest";
import { newWords } from "./openai-live-transcript.js";

it.each([
  ["Check my list", "check my  list", ""],
  ["Check my list", "Check my list?", ""],
  ["Check my list", "Check my list. And the weather", "And the weather"],
  ["Set it to", "Set it to -5", "-5"],
  ["Call Ann", "Call Anna", "Call Anna"],
  ["Check my list", "Check the list and the weather", "Check the list and the weather"],
])("after %j, %j brings %j", (delivered, next, words) => {
  expect(newWords(delivered, next)).toBe(words);
});
