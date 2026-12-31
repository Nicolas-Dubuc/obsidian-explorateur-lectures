"use strict";
/*
 * Module partage obsidian-iphone-utils : autocomplete de
 * wikiliens, prouve au doigt dans l'explorateur de lectures.
 * Declencheurs [[ et @ dans un champ texte, insertion du
 * wikilien exact, recherche sans accents ni casse, panneau
 * au-dessus du champ qui ne vole jamais le focus, Entrée
 * choisit quand le panneau est ouvert sans envoyer.
 *
 * Les sources appartiennent au plugin : options.suggestions()
 * rend [{type, cible, titre, detail, bonus}] lues dans ses
 * notes seulement, rien de code en dur ici. La creation d'une
 * nouvelle cible des le declencheur est optionnelle :
 * options.onCreer(nom) -> Promise<cible ou null>, le plugin
 * cree la page vide et resout les doublons accents et casse,
 * ou rend la cible existante.
 *
 * Sources par declencheur, demande Nicolas 30 dec. 2026 :
 * options.suggestionsPour(type) ou [[ et @ ont des sources
 * differentes, par exemple cartes sur [[ et icones sur @.
 * options.insertionPour(suggestion, declencheur) rend le texte
 * exact a inserer, defaut wikilien [[cible]].
 * options.onCreerPour(type, nom) et options.labelsPour(type)
 * parametrent creation et libelles par declencheur.
 * suggestion.apercuHtml, optionnel, est insere tel quel a
 * gauche, le plugin le sanitise, apercu d'icone par exemple.
 * Copie vendoree, voir src/shared/VERSION.
 */
