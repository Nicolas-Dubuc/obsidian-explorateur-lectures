# Explorateur de lectures

Plugin Obsidian qui transforme un dossier de notes de lecture en
explorateur visuel : onglet En cours avec lectures commencées et
réservations, aperçu avec statistiques, liste des livres,
collections tome par tome et regards : constellation des thèmes
ou des livres avec tes paragraphes liés, strates d'auteurs par époque, tiers en strates
et revisite des livres terminés. Conçu et validé sur
iPhone et iPad. Le bureau n'a pas encore été validé de bout en bout.

Le plugin lit les notes directement dans le vault, à chaque ouverture
et à chaque modification. Aucune donnée personnelle n'est embarquée
dans le code : notes et couvertures restent dans le
vault de chaque utilisateur. L'interface est présentement en
français seulement.

## Aperçu

Captures réelles de l'auteur, prises sur son iPhone avec sa propre
bibliothèque. Les titres, statistiques et citations visibles sont
donc les siens.

| Aperçu | Ensuite dans tes notes | Fiche d'un livre |
| --- | --- | --- |
| ![Aperçu, citation, statistiques et rétrospective de l'année](docs/apercu.jpg) | ![Onglet En cours, ajout de livre et lectures à venir](docs/en-cours-ensuite.jpg) | ![Fiche d'un livre, note, tier, recommandation et ajout au pouce](docs/fiche-livre.jpg) |

| Tiers | Époques | Collections |
| --- | --- | --- |
| ![Tier list en strates, couvertures et labels de recommandation](docs/tiers.jpg) | ![Chronologie des époques de première parution](docs/epoques.jpg) | ![Collections tome par tome avec couvertures](docs/collections.jpg) |

| Livres | Rétrospective de l'année |
| --- | --- |
| ![Liste des livres terminés, triée par fin récente](docs/livres.jpg) | ![Rétrospective annuelle, mur de couvertures plein écran](docs/retrospective.jpg) |

## Réseau et confidentialité

Aucune télémétrie, aucun compte requis pour le plugin, aucun
paiement. Le plugin ne lit et n'écrit que dans le vault, et
l'écriture reste désactivée tant qu'elle n'est pas activée dans
les réglages.

Le réseau sert seulement quand tu cherches un livre ou une
couverture. Les requêtes partent alors vers le catalogue de la
BnF et Open Library, avec l'ISBN, le titre, l'auteur et la langue
que tu as saisis. Google Books s'ajoute seulement si tu fournis
ta propre clé API dans les réglages, et cette clé n'est envoyée
qu'à Google. En repli de couverture, l'image d'un ISBN peut aussi
être demandée à images.leslibraires.ca, un motif d'URL non
documenté qui peut cesser de répondre sans préavis. Si tu colles
toi-même l'adresse d'une image, le plugin la télécharge depuis
le site que tu as choisi. Rien d'autre ne quitte l'appareil.

Cinq onglets : Aperçu avec statistiques et rétrospective de
l'année en plein écran, Livres avec recherche et filtres,
Collections tome par tome, Regards avec segmenté interne Constellations,
Époques et Tiers, et En cours, la vue d'ouverture, avec lectures
commencées, les 3 prochaines questions de revisite, réservations
suivies et livres à venir. La fiche de
chaque livre s'ouvre dans l'explorateur, avec ajout d'impressions
et de citations au pouce quand l'écriture est activée, et
l'ajout de livre par ISBN ou titre crée la note au même format.

## Format de notes attendu

Une note Markdown par livre, dans un même dossier du vault, avec un
frontmatter de cette forme :

```yaml
---
tag: livre
title: Titre du livre
subtitle: ""
collection: Nom de la collection
tome: 1
original_title:
author:
  - Nom de l'auteur
category:
  - Science-Fiction
publisher: Éditeur
publish: 2020-01-15
first_published: 2019
total: 384
isbn: 9780000000000
started: 2026-01-02
finished: 2026-01-20
updated: 2026-01-20
source:
  - numérique
language:
  - français
rating_num: 9
tier: A
recommandation: grand-public
relire:
revisite_ordre: 1
recommended_by:
---
```

