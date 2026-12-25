#!/usr/bin/env python3
"""Reference synthetique pour les tests du plugin.

Ce module ne contient aucune donnee personnelle. Il lit seulement le
vault bidon voisin et produit les memes champs que le transform du
plugin, afin que tests/run-tests.js fonctionne par defaut sans notes
personnelles. Le vrai generer.py du vault personnel reste utilisable
avec NOTES_DIR quand on veut comparer a la source reelle.
"""

import os
import re
import unicodedata

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
LIEN_RE = re.compile(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")


def _nettoyer(valeur):
    if valeur is None:
        return None
    valeur = str(valeur).strip()
    if len(valeur) >= 2 and valeur[0] == valeur[-1] and valeur[0] in "\"'":
        valeur = valeur[1:-1].strip()
    return valeur or None


def _liste(valeur):
    if valeur is None:
        return []
    brut = valeur if isinstance(valeur, list) else [valeur]
    return [v for v in (_nettoyer(x) for x in brut) if v]


def _premier(valeur):
    valeurs = _liste(valeur)
    return valeurs[0] if valeurs else None


def _entier(valeur):
    try:
        return int(str(valeur).strip())
    except (TypeError, ValueError):
        return None


def parse_note(texte):
    if not texte.startswith("---"):
        return {}, texte
    fin = texte.find("\n---", 3)
    if fin < 0:
        return {}, texte
    brut = texte[3:fin].strip("\n")
    corps = texte[fin + 4:].lstrip("\n")
    fm = {}
    cle = None
    for ligne in brut.splitlines():
        item = re.match(r"^\s+-\s(.*)$", ligne)
        if item and cle:
            if not isinstance(fm.get(cle), list):
                fm[cle] = [fm[cle]] if fm.get(cle) else []
            fm[cle].append(_nettoyer(item.group(1)))
        elif ":" in ligne and not ligne[:1].isspace():
            cle, valeur = ligne.split(":", 1)
            cle = cle.strip()
            valeur = valeur.strip()
            if valeur.startswith("[") and valeur.endswith("]"):
                fm[cle] = [_nettoyer(x) for x in valeur[1:-1].split(",")
                           if _nettoyer(x)]
            else:
                fm[cle] = _nettoyer(valeur)
    return fm, corps


def _slug(nom):
    base = unicodedata.normalize("NFKD", nom[:-3])
    base = base.encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", base).strip("-")


def _couverture(nom):
    chemin = os.path.join(ICI, "couvertures", _slug(nom) + ".b64")
    try:
        with open(chemin, encoding="utf-8") as f:
            return re.sub(r"\s+", "", f.read()) or None
    except OSError:
        return None


def _serie(sous_titre, fichier):
    for source in (sous_titre, fichier[:-3].split(" - ", 1)[-1]):
        if source:
            m = re.match(r"^(.+?)\s+(\d+)$", source.strip())
            if m and len(m.group(1).strip()) >= 3:
                return m.group(1).strip(), int(m.group(2))
    return None


def lire_livres():
    bruts = []
    for nom in sorted(os.listdir(RACINE)):
        if not nom.endswith(".md") or nom == "Auteur - Titre.md":
            continue
        with open(os.path.join(RACINE, nom), encoding="utf-8") as f:
            fm, corps = parse_note(f.read())
        titre = fm.get("title") or nom[:-3]
        auteurs = _liste(fm.get("author"))
        if titre == "Titre" and auteurs == ["Auteur"]:
            continue
        bruts.append((nom, fm, corps, titre, auteurs))
    fichiers = {nom for nom, _, _, _, _ in bruts}
    livres = []
    for nom, fm, corps, titre, auteurs in bruts:
        debut, fin = fm.get("started"), fm.get("finished")
        statut = "termine" if fin else ("en_cours" if debut else "a_venir")
        liens, themes = set(), set()
        for m in LIEN_RE.finditer(corps):
            cible = m.group(1).strip()
            if cible + ".md" in fichiers:
                if cible + ".md" != nom:
                    liens.add(cible + ".md")
            elif "," not in cible:
                themes.add(cible)
        collection, tome = fm.get("collection"), _entier(fm.get("tome"))
        serie = ((collection, tome) if collection and tome is not None
                 else _serie(fm.get("subtitle"), nom))
        serie_dict = ({"nom": serie[0], "numero": serie[1]}
                      if serie else None)
        recommande = fm.get("recommended_by")
        if recommande:
            m = re.match(r"^\[\[(?:[^|\]]*\|)?([^\]]+)\]\]$", recommande)
            recommande = m.group(1).strip() if m else recommande
        livres.append({
            "fichier": nom, "titre": titre,
            "sousTitre": fm.get("subtitle"),
            "titreOriginal": fm.get("original_title"),
            "auteurs": auteurs, "categories": _liste(fm.get("category")),
            "editeur": fm.get("publisher"),
            "premiereParution": fm.get("first_published"),
            "pages": _entier(fm.get("total")), "isbn": fm.get("isbn"),
            "couverture": _couverture(nom), "debut": debut, "fin": fin,
            "source": _premier(fm.get("source")),
            "langue": _premier(fm.get("language")),
            "note": _entier(fm.get("rating_num")), "tier": fm.get("tier"),
            "recommandation": fm.get("recommandation"),
            "relire": fm.get("relire"),
            "revisiteOrdre": _entier(fm.get("revisite_ordre")),
            "recommandePar": recommande, "statut": statut,
            "texte": corps.strip(), "liens": sorted(liens),
            "liensEntrants": [], "themes": sorted(themes),
            "themesProposes": [], "serie": serie_dict,
            "collection": dict(serie_dict) if serie_dict else None,
            "memeSerie": [],
        })
    par_fichier = {l["fichier"]: l for l in livres}
    for livre in livres:
        for cible in livre["liens"]:
            par_fichier[cible]["liensEntrants"].append(livre["fichier"])
    groupes = {}
    for livre in livres:
        if livre["serie"]:
            cle = (tuple(livre["auteurs"]), livre["serie"]["nom"].lower())
            groupes.setdefault(cle, []).append(livre)
    for membres in groupes.values():
        if len(membres) < 2:
            for membre in membres:
                membre["serie"] = None
                membre["collection"] = None
            continue
        ordonnes = sorted(membres, key=lambda l: (
            l["serie"]["numero"], l["titre"].lower()))
        for membre in membres:
            membre["memeSerie"] = [m["fichier"] for m in ordonnes
                                   if m["fichier"] != membre["fichier"]]
    for livre in livres:
        livre["liensEntrants"].sort()
    livres.sort(key=lambda l: (l["fin"] or l["debut"] or "9999",
                               l["titre"].lower()))
    return livres


def extraire_citations(livres):
    citations, vues = [], set()
    for livre in livres:
        m = re.search(r"(?ims)^#{1,4}\s+Good quotes\s*$\n(.*?)(?=^#{1,4}\s+|\Z)",
                      livre["texte"])
        if not m:
            continue
        for paragraphe in m.group(1).split("\n\n"):
            lignes = [re.sub(r"^\s*>\s?", "", x).strip()
                      for x in paragraphe.splitlines()
                      if re.match(r"^\s*>", x)]
            if not lignes:
                continue
            texte = re.sub(r"\s+", " ", " ".join(lignes)).strip()
            texte = texte.strip("«»“”‘’'\" ")
            if 30 <= len(texte) <= 240 and len(texte.split()) >= 5 \
                    and "[[" not in texte and texte.lower() not in vues:
                vues.add(texte.lower())
                citations.append({"texte": texte,
                                  "fichier": livre["fichier"]})
    citations.sort(key=lambda c: (c["fichier"].lower(),
                                  c["texte"].lower()))
    return citations
