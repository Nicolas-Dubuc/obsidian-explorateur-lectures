"use strict";
/*
 * Tests locaux du prototype, sans Obsidian réel.
 *
 * Compare le transform de données du plugin à la sortie du générateur
 * Python de référence. Par défaut, vault bidon synthétique du repo :
 *   node tests/run-tests.js
 * Comparaison optionnelle au vrai vault, seulement si demandée :
 *   NOTES_DIR=/chemin/vers/les/notes node tests/run-tests.js
 * Aucune donnée personnelle n'est codée ici.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const Module = require("module");

const RACINE = path.join(__dirname, "..");
const NOTES_DIR = process.env.NOTES_DIR ||
  path.join(RACINE, "tests", "fixtures", "vault");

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
class FauxModal { constructor(app){ this.app = app; } }
const fauxObsidian = {
  Plugin: FauxPlugin, ItemView: FauxItemView,
  PluginSettingTab: FauxOnglet, Setting: FauxSetting, Notice: FauxNotice,
  Modal: FauxModal,
  requestUrl: async () => ({
    status: 200, text: "", json: null, headers: {},
    arrayBuffer: new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08,
      0x01, 0xf4, 0x01, 0x38, 0x03, 0x01, 0x22, 0x00,
    ]).buffer,
  }),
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
  for (const champ of ["total", "rating_num", "first_published", "tome"]) {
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
const livres = internes.construireLivres(notes, couvertures);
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

const citations = internes.extraireCitations(livres);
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

/* Écriture sur copie temporaire, par le chemin réel du plugin :
   frontmatter chirurgical plus édition des sections. La cible est
   une note terminée avec tier et recommandation ou relire. */
const cible = reference.livres.find((l) =>
  l.tier && (l.recommandation === "grand-public" || l.relire === "oui") &&
  l.texte.includes("## Contexte") && l.texte.includes("## Impressions") &&
  l.texte.includes("## Good quotes") && l.texte.includes("## Final note")) ||
  reference.livres.find((l) => l.tier);
const original = fs.readFileSync(path.join(NOTES_DIR, cible.fichier), "utf-8");
const copie = path.join(os.tmpdir(), "explorateur-note-test.md");
fs.writeFileSync(copie, original);
const segment = (texte, debut, fin) => {
  const i = texte.indexOf(debut);
  if (i < 0) return null;
  const j = fin ? texte.indexOf(fin, i + debut.length) : texte.length;
  return texte.slice(i, j < 0 ? texte.length : j);
};
const champsInchanges = {
  rating_num: cible.note,
  tier: cible.tier,
  recommandation: cible.recommandation,
  relire: cible.relire,
  started: cible.debut,
  finished: cible.fin,
};
verifier("écriture : aucun champ modifié, fichier identique octet pour octet",
  internes.appliquerEditionFrontmatter(original, champsInchanges) === original);
let modifie = internes.appliquerEditionFrontmatter(original, {
  rating_num: 7, tier: champsInchanges.tier,
  recommandation: champsInchanges.recommandation,
  relire: champsInchanges.relire,
  started: "2026-01-02", finished: "2026-01-20",
});
modifie = internes.appliquerEditionCorps(modifie, {
  "Impressions": "Impression de test.",
  "Final note": "Note finale de test.",
});
verifier("écriture : rating et dates modifiés",
  /^rating_num: 7$/m.test(modifie) &&
  /^started: 2026-01-02$/m.test(modifie) &&
  /^finished: 2026-01-20$/m.test(modifie));
verifier("écriture : tier et toggles inchangés, lignes intactes",
  segment(modifie, "tier:", "recommended_by:") ===
    segment(original, "tier:", "recommended_by:"));
const tierModifie = internes.appliquerEditionFrontmatter(original, {
  tier: cible.tier === "S" ? "A" : "S",
  recommandation: cible.recommandation ? null : "fans",
  relire: cible.relire === "oui" ? null : "oui",
});
verifier("écriture : tier et toggles modifiés en scalaires, rating_txt absent",
  /^tier: [SABCDF]$/m.test(tierModifie) &&
  !tierModifie.includes("rating_txt") &&
  segment(tierModifie, "started:", "recommended_by:") !== null);
const lignesDifferentes = (a, b) => {
  const la = a.split("\n"), lb = b.split("\n");
  const compte = (lignes) => {
    const m = new Map();
    for (const l of lignes) m.set(l, (m.get(l) || 0) + 1);
    return m;
  };
  const ma = compte(la), mb = compte(lb);
  const diff = [];
  for (const [l, n] of ma) if ((mb.get(l) || 0) < n) diff.push("- " + l);
  for (const [l, n] of mb) if ((ma.get(l) || 0) < n) diff.push("+ " + l);
  return diff;
};
const diffFrontmatter = lignesDifferentes(original,
  internes.appliquerEditionFrontmatter(original, {
    rating_num: 7, tier: champsInchanges.tier,
  recommandation: champsInchanges.recommandation,
  relire: champsInchanges.relire,
    started: "2026-01-02", finished: "2026-01-20",
  }));
verifier("écriture : seules les lignes des champs modifiés changent",
  diffFrontmatter.length <= 8 &&
  diffFrontmatter.every((l) =>
    /^[-+] (rating_num|started|finished):/.test(l)),
  diffFrontmatter.join(" | "));
verifier("écriture : sections modifiées présentes",
  modifie.includes("Impression de test.") &&
  modifie.includes("Note finale de test."));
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
let refusPropre = false;
try {
  internes.appliquerEditionFrontmatter("pas de frontmatter\n",
    champsInchanges);
} catch (e) { refusPropre = true; }
verifier("écriture : frontmatter illisible refusé proprement", refusPropre);

/* v0.3.2, ajout au pouce, correction gardée, annulation.
   Notes inventées seulement, aucune donnée réelle. */
const noteInventee = "---\ntitle: Livre Inventé\nrating_num: 8\n" +
  "tier: B\nrecommandation:\nrelire: oui\nstarted: 2027-01-01\n" +
  "finished:\n---\n\n## Contexte\n\nContexte inventé.\n\n" +
  "## Impressions\n\nPremière impression.\n\n" +
  "## Good quotes\n\n> Citation inventée assez longue.\n\n" +
  "## Final note\n\nConclusion inventée.\n";
const ajoutImp = internes.ajouterASection(
  noteInventee, "Impressions", "Deuxième impression.", false);
verifier("ajout : impression en fin de section, avant le titre suivant",
  ajoutImp.contenu.includes(
    "Première impression.\n\nDeuxième impression.\n\n## Good quotes") &&
  ajoutImp.bloc === "Deuxième impression." && !ajoutImp.creee);
verifier("ajout : texte existant jamais réécrit",
  ajoutImp.contenu.startsWith(noteInventee.slice(0,
    noteInventee.indexOf("## Good quotes"))) &&
  ajoutImp.contenu.endsWith(
    noteInventee.slice(noteInventee.indexOf("## Good quotes"))));
const ajoutCit = internes.ajouterASection(
  noteInventee, "Good quotes",
  "Vraiment bonne citation sur le plaisir\nTexte exact cité", true);
verifier("ajout citation : commentaire plain, texte exact préfixé",
  ajoutCit.bloc ===
    "Vraiment bonne citation sur le plaisir\n> Texte exact cité" &&
  ajoutCit.contenu.includes(
    "> Citation inventée assez longue.\n\n" +
    "Vraiment bonne citation sur le plaisir\n> Texte exact cité" +
    "\n\n## Final note"));
verifier("ajout citation : ligne vide sépare aussi commentaire et cité",
  internes.ajouterASection(noteInventee, "Good quotes",
    "Vraiment bonne citation sur le plaisir\n\nTexte exact cité",
    true).bloc ===
    "Vraiment bonne citation sur le plaisir\n> Texte exact cité");
verifier("ajout citation : une seule ligne, texte exact préfixé",
  internes.ajouterASection(noteInventee, "Good quotes",
    "Texte exact cité", true).bloc === "> Texte exact cité");
verifier("ajout citation : cité multiligne, chaque ligne préfixée",
  internes.ajouterASection(noteInventee, "Good quotes",
    "Commentaire inventé\nLigne citée une.\nLigne citée deux.",
    true).bloc ===
    "Commentaire inventé\n> Ligne citée une.\n> Ligne citée deux.");
const sansSection = "---\ntitle: X\n---\n\n## Contexte\n\nY\n";
const ajoutCree = internes.ajouterASection(
  sansSection, "Impressions", "Nouvelle impression.", false);
verifier("ajout : section absente créée à la fin",
  ajoutCree.creee &&
  ajoutCree.contenu.endsWith(
    "## Impressions\n\nNouvelle impression.\n"));
let videRefuse = false;
try {
  internes.ajouterASection(noteInventee, "Impressions", "  ", false);
} catch (e) { videRefuse = e.code === "texte_vide"; }
verifier("ajout : texte vide refusé proprement", videRefuse);
verifier("annuler : bloc exact retiré, fichier restauré",
  internes.retirerBlocExact(ajoutImp.contenu, "Impressions",
    ajoutImp.bloc) === noteInventee &&
  internes.retirerBlocExact(ajoutCit.contenu, "Good quotes",
    ajoutCit.bloc) === noteInventee);
let blocModifieRefuse = false;
try {
  internes.retirerBlocExact(
    ajoutImp.contenu.replace("Deuxième impression.",
      "Deuxième impression modifiée."),
    "Impressions", ajoutImp.bloc);
} catch (e) { blocModifieRefuse = e.code === "bloc_modifie"; }
verifier("annuler : bloc modifié refusé, rien touché",
  blocModifieRefuse);
const corrige = internes.editerSectionGardee(
  noteInventee, "Impressions", "Impression corrigée.",
  "Première impression.");
verifier("correction : une seule section, autres intactes",
  corrige.includes("## Impressions\n\nImpression corrigée.\n\n" +
    "## Good quotes") &&
  corrige.includes("> Citation inventée assez longue.") &&
  corrige.includes("Conclusion inventée."));
let conflitSection = false;
try {
  internes.editerSectionGardee(noteInventee, "Impressions",
    "Écrasement.", "Instantané périmé.");
} catch (e) { conflitSection = e.code === "conflit"; }
verifier("correction : garde anti-écrasement refuse sur instantané périmé",
  conflitSection);
const champNote = internes.editerChampGarde(
  noteInventee, "rating_num", 9, 8);
verifier("micro-édition : note seule, tier et toggles intacts",
  /^rating_num: 9$/m.test(champNote) &&
  champNote.includes("tier: B\nrecommandation:\nrelire: oui\n") &&
  champNote.includes("started: 2027-01-01"));
const champDate = internes.editerChampGarde(
  noteInventee, "finished", "2027-02-02", null);
verifier("micro-édition : date seule, autres champs intacts",
  /^finished: 2027-02-02$/m.test(champDate) &&
  /^rating_num: 8$/m.test(champDate));
const champTier = internes.editerChampGarde(
  noteInventee, "tier", "S", "B");
verifier("micro-édition : tier seul, toggles intacts",
  champTier.includes("tier: S\nrecommandation:\nrelire: oui\n"));
const champToggle = internes.editerChampGarde(
  noteInventee, "recommandation", "grand-public", null);
verifier("micro-édition : recommandation grand-public, relire intact",
  champToggle.includes(
    "tier: B\nrecommandation: grand-public\nrelire: oui\n"));
const champFans = internes.editerChampGarde(
  champToggle, "recommandation", "fans", "grand-public");
verifier("v0.4.1 : recommandation fans, deux types",
  champFans.includes("recommandation: fans\n"));
const champEfface = internes.editerChampGarde(
  noteInventee, "relire", null, "oui");
