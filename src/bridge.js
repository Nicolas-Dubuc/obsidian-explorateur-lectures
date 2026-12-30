/* Pont entre l'interface (iframe) et le plugin Obsidian.
   Injecté par build.py à la fin du gabarit. Aucune donnée personnelle ici :
   tout vient de LIVRES, lu dans le vault à l'exécution. */
(function(){
  "use strict";
  var ECRITURE = __PONT_ECRITURE__;
  var OUVRIR = __PONT_OUVRIR__;
  var HAUTEUR_CLAVIER_PERSISTEE = __PONT_HAUTEUR_CLAVIER__;
  var SECTIONS = ["Impressions", "Good quotes", "Final note"];

  function envoyer(message){
    window.parent.postMessage(message, "*");
  }

  function sectionDe(texte, nom){
    var lignes = String(texte || "").split("\n");
    var dans = false, sortie = [];
    for(var i = 0; i < lignes.length; i++){
      var m = lignes[i].match(/^#{1,4}\s+(.*?)\s*$/);
      if(m){
        if(dans) break;
        dans = (m[1] === nom);
        continue;
      }
      if(dans) sortie.push(lignes[i]);
    }
    return sortie.join("\n").trim();
  }

  function questionIntrospection(livre){
    var section = sectionDe(livre && livre.texte,
      "Question d’introspection");
    if(!section) return null;
    var mq = section.match(
      /\*\*Question(?:\s*\([^)]*\))?\s*:\*\*\s*([\s\S]*?)(?=\n\s*\*\*Réponse\s*:\*\*|$)/);
    var mr = section.match(/\*\*Réponse\s*:\*\*\s*([\s\S]*)$/);
    if(!mq || !mq[1].trim()) return null;
    return {question: mq[1].trim(),
      reponse: mr ? mr[1].trim() : "", section: section};
  }

  var THEMES_PONT = __PONT_THEMES__;
  var creationThemeId = 0;
  var creationThemeCallbacks = {};
  function surThemeResultat(data){
    var callback = creationThemeCallbacks[data.id];
    delete creationThemeCallbacks[data.id];
    if(callback) callback(data);
  }

  /* ---------- Autocomplete liens, v0.5.6 ----------
     Declencheurs [[ et @ dans la boite rapide et l'editeur de
     section. Sources lues dans les notes seulement : pages du
     dossier Theories injectees par le plugin, wikiliens de
     themes deja presents, et notes de livres. Aucune liste sur
     le side, aucun theme code en dur. Recherche sans accents,
     insertion du wikilien exact. Le panneau ne vole jamais le
     focus : preventDefault sur pointerdown, comme le toggle
     Impressions et Citations, clavier iOS inchange. */
  function normaliserRecherche(texte){
    return String(texte || "").toLowerCase()
      .replace(/œ/g, "oe").replace(/æ/g, "ae")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[’']/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  }
  var suggestionsLiensCache = null;
  function suggestionsLiens(livreCourant){
    var themes = {};
    (THEMES_PONT || []).forEach(function(t){ themes[t] = true; });
    LIVRES.forEach(function(l){
      (l.themes || []).forEach(function(t){ themes[t] = true; });
      (l.themesProposes || []).forEach(function(t){ themes[t] = true; });
    });
    var sortie = Object.keys(themes).sort().map(function(t){
      return {type: "Thème", cible: t, titre: t, detail: "",
        cle: normaliserRecherche(t)};
    });
    LIVRES.forEach(function(l){
      if(livreCourant && l.fichier === livreCourant.fichier) return;
      var base = l.fichier.replace(/\.md$/, "");
      sortie.push({type: "Livre", cible: base, titre: l.titre,
        detail: (l.auteurs || []).join(", "),
        cle: normaliserRecherche(base + " " + l.titre + " " +
          (l.titreOriginal || "") + " " +
          (l.auteurs || []).join(" ") + " " +
          (l.collection ? l.collection.nom + " " +
            l.collection.numero : ""))});
    });
    return sortie;
  }
  function declencheurLien(champ){
    var curseur = champ.selectionStart;
    if(curseur === null || curseur === undefined) return null;
    var avant = champ.value.slice(0, curseur);
    var iCrochets = avant.lastIndexOf("[[");
    var iArobase = avant.lastIndexOf("@");
    var debut = Math.max(iCrochets, iArobase);
    if(debut < 0) return null;
    var type = debut === iCrochets && iCrochets >= iArobase
      ? "[[" : "@";
    if(type === "@" && debut > 0 &&
       !/[\s(«"“]/.test(avant.charAt(debut - 1))) return null;
    var requete = avant.slice(debut + type.length);
    if(requete.length > 60 || /[\n\]]/.test(requete)) return null;
    if(type === "@" && !/^[\p{L}\p{N} '\-]*$/u.test(requete)) return null;
    return {debut: debut, fin: curseur, type: type,
      requete: requete};
  }
  function classerSuggestions(liste, requete){
    var q = normaliserRecherche(requete);
    var mots = q ? q.split(" ") : [];
    return liste.map(function(s){
      var score = 0;
      if(!q) score = s.type === "Thème" ? 2 : 1;
      else if(s.cle === q) score = 100;
      else if(s.cle.indexOf(q) === 0) score = 80;
      else if((" " + s.cle).indexOf(" " + q) >= 0) score = 60;
      else if(mots.every(function(m){ return s.cle.indexOf(m) >= 0; }))
        score = 40;
      else return null;
      if(s.type === "Thème") score += 3;
      return {s: s, score: score};
    }).filter(Boolean).sort(function(a, b){
      return b.score - a.score ||
        a.s.titre.localeCompare(b.s.titre, "fr");
    }).slice(0, 8).map(function(x){ return x.s; });
  }
  function installerAutocomplete(champ, conteneur, livreCourant){
    if(!champ || champ._autocomplete) return;
    champ._autocomplete = true;
    var panneau = document.createElement("div");
    panneau.className = "autocomplete-liens";
    panneau.setAttribute("role", "listbox");
    panneau.setAttribute("aria-label", "Suggestions de liens");
    panneau.hidden = true;
    conteneur.appendChild(panneau);
    var etat = {declencheur: null, suggestions: [], actif: 0,
      saisieTheme: false, creationEnCours: false, message: ""};
    function fermer(){
      panneau.hidden = true;
      etat.declencheur = null;
      etat.suggestions = [];
      etat.saisieTheme = false;
      etat.message = "";
    }
    function inserer(cible, d){
      var insertion = "[[" + cible + "]]";
      var apres = champ.value.slice(d.fin);
      if(!/^[\s.,;:!?)]/.test(apres)) insertion += " ";
      champ.value = champ.value.slice(0, d.debut) + insertion + apres;
      var curseur = d.debut + insertion.length;
      fermer();
      champ.focus();
      champ.setSelectionRange(curseur, curseur);
      champ.dispatchEvent(new Event("input", {bubbles: true}));
    }
    function themeExact(requete){
      var q = normaliserRecherche(requete);
      if(!q) return null;
      var themes = suggestionsLiens(livreCourant)
        .filter(function(x){ return x.type === "Thème"; });
      for(var i = 0; i < themes.length; i++){
        if(normaliserRecherche(themes[i].cible) === q)
          return themes[i].cible;
      }
      return null;
    }
    function creerTheme(nom, d){
      nom = String(nom || "").replace(/\s+/g, " ").trim();
      if(!nom || etat.creationEnCours) return;
      if(!ECRITURE){
        etat.message = "Écriture désactivée dans les réglages du plugin.";
        rendre();
        return;
      }
      var exact = themeExact(nom);
      if(exact){ inserer(exact, d); return; }
      etat.creationEnCours = true;
      etat.message = "Création du thème…";
      rendre();
      creationThemeId++;
      var id = creationThemeId;
      creationThemeCallbacks[id] = function(data){
        etat.creationEnCours = false;
        if(data.ok && data.theme){
          if(THEMES_PONT.indexOf(data.theme) < 0)
            THEMES_PONT.push(data.theme);
          inserer(data.theme, d);
        } else {
          etat.message = data.message || "Création impossible.";
          rendre();
        }
      };
      envoyer({type: "explorateur:creer-theme", id: id, nom: nom});
    }
    function choisir(index){
      var s = etat.suggestions[index];
      var d = etat.declencheur;
      if(!s || !d || etat.creationEnCours) return;
      if(s.action === "nouveau-theme"){
        if(d.requete.trim()){
          creerTheme(d.requete, d);
        } else {
          etat.saisieTheme = true;
          etat.message = "";
          rendre();
          var saisie = panneau.querySelector(".autocomplete-nouveau-nom");
          if(saisie) saisie.focus();
        }
        return;
      }
      inserer(s.cible, d);
    }
    function rendreSaisieTheme(){
      panneau.innerHTML =
        '<div class="autocomplete-nouveau">' +
        '<label class="autocomplete-nouveau-label" ' +
        'for="autocomplete-nouveau-nom">Nouveau thème</label>' +
        '<div class="autocomplete-nouveau-rangee">' +
        '<input id="autocomplete-nouveau-nom" ' +
        'class="autocomplete-nouveau-nom" type="text" ' +
        'autocomplete="off" placeholder="Nom du thème" ' +
        'aria-label="Nom du nouveau thème">' +
        '<button type="button" class="autocomplete-nouveau-creer">Créer</button>' +
        '<button type="button" class="autocomplete-nouveau-annuler">Annuler</button>' +
        "</div>" +
        (etat.message
          ? '<p class="autocomplete-message" role="status">' +
            echapper(etat.message) + "</p>" : "") +
        "</div>";
      panneau.hidden = false;
      var saisie = panneau.querySelector(".autocomplete-nouveau-nom");
      var creer = panneau.querySelector(".autocomplete-nouveau-creer");
      var annuler = panneau.querySelector(".autocomplete-nouveau-annuler");
      creer.disabled = etat.creationEnCours;
      saisie.disabled = etat.creationEnCours;
      creer.addEventListener("click", function(){
        creerTheme(saisie.value, etat.declencheur);
      });
      annuler.addEventListener("click", function(){
        etat.saisieTheme = false;
        etat.message = "";
        champ.focus();
        maj();
      });
      saisie.addEventListener("keydown", function(e){
        if(e.key === "Enter"){
          e.preventDefault();
          creerTheme(saisie.value, etat.declencheur);
        } else if(e.key === "Escape"){
          e.preventDefault();
          annuler.click();
        }
        e.stopPropagation();
      });
    }
    function rendre(){
      if(etat.saisieTheme){ rendreSaisieTheme(); return; }
      panneau.innerHTML = etat.suggestions.map(function(s, i){
        return '<button type="button" role="option" ' +
          'aria-selected="' + (i === etat.actif) + '" ' +
          'class="autocomplete-choix' +
          (s.action ? " autocomplete-action" : "") +
          (i === etat.actif ? " actif" : "") +
          '" data-index="' + i + '">' +
          '<span class="autocomplete-type">' + s.type + "</span>" +
          '<span class="autocomplete-corps"><strong>' +
          echapper(s.titre) + "</strong>" +
          (s.detail ? "<small>" + echapper(s.detail) + "</small>" : "") +
          "</span></button>";
      }).join("") + (etat.message
        ? '<p class="autocomplete-message" role="status">' +
          echapper(etat.message) + "</p>" : "");
      panneau.hidden = !etat.suggestions.length && !etat.message;
      panneau.querySelectorAll(".autocomplete-choix")
        .forEach(function(bouton){
          /* Ne jamais voler le focus : le clavier reste ouvert,
             le toucher choisit sans fermer ni rouvrir. */
          ["pointerdown", "mousedown"].forEach(function(type){
            bouton.addEventListener(type, function(e){
              e.preventDefault();
            });
          });
          bouton.addEventListener("click", function(){
            choisir(Number(bouton.dataset.index));
          });
        });
    }
    function maj(){
      if(etat.saisieTheme || etat.creationEnCours) return;
      etat.declencheur = declencheurLien(champ);
      if(!etat.declencheur){ fermer(); return; }
      var requete = etat.declencheur.requete;
      etat.suggestions = classerSuggestions(
        suggestionsLiens(livreCourant), requete);
      /* Nouveau theme des le declencheur, avant tout caractere,
         et avec le texte tape quand aucun theme exact n'existe.
         Doublons accents et casse resolus avant creation. */
      if(!themeExact(requete)){
        var actionNouveau = {
          type: "Nouveau",
          action: "nouveau-theme",
          cible: "",
          titre: requete.trim()
            ? "Créer le thème « " + requete.trim() + " »"
            : "Nouveau thème…",
          detail: ECRITURE
            ? "Page vide dans Théories, puis wikilien inséré"
            : "Écriture désactivée dans les réglages",
        };
        /* Des le declencheur vide, Nouveau theme en tete, demande
           de Nicolas. Avec du texte et des correspondances, les
           liens existants passent d'abord : Entree insere le
           meilleur lien au lieu d'ouvrir la creation. */
        if(requete.trim() && etat.suggestions.length)
          etat.suggestions.push(actionNouveau);
        else etat.suggestions.unshift(actionNouveau);
      }
      etat.suggestions = etat.suggestions.slice(0, 9);
      etat.actif = 0;
      rendre();
    }
    champ.addEventListener("input", maj);
    champ.addEventListener("click", maj);
    champ.addEventListener("keyup", function(e){
      if(["ArrowLeft", "ArrowRight", "Home", "End"].indexOf(e.key) >= 0)
        maj();
    });
    champ.addEventListener("keydown", function(e){
      if(panneau.hidden || !etat.suggestions.length ||
         etat.saisieTheme) return;
      if(e.key === "ArrowDown" || e.key === "ArrowUp"){
        e.preventDefault();
        etat.actif = (etat.actif +
          (e.key === "ArrowDown" ? 1 : -1) +
          etat.suggestions.length) % etat.suggestions.length;
        rendre();
      } else if(e.key === "Enter" || e.key === "Tab"){
        e.preventDefault();
        choisir(etat.actif);
      } else if(e.key === "Escape"){
        e.preventDefault();
        fermer();
      }
    });
    champ.addEventListener("blur", function(){
      window.setTimeout(function(){
        if(!etat.saisieTheme && !etat.creationEnCours) fermer();
      }, 150);
    });
  }

  function aujourdhui(){
    var d = new Date();
    var p = function(n){ return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  /* ---------- Édition depuis la fiche, v0.3.2 ----------
     Ajout au pouce, correction gardée, sortie native. Le panneau
     Modifier dense est retiré : le geste fréquent, ajouter une
     impression ou une citation, vit dans une barre fixe en bas de
     fiche, destination visible. Corriger passe par toucher la
     section, un seul champ à la fois, garde anti-écrasement côté
     plugin, brouillon conservé en cas de refus. Note et dates en
     pastilles, micro-édition un champ. La note native en nouvel
     onglet reste la porte de sortie pour les grosses réécritures. */
  var edition = {
    id: 0,
    callbacks: {},
    livre: null,
    destination: "Impressions",
    dernierAjout: null,
    minuteurAnnuler: null,
  };

  function envoyerEdition(type, charge, callback){
    edition.id++;
    var id = edition.id;
    edition.callbacks[id] = callback;
    var message = {type: type, id: id};
    for(var cle in charge) message[cle] = charge[cle];
    envoyer(message);
  }

  function surEditionResultat(data){
    var callback = edition.callbacks[data.id];
    delete edition.callbacks[data.id];
    if(callback) callback(data);
  }

  /* Miroir local de l'ajout, pour mettre la fiche à jour sur place
     sans recharger l'iframe, défilement préservé. */
  function texteApresAjout(texte, nom, bloc){
    var lignes = String(texte || "").split("\n");
    var debut = -1, fin = lignes.length;
    for(var i = 0; i < lignes.length; i++){
      var m = lignes[i].match(/^#{1,4}\s+(.*?)\s*$/);
      if(!m) continue;
      if(debut >= 0){ fin = i; break; }
      if(m[1] === nom) debut = i;
    }
    if(debut < 0){
      return (texte ? texte.replace(/\s+$/, "") + "\n\n" : "") +
        "## " + nom + "\n\n" + bloc;
    }
    var avant = lignes.slice(0, fin).join("\n").replace(/\s+$/, "");
    var apres = lignes.slice(fin).join("\n");
    return avant + "\n\n" + bloc + (apres ? "\n\n" + apres : "");
  }

  function texteApresSection(texte, nom, nouveau){
    var lignes = String(texte || "").split("\n");
    var debut = -1, fin = lignes.length;
    for(var i = 0; i < lignes.length; i++){
      var m = lignes[i].match(/^#{1,4}\s+(.*?)\s*$/);
      if(!m) continue;
      if(debut >= 0){ fin = i; break; }
      if(m[1] === nom) debut = i;
    }
    var propre = String(nouveau || "").trim();
    if(debut < 0){
      return (texte ? texte.replace(/\s+$/, "") + "\n\n" : "") +
        "## " + nom + (propre ? "\n\n" + propre : "");
    }
    var tete = lignes.slice(0, debut + 1).join("\n");
    var apres = lignes.slice(fin).join("\n");
    return tete + (propre ? "\n\n" + propre : "") +
      (apres ? "\n\n" + apres : "");
  }

  function rerendreNoteTexte(livre){
    var feuille = document.getElementById("feuille");
    var zone = feuille && feuille.querySelector(".note-texte");
    if(!zone) return;
    var haut = feuille.scrollTop;
    zone.innerHTML = markdownSimple(livre.texte);
    installerSectionsTouchables(livre);
    feuille.scrollTop = haut;
  }

  function installerSectionsTouchables(livre){
    if(!ECRITURE) return;
    var feuille = document.getElementById("feuille");
    var zone = feuille && feuille.querySelector(".note-texte");
    if(!zone) return;
    var enfants = Array.prototype.slice.call(zone.children);
    var presentes = {};
    var courante = null;
    enfants.forEach(function(enfant){
      var titre = /^H[34]$/.test(enfant.tagName)
        ? enfant.textContent.trim() : null;
      if(titre && SECTIONS.indexOf(titre) >= 0){
        presentes[titre] = true;
        courante = document.createElement("div");
        courante.className = "section-touchable";
        courante.dataset.section = titre;
        zone.insertBefore(courante, enfant);
        courante.appendChild(enfant);
        var crayon = document.createElement("span");
        crayon.className = "section-crayon";
        crayon.setAttribute("aria-hidden", "true");
        crayon.textContent = "✎";
        enfant.appendChild(crayon);
      } else if(titre){
        courante = null;
      } else if(courante){
        courante.appendChild(enfant);
      }
    });
    SECTIONS.forEach(function(nom){
      if(presentes[nom]) return;
      var vide = document.createElement("div");
      vide.className = "section-touchable section-vide";
      vide.dataset.section = nom;
      vide.innerHTML = "<h3>" + nom +
        '<span class="section-crayon" aria-hidden="true">✎</span></h3>' +
        '<p class="section-vide-texte">Rien pour le moment, ' +
        "toucher pour écrire.</p>";
      zone.appendChild(vide);
    });
    zone.querySelectorAll(".section-touchable").forEach(function(bloc){
      bloc.setAttribute("role", "button");
      bloc.setAttribute("tabindex", "0");
      bloc.setAttribute("aria-label",
        "Corriger la section " + bloc.dataset.section);
      var depart = null;
      bloc.addEventListener("pointerdown", function(e){
        depart = {x: e.clientX, y: e.clientY, t: Date.now()};
      });
      bloc.addEventListener("pointerup", function(e){
        if(!depart) return;
        var dx = Math.abs(e.clientX - depart.x);
        var dy = Math.abs(e.clientY - depart.y);
        var duree = Date.now() - depart.t;
        depart = null;
        /* Toucher franc seulement : un défilement ne déclenche
           rien, ni un appui long de sélection. */
        if(dx > 10 || dy > 10 || duree > 600) return;
        if(e.target.closest &&
           e.target.closest("button, a, input, textarea")) return;
        ouvrirEditeurSection(livre, bloc.dataset.section);
      });
      bloc.addEventListener("keydown", function(e){
        if(e.key === "Enter" || e.key === " "){
          e.preventDefault();
          ouvrirEditeurSection(livre, bloc.dataset.section);
        }
      });
    });
  }

  function fermerVoileEdition(){
    var voile = document.getElementById("edition-voile");
    if(voile) voile.remove();
  }

  function ouvrirEditeurSection(livre, nom){
    fermerVoileEdition();
    var instantane = sectionDe(livre.texte, nom);
    var voile = document.createElement("div");
    voile.id = "edition-voile";
    voile.className = "edition-voile";
    voile.setAttribute("role", "dialog");
    voile.setAttribute("aria-modal", "true");
    voile.setAttribute("aria-label", "Corriger " + nom);
    voile.innerHTML =
      '<div class="edition-panneau">' +
      '<div class="edition-entete"><h3>' + nom + "</h3>" +
      '<button type="button" class="ajout-lien" id="edition-natif">' +
      "Ouvrir dans Obsidian</button>" +
      '<button type="button" class="pont-icone" id="edition-fermer" ' +
      'aria-label="Fermer">✕</button></div>' +
      '<textarea id="edition-texte" aria-label="' + nom + '">' +
      echapper(instantane) + "</textarea>" +
      '<p class="pont-statut" id="edition-statut" ' +
      'aria-live="polite"></p>' +
      '<div class="pont-actions ajout-actions">' +
      '<button type="button" class="pont-bouton" ' +
      'id="edition-enregistrer">Enregistrer</button></div></div>';
    document.body.appendChild(voile);
    var zone = document.getElementById("edition-texte");
    installerAutocomplete(zone,
      voile.querySelector(".edition-panneau"), livre);
    zone.focus();
    zone.setSelectionRange(zone.value.length, zone.value.length);
    document.getElementById("edition-fermer")
      .addEventListener("click", fermerVoileEdition);
    document.getElementById("edition-natif")
      .addEventListener("click", function(){
        envoyer({type: "explorateur:ouvrir-note",
          fichier: livre.fichier, section: nom, edition: true});
      });
    var bouton = document.getElementById("edition-enregistrer");
    bouton.addEventListener("click", function(){
      var statut = document.getElementById("edition-statut");
      bouton.disabled = true;
      statut.textContent = "Enregistrement…";
      statut.className = "pont-statut";
      envoyerEdition("explorateur:editer-section", {
        fichier: livre.fichier, section: nom,
        texte: zone.value, instantane: instantane,
      }, function(resultat){
        bouton.disabled = false;
        if(resultat.ok){
          livre.texte = texteApresSection(livre.texte, nom, zone.value);
          fermerVoileEdition();
          rerendreNoteTexte(livre);
        } else {
          /* Brouillon conservé dans la zone, rien n'est perdu. */
          statut.textContent = resultat.message || "Échec.";
          statut.className = "pont-statut erreur";
        }
      });
    });
  }

  function ouvrirMicroChamp(livre, cle, libelle, valeur, type){
    fermerVoileEdition();
    var voile = document.createElement("div");
    voile.id = "edition-voile";
    voile.className = "edition-voile micro";
    voile.setAttribute("role", "dialog");
    voile.setAttribute("aria-modal", "true");
    voile.setAttribute("aria-label", libelle);
    voile.innerHTML =
      '<div class="edition-panneau micro-panneau">' +
      '<div class="edition-entete"><h3>' + libelle + "</h3>" +
      '<button type="button" class="pont-icone" id="edition-fermer" ' +
      'aria-label="Fermer">✕</button></div>' +
      '<div class="pont-champ"><input type="' + type +
      '" id="edition-champ" value="' + echapper(valeur || "") +
      '"></div>' +
      '<p class="pont-statut" id="edition-statut" ' +
      'aria-live="polite"></p>' +
      '<div class="pont-actions ajout-actions">' +
      '<button type="button" class="pont-bouton" ' +
      'id="edition-enregistrer">Enregistrer</button></div></div>';
    document.body.appendChild(voile);
    var champ = document.getElementById("edition-champ");
    champ.focus();
    document.getElementById("edition-fermer")
      .addEventListener("click", fermerVoileEdition);
    var bouton = document.getElementById("edition-enregistrer");
    bouton.addEventListener("click", function(){
      var brut = champ.value.trim();
      var nouvelle = brut || null;
      var instantane = cle === "started" ? livre.debut
        : cle === "finished" ? livre.fin : livre.note;
      bouton.disabled = true;
      envoyerEdition("explorateur:editer-champ", {
        fichier: livre.fichier, cle: cle, valeur: nouvelle,
        instantane: instantane,
      }, function(resultat){
        bouton.disabled = false;
        if(resultat.ok){
          if(cle === "started") livre.debut = nouvelle;
          if(cle === "finished") livre.fin = nouvelle;
          majStatutLivre(livre);
          fermerVoileEdition();
          installerMicro(livre);
          if(typeof rendre === "function") rendre();
        } else {
          var statut = document.getElementById("edition-statut");
          statut.textContent = resultat.message || "Échec.";
          statut.className = "pont-statut erreur";
        }
      });
    });
  }

  function majStatutLivre(livre){
    var avant = livre.statut;
    livre.statut = livre.fin ? "termine"
      : livre.debut ? "en_cours" : "a_venir";
    var libelles = {termine:"Terminé", en_cours:"En cours",
                    a_venir:"À venir"};
    var compte = document.querySelector(".entete-detail .compte");
    if(compte) compte.textContent = libelles[livre.statut] || "";
    document.querySelectorAll("[data-statut]").forEach(function(b){
      var code = b.dataset.statut;
      var n = code === "tous" ? LIVRES.length
        : LIVRES.filter(function(l){ return l.statut === code; }).length;
      var petit = b.querySelector("small");
      if(petit) petit.textContent = n;
    });
    if(avant !== livre.statut && ECRITURE){
      var champ = document.getElementById("barre-ajout-champ");
      var brouillon = champ ? champ.value : "";
      installerBarreAjout(livre);
      var nouveau = document.getElementById("barre-ajout-champ");
      if(nouveau && brouillon) nouveau.value = brouillon;
    }
  }

  function editerChampDirect(livre, cle, valeur, instantane, apres){
    envoyerEdition("explorateur:editer-champ", {
      fichier: livre.fichier, cle: cle, valeur: valeur,
      instantane: instantane,
    }, function(resultat){
      if(resultat.ok){
        if(apres) apres();
        majStatutLivre(livre);
        installerMicro(livre);
        /* Données en mémoire déjà à jour : rerendre les vues
           tout de suite, tier list comprise, livre déplacé de
           strate et label changé sans rechargement. rendre()
           préserve le défilement de la page. */
        if(typeof rendre === "function") rendre();
      } else {
        statutBarre(resultat.message || "Échec.", true);
      }
    });
  }

  function installerMicro(livre){
    var zone = document.getElementById("pont-micro");
    if(!zone) return;
    var pastilles = "";
    for(var n = 1; n <= 10; n++){
      pastilles += '<button type="button" class="pastille-note' +
        (livre.note === n ? " active" : "") + '" data-note="' + n +
        '" aria-label="Note ' + n + ' sur 10">' + n + "</button>";
    }
    function ligneDate(cle, libelle, valeur){
      return '<div class="micro-ligne"><span class="micro-libelle">' +
        libelle + '</span>' +
        '<button type="button" class="micro-valeur" data-date="' +
        cle + '">' + (valeur || "·") + "</button>" +
        '<button type="button" class="micro-aujourdhui" ' +
        'data-aujourdhui="' + cle + '">Aujourd’hui</button></div>';
    }
    function ligneTier(){
      var codes = ["S","A","B","C","D","F"], boutons = "";
      codes.forEach(function(code){
        boutons += '<button type="button" class="pastille-tier' +
          (livre.tier === code ? " active" : "") + '" data-tier="' +
          code + '" aria-pressed="' +
          (livre.tier === code ? "true" : "false") +
          '" aria-label="Tier ' + code + '">' + code + "</button>";
      });
      return '<div class="micro-ligne"><span class="micro-libelle">' +
        'Tier</span><div class="pastilles-tier">' + boutons +
        "</div></div>";
    }
    function ligneReco(){
      /* Deux types, grand-public et fans, retoucher l'actif
         efface. Même famille segmentée que le reste, fini le
         Oui rose plein disproportionné, capture du 23 déc. */
      var valeur = livre.recommandation === "oui"
        ? "grand-public" : livre.recommandation;
      function choix(code, libelle){
        var actif = valeur === code;
        return '<button type="button" class="' +
          (actif ? "active" + (code === "grand-public" ? " bordeaux" : "") : "") +
          '" data-reco="' + code + '" aria-pressed="' +
          (actif ? "true" : "false") + '">' + libelle + "</button>";
      }
      return '<div class="micro-ligne"><span class="micro-libelle">' +
        'Recommander</span><div class="micro-segment" role="group" ' +
        'aria-label="Recommandation">' +
        choix("grand-public", "Grand public") +
        choix("fans", "Fans du genre") + "</div></div>";
    }
    function ligneRelire(){
      var actif = livre.relire === "oui";
      function choix(code, libelle){
        var on = actif === (code === "oui");
        return '<button type="button" class="' + (on ? "active" : "") +
          '" data-relire="' + code + '" aria-pressed="' +
          (on ? "true" : "false") + '">' + libelle + "</button>";
      }
      return '<div class="micro-ligne"><span class="micro-libelle">' +
        'À relire</span><div class="micro-segment" role="group" ' +
        'aria-label="À relire">' + choix("non", "Non") +
        choix("oui", "Oui") + "</div></div>";
    }
    zone.innerHTML =
      '<div class="micro-ligne"><span class="micro-libelle">Note</span>' +
      '<div class="pastilles-note">' + pastilles + "</div></div>" +
      ligneDate("started", "Commencé", livre.debut) +
      ligneDate("finished", "Terminé", livre.fin) +
      ligneTier() +
      ligneReco() + ligneRelire();
    zone.querySelectorAll(".pastille-note").forEach(function(b){
      b.addEventListener("click", function(){
        var valeur = Number(b.dataset.note);
        editerChampDirect(livre, "rating_num", valeur, livre.note,
          function(){ livre.note = valeur; });
      });
    });
    zone.querySelectorAll("[data-aujourdhui]").forEach(function(b){
      b.addEventListener("click", function(){
        var cle = b.dataset.aujourdhui;
        var valeur = aujourdhui();
        var instantane = cle === "started" ? livre.debut : livre.fin;
        editerChampDirect(livre, cle, valeur, instantane, function(){
          if(cle === "started") livre.debut = valeur;
          else livre.fin = valeur;
        });
      });
    });
    zone.querySelectorAll("[data-date]").forEach(function(b){
      b.addEventListener("click", function(){
        var cle = b.dataset.date;
        ouvrirMicroChamp(livre, cle,
          cle === "started" ? "Commencé" : "Terminé",
          cle === "started" ? livre.debut : livre.fin, "date");
      });
    });
    zone.querySelectorAll("[data-tier]").forEach(function(b){
      b.addEventListener("click", function(){
        var code = b.dataset.tier;
        /* Retoucher le tier actif l'efface. */
        var valeur = livre.tier === code ? null : code;
        editerChampDirect(livre, "tier", valeur, livre.tier,
          function(){ livre.tier = valeur; });
      });
    });
    zone.querySelectorAll("[data-reco]").forEach(function(b){
      b.addEventListener("click", function(){
        var actuel = livre.recommandation === "oui"
          ? "grand-public" : livre.recommandation;
        var valeur = actuel === b.dataset.reco ? null : b.dataset.reco;
        editerChampDirect(livre, "recommandation", valeur,
          livre.recommandation,
          function(){ livre.recommandation = valeur; });
      });
    });
    zone.querySelectorAll("[data-relire]").forEach(function(b){
      b.addEventListener("click", function(){
        var valeur = b.dataset.relire === "oui" ? "oui" : null;
        if((livre.relire === "oui") === (valeur === "oui")) return;
        editerChampDirect(livre, "relire", valeur, livre.relire,
          function(){ livre.relire = valeur; });
      });
    });
  }

  function statutBarre(message, erreur, annulable){
    var statut = document.getElementById("barre-ajout-statut");
    if(!statut) return;
    statut.innerHTML = "";
    var texte = document.createElement("span");
    texte.textContent = message;
    statut.appendChild(texte);
    statut.className = "barre-ajout-statut" + (erreur ? " erreur" : "");
    if(annulable && edition.dernierAjout){
      var bouton = document.createElement("button");
      bouton.type = "button";
      bouton.className = "ajout-lien";
      bouton.textContent = "Annuler";
      bouton.addEventListener("click", annulerDernierAjout);
      statut.appendChild(bouton);
    }
  }

  function annulerDernierAjout(){
    var ajout = edition.dernierAjout;
    if(!ajout) return;
    envoyerEdition("explorateur:annuler-ajout", {
      fichier: ajout.livre.fichier, section: ajout.section,
      bloc: ajout.bloc,
    }, function(resultat){
      if(resultat.ok){
        ajout.livre.texte = ajout.livre.texte
          .replace("\n\n" + ajout.bloc, "")
          .replace(ajout.bloc, "");
        edition.dernierAjout = null;
        rerendreNoteTexte(ajout.livre);
        statutBarre("Ajout annulé.", false);
      } else {
        statutBarre(resultat.message || "Annulation impossible.", true);
      }
    });
  }

  function retirerBarreAjout(){
    var barre = document.getElementById("barre-ajout");
    if(barre && barre._nettoyerClavier) barre._nettoyerClavier();
    if(barre) barre.remove();
    fermerVoileEdition();
    if(edition.minuteurAnnuler){
      window.clearTimeout(edition.minuteurAnnuler);
      edition.minuteurAnnuler = null;
    }
    edition.dernierAjout = null;
    edition.livre = null;
  }

  function installerBarreAjout(livre){
    retirerBarreAjout();
    if(!ECRITURE) return;
    edition.livre = livre;
    var termine = livre.statut === "termine";
    var aVenir = livre.statut === "a_venir";
    var intro = termine ? questionIntrospection(livre) : null;
    var barre = document.createElement("div");
    barre.id = "barre-ajout";
    barre.className = "barre-ajout" + (aVenir ? " barre-contexte" : "");
    barre.innerHTML =
      '<p class="barre-ajout-statut" id="barre-ajout-statut" ' +
      'aria-live="polite"></p>' +
      (termine || aVenir
        ? '<p class="barre-question" id="barre-question"></p>'
        : '<div class="barre-segment" role="group" ' +
          'aria-label="Destination de l’ajout">' +
          '<span class="barre-segment-pastille" ' +
          'aria-hidden="true"></span>' +
          '<button type="button" class="barre-segment-choix" ' +
          'data-destination="Impressions" aria-pressed="true">' +
          'Impressions</button>' +
          '<button type="button" class="barre-segment-choix" ' +
          'data-destination="Citations" aria-pressed="false">' +
          'Citations</button></div>') +
      '<div class="barre-ajout-ligne">' +
      '<textarea id="barre-ajout-champ" rows="1" ' +
      'enterkeyhint="send"></textarea>' +
      '<button type="button" class="barre-envoyer" ' +
      'id="barre-envoyer" aria-label="Envoyer" disabled>↑</button>' +
      "</div>";
    document.body.appendChild(barre);
    if(termine || aVenir){
      var zoneQuestion = document.getElementById("barre-question");
      zoneQuestion.textContent = aVenir
        ? "Contexte"
        : intro ? intro.question
        : "Question d’introspection à venir lors de la prochaine revue.";
    }
    var choixDestination =
      barre.querySelectorAll(".barre-segment-choix");
    var champ = document.getElementById("barre-ajout-champ");
    var envoyerBouton = document.getElementById("barre-envoyer");
    var envoiEnCours = false;
    function majDestination(){
      /* Pastille qui glisse et placeholder qui suit la
         destination immediatement au basculement, clarification
         de Nicolas le 23 dec. 2026, sans toucher au focus. */
      choixDestination.forEach(function(b){
        var actif = b.dataset.destination === edition.destination;
        b.classList.toggle("active", actif);
        b.setAttribute("aria-pressed", actif ? "true" : "false");
      });
      var segment = barre.querySelector(".barre-segment");
      if(segment) segment.dataset.destination = edition.destination;
      majPlaceholder();
    }
    function majPlaceholder(){
      champ.placeholder = aVenir
        ? "Que cherches-tu?"
        : termine
        ? (intro ? (intro.reponse
            ? "Ajoute à ta réponse" : "Écris ta réponse")
          : "Réponse quand la question arrivera")
        : edition.destination === "Citations"
          ? "Écris ta citation" : "Écris ton impression";
      champ.setAttribute("enterkeyhint",
        !termine && !aVenir && edition.destination === "Citations"
          ? "enter" : "send");
      champ.disabled = termine && !intro;
      champ.setAttribute("aria-label", champ.placeholder);
    }
    function majChamp(){
      envoyerBouton.disabled = envoiEnCours || !champ.value.trim() ||
        (termine && !intro);
      champ.style.height = "auto";
      champ.style.height = Math.min(champ.scrollHeight, 120) + "px";
    }
    choixDestination.forEach(function(b){
      /* Le basculement ne doit ni ouvrir ni fermer le clavier :
         empêcher le bouton de voler le focus au champ, sans
         jamais appeler focus ni blur ici. preventDefault sur
         pointerdown et mousedown bloque le changement de focus
         tout en laissant le click se produire, demande de
         Nicolas le 22 déc. 2026. */
      ["pointerdown", "mousedown"].forEach(function(type){
        b.addEventListener(type, function(e){ e.preventDefault(); });
      });
      b.addEventListener("click", function(){
        edition.destination = b.dataset.destination;
        majDestination();
      });
    });
    champ.addEventListener("input", majChamp);
    installerAutocomplete(champ, barre, livre);
    /* Entree envoie, sauf en destination Citations ou elle separe
       le commentaire du texte cite : commentaire, Entree, texte
       exact, puis bouton fleche ou double Entree a la fin envoie.
       Une ligne vide entre les deux marche aussi, le double Entree
       n'envoie qu'une fois le commentaire et la citation presents,
       ou apres une ligne vide finale. Maj+Entree garde toujours le
       saut de ligne. Autocomplete ouvert : son handler, installe
       avant celui-ci, choisit la suggestion et preventDefault,
       on ne fait rien. Composition IME : jamais d'envoi. */
    champ.addEventListener("keydown", function(e){
      if(e.key !== "Enter" || e.shiftKey || e.isComposing ||
         e.keyCode === 229 || e.defaultPrevented) return;
      var citation = !termine && !aVenir &&
        edition.destination === "Citations";
      if(citation){
        var aLaFin = champ.selectionStart === champ.value.length &&
          champ.selectionEnd === champ.value.length;
        var lignesPleines = champ.value.split("\n")
          .filter(function(l){ return l.trim(); }).length;
        var doubleEntree = aLaFin && champ.value.endsWith("\n") &&
          (lignesPleines >= 2 || champ.value.endsWith("\n\n"));
        if(!doubleEntree) return;
      }
      e.preventDefault();
      if(!envoyerBouton.disabled) envoyerBouton.click();
    });
    /* Barre au-dessus du clavier, architecture v0.4.8.
       Révision complète après diagnostic réel sur iPhone le
       23 décembre 2026 : dans l'iframe sandboxée, l'écart
       visualViewport reste zéro quand le clavier ouvre,
       aucun événement viewport, mesure null, apprentissage
       jamais fait, amorce devinée de 300 fausse, barre trop
       haut puis saut. Le webview Obsidian rétrécit avec le
       clavier ou déplace son visualViewport, mais seulement
       le document principal le voit. Le plugin mesure donc
       sa géométrie et la transmet ici, valeurs brutes. Le
       pont calcule la levée exacte de sa barre : zéro quand
       le webview rétrécit, la barre ride le bas de l'iframe
       sans transform, hauteur du clavier quand il se
       superpose. Diagnostic du 23 décembre 2026 au soir :
       le webview rétrécit l'iframe de 874 à 546, clavier
       328, mais la géométrie ne le montre qu'à 478 ms,
       basVisible parent faux, barre qui ride le bas puis
       saut tardif. v0.4.9 anticipe : dès le focus, la
       barre monte en transition synchronisée vers la
       hauteur de rétrécissement apprise et persistée,
       328 mesuré sur son iPhone la première fois, puis le
       transform se relâche instantanément, au pixel, à
       mesure que l'iframe rétrécit, aucun double compte,
       aucun saut à 478 ms. Jamais bouger pendant le geste
       tactile, montée au focus seulement, un clic
       préservé. */
    var champActif = false;
    var dernierEcart = -1;
    var debutFocus = 0;
    var hauteurAmorce = 0;
    var hauteurReference = 0;
    var enFermeture = false;
    var minuteurApprentissage = null;
    var diagnosticClavier = [];
    var geometrieParent = edition.geometrieClavier || null;
    var geometrieParentA = 0;
    if(edition.hauteurClavier === undefined ||
       edition.hauteurClavier === null){
      edition.hauteurClavier =
        typeof HAUTEUR_CLAVIER_PERSISTEE !== "undefined" &&
        HAUTEUR_CLAVIER_PERSISTEE >= 0
          ? HAUTEUR_CLAVIER_PERSISTEE : null;
    }
    function diagClavier(quoi){
      diagnosticClavier.push(
        Math.round(performance.now() - debutFocus) + " ms " + quoi);
      if(diagnosticClavier.length > 40) diagnosticClavier.shift();
    }
    function brutIframe(){
      var vv = window.visualViewport;
      return "iframe innerH " + window.innerHeight +
        " vv " + (vv ? Math.round(vv.height) + "/" +
          Math.round(vv.offsetTop) : "absent");
    }
    function brutParent(){
      var g = geometrieParent;
      if(!g) return "parent absent";
      return "parent innerH " + g.innerH + " vv " +
        (g.vvH === null ? "absent"
          : Math.round(g.vvH) + "/" + Math.round(g.vvOffsetTop)) +
        " iframe " + Math.round(g.iframeTop) + ".." +
        Math.round(g.iframeBottom) + " basVisible " +
        Math.round(g.basVisible) + " leveeIframe " + g.leveeIframe;
    }
    function transformActuel(){
      var t = window.getComputedStyle(barre).transform;
      if(!t || t === "none") return 0;
      var m = t.match(/matrix\(([^)]+)\)/);
      if(!m) return 0;
      var parts = m[1].split(",");
      return parseFloat(parts[5]) || 0;
    }
    /* Levée exacte depuis la géométrie du parent : bas de la
       barre sans transform, en coordonnées parent, ramené
       8 px au-dessus du bas visible. Zéro ou négatif borné
       à zéro quand le webview a déjà rétréci. */
    function reserveChat(){
      var basSansTransform =
        barre.getBoundingClientRect().bottom - transformActuel();
      return Math.max(0, Math.round(
        window.innerHeight - basSansTransform - 8));
    }
    function calculerLevee(){
      var g = geometrieParent;
      if(!g || g.iframeTop === null || g.basVisible === null){
        return null;
      }
      var basSansTransform =
        barre.getBoundingClientRect().bottom - transformActuel();
      var levee = basSansTransform + g.iframeTop -
        (g.basVisible - 8);
      return Math.round(Math.max(0, Math.min(430, levee)));
    }
    function placerBarre(hauteur, duree){
      if(Math.abs(hauteur - dernierEcart) <= 1) return;
      dernierEcart = hauteur;
      barre.style.transitionDuration = duree || "";
      barre.style.transform = hauteur !== 0
        ? "translateY(" + (-hauteur) + "px)" : "";
      diagClavier("barre vers " + hauteur);
    }
    function retrecissementActuel(){
      var h = geometrieParent && geometrieParent.iframeH !== null
        ? geometrieParent.iframeH : window.innerHeight;
      if(!hauteurReference || h === null) return 0;
      return Math.round(Math.max(0, Math.min(430,
        hauteurReference - h)));
    }
    function apprendreClavier(){
      minuteurApprentissage = null;
      if(!champActif) return;
      var retreci = retrecissementActuel();
      var levee = calculerLevee();
      diagClavier("mesure retrecissement " + retreci +
        " levee " + levee + ", amorce " +
        hauteurAmorce + ", " + brutIframe() + ", " +
        brutParent());
      /* Hauteur apprise : le rétrécissement réel, 328 sur
         son iPhone, sinon la levée en mode superposé. */
      if(retreci > 50){
        edition.hauteurClavier = retreci;
      } else if(levee !== null && levee > 0){
        /* Levee mesuree depuis le chat bas, marge de coin
           seulement : rajouter cette reserve pour garder la
           hauteur de clavier complete apprise. */
        edition.hauteurClavier = levee + reserveChat();
      }
      envoyer({type: "explorateur:hauteur-clavier",
        appris: edition.hauteurClavier !== null,
        hauteur: edition.hauteurClavier,
        diagnostic: diagnosticClavier.join("\n")});
    }
    /* Géométrie du parent reçue par le gestionnaire de
       messages global, voir plus bas. Pendant le focus, la
       barre suit la levée calculée en transition courte
       reciblée, synchrone avec l'animation du clavier. */
    edition.surGeometrieClavier = function(geometrie, raison){
      geometrieParent = geometrie;
      geometrieParentA = performance.now();
      var retreci = retrecissementActuel();
      if(enFermeture){
        if(retreci <= 8){
          enFermeture = false;
          placerBarre(0, "0s");
          diagClavier("geometrie " + raison +
            " iframe regrossie, transform relache");
        }
        return;
      }
      if(!champActif) return;
      if(retreci > 8){
        /* Iframe rétrécie : relâcher le transform du même
           montant, instantanément, le bas visuel ne bouge
           pas, aucun saut quand la géométrie arrive tard. */
        var cible = hauteurAmorce - reserveChat() - retreci;
        diagClavier("geometrie " + raison +
          " retrecissement " + retreci + " cible " + cible +
          ", " + brutParent());
        placerBarre(cible, "0s");
        return;
      }
      var levee = calculerLevee();
      diagClavier("geometrie " + raison + " levee " + levee +
        ", " + brutParent());
      if(levee !== null && levee > 0) placerBarre(levee, ".18s");
    };
    barre._nettoyerClavier = function(){
      if(minuteurApprentissage){
        window.clearTimeout(minuteurApprentissage);
      }
      if(edition.surGeometrieClavier){
        edition.surGeometrieClavier = null;
      }
    };
    champ.addEventListener("focus", function(){
      champActif = true;
      document.body.classList.add("clavier-actif");
      enFermeture = false;
      debutFocus = performance.now();
      diagnosticClavier = [];
      hauteurReference = Math.max(window.innerHeight,
        geometrieParent && geometrieParent.iframeH
          ? geometrieParent.iframeH : 0);
      /* Amorce : rétrécissement appris, 328 mesuré sur son
         iPhone le 23 décembre 2026 tant que rien n'est
         appris, l'ancien zéro appris est ignoré. */
      hauteurAmorce = edition.hauteurClavier !== null &&
        edition.hauteurClavier > 0
        ? edition.hauteurClavier : 328;
      diagClavier("focus, amorce " + hauteurAmorce +
        (edition.hauteurClavier !== null &&
         edition.hauteurClavier > 0
          ? " apprise" : " 328 mesuree, a apprendre") +
        " reference " + hauteurReference +
        ", " + brutIframe() + ", " + brutParent());
      placerBarre(Math.max(0, hauteurAmorce - reserveChat()), ".25s");
      envoyer({type: "explorateur:clavier-focus"});
      if(minuteurApprentissage){
        window.clearTimeout(minuteurApprentissage);
      }
      minuteurApprentissage =
        window.setTimeout(apprendreClavier, 700);
    });
    champ.addEventListener("blur", function(){
      champActif = false;
      document.body.classList.remove("clavier-actif");
      if(minuteurApprentissage){
        window.clearTimeout(minuteurApprentissage);
        minuteurApprentissage = null;
      }
      diagClavier("blur");
      /* Descente anticipée symétrique : la barre descend
         avec le clavier, transform positif, puis se
         relâche instantanément quand l'iframe regrossit. */
      enFermeture = retrecissementActuel() > 8;
      placerBarre(enFermeture ? -hauteurAmorce : 0, ".25s");
      if(enFermeture){
        window.setTimeout(function(){
          if(enFermeture){
            enFermeture = false;
            placerBarre(0, "0s");
          }
        }, 900);
      }
      envoyer({type: "explorateur:clavier-blur"});
    });
    /* Premier tap sur la fleche, v0.5.30, capture du
       30 dec. 2026 : clavier ouvert, le tap fermait juste
       le clavier sans envoyer. Sequence mesuree en
       simulation 402 par 874 : pointerdown et pointerup
       sur la fleche, puis mousedown qui vole le focus,
       blur du champ, la barre descend de la hauteur du
       clavier pendant le geste, mouseup et click tombent
       sur un ancetre, jamais sur le bouton. Meme remede
       que le toggle Impressions et Citations, prouve au
       doigt : preventDefault sur pointerdown et mousedown
       garde le focus, le clavier et la barre immobiles,
       le click se produit sur la fleche et le premier
       tap envoie, texte preserve si l'envoi echoue. */
    ["pointerdown", "mousedown"].forEach(function(type){
      envoyerBouton.addEventListener(type, function(e){
        e.preventDefault();
      });
    });
    envoyerBouton.addEventListener("click", function(){
      var texte = champ.value.trim();
      if(!texte || envoiEnCours) return;
      envoiEnCours = true;
      majChamp();
      if(termine){
        if(!intro) return;
        envoyerEdition("explorateur:repondre-introspection", {
          fichier: livre.fichier, texte: texte, date: aujourdhui(),
          instantane: sectionDe(livre.texte,
            "Question d’introspection"),
        }, function(resultat){
          envoiEnCours = false;
          if(resultat.ok){
            livre.texte = texteApresAjout(livre.texte,
              "Question d’introspection", resultat.bloc);
            intro = questionIntrospection(livre);
            champ.value = "";
            majChamp();
            majPlaceholder();
            rerendreNoteTexte(livre);
            if(typeof rendre === "function") rendre();
            statutBarre(resultat.message ||
              "Réponse enregistrée.", false);
            champ.focus();
          } else {
            /* Brouillon conserve dans le champ, pret a reessayer. */
            majChamp();
            statutBarre(resultat.message ||
              "Échec de l’enregistrement.", true);
          }
        });
        return;
      }
      var citation = !aVenir && edition.destination === "Citations";
      var section = aVenir ? "Contexte"
        : citation ? "Good quotes" : "Impressions";
      envoyerEdition("explorateur:ajouter-texte", {
        fichier: livre.fichier, section: section, texte: texte,
        citation: citation,
        instantane: aVenir ? sectionDe(livre.texte, "Contexte") : null,
      }, function(resultat){
        envoiEnCours = false;
        if(resultat.ok){
          livre.texte = texteApresAjout(
            livre.texte, section, resultat.bloc);
          edition.dernierAjout = {
            livre: livre, section: section, bloc: resultat.bloc,
          };
          champ.value = "";
          majChamp();
          rerendreNoteTexte(livre);
          statutBarre(resultat.message ||
            (citation ? "Citation ajoutée." : "Impression ajoutée."),
            false, true);
          if(edition.minuteurAnnuler){
            window.clearTimeout(edition.minuteurAnnuler);
          }
          edition.minuteurAnnuler = window.setTimeout(function(){
            edition.dernierAjout = null;
            statutBarre("", false);
          }, 8000);
          champ.focus();
        } else {
          /* Brouillon conservé dans le champ, prêt à réessayer. */
          majChamp();
          statutBarre(resultat.message || "Échec de l’ajout.", true);
        }
      });
    });
    majDestination();
    majPlaceholder();
    majChamp();
    placerBarre(0, "");
  }

  function installerPont(livre){
    var feuille = document.getElementById("feuille");
    if(!feuille || feuille.querySelector(".pont")) return;
    /* Toute la couverture est cliquable, tuile neutre aussi :
       petit crayon sans cercle en indice. Ouvre la recherche
       pré-remplie titre et auteur, choisir un candidat ne swappe
       que la couverture. */
    var zoneCouverture = feuille.querySelector(".detail-couverture");
    if(zoneCouverture &&
       !zoneCouverture.classList.contains("couverture-cliquable")){
      zoneCouverture.classList.add("couverture-cliquable");
      zoneCouverture.setAttribute("role", "button");
      zoneCouverture.setAttribute("tabindex", "0");
      zoneCouverture.setAttribute("aria-label",
        "Changer la couverture");
      zoneCouverture.title = "Changer la couverture";
      var crayon = document.createElement("span");
      crayon.className = "couverture-crayon";
      crayon.setAttribute("aria-hidden", "true");
      crayon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" ' +
        'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
        'stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5z"/>' +
        '<path d="m15 5 4 4"/></svg>';
      zoneCouverture.appendChild(crayon);
      zoneCouverture.addEventListener("click", function(){
        ouvrirCouverture(livre);
      });
      zoneCouverture.addEventListener("keydown", function(e){
        if(e.key === "Enter" || e.key === " "){
          e.preventDefault();
          ouvrirCouverture(livre);
        }
      });
    }
    var bloc = document.createElement("div");
    bloc.className = "pont";
    var iconeNote = '<svg viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>' +
      '<path d="M9 12h6M9 16h6"/></svg>';
    bloc.innerHTML = '<div class="pont-actions">' +
      '<button type="button" class="pont-icone" id="pont-ouvrir-note" ' +
      'aria-label="Ouvrir la note dans Obsidian" ' +
      'title="Ouvrir la note dans Obsidian">' +
      iconeNote + "</button></div>" +
      (ECRITURE ? '<div class="pont-micro" id="pont-micro"></div>' : "");
    var meta = feuille.querySelector(".metadonnees");
    if(meta) feuille.insertBefore(bloc, meta);
    else feuille.appendChild(bloc);
    document.getElementById("pont-ouvrir-note")
      .addEventListener("click", function(){
        envoyer({type: "explorateur:ouvrir-note",
          fichier: livre.fichier, edition: ECRITURE});
      });
    if(ECRITURE){
      installerMicro(livre);
      installerSectionsTouchables(livre);
      installerBarreAjout(livre);
    } else {
      retirerBarreAjout();
    }
  }

  /* ---------- Ajout de livre par ISBN ou titre ---------- */

  var ajout = {
    idRequete: 0,
    etape: "recherche",
    saisie: "",
    auteur: "",
    langue: "français",
    candidats: [],
    requete: null,
    isbnExact: false,
    erreurs: {},
    candidat: null,
    doublons: null,
    confirmerDoublon: false,
    mode: "ajout",
    livreCible: null,
    couvertureChangee: false,
    telechargement: null,
  };

  function categoriesExistantes(){
    var vues = {};
    LIVRES.forEach(function(l){
      (l.categories || []).forEach(function(c){ vues[c] = true; });
    });
    return Object.keys(vues).sort();
  }

  function collectionProposee(auteurs){
    var noms = (auteurs || []).map(function(a){
      return String(a).toLowerCase();
    });
    var parCollection = {};
    LIVRES.forEach(function(l){
      if(!l.collection) return;
      var commun = (l.auteurs || []).some(function(a){
        return noms.indexOf(String(a).toLowerCase()) >= 0;
      });
      if(!commun) return;
      var cle = l.collection.nom;
      if(!parCollection[cle] ||
         l.collection.numero > parCollection[cle]){
        parCollection[cle] = l.collection.numero;
      }
    });
    var cles = Object.keys(parCollection);
    if(cles.length !== 1) return null;
    return {nom: cles[0], tome: parCollection[cles[0]] + 1};
  }

  function isbnValideSaisie(saisie){
    var brut = String(saisie || "").replace(/[^0-9Xx]/g, "").toUpperCase();
    var i, total;
    if(brut.length === 10){
      total = 0;
      for(i = 0; i < 10; i++){
        var v = brut[i] === "X" ? 10 : Number(brut[i]);
        if(isNaN(v)) return false;
        total += (10 - i) * v;
      }
      return total % 11 === 0;
    }
    if(brut.length === 13 && /^\d+$/.test(brut)){
      total = 0;
      for(i = 0; i < 13; i++){
        total += Number(brut[i]) * (i % 2 === 0 ? 1 : 3);
      }
      return total % 10 === 0;
    }
    return false;
  }

  function ressembleIsbn(saisie){
    var brut = String(saisie || "").replace(/[\s-]/g, "");
    return /^[0-9Xx]{10}$/.test(brut) || /^\d{13}$/.test(brut);
  }

  function ouvrirAjout(){
    var ancien = document.getElementById("ajout-livre");
    if(ancien) ancien.remove();
    var voile = document.createElement("div");
    voile.id = "ajout-livre";
    voile.className = "ajout-voile";
    voile.setAttribute("role", "dialog");
    voile.setAttribute("aria-modal", "true");
    voile.setAttribute("aria-label", "Ajouter un livre");
    voile.innerHTML = '<div class="ajout-panneau" id="ajout-panneau"></div>';
    document.body.appendChild(voile);
    voile.addEventListener("click", function(e){
      if(e.target === voile) fermerAjout();
    });
    ajout.mode = "ajout";
    ajout.livreCible = null;
    ajout.couvertureChangee = false;
    ajout.etape = "recherche";
    ajout.candidats = [];
    ajout.doublons = null;
    ajout.confirmerDoublon = false;
    envoyer({type: "explorateur:ajout-ouvert"});
    rendreAjout();
  }

  /* Changer la couverture depuis la fiche : meme panneau,
     meme recherche, pre-rempli titre et auteur seulement,
     ISBN vide et langue libre pour laisser plus de choix,
     recherche lancee tout de suite. Choisir un candidat ne
     touche que le fichier couverture, jamais la note. */
  function ouvrirCouverture(livre){
    ouvrirAjout();
    ajout.mode = "couverture";
    ajout.livreCible = livre;
    ajout.saisie = livre.titre || "";
    ajout.auteur = (livre.auteurs || [])[0] || "";
    ajout.langue = "";
    lancerRecherche(ajout.saisie, null);
  }

  /* Progression d'un telechargement de couverture, v0.3.3 :
     aucun timeout impose, donc etape, transport, octets et
     temps ecoule visibles, bouton Annuler toujours present.
     Le plugin rapporte les etapes, le pont tient l'horloge. */
  function demarrerProgresTelechargement(id, statutId, libelle){
    terminerProgresTelechargement();
    ajout.telechargement = {
      id: id, statutId: statutId, libelle: libelle,
      debut: Date.now(), dernier: null, annulationDemandee: false,
      minuteur: null,
    };
    afficherProgresTelechargement();
    ajout.telechargement.minuteur = window.setInterval(
      afficherProgresTelechargement, 250);
  }

  function afficherProgresTelechargement(){
    var t = ajout.telechargement;
    if(!t) return;
    var statut = document.getElementById(t.statutId);
    if(!statut) return;
    var secondes = Math.floor((Date.now() - t.debut) / 1000);
    var d = t.dernier || {};
    var etape = t.annulationDemandee ? "Annulation…"
      : d.etape === "verification" ? "Vérification de l’image"
      : d.etape === "octets" ? "Réception de l’image"
      : d.etape === "repli" ? "Autre chemin essayé"
      : "Connexion à la source";
    var details = [];
    if(d.libelle) details.push(d.libelle);
    if(d.variante && d.variantes > 1){
      details.push("variante " + d.variante + " sur " + d.variantes);
    }
    if(d.octets){
      details.push(Math.max(1, Math.round(d.octets / 1024)) +
        " Ko reçus");
    }
    details.push(secondes + " s");
    var pourcent = d.total && d.octets
      ? Math.min(100, Math.round(d.octets * 100 / d.total)) : null;
    statut.className = "pont-statut telechargement";
    statut.innerHTML =
      '<span class="telechargement-texte">' +
      echapper(t.libelle + " · " + etape +
        (details.length ? " · " + details.join(" · ") : "")) +
      '</span>' +
      '<span class="telechargement-piste" aria-hidden="true">' +
      '<span class="telechargement-remplissage' +
      (pourcent === null ? " indetermine" : "") + '"' +
      (pourcent === null ? "" :
        ' style="width:' + pourcent + '%"') +
      '></span></span>' +
      '<button type="button" class="telechargement-annuler"' +
      (t.annulationDemandee ? " disabled" : "") +
      '>Annuler</button>';
    var bouton = statut.querySelector(".telechargement-annuler");
    if(bouton){
      bouton.addEventListener("click", function(){
        t.annulationDemandee = true;
        envoyer({type: "explorateur:annuler-telechargement",
                 id: t.id});
        afficherProgresTelechargement();
      });
    }
  }

  function terminerProgresTelechargement(){
    var t = ajout.telechargement;
    if(t && t.minuteur) window.clearInterval(t.minuteur);
    ajout.telechargement = null;
  }

  /* URL manuelle v0.4.9 : coller l'adresse directe d'une
     image, memes transports, progression et verification
     que les candidats, swap couverture seulement. */
  function validerUrlManuellePont(url){
    var brut = String(url || "").trim();
    if(!brut) return null;
    var analysee;
    try { analysee = new URL(brut); } catch(e){ return null; }
    if(analysee.protocol !== "https:" &&
       analysee.protocol !== "http:") return null;
    return analysee.href;
  }
  function choisirCouvertureUrl(urlBrute){
    var statut = document.getElementById("ajout-statut-candidats");
    var url = validerUrlManuellePont(urlBrute);
    if(!url){
      if(statut){
        statut.textContent = "Colle l\u2019adresse directe de " +
          "l\u2019image, http ou https, pas celle de la page " +
          "du livre. Rien n\u2019a été changé.";
        statut.className = "pont-statut erreur";
      }
      return;
    }
    if(!ECRITURE){
      if(statut){
        statut.textContent = "L\u2019écriture est désactivée " +
          "dans les réglages du plugin. Active « Activer " +
          "l\u2019écriture » pour changer la couverture.";
        statut.className = "pont-statut erreur";
      }
      return;
    }
    ajout.idRequete++;
    demarrerProgresTelechargement(ajout.idRequete,
      "ajout-statut-candidats", "Couverture");
    envoyer({type: "explorateur:changer-couverture",
             id: ajout.idRequete,
             fichier: ajout.livreCible.fichier,
             couvertureUrl: url, isbn13: null, manuelle: true});
  }

  function choisirCouverture(c){
    var statut = document.getElementById("ajout-statut-candidats");
    var refuser = function(message){
      if(statut){
        statut.textContent = message;
        statut.className = "pont-statut erreur";
      }
    };
    if(!ECRITURE){
      refuser("L\u2019écriture est désactivée dans les réglages " +
        "du plugin. Active « Activer l\u2019écriture » pour " +
        "changer la couverture.");
      return;
    }
    if(!c.couverture_url){
      refuser("Ce candidat n\u2019a pas de couverture " +
        "téléchargeable, rien n\u2019a été changé.");
      return;
    }
    ajout.idRequete++;
    demarrerProgresTelechargement(ajout.idRequete,
      "ajout-statut-candidats", "Couverture");
    envoyer({type: "explorateur:changer-couverture",
             id: ajout.idRequete,
             fichier: ajout.livreCible.fichier,
             couvertureUrl: c.couverture_url,
             isbn13: c.isbn13 || null});
  }

  function appliquerNouvelleCouverture(b64){
    var livre = ajout.livreCible;
    if(!livre || !b64) return;
    livre.couverture = b64;
    var src = "data:image/jpeg;base64," + b64;
    var zone = document.querySelector(
      "#feuille .detail-couverture");
    if(zone){
      var img = zone.querySelector("img");
      if(img){
        img.src = src;
      } else {
        var vide = zone.querySelector(".couverture-vide");
        var nouvelle = document.createElement("img");
        nouvelle.src = src;
        nouvelle.alt = "Couverture de " + livre.titre;
        if(vide) zone.replaceChild(nouvelle, vide);
        else zone.insertBefore(nouvelle, zone.firstChild);
      }
    }
    /* Autres vues deja rendues : memes images, par fichier.
       LIVRES est deja a jour pour les prochains rendus. */
    document.querySelectorAll("[data-fichier]").forEach(
      function(el){
        if(el.dataset.fichier !== livre.fichier) return;
        el.querySelectorAll("img").forEach(function(i){
          i.src = src;
        });
      });
  }

  function fermerAjout(){
    if(ajout.telechargement){
      envoyer({type: "explorateur:annuler-telechargement",
               id: ajout.telechargement.id});
      terminerProgresTelechargement();
    }
    var voile = document.getElementById("ajout-livre");
    if(voile) voile.remove();
    envoyer({type: "explorateur:ajout-ferme",
             couvertureChangee: Boolean(ajout.couvertureChangee)});
    ajout.couvertureChangee = false;
    ajout.mode = "ajout";
    ajout.livreCible = null;
  }

  function enteteAjout(titre){
    return '<div class="ajout-entete"><h3>' + echapper(titre) + '</h3>' +
      '<button type="button" class="pont-icone" id="ajout-fermer" ' +
      'aria-label="Fermer" title="Fermer">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
      '<path d="M6 6l12 12M18 6 6 18"/></svg></button></div>';
  }

  function brancherFermeture(){
    var b = document.getElementById("ajout-fermer");
    if(b) b.addEventListener("click", fermerAjout);
  }

  function rendreAjout(){
    var panneau = document.getElementById("ajout-panneau");
    if(!panneau) return;
    if(ajout.etape === "recherche") rendreRecherche(panneau);
    else if(ajout.etape === "attente") rendreAttente(panneau);
    else if(ajout.etape === "candidats") rendreCandidats(panneau);
    else if(ajout.etape === "formulaire") rendreFormulaire(panneau);
    else if(ajout.etape === "succes") rendreSucces(panneau);
    brancherFermeture();
    panneau.scrollTop = 0;
  }

  function rendreRecherche(panneau){
    var couverture = ajout.mode === "couverture";
    panneau.innerHTML = enteteAjout(couverture
        ? "Changer la couverture" : "Ajouter un livre") +
      '<p class="ajout-aide">' + (couverture
        ? "Choisis une édition : seule la couverture de ce " +
          "livre sera remplacée, la note ne change pas. " +
          "Modifie le titre ou l\u2019auteur pour élargir."
        : "Un ISBN, avec ou sans tirets, ou un " +
          "titre. Les éditions françaises viennent du catalogue de la " +
          "BnF, les autres et les couvertures d\u2019Open Library, plus " +
          "Google Books si ta clé API est dans les réglages.") +
      '</p>' +
      (couverture && !ECRITURE
        ? '<p class="ajout-aide">L\u2019écriture est désactivée ' +
          'dans les réglages du plugin. La recherche et les ' +
          'candidats restent consultables, mais changer la ' +
          'couverture demande d\u2019activer ' +
          '« Activer l\u2019écriture ».</p>' : '') +
      '<form id="ajout-form-recherche" class="pont-form ajout-form">' +
      '<div class="pont-champ"><label for="ajout-saisie">' +
      'ISBN ou titre</label>' +
      '<input type="text" id="ajout-saisie" autocomplete="off" ' +
      'value="' + echapper(ajout.saisie) + '"></div>' +
      '<div class="pont-champ"><label for="ajout-auteur">' +
      'Auteur, optionnel</label>' +
      '<input type="text" id="ajout-auteur" autocomplete="off" ' +
      'value="' + echapper(ajout.auteur) + '"></div>' +
      '<div class="pont-champ"><label for="ajout-langue">' +
      'Langue cherchée</label>' +
      '<select id="ajout-langue">' +
      '<option value="français"' +
      (ajout.langue === "français" ? " selected" : "") +
      '>français</option>' +
      '<option value="anglais"' +
      (ajout.langue === "anglais" ? " selected" : "") +
      '>anglais</option>' +
      '<option value=""' + (ajout.langue === "" ? " selected" : "") +
      '>peu importe</option></select></div>' +
      '<p class="pont-statut" id="ajout-statut" aria-live="polite"></p>' +
      '<div class="pont-actions ajout-actions">' +
      (couverture ? '' :
      '<button type="button" class="pont-bouton secondaire-bouton" ' +
      'id="ajout-manuel">Saisie manuelle</button>') +
      '<button type="submit" class="pont-bouton">Rechercher</button>' +
      '</div></form>';
    var manuel = document.getElementById("ajout-manuel");
    if(manuel) manuel.addEventListener("click",
      function(){
        var saisie = document.getElementById("ajout-saisie").value.trim();
        ajout.saisie = saisie;
        ajout.auteur = document.getElementById("ajout-auteur").value.trim();
        ouvrirFormulaire(null, saisie);
      });
    document.getElementById("ajout-form-recherche")
      .addEventListener("submit", function(e){
        e.preventDefault();
        var saisie = document.getElementById("ajout-saisie").value.trim();
        ajout.saisie = saisie;
        ajout.auteur = document.getElementById("ajout-auteur").value.trim();
        ajout.langue = document.getElementById("ajout-langue").value;
        var statut = document.getElementById("ajout-statut");
        if(!saisie){
          statut.textContent = "Donne un ISBN ou un titre.";
          statut.className = "pont-statut erreur";
          return;
        }
        if(ressembleIsbn(saisie) && !isbnValideSaisie(saisie)){
          statut.textContent = "Cet ISBN semble invalide, clé de " +
            "contrôle incorrecte. Vérifie les chiffres, ou cherche " +
            "par titre.";
          statut.className = "pont-statut erreur";
          return;
        }
        lancerRecherche(saisie, null);
      });
  }

  function lancerRecherche(saisie, titreSecours){
    ajout.idRequete++;
    ajout.etape = "attente";
    ajout.etatsSources = {bnf: "en attente", openlibrary: "en attente"};
    rendreAjout();
    var requete = {auteur: ajout.auteur || null,
                   langue: ajout.langue || null};
    /* Repli édition sœur : en mode couverture, le titre
       original de la note permet de retrouver les éditions
       avec couverture quand l'édition cherchée n'en a pas
       chez Open Library, cas du 23 décembre 2026. */
    if(ajout.mode === "couverture"){
      requete.modeCouverture = true;
    }
    if(ajout.mode === "couverture" && ajout.livreCible &&
       ajout.livreCible.titreOriginal){
      requete.titreOriginal = ajout.livreCible.titreOriginal;
    }
    if(isbnValideSaisie(saisie)){
      requete.isbn = saisie;
      if(titreSecours) requete.titre = titreSecours;
    } else {
      requete.titre = saisie;
    }
    ajout.requeteEnvoyee = requete;
    envoyer({type: "explorateur:rechercher",
             id: ajout.idRequete, requete: requete});
  }

  function rendreAttente(panneau){
    var etat = function(nom){
      var v = (ajout.etatsSources || {})[nom] || "en attente";
      return v === "ok" ? "répondu" :
        v === "echec" ? "sans réponse" :
        v === "en_cours" ? "en cours…" : "en attente";
    };
    panneau.innerHTML = enteteAjout("Recherche en cours") +
      '<div class="ajout-sources">' +
      '<p>Catalogue BnF : <span>' + etat("bnf") + '</span></p>' +
      '<p>Open Library : <span>' + etat("openlibrary") + '</span></p>' +
      ((ajout.etatsSources || {}).google
        ? '<p>Google Books : <span>' + etat("google") + '</span></p>'
        : '') +
      '</div><p class="ajout-aide">Une source lente ou muette ' +
      'n\u2019empêche jamais l\u2019autre de répondre.</p>';
  }

  function badgeCandidat(c){
    var badges = "";
    if(ajout.requete && ajout.requete.isbn13 &&
       c.isbn13 === ajout.requete.isbn13){
      badges += '<span class="ajout-badge exact">ISBN exact</span>';
    } else if(ajout.requete && ajout.requete.isbn13 && c.isbn13){
      badges += '<span class="ajout-badge autre">Autre édition</span>';
    }
    if(ajout.requete && ajout.requete.secours_titre){
      badges += '<span class="ajout-badge autre">Secours par titre</span>';
    }
    if(ajout.mode === "couverture" && ajout.livreCible){
      var isbnLivre = String(ajout.livreCible.isbn || "")
        .replace(/[^0-9Xx]/g, " ").split(/\s+/);
      if(c.isbn13 && isbnLivre.indexOf(c.isbn13) >= 0){
        badges += '<span class="ajout-badge exact">' +
          'Édition de ta note</span>';
      }
      if(!c.couverture_url){
        badges += '<span class="ajout-badge autre">' +
          'Sans couverture</span>';
      }
    }
    if(c.format === "audio"){
      badges += '<span class="ajout-badge audio">Audio</span>';
    } else if(c.format){
      badges += '<span class="ajout-badge">' + echapper(c.format) +
        '</span>';
    }
    return badges;
  }

  function rendreCandidats(panneau){
    var couverture = ajout.mode === "couverture";
    var html = enteteAjout(couverture
      ? "Choisir la couverture" : "Choisir l\u2019édition");
    if(couverture){
      html += '<p class="ajout-aide">Toucher une édition ' +
        'remplace seulement la couverture de ce livre.</p>' +
        (ECRITURE ? '' :
        '<p class="ajout-aide">L\u2019écriture est désactivée ' +
        'dans les réglages du plugin, aucun changement ' +
        'possible pour le moment.</p>');
    }
    var erreurs = Object.keys(ajout.erreurs || {});
    if(erreurs.length){
      html += '<p class="ajout-aide">Source sans réponse : ' +
        erreurs.map(function(s){
          return (s === "bnf" ? "BnF" : s === "google" ? "Google Books" :
            "Open Library") + " (" +
            echapper(ajout.erreurs[s]) + ")";
        }).join(", ") + '.</p>';
    }
    if(ajout.requete && ajout.requete.isbn13 && !ajout.isbnExact){
      html += '<div class="ajout-secours">' +
        '<p>Aucun candidat à cet ISBN exact. C\u2019est fréquent ' +
        'pour les livres numériques français et québécois. Les ' +
        'candidats ci-dessous, s\u2019il y en a, sont d\u2019autres ' +
        'éditions, jamais présentées comme celle demandée.</p>' +
        '<div class="pont-champ"><label for="ajout-titre-secours">' +
        'Titre du livre, pour chercher autrement</label>' +
        '<input type="text" id="ajout-titre-secours" autocomplete="off" ' +
        'value="' + echapper(couverture && ajout.livreCible
          ? ajout.livreCible.titre : "") + '">' +
        '</div><div class="pont-actions ajout-actions">' +
        '<button type="button" class="pont-bouton" ' +
        'id="ajout-lancer-secours">Chercher par titre</button>' +
        '</div></div>';
    }
    if(!ajout.candidats.length){
      html += '<p class="ajout-aide">Aucun candidat trouvé. ' +
        (couverture
          ? "Essaie un titre plus court ou sans l\u2019auteur."
          : "La saisie manuelle crée la même note, sans recommencer.") +
        '</p>';
    }
    if(couverture){
      html += '<div class="ajout-secours">' +
        '<div class="pont-champ"><label for="ajout-url-manuelle">' +
        'Ou colle l\u2019adresse d\u2019une image</label>' +
        '<input type="url" id="ajout-url-manuelle" ' +
        'autocomplete="off" autocapitalize="none" ' +
        'placeholder="https://…">' +
        '<span class="ajout-provenance">Dans Safari, appui ' +
        'long sur une couverture, Copier l\u2019adresse de ' +
        'l\u2019image, puis colle-la ici.</span></div>' +
        '<div class="pont-actions ajout-actions">' +
        '<button type="button" class="pont-bouton" ' +
        'id="ajout-url-utiliser">Utiliser cette image</button>' +
        '</div></div>';
    }
    html += '<p class="pont-statut" id="ajout-statut-candidats" ' +
      'aria-live="polite"></p>';
    html += '<div class="ajout-candidats">';
    ajout.candidats.forEach(function(c, i){
      var meta = [c.editeur, c.date_parution,
        c.pages ? c.pages + " p." : null, c.langue,
        c.isbn13].filter(Boolean).join(" · ");
      html += '<button type="button" class="ajout-candidat" ' +
        'data-candidat="' + i + '">' +
        (c.couverture_url
          ? '<img class="ajout-couverture" alt="" loading="lazy" src="' +
            echapper(c.couverture_url) + '" ' +
            'onerror="this.classList.add(\'absente\');' +
            'this.removeAttribute(\'src\');' +
            'var b=this.closest(\'[data-candidat]\');' +
            'if(b&&!b.dataset.sansCouverture){' +
            'b.dataset.sansCouverture=\'1\';' +
            'var z=b.querySelector(\'.ajout-badges\');' +
            'if(z)z.innerHTML+=\'<span class=&quot;ajout-badge autre&quot;>' +
            'Sans couverture</span>\';}">'
          : '<span class="ajout-couverture absente"></span>') +
        '<span class="ajout-candidat-texte">' +
        '<span class="ajout-candidat-titre">' + echapper(c.titre) +
        (c.sous_titre ? ' <span class="ajout-sous">' +
          echapper(c.sous_titre) + '</span>' : '') + '</span>' +
        '<span class="ajout-candidat-auteurs">' +
        echapper((c.auteurs || []).join(", ")) + '</span>' +
        '<span class="ajout-candidat-meta">' + echapper(meta) + '</span>' +
        '<span class="ajout-badges">' + badgeCandidat(c) + '</span>' +
        '</span></button>';
    });
    html += '</div><div class="pont-actions ajout-actions">' +
      '<button type="button" class="pont-bouton secondaire-bouton" ' +
      'id="ajout-retour">Nouvelle recherche</button>' +
      (couverture ? '' :
      '<button type="button" class="pont-bouton secondaire-bouton" ' +
      'id="ajout-manuel-2">Saisie manuelle</button>') + '</div>';
    panneau.innerHTML = html;
    var urlBouton = document.getElementById("ajout-url-utiliser");
    if(urlBouton){
      urlBouton.addEventListener("click", function(){
        choisirCouvertureUrl(
          document.getElementById("ajout-url-manuelle").value);
      });
    }
    var secours = document.getElementById("ajout-lancer-secours");
    if(secours){
      secours.addEventListener("click", function(){
        var titre = document.getElementById("ajout-titre-secours")
          .value.trim();
        if(titre) lancerRecherche(ajout.saisie, titre);
      });
    }
    panneau.querySelectorAll("[data-candidat]").forEach(function(b){
      b.addEventListener("click", function(){
        var candidat = ajout.candidats[Number(b.dataset.candidat)];
        if(ajout.mode === "couverture" && b.dataset.sansCouverture){
          var statut = document.getElementById(
            "ajout-statut-candidats");
          if(statut){
            statut.textContent = "Aucune couverture chez Open " +
              "Library pour cette édition, rien n\u2019a été " +
              "changé. Choisis une autre édition ci-dessous.";
            statut.className = "pont-statut erreur";
          }
          return;
        }
        if(ajout.mode === "couverture") choisirCouverture(candidat);
        else ouvrirFormulaire(candidat, null);
      });
    });
    document.getElementById("ajout-retour").addEventListener("click",
      function(){ ajout.etape = "recherche"; rendreAjout(); });
    var manuel2 = document.getElementById("ajout-manuel-2");
    if(manuel2) manuel2.addEventListener("click",
      function(){ ouvrirFormulaire(null, ajout.saisie); });
  }

  function ouvrirFormulaire(candidat, saisieManuelle){
    ajout.candidat = candidat;
    ajout.doublons = null;
    ajout.confirmerDoublon = false;
    var manuel = {};
    if(!candidat && saisieManuelle){
      if(isbnValideSaisie(saisieManuelle)) manuel.isbn = saisieManuelle;
      else manuel.titre = saisieManuelle;
      if(ajout.auteur) manuel.auteurs = [ajout.auteur];
    }
    ajout.manuel = manuel;
    ajout.etape = "formulaire";
    rendreAjout();
  }

  function champTexte(id, libelle, valeur, aide){
    return '<div class="pont-champ"><label for="' + id + '">' +
      libelle + '</label><input type="text" id="' + id +
      '" autocomplete="off" value="' + echapper(valeur || "") + '">' +
      (aide ? '<span class="ajout-provenance">' + echapper(aide) +
        '</span>' : '') + '</div>';
  }

  function rendreFormulaire(panneau){
    var c = ajout.candidat;
    var m = ajout.manuel || {};
    var prov = function(champ){
      if(!c || !c.provenance || !c.provenance[champ]) return null;
      var s = c.provenance[champ];
      return "source : " + (s === "bnf" ? "BnF" :
        s === "google" ? "Google Books" :
        s.indexOf("openlibrary") === 0 ? "Open Library" : s);
    };
    var auteurs = c ? (c.auteurs || []) : (m.auteurs || []);
    var collection = collectionProposee(auteurs);
    var categories = categoriesExistantes();
    var html = enteteAjout(c ? "Confirmer l\u2019édition"
                             : "Saisie manuelle");
    if(c){
      html += '<div class="ajout-choisi">' +
        (c.couverture_url
          ? '<img class="ajout-couverture grande" alt="" src="' +
            echapper(c.couverture_url) + '" ' +
            'onerror="this.classList.add(\'absente\');this.removeAttribute(\'src\')">'
          : '<span class="ajout-couverture grande absente"></span>') +
        '<span class="ajout-badges">' + badgeCandidat(c) + '</span>' +
        '</div>';
      if(c.format === "audio"){
        html += '<p class="ajout-aide">Édition audio détectée. ' +
          'Si tu lis une autre édition, choisis la bonne source ' +
          'ci-dessous et vérifie les pages.</p>';
      }
    }
    html += '<form id="ajout-form-creation" class="pont-form ajout-form">';
    html += champTexte("ajout-f-titre", "Titre",
      c ? c.titre : m.titre, prov("titre"));
    html += champTexte("ajout-f-sous-titre", "Sous-titre",
      c ? c.sous_titre : null, prov("sous_titre"));
    html += champTexte("ajout-f-original", "Titre original",
      null, "à remplir si l\u2019édition est traduite");
    html += champTexte("ajout-f-auteurs", "Auteur ou auteurs, séparés par des virgules",
      auteurs.join(", "), prov("auteurs"));
    html += '<div class="pont-grille">';
    html += champTexte("ajout-f-editeur", "Éditeur",
      c ? c.editeur : null, prov("editeur"));
    html += champTexte("ajout-f-date", "Date de cette édition",
      c ? c.date_parution : null, prov("date_parution"));
    html += champTexte("ajout-f-pages", "Pages",
      c && c.pages ? String(c.pages) : null, prov("pages"));
    html += champTexte("ajout-f-isbn", "ISBN",
      c ? [c.isbn10, c.isbn13].filter(Boolean).join(" ")
        : (m.isbn || null), prov("isbn13"));
    html += '</div>';
    html += '<div class="pont-grille">';
    html += '<div class="pont-champ"><label for="ajout-f-categorie">' +
      'Catégorie</label><select id="ajout-f-categorie">' +
      '<option value="">à choisir</option>' +
      categories.map(function(cat){
        return '<option value="' + echapper(cat) + '">' +
          echapper(cat) + '</option>';
      }).join("") + '</select></div>';
    var sourceProposee = c && c.format === "audio" ? "audio" : "";
    html += '<div class="pont-champ"><label for="ajout-f-source">' +
      'Source</label><select id="ajout-f-source">' +
      '<option value="">à choisir</option>' +
      ["numérique", "papier", "audio"].map(function(s){
        return '<option value="' + s + '"' +
          (s === sourceProposee ? " selected" : "") + '>' + s +
          '</option>';
      }).join("") + '</select></div>';
    var langueProposee = (c && c.langue) || ajout.langue || "";
    html += '<div class="pont-champ"><label for="ajout-f-langue">' +
      'Langue</label><select id="ajout-f-langue">' +
      '<option value="">à choisir</option>' +
      ["français", "anglais"].map(function(s){
        return '<option value="' + s + '"' +
          (s === langueProposee ? " selected" : "") + '>' + s +
          '</option>';
      }).join("") + '</select>' +
      (prov("langue") ? '<span class="ajout-provenance">' +
        echapper(prov("langue")) + ', à confirmer</span>' : '') +
      '</div>';
    html += champTexte("ajout-f-premiere",
      "Première première parution", null,
      "jamais devinée, à vérifier ou laisser vide");
    html += champTexte("ajout-f-collection", "Collection",
      collection ? collection.nom : null,
      collection ? "proposée, même auteur déjà dans cette collection"
                 : null);
    html += champTexte("ajout-f-tome", "Tome",
      collection ? String(collection.tome) : null, null);
    html += '</div>';
    html += champTexte("ajout-f-couverture-url",
      "Adresse d\u2019une image de couverture, optionnel",
      c ? c.couverture_url : null,
      "colle l\u2019adresse directe d\u2019une image pour " +
      "remplacer celle du candidat");
    html += '<div id="ajout-doublons"></div>';
    html += '<p class="pont-statut" id="ajout-statut-creation" ' +
      'aria-live="polite"></p>';
    if(!ECRITURE){
      html += '<p class="ajout-aide">L\u2019écriture est désactivée ' +
        'dans les réglages du plugin. La recherche et les candidats ' +
        'restent consultables, mais la création de la note demande ' +
        'd\u2019activer « Activer l\u2019écriture ».</p>';
    }
    html += '<div class="pont-actions ajout-actions">' +
      '<button type="button" class="pont-bouton secondaire-bouton" ' +
      'id="ajout-retour-candidats">Retour</button>' +
      '<button type="submit" class="pont-bouton" id="ajout-creer"' +
      (ECRITURE ? "" : " disabled") + '>Créer la note</button>' +
      '</div></form>';
    panneau.innerHTML = html;
    document.getElementById("ajout-retour-candidats")
      .addEventListener("click", function(){
        ajout.etape = ajout.candidats.length ? "candidats" : "recherche";
        rendreAjout();
      });
    document.getElementById("ajout-form-creation")
      .addEventListener("submit", function(e){
        e.preventDefault();
        soumettreCreation();
      });
    if(ajout.doublons) rendreDoublons();
  }

  function valeurChamp(id){
    var el = document.getElementById(id);
    return el ? el.value.trim() : "";
  }

  function soumettreCreation(){
    var statut = document.getElementById("ajout-statut-creation");
    var titre = valeurChamp("ajout-f-titre");
    var auteurs = valeurChamp("ajout-f-auteurs").split(",")
      .map(function(a){ return a.trim(); }).filter(Boolean);
    if(!titre || !auteurs.length){
      statut.textContent = "Titre et auteur sont requis.";
      statut.className = "pont-statut erreur";
      return;
    }
    var isbnBrut = valeurChamp("ajout-f-isbn");
    var jetons = isbnBrut.split(/[\s,;]+/).filter(Boolean);
    var isbn10 = null, isbn13 = null;
    for(var i = 0; i < jetons.length; i++){
      if(isbnValideSaisie(jetons[i])){
        var brut = jetons[i].replace(/[^0-9Xx]/g, "").toUpperCase();
        if(brut.length === 10) isbn10 = brut; else isbn13 = brut;
      }
    }
    if(isbnBrut && !isbn10 && !isbn13){
      statut.textContent = "ISBN invalide, corrige-le ou vide le champ.";
      statut.className = "pont-statut erreur";
      return;
    }
    var pages = valeurChamp("ajout-f-pages");
    var tome = valeurChamp("ajout-f-tome");
    var champs = {
      titre: titre,
      sous_titre: valeurChamp("ajout-f-sous-titre") || null,
      titre_original: valeurChamp("ajout-f-original") || null,
      auteurs: auteurs,
      editeur: valeurChamp("ajout-f-editeur") || null,
      date_parution: valeurChamp("ajout-f-date") || null,
      premiere_parution: valeurChamp("ajout-f-premiere") || null,
      pages: pages ? Number(pages) : null,
      isbn10: isbn10, isbn13: isbn13,
      categorie: valeurChamp("ajout-f-categorie") || null,
      source: valeurChamp("ajout-f-source") || null,
      langue: valeurChamp("ajout-f-langue") || null,
      collection: valeurChamp("ajout-f-collection") || null,
      tome: tome ? Number(tome) : null,
    };
    var urlManuelleBrute = valeurChamp("ajout-f-couverture-url");
    var urlCandidat = ajout.candidat
      ? ajout.candidat.couverture_url : null;
    var manuelle = Boolean(urlManuelleBrute) &&
      urlManuelleBrute !== urlCandidat;
    var couvertureUrl = manuelle
      ? validerUrlManuellePont(urlManuelleBrute) : urlCandidat;
    if(manuelle && !couvertureUrl){
      statut.textContent = "Colle l\u2019adresse directe de " +
        "l\u2019image, http ou https, pas celle de la page " +
        "du livre, ou vide le champ.";
      statut.className = "pont-statut erreur";
      return;
    }
    ajout.idRequete++;
    if(couvertureUrl){
      demarrerProgresTelechargement(ajout.idRequete,
        "ajout-statut-creation", "Couverture");
    } else {
      statut.textContent = "Création…";
      statut.className = "pont-statut";
    }
    envoyer({
      type: "explorateur:creer-note",
      id: ajout.idRequete,
      champs: champs,
      couvertureUrl: couvertureUrl,
      manuelle: manuelle,
      confirmerDoublon: ajout.confirmerDoublon,
    });
  }

  function rendreDoublons(){
    var zone = document.getElementById("ajout-doublons");
    if(!zone || !ajout.doublons) return;
    var html = '<div class="ajout-secours"><p>Doublon probable ' +
      'dans tes notes :</p>';
    ajout.doublons.forEach(function(d){
      html += '<p class="ajout-doublon">' + echapper(d.titre) +
        ' <span>' + echapper((d.auteurs || []).join(", ")) +
        (d.raison === "isbn" ? " · même ISBN" : " · même titre") +
        '</span> <button type="button" class="ajout-lien" ' +
        'data-ouvrir-doublon="' + echapper(d.fichier) + '">' +
        'Ouvrir la note</button></p>';
    });
    html += '<div class="pont-actions ajout-actions">' +
      '<button type="button" class="pont-bouton" ' +
      'id="ajout-creer-quand-meme">Créer quand même</button>' +
      '</div></div>';
    zone.innerHTML = html;
    zone.querySelectorAll("[data-ouvrir-doublon]").forEach(function(b){
      b.addEventListener("click", function(){
        envoyer({type: "explorateur:ouvrir-note",
                 fichier: b.dataset.ouvrirDoublon});
      });
    });
    document.getElementById("ajout-creer-quand-meme")
      .addEventListener("click", function(){
        ajout.confirmerDoublon = true;
        soumettreCreation();
      });
  }

  function rendreSucces(panneau){
    var html = enteteAjout("Note créée") +
      '<p class="ajout-aide">' + echapper(ajout.messageSucces || "") +
      '</p>';
    (ajout.avertissements || []).forEach(function(a){
      html += '<p class="ajout-aide">' + echapper(a) + '</p>';
    });
    html += '<div class="pont-actions ajout-actions">' +
      '<button type="button" class="pont-bouton secondaire-bouton" ' +
      'id="ajout-succes-fermer">Fermer</button>' +
      '<button type="button" class="pont-bouton" ' +
      'id="ajout-succes-ouvrir">Ouvrir la note</button></div>';
    panneau.innerHTML = html;
    document.getElementById("ajout-succes-fermer")
      .addEventListener("click", fermerAjout);
    document.getElementById("ajout-succes-ouvrir")
      .addEventListener("click", function(){
        envoyer({type: "explorateur:ouvrir-note",
                 fichier: ajout.fichierCree});
      });
  }

  function surMessageAjout(data){
    if(!data || data.id !== ajout.idRequete) return;
    if(data.type === "explorateur:recherche-etat"){
      if(!ajout.etatsSources) ajout.etatsSources = {};
      ajout.etatsSources[data.source] = data.etat;
      if(ajout.etape === "attente") rendreAjout();
    } else if(data.type === "explorateur:recherche-resultat"){
      if(!data.ok){
        ajout.etape = "recherche";
        rendreAjout();
        var statut = document.getElementById("ajout-statut");
        if(statut){
          statut.textContent = data.message || "Recherche impossible.";
          statut.className = "pont-statut erreur";
        }
        return;
      }
      ajout.candidats = data.resultat.candidats || [];
      ajout.requete = data.resultat.requete || null;
      ajout.isbnExact = Boolean(data.resultat.isbnExact);
      ajout.erreurs = data.resultat.erreursSources || {};
      ajout.etape = "candidats";
      rendreAjout();
    } else if(data.type ===
        "explorateur:telechargement-progres"){
      if(ajout.telechargement &&
         ajout.telechargement.id === data.id){
        ajout.telechargement.dernier = data;
        afficherProgresTelechargement();
      }
    } else if(data.type === "explorateur:couverture-resultat"){
      terminerProgresTelechargement();
      var statutCouv = document.getElementById(
        "ajout-statut-candidats");
      if(data.ok){
        ajout.couvertureChangee = true;
        appliquerNouvelleCouverture(data.couvertureB64);
        fermerAjout();
      } else if(statutCouv){
        statutCouv.textContent = data.message ||
          "Couverture impossible, rien n\u2019a été changé.";
        statutCouv.className = "pont-statut erreur";
      }
    } else if(data.type === "explorateur:creation-resultat"){
      terminerProgresTelechargement();
      if(data.ok){
        ajout.fichierCree = data.fichier;
        ajout.messageSucces = data.message;
        ajout.avertissements = data.avertissements || [];
        ajout.etape = "succes";
        rendreAjout();
        return;
      }
      var statutC = document.getElementById("ajout-statut-creation");
      if(data.code === "doublon" && data.doublons){
        ajout.doublons = data.doublons;
        rendreDoublons();
        if(statutC){
          statutC.textContent = data.message || "";
          statutC.className = "pont-statut erreur";
        }
        return;
      }
      if(statutC){
        statutC.textContent = data.message || "Création impossible.";
        statutC.className = "pont-statut erreur";
      }
    }
  }

  /* Bouton d'entrée : carte « Ajouter un livre » rendue par le
     gabarit en tête de « Ensuite dans tes notes », visible seulement
     quand le pont est là. Délégation, car la liste est re-rendue. */
  document.body.classList.add("pont-actif");
  /* Bande du haut 100 % transparente : aucun element de fond,
     seuls les boutons en verre flottent sur le contenu. */
  /* Deux actions visibles, Git et X fusionnes dans le
     dock pouce, restaures en v0.5.24 comme en v0.5.22.
     Fiche ouverte, la pilule se retire en CSS pour ne
     jamais couvrir le chat ni son envoi, clavier ouvert
     ou non. */
  var actionsExplorateur = document.createElement("div");
  actionsExplorateur.className = "actions-explorateur";
  actionsExplorateur.setAttribute("role", "group");
  actionsExplorateur.setAttribute("aria-label", "Actions de l'explorateur");
  actionsExplorateur.innerHTML =
    '<button type="button" id="action-panneau-git" ' +
    'aria-label="Panneau de droite, onglet Git" ' +
    'title="Panneau de droite, onglet Git">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>' +
    '<circle cx="18" cy="8" r="3"/>' +
    '<path d="M6 9v6M18 11c0 4-5 3-8 5"/></svg></button>' +
    '<span class="separateur-actions" aria-hidden="true"></span>' +
    '<button type="button" id="action-fermer-explorateur" ' +
    'aria-label="Fermer l\'explorateur" ' +
    'title="Fermer l\'explorateur">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round">' +
    '<path d="M6 6l12 12M18 6L6 18"/></svg></button>';
  document.body.appendChild(actionsExplorateur);
  document.getElementById("action-panneau-git")
    .addEventListener("click", function(){
      envoyer({type: "explorateur:panneau-droit-git"});
    });
  document.getElementById("action-fermer-explorateur")
    .addEventListener("click", function(){
      envoyer({type: "explorateur:fermer"});
    });

  /* Chrome UI, dock pouce v0.5.22. Tap dans le vide bascule
     les boutons, defilement les masque en fondu. Aucun
     controle essentiel ne vit dans la zone native du haut,
     donc l'apparition des boutons Obsidian ne peut
     plus intercepter le tap suivant (video du 26 dec. 2026,
     boutons du haut pas cliquables malgre la v0.5.20).
     Cartes, liens, boutons, champs, constellation, fiche,
     panneaux et clavier ne declenchent jamais le
     basculement. Le chat de fiche reste toujours visible.
     Mobile seulement. */
  var chromeUiVisible = true;
  function conteneursChromeUi(){
    return [document.querySelector(".barre-outils"),
      actionsExplorateur,
      document.querySelector(".segment-regards"),
      document.querySelector(".navigation")].filter(Boolean);
  }
  function fermerPanneauFiltres(){
    var panneau = document.getElementById("panneau-filtres");
    var bascule = document.getElementById("bascule-filtres");
    if(panneau) panneau.classList.remove("ouvert");
    if(bascule) bascule.setAttribute("aria-expanded", "false");
  }
  function definirChromeUi(visible){
    chromeUiVisible = Boolean(visible);
    document.body.classList.toggle("chrome-ui-visible", chromeUiVisible);
    document.body.classList.toggle("chrome-ui-cachee", !chromeUiVisible);
    conteneursChromeUi().forEach(function(el){
      el.setAttribute("aria-hidden", chromeUiVisible ? "false" : "true");
      if("inert" in el) el.inert = !chromeUiVisible;
    });
    if(!chromeUiVisible) fermerPanneauFiltres();
  }
  definirChromeUi(true);
  function chromeUiBloque(){
    if(window.innerWidth >= 760) return true;
    if(document.body.classList.contains("detail-ouvert") ||
       document.body.classList.contains("retro-ouverte")) return true;
    if(document.querySelector(".ajout-voile,.edition-voile")) return true;
    var actif = document.activeElement;
    if(actif && actif.closest &&
       actif.closest("input,textarea,select,[contenteditable]")){
      return true;
    }
    return false;
  }
  var selecteurInteractifChrome =
    "button,a,input,select,textarea,label,[role='button']," +
    "[data-fichier],[data-ouvrir],[data-vue],[data-aller]," +
    "[data-regard],[data-action],[data-theme],[data-theme-noeud]," +
    "[data-livre-noeud],[data-constellation-mode]," +
    "[data-veine-auteur],[data-epoques-mode],[data-tier-aller]," +
    "[data-tri-carte],[data-tri-reinit],[data-retirer]," +
    ".barre-outils,.actions-explorateur,.segment-regards," +
    ".navigation,.barre-ajout,.autocomplete-liens,#detail," +
    "#retrospective,.ajout-voile,.edition-voile";
  function cibleVideChrome(cible){
    return Boolean(cible && cible.closest &&
      !cible.closest(selecteurInteractifChrome));
  }
  var gesteChrome = null;
  var dernierDefilementChrome = 0;
  var dernierGesteDefilementChrome = 0;
  document.addEventListener("pointerdown", function(e){
    if(chromeUiBloque() || e.isPrimary === false){
      gesteChrome = null;
      return;
    }
    if(gesteChrome && gesteChrome.id !== e.pointerId){
      gesteChrome.annule = true;
      return;
    }
    gesteChrome = {id: e.pointerId, x: e.clientX, y: e.clientY,
      debut: performance.now(), cible: e.target, bouge: false,
      annule: false,
      momentum: performance.now() - dernierDefilementChrome < 250};
  }, true);
  document.addEventListener("pointermove", function(e){
    if(!gesteChrome || gesteChrome.id !== e.pointerId) return;
    var dx = e.clientX - gesteChrome.x;
    var dy = e.clientY - gesteChrome.y;
    if(Math.hypot(dx, dy) > 10){
      gesteChrome.bouge = true;
      dernierGesteDefilementChrome = performance.now();
      if(!chromeUiBloque() && chromeUiVisible){
        definirChromeUi(false);
      }
    }
  }, true);
  document.addEventListener("pointerup", function(e){
    if(!gesteChrome || gesteChrome.id !== e.pointerId) return;
    var geste = gesteChrome;
    gesteChrome = null;
    if(geste.bouge || geste.annule || geste.momentum ||
       performance.now() - geste.debut > 500 ||
       chromeUiBloque()) return;
    var selection = window.getSelection &&
      String(window.getSelection() || "");
    if(selection) return;
    var panneau = document.getElementById("panneau-filtres");
    if(panneau && panneau.classList.contains("ouvert")){
      if(cibleVideChrome(geste.cible)) fermerPanneauFiltres();
      return;
    }
    if(cibleVideChrome(geste.cible)){
      definirChromeUi(!chromeUiVisible);
    }
  }, true);
  document.addEventListener("pointercancel", function(){
    gesteChrome = null;
  }, true);
  document.addEventListener("wheel", function(e){
    if(chromeUiBloque()) return;
    if(e.target.closest &&
       e.target.closest(".panneau-filtres,.feuille,#detail," +
         "#retrospective,.ajout-voile,.edition-voile")) return;
    if(Math.abs(e.deltaX) + Math.abs(e.deltaY) > 4){
      dernierGesteDefilementChrome = performance.now();
      if(chromeUiVisible) definirChromeUi(false);
    }
  }, {capture: true, passive: true});
  document.addEventListener("scroll", function(e){
    dernierDefilementChrome = performance.now();
    if(chromeUiBloque() || !chromeUiVisible) return;
    if(performance.now() - dernierGesteDefilementChrome > 1500) return;
    var cible = e.target;
    if(cible && cible.closest &&
       cible.closest(".panneau-filtres,.feuille,#detail," +
         "#retrospective,.ajout-voile,.edition-voile")) return;
    definirChromeUi(false);
  }, true);
  /* En-tete Epoques : la scene a une perspective, qui piege le
     positionnement fixe de ses enfants et le decalait d'autant.
     On le sort vers body, ou fixe veut dire ecran, avec un
     placeholder de meme hauteur dans la scene pour que le
     calcul de la roue garde sa reference. Visible seulement
     dans la vue Epoques, voir bridge.css. */
  var chronoEntete = document.querySelector(".chrono-entete");
  if(chronoEntete && chronoEntete.parentNode){
    var chronoPlace = document.createElement("div");
    chronoPlace.className = "chrono-entete chrono-entete-place";
    chronoPlace.setAttribute("aria-hidden", "true");
    chronoEntete.parentNode.insertBefore(chronoPlace, chronoEntete);
    chronoEntete.classList.add("chrono-entete-reelle");
    document.body.appendChild(chronoEntete);
  }
  /* Recap ouvert ou ferme : le plugin etend alors l'iframe en
     plein ecran pour que le recap remplisse tout l'espace,
     sans bande grise en haut ni en bas. */
  var retro = document.getElementById("retrospective");
  if(retro && window.MutationObserver){
    new MutationObserver(function(){
      var ouverte = retro.classList.contains("ouvert");
      document.body.classList.toggle("retro-ouverte", ouverte);
      envoyer({type: "explorateur:retrospective", ouverte: ouverte});
    }).observe(retro, {attributes: true, attributeFilter: ["class"]});
  }
  document.addEventListener("click", function(e){
    if(e.target.closest && e.target.closest("#ajout-ouvrir")) ouvrirAjout();
  });


  window.addEventListener("message", function(e){
    if(e.source !== window.parent || !e.data) return;
    if(e.data.type === "explorateur:geometrie"){
      var variables = {
        "--haut-entete": [e.data.hautEntete, 240],
        "--bas-entete": [e.data.basEntete, 240],
        "--gauche-entete": [e.data.gaucheEntete, 200],
        "--droite-entete": [e.data.droiteEntete, 1200],
        "--zone-sure": [e.data.zoneSureHaut, 90],
        "--zone-sure-bas": [e.data.zoneSureBas, 90],
        "--inset-bas-natif": [e.data.insetBasNatif, 180]
      };
      /* Planchers Dynamic Island cote iframe aussi, defense
         en profondeur si le parent transmet des zeros : sur
         telephone, zone sure au moins 59, controles au moins
         y 62, sliders Regards a y 120, contenu des y 68. */
      var planchers = window.innerWidth < 760 ? {
        "--haut-entete": 62, "--bas-entete": 112,
        "--zone-sure": 59
      } : {};
      Object.keys(variables).forEach(function(nom){
        var valeur = Number(variables[nom][0]);
        if(isFinite(valeur)){
          valeur = Math.max(planchers[nom] || 0,
            Math.min(variables[nom][1], valeur));
          document.documentElement.style.setProperty(
            nom, valeur + "px");
        }
      });
      if(e.data.variablesTheme){
        Object.keys(e.data.variablesTheme).forEach(function(nom){
          var valeur = e.data.variablesTheme[nom];
          if(typeof valeur === "string" && valeur.length <= 80 &&
             /^[#a-zA-Z0-9(),. %+-]+$/.test(valeur)){
            document.documentElement.style.setProperty(
              "--obsidian-" + nom, valeur);
          }
        });
      }
      document.body.classList.toggle(
        "chrome-native", Boolean(e.data.chromeNative));
      document.body.classList.toggle(
        "nav-native-masquee", Boolean(e.data.navNativeMasquee));
      document.body.classList.toggle(
        "nav-native-bloquante", Boolean(e.data.navNativeBloquante));
      return;
    }
    if(e.data.type === "explorateur:recherche-etat" ||
       e.data.type === "explorateur:recherche-resultat" ||
       e.data.type === "explorateur:telechargement-progres" ||
       e.data.type === "explorateur:couverture-resultat" ||
       e.data.type === "explorateur:creation-resultat"){
      surMessageAjout(e.data);
      return;
    }
    if(e.data.type === "explorateur:detail-etat"){
      /* Le parent renvoie son etat apres pret : si sa fiche
         est ouverte mais pas encore le DOM, dock masque
         d'avance; le DOM reprend la main des qu'il ouvre. */
      if(e.data.fichier){
        document.body.classList.add("detail-ouvert");
      } else {
        synchroniserDetailOuvert();
      }
      return;
    }
    if(e.data.type === "explorateur:theme-resultat"){
      surThemeResultat(e.data);
    }
    if(e.data.type === "explorateur:edition-resultat"){
      surEditionResultat(e.data);
    }
    if(e.data.type === "explorateur:geometrie-clavier"){
      if(edition.surGeometrieClavier){
        edition.surGeometrieClavier(e.data.geometrie,
          e.data.raison);
      } else {
        edition.geometrieClavier = e.data.geometrie;
      }
    }
  });


  /* Arrivee dans une vue en haut de page : le gabarit defile
     vers la barre de filtres, devenue fixe sous les boutons
     natifs, ce qui remontait la citation sous les pilules. */
  if(typeof changerVue === "function"){
    var changerVueOriginal = changerVue;
    changerVue = function(nom, defiler){
      changerVueOriginal(nom, false);
      if(defiler !== false) window.scrollTo({top: 0, behavior: "auto"});
    };
  }
  /* Etat fiche synchronise sur le DOM reel, pas seulement
     sur les wrappers : un rechargement iframe parent fiche
     ouverte, un appel interne au gabarit ou un message
     parent desynchronise ne peut plus laisser le dock
     visible derriere le chat. #detail.ouvert fait foi,
     body.detail-ouvert suit, retour complet a la fermeture. */
  function synchroniserDetailOuvert(){
    var detail = document.getElementById("detail");
    var ouvert = Boolean(detail &&
      detail.classList.contains("ouvert"));
    document.body.classList.toggle("detail-ouvert", ouvert);
    if(!ouvert) document.body.classList.remove("clavier-actif");
    return ouvert;
  }
  var detailElement = document.getElementById("detail");
  if(detailElement && window.MutationObserver){
    new MutationObserver(synchroniserDetailOuvert)
      .observe(detailElement,
        {attributes:true, attributeFilter:["class"]});
  }
  synchroniserDetailOuvert();
  var ouvrirOriginal = ouvrirDetail;
  ouvrirDetail = function(livre, retour){
    document.body.classList.add("detail-ouvert");
    ouvrirOriginal(livre, retour);
    installerPont(livre);
    envoyer({type: "explorateur:detail", fichier: livre.fichier});
  };
  var fermerOriginal = fermerDetail;
  fermerDetail = function(){
    document.body.classList.remove("detail-ouvert");
    definirChromeUi(true);
    retirerBarreAjout();
    fermerOriginal();
    envoyer({type: "explorateur:detail", fichier: null});
  };

  envoyer({type: "explorateur:pret"});

  if(OUVRIR && PAR_FICHIER.has(OUVRIR)){
    window.setTimeout(function(){
      ouvrirDetail(PAR_FICHIER.get(OUVRIR));
    }, 60);
  }
})();
