# Widget iOS : l'essentiel du moment, choisi par le bot principal

PRD de cadrage. Statut : le découpage technique est validé, la réalisation commence par un essai sur iPhone. Le rendu a déjà été essayé sur un iPhone et les outils du bot sur un modèle réel.

Ici, « widget » désigne celui de l'écran d'accueil de l'iPhone. Les vues que les bots publient dans le fil sont appelées « widgets de conversation ».

## Problème

Le bot principal sait déjà ce qui compte : l'itinéraire du jour, le code de la porte, l'échéance de demain. Mais l'information reste dans sa conversation. En déplacement, il faut ouvrir l'app, retrouver le bot, puis remonter jusqu'au bon message.

Les notifications ne règlent pas ça : elles sont trop nombreuses pour rester un signal, et elles disparaissent une fois lues.

## Idée

Un widget par défaut que le bot principal remplit et tient à jour. On peut lui décrire en une phrase ce qu'on veut y voir. Sans consigne, il choisit lui-même. On peut aussi afficher à la place un widget qu'on a demandé ou qu'un autre bot a proposé.

Bénéfice secondaire : Tangow reste présent sur l'écran d'accueil sans envoyer de notification.

## Le parcours

1. **Ajouter.** On pose le widget Tangow. Il fonctionne tout de suite, sans réglage : le bot principal choisit.
2. **Décrire, si on veut.** On touche le widget, la conversation du bot principal s'ouvre, et on lui dit ce qu'on veut voir : « Mes prochains départs », « Ajoute ma place ». Il répond avec l'aperçu. Il peut aussi proposer deux ou trois idées.
3. **Regarder.** Le contenu change avec la journée. Il disparaît quand il ne sert plus.
4. **Toucher.** Le widget ouvre la conversation d'où vient l'information. Un widget de groupe ouvre toujours la conversation du groupe, même vide.
5. **Retrouver ses widgets.** Dans la Bibliothèque, une étagère « Widgets iOS » les réunit, avec leurs versions. On y crée, modifie, reprend une ancienne version ou supprime. Créer et modifier passent toujours par la conversation avec un bot.
6. **En ajouter un autre, si on veut.** On demande un widget à un bot, ou on garde celui qu'il propose. On le choisit ensuite dans « Modifier le widget », sur le widget déjà posé ou sur un deuxième. Sans choix, c'est le widget par défaut qui s'affiche.

## Ce que le widget doit savoir montrer

Ces cas servent à tester le design. Ce ne sont ni des modèles, ni une liste fermée : le bot décide de toute l'interface (voir « Liberté du bot »).

| Cas | Ce qu'on lit d'un coup d'œil | Composant de conversation proche |
| --- | --- | --- |
| Trajet à étapes (cas de référence) | La prochaine étape, l'heure, puis la suite | `Timeline` |
| Prochain départ | Heure de départ et heure d'arrivée estimée | `Stat`, `Timeline` |
| Rendez-vous | Heure, adresse, code de la porte | `Facts` |
| Réservation | Le numéro, prêt à être montré | `Facts` |
| Colis | Le dernier statut connu | `Item`, `Badge` |
| Météo | « Pluie vers 17 h », seulement si ça change la journée | `Stat` |
| Échéance ou fait marquant | Une phrase | Texte |

## Liberté du bot

Le bot décide de toute l'interface du widget. On ne cherche pas à prévoir tous les cas.

- **Des briques de base**, proches de celles de SwiftUI : piles, texte, image, formes, tracés, dégradés, espacements, couleurs. Le bot les assemble comme il veut. Apple limite déjà les vues permises dans un widget : la liste est donc finie.
- **Des composants tout faits** (étapes, chiffre, infos clés, progression) pour aller vite et rester cohérent avec l'app. Ils sont facultatifs et faits des mêmes briques.
- **Une image** pour ce que les briques ne savent pas dessiner, comme une carte.

Le bot envoie une description de l'interface, jamais du code exécuté sur le téléphone. L'app la dessine en SwiftUI natif. Il peut envoyer plusieurs versions datées, une par étape d'un trajet, puis un état vide : le widget avance et expire sans réseau.

**Le style est libre.** Le bot choisit un univers adapté au sujet : panneau de gare, ciel, courbe de marée. Le style de l'app sert de repli quand le sujet n'en appelle aucun. Dans tous les cas, le widget reste lisible en clair, en sombre et en mode teinté.