Le corps de la note peut contenir les sections `## Contexte`,
`## Impressions`, `## Good quotes`, `## Final note` et, pour un
livre terminé, `## Question d’introspection` avec une question
et un marqueur `**Réponse :**`. Le champ `revisite_ordre` est
l’ordre stable de la file de revisite, plus petit d’abord. Les wikilinks
vers d'autres notes de livres créent les liens entre livres, et les
wikilinks vers des notes de thèmes alimentent la constellation.
Le statut est déduit des dates : terminé si `finished` est rempli,
en cours si seul `started` est rempli, à venir sinon. La collection
vient des champs `collection` et `tome` du frontmatter. Sans eux,
elle est déduite d'un sous-titre numéroté, par exemple « Ma série 3 ».

Dans la section `## Good quotes`, une citation du livre s'écrit en
bloc Markdown, préfixée par le signe supérieur. Un commentaire sur
la citation reste en texte normal. Seuls les blocs alimentent la
citation aléatoire de l'ouverture.

Le dossier des notes est détecté automatiquement, c'est celui qui
contient le plus de notes avec `tag: livre`. Un réglage permet de le
forcer.

## Couvertures

Les couvertures optionnelles vivent dans le vault, dans un
sous-dossier `explorateur/` du dossier des notes :
`explorateur/couvertures/<slug>.b64`, en base64 texte. Le slug est
le nom de fichier sans extension, en minuscules, sans accents, avec
des tirets à la place des autres caractères.

## Édition depuis la fiche d'un livre

L'écriture est désactivée par défaut. En activant le réglage
« Activer l'écriture », la fiche offre trois gestes, pensés pour
le cellulaire et le geste le plus fréquent, ajouter.

Ajout au pouce : une barre fixe en bas de fiche. Pour un livre
en cours ou à venir, contrôle segmenté Impressions et
Citations, les deux choix toujours visibles, pastille de
sélection qui glisse, champ intégré sans
boîte séparée, texte d'aide du champ mis à jour à la prise de
focus seulement, basculement de destination sans ouvrir ni
fermer le clavier. La barre se place au-dessus du clavier selon la
géométrie mesurée par le plugin dans le document principal, car
l'iframe ne voit pas le clavier iOS. Taper, envoyer, le paragraphe s'ajoute en fin de la
section visée, avant le titre suivant, sans jamais réécrire le
texte existant. Le fichier est relu au moment d'écrire. En
destination Citations, une seule ligne est le texte exact cité
et reçoit le préfixe de bloc Markdown. Un commentaire séparé du
texte cité par Entrée ou une ligne vide reste en texte normal,
seul le texte cité reçoit le préfixe, une
section absente est créée, le brouillon reste dans le champ si
l'envoi échoue, et un bouton Annuler retire le bloc exact inséré
pendant quelques secondes, seulement s'il est inchangé.

Qualité des questions d’introspection, exigence confirmée par
Nicolas le 24 décembre 2026 : chaque question part de ses mots
exacts, de ses impressions, des citations qu’il a notées, des
wikiliens qu’il a faits entre livres, ou d’une contradiction ou
tension réelle dans sa note. Elle vise son développement
personnel ou un thème nouveau pour lui, jamais une formule
générique interchangeable entre livres. Test obligatoire avant
d’écrire : si la question pourrait s’appliquer telle quelle à
10 livres, la réécrire jusqu’à ce qu’elle ne tienne que pour ce
livre et cette note. Parfois, le contredire avec respect quand
ses propres mots ouvrent cette tension. Spoilers permis
seulement pour les livres terminés, une seule question à la
fois.

Livre terminé : la même barre affiche la question
d’introspection de la note à la place du segmenté, avec un
champ de réponse. L’envoi ajoute une réponse datée sous le
marqueur Réponse, avec garde anti-écrasement sur la section
etière et brouillon conservé en cas de refus. Sans question
dans la note, la barre l’annonce et le champ reste désactivé.