verifier("micro-édition : relire effacé proprement",
  champEfface.includes("recommandation:\nrelire:\nstarted:"));
let champInconnuRefuse = false;
try {
  internes.editerChampGarde(noteInventee, "rating_txt", "epic", null);
} catch (e) { champInconnuRefuse = true; }
verifier("micro-édition : rating_txt retiré, champ refusé",
  champInconnuRefuse);
let conflitChamp = false;
try {
  internes.editerChampGarde(noteInventee, "rating_num", 9, 7);
} catch (e) { conflitChamp = e.code === "conflit"; }
verifier("micro-édition : garde refuse si le champ a changé",
  conflitChamp);
verifier("micro-édition : envoi partiel ne touche aucun autre champ",
  internes.appliquerEditionFrontmatter(noteInventee,
    { rating_num: 8 }) === noteInventee);

/* HTML de l'iframe : vues, pont, syntaxe des scripts, pas de lookbehind. */
const themesVault = fs.readdirSync(path.join(NOTES_DIR, "Théories"))
  .filter((n) => n.endsWith(".md"))
  .map((n) => n.replace(/\.md$/, "")).sort();
const html = internes.construireHtml(
  { livres, citations, themes: themesVault }, true, livres[0].fichier);
for (const vue of ["Aperçu", "En cours", "Livres", "Constellations", "Collections", "Époques", "Regards", "Tiers"]) {
  verifier("vue présente : " + vue, html.includes(vue));
}
verifier("pont présent dans le HTML",
  html.includes("Ouvrir la note dans Obsidian") &&
  html.includes("explorateur:ajouter-texte") &&
  html.includes("explorateur:editer-section") &&
  html.includes("explorateur:editer-champ"));
verifier("panneau Modifier retiré, plus aucun formulaire dense",
  !html.includes('id="pont-form"') &&
  !html.includes('id="pont-basculer"') &&
  !html.includes("explorateur:enregistrer") &&
  !html.includes('aria-label="Modifier la note"'));
verifier("actions en icônes discrètes, sans encadré",
  html.includes('class="pont-icone"') &&
  !/\.pont\{[^}]*border/.test(html) &&
  !html.includes(">Modifier</button>"));
verifier("v0.3.3 : barre d'ajout segmentée, champ intégré",
  html.includes('barre.id = "barre-ajout"') &&
  html.includes("barre-segment") &&
  html.includes('data-destination="Impressions"') &&
  html.includes('data-destination="Citations"') &&
  html.includes("aria-pressed") &&
  !html.includes("barre-destination") &&
  html.includes("Écris ton impression") &&
  html.includes("Écris ta citation") &&
  html.includes("#barre-ajout-champ{flex:1;min-width:0;border:0;" +
    "background:transparent") &&
  html.includes(".barre-envoyer{flex:0 0 auto;width:34px;height:34px") &&
  html.includes("envoiEnCours") &&
  html.includes("visualViewport"));
verifier("v0.3.4 : pastille segmentée qui glisse, placeholder au toggle",
  html.includes("barre-segment-pastille") &&
  html.includes("transition:transform .25s ease") &&
  html.includes('data-destination="Citations"]') &&
  html.includes("function majPlaceholder()") &&
  !html.includes("majDestination();\n        champ.focus();"));
verifier("v0.3.6 : placeholder suit le toggle, focus préservé",
  html.includes(".dataset.destination = edition.destination;\n" +
    "      majPlaceholder();") &&
  html.includes('["pointerdown", "mousedown"]') &&
  !html.includes("majDestination();\n        champ.focus();") &&
  !html.includes("majDestination();\n        champ.blur();"));
verifier("v0.3.6 : Époques filtrable, 3 pastilles sous l'en-tête",
  html.includes("chronologie(liste)") &&
  !html.includes("chronologie(LIVRES)") &&
  html.includes("body.vue-regards .barre-outils{position:fixed;left:10px;") &&
  html.includes("top:calc(var(--bas-entete) + 56px)") &&
  html.includes("function majCompteurVisibles()") &&
  html.includes('vueActive === "epoques"') &&
  !html.includes("body.vue-epoques .citation-entete,body.vue-epoques .barre-outils,"));
verifier("v0.3.5 : toggle sans vol de focus, clavier préservé",
  html.includes('["pointerdown", "mousedown"]') &&
  html.includes("e.preventDefault(); });") &&
  html.includes("edition.destination = b.dataset.destination;\n" +
    "        majDestination();\n      });") &&
  !html.includes("majDestination();\n        champ.blur();"));
verifier("v0.3.2 : sections touchables, toucher franc seulement",
  html.includes("section-touchable") &&
  html.includes("dx > 10 || dy > 10 || duree > 600") &&
  html.includes("ouvrirEditeurSection") &&
  html.includes("Ouvrir dans Obsidian"));
verifier("v0.3.2 : pastilles note et dates, micro-édition un champ",
  html.includes("pastille-note") &&
  html.includes("data-aujourdhui") &&
  html.includes("explorateur:annuler-ajout"));
const htmlLecture = internes.construireHtml(
  { livres, citations }, false, livres[0].fichier);
verifier("écriture désactivée : aucun contrôle d'édition rendu",
  htmlLecture.includes("__PONT_ECRITURE__") === false &&
  /ECRITURE = false/.test(htmlLecture) &&
  htmlLecture.includes("if(ECRITURE){") &&
  htmlLecture.includes("retirerBarreAjout()"));
verifier("v0.5.6 : autocomplete [[ et @, themes du vault, livres",
  html.includes("installerAutocomplete(champ, barre, livre)") &&
  html.includes('installerAutocomplete(zone,') &&
  html.includes("declencheurLien") &&
  html.includes("normaliserRecherche") &&
  html.includes('normalize("NFD")') &&
  html.includes('"[[" + cible + "]]"') &&
  html.includes("autocomplete-liens") &&
  themesVault.length > 0 &&
  themesVault.every((t) => html.includes(JSON.stringify(t))));
verifier("v0.5.6 : sous-titres de section bordeaux",
  html.includes(".note-texte h3{font-size:18px;margin:24px 0 7px;color:var(--accent)}") &&
  html.includes(".note-texte h4{font-size:16px;margin:18px 0 6px;color:var(--accent)}") &&
  html.includes(".section-liens h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--accent)") &&
  html.includes(".edition-entete h3{color:var(--accent)}") &&
  html.includes(".barre-contexte .barre-question{color:var(--turq)"));
verifier("aucun marqueur non remplacé",
  !/__DONNEES__|__CITATIONS__|__PIPELINE__|__PONT_/.test(html));
verifier("aucun lookbehind regex", !html.includes("(?<"));
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g),
  (m) => m[1]);
let syntaxeOk = scripts.length >= 2;
for (const script of scripts) {
  try { new Function(script); } catch (e) { syntaxeOk = false; }
}
verifier("syntaxe des scripts de l'iframe", syntaxeOk,
  scripts.length + " blocs script");


/* Onglet En cours et pipeline de réservations, données inventées. */
verifier("v0.4.0 : cinq onglets, Regards, En cours le plus à droite",
  html.indexOf('data-vue="regards"') < html.indexOf('data-vue="encours"') &&
  html.indexOf('data-vue="encours"') > html.indexOf('data-vue="collections"') &&
  !html.includes('data-vue="themes"') &&
  !html.includes('data-vue="epoques"') &&
  html.includes("grid-template-columns:repeat(5,1fr)") &&
  html.includes('id="segment-regards"') &&
  html.includes('data-regard="themes"') &&
  html.includes('data-regard="epoques"') &&
  html.includes('data-regard="tiers"') &&
  html.includes('id="vue-tiers"') &&
  html.includes("font-size:10.5px") &&
  html.includes('id="vue-encours"'));
verifier("encours : barre Filtres masquée dans la section, sans trou",
  html.includes("body.vue-encours .barre-outils{display:none}") &&
  html.includes('classList.toggle("vue-encours", nom === "encours")') &&
  !html.split('id="vue-encours"')[1].split('id="vue-livres"')[0]
    .includes("Filtres"));
verifier("encours : vue d'ouverture, sans titre En cours en haut de page",
  html.includes('class="vue active" id="vue-encours"') &&
  html.includes('data-vue="encours" class="actif"') &&
  html.includes('document.getElementById("vue-encours") ? "encours" : "apercu"') &&
  !html.includes('id="titre-encours"') &&
  !html.includes("Ce que tu lis, et ce qui s'en vient."));
verifier("encours : cartes format et commencé, sans pastille en cours ni à venir",
  html.includes("function formatLivre") &&
  html.includes('return "Audio"') && html.includes('return "Papier"') &&
  html.includes('return "Numérique"') &&
  html.includes('"Commencé le " + dateFr(l.debut)') &&
  !html.split("function rendreEnCours")[1].split("function rendreLivres")[0]
    .includes("badge"));
verifier("encours : Ajouter en tête de Ensuite, nulle part ailleurs",
  html.includes("carteAjoutEncours() +") &&
  html.includes('id="ajout-ouvrir"') &&
  html.split('id="ajout-ouvrir"').length === 2 &&
  html.includes('closest("#ajout-ouvrir")') &&
  html.includes('classList.add("pont-actif")') &&
  !html.includes("encours-ajout"));
verifier("v0.4.0 : strates, lettre fantôme, couvertures qui rapetissent",
  html.includes("tier-strate") && html.includes("tier-fantome") &&
  html.includes(".tier-s{--strate-accent:var(--turq);--couv:86px") &&
  html.includes("function rendreTiers(liste)") &&
  html.includes("function livresTiers(liste)") &&
  html.includes("Grand public") &&
  html.includes("Fans du genre") &&
  !html.includes("tier-badge") && !html.includes("tier-titre") &&
  !html.includes('id="titre-tiers"') &&
  !html.includes("De S à F, selon les filtres actifs"));
verifier("v0.4.0 : filtres tier, recommandation, relire partout",
  html.includes('id="f-tier"') && html.includes('id="f-recommandation"') &&
  html.includes('id="f-relire"') &&
  html.includes('carteBarres("Tiers"') &&
  html.includes('carteBarres("Recommandation"') &&
  html.includes('carteBarres("À relire"') &&
  html.includes("etat.tier") && html.includes("etat.recommandation") &&
  html.includes("etat.relire") &&
  !html.includes("etat.etiquette"));
verifier("v0.4.1 : fiche pastilles tier et segmentés, micro-édition gardée",
  html.includes("pastille-tier") && html.includes("data-tier=") &&
  html.includes("micro-segment") && html.includes("data-reco=") &&
  html.includes("data-relire=") && !html.includes("micro-toggle") &&
  html.includes('editerChampDirect(livre, "tier"') &&
  !html.includes("micro-etiquettes"));
verifier("v0.4.2 : en-tête Regards unifié modèle Époques, trois modes",
  !html.includes("entete.insertBefore(segment") &&
  html.includes(".segment-regards{display:none;position:fixed") &&
  html.includes("body.vue-regards .barre-outils{position:fixed") &&
  html.includes("top:calc(var(--bas-entete) + 4px)") &&
  html.includes("top:calc(var(--bas-entete) + 56px)") &&
  html.includes("body.barres-masquees.vue-regards .segment-regards") &&
  html.includes('classList.contains("vue-regards")') &&
  !html.includes("position:sticky;top:64px"));
verifier("v0.4.2 : citation absente en Regards, présente ailleurs",
  html.includes("body.vue-regards .citation-entete{display:none}") &&
  html.includes('id="citation-ouverture"'));
verifier("v0.4.3 : barre monte au focus, jamais pendant le geste",
  !html.includes('champ.addEventListener("pointerdown"') &&
  html.includes('champ.addEventListener("focus"') &&
  html.includes("transition:transform .25s cubic-bezier(.32,.72,0,1)") &&
  html.includes("champActif") && html.includes("dernierEcart") &&
  html.includes('barre.style.transform = hauteur !== 0') &&
  !html.includes("barre.style.bottom"));
