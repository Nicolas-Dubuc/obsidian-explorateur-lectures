"use strict";
/*
 * Module partage obsidian-iphone-utils : ecriture chirurgicale
 * dans les notes, garde anti-ecrasement. Deux gardes prouvees
 * dans les deux plugins, unifiees ici :
 * - instantane de section ou de champ, explorateur : la valeur
 *   relue au moment d'ecrire doit etre celle vue a l'ouverture ;
 * - empreinte SHA-256 du fichier entier, Card Maker : le
 *   fichier relu doit avoir la meme empreinte qu'a la lecture.
 * Dans les deux cas, refus propre, rien n'est ecrase, le
 * brouillon reste cote interface, pret a reessayer.
 *
 * Frontmatter edite ligne par ligne, jamais processFrontMatter
 * qui reecrit le YAML a sa facon et aplatit les types : seuls
 * les champs modifies sont reecrits, toutes les autres lignes
 * preservees octet pour octet, cle en double ou forme
 * inattendue refusee proprement. Ajout en fin de section
 * seulement, annulation du bloc exact insere seulement.
 * Aucun nom de champ ni de section de plugin code ici.
 * Copie vendoree, voir src/shared/VERSION.
 */
const EcriturePartagee = (() => {
  function erreurConflit(message) {
    const erreur = new Error(message);
    erreur.code = "conflit";
    return erreur;
  }

  /* Empreinte SHA-256 hexadecimale, crypto.subtle dans
     Obsidian, repli Node pour les tests hors Obsidian. */
  async function sha256Hex(texte) {
    const data = new TextEncoder().encode(String(texte));
    if (typeof crypto !== "undefined" && crypto.subtle &&
        crypto.subtle.digest) {
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    const nodeCrypto = require("crypto");
    return nodeCrypto.createHash("sha256")
      .update(String(texte), "utf8").digest("hex");
  }

  /*
   * Ecriture gardee par empreinte : relire, comparer, ecrire
   * seulement si inchange. options : lire() -> contenu ou
   * null si absent, ecrire(contenu), baseHash ou baseContent,
   * newContent. Rend {ok:true} ou {ok:false, raison:
   * "absent" ou "conflit", brouillon: newContent}.
   */
  async function ecrireSiInchange(options) {
    const actuel = await options.lire();
    if (actuel === null || actuel === undefined) {
      return { ok: false, raison: "absent",
        brouillon: options.newContent };
    }
    const empreinteActuelle = await sha256Hex(actuel);
    const empreinteBase = options.baseHash ||
      (await sha256Hex(options.baseContent || ""));
    if (empreinteActuelle !== empreinteBase) {
      return { ok: false, raison: "conflit",
        brouillon: options.newContent };
    }
    await options.ecrire(options.newContent);
    return { ok: true };
  }

  /* ---------- Frontmatter ligne par ligne ---------- */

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
    return v === "" ? null : v;
  }

  /* Champs de premier niveau : debut, fin de bloc (lignes
     indentees et items de liste), valeur lue liste ou
     scalaire. Null si une cle apparait en double. */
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
    if (typeof valeur === "number" || typeof valeur === "boolean") {
      return [cle + ": " + valeur];
    }
    return [cle + ": " + scalaireYaml(valeur)];
  }

  function valeursEgales(a, b) {
    const na = a === undefined ? null : a;
    const nb = b === undefined ? null : b;
    if (Array.isArray(na) || Array.isArray(nb)) {
      return Array.isArray(na) && Array.isArray(nb) &&
        na.length === nb.length &&
        na.every((v, i) => String(v) === String(nb[i]));
    }
    if (na === null || nb === null) return na === nb;
    return String(na) === String(nb);
  }

  /*
   * Applique les seuls champs demandes et modifies. Un champ
   * absent de l'objet n'est jamais touche, envoi partiel
   * seulement. Sans changement, contenu identique a l'octet.
   * Leve si frontmatter illisible ou ambigu.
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
    const { lignes, fermeture, finLigne } = decoupe;
    const remplacements = [];
    for (const cle of Object.keys(champs || {})) {
      const nouvelle = champs[cle] === undefined ? null : champs[cle];
      const champ = existants.get(cle);
      const actuelle = champ ? champ.valeur : null;
      if (valeursEgales(actuelle, nouvelle)) continue;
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

  function valeurChamp(contenu, cle) {
    const decoupe = decouperFrontmatter(contenu);
    if (!decoupe) return null;
    const existants = champsFrontmatter(decoupe);
    if (!existants) return null;
    const champ = existants.get(cle);
    return champ ? champ.valeur : null;
  }

  /* Micro-edition d'un champ avec garde instantane : la
     valeur relue doit etre celle vue a l'ouverture. */
  function editerChampGarde(contenu, cle, valeur, instantane) {
    const actuelle = valeurChamp(contenu, cle);
    if (!valeursEgales(actuelle, instantane)) {
      throw erreurConflit(
        "le champ a changé depuis l'ouverture, rien n'a été écrasé.");
    }
    const champs = {};
    champs[cle] = valeur;
    return appliquerEditionFrontmatter(contenu, champs);
  }

  /* ---------- Sections du corps ---------- */

  function echapperRegex(texte) {
    return String(texte).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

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
      "^(#{1,4}[ \\t]+" + echapperRegex(nom) +
      "[ \\t]*\\n)([\\s\\S]*?)(?=^#{1,4}[ \\t]+|(?![\\s\\S]))", "m");
    const m = corps.match(re);
    if (!m) return null;
    return {
      debutTitre: debutCorps + m.index,
      debutContenu: debutCorps + m.index + m[1].length,
      fin: debutCorps + m.index + m[0].length,
      contenu: m[2],
    };
  }

  function contenuSection(contenu, nom) {
    const section = sectionDansContenu(contenu, nom);
    return section ? section.contenu.trim() : "";
  }

  /*
   * Bloc d'ajout. Sans citation, texte tel quel. Avec citation,
   * convention tranchee : une seule ligne, texte exact cite
   * prefixe >. Deux parties separees par Entrée ou ligne vide,
   * la premiere commentaire plain, la deuxieme texte exact
   * cite, chaque ligne prefixee >.
   */
  function blocAjout(texte, citation) {
    const propre = String(texte || "").replace(/\r\n/g, "\n").trim();
    if (!propre) {
      const erreur = new Error("texte vide, rien n'a été ajouté.");
      erreur.code = "texte_vide";
      throw erreur;
    }
    if (!citation) return propre;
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

  /*
   * Ajout en fin de section, garde instantane optionnelle,
   * section absente creee a la fin. Rend {contenu, bloc,
   * section, creee}, le bloc exact sert a l'annulation.
   */
  function ajouterASection(contenu, nom, texte, options) {
    const opts = options || {};
    if (opts.instantane !== null && opts.instantane !== undefined &&
        contenuSection(contenu, nom) !== String(opts.instantane).trim()) {
      throw erreurConflit(
        "la section a changé depuis l'ouverture, rien n'a été " +
        "écrasé. Ton brouillon est conservé.");
    }
    const bloc = blocAjout(texte, opts.citation);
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

  /* Annulation : retire le bloc exact insere, et seulement
     lui. Modifie, en double ou introuvable, refus propre. */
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

  /* Correction d'une seule section avec garde instantane. */
  function editerSectionGardee(contenu, nom, nouveau, instantane) {
    if (contenuSection(contenu, nom) !==
        String(instantane || "").trim()) {
      throw erreurConflit(
        "la section a changé depuis l'ouverture, rien n'a été " +
        "écrasé. Ton brouillon est conservé, recharge la " +
        "section pour réessayer.");
    }
    const texte = String(contenu);
    const section = sectionDansContenu(texte, nom);
    const propre = String(nouveau || "").replace(/\s+$/, "");
    if (!section) {
      let base = texte;
      if (base && !base.endsWith("\n")) base += "\n";
      if (base && !base.endsWith("\n\n")) base += "\n";
      return base + "## " + nom + "\n\n" +
        (propre ? propre + "\n" : "");
    }
    const apres = texte.slice(section.fin);
    const suffixe = apres ? "\n\n" : "\n";
    return texte.slice(0, section.debutContenu) +
      (propre ? "\n" + propre + suffixe : "\n") + apres;
  }

  return {
    sha256Hex, ecrireSiInchange,
    appliquerEditionFrontmatter, valeurChamp, editerChampGarde,
    sectionDansContenu, contenuSection, blocAjout,
    ajouterASection, retirerBlocExact, editerSectionGardee,
  };
})();

/* __EXPORTS_PARTAGES__ */
if (typeof module !== "undefined" && module.exports) {
  module.exports = EcriturePartagee;
}
