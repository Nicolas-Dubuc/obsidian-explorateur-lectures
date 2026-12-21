"use strict";
/*
 * Tests locaux du prototype, sans Obsidian réel.
 *
 * Compare le transform de données du plugin à la sortie du générateur
 * Python d'origine, sur un miroir de notes fourni par l'environnement :
 *   NOTES_DIR=/chemin/vers/les/notes CONFIG=/chemin/config.json \
 *     node tests/run-tests.js
 * Aucune donnée personnelle n'est codée ici : les échantillons sont
 * choisis dans les données de référence à l'exécution.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const Module = require("module");

const RACINE = path.join(__dirname, "..");
const NOTES_DIR = process.env.NOTES_DIR || path.join(RACINE, "notes");
const CONFIG = process.env.CONFIG || "/tmp/explorateur-config.json";

let echecs = 0;
function verifier(nom, condition, detail) {
  console.log((condition ? "OK   " : "ÉCHEC") + " " + nom +
    (detail ? " : " + detail : ""));
  if (!condition) echecs++;
}

/* Faux module obsidian, juste assez pour charger main.js. */
class FauxPlugin {}
class FauxItemView {}
class FauxOnglet {}
class FauxSetting {}
class FauxNotice {}
const fauxObsidian = {
  Plugin: FauxPlugin, ItemView: FauxItemView,
  PluginSettingTab: FauxOnglet, Setting: FauxSetting, Notice: FauxNotice,
};
const chargementOriginal = Module._load;
Module._load = function (requete, ...args) {
  if (requete === "obsidian") return fauxObsidian;
  return chargementOriginal.call(this, requete, ...args);
};
const Plugin = require(path.join(RACINE, "main.js"));
const internes = Plugin._internes;

/* Référence Python : lire_livres() et extraire_citations() d'origine. */
const refPath = path.join(os.tmpdir(), "explorateur-reference.json");
execFileSync("python3", ["-c", [
  "import json, sys",
  "sys.path.insert(0, sys.argv[1])",
  "import generer",
  "livres = generer.lire_livres()",
  "json.dump({'livres': livres,",
  "           'citations': generer.extraire_citations(livres)},",
  "          open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False)",
].join("\n"), path.join(NOTES_DIR, "explorateur"), refPath]);
const reference = JSON.parse(fs.readFileSync(refPath, "utf-8"));

/* Parseur frontmatter minimal, miroir de parse_note, avec conversion
   numérique pour simuler le YAML d'Obsidian (total et rating_num en
   nombres, first_published parfois en nombre). */
function nettoyer(v) {
  if (v === null || v === undefined) return null;
  v = v.trim();
  if (v.length >= 2 && v[0] === v[v.length - 1] &&
      (v[0] === '"' || v[0] === "'")) v = v.slice(1, -1).trim();
  return v === "" ? null : v;
}
function parseNote(texte) {
  if (!texte.startsWith("---")) return [{}, texte];
  const fin = texte.indexOf("\n---", 3);
  if (fin < 0) return [{}, texte];
  const brut = texte.slice(3, fin).replace(/^\n+|\n+$/g, "");
  const corps = texte.slice(fin + 4).replace(/^\n+/, "");
  const fm = {};
  let cle = null;
  for (const ligne of brut.split("\n")) {
    const item = ligne.match(/^\s+-\s(.*)$/);
    if (item && cle) {
      if (!Array.isArray(fm[cle])) fm[cle] = fm[cle] ? [fm[cle]] : [];
      fm[cle].push(nettoyer(item[1]));
    } else if (ligne.includes(":") && !/^[ \t]/.test(ligne)) {
      const idx = ligne.indexOf(":");
      cle = ligne.slice(0, idx).trim();
      const val = ligne.slice(idx + 1).trim();
      if (val.startsWith("[") && val.endsWith("]")) {
        fm[cle] = val.slice(1, -1).split(",")
          .map((x) => nettoyer(x)).filter(Boolean);
      } else {
        fm[cle] = nettoyer(val);
      }
    }
  }
  for (const champ of ["total", "rating_num", "first_published"]) {
    if (typeof fm[champ] === "string" && /^-?\d+$/.test(fm[champ])) {
      fm[champ] = parseInt(fm[champ], 10);
    }
  }
  return [fm, corps];
}

const notes = fs.readdirSync(NOTES_DIR)
  .filter((n) => n.endsWith(".md")).sort()
  .map((nom) => {
    const [fm, corps] = parseNote(
      fs.readFileSync(path.join(NOTES_DIR, nom), "utf-8"));
    return { nom, frontmatter: fm, corps };
  });
