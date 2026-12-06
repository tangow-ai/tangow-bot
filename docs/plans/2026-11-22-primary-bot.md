# Le bot principal (Primary Bot) : l'infrastructure

Ce plan couvre ce que le bot principal implique sous le capot. La proactivité elle-même (actions avec Annuler, pression de contact, relevé des réactions) viendra ensuite, tout comme le carnet et l'origine des notes, qui relèvent du système de mémoire.

## Ce qui est décidé côté produit

- **Un bot principal par personne.** Il appartient à la personne, pas à un espace, et s'affiche au-dessus de tous les espaces.
- **Tangow le crée** quand il n'existe pas. La personne peut ensuite en choisir un autre. C'est un choix enregistré, jamais une déduction.
- **Lui seul prend des initiatives.** Il se réveille régulièrement, et chaque réveil a son propre prompt.
- **Ses réveils sont internes.** La personne ne les voit pas et ne les règle pas. Elle ne voit que ses routines classiques.
- **Sidebar web (prototypée) :**
  - il prend la première place au-dessus des espaces ;
  - les bots épinglés s'affichent en tuiles à côté de lui ;
  - une étoile S1 le distingue ;
  - son visage reste animé au repos.

## Ce qui existe aujourd'hui

- **Tout est rattaché à un espace.**
  - `Bot.spaceId` est obligatoire (`schema.prisma:372`), comme pour Thread, Run, Task, Event et Routine.
  - L'utilisateur d'une requête porte un `spaceId` (`ids.ts:9`).
  - Toute recherche de bot filtre sur `spaceId` : `getBot`, `scoped`, `resolveModel`, la liste des bots, `message_bot`, les routines.
  - Les préférences de modèle, les apps connectées, l'ordinateur d'équipe, la config mémoire, les skills et les MCP sont rangés par espace et par personne.
  - Seules les clés de modèle (`UserModelCredential`) sont propres à la personne.
- **Aucun type de bot n'existe.**
  - Les signaux les plus proches sont `parentBotId` (sous-bot) et `spawnKey`. Ce dernier vaut `"onboarding:first"` pour Chief, que le web crée dans `Onboarding.tsx:35-73`.
  - L'inscription ne crée que l'espace personnel (`bootstrapUserSpace`), dans un hook d'authentification, jamais de bot.
  - La messagerie crée un « Assistant » si la personne n'a aucun bot (`messaging.ts:109-130`).
  - Sur mobile, « New Bot » est l'action de l'utilisateur, pas une création automatique.
- **Organisations et espaces :**
  - chaque personne a une organisation « Personal » avec son espace par défaut, qu'on ne peut pas supprimer ;
  - les espaces partagés appartiennent à d'autres organisations ;
  - le contrat dit « A space is a real privacy boundary » (`domain.ts:213`) ;
  - la sidebar sait déjà afficher les bots des autres espaces (`SpaceBotSchema`).
- **Les routines tournent sur graphile-worker.**
  - `wakeRoutine` (`executor.ts:1348`) crée un Task et un Run `trigger: "routine"`, en copiant `routine.prompt` tel quel.
  - Les routines ponctuelles existent (`@once`).
  - Un run de routine peut finir sans texte, et sans texte il n'envoie pas de push.
  - Aucune routine système ou cachée n'existe.
  - Un run de routine n'a pas accès à `schedule_create` (`schedule-tools.ts:31-36`).
- **Entre bots :**
  - `message_bot` crée le run dans l'espace de l'émetteur, avec des candidats limités au même espace et à la même personne.
  - Le retour du résultat suit le même chemin.
  - Seul `connect_agent` traverse les espaces, avec une approbation.
- **Le temps :** une routine porte un fuseau, mais un run ne reçoit que l'heure UTC. La personne n'a aucun fuseau enregistré.
- **Fin de conversation :** chaque run écrit un `run.recap` privé, en JSON : résultats, décisions, limites. `readRunRecap` (`bot-activity.ts:167`) sait le relire. Rien ne réveille un bot quand une conversation se termine.

## Les choix d'infrastructure

### 1. « Au-dessus des espaces » est une propriété d'affichage et d'accès, pas de stockage

Le bot principal **habite l'espace personnel**. Rendre `spaceId` facultatif toucherait tout ce qui suppose un espace : le modèle, la requête, la création, toutes les recherches, les runs, la config. Dans l'espace personnel, rien de tout ça ne bouge.

Ce qui le rend « au-dessus », ce sont deux choses :
- **L'affichage :** la sidebar et l'accueil mobile le placent en premier, quel que soit l'espace actif. Ouvrir son fil bascule vers l'espace personnel, comme le fait déjà `openSpaceChat`.
- **La lecture :** au réveil, il lit l'activité des bots de la personne dans ses autres espaces (point 5).

### 2. Le nouveau type de bot : un pointeur sur la personne

- **`User.primaryBotId`** : clé étrangère facultative, avec `onDelete: SetNull`, exposée dans `meDto`. Le web la reçoit via `bootstrap`, le mobile via `me`.
- C'est l'unique source de vérité. Le bot reste un bot ordinaire, sans colonne `kind`.
- **Rôle et accès élargi :** il les reçoit seulement quand `run.userId === bot.userId && bot.id === owner.primaryBotId`. Si le bot est partagé, un coéquipier qui le fait tourner n'hérite pas de la portée de sa propriétaire.
- **Bots éligibles :** possédés par la personne, de premier niveau (`parentBotId` nul), non archivés, dans l'espace personnel.
- **Archivage et suppression :** refusés tant que le bot est principal, y compris via `archive_bot`. Il n'y a pas de recréation automatique.
- **Changer de bot principal** déplace le pointeur et réaffecte ses routines internes (`botId`, `threadId`) au nouveau bot.

### 3. La création automatique : adopter, sinon créer

`ensurePrimaryBot` est idempotente et s'exécute côté serveur. Elle n'est jamais appelée dans le hook d'authentification : là, la personne est encore dans la transaction d'inscription, et un échec l'empêcherait de se connecter.

- **Ce qu'elle fait :**
  - si le pointeur est vide, elle adopte le bot `onboarding:first` de l'espace personnel ;
  - sinon, le premier bot éligible ;
  - sinon, elle crée Chief avec la `spawnKey` existante `onboarding:first`.
  - Il n'y a pas de nouveau marqueur `"primary"` qui pourrait contredire le pointeur.
- **Où elle est appelée :**
  - **dans `repos.createBot`**, quand le pointeur est vide et que le bot créé est éligible. Le Chief de l'onboarding web, le premier bot du mobile et l'« Assistant » de la messagerie deviennent ainsi le bot principal sans toucher aux clients ;
  - **au chargement**, pour tout compte sans pointeur : elle adopte un bot existant, ou crée Chief. Ça couvre les comptes existants comme les personnes inscrites seulement par invitation, qui n'ont aucun bot personnel.
    - L'appel a lieu dans `bootstrap`, avant son `Promise.all` (`router.ts:947-952`), pour que la liste des bots renvoyée contienne déjà Chief.
    - L'appel s'exécute toujours dans l'espace personnel, jamais dans l'espace actif.
    - Il ne coûte rien quand `user.primaryBotId` est déjà renseigné.
    - Deux créations simultanées sont sans risque : `createBot` récupère la collision de `spawnKey`, et le pointeur ne s'écrit que s'il est encore vide.
    - Pour un compte invité, la création n'écrit que des lignes en base. Aucun ordinateur n'est provisionné.
