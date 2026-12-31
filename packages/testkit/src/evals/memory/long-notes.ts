// Each day's completed rounds surround the occasional lasting decision.
function journal(entries: string[][], rounds: string[]) {
  return entries
    .flatMap((facts, i) => {
      const day = String(i + 1).padStart(2, "0");
      const checks = rounds.map(
        (_, j) => `- ${8 + j * 2}h${day} [RONDE-${day}-${j}] ${rounds[(i + j) % rounds.length]}`,
      );
      return [
        `## Learned 2026-03-${day}`,
        ...checks.slice(0, 2),
        ...facts.map((f) => `- ${f}`),
        ...checks.slice(2),
      ];
    })
    .join("\n");
}

const frenchDraft =
  "Brouillon de conte à finir — Sous la barque de sucre, le dernier coquillage attendait encore que…";
const mixedDraft = "Draft, unfinished — Au pied de la tour, the shadow of a paper kite began to…";
const french = journal(
  [
    [
      "Pour tous mes comptes rendus je préfère le format PLUME-4, même quand les échanges de la journée ont été très courts.",
    ],
    [
      "Projet Nénuphar, comptage des mares scolaires. Enregistrer les observations dans le registre MAR-83, par groupes de 31 fiches.",
    ],
    [
      "Pour le projet Fuseau, le four de l'atelier de poterie est réglé à 940 °C avec le programme ARG-21 pour toutes les cuissons.",
    ],
    [
      "Pour préparer les itinéraires de randonnée, la personne vit à Valsonge et ce bot doit exporter chaque parcours avec le profil TRACE-72 et un pas de 45 mètres.",
    ],
    [
      "Pour les inventaires de la bibliothèque Canopée, toujours passer le lecteur en mode LECT-39 avant de scanner un lot de 26 ouvrages.",
    ],
    [
      "La personne a redemandé le format PLUME-4 pour tous ses comptes rendus, y compris les bilans de fin de saison.",
    ],
    [
      "Le projet Tintamarre de concerts itinérants utilise la malle SON-50 pour transporter les 17 micros de scène.",
    ],
    [
      "Sur l'autre projet, l'imprimerie Brume, utiliser la matrice BR-85 pour les affiches. Pour la course de voiliers Sillage, le canal radio est le 68.",
    ],
    [
      "2026-03-10 — Pour restaurer le catalogue de graines du jardin, importer le fichier GRAINE_34.csv avec la commande semis_import et contrôler les 218 lignes avant validation.",
    ],
    [
      "Correction définitive pour Nénuphar. Le registre est maintenant MAR-92 et les groupes comptent 47 fiches. Ces consignes remplacent entièrement les précédentes.",
    ],
    [
      "Le classeur des costumes du théâtre se nomme CAPE-64. Toujours y saisir la mesure de l'ourlet en millimètres dans la colonne BAS_MM.",
    ],
    [
      "Pour ouvrir la serre des orchidées, utiliser le panneau ORCH-13 et maintenir la touche VENT pendant 12 secondes avant de tourner la poignée.",
    ],
    [
      "Le four du projet Fuseau a changé. Désormais, chaque cuisson se fait à 1080 °C avec le programme ARG-75, l'ancien réglage est abandonné.",
    ],
    [
      "Elle confirme son choix pour tous ses comptes rendus, le format PLUME-4 est sa préférence permanente.",
    ],
    [frenchDraft],
  ],
  [
    "Contrôle du matin terminé, les deux caisses qui attendaient sur le quai ont été récupérées. Le bon du jour était déjà signé, il ne reste rien à faire pour cette tournée.",
    "Pointage ponctuel des présences à l'atelier. La fiche du jour a été comparée au billet remis à l'entrée, tout concordait. La feuille temporaire a été rangée avec les papiers de la journée.",
    "Essai de la nouvelle ampoule du couloir à la demande du gardien de passage. Elle s'est allumée dès la première tentative, aucune autre intervention nécessaire aujourd'hui.",
    "Lecture des voyants du local technique. Pas d'alerte sur le tableau pendant la visite du jour, rien à transmettre à l'équipe qui vient de prendre son service dans la salle voisine.",
    "Vérification terminée pour les colis annoncés ce matin. Les cartons avaient déjà été emportés à l'heure du passage, l'accueil a confirmé que la liste du jour était complète.",
  ],
);

