# Explorateur de lectures

Plugin Obsidian qui transforme un dossier de notes de lecture en
explorateur visuel : aperçu avec statistiques, liste des livres,
constellation des thèmes, collections tome par tome et chronologie
des époques de première parution. Compatible mobile et bureau.

Le plugin lit les notes directement dans le vault, à chaque ouverture
et à chaque modification. Aucune donnée personnelle n'est embarquée
dans le code : notes, couvertures et configuration restent dans le
vault de chaque utilisateur.

## Format de notes attendu

Une note Markdown par livre, dans un même dossier du vault, avec un
frontmatter de cette forme :

```yaml
---
tag: livre
title: Titre du livre
subtitle: Nom de la collection 1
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
rating_txt: excellent
recommended_by:
---
```

Le corps de la note peut contenir les sections `## Contexte`,
`## Impressions`, `## Good quotes` et `## Final note`. Les wikilinks
vers d'autres notes de livres créent les liens entre livres, et les
wikilinks vers des notes de thèmes alimentent la constellation.
Le statut est déduit des dates : terminé si `finished` est rempli,
en cours si seul `started` est rempli, à venir sinon. La collection
est déduite d'un sous-titre numéroté, par exemple « Ma série 3 ».

Le dossier des notes est détecté automatiquement, c'est celui qui
contient le plus de notes avec `tag: livre`. Un réglage permet de le
forcer.

## Couvertures et configuration optionnelle

Deux éléments optionnels vivent dans un sous-dossier `explorateur/`
du dossier des notes, dans le vault :

- `explorateur/couvertures/<slug>.b64` : couverture en base64 texte.
  Le slug est le nom de fichier sans extension, en minuscules, sans
  accents, avec des tirets à la place des autres caractères.
- `explorateur/config.json` : collections manuelles pour les séries
  sans sous-titre numéroté, et motifs d'exclusion pour les citations.

```json
{
  "collections": {
    "Auteur - Titre.md": ["Nom de la collection", 1]
  },
  "citationsExclureDebut": "^(motif|autre motif)",
  "citationsExclureContenu": "(motif)"
}
```

Ce fichier contient des données personnelles, il ne doit jamais être
publié avec le code du plugin. Le `.gitignore` fourni l'exclut.

## Édition depuis la fiche d'un livre

Chaque fiche offre des actions discrètes en icônes : ouvrir la
note, et modifier si l'écriture est activée. L'écriture est
désactivée par défaut. En activant le réglage « Activer l'écriture »,
l'icône crayon déplie un formulaire dans la fiche : note sur 10,
étiquette de note, dates de début et de fin avec boutons
« Aujourd'hui », et les sections Impressions, Good quotes et
Final note. Le frontmatter est écrit avec l'API officielle
d'Obsidian, le corps en préservant tout le reste du fichier, y
compris les sections non éditables.

## Plein écran dynamique

Comme les notes Obsidian : en haut de l'explorateur, l'en-tête
et la barre de navigation d'Obsidian sont visibles. Quand tu
descends, elles disparaissent et l'interface prend tout
l'écran, décalée sous la barre de statut. Quand tu remontes
ou reviens en haut, elles réapparaissent. L'interface normale
revient aussi dès qu'on change de vue. Le réglage
« Plein écran », activé par défaut, permet de couper ce
comportement.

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

Pour générer aussi le fichier de configuration du vault, à copier
dans le dossier `explorateur/` des notes et à ne jamais publier :

```bash
python3 build.py --source /chemin/vers/generer.py \
  --config-out /chemin/vers/explorateur/config.json
```

Les sources éditables sont dans `src/` : `plugin.js` pour le plugin,
`bridge.js` et `bridge.css` pour le pont injecté dans l'interface.
`main.js` est généré, ne pas l'éditer directement.

Tests locaux, sans Obsidian réel, contre un dossier de notes et le
générateur d'origine :

```bash
NOTES_DIR=/chemin/vers/les/notes CONFIG=/chemin/vers/config.json \
  node tests/run-tests.js
python3 tests/audit.py --notes-dir /chemin/vers/les/notes
```

## Limites connues du prototype

- Pas encore testé dans Obsidian iOS réel.
- Après une écriture ou une modification externe, l'interface se
  recharge en rouvrant la fiche du livre, mais les filtres et la
  position de défilement repartent à zéro.
- L'étiquette de note est un seul texte, comme dans les notes.
- Le champ `updated` n'est pas touché par l'édition.

## Licence

MIT. Voir le fichier LICENSE.