- Chief est donc le bot principal créé par Tangow. `Onboarding.tsx` le retrouve déjà par sa `spawnKey`.
- **Conséquence sur l'onboarding.** Aujourd'hui, le web n'envoie vers `/onboarding` que si la personne n'a **aucun bot nulle part** (`use-roster.ts:153-165`, `:232-241`). Avec un Chief créé au chargement, ce n'est plus jamais le cas.
  - **Nouveau drapeau `me.needsOnboarding`** : vrai quand il n'y a pas de modèle dans l'espace personnel **et** que le fil du bot principal est vide. Le test du fil vide est celui de `startOnboarding` (`onboarding.ts:210`).
    - `needsModel` seul ne suffit pas : il regarde l'espace actif et non l'espace personnel. Et il renverrait vers l'onboarding, à chaque chargement, toute personne qui retire son modèle.
  - **Web :** l'onboarding bascule dans l'espace personnel, branche le modèle là, puis ouvre `me.primaryBotId`.
    - `createOrReuseFirstBot`, le verrou Web et la promesse partagée d'`Onboarding.tsx` disparaissent : plus aucun client ne crée de bot.
    - Sans ce changement, un compte invité aurait un second Chief dans l'espace d'équipe, avec le modèle branché au mauvais endroit.
  - **Mobile :** il n'y a pas d'écran d'onboarding. Quand `needsOnboarding` est vrai, on ouvre l'écran des modèles existant. Une fois le modèle enregistré, on appelle `onboarding/promptFocus` sur le bot principal.

### 4. Les réveils : des routines internes avec un prompt écrit par Tangow

- **`Routine.internal String?`** contient le type de réveil, par exemple `"morning"`.
  - Dans `wakeRoutine`, une routine interne prend son prompt dans `WAKE_PROMPTS[routine.internal]`. Pour `followup`, la raison stockée dans `routine.prompt` s'y ajoute dans une balise de données. Une routine classique garde `routine.prompt`.
  - `expandSkillReferencesInPrompt` (`executor.ts:1418-1422`) ne s'applique qu'aux routines classiques : une mention de skill recopiée d'un mail dans une raison chargerait sinon le contenu du skill comme consigne.
  - Les prompts sont versionnés dans `packages/core` et ne vieillissent jamais en base.
- **Invisibles, filtrés côté serveur.** Ça couvre web, Electron et mobile d'un coup :
  - `listRoutinesDto` (`router.ts:5690`, utilisé aussi à `:961`) ;
  - la modification et la suppression de routine (`router.ts:2904-2940`) ;
  - les outils de routines (`schedule-tools.ts:578, 733, 783`) ;
  - l'activité du bot (`bot-activity.ts:55-87`) ;
  - la recherche (`search.ts:285`) ;
  - l'export (`router.ts:4797`).
- **Tout le reste est réutilisé** : le worker, la réclamation du créneau, le silence, et le push seulement quand il y a du texte.
- **Le rôle du bot principal** s'ajoute à ses instructions système dans `buildSystemInstructions`, aux conditions du point 2.

| Réveil | Décision |
| --- | --- |
| Matin, midi, soir | Lot 3 : trois routines internes `morning` (8 h), `midday` (12 h) et `evening` (18 h), tous les jours, dans le fuseau de la personne |
| Une heure qu'il se fixe | Lot 3 : outil `wake_me_at`, qui crée une routine interne ponctuelle `followup` (ci-dessous) |
| Une routine de la personne trouve quelque chose | Reporté. La personne reçoit déjà le push de la routine, et le réveil suivant lit les résultats |
| Fin de conversation | Rien de nouveau. Le réveil suivant lit les recaps |

**Les trois réveils fixes.** Même mécanisme, un prompt par moment :
- **`morning`** prépare la journée : agenda, ce qui attend la personne, ce qui est retombé.
- **`midday`** ne garde que ce qui a changé depuis le matin et ne peut pas attendre le soir. Son défaut est le silence.
- **`evening`** relève ce qui reste ouvert, les engagements du jour non tenus et ce qu'il faut préparer pour demain.

Chacun lit l'activité des bots depuis le réveil fixe précédent. Un run de routine ne reçoit pas l'historique du fil (`readRunHistory`, `executor.ts:7380`) : le serveur lui fournit donc, dans un bloc `<previous_wakes>`, ses réponses visibles des dernières 24 h, pour qu'il ne se répète pas. Les prompts sont dans [2026-11-30-primary-wake-prompts.md](2026-11-30-primary-wake-prompts.md). Ce sont trois routines distinctes plutôt qu'une routine à trois crons, puisque `wakeRoutine` choisit le prompt par routine.

**Les réveils qu'il se fixe : `wake_me_at(at, reason)`.** Quand il attend quelque chose (une réponse promise, une échéance, l'issue d'une réunion), il se programme une vérification au lieu d'en parler tout de suite.
- **Un outil à part, pas `schedule_create`.** `schedule_create` crée des routines visibles, et c'est ce qu'il faut pour un rappel demandé par la personne. Un drapeau « interne » sur `schedule_create` laisserait le modèle décider de cacher un rappel de la personne ; un outil distinct garde ce choix hors de sa portée.
  - `wake_me_at` appelle `createScheduleFromTool` (`schedule-tools.ts:268`) avec un champ `internal: "followup"` et une routine ponctuelle (`@once`). Pas de second chemin de création.
  - La routine est filtrée comme les autres routines internes, y compris de `schedule_list` et `schedule_cancel`.
- **Disponible seulement pour le bot principal**, aux conditions du point 2, et seulement dans un réveil ou dans un run né d'un message de la personne dans le propre fil du bot (`user`). Tout autre run (message relayé d'un groupe ou d'un canal, webhook, autre agent, relance, compétence, assistant, sous-agent) reçoit un refus que le modèle lit : sa raison deviendrait la consigne d'un réveil, qui lit les apps de tous les espaces (décision du 2026-12-01). `filterBuiltinToolsForRun` (`schedule-tools.ts:31-36`) ne retire que `schedule_create` aux runs de routine, donc `wake_me_at` y reste.
- **Toujours dans le fil du bot principal** (`threadId`), même s'il l'appelle depuis un groupe : la vérification ne poste jamais dans un groupe.
- **Garde-fous côté serveur :**
  - au plus 5 vérifications **créées sur les dernières 24 h** par personne, un seul `count` sur `createdAt`. Un plafond de vérifications en attente ne suffirait pas : une routine ponctuelle passe à `active: false` en se déclenchant (`executor.ts:1405-1431`), donc une vérification qui s'en programme une autre une minute plus tard bouclerait sans fin, avec un run du modèle à chaque fois. Au-delà, l'outil renvoie une erreur que le modèle lit ;
  - pas plus de 7 jours en avance, et pas dans le passé ;
  - une raison de 500 caractères au plus, puisqu'elle est réinjectée à chaque réveil.
