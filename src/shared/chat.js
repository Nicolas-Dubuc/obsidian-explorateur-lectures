"use strict";
/*
 * Module partage obsidian-iphone-utils : barre chat au pouce
 * en bas de fiche, le composant le plus debugue de
 * l'explorateur de lectures. Pleine largeur marges 14, fond
 * verre, segmenté de destinations ou question au-dessus du
 * champ, placeholder court sur une ligne, envoi rond.
 *
 * Gestes et semantique tranches par l’utilisateur, a ne pas changer
 * sans son mot :
 * - le segmenté et la fleche d'envoi ne volent jamais le
 *   focus (preventDefault pointerdown et mousedown), le
 *   basculement n'ouvre ni ne ferme le clavier, le premier
 *   tap sur la fleche envoie clavier ouvert ;
 * - Entrée envoie, sauf en mode citation ou elle separe le
 *   commentaire du texte cite : la fleche envoie, double
 *   Entrée a la fin envoie aussi une fois commentaire et
 *   citation presents, ou apres une ligne vide finale ;
 * - Maj+Entrée garde le saut de ligne, composition IME
 *   n'envoie jamais, autocomplete ouvert Entrée choisit la
 *   suggestion (son handler passe avant, defaultPrevented) ;
 * - brouillon conserve dans le champ si l'envoi echoue ;
 * - la barre monte au focus seulement, jamais pendant le
 *   geste tactile, en transition synchronisee avec le clavier
 *   iOS, anticipation de la hauteur apprise puis relachement
 *   du transform a mesure que le webview retrecit. En DOM
 *   direct, clavier.anticipation false : le retrecissement du
 *   viewport porte deja la barre, aucun transform, sinon le
 *   compte est double et la boite saute trop haut, video
 *   iPhone 31 dec. 2026.
 *
 * Le contenu (destinations, placeholders, question, envoi)
 * arrive en options. Depend de composants.js charge avant
 * pour le segmenté et la garde focus, repli interne sinon.
 * Copie vendoree, voir src/shared/VERSION.
 */
