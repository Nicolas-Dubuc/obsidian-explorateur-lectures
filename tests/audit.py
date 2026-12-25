#!/usr/bin/env python3
"""Audit de confidentialité du dossier du plugin.

Vérifie qu'aucune donnée personnelle des notes ne se retrouve dans les
fichiers destinés au dépôt public : titres, sous-titres, titres
originaux, auteurs, noms de recommandation, thèmes, noms de fichiers,
citations, plus des identifiants fournis à l'exécution et des motifs
génériques (courriel, URL GitHub, jetons, chemins personnels).

Usage :
    AUDIT_IDENTIFIANTS="nom1,nom2,identifiant" python3 tests/audit.py \
        --notes-dir /chemin/vers/les/notes

Les identifiants personnels ne sont jamais écrits dans ce script,
ils arrivent par l'environnement ou par --identifiant.
"""

import argparse
import json
import os
import re
import sys

ICI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GENERIQUE = {"Auteur", "Titre", "livre", "français", "anglais"}


def chaines_personnelles(notes_dir):
    sys.path.insert(0, os.path.join(notes_dir, "explorateur"))
    import generer
    livres = generer.lire_livres()
    citations = generer.extraire_citations(livres)
    categories = {
        "titres": set(), "auteurs": set(), "recommandations": set(),
        "themes": set(), "fichiers": set(), "citations": set(),
        "introspections": set(),
    }
    for livre in livres:
        for cle in ("titre", "sousTitre", "titreOriginal"):
            if livre.get(cle):
                categories["titres"].add(livre[cle])
        categories["auteurs"].update(livre["auteurs"])
        if livre.get("recommandePar"):
            categories["recommandations"].add(livre["recommandePar"])
        categories["themes"].update(livre["themes"])
        categories["fichiers"].add(livre["fichier"][:-3])
    for citation in citations:
        categories["citations"].add(citation["texte"])
    # Questions et reponses d'introspection : personnelles, jamais
    # dans le code public.
    for livre in livres:
        section = re.search(
            r"^## Question d’introspection\s*\n([\s\S]*?)"
            r"(?=^##\s|\Z)", livre.get("texte") or "", re.M)
        if section:
            for ligne in section.group(1).splitlines():
                ligne = ligne.strip()
                if len(ligne) >= 12 and ligne != "**Réponse :**":
                    categories["introspections"].add(ligne)
    # Données du pipeline de réservations, si le fichier existe dans
    # le vault : titres, auteurs, plateformes et notes libres ne
    # doivent jamais se retrouver dans le code public.
    categories["pipeline"] = set()
    chemin_pipeline = os.path.join(notes_dir, "explorateur",
                                   "pipeline.json")
    try:
        with open(chemin_pipeline, encoding="utf-8") as f:
            pipeline = json.load(f)
    except (OSError, ValueError):
        pipeline = None
    if isinstance(pipeline, dict):
        for reservation in pipeline.get("reservations") or []:
            if not isinstance(reservation, dict):
                continue
            for cle in ("title", "author", "platform", "note",
                        "best_guess", "reading_window"):
                valeur = reservation.get(cle)
                if isinstance(valeur, str) and valeur.strip():
                    categories["pipeline"].add(valeur.strip())
    return {nom: sorted(s for s in valeurs
                         if len(s) >= 4 and s not in GENERIQUE)
            for nom, valeurs in categories.items()}


def present(texte, chaine):
    if len(chaine) < 8:
        motif = r"(?<![A-Za-zÀ-ÖØ-öø-ÿ])" + re.escape(chaine) + \
            r"(?![A-Za-zÀ-ÖØ-öø-ÿ])"
        return re.search(motif, texte) is not None
    return chaine in texte