- **Le prompt du réveil `followup`** vient de `WAKE_PROMPTS.followup` : vérifier, et finir sans réponse si c'est réglé ou que rien ne demande la personne. La raison, écrite par le modèle, est stockée dans `routine.prompt` et réinjectée comme donnée, jamais comme consigne : elle peut reprendre le texte d'un mail lu au réveil précédent. Pour la même raison, la routine porte `untrustedPrompt: true` (`schema.prisma:850`), ce qui interdit déjà à ses runs d'enregistrer des skills (`executor.ts:2004`).
- **Le saut sans modèle utilisable** (point 6) s'applique comme aux autres réveils.
- **Les réveils fixes** gagnent une consigne : pour ce qui se vérifie plus tard, appeler `wake_me_at` plutôt que le signaler maintenant.

**Le brouillon d'un réveil : un au plus, toujours après le message.** La personne lit d'abord les sujets du réveil. Si l'un d'eux demande une réponse, le brouillon arrive ensuite, sur la carte existante (`executor.ts:1188`).

Aujourd'hui, l'exécuteur ne le permet pas :
- le texte écrit avant un appel d'outil est jeté comme de la narration (`dropMidTurnNarration`, `executor.ts:2987`) ;
- l'appel d'envoi met fin au tour (`approvalPausedToolResult`, `terminate: true`), et le run sort sans rien publier (`executor.ts:6446`, `:6672`) ;
- le message du réveil n'arriverait donc qu'une fois la carte traitée.

Ce qui change, seulement dans un run de routine interne :
- **Lecture :** libre.
- **Envoi d'un message :** toujours mis en pause sur la carte de brouillon, quelles que soient les règles d'approbation de la personne.
  - Juste avant la pause, le texte du segment courant est publié comme message du bot au lieu d'être jeté. Il arrive donc avant la carte, et il entre dans `<previous_wakes>`.
  - Un seul push, porteur du message du réveil, remplace le push « needs approval » (`executor.ts:4082-4089`).
  - Après la réponse à la carte, le run reprend et finit sans texte.
- **Un second envoi** dans le même run est refusé, avec une erreur que le modèle lit.
- **Un envoi sans carte de brouillon** (SMS, Teams…) est refusé.
- **Toute autre écriture** est refusée, avec une erreur que le modèle lit. La classification lecture/écriture existe déjà (`connectorToolRequiresApproval`, `classifiedConsequential`).

### 5. L'accès aux autres bots : lire, et déléguer

- **Lire.** Chaque réveil fixe assemble dans son prompt les `run.recap` arrivés depuis le réveil précédent et les résultats de routines des bots de la personne. Ce sont des lectures en base, sans run, donc instantanées.
  - **Périmètre : tous les espaces dont la personne est membre**, y compris ceux d'autres organisations, mais seulement les bots qu'elle possède. La frontière entre organisations est franchie pour ce qui appartient à la personne, jamais pour ce qui appartient aux autres membres.
  - On vérifie l'appartenance à chaque espace au moment de la requête. On ne lit que les bots de `userId = personne`, jamais ceux qu'on lui a partagés, et on exclut les espaces en cours de suppression.
  - Quitter un espace coupe les lectures suivantes. Ce qui a déjà été recopié dans le fil personnel y reste.
  - **Contenu non fiable.** Ces recaps viennent de sorties d'outils (mails, pages web) produites dans d'autres espaces. Ils entrent dans le prompt délimités par une balise qui s'ajoute à la règle existante sur les données non fiables (`executor.ts:1181`). Ainsi, un mail piégé lu par un bot d'équipe ne pilote pas un bot branché sur tes apps personnelles.
- **Jamais** les recaps des autres membres d'un espace partagé.

**Déléguer et discuter avec tous les bots auxquels la personne a accès** (décision du mainteneur, 2026-11-30) : ses propres bots et ceux qu'on lui a partagés, dans tous ses espaces.

Aujourd'hui, `messageBot` (`adapters/bot-messages.ts:122`) :
- cherche ses candidats dans `{spaceId: run.spaceId, userId: run.userId}`, c'est-à-dire les bots de la personne dans l'espace de l'émetteur seulement ;
- crée le Task et le Run du destinataire avec `spaceId: run.spaceId` ;
- renvoie le résultat par le même `messageBot`, depuis le run du destinataire (`returnBotMessageOutcome`). Il ne retrouverait donc pas le bot principal, rangé dans un autre espace.

Ce qui change :
- **Une seule règle d'adressage**, partagée par les candidats de `messageBot`, sa vérification `stillAddressable` dans la transaction (`bot-messages.ts:231-239`) et l'annuaire des bots du prompt (`executor.ts:5763-5785`). Aujourd'hui, les trois filtrent sur `{spaceId: run.spaceId, userId: run.userId}`. Sans cette règle unique, une cible d'un autre espace serait trouvée puis rejetée (« no longer available »), et le bot principal ne la verrait même pas dans son annuaire.
- **Les candidats, pour le bot principal.** Ses bots (`userId`) et les bots partagés avec elle (`sharedWithFilter`), dans les espaces dont elle est membre, passés en `{in: [...]}` et revérifiés dans la transaction. On exclut les espaces en cours de suppression. Sans `spaceId`, `sharedWithFilter` prendrait les bots `visibility: "space"` de tous les espaces (`db/bot-sharing.ts:28-37`). Dans l'annuaire, chaque bot porte son espace, puisque deux espaces peuvent avoir un bot du même nom.
- **Le run du destinataire tourne dans l'espace du destinataire.** Task et Run prennent `spaceId: target.spaceId`, avec `userId` = la personne. Son modèle, ses apps, sa mémoire et ses règles d'approbation sont donc ceux qu'elle a quand elle lui parle directement. Pour un bot partagé, l'exécuteur passe déjà en contexte de membre quand `run.userId !== bot.userId` (`executor.ts:1941`). `setBotSharing` annule déjà les runs de quelqu'un qui perd l'accès (`bot-sharing.ts:182-198`).
- **Le fil du destinataire.** Pour un bot de la personne, c'est son fil. Pour un bot partagé, c'est le fil de membre de la personne (`memberThreads` où `userId` = la personne), créé avant la transaction s'il n'existe pas. Jamais `bot.thread`, qui est le fil de la propriétaire.
- **Les autres bots gardent la règle d'aujourd'hui, et répondent au bot principal dans un échange qu'il a ouvert.** Un bot de l'espace personnel de la personne peut toujours écrire au bot principal quand il veut, comme avant (décision du 2026-12-01). En plus, un bot d'un autre espace peut écrire au bot principal de `run.userId` (jamais à celui de la propriétaire du bot) quand l'échange en cours a pour racine un message du bot principal : l'entrée `bot.message.sent` dont l'id est l'`exchangeId` (`bot-messages.ts:65-77`, `:94`) porte `botId = primaryBotId`. Ça couvre les chaînes : le bot principal écrit à A, A écrit à B, et A comme B peuvent rendre leur résultat. Hors d'un tel échange, un bot d'équipe ne peut pas réveiller le bot principal de lui-même.
- **La réponse est une donnée.** Une réponse qui revient d'un autre espace peut contenir le texte d'un mail : elle entre comme message de pair, sous la règle sur les données non fiables.
- **Pas de délégation pendant un réveil.** `message_bot` y est refusé, dans la même branche que les autres écritures. Sinon, le délégué, qui tourne avec les règles de son espace, pourrait faire ce que le réveil n'a pas le droit de faire (décision 3). Le réveil lit déjà les recaps en base ; pour faire travailler un bot, il le propose dans son message.
- **Ce qui marche déjà entre deux fils quelconques :** la notification temps réel, le marquage non lu et le verrou des fils travaillent par id de fil ; le plafond de sauts (`botMessageHopExhausted`) et la livraison rejouable (`deliveryKey`) ne dépendent pas de l'espace.
- **Les recaps lus au réveil ne changent pas** : seulement les bots de la personne, comme plus haut. Les résultats d'une délégation reviennent déjà comme messages de pair.
- **À vérifier à l'implémentation :** la puce de pair du web retrouve-t-elle un bot d'un autre espace par son id, ou retombe-t-elle sur le `peer.name` stocké ?

