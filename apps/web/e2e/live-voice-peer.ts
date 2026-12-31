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
    const speakers: HTMLAudioElement[] = [];
    const recorded = new Proxy(Audio, {
      construct(target, args: [string?]) {
        const speaker = new target(...args);
        speakers.push(speaker);
        return speaker;
      },
    });
    Object.assign(window, { liveVoiceSpeakers: speakers, Audio: recorded });
    const accept = RTCPeerConnection.prototype.setRemoteDescription;
    RTCPeerConnection.prototype.setRemoteDescription = async function (description) {
      if (description.sdp !== "scripted-answer") return accept.call(this, description);
      const bot = new RTCPeerConnection();
      Object.assign(window, { liveVoice: { app: this, bot } });
      await accept.call(bot, this.localDescription!);
      bot.addTrack(this.getSenders()[0]!.track!.clone());
      await bot.setLocalDescription();
      while (bot.iceGatheringState !== "complete") {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return accept.call(this, bot.localDescription!);
    };
  });
}

type Peers = {
  liveVoice?: { app: RTCPeerConnection; bot: RTCPeerConnection };
  liveVoiceSpeakers: HTMLAudioElement[];
};

/** Whether the app plays what the bot sends. */
export function botIsHeard(page: Page) {
  return page.evaluate(() => {
    const { liveVoice, liveVoiceSpeakers } = window as unknown as Peers;
    const sound = liveVoice?.app.getReceivers()[0]?.track;
    return liveVoiceSpeakers.some(
      ({ srcObject, paused, currentTime }) =>
        srcObject instanceof MediaStream &&
        srcObject.getAudioTracks().some((track) => track === sound) &&
        !paused &&
        currentTime > 0,
    );
  });
}

/** What the bot's side of the connection says of it. */
export function botConnection(page: Page) {
  return page.evaluate(() => (window as unknown as Peers).liveVoice?.bot.connectionState);
}
