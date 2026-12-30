#!/usr/bin/env python3
"""Synchronise src/shared/ avec le repo utilitaire.

Sans --apply : compare les empreintes des modules vendorés avec
la source et échoue si une copie a divergé en silence.
Avec --apply : copie les modules depuis la source et met à jour
le SHA épinglé dans src/shared/VERSION si la source est un dépôt
git. Adoption un plugin à la fois, confirmation au doigt avant le
plugin suivant.
"""
import argparse
import hashlib
import pathlib
import subprocess
import sys

MODULES = ["chrome-natif.js", "icones.js", "filtres.js",
           "composants.js", "chat.js", "autocomplete.js",
           "ecriture.js", "commun.css"]
BASE = pathlib.Path(__file__).resolve().parent.parent


def empreinte(chemin):
    return hashlib.sha256(chemin.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True,
                        help="copie locale de obsidian-iphone-utils")
    parser.add_argument("--apply", action="store_true",
                        help="copier les modules au lieu de seulement comparer")
    args = parser.parse_args()
    source = pathlib.Path(args.source).expanduser()
    divergences = []
    for nom in MODULES:
        distant = source / nom
        local = BASE / "src" / "shared" / nom
        if not distant.exists():
            sys.exit("source introuvable : " + str(distant))
        if not local.exists() or empreinte(distant) != empreinte(local):
            divergences.append(nom)
            if args.apply:
                local.parent.mkdir(parents=True, exist_ok=True)
                local.write_bytes(distant.read_bytes())
                print("copie", nom)
    if divergences and not args.apply:
        print("divergence src/shared :", ", ".join(divergences))
        print("relancer avec --apply pour synchroniser, ou reporter "
              "le changement local dans le repo utilitaire")
        return 1
    if args.apply:
        try:
            sha = subprocess.check_output(
                ["git", "-C", str(source), "rev-parse", "HEAD"],
                text=True).strip()
        except Exception:
            sha = None
        version = BASE / "src" / "shared" / "VERSION"
        version.parent.mkdir(parents=True, exist_ok=True)
        if version.exists():
            lignes = version.read_text().splitlines()
        else:
            lignes = [
                "obsidian-iphone-utils 0.1.0",
                "Modules vendorés : icones.js, filtres.js, "
                "chrome-natif.js,",
                "composants.js, chat.js, autocomplete.js, "
                "ecriture.js, commun.css",
                "Source : Nicolas-Dubuc/obsidian-iphone-utils, copie "
                "épinglée par SHA",
                "au moment de la synchronisation. Ne pas éditer ici "
                "sans reporter",
                "dans le repo utilitaire, puis resynchroniser chaque "
                "plugin.",
            ]
        lignes = [ligne for ligne in lignes if not ligne.startswith("SHA :")]
        lignes.append("SHA : " + (sha or "source locale sans git"))
        version.write_text("\n".join(lignes) + "\n")
        print("VERSION mise a jour", sha or "sans git")
    print("src/shared synchronise" if not divergences or args.apply
          else "divergence")
    return 0


if __name__ == "__main__":
    sys.exit(main())