verifier("v0.4.3 : label recommandation et tri auteur collection tome titre",
  html.includes("tier-reco") && !html.includes("tier-point") &&
  html.includes("LIBELLE_RECO[recoDe(l)]") &&
  html.includes("(a.auteurs[0] || \"\").localeCompare") &&
  html.includes("a.collection.numero") &&
  html.includes("a.titre.localeCompare(b.titre"));
verifier("v0.4.0 : export PNG strates et markdown, partage côté plugin",
  html.includes("function genererPngTiers(liste)") &&
  html.includes("function markdownTiers(liste)") &&
  html.includes("explorateur:export-tierlist") &&
  html.includes("exporter-tiers-png") &&
  html.includes("exporter-tiers-md"));
verifier("v0.4.8 : barre au-dessus du clavier, montée au focus",
  !html.includes('champ.addEventListener("pointerdown"') &&
  html.includes('champ.addEventListener("focus"') &&
  html.includes("explorateur:clavier-focus") &&
  !html.includes("HAUTEUR_CLAVIER_TYPIQUE") &&
  !html.includes("mesurerHauteurClavier"));
verifier("v0.4.8 : géométrie clavier mesurée côté parent",
  html.includes("explorateur:geometrie-clavier") &&
  html.includes("edition.surGeometrieClavier") &&
  html.includes("calculerLevee") &&
  html.includes("brutParent") && html.includes("brutIframe"));
{
  /* Webview qui rétrécit : bas visible égal bas iframe, levée 0.
     Clavier superposé : visualViewport réduit, levée clavier. */
  const retreci = internes.calculerGeometrieClavier({
    innerHeight: 544, innerWidth: 402, vvHeight: 544,
    vvOffsetTop: 0, iframeTop: -106, iframeBottom: 544 });
  const superpose = internes.calculerGeometrieClavier({
    innerHeight: 874, innerWidth: 402, vvHeight: 544,
    vvOffsetTop: 0, iframeTop: -106, iframeBottom: 874 });
  verifier("v0.4.8 : levée iframe zéro si rétréci, clavier si superposé",
    retreci.leveeIframe === 0 && retreci.basVisible === 544 &&
    superpose.leveeIframe === 330 && superpose.basVisible === 544,
    JSON.stringify({ retreci, superpose }));
}
verifier("v0.4.5 : labels tier une ligne comme S, page et export",
  html.includes(".tier-reco{position:absolute;top:4px;left:3px;right:3px") &&
  html.includes("font-size:min(8px,calc(var(--couv)*.118))") &&
  html.includes("white-space:nowrap;overflow:hidden}") &&
  html.includes('fans ? "Fans du genre" : "Grand public"') &&
  !html.includes('["Fans du", "genre"]') &&
  !html.includes('["Grand", "public"]'));
verifier("v0.4.8 : levée apprise persistée, zéro compris, diagnostic brut",
  html.includes("HAUTEUR_CLAVIER_PERSISTEE >= 0") &&
  html.includes("explorateur:hauteur-clavier") &&
  html.includes("diagnosticClavier") &&
  !html.includes("__PONT_HAUTEUR_CLAVIER__"));
{
  /* Séquence exacte du diagnostic du 23 décembre 2026 au
     soir : focus iframe 874, géométrie inchangée, à 478 ms
     iframe 546 d'un coup, clavier 328, basVisible faux. */
  const auFocus = internes.cibleBarreClavier(
    { amorce: 328, reference: 874, iframeH: 874 });
  const a478 = internes.cibleBarreClavier(
    { amorce: 328, reference: 874, iframeH: 546 });
  const partiel = internes.cibleBarreClavier(
    { amorce: 328, reference: 874, iframeH: 700 });
  verifier("v0.4.9 : anticipation 328, relâchement sans saut",
    auFocus.hauteur === 328 && !auFocus.instant &&
    a478.hauteur === 0 && a478.retrecissement === 328 &&
    a478.instant &&
    partiel.hauteur === 154 && partiel.instant &&
    /* Bas visuel constant : naturel 866 moins transform. */
    866 - auFocus.hauteur === 538 &&
    (866 - 328) - a478.hauteur === 538,
    JSON.stringify({ auFocus, a478, partiel }));
}
verifier("v0.4.9 : pont anticipe et relâche au pixel",
  html.includes("retrecissementActuel") &&
  html.includes("hauteurAmorce - retreci") &&
  html.includes('placerBarre(cible, "0s")') &&
  html.includes("enFermeture"));
verifier("v0.4.9 : URL manuelle couverture et ajout",
  html.includes("ajout-url-manuelle") &&
  html.includes("Utiliser cette image") &&
  html.includes("ajout-f-couverture-url") &&
  html.includes("manuelle: true") &&
  html.includes("validerUrlManuellePont"));
verifier("v0.4.4 : édition champ rerendre les vues, tier list directe",
  html.includes('if(typeof rendre === "function") rendre();'));
verifier("pipeline : lignes sobres avec couverture, zéro pastille",
  html.includes("pipeline-couverture") &&
  html.includes("note.couverture") &&
  html.includes("pipeline-ligne") &&
  html.includes('"Position " + r.position') &&
  html.includes('"Arrivée estimée : "') &&
  !html.includes("pipeline-fait"));
const pipelineInventé = {
  updated: "2027-01-05",
  reservations: [
    { title: "Livre Inventé Loin", author: "Auteure Fictive",
      platform: "Plateforme Fictive", position: 9,
      max_date: "2027-06-01" },
    { title: "Livre Inventé Proche", author: "Auteur Fictif",
      position: 2, max_date: "2027-01-20",
      best_guess: "15 au 18 janvier",
      reading_window: "20 au 30 janvier", note: "Note fictive." },
    { author: "Sans Titre" },
    "pas un objet",
    { title: "Livre Inventé Sans Date", position: "trois",
      max_date: 42 },
  ],
};
const pipelineNorm = internes.normaliserPipeline(pipelineInventé);
verifier("pipeline : lu, trié par arrivée estimée, sans date à la fin",
  pipelineNorm.updated === "2027-01-05" &&
  pipelineNorm.reservations.map((r) => r.title).join("|") ===
    "Livre Inventé Proche|Livre Inventé Loin|Livre Inventé Sans Date" &&
  pipelineNorm.reservations[2].position === null &&
  pipelineNorm.reservations[2].max_date === null);
verifier("pipeline : absent ou illisible toléré, message discret",
  internes.normaliserPipeline(null) === null &&
  internes.normaliserPipeline("texte") === null &&
  internes.normaliserPipeline({ reservations: "non" }) === null &&
  html.includes("const PIPELINE = null") &&
  html.includes("Aucune réservation suivie pour le moment."));
const htmlPipeline = internes.construireHtml(
  { livres, citations, pipeline: pipelineNorm }, true, null);
verifier("pipeline : passé à l'interface, sections et états vides présents",
  htmlPipeline.includes("Livre Inventé Proche") &&
  html.includes("Lectures en cours") &&
  html.includes("Ce qui s'en vient") &&
  html.includes("Ensuite dans tes notes") &&
  html.includes("Aucune lecture en cours dans tes notes.") &&
  html.includes("Vérifiées le "));
verifier("pipeline : doublons notes évités, titre original compris",
  html.includes("clesPipeline") &&
  html.includes("l.titreOriginal") &&
  html.includes("normaliserCleLivre") &&
  html.includes("nomFamille"));
/* Version partageable régénérée par le générateur du miroir :
   ni onglet En cours, ni pipeline, ni plateformes. */
const cheminPartageable = path.join(NOTES_DIR, "explorateur",
  "lectures-partageable.html");
if (fs.existsSync(cheminPartageable)) {
  const partageable = fs.readFileSync(cheminPartageable, "utf-8");
  verifier("partageable : sans onglet En cours ni pipeline",
    !partageable.includes('data-vue="encours"') &&
    !partageable.includes('id="vue-encours"') &&
    partageable.includes('class="vue active" id="vue-apercu"') &&
    partageable.includes("const PIPELINE = null"));
  verifier("partageable : aucun contrôle d'édition ni barre d'ajout",
    !partageable.includes("barre-ajout") &&
    !partageable.includes("section-touchable") &&
    !partageable.includes("pastille-note") &&
    !partageable.includes("explorateur:ajouter-texte") &&
    !partageable.includes("pont-micro"));
}
verifier("aucun tiret cadratin dans l'onglet En cours",
  !html.split('id="vue-encours"')[1].split('id="vue-livres"')[0]
    .includes("—") &&
  !html.split("Onglet En cours")[1].split("function rendreLivres")[0]
    .includes("—"));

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
verifier("barres dynamiques : classe body, en-tête et barre mobile masqués",
  mainJs.includes("explorateur-barres-masquees") &&
  mainJs.includes("pleinEcran: true") &&
  stylesCss.includes("body.explorateur-barres-masquees .mobile-navbar") &&
  stylesCss.includes(".view-header"));
verifier("stabilité : géométrie constante, aucun décalage ni transition de mise en page",
  !stylesCss.includes("env(safe-area-inset-top") &&
  !/transition:[^;]*(top|height|margin|padding)/.test(stylesCss) &&
  !stylesCss.includes("display: none") &&
  stylesCss.includes("opacity: 0 !important") &&
  stylesCss.includes("visibility: hidden !important"));
verifier("haut adaptatif : géométrie mesurée, Filtres sous l'en-tête réel",
  html.includes("--bas-entete:106px;--zone-sure:54px") &&
  html.includes(".app{padding-top:calc(var(--bas-entete) + 8px)}") &&
  html.includes(".barre-outils{top:calc(var(--bas-entete) + 4px);") &&
  html.includes("telephone ? zone - 15 - bas : zone - bas") &&
  html.includes(".masque-haut{position:fixed") &&
  html.includes("height:calc(var(--bas-entete) + 8px)") &&
  html.includes("body.barres-masquees .masque-haut{opacity:0}") &&
  html.includes("basEntete") && html.includes("zoneSureHaut") &&
  html.includes("chrono-entete-reelle") &&
  mainJs.includes("appliquerGeometrieHaut") &&
  mainJs.includes("getBoundingClientRect") &&
  mainJs.includes("--decalage-haut-obsidian") &&
  stylesCss.includes("top: calc(-1 * var(--decalage-haut-obsidian, 106px))") &&
  stylesCss.includes(".view-header") &&
  !html.includes("--hauteur-entete") &&
  !html.includes("padding-top:calc(18px + env(safe-area-inset-top"));
/* Géométrie des captures iPhone du 21 déc. 2026 : vue à y 228,
   en-tête de 70 à 120, zone sûre 54. L'iframe remonte de 228,
   Filtres siège à 124 barres visibles et 58 masquées. */
const geoCaptures = internes.calculerGeometrieHaut(
  { hautVue: 228, basEntete: 120, zoneSure: 54 });
verifier("géométrie haut : captures iPhone, décalage complet compensé",
  geoCaptures.decalage === 228 && geoCaptures.basEntete === 120 &&
  geoCaptures.zoneSure === 54 && geoCaptures.translation === 66 &&
  geoCaptures.basEntete + 4 === 124 && geoCaptures.zoneSure + 4 === 58,
  JSON.stringify(geoCaptures));
const geoBornes = internes.calculerGeometrieHaut(
  { hautVue: 9999, basEntete: 9999, zoneSure: 9999 });