def main(argv=None):
    parseur = argparse.ArgumentParser(description=__doc__)
    parseur.add_argument("--notes-dir", required=True)
    parseur.add_argument("--plugin-dir", default=ICI)
    parseur.add_argument("--identifiant", action="append", default=[])
    args = parseur.parse_args(argv)

    identifiants = list(args.identifiant)
    for morceau in os.environ.get("AUDIT_IDENTIFIANTS", "").split(","):
        if morceau.strip():
            identifiants.append(morceau.strip())

    categories = chaines_personnelles(args.notes_dir)
    categories["identifiants"] = sorted(set(identifiants))
    motifs = {
        "courriel": re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),
        "url_github": re.compile(r"github\.com/"),
        # Motifs assemblés pour ne pas se détecter eux-mêmes.
        "jeton": re.compile(r"(gh" + r"p_|github_" + r"pat_|"
                            r"sk-[A-Za-z0-9]{20,})"),
        "chemin_personnel": re.compile(
            r"(/ho" + r"me/|/Us" + r"ers/|[A-Za-z]:\\\\)"),
    }

    fichiers = []
    noms_fichiers = []
    for racine, dossiers, noms in os.walk(args.plugin_dir):
        # Les fixtures synthetiques sont intentionnellement dans le
        # repo et ne contiennent aucune donnee personnelle. Les
        # exclure evite de signaler leurs titres bidons, tout en
        # auditant le code, les tests et la documentation.
        dossiers[:] = [d for d in dossiers if d != ".git" and not (
            os.path.relpath(os.path.join(racine, d), args.plugin_dir)
            == os.path.join("tests", "fixtures"))]
        if os.path.relpath(racine, args.plugin_dir).startswith(
                os.path.join("tests", "fixtures")):
            continue
        for nom in noms:
            noms_fichiers.append(
                os.path.relpath(os.path.join(racine, nom),
                                args.plugin_dir))
            # Les images de demonstration sont auditees par leur
            # nom et visuellement, pas comme du texte binaire, qui
            # declenche de faux motifs.
            if os.path.splitext(nom)[1].lower() in (
                    ".png", ".jpg", ".jpeg", ".gif", ".webp"):
                continue
            fichiers.append(os.path.join(racine, nom))
    fichiers.sort()
    noms_fichiers.sort()

    total_occurrences = 0
    for nom_categorie, chaines in categories.items():
        occurrences = 0
        for chemin in fichiers:
            with open(chemin, encoding="utf-8", errors="ignore") as f:
                texte = f.read()
            for chaine in chaines:
                if present(texte, chaine):
                    occurrences += 1
                    print("OCCURRENCE %s dans %s"
                          % (nom_categorie,
                             os.path.relpath(chemin, args.plugin_dir)))
        print("%s : %d chaînes cherchées, %d occurrence(s)"
              % (nom_categorie, len(chaines), occurrences))
        total_occurrences += occurrences

    for nom_motif, motif in motifs.items():
        occurrences = 0
        for chemin in fichiers:
            with open(chemin, encoding="utf-8", errors="ignore") as f:
                if motif.search(f.read()):
                    occurrences += 1
                    print("MOTIF %s dans %s"
                          % (nom_motif,
                             os.path.relpath(chemin, args.plugin_dir)))
        print("motif %s : %d fichier(s)" % (nom_motif, occurrences))
        total_occurrences += occurrences

    # Noms de fichiers, images comprises : aucun titre, auteur ou
    # identifiant personnel ne doit s'y retrouver.
    for nom_categorie, chaines in categories.items():
        for nom_fichier in noms_fichiers:
            for chaine in chaines:
                if present(nom_fichier, chaine):
                    total_occurrences += 1
                    print("OCCURRENCE nom de fichier %s dans %s"
                          % (nom_categorie, nom_fichier))
    print("Fichiers audités : %d texte, %d noms"
          % (len(fichiers), len(noms_fichiers)))
    print("Résultat : %s" % ("zéro occurrence" if total_occurrences == 0
                             else str(total_occurrences) + " occurrence(s)"))
    return 0 if total_occurrences == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
