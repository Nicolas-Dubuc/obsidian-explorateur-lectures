"use strict";
/*
 * Module partage obsidian-iphone-utils : composants UI mobiles
 * debugues dans l'explorateur de lectures et repris par Card
 * Maker, parametres par palette (variables --omc-* de
 * commun.css) et par contenu (options). Aucun framework, aucun
 * contenu de plugin code ici : onglets, familles, titres et
 * actions arrivent en parametres.
 *
 * Chaque fonction rend un element DOM construit avec le
 * document fourni (options.document, defaut document global),
 * ce qui permet l'iframe de l'explorateur comme la vue directe
 * de Card Maker. Les icones viennent de icones.js si charge
 * avant, sinon options.icone(nom, taille) -> HTML.
 * Classes omc- de commun.css, prefixe supplementaire possible
 * par options.classe, les classes du plugin restent a lui.
 * Copie vendoree, voir src/shared/VERSION.
 */
const ComposantsPartages = (() => {
  function docDe(options) {
    return (options && options.document) ||
      (typeof document !== "undefined" ? document : null);
  }
  function h(doc, tag, classe, texte) {
    const node = doc.createElement(tag);
    if (classe) node.className = classe;
    if (texte !== undefined && texte !== null) node.textContent = texte;
    return node;
  }
  function iconeHtml(options, nom, taille) {
    if (options && typeof options.icone === "function") {
      return options.icone(nom, taille || 20);
    }
    if (typeof IconesPartagees !== "undefined") {
      return IconesPartagees.svg(nom, taille || 20);
    }
    return "";
  }
  function spanIcone(doc, options, nom, taille) {
    const span = h(doc, "span", "omc-icone");
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = iconeHtml(options, nom, taille);
    return span;
  }
  function badge(doc, nombre, classe) {
    if (!nombre) return null;
    return h(doc, "span", "omc-badge" + (classe ? " " + classe : ""),
      String(nombre));
  }
  function pastille(doc, label, variante) {
    return h(doc, "span",
      "omc-pastille" + (variante ? " omc-pastille-" + variante : ""),
      label);
  }
  function bouton(doc, options, config) {
    const node = h(doc, "button",
      "omc-btn" + (config.classe ? " " + config.classe : ""));
    node.type = "button";
    if (config.icone) node.appendChild(spanIcone(doc, options, config.icone));
    if (config.label) {
      node.appendChild(h(doc, "span", "omc-btn-label", config.label));
    }
    if (config.ariaLabel) node.setAttribute("aria-label", config.ariaLabel);
    if (config.titre) node.title = config.titre;
    if (config.disabled) node.disabled = true;
    if (config.onClick) node.addEventListener("click", config.onClick);
    return node;
  }

  /*
   * Dock onglets, pilule verre pleine largeur bottom 18.
   * options : onglets [{key, label, icon, badge}], actif,
   * onChange(key), ariaLabel. Vue d'ouverture la plus a droite
   * et badge masque a zero : choix du plugin, pas du composant.
   */
  function dock(options) {
    const doc = docDe(options);
    const nav = h(doc, "nav",
      "omc-dock" + (options.classe ? " " + options.classe : ""));
    nav.setAttribute("aria-label", options.ariaLabel || "Navigation");
    for (const onglet of options.onglets || []) {
      const actif = options.actif === onglet.key;
      const btn = h(doc, "button",
        "omc-onglet" + (actif ? " omc-onglet-actif" : ""));
      btn.type = "button";
      btn.setAttribute("aria-pressed", actif ? "true" : "false");
      btn.dataset.key = onglet.key;
      if (onglet.icon) btn.appendChild(spanIcone(doc, options, onglet.icon, 20));
      btn.appendChild(h(doc, "span", "omc-onglet-label", onglet.label));
      const b = badge(doc, onglet.badge);
      if (b) btn.appendChild(b);
      btn.addEventListener("click", () => {
        if (options.onChange) options.onChange(onglet.key);
      });
      nav.appendChild(btn);
    }
    return nav;
  }

  /*
   * Rangee utilitaire bottom 92 : a gauche le groupe filtres
   * (bouton Filtres avec badge familles actives, fleche de
   * reinitialisation toujours visible quand les filtres sont
   * la), a droite la pilule Git et X fusionnes. Chaque groupe
   * est optionnel : options.filtres {ouvert, badge, actif,
   * onToggle, onReset, resetActif, labels}, options.git
   * {onClick, label}, options.fermer {onClick, label}.
   * Une vue sans filtres passe filtres: null, la pilule Git et
   * X reste a droite.
   */
  function rangeeUtilitaire(options) {
    const doc = docDe(options);
    const labels = options.labels || {};
    const rangee = h(doc, "div",
      "omc-utilitaire" + (options.classe ? " " + options.classe : ""));
    const gauche = h(doc, "div", "omc-utilitaire-gauche");
    if (options.filtres) {
      const f = options.filtres;
      const btn = bouton(doc, options, {
        classe: "omc-pilule-verre omc-btn-filtres",
        label: labels.filtres || "Filtres",
        icone: "filtres",
        onClick: f.onToggle,
      });
      btn.setAttribute("aria-expanded", f.ouvert ? "true" : "false");
      const b = badge(doc, f.badge);
      if (b) btn.appendChild(b);
      gauche.appendChild(btn);
      if (f.onReset) {
        const reset = bouton(doc, options, {
          classe: "omc-pilule-verre omc-btn-rond omc-btn-reinit" +
            (f.resetActif ? " actif" : ""),
          icone: "reinitialiser",
          ariaLabel: labels.reinitialiser || "Réinitialiser les filtres",
          titre: labels.reinitialiser || "Réinitialiser les filtres",
          onClick: f.onReset,
        });
        gauche.appendChild(reset);
      }
    }
    rangee.appendChild(gauche);
    if (options.git || options.fermer) {
      const pilule = h(doc, "div", "omc-pilule-verre omc-pilule-git-x");
      pilule.setAttribute("role", "group");
      pilule.setAttribute("aria-label",
        labels.groupeGitX || "Panneau Git et fermeture");
      if (options.git) {
        pilule.appendChild(bouton(doc, options, {
          classe: "omc-pilule-btn",
          icone: "git",
          ariaLabel: options.git.label || "Panneau de droite, onglet Git",
          titre: options.git.label || "Panneau de droite, onglet Git",
          onClick: options.git.onClick,
        }));
      }
      if (options.git && options.fermer) {
        const sep = h(doc, "span", "omc-pilule-separateur");
        sep.setAttribute("aria-hidden", "true");
        pilule.appendChild(sep);
      }
      if (options.fermer) {
        pilule.appendChild(bouton(doc, options, {
          classe: "omc-pilule-btn",
          icone: "x",
          ariaLabel: options.fermer.label || "Fermer",
          titre: options.fermer.label || "Fermer",
          onClick: options.fermer.onClick,
        }));
      }
      rangee.appendChild(pilule);
    }
    return rangee;
  }

  /*
   * Chips d'une famille ou d'un choix : multi ou unique, le
   * composant ne connait que l'etat affiche. options : valeurs
   * [{valeur, label, compte, actif, classe}], onToggle(valeur).
   * Compte affiche egal compte resultant : c'est le moteur de
   * filtres.js qui le garantit, le chip ne fait que l'afficher.
   * Zero non actif attenue mais visible et touchable.
   */
  function chips(options) {
    const doc = docDe(options);
    const wrap = h(doc, "div",
      "omc-chips" + (options.classe ? " " + options.classe : ""));
    for (const entree of options.valeurs || []) {
      const chip = h(doc, "button",
        "omc-chip" + (entree.actif ? " omc-chip-actif" : "") +
        (entree.compte === 0 && !entree.actif ? " omc-chip-zero" : "") +
        (entree.classe ? " " + entree.classe : ""));
      chip.type = "button";
      chip.dataset.valeur = String(entree.valeur);
      chip.setAttribute("aria-pressed", entree.actif ? "true" : "false");
      chip.appendChild(h(doc, "span", "omc-chip-label",
        entree.label !== undefined ? entree.label : String(entree.valeur)));
      if (entree.compte !== undefined && entree.compte !== null) {
        chip.appendChild(h(doc, "span", "omc-chip-compte",
          String(entree.compte)));
      }
      chip.addEventListener("click", () => {
        if (options.onToggle) options.onToggle(entree.valeur);
      });
      wrap.appendChild(chip);
    }
    return wrap;
  }

  /*
   * Panneau filtres vers le haut : recherche en tete, compte
   * resultant, familles de chips, pied d'actions du plugin.
   * options : recherche {valeur, placeholder, onInput},
   * compte (texte deja compose par le plugin), familles
   * [{key, label, valeurs, onToggle}], actions [{label, icone,
   * onClick}], onFermer, labels.
   * Le panneau reste ouvert pendant les bascules : c'est le
   * plugin qui re-rend le corps en gardant scroll et focus,
   * voir le patron majPanneauEtListe documente dans le README.
   */
  function panneauFiltres(options) {
    const doc = docDe(options);
    const labels = options.labels || {};
    const panneau = h(doc, "section",
      "omc-panneau-filtres" + (options.classe ? " " + options.classe : ""));
    panneau.setAttribute("aria-label", labels.filtres || "Filtres");
    const tete = h(doc, "div", "omc-panneau-tete");
    if (options.recherche) {
      const wrap = h(doc, "div", "omc-recherche");
      wrap.appendChild(spanIcone(doc, options, "recherche", 18));
      const input = h(doc, "input", "omc-recherche-input");
      input.type = "search";
      input.placeholder = options.recherche.placeholder || "";
      input.value = options.recherche.valeur || "";
      input.setAttribute("aria-label", labels.recherche || "Recherche");
      input.addEventListener("input", () => {
        if (options.recherche.onInput) {
          options.recherche.onInput(input.value);
        }
      });
      wrap.appendChild(input);
      tete.appendChild(wrap);
    }
    if (options.onFermer) {
      tete.appendChild(bouton(doc, options, {
        classe: "omc-btn-rond omc-btn-fantome",
        icone: "x",
        ariaLabel: labels.fermerFiltres || "Fermer les filtres",
        onClick: options.onFermer,
      }));
    }
    panneau.appendChild(tete);
    const corps = h(doc, "div", "omc-panneau-corps");
    if (options.compte) {
      corps.appendChild(h(doc, "div", "omc-panneau-compte", options.compte));
    }
    for (const famille of options.familles || []) {
      const section = h(doc, "div", "omc-famille");
      section.appendChild(h(doc, "div", "omc-famille-label", famille.label));
      section.appendChild(chips({
        document: doc,
        icone: options.icone,
        valeurs: famille.valeurs,
        onToggle: (valeur) => {
          if (famille.onToggle) famille.onToggle(famille.key, valeur);
        },
      }));
      corps.appendChild(section);
    }
    panneau.appendChild(corps);
    if (options.actions && options.actions.length) {
      const pied = h(doc, "div", "omc-panneau-pied");
      for (const action of options.actions) {
        pied.appendChild(bouton(doc, options, {
          label: action.label,
          icone: action.icone,
          onClick: action.onClick,
        }));
      }
      panneau.appendChild(pied);
    }
    return panneau;
  }

  /*
   * Segmenté a pastille glissante, meme famille partout.
   * options : choix [{key, label, badge}], actif, onChange(key),
   * ariaLabel, role ("group" par defaut, "tablist" en fiche),
   * gardeFocus : preventDefault sur pointerdown et mousedown
   * pour ne jamais voler le focus au champ voisin, le click se
   * produit quand meme. C'est le geste prouve au doigt sur le
   * toggle du chat, a garder des qu'un champ texte est proche.
   * Rend l'element, avec .maj(actif) pour glisser la pastille
   * sans re-rendre.
   */
  function segmente(options) {
    const doc = docDe(options);
    const choix = options.choix || [];
    const wrap = h(doc, "div",
      "omc-segmente" + (options.classe ? " " + options.classe : ""));
    wrap.setAttribute("role", options.role || "group");
    if (options.ariaLabel) wrap.setAttribute("aria-label", options.ariaLabel);
    wrap.style.setProperty("--omc-seg-n", String(Math.max(1, choix.length)));
    const pastilleEl = h(doc, "span", "omc-segmente-pastille");
    pastilleEl.setAttribute("aria-hidden", "true");
    wrap.appendChild(pastilleEl);
    const boutons = [];
    function maj(actif) {
      const index = Math.max(0, choix.findIndex((c) => c.key === actif));
      wrap.style.setProperty("--omc-seg-i", String(index));
      wrap.dataset.actif = actif;
      boutons.forEach((btn, i) => {
        const estActif = choix[i].key === actif;
        btn.classList.toggle("omc-segment-actif", estActif);
        if (options.role === "tablist") {
          btn.setAttribute("aria-selected", estActif ? "true" : "false");
        } else {
          btn.setAttribute("aria-pressed", estActif ? "true" : "false");
        }
      });
    }
    for (const entree of choix) {
      const btn = h(doc, "button", "omc-segment");
      btn.type = "button";
      if (options.role === "tablist") btn.setAttribute("role", "tab");
      btn.dataset.key = entree.key;
      btn.appendChild(h(doc, "span", "omc-segment-label", entree.label));
      const b = badge(doc, entree.badge);
      if (b) btn.appendChild(b);
      if (options.gardeFocus) gardeFocus(btn);
      btn.addEventListener("click", () => {
        maj(entree.key);
        if (options.onChange) options.onChange(entree.key);
      });
      boutons.push(btn);
      wrap.appendChild(btn);
    }
    maj(options.actif !== undefined ? options.actif
      : (choix[0] && choix[0].key));
    wrap.maj = maj;
    return wrap;
  }

  /*
   * Garde anti-vol de focus : preventDefault sur pointerdown et
   * mousedown bloque le changement de focus tout en laissant le
   * click se produire, sans jamais appeler focus ni blur. Sans
   * elle, le tap sur l'envoi clavier ouvert fermait juste le
   * clavier : mousedown volait le focus, la barre descendait
   * pendant le geste, mouseup et click tombaient sur un
   * ancetre. A poser sur envoi, segmenté voisin d'un champ et
   * choix d'autocomplete.
   */
  function gardeFocus(element) {
    for (const type of ["pointerdown", "mousedown"]) {
      element.addEventListener(type, (e) => { e.preventDefault(); });
    }
    return element;
  }

  /*
   * Rangee liste pleine largeur, pattern onglet Livres.
   * options : sur (petite ligne accent), titre complet, sous,
   * meta, media (element deja construit, couverture ou face),
   * pastilles [{label, variante}], position (texte "3 sur 12"),
   * surlignee, onClick, ariaLabel. Aucun titre tronque, le
   * texte complet passe a la ligne.
   */
  function rangeeListe(options) {
    const doc = docDe(options);
    const row = h(doc, "button",
      "omc-rangee" + (options.surlignee ? " omc-rangee-surlignee" : "") +
      (options.classe ? " " + options.classe : ""));
    row.type = "button";
    if (options.ariaLabel) row.setAttribute("aria-label", options.ariaLabel);
    if (options.media) {
      const media = h(doc, "span", "omc-rangee-media");
      if (options.mediaLargeur) media.style.width = options.mediaLargeur;
      if (options.mediaHauteur) media.style.height = options.mediaHauteur;
      media.appendChild(options.media);
      row.appendChild(media);
    }
    const texte = h(doc, "span", "omc-rangee-texte");
    if (options.sur) texte.appendChild(h(doc, "span", "omc-rangee-sur", options.sur));
    texte.appendChild(h(doc, "span", "omc-rangee-titre", options.titre || ""));
    if (options.sous) {
      texte.appendChild(h(doc, "span", "omc-rangee-sous", options.sous));
    }
    if (options.meta) {
      texte.appendChild(h(doc, "span", "omc-rangee-meta", options.meta));
    }
    row.appendChild(texte);
    if ((options.pastilles && options.pastilles.length) || options.position) {
      const cote = h(doc, "span", "omc-rangee-pastilles");
      for (const p of options.pastilles || []) {
        cote.appendChild(pastille(doc, p.label, p.variante));
      }
      if (options.position) {
        cote.appendChild(h(doc, "span", "omc-rangee-position",
          options.position));
      }
      row.appendChild(cote);
    }
    if (options.onClick) row.addEventListener("click", options.onClick);
    return row;
  }

  /*
   * Fiche fixe : tete (sur, titre complet, pastille, X),
   * segmenté toujours visible, zone de defilement, barre
   * d'actions au pouce optionnelle. Le contenu des segments
   * appartient au plugin, il remplit fiche.scroll. Poser
   * .omc-fiche-ouverte sur la racine retire le dock.
   * options : sur, titre, pastille {label, variante}, onFermer,
   * fermerLabel, segments (options de segmente), actions
   * (element barre d'actions deja construit, voir barreActions).
   */
  function fiche(options) {
    const doc = docDe(options);
    const section = h(doc, "section",
      "omc-fiche" + (options.classe ? " " + options.classe : ""));
    section.setAttribute("aria-label", options.ariaLabel || options.titre || "");
    const tete = h(doc, "header", "omc-fiche-tete");
    const titres = h(doc, "div", "omc-fiche-titres");
    if (options.sur) titres.appendChild(h(doc, "div", "omc-fiche-sur", options.sur));
    titres.appendChild(h(doc, "div", "omc-fiche-titre", options.titre || ""));
    tete.appendChild(titres);
    if (options.pastille) {
      tete.appendChild(pastille(doc, options.pastille.label,
        options.pastille.variante));
    }
    if (options.onFermer) {
      tete.appendChild(bouton(doc, options, {
        classe: "omc-btn-rond omc-btn-fantome omc-fiche-x",
        icone: "x",
        ariaLabel: options.fermerLabel || "Retour à la liste",
        onClick: options.onFermer,
      }));
    }
    section.appendChild(tete);
    if (options.segments) {
      section.appendChild(segmente(Object.assign(
        { document: doc, icone: options.icone, role: "tablist" },
        options.segments)));
    }
    const scroll = h(doc, "div", "omc-fiche-scroll");
    section.appendChild(scroll);
    if (options.actions) section.appendChild(options.actions);
    section.scroll = scroll;
    return section;
  }

  /*
   * Barre d'actions au pouce en bas de fiche : precedent,
   * action principale, suivant, position. options : precedent
   * {onClick, disabled, label}, action {label, icone, classe,
   * onClick, disabled}, suivant, position (texte).
   */
  function barreActions(options) {
    const doc = docDe(options);
    const barre = h(doc, "div",
      "omc-barre-actions" + (options.classe ? " " + options.classe : ""));
    if (options.precedent) {
      barre.appendChild(bouton(doc, options, {
        classe: "omc-btn-nav",
        icone: "precedent",
        ariaLabel: options.precedent.label || "Précédent",
        disabled: options.precedent.disabled,
        onClick: options.precedent.onClick,
      }));
    }
    if (options.action) {
      barre.appendChild(bouton(doc, options, {
        classe: "omc-btn-action" +
          (options.action.classe ? " " + options.action.classe : ""),
        label: options.action.label,
        icone: options.action.icone,
        disabled: options.action.disabled,
        onClick: options.action.onClick,
      }));
    }
    if (options.suivant) {
      barre.appendChild(bouton(doc, options, {
        classe: "omc-btn-nav",
        icone: "suivant",
        ariaLabel: options.suivant.label || "Suivant",
        disabled: options.suivant.disabled,
        onClick: options.suivant.onClick,
      }));
    }
    if (options.position) {
      barre.appendChild(h(doc, "span", "omc-position", options.position));
    }
    return barre;
  }

  function entete(options) {
    const doc = docDe(options);
    const header = h(doc, "header",
      "omc-entete" + (options.classe ? " " + options.classe : ""));
    header.appendChild(h(doc, "div", "omc-entete-titre", options.titre || ""));
    if (options.sous) {
      header.appendChild(h(doc, "div", "omc-entete-sous", options.sous));
    }
    return header;
  }

  return {
    dock, rangeeUtilitaire, panneauFiltres, chips, segmente,
    rangeeListe, fiche, barreActions, entete, bouton, pastille,
    badge, gardeFocus,
  };
})();

/* __EXPORTS_PARTAGES__ */
if (typeof module !== "undefined" && module.exports) {
  module.exports = ComposantsPartages;
}