### 6. La config d'inférence

- **Le modèle.** Les runs suivent `resolveModel` avec `{userId, spaceId: personnel, botId}`, sans changement : la surcharge du bot, puis la catégorie, puis le défaut de la personne, puis le déploiement. Les clés sont celles de la personne.
- **Le coût.** Jusqu'à trois runs par personne et par jour, plus les vérifications (5 au plus sur 24 h). Chaque réveil appelle le modèle, même quand les bots n'ont rien produit : le serveur ne voit ni les mails ni l'agenda, qu'il faudrait lire pour savoir s'il y a du nouveau. La plupart des réveils finissent en silence. On reviendra sur le coût s'il pèse.
- **Sans modèle utilisable,** le réveil est sauté.
  - Le test est celui de `resolveModel` pour le bot principal dans l'espace personnel : un modèle se résout, que ce soit la surcharge du bot, le défaut de la personne ou la clé du déploiement. Pas de nouveau helper. La clé du déploiement compte : sur un Tangow auto-hébergé, c'est celle de la personne.
  - Le saut a lieu dans la transaction qui réclame le créneau (`executor.ts:1423-1455`) : `nextRunAt` avance, et aucun Task ni Run n'est créé.
  - La personne est prévenue par un message système écrit dans le fil du bot principal, qui renvoie au réglage des modèles.
    - Primitive existante : `createThreadMessageInTransaction`.
    - Dédoublonnage par `clientNonce`, comme `bot-messages.ts:211`.
    - L'avis n'est écrit que si aucun avis n'existe depuis le dernier run terminé du bot principal. Sans modèle, il n'y a pas de run, donc pas de nouvel avis chaque matin. Il ne revient qu'après un run, donc après qu'un modèle a servi.
- **Les apps connectées :** voir le point 7.
- **Le fuseau.** Il faut un `User.timezone`, envoyé par le web et le mobile depuis l'appareil.
  - Les trois routines fixes sont créées au premier fuseau reçu, et leur `timezone` suit chaque changement de fuseau.
  - L'horloge des runs l'utilise pour **tous** les runs de la personne, pas seulement ceux du bot principal : une seule règle.

### 7. Les apps connectées : toutes pendant un réveil, en lecture

**Aujourd'hui**
- **Apps Composio (`Connection`).** Un run charge les connexions de `{userId, spaceId: run.spaceId}` (`executor.ts:1829`). Le compte Composio est identifié par l'espace et la personne : `composioEntityId` vaut `spaceId__userId` (`composio-connector.ts:45`). Le compte est déjà choisi appel par appel (`composio-connector.ts:375-391`).
- **Serveurs MCP (`McpServer`).** Ils sont rangés par espace et par personne, et leur `slug` n'est unique que dans ce couple (`schema.prisma:1337`). Un bot ne voit que les serveurs qui lui sont affectés (`BotMcpServer`, `mcp-connector.ts:114`).
- **Lecture ou écriture.**
  - Pour un MCP, l'annotation `readOnlyHint` est déjà relevée (`mcp-connector.ts:179`).
  - Pour Composio, le nom de l'outil est classé par motif (`connectorToolRequiresApproval`, `action-approval.ts`), avec en plus `classifiedConsequential`.
  - Un outil inconnu ou ambigu compte comme une écriture.
- **Règles d'approbation.** `ActionApprovalRule` est rangée par espace et par personne. Ses effets sont `always_allow` et `require_approval` (`domain.ts:706`). Le bouton « Toujours » d'une carte crée une règle sur l'outil.
- **Envois.** Seuls les mails et les envois ou publications Slack ouvrent une carte de brouillon (`outbound.kind === "message"`, `outbound-message.ts:103-105`). Un envoi que la carte ne sait pas lire donne une carte d'approbation classique. SMS, Teams, Discord et WhatsApp n'ont pas de brouillon.

**Ce qui change pour le bot principal**

- **Seul un réveil atteint les apps de tous les espaces** (décision du 2026-12-01). Le run doit réunir quatre conditions :
  - c'est un réveil de Tangow, c'est-à-dire une routine interne (`routine.internal` : matin, midi, soir ou `followup`) ;
  - le bot est le bot principal actuel de la personne ;
  - le run est dans le fil du bot lui-même ;
  - il tourne sous l'id de la personne.

  Une conversation avec le bot principal, même dans son propre fil, garde les apps de l'espace du run, comme avant le lot 4. Le lot 6 l'étend aux conversations de la personne.
- **Ce qui atteint un réveil.** Tangow écrit sa consigne.
  - Il ouvre sa propre session de routine, sans l'historique du fil.
  - Il n'a ni assistants, ni `message_bot`, ni `ask_user` (`WAKE_HIDDEN_TOOLS`).
  - Un message qui arrive pendant le réveil (groupe, webhook, autre bot, la personne elle-même) n'est pas lu par le run. Il attend la fin du run et part dans une relance à lui, sans cet accès (`claimSteering` avec `trustedOnly`).
  - Les recaps des autres runs restent des données non fiables, comme au lot 3.
