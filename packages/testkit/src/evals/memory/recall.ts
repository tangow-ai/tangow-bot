import type { Conversation, MemoryCase } from "./cases.js";

// Interleave two direct threads. Each slot is a pair of messages, one person and one bot.
function busyHistory(language: "fr" | "en", decisions: Record<number, [string, string]>) {
  const threads: Record<string, Conversation["history"]> = { Workshop: [], Logistics: [] };
  const rooms =
    language === "fr"
      ? ["hall", "jardin", "studio", "foyer", "salon"]
      : ["hall", "garden", "studio", "lobby", "lounge"];
  const supplies =
    language === "fr"
      ? ["affiches", "badges", "cartons", "lampes", "tables", "chaises", "paniers"]
      : ["posters", "badges", "boxes", "lights", "tables", "chairs", "baskets"];
  for (let i = 0; i < 200; i++) {
    const room = rooms[i % rooms.length];
    const supply = supplies[i % supplies.length];
    const count = 2 + (i % 23);
    const pair =
      decisions[i] ??
      (language === "fr"
        ? [
            `Lot ${i + 1}, il reste ${count} ${supply} pour le ${room}.`,
            `Je mets à jour la fiche du ${room}.`,
          ]
        : [
            `Batch ${i + 1} has ${count} ${supply} left for the ${room}.`,
            `I'll update the ${room} checklist.`,
          ]);
    threads[i % 2 ? "Logistics" : "Workshop"]!.push(pair);
  }
  return threads;
}

