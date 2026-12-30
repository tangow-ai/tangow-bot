# Widgets iOS sur l’écran d’accueil de l’iPhone

Ici, « widget » désigne celui de l'écran d'accueil de l'iPhone. Les vues que les bots publient dans le fil sont appelées « widgets de conversation ».

## Problème

Le bot principal sait déjà ce qui compte : l'itinéraire du jour, le code de la porte, l'échéance de demain. Mais l'information reste dans sa conversation. En déplacement, il faut ouvrir l'app, retrouver le bot, puis remonter jusqu'au bon message.

Les notifications ne règlent pas ça : elles sont trop nombreuses pour rester un signal, et elles disparaissent une fois lues.

## Idée

Un widget par défaut que le bot principal remplit et tient à jour. On peut lui décrire en une phrase ce qu'on veut y voir. Sans consigne, il choisit lui-même. On peut aussi afficher à la place un widget qu'on a demandé ou qu'un autre bot a proposé.

Bénéfice secondaire : Tangow reste présent sur l'écran d'accueil sans envoyer de notification.

## Le parcours

1. **Ajouter.** Après avoir ouvert Tangow sur iPhone, on ajoute le widget moyen depuis la galerie iOS. Le bot principal choisit le contenu par défaut. On peut lui donner une consigne dans sa conversation.
2. **Personnaliser.** On peut aussi demander un widget à un autre bot ou garder celui qu’il propose. Sur iPhone, sous le dessin, on trouve les gestes pour l’afficher. On choisit le widget dans « Modifier le widget » et on peut en poser plusieurs.
3. **Regarder.** Le dessin change au fil de la journée et disparaît à l’expiration. Un toucher ouvre la conversation du groupe s’il est accessible, sinon celle du bot à l’origine du contenu. Si le widget est vide, on ouvre le groupe accessible, à défaut la conversation du bot créateur, puis celle du bot principal si le créateur n’est plus disponible.

## Bibliothèque et conversations

Sur iPhone, Android, le web et le bureau, l’étagère « Widgets iOS » vient en premier. Elle apparaît quand le compte a un widget par défaut et un bot principal. Les commandes de l’écran d’accueil restent sur iPhone.

- Les widgets affichés passent en tête. Dans chaque groupe, les plus récents viennent en premier. « Affiché » indique une lecture par un iPhone dans les dernières 24 heures. Le filtre par espace s’applique aussi au widget par défaut, rattaché à l’espace du bot principal.
- La carte porte le titre ou « Choisi par » suivi du nom du bot principal. Sous le titre figurent la mention « Affiché » et le nombre de versions s’il y en a plusieurs, ou à défaut le nom du bot.
- Le widget par défaut reste invisible tant qu’il est vide et qu’aucun iPhone ne l’affiche. Quand aucun espace n’a de carte, trois exemples défilent horizontalement. « Essayer » ajoute la demande au brouillon du bot principal et ouvre le clavier. La personne peut la modifier avant de l’envoyer. Si le filtre seul masque les cartes, l’étagère disparaît.
- Le bouton « + » envoie une fois « Je voudrais un nouveau widget iOS. » au bot principal dans son espace et ouvre sa conversation. Le bot propose des choix adaptés à ce qu’il sait déjà.
- La carte ouvre le dessin actuel. Un dessin dans la conversation ouvre la même fenêtre à la version publiée dans le message. Seuls les dessins des conversations encore accessibles comptent comme versions. Les réveils et les routines actualisent le contenu sans ajouter de version.
- « Voir dans la conversation » rejoint le message choisi. « Modifier » prépare une réponse à ce dessin et conserve le brouillon. Pour une ancienne version, le bot reprend le dessin avec les faits du jour. Si la conversation ne permet plus de le modifier ou s’il n’y a pas de message, on ouvre le groupe accessible, à défaut le bot créateur encore actif, puis le bot principal, avec le début de la demande dans le brouillon, par exemple `Dans le widget « Dépenses » : `.
- La suppression demande confirmation. Pour un widget affiché, elle précise que le contenu choisi par le bot principal le remplacera. Une suppression demandée au bot laisse la ligne « Widget supprimé · … » sous sa réponse. Le widget par défaut ne propose ni historique ni suppression.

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

- **Des briques de base**, proches de celles de SwiftUI : piles, texte, icônes, formes, tracés, dégradés, espacements, couleurs. Le bot les assemble comme il veut. Apple limite déjà les vues permises dans un widget : la liste est donc finie.
- **Des composants tout faits** (étapes, chiffre, infos clés, progression) pour aller vite et rester cohérent avec l'app. Ils sont facultatifs et faits des mêmes briques.

