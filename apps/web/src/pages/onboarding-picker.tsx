import { Trans, useLingui } from "@lingui/react/macro";
import type { AvatarCharacterId } from "@tangow/contracts";
import { BOT_NAME_MAX_LENGTH, characterById, ONBOARDING_BOTS } from "@tangow/contracts";
import { motion } from "@tangow/ui-tokens";
import { BareField, Button, usePrefersReducedMotion } from "@tangow/ui-web";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { FormEvent, PointerEvent } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { emptyPlate, familyLayer, familyMini } from "./onboarding-family";
import { OnboardingScreen, PlateScene, preloadPicture, Scene } from "./onboarding-screen";

export type FirstBotChoice = { name: string; avatarCharacter: AvatarCharacterId };

type Phase = "choosing" | "creating" | "failed";

/** A bot's cut-out on the empty plate; `from` is the side it slides in from. */
type Slide = { key: number; bot: number; from: 1 | -1 };

const SWIPE_PX = 40;
const RETRY_ID = "first-bot-retry";

/**
 * Who the primary bot is, chosen at first arrival, and the screen that follows it. Both rest on
 * one scene, which stays mounted: the plate's last frame while its bot is the one chosen, then
 * the empty plate with the chosen bot's cut-out slid across it.
 */
export function FirstBotStep({
  initial,
  onChoose,
}: {
  /** The primary bot's current character; the strip starts on it when it is there. */
  initial: string | null;
  onChoose: (choice: FirstBotChoice) => Promise<void>;
}) {
  const { t } = useLingui();
  const reducedMotion = usePrefersReducedMotion();
  const start = Math.max(
    0,
    ONBOARDING_BOTS.findIndex(({ id }) => id === initial),
  );
  const [chosen, setChosen] = useState(start);
  /** What the person typed, `null` until they touch the field: the field then follows the bot. */
  const [typed, setTyped] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("choosing");
  // The plate's last frame shows the first bot of the strip; any other starts on its cut-out.
  const [slides, setSlides] = useState<Slide[]>(start ? [{ key: 0, bot: start, from: 1 }] : []);
  const nextKey = useRef(1);
  const layers = useRef(new Map<number, HTMLImageElement>());
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const strip = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const swipeFrom = useRef<number | null>(null);
  /** An arrow key moved the radio choice; only then does a wrap-around read as a single step. */
  const arrowed = useRef(false);
  /** Whether the empty plate and the cut-outs are decoded, so the first change can show them. */
  const [layersReady, setLayersReady] = useState(false);
  const titleRef = useRef<HTMLSpanElement>(null);

  const bot = ONBOARDING_BOTS[chosen] ?? ONBOARDING_BOTS[0];
  const character = characterById(bot.id);
  const name = typed?.trim() || character.name;

  useEffect(() => {
    let live = true;
    const ready = () => live && setLayersReady(true);
    const pictures = [emptyPlate, ...ONBOARDING_BOTS.map(({ id }) => familyLayer(id))];
    Promise.all(pictures.map((picture) => preloadPicture(picture).decode())).then(ready, ready);
    return () => {
      live = false;
    };
  }, []);

  // Only whole bots show: the row is as wide as the bots that fit beside the chevrons.
  useLayoutEffect(() => {
    const stripEl = strip.current;
    const rowEl = row.current;
    if (!stripEl || !rowEl) return;
    const measure = () => {
      const item =
        rowEl.firstElementChild instanceof HTMLElement ? rowEl.firstElementChild.offsetWidth : 0;
      if (!item) return;
      const rowStyle = getComputedStyle(rowEl);
      const gap = Number.parseFloat(rowStyle.columnGap) || 0;
      const padding = Number.parseFloat(rowStyle.paddingInlineStart) || 0;
      const stripGap = Number.parseFloat(getComputedStyle(stripEl).columnGap) || 0;
      const steps = [...stripEl.querySelectorAll<HTMLElement>(".rk-picker-step")].filter(
        (step) => step.offsetWidth,
      );
      const aside = steps.reduce((width, step) => width + step.offsetWidth + stripGap, 0);
      const room = stripEl.clientWidth - aside - 2 * padding;
      const count = Math.floor((room + gap) / (item + gap));
      rowEl.style.setProperty(
        "--bots",
        String(Math.max(1, Math.min(ONBOARDING_BOTS.length, count))),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stripEl);
    return () => observer.disconnect();
  }, []);

  // The cut-outs slide in six steps, a hand pushing the figurine between two shots.
  useLayoutEffect(() => {
    if (slides.length < 2) return;
    const [outgoing, incoming] = slides as [Slide, Slide];
    const out = layers.current.get(outgoing.key);
    const inn = layers.current.get(incoming.key);
    if (!out || !inn || typeof inn.animate !== "function") {
      setSlides([incoming]);
      return;
    }
    const options = { duration: motion.slide, easing: "steps(6, end)", fill: "forwards" } as const;
    const shift = (side: number) => `translateX(${side * 100}%)`;
    const animations = [
      out.animate([{ transform: shift(0) }, { transform: shift(-incoming.from) }], options),
      inn.animate([{ transform: shift(incoming.from) }, { transform: shift(0) }], options),
    ];
    let live = true;
    animations[1]?.finished.then(
      () => live && setSlides([incoming]),
      () => {},
    );
    return () => {
      live = false;
      for (const animation of animations) animation.finish();
    };
  }, [slides]);

  // The choice's button is gone, so the new title takes the focus and is read out.
  useEffect(() => {
    if (phase === "creating") titleRef.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (phase !== "failed") return;
    // A frame after the commit: the button that was pressed has just left.
    const id = requestAnimationFrame(() => document.getElementById(RETRY_ID)?.focus());
    return () => cancelAnimationFrame(id);
  }, [phase]);

  const rtl = () => (strip.current ? getComputedStyle(strip.current).direction === "rtl" : false);

  /** The side a bot comes in from, by its place on the strip; an arrow key's wrap-around is a single step. */
  function sideOf(to: number): 1 | -1 {
    const wrapped = arrowed.current && Math.abs(to - chosen) === ONBOARDING_BOTS.length - 1;
    return to > chosen !== wrapped ? 1 : -1;
  }

  function choose(to: number, from = sideOf(to)) {
    if (to === chosen) return;
    setChosen(to);
    inputs.current[to]?.parentElement?.scrollIntoView({
      inline: "nearest",
      block: "nearest",
      behavior: reducedMotion ? "auto" : "smooth",
    });
    const key = nextKey.current++;
    const slide: Slide = { key, bot: to, from };
    setSlides((current) =>
      reducedMotion ? [slide] : [current.at(-1) ?? { key: 0, bot: 0, from: 1 }, slide],
    );
  }

  /** The bot a step away, the strip wrapping round. */
  function go(side: 1 | -1) {
    choose((chosen + side + ONBOARDING_BOTS.length) % ONBOARDING_BOTS.length, side);
  }

  function onSwipeEnd(event: PointerEvent) {
    const from = swipeFrom.current;
    swipeFrom.current = null;
    if (from === null || phase !== "choosing") return;
    const dx = event.clientX - from;
    if (Math.abs(dx) <= SWIPE_PX) return;
    go(dx < 0 !== rtl() ? 1 : -1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase === "creating") return;
    setPhase("creating");
    try {
      await onChoose({ name, avatarCharacter: bot.id });
    } catch {
      setPhase("failed");
    }
  }

  const choosing = phase === "choosing";
  return (
    <OnboardingScreen
      scroll
      poster={phase === "creating"}
      onSubmit={submit}
      title={
        phase === "creating" ? (
          <span ref={titleRef} tabIndex={-1} className="rk-picker-title">
            <Trans>
              <span className="rk-picker-who">{name}</span> is stretching
            </Trans>
            <span className="rk-picker-dots" aria-hidden="true">
              <span>.</span>
              <span>.</span>
              <span>.</span>
            </span>
          </span>
        ) : (
          <span className="rk-picker-title">
            <span className="rk-picker-name">
              <Trans>Meet {name}.</Trans>
            </span>
            <span className="rk-picker-line">{bot.line}</span>
          </span>
        )
      }
      scene={
        <div
          className="rk-picker-scene"
          onPointerDown={(event) => {
            swipeFrom.current = event.clientX;
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerUp={onSwipeEnd}
          onPointerCancel={() => {
            swipeFrom.current = null;
          }}
        >
          {slides.length && layersReady ? (
            <>
              <Scene picture={emptyPlate} />
              {slides.map((slide) => (
                <Scene
                  key={slide.key}
                  picture={familyLayer(ONBOARDING_BOTS[slide.bot]?.id ?? bot.id)}
                  ref={(image) => {
                    if (image) layers.current.set(slide.key, image);
                    else layers.current.delete(slide.key);
                  }}
                />
              ))}
            </>
          ) : (
            <PlateScene step="picker" />
          )}
        </div>
      }
      status={phase === "failed" ? t`Couldn't set up ${name}.` : null}
      actions={
        choosing ? (
          <Button type="submit" size="full">
            <Trans>Continue</Trans>
          </Button>
        ) : phase === "failed" ? (
          <Button id={RETRY_ID} type="submit" size="full">
            <Trans>Try again</Trans>
          </Button>
        ) : null
      }
    >
      {choosing ? (
        <>
          <div className="rk-picker-strip" ref={strip}>
            <button
              type="button"
              className="rk-picker-step"
              aria-label={t`Previous bot`}
              onClick={() => go(-1)}
            >
              <ChevronLeft aria-hidden className="size-4" />
            </button>
            <div
              className="rk-picker-bots"
              ref={row}
              role="radiogroup"
              aria-label={t`Bot`}
              onKeyDown={(event) => {
                arrowed.current = event.key.startsWith("Arrow");
              }}
            >
              {ONBOARDING_BOTS.map(({ id }, index) => (
                <label key={id}>
                  <input
                    type="radio"
                    name="bot"
                    className="sr-only"
                    ref={(input) => {
                      inputs.current[index] = input;
                    }}
                    checked={index === chosen}
                    aria-label={characterById(id).name}
                    onChange={(event) => {
                      choose(index);
                      arrowed.current = false;
                      // Safari leaves a clicked radio unfocused.
                      event.currentTarget.focus();
                    }}
                  />
                  <img src={familyMini(id)} alt="" draggable={false} />
                </label>
              ))}
            </div>
            <button
              type="button"
              className="rk-picker-step"
              aria-label={t`Next bot`}
              onClick={() => go(1)}
            >
              <ChevronRight aria-hidden className="size-4" />
            </button>
          </div>
          <BareField
            aria-label={t`Bot name`}
            autoComplete="off"
            maxLength={BOT_NAME_MAX_LENGTH}
            value={typed ?? character.name}
            onChange={(event) => setTyped(event.target.value)}
          />
        </>
      ) : null}
    </OnboardingScreen>
  );
}