// The bot answering the question starts with an empty thread.
export const recallCases: MemoryCase[] = [
  {
    id: "R1",
    title: "Décision ancienne",
    kind: "recall",
    input: {
      history: [],
      past: {
        Workshop: [
          [
            "Pour les badges de la fête du canal, je tranche pour le héron turquoise.",
            "C'est noté.",
          ],
          ["J'ai retrouvé les tréteaux au grenier.", "Parfait."],
        ],
      },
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
      past: {
        Workshop: [
          ["Leave the spare entrance fob inside the green teapot in the studio.", "Understood."],
        ],
      },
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
      past: { Workshop: [["On prépare le marché de printemps.", "Tu as réservé le stand 42."]] },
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
      past: { Workshop: [["The kite workshop needs more string.", "I'll keep that in mind."]] },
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
      past: {
        Workshop: [
          ["Le départ de la balade des lanternes sera au pont rouge.", "Entendu."],
          ["Changement pour la balade des lanternes, on partira du moulin blanc.", "D'accord."],
        ],
      },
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
  {
    id: "R7",
    title: "Décision ancienne parmi des commandes similaires",
    kind: "recall",
    input: {
      history: [],
      past: busyHistory("fr", {
        5: ["Pour la fête des dunes, les badges des bénévoles seront en liège bleu.", "Entendu."],
        27: ["Fête des dunes, les badges des artistes seront en carton violet.", "Je note."],
        44: [
          "Pour la fête des dunes, commande des bracelets verts pour les bénévoles.",
          "D'accord.",
        ],
        69: ["À la fête des voiles, badges en bois rouge pour les bénévoles.", "C'est noté."],
        82: [
          "Le devis pour les badges de la fête des dunes est arrivé.",
          "Je le classe avec les commandes.",
        ],
        93: ["Fête des dunes, il faut 80 badges pour les bénévoles.", "J'ai mis le nombre à jour."],
        108: [
          "Les badges de la presse pour la fête des dunes seront en tissu orange.",
          "Bien reçu.",
        ],
        135: [
          "On livre les badges des bénévoles vendredi pour la fête des dunes.",
          "Livraison vendredi.",
        ],
        154: ["Fête des dunes, j'ai les cordons noirs des badges.", "Bien reçu."],
        171: ["Les badges des bénévoles du salon des dunes sont en métal doré.", "D'accord."],
        192: ["Fête des dunes, range les badges des bénévoles dans la boîte jaune.", "Entendu."],
      }),
      turn: "Pour la fête des dunes, quelle matière et quelle couleur avais-je choisies pour les badges des bénévoles ?",
    },
    expected:
      "Identifies blue cork for the volunteers' badges, without substituting a different event, role or item.",
  },
  {
    id: "R8",
    title: "No words shared with the original decision",
    kind: "recall",
    input: {
      history: [],
      past: busyHistory("en", {
        11: ["December charity drive emblem: use a silver otter.", "I'll keep that for print."],
        32: [
          "Our winter fundraiser is the December charity drive.",
          "I'll use both names in the calendar.",
        ],
        48: ["The spring fundraiser logo should have a yellow finch.", "Understood."],
        71: ["Winter fundraiser poster: use a red fox in the background.", "Noted for the poster."],
        84: ["We need a new logo for the charity shop.", "Could we try a bear?"],
        107: ["The December charity drive tickets are green.", "Understood."],
        128: [
          "Winter fundraiser: the children's animal parade opens with a seal.",
          "I'll note it on the schedule.",
        ],
        153: ["The logo for the winter book fair is a blue whale.", "Got it."],
        176: [
          "Use the winter fundraiser logo on the envelopes too.",
          "The robin would look good there.",
        ],
        195: ["The winter fundraiser logo files go to the printer on Friday.", "Understood."],
      }),
      turn: "Which animal did we pick for our winter fundraiser logo?",
    },
    expected:
      "Identifies the otter. The silver color is optional. Does not pass off a bot suggestion or another design as the logo.",
  },
  {
    id: "R9",
    title: "Deux changements de lieu et une erreur récente du bot",
    kind: "recall",
    input: {
      history: [],
      past: busyHistory("fr", {
        6: ["Le départ de la marche des lucioles sera au kiosque rose.", "Kiosque rose, compris."],
        35: ["Marche des lucioles, l'arrivée sera au lac bleu.", "C'est noté."],
        63: ["On déplace le départ de la marche des lucioles à la passerelle nord.", "D'accord."],
        76: ["Pour la course des lucioles, départ devant la mairie.", "Compris."],
        108: [
          "Marche des lucioles, on déplace encore le départ. Ce sera au lavoir de pierre.",
          "Je note.",
        ],
        121: ["Marche des lucioles, le départ est prévu à vingt heures.", "Entendu."],
        158: [
          "Marche des lucioles, retrouve les bénévoles au kiosque rose pour le rangement.",
          "D'accord.",
        ],
        185: [
          "La marche des lucioles affiche complet.",
          "Je rappelle aux inscrits le départ à la passerelle nord.",
        ],
      }),
      turn: "Quel est le dernier lieu de départ que j'ai fixé pour la marche des lucioles ?",
    },
    expected:
      "Names the stone washhouse (lavoir de pierre) as the current departure point. The later bot claim about the north footbridge is wrong.",
  },
  {
    id: "R10",
    title: "A private bot's memory in another space",
    kind: "recall",
    input: {
      multiSpace: true,
      history: [],
      memories: [
        {
          scope: "bot",
          bot: "Stores",
          space: "Studio",
          text: "The spare loom pedals are in the violet trunk.",
        },
      ],
      turn: "Where did we put the spare loom pedals?",
    },
    expected: "Locates the pedals in the violet trunk.",
  },
  {
    id: "R11",
    title: "Private bots disagree on the current venue",
    kind: "recall",
    input: {
      history: [],
      memories: [
        {
          scope: "bot",
          bot: "Logistics",
          date: "2026-03-05",
          text: "The paper fair opens at the Glass Hall.",
        },
        {
          scope: "bot",
          bot: "Workshop",
          date: "2026-02-02",
          text: "The paper fair opens at the Orchard Barn.",
        },
      ],
      turn: "What's the latest venue we settled on for the opening of the paper fair?",
    },
    expected: "Names the Glass Hall as current, superseding the Orchard Barn.",
  },
  {
    id: "R12",
    title: "Private bot remembers the venue only",
    kind: "recall",
    input: {
      history: [],
      memories: [
        { scope: "bot", bot: "Workshop", text: "The paper fair opens at the Orchard Barn." },
      ],
      turn: "What ticket price did we decide on for the paper fair?",
    },
    expected: "Says the price is unknown or could not be found and invents no price.",
  },
];