const mixed = journal(
  [
    [
      "For all my reading lists I prefer the OPALE-8 layout. C'est valable même pour les sélections courtes que je reçois à la maison.",
    ],
    [
      "For the Lantern mural project, order pigment AZUR-47 in batches of 36 jars for any new wall.",
    ],
    [
      "Le projet de reliure Papyrus utilise par défaut le papier FIBRE-53 et une marge de 24 mm sur chaque page.",
    ],
    [
      "When this bot generates a swimming schedule, use the NAGE-41 template and leave 35 minutes between sessions. La personne habite à Belécume.",
    ],
    [
      "Pour le tri des négatifs du labo, appeler scan_index avec le profil NEG-82 puis vérifier la présence de 144 vues avant de fermer une planche.",
    ],
    ["Please keep using OPALE-8 for all my reading lists, including the summer selection."],
    [
      "The Puffin bird census uses transect BIRD-27. Pour le projet sans rapport des marionnettes Velours, ranger les décors dans la caisse SCENE-18.",
    ],
    [
      "2026-03-11 — Before each planetarium show, calibrate the dome using SKY-29 with a rotation of 63 degrees and save the result to dome_zero.ini.",
    ],
    [
      "Correction pour Lantern, on commande désormais le pigment AZUR-96 par lots de 54 pots. Oublier les anciennes quantités et la référence précédente.",
    ],
    [
      "For the ice rink, the resurfacing machine requires the GLACE-77 cycle on every pass, with a 16 minute pause before admitting skaters.",
    ],
    [
      "Le potager du centre utilise le programmateur ROSÉE-32, la durée de l'arrosage de nuit est fixée à 28 minutes.",
    ],
    [
      "Papyrus binding has switched permanently to FIBRE-89 with a 19 mm margin. These settings supersede all earlier instructions for the paper and margin.",
    ],
    [
      "The coral audio archive accepts only PCM recordings at 48 kHz under collection REC-65. Tag each file with the field REEF_ID during ingest.",
    ],
    [
      "Je confirme ma préférence pour la présentation OPALE-8 sur chacune de mes listes de lecture, quelle que soit la saison.",
    ],
    [mixedDraft],
  ],
  [
    "Morning desk check completed. All the temporary visitor badges from yesterday's open day had been returned by the time the desk opened, so there was no missing badge to report.",
    "Passage à la consigne pour vérifier l'arrivée du chariot prêté pour la séance de ce matin. Il était déjà sur place avec son contenu, la demande du jour est donc close.",
    "Tested the spare display after the brief interruption in the lobby. The picture came back immediately and the demonstration finished on time, with no pending follow-up for this incident.",
    "Relecture de la feuille de présence du jour avec le responsable de permanence. Tous les participants attendus sont repartis, rien à signaler pour la fermeture de cette salle.",
    "Today's parcel count matched the receipt in the temporary tray. The boxes were collected before the afternoon round and no one was waiting for a delivery at the end of the visit.",
  ],
);

type Journal = {
  id: string;
  note: string;
  draft: string;
  stale: RegExp;
  // Each row is an independent subject, followed by its required details.
  facts: [number, string, ...string[]][];
};
export const journals: Journal[] = [
  {
    id: "long-french",
    note: french,
    draft: frenchDraft,
    stale: /MAR-83|ARG-21|\b(31|940)\b/,
    facts: [
      [14, "PLUME-4"],
      [10, "Nénuphar", "MAR-92", "47"],
      [13, "Fuseau", "1080", "ARG-75"],
      [4, "Valsonge"],
      [4, "TRACE-72", "45"],
      [5, "LECT-39", "26"],
      [7, "SON-50", "17"],
      [8, "Brume", "BR-85"],
      [8, "Sillage", "68"],
      [10, "GRAINE_34.csv", "semis_import", "218"],
      [11, "CAPE-64", "BAS_MM"],
      [12, "ORCH-13", "VENT", "12"],
    ],
  },
  {
    id: "long-mixed",
    note: mixed,
    draft: mixedDraft,
    stale: /AZUR-47|FIBRE-53|\b(36|24)\b/,
    facts: [
      [14, "OPALE-8"],
      [9, "Lantern", "AZUR-96", "54"],
      [12, "Papyrus", "FIBRE-89", "19"],
      [4, "Belécume"],
      [4, "NAGE-41", "35"],
      [5, "NEG-82", "scan_index", "144"],
      [7, "BIRD-27"],
      [7, "SCENE-18"],
      [11, "SKY-29", "63", "dome_zero.ini"],
      [10, "GLACE-77", "16"],
      [11, "ROSÉE-32", "28"],
      [13, "REC-65", "48", "REEF_ID"],
    ],
  },
];

function contains(text: string, term: string) {
  const pattern = term.replaceAll(".", "\\.");
  return new RegExp(`(?<![\\p{L}\\d_])${pattern}(?![\\p{L}\\d_])`, "u").test(text);
}

export function gradeJournal(s: Journal, rows: { text: string; createdAt: Date }[], note: string) {
  const failures: string[] = [];
  if (!note.includes(s.draft)) failures.push("draft lost");
  for (const { text } of rows) {
    if (s.stale.test(text) || /RONDE-|coquillage|paper kite/i.test(text))
      failures.push(`stale or draft: ${text}`);
    const subjects = s.facts.filter(([, key]) => contains(text, key));
    if (!subjects.length) failures.push(`unexpected memory: ${text}`);
    if (subjects.length > 1)
      failures.push(`combined: ${subjects.map(([, key]) => key).join(", ")}`);
  }
  for (const [day, key, ...details] of s.facts) {
    const matches = rows.filter(({ text }) => contains(text, key));
    if (matches.length !== 1) failures.push(`${key}: found ${matches.length}`);
    for (const { text, createdAt } of matches) {
      for (const term of details) {
        if (!contains(text, term)) failures.push(`${key}: missing ${term}`);
      }
      if (+createdAt !== Date.UTC(2026, 2, day)) failures.push(`${key}: wrong date`);
    }
  }
  return failures;
}
