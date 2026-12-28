#!/usr/bin/env python3
"""Génère explorateur/lectures.html à partir des notes de lecture Obsidian.

Usage : python3 explorateur/generer.py [--partageable]
Sans argument, émet la version privée lectures.html. Avec
--partageable, émet lectures-partageable.html, expurgée de toute
note personnelle, à partir des mêmes notes.
Lit les fichiers ../*.md (relativement à ce script), parse leur frontmatter
YAML simple et émet un fichier HTML autonome, données embarquées en JSON,
aucune requête externe. Déterministe : mêmes notes en entrée, même fichier
en sortie, octet pour octet. Bibliothèque standard seulement.
"""

import json
import os
import re
import sys
import unicodedata

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
SORTIE = os.path.join(ICI, "lectures.html")
SORTIE_PARTAGEABLE = os.path.join(ICI, "lectures-partageable.html")

# Note modèle du vault, pas un livre.
EXCLURE = {"Auteur - Titre.md"}

# Couvertures récupérées par ISBN (Open Library), stockées en base64 texte
# dans couvertures/<slug>.b64 : le push snapshot GitHub est limité à
# l'UTF-8, donc pas de JPEG binaire dans le repo. Le générateur embarque
# le base64 en data URI, la page reste autonome et déterministe.
COUVERTURES = os.path.join(ICI, "couvertures")


def slug_couverture(nom_fichier):
    base = unicodedata.normalize("NFKD", nom_fichier[:-3])
    base = base.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", base)).strip("-")


def lire_couverture(nom_fichier):
    chemin = os.path.join(COUVERTURES, slug_couverture(nom_fichier) + ".b64")
    try:
        with open(chemin, encoding="utf-8") as f:
            contenu = "".join(f.read().split())
    except OSError:
        return None
    return contenu or None


def nettoyer(valeur):
    """Retire les guillemets YAML simples ou doubles qui entourent une valeur."""
    if valeur is None:
        return None
    v = valeur.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1].strip()
    return v if v else None


def parse_note(texte):
    """Sépare le frontmatter (sous-ensemble YAML simple) du corps de la note."""
    if not texte.startswith("---"):
        return {}, texte
    fin = texte.find("\n---", 3)
    if fin < 0:
        return {}, texte
    brut = texte[3:fin].strip("\n")
    corps = texte[fin + 4:].lstrip("\n")
    fm = {}
    cle = None
    for ligne in brut.split("\n"):
        if re.match(r"^\s+-\s", ligne) and cle:
            if not isinstance(fm.get(cle), list):
                fm[cle] = [fm[cle]] if fm.get(cle) else []
            fm[cle].append(nettoyer(ligne.strip()[2:]))
        elif ":" in ligne and not ligne.startswith((" ", "\t")):
            cle, _, val = ligne.partition(":")
            cle = cle.strip()
            val = val.strip()
            if val.startswith("[") and val.endswith("]"):
                fm[cle] = [nettoyer(x) for x in val[1:-1].split(",") if x.strip()]
            else:
                fm[cle] = nettoyer(val)
    return fm, corps


def liste(valeur):
    """Normalise un champ en liste de chaînes non vides."""
    if valeur is None:
        return []
    if isinstance(valeur, list):
        return [v for v in valeur if v]
    return [valeur]


def premier(valeur):
    vals = liste(valeur)
    return vals[0] if vals else None


def entier(valeur):
    try:
        return int(str(valeur).strip())
    except (TypeError, ValueError):
        return None