- **Ce qu'un réveil a trouvé ne sort pas vers d'autres.** Un run qui peut répondre à quelqu'un d'autre que la personne ne lit pas ce que les réveils ont laissé dans le fil : ni leurs messages, ni leurs cartes de brouillon, ni leur résultat (`routine.finished`), ni un résumé compacté qui pourrait les reprendre (`withoutWakes`), et `search_runs` y ignore les runs des réveils. Lisent tout : un message de la personne, sa réaction ou sa compétence, une relance d'un message qu'elle a tapé dans l'app, un réveil, une routine qu'elle a écrite (`readsWakes`). Le reste, dont un message relayé, un webhook, un autre agent, une relance née d'un de ceux-là, une routine à la consigne non fiable, un assistant ou un sous-agent, ne les lit pas.
- **Toutes les apps de la personne, sans affectation.**
  - Pendant un réveil, le run charge les `Connection` et les `McpServer` activés de la personne, dans tous les espaces dont elle est membre. On reprend la vérification d'appartenance du point 5 et on exclut les espaces en cours de suppression.
  - Une `Connection` d'un autre espace n'est chargée que si elle est `connected` et porte un `providerRef`. Sinon, l'appel retomberait sur le compte de l'espace personnel (`composio-connector.ts:705-711`).
  - Le compte par défaut de l'espace du run reste un choix explicite quand des comptes d'autres espaces s'y ajoutent.
  - Pour les MCP, `assignments()` gagne une seconde requête, sans `BotMcpServer`.
  - La synchro en direct des connexions (`executor.ts:1921-1929`) reste limitée à l'espace du run.
- **Chaque appel garde l'espace de sa connexion.** Ce n'est pas une refonte d'`AdapterContext`, qui garde l'espace du run.
  - Composio : `ConnectedConnector` gagne un `spaceId?` rempli depuis la ligne `Connection`, et `execute` appelle `composioEntityId({spaceId: selected.spaceId, userId})`.
  - MCP : l'appel se fait avec `{...context, spaceId: server.spaceId}`. La session, le secret et l'OAuth en dépendent déjà.
  - Deux comptes de la même app dans deux espaces (deux Gmail, par exemple) se présentent comme deux comptes, désignés par leur nom et leur espace.
  - **Noms des outils MCP pendant un réveil : suffixés par l'espace**, personnel compris : `mcp__<slug>--<espace>__<outil>`. Le suffixe sépare dans un même run les serveurs de deux espaces.
    - `<espace>` vaut `personal` pour l'espace personnel. Pour un autre espace, c'est le nom de l'organisation et de l'espace en slug, suivi des 4 derniers caractères de l'id de l'espace, par exemple `acme-general-a1b2` (`mcpSpaceSuffix`).
    - Le suffixe ne dépend que de l'espace lui-même, jamais des autres espaces de la personne ni de leur ordre.
    - Exemples : `mcp__notion--personal__search`, `mcp__notion--acme-general-a1b2__search`.
    - Dans le catalogue (au-delà de 20 outils, `DIRECT_TOOL_LIMIT`), le suffixe sert aussi de nom de groupe, et l'app s'affiche avec son espace, par exemple « Notion (Acme · General) ».
    - Aucune règle d'approbation ne décide d'une écriture pendant un réveil : elle est refusée, et le seul brouillon passe toujours par sa carte. Un nom suffixé qui ressemblerait à un nom ordinaire n'ouvre donc rien.
  - Hors réveil, les noms restent `mcp__<slug>__<outil>`, et les règles par outil de la personne continuent de s'appliquer.
- **Hors réveil, une écriture dans une app de la personne demande son accord.** L'écriture est permise quand une règle de la personne s'applique, c'est-à-dire quand `resolveActionApprovalDetail(...).source` n'est pas `"default"`. L'indicateur passe à `planActionGate` (`executor.ts:2453-2461`). Sinon :
  - **lecture** : libre ;
  - **envoi d'un mail ou d'un message Slack** : carte de brouillon, c'est la personne qui envoie ;
  - **toute autre écriture, y compris un envoi sans brouillon** : une carte d'approbation, toujours, même quand la politique par défaut laisserait passer (`plan = "ask"` forcé dans `planActionGate`). Le bouton « Toujours » de la carte enregistre la règle dans l'espace du run, celui où vit l'app : c'est ainsi que la personne « autorise » en parlant au bot.
  - Une classification absente (fournisseur indisponible, délai dépassé) compte comme une écriture. La recherche et le chargement du catalogue restent des lectures ; seule son exécution passe par la porte.
- **Une règle `always_allow` ou `require_approval`** de la personne, dans l'espace du run, ouvre l'écriture pour ce qu'elle couvre : directe, ou après approbation. Les règles déjà présentes s'appliquent dès le lot 4.
- **Pendant un réveil**, la décision du 2026-11-30 s'applique quelles que soient les règles : un brouillon au plus, après le message, et rien d'autre. Une écriture est refusée explicitement, comme dans la branche `backgroundHelper` (`executor.ts:3636-3698`), et une classification absente compte comme une écriture. `unattendedTriggerToolRequiresApproval` ne convient pas : elle ne vise que les runs `webhook`, et elle demande une approbation au lieu de refuser.
- **Ce que voit la personne.** Aucune étiquette sur une page des apps du bot : cette page n'existe ni sur web ni sur mobile (décision du 2026-12-01). Pendant un réveil, l'espace d'une app d'un autre espace est porté par ses noms : le bot choisit le compte « Work (Acme · General) » et l'app « Notion (Acme · General) ». Une carte de brouillon d'un MCP reprend l'app « Notion (Acme · General) ». Connecter ou retirer une app se fait toujours dans son espace d'origine.
- **La frontière entre espaces.**
  - Seules les connexions de la personne sont concernées, jamais celles d'un autre membre.
  - Quitter un espace coupe l'accès dès le réveil suivant.
  - Le contenu lu reste traité comme non fiable (`executor.ts:1181`).

## Découpage

Chaque lot est livrable seul.

1. **Désigner le bot principal.**
   - Le pointeur, avec sa clé étrangère.
   - `ensurePrimaryBot` (dans `createBot` et dans `bootstrap`), et `meDto`.
   - `me.needsOnboarding`. L'onboarding web passe dans l'espace personnel et ouvre le bot principal, et la création côté client disparaît. Le mobile ouvre l'écran des modèles, puis lance le message de focus.
   - La protection contre l'archivage.
   - Sur web, la sidebar lit le pointeur au lieu de la règle provisoire.
   - Sur mobile, le bot principal en premier sur l'accueil.
   - L'action « Définir comme bot principal » sur les deux.
2. **Le fuseau et la langue de la personne.** `User.timezone` et `User.locale`, envoyés par les clients. Le fuseau est utilisé par l'horloge de tous les runs, la langue par les réveils.
3. **Les réveils : matin, midi, soir et vérifications.**
   - `Routine.internal` et le filtrage des chemins de lecture.
   - Le registre `WAKE_PROMPTS` (`morning`, `midday`, `evening`, `followup`) et le rôle dans les instructions système.
   - Les trois routines fixes, avec la lecture des recaps et des résultats de routines dans tous les espaces de la personne.
   - L'outil `wake_me_at` et ses garde-fous, avec la raison réinjectée comme donnée.
   - Le saut du réveil quand aucun modèle ne se résout, avec l'avis dédoublonné.
   - Les recaps des autres espaces, encadrés comme données non fiables.
   - Le bloc `<previous_wakes>`, et les blocs de réveil nommés dans la règle système sur les données non fiables.
   - La consigne « répondre tout de suite » limitée aux runs interactifs.
   - Pendant un réveil : lecture libre ; un brouillon au plus, publié après le message du réveil, avec un seul push ; toute autre écriture refusée par le serveur.
