import type { Page } from "@playwright/test";

/**
 * Chromium's test microphone, and a connection that stays on loopback: over the machine's own
 * network addresses, two peers in one page often fail to reach each other. The context also needs
 * the `microphone` permission.
 */
export const TEST_MICROPHONE = [
  "--allow-loopback-in-peer-connection",
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
];

/**
 * The scripted provider answers with a placeholder no browser accepts. This puts a second peer in
 * the page that answers the app's real offer in its place, so the connection and its sound are real.
 */
export async function answerScriptedVoice(page: Page) {
  await page.addInitScript(() => {
    const accept = RTCPeerConnection.prototype.setRemoteDescription;
    RTCPeerConnection.prototype.setRemoteDescription = async function (description) {
      if (description.sdp !== "scripted-answer") return accept.call(this, description);
      const bot = new RTCPeerConnection();
      Object.assign(window, { liveVoiceBot: bot });
      await accept.call(bot, this.localDescription!);
      await bot.setLocalDescription();
      while (bot.iceGatheringState !== "complete") {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return accept.call(this, bot.localDescription!);
    };
  });
}

/** What the bot's side of the connection says of it. */
export function botConnection(page: Page) {
  return page.evaluate(
    () => (window as unknown as { liveVoiceBot?: RTCPeerConnection }).liveVoiceBot?.connectionState,
  );
}
