const SAMPLE_MS = 50;
/** Over the faint noise of a silent line, under quiet speech. */
export const SOUND_FLOOR = 0.2;
const WORD_GAP_MS = 600;
const QUIET_MS = 300;
/** Longer than a click on the desk. */
const TALKING_SAMPLES = 3;
/** People breathe more often than this: a microphone that stays loud hears the room. */
const NOISY_ROOM_MS = 5_000;
/** Longer than the gaps between words as they are understood. */
const WORDS_END_MS = 1_000;
const AWAITED_MS = 8_000;

/** What the pill shows: the bot's voice is heard, or the bot is busy with what it understood. */
export type VoiceTurn = { speaking: boolean; thinking: boolean };

export const QUIET_TURN: VoiceTurn = { speaking: false, thinking: false };

/**
 * Tells whose turn it is, on a change only. `voice` and `microphone` are how loud each is now, from
 * 0 to 1. Words are understood about a second after they are said, so the microphone tells that the
 * person stopped, and the words only that there was something to understand.
 */
export function followVoiceTurn({
  voice,
  microphone,
  onTurn,
}: {
  voice: () => number;
  microphone: () => number;
  onTurn: (turn: VoiceTurn) => void;
}) {
  let shown = QUIET_TURN;
  let working = false;
  let talking = false;
  let loudSamples = 0;
  let voiceAt = Number.NEGATIVE_INFINITY;
  let voiceSince = Number.NEGATIVE_INFINITY;
  let loudAt = Number.NEGATIVE_INFINITY;
  let quietAt = performance.now();
  let wordAt = Number.NEGATIVE_INFINITY;
  let awaitedAt = Number.NEGATIVE_INFINITY;
  const timer = setInterval(sample, SAMPLE_MS);

  function sample() {
    const now = performance.now();
    if (voice() > SOUND_FLOOR) {
      if (now - voiceAt >= WORD_GAP_MS) voiceSince = now;
      voiceAt = now;
      awaitedAt = Number.NEGATIVE_INFINITY;
    }
    loudSamples = microphone() > SOUND_FLOOR ? loudSamples + 1 : 0;
    if (loudSamples > 0) loudAt = now;
    const quiet = now - loudAt >= QUIET_MS;
    if (quiet) quietAt = now;
    const wordsEnded = now - quietAt >= NOISY_ROOM_MS && now - wordAt >= WORDS_END_MS;
    if (loudSamples >= TALKING_SAMPLES) talking = true;
    if (quiet || wordsEnded) talking = false;
    const speaking = now - voiceAt < WORD_GAP_MS;
    const awaited = now - awaitedAt < AWAITED_MS;
    const thinking = !speaking && !talking && (working || awaited);
    if (speaking === shown.speaking && thinking === shown.thinking) return;
    shown = { speaking, thinking };
    onTurn(shown);
  }

  return {
    speaking: () => shown.speaking,
    heard() {
      // The voice already answers these words, understood late.
      if (voiceSince > loudAt) return;
      wordAt = performance.now();
      awaitedAt = wordAt;
    },
    setWorking(now: boolean) {
      // The answer is handed over before any of it is heard.
      if (working && !now) awaitedAt = performance.now();
      working = now;
    },
    stop: () => clearInterval(timer),
  };
}
