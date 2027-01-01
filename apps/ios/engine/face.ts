import type { FaceEyeAnchor } from "@tangow/contracts";
import {
  characterById,
  eyeGaze,
  eyesCentre,
  eyeVeil,
  FACE_GLANCE,
  FACE_LIGHT,
  FACE_SHADE,
  gazeOffsets,
  lidEdge,
  lidOffset,
  lowerLidOffset,
  mouthPaths,
  pupilReach,
} from "@tangow/contracts";
import { faceReactionFor, faceStateFor } from "@tangow/core";
import { FACES, faceFor, motionPlan, playCycle, poseOf } from "../../mobile/lib/clay-face.js";

/** `[offset, color, opacity]` stops, from a point to a radius or down to a line. */
type Gradient = {
  x: number;
  y: number;
  r?: number;
  to?: number;
  stops: [number, string, number][];
};
interface Stroke {
  /** An SVG path, or a circle's centre and radius. */
  path?: string;
  circle?: [number, number, number];
  color?: string;
  gradient?: Gradient;
  /** Drawn as a line this wide; filled without it. */
  line?: number;
  opacity?: number;
  /** Moved down, then turned by `turn` degrees around `x, y`. */
  down?: number;
  turn?: { by: number; x: number; y: number };
}

const TRAVEL = 2.36;

/** A circle's shading: SVG gradients are placed in the box around it. */
function shading(
  [x, y, r]: [number, number, number],
  cx: number,
  cy: number,
  radius: number,
  stops: Gradient["stops"],
): Stroke {
  return {
    circle: [x, y, r],
    gradient: { x: x + (2 * cx - 1) * r, y: y + (2 * cy - 1) * r, r: 2 * radius * r, stops },
  };
}

/**
 * The live face of a character for its bot's status, in the 1024 square its images use, or the
 * brief reaction to a run that just left the status `before`. The drawing order, colours and
 * proportions are those of `apps/mobile/components/clay-face-layers.tsx`.
 */
