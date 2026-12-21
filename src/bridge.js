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

  window.addEventListener("message", function(e){
    if(e.source !== window.parent || !e.data) return;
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

  if(OUVRIR && PAR_FICHIER.has(OUVRIR)){
    window.setTimeout(function(){
      ouvrirDetail(PAR_FICHIER.get(OUVRIR));
    }, 60);
  }
})();