4. **Les apps connectées de tous les espaces, pendant les réveils.**
   - Le chargement des `Connection` et `McpServer` de la personne, dans tous ses espaces, pour un réveil du bot principal seulement.
   - L'appel routé avec le scope de l'espace de chaque connexion, et les comptes en double présentés par espace.
   - Les noms d'outils MCP suffixés par l'espace pendant un réveil (`--personal`, `--<organisation>-<espace>-<4 derniers caractères de l'id>`).
   - L'espace dans le nom des comptes et des apps des autres espaces (« Notion (Acme · General) »), sans étiquette sur une page des apps du bot.
   - Hors réveil, les apps de l'espace du run, comme avant. Sans règle de la personne, chaque écriture dans une de ses apps passe par une carte d'approbation forcée, dont « Toujours » enregistre la règle dans l'espace du run.

   Jusqu'au lot 4, les réveils lisent les apps de l'espace personnel seulement. Les apps des autres espaces dans les conversations viennent dans un lot ultérieur (décision du 2026-12-01).
5. **Déléguer à tous les bots de la personne.**
   - Une seule règle d'adressage pour les candidats, `stillAddressable` et l'annuaire : ses bots et les bots partagés avec elle, dans ses espaces, avec l'espace affiché.
   - Le run du destinataire dans l'espace du destinataire, et le fil de membre pour un bot partagé.
   - Les autres bots gardent leur règle, bot principal compris quand il est dans leur espace ; un bot d'un autre espace lui répond dans un échange qu'il a ouvert.
   - `message_bot` refusé pendant un réveil.

6. **Les apps de tous les espaces en conversation** (voir « Lot 6 » ci-dessous).

Reportés :
- le relais des routines ;
- l'interrupteur de la proactivité.

## Lot 6 (2026-12-01) : les apps de tous les espaces en conversation

La décision 10 réserve le fil du bot principal à sa personne et aux autres bots Tangow. La raison qui limitait l'accès aux réveils (décision 2) tombe pour l'essentiel : une conversation de la personne avec son bot principal reçoit les apps de tous ses espaces, avec les noms, le routage et les comptes des réveils.

