import { LIVE_VOICE_RELAY_MAX_BYTES } from "@tangow/core";
import { rpc } from "./rpc";

const ENVELOPE_BYTES = 1024;

/** Carries the provider's untrusted messages to the server and back. Never parse or log one. */
export function relayLiveVoice(peer: RTCPeerConnection, lost: () => void) {
  const channel = peer.createDataChannel("events");
  const waiting: string[] = [];
  let relayId = "";
  let sent = Promise.resolve();

  async function flush() {
    if (!waiting.length) return;
    await rpc.voice.relay({ relayId, messages: takeBatch(waiting) });
  }

  function listen(source: RTCDataChannel) {
    source.binaryType = "arraybuffer";
    source.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) => {
      waiting.push(typeof data === "string" ? data : new TextDecoder().decode(data));
      sent = sent.then(flush);
      sent.catch(lost);
    });
    source.addEventListener("close", () => void sent.then(lost, lost));
  }

  listen(channel);
  // The provider sends on a channel that it opens itself.
  peer.addEventListener("datachannel", (event) => listen(event.channel));

  return {
    start(id: string) {
      relayId = id;
    },
    send: (message: string) => channel.send(message),
  };
}

function takeBatch(waiting: string[]) {
  let bytes = ENVELOPE_BYTES;
  const end = waiting.findIndex((message, index) => {
    bytes += new TextEncoder().encode(JSON.stringify(message)).byteLength + 1;
    return index > 0 && bytes > LIVE_VOICE_RELAY_MAX_BYTES;
  });
  return waiting.splice(0, end < 0 ? waiting.length : end);
}
