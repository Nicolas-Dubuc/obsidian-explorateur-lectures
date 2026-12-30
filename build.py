#!/usr/bin/env python3
"""Régénère main.js du plugin à partir du gabarit de l'explorateur HTML.

Usage :
    python3 build.py --source CHEMIN_GENERER_PY

La source est le generer.py qui produit la page HTML d'origine.
Le gabarit HTML/CSS/JS est extrait tel quel, avec trois ajustements :
  - le regex lookbehind de l'italique est remplacé par un équivalent
    compatible avec les anciens Safari iOS ;
  - le pied de page ne nomme plus de dépôt, il parle du vault ;
  - le pont plugin (src/bridge.css et src/bridge.js) est injecté
    avant </body>.

Modules partagés obsidian-iphone-utils, copie vendorée épinglée
dans src/shared/ (voir src/shared/VERSION, scripts/sync-shared.py).
BRAT installe un seul main.js, aucun runtime entre plugins : les
modules consommés sont concaténés au build, exports Node retirés
au marqueur unique, dans l'ordre des dépendances. Deux contextes :
  - plugin (document Obsidian) : chrome-natif.js pour la géométrie
    du haut, autocomplete.js pour la normalisation des noms de
    thème, ecriture.js pour l'écriture chirurgicale gardée ;
  - pont (iframe) : icones.js, composants.js, chat.js et
    autocomplete.js, plus commun.css avant src/bridge.css, palette
    lectures posée par le pont sur body.
filtres.js est vendoré mais pas encore consommé : le moteur de
filtres et le panneau vivent dans le gabarit, familles métier des
lectures, on ne les remplace pas sur simulation. styles.css à la
racine est généré : src/shared/commun.css puis src/styles.css.
"""

import argparse
import ast
import json
import os
import re
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
SOURCE_DEFAUT = os.environ.get("GENERER_PY", "generer.py")

# Ordre de concaténation du repo utilitaire, dépendances d'abord.
PARTAGES_PLUGIN = ["chrome-natif.js", "autocomplete.js", "ecriture.js"]
PARTAGES_PONT = ["icones.js", "composants.js", "chat.js",
                 "autocomplete.js"]


def lire_partage(nom):
    """Module vendoré, bloc d'export Node retiré au marqueur unique."""
    chemin = os.path.join(ICI, "src", "shared", nom)
    if not os.path.exists(chemin):
        raise SystemExit("Module partagé manquant : src/shared/" + nom)
    with open(chemin, encoding="utf-8") as f:
        texte = f.read()
    texte = texte.replace('"use strict";\n', "", 1)
    texte, nombre = re.subn(
        r"\n/\* __EXPORTS_PARTAGES__ \*/\nif \(typeof module[^\n]*\n"
        r"  module\.exports = \w+;\n\}\n?$",
        "\n", texte)
    if nombre != 1 or "__EXPORTS_PARTAGES__" in texte:
        raise SystemExit("Exports partagés introuvables dans " + nom)
    if "</script" in texte.lower():
        raise SystemExit("Module partagé incompatible iframe : " + nom)
    return texte.rstrip()


def bloc_partages(noms):
    return "\n\n\n".join(lire_partage(nom) for nom in noms)


def commun_css_en_couche():
    """commun.css vendoré, en couche cascade au build.

    Le fichier vendoré ne change pas. La couche garantit qu'aucune
    règle générique partagée, par exemple .omc button en
    font inherit et color inherit, n'écrase une règle locale du
    gabarit ou du pont à classe simple, par exemple
    .citation-livre en bordeaux gras : les règles locales hors
    couche gagnent toujours, quelle que soit la spécificité.
    Prouvé par simulation 402 par 874, sans la couche la méta
    citation perdait sa couleur et son gras. Navigateur sans
    couches, Safari avant 15.4 : le commun est ignoré et
    l'interface locale reste intacte, rien n'en dépend.
    """
    with open(os.path.join(ICI, "src", "shared", "commun.css"),
              encoding="utf-8") as f:
        return "@layer omc {\n" + f.read().rstrip() + "\n}\n"


def extraire(source, nom):
    """Valeur littérale d'une affectation de haut niveau dans generer.py."""
    with open(source, encoding="utf-8") as f:
        arbre = ast.parse(f.read())
    for noeud in arbre.body:
        if isinstance(noeud, ast.Assign) and len(noeud.targets) == 1 \
                and isinstance(noeud.targets[0], ast.Name) \
                and noeud.targets[0].id == nom:
            return ast.literal_eval(noeud.value)
    raise SystemExit("Introuvable dans la source : " + nom)



