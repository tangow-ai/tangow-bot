import { createLiveVoiceRelay } from "@tangow/core";
import { rpc } from "./rpc";

/** The browser's side of the relay: its data channels. */
export function relayLiveVoice(peer: RTCPeerConnection, lost: () => void) {
  const channel = peer.createDataChannel("events");
  const relay = createLiveVoiceRelay({
    upload: (relayId, messages) => rpc.voice.relay({ relayId, messages }),
    send: (message) => channel.send(message),
    lost,
  });

  function listen(source: RTCDataChannel) {
    source.binaryType = "arraybuffer";
    source.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) =>
      relay.receive(typeof data === "string" ? data : new TextDecoder().decode(data)),
    );
    source.addEventListener("close", relay.closed);
  }

  listen(channel);
  // The provider sends on a channel that it opens itself.
  peer.addEventListener("datachannel", (event) => listen(event.channel));

  return relay;
}