**La mise en page a des repères.** Le bot les reçoit avec l'outil. Ils portent sur la lisibilité, jamais sur le style :

- le texte reste à 16 pt des bords, un dessin peut aller jusqu'au bord ;
- un fait principal, puis quatre lignes courtes au plus ;
- trois tailles de texte au plus, jamais sous 11 pt ;
- des espaces serrés entre ce qui va ensemble, plus larges entre les groupes ;
- un seul bord gauche, les montants alignés à droite ;
- la hauteur est remplie : avec peu à dire, on agrandit.

Si le bot oublie la marge, le serveur met 16 pt, sauf quand la racine est un `zstack`, dont le dessin peut aller jusqu'au bord. Le reste n'est pas imposé.

Le code ne fait que protéger : taille maximale, date d'expiration, éléments à masquer quand l'iPhone est verrouillé, repli lisible si l'app ne connaît pas une brique.

### Premier essai

Un agent a écrit 10 widgets moyens sans voir leur rendu : 5 cas, chacun en style de l'app et en style libre.

- 8 sur 10 étaient bons du premier coup, dont un cas non prévu (les marées).
- Les 2 défauts étaient des textes coupés. Ils venaient du moteur de rendu, pas des widgets : une fois corrigé, les 10 s'affichent en entier dans un rendu sur Mac.
- Les widgets ont ensuite été installés sur un iPhone.

Reste à prouver : le même résultat avec le vrai bot principal et le mode teinté.

## Widget par défaut et autres widgets

| | Widget par défaut | Autres widgets |
| --- | --- | --- |
| Qui écrit le contenu | Le bot principal, et lui seul | Le bot à qui on le demande, ou un bot qui le propose |
| D'où vient l'information | Des autres bots, de ses réveils, de la conversation | Du sujet du widget |
| Combien | Un seul | Autant qu'on veut |
| Comment il s'affiche | Tout de suite, sans réglage | La personne le choisit dans « Modifier le widget » |

Aucun bot ne peut changer le widget que la personne a choisi. Il peut seulement mettre à jour le contenu d'un widget existant.

Outils :

| Outil | Pour qui | Rôle |
| --- | --- | --- |
| `set_home_widget` | Bot principal | Remplace le contenu du widget par défaut. |
| `save_home_widget` | Tous les bots | Crée un widget, ou en modifie un si son identifiant est donné. |
| `list_home_widgets` | Tous les bots | Donne les widgets que le bot peut modifier, leur identifiant et leur contenu. |
| `delete_home_widget` | Tous les bots | Supprime un widget, seulement à la demande de la personne. Jamais celui par défaut. |

Ces outils n'existent que pour les personnes qui ont l'app iPhone. Les autres n'en paient pas le coût.

Règles décidées :

- Un bot ne lit et ne modifie que les widgets qu'il a créés.
- Un widget créé dans un groupe appartient à ce groupe : seuls les bots membres du groupe peuvent le lire et le modifier, son créateur n'y a plus accès s'il en sort. Si le groupe est supprimé, le widget revient à son créateur.
- Le bot principal lit et modifie tous les widgets, celui par défaut compris.
- Un bot crée et modifie aussi des widgets dans un groupe, quand c'est sa propre personne qui le lui demande. Le widget par défaut ne change que dans la conversation privée du bot principal.
- À chaque réveil, le bot a trois bonnes réponses : changer le contenu, ne rien toucher, ou revenir à l'état vide. Il vide le widget quand rien ne mérite d'être montré, ou quand le contenu affiché n'est plus pertinent et que rien ne le remplace.
- Un réveil peut mettre à jour un widget, jamais en supprimer un. Il n'écrit rien dans la conversation quand il le fait.
- Quand une personne demande un widget ou un changement, le dessin apparaît dans la conversation, avant la réponse du bot. Un réveil et une routine n'y écrivent rien.
- Sous ce dessin, l'app iPhone dit si le widget est sur l'écran d'accueil, ou montre comment l'y mettre. « Sur l'écran d'accueil » veut dire : lu par un iPhone dans les dernières 24 heures. Un widget retiré peut donc encore y figurer pendant une journée.
- Le web, le bureau et Android montrent le même dessin dans une carte de widget ordinaire.
- La carte garde le dessin du moment où elle a été publiée. Elle n'entre pas dans la Bibliothèque, qui aura sa propre étagère.
- Le widget se met à jour aussi quand l'iPhone est verrouillé, dès le premier déverrouillage après un redémarrage.
- « Fais-moi un widget de mes dépenses », sans dire où : le bot crée un widget iOS.
- « Mets mes colis sur mon écran d'accueil » : le bot remplace le contenu du widget par défaut, même si un widget Colis existe.
- On peut supprimer un widget dès la V1, en le demandant au bot ou depuis la Bibliothèque.
- Si le widget supprimé était affiché, le contenu du widget par défaut prend sa place sur l'écran d'accueil.

