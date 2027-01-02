import { expect, it } from "vitest";
import { microphoneSettingsUrl } from "./microphone-settings.js";

const mainPage = { mainFrame: { frame: "main" } };
const otherPage = { mainFrame: { frame: "other" } };

it("gives the main window's page the Privacy > Microphone pane", () => {
  const event = { sender: mainPage, senderFrame: mainPage.mainFrame };
  expect(microphoneSettingsUrl(event, mainPage)).toBe(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
});

it.each([
  ["another window", { sender: otherPage, senderFrame: otherPage.mainFrame }, mainPage],
  ["a subframe", { sender: mainPage, senderFrame: { frame: "embedded" } }, mainPage],
  ["a frame that is gone", { sender: mainPage, senderFrame: null }, mainPage],
  ["a page left without a window", { sender: mainPage, senderFrame: mainPage.mainFrame }, null],
])("refuses %s", (_from, event, page) => {
  expect(() => microphoneSettingsUrl(event, page)).toThrow("Invalid microphone settings request.");
});
