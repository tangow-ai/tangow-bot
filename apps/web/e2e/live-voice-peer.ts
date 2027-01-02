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

    const voices = new WeakSet<AnalyserNode>();
    const connect = AudioNode.prototype.connect as (to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, ...to: [AudioNode]) {
      const [analyser] = to;
      const voice = this instanceof MediaStreamAudioSourceNode && this.mediaStream;
      const app = (window as unknown as Peers).liveVoice?.app;
      const received = app?.getReceivers()[0]?.track;
      if (voice && analyser instanceof AnalyserNode && voice.getTracks()[0] === received)
        voices.add(analyser);
      return connect.apply(this, to);
    } as typeof AudioNode.prototype.connect;
    const measure = AnalyserNode.prototype.getByteFrequencyData;
    AnalyserNode.prototype.getByteFrequencyData = function (bins) {
      const { liveVoice, liveVoiceHeard } = window as unknown as Peers;
      const microphoneOpen = liveVoice?.app.getSenders()[0]?.track?.enabled;
      if (liveVoiceHeard && microphoneOpen && !voices.has(this)) bins.set(liveVoiceHeard);
      else measure.call(this, bins);
    };

    /** A silent line until `botSpeaks` opens it: one tone in each band the bars draw. */
    const mouth = () => {
      const context = new AudioContext();
      const volume = context.createGain();
      volume.gain.value = 0;
      for (const [hertz, strength] of [
        [750, 0.16],
        [1500, 0.1],
        [2250, 0.06],
        [3000, 0.03],
        [3750, 0.02],
      ] as const) {
        const tone = context.createOscillator();
        const share = context.createGain();
        tone.frequency.value = hertz;
        share.gain.value = strength;
        tone.connect(share).connect(volume);
        tone.start();
      }
      const line = context.createMediaStreamDestination();
      volume.connect(line);
      return { volume, track: line.stream.getAudioTracks()[0]! };
    };
    const accept = RTCPeerConnection.prototype.setRemoteDescription;
    RTCPeerConnection.prototype.setRemoteDescription = async function (description) {
      if (description.sdp !== "scripted-answer") return accept.call(this, description);
      const bot = new RTCPeerConnection();
      const toApp: string[] = [];
      const { volume, track } = mouth();
      Object.assign(window, { liveVoice: { app: this, bot, toApp, volume } });
      bot.addEventListener("datachannel", ({ channel }) => {
        channel.addEventListener("message", ({ data }) => toApp.push(data));
      });
      await accept.call(bot, this.localDescription!);
      bot.addTrack(track);
      await bot.setLocalDescription();
      while (bot.iceGatheringState !== "complete") {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return accept.call(this, bot.localDescription!);
    };
  });
}

/** Lets `endLiveVoice` end the voice as the server does, without waiting minutes for its timers. */
export async function holdVoiceStream(page: Page) {
  await page.addInitScript(() => {
    const request = window.fetch;
    window.fetch = async (...args) => {
      const response = await request(...args);
      if (!response.url.endsWith("/rpc/voice/live") || !response.body) return response;
      const held = new TransformStream<Uint8Array, Uint8Array>({
        start: (stream) => {
          Object.assign(window, { liveVoiceStream: stream });
        },
      });
      void response.body.pipeTo(held.writable).catch(() => undefined);
      return new Response(held.readable, response);
    };
  });
}

export function endLiveVoice(page: Page, reason: "idle" | "limit") {
  return page.evaluate(
    (event) => {
      const { liveVoiceStream } = window as unknown as {
        liveVoiceStream: TransformStreamDefaultController<Uint8Array>;
      };
      liveVoiceStream.enqueue(
        new TextEncoder().encode(`event: message\ndata: ${JSON.stringify({ json: event })}\n\n`),
      );
    },
    { type: "ended", reason },
  );
}

type Peers = {
  liveVoice?: {
    app: RTCPeerConnection;
    bot: RTCPeerConnection;
    toApp: string[];
    volume: GainNode;
  };
  liveVoiceSpeakers: HTMLAudioElement[];
  liveVoiceHeard?: number[];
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

/** Whether the app plays nothing of what the bot sends. */
export function botIsMuted(page: Page) {
  return page.evaluate(() => {
    const playing = (window as unknown as Peers).liveVoiceSpeakers.filter((one) => one.srcObject);
    return playing.length > 0 && playing.every(({ muted }) => muted);
  });
}

/** The state of the bot's side of the connection, and whether the app lets the microphone through. */
export function liveVoice(page: Page) {
  return page.evaluate(() => {
    const peers = (window as unknown as Peers).liveVoice;
    return {
      connection: peers?.bot.connectionState,
      microphone: peers?.app.getSenders()[0]?.track?.enabled,
    };
  });
}

/** Sends provider events as bytes, on a channel that the provider opens itself. */
export function providerSends(page: Page, events: object[]) {
  return page.evaluate(
    async (messages) => {
      const channel = (window as unknown as Peers).liveVoice!.bot.createDataChannel("provider");
      await new Promise((resolve) => channel.addEventListener("open", resolve));
      for (const message of messages) channel.send(new TextEncoder().encode(message));
    },
    events.map((event) => JSON.stringify(event)),
  );
}

export async function providerReceived(page: Page): Promise<unknown[]> {
  const messages = await page.evaluate(() => (window as unknown as Peers).liveVoice?.toApp ?? []);
  return messages.map((message) => JSON.parse(message));
}

/** Opens a second session for the same person, which makes the server end the one on screen. */
export function replaceLiveVoice(page: Page, botId: string) {
  return page.evaluate((id) => {
    const sdpOffer = (window as unknown as Peers).liveVoice?.app.localDescription?.sdp;
    void fetch("/rpc/voice/live", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: { botId: id, sdpOffer } }),
    });
  }, botId);
}

/** Stands in for what the microphone hears, on a page whose bars already followed the real one. */
export function hear(page: Page, sound: "voice" | "silence") {
  return page.evaluate(
    (bands) => {
      (window as unknown as Peers).liveVoiceHeard = bands;
    },
    sound === "voice" ? [0, 255, 190, 170, 110, 90] : [0, 0, 0, 0, 0, 0],
  );
}

/** Opens or closes the bot's mouth: its sound crosses the real connection. */
export function botSpeaks(page: Page, speaks: boolean) {
  return page.evaluate((open) => {
    (window as unknown as Peers).liveVoice!.volume.gain.value = open ? 1 : 0;
  }, speaks);
}