const AutocompletePartage = (() => {
  function normaliserRecherche(texte) {
    return String(texte || "").toLowerCase()
      .replace(/œ/g, "oe").replace(/æ/g, "ae")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[’']/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  }

  /*
   * Declencheur au curseur : dernier [[ ou @ avant le curseur.
   * Le @ exige un blanc ou une ouvrante avant lui, pour ne pas
   * declencher dans un courriel. Requete bornee a 60, sans
   * saut de ligne ni crochet fermant.
   */
  function declencheurLien(value, curseur) {
    if (curseur === null || curseur === undefined) return null;
    const avant = String(value || "").slice(0, curseur);
    const iCrochets = avant.lastIndexOf("[[");
    const iArobase = avant.lastIndexOf("@");
    const debut = Math.max(iCrochets, iArobase);
    if (debut < 0) return null;
    const type = debut === iCrochets && iCrochets >= iArobase
      ? "[[" : "@";
    if (type === "@" && debut > 0 &&
        !/[\s(«"“]/.test(avant.charAt(debut - 1))) return null;
    const requete = avant.slice(debut + type.length);
    if (requete.length > 60 || /[\n\]]/.test(requete)) return null;
    if (type === "@" && !/^[\p{L}\p{N} '\-]*$/u.test(requete)) return null;
    return { debut, fin: curseur, type, requete };
  }

  /*
   * Classement : exact, prefixe, debut de mot, tous les mots,
   * bonus par suggestion (options.bonus ou s.bonus) pour
   * favoriser un type, tri alphabetique francais a egalite,
   * huit resultats. La cle de recherche est s.cle si fournie,
   * sinon titre, cible et detail normalises.
   */
  function classerSuggestions(liste, requete, options) {
    const q = normaliserRecherche(requete);
    const mots = q ? q.split(" ") : [];
    const limite = (options && options.limite) || 8;
    return (liste || []).map((s) => {
      const cle = s.cle || normaliserRecherche(
        (s.cible || "") + " " + (s.titre || "") + " " + (s.detail || ""));
      let score = 0;
      if (!q) score = 1;
      else if (cle === q) score = 100;
      else if (cle.indexOf(q) === 0) score = 80;
      else if ((" " + cle).indexOf(" " + q) >= 0) score = 60;
      else if (mots.every((m) => cle.indexOf(m) >= 0)) score = 40;
      else return null;
      score += s.bonus || 0;
      return { s, score };
    }).filter(Boolean).sort((a, b) =>
      b.score - a.score ||
      String(a.s.titre || "").localeCompare(String(b.s.titre || ""), "fr")
    ).slice(0, limite).map((x) => x.s);
  }

  function echapper(texte) {
    return String(texte || "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /*
   * Installe l'autocomplete sur un champ.
   * options : champ, conteneur (le panneau s'y accroche en
   * absolu au-dessus), suggestions() -> liste, onCreer(nom)
   * optionnel, labels {nouveau, creerAvecTexte(texte), detail,
   * aria}, limite.
   * Action de creation : des le declencheur vide elle est en
   * tete, avec du texte et des correspondances les liens
   * existants passent d'abord pour qu'Entrée insere le
   * meilleur lien. Neuf lignes maximum panneau ouvert.
   * Rend {fermer, maj, panneau} ou null si deja installe.
   */
  function installerAutocomplete(options) {
    const champ = options.champ;
    if (!champ || champ._autocompletePartage) return null;
    champ._autocompletePartage = true;
    const doc = champ.ownerDocument ||
      (typeof document !== "undefined" ? document : null);
    const labels = options.labels || {};
    const panneau = doc.createElement("div");
    panneau.className = "omc-autocomplete";
    panneau.setAttribute("role", "listbox");
    panneau.setAttribute("aria-label",
      labels.aria || "Suggestions de liens");
    panneau.hidden = true;
    options.conteneur.appendChild(panneau);
    const etat = { declencheur: null, suggestions: [], actif: 0,
      creationEnCours: false, message: "" };

    function fermer() {
      panneau.hidden = true;
      etat.declencheur = null;
      etat.suggestions = [];
      etat.message = "";
    }
    function inserer(cible, d, suggestion) {
      let insertion = options.insertionPour
        ? String(options.insertionPour(suggestion || { cible }, d) || "")
        : "[[" + cible + "]]";
      if (!insertion) return;
      const apres = champ.value.slice(d.fin);
      if (!/^[\s.,;:!?)]/.test(apres)) insertion += " ";
      champ.value = champ.value.slice(0, d.debut) + insertion + apres;
      const curseur = d.debut + insertion.length;
      fermer();
      if (champ.focus) champ.focus();
      if (champ.setSelectionRange) champ.setSelectionRange(curseur, curseur);
      const win = doc.defaultView;
      if (win && win.Event && champ.dispatchEvent) {
        champ.dispatchEvent(new win.Event("input", { bubbles: true }));
      }
    }
    function labelsDe(d) {
      return (options.labelsPour && d
        ? options.labelsPour(d.type) : null) || labels;
    }
    function createurDe(d) {
      if (options.onCreerPour) {
        return (nom) => options.onCreerPour(d.type, nom);
      }
      return options.onCreer || null;
    }
    async function creer(nom, d) {
      const propre = String(nom || "").replace(/\s+/g, " ").trim();
      const createur = createurDe(d);
      if (!propre || etat.creationEnCours || !createur) return;
      etat.creationEnCours = true;
      try {
        const cible = await createur(propre);
        etat.creationEnCours = false;
        if (cible) {
          inserer(typeof cible === "string" ? cible : cible.cible,
            d, typeof cible === "string" ? null : cible);
        } else {
          etat.message = labelsDe(d).echecCreation ||
            "Création impossible.";
          rendre();
        }
      } catch (erreur) {
        etat.creationEnCours = false;
        etat.message = (erreur && erreur.message) ||
          "Création impossible.";
        rendre();
      }
    }
    function choisir(index) {
      const s = etat.suggestions[index];
      const d = etat.declencheur;
      if (!s || !d || etat.creationEnCours) return;
      if (s.action === "nouveau") {
        if (d.requete.trim()) creer(d.requete, d);
        return;
      }
      inserer(s.cible, d, s);
    }
    function rendre() {
      panneau.innerHTML = etat.suggestions.map((s, i) =>
        '<button type="button" role="option" ' +
        'aria-selected="' + (i === etat.actif) + '" ' +
        'class="omc-autocomplete-choix' +
        (s.action ? " omc-autocomplete-action" : "") +
        (i === etat.actif ? " actif" : "") +
        '" data-index="' + i + '">' +
        (s.apercuHtml
          ? '<span class="omc-autocomplete-apercu">' + s.apercuHtml +
            "</span>"
          : '<span class="omc-autocomplete-type">' + echapper(s.type) +
            "</span>") +
        '<span class="omc-autocomplete-corps"><strong>' +
        echapper(s.titre) + "</strong>" +
        (s.detail ? "<small>" + echapper(s.detail) + "</small>" : "") +
        "</span></button>"
      ).join("") + (etat.message
        ? '<p class="omc-autocomplete-message" role="status">' +
          echapper(etat.message) + "</p>" : "");
      panneau.hidden = !etat.suggestions.length && !etat.message;
      panneau.querySelectorAll(".omc-autocomplete-choix")
        .forEach((bouton) => {
          /* Ne jamais voler le focus : le clavier reste
             ouvert, le toucher choisit sans fermer ni rouvrir. */
          for (const type of ["pointerdown", "mousedown"]) {
            bouton.addEventListener(type, (e) => { e.preventDefault(); });
          }
          bouton.addEventListener("click", () => {
            choisir(Number(bouton.dataset.index));
          });
        });
    }
    function maj() {
      if (etat.creationEnCours) return;
      etat.declencheur = declencheurLien(champ.value,
        champ.selectionStart);
      if (!etat.declencheur) { fermer(); return; }
      if (options.typesAutorises &&
          !options.typesAutorises.includes(etat.declencheur.type)) {
        fermer(); return;
      }
      const requete = etat.declencheur.requete;
      const source = options.suggestionsPour
        ? options.suggestionsPour(etat.declencheur.type)
        : (options.suggestions ? options.suggestions() : []);
      etat.suggestions = classerSuggestions(
        source, requete, { limite: options.limite });
      const labelsType = labelsDe(etat.declencheur);
      if (createurDe(etat.declencheur) && requete.trim()) {
        const action = {
          type: labelsType.typeNouveau || "Nouveau",
          action: "nouveau",
          cible: "",
          titre: labelsType.creerAvecTexte
            ? labelsType.creerAvecTexte(requete.trim())
            : "Créer « " + requete.trim() + " »",
          detail: labelsType.detailNouveau || "",
        };
        if (etat.suggestions.length) etat.suggestions.push(action);
        else etat.suggestions.unshift(action);
        etat.suggestions = etat.suggestions.slice(0, 9);
      }
      etat.actif = 0;
      rendre();
    }
    champ.addEventListener("input", maj);
    champ.addEventListener("click", maj);
    champ.addEventListener("keyup", (e) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) maj();
    });
    /* Installe avant le handler Entrée du chat : Entrée choisit
       et preventDefault, le chat voit defaultPrevented et
       n'envoie pas. */
    champ.addEventListener("keydown", (e) => {
      if (panneau.hidden || !etat.suggestions.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        etat.actif = (etat.actif +
          (e.key === "ArrowDown" ? 1 : -1) +
          etat.suggestions.length) % etat.suggestions.length;
        rendre();
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        choisir(etat.actif);
      } else if (e.key === "Escape") {
        e.preventDefault();
        fermer();
      }
    });
    champ.addEventListener("blur", () => {
      const win = doc.defaultView;
      const delai = () => { if (!etat.creationEnCours) fermer(); };
      if (win && win.setTimeout) win.setTimeout(delai, 150);
      else delai();
    });
    return { fermer, maj, panneau };
  }

  return {
    installerAutocomplete, declencheurLien, classerSuggestions,
    normaliserRecherche,
  };
})();

/* __EXPORTS_PARTAGES__ */
if (typeof module !== "undefined" && module.exports) {
  module.exports = AutocompletePartage;
}