def preparer_gabarit(gabarit):
    # Pied de page générique, aucun nom de dépôt dans le code public.
    # Le motif évite d'écrire le nom du dépôt d'origine dans ce fichier.
    gabarit, nombre = re.subn(
        r"Généré depuis les notes Obsidian du repo [^. ]+\. ",
        "Lu en direct depuis les notes de ton vault. ", gabarit)
    if nombre != 1:
        raise SystemExit("Pied de page introuvable ou ambigu.")
    remplacements = [
        # Lookbehind incompatible avec Safari iOS < 16.4.
        (r'.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>")',
         r'.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")'),
        # Pas de tiret cadratin dans les textes visibles.
        ('? decimal(moyenne(notes)) : "—"',
         '? decimal(moyenne(notes)) : "·"'),
    ]
    for ancien, nouveau in remplacements:
        if gabarit.count(ancien) != 1:
            raise SystemExit("Remplacement introuvable ou ambigu : "
                             + ancien[:60])
        gabarit = gabarit.replace(ancien, nouveau)
    commun_css = commun_css_en_couche()
    with open(os.path.join(ICI, "src", "bridge.css"), encoding="utf-8") as f:
        css = f.read()
    with open(os.path.join(ICI, "src", "bridge.js"), encoding="utf-8") as f:
        js = f.read()
    pont = ("<style>\n" + commun_css.rstrip() + "\n\n" + css +
            "</style>\n<script>\n" + bloc_partages(PARTAGES_PONT) +
            "\n\n\n" + js + "\n</script>\n")
    if gabarit.count("</body>") != 1:
        raise SystemExit("Gabarit sans </body> unique.")
    gabarit = gabarit.replace("</body>", pont + "</body>")
    for marqueur in ("__DONNEES__", "__CITATIONS__", "__PIPELINE__",
                     "__PONT_THEMES__", "__PONT_ECRITURE__", "__PONT_OUVRIR__",
                     "__PONT_HAUTEUR_CLAVIER__"):
        if gabarit.count(marqueur) != 1:
            raise SystemExit("Marqueur absent ou en double : " + marqueur)
    if "(?<" in gabarit:
        raise SystemExit("Lookbehind restant dans le gabarit.")
    return gabarit


def main(argv=None):
    parseur = argparse.ArgumentParser(description=__doc__)
    parseur.add_argument("--source", default=SOURCE_DEFAUT,
                         help="Chemin de generer.py")
    args = parseur.parse_args(argv)

    gabarit = preparer_gabarit(extraire(args.source, "GABARIT"))
    with open(os.path.join(ICI, "src", "plugin.js"), encoding="utf-8") as f:
        plugin = f.read()
    if plugin.count("__GABARIT_JSON__") != 1:
        raise SystemExit("Marqueur __GABARIT_JSON__ absent de src/plugin.js")
    main_js = plugin.replace(
        "__GABARIT_JSON__",
        json.dumps(gabarit, ensure_ascii=False))
    # Modules partagés du contexte plugin, avant le code du plugin.
    # Le "use strict" de src/plugin.js reste en tête de son bloc.
    entete = ('"use strict";\n'
              "/* Modules partagés obsidian-iphone-utils, copie "
              "vendorée\n   épinglée, voir src/shared/VERSION. "
              "Générés par build.py. */\n")
    main_js = entete + bloc_partages(PARTAGES_PLUGIN) + "\n\n\n" + main_js
    sortie = os.path.join(ICI, "main.js")
    with open(sortie, "w", encoding="utf-8", newline="\n") as f:
        f.write(main_js)
    print("%s : %d octets" % (sortie, os.path.getsize(sortie)))

    commun_css = commun_css_en_couche()
    with open(os.path.join(ICI, "src", "styles.css"),
              encoding="utf-8") as f:
        styles_propres = f.read()
    styles = commun_css.rstrip() + "\n\n" + styles_propres
    if "gradient" in styles.lower():
        raise SystemExit("Dégradé interdit dans styles.css")
    sortie_styles = os.path.join(ICI, "styles.css")
    with open(sortie_styles, "w", encoding="utf-8", newline="\n") as f:
        f.write(styles)
    print("%s : %d octets" % (sortie_styles,
                              os.path.getsize(sortie_styles)))

    return 0


if __name__ == "__main__":
    sys.exit(main())
