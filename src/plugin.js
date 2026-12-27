"use strict";
/*
 * Explorateur de lectures, plugin Obsidian (prototype v0.1).
 *
 * Lit les notes de lecture directement dans le vault, reconstruit les
 * données au même format que le générateur HTML d'origine, et rend
 * l'interface existante dans une iframe srcdoc. Un pont postMessage
 * permet d'ouvrir la note d'un livre et, si l'écriture est activée dans
 * les réglages, d'ajouter une impression ou une citation au pouce,
 * de corriger une section à la fois avec garde anti-écrasement, et
 * d'ouvrir la note native à la section pour les grosses réécritures.
 *
 * Aucune donnée personnelle n'est embarquée : notes, couvertures et
 * couvertures sont lues dans le vault à l'exécution.
 * Ce fichier est généré par build.py, ne pas éditer main.js directement.
 */
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, Modal,
  Menu, requestUrl } =
  require("obsidian");

const GABARIT = __GABARIT_JSON__;
const VIEW_TYPE = "explorateur-lectures-vue";
const DEFAUTS = { ecriture: false, dossierNotes: "",
  hauteurClavier: 0, clavierAppris: false, diagnosticClavier: "",
  cleGoogleBooks: "" };
const CLASSE_ACTIF = "explorateur-actif";
const CLASSE_PANNEAU_OUVERT = "explorateur-panneau-ouvert";
const SECTIONS_EDITABLES = ["Contexte", "Impressions", "Good quotes", "Final note"];

/* Obsidian 1.16 : reglages et barres laterales peuvent vivre
   dans un document separe, toujours passer par el.doc et
   el.win de l'element concerne, jamais les globaux. */
function docDe(element) {
  return (element && element.doc) ||
    (element && element.ownerDocument) || document;
}
function winDe(element) {
  const doc = docDe(element);
  return (element && element.win) || doc.defaultView || window;
}

/* ---------- Normalisation, miroir du générateur Python ---------- */

function chaine(valeur) {
  if (valeur === null || valeur === undefined) return null;
  if (valeur instanceof Date) {
    if (isNaN(valeur.getTime())) return null;
    return valeur.toISOString().slice(0, 10);
  }
  const v = String(valeur).trim();
  return v === "" ? null : v;
}

function liste(valeur) {
  if (valeur === null || valeur === undefined) return [];
  const brut = Array.isArray(valeur) ? valeur : [valeur];
  return brut.map(chaine).filter(Boolean);
}

function premier(valeur) {
  const vals = liste(valeur);
  return vals.length ? vals[0] : null;
}

function entier(valeur) {
  if (valeur === null || valeur === undefined) return null;
  const n = parseInt(String(valeur).trim(), 10);
  return isNaN(n) ? null : n;
}

function nomRecommandation(valeur) {
  const v = chaine(valeur);
  if (!v) return null;
  const m = v.match(/^\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/);
  return m ? m[1].trim() : v;
}

