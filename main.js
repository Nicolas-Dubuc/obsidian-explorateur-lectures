"use strict";
/* Modules partagés obsidian-iphone-utils, copie vendorée
   épinglée, voir src/shared/VERSION. Générés par build.py. */
/*
 * Module partage obsidian-iphone-utils : chrome natif Obsidian
 * 1.16 et chrome d'interface au pouce.
 *
 * Fait de plateforme : Obsidian 1.16 rend ses boutons natifs hors
 * webview, le CSS du plugin ne peut ni les masquer ni les
 * restyler. La seule route est l'interne non documente
 * mobileNavbar.hideNavigation, en meilleur effort seulement :
 * feature-detection, deux frames d'attente, verification par la
 * classe is-hidden-nav, reprises bornees 250, 600, 1200 ms,
 * plafond anti-boucle, restauration des que la vue n'est plus
 * active. Aucun controle essentiel ne depend du masquage.
 *
 * Le gestionnaire de chrome d'interface couvre le tap dans le vide
 * qui bascule dock et rangee utilitaire, et le defilement qui les
 * masque en fondu. Cartes, boutons, champs, panneaux et fiche ne
 * declenchent jamais le basculement.
 *
 * Parametres : tout ce qui est propre au plugin arrive en options,
 * aucun identifiant de plugin n'est code ici. Copie vendoree, voir
 * src/shared/VERSION.
 */
const ChromeNatifPartage = (() => {
  function createNativeChrome(options) {
    const app = options.app;
    const getDocument = options.getDocument;
    const isActive = options.isActive;
    const isSheetOpen = options.isSheetOpen || (() => false);
    let observer = null;
    let timers = [];
    let generation = 0;
    let hiddenByUs = false;
    let revealedByUser = false;
    let attempts = [];

    function doc() {
      return getDocument() || null;
    }
    function win() {
      const d = doc();
      return (d && d.defaultView) || null;
    }
    function isHidden() {
      const d = doc();
      return Boolean(d && d.body && d.body.classList.contains("is-hidden-nav"));
    }
    function hasNativeChrome() {
      const d = doc();
      return Boolean(d && d.body && d.body.classList.contains("has-native-chrome"));
    }

    function cancelScheduled() {
      generation += 1;
      const w = win();
      for (const timer of timers) if (w) w.clearTimeout(timer);
      timers = [];
    }

    function schedule(delay, attempt) {
      const gen = generation;
      const w = win();
      if (!w) return;
      const timer = w.setTimeout(() => {
        timers = timers.filter((t) => t !== timer);
        if (gen !== generation) return;
        execute(attempt || 0);
      }, Math.max(0, delay || 0));
      timers.push(timer);
    }

    // Deux frames avant hideNavigation : appeler pendant le toucher
    // ou le changement de classe peut etre ignore par Obsidian.
    function scheduleTwoFrames(attempt) {
      const gen = generation;
      const w = win();
      const go = () => {
        if (gen !== generation) return;
        execute(attempt || 0);
      };
      if (w && typeof w.requestAnimationFrame === "function") {
        w.requestAnimationFrame(() => w.requestAnimationFrame(go));
      } else {
        schedule(32, attempt);
      }
    }

    // Interruptions a ne pas combattre : modale, menu, tiroir
    // lateral, clavier ouvert hors fiche.
    function interruption() {
      const d = doc();
      if (d && d.querySelector &&
          d.querySelector(".modal-container, .menu, .workspace-drawer.is-open")) {
        return true;
      }
      const w = win();
      const vv = w && w.visualViewport;
      const keyboard = Boolean(vv && w.innerHeight && w.innerHeight - vv.height > 120);
      return keyboard && !isSheetOpen();
    }

    function execute(attempt) {
      if (!isActive() || !hasNativeChrome()) return;
      if (isHidden()) {
        hiddenByUs = true;
        revealedByUser = false;
        return;
      }
      if (interruption()) {
        schedule(700, attempt);
        return;
      }
      const now = Date.now();
      attempts = attempts.filter((x) => now - x < 10000);
      if (attempts.length >= 12) {
        schedule(Math.max(250, 10000 - (now - attempts[0])), 0);
        return;
      }
      const navbar = app && app.mobileNavbar;
      if (!navbar || typeof navbar.hideNavigation !== "function") return;
      attempts.push(now);
      try {
        navbar.hideNavigation();
      } catch (e) { /* API interne absente ou changee. */ }
      const gen = generation;
      const w = win();
      if (!w) return;
      const timer = w.setTimeout(() => {
        timers = timers.filter((t) => t !== timer);
        if (gen !== generation || !isActive()) return;
        if (isHidden()) {
          hiddenByUs = true;
          revealedByUser = false;
        } else {
          const delays = [250, 600, 1200];
          if (attempt < delays.length) schedule(delays[attempt], attempt + 1);
        }
      }, 180);
      timers.push(timer);
    }

    function installObserver() {
      if (observer) return;
      const d = doc();
      const w = win();
      if (!d || !d.body || !w || typeof w.MutationObserver !== "function") return;
      observer = new w.MutationObserver(() => {
        if (!isActive()) return;
        if (isHidden()) {
          hiddenByUs = true;
          revealedByUser = false;
          cancelScheduled();
        } else if (hiddenByUs || revealedByUser) {
          // Tap qui revele les boutons Obsidian : remasquer apres
          // deux frames, reprises bornees.
          revealedByUser = true;
          scheduleTwoFrames(0);
        }
      });
      observer.observe(d.body, { attributes: true, attributeFilter: ["class"] });
    }

    function hide() {
      installObserver();
      if (!isActive() || !hasNativeChrome()) return;
      if (isHidden()) {
        hiddenByUs = true;
        revealedByUser = false;
        cancelScheduled();
        return;
      }
      scheduleTwoFrames(0);
    }

    function restore() {
      cancelScheduled();
      attempts = [];
      revealedByUser = false;
      if (!hiddenByUs && !isHidden()) return;
      hiddenByUs = false;
      const navbar = app && app.mobileNavbar;
      try {
        if (navbar && typeof navbar.restoreNavigation === "function") {
          navbar.restoreNavigation();
        }
      } catch (e) { /* API interne absente ou changee. */ }
    }

    function destroy() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      restore();
    }

    return { hide, restore, destroy, isHidden };
  }

  /*
   * Chrome d'interface : tap vide bascule, defilement masque.
   * Geste complet debugue dans l'explorateur, pas un simple
   * click : pointerdown, move, up suivis, deplacement de plus
   * de 10 px lu comme defilement qui masque, tap de 500 ms
   * maximum, momentum de defilement ignore, selection de texte
   * respectee, second doigt annule, panneau ouvert ferme au
   * tap dehors sans basculer, molette et scroll masquent.
   * Cartes, boutons, champs, panneaux et fiche ne declenchent
   * jamais le basculement. Le chat de fiche ne fait pas partie
   * de ce chrome et reste toujours visible.
   * options : root (element qui recoit les gestes, capture),
   * shell() -> element portant la classe de masquage,
   * hiddenClass, interactiveSelector, isSheetOpen(),
   * isPanelOpen(), onTapOutsidePanel(), onChange(visible),
   * containers() -> elements a passer en aria-hidden et inert
   * quand masque, isBlocked() -> geste interdit (fiche, voile,
   * champ focalise, ecran large), onHide() -> fermer le
   * panneau filtres quand le chrome se masque, scrollTop() ->
   * position du conteneur qui defile vraiment quand ce n'est
   * pas root (shell fixe plein ecran de Card Maker), defaut
   * root.scrollTop.
   * Repli click conserve pour les environnements sans pointer
   * events, ignore s'il suit un geste pointer deja traite.
   */
  function createInterfaceChrome(options) {
    const root = options.root;
    const hiddenClass = options.hiddenClass || "chrome-masque";
    const interactive = options.interactiveSelector ||
      "button, a, input, select, textarea, label, [role='button']";
    let visible = true;
    let lastScrollTop = 0;
    let ignoreScrollUntil = 0;
    let geste = null;
    let dernierDefilement = -10000;
    let dernierGesteDefilement = -10000;
    let dernierGesteTraite = 0;

    function apply() {
      const shell = options.shell && options.shell();
      if (shell) shell.classList.toggle(hiddenClass, !visible);
      if (options.containers) {
        for (const el of options.containers() || []) {
          if (!el) continue;
          el.setAttribute("aria-hidden", visible ? "false" : "true");
          if ("inert" in el) el.inert = !visible;
        }
      }
      if (!visible && options.onHide) options.onHide();
      if (options.onChange) options.onChange(visible);
    }
    function show() {
      if (!visible) { visible = true; apply(); }
    }
    function hide() {
      if (visible) { visible = false; apply(); }
    }
    function toggle() {
      visible = !visible;
      apply();
    }
    function isVisible() { return visible; }
    // Restauration de position apres retour de fiche : ne pas lire
    // ce saut comme un defilement de l'utilisateur.
    function positionScroll() {
      return options.scrollTop ? options.scrollTop() : root.scrollTop;
    }
    function ignoreScroll(ms) {
      ignoreScrollUntil = Date.now() + (ms || 400);
      lastScrollTop = positionScroll();
    }
    function bloque() {
      if (options.isSheetOpen && options.isSheetOpen()) return true;
      if (options.isBlocked && options.isBlocked()) return true;
      return false;
    }
    function cibleVide(cible) {
      return Boolean(cible && cible.closest &&
        !cible.closest(interactive));
    }
    function maintenant() {
      return typeof performance !== "undefined" && performance.now
        ? performance.now() : Date.now();
    }

    function onPointerDown(event) {
      if (bloque() || event.isPrimary === false) {
        geste = null;
        return;
      }
      if (geste && geste.id !== event.pointerId) {
        geste.annule = true;
        return;
      }
      geste = { id: event.pointerId, x: event.clientX,
        y: event.clientY, debut: maintenant(),
        cible: event.target, bouge: false, annule: false,
        momentum: maintenant() - dernierDefilement < 250 };
    }
    function onPointerMove(event) {
      if (!geste || geste.id !== event.pointerId) return;
      const dx = event.clientX - geste.x;
      const dy = event.clientY - geste.y;
      if (Math.hypot(dx, dy) > 10) {
        geste.bouge = true;
        dernierGesteDefilement = maintenant();
        if (!bloque() && visible) hide();
      }
    }
    function onPointerUp(event) {
      if (!geste || geste.id !== event.pointerId) return;
      const g = geste;
      geste = null;
      if (g.bouge || g.annule || g.momentum ||
          maintenant() - g.debut > 500 || bloque()) return;
      const doc = root.ownerDocument;
      const selection = doc && doc.defaultView &&
        doc.defaultView.getSelection &&
        String(doc.defaultView.getSelection() || "");
      if (selection) return;
      dernierGesteTraite = Date.now();
      if (options.isPanelOpen && options.isPanelOpen()) {
        if (cibleVide(g.cible) && options.onTapOutsidePanel) {
          options.onTapOutsidePanel();
        }
        return;
      }
      if (cibleVide(g.cible)) toggle();
    }
    function onPointerCancel() { geste = null; }
    function onWheel(event) {
      if (bloque()) return;
      if (event.target && event.target.closest &&
          options.scrollIgnoreSelector &&
          event.target.closest(options.scrollIgnoreSelector)) return;
      if (Math.abs(event.deltaX || 0) + Math.abs(event.deltaY || 0) > 4) {
        dernierGesteDefilement = maintenant();
        if (visible) hide();
      }
    }
    function onClick(event) {
      // Repli sans pointer events, jamais en double du geste.
      if (Date.now() - dernierGesteTraite < 700) return;
      if (bloque()) return;
      if (!cibleVide(event.target)) return;
      if (options.isPanelOpen && options.isPanelOpen()) {
        if (options.onTapOutsidePanel) options.onTapOutsidePanel();
        return;
      }
      toggle();
    }
    function onScroll(event) {
      dernierDefilement = maintenant();
      const top = positionScroll();
      const delta = top - lastScrollTop;
      lastScrollTop = top;
      if (Date.now() < ignoreScrollUntil) return;
      if (bloque() || !visible) return;
      if (event && event.target && event.target !== root &&
          event.target.closest && options.scrollIgnoreSelector &&
          event.target.closest(options.scrollIgnoreSelector)) return;
      if (Math.abs(delta) > 4 ||
          maintenant() - dernierGesteDefilement < 1500) hide();
    }

    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("pointermove", onPointerMove, true);
    root.addEventListener("pointerup", onPointerUp, true);
    root.addEventListener("pointercancel", onPointerCancel, true);
    root.addEventListener("wheel", onWheel,
      { capture: true, passive: true });
    root.addEventListener("click", onClick);
    root.addEventListener("scroll", onScroll,
      { capture: true, passive: true });
    apply();

    function destroy() {
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("pointermove", onPointerMove, true);
      root.removeEventListener("pointerup", onPointerUp, true);
      root.removeEventListener("pointercancel", onPointerCancel, true);
      root.removeEventListener("wheel", onWheel, true);
      root.removeEventListener("click", onClick);
      root.removeEventListener("scroll", onScroll, true);
    }
    return { show, hide, toggle, isVisible, ignoreScroll, apply, destroy };
  }

  /*
   * Geometrie du haut, planchers Dynamic Island independants
   * des insets mesures : la sonde peut rendre zero, un zero
   * mesure n'est pas une verite. Ilot environ y11 a 48,
   * controles a partir de y62, contenu des y68, sliders du
   * haut a y120, reserve jusqu'a y112. Chaque mesure bornee.
   * mesures : {zoneSure, hautEntete, basEntete, gaucheEntete,
   * droiteEntete, zoneSureBas, telephone}
   */
  function geometrieHaut(mesures) {
    const m = mesures || {};
    const borner = (v, max, defaut) => {
      if (v === null || v === undefined) return defaut;
      const n = Number(v);
      return isFinite(n) ? Math.max(0, Math.min(max, n)) : defaut;
    };
    const telephone = m.telephone !== false;
    const zoneSure = Math.max(telephone ? 59 : 0,
      borner(m.zoneSure, 90, 59));
    const basEntete = Math.max(telephone ? 112 : 0, zoneSure,
      borner(m.basEntete, 240, 112));
    const hautEntete = Math.max(telephone ? 62 : 0,
      Math.min(basEntete, borner(m.hautEntete, 240, 62)));
    const gaucheEntete = borner(m.gaucheEntete, 200, 64);
    const droiteEntete = Math.max(gaucheEntete + 120,
      borner(m.droiteEntete, 1200, 286));
    return {
      zoneSure,
      hautEntete,
      basEntete,
      gaucheEntete,
      droiteEntete,
      zoneSureBas: borner(m.zoneSureBas, 90, 34),
      reserveContenu: zoneSure + 9,
      slidersHaut: basEntete + 8,
      margeCoin: 18,
      dockBas: 18,
      utilitaireBas: 92,
    };
  }

  return { createNativeChrome, createInterfaceChrome, geometrieHaut };
})();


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
 *
 * Modules partagés obsidian-iphone-utils, copie vendorée épinglée
 * dans src/shared/ : build.py concatène avant ce fichier
 * chrome-natif.js, autocomplete.js et ecriture.js, et dans le pont
 * de l'iframe icones.js, composants.js, chat.js, autocomplete.js
 * plus commun.css, palette lectures. Le métier lectures, gabarit,
 * filtres, dock, fiche et chrome natif complet, reste local.
 */
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, Modal,
  Menu, requestUrl } =
  require("obsidian");

const GABARIT = "<!DOCTYPE html>\n<html lang=\"fr\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n<title>Mes lectures · Explorateur</title>\n<style>\n:root{\n  --fond:#232629; --fond-2:#1d2023; --carte:#2d3136; --carte-2:#343a40;\n  --texte:#eceff1; --doux:#aeb8c0; --bord:#454d55;\n  --accent:#e58aa8; --accent-fort:#c94f78; --accent-doux:#47202f;\n  --turq:#45d6d0; --turq-pale:#9bf0ec; --turq-doux:#123c3e; --barre:#1a9aa8;\n  --sur-accent:#33101f; --verre:color-mix(in srgb,var(--obsidian-modal-background,#1d2023) 82%,transparent);\n  --ombre:0 18px 45px rgba(0,0,0,.28); --ombre-douce:0 8px 28px rgba(0,0,0,.2);\n  --rayon:20px; --nav-bas:88px;\n  --courbe-douce:cubic-bezier(.22,1,.36,1);\n  --courbe-ressort:cubic-bezier(.34,1.28,.64,1);\n  --zone-sure-haut:env(safe-area-inset-top,0px);\n  --zone-sure-bas:env(safe-area-inset-bottom,0px);\n}\n*{box-sizing:border-box}\nhtml{-webkit-text-size-adjust:100%;scroll-behavior:smooth}\nbody{margin:0;min-height:100dvh;background:var(--fond);color:var(--texte);overflow-anchor:none;\n  font:16px/1.5 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif}\nbutton,input,select{font:inherit}\nbutton{-webkit-tap-highlight-color:transparent}\nbutton:focus-visible,input:focus-visible,select:focus-visible,[tabindex]:focus-visible{\n  outline:3px solid var(--turq);outline-offset:3px}\n.app{width:min(1180px,100%);margin:0 auto;padding:18px 14px calc(var(--nav-bas) + 34px)}\n.citation-entete{padding:16px 4px 20px;margin-bottom:8px}\n.citation-ouverture{margin:0;padding:4px 0 0 18px;border-left:4px solid var(--turq)}\n.citation-ouverture blockquote{margin:0;font-size:clamp(28px,7vw,46px);line-height:1.24;\n  font-weight:760;letter-spacing:-.028em;color:var(--texte);max-width:920px}\n.citation-ouverture blockquote::before{content:\"« \";color:var(--turq)}\n.citation-ouverture blockquote::after{content:\" »\";color:var(--turq)}\n.citation-ouverture figcaption{display:flex;align-items:center;justify-content:space-between;\n  gap:12px;margin-top:15px}\n.citation-livre{border:0;background:none;padding:4px 0;color:var(--accent);font-size:14.5px;\n  font-weight:800;text-align:left;cursor:pointer}\n.citation-livre:hover{color:#f2bfd1;text-decoration:underline;text-underline-offset:3px}\n.citation-autre{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;\n  border:1px solid rgba(69,214,208,.38);background:var(--turq-doux);\n  color:var(--turq-pale);border-radius:999px;padding:7px 12px;font-size:12.5px;font-weight:750;cursor:pointer}\n.citation-autre svg{width:15px;height:15px;flex:0 0 auto;\n  transition:transform .45s var(--courbe-douce)}\n.citation-autre:hover svg,.citation-autre:active svg{transform:rotate(-120deg)}\n.citation-ouverture.changement{animation:citation-entre .42s cubic-bezier(.2,.8,.2,1) both}\n@keyframes citation-entre{from{opacity:.25;transform:translateY(7px)}to{opacity:1;transform:none}}\n/* Barre Filtres transparente : aucun panneau gris plein largeur,\n   le contenu defile dessous, seuls les controles portent le\n   verre depoli tres opaque qui garde la lisibilite. */\n.barre-outils{position:sticky;top:10px;z-index:40;margin:0 0 16px;padding:8px;\n  border:1px solid transparent;border-radius:20px;background:transparent}\n.barre-permanente{display:flex;align-items:center;justify-content:flex-start;gap:10px;height:38px}\n.actions-filtres{display:flex;align-items:center;gap:0;min-width:0;\n  padding:3px;border-radius:999px;border:1px solid rgba(255,255,255,.14);\n  background:var(--verre);backdrop-filter:blur(30px) saturate(1.35);\n  -webkit-backdrop-filter:blur(30px) saturate(1.35);\n  box-shadow:0 12px 32px rgba(0,0,0,.38)}\n.actions-filtres>*{position:relative;flex:0 0 auto;width:44px;height:40px;\n  border:0;border-radius:999px;background:transparent;color:var(--doux);\n  display:grid;place-items:center;padding:0}\n.actions-filtres>*+*::before{content:\"\";position:absolute;left:0;top:9px;\n  bottom:9px;width:1px;background:rgba(255,255,255,.11)}\n.actions-filtres svg{width:19px;height:19px;flex:0 0 auto}\n.bouton-filtres{cursor:pointer;color:var(--turq-pale)}\n.bouton-filtres.actif,.bouton-filtres[aria-expanded=\"true\"]{\n  background:var(--turq-doux);color:var(--turq-pale);\n  box-shadow:inset 0 0 0 1px rgba(69,214,208,.42)}\n.compte-visibles{color:var(--turq-pale);font-size:0}\n.bouton-reinitialiser{cursor:pointer;opacity:.48;\n  transition:opacity .2s ease,color .2s ease,background .2s ease}\n.bouton-reinitialiser svg{transition:transform .45s var(--courbe-douce)}\n.bouton-reinitialiser.actif{opacity:1;color:var(--accent);\n  background:var(--accent-doux);\n  box-shadow:inset 0 0 0 1px rgba(229,138,168,.42)}\n.bouton-reinitialiser.actif:hover svg,\n.bouton-reinitialiser.actif:active svg{transform:rotate(-120deg)}\n.bouton-reinitialiser:disabled{cursor:default}\n.actions-filtres .compteur,.actions-filtres #compte-nombre{\n  position:absolute;top:-5px;right:-3px;z-index:2;min-width:19px;height:19px;\n  padding:0 5px;border:2px solid var(--fond);border-radius:999px;\n  display:inline-grid;place-items:center;font-size:10.5px;line-height:1;\n  font-weight:850;font-variant-numeric:tabular-nums;pointer-events:none}\n.actions-filtres .compteur{background:var(--turq);color:#073638}\n.actions-filtres .compteur[hidden]{display:none}\n.actions-filtres #compte-nombre{background:var(--accent);color:#3d0d1d}\n@media (prefers-reduced-transparency:reduce){\n  .actions-filtres{background:var(--carte);backdrop-filter:none;\n    -webkit-backdrop-filter:none}\n}\n@media (prefers-reduced-motion:reduce){\n  .bouton-reinitialiser,.bouton-reinitialiser svg{transition:none}\n}\n.segment-statut{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;\n  padding:4px;border-radius:15px;background:rgba(29,32,35,.78);border:1px solid rgba(174,184,192,.14)}\n.segment-statut button{border:0;border-radius:11px;background:transparent;color:var(--doux);\n  min-height:42px;padding:6px 3px;font-size:13px;font-weight:700;cursor:pointer;\n  transition:background .2s ease,color .2s ease,transform .2s ease}\n.segment-statut button small{display:block;font-size:11px;font-weight:600;opacity:.82}\n.segment-statut button.actif{background:var(--turq);\n  color:#073638;box-shadow:0 6px 18px rgba(69,214,208,.22)}\n.panneau-filtres{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .32s ease,opacity .25s ease}\n.panneau-filtres.ouvert{grid-template-rows:1fr;opacity:1}\n.panneau-filtres>div{overflow:hidden;min-height:0}\n.filtres-grille{display:grid;grid-template-columns:1fr 1fr;gap:10px}\n.filtres-grille label{display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:var(--doux);\n  text-transform:uppercase;letter-spacing:.07em;font-weight:700}\nselect{font-size:15px;color:var(--texte);background-color:rgba(29,32,35,.92);\n  border:1px solid var(--bord);border-radius:12px;padding:10px 30px 10px 11px;width:100%;\n  min-height:45px;appearance:none;-webkit-appearance:none;\n  background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%2345d6d0' stroke-width='2.2' stroke-linecap='round'/%3E%3C/svg%3E\");\n  background-position:calc(100% - 15px) 55%;\n  background-size:10px 6px;background-repeat:no-repeat}\n.puces{display:flex;flex-wrap:nowrap;gap:8px;align-items:center;\n  overflow-x:auto;padding:2px 1px 5px;scrollbar-width:none}\n.puces::-webkit-scrollbar{display:none}\n.puces:empty{display:none}\n.puce{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;background:var(--turq-doux);\n  color:var(--texte);border:1px solid var(--barre);border-radius:999px;\n  padding:5px 6px 5px 12px;font-size:13px;animation:puce-entre .24s ease both}\n.puce.theme{background:var(--accent-doux);border-color:var(--accent-fort)}\n.puce button{border:0;background:rgba(255,255,255,.08);color:inherit;\n  cursor:pointer;width:25px;height:25px;border-radius:999px;display:grid;place-items:center;padding:0}\n.puce button svg{width:12px;height:12px}\n\n@keyframes puce-entre{from{opacity:0;transform:translateY(5px) scale(.96)}to{opacity:1;transform:none}}\n.vue{display:none}\n.vue.active{display:block;animation:vue-entre .38s cubic-bezier(.2,.8,.2,1) both}\n@keyframes vue-entre{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}\n.titre-vue{display:flex;align-items:end;justify-content:space-between;gap:14px;margin:22px 2px 12px}\n.titre-vue h2{font-size:clamp(24px,6vw,34px);line-height:1.05;letter-spacing:-.03em;margin:0}\n.titre-vue p{margin:4px 0 0;color:var(--doux);font-size:13.5px}\n.compte{color:var(--turq-pale);font-size:13px;font-weight:650;white-space:nowrap}\n.totaux{display:grid;grid-template-columns:repeat(2,1fr);grid-auto-rows:1fr;gap:10px}\n.total{position:relative;overflow:hidden;background:var(--carte);min-width:0;\n  border:1px solid rgba(174,184,192,.16);border-radius:var(--rayon);padding:17px;\n  box-shadow:var(--ombre-douce)}\n.total::before{content:\"\";position:absolute;inset:0 auto 0 0;width:4px;\n  background:var(--turq)}\n.total:nth-child(2)::before{background:var(--accent)}\n.total .valeur{font-size:clamp(27px,7vw,40px);font-weight:800;letter-spacing:-.04em;\n  line-height:1;color:var(--turq);font-variant-numeric:tabular-nums}\n.total:nth-child(2) .valeur{color:var(--accent)}\n.total .libelle{color:var(--texte);font-size:13.5px;font-weight:650;margin-top:7px}\n.total .sous{color:var(--doux);font-size:12px;margin-top:2px}\n.agregats{display:grid;grid-template-columns:1fr;gap:12px}\n.carte{background:var(--carte);min-width:0;\n  border:1px solid rgba(174,184,192,.16);border-radius:var(--rayon);padding:17px;\n  box-shadow:var(--ombre-douce)}\n.carte h3{margin:0 0 13px;font-size:15px;font-weight:750;color:var(--turq-pale)}\n.carte-entete{display:flex;align-items:flex-start;justify-content:space-between;\n  gap:10px;margin-bottom:13px}\n.carte-entete h3{margin:0;min-width:0}\n.tri-carte{display:flex;gap:3px;flex:0 0 auto;align-items:center}\n.tri-carte button{position:relative;border:1px solid transparent;background:transparent;color:#7f8a93;\n  border-radius:999px;width:31px;height:31px;padding:0;cursor:pointer;display:grid;place-items:center;\n  transition:background .18s ease,color .18s ease,border-color .18s ease,transform .18s ease}\n.tri-carte button svg{width:17px;height:17px}\n.tri-carte button:hover{color:var(--texte);border-color:var(--bord);transform:translateY(-1px)}\n.tri-carte button.actif{background:var(--turq-doux);border-color:var(--barre);\n  color:var(--turq-pale)}\n.tri-carte .priorite{position:absolute;right:-2px;top:-4px;min-width:15px;height:15px;padding:0 3px;\n  border-radius:999px;background:var(--accent);color:var(--sur-accent);font-size:9.5px;\n  line-height:15px;font-weight:900;text-align:center}\n.tri-carte .tri-reinit{width:27px;color:#69737c}\n.tri-carte .tri-reinit svg{width:15px;height:15px}\n.carte h3 .sous{display:block;color:var(--doux);font-weight:450;font-size:12px;margin-top:2px}\n.ligne-barre{display:grid;grid-template-columns:minmax(0,1fr) auto auto;\n  grid-template-areas:\"nom compte moyenne\" \"piste piste piste\";\n  column-gap:8px;row-gap:1px;\n  align-items:baseline;width:100%;text-align:left;background:none;border:0;\n  padding:7px 2px;font-size:14px;color:var(--texte);border-radius:11px;\n  transition:background .18s ease}\nbutton.ligne-barre{cursor:pointer}\nbutton.ligne-barre:hover .nom{color:var(--turq-pale)}\n.ligne-barre .nom{grid-area:nom;overflow-wrap:anywhere;min-width:0}\n.ligne-barre .mention-propose{color:var(--doux);font-size:11px;font-weight:600}\n.ligne-barre .piste{grid-area:piste;position:relative;height:16px;width:100%;background:transparent;overflow:visible}\n.ligne-barre .piste::after{content:\"\";position:absolute;left:0;right:0;top:50%;height:1px;\n  background:rgba(174,184,192,.16)}\n.ligne-barre .remplissage{position:absolute;z-index:1;left:0;top:50%;height:4px;width:var(--pct);\n  background:var(--turq);border-radius:999px;min-width:0;\n  transform:translateY(-50%) scaleX(var(--echelle,1));\n  transform-origin:left;will-change:transform;\n  transition:transform var(--duree-barre,.68s) var(--courbe-douce) var(--delai-barre,0ms),\n    background-color .25s ease}\n.ligne-barre .point-barre{position:absolute;z-index:2;left:var(--position-point,var(--pct));top:50%;\n  width:8px;height:8px;border-radius:50%;background:var(--turq);\n  transform:translate(-50%,-50%);will-change:left;\n  transition:left var(--duree-barre,.68s) var(--courbe-douce) var(--delai-barre,0ms),\n    background-color .25s ease}\n.ligne-barre.actif{background:transparent}\n.ligne-barre.actif .nom{font-weight:800;color:var(--accent)}\n.ligne-barre.actif .remplissage{background:var(--accent-fort)}\n.ligne-barre.actif .point-barre{background:var(--accent-fort)}\n.ligne-barre .compte{grid-area:compte;font-variant-numeric:tabular-nums;color:var(--texte);font-weight:850;\n  font-size:15px;text-align:right;white-space:nowrap;min-width:30px}\n.ligne-barre .moyenne{grid-area:moyenne;font-variant-numeric:tabular-nums;color:var(--doux);font-size:12.5px;\n  font-weight:650;text-align:right;white-space:nowrap;min-width:52px}\n.ligne-barre .moyenne::before{content:\"|\";color:#69737c;margin-right:8px;font-weight:500}\n.histogramme{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:6px;\n  align-items:end;height:178px;padding-top:4px}\n.histogramme-colonne{height:100%;min-width:0;border:0;background:none;color:var(--doux);\n  padding:0;cursor:pointer;display:grid;grid-template-rows:22px minmax(0,1fr) 24px;\n  align-items:end;justify-items:center;border-radius:10px}\n.histogramme-colonne:hover .histogramme-note{color:var(--turq-pale)}\n.histogramme-compte{font-size:12.5px;font-weight:850;color:var(--texte);\n  font-variant-numeric:tabular-nums;line-height:22px}\n.histogramme-piste{width:min(30px,82%);height:100%;display:flex;align-items:flex-end;\n  border-bottom:1px solid rgba(174,184,192,.28)}\n.histogramme-barre{display:block;width:100%;height:var(--pct);\n  background:var(--turq);border-radius:6px 6px 0 0;min-height:0;transform-origin:bottom;\n  transform:scaleY(var(--echelle-y,1));will-change:transform;\n  transition:transform var(--duree-barre,.68s) var(--courbe-douce) var(--delai-barre,0ms),\n    background-color .25s ease}\n.histogramme-colonne.actif .histogramme-barre{background:var(--accent-fort)}\n.histogramme-colonne.actif .histogramme-note{color:var(--accent);font-weight:900}\n.histogramme-note{font-size:13px;font-weight:750;line-height:24px;font-variant-numeric:tabular-nums}\n.voir-plus{border:0;background:none;color:var(--turq);font-size:13.5px;font-weight:700;\n  cursor:pointer;padding:9px 6px 0}\n.liste-entete{display:flex;justify-content:space-between;align-items:center;gap:12px}\n.liste-entete label{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--doux)}\n.liste-entete select{width:auto;max-width:210px;padding:8px 30px 8px 11px;font-size:14px}\n.livres{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:10px}\n.livres li{min-width:0;animation:livre-entre .42s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i) * 24ms)}\n@keyframes livre-entre{from{opacity:0;transform:translateY(12px) scale(.99)}to{opacity:1;transform:none}}\n.livre{position:relative;display:grid;grid-template-columns:72px minmax(0,1fr) 54px;\n  grid-template-rows:minmax(0,1fr);gap:13px;width:100%;min-height:132px;height:100%;\n  text-align:left;background:var(--carte);\n  border:1px solid rgba(174,184,192,.16);border-radius:20px;padding:14px;color:var(--texte);\n  cursor:pointer;box-shadow:var(--ombre-douce);overflow:hidden;\n  transition:transform .2s ease,border-color .2s ease}\n.livre:hover{transform:translateY(-2px);border-color:rgba(69,214,208,.48)}\n.livre:active{transform:scale(.992)}\n.couverture{align-self:center;width:72px;height:108px;border-radius:9px;\n  overflow:hidden;background:var(--carte-2);border:1px solid rgba(174,184,192,.2)}\n.couverture img{display:block;width:100%;height:100%;object-fit:cover}\n.couverture-vide{display:block;width:100%;height:100%;background:var(--fond-2)}\n.livre-corps{min-width:0;display:flex;flex-direction:column;overflow:hidden}\n.livre .titre{overflow-wrap:anywhere;min-height:2.44em;font-weight:780;font-size:17px;line-height:1.22;letter-spacing:-.015em}\n.livre:hover .titre{color:var(--turq-pale)}\n.livre .sous-titre-liste{display:block;color:var(--accent);font-size:13px;font-weight:650;\n  margin-top:2px;overflow-wrap:anywhere}\n.livre .auteur{display:block;color:var(--doux);font-size:14px;margin-top:3px;\n  overflow-wrap:anywhere}\n.livre .collection-liste{display:block;color:var(--accent);font-size:12.5px;font-weight:700;\n  line-height:18px;min-height:36px;margin-top:auto;overflow-wrap:anywhere}\n.pastilles{display:flex;flex-wrap:wrap;gap:5px;min-height:23px;margin-top:auto;\n  padding-top:5px}\n.pastille{border:1px solid rgba(69,214,208,.3);background:rgba(18,60,62,.45);color:var(--turq-pale);\n  border-radius:999px;padding:2px 8px;font-size:11.5px;font-weight:650;text-align:center;\n  overflow-wrap:anywhere;max-width:100%}\n.pastille.theme{border-color:rgba(229,138,168,.38);background:rgba(71,32,47,.55);color:#f2bfd1}\n.badge{align-self:start;justify-self:end;width:54px;text-align:center;font-weight:850;\n  font-size:15px;color:var(--turq);\n  border:1px solid var(--barre);background:rgba(18,60,62,.5);border-radius:999px;\n  padding:4px 4px;font-variant-numeric:tabular-nums}\n.badge.dix{background:var(--accent);border-color:var(--accent);color:var(--sur-accent)}\n.badge.statut{font-weight:650;font-size:11.5px;line-height:1.2;color:var(--doux);\n  border-color:var(--bord);background:rgba(35,38,41,.55);border-radius:14px}\n.vide{padding:34px 18px;text-align:center;color:var(--doux);background:var(--carte);\n  border:1px dashed var(--bord);border-radius:20px}\n.encours-section{margin-top:26px}\n.encours-section:first-of-type{margin-top:6px}\n.livre-encours{grid-template-columns:72px minmax(0,1fr)}\n.livre .format-liste{display:block;color:var(--turq);font-size:12.5px;line-height:18px;height:18px;\n  font-weight:700;margin-top:5px;min-height:18px;overflow-wrap:anywhere}\n.ajout-carte{display:none}\nbody.pont-actif .ajout-carte{display:grid}\n.ajout-carte{border-style:dashed;border-color:rgba(69,214,208,.45)}\n.ajout-plus{align-self:center;width:72px;height:108px;border-radius:9px;\n  border:1px dashed rgba(69,214,208,.45);display:flex;align-items:center;\n  justify-content:center;color:var(--turq)}\n.ajout-plus svg{width:30px;height:30px}\n.pipeline-liste{list-style:none;margin:0;padding:0;display:grid;gap:10px}\n.pipeline-carte{display:grid;grid-template-columns:60px minmax(0,1fr);gap:14px;min-height:118px;\n  width:100%;text-align:left;background:var(--carte);color:var(--texte);\n  border:1px solid rgba(69,214,208,.28);border-radius:20px;padding:14px;\n  box-shadow:var(--ombre-douce);font:inherit}\nbutton.pipeline-carte{cursor:pointer;transition:transform .2s ease,border-color .2s ease}\nbutton.pipeline-carte:hover{transform:translateY(-2px);border-color:rgba(69,214,208,.48)}\n.pipeline-couverture{width:60px;height:90px;border-radius:8px;overflow:hidden;\n  background:var(--carte-2);border:1px solid rgba(174,184,192,.2);align-self:start}\n.pipeline-couverture img{display:block;width:100%;height:100%;object-fit:cover}\n.pipeline-corps{min-width:0;display:flex;flex-direction:column}\n.pipeline-carte .titre{overflow-wrap:anywhere;font-weight:780;font-size:17px;line-height:1.22;min-height:2.44em;\n  overflow:hidden}\n.pipeline-carte .auteur{display:block;color:var(--doux);font-size:14px;margin-top:2px;\n  overflow-wrap:anywhere}\n.pipeline-ligne{display:block;font-size:13.5px;margin-top:8px;color:var(--texte);overflow-wrap:anywhere}\n.pipeline-arrivee{display:block;font-size:13.5px;margin-top:3px;color:var(--turq-pale);\n  font-weight:650;overflow-wrap:anywhere}\n.pipeline-discret{display:block;color:var(--doux);font-size:13px;margin-top:3px;overflow-wrap:anywhere}\n#pipeline-maj{font-size:12.5px}\n.pipeline-absent{padding:20px 18px;text-align:center;color:var(--doux);\n  background:var(--carte);border:1px dashed var(--bord);border-radius:20px;font-size:14px}\n/* Constellations orbitales v0.5.9 : aucun cadre, aucun pincement.\n   Les noeuds tournent lentement comme des planetes, les plus lies\n   pres du centre, les autres sortent parfois de l'ecran puis reviennent.\n   Le titre au-dessus donne une surface de defilement pour faire\n   disparaitre les controles Obsidian. */\n#vue-themes .titre-vue{display:none}\n#vue-themes .agregats{gap:0}\n.constellation-carte{position:relative;overflow:visible;background:transparent;\n  padding:0;margin:0;border:0;border-radius:0;box-shadow:none}\n.constellation{width:100%;height:clamp(560px,calc(100dvh - 192px),900px);\n  display:block;margin:0;overflow:visible;touch-action:pan-y;user-select:none;\n  -webkit-user-select:none}\n.constellation .lien-theme{stroke:rgba(69,214,208,.30);stroke-linecap:round;\n  transition:opacity .25s ease}\n.constellation .lien-theme.faible{stroke:rgba(69,214,208,.14)}\n.constellation .lien-theme.fort{stroke:rgba(69,214,208,.58)}\n.constellation .lien-theme.selection{stroke:rgba(229,138,168,.88)}\n.constellation.avec-selection .lien-theme:not(.selection){opacity:.06}\n.constellation .noeud{cursor:pointer;touch-action:pan-y;transition:opacity .25s ease}\n.constellation.avec-selection .noeud:not(.actif):not(.connecte){opacity:.28}\n.constellation .zone-tactile{fill:transparent}\n.constellation .centre{fill:#173f42;stroke:var(--turq);stroke-width:1.8;\n  transition:fill .2s ease,stroke .2s ease,transform .2s ease;transform-box:fill-box;transform-origin:center}\n.constellation .noeud:hover .centre,.constellation .noeud:focus .centre{transform:scale(1.1)}\n.constellation .noeud.actif .centre{fill:var(--accent-fort);stroke:var(--accent)}\n.constellation .noeud.connecte .centre{stroke:var(--turq-pale);stroke-width:3}\n.constellation .nombre{fill:var(--texte);font-size:15px;font-weight:850;text-anchor:middle;pointer-events:none}\n.constellation .etiquette{fill:var(--texte);font-size:16px;font-weight:680;text-anchor:middle;pointer-events:none;\n  paint-order:stroke;stroke:rgba(35,38,41,.94);stroke-width:4px;stroke-linejoin:round;\n  transition:opacity .25s ease}\n.constellation-bascule{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:3;margin:0;\n  display:grid;grid-template-columns:1fr 1fr;width:min(248px,72%);gap:2px;padding:3px;\n  border:1px solid rgba(174,184,192,.24);border-radius:999px;\n  background:var(--verre);backdrop-filter:blur(22px) saturate(1.08);\n  -webkit-backdrop-filter:blur(22px) saturate(1.08)}\n.constellation-bascule button{border:0;background:transparent;color:var(--doux);\n  min-height:34px;border-radius:999px;font:inherit;font-size:13px;\n  font-weight:800;cursor:pointer}\n.constellation-bascule button.actif{background:var(--turq-doux);\n  color:var(--turq-pale);box-shadow:inset 0 0 0 1px rgba(69,214,208,.45)}\n.constellation-ouvrir{display:block;margin:2px auto 14px;max-width:calc(100% - 24px);\n  border:1px solid rgba(229,138,168,.55);background:var(--accent-doux);\n  color:var(--texte);border-radius:999px;min-height:40px;padding:8px 16px;\n  font:inherit;font-weight:800;cursor:pointer;white-space:normal}\n.constellation-vide{padding:72px 22px 36px;text-align:center;color:var(--doux)}\n.frise-decennies{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 12px;scrollbar-width:none}\n.frise-decennies::-webkit-scrollbar{display:none}\n.frise-decennies button{flex:0 0 auto;border:1px solid rgba(69,214,208,.35);background:transparent;\n  color:var(--doux);border-radius:999px;padding:7px 13px;font-size:13px;font-weight:700;cursor:pointer;\n  font-variant-numeric:tabular-nums;transition:background .18s ease,color .18s ease,border-color .18s ease}\n.frise-decennies button:hover{color:var(--texte);border-color:var(--turq)}\n.frise-decennies button.actif{background:var(--accent);border-color:var(--accent);color:var(--sur-accent)}\n.frise-decennies button b{color:var(--turq-pale);font-weight:850}\n.frise-decennies button.actif b{color:var(--sur-accent)}\nbody.vue-epoques{overflow:hidden}\nbody.vue-encours .barre-outils{display:none}\n/* Citation d'ouverture absente dans les trois modes Regards,\n   demande de Nicolas le 23 dec. 2026, presente ailleurs. */\nbody.vue-regards .citation-entete{display:none}\nbody.vue-epoques footer{display:none}\n/* En-tete Regards unifie, modele Epoques reproduit dans Themes\n   et Tiers a la demande de Nicolas le 23 dec. 2026 : segmenté\n   fixe en haut, les 3 pastilles classiques juste en dessous,\n   contenu sous l'en-tete, aucun controle derriere un autre.\n   Le panneau de filtres ouvert flotte en verre depoli. */\nbody.vue-regards .barre-outils{position:fixed;left:10px;top:62px;\n  z-index:45;margin:0;padding:0;border:0;\n  width:min(382px,calc(100vw - 20px));pointer-events:none}\nbody.vue-regards .barre-outils .actions-filtres,\nbody.vue-regards .barre-outils .panneau-filtres.ouvert{pointer-events:auto}\nbody.vue-regards .panneau-filtres:not(.ouvert){display:none}\nbody.vue-regards .panneau-contenu{max-height:calc(100dvh - 230px);\n  overflow-y:auto}\nbody.vue-regards .app{padding-top:118px}\nbody.vue-epoques .app{width:100%;padding:0}\n#vue-epoques.active{height:calc(100dvh - 82px - env(safe-area-inset-bottom));\n  animation:none}\n\n.chrono-cadre{position:relative;height:100%;overflow:hidden;background:var(--fond)}\n.chrono-scene{height:100%;overflow-y:auto;overscroll-behavior:contain;\n  scrollbar-width:none;-webkit-overflow-scrolling:touch}\n.chrono-scene::-webkit-scrollbar{display:none}\n.chrono-entete{position:sticky;top:0;z-index:30;height:72px;\n  display:flex;align-items:flex-end;justify-content:space-between;gap:16px;\n  padding:calc(10px + var(--zone-sure-haut)) 18px 8px;\n  background:transparent;border-bottom:1px solid transparent;\n  text-shadow:0 2px 14px rgba(0,0,0,.85),0 0 3px rgba(0,0,0,.9)}\n.chrono-entete h2{margin:0;font-size:clamp(24px,6.5vw,34px);line-height:1;\n  letter-spacing:-.035em}\n.chrono-annee-geante{display:flex;align-items:flex-end;gap:8px;\n  color:var(--turq-pale);font-size:clamp(34px,10vw,56px);line-height:.88;\n  font-weight:950;letter-spacing:-.065em;font-variant-numeric:tabular-nums;\n  white-space:nowrap}\n.chrono-odometre{display:flex;height:1em;overflow:hidden}\n.chrono-chiffre{display:block;width:.58em;height:1em;overflow:hidden}\n.chrono-chiffre>span{display:flex;flex-direction:column;\n  transition:transform .72s var(--courbe-douce);will-change:transform}\n.chrono-chiffre i{display:block;height:1em;font-style:normal;text-align:center}\n.chrono-annee-suffixe{padding-bottom:.16em;color:var(--accent);\n  font-size:clamp(12px,3.2vw,16px);line-height:1;font-weight:900;\n  letter-spacing:-.01em;max-width:92px;white-space:normal;text-align:left}\n.strates-epoques{padding:0 16px 170px}\n.strates-densite{display:flex;align-items:flex-end;gap:3px;height:26px;\n  margin:2px 0;border-bottom:2px solid var(--turq-doux);padding:0 2px}\n.strates-densite i{flex:1;background:var(--turq);border-radius:3px 3px 0 0;\n  opacity:.85;min-height:3px}\n.strates-densite i.ancien{background:var(--accent)}\n.strates-densite i.trou{flex:2.2;background:transparent;height:6px!important;\n  border-top:2px dashed var(--bord);border-radius:0}\n.strates-densite-libelles{display:flex;justify-content:space-between;gap:8px;\n  color:var(--doux);font-size:10px;font-weight:700;margin-bottom:4px}\n.strates-bascule{display:grid;grid-template-columns:1fr 1fr;gap:2px;padding:2px;\n  margin:6px 0 2px;border:1px solid rgba(174,184,192,.24);border-radius:999px;\n  background:var(--verre);backdrop-filter:blur(22px) saturate(1.08);\n  -webkit-backdrop-filter:blur(22px) saturate(1.08)}\n.strates-bascule button{border:0;background:transparent;color:var(--doux);\n  min-height:34px;border-radius:999px;font:inherit;font-size:13px;\n  font-weight:800;cursor:pointer;padding:0 8px}\n.strates-bascule button.actif{background:var(--turq-doux);color:var(--turq-pale);\n  box-shadow:inset 0 0 0 1px rgba(69,214,208,.45)}\n.strates-bascule button[data-epoques-mode=\"esprit\"].actif{\n  background:var(--accent-doux);color:#f3c3d2;\n  box-shadow:inset 0 0 0 1px rgba(229,138,168,.5)}\n.strate-epoque{border-top:1px solid var(--bord);padding:12px 0;\n  scroll-margin-top:64px}\n.strate-epoque.centre .strate-titre{color:var(--turq-pale)}\n.strate-titre{margin:0;font-size:19px;letter-spacing:-.02em}\n.strate-meta{color:var(--turq-pale);font-size:12px;font-weight:800;\n  margin:3px 0 6px;font-variant-numeric:tabular-nums;line-height:1.45}\n.strate-echelle{display:grid;grid-template-columns:118px minmax(0,1fr) 26px;\n  gap:10px;margin:0 0 2px;padding:0 2px;color:var(--doux);font-size:10.5px;\n  font-weight:700;font-variant-numeric:tabular-nums}\n.strate-echelle-bornes{display:flex;justify-content:space-between}\n.strates-epoques.mode-esprit .strate-echelle{display:none}\n.strate-rupture{display:flex;align-items:center;gap:10px;color:var(--doux);\n  font-size:11.5px;font-weight:800;padding:8px 0 2px;text-align:center}\n.strate-rupture::before,.strate-rupture::after{content:\"\";flex:1;\n  border-top:2px dashed var(--bord)}\n.veine-auteur{display:grid;grid-template-columns:118px minmax(0,1fr) 26px;\n  gap:10px;align-items:center;width:100%;padding:8px 2px;border:0;\n  border-radius:14px;background:transparent;color:var(--texte);\n  font:inherit;text-align:left;cursor:pointer;\n  -webkit-tap-highlight-color:transparent;transition:opacity .2s ease,background .2s ease}\n.veine-auteur:active{background:rgba(69,214,208,.08)}\n.veine-nom{font-size:13px;font-weight:800;line-height:1.15;overflow-wrap:anywhere}\n.veine-nom small{display:block;color:var(--doux);font-weight:650;font-size:11px;\n  margin-top:2px;line-height:1.3}\n.veine-ligne{position:relative;height:24px}\n.veine-ligne::before{content:\"\";position:absolute;left:0;right:0;top:11px;\n  height:3px;border-radius:99px;background:var(--turq-doux)}\n.veine-point{position:absolute;top:6px;width:13px;height:13px;border-radius:50%;\n  background:var(--turq);border:2px solid var(--fond);\n  transform:translateX(-50%)}\n.veine-point.tier-s{background:var(--accent)}\n.veine-point.a-venir{background:transparent;border-color:var(--doux)}\n.veine-point.en-cours{background:var(--accent);border-color:var(--fond)}\n.veine-compte{color:var(--doux);font-weight:850;font-size:12px;text-align:right;\n  font-variant-numeric:tabular-nums}\n.strates-epoques.auteur-choisi .veine-auteur{opacity:.32}\n.strates-epoques.auteur-choisi .veine-auteur.choisie{opacity:1;\n  background:rgba(69,214,208,.09)}\n.strates-epoques.auteur-choisi .veine-auteur.choisie .veine-ligne::before{\n  background:var(--turq)}\n.veine-livres{display:none;gap:10px;overflow-x:auto;padding:8px 2px 12px;\n  scrollbar-width:none}\n.veine-livres::-webkit-scrollbar{display:none}\n.veine-livres.ouvert{display:flex}\n.veine-livre{flex:0 0 64px;width:64px;padding:0;border:0;background:none;\n  color:var(--texte);font:inherit;text-align:left;cursor:pointer}\n.veine-couverture{display:block;width:64px;height:96px;border-radius:8px;\n  overflow:hidden;background:var(--carte-2);\n  border:1px solid rgba(174,184,192,.3);box-shadow:0 8px 18px rgba(0,0,0,.4)}\n.veine-couverture img{display:block;width:100%;height:100%;object-fit:cover;\n  pointer-events:none}\n.veine-livre-titre{display:block;margin-top:6px;font-size:11px;font-weight:750;\n  line-height:1.25;overflow-wrap:anywhere}\n.veine-livre-meta{display:block;margin-top:2px;color:var(--turq-pale);\n  font-size:10.5px;font-weight:750;font-variant-numeric:tabular-nums}\n.strate-esprit{display:none}\n.strates-epoques.mode-esprit .strate-esprit{display:block}\n.strates-epoques.mode-esprit .veine-auteur,\n.strates-epoques.mode-esprit .veine-livres{display:none}\n.esprit-courants{position:relative;margin:2px 0 0 6px;padding-left:22px}\n.esprit-courants::before{content:\"\";position:absolute;left:6px;top:0;bottom:0;\n  width:5px;border-radius:99px;background:var(--turq-doux)}\n.esprit-courant{position:relative;padding:10px 0;border-bottom:1px solid #30353b}\n.esprit-courant:last-child{border-bottom:0}\n.esprit-courant::before{content:\"\";position:absolute;left:-21px;top:16px;\n  width:13px;height:13px;border-radius:50%;background:var(--turq);\n  border:2px solid var(--fond)}\n.esprit-courant.chaud::before{background:var(--accent)}\n.esprit-courant h4{margin:0;font-size:15.5px}\n.esprit-courant p{margin:3px 0 0;color:var(--doux);font-size:12.5px;line-height:1.45}\n.esprit-barre{height:7px;background:var(--carte-2);border-radius:99px;\n  margin-top:8px;overflow:hidden}\n.esprit-barre i{display:block;height:100%;background:var(--turq);border-radius:99px}\n.esprit-courant.chaud .esprit-barre i{background:var(--accent)}\n.esprit-denominateur{color:var(--doux);font-size:12px;line-height:1.5;\n  margin:8px 0 0}\n.strates-legende{color:var(--doux);font-size:12px;line-height:1.55;\n  padding:14px 0 0;border-top:1px solid var(--bord)}\n@media(min-width:700px){\n  .strates-epoques{padding-left:28px;padding-right:28px}\n  .veine-auteur,.strate-echelle{grid-template-columns:170px minmax(0,1fr) 32px}\n}\n@media(min-width:760px){\n  body.vue-epoques .app{padding-left:118px}\n  #vue-epoques.active{height:100dvh}\n}\n@media(prefers-reduced-motion:reduce){\n  .veine-auteur{transition:none}\n}\n\n/* Regards : Thèmes, Époques et Tiers sous un onglet, segmenté\n   interne trois choix, pastille glissante même famille que le\n   segmenté Impressions et Citations de la fiche. */\n.segment-regards{display:none;position:fixed;left:10px;right:10px;\n  top:10px;z-index:44;margin:0;\n  grid-template-columns:repeat(3,1fr);gap:2px;padding:3px;\n  border:1px solid rgba(174,184,192,.22);border-radius:999px;\n  background:var(--verre);backdrop-filter:blur(26px) saturate(1.08);\n  -webkit-backdrop-filter:blur(26px) saturate(1.08);\n  transition:transform .25s ease}\nbody.vue-regards .segment-regards{display:grid}\n.segment-regards-pastille{position:absolute;top:3px;bottom:3px;left:3px;\n  width:calc((100% - 10px)/3);border-radius:999px;background:var(--turq-doux);\n  border:1px solid rgba(69,214,208,.45);\n  transition:transform .25s var(--courbe-douce)}\n.segment-regards[data-regard=\"epoques\"] .segment-regards-pastille{\n  transform:translateX(calc(100% + 2px))}\n.segment-regards[data-regard=\"tiers\"] .segment-regards-pastille{\n  transform:translateX(calc(200% + 4px))}\n.segment-regards button{position:relative;z-index:1;border:0;background:transparent;\n  color:var(--doux);min-height:38px;border-radius:999px;font-size:12.5px;\n  padding:0 1px;font-weight:750;cursor:pointer;transition:color .2s ease}\n.segment-regards button.actif{color:var(--turq-pale)}\n/* Revisite vit dans En cours, entre lectures en cours et\n   reservations : seulement les 3 prochaines questions. */\n.phrases-themes{margin-top:14px}\n.phrase-theme{display:block;width:100%;text-align:left;border:0;\n  border-top:1px solid var(--bord);background:transparent;color:var(--texte);\n  padding:13px 2px;font:inherit;cursor:pointer}\n.phrase-theme:first-of-type{border-top:0}\n.phrase-theme:active{opacity:.72}\n.phrase-theme q{display:block;font-size:16px;line-height:1.5;quotes:\"« \" \" »\"}\n.paragraphe-lie{display:block;font-size:15.5px;line-height:1.55;\n  white-space:pre-line;overflow-wrap:anywhere}\n.paragraphe-commentaire{display:block;color:var(--doux);font-size:15px;\n  line-height:1.55;white-space:pre-line;overflow-wrap:anywhere}\n.paragraphe-citation{display:block;margin:8px 0 0;padding:2px 0 2px 14px;\n  border-left:3px solid var(--turq);font-size:16px;line-height:1.55;\n  white-space:pre-line;overflow-wrap:anywhere}\n.phrase-source{display:block;color:var(--turq-pale);font-size:12.5px;\n  font-weight:750;margin-top:6px}\n.phrase-type{color:var(--doux);font-weight:650}\n.revisite-liste{display:grid;gap:10px;grid-auto-rows:1fr}\n.revisite-carte{display:flex;gap:13px;width:100%;height:100%;min-height:264px;text-align:left;\n  border:1px solid var(--bord);border-radius:18px;background:var(--carte);\n  color:var(--texte);padding:12px;font:inherit;cursor:pointer}\n.revisite-carte:active{transform:scale(.99)}\n.revisite-couverture{flex:0 0 72px;width:72px;height:108px;border-radius:9px;\n  overflow:hidden;background:var(--carte-2);align-self:flex-start}\n.revisite-couverture img{display:block;width:100%;height:100%;object-fit:cover}\n.revisite-texte{flex:1;min-width:0;display:flex;flex-direction:column}\n.revisite-entete{display:flex;gap:8px;align-items:flex-start}\n.revisite-titre{flex:1;min-width:0;font-weight:820;line-height:1.22;min-height:2.44em;\n  overflow-wrap:anywhere}\n.revisite-rang{color:var(--turq-pale);font-size:12px;font-weight:850;\n  font-variant-numeric:tabular-nums}\n.revisite-meta{color:var(--doux);font-size:12.5px;line-height:18px;min-height:18px;\n  margin-top:3px;overflow-wrap:anywhere}\n.revisite-etat{align-self:flex-start;margin-top:8px;border:1px solid rgba(69,214,208,.45);\n  color:var(--turq-pale);border-radius:999px;padding:3px 9px;font-size:11px;\n  line-height:16px;height:24px;font-weight:800;letter-spacing:.03em;\n  text-transform:uppercase;white-space:nowrap}\n.revisite-question{overflow-wrap:anywhere;color:var(--texte);font-size:15px;line-height:1.4;margin-top:8px}\n.tiers-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:2px 2px 12px}\n.tiers-actions>button{border:1px solid rgba(174,184,192,.28);background:transparent;\n  color:var(--doux);border-radius:999px;min-height:34px;padding:5px 13px;\n  font-size:13px;font-weight:700;cursor:pointer}\n.tiers-actions>button:active{color:var(--turq-pale);border-color:rgba(69,214,208,.5)}\n.tiers-actions button:disabled{opacity:.55;cursor:default}\n.tiers-rail{display:flex;gap:2px;margin-left:auto;padding:3px;border-radius:999px;\n  border:1px solid rgba(174,184,192,.22);background:var(--verre)}\n.tiers-rail button{border:0;background:transparent;color:var(--doux);min-height:34px;\n  min-width:34px;padding:4px 8px;font-weight:900}\n.tier-strate{position:relative;border-radius:26px;overflow:hidden;\n  padding:16px 16px 18px 20px;margin-bottom:14px;scroll-margin-top:150px;\n  border:1px solid rgba(174,184,192,.14)}\n.tier-strate::before{content:\"\";position:absolute;left:0;top:0;bottom:0;width:4px;\n  background:var(--strate-accent)}\n.tier-fantome{position:absolute;right:-6px;top:-52px;font-size:190px;line-height:1;\n  font-weight:950;color:rgba(236,239,241,.055);pointer-events:none;user-select:none}\n.tier-s{--strate-accent:var(--turq);--couv:86px;background:#26343a}\n.tier-a{--strate-accent:rgba(69,214,208,.75);--couv:76px;background:#293138}\n.tier-b{--strate-accent:rgba(174,184,192,.7);--couv:68px;background:#2b2f34}\n.tier-c{--strate-accent:rgba(174,184,192,.45);--couv:60px;background:#2d2d31}\n.tier-d{--strate-accent:rgba(229,138,168,.65);--couv:54px;background:#33282e}\n.tier-f{--strate-accent:var(--accent);--couv:54px;background:#3a2430}\n.tier-entete{position:relative;display:flex;align-items:baseline;gap:12px;margin-bottom:14px}\n.tier-lettre{font-size:46px;line-height:.95;font-weight:950;color:var(--strate-accent)}\n.tier-libelle{font-size:13px;font-weight:850;letter-spacing:.14em;text-transform:uppercase}\n.tier-compte{margin-left:auto;color:var(--doux);font-size:13px;font-weight:700;\n  position:relative;z-index:1}\n.tier-livres{position:relative;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start}\n.tier-livre{position:relative;width:var(--couv);padding:0;border:0;background:none;\n  cursor:pointer;text-align:left;color:var(--doux)}\n.tier-couverture{display:block;width:var(--couv);height:calc(var(--couv)*1.5);\n  border-radius:9px;overflow:hidden;background:var(--carte-2);\n  border:1px solid rgba(174,184,192,.24)}\n.tier-couverture img{display:block;width:100%;height:100%;object-fit:cover}\n.tier-reco{position:absolute;top:4px;left:3px;right:3px;z-index:1;\n  padding:2px 1px;border-radius:8px;background:rgba(90,32,52,.88);color:#f2bfd1;\n  border:1px solid rgba(229,138,168,.55);\n  font-size:min(8px,calc(var(--couv)*.118));font-weight:800;letter-spacing:-.3px;\n  line-height:1.15;text-align:center;white-space:nowrap;overflow:hidden}\n.tier-reco.fans{background:rgba(16,74,72,.88);color:var(--turq-pale);\n  border-color:rgba(69,214,208,.55)}\n@media(max-width:430px){.tier-s{--couv:74px}.tier-a{--couv:66px}\n  .tier-b{--couv:60px}.tier-c{--couv:54px}.tier-d,.tier-f{--couv:50px}\n  .tier-fantome{font-size:150px;top:-40px}.tiers-rail{margin-left:0}}\n.navigation{position:fixed;z-index:50;left:10px;right:10px;bottom:calc(2px + env(safe-area-inset-bottom) * .45);\n  display:grid;grid-template-columns:repeat(5,1fr);gap:2px;padding:6px 4px;border-radius:23px;\n  border:1px solid var(--bord);background:var(--verre);\n  backdrop-filter:blur(26px) saturate(1.08);-webkit-backdrop-filter:blur(26px) saturate(1.08);\n  box-shadow:0 18px 45px rgba(0,0,0,.52)}\n.navigation button{border:0;background:transparent;color:var(--doux);border-radius:17px;\n  min-height:58px;padding:6px 1px;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;\n  gap:2px;font-size:10.5px;font-weight:750;cursor:pointer;white-space:nowrap;letter-spacing:-.02em;transition:background .22s ease,color .22s ease,transform .22s ease}\n.navigation svg{width:20px;height:20px}\n.navigation button.actif{background:var(--turq-doux);color:var(--texte)}\n.navigation button:active{transform:scale(.96)}\n#detail{position:fixed;inset:0;z-index:70;display:none}\n#detail.ouvert{display:block}\n.voile{position:absolute;inset:0;background:rgba(8,10,12,.72);opacity:0;transition:opacity .28s ease}\n#detail.visible .voile{opacity:1}\n.feuille{position:absolute;left:0;right:0;bottom:0;max-height:94dvh;overflow-y:auto;overflow-x:hidden;max-width:100%;overscroll-behavior:contain;\n  background:var(--carte);color:var(--texte);\n  border:1px solid rgba(174,184,192,.2);border-bottom:0;border-radius:27px 27px 0 0;\n  padding:10px 20px calc(42px + env(safe-area-inset-bottom));box-shadow:var(--ombre);\n  transform:translateY(104%);transition:transform .38s cubic-bezier(.2,.85,.25,1)}\n#detail.visible .feuille{transform:none}\n.poignee{width:52px;height:5px;border-radius:999px;background:#69737c;margin:2px auto 14px;touch-action:none;cursor:grab}\n.entete-detail{position:sticky;top:-10px;z-index:2;display:flex;align-items:center;\n  gap:10px;margin:0 -8px 8px;padding:10px 0;background:var(--carte);max-width:calc(100% + 16px)}\n.entete-detail .compte{margin-right:auto}\n.bouton-rond.bouton-fermer{margin-left:auto;flex:0 0 auto;width:44px;height:44px}\n.bouton-rond{border:1px solid var(--bord);background:rgba(35,38,41,.82);color:var(--texte);\n  border-radius:999px;min-width:42px;height:42px;padding:0 13px;font-size:15px;font-weight:750;cursor:pointer;\n  display:inline-flex;align-items:center;gap:4px}\n.bouton-rond svg{width:17px;height:17px;flex:0 0 auto}\n.bouton-rond.bouton-fermer{padding:0;justify-content:center}\n.bouton-rond[hidden]{display:none}\n.detail-tete{display:grid;grid-template-columns:112px minmax(0,1fr);gap:18px;\n  align-items:start;margin-bottom:4px}\n.detail-couverture{width:112px;height:168px;border-radius:12px;overflow:hidden;\n  background:var(--carte-2);border:1px solid rgba(174,184,192,.2)}\n.detail-couverture img{display:block;width:100%;height:100%;object-fit:cover}\n.detail-infos{min-width:0;padding-top:4px;display:flex;flex-direction:column}\n.feuille h2.titre-livre{overflow-wrap:anywhere;font-size:clamp(26px,6.5vw,38px);line-height:1.05;letter-spacing:-.035em;margin:2px 0 4px}\n.feuille .sous-titre{color:var(--accent);font-weight:700;margin:0 0 4px;line-height:1.25;overflow-wrap:anywhere}\n.feuille .sous-titre:empty{display:none}\n.feuille .auteur-livre{font-size:17px;line-height:1.25;min-height:1.25em;color:var(--doux);margin:0;overflow-wrap:anywhere}\n.detail-pastille-unique{margin-top:9px;align-self:flex-start;display:inline-flex;align-items:center;min-height:30px;padding:4px 11px;text-align:center}\n.faits{margin:18px 0 20px;border-top:1px solid rgba(174,184,192,.18)}\n.fait{display:grid;grid-template-columns:172px minmax(0,1fr);gap:16px;\n  padding:10px 2px;border-bottom:1px solid rgba(174,184,192,.12);align-items:baseline}\n.fait dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;\n  color:var(--turq-pale);font-weight:750}\n.fait dd{margin:0;font-weight:650;overflow-wrap:anywhere}\n.fait button.valeur-lien{border:0;background:none;padding:0;font-weight:750;font-size:15px;\n  color:var(--turq);cursor:pointer;text-align:left}\n.section-liens{margin-bottom:18px}\n.section-liens h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);margin:0 0 9px}\n.chips-themes{display:flex;flex-wrap:wrap;gap:8px}\n.chip-theme{border:1px solid var(--accent-fort);background:var(--accent-doux);color:var(--texte);\n  border-radius:999px;padding:8px 13px;font-size:13.5px;cursor:pointer;min-height:40px}\n.chip-theme.propose{border-style:dashed;background:transparent}\n.chip-theme .mention{color:var(--doux);font-size:11.5px}\n.chip-theme.actif{background:var(--accent);color:var(--sur-accent);font-weight:800}\n.liens-liste{list-style:none;margin:0;padding:0;border:1px solid rgba(174,184,192,.16);\n  border-radius:16px;overflow:hidden;background:rgba(35,38,41,.45)}\n.liens-liste li+li{border-top:1px solid rgba(174,184,192,.14)}\n.lien-livre{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;\n  min-height:50px;text-align:left;background:none;border:0;padding:11px 14px;font-size:15px;color:var(--texte);cursor:pointer}\n.lien-livre:hover{background:rgba(69,214,208,.08)}\n.lien-livre .titre{font-weight:700;min-width:0;overflow:hidden;\n  overflow-wrap:anywhere}\n.lien-livre .precision{color:var(--doux);font-size:12.5px;white-space:nowrap}\n.lien-livre.courant{cursor:default;color:var(--doux)}\n.lien-livre.courant .titre{color:var(--accent)}\n.bouton-filtre{border:1px solid var(--turq);background:var(--turq-doux);color:var(--texte);\n  border-radius:999px;padding:9px 15px;font-size:13.5px;font-weight:700;cursor:pointer;margin-top:10px;min-height:42px}\n.note-texte{font-size:16px;line-height:1.68;max-width:72ch;overflow-wrap:break-word}\n.feuille img{max-width:100%}\n.note-texte h3{font-size:18px;margin:24px 0 7px;color:var(--accent)}\n.note-texte h4{font-size:16px;margin:18px 0 6px;color:var(--accent)}\n.note-texte p{margin:0 0 13px}\n.note-texte blockquote.note-citation{margin:0 0 13px;padding:2px 0 2px 14px;\n  border-left:3px solid var(--turq);color:var(--texte)}\n.note-texte p.note-commentaire{color:var(--doux);font-size:14.5px;margin-bottom:7px}\n.note-texte ul{margin:0 0 13px;padding-left:21px}\n.note-texte .lien{color:var(--doux)}\n.note-texte button.lien{border:0;background:none;padding:0;font:inherit;cursor:pointer;\n  text-decoration:underline dotted;text-underline-offset:3px}\n.note-texte button.lien-livre-texte{color:var(--turq)}\n.note-texte button.lien-theme-texte{color:var(--accent);font-weight:700}\n/* Fiche repliable : la flèche est incorporée à la ligne de séparation,\n   la ligne et la flèche descendent pour découvrir les métadonnées. */\n.separateur-metadonnees{position:relative;width:100%;height:48px;margin:10px 0 4px;border:0;\n  background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}\n.separateur-metadonnees::before{content:\"\";position:absolute;left:0;right:0;top:50%;height:1px;\n  background:rgba(174,184,192,.28);transform:scaleX(.992);transform-origin:center;\n  transition:transform .58s var(--courbe-douce),background-color .35s ease,opacity .35s ease}\n.separateur-metadonnees .chevron{position:relative;width:34px;height:34px;\n  border:1px solid rgba(174,184,192,.3);border-radius:50%;display:grid;place-items:center;\n  color:var(--doux);background:var(--carte);line-height:1;\n\n  box-shadow:0 5px 16px rgba(0,0,0,.2);will-change:transform;\n  transition:transform .58s var(--courbe-ressort),color .25s ease,\n    border-color .25s ease,background-color .25s ease,box-shadow .35s ease}\n.separateur-metadonnees .chevron svg{width:18px;height:18px}\n.separateur-metadonnees:hover .chevron{color:var(--turq-pale);border-color:var(--barre);background:var(--turq-doux)}\n.separateur-metadonnees[aria-expanded=\"true\"]::before{transform:scaleX(1);\n  background:rgba(69,214,208,.42)}\n.separateur-metadonnees[aria-expanded=\"true\"] .chevron{transform:rotate(180deg);\n  color:var(--turq-pale);border-color:var(--barre);background:var(--turq-doux);\n  box-shadow:0 7px 20px rgba(0,0,0,.26)}\n.metadonnees{height:0;opacity:0;overflow:hidden;will-change:height,opacity}\n.metadonnees>div{overflow:hidden;min-height:0;opacity:.25;\n  transform:translateY(-9px) scale(.996);transform-origin:top center;\n  transition:transform .58s var(--courbe-douce),opacity .42s ease}\n.metadonnees.ouvert>div{opacity:1;transform:none}\n.metadonnees .faits{margin:14px 0 2px;border-top:0}\n/* Collections */\n.collections{display:grid;grid-template-columns:1fr;gap:12px}\n.collection-carte{height:318px;background:var(--carte);border:1px solid rgba(174,184,192,.16);\n  border-radius:22px;padding:17px;box-shadow:var(--ombre-douce);overflow:hidden;display:flex;flex-direction:column}\n.collection-tete{display:flex;justify-content:space-between;gap:12px;align-items:center;height:34px}\n.collection-tete>div{min-width:0}\n.collection-tete h3{margin:0;font-size:21px;line-height:1.12;letter-spacing:-.025em;overflow-wrap:anywhere}\n.collection-score{flex:0 0 auto;width:52px;text-align:center;border:1px solid var(--barre);border-radius:999px;\n  padding:4px 2px;color:var(--turq-pale);font-weight:850;font-variant-numeric:tabular-nums}\n.collection-score.dix{background:var(--accent);border-color:var(--accent);color:var(--sur-accent)}\n.collection-couvertures{display:flex;gap:8px;height:108px;margin:12px 0 10px;overflow-x:auto;overflow-y:hidden;\n  padding:2px 1px 4px;scrollbar-width:none}\n.collection-couvertures::-webkit-scrollbar{display:none}\n.collection-tome{flex:0 0 58px;width:58px;text-align:center}\n.collection-couverture{position:relative;display:block;width:58px;height:87px;padding:0;border:1px solid rgba(174,184,192,.22);\n  border-radius:8px;overflow:hidden;background:var(--fond-2);cursor:pointer;transition:transform .18s ease,border-color .18s ease}\n.collection-couverture:hover{transform:translateY(-3px);border-color:var(--turq)}\n.collection-couverture img{display:block;width:100%;height:100%;object-fit:cover}\n.collection-couverture.termine{box-shadow:inset 0 -4px 0 var(--turq)}\n.collection-couverture.en_cours{box-shadow:inset 0 -4px 0 var(--accent)}\n.collection-couverture.a_venir{opacity:.62}\n.collection-numero{display:block;height:15px;line-height:15px;color:#7f8a93;font-size:10.5px;\n  font-weight:700;font-variant-numeric:tabular-nums}\n.collection-tendance{height:92px;border-top:1px solid rgba(174,184,192,.16);padding-top:9px}\n.collection-dates{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:baseline;\n  color:var(--doux);font-size:11.5px;line-height:16px;white-space:nowrap}\n.collection-dates b{color:var(--texte);font-size:12.5px;font-variant-numeric:tabular-nums}\n.collection-dates .fin{text-align:right}\n.collection-dates .fleche{color:var(--turq);display:inline-flex;align-items:center}\n.collection-dates .fleche svg{width:16px;height:16px}\n.collection-graphique{display:block;width:100%;height:64px;margin-top:3px;overflow:visible}\n.collection-graphique .ligne-score{fill:none;stroke:var(--turq);stroke-width:2.6;\n  stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;\n  stroke-dashoffset:var(--trace-collection,0);\n  transition:stroke-dashoffset .95s var(--courbe-douce) var(--delai-barre,0ms)}\n.collection-graphique circle,.collection-graphique text{\n  transition:opacity .5s ease var(--delai-points,0ms),\n    transform .58s var(--courbe-ressort) var(--delai-points,0ms);\n  transform-box:fill-box;transform-origin:center}\n.collection-graphique:not(.visible) circle,\n.collection-graphique:not(.visible) text{opacity:0;transform:scale(.55)}\n.collection-graphique .point-score{fill:var(--fond-2);stroke:var(--turq-pale);stroke-width:2}\n.collection-graphique .point-score.en_cours{stroke:var(--accent);fill:var(--accent-doux)}\n.collection-graphique .point-vide{fill:var(--carte);stroke:#69737c;stroke-width:1.6}\n.collection-graphique .point-vide.en_cours{stroke:var(--accent)}\n.collection-graphique .point-bout{fill:var(--turq);stroke:var(--turq-pale);stroke-width:1.6}\n.collection-graphique .point-bout.en_cours{fill:var(--accent);stroke:var(--accent)}\n.collection-graphique .score-bout{fill:#073638;font-size:10.5px;font-weight:900;\n  text-anchor:middle;pointer-events:none;font-variant-numeric:tabular-nums}\n.collection-pied{display:flex;justify-content:flex-end;align-items:center;height:24px;margin-top:auto}\n.collection-voir{border:0;background:none;color:var(--turq);font-size:12.5px;font-weight:800;cursor:pointer;padding:4px 0;white-space:nowrap;display:inline-flex;align-items:center;gap:2px}\n.collection-voir svg{width:14px;height:14px}\n/* Rétrospective */\n.retrospective-appel{margin:0 0 14px;border:1px solid rgba(229,138,168,.42);background:var(--accent-doux);\n  border-radius:22px;padding:16px 17px;display:flex;align-items:center;justify-content:space-between;gap:14px;box-shadow:var(--ombre-douce)}\n.retrospective-appel h2{margin:0;font-size:21px;letter-spacing:-.025em}\n.retrospective-appel p{margin:3px 0 0;color:#e8c7d2;font-size:13px}\n.retrospective-appel button{flex:0 0 auto;border:0;border-radius:999px;background:var(--accent);color:var(--sur-accent);\n  min-height:46px;padding:0 17px;font-weight:900;cursor:pointer;display:inline-flex;align-items:center;gap:7px}\n.retrospective-appel button svg{width:15px;height:15px}\n#retrospective{position:fixed;inset:0;z-index:90;display:none;background:#17191c;color:var(--texte);\n  overscroll-behavior:none}\n#retrospective.ouvert{display:block}\n.retro-scene{position:relative;height:100%;width:100%;margin:0;padding:0;\n  display:flex;flex-direction:column;background:#17191c;touch-action:none;\n  user-select:none;-webkit-user-select:none;outline:none}\n.retro-segments{position:absolute;z-index:6;left:18px;right:18px;\n  top:calc(10px + var(--zone-sure-haut));display:grid;\n  grid-auto-flow:column;grid-auto-columns:1fr;gap:5px;pointer-events:none}\n.retro-segments i{height:4px;min-height:4px;max-height:4px;border-radius:999px;background:rgba(236,239,241,.2);overflow:hidden}\n.retro-segments i b{display:block;height:100%;width:100%;border-radius:999px;background:var(--turq);\n  transform:scaleX(0);transform-origin:left;will-change:transform}\n.retro-segments i.passe b{transform:scaleX(1);background:var(--accent-fort);\n  transition:background-color .35s ease}\n.retro-fermer{position:absolute;z-index:7;right:18px;\n  top:calc(24px + var(--zone-sure-haut));border:1px solid var(--bord);\n  background:rgba(35,38,41,.94);color:var(--texte);\n  width:42px;height:42px;border-radius:50%;cursor:pointer;\n  display:grid;place-items:center;padding:0}\n.retro-fermer svg{width:18px;height:18px}\n.retro-fenetre{flex:1;min-height:0;overflow:hidden;touch-action:none;background:#17191c;\n  user-select:none;-webkit-user-select:none;contain:paint}\n.retro-fenetre button{touch-action:none}\n.retro-piste{display:flex;height:100%;will-change:transform;background:#17191c;\n  backface-visibility:hidden;-webkit-backface-visibility:hidden;\n  transition:transform .72s var(--courbe-douce)}\n.retro-piste.sans-transition{transition:none}\n.retro-diapo{flex:0 0 100%;min-width:0;height:100%;display:flex;flex-direction:column;\n  justify-content:center;\n  padding:calc(72px + var(--zone-sure-haut)) max(20px,calc((100% - 920px)/2 + 20px))\n  calc(52px + var(--zone-sure-bas));overflow:hidden;opacity:1;background:#17191c;\n  transform:translateZ(0);backface-visibility:hidden;-webkit-backface-visibility:hidden}\n.retro-diapo.active{opacity:1;transform:translateZ(0)}\n.retro-diapo.entree>*:not(.retro-mur){animation:retro-element .74s var(--courbe-douce) both}\n.retro-diapo.pre-entree>*:not(.retro-mur){opacity:.38;transform:translateY(14px)}\n.retro-diapo.pre-entree .retro-couvertures button,\n.retro-diapo.pre-entree .retro-ligne{opacity:.42;transform:translateY(11px)}\n.retro-diapo.entree>*:nth-child(1){animation-delay:40ms}\n.retro-diapo.entree>*:nth-child(2){animation-delay:105ms}\n.retro-diapo.entree>*:nth-child(3){animation-delay:170ms}\n.retro-diapo.entree>*:nth-child(4){animation-delay:235ms}\n.retro-diapo.entree>*:nth-child(5){animation-delay:300ms}\n@keyframes retro-element{from{opacity:.38;transform:translateY(14px)}\n  to{opacity:1;transform:none}}\n.retro-diapo.entree .retro-couvertures button,\n.retro-diapo.entree .retro-ligne{\n  animation:retro-cascade .68s var(--courbe-douce) both;\n  animation-delay:calc(230ms + var(--i,0) * 42ms)}\n@keyframes retro-cascade{from{opacity:.42;transform:translateY(11px)}\n  to{opacity:1;transform:none}}\n.retro-diapo{position:relative}\n.retro-mur{position:absolute;inset:0;overflow:hidden;background:#17191c}\n.retro-mur-couvertures{position:absolute;inset:0;display:grid;gap:2px;padding:0}\n.retro-mur-couvertures button{border:0;padding:0;background:var(--carte);\n  border-radius:0;overflow:hidden;min-height:0;min-width:0;cursor:pointer}\n.retro-mur-couvertures img{width:100%;height:100%;object-fit:cover;display:block;\n  pointer-events:none;-webkit-user-drag:none}\n.retro-mur-voile{position:absolute;inset:0;background:rgba(23,25,28,.5);pointer-events:none}\n.retro-mur-contenu{position:absolute;left:0;right:0;bottom:0;\n  padding:26px max(24px,calc((100% - 920px)/2 + 24px))\n  calc(56px + var(--zone-sure-bas));pointer-events:none}\n.retro-mur-contenu .retro-sur{color:var(--turq-pale)}\n.retro-mur-contenu h2{max-width:none}\n.retro-mur-contenu .retro-texte{color:#d7dee3}\n.retro-ligne small{display:block;color:var(--doux);font-size:12.5px;font-weight:600;margin-top:2px;\n  line-height:1.35;overflow-wrap:break-word}\n.retro-aide{position:absolute;z-index:6;left:18px;right:18px;\n  bottom:calc(12px + var(--zone-sure-bas));min-height:24px;\n  text-align:center;color:#aeb8c0;font-size:11px;font-weight:650;line-height:1.35;\n  text-wrap:balance;overflow-wrap:break-word;\n  pointer-events:none;text-shadow:0 1px 8px rgba(0,0,0,.8)}\n.retro-aide span{color:var(--turq-pale)}\n.retro-sur{color:var(--turq);font-size:12px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;margin:0 0 10px;overflow-wrap:break-word}\n.retro-diapo h2{font-size:clamp(38px,10vw,76px);line-height:.98;letter-spacing:-.05em;margin:0;max-width:11ch;overflow-wrap:break-word}\n.retro-diapo h2 em{font-style:normal;color:var(--accent)}\n.retro-grand{font-size:clamp(80px,24vw,190px);line-height:.9;font-weight:950;letter-spacing:-.07em;color:var(--turq);font-variant-numeric:tabular-nums;max-width:100%;overflow-wrap:anywhere}\n.retro-texte{font-size:clamp(18px,4.8vw,25px);line-height:1.42;color:var(--doux);max-width:34ch;margin:18px 0 0;overflow-wrap:break-word}\n.retro-texte b{color:var(--texte)}\n.retro-couvertures{display:grid;grid-template-columns:repeat(6,1fr);gap:7px;margin-top:24px;max-width:560px}\n.retro-couvertures button{border:0;padding:0;background:var(--carte);border-radius:9px;overflow:hidden;aspect-ratio:2/3;cursor:pointer}\n.retro-couvertures img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none}\n.retro-livre{display:grid;grid-template-columns:128px minmax(0,1fr);gap:22px;align-items:center;margin-top:24px}\n.retro-livre button{border:0;padding:0;background:var(--carte);border-radius:13px;overflow:hidden;aspect-ratio:2/3;cursor:pointer}\n.retro-livre img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none}\n.retro-livre>div{min-width:0}\n.retro-livre h3{font-size:clamp(27px,7vw,46px);line-height:1.02;letter-spacing:-.04em;margin:0;overflow-wrap:break-word}\n.retro-livre p{color:var(--doux);font-size:17px;margin:8px 0 0;overflow-wrap:break-word}\n.retro-liste{display:grid;gap:8px;margin-top:20px}\n.retro-ligne{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px;align-items:center;background:var(--carte);\n  border:1px solid rgba(174,184,192,.16);border-radius:16px;padding:11px 14px}\n/* Aucun texte coupé dans le récap : libellé et détail passent à la\n   ligne au lieu d'être tronqués par une ellipse (mesuré en 402x874,\n   débordements de 60 px et 9 px avant correction). La valeur reste\n   à droite et peut aussi passer à la ligne si elle est longue. */\n.retro-ligne b{font-size:17.5px;line-height:1.3;min-width:0;overflow-wrap:break-word}\n.retro-ligne span{color:var(--turq-pale);font-weight:900;font-variant-numeric:tabular-nums;\n  text-align:right;overflow-wrap:anywhere}\nfooter{color:var(--doux);font-size:12.5px;margin:30px 8px 0;text-align:center}\n.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}\n@media(min-width:700px){\n  .app{padding:26px 24px calc(var(--nav-bas) + 42px)}\n  .totaux{grid-template-columns:repeat(4,1fr)}\n  .agregats{grid-template-columns:1fr 1fr}\n  .constellation-carte{grid-column:1/-1;margin:0}\n  .constellation{height:clamp(620px,calc(100dvh - 170px),860px)}\n  .filtres-grille{grid-template-columns:repeat(3,1fr)}\n  .collections{grid-template-columns:1fr 1fr}\n}\n@media(min-width:760px){\n  :root{--nav-bas:0px}\n  .app{padding-left:118px;padding-bottom:52px}\n  .navigation{left:18px;right:auto;top:50%;bottom:auto;transform:translateY(-50%);\n    width:82px;grid-template-columns:1fr;border-radius:27px;padding:8px}\n  .navigation button{min-height:72px}\n  .feuille{left:auto;top:0;bottom:0;width:min(620px,92vw);max-height:none;height:100dvh;\n    border-radius:28px 0 0 28px;border-bottom:1px solid rgba(174,184,192,.2);\n    transform:translateX(104%);padding-top:18px}\n  #detail.visible .feuille{transform:none}\n  .poignee{display:none}\n  .entete-detail{top:-18px}\n}\n@media(min-width:1024px){\n  .app{padding-left:138px}\n  .livres{grid-template-columns:1fr 1fr}\n  .agregats{grid-template-columns:1fr 1fr}\n  .constellation-carte{grid-column:1/-1}\n}\n@media(max-width:430px){\n  .app{padding-left:11px;padding-right:11px}\n  .citation-entete{padding:12px 2px 18px}\n  .citation-ouverture{padding-left:14px}\n  .barre-outils{top:7px;border-radius:18px;padding:7px}\n  .liste-entete{align-items:stretch;flex-direction:column}\n  .liste-entete label{justify-content:space-between}\n  .liste-entete select{flex:1;max-width:none}\n  .segment-statut button{font-size:12px}\n  .filtres-grille{grid-template-columns:1fr 1fr}\n  .histogramme{gap:3px;height:164px}\n  .detail-tete{grid-template-columns:88px minmax(0,1fr);gap:14px}\n  .detail-couverture{width:88px;height:132px}\n  .fait{grid-template-columns:132px minmax(0,1fr);gap:12px}\n  .livre{grid-template-columns:64px minmax(0,1fr) 50px;gap:11px;\n    height:124px;padding:12px}\n  .livre-encours{grid-template-columns:64px minmax(0,1fr)}\n  .revisite-couverture{flex-basis:64px;width:64px;height:96px}\n  .collection-carte{height:312px;padding:15px}\n  .retro-livre{grid-template-columns:104px minmax(0,1fr);gap:17px}\n  .couverture{width:64px;height:96px}\n  .badge{width:50px}\n}\n@media(max-height:780px){\n  .retro-fermer{width:38px;height:38px;margin-top:7px}\n  .retro-sur{margin-bottom:7px}\n  .retro-diapo h2{font-size:clamp(31px,8.4vw,50px)}\n  .retro-grand{font-size:clamp(54px,16vw,104px)}\n  .retro-texte{font-size:clamp(15.5px,4.2vw,20px);line-height:1.36;margin-top:12px}\n  .retro-couvertures{margin-top:15px;max-width:440px;gap:6px}\n  .retro-livre{grid-template-columns:92px minmax(0,1fr);gap:16px;margin-top:15px}\n  .retro-livre h3{font-size:clamp(24px,6.4vw,40px)}\n  .retro-livre p{font-size:15.5px;margin-top:6px}\n  .retro-liste{margin-top:15px;gap:7px}\n  .retro-ligne{padding:9px 12px;border-radius:14px}\n  .retro-ligne b{font-size:16.5px}\n  .retro-ligne small{font-size:11.5px}\n  .retro-aide{margin-top:7px;min-height:21px;font-size:11.5px}\n}\n@media(max-height:650px){\n  .retro-diapo h2{font-size:clamp(28px,7.8vw,42px)}\n  .retro-grand{font-size:clamp(48px,14vw,88px)}\n  .retro-texte{font-size:15px;margin-top:9px}\n  .retro-liste{gap:6px;margin-top:12px}\n  .retro-ligne{padding:8px 11px}\n  .retro-ligne b{font-size:15.5px}\n  .retro-couvertures{max-width:390px;margin-top:12px}\n  .retro-livre{grid-template-columns:80px minmax(0,1fr);margin-top:12px}\n}\n@media(prefers-reduced-motion:reduce){\n  html{scroll-behavior:auto}\n  *,*::before,*::after{animation-duration:.01ms!important;animation-delay:0ms!important;\n    animation-iteration-count:1!important;transition-duration:.01ms!important;\n    transition-delay:0ms!important}\n}\n</style>\n</head>\n<body>\n<div class=\"app\">\n  <header class=\"citation-entete\">\n    <figure class=\"citation-ouverture\" id=\"citation-ouverture\">\n      <blockquote id=\"citation-texte\"></blockquote>\n      <figcaption>\n        <button class=\"citation-livre\" id=\"citation-livre\" type=\"button\"></button>\n        <button class=\"citation-autre\" id=\"citation-autre\" type=\"button\" aria-label=\"Afficher une autre citation\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4.5 12a7.5 7.5 0 1 0 2.2-5.3\"/><path d=\"M4 4.2v4.4h4.4\"/></svg>Autre</button>\n      </figcaption>\n    </figure>\n  </header>\n\n  <section class=\"barre-outils\" aria-label=\"Recherche et filtres\">\n    <div class=\"barre-permanente\">\n      <div class=\"actions-filtres\">\n        <button class=\"bouton-filtres\" id=\"bascule-filtres\" type=\"button\" aria-expanded=\"false\" aria-controls=\"panneau-filtres\" aria-label=\"Filtres\" title=\"Filtres\">\n          <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"M4 7h9M17 7h3M4 17h3M11 17h9\"/><circle cx=\"15\" cy=\"7\" r=\"2\"/><circle cx=\"9\" cy=\"17\" r=\"2\"/></svg>\n          <span class=\"compteur\" id=\"compteur-filtres\" hidden>0</span>\n        </button>\n        <span class=\"compte-visibles\" id=\"compte-visibles\" aria-live=\"polite\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 6c-1.8-1.5-4-2-8-2v14c4 0 6.2.5 8 2 1.8-1.5 4-2 8-2V4c-4 0-6.2.5-8 2Z\"/><path d=\"M12 6v14\"/></svg><b id=\"compte-nombre\">0</b></span>\n        <button class=\"bouton-reinitialiser\" id=\"reinitialiser\" type=\"button\" disabled\n          aria-label=\"Réinitialiser tous les filtres\" title=\"Réinitialiser les filtres\">\n          <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4.5 12a7.5 7.5 0 1 0 2.2-5.3\"/><path d=\"M4 4.2v4.4h4.4\"/></svg>\n        </button>\n      </div>\n    </div>\n    <div class=\"panneau-filtres\" id=\"panneau-filtres\">\n      <div>\n        <div class=\"panneau-contenu\">\n        <div class=\"champ-recherche\">\n          <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"m20 20-3.8-3.8\"/></svg>\n          <label class=\"sr-only\" for=\"f-recherche\">Recherche par titre ou auteur</label>\n          <input type=\"search\" id=\"f-recherche\" placeholder=\"Rechercher un titre, un auteur\" autocomplete=\"off\">\n        </div>\n        <div class=\"segment-statut\" id=\"segment-statut\" role=\"group\" aria-label=\"Statut des livres\"></div>\n        <select id=\"f-statut\" class=\"sr-only\" aria-hidden=\"true\" tabindex=\"-1\">\n          <option value=\"termine\">Terminés</option>\n          <option value=\"en_cours\">En cours</option>\n          <option value=\"a_venir\">À venir</option>\n          <option value=\"tous\">Tous</option>\n        </select>\n        <div class=\"filtres-grille\">\n          <label>Année de fin\n            <select id=\"f-annee\"><option value=\"\">Toutes</option></select>\n          </label>\n          <label>Catégorie\n            <select id=\"f-categorie\"><option value=\"\">Toutes</option></select>\n          </label>\n          <label>Source\n            <select id=\"f-source\"><option value=\"\">Toutes</option></select>\n          </label>\n          <label>Langue\n            <select id=\"f-langue\"><option value=\"\">Toutes</option></select>\n          </label>\n          <label>Note minimale\n            <select id=\"f-note\">\n              <option value=\"0\">Toutes</option>\n              <option value=\"7\">7 et plus</option>\n              <option value=\"8\">8 et plus</option>\n              <option value=\"9\">9 et plus</option>\n              <option value=\"10\">10 seulement</option>\n            </select>\n          </label>\n          <label>Durée de lecture\n            <select id=\"f-duree\">\n              <option value=\"\">Toutes</option>\n              <option value=\"0 à 3 j\">0 à 3 jours</option>\n              <option value=\"4 à 7 j\">4 à 7 jours</option>\n              <option value=\"8 à 14 j\">8 à 14 jours</option>\n              <option value=\"15 à 30 j\">15 à 30 jours</option>\n              <option value=\"31 à 60 j\">31 à 60 jours</option>\n              <option value=\"61 j et plus\">61 jours et plus</option>\n            </select>\n          </label>\n          <label>Tier\n            <select id=\"f-tier\">\n              <option value=\"\">Tous</option>\n              <option value=\"S\">S · Incontournable</option>\n              <option value=\"A\">A · Excellent</option>\n              <option value=\"B\">B · Très bon</option>\n              <option value=\"C\">C · Bien</option>\n              <option value=\"D\">D · Moyen</option>\n              <option value=\"F\">F · Meh</option>\n            </select>\n          </label>\n          <label>Recommandation\n            <select id=\"f-recommandation\">\n              <option value=\"\">Toutes</option>\n              <option value=\"grand-public\">Grand public</option>\n              <option value=\"fans\">Fans du genre</option>\n              <option value=\"non\">Non recommandé</option>\n            </select>\n          </label>\n          <label>À relire\n            <select id=\"f-relire\">\n              <option value=\"\">Tous</option>\n              <option value=\"oui\">À relire</option>\n              <option value=\"non\">Pas à relire</option>\n            </select>\n          </label>\n          <label>Décennie de première parution\n            <select id=\"f-decennie\"><option value=\"\">Toutes</option></select>\n          </label>\n        </div>\n        <div class=\"puces\" id=\"puces\" aria-live=\"polite\"></div>\n        </div>\n      </div>\n    </div>\n  </section>\n\n  <main>\n    <section class=\"vue\" id=\"vue-apercu\" aria-labelledby=\"titre-apercu\">\n      <div class=\"titre-vue\">\n        <div><h2 id=\"titre-apercu\">Aperçu</h2><p>Les chiffres et les motifs, selon les filtres actifs.</p></div>\n        <span class=\"compte\" id=\"agregats-compte\"></span>\n      </div>\n      <section class=\"retrospective-appel\" aria-label=\"Rétrospective de lecture\">\n        <div><h2 id=\"retro-titre\">Ton année en livres</h2><p id=\"retro-sous\"></p></div>\n        <button type=\"button\" id=\"lancer-retrospective\"><svg viewBox=\"0 0 24 24\" fill=\"currentColor\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M8 5.5v13l11-6.5Z\"/></svg>Lancer</button>\n      </section>\n      <section class=\"totaux\" id=\"totaux\" aria-label=\"Totaux\"></section>\n      <div class=\"titre-vue\"><div><h2>Motifs de lecture</h2><p>Toucher une barre pour filtrer, toucher encore pour retirer.</p></div></div>\n      <section class=\"agregats\" id=\"agregats\"></section>\n    </section>\n\n    <section class=\"vue active\" id=\"vue-encours\" aria-label=\"En cours\">\n      <div class=\"encours-section\">\n        <div class=\"titre-vue\"><div><h2>Lectures en cours</h2></div><span class=\"compte\" id=\"encours-compte\"></span></div>\n        <ul class=\"livres\" id=\"encours-liste\"></ul>\n      </div>\n      <div class=\"encours-section\" id=\"revisite-section\">\n        <div class=\"titre-vue\"><div><h2>Revisite</h2><p>Les 3 prochaines questions, à ton rythme.</p></div><span class=\"compte\" id=\"revisite-compte\"></span></div>\n        <div class=\"revisite-liste\" id=\"revisite-liste\"></div>\n      </div>\n      <div class=\"encours-section\">\n        <div class=\"titre-vue\"><div><h2>Ce qui s'en vient</h2><p id=\"pipeline-maj\"></p></div><span class=\"compte\" id=\"pipeline-compte\"></span></div>\n        <div id=\"pipeline-zone\"></div>\n      </div>\n      <div class=\"encours-section\">\n        <div class=\"titre-vue\"><div><h2>Ensuite dans tes notes</h2></div><span class=\"compte\" id=\"avenir-compte\"></span></div>\n        <ul class=\"livres\" id=\"avenir-liste\"></ul>\n      </div>\n    </section>\n\n    <section class=\"vue\" id=\"vue-livres\" aria-labelledby=\"titre-livres\">\n      <div class=\"titre-vue liste-entete\">\n        <div><h2 id=\"titre-livres\">Livres</h2><p><span class=\"compte\" id=\"livres-compte\"></span></p></div>\n        <label>Trier\n          <select id=\"tri\">\n            <option value=\"fin-desc\">Fin, récent d'abord</option>\n            <option value=\"fin-asc\">Fin, ancien d'abord</option>\n            <option value=\"note-desc\">Note, haute d'abord</option>\n            <option value=\"titre\">Titre</option>\n            <option value=\"duree-asc\">Durée, courte d'abord</option>\n            <option value=\"pages-desc\">Pages, gros d'abord</option>\n          </select>\n        </label>\n      </div>\n      <ul class=\"livres\" id=\"livres\"></ul>\n    </section>\n\n    <div class=\"segment-regards\" id=\"segment-regards\" data-regard=\"themes\" role=\"group\" aria-label=\"Regards\">\n      <span class=\"segment-regards-pastille\" aria-hidden=\"true\"></span>\n      <button type=\"button\" data-regard=\"themes\" class=\"actif\" aria-pressed=\"true\">Constellations</button>\n      <button type=\"button\" data-regard=\"epoques\" aria-pressed=\"false\">Époques</button>\n      <button type=\"button\" data-regard=\"tiers\" aria-pressed=\"false\">Tiers</button>\n    </div>\n\n    <section class=\"vue\" id=\"vue-themes\" aria-labelledby=\"titre-themes\">\n      <div class=\"titre-vue\">\n        <div><h2 id=\"titre-themes\">Constellations</h2><p>Thèmes et livres en orbite, toucher un rond pour ses paragraphes.</p></div>\n      </div>\n      <section class=\"agregats\" id=\"agregats-themes\"></section>\n    </section>\n\n    <section class=\"vue\" id=\"vue-collections\" aria-labelledby=\"titre-collections\">\n      <div class=\"titre-vue\">\n        <div><h2 id=\"titre-collections\">Collections</h2><p>Les séries comme des voyages, tome par tome. Le statut est ignoré ici pour montrer la progression complète, les autres filtres sont respectés.</p></div>\n        <span class=\"compte\" id=\"collections-compte\"></span>\n      </div>\n      <section class=\"collections\" id=\"collections\"></section>\n    </section>\n\n    <section class=\"vue\" id=\"vue-epoques\" aria-labelledby=\"titre-epoques\">\n      <div class=\"chrono-cadre\" id=\"chrono-cadre\">\n        <div class=\"chrono-scene\" id=\"chrono-scene\" tabindex=\"0\"\n             aria-label=\"Strates d'auteurs par époque de première parution\">\n          <header class=\"chrono-entete\">\n            <h2 id=\"titre-epoques\">Époques</h2>\n            <div class=\"chrono-annee-geante\" id=\"chrono-annee-geante\"\n                 role=\"status\" aria-label=\"Année au centre : vers 750 av. J.-C.\">\n              <span class=\"chrono-odometre\" aria-hidden=\"true\">\n                <span class=\"chrono-chiffre\"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>\n                <span class=\"chrono-chiffre\"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>\n                <span class=\"chrono-chiffre\"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>\n                <span class=\"chrono-chiffre\"><span><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>\n              </span>\n              <span class=\"chrono-annee-suffixe\" id=\"chrono-annee-suffixe\">av. J.-C.</span>\n            </div>\n          </header>\n          <div id=\"frise-epoques\"></div>\n        </div>\n        <div class=\"chrono-ligne-fixe\" aria-hidden=\"true\"></div>\n      </div>\n    </section>\n    <section class=\"vue\" id=\"vue-tiers\" aria-label=\"Tiers\">\n      <div class=\"tiers-actions\">\n        <button type=\"button\" id=\"exporter-tiers-png\">Image</button>\n        <button type=\"button\" id=\"exporter-tiers-md\">Texte</button>\n        <span id=\"tiers-statut\" class=\"sr-only\" aria-live=\"polite\"></span>\n        <span class=\"tiers-rail\" role=\"group\" aria-label=\"Aller au tier\">\n          <button type=\"button\" data-tier-aller=\"S\">S</button><button type=\"button\" data-tier-aller=\"A\">A</button><button type=\"button\" data-tier-aller=\"B\">B</button><button type=\"button\" data-tier-aller=\"C\">C</button><button type=\"button\" data-tier-aller=\"D\">D</button><button type=\"button\" data-tier-aller=\"F\">F</button>\n        </span>\n      </div>\n      <div id=\"tiers-rangees\"></div>\n    </section>\n  </main>\n\n  <footer id=\"pied\"></footer>\n</div>\n\n<nav class=\"navigation\" aria-label=\"Navigation principale\">\n  <button type=\"button\" data-vue=\"apercu\">\n    <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"M4 19V9M10 19V5M16 19v-8M22 19H2\"/></svg>\n    <span>Aperçu</span>\n  </button>\n  <button type=\"button\" data-vue=\"livres\">\n    <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"M5 4.5A2.5 2.5 0 0 1 7.5 2H20v17.5H7.5A2.5 2.5 0 0 0 5 22Z\"/><path d=\"M5 19.5V4.5M20 19.5H7.5\"/></svg>\n    <span>Livres</span>\n  </button>\n  <button type=\"button\" data-vue=\"collections\">\n    <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"M5 20V7M12 20V4M19 20v-9\"/><path d=\"M3 20h18\"/></svg>\n    <span>Collections</span>\n  </button>\n  <button type=\"button\" data-vue=\"regards\">\n    <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><circle cx=\"6\" cy=\"7\" r=\"2.5\"/><circle cx=\"18\" cy=\"6\" r=\"2.5\"/><circle cx=\"12\" cy=\"17\" r=\"2.5\"/><path d=\"m8.2 8.2 2.2 6M15.8 8l-2.3 6M8.5 7h7\"/></svg>\n    <span>Regards</span>\n  </button>\n  <button type=\"button\" data-vue=\"encours\" class=\"actif\" aria-current=\"page\">\n    <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M12 21c-1.8-1.6-4-2.4-6.5-2.4H4V5.2h1.5C8 5.2 10.2 6 12 7.6c1.8-1.6 4-2.4 6.5-2.4H20v13.4h-1.5c-2.5 0-4.7.8-6.5 2.4Z\"/><path d=\"M12 7.6V21\"/></svg>\n    <span>En cours</span>\n  </button>\n</nav>\n\n<div id=\"detail\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Détail du livre\" aria-hidden=\"true\">\n  <div class=\"voile\" id=\"voile-detail\"></div>\n  <div class=\"feuille\" id=\"feuille\"></div>\n</div>\n\n<div id=\"retrospective\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Rétrospective de lecture\" aria-hidden=\"true\">\n  <div class=\"retro-scene\" id=\"retro-scene\" tabindex=\"-1\">\n    <div class=\"retro-segments\" id=\"retro-segments\" aria-hidden=\"true\"></div>\n    <button class=\"retro-fermer\" id=\"retro-fermer\" type=\"button\" aria-label=\"Fermer la rétrospective\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M6 6l12 12M18 6 6 18\"/></svg></button>\n    <div class=\"retro-fenetre\" id=\"retro-fenetre\"><div class=\"retro-piste\" id=\"retro-piste\"></div></div>\n    <div class=\"retro-aide\" id=\"retro-aide\"><span>Glisser</span> ou toucher les côtés · maintenir pour mettre en pause</div>\n  </div>\n</div>\n\n<script>\n\"use strict\";\nconst LIVRES = __DONNEES__;\nconst CITATIONS = __CITATIONS__;\nconst PIPELINE = __PIPELINE__;\n\nconst MOIS = [\"janv.\",\"févr.\",\"mars\",\"avr.\",\"mai\",\"juin\",\"juill.\",\"août\",\"sept.\",\"oct.\",\"nov.\",\"déc.\"];\nconst etat = {recherche:\"\", statut:\"termine\", annee:\"\", categorie:\"\", source:\"\",\n              langue:\"\", noteMin:0, noteExacte:0, duree:\"\", decennie:\"\", auteur:\"\", tier:\"\", recommandation:\"\", relire:\"\", tri:\"fin-desc\",\n              auteursTous:false, liesA:\"\", serie:\"\", recommandePar:\"\"};\nconst DEFAUT = JSON.stringify(etat);\nconst PAR_FICHIER = new Map(LIVRES.map(l => [l.fichier, l]));\nlet constellationMode = \"themes\";\nlet constellationTheme = null;\nlet constellationLivre = null;\n/* Temps orbital conserve entre rendus : selectionner un noeud met\n   le ciel en pause sans le faire sauter, deselectionner le relance\n   exactement ou il etait. */\nconst constellationOrbites = {\n  themes:{temps:0, dernier:0}, livres:{temps:0, dernier:0}};\nconst PAR_BASE = new Map(LIVRES.map(l => [l.fichier.replace(/\\.md$/, \"\"), l]));\nconst THEMES_CONNUS = new Set(LIVRES.flatMap(l => [...l.themes, ...l.themesProposes]));\nconst THEMES_PROPOSES_SEULEMENT = new Set(\n  [...THEMES_CONNUS].filter(t => !LIVRES.some(l => l.themes.includes(t))));\nfunction themesDe(l){ return [...l.themes, ...l.themesProposes]; }\nfunction sectionTexte(texte, nom){\n  const lignes = String(texte || \"\").split(\"\\n\");\n  let dans = false; const sortie = [];\n  for(const ligne of lignes){\n    const titre = ligne.match(/^##\\s+(.+?)\\s*$/);\n    if(titre){ dans = titre[1] === nom; continue; }\n    if(dans) sortie.push(ligne);\n  }\n  return sortie.join(\"\\n\").trim();\n}\nfunction introspectionDe(l){\n  const section = sectionTexte(l && l.texte, \"Question d’introspection\");\n  if(!section) return null;\n  const mq = section.match(/\\*\\*Question(?:\\s*\\([^)]*\\))?\\s*:\\*\\*\\s*([\\s\\S]*?)(?=\\n\\s*\\*\\*Réponse\\s*:\\*\\*|$)/);\n  const mr = section.match(/\\*\\*Réponse\\s*:\\*\\*\\s*([\\s\\S]*)$/);\n  const question = mq ? mq[1].trim() : \"\";\n  const reponse = mr ? mr[1].trim() : \"\";\n  if(!question) return null;\n  return {question, reponse, enAttente:!reponse, section};\n}\nfunction ordreRevisite(l){\n  return l.revisiteOrdre == null ? Number.MAX_SAFE_INTEGER : l.revisiteOrdre;\n}\nfunction livresRevisite(){\n  return LIVRES.filter(l => l.statut === \"termine\").map(l => {\n    const intro = introspectionDe(l);\n    return {l, intro, groupe:intro ? (intro.enAttente ? 0 : 1) : 2};\n  }).sort((a,b) => a.groupe - b.groupe ||\n    ordreRevisite(a.l) - ordreRevisite(b.l) ||\n    String(b.l.fin || \"\").localeCompare(String(a.l.fin || \"\")) ||\n    a.l.titre.localeCompare(b.l.titre, \"fr\"));\n}\nfunction rendreRevisite(){\n  const zone = document.getElementById(\"revisite-liste\");\n  if(!zone) return;\n  const toutes = livresRevisite();\n  const entrees = toutes.filter(e => e.groupe === 0).slice(0, 3);\n  const attente = toutes.filter(e => e.groupe === 0).length;\n  const compte = document.getElementById(\"revisite-compte\");\n  if(compte) compte.textContent = attente + (attente > 1 ? \" en attente\" : \" en attente\");\n  if(!entrees.length){\n    zone.innerHTML = `<p class=\"vide\">Aucune question en attente.</p>`;\n    return;\n  }\n  zone.innerHTML = entrees.map(({l, intro, groupe}) => {\n    const etat = groupe === 0 ? [\"Question en attente\", \"\"]\n      : groupe === 1 ? [\"Répondu\", \" repondu\"] : [\"Question à venir\", \" attente\"];\n    const couverture = l.couverture\n      ? `<span class=\"revisite-couverture\"><img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"\"></span>`\n      : `<span class=\"revisite-couverture\"></span>`;\n    return `<button type=\"button\" class=\"revisite-carte\" data-ouvrir=\"${echapper(l.fichier)}\">` +\n      couverture + `<span class=\"revisite-texte\">` +\n      `<span class=\"revisite-entete\"><span class=\"revisite-titre\">${echapper(l.titre)}</span>` +\n      `<span class=\"revisite-rang\">#${l.revisiteOrdre == null ? \"·\" : l.revisiteOrdre}</span></span>` +\n      `<span class=\"revisite-meta\">${echapper(l.auteurs.join(\", \"))}</span>` +\n      `<span class=\"revisite-etat${etat[1]}\">${etat[0]}</span>` +\n      (intro ? `<span class=\"revisite-question\">${echapper(intro.question)}</span>` : \"\") +\n      `</span></button>`;\n  }).join(\"\");\n}\nfunction nettoyerPhrase(brut){\n  return String(brut || \"\")\n    .replace(/\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]/g, (m, cible, alias) => alias || cible)\n    .replace(/^>\\s?/gm, \"\")\n    .replace(/\\*\\*([^*]+)\\*\\*/g, \"$1\")\n    .replace(/\\*([^*]+)\\*/g, \"$1\")\n    .replace(/\\s+/g, \" \").trim();\n}\nfunction contientWikilien(texte, cible){\n  const echappe = String(cible).replace(/[.*+?^${}()|[\\]\\\\]/g, \"\\\\$&\");\n  return new RegExp(\"\\\\[\\\\[\" + echappe + \"(?:\\\\|[^\\\\]]+)?\\\\]\\\\]\").test(texte);\n}\nfunction nettoyerParagraphe(brut){\n  return String(brut || \"\")\n    .replace(/\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]/g,\n      (m, cible, alias) => alias || cible)\n    .replace(/^\\s*[-*]\\s+/gm, \"\")\n    .replace(/\\*\\*([^*]+)\\*\\*/g, \"$1\")\n    .replace(/\\*([^*]+)\\*/g, \"$1\")\n    .replace(/[ \\t]+/g, \" \")\n    .replace(/\\n{3,}/g, \"\\n\\n\").trim();\n}\nfunction sectionsNote(texte){\n  const sections = [];\n  let nom = \"Note\";\n  let lignes = [];\n  const pousser = () => {\n    const corps = lignes.join(\"\\n\").trim();\n    if(corps) sections.push({nom, corps});\n  };\n  for(const ligne of String(texte || \"\").split(\"\\n\")){\n    const titre = ligne.match(/^#{1,4}\\s+(.+?)\\s*$/);\n    if(titre){ pousser(); nom = titre[1]; lignes = []; }\n    else lignes.push(ligne);\n  }\n  pousser();\n  return sections;\n}\nconst ORDRE_SECTIONS_LIEES = [\"Contexte\", \"Impressions\", \"Good quotes\",\n  \"Final note\", \"Thèmes\", \"Question d’introspection\", \"Note\"];\n/* Paragraphes lies, v0.5.7 : le paragraphe complet qui porte le\n   wikilien, jamais une phrase decoupee ni reformulee. Dans Good\n   quotes, un commentaire lie amene la citation qui le suit, et une\n   citation liee amene le commentaire qui la precede. Aucune liste\n   codee en dur : tout vient des wikiliens presents dans les notes. */\nfunction paragraphesLies(liste, estLie){\n  const sorties = [];\n  const vus = new Set();\n  for(const l of liste){\n    if(!l.texte) continue;\n    for(const section of sectionsNote(l.texte)){\n      const paragraphes = section.corps.split(/\\n\\s*\\n/)\n        .map(x => x.trim()).filter(Boolean);\n      const estCitation = paragraphe => {\n        const lignes = paragraphe.split(\"\\n\").filter(x => x.trim());\n        return lignes.length > 0 &&\n          lignes.every(x => /^\\s*>/.test(x));\n      };\n      const ajouter = (index, commentaire, citation) => {\n        const cle = l.fichier + \"|\" + section.nom + \"|\" + index +\n          \"|\" + commentaire + \"|\" + citation;\n        if(vus.has(cle)) return;\n        vus.add(cle);\n        sorties.push({l, section:section.nom, index,\n          commentaire:nettoyerParagraphe(commentaire),\n          citation:nettoyerParagraphe(\n            String(citation || \"\").replace(/^\\s*>\\s?/gm, \"\"))});\n      };\n      paragraphes.forEach((paragraphe, index) => {\n        if(!estLie(paragraphe, l)) return;\n        if(section.nom === \"Good quotes\"){\n          if(estCitation(paragraphe)){\n            const avant = paragraphes[index - 1];\n            ajouter(index,\n              avant && !estCitation(avant) ? avant : \"\", paragraphe);\n          } else {\n            const apres = paragraphes[index + 1];\n            ajouter(index, paragraphe,\n              apres && estCitation(apres) ? apres : \"\");\n          }\n        } else {\n          ajouter(index, paragraphe, \"\");\n        }\n      });\n    }\n  }\n  const rangSection = nom => {\n    const i = ORDRE_SECTIONS_LIEES.indexOf(nom);\n    return i < 0 ? ORDRE_SECTIONS_LIEES.length : i;\n  };\n  return sorties.filter(c => c.commentaire || c.citation).sort((a,b) =>\n    String(a.l.fin || \"9999\").localeCompare(String(b.l.fin || \"9999\")) ||\n    a.l.titre.localeCompare(b.l.titre, \"fr\") ||\n    rangSection(a.section) - rangSection(b.section) ||\n    a.index - b.index);\n}\nfunction rendreParagraphes(candidates, titre){\n  const affichees = candidates.slice(0, 20);\n  if(!affichees.length) return \"\";\n  return `<div class=\"carte phrases-themes\"><h3>${echapper(titre)}</h3>` +\n    affichees.map(c =>\n      `<button type=\"button\" class=\"phrase-theme\" data-ouvrir=\"${echapper(c.l.fichier)}\">` +\n      (c.commentaire\n        ? `<span class=\"${c.citation ? \"paragraphe-commentaire\" : \"paragraphe-lie\"}\">${echapper(c.commentaire)}</span>`\n        : \"\") +\n      (c.citation\n        ? `<span class=\"paragraphe-citation\">${echapper(c.citation)}</span>` : \"\") +\n      `<span class=\"phrase-source\">${echapper(c.l.titre)}` +\n      (c.l.fin ? \" · \" + dateFr(c.l.fin) : \"\") +\n      ` <span class=\"phrase-type\">· ${echapper(c.section)}</span></span></button>`).join(\"\") +\n    (candidates.length > affichees.length\n      ? `<p class=\"vide\">${candidates.length - affichees.length} autre(s) paragraphe(s) lié(s) dans la sélection.</p>` : \"\") +\n    `</div>`;\n}\nfunction phrasesThemes(liste){\n  if(!liste.some(l => l.texte) || !constellationTheme) return \"\";\n  const candidates = paragraphesLies(liste, paragraphe =>\n    contientWikilien(paragraphe, constellationTheme));\n  return rendreParagraphes(candidates,\n    \"Tes paragraphes · \" + constellationTheme);\n}\nfunction paragraphesLivre(liste){\n  const choisi = constellationLivre\n    ? PAR_FICHIER.get(constellationLivre) : null;\n  if(!choisi) return \"\";\n  const base = choisi.fichier.replace(/\\.md$/, \"\");\n  const bases = new Set(liste.map(l => l.fichier.replace(/\\.md$/, \"\")));\n  const candidates = paragraphesLies(liste, (paragraphe, l) => {\n    if(l.fichier !== choisi.fichier)\n      return contientWikilien(paragraphe, base);\n    const liens = [...paragraphe.matchAll(/\\[\\[([^\\]|]+)(?:\\|[^\\]]+)?\\]\\]/g)]\n      .map(m => m[1].trim());\n    return liens.some(cible => cible !== base && bases.has(cible));\n  });\n  return rendreParagraphes(candidates,\n    \"Tes paragraphes · \" + choisi.titre);\n}\nconst TIERS = [[\"S\",\"Incontournable\"],[\"A\",\"Excellent\"],[\"B\",\"Très bon\"],\n               [\"C\",\"Bien\"],[\"D\",\"Moyen\"],[\"F\",\"Meh\"]];\nconst LIBELLE_TIER = Object.fromEntries(TIERS);\nconst LIBELLE_RECO = {\"grand-public\":\"Grand public\", fans:\"Fans du genre\"};\nfunction recoDe(l){\n  return l.recommandation === \"oui\" ? \"grand-public\" : l.recommandation;\n}\nlet regardActif = \"themes\";\n\nfunction echapper(s){\n  return String(s == null ? \"\" : s).replace(/[&<>\"']/g, c =>\n    ({\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#39;\"}[c]));\n}\nfunction nombre(n){\n  return String(Math.round(n)).replace(/\\B(?=(\\d{3})+(?!\\d))/g, \" \");\n}\nfunction decimal(n){\n  return n.toFixed(1).replace(\".\", \",\");\n}\nfunction dateFr(iso){\n  if(!iso) return \"\";\n  const [a,m,j] = iso.split(\"-\").map(Number);\n  return j + \" \" + MOIS[m-1] + \" \" + a;\n}\nfunction duree(l){\n  if(!l.debut || !l.fin) return null;\n  return Math.round((Date.parse(l.fin) - Date.parse(l.debut)) / 86400000);\n}\nconst TRANCHES_DUREE = [[0,3,\"0 à 3 j\"],[4,7,\"4 à 7 j\"],[8,14,\"8 à 14 j\"],\n                        [15,30,\"15 à 30 j\"],[31,60,\"31 à 60 j\"],\n                        [61,Infinity,\"61 j et plus\"]];\nfunction trancheDuree(l){\n  const d = duree(l);\n  if(d == null) return null;\n  const t = TRANCHES_DUREE.find(([min,max]) => d >= min && d <= max);\n  return t ? t[2] : null;\n}\nfunction anneePremiere(l){\n  const m = String(l.premiereParution || \"\").match(/^(-?\\d+)/);\n  return m ? Number(m[1]) : null;\n}\nfunction decennieDe(l){\n  const a = anneePremiere(l);\n  if(a == null) return null;\n  return a < 1900 ? \"Avant 1900\" : \"Années \" + Math.floor(a / 10) * 10;\n}\nfunction cleDecennie(nom){\n  return nom === \"Avant 1900\" ? 0 : Number(nom.slice(7));\n}\nfunction formatPremiere(v){\n  if(!v) return null;\n  const m = String(v).match(/^(-?\\d+)(?:-(\\d{2}))?(?:-(\\d{2}))?$/);\n  if(!m) return v;\n  const annee = Number(m[1]);\n  if(annee < 0) return \"vers \" + (-annee) + \" av. J.-C.\";\n  if(m[2] && m[3]) return dateFr(v);\n  if(m[2]) return MOIS[Number(m[2]) - 1] + \" \" + annee;\n  return annee < 1000 ? \"vers \" + annee : String(annee);\n}\nfunction mediane(vals){\n  if(!vals.length) return null;\n  const t = [...vals].sort((a,b) => a-b);\n  const m = Math.floor(t.length/2);\n  return t.length % 2 ? t[m] : (t[m-1]+t[m])/2;\n}\nfunction moyenne(vals){\n  return vals.length ? vals.reduce((a,b) => a+b, 0) / vals.length : null;\n}\nfunction normaliser(s){\n  return (s || \"\").toLowerCase().normalize(\"NFD\").replace(/[̀-ͯ]/g, \"\");\n}\n\nlet vueActive = \"encours\";\nlet pileDetail = [];\nlet detailCourant = \"\";\nlet declencheurDetail = null;\nlet animationTotaux = 0;\nlet valeursTotauxPrecedentes = [];\nlet citationCourante = -1;\nconst trisCartes = {};\nconst MOUVEMENT_REDUIT = window.matchMedia(\"(prefers-reduced-motion: reduce)\");\nconst lignesVues = new Set();\nconst valeursLignes = new Map();\nlet observateurLignes = null;\nlet constellationRaf = 0;\nlet constellationSupprimerClicJusqua = 0;\n\n\nfunction afficherCitation(){\n  const figure = document.getElementById(\"citation-ouverture\");\n  if(!CITATIONS.length){ figure.hidden = true; return; }\n  let index = Math.floor(Math.random() * CITATIONS.length);\n  if(CITATIONS.length > 1){\n    while(index === citationCourante)\n      index = Math.floor(Math.random() * CITATIONS.length);\n  }\n  citationCourante = index;\n  const citation = CITATIONS[index];\n  const livre = PAR_FICHIER.get(citation.fichier);\n  document.getElementById(\"citation-texte\").textContent = citation.texte;\n  const bouton = document.getElementById(\"citation-livre\");\n  bouton.textContent = livre\n    ? livre.titre + \" · \" + livre.auteurs.join(\", \") : \"\";\n  bouton.dataset.fichierCitation = citation.fichier;\n  figure.classList.remove(\"changement\");\n  void figure.offsetWidth;\n  figure.classList.add(\"changement\");\n}\n\nfunction majCompteurVisibles(){\n  const liste = filtres();\n  const n = vueActive === \"epoques\"\n    ? liste.filter(l => anneePremiere(l) != null).length\n    : vueActive === \"tiers\"\n      ? liste.filter(l => l.tier).length\n        : liste.length;\n  document.getElementById(\"compte-nombre\").textContent = n;\n  document.getElementById(\"compte-visibles\").setAttribute(\"aria-label\", n + \" livres visibles\");\n  document.getElementById(\"compte-visibles\").setAttribute(\"aria-label\",\n    n + (n > 1 ? \" livres visibles\" : \" livre visible\"));\n}\nfunction changerVue(nom, defiler = true){\n  if(nom === \"regards\") nom = regardActif;\n  if([\"themes\",\"epoques\",\"tiers\"].includes(nom)) regardActif = nom;\n  vueActive = nom;\n  const regards = [\"themes\",\"epoques\",\"tiers\"].includes(nom);\n  document.body.classList.toggle(\"vue-regards\", regards);\n  document.body.classList.toggle(\"vue-epoques\", nom === \"epoques\");\n  document.body.classList.toggle(\"vue-encours\", nom === \"encours\");\n  document.querySelectorAll(\".vue\").forEach(v =>\n    v.classList.toggle(\"active\", v.id === \"vue-\" + nom));\n  document.querySelectorAll(\"[data-vue]\").forEach(b => {\n    const actif = b.dataset.vue === nom ||\n      (b.dataset.vue === \"regards\" && regards);\n    b.classList.toggle(\"actif\", actif);\n    if(actif) b.setAttribute(\"aria-current\", \"page\");\n    else b.removeAttribute(\"aria-current\");\n  });\n  const segment = document.getElementById(\"segment-regards\");\n  if(segment){\n    segment.dataset.regard = regardActif;\n    segment.querySelectorAll(\"[data-regard]\").forEach(b => {\n      const actif = b.dataset.regard === regardActif;\n      b.classList.toggle(\"actif\", actif);\n      b.setAttribute(\"aria-pressed\", actif ? \"true\" : \"false\");\n    });\n    /* Le segmenté ne bouge jamais de parent : le déplacer dans\n       l'en-tête chrono le mettait dans le placeholder caché du\n       pont plugin, donc coincé sans retour vers Thèmes et\n       Tiers, capture du 23 déc. 2026. En-tête fixe identique\n       dans les modes Regards depuis la v0.4.2. */\n  }\n  if(defiler){\n    if(regards){\n      /* En-tête fixe, contenu déjà décalé sous lui : arriver en\n         haut, aucun saut ni trou, citation absente en Regards. */\n      window.scrollTo({top:0, behavior:\"auto\"});\n    } else {\n      const cible = document.querySelector(\".barre-outils\");\n      const y = cible ? Math.max(0, cible.offsetTop - 8) : 0;\n      window.scrollTo({top:y, behavior:MOUVEMENT_REDUIT.matches ? \"auto\" : \"smooth\"});\n    }\n  }\n  majCompteurVisibles();\n  if(nom === \"epoques\") requestAnimationFrame(majRoueEpoques);\n}\n\nfunction synchroniserStatut(){\n  document.querySelectorAll(\"[data-statut]\").forEach(b => {\n    const actif = b.dataset.statut === etat.statut;\n    b.classList.toggle(\"actif\", actif);\n    b.setAttribute(\"aria-pressed\", actif ? \"true\" : \"false\");\n  });\n  const sel = document.getElementById(\"f-statut\");\n  if(sel) sel.value = etat.statut;\n}\n\nfunction compterFiltres(){\n  let n = 0;\n  if(etat.recherche.trim()) n++;\n  if(etat.statut !== \"termine\") n++;\n  for(const cle of [\"annee\",\"categorie\",\"source\",\"langue\",\"duree\",\"decennie\",\n                    \"auteur\",\"tier\",\"recommandation\",\"relire\",\"liesA\",\"serie\",\"recommandePar\"])\n    if(etat[cle]) n++;\n  if(etat.noteMin) n++;\n  if(etat.noteExacte) n++;\n  return n;\n}\n\nfunction animerTotaux(){\n  const elements = [...document.querySelectorAll(\"#totaux .valeur\")];\n  const cibles = elements.map(el => el.dataset.valeur || el.textContent);\n  cancelAnimationFrame(animationTotaux);\n  const analyser = texte => {\n    const m = String(texte).match(/^([0-9][0-9\\s]*(?:,[0-9]+)?)(.*)$/);\n    if(!m) return null;\n    return {valeur:Number(m[1].replace(/\\s/g, \"\").replace(\",\", \".\")),\n            decimales:m[1].includes(\",\") ? 1 : 0, suffixe:m[2]};\n  };\n  const formater = (valeur, modele) => {\n    if(modele.decimales) return decimal(valeur) + modele.suffixe;\n    return nombre(valeur) + modele.suffixe;\n  };\n  const modeles = cibles.map(analyser);\n  if(MOUVEMENT_REDUIT.matches){\n    elements.forEach((el,i) => { el.textContent = cibles[i]; });\n    valeursTotauxPrecedentes = modeles.map(m => m ? m.valeur : null);\n    return;\n  }\n  const departs = modeles.map((m,i) =>\n    m && valeursTotauxPrecedentes[i] != null ? valeursTotauxPrecedentes[i] : 0);\n  const debut = performance.now();\n  const dureeAnimation = 520;\n  const pas = maintenant => {\n    const t = Math.min(1, (maintenant - debut) / dureeAnimation);\n    const adouci = 1 - Math.pow(1 - t, 3);\n    elements.forEach((el,i) => {\n      if(!modeles[i]){ el.textContent = cibles[i]; return; }\n      const valeur = departs[i] + (modeles[i].valeur - departs[i]) * adouci;\n      el.textContent = t === 1 ? cibles[i] : formater(valeur, modeles[i]);\n    });\n    if(t < 1) animationTotaux = requestAnimationFrame(pas);\n    else valeursTotauxPrecedentes = modeles.map(m => m ? m.valeur : null);\n  };\n  animationTotaux = requestAnimationFrame(pas);\n}\n\nfunction filtres(ignorerStatut = false){\n  const q = normaliser(etat.recherche.trim());\n  return LIVRES.filter(l => {\n    if(!ignorerStatut && etat.statut !== \"tous\" && l.statut !== etat.statut) return false;\n    if(etat.annee && !(l.fin && l.fin.startsWith(etat.annee))) return false;\n    if(etat.categorie && !l.categories.includes(etat.categorie)) return false;\n    if(etat.source && l.source !== etat.source) return false;\n    if(etat.langue && l.langue !== etat.langue) return false;\n    if(etat.noteMin && !(l.note != null && l.note >= etat.noteMin)) return false;\n    if(etat.noteExacte && l.note !== etat.noteExacte) return false;\n    if(etat.duree && trancheDuree(l) !== etat.duree) return false;\n    if(etat.decennie && decennieDe(l) !== etat.decennie) return false;\n    if(etat.auteur && !l.auteurs.includes(etat.auteur)) return false;\n    if(etat.tier && l.tier !== etat.tier) return false;\n    if(etat.recommandation === \"non\" && recoDe(l)) return false;\n    if(etat.recommandation && etat.recommandation !== \"non\" &&\n       recoDe(l) !== etat.recommandation) return false;\n    if(etat.relire === \"oui\" && l.relire !== \"oui\") return false;\n    if(etat.relire === \"non\" && l.relire === \"oui\") return false;\n    if(etat.serie && !(l.collection && l.collection.nom === etat.serie)) return false;\n    if(etat.recommandePar && l.recommandePar !== etat.recommandePar) return false;\n    if(etat.liesA){\n      const ancre = PAR_FICHIER.get(etat.liesA);\n      const proches = new Set([etat.liesA, ...(ancre ? ancre.liens : []),\n                               ...(ancre ? ancre.liensEntrants : [])]);\n      if(!proches.has(l.fichier)) return false;\n    }\n    if(q && !normaliser(l.titre + \" \" + (l.sousTitre||\"\") + \" \" +\n        (l.titreOriginal||\"\") + \" \" + l.auteurs.join(\" \")).includes(q)) return false;\n    return true;\n  });\n}\n\nfunction rendreTotaux(liste){\n  const termines = liste.filter(l => l.statut === \"termine\");\n  const pages = liste.filter(l => l.pages != null);\n  const sousPages = pages.length < liste.length\n    ? \"connues pour \" + pages.length + \" livres sur \" + liste.length : \"\";\n  const notes = liste.filter(l => l.note != null).map(l => l.note);\n  const durees = liste.map(duree).filter(d => d != null);\n  const ppj = liste.filter(l => l.pages != null && duree(l) > 0)\n                   .map(l => l.pages / duree(l));\n  const libelleLivres = etat.statut === \"termine\" ? \"livres terminés\"\n    : etat.statut === \"en_cours\" ? \"livres en cours\"\n    : etat.statut === \"a_venir\" ? \"livres à venir\" : \"livres\";\n  const cartes = [\n    [nombre(liste.length), libelleLivres,\n     termines.length !== liste.length ? \"dont \" + nombre(termines.length) + \" terminés\" : \"\"],\n    [nombre(pages.reduce((a,l) => a + l.pages, 0)),\n     etat.statut === \"a_venir\" ? \"pages à lire\"\n       : etat.statut === \"en_cours\" ? \"pages en cours\"\n       : etat.statut === \"tous\" ? \"pages\" : \"pages lues\", sousPages],\n    [notes.length ? decimal(moyenne(notes)) + \" / 10\" : \"n/d\", \"note moyenne\",\n     notes.length ? \"sur \" + notes.length + \" livres notés\" : \"\"],\n    [durees.length ? nombre(mediane(durees)) + \" j\" : \"n/d\", \"durée médiane par livre\",\n     ppj.length ? \"environ \" + nombre(mediane(ppj)) + \" pages par jour\" : \"\"],\n  ];\n  document.getElementById(\"totaux\").innerHTML = cartes.map(c =>\n    `<div class=\"total\"><div class=\"valeur\" data-valeur=\"${echapper(c[0])}\">${echapper(c[0])}</div>` +\n    `<div class=\"libelle\">${c[1]}</div>` +\n    (c[2] ? `<div class=\"sous\">${c[2]}</div>` : \"\") + `</div>`).join(\"\");\n  animerTotaux();\n}\n\nfunction rendrePuces(){\n  const puces = [];\n  if(etat.recherche.trim())\n    puces.push([\"recherche\", \"\", \"Recherche : \" + etat.recherche.trim(), \"\"]);\n  if(etat.statut !== \"termine\")\n    puces.push([\"statut\", \"\", \"Statut : \" +\n      ({en_cours:\"En cours\", a_venir:\"À venir\", tous:\"Tous\"})[etat.statut], \"\"]);\n  if(etat.annee) puces.push([\"annee\", \"\", \"Année : \" + etat.annee, \"\"]);\n  if(etat.categorie) puces.push([\"categorie\", \"\", \"Catégorie : \" + etat.categorie, \"\"]);\n  if(etat.source) puces.push([\"source\", \"\", \"Source : \" + etat.source, \"\"]);\n  if(etat.langue) puces.push([\"langue\", \"\", \"Langue : \" + etat.langue, \"\"]);\n  if(etat.noteMin) puces.push([\"noteMin\", \"\", \"Note minimale : \" + etat.noteMin, \"\"]);\n  if(etat.duree) puces.push([\"duree\", \"\", \"Durée : \" + etat.duree, \"\"]);\n  if(etat.decennie) puces.push([\"decennie\", \"\", \"Décennie : \" + etat.decennie, \"\"]);\n  if(etat.auteur) puces.push([\"auteur\", \"\", \"Auteur : \" + etat.auteur, \"\"]);\n  if(etat.tier) puces.push([\"tier\", \"\", \"Tier : \" + etat.tier + \" · \" + LIBELLE_TIER[etat.tier], \"\"]);\n  if(etat.recommandation) puces.push([\"recommandation\", \"\",\n    LIBELLE_RECO[etat.recommandation] || \"Non recommandé\", \"\"]);\n  if(etat.relire) puces.push([\"relire\", \"\",\n    etat.relire === \"oui\" ? \"À relire\" : \"Pas à relire\", \"\"]);\n  if(etat.noteExacte) puces.push([\"noteExacte\", \"\", \"Note : \" + etat.noteExacte, \"\"]);\n  if(etat.liesA){\n    const ancre = PAR_FICHIER.get(etat.liesA);\n    puces.push([\"liesA\", \"\", \"Liés à : \" + (ancre ? ancre.titre : \"\"), \"\"]);\n  }\n  if(etat.serie) puces.push([\"serie\", \"\", \"Série : \" + etat.serie, \"\"]);\n  if(etat.recommandePar)\n    puces.push([\"recommandePar\", \"\", \"Recommandé par : \" + etat.recommandePar, \"\"]);\n  const modifie = JSON.stringify(etat) !== DEFAUT;\n  document.getElementById(\"puces\").innerHTML =\n    puces.map(p => `<span class=\"puce ${p[3]}\">${echapper(p[2])}` +\n      `<button data-retirer=\"${p[0]}\" data-valeur=\"${echapper(p[1])}\" ` +\n      `aria-label=\"Retirer le filtre ${echapper(p[2])}\">${ICONES.fermer}</button></span>`).join(\"\");\n  const nombreFiltres = compterFiltres();\n  const compteurFiltres = document.getElementById(\"compteur-filtres\");\n  compteurFiltres.textContent = nombreFiltres;\n  compteurFiltres.hidden = nombreFiltres === 0;\n  const basculeFiltres = document.getElementById(\"bascule-filtres\");\n  basculeFiltres.classList.toggle(\"actif\", nombreFiltres > 0);\n  basculeFiltres.setAttribute(\"aria-label\", nombreFiltres > 0\n    ? \"Filtres, \" + nombreFiltres + \" actifs\" : \"Filtres\");\n  const boutonReinitialiser = document.getElementById(\"reinitialiser\");\n  if(boutonReinitialiser){\n    boutonReinitialiser.disabled = !modifie && nombreFiltres === 0;\n    boutonReinitialiser.classList.toggle(\"actif\", modifie || nombreFiltres > 0);\n  }\n  synchroniserStatut();\n}\n\nfunction regrouper(liste, cleFn){\n  const map = new Map();\n  for(const l of liste){\n    for(const cle of cleFn(l)){\n      if(cle == null || cle === \"\") continue;\n      if(!map.has(cle)) map.set(cle, []);\n      map.get(cle).push(l);\n    }\n  }\n  return [...map.entries()];\n}\n\n// Une seule famille d'icônes pour toutes les flèches et chevrons :\n// trait de 2,2, bouts ronds. La rotation est un arc antihoraire\n// ouvert aux trois quarts, pointe en coin en haut à gauche bien\n// détachée de l'autre bout de l'arc, espace visible entre la pointe\n// et la base même à petite taille.\nconst ICONES = {\n  rotation:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4.5 12a7.5 7.5 0 1 0 2.2-5.3\"/><path d=\"M4 4.2v4.4h4.4\"/></svg>`,\n  chevronBas:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m5 9 7 7 7-7\"/></svg>`,\n  chevronDroit:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m9 5 7 7-7 7\"/></svg>`,\n  chevronGauche:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m15 5-7 7 7 7\"/></svg>`,\n  fermer:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M6 6l12 12M18 6 6 18\"/></svg>`,\n  flecheDroite:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 12h15M13 6l6 6-6 6\"/></svg>`,\n};\nconst ICONES_TRI = {\n  alpha:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"M5 19V6l4 13M6.2 14h2.6M14 6h6l-6 7h6M14 18h6\"/></svg>`,\n  livres:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"M5 5.5A2.5 2.5 0 0 1 7.5 3H20v15H7.5A2.5 2.5 0 0 0 5 20.5Z\"/><path d=\"M5 18V5.5M20 18H7.5\"/></svg>`,\n  score:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" aria-hidden=\"true\"><path d=\"m12 3 2.7 5.6 6.1.8-4.4 4.2 1.1 6-5.5-2.9-5.5 2.9 1.1-6L3.2 9.4l6.1-.8Z\"/></svg>`,\n  reinit:`<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4.5 12a7.5 7.5 0 1 0 2.2-5.3\"/><path d=\"M4 4.2v4.4h4.4\"/></svg>`,\n};\nconst LIBELLES_TRI = {alpha:\"ordre alphabétique\", livres:\"nombre de livres\",\n                      score:\"score moyen\"};\nfunction metriqueTri(entree, critere){\n  const livres = entree[1];\n  if(critere === \"livres\") return livres.length;\n  if(critere === \"score\"){\n    const notes = livres.filter(l => l.note != null).map(l => l.note);\n    return notes.length ? moyenne(notes) : null;\n  }\n  return null;\n}\nfunction etatAnimationLigne(cle, pct, index = 0){\n  const dejaVue = lignesVues.has(cle) || MOUVEMENT_REDUIT.matches;\n  const precedente = valeursLignes.has(cle)\n    ? valeursLignes.get(cle) : (dejaVue ? pct : 0);\n  const echelle = pct > 0\n    ? Math.max(0, Math.min(100 / pct, precedente / pct)) : 1;\n  return {\n    dejaVue,\n    precedente,\n    echelle,\n    delai:dejaVue ? 0 : Math.min(index, 9) * 42,\n    duree:dejaVue ? 580 : 840,\n  };\n}\nfunction styleAnimationLigne(etatAnim, pct, verticale = false){\n  const propriete = verticale ? \"--echelle-y\" : \"--echelle\";\n  return `--pct:${pct}%;${propriete}:${etatAnim.echelle};` +\n    `--position-point:${etatAnim.precedente}%;` +\n    `--delai-barre:${etatAnim.delai}ms;--duree-barre:${etatAnim.duree}ms`;\n}\nfunction capturerValeursLignes(){\n  document.querySelectorAll(\"[data-cle-animation][data-pct]\").forEach(el => {\n    const cle = el.dataset.cleAnimation;\n    const pct = Number(el.dataset.pct);\n    if(!cle || !Number.isFinite(pct)) return;\n    const transform = getComputedStyle(el).transform;\n    let echelle = 1;\n    if(transform && transform !== \"none\"){\n      const morceaux = transform.match(/matrix\\(([^)]+)\\)/);\n      if(morceaux){\n        const valeurs = morceaux[1].split(\",\").map(Number);\n        echelle = el.dataset.typeAnimation === \"histogramme\"\n          ? valeurs[3] : valeurs[0];\n      }\n    }\n    if(Number.isFinite(echelle))\n      valeursLignes.set(cle, Math.max(0, pct * echelle));\n  });\n}\nfunction terminerAnimationLigne(el){\n  const cle = el.dataset.cleAnimation;\n  const pct = Number(el.dataset.pct);\n  if(el.classList.contains(\"collection-graphique\")){\n    el.classList.add(\"visible\");\n    el.style.setProperty(\"--trace-collection\", \"0\");\n    el.style.setProperty(\"--delai-points\", \"180ms\");\n    return;\n  }\n  if(!Number.isFinite(pct)) return;\n  valeursLignes.set(cle, pct);\n  if(el.dataset.typeAnimation === \"histogramme\"){\n    el.style.setProperty(\"--echelle-y\", \"1\");\n  } else {\n    el.style.setProperty(\"--echelle\", \"1\");\n    const point = el.parentElement\n      ? el.parentElement.querySelector(\".point-barre\") : null;\n    if(point) point.style.setProperty(\"--position-point\", pct + \"%\");\n  }\n}\nfunction preparerAnimationsLignes(){\n  const elements = [...document.querySelectorAll(\"[data-cle-animation]\")];\n  if(observateurLignes) observateurLignes.disconnect();\n  if(MOUVEMENT_REDUIT.matches || !(\"IntersectionObserver\" in window)){\n    elements.forEach(el => {\n      lignesVues.add(el.dataset.cleAnimation);\n      terminerAnimationLigne(el);\n    });\n    return;\n  }\n  observateurLignes = new IntersectionObserver(entrees => {\n    for(const entree of entrees){\n      if(!entree.isIntersecting) continue;\n      const el = entree.target;\n      lignesVues.add(el.dataset.cleAnimation);\n      observateurLignes.unobserve(el);\n      requestAnimationFrame(() => terminerAnimationLigne(el));\n    }\n  }, {threshold:.3, rootMargin:\"0px 0px -5% 0px\"});\n  for(const el of elements){\n    if(lignesVues.has(el.dataset.cleAnimation)){\n      requestAnimationFrame(() => requestAnimationFrame(() =>\n        terminerAnimationLigne(el)));\n    } else {\n      observateurLignes.observe(el);\n    }\n  }\n}\n\nfunction carteBarres(titre, entrees, action, actifs, cle){\n  if(!entrees.length) return \"\";\n  const criteres = cle && Array.isArray(trisCartes[cle]) ? trisCartes[cle] : [];\n  /* L'index de stabilite vit a cote de l'entree, jamais dedans :\n     l'ajouter au tableau le faisait passer pour la valeur du\n     filtre dans les cartes sans valeur explicite (annee,\n     categorie, auteur, source, langue, duree, decennie), qui\n     envoyaient alors 0, 1, 2 au lieu du libelle affiche. */\n  let triees = entrees.map((entree, index) => ({entree, index}));\n  if(criteres.length){\n    triees.sort((a,b) => {\n      for(const critere of criteres){\n        let ecart = 0;\n        if(critere === \"alpha\"){\n          ecart = a.entree[0].localeCompare(b.entree[0], \"fr\", {numeric:true});\n        } else {\n          const va = metriqueTri(a.entree, critere),\n                vb = metriqueTri(b.entree, critere);\n          if(va == null && vb != null) ecart = 1;\n          else if(va != null && vb == null) ecart = -1;\n          else if(va != null && vb != null) ecart = vb - va;\n        }\n        if(ecart) return ecart;\n      }\n      return a.index - b.index;\n    });\n  }\n  const max = Math.max(...triees.map(e => e.entree[1].length));\n  const lignes = triees.map(({entree}, index) => {\n    const [nom, livres, secondaire, valeur] = entree;\n    const pct = Math.max(2, Math.round(100 * livres.length / max));\n    const notes = livres.filter(l => l.note != null).map(l => l.note);\n    const moyenneNote = notes.length ? decimal(moyenne(notes)) : \"·\";\n    const mention = secondaire === \"proposé\"\n      ? ` <span class=\"mention-propose\">proposé</span>` : \"\";\n    const cleAnimation = (cle || titre) + \":\" + nom;\n    const etatAnim = etatAnimationLigne(cleAnimation, pct, index);\n    const contenu =\n      `<span class=\"nom\" title=\"${echapper(nom)}\">${echapper(nom)}${mention}</span>` +\n      `<span class=\"compte\" aria-label=\"${livres.length} livres\">${livres.length}</span>` +\n      `<span class=\"moyenne\" aria-label=\"note moyenne ${moyenneNote}\">${moyenneNote}</span>` +\n      `<span class=\"piste\"><span class=\"remplissage\" data-cle-animation=\"${echapper(cleAnimation)}\" data-type-animation=\"barre\" data-pct=\"${pct}\" style=\"${styleAnimationLigne(etatAnim, pct)}\"></span>` +\n      `<span class=\"point-barre\" style=\"--pct:${pct}%;--position-point:${etatAnim.precedente}%;--delai-barre:${etatAnim.delai}ms;--duree-barre:${etatAnim.duree}ms\"></span></span>`;\n    const actif = actifs && actifs.has(valeur || nom);\n    const classe = \"ligne-barre\" + (actif ? \" actif\" : \"\");\n    return action\n      ? `<button class=\"${classe}\" data-action=\"${action}\" data-valeur=\"${echapper(valeur || nom)}\" aria-pressed=\"${actif ? \"true\" : \"false\"}\">${contenu}</button>`\n      : `<div class=\"${classe}\">${contenu}</div>`;\n  }).join(\"\");\n  const tri = cle\n    ? `<div class=\"tri-carte\" role=\"group\" aria-label=\"Trier le tableau ${echapper(titre)}. Plusieurs critères peuvent se combiner, dans l’ordre touché.\">` +\n      [\"alpha\",\"livres\",\"score\"].map(critere => {\n        const priorite = criteres.indexOf(critere);\n        const actif = priorite >= 0;\n        return `<button type=\"button\" data-tri-carte=\"${cle}\" data-tri-mode=\"${critere}\"` +\n          ` class=\"${actif ? \"actif\" : \"\"}\" aria-pressed=\"${actif}\"` +\n          ` title=\"Trier par ${LIBELLES_TRI[critere]}\" aria-label=\"Trier par ${LIBELLES_TRI[critere]}${actif ? \", priorité \" + (priorite + 1) : \"\"}\">` +\n          ICONES_TRI[critere] +\n          (actif ? `<span class=\"priorite\" aria-hidden=\"true\">${priorite + 1}</span>` : \"\") +\n          `</button>`;\n      }).join(\"\") +\n      (criteres.length\n        ? `<button type=\"button\" class=\"tri-reinit\" data-tri-reinit=\"${cle}\" title=\"Revenir à l’ordre par défaut\" aria-label=\"Revenir à l’ordre par défaut du tableau ${echapper(titre)}\">${ICONES_TRI.reinit}</button>`\n        : \"\") +\n      `</div>`\n    : \"\";\n  return `<div class=\"carte\"><div class=\"carte-entete\"><h3>${titre}</h3>${tri}</div>${lignes}</div>`;\n}\n\nfunction carteHistogramme(entrees){\n  if(!entrees.length) return \"\";\n  const max = Math.max(1, ...entrees.map(e => e[1].length));\n  const colonnes = entrees.map(([nom, livres], index) => {\n    const actif = etat.noteExacte === Number(nom);\n    const pct = livres.length ? Math.max(3, Math.round(100 * livres.length / max)) : 0;\n    const cleAnimation = \"histogramme:\" + nom;\n    const etatAnim = etatAnimationLigne(cleAnimation, pct, index);\n    return `<button class=\"histogramme-colonne${actif ? \" actif\" : \"\"}\" data-action=\"note\" data-valeur=\"${nom}\" aria-pressed=\"${actif}\" aria-label=\"Note ${nom} sur 10, ${livres.length} livres${actif ? \", filtre actif\" : \"\"}\">` +\n      `<span class=\"histogramme-compte\">${livres.length || \"\"}</span>` +\n      `<span class=\"histogramme-piste\"><span class=\"histogramme-barre\" data-cle-animation=\"${cleAnimation}\" data-type-animation=\"histogramme\" data-pct=\"${pct}\" style=\"${styleAnimationLigne(etatAnim, pct, true)}\"></span></span>` +\n      `<span class=\"histogramme-note\">${nom}</span></button>`;\n  }).join(\"\");\n  return `<div class=\"carte\"><div class=\"carte-entete\"><h3>Distribution des notes</h3></div>` +\n    `<div class=\"histogramme\" role=\"group\" aria-label=\"Histogramme des notes, toucher une colonne pour filtrer\">${colonnes}</div></div>`;\n}\n\nfunction basculeConstellation(){\n  const bouton = (mode, libelle) =>\n    `<button type=\"button\" data-constellation-mode=\"${mode}\" ` +\n    `class=\"${constellationMode === mode ? \"actif\" : \"\"}\" ` +\n    `aria-pressed=\"${constellationMode === mode}\">${libelle}</button>`;\n  return `<div class=\"constellation-bascule\" role=\"group\" ` +\n    `aria-label=\"Constellation par thèmes ou par livres\">` +\n    bouton(\"themes\", \"Thèmes\") + bouton(\"livres\", \"Livres\") + `</div>`;\n}\nfunction constellationGenerique(config){\n  const {entrees, liens, selection, titre, libelleNoeud, attribut} = config;\n  if(!entrees.length)\n    return `<div class=\"constellation-carte\">` +\n      basculeConstellation() +\n      `<p class=\"constellation-vide\">Aucun lien dans la sélection.</p></div>`;\n  /* Ciel orbital : le centre attire les noeuds les plus lies, les\n     orbites exterieures depassent volontairement l'ecran. Aucun\n     cadre, aucun pincement, aucun deplacement manuel. Temps\n     orbital conserve dans constellationOrbites, aucun saut. */\n  const largeur = 560, hauteur = 820, cx = largeur / 2, cy = hauteur / 2;\n  const degres = new Map(entrees.map(e => [e.id, 0]));\n  for(const lien of liens){\n    if(degres.has(lien.a)) degres.set(lien.a, degres.get(lien.a) + 1);\n    if(degres.has(lien.b)) degres.set(lien.b, degres.get(lien.b) + 1);\n  }\n  /* Seulement des orbites avec au moins un lien reel : un noeud\n     isole ne tourne pas tout seul dans le ciel. Les liens forts\n     restent turquoise, le rouge est reserve a la selection. */\n  const entreesLiees = entrees.filter(e => degres.get(e.id) > 0);\n  if(!entreesLiees.length)\n    return `<div class=\"constellation-carte\">` +\n      basculeConstellation() +\n      `<p class=\"constellation-vide\">Aucun lien dans la sélection.</p></div>`;\n  const ordre = [...entreesLiees].sort((a,b) =>\n    degres.get(b.id) - degres.get(a.id) || b.compte - a.compte ||\n    a.nom.localeCompare(b.nom, \"fr\"));\n  const rang = new Map(ordre.map((e,i) => [e.id, i]));\n  const temps = constellationOrbites[constellationMode].temps;\n  const noeuds = entreesLiees.map(entree => {\n    const i = rang.get(entree.id);\n    const part = entreesLiees.length <= 1 ? 0 : i / (entreesLiees.length - 1);\n    const rayon = 34 + Math.pow(part, .72) * 382;\n    const angle0 = i * 2.399963229728653 - Math.PI / 2;\n    /* Lent mais perceptible : environ 2 a 3 minutes pour une orbite\n       interieure, 7 minutes dehors. Meme sens, comme des planetes. */\n    const vitesse = .05 / (1 + rayon / 105);\n    const angle = angle0 + vitesse * temps;\n    const x = cx + Math.cos(angle) * rayon * .82;\n    const y = cy + Math.sin(angle) * rayon * 1.16;\n    return {...entree, x, y, rayon, angle0, vitesse,\n            r:Math.min(34, 21 + Math.sqrt(entree.compte) * 3.6)};\n  });\n  const parId = new Map(noeuds.map(n => [n.id, n]));\n  const connectes = new Set();\n  if(selection.length){\n    for(const lien of liens){\n      if(selection.includes(lien.a) && !selection.includes(lien.b))\n        connectes.add(lien.b);\n      if(selection.includes(lien.b) && !selection.includes(lien.a))\n        connectes.add(lien.a);\n    }\n  }\n  const liensSvg = liens.filter(l => parId.has(l.a) && parId.has(l.b))\n    .map(l => {\n      const a = parId.get(l.a), b = parId.get(l.b);\n      const largeurTrait = Math.min(5.5, 1.1 + l.poids * .8).toFixed(1);\n      const toucheSelection = selection.includes(l.a) || selection.includes(l.b);\n      return `<line class=\"lien-theme${l.poids >= 3 ? \" fort\" : l.poids === 1 ? \" faible\" : \"\"}${toucheSelection ? \" selection\" : \"\"}\" data-a=\"${echapper(l.a)}\" data-b=\"${echapper(l.b)}\" data-poids=\"${l.poids}\" x1=\"${a.x.toFixed(1)}\" y1=\"${a.y.toFixed(1)}\" x2=\"${b.x.toFixed(1)}\" y2=\"${b.y.toFixed(1)}\" stroke-width=\"${largeurTrait}\"><title>${echapper(a.nom)} et ${echapper(b.nom)} : ${l.poids}</title></line>`;\n    }).join(\"\");\n  const noeudsSvg = noeuds.map(n => {\n    const actif = selection.includes(n.id);\n    const connecte = connectes.has(n.id);\n    const etiquetteX = Math.max(72, Math.min(largeur - 72, n.x));\n    const long = n.nom.length > 20;\n    const etiquetteY = n.y < cy - 28 ? n.y - n.r - 11 : n.y + n.r + 24;\n    return `<g class=\"noeud${actif ? \" actif\" : \"\"}${connecte ? \" connecte\" : \"\"}\" data-noeud=\"${echapper(n.id)}\" data-${attribut}=\"${echapper(n.id)}\" data-x=\"${n.x.toFixed(1)}\" data-y=\"${n.y.toFixed(1)}\" data-r=\"${n.r.toFixed(1)}\" data-rayon=\"${n.rayon.toFixed(1)}\" data-angle=\"${n.angle0.toFixed(5)}\" data-vitesse=\"${n.vitesse.toFixed(6)}\" tabindex=\"0\" role=\"button\" aria-pressed=\"${actif}\" aria-label=\"${echapper(libelleNoeud(n, actif))}\">` +\n      `<circle class=\"zone-tactile\" cx=\"${n.x.toFixed(1)}\" cy=\"${n.y.toFixed(1)}\" r=\"${Math.max(40, n.r + 14)}\"></circle>` +\n      `<circle class=\"centre\" cx=\"${n.x.toFixed(1)}\" cy=\"${n.y.toFixed(1)}\" r=\"${n.r.toFixed(1)}\"></circle>` +\n      `<text class=\"nombre\" x=\"${n.x.toFixed(1)}\" y=\"${(n.y + 5).toFixed(1)}\">${n.compte}</text>` +\n      `<text class=\"etiquette\" x=\"${etiquetteX.toFixed(1)}\" y=\"${etiquetteY.toFixed(1)}\" text-anchor=\"middle\"${long ? ` textLength=\"132\" lengthAdjust=\"spacingAndGlyphs\"` : \"\"}>${echapper(n.nom)}</text></g>`;\n  }).join(\"\");\n  return `<div class=\"constellation-carte\">` +\n    basculeConstellation() +\n    `<svg class=\"constellation${selection.length ? \" avec-selection\" : \"\"}\" viewBox=\"0 0 ${largeur} ${hauteur}\" preserveAspectRatio=\"xMidYMid meet\" role=\"group\" aria-label=\"${echapper(titre)} interactive\">` +\n    `<g class=\"constellation-scene\">${liensSvg}${noeudsSvg}</g></svg>` +\n    (config.bouton || \"\") + `</div>`;\n}\nfunction constellationThemes(liste){\n  const entreesBrutes = regrouper(liste, themesDe)\n    .sort((a,b) => b[1].length - a[1].length || a[0].localeCompare(b[0], \"fr\"));\n  const noms = entreesBrutes.map(e => e[0]);\n  const liens = [];\n  for(let i = 0; i < noms.length; i++){\n    for(let j = i + 1; j < noms.length; j++){\n      const communs = liste.filter(l => {\n        const t = themesDe(l);\n        return t.includes(noms[i]) && t.includes(noms[j]);\n      }).length;\n      if(communs) liens.push({a:noms[i], b:noms[j], poids:communs});\n    }\n  }\n  return constellationGenerique({\n    entrees:entreesBrutes.map(([nom, livres]) =>\n      ({id:nom, nom, compte:livres.length})),\n    liens,\n    selection:constellationTheme ? [constellationTheme] : [],\n    attribut:\"theme-noeud\",\n    titre:\"Constellation des thèmes\",\n    libelleNoeud:(n, actif) =>\n      (actif ? \"Désélectionner\" : \"Sélectionner\") + \" le thème \" + n.nom +\n      \", \" + n.compte + \" livres\",\n  });\n}\nfunction constellationLivres(liste){\n  const parFichier = new Map(liste.map(l => [l.fichier, l]));\n  const paires = new Map();\n  for(const l of liste){\n    for(const cible of [...(l.liens || []), ...(l.liensEntrants || [])]){\n      if(!parFichier.has(cible) || cible === l.fichier) continue;\n      const [a, b] = [l.fichier, cible].sort();\n      const cle = a + \"|\" + b;\n      paires.set(cle, {a, b, poids:(paires.get(cle)?.poids || 0) + 1});\n    }\n  }\n  const degres = new Map();\n  for(const lien of paires.values()){\n    degres.set(lien.a, (degres.get(lien.a) || 0) + 1);\n    degres.set(lien.b, (degres.get(lien.b) || 0) + 1);\n  }\n  const tous = liste.filter(l => degres.has(l.fichier))\n    .sort((a,b) => degres.get(b.fichier) - degres.get(a.fichier) ||\n      a.titre.localeCompare(b.titre, \"fr\"));\n  const montres = tous.slice(0, 30);\n  const ids = new Set(montres.map(l => l.fichier));\n  if(constellationLivre && parFichier.has(constellationLivre) &&\n     !ids.has(constellationLivre)){\n    montres.push(parFichier.get(constellationLivre));\n    ids.add(constellationLivre);\n  }\n  const liens = [...paires.values()]\n    .filter(l => ids.has(l.a) && ids.has(l.b));\n  const choisi = constellationLivre\n    ? parFichier.get(constellationLivre) : null;\n  return constellationGenerique({\n    entrees:montres.map(l => ({id:l.fichier, nom:l.titre,\n      compte:degres.get(l.fichier) || 0})),\n    liens, selection:choisi ? [choisi.fichier] : [],\n    attribut:\"livre-noeud\",\n    titre:\"Constellation des livres\",\n    libelleNoeud:(n, actif) =>\n      (actif ? \"Désélectionner\" : \"Sélectionner\") + \" \" + n.nom +\n      \", \" + n.compte + \" livres liés\",\n    bouton:choisi\n      ? `<button type=\"button\" class=\"constellation-ouvrir\" data-ouvrir=\"${echapper(choisi.fichier)}\">Ouvrir ${echapper(choisi.titre)}</button>`\n      : \"\",\n  });\n}\nfunction constellation(liste){\n  return constellationMode === \"livres\"\n    ? constellationLivres(liste) : constellationThemes(liste);\n}\n\n\n// Constellation orbitale v0.5.9 : rotation lente et continue, sans\n// cadre, sans pincement, sans deplacement manuel. Pause quand la vue\n// est cachee, hors ecran, en selection, au toucher, ou en mouvement\n// reduit. Le defilement vertical reste natif, touch-action pan-y.\nfunction installerConstellation(){\n  cancelAnimationFrame(constellationRaf);\n  const svg = document.querySelector(\".constellation\");\n  if(!svg) return;\n  const largeur = 560, hauteur = 820, cx = largeur / 2, cy = hauteur / 2;\n  const etatOrbite = constellationOrbites[constellationMode];\n  const selectionActive = svg.classList.contains(\"avec-selection\");\n  const noeuds = [...svg.querySelectorAll(\".noeud\")].map(el => ({\n    nom:el.dataset.noeud, el,\n    r:Number(el.dataset.r), rayon:Number(el.dataset.rayon),\n    angle0:Number(el.dataset.angle), vitesse:Number(el.dataset.vitesse),\n    zone:el.querySelector(\".zone-tactile\"),\n    centre:el.querySelector(\".centre\"),\n    nombre:el.querySelector(\".nombre\"),\n    etiquette:el.querySelector(\".etiquette\"),\n  }));\n  const parNom = new Map(noeuds.map(n => [n.nom, n]));\n  const liens = [...svg.querySelectorAll(\".lien-theme\")].map(el => ({\n    el, a:parNom.get(el.dataset.a), b:parNom.get(el.dataset.b),\n  })).filter(l => l.a && l.b);\n  let visible = true;\n  let touche = false;\n  let observateur = null;\n  if(\"IntersectionObserver\" in window){\n    observateur = new IntersectionObserver(entrees => {\n      visible = entrees.some(e => e.isIntersecting);\n    }, {threshold:.02});\n    observateur.observe(svg);\n  }\n  /* Au contact, geler le ciel : la cible ne bouge pas sous le doigt\n     entre pointerdown et le clic qui selectionne. Un glisser vertical\n     reste un defilement de page, aucun handler ne le capture. */\n  svg.addEventListener(\"pointerdown\", () => { touche = true; });\n  const relacher = () => { touche = false; };\n  svg.addEventListener(\"pointerup\", relacher);\n  svg.addEventListener(\"pointercancel\", relacher);\n  const peindre = () => {\n    const reduit = MOUVEMENT_REDUIT.matches;\n    for(const n of noeuds){\n      /* Mouvement reduit : orbites comprimees pour que tout tienne\n         dans l'ecran, ciel immobile et complet. */\n      const rayon = reduit ? Math.min(n.rayon, 300) : n.rayon;\n      const angle = n.angle0 + n.vitesse * etatOrbite.temps;\n      const x = cx + Math.cos(angle) * rayon * .82;\n      const y = cy + Math.sin(angle) * rayon * 1.16;\n      n._px = x; n._py = y;\n      for(const cercle of [n.zone, n.centre]){\n        cercle.setAttribute(\"cx\", x.toFixed(1));\n        cercle.setAttribute(\"cy\", y.toFixed(1));\n      }\n      n.nombre.setAttribute(\"x\", x.toFixed(1));\n      n.nombre.setAttribute(\"y\", (y + 5).toFixed(1));\n      const etiquetteY = y < cy - 28 ? y - n.r - 11 : y + n.r + 24;\n      n.etiquette.setAttribute(\"x\",\n        Math.max(72, Math.min(largeur - 72, x)).toFixed(1));\n      n.etiquette.setAttribute(\"y\", etiquetteY.toFixed(1));\n      /* Etiquette visible des que le noeud est a l'ecran, fondu aux\n         bords quand il sort ou revient. */\n      const margeX = Math.min(x, largeur - x);\n      const margeY = Math.min(y, hauteur - y);\n      const fondu = Math.max(0, Math.min(1,\n        Math.min(margeX, margeY) / 46));\n      n.etiquette.style.opacity = fondu.toFixed(2);\n      n.nombre.style.opacity = fondu.toFixed(2);\n      n._fondu = fondu;\n    }\n    for(const l of liens){\n      l.el.setAttribute(\"x1\", l.a._px.toFixed(1));\n      l.el.setAttribute(\"y1\", l.a._py.toFixed(1));\n      l.el.setAttribute(\"x2\", l.b._px.toFixed(1));\n      l.el.setAttribute(\"y2\", l.b._py.toFixed(1));\n      l.el.style.opacity = Math.min(l.a._fondu, l.b._fondu).toFixed(2);\n    }\n  };\n  peindre();\n  etatOrbite.dernier = performance.now();\n  let dernierPeint = 0;\n  const pas = maintenant => {\n    if(!svg.isConnected){\n      if(observateur) observateur.disconnect();\n      return;\n    }\n    const delta = Math.min(250, maintenant - etatOrbite.dernier);\n    etatOrbite.dernier = maintenant;\n    const actif = vueActive === \"themes\" && visible && !document.hidden &&\n      !selectionActive && !touche && !MOUVEMENT_REDUIT.matches;\n    if(actif){\n      etatOrbite.temps += delta / 1000;\n      /* 30 images par seconde suffisent pour une orbite lente et\n         menagent la batterie. */\n      if(maintenant - dernierPeint >= 33){\n        dernierPeint = maintenant;\n        peindre();\n      }\n    }\n    constellationRaf = requestAnimationFrame(pas);\n  };\n  constellationRaf = requestAnimationFrame(pas);\n}\n\n\n// Époques en strates d'auteurs, concept approuvé par Nicolas le\n// 27 déc. 2026. Six bandes de densité plafonnée plutôt que 47\n// années égales : chaque strate montre ses veines d'auteur, un\n// point par livre, plein terminé, creux à venir, bordeaux tier S.\n// Toucher une veine l'allume à travers toutes les strates et\n// déplie ses couvertures dans la strate touchée, toucher une\n// couverture ouvre la fiche. Le mode Esprit remplace les veines\n// par le fleuve des thèmes de la strate, comptes et dénominateur\n// toujours affichés, l'absence d'un thème pouvant être un trou\n// de notes. Mini-densité en tête, ruptures d'échelle étiquetées,\n// odomètre sur la strate au centre. Mêmes filtres que les autres\n// onglets, la liste arrive déjà filtrée.\nconst STRATES_EPOQUES = [\n  {id:\"antiquite\", titre:\"Antiquité\", debut:-Infinity, fin:500},\n  {id:\"pionniers\", titre:\"Pionniers\", debut:500, fin:1970},\n  {id:\"grands-mondes\", titre:\"Les grands mondes\", debut:1970, fin:2000},\n  {id:\"annees-2000\", titre:\"2000 à 2009\", debut:2000, fin:2010},\n  {id:\"annees-2010\", titre:\"2010 à 2019\", debut:2010, fin:2020},\n  {id:\"annees-2020\", titre:\"2020 et après\", debut:2020, fin:Infinity},\n];\nlet epoquesMode = \"auteurs\";\nlet epoquesAuteurChoisi = null;\nfunction formatAnneeRail(annee){\n  return annee < 0 ? (-annee) + \" av.\" : String(annee);\n}\nfunction formatAnneeTitre(annee){\n  if(annee < 0) return \"Vers \" + (-annee) + \" av. J.-C.\";\n  return annee < 1000 ? \"Vers \" + annee : String(annee);\n}\nfunction strateDe(annee){\n  return STRATES_EPOQUES.find(st => annee >= st.debut && annee < st.fin)\n    || STRATES_EPOQUES[STRATES_EPOQUES.length - 1];\n}\nfunction bornesStrate(strate, livres){\n  const annees = livres.map(anneePremiere);\n  const reelMin = Math.min(...annees), reelMax = Math.max(...annees);\n  let min, max;\n  if(strate.fin - strate.debut <= 30){\n    // Strates etroites, grands mondes et decades : l'echelle est\n    // la periode nommee, les points y gardent leur place reelle.\n    min = strate.debut; max = strate.fin - 1;\n  }else if(strate.fin === Infinity){\n    min = strate.debut; max = Math.max(reelMax, strate.debut + 9);\n  }else{\n    // Strates larges, Antiquite et Pionniers : l'echelle se\n    // resserre sur les livres presents, bornes rondes au pas de\n    // 50 ans, jamais hors de la strate. Avant, Pionniers courait\n    // de 500 a 1969 pour des livres de 1915 a 1969, tous les\n    // points ecrases a droite. Maintenant 1900 a 1969, et les\n    // bornes sont etiquetees au-dessus des veines, la meta\n    // gardant l'etendue reelle des livres.\n    min = Math.floor(reelMin / 50) * 50;\n    if(Number.isFinite(strate.debut)) min = Math.max(strate.debut, min);\n    max = Math.min(strate.fin - 1, Math.ceil(reelMax / 50) * 50);\n    if(max <= min) max = Math.min(strate.fin - 1, min + 50);\n    if(max <= min) min = max - 50;\n  }\n  return {min, max, reelMin, reelMax};\n}\nfunction positionPointStrate(annee, bornes){\n  return bornes.max > bornes.min\n    ? 4 + 92 * (annee - bornes.min) / (bornes.max - bornes.min) : 50;\n}\nfunction metaStrate(strate, livres){\n  const b = bornesStrate(strate, livres);\n  const notes = livres.filter(l => l.note != null).map(l => l.note);\n  const s = livres.filter(l => l.tier === \"S\").length;\n  const morceaux = [\n    formatAnneeRail(b.reelMin) + \" à \" + formatAnneeRail(b.reelMax),\n    livres.length + (livres.length > 1 ? \" livres\" : \" livre\"),\n  ];\n  if(notes.length)\n    morceaux.push(\"moy. \" + decimal(moyenne(notes)) +\n      \" (\" + notes.length + \" notés)\");\n  if(s) morceaux.push(s + \" S\");\n  return morceaux.join(\" · \");\n}\nfunction veinesStrate(strate, livres, totalParAuteur){\n  const b = bornesStrate(strate, livres);\n  const parAuteur = regrouper(livres, l => l.auteurs)\n    .sort((x,y) => y[1].length - x[1].length ||\n      x[0].localeCompare(y[0], \"fr\"));\n  return parAuteur.map(([auteur, siens]) => {\n    const ordonnes = [...siens].sort((x,y) =>\n      anneePremiere(x) - anneePremiere(y) ||\n      x.titre.localeCompare(y.titre, \"fr\"));\n    const annees = ordonnes.map(anneePremiere);\n    const total = totalParAuteur.get(auteur) || siens.length;\n    const traverse = total > siens.length\n      ? \" · \" + total + \" au total, traverse les strates\" : \"\";\n    const sous = (annees[0] === annees[annees.length - 1]\n      ? formatAnneeRail(annees[0])\n      : formatAnneeRail(annees[0]) + \" à \" +\n        formatAnneeRail(annees[annees.length - 1])) + traverse;\n    const points = ordonnes.map(l => {\n      const a = anneePremiere(l);\n      const pos = positionPointStrate(a, b);\n      const classe = l.tier === \"S\" ? \" tier-s\"\n        : l.statut === \"a_venir\" ? \" a-venir\"\n        : l.statut === \"en_cours\" ? \" en-cours\" : \"\";\n      return `<i class=\"veine-point${classe}\" style=\"left:${pos.toFixed(1)}%\" ` +\n        `title=\"${echapper(l.titre)} · ${echapper(formatPremiere(l.premiereParution))}\"></i>`;\n    }).join(\"\");\n    const choisie = epoquesAuteurChoisi === auteur;\n    const couvertures = ordonnes.map(l => {\n      const image = l.couverture\n        ? `<img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"\" loading=\"lazy\">`\n        : `<span class=\"couverture-vide\" aria-hidden=\"true\"></span>`;\n      const meta = [formatAnneeRail(anneePremiere(l)),\n        l.note != null ? String(Math.round(l.note)) : null,\n        l.tier === \"S\" ? \"S\" : null].filter(Boolean).join(\" · \");\n      return `<button type=\"button\" class=\"veine-livre\" data-ouvrir=\"${echapper(l.fichier)}\" ` +\n        `aria-label=\"Ouvrir ${echapper(l.titre)}, première parution ${echapper(formatPremiere(l.premiereParution))}\">` +\n        `<span class=\"veine-couverture\">${image}</span>` +\n        `<span class=\"veine-livre-titre\">${echapper(l.titre)}</span>` +\n        `<span class=\"veine-livre-meta\">${echapper(meta)}</span></button>`;\n    }).join(\"\");\n    return `<button type=\"button\" class=\"veine-auteur${choisie ? \" choisie\" : \"\"}\" ` +\n      `data-veine-auteur=\"${echapper(auteur)}\" aria-pressed=\"${choisie}\">` +\n      `<span class=\"veine-nom\">${echapper(auteur)}<small>${echapper(sous)}</small></span>` +\n      `<span class=\"veine-ligne\" aria-hidden=\"true\">${points}</span>` +\n      `<span class=\"veine-compte\">${siens.length}</span></button>` +\n      `<div class=\"veine-livres${choisie ? \" ouvert\" : \"\"}\" ` +\n      `data-veine-livres=\"${echapper(auteur)}\">${couvertures}</div>`;\n  }).join(\"\");\n}\nfunction espritStrate(livres){\n  const avecTheme = livres.filter(l => themesDe(l).length);\n  const comptes = regrouper(livres, themesDe)\n    .sort((x,y) => y[1].length - x[1].length ||\n      x[0].localeCompare(y[0], \"fr\"));\n  const max = comptes.length ? comptes[0][1].length : 1;\n  const courants = comptes.slice(0, 6).map(([theme, siens], i) => {\n    const annees = siens.map(anneePremiere).sort((x,y) => x - y);\n    const auteurs = [...new Set(siens.flatMap(l => l.auteurs))];\n    const periode = annees[0] === annees[annees.length - 1]\n      ? formatAnneeRail(annees[0])\n      : formatAnneeRail(annees[0]) + \" à \" +\n        formatAnneeRail(annees[annees.length - 1]);\n    return `<div class=\"esprit-courant${i === 0 ? \" chaud\" : \"\"}\">` +\n      `<h4>${echapper(theme)} · ${siens.length} ` +\n      (siens.length > 1 ? \"livres\" : \"livre\") + `</h4>` +\n      `<p>${echapper(periode)} · ${echapper(auteurs.slice(0, 3).join(\", \"))}` +\n      (auteurs.length > 3 ? \"…\" : \"\") + `</p>` +\n      `<div class=\"esprit-barre\"><i style=\"width:${Math.round(100 * siens.length / max)}%\"></i></div></div>`;\n  }).join(\"\");\n  const vide = comptes.length ? \"\" :\n    `<p class=\"esprit-denominateur\">Aucun thème noté dans cette strate.</p>`;\n  return `<div class=\"strate-esprit\">` +\n    (courants ? `<div class=\"esprit-courants\">${courants}</div>` : vide) +\n    `<p class=\"esprit-denominateur\">Thèmes connus pour ${avecTheme.length} ` +\n    `livre${avecTheme.length > 1 ? \"s\" : \"\"} sur ${livres.length} dans ` +\n    `cette strate. Un courant absent peut être un trou de notes.</p></div>`;\n}\nfunction chronologie(liste){\n  const dates = liste.filter(l => anneePremiere(l) != null);\n  if(!dates.length)\n    return `<div class=\"vide\">Aucun livre daté.</div>`;\n  const totalParAuteur = new Map(\n    regrouper(dates, l => l.auteurs).map(([a, ls]) => [a, ls.length]));\n  const strates = STRATES_EPOQUES\n    .map(st => [st, dates.filter(l => strateDe(anneePremiere(l)) === st)])\n    .filter(([, livres]) => livres.length);\n  const maxDensite = Math.max(...strates.map(([, livres]) => livres.length));\n  const barres = [];\n  let precedentMax = null;\n  for(const [strate, livres] of strates){\n    const b = bornesStrate(strate, livres);\n    if(precedentMax != null && b.reelMin - precedentMax > 200)\n      barres.push(`<i class=\"trou\" title=\"Rupture d'échelle\"></i>`);\n    const hauteur = Math.round(14 + 86 * Math.sqrt(livres.length / maxDensite));\n    barres.push(`<i class=\"${strate.id === \"antiquite\" ? \"ancien\" : \"\"}\" ` +\n      `style=\"height:${hauteur}%\" title=\"${echapper(strate.titre)} · ${livres.length} livres\"></i>`);\n    precedentMax = b.reelMax;\n  }\n  const anneesToutes = dates.map(anneePremiere);\n  const trouMax = (() => {\n    const triees = [...new Set(anneesToutes)].sort((x,y) => x - y);\n    let trou = null;\n    for(let i = 1; i < triees.length; i++)\n      if(!trou || triees[i] - triees[i-1] > trou[1] - trou[0])\n        trou = [triees[i-1], triees[i]];\n    return trou && trou[1] - trou[0] > 200 ? trou : null;\n  })();\n  const bascule = `<div class=\"strates-bascule\" role=\"group\" aria-label=\"Mode Époques\">` +\n    `<button type=\"button\" data-epoques-mode=\"auteurs\" ` +\n    `class=\"${epoquesMode === \"auteurs\" ? \"actif\" : \"\"}\" ` +\n    `aria-pressed=\"${epoquesMode === \"auteurs\"}\">Auteurs</button>` +\n    `<button type=\"button\" data-epoques-mode=\"esprit\" ` +\n    `class=\"${epoquesMode === \"esprit\" ? \"actif\" : \"\"}\" ` +\n    `aria-pressed=\"${epoquesMode === \"esprit\"}\">Esprit de la strate</button></div>`;\n  let precedent = null;\n  const corps = strates.map(([strate, livres]) => {\n    const b = bornesStrate(strate, livres);\n    const rupture = precedent && b.reelMin - precedent.reelMax > 200\n      ? `<div class=\"strate-rupture\">rupture d'échelle, ` +\n        `${formatAnneeRail(precedent.reelMax)} à ${formatAnneeRail(b.reelMin)}, ` +\n        `${nombre(b.reelMin - precedent.reelMax)} ans sans livre</div>` : \"\";\n    precedent = b;\n    const odo = strate.debut === -Infinity ? b.reelMin : strate.debut;\n    return rupture +\n      `<article class=\"strate-epoque\" data-strate=\"${strate.id}\" ` +\n      `data-odo-annee=\"${odo}\" data-odo-libelle=\"${echapper(strate.titre)} · ${livres.length} livres\">` +\n      `<h3 class=\"strate-titre\">${echapper(strate.titre)}</h3>` +\n      `<div class=\"strate-meta\">${echapper(metaStrate(strate, livres))}</div>` +\n      `<div class=\"strate-echelle\" role=\"img\" ` +\n      `aria-label=\"Échelle des veines, ${echapper(formatAnneeRail(b.min))} à ${echapper(formatAnneeRail(b.max))}\">` +\n      `<span></span><span class=\"strate-echelle-bornes\">` +\n      `<span>${echapper(formatAnneeRail(b.min))}</span>` +\n      `<span>${echapper(formatAnneeRail(b.max))}</span></span><span></span></div>` +\n      veinesStrate(strate, livres, totalParAuteur) +\n      espritStrate(livres) + `</article>`;\n  }).join(\"\");\n  return `<div class=\"strates-epoques${epoquesMode === \"esprit\" ? \" mode-esprit\" : \"\"}` +\n    `${epoquesAuteurChoisi ? \" auteur-choisi\" : \"\"}\">` +\n    `<div class=\"strates-densite\" aria-hidden=\"true\">${barres.join(\"\")}</div>` +\n    `<div class=\"strates-densite-libelles\"><span>${echapper(formatAnneeRail(Math.min(...anneesToutes)))}</span>` +\n    (trouMax ? `<span>${nombre(trouMax[1] - trouMax[0])} ans sans livre</span>` : \"<span></span>\") +\n    `<span>${echapper(formatAnneeRail(Math.max(...anneesToutes)))}</span></div>` +\n    bascule + corps +\n    `<p class=\"strates-legende\">Point plein, terminé. Point creux, à venir. ` +\n    `Point bordeaux, tier S. Toucher une veine l'allume à travers les ` +\n    `strates et déplie ses couvertures, toucher une couverture ouvre la fiche.</p></div>`;\n}\nfunction appliquerModeEpoques(){\n  const racine = document.querySelector(\".strates-epoques\");\n  if(!racine) return;\n  racine.classList.toggle(\"mode-esprit\", epoquesMode === \"esprit\");\n  racine.querySelectorAll(\"[data-epoques-mode]\").forEach(b => {\n    const actif = b.dataset.epoquesMode === epoquesMode;\n    b.classList.toggle(\"actif\", actif);\n    b.setAttribute(\"aria-pressed\", actif ? \"true\" : \"false\");\n  });\n}\nfunction appliquerVeineChoisie(){\n  const racine = document.querySelector(\".strates-epoques\");\n  if(!racine) return;\n  racine.classList.toggle(\"auteur-choisi\", !!epoquesAuteurChoisi);\n  racine.querySelectorAll(\"[data-veine-auteur]\").forEach(b => {\n    const choisie = b.dataset.veineAuteur === epoquesAuteurChoisi;\n    b.classList.toggle(\"choisie\", choisie);\n    b.setAttribute(\"aria-pressed\", choisie ? \"true\" : \"false\");\n  });\n  racine.querySelectorAll(\"[data-veine-livres]\").forEach(d => {\n    d.classList.toggle(\"ouvert\",\n      d.dataset.veineLivres === epoquesAuteurChoisi);\n  });\n}\n\n// Odomètre Époques : le gros chiffre suit la strate au centre de\n// la scène, suffixe avec son nom et son compte.\nlet roueRaf = 0;\nlet strateEpoquesAffichee = null;\nfunction majAnneeEpoques(annee, libelle){\n  const cle = annee + \"|\" + (libelle || \"\");\n  if(annee == null || cle === strateEpoquesAffichee) return;\n  strateEpoquesAffichee = cle;\n  const chiffres = String(Math.abs(annee)).padStart(4, \"0\");\n  document.querySelectorAll(\".chrono-chiffre > span\").forEach((bande, i) => {\n    bande.style.transform = `translateY(-${Number(chiffres[i])}em)`;\n  });\n  const suffixe = document.getElementById(\"chrono-annee-suffixe\");\n  if(suffixe)\n    suffixe.textContent = annee < 0 ? \"av. J.-C.\" : (libelle || \"\");\n  const geante = document.getElementById(\"chrono-annee-geante\");\n  if(geante)\n    geante.setAttribute(\"aria-label\",\n      \"Strate au centre : \" + (libelle || formatAnneeTitre(annee)));\n}\nfunction majRoueEpoques(){\n  roueRaf = 0;\n  const scene = document.getElementById(\"chrono-scene\");\n  const strates = document.querySelectorAll(\".strate-epoque\");\n  if(!scene || !strates.length) return;\n  const rectScene = scene.getBoundingClientRect();\n  const centreScene = rectScene.top + rectScene.height / 2;\n  let plusProche = null, distanceMin = Infinity;\n  strates.forEach(st => {\n    const rect = st.getBoundingClientRect();\n    const centre = Math.max(rect.top, Math.min(rect.bottom, centreScene));\n    const distance = Math.abs(centre - centreScene);\n    if(distance < distanceMin){\n      distanceMin = distance;\n      plusProche = st;\n    }\n  });\n  strates.forEach(st =>\n    st.classList.toggle(\"centre\", st === plusProche));\n  if(plusProche)\n    majAnneeEpoques(Number(plusProche.dataset.odoAnnee),\n                    plusProche.dataset.odoLibelle);\n}\nfunction demanderMajRoue(){\n  if(!roueRaf) roueRaf = requestAnimationFrame(majRoueEpoques);\n}\nfunction installerRoueEpoques(){\n  const scene = document.getElementById(\"chrono-scene\");\n  if(scene) scene.addEventListener(\"scroll\", demanderMajRoue, {passive:true});\n  window.addEventListener(\"resize\", demanderMajRoue);\n}\n\nfunction secondaireNote(livres){\n  const notes = livres.filter(l => l.note != null).map(l => l.note);\n  return notes.length ? decimal(moyenne(notes)) : \"\";\n}\nfunction secondairePages(livres){\n  const p = livres.filter(l => l.pages != null);\n  return p.length ? nombre(p.reduce((a,l) => a + l.pages, 0)) + \" p.\" : \"\";\n}\n\nfunction rendreAgregats(liste){\n  capturerValeursLignes();\n  const parNombre = (a,b) => b[1].length - a[1].length || a[0].localeCompare(b[0], \"fr\");\n  const annees = regrouper(liste, l => [l.fin ? l.fin.slice(0,4) : \"Sans date de fin\"])\n    .sort((a,b) => (a[0] === \"Sans date de fin\") - (b[0] === \"Sans date de fin\")\n                   || a[0].localeCompare(b[0]))\n    .map(([nom, livres]) => [nom, livres, secondairePages(livres)]);\n  const categories = regrouper(liste, l => l.categories.length ? l.categories : [\"Sans catégorie\"])\n    .sort(parNombre).map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);\n  let auteurs = regrouper(liste, l => l.auteurs).sort(parNombre);\n  const auteursTotal = auteurs.length;\n  if(!etat.auteursTous) auteurs = auteurs.slice(0, 10);\n  auteurs = auteurs.map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);\n  const sources = regrouper(liste, l => [l.source]).sort(parNombre)\n    .map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);\n  const langues = regrouper(liste, l => [l.langue]).sort(parNombre)\n    .map(([nom, livres]) => [nom, livres, secondaireNote(livres)]);\n  const notes = [];\n  for(let n = 1; n <= 10; n++){\n    notes.push([String(n), liste.filter(l => l.note === n), \"\"]);\n  }\n  const tiers = TIERS.map(([code, libelle]) => [\n    code + \" · \" + libelle, liste.filter(l => l.tier === code), \"\", code\n  ]).filter(e => e[1].length);\n  const recommandations = [\n    [\"Grand public\", liste.filter(l => recoDe(l) === \"grand-public\"), \"\", \"grand-public\"],\n    [\"Fans du genre\", liste.filter(l => recoDe(l) === \"fans\"), \"\", \"fans\"],\n    [\"Non recommandé\", liste.filter(l => !recoDe(l)), \"\", \"non\"],\n  ].filter(e => e[1].length);\n  const relires = [\n    [\"À relire\", liste.filter(l => l.relire === \"oui\"), \"\", \"oui\"],\n    [\"Pas à relire\", liste.filter(l => l.relire !== \"oui\"), \"\", \"non\"],\n  ].filter(e => e[1].length);\n  const decenniesBrutes = regrouper(liste, l => [decennieDe(l)])\n    .sort((a,b) => cleDecennie(a[0]) - cleDecennie(b[0]));\n  const decennies = decenniesBrutes.map(([nom, livres]) => {\n      const notesDec = livres.filter(l => l.note != null).map(l => l.note);\n      const pagesDec = livres.filter(l => l.pages != null).map(l => l.pages);\n      const morceaux = [];\n      if(notesDec.length) morceaux.push(decimal(moyenne(notesDec)));\n      if(pagesDec.length) morceaux.push(nombre(moyenne(pagesDec)) + \" p.\");\n      return [nom, livres, morceaux.join(\" · \")];\n    });\n  const durees = TRANCHES_DUREE.map(([min,max,nom]) => [\n    nom, liste.filter(l => trancheDuree(l) === nom), \"\"\n  ]).filter(e => e[1].length);\n\n  const un = v => v ? new Set([v]) : null;\n  let carteAuteurs = carteBarres(\"Par auteur\", auteurs,\n                                 \"auteur\", un(etat.auteur), \"auteurs\");\n  if(auteursTotal > 10 && carteAuteurs){\n    carteAuteurs = carteAuteurs.replace(/<\\/div>$/,\n      `<button class=\"voir-plus\" id=\"auteurs-plus\">` +\n      (etat.auteursTous ? \"Réduire\" : \"Voir les \" + auteursTotal + \" auteurs\") +\n      `</button></div>`);\n  }\n\n  document.getElementById(\"agregats\").innerHTML =\n    carteBarres(\"Par année de fin\", annees, \"annee\", un(etat.annee), \"annees\") +\n    carteBarres(\"Par catégorie\", categories, \"categorie\", un(etat.categorie), \"categories\") +\n    carteAuteurs +\n    carteBarres(\"Par source\", sources, \"source\", un(etat.source), \"sources\") +\n    carteBarres(\"Par langue\", langues, \"langue\", un(etat.langue), \"langues\") +\n    carteHistogramme(notes) +\n    carteBarres(\"Tiers\", tiers, \"tier\", un(etat.tier), \"tiers\") +\n    carteBarres(\"Recommandation\", recommandations,\n                \"recommandation\", un(etat.recommandation), \"recommandations\") +\n    carteBarres(\"À relire\", relires, \"relire\", un(etat.relire), \"relires\") +\n    carteBarres(\"Durées de lecture\", durees, \"duree\", un(etat.duree), \"durees\") +\n    carteBarres(\"Par décennie de première parution\", decennies, \"decennie\",\n                un(etat.decennie), \"decennies\");\n\n  document.getElementById(\"agregats-themes\").innerHTML =\n    constellation(liste) +\n    (constellationMode === \"livres\"\n      ? paragraphesLivre(liste)\n      : phrasesThemes(liste));\n\n  // Époques respecte les mêmes filtres que les autres onglets.\n  // Le défilement de la scène survit au rendu, sinon toucher un\n  // filtre ramenait en haut des strates.\n  const sceneEpoques = document.getElementById(\"chrono-scene\");\n  const scrollEpoques = sceneEpoques ? sceneEpoques.scrollTop : 0;\n  document.getElementById(\"frise-epoques\").innerHTML = chronologie(liste);\n  if(sceneEpoques) sceneEpoques.scrollTop = scrollEpoques;\n  requestAnimationFrame(majRoueEpoques);\n  document.getElementById(\"agregats-compte\").textContent =\n    liste.length + (liste.length > 1 ? \" livres\" : \" livre\");\n  preparerAnimationsLignes();\n}\n\nfunction graphiqueTendanceCollection(livres, nomCollection){\n  const largeur = 320, hauteur = 66;\n  const gauche = 16, droite = largeur - 16, haut = 14, bas = hauteur - 10;\n  const x = i => livres.length === 1 ? largeur / 2\n    : gauche + i * (droite - gauche) / (livres.length - 1);\n  const y = note => bas - (Math.max(0, Math.min(10, note)) / 10) * (bas - haut);\n  const points = livres.map((l, i) => ({l, x:x(i), y:l.note != null ? y(l.note) : bas}));\n  const notes = points.filter(pt => pt.l.note != null);\n  const premierNote = notes[0] || null;\n  const dernierNote = notes.length > 1 ? notes[notes.length - 1] : null;\n  const segments = [];\n  let segment = [];\n  for(const point of points){\n    if(point.l.note != null) segment.push(point);\n    else {\n      if(segment.length > 1) segments.push(segment);\n      segment = [];\n    }\n  }\n  if(segment.length > 1) segments.push(segment);\n  const lignes = segments.map(seg =>\n    `<polyline class=\"ligne-score\" pathLength=\"1\" points=\"${seg.map(pt => pt.x.toFixed(1) + \",\" + pt.y.toFixed(1)).join(\" \")}\"></polyline>`\n  ).join(\"\");\n  const cercles = points.map(pt => {\n    const statut = pt.l.statut === \"termine\" ? \"terminé\"\n      : pt.l.statut === \"en_cours\" ? \"en cours\" : \"à venir\";\n    const titre = `Tome ${pt.l.collection.numero} · ${pt.l.titre} · ` +\n      (pt.l.note != null ? pt.l.note + \" / 10\" : statut);\n    if(pt.l.note == null)\n      return `<circle class=\"point-vide ${pt.l.statut}\" cx=\"${pt.x.toFixed(1)}\" cy=\"${bas}\" r=\"3.6\"><title>${echapper(titre)}</title></circle>`;\n    if(pt === premierNote || pt === dernierNote)\n      return `<circle class=\"point-bout ${pt.l.statut}\" cx=\"${pt.x.toFixed(1)}\" cy=\"${pt.y.toFixed(1)}\" r=\"11\"><title>${echapper(titre)}</title></circle>` +\n        `<text class=\"score-bout\" x=\"${pt.x.toFixed(1)}\" y=\"${(pt.y + 3.6).toFixed(1)}\">${pt.l.note}</text>`;\n    return `<circle class=\"point-score ${pt.l.statut}\" cx=\"${pt.x.toFixed(1)}\" cy=\"${pt.y.toFixed(1)}\" r=\"4\"><title>${echapper(titre)}</title></circle>`;\n  }).join(\"\");\n  const cleAnimation = \"collection:\" + nomCollection;\n  const dejaVue = lignesVues.has(cleAnimation) || MOUVEMENT_REDUIT.matches;\n  return `<svg class=\"collection-graphique${dejaVue ? \" visible\" : \"\"}\" data-cle-animation=\"${echapper(cleAnimation)}\" style=\"--trace-collection:${dejaVue ? 0 : 1};--delai-points:${dejaVue ? 0 : 180}ms\" viewBox=\"0 0 ${largeur} ${hauteur}\" role=\"img\" aria-label=\"Évolution des scores des tomes\">` +\n    lignes + cercles + `</svg>`;\n}\n\n\nfunction livresTiers(liste){\n  return TIERS.map(([code, libelle]) => ({\n    code, libelle,\n    livres: liste.filter(l => l.tier === code)\n      .sort((a,b) =>\n        (a.auteurs[0] || \"\").localeCompare(b.auteurs[0] || \"\", \"fr\") ||\n        ((a.collection && a.collection.nom) || \"\")\n          .localeCompare((b.collection && b.collection.nom) || \"\", \"fr\") ||\n        ((a.collection && a.collection.numero) || 0) -\n          ((b.collection && b.collection.numero) || 0) ||\n        a.titre.localeCompare(b.titre, \"fr\")),\n  }));\n}\nfunction rendreTiers(liste){\n  const zone = document.getElementById(\"tiers-rangees\");\n  if(!zone) return;\n  const groupes = livresTiers(liste);\n  zone.innerHTML = groupes.map(g =>\n    `<section class=\"tier-strate tier-${g.code.toLowerCase()}\" id=\"strate-${g.code}\" aria-label=\"Tier ${g.code}, ${echapper(g.libelle)}\">` +\n    `<span class=\"tier-fantome\" aria-hidden=\"true\">${g.code}</span>` +\n    `<div class=\"tier-entete\"><span class=\"tier-lettre\">${g.code}</span>` +\n    `<span class=\"tier-libelle\">${echapper(g.libelle)}</span></div>` +\n    `<div class=\"tier-livres\">` +\n    (g.livres.length ? g.livres.map(l =>\n      `<button type=\"button\" class=\"tier-livre\" data-fichier=\"${echapper(l.fichier)}\" aria-label=\"Ouvrir ${echapper(l.titre)}${recoDe(l) ? \", \" + LIBELLE_RECO[recoDe(l)] : \"\"}\">` +\n      (recoDe(l) ? `<span class=\"tier-reco${recoDe(l) === \"fans\" ? \" fans\" : \"\"}\" aria-hidden=\"true\">${LIBELLE_RECO[recoDe(l)]}</span>` : \"\") +\n      `<span class=\"tier-couverture\">` +\n      (l.couverture ? `<img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"\" loading=\"lazy\">`\n                    : `<span class=\"couverture-vide\" aria-hidden=\"true\"></span>`) +\n      `</span></button>`).join(\"\")\n      : \"\") +\n    `</div></section>`).join(\"\");\n}\nfunction markdownTiers(liste){\n  const lignes = [];\n  for(const g of livresTiers(liste)){\n    lignes.push(\"## \" + g.code + \" · \" + g.libelle, \"\");\n    for(const l of g.livres)\n      lignes.push(\"- \" + l.titre + \" (\" + l.auteurs.join(\", \") + \")\");\n    lignes.push(\"\");\n  }\n  return lignes.join(\"\\n\");\n}\nfunction statutTiers(message){\n  const el = document.getElementById(\"tiers-statut\");\n  if(el) el.textContent = message;\n}\nasync function imageCouverture(l){\n  if(!l.couverture) return null;\n  const img = new Image();\n  img.src = \"data:image/jpeg;base64,\" + l.couverture;\n  try { await img.decode(); } catch(e) {\n    await new Promise((res, rej) => {\n      img.onload = res; img.onerror = rej;\n    });\n  }\n  return img;\n}\nasync function genererPngTiers(liste){\n  /* Même direction strates que la page, pensée pour Reddit :\n     pas de colonne d'étiquette, en-tête de strate lisible de loin,\n     lettre fantôme, couvertures qui rapetissent en descendant. */\n  const groupes = livresTiers(liste);\n  const largeur = 2400, marge = 56, gap = 18, entete = 0;\n  const tailles = {S:196, A:176, B:160, C:146, D:134, F:134};\n  const fonds = {S:\"#26343a\", A:\"#293138\", B:\"#2b2f34\",\n                 C:\"#2d2d31\", D:\"#33282e\", F:\"#3a2430\"};\n  const accents = {S:\"#45d6d0\", A:\"#45d6d0\", B:\"#aeb8c0\",\n                   C:\"#aeb8c0\", D:\"#e58aa8\", F:\"#e58aa8\"};\n  let hauteur = entete + marge;\n  const plans = groupes.map(g => {\n    const cw = tailles[g.code], ch = Math.round(cw * 1.5);\n    const parRangee = Math.max(1, Math.floor(\n      (largeur - 2*marge - 40 + gap) / (cw + gap)));\n    const rangees = Math.max(1, Math.ceil(g.livres.length / parRangee));\n    const h = 118 + rangees * (ch + gap) + 26;\n    const plan = {...g, y: hauteur, h, cw, ch, parRangee};\n    hauteur += h + 26;\n    return plan;\n  });\n  hauteur += marge - 26;\n  const canvas = document.createElement(\"canvas\");\n  canvas.width = largeur; canvas.height = hauteur;\n  const ctx = canvas.getContext(\"2d\");\n  const police = \"-apple-system, Helvetica, Arial, sans-serif\";\n  ctx.fillStyle = \"#232629\"; ctx.fillRect(0, 0, largeur, hauteur);\n  for(const plan of plans){\n    ctx.save();\n    ctx.beginPath();\n    ctx.roundRect(marge, plan.y, largeur - 2*marge, plan.h, 44);\n    ctx.clip();\n    ctx.fillStyle = fonds[plan.code];\n    ctx.fillRect(marge, plan.y, largeur - 2*marge, plan.h);\n    ctx.fillStyle = accents[plan.code];\n    ctx.fillRect(marge, plan.y, 10, plan.h);\n    ctx.fillStyle = \"rgba(236,239,241,0.055)\";\n    ctx.font = \"950 430px \" + police;\n    ctx.textAlign = \"right\";\n    ctx.fillText(plan.code, largeur - marge + 24, plan.y + 330);\n    ctx.textAlign = \"left\";\n    ctx.fillStyle = accents[plan.code];\n    ctx.font = \"950 104px \" + police;\n    ctx.fillText(plan.code, marge + 44, plan.y + 108);\n    ctx.fillStyle = \"#eceff1\";\n    ctx.font = \"850 42px \" + police;\n    ctx.fillText(plan.libelle.toUpperCase(),\n      marge + 44 + ctx.measureText(plan.code).width + 90, plan.y + 96);\n    ctx.textAlign = \"left\";\n    for(let i = 0; i < plan.livres.length; i++){\n      const l = plan.livres[i];\n      const x = marge + 44 + (i % plan.parRangee) * (plan.cw + gap);\n      const y = plan.y + 132 +\n        Math.floor(i / plan.parRangee) * (plan.ch + gap);\n      const img = await imageCouverture(l).catch(() => null);\n      ctx.save();\n      ctx.beginPath(); ctx.roundRect(x, y, plan.cw, plan.ch, 14);\n      ctx.clip();\n      if(img){\n        const echelle = Math.max(plan.cw / img.naturalWidth,\n                                 plan.ch / img.naturalHeight);\n        const sw = plan.cw / echelle, sh = plan.ch / echelle;\n        ctx.drawImage(img, (img.naturalWidth - sw)/2,\n          (img.naturalHeight - sh)/2, sw, sh, x, y, plan.cw, plan.ch);\n      } else {\n        ctx.fillStyle = \"#343a40\"; ctx.fillRect(x, y, plan.cw, plan.ch);\n        ctx.fillStyle = \"#eceff1\";\n        ctx.font = \"700 26px \" + police;\n        const mots = l.titre.split(\" \");\n        let ligne = \"\", ly = y + 48;\n        for(const mot of mots){\n          if((ligne + \" \" + mot).length > 13){\n            ctx.fillText(ligne, x + 12, ly); ly += 34; ligne = mot;\n            if(ly > y + plan.ch - 14) break;\n          } else ligne = ligne ? ligne + \" \" + mot : mot;\n        }\n        if(ligne && ly <= y + plan.ch - 14)\n          ctx.fillText(ligne, x + 12, ly);\n      }\n      ctx.restore();\n      if(recoDe(l)){\n        const fans = recoDe(l) === \"fans\";\n        /* Une seule ligne comme le tier S de la page, texte\n           réduit au besoin pour tenir dans la couverture. */\n        const texteReco = fans ? \"Fans du genre\" : \"Grand public\";\n        let taille = 26;\n        ctx.font = \"800 \" + taille + \"px \" + police;\n        const dispo = plan.cw - 40;\n        const largeurTexte = ctx.measureText(texteReco).width;\n        if(largeurTexte > dispo){\n          taille = Math.max(14, Math.floor(taille * dispo / largeurTexte));\n          ctx.font = \"800 \" + taille + \"px \" + police;\n        }\n        const lw = ctx.measureText(texteReco).width + 24;\n        const lh = Math.round(taille * 1.7);\n        ctx.fillStyle = fans ? \"rgba(16,74,72,.92)\" : \"rgba(90,32,52,.92)\";\n        ctx.beginPath();\n        ctx.roundRect(x + 8, y + 8, lw, lh, 14);\n        ctx.fill();\n        ctx.strokeStyle = fans ? \"rgba(69,214,208,.6)\" : \"rgba(229,138,168,.6)\";\n        ctx.lineWidth = 2; ctx.stroke();\n        ctx.fillStyle = fans ? \"#a7f0ec\" : \"#f2bfd1\";\n        ctx.fillText(texteReco, x + 20, y + 8 + taille + 5);\n      }\n    }\n\n    ctx.restore();\n  }\n  return new Promise((res, rej) =>\n    canvas.toBlob(b => b ? res(b) : rej(new Error(\"PNG impossible\")),\n      \"image/png\"));\n}\nasync function exporterTiersPng(){\n  const bouton = document.getElementById(\"exporter-tiers-png\");\n  if(bouton) bouton.disabled = true;\n  statutTiers(\"Génération de l'image…\");\n  try {\n    const blob = await genererPngTiers(filtres());\n    const nom = \"tier-list-lectures.png\";\n    if(document.body.classList.contains(\"pont-actif\")){\n      /* Partage côté plugin, dans le document principal\n         d'Obsidian : l'iframe sandboxée n'a pas droit au\n         Web Share, et le geste doit être frais. Le plugin\n         ouvre une modale, deuxième toucher pour partager. */\n      const buf = await blob.arrayBuffer();\n      window.parent.postMessage(\n        {type:\"explorateur:export-tierlist\", nom, buf,\n         markdown: markdownTiers(filtres())}, \"*\", [buf]);\n      statutTiers(\"Image prête, choisis où l'envoyer.\");\n    } else {\n      const fichier = new File([blob], nom, {type:\"image/png\"});\n      if(navigator.canShare && navigator.canShare({files:[fichier]})){\n        await navigator.share({files:[fichier]});\n        statutTiers(\"Image partagée.\");\n      } else {\n        const url = URL.createObjectURL(blob);\n        const a = document.createElement(\"a\");\n        a.href = url; a.download = nom; a.click();\n        setTimeout(() => URL.revokeObjectURL(url), 4000);\n        statutTiers(\"Image téléchargée : \" + nom);\n      }\n    }\n  } catch(e) {\n    statutTiers(e && e.name === \"AbortError\"\n      ? \"Partage annulé.\" : \"Export impossible pour le moment.\");\n  } finally {\n    if(bouton) bouton.disabled = false;\n  }\n}\nasync function exporterTiersMd(){\n  const texte = markdownTiers(filtres());\n  try {\n    if(navigator.share){\n      await navigator.share({title:\"Tier list de lectures\", text:texte});\n      statutTiers(\"Texte partagé.\");\n      return;\n    }\n    throw new Error(\"sans partage\");\n  } catch(e) {\n    if(e && e.name === \"AbortError\"){\n      statutTiers(\"Partage annulé.\"); return;\n    }\n  }\n  try {\n    await navigator.clipboard.writeText(texte);\n    statutTiers(\"Texte copié, prêt à coller.\");\n  } catch(e) {\n    const url = URL.createObjectURL(\n      new Blob([texte], {type:\"text/markdown\"}));\n    const a = document.createElement(\"a\");\n    a.href = url; a.download = \"tier-list-lectures.md\"; a.click();\n    setTimeout(() => URL.revokeObjectURL(url), 4000);\n    statutTiers(\"Texte téléchargé : tier-list-lectures.md\");\n  }\n}\n\nfunction rendreCollections(liste){\n  const groupes = new Map();\n  for(const l of liste){\n    if(!l.collection) continue;\n    if(!groupes.has(l.collection.nom)) groupes.set(l.collection.nom, []);\n    groupes.get(l.collection.nom).push(l);\n  }\n  const collections = [...groupes.entries()].map(([nom, livres]) => {\n    const ordonnes = [...livres].sort((a,b) =>\n      a.collection.numero - b.collection.numero || a.titre.localeCompare(b.titre, \"fr\"));\n    const notes = ordonnes.filter(l => l.note != null).map(l => l.note);\n    const debuts = ordonnes.map(l => l.debut).filter(Boolean).sort();\n    const fins = ordonnes.map(l => l.fin).filter(Boolean).sort();\n    return {nom, livres:ordonnes,\n      termines:ordonnes.filter(l => l.statut === \"termine\").length,\n      score:notes.length ? moyenne(notes) : null,\n      premierDebut:debuts[0] || null,\n      derniereFin:fins.length ? fins[fins.length - 1] : null};\n  }).sort((a,b) => b.termines - a.termines || b.livres.length - a.livres.length ||\n                   a.nom.localeCompare(b.nom, \"fr\"));\n  document.getElementById(\"collections-compte\").textContent =\n    collections.length + (collections.length > 1 ? \" collections\" : \" collection\");\n  if(!collections.length){\n    document.getElementById(\"collections\").innerHTML =\n      `<div class=\"vide\">Aucune collection dans la sélection.</div>`;\n    return;\n  }\n  document.getElementById(\"collections\").innerHTML = collections.map(c => {\n    const couvertures = c.livres.map(l => {\n      const image = l.couverture\n        ? `<img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"\" loading=\"lazy\">`\n        : `<span class=\"couverture-vide\" aria-hidden=\"true\"></span>`;\n      return `<span class=\"collection-tome\">` +\n        `<button class=\"collection-couverture ${l.statut}\" data-fichier=\"${echapper(l.fichier)}\" ` +\n        `aria-label=\"Ouvrir ${echapper(l.titre)}, tome ${l.collection.numero}, ${l.statut === \"termine\" ? \"terminé\" : l.statut === \"en_cours\" ? \"en cours\" : \"à venir\"}\">` +\n        image + `</button><span class=\"collection-numero\">${l.collection.numero}</span></span>`;\n    }).join(\"\");\n    const debut = c.premierDebut ? dateFr(c.premierDebut) : \"Pas encore commencé\";\n    const fin = c.derniereFin ? dateFr(c.derniereFin)\n      : c.livres.some(l => l.statut === \"en_cours\") ? \"En cours\" : \"À venir\";\n    return `<article class=\"collection-carte\">\n      <div class=\"collection-tete\">\n        <div><h3 title=\"${echapper(c.nom)}\">${echapper(c.nom)}</h3></div>\n        ${c.score != null ? `<span class=\"collection-score${c.score >= 9.95 ? \" dix\" : \"\"}\" aria-label=\"Score moyen ${decimal(c.score)} sur 10\">${decimal(c.score)}</span>` : \"\"}\n      </div>\n      <div class=\"collection-couvertures\" aria-label=\"Tomes de ${echapper(c.nom)}\">${couvertures}</div>\n      <div class=\"collection-tendance\">\n        <div class=\"collection-dates\">\n          <span>Début <b>${echapper(debut)}</b></span>\n          <span class=\"fleche\" aria-hidden=\"true\">${ICONES.flecheDroite}</span>\n          <span class=\"fin\">Fin <b>${echapper(fin)}</b></span>\n        </div>\n        ${graphiqueTendanceCollection(c.livres, c.nom)}\n      </div>\n      <div class=\"collection-pied\">\n        <button class=\"collection-voir\" data-filtrer-serie=\"${echapper(c.nom)}\">Voir les livres ${ICONES.chevronDroit}</button>\n      </div>\n    </article>`;\n  }).join(\"\");\n  preparerAnimationsLignes();\n}\n\nlet retroDiapos = [];\nlet retroIndex = 0;\nlet retroDeclencheur = null;\nfunction couvertureRetro(l, classe = \"\", index = 0){\n  if(!l) return \"\";\n  const image = l.couverture\n    ? `<img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"Couverture de ${echapper(l.titre)}\">`\n    : `<span class=\"couverture-vide\" aria-hidden=\"true\"></span>`;\n  return `<button class=\"${classe}\" style=\"--i:${index}\" data-fichier=\"${echapper(l.fichier)}\" aria-label=\"Ouvrir ${echapper(l.titre)}\">${image}</button>`;\n}\nfunction statsRetro(livres, cleFn){\n  const groupes = regrouper(livres, cleFn).map(([nom, membres]) => {\n    const notes = membres.filter(l => l.note != null).map(l => l.note);\n    return {nom, nombre:membres.length,\n            score:notes.length ? moyenne(notes) : null};\n  });\n  const parNombre = [...groupes].sort((a,b) =>\n    b.nombre - a.nombre || (b.score ?? -1) - (a.score ?? -1) ||\n    String(a.nom).localeCompare(String(b.nom), \"fr\"));\n  const parScore = groupes.filter(g => g.score != null).sort((a,b) =>\n    b.score - a.score || b.nombre - a.nombre ||\n    String(a.nom).localeCompare(String(b.nom), \"fr\"));\n  return {differents:groupes.length, plusLu:parNombre[0], meilleur:parScore[0],\n          parNombre, parScore};\n}\nfunction ligneStatRetro(libelle, valeur, detail, i){\n  return `<div class=\"retro-ligne\" style=\"--i:${i}\"><b>${echapper(libelle)}` +\n    (detail ? `<small>${echapper(detail)}</small>` : \"\") +\n    `</b><span>${echapper(valeur)}</span></div>`;\n}\nfunction construireRetrospective(){\n  const annees = [...new Set(LIVRES.filter(l => l.fin).map(l => l.fin.slice(0,4)))].sort();\n  const annee = annees.includes(\"2026\") ? \"2026\" : annees[annees.length - 1];\n  const livres = LIVRES.filter(l => l.fin && l.fin.startsWith(annee));\n  const avecCouverture = livres.filter(l => l.couverture);\n  const pages = livres.reduce((a,l) => a + (l.pages || 0), 0);\n  const notes = livres.filter(l => l.note != null).map(l => l.note);\n  const dix = livres.filter(l => l.note === 10);\n  const dixCouvertures = dix.filter(l => l.couverture);\n  const plusGros = [...avecCouverture].sort((a,b) => (b.pages || 0) - (a.pages || 0))[0];\n  const rapides = avecCouverture.filter(l => l.pages && duree(l) > 0)\n    .sort((a,b) => b.pages / duree(b) - a.pages / duree(a));\n  const plusRapide = rapides[0];\n  const themes = regrouper(livres, themesDe)\n    .sort((a,b) => b[1].length - a[1].length || a[0].localeCompare(b[0], \"fr\")).slice(0,4);\n  const collections = regrouper(LIVRES.filter(l => l.collection), l => [l.collection.nom])\n    .map(([nom, membres]) => [nom, membres,\n      membres.filter(l => l.statut === \"termine\").length])\n    .sort((a,b) => b[2] - a[2] || b[1].length - a[1].length).slice(0,4);\n  const genres = statsRetro(livres, l => l.categories);\n  const auteurs = statsRetro(livres, l => l.auteurs);\n  const anneesParution = statsRetro(livres, l => {\n    const a = anneePremiere(l);\n    return a == null ? [] : [a < 0 ? \"vers \" + (-a) + \" av. J.-C.\" : String(a)];\n  });\n  const decenniesParution = statsRetro(livres, l => [decennieDe(l)]);\n  const exAequoNombre = stats => stats.parNombre\n    .filter(g => g.nombre === stats.plusLu.nombre).map(g => g.nom);\n  const exAequoScore = stats => stats.parScore\n    .filter(g => Math.abs(g.score - stats.meilleur.score) < .001 &&\n                 g.nombre === stats.meilleur.nombre).map(g => g.nom);\n  const joindre = nomsBruts => {\n    const noms = [...nomsBruts].sort((a,b) =>\n      String(a).localeCompare(String(b), \"fr\", {numeric:true}));\n    return noms.length <= 2 ? noms.join(\" et \")\n      : noms.slice(0, -1).join(\", \") + \" et \" + noms[noms.length - 1];\n  };\n  const citationsAvecCouverture = CITATIONS.filter(c => {\n    const l = PAR_FICHIER.get(c.fichier);\n    return l && l.couverture;\n  });\n  const citation = citationsAvecCouverture.length\n    ? citationsAvecCouverture[\n        Math.floor(Math.random() * citationsAvecCouverture.length)] : null;\n  const livreCitation = citation ? PAR_FICHIER.get(citation.fichier) : null;\n  /* Citation très longue : réduire la taille pour qu'elle tienne\n     entière dans l'écran, sans jamais être coupée en haut ou en bas.\n     Sous 240 caractères, la taille historique est inchangée. */\n  const tailleCitation = !citation ? \"clamp(24px,6vw,38px)\"\n    : citation.texte.length > 460 ? \"clamp(17px,3.9vw,26px)\"\n    : citation.texte.length > 340 ? \"clamp(19px,4.4vw,30px)\"\n    : citation.texte.length > 240 ? \"clamp(20px,5vw,34px)\"\n    : \"clamp(24px,6vw,38px)\";\n  document.getElementById(\"retro-titre\").textContent = \"Ton année en livres · \" + annee;\n  document.getElementById(\"retro-sous\").textContent =\n    livres.length + \" livres terminés, \" + nombre(pages) + \" pages, une histoire à raconter.\";\n  const mur = [...avecCouverture]\n    .sort((a,b) => a.fin.localeCompare(b.fin) || a.titre.localeCompare(b.titre, \"fr\"));\n  retroDiapos = [\n    `<div class=\"retro-mur\">\n       <div class=\"retro-mur-couvertures\">${mur.map((l, i) => couvertureRetro(l, \"\", i)).join(\"\")}</div>\n       <div class=\"retro-mur-voile\"></div>\n       <div class=\"retro-mur-contenu\">\n         <p class=\"retro-sur\">Rétrospective ${annee}</p>\n         <h2>Ton année en <em>livres</em></h2>\n         <p class=\"retro-texte\"><b>${livres.length} livres terminés.</b> Des mondes entiers, des idées qui restent.</p>\n       </div>\n     </div>`,\n    `<p class=\"retro-sur\">Le grand total</p>\n     <div class=\"retro-grand\">${nombre(pages)}</div>\n     <h2>pages traversées</h2>\n     <p class=\"retro-texte\"><b>${nombre(pages / 365)} pages par jour</b> en moyenne. Durée médiane, <b>${nombre(mediane(livres.map(duree).filter(d => d != null)))} jours</b> par livre.</p>`,\n    `<p class=\"retro-sur\">Le niveau</p>\n     <div class=\"retro-grand\">${decimal(moyenne(notes))}</div>\n     <h2>de note moyenne</h2>\n     <p class=\"retro-texte\"><b>${dix.length} livres à 10 sur 10.</b> Souvent des livres qui comptent.</p>\n     <div class=\"retro-couvertures\">${dixCouvertures.slice(0,12).map((l, i) => couvertureRetro(l, \"\", i)).join(\"\")}</div>`,\n    `<p class=\"retro-sur\">Tes genres en ${annee}</p>\n     <h2>${genres.differents} genres différents</h2>\n     <div class=\"retro-liste\">` +\n       ligneStatRetro(\"Le plus lu\", genres.plusLu.nombre + \" livres\",\n                      genres.plusLu.nom, 0) +\n       ligneStatRetro(\"Meilleur score\", decimal(genres.meilleur.score),\n                      joindre(exAequoScore(genres)) + \" · \" +\n                      genres.meilleur.nombre + \" livre\" +\n                      (genres.meilleur.nombre > 1 ? \"s\" : \"\"), 1) +\n       ligneStatRetro(\"Aussi présents\", genres.parNombre.slice(1, 4)\n                        .map(g => g.nombre).join(\" · \") + \" livres\",\n                      genres.parNombre.slice(1, 4).map(g => g.nom).join(\", \"), 2) +\n     `</div>\n     <p class=\"retro-texte\">Un genre domine, sans fermer les autres portes.</p>`,\n    `<p class=\"retro-sur\">Tes auteurs en ${annee}</p>\n     <h2>${auteurs.differents} auteurs différents</h2>\n     <div class=\"retro-liste\">` +\n       ligneStatRetro(\"Le plus lu\", auteurs.plusLu.nombre + \" livres\",\n                      auteurs.plusLu.nom + \" · \" +\n                      decimal(auteurs.plusLu.score) + \" de moyenne\", 0) +\n       ligneStatRetro(\"Meilleur score\", decimal(auteurs.meilleur.score),\n                      joindre(exAequoScore(auteurs)) + \" · \" +\n                      auteurs.meilleur.nombre + \" livres\", 1) +\n       ligneStatRetro(\"Aussi présents\", auteurs.parNombre.slice(1, 4)\n                        .map(g => g.nombre).join(\" · \") + \" livres\",\n                      auteurs.parNombre.slice(1, 4).map(g => g.nom).join(\", \"), 2) +\n     `</div>\n     <p class=\"retro-texte\">Des fidélités, plein de nouvelles voix.</p>`,\n    `<p class=\"retro-sur\">Machine à remonter le temps</p>\n     <h2>${anneesParution.differents} années de première parution</h2>\n     <div class=\"retro-liste\">` +\n       ligneStatRetro(\"Années les plus visitées\",\n                      anneesParution.plusLu.nombre + \" livres chacune\",\n                      joindre(exAequoNombre(anneesParution)), 0) +\n       ligneStatRetro(\"Meilleur score\", decimal(anneesParution.meilleur.score),\n                      joindre(exAequoScore(anneesParution)) + \" · \" +\n                      anneesParution.meilleur.nombre + \" livres chacune\", 1) +\n       ligneStatRetro(\"Décennie la plus visitée\",\n                      decenniesParution.plusLu.nombre + \" livres\",\n                      decenniesParution.plusLu.nom + \" · \" +\n                      decimal(decenniesParution.plusLu.score) + \" de moyenne\", 2) +\n       ligneStatRetro(\"Décennie au meilleur score\",\n                      decimal(decenniesParution.meilleur.score),\n                      decenniesParution.meilleur.nom + \" · \" +\n                      decenniesParution.meilleur.nombre + \" livres\", 3) +\n     `</div>\n     <p class=\"retro-texte\">Le présent, avec de longs voyages dans le temps.</p>`,\n    `<p class=\"retro-sur\">Le monstre de l’année</p>\n     <h2>Le plus gros voyage</h2>\n     <div class=\"retro-livre\">${couvertureRetro(plusGros)}\n       <div><h3>${echapper(plusGros.titre)}</h3>\n       <p>${echapper(plusGros.auteurs.join(\", \"))}<br><b style=\"color:var(--turq-pale)\">${nombre(plusGros.pages)} pages</b> en ${duree(plusGros)} jours.</p></div>\n     </div>`,\n    `<p class=\"retro-sur\">Vitesse de croisière</p>\n     <div class=\"retro-grand\">${nombre(plusRapide.pages / duree(plusRapide))}</div>\n     <h2>pages par jour</h2>\n     <div class=\"retro-livre\">${couvertureRetro(plusRapide)}\n       <div><h3>${echapper(plusRapide.titre)}</h3>\n       <p>${nombre(plusRapide.pages)} pages en ${duree(plusRapide)} jours. Impossible à lâcher.</p></div>\n     </div>`,\n    `<p class=\"retro-sur\">Ce qui te travaille</p>\n     <h2>Tes thèmes dominants</h2>\n     <div class=\"retro-liste\">${themes.map(([nom, membres], i) =>\n       `<div class=\"retro-ligne\" style=\"--i:${i}\"><b>${echapper(nom)}</b><span>${membres.length} livres</span></div>`).join(\"\")}</div>\n     <p class=\"retro-texte\">Les mêmes questions, d’un univers à l’autre.</p>`,\n    `<p class=\"retro-sur\">Les grandes sagas</p>\n     <h2>Tes collections en chiffres</h2>\n     <div class=\"retro-liste\">${collections.map(([nom, membres, termines], i) =>\n       `<div class=\"retro-ligne\" style=\"--i:${i}\"><b>${echapper(nom)}</b><span>${termines}/${membres.length} tomes</span></div>`).join(\"\")}</div>\n     <p class=\"retro-texte\">La suite t’attend déjà.</p>`,\n    citation && livreCitation\n      ? `<p class=\"retro-sur\">Pour finir</p>\n         <h2>Une phrase qui reste</h2>\n         <p class=\"retro-texte\" style=\"font-size:${tailleCitation};color:var(--texte);max-width:24ch\">« ${echapper(citation.texte)} »</p>\n         <p class=\"retro-texte\"><b>${echapper(livreCitation.titre)}</b> · ${echapper(livreCitation.auteurs.join(\", \"))}</p>`\n      : `<p class=\"retro-sur\">Pour finir</p><h2>Et ce n’est qu’un début</h2>\n         <p class=\"retro-texte\">${LIVRES.length} livres dans ton univers, ${LIVRES.filter(l => l.statut === \"a_venir\").length} déjà en attente.</p>`,\n  ];\n}\n\nfunction appliquerMurRetro(){\n  const fenetre = document.getElementById(\"retro-fenetre\");\n  const grille = document.querySelector(\".retro-mur-couvertures\");\n  if(!fenetre || !grille) return;\n  const boutons = [...grille.querySelectorAll(\"button\")];\n  if(!boutons.length) return;\n  const rect = fenetre.getBoundingClientRect();\n  const largeur = Math.max(200, rect.width);\n  const hauteur = Math.max(300, rect.height);\n  let meilleur = null;\n  if(largeur < 700){\n    // Téléphone : 5 colonnes par 8 rangées, fond rempli à 100 %.\n    meilleur = {colonnes:5, rangees:8, nombre:40};\n  } else {\n    // iPad : grille complète qui remplit aussi tout le fond, cellules\n    // le plus près possible du format couverture 2 sur 3.\n    for(let colonnes = 5; colonnes <= 10; colonnes++){\n      for(let rangees = 4; rangees <= 8; rangees++){\n        const nombre = colonnes * rangees;\n        if(nombre > boutons.length) continue;\n        const celluleL = largeur / colonnes;\n        const celluleH = hauteur / rangees;\n        const distortion = Math.abs(Math.log((celluleL / celluleH) / (2 / 3))) +\n          Math.abs(nombre - 40) / 100;\n        if(!meilleur || distortion < meilleur.score)\n          meilleur = {colonnes, rangees, nombre, score:distortion};\n      }\n    }\n  }\n  if(!meilleur || meilleur.nombre > boutons.length) return;\n  grille.style.gridTemplateColumns = `repeat(${meilleur.colonnes}, 1fr)`;\n  grille.style.gridTemplateRows = `repeat(${meilleur.rangees}, 1fr)`;\n  grille.dataset.colonnes = String(meilleur.colonnes);\n  grille.dataset.rangees = String(meilleur.rangees);\n  // Sous-ensemble réparti sur l'année, rangées toujours complètes.\n  const choisis = new Set();\n  for(let i = 0; i < meilleur.nombre; i++)\n    choisis.add(Math.floor(i * boutons.length / meilleur.nombre));\n  let position = 0;\n  boutons.forEach((bouton, i) => {\n    const visible = choisis.has(i);\n    bouton.style.display = visible ? \"\" : \"none\";\n    bouton.style.order = visible ? String(position++) : \"\";\n    bouton.tabIndex = visible ? 0 : -1;\n  });\n}\n\nlet retroMinuteur = 0;\nlet retroDebut = 0;\nlet retroEcoule = 0;\nlet retroDuree = 5600;\nlet retroEnPause = false;\nlet retroPointeur = null;\nlet retroSupprimerClicJusqua = 0;\nlet retroAnimationChiffre = 0;\nlet retroEntreeMinuteur = 0;\n\nconst DUREES_RETRO = [6800, 6200, 7000, 8200, 8200, 9000,\n                      6200, 6600, 7200, 6600, 9000];\nfunction dureeRetro(){\n  return DUREES_RETRO[retroIndex] || 7000;\n}\nfunction rendrePisteRetro(){\n  const piste = document.getElementById(\"retro-piste\");\n  piste.innerHTML = retroDiapos.map((diapo, i) =>\n    `<section class=\"retro-diapo\" data-retro-index=\"${i}\" aria-hidden=\"true\">${diapo}</section>`\n  ).join(\"\");\n  document.getElementById(\"retro-segments\").innerHTML =\n    retroDiapos.map(() => \"<i><b></b></i>\").join(\"\");\n}\nfunction peindreSegmentsRetro(progression = null){\n  const segments = document.querySelectorAll(\"#retro-segments i\");\n  segments.forEach((segment, i) => {\n    const remplissage = segment.querySelector(\"b\");\n    let fraction = 0;\n    if(i < retroIndex) fraction = 1;\n    else if(i === retroIndex)\n      fraction = progression == null\n        ? Math.min(1, retroEcoule / retroDuree) : progression / 100;\n    segment.classList.toggle(\"passe\", i < retroIndex);\n    segment.classList.toggle(\"actif\", i === retroIndex);\n    if(remplissage)\n      remplissage.style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;\n  });\n}\nfunction positionnerPisteRetro(decalagePx = 0, instant = false){\n  const piste = document.getElementById(\"retro-piste\");\n  if(!piste) return;\n  if(instant || MOUVEMENT_REDUIT.matches){\n    piste.classList.add(\"sans-transition\");\n    piste.style.transform =\n      `translate3d(calc(${-retroIndex * 100}% + ${decalagePx}px), 0, 0)`;\n    void piste.offsetWidth;\n    piste.classList.remove(\"sans-transition\");\n    return;\n  }\n  // Retirer sans-transition et forcer un reflow avant de changer le\n  // transform, sinon certains navigateurs sautent directement à la\n  // place finale sans transition.\n  piste.classList.remove(\"sans-transition\");\n  void piste.offsetWidth;\n  piste.style.transform =\n    `translate3d(calc(${-retroIndex * 100}% + ${decalagePx}px), 0, 0)`;\n}\nfunction animerChiffreRetro(diapo){\n  cancelAnimationFrame(retroAnimationChiffre);\n  const element = diapo ? diapo.querySelector(\".retro-grand\") : null;\n  if(!element) return;\n  if(!element.dataset.valeurFinale)\n    element.dataset.valeurFinale = element.textContent.trim();\n  const texteFinal = element.dataset.valeurFinale;\n  const correspondance = texteFinal.match(/^([0-9][0-9\\s]*(?:,[0-9]+)?)$/);\n  if(!correspondance || MOUVEMENT_REDUIT.matches){\n    element.textContent = texteFinal;\n    return;\n  }\n  const cible = Number(correspondance[1].replace(/\\s/g, \"\").replace(\",\", \".\"));\n  const decimales = correspondance[1].includes(\",\");\n  const debut = performance.now();\n  const dureeAnimation = 920;\n  const pas = maintenant => {\n    const t = Math.min(1, (maintenant - debut) / dureeAnimation);\n    const adouci = 1 - Math.pow(1 - t, 4);\n    const valeur = cible * adouci;\n    element.textContent = t === 1 ? texteFinal\n      : decimales ? decimal(valeur) : nombre(valeur);\n    if(t < 1) retroAnimationChiffre = requestAnimationFrame(pas);\n  };\n  element.textContent = decimales ? decimal(0) : nombre(0);\n  retroAnimationChiffre = requestAnimationFrame(pas);\n}\nfunction arreterMinuteurRetro(){\n  cancelAnimationFrame(retroMinuteur);\n  retroMinuteur = 0;\n}\nfunction pasMinuteurRetro(maintenant){\n  if(retroEnPause || !document.getElementById(\"retrospective\").classList.contains(\"ouvert\"))\n    return;\n  retroEcoule = Math.min(retroDuree, retroEcoule + maintenant - retroDebut);\n  retroDebut = maintenant;\n  peindreSegmentsRetro();\n  if(retroEcoule >= retroDuree){\n    if(retroIndex >= retroDiapos.length - 1) fermerRetrospective();\n    else allerRetro(retroIndex + 1, 1);\n    return;\n  }\n  retroMinuteur = requestAnimationFrame(pasMinuteurRetro);\n}\nfunction demarrerMinuteurRetro(reprendre = false){\n  arreterMinuteurRetro();\n  if(MOUVEMENT_REDUIT.matches){\n    peindreSegmentsRetro(retroIndex === retroDiapos.length - 1 ? 100 : 0);\n    return;\n  }\n  if(!reprendre) retroEcoule = 0;\n  retroDuree = dureeRetro();\n  retroEnPause = false;\n  retroDebut = performance.now();\n  peindreSegmentsRetro();\n  retroMinuteur = requestAnimationFrame(pasMinuteurRetro);\n}\nfunction mettreRetroEnPause(){\n  if(MOUVEMENT_REDUIT.matches || retroEnPause) return;\n  retroEnPause = true;\n  arreterMinuteurRetro();\n  peindreSegmentsRetro();\n}\nfunction reprendreRetro(){\n  if(MOUVEMENT_REDUIT.matches ||\n     !document.getElementById(\"retrospective\").classList.contains(\"ouvert\")) return;\n  demarrerMinuteurRetro(true);\n}\nfunction afficherRetro(direction = 1, instant = false){\n  const diapos = [...document.querySelectorAll(\".retro-diapo\")];\n  if(diapos.length !== retroDiapos.length) rendrePisteRetro();\n  document.querySelectorAll(\".retro-diapo\").forEach((diapo, i) => {\n    const active = i === retroIndex;\n    diapo.classList.toggle(\"active\", active);\n    diapo.setAttribute(\"aria-hidden\", active ? \"false\" : \"true\");\n    diapo.querySelectorAll(\"button\").forEach(bouton => {\n      bouton.tabIndex = active && bouton.style.display !== \"none\" ? 0 : -1;\n    });\n  });\n  positionnerPisteRetro(0, instant);\n  retroEcoule = 0;\n  retroDuree = dureeRetro();\n  peindreSegmentsRetro(MOUVEMENT_REDUIT.matches ? 0 : null);\n  // La cascade d'entrée et le comptage du chiffre partent dans la même\n  // frame que le glissement, pour que l'écran arrive directement dans\n  // la transition. Les lancer après l'arrivée affichait d'abord la\n  // page pleine et le chiffre final, puis l'opacité tombait à 38 %\n  // et le chiffre repartait de zéro : le flash.\n  clearTimeout(retroEntreeMinuteur);\n  const diapoActive = document.querySelector(\".retro-diapo.active\");\n  document.querySelectorAll(\".retro-diapo\").forEach(d => {\n    d.classList.remove(\"pre-entree\");\n    d.classList.toggle(\"entree\", d === diapoActive);\n  });\n  animerChiffreRetro(diapoActive);\n  document.getElementById(\"retro-aide\").innerHTML = MOUVEMENT_REDUIT.matches\n    ? \"<span>Glisser</span> ou toucher les côtés pour naviguer\"\n    : \"<span>Glisser</span> ou toucher les côtés · maintenir pour mettre en pause\";\n}\nfunction allerRetro(index, direction = 1){\n  const cible = Math.max(0, Math.min(retroDiapos.length - 1, index));\n  if(cible === retroIndex){\n    positionnerPisteRetro(0);\n    demarrerMinuteurRetro();\n    return;\n  }\n  retroIndex = cible;\n  afficherRetro(direction);\n  demarrerMinuteurRetro();\n}\nfunction avancerRetro(){\n  if(retroIndex >= retroDiapos.length - 1) fermerRetrospective();\n  else allerRetro(retroIndex + 1, 1);\n}\nfunction reculerRetro(){\n  if(retroIndex > 0) allerRetro(retroIndex - 1, -1);\n  else {\n    positionnerPisteRetro(0);\n    demarrerMinuteurRetro();\n  }\n}\nfunction ouvrirRetrospective(){\n  construireRetrospective();\n  retroIndex = 0;\n  retroDeclencheur = document.activeElement;\n  rendrePisteRetro();\n  const overlay = document.getElementById(\"retrospective\");\n  overlay.classList.add(\"ouvert\");\n  overlay.setAttribute(\"aria-hidden\", \"false\");\n  document.body.style.overflow = \"hidden\";\n  appliquerMurRetro();\n  afficherRetro(1, true);\n  demarrerMinuteurRetro();\n  document.getElementById(\"retro-scene\").focus({preventScroll:true});\n}\nfunction fermerRetrospective(){\n  const overlay = document.getElementById(\"retrospective\");\n  if(!overlay.classList.contains(\"ouvert\")) return;\n  arreterMinuteurRetro();\n  clearTimeout(retroEntreeMinuteur);\n  cancelAnimationFrame(retroAnimationChiffre);\n  retroEnPause = false;\n  retroPointeur = null;\n  overlay.classList.remove(\"ouvert\");\n  overlay.setAttribute(\"aria-hidden\", \"true\");\n  if(!document.getElementById(\"detail\").classList.contains(\"ouvert\"))\n    document.body.style.overflow = \"\";\n  if(retroDeclencheur && document.contains(retroDeclencheur))\n    retroDeclencheur.focus({preventScroll:true});\n}\n\nfunction preArmerRetro(){\n  if(MOUVEMENT_REDUIT.matches) return;\n  document.querySelectorAll(\".retro-diapo\").forEach((diapo, i) => {\n    if(Math.abs(i - retroIndex) !== 1) return;\n    diapo.classList.add(\"pre-entree\");\n    const grand = diapo.querySelector(\".retro-grand\");\n    if(grand){\n      if(!grand.dataset.valeurFinale)\n        grand.dataset.valeurFinale = grand.textContent.trim();\n      grand.textContent = grand.dataset.valeurFinale.includes(\",\")\n        ? decimal(0) : nombre(0);\n    }\n  });\n}\nfunction desArmerRetro(){\n  document.querySelectorAll(\".retro-diapo.pre-entree\").forEach(diapo => {\n    diapo.classList.remove(\"pre-entree\");\n    const grand = diapo.querySelector(\".retro-grand\");\n    if(grand && grand.dataset.valeurFinale)\n      grand.textContent = grand.dataset.valeurFinale;\n  });\n}\nfunction installerGestesRetro(){\n  const scene = document.querySelector(\".retro-scene\");\n  scene.addEventListener(\"pointerdown\", e => {\n    if(e.target.closest(\"#retro-fermer\")) return;\n    clearTimeout(retroEntreeMinuteur);\n    preArmerRetro();\n    const piste = document.getElementById(\"retro-piste\");\n    const fenetre = document.getElementById(\"retro-fenetre\");\n    const matrice = new DOMMatrixReadOnly(getComputedStyle(piste).transform);\n    const largeurFenetre = fenetre.getBoundingClientRect().width || 1;\n    // Décalage de base : si une transition était en cours, la piste reste\n    // exactement où le doigt l'attrape au lieu de sauter à sa cible.\n    const base = matrice.m41 + retroIndex * largeurFenetre;\n    piste.classList.add(\"sans-transition\");\n    piste.style.transform =\n      `translate3d(calc(${-retroIndex * 100}% + ${base}px), 0, 0)`;\n    retroPointeur = {id:e.pointerId, x:e.clientX, y:e.clientY,\n                     dernierX:e.clientX, dernierTemps:performance.now(),\n                     vitesse:0, glissement:false, base,\n                     debut:performance.now(),\n                     bouton:e.target.closest(\"button\")};\n    mettreRetroEnPause();\n  });\n  scene.addEventListener(\"pointermove\", e => {\n    if(!retroPointeur || retroPointeur.id !== e.pointerId) return;\n    const maintenant = performance.now();\n    const dx = e.clientX - retroPointeur.x;\n    const dy = e.clientY - retroPointeur.y;\n    const dt = Math.max(1, maintenant - retroPointeur.dernierTemps);\n    retroPointeur.vitesse =\n      .72 * retroPointeur.vitesse +\n      .28 * ((e.clientX - retroPointeur.dernierX) / dt);\n    retroPointeur.dernierX = e.clientX;\n    retroPointeur.dernierTemps = maintenant;\n    if(!retroPointeur.glissement &&\n       Math.abs(dx) > 9 && Math.abs(dx) > Math.abs(dy) * 1.15)\n      retroPointeur.glissement = true;\n    if(!retroPointeur.glissement) return;\n    let decalage = retroPointeur.base + dx;\n    if((retroIndex === 0 && decalage > 0) ||\n       (retroIndex === retroDiapos.length - 1 && decalage < 0))\n      decalage = retroPointeur.base + dx * .34;\n    const piste = document.getElementById(\"retro-piste\");\n    piste.classList.add(\"sans-transition\");\n    piste.style.transform =\n      `translate3d(calc(${-retroIndex * 100}% + ${decalage}px), 0, 0)`;\n  });\n  const terminerPointeur = e => {\n    if(!retroPointeur || retroPointeur.id !== e.pointerId) return;\n    const pointeur = retroPointeur;\n    retroPointeur = null;\n    const dx = e.clientX - pointeur.x;\n    const dy = e.clientY - pointeur.y;\n    const dureeTouche = performance.now() - pointeur.debut;\n    const largeur = scene.getBoundingClientRect().width;\n    const seuil = Math.min(92, Math.max(46, largeur * .16));\n    const balayage = pointeur.glissement &&\n      (Math.abs(dx) >= seuil || Math.abs(pointeur.vitesse) >= .45) &&\n      Math.abs(dx) > Math.abs(dy) * 1.1;\n    if(balayage){\n      retroSupprimerClicJusqua = Date.now() + 650;\n      const direction = dx !== 0 ? dx : pointeur.vitesse;\n      if(direction < 0) avancerRetro();\n      else reculerRetro();\n    } else if(pointeur.glissement){\n      retroSupprimerClicJusqua = Date.now() + 350;\n      desArmerRetro();\n      positionnerPisteRetro(0);\n      reprendreRetro();\n    } else if(dureeTouche < 320 && Math.abs(dx) < 18 && Math.abs(dy) < 18){\n      if(pointeur.bouton){\n        reprendreRetro();\n      } else {\n        const rect = scene.getBoundingClientRect();\n        if(e.clientX < rect.left + rect.width * .34) reculerRetro();\n        else avancerRetro();\n      }\n    } else {\n      reprendreRetro();\n    }\n  };\n  scene.addEventListener(\"pointerup\", terminerPointeur);\n  scene.addEventListener(\"pointercancel\", e => {\n    if(!retroPointeur || retroPointeur.id !== e.pointerId) return;\n    retroPointeur = null;\n    desArmerRetro();\n    positionnerPisteRetro(0);\n    reprendreRetro();\n  });\n  window.addEventListener(\"resize\", () => {\n    if(document.getElementById(\"retrospective\").classList.contains(\"ouvert\"))\n      appliquerMurRetro();\n  });\n  document.addEventListener(\"visibilitychange\", () => {\n    if(!document.getElementById(\"retrospective\").classList.contains(\"ouvert\")) return;\n    if(document.hidden) mettreRetroEnPause();\n    else reprendreRetro();\n  });\n}\n\nfunction trier(liste){\n  const t = [...liste];\n  const date = l => l.fin || l.debut || \"\";\n  switch(etat.tri){\n    case \"fin-asc\": t.sort((a,b) => date(a).localeCompare(date(b)) || a.titre.localeCompare(b.titre,\"fr\")); break;\n    case \"note-desc\": t.sort((a,b) => (b.note ?? -1) - (a.note ?? -1) || date(b).localeCompare(date(a))); break;\n    case \"titre\": t.sort((a,b) => a.titre.localeCompare(b.titre,\"fr\")); break;\n    case \"duree-asc\": t.sort((a,b) => (duree(a) ?? 1e9) - (duree(b) ?? 1e9)); break;\n    case \"pages-desc\": t.sort((a,b) => (b.pages ?? -1) - (a.pages ?? -1)); break;\n    default: t.sort((a,b) => date(b).localeCompare(date(a)) || a.titre.localeCompare(b.titre,\"fr\"));\n  }\n  return t;\n}\n\n/* Onglet En cours : lectures commencées, réservations du fichier\n   pipeline.json passé par le plugin ou le générateur, puis livres\n   à venir des notes hors pipeline. Validation tolérante partout. */\nfunction normaliserCleLivre(texte){\n  return String(texte == null ? \"\" : texte).normalize(\"NFKD\")\n    .replace(/[\\u0300-\\u036f]/g, \"\").replace(/œ/gi, \"oe\").replace(/æ/gi, \"ae\")\n    .toLowerCase().replace(/[^a-z0-9]+/g, \" \").trim();\n}\nfunction nomFamille(nom){\n  const mots = normaliserCleLivre(nom).split(\" \").filter(Boolean);\n  return mots.length ? mots[mots.length - 1] : \"\";\n}\nfunction pipelineValide(brut){\n  if(!brut || typeof brut !== \"object\" || !Array.isArray(brut.reservations))\n    return null;\n  const texte = v => (typeof v === \"string\" && v.trim()) ? v.trim() : null;\n  const reservations = [];\n  for(const r of brut.reservations){\n    if(!r || typeof r !== \"object\" || !texte(r.title)) continue;\n    const position = Number.isInteger(r.position) && r.position > 0\n      ? r.position : null;\n    reservations.push({title:texte(r.title), author:texte(r.author),\n      platform:texte(r.platform), position,\n      max_date:texte(r.max_date), best_guess:texte(r.best_guess),\n      reading_window:texte(r.reading_window), note:texte(r.note)});\n  }\n  const cleTri = r => {\n    const iso = [r.best_guess, r.max_date].find(v =>\n      v && /^\\d{4}-\\d{2}-\\d{2}/.test(v));\n    return iso ? iso.slice(0, 10) : \"9999-12-31\";\n  };\n  reservations.sort((a, b) => cleTri(a).localeCompare(cleTri(b)));\n  return {updated:texte(brut.updated), reservations};\n}\nfunction formatLivre(l){\n  const brut = normaliserCleLivre(l.source);\n  if(!brut) return \"\";\n  if(brut.includes(\"audio\")) return \"Audio\";\n  if(brut.includes(\"papier\")) return \"Papier\";\n  if(brut.includes(\"numerique\") || brut.includes(\"ebook\") ||\n     brut.includes(\"epub\")) return \"Numérique\";\n  return l.source.charAt(0).toUpperCase() + l.source.slice(1);\n}\nfunction carteNoteEncours(l, index, hautTexte, basTexte){\n  const couverture = l.couverture\n    ? `<span class=\"couverture\"><img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"\" loading=\"lazy\"></span>`\n    : `<span class=\"couverture\"><span class=\"couverture-vide\" aria-hidden=\"true\"></span></span>`;\n  return `<li style=\"--i:${Math.min(index, 18)}\">` +\n    `<button class=\"livre livre-encours\" data-fichier=\"${echapper(l.fichier)}\" aria-label=\"Ouvrir ${echapper(l.titre)}\">` +\n    couverture +\n    `<span class=\"livre-corps\"><span class=\"titre\">${echapper(l.titre)}</span>` +\n    `<span class=\"auteur\">${echapper(l.auteurs.join(\", \"))}</span>` +\n    (hautTexte ? `<span class=\"format-liste\">${echapper(hautTexte)}</span>` : \"\") +\n    `<span class=\"collection-liste\">${echapper(basTexte)}</span></span>` +\n    `</button></li>`;\n}\nfunction carteAjoutEncours(){\n  return `<li style=\"--i:0\"><button class=\"livre livre-encours ajout-carte\" ` +\n    `id=\"ajout-ouvrir\" type=\"button\" aria-label=\"Ajouter un livre\">` +\n    `<span class=\"ajout-plus\" aria-hidden=\"true\"><svg viewBox=\"0 0 24 24\" ` +\n    `fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" ` +\n    `stroke-linecap=\"round\"><path d=\"M12 5v14M5 12h14\"/></svg></span>` +\n    `<span class=\"livre-corps\"><span class=\"titre\">Ajouter un livre</span>` +\n    `<span class=\"auteur\">Par ISBN ou par titre</span>` +\n    `<span class=\"collection-liste\"></span></span></button></li>`;\n}\nfunction rendreEnCours(){\n  const zone = document.getElementById(\"vue-encours\");\n  if(!zone) return;\n  const enCours = LIVRES.filter(l => l.statut === \"en_cours\")\n    .sort((a, b) => String(b.debut || \"\").localeCompare(String(a.debut || \"\")));\n  document.getElementById(\"encours-compte\").textContent =\n    enCours.length ? enCours.length + (enCours.length > 1 ? \" livres\" : \" livre\") : \"\";\n  document.getElementById(\"encours-liste\").innerHTML = enCours.length\n    ? enCours.map((l, i) => carteNoteEncours(l, i, formatLivre(l),\n        l.debut ? \"Commencé le \" + dateFr(l.debut) : \"\")).join(\"\")\n    : `<li class=\"vide\">Aucune lecture en cours dans tes notes.</li>`;\n\n  const pipeline = pipelineValide(PIPELINE);\n  const maj = document.getElementById(\"pipeline-maj\");\n  const compte = document.getElementById(\"pipeline-compte\");\n  const zonePipeline = document.getElementById(\"pipeline-zone\");\n  /* Note correspondante par titre ou titre original, auteur en\n     renfort : donne la couverture et le clic vers la fiche. */\n  const parCle = new Map();\n  for(const l of LIVRES){\n    for(const t of [l.titre, l.titreOriginal].filter(Boolean)){\n      const cle = normaliserCleLivre(t);\n      if(!parCle.has(cle)) parCle.set(cle, l);\n      parCle.set(cle + \"|\" + nomFamille(l.auteurs[0] || \"\"), l);\n    }\n  }\n  const noteDe = r => parCle.get(\n      normaliserCleLivre(r.title) + \"|\" + nomFamille(r.author)) ||\n    parCle.get(normaliserCleLivre(r.title)) || null;\n  if(!pipeline){\n    maj.textContent = \"\";\n    compte.textContent = \"\";\n    zonePipeline.innerHTML =\n      `<p class=\"pipeline-absent\">Aucune réservation suivie pour le moment.</p>`;\n  } else {\n    maj.textContent = pipeline.updated\n      ? \"Vérifiées le \" + dateFr(pipeline.updated) : \"\";\n    compte.textContent = pipeline.reservations.length\n      ? pipeline.reservations.length +\n        (pipeline.reservations.length > 1 ? \" réservations\" : \" réservation\") : \"\";\n    const dateOuTexte = v => /^\\d{4}-\\d{2}-\\d{2}$/.test(v) ? dateFr(v) : v;\n    zonePipeline.innerHTML = pipeline.reservations.length\n      ? `<ul class=\"pipeline-liste\">` + pipeline.reservations.map(r => {\n          const note = noteDe(r);\n          const couverture = note && note.couverture\n            ? `<span class=\"pipeline-couverture\"><img src=\"data:image/jpeg;base64,${note.couverture}\" alt=\"\" loading=\"lazy\"></span>`\n            : `<span class=\"pipeline-couverture\"><span class=\"couverture-vide\" aria-hidden=\"true\"></span></span>`;\n          const ligne = [r.position ? \"Position \" + r.position : \"\",\n            r.platform || \"\"].filter(Boolean).join(\" · \");\n          const arrivee = r.best_guess\n            ? \"Arrivée estimée : \" + dateOuTexte(r.best_guess)\n            : r.max_date ? \"Au plus tard le \" + dateOuTexte(r.max_date) : \"\";\n          const corps = couverture +\n            `<span class=\"pipeline-corps\"><span class=\"titre\">${echapper(r.title)}</span>` +\n            (r.author ? `<span class=\"auteur\">${echapper(r.author)}</span>` : \"\") +\n            (ligne ? `<span class=\"pipeline-ligne\">${echapper(ligne)}</span>` : \"\") +\n            (arrivee ? `<span class=\"pipeline-arrivee\">${echapper(arrivee)}</span>` : \"\") +\n            (r.reading_window\n              ? `<span class=\"pipeline-discret\">Lecture : ${echapper(r.reading_window)}</span>` : \"\") +\n            (r.note ? `<span class=\"pipeline-discret\">${echapper(r.note)}</span>` : \"\") +\n            `</span>`;\n          return note\n            ? `<li><button class=\"pipeline-carte\" data-fichier=\"${echapper(note.fichier)}\" aria-label=\"Ouvrir ${echapper(r.title)}\">${corps}</button></li>`\n            : `<li><div class=\"pipeline-carte\">${corps}</div></li>`;\n        }).join(\"\") + `</ul>`\n      : `<p class=\"pipeline-absent\">Aucune réservation en attente.</p>`;\n  }\n\n  const clesPipeline = new Set();\n  if(pipeline) for(const r of pipeline.reservations){\n    clesPipeline.add(normaliserCleLivre(r.title) + \"|\" + nomFamille(r.author));\n    clesPipeline.add(normaliserCleLivre(r.title));\n  }\n  const aVenir = LIVRES.filter(l => l.statut === \"a_venir\" &&\n    ![l.titre, l.titreOriginal].filter(Boolean).some(t =>\n      clesPipeline.has(normaliserCleLivre(t) + \"|\" +\n        nomFamille(l.auteurs[0] || \"\")) ||\n      clesPipeline.has(normaliserCleLivre(t))))\n    .sort((a, b) => a.titre.localeCompare(b.titre, \"fr\"));\n  document.getElementById(\"avenir-compte\").textContent =\n    aVenir.length ? aVenir.length + (aVenir.length > 1 ? \" livres\" : \" livre\") : \"\";\n  document.getElementById(\"avenir-liste\").innerHTML = carteAjoutEncours() +\n    (aVenir.length\n      ? aVenir.map((l, i) => carteNoteEncours(l, i + 1, \"\",\n          l.collection ? l.collection.nom + \" · tome \" + l.collection.numero : \"\")).join(\"\")\n      : `<li class=\"vide\">Rien d'autre en attente dans tes notes.</li>`);\n}\n\nfunction rendreLivres(liste){\n  const tries = trier(liste);\n  document.getElementById(\"livres-compte\").textContent =\n    tries.length + (tries.length > 1 ? \" livres\" : \" livre\") +\n    \" selon les filtres actifs\";\n  if(!tries.length){\n    document.getElementById(\"livres\").innerHTML =\n      `<li class=\"vide\">Aucun livre ne correspond aux filtres.</li>`;\n    return;\n  }\n  document.getElementById(\"livres\").innerHTML = tries.map((l, index) => {\n    const badge = l.note != null\n      ? `<span class=\"badge${l.note === 10 ? \" dix\" : \"\"}\" aria-label=\"Note ${l.note} sur 10\">${l.note}</span>`\n      : `<span class=\"badge statut\">${l.statut === \"en_cours\" ? \"en cours\" : \"à venir\"}</span>`;\n    const couverture = l.couverture\n      ? `<span class=\"couverture\"><img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"\" loading=\"lazy\"></span>`\n      : `<span class=\"couverture\"><span class=\"couverture-vide\" aria-hidden=\"true\"></span></span>`;\n    const collection = l.collection\n      ? echapper(l.collection.nom) + \" · tome \" + l.collection.numero : \"\";\n    return `<li style=\"--i:${Math.min(index, 18)}\">` +\n      `<button class=\"livre\" data-fichier=\"${echapper(l.fichier)}\" aria-label=\"Ouvrir ${echapper(l.titre)}\">` +\n      couverture +\n      `<span class=\"livre-corps\"><span class=\"titre\">${echapper(l.titre)}</span>` +\n      `<span class=\"auteur\">${echapper(l.auteurs.join(\", \"))}</span>` +\n      `<span class=\"collection-liste\">${collection}</span></span>` +\n      badge + `</button></li>`;\n  }).join(\"\");\n}\n\nfunction markdownSimple(texte){\n  const desechapper = s => s.replace(/&#39;/g, \"'\").replace(/&quot;/g, '\"')\n    .replace(/&lt;/g, \"<\").replace(/&gt;/g, \">\").replace(/&amp;/g, \"&\");\n  const enLigne = s => echapper(s)\n    .replace(/\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]/g, (tout, cibleBrute, alias) => {\n      const cible = desechapper(cibleBrute).trim();\n      const affiche = alias || cibleBrute;\n      const livre = PAR_BASE.get(cible);\n      if(livre){\n        return `<button class=\"lien lien-livre-texte\" data-ouvrir=\"${echapper(livre.fichier)}\">${affiche}</button>`;\n      }\n      if(THEMES_CONNUS.has(cible)){\n        return `<button class=\"lien lien-theme-texte\" data-theme=\"${echapper(cible)}\">${affiche}</button>`;\n      }\n      return `<span class=\"lien\">${affiche}</span>`;\n    })\n    .replace(/\\*\\*([^*]+)\\*\\*/g, \"<strong>$1</strong>\")\n    .replace(/(^|[^*])\\*([^*\\n]+)\\*(?!\\*)/g, \"$1<em>$2</em>\");\n  const blocs = [];\n  let section = \"\";\n  const paragraphes = String(texte).replace(/([^\\n])\\n(#{1,4}\\s)/g, \"$1\\n\\n$2\").split(/\\n\\s*\\n/);\n  const estQuote = par => par.split(\"\\n\").some(x => /^\\s*>/.test(x));\n  /* Good quotes hors ajout rapide : 1 paragraphe = citation,\n     2 = commentaire puis citation. Au-dela, les marqueurs >\n     explicites gagnent, un paragraphe plain avant une citation\n     explicite est un commentaire, sinon citation. */\n  const sectionGood = (String(texte).match(\n    /^## Good quotes\\s*\\n([\\s\\S]*?)(?=^## |$)/m) || [])[1] || \"\";\n  const nbGood = sectionGood.split(/\\n\\s*\\n/)\n    .filter(par => par.trim()).length;\n  let indexGood = 0, dansGood = false;\n  for(const paragraphe of paragraphes){\n    const lignes = paragraphe.split(\"\\n\").map(x => x.trim()).filter(Boolean);\n    if(!lignes.length) continue;\n    const titre = lignes[0].match(/^(#{1,4})\\s+(.*)$/);\n    if(titre){\n      section = titre[2].trim();\n      dansGood = section === \"Good quotes\";\n      const niveau = Math.min(titre[1].length + 2, 4);\n      blocs.push(`<h${niveau}>${enLigne(titre[2])}</h${niveau}>`);\n      lignes.shift();\n      if(!lignes.length) continue;\n    }\n    if(lignes.every(x => /^[-*]\\s+/.test(x))){\n      blocs.push(\"<ul>\" + lignes.map(x =>\n        \"<li>\" + enLigne(x.replace(/^[-*]\\s+/, \"\")) + \"</li>\").join(\"\") + \"</ul>\");\n      continue;\n    }\n    const citationExplicite = lignes.filter(x => /^>/.test(x));\n    const plain = lignes.filter(x => !/^>/.test(x));\n    let role = null;\n    if(dansGood){\n      indexGood++;\n      if(citationExplicite.length) role = \"mixte\";\n      else if(nbGood <= 1) role = \"citation\";\n      else if(nbGood === 2) role = indexGood === 1 ? \"commentaire\" : \"citation\";\n      else role = \"citation\";\n    }\n    if(role === \"commentaire\"){\n      blocs.push(`<p class=\"note-commentaire\">${enLigne(plain.join(\" \"))}</p>`);\n    } else if(role === \"citation\" || (!dansGood && citationExplicite.length && !plain.length)){\n      const contenu = (citationExplicite.length ? citationExplicite : lignes)\n        .map(x => x.replace(/^>\\s?/, \"\"));\n      blocs.push(`<blockquote class=\"note-citation\">` +\n        contenu.map(x => `<p>${enLigne(x)}</p>`).join(\"\") + `</blockquote>`);\n    } else if(role === \"mixte\" || citationExplicite.length){\n      let tampon = [], type = null;\n      const vider = () => {\n        if(!tampon.length) return;\n        if(type === \"citation\")\n          blocs.push(`<blockquote class=\"note-citation\">` +\n            tampon.map(x => `<p>${enLigne(x)}</p>`).join(\"\") + `</blockquote>`);\n        else\n          blocs.push(`<p class=\"note-commentaire\">${enLigne(tampon.join(\" \"))}</p>`);\n        tampon = [];\n      };\n      for(const ligne of lignes){\n        const t = /^>/.test(ligne) ? \"citation\" : \"commentaire\";\n        if(type && t !== type) vider();\n        type = t;\n        tampon.push(ligne.replace(/^>\\s?/, \"\"));\n      }\n      vider();\n    } else {\n      blocs.push(\"<p>\" + enLigne(lignes.join(\" \")) + \"</p>\");\n    }\n  }\n  return blocs.join(\"\");\n}\n\nfunction sectionThemes(l){\n  const chips = [\n    ...l.themes.map(t => [t, false]),\n    ...l.themesProposes.map(t => [t, true]),\n  ];\n  if(!chips.length) return \"\";\n  return `<div class=\"section-liens\"><h3>Thèmes</h3><div class=\"chips-themes\">` +\n    chips.map(([t, propose]) =>\n      `<button class=\"chip-theme${propose ? \" propose\" : \"\"}` +\n      `${constellationTheme === t ? \" actif\" : \"\"}\" data-theme=\"${echapper(t)}\">` +\n      `${echapper(t)}${propose ? ` <span class=\"mention\">proposé</span>` : \"\"}</button>`\n    ).join(\"\") + `</div></div>`;\n}\n\nfunction sectionLivresLies(l){\n  const sortants = new Set(l.liens);\n  const entrants = new Set(l.liensEntrants);\n  const tous = [...new Set([...l.liens, ...l.liensEntrants])]\n    .map(f => PAR_FICHIER.get(f)).filter(Boolean)\n    .sort((a,b) => a.titre.localeCompare(b.titre, \"fr\"));\n  if(!tous.length) return \"\";\n  const lignes = tous.map(autre => {\n    const precision = sortants.has(autre.fichier) && entrants.has(autre.fichier)\n      ? \"lien réciproque\"\n      : sortants.has(autre.fichier) ? \"mentionné ici\" : \"mentionne ce livre\";\n    return `<li><button class=\"lien-livre\" data-ouvrir=\"${echapper(autre.fichier)}\">` +\n      `<span class=\"titre\">${echapper(autre.titre)}</span>` +\n      `<span class=\"precision\">${precision}</span></button></li>`;\n  }).join(\"\");\n  return `<div class=\"section-liens\"><h3>Livres liés</h3>` +\n    `<ul class=\"liens-liste\">${lignes}</ul>` +\n    `<button class=\"bouton-filtre\" data-filtrer-lies=\"${echapper(l.fichier)}\">` +\n    `Filtrer sur les livres liés</button></div>`;\n}\n\nfunction sectionSerie(l){\n  if(!l.collection || !l.memeSerie.length) return \"\";\n  const membres = [l, ...l.memeSerie.map(f => PAR_FICHIER.get(f)).filter(Boolean)]\n    .sort((a,b) => a.collection.numero - b.collection.numero);\n  const lignes = membres.map(m => {\n    const courant = m.fichier === l.fichier;\n    const contenu = `<span class=\"titre\">${echapper(m.titre)}</span>` +\n      `<span class=\"precision\">tome ${m.collection.numero}${courant ? \" · ce livre\" : \"\"}</span>`;\n    return courant\n      ? `<li><div class=\"lien-livre courant\">${contenu}</div></li>`\n      : `<li><button class=\"lien-livre\" data-ouvrir=\"${echapper(m.fichier)}\">${contenu}</button></li>`;\n  }).join(\"\");\n  return `<div class=\"section-liens\"><h3>Même série · ${echapper(l.collection.nom)}</h3>` +\n    `<ul class=\"liens-liste\">${lignes}</ul>` +\n    `<button class=\"bouton-filtre\" data-filtrer-serie=\"${echapper(l.collection.nom)}\">` +\n    `Filtrer la série</button></div>`;\n}\n\nfunction basculerMetadonnees(panneau, bascule){\n  const ouvrir = panneau.dataset.ouvertCible !== \"true\";\n  panneau.dataset.ouvertCible = ouvrir ? \"true\" : \"false\";\n  bascule.setAttribute(\"aria-expanded\", ouvrir ? \"true\" : \"false\");\n  bascule.setAttribute(\"aria-label\",\n    ouvrir ? \"Masquer la fiche du livre\" : \"Afficher la fiche du livre\");\n  if(panneau._animationMetadonnees)\n    panneau._animationMetadonnees.cancel();\n  if(MOUVEMENT_REDUIT.matches || !panneau.animate){\n    panneau.classList.toggle(\"ouvert\", ouvrir);\n    panneau.style.height = ouvrir ? \"auto\" : \"0px\";\n    panneau.style.opacity = ouvrir ? \"1\" : \"0\";\n    return;\n  }\n  const hauteurActuelle = panneau.getBoundingClientRect().height;\n  panneau.classList.toggle(\"ouvert\", ouvrir);\n  panneau.style.height = hauteurActuelle + \"px\";\n  panneau.style.opacity = ouvrir ? \"0\" : \"1\";\n  const hauteurCible = ouvrir ? panneau.scrollHeight : 0;\n  const animation = panneau.animate([\n    {height:hauteurActuelle + \"px\", opacity:ouvrir ? 0 : 1},\n    {height:hauteurCible + \"px\", opacity:ouvrir ? 1 : 0},\n  ], {\n    duration:ouvrir ? 580 : 500,\n    easing:ouvrir ? \"cubic-bezier(.22,1,.36,1)\"\n                  : \"cubic-bezier(.45,0,.2,1)\",\n    fill:\"forwards\",\n  });\n  panneau._animationMetadonnees = animation;\n  animation.onfinish = () => {\n    if(panneau._animationMetadonnees !== animation) return;\n    panneau.style.height = ouvrir ? \"auto\" : \"0px\";\n    panneau.style.opacity = ouvrir ? \"1\" : \"0\";\n    animation.cancel();\n    panneau._animationMetadonnees = null;\n  };\n}\n\nfunction ouvrirDetail(l, retour = false){\n  const detail = document.getElementById(\"detail\");\n  const feuille = document.getElementById(\"feuille\");\n  const dejaOuvert = detail.classList.contains(\"ouvert\");\n  if(!dejaOuvert){\n    declencheurDetail = document.activeElement;\n    pileDetail = [];\n  } else if(!retour && detailCourant && detailCourant !== l.fichier){\n    pileDetail.push(detailCourant);\n  }\n  detailCourant = l.fichier;\n  const d = duree(l);\n  const champs = [\n    [\"Note\", l.note != null ? l.note + \" / 10\" : null],\n    [\"Tier\", l.tier ? l.tier + \" · \" + LIBELLE_TIER[l.tier] : null],\n    [\"Recommandation\", LIBELLE_RECO[recoDe(l)] || null],\n    [\"À relire\", l.relire === \"oui\" ? \"Oui\" : null],\n    [\"Catégorie\", l.categories.join(\", \") || null],\n    [\"Source\", l.source],\n    [\"Langue\", l.langue],\n    [\"Pages\", l.pages != null ? nombre(l.pages) : null],\n    [\"Commencé\", l.debut ? dateFr(l.debut) : null],\n    [\"Terminé\", l.fin ? dateFr(l.fin) : null],\n    [\"Durée\", d != null ? d + (d > 1 ? \" jours\" : \" jour\") : null],\n    [\"Éditeur\", l.editeur],\n    [\"Première parution\", formatPremiere(l.premiereParution)],\n    [\"Titre original\", l.titreOriginal],\n    [\"ISBN\", l.isbn],\n  ].filter(c => c[1]);\n  const recommande = l.recommandePar\n    ? `<div class=\"fait\"><dt>Recommandé par</dt><dd>` +\n      `<button class=\"valeur-lien\" data-recommande=\"${echapper(l.recommandePar)}\">` +\n      `${echapper(l.recommandePar)}</button></dd></div>`\n    : \"\";\n  const couvertureDetail = l.couverture\n    ? `<div class=\"detail-couverture\"><img src=\"data:image/jpeg;base64,${l.couverture}\" alt=\"Couverture de ${echapper(l.titre)}\"></div>`\n    : `<div class=\"detail-couverture\"><span class=\"couverture-vide\" aria-hidden=\"true\"></span></div>`;\n  /* Une seule pastille sous l'auteur, priorite deterministe.\n     Note, tier, recommandation et a relire vivent deja dans les\n     controles, collection sous le sous-titre : jamais repetes.\n     Reste l'information vecue d'abord : duree de lecture, puis\n     pages, puis epoque de premiere parution. */\n  const pastilleUnique = d != null\n    ? d + (d > 1 ? \" jours de lecture\" : \" jour de lecture\")\n    : l.pages != null ? nombre(l.pages) + \" pages\"\n    : decennieDe(l) || \"\";\n  const pastilleDetail = pastilleUnique\n    ? `<span class=\"pastille detail-pastille-unique\">${echapper(pastilleUnique)}</span>` : \"\";\n  feuille.innerHTML =\n    `<div class=\"poignee\" id=\"poignee-detail\" aria-hidden=\"true\"></div>` +\n    `<div class=\"entete-detail\">` +\n      `<button class=\"bouton-rond\" id=\"retour-detail\" ${pileDetail.length ? \"\" : \"hidden\"} aria-label=\"Revenir au livre précédent\">${ICONES.chevronGauche}Retour</button>` +\n      `<span class=\"compte\">${l.statut === \"termine\" ? \"Terminé\" : l.statut === \"en_cours\" ? \"En cours\" : \"À venir\"}</span>` +\n      `<button class=\"bouton-rond bouton-fermer\" id=\"fermer\" aria-label=\"Fermer le détail\">${ICONES.fermer}</button>` +\n    `</div>` +\n    `<div class=\"detail-tete\">` + couvertureDetail +\n    `<div class=\"detail-infos\">` +\n    `<h2 class=\"titre-livre\">${echapper(l.titre)}</h2>` +\n    `<p class=\"sous-titre\">${echapper(l.sousTitre || \"\")}</p>` +\n    `<p class=\"auteur-livre\">${echapper(l.auteurs.join(\", \"))}</p>` +\n    pastilleDetail +\n    `</div></div>` +\n    `<div class=\"metadonnees\" id=\"metadonnees-detail\"><div><dl class=\"faits\">` + champs.map(c =>\n      `<div class=\"fait\"><dt>${c[0]}</dt><dd>${echapper(c[1])}</dd></div>`).join(\"\") +\n    recommande + `</dl></div></div>` +\n    `<button class=\"separateur-metadonnees\" id=\"bascule-metadonnees\" type=\"button\" aria-expanded=\"false\" aria-controls=\"metadonnees-detail\" aria-label=\"Afficher la fiche du livre\" title=\"Fiche du livre\">` +\n      `<span class=\"chevron\" aria-hidden=\"true\">${ICONES.chevronBas}</span></button>` +\n    sectionThemes(l) + sectionLivresLies(l) + sectionSerie(l) +\n    `<div class=\"note-texte\">${markdownSimple(l.texte)}</div>`;\n  /* Pastille conditionnelle : elle ne paraît que si titre,\n     collection et auteur laissent la place sous l'auteur sans\n     dépasser le bas de la couverture. Sinon aucune pastille et\n     la suite remonte, aucun espace vide sous la couverture. */\n  detail.classList.add(\"ouvert\");\n  const pastilleEl = feuille.querySelector(\".detail-pastille-unique\");\n  if(pastilleEl){\n    const couvertureEl = feuille.querySelector(\".detail-couverture\");\n    const infosEl = feuille.querySelector(\".detail-infos\");\n    const basTexte = pastilleEl.getBoundingClientRect().top -\n      infosEl.getBoundingClientRect().top;\n    const hauteurCover = couvertureEl ? couvertureEl.offsetHeight : 0;\n    if(basTexte + pastilleEl.offsetHeight > hauteurCover)\n      pastilleEl.remove();\n  }\n  detail.setAttribute(\"aria-hidden\", \"false\");\n  document.body.style.overflow = \"hidden\";\n  feuille.style.transform = \"\";\n  feuille.scrollTop = 0;\n  requestAnimationFrame(() => detail.classList.add(\"visible\"));\n  document.getElementById(\"fermer\").addEventListener(\"click\", fermerDetail);\n  const basculeMeta = document.getElementById(\"bascule-metadonnees\");\n  if(basculeMeta) basculeMeta.addEventListener(\"click\", () => {\n    basculerMetadonnees(\n      document.getElementById(\"metadonnees-detail\"), basculeMeta);\n  });\n  const retourBouton = document.getElementById(\"retour-detail\");\n  if(retourBouton) retourBouton.addEventListener(\"click\", () => {\n    const precedent = PAR_FICHIER.get(pileDetail.pop());\n    if(precedent) ouvrirDetail(precedent, true);\n  });\n  installerGlissementDetail();\n  const cibleFocus = pileDetail.length ? retourBouton : document.getElementById(\"fermer\");\n  if(cibleFocus) cibleFocus.focus({preventScroll:true});\n}\n\nfunction installerGlissementDetail(){\n  const poignee = document.getElementById(\"poignee-detail\");\n  const feuille = document.getElementById(\"feuille\");\n  if(!poignee || window.innerWidth >= 760) return;\n  let departY = null;\n  poignee.addEventListener(\"pointerdown\", e => {\n    departY = e.clientY;\n    poignee.setPointerCapture(e.pointerId);\n    feuille.style.transition = \"none\";\n  });\n  poignee.addEventListener(\"pointermove\", e => {\n    if(departY == null) return;\n    const dy = Math.max(0, e.clientY - departY);\n    feuille.style.transform = `translateY(${dy}px)`;\n  });\n  const terminer = e => {\n    if(departY == null) return;\n    const dy = Math.max(0, e.clientY - departY);\n    departY = null;\n    feuille.style.transition = \"\";\n    feuille.style.transform = \"\";\n    if(dy > 92) fermerDetail();\n  };\n  poignee.addEventListener(\"pointerup\", terminer);\n  poignee.addEventListener(\"pointercancel\", terminer);\n}\n\nfunction fermerDetail(){\n  const detail = document.getElementById(\"detail\");\n  if(!detail.classList.contains(\"ouvert\")) return;\n  detail.classList.remove(\"visible\");\n  detail.setAttribute(\"aria-hidden\", \"true\");\n  document.body.style.overflow = \"\";\n  pileDetail = [];\n  detailCourant = \"\";\n  window.setTimeout(() => detail.classList.remove(\"ouvert\"),\n                    MOUVEMENT_REDUIT.matches ? 30 : 390);\n  if(declencheurDetail && document.contains(declencheurDetail))\n    declencheurDetail.focus({preventScroll:true});\n}\n\nfunction cleAncre(element){\n  if(!element || !element.dataset) return null;\n  const d = element.dataset;\n  const esc = v => window.CSS && CSS.escape ? CSS.escape(v) : v;\n  if(d.action) return `[data-action=\"${esc(d.action)}\"][data-valeur=\"${esc(d.valeur || \"\")}\"]`;\n  if(d.themeNoeud) return `.constellation .noeud[data-theme-noeud=\"${esc(d.themeNoeud)}\"]`;\n  if(d.triCarte) return `[data-tri-carte=\"${esc(d.triCarte)}\"][data-tri-mode=\"${esc(d.triMode)}\"]`;\n  if(d.triReinit) return `[data-tri-reinit=\"${esc(d.triReinit)}\"]`;\n  if(d.retirer) return `[data-retirer=\"${esc(d.retirer)}\"][data-valeur=\"${esc(d.valeur || \"\")}\"]`;\n  if(element.id) return \"#\" + esc(element.id);\n  return null;\n}\nfunction rendre(ancre = null){\n  const scrollAvant = window.scrollY;\n  const rectAvant = ancre ? ancre.getBoundingClientRect() : null;\n  const cle = cleAncre(ancre);\n  const liste = filtres();\n  majCompteurVisibles();\n  rendreTotaux(liste);\n  rendrePuces();\n  rendreAgregats(liste);\n  rendreCollections(filtres(true));\n  rendreLivres(liste);\n  rendreTiers(liste);\n  rendreRevisite();\n  rendreEnCours();\n  installerConstellation();\n  const corriger = () => {\n    const cible = cle ? document.querySelector(cle) : null;\n    if(cible && rectAvant){\n      const delta = cible.getBoundingClientRect().top - rectAvant.top;\n      if(Math.abs(delta) > .5)\n        window.scrollTo({top:window.scrollY + delta, behavior:\"instant\"});\n      if(document.activeElement === document.body &&\n         cible.focus && cible.tagName === \"BUTTON\")\n        cible.focus({preventScroll:true});\n    } else if(Math.abs(window.scrollY - scrollAvant) > .5){\n      window.scrollTo({top:scrollAvant, behavior:\"instant\"});\n    }\n  };\n  corriger();\n  requestAnimationFrame(corriger);\n}\n\nfunction remplirSelect(id, valeurs){\n  const sel = document.getElementById(id);\n  for(const v of valeurs){\n    const opt = document.createElement(\"option\");\n    opt.value = v; opt.textContent = v;\n    sel.appendChild(opt);\n  }\n}\nfunction uniques(fn){\n  return [...new Set(LIVRES.flatMap(fn).filter(Boolean))].sort((a,b) => a.localeCompare(b, \"fr\"));\n}\n\nfunction init(){\n  const termines = LIVRES.filter(l => l.statut === \"termine\");\n  const annees = uniques(l => [l.fin ? l.fin.slice(0,4) : null]).reverse();\n  document.getElementById(\"pied\").textContent =\n    \"Lu en direct depuis les notes de ton vault. \" +\n    \"Aperçu pour les motifs, Livres pour la liste, Constellations pour les thèmes et les livres lies, \" +\n    \"Collections pour les sagas, Regards pour les thèmes, les époques et les tiers.\";\n  for(const [valeur, libelle] of [[\"termine\",\"Terminés\"],[\"en_cours\",\"En cours\"],\n      [\"a_venir\",\"À venir\"],[\"tous\",\"Tous\"]]){\n    const opt = document.querySelector(`#f-statut option[value=\"${valeur}\"]`);\n    const n = valeur === \"tous\" ? LIVRES.length\n      : LIVRES.filter(l => l.statut === valeur).length;\n    if(opt) opt.textContent = libelle + \" (\" + n + \")\";\n    const bouton = document.createElement(\"button\");\n    bouton.type = \"button\";\n    bouton.dataset.statut = valeur;\n    bouton.innerHTML = `${libelle}<small>${n}</small>`;\n    bouton.addEventListener(\"click\", () => {\n      etat.statut = valeur;\n      synchroniserStatut();\n      rendre(bouton);\n    });\n    document.getElementById(\"segment-statut\").appendChild(bouton);\n  }\n  remplirSelect(\"f-annee\", annees);\n  remplirSelect(\"f-categorie\", uniques(l => l.categories));\n  remplirSelect(\"f-source\", uniques(l => [l.source]));\n  remplirSelect(\"f-langue\", uniques(l => [l.langue]));\n  remplirSelect(\"f-decennie\",\n    [...new Set(LIVRES.map(decennieDe).filter(Boolean))]\n      .sort((a,b) => cleDecennie(a) - cleDecennie(b)));\n\n  const bascule = document.getElementById(\"bascule-filtres\");\n  const panneau = document.getElementById(\"panneau-filtres\");\n  bascule.addEventListener(\"click\", () => {\n    const ouvert = panneau.classList.toggle(\"ouvert\");\n    bascule.setAttribute(\"aria-expanded\", ouvert ? \"true\" : \"false\");\n  });\n\n  const lier = (id, cle, conv) => document.getElementById(id)\n    .addEventListener(\"input\", e => { etat[cle] = conv ? conv(e.target.value) : e.target.value; rendre(); });\n  lier(\"f-recherche\", \"recherche\");\n  lier(\"f-statut\", \"statut\");\n  lier(\"f-annee\", \"annee\");\n  lier(\"f-categorie\", \"categorie\");\n  lier(\"f-source\", \"source\");\n  lier(\"f-langue\", \"langue\");\n  lier(\"f-note\", \"noteMin\", Number);\n  lier(\"f-duree\", \"duree\");\n  lier(\"f-decennie\", \"decennie\");\n  lier(\"f-tier\", \"tier\");\n  lier(\"f-recommandation\", \"recommandation\");\n  lier(\"f-relire\", \"relire\");\n  document.getElementById(\"exporter-tiers-png\")\n    .addEventListener(\"click\", exporterTiersPng);\n  document.getElementById(\"exporter-tiers-md\")\n    .addEventListener(\"click\", exporterTiersMd);\n  document.querySelectorAll(\"[data-tier-aller]\").forEach(b =>\n    b.addEventListener(\"click\", () => {\n      const cible = document.getElementById(\"strate-\" + b.dataset.tierAller);\n      if(cible) cible.scrollIntoView({behavior:\"smooth\", block:\"start\"});\n    }));\n  lier(\"tri\", \"tri\");\n\n  const basculerTheme = t => {\n    constellationTheme = constellationTheme === t ? null : t;\n    constellationMode = \"themes\";\n  };\n  construireRetrospective();\n  document.getElementById(\"lancer-retrospective\").addEventListener(\"click\", ouvrirRetrospective);\n  document.getElementById(\"retro-fermer\").addEventListener(\"click\", fermerRetrospective);\n  installerGestesRetro();\n  installerRoueEpoques();\n  document.getElementById(\"citation-autre\").addEventListener(\"click\", afficherCitation);\n  document.getElementById(\"citation-livre\").addEventListener(\"click\", e => {\n    const livre = PAR_FICHIER.get(e.currentTarget.dataset.fichierCitation);\n    if(livre) ouvrirDetail(livre);\n  });\n  document.addEventListener(\"click\", e => {\n    if(Date.now() < constellationSupprimerClicJusqua &&\n       e.target.closest(\".constellation\")){\n      e.preventDefault();\n      return;\n    }\n    if(Date.now() < retroSupprimerClicJusqua && e.target.closest(\"#retrospective\")){\n      e.preventDefault();\n      return;\n    }\n    const modeConstellation = e.target.closest(\"[data-constellation-mode]\");\n    if(modeConstellation){\n      constellationMode = modeConstellation.dataset.constellationMode;\n      rendre(modeConstellation);\n      return;\n    }\n    const livreNoeud = e.target.closest(\"[data-livre-noeud]\");\n    if(livreNoeud){\n      const fichier = livreNoeud.dataset.livreNoeud;\n      constellationLivre = constellationLivre === fichier ? null : fichier;\n      rendre(livreNoeud);\n      return;\n    }\n    const themeNoeud = e.target.closest(\"[data-theme-noeud]\");\n    if(themeNoeud){\n      basculerTheme(themeNoeud.dataset.themeNoeud);\n      rendre(themeNoeud);\n      return;\n    }\n    const regard = e.target.closest(\"[data-regard]\");\n    if(regard){\n      changerVue(regard.dataset.regard);\n      rendre();\n      return;\n    }\n    const navigation = e.target.closest(\"[data-vue],[data-aller]\");\n    if(navigation){\n      changerVue(navigation.dataset.vue || navigation.dataset.aller);\n      return;\n    }\n    const ouvrir = e.target.closest(\"[data-ouvrir]\");\n    if(ouvrir){\n      const l = PAR_FICHIER.get(ouvrir.dataset.ouvrir);\n      if(l) ouvrirDetail(l);\n      return;\n    }\n    const modeEpoques = e.target.closest(\"[data-epoques-mode]\");\n    if(modeEpoques){\n      epoquesMode = modeEpoques.dataset.epoquesMode;\n      appliquerModeEpoques();\n      demanderMajRoue();\n      return;\n    }\n    const veine = e.target.closest(\"[data-veine-auteur]\");\n    if(veine){\n      const auteur = veine.dataset.veineAuteur;\n      epoquesAuteurChoisi = epoquesAuteurChoisi === auteur ? null : auteur;\n      appliquerVeineChoisie();\n      return;\n    }\n    const themeBtn = e.target.closest(\"[data-theme]\");\n    if(themeBtn){\n      constellationTheme = themeBtn.dataset.theme;\n      constellationMode = \"themes\";\n      fermerDetail();\n      changerVue(\"themes\");\n      rendre();\n      return;\n    }\n    const filtrerLies = e.target.closest(\"[data-filtrer-lies]\");\n    if(filtrerLies){\n      etat.liesA = filtrerLies.dataset.filtrerLies;\n      fermerDetail();\n      changerVue(\"livres\");\n      rendre();\n      return;\n    }\n    const filtrerSerie = e.target.closest(\"[data-filtrer-serie]\");\n    if(filtrerSerie){\n      etat.serie = filtrerSerie.dataset.filtrerSerie;\n      fermerDetail();\n      changerVue(\"livres\");\n      rendre();\n      return;\n    }\n    const recommande = e.target.closest(\"[data-recommande]\");\n    if(recommande){\n      etat.recommandePar = recommande.dataset.recommande;\n      fermerDetail();\n      changerVue(\"livres\");\n      rendre();\n      return;\n    }\n    const triReinit = e.target.closest(\"[data-tri-reinit]\");\n    if(triReinit){\n      delete trisCartes[triReinit.dataset.triReinit];\n      rendre(triReinit);\n      return;\n    }\n    const triCarte = e.target.closest(\"[data-tri-carte]\");\n    if(triCarte){\n      const cle = triCarte.dataset.triCarte;\n      const mode = triCarte.dataset.triMode;\n      const criteres = Array.isArray(trisCartes[cle]) ? [...trisCartes[cle]] : [];\n      const position = criteres.indexOf(mode);\n      if(position >= 0) criteres.splice(position, 1);\n      else criteres.push(mode);\n      if(criteres.length) trisCartes[cle] = criteres;\n      else delete trisCartes[cle];\n      rendre(triCarte);\n      return;\n    }\n    const barre = e.target.closest(\"[data-action]\");\n    if(barre){\n      const {action, valeur} = barre.dataset;\n      if(action === \"note\"){\n        const n = Number(valeur);\n        etat.noteExacte = etat.noteExacte === n ? 0 : n;\n      } else if(action === \"duree\"){\n        etat.duree = etat.duree === valeur ? \"\" : valeur;\n        document.getElementById(\"f-duree\").value = etat.duree;\n      } else if(action === \"auteur\"){\n        etat[action] = etat[action] === valeur ? \"\" : valeur;\n      } else {\n        if(valeur.startsWith(\"Sans \")) return;\n        etat[action] = etat[action] === valeur ? \"\" : valeur;\n        document.getElementById(\"f-\" + action).value = etat[action];\n      }\n      rendre(barre);\n      return;\n    }\n    const retirer = e.target.closest(\"[data-retirer]\");\n    if(retirer){\n      const cle = retirer.dataset.retirer;\n      if(cle === \"recherche\"){\n        etat.recherche = \"\";\n        document.getElementById(\"f-recherche\").value = \"\";\n      } else if(cle === \"noteMin\"){\n        etat.noteMin = 0;\n        document.getElementById(\"f-note\").value = \"0\";\n      } else {\n        etat[cle] = cle === \"noteExacte\" ? 0 : cle === \"statut\" ? \"termine\" : \"\";\n        const sel = document.getElementById(\"f-\" + cle);\n        if(sel) sel.value = etat[cle];\n      }\n      rendre(retirer);\n      return;\n    }\n    const boutonReinitialiser = e.target.closest(\"#reinitialiser\");\n    if(boutonReinitialiser && !boutonReinitialiser.disabled){\n      Object.assign(etat, JSON.parse(DEFAUT));\n      document.getElementById(\"f-recherche\").value = \"\";\n      document.getElementById(\"f-statut\").value = \"termine\";\n      for(const id of [\"f-annee\",\"f-categorie\",\"f-source\",\"f-langue\"]) document.getElementById(id).value = \"\";\n      document.getElementById(\"f-note\").value = \"0\";\n      document.getElementById(\"f-duree\").value = \"\";\n      document.getElementById(\"f-decennie\").value = \"\";\n      document.getElementById(\"f-tier\").value = \"\";\n      document.getElementById(\"f-recommandation\").value = \"\";\n      document.getElementById(\"f-relire\").value = \"\";\n      document.getElementById(\"tri\").value = \"fin-desc\";\n      rendre(boutonReinitialiser);\n      return;\n    }\n    if(e.target.id === \"auteurs-plus\"){ etat.auteursTous = !etat.auteursTous; rendre(e.target); return; }\n    const livre = e.target.closest(\"[data-fichier]\");\n    if(livre){\n      const l = LIVRES.find(x => x.fichier === livre.dataset.fichier);\n      if(l){\n        if(livre.closest(\"#retrospective\")) fermerRetrospective();\n        ouvrirDetail(l);\n      }\n      return;\n    }\n    if(e.target.id === \"voile-detail\") fermerDetail();\n  });\n  document.addEventListener(\"keydown\", e => {\n    const retroOuverte = document.getElementById(\"retrospective\").classList.contains(\"ouvert\");\n    if(retroOuverte && e.key === \"ArrowRight\"){\n      e.preventDefault(); avancerRetro(); return;\n    }\n    if(retroOuverte && e.key === \"ArrowLeft\"){\n      e.preventDefault(); reculerRetro(); return;\n    }\n    if(e.key === \"Escape\"){\n      if(retroOuverte) fermerRetrospective();\n      else fermerDetail();\n    }\n    const noeud = e.target.closest ? e.target.closest(\".constellation .noeud\") : null;\n    if(noeud && (e.key === \"Enter\" || e.key === \" \")){\n      e.preventDefault();\n      if(noeud.dataset.livreNoeud){\n        const fichier = noeud.dataset.livreNoeud;\n        constellationLivre = constellationLivre === fichier ? null : fichier;\n      } else if(noeud.dataset.themeNoeud){\n        basculerTheme(noeud.dataset.themeNoeud);\n      }\n      rendre(noeud);\n    }\n  });\n  changerVue(document.getElementById(\"vue-encours\") ? \"encours\" : \"apercu\", false);\n  afficherCitation();\n  rendre();\n}\ninit();\n</script>\n<style>\n@layer omc {\n/* obsidian-iphone-utils : styles des composants partages.\n   Prefixe omc- partout, aucune collision avec les classes des\n   plugins. La palette arrive par variables : poser la classe omc\n   sur la racine de la vue et data-omc-palette=\"lectures\" ou\n   \"cartes\", ou redefinir les variables --omc-* dans le plugin.\n   Fond anthracite commun, accents propres a chaque plugin,\n   zero degrade, titres complets jamais tronques.\n   Geometrie prouvee dans l'explorateur de lectures, reprise par\n   Card Maker : dock bas a marge de coin 18 px, rangee utilitaire\n   74 px au-dessus du dock (bottom 92), panneau filtres vers le\n   haut, contenu des y68 sous la Dynamic Island, sliders en haut\n   a y120 quand un plugin en a, fiche fixe sans transition de\n   hauteur, chat pleine largeur au pouce. Aucun controle\n   essentiel ne vit dans la zone native du haut. */\n\n.omc {\n  --omc-fond: #232629;\n  --omc-fond-2: #1d2023;\n  --omc-surface: #2d3136;\n  --omc-surface-2: #363b41;\n  --omc-texte: #eceff1;\n  --omc-doux: #aeb8c0;\n  --omc-bord: rgba(255, 255, 255, 0.14);\n  --omc-verre: rgba(45, 49, 54, 0.72);\n  --omc-marge-coin: 18px;\n  --omc-reserve-haut: 68px;\n  --omc-sliders-haut: 120px;\n  /* Defaut : palette lectures, bordeaux et turquoise. */\n  --omc-accent: #45d6d0;\n  --omc-accent-fort: #1a9aa8;\n  --omc-accent-pale: #9bf0ec;\n  --omc-accent-doux: #123c3e;\n  --omc-sur-accent: #073638;\n  --omc-accent2: #e58aa8;\n  --omc-accent2-fort: #c94f78;\n  --omc-accent2-pale: #f2bfd1;\n  --omc-accent2-doux: #47202f;\n  --omc-sur-accent2: #33101f;\n  --omc-erreur: #e58aa8;\n  /* Fluidite explorateur, valeurs exactes du gabarit :\n     courbe douce et ressort, ombres douces, rayon 20. */\n  --omc-courbe-douce: cubic-bezier(.22, 1, .36, 1);\n  --omc-courbe-ressort: cubic-bezier(.34, 1.28, .64, 1);\n  --omc-ombre: 0 18px 45px rgba(0, 0, 0, .28);\n  --omc-ombre-douce: 0 8px 28px rgba(0, 0, 0, .2);\n  box-sizing: border-box;\n  color: var(--omc-texte);\n  background: var(--omc-fond);\n  color-scheme: dark;\n}\n.omc[data-omc-palette=\"lectures\"] {\n  --omc-accent: #45d6d0;\n  --omc-accent-fort: #1a9aa8;\n  --omc-accent-pale: #9bf0ec;\n  --omc-accent-doux: #123c3e;\n  --omc-sur-accent: #073638;\n  --omc-accent2: #e58aa8;\n  --omc-accent2-fort: #c94f78;\n  --omc-accent2-pale: #f2bfd1;\n  --omc-accent2-doux: #47202f;\n  --omc-sur-accent2: #33101f;\n  --omc-erreur: #e58aa8;\n}\n.omc[data-omc-palette=\"cartes\"] {\n  --omc-texte: #ece9e2;\n  --omc-doux: #a8adb3;\n  --omc-accent: #f07d1a;\n  --omc-accent-fort: #c2510a;\n  --omc-accent-pale: #ffb877;\n  --omc-accent-doux: #563e2f;\n  --omc-sur-accent: #ffffff;\n  --omc-accent2: #2e7d4f;\n  --omc-accent2-fort: #1e4d2e;\n  --omc-accent2-pale: #8fd6a4;\n  --omc-accent2-doux: #2d483e;\n  --omc-sur-accent2: #ffffff;\n  --omc-erreur: #e06c5a;\n}\n.omc *, .omc *::before, .omc *::after { box-sizing: border-box; }\n.omc button {\n  font: inherit;\n  color: inherit;\n  -webkit-tap-highlight-color: transparent;\n  touch-action: manipulation;\n  cursor: pointer;\n  /* Reset du CSS hote Obsidian, lecon captures iPhone Card Maker\n     0.5.0 du 30 dec. 2026 : dans le DOM direct, l'hote impose\n     aux button une hauteur fixe d'input et un nowrap, ce qui\n     clippait rangees, grille, sets et questions. L'explorateur\n     en iframe ne subit pas ce CSS, d'ou l'ecart simulation\n     contre iPhone. Hauteur toujours auto ici, les composants\n     posent leurs min-height eux-memes.\n     Jamais text-align ni justify-content en inherit ici :\n     .omc button a une specificite (0,1,1) qui bat les classes\n     composants (0,1,0) comme .omc-btn, .omc-segment et\n     .omc-onglet, et le texte des boutons partait a gauche,\n     captures 31 dec. 2026. Chaque composant pose son alignement\n     lui-meme, centre pour les boutons a texte, gauche pour les\n     rangees, et sa classe bat le button elementaire de l'hote. */\n  height: auto;\n  max-height: none;\n  white-space: normal;\n  box-shadow: none;\n}\n.omc button:focus-visible, .omc input:focus-visible,\n.omc select:focus-visible, .omc textarea:focus-visible {\n  outline: 2px solid var(--omc-accent);\n  outline-offset: 2px;\n}\n.omc-icone { display: inline-flex; flex: 0 0 auto; }\n.omc-icone svg { display: block; }\n\n/* En-tete compact, contenu des y68, aucun controle essentiel\n   en haut. Le plugin peut ajuster --omc-reserve-haut selon la\n   position reelle de sa vue, plancher 68 sur telephone. */\n.omc-entete {\n  flex: 0 0 auto;\n  padding: 10px 14px 6px; padding-top: var(--omc-reserve-haut);\n}\n.omc-entete-titre {\n  font-size: 20px; font-weight: 700; line-height: 1.3;\n  overflow-wrap: anywhere;\n}\n.omc-entete-sous {\n  font-size: 12.5px; line-height: 1.35; color: var(--omc-doux);\n  overflow-wrap: anywhere;\n}\n/* Reserve de fin de liste : le dock et la rangee utilitaire ne\n   recouvrent jamais le dernier element. */\n.omc-liste {\n  flex: 0 0 auto;\n  padding: 8px 14px 172px;\n  display: flex; flex-direction: column; gap: 10px;\n}\n.omc-liste > * { flex: 0 0 auto; }\n/* Entree de vue explorateur, .38 s, pose seulement au\n   changement d'onglet par le plugin, jamais a chaque rendu. */\n.omc-vue-entre .omc-entete,\n.omc-vue-entre .omc-liste {\n  animation: omc-vue-entre .38s cubic-bezier(.2, .8, .2, 1) both;\n}\n@keyframes omc-vue-entre {\n  from { opacity: 0; transform: translateY(12px); }\n  to { opacity: 1; transform: none; }\n}\n/* Cascade des rangees, livre-entre explorateur .42 s,\n   delai 24 ms par rang, borne par le plugin via --omc-i. */\n.omc-vue-entre .omc-rangee {\n  animation: omc-rangee-entre .42s cubic-bezier(.2, .8, .2, 1) both;\n  animation-delay: calc(var(--omc-i, 0) * 24ms);\n}\n@keyframes omc-rangee-entre {\n  from { opacity: 0; transform: translateY(12px) scale(.99); }\n  to { opacity: 1; transform: none; }\n}\n.omc-vide {\n  padding: 28px 18px; text-align: center; color: var(--omc-doux);\n  line-height: 1.45;\n}\n\n/* Boutons, pastilles, badges compteurs coin superieur. */\n.omc-btn {\n  display: inline-flex; align-items: center; justify-content: center;\n  text-align: center;\n  gap: 8px; min-height: 44px; min-width: 44px; padding: 10px 14px;\n  border-radius: 999px; border: 1px solid var(--omc-bord);\n  background: var(--omc-surface); color: var(--omc-texte);\n  font-size: 15px; line-height: 1.2;\n}\n.omc-btn:active { background: var(--omc-surface-2); }\n.omc-btn:disabled { opacity: 0.45; cursor: default; }\n.omc-btn-fantome { background: transparent; border-color: transparent; }\n.omc-btn-rond { border-radius: 999px; padding: 10px; }\n.omc-pastille {\n  display: inline-flex; align-items: center; justify-content: center;\n  flex: 0 0 auto; padding: 2px 9px;\n  border-radius: 999px; border: 1px solid var(--omc-bord);\n  background: var(--omc-surface-2); color: var(--omc-texte);\n  font-size: 11.5px; font-weight: 600; line-height: 1.5;\n  white-space: normal; text-align: center;\n  /* break-word, jamais anywhere : anywhere plus une colonne\n     ecrasee cassait la pastille lettre par lettre, captures\n     Sets et fiche 31 dec. 2026. */\n  overflow-wrap: break-word; max-width: 100%;\n}\n.omc-pastille-accent {\n  background: var(--omc-accent-doux); color: var(--omc-accent-pale);\n  border-color: var(--omc-accent);\n}\n.omc-pastille-accent2 {\n  background: var(--omc-accent2-doux); color: var(--omc-accent2-pale);\n  border-color: var(--omc-accent2-fort);\n}\n.omc-badge {\n  position: absolute; top: 2px; right: 6px; min-width: 19px;\n  height: 19px; padding: 0 5px; border-radius: 999px;\n  background: var(--omc-accent-fort); color: var(--omc-sur-accent);\n  font-size: 11px; font-weight: 700; line-height: 19px;\n  text-align: center; pointer-events: none;\n}\n\n/* Dock onglets : pilule verre pleine largeur, marge de coin\n   18 px en bas, 14 px sur les cotes, boutons min-height 52,\n   icone 20 plus label 10,5. Le conteneur fixed ne capte aucun\n   toucher hors de ses boutons. */\n.omc-dock {\n  position: fixed; left: 14px; right: 14px;\n  bottom: var(--omc-marge-coin); z-index: 60;\n  display: flex; gap: 4px; padding: 5px;\n  border: 1px solid var(--omc-bord); border-radius: 999px;\n  background: var(--omc-verre);\n  backdrop-filter: blur(30px) saturate(1.4);\n  -webkit-backdrop-filter: blur(30px) saturate(1.4);\n  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);\n  transition: opacity 0.28s ease, transform 0.28s ease,\n    visibility 0.28s ease;\n}\n.omc-onglet {\n  position: relative; flex: 1 1 0; min-width: 0;\n  display: flex; flex-direction: column; align-items: center;\n  justify-content: center; text-align: center; gap: 2px; min-height: 52px;\n  padding: 6px 1px; border: 0; border-radius: 999px;\n  background: transparent; color: var(--omc-doux);\n  font-size: 10.5px; font-weight: 700; line-height: 1.15;\n  letter-spacing: -0.02em; white-space: nowrap;\n}\n.omc-onglet:active { transform: scale(0.96); }\n.omc-onglet-actif {\n  background: var(--omc-accent-doux); color: var(--omc-texte);\n  box-shadow: inset 0 0 0 1px var(--omc-accent-fort);\n}\n.omc-onglet-actif .omc-icone { color: var(--omc-accent-pale); }\n\n/* Rangee utilitaire : filtres a gauche, pilule Git et X a\n   droite, bottom 92 (dock 18 plus hauteur dock plus ecart).\n   Le conteneur ne capte aucun toucher, seuls les controles. */\n.omc-utilitaire {\n  position: fixed; left: 14px; right: 14px; bottom: 92px;\n  z-index: 60; display: flex; align-items: center;\n  justify-content: space-between; pointer-events: none;\n  transition: opacity 0.28s ease, transform 0.28s ease,\n    visibility 0.28s ease;\n}\n.omc-utilitaire-gauche {\n  display: flex; align-items: center; gap: 8px;\n  pointer-events: none;\n}\n.omc-pilule-verre {\n  pointer-events: auto; display: inline-flex; align-items: center;\n  border: 1px solid var(--omc-bord); border-radius: 999px;\n  background: var(--omc-verre);\n  backdrop-filter: blur(30px) saturate(1.4);\n  -webkit-backdrop-filter: blur(30px) saturate(1.4);\n  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);\n}\n.omc-btn-filtres {\n  position: relative; min-height: 46px; padding: 10px 16px;\n  gap: 7px; font-size: 14.5px; font-weight: 600;\n  color: var(--omc-accent-pale);\n}\n.omc-btn-filtres[aria-expanded=\"true\"] {\n  background: var(--omc-accent-doux);\n  box-shadow: inset 0 0 0 1px var(--omc-accent-fort);\n}\n.omc-btn-filtres .omc-badge { top: -6px; right: -4px; }\n.omc-utilitaire-gauche .omc-btn-rond {\n  width: 46px; height: 46px; padding: 0; justify-content: center;\n  color: var(--omc-doux);\n}\n.omc-btn-reinit.actif {\n  color: var(--omc-accent2-pale); background: var(--omc-accent2-doux);\n  box-shadow: inset 0 0 0 1px var(--omc-accent2-fort);\n}\n.omc-pilule-git-x { padding: 3px; gap: 0; }\n.omc-pilule-btn {\n  display: inline-flex; align-items: center; justify-content: center;\n  text-align: center;\n  width: 40px; height: 40px; border: 0; border-radius: 999px;\n  background: transparent; color: var(--omc-texte); padding: 0;\n}\n.omc-pilule-btn:active {\n  transform: scale(0.94); background: rgba(255, 255, 255, 0.08);\n}\n.omc-pilule-separateur {\n  width: 0; align-self: stretch; margin: 7px 0;\n  border-left: 1px solid var(--omc-bord);\n}\n\n/* Chrome d'interface masque : tap vide bascule, defilement\n   masque, fondu 0,28 s, aucun saut de contenu, zones reservees\n   dans les deux etats. Le chat de fiche n'en fait pas partie. */\n.omc-chrome-masque .omc-dock,\n.omc-chrome-masque .omc-utilitaire {\n  opacity: 0; visibility: hidden; pointer-events: none;\n  transform: translateY(14px);\n}\n.omc-chrome-masque .omc-sliders-haut {\n  opacity: 0; visibility: hidden; pointer-events: none;\n  transform: translateY(-14px);\n}\n.omc-chrome-masque .omc-dock *,\n.omc-chrome-masque .omc-utilitaire *,\n.omc-chrome-masque .omc-sliders-haut * {\n  pointer-events: none !important;\n}\n/* Fiche ouverte : tout le dock se retire, aucun element\n   derriere le chat ni son envoi, clavier ouvert ou non. */\n.omc-fiche-ouverte .omc-dock,\n.omc-fiche-ouverte .omc-utilitaire,\n.omc-fiche-ouverte .omc-sliders-haut {\n  display: none !important;\n}\n\n/* Sliders en haut sous la Dynamic Island, exception demande\n   par l’utilisateur pour les vues qui en ont : y120 a 166, sans\n   titre au-dessus, hors du dock. Segmenté pleine largeur. */\n.omc-sliders-haut {\n  position: fixed; left: 14px; right: 14px;\n  top: var(--omc-sliders-haut); z-index: 59;\n  transition: opacity 0.28s ease, transform 0.28s ease,\n    visibility 0.28s ease;\n}\n\n/* Segmenté a pastille glissante, meme famille partout :\n   destinations du chat, segments de fiche, sliders du haut.\n   Le JS pose --omc-seg-n (nombre de choix) et --omc-seg-i\n   (index actif), la pastille glisse sans bouger les boutons. */\n.omc-segmente {\n  position: relative; display: flex; gap: 2px; padding: 3px;\n  border: 1px solid var(--omc-bord); border-radius: 999px;\n  background: var(--omc-verre);\n  backdrop-filter: blur(26px) saturate(1.08);\n  -webkit-backdrop-filter: blur(26px) saturate(1.08);\n}\n.omc-segmente-pastille {\n  position: absolute; top: 3px; bottom: 3px; left: 3px;\n  width: calc((100% - 6px - (var(--omc-seg-n, 2) - 1) * 2px)\n    / var(--omc-seg-n, 2));\n  border-radius: 999px; background: var(--omc-accent-doux);\n  box-shadow: inset 0 0 0 1px var(--omc-accent-fort);\n  transform: translateX(calc(var(--omc-seg-i, 0) * (100% + 2px)));\n  transition: transform .38s var(--omc-courbe-douce);\n  pointer-events: none;\n}\n.omc-segment {\n  position: relative; z-index: 1; flex: 1 1 0; min-width: 0;\n  display: inline-flex; align-items: center; justify-content: center;\n  text-align: center;\n  gap: 7px; min-height: 38px; border: 0; border-radius: 999px;\n  background: transparent; color: var(--omc-doux);\n  padding: 6px 4px; font-size: 13.5px; font-weight: 700;\n  white-space: nowrap; transition: color 0.25s ease;\n}\n.omc-segment-actif { color: var(--omc-accent-pale); }\n.omc-segment .omc-badge { position: static; }\n\n/* Panneau filtres : carte verre qui s'ouvre vers le haut\n   depuis la gauche, recherche en tete, chips multi-choix,\n   compte resultant sur chaque chip, zero visible attenue. */\n.omc-panneau-filtres {\n  position: fixed; left: 14px; bottom: 148px; z-index: 61;\n  width: min(374px, calc(100vw - 28px));\n  max-height: calc(100dvh - var(--omc-reserve-haut) - 162px);\n  display: flex; flex-direction: column;\n  border: 1px solid var(--omc-bord); border-radius: 20px;\n  background: var(--omc-verre);\n  backdrop-filter: blur(30px) saturate(1.35);\n  -webkit-backdrop-filter: blur(30px) saturate(1.35);\n  box-shadow: 0 18px 45px rgba(0, 0, 0, 0.52);\n  overflow: hidden;\n  animation: omc-panneau-entre .32s var(--omc-courbe-douce) both;\n}\n@keyframes omc-panneau-entre {\n  from { opacity: 0; transform: translateY(14px); }\n  to { opacity: 1; transform: none; }\n}\n.omc-panneau-tete {\n  display: flex; align-items: center; gap: 8px;\n  padding: 12px 12px 8px;\n}\n.omc-recherche {\n  flex: 1 1 auto; display: flex; align-items: center; gap: 8px;\n  min-height: 45px; padding: 0 12px;\n  border: 1px solid var(--omc-bord); border-radius: 12px;\n  background: rgba(29, 32, 35, 0.92); color: var(--omc-accent-pale);\n}\n.omc-recherche input {\n  flex: 1 1 auto; min-width: 0; border: 0; background: transparent;\n  color: var(--omc-texte); font: inherit; font-size: 16px;\n  min-height: 43px; outline: none;\n}\n.omc-panneau-corps {\n  overflow-y: auto; overflow-x: hidden; padding: 2px 14px 12px;\n}\n.omc-panneau-compte {\n  font-size: 12.5px; color: var(--omc-doux); padding: 4px 0 8px;\n}\n.omc-famille { margin-bottom: 12px; }\n.omc-famille-label {\n  font-size: 12px; font-weight: 700; letter-spacing: 0.04em;\n  text-transform: uppercase; color: var(--omc-doux);\n  margin-bottom: 6px;\n}\n.omc-chips { display: flex; flex-wrap: wrap; gap: 7px; }\n.omc-chip {\n  display: inline-flex; align-items: center; justify-content: center;\n  text-align: center; gap: 7px;\n  min-height: 38px; padding: 7px 12px;\n  border: 1px solid var(--omc-bord); border-radius: 999px;\n  background: var(--omc-surface); color: var(--omc-texte);\n  font-size: 14px; overflow-wrap: anywhere;\n}\n.omc-chip-compte {\n  font-size: 12px; font-weight: 700; color: var(--omc-doux);\n  font-variant-numeric: tabular-nums;\n}\n.omc-chip-actif {\n  background: var(--omc-accent-doux);\n  border-color: var(--omc-accent);\n  color: var(--omc-accent-pale); font-weight: 700;\n}\n.omc-chip-actif .omc-chip-compte { color: var(--omc-accent-pale); }\n.omc-chip-zero { opacity: 0.42; }\n.omc-panneau-pied {\n  display: flex; gap: 8px; padding: 10px 12px 12px;\n  border-top: 1px solid var(--omc-bord);\n}\n.omc-panneau-pied .omc-btn {\n  flex: 1 1 0; min-height: 44px; padding: 8px 6px;\n  font-size: 13.5px;\n}\n\n/* Rangee liste pleine largeur, portage du layout debugue de\n   l'onglet Livres de l'explorateur (.livre du gabarit) :\n   grille media, corps minmax(0,1fr), pastilles, hauteur auto\n   jamais clippee, min-height 132 comme les livres, titre\n   complet, metadonnees poussees en bas par margin-top auto.\n   Le flex precedent plus la hauteur button de l'hote Obsidian\n   clippaient la ligne meta sur iPhone, captures 30 dec. 2026. */\n.omc-rangee {\n  display: grid;\n  grid-template-columns: auto minmax(0, 1fr) auto;\n  gap: 13px; width: 100%; justify-content: normal;\n  min-height: 132px; height: auto; padding: 14px; text-align: left;\n  border: 1px solid var(--omc-bord); border-radius: 20px;\n  background: var(--omc-surface); color: var(--omc-texte);\n  box-shadow: var(--omc-ombre-douce);\n  overflow: hidden; transition: transform .2s ease,\n    border-color .2s ease;\n}\n.omc-rangee:active { transform: scale(0.992); }\n.omc-rangee-surlignee {\n  border-color: var(--omc-accent); background: var(--omc-accent-doux);\n}\n.omc-rangee-media {\n  align-self: center; border-radius: 9px;\n  overflow: hidden; background: var(--omc-surface-2);\n  border: 1px solid var(--omc-bord);\n}\n.omc-rangee-media img {\n  display: block; width: 100%; height: 100%; object-fit: cover;\n}\n.omc-rangee-texte {\n  min-width: 0; display: flex;\n  flex-direction: column; gap: 2px;\n}\n.omc-rangee-sur {\n  font-size: 12px; font-weight: 700; color: var(--omc-accent-pale);\n  overflow-wrap: anywhere;\n}\n.omc-rangee-titre {\n  font-size: 17px; font-weight: 780; line-height: 1.22;\n  letter-spacing: -0.015em; overflow-wrap: anywhere;\n}\n.omc-rangee-sous {\n  font-size: 14px; color: var(--omc-doux); line-height: 1.3;\n  margin-top: 3px; overflow-wrap: anywhere;\n}\n.omc-rangee-meta {\n  font-size: 12.5px; color: var(--omc-accent2);\n  font-weight: 700; line-height: 1.35; margin-top: auto;\n  padding-top: 5px; overflow-wrap: anywhere;\n}\n.omc-rangee-pastilles {\n  display: flex; flex-direction: column;\n  align-items: flex-end; gap: 5px;\n  max-width: 124px; min-width: 0;\n}\n.omc-rangee-position {\n  font-size: 11.5px; color: var(--omc-doux);\n  font-variant-numeric: tabular-nums; white-space: nowrap;\n  margin-top: auto;\n}\n\n/* Fiche fixe : feuille pleine hauteur calee sur la zone sure,\n   aucune transition de hauteur, segmenté toujours visible,\n   dock retire par .omc-fiche-ouverte sur la racine, barre\n   d'actions au pouce en bas de feuille. */\n.omc-fiche {\n  position: fixed; inset: 0; z-index: 70;\n  display: flex; flex-direction: column;\n  background: var(--omc-fond); color: var(--omc-texte);\n  overflow: hidden; overflow-x: hidden;\n  animation: omc-fiche-entre .38s cubic-bezier(.2, .85, .25, 1) both;\n}\n@keyframes omc-fiche-entre {\n  from { opacity: 0; transform: translateY(18px); }\n  to { opacity: 1; transform: none; }\n}\n.omc-fiche-tete {\n  display: flex; align-items: flex-start; gap: 10px;\n  padding: 10px 14px 8px; padding-top: var(--omc-reserve-haut);\n}\n.omc-fiche-titres { flex: 1 1 auto; min-width: 0; }\n.omc-fiche-sur {\n  font-size: 12px; font-weight: 700; color: var(--omc-accent-pale);\n  overflow-wrap: anywhere;\n}\n.omc-fiche-titre {\n  font-size: 19px; font-weight: 700; line-height: 1.25;\n  overflow-wrap: anywhere;\n}\n.omc-fiche-x {\n  flex: 0 0 auto; width: 44px; height: 44px; padding: 0;\n  justify-content: center;\n}\n/* Pastille statut en tete de fiche : une ligne, jamais cassee\n   en deux lignes etroites par un titre long a cote. */\n.omc-fiche-tete .omc-pastille {\n  white-space: nowrap; margin-top: 6px;\n}\n.omc-fiche .omc-segmente { margin: 4px 14px 10px; }\n.omc-fiche-scroll {\n  flex: 1 1 auto; overflow-y: auto; overflow-x: hidden;\n  padding: 4px 14px 172px;\n}\n.omc-barre-actions {\n  position: absolute; left: 14px; right: 14px;\n  bottom: var(--omc-marge-coin); z-index: 72;\n  display: flex; align-items: center; gap: 9px; padding: 6px;\n  border: 1px solid var(--omc-bord); border-radius: 999px;\n  background: var(--omc-verre);\n  backdrop-filter: blur(30px) saturate(1.4);\n  -webkit-backdrop-filter: blur(30px) saturate(1.4);\n  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);\n}\n.omc-barre-actions .omc-btn-action {\n  flex: 1 1 auto; min-height: 50px; font-size: 16px;\n  font-weight: 700;\n}\n.omc-btn-nav {\n  flex: 0 0 auto; width: 50px; height: 50px; padding: 0;\n  justify-content: center;\n}\n.omc-position {\n  flex: 0 0 auto; font-size: 12px; color: var(--omc-doux);\n  white-space: nowrap; padding-right: 6px;\n  font-variant-numeric: tabular-nums;\n}\n\n/* Barre chat au pouce, pleine largeur marges 14, fond verre,\n   segmenté ou question au-dessus du champ, envoi rond 34.\n   Monte au focus seulement, jamais pendant le geste tactile :\n   bouger au pointerdown deplacait la cible sous le doigt et\n   cassait le premier toucher sur iOS. */\n.omc-chat {\n  position: fixed; left: 14px; right: 14px;\n  bottom: var(--omc-marge-coin); z-index: 75;\n  will-change: transform;\n  transition: transform 0.25s cubic-bezier(0.32, 0.72, 0, 1);\n  background: var(--omc-verre); border: 1px solid var(--omc-bord);\n  border-radius: 18px; padding: 6px;\n  backdrop-filter: blur(26px) saturate(1.08);\n  -webkit-backdrop-filter: blur(26px) saturate(1.08);\n  box-shadow: 0 18px 45px rgba(0, 0, 0, 0.52);\n}\n.omc-chat-statut {\n  margin: 0; font-size: 13px; color: var(--omc-accent-pale);\n  display: flex; align-items: center; gap: 10px; min-height: 0;\n}\n.omc-chat-statut:not(:empty) { margin: 2px 6px 6px; }\n.omc-chat-statut.erreur { color: var(--omc-erreur); }\n.omc-chat-question {\n  margin: 4px 8px 8px; color: var(--omc-texte);\n  font-size: 14.5px; line-height: 1.45; overflow-wrap: anywhere;\n}\n.omc-chat-question-label {\n  display: block; color: var(--omc-accent2); font-size: 11px;\n  font-weight: 850; letter-spacing: 0.06em;\n  text-transform: uppercase; margin-bottom: 3px;\n}\n.omc-chat .omc-segmente {\n  background: rgba(0, 0, 0, 0.22); backdrop-filter: none;\n  -webkit-backdrop-filter: none;\n}\n.omc-chat-ligne {\n  display: flex; align-items: flex-end; gap: 6px;\n  padding: 2px 2px 0 8px;\n}\n.omc-chat-champ {\n  flex: 1 1 auto; min-width: 0; border: 0; background: transparent;\n  color: var(--omc-texte); padding: 9px 2px; font: inherit;\n  font-size: 16px; line-height: 1.25; resize: none;\n  max-height: 104px; outline: none;\n}\n.omc-chat-champ::placeholder { color: var(--omc-doux); opacity: 0.85; }\n.omc-chat-envoyer {\n  flex: 0 0 auto; width: 34px; height: 34px; margin-bottom: 2px;\n  border: 1px solid var(--omc-accent-fort); border-radius: 999px;\n  background: var(--omc-accent-doux); color: var(--omc-accent-pale);\n  font-size: 17px; font-weight: 800; padding: 0;\n  display: grid; place-items: center;\n}\n.omc-chat-envoyer:disabled { opacity: 0.35; cursor: default; }\n/* X natif clavier Obsidian 1.16 : bouton hors webview, aucun\n   CSS ne le retire. On compose avec : chat pleine largeur,\n   X integre a son coin bas droit, texte et segment reserves a\n   l'interieur, envoi 38 empile au-dessus du X aligne sur son\n   centre. La fenetre retrecie a ete refusee, ne pas la refaire.\n   Le plugin pose .omc-clavier-natif sur la racine quand le\n   clavier est ouvert en fiche avec chrome natif. */\n@media (max-width: 759px) {\n  .omc-clavier-natif .omc-chat { right: 14px; }\n  .omc-clavier-natif .omc-chat .omc-segmente { margin-right: 46px; }\n  .omc-clavier-natif .omc-chat-question { margin-right: 54px; }\n  .omc-clavier-natif .omc-chat-statut:not(:empty) {\n    padding-right: 46px;\n  }\n  .omc-clavier-natif .omc-chat-ligne { padding-right: 46px; }\n  .omc-clavier-natif .omc-chat-envoyer {\n    position: absolute; top: 6px; right: -2px; z-index: 2;\n    width: 38px; height: 38px; margin: 0;\n  }\n  .omc-clavier-natif .omc-chat:has(> .omc-chat-statut:not(:empty))\n    .omc-chat-envoyer { top: 34px; }\n}\n\n/* Autocomplete wikiliens : panneau au-dessus du champ, donc\n   au-dessus du clavier avec lui, toucher sans voler le focus. */\n.omc-autocomplete {\n  position: absolute; left: 0; right: 0;\n  bottom: calc(100% + 8px); z-index: 90;\n  display: flex; flex-direction: column; gap: 2px; padding: 6px;\n  border-radius: 16px; background: var(--omc-verre);\n  border: 1px solid var(--omc-bord);\n  backdrop-filter: blur(26px) saturate(1.08);\n  -webkit-backdrop-filter: blur(26px) saturate(1.08);\n  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.42);\n  max-height: 46dvh; overflow-y: auto;\n}\n.omc-autocomplete[hidden] { display: none; }\n.omc-autocomplete-choix {\n  display: flex; align-items: center; justify-content: flex-start;\n  gap: 10px; width: 100%;\n  min-height: 46px; padding: 7px 10px; border: 0;\n  border-radius: 11px; background: transparent;\n  color: var(--omc-texte); font: inherit; text-align: left;\n}\n.omc-autocomplete-choix.actif {\n  background: var(--omc-accent2-doux);\n  box-shadow: inset 0 0 0 1px var(--omc-accent2-fort);\n}\n.omc-autocomplete-type {\n  flex: 0 0 48px; color: var(--omc-accent2); font-size: 11px;\n  font-weight: 850; letter-spacing: 0.05em; text-transform: uppercase;\n}\n.omc-autocomplete-action .omc-autocomplete-type {\n  color: var(--omc-accent);\n}\n.omc-autocomplete-corps {\n  display: flex; flex-direction: column; min-width: 0;\n}\n.omc-autocomplete-corps strong {\n  font-size: 15px; line-height: 1.25; overflow-wrap: anywhere;\n}\n.omc-autocomplete-corps small {\n  color: var(--omc-doux); font-size: 12.5px; line-height: 1.25;\n  overflow-wrap: anywhere;\n}\n.omc-autocomplete-message {\n  margin: 4px 8px 6px; color: var(--omc-erreur);\n  font-size: 13px; line-height: 1.4;\n}\n\n@media (prefers-reduced-transparency: reduce) {\n  .omc-dock, .omc-pilule-verre, .omc-segmente,\n  .omc-panneau-filtres, .omc-barre-actions, .omc-chat,\n  .omc-autocomplete {\n    background: var(--omc-surface);\n    backdrop-filter: none; -webkit-backdrop-filter: none;\n  }\n}\n@media (prefers-reduced-motion: reduce) {\n  .omc-dock, .omc-utilitaire, .omc-sliders-haut, .omc-chat,\n  .omc-segmente-pastille, .omc-rangee {\n    transition: opacity 0.01s linear, visibility 0.01s linear;\n  }\n  .omc-chrome-masque .omc-dock,\n  .omc-chrome-masque .omc-utilitaire,\n  .omc-chrome-masque .omc-sliders-haut { transform: none; }\n  .omc-onglet:active, .omc-rangee:active { transform: none; }\n  .omc-vue-entre .omc-entete, .omc-vue-entre .omc-liste,\n  .omc-vue-entre .omc-rangee, .omc-fiche, .omc-panneau-filtres {\n    animation: none;\n  }\n}\n\n/* Apercu d'icone dans une suggestion autocomplete, @ icones\n   Card Maker, SVG sanitise par le plugin. */\n.omc-autocomplete-apercu {\n  flex: 0 0 34px; width: 34px; height: 34px;\n  display: grid; place-items: center;\n  border: 1px solid var(--omc-bord); border-radius: 9px;\n  background: var(--omc-surface-2); overflow: hidden;\n}\n.omc-autocomplete-apercu svg {\n  width: 26px; height: 26px; display: block;\n}\n}\n\n/* Pont plugin : actions discrètes et panneau d'édition injectés dans\n   la fiche livre. Réutilise les variables du gabarit (anthracite,\n   bordeaux, turquoise). Aucun encadré autour des actions.\n   commun.css des modules partagés est concaténé avant ce fichier\n   par build.py, en couche cascade pour ne jamais écraser une\n   règle locale, palette lectures posée sur body par le pont,\n   mêmes valeurs bordeaux et turquoise. L'anneau de focus du\n   gabarit, 3 px turquoise, est réaffirmé tel quel par-dessus\n   celui, plus fin, des composants partagés : aucun changement\n   visuel voulu dans cette adoption. */\nbody.omc button:focus-visible, body.omc input:focus-visible,\nbody.omc select:focus-visible, body.omc textarea:focus-visible,\nbody.omc [tabindex]:focus-visible{\n  outline:3px solid var(--turq);outline-offset:3px}\n\n/* Boutons a texte centres, v0.5.34, capture du 31 dec. 2026 :\n   chiffres Note colles a gauche dans leurs cercles, Non de\n   A relire, Impressions du segmente, Grand public et Fans\n   du genre. Cause : l'ancien reset commun .omc button en\n   couche cascade posait text-align inherit, et les classes\n   locales sans text-align ne le contredisaient pas, donc le\n   texte heritait de la gauche du parent. Le commun corrige\n   retire l'heritage, et ici chaque controle local a texte\n   pose son centrage explicitement, horizontal et vertical,\n   selectionne ou non, couleurs et semantique inchangées.\n   Rangées volontairement a gauche exclues : livre, candidat\n   ajout, autocomplete, valeur date, liens de note. */\n.pastille-note,.pastille-tier{display:grid;place-items:center;\n  text-align:center;padding:0}\n.micro-segment button,.barre-segment-choix,\n.segment-regards button,.constellation-bascule button,\n.strates-bascule button{display:flex;align-items:center;\n  justify-content:center;text-align:center}\n.segment-statut button{display:flex;flex-direction:column;\n  align-items:center;justify-content:center;text-align:center}\n.pont-bouton,.pont-aujourdhui,.micro-aujourdhui,\n.telechargement-annuler,.autocomplete-nouveau-creer,\n.autocomplete-nouveau-annuler,.tiers-actions>button,\n.tiers-rail button,.frise-decennies button,\n.navigation button{text-align:center}\n.barre-envoyer{display:grid;place-items:center}\n\n/* Nouvel UI Obsidian flottant, geometrie fixe. Plus aucune\n   logique monter descendre cacher selon le defilement.\n   Boutons du haut Obsidian gardes, titre masque cote plugin,\n   boutons filtre livres reset incorpores dans la rangee du\n   haut, entre les deux groupes de boutons Obsidian, centre\n   mesure dans le DOM parent et recu par message : haut et\n   bas de l'en-tete, bord droit du groupe de gauche, bord\n   gauche du groupe de droite. Defauts captures 402 px :\n   en-tete de 62 a 112, gauche finit a 64, droite commence\n   a 286, centre libre de 222 px pour la rangee de 176.\n   Bande du haut 100 % transparente : aucun fond, aucune\n   bordure, aucun flou de bande, le contenu defile dessous\n   et seuls les boutons en verre portent leur lisibilite.\n   Heure et batterie natives au-dessus, jamais touchees. */\n:root{--haut-entete:62px;--bas-entete:112px;--zone-sure:59px;\n  --ilot-bas:calc(var(--zone-sure) - 11px);\n  --haut-controles:max(62px,var(--haut-entete),calc(var(--ilot-bas) + 14px));\n  --bas-reserve:max(112px,var(--bas-entete));\n  --gauche-entete:64px;--droite-entete:286px;\n  --inset-bas-natif:82px;--zone-sure-bas:34px;\n  /* Positionnement v0.5.16 apprecie : pilules sous l'ilot,\n     navigation basse. Aucune reserve native complete, les\n     boutons Obsidian sont remasques cote plugin. Seule\n     concession, marge de coin : 18 px en bas et 14 px sur\n     les cotes degagent la courbure des coins iPhone sans\n     remonter le chat ni la navigation. */\n  --haut-chrome-ui:var(--haut-controles);\n  --marge-coin:18px;\n  --bas-chrome-ui:var(--marge-coin);\n  /* Dock pouce v0.5.21, descendu en v0.5.22 : Nicolas\n     n'a pas de probleme dans la zone du bas, donc pas de\n     reserve native basse : navigation a la marge de coin\n     de 18 px, pilules utilitaires au-dessus. Exception\n     demandee : les 3 sliders Constellations, Epoques,\n     Tiers restent en haut, sous la Dynamic Island, sans\n     titre Regards au-dessus, pas dans le dock bas. */\n  --dock-bas:var(--marge-coin);\n  --dock-utilitaire-bas:calc(var(--dock-bas) + 74px);\n  --segment-regards-haut:calc(var(--bas-reserve) + 8px);\n  --segment-regards-bas:calc(var(--segment-regards-haut) + 46px);\n  /* Reserve contenu v0.5.23 : juste sous la Dynamic Island.\n     Avant, bas-reserve 112 + 8 = contenu a y120, citation\n     a y143, grand vide en haut a chaque changement de page.\n     Maintenant zone sure 59 + 9 = contenu a y68, sous le\n     bas de l'ilot vers y48. Les sliders Regards restent\n     a y120, hors zone native, exception demandee. */\n  --reserve-contenu:calc(var(--zone-sure) + 9px)}\n.app{padding-top:var(--reserve-contenu)}\nhtml{scroll-padding-top:var(--reserve-contenu)}\n.app section,.app article{scroll-margin-top:var(--reserve-contenu)}\nbody.vue-epoques .app{padding-top:0}\n@media (max-width:759px){\n  /* Pilule filtres ancree au bord gauche de l'ecran, sous\n     l'ilot, jamais au groupe natif mesure : sa position ne\n     depend plus d'insets possiblement faux. */\n  .barre-outils{position:fixed;z-index:60;margin:0;padding:0;\n    top:auto;bottom:var(--dock-utilitaire-bas);\n    left:14px;right:auto;width:auto;\n    height:46px;\n    display:flex;align-items:flex-start;justify-content:flex-start;\n    pointer-events:none}\n  .barre-outils .barre-permanente{height:auto;justify-content:flex-start}\n  .barre-outils .actions-filtres{pointer-events:auto}\n  .barre-outils .panneau-filtres{position:absolute;top:auto;\n    bottom:calc(100% + 10px);\n    left:0;transform:none;\n    width:min(374px,calc(100vw - 28px));pointer-events:none}\n  .barre-outils .panneau-filtres.ouvert{pointer-events:auto}\n  .barre-outils .panneau-contenu{margin-top:0;\n    max-height:calc(100dvh - var(--dock-utilitaire-bas) -\n      var(--reserve-contenu) - 76px);\n    overflow-y:auto}\n  /* Regards : le gabarit place sa barre a y62 pleine largeur,\n     on la remet dans la rangee sous les boutons natifs. */\n  body.vue-regards .barre-outils{top:auto;\n    bottom:var(--dock-utilitaire-bas);left:14px;width:auto}\n  body.vue-regards .panneau-contenu{\n    max-height:calc(100dvh - var(--dock-utilitaire-bas) -\n      var(--reserve-contenu) - 76px)}\n  body.vue-encours .barre-outils{display:none}\n  /* Panneau filtres du dock : carte verre qui s'ouvre vers\n     le haut, recherche lisible, icone a taille normale. */\n  .barre-outils .panneau-contenu{background:var(--verre);\n    border:1px solid rgba(255,255,255,.14);border-radius:20px;\n    padding:14px;backdrop-filter:blur(30px) saturate(1.35);\n    -webkit-backdrop-filter:blur(30px) saturate(1.35);\n    box-shadow:0 18px 45px rgba(0,0,0,.52)}\n  .champ-recherche{display:flex;align-items:center;gap:8px;\n    border:1px solid var(--bord);border-radius:12px;\n    background:rgba(29,32,35,.92);padding:0 12px;margin-bottom:12px}\n  .champ-recherche svg{width:18px;height:18px;flex:0 0 auto;\n    color:var(--turq-pale)}\n  .champ-recherche input{flex:1;min-width:0;border:0;\n    background:transparent;color:var(--texte);font:inherit;\n    font-size:16px;min-height:45px;outline:none}\n}\n@media (min-width:760px){\n  .barre-outils{top:calc(var(--bas-reserve) + 4px)}\n}\n/* Les 3 sliders Constellations, Epoques, Tiers restent\n   en haut sous la Dynamic Island, aucun titre Regards\n   au-dessus. Filtres et Git vivent dans le dock\n   bas, contenu Regards sous les sliders. */\n.segment-regards{top:var(--segment-regards-haut)}\nbody.vue-regards .app{\n  padding-top:calc(var(--segment-regards-bas) + 8px)}\nbody.vue-epoques .app{padding-top:0}\nbody:not(.vue-epoques) .chrono-entete-reelle{display:none}\n/* En-tete Epoques compact v0.5.29, capture C139BB87 du\n   27 dec. 2026 : le contenu commencait trop bas. Sliders\n   Regards gardes en haut a y120-166, en-tete titre et\n   odometre reduit de 74 a 50 px juste dessous, scene\n   remontee d'autant, mini-densite et bascule Auteurs,\n   Esprit resserrees cote gabarit. Titre de la premiere\n   strate vers y325 et premiere veine vers y398 sur 402\n   par 874, contre y399 et y462 avant, axe des veines\n   ajoute compris. */\n.chrono-entete{position:fixed;left:0;right:0;z-index:40;\n  top:calc(var(--segment-regards-bas) + 8px);\n  height:50px;padding-top:6px}\n@media (max-width:759px){\n  .segment-regards{top:var(--segment-regards-haut);\n    bottom:auto;left:14px;right:14px;z-index:59}\n  body.vue-regards .app{\n    padding-bottom:calc(var(--dock-utilitaire-bas) + 80px)}\n}\n.chrono-entete-place{position:static;height:0;\n  visibility:hidden;pointer-events:none}\n.chrono-scene{scroll-padding-top:50px}\n#vue-epoques.active{\n  margin-top:calc(var(--segment-regards-bas) + 58px);\n  height:calc(100dvh - var(--segment-regards-bas) - 58px)}\n/* Epoques au scroll, v0.5.30, capture du 30 dec. 2026 :\n   le defilement masque les sliders Regards (y120 a 166),\n   mais l'en-tete fixe restait a y174 et la scene a y224,\n   grand vide anthracite en haut, premier contenu a y178.\n   Chrome masque, l'en-tete remonte a la reserve contenu\n   y68, juste sous la Dynamic Island comme les autres\n   vues, et la scene suit a y118 en gagnant 106 px de\n   hauteur. Sliders revenus, tout redescend. Titre et\n   odometre ne sont pas des controles, rien d'essentiel\n   n'entre dans la zone native du haut. Transition de\n   0,28 s, la meme que le fondu des sliders. */\n@media (max-width:759px){\n  .chrono-entete-reelle{transition:top .28s ease}\n  #vue-epoques.active{\n    transition:margin-top .28s ease,height .28s ease}\n  body.chrome-ui-cachee.vue-epoques .chrono-entete-reelle{\n    top:var(--reserve-contenu)}\n  body.chrome-ui-cachee.vue-epoques #vue-epoques.active{\n    margin-top:calc(var(--reserve-contenu) + 50px);\n    height:calc(100dvh - var(--reserve-contenu) - 50px)}\n}\n\n/* Fiche livre a position fixe : Nicolas aime la position\n   actuelle et le mouvement de la feuille quand les barres\n   basculent faisait tout sauter. La feuille et sa rangee\n   Termine ou En cours et X ne bougent donc plus jamais\n   selon l'etat des barres : hauteur maximale calee en\n   permanence sur la zone sure, position de l'etat barres\n   masquees, juste sous la zone sure, aucune transition de\n   hauteur. Pendant que la fiche est ouverte, le plugin\n   retire en fondu l'en-tete Obsidian et sa barre du bas,\n   classe explorateur-panneau-ouvert dans styles.css, et\n   gele l'etat des barres : l'en-tete ne recouvre ni le X\n   ni la feuille, rien ne se bat, et a la fermeture tout\n   revient en fondu sans que la feuille ait bouge. Meme\n   fixite pour le panneau Modifier, dans la feuille, et\n   pour l'ajout de livre, cale sur la zone sure lui aussi.\n   Geometrie captures, zone sure 54 : feuille et rangee a\n   y 58 dans les deux etats, X de 44 px a y 64. A\n   l'ouverture, le contenu commence tout de suite sous la\n   rangee, aucun grand espace vide au-dessus. Fond\n   anthracite uni, celui\n   de la feuille, prolonge au-dessus de l'en-tete par un\n   petit bandeau opaque : le texte de la note ne passe pas\n   derriere, rien ne passe sous l'heure, le X reste\n   cliquable. La poignee disparait. Alignement sur les\n   coins Obsidian garde : l'en-tete deborde de 8 px de\n   chaque cote de la marge de 20 px de la feuille, Termine\n   commence a x 12 comme le bord du bouton de gauche, le X\n   rond de 44 px finit a x 390, centre 368 comme le bouton\n   de droite, sur un ecran de 402. Le bandeau s'etend de\n   12 px de chaque cote, exactement jusqu'aux bords de la\n   feuille, jamais au-dela, et la feuille garde overflow-x\n   cache : aucun defilement horizontal. */\n.feuille{overflow-x:hidden;max-width:100%}\n.feuille .poignee{display:none}\n.entete-detail::before{content:\"\";position:absolute;left:-12px;right:-12px;\n  bottom:100%;height:18px;\n  background:var(--carte);pointer-events:none}\n@media (max-width:759px){\n  .feuille{max-height:calc(100dvh - var(--reserve-contenu) - 8px);\n    padding-top:6px;\n    transition:transform .38s cubic-bezier(.2,.85,.25,1)}\n  .entete-detail{top:0;padding:6px 0}\n}\n/* Epoques en strates d'auteurs, v0.5.28, en-tete compact\n   v0.5.29 : la scene defile\n   plein ecran sous l'en-tete fixe, mini-densite et bascule\n   Auteurs, Esprit en tete des strates, contenu derriere le\n   dock bas avec reserve en fin de liste. Plus aucun clip :\n   il mangeait la densite. Sliders Regards en haut et dock\n   bas inchanges, aucun bouton essentiel dans la zone\n   native du haut. */\n.chrono-scene{overflow-x:hidden}\n\n/* Navigation du bas a l'image des boutons Obsidian du\n   nouvel UI : pilule flottante en verre depoli, position\n   basse v0.5.16, juste la marge de coin en plus. Les\n   boutons Obsidian sont masques et remasques cote plugin,\n   aucune reserve native ne la remonte. */\n@media (max-width:759px){\n  .app{padding-bottom:calc(var(--dock-utilitaire-bas) + 80px)}\n  .navigation{left:14px;right:14px;z-index:60;\n    bottom:var(--dock-bas);\n    padding:5px;border-radius:999px;\n    border:1px solid rgba(255,255,255,.14);\n    background:color-mix(in srgb,var(--obsidian-modal-background,#2d3136) 72%,transparent);\n    backdrop-filter:blur(30px) saturate(1.4);\n    -webkit-backdrop-filter:blur(30px) saturate(1.4);\n    box-shadow:0 16px 40px rgba(0,0,0,.45)}\n  .navigation button{min-height:52px;border-radius:999px}\n  body.chrome-native .navigation,\n  body.chrome-native.nav-native-masquee .navigation{\n    bottom:var(--dock-bas)}\n  /* Navigation pleine largeur, cinq labels lisibles,\n     au-dessus de la zone native du bas. */\n  body.pont-actif .navigation{left:14px;right:14px}\n  body.pont-actif .navigation button{font-size:10.5px;\n    letter-spacing:-.02em;padding-left:0;padding-right:0;\n    white-space:nowrap}\n}\n.detail-couverture{position:relative}\n.couverture-cliquable{cursor:pointer;\n  -webkit-tap-highlight-color:transparent}\n.couverture-cliquable img,.couverture-cliquable .couverture-vide{\n  transition:transform .15s ease,opacity .15s ease}\n.couverture-cliquable:active img,\n.couverture-cliquable:active .couverture-vide{\n  transform:scale(.97);opacity:.85}\n.couverture-crayon{position:absolute;right:5px;bottom:5px;\n  display:block;padding:0;color:var(--turq-pale);opacity:.9;\n  pointer-events:none;\n  filter:drop-shadow(0 1px 3px rgba(0,0,0,.85))}\n.couverture-crayon svg{width:14px;height:14px;display:block}\n.pont{margin:8px 0 2px}\n.pont-actions{display:flex;justify-content:flex-end;gap:2px}\n.pont-icone{width:44px;height:44px;min-width:44px;border:0;\n  border-radius:999px;background:transparent;color:var(--turq);\n  display:grid;place-items:center;padding:0;cursor:pointer;opacity:.8;\n  -webkit-tap-highlight-color:transparent}\n.pont-icone svg{width:20px;height:20px;display:block}\n.pont-icone.secondaire{color:var(--accent)}\n.pont-icone:hover,.pont-icone:focus-visible{opacity:1}\n.pont-icone:active{transform:scale(.94)}\n.pont-icone[aria-expanded=\"true\"]{background:var(--accent-doux);opacity:1}\n.pont-bouton{min-height:44px;border:1px solid rgba(69,214,208,.45);\n  border-radius:999px;background:var(--turq-doux);color:var(--turq-pale);\n  padding:8px 16px;font-weight:750;cursor:pointer}\n.pont-bouton:active{transform:scale(.98)}\n.pont-form{margin-top:6px;padding-top:14px;\n  border-top:1px solid var(--bord);display:grid;gap:12px}\n.pont-form[hidden]{display:none}\n.pont-form .pont-actions{justify-content:flex-end}\n.pont-grille{display:grid;grid-template-columns:1fr 1fr;gap:12px}\n@media (max-width:560px){.pont-grille{grid-template-columns:1fr}}\n.pont-champ{display:grid;gap:6px}\n.pont-champ label{font-size:12px;font-weight:800;letter-spacing:.06em;\n  text-transform:uppercase;color:var(--turq)}\n.pont-champ input,.pont-champ textarea{width:100%;border:1px solid var(--bord);\n  border-radius:12px;background:var(--carte);color:var(--texte);\n  padding:10px 12px;font:inherit;font-size:16px}\n.pont-champ textarea{min-height:110px;resize:vertical;line-height:1.45}\n.pont-date{display:flex;gap:8px}\n.pont-date input{flex:1;min-width:0}\n.pont-aujourdhui{flex:0 0 auto;border:1px solid var(--bord);border-radius:12px;\n  background:var(--carte-2);color:var(--texte);padding:8px 12px;\n  font-weight:700;cursor:pointer;min-height:44px}\n.pont-statut{margin:0;font-size:13.5px;color:var(--doux);min-height:1.2em}\n.pont-statut.erreur{color:var(--accent)}\n.pont-statut.ok{color:var(--turq-pale)}\n\n/* Ajout de livre : panneau plein écran, candidats.\n   Mêmes variables que le gabarit, aucun dégradé. */\n.ajout-voile{position:fixed;inset:0;z-index:80;background:rgba(10,12,13,.72);\n  display:flex;align-items:flex-end;justify-content:center}\n.ajout-panneau{background:var(--fond);color:var(--texte);width:min(680px,100%);\n  max-height:calc(100% - env(safe-area-inset-top, 0px));\n  overflow-y:auto;border-radius:22px 22px 0 0;\n  border:1px solid var(--bord);border-bottom:0;\n  padding:18px 18px calc(22px + env(safe-area-inset-bottom, 0px));\n  box-sizing:border-box}\n@media (min-width:760px){\n  .ajout-voile{align-items:center}\n  .ajout-panneau{border-radius:22px;border-bottom:1px solid var(--bord);\n    max-height:92%}\n}\n.ajout-entete{position:sticky;top:-18px;z-index:2;\n  display:flex;align-items:center;justify-content:space-between;\n  gap:12px;margin:0 -18px 6px;padding:18px 18px 10px;\n  background:var(--fond)}\n.ajout-entete h3{margin:0;font-size:22px}\n.ajout-aide{color:var(--doux);line-height:1.45;margin:8px 0 14px}\n.ajout-form{border-top:0;padding-top:4px}\n.ajout-form select{width:100%;border:1px solid var(--bord);\n  border-radius:12px;background:var(--carte);color:var(--texte);\n  padding:10px 12px;font:inherit;font-size:16px;min-height:44px}\n.ajout-actions{justify-content:flex-end;flex-wrap:wrap;gap:8px}\n.pont-bouton.secondaire-bouton{border-color:var(--bord);\n  background:transparent;color:var(--texte)}\n.pont-bouton[disabled]{opacity:.45;cursor:default}\n.ajout-provenance{font-size:12px;color:var(--doux)}\n.ajout-sources p{margin:6px 0;color:var(--doux)}\n.ajout-sources span{color:var(--turq-pale);font-weight:700}\n.ajout-secours{border:1px solid rgba(229,138,168,.5);\n  background:var(--accent-doux);border-radius:16px;padding:14px;\n  margin:12px 0;display:grid;gap:10px}\n.ajout-secours p{margin:0;line-height:1.45}\n.ajout-doublon span{color:var(--doux)}\n.ajout-lien{border:0;background:transparent;color:var(--turq);\n  font:inherit;font-weight:750;cursor:pointer;padding:6px 4px}\n.ajout-candidats{display:grid;gap:10px;margin:12px 0}\n.ajout-candidat{display:flex;gap:14px;align-items:stretch;text-align:left;\n  width:100%;border:1px solid var(--bord);border-radius:16px;\n  background:var(--carte);color:var(--texte);padding:12px;cursor:pointer;\n  font:inherit;-webkit-tap-highlight-color:transparent}\n.ajout-candidat:active{transform:scale(.99)}\n.ajout-couverture{width:56px;min-width:56px;height:84px;object-fit:cover;\n  border-radius:8px;background:var(--carte-2);display:block}\n.ajout-couverture.absente{background:var(--carte-2);\n  border:1px dashed var(--bord)}\n.ajout-couverture.grande{width:84px;min-width:84px;height:126px}\n.ajout-candidat-texte{display:grid;gap:4px;align-content:start;min-width:0}\n.ajout-candidat-titre{font-weight:800;font-size:17px;line-height:1.25}\n.ajout-sous{color:var(--doux);font-weight:600}\n.ajout-candidat-auteurs{color:var(--turq-pale)}\n.ajout-candidat-meta{color:var(--doux);font-size:13.5px;line-height:1.4}\n.ajout-badges{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}\n.ajout-badge{font-size:11.5px;font-weight:800;letter-spacing:.04em;\n  text-transform:uppercase;border:1px solid var(--bord);\n  border-radius:999px;padding:3px 9px;color:var(--doux)}\n.ajout-badge.exact{border-color:rgba(69,214,208,.6);\n  color:var(--turq-pale);background:var(--turq-doux)}\n.ajout-badge.autre{border-color:rgba(229,138,168,.55);\n  color:var(--accent);background:var(--accent-doux)}\n.ajout-badge.audio{border-color:rgba(229,138,168,.55);\n  color:var(--accent)}\n.ajout-choisi{display:flex;gap:14px;align-items:flex-start;margin:10px 0 4px}\n\n/* Édition v0.3.2, barre refondue en v0.3.3 sur capture :\n   workflow adoré, boîte de texte laide et toggle de\n   destination clunky. Segmenté deux choix toujours visibles,\n   Impressions et Citations, sélection évidente, champ intégré\n   sans boîte séparée, fond verre dépoli de la famille des\n   autres contrôles, placeholder court sur une seule ligne,\n   envoi discret de 34 px comme les petits boutons subtils.\n   Avant, capture 1206 par 2622, échelle 3 : barre d'environ\n   68 px CSS, pastille Impressions d'environ 112 px, boîte\n   grise séparée, placeholder enroulé et coupé sur deux\n   lignes, flèche de 48 px. */\n.feuille{padding-bottom:calc(172px + var(--marge-coin))}\n.barre-ajout{position:fixed;left:14px;right:14px;z-index:75;\n  will-change:transform;\n  /* Monte au focus, jamais pendant le geste tactile, en\n     transition douce synchronisee avec l'animation du clavier\n     iOS, environ 250 ms, courbe proche du systeme. Bouger au\n     pointerdown deplacait la cible sous le doigt et cassait le\n     premier toucher sur iOS, diagnostic v0.4.3. */\n  transition:transform .25s cubic-bezier(.32,.72,0,1),right .25s ease;\n  bottom:var(--marge-coin);\n  background:var(--verre);border:1px solid var(--bord);\n  border-radius:18px;padding:6px;\n  backdrop-filter:blur(26px) saturate(1.08);\n  -webkit-backdrop-filter:blur(26px) saturate(1.08);\n  box-shadow:0 18px 45px rgba(0,0,0,.52);box-sizing:border-box}\n.barre-ajout-statut{margin:0;font-size:13px;color:var(--turq-pale);\n  display:flex;align-items:center;gap:10px;min-height:0}\n.barre-ajout-statut:not(:empty){margin:2px 6px 6px}\n.barre-ajout-statut.erreur{color:var(--accent)}\n.barre-segment{position:relative;display:flex;gap:2px;padding:2px;\n  border:1px solid var(--bord);border-radius:999px;\n  background:rgba(0,0,0,.22)}\n.barre-segment-pastille{position:absolute;top:2px;bottom:2px;left:2px;\n  width:calc(50% - 3px);border-radius:999px;\n  background:var(--turq-doux);\n  box-shadow:inset 0 0 0 1px rgba(69,214,208,.45);\n  transition:transform .25s ease;pointer-events:none}\n.barre-segment[data-destination=\"Citations\"]\n  .barre-segment-pastille{transform:translateX(calc(100% + 2px))}\n.barre-segment-choix{position:relative;z-index:1;flex:1;\n  min-height:34px;border:0;\n  border-radius:999px;background:transparent;color:var(--doux);\n  padding:6px 10px;font:inherit;font-size:13.5px;font-weight:700;\n  cursor:pointer;-webkit-tap-highlight-color:transparent;\n  transition:color .25s ease}\n.barre-segment-choix.active{color:var(--turq-pale)}\n.barre-ajout-ligne{display:flex;align-items:flex-end;gap:6px;\n  padding:2px 2px 0 8px}\n#barre-ajout-champ{flex:1;min-width:0;border:0;background:transparent;\n  color:var(--texte);padding:9px 2px;font:inherit;font-size:16px;\n  line-height:1.25;resize:none;max-height:104px;\n  box-sizing:border-box;outline:none}\n#barre-ajout-champ::placeholder{color:var(--doux);opacity:.85}\n.barre-envoyer{flex:0 0 auto;width:34px;height:34px;margin-bottom:2px;\n  border:1px solid rgba(69,214,208,.45);border-radius:999px;\n  background:var(--turq-doux);color:var(--turq-pale);\n  font-size:17px;font-weight:800;cursor:pointer;padding:0}\n.barre-envoyer[disabled]{opacity:.35;cursor:default}\n\n/* Progression de téléchargement de couverture, v0.3.3 :\n   étape, transport, octets, temps écoulé, piste et Annuler,\n   dans le panneau, jamais d'attente muette. */\n.pont-statut.telechargement{display:flex;flex-wrap:wrap;\n  align-items:center;gap:8px 10px;color:var(--turq-pale)}\n.telechargement-texte{flex:1 1 100%;font-size:13.5px;line-height:1.4}\n.telechargement-piste{flex:1;height:5px;border-radius:999px;\n  background:rgba(69,214,208,.16);overflow:hidden;display:block}\n.telechargement-remplissage{display:block;height:100%;\n  border-radius:999px;background:var(--turq);\n  transition:width .25s ease}\n.telechargement-remplissage.indetermine{width:38%;\n  animation:telechargement-va-et-vient 1.2s ease-in-out infinite}\n@keyframes telechargement-va-et-vient{\n  0%{transform:translateX(-60%)}\n  50%{transform:translateX(170%)}\n  100%{transform:translateX(-60%)}\n}\n.telechargement-annuler{flex:0 0 auto;min-height:36px;\n  border:1px solid rgba(229,138,168,.55);border-radius:999px;\n  background:var(--accent-doux);color:var(--accent);\n  padding:6px 14px;font:inherit;font-size:13.5px;font-weight:750;\n  cursor:pointer}\n.telechargement-annuler[disabled]{opacity:.45;cursor:default}\n.section-touchable{cursor:pointer;border-radius:14px;\n  -webkit-tap-highlight-color:transparent}\n.section-touchable:active{background:rgba(69,214,208,.06)}\n.section-crayon{float:right;color:var(--accent);opacity:.75;\n  font-size:14px;pointer-events:none}\n.section-vide-texte{color:var(--doux);font-style:italic}\n.pont-micro{display:grid;gap:8px;margin-top:4px}\n.micro-ligne{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.micro-libelle{flex:0 0 74px;font-size:12px;font-weight:800;\n  letter-spacing:.06em;text-transform:uppercase;color:var(--turq)}\n.pastilles-note{display:flex;gap:2px;flex-wrap:wrap;flex:1 1 100%}\n.pastille-note{width:34px;height:34px;border:1px solid var(--bord);\n  border-radius:999px;background:transparent;color:var(--doux);\n  font:inherit;font-size:13.5px;font-weight:750;cursor:pointer;padding:0}\n.pastille-note.active{background:var(--turq-doux);\n  border-color:rgba(69,214,208,.6);color:var(--turq-pale)}\n.micro-valeur{border:0;background:transparent;color:var(--texte);\n  font:inherit;font-weight:650;cursor:pointer;padding:8px 4px;\n  min-height:44px;text-align:left}\n.micro-aujourdhui{border:1px solid var(--bord);border-radius:999px;\n  background:var(--carte-2);color:var(--texte);padding:6px 12px;\n  font:inherit;font-size:13px;font-weight:700;cursor:pointer;\n  min-height:36px}\n.edition-voile{position:fixed;inset:0;z-index:78;\n  background:rgba(10,12,13,.72);display:flex;align-items:flex-end;\n  justify-content:center}\n.edition-panneau{background:var(--fond);color:var(--texte);\n  width:min(680px,100%);height:calc(100dvh - var(--zone-sure) - 12px);\n  display:flex;flex-direction:column;gap:10px;\n  border-radius:22px 22px 0 0;border:1px solid var(--bord);\n  border-bottom:0;box-sizing:border-box;\n  padding:14px 18px calc(16px + env(safe-area-inset-bottom))}\n.edition-voile.micro{align-items:flex-end}\n.micro-panneau{height:auto}\n.edition-entete{display:flex;align-items:center;gap:8px}\n.edition-entete h3{margin:0;margin-right:auto;font-size:20px}\n#edition-texte{flex:1;min-height:0;width:100%;border:1px solid var(--bord);\n  border-radius:14px;background:var(--carte);color:var(--texte);\n  padding:12px;font:inherit;font-size:16px;line-height:1.5;\n  resize:none;box-sizing:border-box}\n@media (min-width:760px){\n  .barre-ajout{left:auto;right:24px;width:min(560px,92vw)}\n  .edition-voile{align-items:center}\n  .edition-panneau{border-radius:22px;border-bottom:1px solid var(--bord);\n    height:min(760px,92dvh)}\n  .micro-panneau{height:auto}\n}\n\n/* Micro-édition tier et toggles de la fiche, même famille que les\n   pastilles de note. */\n.pastilles-tier{display:flex;gap:6px;flex-wrap:wrap}\n.pastille-tier{width:38px;height:38px;border:1px solid var(--bord);\n  border-radius:999px;background:transparent;color:var(--doux);\n  font-weight:900;cursor:pointer}\n.pastille-tier.active{background:var(--turq-doux);color:var(--turq-pale);\n  border-color:rgba(69,214,208,.55)}\n.micro-segment{position:relative;display:flex;gap:2px;padding:2px;flex:1;\n  max-width:340px;border:1px solid var(--bord);border-radius:999px;\n  background:rgba(0,0,0,.22)}\n.micro-segment button{position:relative;z-index:1;flex:1;min-height:34px;\n  border:0;border-radius:999px;background:transparent;color:var(--doux);\n  padding:5px 8px;font:inherit;font-size:13px;font-weight:700;\n  cursor:pointer;white-space:nowrap;transition:color .25s ease,background .25s ease}\n.micro-segment button.active{background:var(--turq-doux);color:var(--turq-pale);\n  box-shadow:inset 0 0 0 1px rgba(69,214,208,.45)}\n.micro-segment button.active.bordeaux{background:var(--accent-doux);\n  color:#f2bfd1;box-shadow:inset 0 0 0 1px rgba(229,138,168,.5)}\n.micro-libelle{flex-basis:92px;white-space:nowrap}\n\n/* Revisite et question d'introspection, v0.5.2. Revisite est le\n   quatrieme segment de Regards, sans barre de filtres, contenu\n   juste sous le segmente fixe. Dans la fiche d'un livre termine,\n   la question remplace le segmente Impressions et Citations,\n   meme barre, meme mecanique clavier. */\n.barre-question{margin:4px 8px 8px;color:var(--texte);\n  font-size:14.5px;line-height:1.45}\n.barre-question::before{content:\"Question d’introspection\";\n  display:block;color:var(--turq);font-size:11px;font-weight:850;\n  letter-spacing:.06em;text-transform:uppercase;margin-bottom:3px}\n\n/* Contexte avant lecture, v0.5.4 : label et placeholder courts,\n   une seule ligne sur mobile, aucun wrap. */\n.barre-contexte .barre-question{color:var(--turq);font-weight:800;white-space:nowrap;overflow:hidden;\n  font-size:13.5px;line-height:1.25;margin:4px 8px 6px}\n.barre-contexte .barre-question::before{content:none}\n.barre-contexte #barre-ajout-champ{white-space:nowrap;overflow:hidden}\n\n/* Autocomplete liens [[ et @, v0.5.6. Panneau au-dessus de la\n   boite rapide, donc au-dessus du clavier avec elle, et dans le\n   panneau d'edition de section. Toucher sans voler le focus. */\n.autocomplete-liens{position:absolute;left:0;right:0;\n  bottom:calc(100% + 8px);z-index:90;display:flex;\n  flex-direction:column;gap:2px;padding:6px;border-radius:16px;\n  background:var(--verre);border:1px solid var(--bord);\n  backdrop-filter:blur(26px) saturate(1.08);\n  -webkit-backdrop-filter:blur(26px) saturate(1.08);\n  box-shadow:0 18px 44px rgba(0,0,0,.42);max-height:46dvh;\n  overflow-y:auto}\n.autocomplete-liens[hidden]{display:none}\n.edition-panneau{position:relative}\n.edition-panneau .autocomplete-liens{left:18px;right:18px;\n  bottom:calc(76px + env(safe-area-inset-bottom))}\n.autocomplete-choix{display:flex;align-items:center;gap:10px;\n  width:100%;min-height:46px;padding:7px 10px;border:0;\n  border-radius:11px;background:transparent;color:var(--texte);\n  font:inherit;text-align:left;cursor:pointer}\n.autocomplete-choix.actif{background:var(--accent-doux);\n  box-shadow:inset 0 0 0 1px rgba(229,138,168,.45)}\n.autocomplete-type{flex:0 0 48px;color:var(--accent);\n  font-size:11px;font-weight:850;letter-spacing:.05em;\n  text-transform:uppercase}\n.autocomplete-corps{display:flex;flex-direction:column;min-width:0}\n.autocomplete-corps strong{font-size:15px;line-height:1.25;\n  overflow-wrap:anywhere}\n.autocomplete-corps small{color:var(--doux);font-size:12.5px;\n  line-height:1.25;overflow-wrap:anywhere}\n\n/* Sous-titres de section de la fiche en bordeaux, v0.5.6.\n   Contexte garde son turquoise demande dans le chat rapide. */\n.edition-entete h3{color:var(--accent)}\n.barre-question::before{color:var(--accent)}\n\n/* Nouveau theme depuis l'autocomplete, v0.5.7. */\n.autocomplete-action .autocomplete-type{color:var(--turq)}\n.autocomplete-message{margin:4px 8px 6px;color:var(--accent);\n  font-size:13px;line-height:1.4}\n.autocomplete-nouveau{padding:8px}\n.autocomplete-nouveau-label{display:block;color:var(--turq);\n  font-size:12px;font-weight:850;letter-spacing:.05em;\n  text-transform:uppercase;margin-bottom:8px}\n.autocomplete-nouveau-rangee{display:flex;gap:8px;align-items:center}\n.autocomplete-nouveau-nom{flex:1;min-width:0;min-height:44px;\n  border:1px solid var(--bord);border-radius:12px;\n  background:rgba(29,32,35,.88);color:var(--texte);\n  padding:10px 12px;font:inherit;font-size:16px}\n.autocomplete-nouveau-creer,.autocomplete-nouveau-annuler{\n  min-height:44px;border-radius:12px;padding:8px 13px;\n  font:inherit;font-weight:800;cursor:pointer}\n.autocomplete-nouveau-creer{border:1px solid rgba(69,214,208,.55);\n  background:var(--turq-doux);color:var(--turq-pale)}\n.autocomplete-nouveau-annuler{border:1px solid var(--bord);\n  background:transparent;color:var(--doux)}\n\n/* Constellations v0.5.23 : titre et sous-titre retires, le\n   slider du haut dit deja ou on est. Toggle Themes, Livres\n   en overlay sur le ciel, ciel etendu du bas des sliders\n   jusqu'a la marge de coin, derriere le dock, paragraphes\n   juste dessous au defilement. Avant, titre y208 a 278,\n   bascule y288 a 330, ciel y330. Maintenant ciel des\n   y174, bascule overlay vers y182, ciel 682 px sur 874. */\n#vue-themes .titre-vue{display:none}\n#vue-themes .agregats{margin-top:-12px}\n.constellation-carte{position:relative}\n.constellation-bascule{position:absolute;top:8px;left:50%;\n  transform:translateX(-50%);z-index:3;margin:0}\n.constellation{height:clamp(420px,calc(100dvh - var(--segment-regards-bas) - 8px - var(--marge-coin)),900px)}\n@media (max-width:759px){\n  .citation-entete{padding-top:2px}\n}\n\n/* Obsidian 1.16 native : pas de reserve d'inset, Nicolas\n   ne veut pas voir les boutons natifs, le plugin les\n   remasque quand un tap les revele. Chat et navigation\n   gardent seulement la marge de coin. */\nbody.chrome-native .barre-ajout{bottom:var(--marge-coin)}\nbody.chrome-native .feuille{\n  padding-bottom:calc(172px + var(--marge-coin))}\nbody.chrome-native .ajout-panneau{\n  padding-bottom:calc(42px + var(--marge-coin))}\n/* Git et X fusionnes a droite du dock pouce, restaures\n   en v0.5.24 comme en v0.5.22 : Nicolas les aimait bien,\n   le chevauchement vu sur capture etait le C du clavier,\n   pas le X. Meme rangee utilitaire que les filtres. */\n.actions-explorateur{position:fixed;right:14px;z-index:60;\n  top:auto;bottom:var(--dock-utilitaire-bas);\n  display:flex;flex-direction:row;gap:0;padding:3px;\n  border-radius:999px;border:1px solid rgba(255,255,255,.14);\n  background:color-mix(in srgb,var(--obsidian-modal-background,#2d3136) 72%,transparent);color:var(--obsidian-text-normal,var(--texte));\n  backdrop-filter:blur(30px) saturate(1.4);\n  -webkit-backdrop-filter:blur(30px) saturate(1.4);\n  box-shadow:0 16px 40px rgba(0,0,0,.45)}\n/* Fiche ouverte : tout le dock iframe se retire, filtres,\n   Git et X, sliders Regards et navigation, aucun element\n   derriere le chat ni son envoi, clavier ouvert ou non.\n   Le X rond vu sur capture FC864DC2 le 27 dec. 2026,\n   diametre 45 px a droite au-dessus du clavier, n'est pas\n   cette pilule : c'est le bouton natif Obsidian parent,\n   hors iframe, que display none ici ne peut pas atteindre.\n   Le parent tente son remasquage meme clavier ouvert en\n   fiche, et le chat reserve sa place a droite en repli. */\nbody.detail-ouvert .barre-outils,\nbody.detail-ouvert .actions-explorateur,\nbody.detail-ouvert .segment-regards,\nbody.detail-ouvert .navigation,\nbody.retro-ouverte .actions-explorateur{display:none!important}\n/* X natif clavier, v0.5.26 : ce X rond ferme le clavier.\n   Bouton natif Obsidian hors webview, aucun CSS ni API de\n   plugin ne peut le retirer, hideNavigation ne vise que\n   la navigation. Capture 1206 par 2622, echelle 3 vers\n   402 par 874 : X environ x348 a 393, y495 a 538, centre\n   x371, diametre 45, bas a 8 px du clavier. La v0.5.25\n   retrecissait la fenetre a right 68, laid selon Nicolas.\n   Maintenant fenetre pleine largeur x14 a 388, le X est\n   integre a son coin bas droit, texte reserve a\n   l'interieur, et l'envoi monte au-dessus du X, aligne\n   sur son centre, comme une pile : envoi 38 px x352 a\n   390, centre x371, a hauteur du segment. Segment et\n   question laissent la place de la pile a droite. */\n@media (max-width:759px){\n  body.detail-ouvert.clavier-actif.chrome-native .barre-ajout{\n    right:14px}\n  body.detail-ouvert.clavier-actif.chrome-native .barre-segment{\n    margin-right:46px}\n  body.detail-ouvert.clavier-actif.chrome-native .barre-question{\n    margin-right:54px}\n  body.detail-ouvert.clavier-actif.chrome-native\n    .barre-ajout-statut:not(:empty){padding-right:46px}\n  body.detail-ouvert.clavier-actif.chrome-native\n    .barre-ajout-ligne{padding-right:46px}\n  body.detail-ouvert.clavier-actif.chrome-native .barre-envoyer{\n    position:absolute;top:6px;right:-2px;z-index:2;\n    width:38px;height:38px;margin:0}\n  body.detail-ouvert.clavier-actif.chrome-native\n    .barre-ajout:has(>.barre-ajout-statut:not(:empty))\n    .barre-envoyer{top:34px}\n}\n.actions-explorateur button{position:relative;width:40px;height:40px;\n  padding:0;border:0;border-radius:999px;background:transparent;\n  color:inherit;cursor:pointer;display:grid;place-items:center;\n  -webkit-tap-highlight-color:transparent}\n.actions-explorateur .separateur-actions{width:0;\n  align-self:stretch;margin:7px 0;\n  border-left:1px solid rgba(255,255,255,.14)}\n.actions-explorateur button:active{transform:scale(.94);\n  background:rgba(255,255,255,.08)}\n.actions-explorateur svg{width:20px;height:20px;display:block}\n/* Chrome UI, dock pouce v0.5.22 : tap dans le vide bascule\n   filtres, Git et X, segment Regards et navigation,\n   defilement les masque. Aucun controle essentiel dans\n   la zone native du haut. Fondu et glissement doux,\n   aucun saut de contenu, zones reservees dans les\n   deux etats.\n   Le chat de fiche ne fait pas partie de ce chrome. */\n@media (max-width:759px){\n  .barre-outils,.actions-explorateur,.segment-regards,.navigation{\n    transition:opacity .28s ease,transform .28s ease,\n      visibility .28s ease}\n  body.chrome-ui-cachee .barre-outils,\n  body.chrome-ui-cachee .actions-explorateur{\n    opacity:0;visibility:hidden;pointer-events:none;\n    transform:translateY(14px)}\n  body.chrome-ui-cachee .segment-regards{\n    opacity:0;visibility:hidden;pointer-events:none;\n    transform:translateY(-14px)}\n  body.chrome-ui-cachee .barre-outils .actions-filtres,\n  body.chrome-ui-cachee .barre-outils .panneau-filtres{\n    pointer-events:none}\n  body.chrome-ui-cachee .navigation{\n    opacity:0;visibility:hidden;pointer-events:none;\n    transform:translateY(18px)}\n}\n@media (prefers-reduced-transparency:reduce){\n  .navigation,.actions-explorateur{background:var(--carte);\n    backdrop-filter:none;-webkit-backdrop-filter:none}\n}\n@media (prefers-reduced-motion:reduce){\n  .barre-outils,.actions-explorateur,.segment-regards,.navigation{\n    transition:opacity .01s linear,visibility .01s linear}\n  body.chrome-ui-cachee .barre-outils,\n  body.chrome-ui-cachee .actions-explorateur,\n  body.chrome-ui-cachee .segment-regards,\n  body.chrome-ui-cachee .navigation{transform:none}\n  .actions-explorateur button{transition:none}\n  .actions-explorateur button:active{transform:none}\n  .chrono-entete-reelle,#vue-epoques.active{transition:none}\n}\n@media (min-width:760px){\n  .actions-explorateur{top:24px;bottom:auto}\n  .actions-explorateur button{height:44px}\n}\n</style>\n<script>\n/*\n * Module partage obsidian-iphone-utils : icones SVG inline.\n * Une seule famille : viewBox 0 0 24 24, fill none, stroke\n * currentColor, trait 2, bouts et jointures arrondis. La couleur\n * vient du bouton, jamais codee dans l'icone. Copie vendoree,\n * voir src/shared/VERSION et le script de synchronisation.\n */\nconst IconesPartagees = (() => {\n  const PATHS = {\n    apercu:\n      '<path d=\"M4 20V10\"/><path d=\"M10 20V4\"/><path d=\"M16 20v-7\"/>' +\n      '<path d=\"M22 20H2\"/>',\n    cartes:\n      '<path d=\"M12 3l9 5-9 5-9-5z\"/><path d=\"M3 13l9 5 9-5\"/>',\n    sets:\n      '<rect x=\"3\" y=\"7\" width=\"13\" height=\"13\" rx=\"2\"/>' +\n      '<path d=\"M8 7V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2\"/>',\n    revision:\n      '<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M8.5 12.5l2.5 2.5 4.5-5\"/>',\n    filtres: '<path d=\"M4 5h16l-6 7v5l-4 2v-7z\"/>',\n    // Arc antihoraire ouvert aux trois quarts, pointe detachee de la\n    // base : le modele de reinitialisation retenu dans l'explorateur.\n    reinitialiser:\n      '<path d=\"M19.5 9.5A8 8 0 1 0 20 13\"/>' +\n      '<path d=\"M20.5 3.5v5h-5\"/>',\n    git:\n      '<circle cx=\"6\" cy=\"6\" r=\"3\"/><circle cx=\"6\" cy=\"18\" r=\"3\"/>' +\n      '<circle cx=\"18\" cy=\"8\" r=\"3\"/>' +\n      '<path d=\"M6 9v6M18 11c0 4-5 3-8 5\"/>',\n    x: '<path d=\"M6 6l12 12M18 6L6 18\"/>',\n    precedent: '<path d=\"M15 5l-7 7 7 7\"/>',\n    suivant: '<path d=\"M9 5l7 7-7 7\"/>',\n    retour: '<path d=\"M19 12H5\"/><path d=\"M11 18l-6-6 6-6\"/>',\n    recherche: '<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M21 21l-4.3-4.3\"/>',\n    recharger:\n      '<path d=\"M21 12a9 9 0 1 1-2.64-6.36\"/><path d=\"M21 3v6h-6\"/>',\n    exporter:\n      '<path d=\"M12 3v12\"/><path d=\"M6 11l6 6 6-6\"/><path d=\"M4 21h16\"/>',\n    modifier: '<path d=\"M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5z\"/>',\n    check: '<path d=\"M4 12.5l5 5L20 6.5\"/>',\n    question:\n      '<path d=\"M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.8.3-.9 1-.9 1.7\"/>' +\n      '<circle cx=\"12\" cy=\"17.5\" r=\"0.5\" fill=\"currentColor\"/>',\n    face: '<rect x=\"5\" y=\"3\" width=\"14\" height=\"18\" rx=\"2\"/><path d=\"M9 8h6M9 12h6\"/>',\n    envoyer: '<path d=\"M12 19V5\"/><path d=\"M5 12l7-7 7 7\"/>',\n    plus: '<path d=\"M12 5v14M5 12h14\"/>',\n  };\n\n  function svg(name, taille) {\n    const t = taille || 20;\n    return (\n      '<svg viewBox=\"0 0 24 24\" width=\"' + t + '\" height=\"' + t +\n      '\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" ' +\n      'stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\">' +\n      (PATHS[name] || \"\") + \"</svg>\"\n    );\n  }\n\n  return { PATHS, svg };\n})();\n\n\n/*\n * Module partage obsidian-iphone-utils : composants UI mobiles\n * debugues dans l'explorateur de lectures et repris par Card\n * Maker, parametres par palette (variables --omc-* de\n * commun.css) et par contenu (options). Aucun framework, aucun\n * contenu de plugin code ici : onglets, familles, titres et\n * actions arrivent en parametres.\n *\n * Chaque fonction rend un element DOM construit avec le\n * document fourni (options.document, defaut document global),\n * ce qui permet l'iframe de l'explorateur comme la vue directe\n * de Card Maker. Les icones viennent de icones.js si charge\n * avant, sinon options.icone(nom, taille) -> HTML.\n * Classes omc- de commun.css, prefixe supplementaire possible\n * par options.classe, les classes du plugin restent a lui.\n * Copie vendoree, voir src/shared/VERSION.\n */\nconst ComposantsPartages = (() => {\n  function docDe(options) {\n    return (options && options.document) ||\n      (typeof document !== \"undefined\" ? document : null);\n  }\n  function h(doc, tag, classe, texte) {\n    const node = doc.createElement(tag);\n    if (classe) node.className = classe;\n    if (texte !== undefined && texte !== null) node.textContent = texte;\n    return node;\n  }\n  function iconeHtml(options, nom, taille) {\n    if (options && typeof options.icone === \"function\") {\n      return options.icone(nom, taille || 20);\n    }\n    if (typeof IconesPartagees !== \"undefined\") {\n      return IconesPartagees.svg(nom, taille || 20);\n    }\n    return \"\";\n  }\n  function spanIcone(doc, options, nom, taille) {\n    const span = h(doc, \"span\", \"omc-icone\");\n    span.setAttribute(\"aria-hidden\", \"true\");\n    span.innerHTML = iconeHtml(options, nom, taille);\n    return span;\n  }\n  function badge(doc, nombre, classe) {\n    if (!nombre) return null;\n    return h(doc, \"span\", \"omc-badge\" + (classe ? \" \" + classe : \"\"),\n      String(nombre));\n  }\n  function pastille(doc, label, variante) {\n    return h(doc, \"span\",\n      \"omc-pastille\" + (variante ? \" omc-pastille-\" + variante : \"\"),\n      label);\n  }\n  function bouton(doc, options, config) {\n    const node = h(doc, \"button\",\n      \"omc-btn\" + (config.classe ? \" \" + config.classe : \"\"));\n    node.type = \"button\";\n    if (config.icone) node.appendChild(spanIcone(doc, options, config.icone));\n    if (config.label) {\n      node.appendChild(h(doc, \"span\", \"omc-btn-label\", config.label));\n    }\n    if (config.ariaLabel) node.setAttribute(\"aria-label\", config.ariaLabel);\n    if (config.titre) node.title = config.titre;\n    if (config.disabled) node.disabled = true;\n    if (config.onClick) node.addEventListener(\"click\", config.onClick);\n    return node;\n  }\n\n  /*\n   * Dock onglets, pilule verre pleine largeur bottom 18.\n   * options : onglets [{key, label, icon, badge}], actif,\n   * onChange(key), ariaLabel. Vue d'ouverture la plus a droite\n   * et badge masque a zero : choix du plugin, pas du composant.\n   */\n  function dock(options) {\n    const doc = docDe(options);\n    const nav = h(doc, \"nav\",\n      \"omc-dock\" + (options.classe ? \" \" + options.classe : \"\"));\n    nav.setAttribute(\"aria-label\", options.ariaLabel || \"Navigation\");\n    for (const onglet of options.onglets || []) {\n      const actif = options.actif === onglet.key;\n      const btn = h(doc, \"button\",\n        \"omc-onglet\" + (actif ? \" omc-onglet-actif\" : \"\"));\n      btn.type = \"button\";\n      btn.setAttribute(\"aria-pressed\", actif ? \"true\" : \"false\");\n      btn.dataset.key = onglet.key;\n      if (onglet.icon) btn.appendChild(spanIcone(doc, options, onglet.icon, 20));\n      btn.appendChild(h(doc, \"span\", \"omc-onglet-label\", onglet.label));\n      const b = badge(doc, onglet.badge);\n      if (b) btn.appendChild(b);\n      btn.addEventListener(\"click\", () => {\n        if (options.onChange) options.onChange(onglet.key);\n      });\n      nav.appendChild(btn);\n    }\n    return nav;\n  }\n\n  /*\n   * Rangee utilitaire bottom 92 : a gauche le groupe filtres\n   * (bouton Filtres avec badge familles actives, fleche de\n   * reinitialisation toujours visible quand les filtres sont\n   * la), a droite la pilule Git et X fusionnes. Chaque groupe\n   * est optionnel : options.filtres {ouvert, badge, actif,\n   * onToggle, onReset, resetActif, labels}, options.git\n   * {onClick, label}, options.fermer {onClick, label}.\n   * Une vue sans filtres passe filtres: null, la pilule Git et\n   * X reste a droite.\n   */\n  function rangeeUtilitaire(options) {\n    const doc = docDe(options);\n    const labels = options.labels || {};\n    const rangee = h(doc, \"div\",\n      \"omc-utilitaire\" + (options.classe ? \" \" + options.classe : \"\"));\n    const gauche = h(doc, \"div\", \"omc-utilitaire-gauche\");\n    if (options.filtres) {\n      const f = options.filtres;\n      const btn = bouton(doc, options, {\n        classe: \"omc-pilule-verre omc-btn-filtres\",\n        label: labels.filtres || \"Filtres\",\n        icone: \"filtres\",\n        onClick: f.onToggle,\n      });\n      btn.setAttribute(\"aria-expanded\", f.ouvert ? \"true\" : \"false\");\n      const b = badge(doc, f.badge);\n      if (b) btn.appendChild(b);\n      gauche.appendChild(btn);\n      if (f.onReset) {\n        const reset = bouton(doc, options, {\n          classe: \"omc-pilule-verre omc-btn-rond omc-btn-reinit\" +\n            (f.resetActif ? \" actif\" : \"\"),\n          icone: \"reinitialiser\",\n          ariaLabel: labels.reinitialiser || \"Réinitialiser les filtres\",\n          titre: labels.reinitialiser || \"Réinitialiser les filtres\",\n          onClick: f.onReset,\n        });\n        gauche.appendChild(reset);\n      }\n    }\n    rangee.appendChild(gauche);\n    if (options.git || options.fermer) {\n      const pilule = h(doc, \"div\", \"omc-pilule-verre omc-pilule-git-x\");\n      pilule.setAttribute(\"role\", \"group\");\n      pilule.setAttribute(\"aria-label\",\n        labels.groupeGitX || \"Panneau Git et fermeture\");\n      if (options.git) {\n        pilule.appendChild(bouton(doc, options, {\n          classe: \"omc-pilule-btn\",\n          icone: \"git\",\n          ariaLabel: options.git.label || \"Panneau de droite, onglet Git\",\n          titre: options.git.label || \"Panneau de droite, onglet Git\",\n          onClick: options.git.onClick,\n        }));\n      }\n      if (options.git && options.fermer) {\n        const sep = h(doc, \"span\", \"omc-pilule-separateur\");\n        sep.setAttribute(\"aria-hidden\", \"true\");\n        pilule.appendChild(sep);\n      }\n      if (options.fermer) {\n        pilule.appendChild(bouton(doc, options, {\n          classe: \"omc-pilule-btn\",\n          icone: \"x\",\n          ariaLabel: options.fermer.label || \"Fermer\",\n          titre: options.fermer.label || \"Fermer\",\n          onClick: options.fermer.onClick,\n        }));\n      }\n      rangee.appendChild(pilule);\n    }\n    return rangee;\n  }\n\n  /*\n   * Chips d'une famille ou d'un choix : multi ou unique, le\n   * composant ne connait que l'etat affiche. options : valeurs\n   * [{valeur, label, compte, actif, classe}], onToggle(valeur).\n   * Compte affiche egal compte resultant : c'est le moteur de\n   * filtres.js qui le garantit, le chip ne fait que l'afficher.\n   * Zero non actif attenue mais visible et touchable.\n   */\n  function chips(options) {\n    const doc = docDe(options);\n    const wrap = h(doc, \"div\",\n      \"omc-chips\" + (options.classe ? \" \" + options.classe : \"\"));\n    for (const entree of options.valeurs || []) {\n      const chip = h(doc, \"button\",\n        \"omc-chip\" + (entree.actif ? \" omc-chip-actif\" : \"\") +\n        (entree.compte === 0 && !entree.actif ? \" omc-chip-zero\" : \"\") +\n        (entree.classe ? \" \" + entree.classe : \"\"));\n      chip.type = \"button\";\n      chip.dataset.valeur = String(entree.valeur);\n      chip.setAttribute(\"aria-pressed\", entree.actif ? \"true\" : \"false\");\n      chip.appendChild(h(doc, \"span\", \"omc-chip-label\",\n        entree.label !== undefined ? entree.label : String(entree.valeur)));\n      if (entree.compte !== undefined && entree.compte !== null) {\n        chip.appendChild(h(doc, \"span\", \"omc-chip-compte\",\n          String(entree.compte)));\n      }\n      chip.addEventListener(\"click\", () => {\n        if (options.onToggle) options.onToggle(entree.valeur);\n      });\n      wrap.appendChild(chip);\n    }\n    return wrap;\n  }\n\n  /*\n   * Panneau filtres vers le haut : recherche en tete, compte\n   * resultant, familles de chips, pied d'actions du plugin.\n   * options : recherche {valeur, placeholder, onInput},\n   * compte (texte deja compose par le plugin), familles\n   * [{key, label, valeurs, onToggle}], actions [{label, icone,\n   * onClick}], onFermer, labels.\n   * Le panneau reste ouvert pendant les bascules : c'est le\n   * plugin qui re-rend le corps en gardant scroll et focus,\n   * voir le patron majPanneauEtListe documente dans le README.\n   */\n  function panneauFiltres(options) {\n    const doc = docDe(options);\n    const labels = options.labels || {};\n    const panneau = h(doc, \"section\",\n      \"omc-panneau-filtres\" + (options.classe ? \" \" + options.classe : \"\"));\n    panneau.setAttribute(\"aria-label\", labels.filtres || \"Filtres\");\n    const tete = h(doc, \"div\", \"omc-panneau-tete\");\n    if (options.recherche) {\n      const wrap = h(doc, \"div\", \"omc-recherche\");\n      wrap.appendChild(spanIcone(doc, options, \"recherche\", 18));\n      const input = h(doc, \"input\", \"omc-recherche-input\");\n      input.type = \"search\";\n      input.placeholder = options.recherche.placeholder || \"\";\n      input.value = options.recherche.valeur || \"\";\n      input.setAttribute(\"aria-label\", labels.recherche || \"Recherche\");\n      input.addEventListener(\"input\", () => {\n        if (options.recherche.onInput) {\n          options.recherche.onInput(input.value);\n        }\n      });\n      wrap.appendChild(input);\n      tete.appendChild(wrap);\n    }\n    if (options.onFermer) {\n      tete.appendChild(bouton(doc, options, {\n        classe: \"omc-btn-rond omc-btn-fantome\",\n        icone: \"x\",\n        ariaLabel: labels.fermerFiltres || \"Fermer les filtres\",\n        onClick: options.onFermer,\n      }));\n    }\n    panneau.appendChild(tete);\n    const corps = h(doc, \"div\", \"omc-panneau-corps\");\n    if (options.compte) {\n      corps.appendChild(h(doc, \"div\", \"omc-panneau-compte\", options.compte));\n    }\n    for (const famille of options.familles || []) {\n      const section = h(doc, \"div\", \"omc-famille\");\n      section.appendChild(h(doc, \"div\", \"omc-famille-label\", famille.label));\n      section.appendChild(chips({\n        document: doc,\n        icone: options.icone,\n        valeurs: famille.valeurs,\n        onToggle: (valeur) => {\n          if (famille.onToggle) famille.onToggle(famille.key, valeur);\n        },\n      }));\n      corps.appendChild(section);\n    }\n    panneau.appendChild(corps);\n    if (options.actions && options.actions.length) {\n      const pied = h(doc, \"div\", \"omc-panneau-pied\");\n      for (const action of options.actions) {\n        pied.appendChild(bouton(doc, options, {\n          label: action.label,\n          icone: action.icone,\n          onClick: action.onClick,\n        }));\n      }\n      panneau.appendChild(pied);\n    }\n    return panneau;\n  }\n\n  /*\n   * Segmenté a pastille glissante, meme famille partout.\n   * options : choix [{key, label, badge}], actif, onChange(key),\n   * ariaLabel, role (\"group\" par defaut, \"tablist\" en fiche),\n   * gardeFocus : preventDefault sur pointerdown et mousedown\n   * pour ne jamais voler le focus au champ voisin, le click se\n   * produit quand meme. C'est le geste prouve au doigt sur le\n   * toggle du chat, a garder des qu'un champ texte est proche.\n   * Rend l'element, avec .maj(actif) pour glisser la pastille\n   * sans re-rendre.\n   */\n  function segmente(options) {\n    const doc = docDe(options);\n    const choix = options.choix || [];\n    const wrap = h(doc, \"div\",\n      \"omc-segmente\" + (options.classe ? \" \" + options.classe : \"\"));\n    wrap.setAttribute(\"role\", options.role || \"group\");\n    if (options.ariaLabel) wrap.setAttribute(\"aria-label\", options.ariaLabel);\n    wrap.style.setProperty(\"--omc-seg-n\", String(Math.max(1, choix.length)));\n    const pastilleEl = h(doc, \"span\", \"omc-segmente-pastille\");\n    pastilleEl.setAttribute(\"aria-hidden\", \"true\");\n    wrap.appendChild(pastilleEl);\n    const boutons = [];\n    function maj(actif) {\n      const index = Math.max(0, choix.findIndex((c) => c.key === actif));\n      wrap.style.setProperty(\"--omc-seg-i\", String(index));\n      wrap.dataset.actif = actif;\n      boutons.forEach((btn, i) => {\n        const estActif = choix[i].key === actif;\n        btn.classList.toggle(\"omc-segment-actif\", estActif);\n        if (options.role === \"tablist\") {\n          btn.setAttribute(\"aria-selected\", estActif ? \"true\" : \"false\");\n        } else {\n          btn.setAttribute(\"aria-pressed\", estActif ? \"true\" : \"false\");\n        }\n      });\n    }\n    for (const entree of choix) {\n      const btn = h(doc, \"button\", \"omc-segment\");\n      btn.type = \"button\";\n      if (options.role === \"tablist\") btn.setAttribute(\"role\", \"tab\");\n      btn.dataset.key = entree.key;\n      btn.appendChild(h(doc, \"span\", \"omc-segment-label\", entree.label));\n      const b = badge(doc, entree.badge);\n      if (b) btn.appendChild(b);\n      if (options.gardeFocus) gardeFocus(btn);\n      btn.addEventListener(\"click\", () => {\n        maj(entree.key);\n        if (options.onChange) options.onChange(entree.key);\n      });\n      boutons.push(btn);\n      wrap.appendChild(btn);\n    }\n    maj(options.actif !== undefined ? options.actif\n      : (choix[0] && choix[0].key));\n    wrap.maj = maj;\n    return wrap;\n  }\n\n  /*\n   * Garde anti-vol de focus : preventDefault sur pointerdown et\n   * mousedown bloque le changement de focus tout en laissant le\n   * click se produire, sans jamais appeler focus ni blur. Sans\n   * elle, le tap sur l'envoi clavier ouvert fermait juste le\n   * clavier : mousedown volait le focus, la barre descendait\n   * pendant le geste, mouseup et click tombaient sur un\n   * ancetre. A poser sur envoi, segmenté voisin d'un champ et\n   * choix d'autocomplete.\n   */\n  function gardeFocus(element) {\n    for (const type of [\"pointerdown\", \"mousedown\"]) {\n      element.addEventListener(type, (e) => { e.preventDefault(); });\n    }\n    return element;\n  }\n\n  /*\n   * Rangee liste pleine largeur, pattern onglet Livres.\n   * options : sur (petite ligne accent), titre complet, sous,\n   * meta, media (element deja construit, couverture ou face),\n   * pastilles [{label, variante}], position (texte \"3 sur 12\"),\n   * surlignee, onClick, ariaLabel. Aucun titre tronque, le\n   * texte complet passe a la ligne.\n   */\n  function rangeeListe(options) {\n    const doc = docDe(options);\n    const row = h(doc, \"button\",\n      \"omc-rangee\" + (options.surlignee ? \" omc-rangee-surlignee\" : \"\") +\n      (options.classe ? \" \" + options.classe : \"\"));\n    row.type = \"button\";\n    if (options.ariaLabel) row.setAttribute(\"aria-label\", options.ariaLabel);\n    if (options.media) {\n      const media = h(doc, \"span\", \"omc-rangee-media\");\n      if (options.mediaLargeur) media.style.width = options.mediaLargeur;\n      if (options.mediaHauteur) media.style.height = options.mediaHauteur;\n      media.appendChild(options.media);\n      row.appendChild(media);\n    }\n    const texte = h(doc, \"span\", \"omc-rangee-texte\");\n    if (options.sur) texte.appendChild(h(doc, \"span\", \"omc-rangee-sur\", options.sur));\n    texte.appendChild(h(doc, \"span\", \"omc-rangee-titre\", options.titre || \"\"));\n    if (options.sous) {\n      texte.appendChild(h(doc, \"span\", \"omc-rangee-sous\", options.sous));\n    }\n    if (options.meta) {\n      texte.appendChild(h(doc, \"span\", \"omc-rangee-meta\", options.meta));\n    }\n    row.appendChild(texte);\n    if ((options.pastilles && options.pastilles.length) || options.position) {\n      const cote = h(doc, \"span\", \"omc-rangee-pastilles\");\n      for (const p of options.pastilles || []) {\n        cote.appendChild(pastille(doc, p.label, p.variante));\n      }\n      if (options.position) {\n        cote.appendChild(h(doc, \"span\", \"omc-rangee-position\",\n          options.position));\n      }\n      row.appendChild(cote);\n    }\n    if (options.onClick) row.addEventListener(\"click\", options.onClick);\n    return row;\n  }\n\n  /*\n   * Fiche fixe : tete (sur, titre complet, pastille, X),\n   * segmenté toujours visible, zone de defilement, barre\n   * d'actions au pouce optionnelle. Le contenu des segments\n   * appartient au plugin, il remplit fiche.scroll. Poser\n   * .omc-fiche-ouverte sur la racine retire le dock.\n   * options : sur, titre, pastille {label, variante}, onFermer,\n   * fermerLabel, segments (options de segmente), actions\n   * (element barre d'actions deja construit, voir barreActions).\n   */\n  function fiche(options) {\n    const doc = docDe(options);\n    const section = h(doc, \"section\",\n      \"omc-fiche\" + (options.classe ? \" \" + options.classe : \"\"));\n    section.setAttribute(\"aria-label\", options.ariaLabel || options.titre || \"\");\n    const tete = h(doc, \"header\", \"omc-fiche-tete\");\n    const titres = h(doc, \"div\", \"omc-fiche-titres\");\n    if (options.sur) titres.appendChild(h(doc, \"div\", \"omc-fiche-sur\", options.sur));\n    titres.appendChild(h(doc, \"div\", \"omc-fiche-titre\", options.titre || \"\"));\n    tete.appendChild(titres);\n    if (options.pastille) {\n      tete.appendChild(pastille(doc, options.pastille.label,\n        options.pastille.variante));\n    }\n    if (options.onFermer) {\n      tete.appendChild(bouton(doc, options, {\n        classe: \"omc-btn-rond omc-btn-fantome omc-fiche-x\",\n        icone: \"x\",\n        ariaLabel: options.fermerLabel || \"Retour à la liste\",\n        onClick: options.onFermer,\n      }));\n    }\n    section.appendChild(tete);\n    if (options.segments) {\n      section.appendChild(segmente(Object.assign(\n        { document: doc, icone: options.icone, role: \"tablist\" },\n        options.segments)));\n    }\n    const scroll = h(doc, \"div\", \"omc-fiche-scroll\");\n    section.appendChild(scroll);\n    if (options.actions) section.appendChild(options.actions);\n    section.scroll = scroll;\n    return section;\n  }\n\n  /*\n   * Barre d'actions au pouce en bas de fiche : precedent,\n   * action principale, suivant, position. options : precedent\n   * {onClick, disabled, label}, action {label, icone, classe,\n   * onClick, disabled}, suivant, position (texte).\n   */\n  function barreActions(options) {\n    const doc = docDe(options);\n    const barre = h(doc, \"div\",\n      \"omc-barre-actions\" + (options.classe ? \" \" + options.classe : \"\"));\n    if (options.precedent) {\n      barre.appendChild(bouton(doc, options, {\n        classe: \"omc-btn-nav\",\n        icone: \"precedent\",\n        ariaLabel: options.precedent.label || \"Précédent\",\n        disabled: options.precedent.disabled,\n        onClick: options.precedent.onClick,\n      }));\n    }\n    if (options.action) {\n      barre.appendChild(bouton(doc, options, {\n        classe: \"omc-btn-action\" +\n          (options.action.classe ? \" \" + options.action.classe : \"\"),\n        label: options.action.label,\n        icone: options.action.icone,\n        disabled: options.action.disabled,\n        onClick: options.action.onClick,\n      }));\n    }\n    if (options.suivant) {\n      barre.appendChild(bouton(doc, options, {\n        classe: \"omc-btn-nav\",\n        icone: \"suivant\",\n        ariaLabel: options.suivant.label || \"Suivant\",\n        disabled: options.suivant.disabled,\n        onClick: options.suivant.onClick,\n      }));\n    }\n    if (options.position) {\n      barre.appendChild(h(doc, \"span\", \"omc-position\", options.position));\n    }\n    return barre;\n  }\n\n  function entete(options) {\n    const doc = docDe(options);\n    const header = h(doc, \"header\",\n      \"omc-entete\" + (options.classe ? \" \" + options.classe : \"\"));\n    header.appendChild(h(doc, \"div\", \"omc-entete-titre\", options.titre || \"\"));\n    if (options.sous) {\n      header.appendChild(h(doc, \"div\", \"omc-entete-sous\", options.sous));\n    }\n    return header;\n  }\n\n  return {\n    dock, rangeeUtilitaire, panneauFiltres, chips, segmente,\n    rangeeListe, fiche, barreActions, entete, bouton, pastille,\n    badge, gardeFocus,\n  };\n})();\n\n\n/*\n * Module partage obsidian-iphone-utils : barre chat au pouce\n * en bas de fiche, le composant le plus debugue de\n * l'explorateur de lectures. Pleine largeur marges 14, fond\n * verre, segmenté de destinations ou question au-dessus du\n * champ, placeholder court sur une ligne, envoi rond.\n *\n * Gestes et semantique tranches par l’utilisateur, a ne pas changer\n * sans son mot :\n * - le segmenté et la fleche d'envoi ne volent jamais le\n *   focus (preventDefault pointerdown et mousedown), le\n *   basculement n'ouvre ni ne ferme le clavier, le premier\n *   tap sur la fleche envoie clavier ouvert ;\n * - Entrée envoie, sauf en mode citation ou elle separe le\n *   commentaire du texte cite : la fleche envoie, double\n *   Entrée a la fin envoie aussi une fois commentaire et\n *   citation presents, ou apres une ligne vide finale ;\n * - Maj+Entrée garde le saut de ligne, composition IME\n *   n'envoie jamais, autocomplete ouvert Entrée choisit la\n *   suggestion (son handler passe avant, defaultPrevented) ;\n * - brouillon conserve dans le champ si l'envoi echoue ;\n * - la barre monte au focus seulement, jamais pendant le\n *   geste tactile, en transition synchronisee avec le clavier\n *   iOS, anticipation de la hauteur apprise puis relachement\n *   du transform a mesure que le webview retrecit. En DOM\n *   direct, clavier.anticipation false : le retrecissement du\n *   viewport porte deja la barre, aucun transform, sinon le\n *   compte est double et la boite saute trop haut, video\n *   iPhone 31 dec. 2026.\n *\n * Le contenu (destinations, placeholders, question, envoi)\n * arrive en options. Depend de composants.js charge avant\n * pour le segmenté et la garde focus, repli interne sinon.\n * Copie vendoree, voir src/shared/VERSION.\n */\nconst ChatPartage = (() => {\n  function gardeFocus(element) {\n    if (typeof ComposantsPartages !== \"undefined\") {\n      return ComposantsPartages.gardeFocus(element);\n    }\n    for (const type of [\"pointerdown\", \"mousedown\"]) {\n      element.addEventListener(type, (e) => { e.preventDefault(); });\n    }\n    return element;\n  }\n\n  /*\n   * Decision Entrée, fonction pure testable.\n   * entree : {value, selectionStart, selectionEnd, mode,\n   * shiftKey, isComposing, keyCode, defaultPrevented}\n   * mode \"citation\" : Entrée separe, double Entrée a la fin\n   * envoie si au moins deux lignes pleines ou ligne vide\n   * finale. Autre mode : Entrée envoie.\n   * Rend \"envoi\", \"saut\" (laisser le saut de ligne) ou\n   * \"ignore\" (ne rien faire, un autre handler a decide).\n   */\n  function decisionEntree(entree) {\n    if (entree.shiftKey || entree.isComposing ||\n        entree.keyCode === 229 || entree.defaultPrevented) {\n      return entree.defaultPrevented ? \"ignore\" : \"saut\";\n    }\n    if (entree.mode === \"citation\") {\n      const value = String(entree.value || \"\");\n      const aLaFin = entree.selectionStart === value.length &&\n        entree.selectionEnd === value.length;\n      const lignesPleines = value.split(\"\\n\")\n        .filter((l) => l.trim()).length;\n      const doubleEntree = aLaFin && value.endsWith(\"\\n\") &&\n        (lignesPleines >= 2 || value.endsWith(\"\\n\\n\"));\n      return doubleEntree ? \"envoi\" : \"saut\";\n    }\n    return \"envoi\";\n  }\n\n  /*\n   * Levee exacte depuis la geometrie du parent, fonction pure.\n   * L'iframe sandboxee ne voit pas le clavier, seul le document\n   * parent voit le webview retrecir et transmet ses mesures.\n   * geometrie : {iframeTop, basVisible}, basBarreSansTransform\n   * en coordonnees iframe. Zero quand le webview a deja\n   * retreci, borne a 430. Null sans geometrie utilisable.\n   */\n  function calculerLevee(geometrie, basBarreSansTransform) {\n    if (!geometrie || geometrie.iframeTop === null ||\n        geometrie.iframeTop === undefined ||\n        geometrie.basVisible === null ||\n        geometrie.basVisible === undefined) {\n      return null;\n    }\n    const levee = basBarreSansTransform + geometrie.iframeTop -\n      (geometrie.basVisible - 8);\n    return Math.round(Math.max(0, Math.min(430, levee)));\n  }\n\n  /*\n   * Barre chat complete.\n   * options :\n   * - document (defaut global)\n   * - destinations [{key, label, placeholder, mode, enterkeyhint}]\n   *   segmenté affiche si au moins deux, ou question {label,\n   *   texte} a la place, ou rien\n   * - destinationInitiale\n   * - placeholder (sans destinations), disabled\n   * - onSend(texte, destinationKey) -> Promise ou valeur,\n   *   {ok, message, annulable} ou levee : brouillon conserve\n   *   si ok est faux ou si ca leve, champ vide et statut si ok\n   * - onAnnuler() pour le bouton Annuler du statut\n   * - clavier {anticipation, hauteurApprise,\n   *   onHauteurApprise(hauteur), onFocus, onBlur} anticipation\n   *   par defaut pour l'iframe, false en DOM direct ou le\n   *   viewport retreci porte deja la barre : aucun transform\n   *   ni apprentissage, onFocus et onBlur toujours appeles, le\n   *   plugin transmet la geometrie par barre.surGeometrie(g)\n   * - labels {envoyer, annuler}\n   * Rend l'element, avec .champ, .envoyer, .statut(message,\n   * erreur, annulable), .destination(), .majDestination(key),\n   * .surGeometrie(geometrie), .detruire().\n   */\n  function createBarreChat(options) {\n    const doc = options.document ||\n      (typeof document !== \"undefined\" ? document : null);\n    const labels = options.labels || {};\n    const destinations = options.destinations || [];\n    let destination = options.destinationInitiale ||\n      (destinations[0] && destinations[0].key) || null;\n    let envoiEnCours = false;\n\n    const barre = doc.createElement(\"div\");\n    barre.className = \"omc-chat\" +\n      (options.classe ? \" \" + options.classe : \"\");\n    const statut = doc.createElement(\"p\");\n    statut.className = \"omc-chat-statut\";\n    statut.setAttribute(\"aria-live\", \"polite\");\n    barre.appendChild(statut);\n\n    let segmenteEl = null;\n    if (options.question) {\n      const q = doc.createElement(\"p\");\n      q.className = \"omc-chat-question\";\n      if (options.question.label) {\n        const label = doc.createElement(\"span\");\n        label.className = \"omc-chat-question-label\";\n        label.textContent = options.question.label;\n        q.appendChild(label);\n      }\n      q.appendChild(doc.createTextNode ?\n        doc.createTextNode(options.question.texte || \"\") :\n        Object.assign(doc.createElement(\"span\"),\n          { textContent: options.question.texte || \"\" }));\n      barre.appendChild(q);\n    } else if (destinations.length >= 2 &&\n        typeof ComposantsPartages !== \"undefined\") {\n      segmenteEl = ComposantsPartages.segmente({\n        document: doc,\n        choix: destinations.map((d) => ({ key: d.key, label: d.label })),\n        actif: destination,\n        ariaLabel: options.ariaLabelDestinations || \"Destination de l’ajout\",\n        gardeFocus: true,\n        onChange: (key) => { destination = key; majPlaceholder(); },\n      });\n      barre.appendChild(segmenteEl);\n    }\n\n    const ligne = doc.createElement(\"div\");\n    ligne.className = \"omc-chat-ligne\";\n    const champ = doc.createElement(\"textarea\");\n    champ.className = \"omc-chat-champ\";\n    champ.rows = 1;\n    champ.setAttribute(\"enterkeyhint\", \"send\");\n    const envoyer = doc.createElement(\"button\");\n    envoyer.type = \"button\";\n    envoyer.className = \"omc-chat-envoyer\";\n    envoyer.setAttribute(\"aria-label\", labels.envoyer || \"Envoyer\");\n    envoyer.disabled = true;\n    if (typeof IconesPartagees !== \"undefined\" &&\n        IconesPartagees.PATHS.envoyer) {\n      envoyer.innerHTML = IconesPartagees.svg(\"envoyer\", 18);\n    } else {\n      envoyer.textContent = \"↑\";\n    }\n    ligne.appendChild(champ);\n    ligne.appendChild(envoyer);\n    barre.appendChild(ligne);\n\n    function destinationCourante() {\n      return destinations.find((d) => d.key === destination) || null;\n    }\n    function majPlaceholder() {\n      const d = destinationCourante();\n      champ.placeholder = (d && d.placeholder) ||\n        options.placeholder || \"\";\n      champ.setAttribute(\"enterkeyhint\",\n        (d && d.enterkeyhint) ||\n        (d && d.mode === \"citation\" ? \"enter\" : \"send\"));\n      champ.setAttribute(\"aria-label\", champ.placeholder);\n    }\n    function majChamp() {\n      envoyer.disabled = envoiEnCours || !champ.value.trim() ||\n        Boolean(options.disabled);\n      if (champ.style) {\n        champ.style.height = \"auto\";\n        const hauteur = champ.scrollHeight || 0;\n        if (hauteur) {\n          champ.style.height = Math.min(hauteur, 120) + \"px\";\n        }\n      }\n    }\n    function afficherStatut(message, erreur, annulable) {\n      statut.innerHTML = \"\";\n      const texte = doc.createElement(\"span\");\n      texte.textContent = message || \"\";\n      statut.appendChild(texte);\n      statut.className = \"omc-chat-statut\" + (erreur ? \" erreur\" : \"\");\n      if (annulable && options.onAnnuler) {\n        const bouton = doc.createElement(\"button\");\n        bouton.type = \"button\";\n        bouton.className = \"omc-btn omc-btn-fantome\";\n        bouton.textContent = labels.annuler || \"Annuler\";\n        gardeFocus(bouton);\n        bouton.addEventListener(\"click\", () => options.onAnnuler());\n        statut.appendChild(bouton);\n      }\n    }\n\n    champ.addEventListener(\"input\", majChamp);\n    champ.addEventListener(\"keydown\", (e) => {\n      if (e.key !== \"Enter\") return;\n      const d = destinationCourante();\n      const decision = decisionEntree({\n        value: champ.value,\n        selectionStart: champ.selectionStart,\n        selectionEnd: champ.selectionEnd,\n        mode: d && d.mode,\n        shiftKey: e.shiftKey,\n        isComposing: e.isComposing,\n        keyCode: e.keyCode,\n        defaultPrevented: e.defaultPrevented,\n      });\n      if (decision !== \"envoi\") return;\n      e.preventDefault();\n      if (!envoyer.disabled) envoyer.click();\n    });\n\n    /* Premier tap sur la fleche, clavier ouvert : sans la\n       garde, mousedown volait le focus, la barre descendait\n       pendant le geste et le click tombait sur un ancetre. */\n    gardeFocus(envoyer);\n    envoyer.addEventListener(\"click\", async () => {\n      const texte = champ.value.trim();\n      if (!texte || envoiEnCours || !options.onSend) return;\n      envoiEnCours = true;\n      majChamp();\n      try {\n        const resultat = await options.onSend(texte, destination);\n        envoiEnCours = false;\n        if (resultat && resultat.ok === false) {\n          majChamp();\n          afficherStatut(resultat.message || \"Échec de l’envoi.\", true);\n          return;\n        }\n        champ.value = \"\";\n        majChamp();\n        majPlaceholder();\n        afficherStatut((resultat && resultat.message) || \"\",\n          false, Boolean(resultat && resultat.annulable));\n        if (champ.focus) champ.focus();\n      } catch (erreur) {\n        envoiEnCours = false;\n        majChamp();\n        afficherStatut(\n          (erreur && erreur.message) || \"Échec de l’envoi.\", true);\n      }\n    });\n\n    /* Clavier : anticipation de la hauteur apprise des le\n       focus, relachement instantane a mesure que le webview\n       retrecit, descente symetrique au blur, apprentissage a\n       700 ms. Hauteur par defaut 328, mesuree sur l'iPhone de\n       l’utilisateur le 23 dec. 2026, remplacee des qu'une mesure\n       reelle est apprise et persistee par le plugin. */\n    const clavier = options.clavier || {};\n    const anticipation = clavier.anticipation !== false;\n    const win = doc.defaultView ||\n      (typeof window !== \"undefined\" ? window : null);\n    let champActif = false;\n    let dernierEcart = -1;\n    let hauteurAmorce = 0;\n    let hauteurReference = 0;\n    let enFermeture = false;\n    let geometrieParent = null;\n    let minuteurApprentissage = null;\n    let hauteurApprise = clavier.hauteurApprise > 0\n      ? clavier.hauteurApprise : null;\n\n    function transformActuel() {\n      if (!win || !win.getComputedStyle) return 0;\n      const t = win.getComputedStyle(barre).transform;\n      if (!t || t === \"none\") return 0;\n      const m = t.match(/matrix\\(([^)]+)\\)/);\n      if (!m) return 0;\n      return parseFloat(m[1].split(\",\")[5]) || 0;\n    }\n    function reserveChat() {\n      if (!barre.getBoundingClientRect || !win) return 18;\n      const bas = barre.getBoundingClientRect().bottom -\n        transformActuel();\n      return Math.max(0, Math.round(win.innerHeight - bas - 8));\n    }\n    function retrecissementActuel() {\n      const h = geometrieParent && geometrieParent.iframeH !== null &&\n        geometrieParent.iframeH !== undefined\n        ? geometrieParent.iframeH\n        : (win ? win.innerHeight : null);\n      if (!hauteurReference || h === null) return 0;\n      return Math.round(Math.max(0, Math.min(430,\n        hauteurReference - h)));\n    }\n    function placerBarre(hauteur, duree) {\n      if (Math.abs(hauteur - dernierEcart) <= 1) return;\n      dernierEcart = hauteur;\n      barre.style.transitionDuration = duree || \"\";\n      barre.style.transform = hauteur !== 0\n        ? \"translateY(\" + (-hauteur) + \"px)\" : \"\";\n    }\n    function apprendreClavier() {\n      minuteurApprentissage = null;\n      if (!champActif) return;\n      const retreci = retrecissementActuel();\n      let levee = null;\n      if (barre.getBoundingClientRect) {\n        levee = calculerLevee(geometrieParent,\n          barre.getBoundingClientRect().bottom - transformActuel());\n      }\n      if (retreci > 50) {\n        hauteurApprise = retreci;\n      } else if (levee !== null && levee > 0) {\n        hauteurApprise = levee + reserveChat();\n      }\n      if (hauteurApprise && clavier.onHauteurApprise) {\n        clavier.onHauteurApprise(hauteurApprise);\n      }\n    }\n    barre.surGeometrie = function (geometrie) {\n      geometrieParent = geometrie;\n      if (!anticipation) return;\n      const retreci = retrecissementActuel();\n      if (enFermeture) {\n        if (retreci <= 8) {\n          enFermeture = false;\n          placerBarre(0, \"0s\");\n        }\n        return;\n      }\n      if (!champActif) return;\n      if (retreci > 8) {\n        placerBarre(hauteurAmorce - reserveChat() - retreci, \"0s\");\n        return;\n      }\n      if (barre.getBoundingClientRect) {\n        const levee = calculerLevee(geometrieParent,\n          barre.getBoundingClientRect().bottom - transformActuel());\n        if (levee !== null && levee > 0) placerBarre(levee, \".18s\");\n      }\n    };\n    champ.addEventListener(\"focus\", () => {\n      champActif = true;\n      enFermeture = false;\n      if (anticipation) {\n        hauteurReference = Math.max(win ? win.innerHeight : 0,\n          geometrieParent && geometrieParent.iframeH\n            ? geometrieParent.iframeH : 0);\n        hauteurAmorce = hauteurApprise || 328;\n        placerBarre(Math.max(0, hauteurAmorce - reserveChat()), \".25s\");\n        if (win && win.setTimeout) {\n          if (minuteurApprentissage) {\n            win.clearTimeout(minuteurApprentissage);\n          }\n          minuteurApprentissage = win.setTimeout(apprendreClavier, 700);\n        }\n      }\n      if (clavier.onFocus) clavier.onFocus();\n    });\n    champ.addEventListener(\"blur\", () => {\n      champActif = false;\n      if (anticipation) {\n        if (win && minuteurApprentissage) {\n          win.clearTimeout(minuteurApprentissage);\n          minuteurApprentissage = null;\n        }\n        enFermeture = retrecissementActuel() > 8;\n        placerBarre(enFermeture ? -hauteurAmorce : 0, \".25s\");\n        if (enFermeture && win && win.setTimeout) {\n          win.setTimeout(() => {\n            if (enFermeture) {\n              enFermeture = false;\n              placerBarre(0, \"0s\");\n            }\n          }, 900);\n        }\n      }\n      if (clavier.onBlur) clavier.onBlur();\n    });\n\n    majPlaceholder();\n    majChamp();\n    barre.champ = champ;\n    barre.envoyer = envoyer;\n    barre.statut = afficherStatut;\n    barre.destination = () => destination;\n    barre.majDestination = (key) => {\n      destination = key;\n      if (segmenteEl && segmenteEl.maj) segmenteEl.maj(key);\n      majPlaceholder();\n    };\n    barre.detruire = function () {\n      if (win && minuteurApprentissage) {\n        win.clearTimeout(minuteurApprentissage);\n      }\n      if (barre.remove) barre.remove();\n    };\n    return barre;\n  }\n\n  return { createBarreChat, decisionEntree, calculerLevee, gardeFocus };\n})();\n\n\n/*\n * Module partage obsidian-iphone-utils : autocomplete de\n * wikiliens, prouve au doigt dans l'explorateur de lectures.\n * Declencheurs [[ et @ dans un champ texte, insertion du\n * wikilien exact, recherche sans accents ni casse, panneau\n * au-dessus du champ qui ne vole jamais le focus, Entrée\n * choisit quand le panneau est ouvert sans envoyer.\n *\n * Les sources appartiennent au plugin : options.suggestions()\n * rend [{type, cible, titre, detail, bonus}] lues dans ses\n * notes seulement, rien de code en dur ici. La creation d'une\n * nouvelle cible des le declencheur est optionnelle :\n * options.onCreer(nom) -> Promise<cible ou null>, le plugin\n * cree la page vide et resout les doublons accents et casse,\n * ou rend la cible existante.\n *\n * Sources par declencheur, demande Nicolas 30 dec. 2026 :\n * options.suggestionsPour(type) ou [[ et @ ont des sources\n * differentes, par exemple cartes sur [[ et icones sur @.\n * options.insertionPour(suggestion, declencheur) rend le texte\n * exact a inserer, defaut wikilien [[cible]].\n * options.onCreerPour(type, nom) et options.labelsPour(type)\n * parametrent creation et libelles par declencheur.\n * suggestion.apercuHtml, optionnel, est insere tel quel a\n * gauche, le plugin le sanitise, apercu d'icone par exemple.\n * Copie vendoree, voir src/shared/VERSION.\n */\nconst AutocompletePartage = (() => {\n  function normaliserRecherche(texte) {\n    return String(texte || \"\").toLowerCase()\n      .replace(/œ/g, \"oe\").replace(/æ/g, \"ae\")\n      .normalize(\"NFD\").replace(/[\\u0300-\\u036f]/g, \"\")\n      .replace(/[’']/g, \" \").replace(/[^a-z0-9]+/g, \" \").trim();\n  }\n\n  /*\n   * Declencheur au curseur : dernier [[ ou @ avant le curseur.\n   * Le @ exige un blanc ou une ouvrante avant lui, pour ne pas\n   * declencher dans un courriel. Requete bornee a 60, sans\n   * saut de ligne ni crochet fermant.\n   */\n  function declencheurLien(value, curseur) {\n    if (curseur === null || curseur === undefined) return null;\n    const avant = String(value || \"\").slice(0, curseur);\n    const iCrochets = avant.lastIndexOf(\"[[\");\n    const iArobase = avant.lastIndexOf(\"@\");\n    const debut = Math.max(iCrochets, iArobase);\n    if (debut < 0) return null;\n    const type = debut === iCrochets && iCrochets >= iArobase\n      ? \"[[\" : \"@\";\n    if (type === \"@\" && debut > 0 &&\n        !/[\\s(«\"“]/.test(avant.charAt(debut - 1))) return null;\n    const requete = avant.slice(debut + type.length);\n    if (requete.length > 60 || /[\\n\\]]/.test(requete)) return null;\n    if (type === \"@\" && !/^[\\p{L}\\p{N} '\\-]*$/u.test(requete)) return null;\n    return { debut, fin: curseur, type, requete };\n  }\n\n  /*\n   * Classement : exact, prefixe, debut de mot, tous les mots,\n   * bonus par suggestion (options.bonus ou s.bonus) pour\n   * favoriser un type, tri alphabetique francais a egalite,\n   * huit resultats. La cle de recherche est s.cle si fournie,\n   * sinon titre, cible et detail normalises.\n   */\n  function classerSuggestions(liste, requete, options) {\n    const q = normaliserRecherche(requete);\n    const mots = q ? q.split(\" \") : [];\n    const limite = (options && options.limite) || 8;\n    return (liste || []).map((s) => {\n      const cle = s.cle || normaliserRecherche(\n        (s.cible || \"\") + \" \" + (s.titre || \"\") + \" \" + (s.detail || \"\"));\n      let score = 0;\n      if (!q) score = 1;\n      else if (cle === q) score = 100;\n      else if (cle.indexOf(q) === 0) score = 80;\n      else if ((\" \" + cle).indexOf(\" \" + q) >= 0) score = 60;\n      else if (mots.every((m) => cle.indexOf(m) >= 0)) score = 40;\n      else return null;\n      score += s.bonus || 0;\n      return { s, score };\n    }).filter(Boolean).sort((a, b) =>\n      b.score - a.score ||\n      String(a.s.titre || \"\").localeCompare(String(b.s.titre || \"\"), \"fr\")\n    ).slice(0, limite).map((x) => x.s);\n  }\n\n  function echapper(texte) {\n    return String(texte || \"\")\n      .replace(/&/g, \"&amp;\").replace(/</g, \"&lt;\")\n      .replace(/>/g, \"&gt;\").replace(/\"/g, \"&quot;\");\n  }\n\n  /*\n   * Installe l'autocomplete sur un champ.\n   * options : champ, conteneur (le panneau s'y accroche en\n   * absolu au-dessus), suggestions() -> liste, onCreer(nom)\n   * optionnel, labels {nouveau, creerAvecTexte(texte), detail,\n   * aria}, limite.\n   * Action de creation : des le declencheur vide elle est en\n   * tete, avec du texte et des correspondances les liens\n   * existants passent d'abord pour qu'Entrée insere le\n   * meilleur lien. Neuf lignes maximum panneau ouvert.\n   * Rend {fermer, maj, panneau} ou null si deja installe.\n   */\n  function installerAutocomplete(options) {\n    const champ = options.champ;\n    if (!champ || champ._autocompletePartage) return null;\n    champ._autocompletePartage = true;\n    const doc = champ.ownerDocument ||\n      (typeof document !== \"undefined\" ? document : null);\n    const labels = options.labels || {};\n    const panneau = doc.createElement(\"div\");\n    panneau.className = \"omc-autocomplete\";\n    panneau.setAttribute(\"role\", \"listbox\");\n    panneau.setAttribute(\"aria-label\",\n      labels.aria || \"Suggestions de liens\");\n    panneau.hidden = true;\n    options.conteneur.appendChild(panneau);\n    const etat = { declencheur: null, suggestions: [], actif: 0,\n      creationEnCours: false, message: \"\" };\n\n    function fermer() {\n      panneau.hidden = true;\n      etat.declencheur = null;\n      etat.suggestions = [];\n      etat.message = \"\";\n    }\n    function inserer(cible, d, suggestion) {\n      let insertion = options.insertionPour\n        ? String(options.insertionPour(suggestion || { cible }, d) || \"\")\n        : \"[[\" + cible + \"]]\";\n      if (!insertion) return;\n      const apres = champ.value.slice(d.fin);\n      if (!/^[\\s.,;:!?)]/.test(apres)) insertion += \" \";\n      champ.value = champ.value.slice(0, d.debut) + insertion + apres;\n      const curseur = d.debut + insertion.length;\n      fermer();\n      if (champ.focus) champ.focus();\n      if (champ.setSelectionRange) champ.setSelectionRange(curseur, curseur);\n      const win = doc.defaultView;\n      if (win && win.Event && champ.dispatchEvent) {\n        champ.dispatchEvent(new win.Event(\"input\", { bubbles: true }));\n      }\n    }\n    function labelsDe(d) {\n      return (options.labelsPour && d\n        ? options.labelsPour(d.type) : null) || labels;\n    }\n    function createurDe(d) {\n      if (options.onCreerPour) {\n        return (nom) => options.onCreerPour(d.type, nom);\n      }\n      return options.onCreer || null;\n    }\n    async function creer(nom, d) {\n      const propre = String(nom || \"\").replace(/\\s+/g, \" \").trim();\n      const createur = createurDe(d);\n      if (!propre || etat.creationEnCours || !createur) return;\n      etat.creationEnCours = true;\n      try {\n        const cible = await createur(propre);\n        etat.creationEnCours = false;\n        if (cible) {\n          inserer(typeof cible === \"string\" ? cible : cible.cible,\n            d, typeof cible === \"string\" ? null : cible);\n        } else {\n          etat.message = labelsDe(d).echecCreation ||\n            \"Création impossible.\";\n          rendre();\n        }\n      } catch (erreur) {\n        etat.creationEnCours = false;\n        etat.message = (erreur && erreur.message) ||\n          \"Création impossible.\";\n        rendre();\n      }\n    }\n    function choisir(index) {\n      const s = etat.suggestions[index];\n      const d = etat.declencheur;\n      if (!s || !d || etat.creationEnCours) return;\n      if (s.action === \"nouveau\") {\n        if (d.requete.trim()) creer(d.requete, d);\n        return;\n      }\n      inserer(s.cible, d, s);\n    }\n    function rendre() {\n      panneau.innerHTML = etat.suggestions.map((s, i) =>\n        '<button type=\"button\" role=\"option\" ' +\n        'aria-selected=\"' + (i === etat.actif) + '\" ' +\n        'class=\"omc-autocomplete-choix' +\n        (s.action ? \" omc-autocomplete-action\" : \"\") +\n        (i === etat.actif ? \" actif\" : \"\") +\n        '\" data-index=\"' + i + '\">' +\n        (s.apercuHtml\n          ? '<span class=\"omc-autocomplete-apercu\">' + s.apercuHtml +\n            \"</span>\"\n          : '<span class=\"omc-autocomplete-type\">' + echapper(s.type) +\n            \"</span>\") +\n        '<span class=\"omc-autocomplete-corps\"><strong>' +\n        echapper(s.titre) + \"</strong>\" +\n        (s.detail ? \"<small>\" + echapper(s.detail) + \"</small>\" : \"\") +\n        \"</span></button>\"\n      ).join(\"\") + (etat.message\n        ? '<p class=\"omc-autocomplete-message\" role=\"status\">' +\n          echapper(etat.message) + \"</p>\" : \"\");\n      panneau.hidden = !etat.suggestions.length && !etat.message;\n      panneau.querySelectorAll(\".omc-autocomplete-choix\")\n        .forEach((bouton) => {\n          /* Ne jamais voler le focus : le clavier reste\n             ouvert, le toucher choisit sans fermer ni rouvrir. */\n          for (const type of [\"pointerdown\", \"mousedown\"]) {\n            bouton.addEventListener(type, (e) => { e.preventDefault(); });\n          }\n          bouton.addEventListener(\"click\", () => {\n            choisir(Number(bouton.dataset.index));\n          });\n        });\n    }\n    function maj() {\n      if (etat.creationEnCours) return;\n      etat.declencheur = declencheurLien(champ.value,\n        champ.selectionStart);\n      if (!etat.declencheur) { fermer(); return; }\n      if (options.typesAutorises &&\n          !options.typesAutorises.includes(etat.declencheur.type)) {\n        fermer(); return;\n      }\n      const requete = etat.declencheur.requete;\n      const source = options.suggestionsPour\n        ? options.suggestionsPour(etat.declencheur.type)\n        : (options.suggestions ? options.suggestions() : []);\n      etat.suggestions = classerSuggestions(\n        source, requete, { limite: options.limite });\n      const labelsType = labelsDe(etat.declencheur);\n      if (createurDe(etat.declencheur) && requete.trim()) {\n        const action = {\n          type: labelsType.typeNouveau || \"Nouveau\",\n          action: \"nouveau\",\n          cible: \"\",\n          titre: labelsType.creerAvecTexte\n            ? labelsType.creerAvecTexte(requete.trim())\n            : \"Créer « \" + requete.trim() + \" »\",\n          detail: labelsType.detailNouveau || \"\",\n        };\n        if (etat.suggestions.length) etat.suggestions.push(action);\n        else etat.suggestions.unshift(action);\n        etat.suggestions = etat.suggestions.slice(0, 9);\n      }\n      etat.actif = 0;\n      rendre();\n    }\n    champ.addEventListener(\"input\", maj);\n    champ.addEventListener(\"click\", maj);\n    champ.addEventListener(\"keyup\", (e) => {\n      if ([\"ArrowLeft\", \"ArrowRight\", \"Home\", \"End\"].includes(e.key)) maj();\n    });\n    /* Installe avant le handler Entrée du chat : Entrée choisit\n       et preventDefault, le chat voit defaultPrevented et\n       n'envoie pas. */\n    champ.addEventListener(\"keydown\", (e) => {\n      if (panneau.hidden || !etat.suggestions.length) return;\n      if (e.key === \"ArrowDown\" || e.key === \"ArrowUp\") {\n        e.preventDefault();\n        etat.actif = (etat.actif +\n          (e.key === \"ArrowDown\" ? 1 : -1) +\n          etat.suggestions.length) % etat.suggestions.length;\n        rendre();\n      } else if (e.key === \"Enter\" || e.key === \"Tab\") {\n        e.preventDefault();\n        choisir(etat.actif);\n      } else if (e.key === \"Escape\") {\n        e.preventDefault();\n        fermer();\n      }\n    });\n    champ.addEventListener(\"blur\", () => {\n      const win = doc.defaultView;\n      const delai = () => { if (!etat.creationEnCours) fermer(); };\n      if (win && win.setTimeout) win.setTimeout(delai, 150);\n      else delai();\n    });\n    return { fermer, maj, panneau };\n  }\n\n  return {\n    installerAutocomplete, declencheurLien, classerSuggestions,\n    normaliserRecherche,\n  };\n})();\n\n\n/* Pont entre l'interface (iframe) et le plugin Obsidian.\n   Injecté par build.py à la fin du gabarit. Aucune donnée personnelle ici :\n   tout vient de LIVRES, lu dans le vault à l'exécution.\n   Modules partagés obsidian-iphone-utils injectés avant ce pont par\n   build.py, copie vendorée épinglée src/shared/ : icones.js,\n   composants.js, chat.js, autocomplete.js et commun.css. Consommés\n   ici là où l'équivalence est prouvée, normalisation, déclencheur\n   et classement autocomplete, décision Entrée et levée clavier du\n   chat, garde anti-vol de focus, icônes git et x, palette lectures.\n   Restent locaux le flux Nouveau thème avec saisie, la barre\n   d'ajout complète selon statut et le chrome d'interface, prouvés\n   au doigt dans cette interface précise. */\n(function(){\n  \"use strict\";\n  /* Palette partagée lectures, bordeaux et turquoise, mêmes\n     valeurs que les variables du gabarit : préréglage commun.css. */\n  document.body.classList.add(\"omc\");\n  document.body.setAttribute(\"data-omc-palette\", \"lectures\");\n  var ECRITURE = __PONT_ECRITURE__;\n  var OUVRIR = __PONT_OUVRIR__;\n  var HAUTEUR_CLAVIER_PERSISTEE = __PONT_HAUTEUR_CLAVIER__;\n  var SECTIONS = [\"Impressions\", \"Good quotes\", \"Final note\"];\n\n  function envoyer(message){\n    window.parent.postMessage(message, \"*\");\n  }\n\n  function sectionDe(texte, nom){\n    var lignes = String(texte || \"\").split(\"\\n\");\n    var dans = false, sortie = [];\n    for(var i = 0; i < lignes.length; i++){\n      var m = lignes[i].match(/^#{1,4}\\s+(.*?)\\s*$/);\n      if(m){\n        if(dans) break;\n        dans = (m[1] === nom);\n        continue;\n      }\n      if(dans) sortie.push(lignes[i]);\n    }\n    return sortie.join(\"\\n\").trim();\n  }\n\n  function questionIntrospection(livre){\n    var section = sectionDe(livre && livre.texte,\n      \"Question d’introspection\");\n    if(!section) return null;\n    var mq = section.match(\n      /\\*\\*Question(?:\\s*\\([^)]*\\))?\\s*:\\*\\*\\s*([\\s\\S]*?)(?=\\n\\s*\\*\\*Réponse\\s*:\\*\\*|$)/);\n    var mr = section.match(/\\*\\*Réponse\\s*:\\*\\*\\s*([\\s\\S]*)$/);\n    if(!mq || !mq[1].trim()) return null;\n    return {question: mq[1].trim(),\n      reponse: mr ? mr[1].trim() : \"\", section: section};\n  }\n\n  var THEMES_PONT = __PONT_THEMES__;\n  var creationThemeId = 0;\n  var creationThemeCallbacks = {};\n  function surThemeResultat(data){\n    var callback = creationThemeCallbacks[data.id];\n    delete creationThemeCallbacks[data.id];\n    if(callback) callback(data);\n  }\n\n  /* ---------- Autocomplete liens, v0.5.6 ----------\n     Declencheurs [[ et @ dans la boite rapide et l'editeur de\n     section. Sources lues dans les notes seulement : pages du\n     dossier Theories injectees par le plugin, wikiliens de\n     themes deja presents, et notes de livres. Aucune liste sur\n     le side, aucun theme code en dur. Recherche sans accents,\n     insertion du wikilien exact. Le panneau ne vole jamais le\n     focus : preventDefault sur pointerdown, comme le toggle\n     Impressions et Citations, clavier iOS inchange. */\n  /* Normalisation, déclencheur et classement : module partagé\n     autocomplete.js, mêmes règles prouvées ici. Le bonus thème\n     reproduit l'ancien score, thèmes d'abord à requête vide et\n     plus trois ensuite, ordre final identique. Les sources et le\n     flux Nouveau thème restent locaux, voir installerAutocomplete. */\n  function normaliserRecherche(texte){\n    return AutocompletePartage.normaliserRecherche(texte);\n  }\n  var suggestionsLiensCache = null;\n  function suggestionsLiens(livreCourant){\n    var themes = {};\n    (THEMES_PONT || []).forEach(function(t){ themes[t] = true; });\n    LIVRES.forEach(function(l){\n      (l.themes || []).forEach(function(t){ themes[t] = true; });\n      (l.themesProposes || []).forEach(function(t){ themes[t] = true; });\n    });\n    var sortie = Object.keys(themes).sort().map(function(t){\n      return {type: \"Thème\", cible: t, titre: t, detail: \"\",\n        cle: normaliserRecherche(t)};\n    });\n    LIVRES.forEach(function(l){\n      if(livreCourant && l.fichier === livreCourant.fichier) return;\n      var base = l.fichier.replace(/\\.md$/, \"\");\n      sortie.push({type: \"Livre\", cible: base, titre: l.titre,\n        detail: (l.auteurs || []).join(\", \"),\n        cle: normaliserRecherche(base + \" \" + l.titre + \" \" +\n          (l.titreOriginal || \"\") + \" \" +\n          (l.auteurs || []).join(\" \") + \" \" +\n          (l.collection ? l.collection.nom + \" \" +\n            l.collection.numero : \"\"))});\n    });\n    return sortie;\n  }\n  function declencheurLien(champ){\n    return AutocompletePartage.declencheurLien(\n      champ.value, champ.selectionStart);\n  }\n  function classerSuggestions(liste, requete){\n    var copie = liste.map(function(s){\n      var c = Object.assign({}, s);\n      if(c.type === \"Thème\") c.bonus = 3;\n      return c;\n    });\n    return AutocompletePartage.classerSuggestions(copie, requete);\n  }\n  function installerAutocomplete(champ, conteneur, livreCourant){\n    if(!champ || champ._autocomplete) return;\n    champ._autocomplete = true;\n    var panneau = document.createElement(\"div\");\n    panneau.className = \"autocomplete-liens\";\n    panneau.setAttribute(\"role\", \"listbox\");\n    panneau.setAttribute(\"aria-label\", \"Suggestions de liens\");\n    panneau.hidden = true;\n    conteneur.appendChild(panneau);\n    var etat = {declencheur: null, suggestions: [], actif: 0,\n      saisieTheme: false, creationEnCours: false, message: \"\"};\n    function fermer(){\n      panneau.hidden = true;\n      etat.declencheur = null;\n      etat.suggestions = [];\n      etat.saisieTheme = false;\n      etat.message = \"\";\n    }\n    function inserer(cible, d){\n      var insertion = \"[[\" + cible + \"]]\";\n      var apres = champ.value.slice(d.fin);\n      if(!/^[\\s.,;:!?)]/.test(apres)) insertion += \" \";\n      champ.value = champ.value.slice(0, d.debut) + insertion + apres;\n      var curseur = d.debut + insertion.length;\n      fermer();\n      champ.focus();\n      champ.setSelectionRange(curseur, curseur);\n      champ.dispatchEvent(new Event(\"input\", {bubbles: true}));\n    }\n    function themeExact(requete){\n      var q = normaliserRecherche(requete);\n      if(!q) return null;\n      var themes = suggestionsLiens(livreCourant)\n        .filter(function(x){ return x.type === \"Thème\"; });\n      for(var i = 0; i < themes.length; i++){\n        if(normaliserRecherche(themes[i].cible) === q)\n          return themes[i].cible;\n      }\n      return null;\n    }\n    function creerTheme(nom, d){\n      nom = String(nom || \"\").replace(/\\s+/g, \" \").trim();\n      if(!nom || etat.creationEnCours) return;\n      if(!ECRITURE){\n        etat.message = \"Écriture désactivée dans les réglages du plugin.\";\n        rendre();\n        return;\n      }\n      var exact = themeExact(nom);\n      if(exact){ inserer(exact, d); return; }\n      etat.creationEnCours = true;\n      etat.message = \"Création du thème…\";\n      rendre();\n      creationThemeId++;\n      var id = creationThemeId;\n      creationThemeCallbacks[id] = function(data){\n        etat.creationEnCours = false;\n        if(data.ok && data.theme){\n          if(THEMES_PONT.indexOf(data.theme) < 0)\n            THEMES_PONT.push(data.theme);\n          inserer(data.theme, d);\n        } else {\n          etat.message = data.message || \"Création impossible.\";\n          rendre();\n        }\n      };\n      envoyer({type: \"explorateur:creer-theme\", id: id, nom: nom});\n    }\n    function choisir(index){\n      var s = etat.suggestions[index];\n      var d = etat.declencheur;\n      if(!s || !d || etat.creationEnCours) return;\n      if(s.action === \"nouveau-theme\"){\n        if(d.requete.trim()){\n          creerTheme(d.requete, d);\n        } else {\n          etat.saisieTheme = true;\n          etat.message = \"\";\n          rendre();\n          var saisie = panneau.querySelector(\".autocomplete-nouveau-nom\");\n          if(saisie) saisie.focus();\n        }\n        return;\n      }\n      inserer(s.cible, d);\n    }\n    function rendreSaisieTheme(){\n      panneau.innerHTML =\n        '<div class=\"autocomplete-nouveau\">' +\n        '<label class=\"autocomplete-nouveau-label\" ' +\n        'for=\"autocomplete-nouveau-nom\">Nouveau thème</label>' +\n        '<div class=\"autocomplete-nouveau-rangee\">' +\n        '<input id=\"autocomplete-nouveau-nom\" ' +\n        'class=\"autocomplete-nouveau-nom\" type=\"text\" ' +\n        'autocomplete=\"off\" placeholder=\"Nom du thème\" ' +\n        'aria-label=\"Nom du nouveau thème\">' +\n        '<button type=\"button\" class=\"autocomplete-nouveau-creer\">Créer</button>' +\n        '<button type=\"button\" class=\"autocomplete-nouveau-annuler\">Annuler</button>' +\n        \"</div>\" +\n        (etat.message\n          ? '<p class=\"autocomplete-message\" role=\"status\">' +\n            echapper(etat.message) + \"</p>\" : \"\") +\n        \"</div>\";\n      panneau.hidden = false;\n      var saisie = panneau.querySelector(\".autocomplete-nouveau-nom\");\n      var creer = panneau.querySelector(\".autocomplete-nouveau-creer\");\n      var annuler = panneau.querySelector(\".autocomplete-nouveau-annuler\");\n      creer.disabled = etat.creationEnCours;\n      saisie.disabled = etat.creationEnCours;\n      creer.addEventListener(\"click\", function(){\n        creerTheme(saisie.value, etat.declencheur);\n      });\n      annuler.addEventListener(\"click\", function(){\n        etat.saisieTheme = false;\n        etat.message = \"\";\n        champ.focus();\n        maj();\n      });\n      saisie.addEventListener(\"keydown\", function(e){\n        if(e.key === \"Enter\"){\n          e.preventDefault();\n          creerTheme(saisie.value, etat.declencheur);\n        } else if(e.key === \"Escape\"){\n          e.preventDefault();\n          annuler.click();\n        }\n        e.stopPropagation();\n      });\n    }\n    function rendre(){\n      if(etat.saisieTheme){ rendreSaisieTheme(); return; }\n      panneau.innerHTML = etat.suggestions.map(function(s, i){\n        return '<button type=\"button\" role=\"option\" ' +\n          'aria-selected=\"' + (i === etat.actif) + '\" ' +\n          'class=\"autocomplete-choix' +\n          (s.action ? \" autocomplete-action\" : \"\") +\n          (i === etat.actif ? \" actif\" : \"\") +\n          '\" data-index=\"' + i + '\">' +\n          '<span class=\"autocomplete-type\">' + s.type + \"</span>\" +\n          '<span class=\"autocomplete-corps\"><strong>' +\n          echapper(s.titre) + \"</strong>\" +\n          (s.detail ? \"<small>\" + echapper(s.detail) + \"</small>\" : \"\") +\n          \"</span></button>\";\n      }).join(\"\") + (etat.message\n        ? '<p class=\"autocomplete-message\" role=\"status\">' +\n          echapper(etat.message) + \"</p>\" : \"\");\n      panneau.hidden = !etat.suggestions.length && !etat.message;\n      panneau.querySelectorAll(\".autocomplete-choix\")\n        .forEach(function(bouton){\n          /* Ne jamais voler le focus : le clavier reste ouvert,\n             le toucher choisit sans fermer ni rouvrir. Garde du\n             module partagé composants.js. */\n          ComposantsPartages.gardeFocus(bouton);\n          bouton.addEventListener(\"click\", function(){\n            choisir(Number(bouton.dataset.index));\n          });\n        });\n    }\n    function maj(){\n      if(etat.saisieTheme || etat.creationEnCours) return;\n      etat.declencheur = declencheurLien(champ);\n      if(!etat.declencheur){ fermer(); return; }\n      var requete = etat.declencheur.requete;\n      etat.suggestions = classerSuggestions(\n        suggestionsLiens(livreCourant), requete);\n      /* Nouveau theme des le declencheur, avant tout caractere,\n         et avec le texte tape quand aucun theme exact n'existe.\n         Doublons accents et casse resolus avant creation. */\n      if(!themeExact(requete)){\n        var actionNouveau = {\n          type: \"Nouveau\",\n          action: \"nouveau-theme\",\n          cible: \"\",\n          titre: requete.trim()\n            ? \"Créer le thème « \" + requete.trim() + \" »\"\n            : \"Nouveau thème…\",\n          detail: ECRITURE\n            ? \"Page vide dans Théories, puis wikilien inséré\"\n            : \"Écriture désactivée dans les réglages\",\n        };\n        /* Des le declencheur vide, Nouveau theme en tete, demande\n           de Nicolas. Avec du texte et des correspondances, les\n           liens existants passent d'abord : Entree insere le\n           meilleur lien au lieu d'ouvrir la creation. */\n        if(requete.trim() && etat.suggestions.length)\n          etat.suggestions.push(actionNouveau);\n        else etat.suggestions.unshift(actionNouveau);\n      }\n      etat.suggestions = etat.suggestions.slice(0, 9);\n      etat.actif = 0;\n      rendre();\n    }\n    champ.addEventListener(\"input\", maj);\n    champ.addEventListener(\"click\", maj);\n    champ.addEventListener(\"keyup\", function(e){\n      if([\"ArrowLeft\", \"ArrowRight\", \"Home\", \"End\"].indexOf(e.key) >= 0)\n        maj();\n    });\n    champ.addEventListener(\"keydown\", function(e){\n      if(panneau.hidden || !etat.suggestions.length ||\n         etat.saisieTheme) return;\n      if(e.key === \"ArrowDown\" || e.key === \"ArrowUp\"){\n        e.preventDefault();\n        etat.actif = (etat.actif +\n          (e.key === \"ArrowDown\" ? 1 : -1) +\n          etat.suggestions.length) % etat.suggestions.length;\n        rendre();\n      } else if(e.key === \"Enter\" || e.key === \"Tab\"){\n        e.preventDefault();\n        choisir(etat.actif);\n      } else if(e.key === \"Escape\"){\n        e.preventDefault();\n        fermer();\n      }\n    });\n    champ.addEventListener(\"blur\", function(){\n      window.setTimeout(function(){\n        if(!etat.saisieTheme && !etat.creationEnCours) fermer();\n      }, 150);\n    });\n  }\n\n  function aujourdhui(){\n    var d = new Date();\n    var p = function(n){ return (n < 10 ? \"0\" : \"\") + n; };\n    return d.getFullYear() + \"-\" + p(d.getMonth() + 1) + \"-\" + p(d.getDate());\n  }\n\n  /* ---------- Édition depuis la fiche, v0.3.2 ----------\n     Ajout au pouce, correction gardée, sortie native. Le panneau\n     Modifier dense est retiré : le geste fréquent, ajouter une\n     impression ou une citation, vit dans une barre fixe en bas de\n     fiche, destination visible. Corriger passe par toucher la\n     section, un seul champ à la fois, garde anti-écrasement côté\n     plugin, brouillon conservé en cas de refus. Note et dates en\n     pastilles, micro-édition un champ. La note native en nouvel\n     onglet reste la porte de sortie pour les grosses réécritures. */\n  var edition = {\n    id: 0,\n    callbacks: {},\n    livre: null,\n    destination: \"Impressions\",\n    dernierAjout: null,\n    minuteurAnnuler: null,\n  };\n\n  function envoyerEdition(type, charge, callback){\n    edition.id++;\n    var id = edition.id;\n    edition.callbacks[id] = callback;\n    var message = {type: type, id: id};\n    for(var cle in charge) message[cle] = charge[cle];\n    envoyer(message);\n  }\n\n  function surEditionResultat(data){\n    var callback = edition.callbacks[data.id];\n    delete edition.callbacks[data.id];\n    if(callback) callback(data);\n  }\n\n  /* Miroir local de l'ajout, pour mettre la fiche à jour sur place\n     sans recharger l'iframe, défilement préservé. */\n  function texteApresAjout(texte, nom, bloc){\n    var lignes = String(texte || \"\").split(\"\\n\");\n    var debut = -1, fin = lignes.length;\n    for(var i = 0; i < lignes.length; i++){\n      var m = lignes[i].match(/^#{1,4}\\s+(.*?)\\s*$/);\n      if(!m) continue;\n      if(debut >= 0){ fin = i; break; }\n      if(m[1] === nom) debut = i;\n    }\n    if(debut < 0){\n      return (texte ? texte.replace(/\\s+$/, \"\") + \"\\n\\n\" : \"\") +\n        \"## \" + nom + \"\\n\\n\" + bloc;\n    }\n    var avant = lignes.slice(0, fin).join(\"\\n\").replace(/\\s+$/, \"\");\n    var apres = lignes.slice(fin).join(\"\\n\");\n    return avant + \"\\n\\n\" + bloc + (apres ? \"\\n\\n\" + apres : \"\");\n  }\n\n  function texteApresSection(texte, nom, nouveau){\n    var lignes = String(texte || \"\").split(\"\\n\");\n    var debut = -1, fin = lignes.length;\n    for(var i = 0; i < lignes.length; i++){\n      var m = lignes[i].match(/^#{1,4}\\s+(.*?)\\s*$/);\n      if(!m) continue;\n      if(debut >= 0){ fin = i; break; }\n      if(m[1] === nom) debut = i;\n    }\n    var propre = String(nouveau || \"\").trim();\n    if(debut < 0){\n      return (texte ? texte.replace(/\\s+$/, \"\") + \"\\n\\n\" : \"\") +\n        \"## \" + nom + (propre ? \"\\n\\n\" + propre : \"\");\n    }\n    var tete = lignes.slice(0, debut + 1).join(\"\\n\");\n    var apres = lignes.slice(fin).join(\"\\n\");\n    return tete + (propre ? \"\\n\\n\" + propre : \"\") +\n      (apres ? \"\\n\\n\" + apres : \"\");\n  }\n\n  function rerendreNoteTexte(livre){\n    var feuille = document.getElementById(\"feuille\");\n    var zone = feuille && feuille.querySelector(\".note-texte\");\n    if(!zone) return;\n    var haut = feuille.scrollTop;\n    zone.innerHTML = markdownSimple(livre.texte);\n    installerSectionsTouchables(livre);\n    feuille.scrollTop = haut;\n  }\n\n  function installerSectionsTouchables(livre){\n    if(!ECRITURE) return;\n    var feuille = document.getElementById(\"feuille\");\n    var zone = feuille && feuille.querySelector(\".note-texte\");\n    if(!zone) return;\n    var enfants = Array.prototype.slice.call(zone.children);\n    var presentes = {};\n    var courante = null;\n    enfants.forEach(function(enfant){\n      var titre = /^H[34]$/.test(enfant.tagName)\n        ? enfant.textContent.trim() : null;\n      if(titre && SECTIONS.indexOf(titre) >= 0){\n        presentes[titre] = true;\n        courante = document.createElement(\"div\");\n        courante.className = \"section-touchable\";\n        courante.dataset.section = titre;\n        zone.insertBefore(courante, enfant);\n        courante.appendChild(enfant);\n        var crayon = document.createElement(\"span\");\n        crayon.className = \"section-crayon\";\n        crayon.setAttribute(\"aria-hidden\", \"true\");\n        crayon.textContent = \"✎\";\n        enfant.appendChild(crayon);\n      } else if(titre){\n        courante = null;\n      } else if(courante){\n        courante.appendChild(enfant);\n      }\n    });\n    SECTIONS.forEach(function(nom){\n      if(presentes[nom]) return;\n      var vide = document.createElement(\"div\");\n      vide.className = \"section-touchable section-vide\";\n      vide.dataset.section = nom;\n      vide.innerHTML = \"<h3>\" + nom +\n        '<span class=\"section-crayon\" aria-hidden=\"true\">✎</span></h3>' +\n        '<p class=\"section-vide-texte\">Rien pour le moment, ' +\n        \"toucher pour écrire.</p>\";\n      zone.appendChild(vide);\n    });\n    zone.querySelectorAll(\".section-touchable\").forEach(function(bloc){\n      bloc.setAttribute(\"role\", \"button\");\n      bloc.setAttribute(\"tabindex\", \"0\");\n      bloc.setAttribute(\"aria-label\",\n        \"Corriger la section \" + bloc.dataset.section);\n      var depart = null;\n      bloc.addEventListener(\"pointerdown\", function(e){\n        depart = {x: e.clientX, y: e.clientY, t: Date.now()};\n      });\n      bloc.addEventListener(\"pointerup\", function(e){\n        if(!depart) return;\n        var dx = Math.abs(e.clientX - depart.x);\n        var dy = Math.abs(e.clientY - depart.y);\n        var duree = Date.now() - depart.t;\n        depart = null;\n        /* Toucher franc seulement : un défilement ne déclenche\n           rien, ni un appui long de sélection. */\n        if(dx > 10 || dy > 10 || duree > 600) return;\n        if(e.target.closest &&\n           e.target.closest(\"button, a, input, textarea\")) return;\n        ouvrirEditeurSection(livre, bloc.dataset.section);\n      });\n      bloc.addEventListener(\"keydown\", function(e){\n        if(e.key === \"Enter\" || e.key === \" \"){\n          e.preventDefault();\n          ouvrirEditeurSection(livre, bloc.dataset.section);\n        }\n      });\n    });\n  }\n\n  function fermerVoileEdition(){\n    var voile = document.getElementById(\"edition-voile\");\n    if(voile) voile.remove();\n  }\n\n  function ouvrirEditeurSection(livre, nom){\n    fermerVoileEdition();\n    var instantane = sectionDe(livre.texte, nom);\n    var voile = document.createElement(\"div\");\n    voile.id = \"edition-voile\";\n    voile.className = \"edition-voile\";\n    voile.setAttribute(\"role\", \"dialog\");\n    voile.setAttribute(\"aria-modal\", \"true\");\n    voile.setAttribute(\"aria-label\", \"Corriger \" + nom);\n    voile.innerHTML =\n      '<div class=\"edition-panneau\">' +\n      '<div class=\"edition-entete\"><h3>' + nom + \"</h3>\" +\n      '<button type=\"button\" class=\"ajout-lien\" id=\"edition-natif\">' +\n      \"Ouvrir dans Obsidian</button>\" +\n      '<button type=\"button\" class=\"pont-icone\" id=\"edition-fermer\" ' +\n      'aria-label=\"Fermer\">✕</button></div>' +\n      '<textarea id=\"edition-texte\" aria-label=\"' + nom + '\">' +\n      echapper(instantane) + \"</textarea>\" +\n      '<p class=\"pont-statut\" id=\"edition-statut\" ' +\n      'aria-live=\"polite\"></p>' +\n      '<div class=\"pont-actions ajout-actions\">' +\n      '<button type=\"button\" class=\"pont-bouton\" ' +\n      'id=\"edition-enregistrer\">Enregistrer</button></div></div>';\n    document.body.appendChild(voile);\n    var zone = document.getElementById(\"edition-texte\");\n    installerAutocomplete(zone,\n      voile.querySelector(\".edition-panneau\"), livre);\n    zone.focus();\n    zone.setSelectionRange(zone.value.length, zone.value.length);\n    document.getElementById(\"edition-fermer\")\n      .addEventListener(\"click\", fermerVoileEdition);\n    document.getElementById(\"edition-natif\")\n      .addEventListener(\"click\", function(){\n        envoyer({type: \"explorateur:ouvrir-note\",\n          fichier: livre.fichier, section: nom, edition: true});\n      });\n    var bouton = document.getElementById(\"edition-enregistrer\");\n    bouton.addEventListener(\"click\", function(){\n      var statut = document.getElementById(\"edition-statut\");\n      bouton.disabled = true;\n      statut.textContent = \"Enregistrement…\";\n      statut.className = \"pont-statut\";\n      envoyerEdition(\"explorateur:editer-section\", {\n        fichier: livre.fichier, section: nom,\n        texte: zone.value, instantane: instantane,\n      }, function(resultat){\n        bouton.disabled = false;\n        if(resultat.ok){\n          livre.texte = texteApresSection(livre.texte, nom, zone.value);\n          fermerVoileEdition();\n          rerendreNoteTexte(livre);\n        } else {\n          /* Brouillon conservé dans la zone, rien n'est perdu. */\n          statut.textContent = resultat.message || \"Échec.\";\n          statut.className = \"pont-statut erreur\";\n        }\n      });\n    });\n  }\n\n  function ouvrirMicroChamp(livre, cle, libelle, valeur, type){\n    fermerVoileEdition();\n    var voile = document.createElement(\"div\");\n    voile.id = \"edition-voile\";\n    voile.className = \"edition-voile micro\";\n    voile.setAttribute(\"role\", \"dialog\");\n    voile.setAttribute(\"aria-modal\", \"true\");\n    voile.setAttribute(\"aria-label\", libelle);\n    voile.innerHTML =\n      '<div class=\"edition-panneau micro-panneau\">' +\n      '<div class=\"edition-entete\"><h3>' + libelle + \"</h3>\" +\n      '<button type=\"button\" class=\"pont-icone\" id=\"edition-fermer\" ' +\n      'aria-label=\"Fermer\">✕</button></div>' +\n      '<div class=\"pont-champ\"><input type=\"' + type +\n      '\" id=\"edition-champ\" value=\"' + echapper(valeur || \"\") +\n      '\"></div>' +\n      '<p class=\"pont-statut\" id=\"edition-statut\" ' +\n      'aria-live=\"polite\"></p>' +\n      '<div class=\"pont-actions ajout-actions\">' +\n      '<button type=\"button\" class=\"pont-bouton\" ' +\n      'id=\"edition-enregistrer\">Enregistrer</button></div></div>';\n    document.body.appendChild(voile);\n    var champ = document.getElementById(\"edition-champ\");\n    champ.focus();\n    document.getElementById(\"edition-fermer\")\n      .addEventListener(\"click\", fermerVoileEdition);\n    var bouton = document.getElementById(\"edition-enregistrer\");\n    bouton.addEventListener(\"click\", function(){\n      var brut = champ.value.trim();\n      var nouvelle = brut || null;\n      var instantane = cle === \"started\" ? livre.debut\n        : cle === \"finished\" ? livre.fin : livre.note;\n      bouton.disabled = true;\n      envoyerEdition(\"explorateur:editer-champ\", {\n        fichier: livre.fichier, cle: cle, valeur: nouvelle,\n        instantane: instantane,\n      }, function(resultat){\n        bouton.disabled = false;\n        if(resultat.ok){\n          if(cle === \"started\") livre.debut = nouvelle;\n          if(cle === \"finished\") livre.fin = nouvelle;\n          majStatutLivre(livre);\n          fermerVoileEdition();\n          installerMicro(livre);\n          if(typeof rendre === \"function\") rendre();\n        } else {\n          var statut = document.getElementById(\"edition-statut\");\n          statut.textContent = resultat.message || \"Échec.\";\n          statut.className = \"pont-statut erreur\";\n        }\n      });\n    });\n  }\n\n  function majStatutLivre(livre){\n    var avant = livre.statut;\n    livre.statut = livre.fin ? \"termine\"\n      : livre.debut ? \"en_cours\" : \"a_venir\";\n    var libelles = {termine:\"Terminé\", en_cours:\"En cours\",\n                    a_venir:\"À venir\"};\n    var compte = document.querySelector(\".entete-detail .compte\");\n    if(compte) compte.textContent = libelles[livre.statut] || \"\";\n    document.querySelectorAll(\"[data-statut]\").forEach(function(b){\n      var code = b.dataset.statut;\n      var n = code === \"tous\" ? LIVRES.length\n        : LIVRES.filter(function(l){ return l.statut === code; }).length;\n      var petit = b.querySelector(\"small\");\n      if(petit) petit.textContent = n;\n    });\n    if(avant !== livre.statut && ECRITURE){\n      var champ = document.getElementById(\"barre-ajout-champ\");\n      var brouillon = champ ? champ.value : \"\";\n      installerBarreAjout(livre);\n      var nouveau = document.getElementById(\"barre-ajout-champ\");\n      if(nouveau && brouillon) nouveau.value = brouillon;\n    }\n  }\n\n  function editerChampDirect(livre, cle, valeur, instantane, apres){\n    envoyerEdition(\"explorateur:editer-champ\", {\n      fichier: livre.fichier, cle: cle, valeur: valeur,\n      instantane: instantane,\n    }, function(resultat){\n      if(resultat.ok){\n        if(apres) apres();\n        majStatutLivre(livre);\n        installerMicro(livre);\n        /* Données en mémoire déjà à jour : rerendre les vues\n           tout de suite, tier list comprise, livre déplacé de\n           strate et label changé sans rechargement. rendre()\n           préserve le défilement de la page. */\n        if(typeof rendre === \"function\") rendre();\n      } else {\n        statutBarre(resultat.message || \"Échec.\", true);\n      }\n    });\n  }\n\n  function installerMicro(livre){\n    var zone = document.getElementById(\"pont-micro\");\n    if(!zone) return;\n    var pastilles = \"\";\n    for(var n = 1; n <= 10; n++){\n      pastilles += '<button type=\"button\" class=\"pastille-note' +\n        (livre.note === n ? \" active\" : \"\") + '\" data-note=\"' + n +\n        '\" aria-label=\"Note ' + n + ' sur 10\">' + n + \"</button>\";\n    }\n    function ligneDate(cle, libelle, valeur){\n      return '<div class=\"micro-ligne\"><span class=\"micro-libelle\">' +\n        libelle + '</span>' +\n        '<button type=\"button\" class=\"micro-valeur\" data-date=\"' +\n        cle + '\">' + (valeur || \"·\") + \"</button>\" +\n        '<button type=\"button\" class=\"micro-aujourdhui\" ' +\n        'data-aujourdhui=\"' + cle + '\">Aujourd’hui</button></div>';\n    }\n    function ligneTier(){\n      var codes = [\"S\",\"A\",\"B\",\"C\",\"D\",\"F\"], boutons = \"\";\n      codes.forEach(function(code){\n        boutons += '<button type=\"button\" class=\"pastille-tier' +\n          (livre.tier === code ? \" active\" : \"\") + '\" data-tier=\"' +\n          code + '\" aria-pressed=\"' +\n          (livre.tier === code ? \"true\" : \"false\") +\n          '\" aria-label=\"Tier ' + code + '\">' + code + \"</button>\";\n      });\n      return '<div class=\"micro-ligne\"><span class=\"micro-libelle\">' +\n        'Tier</span><div class=\"pastilles-tier\">' + boutons +\n        \"</div></div>\";\n    }\n    function ligneReco(){\n      /* Deux types, grand-public et fans, retoucher l'actif\n         efface. Même famille segmentée que le reste, fini le\n         Oui rose plein disproportionné, capture du 23 déc. */\n      var valeur = livre.recommandation === \"oui\"\n        ? \"grand-public\" : livre.recommandation;\n      function choix(code, libelle){\n        var actif = valeur === code;\n        return '<button type=\"button\" class=\"' +\n          (actif ? \"active\" + (code === \"grand-public\" ? \" bordeaux\" : \"\") : \"\") +\n          '\" data-reco=\"' + code + '\" aria-pressed=\"' +\n          (actif ? \"true\" : \"false\") + '\">' + libelle + \"</button>\";\n      }\n      return '<div class=\"micro-ligne\"><span class=\"micro-libelle\">' +\n        'Recommander</span><div class=\"micro-segment\" role=\"group\" ' +\n        'aria-label=\"Recommandation\">' +\n        choix(\"grand-public\", \"Grand public\") +\n        choix(\"fans\", \"Fans du genre\") + \"</div></div>\";\n    }\n    function ligneRelire(){\n      var actif = livre.relire === \"oui\";\n      function choix(code, libelle){\n        var on = actif === (code === \"oui\");\n        return '<button type=\"button\" class=\"' + (on ? \"active\" : \"\") +\n          '\" data-relire=\"' + code + '\" aria-pressed=\"' +\n          (on ? \"true\" : \"false\") + '\">' + libelle + \"</button>\";\n      }\n      return '<div class=\"micro-ligne\"><span class=\"micro-libelle\">' +\n        'À relire</span><div class=\"micro-segment\" role=\"group\" ' +\n        'aria-label=\"À relire\">' + choix(\"non\", \"Non\") +\n        choix(\"oui\", \"Oui\") + \"</div></div>\";\n    }\n    zone.innerHTML =\n      '<div class=\"micro-ligne\"><span class=\"micro-libelle\">Note</span>' +\n      '<div class=\"pastilles-note\">' + pastilles + \"</div></div>\" +\n      ligneDate(\"started\", \"Commencé\", livre.debut) +\n      ligneDate(\"finished\", \"Terminé\", livre.fin) +\n      ligneTier() +\n      ligneReco() + ligneRelire();\n    zone.querySelectorAll(\".pastille-note\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var valeur = Number(b.dataset.note);\n        editerChampDirect(livre, \"rating_num\", valeur, livre.note,\n          function(){ livre.note = valeur; });\n      });\n    });\n    zone.querySelectorAll(\"[data-aujourdhui]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var cle = b.dataset.aujourdhui;\n        var valeur = aujourdhui();\n        var instantane = cle === \"started\" ? livre.debut : livre.fin;\n        editerChampDirect(livre, cle, valeur, instantane, function(){\n          if(cle === \"started\") livre.debut = valeur;\n          else livre.fin = valeur;\n        });\n      });\n    });\n    zone.querySelectorAll(\"[data-date]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var cle = b.dataset.date;\n        ouvrirMicroChamp(livre, cle,\n          cle === \"started\" ? \"Commencé\" : \"Terminé\",\n          cle === \"started\" ? livre.debut : livre.fin, \"date\");\n      });\n    });\n    zone.querySelectorAll(\"[data-tier]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var code = b.dataset.tier;\n        /* Retoucher le tier actif l'efface. */\n        var valeur = livre.tier === code ? null : code;\n        editerChampDirect(livre, \"tier\", valeur, livre.tier,\n          function(){ livre.tier = valeur; });\n      });\n    });\n    zone.querySelectorAll(\"[data-reco]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var actuel = livre.recommandation === \"oui\"\n          ? \"grand-public\" : livre.recommandation;\n        var valeur = actuel === b.dataset.reco ? null : b.dataset.reco;\n        editerChampDirect(livre, \"recommandation\", valeur,\n          livre.recommandation,\n          function(){ livre.recommandation = valeur; });\n      });\n    });\n    zone.querySelectorAll(\"[data-relire]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var valeur = b.dataset.relire === \"oui\" ? \"oui\" : null;\n        if((livre.relire === \"oui\") === (valeur === \"oui\")) return;\n        editerChampDirect(livre, \"relire\", valeur, livre.relire,\n          function(){ livre.relire = valeur; });\n      });\n    });\n  }\n\n  function statutBarre(message, erreur, annulable){\n    var statut = document.getElementById(\"barre-ajout-statut\");\n    if(!statut) return;\n    statut.innerHTML = \"\";\n    var texte = document.createElement(\"span\");\n    texte.textContent = message;\n    statut.appendChild(texte);\n    statut.className = \"barre-ajout-statut\" + (erreur ? \" erreur\" : \"\");\n    if(annulable && edition.dernierAjout){\n      var bouton = document.createElement(\"button\");\n      bouton.type = \"button\";\n      bouton.className = \"ajout-lien\";\n      bouton.textContent = \"Annuler\";\n      bouton.addEventListener(\"click\", annulerDernierAjout);\n      statut.appendChild(bouton);\n    }\n  }\n\n  function annulerDernierAjout(){\n    var ajout = edition.dernierAjout;\n    if(!ajout) return;\n    envoyerEdition(\"explorateur:annuler-ajout\", {\n      fichier: ajout.livre.fichier, section: ajout.section,\n      bloc: ajout.bloc,\n    }, function(resultat){\n      if(resultat.ok){\n        ajout.livre.texte = ajout.livre.texte\n          .replace(\"\\n\\n\" + ajout.bloc, \"\")\n          .replace(ajout.bloc, \"\");\n        edition.dernierAjout = null;\n        rerendreNoteTexte(ajout.livre);\n        statutBarre(\"Ajout annulé.\", false);\n      } else {\n        statutBarre(resultat.message || \"Annulation impossible.\", true);\n      }\n    });\n  }\n\n  function retirerBarreAjout(){\n    var barre = document.getElementById(\"barre-ajout\");\n    if(barre && barre._nettoyerClavier) barre._nettoyerClavier();\n    if(barre) barre.remove();\n    fermerVoileEdition();\n    if(edition.minuteurAnnuler){\n      window.clearTimeout(edition.minuteurAnnuler);\n      edition.minuteurAnnuler = null;\n    }\n    edition.dernierAjout = null;\n    edition.livre = null;\n  }\n\n  function installerBarreAjout(livre){\n    retirerBarreAjout();\n    if(!ECRITURE) return;\n    edition.livre = livre;\n    var termine = livre.statut === \"termine\";\n    var aVenir = livre.statut === \"a_venir\";\n    var intro = termine ? questionIntrospection(livre) : null;\n    var barre = document.createElement(\"div\");\n    barre.id = \"barre-ajout\";\n    barre.className = \"barre-ajout\" + (aVenir ? \" barre-contexte\" : \"\");\n    barre.innerHTML =\n      '<p class=\"barre-ajout-statut\" id=\"barre-ajout-statut\" ' +\n      'aria-live=\"polite\"></p>' +\n      (termine || aVenir\n        ? '<p class=\"barre-question\" id=\"barre-question\"></p>'\n        : '<div class=\"barre-segment\" role=\"group\" ' +\n          'aria-label=\"Destination de l’ajout\">' +\n          '<span class=\"barre-segment-pastille\" ' +\n          'aria-hidden=\"true\"></span>' +\n          '<button type=\"button\" class=\"barre-segment-choix\" ' +\n          'data-destination=\"Impressions\" aria-pressed=\"true\">' +\n          'Impressions</button>' +\n          '<button type=\"button\" class=\"barre-segment-choix\" ' +\n          'data-destination=\"Citations\" aria-pressed=\"false\">' +\n          'Citations</button></div>') +\n      '<div class=\"barre-ajout-ligne\">' +\n      '<textarea id=\"barre-ajout-champ\" rows=\"1\" ' +\n      'enterkeyhint=\"send\"></textarea>' +\n      '<button type=\"button\" class=\"barre-envoyer\" ' +\n      'id=\"barre-envoyer\" aria-label=\"Envoyer\" disabled>↑</button>' +\n      \"</div>\";\n    document.body.appendChild(barre);\n    if(termine || aVenir){\n      var zoneQuestion = document.getElementById(\"barre-question\");\n      zoneQuestion.textContent = aVenir\n        ? \"Contexte\"\n        : intro ? intro.question\n        : \"Question d’introspection à venir lors de la prochaine revue.\";\n    }\n    var choixDestination =\n      barre.querySelectorAll(\".barre-segment-choix\");\n    var champ = document.getElementById(\"barre-ajout-champ\");\n    var envoyerBouton = document.getElementById(\"barre-envoyer\");\n    var envoiEnCours = false;\n    function majDestination(){\n      /* Pastille qui glisse et placeholder qui suit la\n         destination immediatement au basculement, clarification\n         de Nicolas le 23 dec. 2026, sans toucher au focus. */\n      choixDestination.forEach(function(b){\n        var actif = b.dataset.destination === edition.destination;\n        b.classList.toggle(\"active\", actif);\n        b.setAttribute(\"aria-pressed\", actif ? \"true\" : \"false\");\n      });\n      var segment = barre.querySelector(\".barre-segment\");\n      if(segment) segment.dataset.destination = edition.destination;\n      majPlaceholder();\n    }\n    function majPlaceholder(){\n      champ.placeholder = aVenir\n        ? \"Que cherches-tu?\"\n        : termine\n        ? (intro ? (intro.reponse\n            ? \"Ajoute à ta réponse\" : \"Écris ta réponse\")\n          : \"Réponse quand la question arrivera\")\n        : edition.destination === \"Citations\"\n          ? \"Écris ta citation\" : \"Écris ton impression\";\n      champ.setAttribute(\"enterkeyhint\",\n        !termine && !aVenir && edition.destination === \"Citations\"\n          ? \"enter\" : \"send\");\n      champ.disabled = termine && !intro;\n      champ.setAttribute(\"aria-label\", champ.placeholder);\n    }\n    function majChamp(){\n      envoyerBouton.disabled = envoiEnCours || !champ.value.trim() ||\n        (termine && !intro);\n      champ.style.height = \"auto\";\n      champ.style.height = Math.min(champ.scrollHeight, 120) + \"px\";\n    }\n    choixDestination.forEach(function(b){\n      /* Le basculement ne doit ni ouvrir ni fermer le clavier :\n         empêcher le bouton de voler le focus au champ, sans\n         jamais appeler focus ni blur ici. preventDefault sur\n         pointerdown et mousedown bloque le changement de focus\n         tout en laissant le click se produire, demande de\n         Nicolas le 22 déc. 2026. */\n      ComposantsPartages.gardeFocus(b);\n      b.addEventListener(\"click\", function(){\n        edition.destination = b.dataset.destination;\n        majDestination();\n      });\n    });\n    champ.addEventListener(\"input\", majChamp);\n    installerAutocomplete(champ, barre, livre);\n    /* Entree envoie, sauf en destination Citations ou elle separe\n       le commentaire du texte cite : commentaire, Entree, texte\n       exact, puis bouton fleche ou double Entree a la fin envoie.\n       Une ligne vide entre les deux marche aussi, le double Entree\n       n'envoie qu'une fois le commentaire et la citation presents,\n       ou apres une ligne vide finale. Maj+Entree garde toujours le\n       saut de ligne. Autocomplete ouvert : son handler, installe\n       avant celui-ci, choisit la suggestion et preventDefault,\n       on ne fait rien. Composition IME : jamais d'envoi. */\n    champ.addEventListener(\"keydown\", function(e){\n      if(e.key !== \"Enter\") return;\n      var citation = !termine && !aVenir &&\n        edition.destination === \"Citations\";\n      /* Décision Entrée du module partagé chat.js, même\n         sémantique : citation sépare, double Entrée envoie,\n         autocomplete ouvert, Maj et composition IME respectés. */\n      var decision = ChatPartage.decisionEntree({\n        value: champ.value,\n        selectionStart: champ.selectionStart,\n        selectionEnd: champ.selectionEnd,\n        mode: citation ? \"citation\" : \"envoi\",\n        shiftKey: e.shiftKey, isComposing: e.isComposing,\n        keyCode: e.keyCode, defaultPrevented: e.defaultPrevented,\n      });\n      if(decision !== \"envoi\") return;\n      e.preventDefault();\n      if(!envoyerBouton.disabled) envoyerBouton.click();\n    });\n    /* Barre au-dessus du clavier, architecture v0.4.8.\n       Révision complète après diagnostic réel sur iPhone le\n       23 décembre 2026 : dans l'iframe sandboxée, l'écart\n       visualViewport reste zéro quand le clavier ouvre,\n       aucun événement viewport, mesure null, apprentissage\n       jamais fait, amorce devinée de 300 fausse, barre trop\n       haut puis saut. Le webview Obsidian rétrécit avec le\n       clavier ou déplace son visualViewport, mais seulement\n       le document principal le voit. Le plugin mesure donc\n       sa géométrie et la transmet ici, valeurs brutes. Le\n       pont calcule la levée exacte de sa barre : zéro quand\n       le webview rétrécit, la barre ride le bas de l'iframe\n       sans transform, hauteur du clavier quand il se\n       superpose. Diagnostic du 23 décembre 2026 au soir :\n       le webview rétrécit l'iframe de 874 à 546, clavier\n       328, mais la géométrie ne le montre qu'à 478 ms,\n       basVisible parent faux, barre qui ride le bas puis\n       saut tardif. v0.4.9 anticipe : dès le focus, la\n       barre monte en transition synchronisée vers la\n       hauteur de rétrécissement apprise et persistée,\n       328 mesuré sur son iPhone la première fois, puis le\n       transform se relâche instantanément, au pixel, à\n       mesure que l'iframe rétrécit, aucun double compte,\n       aucun saut à 478 ms. Jamais bouger pendant le geste\n       tactile, montée au focus seulement, un clic\n       préservé. */\n    var champActif = false;\n    var dernierEcart = -1;\n    var debutFocus = 0;\n    var hauteurAmorce = 0;\n    var hauteurReference = 0;\n    var enFermeture = false;\n    var minuteurApprentissage = null;\n    var diagnosticClavier = [];\n    var geometrieParent = edition.geometrieClavier || null;\n    var geometrieParentA = 0;\n    if(edition.hauteurClavier === undefined ||\n       edition.hauteurClavier === null){\n      edition.hauteurClavier =\n        typeof HAUTEUR_CLAVIER_PERSISTEE !== \"undefined\" &&\n        HAUTEUR_CLAVIER_PERSISTEE >= 0\n          ? HAUTEUR_CLAVIER_PERSISTEE : null;\n    }\n    function diagClavier(quoi){\n      diagnosticClavier.push(\n        Math.round(performance.now() - debutFocus) + \" ms \" + quoi);\n      if(diagnosticClavier.length > 40) diagnosticClavier.shift();\n    }\n    function brutIframe(){\n      var vv = window.visualViewport;\n      return \"iframe innerH \" + window.innerHeight +\n        \" vv \" + (vv ? Math.round(vv.height) + \"/\" +\n          Math.round(vv.offsetTop) : \"absent\");\n    }\n    function brutParent(){\n      var g = geometrieParent;\n      if(!g) return \"parent absent\";\n      return \"parent innerH \" + g.innerH + \" vv \" +\n        (g.vvH === null ? \"absent\"\n          : Math.round(g.vvH) + \"/\" + Math.round(g.vvOffsetTop)) +\n        \" iframe \" + Math.round(g.iframeTop) + \"..\" +\n        Math.round(g.iframeBottom) + \" basVisible \" +\n        Math.round(g.basVisible) + \" leveeIframe \" + g.leveeIframe;\n    }\n    function transformActuel(){\n      var t = window.getComputedStyle(barre).transform;\n      if(!t || t === \"none\") return 0;\n      var m = t.match(/matrix\\(([^)]+)\\)/);\n      if(!m) return 0;\n      var parts = m[1].split(\",\");\n      return parseFloat(parts[5]) || 0;\n    }\n    /* Levée exacte depuis la géométrie du parent : bas de la\n       barre sans transform, en coordonnées parent, ramené\n       8 px au-dessus du bas visible. Zéro ou négatif borné\n       à zéro quand le webview a déjà rétréci. */\n    function reserveChat(){\n      var basSansTransform =\n        barre.getBoundingClientRect().bottom - transformActuel();\n      return Math.max(0, Math.round(\n        window.innerHeight - basSansTransform - 8));\n    }\n    function calculerLevee(){\n      /* Levée exacte du module partagé chat.js, même formule. */\n      var basSansTransform =\n        barre.getBoundingClientRect().bottom - transformActuel();\n      return ChatPartage.calculerLevee(\n        geometrieParent, basSansTransform);\n    }\n    function placerBarre(hauteur, duree){\n      if(Math.abs(hauteur - dernierEcart) <= 1) return;\n      dernierEcart = hauteur;\n      barre.style.transitionDuration = duree || \"\";\n      barre.style.transform = hauteur !== 0\n        ? \"translateY(\" + (-hauteur) + \"px)\" : \"\";\n      diagClavier(\"barre vers \" + hauteur);\n    }\n    function retrecissementActuel(){\n      var h = geometrieParent && geometrieParent.iframeH !== null\n        ? geometrieParent.iframeH : window.innerHeight;\n      if(!hauteurReference || h === null) return 0;\n      return Math.round(Math.max(0, Math.min(430,\n        hauteurReference - h)));\n    }\n    function apprendreClavier(){\n      minuteurApprentissage = null;\n      if(!champActif) return;\n      var retreci = retrecissementActuel();\n      var levee = calculerLevee();\n      diagClavier(\"mesure retrecissement \" + retreci +\n        \" levee \" + levee + \", amorce \" +\n        hauteurAmorce + \", \" + brutIframe() + \", \" +\n        brutParent());\n      /* Hauteur apprise : le rétrécissement réel, 328 sur\n         son iPhone, sinon la levée en mode superposé. */\n      if(retreci > 50){\n        edition.hauteurClavier = retreci;\n      } else if(levee !== null && levee > 0){\n        /* Levee mesuree depuis le chat bas, marge de coin\n           seulement : rajouter cette reserve pour garder la\n           hauteur de clavier complete apprise. */\n        edition.hauteurClavier = levee + reserveChat();\n      }\n      envoyer({type: \"explorateur:hauteur-clavier\",\n        appris: edition.hauteurClavier !== null,\n        hauteur: edition.hauteurClavier,\n        diagnostic: diagnosticClavier.join(\"\\n\")});\n    }\n    /* Géométrie du parent reçue par le gestionnaire de\n       messages global, voir plus bas. Pendant le focus, la\n       barre suit la levée calculée en transition courte\n       reciblée, synchrone avec l'animation du clavier. */\n    edition.surGeometrieClavier = function(geometrie, raison){\n      geometrieParent = geometrie;\n      geometrieParentA = performance.now();\n      var retreci = retrecissementActuel();\n      if(enFermeture){\n        if(retreci <= 8){\n          enFermeture = false;\n          placerBarre(0, \"0s\");\n          diagClavier(\"geometrie \" + raison +\n            \" iframe regrossie, transform relache\");\n        }\n        return;\n      }\n      if(!champActif) return;\n      if(retreci > 8){\n        /* Iframe rétrécie : relâcher le transform du même\n           montant, instantanément, le bas visuel ne bouge\n           pas, aucun saut quand la géométrie arrive tard. */\n        var cible = hauteurAmorce - reserveChat() - retreci;\n        diagClavier(\"geometrie \" + raison +\n          \" retrecissement \" + retreci + \" cible \" + cible +\n          \", \" + brutParent());\n        placerBarre(cible, \"0s\");\n        return;\n      }\n      var levee = calculerLevee();\n      diagClavier(\"geometrie \" + raison + \" levee \" + levee +\n        \", \" + brutParent());\n      if(levee !== null && levee > 0) placerBarre(levee, \".18s\");\n    };\n    barre._nettoyerClavier = function(){\n      if(minuteurApprentissage){\n        window.clearTimeout(minuteurApprentissage);\n      }\n      if(edition.surGeometrieClavier){\n        edition.surGeometrieClavier = null;\n      }\n    };\n    champ.addEventListener(\"focus\", function(){\n      champActif = true;\n      document.body.classList.add(\"clavier-actif\");\n      enFermeture = false;\n      debutFocus = performance.now();\n      diagnosticClavier = [];\n      hauteurReference = Math.max(window.innerHeight,\n        geometrieParent && geometrieParent.iframeH\n          ? geometrieParent.iframeH : 0);\n      /* Amorce : rétrécissement appris, 328 mesuré sur son\n         iPhone le 23 décembre 2026 tant que rien n'est\n         appris, l'ancien zéro appris est ignoré. */\n      hauteurAmorce = edition.hauteurClavier !== null &&\n        edition.hauteurClavier > 0\n        ? edition.hauteurClavier : 328;\n      diagClavier(\"focus, amorce \" + hauteurAmorce +\n        (edition.hauteurClavier !== null &&\n         edition.hauteurClavier > 0\n          ? \" apprise\" : \" 328 mesuree, a apprendre\") +\n        \" reference \" + hauteurReference +\n        \", \" + brutIframe() + \", \" + brutParent());\n      placerBarre(Math.max(0, hauteurAmorce - reserveChat()), \".25s\");\n      envoyer({type: \"explorateur:clavier-focus\"});\n      if(minuteurApprentissage){\n        window.clearTimeout(minuteurApprentissage);\n      }\n      minuteurApprentissage =\n        window.setTimeout(apprendreClavier, 700);\n    });\n    champ.addEventListener(\"blur\", function(){\n      champActif = false;\n      document.body.classList.remove(\"clavier-actif\");\n      if(minuteurApprentissage){\n        window.clearTimeout(minuteurApprentissage);\n        minuteurApprentissage = null;\n      }\n      diagClavier(\"blur\");\n      /* Descente anticipée symétrique : la barre descend\n         avec le clavier, transform positif, puis se\n         relâche instantanément quand l'iframe regrossit. */\n      enFermeture = retrecissementActuel() > 8;\n      placerBarre(enFermeture ? -hauteurAmorce : 0, \".25s\");\n      if(enFermeture){\n        window.setTimeout(function(){\n          if(enFermeture){\n            enFermeture = false;\n            placerBarre(0, \"0s\");\n          }\n        }, 900);\n      }\n      envoyer({type: \"explorateur:clavier-blur\"});\n    });\n    /* Premier tap sur la fleche, v0.5.30, capture du\n       30 dec. 2026 : clavier ouvert, le tap fermait juste\n       le clavier sans envoyer. Sequence mesuree en\n       simulation 402 par 874 : pointerdown et pointerup\n       sur la fleche, puis mousedown qui vole le focus,\n       blur du champ, la barre descend de la hauteur du\n       clavier pendant le geste, mouseup et click tombent\n       sur un ancetre, jamais sur le bouton. Meme remede\n       que le toggle Impressions et Citations, prouve au\n       doigt : preventDefault sur pointerdown et mousedown\n       garde le focus, le clavier et la barre immobiles,\n       le click se produit sur la fleche et le premier\n       tap envoie, texte preserve si l'envoi echoue. */\n    ComposantsPartages.gardeFocus(envoyerBouton);\n    envoyerBouton.addEventListener(\"click\", function(){\n      var texte = champ.value.trim();\n      if(!texte || envoiEnCours) return;\n      envoiEnCours = true;\n      majChamp();\n      if(termine){\n        if(!intro) return;\n        envoyerEdition(\"explorateur:repondre-introspection\", {\n          fichier: livre.fichier, texte: texte, date: aujourdhui(),\n          instantane: sectionDe(livre.texte,\n            \"Question d’introspection\"),\n        }, function(resultat){\n          envoiEnCours = false;\n          if(resultat.ok){\n            livre.texte = texteApresAjout(livre.texte,\n              \"Question d’introspection\", resultat.bloc);\n            intro = questionIntrospection(livre);\n            champ.value = \"\";\n            majChamp();\n            majPlaceholder();\n            rerendreNoteTexte(livre);\n            if(typeof rendre === \"function\") rendre();\n            statutBarre(resultat.message ||\n              \"Réponse enregistrée.\", false);\n            champ.focus();\n          } else {\n            /* Brouillon conserve dans le champ, pret a reessayer. */\n            majChamp();\n            statutBarre(resultat.message ||\n              \"Échec de l’enregistrement.\", true);\n          }\n        });\n        return;\n      }\n      var citation = !aVenir && edition.destination === \"Citations\";\n      var section = aVenir ? \"Contexte\"\n        : citation ? \"Good quotes\" : \"Impressions\";\n      envoyerEdition(\"explorateur:ajouter-texte\", {\n        fichier: livre.fichier, section: section, texte: texte,\n        citation: citation,\n        instantane: aVenir ? sectionDe(livre.texte, \"Contexte\") : null,\n      }, function(resultat){\n        envoiEnCours = false;\n        if(resultat.ok){\n          livre.texte = texteApresAjout(\n            livre.texte, section, resultat.bloc);\n          edition.dernierAjout = {\n            livre: livre, section: section, bloc: resultat.bloc,\n          };\n          champ.value = \"\";\n          majChamp();\n          rerendreNoteTexte(livre);\n          statutBarre(resultat.message ||\n            (citation ? \"Citation ajoutée.\" : \"Impression ajoutée.\"),\n            false, true);\n          if(edition.minuteurAnnuler){\n            window.clearTimeout(edition.minuteurAnnuler);\n          }\n          edition.minuteurAnnuler = window.setTimeout(function(){\n            edition.dernierAjout = null;\n            statutBarre(\"\", false);\n          }, 8000);\n          champ.focus();\n        } else {\n          /* Brouillon conservé dans le champ, prêt à réessayer. */\n          majChamp();\n          statutBarre(resultat.message || \"Échec de l’ajout.\", true);\n        }\n      });\n    });\n    majDestination();\n    majPlaceholder();\n    majChamp();\n    placerBarre(0, \"\");\n  }\n\n  function installerPont(livre){\n    var feuille = document.getElementById(\"feuille\");\n    if(!feuille || feuille.querySelector(\".pont\")) return;\n    /* Toute la couverture est cliquable, tuile neutre aussi :\n       petit crayon sans cercle en indice. Ouvre la recherche\n       pré-remplie titre et auteur, choisir un candidat ne swappe\n       que la couverture. */\n    var zoneCouverture = feuille.querySelector(\".detail-couverture\");\n    if(zoneCouverture &&\n       !zoneCouverture.classList.contains(\"couverture-cliquable\")){\n      zoneCouverture.classList.add(\"couverture-cliquable\");\n      zoneCouverture.setAttribute(\"role\", \"button\");\n      zoneCouverture.setAttribute(\"tabindex\", \"0\");\n      zoneCouverture.setAttribute(\"aria-label\",\n        \"Changer la couverture\");\n      zoneCouverture.title = \"Changer la couverture\";\n      var crayon = document.createElement(\"span\");\n      crayon.className = \"couverture-crayon\";\n      crayon.setAttribute(\"aria-hidden\", \"true\");\n      crayon.innerHTML = '<svg viewBox=\"0 0 24 24\" fill=\"none\" ' +\n        'stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" ' +\n        'stroke-linejoin=\"round\" aria-hidden=\"true\">' +\n        '<path d=\"M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5z\"/>' +\n        '<path d=\"m15 5 4 4\"/></svg>';\n      zoneCouverture.appendChild(crayon);\n      zoneCouverture.addEventListener(\"click\", function(){\n        ouvrirCouverture(livre);\n      });\n      zoneCouverture.addEventListener(\"keydown\", function(e){\n        if(e.key === \"Enter\" || e.key === \" \"){\n          e.preventDefault();\n          ouvrirCouverture(livre);\n        }\n      });\n    }\n    var bloc = document.createElement(\"div\");\n    bloc.className = \"pont\";\n    var iconeNote = '<svg viewBox=\"0 0 24 24\" fill=\"none\" ' +\n      'stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" ' +\n      'stroke-linejoin=\"round\" aria-hidden=\"true\">' +\n      '<path d=\"M6 3h8l4 4v14H6z\"/><path d=\"M14 3v4h4\"/>' +\n      '<path d=\"M9 12h6M9 16h6\"/></svg>';\n    bloc.innerHTML = '<div class=\"pont-actions\">' +\n      '<button type=\"button\" class=\"pont-icone\" id=\"pont-ouvrir-note\" ' +\n      'aria-label=\"Ouvrir la note dans Obsidian\" ' +\n      'title=\"Ouvrir la note dans Obsidian\">' +\n      iconeNote + \"</button></div>\" +\n      (ECRITURE ? '<div class=\"pont-micro\" id=\"pont-micro\"></div>' : \"\");\n    var meta = feuille.querySelector(\".metadonnees\");\n    if(meta) feuille.insertBefore(bloc, meta);\n    else feuille.appendChild(bloc);\n    document.getElementById(\"pont-ouvrir-note\")\n      .addEventListener(\"click\", function(){\n        envoyer({type: \"explorateur:ouvrir-note\",\n          fichier: livre.fichier, edition: ECRITURE});\n      });\n    if(ECRITURE){\n      installerMicro(livre);\n      installerSectionsTouchables(livre);\n      installerBarreAjout(livre);\n    } else {\n      retirerBarreAjout();\n    }\n  }\n\n  /* ---------- Ajout de livre par ISBN ou titre ---------- */\n\n  var ajout = {\n    idRequete: 0,\n    etape: \"recherche\",\n    saisie: \"\",\n    auteur: \"\",\n    langue: \"français\",\n    candidats: [],\n    requete: null,\n    isbnExact: false,\n    erreurs: {},\n    candidat: null,\n    doublons: null,\n    confirmerDoublon: false,\n    mode: \"ajout\",\n    livreCible: null,\n    couvertureChangee: false,\n    telechargement: null,\n  };\n\n  function categoriesExistantes(){\n    var vues = {};\n    LIVRES.forEach(function(l){\n      (l.categories || []).forEach(function(c){ vues[c] = true; });\n    });\n    return Object.keys(vues).sort();\n  }\n\n  function collectionProposee(auteurs){\n    var noms = (auteurs || []).map(function(a){\n      return String(a).toLowerCase();\n    });\n    var parCollection = {};\n    LIVRES.forEach(function(l){\n      if(!l.collection) return;\n      var commun = (l.auteurs || []).some(function(a){\n        return noms.indexOf(String(a).toLowerCase()) >= 0;\n      });\n      if(!commun) return;\n      var cle = l.collection.nom;\n      if(!parCollection[cle] ||\n         l.collection.numero > parCollection[cle]){\n        parCollection[cle] = l.collection.numero;\n      }\n    });\n    var cles = Object.keys(parCollection);\n    if(cles.length !== 1) return null;\n    return {nom: cles[0], tome: parCollection[cles[0]] + 1};\n  }\n\n  function isbnValideSaisie(saisie){\n    var brut = String(saisie || \"\").replace(/[^0-9Xx]/g, \"\").toUpperCase();\n    var i, total;\n    if(brut.length === 10){\n      total = 0;\n      for(i = 0; i < 10; i++){\n        var v = brut[i] === \"X\" ? 10 : Number(brut[i]);\n        if(isNaN(v)) return false;\n        total += (10 - i) * v;\n      }\n      return total % 11 === 0;\n    }\n    if(brut.length === 13 && /^\\d+$/.test(brut)){\n      total = 0;\n      for(i = 0; i < 13; i++){\n        total += Number(brut[i]) * (i % 2 === 0 ? 1 : 3);\n      }\n      return total % 10 === 0;\n    }\n    return false;\n  }\n\n  function ressembleIsbn(saisie){\n    var brut = String(saisie || \"\").replace(/[\\s-]/g, \"\");\n    return /^[0-9Xx]{10}$/.test(brut) || /^\\d{13}$/.test(brut);\n  }\n\n  function ouvrirAjout(){\n    var ancien = document.getElementById(\"ajout-livre\");\n    if(ancien) ancien.remove();\n    var voile = document.createElement(\"div\");\n    voile.id = \"ajout-livre\";\n    voile.className = \"ajout-voile\";\n    voile.setAttribute(\"role\", \"dialog\");\n    voile.setAttribute(\"aria-modal\", \"true\");\n    voile.setAttribute(\"aria-label\", \"Ajouter un livre\");\n    voile.innerHTML = '<div class=\"ajout-panneau\" id=\"ajout-panneau\"></div>';\n    document.body.appendChild(voile);\n    voile.addEventListener(\"click\", function(e){\n      if(e.target === voile) fermerAjout();\n    });\n    ajout.mode = \"ajout\";\n    ajout.livreCible = null;\n    ajout.couvertureChangee = false;\n    ajout.etape = \"recherche\";\n    ajout.candidats = [];\n    ajout.doublons = null;\n    ajout.confirmerDoublon = false;\n    envoyer({type: \"explorateur:ajout-ouvert\"});\n    rendreAjout();\n  }\n\n  /* Changer la couverture depuis la fiche : meme panneau,\n     meme recherche, pre-rempli titre et auteur seulement,\n     ISBN vide et langue libre pour laisser plus de choix,\n     recherche lancee tout de suite. Choisir un candidat ne\n     touche que le fichier couverture, jamais la note. */\n  function ouvrirCouverture(livre){\n    ouvrirAjout();\n    ajout.mode = \"couverture\";\n    ajout.livreCible = livre;\n    ajout.saisie = livre.titre || \"\";\n    ajout.auteur = (livre.auteurs || [])[0] || \"\";\n    ajout.langue = \"\";\n    lancerRecherche(ajout.saisie, null);\n  }\n\n  /* Progression d'un telechargement de couverture, v0.3.3 :\n     aucun timeout impose, donc etape, transport, octets et\n     temps ecoule visibles, bouton Annuler toujours present.\n     Le plugin rapporte les etapes, le pont tient l'horloge. */\n  function demarrerProgresTelechargement(id, statutId, libelle){\n    terminerProgresTelechargement();\n    ajout.telechargement = {\n      id: id, statutId: statutId, libelle: libelle,\n      debut: Date.now(), dernier: null, annulationDemandee: false,\n      minuteur: null,\n    };\n    afficherProgresTelechargement();\n    ajout.telechargement.minuteur = window.setInterval(\n      afficherProgresTelechargement, 250);\n  }\n\n  function afficherProgresTelechargement(){\n    var t = ajout.telechargement;\n    if(!t) return;\n    var statut = document.getElementById(t.statutId);\n    if(!statut) return;\n    var secondes = Math.floor((Date.now() - t.debut) / 1000);\n    var d = t.dernier || {};\n    var etape = t.annulationDemandee ? \"Annulation…\"\n      : d.etape === \"verification\" ? \"Vérification de l’image\"\n      : d.etape === \"octets\" ? \"Réception de l’image\"\n      : d.etape === \"repli\" ? \"Autre chemin essayé\"\n      : \"Connexion à la source\";\n    var details = [];\n    if(d.libelle) details.push(d.libelle);\n    if(d.variante && d.variantes > 1){\n      details.push(\"variante \" + d.variante + \" sur \" + d.variantes);\n    }\n    if(d.octets){\n      details.push(Math.max(1, Math.round(d.octets / 1024)) +\n        \" Ko reçus\");\n    }\n    details.push(secondes + \" s\");\n    var pourcent = d.total && d.octets\n      ? Math.min(100, Math.round(d.octets * 100 / d.total)) : null;\n    statut.className = \"pont-statut telechargement\";\n    statut.innerHTML =\n      '<span class=\"telechargement-texte\">' +\n      echapper(t.libelle + \" · \" + etape +\n        (details.length ? \" · \" + details.join(\" · \") : \"\")) +\n      '</span>' +\n      '<span class=\"telechargement-piste\" aria-hidden=\"true\">' +\n      '<span class=\"telechargement-remplissage' +\n      (pourcent === null ? \" indetermine\" : \"\") + '\"' +\n      (pourcent === null ? \"\" :\n        ' style=\"width:' + pourcent + '%\"') +\n      '></span></span>' +\n      '<button type=\"button\" class=\"telechargement-annuler\"' +\n      (t.annulationDemandee ? \" disabled\" : \"\") +\n      '>Annuler</button>';\n    var bouton = statut.querySelector(\".telechargement-annuler\");\n    if(bouton){\n      bouton.addEventListener(\"click\", function(){\n        t.annulationDemandee = true;\n        envoyer({type: \"explorateur:annuler-telechargement\",\n                 id: t.id});\n        afficherProgresTelechargement();\n      });\n    }\n  }\n\n  function terminerProgresTelechargement(){\n    var t = ajout.telechargement;\n    if(t && t.minuteur) window.clearInterval(t.minuteur);\n    ajout.telechargement = null;\n  }\n\n  /* URL manuelle v0.4.9 : coller l'adresse directe d'une\n     image, memes transports, progression et verification\n     que les candidats, swap couverture seulement. */\n  function validerUrlManuellePont(url){\n    var brut = String(url || \"\").trim();\n    if(!brut) return null;\n    var analysee;\n    try { analysee = new URL(brut); } catch(e){ return null; }\n    if(analysee.protocol !== \"https:\" &&\n       analysee.protocol !== \"http:\") return null;\n    return analysee.href;\n  }\n  function choisirCouvertureUrl(urlBrute){\n    var statut = document.getElementById(\"ajout-statut-candidats\");\n    var url = validerUrlManuellePont(urlBrute);\n    if(!url){\n      if(statut){\n        statut.textContent = \"Colle l\\u2019adresse directe de \" +\n          \"l\\u2019image, http ou https, pas celle de la page \" +\n          \"du livre. Rien n\\u2019a été changé.\";\n        statut.className = \"pont-statut erreur\";\n      }\n      return;\n    }\n    if(!ECRITURE){\n      if(statut){\n        statut.textContent = \"L\\u2019écriture est désactivée \" +\n          \"dans les réglages du plugin. Active « Activer \" +\n          \"l\\u2019écriture » pour changer la couverture.\";\n        statut.className = \"pont-statut erreur\";\n      }\n      return;\n    }\n    ajout.idRequete++;\n    demarrerProgresTelechargement(ajout.idRequete,\n      \"ajout-statut-candidats\", \"Couverture\");\n    envoyer({type: \"explorateur:changer-couverture\",\n             id: ajout.idRequete,\n             fichier: ajout.livreCible.fichier,\n             couvertureUrl: url, isbn13: null, manuelle: true});\n  }\n\n  function choisirCouverture(c){\n    var statut = document.getElementById(\"ajout-statut-candidats\");\n    var refuser = function(message){\n      if(statut){\n        statut.textContent = message;\n        statut.className = \"pont-statut erreur\";\n      }\n    };\n    if(!ECRITURE){\n      refuser(\"L\\u2019écriture est désactivée dans les réglages \" +\n        \"du plugin. Active « Activer l\\u2019écriture » pour \" +\n        \"changer la couverture.\");\n      return;\n    }\n    if(!c.couverture_url){\n      refuser(\"Ce candidat n\\u2019a pas de couverture \" +\n        \"téléchargeable, rien n\\u2019a été changé.\");\n      return;\n    }\n    ajout.idRequete++;\n    demarrerProgresTelechargement(ajout.idRequete,\n      \"ajout-statut-candidats\", \"Couverture\");\n    envoyer({type: \"explorateur:changer-couverture\",\n             id: ajout.idRequete,\n             fichier: ajout.livreCible.fichier,\n             couvertureUrl: c.couverture_url,\n             isbn13: c.isbn13 || null});\n  }\n\n  function appliquerNouvelleCouverture(b64){\n    var livre = ajout.livreCible;\n    if(!livre || !b64) return;\n    livre.couverture = b64;\n    var src = \"data:image/jpeg;base64,\" + b64;\n    var zone = document.querySelector(\n      \"#feuille .detail-couverture\");\n    if(zone){\n      var img = zone.querySelector(\"img\");\n      if(img){\n        img.src = src;\n      } else {\n        var vide = zone.querySelector(\".couverture-vide\");\n        var nouvelle = document.createElement(\"img\");\n        nouvelle.src = src;\n        nouvelle.alt = \"Couverture de \" + livre.titre;\n        if(vide) zone.replaceChild(nouvelle, vide);\n        else zone.insertBefore(nouvelle, zone.firstChild);\n      }\n    }\n    /* Autres vues deja rendues : memes images, par fichier.\n       LIVRES est deja a jour pour les prochains rendus. */\n    document.querySelectorAll(\"[data-fichier]\").forEach(\n      function(el){\n        if(el.dataset.fichier !== livre.fichier) return;\n        el.querySelectorAll(\"img\").forEach(function(i){\n          i.src = src;\n        });\n      });\n  }\n\n  function fermerAjout(){\n    if(ajout.telechargement){\n      envoyer({type: \"explorateur:annuler-telechargement\",\n               id: ajout.telechargement.id});\n      terminerProgresTelechargement();\n    }\n    var voile = document.getElementById(\"ajout-livre\");\n    if(voile) voile.remove();\n    envoyer({type: \"explorateur:ajout-ferme\",\n             couvertureChangee: Boolean(ajout.couvertureChangee)});\n    ajout.couvertureChangee = false;\n    ajout.mode = \"ajout\";\n    ajout.livreCible = null;\n  }\n\n  function enteteAjout(titre){\n    return '<div class=\"ajout-entete\"><h3>' + echapper(titre) + '</h3>' +\n      '<button type=\"button\" class=\"pont-icone\" id=\"ajout-fermer\" ' +\n      'aria-label=\"Fermer\" title=\"Fermer\">' +\n      IconesPartagees.svg(\"x\", 20) + \"</button></div>\";\n  }\n\n  function brancherFermeture(){\n    var b = document.getElementById(\"ajout-fermer\");\n    if(b) b.addEventListener(\"click\", fermerAjout);\n  }\n\n  function rendreAjout(){\n    var panneau = document.getElementById(\"ajout-panneau\");\n    if(!panneau) return;\n    if(ajout.etape === \"recherche\") rendreRecherche(panneau);\n    else if(ajout.etape === \"attente\") rendreAttente(panneau);\n    else if(ajout.etape === \"candidats\") rendreCandidats(panneau);\n    else if(ajout.etape === \"formulaire\") rendreFormulaire(panneau);\n    else if(ajout.etape === \"succes\") rendreSucces(panneau);\n    brancherFermeture();\n    panneau.scrollTop = 0;\n  }\n\n  function rendreRecherche(panneau){\n    var couverture = ajout.mode === \"couverture\";\n    panneau.innerHTML = enteteAjout(couverture\n        ? \"Changer la couverture\" : \"Ajouter un livre\") +\n      '<p class=\"ajout-aide\">' + (couverture\n        ? \"Choisis une édition : seule la couverture de ce \" +\n          \"livre sera remplacée, la note ne change pas. \" +\n          \"Modifie le titre ou l\\u2019auteur pour élargir.\"\n        : \"Un ISBN, avec ou sans tirets, ou un \" +\n          \"titre. Les éditions françaises viennent du catalogue de la \" +\n          \"BnF, les autres et les couvertures d\\u2019Open Library, plus \" +\n          \"Google Books si ta clé API est dans les réglages.\") +\n      '</p>' +\n      (couverture && !ECRITURE\n        ? '<p class=\"ajout-aide\">L\\u2019écriture est désactivée ' +\n          'dans les réglages du plugin. La recherche et les ' +\n          'candidats restent consultables, mais changer la ' +\n          'couverture demande d\\u2019activer ' +\n          '« Activer l\\u2019écriture ».</p>' : '') +\n      '<form id=\"ajout-form-recherche\" class=\"pont-form ajout-form\">' +\n      '<div class=\"pont-champ\"><label for=\"ajout-saisie\">' +\n      'ISBN ou titre</label>' +\n      '<input type=\"text\" id=\"ajout-saisie\" autocomplete=\"off\" ' +\n      'value=\"' + echapper(ajout.saisie) + '\"></div>' +\n      '<div class=\"pont-champ\"><label for=\"ajout-auteur\">' +\n      'Auteur, optionnel</label>' +\n      '<input type=\"text\" id=\"ajout-auteur\" autocomplete=\"off\" ' +\n      'value=\"' + echapper(ajout.auteur) + '\"></div>' +\n      '<div class=\"pont-champ\"><label for=\"ajout-langue\">' +\n      'Langue cherchée</label>' +\n      '<select id=\"ajout-langue\">' +\n      '<option value=\"français\"' +\n      (ajout.langue === \"français\" ? \" selected\" : \"\") +\n      '>français</option>' +\n      '<option value=\"anglais\"' +\n      (ajout.langue === \"anglais\" ? \" selected\" : \"\") +\n      '>anglais</option>' +\n      '<option value=\"\"' + (ajout.langue === \"\" ? \" selected\" : \"\") +\n      '>peu importe</option></select></div>' +\n      '<p class=\"pont-statut\" id=\"ajout-statut\" aria-live=\"polite\"></p>' +\n      '<div class=\"pont-actions ajout-actions\">' +\n      (couverture ? '' :\n      '<button type=\"button\" class=\"pont-bouton secondaire-bouton\" ' +\n      'id=\"ajout-manuel\">Saisie manuelle</button>') +\n      '<button type=\"submit\" class=\"pont-bouton\">Rechercher</button>' +\n      '</div></form>';\n    var manuel = document.getElementById(\"ajout-manuel\");\n    if(manuel) manuel.addEventListener(\"click\",\n      function(){\n        var saisie = document.getElementById(\"ajout-saisie\").value.trim();\n        ajout.saisie = saisie;\n        ajout.auteur = document.getElementById(\"ajout-auteur\").value.trim();\n        ouvrirFormulaire(null, saisie);\n      });\n    document.getElementById(\"ajout-form-recherche\")\n      .addEventListener(\"submit\", function(e){\n        e.preventDefault();\n        var saisie = document.getElementById(\"ajout-saisie\").value.trim();\n        ajout.saisie = saisie;\n        ajout.auteur = document.getElementById(\"ajout-auteur\").value.trim();\n        ajout.langue = document.getElementById(\"ajout-langue\").value;\n        var statut = document.getElementById(\"ajout-statut\");\n        if(!saisie){\n          statut.textContent = \"Donne un ISBN ou un titre.\";\n          statut.className = \"pont-statut erreur\";\n          return;\n        }\n        if(ressembleIsbn(saisie) && !isbnValideSaisie(saisie)){\n          statut.textContent = \"Cet ISBN semble invalide, clé de \" +\n            \"contrôle incorrecte. Vérifie les chiffres, ou cherche \" +\n            \"par titre.\";\n          statut.className = \"pont-statut erreur\";\n          return;\n        }\n        lancerRecherche(saisie, null);\n      });\n  }\n\n  function lancerRecherche(saisie, titreSecours){\n    ajout.idRequete++;\n    ajout.etape = \"attente\";\n    ajout.etatsSources = {bnf: \"en attente\", openlibrary: \"en attente\"};\n    rendreAjout();\n    var requete = {auteur: ajout.auteur || null,\n                   langue: ajout.langue || null};\n    /* Repli édition sœur : en mode couverture, le titre\n       original de la note permet de retrouver les éditions\n       avec couverture quand l'édition cherchée n'en a pas\n       chez Open Library, cas du 23 décembre 2026. */\n    if(ajout.mode === \"couverture\"){\n      requete.modeCouverture = true;\n    }\n    if(ajout.mode === \"couverture\" && ajout.livreCible &&\n       ajout.livreCible.titreOriginal){\n      requete.titreOriginal = ajout.livreCible.titreOriginal;\n    }\n    if(isbnValideSaisie(saisie)){\n      requete.isbn = saisie;\n      if(titreSecours) requete.titre = titreSecours;\n    } else {\n      requete.titre = saisie;\n    }\n    ajout.requeteEnvoyee = requete;\n    envoyer({type: \"explorateur:rechercher\",\n             id: ajout.idRequete, requete: requete});\n  }\n\n  function rendreAttente(panneau){\n    var etat = function(nom){\n      var v = (ajout.etatsSources || {})[nom] || \"en attente\";\n      return v === \"ok\" ? \"répondu\" :\n        v === \"echec\" ? \"sans réponse\" :\n        v === \"en_cours\" ? \"en cours…\" : \"en attente\";\n    };\n    panneau.innerHTML = enteteAjout(\"Recherche en cours\") +\n      '<div class=\"ajout-sources\">' +\n      '<p>Catalogue BnF : <span>' + etat(\"bnf\") + '</span></p>' +\n      '<p>Open Library : <span>' + etat(\"openlibrary\") + '</span></p>' +\n      ((ajout.etatsSources || {}).google\n        ? '<p>Google Books : <span>' + etat(\"google\") + '</span></p>'\n        : '') +\n      '</div><p class=\"ajout-aide\">Une source lente ou muette ' +\n      'n\\u2019empêche jamais l\\u2019autre de répondre.</p>';\n  }\n\n  function badgeCandidat(c){\n    var badges = \"\";\n    if(ajout.requete && ajout.requete.isbn13 &&\n       c.isbn13 === ajout.requete.isbn13){\n      badges += '<span class=\"ajout-badge exact\">ISBN exact</span>';\n    } else if(ajout.requete && ajout.requete.isbn13 && c.isbn13){\n      badges += '<span class=\"ajout-badge autre\">Autre édition</span>';\n    }\n    if(ajout.requete && ajout.requete.secours_titre){\n      badges += '<span class=\"ajout-badge autre\">Secours par titre</span>';\n    }\n    if(ajout.mode === \"couverture\" && ajout.livreCible){\n      var isbnLivre = String(ajout.livreCible.isbn || \"\")\n        .replace(/[^0-9Xx]/g, \" \").split(/\\s+/);\n      if(c.isbn13 && isbnLivre.indexOf(c.isbn13) >= 0){\n        badges += '<span class=\"ajout-badge exact\">' +\n          'Édition de ta note</span>';\n      }\n      if(!c.couverture_url){\n        badges += '<span class=\"ajout-badge autre\">' +\n          'Sans couverture</span>';\n      }\n    }\n    if(c.format === \"audio\"){\n      badges += '<span class=\"ajout-badge audio\">Audio</span>';\n    } else if(c.format){\n      badges += '<span class=\"ajout-badge\">' + echapper(c.format) +\n        '</span>';\n    }\n    return badges;\n  }\n\n  function rendreCandidats(panneau){\n    var couverture = ajout.mode === \"couverture\";\n    var html = enteteAjout(couverture\n      ? \"Choisir la couverture\" : \"Choisir l\\u2019édition\");\n    if(couverture){\n      html += '<p class=\"ajout-aide\">Toucher une édition ' +\n        'remplace seulement la couverture de ce livre.</p>' +\n        (ECRITURE ? '' :\n        '<p class=\"ajout-aide\">L\\u2019écriture est désactivée ' +\n        'dans les réglages du plugin, aucun changement ' +\n        'possible pour le moment.</p>');\n    }\n    var erreurs = Object.keys(ajout.erreurs || {});\n    if(erreurs.length){\n      html += '<p class=\"ajout-aide\">Source sans réponse : ' +\n        erreurs.map(function(s){\n          return (s === \"bnf\" ? \"BnF\" : s === \"google\" ? \"Google Books\" :\n            \"Open Library\") + \" (\" +\n            echapper(ajout.erreurs[s]) + \")\";\n        }).join(\", \") + '.</p>';\n    }\n    if(ajout.requete && ajout.requete.isbn13 && !ajout.isbnExact){\n      html += '<div class=\"ajout-secours\">' +\n        '<p>Aucun candidat à cet ISBN exact. C\\u2019est fréquent ' +\n        'pour les livres numériques français et québécois. Les ' +\n        'candidats ci-dessous, s\\u2019il y en a, sont d\\u2019autres ' +\n        'éditions, jamais présentées comme celle demandée.</p>' +\n        '<div class=\"pont-champ\"><label for=\"ajout-titre-secours\">' +\n        'Titre du livre, pour chercher autrement</label>' +\n        '<input type=\"text\" id=\"ajout-titre-secours\" autocomplete=\"off\" ' +\n        'value=\"' + echapper(couverture && ajout.livreCible\n          ? ajout.livreCible.titre : \"\") + '\">' +\n        '</div><div class=\"pont-actions ajout-actions\">' +\n        '<button type=\"button\" class=\"pont-bouton\" ' +\n        'id=\"ajout-lancer-secours\">Chercher par titre</button>' +\n        '</div></div>';\n    }\n    if(!ajout.candidats.length){\n      html += '<p class=\"ajout-aide\">Aucun candidat trouvé. ' +\n        (couverture\n          ? \"Essaie un titre plus court ou sans l\\u2019auteur.\"\n          : \"La saisie manuelle crée la même note, sans recommencer.\") +\n        '</p>';\n    }\n    if(couverture){\n      html += '<div class=\"ajout-secours\">' +\n        '<div class=\"pont-champ\"><label for=\"ajout-url-manuelle\">' +\n        'Ou colle l\\u2019adresse d\\u2019une image</label>' +\n        '<input type=\"url\" id=\"ajout-url-manuelle\" ' +\n        'autocomplete=\"off\" autocapitalize=\"none\" ' +\n        'placeholder=\"https://…\">' +\n        '<span class=\"ajout-provenance\">Dans Safari, appui ' +\n        'long sur une couverture, Copier l\\u2019adresse de ' +\n        'l\\u2019image, puis colle-la ici.</span></div>' +\n        '<div class=\"pont-actions ajout-actions\">' +\n        '<button type=\"button\" class=\"pont-bouton\" ' +\n        'id=\"ajout-url-utiliser\">Utiliser cette image</button>' +\n        '</div></div>';\n    }\n    html += '<p class=\"pont-statut\" id=\"ajout-statut-candidats\" ' +\n      'aria-live=\"polite\"></p>';\n    html += '<div class=\"ajout-candidats\">';\n    ajout.candidats.forEach(function(c, i){\n      var meta = [c.editeur, c.date_parution,\n        c.pages ? c.pages + \" p.\" : null, c.langue,\n        c.isbn13].filter(Boolean).join(\" · \");\n      html += '<button type=\"button\" class=\"ajout-candidat\" ' +\n        'data-candidat=\"' + i + '\">' +\n        (c.couverture_url\n          ? '<img class=\"ajout-couverture\" alt=\"\" loading=\"lazy\" src=\"' +\n            echapper(c.couverture_url) + '\" ' +\n            'onerror=\"this.classList.add(\\'absente\\');' +\n            'this.removeAttribute(\\'src\\');' +\n            'var b=this.closest(\\'[data-candidat]\\');' +\n            'if(b&&!b.dataset.sansCouverture){' +\n            'b.dataset.sansCouverture=\\'1\\';' +\n            'var z=b.querySelector(\\'.ajout-badges\\');' +\n            'if(z)z.innerHTML+=\\'<span class=&quot;ajout-badge autre&quot;>' +\n            'Sans couverture</span>\\';}\">'\n          : '<span class=\"ajout-couverture absente\"></span>') +\n        '<span class=\"ajout-candidat-texte\">' +\n        '<span class=\"ajout-candidat-titre\">' + echapper(c.titre) +\n        (c.sous_titre ? ' <span class=\"ajout-sous\">' +\n          echapper(c.sous_titre) + '</span>' : '') + '</span>' +\n        '<span class=\"ajout-candidat-auteurs\">' +\n        echapper((c.auteurs || []).join(\", \")) + '</span>' +\n        '<span class=\"ajout-candidat-meta\">' + echapper(meta) + '</span>' +\n        '<span class=\"ajout-badges\">' + badgeCandidat(c) + '</span>' +\n        '</span></button>';\n    });\n    html += '</div><div class=\"pont-actions ajout-actions\">' +\n      '<button type=\"button\" class=\"pont-bouton secondaire-bouton\" ' +\n      'id=\"ajout-retour\">Nouvelle recherche</button>' +\n      (couverture ? '' :\n      '<button type=\"button\" class=\"pont-bouton secondaire-bouton\" ' +\n      'id=\"ajout-manuel-2\">Saisie manuelle</button>') + '</div>';\n    panneau.innerHTML = html;\n    var urlBouton = document.getElementById(\"ajout-url-utiliser\");\n    if(urlBouton){\n      urlBouton.addEventListener(\"click\", function(){\n        choisirCouvertureUrl(\n          document.getElementById(\"ajout-url-manuelle\").value);\n      });\n    }\n    var secours = document.getElementById(\"ajout-lancer-secours\");\n    if(secours){\n      secours.addEventListener(\"click\", function(){\n        var titre = document.getElementById(\"ajout-titre-secours\")\n          .value.trim();\n        if(titre) lancerRecherche(ajout.saisie, titre);\n      });\n    }\n    panneau.querySelectorAll(\"[data-candidat]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        var candidat = ajout.candidats[Number(b.dataset.candidat)];\n        if(ajout.mode === \"couverture\" && b.dataset.sansCouverture){\n          var statut = document.getElementById(\n            \"ajout-statut-candidats\");\n          if(statut){\n            statut.textContent = \"Aucune couverture chez Open \" +\n              \"Library pour cette édition, rien n\\u2019a été \" +\n              \"changé. Choisis une autre édition ci-dessous.\";\n            statut.className = \"pont-statut erreur\";\n          }\n          return;\n        }\n        if(ajout.mode === \"couverture\") choisirCouverture(candidat);\n        else ouvrirFormulaire(candidat, null);\n      });\n    });\n    document.getElementById(\"ajout-retour\").addEventListener(\"click\",\n      function(){ ajout.etape = \"recherche\"; rendreAjout(); });\n    var manuel2 = document.getElementById(\"ajout-manuel-2\");\n    if(manuel2) manuel2.addEventListener(\"click\",\n      function(){ ouvrirFormulaire(null, ajout.saisie); });\n  }\n\n  function ouvrirFormulaire(candidat, saisieManuelle){\n    ajout.candidat = candidat;\n    ajout.doublons = null;\n    ajout.confirmerDoublon = false;\n    var manuel = {};\n    if(!candidat && saisieManuelle){\n      if(isbnValideSaisie(saisieManuelle)) manuel.isbn = saisieManuelle;\n      else manuel.titre = saisieManuelle;\n      if(ajout.auteur) manuel.auteurs = [ajout.auteur];\n    }\n    ajout.manuel = manuel;\n    ajout.etape = \"formulaire\";\n    rendreAjout();\n  }\n\n  function champTexte(id, libelle, valeur, aide){\n    return '<div class=\"pont-champ\"><label for=\"' + id + '\">' +\n      libelle + '</label><input type=\"text\" id=\"' + id +\n      '\" autocomplete=\"off\" value=\"' + echapper(valeur || \"\") + '\">' +\n      (aide ? '<span class=\"ajout-provenance\">' + echapper(aide) +\n        '</span>' : '') + '</div>';\n  }\n\n  function rendreFormulaire(panneau){\n    var c = ajout.candidat;\n    var m = ajout.manuel || {};\n    var prov = function(champ){\n      if(!c || !c.provenance || !c.provenance[champ]) return null;\n      var s = c.provenance[champ];\n      return \"source : \" + (s === \"bnf\" ? \"BnF\" :\n        s === \"google\" ? \"Google Books\" :\n        s.indexOf(\"openlibrary\") === 0 ? \"Open Library\" : s);\n    };\n    var auteurs = c ? (c.auteurs || []) : (m.auteurs || []);\n    var collection = collectionProposee(auteurs);\n    var categories = categoriesExistantes();\n    var html = enteteAjout(c ? \"Confirmer l\\u2019édition\"\n                             : \"Saisie manuelle\");\n    if(c){\n      html += '<div class=\"ajout-choisi\">' +\n        (c.couverture_url\n          ? '<img class=\"ajout-couverture grande\" alt=\"\" src=\"' +\n            echapper(c.couverture_url) + '\" ' +\n            'onerror=\"this.classList.add(\\'absente\\');this.removeAttribute(\\'src\\')\">'\n          : '<span class=\"ajout-couverture grande absente\"></span>') +\n        '<span class=\"ajout-badges\">' + badgeCandidat(c) + '</span>' +\n        '</div>';\n      if(c.format === \"audio\"){\n        html += '<p class=\"ajout-aide\">Édition audio détectée. ' +\n          'Si tu lis une autre édition, choisis la bonne source ' +\n          'ci-dessous et vérifie les pages.</p>';\n      }\n    }\n    html += '<form id=\"ajout-form-creation\" class=\"pont-form ajout-form\">';\n    html += champTexte(\"ajout-f-titre\", \"Titre\",\n      c ? c.titre : m.titre, prov(\"titre\"));\n    html += champTexte(\"ajout-f-sous-titre\", \"Sous-titre\",\n      c ? c.sous_titre : null, prov(\"sous_titre\"));\n    html += champTexte(\"ajout-f-original\", \"Titre original\",\n      null, \"à remplir si l\\u2019édition est traduite\");\n    html += champTexte(\"ajout-f-auteurs\", \"Auteur ou auteurs, séparés par des virgules\",\n      auteurs.join(\", \"), prov(\"auteurs\"));\n    html += '<div class=\"pont-grille\">';\n    html += champTexte(\"ajout-f-editeur\", \"Éditeur\",\n      c ? c.editeur : null, prov(\"editeur\"));\n    html += champTexte(\"ajout-f-date\", \"Date de cette édition\",\n      c ? c.date_parution : null, prov(\"date_parution\"));\n    html += champTexte(\"ajout-f-pages\", \"Pages\",\n      c && c.pages ? String(c.pages) : null, prov(\"pages\"));\n    html += champTexte(\"ajout-f-isbn\", \"ISBN\",\n      c ? [c.isbn10, c.isbn13].filter(Boolean).join(\" \")\n        : (m.isbn || null), prov(\"isbn13\"));\n    html += '</div>';\n    html += '<div class=\"pont-grille\">';\n    html += '<div class=\"pont-champ\"><label for=\"ajout-f-categorie\">' +\n      'Catégorie</label><select id=\"ajout-f-categorie\">' +\n      '<option value=\"\">à choisir</option>' +\n      categories.map(function(cat){\n        return '<option value=\"' + echapper(cat) + '\">' +\n          echapper(cat) + '</option>';\n      }).join(\"\") + '</select></div>';\n    var sourceProposee = c && c.format === \"audio\" ? \"audio\" : \"\";\n    html += '<div class=\"pont-champ\"><label for=\"ajout-f-source\">' +\n      'Source</label><select id=\"ajout-f-source\">' +\n      '<option value=\"\">à choisir</option>' +\n      [\"numérique\", \"papier\", \"audio\"].map(function(s){\n        return '<option value=\"' + s + '\"' +\n          (s === sourceProposee ? \" selected\" : \"\") + '>' + s +\n          '</option>';\n      }).join(\"\") + '</select></div>';\n    var langueProposee = (c && c.langue) || ajout.langue || \"\";\n    html += '<div class=\"pont-champ\"><label for=\"ajout-f-langue\">' +\n      'Langue</label><select id=\"ajout-f-langue\">' +\n      '<option value=\"\">à choisir</option>' +\n      [\"français\", \"anglais\"].map(function(s){\n        return '<option value=\"' + s + '\"' +\n          (s === langueProposee ? \" selected\" : \"\") + '>' + s +\n          '</option>';\n      }).join(\"\") + '</select>' +\n      (prov(\"langue\") ? '<span class=\"ajout-provenance\">' +\n        echapper(prov(\"langue\")) + ', à confirmer</span>' : '') +\n      '</div>';\n    html += champTexte(\"ajout-f-premiere\",\n      \"Première première parution\", null,\n      \"jamais devinée, à vérifier ou laisser vide\");\n    html += champTexte(\"ajout-f-collection\", \"Collection\",\n      collection ? collection.nom : null,\n      collection ? \"proposée, même auteur déjà dans cette collection\"\n                 : null);\n    html += champTexte(\"ajout-f-tome\", \"Tome\",\n      collection ? String(collection.tome) : null, null);\n    html += '</div>';\n    html += champTexte(\"ajout-f-couverture-url\",\n      \"Adresse d\\u2019une image de couverture, optionnel\",\n      c ? c.couverture_url : null,\n      \"colle l\\u2019adresse directe d\\u2019une image pour \" +\n      \"remplacer celle du candidat\");\n    html += '<div id=\"ajout-doublons\"></div>';\n    html += '<p class=\"pont-statut\" id=\"ajout-statut-creation\" ' +\n      'aria-live=\"polite\"></p>';\n    if(!ECRITURE){\n      html += '<p class=\"ajout-aide\">L\\u2019écriture est désactivée ' +\n        'dans les réglages du plugin. La recherche et les candidats ' +\n        'restent consultables, mais la création de la note demande ' +\n        'd\\u2019activer « Activer l\\u2019écriture ».</p>';\n    }\n    html += '<div class=\"pont-actions ajout-actions\">' +\n      '<button type=\"button\" class=\"pont-bouton secondaire-bouton\" ' +\n      'id=\"ajout-retour-candidats\">Retour</button>' +\n      '<button type=\"submit\" class=\"pont-bouton\" id=\"ajout-creer\"' +\n      (ECRITURE ? \"\" : \" disabled\") + '>Créer la note</button>' +\n      '</div></form>';\n    panneau.innerHTML = html;\n    document.getElementById(\"ajout-retour-candidats\")\n      .addEventListener(\"click\", function(){\n        ajout.etape = ajout.candidats.length ? \"candidats\" : \"recherche\";\n        rendreAjout();\n      });\n    document.getElementById(\"ajout-form-creation\")\n      .addEventListener(\"submit\", function(e){\n        e.preventDefault();\n        soumettreCreation();\n      });\n    if(ajout.doublons) rendreDoublons();\n  }\n\n  function valeurChamp(id){\n    var el = document.getElementById(id);\n    return el ? el.value.trim() : \"\";\n  }\n\n  function soumettreCreation(){\n    var statut = document.getElementById(\"ajout-statut-creation\");\n    var titre = valeurChamp(\"ajout-f-titre\");\n    var auteurs = valeurChamp(\"ajout-f-auteurs\").split(\",\")\n      .map(function(a){ return a.trim(); }).filter(Boolean);\n    if(!titre || !auteurs.length){\n      statut.textContent = \"Titre et auteur sont requis.\";\n      statut.className = \"pont-statut erreur\";\n      return;\n    }\n    var isbnBrut = valeurChamp(\"ajout-f-isbn\");\n    var jetons = isbnBrut.split(/[\\s,;]+/).filter(Boolean);\n    var isbn10 = null, isbn13 = null;\n    for(var i = 0; i < jetons.length; i++){\n      if(isbnValideSaisie(jetons[i])){\n        var brut = jetons[i].replace(/[^0-9Xx]/g, \"\").toUpperCase();\n        if(brut.length === 10) isbn10 = brut; else isbn13 = brut;\n      }\n    }\n    if(isbnBrut && !isbn10 && !isbn13){\n      statut.textContent = \"ISBN invalide, corrige-le ou vide le champ.\";\n      statut.className = \"pont-statut erreur\";\n      return;\n    }\n    var pages = valeurChamp(\"ajout-f-pages\");\n    var tome = valeurChamp(\"ajout-f-tome\");\n    var champs = {\n      titre: titre,\n      sous_titre: valeurChamp(\"ajout-f-sous-titre\") || null,\n      titre_original: valeurChamp(\"ajout-f-original\") || null,\n      auteurs: auteurs,\n      editeur: valeurChamp(\"ajout-f-editeur\") || null,\n      date_parution: valeurChamp(\"ajout-f-date\") || null,\n      premiere_parution: valeurChamp(\"ajout-f-premiere\") || null,\n      pages: pages ? Number(pages) : null,\n      isbn10: isbn10, isbn13: isbn13,\n      categorie: valeurChamp(\"ajout-f-categorie\") || null,\n      source: valeurChamp(\"ajout-f-source\") || null,\n      langue: valeurChamp(\"ajout-f-langue\") || null,\n      collection: valeurChamp(\"ajout-f-collection\") || null,\n      tome: tome ? Number(tome) : null,\n    };\n    var urlManuelleBrute = valeurChamp(\"ajout-f-couverture-url\");\n    var urlCandidat = ajout.candidat\n      ? ajout.candidat.couverture_url : null;\n    var manuelle = Boolean(urlManuelleBrute) &&\n      urlManuelleBrute !== urlCandidat;\n    var couvertureUrl = manuelle\n      ? validerUrlManuellePont(urlManuelleBrute) : urlCandidat;\n    if(manuelle && !couvertureUrl){\n      statut.textContent = \"Colle l\\u2019adresse directe de \" +\n        \"l\\u2019image, http ou https, pas celle de la page \" +\n        \"du livre, ou vide le champ.\";\n      statut.className = \"pont-statut erreur\";\n      return;\n    }\n    ajout.idRequete++;\n    if(couvertureUrl){\n      demarrerProgresTelechargement(ajout.idRequete,\n        \"ajout-statut-creation\", \"Couverture\");\n    } else {\n      statut.textContent = \"Création…\";\n      statut.className = \"pont-statut\";\n    }\n    envoyer({\n      type: \"explorateur:creer-note\",\n      id: ajout.idRequete,\n      champs: champs,\n      couvertureUrl: couvertureUrl,\n      manuelle: manuelle,\n      confirmerDoublon: ajout.confirmerDoublon,\n    });\n  }\n\n  function rendreDoublons(){\n    var zone = document.getElementById(\"ajout-doublons\");\n    if(!zone || !ajout.doublons) return;\n    var html = '<div class=\"ajout-secours\"><p>Doublon probable ' +\n      'dans tes notes :</p>';\n    ajout.doublons.forEach(function(d){\n      html += '<p class=\"ajout-doublon\">' + echapper(d.titre) +\n        ' <span>' + echapper((d.auteurs || []).join(\", \")) +\n        (d.raison === \"isbn\" ? \" · même ISBN\" : \" · même titre\") +\n        '</span> <button type=\"button\" class=\"ajout-lien\" ' +\n        'data-ouvrir-doublon=\"' + echapper(d.fichier) + '\">' +\n        'Ouvrir la note</button></p>';\n    });\n    html += '<div class=\"pont-actions ajout-actions\">' +\n      '<button type=\"button\" class=\"pont-bouton\" ' +\n      'id=\"ajout-creer-quand-meme\">Créer quand même</button>' +\n      '</div></div>';\n    zone.innerHTML = html;\n    zone.querySelectorAll(\"[data-ouvrir-doublon]\").forEach(function(b){\n      b.addEventListener(\"click\", function(){\n        envoyer({type: \"explorateur:ouvrir-note\",\n                 fichier: b.dataset.ouvrirDoublon});\n      });\n    });\n    document.getElementById(\"ajout-creer-quand-meme\")\n      .addEventListener(\"click\", function(){\n        ajout.confirmerDoublon = true;\n        soumettreCreation();\n      });\n  }\n\n  function rendreSucces(panneau){\n    var html = enteteAjout(\"Note créée\") +\n      '<p class=\"ajout-aide\">' + echapper(ajout.messageSucces || \"\") +\n      '</p>';\n    (ajout.avertissements || []).forEach(function(a){\n      html += '<p class=\"ajout-aide\">' + echapper(a) + '</p>';\n    });\n    html += '<div class=\"pont-actions ajout-actions\">' +\n      '<button type=\"button\" class=\"pont-bouton secondaire-bouton\" ' +\n      'id=\"ajout-succes-fermer\">Fermer</button>' +\n      '<button type=\"button\" class=\"pont-bouton\" ' +\n      'id=\"ajout-succes-ouvrir\">Ouvrir la note</button></div>';\n    panneau.innerHTML = html;\n    document.getElementById(\"ajout-succes-fermer\")\n      .addEventListener(\"click\", fermerAjout);\n    document.getElementById(\"ajout-succes-ouvrir\")\n      .addEventListener(\"click\", function(){\n        envoyer({type: \"explorateur:ouvrir-note\",\n                 fichier: ajout.fichierCree});\n      });\n  }\n\n  function surMessageAjout(data){\n    if(!data || data.id !== ajout.idRequete) return;\n    if(data.type === \"explorateur:recherche-etat\"){\n      if(!ajout.etatsSources) ajout.etatsSources = {};\n      ajout.etatsSources[data.source] = data.etat;\n      if(ajout.etape === \"attente\") rendreAjout();\n    } else if(data.type === \"explorateur:recherche-resultat\"){\n      if(!data.ok){\n        ajout.etape = \"recherche\";\n        rendreAjout();\n        var statut = document.getElementById(\"ajout-statut\");\n        if(statut){\n          statut.textContent = data.message || \"Recherche impossible.\";\n          statut.className = \"pont-statut erreur\";\n        }\n        return;\n      }\n      ajout.candidats = data.resultat.candidats || [];\n      ajout.requete = data.resultat.requete || null;\n      ajout.isbnExact = Boolean(data.resultat.isbnExact);\n      ajout.erreurs = data.resultat.erreursSources || {};\n      ajout.etape = \"candidats\";\n      rendreAjout();\n    } else if(data.type ===\n        \"explorateur:telechargement-progres\"){\n      if(ajout.telechargement &&\n         ajout.telechargement.id === data.id){\n        ajout.telechargement.dernier = data;\n        afficherProgresTelechargement();\n      }\n    } else if(data.type === \"explorateur:couverture-resultat\"){\n      terminerProgresTelechargement();\n      var statutCouv = document.getElementById(\n        \"ajout-statut-candidats\");\n      if(data.ok){\n        ajout.couvertureChangee = true;\n        appliquerNouvelleCouverture(data.couvertureB64);\n        fermerAjout();\n      } else if(statutCouv){\n        statutCouv.textContent = data.message ||\n          \"Couverture impossible, rien n\\u2019a été changé.\";\n        statutCouv.className = \"pont-statut erreur\";\n      }\n    } else if(data.type === \"explorateur:creation-resultat\"){\n      terminerProgresTelechargement();\n      if(data.ok){\n        ajout.fichierCree = data.fichier;\n        ajout.messageSucces = data.message;\n        ajout.avertissements = data.avertissements || [];\n        ajout.etape = \"succes\";\n        rendreAjout();\n        return;\n      }\n      var statutC = document.getElementById(\"ajout-statut-creation\");\n      if(data.code === \"doublon\" && data.doublons){\n        ajout.doublons = data.doublons;\n        rendreDoublons();\n        if(statutC){\n          statutC.textContent = data.message || \"\";\n          statutC.className = \"pont-statut erreur\";\n        }\n        return;\n      }\n      if(statutC){\n        statutC.textContent = data.message || \"Création impossible.\";\n        statutC.className = \"pont-statut erreur\";\n      }\n    }\n  }\n\n  /* Bouton d'entrée : carte « Ajouter un livre » rendue par le\n     gabarit en tête de « Ensuite dans tes notes », visible seulement\n     quand le pont est là. Délégation, car la liste est re-rendue. */\n  document.body.classList.add(\"pont-actif\");\n  /* Bande du haut 100 % transparente : aucun element de fond,\n     seuls les boutons en verre flottent sur le contenu. */\n  /* Deux actions visibles, Git et X fusionnes dans le\n     dock pouce, restaures en v0.5.24 comme en v0.5.22.\n     Fiche ouverte, la pilule se retire en CSS pour ne\n     jamais couvrir le chat ni son envoi, clavier ouvert\n     ou non. */\n  var actionsExplorateur = document.createElement(\"div\");\n  actionsExplorateur.className = \"actions-explorateur\";\n  actionsExplorateur.setAttribute(\"role\", \"group\");\n  actionsExplorateur.setAttribute(\"aria-label\", \"Actions de l'explorateur\");\n  actionsExplorateur.innerHTML =\n    '<button type=\"button\" id=\"action-panneau-git\" ' +\n    'aria-label=\"Panneau de droite, onglet Git\" ' +\n    'title=\"Panneau de droite, onglet Git\">' +\n    IconesPartagees.svg(\"git\", 20) + \"</button>\" +\n    '<span class=\"separateur-actions\" aria-hidden=\"true\"></span>' +\n    '<button type=\"button\" id=\"action-fermer-explorateur\" ' +\n    'aria-label=\"Fermer l\\'explorateur\" ' +\n    'title=\"Fermer l\\'explorateur\">' +\n    IconesPartagees.svg(\"x\", 20) + \"</button>\";\n  document.body.appendChild(actionsExplorateur);\n  document.getElementById(\"action-panneau-git\")\n    .addEventListener(\"click\", function(){\n      envoyer({type: \"explorateur:panneau-droit-git\"});\n    });\n  document.getElementById(\"action-fermer-explorateur\")\n    .addEventListener(\"click\", function(){\n      envoyer({type: \"explorateur:fermer\"});\n    });\n\n  /* Chrome UI, dock pouce v0.5.22. Tap dans le vide bascule\n     les boutons, defilement les masque en fondu. Aucun\n     controle essentiel ne vit dans la zone native du haut,\n     donc l'apparition des boutons Obsidian ne peut\n     plus intercepter le tap suivant (video du 26 dec. 2026,\n     boutons du haut pas cliquables malgre la v0.5.20).\n     Cartes, liens, boutons, champs, constellation, fiche,\n     panneaux et clavier ne declenchent jamais le\n     basculement. Le chat de fiche reste toujours visible.\n     Mobile seulement. */\n  var chromeUiVisible = true;\n  function conteneursChromeUi(){\n    return [document.querySelector(\".barre-outils\"),\n      actionsExplorateur,\n      document.querySelector(\".segment-regards\"),\n      document.querySelector(\".navigation\")].filter(Boolean);\n  }\n  function fermerPanneauFiltres(){\n    var panneau = document.getElementById(\"panneau-filtres\");\n    var bascule = document.getElementById(\"bascule-filtres\");\n    if(panneau) panneau.classList.remove(\"ouvert\");\n    if(bascule) bascule.setAttribute(\"aria-expanded\", \"false\");\n  }\n  function definirChromeUi(visible){\n    chromeUiVisible = Boolean(visible);\n    document.body.classList.toggle(\"chrome-ui-visible\", chromeUiVisible);\n    document.body.classList.toggle(\"chrome-ui-cachee\", !chromeUiVisible);\n    conteneursChromeUi().forEach(function(el){\n      el.setAttribute(\"aria-hidden\", chromeUiVisible ? \"false\" : \"true\");\n      if(\"inert\" in el) el.inert = !chromeUiVisible;\n    });\n    if(!chromeUiVisible) fermerPanneauFiltres();\n  }\n  definirChromeUi(true);\n  function chromeUiBloque(){\n    if(window.innerWidth >= 760) return true;\n    if(document.body.classList.contains(\"detail-ouvert\") ||\n       document.body.classList.contains(\"retro-ouverte\")) return true;\n    if(document.querySelector(\".ajout-voile,.edition-voile\")) return true;\n    var actif = document.activeElement;\n    if(actif && actif.closest &&\n       actif.closest(\"input,textarea,select,[contenteditable]\")){\n      return true;\n    }\n    return false;\n  }\n  var selecteurInteractifChrome =\n    \"button,a,input,select,textarea,label,[role='button'],\" +\n    \"[data-fichier],[data-ouvrir],[data-vue],[data-aller],\" +\n    \"[data-regard],[data-action],[data-theme],[data-theme-noeud],\" +\n    \"[data-livre-noeud],[data-constellation-mode],\" +\n    \"[data-veine-auteur],[data-epoques-mode],[data-tier-aller],\" +\n    \"[data-tri-carte],[data-tri-reinit],[data-retirer],\" +\n    \".barre-outils,.actions-explorateur,.segment-regards,\" +\n    \".navigation,.barre-ajout,.autocomplete-liens,#detail,\" +\n    \"#retrospective,.ajout-voile,.edition-voile\";\n  function cibleVideChrome(cible){\n    return Boolean(cible && cible.closest &&\n      !cible.closest(selecteurInteractifChrome));\n  }\n  var gesteChrome = null;\n  var dernierDefilementChrome = 0;\n  var dernierGesteDefilementChrome = 0;\n  document.addEventListener(\"pointerdown\", function(e){\n    if(chromeUiBloque() || e.isPrimary === false){\n      gesteChrome = null;\n      return;\n    }\n    if(gesteChrome && gesteChrome.id !== e.pointerId){\n      gesteChrome.annule = true;\n      return;\n    }\n    gesteChrome = {id: e.pointerId, x: e.clientX, y: e.clientY,\n      debut: performance.now(), cible: e.target, bouge: false,\n      annule: false,\n      momentum: performance.now() - dernierDefilementChrome < 250};\n  }, true);\n  document.addEventListener(\"pointermove\", function(e){\n    if(!gesteChrome || gesteChrome.id !== e.pointerId) return;\n    var dx = e.clientX - gesteChrome.x;\n    var dy = e.clientY - gesteChrome.y;\n    if(Math.hypot(dx, dy) > 10){\n      gesteChrome.bouge = true;\n      dernierGesteDefilementChrome = performance.now();\n      if(!chromeUiBloque() && chromeUiVisible){\n        definirChromeUi(false);\n      }\n    }\n  }, true);\n  document.addEventListener(\"pointerup\", function(e){\n    if(!gesteChrome || gesteChrome.id !== e.pointerId) return;\n    var geste = gesteChrome;\n    gesteChrome = null;\n    if(geste.bouge || geste.annule || geste.momentum ||\n       performance.now() - geste.debut > 500 ||\n       chromeUiBloque()) return;\n    var selection = window.getSelection &&\n      String(window.getSelection() || \"\");\n    if(selection) return;\n    var panneau = document.getElementById(\"panneau-filtres\");\n    if(panneau && panneau.classList.contains(\"ouvert\")){\n      if(cibleVideChrome(geste.cible)) fermerPanneauFiltres();\n      return;\n    }\n    if(cibleVideChrome(geste.cible)){\n      definirChromeUi(!chromeUiVisible);\n    }\n  }, true);\n  document.addEventListener(\"pointercancel\", function(){\n    gesteChrome = null;\n  }, true);\n  document.addEventListener(\"wheel\", function(e){\n    if(chromeUiBloque()) return;\n    if(e.target.closest &&\n       e.target.closest(\".panneau-filtres,.feuille,#detail,\" +\n         \"#retrospective,.ajout-voile,.edition-voile\")) return;\n    if(Math.abs(e.deltaX) + Math.abs(e.deltaY) > 4){\n      dernierGesteDefilementChrome = performance.now();\n      if(chromeUiVisible) definirChromeUi(false);\n    }\n  }, {capture: true, passive: true});\n  document.addEventListener(\"scroll\", function(e){\n    dernierDefilementChrome = performance.now();\n    if(chromeUiBloque() || !chromeUiVisible) return;\n    if(performance.now() - dernierGesteDefilementChrome > 1500) return;\n    var cible = e.target;\n    if(cible && cible.closest &&\n       cible.closest(\".panneau-filtres,.feuille,#detail,\" +\n         \"#retrospective,.ajout-voile,.edition-voile\")) return;\n    definirChromeUi(false);\n  }, true);\n  /* En-tete Epoques : la scene a une perspective, qui piege le\n     positionnement fixe de ses enfants et le decalait d'autant.\n     On le sort vers body, ou fixe veut dire ecran, avec un\n     placeholder de meme hauteur dans la scene pour que le\n     calcul de la roue garde sa reference. Visible seulement\n     dans la vue Epoques, voir bridge.css. */\n  var chronoEntete = document.querySelector(\".chrono-entete\");\n  if(chronoEntete && chronoEntete.parentNode){\n    var chronoPlace = document.createElement(\"div\");\n    chronoPlace.className = \"chrono-entete chrono-entete-place\";\n    chronoPlace.setAttribute(\"aria-hidden\", \"true\");\n    chronoEntete.parentNode.insertBefore(chronoPlace, chronoEntete);\n    chronoEntete.classList.add(\"chrono-entete-reelle\");\n    document.body.appendChild(chronoEntete);\n  }\n  /* Recap ouvert ou ferme : le plugin etend alors l'iframe en\n     plein ecran pour que le recap remplisse tout l'espace,\n     sans bande grise en haut ni en bas. */\n  var retro = document.getElementById(\"retrospective\");\n  if(retro && window.MutationObserver){\n    new MutationObserver(function(){\n      var ouverte = retro.classList.contains(\"ouvert\");\n      document.body.classList.toggle(\"retro-ouverte\", ouverte);\n      envoyer({type: \"explorateur:retrospective\", ouverte: ouverte});\n    }).observe(retro, {attributes: true, attributeFilter: [\"class\"]});\n  }\n  document.addEventListener(\"click\", function(e){\n    if(e.target.closest && e.target.closest(\"#ajout-ouvrir\")) ouvrirAjout();\n  });\n\n\n  window.addEventListener(\"message\", function(e){\n    if(e.source !== window.parent || !e.data) return;\n    if(e.data.type === \"explorateur:geometrie\"){\n      var variables = {\n        \"--haut-entete\": [e.data.hautEntete, 240],\n        \"--bas-entete\": [e.data.basEntete, 240],\n        \"--gauche-entete\": [e.data.gaucheEntete, 200],\n        \"--droite-entete\": [e.data.droiteEntete, 1200],\n        \"--zone-sure\": [e.data.zoneSureHaut, 90],\n        \"--zone-sure-bas\": [e.data.zoneSureBas, 90],\n        \"--inset-bas-natif\": [e.data.insetBasNatif, 180]\n      };\n      /* Planchers Dynamic Island cote iframe aussi, defense\n         en profondeur si le parent transmet des zeros : sur\n         telephone, zone sure au moins 59, controles au moins\n         y 62, sliders Regards a y 120, contenu des y 68. */\n      var planchers = window.innerWidth < 760 ? {\n        \"--haut-entete\": 62, \"--bas-entete\": 112,\n        \"--zone-sure\": 59\n      } : {};\n      Object.keys(variables).forEach(function(nom){\n        var valeur = Number(variables[nom][0]);\n        if(isFinite(valeur)){\n          valeur = Math.max(planchers[nom] || 0,\n            Math.min(variables[nom][1], valeur));\n          document.documentElement.style.setProperty(\n            nom, valeur + \"px\");\n        }\n      });\n      if(e.data.variablesTheme){\n        Object.keys(e.data.variablesTheme).forEach(function(nom){\n          var valeur = e.data.variablesTheme[nom];\n          if(typeof valeur === \"string\" && valeur.length <= 80 &&\n             /^[#a-zA-Z0-9(),. %+-]+$/.test(valeur)){\n            document.documentElement.style.setProperty(\n              \"--obsidian-\" + nom, valeur);\n          }\n        });\n      }\n      document.body.classList.toggle(\n        \"chrome-native\", Boolean(e.data.chromeNative));\n      document.body.classList.toggle(\n        \"nav-native-masquee\", Boolean(e.data.navNativeMasquee));\n      document.body.classList.toggle(\n        \"nav-native-bloquante\", Boolean(e.data.navNativeBloquante));\n      return;\n    }\n    if(e.data.type === \"explorateur:recherche-etat\" ||\n       e.data.type === \"explorateur:recherche-resultat\" ||\n       e.data.type === \"explorateur:telechargement-progres\" ||\n       e.data.type === \"explorateur:couverture-resultat\" ||\n       e.data.type === \"explorateur:creation-resultat\"){\n      surMessageAjout(e.data);\n      return;\n    }\n    if(e.data.type === \"explorateur:detail-etat\"){\n      /* Le parent renvoie son etat apres pret : si sa fiche\n         est ouverte mais pas encore le DOM, dock masque\n         d'avance; le DOM reprend la main des qu'il ouvre. */\n      if(e.data.fichier){\n        document.body.classList.add(\"detail-ouvert\");\n      } else {\n        synchroniserDetailOuvert();\n      }\n      return;\n    }\n    if(e.data.type === \"explorateur:theme-resultat\"){\n      surThemeResultat(e.data);\n    }\n    if(e.data.type === \"explorateur:edition-resultat\"){\n      surEditionResultat(e.data);\n    }\n    if(e.data.type === \"explorateur:geometrie-clavier\"){\n      if(edition.surGeometrieClavier){\n        edition.surGeometrieClavier(e.data.geometrie,\n          e.data.raison);\n      } else {\n        edition.geometrieClavier = e.data.geometrie;\n      }\n    }\n  });\n\n\n  /* Arrivee dans une vue en haut de page : le gabarit defile\n     vers la barre de filtres, devenue fixe sous les boutons\n     natifs, ce qui remontait la citation sous les pilules. */\n  if(typeof changerVue === \"function\"){\n    var changerVueOriginal = changerVue;\n    changerVue = function(nom, defiler){\n      changerVueOriginal(nom, false);\n      if(defiler !== false) window.scrollTo({top: 0, behavior: \"auto\"});\n    };\n  }\n  /* Etat fiche synchronise sur le DOM reel, pas seulement\n     sur les wrappers : un rechargement iframe parent fiche\n     ouverte, un appel interne au gabarit ou un message\n     parent desynchronise ne peut plus laisser le dock\n     visible derriere le chat. #detail.ouvert fait foi,\n     body.detail-ouvert suit, retour complet a la fermeture. */\n  function synchroniserDetailOuvert(){\n    var detail = document.getElementById(\"detail\");\n    var ouvert = Boolean(detail &&\n      detail.classList.contains(\"ouvert\"));\n    document.body.classList.toggle(\"detail-ouvert\", ouvert);\n    if(!ouvert) document.body.classList.remove(\"clavier-actif\");\n    return ouvert;\n  }\n  var detailElement = document.getElementById(\"detail\");\n  if(detailElement && window.MutationObserver){\n    new MutationObserver(synchroniserDetailOuvert)\n      .observe(detailElement,\n        {attributes:true, attributeFilter:[\"class\"]});\n  }\n  synchroniserDetailOuvert();\n  var ouvrirOriginal = ouvrirDetail;\n  ouvrirDetail = function(livre, retour){\n    document.body.classList.add(\"detail-ouvert\");\n    ouvrirOriginal(livre, retour);\n    installerPont(livre);\n    envoyer({type: \"explorateur:detail\", fichier: livre.fichier});\n  };\n  var fermerOriginal = fermerDetail;\n  fermerDetail = function(){\n    document.body.classList.remove(\"detail-ouvert\");\n    definirChromeUi(true);\n    retirerBarreAjout();\n    fermerOriginal();\n    envoyer({type: \"explorateur:detail\", fichier: null});\n  };\n\n  envoyer({type: \"explorateur:pret\"});\n\n  if(OUVRIR && PAR_FICHIER.has(OUVRIR)){\n    window.setTimeout(function(){\n      ouvrirDetail(PAR_FICHIER.get(OUVRIR));\n    }, 60);\n  }\n})();\n\n</script>\n</body>\n</html>\n";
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
/*
 * Adoption du commun, 30 déc. 2026 : l'édition ligne par ligne vit
 * dans EcriturePartagee (src/shared/ecriture.js, copie vendorée
 * épinglée). Ici ne reste que la garde métier lectures : les six
 * champs éditables, leur normalisation, envoi partiel seulement.
 * Un champ absent du message n'est jamais touché.
 */
const CHAMPS_EDITABLES = ["rating_num", "tier", "recommandation",
  "relire", "started", "finished"];

function appliquerEditionFrontmatter(contenu, champs) {
  const demandes = {};
  for (const cle of CHAMPS_EDITABLES) {
    if (!Object.prototype.hasOwnProperty.call(champs, cle)) continue;
    const nouvelle = cle === "rating_num"
      ? (champs.rating_num === undefined ? null : champs.rating_num)
      : (champs[cle] || null);
    /* Comparaison aux anciennes règles lectures avant de déléguer :
       rating lu en entier, autres champs lus en chaîne, un tier
       accidentellement en liste [S] vaut S et reste intact si on
       demande S. Sans changement, on ne demande rien au module. */
    if (valeurChamp(contenu, cle) === nouvelle) continue;
    demandes[cle] = nouvelle;
  }
  return EcriturePartagee.appliquerEditionFrontmatter(contenu, demandes);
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
/*
 * Sections du corps : même adoption, EcriturePartagee fait le
 * travail, la liste des sections éditables reste métier lectures.
 * sectionDansContenu garde finTitre, que le module partagé ne rend
 * pas, pour les appelants existants.
 */
function sectionDansContenu(contenu, nom) {
  const section = EcriturePartagee.sectionDansContenu(contenu, nom);
  if (!section) return null;
  return { debutTitre: section.debutTitre,
    finTitre: section.debutContenu,
    debutContenu: section.debutContenu, fin: section.fin,
    contenu: section.contenu };
}

function contenuSection(contenu, nom) {
  return EcriturePartagee.contenuSection(contenu, nom);
}

function ajouterASection(contenu, nom, texte, citation, instantane) {
  if (!SECTIONS_EDITABLES.includes(nom)) {
    throw new Error("section inconnue, rien n'a été ajouté.");
  }
  return EcriturePartagee.ajouterASection(contenu, nom, texte,
    { citation, instantane });
}

function retirerBlocExact(contenu, nom, bloc) {
  return EcriturePartagee.retirerBlocExact(contenu, nom, bloc);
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
  if (contenuSection(contenu, nom) !==
      String(instantane || "").trim()) {
    const erreur = new Error(
      "la section a changé depuis l'ouverture, rien n'a été écrasé. " +
      "Ton brouillon est conservé, recharge la section pour réessayer.");
    erreur.code = "conflit";
    throw erreur;
  }
  /* appliquerEditionCorps reste local : il édite plusieurs sections
     d'un coup et préserve l'espacement exact des sections inchangées
     ou en fin de fichier, ce que le module partagé, une section à
     la fois, ne garantit pas à l'octet. */
  const sections = {};
  sections[nom] = nouveau;
  return appliquerEditionCorps(contenu, sections);
}

function normaliserValeurChamp(cle, valeur) {
  if (cle === "rating_num") return entier(valeur);
  return chaine(valeur);
}

function valeurChamp(contenu, cle) {
  return normaliserValeurChamp(cle,
    EcriturePartagee.valeurChamp(contenu, cle));
}

/*
 * Micro-édition d'un seul champ du frontmatter, même garde : la
 * valeur relue doit être celle vue à l'ouverture, sinon refus.
 * La garde et l'écriture vivent dans EcriturePartagee, la liste des
 * champs et la normalisation restent ici.
 */
function editerChampGarde(contenu, cle, valeur, instantane) {
  if (!CHAMPS_EDITABLES.includes(cle)) {
    throw new Error("champ inconnu, rien n'a été modifié.");
  }
  const actuelle = valeurChamp(contenu, cle);
  const attendue = normaliserValeurChamp(cle, instantane);
  if (actuelle !== attendue) {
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
  /* Planchers Dynamic Island, centre libre entre les boutons
     natifs et bornes : geometrieHaut du module partage
     chrome-natif.js, memes valeurs prouvees ici. Restent locaux
     le decalage de l'iframe, l'inset haut natif et les drapeaux
     d'etat de la navigation native, propres a cette vue. */
  const geo = ChromeNatifPartage.geometrieHaut(mesures || {});
  /* Obsidian 1.16 native interface : les boutons natifs vivent
     hors webview. Nicolas ne veut pas les voir et prefere le
     positionnement v0.5.16, donc aucune reserve native en
     bas : le plugin masque et remasque les boutons, le pont
     garde seulement une marge de coin de 18 px. L'inset haut
     sert encore au contenu sous l'ilot. */
  const insetHautNatif = borner(mesures && mesures.insetHautNatif, 240, 0);
  const basReserve = Math.max(geo.basEntete, insetHautNatif);
  const chromeNative = Boolean(mesures && mesures.chromeNative);
  const navNativeMasquee = Boolean(mesures && mesures.navNativeMasquee);
  const insetBasNatif = 0;
  return { decalage, basEntete: basReserve, hautEntete: geo.hautEntete,
    zoneSure: geo.zoneSure, gaucheEntete: geo.gaucheEntete,
    droiteEntete: geo.droiteEntete, insetHautNatif, insetBasNatif,
    zoneSureBas: geo.zoneSureBas, chromeNative, navNativeMasquee };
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
  /* Meme normalisation que l'autocomplete du pont : module
     partage autocomplete.js, une seule definition. */
  return AutocompletePartage.normaliserRecherche(brut);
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
/* scalaireYaml et lignesChamp restent locaux pour la création de
   note : le module partagé ecriture.js les utilise en interne
   mais ne les exporte pas. Mêmes règles, scalaires protégés,
   listes en items YAML. */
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
    /* Palette partagee lectures, bordeaux et turquoise, memes
       valeurs que le gabarit : classe omc et prereglage de
       commun.css, concatene en tete de styles.css au build. */
    conteneur.addClass("omc");
    conteneur.setAttribute("data-omc-palette", "lectures");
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
  modulesPartages: { ChromeNatifPartage, AutocompletePartage,
    EcriturePartagee },
};