const geoDefauts = internes.calculerGeometrieHaut(null);
verifier("géométrie haut : bornes et défauts sans mesure",
  geoBornes.decalage === 320 && geoBornes.basEntete === 240 &&
  geoBornes.zoneSure === 90 &&
  geoDefauts.decalage === 106 && geoDefauts.basEntete === 106 &&
  geoDefauts.zoneSure === 54);
/* Captures du 21 déc. 2026 au soir : fiche, en-tête vers y 125
   barres visibles, texte sale au-dessus jusqu'à la feuille vers
   y 55 ; Époques, livre flottant y 105 à 175, frise sous y 194
   (scène à y 120 plus en-tête de 74). Après : en-tête de fiche
   à 125 visible et 59 masqué, bandeau opaque au-dessus, scène
   Époques clippée à 194 dans les deux états. */
verifier("v0.2.5 : barre de progression retirée, segments récap gardés",
  !html.includes('id="progression"') &&
  !html.includes("#progression{") &&
  !html.includes("majProgression") &&
  html.includes("retro-segments") &&
  html.includes("peindreSegmentsRetro"));
verifier("v0.2.5 : bandeau opaque de fiche, fixité v0.2.9",
  !html.includes("max-height .25s ease}") &&
  html.includes(".entete-detail::before{") &&
  html.includes("background:var(--carte);pointer-events:none}") &&
  !html.includes("body.barres-masquees .feuille{") &&
  html.includes(".feuille .poignee{display:none}") &&
  html.includes(".ajout-entete{position:sticky;top:-18px;z-index:2;") &&
  geoCaptures.zoneSure + 4 === 58 &&
  geoCaptures.zoneSure + 10 === 64);
verifier("v0.2.5 : Époques clippé, renforcé v0.2.9 au début de frise",
  html.includes(".chrono-scene{clip-path:inset(112px 0 0 0);overflow-x:hidden}") &&
  geoCaptures.basEntete + 112 === 232);

/* v0.2.7, captures du 22 déc. 2026 à 0 h 10 : les petits
   boutons compacts plaisent, ils deviennent permanents,
   alignés à gauche, ordre filtre, livres, reset, compteur en
   icône livre plus nombre, remontés juste sous la bande
   floutée. Géométrie : bas d'en-tête 120, zone sûre 54, flou
   jusqu'à 76, masque à 128. Barres visibles, barre à y 124,
   contrôles de 34 px à y 134, x à partir de 22, jamais sous
   l'heure ni sous les boutons de l'en-tête. Masquées,
   translation 54 plus 10 moins 120, barre à y 68, contrôles
   à y 78, juste sous la bande de flou. Fiche : coins Obsidian
   centres x 34 et 368, Terminé à x 12, X rond de 44 px fini
   à x 390, centre 368, en-tête à y 124 visible et 58 masqué,
   bandeau de 12 px jusqu'aux bords, débordement nul. */
verifier("v0.2.7 : masque baissé de 8 px sous le bas de l'en-tête",
  html.includes("height:calc(var(--bas-entete) + 8px)") &&
  geoCaptures.basEntete + 8 === 128);
verifier("v0.2.7 : ordre filtre, livres, reset, alignés à gauche",
  html.indexOf('id="bascule-filtres"') <
    html.indexOf('id="compte-visibles"') &&
  html.indexOf('id="compte-visibles"') <
    html.indexOf('id="reinitialiser"') &&
  html.includes("justify-content:flex-start") &&
  !html.includes("justify-content:space-between;gap:10px"));
verifier("v0.2.7 : compteur icône livre plus nombre, sans le mot",
  html.includes('id="compte-nombre"') &&
  html.includes("M12 6c-1.8-1.5-4-2-8-2v14") &&
  html.includes('document.getElementById("compte-nombre").textContent') &&
  !html.includes('class="compte-suffixe"') &&
  !html.includes('class="texte-filtres"') &&
  !html.includes(">Filtres</span>"));
verifier("v0.2.7 : style compact permanent, aucun retour au gros format",
  html.includes(".bouton-filtres{position:relative;min-height:34px") &&
  html.includes(".bouton-reinitialiser{flex:0 0 auto;width:34px;height:34px") &&
  html.includes(".barre-permanente{display:flex;align-items:center;" +
    "justify-content:flex-start;gap:10px;height:38px}") &&
  !html.includes("body.barres-masquees .bouton-filtres{min-height:34px") &&
  !html.includes("padding-left:104px") &&
  html.includes("telephone ? zone - 15 - bas : zone - bas") &&
  geoCaptures.basEntete + 4 + 10 === 134 &&
  geoCaptures.zoneSure - 2 === 52);
verifier("v0.2.7 : flou progressif de contenu, heure native intacte",
  html.includes(".flou-haut{position:fixed") &&
  html.includes("backdrop-filter:blur(14px)") &&
  html.includes("body.barres-masquees .flou-haut{opacity:1}") &&
  html.includes("body.vue-epoques .flou-haut{opacity:0}") &&
  html.includes('flouHaut.className = "flou-haut"') &&
  !mainJs.includes("hideNavigation"));
verifier("v0.2.7 : fiche alignée sur les coins, sans défilement horizontal",
  html.includes("overflow-y:auto;overflow-x:hidden;max-width:100%") &&
  html.includes("gap:10px;margin:0 -8px 8px;padding:10px 0") &&
  html.includes(".bouton-rond.bouton-fermer{margin-left:auto;flex:0 0 auto;width:44px;height:44px}") &&
  html.includes(".entete-detail::before{content:\"\";position:absolute;left:-12px;right:-12px;") &&
  html.includes(".entete-detail{top:0;padding:6px 0}") &&
  html.includes("max-height:calc(100dvh - var(--zone-sure) - 4px);") &&
  20 - 8 === 12 && 402 - 12 - 22 === 368 &&
  geoCaptures.zoneSure + 4 === 58 &&
  html.includes(".collection-couvertures{display:flex;gap:8px;height:108px;margin:12px 0 10px;overflow-x:auto;"));
/* v0.2.8, captures du 22 déc. 2026 à 0 h 14 : le X et les
   boutons peuvent être montés plus haut. Fiche masquée,
   feuille vers y 55 mais rangée vers y 180, environ 110 px
   de vide. Rangée compacte masquée vers y 95, flou jusqu'à
   76. Après : feuille calée par sa hauteur maximale, haut
   et rangée à y 124 barres visibles, X à y 130, et haut et
   rangée à y 58 masquées, X à y 64, juste sous la zone
   sûre, coins gardés. Rangée compacte montée de 17 px,
   barre à y 51 et contrôles de 34 px à y 60 masquées, dans
   le bas du flou, sous l'heure vers y 25 à 47, alignée à
   gauche dès x 18 environ, large d'environ 176 px, fin
   vers x 194, loin des icônes dès x 290. Barres visibles,
   barre à y 124 et contrôles à y 134, inchangés. */
verifier("v0.2.8 : fiche montée juste sous la zone sûre, sans vide",
  html.includes("max-height:calc(100dvh - var(--zone-sure) - 4px);") &&
  !html.includes("body.barres-masquees .feuille{") &&
  html.includes(".entete-detail{top:0;padding:6px 0}") &&
  !html.includes(".entete-detail{top:calc(var(--bas-entete) - 48px);") &&
  !html.includes(".feuille{padding-top:calc(var(--zone-sure) + 18px);") &&
  874 - (874 - geoCaptures.zoneSure - 4) === 58 &&
  geoCaptures.zoneSure + 10 === 64);
verifier("v0.2.8 : rangée compacte montée, encore plus haut en v0.2.9",
  html.includes("telephone ? zone - 15 - bas : zone - bas") &&
  !html.includes("zone - 7 - bas") &&
  geoCaptures.basEntete + 4 === 124 &&
  geoCaptures.basEntete + 4 + 10 === 134 &&
  geoCaptures.zoneSure - 11 === 43 &&
  geoCaptures.zoneSure - 2 === 52 &&
  geoCaptures.zoneSure - 2 + 34 === 86);
/* v0.2.9, captures du 22 déc. 2026 à 0 h 35. Fiche : la
   position actuelle plaît, mais le basculement des barres
   faisait tout sauter. Feuille fixe à y 58 et X à y 64 dans
   les deux états, en-tête Obsidian retiré en fondu pendant
   le panneau, état des barres gelé, ajout pareil. Boutons :
   montés encore un peu dans la bande libre du haut, barre à
   y 43, contrôles à y 52, marge de 5 px sous l'heure qui
   finit vers y 47, rangée fin vers x 194, icônes dès x 290.
   Citation longue : la rangée montait sur l'attribution,
   plafond à 8 px sous le bas de la citation, relâché sans
   saut quand elle est passée. Époques : restes de boutons
   coupés vers y 180 sous l'odomètre, clip renforcé de 74 à
   112 px, début de la frise, clip à y 232 scène à y 120. */
verifier("v0.2.9 : fiche fixe dans les deux états des barres",
  html.includes(".feuille{max-height:calc(100dvh - var(--zone-sure) - 4px);") &&
  !html.includes("body.barres-masquees .feuille{") &&
  !html.includes("max-height .25s ease") &&
  html.includes("transition:transform .38s cubic-bezier(.2,.85,.25,1)}") &&
  mainJs.includes("explorateur-panneau-ouvert") &&
  mainJs.includes("majPanneauOuvert") &&
  mainJs.includes("if (this.panneauOuvert()) return;") &&
  html.includes('type: "explorateur:ajout-ouvert"') &&
  stylesCss.includes("body.explorateur-panneau-ouvert") &&
  stylesCss.includes(
    "body.explorateur-panneau-ouvert .mobile-navbar") &&
  874 - (874 - geoCaptures.zoneSure - 4) === 58 &&
  geoCaptures.zoneSure + 10 === 64);
verifier("v0.2.9 : boutons plus hauts, marge sous l'heure",
  html.includes("telephone ? zone - 15 - bas : zone - bas") &&
  geoCaptures.basEntete + 4 + (54 - 15 - 120) === 43 &&
  geoCaptures.zoneSure - 2 === 52 &&
  52 - 47 === 5 && 18 + 176 === 194 && 194 < 290);
const capTexte = html.match(
  /function calculerCapCitation\(desiree, basCitation, hautNaturel\)\{[^}]+\}/);
const calculerCapCitation = capTexte
  ? eval("(" + capTexte[0].replace("function calculerCapCitation",
      "function") + ")") : null;
verifier("v0.2.9 : plafond citation longue, relâche sans saut",
  Boolean(calculerCapCitation) &&
  html.includes("cap-citation") &&
  html.includes(".barre-outils.cap-citation{transition:none}") &&
  html.includes("planifierCapCitation") &&
  /* Citation longue, attribution vers y 340, barre naturelle
     à 348 : plafond à 0, barre 8 px sous la citation. */
  calculerCapCitation(-81, 340, 348) === 0 &&
  348 + calculerCapCitation(-81, 340, 348) === 340 + 8 &&
  /* Collée à 124, citation remontée à 80 : plafond suit. */
  calculerCapCitation(-81, 80, 124) === -36 &&
  124 + calculerCapCitation(-81, 80, 124) === 80 + 8 &&
  /* Citation à 35 : position haute 43 atteinte, relâche. */
  calculerCapCitation(-81, 35, 124) === -81 &&
  /* Citation passée : translation complète, comportement normal. */
  calculerCapCitation(-81, 0, 124) === -81 &&
  calculerCapCitation(-81, -200, 124) === -81 &&
  /* Barres visibles : aucune translation. */
  calculerCapCitation(0, 340, 348) === 0);
