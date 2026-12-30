"use strict";
/*
 * Module partage obsidian-iphone-utils : moteur de filtres a chips.
 * Multi-choix OU dans une famille, ET entre familles, recherche
 * sans accents ni casse. Le compte affiche sur un chip egale le
 * compte resultant si on bascule ce chip, les autres familles et
 * la recherche gardees : c'est la regle prouvee dans l'explorateur
 * de lectures, testee famille par famille.
 *
 * Une famille : { key, label, values(item) -> [valeurs], options }
 * options est la liste ordonnee des valeurs proposees, ou une
 * fonction (items) -> liste. Les valeurs sont des chaines.
 * Copie vendoree, voir src/shared/VERSION.
 */
const FiltresPartages = (() => {
  function sansAccents(texte) {
    return String(texte == null ? "" : texte)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function createEngine(familles, texteRecherche) {
    const parCle = {};
    for (const famille of familles) parCle[famille.key] = famille;

    function empty(search) {
      const filtres = { search: search || "" };
      for (const famille of familles) filtres[famille.key] = [];
      return filtres;
    }

    function normaliser(filtres) {
      const f = empty(filtres && filtres.search);
      for (const famille of familles) {
        const brut = filtres && filtres[famille.key];
        if (Array.isArray(brut)) f[famille.key] = brut.map(String);
        else if (brut) f[famille.key] = [String(brut)];
      }
      return f;
    }

    function options(items, key) {
      const famille = parCle[key];
      if (!famille) return [];
      if (typeof famille.options === "function") return famille.options(items);
      if (Array.isArray(famille.options)) return famille.options.slice();
      const vues = new Set();
      for (const item of items) {
        for (const valeur of famille.values(item) || []) vues.add(String(valeur));
      }
      return Array.from(vues).sort((a, b) => a.localeCompare(b, "fr"));
    }

    function apply(items, filtres) {
      const f = normaliser(filtres);
      const aiguille = sansAccents(f.search);
      return items.filter((item) => {
        for (const famille of familles) {
          const choisies = f[famille.key];
          if (!choisies.length) continue;
          const valeurs = (famille.values(item) || []).map(String);
          if (!choisies.some((choix) => valeurs.includes(choix))) return false;
        }
        if (aiguille && texteRecherche) {
          const foin = sansAccents(texteRecherche(item));
          const mots = aiguille.split(/\s+/).filter(Boolean);
          if (!mots.every((mot) => foin.includes(mot))) return false;
        }
        return true;
      });
    }

    // Bascule un chip : ajoute la valeur si absente, la retire si
    // presente. Renvoie un nouvel objet filtres, sans muter l'entree.
    function toggle(filtres, key, valeur) {
      const f = normaliser(filtres);
      const v = String(valeur);
      const liste = f[key] || [];
      f[key] = liste.includes(v)
        ? liste.filter((x) => x !== v)
        : liste.concat([v]);
      return f;
    }

    // Pour chaque option d'une famille, le nombre d'items obtenus si
    // on bascule ce chip. Compte affiche egale compte resultant,
    // multi-choix inclus.
    function counts(items, filtres, key) {
      const resultat = {};
      for (const valeur of options(items, key)) {
        resultat[valeur] = apply(items, toggle(filtres, key, valeur)).length;
      }
      return resultat;
    }

    function activeFamilies(filtres) {
      const f = normaliser(filtres);
      return familles.filter((famille) => f[famille.key].length > 0)
        .map((famille) => famille.key);
    }

    function isActive(filtres) {
      const f = normaliser(filtres);
      return Boolean(sansAccents(f.search)) || activeFamilies(f).length > 0;
    }

    return { familles, empty, normaliser, options, apply, toggle, counts,
      activeFamilies, isActive, sansAccents };
  }

  return { createEngine, sansAccents };
})();

/* __EXPORTS_PARTAGES__ */
if (typeof module !== "undefined" && module.exports) {
  module.exports = FiltresPartages;
}
