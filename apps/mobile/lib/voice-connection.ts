import type { VoiceStatus } from "@tangow/contracts";
import type { LiveVoiceEnd, VoiceTurn } from "@tangow/core";
import {
  createLiveVoiceRelay,
  followLiveVoice,
  followVoiceTurn,
  startLiveVoiceDeadline,
} from "@tangow/core";
import { requireNativeModule } from "expo";
import { AppState } from "react-native";
import type { MediaStream } from "react-native-webrtc";
import { mediaDevices, permissions, RTCPeerConnection } from "react-native-webrtc";
import { captureApiRequestContext, rpc, streamLiveVoice } from "./api";

const audio = requireNativeModule<{
  start(): number;
  signal(): void;
  stop(): void;
  addListener(name: "onStop", listener: (event: { id: number }) => void): { remove(): void };
}>("TangowLiveVoice");

export function connectVoice(
  botId: string,
  spaceId: string,
  {
    onReady,
    onTurn,
    onLevel,
    onEnd,
  }: {
    onReady: () => void;
    onTurn: (turn: VoiceTurn) => void;
    onLevel: (level: number) => void;
    onEnd: (reason: LiveVoiceEnd) => void;
  },
) {
  const controller = new AbortController();
  const { signal } = controller;
  let peer: RTCPeerConnection | undefined;
  let microphone: MediaStream | undefined;
  let enabled = false;
  let audioId: number | undefined;
  let deadline: ReturnType<typeof startLiveVoiceDeadline> | undefined;
  let turn: ReturnType<typeof followVoiceTurn> | undefined;
  let meter: ReturnType<typeof setTimeout> | undefined;
  let input = 0;
  let output = 0;
  const stopped = audio.addListener("onStop", ({ id }) => {
    if (id === audioId) end("lost");
  });

  function setMicrophone(open: boolean) {
    enabled = open;
    for (const track of microphone?.getTracks() ?? []) track.enabled = open;
  }

  function close() {
    if (signal.aborted) return;
    if (audioId !== undefined) audio.stop();
    stopped.remove();
    controller.abort();
    deadline?.cancel();
    turn?.stop();
    clearTimeout(meter);
    microphone?.release();
    peer?.close();
  }

  function end(reason: LiveVoiceEnd) {
    if (signal.aborted) return;
    close();
    onEnd(reason);
  }

  function lost() {
    end(turn ? "lost" : "unavailable");
  }

  async function measure(connection: RTCPeerConnection) {
    const reports = await connection.getStats();
    if (signal.aborted) return;
    for (const report of reports.values()) {
      if (report.type === "media-source") input = enabled ? Math.sqrt(report.audioLevel ?? 0) : 0;
      if (report.type === "inbound-rtp") output = Math.sqrt(report.audioLevel ?? 0);
    }
    onLevel(turn?.speaking() ? output : input);
    meter = setTimeout(() => void measure(connection).catch(lost), 65);
  }

  async function run() {
    const requestContext = await captureApiRequestContext(spaceId);
    if (signal.aborted) return;
    const options = { signal, requestContext };
    const status = await rpc<VoiceStatus>("voice/status", {}, options);
    if (signal.aborted) return;
    if (!status.live) return lost();
    const prompting = (await permissions.query({ name: "microphone" })) === "prompt";
    if (signal.aborted) return;
    const foreground = prompting && afterPermissionPrompt(signal);
    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      return end(
        error && typeof error === "object" && "name" in error && error.name === "SecurityError"
          ? "blocked"
          : "noMicrophone",
      );
    }
    if (signal.aborted) return stream.release();
    microphone = stream;
    setMicrophone(enabled);
    if (foreground) await foreground;
    if (signal.aborted) return;
    audioId = audio.start();
    deadline = startLiveVoiceDeadline((cause) => end(cause === "limit" ? "limit" : "lost"));
    const config = { iceServers: [], continualGatheringPolicy: "gather_continually" };
    const connection = new RTCPeerConnection(config);
    peer = connection;
    const relay = status.relay
      ? relayVoice(
          connection,
          (relayId, messages) => rpc("voice/relay", { relayId, messages }, options),
          lost,
        )
      : undefined;
    connection.addEventListener("connectionstatechange", () => {
      if (signal.aborted) return;
      if (connection.connectionState === "failed") return lost();
      if (connection.connectionState !== "connected" || turn) return;
      turn = followVoiceTurn({ voice: () => output, microphone: () => input, onTurn });
      onReady();
      void measure(connection).catch(lost);
    });
    for (const track of stream.getTracks()) {
      track.addEventListener("ended", lost);
      connection.addTrack(track, stream);
    }
    await connection.setLocalDescription(await connection.createOffer());
    await gather(connection);
    if (signal.aborted) return;
    const sdpOffer = connection.localDescription?.sdp;
    if (!sdpOffer) return lost();
    await followLiveVoice({
      events: streamLiveVoice({ botId, sdpOffer }, requestContext, signal),
      connected: () => Boolean(turn),
      relay,
      heartbeat: () => {
        if (signal.aborted) return;
        deadline?.heartbeat();
        audio.signal();
      },
      heard: () => turn?.heard(),
      working: (working) => turn?.setWorking(working),
      answer: (sdp) => connection.setRemoteDescription({ type: "answer", sdp }),
      end,
    });
  }
  void run().catch(lost);
  return { setMicrophone, close };
}

function afterPermissionPrompt(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      change.remove();
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const change = AppState.addEventListener("change", (state) => {
      if (state === "active") finish();
    });
    signal.addEventListener("abort", finish);
  });
}

function relayVoice(
  peer: RTCPeerConnection,
  upload: (id: string, messages: string[]) => Promise<unknown>,
  lost: () => void,
) {
  const channel = peer.createDataChannel("events");
  const relay = createLiveVoiceRelay({ upload, send: (message) => channel.send(message), lost });
  function listen(source: typeof channel) {
    source.addEventListener("message", ({ data }) => {
      if (typeof data === "string") relay.receive(data);
      else if (data instanceof ArrayBuffer) relay.receive(new TextDecoder().decode(data));
      else lost();
    });
    source.addEventListener("close", relay.closed);
  }
  listen(channel);
  peer.addEventListener("datachannel", (event) => listen(event.channel));
  return relay;
}

function gather(peer: RTCPeerConnection) {
  return new Promise<void>((resolve) => {
    if (peer.iceGatheringState === "complete") return resolve();
    const timeout = setTimeout(resolve, 1_000);
    peer.addEventListener("icegatheringstatechange", () => {
      if (peer.iceGatheringState === "complete") {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
}
