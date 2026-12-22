/* Pont entre l'interface (iframe) et le plugin Obsidian.
   Injecté par build.py à la fin du gabarit. Aucune donnée personnelle ici :
   tout vient de LIVRES, lu dans le vault à l'exécution. */
(function(){
  "use strict";
  var ECRITURE = __PONT_ECRITURE__;
  var OUVRIR = __PONT_OUVRIR__;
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

  function aujourdhui(){
    var d = new Date();
    var p = function(n){ return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  function champDate(id, libelle, valeur){
    var v = /^\d{4}-\d{2}-\d{2}$/.test(valeur || "") ? valeur : "";
    return '<div class="pont-champ"><label for="' + id + '">' + libelle +
      '</label><div class="pont-date">' +
      '<input type="date" id="' + id + '" value="' + v + '">' +
      '<button type="button" class="pont-aujourdhui" data-cible="' + id +
      '">Aujourd’hui</button></div></div>';
  }

  function installerPont(livre){
    var feuille = document.getElementById("feuille");
    if(!feuille || feuille.querySelector(".pont")) return;
    /* Toute la couverture est cliquable, tuile neutre aussi :
       petit crayon sans cercle en indice, comme celui de
       modifier une note. Ouvre la recherche pre-remplie titre
       et auteur, choisir un candidat ne swappe que la
       couverture. */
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
    var iconeCrayon = '<svg viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5z"/>' +
      '<path d="m15 5 4 4"/></svg>';
    var html = '<div class="pont-actions">' +
      '<button type="button" class="pont-icone" id="pont-ouvrir-note" ' +
      'aria-label="Ouvrir la note" title="Ouvrir la note">' +
      iconeNote + '</button>';
    if(ECRITURE){
      html += '<button type="button" class="pont-icone secondaire" ' +
        'id="pont-basculer" aria-expanded="false" ' +
        'aria-label="Modifier la note" title="Modifier la note">' +
        iconeCrayon + '</button>';
    }
    html += "</div>";
    if(ECRITURE){
      html += '<form class="pont-form" id="pont-form" hidden>' +
        '<div class="pont-grille">' +
        '<div class="pont-champ"><label for="pont-note">Note sur 10</label>' +
        '<input type="number" id="pont-note" min="0" max="10" step="1" ' +
        'inputmode="numeric" value="' +
        (livre.note != null ? livre.note : "") + '"></div>' +
        '<div class="pont-champ"><label for="pont-etiquette">' +
        'Étiquette de note</label>' +
        '<input type="text" id="pont-etiquette" value="' +
        echapper(livre.etiquettes.join(", ")) + '"></div>' +
        champDate("pont-debut", "Commencé", livre.debut) +
        champDate("pont-fin", "Terminé", livre.fin) +
        "</div>";
      for(var i = 0; i < SECTIONS.length; i++){
        var nom = SECTIONS[i];
        html += '<div class="pont-champ"><label for="pont-section-' + i +
          '">' + nom + '</label>' +
          '<textarea id="pont-section-' + i + '">' +
          echapper(sectionDe(livre.texte, nom)) + "</textarea></div>";
      }
      html += '<div class="pont-actions">' +
        '<button type="submit" class="pont-bouton" id="pont-enregistrer">' +
        'Enregistrer dans la note</button></div>' +
        '<p class="pont-statut" id="pont-statut" aria-live="polite"></p>' +
        "</form>";
    }
    bloc.innerHTML = html;
    var meta = feuille.querySelector(".metadonnees");
    if(meta) feuille.insertBefore(bloc, meta);
    else feuille.appendChild(bloc);

    document.getElementById("pont-ouvrir-note").addEventListener("click",
      function(){
        envoyer({type: "explorateur:ouvrir-note", fichier: livre.fichier});
      });
    if(!ECRITURE) return;

    var form = document.getElementById("pont-form");
    var bascule = document.getElementById("pont-basculer");
    bascule.addEventListener("click", function(){
      var ouvrir = form.hidden;
      form.hidden = !ouvrir;
      bascule.setAttribute("aria-expanded", ouvrir ? "true" : "false");
      var libelle = ouvrir ? "Masquer le formulaire de modification"
        : "Modifier la note";
      bascule.setAttribute("aria-label", libelle);
      bascule.setAttribute("title", libelle);
    });
    var boutons = bloc.querySelectorAll(".pont-aujourdhui");
    for(var j = 0; j < boutons.length; j++){
      boutons[j].addEventListener("click", function(e){
        document.getElementById(e.currentTarget.dataset.cible).value =
          aujourdhui();
      });
    }
    form.addEventListener("submit", function(e){
      e.preventDefault();
      var statut = document.getElementById("pont-statut");
      var noteBrute = document.getElementById("pont-note").value.trim();
      var note = noteBrute === "" ? null : Number(noteBrute);
      if(note !== null && (!isFinite(note) || note < 0 || note > 10 ||
          Math.floor(note) !== note)){
        statut.textContent = "La note doit être un entier de 0 à 10, ou vide.";
        statut.className = "pont-statut erreur";
        return;
      }
      var sections = {};
      for(var k = 0; k < SECTIONS.length; k++){
        sections[SECTIONS[k]] =
          document.getElementById("pont-section-" + k).value;
      }
      statut.textContent = "Enregistrement…";
      statut.className = "pont-statut";
      envoyer({
        type: "explorateur:enregistrer",
        fichier: livre.fichier,
        champs: {
          rating_num: note,
          rating_txt: document.getElementById("pont-etiquette").value.trim() || null,
          started: document.getElementById("pont-debut").value || null,
          finished: document.getElementById("pont-fin").value || null
        },
        sections: sections
      });
    });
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
    if(statut){
      statut.textContent = "Téléchargement de la couverture…";
      statut.className = "pont-statut";
    }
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
          "BnF, les autres et les couvertures d\u2019Open Library.") +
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
          return (s === "bnf" ? "BnF" : "Open Library") + " (" +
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
            'onerror="this.classList.add(\'absente\');this.removeAttribute(\'src\')">'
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
    ajout.idRequete++;
    statut.textContent = "Création…";
    statut.className = "pont-statut";
    envoyer({
      type: "explorateur:creer-note",
      id: ajout.idRequete,
      champs: champs,
      couvertureUrl: ajout.candidat
        ? ajout.candidat.couverture_url : null,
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
    } else if(data.type === "explorateur:couverture-resultat"){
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
  /* Masque de la bande d'en-tete, voir bridge.css. */
  var masqueHaut = document.createElement("div");
  masqueHaut.className = "masque-haut";
  masqueHaut.setAttribute("aria-hidden", "true");
  document.body.appendChild(masqueHaut);
  /* Flou progressif du haut compact, voir bridge.css. */
  var flouHaut = document.createElement("div");
  flouHaut.className = "flou-haut";
  flouHaut.setAttribute("aria-hidden", "true");
  document.body.appendChild(flouHaut);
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


  /* Plafond citation : quand la citation d'ouverture est
     longue, le basculement des barres masquees appliquait la
     translation complete a la rangee de boutons alors qu'elle
     etait encore dans le flux sous la citation, et la rangee
     venait se poser sur l'attribution, capture du 22 dec.
     2026. La translation est donc plafonnee : la barre reste
     au moins 8 px sous le bas de la citation tant que
     celle-ci n'est pas entierement passee au-dessus de sa
     position haute. Avant le collage, le plafond vaut a peu
     pres zero, la rangee suit le flux. Apres le collage, le
     plafond suit le bas de la citation qui remonte, la barre
     monte avec elle, puis le plafond se relache exactement
     quand la position haute est atteinte : aucun saut, la
     transition est coupee pendant le cap pour suivre le
     defilement au pixel, et retablie au relachement, valeur
     inchangee. Vaut pour toute longueur de citation et ne
     change rien une fois la citation passee. */
  var barreOutils = document.querySelector(".barre-outils");
  var citationEntete = document.querySelector(".citation-entete");
  var capFrame = false;
  function calculerCapCitation(desiree, basCitation, hautNaturel){
    var plafond = basCitation + 8 - hautNaturel;
    return Math.max(desiree, Math.min(0, plafond));
  }
  function majCapCitation(){
    capFrame = false;
    if(!barreOutils || !citationEntete) return;
    if(document.body.classList.contains("vue-epoques") ||
       document.body.classList.contains("vue-encours")){
      barreOutils.style.transform = "translateY(0px)";
      barreOutils.classList.remove("cap-citation");
      return;
    }
    var racine = getComputedStyle(document.documentElement);
    var bas = parseFloat(racine.getPropertyValue("--bas-entete")) || 106;
    var zone = parseFloat(racine.getPropertyValue("--zone-sure")) || 54;
    var masquees = document.body.classList.contains("barres-masquees");
    var telephone = window.matchMedia("(max-width:759px)").matches;
    var desiree = !masquees ? 0 :
      (telephone ? zone - 15 - bas : zone - bas);
    var matrice = getComputedStyle(barreOutils).transform;
    var actuelle = 0;
    if(matrice && matrice.indexOf("matrix") === 0){
      var parts = matrice.slice(matrice.indexOf("(") + 1,
        matrice.lastIndexOf(")")).split(",");
      actuelle = parseFloat(parts[parts.length - 1]) || 0;
    }
    var hautNaturel = barreOutils.getBoundingClientRect().top - actuelle;
    var basCitation = citationEntete.getBoundingClientRect().bottom;
    var ty = calculerCapCitation(desiree, basCitation, hautNaturel);
    var plafonnee = ty > desiree + 0.5;
    barreOutils.classList.toggle("cap-citation", plafonnee);
    /* Toujours un transform explicite, 0 compris : effacer le
       style en ligne laissait la regle CSS des barres masquees
       appliquer la translation complete par-dessus le
       plafond, la rangee remontait sur la citation longue
       avant le collage. La regle CSS a aussi ete retiree,
       ce code est seul proprietaire de la translation. */
    barreOutils.style.transform = "translateY(" + ty + "px)";
  }
  function planifierCapCitation(){
    if(capFrame) return;
    capFrame = true;
    window.requestAnimationFrame(majCapCitation);
  }
  window.addEventListener("resize", planifierCapCitation);
  document.addEventListener("click", function(e){
    if(e.target.closest && e.target.closest("#citation-autre")){
      planifierCapCitation();
      window.setTimeout(planifierCapCitation, 60);
    }
  });
  planifierCapCitation();

  window.addEventListener("message", function(e){
    if(e.source !== window.parent || !e.data) return;
    if(e.data.type === "explorateur:barres"){
      document.body.classList.toggle(
        "barres-masquees", Boolean(e.data.masquees));
      var bas = Number(e.data.basEntete);
      var zone = Number(e.data.zoneSureHaut);
      if(isFinite(bas)){
        bas = Math.max(0, Math.min(240, bas));
        document.documentElement.style.setProperty(
          "--bas-entete", bas + "px");
      }
      if(isFinite(zone)){
        zone = Math.max(0, Math.min(90, zone));
        document.documentElement.style.setProperty(
          "--zone-sure", zone + "px");
      }
      majCapCitation();
      return;
    }
    if(e.data.type === "explorateur:recherche-etat" ||
       e.data.type === "explorateur:recherche-resultat" ||
       e.data.type === "explorateur:couverture-resultat" ||
       e.data.type === "explorateur:creation-resultat"){
      surMessageAjout(e.data);
      return;
    }
    if(e.data.type !== "explorateur:resultat") return;
    var statut = document.getElementById("pont-statut");
    if(!statut) return;
    statut.textContent = e.data.message || "";
    statut.className = "pont-statut " + (e.data.ok ? "ok" : "erreur");
  });


  /* Défilement rapporté au plugin pour les barres dynamiques.
     Capture sur le document pour attraper le défilement de la page
     et celui des conteneurs internes (fiche, scène Époques).
     Les bandeaux horizontaux sont ignorés. Les positions sont
     suivies par conteneur, les deltas sont regroupés et envoyés
     au plus une fois par frame. */
  var positions = new WeakMap();
  var enAttente = new Map();
  var frameDemandee = false;

  function envoyerDefilements(){
    frameDemandee = false;
    enAttente.forEach(function(mesure){
      envoyer({type: "explorateur:defilement",
               haut: mesure.haut, delta: mesure.delta});
    });
    enAttente.clear();
  }

  document.addEventListener("scroll", function(e){
    /* Synchrone, avant la peinture : un rAF de retard pendant
       un defilement rapide laisserait la rangee toucher
       l'attribution une frame. Deux rectangles lus, pas cher. */
    majCapCitation();
    var cible = e.target;
    var haut;
    if(cible === document || cible === document.documentElement ||
       cible === document.body){
      cible = document.scrollingElement || document.documentElement;
      haut = window.scrollY || cible.scrollTop || 0;
    } else {
      if(!cible || typeof cible.scrollTop !== "number") return;
      if(cible.scrollHeight <= cible.clientHeight + 4) return;
      haut = cible.scrollTop;
    }
    var avant = positions.get(cible);
    positions.set(cible, haut);
    if(avant === undefined) return;
    var delta = haut - avant;
    if(!delta) return;
    var mesure = enAttente.get(cible) || {haut: haut, delta: 0};
    mesure.haut = haut;
    mesure.delta += delta;
    enAttente.set(cible, mesure);
    if(!frameDemandee){
      frameDemandee = true;
      window.requestAnimationFrame(envoyerDefilements);
    }
  }, {capture: true, passive: true});

  var ouvrirOriginal = ouvrirDetail;
  ouvrirDetail = function(livre, retour){
    ouvrirOriginal(livre, retour);
    installerPont(livre);
    envoyer({type: "explorateur:defilement-reset"});
    envoyer({type: "explorateur:detail", fichier: livre.fichier});
  };
  var fermerOriginal = fermerDetail;
  fermerDetail = function(){
    fermerOriginal();
    envoyer({type: "explorateur:defilement-reset"});
    envoyer({type: "explorateur:detail", fichier: null});
  };

  envoyer({type: "explorateur:pret"});

  if(OUVRIR && PAR_FICHIER.has(OUVRIR)){
    window.setTimeout(function(){
      ouvrirDetail(PAR_FICHIER.get(OUVRIR));
    }, 60);
  }
})();