export function face(character: string, status: string, before: string, reduced: boolean) {
  const shape = faceFor(character);
  const { id, crops } = characterById(character);
  const reaction = faceReactionFor(before || undefined, status || undefined);
  const state = reaction ?? faceStateFor(status || undefined, shape.defaut);
  const pose = poseOf(shape, state);
  const plan = motionPlan(state, reduced);
  const colors = shape.couleurs;
  const offsets = gazeOffsets(shape);
  const centre = eyesCentre(shape);
  const { e0 } = shape.bouche;
  const mouth = mouthPaths(shape.bouche, pose.mouth, 0);
  const cycle = plan.play ? playCycle(plan.play, 0) : null;
  const angle = (amount: number) =>
    Math.atan((amount * 1.3 * shape.yeux[0]!.r) / Math.max(1, pose.mouth.w / 2));

  const eye = (anchor: FaceEyeAnchor, index: number) => {
    const { cx, cy, r, pr } = anchor;
    const at = pose.eyes[index]!;
    const seen = eyeVeil(r, at.o, at.ob);
    const gaze = eyeGaze(at.gx, at.gy, offsets[index]!);
    const reach = pupilReach(anchor, at.ps);
    const lower = lidEdge(anchor, at.cb, "lower");
    const upper = lidEdge(anchor, at.ch, "upper", 3.5);
    const low = lowerLidOffset(r, at.ob);
    const lid = lidOffset(r, at.o);
    const turn = { by: anchor.cote === "g" ? at.a : -at.a, x: cx, y: cy + lid };
    const line = Math.max(2, 0.045 * r);
    const pupil: [number, number, number] = [
      cx + gaze.gx * reach,
      cy + gaze.gy * reach,
      pr * at.ps,
    ];
    const round = FACES.constantes.debord_paupiere * r;
    const [x, y, p] = pupil;
    return {
      x: cx,
      y: cy,
      r,
      round,
      reach,
      /** How far the upper lid slides to shut. */
      shut: at.o * TRAVEL * r,
      under: [
        {
          circle: [cx + 0.05 * r, cy + 0.12 * r, 1.2 * r],
          gradient: {
            x: cx + 0.05 * r,
            y: cy + 0.12 * r,
            r: 1.2 * r,
            stops: [
              [0.82, colors.lisere, 0.9],
              [0.9, colors.lisere, 0.45],
              [1, colors.lisere, 0],
            ],
          },
        },
        { circle: [cx, cy, r - 0.6], color: colors.blanc, opacity: seen },
        {
          ...shading([cx, cy, r], 0.38, 0.32, 0.78, [
            [0, FACE_LIGHT, 0.55],
            [0.45, FACE_LIGHT, 0.12],
            [0.64, FACE_LIGHT, 0],
            [0.84, FACE_SHADE, 0.12],
            [1, FACE_SHADE, 0.4],
          ]),
          opacity: seen,
        },
      ] satisfies Stroke[],
      pupil: [
        {
          circle: [x + 0.08 * p, y + 0.14 * p, 1.04 * p],
          color: colors.lisere,
          opacity: 0.16 * seen,
        },
        { circle: pupil, color: colors.pupille, opacity: seen },
        {
          ...shading(pupil, 0.36, 0.3, 0.8, [
            [0, FACE_LIGHT, 0.12],
            [0.5, FACE_LIGHT, 0],
            [1, FACE_SHADE, 0.28],
          ]),
          opacity: seen,
        },
      ] satisfies Stroke[],
      lower: [
        {
          path: lower.edge,
          color: colors.lisere,
          line: 0.15 * r,
          opacity: 0.2 * seen,
          down: low - 0.05 * r,
        },
        { path: lower.plate, color: colors.joue, down: low },
        {
          path: lower.edge,
          color: FACE_LIGHT,
          line: 0.12 * r,
          opacity: 0.16,
          down: low + 0.07 * r,
        },
        { path: lower.edge, color: colors.lisere, line, opacity: 0.75, down: low },
      ] satisfies Stroke[],
      upper: [
        ...FACES.constantes.ombre_paupiere.map(({ largeur, opacite }) => ({
          path: upper.edge,
          color: colors.lisere,
          line: largeur * r,
          opacity: opacite * seen,
          down: lid + 0.04 * r,
          turn,
        })),
        { path: upper.plate, color: colors.paupiere, down: lid, turn },
        {
          path: upper.plate,
          gradient: {
            x: 0,
            y: cy - 1.25 * r,
            to: cy,
            stops: [
              [0, FACE_LIGHT, 0.28],
              [0.55, FACE_LIGHT, 0],
              [0.82, FACE_SHADE, 0],
              [1, FACE_SHADE, 0.16],
            ],
          },
          down: lid,
          turn,
        },
        { path: upper.edge, color: colors.lisere, line, opacity: 0.75, down: lid, turn },
      ] satisfies Stroke[],
      closed: [
        {
          ...shading([cx, cy + 0.05 * r, round], 0.42, 0.3, 0.75, [
            [0, FACE_LIGHT, 0.22],
            [0.5, FACE_LIGHT, 0],
            [1, FACE_SHADE, 0.3],
          ]),
          opacity: 1 - seen,
        },
      ] satisfies Stroke[],
    };
  };

  return JSON.stringify({
    character: id,
    crop: crops.portrait,
    reaction: reaction !== null,
    head: {
      x: centre.x,
      y: centre.y,
      dx: pose.head.dx * shape.yeux[0]!.r,
      dy: pose.head.dy * shape.yeux[0]!.r,
      turn: pose.head.rv + pose.head.pe * 0.7,
      squash: pose.head.sy,
    },
    eyes: shape.yeux.map(eye),
    mouth: [
      { path: mouth.lower, color: colors.reflet, line: 1.1 * e0, opacity: 0.22, down: 0.75 * e0 },
      { path: mouth.lower, color: colors.reflet, line: 0.4 * e0, opacity: 0.4, down: 0.7 * e0 },
      { path: mouth.outline, color: colors.creux },
      { path: mouth.outline, color: colors.creux, line: e0 },
      { path: mouth.lower, color: colors.paroi, line: 0.38 * e0, opacity: 0.55, down: 0.16 * e0 },
    ] satisfies Stroke[],
    blink: plan.blink,
    glance: plan.glance ? { ...FACE_GLANCE, x: pose.eyes[0]!.gx, y: pose.eyes[0]!.gy } : null,
    shake: angle(plan.tremor * 0.03),
    pivot: { x: shape.bouche.cx, y: shape.bouche.cy + pose.mouth.dy },
    sweep: cycle && {
      period: cycle.period,
      x: cycle.gx,
      y: cycle.gy,
      tic: cycle.tic.map((value) => value * angle(0.07)),
    },
  });
}
