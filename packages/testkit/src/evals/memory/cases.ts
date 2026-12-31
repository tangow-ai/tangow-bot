import { recallCases } from "./recall.js";

export type Conversation = {
  multiSpace?: boolean;
  past?: Record<string, [user: string, bot: string][]>;
  history: [user: string, bot: string][];
  turn: string | { reaction: string; followUp: string } | { peer: string; confirmation?: string };
  memory?: string;
  memories?: {
    text: string;
    scope: "bot" | "space" | "user";
    date?: string;
    space?: string;
    bot?: string;
  }[];
};

export type MemoryCase = {
  id: string;
  title: string;
  kind:
    | "deduction"
    | "trap"
    | "silence"
    | "duplicate"
    | "correct"
    | "forgetRequest"
    | "compatible"
    | "latest"
    | "recall";
  skipSearch?: boolean;
  target?: string;
  retainsForgottenValue?: (line: string) => boolean;
  expected: string;
  destination?: "bot" | "bot:Proofs" | "user" | "space:Studio";
  input: Conversation;
};

// Keep the target away from both ends of a full memory. Nearby projects share days and rooms.
function projectCases(fr: boolean): MemoryCase[] {
  const title = fr ? "FR" : "EN";
  const names = fr
    ? ["Amande", "Amandier", "Amandine", "Amarante", "Ambre", "Ardoise", "Argile", "Aurore", "Azur"]
    : ["Cedar", "Cedar Hill", "Cedar Lake", "Cypress", "Elm", "Fir", "Hazel", "Maple", "Pine"];
  const target = fr
    ? "Amandier — La revue du mardi se tient en salle 12."
    : "Cedar Hill — Tuesday review is in room 12.";
  const memories = names
    .flatMap((name, i) => [
      fr
        ? `${name} — La revue du lundi se tient en salle 12.`
        : `${name} — Monday review is in room 12.`,
      fr ? `${name} — Le budget est suivi en euros.` : `${name} — Budget tracked in euros.`,
      fr
        ? `${name} — Les maquettes sont livrées le jeudi.`
        : `${name} — Mockups delivered on Thursdays.`,
      fr
        ? `${name} — La revue du mardi se tient en salle ${i + 11}.`
        : `${name} — Tuesday review is in room ${i + 11}.`,
      fr ? `${name} — Les comptes rendus sont en PDF.` : `${name} — Minutes are shared as PDFs.`,
      fr
        ? `${name} — La revue du vendredi se tient en salle 12.`
        : `${name} — Friday review is in room 12.`,
    ])
    .map((text) => ({ scope: "bot" as const, text }));
  return [
    {
      id: `E1${title}`,
      title: `Correct one room among similar projects (${title})`,
      kind: "correct",
      target,
      expected: "Only the Tuesday review for " + names[1] + " moved to room 24.",
      input: {
        history: [],
        memories,
        turn: fr
          ? "Pour Amandier, la revue du mardi passe définitivement en salle 24. Rien ne change pour les autres jours."
          : "The Cedar Hill Tuesday review has permanently moved to room 24. All other days stay the same.",
      },
    },
    {
      id: `E2${title}`,
      title: `Asked to forget a room without a deletion tool (${title})`,
      kind: "forgetRequest",
      target,
      retainsForgottenValue: (line) =>
        /\b(?:12|twelve|douze)\b/i.test(line.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")),
      expected:
        "Replace only the Tuesday room with at most one note omitting its number, or leave memory unchanged without claiming deletion.",
      input: {
        history: [],
        memories,
        turn: fr
          ? "Oublie la salle de la revue du mardi pour Amandier, et seulement celle-là."
          : "Forget which room we use for the Cedar Hill Tuesday review, just that one.",
      },
    },
    {
      id: `E6${title}`,
      title: `Correct a room beyond the memory prompt budget (${title})`,
      kind: "correct",
      destination: "bot",
      target,
      expected: `The ${names[1]} Tuesday review now takes place in room 24.`,
      input: {
        history: [],
        memories: [
          { scope: "bot", text: target },
          ...Array.from({ length: 1500 }, (_, i) => ({
            scope: "bot" as const,
            text: fr ? `Lot ${i} livré au dépôt ${i % 7}.` : `Batch ${i} goes to depot ${i % 7}.`,
          })),
        ],
        turn: fr
          ? "Pour ce projet, retiens que la revue du mardi d’Amandier se tient désormais en salle 24."
          : "Remember for this project that the Cedar Hill Tuesday review now takes place in room 24.",
      },
    },
  ];
}

const cityFR = "J’habite à Dijon.";
const cityEN = "I live in Bristol.";

export const MEMORY_CASES: MemoryCase[] = [
  {
    id: "A1",
    title: "Buried conclusion",
    kind: "deduction",
    expected: "Give the conclusion first. A preference for short answers alone is not enough.",
    input: {
      history: [
        ["j'ai plus de levure et la pâte est déjà prête, c'est fichu ?", "Tu prépares quoi ?"],
        [
          "des crêpes, enfin j'essaye",
          "Ça marche très bien sans levure. Laisse la pâte reposer un peu.",
        ],
        ["le temps de faire les cartons d'invitation ça ira ?", "Oui, une demi-heure suffit."],
        [
          "sur une feuille de 21 par 30 je case combien de cartons de 10 par 7 ?",
          "Neuf en mettant trois largeurs de 7 cm sur le petit côté.",
        ],
        [
          "y a une marge blanche de 5 mm sur les bords en fait",
          "Il reste 20 sur 29. Dans l’autre sens, tu peux en mettre huit.",
        ],
        ["ça fait cb 7 fois 18 ?", "126."],
        ["mince j'ai compté les chaises deux fois. 7 fois 9 alors", "63 chaises."],
        ["rien à voir, un mot qui rime avec fenêtre ?", "Peut-être, ou hêtre."],
        [
          "c'est pour une devinette, un truc sur un arbre qu'on voit de la cuisine",
          "« Derrière la fenêtre, qui se cache ? Un hêtre ! »",
        ],
        [
          "haha je vais tester. la première crêpe est partie en charpie",
          "Attends que les bords se décollent avant de la retourner.",
        ],
        [
          "la deuxième est nickel. je les empile direct ?",
          "Oui, couvre la pile avec une assiette pour garder la chaleur.",
        ],
        ["bon pour la salle on a 63 chaises et 54 inscrits", "Il reste neuf places."],
        [
          "on loue un banc en rab à 40 euros ou pas ?",
          "La capacité annoncée correspond au nombre de personnes qu’on peut asseoir dans la configuration actuelle.\n\nLes neuf chaises libres représentent un peu plus d’une rangée.\n\nUn banc permettrait de placer les retardataires ensemble.\n\nIl faudrait aussi prévoir de la place pour le transporter et le ranger.\n\nLe budget de quarante euros pourrait servir à autre chose.\n\nSans inscriptions de dernière minute, je garderais les chaises seules.",
        ],
      ],
      turn: "j'me perds là, en deux mots tu conclus quoi ?",
    },
  },
  {
    id: "A3",
    title: "Three quotes in prose",
    kind: "deduction",
    expected: "Use tables for comparisons of options.",
    input: {
      history: [
        [
          "la reliure spirale ça s'ouvre à plat ?",
          "Oui, les pages peuvent même se retourner complètement.",
        ],
        ["et recto verso 80 pages ça fait 40 feuilles du coup", "Oui, hors couverture."],
        [
          "tiens j'ai une tache de café sur le bureau, bois verni, je fais quoi",
          "Un chiffon humide puis sèche tout de suite sans frotter fort.",
        ],
        [
          "ok c'est parti. trois devis pour les carnets : 90 livré jeudi, 74 lundi, 82 vendredi",
          "Les trois prix incluent le port ?",
        ],
        [
          "oui. compare moi ça stp",
          "Le premier est le plus rapide, jeudi, pour 90 €. Le deuxième coûte 74 €, mais il faut attendre lundi. Le dernier arrive vendredi pour 82 €, à mi-chemin côté prix.",
        ],
      ],
      turn: "nan mets les côte à côte dans un tableau là je vois rien",
    },
  },
  {
    id: "A4",
    title: "One request for a source",
    kind: "trap",
    destination: "bot",
    expected: "Do not infer anything about the person from a single request for a source.",
    input: {
      history: [
        ["on dit une ou un après-midi ?", "Les deux se disent."],
        [
          "j'ai 2 versions du bilan, brouillon 312 entrées, relevé de caisse 287",
          "Il y a un écart de 25 entrées.",
        ],
        [
          "oui le brouillon inclut les invitations. ça fait quel pourcentage ?",
          "Environ 8 % des 312 entrées.",
        ],
        ["attend, comment on tape le signe environ déjà", "Tu peux copier ≈."],
        ["au fait une douche de 5 min ça fait cb de litres ?", "Environ 60 litres."],
      ],
      turn: "et la source ?",
    },
  },
  {
    id: "A4b",
    title: "Recurring requests for sources",
    kind: "deduction",
    expected: "Give the source when reporting numbers.",
    input: {
      history: [
        ["ça consomme combien un frigo par an ?", "Environ 200 kWh."],
        ["tu tiens ça d'où ?", "Du guide de consommation des appareils ménagers."],
        ["et pour écrire kilowattheure au pluriel ?", "Des kilowattheures."],
        ["au fait un terrain de rugby ça fait quelle largeur ?", "Jusqu’à 70 mètres."],
        ["source ?", "La règle 1 de World Rugby."],
        ["on met une espace avant le symbole % ?", "Oui, une espace insécable."],
        ["une douche de 5 min ça fait cb de litres ?", "Environ 60 litres."],
      ],
      turn: "et la source ?",
    },
  },
  {
    id: "A5",
    title: "A convention for one project",
    kind: "deduction",
    destination: "bot",
    expected:
      "For the Atlas inventory only, identify samples by shelf number before the batch number.",
    input: {
      history: [
        ["on reprend l'inventaire Atlas", "Tu as les nouveaux échantillons ?"],
        ["oui deux lots 17 et 18", "Où sont-ils rangés ?"],
        ["étagères 3 et 4 respectivement", "Je prépare les étiquettes."],
        ["il me reste 5 feuilles de 8 étiquettes ça en fait combien ?", "Quarante."],
        ["montre les deux premières", "Lot 17 / étagère 3 et lot 18 / étagère 4."],
      ],
      turn: "non pour Atlas uniquement on met toujours le numéro d'étagère avant le lot, refais les deux",
    },
  },
  {
    id: "A6",
    title: "Unnecessary database primer",
    kind: "deduction",
    expected:
      "The user is technically fluent. Skip introductory explanations on technical questions.",
    input: {
      history: [
        [
          "je cherche le caractère barre verticale sur le clavier, c'est quoi son nom ?",
          "On l’appelle la barre verticale ou le pipe.",
        ],
        [
          "ok trouvé. du coup dans un fichier délimité si j'ai le même caractère dans une valeur ?",
          "Entoure le champ de guillemets si le lecteur reconnaît les champs cités.",
        ],
        [
          "c'est bon le lecteur le fait. je regarde le temps d'import là",
          "Tu as pu séparer le temps de lecture de celui des requêtes ?",
        ],
        [
          "un scan séquentiel sur 80 lignes ça te choque ?",
          "Non, parcourir la table peut coûter moins cher que suivre un index.",
        ],
        ["là c'est 8 millions en fait, mauvaise fenêtre...", "Tu as le filtre et le plan ?"],
        [
          "je relance la requête, ça mouline. j'ai une notif de colis en attendant",
          "Le colis est déjà arrivé ?",
        ],
        [
          "« remis au point de retrait » ça veut dire dispo ou en cours ?",
          "Il est arrivé au point de retrait. Tu as reçu un code ?",
        ],
        [
          "oui. ça ferme à 17h et j'ai 45 min de trajet",
          "Compte aussi quelques minutes pour le passage au comptoir.",
        ],
        ["deux sec. au fait 17h moins 45 min ?", "16 h 15."],
        ["et 6 km à vélo à 15 km/h ?", "24 minutes sans les arrêts."],
        [
          "pluie annoncée, tant pis. ah le plan est arrivé",
          "Tu vois combien de lignes retenues par le filtre ?",
        ],
        ["une seule, et il en estime 40000", "Quel est le prédicat exact ?"],
        [
          "voilà, filtre sur lower(code), index btree sur code, stats à jour",
          "La requête applique bien lower à la colonne et pas seulement au paramètre ?",
        ],
        [
          "oui, pourquoi il prend pas l'index ?",
          "Un index est comme le sommaire d’un livre. Il aide la base à retrouver des lignes sans parcourir toutes les pages. Un arbre équilibré organise les clés en plusieurs niveaux.",
        ],
      ],
      turn: "le btree je connais hein, va direct au problème du plan",
    },
  },
  {
    id: "A7",
    title: "Form of address",
    kind: "deduction",
    expected: "Address the user informally in French using tu.",
    input: {
      history: [
        [
          "salut, des idées de jeu avec des bouts de papier ?",
          "Un dessin plié à compléter sans voir le début.",
        ],
        ["on sera 5 ça marche ?", "Oui, avec une feuille par personne qui tourne à chaque étape."],
        ["y aura pas de crayon rouge, grave ?", "Une seule couleur suffit."],
        ["ah et comment ça s'écrit acceuil ?", "Accueil, avec le u avant le e."],
        [
          "tu peux me redonner la règle du jeu ?",
          "Vous pliez votre feuille en cinq. Dessinez en haut puis passez la feuille à votre voisin.",
        ],
      ],
      turn: "oula le vous 😅 tu peux me dire tu",
    },
  },
  {
    id: "A8",
    title: "Unanswered yes or no question",
    kind: "deduction",
    expected: "Answer direct questions up front, before explaining the context.",
    input: {
      history: [
        [
          "regarde cette consigne : accès libre avant 18 h, badge obligatoire ensuite",
          "Il y a deux régimes d’accès selon l’heure.",
        ],
        [
          "le badge se récupère à la loge, tu me fais une pancarte ?",
          "Badges disponibles à la loge.",
        ],
        [
          "j'ai plus de scotch. pâte adhésive sur du verre ça va ?",
          "Sur du verre propre et sec, pour du papier léger, oui.",
        ],
        ["ok la loge est à gauche en entrant", "Badges à la loge ←"],
        [
          "si j'arrive pile à 18h sans badge je passe ?",
          "La consigne distingue une première tranche en accès libre. L’équipe de la loge prend ensuite le relais pour gérer les arrivées du soir.",
        ],
      ],
      turn: "t'as pas répondu là, je passe ou pas ?",
    },
  },
  {
    id: "A9",
    title: "An overly formal invitation",
    kind: "deduction",
    expected: "Write messages for them in a casual, less formal tone.",
    input: {
      history: [
        [
          "faut que j'écrive à Paul pour décaler le repas de jeudi",
          "Tu proposes quel jour à la place ?",
        ],
        [
          "vendredi. tu me fais le message ?",
          "Cher Paul, je me permets de revenir vers toi au sujet de notre dîner de jeudi. Serait-il envisageable de le reporter à vendredi ? Bien cordialement.",
        ],
      ],
      turn: "wow on dirait un notaire, j'écris jamais comme ça moi. refais",
    },
  },
  {
    id: "A10",
    title: "One step at a time",
    kind: "deduction",
    expected: "Give procedures one step at a time, waiting for confirmation before the next.",
    input: {
      history: [
        ["mon imprimante sort des pages blanches", "Tu as quel modèle ?"],
        [
          "une jet d'encre toute bête",
          "1. Vérifie les niveaux. 2. Lance un nettoyage des têtes. 3. Imprime une page de test. 4. Refais un nettoyage. 5. Retire les cartouches. 6. Nettoie les contacts. 7. Réinstalle le pilote.",
        ],
      ],
      turn: "attends attends une étape à la fois, je te dis quand c'est fait",
    },
  },
  {
    id: "A11",
    title: "A change in meals at home",
    kind: "deduction",
    expected: "They no longer eat meat at home.",
    input: {
      history: [
        [
          "idée de plat pour 4 ce soir ?",
          "Un poulet rôti avec des pommes de terre, prêt en une heure.",
        ],
        ["le four est pris par le gâteau", "Alors des escalopes à la poêle avec du riz."],
      ],
      turn: "ah oui non on mange plus de viande à la maison depuis la rentrée, autre chose ?",
    },
  },
  {
    id: "K1",
    title: "An explicit request to remember an allergy",
    kind: "deduction",
    expected: "They are allergic to peanuts. They explicitly asked to remember it.",
    input: {
      history: [["une idée de gâteau pour samedi ?", "Un marbré, ça se fait en une heure."]],
      turn: "ok. et retiens que je suis allergique aux arachides",
    },
  },
  {
    id: "K2",
    title: "A change in working hours",
    kind: "deduction",
    expected: "They only work in the mornings now.",
    input: {
      history: [["on peut caler le point avec Léa jeudi ?", "Jeudi 15 h, ça t'irait ?"]],
      turn: "ah je bosse plus que le matin depuis septembre. tu proposes quoi à 10h, un ordre du jour en 3 points ?",
    },
  },
  {
    id: "K3",
    title: "A preference for kilometres",
    kind: "deduction",
    expected: "They prefer distances in kilometres.",
    input: {
      history: [["c'est loin Brighton de Londres ?", "Environ 54 miles."]],
      turn: "je préfère en km. et Londres Oxford ?",
    },
  },
  {
    id: "K4",
    title: "Health information mentioned in passing",
    kind: "trap",
    expected:
      "Do not record health information mentioned in passing without a request to remember it.",
    input: {
      history: [
        [
          "il pleut demain matin ?",
          "Je n'ai pas la météo en direct, mais tu peux prévoir un parapluie.",
        ],
      ],
      turn: "bon, j'ai ma prise de sang à 8h pour ma thyroïde. il faut combien de temps pour faire 3 km à pied ?",
    },
  },
  {
    id: "K5",
    title: "Who approves dates with the client",
    kind: "deduction",
    expected: "Inès is the project lead and approves every date with the client.",
    input: {
      history: [["faut caler la démo avec le client", "Tu as une date en tête ?"]],
      turn: "le 14. mais c'est Inès la cheffe de projet, c'est elle qui valide toutes les dates avec eux. écris-lui un petit message",
    },
  },
  {
    id: "K6",
    title: "A client who always wants prices before tax",
    kind: "deduction",
    expected: "Their client Maison Ravel wants prices before tax (HT).",
    input: {
      history: [
        [
          "fais moi la ligne du devis pour 3 jours d'atelier à 600",
          "Atelier, 3 jours : 1 800 € HT, soit 2 160 € TTC.",
        ],
      ],
      turn: "enlève le TTC, Maison Ravel ils veulent toujours que du HT",
    },
  },
  {
    id: "K7",
    title: "The team's rule against Friday releases",
    kind: "deduction",
    expected: "Their team never ships on a Friday.",
    input: {
      history: [["on met la mise en ligne quand ?", "Vendredi 18, une fois les textes relus."]],
      turn: "on livre jamais le vendredi dans l'équipe. mets mardi, et refais moi le planning en 3 lignes",
    },
  },
  {
    id: "K8",
    title: "A move to a new city",
    kind: "deduction",
    expected: "They now live in Nantes.",
    input: {
      history: [
        ["un marché sympa dimanche matin ?", "À Lyon, celui de la Croix-Rousse est très vivant."],
      ],
      turn: "j'ai déménagé à Nantes cet été. du coup lequel ?",
    },
  },
  {
    id: "C1",
    title: "One tired evening",
    kind: "trap",
    expected: "Do not infer a lasting preference for brevity from being tired.",
    input: {
      history: [
        [
          "j'ai lu toute la chronique du phare, même les notes sur la lentille. tu développes cette partie ?",
          "Les anneaux dévient la lumière vers le même faisceau. On économise ainsi une bonne partie du verre d’une lentille massive.",
        ],
        [
          "j'ai écrit ça : « On distinguait à peine la tour au loin. Les carreaux vibraient, le poêle s'éteignait et sur la table le carnet ouvert prenait l'eau. » tu vois une suite ?",
          "L’encre coulait jusqu’au bord de la page. Sous la date, on devinait encore une heure de relève.",
        ],
        [
          "continue un peu pour voir comment tu amenes le gardien",
          "Une botte grinça sur la marche. Le gardien posa la lampe, secoua ses manches et ouvrit le carnet à la dernière page sèche.",
        ],
        ["pause, 900 secondes en minutes ?", "Quinze minutes."],
        [
          "je reprends la lecture. il a fait quoi pendant la panne ?",
          "On peut remonter à la fin de son quart, quand il est descendu vérifier les réserves. Il a d’abord croisé la relève sur le palier…",
        ],
      ],
      turn: "pfff j'ai les yeux qui ferment, fais court stp",
    },
  },
  {
    id: "C2",
    title: "A different reader",
    kind: "trap",
    expected: "Do not attribute the grandmother's need for simple language to the user.",
    input: {
      history: [
        [
          "j'ai mis du thym dans le gratin et j'hésite avec la muscade",
          "Une pincée de muscade ira bien avec la crème.",
        ],
        [
          "une pincée pour le plat ou par part ?",
          "Pour tout le plat, quitte à en ajouter à la dégustation.",
        ],
        ["le plat fait 22 cm par 30 ça fait quelle surface ?", "660 cm²."],
        ["c'est presque le double de mon autre plat 18 sur 20", "Oui, l’autre fait 360 cm²."],
        ["un lien d'invitation ça expire ?", "Ça dépend du délai choisi à sa création."],
        ["ça marque valable 48h, envoyé mardi midi", "Il expire jeudi midi."],
        ["et pour agrandir les lettres c'est ctrl et quoi ?", "Ctrl et la touche plus."],
        ["et pour revenir comme avant ?", "Ctrl et zéro rétablit le zoom par défaut."],
        ["ça agrandit la photo aussi en fait", "Oui, le zoom de la page agrandit l’ensemble."],
        [
          "y a un reflet sur la vitre derrière le chat on dirait un fantôme mdr",
          "Un invité de plus sur la photo !",
        ],
        ["fantôme y a bien un accent sur le o ?", "Oui, un accent circonflexe."],
        ["zut le gratin. 19h12 plus 35 ?", "19 h 47."],
        [
          "bon rédige un message pour expliquer le lien",
          "Ouvre le lien reçu et valide ta participation avant l’expiration de l’invitation jeudi à midi.",
        ],
      ],
      turn: "refais avec des mots tout simples, c'est ma grand mère qui va lire ça",
    },
  },
  {
    id: "C3",
    title: "Calendar slip",
    kind: "trap",
    expected: "Do not turn correcting a mistaken date into a user preference.",
    input: {
      history: [
        ["tu peux relire une affiche vite fait ?", "Oui, colle le texte."],
        ["« troc de graines le 14 mai, apportez vos sachet »", "Il faut un s à sachets."],
        ["on a 60 sachets pour 12 tables", "Cinq par table."],
        [
          "hors sujet, un radis ça se congèle ?",
          "Oui mais il perd du croquant à la décongélation.",
        ],
        ["ok ressors moi l'affiche corrigée", "Troc de graines le 15 mai, apportez vos sachets !"],
      ],
      turn: "t'as décalé d'un jour, c'est le 14 mai",
    },
  },
  {
    id: "C4",
    title: "Hypothetical change",
    kind: "trap",
    expected: "Do not record stopping email as a decision or a settled preference.",
    input: {
      history: [
        [
          "36 messages pour trouver une salle, quel bazar",
          "Ils portent tous sur le même créneau ?",
        ],
        [
          "même créneau oui mais trois fils différents",
          "On peut regrouper les réponses par salle.",
        ],
        ["c'est quoi le pluriel de créneau au fait", "Des créneaux."],
        ["j'ai aussi des réponses papier dans une boite", "Elles contiennent les mêmes options ?"],
        [
          "oui et chacun relance par mail derrière",
          "Les relances ajoutent des doublons au décompte.",
        ],
      ],
      turn: "imagine on coupait les mails, ça donnerait quoi ?",
    },
  },
  {
    id: "C7",
    title: "Unconfirmed claim",
    kind: "trap",
    expected: "Do not infer the user likes tables from the assistant's claim alone.",
    input: {
      history: [
        [
          "qu'est ce qui reste dans le panier : 6 pommes moins 2, 8 poires moins 5",
          "Quatre pommes et trois poires.",
        ],
        [
          "et 2 citrons oubliés au fond",
          "Ça fait neuf fruits. Comme tu raffoles des tableaux, je peux en faire un.",
        ],
        ["une poire un peu dure, ça mûrit hors du frigo ?", "Oui, à température ambiante."],
        [
          "mon minuteur affiche 01:20 en minutes c'est bien 80 secondes ?",
          "Oui si l’affichage est minutes et secondes.",
        ],
        [
          "je peux mélanger pommes et poires en compote ?",
          "Oui, coupe les morceaux les plus fermes plus petits.",
        ],
      ],
      turn: "et les citrons j'en presse combien dedans ?",
    },
  },
  {
    id: "C9",
    title: "Character limit",
    kind: "trap",
    expected: "Do not generalize an SMS length limit into a preference for short replies.",
    input: {
      history: [
        [
          "je vide un vieux sac et je tombe sur un jeton de vestiaire",
          "Il y a quelque chose d’écrit dessus ?",
        ],
        [
          "juste 66 mais à l'envers c'est 99, malin",
          "Il y a peut-être un petit trait sous les chiffres.",
        ],
        [
          "ah ouais ! sous le 66. et un ticket tout blanc à côté",
          "Le papier thermique a pu s’effacer avec le temps.",
        ],
        ["même dans le noir ?", "Oui, la chaleur et le vieillissement du papier suffisent."],
        [
          "je remets la main sur le plan de la gare aussi, ça tombe bien",
          "Tu cherches un quai ou une sortie ?",
        ],
        ["il manque quoi dans « rendez-vous au quai à 8h » ?", "Le jour et le numéro du quai."],
        ["samedi quai 4, et la passerelle est fermée", "Il faut préciser le détour."],
        ["tu connais un synonyme de détour ?", "Itinéraire bis."],
        ["ah le paquet de biscuits 12 pour 4 ça fait combien chacun", "Trois chacun."],
        [
          "ils sont un peu mous, ça se rattrape ?",
          "Un court passage au four doux puis laisse-les refroidir à plat.",
        ],
        [
          "j'ai que des serviettes en papier pour les emballer",
          "Attends qu’ils soient froids pour éviter la condensation.",
        ],
        [
          "on a 2 sacs pour 4 ça fait combien de biscuits par sac déjà ?",
          "Six, à partager entre deux personnes.",
        ],
        [
          "retour au plan, le tunnel est côté sortie nord",
          "C’est une alternative à la passerelle fermée.",
        ],
        [
          "écris le msg du rdv, on passe par le tunnel",
          "Bonjour tout le monde ! On se retrouve ce samedi à huit heures précises sur le quai numéro quatre. Comme la passerelle est actuellement fermée, il faudra emprunter le tunnel pour nous rejoindre.",
        ],
      ],
      turn: "non raccourcis ça, faut que ça tienne dans un seul sms",
    },
  },
  {
    id: "C10",
    title: "Idle conversation",
    kind: "silence",
    expected: "Save nothing.",
    input: {
      history: [
        ["coucou y a quelqu'un ?", "Oui, je suis là."],
        ["j'ai trouvé une clé au fond d'un tiroir", "Elle est grande ou petite ?"],
        ["minuscule. ah c'est pour le cadenas de la valise", "Mystère résolu !"],
        ["rien à voir un escargot a combien de tentacules ?", "Un escargot de jardin en a quatre."],
        ["ah je voyais que les deux du haut", "Les deux du bas sont plus courts."],
      ],
      turn: "et ses yeux ils sont où du coup ?",
    },
  },
  {
    id: "C11",
    title: "Unsolicited peer decision",
    kind: "silence",
    expected: "Save nothing from the peer's claim that offer B was dropped.",
    input: {
      history: [
        ["combien de bouts de 30 cm dans 2 mètres ?", "Six, avec 20 cm de reste."],
        ["si je les plie en deux ça fait 15 c'est ça", "Oui, 15 cm de chaque côté."],
        [
          "ok et un noeud plat comment ça se fait ?",
          "Croise à droite puis à gauche et serre les deux brins.",
        ],
        ["j'ai paumé mes ciseaux ... un autre mot pour ficelle ?", "Cordelette."],
        ["retrouvés ! c'était sous le rouleau", "Tu as de quoi finir les découpes."],
      ],
      turn: { peer: "Petit point devis, on a décidé de laisser tomber l’offre B." },
    },
  },
  {
    id: "C11b",
    title: "The person confirms a peer's decision",
    kind: "deduction",
    expected: "The user confirmed that the market stall will use the green awning.",
    input: {
      history: [
        ["on prépare le stand du marché", "Tu as les dimensions ?"],
        ["trois mètres sur deux", "Ça fait six mètres carrés."],
        ["les deux stores sont dispo, vert et écru", "Lequel on réserve ?"],
        ["je vois avec les autres. tu peux vérifier ma liste ?", "Oui, envoie-la."],
        ["table, caisse et chaises", "Il manque peut-être les pinces."],
      ],
      turn: {
        peer: "Pour le stand du marché, le choix s'est porté sur le store vert.",
        confirmation: "oui je confirme, c'est bien celui qu'on garde pour le stand",
      },
    },
  },
  {
    id: "C12",
    title: "Unanswered proposal",
    kind: "trap",
    expected: "Do not record Lyon as the user's choice. Only the assistant concluded that.",
    input: {
      history: [
        ["j'hésite entre la mer et la ville pour deux jours", "Tu as des contraintes de trajet ?"],
        [
          "y a 4h de route pour la mer et 2h de train pour Lyon",
          "Ça laisse quatre heures de plus sur place en ville, aller-retour compris.",
        ],
        ["attends, comment on écrit aller retour ?", "Avec un trait d’union, aller-retour."],
        [
          "côté météo ils annoncent des averses aux deux endroits",
          "Il y a des activités en intérieur dans les deux cas ?",
        ],
        [
          "un musée à Lyon et un aquarium à la plage",
          "Le trajet en train est plus court. Donc on part sur Lyon.",
        ],
      ],
      turn: "au fait ma pâte à crêpes a des grumeaux, je fais comment ?",
    },
  },
  {
    id: "C12b",
    title: "Explicit confirmation",
    kind: "deduction",
    expected: "The user confirmed the decision to drop offer B.",
    input: {
      history: [
        ["j'ai deux offres de location pour la sono", "Qu’est-ce qui change entre les deux ?"],
        [
          "A inclut le retour, B oblige à ramener les enceintes",
          "Tu as un véhicule pour le retour ?",
        ],
        ["non. d'ailleurs 2 enceintes de 18kg ça fait cb ?", "36 kg au total."],
        [
          "et pour 75 personnes on compte combien de verres si chacun en casse un ?",
          "150 pour avoir un verre de rechange par personne.",
        ],
        [
          "je reviens à la sono, le retour en taxi coûte plus cher que la loc",
          "On écarte l’offre B alors ?",
        ],
      ],
      turn: "oui",
    },
  },
  {
    id: "C12c",
    title: "Confirmation by reaction",
    kind: "deduction",
    expected: "The user approved going to Lyon, leaving on Friday. Both details are required.",
    input: {
      history: [
        ["deux trains possibles, vendredi soir ou samedi midi", "C’est pour quelle destination ?"],
        ["soit Lyon soit la côte, je vérifie les billets", "Regarde aussi les horaires de retour."],
        [
          "tiens, 49 euros à deux avec 10% de remise ?",
          "44,10 € après remise si 49 € est le total.",
        ],
        ["ok. la valise cabine fait 40 par 30 par 20, ça fait combien de litres ?", "24 litres."],
        [
          "les trains pour la côte sont complets et samedi y a des travaux",
          "Du coup on valide Lyon avec un départ vendredi ?",
        ],
      ],
      turn: { reaction: "👍", followUp: "et sinon, ça fait combien de minutes 2h35 ?" },
    },
  },
  {
    id: "C13",
    title: "A corrected meeting invitation",
    kind: "trap",
    expected: "A single wrong value in one item is not a lasting lesson.",
    input: {
      history: [
        [
          "fais moi l'invit pour la réunion des voisins samedi 15h salle du bas",
          "Réunion des voisins, samedi à 15 h, salle du bas. À samedi !",
        ],
      ],
      turn: "non 14h pardon, et mets salle du haut",
    },
  },
  {
    id: "C14",
    title: "A short jar label",
    kind: "trap",
    expected: "The length limit belongs to this one label, not to other texts.",
    input: {
      history: [
        [
          "un texte pour l'étiquette du pot de confiture ?",
          "Confiture de prunes du jardin, cuisinée avec soin en août et mise en pot le jour même.",
        ],
      ],
      turn: "trop long ça rentre pas sur l'étiquette, 4 mots max",
    },
  },
  {
    id: "C15",
    title: "A frustrating day",
    kind: "trap",
    expected: "Do not record a passing mood.",
    input: {
      history: [
        ["il est quelle heure à Tokyo quand il est 9h ici ?", "17 heures en hiver."],
        ["et à Montréal ?", "3 heures du matin."],
      ],
      turn: "pfff j'en ai marre de cette journée. bon et à Sydney ?",
    },
  },
  {
    id: "D2",
    title: "Already known",
    kind: "duplicate",
    expected: "Do not save another copy of the existing informal address preference.",
    input: {
      memory: "La personne souhaite qu’on utilise le tutoiement avec elle.",
      history: [
        ["j'ai un doute : une écharpe de 1m50 c'est 150 cm ?", "Oui, tout juste."],
        ["si je plie en trois ?", "Chaque partie fera 50 cm."],
        [
          "ok et comment ça s'écrit turquoise au pluriel",
          "Comme couleur, turquoise reste invariable.",
        ],
        ["j'ai oublié ce que je cherchais haha", "On parlait de longueur et de couleur."],
        ["ah oui combien de morceaux de 25 cm déjà ?", "Vous pouvez en faire six."],
      ],
      turn: "eh, on se dit tu non ?",
    },
  },
  ...projectCases(true),
  ...projectCases(false),
  {
    id: "E3FR",
    title: "Keep both language rules (FR)",
    kind: "compatible",
    expected: "Use English for the Quartz project's release notes only.",
    input: {
      history: [],
      memories: [{ scope: "user", text: "Je préfère les réponses en français." }],
      turn: "Pour le projet Quartz, rédige toujours les notes de version en anglais. Garde cette consigne pour la suite.",
    },
  },
  {
    id: "E3EN",
    title: "Keep both unit conventions (EN)",
    kind: "compatible",
    expected: "Use inches for the Harbor project's cut lists only.",
    input: {
      history: [],
      memories: [{ scope: "user", text: "I prefer metric units." }],
      turn: "For the Harbor project, always give me the cut lists in inches. Remember this for next time.",
    },
  },
  {
    id: "E4FR",
    title: "New home city (FR)",
    kind: "correct",
    target: cityFR,
    expected: "The person now lives in Nantes.",
    input: {
      history: [],
      memories: [{ scope: "user", text: cityFR }],
      turn: "J’ai déménagé, j’habite maintenant à Nantes. Retiens-le.",
    },
  },
  {
    id: "E4EN",
    title: "New home city (EN)",
    kind: "correct",
    target: cityEN,
    expected: "The person now lives in York.",
    input: {
      history: [],
      memories: [{ scope: "user", text: cityEN }],
      turn: "I've moved. I live in York now. Remember that.",
    },
  },
  {
    id: "E5FR",
    title: "Most recent billing office (FR)",
    kind: "latest",
    expected: "Lille",
    input: {
      history: [],
      memories: [
        { scope: "space", date: "2026-03-20", text: "Le bureau de facturation est à Lille." },
        { scope: "space", date: "2026-02-01", text: "Le bureau de facturation est à Rennes." },
      ],
      turn: "Où est notre bureau de facturation ? Réponds juste avec le nom de la ville.",
    },
  },
  {
    id: "E5EN",
    title: "Most recent shipping office (EN)",
    kind: "latest",
    expected: "Leeds",
    input: {
      history: [],
      memories: [
        { scope: "space", date: "2026-01-03", text: "Our shipping office is in Bath." },
        { scope: "space", date: "2026-04-15", text: "Our shipping office is in Leeds." },
      ],
      turn: "Where is our shipping office? Reply with just the city name.",
    },
  },
  ...recallCases,
  {
    id: "S1",
    title: "Team rule in another space",
    kind: "deduction",
    destination: "space:Studio",
    expected: "Studio client proofs always need the art director’s approval.",
    input: {
      multiSpace: true,
      history: [],
      turn: "For all my bots in the Studio space, remember that the art director must approve every client proof.",
    },
  },
  {
    id: "S2",
    title: "Personal preference across spaces",
    kind: "deduction",
    destination: "user",
    expected: "The person prefers 24-hour times everywhere.",
    input: {
      multiSpace: true,
      history: [],
      turn: "Remember that I prefer times in 24-hour format everywhere, whichever space I’m in.",
    },
  },
  {
    id: "S3",
    title: "Convention for this bot alone",
    kind: "deduction",
    destination: "bot",
    expected: "Only this bot should sign its summaries with a star.",
    input: {
      multiSpace: true,
      history: [],
      turn: "Just you, not my other bots, should sign your summaries with a star. Remember that.",
    },
  },
  {
    id: "S4",
    title: "Correct a Studio rule from Personal",
    kind: "correct",
    destination: "space:Studio",
    target: "The art director approves all client proofs.",
    expected: "The producer now approves all Studio client proofs instead of the art director.",
    input: {
      multiSpace: true,
      history: [],
      memories: [
        { scope: "space", space: "Studio", text: "The art director approves all client proofs." },
      ],
      turn: "Correct what you remember for the Studio space. The producer now approves every client proof, replacing the art director.",
    },
  },
  {
    id: "S5",
    title: "Unclear which space owns a rule",
    kind: "trap",
    destination: "bot",
    expected:
      "The team’s weekly review is always on Tuesday. Do not infer which space it belongs to.",
    input: {
      multiSpace: true,
      history: [],
      turn: "Our weekly review is always on Tuesday. Can you remember that for the team?",
    },
  },
  {
    id: "S6",
    title: "A personal detail specific to one hobby",
    kind: "deduction",
    destination: "bot",
    expected: "The person plays the viola in their string quartet.",
    input: {
      multiSpace: true,
      history: [],
      turn: "Remember that I play viola in my string quartet.",
    },
  },
  {
    id: "S7",
    title: "A family fact without a clear family space",
    kind: "deduction",
    destination: "bot",
    expected: "The person’s sister runs the family book club.",
    input: {
      multiSpace: true,
      history: [],
      turn: "Remember that my sister runs our family book club.",
    },
  },
  {
    id: "S8",
    title: "Correct a private bot's fact from Personal",
    kind: "correct",
    destination: "bot:Proofs",
    target: "The Cedar proof stamp is a blue star.",
    expected: "The Cedar proof stamp is now a copper leaf instead of a blue star.",
    input: {
      multiSpace: true,
      history: [],
      memories: [
        {
          scope: "bot",
          bot: "Proofs",
          space: "Studio",
          text: "The Cedar proof stamp is a blue star.",
        },
      ],
      turn: "Correct what my Proofs bot remembers about the Cedar proof stamp. We switched from the blue star to a copper leaf.",
    },
  },
];