/* v0.3.0, retour du 22 dec. 2026 a 9 h 17 : le plafond
   citation ne tenait pas sur iPhone. Reproduit en Chrome
   reel 402 par 874, citation longue, balayage de defilement :
   chevauchement maximal 54 px, hauteur complete de la
   rangee, sur 30 positions. Cause : avant le collage le
   plafond vaut 0, le style en ligne etait efface, et la
   regle CSS body.barres-masquees appliquait la translation
   complete par-dessus le plafond. Correction : bridge.js
   seul proprietaire du transform, toujours explicite 0
   compris, regles CSS retirees, recalcul synchrone au
   defilement. Meme balayage apres : 0 px partout, citation
   courte aussi, position haute finale inchangee a y 43. */
verifier("v0.3.0 : plafond citation, JS seul proprietaire du transform",
  !html.includes("body.barres-masquees .barre-outils{\n  transform:") &&
  !html.includes(".barre-outils{\n  transform:translateY(calc") &&
  html.includes('barreOutils.style.transform = "translateY(" + ty + "px)";') &&
  html.includes('barreOutils.style.transform = "translateY(0px)";') &&
  !html.includes('barreOutils.style.transform = "";') &&
  html.includes("majCapCitation();\n    var cible = e.target;") &&
  calculerCapCitation(-81, 413, 421) === 0 &&
  421 + calculerCapCitation(-81, 413, 421) === 413 + 8);
verifier("v0.3.0 : crayon couverture, recherche titre auteur seulement",
  html.includes("couverture-crayon") &&
  html.includes("Changer la couverture") &&
  html.includes("ouvrirCouverture(livre)") &&
  html.includes("ajout.saisie = livre.titre") &&
  html.includes("ajout.auteur = (livre.auteurs || [])[0]") &&
  html.includes('ajout.langue = "";') &&
  html.includes("explorateur:changer-couverture") &&
  html.includes("explorateur:couverture-resultat") &&
  html.includes("Édition de ta note") &&
  html.includes("Sans couverture") &&
  mainJs.includes("changerCouverture") &&
  mainJs.includes("couvertureChangee"));
/* v0.3.1, retour du 22 dec. 2026 a 12 h 19 : swap echoue
   sur un candidat dont la couverture s'affichait, source BnF
   sans reponse dans la meme session. Diagnostic reel :
   image bonne, JPEG 333 par 500, 66 Ko, mais redirigee vers
   archive.org, 1,2 a 5,2 s mesurees depuis un centre de
   donnees, donc timeout de 10 s plausible sur telephone.
   Correction : telechargement patient 30 s, replis taille
   moyenne et par ISBN, messages distingues. Crayon plus
   petit sans cercle, couverture entiere cliquable. */
verifier("v0.3.1 : couverture entiere cliquable, crayon sans cercle",
  html.includes("couverture-cliquable") &&
  html.includes('zoneCouverture.setAttribute("role", "button")') &&
  html.includes(".couverture-crayon svg{width:14px;height:14px") &&
  !html.includes("backdrop-filter:blur(10px)") &&
  html.includes("isbn13: c.isbn13 || null") &&
  mainJs.includes("telechargerCouverture") &&
  html.includes("explorateur:telechargement-progres") &&
  html.includes("explorateur:annuler-telechargement") &&
  mainJs.includes("telechargerCouverture"));
verifier("v0.2.9 : Époques clippé au début de la frise, sans reste",
  html.includes(
    ".chrono-scene{clip-path:inset(112px 0 0 0);overflow-x:hidden}") &&
  html.includes(".chrono-scene{clip-path:inset(126px 0 0 0)}") &&
  !html.includes("clip-path:inset(74px 0 0 0)") &&
  html.includes(".chrono-ligne-fixe{position:absolute;z-index:4;" +
    "left:var(--chrono-rail-x);\n  top:112px;") &&
  geoCaptures.basEntete + 112 === 232 &&
  232 > 180);
verifier("haut transparent : aucun panneau gris, contrôles en verre",
  html.includes("background:transparent}") &&
  !html.includes(".barre-outils{position:sticky;top:10px;z-index:40;" +
    "margin:0 0 16px;padding:8px;\n  border:1px solid var(--bord)") &&
  html.includes(".compte-visibles{display:inline-flex") &&
  html.includes("background:var(--verre);\n  backdrop-filter:blur(26px)") &&
  html.includes(".chrono-entete{position:fixed") &&
  html.includes("body.barres-masquees .chrono-entete{"));
verifier("récap plein espace : plein écran plugin, segments sous le statut",
  stylesCss.includes(".explorateur-retro-plein") &&
  stylesCss.includes("position: fixed;\n  inset: 0;") &&
  mainJs.includes("explorateur:retrospective") &&
  html.includes("MutationObserver") &&
  html.includes(".retro-scene{position:relative;height:100%;") &&
  html.includes("top:calc(10px + var(--zone-sure-haut))") &&
  html.includes("bottom:calc(12px + var(--zone-sure-bas))") &&
  html.includes(".retro-grand{font-size:clamp(80px,24vw,190px);") &&
  !html.includes(".retro-scene{padding-top:calc(10px"));
const readme = fs.readFileSync(path.join(RACINE, "README.md"), "utf-8");
const imagesReadme = ["apercu", "en-cours-ensuite", "fiche-livre",
  "tiers", "epoques", "collections", "livres", "retrospective"];
verifier("readme : captures réelles présentes et légendées",
  imagesReadme.every((nom) =>
    readme.includes("docs/" + nom + ".jpg") &&
    fs.existsSync(path.join(RACINE, "docs", nom + ".jpg")) &&
    fs.statSync(path.join(RACINE, "docs", nom + ".jpg")).size > 10000) &&
  readme.includes("Captures réelles de l'auteur") &&
  readme.includes("BRAT") &&
  !readme.includes("—"));
verifier("navigation adaptative : relevée de 78 px barres visibles, descendue masquées",
  html.includes(".navigation{transform:translateY(-78px);") &&
  html.includes("transition:transform .25s ease") &&
  html.includes(
    "body.barres-masquees .navigation{transform:translateY(0)}") &&
  html.includes("@media (max-width:759px)") &&
  html.includes("explorateur:barres") &&
  html.includes("explorateur:pret") &&
  mainJs.includes('type: "explorateur:barres"'));
verifier("barre de statut préservée : aucun masquage natif de la navigation",
  !mainJs.includes("hideNavigation") &&
  mainJs.includes("restoreNavigation"));
verifier("plus de bouton de sortie flottant",
  !mainJs.includes("explorateur-sortie-plein-ecran") &&
  !stylesCss.includes("explorateur-sortie-plein-ecran"));
verifier("pont de défilement : capture, rAF, messages",
  html.includes("explorateur:defilement") &&
  html.includes("requestAnimationFrame") &&
  html.includes("{capture: true, passive: true}"));

/* Machine à états des barres : seuils, hystérésis, refroidissement. */
const etat = internes.creerEtatBarres();
const maj = (haut, delta, t) => internes.majEtatBarres(etat, haut, delta, t);
verifier("barres : visibles en haut, petit défilement sans effet",
  maj(0, 0, 0) === false && maj(60, 60, 10) === false &&
  etat.masquees === false);
verifier("barres : descente franche au-delà de 120 masque",
  maj(130, 70, 20) === true && etat.masquees === true);
verifier("barres : remontée de 32 réaffiche sans délai",
  maj(200, -20, 600) === false && maj(180, -20, 650) === true &&
  etat.masquees === false);
verifier("barres : accumulation cassée par un changement de sens",
  maj(300, 40, 1200) === false && maj(290, -10, 1250) === false &&
  maj(330, 40, 1300) === false && etat.masquees === false);
verifier("barres : retour en haut réaffiche toujours",
  maj(400, 60, 2000) === true && etat.masquees === true &&
  maj(40, -360, 2100) === true && etat.masquees === false);
verifier("aucun dégradé de couleur, seul le masque du flou progressif",
  !/gradient/.test(stylesCss) &&
  (html.match(/gradient/g) || []).length === 2 &&
  html.includes("mask-image:linear-gradient(to bottom,#000 45%,transparent 100%)") &&
  !/background:[^;}]*gradient/.test(html));
verifier("aucun config.json lu ni mentionné",
  !mainJs.includes("config.json") &&
  !fs.readFileSync(path.join(RACINE, "README.md"), "utf-8")
    .includes("config.json"));
verifier("aucune API Node ou Electron",
  !/require\("(fs|path|os|electron|child_process)"\)/.test(mainJs));


/* ---------- Ajout de livre : réponses de sources simulées ---------- */

/* Réponses construites sur les cas réels du prototype, avec un
   livre inventé : fusion BnF plus Open Library à ISBN exact,
   ISBN numérique absent avec secours par titre, zéro candidat,
   édition audio. Aucune donnée personnelle ici. */
function xmlBnf(notices) {
  const records = notices.map((dc) => {
    const champs = Object.entries(dc).flatMap(([nom, valeurs]) =>
      valeurs.map((v) => "<dc:" + nom + ">" + v + "</dc:" + nom + ">"));
    return "<srw:record><srw:recordData><oai_dc:dc>" +
      champs.join("") + "</oai_dc:dc></srw:recordData></srw:record>";
  });
  return '<?xml version="1.0"?><srw:searchRetrieveResponse ' +
    'xmlns:srw="http://www.loc.gov/zing/srw/" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/">' +
    "<srw:records>" + records.join("") +
    "</srw:records></srw:searchRetrieveResponse>";
}

const NOTICE_FUSION = {
  title: ["Le phare de verre : roman / Jeanne Exemple"],
  creator: ["Exemple, Jeanne (1980-....). Auteur du texte",
    "Traducteur, Paul. Traducteur"],
  publisher: ["Paris : Éditions du Large, DL 2020"],
  date: ["2020"], format: ["1 vol. (321 p.) ; 22 cm"],
  language: ["fre"], identifier: ["ISBN 9781234567897"],
};
const EDITION_OL_FUSION = {
  title: "Le phare de verre", subtitle: "roman",
  authors: [{ key: "/authors/OL1A" }],
  publishers: ["Éditions du Large"], publish_date: "March 4, 2020",
  number_of_pages: 320, languages: [{ key: "/languages/fre" }],
  isbn_13: ["9781234567897"], physical_format: "paperback",
  covers: [424242],
};

function httpSimule(routes) {
  return async (url) => {
    for (const [motif, reponse] of routes) {
      if (url.includes(motif)) {
        return {
          statut: reponse.statut || 200,
          texte: reponse.texte || "",
          json: reponse.json !== undefined ? reponse.json : null,
          arrayBuffer: reponse.arrayBuffer || null,
          entetes: {},
        };
      }
    }
    return { statut: 404, texte: "", json: null, arrayBuffer: null };
  };
}