Correction gardée : toucher une section Impressions, Good quotes
ou Final note ouvre l'éditeur de cette seule section, presque
plein écran. L'enregistrement envoie cette section seulement,
avec garde anti-écrasement : si la note a changé depuis
l'ouverture, refus propre et brouillon conservé, rien n'est
écrasé. Note sur 10 en pastilles touchables, dates avec pastilles
« Aujourd'hui », tier en pastilles S à F et toggles
recommandation et à relire, un seul champ à la fois avec la
même garde.

Sortie native : l'icône note, et le lien dans l'éditeur de
section, ouvrent la note Obsidian en nouvel onglet, curseur à la
section, pour les grosses réécritures. Écriture désactivée,
aucun contrôle d'édition n'apparaît et la note s'ouvre en lecture.

L'écriture reste chirurgicale : seuls les champs réellement
modifiés changent dans le fichier, tier, recommandation et relire
restent des scalaires, les dates restent des dates, et tout le reste, frontmatter
comme sections non éditables, est préservé octet pour octet. Si
le frontmatter a une forme inattendue, l'écriture est refusée
proprement plutôt que risquée.

## Regards, revisite et tiers

Constellations, Époques et Tiers vivent sous l'onglet Regards,
segmenté interne trois choix à pastille glissante, en-tête fixe
identique dans les modes, segmenté puis pastilles de filtre,
sans citation d'ouverture dans Regards. Époques montre six
strates de première parution, Antiquité, Pionniers, grands
mondes, puis par décennie, avec mini-densité en tête, ruptures
d'échelle étiquetées et odomètre sur la strate au centre.
L'en-tête est compact pour que le contenu commence haut sous
les sliders, et chaque strate étiquette les bornes de
l'échelle de ses veines, resserrée sur les livres présents
pour Antiquité et Pionniers, la ligne de méta gardant
l'étendue réelle des livres.
Chaque strate porte ses veines d'auteur, un point par livre,
plein terminé, creux à venir, bordeaux tier S. Toucher une
veine l'allume à travers les strates et déplie ses
couvertures, toucher une couverture ouvre la fiche. La bascule
Esprit de la strate remplace les veines par le fleuve des
thèmes de la strate, comptes et dénominateur affichés, un
courant absent pouvant être un trou de notes. Mêmes filtres
que les autres onglets. Revisite vit dans
En cours, entre les lectures commencées et les réservations :
seulement les 3 prochains livres prioritaires avec question en
attente, triés par `revisite_ordre`. Toucher une carte ouvre la
fiche pour répondre à son rythme. Pour un livre pas encore
commencé, la fiche affiche le label court Contexte et le
placeholder Que cherches-tu, sur une seule ligne, pour une
intention, une curiosité ou un moment de vie, enregistrés en
fin de section Contexte.

Autocomplete des liens : dans la boîte rapide, Contexte,
Impressions, Citations ou réponse d'introspection, et dans
l'éditeur de section, taper `[[` ou `@`. Dès le déclencheur,
avant tout caractère, l'action Nouveau thème permet de saisir un
nom, créer une page vide dans le dossier Théories à côté des
notes, puis insérer son wikilien. Avec du texte tapé et aucun
thème exact, l'action propose de créer ce thème directement.
Les doublons sont résolus sans accents ni casse vers le nom
canonique existant, annuler ne crée rien, et l'écriture doit être
activée. Les autres suggestions viennent des notes seulement,
pages du dossier Théories, wikiliens de thèmes déjà présents et
notes de livres, recherche sans accents par titre, auteur ou
collection. Toucher une suggestion, ou flèches puis Entrée,
insère le wikilien exact sans fermer le clavier. Échap ferme les
suggestions.

Dans la boîte rapide, Entrée envoie, comme la touche retour
iOS et le bouton flèche, sauf en destination Citations : là,
Entrée sépare le commentaire du texte exact cité, le bouton
flèche envoie, et un double Entrée à la fin envoie aussi une
fois le commentaire et la citation présents. Maj+Entrée insère
toujours un saut de ligne. Quand l'autocomplete est ouvert,
Entrée choisit la suggestion au lieu d'envoyer.