const couvertures = new Map();
for (const note of notes) {
  const chemin = path.join(NOTES_DIR, "explorateur", "couvertures",
    internes.slugCouverture(note.nom) + ".b64");
  couvertures.set(note.nom, fs.existsSync(chemin)
    ? fs.readFileSync(chemin, "utf-8").replace(/\s+/g, "") || null
    : null);
}
const config = fs.existsSync(CONFIG)
  ? JSON.parse(fs.readFileSync(CONFIG, "utf-8")) : {};

const livres = internes.construireLivres(notes, couvertures, config);
verifier("nombre de livres", livres.length === reference.livres.length,
  livres.length + " contre " + reference.livres.length + " en référence");

function canonique(v) {
  if (Array.isArray(v)) return "[" + v.map(canonique).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).sort()
      .map((k) => JSON.stringify(k) + ":" + canonique(v[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}
let livresDifferents = 0;
const champsDifferents = new Set();
for (let i = 0; i < Math.min(livres.length, reference.livres.length); i++) {
  if (canonique(livres[i]) !== canonique(reference.livres[i])) {
    livresDifferents++;
    for (const cle of Object.keys(reference.livres[i])) {
      if (canonique(livres[i][cle]) !== canonique(reference.livres[i][cle])) {
        champsDifferents.add(cle);
      }
    }
  }
}
verifier("livres identiques à la référence Python, champ par champ",
  livresDifferents === 0,
  livresDifferents + " différent(s), champs : " +
    (Array.from(champsDifferents).join(", ") || "aucun"));

const citations = internes.extraireCitations(livres, config);
verifier("citations identiques à la référence Python",
  canonique(citations) === canonique(reference.citations),
  citations.length + " contre " + reference.citations.length);

/* Échantillons par statut, série et thèmes, choisis dans les données. */
const echantillons = [
  ["terminé avec série", reference.livres.find(
    (l) => l.statut === "termine" && l.collection)],
  ["en cours", reference.livres.find((l) => l.statut === "en_cours")],
  ["à venir", reference.livres.find((l) => l.statut === "a_venir")],
  ["avec thèmes", reference.livres.find((l) => l.themes.length >= 2)],
];
for (const [nom, attendu] of echantillons) {
  const obtenu = attendu &&
    livres.find((l) => l.fichier === attendu.fichier);
  verifier("échantillon " + nom,
    Boolean(obtenu) && canonique(obtenu) === canonique(attendu),
    attendu ? attendu.statut + ", série " +
      (attendu.collection ? attendu.collection.nom : "aucune") +
      ", " + attendu.themes.length + " thème(s), couverture " +
      (attendu.couverture ? "présente" : "absente") : "introuvable");
}

/* Écriture sur copie temporaire : frontmatter simulé comme Obsidian
   (réécriture des seules lignes touchées) plus édition des sections. */
const cible = reference.livres.find((l) =>
  l.texte.includes("## Contexte") && l.texte.includes("## Impressions") &&
  l.texte.includes("## Good quotes") && l.texte.includes("## Final note") &&
  l.texte.includes("## Thèmes ajoutés")) ||
  reference.livres.find((l) =>
    l.texte.includes("## Contexte") && l.texte.includes("## Impressions") &&
    l.texte.includes("## Good quotes") &&
    l.texte.includes("## Final note"));
const original = fs.readFileSync(path.join(NOTES_DIR, cible.fichier), "utf-8");
const copie = path.join(os.tmpdir(), "explorateur-note-test.md");
fs.writeFileSync(copie, original);

function fauxProcessFrontMatter(contenu, champs) {
  let sortie = contenu;
  for (const [cle, valeur] of Object.entries(champs)) {
    const re = new RegExp("^" + cle + ":.*$", "m");
    sortie = sortie.replace(re,
      cle + ": " + (valeur === null ? "" : valeur));
  }
  return sortie;
}
let modifie = fauxProcessFrontMatter(fs.readFileSync(copie, "utf-8"), {
  rating_num: 7, rating_txt: "test", started: "2026-01-02",
  finished: "2026-01-20",
});
modifie = internes.appliquerEditionCorps(modifie, {
  "Impressions": "Impression de test.",
  "Final note": "Note finale de test.",
});
const segment = (texte, debut, fin) => {
  const i = texte.indexOf(debut);
  if (i < 0) return null;
  const j = fin ? texte.indexOf(fin, i + debut.length) : texte.length;
  return texte.slice(i, j < 0 ? texte.length : j);
};
verifier("écriture : rating et dates modifiés",
  /^rating_num: 7$/m.test(modifie) &&
  /^finished: 2026-01-20$/m.test(modifie));
verifier("écriture : sections modifiées présentes",
  modifie.includes("Impression de test.") &&
  modifie.includes("Note finale de test."));
verifier("écriture : tout avant Impressions intact, octet pour octet",
  segment(modifie, "---", "## Impressions") ===
    segment(original, "---", "## Impressions")
      .replace(/^rating_num:.*$/m, "rating_num: 7")
      .replace(/^rating_txt:.*$/m, "rating_txt: test")
      .replace(/^started:.*$/m, "started: 2026-01-02")
      .replace(/^finished:.*$/m, "finished: 2026-01-20"));
verifier("écriture : ancien contenu des sections remplacé, pas empilé",
  segment(modifie, "## Impressions", "## Good quotes") ===
    "## Impressions\n\nImpression de test.\n\n");
verifier("écriture : Good quotes intact",
  segment(modifie, "## Good quotes", "## Final note") ===
    segment(original, "## Good quotes", "## Final note"));
const themesAjoutes = segment(original, "## Thèmes ajoutés", null);
verifier("écriture : Thèmes ajoutés intact si présent",
  themesAjoutes === null ||
    segment(modifie, "## Thèmes ajoutés", null) === themesAjoutes,
  themesAjoutes ? "section présente et comparée" : "section absente");
verifier("écriture : section absente ajoutée à la fin",
  internes.appliquerEditionCorps("# Titre\n\n## Contexte\n\nX\n",
    { "Final note": "Y" }).endsWith("## Final note\n\nY\n"));

/* HTML de l'iframe : vues, pont, syntaxe des scripts, pas de lookbehind. */
const html = internes.construireHtml(
  { livres, citations }, true, livres[0].fichier);
for (const vue of ["Aperçu", "Livres", "Thèmes", "Collections", "Époques"]) {
  verifier("vue présente : " + vue, html.includes(vue));
}
verifier("pont présent dans le HTML",
  html.includes("Ouvrir la note") && html.includes("explorateur:enregistrer"));
verifier("actions en icônes discrètes, sans encadré",
  html.includes('class="pont-icone"') &&
  html.includes('aria-label="Modifier la note"') &&
  html.includes('aria-expanded="false"') &&
  !/\.pont\{[^}]*border/.test(html) &&
  !html.includes(">Modifier</button>"));
verifier("aucun marqueur non remplacé",
  !/__DONNEES__|__CITATIONS__|__PONT_/.test(html));
verifier("aucun lookbehind regex", !html.includes("(?<"));
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g),
  (m) => m[1]);