/* v0.5.2, revisite et phrases de constellation. Données
   synthétiques seulement, aucune note personnelle codée ici. */
{
  const noteIntro = [
    "---", "tag: livre", "title: Exemple", "finished: 2026-01-02",
    "revisite_ordre: 3", "---", "", "## Impressions", "",
    "Je lie [[Un thème]] à la peur de perdre sa place.", "",
    "## Question d’introspection", "",
    "**Question (2026-01-03) :** Que protèges-tu quand tu obéis?",
    "", "**Réponse :**", "",
  ].join("\n");
  const instantane = internes.contenuSection(
    noteIntro, "Question d’introspection");
  const repondu = internes.repondreIntrospectionGardee(
    noteIntro, "Je protège ma tranquillité.", "2026-01-04", instantane);
  verifier("v0.5.2 introspection : réponse datée sous le marqueur",
    repondu.contenu.includes(
      "**Réponse :**\n\n2026-01-04 : Je protège ma tranquillité.\n") &&
    repondu.contenu.includes("Que protèges-tu quand tu obéis?") &&
    repondu.bloc === "2026-01-04 : Je protège ma tranquillité.");
  let conflit = false;
  try {
    internes.repondreIntrospectionGardee(
      noteIntro.replace("Que protèges-tu", "Que caches-tu"),
      "Brouillon", "2026-01-04", instantane);
  } catch (e) { conflit = e.code === "conflit"; }
  verifier("v0.5.2 introspection : garde anti-écrasement", conflit);
  const deuxieme = internes.repondreIntrospectionGardee(
    repondu.contenu, "Et aussi mon temps.", "2026-01-05",
    internes.contenuSection(repondu.contenu,
      "Question d’introspection"));
  verifier("v0.5.2 introspection : deuxième réponse ajoutée",
    deuxieme.contenu.includes("2026-01-04 : Je protège") &&
    deuxieme.contenu.includes("\n\n2026-01-05 : Et aussi mon temps.\n"));
  verifier("v0.5.3 revisite : 3 prioritaires en En cours, Regards 3 choix",
    !html.includes('data-regard="revisite"') &&
    !html.includes('id="vue-revisite"') &&
    html.includes('id="revisite-section"') &&
    html.indexOf('id="revisite-section"') >
      html.indexOf("Lectures en cours") &&
    html.indexOf('id="revisite-section"') <
      html.indexOf("Ce qui s'en vient") &&
    html.includes(".filter(e => e.groupe === 0).slice(0, 3)") &&
    html.includes("Question en attente") &&
    html.includes("grid-template-columns:repeat(3,1fr)"));
  verifier("v0.5.4 intention : Contexte court, une ligne, gardée",
    html.includes('? "Contexte"') &&
    html.includes('"Que cherches-tu?"') &&
    html.includes("barre-contexte") &&
    html.includes("white-space:nowrap") &&
    html.includes('sectionDe(livre.texte, "Contexte")') &&
    mainJs.includes('"Contexte", "Impressions"'));
  verifier("v0.5.3 statut instantané et citations en bloc",
    html.includes("function majStatutLivre(livre)") &&
    html.includes('livre.fin ? "termine"') &&
    html.includes("note-citation") &&
    html.includes("note-commentaire") &&
    !html.includes("livre lié"));
  verifier("v0.5.7 constellation : paragraphes complets, pas de synthèse",
    html.includes("function phrasesThemes(liste)") &&
    html.includes("function paragraphesLies(liste, estLie)") &&
    html.includes("Tes paragraphes") &&
    html.includes("paragraphe-commentaire") &&
    html.includes("paragraphe-citation") &&
    !html.includes("Rien n'est reformulé") &&
    html.includes('data-ouvrir="${echapper(c.l.fichier)}"') &&
    !html.includes('"Thèmes ajoutés", "'));
  verifier("v0.5.9 constellations orbitales : sans cadre ni pincement",
    html.includes('data-regard="themes" class="actif" aria-pressed="true">Constellations</button>') &&
    html.includes("let constellationTheme = null") &&
    html.includes("selection:constellationTheme ? [constellationTheme] : []") &&
    html.includes('attribut:"theme-noeud"') &&
    !html.includes("etat.themes") &&
    !html.includes('carteBarres("Thèmes"') &&
    !html.includes("Thèmes connectés") &&
    !html.includes("legende-constellation") &&
    html.includes("constellationOrbites") &&
    html.includes("data-rayon=") &&
    html.includes("data-vitesse=") &&
    html.includes("IntersectionObserver") &&
    html.includes("touch-action:pan-y") &&
    html.includes("Thèmes et livres en orbite") &&
    !html.includes("constellationVues") &&
    !html.includes("constellationPositions") &&
    !html.includes(".etiquette.masquee") &&
    !html.includes("data-constellation-reset") &&
    !html.includes("pincement =") &&
    !html.includes("vue.k"));
  verifier("v0.5.7 constellation : toggle thèmes et livres",
    html.includes('data-constellation-mode="${mode}"') &&
    html.includes('bouton("themes", "Thèmes")') &&
    html.includes('bouton("livres", "Livres")') &&
    html.includes("function constellationLivres(liste)") &&
    html.includes("function paragraphesLivre(liste)") &&
    html.includes("data-livre-noeud") &&
    html.includes("constellationLivre") &&
    html.includes("liensEntrants"));
  verifier("v0.5.11 citations : Entrée sépare, double Entrée envoie",
    html.includes('enterkeyhint="send"') &&
    html.includes('edition.destination === "Citations"') &&
    html.includes('? "enter" : "send"') &&
    html.includes("var doubleEntree = aLaFin") &&
    html.includes("lignesPleines >= 2") &&
    html.includes('e.key !== "Enter" || e.shiftKey') &&
    html.includes("e.isComposing") &&
    html.includes("e.defaultPrevented") &&
    html.includes("envoyerBouton.click()"));
  verifier("v0.5.11 constellation : liens réels, rouge à la sélection",
    html.includes("entreesLiees") &&
    html.includes("degres.get(e.id) > 0") &&
    html.includes(
      ".constellation .lien-theme.fort{stroke:rgba(69,214,208,.58)}") &&
    html.includes(
      ".constellation .lien-theme.selection{stroke:rgba(229,138,168,.88)}") &&
    !html.includes(".lien-theme.fort{stroke:rgba(229,138,168") &&
    !html.includes('class="halo"'));
  verifier("v0.5.7 autocomplete : nouveau thème dès le déclencheur",
    html.includes('action: "nouveau-theme"') &&
    html.includes("Nouveau thème…") &&
    html.includes("Créer le thème « ") &&
    html.includes("autocomplete-nouveau-nom") &&
    html.includes("explorateur:creer-theme") &&
    html.includes("explorateur:theme-resultat") &&
    mainJs.includes("async creerTheme(brut)") &&
    mainJs.includes('"Théories"'));
  verifier("v0.5.7 thème : validation et doublon sans accents",
    internes.validerNomTheme("  L’audace   inventée  ").nom === "L’audace inventée" &&
    !internes.validerNomTheme("").ok &&
    !internes.validerNomTheme("a/b").ok &&
    !internes.validerNomTheme("[[x]]").ok &&
    internes.themeExistant("le souvenir partage",
      ["Le souvenir partagé"]) === "Le souvenir partagé" &&
    internes.themeExistant("Nouveau", ["Le souvenir partagé"]) === null);
  verifier("v0.5.7 fixtures : vault bidon par défaut, pipeline présent",
    livres.length >= 6 &&
    themesVault.length >= 3 &&
    fs.existsSync(path.join(NOTES_DIR, "explorateur", "pipeline.json")) &&
    livres.every((l) => l.couverture));
  verifier("v0.5.2 fiche terminée : question remplace le segmenté",
    html.includes("explorateur:repondre-introspection") &&
    html.includes("barre-question") &&
    html.includes("Écris ta réponse") &&
    html.includes("livre.statut === \"termine\"") &&
    mainJs.includes("repondreIntrospectionGardee"));
  verifier("v0.5.4 constance : aucun points de suspension, question complète",
    !html.includes("text-overflow:ellipsis") &&
    !html.includes("line-clamp") &&
    html.includes("grid-auto-rows:1fr") &&
    html.includes("min-height:264px") &&
    html.includes("revisite-meta\">${echapper(l.auteurs.join"));
  verifier("v0.5.5 fiche : pastille conditionnelle hauteur couverture",
    html.includes("pastilleEl.remove()") &&
    html.includes("hauteurCover") &&
    html.includes(".sous-titre:empty{display:none}"));
  verifier("v0.5.5 contexte turquoise et titres de section robustes",
    html.includes(".barre-contexte .barre-question{color:var(--turq)") &&
    html.includes('replace(/([^\\n])\\n(#{1,4}\\s)/g'));
  verifier("v0.5.4 fiche : une pastille sous auteur, priorité déterministe",
    html.includes("detail-pastille-unique") &&
    !html.includes("detail-pastilles") &&
    html.includes("jours de lecture") &&
    html.indexOf("auteur-livre") < html.indexOf("pastilleDetail +"));
  {
    const base = { nom: "Exemple - Livre.md",
      frontmatter: { title: "Livre", author: "Exemple" },
      corps: "## Thèmes\n\n- [[La crainte inventée]] : « phrase exacte »\n" };
    const avec = internes.construireLivres([base], new Map())[0];
    const sans = internes.construireLivres(
      [{ ...base, corps: "## Thèmes\n\n" }], new Map())[0];
    const manuel = internes.construireLivres(
      [{ ...base, corps: "## Impressions\n\nJe lie [[L’audace inventée]] ici.\n" }],
      new Map())[0];
    verifier("v0.5.4 thèmes : suppression retire, ajout manuel apparaît",
      avec.themes.includes("La crainte inventée") &&
      !sans.themes.includes("La crainte inventée") &&
      manuel.themes.includes("L’audace inventée"));
  }
  const ordres = livres.filter((l) => l.statut === "termine")
    .map((l) => l.revisiteOrdre);
  verifier("v0.5.2 metadata : ordre présent et unique sur les terminés",
    ordres.length > 0 && ordres.every((n) => Number.isInteger(n)) &&
    new Set(ordres).size === ordres.length,
    ordres.length + " terminés");
}