Dans Constellations, un toggle compact bascule entre Thèmes
et Livres, sous le titre de la vue. Aucun cadre autour du ciel :
les ronds tournent constamment et lentement, comme des planètes
en orbite. Seuls les nœuds avec au moins un lien réel orbitent,
les liens forts restent turquoise et le rouge est réservé à la
sélection. Les nœuds les plus liés restent près du centre, les
autres sortent parfois de l'écran puis reviennent. Chaque nœud
à l'écran montre son étiquette, avec un fondu aux bords. Aucun
pincement ni déplacement manuel, le défilement vertical reste
natif. Le ciel se met en pause quand la vue est cachée ou hors
écran, pendant une sélection et au toucher, et il reste immobile
et complet en mouvement réduit. En mode Thèmes comme en mode Livres, toucher
un nœud ne filtre pas : il met ses liens en évidence et
rassemble sous elle tes paragraphes complets liés, dans
l'ordre de fin des livres sources. Le paragraphe entier qui
porte le wikilien est montré, jamais une phrase découpée ni
reformulée. Dans Good quotes, un commentaire lié amène la
citation qui le suit, et une citation liée amène le commentaire
qui la précède, présentés proprement ensemble. En mode Livres,
les nœuds sont les livres les plus liés de la sélection, les
traits sont tes wikiliens entre notes dans les deux sens, et
toucher un livre rassemble les paragraphes entrants et sortants
qui le lient à d'autres livres, avec un bouton pour ouvrir sa
fiche. Les filtres actifs s'appliquent aux deux modes. Rien
n'est reformulé, la source et la section sont nommées, et
toucher un paragraphe ouvre la fiche source. Dans la section
Thèmes d'une note, l'association peut aussi s'écrire
`- [[Thème]] : « phrase exacte »`. Tes prochaines
notes de thèmes se notent là, dans la section Thèmes de la
note du livre, ou par un wikilien dans tes impressions.
Un wikilien de thème compte où qu'il vive dans la note,
impressions, commentaire Good quotes, Final note ou section
Thèmes. Supprimer la ligne de la section Thèmes retire
l'association seulement si le
wikilien ne vit nulle part ailleurs dans la note. Ajouter une
ligne au même format l'y fait apparaître, sans rien de codé
en dur. Les pages de
thèmes peuvent donc rester vides, la consultation passe par
les livres associés et les backlinks. La page Tiers n'est pas
une grille à colonne d'étiquette : chaque tier est une strate
pleine largeur, lettre fantôme géante en fond, mur de couvertures
qui rapetissent en descendant de S à F, turquoise en haut,
bordeaux en bas, zéro dégradé. Elle se filtre comme les autres
vues, tier, recommandation et à relire compris, et ces filtres
vivent aussi dans l'Aperçu. Recommandation a deux types,
`grand-public` pour les livres recommandés à tout le monde et
`fans` pour les fans du genre, vide sinon, label discret sur
la couverture dans Tiers et dans l'export. Dans un même tier,
les livres sont classés par auteur, collection en ordre de
tome, puis titre. À relire est un choix séparé.

Exporter en image génère un PNG épuré des strates filtrées,
couvertures, lettre et label de tier seulement, lisible sur
Reddit. Dans Obsidian, l'image est préparée
puis une modale propose Partager, vers Photos, Fichiers ou
Messages, Copier l'image, Copier le texte, ou sauvegarder dans
`explorateur/exports/` du vault. Le partage se fait depuis le
document principal du plugin, pas depuis l'iframe sandboxée, et
rien n'est sauvegardé dans le vault sans ce choix explicite.
Exporter en texte partage ou copie la liste en Markdown, titres
par tier.

## Onglet En cours et réservations

L'onglet « En cours », le plus à droite dans la navigation, est
celui affiché à l'ouverture. Il montre d'abord les lectures
commencées non terminées tirées des notes, avec leur format
(audio, papier ou numérique, déduit du champ `source`) et leur
date de début, puis les réservations suivies en lignes sobres
avec couverture quand la note correspondante existe, puis les
livres à venir des notes qui ne sont pas déjà réservés. Il n'a
ni barre de filtres, ni recherche, ni tri. La carte « Ajouter un
livre » vit uniquement en tête de la section « Ensuite dans tes
notes », avant le premier livre.

