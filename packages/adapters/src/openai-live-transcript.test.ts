import { expect, it } from "vitest";
import { newWords } from "./openai-live-transcript.js";

it.each([
  ["Check my list", "check my  list", ""],
  ["Check my list", "Check my list?", ""],
  ["Check my list", "Check my list. And the weather", "And the weather"],
  ["Set it to", "Set it to -5", "-5"],
  ["Call Ann", "Call Anna", "Call Anna"],
  ["Check my list", "Check the list and the weather", "Check the list and the weather"],
  ["मेरी सूची देखो", "मेरी सूची देखो।", ""],
  ["看我的列表", "看我的列表。还有天气", "还有天气"],
])("after %j, %j brings %j", (delivered, next, words) => {
  expect(newWords(delivered, next)).toBe(words);
});
