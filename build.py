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

"""

import argparse
import ast
import json
import os
import re
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
SOURCE_DEFAUT = os.environ.get("GENERER_PY", "generer.py")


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
    with open(os.path.join(ICI, "src", "bridge.css"), encoding="utf-8") as f:
        css = f.read()
    with open(os.path.join(ICI, "src", "bridge.js"), encoding="utf-8") as f:
        js = f.read()
    pont = "<style>\n" + css + "</style>\n<script>\n" + js + "\n</script>\n"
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
    sortie = os.path.join(ICI, "main.js")
    with open(sortie, "w", encoding="utf-8", newline="\n") as f:
        f.write(main_js)
    print("%s : %d octets" % (sortie, os.path.getsize(sortie)))

    return 0


if __name__ == "__main__":
    sys.exit(main())