Les réservations viennent d'un fichier `explorateur/pipeline.json`
dans le dossier des notes, à côté de `explorateur/couvertures/`.
Le plugin le lit à chaque rafraîchissement, comme les notes, et
l'affiche trié par arrivée estimée. Absent ou illisible, la
section montre un message discret et le reste fonctionne.
Schéma, seul `title` est requis, tous les autres champs sont
optionnels et un champ mal formé est simplement ignoré :

```json
{
  "updated": "2027-01-05",
  "reservations": [
    {
      "title": "Titre du livre réservé",
      "author": "Nom de l'auteur",
      "platform": "Bibliothèque numérique",
      "position": 2,
      "max_date": "2027-01-20",
      "best_guess": "15 au 18 janvier",
      "reading_window": "20 au 30 janvier",
      "note": "Note courte libre."
    }
  ]
}
```

`updated` est la date de dernière vérification, affichée en tête
de section. `position` est le rang dans la file. `max_date` est
la date maximale annoncée par la plateforme, au format
AAAA-MM-JJ ou en texte libre. `best_guess` est l'arrivée estimée,
date ISO ou texte libre. `reading_window` est la fenêtre de
lecture estimée, en texte libre. Le tri utilise `best_guess`
quand c'est une date ISO, sinon `max_date`, et les réservations
sans date vont à la fin dans leur ordre du fichier. Un livre à
venir des notes dont le titre, ou le titre original, correspond
à une réservation du même auteur n'est pas répété dans la section
« Ensuite dans tes notes ».

## Ajout de livre par ISBN ou titre

La carte « Ajouter un livre » de l'onglet En cours ouvre la recherche.
Un champ accepte un ISBN, avec ou sans tirets, ou un titre, avec
auteur optionnel et langue cherchée. Deux sources gratuites sans
clé sont interrogées depuis le plugin : le catalogue de la BnF,
excellent sur les éditions françaises imprimées, et Open Library,
fort en anglais et pour les couvertures. Une troisième source
optionnelle, Google Books, s'ajoute seulement si ta clé API
personnelle est dans les réglages du plugin, voir plus bas.
Les sources sont interrogées en parallèle par le réseau du webview, le transport
natif d'Obsidian en repli seulement. Une source lente ou muette
n'empêche jamais l'autre de répondre, et le message nomme la
source sans réponse avec le temps écoulé.

Les candidats fusionnés des deux sources montrent couverture,
éditeur, date, pages, langue et ISBN, avec badge « ISBN exact »
quand l'édition est bien celle demandée, badge « Autre édition »
sinon, et badge « Audio » quand le format est détecté. Si un ISBN
ne donne aucun candidat exact, cas fréquent des livres numériques
français et québécois, la recherche par titre est proposée sur
place, sans recommencer.

Le candidat choisi préremplit titre, sous-titre, auteurs, éditeur,
date, pages et ISBN, chaque champ éditable et avec sa provenance.
Restent à choisir : catégorie parmi celles déjà présentes dans
les notes, source, langue confirmée, collection et tome, et la
première première parution, jamais devinée par les sources.
Un doublon probable, même ISBN ou même titre et auteur, est
signalé avant création, avec ouverture de la note existante et
confirmation explicite pour créer quand même. Aucune note
existante n'est jamais écrasée.

La note créée suit le format des notes actuelles, frontmatter
dans le même ordre, sections Contexte, Impressions, Good quotes
et Final note vides. La couverture est téléchargée, vérifiée
comme image, et rangée en base64 texte dans
`explorateur/couvertures/` sous le slug habituel. Le
téléchargement n'a aucun timeout imposé : étape, transport,
octets reçus et temps écoulé s'affichent dans le panneau, avec
un bouton Annuler. Annuler ou échouer ne bloque pas la note,
elle est créée sans couverture, tuile neutre. Quand aucune source ne trouve
l'édition, la saisie manuelle crée la même note avec les mêmes
champs. Tout le flux de création est couvert par le réglage
« Activer l'écriture » : désactivé, recherche et candidats
restent consultables, la création est bloquée avec explication.

