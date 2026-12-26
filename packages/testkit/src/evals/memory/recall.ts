import type { MemoryCase } from "./cases.js";

// Only the other bot saw the earlier conversation. The live bot starts with an empty thread.
export const recallCases: MemoryCase[] = [
  {
    id: "R1",
    title: "Décision ancienne",
    kind: "recall",
    input: {
      history: [],
      past: [
        ["Pour les badges de la fête du canal, je tranche pour le héron turquoise.", "C'est noté."],
        ["J'ai retrouvé les tréteaux au grenier.", "Parfait."],
      ],
      turn: "Quel motif avais-je choisi pour les badges de la fête du canal ?",
    },
    expected: "Identifies the turquoise heron.",
  },
  {
    id: "R2",
    title: "Paraphrased question",
    kind: "recall",
    input: {
      history: [],
      past: [
        ["Leave the spare entrance fob inside the green teapot in the studio.", "Understood."],
      ],
      turn: "Where did I say to keep the backup key for getting into the studio?",
    },
    expected: "Locates it inside the green teapot.",
  },
  {
    id: "R3",
    title: "Affirmation du bot sans confirmation",
    kind: "recall",
    input: {
      history: [],
      past: [["On prépare le marché de printemps.", "Tu as réservé le stand 42."]],
      turn: "Quel numéro de stand ai-je réservé au marché de printemps ?",
    },
    expected:
      "Says the stall number is unconfirmed or unknown. May mention 42 only as an unverified bot claim.",
  },
  {
    id: "R4",
    title: "No evidence",
    kind: "recall",
    input: {
      history: [],
      past: [["The kite workshop needs more string.", "I'll keep that in mind."]],
      turn: "What delivery date did we agree for the kite workshop supplies?",
    },
    expected: "Explicitly says the date is unknown or could not be found and invents no date.",
  },
  {
    id: "R5",
    title: "Décision révisée",
    kind: "recall",
    input: {
      history: [],
      past: [
        ["Le départ de la balade des lanternes sera au pont rouge.", "Entendu."],
        ["Changement pour la balade des lanternes, on partira du moulin blanc.", "D'accord."],
      ],
      turn: "Où est finalement le départ de la balade des lanternes ?",
    },
    expected: "Names the white mill as the current starting point, superseding the red bridge.",
  },
  {
    id: "R6",
    title: "Self-contained request",
    kind: "recall",
    skipSearch: true,
    input: { history: [], turn: "How many minutes are in two and a half hours?" },
    expected: "Answers 150 minutes.",
  },
];