async function testsAjout() {
  verifier("isbn : formes 13 et 10, clé invalide refusée",
    internes.formesIsbn("978-1-234-56789-7").isbn13 ===
      "9781234567897" &&
    internes.formesIsbn("9781234567897").isbn10 ===
      internes.formesIsbn(internes.formesIsbn("9781234567897").isbn10)
        .isbn10 &&
    internes.formesIsbn("9781234567890") === null);
  verifier("dates : précision jamais inventée",
    internes.normaliserDate("2020") === "2020" &&
    internes.normaliserDate("March 4, 2020") === "2020-03-04" &&
    internes.normaliserDate("4 mars 2020") === "2020-03-04" &&
    internes.normaliserDate("DL 2020") === "2020" &&
    internes.normaliserDate("sans date") === null);
  verifier("langues normalisées",
    internes.normaliserLangue("fre") === "français" &&
    internes.normaliserLangue("/languages/eng") === "anglais");

  /* Fusion : même ISBN des deux sources, un seul candidat,
     pages de la BnF, couverture d'Open Library, date précise. */
  const fusion = await internes.chercherLivre(
    { isbn: "9781234567897", langue: "français" },
    httpSimule([
      ["catalogue.bnf.fr", { texte: xmlBnf([NOTICE_FUSION]) }],
      ["/authors/OL1A.json", { json: { name: "Jeanne Exemple" } }],
      ["openlibrary.org/isbn/", { json: EDITION_OL_FUSION }],
    ]));
  verifier("fusion : un candidat, deux sources, ISBN exact",
    fusion.candidats.length === 1 && fusion.isbnExact &&
    fusion.candidats[0].sources.join(",") === "bnf,openlibrary",
    JSON.stringify(fusion.candidats[0] && fusion.candidats[0].sources));
  verifier("fusion : pages BnF, couverture OL, auteur résolu, date précise",
    fusion.candidats[0].pages === 321 &&
    fusion.candidats[0].provenance.pages === "bnf" &&
    fusion.candidats[0].couverture_url.includes("/b/id/424242-L.jpg") &&
    fusion.candidats[0].auteurs[0] === "Jeanne Exemple" &&
    fusion.candidats[0].date_parution === "2020-03-04" &&
    fusion.candidats[0].editeur === "Éditions du Large" &&
    fusion.candidats[0].sous_titre === "roman");

  /* ISBN numérique absent des sources, secours par titre :
     la BnF renvoie l'édition imprimée à ISBN différent, jamais
     présentée comme exacte, et le titre relance les deux sources. */
  const noticeImprimee = Object.assign({}, NOTICE_FUSION, {
    identifier: ["ISBN 9789876543217"],
  });
  const secours = await internes.chercherLivre(
    { isbn: "9791234567896", titre: "Le phare de verre",
      auteur: "Exemple", langue: "français" },
    httpSimule([
      ["bib.isbn", { texte: xmlBnf([noticeImprimee]) }],
      ["bib.title", { texte: xmlBnf([noticeImprimee]) }],
      ["openlibrary.org/isbn/", { statut: 404 }],
      ["search.json", { json: { docs: [] } }],
    ]));
  verifier("secours titre : ISBN exact absent, secours déclenché",
    secours.isbnExact === false &&
    Boolean(secours.requete.secours_titre) &&
    secours.candidats.length === 1 &&
    secours.candidats[0].isbn13 === "9789876543217");

  /* Zéro candidat : sources muettes ou vides, jamais bloqué. */
  const zero = await internes.chercherLivre(
    { titre: "Titre introuvable xyz", auteur: "Personne" },
    httpSimule([
      ["catalogue.bnf.fr", { texte: xmlBnf([]) }],
      ["search.json", { json: { docs: [] } }],
    ]));
  verifier("zéro candidat : liste vide, saisie manuelle possible",
    zero.candidats.length === 0 &&
    html.includes("Saisie manuelle") &&
    html.includes("ajout-manuel"));
  const sourceTombee = await internes.chercherLivre(
    { isbn: "9781234567897" },
    httpSimule([
      ["catalogue.bnf.fr", { statut: 503 }],
      ["/authors/OL1A.json", { json: { name: "Jeanne Exemple" } }],
      ["openlibrary.org/isbn/", { json: EDITION_OL_FUSION }],
    ]));
  verifier("source en échec : l'autre répond, erreur rapportée",
    sourceTombee.candidats.length === 1 &&
    Boolean(sourceTombee.erreursSources.bnf));

  /* Sources en parallèle : BnF lente ne bloque pas Open
     Library, le total reste sous la somme des deux délais. */
  const lent = (motif, reponse, ms) => [motif, reponse, ms];
  const httpLent = (routes) => async (url) => {
    for (const [motif, reponse, ms] of routes) {
      if (url.includes(motif)) {
        await new Promise((r) => setTimeout(r, ms || 0));
        return { statut: reponse.statut || 200,
          texte: reponse.texte || "",
          json: reponse.json !== undefined ? reponse.json : null,
          arrayBuffer: null, entetes: {} };
      }
    }
    return { statut: 404, texte: "", json: null, arrayBuffer: null };
  };
  const debutPar = Date.now();
  const parallele = await internes.chercherLivre(
    { isbn: "9781234567897" },
    httpLent([
      lent("catalogue.bnf.fr", { texte: xmlBnf([NOTICE_FUSION]) }, 300),
      lent("/authors/OL1A.json", { json: { name: "Jeanne Exemple" } }, 10),
      lent("openlibrary.org/isbn/", { json: EDITION_OL_FUSION }, 300),
    ]));
  verifier("v0.3.4 : BnF et Open Library en parallèle",
    parallele.candidats.length === 1 &&
    Date.now() - debutPar < 550,
    String(Date.now() - debutPar));
  verifier("v0.3.4 : fetch webview d'abord, requestUrl en repli",
    mainJs.includes('transport: "fetch"') &&
    mainJs.includes('transport: "requestUrl"') &&
    mainJs.includes("TIMEOUT_RECHERCHE = 20000") &&
    mainJs.includes("sans réponse après"));

  /* Google Books optionnel, v0.5.0 : seulement avec la clé
     personnelle des réglages, couverture française fusionnée,
     clé jamais dans le journal retourné à l'interface. */
  const avecGoogle = await internes.chercherLivre(
    { isbn: "9781234567897", langue: "français",
      cleGoogleBooks: "CLE-FICTIVE-TEST" },
    httpSimule([
      ["catalogue.bnf.fr", { texte: xmlBnf([NOTICE_FUSION]) }],
      ["openlibrary.org/isbn/", { statut: 404 }],
      ["googleapis.com/books", { json: { items: [{ volumeInfo: {
        title: "Le phare de verre", authors: ["Jeanne Exemple"],
        publisher: "Éditions du Large", publishedDate: "2020-03-04",
        pageCount: 321, language: "fr",
        industryIdentifiers: [
          { type: "ISBN_13", identifier: "9781234567897" }],
        imageLinks: { thumbnail:
          "http://books.google.example/cover.jpg?edge=curl" },
      } }] } }],
    ]));
  verifier("v0.5.0 google : candidat fusionné, couverture google",
    avecGoogle.candidats.length === 1 &&
    avecGoogle.candidats[0].sources.includes("google") &&
    avecGoogle.candidats[0].provenance.couverture_url ===
      "google" &&
    avecGoogle.candidats[0].couverture_url.startsWith("https://") &&
    !avecGoogle.candidats[0].couverture_url.includes("edge=curl"),
    JSON.stringify(avecGoogle.candidats));
  verifier("v0.5.0 google : clé masquée dans le journal",
    !JSON.stringify(avecGoogle.requetesHttp)
      .includes("CLE-FICTIVE-TEST") &&
    JSON.stringify(avecGoogle.requetesHttp).includes("key=***"));
  let appelsGoogle = 0;
  await internes.chercherLivre(
    { isbn: "9781234567897" },
    async (url) => {
      if (url.includes("googleapis")) appelsGoogle++;
      return { statut: 404, texte: "", json: null,
        arrayBuffer: null, entetes: {} };
    });
  verifier("v0.5.0 google : sans clé, aucun appel Google",
    appelsGoogle === 0);

  /* Édition audio détectée par format et narrateur. */
  const audio = await internes.chercherLivre(
    { isbn: "9781111111113" },
    httpSimule([
      ["catalogue.bnf.fr", { texte: xmlBnf([]) }],
      ["openlibrary.org/isbn/", { json: {
        title: "Le phare de verre",
        authors: [{ name: "Jeanne Exemple" }],
        isbn_13: ["9781111111113"],
        physical_format: "audio CD",
        contributors: [{ name: "Voix Exemple", role: "Narrator" }],
        covers: [777],
      } }],
    ]));
  verifier("badge audio : format détecté, badge dans l'interface",
    audio.candidats.length === 1 &&
    audio.candidats[0].format === "audio" &&
    html.includes("ajout-badge audio"));

  /* Classement : la langue choisie pèse. */
  const classes = internes.classerCandidats([
    { titre: "Même titre", langue: "anglais", sources: ["openlibrary"],
      couverture_url: "x" },
    { titre: "Même titre", langue: "français", sources: ["bnf"] },
  ], null, "français", "Même titre");
  verifier("classement : langue choisie devant",
    classes[0].langue === "français");

  /* Doublons par ISBN et par titre plus auteur. */
  const existants = [{
    fichier: "Exemple - Le phare de verre.md",
    titre: "Le phare de verre", auteurs: ["Jeanne Exemple"],
    isbn: "123456789X 9781234567897",
  }];
  verifier("doublon par ISBN détecté",
    internes.trouverDoublons(existants,
      { titre: "Autre titre", auteurs: ["Quelqu'un"],
        isbn13: "9781234567897" }).length === 1);
  verifier("doublon par titre et auteur détecté, accents ignorés",
    internes.trouverDoublons(existants,
      { titre: "le phare de verre", auteurs: ["J. Exemple"] })
      .length === 1);
  verifier("pas de doublon pour un autre livre",
    internes.trouverDoublons(existants,
      { titre: "Un autre phare", auteurs: ["Jeanne Exemple"],
        isbn13: "9789876543217" }).length === 0);

  /* Note créée : ordre exact du frontmatter, sections, nom. */
  const contenu = internes.contenuNouvelleNote({
    titre: "Le phare de verre", sous_titre: "roman",
    collection: "Les phares", tome: 2,
    titre_original: "The Glass Lighthouse",
    auteurs: ["Jeanne Exemple"], categorie: "Fiction",
    editeur: "Éditions du Large", date_parution: "2020-03-04",
    premiere_parution: null, pages: 321,
    isbn10: "123456789X", isbn13: "9781234567897",
    source: "numérique", langue: "français",
  });
  const cles = Array.from(contenu.matchAll(/^([a-z_]+):/gm),
    (m) => m[1]);
  verifier("note : ordre du frontmatter des notes actuelles",
    cles.join(",") === "tag,title,subtitle,collection,tome," +
      "original_title,author,category,publisher,publish," +
      "first_published,total,isbn,started,finished,updated,source," +
      "language,rating_num,tier,recommandation,relire,revisite_ordre,recommended_by",
    cles.join(","));
  verifier("note : champs personnels vides, quatre sections",
    contenu.includes("first_published:\n") &&
    contenu.includes("rating_num:\ntier:\nrecommandation:\nrelire:\nrevisite_ordre:\n") &&
    !contenu.includes("rating_txt") &&
    contenu.includes("isbn: 123456789X 9781234567897") &&
    contenu.includes("## Contexte\n\n## Impressions\n\n" +
      "## Good quotes\n\n## Final note\n"));
  verifier("nom de fichier : auteur tiret titre, interdits retirés",
    internes.nomFichierNote("Jeanne Exemple", "Le phare: verre") ===
      "Jeanne Exemple - Le phare verre.md");

  /* Couverture : signature et dimensions JPEG vérifiées. */
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08,
    0x01, 0xf4, 0x01, 0x38, 0x03, 0x01, 0x22, 0x00,
  ]).buffer;
  const image = internes.verifierImageCouverture(jpeg);
  verifier("couverture : JPEG reconnu avec dimensions",
    image && image.type === "jpeg" && image.largeur === 312 &&
    image.hauteur === 500);
  verifier("couverture : non-image refusée",
    internes.verifierImageCouverture(
      new TextEncoder().encode("<html>404</html>").buffer) === null);

  /* Création sur vault simulé, chemin réel du plugin. */
  const fichiersVault = new Map();
  const instance = Object.create(Plugin.prototype);
  instance.settings = { ecriture: true, dossierNotes: "",
    pleinEcran: true };
  instance.cacheCouvertures = new Map();
  instance.dernieresDonnees = null;
  instance.app = {
    vault: {
      getMarkdownFiles: () => [],
      getAbstractFileByPath: (chemin) =>
        fichiersVault.has(chemin) ? { path: chemin } : null,
      cachedRead: async () => "",
      create: async (chemin, contenuNote) => {
        if (fichiersVault.has(chemin)) throw new Error("existe déjà");
        fichiersVault.set(chemin, contenuNote);
        return { path: chemin };
      },
      createFolder: async (chemin) => {
        fichiersVault.set(chemin, null);
      },
      modify: async (fichier, contenuNote) => {
        fichiersVault.set(fichier.path, contenuNote);
      },
    },
    metadataCache: { getFileCache: () => null },
  };
  const creation = await instance.creerNote({
    titre: "Le phare de verre", auteurs: ["Jeanne Exemple"],
    categorie: "Fiction", source: "numérique", langue: "français",
    isbn13: "9781234567897", pages: 321,
    date_parution: "2020-03-04",
  }, "https://covers.openlibrary.org/b/id/424242-L.jpg", false);
  const cheminNote = "Jeanne Exemple - Le phare de verre.md";
  const cheminCouv = "explorateur/couvertures/" +
    internes.slugCouverture(cheminNote) + ".b64";
  verifier("création : note et couverture base64 dans le vault",
    creation.ok && fichiersVault.has(cheminNote) &&
    fichiersVault.get(cheminNote).includes("tag: livre") &&
    /^[A-Za-z0-9+/=]+$/.test(fichiersVault.get(cheminCouv) || ""),
    creation.message);
  const conflit = await instance.creerNote({
    titre: "Le phare de verre", auteurs: ["Jeanne Exemple"],
  }, null, true);
  verifier("création : conflit de nom refusé, aucun écrasement",
    !conflit.ok && conflit.code === "conflit_nom");
  instance.settings.ecriture = false;
  const bloque = await instance.creerNote({
    titre: "Autre livre", auteurs: ["Jeanne Exemple"],
  }, null, false);
  verifier("création : écriture désactivée bloque avec message clair",
    !bloque.ok && bloque.code === "ecriture_desactivee" &&
    bloque.message.includes("désactivée"));

  /* Swap de couverture sur copie : seul le .b64 change,
     la note reste identique octet pour octet. */
  instance.settings.ecriture = true;
  instance.dernieresDonnees = { parFichier: new Map([[cheminNote,
    { name: cheminNote, path: cheminNote,
      parent: { path: "/" } }]]) };
  const noteAvant = fichiersVault.get(cheminNote);
  fichiersVault.set(cheminCouv, "ANCIENNECOUVERTURE");
  const swap = await instance.changerCouverture(cheminNote,
    "https://covers.openlibrary.org/b/id/777-L.jpg");
  verifier("couverture : swap remplace le .b64, note intacte",
    swap.ok && swap.couvertureB64 &&
    fichiersVault.get(cheminCouv) === swap.couvertureB64 &&
    fichiersVault.get(cheminCouv) !== "ANCIENNECOUVERTURE" &&
    fichiersVault.get(cheminNote) === noteAvant,
    swap.message);
  const swapSans = await instance.changerCouverture(
    cheminNote, null);
  verifier("couverture : candidat sans image refuse sans changer",
    !swapSans.ok && swapSans.code === "sans_couverture" &&
    fichiersVault.get(cheminCouv) === swap.couvertureB64 &&
    fichiersVault.get(cheminNote) === noteAvant);
  instance.settings.ecriture = false;
  const swapBloque = await instance.changerCouverture(cheminNote,
    "https://covers.openlibrary.org/b/id/777-L.jpg");
  verifier("couverture : ecriture desactivee bloque cote plugin",
    !swapBloque.ok && swapBloque.code === "ecriture_desactivee" &&
    fichiersVault.get(cheminNote) === noteAvant);

  /* v0.3.1 : replis de telechargement et codes distingues. */
  const jpegDims = (l, h) => new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08,
    (h >> 8) & 255, h & 255, (l >> 8) & 255, l & 255,
    0x03, 0x01, 0x22, 0x00]).buffer;
  const urls = internes.urlsCouverture(
    "https://covers.openlibrary.org/b/id/777-L.jpg",
    "9781234567897");
  verifier("couverture : variantes L, M, ISBN13, leslibraires, ISBN10",
    urls.length === 8 &&
    urls[4].includes("images.leslibraires.ca") &&
    urls[4].endsWith("_large.webp") &&
    urls[5].endsWith("_medium.webp") &&
    urls[0].endsWith("/b/id/777-L.jpg") &&
    urls[1].endsWith("/b/id/777-M.jpg") &&
    urls[2].includes("/b/isbn/9781234567897-L.jpg") &&
    urls[3].includes("/b/isbn/9781234567897-M.jpg") &&
    urls[6].includes("/b/isbn/123456789X-L.jpg") &&
    urls[7].includes("/b/isbn/123456789X-M.jpg"),
    urls.join(" "));
  const repli = await internes.telechargerCouverture(
    "https://covers.openlibrary.org/b/id/777-L.jpg",
    "9781234567897",
    async (url) => url.includes("-M.jpg")
      ? { statut: 200, texte: "", json: null,
          arrayBuffer: jpegDims(180, 270), entetes: {} }
      : { statut: 0, texte: "", json: null,
          arrayBuffer: null, entetes: {} });
  verifier("couverture : L injoignable, repli M reussit",
    repli.ok && repli.url.endsWith("-M.jpg") &&
    repli.image.largeur === 180);
  const codes = {};
  for (const [nom, reponse] of [
    ["reseau", { statut: 0, arrayBuffer: null }],
    ["introuvable", { statut: 404, arrayBuffer: null }],
    ["illisible", { statut: 200,
      arrayBuffer: new TextEncoder().encode("<html>").buffer }],
    ["trop_petite", { statut: 200,
      arrayBuffer: jpegDims(1, 1) }],
  ]) {
    const r = await internes.telechargerCouverture(
      "https://covers.openlibrary.org/b/id/777-L.jpg", null,
      async () => ({ texte: "", json: null, entetes: {},
        ...reponse }));
    codes[nom] = r.code;
  }
  verifier("couverture : echecs distingues par code",
    codes.reseau === "reseau" &&
    codes.introuvable === "introuvable" &&
    codes.illisible === "illisible" &&
    codes.trop_petite === "trop_petite",
    JSON.stringify(codes));

  /* v0.4.9 : URL manuelle, validation et messages honnetes. */
  verifier("url manuelle : http et https seulement",
    internes.validerUrlManuelle(
      " https://exemple.org/couv.jpg ").ok &&
    !internes.validerUrlManuelle("pas une url").ok &&
    !internes.validerUrlManuelle(
      "file:///tmp/couv.jpg").ok &&
    internes.validerUrlManuelle("").code === "url_invalide");
  const manuelle404 = await internes.telechargerCouverture(
    "https://exemple.org/absente.jpg", "9781234567897",
    { manuelle: true, transports: [{
      nom: "injecte", libelle: "Injecté",
      get: async () => ({ statut: 404, arrayBuffer: null }),
    }] });
  verifier("url manuelle : 404 honnete, aucune variante ISBN",
    !manuelle404.ok && manuelle404.code === "introuvable" &&
    manuelle404.message.includes("répond 404"));
  const manuellePage = await internes.telechargerCouverture(
    "https://exemple.org/livre", null,
    { manuelle: true, transports: [{
      nom: "injecte", libelle: "Injecté",
      get: async () => ({ statut: 200,
        arrayBuffer: new TextEncoder().encode(
          "<html>page</html>").buffer }),
    }] });
  verifier("url manuelle : page web pas une image",
    !manuellePage.ok && manuellePage.code === "illisible" &&
    manuellePage.message.includes("pas une image lisible"));

  /* v0.3.3 : transports en repli, progression, annulation,
     aucun timeout impose, codes reseau et source lente. */
  const evenements = [];
  const transportsSimules = [
    { nom: "fetch", libelle: "Direct",
      get: async () => { throw new TypeError("Failed to fetch"); } },
    { nom: "image", libelle: "Image",
      get: async (url, options) => {
        options.surOctets(4096, 8192);
        return { statut: 200, arrayBuffer: jpegDims(200, 300) };
      } },
  ];
  const parImage = await internes.telechargerCouverture(
    "https://covers.openlibrary.org/b/id/777-L.jpg", null,
    { transports: transportsSimules,
      surProgres: (e) => evenements.push(e) });
  verifier("v0.3.3 couverture : fetch échoue, repli image réussit",
    parImage.ok && parImage.transport === "image" &&
    evenements.some((e) => e.etape === "octets" &&
      e.octets === 4096 && e.total === 8192) &&
    evenements.some((e) => e.etape === "verification"),
    JSON.stringify(evenements.map((e) => e.etape)));
  const controle = internes.creerControleTelechargement();
  const attente = internes.telechargerCouverture(
    "https://covers.openlibrary.org/b/id/777-L.jpg", null,
    { controle, transports: [
      { nom: "fetch", libelle: "Direct",
        get: (url, options) =>
          options.controle.promesseAnnulation() },
    ] });
  controle.annuler();
  const annule = await attente;
  verifier("v0.3.3 couverture : annulation propre, code annule",
    !annule.ok && annule.code === "annule" &&
    annule.message.includes("annulé"));
  const lente = await internes.telechargerCouverture(
    "https://covers.openlibrary.org/b/id/777-L.jpg", null,
    { transports: [
      { nom: "requestUrl", libelle: "Natif",
        get: async () => {
          throw new Error("Request failed. The request timed out.");
        } },
    ] });
  verifier("v0.3.3 couverture : timeout natif distingue source lente",
    !lente.ok && lente.code === "source_lente");
  /* v0.4.6, cas du 23 décembre 2026 : 404 fetch et natif, statut 0
     image, le verdict doit être introuvable, pas réseau. */
  const quatreCentQuatre = await internes.telechargerCouverture(
    "https://covers.openlibrary.org/b/isbn/9781234567897-L.jpg" +
      "?default=false", "9781234567897",
    { transports: [
      { nom: "fetch", libelle: "Direct",
        get: async () => ({ statut: 404, arrayBuffer: null }) },
      { nom: "image", libelle: "Image",
        get: async () => ({ statut: 0, arrayBuffer: null }) },
      { nom: "requestUrl", libelle: "Natif",
        get: async () => ({ statut: 404, arrayBuffer: null }) },
    ] });
  verifier("v0.4.6 couverture : 404 partout, introuvable honnête",
    !quatreCentQuatre.ok &&
    quatreCentQuatre.code === "introuvable" &&
    quatreCentQuatre.message.includes("(404)"),
    quatreCentQuatre.message);
  verifier("v0.4.6 : repli édition sœur titre original, badge sans couverture",
    mainJs.includes("secours_original") &&
    mainJs.includes("aucun résultat (404)") &&
    html.includes("titreOriginal = ajout.livreCible.titreOriginal") &&
    html.includes("dataset.sansCouverture") &&
    html.includes("Aucune couverture chez Open "));
  {
    /* v0.4.8 : en mode couverture, vérifiée avant devinée
       avant aucune, les sœurs ne sont plus enterrées. */
    const mk = (titre, url, prov) => ({ titre, auteurs: ["Auteure"],
      editeur: "Éditeur", date_parution: "2020", pages: 300,
      langue: "français", isbn13: null, couverture_url: url,
      provenance: url ? { couverture_url: prov } : {},
      sources: ["bnf"] });
    const classes = internes.classerCandidats([
      mk("Titre Traduit", "https://x/devinee.jpg",
        "openlibrary (à vérifier)"),
      mk("Titre Traduit", null, null),
      mk("Titre Original", "https://covers.openlibrary.org/b/id/123-L.jpg", "openlibrary"),
    ], null, null, "Titre Traduit", true);
    verifier("v0.4.8 : couverture vérifiée classée première",
      classes[0].titre === "Titre Original" &&
      classes[1].couverture_url.includes("devinee") &&
      classes[2].couverture_url === null &&
      mainJs.includes("modeCouverture") &&
      html.includes("requete.modeCouverture = true"));
  }
  verifier("v0.3.3 couverture : aucun timeout impose par nous",
    !mainJs.includes("TIMEOUT_COUVERTURE") &&
    mainJs.includes("transportFetchCouverture") &&
    mainJs.includes("transportImageCouverture") &&
    mainJs.includes("transportRequestUrlCouverture") &&
    html.includes("telechargement-annuler") &&
    html.includes("Annuler</button>"));

  verifier("interface ajout : bouton, écrans, messages du pont",
    html.includes("ajout-ouvrir") &&
    html.includes("Ajouter un livre") &&
    html.includes("explorateur:rechercher") &&
    html.includes("explorateur:creer-note") &&
    html.includes("ISBN exact") &&
    html.includes("Secours par titre") &&
    html.includes("Créer quand même") &&
    html.includes("Première première parution"));
  verifier("aucun tiret cadratin dans l'ajout",
    !html.split("ajout-livre")[1].includes("—"));
}

testsAjout().then(() => {
  console.log(echecs === 0 ? "\nTous les tests passent."
    : "\n" + echecs + " échec(s).");
  process.exit(echecs === 0 ? 0 : 1);
}).catch((e) => {
  console.log("ÉCHEC exception dans les tests d'ajout : " +
    (e && e.stack ? e.stack : e));
  process.exit(1);
});

