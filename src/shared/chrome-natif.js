"use strict";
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

/* __EXPORTS_PARTAGES__ */
if (typeof module !== "undefined" && module.exports) {
  module.exports = ChromeNatifPartage;
}