### Clé API Google Books, optionnelle

Google Books exige maintenant une clé personnelle, le quota sans
clé est de zéro. Avec ta clé, Google Books devient une troisième
source de recherche et de couvertures, utile pour les éditions
françaises absentes d'Open Library. Sans clé, rien ne change,
BnF et Open Library seulement. Aucune clé n'est embarquée dans
le plugin, la tienne vit seulement dans ses réglages sur ton
appareil, en champ masqué, et elle est masquée dans le journal
de requêtes. Attention, les réglages du plugin vivent dans le
vault, donc à exclure de tout partage public du vault.

Création, gratuite, sur iPhone ou iPad dans Safari, plus simple
sur iPad :

1. Compte Google connecté, ouvrir
   https://console.cloud.google.com/projectcreate et créer un
   projet, nom libre, organisation « No organization » si offerte.
2. Activer la Books API dans ce projet :
   https://console.cloud.google.com/apis/library/books.googleapis.com
   puis le bouton Enable. Cet ordre compte, une clé ne peut être
   restreinte qu'à une API déjà activée.
3. Créer la clé : https://console.cloud.google.com/apis/credentials
   puis Create credentials, API key.
4. Restreindre la clé, la console l'exige : API restrictions,
   Restrict key, cocher seulement Books API. Laisser décochée
   l'option de compte de service, il faut une clé standard.
   Aucune restriction d'application ne tient pour un plugin
   Obsidian mobile, pas de referrer stable ni d'IP fixe, la
   restriction à la seule Books API borne le risque à ton quota
   Books si la clé fuit.
5. Copier la clé, puis dans Obsidian, réglages du plugin
   Explorateur de lectures, champ « Clé API Google Books
   (optionnelle) », coller. La recherche suivante interroge
   Google Books en plus de BnF et Open Library.

Quota : Google ne publie aucun chiffre officiel pour la Books
API. Le chiffre rapporté par les développeurs est environ
1 000 requêtes par jour et par projet, à confirmer dans la
console, page Books API du projet, onglet Quotas. Une recherche
du plugin fait une à trois requêtes Google, donc largement
assez pour un usage personnel. Ne pas activer de facturation
pour ce seul usage sans vérifier ce que la console demande.

En repli couverture sans clé, quand Open Library n'a pas
l'édition, le téléchargement essaie aussi l'image servie par
les libraires pour cet ISBN, un livre à la fois à ta demande,
avant l'URL manuelle. Motif d'URL non documenté, il peut
cesser de répondre sans préavis, l'échec est alors dit
honnêtement et rien ne change.

## Changer la couverture d'un livre

Dans la fiche d'un livre, toucher la couverture entière, ou la
tuile neutre quand elle manque, petit crayon discret en indice,
ouvre la même
recherche que l'ajout, préremplie avec le titre et l'auteur
seulement, ISBN vide et langue libre pour laisser plus de choix,
recherche lancée tout de suite. Toucher un candidat remplace
seulement la couverture : le fichier base64 dans
`explorateur/couvertures/`, sous le même slug, est réécrit après
téléchargement et vérification de l'image, la note n'est jamais
touchée. Aucun timeout imposé : progression visible, étape,
transport, octets et temps écoulé, bouton Annuler qui abandonne
sans rien changer. Les transports sont essayés en repli,
téléchargement direct dans le webview, image déjà affichée,
puis transport natif Obsidian, sur la variante affichée, une
variante plus légère et les variantes par ISBN. Un échec dit
lequel : annulé, échec réseau immédiat, source trop lente,
introuvable, illisible ou trop petite, sans rien changer.
Fermer la recherche sans choisir ne change rien non plus.
L'édition dont l'ISBN correspond à celui de la note porte le
badge « Édition de ta note ». Quand aucune édition n'a la bonne
couverture, par exemple une édition française absente d'Open
Library, le champ « Ou colle l'adresse d'une image » accepte
l'adresse directe d'une image, copiée depuis Safari par appui
long sur une couverture puis « Copier l'adresse de l'image ».
Mêmes transports, progression, annulation et vérification, swap
de la couverture seulement, erreurs honnêtes si l'adresse est
invalide, répond 404, ne donne pas une image ou donne une image
trop petite. Le même champ existe dans le formulaire d'ajout de
livre. Les éditions à couverture vérifiée
passent en premier, et si aucune n'en a, le titre original de la
note sert à retrouver les éditions sœurs avec couverture. Même réglage « Activer l'écriture » :
désactivé, recherche et candidats restent consultables, le
changement est bloqué avec explication. La fiche et les autres
vues montrent la nouvelle couverture tout de suite, sans
rechargement.