### Essai des noms et des descriptions

Six versions des outils ont été comparées dans les conditions du bot principal : vraies instructions, vraie liste d'une cinquantaine d'outils, réponses simulées. 54 demandes fictives, dont 45 notées et 9 sans règle établie, puis 5 nouveaux passages sur les 8 demandes où les versions différaient. Modèle : Sonnet, celui par défaut avec Claude Code.

| Version | Un passage, sur 45 | Demandes difficiles, sur 40 |
| --- | --- | --- |
| Descriptions courtes | 43 | 32 |
| Descriptions courtes, `show_widget` renommé `show_view` | 38 | 8 |
| Descriptions qui se renvoient l'une à l'autre, `save_widget` | 45 | 40 |
| Les mêmes, avec `show_view` | 44 | 32 |
| **Les mêmes, avec `save_home_widget`** | **45** | **40** |
| Les mêmes, avec création et modification séparées | 43 | 38 |

- **Garder `show_widget`.** Les gens disent « widget » pour une vue du fil. Sans ce mot dans le nom de l'outil, le bot envoie la vue sur l'iPhone.
- **Chaque description dit où la vue s'affiche et quand prendre l'autre outil.** C'est ce qui fait la différence, surtout pendant les réveils.
- `save_widget` et `save_home_widget` sont à égalité. Le second est retenu pour la clarté.
- Sur un modèle plus faible (Haiku, un passage), 39 sur 45 avec la version retenue. Les réveils et quelques vues du fil restent fragiles.
- Pas testé : les autres moteurs que Claude Code, et de vraies conversations longues.

Second essai avec les quatre outils et les vrais textes du produit : 67 demandes fictives, dont 63 notées, avec 13 nouvelles sur la suppression et les confusions.

| Modèle | Demandes | Réussies |
| --- | --- | --- |
| Sonnet | Toutes, 2 passages | 123 sur 126 |
| Sonnet | 25 demandes, surtout les difficiles, 4 passages | 94 sur 100 |
| Haiku | Toutes, 1 passage | 55 sur 63 |

- **Aucune suppression non demandée**, dans tous les passages.
- **Le bot principal voit le nom de ses autres widgets.** Sans cela, il répond qu'il ne connaît pas les colis, ou modifie le mauvais widget.
- **Une phrase rappelle que « widget » peut désigner une vue du fil.** Sans elle, « supprime ce widget » vidait l'écran d'accueil.
- Sur Haiku, cette confusion reste possible.

## Règles de contenu

- **Une idée par widget.** La plus utile maintenant, pas un résumé de tout.
- **Tout a une fin.** Chaque contenu porte une heure d'expiration. Un code de porte disparaît après le rendez-vous.
- **Mieux vaut vide que faux.** Une information qui a pu changer montre l'heure de sa dernière vérification.
- **Jamais de notification** parce que le widget a changé.
- **Un seul auteur pour le widget par défaut.** Les autres bots font remonter leurs résultats au bot principal, qui décide.

Trois surfaces, trois rôles :

| Surface | Rôle |
| --- | --- |
| Widget | À savoir |
| Your turn | À faire : une réponse ou une décision est attendue |
| Notification | Ne peut pas attendre |

## États à dessiner

- **Avec contenu**, en clair, en sombre et en mode teinté.
- **Rien à signaler** : le personnage du bot, au calme, avec le moins de texte possible.
- **En préparation** : juste après l'ajout ou un changement de consigne.
- **Pas à jour** : serveur injoignable ou vérification trop ancienne.
- **iPhone verrouillé** : codes et numéros masqués.
- **À connecter** : pas de session, ou pas de modèle branché.

## Contraintes qui pèsent sur le design