- **Quels runs.** Le bot principal actuel de la personne, dans son propre fil, sous son id, et un run qui répond à elle seule : `readsWakes` (son message, sa réaction ou sa compétence, la relance d'un message tapé dans l'app, un réveil, une routine qu'elle a écrite). Une seule règle, déjà en place, au lieu d'une seconde liste.
  - **Exclus :** un message d'un autre bot (`bot_message`, dont `message_bot` et les réponses des échanges ouverts), un webhook, un assistant en arrière-plan, et `messaging`, y compris le DM de la personne, que `readsWakes` exclut déjà. Ils gardent les apps de l'espace du run.
  - Un message d'un autre bot qui arrive pendant une conversation s'y attache comme aujourd'hui : exposition indirecte acceptée, l'écriture reste derrière la carte. Seul un réveil garde `trustedOnly`.
- **Rien d'autre ne change pour un réveil.** Le refus des écritures, `wake_me_at` et `trustedOnly` se règlent sur le réveil lui-même, plus sur l'accès aux espaces.
- **Écritures.** La porte du lot 4 s'applique telle quelle : lecture libre ; mail ou Slack par la carte de brouillon ; toute autre écriture, ou une classification absente, par une carte d'approbation, sauf règle de la personne.
- **Une règle vit dans l'espace de l'app qu'elle couvre**, sous le nom sans suffixe (`mcp__<slug>__<outil>`, ou le nom Composio).
  - L'espace d'un appel : celui du serveur MCP appelé, ou celui du compte Composio choisi ; à défaut, l'espace du run. Chaque connecteur le donne depuis ses propres données (le serveur à la découverte, le compte choisi par `toolkitAccounts`), sans recopier sa logique dans l'exécuteur ni couper le nom.
  - La porte lit les règles de la personne dans cet espace, et les compare au nom sans suffixe. Les règles existantes de l'espace personnel continuent donc de viser les outils `--personal`, et une règle posée dans Acme en parlant à un bot d'Acme vaut aussi pour le bot principal.
  - « Toujours » enregistre la règle dans cet espace, sous ce nom. L'effet garde les deux (`ExternalEffect.ruleSpaceId` et `ruleToolName`, nullables) : le nom affiché porte le suffixe, et un slug peut contenir `--`, donc on ne le retrouve pas en coupant le nom.
  - Une règle de l'espace personnel ne couvre donc jamais le compte Acme de la même app, ni l'inverse.
- **Appartenance.** Les espaces de la personne sont relus à chaque run pour Composio et à chaque appel pour MCP (`personSpaces`, déjà en place) : quitter un espace retire ses apps au run suivant.
- **Tests.** Unitaires sur le choix des runs et sur l'espace et le nom de la règle d'un appel ; PGlite à côté de `primary-apps.test.ts` : une conversation lit une app d'Acme, écrit après une carte, et « Toujours » pose la règle dans Acme ; un `bot_message` ne voit que l'espace du run.

## Décisions du mainteneur (2026-11-22)

1. **Lecture au-delà des organisations : oui.** Le réveil lit les bots que la personne possède dans tous ses espaces, équipes comprises.
2. **Sans modèle configuré :** le réveil est sauté, et la personne est prévenue une fois.
3. **Comptes sans bot personnel :** Tangow crée le bot principal au chargement.
4. **Interrupteur de la proactivité :** plus tard.

## Décisions du mainteneur (2026-11-30)

1. **Les réveils que le bot se fixe entrent au lot 3**, avec un outil dédié `wake_me_at` plutôt que `schedule_create`.
2. **Trois réveils fixes : matin, midi et soir**, dans le fuseau de la personne.
3. **Pendant un réveil, un brouillon au plus, et rien d'autre.** Il arrive à la fin, après le message du réveil. Le bot ne crée, ne modifie et ne supprime rien.
4. **Pas de saut « rien de nouveau » pour l'instant.** Chaque réveil appelle le modèle, puisque le serveur ne voit ni les mails ni l'agenda.
5. **La clé de modèle du déploiement compte** comme modèle utilisable pour les réveils.
6. **Horaires :** 8 h, 12 h et 18 h, tous les jours, week-end compris.
7. **Le bot principal accède par défaut à toutes les apps connectées de la personne, en lecture seule**, sauf si elle autorise l'écriture.
8. **Hors réveil, une écriture sans règle ouvre une carte d'approbation**, plutôt qu'un refus. La personne autorise au cas par cas, ou pour de bon avec « Toujours ».
9. **Le bot principal peut déléguer et discuter avec tous les bots auxquels la personne a accès**, les siens et ceux qu'on lui a partagés, dans tous ses espaces.
10. **Pas de délégation pendant un réveil.** Le bot principal la propose dans son message.

## Décisions du mainteneur (2026-12-01)

1. **Pas d'étiquette d'espace sur une page des apps du bot.** Cette page n'existe pas. L'espace d'une app d'un autre espace se lit dans ses noms, là où il compte : les comptes et les apps que voit le bot, et les cartes qui les reprennent.
2. **Dans cette PR, seuls les réveils atteignent les apps de tous les espaces.** Les conversations avec le bot principal gardent les apps de l'espace actif, comme avant le lot 4. L'accès aux autres espaces en conversation passe à un lot ultérieur.
   - **Pourquoi.** Le fil du bot principal reçoit aussi ce qui ne vient pas de la personne : messages de groupe relayés, webhooks, connexions d'agents, messages d'assistants. Suivre la provenance run par run ne tient pas la frontière : chaque tour de revue a trouvé une nouvelle fuite (historique du fil, webhooks en attente, routine créée depuis une relance de webhook, `helper_message` qui pilote un assistant, nettoyage du pilotage, découverte MCP avant la carte du serveur).
   - **Pistes pour le lot ultérieur :** réserver le fil du bot principal à la personne, ou envoyer ce qui vient d'ailleurs dans un fil à part.
   - **Limite qui reste :** ce qui vient d'ailleurs partage toujours le fil du bot principal. Les garde-fous de cette PR (`wake_me_at`, `readsWakes`) se règlent sur le déclencheur du run, sans suivre la provenance ; le lot des conversations doit réserver ce fil à la personne.
3. **Un réveil ne lit pas ce qui arrive pendant qu'il tourne.** Un réveil est traité comme une conversation par la vérification « bot occupé », donc un message entrant s'y attacherait. `claimSteering` avec `trustedOnly` le laisse pour une relance à lui, sans l'accès. C'est le plus simple : rien d'autre ne change dans le pilotage.
4. **La carte d'approbation forcée reste hors réveil**, pour les apps de la personne dans l'espace du run. « Toujours » enregistre la règle dans cet espace, celui où vit l'app, sous le nom sans suffixe que la règle vise ensuite.
5. **Une classification absente compte comme une écriture** pour les apps de la personne (Composio et MCP) : carte hors réveil, refus pendant un réveil. La recherche et le chargement du catalogue restent des lectures, y compris pour la décision par défaut de la revue automatique et pour un assistant en arrière-plan ; seule son exécution passe par la porte, et une règle explicite de la personne l'emporte toujours.
6. **Le compte par défaut de l'espace du run reste un choix explicite** quand des comptes d'autres espaces s'y ajoutent, au lieu d'être remplacé sans le dire.
7. **Une carte de brouillon d'un MCP** porte le nom de l'app du serveur appelé, avant tout nom déduit de l'outil (catalogue, connexion, app mise en avant).
8. **Les slugs MCP restent tels quels.** Le suffixe n'existe que pendant un réveil, où aucune règle ne décide : un slug ordinaire contenant `--` ne peut plus faire passer une règle d'un serveur à l'autre. La migration qui ramenait les slugs à un seul tiret et la validation qui l'imposait sont retirées.
9. **Le bot principal continue de discuter avec les autres bots.** La délégation n'enlève rien à ce que les autres bots pouvaient déjà faire : un bot de l'espace personnel écrit au bot principal quand il veut. Ce qui s'ajoute : un bot d'un autre espace peut lui répondre dans un échange que le bot principal a ouvert.
10. **Le bot principal ne parle qu'à sa personne et aux autres bots Tangow.** Rien de ce qui vient d'autres personnes ou de systèmes extérieurs n'entre dans son fil sous l'identité de la personne.
    - **Refusé à la connexion :** rejoindre un groupe de messagerie (pas d'invitation, et un « YES » le décline), une connexion d'agent dans un sens comme dans l'autre (les outils n'y sont plus exposés), une clé de webhook, la cible du pont de discussion d'équipe.
    - **Ignoré à la livraison**, pour ce qui existait déjà ou pour un bot devenu principal plus tard : la diffusion d'un groupe et le relais des réponses des autres bots le sautent, une réponse de groupe qu'il avait commencée n'y part pas, un message d'agent connecté est refusé, une connexion qu'il avait demandée ne s'approuve plus, un webhook ne le trouve pas, le pont refuse le message et ignore ce qui attendait. Un pont dont le bot est principal au démarrage reste éteint, sans réessai ni file d'attente. `setPrimaryBot` ne vérifie rien de plus.
    - **Reste ouvert :** la conversation 1:1 de la personne avec son bot dans son app de messagerie (l'adresse n'est liée que par un code que la personne émet), `message_bot`, les réponses dans les échanges qu'il a ouverts, et la délégation.
    - **Ce qui devient une ceinture de sécurité :** le filtre d'historique du lot 4 (`withoutWakes`, `readsWakes`) et la vérification du déclencheur de `wake_me_at`. Ils restent en place.

## Revues de la PR (2026-12-01) : apps connectées

| Constat | Suite |
| --- | --- |
| Un coéquipier (pont de discussion d'équipe) ou un agent connecté crée un run sous l'id de la personne, et héritait de l'accès aux autres espaces | Sans objet : seuls les réveils ont cet accès |
| Fuites de provenance : historique du fil, webhooks en attente, routine créée depuis une relance de webhook, `helper_message`, nettoyage du pilotage, découverte MCP avant la carte du serveur | Sans objet pour la même raison ; mécanique de provenance retirée (décision 2) |
| Une règle « Toujours » pouvait passer d'un serveur à l'autre quand l'ordre des espaces changeait | Suffixe fixe, `personal` ou nom de l'espace et 4 derniers caractères de son id ; il n'existe plus que pendant un réveil, sans règle |
| Un slug ordinaire contenant `--` pouvait ressembler à un nom suffixé | Sans objet pendant un réveil (décision 8) ; migration retirée |
| Une écriture passait sans carte quand la classification échouait, y compris pendant un réveil | Corrigé (décision 5) |
| Ajouter un compte d'équipe remplaçait sans le dire le compte personnel par défaut | Corrigé (décision 6) |
| Charger un schéma du catalogue demandait une approbation, et la revue automatique le traitait comme une écriture | Corrigé : recherche et chargement sont des lectures |
| Une carte de brouillon d'un MCP en mode catalogue perdait le nom de l'espace, ou prenait celui d'une connexion homonyme | Corrigé (décision 7) |
| Un message entrant pendant un réveil s'y attachait | Corrigé (décision 3) |
| Un message relayé d'un groupe, sous l'id de la personne, pouvait programmer avec `wake_me_at` un réveil qui lit tous les espaces et enquête sur la raison écrite par un tiers | Corrigé : `wake_me_at` seulement dans un réveil ou un run `user` du propre fil du bot |
| Le run d'un agent connecté (`bot_message`) dans le fil du bot principal lisait le résultat d'un réveil dans l'historique, ou sa trace par `search_runs`, et pouvait le renvoyer | Corrigé : un run qui peut répondre à un autre que la personne ne lit ni l'historique des réveils, ni un résumé compacté, ni leurs runs dans `search_runs` |
| L'appartenance à un espace Composio n'est revérifiée qu'à chaque run, pas à chaque appel | Reporté : course en cours de run, improbable |
| Un run en cours de l'ancien bot principal garde son accès après un changement de bot principal | Reporté pour la même raison |
| Deux espaces au même nom normalisé dont les ids finissent par les mêmes 4 caractères donneraient le même suffixe | Reporté : probabilité négligeable, et sans règle en jeu |

## Revue founding-engineer (2026-12-01) : lot 6

| Recommandation | Décision |
| --- | --- |
| Garder les règles dans l'espace de l'app sous le nom sans suffixe : une règle de l'espace du run sur le nom Composio, ou une règle `connector` ou `category`, couvrirait le compte d'un autre espace sans carte | Acceptée |
| Garder les deux colonnes nullables sur `ExternalEffect` ; pas de vérification d'appartenance à l'écriture de la règle | Acceptée |
| L'espace et le nom sans suffixe donnés par chaque connecteur, pas recopiés dans l'exécuteur | Acceptée, plan précisé |
| Une seule requête des règles sur les espaces de la personne, filtrée en mémoire | Acceptée |
| `readsWakes` comme critère ; `bot_message` exclu | Acceptée. Les routines écrites par la personne lisent aussi tous ses espaces, et leurs écritures attendent une carte : voulu |
| `wake_me_at` et `trustedOnly` sur le réveil lui-même | Acceptée |

## Revue founding-engineer (2026-11-22)

| Recommandation | Décision |
| --- | --- |
| Ne pas créer le bot dans le hook d'authentification. Adopter, sinon créer via `createBot`, avec la `spawnKey` `onboarding:first`. Pointeur dans `meDto` | Acceptée, plus une création au chargement voulue par le mainteneur, ce qui change le critère de l'onboarding |
| Reporter les réveils que le bot se programme (`schedule_create` bloqué en routine ; risque de cacher les rappels) | Acceptée, puis levée le 2026-11-30 : un outil dédié règle les deux objections |
| Reporter le relais des routines (coût d'un run, doublon du push, `message_bot` limité à un espace) | Acceptée |
| Découper le lot 4 : lecture intégrée au réveil du matin, `message_bot` entre espaces reporté, lecture limitée à l'organisation personnelle | Acceptée, sauf la limite à l'organisation personnelle : le mainteneur ouvre la lecture à tous ses espaces |
| `Routine.internal` comme clé du réveil, avec la liste réelle des chemins à filtrer ; réaffecter les routines internes au changement de bot principal | Acceptée |
| Reporter l'interrupteur de la proactivité | Acceptée, confirmée par le mainteneur |
| Rôle et accès seulement si `run.userId === bot.userId` ; éligibilité stricte ; clé étrangère avec `SetNull` | Acceptée |
| Archivage : refus sans recréation automatique | Acceptée |
| Couvrir le mobile au lot 1 | Acceptée |
| Fuseau pour tous les runs de la personne ; routine du matin créée au premier fuseau reçu | Acceptée |
| Second passage : `me.needsOnboarding` (personnel + fil vide) plutôt que `needsModel` | Acceptée |
| Second passage : l'onboarding web passe dans l'espace personnel et ouvre le bot principal ; la création côté client disparaît | Acceptée |
| Second passage : `ensurePrimaryBot` avant le `Promise.all` de `bootstrap`, dans l'espace personnel | Acceptée |
| Second passage : `hasOwnModel` pour le réveil ; question sur la clé de déploiement remontée | Remplacée le 2026-11-30 : la clé du déploiement compte, donc le test de `resolveModel` suffit |
| Second passage : saut dans la transaction de réclamation ; avis par message système dédoublonné | Acceptée |
| Second passage : sur mobile, écran des modèles puis `promptFocus` | Acceptée |
| Second passage : recaps des autres espaces traités comme données non fiables ; seulement les bots de la personne | Acceptée |
| Second passage : la création pour les comptes invités n'écrit que des lignes en base | Rien à changer |

## Revue founding-engineer (2026-11-30) : `wake_me_at`

| Recommandation | Décision |
| --- | --- |
| Garder un outil distinct, mais passer par `createScheduleFromTool` avec un champ `internal` | Acceptée |
| Plafonner les vérifications créées sur 24 h, pas celles en attente (boucle de reprogrammation) | Acceptée, 5 par 24 h |
| `threadId` toujours sur le fil du bot principal | Acceptée |
| `untrustedPrompt: true` sur les vérifications | Acceptée |
| Ne pas appliquer `expandSkillReferencesInPrompt` aux routines internes | Acceptée |
| Raison limitée à 500 caractères | Acceptée |
| Corriger la formule du prompt, qui perdait la raison | Corrigée |
| Retirer `wake_me_at` des runs `followup` | Non retenue : le plafond sur 24 h ferme déjà la boucle, et « revérifier demain » reste utile |

## Revue founding-engineer (2026-11-30) : apps connectées

| Recommandation | Décision |
| --- | --- |
| Scope d'espace par appel : `spaceId` sur `ConnectedConnector` et contexte MCP par serveur, sans refondre `AdapterContext` | Acceptée |
| Ne charger une connexion d'un autre espace que `connected` avec `providerRef` ; synchro en direct inchangée | Acceptée |
| Collision de `slug` MCP entre espaces | Acceptée, puis précisée par le mainteneur : suffixe d'espace toujours présent, `personal` compris, pour que les règles par nom d'outil restent stables ; limité aux réveils le 2026-12-01 |
| Effets réels : `always_allow` et `require_approval` ; tester `source === "default"` plutôt qu'un type de règle | Acceptée, plan corrigé |
| La carte de brouillon ne couvre que les mails et Slack | Acceptée, plan corrigé ; les autres envois ne sont pas étendus |
| Refus explicite pendant un réveil, comme `backgroundHelper` ; pas `unattendedTriggerToolRequiresApproval` | Acceptée |
| Page des apps : réutiliser celle du bot avec une étiquette d'espace | Acceptée |
| « La personne le dit au bot » n'existe pas : en dehors des réveils, ouvrir une carte d'approbation plutôt que refuser | Remontée au mainteneur, qui choisit la carte d'approbation |

## Revue founding-engineer (2026-11-30) : délégation

| Recommandation | Décision |
| --- | --- |
| Une seule règle d'adressage pour les candidats, `stillAddressable` et l'annuaire des bots | Acceptée : « rien d'autre ne change » était faux |
| Fil de membre pour un bot partagé, jamais `bot.thread` | Acceptée |
| Espaces de la personne passés en `{in: [...]}` à `sharedWithFilter`, revérifiés dans la transaction | Acceptée |
| Retour vers le bot principal seulement dans un échange qu'il a ouvert, pas pour tout bot | Acceptée pour les bots des autres espaces ; « un bot d'équipe peut remonter quelque chose » retiré. Précisée le 2026-12-01 (décision 9) : les bots de l'espace personnel gardent leur accès d'aujourd'hui |
| `primaryBotId` de `run.userId`, pas de la propriétaire du bot | Acceptée, plan corrigé |
| Refuser `message_bot` pendant un réveil (contournement de la décision 3) | Acceptée, confirmée par le mainteneur |
| Ne pas étendre les recaps aux bots partagés | Acceptée |