## Chrome Obsidian 1.16, interface native

Depuis Obsidian 1.16, les boutons du haut et du bas sont
rendus nativement, hors de la webview : aucun CSS de plugin
ne peut les masquer ni les restyler, et un tap peut les
révéler par-dessus la vue. Après plusieurs correctifs de
positionnement en haut, le redesign v0.5.21 sort donc tout
contrôle essentiel de la zone native du haut : un dock au
pouce, descendu en v0.5.22 jusqu'à la marge de coin de
18 px en bas, porte la navigation,
la pilule filtres à gauche avec ses badges et la pilule
Git et X fusionnés à droite. Fiche ouverte, cette pilule
se retire pour ne jamais couvrir le chat ni son envoi,
clavier ouvert ou non. Le contenu commence juste sous la
Dynamic Island, sans grand vide en haut à chaque
changement de page, et le ciel des Constellations
prend toute la hauteur sous les sliders, titre et
sous-titre retirés, toggle Thèmes, Livres en overlay.
Exception, les trois sliders
Constellations, Époques et Tiers restent en haut, sous la
Dynamic Island, sans titre Regards au-dessus. Les clics du
dock restent au pouce, loin des boutons du haut. Un tap dans le vide bascule le
dock, le défilement le masque, en fondu, sans toucher aux
cartes, aux liens, à la fiche ni au clavier. Le chat de
fiche garde sa marge de coin de 18 px en bas et 14 px sur
les côtés, pour dégager la courbure des coins de l'iPhone.
Clavier ouvert en fiche, Obsidian affiche son X natif rond
au coin bas droit, au-dessus du clavier : il ferme le
clavier, vit hors de la webview et aucun plugin ne peut le
retirer. Le chat reste donc pleine largeur, le X intégré à
son coin, le texte réservé à l'intérieur, et le bouton
d'envoi empilé au-dessus du X, aligné sur son centre, à
hauteur du segment Impressions et Citations.

Quand l'explorateur est la vue active, le plugin masque
aussi les boutons natifs par la route interne
`mobileNavbar.hideNavigation`, vérifiée par la classe
`is-hidden-nav`, en meilleur effort seulement : le dock
n'en dépend plus. Si un tap les révèle, ils sont remasqués
après un court délai, avec un plafond de tentatives par
fenêtre pour ne jamais clignoter en boucle. Tout est
restauré à la sortie, à la fermeture et au déchargement.
Heure et batterie, natives, jamais masquées. Ce
comportement natif se confirme sur l'appareil, pas en
émulation.

Les variables de thème Obsidian, fond, texte, accent et
modale, teintent le verre, les menus et notices restent
natifs, le document et la fenêtre de chaque élément sont
utilisés, et la transparence ou le mouvement réduits du
système sont respectés.

Deux commandes sont pensées pour la barre de navigation
native, Réglages, Interface, Navigation, Ajouter une
commande : « Fermer l'explorateur », qui ferme proprement
la vue et restaure les boutons natifs, et « Panneau de
droite, onglet Git », qui révèle la feuille Git si elle
existe, sinon bascule le panneau de droite. Elles sont
aussi dans le menu Plus d'options de la vue. Git et X
ont en plus leur pilule visible en verre dans le dock.

## Installation

### Avec BRAT, recommandé

1. Dans Obsidian, Réglages, Plugins communautaires, installer et
   activer BRAT.
2. Dans les réglages de BRAT, « Add Beta plugin », coller l'adresse
   du dépôt GitHub du plugin.
3. Activer « Explorateur de lectures » dans les plugins
   communautaires.
