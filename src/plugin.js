"use strict";
/*
 * Explorateur de lectures, plugin Obsidian (prototype v0.1).
 *
 * Lit les notes de lecture directement dans le vault, reconstruit les
 * données au même format que le générateur HTML d'origine, et rend
 * l'interface existante dans une iframe srcdoc. Un pont postMessage
 * permet d'ouvrir la note d'un livre et, si l'écriture est activée dans
 * les réglages, de modifier sa note, ses dates et ses sections.
 *
 * Aucune donnée personnelle n'est embarquée : notes, couvertures et
 * couvertures sont lues dans le vault à l'exécution.
 * Ce fichier est généré par build.py, ne pas éditer main.js directement.
 */
const { Plugin, ItemView, PluginSettingTab, Setting, Notice } =
  require("obsidian");

const GABARIT = __GABARIT_JSON__;
const VIEW_TYPE = "explorateur-lectures-vue";
const DEFAUTS = { ecriture: false, dossierNotes: "", pleinEcran: true };
const CLASSE_BARRES_MASQUEES = "explorateur-barres-masquees";
const SECTIONS_EDITABLES = ["Impressions", "Good quotes", "Final note"];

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
      etiquettes: liste(b.fm.rating_txt),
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
 * dont la valeur a réellement changé sont réécrits, rating_txt reste
 * une liste YAML, les dates restent des dates, et toutes les autres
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
 * champs : { rating_num, rating_txt, started, finished } tels que le
 * formulaire les envoie, rating_txt en texte séparé par des virgules.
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
  const etiquettes = champs.rating_txt === null ||
      champs.rating_txt === undefined
    ? []
    : String(champs.rating_txt).split(",")
        .map((v) => v.trim()).filter(Boolean);
  const demandes = [
    ["rating_num",
      champs.rating_num === undefined ? null : champs.rating_num,
      (actuel) => entier(actuel)],
    ["rating_txt", etiquettes, (actuel) => liste(actuel)],
    ["started", champs.started || null, (actuel) => chaine(actuel)],
    ["finished", champs.finished || null, (actuel) => chaine(actuel)],
  ];
  const { lignes, fermeture, finLigne } = decoupe;
  const remplacements = [];
  for (const [cle, nouvelle, lireActuelle] of demandes) {
    const champ = existants.get(cle);
    const actuelle = champ ? lireActuelle(champ.valeur)
      : (cle === "rating_txt" ? [] : null);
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


/* ---------- Barres dynamiques selon le défilement ---------- */

/*
 * Comme les notes Obsidian : barres visibles en haut de la vue,
 * masquées quand on descend, réaffichées quand on remonte.
 * Hystérésis par accumulation : il faut descendre de 48 px de suite
 * (et être à plus de 120 px du haut) pour masquer, remonter de
 * 32 px de suite pour réafficher, et revenir à 80 px ou moins du
 * haut réaffiche toujours. Aucun refroidissement : depuis la
 * v0.1.4 le basculement ne déplace plus rien à l'écran, donc il
 * n'y a aucun saut de mise en page à absorber. Retourne vrai si
 * l'état a changé.
 */
const BARRES_HAUT_VISIBLE = 80;
const BARRES_HAUT_MASQUAGE = 120;
const BARRES_SEUIL_DESCENTE = 48;
const BARRES_SEUIL_MONTEE = 32;

function creerEtatBarres() {
  return { masquees: false, accumule: 0 };
}

function majEtatBarres(etat, haut, delta) {
  if (haut <= BARRES_HAUT_VISIBLE) {
    etat.accumule = 0;
    if (etat.masquees) {
      etat.masquees = false;
      return true;
    }
    return false;
  }
  if (!delta) return false;
  if ((delta > 0) !== (etat.accumule > 0)) etat.accumule = 0;
  etat.accumule += delta;
  if (!etat.masquees && haut > BARRES_HAUT_MASQUAGE &&
      etat.accumule >= BARRES_SEUIL_DESCENTE) {
    etat.masquees = true;
    etat.accumule = 0;
    return true;
  }
  if (etat.masquees && etat.accumule <= -BARRES_SEUIL_MONTEE) {
    etat.masquees = false;
    etat.accumule = 0;
    return true;
  }
  return false;
}

/* ---------- HTML de l'iframe ---------- */

function jsonPourScript(valeur) {
  return JSON.stringify(valeur).replace(/<\//g, "<\\/");
}

function construireHtml(donnees, ecriture, fichierOuvert) {
  return GABARIT
    .replace("__DONNEES__", jsonPourScript(donnees.livres))
    .replace("__CITATIONS__", jsonPourScript(donnees.citations))
    .replace("__PONT_ECRITURE__", ecriture ? "true" : "false")
    .replace("__PONT_OUVRIR__", jsonPourScript(fichierOuvert || null));
}

/* ---------- Vue ---------- */

class ExplorateurView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.iframe = null;
    this.detailOuvert = null;
    this.dernierHtml = null;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Explorateur de lectures"; }
  getIcon() { return "book-open"; }

  async onOpen() {
    const conteneur = this.contentEl;
    conteneur.empty();
    conteneur.addClass("explorateur-lectures-vue");
    this.iframe = conteneur.createEl("iframe", {
      cls: "explorateur-lectures-cadre",
      attr: { sandbox: "allow-scripts", title: "Explorateur de lectures" },
    });
    this.registerDomEvent(window, "message", (e) => this.surMessage(e));
    const feuille = conteneur.closest(".workspace-leaf");
    if (feuille) feuille.classList.add("explorateur-feuille");
    await this.maj(true);
    this.plugin.majBarres();
  }

  async onClose() {
    const feuille = this.contentEl.closest(".workspace-leaf");
    if (feuille) feuille.classList.remove("explorateur-feuille");
    this.plugin.reinitialiserBarres();
    this.plugin.majBarres();
  }

  async maj(force) {
    if (!this.iframe) return;
    const donnees = await this.plugin.lireDonnees();
    const html = construireHtml(
      donnees, this.plugin.settings.ecriture, this.detailOuvert);
    if (!force && html === this.dernierHtml) return;
    this.dernierHtml = html;
    this.plugin.reinitialiserBarres();
    this.iframe.srcdoc = html;
    this.plugin.majBarres();
  }

  repondre(message) {
    if (this.iframe && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage(message, "*");
    }
  }

  async surMessage(e) {
    if (!this.iframe || e.source !== this.iframe.contentWindow) return;
    const data = e.data || {};
    if (data.type === "explorateur:defilement") {
      this.plugin.surDefilement(data.haut, data.delta);
    } else if (data.type === "explorateur:defilement-reset") {
      this.plugin.etatBarres.accumule = 0;
    } else if (data.type === "explorateur:detail") {
      this.detailOuvert = data.fichier || null;
    } else if (data.type === "explorateur:ouvrir-note") {
      const fichier = this.plugin.trouverFichier(data.fichier);
      if (fichier) {
        await this.app.workspace.getLeaf(false).openFile(fichier);
      } else {
        new Notice("Note introuvable dans le vault.");
      }
    } else if (data.type === "explorateur:enregistrer") {
      try {
        await this.plugin.enregistrer(data.fichier, data.champs, data.sections);
        this.detailOuvert = data.fichier;
        this.repondre({
          type: "explorateur:resultat", ok: true,
          message: "Enregistré dans la note.",
        });
        window.setTimeout(() => { this.maj(true); }, 700);
      } catch (err) {
        this.repondre({
          type: "explorateur:resultat", ok: false,
          message: "Échec : " + (err && err.message ? err.message : err),
        });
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
    this.barresMasquees = false;
    this.etatBarres = creerEtatBarres();

    this.registerView(VIEW_TYPE, (leaf) => new ExplorateurView(leaf, this));
    this.addRibbonIcon("book-open", "Ouvrir l'explorateur de lectures",
      () => this.activerVue());
    this.addCommand({
      id: "ouvrir",
      name: "Ouvrir l'explorateur de lectures",
      callback: () => this.activerVue(),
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
      () => this.majBarres()));
    this.registerEvent(this.app.workspace.on("layout-change",
      () => this.majBarres()));
    this.restaurerNavigationNative();
    this.app.workspace.onLayoutReady(() => this.majBarres());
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
   * Barres dynamiques, stabilité d'abord. Le pont dans l'iframe
   * rapporte le défilement, la machine à états décide, et une
   * classe sur body fait fondre l'en-tête de la feuille et la
   * barre de navigation mobile en CSS seulement (styles.css).
   * L'iframe garde une géométrie constante en tout temps, aucun
   * redimensionnement, aucun décalage, donc aucun flash et aucun
   * saut au basculement. On n'appelle plus l'API interne de
   * masquage de la navigation : sur iPhone elle masquait aussi
   * la barre de statut iOS, heure et batterie comprises. La
   * barre de statut reste visible, sur le fond anthracite de
   * l'interface, et le contenu utile reste sous la zone sûre
   * grâce au padding interne constant de l'iframe (bridge.css).
   * Tout est restauré dès que la feuille active change, que la
   * vue se ferme, que le réglage est coupé ou que le plugin se
   * décharge. En haut de la vue, barres toujours visibles, donc
   * jamais prisonnier.
   */
  surDefilement(haut, delta) {
    if (!this.settings || !this.settings.pleinEcran) return;
    if (!this.vueActiveEstExplorateur()) return;
    const change = majEtatBarres(
      this.etatBarres, Number(haut) || 0, Number(delta) || 0);
    if (change) this.majBarres();
  }

  reinitialiserBarres() {
    this.etatBarres = creerEtatBarres();
  }

  majBarres() {
    const chezNous = this.vueActiveEstExplorateur();
    if (!chezNous) this.reinitialiserBarres();
    const actif = Boolean(this.settings && this.settings.pleinEcran &&
      chezNous && this.etatBarres.masquees);
    if (actif === this.barresMasquees) return;
    this.barresMasquees = actif;
    document.body.classList.toggle(CLASSE_BARRES_MASQUEES, actif);
  }

  /*
   * Une seule restauration défensive au chargement et au
   * déchargement, pour défaire un masquage laissé par une
   * ancienne version du plugin. Aucun masquage par API ici.
   */
  restaurerNavigationNative() {
    const barre = this.app.mobileNavbar;
    try {
      if (barre && typeof barre.restoreNavigation === "function") {
        barre.restoreNavigation();
      }
    } catch (e) { /* API interne absente ou changée, rien à faire. */ }
  }

  retirerBarres() {
    this.reinitialiserBarres();
    this.majBarres();
    this.restaurerNavigationNative();
    document.body.classList.remove(CLASSE_BARRES_MASQUEES);
    this.barresMasquees = false;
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
        if (feuille.view && feuille.view.maj) feuille.view.maj(false);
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
          b64 = (await this.app.vault.cachedRead(f)).replace(/\s+/g, "") || null;
        }
        this.cacheCouvertures.set(cheminCouverture, b64);
      }
      couvertures.set(nom, this.cacheCouvertures.get(cheminCouverture));
    }

    const livres = construireLivres(notes, couvertures);
    const donnees = {
      livres,
      citations: extraireCitations(livres),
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

  async enregistrer(nom, champs, sections) {
    if (!this.settings.ecriture) {
      throw new Error("l'écriture est désactivée dans les réglages du plugin.");
    }
    const fichier = this.trouverFichier(nom);
    if (!fichier) throw new Error("note introuvable.");
    const note = champs.rating_num;
    if (note !== null && note !== undefined &&
        (!Number.isInteger(note) || note < 0 || note > 10)) {
      throw new Error("note invalide.");
    }
    for (const cle of ["started", "finished"]) {
      const v = champs[cle];
      if (v !== null && v !== undefined && v !== "" &&
          !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        throw new Error("date invalide : " + cle + ".");
      }
    }
    const propres = {};
    for (const nomSection of SECTIONS_EDITABLES) {
      if (sections && Object.prototype.hasOwnProperty.call(sections, nomSection)) {
        propres[nomSection] = sections[nomSection];
      }
    }
    const champsPropres = {
      rating_num: note === undefined ? null : note,
      rating_txt: champs.rating_txt || null,
      started: champs.started || null,
      finished: champs.finished || null,
    };
    await this.app.vault.process(fichier, (contenu) =>
      appliquerEditionCorps(
        appliquerEditionFrontmatter(contenu, champsPropres), propres));
  }

  async sauverReglages() {
    await this.saveData(this.settings);
    if (!this.settings.pleinEcran) this.reinitialiserBarres();
    this.majBarres();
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
      .setDesc("Permet de modifier la note, les dates et les sections " +
        "d'un livre depuis sa fiche. Désactivé par défaut : " +
        "l'explorateur reste en lecture seule.")
      .addToggle((bascule) => bascule
        .setValue(this.plugin.settings.ecriture)
        .onChange(async (valeur) => {
          this.plugin.settings.ecriture = valeur;
          await this.plugin.sauverReglages();
        }));
    new Setting(containerEl)
      .setName("Plein écran")
      .setDesc("Comme les notes : quand tu descends dans " +
        "l'explorateur, l'en-tête et la barre de navigation " +
        "d'Obsidian disparaissent, quand tu remontes ou reviens " +
        "en haut, elles réapparaissent.")
      .addToggle((bascule) => bascule
        .setValue(this.plugin.settings.pleinEcran)
        .onChange(async (valeur) => {
          this.plugin.settings.pleinEcran = valeur;
          await this.plugin.sauverReglages();
        }));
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
  construireHtml,
  extraireCorps,
  slugCouverture,
  serieDe,
  creerEtatBarres,
  majEtatBarres,
  GABARIT,
};