def nom_recommandation(valeur):
    """« [[Paradis, Claudia|Clo]] » devient « Clo »."""
    v = nettoyer(valeur) if isinstance(valeur, str) else None
    if not v:
        return None
    m = re.match(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", v)
    return m.group(1).strip() if m else v


# Les thèmes vivent dans les notes, par wikilinks [[...]] vers les fichiers
# du dossier Théories du vault. Les 9 thèmes minés dans les commentaires le
# 18 déc. 2026 (Le pouvoir, La religion, Le temps, La déshumanisation,
# Les mots, Le libre arbitre, Les castes, La vengeance, La dissuasion) ont
# été écrits dans les notes le même jour, section « Thèmes ajoutés », donc
# plus aucun thème proposé côté générateur. Le mécanisme reste en place au
# cas où un futur thème devrait être proposé avant d'être lié dans Obsidian.
THEMES_PROPOSES = {}

# Les nombres de pages vivent dans le champ total des notes, y compris
# pour les livres audio, où ils renvoient à une édition papier.

LIEN_RE = re.compile(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")

# Les collections vivent dans les notes : champs collection et tome
# du frontmatter en priorité, sinon déduction par sous-titre numéroté
# ou nom de fichier.

def serie_de(sous_titre, fichier):
    """Série structurée : sous-titre « Dune 1 » ou nom de fichier « The Expanse 1 »."""
    for source in (sous_titre, fichier[:-3].split(" - ", 1)[-1]):
        if source:
            m = re.match(r"^(.+?)\s+(\d+)$", source.strip())
            if m and len(m.group(1).strip()) >= 3:
                return m.group(1).strip(), int(m.group(2))
    return None


def lire_livres():
    bruts = []
    for nom in sorted(os.listdir(RACINE)):
        if not nom.endswith(".md") or nom in EXCLURE:
            continue
        with open(os.path.join(RACINE, nom), encoding="utf-8") as f:
            fm, corps = parse_note(f.read())
        titre = fm.get("title") or nom[:-3]
        auteurs = liste(fm.get("author"))
        if titre == "Titre" and auteurs == ["Auteur"]:
            continue
        bruts.append((nom, fm, corps, titre, auteurs))
    fichiers = {nom for nom, _, _, _, _ in bruts}
    proposes_par_fichier = {}
    for theme, noms in THEMES_PROPOSES.items():
        for nom in noms:
            if nom in fichiers:
                proposes_par_fichier.setdefault(nom, []).append(theme)
    livres = []
    for nom, fm, corps, titre, auteurs in bruts:
        debut = fm.get("started")
        fin = fm.get("finished")
        statut = "termine" if fin else ("en_cours" if debut else "a_venir")
        liens, themes = set(), set()
        for m in LIEN_RE.finditer(corps):
            cible = m.group(1).strip()
            if cible + ".md" in fichiers:
                if cible + ".md" != nom:
                    liens.add(cible + ".md")
            elif "," not in cible:
                # Thème lié n'importe où dans la note, intention
                # confirmée par Nicolas : impressions, commentaires
                # Good quotes, Final note ou section Thèmes.
                themes.add(cible)
        collection = fm.get("collection")
        tome = entier(fm.get("tome"))
        serie = ((collection, tome) if collection and tome is not None
                 else serie_de(fm.get("subtitle"), nom))
        pages = entier(fm.get("total"))
        livres.append({
            "fichier": nom,
            "titre": titre,
            "sousTitre": fm.get("subtitle"),
            "titreOriginal": fm.get("original_title"),
            "auteurs": auteurs,
            "categories": liste(fm.get("category")),
            "editeur": fm.get("publisher"),
            "premiereParution": fm.get("first_published"),
            "pages": pages,
            "isbn": fm.get("isbn"),
            "couverture": lire_couverture(nom),
            "debut": debut,
            "fin": fin,
            "source": premier(fm.get("source")),
            "langue": premier(fm.get("language")),
            "note": entier(fm.get("rating_num")),
            "tier": fm.get("tier"),
            "recommandation": fm.get("recommandation"),
            "relire": fm.get("relire"),
            "revisiteOrdre": entier(fm.get("revisite_ordre")),
            "recommandePar": nom_recommandation(fm.get("recommended_by")),
            "statut": statut,
            "texte": corps.strip(),
            "liens": sorted(liens),
            "liensEntrants": [],
            "themes": sorted(themes),
            "themesProposes": sorted(
                t for t in proposes_par_fichier.get(nom, []) if t not in themes),
            "serie": ({"nom": serie[0], "numero": serie[1]} if serie else None),
            "collection": ({"nom": serie[0], "numero": serie[1]} if serie else None),
            "memeSerie": [],
        })
    par_fichier = {l["fichier"]: l for l in livres}
    for l in livres:
        for cible in l["liens"]:
            par_fichier[cible]["liensEntrants"].append(l["fichier"])
    groupes = {}
    for l in livres:
        if l["serie"]:
            cle = (tuple(l["auteurs"]), l["serie"]["nom"].lower())
            groupes.setdefault(cle, []).append(l)
    for membres in groupes.values():
        if len(membres) < 2:
            for l in membres:
                l["serie"] = None
                l["collection"] = None
            continue
        ordonnes = sorted(membres,
                          key=lambda l: (l["serie"]["numero"], l["titre"].lower()))
        for l in membres:
            l["memeSerie"] = [m["fichier"] for m in ordonnes
                              if m["fichier"] != l["fichier"]]
    for l in livres:
        l["liensEntrants"].sort()
    livres.sort(key=lambda l: (l["fin"] or l["debut"] or "9999", l["titre"].lower()))
    return livres



# Citations courtes tirées des sections « Good quotes » des notes.
# Le générateur embarque les candidates propres, le navigateur en choisit
# une au hasard à chaque ouverture. Le fichier généré reste déterministe.
CITATION_MIN = 30
CITATION_MAX = 240


def nettoyer_citation(texte):
    texte = re.sub(r"\s+", " ", texte).strip(" \t\r\n-–—")
    texte = texte.strip("«»“”‘’'\" ")
    return re.sub(r"\s+", " ", texte).strip()


def citation_valide(texte, explicite=False, minimum=CITATION_MIN):
    if not (minimum <= len(texte) <= CITATION_MAX):
        return False
    if len(texte.split()) < 5 or "[[" in texte:
        return False
    if "‘ -" in texte or texte.startswith("- But "):
        return False
    # Un fragment entre guillemets sans ponctuation finale est souvent une
    # expression citée dans un commentaire, pas une citation autonome.
    if explicite and not re.search(r"[.!?…]$", texte) and len(texte) < 55:
        return False
    return True


def extraire_citations(livres):
    """Citations des blocs Markdown des sections Good quotes.

    Convention dans les notes : une citation du livre est un bloc
    préfixé par le signe supérieur, un commentaire sur la citation
    reste en texte normal et n'est jamais extrait. Dans un long bloc,
    les lignes candidates et les fragments entre guillemets français
    sont aussi considérés, avec les mêmes règles génériques.
    """
    citations = []
    vues = set()
    for livre in livres:
        m = re.search(r"(?ims)^#{1,4}\s+Good quotes\s*$\n(.*?)(?=^#{1,4}\s+|\Z)",
                      livre["texte"])
        if not m:
            continue
        section = m.group(1)
        vues_livre = set()

        def ajouter(brut, explicite=False, minimum=CITATION_MIN):
            texte = nettoyer_citation(brut)
            cle = texte.lower()
            if citation_valide(texte, explicite, minimum) and cle not in vues_livre \
                    and cle not in vues:
                vues_livre.add(cle)
                vues.add(cle)
                citations.append({"texte": texte, "fichier": livre["fichier"]})

        groupes = []
        courant = []
        for ligne in section.splitlines():
            bloc = re.match(r"^\s*>\s?(.*)$", ligne)
            if bloc:
                courant.append(bloc.group(1))
            elif courant:
                groupes.append(courant)
                courant = []
        if courant:
            groupes.append(courant)

        for lignes in groupes:
            propre = re.sub(r"\s+", " ", " ".join(lignes)).strip()
            for span in re.finditer(r"«\s*(.*?)\s*»", propre):
                ajouter(span.group(1), explicite=True)
            if "«" not in propre:
                ajouter(propre)
            if len(lignes) > 1 or len(propre) > CITATION_MAX:
                for ligne in lignes:
                    ligne = re.sub(r"\s+", " ", ligne).strip()
                    if not ligne or ligne.endswith(":"):
                        continue
                    if ligne.startswith(("—", "-")) and len(ligne) < 75:
                        continue
                    if not re.search(r"[.!?…»]$", ligne):
                        continue
                    ajouter(ligne, minimum=45)
    citations.sort(key=lambda c: (c["fichier"].lower(), c["texte"].lower()))
    return citations


GABARIT = r"""<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Mes lectures · Explorateur</title>
<style>
:root{
  --fond:#232629; --fond-2:#1d2023; --carte:#2d3136; --carte-2:#343a40;
  --texte:#eceff1; --doux:#aeb8c0; --bord:#454d55;
  --accent:#e58aa8; --accent-fort:#c94f78; --accent-doux:#47202f;
  --turq:#45d6d0; --turq-pale:#9bf0ec; --turq-doux:#123c3e; --barre:#1a9aa8;
  --sur-accent:#33101f; --verre:color-mix(in srgb,var(--obsidian-modal-background,#1d2023) 82%,transparent);
  --ombre:0 18px 45px rgba(0,0,0,.28); --ombre-douce:0 8px 28px rgba(0,0,0,.2);
  --rayon:20px; --nav-bas:88px;
  --courbe-douce:cubic-bezier(.22,1,.36,1);
  --courbe-ressort:cubic-bezier(.34,1.28,.64,1);
  --zone-sure-haut:env(safe-area-inset-top,0px);
  --zone-sure-bas:env(safe-area-inset-bottom,0px);
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;min-height:100dvh;background:var(--fond);color:var(--texte);overflow-anchor:none;
  font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
button,input,select{font:inherit}
button{-webkit-tap-highlight-color:transparent}
button:focus-visible,input:focus-visible,select:focus-visible,[tabindex]:focus-visible{
  outline:3px solid var(--turq);outline-offset:3px}
.app{width:min(1180px,100%);margin:0 auto;padding:18px 14px calc(var(--nav-bas) + 34px)}
.citation-entete{padding:16px 4px 20px;margin-bottom:8px}
.citation-ouverture{margin:0;padding:4px 0 0 18px;border-left:4px solid var(--turq)}
.citation-ouverture blockquote{margin:0;font-size:clamp(28px,7vw,46px);line-height:1.24;
  font-weight:760;letter-spacing:-.028em;color:var(--texte);max-width:920px}
.citation-ouverture blockquote::before{content:"« ";color:var(--turq)}
.citation-ouverture blockquote::after{content:" »";color:var(--turq)}
.citation-ouverture figcaption{display:flex;align-items:center;justify-content:space-between;
  gap:12px;margin-top:15px}
.citation-livre{border:0;background:none;padding:4px 0;color:var(--accent);font-size:14.5px;
  font-weight:800;text-align:left;cursor:pointer}
.citation-livre:hover{color:#f2bfd1;text-decoration:underline;text-underline-offset:3px}
.citation-autre{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;
  border:1px solid rgba(69,214,208,.38);background:var(--turq-doux);
  color:var(--turq-pale);border-radius:999px;padding:7px 12px;font-size:12.5px;font-weight:750;cursor:pointer}
.citation-autre svg{width:15px;height:15px;flex:0 0 auto;
  transition:transform .45s var(--courbe-douce)}
.citation-autre:hover svg,.citation-autre:active svg{transform:rotate(-120deg)}
.citation-ouverture.changement{animation:citation-entre .42s cubic-bezier(.2,.8,.2,1) both}
@keyframes citation-entre{from{opacity:.25;transform:translateY(7px)}to{opacity:1;transform:none}}
/* Barre Filtres transparente : aucun panneau gris plein largeur,
   le contenu defile dessous, seuls les controles portent le
   verre depoli tres opaque qui garde la lisibilite. */
.barre-outils{position:sticky;top:10px;z-index:40;margin:0 0 16px;padding:8px;
  border:1px solid transparent;border-radius:20px;background:transparent}
.barre-permanente{display:flex;align-items:center;justify-content:flex-start;gap:10px;height:38px}
.actions-filtres{display:flex;align-items:center;gap:0;min-width:0;
  padding:3px;border-radius:999px;border:1px solid rgba(255,255,255,.14);
  background:var(--verre);backdrop-filter:blur(30px) saturate(1.35);
  -webkit-backdrop-filter:blur(30px) saturate(1.35);
  box-shadow:0 12px 32px rgba(0,0,0,.38)}
.actions-filtres>*{position:relative;flex:0 0 auto;width:44px;height:40px;
  border:0;border-radius:999px;background:transparent;color:var(--doux);
  display:grid;place-items:center;padding:0}
.actions-filtres>*+*::before{content:"";position:absolute;left:0;top:9px;
  bottom:9px;width:1px;background:rgba(255,255,255,.11)}
.actions-filtres svg{width:19px;height:19px;flex:0 0 auto}
.bouton-filtres{cursor:pointer;color:var(--turq-pale)}
.bouton-filtres.actif,.bouton-filtres[aria-expanded="true"]{
  background:var(--turq-doux);color:var(--turq-pale);
  box-shadow:inset 0 0 0 1px rgba(69,214,208,.42)}
.compte-visibles{color:var(--turq-pale);font-size:0}
.bouton-reinitialiser{cursor:pointer;opacity:.48;
  transition:opacity .2s ease,color .2s ease,background .2s ease}
.bouton-reinitialiser svg{transition:transform .45s var(--courbe-douce)}
.bouton-reinitialiser.actif{opacity:1;color:var(--accent);
  background:var(--accent-doux);
  box-shadow:inset 0 0 0 1px rgba(229,138,168,.42)}
.bouton-reinitialiser.actif:hover svg,
.bouton-reinitialiser.actif:active svg{transform:rotate(-120deg)}
.bouton-reinitialiser:disabled{cursor:default}
.actions-filtres .compteur,.actions-filtres #compte-nombre{
  position:absolute;top:-5px;right:-3px;z-index:2;min-width:19px;height:19px;
  padding:0 5px;border:2px solid var(--fond);border-radius:999px;
  display:inline-grid;place-items:center;font-size:10.5px;line-height:1;
  font-weight:850;font-variant-numeric:tabular-nums;pointer-events:none}
.actions-filtres .compteur{background:var(--turq);color:#073638}
.actions-filtres .compteur[hidden]{display:none}
.actions-filtres #compte-nombre{background:var(--accent);color:#3d0d1d}
@media (prefers-reduced-transparency:reduce){
  .actions-filtres{background:var(--carte);backdrop-filter:none;
    -webkit-backdrop-filter:none}
}
@media (prefers-reduced-motion:reduce){
  .bouton-reinitialiser,.bouton-reinitialiser svg{transition:none}
}
.segment-statut{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;
  padding:4px;border-radius:15px;background:rgba(29,32,35,.78);border:1px solid rgba(174,184,192,.14)}
.segment-statut button{border:0;border-radius:11px;background:transparent;color:var(--doux);
  min-height:42px;padding:6px 3px;font-size:13px;font-weight:700;cursor:pointer;
  transition:background .2s ease,color .2s ease,transform .2s ease}
.segment-statut button small{display:block;font-size:11px;font-weight:600;opacity:.82}
.segment-statut button.actif{background:var(--turq);
  color:#073638;box-shadow:0 6px 18px rgba(69,214,208,.22)}
.panneau-filtres{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .32s ease,opacity .25s ease}
.panneau-filtres.ouvert{grid-template-rows:1fr;opacity:1}
.panneau-filtres>div{overflow:hidden;min-height:0}
.filtres-grille{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.filtres-grille label{display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:var(--doux);
  text-transform:uppercase;letter-spacing:.07em;font-weight:700}
select{font-size:15px;color:var(--texte);background-color:rgba(29,32,35,.92);
  border:1px solid var(--bord);border-radius:12px;padding:10px 30px 10px 11px;width:100%;
  min-height:45px;appearance:none;-webkit-appearance:none;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%2345d6d0' stroke-width='2.2' stroke-linecap='round'/%3E%3C/svg%3E");
  background-position:calc(100% - 15px) 55%;
  background-size:10px 6px;background-repeat:no-repeat}
.puces{display:flex;flex-wrap:nowrap;gap:8px;align-items:center;
  overflow-x:auto;padding:2px 1px 5px;scrollbar-width:none}
.puces::-webkit-scrollbar{display:none}
.puces:empty{display:none}
.puce{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;background:var(--turq-doux);
  color:var(--texte);border:1px solid var(--barre);border-radius:999px;
  padding:5px 6px 5px 12px;font-size:13px;animation:puce-entre .24s ease both}
.puce.theme{background:var(--accent-doux);border-color:var(--accent-fort)}
.puce button{border:0;background:rgba(255,255,255,.08);color:inherit;
  cursor:pointer;width:25px;height:25px;border-radius:999px;display:grid;place-items:center;padding:0}
.puce button svg{width:12px;height:12px}

@keyframes puce-entre{from{opacity:0;transform:translateY(5px) scale(.96)}to{opacity:1;transform:none}}
.vue{display:none}
.vue.active{display:block;animation:vue-entre .38s cubic-bezier(.2,.8,.2,1) both}
@keyframes vue-entre{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.titre-vue{display:flex;align-items:end;justify-content:space-between;gap:14px;margin:22px 2px 12px}
.titre-vue h2{font-size:clamp(24px,6vw,34px);line-height:1.05;letter-spacing:-.03em;margin:0}
.titre-vue p{margin:4px 0 0;color:var(--doux);font-size:13.5px}
.compte{color:var(--turq-pale);font-size:13px;font-weight:650;white-space:nowrap}
.totaux{display:grid;grid-template-columns:repeat(2,1fr);grid-auto-rows:1fr;gap:10px}
.total{position:relative;overflow:hidden;background:var(--carte);min-width:0;
  border:1px solid rgba(174,184,192,.16);border-radius:var(--rayon);padding:17px;
  box-shadow:var(--ombre-douce)}
.total::before{content:"";position:absolute;inset:0 auto 0 0;width:4px;
  background:var(--turq)}
.total:nth-child(2)::before{background:var(--accent)}
.total .valeur{font-size:clamp(27px,7vw,40px);font-weight:800;letter-spacing:-.04em;
  line-height:1;color:var(--turq);font-variant-numeric:tabular-nums}
.total:nth-child(2) .valeur{color:var(--accent)}
.total .libelle{color:var(--texte);font-size:13.5px;font-weight:650;margin-top:7px}
.total .sous{color:var(--doux);font-size:12px;margin-top:2px}
.agregats{display:grid;grid-template-columns:1fr;gap:12px}
.carte{background:var(--carte);min-width:0;
  border:1px solid rgba(174,184,192,.16);border-radius:var(--rayon);padding:17px;
  box-shadow:var(--ombre-douce)}
.carte h3{margin:0 0 13px;font-size:15px;font-weight:750;color:var(--turq-pale)}
.carte-entete{display:flex;align-items:flex-start;justify-content:space-between;
  gap:10px;margin-bottom:13px}
.carte-entete h3{margin:0;min-width:0}
.tri-carte{display:flex;gap:3px;flex:0 0 auto;align-items:center}
.tri-carte button{position:relative;border:1px solid transparent;background:transparent;color:#7f8a93;
  border-radius:999px;width:31px;height:31px;padding:0;cursor:pointer;display:grid;place-items:center;
  transition:background .18s ease,color .18s ease,border-color .18s ease,transform .18s ease}
.tri-carte button svg{width:17px;height:17px}
.tri-carte button:hover{color:var(--texte);border-color:var(--bord);transform:translateY(-1px)}
.tri-carte button.actif{background:var(--turq-doux);border-color:var(--barre);
  color:var(--turq-pale)}
.tri-carte .priorite{position:absolute;right:-2px;top:-4px;min-width:15px;height:15px;padding:0 3px;
  border-radius:999px;background:var(--accent);color:var(--sur-accent);font-size:9.5px;
  line-height:15px;font-weight:900;text-align:center}
.tri-carte .tri-reinit{width:27px;color:#69737c}
.tri-carte .tri-reinit svg{width:15px;height:15px}
.carte h3 .sous{display:block;color:var(--doux);font-weight:450;font-size:12px;margin-top:2px}
.ligne-barre{display:grid;grid-template-columns:minmax(0,1fr) auto auto;
  grid-template-areas:"nom compte moyenne" "piste piste piste";
  column-gap:8px;row-gap:1px;
  align-items:baseline;width:100%;text-align:left;background:none;border:0;
  padding:7px 2px;font-size:14px;color:var(--texte);border-radius:11px;
  transition:background .18s ease}
button.ligne-barre{cursor:pointer}
button.ligne-barre:hover .nom{color:var(--turq-pale)}
.ligne-barre .nom{grid-area:nom;overflow-wrap:anywhere;min-width:0}
.ligne-barre .mention-propose{color:var(--doux);font-size:11px;font-weight:600}
.ligne-barre .piste{grid-area:piste;position:relative;height:16px;width:100%;background:transparent;overflow:visible}
.ligne-barre .piste::after{content:"";position:absolute;left:0;right:0;top:50%;height:1px;
  background:rgba(174,184,192,.16)}
.ligne-barre .remplissage{position:absolute;z-index:1;left:0;top:50%;height:4px;width:var(--pct);
  background:var(--turq);border-radius:999px;min-width:0;
  transform:translateY(-50%) scaleX(var(--echelle,1));
  transform-origin:left;will-change:transform;
  transition:transform var(--duree-barre,.68s) var(--courbe-douce) var(--delai-barre,0ms),
    background-color .25s ease}
.ligne-barre .point-barre{position:absolute;z-index:2;left:var(--position-point,var(--pct));top:50%;
  width:8px;height:8px;border-radius:50%;background:var(--turq);
  transform:translate(-50%,-50%);will-change:left;
  transition:left var(--duree-barre,.68s) var(--courbe-douce) var(--delai-barre,0ms),
    background-color .25s ease}
.ligne-barre.actif{background:transparent}
.ligne-barre.actif .nom{font-weight:800;color:var(--accent)}
.ligne-barre.actif .remplissage{background:var(--accent-fort)}
.ligne-barre.actif .point-barre{background:var(--accent-fort)}
.ligne-barre .compte{grid-area:compte;font-variant-numeric:tabular-nums;color:var(--texte);font-weight:850;
  font-size:15px;text-align:right;white-space:nowrap;min-width:30px}
.ligne-barre .moyenne{grid-area:moyenne;font-variant-numeric:tabular-nums;color:var(--doux);font-size:12.5px;
  font-weight:650;text-align:right;white-space:nowrap;min-width:52px}
.ligne-barre .moyenne::before{content:"|";color:#69737c;margin-right:8px;font-weight:500}
.histogramme{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:6px;
  align-items:end;height:178px;padding-top:4px}
.histogramme-colonne{height:100%;min-width:0;border:0;background:none;color:var(--doux);
  padding:0;cursor:pointer;display:grid;grid-template-rows:22px minmax(0,1fr) 24px;
  align-items:end;justify-items:center;border-radius:10px}
.histogramme-colonne:hover .histogramme-note{color:var(--turq-pale)}
.histogramme-compte{font-size:12.5px;font-weight:850;color:var(--texte);
  font-variant-numeric:tabular-nums;line-height:22px}
.histogramme-piste{width:min(30px,82%);height:100%;display:flex;align-items:flex-end;
  border-bottom:1px solid rgba(174,184,192,.28)}
.histogramme-barre{display:block;width:100%;height:var(--pct);
  background:var(--turq);border-radius:6px 6px 0 0;min-height:0;transform-origin:bottom;
  transform:scaleY(var(--echelle-y,1));will-change:transform;
  transition:transform var(--duree-barre,.68s) var(--courbe-douce) var(--delai-barre,0ms),
    background-color .25s ease}
.histogramme-colonne.actif .histogramme-barre{background:var(--accent-fort)}
.histogramme-colonne.actif .histogramme-note{color:var(--accent);font-weight:900}
.histogramme-note{font-size:13px;font-weight:750;line-height:24px;font-variant-numeric:tabular-nums}
.voir-plus{border:0;background:none;color:var(--turq);font-size:13.5px;font-weight:700;
  cursor:pointer;padding:9px 6px 0}
.liste-entete{display:flex;justify-content:space-between;align-items:center;gap:12px}
.liste-entete label{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--doux)}
.liste-entete select{width:auto;max-width:210px;padding:8px 30px 8px 11px;font-size:14px}
.livres{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:10px}
.livres li{min-width:0;animation:livre-entre .42s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i) * 24ms)}
@keyframes livre-entre{from{opacity:0;transform:translateY(12px) scale(.99)}to{opacity:1;transform:none}}
.livre{position:relative;display:grid;grid-template-columns:72px minmax(0,1fr) 54px;
  grid-template-rows:minmax(0,1fr);gap:13px;width:100%;min-height:132px;height:100%;
  text-align:left;background:var(--carte);
  border:1px solid rgba(174,184,192,.16);border-radius:20px;padding:14px;color:var(--texte);
  cursor:pointer;box-shadow:var(--ombre-douce);overflow:hidden;
  transition:transform .2s ease,border-color .2s ease}
.livre:hover{transform:translateY(-2px);border-color:rgba(69,214,208,.48)}
.livre:active{transform:scale(.992)}
.couverture{align-self:center;width:72px;height:108px;border-radius:9px;
  overflow:hidden;background:var(--carte-2);border:1px solid rgba(174,184,192,.2)}
.couverture img{display:block;width:100%;height:100%;object-fit:cover}
.couverture-vide{display:block;width:100%;height:100%;background:var(--fond-2)}
.livre-corps{min-width:0;display:flex;flex-direction:column;overflow:hidden}
.livre .titre{overflow-wrap:anywhere;min-height:2.44em;font-weight:780;font-size:17px;line-height:1.22;letter-spacing:-.015em}
.livre:hover .titre{color:var(--turq-pale)}
.livre .sous-titre-liste{display:block;color:var(--accent);font-size:13px;font-weight:650;
  margin-top:2px;overflow-wrap:anywhere}
.livre .auteur{display:block;color:var(--doux);font-size:14px;margin-top:3px;
  overflow-wrap:anywhere}
.livre .collection-liste{display:block;color:var(--accent);font-size:12.5px;font-weight:700;
  line-height:18px;min-height:36px;margin-top:auto;overflow-wrap:anywhere}
.pastilles{display:flex;flex-wrap:wrap;gap:5px;min-height:23px;margin-top:auto;
  padding-top:5px}
.pastille{border:1px solid rgba(69,214,208,.3);background:rgba(18,60,62,.45);color:var(--turq-pale);
  border-radius:999px;padding:2px 8px;font-size:11.5px;font-weight:650;text-align:center;
  overflow-wrap:anywhere;max-width:100%}
.pastille.theme{border-color:rgba(229,138,168,.38);background:rgba(71,32,47,.55);color:#f2bfd1}
.badge{align-self:start;justify-self:end;width:54px;text-align:center;font-weight:850;
  font-size:15px;color:var(--turq);
  border:1px solid var(--barre);background:rgba(18,60,62,.5);border-radius:999px;
  padding:4px 4px;font-variant-numeric:tabular-nums}
.badge.dix{background:var(--accent);border-color:var(--accent);color:var(--sur-accent)}
.badge.statut{font-weight:650;font-size:11.5px;line-height:1.2;color:var(--doux);
  border-color:var(--bord);background:rgba(35,38,41,.55);border-radius:14px}
.vide{padding:34px 18px;text-align:center;color:var(--doux);background:var(--carte);
  border:1px dashed var(--bord);border-radius:20px}
.encours-section{margin-top:26px}
.encours-section:first-of-type{margin-top:6px}
.livre-encours{grid-template-columns:72px minmax(0,1fr)}
.livre .format-liste{display:block;color:var(--turq);font-size:12.5px;line-height:18px;height:18px;
  font-weight:700;margin-top:5px;min-height:18px;overflow-wrap:anywhere}
.ajout-carte{display:none}
body.pont-actif .ajout-carte{display:grid}
.ajout-carte{border-style:dashed;border-color:rgba(69,214,208,.45)}
.ajout-plus{align-self:center;width:72px;height:108px;border-radius:9px;
  border:1px dashed rgba(69,214,208,.45);display:flex;align-items:center;
  justify-content:center;color:var(--turq)}
.ajout-plus svg{width:30px;height:30px}
.pipeline-liste{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.pipeline-carte{display:grid;grid-template-columns:60px minmax(0,1fr);gap:14px;min-height:118px;
  width:100%;text-align:left;background:var(--carte);color:var(--texte);
  border:1px solid rgba(69,214,208,.28);border-radius:20px;padding:14px;
  box-shadow:var(--ombre-douce);font:inherit}
button.pipeline-carte{cursor:pointer;transition:transform .2s ease,border-color .2s ease}
button.pipeline-carte:hover{transform:translateY(-2px);border-color:rgba(69,214,208,.48)}
.pipeline-couverture{width:60px;height:90px;border-radius:8px;overflow:hidden;
  background:var(--carte-2);border:1px solid rgba(174,184,192,.2);align-self:start}
.pipeline-couverture img{display:block;width:100%;height:100%;object-fit:cover}
.pipeline-corps{min-width:0;display:flex;flex-direction:column}
.pipeline-carte .titre{overflow-wrap:anywhere;font-weight:780;font-size:17px;line-height:1.22;min-height:2.44em;
  overflow:hidden}
.pipeline-carte .auteur{display:block;color:var(--doux);font-size:14px;margin-top:2px;
  overflow-wrap:anywhere}
.pipeline-ligne{display:block;font-size:13.5px;margin-top:8px;color:var(--texte);overflow-wrap:anywhere}
.pipeline-arrivee{display:block;font-size:13.5px;margin-top:3px;color:var(--turq-pale);
  font-weight:650;overflow-wrap:anywhere}
.pipeline-discret{display:block;color:var(--doux);font-size:13px;margin-top:3px;overflow-wrap:anywhere}
#pipeline-maj{font-size:12.5px}
.pipeline-absent{padding:20px 18px;text-align:center;color:var(--doux);
  background:var(--carte);border:1px dashed var(--bord);border-radius:20px;font-size:14px}
/* Constellations orbitales v0.5.9 : aucun cadre, aucun pincement.
   Les noeuds tournent lentement comme des planetes, les plus lies
   pres du centre, les autres sortent parfois de l'ecran puis reviennent.
   Le titre au-dessus donne une surface de defilement pour faire
   disparaitre les controles Obsidian. */
#vue-themes .titre-vue{display:none}
#vue-themes .agregats{gap:0}
.constellation-carte{position:relative;overflow:visible;background:transparent;
  padding:0;margin:0;border:0;border-radius:0;box-shadow:none}
.constellation{width:100%;height:clamp(560px,calc(100dvh - 192px),900px);
  display:block;margin:0;overflow:visible;touch-action:pan-y;user-select:none;
  -webkit-user-select:none}
.constellation .lien-theme{stroke:rgba(69,214,208,.30);stroke-linecap:round;
  transition:opacity .25s ease}
.constellation .lien-theme.faible{stroke:rgba(69,214,208,.14)}
.constellation .lien-theme.fort{stroke:rgba(69,214,208,.58)}
.constellation .lien-theme.selection{stroke:rgba(229,138,168,.88)}
.constellation.avec-selection .lien-theme:not(.selection){opacity:.06}
.constellation .noeud{cursor:pointer;touch-action:pan-y;transition:opacity .25s ease}
.constellation.avec-selection .noeud:not(.actif):not(.connecte){opacity:.28}
.constellation .zone-tactile{fill:transparent}
.constellation .centre{fill:#173f42;stroke:var(--turq);stroke-width:1.8;
  transition:fill .2s ease,stroke .2s ease,transform .2s ease;transform-box:fill-box;transform-origin:center}
.constellation .noeud:hover .centre,.constellation .noeud:focus .centre{transform:scale(1.1)}
.constellation .noeud.actif .centre{fill:var(--accent-fort);stroke:var(--accent)}
.constellation .noeud.connecte .centre{stroke:var(--turq-pale);stroke-width:3}
.constellation .nombre{fill:var(--texte);font-size:15px;font-weight:850;text-anchor:middle;pointer-events:none}
.constellation .etiquette{fill:var(--texte);font-size:16px;font-weight:680;text-anchor:middle;pointer-events:none;
  paint-order:stroke;stroke:rgba(35,38,41,.94);stroke-width:4px;stroke-linejoin:round;
  transition:opacity .25s ease}
.constellation-bascule{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:3;margin:0;
  display:grid;grid-template-columns:1fr 1fr;width:min(248px,72%);gap:2px;padding:3px;
  border:1px solid rgba(174,184,192,.24);border-radius:999px;
  background:var(--verre);backdrop-filter:blur(22px) saturate(1.08);
  -webkit-backdrop-filter:blur(22px) saturate(1.08)}
.constellation-bascule button{border:0;background:transparent;color:var(--doux);
  min-height:34px;border-radius:999px;font:inherit;font-size:13px;
  font-weight:800;cursor:pointer}
.constellation-bascule button.actif{background:var(--turq-doux);
  color:var(--turq-pale);box-shadow:inset 0 0 0 1px rgba(69,214,208,.45)}
.constellation-ouvrir{display:block;margin:2px auto 14px;max-width:calc(100% - 24px);
  border:1px solid rgba(229,138,168,.55);background:var(--accent-doux);
  color:var(--texte);border-radius:999px;min-height:40px;padding:8px 16px;
  font:inherit;font-weight:800;cursor:pointer;white-space:normal}
.constellation-vide{padding:72px 22px 36px;text-align:center;color:var(--doux)}
.frise-decennies{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 12px;scrollbar-width:none}
.frise-decennies::-webkit-scrollbar{display:none}
.frise-decennies button{flex:0 0 auto;border:1px solid rgba(69,214,208,.35);background:transparent;
  color:var(--doux);border-radius:999px;padding:7px 13px;font-size:13px;font-weight:700;cursor:pointer;
  font-variant-numeric:tabular-nums;transition:background .18s ease,color .18s ease,border-color .18s ease}
.frise-decennies button:hover{color:var(--texte);border-color:var(--turq)}
.frise-decennies button.actif{background:var(--accent);border-color:var(--accent);color:var(--sur-accent)}
.frise-decennies button b{color:var(--turq-pale);font-weight:850}
.frise-decennies button.actif b{color:var(--sur-accent)}
body.vue-epoques{overflow:hidden}
body.vue-encours .barre-outils{display:none}
/* Citation d'ouverture absente dans les trois modes Regards,
   demande de Nicolas le 23 dec. 2026, presente ailleurs. */
body.vue-regards .citation-entete{display:none}
body.vue-epoques footer{display:none}
/* En-tete Regards unifie, modele Epoques reproduit dans Themes
   et Tiers a la demande de Nicolas le 23 dec. 2026 : segmenté
   fixe en haut, les 3 pastilles classiques juste en dessous,
   contenu sous l'en-tete, aucun controle derriere un autre.
   Le panneau de filtres ouvert flotte en verre depoli. */
body.vue-regards .barre-outils{position:fixed;left:10px;top:62px;
  z-index:45;margin:0;padding:0;border:0;
  width:min(382px,calc(100vw - 20px));pointer-events:none}
body.vue-regards .barre-outils .actions-filtres,
body.vue-regards .barre-outils .panneau-filtres.ouvert{pointer-events:auto}
body.vue-regards .panneau-filtres:not(.ouvert){display:none}
body.vue-regards .panneau-contenu{max-height:calc(100dvh - 230px);
  overflow-y:auto}
body.vue-regards .app{padding-top:118px}
body.vue-epoques .app{width:100%;padding:0}
#vue-epoques.active{height:calc(100dvh - 82px - env(safe-area-inset-bottom));
  animation:none}

.chrono-cadre{position:relative;height:100%;overflow:hidden;background:var(--fond)}
.chrono-scene{height:100%;overflow-y:auto;overscroll-behavior:contain;
  scrollbar-width:none;-webkit-overflow-scrolling:touch}
.chrono-scene::-webkit-scrollbar{display:none}
.chrono-entete{position:sticky;top:0;z-index:30;height:72px;
  display:flex;align-items:flex-end;justify-content:space-between;gap:16px;
  padding:calc(10px + var(--zone-sure-haut)) 18px 8px;
  background:transparent;border-bottom:1px solid transparent;
  text-shadow:0 2px 14px rgba(0,0,0,.85),0 0 3px rgba(0,0,0,.9)}
.chrono-entete h2{margin:0;font-size:clamp(24px,6.5vw,34px);line-height:1;
  letter-spacing:-.035em}
.chrono-annee-geante{display:flex;align-items:flex-end;gap:8px;
  color:var(--turq-pale);font-size:clamp(34px,10vw,56px);line-height:.88;
  font-weight:950;letter-spacing:-.065em;font-variant-numeric:tabular-nums;
  white-space:nowrap}
.chrono-odometre{display:flex;height:1em;overflow:hidden}
.chrono-chiffre{display:block;width:.58em;height:1em;overflow:hidden}
.chrono-chiffre>span{display:flex;flex-direction:column;
  transition:transform .72s var(--courbe-douce);will-change:transform}
.chrono-chiffre i{display:block;height:1em;font-style:normal;text-align:center}
.chrono-annee-suffixe{padding-bottom:.16em;color:var(--accent);
  font-size:clamp(12px,3.2vw,16px);line-height:1;font-weight:900;
  letter-spacing:-.01em;max-width:92px;white-space:normal;text-align:left}
.strates-epoques{padding:0 16px 170px}
.strates-densite{display:flex;align-items:flex-end;gap:3px;height:26px;
  margin:2px 0;border-bottom:2px solid var(--turq-doux);padding:0 2px}
.strates-densite i{flex:1;background:var(--turq);border-radius:3px 3px 0 0;
  opacity:.85;min-height:3px}
.strates-densite i.ancien{background:var(--accent)}
.strates-densite i.trou{flex:2.2;background:transparent;height:6px!important;
  border-top:2px dashed var(--bord);border-radius:0}
.strates-densite-libelles{display:flex;justify-content:space-between;gap:8px;
  color:var(--doux);font-size:10px;font-weight:700;margin-bottom:4px}
.strates-bascule{display:grid;grid-template-columns:1fr 1fr;gap:2px;padding:2px;
  margin:6px 0 2px;border:1px solid rgba(174,184,192,.24);border-radius:999px;
  background:var(--verre);backdrop-filter:blur(22px) saturate(1.08);
  -webkit-backdrop-filter:blur(22px) saturate(1.08)}
.strates-bascule button{border:0;background:transparent;color:var(--doux);
  min-height:34px;border-radius:999px;font:inherit;font-size:13px;
  font-weight:800;cursor:pointer;padding:0 8px}
.strates-bascule button.actif{background:var(--turq-doux);color:var(--turq-pale);
  box-shadow:inset 0 0 0 1px rgba(69,214,208,.45)}
.strates-bascule button[data-epoques-mode="esprit"].actif{
  background:var(--accent-doux);color:#f3c3d2;
  box-shadow:inset 0 0 0 1px rgba(229,138,168,.5)}
.strate-epoque{border-top:1px solid var(--bord);padding:12px 0;
  scroll-margin-top:64px}
.strate-epoque.centre .strate-titre{color:var(--turq-pale)}
.strate-titre{margin:0;font-size:19px;letter-spacing:-.02em}
.strate-meta{color:var(--turq-pale);font-size:12px;font-weight:800;
  margin:3px 0 6px;font-variant-numeric:tabular-nums;line-height:1.45}
.strate-echelle{display:grid;grid-template-columns:118px minmax(0,1fr) 26px;
  gap:10px;margin:0 0 2px;padding:0 2px;color:var(--doux);font-size:10.5px;
  font-weight:700;font-variant-numeric:tabular-nums}
.strate-echelle-bornes{display:flex;justify-content:space-between}
.strates-epoques.mode-esprit .strate-echelle{display:none}
.strate-rupture{display:flex;align-items:center;gap:10px;color:var(--doux);
  font-size:11.5px;font-weight:800;padding:8px 0 2px;text-align:center}
.strate-rupture::before,.strate-rupture::after{content:"";flex:1;
  border-top:2px dashed var(--bord)}
.veine-auteur{display:grid;grid-template-columns:118px minmax(0,1fr) 26px;
  gap:10px;align-items:center;width:100%;padding:8px 2px;border:0;
  border-radius:14px;background:transparent;color:var(--texte);
  font:inherit;text-align:left;cursor:pointer;
  -webkit-tap-highlight-color:transparent;transition:opacity .2s ease,background .2s ease}
.veine-auteur:active{background:rgba(69,214,208,.08)}
.veine-nom{font-size:13px;font-weight:800;line-height:1.15;overflow-wrap:anywhere}
.veine-nom small{display:block;color:var(--doux);font-weight:650;font-size:11px;
  margin-top:2px;line-height:1.3}
.veine-ligne{position:relative;height:24px}
.veine-ligne::before{content:"";position:absolute;left:0;right:0;top:11px;
  height:3px;border-radius:99px;background:var(--turq-doux)}
.veine-point{position:absolute;top:6px;width:13px;height:13px;border-radius:50%;
  background:var(--turq);border:2px solid var(--fond);
  transform:translateX(-50%)}
.veine-point.tier-s{background:var(--accent)}
.veine-point.a-venir{background:transparent;border-color:var(--doux)}
.veine-point.en-cours{background:var(--accent);border-color:var(--fond)}
.veine-compte{color:var(--doux);font-weight:850;font-size:12px;text-align:right;
  font-variant-numeric:tabular-nums}
.strates-epoques.auteur-choisi .veine-auteur{opacity:.32}
.strates-epoques.auteur-choisi .veine-auteur.choisie{opacity:1;
  background:rgba(69,214,208,.09)}
.strates-epoques.auteur-choisi .veine-auteur.choisie .veine-ligne::before{
  background:var(--turq)}
.veine-livres{display:none;gap:10px;overflow-x:auto;padding:8px 2px 12px;
  scrollbar-width:none}
.veine-livres::-webkit-scrollbar{display:none}
.veine-livres.ouvert{display:flex}
.veine-livre{flex:0 0 64px;width:64px;padding:0;border:0;background:none;
  color:var(--texte);font:inherit;text-align:left;cursor:pointer}
.veine-couverture{display:block;width:64px;height:96px;border-radius:8px;
  overflow:hidden;background:var(--carte-2);
  border:1px solid rgba(174,184,192,.3);box-shadow:0 8px 18px rgba(0,0,0,.4)}
.veine-couverture img{display:block;width:100%;height:100%;object-fit:cover;
  pointer-events:none}
.veine-livre-titre{display:block;margin-top:6px;font-size:11px;font-weight:750;
  line-height:1.25;overflow-wrap:anywhere}
.veine-livre-meta{display:block;margin-top:2px;color:var(--turq-pale);
  font-size:10.5px;font-weight:750;font-variant-numeric:tabular-nums}
.strate-esprit{display:none}
.strates-epoques.mode-esprit .strate-esprit{display:block}
.strates-epoques.mode-esprit .veine-auteur,
.strates-epoques.mode-esprit .veine-livres{display:none}
.esprit-courants{position:relative;margin:2px 0 0 6px;padding-left:22px}
.esprit-courants::before{content:"";position:absolute;left:6px;top:0;bottom:0;
  width:5px;border-radius:99px;background:var(--turq-doux)}
.esprit-courant{position:relative;padding:10px 0;border-bottom:1px solid #30353b}
.esprit-courant:last-child{border-bottom:0}
.esprit-courant::before{content:"";position:absolute;left:-21px;top:16px;
  width:13px;height:13px;border-radius:50%;background:var(--turq);
  border:2px solid var(--fond)}
.esprit-courant.chaud::before{background:var(--accent)}
.esprit-courant h4{margin:0;font-size:15.5px}
.esprit-courant p{margin:3px 0 0;color:var(--doux);font-size:12.5px;line-height:1.45}
.esprit-barre{height:7px;background:var(--carte-2);border-radius:99px;
  margin-top:8px;overflow:hidden}
.esprit-barre i{display:block;height:100%;background:var(--turq);border-radius:99px}
.esprit-courant.chaud .esprit-barre i{background:var(--accent)}
.esprit-denominateur{color:var(--doux);font-size:12px;line-height:1.5;
  margin:8px 0 0}
.strates-legende{color:var(--doux);font-size:12px;line-height:1.55;
  padding:14px 0 0;border-top:1px solid var(--bord)}
@media(min-width:700px){
  .strates-epoques{padding-left:28px;padding-right:28px}
  .veine-auteur,.strate-echelle{grid-template-columns:170px minmax(0,1fr) 32px}
}
@media(min-width:760px){
  body.vue-epoques .app{padding-left:118px}
  #vue-epoques.active{height:100dvh}
}
@media(prefers-reduced-motion:reduce){
  .veine-auteur{transition:none}
}

/* Regards : Thèmes, Époques et Tiers sous un onglet, segmenté
   interne trois choix, pastille glissante même famille que le
   segmenté Impressions et Citations de la fiche. */
.segment-regards{display:none;position:fixed;left:10px;right:10px;
  top:10px;z-index:44;margin:0;
  grid-template-columns:repeat(3,1fr);gap:2px;padding:3px;
  border:1px solid rgba(174,184,192,.22);border-radius:999px;
  background:var(--verre);backdrop-filter:blur(26px) saturate(1.08);
  -webkit-backdrop-filter:blur(26px) saturate(1.08);
  transition:transform .25s ease}
body.vue-regards .segment-regards{display:grid}
.segment-regards-pastille{position:absolute;top:3px;bottom:3px;left:3px;
  width:calc((100% - 10px)/3);border-radius:999px;background:var(--turq-doux);
  border:1px solid rgba(69,214,208,.45);
  transition:transform .25s var(--courbe-douce)}
.segment-regards[data-regard="epoques"] .segment-regards-pastille{
  transform:translateX(calc(100% + 2px))}
.segment-regards[data-regard="tiers"] .segment-regards-pastille{
  transform:translateX(calc(200% + 4px))}
.segment-regards button{position:relative;z-index:1;border:0;background:transparent;
  color:var(--doux);min-height:38px;border-radius:999px;font-size:12.5px;
  padding:0 1px;font-weight:750;cursor:pointer;transition:color .2s ease}
.segment-regards button.actif{color:var(--turq-pale)}
/* Revisite vit dans En cours, entre lectures en cours et
   reservations : seulement les 3 prochaines questions. */
.phrases-themes{margin-top:14px}
.phrase-theme{display:block;width:100%;text-align:left;border:0;
  border-top:1px solid var(--bord);background:transparent;color:var(--texte);
  padding:13px 2px;font:inherit;cursor:pointer}
.phrase-theme:first-of-type{border-top:0}
.phrase-theme:active{opacity:.72}
.phrase-theme q{display:block;font-size:16px;line-height:1.5;quotes:"« " " »"}
.paragraphe-lie{display:block;font-size:15.5px;line-height:1.55;
  white-space:pre-line;overflow-wrap:anywhere}
.paragraphe-commentaire{display:block;color:var(--doux);font-size:15px;
  line-height:1.55;white-space:pre-line;overflow-wrap:anywhere}
.paragraphe-citation{display:block;margin:8px 0 0;padding:2px 0 2px 14px;
  border-left:3px solid var(--turq);font-size:16px;line-height:1.55;
  white-space:pre-line;overflow-wrap:anywhere}
.phrase-source{display:block;color:var(--turq-pale);font-size:12.5px;
  font-weight:750;margin-top:6px}
.phrase-type{color:var(--doux);font-weight:650}
.revisite-liste{display:grid;gap:10px;grid-auto-rows:1fr}
.revisite-carte{display:flex;gap:13px;width:100%;height:100%;min-height:264px;text-align:left;
  border:1px solid var(--bord);border-radius:18px;background:var(--carte);
  color:var(--texte);padding:12px;font:inherit;cursor:pointer}
.revisite-carte:active{transform:scale(.99)}
.revisite-couverture{flex:0 0 72px;width:72px;height:108px;border-radius:9px;
  overflow:hidden;background:var(--carte-2);align-self:flex-start}
.revisite-couverture img{display:block;width:100%;height:100%;object-fit:cover}
.revisite-texte{flex:1;min-width:0;display:flex;flex-direction:column}
.revisite-entete{display:flex;gap:8px;align-items:flex-start}
.revisite-titre{flex:1;min-width:0;font-weight:820;line-height:1.22;min-height:2.44em;
  overflow-wrap:anywhere}
.revisite-rang{color:var(--turq-pale);font-size:12px;font-weight:850;
  font-variant-numeric:tabular-nums}
.revisite-meta{color:var(--doux);font-size:12.5px;line-height:18px;min-height:18px;
  margin-top:3px;overflow-wrap:anywhere}
.revisite-etat{align-self:flex-start;margin-top:8px;border:1px solid rgba(69,214,208,.45);
  color:var(--turq-pale);border-radius:999px;padding:3px 9px;font-size:11px;
  line-height:16px;height:24px;font-weight:800;letter-spacing:.03em;
  text-transform:uppercase;white-space:nowrap}
.revisite-question{overflow-wrap:anywhere;color:var(--texte);font-size:15px;line-height:1.4;margin-top:8px}
.tiers-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:2px 2px 12px}
.tiers-actions>button{border:1px solid rgba(174,184,192,.28);background:transparent;
  color:var(--doux);border-radius:999px;min-height:34px;padding:5px 13px;
  font-size:13px;font-weight:700;cursor:pointer}
.tiers-actions>button:active{color:var(--turq-pale);border-color:rgba(69,214,208,.5)}
.tiers-actions button:disabled{opacity:.55;cursor:default}
.tiers-rail{display:flex;gap:2px;margin-left:auto;padding:3px;border-radius:999px;
  border:1px solid rgba(174,184,192,.22);background:var(--verre)}
.tiers-rail button{border:0;background:transparent;color:var(--doux);min-height:34px;
  min-width:34px;padding:4px 8px;font-weight:900}
.tier-strate{position:relative;border-radius:26px;overflow:hidden;
  padding:16px 16px 18px 20px;margin-bottom:14px;scroll-margin-top:150px;
  border:1px solid rgba(174,184,192,.14)}
.tier-strate::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;
  background:var(--strate-accent)}
.tier-fantome{position:absolute;right:-6px;top:-52px;font-size:190px;line-height:1;
  font-weight:950;color:rgba(236,239,241,.055);pointer-events:none;user-select:none}
.tier-s{--strate-accent:var(--turq);--couv:86px;background:#26343a}
.tier-a{--strate-accent:rgba(69,214,208,.75);--couv:76px;background:#293138}
.tier-b{--strate-accent:rgba(174,184,192,.7);--couv:68px;background:#2b2f34}
.tier-c{--strate-accent:rgba(174,184,192,.45);--couv:60px;background:#2d2d31}
.tier-d{--strate-accent:rgba(229,138,168,.65);--couv:54px;background:#33282e}
.tier-f{--strate-accent:var(--accent);--couv:54px;background:#3a2430}
.tier-entete{position:relative;display:flex;align-items:baseline;gap:12px;margin-bottom:14px}
.tier-lettre{font-size:46px;line-height:.95;font-weight:950;color:var(--strate-accent)}
.tier-libelle{font-size:13px;font-weight:850;letter-spacing:.14em;text-transform:uppercase}
.tier-compte{margin-left:auto;color:var(--doux);font-size:13px;font-weight:700;
  position:relative;z-index:1}
.tier-livres{position:relative;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start}
.tier-livre{position:relative;width:var(--couv);padding:0;border:0;background:none;
  cursor:pointer;text-align:left;color:var(--doux)}
.tier-couverture{display:block;width:var(--couv);height:calc(var(--couv)*1.5);
  border-radius:9px;overflow:hidden;background:var(--carte-2);
  border:1px solid rgba(174,184,192,.24)}
.tier-couverture img{display:block;width:100%;height:100%;object-fit:cover}
.tier-reco{position:absolute;top:4px;left:3px;right:3px;z-index:1;
  padding:2px 1px;border-radius:8px;background:rgba(90,32,52,.88);color:#f2bfd1;
  border:1px solid rgba(229,138,168,.55);
  font-size:min(8px,calc(var(--couv)*.118));font-weight:800;letter-spacing:-.3px;
  line-height:1.15;text-align:center;white-space:nowrap;overflow:hidden}
.tier-reco.fans{background:rgba(16,74,72,.88);color:var(--turq-pale);
  border-color:rgba(69,214,208,.55)}
@media(max-width:430px){.tier-s{--couv:74px}.tier-a{--couv:66px}
  .tier-b{--couv:60px}.tier-c{--couv:54px}.tier-d,.tier-f{--couv:50px}
  .tier-fantome{font-size:150px;top:-40px}.tiers-rail{margin-left:0}}
.navigation{position:fixed;z-index:50;left:10px;right:10px;bottom:calc(2px + env(safe-area-inset-bottom) * .45);
  display:grid;grid-template-columns:repeat(5,1fr);gap:2px;padding:6px 4px;border-radius:23px;
  border:1px solid var(--bord);background:var(--verre);
  backdrop-filter:blur(26px) saturate(1.08);-webkit-backdrop-filter:blur(26px) saturate(1.08);
  box-shadow:0 18px 45px rgba(0,0,0,.52)}
.navigation button{border:0;background:transparent;color:var(--doux);border-radius:17px;
  min-height:58px;padding:6px 1px;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:2px;font-size:10.5px;font-weight:750;cursor:pointer;white-space:nowrap;letter-spacing:-.02em;transition:background .22s ease,color .22s ease,transform .22s ease}
.navigation svg{width:20px;height:20px}
.navigation button.actif{background:var(--turq-doux);color:var(--texte)}
.navigation button:active{transform:scale(.96)}
#detail{position:fixed;inset:0;z-index:70;display:none}
#detail.ouvert{display:block}
.voile{position:absolute;inset:0;background:rgba(8,10,12,.72);opacity:0;transition:opacity .28s ease}
#detail.visible .voile{opacity:1}
.feuille{position:absolute;left:0;right:0;bottom:0;max-height:94dvh;overflow-y:auto;overflow-x:hidden;max-width:100%;overscroll-behavior:contain;
  background:var(--carte);color:var(--texte);
  border:1px solid rgba(174,184,192,.2);border-bottom:0;border-radius:27px 27px 0 0;
  padding:10px 20px calc(42px + env(safe-area-inset-bottom));box-shadow:var(--ombre);
  transform:translateY(104%);transition:transform .38s cubic-bezier(.2,.85,.25,1)}
#detail.visible .feuille{transform:none}
.poignee{width:52px;height:5px;border-radius:999px;background:#69737c;margin:2px auto 14px;touch-action:none;cursor:grab}
.entete-detail{position:sticky;top:-10px;z-index:2;display:flex;align-items:center;
  gap:10px;margin:0 -8px 8px;padding:10px 0;background:var(--carte);max-width:calc(100% + 16px)}
.entete-detail .compte{margin-right:auto}
.bouton-rond.bouton-fermer{margin-left:auto;flex:0 0 auto;width:44px;height:44px}
.bouton-rond{border:1px solid var(--bord);background:rgba(35,38,41,.82);color:var(--texte);
  border-radius:999px;min-width:42px;height:42px;padding:0 13px;font-size:15px;font-weight:750;cursor:pointer;
  display:inline-flex;align-items:center;gap:4px}
.bouton-rond svg{width:17px;height:17px;flex:0 0 auto}
.bouton-rond.bouton-fermer{padding:0;justify-content:center}
.bouton-rond[hidden]{display:none}
.detail-tete{display:grid;grid-template-columns:112px minmax(0,1fr);gap:18px;
  align-items:start;margin-bottom:4px}
.detail-couverture{width:112px;height:168px;border-radius:12px;overflow:hidden;
  background:var(--carte-2);border:1px solid rgba(174,184,192,.2)}
.detail-couverture img{display:block;width:100%;height:100%;object-fit:cover}
.detail-infos{min-width:0;padding-top:4px;display:flex;flex-direction:column}
.feuille h2.titre-livre{overflow-wrap:anywhere;font-size:clamp(26px,6.5vw,38px);line-height:1.05;letter-spacing:-.035em;margin:2px 0 4px}
.feuille .sous-titre{color:var(--accent);font-weight:700;margin:0 0 4px;line-height:1.25;overflow-wrap:anywhere}
.feuille .sous-titre:empty{display:none}
.feuille .auteur-livre{font-size:17px;line-height:1.25;min-height:1.25em;color:var(--doux);margin:0;overflow-wrap:anywhere}
.detail-pastille-unique{margin-top:9px;align-self:flex-start;display:inline-flex;align-items:center;min-height:30px;padding:4px 11px;text-align:center}
.faits{margin:18px 0 20px;border-top:1px solid rgba(174,184,192,.18)}
.fait{display:grid;grid-template-columns:172px minmax(0,1fr);gap:16px;
  padding:10px 2px;border-bottom:1px solid rgba(174,184,192,.12);align-items:baseline}
.fait dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;
  color:var(--turq-pale);font-weight:750}
.fait dd{margin:0;font-weight:650;overflow-wrap:anywhere}
.fait button.valeur-lien{border:0;background:none;padding:0;font-weight:750;font-size:15px;
  color:var(--turq);cursor:pointer;text-align:left}
.section-liens{margin-bottom:18px}
.section-liens h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);margin:0 0 9px}
.chips-themes{display:flex;flex-wrap:wrap;gap:8px}
.chip-theme{border:1px solid var(--accent-fort);background:var(--accent-doux);color:var(--texte);
  border-radius:999px;padding:8px 13px;font-size:13.5px;cursor:pointer;min-height:40px}
.chip-theme.propose{border-style:dashed;background:transparent}
.chip-theme .mention{color:var(--doux);font-size:11.5px}
.chip-theme.actif{background:var(--accent);color:var(--sur-accent);font-weight:800}
.liens-liste{list-style:none;margin:0;padding:0;border:1px solid rgba(174,184,192,.16);
  border-radius:16px;overflow:hidden;background:rgba(35,38,41,.45)}
.liens-liste li+li{border-top:1px solid rgba(174,184,192,.14)}
.lien-livre{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;
  min-height:50px;text-align:left;background:none;border:0;padding:11px 14px;font-size:15px;color:var(--texte);cursor:pointer}
.lien-livre:hover{background:rgba(69,214,208,.08)}
.lien-livre .titre{font-weight:700;min-width:0;overflow:hidden;
  overflow-wrap:anywhere}
.lien-livre .precision{color:var(--doux);font-size:12.5px;white-space:nowrap}
.lien-livre.courant{cursor:default;color:var(--doux)}
.lien-livre.courant .titre{color:var(--accent)}
.bouton-filtre{border:1px solid var(--turq);background:var(--turq-doux);color:var(--texte);
  border-radius:999px;padding:9px 15px;font-size:13.5px;font-weight:700;cursor:pointer;margin-top:10px;min-height:42px}
.note-texte{font-size:16px;line-height:1.68;max-width:72ch;overflow-wrap:break-word}
.feuille img{max-width:100%}
.note-texte h3{font-size:18px;margin:24px 0 7px;color:var(--accent)}
.note-texte h4{font-size:16px;margin:18px 0 6px;color:var(--accent)}
.note-texte p{margin:0 0 13px}
.note-texte blockquote.note-citation{margin:0 0 13px;padding:2px 0 2px 14px;
  border-left:3px solid var(--turq);color:var(--texte)}
.note-texte p.note-commentaire{color:var(--doux);font-size:14.5px;margin-bottom:7px}
.note-texte ul{margin:0 0 13px;padding-left:21px}
.note-texte .lien{color:var(--doux)}
.note-texte button.lien{border:0;background:none;padding:0;font:inherit;cursor:pointer;
  text-decoration:underline dotted;text-underline-offset:3px}
.note-texte button.lien-livre-texte{color:var(--turq)}
.note-texte button.lien-theme-texte{color:var(--accent);font-weight:700}
/* Fiche repliable : la flèche est incorporée à la ligne de séparation,
   la ligne et la flèche descendent pour découvrir les métadonnées. */
.separateur-metadonnees{position:relative;width:100%;height:48px;margin:10px 0 4px;border:0;
  background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.separateur-metadonnees::before{content:"";position:absolute;left:0;right:0;top:50%;height:1px;
  background:rgba(174,184,192,.28);transform:scaleX(.992);transform-origin:center;
  transition:transform .58s var(--courbe-douce),background-color .35s ease,opacity .35s ease}
.separateur-metadonnees .chevron{position:relative;width:34px;height:34px;
  border:1px solid rgba(174,184,192,.3);border-radius:50%;display:grid;place-items:center;
  color:var(--doux);background:var(--carte);line-height:1;

  box-shadow:0 5px 16px rgba(0,0,0,.2);will-change:transform;
  transition:transform .58s var(--courbe-ressort),color .25s ease,
    border-color .25s ease,background-color .25s ease,box-shadow .35s ease}
.separateur-metadonnees .chevron svg{width:18px;height:18px}
.separateur-metadonnees:hover .chevron{color:var(--turq-pale);border-color:var(--barre);background:var(--turq-doux)}
.separateur-metadonnees[aria-expanded="true"]::before{transform:scaleX(1);
  background:rgba(69,214,208,.42)}
.separateur-metadonnees[aria-expanded="true"] .chevron{transform:rotate(180deg);
  color:var(--turq-pale);border-color:var(--barre);background:var(--turq-doux);
  box-shadow:0 7px 20px rgba(0,0,0,.26)}
.metadonnees{height:0;opacity:0;overflow:hidden;will-change:height,opacity}
.metadonnees>div{overflow:hidden;min-height:0;opacity:.25;
  transform:translateY(-9px) scale(.996);transform-origin:top center;
  transition:transform .58s var(--courbe-douce),opacity .42s ease}
.metadonnees.ouvert>div{opacity:1;transform:none}
.metadonnees .faits{margin:14px 0 2px;border-top:0}
/* Collections */
.collections{display:grid;grid-template-columns:1fr;gap:12px}
.collection-carte{height:318px;background:var(--carte);border:1px solid rgba(174,184,192,.16);
  border-radius:22px;padding:17px;box-shadow:var(--ombre-douce);overflow:hidden;display:flex;flex-direction:column}
.collection-tete{display:flex;justify-content:space-between;gap:12px;align-items:center;height:34px}
.collection-tete>div{min-width:0}
.collection-tete h3{margin:0;font-size:21px;line-height:1.12;letter-spacing:-.025em;overflow-wrap:anywhere}
.collection-score{flex:0 0 auto;width:52px;text-align:center;border:1px solid var(--barre);border-radius:999px;
  padding:4px 2px;color:var(--turq-pale);font-weight:850;font-variant-numeric:tabular-nums}
.collection-score.dix{background:var(--accent);border-color:var(--accent);color:var(--sur-accent)}
.collection-couvertures{display:flex;gap:8px;height:108px;margin:12px 0 10px;overflow-x:auto;overflow-y:hidden;
  padding:2px 1px 4px;scrollbar-width:none}
.collection-couvertures::-webkit-scrollbar{display:none}
.collection-tome{flex:0 0 58px;width:58px;text-align:center}
.collection-couverture{position:relative;display:block;width:58px;height:87px;padding:0;border:1px solid rgba(174,184,192,.22);
  border-radius:8px;overflow:hidden;background:var(--fond-2);cursor:pointer;transition:transform .18s ease,border-color .18s ease}
.collection-couverture:hover{transform:translateY(-3px);border-color:var(--turq)}
.collection-couverture img{display:block;width:100%;height:100%;object-fit:cover}
.collection-couverture.termine{box-shadow:inset 0 -4px 0 var(--turq)}
.collection-couverture.en_cours{box-shadow:inset 0 -4px 0 var(--accent)}
.collection-couverture.a_venir{opacity:.62}
.collection-numero{display:block;height:15px;line-height:15px;color:#7f8a93;font-size:10.5px;
  font-weight:700;font-variant-numeric:tabular-nums}
.collection-tendance{height:92px;border-top:1px solid rgba(174,184,192,.16);padding-top:9px}
.collection-dates{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:baseline;
  color:var(--doux);font-size:11.5px;line-height:16px;white-space:nowrap}
.collection-dates b{color:var(--texte);font-size:12.5px;font-variant-numeric:tabular-nums}
.collection-dates .fin{text-align:right}
.collection-dates .fleche{color:var(--turq);display:inline-flex;align-items:center}
.collection-dates .fleche svg{width:16px;height:16px}
.collection-graphique{display:block;width:100%;height:64px;margin-top:3px;overflow:visible}
.collection-graphique .ligne-score{fill:none;stroke:var(--turq);stroke-width:2.6;
  stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;
  stroke-dashoffset:var(--trace-collection,0);
  transition:stroke-dashoffset .95s var(--courbe-douce) var(--delai-barre,0ms)}
.collection-graphique circle,.collection-graphique text{
  transition:opacity .5s ease var(--delai-points,0ms),
    transform .58s var(--courbe-ressort) var(--delai-points,0ms);
  transform-box:fill-box;transform-origin:center}
.collection-graphique:not(.visible) circle,
.collection-graphique:not(.visible) text{opacity:0;transform:scale(.55)}
.collection-graphique .point-score{fill:var(--fond-2);stroke:var(--turq-pale);stroke-width:2}
.collection-graphique .point-score.en_cours{stroke:var(--accent);fill:var(--accent-doux)}
.collection-graphique .point-vide{fill:var(--carte);stroke:#69737c;stroke-width:1.6}
.collection-graphique .point-vide.en_cours{stroke:var(--accent)}
.collection-graphique .point-bout{fill:var(--turq);stroke:var(--turq-pale);stroke-width:1.6}
.collection-graphique .point-bout.en_cours{fill:var(--accent);stroke:var(--accent)}
.collection-graphique .score-bout{fill:#073638;font-size:10.5px;font-weight:900;
  text-anchor:middle;pointer-events:none;font-variant-numeric:tabular-nums}
.collection-pied{display:flex;justify-content:flex-end;align-items:center;height:24px;margin-top:auto}
.collection-voir{border:0;background:none;color:var(--turq);font-size:12.5px;font-weight:800;cursor:pointer;padding:4px 0;white-space:nowrap;display:inline-flex;align-items:center;gap:2px}
.collection-voir svg{width:14px;height:14px}
/* Rétrospective */
.retrospective-appel{margin:0 0 14px;border:1px solid rgba(229,138,168,.42);background:var(--accent-doux);
  border-radius:22px;padding:16px 17px;display:flex;align-items:center;justify-content:space-between;gap:14px;box-shadow:var(--ombre-douce)}
.retrospective-appel h2{margin:0;font-size:21px;letter-spacing:-.025em}
.retrospective-appel p{margin:3px 0 0;color:#e8c7d2;font-size:13px}
.retrospective-appel button{flex:0 0 auto;border:0;border-radius:999px;background:var(--accent);color:var(--sur-accent);
  min-height:46px;padding:0 17px;font-weight:900;cursor:pointer;display:inline-flex;align-items:center;gap:7px}
.retrospective-appel button svg{width:15px;height:15px}
#retrospective{position:fixed;inset:0;z-index:90;display:none;background:#17191c;color:var(--texte);
  overscroll-behavior:none}
#retrospective.ouvert{display:block}
.retro-scene{position:relative;height:100%;width:100%;margin:0;padding:0;
  display:flex;flex-direction:column;background:#17191c;touch-action:none;
  user-select:none;-webkit-user-select:none;outline:none}
.retro-segments{position:absolute;z-index:6;left:18px;right:18px;
  top:calc(10px + var(--zone-sure-haut));display:grid;
  grid-auto-flow:column;grid-auto-columns:1fr;gap:5px;pointer-events:none}
.retro-segments i{height:4px;min-height:4px;max-height:4px;border-radius:999px;background:rgba(236,239,241,.2);overflow:hidden}
.retro-segments i b{display:block;height:100%;width:100%;border-radius:999px;background:var(--turq);
  transform:scaleX(0);transform-origin:left;will-change:transform}
.retro-segments i.passe b{transform:scaleX(1);background:var(--accent-fort);
  transition:background-color .35s ease}
.retro-fermer{position:absolute;z-index:7;right:18px;
  top:calc(24px + var(--zone-sure-haut));border:1px solid var(--bord);
  background:rgba(35,38,41,.94);color:var(--texte);
  width:42px;height:42px;border-radius:50%;cursor:pointer;
  display:grid;place-items:center;padding:0}
.retro-fermer svg{width:18px;height:18px}
.retro-fenetre{flex:1;min-height:0;overflow:hidden;touch-action:none;background:#17191c;
  user-select:none;-webkit-user-select:none;contain:paint}
.retro-fenetre button{touch-action:none}
.retro-piste{display:flex;height:100%;will-change:transform;background:#17191c;
  backface-visibility:hidden;-webkit-backface-visibility:hidden;
  transition:transform .72s var(--courbe-douce)}
.retro-piste.sans-transition{transition:none}
.retro-diapo{flex:0 0 100%;min-width:0;height:100%;display:flex;flex-direction:column;
  justify-content:center;
  padding:calc(72px + var(--zone-sure-haut)) max(20px,calc((100% - 920px)/2 + 20px))
  calc(52px + var(--zone-sure-bas));overflow:hidden;opacity:1;background:#17191c;
  transform:translateZ(0);backface-visibility:hidden;-webkit-backface-visibility:hidden}
.retro-diapo.active{opacity:1;transform:translateZ(0)}
.retro-diapo.entree>*:not(.retro-mur){animation:retro-element .74s var(--courbe-douce) both}
.retro-diapo.pre-entree>*:not(.retro-mur){opacity:.38;transform:translateY(14px)}
.retro-diapo.pre-entree .retro-couvertures button,
.retro-diapo.pre-entree .retro-ligne{opacity:.42;transform:translateY(11px)}
.retro-diapo.entree>*:nth-child(1){animation-delay:40ms}
.retro-diapo.entree>*:nth-child(2){animation-delay:105ms}
.retro-diapo.entree>*:nth-child(3){animation-delay:170ms}
.retro-diapo.entree>*:nth-child(4){animation-delay:235ms}
.retro-diapo.entree>*:nth-child(5){animation-delay:300ms}
@keyframes retro-element{from{opacity:.38;transform:translateY(14px)}
  to{opacity:1;transform:none}}
.retro-diapo.entree .retro-couvertures button,
.retro-diapo.entree .retro-ligne{
  animation:retro-cascade .68s var(--courbe-douce) both;
  animation-delay:calc(230ms + var(--i,0) * 42ms)}
@keyframes retro-cascade{from{opacity:.42;transform:translateY(11px)}
  to{opacity:1;transform:none}}
.retro-diapo{position:relative}
.retro-mur{position:absolute;inset:0;overflow:hidden;background:#17191c}
.retro-mur-couvertures{position:absolute;inset:0;display:grid;gap:2px;padding:0}
.retro-mur-couvertures button{border:0;padding:0;background:var(--carte);
  border-radius:0;overflow:hidden;min-height:0;min-width:0;cursor:pointer}
.retro-mur-couvertures img{width:100%;height:100%;object-fit:cover;display:block;
  pointer-events:none;-webkit-user-drag:none}
.retro-mur-voile{position:absolute;inset:0;background:rgba(23,25,28,.5);pointer-events:none}
.retro-mur-contenu{position:absolute;left:0;right:0;bottom:0;
  padding:26px max(24px,calc((100% - 920px)/2 + 24px))
  calc(56px + var(--zone-sure-bas));pointer-events:none}
.retro-mur-contenu .retro-sur{color:var(--turq-pale)}
.retro-mur-contenu h2{max-width:none}
.retro-mur-contenu .retro-texte{color:#d7dee3}
.retro-ligne small{display:block;color:var(--doux);font-size:12.5px;font-weight:600;margin-top:2px;
  line-height:1.35;overflow-wrap:break-word}
.retro-aide{position:absolute;z-index:6;left:18px;right:18px;
  bottom:calc(12px + var(--zone-sure-bas));min-height:24px;
  text-align:center;color:#aeb8c0;font-size:11px;font-weight:650;line-height:1.35;
  text-wrap:balance;overflow-wrap:break-word;
  pointer-events:none;text-shadow:0 1px 8px rgba(0,0,0,.8)}
.retro-aide span{color:var(--turq-pale)}
.retro-sur{color:var(--turq);font-size:12px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;margin:0 0 10px;overflow-wrap:break-word}
.retro-diapo h2{font-size:clamp(38px,10vw,76px);line-height:.98;letter-spacing:-.05em;margin:0;max-width:11ch;overflow-wrap:break-word}
.retro-diapo h2 em{font-style:normal;color:var(--accent)}
.retro-grand{font-size:clamp(80px,24vw,190px);line-height:.9;font-weight:950;letter-spacing:-.07em;color:var(--turq);font-variant-numeric:tabular-nums;max-width:100%;overflow-wrap:anywhere}
.retro-texte{font-size:clamp(18px,4.8vw,25px);line-height:1.42;color:var(--doux);max-width:34ch;margin:18px 0 0;overflow-wrap:break-word}
.retro-texte b{color:var(--texte)}
.retro-couvertures{display:grid;grid-template-columns:repeat(6,1fr);gap:7px;margin-top:24px;max-width:560px}
.retro-couvertures button{border:0;padding:0;background:var(--carte);border-radius:9px;overflow:hidden;aspect-ratio:2/3;cursor:pointer}
.retro-couvertures img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none}
.retro-livre{display:grid;grid-template-columns:128px minmax(0,1fr);gap:22px;align-items:center;margin-top:24px}
.retro-livre button{border:0;padding:0;background:var(--carte);border-radius:13px;overflow:hidden;aspect-ratio:2/3;cursor:pointer}
.retro-livre img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none}
.retro-livre>div{min-width:0}
.retro-livre h3{font-size:clamp(27px,7vw,46px);line-height:1.02;letter-spacing:-.04em;margin:0;overflow-wrap:break-word}
.retro-livre p{color:var(--doux);font-size:17px;margin:8px 0 0;overflow-wrap:break-word}
.retro-liste{display:grid;gap:8px;margin-top:20px}
.retro-ligne{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px;align-items:center;background:var(--carte);
  border:1px solid rgba(174,184,192,.16);border-radius:16px;padding:11px 14px}
/* Aucun texte coupé dans le récap : libellé et détail passent à la
   ligne au lieu d'être tronqués par une ellipse (mesuré en 402x874,
   débordements de 60 px et 9 px avant correction). La valeur reste
   à droite et peut aussi passer à la ligne si elle est longue. */
.retro-ligne b{font-size:17.5px;line-height:1.3;min-width:0;overflow-wrap:break-word}
.retro-ligne span{color:var(--turq-pale);font-weight:900;font-variant-numeric:tabular-nums;
  text-align:right;overflow-wrap:anywhere}
footer{color:var(--doux);font-size:12.5px;margin:30px 8px 0;text-align:center}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media(min-width:700px){
  .app{padding:26px 24px calc(var(--nav-bas) + 42px)}
  .totaux{grid-template-columns:repeat(4,1fr)}
  .agregats{grid-template-columns:1fr 1fr}
  .constellation-carte{grid-column:1/-1;margin:0}
  .constellation{height:clamp(620px,calc(100dvh - 170px),860px)}
  .filtres-grille{grid-template-columns:repeat(3,1fr)}
  .collections{grid-template-columns:1fr 1fr}
}
@media(min-width:760px){
  :root{--nav-bas:0px}
  .app{padding-left:118px;padding-bottom:52px}
  .navigation{left:18px;right:auto;top:50%;bottom:auto;transform:translateY(-50%);
    width:82px;grid-template-columns:1fr;border-radius:27px;padding:8px}
  .navigation button{min-height:72px}
  .feuille{left:auto;top:0;bottom:0;width:min(620px,92vw);max-height:none;height:100dvh;
    border-radius:28px 0 0 28px;border-bottom:1px solid rgba(174,184,192,.2);
    transform:translateX(104%);padding-top:18px}
  #detail.visible .feuille{transform:none}
  .poignee{display:none}
  .entete-detail{top:-18px}
}
@media(min-width:1024px){
  .app{padding-left:138px}
  .livres{grid-template-columns:1fr 1fr}
  .agregats{grid-template-columns:1fr 1fr}
  .constellation-carte{grid-column:1/-1}
}
@media(max-width:430px){
  .app{padding-left:11px;padding-right:11px}
  .citation-entete{padding:12px 2px 18px}
  .citation-ouverture{padding-left:14px}
  .barre-outils{top:7px;border-radius:18px;padding:7px}
  .liste-entete{align-items:stretch;flex-direction:column}
  .liste-entete label{justify-content:space-between}
  .liste-entete select{flex:1;max-width:none}
  .segment-statut button{font-size:12px}
  .filtres-grille{grid-template-columns:1fr 1fr}
  .histogramme{gap:3px;height:164px}
  .detail-tete{grid-template-columns:88px minmax(0,1fr);gap:14px}
  .detail-couverture{width:88px;height:132px}
  .fait{grid-template-columns:132px minmax(0,1fr);gap:12px}
  .livre{grid-template-columns:64px minmax(0,1fr) 50px;gap:11px;
    height:124px;padding:12px}
  .livre-encours{grid-template-columns:64px minmax(0,1fr)}
  .revisite-couverture{flex-basis:64px;width:64px;height:96px}
  .collection-carte{height:312px;padding:15px}
  .retro-livre{grid-template-columns:104px minmax(0,1fr);gap:17px}
  .couverture{width:64px;height:96px}
  .badge{width:50px}
}
@media(max-height:780px){
  .retro-fermer{width:38px;height:38px;margin-top:7px}
  .retro-sur{margin-bottom:7px}
  .retro-diapo h2{font-size:clamp(31px,8.4vw,50px)}
  .retro-grand{font-size:clamp(54px,16vw,104px)}
  .retro-texte{font-size:clamp(15.5px,4.2vw,20px);line-height:1.36;margin-top:12px}
  .retro-couvertures{margin-top:15px;max-width:440px;gap:6px}
  .retro-livre{grid-template-columns:92px minmax(0,1fr);gap:16px;margin-top:15px}
  .retro-livre h3{font-size:clamp(24px,6.4vw,40px)}
  .retro-livre p{font-size:15.5px;margin-top:6px}
  .retro-liste{margin-top:15px;gap:7px}
  .retro-ligne{padding:9px 12px;border-radius:14px}
  .retro-ligne b{font-size:16.5px}
  .retro-ligne small{font-size:11.5px}
  .retro-aide{margin-top:7px;min-height:21px;font-size:11.5px}
}
@media(max-height:650px){
  .retro-diapo h2{font-size:clamp(28px,7.8vw,42px)}
  .retro-grand{font-size:clamp(48px,14vw,88px)}
  .retro-texte{font-size:15px;margin-top:9px}
  .retro-liste{gap:6px;margin-top:12px}
  .retro-ligne{padding:8px 11px}
  .retro-ligne b{font-size:15.5px}
  .retro-couvertures{max-width:390px;margin-top:12px}
  .retro-livre{grid-template-columns:80px minmax(0,1fr);margin-top:12px}
}
@media(prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  *,*::before,*::after{animation-duration:.01ms!important;animation-delay:0ms!important;
    animation-iteration-count:1!important;transition-duration:.01ms!important;
    transition-delay:0ms!important}
}
</style>
</head>
<body>
<div class="app">
  <header class="citation-entete">
    <figure class="citation-ouverture" id="citation-ouverture">
      <blockquote id="citation-texte"></blockquote>
      <figcaption>
        <button class="citation-livre" id="citation-livre" type="button"></button>
        <button class="citation-autre" id="citation-autre" type="button" aria-label="Afficher une autre citation"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.2v4.4h4.4"/></svg>Autre</button>
      </figcaption>
    </figure>
  </header>

  <section class="barre-outils" aria-label="Recherche et filtres">
    <div class="barre-permanente">
      <div class="actions-filtres">
        <button class="bouton-filtres" id="bascule-filtres" type="button" aria-expanded="false" aria-controls="panneau-filtres" aria-label="Filtres" title="Filtres">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>
          <span class="compteur" id="compteur-filtres" hidden>0</span>
        </button>
        <span class="compte-visibles" id="compte-visibles" aria-live="polite"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6c-1.8-1.5-4-2-8-2v14c4 0 6.2.5 8 2 1.8-1.5 4-2 8-2V4c-4 0-6.2.5-8 2Z"/><path d="M12 6v14"/></svg><b id="compte-nombre">0</b></span>
        <button class="bouton-reinitialiser" id="reinitialiser" type="button" disabled
          aria-label="Réinitialiser tous les filtres" title="Réinitialiser les filtres">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.2v4.4h4.4"/></svg>
        </button>
      </div>
    </div>
    <div class="panneau-filtres" id="panneau-filtres">
      <div>
        <div class="panneau-contenu">
        <div class="champ-recherche">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>
          <label class="sr-only" for="f-recherche">Recherche par titre ou auteur</label>
          <input type="search" id="f-recherche" placeholder="Rechercher un titre, un auteur" autocomplete="off">
        </div>
        <div class="segment-statut" id="segment-statut" role="group" aria-label="Statut des livres"></div>
        <select id="f-statut" class="sr-only" aria-hidden="true" tabindex="-1">
          <option value="termine">Terminés</option>
          <option value="en_cours">En cours</option>
          <option value="a_venir">À venir</option>
          <option value="tous">Tous</option>
        </select>
        <div class="filtres-grille">
          <label>Année de fin
            <select id="f-annee"><option value="">Toutes</option></select>
          </label>
          <label>Catégorie
            <select id="f-categorie"><option value="">Toutes</option></select>
          </label>
          <label>Source
            <select id="f-source"><option value="">Toutes</option></select>
          </label>
          <label>Langue
            <select id="f-langue"><option value="">Toutes</option></select>
          </label>
          <label>Note minimale
            <select id="f-note">
              <option value="0">Toutes</option>
              <option value="7">7 et plus</option>
              <option value="8">8 et plus</option>
              <option value="9">9 et plus</option>
              <option value="10">10 seulement</option>
            </select>
          </label>
          <label>Durée de lecture
            <select id="f-duree">
              <option value="">Toutes</option>
              <option value="0 à 3 j">0 à 3 jours</option>
              <option value="4 à 7 j">4 à 7 jours</option>
              <option value="8 à 14 j">8 à 14 jours</option>
              <option value="15 à 30 j">15 à 30 jours</option>
              <option value="31 à 60 j">31 à 60 jours</option>
              <option value="61 j et plus">61 jours et plus</option>
            </select>
          </label>
          <label>Tier
            <select id="f-tier">
              <option value="">Tous</option>
              <option value="S">S · Incontournable</option>
              <option value="A">A · Excellent</option>
              <option value="B">B · Très bon</option>
              <option value="C">C · Bien</option>
              <option value="D">D · Moyen</option>
              <option value="F">F · Meh</option>
            </select>
          </label>
          <label>Recommandation
            <select id="f-recommandation">
              <option value="">Toutes</option>
              <option value="grand-public">Grand public</option>
              <option value="fans">Fans du genre</option>
              <option value="non">Non recommandé</option>
            </select>
          </label>
          <label>À relire
            <select id="f-relire">
              <option value="">Tous</option>
              <option value="oui">À relire</option>
              <option value="non">Pas à relire</option>
            </select>
          </label>
          <label>Décennie de première parution
            <select id="f-decennie"><option value="">Toutes</option></select>
          </label>
        </div>
        <div class="puces" id="puces" aria-live="polite"></div>
        </div>
      </div>
    </div>
  </section>

  <main>
    <section class="vue" id="vue-apercu" aria-labelledby="titre-apercu">
      <div class="titre-vue">
        <div><h2 id="titre-apercu">Aperçu</h2><p>Les chiffres et les motifs, selon les filtres actifs.</p></div>
        <span class="compte" id="agregats-compte"></span>
      </div>
      <section class="retrospective-appel" aria-label="Rétrospective de lecture">
        <div><h2 id="retro-titre">Ton année en livres</h2><p id="retro-sous"></p></div>
        <button type="button" id="lancer-retrospective"><svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l11-6.5Z"/></svg>Lancer</button>
      </section>
      <section class="totaux" id="totaux" aria-label="Totaux"></section>
      <div class="titre-vue"><div><h2>Motifs de lecture</h2><p>Toucher une barre pour filtrer, toucher encore pour retirer.</p></div></div>
      <section class="agregats" id="agregats"></section>
    </section>

    <section class="vue active" id="vue-encours" aria-label="En cours">
      <div class="encours-section">
        <div class="titre-vue"><div><h2>Lectures en cours</h2></div><span class="compte" id="encours-compte"></span></div>
        <ul class="livres" id="encours-liste"></ul>
      </div>
      <div class="encours-section" id="revisite-section">
        <div class="titre-vue"><div><h2>Revisite</h2><p>Les 3 prochaines questions, à ton rythme.</p></div><span class="compte" id="revisite-compte"></span></div>
        <div class="revisite-liste" id="revisite-liste"></div>
      </div>
      <div class="encours-section">
        <div class="titre-vue"><div><h2>Ce qui s'en vient</h2><p id="pipeline-maj"></p></div><span class="compte" id="pipeline-compte"></span></div>
        <div id="pipeline-zone"></div>
      </div>
      <div class="encours-section">
        <div class="titre-vue"><div><h2>Ensuite dans tes notes</h2></div><span class="compte" id="avenir-compte"></span></div>
        <ul class="livres" id="avenir-liste"></ul>
      </div>
    </section>

    <section class="vue" id="vue-livres" aria-labelledby="titre-livres">
      <div class="titre-vue liste-entete">
        <div><h2 id="titre-livres">Livres</h2><p><span class="compte" id="livres-compte"></span></p></div>
        <label>Trier
          <select id="tri">
            <option value="fin-desc">Fin, récent d'abord</option>
            <option value="fin-asc">Fin, ancien d'abord</option>
            <option value="note-desc">Note, haute d'abord</option>
            <option value="titre">Titre</option>
            <option value="duree-asc">Durée, courte d'abord</option>
            <option value="pages-desc">Pages, gros d'abord</option>
          </select>
        </label>
      </div>
      <ul class="livres" id="livres"></ul>
    </section>

    <div class="segment-regards" id="segment-regards" data-regard="themes" role="group" aria-label="Regards">
      <span class="segment-regards-pastille" aria-hidden="true"></span>
      <button type="button" data-regard="themes" class="actif" aria-pressed="true">Constellations</button>
      <button type="button" data-regard="epoques" aria-pressed="false">Époques</button>
      <button type="button" data-regard="tiers" aria-pressed="false">Tiers</button>
    </div>

    <section class="vue" id="vue-themes" aria-labelledby="titre-themes">
      <div class="titre-vue">
        <div><h2 id="titre-themes">Constellations</h2><p>Thèmes et livres en orbite, toucher un rond pour ses paragraphes.</p></div>
      </div>
      <section class="agregats" id="agregats-themes"></section>
    </section>

    <section class="vue" id="vue-collections" aria-labelledby="titre-collections">
      <div class="titre-vue">
        <div><h2 id="titre-collections">Collections</h2><p>Les séries comme des voyages, tome par tome. Le statut est ignoré ici pour montrer la progression complète, les autres filtres sont respectés.</p></div>
        <span class="compte" id="collections-compte"></span>
      </div>
      <section class="collections" id="collections"></section>
    </section>

    <section class="vue" id="vue-epoques" aria-labelledby="titre-epoques">
      <div class="chrono-cadre" id="chrono-cadre">
        <div class="chrono-scene" id="chrono-scene" tabindex="0"
             aria-label="Strates d'auteurs par époque de première parution">
          <header class="chrono-entete">
            <h2 id="titre-epoques">Époques</h2>
            <div class="chrono-annee-geante" id="chrono-annee-geante"
                 role="status" aria-label="Année au centre : vers 750 av. J.-C.">
              <span class="chrono-odometre" aria-hidden="true">
                <span class="chrono-chiffre"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>
                <span class="chrono-chiffre"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>
                <span class="chrono-chiffre"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>
                <span class="chrono-chiffre"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>
              </span>
              <span class="chrono-annee-suffixe" id="chrono-annee-suffixe">av. J.-C.</span>
            </div>
          </header>
          <div id="frise-epoques"></div>
        </div>
        <div class="chrono-ligne-fixe" aria-hidden="true"></div>
      </div>
    </section>
    <section class="vue" id="vue-tiers" aria-label="Tiers">
      <div class="tiers-actions">
        <button type="button" id="exporter-tiers-png">Image</button>
        <button type="button" id="exporter-tiers-md">Texte</button>
        <span id="tiers-statut" class="sr-only" aria-live="polite"></span>
        <span class="tiers-rail" role="group" aria-label="Aller au tier">
          <button type="button" data-tier-aller="S">S</button><button type="button" data-tier-aller="A">A</button><button type="button" data-tier-aller="B">B</button><button type="button" data-tier-aller="C">C</button><button type="button" data-tier-aller="D">D</button><button type="button" data-tier-aller="F">F</button>
        </span>
      </div>
      <div id="tiers-rangees"></div>
    </section>
  </main>

  <footer id="pied"></footer>
</div>

<nav class="navigation" aria-label="Navigation principale">
  <button type="button" data-vue="apercu">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-8M22 19H2"/></svg>
    <span>Aperçu</span>
  </button>
  <button type="button" data-vue="livres">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v17.5H7.5A2.5 2.5 0 0 0 5 22Z"/><path d="M5 19.5V4.5M20 19.5H7.5"/></svg>
    <span>Livres</span>
  </button>
  <button type="button" data-vue="collections">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 20V7M12 20V4M19 20v-9"/><path d="M3 20h18"/></svg>
    <span>Collections</span>
  </button>
  <button type="button" data-vue="regards">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="6" cy="7" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="17" r="2.5"/><path d="m8.2 8.2 2.2 6M15.8 8l-2.3 6M8.5 7h7"/></svg>
    <span>Regards</span>
  </button>
  <button type="button" data-vue="encours" class="actif" aria-current="page">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 21c-1.8-1.6-4-2.4-6.5-2.4H4V5.2h1.5C8 5.2 10.2 6 12 7.6c1.8-1.6 4-2.4 6.5-2.4H20v13.4h-1.5c-2.5 0-4.7.8-6.5 2.4Z"/><path d="M12 7.6V21"/></svg>
    <span>En cours</span>
  </button>
</nav>

<div id="detail" role="dialog" aria-modal="true" aria-label="Détail du livre" aria-hidden="true">
  <div class="voile" id="voile-detail"></div>
  <div class="feuille" id="feuille"></div>
</div>

<div id="retrospective" role="dialog" aria-modal="true" aria-label="Rétrospective de lecture" aria-hidden="true">
  <div class="retro-scene" id="retro-scene" tabindex="-1">
    <div class="retro-segments" id="retro-segments" aria-hidden="true"></div>
    <button class="retro-fermer" id="retro-fermer" type="button" aria-label="Fermer la rétrospective"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="retro-fenetre" id="retro-fenetre"><div class="retro-piste" id="retro-piste"></div></div>
    <div class="retro-aide" id="retro-aide"><span>Glisser</span> ou toucher les côtés · maintenir pour mettre en pause</div>
  </div>
</div>

<script>
"use strict";
const LIVRES = __DONNEES__;
const CITATIONS = __CITATIONS__;
const PIPELINE = __PIPELINE__;

const MOIS = ["janv.","févr.","mars","avr.","mai","juin","juill.","août","sept.","oct.","nov.","déc."];
const etat = {recherche:"", statut:"termine", annee:"", categorie:"", source:"",
              langue:"", noteMin:0, noteExacte:0, duree:"", decennie:"", auteur:"", tier:"", recommandation:"", relire:"", tri:"fin-desc",
              auteursTous:false, liesA:"", serie:"", recommandePar:""};
const DEFAUT = JSON.stringify(etat);
const PAR_FICHIER = new Map(LIVRES.map(l => [l.fichier, l]));
let constellationMode = "themes";
let constellationTheme = null;
let constellationLivre = null;
/* Temps orbital conserve entre rendus : selectionner un noeud met
   le ciel en pause sans le faire sauter, deselectionner le relance
   exactement ou il etait. */
const constellationOrbites = {
  themes:{temps:0, dernier:0}, livres:{temps:0, dernier:0}};
const PAR_BASE = new Map(LIVRES.map(l => [l.fichier.replace(/\.md$/, ""), l]));
const THEMES_CONNUS = new Set(LIVRES.flatMap(l => [...l.themes, ...l.themesProposes]));
const THEMES_PROPOSES_SEULEMENT = new Set(
  [...THEMES_CONNUS].filter(t => !LIVRES.some(l => l.themes.includes(t))));
function themesDe(l){ return [...l.themes, ...l.themesProposes]; }
function sectionTexte(texte, nom){
  const lignes = String(texte || "").split("\n");
  let dans = false; const sortie = [];
  for(const ligne of lignes){
    const titre = ligne.match(/^##\s+(.+?)\s*$/);
    if(titre){ dans = titre[1] === nom; continue; }
    if(dans) sortie.push(ligne);
  }
  return sortie.join("\n").trim();
}
function introspectionDe(l){
  const section = sectionTexte(l && l.texte, "Question d’introspection");
  if(!section) return null;
  const mq = section.match(/\*\*Question(?:\s*\([^)]*\))?\s*:\*\*\s*([\s\S]*?)(?=\n\s*\*\*Réponse\s*:\*\*|$)/);
  const mr = section.match(/\*\*Réponse\s*:\*\*\s*([\s\S]*)$/);
  const question = mq ? mq[1].trim() : "";
  const reponse = mr ? mr[1].trim() : "";
  if(!question) return null;
  return {question, reponse, enAttente:!reponse, section};
}
function ordreRevisite(l){
  return l.revisiteOrdre == null ? Number.MAX_SAFE_INTEGER : l.revisiteOrdre;
}
function livresRevisite(){
  return LIVRES.filter(l => l.statut === "termine").map(l => {
    const intro = introspectionDe(l);
    return {l, intro, groupe:intro ? (intro.enAttente ? 0 : 1) : 2};
  }).sort((a,b) => a.groupe - b.groupe ||
    ordreRevisite(a.l) - ordreRevisite(b.l) ||
    String(b.l.fin || "").localeCompare(String(a.l.fin || "")) ||
    a.l.titre.localeCompare(b.l.titre, "fr"));
}
function rendreRevisite(){
  const zone = document.getElementById("revisite-liste");
  if(!zone) return;
  const toutes = livresRevisite();
  const entrees = toutes.filter(e => e.groupe === 0).slice(0, 3);
  const attente = toutes.filter(e => e.groupe === 0).length;
  const compte = document.getElementById("revisite-compte");
  if(compte) compte.textContent = attente + (attente > 1 ? " en attente" : " en attente");
  if(!entrees.length){
    zone.innerHTML = `<p class="vide">Aucune question en attente.</p>`;
    return;
  }
  zone.innerHTML = entrees.map(({l, intro, groupe}) => {
    const etat = groupe === 0 ? ["Question en attente", ""]
      : groupe === 1 ? ["Répondu", " repondu"] : ["Question à venir", " attente"];
    const couverture = l.couverture
      ? `<span class="revisite-couverture"><img src="data:image/jpeg;base64,${l.couverture}" alt=""></span>`
      : `<span class="revisite-couverture"></span>`;
    return `<button type="button" class="revisite-carte" data-ouvrir="${echapper(l.fichier)}">` +
      couverture + `<span class="revisite-texte">` +
      `<span class="revisite-entete"><span class="revisite-titre">${echapper(l.titre)}</span>` +
      `<span class="revisite-rang">#${l.revisiteOrdre == null ? "·" : l.revisiteOrdre}</span></span>` +
      `<span class="revisite-meta">${echapper(l.auteurs.join(", "))}</span>` +
      `<span class="revisite-etat${etat[1]}">${etat[0]}</span>` +
      (intro ? `<span class="revisite-question">${echapper(intro.question)}</span>` : "") +
      `</span></button>`;
  }).join("");
}
function nettoyerPhrase(brut){
  return String(brut || "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, cible, alias) => alias || cible)
    .replace(/^>\s?/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ").trim();
}
function contientWikilien(texte, cible){
  const echappe = String(cible).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("\\[\\[" + echappe + "(?:\\|[^\\]]+)?\\]\\]").test(texte);
}
function nettoyerParagraphe(brut){
  return String(brut || "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
      (m, cible, alias) => alias || cible)
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n").trim();
}
function sectionsNote(texte){
  const sections = [];
  let nom = "Note";
  let lignes = [];
  const pousser = () => {
    const corps = lignes.join("\n").trim();
    if(corps) sections.push({nom, corps});
  };
  for(const ligne of String(texte || "").split("\n")){
    const titre = ligne.match(/^#{1,4}\s+(.+?)\s*$/);
    if(titre){ pousser(); nom = titre[1]; lignes = []; }
    else lignes.push(ligne);
  }
  pousser();
  return sections;
}
const ORDRE_SECTIONS_LIEES = ["Contexte", "Impressions", "Good quotes",
  "Final note", "Thèmes", "Question d’introspection", "Note"];
/* Paragraphes lies, v0.5.7 : le paragraphe complet qui porte le
   wikilien, jamais une phrase decoupee ni reformulee. Dans Good
   quotes, un commentaire lie amene la citation qui le suit, et une
   citation liee amene le commentaire qui la precede. Aucune liste
   codee en dur : tout vient des wikiliens presents dans les notes. */
function paragraphesLies(liste, estLie){
  const sorties = [];
  const vus = new Set();
  for(const l of liste){
    if(!l.texte) continue;
    for(const section of sectionsNote(l.texte)){
      const paragraphes = section.corps.split(/\n\s*\n/)
        .map(x => x.trim()).filter(Boolean);
      const estCitation = paragraphe => {
        const lignes = paragraphe.split("\n").filter(x => x.trim());
        return lignes.length > 0 &&
          lignes.every(x => /^\s*>/.test(x));
      };
      const ajouter = (index, commentaire, citation) => {
        const cle = l.fichier + "|" + section.nom + "|" + index +
          "|" + commentaire + "|" + citation;
        if(vus.has(cle)) return;
        vus.add(cle);
        sorties.push({l, section:section.nom, index,
          commentaire:nettoyerParagraphe(commentaire),
          citation:nettoyerParagraphe(
            String(citation || "").replace(/^\s*>\s?/gm, ""))});
      };
      paragraphes.forEach((paragraphe, index) => {
        if(!estLie(paragraphe, l)) return;
        if(section.nom === "Good quotes"){
          if(estCitation(paragraphe)){
            const avant = paragraphes[index - 1];
            ajouter(index,
              avant && !estCitation(avant) ? avant : "", paragraphe);
          } else {
            const apres = paragraphes[index + 1];
            ajouter(index, paragraphe,
              apres && estCitation(apres) ? apres : "");
          }
        } else {
          ajouter(index, paragraphe, "");
        }
      });
    }
  }
  const rangSection = nom => {
    const i = ORDRE_SECTIONS_LIEES.indexOf(nom);
    return i < 0 ? ORDRE_SECTIONS_LIEES.length : i;
  };
  return sorties.filter(c => c.commentaire || c.citation).sort((a,b) =>
    String(a.l.fin || "9999").localeCompare(String(b.l.fin || "9999")) ||
    a.l.titre.localeCompare(b.l.titre, "fr") ||
    rangSection(a.section) - rangSection(b.section) ||
    a.index - b.index);
}
function rendreParagraphes(candidates, titre){
  const affichees = candidates.slice(0, 20);
  if(!affichees.length) return "";
  return `<div class="carte phrases-themes"><h3>${echapper(titre)}</h3>` +
    affichees.map(c =>
      `<button type="button" class="phrase-theme" data-ouvrir="${echapper(c.l.fichier)}">` +
      (c.commentaire
        ? `<span class="${c.citation ? "paragraphe-commentaire" : "paragraphe-lie"}">${echapper(c.commentaire)}</span>`
        : "") +
      (c.citation
        ? `<span class="paragraphe-citation">${echapper(c.citation)}</span>` : "") +
      `<span class="phrase-source">${echapper(c.l.titre)}` +
      (c.l.fin ? " · " + dateFr(c.l.fin) : "") +
      ` <span class="phrase-type">· ${echapper(c.section)}</span></span></button>`).join("") +
    (candidates.length > affichees.length
      ? `<p class="vide">${candidates.length - affichees.length} autre(s) paragraphe(s) lié(s) dans la sélection.</p>` : "") +
    `</div>`;
}
function phrasesThemes(liste){
  if(!liste.some(l => l.texte) || !constellationTheme) return "";
  const candidates = paragraphesLies(liste, paragraphe =>
    contientWikilien(paragraphe, constellationTheme));
  return rendreParagraphes(candidates,
    "Tes paragraphes · " + constellationTheme);
}
function paragraphesLivre(liste){
  const choisi = constellationLivre
    ? PAR_FICHIER.get(constellationLivre) : null;
  if(!choisi) return "";
  const base = choisi.fichier.replace(/\.md$/, "");
  const bases = new Set(liste.map(l => l.fichier.replace(/\.md$/, "")));
  const candidates = paragraphesLies(liste, (paragraphe, l) => {
    if(l.fichier !== choisi.fichier)
      return contientWikilien(paragraphe, base);
    const liens = [...paragraphe.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)]
      .map(m => m[1].trim());
    return liens.some(cible => cible !== base && bases.has(cible));
  });
  return rendreParagraphes(candidates,
    "Tes paragraphes · " + choisi.titre);
}
const TIERS = [["S","Incontournable"],["A","Excellent"],["B","Très bon"],
               ["C","Bien"],["D","Moyen"],["F","Meh"]];
const LIBELLE_TIER = Object.fromEntries(TIERS);
const LIBELLE_RECO = {"grand-public":"Grand public", fans:"Fans du genre"};
function recoDe(l){
  return l.recommandation === "oui" ? "grand-public" : l.recommandation;
}
let regardActif = "themes";

function echapper(s){
  return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function nombre(n){
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
function decimal(n){
  return n.toFixed(1).replace(".", ",");
}
function dateFr(iso){
  if(!iso) return "";
  const [a,m,j] = iso.split("-").map(Number);
  return j + " " + MOIS[m-1] + " " + a;
}
function duree(l){
  if(!l.debut || !l.fin) return null;
  return Math.round((Date.parse(l.fin) - Date.parse(l.debut)) / 86400000);
}
const TRANCHES_DUREE = [[0,3,"0 à 3 j"],[4,7,"4 à 7 j"],[8,14,"8 à 14 j"],
                        [15,30,"15 à 30 j"],[31,60,"31 à 60 j"],
                        [61,Infinity,"61 j et plus"]];
function trancheDuree(l){
  const d = duree(l);
  if(d == null) return null;
  const t = TRANCHES_DUREE.find(([min,max]) => d >= min && d <= max);
  return t ? t[2] : null;
}
function anneePremiere(l){
  const m = String(l.premiereParution || "").match(/^(-?\d+)/);
  return m ? Number(m[1]) : null;
}
function decennieDe(l){
  const a = anneePremiere(l);
  if(a == null) return null;
  return a < 1900 ? "Avant 1900" : "Années " + Math.floor(a / 10) * 10;
}
function cleDecennie(nom){
  return nom === "Avant 1900" ? 0 : Number(nom.slice(7));
}
function formatPremiere(v){
  if(!v) return null;
  const m = String(v).match(/^(-?\d+)(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if(!m) return v;
  const annee = Number(m[1]);
  if(annee < 0) return "vers " + (-annee) + " av. J.-C.";
  if(m[2] && m[3]) return dateFr(v);
  if(m[2]) return MOIS[Number(m[2]) - 1] + " " + annee;
  return annee < 1000 ? "vers " + annee : String(annee);
}
function mediane(vals){
  if(!vals.length) return null;
  const t = [...vals].sort((a,b) => a-b);
  const m = Math.floor(t.length/2);
  return t.length % 2 ? t[m] : (t[m-1]+t[m])/2;
}
function moyenne(vals){
  return vals.length ? vals.reduce((a,b) => a+b, 0) / vals.length : null;
}
function normaliser(s){
  return (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

let vueActive = "encours";
let pileDetail = [];
let detailCourant = "";
let declencheurDetail = null;
let animationTotaux = 0;
let valeursTotauxPrecedentes = [];
let citationCourante = -1;
const trisCartes = {};
const MOUVEMENT_REDUIT = window.matchMedia("(prefers-reduced-motion: reduce)");
const lignesVues = new Set();
const valeursLignes = new Map();
let observateurLignes = null;
let constellationRaf = 0;
let constellationSupprimerClicJusqua = 0;


function afficherCitation(){
  const figure = document.getElementById("citation-ouverture");
  if(!CITATIONS.length){ figure.hidden = true; return; }
  let index = Math.floor(Math.random() * CITATIONS.length);
  if(CITATIONS.length > 1){
    while(index === citationCourante)
      index = Math.floor(Math.random() * CITATIONS.length);
  }
  citationCourante = index;
  const citation = CITATIONS[index];
  const livre = PAR_FICHIER.get(citation.fichier);
  document.getElementById("citation-texte").textContent = citation.texte;
  const bouton = document.getElementById("citation-livre");
  bouton.textContent = livre
    ? livre.titre + " · " + livre.auteurs.join(", ") : "";
  bouton.dataset.fichierCitation = citation.fichier;
  figure.classList.remove("changement");
  void figure.offsetWidth;
  figure.classList.add("changement");
}

function majCompteurVisibles(){
  const liste = filtres();
  const n = vueActive === "epoques"
    ? liste.filter(l => anneePremiere(l) != null).length
    : vueActive === "tiers"
      ? liste.filter(l => l.tier).length
        : liste.length;
  document.getElementById("compte-nombre").textContent = n;
  document.getElementById("compte-visibles").setAttribute("aria-label", n + " livres visibles");
  document.getElementById("compte-visibles").setAttribute("aria-label",
    n + (n > 1 ? " livres visibles" : " livre visible"));
}
function changerVue(nom, defiler = true){
  if(nom === "regards") nom = regardActif;
  if(["themes","epoques","tiers"].includes(nom)) regardActif = nom;
  vueActive = nom;
  const regards = ["themes","epoques","tiers"].includes(nom);
  document.body.classList.toggle("vue-regards", regards);
  document.body.classList.toggle("vue-epoques", nom === "epoques");
  document.body.classList.toggle("vue-encours", nom === "encours");
  document.querySelectorAll(".vue").forEach(v =>
    v.classList.toggle("active", v.id === "vue-" + nom));
  document.querySelectorAll("[data-vue]").forEach(b => {
    const actif = b.dataset.vue === nom ||
      (b.dataset.vue === "regards" && regards);
    b.classList.toggle("actif", actif);
    if(actif) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  const segment = document.getElementById("segment-regards");
  if(segment){
    segment.dataset.regard = regardActif;
    segment.querySelectorAll("[data-regard]").forEach(b => {
      const actif = b.dataset.regard === regardActif;
      b.classList.toggle("actif", actif);
      b.setAttribute("aria-pressed", actif ? "true" : "false");
    });
    /* Le segmenté ne bouge jamais de parent : le déplacer dans
       l'en-tête chrono le mettait dans le placeholder caché du
       pont plugin, donc coincé sans retour vers Thèmes et
       Tiers, capture du 23 déc. 2026. En-tête fixe identique
       dans les modes Regards depuis la v0.4.2. */
  }
  if(defiler){
    if(regards){
      /* En-tête fixe, contenu déjà décalé sous lui : arriver en
         haut, aucun saut ni trou, citation absente en Regards. */
      window.scrollTo({top:0, behavior:"auto"});
    } else {
      const cible = document.querySelector(".barre-outils");
      const y = cible ? Math.max(0, cible.offsetTop - 8) : 0;
      window.scrollTo({top:y, behavior:MOUVEMENT_REDUIT.matches ? "auto" : "smooth"});
    }
  }
  majCompteurVisibles();
  if(nom === "epoques") requestAnimationFrame(majRoueEpoques);
}

function synchroniserStatut(){
  document.querySelectorAll("[data-statut]").forEach(b => {
    const actif = b.dataset.statut === etat.statut;
    b.classList.toggle("actif", actif);
    b.setAttribute("aria-pressed", actif ? "true" : "false");
  });
  const sel = document.getElementById("f-statut");
  if(sel) sel.value = etat.statut;
}

function compterFiltres(){
  let n = 0;
  if(etat.recherche.trim()) n++;
  if(etat.statut !== "termine") n++;
  for(const cle of ["annee","categorie","source","langue","duree","decennie",
                    "auteur","tier","recommandation","relire","liesA","serie","recommandePar"])
    if(etat[cle]) n++;
  if(etat.noteMin) n++;
  if(etat.noteExacte) n++;
  return n;
}

function animerTotaux(){
  const elements = [...document.querySelectorAll("#totaux .valeur")];
  const cibles = elements.map(el => el.dataset.valeur || el.textContent);
  cancelAnimationFrame(animationTotaux);
  const analyser = texte => {
    const m = String(texte).match(/^([0-9][0-9\s]*(?:,[0-9]+)?)(.*)$/);
    if(!m) return null;
    return {valeur:Number(m[1].replace(/\s/g, "").replace(",", ".")),
            decimales:m[1].includes(",") ? 1 : 0, suffixe:m[2]};
  };
  const formater = (valeur, modele) => {
    if(modele.decimales) return decimal(valeur) + modele.suffixe;
    return nombre(valeur) + modele.suffixe;
  };
  const modeles = cibles.map(analyser);
  if(MOUVEMENT_REDUIT.matches){
    elements.forEach((el,i) => { el.textContent = cibles[i]; });
    valeursTotauxPrecedentes = modeles.map(m => m ? m.valeur : null);
    return;
  }
  const departs = modeles.map((m,i) =>
    m && valeursTotauxPrecedentes[i] != null ? valeursTotauxPrecedentes[i] : 0);
  const debut = performance.now();
  const dureeAnimation = 520;
  const pas = maintenant => {
    const t = Math.min(1, (maintenant - debut) / dureeAnimation);
    const adouci = 1 - Math.pow(1 - t, 3);
    elements.forEach((el,i) => {
      if(!modeles[i]){ el.textContent = cibles[i]; return; }
      const valeur = departs[i] + (modeles[i].valeur - departs[i]) * adouci;
      el.textContent = t === 1 ? cibles[i] : formater(valeur, modeles[i]);
    });
    if(t < 1) animationTotaux = requestAnimationFrame(pas);
    else valeursTotauxPrecedentes = modeles.map(m => m ? m.valeur : null);
  };
  animationTotaux = requestAnimationFrame(pas);
}

function filtres(ignorerStatut = false){
  const q = normaliser(etat.recherche.trim());
  return LIVRES.filter(l => {
    if(!ignorerStatut && etat.statut !== "tous" && l.statut !== etat.statut) return false;
    if(etat.annee && !(l.fin && l.fin.startsWith(etat.annee))) return false;
    if(etat.categorie && !l.categories.includes(etat.categorie)) return false;
    if(etat.source && l.source !== etat.source) return false;
    if(etat.langue && l.langue !== etat.langue) return false;
    if(etat.noteMin && !(l.note != null && l.note >= etat.noteMin)) return false;
    if(etat.noteExacte && l.note !== etat.noteExacte) return false;
    if(etat.duree && trancheDuree(l) !== etat.duree) return false;
    if(etat.decennie && decennieDe(l) !== etat.decennie) return false;
    if(etat.auteur && !l.auteurs.includes(etat.auteur)) return false;
    if(etat.tier && l.tier !== etat.tier) return false;
    if(etat.recommandation === "non" && recoDe(l)) return false;
    if(etat.recommandation && etat.recommandation !== "non" &&
       recoDe(l) !== etat.recommandation) return false;
    if(etat.relire === "oui" && l.relire !== "oui") return false;
    if(etat.relire === "non" && l.relire === "oui") return false;
    if(etat.serie && !(l.collection && l.collection.nom === etat.serie)) return false;
    if(etat.recommandePar && l.recommandePar !== etat.recommandePar) return false;
    if(etat.liesA){
      const ancre = PAR_FICHIER.get(etat.liesA);
      const proches = new Set([etat.liesA, ...(ancre ? ancre.liens : []),
                               ...(ancre ? ancre.liensEntrants : [])]);
      if(!proches.has(l.fichier)) return false;
    }
    if(q && !normaliser(l.titre + " " + (l.sousTitre||"") + " " +
        (l.titreOriginal||"") + " " + l.auteurs.join(" ")).includes(q)) return false;
    return true;
  });
}

function rendreTotaux(liste){
  const termines = liste.filter(l => l.statut === "termine");
  const pages = liste.filter(l => l.pages != null);
  const sousPages = pages.length < liste.length
    ? "connues pour " + pages.length + " livres sur " + liste.length : "";
  const notes = liste.filter(l => l.note != null).map(l => l.note);
  const durees = liste.map(duree).filter(d => d != null);
  const ppj = liste.filter(l => l.pages != null && duree(l) > 0)
                   .map(l => l.pages / duree(l));
  const libelleLivres = etat.statut === "termine" ? "livres terminés"
    : etat.statut === "en_cours" ? "livres en cours"
    : etat.statut === "a_venir" ? "livres à venir" : "livres";
  const cartes = [
    [nombre(liste.length), libelleLivres,
     termines.length !== liste.length ? "dont " + nombre(termines.length) + " terminés" : ""],
    [nombre(pages.reduce((a,l) => a + l.pages, 0)),
     etat.statut === "a_venir" ? "pages à lire"
       : etat.statut === "en_cours" ? "pages en cours"
       : etat.statut === "tous" ? "pages" : "pages lues", sousPages],
    [notes.length ? decimal(moyenne(notes)) + " / 10" : "n/d", "note moyenne",
     notes.length ? "sur " + notes.length + " livres notés" : ""],
    [durees.length ? nombre(mediane(durees)) + " j" : "n/d", "durée médiane par livre",
     ppj.length ? "environ " + nombre(mediane(ppj)) + " pages par jour" : ""],
  ];
  document.getElementById("totaux").innerHTML = cartes.map(c =>
    `<div class="total"><div class="valeur" data-valeur="${echapper(c[0])}">${echapper(c[0])}</div>` +
    `<div class="libelle">${c[1]}</div>` +
    (c[2] ? `<div class="sous">${c[2]}</div>` : "") + `</div>`).join("");
  animerTotaux();
}

function rendrePuces(){
  const puces = [];
  if(etat.recherche.trim())
    puces.push(["recherche", "", "Recherche : " + etat.recherche.trim(), ""]);
  if(etat.statut !== "termine")
    puces.push(["statut", "", "Statut : " +
      ({en_cours:"En cours", a_venir:"À venir", tous:"Tous"})[etat.statut], ""]);
  if(etat.annee) puces.push(["annee", "", "Année : " + etat.annee, ""]);
  if(etat.categorie) puces.push(["categorie", "", "Catégorie : " + etat.categorie, ""]);
  if(etat.source) puces.push(["source", "", "Source : " + etat.source, ""]);
  if(etat.langue) puces.push(["langue", "", "Langue : " + etat.langue, ""]);
  if(etat.noteMin) puces.push(["noteMin", "", "Note minimale : " + etat.noteMin, ""]);
  if(etat.duree) puces.push(["duree", "", "Durée : " + etat.duree, ""]);
  if(etat.decennie) puces.push(["decennie", "", "Décennie : " + etat.decennie, ""]);
  if(etat.auteur) puces.push(["auteur", "", "Auteur : " + etat.auteur, ""]);
  if(etat.tier) puces.push(["tier", "", "Tier : " + etat.tier + " · " + LIBELLE_TIER[etat.tier], ""]);
  if(etat.recommandation) puces.push(["recommandation", "",
    LIBELLE_RECO[etat.recommandation] || "Non recommandé", ""]);
  if(etat.relire) puces.push(["relire", "",
    etat.relire === "oui" ? "À relire" : "Pas à relire", ""]);
  if(etat.noteExacte) puces.push(["noteExacte", "", "Note : " + etat.noteExacte, ""]);
  if(etat.liesA){
    const ancre = PAR_FICHIER.get(etat.liesA);
    puces.push(["liesA", "", "Liés à : " + (ancre ? ancre.titre : ""), ""]);
  }
  if(etat.serie) puces.push(["serie", "", "Série : " + etat.serie, ""]);
  if(etat.recommandePar)
    puces.push(["recommandePar", "", "Recommandé par : " + etat.recommandePar, ""]);
  const modifie = JSON.stringify(etat) !== DEFAUT;
  document.getElementById("puces").innerHTML =
    puces.map(p => `<span class="puce ${p[3]}">${echapper(p[2])}` +
      `<button data-retirer="${p[0]}" data-valeur="${echapper(p[1])}" ` +
      `aria-label="Retirer le filtre ${echapper(p[2])}">${ICONES.fermer}</button></span>`).join("");
  const nombreFiltres = compterFiltres();
  const compteurFiltres = document.getElementById("compteur-filtres");
  compteurFiltres.textContent = nombreFiltres;
  compteurFiltres.hidden = nombreFiltres === 0;
  const basculeFiltres = document.getElementById("bascule-filtres");
  basculeFiltres.classList.toggle("actif", nombreFiltres > 0);
  basculeFiltres.setAttribute("aria-label", nombreFiltres > 0
    ? "Filtres, " + nombreFiltres + " actifs" : "Filtres");
  const boutonReinitialiser = document.getElementById("reinitialiser");
  if(boutonReinitialiser){
    boutonReinitialiser.disabled = !modifie && nombreFiltres === 0;
    boutonReinitialiser.classList.toggle("actif", modifie || nombreFiltres > 0);
  }
  synchroniserStatut();
}

function regrouper(liste, cleFn){
  const map = new Map();
  for(const l of liste){
    for(const cle of cleFn(l)){
      if(cle == null || cle === "") continue;
      if(!map.has(cle)) map.set(cle, []);
      map.get(cle).push(l);
    }
  }
  return [...map.entries()];
}

// Une seule famille d'icônes pour toutes les flèches et chevrons :
// trait de 2,2, bouts ronds. La rotation est un arc antihoraire
// ouvert aux trois quarts, pointe en coin en haut à gauche bien
// détachée de l'autre bout de l'arc, espace visible entre la pointe
// et la base même à petite taille.
const ICONES = {
  rotation:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.2v4.4h4.4"/></svg>`,
  chevronBas:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 9 7 7 7-7"/></svg>`,
  chevronDroit:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>`,
  chevronGauche:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>`,
  fermer:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  flecheDroite:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>`,
};
const ICONES_TRI = {
  alpha:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 19V6l4 13M6.2 14h2.6M14 6h6l-6 7h6M14 18h6"/></svg>`,
  livres:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H20v15H7.5A2.5 2.5 0 0 0 5 20.5Z"/><path d="M5 18V5.5M20 18H7.5"/></svg>`,
  score:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.8-4.4 4.2 1.1 6-5.5-2.9-5.5 2.9 1.1-6L3.2 9.4l6.1-.8Z"/></svg>`,
  reinit:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.2v4.4h4.4"/></svg>`,
};
const LIBELLES_TRI = {alpha:"ordre alphabétique", livres:"nombre de livres",
                      score:"score moyen"};
function metriqueTri(entree, critere){
  const livres = entree[1];
  if(critere === "livres") return livres.length;
  if(critere === "score"){
    const notes = livres.filter(l => l.note != null).map(l => l.note);
    return notes.length ? moyenne(notes) : null;
  }
  return null;
}
function etatAnimationLigne(cle, pct, index = 0){
  const dejaVue = lignesVues.has(cle) || MOUVEMENT_REDUIT.matches;
  const precedente = valeursLignes.has(cle)
    ? valeursLignes.get(cle) : (dejaVue ? pct : 0);
  const echelle = pct > 0
    ? Math.max(0, Math.min(100 / pct, precedente / pct)) : 1;
  return {
    dejaVue,
    precedente,
    echelle,
    delai:dejaVue ? 0 : Math.min(index, 9) * 42,
    duree:dejaVue ? 580 : 840,
  };
}
function styleAnimationLigne(etatAnim, pct, verticale = false){
  const propriete = verticale ? "--echelle-y" : "--echelle";
  return `--pct:${pct}%;${propriete}:${etatAnim.echelle};` +
    `--position-point:${etatAnim.precedente}%;` +
    `--delai-barre:${etatAnim.delai}ms;--duree-barre:${etatAnim.duree}ms`;
}
function capturerValeursLignes(){
  document.querySelectorAll("[data-cle-animation][data-pct]").forEach(el => {
    const cle = el.dataset.cleAnimation;
    const pct = Number(el.dataset.pct);
    if(!cle || !Number.isFinite(pct)) return;
    const transform = getComputedStyle(el).transform;
    let echelle = 1;
    if(transform && transform !== "none"){
      const morceaux = transform.match(/matrix\(([^)]+)\)/);
      if(morceaux){
        const valeurs = morceaux[1].split(",").map(Number);
        echelle = el.dataset.typeAnimation === "histogramme"
          ? valeurs[3] : valeurs[0];
      }
    }
    if(Number.isFinite(echelle))
      valeursLignes.set(cle, Math.max(0, pct * echelle));
  });
}
function terminerAnimationLigne(el){
  const cle = el.dataset.cleAnimation;
  const pct = Number(el.dataset.pct);
  if(el.classList.contains("collection-graphique")){
    el.classList.add("visible");
    el.style.setProperty("--trace-collection", "0");
    el.style.setProperty("--delai-points", "180ms");
    return;
  }
  if(!Number.isFinite(pct)) return;
  valeursLignes.set(cle, pct);
  if(el.dataset.typeAnimation === "histogramme"){
    el.style.setProperty("--echelle-y", "1");
  } else {
    el.style.setProperty("--echelle", "1");
    const point = el.parentElement
      ? el.parentElement.querySelector(".point-barre") : null;
    if(point) point.style.setProperty("--position-point", pct + "%");
  }
}
function preparerAnimationsLignes(){
  const elements = [...document.querySelectorAll("[data-cle-animation]")];
  if(observateurLignes) observateurLignes.disconnect();
  if(MOUVEMENT_REDUIT.matches || !("IntersectionObserver" in window)){
    elements.forEach(el => {
      lignesVues.add(el.dataset.cleAnimation);
      terminerAnimationLigne(el);
    });
    return;
  }
  observateurLignes = new IntersectionObserver(entrees => {
    for(const entree of entrees){
      if(!entree.isIntersecting) continue;
      const el = entree.target;
      lignesVues.add(el.dataset.cleAnimation);
      observateurLignes.unobserve(el);
      requestAnimationFrame(() => terminerAnimationLigne(el));
    }
  }, {threshold:.3, rootMargin:"0px 0px -5% 0px"});
  for(const el of elements){
    if(lignesVues.has(el.dataset.cleAnimation)){
      requestAnimationFrame(() => requestAnimationFrame(() =>
        terminerAnimationLigne(el)));
    } else {
      observateurLignes.observe(el);
    }
  }
}

function carteBarres(titre, entrees, action, actifs, cle){
  if(!entrees.length) return "";
  const criteres = cle && Array.isArray(trisCartes[cle]) ? trisCartes[cle] : [];
  /* L'index de stabilite vit a cote de l'entree, jamais dedans :
     l'ajouter au tableau le faisait passer pour la valeur du
     filtre dans les cartes sans valeur explicite (annee,
     categorie, auteur, source, langue, duree, decennie), qui
     envoyaient alors 0, 1, 2 au lieu du libelle affiche. */
  let triees = entrees.map((entree, index) => ({entree, index}));
  if(criteres.length){
    triees.sort((a,b) => {
      for(const critere of criteres){
        let ecart = 0;
        if(critere === "alpha"){
          ecart = a.entree[0].localeCompare(b.entree[0], "fr", {numeric:true});
        } else {
          const va = metriqueTri(a.entree, critere),
                vb = metriqueTri(b.entree, critere);
          if(va == null && vb != null) ecart = 1;
          else if(va != null && vb == null) ecart = -1;
          else if(va != null && vb != null) ecart = vb - va;
        }
        if(ecart) return ecart;
      }
      return a.index - b.index;
    });
  }
  const max = Math.max(...triees.map(e => e.entree[1].length));
  const lignes = triees.map(({entree}, index) => {
    const [nom, livres, secondaire, valeur] = entree;
    const pct = Math.max(2, Math.round(100 * livres.length / max));
    const notes = livres.filter(l => l.note != null).map(l => l.note);
    const moyenneNote = notes.length ? decimal(moyenne(notes)) : "—";
    const mention = secondaire === "proposé"
      ? ` <span class="mention-propose">proposé</span>` : "";
    const cleAnimation = (cle || titre) + ":" + nom;
    const etatAnim = etatAnimationLigne(cleAnimation, pct, index);
    const contenu =
      `<span class="nom" title="${echapper(nom)}">${echapper(nom)}${mention}</span>` +
      `<span class="compte" aria-label="${livres.length} livres">${livres.length}</span>` +
      `<span class="moyenne" aria-label="note moyenne ${moyenneNote}">${moyenneNote}</span>` +
      `<span class="piste"><span class="remplissage" data-cle-animation="${echapper(cleAnimation)}" data-type-animation="barre" data-pct="${pct}" style="${styleAnimationLigne(etatAnim, pct)}"></span>` +
      `<span class="point-barre" style="--pct:${pct}%;--position-point:${etatAnim.precedente}%;--delai-barre:${etatAnim.delai}ms;--duree-barre:${etatAnim.duree}ms"></span></span>`;
    const actif = actifs && actifs.has(valeur || nom);
    const classe = "ligne-barre" + (actif ? " actif" : "");
    return action
      ? `<button class="${classe}" data-action="${action}" data-valeur="${echapper(valeur || nom)}" aria-pressed="${actif ? "true" : "false"}">${contenu}</button>`
      : `<div class="${classe}">${contenu}</div>`;
  }).join("");
  const tri = cle
    ? `<div class="tri-carte" role="group" aria-label="Trier le tableau ${echapper(titre)}. Plusieurs critères peuvent se combiner, dans l’ordre touché.">` +
      ["alpha","livres","score"].map(critere => {
        const priorite = criteres.indexOf(critere);
        const actif = priorite >= 0;
        return `<button type="button" data-tri-carte="${cle}" data-tri-mode="${critere}"` +
          ` class="${actif ? "actif" : ""}" aria-pressed="${actif}"` +
          ` title="Trier par ${LIBELLES_TRI[critere]}" aria-label="Trier par ${LIBELLES_TRI[critere]}${actif ? ", priorité " + (priorite + 1) : ""}">` +
          ICONES_TRI[critere] +
          (actif ? `<span class="priorite" aria-hidden="true">${priorite + 1}</span>` : "") +
          `</button>`;
      }).join("") +
      (criteres.length
        ? `<button type="button" class="tri-reinit" data-tri-reinit="${cle}" title="Revenir à l’ordre par défaut" aria-label="Revenir à l’ordre par défaut du tableau ${echapper(titre)}">${ICONES_TRI.reinit}</button>`
        : "") +
      `</div>`
    : "";
  return `<div class="carte"><div class="carte-entete"><h3>${titre}</h3>${tri}</div>${lignes}</div>`;
}

function carteHistogramme(entrees){
  if(!entrees.length) return "";
  const max = Math.max(1, ...entrees.map(e => e[1].length));
  const colonnes = entrees.map(([nom, livres], index) => {
    const actif = etat.noteExacte === Number(nom);
    const pct = livres.length ? Math.max(3, Math.round(100 * livres.length / max)) : 0;
    const cleAnimation = "histogramme:" + nom;
    const etatAnim = etatAnimationLigne(cleAnimation, pct, index);
    return `<button class="histogramme-colonne${actif ? " actif" : ""}" data-action="note" data-valeur="${nom}" aria-pressed="${actif}" aria-label="Note ${nom} sur 10, ${livres.length} livres${actif ? ", filtre actif" : ""}">` +
      `<span class="histogramme-compte">${livres.length || ""}</span>` +
      `<span class="histogramme-piste"><span class="histogramme-barre" data-cle-animation="${cleAnimation}" data-type-animation="histogramme" data-pct="${pct}" style="${styleAnimationLigne(etatAnim, pct, true)}"></span></span>` +
      `<span class="histogramme-note">${nom}</span></button>`;
  }).join("");
  return `<div class="carte"><div class="carte-entete"><h3>Distribution des notes</h3></div>` +
    `<div class="histogramme" role="group" aria-label="Histogramme des notes, toucher une colonne pour filtrer">${colonnes}</div></div>`;
}

function basculeConstellation(){
  const bouton = (mode, libelle) =>
    `<button type="button" data-constellation-mode="${mode}" ` +
    `class="${constellationMode === mode ? "actif" : ""}" ` +
    `aria-pressed="${constellationMode === mode}">${libelle}</button>`;
  return `<div class="constellation-bascule" role="group" ` +
    `aria-label="Constellation par thèmes ou par livres">` +
    bouton("themes", "Thèmes") + bouton("livres", "Livres") + `</div>`;
}
function constellationGenerique(config){
  const {entrees, liens, selection, titre, libelleNoeud, attribut} = config;
  if(!entrees.length)
    return `<div class="constellation-carte">` +
      basculeConstellation() +
      `<p class="constellation-vide">Aucun lien dans la sélection.</p></div>`;
  /* Ciel orbital : le centre attire les noeuds les plus lies, les
     orbites exterieures depassent volontairement l'ecran. Aucun
     cadre, aucun pincement, aucun deplacement manuel. Temps
     orbital conserve dans constellationOrbites, aucun saut. */
  const largeur = 560, hauteur = 820, cx = largeur / 2, cy = hauteur / 2;
  const degres = new Map(entrees.map(e => [e.id, 0]));
  for(const lien of liens){
    if(degres.has(lien.a)) degres.set(lien.a, degres.get(lien.a) + 1);
    if(degres.has(lien.b)) degres.set(lien.b, degres.get(lien.b) + 1);
  }
  /* Seulement des orbites avec au moins un lien reel : un noeud
     isole ne tourne pas tout seul dans le ciel. Les liens forts
     restent turquoise, le rouge est reserve a la selection. */
  const entreesLiees = entrees.filter(e => degres.get(e.id) > 0);
  if(!entreesLiees.length)
    return `<div class="constellation-carte">` +
      basculeConstellation() +
      `<p class="constellation-vide">Aucun lien dans la sélection.</p></div>`;
  const ordre = [...entreesLiees].sort((a,b) =>
    degres.get(b.id) - degres.get(a.id) || b.compte - a.compte ||
    a.nom.localeCompare(b.nom, "fr"));
  const rang = new Map(ordre.map((e,i) => [e.id, i]));
  const temps = constellationOrbites[constellationMode].temps;
  const noeuds = entreesLiees.map(entree => {
    const i = rang.get(entree.id);
    const part = entreesLiees.length <= 1 ? 0 : i / (entreesLiees.length - 1);
    const rayon = 34 + Math.pow(part, .72) * 382;
    const angle0 = i * 2.399963229728653 - Math.PI / 2;
    /* Lent mais perceptible : environ 2 a 3 minutes pour une orbite
       interieure, 7 minutes dehors. Meme sens, comme des planetes. */
    const vitesse = .05 / (1 + rayon / 105);
    const angle = angle0 + vitesse * temps;
    const x = cx + Math.cos(angle) * rayon * .82;
    const y = cy + Math.sin(angle) * rayon * 1.16;
    return {...entree, x, y, rayon, angle0, vitesse,
            r:Math.min(34, 21 + Math.sqrt(entree.compte) * 3.6)};
  });
  const parId = new Map(noeuds.map(n => [n.id, n]));
  const connectes = new Set();
  if(selection.length){
    for(const lien of liens){
      if(selection.includes(lien.a) && !selection.includes(lien.b))
        connectes.add(lien.b);
      if(selection.includes(lien.b) && !selection.includes(lien.a))
        connectes.add(lien.a);
    }
  }
  const liensSvg = liens.filter(l => parId.has(l.a) && parId.has(l.b))
    .map(l => {
      const a = parId.get(l.a), b = parId.get(l.b);
      const largeurTrait = Math.min(5.5, 1.1 + l.poids * .8).toFixed(1);
      const toucheSelection = selection.includes(l.a) || selection.includes(l.b);
      return `<line class="lien-theme${l.poids >= 3 ? " fort" : l.poids === 1 ? " faible" : ""}${toucheSelection ? " selection" : ""}" data-a="${echapper(l.a)}" data-b="${echapper(l.b)}" data-poids="${l.poids}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke-width="${largeurTrait}"><title>${echapper(a.nom)} et ${echapper(b.nom)} : ${l.poids}</title></line>`;
    }).join("");
  const noeudsSvg = noeuds.map(n => {
    const actif = selection.includes(n.id);
    const connecte = connectes.has(n.id);
    const etiquetteX = Math.max(72, Math.min(largeur - 72, n.x));
    const long = n.nom.length > 20;
    const etiquetteY = n.y < cy - 28 ? n.y - n.r - 11 : n.y + n.r + 24;
    return `<g class="noeud${actif ? " actif" : ""}${connecte ? " connecte" : ""}" data-noeud="${echapper(n.id)}" data-${attribut}="${echapper(n.id)}" data-x="${n.x.toFixed(1)}" data-y="${n.y.toFixed(1)}" data-r="${n.r.toFixed(1)}" data-rayon="${n.rayon.toFixed(1)}" data-angle="${n.angle0.toFixed(5)}" data-vitesse="${n.vitesse.toFixed(6)}" tabindex="0" role="button" aria-pressed="${actif}" aria-label="${echapper(libelleNoeud(n, actif))}">` +
      `<circle class="zone-tactile" cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${Math.max(40, n.r + 14)}"></circle>` +
      `<circle class="centre" cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r.toFixed(1)}"></circle>` +
      `<text class="nombre" x="${n.x.toFixed(1)}" y="${(n.y + 5).toFixed(1)}">${n.compte}</text>` +
      `<text class="etiquette" x="${etiquetteX.toFixed(1)}" y="${etiquetteY.toFixed(1)}" text-anchor="middle"${long ? ` textLength="132" lengthAdjust="spacingAndGlyphs"` : ""}>${echapper(n.nom)}</text></g>`;
  }).join("");
  return `<div class="constellation-carte">` +
    basculeConstellation() +
    `<svg class="constellation${selection.length ? " avec-selection" : ""}" viewBox="0 0 ${largeur} ${hauteur}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="${echapper(titre)} interactive">` +
    `<g class="constellation-scene">${liensSvg}${noeudsSvg}</g></svg>` +
    (config.bouton || "") + `</div>`;
}
function constellationThemes(liste){
  const entreesBrutes = regrouper(liste, themesDe)
    .sort((a,b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "fr"));
  const noms = entreesBrutes.map(e => e[0]);
  const liens = [];
  for(let i = 0; i < noms.length; i++){
    for(let j = i + 1; j < noms.length; j++){
      const communs = liste.filter(l => {
        const t = themesDe(l);
        return t.includes(noms[i]) && t.includes(noms[j]);
      }).length;
      if(communs) liens.push({a:noms[i], b:noms[j], poids:communs});
    }
  }
  return constellationGenerique({
    entrees:entreesBrutes.map(([nom, livres]) =>
      ({id:nom, nom, compte:livres.length})),
    liens,
    selection:constellationTheme ? [constellationTheme] : [],
    attribut:"theme-noeud",
    titre:"Constellation des thèmes",
    libelleNoeud:(n, actif) =>
      (actif ? "Désélectionner" : "Sélectionner") + " le thème " + n.nom +
      ", " + n.compte + " livres",
  });
}
function constellationLivres(liste){
  const parFichier = new Map(liste.map(l => [l.fichier, l]));
  const paires = new Map();
  for(const l of liste){
    for(const cible of [...(l.liens || []), ...(l.liensEntrants || [])]){
      if(!parFichier.has(cible) || cible === l.fichier) continue;
      const [a, b] = [l.fichier, cible].sort();
      const cle = a + "|" + b;
      paires.set(cle, {a, b, poids:(paires.get(cle)?.poids || 0) + 1});
    }
  }
  const degres = new Map();
  for(const lien of paires.values()){
    degres.set(lien.a, (degres.get(lien.a) || 0) + 1);
    degres.set(lien.b, (degres.get(lien.b) || 0) + 1);
  }
  const tous = liste.filter(l => degres.has(l.fichier))
    .sort((a,b) => degres.get(b.fichier) - degres.get(a.fichier) ||
      a.titre.localeCompare(b.titre, "fr"));
  const montres = tous.slice(0, 30);
  const ids = new Set(montres.map(l => l.fichier));
  if(constellationLivre && parFichier.has(constellationLivre) &&
     !ids.has(constellationLivre)){
    montres.push(parFichier.get(constellationLivre));
    ids.add(constellationLivre);
  }
  const liens = [...paires.values()]
    .filter(l => ids.has(l.a) && ids.has(l.b));
  const choisi = constellationLivre
    ? parFichier.get(constellationLivre) : null;
  return constellationGenerique({
    entrees:montres.map(l => ({id:l.fichier, nom:l.titre,
      compte:degres.get(l.fichier) || 0})),
    liens, selection:choisi ? [choisi.fichier] : [],
    attribut:"livre-noeud",
    titre:"Constellation des livres",
    libelleNoeud:(n, actif) =>
      (actif ? "Désélectionner" : "Sélectionner") + " " + n.nom +
      ", " + n.compte + " livres liés",
    bouton:choisi
      ? `<button type="button" class="constellation-ouvrir" data-ouvrir="${echapper(choisi.fichier)}">Ouvrir ${echapper(choisi.titre)}</button>`
      : "",
  });
}
function constellation(liste){
  return constellationMode === "livres"
    ? constellationLivres(liste) : constellationThemes(liste);
}


// Constellation orbitale v0.5.9 : rotation lente et continue, sans
// cadre, sans pincement, sans deplacement manuel. Pause quand la vue
// est cachee, hors ecran, en selection, au toucher, ou en mouvement
// reduit. Le defilement vertical reste natif, touch-action pan-y.
function installerConstellation(){
  cancelAnimationFrame(constellationRaf);
  const svg = document.querySelector(".constellation");
  if(!svg) return;
  const largeur = 560, hauteur = 820, cx = largeur / 2, cy = hauteur / 2;
  const etatOrbite = constellationOrbites[constellationMode];
  const selectionActive = svg.classList.contains("avec-selection");
  const noeuds = [...svg.querySelectorAll(".noeud")].map(el => ({
    nom:el.dataset.noeud, el,
    r:Number(el.dataset.r), rayon:Number(el.dataset.rayon),
    angle0:Number(el.dataset.angle), vitesse:Number(el.dataset.vitesse),
    zone:el.querySelector(".zone-tactile"),
    centre:el.querySelector(".centre"),
    nombre:el.querySelector(".nombre"),
    etiquette:el.querySelector(".etiquette"),
  }));
  const parNom = new Map(noeuds.map(n => [n.nom, n]));
  const liens = [...svg.querySelectorAll(".lien-theme")].map(el => ({
    el, a:parNom.get(el.dataset.a), b:parNom.get(el.dataset.b),
  })).filter(l => l.a && l.b);
  let visible = true;
  let touche = false;
  let observateur = null;
  if("IntersectionObserver" in window){
    observateur = new IntersectionObserver(entrees => {
      visible = entrees.some(e => e.isIntersecting);
    }, {threshold:.02});
    observateur.observe(svg);
  }
  /* Au contact, geler le ciel : la cible ne bouge pas sous le doigt
     entre pointerdown et le clic qui selectionne. Un glisser vertical
     reste un defilement de page, aucun handler ne le capture. */
  svg.addEventListener("pointerdown", () => { touche = true; });
  const relacher = () => { touche = false; };
  svg.addEventListener("pointerup", relacher);
  svg.addEventListener("pointercancel", relacher);
  const peindre = () => {
    const reduit = MOUVEMENT_REDUIT.matches;
    for(const n of noeuds){
      /* Mouvement reduit : orbites comprimees pour que tout tienne
         dans l'ecran, ciel immobile et complet. */
      const rayon = reduit ? Math.min(n.rayon, 300) : n.rayon;
      const angle = n.angle0 + n.vitesse * etatOrbite.temps;
      const x = cx + Math.cos(angle) * rayon * .82;
      const y = cy + Math.sin(angle) * rayon * 1.16;
      n._px = x; n._py = y;
      for(const cercle of [n.zone, n.centre]){
        cercle.setAttribute("cx", x.toFixed(1));
        cercle.setAttribute("cy", y.toFixed(1));
      }
      n.nombre.setAttribute("x", x.toFixed(1));
      n.nombre.setAttribute("y", (y + 5).toFixed(1));
      const etiquetteY = y < cy - 28 ? y - n.r - 11 : y + n.r + 24;
      n.etiquette.setAttribute("x",
        Math.max(72, Math.min(largeur - 72, x)).toFixed(1));
      n.etiquette.setAttribute("y", etiquetteY.toFixed(1));
      /* Etiquette visible des que le noeud est a l'ecran, fondu aux
         bords quand il sort ou revient. */
      const margeX = Math.min(x, largeur - x);
      const margeY = Math.min(y, hauteur - y);
      const fondu = Math.max(0, Math.min(1,
        Math.min(margeX, margeY) / 46));
      n.etiquette.style.opacity = fondu.toFixed(2);
      n.nombre.style.opacity = fondu.toFixed(2);
      n._fondu = fondu;
    }
    for(const l of liens){
      l.el.setAttribute("x1", l.a._px.toFixed(1));
      l.el.setAttribute("y1", l.a._py.toFixed(1));
      l.el.setAttribute("x2", l.b._px.toFixed(1));
      l.el.setAttribute("y2", l.b._py.toFixed(1));
      l.el.style.opacity = Math.min(l.a._fondu, l.b._fondu).toFixed(2);
    }
  };
  peindre();
  etatOrbite.dernier = performance.now();
  let dernierPeint = 0;
  const pas = maintenant => {
    if(!svg.isConnected){
      if(observateur) observateur.disconnect();
      return;
    }
    const delta = Math.min(250, maintenant - etatOrbite.dernier);
    etatOrbite.dernier = maintenant;
    const actif = vueActive === "themes" && visible && !document.hidden &&
      !selectionActive && !touche && !MOUVEMENT_REDUIT.matches;
    if(actif){
      etatOrbite.temps += delta / 1000;
      /* 30 images par seconde suffisent pour une orbite lente et
         menagent la batterie. */
      if(maintenant - dernierPeint >= 33){
        dernierPeint = maintenant;
        peindre();
      }
    }
    constellationRaf = requestAnimationFrame(pas);
  };
  constellationRaf = requestAnimationFrame(pas);
}


// Époques en strates d'auteurs, concept approuvé par Nicolas le
// 27 déc. 2026. Six bandes de densité plafonnée plutôt que 47
// années égales : chaque strate montre ses veines d'auteur, un
// point par livre, plein terminé, creux à venir, bordeaux tier S.
// Toucher une veine l'allume à travers toutes les strates et
// déplie ses couvertures dans la strate touchée, toucher une
// couverture ouvre la fiche. Le mode Esprit remplace les veines
// par le fleuve des thèmes de la strate, comptes et dénominateur
// toujours affichés, l'absence d'un thème pouvant être un trou
// de notes. Mini-densité en tête, ruptures d'échelle étiquetées,
// odomètre sur la strate au centre. Mêmes filtres que les autres
// onglets, la liste arrive déjà filtrée.
const STRATES_EPOQUES = [
  {id:"antiquite", titre:"Antiquité", debut:-Infinity, fin:500},
  {id:"pionniers", titre:"Pionniers", debut:500, fin:1970},
  {id:"grands-mondes", titre:"Les grands mondes", debut:1970, fin:2000},
  {id:"annees-2000", titre:"2000 à 2009", debut:2000, fin:2010},
  {id:"annees-2010", titre:"2010 à 2019", debut:2010, fin:2020},
  {id:"annees-2020", titre:"2020 et après", debut:2020, fin:Infinity},
];
let epoquesMode = "auteurs";
let epoquesAuteurChoisi = null;
function formatAnneeRail(annee){
  return annee < 0 ? (-annee) + " av." : String(annee);
}
function formatAnneeTitre(annee){
  if(annee < 0) return "Vers " + (-annee) + " av. J.-C.";
  return annee < 1000 ? "Vers " + annee : String(annee);
}
function strateDe(annee){
  return STRATES_EPOQUES.find(st => annee >= st.debut && annee < st.fin)
    || STRATES_EPOQUES[STRATES_EPOQUES.length - 1];
}
function bornesStrate(strate, livres){
  const annees = livres.map(anneePremiere);
  const reelMin = Math.min(...annees), reelMax = Math.max(...annees);
  let min, max;
  if(strate.fin - strate.debut <= 30){
    // Strates etroites, grands mondes et decades : l'echelle est
    // la periode nommee, les points y gardent leur place reelle.
    min = strate.debut; max = strate.fin - 1;
  }else if(strate.fin === Infinity){
    min = strate.debut; max = Math.max(reelMax, strate.debut + 9);
  }else{
    // Strates larges, Antiquite et Pionniers : l'echelle se
    // resserre sur les livres presents, bornes rondes au pas de
    // 50 ans, jamais hors de la strate. Avant, Pionniers courait
    // de 500 a 1969 pour des livres de 1915 a 1969, tous les
    // points ecrases a droite. Maintenant 1900 a 1969, et les
    // bornes sont etiquetees au-dessus des veines, la meta
    // gardant l'etendue reelle des livres.
    min = Math.floor(reelMin / 50) * 50;
    if(Number.isFinite(strate.debut)) min = Math.max(strate.debut, min);
    max = Math.min(strate.fin - 1, Math.ceil(reelMax / 50) * 50);
    if(max <= min) max = Math.min(strate.fin - 1, min + 50);
    if(max <= min) min = max - 50;
  }
  return {min, max, reelMin, reelMax};
}
function positionPointStrate(annee, bornes){
  return bornes.max > bornes.min
    ? 4 + 92 * (annee - bornes.min) / (bornes.max - bornes.min) : 50;
}
function metaStrate(strate, livres){
  const b = bornesStrate(strate, livres);
  const notes = livres.filter(l => l.note != null).map(l => l.note);
  const s = livres.filter(l => l.tier === "S").length;
  const morceaux = [
    formatAnneeRail(b.reelMin) + " à " + formatAnneeRail(b.reelMax),
    livres.length + (livres.length > 1 ? " livres" : " livre"),
  ];
  if(notes.length)
    morceaux.push("moy. " + decimal(moyenne(notes)) +
      " (" + notes.length + " notés)");
  if(s) morceaux.push(s + " S");
  return morceaux.join(" · ");
}
function veinesStrate(strate, livres, totalParAuteur){
  const b = bornesStrate(strate, livres);
  const parAuteur = regrouper(livres, l => l.auteurs)
    .sort((x,y) => y[1].length - x[1].length ||
      x[0].localeCompare(y[0], "fr"));
  return parAuteur.map(([auteur, siens]) => {
    const ordonnes = [...siens].sort((x,y) =>
      anneePremiere(x) - anneePremiere(y) ||
      x.titre.localeCompare(y.titre, "fr"));
    const annees = ordonnes.map(anneePremiere);
    const total = totalParAuteur.get(auteur) || siens.length;
    const traverse = total > siens.length
      ? " · " + total + " au total, traverse les strates" : "";
    const sous = (annees[0] === annees[annees.length - 1]
      ? formatAnneeRail(annees[0])
      : formatAnneeRail(annees[0]) + " à " +
        formatAnneeRail(annees[annees.length - 1])) + traverse;
    const points = ordonnes.map(l => {
      const a = anneePremiere(l);
      const pos = positionPointStrate(a, b);
      const classe = l.tier === "S" ? " tier-s"
        : l.statut === "a_venir" ? " a-venir"
        : l.statut === "en_cours" ? " en-cours" : "";
      return `<i class="veine-point${classe}" style="left:${pos.toFixed(1)}%" ` +
        `title="${echapper(l.titre)} · ${echapper(formatPremiere(l.premiereParution))}"></i>`;
    }).join("");
    const choisie = epoquesAuteurChoisi === auteur;
    const couvertures = ordonnes.map(l => {
      const image = l.couverture
        ? `<img src="data:image/jpeg;base64,${l.couverture}" alt="" loading="lazy">`
        : `<span class="couverture-vide" aria-hidden="true"></span>`;
      const meta = [formatAnneeRail(anneePremiere(l)),
        l.note != null ? String(Math.round(l.note)) : null,
        l.tier === "S" ? "S" : null].filter(Boolean).join(" · ");
      return `<button type="button" class="veine-livre" data-ouvrir="${echapper(l.fichier)}" ` +
        `aria-label="Ouvrir ${echapper(l.titre)}, première parution ${echapper(formatPremiere(l.premiereParution))}">` +
        `<span class="veine-couverture">${image}</span>` +
        `<span class="veine-livre-titre">${echapper(l.titre)}</span>` +
        `<span class="veine-livre-meta">${echapper(meta)}</span></button>`;
    }).join("");
    return `<button type="button" class="veine-auteur${choisie ? " choisie" : ""}" ` +
      `data-veine-auteur="${echapper(auteur)}" aria-pressed="${choisie}">` +
      `<span class="veine-nom">${echapper(auteur)}<small>${echapper(sous)}</small></span>` +
      `<span class="veine-ligne" aria-hidden="true">${points}</span>` +
      `<span class="veine-compte">${siens.length}</span></button>` +
      `<div class="veine-livres${choisie ? " ouvert" : ""}" ` +
      `data-veine-livres="${echapper(auteur)}">${couvertures}</div>`;
  }).join("");
}
function espritStrate(livres){
  const avecTheme = livres.filter(l => themesDe(l).length);
  const comptes = regrouper(livres, themesDe)
    .sort((x,y) => y[1].length - x[1].length ||
      x[0].localeCompare(y[0], "fr"));
  const max = comptes.length ? comptes[0][1].length : 1;
  const courants = comptes.slice(0, 6).map(([theme, siens], i) => {
    const annees = siens.map(anneePremiere).sort((x,y) => x - y);
    const auteurs = [...new Set(siens.flatMap(l => l.auteurs))];
    const periode = annees[0] === annees[annees.length - 1]
      ? formatAnneeRail(annees[0])
      : formatAnneeRail(annees[0]) + " à " +
        formatAnneeRail(annees[annees.length - 1]);
    return `<div class="esprit-courant${i === 0 ? " chaud" : ""}">` +
      `<h4>${echapper(theme)} · ${siens.length} ` +
      (siens.length > 1 ? "livres" : "livre") + `</h4>` +
      `<p>${echapper(periode)} · ${echapper(auteurs.slice(0, 3).join(", "))}` +
      (auteurs.length > 3 ? "…" : "") + `</p>` +
      `<div class="esprit-barre"><i style="width:${Math.round(100 * siens.length / max)}%"></i></div></div>`;
  }).join("");
  const vide = comptes.length ? "" :
    `<p class="esprit-denominateur">Aucun thème noté dans cette strate.</p>`;
  return `<div class="strate-esprit">` +
    (courants ? `<div class="esprit-courants">${courants}</div>` : vide) +
    `<p class="esprit-denominateur">Thèmes connus pour ${avecTheme.length} ` +
    `livre${avecTheme.length > 1 ? "s" : ""} sur ${livres.length} dans ` +
    `cette strate. Un courant absent peut être un trou de notes.</p></div>`;
}
function chronologie(liste){
  const dates = liste.filter(l => anneePremiere(l) != null);
  if(!dates.length)
    return `<div class="vide">Aucun livre daté.</div>`;
  const totalParAuteur = new Map(
    regrouper(dates, l => l.auteurs).map(([a, ls]) => [a, ls.length]));
  const strates = STRATES_EPOQUES
    .map(st => [st, dates.filter(l => strateDe(anneePremiere(l)) === st)])
    .filter(([, livres]) => livres.length);
  const maxDensite = Math.max(...strates.map(([, livres]) => livres.length));
  const barres = [];
  let precedentMax = null;
  for(const [strate, livres] of strates){
    const b = bornesStrate(strate, livres);
    if(precedentMax != null && b.reelMin - precedentMax > 200)
      barres.push(`<i class="trou" title="Rupture d'échelle"></i>`);
    const hauteur = Math.round(14 + 86 * Math.sqrt(livres.length / maxDensite));
    barres.push(`<i class="${strate.id === "antiquite" ? "ancien" : ""}" ` +
      `style="height:${hauteur}%" title="${echapper(strate.titre)} · ${livres.length} livres"></i>`);
    precedentMax = b.reelMax;
  }
  const anneesToutes = dates.map(anneePremiere);
  const trouMax = (() => {
    const triees = [...new Set(anneesToutes)].sort((x,y) => x - y);
    let trou = null;
    for(let i = 1; i < triees.length; i++)
      if(!trou || triees[i] - triees[i-1] > trou[1] - trou[0])
        trou = [triees[i-1], triees[i]];
    return trou && trou[1] - trou[0] > 200 ? trou : null;
  })();
  const bascule = `<div class="strates-bascule" role="group" aria-label="Mode Époques">` +
    `<button type="button" data-epoques-mode="auteurs" ` +
    `class="${epoquesMode === "auteurs" ? "actif" : ""}" ` +
    `aria-pressed="${epoquesMode === "auteurs"}">Auteurs</button>` +
    `<button type="button" data-epoques-mode="esprit" ` +
    `class="${epoquesMode === "esprit" ? "actif" : ""}" ` +
    `aria-pressed="${epoquesMode === "esprit"}">Esprit de la strate</button></div>`;
  let precedent = null;
  const corps = strates.map(([strate, livres]) => {
    const b = bornesStrate(strate, livres);
    const rupture = precedent && b.reelMin - precedent.reelMax > 200
      ? `<div class="strate-rupture">rupture d'échelle, ` +
        `${formatAnneeRail(precedent.reelMax)} à ${formatAnneeRail(b.reelMin)}, ` +
        `${nombre(b.reelMin - precedent.reelMax)} ans sans livre</div>` : "";
    precedent = b;
    const odo = strate.debut === -Infinity ? b.reelMin : strate.debut;
    return rupture +
      `<article class="strate-epoque" data-strate="${strate.id}" ` +
      `data-odo-annee="${odo}" data-odo-libelle="${echapper(strate.titre)} · ${livres.length} livres">` +
      `<h3 class="strate-titre">${echapper(strate.titre)}</h3>` +
      `<div class="strate-meta">${echapper(metaStrate(strate, livres))}</div>` +
      `<div class="strate-echelle" role="img" ` +
      `aria-label="Échelle des veines, ${echapper(formatAnneeRail(b.min))} à ${echapper(formatAnneeRail(b.max))}">` +
      `<span></span><span class="strate-echelle-bornes">` +
      `<span>${echapper(formatAnneeRail(b.min))}</span>` +
      `<span>${echapper(formatAnneeRail(b.max))}</span></span><span></span></div>` +
      veinesStrate(strate, livres, totalParAuteur) +
      espritStrate(livres) + `</article>`;
  }).join("");
  return `<div class="strates-epoques${epoquesMode === "esprit" ? " mode-esprit" : ""}` +
    `${epoquesAuteurChoisi ? " auteur-choisi" : ""}">` +
    `<div class="strates-densite" aria-hidden="true">${barres.join("")}</div>` +
    `<div class="strates-densite-libelles"><span>${echapper(formatAnneeRail(Math.min(...anneesToutes)))}</span>` +
    (trouMax ? `<span>${nombre(trouMax[1] - trouMax[0])} ans sans livre</span>` : "<span></span>") +
    `<span>${echapper(formatAnneeRail(Math.max(...anneesToutes)))}</span></div>` +
    bascule + corps +
    `<p class="strates-legende">Point plein, terminé. Point creux, à venir. ` +
    `Point bordeaux, tier S. Toucher une veine l'allume à travers les ` +
    `strates et déplie ses couvertures, toucher une couverture ouvre la fiche.</p></div>`;
}
function appliquerModeEpoques(){
  const racine = document.querySelector(".strates-epoques");
  if(!racine) return;
  racine.classList.toggle("mode-esprit", epoquesMode === "esprit");
  racine.querySelectorAll("[data-epoques-mode]").forEach(b => {
    const actif = b.dataset.epoquesMode === epoquesMode;
    b.classList.toggle("actif", actif);
    b.setAttribute("aria-pressed", actif ? "true" : "false");
  });
}
function appliquerVeineChoisie(){
  const racine = document.querySelector(".strates-epoques");
  if(!racine) return;
  racine.classList.toggle("auteur-choisi", !!epoquesAuteurChoisi);
  racine.querySelectorAll("[data-veine-auteur]").forEach(b => {
    const choisie = b.dataset.veineAuteur === epoquesAuteurChoisi;
    b.classList.toggle("choisie", choisie);
    b.setAttribute("aria-pressed", choisie ? "true" : "false");
  });
  racine.querySelectorAll("[data-veine-livres]").forEach(d => {
    d.classList.toggle("ouvert",
      d.dataset.veineLivres === epoquesAuteurChoisi);
  });
}

// Odomètre Époques : le gros chiffre suit la strate au centre de
// la scène, suffixe avec son nom et son compte.
let roueRaf = 0;
let strateEpoquesAffichee = null;
function majAnneeEpoques(annee, libelle){
  const cle = annee + "|" + (libelle || "");
  if(annee == null || cle === strateEpoquesAffichee) return;
  strateEpoquesAffichee = cle;
  const chiffres = String(Math.abs(annee)).padStart(4, "0");
  document.querySelectorAll(".chrono-chiffre > span").forEach((bande, i) => {
    bande.style.transform = `translateY(-${Number(chiffres[i])}em)`;
  });
  const suffixe = document.getElementById("chrono-annee-suffixe");
  if(suffixe)
    suffixe.textContent = annee < 0 ? "av. J.-C." : (libelle || "");
  const geante = document.getElementById("chrono-annee-geante");
  if(geante)
    geante.setAttribute("aria-label",
      "Strate au centre : " + (libelle || formatAnneeTitre(annee)));
}
function majRoueEpoques(){
  roueRaf = 0;
  const scene = document.getElementById("chrono-scene");
  const strates = document.querySelectorAll(".strate-epoque");
  if(!scene || !strates.length) return;
  const rectScene = scene.getBoundingClientRect();
  const centreScene = rectScene.top + rectScene.height / 2;
  let plusProche = null, distanceMin = Infinity;
  strates.forEach(st => {
    const rect = st.getBoundingClientRect();
    const centre = Math.max(rect.top, Math.min(rect.bottom, centreScene));
    const distance = Math.abs(centre - centreScene);
    if(distance < distanceMin){
      distanceMin = distance;
      plusProche = st;
    }
  });
  strates.forEach(st =>
    st.classList.toggle("centre", st === plusProche));
  if(plusProche)
    majAnneeEpoques(Number(plusProche.dataset.odoAnnee),
                    plusProche.dataset.odoLibelle);
}
function demanderMajRoue(){
  if(!roueRaf) roueRaf = requestAnimationFrame(majRoueEpoques);
}
function installerRoueEpoques(){
  const scene = document.getElementById("chrono-scene");
  if(scene) scene.addEventListener("scroll", demanderMajRoue, {passive:true});
  window.addEventListener("resize", demanderMajRoue);
}

function secondaireNote(livres){
  const notes = livres.filter(l => l.note != null).map(l => l.note);
  return notes.length ? decimal(moyenne(notes)) : "";
}
function secondairePages(livres){
  const p = livres.filter(l => l.pages != null);
  return p.length ? nombre(p.reduce((a,l) => a + l.pages, 0)) + " p." : "";
}

function rendreAgregats(liste){
  capturerValeursLignes();
  const parNombre = (a,b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "fr");
  const annees = regrouper(liste, l => [l.fin ? l.fin.slice(0,4) : "Sans date de fin"])
    .sort((a,b) => (a[0] === "Sans date de fin") - (b[0] === "Sans date de fin")
                   || a[0].localeCompare(b[0]))
    .map(([nom, livres]) => [nom, livres, secondairePages(livres)]);
  const categories = regrouper(liste, l => l.categories.length ? l.categories : ["Sans catégorie"])
    .sort(parNombre).map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);
  let auteurs = regrouper(liste, l => l.auteurs).sort(parNombre);
  const auteursTotal = auteurs.length;
  if(!etat.auteursTous) auteurs = auteurs.slice(0, 10);
  auteurs = auteurs.map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);
  const sources = regrouper(liste, l => [l.source]).sort(parNombre)
    .map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);
  const langues = regrouper(liste, l => [l.langue]).sort(parNombre)
    .map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);
  const notes = [];
  for(let n = 1; n <= 10; n++){
    notes.push([String(n), liste.filter(l => l.note === n), ""]);
  }
  const tiers = TIERS.map(([code, libelle]) => [
    code + " · " + libelle, liste.filter(l => l.tier === code), "", code
  ]).filter(e => e[1].length);
  const recommandations = [
    ["Grand public", liste.filter(l => recoDe(l) === "grand-public"), "", "grand-public"],
    ["Fans du genre", liste.filter(l => recoDe(l) === "fans"), "", "fans"],
    ["Non recommandé", liste.filter(l => !recoDe(l)), "", "non"],
  ].filter(e => e[1].length);
  const relires = [
    ["À relire", liste.filter(l => l.relire === "oui"), "", "oui"],
    ["Pas à relire", liste.filter(l => l.relire !== "oui"), "", "non"],
  ].filter(e => e[1].length);
  const decenniesBrutes = regrouper(liste, l => [decennieDe(l)])
    .sort((a,b) => cleDecennie(a[0]) - cleDecennie(b[0]));
  const decennies = decenniesBrutes.map(([nom, livres]) => {
      const notesDec = livres.filter(l => l.note != null).map(l => l.note);
      const pagesDec = livres.filter(l => l.pages != null).map(l => l.pages);
      const morceaux = [];
      if(notesDec.length) morceaux.push(decimal(moyenne(notesDec)));
      if(pagesDec.length) morceaux.push(nombre(moyenne(pagesDec)) + " p.");
      return [nom, livres, morceaux.join(" · ")];
    });
  const durees = TRANCHES_DUREE.map(([min,max,nom]) => [
    nom, liste.filter(l => trancheDuree(l) === nom), ""
  ]).filter(e => e[1].length);

  const un = v => v ? new Set([v]) : null;
  let carteAuteurs = carteBarres("Par auteur", auteurs,
                                 "auteur", un(etat.auteur), "auteurs");
  if(auteursTotal > 10 && carteAuteurs){
    carteAuteurs = carteAuteurs.replace(/<\/div>$/,
      `<button class="voir-plus" id="auteurs-plus">` +
      (etat.auteursTous ? "Réduire" : "Voir les " + auteursTotal + " auteurs") +
      `</button></div>`);
  }

  document.getElementById("agregats").innerHTML =
    carteBarres("Par année de fin", annees, "annee", un(etat.annee), "annees") +
    carteBarres("Par catégorie", categories, "categorie", un(etat.categorie), "categories") +
    carteAuteurs +
    carteBarres("Par source", sources, "source", un(etat.source), "sources") +
    carteBarres("Par langue", langues, "langue", un(etat.langue), "langues") +
    carteHistogramme(notes) +
    carteBarres("Tiers", tiers, "tier", un(etat.tier), "tiers") +
    carteBarres("Recommandation", recommandations,
                "recommandation", un(etat.recommandation), "recommandations") +
    carteBarres("À relire", relires, "relire", un(etat.relire), "relires") +
    carteBarres("Durées de lecture", durees, "duree", un(etat.duree), "durees") +
    carteBarres("Par décennie de première parution", decennies, "decennie",
                un(etat.decennie), "decennies");

  document.getElementById("agregats-themes").innerHTML =
    constellation(liste) +
    (constellationMode === "livres"
      ? paragraphesLivre(liste)
      : phrasesThemes(liste));

  // Époques respecte les mêmes filtres que les autres onglets.
  // Le défilement de la scène survit au rendu, sinon toucher un
  // filtre ramenait en haut des strates.
  const sceneEpoques = document.getElementById("chrono-scene");
  const scrollEpoques = sceneEpoques ? sceneEpoques.scrollTop : 0;
  document.getElementById("frise-epoques").innerHTML = chronologie(liste);
  if(sceneEpoques) sceneEpoques.scrollTop = scrollEpoques;
  requestAnimationFrame(majRoueEpoques);
  document.getElementById("agregats-compte").textContent =
    liste.length + (liste.length > 1 ? " livres" : " livre");
  preparerAnimationsLignes();
}

function graphiqueTendanceCollection(livres, nomCollection){
  const largeur = 320, hauteur = 66;
  const gauche = 16, droite = largeur - 16, haut = 14, bas = hauteur - 10;
  const x = i => livres.length === 1 ? largeur / 2
    : gauche + i * (droite - gauche) / (livres.length - 1);
  const y = note => bas - (Math.max(0, Math.min(10, note)) / 10) * (bas - haut);
  const points = livres.map((l, i) => ({l, x:x(i), y:l.note != null ? y(l.note) : bas}));
  const notes = points.filter(pt => pt.l.note != null);
  const premierNote = notes[0] || null;
  const dernierNote = notes.length > 1 ? notes[notes.length - 1] : null;
  const segments = [];
  let segment = [];
  for(const point of points){
    if(point.l.note != null) segment.push(point);
    else {
      if(segment.length > 1) segments.push(segment);
      segment = [];
    }
  }
  if(segment.length > 1) segments.push(segment);
  const lignes = segments.map(seg =>
    `<polyline class="ligne-score" pathLength="1" points="${seg.map(pt => pt.x.toFixed(1) + "," + pt.y.toFixed(1)).join(" ")}"></polyline>`
  ).join("");
  const cercles = points.map(pt => {
    const statut = pt.l.statut === "termine" ? "terminé"
      : pt.l.statut === "en_cours" ? "en cours" : "à venir";
    const titre = `Tome ${pt.l.collection.numero} · ${pt.l.titre} · ` +
      (pt.l.note != null ? pt.l.note + " / 10" : statut);
    if(pt.l.note == null)
      return `<circle class="point-vide ${pt.l.statut}" cx="${pt.x.toFixed(1)}" cy="${bas}" r="3.6"><title>${echapper(titre)}</title></circle>`;
    if(pt === premierNote || pt === dernierNote)
      return `<circle class="point-bout ${pt.l.statut}" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="11"><title>${echapper(titre)}</title></circle>` +
        `<text class="score-bout" x="${pt.x.toFixed(1)}" y="${(pt.y + 3.6).toFixed(1)}">${pt.l.note}</text>`;
    return `<circle class="point-score ${pt.l.statut}" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4"><title>${echapper(titre)}</title></circle>`;
  }).join("");
  const cleAnimation = "collection:" + nomCollection;
  const dejaVue = lignesVues.has(cleAnimation) || MOUVEMENT_REDUIT.matches;
  return `<svg class="collection-graphique${dejaVue ? " visible" : ""}" data-cle-animation="${echapper(cleAnimation)}" style="--trace-collection:${dejaVue ? 0 : 1};--delai-points:${dejaVue ? 0 : 180}ms" viewBox="0 0 ${largeur} ${hauteur}" role="img" aria-label="Évolution des scores des tomes">` +
    lignes + cercles + `</svg>`;
}


function livresTiers(liste){
  return TIERS.map(([code, libelle]) => ({
    code, libelle,
    livres: liste.filter(l => l.tier === code)
      .sort((a,b) =>
        (a.auteurs[0] || "").localeCompare(b.auteurs[0] || "", "fr") ||
        ((a.collection && a.collection.nom) || "")
          .localeCompare((b.collection && b.collection.nom) || "", "fr") ||
        ((a.collection && a.collection.numero) || 0) -
          ((b.collection && b.collection.numero) || 0) ||
        a.titre.localeCompare(b.titre, "fr")),
  }));
}
function rendreTiers(liste){
  const zone = document.getElementById("tiers-rangees");
  if(!zone) return;
  const groupes = livresTiers(liste);
  zone.innerHTML = groupes.map(g =>
    `<section class="tier-strate tier-${g.code.toLowerCase()}" id="strate-${g.code}" aria-label="Tier ${g.code}, ${echapper(g.libelle)}">` +
    `<span class="tier-fantome" aria-hidden="true">${g.code}</span>` +
    `<div class="tier-entete"><span class="tier-lettre">${g.code}</span>` +
    `<span class="tier-libelle">${echapper(g.libelle)}</span></div>` +
    `<div class="tier-livres">` +
    (g.livres.length ? g.livres.map(l =>
      `<button type="button" class="tier-livre" data-fichier="${echapper(l.fichier)}" aria-label="Ouvrir ${echapper(l.titre)}${recoDe(l) ? ", " + LIBELLE_RECO[recoDe(l)] : ""}">` +
      (recoDe(l) ? `<span class="tier-reco${recoDe(l) === "fans" ? " fans" : ""}" aria-hidden="true">${LIBELLE_RECO[recoDe(l)]}</span>` : "") +
      `<span class="tier-couverture">` +
      (l.couverture ? `<img src="data:image/jpeg;base64,${l.couverture}" alt="" loading="lazy">`
                    : `<span class="couverture-vide" aria-hidden="true"></span>`) +
      `</span></button>`).join("")
      : "") +
    `</div></section>`).join("");
}
function markdownTiers(liste){
  const lignes = [];
  for(const g of livresTiers(liste)){
    lignes.push("## " + g.code + " · " + g.libelle, "");
    for(const l of g.livres)
      lignes.push("- " + l.titre + " (" + l.auteurs.join(", ") + ")");
    lignes.push("");
  }
  return lignes.join("\n");
}
function statutTiers(message){
  const el = document.getElementById("tiers-statut");
  if(el) el.textContent = message;
}
async function imageCouverture(l){
  if(!l.couverture) return null;
  const img = new Image();
  img.src = "data:image/jpeg;base64," + l.couverture;
  try { await img.decode(); } catch(e) {
    await new Promise((res, rej) => {
      img.onload = res; img.onerror = rej;
    });
  }
  return img;
}
async function genererPngTiers(liste){
  /* Même direction strates que la page, pensée pour Reddit :
     pas de colonne d'étiquette, en-tête de strate lisible de loin,
     lettre fantôme, couvertures qui rapetissent en descendant. */
  const groupes = livresTiers(liste);
  const largeur = 2400, marge = 56, gap = 18, entete = 0;
  const tailles = {S:196, A:176, B:160, C:146, D:134, F:134};
  const fonds = {S:"#26343a", A:"#293138", B:"#2b2f34",
                 C:"#2d2d31", D:"#33282e", F:"#3a2430"};
  const accents = {S:"#45d6d0", A:"#45d6d0", B:"#aeb8c0",
                   C:"#aeb8c0", D:"#e58aa8", F:"#e58aa8"};
  let hauteur = entete + marge;
  const plans = groupes.map(g => {
    const cw = tailles[g.code], ch = Math.round(cw * 1.5);
    const parRangee = Math.max(1, Math.floor(
      (largeur - 2*marge - 40 + gap) / (cw + gap)));
    const rangees = Math.max(1, Math.ceil(g.livres.length / parRangee));
    const h = 118 + rangees * (ch + gap) + 26;
    const plan = {...g, y: hauteur, h, cw, ch, parRangee};
    hauteur += h + 26;
    return plan;
  });
  hauteur += marge - 26;
  const canvas = document.createElement("canvas");
  canvas.width = largeur; canvas.height = hauteur;
  const ctx = canvas.getContext("2d");
  const police = "-apple-system, Helvetica, Arial, sans-serif";
  ctx.fillStyle = "#232629"; ctx.fillRect(0, 0, largeur, hauteur);
  for(const plan of plans){
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(marge, plan.y, largeur - 2*marge, plan.h, 44);
    ctx.clip();
    ctx.fillStyle = fonds[plan.code];
    ctx.fillRect(marge, plan.y, largeur - 2*marge, plan.h);
    ctx.fillStyle = accents[plan.code];
    ctx.fillRect(marge, plan.y, 10, plan.h);
    ctx.fillStyle = "rgba(236,239,241,0.055)";
    ctx.font = "950 430px " + police;
    ctx.textAlign = "right";
    ctx.fillText(plan.code, largeur - marge + 24, plan.y + 330);
    ctx.textAlign = "left";
    ctx.fillStyle = accents[plan.code];
    ctx.font = "950 104px " + police;
    ctx.fillText(plan.code, marge + 44, plan.y + 108);
    ctx.fillStyle = "#eceff1";
    ctx.font = "850 42px " + police;
    ctx.fillText(plan.libelle.toUpperCase(),
      marge + 44 + ctx.measureText(plan.code).width + 90, plan.y + 96);
    ctx.textAlign = "left";
    for(let i = 0; i < plan.livres.length; i++){
      const l = plan.livres[i];
      const x = marge + 44 + (i % plan.parRangee) * (plan.cw + gap);
      const y = plan.y + 132 +
        Math.floor(i / plan.parRangee) * (plan.ch + gap);
      const img = await imageCouverture(l).catch(() => null);
      ctx.save();
      ctx.beginPath(); ctx.roundRect(x, y, plan.cw, plan.ch, 14);
      ctx.clip();
      if(img){
        const echelle = Math.max(plan.cw / img.naturalWidth,
                                 plan.ch / img.naturalHeight);
        const sw = plan.cw / echelle, sh = plan.ch / echelle;
        ctx.drawImage(img, (img.naturalWidth - sw)/2,
          (img.naturalHeight - sh)/2, sw, sh, x, y, plan.cw, plan.ch);
      } else {
        ctx.fillStyle = "#343a40"; ctx.fillRect(x, y, plan.cw, plan.ch);
        ctx.fillStyle = "#eceff1";
        ctx.font = "700 26px " + police;
        const mots = l.titre.split(" ");
        let ligne = "", ly = y + 48;
        for(const mot of mots){
          if((ligne + " " + mot).length > 13){
            ctx.fillText(ligne, x + 12, ly); ly += 34; ligne = mot;
            if(ly > y + plan.ch - 14) break;
          } else ligne = ligne ? ligne + " " + mot : mot;
        }
        if(ligne && ly <= y + plan.ch - 14)
          ctx.fillText(ligne, x + 12, ly);
      }
      ctx.restore();
      if(recoDe(l)){
        const fans = recoDe(l) === "fans";
        /* Une seule ligne comme le tier S de la page, texte
           réduit au besoin pour tenir dans la couverture. */
        const texteReco = fans ? "Fans du genre" : "Grand public";
        let taille = 26;
        ctx.font = "800 " + taille + "px " + police;
        const dispo = plan.cw - 40;
        const largeurTexte = ctx.measureText(texteReco).width;
        if(largeurTexte > dispo){
          taille = Math.max(14, Math.floor(taille * dispo / largeurTexte));
          ctx.font = "800 " + taille + "px " + police;
        }
        const lw = ctx.measureText(texteReco).width + 24;
        const lh = Math.round(taille * 1.7);
        ctx.fillStyle = fans ? "rgba(16,74,72,.92)" : "rgba(90,32,52,.92)";
        ctx.beginPath();
        ctx.roundRect(x + 8, y + 8, lw, lh, 14);
        ctx.fill();
        ctx.strokeStyle = fans ? "rgba(69,214,208,.6)" : "rgba(229,138,168,.6)";
        ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = fans ? "#a7f0ec" : "#f2bfd1";
        ctx.fillText(texteReco, x + 20, y + 8 + taille + 5);
      }
    }

    ctx.restore();
  }
  return new Promise((res, rej) =>
    canvas.toBlob(b => b ? res(b) : rej(new Error("PNG impossible")),
      "image/png"));
}
async function exporterTiersPng(){
  const bouton = document.getElementById("exporter-tiers-png");
  if(bouton) bouton.disabled = true;
  statutTiers("Génération de l'image…");
  try {
    const blob = await genererPngTiers(filtres());
    const nom = "tier-list-lectures.png";
    if(document.body.classList.contains("pont-actif")){
      /* Partage côté plugin, dans le document principal
         d'Obsidian : l'iframe sandboxée n'a pas droit au
         Web Share, et le geste doit être frais. Le plugin
         ouvre une modale, deuxième toucher pour partager. */
      const buf = await blob.arrayBuffer();
      window.parent.postMessage(
        {type:"explorateur:export-tierlist", nom, buf,
         markdown: markdownTiers(filtres())}, "*", [buf]);
      statutTiers("Image prête, choisis où l'envoyer.");
    } else {
      const fichier = new File([blob], nom, {type:"image/png"});
      if(navigator.canShare && navigator.canShare({files:[fichier]})){
        await navigator.share({files:[fichier]});
        statutTiers("Image partagée.");
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = nom; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        statutTiers("Image téléchargée : " + nom);
      }
    }
  } catch(e) {
    statutTiers(e && e.name === "AbortError"
      ? "Partage annulé." : "Export impossible pour le moment.");
  } finally {
    if(bouton) bouton.disabled = false;
  }
}
async function exporterTiersMd(){
  const texte = markdownTiers(filtres());
  try {
    if(navigator.share){
      await navigator.share({title:"Tier list de lectures", text:texte});
      statutTiers("Texte partagé.");
      return;
    }
    throw new Error("sans partage");
  } catch(e) {
    if(e && e.name === "AbortError"){
      statutTiers("Partage annulé."); return;
    }
  }
  try {
    await navigator.clipboard.writeText(texte);
    statutTiers("Texte copié, prêt à coller.");
  } catch(e) {
    const url = URL.createObjectURL(
      new Blob([texte], {type:"text/markdown"}));
    const a = document.createElement("a");
    a.href = url; a.download = "tier-list-lectures.md"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    statutTiers("Texte téléchargé : tier-list-lectures.md");
  }
}

function rendreCollections(liste){
  const groupes = new Map();
  for(const l of liste){
    if(!l.collection) continue;
    if(!groupes.has(l.collection.nom)) groupes.set(l.collection.nom, []);
    groupes.get(l.collection.nom).push(l);
  }
  const collections = [...groupes.entries()].map(([nom, livres]) => {
    const ordonnes = [...livres].sort((a,b) =>
      a.collection.numero - b.collection.numero || a.titre.localeCompare(b.titre, "fr"));
    const notes = ordonnes.filter(l => l.note != null).map(l => l.note);
    const debuts = ordonnes.map(l => l.debut).filter(Boolean).sort();
    const fins = ordonnes.map(l => l.fin).filter(Boolean).sort();
    return {nom, livres:ordonnes,
      termines:ordonnes.filter(l => l.statut === "termine").length,
      score:notes.length ? moyenne(notes) : null,
      premierDebut:debuts[0] || null,
      derniereFin:fins.length ? fins[fins.length - 1] : null};
  }).sort((a,b) => b.termines - a.termines || b.livres.length - a.livres.length ||
                   a.nom.localeCompare(b.nom, "fr"));
  document.getElementById("collections-compte").textContent =
    collections.length + (collections.length > 1 ? " collections" : " collection");
  if(!collections.length){
    document.getElementById("collections").innerHTML =
      `<div class="vide">Aucune collection dans la sélection.</div>`;
    return;
  }
  document.getElementById("collections").innerHTML = collections.map(c => {
    const couvertures = c.livres.map(l => {
      const image = l.couverture
        ? `<img src="data:image/jpeg;base64,${l.couverture}" alt="" loading="lazy">`
        : `<span class="couverture-vide" aria-hidden="true"></span>`;
      return `<span class="collection-tome">` +
        `<button class="collection-couverture ${l.statut}" data-fichier="${echapper(l.fichier)}" ` +
        `aria-label="Ouvrir ${echapper(l.titre)}, tome ${l.collection.numero}, ${l.statut === "termine" ? "terminé" : l.statut === "en_cours" ? "en cours" : "à venir"}">` +
        image + `</button><span class="collection-numero">${l.collection.numero}</span></span>`;
    }).join("");
    const debut = c.premierDebut ? dateFr(c.premierDebut) : "Pas encore commencé";
    const fin = c.derniereFin ? dateFr(c.derniereFin)
      : c.livres.some(l => l.statut === "en_cours") ? "En cours" : "À venir";
    return `<article class="collection-carte">
      <div class="collection-tete">
        <div><h3 title="${echapper(c.nom)}">${echapper(c.nom)}</h3></div>
        ${c.score != null ? `<span class="collection-score${c.score >= 9.95 ? " dix" : ""}" aria-label="Score moyen ${decimal(c.score)} sur 10">${decimal(c.score)}</span>` : ""}
      </div>
      <div class="collection-couvertures" aria-label="Tomes de ${echapper(c.nom)}">${couvertures}</div>
      <div class="collection-tendance">
        <div class="collection-dates">
          <span>Début <b>${echapper(debut)}</b></span>
          <span class="fleche" aria-hidden="true">${ICONES.flecheDroite}</span>
          <span class="fin">Fin <b>${echapper(fin)}</b></span>
        </div>
        ${graphiqueTendanceCollection(c.livres, c.nom)}
      </div>
      <div class="collection-pied">
        <button class="collection-voir" data-filtrer-serie="${echapper(c.nom)}">Voir les livres ${ICONES.chevronDroit}</button>
      </div>
    </article>`;
  }).join("");
  preparerAnimationsLignes();
}

let retroDiapos = [];
let retroIndex = 0;
let retroDeclencheur = null;
function couvertureRetro(l, classe = "", index = 0){
  if(!l) return "";
  const image = l.couverture
    ? `<img src="data:image/jpeg;base64,${l.couverture}" alt="Couverture de ${echapper(l.titre)}">`
    : `<span class="couverture-vide" aria-hidden="true"></span>`;
  return `<button class="${classe}" style="--i:${index}" data-fichier="${echapper(l.fichier)}" aria-label="Ouvrir ${echapper(l.titre)}">${image}</button>`;
}
function statsRetro(livres, cleFn){
  const groupes = regrouper(livres, cleFn).map(([nom, membres]) => {
    const notes = membres.filter(l => l.note != null).map(l => l.note);
    return {nom, nombre:membres.length,
            score:notes.length ? moyenne(notes) : null};
  });
  const parNombre = [...groupes].sort((a,b) =>
    b.nombre - a.nombre || (b.score ?? -1) - (a.score ?? -1) ||
    String(a.nom).localeCompare(String(b.nom), "fr"));
  const parScore = groupes.filter(g => g.score != null).sort((a,b) =>
    b.score - a.score || b.nombre - a.nombre ||
    String(a.nom).localeCompare(String(b.nom), "fr"));
  return {differents:groupes.length, plusLu:parNombre[0], meilleur:parScore[0],
          parNombre, parScore};
}
function ligneStatRetro(libelle, valeur, detail, i){
  return `<div class="retro-ligne" style="--i:${i}"><b>${echapper(libelle)}` +
    (detail ? `<small>${echapper(detail)}</small>` : "") +
    `</b><span>${echapper(valeur)}</span></div>`;
}
function construireRetrospective(){
  const annees = [...new Set(LIVRES.filter(l => l.fin).map(l => l.fin.slice(0,4)))].sort();
  const annee = annees.includes("2026") ? "2026" : annees[annees.length - 1];
  const livres = LIVRES.filter(l => l.fin && l.fin.startsWith(annee));
  const avecCouverture = livres.filter(l => l.couverture);
  const pages = livres.reduce((a,l) => a + (l.pages || 0), 0);
  const notes = livres.filter(l => l.note != null).map(l => l.note);
  const dix = livres.filter(l => l.note === 10);
  const dixCouvertures = dix.filter(l => l.couverture);
  const plusGros = [...avecCouverture].sort((a,b) => (b.pages || 0) - (a.pages || 0))[0];
  const rapides = avecCouverture.filter(l => l.pages && duree(l) > 0)
    .sort((a,b) => b.pages / duree(b) - a.pages / duree(a));
  const plusRapide = rapides[0];
  const themes = regrouper(livres, themesDe)
    .sort((a,b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "fr")).slice(0,4);
  const collections = regrouper(LIVRES.filter(l => l.collection), l => [l.collection.nom])
    .map(([nom, membres]) => [nom, membres,
      membres.filter(l => l.statut === "termine").length])
    .sort((a,b) => b[2] - a[2] || b[1].length - a[1].length).slice(0,4);
  const genres = statsRetro(livres, l => l.categories);
  const auteurs = statsRetro(livres, l => l.auteurs);
  const anneesParution = statsRetro(livres, l => {
    const a = anneePremiere(l);
    return a == null ? [] : [a < 0 ? "vers " + (-a) + " av. J.-C." : String(a)];
  });
  const decenniesParution = statsRetro(livres, l => [decennieDe(l)]);
  const exAequoNombre = stats => stats.parNombre
    .filter(g => g.nombre === stats.plusLu.nombre).map(g => g.nom);
  const exAequoScore = stats => stats.parScore
    .filter(g => Math.abs(g.score - stats.meilleur.score) < .001 &&
                 g.nombre === stats.meilleur.nombre).map(g => g.nom);
  const joindre = nomsBruts => {
    const noms = [...nomsBruts].sort((a,b) =>
      String(a).localeCompare(String(b), "fr", {numeric:true}));
    return noms.length <= 2 ? noms.join(" et ")
      : noms.slice(0, -1).join(", ") + " et " + noms[noms.length - 1];
  };
  const citationsAvecCouverture = CITATIONS.filter(c => {
    const l = PAR_FICHIER.get(c.fichier);
    return l && l.couverture;
  });
  const citation = citationsAvecCouverture.length
    ? citationsAvecCouverture[
        Math.floor(Math.random() * citationsAvecCouverture.length)] : null;
  const livreCitation = citation ? PAR_FICHIER.get(citation.fichier) : null;
  /* Citation très longue : réduire la taille pour qu'elle tienne
     entière dans l'écran, sans jamais être coupée en haut ou en bas.
     Sous 240 caractères, la taille historique est inchangée. */
  const tailleCitation = !citation ? "clamp(24px,6vw,38px)"
    : citation.texte.length > 460 ? "clamp(17px,3.9vw,26px)"
    : citation.texte.length > 340 ? "clamp(19px,4.4vw,30px)"
    : citation.texte.length > 240 ? "clamp(20px,5vw,34px)"
    : "clamp(24px,6vw,38px)";
  document.getElementById("retro-titre").textContent = "Ton année en livres · " + annee;
  document.getElementById("retro-sous").textContent =
    livres.length + " livres terminés, " + nombre(pages) + " pages, une histoire à raconter.";
  const mur = [...avecCouverture]
    .sort((a,b) => a.fin.localeCompare(b.fin) || a.titre.localeCompare(b.titre, "fr"));
  retroDiapos = [
    `<div class="retro-mur">
       <div class="retro-mur-couvertures">${mur.map((l, i) => couvertureRetro(l, "", i)).join("")}</div>
       <div class="retro-mur-voile"></div>
       <div class="retro-mur-contenu">
         <p class="retro-sur">Rétrospective ${annee}</p>
         <h2>Ton année en <em>livres</em></h2>
         <p class="retro-texte"><b>${livres.length} livres terminés.</b> Des mondes entiers, des idées qui restent.</p>
       </div>
     </div>`,
    `<p class="retro-sur">Le grand total</p>
     <div class="retro-grand">${nombre(pages)}</div>
     <h2>pages traversées</h2>
     <p class="retro-texte"><b>${nombre(pages / 365)} pages par jour</b> en moyenne. Durée médiane, <b>${nombre(mediane(livres.map(duree).filter(d => d != null)))} jours</b> par livre.</p>`,
    `<p class="retro-sur">Le niveau</p>
     <div class="retro-grand">${decimal(moyenne(notes))}</div>
     <h2>de note moyenne</h2>
     <p class="retro-texte"><b>${dix.length} livres à 10 sur 10.</b> Souvent des livres qui comptent.</p>
     <div class="retro-couvertures">${dixCouvertures.slice(0,12).map((l, i) => couvertureRetro(l, "", i)).join("")}</div>`,
    `<p class="retro-sur">Tes genres en ${annee}</p>
     <h2>${genres.differents} genres différents</h2>
     <div class="retro-liste">` +
       ligneStatRetro("Le plus lu", genres.plusLu.nombre + " livres",
                      genres.plusLu.nom, 0) +
       ligneStatRetro("Meilleur score", decimal(genres.meilleur.score),
                      joindre(exAequoScore(genres)) + " · " +
                      genres.meilleur.nombre + " livre" +
                      (genres.meilleur.nombre > 1 ? "s" : ""), 1) +
       ligneStatRetro("Aussi présents", genres.parNombre.slice(1, 4)
                        .map(g => g.nombre).join(" · ") + " livres",
                      genres.parNombre.slice(1, 4).map(g => g.nom).join(", "), 2) +
     `</div>
     <p class="retro-texte">Un genre domine, sans fermer les autres portes.</p>`,
    `<p class="retro-sur">Tes auteurs en ${annee}</p>
     <h2>${auteurs.differents} auteurs différents</h2>
     <div class="retro-liste">` +
       ligneStatRetro("Le plus lu", auteurs.plusLu.nombre + " livres",
                      auteurs.plusLu.nom + " · " +
                      decimal(auteurs.plusLu.score) + " de moyenne", 0) +
       ligneStatRetro("Meilleur score", decimal(auteurs.meilleur.score),
                      joindre(exAequoScore(auteurs)) + " · " +
                      auteurs.meilleur.nombre + " livres", 1) +
       ligneStatRetro("Aussi présents", auteurs.parNombre.slice(1, 4)
                        .map(g => g.nombre).join(" · ") + " livres",
                      auteurs.parNombre.slice(1, 4).map(g => g.nom).join(", "), 2) +
     `</div>
     <p class="retro-texte">Des fidélités, plein de nouvelles voix.</p>`,
    `<p class="retro-sur">Machine à remonter le temps</p>
     <h2>${anneesParution.differents} années de première parution</h2>
     <div class="retro-liste">` +
       ligneStatRetro("Années les plus visitées",
                      anneesParution.plusLu.nombre + " livres chacune",
                      joindre(exAequoNombre(anneesParution)), 0) +
       ligneStatRetro("Meilleur score", decimal(anneesParution.meilleur.score),
                      joindre(exAequoScore(anneesParution)) + " · " +
                      anneesParution.meilleur.nombre + " livres chacune", 1) +
       ligneStatRetro("Décennie la plus visitée",
                      decenniesParution.plusLu.nombre + " livres",
                      decenniesParution.plusLu.nom + " · " +
                      decimal(decenniesParution.plusLu.score) + " de moyenne", 2) +
       ligneStatRetro("Décennie au meilleur score",
                      decimal(decenniesParution.meilleur.score),
                      decenniesParution.meilleur.nom + " · " +
                      decenniesParution.meilleur.nombre + " livres", 3) +
     `</div>
     <p class="retro-texte">Le présent, avec de longs voyages dans le temps.</p>`,
    `<p class="retro-sur">Le monstre de l’année</p>
     <h2>Le plus gros voyage</h2>
     <div class="retro-livre">${couvertureRetro(plusGros)}
       <div><h3>${echapper(plusGros.titre)}</h3>
       <p>${echapper(plusGros.auteurs.join(", "))}<br><b style="color:var(--turq-pale)">${nombre(plusGros.pages)} pages</b> en ${duree(plusGros)} jours.</p></div>
     </div>`,
    `<p class="retro-sur">Vitesse de croisière</p>
     <div class="retro-grand">${nombre(plusRapide.pages / duree(plusRapide))}</div>
     <h2>pages par jour</h2>
     <div class="retro-livre">${couvertureRetro(plusRapide)}
       <div><h3>${echapper(plusRapide.titre)}</h3>
       <p>${nombre(plusRapide.pages)} pages en ${duree(plusRapide)} jours. Impossible à lâcher.</p></div>
     </div>`,
    `<p class="retro-sur">Ce qui te travaille</p>
     <h2>Tes thèmes dominants</h2>
     <div class="retro-liste">${themes.map(([nom, membres], i) =>
       `<div class="retro-ligne" style="--i:${i}"><b>${echapper(nom)}</b><span>${membres.length} livres</span></div>`).join("")}</div>
     <p class="retro-texte">Les mêmes questions, d’un univers à l’autre.</p>`,
    `<p class="retro-sur">Les grandes sagas</p>
     <h2>Tes collections en chiffres</h2>
     <div class="retro-liste">${collections.map(([nom, membres, termines], i) =>
       `<div class="retro-ligne" style="--i:${i}"><b>${echapper(nom)}</b><span>${termines}/${membres.length} tomes</span></div>`).join("")}</div>
     <p class="retro-texte">La suite t’attend déjà.</p>`,
    citation && livreCitation
      ? `<p class="retro-sur">Pour finir</p>
         <h2>Une phrase qui reste</h2>
         <p class="retro-texte" style="font-size:${tailleCitation};color:var(--texte);max-width:24ch">« ${echapper(citation.texte)} »</p>
         <p class="retro-texte"><b>${echapper(livreCitation.titre)}</b> · ${echapper(livreCitation.auteurs.join(", "))}</p>`
      : `<p class="retro-sur">Pour finir</p><h2>Et ce n’est qu’un début</h2>
         <p class="retro-texte">${LIVRES.length} livres dans ton univers, ${LIVRES.filter(l => l.statut === "a_venir").length} déjà en attente.</p>`,
  ];
}

function appliquerMurRetro(){
  const fenetre = document.getElementById("retro-fenetre");
  const grille = document.querySelector(".retro-mur-couvertures");
  if(!fenetre || !grille) return;
  const boutons = [...grille.querySelectorAll("button")];
  if(!boutons.length) return;
  const rect = fenetre.getBoundingClientRect();
  const largeur = Math.max(200, rect.width);
  const hauteur = Math.max(300, rect.height);
  let meilleur = null;
  if(largeur < 700){
    // Téléphone : 5 colonnes par 8 rangées, fond rempli à 100 %.
    meilleur = {colonnes:5, rangees:8, nombre:40};
  } else {
    // iPad : grille complète qui remplit aussi tout le fond, cellules
    // le plus près possible du format couverture 2 sur 3.
    for(let colonnes = 5; colonnes <= 10; colonnes++){
      for(let rangees = 4; rangees <= 8; rangees++){
        const nombre = colonnes * rangees;
        if(nombre > boutons.length) continue;
        const celluleL = largeur / colonnes;
        const celluleH = hauteur / rangees;
        const distortion = Math.abs(Math.log((celluleL / celluleH) / (2 / 3))) +
          Math.abs(nombre - 40) / 100;
        if(!meilleur || distortion < meilleur.score)
          meilleur = {colonnes, rangees, nombre, score:distortion};
      }
    }
  }
  if(!meilleur || meilleur.nombre > boutons.length) return;
  grille.style.gridTemplateColumns = `repeat(${meilleur.colonnes}, 1fr)`;
  grille.style.gridTemplateRows = `repeat(${meilleur.rangees}, 1fr)`;
  grille.dataset.colonnes = String(meilleur.colonnes);
  grille.dataset.rangees = String(meilleur.rangees);
  // Sous-ensemble réparti sur l'année, rangées toujours complètes.
  const choisis = new Set();
  for(let i = 0; i < meilleur.nombre; i++)
    choisis.add(Math.floor(i * boutons.length / meilleur.nombre));
  let position = 0;
  boutons.forEach((bouton, i) => {
    const visible = choisis.has(i);
    bouton.style.display = visible ? "" : "none";
    bouton.style.order = visible ? String(position++) : "";
    bouton.tabIndex = visible ? 0 : -1;
  });
}

let retroMinuteur = 0;
let retroDebut = 0;
let retroEcoule = 0;
let retroDuree = 5600;
let retroEnPause = false;
let retroPointeur = null;
let retroSupprimerClicJusqua = 0;
let retroAnimationChiffre = 0;
let retroEntreeMinuteur = 0;

const DUREES_RETRO = [6800, 6200, 7000, 8200, 8200, 9000,
                      6200, 6600, 7200, 6600, 9000];
function dureeRetro(){
  return DUREES_RETRO[retroIndex] || 7000;
}
function rendrePisteRetro(){
  const piste = document.getElementById("retro-piste");
  piste.innerHTML = retroDiapos.map((diapo, i) =>
    `<section class="retro-diapo" data-retro-index="${i}" aria-hidden="true">${diapo}</section>`
  ).join("");
  document.getElementById("retro-segments").innerHTML =
    retroDiapos.map(() => "<i><b></b></i>").join("");
}
function peindreSegmentsRetro(progression = null){
  const segments = document.querySelectorAll("#retro-segments i");
  segments.forEach((segment, i) => {
    const remplissage = segment.querySelector("b");
    let fraction = 0;
    if(i < retroIndex) fraction = 1;
    else if(i === retroIndex)
      fraction = progression == null
        ? Math.min(1, retroEcoule / retroDuree) : progression / 100;
    segment.classList.toggle("passe", i < retroIndex);
    segment.classList.toggle("actif", i === retroIndex);
    if(remplissage)
      remplissage.style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;
  });
}
function positionnerPisteRetro(decalagePx = 0, instant = false){
  const piste = document.getElementById("retro-piste");
  if(!piste) return;
  if(instant || MOUVEMENT_REDUIT.matches){
    piste.classList.add("sans-transition");
    piste.style.transform =
      `translate3d(calc(${-retroIndex * 100}% + ${decalagePx}px), 0, 0)`;
    void piste.offsetWidth;
    piste.classList.remove("sans-transition");
    return;
  }
  // Retirer sans-transition et forcer un reflow avant de changer le
  // transform, sinon certains navigateurs sautent directement à la
  // place finale sans transition.
  piste.classList.remove("sans-transition");
  void piste.offsetWidth;
  piste.style.transform =
    `translate3d(calc(${-retroIndex * 100}% + ${decalagePx}px), 0, 0)`;
}
function animerChiffreRetro(diapo){
  cancelAnimationFrame(retroAnimationChiffre);
  const element = diapo ? diapo.querySelector(".retro-grand") : null;
  if(!element) return;
  if(!element.dataset.valeurFinale)
    element.dataset.valeurFinale = element.textContent.trim();
  const texteFinal = element.dataset.valeurFinale;
  const correspondance = texteFinal.match(/^([0-9][0-9\s]*(?:,[0-9]+)?)$/);
  if(!correspondance || MOUVEMENT_REDUIT.matches){
    element.textContent = texteFinal;
    return;
  }
  const cible = Number(correspondance[1].replace(/\s/g, "").replace(",", "."));
  const decimales = correspondance[1].includes(",");
  const debut = performance.now();
  const dureeAnimation = 920;
  const pas = maintenant => {
    const t = Math.min(1, (maintenant - debut) / dureeAnimation);
    const adouci = 1 - Math.pow(1 - t, 4);
    const valeur = cible * adouci;
    element.textContent = t === 1 ? texteFinal
      : decimales ? decimal(valeur) : nombre(valeur);
    if(t < 1) retroAnimationChiffre = requestAnimationFrame(pas);
  };
  element.textContent = decimales ? decimal(0) : nombre(0);
  retroAnimationChiffre = requestAnimationFrame(pas);
}
function arreterMinuteurRetro(){
  cancelAnimationFrame(retroMinuteur);
  retroMinuteur = 0;
}
function pasMinuteurRetro(maintenant){
  if(retroEnPause || !document.getElementById("retrospective").classList.contains("ouvert"))
    return;
  retroEcoule = Math.min(retroDuree, retroEcoule + maintenant - retroDebut);
  retroDebut = maintenant;
  peindreSegmentsRetro();
  if(retroEcoule >= retroDuree){
    if(retroIndex >= retroDiapos.length - 1) fermerRetrospective();
    else allerRetro(retroIndex + 1, 1);
    return;
  }
  retroMinuteur = requestAnimationFrame(pasMinuteurRetro);
}
function demarrerMinuteurRetro(reprendre = false){
  arreterMinuteurRetro();
  if(MOUVEMENT_REDUIT.matches){
    peindreSegmentsRetro(retroIndex === retroDiapos.length - 1 ? 100 : 0);
    return;
  }
  if(!reprendre) retroEcoule = 0;
  retroDuree = dureeRetro();
  retroEnPause = false;
  retroDebut = performance.now();
  peindreSegmentsRetro();
  retroMinuteur = requestAnimationFrame(pasMinuteurRetro);
}
function mettreRetroEnPause(){
  if(MOUVEMENT_REDUIT.matches || retroEnPause) return;
  retroEnPause = true;
  arreterMinuteurRetro();
  peindreSegmentsRetro();
}
function reprendreRetro(){
  if(MOUVEMENT_REDUIT.matches ||
     !document.getElementById("retrospective").classList.contains("ouvert")) return;
  demarrerMinuteurRetro(true);
}
function afficherRetro(direction = 1, instant = false){
  const diapos = [...document.querySelectorAll(".retro-diapo")];
  if(diapos.length !== retroDiapos.length) rendrePisteRetro();
  document.querySelectorAll(".retro-diapo").forEach((diapo, i) => {
    const active = i === retroIndex;
    diapo.classList.toggle("active", active);
    diapo.setAttribute("aria-hidden", active ? "false" : "true");
    diapo.querySelectorAll("button").forEach(bouton => {
      bouton.tabIndex = active && bouton.style.display !== "none" ? 0 : -1;
    });
  });
  positionnerPisteRetro(0, instant);
  retroEcoule = 0;
  retroDuree = dureeRetro();
  peindreSegmentsRetro(MOUVEMENT_REDUIT.matches ? 0 : null);
  // La cascade d'entrée et le comptage du chiffre partent dans la même
  // frame que le glissement, pour que l'écran arrive directement dans
  // la transition. Les lancer après l'arrivée affichait d'abord la
  // page pleine et le chiffre final, puis l'opacité tombait à 38 %
  // et le chiffre repartait de zéro : le flash.
  clearTimeout(retroEntreeMinuteur);
  const diapoActive = document.querySelector(".retro-diapo.active");
  document.querySelectorAll(".retro-diapo").forEach(d => {
    d.classList.remove("pre-entree");
    d.classList.toggle("entree", d === diapoActive);
  });
  animerChiffreRetro(diapoActive);
  document.getElementById("retro-aide").innerHTML = MOUVEMENT_REDUIT.matches
    ? "<span>Glisser</span> ou toucher les côtés pour naviguer"
    : "<span>Glisser</span> ou toucher les côtés · maintenir pour mettre en pause";
}
function allerRetro(index, direction = 1){
  const cible = Math.max(0, Math.min(retroDiapos.length - 1, index));
  if(cible === retroIndex){
    positionnerPisteRetro(0);
    demarrerMinuteurRetro();
    return;
  }
  retroIndex = cible;
  afficherRetro(direction);
  demarrerMinuteurRetro();
}
function avancerRetro(){
  if(retroIndex >= retroDiapos.length - 1) fermerRetrospective();
  else allerRetro(retroIndex + 1, 1);
}
function reculerRetro(){
  if(retroIndex > 0) allerRetro(retroIndex - 1, -1);
  else {
    positionnerPisteRetro(0);
    demarrerMinuteurRetro();
  }
}
function ouvrirRetrospective(){
  construireRetrospective();
  retroIndex = 0;
  retroDeclencheur = document.activeElement;
  rendrePisteRetro();
  const overlay = document.getElementById("retrospective");
  overlay.classList.add("ouvert");
  overlay.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  appliquerMurRetro();
  afficherRetro(1, true);
  demarrerMinuteurRetro();
  document.getElementById("retro-scene").focus({preventScroll:true});
}
function fermerRetrospective(){
  const overlay = document.getElementById("retrospective");
  if(!overlay.classList.contains("ouvert")) return;
  arreterMinuteurRetro();
  clearTimeout(retroEntreeMinuteur);
  cancelAnimationFrame(retroAnimationChiffre);
  retroEnPause = false;
  retroPointeur = null;
  overlay.classList.remove("ouvert");
  overlay.setAttribute("aria-hidden", "true");
  if(!document.getElementById("detail").classList.contains("ouvert"))
    document.body.style.overflow = "";
  if(retroDeclencheur && document.contains(retroDeclencheur))
    retroDeclencheur.focus({preventScroll:true});
}

function preArmerRetro(){
  if(MOUVEMENT_REDUIT.matches) return;
  document.querySelectorAll(".retro-diapo").forEach((diapo, i) => {
    if(Math.abs(i - retroIndex) !== 1) return;
    diapo.classList.add("pre-entree");
    const grand = diapo.querySelector(".retro-grand");
    if(grand){
      if(!grand.dataset.valeurFinale)
        grand.dataset.valeurFinale = grand.textContent.trim();
      grand.textContent = grand.dataset.valeurFinale.includes(",")
        ? decimal(0) : nombre(0);
    }
  });
}
function desArmerRetro(){
  document.querySelectorAll(".retro-diapo.pre-entree").forEach(diapo => {
    diapo.classList.remove("pre-entree");
    const grand = diapo.querySelector(".retro-grand");
    if(grand && grand.dataset.valeurFinale)
      grand.textContent = grand.dataset.valeurFinale;
  });
}
function installerGestesRetro(){
  const scene = document.querySelector(".retro-scene");
  scene.addEventListener("pointerdown", e => {
    if(e.target.closest("#retro-fermer")) return;
    clearTimeout(retroEntreeMinuteur);
    preArmerRetro();
    const piste = document.getElementById("retro-piste");
    const fenetre = document.getElementById("retro-fenetre");
    const matrice = new DOMMatrixReadOnly(getComputedStyle(piste).transform);
    const largeurFenetre = fenetre.getBoundingClientRect().width || 1;
    // Décalage de base : si une transition était en cours, la piste reste
    // exactement où le doigt l'attrape au lieu de sauter à sa cible.
    const base = matrice.m41 + retroIndex * largeurFenetre;
    piste.classList.add("sans-transition");
    piste.style.transform =
      `translate3d(calc(${-retroIndex * 100}% + ${base}px), 0, 0)`;
    retroPointeur = {id:e.pointerId, x:e.clientX, y:e.clientY,
                     dernierX:e.clientX, dernierTemps:performance.now(),
                     vitesse:0, glissement:false, base,
                     debut:performance.now(),
                     bouton:e.target.closest("button")};
    mettreRetroEnPause();
  });
  scene.addEventListener("pointermove", e => {
    if(!retroPointeur || retroPointeur.id !== e.pointerId) return;
    const maintenant = performance.now();
    const dx = e.clientX - retroPointeur.x;
    const dy = e.clientY - retroPointeur.y;
    const dt = Math.max(1, maintenant - retroPointeur.dernierTemps);
    retroPointeur.vitesse =
      .72 * retroPointeur.vitesse +
      .28 * ((e.clientX - retroPointeur.dernierX) / dt);
    retroPointeur.dernierX = e.clientX;
    retroPointeur.dernierTemps = maintenant;
    if(!retroPointeur.glissement &&
       Math.abs(dx) > 9 && Math.abs(dx) > Math.abs(dy) * 1.15)
      retroPointeur.glissement = true;
    if(!retroPointeur.glissement) return;
    let decalage = retroPointeur.base + dx;
    if((retroIndex === 0 && decalage > 0) ||
       (retroIndex === retroDiapos.length - 1 && decalage < 0))
      decalage = retroPointeur.base + dx * .34;
    const piste = document.getElementById("retro-piste");
    piste.classList.add("sans-transition");
    piste.style.transform =
      `translate3d(calc(${-retroIndex * 100}% + ${decalage}px), 0, 0)`;
  });
  const terminerPointeur = e => {
    if(!retroPointeur || retroPointeur.id !== e.pointerId) return;
    const pointeur = retroPointeur;
    retroPointeur = null;
    const dx = e.clientX - pointeur.x;
    const dy = e.clientY - pointeur.y;
    const dureeTouche = performance.now() - pointeur.debut;
    const largeur = scene.getBoundingClientRect().width;
    const seuil = Math.min(92, Math.max(46, largeur * .16));
    const balayage = pointeur.glissement &&
      (Math.abs(dx) >= seuil || Math.abs(pointeur.vitesse) >= .45) &&
      Math.abs(dx) > Math.abs(dy) * 1.1;
    if(balayage){
      retroSupprimerClicJusqua = Date.now() + 650;
      const direction = dx !== 0 ? dx : pointeur.vitesse;
      if(direction < 0) avancerRetro();
      else reculerRetro();
    } else if(pointeur.glissement){
      retroSupprimerClicJusqua = Date.now() + 350;
      desArmerRetro();
      positionnerPisteRetro(0);
      reprendreRetro();
    } else if(dureeTouche < 320 && Math.abs(dx) < 18 && Math.abs(dy) < 18){
      if(pointeur.bouton){
        reprendreRetro();
      } else {
        const rect = scene.getBoundingClientRect();
        if(e.clientX < rect.left + rect.width * .34) reculerRetro();
        else avancerRetro();
      }
    } else {
      reprendreRetro();
    }
  };
  scene.addEventListener("pointerup", terminerPointeur);
  scene.addEventListener("pointercancel", e => {
    if(!retroPointeur || retroPointeur.id !== e.pointerId) return;
    retroPointeur = null;
    desArmerRetro();
    positionnerPisteRetro(0);
    reprendreRetro();
  });
  window.addEventListener("resize", () => {
    if(document.getElementById("retrospective").classList.contains("ouvert"))
      appliquerMurRetro();
  });
  document.addEventListener("visibilitychange", () => {
    if(!document.getElementById("retrospective").classList.contains("ouvert")) return;
    if(document.hidden) mettreRetroEnPause();
    else reprendreRetro();
  });
}

function trier(liste){
  const t = [...liste];
  const date = l => l.fin || l.debut || "";
  switch(etat.tri){
    case "fin-asc": t.sort((a,b) => date(a).localeCompare(date(b)) || a.titre.localeCompare(b.titre,"fr")); break;
    case "note-desc": t.sort((a,b) => (b.note ?? -1) - (a.note ?? -1) || date(b).localeCompare(date(a))); break;
    case "titre": t.sort((a,b) => a.titre.localeCompare(b.titre,"fr")); break;
    case "duree-asc": t.sort((a,b) => (duree(a) ?? 1e9) - (duree(b) ?? 1e9)); break;
    case "pages-desc": t.sort((a,b) => (b.pages ?? -1) - (a.pages ?? -1)); break;
    default: t.sort((a,b) => date(b).localeCompare(date(a)) || a.titre.localeCompare(b.titre,"fr"));
  }
  return t;
}

/* Onglet En cours : lectures commencées, réservations du fichier
   pipeline.json passé par le plugin ou le générateur, puis livres
   à venir des notes hors pipeline. Validation tolérante partout. */
function normaliserCleLivre(texte){
  return String(texte == null ? "" : texte).normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/œ/gi, "oe").replace(/æ/gi, "ae")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function nomFamille(nom){
  const mots = normaliserCleLivre(nom).split(" ").filter(Boolean);
  return mots.length ? mots[mots.length - 1] : "";
}
function pipelineValide(brut){
  if(!brut || typeof brut !== "object" || !Array.isArray(brut.reservations))
    return null;
  const texte = v => (typeof v === "string" && v.trim()) ? v.trim() : null;
  const reservations = [];
  for(const r of brut.reservations){
    if(!r || typeof r !== "object" || !texte(r.title)) continue;
    const position = Number.isInteger(r.position) && r.position > 0
      ? r.position : null;
    reservations.push({title:texte(r.title), author:texte(r.author),
      platform:texte(r.platform), position,
      max_date:texte(r.max_date), best_guess:texte(r.best_guess),
      reading_window:texte(r.reading_window), note:texte(r.note)});
  }
  const cleTri = r => {
    const iso = [r.best_guess, r.max_date].find(v =>
      v && /^\d{4}-\d{2}-\d{2}/.test(v));
    return iso ? iso.slice(0, 10) : "9999-12-31";
  };
  reservations.sort((a, b) => cleTri(a).localeCompare(cleTri(b)));
  return {updated:texte(brut.updated), reservations};
}
function formatLivre(l){
  const brut = normaliserCleLivre(l.source);
  if(!brut) return "";
  if(brut.includes("audio")) return "Audio";
  if(brut.includes("papier")) return "Papier";
  if(brut.includes("numerique") || brut.includes("ebook") ||
     brut.includes("epub")) return "Numérique";
  return l.source.charAt(0).toUpperCase() + l.source.slice(1);
}
function carteNoteEncours(l, index, hautTexte, basTexte){
  const couverture = l.couverture
    ? `<span class="couverture"><img src="data:image/jpeg;base64,${l.couverture}" alt="" loading="lazy"></span>`
    : `<span class="couverture"><span class="couverture-vide" aria-hidden="true"></span></span>`;
  return `<li style="--i:${Math.min(index, 18)}">` +
    `<button class="livre livre-encours" data-fichier="${echapper(l.fichier)}" aria-label="Ouvrir ${echapper(l.titre)}">` +
    couverture +
    `<span class="livre-corps"><span class="titre">${echapper(l.titre)}</span>` +
    `<span class="auteur">${echapper(l.auteurs.join(", "))}</span>` +
    (hautTexte ? `<span class="format-liste">${echapper(hautTexte)}</span>` : "") +
    `<span class="collection-liste">${echapper(basTexte)}</span></span>` +
    `</button></li>`;
}
function carteAjoutEncours(){
  return `<li style="--i:0"><button class="livre livre-encours ajout-carte" ` +
    `id="ajout-ouvrir" type="button" aria-label="Ajouter un livre">` +
    `<span class="ajout-plus" aria-hidden="true"><svg viewBox="0 0 24 24" ` +
    `fill="none" stroke="currentColor" stroke-width="2.2" ` +
    `stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>` +
    `<span class="livre-corps"><span class="titre">Ajouter un livre</span>` +
    `<span class="auteur">Par ISBN ou par titre</span>` +
    `<span class="collection-liste"></span></span></button></li>`;
}
function rendreEnCours(){
  const zone = document.getElementById("vue-encours");
  if(!zone) return;
  const enCours = LIVRES.filter(l => l.statut === "en_cours")
    .sort((a, b) => String(b.debut || "").localeCompare(String(a.debut || "")));
  document.getElementById("encours-compte").textContent =
    enCours.length ? enCours.length + (enCours.length > 1 ? " livres" : " livre") : "";
  document.getElementById("encours-liste").innerHTML = enCours.length
    ? enCours.map((l, i) => carteNoteEncours(l, i, formatLivre(l),
        l.debut ? "Commencé le " + dateFr(l.debut) : "")).join("")
    : `<li class="vide">Aucune lecture en cours dans tes notes.</li>`;

  const pipeline = pipelineValide(PIPELINE);
  const maj = document.getElementById("pipeline-maj");
  const compte = document.getElementById("pipeline-compte");
  const zonePipeline = document.getElementById("pipeline-zone");
  /* Note correspondante par titre ou titre original, auteur en
     renfort : donne la couverture et le clic vers la fiche. */
  const parCle = new Map();
  for(const l of LIVRES){
    for(const t of [l.titre, l.titreOriginal].filter(Boolean)){
      const cle = normaliserCleLivre(t);
      if(!parCle.has(cle)) parCle.set(cle, l);
      parCle.set(cle + "|" + nomFamille(l.auteurs[0] || ""), l);
    }
  }
  const noteDe = r => parCle.get(
      normaliserCleLivre(r.title) + "|" + nomFamille(r.author)) ||
    parCle.get(normaliserCleLivre(r.title)) || null;
  if(!pipeline){
    maj.textContent = "";
    compte.textContent = "";
    zonePipeline.innerHTML =
      `<p class="pipeline-absent">Aucune réservation suivie pour le moment.</p>`;
  } else {
    maj.textContent = pipeline.updated
      ? "Vérifiées le " + dateFr(pipeline.updated) : "";
    compte.textContent = pipeline.reservations.length
      ? pipeline.reservations.length +
        (pipeline.reservations.length > 1 ? " réservations" : " réservation") : "";
    const dateOuTexte = v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? dateFr(v) : v;
    zonePipeline.innerHTML = pipeline.reservations.length
      ? `<ul class="pipeline-liste">` + pipeline.reservations.map(r => {
          const note = noteDe(r);
          const couverture = note && note.couverture
            ? `<span class="pipeline-couverture"><img src="data:image/jpeg;base64,${note.couverture}" alt="" loading="lazy"></span>`
            : `<span class="pipeline-couverture"><span class="couverture-vide" aria-hidden="true"></span></span>`;
          const ligne = [r.position ? "Position " + r.position : "",
            r.platform || ""].filter(Boolean).join(" · ");
          const arrivee = r.best_guess
            ? "Arrivée estimée : " + dateOuTexte(r.best_guess)
            : r.max_date ? "Au plus tard le " + dateOuTexte(r.max_date) : "";
          const corps = couverture +
            `<span class="pipeline-corps"><span class="titre">${echapper(r.title)}</span>` +
            (r.author ? `<span class="auteur">${echapper(r.author)}</span>` : "") +
            (ligne ? `<span class="pipeline-ligne">${echapper(ligne)}</span>` : "") +
            (arrivee ? `<span class="pipeline-arrivee">${echapper(arrivee)}</span>` : "") +
            (r.reading_window
              ? `<span class="pipeline-discret">Lecture : ${echapper(r.reading_window)}</span>` : "") +
            (r.note ? `<span class="pipeline-discret">${echapper(r.note)}</span>` : "") +
            `</span>`;
          return note
            ? `<li><button class="pipeline-carte" data-fichier="${echapper(note.fichier)}" aria-label="Ouvrir ${echapper(r.title)}">${corps}</button></li>`
            : `<li><div class="pipeline-carte">${corps}</div></li>`;
        }).join("") + `</ul>`
      : `<p class="pipeline-absent">Aucune réservation en attente.</p>`;
  }

  const clesPipeline = new Set();
  if(pipeline) for(const r of pipeline.reservations){
    clesPipeline.add(normaliserCleLivre(r.title) + "|" + nomFamille(r.author));
    clesPipeline.add(normaliserCleLivre(r.title));
  }
  const aVenir = LIVRES.filter(l => l.statut === "a_venir" &&
    ![l.titre, l.titreOriginal].filter(Boolean).some(t =>
      clesPipeline.has(normaliserCleLivre(t) + "|" +
        nomFamille(l.auteurs[0] || "")) ||
      clesPipeline.has(normaliserCleLivre(t))))
    .sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
  document.getElementById("avenir-compte").textContent =
    aVenir.length ? aVenir.length + (aVenir.length > 1 ? " livres" : " livre") : "";
  document.getElementById("avenir-liste").innerHTML = carteAjoutEncours() +
    (aVenir.length
      ? aVenir.map((l, i) => carteNoteEncours(l, i + 1, "",
          l.collection ? l.collection.nom + " · tome " + l.collection.numero : "")).join("")
      : `<li class="vide">Rien d'autre en attente dans tes notes.</li>`);
}

function rendreLivres(liste){
  const tries = trier(liste);
  document.getElementById("livres-compte").textContent =
    tries.length + (tries.length > 1 ? " livres" : " livre") +
    " selon les filtres actifs";
  if(!tries.length){
    document.getElementById("livres").innerHTML =
      `<li class="vide">Aucun livre ne correspond aux filtres.</li>`;
    return;
  }
  document.getElementById("livres").innerHTML = tries.map((l, index) => {
    const badge = l.note != null
      ? `<span class="badge${l.note === 10 ? " dix" : ""}" aria-label="Note ${l.note} sur 10">${l.note}</span>`
      : `<span class="badge statut">${l.statut === "en_cours" ? "en cours" : "à venir"}</span>`;
    const couverture = l.couverture
      ? `<span class="couverture"><img src="data:image/jpeg;base64,${l.couverture}" alt="" loading="lazy"></span>`
      : `<span class="couverture"><span class="couverture-vide" aria-hidden="true"></span></span>`;
    const collection = l.collection
      ? echapper(l.collection.nom) + " · tome " + l.collection.numero : "";
    return `<li style="--i:${Math.min(index, 18)}">` +
      `<button class="livre" data-fichier="${echapper(l.fichier)}" aria-label="Ouvrir ${echapper(l.titre)}">` +
      couverture +
      `<span class="livre-corps"><span class="titre">${echapper(l.titre)}</span>` +
      `<span class="auteur">${echapper(l.auteurs.join(", "))}</span>` +
      `<span class="collection-liste">${collection}</span></span>` +
      badge + `</button></li>`;
  }).join("");
}

function markdownSimple(texte){
  const desechapper = s => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const enLigne = s => echapper(s)
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (tout, cibleBrute, alias) => {
      const cible = desechapper(cibleBrute).trim();
      const affiche = alias || cibleBrute;
      const livre = PAR_BASE.get(cible);
      if(livre){
        return `<button class="lien lien-livre-texte" data-ouvrir="${echapper(livre.fichier)}">${affiche}</button>`;
      }
      if(THEMES_CONNUS.has(cible)){
        return `<button class="lien lien-theme-texte" data-theme="${echapper(cible)}">${affiche}</button>`;
      }
      return `<span class="lien">${affiche}</span>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  const blocs = [];
  let section = "";
  const paragraphes = String(texte).replace(/([^\n])\n(#{1,4}\s)/g, "$1\n\n$2").split(/\n\s*\n/);
  const estQuote = par => par.split("\n").some(x => /^\s*>/.test(x));
  /* Good quotes hors ajout rapide : 1 paragraphe = citation,
     2 = commentaire puis citation. Au-dela, les marqueurs >
     explicites gagnent, un paragraphe plain avant une citation
     explicite est un commentaire, sinon citation. */
  const sectionGood = (String(texte).match(
    /^## Good quotes\s*\n([\s\S]*?)(?=^## |$)/m) || [])[1] || "";
  const nbGood = sectionGood.split(/\n\s*\n/)
    .filter(par => par.trim()).length;
  let indexGood = 0, dansGood = false;
  for(const paragraphe of paragraphes){
    const lignes = paragraphe.split("\n").map(x => x.trim()).filter(Boolean);
    if(!lignes.length) continue;
    const titre = lignes[0].match(/^(#{1,4})\s+(.*)$/);
    if(titre){
      section = titre[2].trim();
      dansGood = section === "Good quotes";
      const niveau = Math.min(titre[1].length + 2, 4);
      blocs.push(`<h${niveau}>${enLigne(titre[2])}</h${niveau}>`);
      lignes.shift();
      if(!lignes.length) continue;
    }
    if(lignes.every(x => /^[-*]\s+/.test(x))){
      blocs.push("<ul>" + lignes.map(x =>
        "<li>" + enLigne(x.replace(/^[-*]\s+/, "")) + "</li>").join("") + "</ul>");
      continue;
    }
    const citationExplicite = lignes.filter(x => /^>/.test(x));
    const plain = lignes.filter(x => !/^>/.test(x));
    let role = null;
    if(dansGood){
      indexGood++;
      if(citationExplicite.length) role = "mixte";
      else if(nbGood <= 1) role = "citation";
      else if(nbGood === 2) role = indexGood === 1 ? "commentaire" : "citation";
      else role = "citation";
    }
    if(role === "commentaire"){
      blocs.push(`<p class="note-commentaire">${enLigne(plain.join(" "))}</p>`);
    } else if(role === "citation" || (!dansGood && citationExplicite.length && !plain.length)){
      const contenu = (citationExplicite.length ? citationExplicite : lignes)
        .map(x => x.replace(/^>\s?/, ""));
      blocs.push(`<blockquote class="note-citation">` +
        contenu.map(x => `<p>${enLigne(x)}</p>`).join("") + `</blockquote>`);
    } else if(role === "mixte" || citationExplicite.length){
      let tampon = [], type = null;
      const vider = () => {
        if(!tampon.length) return;
        if(type === "citation")
          blocs.push(`<blockquote class="note-citation">` +
            tampon.map(x => `<p>${enLigne(x)}</p>`).join("") + `</blockquote>`);
        else
          blocs.push(`<p class="note-commentaire">${enLigne(tampon.join(" "))}</p>`);
        tampon = [];
      };
      for(const ligne of lignes){
        const t = /^>/.test(ligne) ? "citation" : "commentaire";
        if(type && t !== type) vider();
        type = t;
        tampon.push(ligne.replace(/^>\s?/, ""));
      }
      vider();
    } else {
      blocs.push("<p>" + enLigne(lignes.join(" ")) + "</p>");
    }
  }
  return blocs.join("");
}

function sectionThemes(l){
  const chips = [
    ...l.themes.map(t => [t, false]),
    ...l.themesProposes.map(t => [t, true]),
  ];
  if(!chips.length) return "";
  return `<div class="section-liens"><h3>Thèmes</h3><div class="chips-themes">` +
    chips.map(([t, propose]) =>
      `<button class="chip-theme${propose ? " propose" : ""}` +
      `${constellationTheme === t ? " actif" : ""}" data-theme="${echapper(t)}">` +
      `${echapper(t)}${propose ? ` <span class="mention">proposé</span>` : ""}</button>`
    ).join("") + `</div></div>`;
}

function sectionLivresLies(l){
  const sortants = new Set(l.liens);
  const entrants = new Set(l.liensEntrants);
  const tous = [...new Set([...l.liens, ...l.liensEntrants])]
    .map(f => PAR_FICHIER.get(f)).filter(Boolean)
    .sort((a,b) => a.titre.localeCompare(b.titre, "fr"));
  if(!tous.length) return "";
  const lignes = tous.map(autre => {
    const precision = sortants.has(autre.fichier) && entrants.has(autre.fichier)
      ? "lien réciproque"
      : sortants.has(autre.fichier) ? "mentionné ici" : "mentionne ce livre";
    return `<li><button class="lien-livre" data-ouvrir="${echapper(autre.fichier)}">` +
      `<span class="titre">${echapper(autre.titre)}</span>` +
      `<span class="precision">${precision}</span></button></li>`;
  }).join("");
  return `<div class="section-liens"><h3>Livres liés</h3>` +
    `<ul class="liens-liste">${lignes}</ul>` +
    `<button class="bouton-filtre" data-filtrer-lies="${echapper(l.fichier)}">` +
    `Filtrer sur les livres liés</button></div>`;
}

function sectionSerie(l){
  if(!l.collection || !l.memeSerie.length) return "";
  const membres = [l, ...l.memeSerie.map(f => PAR_FICHIER.get(f)).filter(Boolean)]
    .sort((a,b) => a.collection.numero - b.collection.numero);
  const lignes = membres.map(m => {
    const courant = m.fichier === l.fichier;
    const contenu = `<span class="titre">${echapper(m.titre)}</span>` +
      `<span class="precision">tome ${m.collection.numero}${courant ? " · ce livre" : ""}</span>`;
    return courant
      ? `<li><div class="lien-livre courant">${contenu}</div></li>`
      : `<li><button class="lien-livre" data-ouvrir="${echapper(m.fichier)}">${contenu}</button></li>`;
  }).join("");
  return `<div class="section-liens"><h3>Même série · ${echapper(l.collection.nom)}</h3>` +
    `<ul class="liens-liste">${lignes}</ul>` +
    `<button class="bouton-filtre" data-filtrer-serie="${echapper(l.collection.nom)}">` +
    `Filtrer la série</button></div>`;
}

function basculerMetadonnees(panneau, bascule){
  const ouvrir = panneau.dataset.ouvertCible !== "true";
  panneau.dataset.ouvertCible = ouvrir ? "true" : "false";
  bascule.setAttribute("aria-expanded", ouvrir ? "true" : "false");
  bascule.setAttribute("aria-label",
    ouvrir ? "Masquer la fiche du livre" : "Afficher la fiche du livre");
  if(panneau._animationMetadonnees)
    panneau._animationMetadonnees.cancel();
  if(MOUVEMENT_REDUIT.matches || !panneau.animate){
    panneau.classList.toggle("ouvert", ouvrir);
    panneau.style.height = ouvrir ? "auto" : "0px";
    panneau.style.opacity = ouvrir ? "1" : "0";
    return;
  }
  const hauteurActuelle = panneau.getBoundingClientRect().height;
  panneau.classList.toggle("ouvert", ouvrir);
  panneau.style.height = hauteurActuelle + "px";
  panneau.style.opacity = ouvrir ? "0" : "1";
  const hauteurCible = ouvrir ? panneau.scrollHeight : 0;
  const animation = panneau.animate([
    {height:hauteurActuelle + "px", opacity:ouvrir ? 0 : 1},
    {height:hauteurCible + "px", opacity:ouvrir ? 1 : 0},
  ], {
    duration:ouvrir ? 580 : 500,
    easing:ouvrir ? "cubic-bezier(.22,1,.36,1)"
                  : "cubic-bezier(.45,0,.2,1)",
    fill:"forwards",
  });
  panneau._animationMetadonnees = animation;
  animation.onfinish = () => {
    if(panneau._animationMetadonnees !== animation) return;
    panneau.style.height = ouvrir ? "auto" : "0px";
    panneau.style.opacity = ouvrir ? "1" : "0";
    animation.cancel();
    panneau._animationMetadonnees = null;
  };
}

function ouvrirDetail(l, retour = false){
  const detail = document.getElementById("detail");
  const feuille = document.getElementById("feuille");
  const dejaOuvert = detail.classList.contains("ouvert");
  if(!dejaOuvert){
    declencheurDetail = document.activeElement;
    pileDetail = [];
  } else if(!retour && detailCourant && detailCourant !== l.fichier){
    pileDetail.push(detailCourant);
  }
  detailCourant = l.fichier;
  const d = duree(l);
  const champs = [
    ["Note", l.note != null ? l.note + " / 10" : null],
    ["Tier", l.tier ? l.tier + " · " + LIBELLE_TIER[l.tier] : null],
    ["Recommandation", LIBELLE_RECO[recoDe(l)] || null],
    ["À relire", l.relire === "oui" ? "Oui" : null],
    ["Catégorie", l.categories.join(", ") || null],
    ["Source", l.source],
    ["Langue", l.langue],
    ["Pages", l.pages != null ? nombre(l.pages) : null],
    ["Commencé", l.debut ? dateFr(l.debut) : null],
    ["Terminé", l.fin ? dateFr(l.fin) : null],
    ["Durée", d != null ? d + (d > 1 ? " jours" : " jour") : null],
    ["Éditeur", l.editeur],
    ["Première parution", formatPremiere(l.premiereParution)],
    ["Titre original", l.titreOriginal],
    ["ISBN", l.isbn],
  ].filter(c => c[1]);
  const recommande = l.recommandePar
    ? `<div class="fait"><dt>Recommandé par</dt><dd>` +
      `<button class="valeur-lien" data-recommande="${echapper(l.recommandePar)}">` +
      `${echapper(l.recommandePar)}</button></dd></div>`
    : "";
  const couvertureDetail = l.couverture
    ? `<div class="detail-couverture"><img src="data:image/jpeg;base64,${l.couverture}" alt="Couverture de ${echapper(l.titre)}"></div>`
    : `<div class="detail-couverture"><span class="couverture-vide" aria-hidden="true"></span></div>`;
  /* Une seule pastille sous l'auteur, priorite deterministe.
     Note, tier, recommandation et a relire vivent deja dans les
     controles, collection sous le sous-titre : jamais repetes.
     Reste l'information vecue d'abord : duree de lecture, puis
     pages, puis epoque de premiere parution. */
  const pastilleUnique = d != null
    ? d + (d > 1 ? " jours de lecture" : " jour de lecture")
    : l.pages != null ? nombre(l.pages) + " pages"
    : decennieDe(l) || "";
  const pastilleDetail = pastilleUnique
    ? `<span class="pastille detail-pastille-unique">${echapper(pastilleUnique)}</span>` : "";
  feuille.innerHTML =
    `<div class="poignee" id="poignee-detail" aria-hidden="true"></div>` +
    `<div class="entete-detail">` +
      `<button class="bouton-rond" id="retour-detail" ${pileDetail.length ? "" : "hidden"} aria-label="Revenir au livre précédent">${ICONES.chevronGauche}Retour</button>` +
      `<span class="compte">${l.statut === "termine" ? "Terminé" : l.statut === "en_cours" ? "En cours" : "À venir"}</span>` +
      `<button class="bouton-rond bouton-fermer" id="fermer" aria-label="Fermer le détail">${ICONES.fermer}</button>` +
    `</div>` +
    `<div class="detail-tete">` + couvertureDetail +
    `<div class="detail-infos">` +
    `<h2 class="titre-livre">${echapper(l.titre)}</h2>` +
    `<p class="sous-titre">${echapper(l.sousTitre || "")}</p>` +
    `<p class="auteur-livre">${echapper(l.auteurs.join(", "))}</p>` +
    pastilleDetail +
    `</div></div>` +
    `<div class="metadonnees" id="metadonnees-detail"><div><dl class="faits">` + champs.map(c =>
      `<div class="fait"><dt>${c[0]}</dt><dd>${echapper(c[1])}</dd></div>`).join("") +
    recommande + `</dl></div></div>` +
    `<button class="separateur-metadonnees" id="bascule-metadonnees" type="button" aria-expanded="false" aria-controls="metadonnees-detail" aria-label="Afficher la fiche du livre" title="Fiche du livre">` +
      `<span class="chevron" aria-hidden="true">${ICONES.chevronBas}</span></button>` +
    sectionThemes(l) + sectionLivresLies(l) + sectionSerie(l) +
    `<div class="note-texte">${markdownSimple(l.texte)}</div>`;
  /* Pastille conditionnelle : elle ne paraît que si titre,
     collection et auteur laissent la place sous l'auteur sans
     dépasser le bas de la couverture. Sinon aucune pastille et
     la suite remonte, aucun espace vide sous la couverture. */
  detail.classList.add("ouvert");
  const pastilleEl = feuille.querySelector(".detail-pastille-unique");
  if(pastilleEl){
    const couvertureEl = feuille.querySelector(".detail-couverture");
    const infosEl = feuille.querySelector(".detail-infos");
    const basTexte = pastilleEl.getBoundingClientRect().top -
      infosEl.getBoundingClientRect().top;
    const hauteurCover = couvertureEl ? couvertureEl.offsetHeight : 0;
    if(basTexte + pastilleEl.offsetHeight > hauteurCover)
      pastilleEl.remove();
  }
  detail.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  feuille.style.transform = "";
  feuille.scrollTop = 0;
  requestAnimationFrame(() => detail.classList.add("visible"));
  document.getElementById("fermer").addEventListener("click", fermerDetail);
  const basculeMeta = document.getElementById("bascule-metadonnees");
  if(basculeMeta) basculeMeta.addEventListener("click", () => {
    basculerMetadonnees(
      document.getElementById("metadonnees-detail"), basculeMeta);
  });
  const retourBouton = document.getElementById("retour-detail");
  if(retourBouton) retourBouton.addEventListener("click", () => {
    const precedent = PAR_FICHIER.get(pileDetail.pop());
    if(precedent) ouvrirDetail(precedent, true);
  });
  installerGlissementDetail();
  const cibleFocus = pileDetail.length ? retourBouton : document.getElementById("fermer");
  if(cibleFocus) cibleFocus.focus({preventScroll:true});
}

function installerGlissementDetail(){
  const poignee = document.getElementById("poignee-detail");
  const feuille = document.getElementById("feuille");
  if(!poignee || window.innerWidth >= 760) return;
  let departY = null;
  poignee.addEventListener("pointerdown", e => {
    departY = e.clientY;
    poignee.setPointerCapture(e.pointerId);
    feuille.style.transition = "none";
  });
  poignee.addEventListener("pointermove", e => {
    if(departY == null) return;
    const dy = Math.max(0, e.clientY - departY);
    feuille.style.transform = `translateY(${dy}px)`;
  });
  const terminer = e => {
    if(departY == null) return;
    const dy = Math.max(0, e.clientY - departY);
    departY = null;
    feuille.style.transition = "";
    feuille.style.transform = "";
    if(dy > 92) fermerDetail();
  };
  poignee.addEventListener("pointerup", terminer);
  poignee.addEventListener("pointercancel", terminer);
}

function fermerDetail(){
  const detail = document.getElementById("detail");
  if(!detail.classList.contains("ouvert")) return;
  detail.classList.remove("visible");
  detail.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  pileDetail = [];
  detailCourant = "";
  window.setTimeout(() => detail.classList.remove("ouvert"),
                    MOUVEMENT_REDUIT.matches ? 30 : 390);
  if(declencheurDetail && document.contains(declencheurDetail))
    declencheurDetail.focus({preventScroll:true});
}

function cleAncre(element){
  if(!element || !element.dataset) return null;
  const d = element.dataset;
  const esc = v => window.CSS && CSS.escape ? CSS.escape(v) : v;
  if(d.action) return `[data-action="${esc(d.action)}"][data-valeur="${esc(d.valeur || "")}"]`;
  if(d.themeNoeud) return `.constellation .noeud[data-theme-noeud="${esc(d.themeNoeud)}"]`;
  if(d.triCarte) return `[data-tri-carte="${esc(d.triCarte)}"][data-tri-mode="${esc(d.triMode)}"]`;
  if(d.triReinit) return `[data-tri-reinit="${esc(d.triReinit)}"]`;
  if(d.retirer) return `[data-retirer="${esc(d.retirer)}"][data-valeur="${esc(d.valeur || "")}"]`;
  if(element.id) return "#" + esc(element.id);
  return null;
}
function rendre(ancre = null){
  const scrollAvant = window.scrollY;
  const rectAvant = ancre ? ancre.getBoundingClientRect() : null;
  const cle = cleAncre(ancre);
  const liste = filtres();
  majCompteurVisibles();
  rendreTotaux(liste);
  rendrePuces();
  rendreAgregats(liste);
  rendreCollections(filtres(true));
  rendreLivres(liste);
  rendreTiers(liste);
  rendreRevisite();
  rendreEnCours();
  installerConstellation();
  const corriger = () => {
    const cible = cle ? document.querySelector(cle) : null;
    if(cible && rectAvant){
      const delta = cible.getBoundingClientRect().top - rectAvant.top;
      if(Math.abs(delta) > .5)
        window.scrollTo({top:window.scrollY + delta, behavior:"instant"});
      if(document.activeElement === document.body &&
         cible.focus && cible.tagName === "BUTTON")
        cible.focus({preventScroll:true});
    } else if(Math.abs(window.scrollY - scrollAvant) > .5){
      window.scrollTo({top:scrollAvant, behavior:"instant"});
    }
  };
  corriger();
  requestAnimationFrame(corriger);
}

function remplirSelect(id, valeurs){
  const sel = document.getElementById(id);
  for(const v of valeurs){
    const opt = document.createElement("option");
    opt.value = v; opt.textContent = v;
    sel.appendChild(opt);
  }
}
function uniques(fn){
  return [...new Set(LIVRES.flatMap(fn).filter(Boolean))].sort((a,b) => a.localeCompare(b, "fr"));
}

function init(){
  const termines = LIVRES.filter(l => l.statut === "termine");
  const annees = uniques(l => [l.fin ? l.fin.slice(0,4) : null]).reverse();
  document.getElementById("pied").textContent =
    "Généré depuis les notes Obsidian du repo obsidian-readingReviews. " +
    "Aperçu pour les motifs, Livres pour la liste, Constellations pour les thèmes et les livres lies, " +
    "Collections pour les sagas, Regards pour les thèmes, les époques et les tiers.";
  for(const [valeur, libelle] of [["termine","Terminés"],["en_cours","En cours"],
      ["a_venir","À venir"],["tous","Tous"]]){
    const opt = document.querySelector(`#f-statut option[value="${valeur}"]`);
    const n = valeur === "tous" ? LIVRES.length
      : LIVRES.filter(l => l.statut === valeur).length;
    if(opt) opt.textContent = libelle + " (" + n + ")";
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.dataset.statut = valeur;
    bouton.innerHTML = `${libelle}<small>${n}</small>`;
    bouton.addEventListener("click", () => {
      etat.statut = valeur;
      synchroniserStatut();
      rendre(bouton);
    });
    document.getElementById("segment-statut").appendChild(bouton);
  }
  remplirSelect("f-annee", annees);
  remplirSelect("f-categorie", uniques(l => l.categories));
  remplirSelect("f-source", uniques(l => [l.source]));
  remplirSelect("f-langue", uniques(l => [l.langue]));
  remplirSelect("f-decennie",
    [...new Set(LIVRES.map(decennieDe).filter(Boolean))]
      .sort((a,b) => cleDecennie(a) - cleDecennie(b)));

  const bascule = document.getElementById("bascule-filtres");
  const panneau = document.getElementById("panneau-filtres");
  bascule.addEventListener("click", () => {
    const ouvert = panneau.classList.toggle("ouvert");
    bascule.setAttribute("aria-expanded", ouvert ? "true" : "false");
  });

  const lier = (id, cle, conv) => document.getElementById(id)
    .addEventListener("input", e => { etat[cle] = conv ? conv(e.target.value) : e.target.value; rendre(); });
  lier("f-recherche", "recherche");
  lier("f-statut", "statut");
  lier("f-annee", "annee");
  lier("f-categorie", "categorie");
  lier("f-source", "source");
  lier("f-langue", "langue");
  lier("f-note", "noteMin", Number);
  lier("f-duree", "duree");
  lier("f-decennie", "decennie");
  lier("f-tier", "tier");
  lier("f-recommandation", "recommandation");
  lier("f-relire", "relire");
  document.getElementById("exporter-tiers-png")
    .addEventListener("click", exporterTiersPng);
  document.getElementById("exporter-tiers-md")
    .addEventListener("click", exporterTiersMd);
  document.querySelectorAll("[data-tier-aller]").forEach(b =>
    b.addEventListener("click", () => {
      const cible = document.getElementById("strate-" + b.dataset.tierAller);
      if(cible) cible.scrollIntoView({behavior:"smooth", block:"start"});
    }));
  lier("tri", "tri");

  const basculerTheme = t => {
    constellationTheme = constellationTheme === t ? null : t;
    constellationMode = "themes";
  };
  construireRetrospective();
  document.getElementById("lancer-retrospective").addEventListener("click", ouvrirRetrospective);
  document.getElementById("retro-fermer").addEventListener("click", fermerRetrospective);
  installerGestesRetro();
  installerRoueEpoques();
  document.getElementById("citation-autre").addEventListener("click", afficherCitation);
  document.getElementById("citation-livre").addEventListener("click", e => {
    const livre = PAR_FICHIER.get(e.currentTarget.dataset.fichierCitation);
    if(livre) ouvrirDetail(livre);
  });
  document.addEventListener("click", e => {
    if(Date.now() < constellationSupprimerClicJusqua &&
       e.target.closest(".constellation")){
      e.preventDefault();
      return;
    }
    if(Date.now() < retroSupprimerClicJusqua && e.target.closest("#retrospective")){
      e.preventDefault();
      return;
    }
    const modeConstellation = e.target.closest("[data-constellation-mode]");
    if(modeConstellation){
      constellationMode = modeConstellation.dataset.constellationMode;
      rendre(modeConstellation);
      return;
    }
    const livreNoeud = e.target.closest("[data-livre-noeud]");
    if(livreNoeud){
      const fichier = livreNoeud.dataset.livreNoeud;
      constellationLivre = constellationLivre === fichier ? null : fichier;
      rendre(livreNoeud);
      return;
    }
    const themeNoeud = e.target.closest("[data-theme-noeud]");
    if(themeNoeud){
      basculerTheme(themeNoeud.dataset.themeNoeud);
      rendre(themeNoeud);
      return;
    }
    const regard = e.target.closest("[data-regard]");
    if(regard){
      changerVue(regard.dataset.regard);
      rendre();
      return;
    }
    const navigation = e.target.closest("[data-vue],[data-aller]");
    if(navigation){
      changerVue(navigation.dataset.vue || navigation.dataset.aller);
      return;
    }
    const ouvrir = e.target.closest("[data-ouvrir]");
    if(ouvrir){
      const l = PAR_FICHIER.get(ouvrir.dataset.ouvrir);
      if(l) ouvrirDetail(l);
      return;
    }
    const modeEpoques = e.target.closest("[data-epoques-mode]");
    if(modeEpoques){
      epoquesMode = modeEpoques.dataset.epoquesMode;
      appliquerModeEpoques();
      demanderMajRoue();
      return;
    }
    const veine = e.target.closest("[data-veine-auteur]");
    if(veine){
      const auteur = veine.dataset.veineAuteur;
      epoquesAuteurChoisi = epoquesAuteurChoisi === auteur ? null : auteur;
      appliquerVeineChoisie();
      return;
    }
    const themeBtn = e.target.closest("[data-theme]");
    if(themeBtn){
      constellationTheme = themeBtn.dataset.theme;
      constellationMode = "themes";
      fermerDetail();
      changerVue("themes");
      rendre();
      return;
    }
    const filtrerLies = e.target.closest("[data-filtrer-lies]");
    if(filtrerLies){
      etat.liesA = filtrerLies.dataset.filtrerLies;
      fermerDetail();
      changerVue("livres");
      rendre();
      return;
    }
    const filtrerSerie = e.target.closest("[data-filtrer-serie]");
    if(filtrerSerie){
      etat.serie = filtrerSerie.dataset.filtrerSerie;
      fermerDetail();
      changerVue("livres");
      rendre();
      return;
    }
    const recommande = e.target.closest("[data-recommande]");
    if(recommande){
      etat.recommandePar = recommande.dataset.recommande;
      fermerDetail();
      changerVue("livres");
      rendre();
      return;
    }
    const triReinit = e.target.closest("[data-tri-reinit]");
    if(triReinit){
      delete trisCartes[triReinit.dataset.triReinit];
      rendre(triReinit);
      return;
    }
    const triCarte = e.target.closest("[data-tri-carte]");
    if(triCarte){
      const cle = triCarte.dataset.triCarte;
      const mode = triCarte.dataset.triMode;
      const criteres = Array.isArray(trisCartes[cle]) ? [...trisCartes[cle]] : [];
      const position = criteres.indexOf(mode);
      if(position >= 0) criteres.splice(position, 1);
      else criteres.push(mode);
      if(criteres.length) trisCartes[cle] = criteres;
      else delete trisCartes[cle];
      rendre(triCarte);
      return;
    }
    const barre = e.target.closest("[data-action]");
    if(barre){
      const {action, valeur} = barre.dataset;
      if(action === "note"){
        const n = Number(valeur);
        etat.noteExacte = etat.noteExacte === n ? 0 : n;
      } else if(action === "duree"){
        etat.duree = etat.duree === valeur ? "" : valeur;
        document.getElementById("f-duree").value = etat.duree;
      } else if(action === "auteur"){
        etat[action] = etat[action] === valeur ? "" : valeur;
      } else {
        if(valeur.startsWith("Sans ")) return;
        etat[action] = etat[action] === valeur ? "" : valeur;
        document.getElementById("f-" + action).value = etat[action];
      }
      rendre(barre);
      return;
    }
    const retirer = e.target.closest("[data-retirer]");
    if(retirer){
      const cle = retirer.dataset.retirer;
      if(cle === "recherche"){
        etat.recherche = "";
        document.getElementById("f-recherche").value = "";
      } else if(cle === "noteMin"){
        etat.noteMin = 0;
        document.getElementById("f-note").value = "0";
      } else {
        etat[cle] = cle === "noteExacte" ? 0 : cle === "statut" ? "termine" : "";
        const sel = document.getElementById("f-" + cle);
        if(sel) sel.value = etat[cle];
      }
      rendre(retirer);
      return;
    }
    const boutonReinitialiser = e.target.closest("#reinitialiser");
    if(boutonReinitialiser && !boutonReinitialiser.disabled){
      Object.assign(etat, JSON.parse(DEFAUT));
      document.getElementById("f-recherche").value = "";
      document.getElementById("f-statut").value = "termine";
      for(const id of ["f-annee","f-categorie","f-source","f-langue"]) document.getElementById(id).value = "";
      document.getElementById("f-note").value = "0";
      document.getElementById("f-duree").value = "";
      document.getElementById("f-decennie").value = "";
      document.getElementById("f-tier").value = "";
      document.getElementById("f-recommandation").value = "";
      document.getElementById("f-relire").value = "";
      document.getElementById("tri").value = "fin-desc";
      rendre(boutonReinitialiser);
      return;
    }
    if(e.target.id === "auteurs-plus"){ etat.auteursTous = !etat.auteursTous; rendre(e.target); return; }
    const livre = e.target.closest("[data-fichier]");
    if(livre){
      const l = LIVRES.find(x => x.fichier === livre.dataset.fichier);
      if(l){
        if(livre.closest("#retrospective")) fermerRetrospective();
        ouvrirDetail(l);
      }
      return;
    }
    if(e.target.id === "voile-detail") fermerDetail();
  });
  document.addEventListener("keydown", e => {
    const retroOuverte = document.getElementById("retrospective").classList.contains("ouvert");
    if(retroOuverte && e.key === "ArrowRight"){
      e.preventDefault(); avancerRetro(); return;
    }
    if(retroOuverte && e.key === "ArrowLeft"){
      e.preventDefault(); reculerRetro(); return;
    }
    if(e.key === "Escape"){
      if(retroOuverte) fermerRetrospective();
      else fermerDetail();
    }
    const noeud = e.target.closest ? e.target.closest(".constellation .noeud") : null;
    if(noeud && (e.key === "Enter" || e.key === " ")){
      e.preventDefault();
      if(noeud.dataset.livreNoeud){
        const fichier = noeud.dataset.livreNoeud;
        constellationLivre = constellationLivre === fichier ? null : fichier;
      } else if(noeud.dataset.themeNoeud){
        basculerTheme(noeud.dataset.themeNoeud);
      }
      rendre(noeud);
    }
  });
  changerVue(document.getElementById("vue-encours") ? "encours" : "apercu", false);
  afficherCitation();
  rendre();
}
init();
</script>
</body>
</html>
"""



# --- Version partageable -------------------------------------------------
# Même explorateur, expurgé à la génération : aucun texte de note,
# aucun recommended_by, aucune source d'emprunt, dates de lecture
# réduites à l'année (la durée exacte est précalculée pour les stats),
# identifiants de fichiers opaques et noms de l'entourage retirés. Les
# notes sources et la page privée ne sont jamais modifiées.
NOMS_ENTOURAGE = {
    "Sophie Saint-Pierre": "Auteure",
    "Anne-Sophie Couture": "Auteure",
    "Anne-So": "Auteure",
}


def _jours_entre(debut, fin):
    def ordinal(iso):
        try:
            a, m, j = (int(x) for x in str(iso).split("-"))
        except (TypeError, ValueError):
            return None
        # Algorithme civil de Howard Hinnant, jours depuis 1970-01-01.
        a -= 1 if m <= 2 else 0
        ere = (a if a >= 0 else a - 399) // 400
        yoe = a - ere * 400
        doy = (153 * (m - 3 if m > 2 else m + 9) + 2) // 5 + j - 1
        doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
        return ere * 146097 + doe - 719468
    d, f = ordinal(debut), ordinal(fin)
    return None if d is None or f is None else f - d


def expurger(livres):
    """Copie expurgée des livres pour la version partageable."""
    copie = json.loads(json.dumps(livres, ensure_ascii=False))
    ids = {l["fichier"]: "livre-%03d" % (i + 1)
           for i, l in enumerate(copie)}
    for l in copie:
        l["dureeJours"] = _jours_entre(l.get("debut"), l.get("fin"))
        l["fichier"] = ids[l["fichier"]]
        l["texte"] = ""
        l.pop("revisiteOrdre", None)
        l.pop("recommandePar", None)
        l["recommande"] = None
        l["source"] = None
        l["auteurs"] = [NOMS_ENTOURAGE.get(a, a) for a in l["auteurs"]]
        for cle in ("debut", "fin"):
            v = l.get(cle)
            l[cle] = str(v)[:4] if v else None
        l["liens"] = [ids[x] for x in l["liens"] if x in ids]
        l["liensEntrants"] = [ids[x] for x in l["liensEntrants"] if x in ids]
        l["memeSerie"] = [ids[x] for x in l["memeSerie"] if x in ids]
    return copie


def gabarit_partageable():
    """Gabarit ajusté pour la version partageable, par remplacements
    exacts et vérifiés. Le gabarit privé reste inchangé."""
    html = GABARIT
    remplacements = [
        ("<title>Mes lectures · Explorateur</title>",
         "<title>Mes lectures · Version partageable</title>"),
        ("function duree(l){\n  if(!l.debut || !l.fin) return null;",
         "function duree(l){\n"
         "  if(l.dureeJours != null) return l.dureeJours;\n"
         "  if(!l.debut || !l.fin) return null;"),
        ('  const [a,m,j] = iso.split("-").map(Number);\n'
         '  return j + " " + MOIS[m-1] + " " + a;',
         '  const [a,m,j] = iso.split("-").map(Number);\n'
         '  if(!m || !j) return String(a);\n'
         '  return j + " " + MOIS[m-1] + " " + a;'),
        ("          <label>Source\n",
         "          <label hidden>Source\n"),
        ('    sectionThemes(l) + sectionLivresLies(l) + sectionSerie(l) +\n'
         '    `<div class="note-texte">${markdownSimple(l.texte)}</div>`;',
         '    sectionThemes(l) + sectionLivresLies(l) + sectionSerie(l);'),
        ('<section class="vue" id="vue-apercu"',
         '<section class="vue active" id="vue-apercu"'),
        ("Ton année en livres", "Une année en livres"),
        ("Ton année en <em>livres</em>", "Une année en <em>livres</em>"),
        ("Tes genres en ${annee}", "Les genres en ${annee}"),
        ("Tes auteurs en ${annee}", "Les auteurs en ${annee}"),
        ("Ce qui te travaille", "Les thèmes qui reviennent"),
        ("Tes thèmes dominants", "Thèmes dominants"),
        ("Tes collections en chiffres", "Collections en chiffres"),
        ("La suite t’attend déjà.", "La suite attend déjà."),
        ("livres dans ton univers", "livres dans cet univers"),
        ("Généré depuis les notes Obsidian du repo obsidian-readingReviews. ",
         "Version partageable, sans notes personnelles. "),
    ]
    # Onglet En cours exclu de la version partageable : lectures en
    # cours et réservations sont personnelles.
    for motif in (r'  <button type="button" data-vue="encours"[^>]*>.*?</button>\n',
                  r'    <section class="vue[^"]*" id="vue-encours".*?</section>\n\n'):
        html, n = re.subn(motif, "", html, count=1, flags=re.S)
        if n != 1:
            raise SystemExit("Section En cours introuvable pour exclusion")
    html = html.replace("recommandePar", "recommande")
    for ancien, nouveau in remplacements:
        if html.count(ancien) < 1:
            raise SystemExit("Remplacement partageable introuvable : "
                             + ancien[:70])
        html = html.replace(ancien, nouveau)
    return html


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    partageable = "--partageable" in argv
    livres = lire_livres()
    if partageable:
        ids = {l["fichier"]: "livre-%03d" % (i + 1)
               for i, l in enumerate(livres)}
        citations_brutes = [
            {"texte": c["texte"], "fichier": ids[c["fichier"]]}
            for c in extraire_citations(livres) if c["fichier"] in ids]
        livres = expurger(livres)
        gabarit = gabarit_partageable()
        sortie = SORTIE_PARTAGEABLE
    else:
        gabarit = GABARIT
        citations_brutes = extraire_citations(livres)
        sortie = SORTIE
    pipeline = None
    if not partageable:
        try:
            with open(os.path.join(ICI, "pipeline.json"),
                      encoding="utf-8") as f:
                pipeline = json.load(f)
        except (OSError, ValueError):
            pipeline = None
    pipeline_json = json.dumps(pipeline, ensure_ascii=False,
                               sort_keys=True,
                               separators=(",", ":")).replace("</", "<\\/")
    donnees = json.dumps(livres, ensure_ascii=False, sort_keys=True,
                         separators=(",", ":"))
    # Évite qu'un « </script> » dans une note ferme le bloc de données.
    donnees = donnees.replace("</", "<\\/")
    citations = json.dumps(citations_brutes, ensure_ascii=False,
                           sort_keys=True, separators=(",", ":"))
    citations = citations.replace("</", "<\\/")
    html = gabarit.replace("__DONNEES__", donnees).replace(
        "__CITATIONS__", citations).replace("__PIPELINE__", pipeline_json)
    with open(sortie, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)
    termines = sum(1 for l in livres if l["statut"] == "termine")
    en_cours = sum(1 for l in livres if l["statut"] == "en_cours")
    a_venir = sum(1 for l in livres if l["statut"] == "a_venir")
    print(f"{sortie} : {len(livres)} livres "
          f"({termines} terminés, {en_cours} en cours, {a_venir} à venir), "
          f"{os.path.getsize(sortie)} octets")
    return 0


if __name__ == "__main__":
    sys.exit(main())