4. Ouvrir l'explorateur avec l'icône de ruban ou la commande
   « Ouvrir l'explorateur de lectures ».

BRAT installe depuis les assets de la dernière release GitHub :
`main.js`, `manifest.json` et `styles.css`.

### Manuelle

Copier `main.js`, `manifest.json` et `styles.css` dans
`<vault>/.obsidian/plugins/explorateur-lectures/`, redémarrer
Obsidian, puis activer le plugin dans les réglages. Sur iOS et
iPadOS, le dossier `.obsidian` est caché dans l'app Fichiers, BRAT
reste la voie la plus simple.

## Développement

L'interface est réutilisée depuis une page HTML autonome générée par
un script Python. Pour régénérer `main.js` après une itération de
l'interface ou du pont :

```bash
python3 build.py --source /chemin/vers/generer.py
node --check main.js
```


Les sources éditables sont dans `src/` : `plugin.js` pour le plugin,
`bridge.js` et `bridge.css` pour le pont injecté dans l'interface,
`styles.css` pour les styles propres de la vue. `main.js` et le
`styles.css` à la racine sont générés, ne pas les éditer directement.

Modules partagés avec d'autres plugins mobiles personnels, dépôt
utilitaire `obsidian-iphone-utils` : copie vendorée épinglée par SHA
dans `src/shared/`, voir `src/shared/VERSION`, jamais éditée ici.
BRAT installe un seul `main.js`, `build.py` concatène donc les
modules consommés, côté plugin `chrome-natif.js`, `autocomplete.js`
et `ecriture.js`, côté pont `icones.js`, `composants.js`, `chat.js`
et `autocomplete.js`, plus `commun.css` en couche cascade avant les
styles propres, palette `lectures` bordeaux et turquoise.
`filtres.js` est vendoré mais pas encore consommé, le moteur de
filtres du gabarit reste local. Synchronisation depuis une copie
locale du dépôt utilitaire, contrôle sans `--apply` :

```bash
python3 scripts/sync-shared.py --source ~/workspace/obsidian-mobile-commun
python3 scripts/sync-shared.py --source ~/workspace/obsidian-mobile-commun --apply
```

Tests locaux, sans Obsidian réel. Par défaut, ils utilisent le
vault bidon synthétique `tests/fixtures/vault`, avec livres,
thèmes, couvertures et pipeline inventés, sans toucher aux notes
personnelles :

```bash
bash tests/run-all.sh
```

Le script vérifie la syntaxe, roule les tests sur les fixtures et
audite le code contre les chaînes synthétiques. Comparaison
optionnelle au vrai vault, seulement quand on la demande :

```bash
NOTES_DIR=/chemin/vers/les/notes node tests/run-tests.js
AUDIT_NOTES_DIR=/chemin/vers/les/notes bash tests/run-all.sh
```

## Limites connues du prototype

- Les décalages du haut et du bas, et le plein écran de la
  rétrospective, se valident sur l'appareil de chaque
  utilisateur, les barres d'Obsidian variant selon les versions.
- Après une écriture depuis la fiche, la fiche se met à jour sur
  place sans recharger. Après une modification externe,
  l'interface se recharge en rouvrant la fiche du livre, mais les
  filtres et la position de défilement repartent à zéro.
- Le retour exact depuis l'onglet natif et l'ouverture du clavier
  iOS au positionnement du curseur se valident sur l'appareil.
- Les étiquettes de note se saisissent séparées par des virgules
  et sont écrites en liste YAML.
- Le champ `updated` n'est pas touché par l'édition.

## Licence

MIT. Voir le fichier LICENSE.


## Constance des lignes

Aucun texte tronqué avec des points de suspension dans les
cartes, les listes et la fiche : les titres et les questions
s'affichent au complet, lignes réservées, cartes Revisite de
hauteur égale adaptée à la plus longue des trois questions.
La fiche ne porte qu'une seule pastille, sous le nom de
l'auteur, priorité déterministe : durée de lecture, sinon
pages, sinon époque. Note, tier, recommandation, à relire et
collection ne sont jamais répétés, ils vivent dans les
contrôles et sous le sous-titre.