const ChatPartage = (() => {
  function gardeFocus(element) {
    if (typeof ComposantsPartages !== "undefined") {
      return ComposantsPartages.gardeFocus(element);
    }
    for (const type of ["pointerdown", "mousedown"]) {
      element.addEventListener(type, (e) => { e.preventDefault(); });
    }
    return element;
  }

  /*
   * Decision Entrée, fonction pure testable.
   * entree : {value, selectionStart, selectionEnd, mode,
   * shiftKey, isComposing, keyCode, defaultPrevented}
   * mode "citation" : Entrée separe, double Entrée a la fin
   * envoie si au moins deux lignes pleines ou ligne vide
   * finale. Autre mode : Entrée envoie.
   * Rend "envoi", "saut" (laisser le saut de ligne) ou
   * "ignore" (ne rien faire, un autre handler a decide).
   */
  function decisionEntree(entree) {
    if (entree.shiftKey || entree.isComposing ||
        entree.keyCode === 229 || entree.defaultPrevented) {
      return entree.defaultPrevented ? "ignore" : "saut";
    }
    if (entree.mode === "citation") {
      const value = String(entree.value || "");
      const aLaFin = entree.selectionStart === value.length &&
        entree.selectionEnd === value.length;
      const lignesPleines = value.split("\n")
        .filter((l) => l.trim()).length;
      const doubleEntree = aLaFin && value.endsWith("\n") &&
        (lignesPleines >= 2 || value.endsWith("\n\n"));
      return doubleEntree ? "envoi" : "saut";
    }
    return "envoi";
  }

  /*
   * Levee exacte depuis la geometrie du parent, fonction pure.
   * L'iframe sandboxee ne voit pas le clavier, seul le document
   * parent voit le webview retrecir et transmet ses mesures.
   * geometrie : {iframeTop, basVisible}, basBarreSansTransform
   * en coordonnees iframe. Zero quand le webview a deja
   * retreci, borne a 430. Null sans geometrie utilisable.
   */
  function calculerLevee(geometrie, basBarreSansTransform) {
    if (!geometrie || geometrie.iframeTop === null ||
        geometrie.iframeTop === undefined ||
        geometrie.basVisible === null ||
        geometrie.basVisible === undefined) {
      return null;
    }
    const levee = basBarreSansTransform + geometrie.iframeTop -
      (geometrie.basVisible - 8);
    return Math.round(Math.max(0, Math.min(430, levee)));
  }

  /*
   * Barre chat complete.
   * options :
   * - document (defaut global)
   * - destinations [{key, label, placeholder, mode, enterkeyhint}]
   *   segmenté affiche si au moins deux, ou question {label,
   *   texte} a la place, ou rien
   * - destinationInitiale
   * - placeholder (sans destinations), disabled
   * - onSend(texte, destinationKey) -> Promise ou valeur,
   *   {ok, message, annulable} ou levee : brouillon conserve
   *   si ok est faux ou si ca leve, champ vide et statut si ok
   * - onAnnuler() pour le bouton Annuler du statut
   * - clavier {anticipation, hauteurApprise,
   *   onHauteurApprise(hauteur), onFocus, onBlur} anticipation
   *   par defaut pour l'iframe, false en DOM direct ou le
   *   viewport retreci porte deja la barre : aucun transform
   *   ni apprentissage, onFocus et onBlur toujours appeles, le
   *   plugin transmet la geometrie par barre.surGeometrie(g)
   * - labels {envoyer, annuler}
   * Rend l'element, avec .champ, .envoyer, .statut(message,
   * erreur, annulable), .destination(), .majDestination(key),
   * .surGeometrie(geometrie), .detruire().
   */
  function createBarreChat(options) {
    const doc = options.document ||
      (typeof document !== "undefined" ? document : null);
    const labels = options.labels || {};
    const destinations = options.destinations || [];
    let destination = options.destinationInitiale ||
      (destinations[0] && destinations[0].key) || null;
    let envoiEnCours = false;

    const barre = doc.createElement("div");
    barre.className = "omc-chat" +
      (options.classe ? " " + options.classe : "");
    const statut = doc.createElement("p");
    statut.className = "omc-chat-statut";
    statut.setAttribute("aria-live", "polite");
    barre.appendChild(statut);

    let segmenteEl = null;
    if (options.question) {
      const q = doc.createElement("p");
      q.className = "omc-chat-question";
      if (options.question.label) {
        const label = doc.createElement("span");
        label.className = "omc-chat-question-label";
        label.textContent = options.question.label;
        q.appendChild(label);
      }
      q.appendChild(doc.createTextNode ?
        doc.createTextNode(options.question.texte || "") :
        Object.assign(doc.createElement("span"),
          { textContent: options.question.texte || "" }));
      barre.appendChild(q);
    } else if (destinations.length >= 2 &&
        typeof ComposantsPartages !== "undefined") {
      segmenteEl = ComposantsPartages.segmente({
        document: doc,
        choix: destinations.map((d) => ({ key: d.key, label: d.label })),
        actif: destination,
        ariaLabel: options.ariaLabelDestinations || "Destination de l’ajout",
        gardeFocus: true,
        onChange: (key) => { destination = key; majPlaceholder(); },
      });
      barre.appendChild(segmenteEl);
    }

    const ligne = doc.createElement("div");
    ligne.className = "omc-chat-ligne";
    const champ = doc.createElement("textarea");
    champ.className = "omc-chat-champ";
    champ.rows = 1;
    champ.setAttribute("enterkeyhint", "send");
    const envoyer = doc.createElement("button");
    envoyer.type = "button";
    envoyer.className = "omc-chat-envoyer";
    envoyer.setAttribute("aria-label", labels.envoyer || "Envoyer");
    envoyer.disabled = true;
    if (typeof IconesPartagees !== "undefined" &&
        IconesPartagees.PATHS.envoyer) {
      envoyer.innerHTML = IconesPartagees.svg("envoyer", 18);
    } else {
      envoyer.textContent = "↑";
    }
    ligne.appendChild(champ);
    ligne.appendChild(envoyer);
    barre.appendChild(ligne);

    function destinationCourante() {
      return destinations.find((d) => d.key === destination) || null;
    }
    function majPlaceholder() {
      const d = destinationCourante();
      champ.placeholder = (d && d.placeholder) ||
        options.placeholder || "";
      champ.setAttribute("enterkeyhint",
        (d && d.enterkeyhint) ||
        (d && d.mode === "citation" ? "enter" : "send"));
      champ.setAttribute("aria-label", champ.placeholder);
    }
    function majChamp() {
      envoyer.disabled = envoiEnCours || !champ.value.trim() ||
        Boolean(options.disabled);
      if (champ.style) {
        champ.style.height = "auto";
        const hauteur = champ.scrollHeight || 0;
        if (hauteur) {
          champ.style.height = Math.min(hauteur, 120) + "px";
        }
      }
    }
    function afficherStatut(message, erreur, annulable) {
      statut.innerHTML = "";
      const texte = doc.createElement("span");
      texte.textContent = message || "";
      statut.appendChild(texte);
      statut.className = "omc-chat-statut" + (erreur ? " erreur" : "");
      if (annulable && options.onAnnuler) {
        const bouton = doc.createElement("button");
        bouton.type = "button";
        bouton.className = "omc-btn omc-btn-fantome";
        bouton.textContent = labels.annuler || "Annuler";
        gardeFocus(bouton);
        bouton.addEventListener("click", () => options.onAnnuler());
        statut.appendChild(bouton);
      }
    }

    champ.addEventListener("input", majChamp);
    champ.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const d = destinationCourante();
      const decision = decisionEntree({
        value: champ.value,
        selectionStart: champ.selectionStart,
        selectionEnd: champ.selectionEnd,
        mode: d && d.mode,
        shiftKey: e.shiftKey,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        defaultPrevented: e.defaultPrevented,
      });
      if (decision !== "envoi") return;
      e.preventDefault();
      if (!envoyer.disabled) envoyer.click();
    });

    /* Premier tap sur la fleche, clavier ouvert : sans la
       garde, mousedown volait le focus, la barre descendait
       pendant le geste et le click tombait sur un ancetre. */
    gardeFocus(envoyer);
    envoyer.addEventListener("click", async () => {
      const texte = champ.value.trim();
      if (!texte || envoiEnCours || !options.onSend) return;
      envoiEnCours = true;
      majChamp();
      try {
        const resultat = await options.onSend(texte, destination);
        envoiEnCours = false;
        if (resultat && resultat.ok === false) {
          majChamp();
          afficherStatut(resultat.message || "Échec de l’envoi.", true);
          return;
        }
        champ.value = "";
        majChamp();
        majPlaceholder();
        afficherStatut((resultat && resultat.message) || "",
          false, Boolean(resultat && resultat.annulable));
        if (champ.focus) champ.focus();
      } catch (erreur) {
        envoiEnCours = false;
        majChamp();
        afficherStatut(
          (erreur && erreur.message) || "Échec de l’envoi.", true);
      }
    });

    /* Clavier : anticipation de la hauteur apprise des le
       focus, relachement instantane a mesure que le webview
       retrecit, descente symetrique au blur, apprentissage a
       700 ms. Hauteur par defaut 328, mesuree sur l'iPhone de
       l’utilisateur le 23 dec. 2026, remplacee des qu'une mesure
       reelle est apprise et persistee par le plugin. */
    const clavier = options.clavier || {};
    const anticipation = clavier.anticipation !== false;
    const win = doc.defaultView ||
      (typeof window !== "undefined" ? window : null);
    let champActif = false;
    let dernierEcart = -1;
    let hauteurAmorce = 0;
    let hauteurReference = 0;
    let enFermeture = false;
    let geometrieParent = null;
    let minuteurApprentissage = null;
    let hauteurApprise = clavier.hauteurApprise > 0
      ? clavier.hauteurApprise : null;

    function transformActuel() {
      if (!win || !win.getComputedStyle) return 0;
      const t = win.getComputedStyle(barre).transform;
      if (!t || t === "none") return 0;
      const m = t.match(/matrix\(([^)]+)\)/);
      if (!m) return 0;
      return parseFloat(m[1].split(",")[5]) || 0;
    }
    function reserveChat() {
      if (!barre.getBoundingClientRect || !win) return 18;
      const bas = barre.getBoundingClientRect().bottom -
        transformActuel();
      return Math.max(0, Math.round(win.innerHeight - bas - 8));
    }
    function retrecissementActuel() {
      const h = geometrieParent && geometrieParent.iframeH !== null &&
        geometrieParent.iframeH !== undefined
        ? geometrieParent.iframeH
        : (win ? win.innerHeight : null);
      if (!hauteurReference || h === null) return 0;
      return Math.round(Math.max(0, Math.min(430,
        hauteurReference - h)));
    }
    function placerBarre(hauteur, duree) {
      if (Math.abs(hauteur - dernierEcart) <= 1) return;
      dernierEcart = hauteur;
      barre.style.transitionDuration = duree || "";
      barre.style.transform = hauteur !== 0
        ? "translateY(" + (-hauteur) + "px)" : "";
    }
    function apprendreClavier() {
      minuteurApprentissage = null;
      if (!champActif) return;
      const retreci = retrecissementActuel();
      let levee = null;
      if (barre.getBoundingClientRect) {
        levee = calculerLevee(geometrieParent,
          barre.getBoundingClientRect().bottom - transformActuel());
      }
      if (retreci > 50) {
        hauteurApprise = retreci;
      } else if (levee !== null && levee > 0) {
        hauteurApprise = levee + reserveChat();
      }
      if (hauteurApprise && clavier.onHauteurApprise) {
        clavier.onHauteurApprise(hauteurApprise);
      }
    }
    barre.surGeometrie = function (geometrie) {
      geometrieParent = geometrie;
      if (!anticipation) return;
      const retreci = retrecissementActuel();
      if (enFermeture) {
        if (retreci <= 8) {
          enFermeture = false;
          placerBarre(0, "0s");
        }
        return;
      }
      if (!champActif) return;
      if (retreci > 8) {
        placerBarre(hauteurAmorce - reserveChat() - retreci, "0s");
        return;
      }
      if (barre.getBoundingClientRect) {
        const levee = calculerLevee(geometrieParent,
          barre.getBoundingClientRect().bottom - transformActuel());
        if (levee !== null && levee > 0) placerBarre(levee, ".18s");
      }
    };
    champ.addEventListener("focus", () => {
      champActif = true;
      enFermeture = false;
      if (anticipation) {
        hauteurReference = Math.max(win ? win.innerHeight : 0,
          geometrieParent && geometrieParent.iframeH
            ? geometrieParent.iframeH : 0);
        hauteurAmorce = hauteurApprise || 328;
        placerBarre(Math.max(0, hauteurAmorce - reserveChat()), ".25s");
        if (win && win.setTimeout) {
          if (minuteurApprentissage) {
            win.clearTimeout(minuteurApprentissage);
          }
          minuteurApprentissage = win.setTimeout(apprendreClavier, 700);
        }
      }
      if (clavier.onFocus) clavier.onFocus();
    });
    champ.addEventListener("blur", () => {
      champActif = false;
      if (anticipation) {
        if (win && minuteurApprentissage) {
          win.clearTimeout(minuteurApprentissage);
          minuteurApprentissage = null;
        }
        enFermeture = retrecissementActuel() > 8;
        placerBarre(enFermeture ? -hauteurAmorce : 0, ".25s");
        if (enFermeture && win && win.setTimeout) {
          win.setTimeout(() => {
            if (enFermeture) {
              enFermeture = false;
              placerBarre(0, "0s");
            }
          }, 900);
        }
      }
      if (clavier.onBlur) clavier.onBlur();
    });

    majPlaceholder();
    majChamp();
    barre.champ = champ;
    barre.envoyer = envoyer;
    barre.statut = afficherStatut;
    barre.destination = () => destination;
    barre.majDestination = (key) => {
      destination = key;
      if (segmenteEl && segmenteEl.maj) segmenteEl.maj(key);
      majPlaceholder();
    };
    barre.detruire = function () {
      if (win && minuteurApprentissage) {
        win.clearTimeout(minuteurApprentissage);
      }
      if (barre.remove) barre.remove();
    };
    return barre;
  }

  return { createBarreChat, decisionEntree, calculerLevee, gardeFocus };
})();

/* __EXPORTS_PARTAGES__ */
if (typeof module !== "undefined" && module.exports) {
  module.exports = ChatPartage;
}