function slugCouverture(nomFichier) {
  const base = nomFichier.replace(/\.md$/, "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x00-\x7F]/g, "").toLowerCase();
  return base.replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function serieDe(sousTitre, fichier) {
  const sources = [sousTitre, fichier.replace(/\.md$/, "").split(" - ").slice(1).join(" - ")];
  for (const source of sources) {
    if (!source) continue;
    const m = String(source).trim().match(/^(.+?)\s+(\d+)$/);
    if (m && m[1].trim().length >= 3) {
      return { nom: m[1].trim(), numero: parseInt(m[2], 10) };
    }
  }
  return null;
}

function extraireCorps(texte) {
  const t = String(texte || "");
  if (!t.startsWith("---")) return t;
  const fin = t.indexOf("\n---", 3);
  if (fin < 0) return t;
  return t.slice(fin + 4).replace(/^\n+/, "");
}

const LIEN_RE = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;

function comparer(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/*
 * notes : [{ nom, frontmatter, corps }]
 * couvertures : Map nom de fichier -> base64 ou null
 * Les collections vivent dans les notes, champs collection et tome
 * du frontmatter, avec déduction par sous-titre numéroté en secours.
 */
function construireLivres(notes, couvertures) {
  const bruts = [];
  for (const note of notes) {
    if (note.nom === "Auteur - Titre.md") continue;
    const fm = note.frontmatter || {};
    const titre = chaine(fm.title) || note.nom.replace(/\.md$/, "");
    const auteurs = liste(fm.author);
    if (titre === "Titre" && auteurs.length === 1 && auteurs[0] === "Auteur") {
      continue;
    }
    bruts.push({ nom: note.nom, fm, corps: note.corps || "", titre, auteurs });
  }
  const fichiers = new Set(bruts.map((b) => b.nom));
  const livres = bruts.map((b) => {
    const debut = chaine(b.fm.started);
    const fin = chaine(b.fm.finished);
    const statut = fin ? "termine" : debut ? "en_cours" : "a_venir";
    const liens = new Set();
    const themes = new Set();
    LIEN_RE.lastIndex = 0;
    let m;
    while ((m = LIEN_RE.exec(b.corps)) !== null) {
      const cible = m[1].trim();
      if (fichiers.has(cible + ".md")) {
        if (cible + ".md" !== b.nom) liens.add(cible + ".md");
      } else if (!cible.includes(",")) {
        /* Thème lié n'importe où dans la note, intention confirmée. */
        themes.add(cible);
      }
    }
    const collection = chaine(b.fm.collection);
    const tome = entier(b.fm.tome);
    const serie = collection && tome !== null
      ? { nom: collection, numero: tome }
      : serieDe(chaine(b.fm.subtitle), b.nom);
    return {
      fichier: b.nom,
      titre: b.titre,
      sousTitre: chaine(b.fm.subtitle),
      titreOriginal: chaine(b.fm.original_title),
      auteurs: b.auteurs,
      categories: liste(b.fm.category),
      editeur: chaine(b.fm.publisher),
      premiereParution: chaine(b.fm.first_published),
      pages: entier(b.fm.total),
      isbn: chaine(b.fm.isbn),
      couverture: couvertures.get(b.nom) || null,
      debut,
      fin,
      source: premier(b.fm.source),
      langue: premier(b.fm.language),
      note: entier(b.fm.rating_num),
      tier: chaine(b.fm.tier),
      recommandation: chaine(b.fm.recommandation),
      relire: chaine(b.fm.relire),
      revisiteOrdre: entier(b.fm.revisite_ordre),
      recommandePar: nomRecommandation(b.fm.recommended_by),
      statut,
      texte: b.corps.trim(),
      liens: Array.from(liens).sort(comparer),
      liensEntrants: [],
      themes: Array.from(themes).sort(comparer),
      themesProposes: [],
      serie: serie ? { nom: serie.nom, numero: serie.numero } : null,
      collection: serie ? { nom: serie.nom, numero: serie.numero } : null,
      memeSerie: [],
    };
  });
  const parFichier = new Map(livres.map((l) => [l.fichier, l]));
  for (const l of livres) {
    for (const cible of l.liens) {
      parFichier.get(cible).liensEntrants.push(l.fichier);
    }
  }
  const groupes = new Map();
  for (const l of livres) {
    if (!l.serie) continue;
    const cle = l.auteurs.join("\u0000") + "\u0000" + l.serie.nom.toLowerCase();
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(l);
  }
  for (const membres of groupes.values()) {
    if (membres.length < 2) {
      for (const l of membres) { l.serie = null; l.collection = null; }
      continue;
    }
    const ordonnes = membres.slice().sort((x, y) =>
      (x.serie.numero - y.serie.numero) ||
      comparer(x.titre.toLowerCase(), y.titre.toLowerCase()));
    for (const l of membres) {
      l.memeSerie = ordonnes.filter((x) => x.fichier !== l.fichier)
        .map((x) => x.fichier);
    }
  }
  for (const l of livres) l.liensEntrants.sort(comparer);
  livres.sort((x, y) =>
    comparer(x.fin || x.debut || "9999", y.fin || y.debut || "9999") ||
    comparer(x.titre.toLowerCase(), y.titre.toLowerCase()));
  return livres;
}

/* ---------- Citations, miroir du générateur Python ---------- */

const CITATION_MIN = 30;
const CITATION_MAX = 240;

function nettoyerCitation(texte) {
  let t = String(texte).replace(/\s+/g, " ")
    .replace(/^[\s\-–—]+|[\s\-–—]+$/g, "");
  t = t.replace(/^[«»“”‘’'"\s]+|[«»“”‘’'"\s]+$/g, "");
  return t.replace(/\s+/g, " ").trim();
}

function extraireCitations(livres) {
  const valide = (texte, explicite, minimum) => {
    if (!(minimum <= texte.length && texte.length <= CITATION_MAX)) return false;
    if (texte.split(/\s+/).filter(Boolean).length < 5) return false;
    if (texte.includes("[[")) return false;
    if (texte.includes("‘ -") || texte.startsWith("- But ")) return false;
    if (explicite && !/[.!?…]$/.test(texte) && texte.length < 55) return false;
    return true;
  };
  const citations = [];
  const vues = new Set();
  for (const livre of livres) {
    const m = livre.texte.match(
      /^#{1,4}\s+Good quotes\s*\n([\s\S]*?)(?=^#{1,4}\s+|(?![\s\S]))/im);
    if (!m) continue;
    const section = m[1];
    const vuesLivre = new Set();
    const ajouter = (brut, explicite, minimum) => {
      const texte = nettoyerCitation(brut);
      const cle = texte.toLowerCase();
      if (valide(texte, !!explicite, minimum || CITATION_MIN) &&
          !vuesLivre.has(cle) && !vues.has(cle)) {
        vuesLivre.add(cle);
        vues.add(cle);
        citations.push({ texte, fichier: livre.fichier });
      }
    };
    // Convention dans les notes : citation du livre en bloc Markdown,
    // commentaire sur la citation en texte normal, jamais extrait.
    const groupes = [];
    let courant = [];
    for (const ligne of section.split("\n")) {
      const bloc = ligne.match(/^\s*>\s?(.*)$/);
      if (bloc) {
        courant.push(bloc[1]);
      } else if (courant.length) {
        groupes.push(courant);
        courant = [];
      }
    }
    if (courant.length) groupes.push(courant);
    for (const lignes of groupes) {
      const propre = lignes.join(" ").replace(/\s+/g, " ").trim();
      let span;
      const reGuillemets = /«\s*([\s\S]*?)\s*»/g;
      while ((span = reGuillemets.exec(propre)) !== null) {
        ajouter(span[1], true);
      }
      if (!propre.includes("«")) ajouter(propre);
      if (lignes.length > 1 || propre.length > CITATION_MAX) {
        for (const brute of lignes) {
          const ligne = brute.replace(/\s+/g, " ").trim();
          if (!ligne || ligne.endsWith(":")) continue;
          if ((ligne.startsWith("—") || ligne.startsWith("-")) &&
              ligne.length < 75) continue;
          if (!/[.!?…»]$/.test(ligne)) continue;
          ajouter(ligne, false, 45);
        }
      }
    }
  }
  citations.sort((x, y) =>
    comparer(x.fichier.toLowerCase(), y.fichier.toLowerCase()) ||
    comparer(x.texte.toLowerCase(), y.texte.toLowerCase()));
  return citations;
}

/* ---------- Édition chirurgicale du frontmatter ---------- */

/*
 * Le crayon ne doit jamais abîmer les métadonnées. processFrontMatter
 * réécrit le YAML à sa façon et, si on lui donne une chaîne pour un
 * champ qui était une liste, la liste devient un scalaire. Ici on
 * édite les lignes du frontmatter directement : seuls les champs
 * dont la valeur a réellement changé sont réécrits, les champs tier,
 * recommandation et relire restent des scalaires, et toutes les autres
 * lignes du fichier sont préservées octet pour octet. Si le
 * frontmatter a une forme inattendue, on refuse proprement plutôt
 * que de risquer une réécriture.
 */
function decouperFrontmatter(contenu) {
  const texte = String(contenu);
  const finLigne = texte.includes("\r\n") ? "\r\n" : "\n";
  const lignes = texte.split(finLigne);
  if (!lignes.length || lignes[0].trim() !== "---") return null;
  let fermeture = -1;
  for (let i = 1; i < lignes.length; i++) {
    if (lignes[i].trim() === "---" || lignes[i].trim() === "...") {
      fermeture = i;
      break;
    }
  }
  if (fermeture < 0) return null;
  return { lignes, fermeture, finLigne };
}

function nettoyerScalaire(valeur) {
  let v = String(valeur).trim();
  if (v.length >= 2 &&
      ((v[0] === '"' && v[v.length - 1] === '"') ||
       (v[0] === "'" && v[v.length - 1] === "'"))) {
    if (v[0] === '"') {
      try { v = JSON.parse(v); } catch (e) { v = v.slice(1, -1); }
    } else {
      v = v.slice(1, -1).replace(/''/g, "'");
    }
  }
  return chaine(v);
}

/*
 * Repère les champs de premier niveau du frontmatter : pour chacun,
 * l'index de sa ligne, la fin de son bloc (lignes indentées ou items
 * de liste qui le suivent) et sa valeur lue, liste ou scalaire.
 * Retourne null si une clé éditée apparaît en double.
 */
function champsFrontmatter(decoupe) {
  const champs = new Map();
  const { lignes, fermeture } = decoupe;
  let i = 1;
  while (i < fermeture) {
    const m = lignes[i].match(/^([A-Za-z_][A-Za-z0-9_-]*):[ \t]?(.*)$/);
    if (!m) { i++; continue; }
    const cle = m[1];
    let fin = i + 1;
    while (fin < fermeture &&
        (/^[ \t]/.test(lignes[fin]) || /^-[ \t]/.test(lignes[fin]))) {
      fin++;
    }
    const brut = m[2].trim();
    let valeur;
    if (brut.startsWith("[") && brut.endsWith("]")) {
      valeur = brut.slice(1, -1).split(",")
        .map(nettoyerScalaire).filter(Boolean);
    } else if (brut === "" && fin > i + 1) {
      valeur = [];
      for (let j = i + 1; j < fin; j++) {
        const item = lignes[j].match(/^[ \t]*-[ \t]+(.*)$/);
        if (item) {
          const v = nettoyerScalaire(item[1]);
          if (v) valeur.push(v);
        }
      }
      if (!valeur.length) valeur = null;
    } else {
      valeur = nettoyerScalaire(brut);
    }
    if (champs.has(cle)) return null;
    champs.set(cle, { debut: i, fin, valeur });
    i = fin;
  }
  return champs;
}

function scalaireYaml(valeur) {
  const v = String(valeur);
  if (/^[^\s:#\[\]{},&*!|>'"%@`][^:#]*$/.test(v) &&
      !/^(true|false|null|~|yes|no|on|off)$/i.test(v) &&
      !/^-?\d+(\.\d+)?$/.test(v)) {
    return v;
  }
  return JSON.stringify(v);
}

function lignesChamp(cle, valeur) {
  if (Array.isArray(valeur)) {
    if (!valeur.length) return [cle + ":"];
    return [cle + ":"].concat(
      valeur.map((v) => "  - " + scalaireYaml(v)));
  }
  if (valeur === null || valeur === undefined || valeur === "") {
    return [cle + ":"];
  }
  if (typeof valeur === "number") return [cle + ": " + valeur];
  return [cle + ": " + scalaireYaml(valeur)];
}

/*
 * champs : { rating_num, tier, recommandation, relire, started,
 * finished }, tier dans S A B C D F, recommandation vaut
 * grand-public, fans ou rien, relire vaut oui ou rien.
 * Seuls les champs modifiés par rapport au fichier sont réécrits.
 * Sans aucun changement, le contenu retourné est identique.
 */
function appliquerEditionFrontmatter(contenu, champs) {
  const decoupe = decouperFrontmatter(contenu);
  if (!decoupe) {
    throw new Error("frontmatter illisible, rien n'a été modifié.");
  }
  const existants = champsFrontmatter(decoupe);
  if (!existants) {
    throw new Error("frontmatter ambigu, rien n'a été modifié.");
  }
  /* Envoi partiel seulement : un champ absent du message n'est
     jamais touché, il ne devient pas null. C'est ce qui permet la
     micro-édition d'un seul champ depuis la fiche. */
  const toutes = [
    ["rating_num",
      champs.rating_num === undefined ? null : champs.rating_num,
      (actuel) => entier(actuel)],
    ["tier", champs.tier || null, (actuel) => chaine(actuel)],
    ["recommandation", champs.recommandation || null,
      (actuel) => chaine(actuel)],
    ["relire", champs.relire || null, (actuel) => chaine(actuel)],
    ["started", champs.started || null, (actuel) => chaine(actuel)],
    ["finished", champs.finished || null, (actuel) => chaine(actuel)],
  ];
  const demandes = toutes.filter(([cle]) =>
    Object.prototype.hasOwnProperty.call(champs, cle));
  const { lignes, fermeture, finLigne } = decoupe;
  const remplacements = [];
  for (const [cle, nouvelle, lireActuelle] of demandes) {
    const champ = existants.get(cle);
    const actuelle = champ ? lireActuelle(champ.valeur) : null;
    const inchange = Array.isArray(nouvelle)
      ? actuelle.length === nouvelle.length &&
        actuelle.every((v, i) => v === nouvelle[i])
      : actuelle === nouvelle;
    if (inchange) continue;
    remplacements.push({
      debut: champ ? champ.debut : fermeture,
      fin: champ ? champ.fin : fermeture,
      lignes: lignesChamp(cle, nouvelle),
    });
  }
  if (!remplacements.length) return String(contenu);
  remplacements.sort((a, b) => b.debut - a.debut);
  for (const r of remplacements) {
    lignes.splice(r.debut, r.fin - r.debut, ...r.lignes);
  }
  return lignes.join(finLigne);
}

/* ---------- Édition du corps, en préservant le reste ---------- */

/*
 * Remplace le contenu des sections demandées (## Nom) dans le corps,
 * sans toucher au frontmatter ni aux autres sections. Une section
 * absente est ajoutée à la fin. Retourne le nouveau contenu complet.
 */
function appliquerEditionCorps(contenu, sections) {
  const texte = String(contenu);
  let debutCorps = 0;
  if (texte.startsWith("---")) {
    const fin = texte.indexOf("\n---", 3);
    if (fin >= 0) {
      const apres = texte.indexOf("\n", fin + 1);
      debutCorps = apres >= 0 ? apres + 1 : texte.length;
    }
  }
  const tete = texte.slice(0, debutCorps);
  let corps = texte.slice(debutCorps);
  for (const nom of SECTIONS_EDITABLES) {
    if (!Object.prototype.hasOwnProperty.call(sections, nom)) continue;
    const nouveau = String(sections[nom] || "").replace(/\s+$/, "");
    const re = new RegExp(
      "^(#{1,4}[ \\t]+" + nom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
      "[ \\t]*\\n)([\\s\\S]*?)(?=^#{1,4}[ \\t]+|(?![\\s\\S]))", "m");
    const m = corps.match(re);
    if (m && m[2].trim() === nouveau) {
      continue;
    }
    if (m) {
      const remplacement = m[1] + (nouveau ? "\n" + nouveau + "\n\n" : "\n");
      corps = corps.slice(0, m.index) + remplacement +
        corps.slice(m.index + m[0].length);
    } else {
      if (!corps.endsWith("\n")) corps += "\n";
      corps += "\n## " + nom + "\n\n" + (nouveau ? nouveau + "\n" : "");
    }
  }
  return tete + corps;
}


/* ---------- Ajout au pouce, correction gardée, annulation ---------- */

/*
 * Le geste fréquent, confirmé par l'usage : ajouter une impression
 * ou une citation, jamais réécrire. L'ajout relit le fichier au
 * moment d'écrire, trouve la fin actuelle de la section visée,
 * avant le titre suivant, et n'ajoute que le nouveau paragraphe.
 * Une citation seule reçoit le préfixe de bloc Markdown. Avec un
 * commentaire séparé par Entrée ou une ligne vide, le commentaire
 * reste en texte normal et seul le texte cité reçoit le préfixe. Section absente : elle est créée à
 * la fin. Le bloc exact inséré est retourné pour l'annulation,
 * qui ne retire que ce bloc, seulement s'il est encore là tel quel.
 */
function sectionDansContenu(contenu, nom) {
  const texte = String(contenu);
  let debutCorps = 0;
  if (texte.startsWith("---")) {
    const fin = texte.indexOf("\n---", 3);
    if (fin >= 0) {
      const apres = texte.indexOf("\n", fin + 1);
      debutCorps = apres >= 0 ? apres + 1 : texte.length;
    }
  }
  const corps = texte.slice(debutCorps);
  const re = new RegExp(
    "^(#{1,4}[ \\t]+" + nom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
    "[ \\t]*\\n)([\\s\\S]*?)(?=^#{1,4}[ \\t]+|(?![\\s\\S]))", "m");
  const m = corps.match(re);
  if (!m) return null;
  return {
    debutTitre: debutCorps + m.index,
    finTitre: debutCorps + m.index + m[1].length,
    debutContenu: debutCorps + m.index + m[1].length,
    fin: debutCorps + m.index + m[0].length,
    contenu: m[2],
  };
}

function contenuSection(contenu, nom) {
  const section = sectionDansContenu(contenu, nom);
  return section ? section.contenu.trim() : "";
}

function blocAjout(texte, citation) {
  const propre = String(texte || "").replace(/\r\n/g, "\n").trim();
  if (!propre) {
    const erreur = new Error("texte vide, rien n'a été ajouté.");
    erreur.code = "texte_vide";
    throw erreur;
  }
  if (!citation) return propre;
  /* Citation de la boite rapide, convention confirmee par Nicolas :
     une seule ligne, c'est le texte exact cite, prefixe >.
     Deux parties separees par Entree ou une ligne vide, la premiere
     est son commentaire en texte normal, la deuxieme le texte exact
     cite, chaque ligne prefixee >. Exemples :
       Vraiment bonne citation sur le plaisir
       Texte exact cite
     devient commentaire plain, puis > Texte exact cite. */
  const prefixer = (bloc) => bloc.split("\n")
    .map((ligne) => ligne.trim() ? "> " + ligne : ">").join("\n");
  const paragraphes = propre.split(/\n[ \t]*\n+/);
  if (paragraphes.length >= 2) {
    return paragraphes[0].trim() + "\n" +
      prefixer(paragraphes.slice(1).join("\n\n").trim());
  }
  const lignes = propre.split("\n");
  if (lignes.length >= 2) {
    return lignes[0].trim() + "\n" +
      prefixer(lignes.slice(1).join("\n").trim());
  }
  return prefixer(propre);
}

function ajouterASection(contenu, nom, texte, citation, instantane) {
  if (!SECTIONS_EDITABLES.includes(nom)) {
    throw new Error("section inconnue, rien n'a été ajouté.");
  }
  if (instantane !== null && instantane !== undefined &&
      contenuSection(contenu, nom) !== String(instantane).trim()) {
    const erreur = new Error(
      "la section a changé depuis l'ouverture, rien n'a été écrasé. " +
      "Ton brouillon est conservé.");
    erreur.code = "conflit";
    throw erreur;
  }
  const bloc = blocAjout(texte, citation);
  const source = String(contenu);
  const section = sectionDansContenu(source, nom);
  if (!section) {
    let base = source;
    if (base && !base.endsWith("\n")) base += "\n";
    if (base && !base.endsWith("\n\n")) base += "\n";
    return { contenu: base + "## " + nom + "\n\n" + bloc + "\n",
      bloc, section: nom, creee: true };
  }
  const avant = source.slice(0, section.fin);
  const apres = source.slice(section.fin);
  let separateur = "";
  if (section.contenu.trim()) {
    separateur = avant.endsWith("\n\n") ? ""
      : avant.endsWith("\n") ? "\n" : "\n\n";
  } else {
    separateur = "\n";
  }
  const fin = apres ? "\n\n" : "\n";
  return { contenu: avant + separateur + bloc + fin + apres,
    bloc, section: nom, creee: false };
}

/*
 * Annuler un ajout : retire le bloc exact inséré, et seulement lui.
 * Si le bloc a été modifié, déplacé en double ou introuvable dans
 * la section, refus propre, rien n'est touché.
 */
function retirerBlocExact(contenu, nom, bloc) {
  const source = String(contenu);
  const section = sectionDansContenu(source, nom);
  const cible = String(bloc || "");
  if (!section || !cible) {
    const erreur = new Error(
      "bloc introuvable, annulation impossible, rien n'a été changé.");
    erreur.code = "bloc_modifie";
    throw erreur;
  }
  const brut = section.contenu;
  const premier = brut.indexOf(cible);
  if (premier < 0 || brut.indexOf(cible, premier + 1) >= 0) {
    const erreur = new Error(
      "le bloc ajouté a changé depuis, annulation impossible, " +
      "rien n'a été changé.");
    erreur.code = "bloc_modifie";
    throw erreur;
  }
  let debut = premier;
  let fin = premier + cible.length;
  if (brut.slice(Math.max(0, debut - 2), debut) === "\n\n") {
    debut -= 2;
  } else if (brut.slice(fin, fin + 2) === "\n\n") {
    fin += 2;
  } else if (brut[debut - 1] === "\n") {
    debut -= 1;
  }
  const nouveauBrut = brut.slice(0, debut) + brut.slice(fin);
  return source.slice(0, section.debutContenu) + nouveauBrut +
    source.slice(section.fin);
}

/*
 * Correction d'une seule section, avec garde anti-écrasement : la
 * section relue au moment d'écrire doit être identique à
 * l'instantané pris à l'ouverture de l'éditeur. Sinon refus propre,
 * le brouillon reste affiché côté interface, rien n'est écrasé.
 */
const SECTION_INTROSPECTION = "Question d’introspection";

/*
 * Réponse à la question d’introspection d’un livre terminé.
 * Garde anti-écrasement sur la section entière : si la question
 * ou une réponse a changé depuis l’ouverture de la fiche, refus
 * propre et brouillon conservé côté interface. La réponse est
 * datée et ajoutée sous le marqueur Réponse, sans toucher à la
 * question ni au reste de la note.
 */
function repondreIntrospectionGardee(contenu, texte, date, instantane) {
  const propre = String(texte || "").replace(/\r\n/g, "\n").trim();
  if (!propre) {
    const erreur = new Error("réponse vide, rien n'a été enregistré.");
    erreur.code = "texte_vide";
    throw erreur;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) {
    throw new Error("date de réponse invalide.");
  }
  if (contenuSection(contenu, SECTION_INTROSPECTION) !==
      String(instantane || "").trim()) {
    const erreur = new Error(
      "la question a changé depuis l'ouverture, rien n'a été écrasé. " +
      "Ton brouillon est conservé, rouvre la fiche pour réessayer.");
    erreur.code = "conflit";
    throw erreur;
  }
  const source = String(contenu);
  const section = sectionDansContenu(source, SECTION_INTROSPECTION);
  if (!section || !/\*\*Question(?:\s*\([^)]*\))?\s*:\*\*/.test(section.contenu)) {
    const erreur = new Error(
      "aucune question d’introspection dans cette note, rien n'a été changé.");
    erreur.code = "question_absente";
    throw erreur;
  }
  const marqueur = section.contenu.match(/\*\*Réponse\s*:\*\*/);
  if (!marqueur) {
    const erreur = new Error(
      "marqueur de réponse introuvable, rien n'a été changé.");
    erreur.code = "question_absente";
    throw erreur;
  }
  const bloc = date + " : " + propre;
  const avantMarqueur = section.contenu.slice(
    0, marqueur.index + marqueur[0].length);
  const apresMarqueur = section.contenu.slice(
    marqueur.index + marqueur[0].length);
  const apresSection = source.slice(section.fin);
  const suffixe = apresSection ? "\n\n" : "\n";
  const nouveauContenu = apresMarqueur.trim()
    ? avantMarqueur + apresMarqueur.replace(/\s+$/, "") +
      "\n\n" + bloc + suffixe
    : avantMarqueur + "\n\n" + bloc + suffixe;
  return {
    contenu: source.slice(0, section.debutContenu) + nouveauContenu +
      apresSection,
    bloc,
    section: SECTION_INTROSPECTION,
  };
}

function editerSectionGardee(contenu, nom, nouveau, instantane) {
  if (!SECTIONS_EDITABLES.includes(nom)) {
    throw new Error("section inconnue, rien n'a été modifié.");
  }
  if (contenuSection(contenu, nom) !== String(instantane || "").trim()) {
    const erreur = new Error(
      "la section a changé depuis l'ouverture, rien n'a été écrasé. " +
      "Ton brouillon est conservé, recharge la section pour réessayer.");
    erreur.code = "conflit";
    throw erreur;
  }
  const sections = {};
  sections[nom] = nouveau;
  return appliquerEditionCorps(contenu, sections);
}

function normaliserValeurChamp(cle, valeur) {
  if (cle === "rating_num") return entier(valeur);
  return chaine(valeur);
}

function valeurChamp(contenu, cle) {
  const decoupe = decouperFrontmatter(contenu);
  if (!decoupe) return null;
  const existants = champsFrontmatter(decoupe);
  if (!existants) return null;
  const champ = existants.get(cle);
  return normaliserValeurChamp(cle, champ ? champ.valeur : null);
}

/*
 * Micro-édition d'un seul champ du frontmatter, même garde : la
 * valeur relue doit être celle vue à l'ouverture, sinon refus avec
 * les deux valeurs dans le message.
 */
function editerChampGarde(contenu, cle, valeur, instantane) {
  const cles = ["rating_num", "tier", "recommandation", "relire",
    "started", "finished"];
  if (!cles.includes(cle)) {
    throw new Error("champ inconnu, rien n'a été modifié.");
  }
  const actuelle = valeurChamp(contenu, cle);
  const attendue = normaliserValeurChamp(cle, instantane);
  const egales = Array.isArray(actuelle)
    ? Array.isArray(attendue) &&
      actuelle.length === attendue.length &&
      actuelle.every((v, i) => v === attendue[i])
    : actuelle === attendue;
  if (!egales) {
    const erreur = new Error(
      "le champ a changé depuis l'ouverture, rien n'a été écrasé.");
    erreur.code = "conflit";
    throw erreur;
  }
  const champs = {};
  champs[cle] = valeur;
  return appliquerEditionFrontmatter(contenu, champs);
}


/* ---------- Chrome Obsidian fixe ---------- */

/*
 * Géométrie du haut, mesurée dans le DOM, jamais supposée.
 * Sur iPhone, la vue commence bien plus bas que le bas de
 * l'en-tête Obsidian : captures du 21 déc. 2026, en-tête de
 * y 70 à 120, vue à y 228, soit environ 108 px de vide entre
 * les deux, à peu près la zone sûre plus l'en-tête comptés une
 * deuxième fois par la chrome mobile. Compenser seulement la
 * hauteur d'en-tête laissait donc tout le haut environ 125 px
 * trop bas. On mesure plutôt trois positions réelles : le haut
 * de la vue, le bas de l'en-tête et la zone sûre du haut.
 * L'iframe remonte de tout le haut de la vue, jusqu'en haut de
 * l'écran ; dans l'iframe, les éléments collants siègent sous
 * le bas réel de l'en-tête, barres visibles, et juste sous la
 * zone sûre, barres masquées. Valeurs bornées pour qu'une
 * mesure aberrante ne casse jamais la mise en page.
 */
function calculerGeometrieHaut(mesures) {
  const borner = (v, max, defaut) => {
    if (v === null || v === undefined) return defaut;
    const n = Number(v);
    return isFinite(n) ? Math.max(0, Math.min(max, n)) : defaut;
  };
  const decalage = borner(mesures && mesures.hautVue, 320, 106);
  /* Planchers iPhone Dynamic Island, independants des insets
     mesures : sur l'appareil, la sonde peut rendre zero et
     l'en-tete natif masque un bas trop petit. Un zero mesure
     n'est pas une verite, il ne doit jamais faire remonter
     les controles sous l'ilot ni le contenu sous les pilules.
     Ilot environ y 11 a 48, controles a partir de y 62,
     contenu reserve jusqu'a y 112. */
  const zoneSure = Math.max(59,
    borner(mesures && mesures.zoneSure, 90, 59));
  const basEntete = Math.max(112, zoneSure,
    borner(mesures && mesures.basEntete, 240, 112));
  const hautEntete = Math.max(62, Math.min(basEntete,
    borner(mesures && mesures.hautEntete, 240, 62)));
  /* Centre libre entre les boutons Obsidian du haut, titre
     masque : bord droit du groupe de gauche, bord gauche du
     groupe de droite. Defauts captures nouvel UI 402 px. */
  const gaucheEntete = borner(mesures && mesures.gaucheEntete, 200, 64);
  const droiteEntete = Math.max(gaucheEntete + 120,
    borner(mesures && mesures.droiteEntete, 1200, 286));
  /* Obsidian 1.16 native interface : les boutons natifs vivent
     hors webview. Nicolas ne veut pas les voir et prefere le
     positionnement v0.5.16, donc aucune reserve native en
     bas : le plugin masque et remasque les boutons, le pont
     garde seulement une marge de coin de 18 px. L'inset haut
     sert encore au contenu sous l'ilot. */
  const insetHautNatif = borner(mesures && mesures.insetHautNatif, 240, 0);
  const basReserve = Math.max(basEntete, insetHautNatif);
  const zoneSureBas = borner(mesures && mesures.zoneSureBas, 90, 34);
  const chromeNative = Boolean(mesures && mesures.chromeNative);
  const navNativeMasquee = Boolean(mesures && mesures.navNativeMasquee);
  const hauteurBarreNative = borner(
    mesures && mesures.hauteurBarreNative, 160, 0);
  const insetBasNatif = 0;
  return { decalage, basEntete: basReserve, hautEntete, zoneSure,
    gaucheEntete, droiteEntete, insetHautNatif, insetBasNatif,
    zoneSureBas, chromeNative, navNativeMasquee };
}


/* ---------- HTML de l'iframe ---------- */

function jsonPourScript(valeur) {
  return JSON.stringify(valeur)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/*
 * Pipeline de réservations, lu dans explorateur/pipeline.json à
 * côté des notes. Schéma : { updated, reservations: [{ title,
 * author, platform, position, max_date, best_guess,
 * reading_window, note }] }, seul title est requis. Validation
 * tolérante : absent, illisible ou mal formé donne null et
 * l'interface affiche un message discret, le reste fonctionne.
 * Tri par arrivée estimée, best_guess ISO sinon max_date, les
 * sans date à la fin dans leur ordre d'origine.
 */
function normaliserPipeline(brut) {
  if (!brut || typeof brut !== "object" ||
      !Array.isArray(brut.reservations)) return null;
  const texte = (v) =>
    (typeof v === "string" && v.trim()) ? v.trim() : null;
  const reservations = [];
  for (const r of brut.reservations) {
    if (!r || typeof r !== "object" || !texte(r.title)) continue;
    reservations.push({
      title: texte(r.title),
      author: texte(r.author),
      platform: texte(r.platform),
      position: Number.isInteger(r.position) && r.position > 0
        ? r.position : null,
      max_date: texte(r.max_date),
      best_guess: texte(r.best_guess),
      reading_window: texte(r.reading_window),
      note: texte(r.note),
    });
  }
  const cleTri = (r) => {
    const iso = [r.best_guess, r.max_date].find((v) =>
      v && /^\d{4}-\d{2}-\d{2}/.test(v));
    return iso ? iso.slice(0, 10) : "9999-12-31";
  };
  reservations.sort((a, b) => comparer(cleTri(a), cleTri(b)));
  return { updated: texte(brut.updated), reservations };
}

/* Nouveau theme depuis l'autocomplete, v0.5.7. Nom valide pour
   un fichier Obsidian et un wikilien, doublon resolu sans accents
   ni casse contre les themes deja connus du vault. */
function normaliserNomTheme(brut) {
  return String(brut || "").replace(/\s+/g, " ").trim()
    .toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}
function validerNomTheme(brut) {
  const nom = String(brut || "").replace(/\s+/g, " ").trim();
  if (!nom) return { ok: false, code: "theme_vide",
    message: "Écris un nom de thème." };
  if (nom.length > 80 || /[\[\]|#^\/\\\n\r]/.test(nom) ||
      nom === "." || nom === "..") {
    return { ok: false, code: "theme_invalide",
      message: "Nom de thème invalide, évite crochets, barre " +
        "oblique, dièse et caractères de chemin." };
  }
  return { ok: true, nom };
}
function themeExistant(nom, themes) {
  const cle = normaliserNomTheme(nom);
  if (!cle) return null;
  for (const theme of themes || []) {
    if (normaliserNomTheme(theme) === cle) return theme;
  }
  return null;
}

function construireHtml(donnees, ecriture, fichierOuvert, hauteurClavier,
    clavierAppris) {
  const valeurs = {
    __DONNEES__: jsonPourScript(donnees.livres),
    __CITATIONS__: jsonPourScript(donnees.citations),
    __PIPELINE__: jsonPourScript(donnees.pipeline || null),
    __PONT_THEMES__: jsonPourScript(donnees.themes || []),
    __PONT_ECRITURE__: ecriture ? "true" : "false",
    __PONT_OUVRIR__: jsonPourScript(fichierOuvert || null),
    /* Rétrécissement clavier appris, v0.4.9, 328 mesuré
       sur iPhone. Moins un ou zéro : rien d'utile appris,
       le pont anticipe 328 puis apprend la vraie valeur. */
    __PONT_HAUTEUR_CLAVIER__: clavierAppris
      ? String(Math.max(0, Math.round(hauteurClavier) || 0))
      : "-1",
  };
  /* Un seul passage sur le gabarit : les marqueurs ou motifs $
     présents dans les notes ne sont jamais réinterprétés. */
  return GABARIT.replace(
    /__(?:DONNEES|CITATIONS|PIPELINE|PONT_THEMES|PONT_ECRITURE|PONT_OUVRIR|PONT_HAUTEUR_CLAVIER)__/g,
    (marqueur) => valeurs[marqueur]);
}

/* Géométrie clavier mesurée côté document principal, v0.4.8.
   Diagnostic réel du 23 décembre 2026 : dans l'iframe
   sandboxée, visualViewport ne bouge pas quand le clavier
   iOS ouvre, écart toujours zéro, mesure null, apprentissage
   jamais fait, amorce devinée fausse. Le parent, lui, voit
   le webview rétrécir ou son visualViewport changer. On
   transmet les valeurs brutes, le pont calcule la levée de
   sa barre depuis son propre rectangle. */
/* Cible de la barre pendant l'ouverture du clavier,
   v0.4.9, séquence exacte du diagnostic du 23 décembre
   2026 au soir : iframe 874, focus, géométrie inchangée
   jusqu'à 478 ms, puis iframe 546 d'un coup, clavier 328.
   La barre monte dès le focus de l'amorce apprise, puis
   le transform se relâche instantanément du montant du
   rétrécissement vu, bas visuel constant, aucun saut. */
function cibleBarreClavier(entree) {
  const e = entree || {};
  const amorce = Math.max(0, Math.min(430,
    Math.round(Number(e.amorce) || 0)));
  const reference = Number(e.reference) || 0;
  const iframeH = Number(e.iframeH);
  const retrecissement = reference > 0 && isFinite(iframeH)
    ? Math.max(0, Math.min(430, Math.round(reference - iframeH)))
    : 0;
  if (retrecissement > 8) {
    return { hauteur: Math.max(0, amorce - retrecissement),
      retrecissement, instant: true };
  }
  return { hauteur: amorce, retrecissement, instant: false };
}

function calculerGeometrieClavier(entree) {
  const e = entree || {};
  const nombre = (v) => {
    const n = Number(v);
    return isFinite(n) ? n : null;
  };
  const innerH = nombre(e.innerHeight);
  const vvH = nombre(e.vvHeight);
  const vvOffsetTop = nombre(e.vvOffsetTop) || 0;
  const iframeTop = nombre(e.iframeTop);
  const iframeBottom = nombre(e.iframeBottom);
  const basVisible = vvH !== null && vvH > 0
    ? vvOffsetTop + vvH
    : innerH;
  return {
    innerH, innerW: nombre(e.innerWidth),
    vvH, vvOffsetTop, vvScale: nombre(e.vvScale),
    iframeTop, iframeBottom,
    iframeH: iframeTop !== null && iframeBottom !== null
      ? iframeBottom - iframeTop : null,
    basVisible,
    /* Levée du bas de l'iframe au-dessus du bas visible :
       zéro quand le webview rétrécit avec le clavier, la
       hauteur du clavier quand il se superpose. */
    leveeIframe: iframeBottom !== null && basVisible !== null
      ? Math.max(0, Math.round(iframeBottom - basVisible)) : null,
  };
}

/* ---------- Recherche de livre par ISBN ou titre ---------- */

/*
 * Port fidèle de chercher_livre.py, le prototype partagé : mêmes
 * requêtes, même normalisation, même fusion, même classement.
 * Sources gratuites sans clé : BnF SRU Dublin Core pour les
 * éditions françaises, Open Library pour l'anglais et les
 * couvertures. Pas de Google Books par défaut, quota sans clé
 * épuisé aux tests du prototype. Les requêtes partent du plugin,
 * jamais de l'iframe. Transport : fetch du webview d'abord,
 * CORS permissif vérifié sur BnF et Open Library le 22 déc.
 * 2026, environ 1 s par requête depuis un centre de données,
 * requestUrl natif en repli seulement, car sur iOS il traîne
 * hors du réseau du webview, même constat que les couvertures
 * en v0.3.3, BnF déclarée sans réponse alors que le service
 * répond vite. Les deux sources partent en parallèle, une
 * source lente ne bloque jamais l'autre, et chaque champ
 * garde sa provenance.
 */
const UA_RECHERCHE =
  "explorateur-lectures/0.2 (notes de lecture Obsidian; usage personnel)";
const TIMEOUT_RECHERCHE = 20000;
/* Couvertures, v0.3.3 : aucun timeout impose par nous. Sur iOS,
   requestUrl passe par le pont natif Capacitor, hors du cache
   et du reseau du webview qui affiche pourtant l'image dans la
   liste des candidats, et il ne peut ni rapporter de progression
   ni etre annule. Le telechargement essaie donc d'abord fetch
   dans le contexte du plugin, meme reseau que l'image affichee,
   CORS permissif verifie sur les deux sauts de redirection le
   22 dec. 2026, avec octets recus et annulation reelle, puis
   image plus canvas, qui profite du cache de l'image affichee,
   puis requestUrl en dernier recours, sans course contre la
   montre de notre part. Progression visible et bouton Annuler
   dans le panneau pendant toute l'attente. */
const CHAMPS_CANDIDAT = ["titre", "sous_titre", "auteurs", "editeur",
  "date_parution", "pages", "langue", "isbn10", "isbn13",
  "couverture_url", "format"];

function normaliserIsbn(brut) {
  return String(brut || "").replace(/[^0-9Xx]/g, "").toUpperCase();
}

function isbn10Valide(isbn) {
  if (isbn.length !== 10) return false;
  let total = 0;
  for (let i = 0; i < isbn.length; i++) {
    const c = isbn[i];
    const v = c === "X" ? 10 : /\d/.test(c) ? Number(c) : -1;
    if (v < 0) return false;
    total += (10 - i) * v;
  }
  return total % 11 === 0;
}

function isbn13Valide(isbn) {
  if (isbn.length !== 13 || !/^\d+$/.test(isbn)) return false;
  let total = 0;
  for (let i = 0; i < isbn.length; i++) {
    total += Number(isbn[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return total % 10 === 0;
}

function isbn10Vers13(isbn10) {
  const base = "978" + isbn10.slice(0, 9);
  let total = 0;
  for (let i = 0; i < base.length; i++) {
    total += Number(base[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return base + String((10 - (total % 10)) % 10);
}

function isbn13Vers10(isbn13) {
  if (!isbn13.startsWith("978")) return null;
  const base = isbn13.slice(3, 12);
  let total = 0;
  for (let i = 0; i < base.length; i++) total += (10 - i) * Number(base[i]);
  const reste = (11 - (total % 11)) % 11;
  return base + (reste === 10 ? "X" : String(reste));
}

/* Retourne { isbn10, isbn13 } valides, ou null si invalide. */
function formesIsbn(brut) {
  const isbn = normaliserIsbn(brut);
  if (isbn.length === 10 && isbn10Valide(isbn)) {
    return { isbn10: isbn, isbn13: isbn10Vers13(isbn) };
  }
  if (isbn.length === 13 && isbn13Valide(isbn)) {
    return { isbn10: isbn13Vers10(isbn), isbn13: isbn };
  }
  return null;
}

function sansAccents(texte) {
  return String(texte || "").normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function cleTitre(texte) {
  return sansAccents(texte).replace(/[^a-z0-9]+/g, " ").trim();
}

const MOIS_RECHERCHE = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8,
  sep: 9, oct: 10, nov: 11, dec: 12, janv: 1, fevr: 2, mars: 3,
  avr: 4, mai: 5, juin: 6, juil: 7, aout: 8, sept: 9, octo: 10,
  nove: 11, dece: 12,
};

/* Date d'édition vers AAAA, AAAA-MM ou AAAA-MM-JJ, sans inventer
   de précision que la source ne donne pas. */
function normaliserDate(brut) {
  if (!brut) return null;
  const texte = String(brut).trim().replace(/^[\[©c.\s]+|[\]©c.\s]+$/g, "");
  let m = texte.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return texte;
  m = texte.match(/^(\d{4})-(\d{2})$/);
  if (m) return texte;
  const moisDe = (nom) => MOIS_RECHERCHE[sansAccents(nom).slice(0, 4)] ||
    MOIS_RECHERCHE[sansAccents(nom).slice(0, 3)] || null;
  m = texte.match(/(\d{1,2})\s+([A-Za-zÀ-ÿ]{3,9})\.?\s+(\d{4})/);
  if (m && moisDe(m[2])) {
    return m[3] + "-" + String(moisDe(m[2])).padStart(2, "0") + "-" +
      String(Number(m[1])).padStart(2, "0");
  }
  m = texte.match(/([A-Za-zÀ-ÿ]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && moisDe(m[1])) {
    return m[3] + "-" + String(moisDe(m[1])).padStart(2, "0") + "-" +
      String(Number(m[2])).padStart(2, "0");
  }
  m = texte.match(/([A-Za-zÀ-ÿ]{3,9})\.?\s+(\d{4})/);
  if (m && moisDe(m[1])) {
    return m[2] + "-" + String(moisDe(m[1])).padStart(2, "0");
  }
  m = texte.match(/\b(1[5-9]\d\d|20\d\d)\b/);
  return m ? m[1] : null;
}

const LANGUES_RECHERCHE = {
  fre: "français", fra: "français", fr: "français",
  eng: "anglais", en: "anglais",
};

function normaliserLangue(brut) {
  if (!brut) return null;
  const code = String(brut).trim().toLowerCase().split("/").pop();
  return LANGUES_RECHERCHE[code] || code;
}

function candidatVide(source) {
  const c = {};
  for (const champ of CHAMPS_CANDIDAT) c[champ] = null;
  c.auteurs = [];
  c.sources = [source];
  c.provenance = {};
  return c;
}

function poserChamp(c, champ, valeur, source) {
  if (valeur === null || valeur === undefined || valeur === "" ||
      (Array.isArray(valeur) && !valeur.length)) return;
  const actuel = c[champ];
  if (actuel === null || actuel === undefined || actuel === "" ||
      (Array.isArray(actuel) && !actuel.length)) {
    c[champ] = valeur;
    c.provenance[champ] = source;
  }
}

/*
 * Client HTTP injectable pour les tests. En production, requestUrl
 * d'Obsidian. Timeout par course contre la montre : requestUrl ne
 * prend pas de timeout, la requête peut continuer en arrière-plan,
 * mais l'interface n'attend jamais plus de 10 secondes par requête.
 */
function creerClientRecherche(httpGet, surEtat, natifSeulement) {
  const journal = [];
  const cacheAuteurs = new Map();
  const brut = httpGet || (async (url) => {
    if (!natifSeulement && typeof fetch === "function") {
      try {
        const rep = await fetch(url, {
          method: "GET",
          headers: { "Accept": "application/json, text/xml, */*" },
        });
        if (rep.status >= 500) throw new Error("http " + rep.status);
        const texte = await rep.text();
        let json = null;
        try { json = JSON.parse(texte); } catch (e) { /* XML */ }
        return { statut: rep.status, texte, json,
          arrayBuffer: null, entetes: {}, transport: "fetch" };
      } catch (e) { /* repli natif ci-dessous */ }
    }
    const rep = await requestUrl({
      url, method: "GET", headers: { "User-Agent": UA_RECHERCHE },
      throw: false,
    });
    return {
      statut: rep.status, texte: rep.text,
      json: rep.json, arrayBuffer: rep.arrayBuffer,
      entetes: rep.headers || {}, transport: "requestUrl",
    };
  });
  async function get(source, url, timeoutMs) {
    if (surEtat) surEtat(source, "en_cours");
    const debut = Date.now();
    try {
      const rep = timeoutMs === null ? await brut(url)
        : await Promise.race([
          brut(url),
          new Promise((_, rejeter) => setTimeout(
            () => rejeter(new Error("timeout")),
            timeoutMs || TIMEOUT_RECHERCHE)),
        ]);
      journal.push({ source, url: url.replace(/([?&]key=)[^&]+/, "$1***"),
        statut: rep.statut,
        secondes: Math.round((Date.now() - debut) / 10) / 100 });
      if (surEtat) surEtat(source, rep.statut === 200 ? "ok" : "echec");
      return rep;
    } catch (e) {
      journal.push({ source, url: url.replace(/([?&]key=)[^&]+/, "$1***"),
        statut: 0,
        erreur: String(e && e.message ? e.message : e),
        secondes: Math.round((Date.now() - debut) / 10) / 100 });
      if (surEtat) surEtat(source, "echec");
      return { statut: 0, texte: "", json: null, arrayBuffer: null };
    }
  }
  async function getJson(source, url) {
    const rep = await get(source, url);
    if (rep.statut !== 200) return null;
    if (rep.json !== null && rep.json !== undefined) return rep.json;
    try { return JSON.parse(rep.texte); } catch (e) { return null; }
  }
  return { get, getJson, journal, cacheAuteurs };
}

/* ---------- BnF SRU, Dublin Core ---------- */

function decoderEntitesXml(texte) {
  return String(texte)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g,
      (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

/*
 * Notices Dublin Core du SRU. DOMParser quand il existe, dans
 * Obsidian, et un parseur de secours par expressions régulières
 * pour les tests hors navigateur. Même sortie des deux côtés :
 * une liste d'objets champ Dublin Core vers valeurs.
 */
function parserNoticesBnf(xml) {
  const texte = String(xml || "");
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(texte, "text/xml");
      const notices = [];
      const donnees = doc.getElementsByTagNameNS("*", "recordData");
      for (let i = 0; i < donnees.length; i++) {
        const dc = {};
        const enfants = donnees[i].getElementsByTagName("*");
        for (let j = 0; j < enfants.length; j++) {
          const nom = enfants[j].localName;
          const valeur = (enfants[j].textContent || "").trim();
          if (nom && valeur && !enfants[j].children.length) {
            if (!dc[nom]) dc[nom] = [];
            dc[nom].push(valeur);
          }
        }
        if (Object.keys(dc).length) notices.push(dc);
      }
      if (notices.length || !texte.includes("recordData")) return notices;
    } catch (e) { /* secours ci-dessous */ }
  }
  const notices = [];
  const reNotice = /<[^>]*recordData[^>]*>([\s\S]*?)<\/[^>]*recordData>/g;
  let m;
  while ((m = reNotice.exec(texte)) !== null) {
    const dc = {};
    const reChamp = /<(?:[A-Za-z0-9_-]+:)?([A-Za-z]+)(?:\s[^>]*)?>([^<]+)<\//g;
    let f;
    while ((f = reChamp.exec(m[1])) !== null) {
      const valeur = decoderEntitesXml(f[2]).trim();
      if (!valeur) continue;
      if (!dc[f[1]]) dc[f[1]] = [];
      dc[f[1]].push(valeur);
    }
    if (Object.keys(dc).length) notices.push(dc);
  }
  return notices;
}

function bnfAuteur(brut) {
  let texte = String(brut).replace(/\s*\([^)]*\)\s*/g, " ");
  texte = texte.replace(
    /\.\s*(Auteur du texte|Traducteur|Illustrateur|Éditeur scientifique|Préfacier).*$/,
    "").replace(/^[\s.]+|[\s.]+$/g, "");
  if (texte.includes(",")) {
    const [nom, prenom] = texte.split(",", 2).map((p) => p.trim());
    return (prenom + " " + nom).trim();
  }
  return texte;
}

function bnfVersCandidat(dc) {
  const c = candidatVide("bnf");
  const titres = dc.title || [];
  if (titres.length) {
    let titre = titres[0].split(" / ")[0].split(" ; ")[0].trim();
    if (titre.includes(" : ")) {
      const idx = titre.indexOf(" : ");
      poserChamp(c, "titre", titre.slice(0, idx).trim(), "bnf");
      poserChamp(c, "sous_titre", titre.slice(idx + 3).trim(), "bnf");
    } else {
      poserChamp(c, "titre", titre, "bnf");
    }
  }
  const auteurs = [];
  for (const brut of dc.creator || []) {
    if (brut.includes("Traducteur") || brut.includes("Illustrateur")) {
      continue;
    }
    const nom = bnfAuteur(brut);
    if (nom && !auteurs.includes(nom)) auteurs.push(nom);
  }
  poserChamp(c, "auteurs", auteurs, "bnf");
  for (const brut of dc.publisher || []) {
    let editeur = brut.split(" : ").pop();
    editeur = editeur.replace(/,\s*(DL\s*)?\d{4}.*$/, "").trim()
      .replace(/^,+|,+$/g, "").trim();
    editeur = editeur.replace(/\s*\([^)]*\)\s*$/, "").trim();
    poserChamp(c, "editeur", editeur, "bnf");
  }
  for (const brut of dc.date || []) {
    poserChamp(c, "date_parution", normaliserDate(brut), "bnf");
  }
  for (const brut of dc.format || []) {
    const m = brut.match(/(\d+)\s*p\./);
    if (m) poserChamp(c, "pages", Number(m[1]), "bnf");
  }
  for (const brut of dc.language || []) {
    poserChamp(c, "langue", normaliserLangue(brut), "bnf");
  }
  for (const brut of dc.identifier || []) {
    const jetons = brut.match(/[0-9Xx][0-9Xx\- ]{8,16}[0-9Xx]/g) || [];
    for (const jeton of jetons) {
      const formes = formesIsbn(jeton);
      if (!formes) continue;
      poserChamp(c, "isbn10", formes.isbn10, "bnf");
      poserChamp(c, "isbn13", formes.isbn13, "bnf");
    }
  }
  return c;
}

async function bnfRequete(client, query, maximum) {
  const params = new URLSearchParams({
    version: "1.2", operation: "searchRetrieve", query,
    recordSchema: "dublincore", maximumRecords: String(maximum || 10),
  });
  const rep = await client.get("bnf",
    "https://catalogue.bnf.fr/api/SRU?" + params.toString());
  if (rep.statut !== 200) return [];
  return parserNoticesBnf(rep.texte).map(bnfVersCandidat);
}

function bnfParIsbn(client, isbn10, isbn13) {
  const formes = [isbn13, isbn10].filter(Boolean)
    .map((f) => 'bib.isbn all "' + f + '"');
  return bnfRequete(client, formes.join(" or "), 5);
}

function bnfParTitre(client, titre, auteur) {
  let query = 'bib.title all "' + titre + '"';
  if (auteur) query += ' and bib.author all "' + auteur + '"';
  return bnfRequete(client, query, 10);
}

/* ---------- Open Library ---------- */

async function olAuteurs(client, refs) {
  const noms = [];
  for (const ref of refs || []) {
    if (ref && ref.name) {
      noms.push(ref.name);
    } else if (ref && ref.key) {
      if (!client.cacheAuteurs.has(ref.key)) {
        const data = await client.getJson("openlibrary",
          "https://openlibrary.org" + ref.key + ".json");
        client.cacheAuteurs.set(ref.key, data ? data.name || null : null);
      }
      const nom = client.cacheAuteurs.get(ref.key);
      if (nom) noms.push(nom);
    }
  }
  return noms;
}

async function olEditionVersCandidat(client, ed) {
  const c = candidatVide("openlibrary");
  poserChamp(c, "titre", ed.title, "openlibrary");
  poserChamp(c, "sous_titre", ed.subtitle, "openlibrary");
  poserChamp(c, "auteurs", await olAuteurs(client, ed.authors),
    "openlibrary");
  const editeurs = ed.publishers || [];
  poserChamp(c, "editeur", editeurs.length ? editeurs[0] : null,
    "openlibrary");
  poserChamp(c, "date_parution", normaliserDate(ed.publish_date),
    "openlibrary");
  poserChamp(c, "pages", ed.number_of_pages, "openlibrary");
  const langues = ed.languages || [];
  if (langues.length) {
    poserChamp(c, "langue", normaliserLangue(langues[0].key),
      "openlibrary");
  }
  for (const cle of ["isbn_10", "isbn_13"]) {
    const valeurs = ed[cle] || [];
    if (valeurs.length) {
      const formes = formesIsbn(valeurs[0]);
      if (formes) {
        poserChamp(c, "isbn10", formes.isbn10, "openlibrary");
        poserChamp(c, "isbn13", formes.isbn13, "openlibrary");
      }
    }
  }
  const formatBrut = String(ed.physical_format || "").toLowerCase();
  const roles = (ed.contributors || [])
    .map((x) => x.role || "").join(" ");
  if (formatBrut.includes("audio") || /narrator/i.test(roles)) {
    poserChamp(c, "format", "audio", "openlibrary");
  } else if (formatBrut) {
    poserChamp(c, "format", formatBrut, "openlibrary");
  }
  const couvertures = (ed.covers || []).filter((x) => x && x > 0);
  if (couvertures.length) {
    poserChamp(c, "couverture_url",
      "https://covers.openlibrary.org/b/id/" + couvertures[0] + "-L.jpg",
      "openlibrary");
  } else if (c.isbn13) {
    poserChamp(c, "couverture_url",
      "https://covers.openlibrary.org/b/isbn/" + c.isbn13 +
      "-L.jpg?default=false", "openlibrary");
  }
  return c;
}

async function olParIsbn(client, isbn10, isbn13) {
  for (const forme of [isbn13, isbn10]) {
    if (!forme) continue;
    const data = await client.getJson("openlibrary",
      "https://openlibrary.org/isbn/" + forme + ".json");
    if (data && data.title) {
      return [await olEditionVersCandidat(client, data)];
    }
  }
  return [];
}

async function olParTitre(client, titre, auteur) {
  const params = new URLSearchParams({
    title: titre, limit: "10",
    fields: "key,title,author_name,first_publish_year,cover_i,language",
  });
  if (auteur) params.set("author", auteur);
  const data = await client.getJson("openlibrary",
    "https://openlibrary.org/search.json?" + params.toString());
  if (!data) return [];
  const candidats = [];
  for (const doc of (data.docs || []).slice(0, 3)) {
    if (!doc.key) continue;
    const editions = await client.getJson("openlibrary",
      "https://openlibrary.org" + doc.key + "/editions.json?limit=20");
    for (const ed of (editions && editions.entries) || []) {
      candidats.push(await olEditionVersCandidat(client, ed));
    }
  }
  return candidats;
}


/* ---------- Google Books, source optionnelle avec clé ----------
   Inspiré du patron Book Search : Google Books exige maintenant
   une clé personnelle, Open Library reste sans clé. Ici la clé
   vient seulement des réglages du plugin sur l'appareil, jamais
   du code ni du repo public, et BnF plus Open Library partent
   toujours en parallèle. Sans clé, aucun appel Google. */
function googleVersCandidat(item) {
  const v = (item && item.volumeInfo) || {};
  const c = candidatVide("google");
  poserChamp(c, "titre", v.title, "google");
  poserChamp(c, "sous_titre", v.subtitle, "google");
  poserChamp(c, "auteurs", v.authors || [], "google");
  poserChamp(c, "editeur", v.publisher, "google");
  poserChamp(c, "date_parution", normaliserDate(v.publishedDate),
    "google");
  poserChamp(c, "pages", v.pageCount, "google");
  poserChamp(c, "langue", normaliserLangue(v.language), "google");
  for (const id of v.industryIdentifiers || []) {
    const formes = formesIsbn(id.identifier || "");
    if (!formes) continue;
    poserChamp(c, "isbn10", formes.isbn10, "google");
    poserChamp(c, "isbn13", formes.isbn13, "google");
  }
  const liens = v.imageLinks || {};
  let couverture = liens.extraLarge || liens.large ||
    liens.medium || liens.thumbnail || liens.smallThumbnail;
  if (couverture) {
    couverture = String(couverture).replace(/^http:/, "https:")
      .replace(/[?&]edge=curl&?/, "");
    poserChamp(c, "couverture_url", couverture, "google");
  }
  return c;
}

async function googleRequete(client, cle, q, langue) {
  if (!cle) return [];
  const params = new URLSearchParams({
    q, maxResults: "10", printType: "books", key: cle,
  });
  if (langue === "français") params.set("langRestrict", "fr");
  if (langue === "anglais") params.set("langRestrict", "en");
  const data = await client.getJson("google",
    "https://www.googleapis.com/books/v1/volumes?" +
    params.toString());
  if (!data) return [];
  return (data.items || []).map(googleVersCandidat)
    .filter((c) => c.titre);
}

function googleParIsbn(client, cle, isbn13) {
  /* Pas de langRestrict sur un ISBN : il désigne déjà
     l'édition, restreindre peut la faire disparaître,
     piège documenté chez Book Search. */
  return googleRequete(client, cle, "isbn:" + isbn13, null);
}

function googleParTitre(client, cle, titre, auteur, langue) {
  let q = "intitle:" + titre;
  if (auteur) q += " inauthor:" + auteur;
  return googleRequete(client, cle, q, langue);
}

/* ---------- Fusion et classement, miroir du script ---------- */

function cleCandidat(c) {
  if (c.isbn13) return "isbn\u0000" + c.isbn13;
  return ["titre", cleTitre(c.titre),
    cleTitre((c.auteurs || [""])[0]), cleTitre(c.editeur),
    String(c.date_parution || "").slice(0, 4)].join("\u0000");
}

const PREFERENCE_SOURCE = {
  titre: ["bnf", "openlibrary"],
  sous_titre: ["openlibrary", "bnf"],
  auteurs: ["openlibrary", "bnf"],
  editeur: ["bnf", "openlibrary"],
  date_parution: ["bnf", "openlibrary"],
  pages: ["bnf", "openlibrary"],
  langue: ["bnf", "openlibrary"],
  couverture_url: ["google", "openlibrary", "bnf"],
};

function fusionnerCandidats(candidats) {
  const groupes = new Map();
  for (const c of candidats) {
    if (!c.titre) continue;
    const cle = cleCandidat(c);
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(c);
  }
  const fusionnes = [];
  for (const membres of groupes.values()) {
    if (membres.length === 1) {
      fusionnes.push(membres[0]);
      continue;
    }
    const base = candidatVide(membres[0].sources[0]);
    base.sources = Array.from(new Set(
      membres.flatMap((m) => m.sources))).sort(comparer);
    for (const champ of CHAMPS_CANDIDAT) {
      const ordre = PREFERENCE_SOURCE[champ] ||
        ["bnf", "google", "openlibrary"];
      const choisis = membres.filter((m) =>
        m[champ] !== null && m[champ] !== undefined && m[champ] !== "" &&
        !(Array.isArray(m[champ]) && !m[champ].length));
      if (!choisis.length) continue;
      choisis.sort((a, b) => {
        const rang = (m) => Math.min(...m.sources.map((s) => {
          const i = ordre.indexOf(s);
          return i < 0 ? 9 : i;
        }));
        return rang(a) - rang(b);
      });
      /* Une date plus précise bat une année seule, quelle que
         soit la source, comme dans le script. */
      if (champ === "date_parution") {
        choisis.sort((a, b) =>
          String(b[champ]).length - String(a[champ]).length);
      }
      base[champ] = choisis[0][champ];
      base.provenance[champ] = choisis[0].provenance[champ] ||
        choisis[0].sources[0];
    }
    fusionnes.push(base);
  }
  return fusionnes;
}

function classerCandidats(candidats, isbn13, langue, titre,
    prioriteCouverture) {
  /* Mode couverture, v0.4.8 : les éditions sœurs à couverture
     vérifiée existaient mais arrivaient après les éditions
     sans couverture, enterrées sous le pli. Couverture
     vérifiée d'abord, devinée ensuite, aucune en dernier,
     le score habituel départage dans chaque groupe. */
  const groupeCouverture = (c) => {
    if (!c.couverture_url) return 2;
    if (!c.provenance) return 1;
    if (c.provenance.couverture_url === "google") return 0;
    return c.provenance.couverture_url === "openlibrary" &&
      c.couverture_url.includes("/b/id/") ? 0 : 1;
  };
  const score = (c) => {
    let s = 0;
    if (isbn13 && c.isbn13 === isbn13) s += 100;
    if (titre && cleTitre(c.titre) === cleTitre(titre)) s += 20;
    if (langue && c.langue === langue) s += 30;
    s += 3 * (c.sources || []).length;
    s += 2 * CHAMPS_CANDIDAT.filter((champ) =>
      c[champ] !== null && c[champ] !== undefined && c[champ] !== "" &&
      !(Array.isArray(c[champ]) && !c[champ].length)).length;
    if (c.couverture_url) s += 4;
    return -s;
  };
  return candidats.slice().sort((a, b) =>
    (prioriteCouverture
      ? groupeCouverture(a) - groupeCouverture(b) : 0) ||
    score(a) - score(b));
}

/*
 * Entrée principale, miroir de chercher() du script.
 * requete : { isbn, titre, auteur, langue }
 * Si un ISBN est donné avec un titre et qu'aucun candidat exact
 * ne ressort, secours par titre, cas des livres numériques
 * français et québécois absents des sources par ISBN.
 */
async function chercherLivre(requete, httpGet, surEtat) {
  const client = creerClientRecherche(httpGet, surEtat);
  const auteur = chaine(requete.auteur);
  const langue = chaine(requete.langue);
  const cleGoogle = chaine(requete.cleGoogleBooks);
  let candidats = [];
  const resume = {};
  let isbn13 = null;
  let titreClassement = chaine(requete.titre);
  if (requete.isbn) {
    const formes = formesIsbn(requete.isbn);
    if (!formes) throw new Error("ISBN invalide : " + requete.isbn);
    isbn13 = formes.isbn13;
    resume.isbn10 = formes.isbn10;
    resume.isbn13 = formes.isbn13;
    const [parBnf, parOl, parGoogle] = await Promise.all([
      bnfParIsbn(client, formes.isbn10, formes.isbn13),
      olParIsbn(client, formes.isbn10, formes.isbn13),
      googleParIsbn(client, cleGoogle, formes.isbn13),
    ]);
    candidats = candidats.concat(parBnf, parOl, parGoogle);
    if (titreClassement &&
        !candidats.some((c) => c.isbn13 === isbn13)) {
      resume.secours_titre = { titre: titreClassement, auteur };
      const [secBnf, secOl, secGoogle] = await Promise.all([
        bnfParTitre(client, titreClassement, auteur),
        olParTitre(client, titreClassement, auteur),
        googleParTitre(client, cleGoogle, titreClassement, auteur,
          langue),
      ]);
      candidats = candidats.concat(secBnf, secOl, secGoogle);
    }
  } else if (titreClassement) {
    resume.titre = titreClassement;
    resume.auteur = auteur;
    const [parBnf, parOl, parGoogle] = await Promise.all([
      bnfParTitre(client, titreClassement, auteur),
      olParTitre(client, titreClassement, auteur),
      googleParTitre(client, cleGoogle, titreClassement, auteur,
        langue),
    ]);
    candidats = candidats.concat(parBnf, parOl, parGoogle);
  } else {
    throw new Error("Donner un ISBN ou un titre.");
  }
  /* Repli édition sœur, cas du 23 décembre
     2026 : l'ISBN exact n'existe pas chez Open Library, 404
     vérifié, la couverture devinée par ISBN aussi, et le
     titre français ne donne aucun document. Le titre
     original de la note retrouve les éditions sœurs
     avec couverture. Seulement si aucun candidat n'a une
     couverture vérifiée d'une édition Open Library. */
  const titreOriginal = chaine(requete.titreOriginal);
  const couvertureVerifiee = candidats.some((c) =>
    c.couverture_url && c.provenance &&
    (c.provenance.couverture_url === "google" ||
     (c.provenance.couverture_url === "openlibrary" &&
      c.couverture_url.includes("/b/id/"))));
  if (titreOriginal && !couvertureVerifiee &&
      cleTitre(titreOriginal) !== cleTitre(titreClassement || "")) {
    resume.secours_original = { titre: titreOriginal, auteur };
    const [secBnf, secOl, secGoogle] = await Promise.all([
      bnfParTitre(client, titreOriginal, auteur),
      olParTitre(client, titreOriginal, auteur),
      googleParTitre(client, cleGoogle, titreOriginal, auteur,
        langue),
    ]);
    candidats = candidats.concat(secBnf, secOl, secGoogle);
  }
  for (const c of candidats) {
    if (!c.couverture_url && c.isbn13) {
      poserChamp(c, "couverture_url",
        "https://covers.openlibrary.org/b/isbn/" + c.isbn13 +
        "-L.jpg?default=false", "openlibrary (à vérifier)");
    }
  }
  const fusionnes = classerCandidats(
    fusionnerCandidats(candidats), isbn13, langue, titreClassement,
    Boolean(requete.modeCouverture || titreOriginal));
  const erreurs = {};
  const sourcesOk = new Set(client.journal
    .filter((e) => e.statut === 200).map((e) => e.source));
  for (const entree of client.journal) {
    /* Une source qui a répondu 200 par un autre chemin n'est
       pas sans réponse, et un 404 ISBN est un résultat, pas
       une panne. */
    if (entree.statut !== 200 && !sourcesOk.has(entree.source)) {
      erreurs[entree.source] = entree.statut === 0
        ? (entree.erreur === "timeout"
          ? "sans réponse après " + entree.secondes + " s"
          : "injoignable, " + (entree.erreur || "erreur réseau"))
        : entree.statut === 404
          ? "aucun résultat (404)"
          : "réponse " + entree.statut;
    }
  }
  return {
    requete: resume,
    isbnExact: Boolean(isbn13 &&
      fusionnes.some((c) => c.isbn13 === isbn13)),
    candidats: fusionnes.slice(0, 10),
    erreursSources: erreurs,
    requetesHttp: client.journal,
  };
}

/* ---------- Création de note ---------- */

function nomFichierNote(auteur, titre) {
  const propre = (v) => String(v || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "");
  const a = propre(auteur);
  const t = propre(titre);
  if (!a || !t) return null;
  return a + " - " + t + ".md";
}

/*
 * Doublon probable contre les livres existants : ISBN déjà présent,
 * ou même titre normalisé avec un auteur en commun, nom complet
 * ou nom de famille. Retourne les livres concernés.
 */
function trouverDoublons(livres, champs) {
  const formes = formesIsbn(champs.isbn13 || champs.isbn || "");
  const isbnDemandes = new Set();
  if (formes) {
    if (formes.isbn10) isbnDemandes.add(formes.isbn10);
    if (formes.isbn13) isbnDemandes.add(formes.isbn13);
  }
  const titreCle = cleTitre(champs.titre);
  const auteursCles = (champs.auteurs || []).map(cleTitre);
  const familles = auteursCles.map((a) => a.split(" ").pop());
  const doublons = [];
  for (const livre of livres || []) {
    const jetons = String(livre.isbn || "").split(/[\s,;]+/)
      .map(normaliserIsbn).filter(Boolean);
    const memeIsbn = jetons.some((j) => isbnDemandes.has(j));
    const auteursLivre = (livre.auteurs || []).map(cleTitre);
    const memeTitre = titreCle && cleTitre(livre.titre) === titreCle;
    const memeAuteur = auteursLivre.some((a) =>
      auteursCles.includes(a) || familles.includes(a.split(" ").pop()));
    if (memeIsbn || (memeTitre && memeAuteur)) {
      doublons.push({
        fichier: livre.fichier, titre: livre.titre,
        auteurs: livre.auteurs, isbn: livre.isbn,
        raison: memeIsbn ? "isbn" : "titre_auteur",
      });
    }
  }
  return doublons;
}

/*
 * Frontmatter dans l'ordre exact des notes actuelles, collection
 * et tome après le sous-titre, puis titre original. Corps en
 * quatre sections vides, Good quotes prêt pour la convention des
 * blocs de citation. Rien de personnel n'est inventé : dates de
 * lecture, note, étiquette et recommandation restent vides.
 */
function contenuNouvelleNote(champs) {
  const lignes = ["---", "tag: livre"];
  lignes.push("title: " + scalaireYaml(champs.titre));
  lignes.push(champs.sous_titre
    ? "subtitle: " + scalaireYaml(champs.sous_titre)
    : 'subtitle: ""');
  lignes.push(...lignesChamp("collection", champs.collection || null));
  lignes.push(...lignesChamp("tome",
    champs.tome === null || champs.tome === undefined
      ? null : champs.tome));
  lignes.push(...lignesChamp("original_title",
    champs.titre_original || null));
  lignes.push(...lignesChamp("author", champs.auteurs || []));
  lignes.push(...lignesChamp("category",
    champs.categorie ? [champs.categorie] : []));
  lignes.push(...lignesChamp("publisher", champs.editeur || null));
  lignes.push("publish:" + (champs.date_parution
    ? " " + champs.date_parution : ""));
  lignes.push("first_published:" + (champs.premiere_parution
    ? " " + champs.premiere_parution : ""));
  lignes.push(...lignesChamp("total",
    champs.pages === null || champs.pages === undefined
      ? null : champs.pages));
  const isbn = [champs.isbn10, champs.isbn13].filter(Boolean).join(" ");
  lignes.push(...lignesChamp("isbn", isbn || null));
  lignes.push("started:", "finished:", "updated:");
  lignes.push(...lignesChamp("source",
    champs.source ? [champs.source] : []));
  lignes.push(...lignesChamp("language",
    champs.langue ? [champs.langue] : []));
  lignes.push("rating_num:", "tier:", "recommandation:", "relire:",
    "revisite_ordre:", "recommended_by:");
  lignes.push("---", "");
  lignes.push("## Contexte", "", "## Impressions", "",
    "## Good quotes", "", "## Final note", "");
  return lignes.join("\n");
}

/*
 * Vérification d'image par les octets, pas seulement l'entête
 * HTTP : signature JPEG, PNG, GIF ou WebP, et dimensions quand
 * l'en-tête les donne. Une couverture carrée signale souvent un
 * audiolivre, l'appelant décide de l'avertissement.
 */
function verifierImageCouverture(arrayBuffer) {
  if (!arrayBuffer || !arrayBuffer.byteLength) return null;
  const o = new Uint8Array(arrayBuffer);
  const texte = (debut, fin) => String.fromCharCode(...o.slice(debut, fin));
  if (o.length > 24 && o[0] === 0x89 && texte(1, 4) === "PNG") {
    const vue = new DataView(arrayBuffer);
    return { type: "png", largeur: vue.getUint32(16),
      hauteur: vue.getUint32(20) };
  }
  if (o.length > 10 && texte(0, 3) === "GIF") {
    return { type: "gif", largeur: o[6] | (o[7] << 8),
      hauteur: o[8] | (o[9] << 8) };
  }
  if (o.length > 30 && texte(0, 4) === "RIFF" && texte(8, 12) === "WEBP") {
    return { type: "webp", largeur: null, hauteur: null };
  }
  if (o.length > 4 && o[0] === 0xff && o[1] === 0xd8) {
    let i = 2;
    while (i + 9 < o.length) {
      if (o[i] !== 0xff) break;
      const marqueur = o[i + 1];
      const longueur = (o[i + 2] << 8) | o[i + 3];
      if (marqueur >= 0xc0 && marqueur <= 0xcf &&
          marqueur !== 0xc4 && marqueur !== 0xc8 && marqueur !== 0xcc) {
        return { type: "jpeg",
          hauteur: (o[i + 5] << 8) | o[i + 6],
          largeur: (o[i + 7] << 8) | o[i + 8] };
      }
      if (longueur < 2) break;
      i += 2 + longueur;
    }
    return { type: "jpeg", largeur: null, hauteur: null };
  }
  return null;
}

/*
 * URL manuelle collee par l'utilisateur, v0.4.9 : adresse
 * directe d'une image, http ou https seulement. Le reste
 * (page web, texte, schema local) est refuse avant tout
 * telechargement, message honnete des deux cotes du pont.
 */
function validerUrlManuelle(url) {
  const brut = String(url || "").trim();
  if (!brut) {
    return { ok: false, code: "url_invalide",
      message: "Colle l'adresse directe de l'image, " +
        "pas celle de la page du livre." };
  }
  let analysee;
  try {
    analysee = new URL(brut);
  } catch (e) {
    return { ok: false, code: "url_invalide",
      message: "Cette adresse n'est pas une URL valide, " +
        "copie l'adresse de l'image et recolle-la." };
  }
  if (analysee.protocol !== "https:" &&
      analysee.protocol !== "http:") {
    return { ok: false, code: "url_invalide",
      message: "Seules les adresses http et https sont " +
        "acceptées pour une couverture manuelle." };
  }
  return { ok: true, url: analysee.href };
}

/*
 * Variantes a essayer pour une couverture, dans l'ordre :
 * l'URL affichee, la meme en taille moyenne (plus legere,
 * archive.org repond souvent plus vite), puis les variantes
 * par ISBN du candidat. Dedoublonne, motifs Open Library
 * seulement, toute autre URL reste seule.
 */
function urlsCouverture(couvertureUrl, isbn13) {
  const urls = [];
  const ajouter = (u) => {
    if (u && !urls.includes(u)) urls.push(u);
  };
  ajouter(couvertureUrl);
  if (couvertureUrl &&
      /covers\.openlibrary\.org\/b\/(id|isbn)\//.test(couvertureUrl)) {
    ajouter(couvertureUrl.replace(/-L\.jpg/, "-M.jpg"));
  }
  const isbn = normaliserIsbn(isbn13);
  if (isbn.length === 13) {
    ajouter("https://covers.openlibrary.org/b/isbn/" + isbn +
      "-L.jpg?default=false");
    ajouter("https://covers.openlibrary.org/b/isbn/" + isbn +
      "-M.jpg?default=false");
    /* Autre forme, ISBN-10 dérivé, parfois la seule indexée. */
    /* Repli leslibraires, motif d'image observé sur leurs
       fiches, vérifié le 24 déc. 2026 sur les deux ISBN
       Actes Sud absents d'Open Library, grande taille webp.
       Source non documentée, un ISBN à la fois à la demande
       seulement, jamais de moissonnage. */
    ajouter("https://images.leslibraires.ca/books/" + isbn +
      "/front/" + isbn + "_large.webp");
    ajouter("https://images.leslibraires.ca/books/" + isbn +
      "/front/" + isbn + "_medium.webp");
    const formes = formesIsbn(isbn);
    if (formes && formes.isbn10) {
      ajouter("https://covers.openlibrary.org/b/isbn/" +
        formes.isbn10 + "-L.jpg?default=false");
      ajouter("https://covers.openlibrary.org/b/isbn/" +
        formes.isbn10 + "-M.jpg?default=false");
    }
  }
  return urls;
}

/*
 * Controle d'annulation d'un telechargement. annuler() coupe
 * fetch pour vrai via AbortController, fait echouer l'attente
 * des transports qui ne savent pas s'annuler, image et
 * requestUrl natif, dont le resultat tardif est alors ignore.
 * Rien n'est ecrit avant verification complete de l'image,
 * donc annuler ne change jamais rien.
 */
function creerControleTelechargement() {
  const controle = { annule: false, _ecouteurs: [] };
  controle.annuler = () => {
    if (controle.annule) return;
    controle.annule = true;
    for (const fn of controle._ecouteurs.splice(0)) {
      try { fn(); } catch (e) { /* annulation best effort */ }
    }
  };
  controle.surAnnulation = (fn) => {
    if (controle.annule) fn();
    else controle._ecouteurs.push(fn);
  };
  controle.promesseAnnulation = () => new Promise((_, rejeter) => {
    controle.surAnnulation(() => {
      const e = new Error("annule");
      e.code = "annule";
      rejeter(e);
    });
  });
  return controle;
}

function erreurAnnulee(e, controle) {
  return Boolean((controle && controle.annule) ||
    (e && (e.code === "annule" || e.name === "AbortError")));
}

/* Transport 1 : fetch du contexte plugin, meme reseau WKWebView
   que l'image affichee dans les candidats, cache compris.
   Octets recus rapportes en continu, annulation reelle. */
async function transportFetchCouverture(url, options) {
  const controle = options.controle;
  let signal = null;
  let avorteur = null;
  if (typeof AbortController !== "undefined") {
    avorteur = new AbortController();
    signal = avorteur.signal;
    if (controle) controle.surAnnulation(() => avorteur.abort());
  }
  const rep = await fetch(url, {
    method: "GET", credentials: "omit", redirect: "follow",
    cache: "default", signal,
  });
  if (rep.status !== 200) {
    return { statut: rep.status, arrayBuffer: null, entetes: {} };
  }
  const total = Number(rep.headers &&
    rep.headers.get && rep.headers.get("content-length")) || null;
  if (rep.body && rep.body.getReader) {
    const lecteur = rep.body.getReader();
    const morceaux = [];
    let recus = 0;
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      morceaux.push(value);
      recus += value.byteLength;
      if (options.surOctets) options.surOctets(recus, total);
    }
    const octets = new Uint8Array(recus);
    let position = 0;
    for (const morceau of morceaux) {
      octets.set(morceau, position);
      position += morceau.byteLength;
    }
    return { statut: 200, arrayBuffer: octets.buffer, entetes: {} };
  }
  const tampon = await rep.arrayBuffer();
  if (options.surOctets) options.surOctets(tampon.byteLength, total);
  return { statut: 200, arrayBuffer: tampon, entetes: {} };
}

/* Transport 2 : image plus canvas. L'image des candidats est
   deja affichee, donc souvent deja en cache du webview, et
   CORS permissif permet de relire ses pixels. Reencodage JPEG
   qualite 0,92, dimensions preservees. Annulation logique,
   le resultat tardif est ignore. */
function transportImageCouverture(url, options) {
  return new Promise((resoudre, rejeter) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let fini = false;
    const terminer = (fn, valeur) => {
      if (fini) return;
      fini = true;
      fn(valeur);
    };
    if (options.controle) {
      options.controle.surAnnulation(() => {
        img.src = "";
        const e = new Error("annule");
        e.code = "annule";
        terminer(rejeter, e);
      });
    }
    img.onload = () => {
      try {
        const toile = document.createElement("canvas");
        toile.width = img.naturalWidth;
        toile.height = img.naturalHeight;
        toile.getContext("2d").drawImage(img, 0, 0);
        toile.toBlob((blob) => {
          if (!blob) {
            terminer(resoudre, { statut: 0, arrayBuffer: null });
            return;
          }
          blob.arrayBuffer().then((tampon) => {
            if (options.surOctets) {
              options.surOctets(tampon.byteLength, null);
            }
            terminer(resoudre,
              { statut: 200, arrayBuffer: tampon, entetes: {} });
          }, (e) => terminer(rejeter, e));
        }, "image/jpeg", 0.92);
      } catch (e) {
        terminer(rejeter, e);
      }
    };
    img.onerror = () => terminer(resoudre,
      { statut: 0, arrayBuffer: null, entetes: {} });
    img.src = url;
  });
}

/* Transport 3 : requestUrl natif, dernier recours. Aucun
   timeout de notre part, aucune progression possible, et
   l'annulation abandonne l'attente sans pouvoir couper la
   requete native, dont le resultat est ignore. */
async function transportRequestUrlCouverture(url, options) {
  const client = creerClientRecherche(null, null, true);
  const attente = client.get("couverture", url, null);
  if (!options.controle) return attente;
  return Promise.race([
    attente, options.controle.promesseAnnulation(),
  ]);
}

function transportsCouvertureDefaut() {
  const transports = [];
  if (typeof window !== "undefined" &&
      typeof fetch !== "undefined") {
    transports.push({ nom: "fetch",
      libelle: "Téléchargement direct",
      get: transportFetchCouverture });
  }
  if (typeof window !== "undefined" &&
      typeof Image !== "undefined" &&
      typeof document !== "undefined") {
    transports.push({ nom: "image",
      libelle: "Image déjà affichée",
      get: transportImageCouverture });
  }
  transports.push({ nom: "requestUrl",
    libelle: "Transport natif Obsidian",
    get: transportRequestUrlCouverture });
  return transports;
}

/*
 * Telecharge une couverture choisie. Pour chaque variante,
 * dans l'ordre affiche, taille moyenne, ISBN grande, ISBN
 * moyenne, essaie chaque transport avant de passer a la
 * variante suivante. Aucun timeout impose : l'attente dure
 * jusqu'au succes, a l'echec de tous les chemins, ou a
 * l'annulation par l'utilisateur. surProgres recoit etape,
 * transport, variante et octets. Retourne { ok, b64, image,
 * url, transport } ou { ok:false, code, message }, codes :
 * annule, reseau (echec immediat partout), source_lente
 * (longue attente ou timeout natif), introuvable, illisible,
 * trop_petite, sans_couverture.
 * Troisieme argument historique : une fonction httpGet des
 * tests devient l'unique transport. Sinon un objet d'options
 * { transports, controle, surProgres }.
 */
async function telechargerCouverture(couvertureUrl, isbn13, options) {
  const manuelle = Boolean(options &&
    typeof options === "object" && options.manuelle);
  const urls = manuelle
    ? (couvertureUrl ? [couvertureUrl] : [])
    : urlsCouverture(couvertureUrl, isbn13);
  if (!urls.length) {
    return { ok: false, code: "sans_couverture",
      message: "Ce candidat n'a pas de couverture téléchargeable" };
  }
  let transports;
  let controle = null;
  let surProgres = null;
  if (typeof options === "function") {
    const httpGet = options;
    transports = [{ nom: "injecte", libelle: "Transport injecté",
      get: async (url) => {
        const rep = await httpGet(url);
        return rep || { statut: 0, arrayBuffer: null };
      } }];
  } else {
    const opts = options || {};
    transports = opts.transports || transportsCouvertureDefaut();
    controle = opts.controle || null;
    surProgres = opts.surProgres || null;
  }
  const debut = Date.now();
  const echecsParUrl = urls.map(() => []);
  let attenteLongue = false;
  const progres = (etape, transport, variante, octets, total) => {
    if (!surProgres) return;
    try {
      surProgres({ etape, transport: transport.nom,
        libelle: transport.libelle, variante,
        variantes: urls.length, octets: octets || 0,
        total: total || null,
        secondes: Math.round((Date.now() - debut) / 100) / 10 });
    } catch (e) { /* la progression ne bloque jamais */ }
  };
  for (let i = 0; i < urls.length; i++) {
    for (const transport of transports) {
      if (controle && controle.annule) {
        return { ok: false, code: "annule",
          message: "Téléchargement annulé" };
      }
      progres(i === 0 && transport === transports[0]
        ? "debut" : "repli", transport, i + 1, 0, null);
      const debutEssai = Date.now();
      let rep;
      try {
        rep = await transport.get(urls[i], {
          controle,
          surOctets: (octets, total) =>
            progres("octets", transport, i + 1, octets, total),
        });
      } catch (e) {
        if (erreurAnnulee(e, controle)) {
          return { ok: false, code: "annule",
            message: "Téléchargement annulé" };
        }
        const texte = String(e && e.message ? e.message : e);
        if (/timed out|timeout/i.test(texte) ||
            Date.now() - debutEssai > 20000) {
          attenteLongue = true;
          echecsParUrl[i].push("source_lente");
        } else {
          echecsParUrl[i].push("reseau");
        }
        continue;
      }
      if (controle && controle.annule) {
        return { ok: false, code: "annule",
          message: "Téléchargement annulé" };
      }
      if (!rep || rep.statut === 0) {
        if (Date.now() - debutEssai > 20000) {
          attenteLongue = true;
          echecsParUrl[i].push("source_lente");
        } else {
          echecsParUrl[i].push("reseau");
        }
        continue;
      }
      if (rep.statut === 404) {
        echecsParUrl[i].push("introuvable");
        continue;
      }
      if (rep.statut !== 200) {
        echecsParUrl[i].push("reseau");
        continue;
      }
      progres("verification", transport, i + 1,
        rep.arrayBuffer ? rep.arrayBuffer.byteLength : 0, null);
      const image = verifierImageCouverture(rep.arrayBuffer);
      if (!image) {
        echecsParUrl[i].push("illisible");
        continue;
      }
      if (image.largeur && image.hauteur &&
          (image.largeur < 50 || image.hauteur < 50)) {
        echecsParUrl[i].push("trop_petite");
        continue;
      }
      return { ok: true, b64: base64DeArrayBuffer(rep.arrayBuffer),
        image, url: urls[i], transport: transport.nom,
        secondes: Math.round((Date.now() - debut) / 100) / 10 };
    }
  }
  const secondes = Math.round((Date.now() - debut) / 100) / 10;
  /* Un 404 définitif sur une URL écrase les échecs réseau
     des autres transports pour la même URL, le transport
     image ne sait pas distinguer 404 et panne. Sans ça, le
     cas du 23 décembre 2026, 404 partout, finissait en échec
     réseau trompeur. */
  const echecs = echecsParUrl.flatMap((liste) =>
    liste.includes("introuvable") ? ["introuvable"] : liste);
  if (echecs.includes("trop_petite") &&
      !echecs.includes("reseau") &&
      !echecs.includes("source_lente")) {
    return { ok: false, code: "trop_petite", secondes,
      message: manuelle
        ? "Cette adresse donne une image trop petite, " +
          "essaie une plus grande version de l'image"
        : "Couverture trop petite ou placeholder, " +
          "choisis une autre édition" };
  }
  if (echecs.includes("illisible") &&
      !echecs.includes("reseau") &&
      !echecs.includes("source_lente")) {
    return { ok: false, code: "illisible", secondes,
      message: manuelle
        ? "Cette adresse ne donne pas une image lisible, " +
          "c'est peut-être la page du livre plutôt que " +
          "l'image elle-même"
        : "Couverture illisible, choisis une autre édition" };
  }
  if (attenteLongue || secondes >= 20) {
    return { ok: false, code: "source_lente", secondes,
      message: "La source des couvertures répond trop " +
        "lentement après " + Math.round(secondes) + " s" };
  }
  if (echecs.length &&
      echecs.every((c) => c === "introuvable")) {
    return { ok: false, code: "introuvable", secondes,
      message: manuelle
        ? "Cette adresse répond 404, l'image n'y est plus"
        : "Aucune couverture chez Open Library pour " +
          "cette édition (404), choisis une autre édition" };
  }
  return { ok: false, code: "reseau", secondes,
    message: manuelle
      ? "Impossible de joindre cette adresse depuis " +
        "Obsidian, le site bloque peut-être l'accès direct"
      : "Échec réseau immédiat sur tous les transports" };
}

function base64DeArrayBuffer(arrayBuffer) {
  const octets = new Uint8Array(arrayBuffer);
  let binaire = "";
  const pas = 0x8000;
  for (let i = 0; i < octets.length; i += pas) {
    binaire += String.fromCharCode(...octets.subarray(i, i + pas));
  }
  return btoa(binaire);
}

/* ---------- Vue ---------- */


/*
 * Export de la tier list. Le PNG est généré dans l'iframe, mais le
 * partage se fait ici, dans le document principal d'Obsidian :
 * l'iframe sandboxée d'origine opaque n'a pas droit au Web Share,
 * et l'activation transitoire du geste expire pendant la
 * génération canvas. Deux touchers donc : Exporter dans la page,
 * puis Partager ici, appel synchrone sans await avant share().
 * Replis explicites, jamais en silence : copier l'image, copier le
 * texte, ou sauvegarder dans explorateur/exports du vault.
 */
class ModaleExport extends Modal {
  constructor(app, plugin, fichier, markdown) {
    super(app);
    this.plugin = plugin;
    this.fichier = fichier;
    this.markdown = markdown || "";
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Tier list prête" });
    const url = URL.createObjectURL(this.fichier);
    this.urlApercu = url;
    const apercu = contentEl.createEl("img", {
      attr: { src: url, alt: "Aperçu de la tier list" },
    });
    apercu.style.cssText =
      "display:block;width:100%;max-height:46vh;object-fit:contain;" +
      "border-radius:12px;margin:10px 0";
    const statut = contentEl.createEl("p", {
      text: "Partager l'envoie vers Photos, Fichiers, Messages " +
        "ou l'app de ton choix.",
    });
    const rangee = contentEl.createDiv();
    rangee.style.cssText =
      "display:flex;flex-wrap:wrap;gap:8px;margin-top:12px";
    const bouton = (libelle, action, principal) => {
      const b = rangee.createEl("button", { text: libelle });
      if (principal) b.classList.add("mod-cta");
      b.addEventListener("click", action);
      return b;
    };
    const fichier = this.fichier;
    const peutPartager = Boolean(navigator.canShare &&
      navigator.canShare({ files: [fichier] }));
    if (peutPartager) {
      bouton("Partager", () => {
        /* Synchrone, geste frais, fichier seul sans texte ni url
           pour que iOS offre Save Image et Save to Files. */
        navigator.share({ files: [fichier] }).then(() => {
          statut.setText("Image partagée.");
        }).catch((err) => {
          if (err && err.name === "AbortError") return;
          statut.setText("Partage refusé par le webview, " +
            "essaie Copier l'image ou le vault.");
        });
      }, true);
    } else {
      statut.setText("Le partage de fichier n'est pas offert " +
        "par ce webview. Copie l'image, ou sauvegarde-la dans " +
        "le vault puis partage-la depuis Fichiers.");
    }
    bouton("Copier l'image", async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem(
          { "image/png": fichier })]);
        statut.setText("Image copiée, prête à coller.");
      } catch (e) {
        statut.setText("Copie d'image refusée ici, " +
          "essaie le vault.");
      }
    });
    if (this.markdown) {
      bouton("Copier le texte", async () => {
        try {
          await navigator.clipboard.writeText(this.markdown);
          statut.setText("Texte copié, prêt à coller.");
        } catch (e) {
          statut.setText("Copie de texte refusée ici.");
        }
      });
    }
    bouton("Sauvegarder dans le vault", async () => {
      try {
        const chemin = await this.plugin.sauverExportVault(fichier);
        statut.setText("Sauvegardée dans le vault : " + chemin);
        new Notice("Tier list sauvegardée : " + chemin);
      } catch (e) {
        statut.setText("Sauvegarde impossible : " +
          (e && e.message ? e.message : e));
      }
    });
  }

  onClose() {
    if (this.urlApercu) URL.revokeObjectURL(this.urlApercu);
    this.contentEl.empty();
  }
}

class ExplorateurView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.iframe = null;
    this.detailOuvert = null;
    this.panneauOuvert = false;
    this.geometrieHaut = calculerGeometrieHaut(null);
    this.dernierHtml = null;
    this.suspendreRafraichissement = false;
    this.telechargements = new Map();
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Explorateur de lectures"; }
  getIcon() { return "book-open"; }

  onPaneMenu(menu) {
    this.plugin.remplirMenuExplorateur(menu, this.leaf);
  }

  async onOpen() {
    /* Pas d'addAction Git/X : en 1.16, Obsidian les affiche
       dans sa pilule native du haut, en double de nos boutons
       en verre, et le X natif intercepte le tap destine au
       notre (video du 26 dec. 2026). Les commandes restent
       disponibles et ajoutables a la barre native par
       l'utilisateur, le menu Plus d'options les porte aussi. */
    const conteneur = this.contentEl;
    conteneur.empty();
    conteneur.addClass("explorateur-lectures-vue");
    this.iframe = conteneur.createEl("iframe", {
      cls: "explorateur-lectures-cadre",
      attr: { sandbox: "allow-scripts", title: "Explorateur de lectures" },
    });
    const win = winDe(conteneur);
    this.registerDomEvent(win, "message", (e) => this.surMessage(e));
    this.registerDomEvent(win, "resize", () => {
      this.appliquerGeometrieHaut();
      this.envoyerGeometrie();
      this.envoyerGeometrieClavier("resize-parent");
    });
    /* Le parent voit le clavier, l'iframe non, v0.4.8. */
    if (win.visualViewport) {
      const surViewportParent = () =>
        this.envoyerGeometrieClavier("viewport-parent");
      this.registerDomEvent(win.visualViewport, "resize",
        surViewportParent);
      this.registerDomEvent(win.visualViewport, "scroll",
        surViewportParent);
    }
    const feuille = conteneur.closest(".workspace-leaf");
    if (feuille) feuille.classList.add("explorateur-feuille");
    this.plugin.majChrome();
    this.appliquerGeometrieHaut();
    await this.maj(true);
    this.plugin.majChrome();
  }

  async onClose() {
    this.panneauOuvert = false;
    this.plugin.majPanneauOuvert();
    if (this.iframe) {
      this.iframe.classList.remove("explorateur-retro-plein");
    }
    const feuille = this.contentEl.closest(".workspace-leaf");
    if (feuille) feuille.classList.remove("explorateur-feuille");
    docDe(this.contentEl).body.classList.remove(CLASSE_ACTIF);
    docDe(this.contentEl).body.classList.remove(CLASSE_PANNEAU_OUVERT);
    this.plugin.restaurerNavigationNative();
    this.plugin.majChrome();
  }

  async maj(force) {
    if (!this.iframe) return;
    const donnees = await this.plugin.lireDonnees();
    const html = construireHtml(
      donnees, this.plugin.settings.ecriture, this.detailOuvert,
      this.plugin.settings.hauteurClavier,
      this.plugin.settings.clavierAppris);
    if (!force && html === this.dernierHtml) return;
    this.dernierHtml = html;
    this.iframe.srcdoc = html;
    this.plugin.majChrome();
  }

  /* Géométrie réelle du haut, mesurée dans le DOM : haut de la
     vue, bas de l'en-tête Obsidian et zone sûre. L'iframe
     remonte de tout le haut de la vue, jusqu'en haut de
     l'écran (styles.css), et les éléments collants du haut se
     placent depuis le bas réel de l'en-tête, comme la
     navigation du bas. Voir calculerGeometrieHaut. */
  appliquerGeometrieHaut() {
    const feuille = this.contentEl.closest(".workspace-leaf");
    const entete = feuille && feuille.querySelector(".view-header");
    const doc = docDe(this.contentEl);
    const sonde = doc.createElement("div");
    sonde.style.cssText = "position:fixed;top:0;left:0;width:0;" +
      "visibility:hidden;pointer-events:none;" +
      "padding-top:var(--safe-area-inset-top," +
      "env(safe-area-inset-top, 0px));" +
      "padding-bottom:var(--safe-area-inset-bottom," +
      "env(safe-area-inset-bottom, 0px));" +
      "margin-top:var(--native-header-inset, 0px);" +
      "margin-bottom:var(--navbar-height, 0px);" +
      "height:var(--mobile-toolbar-height, 0px)";
    doc.body.appendChild(sonde);
    const styleSonde = winDe(this.contentEl).getComputedStyle(sonde);
    const zoneSure = parseFloat(styleSonde.paddingTop) || 0;
    const zoneSureBas = parseFloat(styleSonde.paddingBottom) || 0;
    const insetHautNatif = parseFloat(styleSonde.marginTop) || 0;
    const hauteurBarreNative = Math.max(
      parseFloat(styleSonde.marginBottom) || 0,
      parseFloat(styleSonde.height) || 0);
    const styleTheme = winDe(this.contentEl).getComputedStyle(doc.body);
    this.variablesTheme = {};
    for (const [cle, variable] of [
        ["background-primary", "--background-primary"],
        ["text-normal", "--text-normal"],
        ["interactive-accent", "--interactive-accent"],
        ["modal-background", "--modal-background"]]) {
      const valeur = styleTheme.getPropertyValue(variable).trim();
      if (valeur) this.variablesTheme[cle] = valeur;
    }
    sonde.remove();
    const rectEntete = entete ? entete.getBoundingClientRect() : null;
    const groupeGauche = entete && entete.querySelector(
      ".view-header-left");
    const groupeDroite = entete && entete.querySelector(
      ".view-actions");
    this.geometrieHaut = calculerGeometrieHaut({
      hautVue: this.contentEl.getBoundingClientRect().top,
      hautEntete: rectEntete ? rectEntete.top : null,
      basEntete: rectEntete ? rectEntete.bottom : null,
      gaucheEntete: groupeGauche
        ? groupeGauche.getBoundingClientRect().right : null,
      droiteEntete: groupeDroite
        ? groupeDroite.getBoundingClientRect().left : null,
      zoneSure, zoneSureBas, insetHautNatif, hauteurBarreNative,
      chromeNative: doc.body.classList
        .contains("has-native-chrome"),
      navNativeMasquee: this.plugin.navigationNativeMasquee(),
    });
    if (feuille) {
      feuille.style.setProperty("--decalage-haut-obsidian",
        this.geometrieHaut.decalage + "px");
    }
    return this.geometrieHaut;
  }

  envoyerGeometrie() {
    this.repondre({ type: "explorateur:geometrie",
      hautEntete: this.geometrieHaut.hautEntete,
      basEntete: this.geometrieHaut.basEntete,
      gaucheEntete: this.geometrieHaut.gaucheEntete,
      droiteEntete: this.geometrieHaut.droiteEntete,
      zoneSureHaut: this.geometrieHaut.zoneSure,
      zoneSureBas: this.geometrieHaut.zoneSureBas,
      insetBasNatif: this.geometrieHaut.insetBasNatif,
      navNativeMasquee: this.geometrieHaut.navNativeMasquee,
      navNativeBloquante: Boolean(this.plugin.navNativeBloquante),
      chromeNative: this.geometrieHaut.chromeNative,
      variablesTheme: this.variablesTheme || {} });
  }

  /* Géométrie clavier du document principal transmise à
     l'iframe, valeurs brutes pour le diagnostic. Le pont
     calcule la levée de sa barre, le parent ne devine rien. */
  geometrieClavierParent() {
    const rect = this.iframe
      ? this.iframe.getBoundingClientRect() : null;
    const win = winDe(this.contentEl);
    const vv = win.visualViewport;
    return calculerGeometrieClavier({
      innerHeight: win.innerHeight,
      innerWidth: win.innerWidth,
      vvHeight: vv ? vv.height : null,
      vvOffsetTop: vv ? vv.offsetTop : null,
      vvScale: vv ? vv.scale : null,
      iframeTop: rect ? rect.top : null,
      iframeBottom: rect ? rect.bottom : null,
    });
  }

  envoyerGeometrieClavier(raison) {
    const geometrie = this.geometrieClavierParent();
    const signature = [geometrie.innerH, geometrie.vvH,
      geometrie.vvOffsetTop, geometrie.iframeTop,
      geometrie.iframeBottom].join("/");
    if (signature === this.derniereGeometrieClavier) return;
    this.derniereGeometrieClavier = signature;
    this.repondre({ type: "explorateur:geometrie-clavier",
      raison, geometrie });
  }

  /* Pendant l'animation du clavier, sonder la géométrie du
     parent image par image, environ une seconde. Les envois
     identiques sont filtrés par signature. */
  sonderGeometrieClavier() {
    if (this.sondageClavier) return;
    const debut = performance.now();
    const pas = () => {
      this.envoyerGeometrieClavier("sondage");
      if (performance.now() - debut < 1000) {
        this.sondageClavier = winDe(this.contentEl).requestAnimationFrame(pas);
      } else {
        this.sondageClavier = null;
      }
    };
    this.sondageClavier = winDe(this.contentEl).requestAnimationFrame(pas);
  }

  repondre(message) {
    if (this.iframe && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage(message, "*");
    }
  }

  /* Progression et annulation d'un telechargement de
     couverture, par id de requete du pont. */
  optionsTelechargement(id) {
    const controle = creerControleTelechargement();
    this.telechargements.set(id, controle);
    return {
      controle,
      surProgres: (progres) => this.repondre({
        type: "explorateur:telechargement-progres",
        id, ...progres,
      }),
      terminer: () => this.telechargements.delete(id),
    };
  }

  async surMessage(e) {
    if (!this.iframe || e.source !== this.iframe.contentWindow) return;
    const data = e.data || {};
    if (data.type === "explorateur:pret") {
      this.appliquerGeometrieHaut();
      this.envoyerGeometrie();
      this.repondre({ type: "explorateur:detail-etat",
        fichier: this.detailOuvert || null });
      this.derniereGeometrieClavier = null;
      this.envoyerGeometrieClavier("pret");
    } else if (data.type === "explorateur:clavier-focus") {
      this.envoyerGeometrieClavier("focus");
      this.sonderGeometrieClavier();
    } else if (data.type === "explorateur:clavier-blur") {
      this.sonderGeometrieClavier();
    } else if (data.type === "explorateur:retrospective") {
      /* Recap ouvert : l'iframe passe en plein ecran par-dessus
         l'en-tete et la barre du bas, le recap remplit tout
         l'espace sans bande grise. Ferme, geometrie normale. */
      if (this.iframe) {
        this.iframe.classList.toggle("explorateur-retro-plein",
          Boolean(data.ouverte));
      }
    } else if (data.type === "explorateur:hauteur-clavier") {
      /* Rétrécissement appris persisté entre sessions,
         amorce anticipée dès le focus, diagnostic
         exacte dès le focus, diagnostic horodaté discret
         visible dans les réglages. saveData direct, aucun
         rechargement de la vue. */
      if (data.appris && data.hauteur !== null &&
          data.hauteur !== undefined && data.hauteur >= 0) {
        this.plugin.settings.hauteurClavier =
          Math.min(430, Math.round(data.hauteur));
        this.plugin.settings.clavierAppris = true;
      }
      if (data.diagnostic) {
        this.plugin.settings.diagnosticClavier =
          String(data.diagnostic).slice(0, 2000);
      }
      await this.plugin.saveData(this.plugin.settings);
    } else if (data.type === "explorateur:detail") {
      this.detailOuvert = data.fichier || null;
      /* Fiche a position fixe, juste sous la zone sure : le
         plugin retire l'en-tete Obsidian pendant qu'elle est
         ouverte, voir majPanneauOuvert. */
      this.panneauOuvert = Boolean(data.fichier);
      this.plugin.majPanneauOuvert();
    } else if (data.type === "explorateur:fermer") {
      this.plugin.fermerExplorateur(this.leaf);
    } else if (data.type === "explorateur:panneau-droit-git") {
      this.plugin.ouvrirPanneauDroitGit();
    } else if (data.type === "explorateur:menu") {
      const rect = this.iframe.getBoundingClientRect();
      const menu = new Menu();
      if (typeof menu.setUseNativeMenu === "function") {
        try { menu.setUseNativeMenu(true); } catch (e) { /* natif par defaut. */ }
      }
      this.plugin.remplirMenuExplorateur(menu, this.leaf);
      menu.showAtPosition({
        x: rect.left + (Number(data.x) || 0),
        y: rect.top + (Number(data.y) || 0),
      }, docDe(this.contentEl));
    } else if (data.type === "explorateur:ouvrir-note") {
      /* Sortie native : nouvel onglet, explorateur intact dessous,
         curseur à la section quand elle est nommée. Écriture
         désactivée, ouverture en lecture seulement. Le retour
         exact et le clavier iOS restent à valider sur l'appareil. */
      const fichier = this.plugin.trouverFichier(data.fichier);
      if (fichier) {
        await this.plugin.ouvrirNoteNative(fichier, data.section || null,
          Boolean(data.edition) && this.plugin.settings.ecriture);
      } else {
        new Notice("Note introuvable dans le vault.");
      }
    } else if (data.type === "explorateur:ajouter-texte" ||
        data.type === "explorateur:annuler-ajout" ||
        data.type === "explorateur:editer-section" ||
        data.type === "explorateur:repondre-introspection" ||
        data.type === "explorateur:editer-champ") {
      /* Écriture depuis la fiche : le pont met la fiche à jour sur
         place, le rafraîchissement est suspendu puis le HTML de
         référence resynchronisé en silence, sans recharger,
         fiche et défilement préservés. */
      this.suspendreRafraichissement = true;
      try {
        let resultat;
        if (data.type === "explorateur:ajouter-texte") {
          resultat = await this.plugin.ajouterTexte(
            data.fichier, data.section, data.texte,
            Boolean(data.citation), data.instantane);
        } else if (data.type === "explorateur:annuler-ajout") {
          resultat = await this.plugin.annulerAjout(
            data.fichier, data.section, data.bloc);
        } else if (data.type === "explorateur:editer-section") {
          resultat = await this.plugin.editerSection(
            data.fichier, data.section, data.texte, data.instantane);
        } else if (data.type ===
            "explorateur:repondre-introspection") {
          resultat = await this.plugin.repondreIntrospection(
            data.fichier, data.texte, data.date, data.instantane);
        } else {
          resultat = await this.plugin.editerChamp(
            data.fichier, data.cle, data.valeur, data.instantane);
        }
        this.detailOuvert = data.fichier;
        this.repondre({ type: "explorateur:edition-resultat",
          id: data.id, ok: true, ...resultat });
        window.setTimeout(async () => {
          const donnees = await this.plugin.lireDonnees();
          this.dernierHtml = construireHtml(
            donnees, this.plugin.settings.ecriture, this.detailOuvert,
      this.plugin.settings.hauteurClavier,
      this.plugin.settings.clavierAppris);
          this.suspendreRafraichissement = false;
        }, 900);
      } catch (err) {
        this.suspendreRafraichissement = false;
        this.repondre({ type: "explorateur:edition-resultat",
          id: data.id, ok: false,
          code: err && err.code ? err.code : null,
          message: "Échec : " +
            (err && err.message ? err.message : err) });
      }
    } else if (data.type === "explorateur:creer-theme") {
      /* Creation d'une page Theories vide depuis l'autocomplete.
         Rafraichissement suspendu puis HTML de reference
         resynchronise en silence, brouillon et fiche preserves. */
      this.suspendreRafraichissement = true;
      try {
        const resultat = await this.plugin.creerTheme(data.nom);
        this.repondre({ type: "explorateur:theme-resultat",
          id: data.id, ...resultat });
        window.setTimeout(async () => {
          const donnees = await this.plugin.lireDonnees();
          this.dernierHtml = construireHtml(
            donnees, this.plugin.settings.ecriture, this.detailOuvert,
            this.plugin.settings.hauteurClavier,
            this.plugin.settings.clavierAppris);
          this.suspendreRafraichissement = false;
        }, 900);
      } catch (err) {
        this.suspendreRafraichissement = false;
        this.repondre({ type: "explorateur:theme-resultat",
          id: data.id, ok: false,
          message: "Échec : " +
            (err && err.message ? err.message : err) });
      }
    } else if (data.type === "explorateur:rechercher") {
      try {
        const requete = Object.assign({}, data.requete || {},
          { cleGoogleBooks: this.plugin.settings.cleGoogleBooks });
        const resultat = await chercherLivre(requete, null,
          (source, etat) => this.repondre({
            type: "explorateur:recherche-etat",
            id: data.id, source, etat,
          }));
        this.repondre({
          type: "explorateur:recherche-resultat",
          id: data.id, ok: true, resultat,
        });
      } catch (err) {
        this.repondre({
          type: "explorateur:recherche-resultat",
          id: data.id, ok: false,
          message: String(err && err.message ? err.message : err),
        });
      }
    } else if (data.type ===
        "explorateur:annuler-telechargement") {
      const controle = this.telechargements.get(data.id);
      if (controle) controle.annuler();
    } else if (data.type === "explorateur:creer-note") {
      try {
        const options = this.optionsTelechargement(data.id);
        let resultat;
        try {
          if (data.manuelle) options.manuelle = true;
          resultat = await this.plugin.creerNote(
            data.champs || {}, data.couvertureUrl || null,
            Boolean(data.confirmerDoublon), options);
        } finally {
          options.terminer();
        }
        if (resultat.ok) this.suspendreRafraichissement = true;
        this.repondre({
          type: "explorateur:creation-resultat",
          id: data.id, ...resultat,
        });
      } catch (err) {
        this.repondre({
          type: "explorateur:creation-resultat",
          id: data.id, ok: false,
          message: String(err && err.message ? err.message : err),
        });
      }
    } else if (data.type === "explorateur:changer-couverture") {
      /* Suspendre avant l'ecriture : le fichier .b64 modifie
         declencherait sinon un rechargement de l'iframe,
         fiche et defilement perdus. Le pont met a jour les
         images sur place, la fermeture resynchronise le HTML
         de reference sans recharger. */
      this.suspendreRafraichissement = true;
      try {
        const options = this.optionsTelechargement(data.id);
        let resultat;
        try {
          if (data.manuelle) options.manuelle = true;
          resultat = await this.plugin.changerCouverture(
            data.fichier, data.couvertureUrl || null,
            data.isbn13 || null, options);
        } finally {
          options.terminer();
        }
        if (!resultat.ok) this.suspendreRafraichissement = false;
        this.repondre({
          type: "explorateur:couverture-resultat",
          id: data.id, ...resultat,
        });
      } catch (err) {
        this.suspendreRafraichissement = false;
        this.repondre({
          type: "explorateur:couverture-resultat",
          id: data.id, ok: false,
          message: "Échec : " +
            (err && err.message ? err.message : err) +
            ", rien n'a été changé.",
        });
      }
    } else if (data.type === "explorateur:export-tierlist") {
      const fichier = new File([data.buf],
        data.nom || "tier-list-lectures.png", { type: "image/png" });
      new ModaleExport(this.app, this.plugin, fichier,
        data.markdown || "").open();
    } else if (data.type === "explorateur:ajout-ouvert") {
      this.panneauOuvert = true;
      this.plugin.majPanneauOuvert();
    } else if (data.type === "explorateur:ajout-ferme") {
      /* La fiche peut encore etre ouverte sous le panneau. */
      this.panneauOuvert = Boolean(this.detailOuvert);
      this.plugin.majPanneauOuvert();
      if (this.suspendreRafraichissement) {
        this.suspendreRafraichissement = false;
        if (data.couvertureChangee) {
          /* Couverture deja a jour sur place dans l'iframe :
             resynchroniser le HTML de reference en silence,
             sans recharger, fiche et defilement preserves. */
          const donnees = await this.plugin.lireDonnees();
          this.dernierHtml = construireHtml(
            donnees, this.plugin.settings.ecriture,
            this.detailOuvert,
            this.plugin.settings.hauteurClavier,
      this.plugin.settings.clavierAppris);
        } else {
          this.maj(true);
        }
      }
    }
  }
}

/* ---------- Plugin ---------- */

class ExplorateurPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAUTS, await this.loadData());
    this.cacheCouvertures = new Map();
    this.dernieresDonnees = null;
    this.minuteur = null;
    this.navMasqueeParNous = false;
    this.navMasquageEchoue = false;
    this.navReveleeParUtilisateur = false;
    this.navRemasquageMinuteur = null;
    this.navTentativesMasquage = [];
    this.observateurChromeNatif = null;

    this.registerView(VIEW_TYPE, (leaf) => new ExplorateurView(leaf, this));
    this.addRibbonIcon("book-open", "Ouvrir l'explorateur de lectures",
      () => this.activerVue());
    this.addCommand({
      id: "ouvrir",
      name: "Ouvrir l'explorateur de lectures",
      icon: "book-open",
      callback: () => this.activerVue(),
    });
    /* Les deux commandes a mettre dans la barre de navigation
       native, Reglages, Interface, Navigation, Ajouter une
       commande : fermer proprement, panneau de droite Git. */
    this.addCommand({
      id: "fermer",
      name: "Fermer l'explorateur",
      icon: "x",
      checkCallback: (verification) => {
        const feuilles = this.app.workspace.getLeavesOfType(VIEW_TYPE);
        if (!feuilles.length) return false;
        if (!verification) this.fermerExplorateur(feuilles[0]);
        return true;
      },
    });
    this.addCommand({
      id: "panneau-droit-git",
      name: "Panneau de droite, onglet Git",
      icon: "git-branch",
      callback: () => this.ouvrirPanneauDroitGit(),
    });
    this.addSettingTab(new ReglagesTab(this.app, this));

    const planifier = (fichier) => {
      if (fichier && fichier.path && fichier.path.endsWith(".b64")) {
        this.cacheCouvertures.delete(fichier.path);
      }
      this.planifierRafraichissement();
    };
    this.registerEvent(this.app.vault.on("modify", planifier));
    this.registerEvent(this.app.vault.on("create", planifier));
    this.registerEvent(this.app.vault.on("delete", planifier));
    this.registerEvent(this.app.vault.on("rename", planifier));
    this.registerEvent(this.app.metadataCache.on("changed", planifier));
    this.registerEvent(this.app.workspace.on("active-leaf-change",
      () => this.majChrome()));
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      for (const feuille of
          this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (feuille.view && feuille.view.appliquerGeometrieHaut) {
          feuille.view.appliquerGeometrieHaut();
          feuille.view.envoyerGeometrie();
        }
      }
      this.majChrome();
    }));
    this.restaurerNavigationNative();
    this.app.workspace.onLayoutReady(() => this.majChrome());
  }

  onunload() {
    this.retirerBarres();
  }

  vueActiveEstExplorateur() {
    const feuille = this.app.workspace.activeLeaf;
    return Boolean(feuille && feuille.view &&
      feuille.view.getViewType &&
      feuille.view.getViewType() === VIEW_TYPE);
  }

  /*
   * Chrome Obsidian fixe, nouvel UI flottant. Quand
   * l'explorateur est la feuille active, une classe sur body
   * masque toujours les boutons du bas d'Obsidian et le titre
   * de l'en-tete, styles.css, et garde les boutons du haut.
   * Aucune logique de defilement, rien ne monte ni descend.
   * Tout est restaure des que la feuille active change, que
   * la vue se ferme ou que le plugin se decharge. L'heure et
   * la batterie, barre de statut native, ne sont jamais
   * touchees.
   */
  documentPrincipal() {
    const feuille = this.app.workspace.activeLeaf;
    const element = feuille && feuille.view && feuille.view.contentEl;
    return docDe(element ||
      (this.app.workspace.containerEl || null));
  }

  panneauOuvert() {
    for (const feuille of
        this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (feuille.view && feuille.view.panneauOuvert) return true;
    }
    return false;
  }

  /* Fiche et ajout a position fixe, juste sous la zone sure.
     Pendant le panneau, l'en-tete Obsidian se retire en fondu
     pour ne pas recouvrir le X, geometrie inchangee. Les
     boutons du bas restent masques comme toujours ici. */
  majPanneauOuvert() {
    const actif = Boolean(this.vueActiveEstExplorateur() &&
      this.panneauOuvert());
    this.documentPrincipal().body.classList.toggle(CLASSE_PANNEAU_OUVERT, actif);
  }

  majChrome() {
    this.installerObservateurChromeNatif();
    this.majPanneauOuvert();
    const actif = this.vueActiveEstExplorateur();
    this.documentPrincipal().body.classList.toggle(CLASSE_ACTIF, actif);
    if (actif) this.masquerNavigationNative();
    else this.restaurerNavigationNative();
  }

  navigationNativeMasquee() {
    /* Etat reel seulement : un tap en haut peut reveler les
       boutons natifs apres notre masquage, l'ancien drapeau
       navMasqueeParNous ne doit pas garder un inset a zero. */
    return this.documentPrincipal().body.classList
      .contains("is-hidden-nav");
  }

  installerObservateurChromeNatif() {
    if (this.observateurChromeNatif) return;
    const doc = this.documentPrincipal();
    const win = winDe(doc.body);
    if (!win || typeof win.MutationObserver !== "function") return;
    this.observateurChromeNatif = new win.MutationObserver(() => {
      if (!this.vueActiveEstExplorateur()) return;
      if (this.navigationNativeMasquee()) {
        this.navMasqueeParNous = true;
        this.navReveleeParUtilisateur = false;
        this.navMasquageEchoue = false;
        this.annulerRemasquageNavigation();
        this.annulerDeplacementPilules();
      } else if (this.navMasqueeParNous ||
          this.navReveleeParUtilisateur) {
        /* Tap qui revele les boutons Obsidian : ils vivent a
           la meme hauteur que nos pilules du haut, y 62.
           Video du 26 dec. 2026 : le remasquage immediat de
           la v0.5.19 etait ignore pendant le toucher, la
           barre native restait plus d'une seconde. Pattern
           Dynamic Views : delai de deux frames, verification
           is-hidden-nav, reprises bornees, liberation a la
           sortie. En attendant, pilules deplacees tout de
           suite sous la zone native, cliquables au premier
           tap, aucun fenetre d'interception. */
        this.navReveleeParUtilisateur = true;
        this.navNativeBloquante = true;
        this.remasquerNavigationImmediate();
      } else {
        return;
      }
      this.envoyerGeometrieToutesVues();
    });
    this.observateurChromeNatif.observe(doc.body,
      { attributes: true, attributeFilter: ["class"] });
  }

  annulerRemasquageNavigation() {
    this.navGenerationMasquage =
      (this.navGenerationMasquage || 0) + 1;
    const win = winDe(this.documentPrincipal().body);
    for (const minuteur of this.navMinuteursMasquage || []) {
      win.clearTimeout(minuteur);
    }
    this.navMinuteursMasquage = [];
    this.navRemasquageMinuteur = null;
    this.navDeplacementMinuteur = null;
  }

  /*
   * Interruptions a ne pas combattre : modale, menu, tiroir
   * lateral ou clavier ouvert. On garde les pilules deplacees
   * et on re-verifie plus tard, seulement si la vue reste
   * active. holdNavigation et onScroll sont ecartes : le
   * premier suspend le masquage au defilement jusqu'au
   * prochain toucher, le second rendrait la main au
   * defilement natif, contraire a l'absence visee.
   */
  interruptionChromeNative() {
    const doc = this.documentPrincipal();
    if (doc.querySelector &&
        doc.querySelector(".modal-container, .menu, " +
          ".workspace-drawer.is-open")) return true;
    const win = winDe(doc.body);
    const vv = win && win.visualViewport;
    const clavier = Boolean(vv && win.innerHeight &&
      win.innerHeight - vv.height > 120);
    /* Fiche ouverte, le clavier n'est plus une interruption
       a respecter : Obsidian affiche alors son X natif rond
       au-dessus du clavier, a droite, exactement sur notre
       envoi (capture FC864DC2). Ce X ferme le clavier,
       bouton natif hors webview qu'aucun plugin ne peut
       retirer, hideNavigation ne vise que la navigation.
       On tente quand meme, et le chat l'integre a son
       coin, envoi empile au-dessus, fenetre pleine
       largeur, v0.5.26. */
    return clavier && !this.panneauOuvert();
  }

  planifierMasquageNavigation(delai, tentative) {
    const generation = this.navGenerationMasquage || 0;
    const win = winDe(this.documentPrincipal().body);
    const minuteur = win.setTimeout(() => {
      this.navMinuteursMasquage =
        (this.navMinuteursMasquage || [])
          .filter((m) => m !== minuteur);
      if (generation !== (this.navGenerationMasquage || 0)) return;
      this.executerMasquageNavigation(tentative || 0);
    }, Math.max(0, delai || 0));
    this.navMinuteursMasquage = this.navMinuteursMasquage || [];
    this.navMinuteursMasquage.push(minuteur);
    this.navRemasquageMinuteur = minuteur;
  }

  /*
   * Deux frames avant hideNavigation, comme Dynamic Views :
   * appeler pendant le toucher ou le changement de classe
   * coute un recalcul et peut etre ignore par Obsidian.
   */
  planifierMasquageDeuxFrames(tentative) {
    const generation = this.navGenerationMasquage || 0;
    const win = winDe(this.documentPrincipal().body);
    const partir = () => {
      if (generation !== (this.navGenerationMasquage || 0)) return;
      this.executerMasquageNavigation(tentative || 0);
    };
    if (win && typeof win.requestAnimationFrame === "function") {
      win.requestAnimationFrame(() =>
        win.requestAnimationFrame(partir));
    } else {
      this.planifierMasquageNavigation(32, tentative);
    }
  }

  remasquerNavigationImmediate() {
    this.navNativeBloquante = true;
    this.planifierMasquageDeuxFrames(0);
  }

  annulerDeplacementPilules() {
    this.navNativeBloquante = false;
  }

  /*
   * Obsidian 1.16, interface native hors webview : aucune API
   * publique pour masquer les boutons. Route interne
   * mobileNavbar.hideNavigation, feature detectee, seulement
   * quand notre vue est active, verifiee par is-hidden-nav.
   * Absence complete autant que possible : delai de deux
   * frames, verification, reprises a 250, 600 et 1200 ms si
   * Obsidian ignore l'appel pendant un toucher, plafond
   * anti-boucle, liberation des minuteurs a la sortie.
   * Restauration des que la vue n'est plus active, a la
   * fermeture et au dechargement.
   */
  masquerNavigationNative() {
    if (!this.vueActiveEstExplorateur()) return;
    if (!this.documentPrincipal().body.classList
        .contains("has-native-chrome")) return;
    if (this.navigationNativeMasquee()) {
      this.navMasqueeParNous = true;
      this.navReveleeParUtilisateur = false;
      this.navMasquageEchoue = false;
      this.annulerRemasquageNavigation();
      this.annulerDeplacementPilules();
      return;
    }
    this.navNativeBloquante = true;
    this.planifierMasquageDeuxFrames(0);
  }

  executerMasquageNavigation(tentative) {
    if (!this.vueActiveEstExplorateur()) return;
    if (!this.documentPrincipal().body.classList
        .contains("has-native-chrome")) return;
    if (this.navigationNativeMasquee()) {
      this.navMasqueeParNous = true;
      this.navReveleeParUtilisateur = false;
      this.navMasquageEchoue = false;
      this.annulerDeplacementPilules();
      this.envoyerGeometrieToutesVues();
      return;
    }
    if (this.interruptionChromeNative()) {
      this.navNativeBloquante = true;
      this.planifierMasquageNavigation(700, tentative);
      this.envoyerGeometrieToutesVues();
      return;
    }
    const maintenant = Date.now();
    this.navTentativesMasquage = (this.navTentativesMasquage || [])
      .filter((t) => maintenant - t < 10000);
    if (this.navTentativesMasquage.length >= 12) {
      this.navNativeBloquante = true;
      this.planifierMasquageNavigation(
        Math.max(250, 10000 - (maintenant -
          this.navTentativesMasquage[0])), 0);
      this.envoyerGeometrieToutesVues();
      return;
    }
    const barre = this.app.mobileNavbar;
    if (!barre || typeof barre.hideNavigation !== "function") {
      this.navMasquageEchoue = true;
      this.navNativeBloquante = true;
      this.envoyerGeometrieToutesVues();
      return;
    }
    this.navTentativesMasquage.push(maintenant);
    try {
      barre.hideNavigation();
    } catch (e) {
      this.navMasquageEchoue = true;
    }
    const generation = this.navGenerationMasquage || 0;
    const win = winDe(this.documentPrincipal().body);
    const minuteur = win.setTimeout(() => {
      this.navMinuteursMasquage =
        (this.navMinuteursMasquage || [])
          .filter((m) => m !== minuteur);
      if (generation !== (this.navGenerationMasquage || 0) ||
          !this.vueActiveEstExplorateur()) return;
      if (this.navigationNativeMasquee()) {
        this.navMasqueeParNous = true;
        this.navReveleeParUtilisateur = false;
        this.navMasquageEchoue = false;
        this.annulerDeplacementPilules();
      } else {
        this.navMasquageEchoue = true;
        this.navNativeBloquante = true;
        const delais = [250, 600, 1200];
        if (tentative < delais.length) {
          this.planifierMasquageNavigation(
            delais[tentative], tentative + 1);
        }
      }
      this.envoyerGeometrieToutesVues();
    }, 180);
    this.navMinuteursMasquage = this.navMinuteursMasquage || [];
    this.navMinuteursMasquage.push(minuteur);
    this.envoyerGeometrieToutesVues();
  }

  envoyerGeometrieToutesVues() {
    for (const feuille of
        this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (feuille.view && feuille.view.appliquerGeometrieHaut) {
        feuille.view.appliquerGeometrieHaut();
        feuille.view.envoyerGeometrie();
      }
    }
  }

  restaurerNavigationNative() {
    this.annulerRemasquageNavigation();
    this.annulerDeplacementPilules();
    this.navTentativesMasquage = [];
    this.navMasquageEchoue = false;
    this.navReveleeParUtilisateur = false;
    if (!this.navMasqueeParNous &&
        !this.navigationNativeMasquee()) return;
    this.navMasqueeParNous = false;
    const barre = this.app.mobileNavbar;
    try {
      if (barre && typeof barre.restoreNavigation === "function") {
        barre.restoreNavigation();
      }
    } catch (e) { /* API interne absente ou changée, rien à faire. */ }
  }

  /* Quitter proprement : detach de la feuille, onClose fait le
     menage et restaure la navigation native. Rouvrir par la
     commande Ouvrir l'explorateur de lectures. */
  fermerExplorateur(feuille) {
    const cible = feuille ||
      this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    this.restaurerNavigationNative();
    if (cible && typeof cible.detach === "function") cible.detach();
    this.majChrome();
  }

  remplirMenuExplorateur(menu, feuille) {
    menu.addItem((item) => item
      .setTitle("Fermer l'explorateur")
      .setIcon("x")
      .onClick(() => this.fermerExplorateur(feuille)));
    menu.addItem((item) => item
      .setTitle("Panneau de droite, onglet Git")
      .setIcon("git-branch")
      .onClick(() => this.ouvrirPanneauDroitGit()));
  }

  executerCommande(id) {
    try {
      const commandes = this.app.commands;
      if (commandes &&
          typeof commandes.executeCommandById === "function") {
        return Boolean(commandes.executeCommandById(id));
      }
    } catch (e) { /* commande absente ou renommee. */ }
    return false;
  }

  /*
   * Panneau de droite sur l'onglet Git : feuille Git existante
   * revelee si detectable, sinon commande du plugin Git si
   * presente, sinon bascule du panneau de droite. Tout est
   * feature detecte, aucun identifiant suppose obligatoire.
   */
  ouvrirPanneauDroitGit() {
    const espace = this.app.workspace;
    for (const type of ["git-view", "source-control",
        "obsidian-git-view"]) {
      const feuilles = espace.getLeavesOfType(type);
      if (feuilles.length) {
        const droite = espace.rightSplit;
        if (droite && typeof droite.expand === "function") {
          try { droite.expand(); } catch (e) { /* deja ouvert. */ }
        }
        espace.revealLeaf(feuilles[0]);
        return;
      }
    }
    for (const id of ["obsidian-git:open-git-view",
        "obsidian-git:open-view", "git:open-view"]) {
      if (this.executerCommande(id)) return;
    }
    const droite = espace.rightSplit;
    if (droite && typeof droite.expand === "function" &&
        droite.collapsed) {
      try { droite.expand(); return; } catch (e) { /* repli. */ }
    }
    if (this.executerCommande("app:toggle-right-sidebar")) return;
    if (droite && typeof droite.toggle === "function") {
      try { droite.toggle(); } catch (e) { /* rien de plus. */ }
    }
  }

  retirerBarres() {
    if (this.observateurChromeNatif) {
      this.observateurChromeNatif.disconnect();
      this.observateurChromeNatif = null;
    }
    this.restaurerNavigationNative();
    this.documentPrincipal().body.classList.remove(CLASSE_ACTIF);
    this.documentPrincipal().body.classList.remove(CLASSE_PANNEAU_OUVERT);
  }

  async activerVue() {
    const feuilles = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    if (feuilles.length) {
      this.app.workspace.revealLeaf(feuilles[0]);
      return;
    }
    const feuille = this.app.workspace.getLeaf(true);
    await feuille.setViewState({ type: VIEW_TYPE, active: true });
    this.app.workspace.revealLeaf(feuille);
  }

  planifierRafraichissement() {
    if (this.minuteur) window.clearTimeout(this.minuteur);
    this.minuteur = window.setTimeout(() => {
      this.minuteur = null;
      for (const feuille of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (feuille.view && feuille.view.maj &&
            !feuille.view.suspendreRafraichissement) {
          feuille.view.maj(false);
        }
      }
    }, 800);
  }

  dossierDe(fichier) {
    const parent = fichier.parent && fichier.parent.path;
    return !parent || parent === "/" ? "" : parent;
  }

  estLivre(frontmatter) {
    if (!frontmatter) return false;
    const tags = liste(frontmatter.tag).concat(liste(frontmatter.tags));
    if (tags.includes("livre")) return true;
    return Boolean(frontmatter.title && frontmatter.author);
  }

  async lireDonnees() {
    const fichiers = this.app.vault.getMarkdownFiles();
    const groupes = new Map();
    for (const fichier of fichiers) {
      const cache = this.app.metadataCache.getFileCache(fichier);
      const fm = cache && cache.frontmatter;
      if (!this.estLivre(fm)) continue;
      const dossier = this.dossierDe(fichier);
      if (!groupes.has(dossier)) groupes.set(dossier, []);
      groupes.get(dossier).push({ fichier, fm });
    }
    let dossier = (this.settings.dossierNotes || "").trim()
      .replace(/^\/+|\/+$/g, "");
    if (!groupes.has(dossier)) {
      dossier = "";
      let max = -1;
      for (const [nom, membres] of groupes) {
        if (membres.length > max) { max = membres.length; dossier = nom; }
      }
    }
    const membres = (groupes.get(dossier) || []).slice()
      .sort((x, y) => comparer(x.fichier.name, y.fichier.name));
    const prefixe = dossier ? dossier + "/" : "";

    const notes = [];
    const couvertures = new Map();
    const parFichier = new Map();
    for (const membre of membres) {
      const nom = membre.fichier.name;
      parFichier.set(nom, membre.fichier);
      const contenu = await this.app.vault.cachedRead(membre.fichier);
      notes.push({
        nom, frontmatter: membre.fm || {}, corps: extraireCorps(contenu),
      });
      const cheminCouverture = prefixe + "explorateur/couvertures/" +
        slugCouverture(nom) + ".b64";
      if (!this.cacheCouvertures.has(cheminCouverture)) {
        const f = this.app.vault.getAbstractFileByPath(cheminCouverture);
        let b64 = null;
        if (f) {
          const brut = (await this.app.vault.cachedRead(f))
            .replace(/\s+/g, "");
          b64 = /^[A-Za-z0-9+/]+={0,2}$/.test(brut) &&
              brut.length % 4 !== 1 ? brut : null;
        }
        this.cacheCouvertures.set(cheminCouverture, b64);
      }
      couvertures.set(nom, this.cacheCouvertures.get(cheminCouverture));
    }

    let pipeline = null;
    const fichierPipeline = this.app.vault.getAbstractFileByPath(
      prefixe + "explorateur/pipeline.json");
    if (fichierPipeline) {
      try {
        pipeline = normaliserPipeline(JSON.parse(
          await this.app.vault.cachedRead(fichierPipeline)));
      } catch (e) {
        pipeline = null;
      }
    }

    const livres = construireLivres(notes, couvertures);
    /* Themes lus dans le vault, jamais codes en dur : pages du
       dossier Theories a cote des notes, plus les wikiliens de
       themes deja presents dans les livres. Sert a
       l'autocomplete [[ et @ du pont. */
    const themes = new Set();
    for (const fichier of fichiers) {
      const chemin = fichier.path || "";
      if (chemin.startsWith(prefixe + "Théories/") &&
          chemin.endsWith(".md")) {
        themes.add(fichier.basename ||
          fichier.name.replace(/\.md$/, ""));
      }
    }
    for (const livre of livres) {
      for (const theme of livre.themes) themes.add(theme);
    }
    const donnees = {
      livres,
      themes: Array.from(themes).sort(comparer),
      citations: extraireCitations(livres),
      pipeline,
      dossier,
      parFichier,
    };
    this.dernieresDonnees = donnees;
    return donnees;
  }

  trouverFichier(nom) {
    if (this.dernieresDonnees &&
        this.dernieresDonnees.parFichier.has(nom)) {
      return this.dernieresDonnees.parFichier.get(nom);
    }
    return this.app.vault.getMarkdownFiles()
      .find((f) => f.name === nom) || null;
  }

  fichierEcriture(nom) {
    if (!this.settings.ecriture) {
      const erreur = new Error(
        "l'écriture est désactivée dans les réglages du plugin.");
      erreur.code = "ecriture_desactivee";
      throw erreur;
    }
    const fichier = this.trouverFichier(nom);
    if (!fichier) throw new Error("note introuvable.");
    return fichier;
  }

  /* Ajout seulement, relecture fraîche par vault.process. */
  async ajouterTexte(nom, section, texte, citation, instantane) {
    const fichier = this.fichierEcriture(nom);
    let resultat = null;
    await this.app.vault.process(fichier, (contenu) => {
      resultat = ajouterASection(contenu, section, texte, citation, instantane);
      return resultat.contenu;
    });
    return { bloc: resultat.bloc, section: resultat.section,
      creee: resultat.creee,
      message: section === "Contexte"
        ? "Intention enregistrée dans Contexte."
        : citation ? "Citation ajoutée." : "Impression ajoutée." };
  }

  async annulerAjout(nom, section, bloc) {
    const fichier = this.fichierEcriture(nom);
    await this.app.vault.process(fichier, (contenu) =>
      retirerBlocExact(contenu, section, bloc));
    return { section, message: "Ajout annulé." };
  }

  async editerSection(nom, section, texte, instantane) {
    const fichier = this.fichierEcriture(nom);
    await this.app.vault.process(fichier, (contenu) =>
      editerSectionGardee(contenu, section, texte, instantane));
    return { section, message: "Section enregistrée." };
  }

  async repondreIntrospection(nom, texte, date, instantane) {
    const fichier = this.fichierEcriture(nom);
    let resultat = null;
    await this.app.vault.process(fichier, (contenu) => {
      resultat = repondreIntrospectionGardee(
        contenu, texte, date, instantane);
      return resultat.contenu;
    });
    return { bloc: resultat.bloc, section: resultat.section,
      message: "Réponse enregistrée." };
  }

  async editerChamp(nom, cle, valeur, instantane) {
    const fichier = this.fichierEcriture(nom);
    if (cle === "rating_num" && valeur !== null &&
        valeur !== undefined &&
        (!Number.isInteger(valeur) || valeur < 0 || valeur > 10)) {
      throw new Error("note invalide.");
    }
    if (cle === "tier" && valeur !== null && valeur !== undefined &&
        valeur !== "" && !["S","A","B","C","D","F"].includes(valeur)) {
      throw new Error("tier invalide.");
    }
    if (cle === "recommandation" &&
        valeur !== null && valeur !== undefined && valeur !== "" &&
        valeur !== "grand-public" && valeur !== "fans") {
      throw new Error("recommandation invalide.");
    }
    if (cle === "relire" &&
        valeur !== null && valeur !== undefined && valeur !== "" &&
        valeur !== "oui") {
      throw new Error("valeur invalide, oui ou rien.");
    }
    if ((cle === "started" || cle === "finished") &&
        valeur !== null && valeur !== undefined && valeur !== "" &&
        !/^\d{4}-\d{2}-\d{2}$/.test(valeur)) {
      throw new Error("date invalide.");
    }
    await this.app.vault.process(fichier, (contenu) =>
      editerChampGarde(contenu, cle, valeur, instantane));
    return { cle, message: "Champ enregistré." };
  }

  /*
   * Sortie native : note Obsidian en nouvel onglet, mode édition
   * aperçu en direct si demandé et écriture activée, sinon
   * lecture. Curseur placé à la fin de la section nommée quand
   * elle existe. Hypothèses à valider sur iPhone : le focus
   * programmatique ouvre-t-il le clavier, et l'onglet explorateur
   * garde-t-il fiche et défilement intacts au retour.
   */
  async ouvrirNoteNative(fichier, section, edition) {
    const feuille = this.app.workspace.getLeaf(true);
    await feuille.openFile(fichier, {
      state: edition
        ? { mode: "source", source: false }
        : { mode: "preview" },
    });
    if (!section || !SECTIONS_EDITABLES.includes(section)) return;
    try {
      const contenu = await this.app.vault.cachedRead(fichier);
      const trouvee = sectionDansContenu(contenu, section);
      if (!trouvee) return;
      const avant = contenu.slice(0, trouvee.fin);
      const lignes = avant.split("\n");
      const ligne = lignes.length - 1;
      const vue = feuille.view;
      const editeur = vue && vue.editor;
      if (editeur && editeur.setCursor) {
        editeur.setCursor({ line: ligne, ch: 0 });
        if (editeur.scrollIntoView) {
          editeur.scrollIntoView(
            { from: { line: ligne, ch: 0 },
              to: { line: ligne, ch: 0 } }, true);
        }
        if (edition && editeur.focus) editeur.focus();
      }
    } catch (e) {
      /* Positionnement best effort, la note est ouverte. */
    }
  }

  /* Page de theme vide dans Theories, a cote des notes. Aucun
     contenu ecrit par le plugin : la consultation se fait par
     backlinks et paragraphes lies. Doublon accents et casse
     resolu vers le nom canonique existant, aucun ecrasement. */
  async creerTheme(brut) {
    if (!this.settings.ecriture) {
      return { ok: false, code: "ecriture_desactivee",
        message: "Écriture désactivée dans les réglages du plugin." };
    }
    const valide = validerNomTheme(brut);
    if (!valide.ok) return valide;
    const donnees = this.dernieresDonnees || await this.lireDonnees();
    const existant = themeExistant(valide.nom, donnees.themes || []);
    if (existant) {
      return { ok: true, theme: existant, cree: false,
        message: "Thème déjà présent : " + existant };
    }
    const prefixe = donnees.dossier ? donnees.dossier + "/" : "";
    const dossierThemes = prefixe + "Théories";
    const chemin = dossierThemes + "/" + valide.nom + ".md";
    if (this.app.vault.getAbstractFileByPath(chemin)) {
      return { ok: true, theme: valide.nom, cree: false,
        message: "Thème déjà présent : " + valide.nom };
    }
    if (!this.app.vault.getAbstractFileByPath(dossierThemes)) {
      await this.app.vault.createFolder(dossierThemes);
    }
    await this.app.vault.create(chemin, "");
    if (!donnees.themes.includes(valide.nom)) {
      donnees.themes.push(valide.nom);
      donnees.themes.sort(comparer);
    }
    return { ok: true, theme: valide.nom, cree: true,
      message: "Thème créé : " + valide.nom };
  }

  /*
   * Création d'une note depuis l'écran d'ajout. Même prudence que
   * l'édition chirurgicale : écriture désactivée, refus clair,
   * aucun écrasement, conflit de nom refusé proprement, doublon
   * probable signalé avant création sauf confirmation explicite.
   * La couverture est téléchargée et vérifiée avant l'écriture,
   * mais son échec n'empêche jamais la note, tuile neutre.
   */
  async creerNote(champs, couvertureUrl, confirmerDoublon,
      optionsTelechargement) {
    if (!this.settings.ecriture) {
      return { ok: false, code: "ecriture_desactivee",
        message: "L'écriture est désactivée dans les réglages du " +
          "plugin. Active-la pour créer la note." };
    }
    const titre = chaine(champs.titre);
    const auteurs = liste(champs.auteurs);
    if (!titre || !auteurs.length) {
      return { ok: false, code: "champs_manquants",
        message: "Titre et auteur sont requis pour créer la note." };
    }
    const nom = nomFichierNote(auteurs[0], titre);
    if (!nom) {
      return { ok: false, code: "nom_invalide",
        message: "Nom de fichier impossible avec ce titre et cet auteur." };
    }
    if (optionsTelechargement &&
        optionsTelechargement.manuelle && couvertureUrl) {
      const validee = validerUrlManuelle(couvertureUrl);
      if (!validee.ok) return validee;
      couvertureUrl = validee.url;
    }
    const donnees = await this.lireDonnees();
    const prefixe = donnees.dossier ? donnees.dossier + "/" : "";
    const chemin = prefixe + nom;
    if (this.app.vault.getAbstractFileByPath(chemin)) {
      return { ok: false, code: "conflit_nom", fichier: nom,
        message: "Une note porte déjà ce nom de fichier, rien n'a " +
          "été écrasé. Ouvre-la ou change le titre." };
    }
    const doublons = trouverDoublons(donnees.livres, champs);
    if (doublons.length && !confirmerDoublon) {
      return { ok: false, code: "doublon", doublons,
        message: "Doublon probable dans tes notes." };
    }
    const avertissements = [];
    let couvertureB64 = null;
    if (couvertureUrl) {
      const telechargee = await telechargerCouverture(
        couvertureUrl, champs.isbn13, optionsTelechargement);
      if (telechargee.ok) {
        couvertureB64 = telechargee.b64;
        const image = telechargee.image;
        if (image.largeur && image.hauteur &&
            Math.abs(image.largeur - image.hauteur) <=
              Math.max(image.largeur, image.hauteur) * 0.05 &&
            champs.source && champs.source !== "audio") {
          avertissements.push("Couverture carrée, souvent un " +
            "audiolivre, vérifie que c'est bien ton édition.");
        }
      } else {
        avertissements.push(telechargee.code === "annule"
          ? "Téléchargement de la couverture annulé, note " +
            "créée sans couverture, tuile neutre."
          : telechargee.message +
            ", note créée sans couverture, tuile neutre.");
      }
    }
    await this.app.vault.create(chemin, contenuNouvelleNote(champs));
    if (couvertureB64) {
      try {
        const dossierCouvertures = prefixe + "explorateur/couvertures";
        if (!this.app.vault.getAbstractFileByPath(dossierCouvertures)) {
          await this.app.vault.createFolder(dossierCouvertures);
        }
        const cheminCouverture = dossierCouvertures + "/" +
          slugCouverture(nom) + ".b64";
        if (!this.app.vault.getAbstractFileByPath(cheminCouverture)) {
          await this.app.vault.create(cheminCouverture, couvertureB64);
        }
        this.cacheCouvertures.delete(cheminCouverture);
      } catch (e) {
        avertissements.push("Note créée, mais la couverture n'a pas " +
          "pu être rangée dans le vault.");
      }
    }
    return { ok: true, fichier: nom, avertissements,
      message: "Note créée : " + nom };
  }

  /*
   * Changer la couverture d'un livre depuis sa fiche. Seul le
   * fichier base64 dans explorateur/couvertures, sous le meme
   * slug, est ecrit ou remplace : la note n'est jamais touchee.
   * Telechargement et verification de l'image avant toute
   * ecriture, refus propre sans rien changer si ca echoue.
   */
  async changerCouverture(nom, couvertureUrl, isbn13,
      optionsTelechargement) {
    if (!this.settings.ecriture) {
      return { ok: false, code: "ecriture_desactivee",
        message: "L'écriture est désactivée dans les réglages du " +
          "plugin. Active-la pour changer la couverture." };
    }
    const fichier = this.trouverFichier(nom);
    if (!fichier) {
      return { ok: false, code: "note_introuvable",
        message: "Note introuvable, rien n'a été changé." };
    }
    if (!couvertureUrl) {
      return { ok: false, code: "sans_couverture",
        message: "Ce candidat n'a pas de couverture " +
          "téléchargeable, rien n'a été changé." };
    }
    if (optionsTelechargement &&
        optionsTelechargement.manuelle) {
      const validee = validerUrlManuelle(couvertureUrl);
      if (!validee.ok) {
        return { ok: false, code: validee.code,
          message: validee.message +
            " Rien n'a été changé." };
      }
      couvertureUrl = validee.url;
    }
    const telechargee = await telechargerCouverture(
      couvertureUrl, isbn13, optionsTelechargement);
    if (!telechargee.ok) {
      return { ok: false, code: telechargee.code,
        message: telechargee.message +
          (telechargee.code === "injoignable"
            ? ", rien n'a été changé. Réessaie dans un instant."
            : ", rien n'a été changé.") };
    }
    const couvertureB64 = telechargee.b64;
    const dossier = this.dossierDe(fichier);
    const prefixe = dossier ? dossier + "/" : "";
    const dossierCouvertures = prefixe + "explorateur/couvertures";
    if (!this.app.vault.getAbstractFileByPath(dossierCouvertures)) {
      await this.app.vault.createFolder(dossierCouvertures);
    }
    const cheminCouverture = dossierCouvertures + "/" +
      slugCouverture(fichier.name) + ".b64";
    const existant =
      this.app.vault.getAbstractFileByPath(cheminCouverture);
    if (existant) {
      await this.app.vault.modify(existant, couvertureB64);
    } else {
      await this.app.vault.create(cheminCouverture, couvertureB64);
    }
    this.cacheCouvertures.set(cheminCouverture, couvertureB64);
    return { ok: true, fichier: fichier.name, couvertureB64,
      message: "Couverture remplacée." };
  }

  /* Repli explicite de l'export, seulement sur choix dans la
     modale : explorateur/exports dans le dossier des notes. */
  async sauverExportVault(fichier) {
    const donnees = this.dernieresDonnees ||
      await this.lireDonnees();
    const prefixe = donnees.dossier ? donnees.dossier + "/" : "";
    const dossier = prefixe + "explorateur/exports";
    if (!this.app.vault.getAbstractFileByPath(dossier)) {
      await this.app.vault.createFolder(dossier);
    }
    const chemin = dossier + "/" + fichier.name;
    const tampon = await fichier.arrayBuffer();
    const existant = this.app.vault.getAbstractFileByPath(chemin);
    if (existant) await this.app.vault.modifyBinary(existant, tampon);
    else await this.app.vault.createBinary(chemin, tampon);
    return chemin;
  }

  async sauverReglages() {
    await this.saveData(this.settings);
    this.majChrome();
    for (const feuille of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (feuille.view && feuille.view.maj) feuille.view.maj(true);
    }
  }
}

class ReglagesTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Activer l'écriture")
      .setDesc("Permet d'ajouter une impression ou une citation, " +
        "de corriger une section et de régler note et dates depuis " +
        "la fiche d'un livre. Désactivé par défaut : l'explorateur " +
        "reste en lecture seule.")
      .addToggle((bascule) => bascule
        .setValue(this.plugin.settings.ecriture)
        .onChange(async (valeur) => {
          this.plugin.settings.ecriture = valeur;
          await this.plugin.sauverReglages();
        }));
    new Setting(containerEl)
      .setName("Quitter et panneau Git")
      .setDesc("Deux commandes a ajouter a la barre de " +
        "navigation native, Reglages, Interface, Navigation, " +
        "Ajouter une commande : Fermer l'explorateur, qui " +
        "ferme proprement la vue et restaure les boutons " +
        "natifs, et Panneau de droite, onglet Git. Elles sont " +
        "aussi dans le menu Plus d'options de la vue. Git et X " +
        "ont en plus leur pilule visible dans le dock.");
    new Setting(containerEl)
      .setName("Diagnostic clavier")
      .setDesc("Rétrécissement clavier appris : " +
        (this.plugin.settings.clavierAppris
          ? this.plugin.settings.hauteurClavier + " px"
          : "pas encore apprise") +
        ". Dernière séquence mesurée sur cet appareil : " +
        (this.plugin.settings.diagnosticClavier ||
          "aucune pour le moment, touche le champ d'ajout " +
          "d'une fiche puis reviens ici."));
    new Setting(containerEl)
      .setName("Clé API Google Books (optionnelle)")
      .setDesc("Ajoute Google Books comme troisième source de " +
        "recherche et de couvertures, utile pour les éditions " +
        "françaises absentes d'Open Library. Ta clé personnelle, " +
        "stockée en clair dans les réglages du plugin dans le " +
        "vault, donc synchronisable, jamais dans le code. " +
        "Vide : BnF et Open " +
        "Library seulement, comme avant. Création gratuite : " +
        "console.cloud.google.com, nouveau projet, activer " +
        "Books API, Identifiants, Créer une clé API, restreindre " +
        "la clé à Books API, puis coller ici.")
      .addText((texte) => {
        texte.inputEl.type = "password";
        texte.setPlaceholder("Clé API Google Books")
          .setValue(this.plugin.settings.cleGoogleBooks || "")
          .onChange(async (valeur) => {
            this.plugin.settings.cleGoogleBooks = valeur.trim();
            await this.plugin.sauverReglages();
          });
      });
    new Setting(containerEl)
      .setName("Dossier des notes")
      .setDesc("Dossier du vault qui contient les notes de lecture. " +
        "Vide : détection automatique, le dossier avec le plus de " +
        "notes de livre gagne.")
      .addText((texte) => texte
        .setPlaceholder("Automatique")
        .setValue(this.plugin.settings.dossierNotes)
        .onChange(async (valeur) => {
          this.plugin.settings.dossierNotes = valeur;
          await this.plugin.sauverReglages();
        }));
  }
}

module.exports = ExplorateurPlugin;
module.exports._internes = {
  construireLivres,
  extraireCitations,
  appliquerEditionCorps,
  appliquerEditionFrontmatter,
  ajouterASection,
  retirerBlocExact,
  editerSectionGardee,
  repondreIntrospectionGardee,
  editerChampGarde,
  contenuSection,
  sectionDansContenu,
  construireHtml,
  normaliserPipeline,
  normaliserNomTheme,
  validerNomTheme,
  themeExistant,
  extraireCorps,
  slugCouverture,
  serieDe,
  calculerGeometrieHaut,
  calculerGeometrieClavier,
  cibleBarreClavier,
  formesIsbn,
  normaliserDate,
  normaliserLangue,
  parserNoticesBnf,
  bnfVersCandidat,
  fusionnerCandidats,
  classerCandidats,
  chercherLivre,
  googleVersCandidat,
  nomFichierNote,
  trouverDoublons,
  contenuNouvelleNote,
  verifierImageCouverture,
  urlsCouverture,
  validerUrlManuelle,
  telechargerCouverture,
  creerControleTelechargement,
  transportsCouvertureDefaut,
  base64DeArrayBuffer,
  GABARIT,
};