Le bot envoie une description de l'interface, jamais du code exécuté sur le téléphone. L'app la dessine en SwiftUI natif. Il peut programmer jusqu’à sept dessins après le premier, espacés d’au moins cinq minutes, puis une expiration : le widget avance et expire sans réseau.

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
| `list_home_widgets` | Tous les bots | Liste les widgets modifiables. Avec un identifiant et une version, renvoie le dessin demandé et le dessin actuel. |
| `delete_home_widget` | Tous les bots | Supprime un widget, seulement à la demande de la personne. Jamais celui par défaut. |

Ces outils n'existent que pour les personnes qui ont l'app iPhone. Les autres n'en paient pas le coût.

### Accès et mises à jour

- Un bot ne lit et ne modifie que les widgets qu'il a créés.
- Un widget créé dans un groupe appartient à ce groupe : seuls les bots membres du groupe peuvent le lire et le modifier, son créateur n'y a plus accès s'il en sort. Si le groupe est supprimé, le widget revient à son créateur.
- Le bot principal lit et modifie tous les widgets, celui par défaut compris.
- Un bot crée et modifie aussi des widgets dans un groupe, quand c'est sa propre personne qui le lui demande. Le widget par défaut ne change que dans la conversation privée du bot principal.
- À chaque réveil, le bot a trois bonnes réponses : changer le contenu, ne rien toucher, ou revenir à l'état vide. Il vide le widget quand rien ne mérite d'être montré, ou quand le contenu affiché n'est plus pertinent et que rien ne le remplace.
- Un réveil peut mettre à jour un widget, jamais en supprimer un. Il n'écrit rien dans la conversation quand il le fait.
- Quand une personne demande un widget ou un changement, le dessin apparaît dans la conversation, avant la réponse du bot. Un réveil et une routine n'y écrivent rien.
- Sous ce dessin, l'app iPhone dit si le widget est sur l'écran d'accueil, ou montre comment l'y mettre. « Sur l'écran d'accueil » veut dire : lu par un iPhone dans les dernières 24 heures. Un widget retiré peut donc encore y figurer pendant une journée.
- Le dessin publié reste dans la conversation. La Bibliothèque réserve aux widgets iOS leur propre étagère et ne les duplique pas parmi les fichiers.
- Le widget se met à jour aussi quand l'iPhone est verrouillé, dès le premier déverrouillage après un redémarrage.
- « Fais-moi un widget de mes dépenses », sans dire où : le bot crée un widget iOS.
- « Mets mes colis sur mon écran d'accueil » : le bot remplace le contenu du widget par défaut, même si un widget Colis existe.
- On peut supprimer un widget dès la V1, en le demandant au bot ou depuis la Bibliothèque.
- Si le widget supprimé était affiché, le contenu du widget par défaut prend sa place sur l'écran d'accueil.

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

## Affichage sur iPhone

- Le format moyen utilise un dessin de référence de 338 × 158 points. SwiftUI adapte le dessin aux dimensions du widget et au mode clair, sombre ou teinté. Les éléments marqués privés sont masqués quand l’iPhone est verrouillé.
- La galerie montre un exemple de départ en train. Pendant le chargement, des formes grises réservent la place. Sans session, le widget invite à se connecter.
- L’extension demande une actualisation après 30 minutes. iOS choisit l’heure effective. En cas de coupure, la dernière chronologie de la session peut encore avancer hors ligne. À l’expiration, ou sans dessin compatible, le widget affiche « Rien à signaler » avec le personnage du bot.
- Le widget ne défile pas, ne demande pas la position et ne contient aucun contrôle de saisie. Seule la personne peut le poser sur son écran.

## Périmètre

**V1**
- Format moyen, que l'on peut poser plusieurs fois avec un contenu différent.
- Widget par défaut, orienté en parlant au bot principal.
- Autres widgets, créés par n'importe quel bot et choisis à la main.
- Suppression d'un widget.
- Contenu composé par le bot, avec expiration.
- Toucher ouvre la conversation.
- Étagère et historique sur les quatre surfaces.

**Ensuite**
- Signaler au bot les textes coupés avant publication.
- Mise à jour immédiate quand l’app est fermée.
- Petit et grand formats, écran verrouillé.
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

## Sources

- [Budget de rafraîchissement](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date)
- [Interactions dans un widget](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)
- [Vues disponibles](https://developer.apple.com/documentation/widgetkit/swiftui-views)
- [Widget configurable](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget)
- [Live Activities](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)
- Réveils du bot principal : `packages/core/src/wake-prompts.ts`, `packages/adapters/src/primary-wakes.ts`
- Composants existants : `skills/agent/widgets/SKILL.md`