let syntaxeOk = scripts.length >= 2;
for (const script of scripts) {
  try { new Function(script); } catch (e) { syntaxeOk = false; }
}
verifier("syntaxe des scripts de l'iframe", syntaxeOk,
  scripts.length + " blocs script");

/* Manifest et contraintes mobiles. */
const manifest = JSON.parse(
  fs.readFileSync(path.join(RACINE, "manifest.json"), "utf-8"));
verifier("manifest mobile et versionné",
  manifest.isDesktopOnly === false && manifest.id === "explorateur-lectures" &&
  /^\d+\.\d+\.\d+$/.test(manifest.version), manifest.version);
const mainJs = fs.readFileSync(path.join(RACINE, "main.js"), "utf-8");
const requires = Array.from(mainJs.matchAll(/require\("([^"]+)"\)/g),
  (m) => m[1]);
verifier("seul require : obsidian",
  requires.length === 1 && requires[0] === "obsidian",
  requires.join(", "));
const stylesCss = fs.readFileSync(path.join(RACINE, "styles.css"), "utf-8");
verifier("plein écran : classe body, en-tête et barre mobile masqués",
  mainJs.includes("explorateur-plein-ecran") &&
  mainJs.includes("pleinEcran: true") &&
  stylesCss.includes("body.explorateur-plein-ecran .mobile-navbar") &&
  stylesCss.includes(".view-header") &&
  stylesCss.includes(".explorateur-sortie-plein-ecran"));
verifier("aucun dégradé dans les styles du plugin",
  !/gradient/.test(stylesCss) && !/gradient/.test(html.split(".pont{")[1] || ""));
verifier("aucune API Node ou Electron",
  !/require\("(fs|path|os|electron|child_process)"\)/.test(mainJs));

console.log(echecs === 0 ? "\nTous les tests passent."
  : "\n" + echecs + " échec(s).");
process.exit(echecs === 0 ? 0 : 1);