- **Pas de temps réel.** iOS accorde en général 40 à 70 rafraîchissements par jour à un widget souvent regardé, soit un toutes les 20 à 35 minutes en moyenne. En revanche, un contenu daté peut être chargé d'avance : les étapes d'un trajet défilent à l'heure prévue, sans réseau. Un retard de métro n'apparaît pas à la minute.
- **Le bot ne vérifie pas en continu.** Aujourd'hui, le bot principal se réveille à 8 h, 12 h et 18 h, et peut programmer jusqu'à 5 vérifications de plus par jour. Le « dernier statut » d'un colis date donc de la dernière vérification.
- **Pas de page web dans un widget.** iOS ne l'accepte pas. Une image d'une page est possible, mais elle supporte mal le mode teinté, la taille de texte choisie et VoiceOver, et se masque en entier quand l'iPhone est verrouillé.
- **Ni défilement, ni onglets, ni champ de texte.** Seuls des boutons, des bascules et des liens sont possibles, et les boutons sont inactifs quand l'iPhone est verrouillé.
- **Pas de position.** L'app ne demande pas la localisation. « Mes prochains départs » part de l'itinéraire connu, pas de l'endroit où l'on se trouve.
- **iOS n'autorise pas une app à poser un widget.** La personne le fait elle-même, donc l'ajout doit être expliqué au bon moment.
- **Les réveils automatiques n'ont pas le droit de publier.** Leurs règles interdisent aujourd'hui toute création en dehors d'un brouillon de message. Il faudra autoriser la mise à jour du widget, et elle seule.
- **iOS 17 minimum** pour un widget configurable avec les outils actuels d'Apple.

## Périmètre

**V1**
- Format moyen, que l'on peut poser plusieurs fois avec un contenu différent.
- Widget par défaut, orienté en parlant au bot principal.
- Autres widgets, créés par n'importe quel bot et choisis à la main.
- Suppression d'un widget.
- Contenu composé par le bot, avec expiration.
- Toucher ouvre la conversation.

**Ensuite**
- Signaler au bot les textes coupés avant publication.
- Mise à jour immédiate quand l'app est fermée. En V1, elle arrive en 15 à 60 minutes environ.
- Étagère « Widgets iOS » sur le web, le bureau et Android.
- Petit et grand formats, écran verrouillé.
- Idées à cocher.
- Carte d'un trajet ou d'un lieu, utile aussi aux widgets de conversation.
- Live Activity pour un trajet en cours. Elle dure 8 heures au plus.
- Boutons dans le widget.
- Android : les briques visent d'abord SwiftUI. Le format reste neutre pour pouvoir y être dessiné plus tard.

**Hors sujet ici**
- Permettre au bot principal d'alimenter Your turn sans attendre une demande d'approbation.
- Réserver les notifications au bot principal.

Ces deux sujets reposent sur la même décision (« qu'est-ce qui mérite d'être vu, et où ? ») et méritent leur propre cadrage.

## C'est réussi si

- On suit un trajet à plusieurs étapes sans ouvrir l'app.
- On retrouve un code ou un numéro de réservation en moins de deux secondes.
- Le widget n'affiche jamais une information périmée comme si elle était à jour.
- Il est encore sur l'écran d'accueil deux semaines après l'ajout.

## Choix par défaut

La réalisation part sur ces propositions. Elles peuvent encore changer après l'essai.

| # | Question | Proposition |
| --- | --- | --- |
| 1 | Où décrit-on ce qu'on veut voir ? | Dans la conversation du bot principal, qui répond avec l'aperçu. |
| 2 | Que montre le widget sans consigne ? | Le choix du bot principal. La consigne reste facultative. |
| 3 | Quels formats en V1 ? | Moyen seulement. |
| 4 | Que faire des codes quand l'iPhone est verrouillé ? | Les masquer. |
| 5 | Live Activity en V1 ? | Non. On la réévalue une fois le widget utilisé en trajet. |
| 6 | Un statut vieux de quelques heures est-il acceptable ? | Oui en V1, si l'heure de vérification est visible. |
| 7 | Quel style par défaut ? | Libre, avec le style de l'app en repli. |

## Sources

- [Budget de rafraîchissement](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date)
- [Interactions dans un widget](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)
- [Vues disponibles](https://developer.apple.com/documentation/widgetkit/swiftui-views)
- [Widget configurable](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget)
- [Live Activities](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)
- Réveils du bot principal : `packages/core/src/wake-prompts.ts`, `packages/adapters/src/primary-wakes.ts`
- Composants existants : `skills/agent/widgets/SKILL.md`
