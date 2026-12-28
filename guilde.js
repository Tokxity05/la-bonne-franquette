/* Le site de la guilde La Bonne Franquette (LBF, World of Warcraft: Forever). « Métiers LBF » ne désigne que l'addon des métiers.
   Trois fichiers, lus chacun de leur côté (un fichier absent n'éteint que sa rubrique) :
     site.json            RÉDIGÉ : la guilde (nom, court, accroche, présentation), les rubriques de l'accueil et du menu, les addons, le nom des rangs
     data/membres.json    les membres d'après l'armurerie officielle de Blizzard (niveau, race, rang, niveau d'objet, fiche officielle)
     data/guilde.json     les métiers, d'après l'addon Métiers LBF des membres : rangs, recettes connues, recharges, historique, infos de l'addon
     data/progression.json la progression en raid d'après Warcraft Logs (les journaux de combat que la guilde y envoie), relue par le robot des Membres ;
                          noms français, ordre et taille des raids dans site.json > progression
     data/equipement.json et data/fiches/<clé>.json   la fiche de chaque membre sur l'armurerie officielle (équipement, talents, caractéristiques,
                          métiers, collections, JcJ, réputation), relue toutes les 2 h par le robot des Membres ; lues sur la page d'un membre
   Et le relais (site.json > service, un Worker Cloudflare : service/worker.js) : les codes que les membres collent eux-mêmes (/lbf code en jeu,
   page Envoyer mes métiers) ; une fiche du relais plus récente que guilde.json passe devant tout de suite, ses recettes lues dans data/catalogue.json.
   Une rubrique de plus = une entrée dans site.json > rubriques et sa page dans RUBRIQUES (plus bas) ; un addon de plus = une entrée dans
   site.json > addons (menu, liste et page génériques ; une page propre se déclare dans PAGES_ADDONS).
   Site statique (GitHub Pages) : chemins relatifs, routage par hash, JavaScript sans bibliothèque.
     #/                          Accueil de la guilde
     #/membres[?q=…&classe=…]   les membres
     #/membre/<clé>[/<métier>[/<recette>]]   un membre : son profil, puis sa fenêtre de métier s'il partage ses métiers (clé = nom, nom-surnom si deux membres portent le même nom)
     #/membre/<clé>/<onglet>[/montures]   la fiche d'un membre de l'armurerie, ouverte sur un onglet : talents, collections, jcj, reputation
     #/metiers[?q=…]             la rubrique Métiers : « Qui sait faire… ? », les métiers, les nouveautés, les derniers membres vus
     #/metiers/envoyer           coller son code (/lbf code) pour apparaître tout de suite
     #/metiers/emplacement/<clé>[/<type>] ce que la guilde sait faire pour un emplacement (tête, torse, armes…) : pièces et enchantements ;
       <type> = tissu, cuir, mailles, plaques, epee, baguette, libram… (r.ty, d'après le client)
     #/metier/<clé>              un métier : ses recettes dans la guilde, ses membres
     #/recette/<id>              une recette et qui sait la faire
     #/progression[/<raid>]      la progression en raid : le boss du moment, chaque raid (ses boss, essais, kills), les dernières soirées
     #/addons                    les addons de la guilde
     #/addons/<id>               un addon (metier-lbf : transparence, téléchargement, nouveautés, commandes)
   Anciennes adresses : #/addon -> #/addons/metier-lbf ; #/?q=… -> #/metiers?q=…
   Tout ce qui vient des données passe par textContent (jamais innerHTML) : les noms des membres viennent du jeu. */
(() => {
  "use strict";

  const FICHIERS = { site: "site.json", membres: "data/membres.json", metiers: "data/guilde.json", catalogue: "data/catalogue.json", progression: "data/progression.json", reglement: "reglement.json" };
  const ZIP_DEFAUT = "MetierLBF.zip";
  const ADDON_METIERS = "metier-lbf";           // l'addon des métiers : ses infos viennent aussi de data/guilde.json > addon
  const NOM_ADDON_METIERS = "Métiers LBF";   // repli : le nom affiché vient de site.json, puis de data/guilde.json > addon.nom
  const GUILDE_DEFAUT = { nom: "La Bonne Franquette", court: "LBF" };
  const TZ = "Europe/Paris";
  const SURVOL = !window.matchMedia || window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const ETROIT = window.matchMedia ? window.matchMedia("(max-width: 900px)") : { matches: false };

  const CLASSES = { warrior: "Guerrier", paladin: "Paladin", hunter: "Chasseur", rogue: "Voleur", priest: "Prêtre", shaman: "Chaman", mage: "Mage",
    warlock: "Démoniste", druid: "Druide" };
  const METIERS = { enchanting: ["Enchantement", "trade_engraving"], tailoring: ["Couture", "trade_tailoring"], alchemy: ["Alchimie", "trade_alchemy"],
    blacksmithing: ["Forge", "trade_blacksmithing"], engineering: ["Ingénierie", "trade_engineering"], leatherworking: ["Travail du cuir", "trade_leatherworking"],
    cooking: ["Cuisine", "inv_misc_food_15"], firstaid: ["Secourisme", "spell_holy_sealofsacrifice"], herbalism: ["Herboristerie", "trade_herbalism"],
    mining: ["Minage", "trade_mining"], skinning: ["Dépeçage", "inv_misc_pelt_wolf_01"], fishing: ["Pêche", "trade_fishing"] };
  const ORDRE = Object.keys(METIERS);
  // Ligne de compétence du jeu -> métier : les fiches au format de l'addon (codes collés)
  const LIGNES = { 129: "firstaid", 164: "blacksmithing", 165: "leatherworking", 171: "alchemy", 182: "herbalism", 185: "cooking", 186: "mining",
    197: "tailoring", 202: "engineering", 333: "enchanting", 356: "fishing", 393: "skinning" };
  // La Pêche n'en est plus : dans Forever, elle fabrique (bocal, râtelier, hutte de pêche)
  const RECOLTE = new Set(["herbalism", "mining", "skinning"]);
  const QUALITES = new Set(["poor", "common", "uncommon", "rare", "epic", "legendary", "artifact"]);
  const EMPLACEMENTS = { Head: "Tête", Neck: "Cou", Shoulder: "Épaules", Back: "Dos", Cloak: "Dos", Chest: "Torse", Robe: "Torse", Shirt: "Chemise", Tabard: "Tabard",
    Wrist: "Poignets", Hands: "Mains", Waist: "Taille", Legs: "Jambes", Feet: "Pieds", Finger: "Doigt", Trinket: "Bijou", "Main Hand": "Main droite",
    "Off Hand": "Main gauche", "One-Hand": "Une main", "Two-Hand": "Deux mains", "Held In Off-hand": "Tenu en main gauche", Shield: "Bouclier",
    Ranged: "À distance", Thrown: "Armes de jet", Relic: "Relique", Bag: "Sac", Ammo: "Projectiles" };
  // Les stats d'un objet créé, dans l'ordre de son infobulle : les caractéristiques en blanc, puis les effets « Équipé » en vert
  const STATS = [
    ["armure", (v) => `${v} Armure`, 1], ["force", (v) => `+${v} Force`, 1], ["agilite", (v) => `+${v} Agilité`, 1], ["endurance", (v) => `+${v} Endurance`, 1],
    ["intelligence", (v) => `+${v} Intelligence`, 1], ["esprit", (v) => `+${v} Esprit`, 1],
    ["resistance_feu", (v) => `+${v} Résistance au Feu`, 1], ["resistance_givre", (v) => `+${v} Résistance au Givre`, 1],
    ["resistance_nature", (v) => `+${v} Résistance à la Nature`, 1], ["resistance_ombre", (v) => `+${v} Résistance à l'Ombre`, 1],
    ["resistance_arcanes", (v) => `+${v} Résistance aux Arcanes`, 1],
    ["defense", (v) => `Équipé : défense +${v}`], ["degats_sorts", (v) => `Équipé : dégâts et soins des sorts +${v}`],
    ["degats_feu", (v) => `Équipé : dégâts des sorts de Feu +${v}`], ["degats_givre", (v) => `Équipé : dégâts des sorts de Givre +${v}`],
    ["degats_nature", (v) => `Équipé : dégâts des sorts de Nature +${v}`], ["degats_ombre", (v) => `Équipé : dégâts des sorts d'Ombre +${v}`],
    ["degats_arcanes", (v) => `Équipé : dégâts des sorts des Arcanes +${v}`], ["degats_sacre", (v) => `Équipé : dégâts des sorts du Sacré +${v}`],
    ["puissance_attaque", (v) => `Équipé : puissance d'attaque +${v}`], ["mp5", (v) => `Équipé : ${v} points de mana toutes les 5 s`],
    ["critique_pct", (v) => `Équipé : coup critique +${v} %`], ["critique_sorts_pct", (v) => `Équipé : critique des sorts +${v} %`],
    ["toucher_pct", (v) => `Équipé : toucher +${v} %`], ["toucher_sorts_pct", (v) => `Équipé : toucher des sorts +${v} %`], ["toucher_distance_pct", (v) => `Équipé : toucher à distance +${v} %`],
  ];

  // site.json, mis en forme par lireSite (sans fichier : le nom de la guilde, et les rubriques connues ici)
  let CFG = { nom: GUILDE_DEFAUT.nom, court: GUILDE_DEFAUT.court, accroche: null, presentation: [], rubriques: [], addons: [], rangs: {}, nouveautesMin: 200, nouveautesForeverMin: 100,
    progression: { site: "https://fr.forever.warcraftlogs.com", guilde: null, raids: [] } };
  let R = null;            // data/membres.json : { membres, rangs, maj }
  let ERREUR_R = null;     // "lecture" ou "fichier"
  let D = null;            // data/guilde.json : les métiers de la guilde, une fois lus
  let ADDON = null;        // le champ « addon » de data/guilde.json (même quand le carnet est vide)
  let ERREUR = null;       // métiers : "vide", "lecture" ou "fichier"
  let PR = null;           // data/progression.json : la progression en raid (Warcraft Logs), une fois lue
  const IX = {};           // les index bâtis à la lecture
  const FICHES = new Map(); // clé d'adresse -> { p (membres.json), m (guilde.json) }

  // ---------------------------------------------------------------- Petits outils
  function h(tag, attrs, ...enfants) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        // une propriété « --… » (variable CSS) ne passe que par setProperty
        else if (k === "style" && typeof v === "object") for (const [p, x] of Object.entries(v)) { if (p.startsWith("--")) el.style.setProperty(p, x); else el.style[p] = x; }
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "value") el.value = v;
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    ajouter(el, enfants);
    return el;
  }
  function ajouter(el, enfants) {
    for (const c of enfants) {
      if (c == null || c === false) continue;
      if (Array.isArray(c)) ajouter(el, c);
      else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }
  function fill(el, ...enfants) { el.textContent = ""; ajouter(el, enfants); return el; }
  const pousser = (map, cle, v) => { const L = map.get(cle); if (L) L.push(v); else map.set(cle, [v]); };
  // Sans accents ni casse, pour chercher : « Poussière » = « poussiere », « vrai-argent » = « vrai argent »
  const plat = (s) => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/œ/g, "oe").replace(/æ/g, "ae")
    .replace(/[’ʼ`]/g, "'").replace(/[-_]/g, " ").replace(/\s+/g, " ");
  const pl = (n, mot, pluriel) => `${n} ${n > 1 ? (pluriel || `${mot}s`) : mot}`;
  const qualite = (q) => (QUALITES.has(q) ? q : "common");
  const classeCss = (m) => (CLASSES[m.classe] ? `c-${m.classe}` : "c-inconnue");
  const nomMetier = (cle) => (D && D.metiers[cle] && D.metiers[cle].nom) || (METIERS[cle] || [])[0] || cle;
  const iconeMetier = (cle) => (D && D.metiers[cle] && D.metiers[cle].icone) || (METIERS[cle] || [])[1] || "inv_misc_book_09";
  // m : un membre de guilde.json ou de membres.json ; sa clé d'adresse est posée par lier()
  const lienMembre = (m, ...suite) => `#/membre/${[m.cle || m.nom, ...suite].map((x) => encodeURIComponent(String(x))).join("/")}`;
  // L'addon ne relève pas le niveau du perso : il vient de l'armurerie quand le membre y est
  const identite = (m) => [CLASSES[m.classe] || null, m.perso && m.perso.niveau ? `niveau ${m.perso.niveau}` : null].filter(Boolean).join(" · ");
  const rubrique = (id) => CFG.rubriques.find((r) => r.id === id) || { id, titre: (defRubrique(id) || {}).titre || id, icone: null, desc: null };
  // Le nom d'un rang : celui que l'addon a lu en jeu, sinon « Chef de guilde » pour 0 et « Rang N »
  function nomRang(n) {
    if (n == null || !Number.isFinite(Number(n))) return null;
    const nom = R && R.rangs ? R.rangs[String(n)] : null;
    return typeof nom === "string" && nom.trim() ? nom.trim() : Number(n) === 0 ? "Chef de guilde" : `Rang ${n}`;
  }
  // Une adresse de fiche officielle : https et le site de Blizzard seulement
  function adresseOfficielle(u) {
    try { const x = new URL(String(u)); return x.protocol === "https:" && /(^|\.)blizzard\.com$/i.test(x.hostname) ? x.href : null; } catch (e) { return null; }
  }
  const majuscule = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  // Les icônes du jeu (zamimg) ; un nom douteux devient le point d'interrogation
  const srcIcone = (nom, taille) => `https://wow.zamimg.com/images/wow/icons/${taille}/${/^[a-z0-9_-]+$/i.test(nom || "") ? String(nom).toLowerCase() : "inv_misc_questionmark"}.jpg`;
  function icone(nom, taille = "md", q = null) {
    const t = taille === "xs" || taille === "sm" ? "medium" : "large";
    return h("img", { class: `icon ${taille}${q ? ` qb-${qualite(q)}` : ""}`, src: srcIcone(nom, t), alt: "", loading: "lazy", decoding: "async",
      onerror() { if (!this.dataset.repli) { this.dataset.repli = "1"; this.src = srcIcone(null, t); } } });
  }

  // Wowhead Forever en français : un lien qui ouvre la fiche, avec son infobulle au survol
  const cleWh = (type, id) => `${type}=${id}&domain=fr.forever`;
  const whDe = (r, id) => (r && r.id ? [r.k === "spell" ? "spell" : "item", r.id] : ["spell", id]);
  function lienWh(type, id, contenu, cls) {
    return h("a", { href: `https://www.wowhead.com/forever/fr/${type}=${encodeURIComponent(id)}`, "data-wowhead": cleWh(type, id), target: "_blank", rel: "noopener", class: cls }, contenu);
  }
  // Un lien vers la page d'une recette ; à la souris, l'infobulle de Wowhead aussi (au doigt, le premier appui doit ouvrir la page)
  function lienRecette(id, contenu, cls) {
    const [t, n] = whDe(D.recettes[id], id);
    return h("a", { href: `#/recette/${encodeURIComponent(id)}`, class: cls, "data-wowhead": SURVOL ? cleWh(t, n) : null }, contenu);
  }
  const couleurNom = (r) => (r.k === "spell" ? "uncommon" : qualite(r.q));
  function infobulles() { try { if (window.$WowheadPower && window.$WowheadPower.refreshLinks) window.$WowheadPower.refreshLinks(); } catch (e) { /* infobulles absentes */ } }

  // ---------------------------------------------------------------- Dates (heure de Paris : le serveur est français)
  const fJour = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const fHeure = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const fJourMois = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "numeric", month: "long" });
  const fJourMoisAn = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" });
  function dateDe(iso) { if (!iso) return null; const d = new Date(iso); return isNaN(d) ? null : d; }
  const jourFr = (fmt, d) => fmt.formatToParts(d).map((p) => (p.type === "day" && p.value === "1" ? "1er" : p.value)).join("");
  // « aujourd'hui à 18:23 », « hier à 09:10 », « le 16 novembre à 21:02 », « le 3 mars 2025 »
  function quand(iso) {
    const d = dateDe(iso);
    if (!d) return null;
    const j = fJour.format(d), maintenant = new Date(), auj = fJour.format(maintenant);
    if (j === auj) return `aujourd'hui à ${fHeure.format(d)}`;
    if (j === fJour.format(new Date(maintenant.getTime() - 864e5))) return `hier à ${fHeure.format(d)}`;
    return j.slice(0, 4) === auj.slice(0, 4) ? `le ${jourFr(fJourMois, d)} à ${fHeure.format(d)}` : `le ${jourFr(fJourMoisAn, d)}`;
  }
  const dateLongue = (iso) => { const d = dateDe(iso); return d ? jourFr(fJourMoisAn, d) : null; };
  // Une date seule (AAAA-MM-JJ, l'historique) : « aujourd'hui », « hier », « le 16 novembre »
  function quandJour(jour) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(jour || ""))) return null;
    const j = String(jour).slice(0, 10), maintenant = new Date(), auj = fJour.format(maintenant);
    if (j === auj) return "aujourd'hui";
    if (j === fJour.format(new Date(maintenant.getTime() - 864e5))) return "hier";
    const d = new Date(`${j}T12:00:00Z`);
    return `le ${jourFr(j.slice(0, 4) === auj.slice(0, 4) ? fJourMois : fJourMoisAn, d)}`;
  }
  const vu = (m) => { const q = quand(m.vu || m.maj); return q ? `vu ${q}` : ""; };
  function duree(ms) {
    const j = Math.floor(ms / 864e5), hr = Math.floor((ms % 864e5) / 36e5), mn = Math.floor((ms % 36e5) / 6e4);
    if (j) return `${j} j${hr ? ` ${hr} h` : ""}`;
    if (hr) return `${hr} h${mn ? ` ${mn} min` : ""}`;
    return `${Math.max(1, mn)} min`;
  }
  const dureeRecharge = (heures) => (heures >= 24 ? `${String(Math.round((heures / 24) * 10) / 10).replace(".", ",")} j` : `${heures} h`);
  // Une recette à recharge : prête, ou prête dans … (d'après le dernier relevé du membre ; sans heure relevée, elle est prête).
  // Un membre dont on ne connaît pas les recharges (recharges absent : pas relevé par l'addon) : la durée de la recharge seule, jamais « Prête »
  function etatRecharge(m, id) {
    if (!m.recharges || typeof m.recharges !== "object") {
      const r = (D.recettes || {})[id] || {};
      return { pret: false, reste: Number.MAX_SAFE_INTEGER, texte: r.cd ? `Recharge de ${dureeRecharge(r.cd)}` : "Recharge inconnue", titre: `Pas encore relevée par l'addon ${nomAddonMetiers()}` };
    }
    let d = dateDe((m.recharges || {})[id]);
    let reste = d ? d.getTime() - Date.now() : 0;
    // L'horloge du jeu (GetTime, en millisecondes sur 32 bits) fait un tour tous les 2^32 ms, environ 49,7 jours : une recharge lancée avant la
    // session revenait d'un tour trop tard dans l'addon (1.7.2 et avant). Une attente plus longue que la recharge elle-même perd ce tour.
    const cd = ((D.recettes || {})[id] || {}).cd;
    if (d && cd && reste > cd * 36e5 + 6e4) {
      reste -= 2 ** 32;
      d = new Date(d.getTime() - 2 ** 32);
    }
    return reste > 0 ? { pret: false, reste, texte: `Prête dans ${duree(reste)}`, titre: `Prête ${quand(d.toISOString())}` }
      : { pret: true, reste: 0, texte: "Prête", titre: "D'après son dernier relevé" };
  }
  // 1045 (Melvin, 09/12) : les comptes à rebours se refont tant que la page reste ouverte (toutes les 30 s, et au retour sur l'onglet) ; une
  // recharge qui arrive à son terme passe « prête » d'elle-même. vivant(el, peindre) : peindre() est rappelée tant que el est dans la page.
  const MINUTEURS = [];
  let minuterie = null;
  function rafraichirMinuteurs() {
    if (document.hidden) return;
    const t = Date.now();
    for (let i = MINUTEURS.length - 1; i >= 0; i--) {
      const x = MINUTEURS[i];
      if (!x.el.isConnected) { if (t - x.ne > 60000) MINUTEURS.splice(i, 1); continue; }
      try { x.peindre(); } catch (e) { MINUTEURS.splice(i, 1); }
    }
  }
  function vivant(el, peindre) {
    MINUTEURS.push({ el, peindre, ne: Date.now() });
    if (!minuterie) {
      minuterie = setInterval(rafraichirMinuteurs, 30000);
      document.addEventListener("visibilitychange", rafraichirMinuteurs);
    }
    return el;
  }
  // L'état de recharge d'un membre pour une recette (« Prête », « Prête dans 3 h 10 min »), tenu à jour
  function pastilleRecharge(m, id) {
    const el = h("span", { class: "gd-recharge" });
    const peindre = () => { const st = etatRecharge(m, id); el.className = `gd-recharge${st.pret ? " pret" : ""}`; el.title = st.titre; el.textContent = st.texte; };
    peindre();
    return vivant(el, peindre);
  }

  // ---------------------------------------------------------------- Les données
  function preparer(d) {
    D = d;
    D.metiers = d.metiers && typeof d.metiers === "object" ? d.metiers : {};
    D.recettes = d.recettes && typeof d.recettes === "object" ? d.recettes : {};
    D.composants = d.composants && typeof d.composants === "object" ? d.composants : {};
    D.specialites = d.specialites && typeof d.specialites === "object" ? d.specialites : {};
    D.membres = (Array.isArray(d.membres) ? d.membres : []).filter((m) => m && typeof m.nom === "string" && m.nom);
    IX.quiSait = new Map();       // recette -> [{ m, x }]
    IX.parMetier = new Map();     // métier -> [{ m, x }], meilleur rang d'abord
    IX.categorie = new Map();     // recette -> { cle, nom }
    IX.emplacements = null;       // emplacement -> [recettes] (989), bâti au premier usage
    IX.dansRecettes = new Map();  // composant -> [recettes]
    for (const m of D.membres) {
      m.metiers = (Array.isArray(m.metiers) ? m.metiers : []).filter((x) => x && typeof x.cle === "string");
      m.spes = (Array.isArray(m.spes) ? m.spes : []).map(String).filter((s) => D.specialites[s]);
      for (const x of m.metiers) {
        x.recettes = (Array.isArray(x.recettes) ? x.recettes : []).map(String);
        pousser(IX.parMetier, x.cle, { m, x });
        for (const id of x.recettes) if (D.recettes[id]) pousser(IX.quiSait, id, { m, x });
      }
    }
    for (const L of IX.parMetier.values()) L.sort(parRang);
    for (const L of IX.quiSait.values()) L.sort(parRang);
    for (const [cle, mt] of Object.entries(D.metiers)) {
      for (const c of (mt && mt.categories) || []) for (const id of c.recettes || []) if (!IX.categorie.has(String(id))) IX.categorie.set(String(id), { cle, nom: c.nom });
    }
    for (const [id, r] of Object.entries(D.recettes)) for (const [cid] of r.co || []) pousser(IX.dansRecettes, String(cid), id);
    // L'historique (le plus récent en tête) : les recettes apparues depuis moins de 2 jours portent « nouveau » (20/11, Melvin : « 2 jours max »)
    D.historique = (Array.isArray(d.historique) ? d.historique : []).filter((e) => e && typeof e.qui === "string" && (e.type === "arrivee" || e.type === "recette"));
    IX.nouvelles = new Set();      // recettes apparues dans la guilde depuis moins de 2 jours
    IX.nouvellesDe = new Set();    // « membre\nrecette » : ce qu'un membre a appris depuis moins de 2 jours
    // 20/11 : les recettes avec lesquelles un membre arrive dans le carnet (le jour de son arrivée) ne sont pas « nouvelles » : il les savait
    // peut-être depuis longtemps ; seules celles qu'il apprend ensuite le sont
    const arrivees = new Set(D.historique.filter((e) => e.type === "arrivee").map((e) => `${e.qui}\n${String(e.date || "").slice(0, 10)}`));
    for (const e of D.historique) {
      const d7 = dateDe(e.date);
      if (e.type !== "recette" || e.r == null || !d7 || Date.now() - d7.getTime() > 2 * 864e5) continue;
      if (arrivees.has(`${e.qui}\n${String(e.date || "").slice(0, 10)}`)) continue;
      IX.nouvelles.add(String(e.r));
      IX.nouvellesDe.add(`${e.qui}\n${e.r}`);
    }
    // La recherche d'une recette porte sur son nom, sa catégorie et son métier (« enchantement force »)
    IX.recherche = {
      recettes: Object.entries(D.recettes).filter(([id, r]) => r && r.n && IX.quiSait.has(id)).map(([id, r]) => ({ id, t: plat(r.n),
        autour: plat(`${(IX.categorie.get(id) || {}).nom || ""} ${nomMetier(r.m)}`) })),
      composants: Object.entries(D.composants).filter(([id, c]) => c && c.n && IX.dansRecettes.has(id)).map(([id, c]) => ({ id, t: plat(c.n) })),
      membres: D.membres.map((m) => ({ id: m.nom, m, t: plat(m.nom) })),
      metiers: listeMetiers().map((cle) => ({ id: cle, t: plat(nomMetier(cle)) })),
    };
  }
  const parRang = (a, b) => (b.x.rang == null ? -1 : b.x.rang) - (a.x.rang == null ? -1 : a.x.rang) || a.m.nom.localeCompare(b.m.nom, "fr");
  // Les métiers présents dans la guilde : ceux du fichier, dans son ordre, puis ceux qu'un membre a sans recette connue
  function listeMetiers() {
    const L = Object.keys(D.metiers).filter((c) => IX.parMetier.has(c) || ((D.metiers[c] || {}).categories || []).length);
    for (const c of [...ORDRE, ...IX.parMetier.keys()]) if (!L.includes(c) && IX.parMetier.has(c)) L.push(c);
    return L;
  }
  // 996 · Les spécialisations d'un membre dans un métier (ingénieur gnome, fabricant d'armes…)
  const spesDe = (m, cle) => (m.spes || []).filter((s) => (D.specialites[s] || {}).m === cle).map((s) => D.specialites[s].n);
  const pastilleSpe = (m, cle) => { const L = spesDe(m, cle); return L.length ? h("span", { class: "gd-spe", title: "Spécialisation" }, L.join(" · ")) : null; };
  const idsDuMetier = (cle) => [...new Set(((D.metiers[cle] || {}).categories || []).flatMap((c) => (c.recettes || []).map(String)))].filter((id) => D.recettes[id] && IX.quiSait.has(id));
  const avecRecettes = (x) => x.recettes.some((id) => D.recettes[id]);

  // ---------------------------------------------------------------- Morceaux communs
  function cadre(titre, ...contenu) {
    return h("section", { class: `frame${titre ? " titre" : ""}` }, titre ? h("h2", { class: "frame-title" }, titre) : null, contenu);
  }
  // Le logo de WoW Forever en tête de page : un halo qui respire derrière, une lente flottaison, un reflet qui le traverse (guilde.css, gd-logo-)
  function logoHero() {
    return h("div", { class: "gd-logo-scene" }, h("span", { class: "gd-logo-halo", "aria-hidden": "true" }),
      h("span", { class: "gd-logo-flotte" }, h("img", { class: "gd-logo", src: "img/wow-forever-logo.png", alt: "World of Warcraft: Forever", width: 360, height: 293 }),
        h("span", { class: "gd-logo-reflet", "aria-hidden": "true" })));
  }
  function setTitre(t) { document.title = t ? `${t} · ${CFG.court}` : `${CFG.nom} · ${CFG.court}`; }
  function fil(...etapes) {
    const L = [h("a", { href: "#/" }, "Accueil")];
    for (const e of etapes.filter(Boolean)) L.push(" › ", e);
    return h("nav", { class: "gd-fil", "aria-label": "Fil d'Ariane" }, L);
  }
  const filMetiers = (...etapes) => fil(h("a", { href: "#/metiers" }, rubrique("metiers").titre), ...etapes);
  // L'en-tête d'une rubrique : son icône, son titre (site.json), une ligne, et ce qu'on veut à droite
  function enteteRubrique(id, ligne, ...plus) {
    const r = rubrique(id);
    return h("section", { class: "frame gd-entete" }, h("div", { class: "gd-tete-metier gd-tete-rubrique" }, r.icone ? icone(r.icone, "xl") : null,
      h("div", { class: "gd-tete-txt" }, h("h1", {}, r.titre), ligne ? h("p", {}, ligne) : null), plus));
  }
  // Le rang dans un métier en petite barre, la compétence du jeu en miniature
  function barreRang(x, titre) {
    const pct = x.rang != null ? Math.max(0, Math.min(100, (x.rang / (x.max || 300)) * 100)) : 0;
    return h("span", { class: "gd-rang", title: titre || null }, h("span", { class: "gd-rang-barre" }, h("span", { class: "gd-rang-plein", style: { width: `${pct}%` } })),
      h("span", { class: "gd-rang-txt" }, `${x.rang == null ? "?" : x.rang}/${x.max || "?"}`));
  }
  function miniMetiers(m) {
    return h("span", { class: "gd-metiers-mini" }, m.metiers.map((x) => h("span", { class: "gd-mini-metier", title: `${nomMetier(x.cle)}${x.rang != null ? ` : ${x.rang}/${x.max || "?"}` : ""}` },
      icone(iconeMetier(x.cle), "xs"), x.rang != null ? x.rang : "?")));
  }
  // « nouveau » : une recette apparue dans l'historique depuis moins de 2 jours (sur la page d'un membre : apprise par lui)
  function pastille(id, membre) {
    const neuve = membre ? IX.nouvellesDe.has(`${membre.nom}\n${id}`) : IX.nouvelles.has(String(id));
    return neuve ? h("span", { class: "gd-neuf", title: membre ? "Apprise depuis moins de 2 jours" : "Apparue dans le carnet depuis moins de 2 jours" }, "nouveau") : null;
  }
  // Les noms de ceux qui savent la faire, à la couleur de leur classe : les premiers, puis « et N autres »
  function nomsQui(qui, max = 3) {
    const L = qui.slice(0, max).map(({ m }, i) => [i ? ", " : null, h("span", { class: classeCss(m) }, m.nom)]);
    const reste = qui.length - max;
    return [L, reste > 0 ? ` et ${reste} autre${reste > 1 ? "s" : ""}` : null];
  }
  function ligneMembre(m) {
    return h("a", { class: "gd-membre", href: lienMembre(m) },
      h("span", { class: "gd-membre-id" }, h("span", { class: `gd-membre-nom ${classeCss(m)}` }, m.nom), h("span", { class: "gd-membre-sous" }, identite(m))),
      miniMetiers(m), h("span", { class: "gd-membre-vu" }, vu(m)));
  }
  // Un fichier à télécharger : un .zip du site, en chemin relatif, sans remontée
  const fichierSur = (f) => (typeof f === "string" && /^[\w.-]+(\/[\w.-]+)*\.zip$/i.test(f) && !f.includes("..") ? f : null);
  // La page CurseForge d'un addon (site.json > addons[].curseforge, projet non répertorié : seuls ceux qui ont le lien le trouvent)
  const curseforgeSur = (u) => (typeof u === "string" && /^https:\/\/(www\.)?curseforge\.com\/[\w\/.-]+$/.test(u.trim()) ? u.trim() : null);
  // Sa page d'installation (…/install/<fichier>, data/guilde.json > addon.installer) : elle ouvre l'appli CurseForge sur l'installation
  const installerSur = (u) => (curseforgeSur(u) && /\/install\/\d+$/.test(u.trim()) ? u.trim() : null);
  // Un addon : son entrée de site.json (le nom affiché vient d'elle) ; pour Métiers LBF, data/guilde.json > addon (écrit avec le zip)
  // passe devant pour le fichier, la version et les nouveautés
  function infoAddon(id = ADDON_METIERS) {
    const a = CFG.addons.find((x) => x.id === id) || (id === ADDON_METIERS ? { id } : null);
    if (!a) return null;
    const G = id === ADDON_METIERS && ADDON ? ADDON : {};
    const nouveautes = Array.isArray(G.nouveautes) ? G.nouveautes : Array.isArray(a.nouveautes) ? a.nouveautes : [];
    // Sur CurseForge (19/11, Melvin) : on l'installe et on le met à jour depuis l'appli CurseForge, le site ne propose plus le zip
    const curseforge = curseforgeSur(a.curseforge);
    return { id, nom: a.nom || (typeof G.nom === "string" && G.nom.trim()) || NOM_ADDON_METIERS, icone: a.icone || "inv_misc_book_11", desc: a.desc || null,
      version: G.version || a.version ? String(G.version || a.version) : null, maj: G.maj || a.maj || null, curseforge, installer: curseforge ? installerSur(G.installer) : null,
      fichier: curseforge ? null : fichierSur(G.fichier) || fichierSur(a.fichier) || (id === ADDON_METIERS ? ZIP_DEFAUT : null),
      nouveautes: nouveautes.filter((n) => n && (n.texte || n.version)) };
  }
  const lienAddon = (id) => `#/addons/${encodeURIComponent(id)}`;
  const nomAddonMetiers = () => (infoAddon(ADDON_METIERS) || {}).nom || NOM_ADDON_METIERS;

  // Le détail d'une recette, comme le côté droit de la fenêtre de métier : icône ronde, nom, effet ou stats, composants, compétence
  function lignesStats(st) {
    if (!st || typeof st !== "object") return [];
    const base = [], equip = [], vus = new Set(["soins", "degats"]);
    for (const [k, f, blanc] of STATS) {
      vus.add(k);
      if (st[k]) (blanc ? base : equip).push(f(st[k]));
    }
    if (st.soins || st.degats) equip.unshift(`Équipé : ${[st.soins ? `soins +${st.soins}` : null, st.degats ? `dégâts des sorts +${st.degats}` : null].filter(Boolean).join(", ")}`);
    for (const [k, v] of Object.entries(st)) if (!vus.has(k) && typeof v === "number" && v) equip.push(`Équipé : ${k.replace(/_/g, " ")} +${v}`);
    return [...base.map((t) => [t, "blanc"]), ...equip.map((t) => [t, null])];
  }
  function detailRecette(id, { titre = "div", membre = null, lienQui = false } = {}) {
    const r = D.recettes[id];
    const [t, n] = whDe(r, id);
    const ty = typePiece(id);
    const sous = r.k !== "spell" ? [EMPLACEMENTS[r.slot] || r.slot || null, ty && !["bouclier", "tenu"].includes(ty) ? TYPE_PIECE.get(ty).s : null, r.req ? `niveau ${r.req} requis` : null, r.ilvl ? `niveau d'objet ${r.ilvl}` : null].filter(Boolean).join(" · ") : "";
    const stats = lignesStats(r.st);
    const co = (Array.isArray(r.co) ? r.co : []).filter((c) => Array.isArray(c) && c[0]);
    let quiLigne = null;
    if (lienQui) {
      const autres = (IX.quiSait.get(id) || []).filter((e) => e.m !== membre).length;
      quiLigne = h("a", { class: "lv-qui", href: `#/recette/${encodeURIComponent(id)}` },
        autres ? `${pl(autres, "autre membre", "autres membres")} la ${autres > 1 ? "connaissent" : "connaît"} ›` : "Personne d'autre ne la connaît dans la guilde ›");
    }
    const st = membre && r.cd ? etatRecharge(membre, id) : null;
    return h("div", { class: "lv-detail" },
      h("div", { class: "lv-tete" }, h("span", { class: "lv-rond" }, lienWh(t, n, icone(r.i, "lg"))),
        h("div", { class: "lv-tete-txt" }, h(titre, { class: "lv-nom" }, lienWh(t, n, r.n || `Recette ${id}`, `q-${couleurNom(r)}`)), sous ? h("div", { class: "lv-sous" }, majuscule(sous)) : null)),
      r.e ? h("p", { class: "lv-desc" }, r.e) : r.k === "spell" ? null : h("p", { class: "lv-desc" }, `Crée : ${r.n}.`),
      r.sp ? h("p", { class: "lv-spe-req" }, (D.specialites[String(r.sp)] || {}).n ? ["Demande la spécialisation ", h("b", {}, D.specialites[String(r.sp)].n), "."] : "Demande une spécialisation de métier.") : null,
      stats.length ? h("ul", { class: "lv-stats" }, stats.map(([txt, cls]) => h("li", { class: cls }, txt))) : null,
      co.length ? [h("div", { class: "lv-or" }, "Composants"), h("div", { class: "lv-comps" }, co.map(([cid, q]) => {
        const c = D.composants[String(cid)] || {};
        return h("div", { class: "lv-comp" }, h("span", { class: "lv-comp-ic" }, lienWh("item", cid, icone(c.i, "md")), q > 1 ? h("b", {}, q) : null),
          h("span", { class: "lv-comp-nom" }, lienWh("item", cid, c.n || `Objet ${cid}`)));
      }))] : null,
      h("div", { class: "lv-bas" }, r.cd ? h("span", { class: "lv-cd" }, `Recharge : ${dureeRecharge(r.cd)}`) : null,
        st ? pastilleRecharge(membre, id) : null),
      quiLigne);
  }

  // ---------------------------------------------------------------- Le menu du haut
  // Accueil, puis les rubriques de site.json que ce fichier sait dessiner (RUBRIQUES), dans leur ordre.
  // Une rubrique qui a des liens directs (Métiers, Addons) : son nom mène à sa page ; la flèche, ou le survol à la souris, déroule ses liens
  function dessinerMenu(page, params) {
    const lien = (href, nom, actif, courant, cls) => h("a", { class: `gd-lien${cls ? ` ${cls}` : ""}${actif ? " actif" : ""}`, href, "aria-current": courant ? "page" : null }, nom);
    // sur un téléphone étroit, l'entrée Accueil s'efface (le blason LBF juste au-dessus y mène) : les rubriques tiennent sur une ligne
    const items = [lien("#/", "Accueil", page === "", page === "", "gd-lien-accueil")];
    for (const r of rubriquesConnues()) {
      const def = defRubrique(r.id);
      const actif = aSoi(def.routes, page), courant = page === Object.keys(def.routes)[0] && !params.length;
      const liens = def.panneau ? def.panneau(actif && def.sous ? def.sous(page, params) : null) : [];
      if (!liens.length) { items.push(lien(def.href, r.titre, actif, courant)); continue; }
      const id = `gd-panneau-${r.id}`;
      items.push(h("div", { class: `gd-deroule${actif ? " actif" : ""}` },
        lien(def.href, r.titre, false, courant),
        h("button", { type: "button", class: "gd-ouvrir", "aria-expanded": "false", "aria-controls": id, "aria-label": `${r.titre} : ouvrir la liste`, onclick: basculerMenu },
          h("span", { class: "gd-fleche", "aria-hidden": "true" }, "▾")),
        h("div", { class: `gd-panneau${liens.length < 4 ? " une-colonne" : ""}`, id }, liens)));
    }
    fill(document.getElementById("menu"), h("div", { class: "gd-menu-in" },
      h("a", { class: "gd-marque", href: "#/" }, h("img", { class: "gd-marque-logo", src: "img/wow-forever-logo.png", alt: "", width: 36, height: 29 }),
        h("span", { class: "gd-marque-txt" }, h("span", { class: "gd-marque-nom" }, CFG.court), h("span", { class: "gd-marque-sous" }, CFG.nom))),
      h("nav", { class: "gd-nav", "aria-label": "Menu" }, items,
        // 20/11 (Melvin : « il ne faut pas que ce soit compliqué de trouver comment envoyer ses métiers ») : un bouton à part, sur toutes les pages
        CFG.service ? h("a", { class: `gd-envoyer-btn${page === "metiers" && params[0] === "envoyer" ? " actif" : ""}`, href: "#/metiers/envoyer",
          "aria-current": page === "metiers" && params[0] === "envoyer" ? "page" : null }, icone(ICONE_ENVOI, "xs"), h("span", {}, "Envoyer mes métiers")) : null)));
  }
  const lienPanneau = (href, ic, nom, droite, actif) => h("a", { class: `gd-panneau-lien${actif ? " actif" : ""}`, href, "aria-current": actif ? "page" : null, onclick: fermerMenu },
    icone(ic, "sm"), h("span", {}, nom), droite);
  function basculerMenu(e) {
    const d = e.currentTarget.parentElement, ouvrir = !d.classList.contains("ouvert");
    fermerMenu();
    if (ouvrir) { d.classList.add("ouvert"); e.currentTarget.setAttribute("aria-expanded", "true"); }
  }
  function fermerMenu() {
    for (const d of document.querySelectorAll(".gd-deroule.ouvert")) {
      d.classList.remove("ouvert");
      const b = d.querySelector(".gd-ouvrir");
      if (b) b.setAttribute("aria-expanded", "false");
    }
  }

  // ---------------------------------------------------------------- Accueil de la guilde
  const nomClasse = (c) => CLASSES[c] || "Classe inconnue";
  function pageAccueil() {
    setTitre(null);
    const nouveautes = D || ERREUR === "vide" ? blocNouveautes("Dernières nouveautés des métiers") : null;
    vue.append(
      h("div", { class: "gd-hero" }, logoHero(), h("h1", {}, CFG.nom), CFG.accroche ? h("p", { class: "gd-hero-guilde" }, CFG.accroche) : null,
        h("div", { class: "gd-separateur", "aria-hidden": "true" }),
        CFG.presentation.map((p) => h("p", { class: "gd-hero-presentation" }, p)),
        blocChiffres()),
      h("div", { class: "stack" }, tuilesRubriques(), nouveautes));
  }
  // Quelques chiffres de l'armurerie : les membres (Melvin, 09/12 : plus de compte des niveaux 60), les classes en petite barre (un clic sur une classe filtre la liste)
  function blocChiffres() {
    const M = R ? R.membres : [];
    if (!M.length) return null;
    const compte = new Map();
    for (const p of M) compte.set(p.classe, (compte.get(p.classe) || 0) + 1);
    const classes = [...compte].sort((a, b) => b[1] - a[1] || nomClasse(a[0]).localeCompare(nomClasse(b[0]), "fr"));
    const css = (c) => (CLASSES[c] ? `c-${c}` : "c-inconnue");
    const chiffre = (href, n, mot) => h("a", { class: "gd-chiffre", href }, h("b", {}, n), h("span", {}, mot));
    return h("div", { class: "gd-chiffres" },
      h("div", { class: "gd-chiffres-ligne" }, chiffre("#/membres", M.length, M.length > 1 ? "membres" : "membre")),
      h("div", { class: "gd-classes" },
        h("div", { class: "gd-classes-barre", role: "img", "aria-label": `Les classes de la guilde : ${classes.map(([c, n]) => `${nomClasse(c)} ${n}`).join(", ")}` },
          classes.map(([c, n]) => h("span", { class: css(c), style: { flexGrow: String(n) }, title: `${nomClasse(c)} : ${n}` }))),
        h("ul", { class: "gd-classes-legende" }, classes.map(([c, n]) => h("li", {},
          h("a", { href: `#/membres?classe=${encodeURIComponent(c)}` }, h("span", { class: `gd-rond ${css(c)}`, "aria-hidden": "true" }), nomClasse(c), h("b", {}, n)))))));
  }
  // Les rubriques en grandes tuiles, d'après site.json : icône, titre, une ligne, un chiffre
  function tuilesRubriques() {
    // une rubrique peut rester hors des tuiles (site.json > accueil: false ; 18/12, Melvin : la tuile Addons « on s'en fout »)
    const L = rubriquesConnues().filter((r) => r.accueil !== false);
    if (!L.length) return null;
    // les tuiles ordinaires en colonnes égales quand une tuile prend toute la largeur (pas de trou sur la première rangée)
    const nav = h("nav", { class: "gd-rubriques", "aria-label": "Les rubriques" });
    let simples = 0;
    fill(nav, L.map((r) => {
      const def = RUBRIQUES[r.id], large = def.tuileLarge ? def.tuileLarge(r) : null;
      if (large) { nav.classList.add("avec-large"); return large; }
      simples++;
      const n = def.compte ? def.compte() : null;
      return h("a", { class: "gd-tuile gd-rubrique", href: def.href }, r.icone ? icone(r.icone, "lg") : null, h("span", { class: "gd-tuile-nom" }, r.titre),
        r.desc ? h("span", { class: "gd-rubrique-desc" }, r.desc) : null, n ? h("span", { class: "gd-rubrique-chiffre" }, n) : null);
    }));
    nav.style.setProperty("--simples", String(Math.max(1, simples)));
    return nav;
  }
  // Un raid sur la tuile Progression de l'accueil
  function blocRaidAccueil(v) {
    const etat = (x) => (x.kill ? "tue" : x.E.length ? "encours" : "rien");
    const ordre = v.raid.boss.map((b) => v.boss.find((x) => x.b === b)).filter(Boolean);
    const derniers = v.boss.filter((x) => x.kill).sort((a, c) => c.kill.debut - a.kill.debut);
    // 29/12 (Melvin : « en prog, ça fait pas gamer », « c'est horriblement moche ») : le boss du moment en cadre de cible, comme en jeu : son portrait,
    // son nom et la vie qui lui restait au meilleur pull ; sans boss en cours, le dernier down
    const cadre = (x, cls, ...reste) => h("span", { class: `gd-cible ${cls}` },
      h("span", { class: "gd-cible-tete", "aria-hidden": "true" }, h("img", { src: imageBoss(x.b, "icone"), alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer", onerror() { this.remove(); } })),
      h("span", { class: "gd-cible-corps" }, reste));
    const vie = v.prog && v.prog.meilleur ? v.prog.meilleur.pct : null;
    const ligne = v.prog ? cadre(v.prog, "vivant",
      h("span", { class: "gd-cible-nom" }, h("b", {}, v.prog.b.nom)),
      vie != null ? h("span", { class: "gd-cible-vie", title: `Meilleur pull : ${pourcent(vie)}` }, h("i", { style: { width: `${Math.max(2, Math.min(100, vie))}%` } }), h("span", {}, h("em", {}, "Prochain down"), pourcent(vie))) : h("small", {}, "Prochain down"))
      : derniers.length ? cadre(derniers[0], "mort", h("span", { class: "gd-cible-nom" }, h("b", {}, derniers[0].b.nom)),
        h("small", {}, `${v.tues === v.total ? "Raid clean" : "Dernier down"} · ${jourFr(fJourMois, new Date(derniers[0].kill.debut))}`))
      : h("span", { class: "gd-prog-date" }, "Pas encore de log");
    return h("a", { class: `gd-prog-raid${v.total && v.tues === v.total ? " fini" : v.essaisTotal ? "" : " vierge"}`, href: `#/progression/${encodeURIComponent(v.raid.id)}` },
      h("span", { class: "gd-prog-raid-tete" }, h("span", { class: "gd-prog-raid-nom" }, v.raid.nom), h("span", { class: "gd-prog-taille", title: `Raid ${v.taille}` }, `R${v.taille}`),
        h("b", { class: "gd-prog-n", "aria-label": `${v.tues} boss down sur ${v.total}` }, v.tues, h("small", {}, `/${v.total}`))),
      h("span", { class: "gd-prog-barre", "aria-hidden": "true" }, h("span", { style: { width: `${v.total ? Math.round((100 * v.tues) / v.total) : 0}%` } })),
      h("span", { class: "gd-prog-boss", "aria-hidden": "true" }, ordre.map((x) => h("span", { class: etat(x), title: x.b.nom },
        h("img", { src: imageBoss(x.b, "icone"), alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer", onerror() { this.remove(); } })))),
      h("span", { class: "gd-prog-ligne" }, ligne));
  }

  // ---------------------------------------------------------------- Les membres (data/membres.json, l'armurerie officielle)
  // La liste : les membres de l'armurerie, puis ceux qui partagent leurs métiers sans y être encore
  function listeRoster() {
    const L = R ? [...R.membres] : [];
    if (D) for (const m of D.membres) if (!m.perso) L.push({ nom: m.nom, surnom: null, classe: m.classe, niveau: null, race: null, rang: null, ilvl: null, cle: m.cle, partage: m, horsArmurerie: true });
    return L;
  }
  const parRangPerso = (a, b) => (a.rang == null ? 99 : a.rang) - (b.rang == null ? 99 : b.rang) || (b.niveau || 0) - (a.niveau || 0) || a.nom.localeCompare(b.nom, "fr");
  // 1050 (Melvin, 09/12) : la liste se trie par rang (par défaut), par niveau d'objet ou par nom ; le tri vit dans l'adresse (?tri=ilvl|nom)
  const TRIS_MEMBRES = [
    ["", "Rang", parRangPerso],
    ["ilvl", "Niveau d'objet", (a, b) => (b.ilvl == null ? -1 : b.ilvl) - (a.ilvl == null ? -1 : a.ilvl) || parRangPerso(a, b)],
    ["nom", "Nom", (a, b) => a.nom.localeCompare(b.nom, "fr") || (a.surnom || "").localeCompare(b.surnom || "", "fr")],
  ];
  const estBanque = (p) => /\b(banque|bank)\b/.test(plat(`${p.nom} ${p.surnom || ""}`));
  function pageMembres(params) {
    const titre = rubrique("membres").titre;
    setTitre(titre);
    const tous = listeRoster();
    // Melvin (20/11) : pas d'explication sous le titre, seulement un mot quand la liste manque
    const ligne = !R && ERREUR_R ? "La liste des membres n'a pas pu être lue." : null;
    vue.append(fil(h("span", {}, titre)), enteteRubrique("membres", ligne));
    if (!tous.length) {
      vue.append(h("div", { class: "stack" }, cadre(null, h("div", { class: "gd-vide" }, h("p", {}, ERREUR_R === "fichier"
        ? "Le navigateur refuse de lire les données depuis un fichier de ton disque : ouvre le site par son adresse web."
        : "La liste des membres n'a pas pu être lue. Réessaie dans un instant.")))));
      return;
    }
    // L'état des filtres vit dans l'adresse (#/membres?q=…&classe=…) : un lien partagé garde la même vue. Plus de filtre « Niveau 60 »
    // (Melvin, 19/11 : tout le monde finira 60 ; le compte des 60 reste sur l'Accueil le temps du rush)
    const etat = { q: params.get("q") || "", classe: CLASSES[params.get("classe")] || params.get("classe") === "inconnue" ? params.get("classe") : "",
      tri: TRIS_MEMBRES.some(([k]) => k && k === params.get("tri")) ? params.get("tri") : "" };
    const tris = h("div", { class: "gd-tri", role: "group", "aria-label": "Trier la liste" });
    const classes = [...new Set(tous.map((p) => (CLASSES[p.classe] ? p.classe : "inconnue")))].sort((a, b) => (CLASSES[a] || "~").localeCompare(CLASSES[b] || "~", "fr"));
    const champ = h("input", { type: "search", class: "lv-cherche gd-membres-cherche", value: etat.q, placeholder: "Chercher un nom…", "aria-label": "Chercher un membre par son nom",
      autocomplete: "off", spellcheck: "false", enterkeyhint: "search" });
    const pastilles = h("div", { class: "gd-pastilles", role: "group", "aria-label": "Filtrer par classe" });
    const compte = h("p", { class: "gd-roster-compte", "aria-live": "polite" });
    const liste = h("ul", { class: "gd-roster" });
    const garde = (p, sauf) => (sauf === "classe" || !etat.classe || (CLASSES[p.classe] ? p.classe : "inconnue") === etat.classe)
      && (!etat.q.trim() || plat(etat.q).trim().split(" ").every((w) => plat(`${p.nom} ${p.surnom || ""}`).includes(w)));
    function adresse() {
      const u = new URLSearchParams();
      if (etat.q.trim()) u.set("q", etat.q.trim());
      if (etat.classe) u.set("classe", etat.classe);
      if (etat.tri) u.set("tri", etat.tri);
      const s = u.toString();
      history.replaceState(null, "", `#/membres${s ? `?${s}` : ""}`);
    }
    function dessiner() {
      const vus = tous.filter((p) => garde(p)).sort((TRIS_MEMBRES.find(([k]) => k === etat.tri) || TRIS_MEMBRES[0])[2]);
      fill(tris, h("span", { class: "gd-tri-l" }, "Trier"), TRIS_MEMBRES.map(([k, nom]) => h("button", { type: "button", class: `gd-pastille${etat.tri === k ? " actif" : ""}`,
        "aria-pressed": String(etat.tri === k), onclick: () => { if (etat.tri === k) return; etat.tri = k; adresse(); dessiner(); const b = [...tris.querySelectorAll("button")][TRIS_MEMBRES.findIndex(([x]) => x === k)]; if (b) b.focus(); } }, nom)));
      const avant = tous.filter((p) => garde(p, "classe"));
      const pastille = (cle, nom, n, css) => h("button", { type: "button", class: `gd-pastille${etat.classe === cle ? " actif" : ""}`, "aria-pressed": String(etat.classe === cle),
        "data-cle": cle, onclick: () => { etat.classe = etat.classe === cle || !cle ? "" : cle; adresse(); dessiner(); } },
        css ? h("span", { class: `gd-rond ${css}`, "aria-hidden": "true" }) : null, nom, h("b", {}, n));
      // Les pastilles sont redessinées : celle qui avait le focus le garde (clavier)
      const focus = pastilles.contains(document.activeElement) ? document.activeElement.getAttribute("data-cle") : null;
      fill(pastilles, pastille("", "Toutes", avant.length, null),
        classes.map((c) => pastille(c, c === "inconnue" ? "Inconnue" : CLASSES[c], avant.filter((p) => (CLASSES[p.classe] ? p.classe : "inconnue") === c).length, c === "inconnue" ? "c-inconnue" : `c-${c}`)));
      if (focus != null) { const b = [...pastilles.children].find((x) => x.getAttribute("data-cle") === focus); if (b) b.focus(); }
      fill(compte, vus.length === tous.length ? pl(tous.length, "membre") : `${vus.length} sur ${pl(tous.length, "membre")}`);
      // 1051 (Melvin, 09/12) : les persos de banque (« Banque » dans le nom ou le surnom) en bas, à part
      const banque = vus.filter(estBanque), autres = vus.filter((p) => !estBanque(p));
      fill(liste, vus.length ? [autres.map(lignePerso), banque.length ? h("li", { class: "gd-roster-sep" }, "Persos de banque", h("b", {}, banque.length)) : null,
        banque.map(lignePerso)] : h("li", { class: "gd-roster-vide" }, h("p", {}, "Aucun membre ne correspond."),
        h("button", { type: "button", class: "btn ghost", onclick: () => { etat.q = ""; etat.classe = ""; champ.value = ""; adresse(); dessiner(); champ.focus(); } }, "Tout afficher")));
    }
    champ.addEventListener("input", () => { etat.q = champ.value; adresse(); dessiner(); });
    champ.addEventListener("keydown", (e) => { if (e.key === "Escape" && champ.value) { e.preventDefault(); champ.value = ""; etat.q = ""; adresse(); dessiner(); } });
    dessiner();
    vue.append(h("div", { class: "stack" }, h("section", { class: "frame gd-roster-cadre" },
      h("div", { class: "gd-roster-outils" }, champ, compte), pastilles, tris, liste)));
  }
  // Un membre : nom à la couleur de sa classe et surnom, niveau, race et classe, rang, niveau d'objet, puis ses métiers partagés et sa fiche officielle
  function lignePerso(p) {
    const officielle = adresseOfficielle(p.armurerie);
    const m = p.partage;
    const chiffre = (n, mot, cls) => h("span", { class: `gd-perso-chiffre ${cls}` }, n != null ? h("b", {}, n) : h("b", { class: "muted" }, "—"), h("small", {}, mot));
    return h("li", { class: "gd-perso" },
      h("div", { class: "gd-perso-id" }, h("a", { class: `gd-perso-nom ${classeCss(p)}`, href: lienMembre(p) }, p.nom), p.surnom ? h("span", { class: "gd-perso-surnom" }, p.surnom) : null),
      chiffre(p.niveau, "niveau", "gd-perso-niv"),
      h("div", { class: "gd-perso-race" }, h("span", {}, p.race || (p.horsArmurerie ? "Pas encore dans l'armurerie" : "—")), h("small", {}, nomClasse(p.classe))),
      h("div", { class: "gd-perso-rang" }, nomRang(p.rang) ? h("span", { class: `gd-rang-badge${Number(p.rang) === 0 ? " chef" : ""}` }, nomRang(p.rang)) : null),
      chiffre(p.ilvl, "niv. d'objet", "gd-perso-ilvl"),
      h("div", { class: "gd-perso-liens" },
        m ? h("a", { class: "gd-badge-metiers", href: lienMembre(p), title: m.metiers.map((x) => `${nomMetier(x.cle)}${x.rang != null ? ` ${x.rang}/${x.max || "?"}` : ""}`).join(", ") || null },
          h("span", { class: "gd-badge-icones", "aria-hidden": "true" }, m.metiers.slice(0, 3).map((x) => icone(iconeMetier(x.cle), "xs"))), "Métiers partagés") : null,
        officielle ? lienOfficiel(officielle, p) : null));
  }
  const lienOfficiel = (href, p, cls = "gd-officielle") => h("a", { class: cls, href, target: "_blank", rel: "noopener", title: `La fiche de ${p.nom} sur l'armurerie officielle de Blizzard (nouvel onglet)` },
    "Fiche officielle", h("span", { class: "gd-ext", "aria-hidden": "true" }, " ↗"));

  // ---------------------------------------------------------------- Métiers : la rubrique
  function chercher(texte) {
    const q = plat(texte).trim();
    if (q.length < 2) return null;
    // Plusieurs mots, dans n'importe quel ordre : chacun doit se trouver quelque part (pour une recette : son nom, sa catégorie ou son métier)
    const mots = [...new Set(q.split(" "))];
    const ok = (e) => mots.every((w) => e.t.includes(w) || (e.autour != null && e.autour.includes(w)));
    // D'abord les noms qui portent tous les mots, puis ceux qui commencent par le premier, puis les plus courts
    const horsNom = (e) => mots.filter((w) => !e.t.includes(w)).length;
    const rang = (t) => (t.startsWith(mots[0]) ? 0 : t.includes(` ${mots[0]}`) ? 1 : 2);
    const tri = (a, b) => horsNom(a) - horsNom(b) || rang(a.t) - rang(b.t) || a.t.length - b.t.length || a.t.localeCompare(b.t, "fr");
    const S = IX.recherche;
    return { recettes: S.recettes.filter(ok).sort(tri), composants: S.composants.filter(ok).sort(tri), membres: S.membres.filter(ok).sort(tri), metiers: S.metiers.filter(ok).sort(tri),
      inconnues: inconnues().filter(ok).sort(tri) };
  }
  // 1055 (Melvin, 09/12) : une recette que personne ne connaît répond quand même, d'après le catalogue (toutes les recettes des métiers, lu à la
  // première recherche) ; une recette du même nom et du même métier qu'une recette connue n'y figure pas
  let CATALOGUE = null, CATALOGUE_P = null;
  const chargerCatalogue = () => (CATALOGUE_P = CATALOGUE_P || lire(FICHIERS.catalogue).then((c) => { CATALOGUE = c && c.recettes ? c : { recettes: {} }; }, () => { CATALOGUE = { recettes: {} }; }));
  function inconnues() {
    if (!CATALOGUE) return [];
    if (!IX.inconnues) {
      const vus = new Set(Object.entries(D.recettes).filter(([id, r]) => r && r.n && IX.quiSait.has(id)).map(([, r]) => `${plat(r.n)}\n${r.m}`));
      IX.inconnues = [];
      for (const [id, r] of Object.entries(CATALOGUE.recettes)) {
        const k = r && r.n ? `${plat(r.n)}\n${r.m}` : null;
        if (!k || IX.quiSait.has(id) || vus.has(k)) continue;
        vus.add(k);
        IX.inconnues.push({ id, r, t: plat(r.n), autour: plat(nomMetier(r.m)) });
      }
    }
    return IX.inconnues;
  }
  function groupe(titre, liste, rendu, limite) {
    if (!liste.length) return null;
    const corps = h("div", { class: "gd-groupe-corps" });
    const montrer = (n) => {
      fill(corps, liste.slice(0, n).map(rendu), liste.length > n
        ? h("button", { type: "button", class: "gd-plus", onclick: () => { montrer(liste.length); infobulles(); } }, `Voir les ${liste.length - n} autres`) : null);
    };
    montrer(limite);
    return h("section", { class: "gd-groupe" }, h("h3", { class: "gd-groupe-titre" }, titre, h("span", { class: "gd-compte" }, liste.length)), corps);
  }
  function resRecette({ id }) {
    const r = D.recettes[id], qui = IX.quiSait.get(id) || [], cat = IX.categorie.get(id);
    return lienRecette(id, [icone(r.i, "sm", r.k === "spell" ? null : r.q),
      h("span", { class: "gd-res-txt" }, h("span", { class: "gd-res-ligne" }, h("span", { class: `gd-res-nom q-${couleurNom(r)}` }, r.n), pastille(id)),
        h("span", { class: "gd-res-sous" }, [nomMetier(r.m), cat ? cat.nom : null].filter(Boolean).join(" · "))),
      h("span", { class: "gd-res-qui" }, qui.length ? nomsQui(qui) : "personne")], "gd-res");
  }
  function resComposant({ id }) {
    const c = D.composants[id], ids = IX.dansRecettes.get(id) || [];
    return h("div", { class: "gd-res gd-res-comp" }, lienWh("item", id, icone(c.i, "sm", c.q), "gd-res-ic"),
      h("span", { class: "gd-res-txt" }, lienWh("item", id, c.n, `gd-res-nom q-${qualite(c.q)}`),
        h("span", { class: "gd-res-sous" }, `Entre dans ${pl(ids.length, "recette")} de la guilde :`),
        h("span", { class: "gd-puces" }, ids.slice(0, 10).map((rid) => lienRecette(rid, [icone(D.recettes[rid].i, "xs"), D.recettes[rid].n], "gd-puce")),
          ids.length > 10 ? h("span", { class: "muted small" }, `et ${ids.length - 10} autres`) : null)));
  }
  function resMetier({ id }) {
    const L = IX.parMetier.get(id) || [];
    return h("a", { class: "gd-res", href: `#/metier/${encodeURIComponent(id)}` }, icone(iconeMetier(id), "sm"),
      h("span", { class: "gd-res-txt" }, h("span", { class: "gd-res-nom" }, nomMetier(id)), h("span", { class: "gd-res-sous" }, [pl(L.length, "membre"), idsDuMetier(id).length ? pl(idsDuMetier(id).length, "recette") : null].filter(Boolean).join(" · "))));
  }
  function resInconnue({ id, r }) {
    const [t, n] = whDe(r, id);
    return h("div", { class: "gd-res gd-res-inconnue" }, lienWh(t, n, icone(r.i, "sm", r.k === "spell" ? null : r.q), "gd-res-ic"),
      h("span", { class: "gd-res-txt" }, lienWh(t, n, r.n, `gd-res-nom q-${couleurNom(r)}`), h("span", { class: "gd-res-sous" }, nomMetier(r.m))),
      h("span", { class: "gd-res-qui" }, "personne"));
  }
  function dessinerResultats(el, texte) {
    el.dataset.q = texte;
    if (!CATALOGUE && plat(texte).trim().length >= 2) chargerCatalogue().then(() => { if (el.isConnected && el.dataset.q === texte) { dessinerResultats(el, texte); infobulles(); } });
    const R = chercher(texte);
    if (!R) {
      fill(el, texte.trim() ? h("p", { class: "gd-aide" }, "Encore une lettre…") : null);
      return;
    }
    const total = R.recettes.length + R.composants.length + R.membres.length + R.metiers.length + R.inconnues.length;
    if (!total) { fill(el, h("p", { class: "gd-aucun" }, `Personne dans la guilde ne connaît « ${texte.trim()} » pour l'instant.`)); return; }
    fill(el,
      groupe("Recettes", R.recettes, resRecette, 12),
      groupe("Personne dans la guilde", R.inconnues, resInconnue, 6),
      groupe("Composants", R.composants, resComposant, 5),
      groupe("Membres", R.membres, ({ m }) => ligneMembre(m), 8),
      groupe("Métiers", R.metiers, resMetier, 12));
  }
  function blocRecherche(q0) {
    const resultats = h("div", { class: "gd-resultats", "aria-live": "polite" });
    const champ = h("input", { type: "search", class: "gd-cherche", value: q0 || "", placeholder: "Une recette, un composant, un membre…", "aria-label": "Qui sait faire… ?",
      autocomplete: "off", spellcheck: "false", enterkeyhint: "search" });
    const maj = () => {
      const q = champ.value.trim();
      history.replaceState(null, "", q ? `#/metiers?q=${encodeURIComponent(q)}` : "#/metiers");
      dessinerResultats(resultats, champ.value);
      infobulles();
    };
    champ.addEventListener("input", maj);
    champ.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const a = resultats.querySelector('a[href^="#/"]');
        if (a) { e.preventDefault(); location.hash = a.getAttribute("href"); }
      } else if (e.key === "Escape" && champ.value) { e.preventDefault(); champ.value = ""; maj(); }
    });
    if (q0) dessinerResultats(resultats, q0);
    if (SURVOL) setTimeout(() => { try { champ.focus({ preventScroll: true }); } catch (e) { champ.focus(); } }, 0);
    return h("section", { class: "frame titre gd-recherche" }, h("h2", { class: "frame-title" }, "Qui sait faire… ?"),
      champ, D ? h("div", { class: "gd-empl-tete" }, h("span", { class: "gd-empl-titre" }, "Ou par emplacement"), rangeeEmplacements(null)) : null, resultats);
  }
  // L'encart de l'addon des métiers : son nom, sa version, le lien vers sa page
  function encartAddon() {
    const A = infoAddon();
    return A ? h("a", { class: "gd-encart", href: lienAddon(A.id) }, icone(A.icone, "sm"), h("b", {}, A.version ? `${A.nom} ${A.version}` : A.nom), h("span", {}, A.curseforge ? "· Installer" : "· Télécharger")) : null;
  }
  const ICONE_ENVOI = "inv_letter_15";
  const encartEnvoi = () => (CFG.service ? h("a", { class: "gd-encart", href: "#/metiers/envoyer" }, icone(ICONE_ENVOI, "sm"), h("b", {}, "Envoyer mes métiers"), h("span", {}, "· Ton code")) : null);
  // Le carnet des métiers vide ou illisible : ce qu'il faut faire
  function carnetVide() {
    const texte = ERREUR === "fichier"
      ? "Le navigateur refuse de lire les données depuis un fichier de ton disque : ouvre le site par son adresse web."
      : ERREUR === "lecture"
        ? "Les métiers de la guilde n'ont pas pu être lus. Réessaie dans un instant."
        : `Aucun membre n'a encore partagé ses métiers. Installe l'addon ${nomAddonMetiers()} et ouvre une fois chacun de tes métiers en jeu : le carnet se remplira à la prochaine mise à jour du site.`;
    return h("div", { class: "stack" }, cadre("Le carnet est encore vide", h("div", { class: "gd-vide" }, h("p", {}, texte),
      h("div", { class: "gd-docs" }, h("a", { class: "btn", href: lienAddon(ADDON_METIERS) }, (infoAddon() || {}).curseforge ? "Installer l'addon" : "Télécharger l'addon"),
        CFG.service ? h("a", { class: "btn ghost", href: "#/metiers/envoyer" }, "Envoyer mes métiers") : null))));
  }
  // 989 · Par emplacement : les pièces que la guilde sait fabriquer, puis ce qu'elle sait poser dessus (enchantements, renforts, lunettes…)
  const EMPLACEMENTS_GUILDE = [["tete", "Tête", "inv_helmet_47"], ["cou", "Cou", "inv_jewelry_amulet_07"], ["epaules", "Épaules", "inv_shoulder_23"],
    ["dos", "Dos", "inv_misc_cape_02"], ["torse", "Torse", "inv_chest_chain_09"], ["poignets", "Poignets", "inv_bracer_07"], ["mains", "Mains", "inv_gauntlets_05"],
    ["taille", "Taille", "inv_belt_06"], ["jambes", "Jambes", "inv_pants_06"], ["pieds", "Pieds", "inv_boots_05"], ["bijou", "Bijou", "inv_misc_enggizmos_02"],
    ["armes", "Armes", "inv_weapon_shortblade_05"], ["main-gauche", "Main gauche", "inv_shield_22"], ["distance", "Distance / relique", "inv_wand_07"],
    ["sacs", "Sacs", "inv_misc_bag_10_red"]];
  const SLOT_EMPLACEMENT = { Head: "tete", Neck: "cou", Shoulder: "epaules", Back: "dos", Cloak: "dos", Chest: "torse", Robe: "torse", Wrist: "poignets", Hands: "mains",
    Waist: "taille", Legs: "jambes", Feet: "pieds", Trinket: "bijou", "Main Hand": "armes", "One-Hand": "armes", "Two-Hand": "armes", Ranged: "distance", Thrown: "distance",
    Ammo: "distance", "Off Hand": "main-gauche", "Held In Off-hand": "main-gauche", Shield: "main-gauche", Relic: "distance", Bag: "sacs" };
  // Sans emplacement relevé : la catégorie de la fenêtre de métier (sans accents ni majuscules) ; les huiles et les pierres, temporaires, n'y sont pas
  const CATEGORIE_EMPLACEMENT = [[/^enchantements de torse/, ["torse"]], [/^enchantements de brassards/, ["poignets"]], [/^enchantements de gants/, ["mains"]],
    [/^enchantements de bottes/, ["pieds"]], [/^enchantements d.arme/, ["armes"]], [/^enchantements (de bouclier|d.objet en main gauche)/, ["main-gauche"]],
    [/^enchantements d.amulette/, ["cou"]], [/^enchantements de cape/, ["dos"]], [/^lunettes de visee/, ["distance"]], [/^renforts d.armure/, ["torse", "mains", "jambes", "pieds"]],
    [/^(sacs|carquois|gibernes)/, ["sacs"]], [/^(casques|chaperons|couvre-chefs)/, ["tete"]], [/^(espauliers|spallieres)/, ["epaules"]], [/^capes/, ["dos"]],
    [/^(corselets|robes)/, ["torse"]], [/^brassards/, ["poignets"]], [/^(gantelets|gants)/, ["mains"]], [/^ceintures/, ["taille"]], [/^(garde-jambes|jambieres)/, ["jambes"]],
    [/^(bottes|chaussures)/, ["pieds"]]];
  // Ce qui se pose sur une pièce, à part des pièces elles-mêmes, un bloc par genre sous les pièces :
  // [clé, titre du bloc, singulier, pluriel, test sur la catégorie de la fenêtre de métier ou sur le nom (sans accents)]
  const POSES = [
    ["enchant", "Enchantements", "enchantement", "enchantements", (c) => /^enchantements/.test(c)],
    ["renfort", "Renforts d'armure", "renfort d'armure", "renforts d'armure", (c) => /^renforts d.armure/.test(c)],
    ["lunette", "Lunettes de visée", "lunette de visée", "lunettes de visée", (c) => /^lunettes de visee/.test(c)],
    ["pointe", "Pointes de bouclier", "pointe de bouclier", "pointes de bouclier", (c, n) => /^pointe de bouclier/.test(n)],
    ["eperon", "Éperons", "paire d'éperons", "paires d'éperons", (c, n) => /^eperons/.test(n)],
    ["attache", "Contrepoids et dragonnes", "accessoire d'arme", "accessoires d'arme", (c, n) => /^(contrepoids|dragonne)/.test(n)]];
  // Les accessoires de forge rangés dans « Divers » : leur emplacement d'après leur nom
  const NOM_EMPLACEMENT = [[/^pointe de bouclier/, ["main-gauche"]], [/^eperons/, ["pieds"]], [/^(contrepoids|dragonne)/, ["armes"]]];
  function genrePose(id) {
    const c = plat((IX.categorie.get(id) || {}).nom), n = plat((D.recettes[id] || {}).n);
    const g = POSES.find((p) => p[4](c, n));
    return g ? g[0] : null;
  }
  // Le type d'une pièce (r.ty, d'après le client) : la rangée de choix d'un emplacement, et la ligne de chaque pièce ; [clé, pluriel, singulier]
  const TYPES_PIECE = [["tissu", "Tissu"], ["cuir", "Cuir"], ["mailles", "Mailles"], ["plaques", "Plaques"],
    ["epee", "Épées", "Épée"], ["hache", "Haches", "Hache"], ["masse", "Masses", "Masse"], ["dague", "Dagues", "Dague"], ["pugilat", "Armes de pugilat", "Arme de pugilat"],
    ["baton", "Bâtons", "Bâton"], ["hast", "Armes d'hast", "Arme d'hast"], ["bouclier", "Boucliers", "Bouclier"], ["tenu", "Tenues en main", "Tenu en main gauche"],
    ["baguette", "Baguettes", "Baguette"], ["arc", "Arcs", "Arc"], ["fusil", "Fusils", "Fusil"], ["arbalete", "Arbalètes", "Arbalète"], ["jet", "Armes de jet", "Arme de jet"],
    ["fleches", "Flèches"], ["balles", "Balles"], ["libram", "Librams", "Libram"], ["idole", "Idoles", "Idole"], ["totem", "Totems", "Totem"]];
  const TYPE_PIECE = new Map(TYPES_PIECE.map(([k, p, s]) => [k, { p, s: s || p }]));
  const MAINS = { "One-Hand": "à une main", "Main Hand": "à une main", "Two-Hand": "à deux mains" };
  function typePiece(id) {
    const r = D.recettes[id];
    if (!r || r.k === "spell") return null;
    return TYPE_PIECE.has(r.ty) ? r.ty : r.slot === "Held In Off-hand" ? "tenu" : null;
  }
  // « Tissu », « Épée à deux mains », « Baguette »
  function nomType(id) {
    const t = typePiece(id);
    if (!t) return null;
    const m = ["epee", "hache", "masse"].includes(t) ? MAINS[D.recettes[id].slot] : null;
    return m ? `${TYPE_PIECE.get(t).s} ${m}` : TYPE_PIECE.get(t).s;
  }
  function emplacementsDe(id) {
    const r = D.recettes[id];
    if (!r) return [];
    if (r.k !== "spell" && SLOT_EMPLACEMENT[r.slot]) return [SLOT_EMPLACEMENT[r.slot]];
    const c = plat((IX.categorie.get(id) || {}).nom), n = plat(r.n);
    const x = CATEGORIE_EMPLACEMENT.find(([re]) => re.test(c)) || NOM_EMPLACEMENT.find(([re]) => re.test(n));
    return x ? x[1] : [];
  }
  function indexEmplacements() {
    if (IX.emplacements) return IX.emplacements;
    IX.emplacements = new Map();
    IX.typesEmpl = new Map();  // emplacement -> types de ses pièces
    for (const id of IX.quiSait.keys()) for (const e of emplacementsDe(id)) {
      pousser(IX.emplacements, e, id);
      const t = typePiece(id);
      if (t) (IX.typesEmpl.get(e) || IX.typesEmpl.set(e, new Set()).get(e)).add(t);
    }
    return IX.emplacements;
  }
  // La rangée des emplacements où la guilde sait faire quelque chose (sous « Qui sait faire… ? » et en tête de la page)
  function rangeeEmplacements(actif, type) {
    const ix = indexEmplacements();
    const L = EMPLACEMENTS_GUILDE.filter(([cle]) => ix.has(cle));
    const garde = (cle) => (type && (IX.typesEmpl.get(cle) || new Set()).has(type) ? `/${type}` : "");
    return L.length ? h("nav", { class: "gd-empl", "aria-label": "Par emplacement" }, L.map(([cle, nom, ic]) => h("a", {
      class: `gd-empl-lien${cle === actif ? " actif" : ""}`, href: `#/metiers/emplacement/${cle}${garde(cle)}`, "aria-current": cle === actif ? "page" : null, title: pl(ix.get(cle).length, "recette") },
      icone(ic, "sm"), h("span", {}, nom)))) : null;
  }
  // Une ligne : la recette, ce qu'elle donne (stats ou effet), qui sait la faire
  function statsCourtes(r) {
    if (r.k === "spell" || !r.st) return r.e || "";
    return STATS.filter(([k]) => r.st[k] != null).map(([k, f]) => f(r.st[k]).replace(/^Équipé : /, "")).join(", ");
  }
  function resEmplacement(id) {
    const r = D.recettes[id], qui = IX.quiSait.get(id) || [], cat = IX.categorie.get(id);
    const ty = nomType(id);
    const sous = [ty, nomMetier(r.m), cat && r.k !== "spell" && !ty ? cat.nom : null, r.req ? `niveau ${r.req}` : null].filter(Boolean).join(" · ");
    const effet = statsCourtes(r);
    return lienRecette(id, [icone(r.i, "sm", r.k === "spell" ? null : r.q),
      h("span", { class: "gd-res-txt" }, h("span", { class: "gd-res-ligne" }, h("span", { class: `gd-res-nom q-${couleurNom(r)}` }, r.n), pastille(id)),
        effet ? h("span", { class: "gd-res-effet" }, effet) : null, h("span", { class: "gd-res-sous" }, sous)),
      h("span", { class: "gd-res-qui" }, nomsQui(qui))], "gd-res");
  }
  function pageEmplacement(cle, type) {
    const ix = indexEmplacements();
    const def = EMPLACEMENTS_GUILDE.find(([c]) => c === cle) || EMPLACEMENTS_GUILDE.find(([c]) => ix.has(c));
    const titre = "Par emplacement";
    setTitre(def ? `${def[1]} · ${titre}` : titre);
    if (!def || !ix.has(def[0])) {
      vue.append(filMetiers(h("span", {}, titre)), cadre(titre, h("div", { class: "gd-vide" }, h("p", {}, "La guilde ne sait encore rien fabriquer pour cet emplacement."),
        h("a", { class: "btn", href: "#/metiers" }, "Retour aux métiers"))));
      return;
    }
    const ids = ix.get(def[0]);
    const parNiveau = (a, b) => (D.recettes[b].req || 0) - (D.recettes[a].req || 0) || (D.recettes[b].ilvl || 0) - (D.recettes[a].ilvl || 0) || (D.recettes[b].s || 0) - (D.recettes[a].s || 0)
      || D.recettes[a].n.localeCompare(D.recettes[b].n, "fr");
    const genres = POSES.map(([k, titre, s, p]) => ({ titre, s, p, L: ids.filter((id) => genrePose(id) === k).sort(parNiveau) })).filter((g) => g.L.length);
    const pose = new Set(genres.flatMap((g) => g.L));
    const tous = ids.filter((id) => !pose.has(id)).sort(parNiveau);
    // Le type (tissu, cuir… ; épée, baguette… ; libram…) : un choix seulement quand l'emplacement en a au moins deux
    const deType = (k) => tous.filter((id) => typePiece(id) === k);
    const types = TYPES_PIECE.map(([k]) => k).filter((k) => deType(k).length);
    const choix = types.length > 1 && types.includes(type) ? type : null;
    const pieces = choix ? deType(choix) : tous;
    if (choix) setTitre(`${def[1]} · ${TYPE_PIECE.get(choix).p} · ${titre}`);
    const lienType = (k, nom, ic, n) => h("a", { class: `gd-empl-lien${k === choix ? " actif" : ""}`, href: `#/metiers/emplacement/${def[0]}${k ? `/${k}` : ""}`,
      "aria-current": k === choix ? "page" : null }, icone(ic, "sm"), h("span", {}, nom), h("span", { class: "gd-empl-n" }, n));
    const rangeeTypes = types.length > 1 ? h("nav", { class: "gd-empl gd-types", "aria-label": "Par type" }, lienType(null, "Tout", def[2], tous.length),
      types.map((k) => { const L = deType(k); return lienType(k, TYPE_PIECE.get(k).p, D.recettes[L[0]].i, L.length); })) : null;
    const blocPieces = pieces.length ? cadre(`${choix ? TYPE_PIECE.get(choix).p : "Les pièces"} (${pieces.length})`, h("div", { class: "gd-res-liste" }, pieces.map(resEmplacement))) : null;
    const blocsPose = genres.map((g) => cadre(`${g.titre} (${g.L.length})`, h("div", { class: "gd-res-liste" }, g.L.map(resEmplacement))));
    vue.append(filMetiers(h("a", { href: "#/metiers/emplacement" }, titre), choix ? h("a", { href: `#/metiers/emplacement/${def[0]}` }, def[1]) : h("span", {}, def[1]),
      choix ? h("span", {}, TYPE_PIECE.get(choix).p) : null),
      h("section", { class: "frame gd-entete" }, h("div", { class: "gd-tete-metier" }, icone(def[2], "xl"),
        h("div", {}, h("h1", {}, choix ? `${def[1]} · ${TYPE_PIECE.get(choix).p}` : def[1]),
          h("p", {}, [pieces.length ? pl(pieces.length, "pièce") : null, ...genres.map((g) => pl(g.L.length, g.s, g.p))].filter(Boolean).join(" · ")))),
        rangeeEmplacements(def[0], choix || (TYPE_PIECE.has(type) ? type : null)), rangeeTypes),
      h("div", { class: "stack" }, blocPieces, ...blocsPose));
  }

  // Les recettes à recharge de la guilde (étoffe lunaire, transmutations…) : qui peut les lancer aujourd'hui, les prêtes d'abord
  function blocRecharges() {
    const L = [];
    for (const [id, r] of Object.entries(D.recettes)) {
      if (!r || !r.cd) continue;
      const qui = (IX.quiSait.get(id) || []).map(({ m, x }) => ({ m, x, st: etatRecharge(m, id), sait: !!(m.recharges && typeof m.recharges === "object") }));
      if (!qui.length) continue;
      qui.sort((a, b) => a.st.reste - b.st.reste || parRang(a, b));
      L.push({ id, r, qui, pretes: qui.filter((e) => e.st.pret).length });
    }
    if (!L.length) return null;
    L.sort((a, b) => (b.pretes > 0) - (a.pretes > 0) || a.qui[0].st.reste - b.qui[0].st.reste || a.r.n.localeCompare(b.r.n, "fr"));
    // Melvin (20/11) : un titre court, rien dessous. Melvin (09/12) : une recette par ligne, ses noms en face ; au-delà de trois, les deux premiers
    // (les prêtes d'abord) et « +N », qui montre les autres à leur suite (un clic sur la ligne aussi). Melvin (27/12) : une fois les noms affichés,
    // « +N » n'a plus de sens, le bouton passe au bout de la rangée et dit « Réduire »
    const etat = ({ st, sait }) => (st.pret ? "prête" : sait ? st.texte.replace(/^Prête dans /, "dans ") : "pas relevée");
    const classeQui = (e) => `gd-recharge${e.st.pret ? " pret" : e.sait ? "" : " inconnue"}`;
    const pastilleQui = (e, id) => {
      const txt = document.createTextNode(` · ${etat(e)}`);
      const el = h("a", { class: classeQui(e), href: lienMembre(e.m, e.x.cle, id), title: e.st.titre }, h("span", { class: classeCss(e.m) }, e.m.nom), txt);
      return vivant(el, () => { e.st = etatRecharge(e.m, id); el.className = classeQui(e); el.title = e.st.titre; txt.nodeValue = ` · ${etat(e)}`; });
    };
    let n = 0;
    return cadre("Liste des CD",
      h("div", { class: "gd-rch" }, L.map(({ id, r, qui }) => {
        const vus = qui.length > 3 ? qui.slice(0, 2) : qui, autres = qui.slice(vus.length);
        const ligne = h("div", { class: "gd-rch-ligne" },
          lienRecette(id, [icone(r.i, "sm", r.k === "spell" ? null : r.q), h("span", { class: `gd-res-nom q-${couleurNom(r)}` }, r.n),
            h("span", { class: "gd-res-sous" }, `${nomMetier(r.m)} · recharge de ${dureeRecharge(r.cd)}`)], "gd-rch-recette"),
          h("div", { class: "gd-rch-qui" }, vus.map((e) => pastilleQui(e, id))));
        if (!autres.length) return ligne;
        const cle = `gd-rch-plus-${++n}`;
        const suite = autres.map((e) => pastilleQui(e, id));
        for (const el of suite) el.hidden = true;
        // Au survol de « +N », une bulle avec les autres et leur état ; au clic (et au doigt), ils suivent les deux premiers
        const classeB = (e) => `gd-rch-b${e.st.pret ? " pret" : e.sait ? "" : " inconnue"}`;
        const bulle = h("span", { class: "gd-rch-bulle", "aria-hidden": "true" }, autres.map((e) => {
          const et = h("span", { class: "gd-rch-b-etat" }, etat(e));
          const el = h("span", { class: classeB(e) }, h("span", { class: classeCss(e.m) }, e.m.nom), et);
          return vivant(el, () => { e.st = etatRecharge(e.m, id); el.className = classeB(e); et.textContent = etat(e); });
        }));
        const mot = document.createTextNode("");
        const bouton = h("button", { type: "button", class: "gd-rch-n", "aria-expanded": "false", "aria-controls": cle },
          mot, h("span", { class: "gd-rch-fleche", "aria-hidden": "true" }, "▾"), bulle);
        let ouverte = false;
        const peindreBouton = () => {
          mot.nodeValue = ouverte ? "Réduire" : `+${autres.length}`;
          bouton.setAttribute("aria-expanded", String(ouverte));
          bouton.classList.toggle("pret", !ouverte && autres.some((e) => etatRecharge(e.m, id).pret));
          bouton.setAttribute("aria-label", ouverte ? "Réduire" : `${pl(autres.length, "autre")} : ${autres.map((e) => `${e.m.nom}, ${etat({ ...e, st: etatRecharge(e.m, id) })}`).join(" ; ")}`);
        };
        peindreBouton();
        vivant(bouton, peindreBouton);
        const basculer = () => { ouverte = !ouverte; for (const el of suite) el.hidden = !ouverte; ligne.classList.toggle("ouverte", ouverte); peindreBouton(); };
        bouton.addEventListener("click", basculer);
        ligne.classList.add("a-plus");
        ligne.addEventListener("click", (ev) => { if (!ev.target.closest("a, button")) basculer(); });
        const rangee = ligne.querySelector(".gd-rch-qui");
        rangee.id = cle;
        rangee.append(...suite, bouton);
        return ligne;
      })));
  }
  function pageMetiers(q, voir) {
    const titre = rubrique("metiers").titre;
    setTitre(titre);
    if (!D) { vue.append(fil(h("span", {}, titre)), enteteRubrique("metiers", rubrique("metiers").desc, encartAddon(), encartEnvoi()), carnetVide()); return; }
    const nouveautes = blocNouveautes("Les dernières nouveautés");
    const nRec = IX.recherche.recettes.length;
    const resume = [pl(D.membres.length, "membre"), `${nRec} recette${nRec > 1 ? "s" : ""} connue${nRec > 1 ? "s" : ""}`, D.maj && quand(D.maj) ? `mis à jour ${quand(D.maj)}` : null].filter(Boolean).join(", ");
    const metiers = listeMetiers();
    const tries = [...D.membres].sort((a, b) => ((dateDe(b.vu || b.maj) || 0) - (dateDe(a.vu || a.maj) || 0)) || a.nom.localeCompare(b.nom, "fr"));
    const liste = h("div", { class: "gd-membres" });
    const montrer = (n) => fill(liste, tries.slice(0, n).map(ligneMembre),
      tries.length > n ? h("button", { type: "button", class: "gd-plus", onclick: () => montrer(tries.length) }, `Voir les ${tries.length} membres`) : null);
    montrer(8);
    vue.append(fil(h("span", {}, titre)),
      enteteRubrique("metiers", majuscule(resume), encartAddon(), encartEnvoi()),
      h("div", { class: "stack" },
        blocRecherche(q),
        blocRecharges(),
        metiers.length ? cadre("Les métiers de la guilde", h("div", { class: "gd-tuiles" }, metiers.map((cle) => {
          const L = IX.parMetier.get(cle) || [];
          const nR = idsDuMetier(cle).length;
          return h("a", { class: "gd-tuile", href: `#/metier/${encodeURIComponent(cle)}`, },
            icone(iconeMetier(cle), "lg"), h("span", { class: "gd-tuile-nom" }, nomMetier(cle)),
            h("span", { class: "gd-tuile-info" }, [pl(L.length, "membre"), nR ? pl(nR, "recette") : null].filter(Boolean).join(" · ")));
        }))) : null,
        nouveautes,
        cadre("Derniers membres vus", liste)));
    // « Tout voir » de l'accueil (#/metiers?voir=nouveautes) : la page s'ouvre sur les nouveautés
    if (voir) setTimeout(() => nouveautes.scrollIntoView({ block: "start" }), 0);
  }

  // Les dernières nouveautés des métiers (data/guilde.json > historique, le plus récent en tête), en groupes :
  // les recettes d'un même membre, d'un même métier et d'un même jour sur une ligne ; une arrivée sur la sienne
  function groupesHistorique() {
    if (!D) return [];
    const G = [], parCle = new Map();
    const L = D.historique.map((e, i) => ({ e, i })).sort((a, b) => String(b.e.date || "").localeCompare(String(a.e.date || "")) || a.i - b.i);
    for (const { e } of L) {
      const jour = /^\d{4}-\d{2}-\d{2}/.test(String(e.date || "")) ? String(e.date).slice(0, 10) : null;
      if (e.type === "arrivee") { G.push({ type: "arrivee", jour, qui: e.qui }); continue; }
      const id = e.r != null ? String(e.r) : null;
      // Une recette de bas niveau (compétence requise sous site.json > nouveautes.competenceMin) n'est une nouveauté que si elle est propre
      // à Forever (fv, à partir de nouveautes.foreverMin : pas les babioles de départ). 1052 (Melvin, 09/12) : plus de passe-droit pour les
      // recettes de nos listes BiS, le site ne juge pas ce qui est meilleur
      const rc = id ? D.recettes[id] : null;
      if (id && !rc) continue;  // une recette que le carnet ne sait pas nommer n'est pas une nouveauté lisible
      if (rc && rc.s != null && rc.s < CFG.nouveautesMin && !(rc.fv && rc.s >= CFG.nouveautesForeverMin)) continue;
      const m = e.m || (id && D.recettes[id] ? D.recettes[id].m : null);
      const cle = `${jour}\n${e.qui}\n${m}`;
      let g = parCle.get(cle);
      if (!g) { g = { type: "recette", jour, qui: e.qui, m, recettes: [] }; parCle.set(cle, g); G.push(g); }
      if (!id || !g.recettes.some((x) => x.id === id)) g.recettes.push({ id, neuf: e.neuf === true });
    }
    // Les recettes nouvelles pour la guilde d'abord : elles restent visibles quand la ligne se replie sur trois
    for (const g of G) if (g.recettes) g.recettes.sort((a, b) => b.neuf - a.neuf);
    return G;
  }
  // « aujourd'hui », « hier », « il y a 3 jours » (jours de Paris) ; au-delà d'un mois, « le 3 octobre »
  function ilYa(jour) {
    if (!jour) return "";
    const n = Math.round((Date.parse(`${fJour.format(new Date())}T00:00:00Z`) - Date.parse(`${jour}T00:00:00Z`)) / 864e5);
    return n === 0 ? "aujourd'hui" : n === 1 ? "hier" : n > 1 && n <= 30 ? `il y a ${n} jours` : quandJour(jour) || "";
  }
  const fDateComplete = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const dateComplete = (jour) => (jour ? majuscule(jourFr(fDateComplete, new Date(`${jour}T12:00:00Z`))) : null);
  // Un nom de l'historique : le membre qui partage ses métiers, sinon celui de l'armurerie s'il n'y en a qu'un de ce nom
  function membreDe(nom) {
    const m = D && D.membres.find((x) => x.nom === nom);
    if (m) return m;
    const L = R ? R.membres.filter((p) => p.nom === nom) : [];
    return L.length === 1 ? L[0] : null;
  }
  // Les nouveautés en lignes simples (20/11, Melvin : « max 5 lignes, et pas par personnage ») : une recette par ligne (icône, nom, métier,
  // qui l'a apprise, « Nouveau » si personne ne la savait), une arrivée « X partage maintenant ses métiers » ; la même recette apprise le même
  // jour par deux membres tient sur une ligne. Chaque jour, une ligne par membre d'abord (un nouveau venu et ses 40 recettes ne remplissent pas
  // tout), puis les nouvelles pour la guilde, puis les plus hautes.
  function lignesNouveautes() {
    const L = [], parCle = new Map();
    for (const g of groupesHistorique()) {
      if (g.type === "arrivee") { L.push({ type: "arrivee", jour: g.jour, qui: [g.qui] }); continue; }
      for (const r of g.recettes) {
        if (!r.id || !D.recettes[r.id]) continue;
        const cle = `${g.jour}\n${r.id}`;
        const x = parCle.get(cle);
        if (x) { if (!x.qui.includes(g.qui)) x.qui.push(g.qui); x.neuf = x.neuf || r.neuf; continue; }
        const l = { type: "recette", jour: g.jour, id: r.id, m: g.m, qui: [g.qui], neuf: r.neuf };
        parCle.set(cle, l);
        L.push(l);
      }
    }
    const niveau = (l) => (l.type === "recette" ? D.recettes[l.id].s || 0 : 0);
    const avant = (a, b) => (b.type === "arrivee") - (a.type === "arrivee") || b.neuf - a.neuf || niveau(b) - niveau(a);
    // le rang de chaque ligne parmi celles de son membre, le même jour
    const parMembre = new Map();
    for (const l of L) {
      const k = `${l.jour}\n${l.qui[0]}`;
      if (!parMembre.has(k)) parMembre.set(k, []);
      parMembre.get(k).push(l);
    }
    for (const lignes of parMembre.values()) lignes.sort(avant).forEach((l, i) => { l.rang = i; });
    return L.sort((a, b) => String(b.jour || "").localeCompare(String(a.jour || "")) || a.rang - b.rang || avant(a, b));
  }
  function ligneNouveaute(l) {
    const date = h("time", { class: "gd-nv-date", datetime: l.jour, title: dateComplete(l.jour) }, ilYa(l.jour));
    const nomQui = (nom) => {
      const x = membreDe(nom);
      return x ? h("a", { class: `gd-nv-qui ${classeCss(x)}`, href: lienMembre(x) }, nom) : h("b", { class: "gd-nv-qui" }, nom);
    };
    const qui = l.qui.flatMap((n, i) => [i ? (i === l.qui.length - 1 ? " et " : ", ") : null, nomQui(n)]);
    if (l.type === "arrivee") {
      const x = membreDe(l.qui[0]);
      const ic = x && Array.isArray(x.metiers) && x.metiers.length ? iconeMetier(x.metiers[0].cle) : "inv_misc_book_11";
      return h("li", { class: "gd-nv arrivee" }, h("span", { class: "gd-nv-texte" }, icone(ic, "xs"), " ", qui, " partage maintenant ses métiers"), date);
    }
    const r = D.recettes[l.id];
    return h("li", { class: `gd-nv${l.neuf ? " neuf" : ""}` },
      h("span", { class: "gd-nv-texte" },
        lienRecette(l.id, [icone(r.i, "xs", r.k === "spell" ? null : r.q), h("span", {}, r.n)], `gd-nv-rec q-${couleurNom(r)}`),
        h("span", { class: "gd-nv-sous" }, ` · ${nomMetier(l.m || r.m)} · `), qui,
        l.neuf ? h("span", { class: "gd-nv-neuf", title: "Personne dans la guilde ne la connaissait" }, "Nouveau") : null),
      date);
  }
  // Le bloc : les max dernières lignes, rien de plus (20/11, Melvin : « 5, 6 lignes, et après ça s'efface petit à petit, pas d'historique ») ;
  // vide, une phrase (le bloc reste, pour qu'on sache qu'il existe)
  const NOUVEAUTES_MAX = 6;
  function blocNouveautes(titre) {
    const L = lignesNouveautes().slice(0, NOUVEAUTES_MAX);
    const bloc = cadre(titre, L.length ? h("ul", { class: "gd-nv-liste" }, L.map(ligneNouveaute))
      : h("p", { class: "gd-histo-vide" }, "Les nouvelles recettes apprises par les membres apparaîtront ici."));
    bloc.classList.add("gd-nouveautes-metiers");
    return bloc;
  }

  // ---------------------------------------------------------------- Une recette
  function pageRecette(id) {
    id = String(id || "");
    const r = D.recettes[id];
    if (!r) {
      setTitre("Recette inconnue");
      vue.append(filMetiers(), cadre("Recette inconnue", h("div", { class: "gd-vide" }, h("p", {}, "Personne dans la guilde ne connaît cette recette, ou elle n'est pas encore dans le carnet."),
        h("a", { class: "btn", href: "#/metiers" }, "Chercher une recette"))));
      return;
    }
    setTitre(r.n);
    const cat = IX.categorie.get(id);
    const qui = [...(IX.quiSait.get(id) || [])];
    if (r.cd) qui.sort((a, b) => etatRecharge(a.m, id).reste - etatRecharge(b.m, id).reste || parRang(a, b));
    vue.append(
      filMetiers(h("a", { href: `#/metier/${encodeURIComponent(r.m)}` }, nomMetier(r.m)), cat ? h("span", {}, cat.nom) : null),
      h("div", { class: "lv-fenetre lv-seule" },
        h("div", { class: "lv-entete" }, h("span", { class: "lv-portrait" }, icone(iconeMetier(r.m), "lg")),
          h("div", { class: "lv-entete-txt" }, h("a", { class: "lv-titre-nom", href: `#/metier/${encodeURIComponent(r.m)}` }, cat ? `${nomMetier(r.m)} · ${cat.nom}` : nomMetier(r.m)))),
        h("div", { class: "lv-corps" }, h("div", { class: "lv-droite" }, detailRecette(id, { titre: "h1" })))),
      h("div", { class: "stack", style: { marginTop: "34px" } }, cadre(qui.length ? `Qui sait la faire (${qui.length})` : "Qui sait la faire",
        qui.length ? h("div", { class: "gd-membres" }, qui.map(({ m, x }) => {
          const st = r.cd ? etatRecharge(m, id) : null;
          return h("a", { class: "gd-qui", href: lienMembre(m, x.cle, id) },
            h("span", { class: "gd-qui-id" }, h("span", { class: `gd-membre-nom ${classeCss(m)}` }, m.nom), h("span", { class: "gd-membre-sous" }, identite(m))),
            pastilleSpe(m, x.cle), barreRang(x, `${nomMetier(x.cle)} : ${x.rang == null ? "?" : x.rang}/${x.max || "?"}`),
            st ? pastilleRecharge(m, id) : null,
            h("span", { class: "gd-membre-vu" }, vu(m)));
        })) : h("p", { class: "muted center" }, "Plus personne ne la connaît dans le carnet."))));
  }

  // ---------------------------------------------------------------- Un membre : son profil (l'armurerie), puis sa fenêtre de métier, comme en jeu
  // La clé de l'adresse (lier) ; sinon la même sans accents ni casse ; sinon un nom seul que plusieurs membres portent : le premier, les autres en lien
  function trouverMembre(cle) {
    const k = plat(cle);
    const f = FICHES.has(cle) ? cle : [...FICHES.keys()].find((c) => plat(c) === k);
    if (f) return FICHES.get(f);
    const L = listeRoster().filter((p) => plat(p.nom) === k).sort(parRangPerso);
    if (!L.length) return null;
    const x = L.find((p) => p.partage) || L[0];
    return { p: x.horsArmurerie ? null : x, m: x.partage || null };
  }
  // ---------------------------------------------------------------- L'équipement d'un membre (data/equipement.json, robot des Membres)
  // 1044 (Melvin, 09/12) : une chemise ou un tabard absents ne prennent pas de case
  const EQ_GAUCHE = ["HEAD", "NECK", "SHOULDER", "BACK", "CHEST", "SHIRT", "TABARD", "WRIST"];
  const EQ_DROITE = ["HANDS", "WAIST", "LEGS", "FEET", "FINGER_1", "FINGER_2", "TRINKET_1", "TRINKET_2"];
  const EQ_ARMES = ["MAIN_HAND", "OFF_HAND", "RANGED"];
  const FACULTATIFS = new Set(["SHIRT", "TABARD"]);
  const EQ_NOMS = { HEAD: "Tête", NECK: "Cou", SHOULDER: "Épaules", BACK: "Dos", CHEST: "Torse", SHIRT: "Chemise", TABARD: "Tabard", WRIST: "Poignets",
    HANDS: "Mains", WAIST: "Taille", LEGS: "Jambes", FEET: "Pieds", FINGER_1: "Doigt", FINGER_2: "Doigt", TRINKET_1: "Bijou", TRINKET_2: "Bijou",
    MAIN_HAND: "Main droite", OFF_HAND: "Main gauche", RANGED: "À distance" };
  let EQUIPEMENT = null;
  const chargerEquipement = () => (EQUIPEMENT = EQUIPEMENT || lire("data/equipement.json").catch(() => null));
  // La spé telle que l'armurerie la nomme (equipement.json > persos[...].spe, l'arbre qui a le plus de points), en français. Melvin (09/12) :
  // plus aucun jugement des pièces (BiS, « n° k », « sans enchantement ») : le site montre ce que les membres portent, sans dire ce qui serait mieux.
  const NOMS_SPES = { arms: "Armes", fury: "Fureur", protection: "Protection", holy: "Sacré", retribution: "Vindicte", "beast-mastery": "Maîtrise des bêtes",
    marksmanship: "Précision", survival: "Survie", assassination: "Assassinat", combat: "Combat", subtlety: "Finesse", discipline: "Discipline", shadow: "Ombre",
    elemental: "Élémentaire", enhancement: "Amélioration", restoration: "Restauration", arcane: "Arcanes", fire: "Feu", frost: "Givre", affliction: "Affliction",
    demonology: "Démonologie", destruction: "Destruction", balance: "Équilibre", "feral-combat": "Combat farouche",
    "elemental-combat": "Élémentaire", "shadow-magic": "Ombre", "fire-magic": "Feu", "frost-magic": "Givre", "arcane-magic": "Arcanes" };  // les noms de l'armurerie (14/12)
  // La clé d'un perso dans equipement.json : son adresse sur l'armurerie (« levieuxpala-titøu »)
  const adresseDe = (p) => p.adresse || (p.armurerie ? decodeURIComponent(String(p.armurerie).split("/").pop() || "") : null);

  // ---------------------------------------------------------------- L'armurerie d'un membre (14/12)
  // Melvin (14/12) : « remonter la même chose que l'armurerie officielle, sans copier-coller, on garde notre identité ». Ce que montre la fiche
  // officielle (personnage, talents, métiers, collections, JcJ, réputation), à la façon du site, en onglets. Données : data/equipement.json >
  // persos[adresse] (pièces, niveau d'objet, spé, fiche) et data/fiches/<persos[adresse].fiche>.json, écrits par le robot des Membres (relus toutes les 2 h).
  const ONGLETS_AR = [["personnage", "Personnage"], ["talents", "Talents"], ["collections", "Collections"], ["jcj", "JcJ"], ["reputation", "Réputation"]];
  const FICHES_AR = new Map();
  const chargerFiche = (cle) => {
    if (!cle || !/^[0-9a-f]{6,40}$/.test(cle)) return Promise.resolve(null);
    if (!FICHES_AR.has(cle)) FICHES_AR.set(cle, lire(`data/fiches/${cle}.json`).catch(() => null));
    return FICHES_AR.get(cle);
  };
  const RENDER = "https://render.worldofwarcraft.com";
  const regionOk = (rg) => (/^[a-z]{2}$/.test(rg || "") ? rg : "eu");
  const srcRendu = (rg, r, sorte) => (/^\d+(\/\d+){1,2}$/.test(r || "") ? `${RENDER}/forever-${regionOk(rg)}/character/${r}-${sorte}` : null);
  const srcPnj = (rg, id) => `${RENDER}/forever-${regionOk(rg)}/npcs/zoom/creature-display-${Number(id)}.jpg`;
  function imgIcone(rg, n, taille, q) {
    if (!Number.isFinite(Number(n)) || !n) return icone(null, taille, q);
    return h("img", { class: `icon ${taille}${q ? ` qb-${qualite(q)}` : ""}`, src: `${RENDER}/forever-${regionOk(rg)}/icons/56/${Number(n)}.jpg`, alt: "", loading: "lazy",
      decoding: "async", onerror() { this.replaceWith(icone(null, taille, q)); } });
  }
  const nb = (v) => (typeof v === "number" ? v.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) : String(v));
  // Les huit valeurs que l'armurerie officielle montre sous le perso, sans les buffs (fiche.carac, dans son ordre). Melvin (14/12) : nos autres chiffres
  // (puissance des sorts, régénération, dégâts…) ne disaient pas ce que le jeu montre, « même avec et sans les buffs » : retirés
  const CARAC = { HEALTH: "Vie", MANA: "Mana", ENERGY: "Énergie", RAGE: "Rage", FOCUS: "Focalisation", STRENGTH: "Force", INTELLECT: "Intelligence",
    AGILITY: "Agilité", STAMINA: "Endurance", CRITICALSTRIKE: "Coup critique", SPIRIT: "Esprit" };
  // une fiche relue avant le 14/12 (fiche.stats) : ce qu'elle a de ces huit valeurs, en attendant le passage suivant du robot
  const CARAC_AVANT = [["vie", "HEALTH"], ["mana", "MANA"], ["for", "STRENGTH"], ["int", "INTELLECT"], ["agi", "AGILITY"], ["end", "STAMINA"], ["crit", "CRITICALSTRIKE"]];
  function caracDe(f) {
    if (f && Array.isArray(f.carac)) return f.carac.filter(([e, v]) => CARAC[e] && typeof v === "number");
    const st = (f && f.stats) || {};
    return CARAC_AVANT.filter(([k]) => typeof st[k] === "number" && !(k === "mana" && !st[k])).map(([k, e]) => [e, st[k]]);
  }
  // L'humeur d'une réputation, aux couleurs du site
  const HUMEURS = { HATED: "hai", HOSTILE: "hostile", UNFRIENDLY: "inamical", NEUTRAL: "neutre", FRIENDLY: "amical", HONORED: "honore", REVERED: "revere", EXALTED: "exalte" };

  function caseAr(x, slot, rg, cote) {
    if (!x) return h("div", { class: `ar-case ${cote} vide` }, h("span", { class: "ar-ic ar-trou", "aria-hidden": "true" }), h("div", { class: "ar-txt" }, h("span", { class: "ar-sous" }, EQ_NOMS[slot] || slot)));
    const q = qualite(x.q);
    // Melvin (14/12) : « que tout reste aligné, pour tous les membres », puis « qu'aucun enchantement ne soit coupé » : rien n'est coupé, un texte long
    // passe à la ligne, et la case d'en face grandit avec elle (guilde.css, rangées partagées) ; sous le perso, la place de chaque ligne est gardée
    const ench = (x.e || []).filter(Boolean).join(" · ");
    const arme = cote === "arme";
    return h("div", { class: `ar-case ${cote}` },
      lienWh("item", x.id, imgIcone(rg, x.i, "lg", q), "ar-ic"),
      h("div", { class: "ar-txt" },
        lienWh("item", x.id, x.n || `Objet ${x.id}`, `ar-nom q-${q}`),
        ench || arme ? h("span", { class: "ar-ench" }, ench) : null,
        x.l || arme ? h("span", { class: "ar-sous" }, x.l ? `Niveau d'objet ${x.l}` : "") : null));
  }
  // Le rendu officiel (1 600 × 1 200, fond transparent) dans une figure carrée. Melvin (14/12 : un elfe de la nuit coupé, « que ça ne se reproduise
  // sur aucun membre ») : la même fenêtre pour tous (de 15 à 88 % de la hauteur, sur 9 rendus de toutes les races le perso tient entre 25 et 83 %),
  // les pieds au même sol, une même échelle ; agrandie seulement si le perso mesuré par le robot (fiche.cadre, arme comprise) en dépasse
  const RATIO_RENDU = 1600 / 1200, RATIO_FIGURE = 1, MARGE_RENDU = 0.03;
  function fenetreRendu(c) {
    const ok = Array.isArray(c) && c.length === 4 && c.every((v) => Number.isFinite(v)) && c[2] > c[0] && c[3] > c[1];
    let haut = 0.15, bas = 0.88;
    const cx = ok ? (c[0] + c[2]) / 2 : 0.5;
    if (ok) { haut = Math.min(haut, c[1] - MARGE_RENDU); bas = Math.max(bas, c[3] + MARGE_RENDU); }
    let v = bas - haut;
    // la largeur montrée = v × RATIO_FIGURE / RATIO_RENDU de celle de l'image
    if (ok) {
      const large = (Math.max(cx - c[0], c[2] - cx) + MARGE_RENDU) * 2 * RATIO_RENDU / RATIO_FIGURE;
      if (large > v) { haut -= large - v; v = large; }
    }
    const pieds = ok ? c[3] : 0.815;
    return { v, haut, cx, sol: (pieds - haut) / v };
  }
  function figureRendu(src, cadre) {
    const { v, haut, cx, sol } = fenetreRendu(cadre);
    const largeur = RATIO_RENDU / (RATIO_FIGURE * v);  // largeur de l'image / largeur de la figure
    return h("div", { class: "ar-figure", style: `--sol: ${sol.toFixed(4)}` },
      h("img", { class: "ar-rendu", src, alt: "", decoding: "async",
        style: { width: `${(largeur * 100).toFixed(2)}%`, left: `${((0.5 - cx * largeur) * 100).toFixed(2)}%`, top: `${(-haut / v * 100).toFixed(2)}%` },
        onerror() { const x = this.closest(".ar-perso"); if (x) x.classList.add("sans-rendu"); const fig = this.closest(".ar-figure"); if (fig) fig.remove(); } }));
  }
  function panneauPersonnage(e, f, rg) {
    const niveaux = new Map(((e && e.pieces) || []).filter((x) => x.l).map((x) => [x.id, x.l]));
    const pieces = ((e && e.pieces) || (f && f.pieces) || []).map((x) => (x.l || !niveaux.has(x.id) ? x : { ...x, l: niveaux.get(x.id) }));
    if (!pieces.length) return h("p", { class: "ar-vide" }, "Pas encore relu.");
    const par = new Map(pieces.map((x) => [x.s, x]));
    const places = (L) => L.filter((s) => par.get(s) || !FACULTATIFS.has(s));
    const col = (L, cote) => h("div", { class: `ar-col ${cote}` }, places(L).map((s) => caseAr(par.get(s), s, rg, cote)));
    const rangs = Math.max(places(EQ_GAUCHE).length, places(EQ_DROITE).length);
    const rendu = f ? srcRendu(rg, f.rendu, "main-raw.png") : null;
    const carac = caracDe(f);
    return [
      // sans rendu (fiche pas encore relue, image refusée) : les deux colonnes, les armes dessous
      h("div", { class: `ar-perso${rendu ? "" : " sans-rendu"}`, style: `--rangs: ${rangs}` },
        col(EQ_GAUCHE, "gauche"),
        h("div", { class: "ar-scene" },
          rendu ? figureRendu(rendu, f.cadre) : null,
          h("div", { class: "ar-armes" }, EQ_ARMES.filter((s) => par.get(s)).map((s) => caseAr(par.get(s), s, rg, "arme")))),
        col(EQ_DROITE, "droite")),
      carac.length ? h("section", { class: "ar-carac" },
        h("div", { class: "ar-carac-liste" }, carac.map(([en, v]) => h("div", { class: "ar-carac-case" },
          h("b", {}, en === "CRITICALSTRIKE" ? `${Math.round(v)} %` : nb(v)), h("span", {}, CARAC[en]))))) : null,
    ];
  }
  function panneauTalents(f, rg) {
    const arbres = (f && f.talents) || [];
    if (!arbres.length) return h("p", { class: "ar-vide" }, "Aucun talent.");
    return h("div", { class: "ar-talents" }, arbres.map((a) => h("section", { class: "ar-arbre" },
      h("header", { class: "ar-arbre-tete" }, imgIcone(rg, a.i, "md"), h("span", { class: "ar-arbre-nom" }, a.n), h("span", { class: "ar-arbre-pts" }, String(a.pts))),
      h("div", { class: "ar-arbre-liste" }, (a.t || []).map(([id, nom, rang, ic, desc]) => h("div", { class: "ar-talent", title: desc || null },
        imgIcone(rg, ic, "md"), h("div", { class: "ar-talent-txt" }, h("span", { class: "ar-talent-nom" }, nom), h("span", { class: "ar-talent-rang" }, `Rang ${rang}`),
          desc ? h("span", { class: "ar-talent-desc" }, desc) : null)))))));
  }
  // Les métiers en tête de la fiche (Melvin, 14/12 : « connaître les métiers du personnage c'était bien, puis en dessous son armurerie ») : le niveau
  // de chaque métier d'après l'armurerie et ses recharges. Un métier (ou une recette) mène à sa page pour ce membre
  // (#/membre/<clé>/<métier>[/<recette>], sa fenêtre de recettes) : la fiche n'en montre plus aucune d'office (Melvin, 14/12)
  function metiersDuProfil(o, f) {
    const { m, tousMetiers, artisanat } = o;
    const barres = ((f && f.metiers) || []).map(([cle, pts, max]) => {
      const fen = m && artisanat.some((a) => a.cle === cle);
      const href = fen ? lienMembre(m, cle) : METIERS[cle] ? `#/metier/${encodeURIComponent(cle)}` : null;
      return h(href ? "a" : "div", { class: `ar-metier${href ? " lien" : ""}`, href }, icone(iconeMetier(cle), "md"),
        h("span", { class: "ar-metier-nom" }, METIERS[cle] ? nomMetier(cle) : String(cle)), barreRang({ rang: pts, max }));
    });
    const resume = [];
    if (barres.length) resume.push(h("div", { class: "ar-metiers" }, barres));
    if (!m) {
      resume.push(h("p", { class: "gd-pas-partage" }, ERREUR === "lecture" || ERREUR === "fichier" ? "Les métiers de la guilde n'ont pas pu être lus pour l'instant."
        : ["Recettes pas encore partagées : ", h("a", { href: lienAddon(ADDON_METIERS) }, `l'addon ${nomAddonMetiers()} ›`)]));
    } else {
      resume.push(metiersDuMembre(m, tousMetiers, artisanat, barres.length > 0));
      if (!artisanat.length) resume.push(h("p", { class: "ar-vide" }, "Aucune recette relevée pour l'instant."));
    }
    return h("div", { class: "ar-hero-metiers" }, resume);
  }
  function panneauCollections(f, rg, qui, sousVoulu) {
    const mascottes = (f && f.mascottes) || { total: 0, L: [] }, montures = (f && f.montures) || { total: 0, L: [] };
    let sous = sousVoulu === "montures" ? "montures" : "mascottes";
    let cherche = "";
    const grille = h("div", { class: "ar-collec" });
    const compte = h("span", { class: "ar-collec-compte" });
    const champ = h("input", { type: "search", class: "ar-collec-cherche", placeholder: "Nom", "aria-label": "Chercher dans la collection", autocomplete: "off", spellcheck: "false",
      oninput: (ev) => { cherche = plat(ev.target.value).trim(); dessiner(); } });
    const boutons = {};
    const dessiner = () => {
      const col = sous === "montures" ? montures : mascottes;
      const L = (col.L || []).filter((x) => !cherche || plat(x[1]).includes(cherche)).sort((a, b) => String(a[1]).localeCompare(String(b[1]), "fr"));
      for (const [k, b] of Object.entries(boutons)) b.classList.toggle("actif", k === sous);
      fill(compte, `${(col.L || []).length} sur ${col.total || (col.L || []).length}`);
      fill(grille, L.length ? L.map((x) => {
        const [id, nom, q, rendu, niv, famille, ic] = sous === "montures" ? [x[0], x[1], "common", x[2]] : x;
        // sans image du jeu (Blizzard n'en a pas pour toutes) : l'icône de la mascotte, sinon un cadre vide
        const repli = () => h("span", { class: "ar-tuile-img repli" }, ic ? imgIcone(rg, ic, "lg", q) : null);
        return h("div", { class: "ar-tuile" },
          rendu ? h("img", { class: "ar-tuile-img", src: srcPnj(rg, rendu), alt: "", loading: "lazy", decoding: "async", onerror() { this.replaceWith(repli()); } }) : repli(),
          h("span", { class: `ar-tuile-nom${sous === "mascottes" ? ` q-${qualite(q)}` : ""}` }, nom),
          sous === "mascottes" ? h("span", { class: "ar-tuile-sous" }, [niv != null ? `Niveau ${niv}` : null, famille].filter(Boolean).join(" · ")) : null);
      }) : h("p", { class: "ar-vide" }, cherche ? "Rien à ce nom." : sous === "montures" ? "Aucune monture." : "Aucune mascotte."));
    };
    const onglet = (k, titre, n) => (boutons[k] = h("button", { type: "button", class: "lv-onglet", onclick: () => {
      sous = k; dessiner(); history.replaceState(null, "", lienMembre(qui, "collections", ...(k === "montures" ? ["montures"] : [])));
    } }, titre, h("i", { class: "ar-onglet-n" }, String(n))));
    const barre = h("div", { class: "ar-collec-barre" },
      h("div", { class: "lv-onglets" }, onglet("mascottes", "Mascottes", (mascottes.L || []).length), onglet("montures", "Montures", (montures.L || []).length)), compte, champ);
    dessiner();
    return [barre, grille];
  }
  function panneauJcj(f, titre) {
    const j = (f && f.jcj) || {};
    const bg = (j.bg || []).filter((b) => b[1]);
    const total = bg.reduce((s, b) => s + (b[1] || 0), 0), gagnes = bg.reduce((s, b) => s + (b[2] || 0), 0);
    const chiffre = (t, v) => h("div", { class: "gd-fait" }, h("dt", {}, t), h("dd", {}, v));
    return [
      h("dl", { class: "gd-faits ar-jcj-faits" }, chiffre("Rang", j.rang ? [String(j.rang), titre ? h("span", { class: "ar-jcj-titre" }, ` ${titre}`) : null] : "Aucun"),
        chiffre("Victoires honorables", nb(j.vh || 0)), total ? chiffre("Champs de bataille", `${gagnes} sur ${total} gagnés`) : null),
      bg.length ? h("table", { class: "ar-table" },
        h("thead", {}, h("tr", {}, ["Champ de bataille", "Parties", "Victoires", "Défaites", ""].map((t) => h("th", {}, t)))),
        h("tbody", {}, bg.map(([nom, parties, vic]) => {
          const p100 = parties ? Math.round((vic / parties) * 100) : 0;
          return h("tr", {}, h("td", {}, nom), h("td", {}, String(parties)), h("td", {}, String(vic)), h("td", {}, String(parties - vic)),
            h("td", { class: "ar-jauge-td" }, h("span", { class: "ar-jauge" }, h("span", { style: { width: `${p100}%` } })), h("span", { class: "ar-jauge-txt" }, `${p100} %`)));
        }))) : h("p", { class: "ar-vide" }, "Aucune partie en champ de bataille."),
    ];
  }
  function panneauReputation(f) {
    const G = (f && f.reputs) || [];
    if (!G.length) return h("p", { class: "ar-vide" }, "Aucune réputation.");
    return h("div", { class: "ar-reps" }, G.map(([groupe, L]) => h("section", { class: "ar-rep-groupe" }, h("p", { class: "ar-stats-titre" }, groupe),
      (L || []).map(([nom, humeur, rang, v, max]) => {
        const p100 = max ? Math.max(0, Math.min(100, (v / max) * 100)) : 100;
        return h("div", { class: `ar-rep h-${HUMEURS[humeur] || "neutre"}` }, h("span", { class: "ar-rep-nom" }, nom), h("span", { class: "ar-rep-rang" }, rang || ""),
          h("span", { class: "ar-rep-barre" }, h("span", { style: { width: `${p100}%` } })), h("span", { class: "ar-rep-val" }, max ? `${nb(v)} / ${nb(max)}` : ""));
      }))));
  }
  function profilArmurerie(o) {
    const { p, m, officielle, vuLe, params } = o;
    const qui = p || m;
    const armurerie = !!(p && p.armurerie);
    const zone = h("div", { class: "ar-zone" }, h("section", { class: "frame ar-hero" }, h("div", { class: "ar-hero-id" }, h("h1", { class: classeCss(qui) }, qui.nom))));
    chargerEquipement().then(async (E) => {
      const rg = E && E.region;
      const e = armurerie && E && E.persos ? E.persos[adresseDe(p)] : null;
      const f = e && e.fiche ? await chargerFiche(e.fiche) : null;
      if (!zone.isConnected) return; // la page a changé entre-temps
      const spe = NOMS_SPES[(e && e.spe) || ""] || null;
      const titre = f && typeof f.titre === "string" && f.titre.includes("{name}") ? f.titre.replace("{name}", "").replace(/^[\s,]+|[\s,]+$/g, "") || null : null;
      const avatar = f ? srcRendu(rg, f.rendu, "avatar.jpg") : null;
      const fait = (t, v) => (v != null && v !== "" ? h("div", { class: "gd-fait" }, h("dt", {}, t), h("dd", {}, v)) : null);
      // deux heures (16/12, Melvin : « comment ça se fait que l'armurerie l'ait vu à 13h19 ? ») : celle où Blizzard a mis l'armurerie à jour (à la
      // déconnexion du perso) et celle où le site l'a relue (toutes les 30 min)
      const majLe = f && f.maj ? quand(new Date(f.maj * 1000).toISOString()) : null;
      const luLe = e && e.lu ? quand(new Date(e.lu * 1000).toISOString()) : null;
      const metiers = metiersDuProfil(o, f);
      const hero = h("section", { class: "frame ar-hero" },
        avatar ? h("img", { class: `ar-avatar b-${qui.classe}`, src: avatar, alt: "", decoding: "async", onerror() { this.remove(); } }) : null,
        h("div", { class: "ar-hero-id" },
          titre ? h("p", { class: "ar-titre" }, titre) : null,
          h("h1", { class: classeCss(qui) }, qui.nom, p && p.surnom ? h("span", { class: "ar-surnom" }, ` ${p.surnom}`) : null),
          h("p", { class: "ar-ligne" }, (p ? [p.niveau ? `Niveau ${p.niveau}` : null, p.race, h("span", { class: classeCss(p) }, [nomClasse(p.classe), spe].filter(Boolean).join(" ")),
            nomRang(p.rang)] : [m.perso && m.perso.niveau ? `Niveau ${m.perso.niveau}` : null, CLASSES[m.classe] ? h("span", { class: classeCss(m) }, CLASSES[m.classe]) : null])
            .filter(Boolean).flatMap((x, i) => (i ? [h("span", { class: "ar-point", "aria-hidden": "true" }, "·"), x] : [x])))),
        h("div", { class: "ar-hero-droite" },
          h("dl", { class: "gd-faits" }, fait("Niveau d'objet", e && e.ilvl != null ? String(e.ilvl) : p && p.ilvl != null ? String(p.ilvl) : null),
            f && f.jcj && f.jcj.vh ? fait("Victoires honorables", nb(f.jcj.vh)) : null,
            f && f.mascottes ? fait("Mascottes", String((f.mascottes.L || []).length)) : null, f && f.montures ? fait("Montures", String((f.montures.L || []).length)) : null),
          h("div", { class: "ar-hero-liens" }, majLe ? h("span", { class: "ar-maj" }, `Armurerie mise à jour ${majLe}`) : null,
            luLe ? h("span", { class: "ar-maj" }, `Relue ${luLe}`) : null, vuLe ? h("span", { class: "ar-maj" }, `Addon ${vuLe}`) : null,
            officielle ? lienOfficiel(officielle, p, "btn ghost gd-officielle-btn") : !armurerie ? h("span", { class: "ar-maj" }, "Pas sur l'armurerie") : null)),
        metiers);
      // Les onglets qui ont quelque chose à montrer ; l'adresse choisit le premier ouvert (#/membre/<clé>/<onglet>)
      const dessins = {
        personnage: () => panneauPersonnage(e, f, rg),
        talents: f && (f.talents || []).length ? () => panneauTalents(f, rg) : null,
        collections: f && (f.mascottes || f.montures) ? () => panneauCollections(f, rg, qui, params[2]) : null,
        jcj: f && f.jcj ? () => panneauJcj(f, titre) : null,
        reputation: f && (f.reputs || []).length ? () => panneauReputation(f) : null,
      };
      const ids = ONGLETS_AR.map((x) => x[0]).filter((k) => dessins[k]);
      let actif = ids.includes(params[1]) ? params[1] : "personnage";
      const corps = h("div", { class: "ar-corps" });
      const panneaux = {};
      const boutons = {};
      const ouvrir = (k, ecrire) => {
        actif = k;
        for (const [id, b] of Object.entries(boutons)) { b.classList.toggle("actif", id === k); b.setAttribute("aria-selected", id === k ? "true" : "false"); }
        if (!panneaux[k]) { panneaux[k] = h("div", { class: `ar-panneau ar-p-${k}`, role: "tabpanel" }, dessins[k]()); corps.append(panneaux[k]); }
        for (const [id, el] of Object.entries(panneaux)) el.hidden = id !== k;
        if (ecrire) history.replaceState(null, "", k === "personnage" ? lienMembre(qui) : lienMembre(qui, k));
        infobulles();
      };
      const onglets = h("div", { class: "lv-onglets ar-onglets", role: "tablist" }, ids.map((k) => (boutons[k] = h("button", { type: "button", class: "lv-onglet", role: "tab",
        onclick: () => ouvrir(k, true) }, ONGLETS_AR.find((x) => x[0] === k)[1]))));
      if (!armurerie) { fill(zone, hero); infobulles(); return; }
      fill(zone, hero, h("section", { class: "frame ar-cadre" }, onglets, corps));
      ouvrir(actif, false);
    });
    return zone;
  }

  function pageMembre(params) {
    const cle = params[0] || "";
    const t = trouverMembre(cle);
    const filMembres = (...etapes) => fil(h("a", { href: "#/membres" }, rubrique("membres").titre), ...etapes);
    if (!t) {
      setTitre("Membre introuvable");
      vue.append(filMembres(), cadre("Membre introuvable", h("div", { class: "gd-vide" }, h("p", {}, `Personne du nom de « ${cle} » dans la guilde.`),
        h("a", { class: "btn", href: "#/membres" }, "Voir les membres"))));
      return;
    }
    const { p, m } = t;
    const qui = p || m;
    setTitre(qui.nom);
    const tousMetiers = m ? ordreMetiers(m.metiers) : [];
    const artisanat = tousMetiers.filter(avecRecettes);
    const officielle = p ? adresseOfficielle(p.armurerie) : null;
    const vuLe = m ? quand(m.vu || m.maj) : null;
    // 14/12 (Melvin : « quand on clique sur un métier, on arrive à sa page ») : #/membre/<clé>/<métier>[/<recette>] = la fenêtre de ce métier pour ce membre
    const metierVu = m && params[1] ? artisanat.find((a) => a.cle === params[1]) : null;
    if (metierVu) {
      setTitre(`${qui.nom} · ${nomMetier(metierVu.cle)}`);
      vue.append(filMembres(h("a", { href: lienMembre(qui) }, qui.nom), h("span", {}, nomMetier(metierVu.cle))),
        h("div", { class: "lv-page" }, fenetreMembre(m, artisanat, metierVu.cle, params[2])));
      return;
    }
    // 14/12 : la même fiche pour tous (Melvin : « que tout le monde ait la nouvelle vue ») : ses métiers, puis son armurerie en onglets quand il y
    // est ; un perso absent de l'armurerie (banque, bas niveau, addon seul) garde l'en-tête et ses métiers
    vue.append(filMembres(h("span", {}, qui.nom)), profilArmurerie({ p, m, tousMetiers, artisanat, officielle, vuLe, params }));
  }

  // Melvin (09/12) : tous les métiers d'un membre, les principaux puis les secondaires (Cuisine, Pêche, Secourisme) ; un métier qui a des recettes
  // mène à sa page pour ce membre (#/membre/<clé>/<métier>, sa fenêtre ; 14/12), les autres à la page du métier. Puis ses recharges (1056, tenues à jour).
  // Ses dernières recettes apprises (1057) ne s'y montrent plus (Melvin, 14/12 : « pas utile sur les fiches de membres »).
  const SECONDAIRES = new Set(["cooking", "fishing", "firstaid"]);
  const ordreMetiers = (L) => [...L].sort((a, b) => SECONDAIRES.has(a.cle) - SECONDAIRES.has(b.cle) || (b.rang ?? -1) - (a.rang ?? -1) || ORDRE.indexOf(a.cle) - ORDRE.indexOf(b.cle));
  function metiersDuMembre(m, tous, artisanat, sansMetiers) {
    const fenetreDe = (cle, id) => artisanat.find((a) => a.cle === cle && (!id || a.recettes.includes(id)));
    const metier = (x) => {
      const fen = artisanat.includes(x);
      return h("a", { class: "gd-autre", href: fen ? lienMembre(m, x.cle) : `#/metier/${encodeURIComponent(x.cle)}` },
        icone(iconeMetier(x.cle), "sm"), nomMetier(x.cle), h("i", {}, x.rang != null ? `${x.rang}/${x.max || "?"}` : "rang inconnu"));
    };
    // l'aperçu de l'objet (ou du sort) au survol, comme partout ailleurs (Melvin, 09/12)
    const recette = (id, cle, etat) => {
      const r = D.recettes[id], fen = fenetreDe(cle, id), [t, n] = whDe(r, id);
      return h("a", { class: "gd-autre", href: fen ? lienMembre(m, cle, id) : `#/recette/${encodeURIComponent(id)}`,
        "data-wowhead": SURVOL ? cleWh(t, n) : null },
        icone(r.i, "sm", r.k === "spell" ? null : r.q), r.n, etat);
    };
    // 1056 : ses recettes à recharge, les prêtes d'abord
    const sait = !!(m.recharges && typeof m.recharges === "object");
    const cds = tous.flatMap((x) => x.recettes.filter((id) => D.recettes[id] && D.recettes[id].cd).map((id) => ({ cle: x.cle, id })));
    cds.sort((a, b) => etatRecharge(m, a.id).reste - etatRecharge(m, b.id).reste || D.recettes[a.id].n.localeCompare(D.recettes[b.id].n, "fr"));
    const etatCd = (id) => {
      const el = h("i", {});
      const peindre = () => {
        const st = etatRecharge(m, id);
        el.className = st.pret ? "pret" : "";
        el.title = st.titre;
        el.textContent = st.pret ? "prête" : sait ? st.texte.replace(/^Prête dans /, "dans ") : "pas relevée";
      };
      peindre();
      return vivant(el, peindre);
    };
    const ligne = (titre, L) => (L.length ? h("div", { class: "gd-mt-ligne" }, h("span", { class: "gd-mt-titre" }, titre), h("div", { class: "gd-mt-liste" }, L)) : null);
    const blocs = [
      sansMetiers ? null : ligne("Métiers principaux", tous.filter((x) => !SECONDAIRES.has(x.cle)).map(metier)),
      sansMetiers ? null : ligne("Métiers secondaires", tous.filter((x) => SECONDAIRES.has(x.cle)).map(metier)),
      ligne("Recharges", cds.map(({ cle, id }) => recette(id, cle, etatCd(id)))),
    ].filter(Boolean);
    return blocs.length ? h("div", { class: "gd-mt" }, blocs) : null;
  }

  function fenetreMembre(m, artisanat, cleVoulue, idVoulu) {
    let x = artisanat.find((a) => a.cle === cleVoulue) || artisanat[0];
    let choisie = idVoulu && x.recettes.includes(String(idVoulu)) && D.recettes[String(idVoulu)] ? String(idVoulu) : null;
    let cherche = "";
    let premier = true;
    const replies = new Set();
    const fenetre = h("div", { class: "lv-fenetre" });
    const liste = h("div", { class: "lv-liste" });
    const droite = h("div", { class: "lv-droite" });
    const pied = h("div", { class: "lv-pied" });
    const champ = h("input", { type: "search", class: "lv-cherche", placeholder: "Recherche", "aria-label": "Chercher une recette", autocomplete: "off", spellcheck: "false",
      oninput: (e) => { cherche = e.target.value; const avant = choisie; dessinerListe(); if (choisie !== avant) { adresse(); dessinerDetail(); } } });
    const bouton = h("button", { type: "button", class: "lv-filtre" });
    const adresse = () => history.replaceState(null, "", lienMembre(m, x.cle, ...(choisie ? [choisie] : [])));

    // Les catégories de la fenêtre du jeu, avec seulement ce que le membre connaît (le reste en « Autres »)
    function groupes() {
      const sues = new Set(x.recettes), vues = new Set();
      const G = ((D.metiers[x.cle] || {}).categories || []).map((c) => ({ nom: c.nom || "Autres",
        ids: (c.recettes || []).map(String).filter((id) => sues.has(id) && D.recettes[id] && !vues.has(id) && vues.add(id)) })).filter((g) => g.ids.length);
      const reste = x.recettes.filter((id) => D.recettes[id] && !vues.has(id));
      if (reste.length) G.push({ nom: "Autres", ids: [...new Set(reste)] });
      return G;
    }
    // La couleur de difficulté, à la compétence du membre : orange, jaune, vert, gris
    const couleur = (r) => (!r.g || !r.j || x.rang == null ? "" : x.rang < r.j ? "orange" : x.rang < (r.j + r.g) / 2 ? "yellow" : x.rang < r.g ? "green" : "grey");

    function dessinerListe() {
      const G = groupes(), toutes = G.flatMap((g) => g.ids);
      const mots = plat(cherche).trim().split(" ").filter(Boolean);
      const garde = (id, g) => !mots.length || mots.every((w) => plat(D.recettes[id].n).includes(w) || plat(g.nom).includes(w));
      const visibles = G.map((g) => ({ ...g, ids: g.ids.filter((id) => garde(id, g)) })).filter((g) => g.ids.length);
      const montrees = visibles.flatMap((g) => g.ids);
      // La recette choisie reste tant qu'elle est montrée ; sinon la première montrée (une recherche sans résultat garde la dernière)
      if (!choisie || !montrees.includes(choisie)) choisie = montrees[0] || (toutes.includes(choisie) ? choisie : toutes[0]) || null;
      const defile = liste.scrollTop;
      const L = [];
      for (const g of visibles) {
        const fermee = replies.has(g.nom) && !mots.length;
        L.push(h("button", { type: "button", class: "lv-cat", "aria-expanded": String(!fermee),
          onclick: () => { if (replies.has(g.nom)) replies.delete(g.nom); else replies.add(g.nom); dessinerListe(); } },
          h("span", { class: "lv-cat-nom" }, g.nom), h("span", { class: "lv-plie", "aria-hidden": "true" })));
        if (fermee) continue;
        for (const id of g.ids) {
          const coul = couleur(D.recettes[id]);
          L.push(h("button", { type: "button", class: `lv-rec${coul ? ` qd-${coul}` : ""}${id === choisie ? " choisie" : ""}`, "aria-pressed": String(id === choisie),
            onclick: () => { choisie = id; adresse(); dessinerListe(); dessinerDetail(); if (ETROIT.matches) droite.scrollIntoView({ block: "nearest", behavior: "smooth" }); } },
            h("span", { class: "lv-rec-nom" }, D.recettes[id].n), pastille(id, m)));
        }
      }
      if (!visibles.length) L.push(h("p", { class: "lv-vide" }, "Aucune recette de ce nom."));
      fill(liste, L);
      liste.scrollTop = defile;
      const tout = G.length && G.every((g) => replies.has(g.nom));
      fill(bouton, tout ? "Tout déplier" : "Tout replier");
      bouton.onclick = () => { if (tout) replies.clear(); else for (const g of G) replies.add(g.nom); dessinerListe(); };
      const inconnues = x.recettes.filter((id) => !D.recettes[id]).length;
      const q = quand(m.maj);
      fill(pied, `${montrees.length} recette${montrees.length > 1 ? "s" : ""} montrée${montrees.length > 1 ? "s" : ""} sur les ${toutes.length} que ${m.nom} connaît`,
        inconnues ? ` (et ${inconnues} pas encore dans le carnet)` : null, q ? ` · relevées ${q}` : null);
    }
    function dessinerDetail() {
      fill(droite, choisie ? detailRecette(choisie, { membre: m, lienQui: true }) : h("div", { class: "lv-detail lv-vide" }, "Choisis une recette."));
      infobulles();
    }
    function dessiner() {
      fill(fenetre,
        // L'en-tête : le métier, sa barre de compétence (fine), puis un onglet par métier
        h("div", { class: "lv-entete" }, h("span", { class: "lv-portrait" }, icone(iconeMetier(x.cle), "lg")),
          h("div", { class: "lv-entete-txt" }, h("h2", { class: "lv-titre-nom" }, nomMetier(x.cle), spesDe(m, x.cle).length ? h("span", { class: "lv-titre-spe" }, spesDe(m, x.cle).join(" · ")) : null),
            x.rang != null ? h("div", { class: "lv-niveau" },
              h("span", { class: "lv-barre", role: "progressbar", "aria-label": `Compétence en ${nomMetier(x.cle)}`, "aria-valuemin": 0, "aria-valuemax": x.max || 300, "aria-valuenow": x.rang },
                h("span", { class: "lv-barre-plein", style: { width: `${Math.max(0, Math.min(100, (x.rang / (x.max || 300)) * 100))}%` } })),
              h("span", { class: "lv-barre-txt" }, h("b", {}, x.rang), ` / ${x.max || "?"}`)) : null),
          h("nav", { class: "lv-onglets", "aria-label": `Métiers de ${m.nom}` }, artisanat.map((a) => h("button", { type: "button", class: `lv-onglet${a === x ? " actif" : ""}`,
            "aria-pressed": String(a === x),
            onclick: () => { if (a === x) return; x = a; choisie = null; cherche = ""; champ.value = ""; replies.clear(); liste.scrollTop = 0; adresse(); dessiner(); } },
            icone(iconeMetier(a.cle), "sm"), h("span", { class: "lv-onglet-nom" }, nomMetier(a.cle)))))),
        h("div", { class: "lv-corps" }, h("div", { class: "lv-gauche" }, h("div", { class: "lv-outils" }, champ, bouton), liste), droite),
        pied);
      dessinerListe();
      dessinerDetail();
      if (premier) {
        premier = false;
        // La recette de l'adresse est amenée dans la liste, sans faire défiler la page
        requestAnimationFrame(() => {
          const el = liste.querySelector(".lv-rec.choisie");
          if (el && el.offsetTop > liste.clientHeight) liste.scrollTop = el.offsetTop - liste.clientHeight / 2;
        });
      }
    }
    dessiner();
    return fenetre;
  }

  // ---------------------------------------------------------------- Un métier
  function pageMetier(cle) {
    cle = String(cle || "");
    if (!listeMetiers().includes(cle)) {
      setTitre("Métier introuvable");
      vue.append(filMetiers(), cadre("Métier introuvable", h("div", { class: "gd-vide" }, h("p", {}, "Personne dans la guilde n'a ce métier pour l'instant."), h("a", { class: "btn", href: "#/metiers" }, "Tous les métiers"))));
      return;
    }
    setTitre(nomMetier(cle));
    const membres = IX.parMetier.get(cle) || [];
    const ids = idsDuMetier(cle);
    // Une recette n'apparaît que si au moins un membre la connaît
    const cats = ((D.metiers[cle] || {}).categories || []).map((c) => ({ nom: c.nom || "Autres",
      ids: [...new Set((c.recettes || []).map(String))].filter((id) => D.recettes[id] && (IX.quiSait.get(id) || []).length) })).filter((c) => c.ids.length);
    const replies = new Set();
    let filtre = "";
    const corps = h("div", {});
    function dessinerRecettes() {
      const mots = plat(filtre).trim().split(" ").filter(Boolean);
      const L = [];
      for (const c of cats) {
        const garde = c.ids.filter((id) => !mots.length || mots.every((w) => plat(D.recettes[id].n).includes(w) || plat(c.nom).includes(w)));
        if (!garde.length) continue;
        const fermee = replies.has(c.nom) && !mots.length;
        L.push(h("button", { type: "button", class: "lv-cat", "aria-expanded": String(!fermee), onclick: () => { if (replies.has(c.nom)) replies.delete(c.nom); else replies.add(c.nom); dessinerRecettes(); } },
          h("span", { class: "lv-cat-nom" }, c.nom), h("span", { class: "lv-cat-droite" }, h("span", { class: "gd-compte" }, garde.length), h("span", { class: "lv-plie", "aria-hidden": "true" }))));
        if (fermee) continue;
        // Chaque recette avec le nom de ceux qui l'ont (les patrons de tous les membres mis en commun)
        L.push(h("div", { class: "gd-cat-corps" }, garde.map((id) => {
          const r = D.recettes[id], qui = IX.quiSait.get(id) || [];
          return lienRecette(id, [icone(r.i, "sm", r.k === "spell" ? null : r.q),
            h("span", { class: "gd-res-txt" }, h("span", { class: "gd-res-ligne" }, h("span", { class: `gd-rec-nom q-${couleurNom(r)}` }, r.n), pastille(id)),
              r.cd ? h("span", { class: "gd-res-sous" }, `recharge ${dureeRecharge(r.cd)}`) : null),
            h("span", { class: "gd-res-qui", title: qui.length > 4 ? qui.map((e) => e.m.nom).join(", ") : null }, nomsQui(qui, 4))], "gd-rec");
        })));
      }
      if (!L.length) L.push(h("p", { class: "lv-vide" }, "Aucune recette de ce nom."));
      fill(corps, L);
      infobulles();
    }
    const blocRecettes = cats.length
      ? cadre(`Les recettes de la guilde (${ids.length})`, h("div", { class: "gd-filtre" }, h("input", { type: "search", class: "lv-cherche", placeholder: "Filtrer les recettes",
        "aria-label": "Filtrer les recettes", autocomplete: "off", spellcheck: "false", oninput: (e) => { filtre = e.target.value; dessinerRecettes(); } })), corps)
      : cadre("Les recettes", h("p", { class: "muted center" }, RECOLTE.has(cle) ? "Un métier de récolte : pas de recettes, seulement le rang de chacun."
        : "Aucune recette relevée dans ce métier pour l'instant : il suffit d'ouvrir sa fenêtre de métier en jeu, avec l'addon."));
    if (cats.length) dessinerRecettes();
    const blocMembres = cadre(`Qui l'a (${membres.length})`, h("div", { class: "gd-membres" }, membres.map(({ m, x }) => {
      const n = x.recettes.filter((id) => D.recettes[id]).length;
      return h("a", { class: "gd-qui", href: avecRecettes(x) ? lienMembre(m, x.cle) : lienMembre(m) },
        h("span", { class: "gd-qui-id" }, h("span", { class: `gd-membre-nom ${classeCss(m)}` }, m.nom), h("span", { class: "gd-membre-sous" }, [identite(m), vu(m)].filter(Boolean).join(" · "))),
        pastilleSpe(m, cle), barreRang(x), n ? h("span", { class: "gd-nbrec" }, pl(n, "recette")) : null);
    })));
    blocMembres.classList.add("gd-metier-membres");
    vue.append(filMetiers(h("span", {}, nomMetier(cle))),
      h("section", { class: "frame gd-entete" }, h("div", { class: "gd-tete-metier" }, icone(iconeMetier(cle), "xl"),
        h("div", {}, h("h1", {}, nomMetier(cle)), h("p", {}, [pl(membres.length, "membre"), ids.length ? `${ids.length} recette${ids.length > 1 ? "s" : ""} connue${ids.length > 1 ? "s" : ""} dans la guilde` : null].filter(Boolean).join(" · "))))),
      h("div", { class: "gd-metier" }, blocRecettes, blocMembres));
  }

  // ---------------------------------------------------------------- L'addon
  const versionNum = (v) => String(v || "").split(/[^\d]+/).filter(Boolean).map(Number);
  function compareVersions(a, b) {
    const x = versionNum(a), y = versionNum(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
  }
  const filAddons = (...etapes) => fil(h("a", { href: "#/addons" }, rubrique("addons").titre), ...etapes);
  // Le téléchargement d'un addon : le bouton, la version et sa date, une ligne
  function blocTelecharger(A, texte) {
    const date = A.version && A.maj ? dateLongue(A.maj) : null;
    if (A.curseforge) {
      return cadre("Installer", h("div", { class: "gd-telecharger" },
        h("a", { class: "btn gd-gros-bouton", href: A.installer || A.curseforge, target: "_blank", rel: "noopener" }, icone(A.icone, "md"), A.installer ? "Installer avec l'appli CurseForge" : "Installer avec CurseForge"),
        A.version ? h("p", { class: "gd-version" }, "Version ", h("b", {}, A.version), date ? ` · ${date}` : null) : null,
        h("ol", { class: "gd-etapes-cf" },
          A.installer ? h("li", {}, "Clique sur le bouton : ton navigateur propose d'ouvrir l'appli CurseForge, qui installe l'addon dans WoW Forever.")
            : h("li", {}, "Ouvre la page de l'addon sur CurseForge et clique sur ", h("b", {}, "Installer"), " : l'appli CurseForge l'ajoute à ton jeu (WoW Forever)."),
          h("li", {}, "Les mises à jour arrivent ensuite d'elles-mêmes dans l'appli, comme pour tes autres addons.")),
        h("p", { class: "gd-texte muted" }, A.installer ? ["Pas encore l'appli ? La page qui s'ouvre propose de la télécharger. Ou passe par ", h("a", { href: A.curseforge, target: "_blank", rel: "noopener" }, "la page de l'addon"), " pour télécharger le zip."] : null, texte ? ` ${texte}` : null)));
    }
    return cadre("Télécharger", h("div", { class: "gd-telecharger" },
      A.fichier ? h("a", { class: "btn gd-gros-bouton", href: A.fichier, download: "" }, icone(A.icone, "md"), "Télécharger l'addon")
        : h("p", { class: "muted" }, "Pas encore de fichier à télécharger."),
      A.version ? h("p", { class: "gd-version" }, "Version ", h("b", {}, A.version), date ? ` · ${date}` : null) : null,
      texte ? h("p", { class: "gd-texte muted" }, texte) : null));
  }
  // Les nouveautés d'un addon en frise, la plus récente en tête
  function blocNouveautesAddon(A) {
    const L = [...A.nouveautes].sort((a, b) => (dateDe(b.date) || 0) - (dateDe(a.date) || 0) || compareVersions(b.version, a.version));
    return L.length ? cadre("Nouveautés", h("ul", { class: "gd-nouveautes" }, L.map((n) => h("li", {},
      h("div", { class: "gd-nv-tete" }, n.version ? h("b", {}, `Version ${n.version}`) : null, dateLongue(n.date) ? h("span", { class: "gd-nv-date" }, dateLongue(n.date)) : null),
      n.texte ? h("p", {}, Array.isArray(n.texte) ? n.texte.join(" ") : String(n.texte)) : null)))) : null;
  }
  // #/addons : les addons de site.json en cartes
  // ---------------------------------------------------------------- Le règlement de la guilde (#/reglement[/<article>])
  // reglement.json, lu à la première visite : l'en-tête (intro, valeurs), puis un article à la fois, la liste des articles à gauche
  // (une rangée qui défile sur téléphone) ; un article choisi remplace le précédent sur place, l'adresse suit sans recharger la page
  let RG = null;
  // Le **gras** du texte : des <strong>, jamais de HTML
  const enGras = (s) => String(s || "").split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? h("strong", {}, x) : x)).filter((x) => x !== "");
  const numArticle = (a, k) => (a.fin ? "✦" : String(k + 1).padStart(2, "0"));
  function pageReglement(p) {
    const titre = rubrique("reglement").titre;
    setTitre(titre);
    const zone = h("div", { class: "rg" }, h("p", { class: "gd-chargement" }, "Ouverture du règlement…"));
    vue.append(fil(h("span", {}, titre)), zone);
    (RG ? Promise.resolve(RG) : lire(FICHIERS.reglement).then((d) => (RG = d)))
      .then((d) => { if (zone.isConnected) dessinerReglement(zone, d, p[0]); })
      .catch(() => { if (zone.isConnected) fill(zone, cadre(null, h("p", { class: "muted center" }, "Le règlement est introuvable pour l'instant."))); });
  }
  function dessinerReglement(zone, d, voulu) {
    const R = rubrique("reglement");
    const arts = (Array.isArray(d && d.articles) ? d.articles : []).filter((a) => a && texte(a.id) && texte(a.titre));
    const tous = d && d.fin && texte(d.fin.id) && texte(d.fin.titre) ? [...arts, { ...d.fin, fin: true }] : arts;
    if (!tous.length) throw new Error("vide");
    const valeurs = (Array.isArray(d.valeurs) ? d.valeurs : []).filter((v) => v && texte(v.nom));
    const tete = h("section", { class: "frame gd-entete rg-tete" },
      h("div", { class: "gd-tete-metier gd-tete-rubrique" }, R.icone ? icone(R.icone, "xl") : null,
        h("div", { class: "gd-tete-txt" }, h("h1", {}, R.titre), texte(d.sous) ? h("p", { class: "rg-sous" }, d.sous) : null)),
      texte(d.intro) ? h("p", { class: "rg-intro" }, enGras(d.intro)) : null,
      valeurs.length ? h("ul", { class: "rg-valeurs" }, valeurs.map((v) => h("li", {}, v.icone ? icone(v.icone, "sm") : null, v.nom))) : null);
    const boutons = tous.map((a, k) => h("button", { type: "button", class: `rg-onglet${a.fin ? " fin" : ""}`, role: "tab", "aria-selected": "false", onclick: () => choisir(k, true) },
      h("span", { class: "rg-num", "aria-hidden": "true" }, numArticle(a, k)), a.icone ? icone(a.icone, "sm") : null, h("span", { class: "rg-onglet-nom" }, a.court || a.titre)));
    const rail = h("nav", { class: "rg-rail", role: "tablist", "aria-label": "Articles du règlement" },
      boutons.map((b, k) => (tous[k].fin ? [h("span", { class: "rg-rail-sep", "aria-hidden": "true" }), b] : b)));
    const article = h("article", { class: "rg-article", role: "tabpanel", "aria-live": "polite" });
    const corps = h("section", { class: "frame rg-corps" }, rail, article);
    fill(zone, tete, corps);
    function choisir(k, clic) {
      const a = tous[k];
      boutons.forEach((b, j) => { b.classList.toggle("actif", j === k); b.setAttribute("aria-selected", j === k ? "true" : "false"); });
      // 19/12 (Melvin) : plus de boutons précédent / suivant sous l'article, la liste de gauche suffit
      fill(article, a.fin ? motDeLaFin(a) : articleReglement(a, k));
      // Sur téléphone, l'onglet choisi vient au milieu de la rangée (sans faire bouger la page)
      if (rail.scrollWidth > rail.clientWidth) {
        const b = boutons[k].getBoundingClientRect(), r = rail.getBoundingClientRect();
        rail.scrollTo({ left: rail.scrollLeft + b.left - r.left - (r.width - b.width) / 2, behavior: clic ? "smooth" : "auto" });
      }
      if (!clic) return;
      history.replaceState(null, "", `#/reglement/${encodeURIComponent(a.id)}`);
      // Un article choisi alors que la page est descendue : elle remonte à son début, sous le menu collant
      const menu = document.querySelector(".gd-menu"), collant = menu && getComputedStyle(menu).position === "sticky" ? menu.getBoundingClientRect().height : 0;
      const haut = (rail.scrollWidth > rail.clientWidth ? corps : article).getBoundingClientRect().top;
      if (haut < collant) window.scrollTo({ top: Math.max(0, window.scrollY + haut - collant - 14) });
    }
    choisir(Math.max(0, tous.findIndex((a) => a.id === voulu)), false);
  }
  function enteteArticle(a, k) {
    return h("header", { class: "rg-art-tete" }, h("span", { class: "rg-art-num", "aria-hidden": "true" }, numArticle(a, k)), a.icone ? icone(a.icone, "lg") : null,
      h("div", {}, h("p", { class: "rg-art-sur" }, a.fin ? "Pour finir" : `Article ${k + 1}`), h("h2", {}, a.titre)));
  }
  function articleReglement(a, k) {
    const B = (Array.isArray(a.blocs) ? a.blocs : []).filter((b) => b && b.type);
    // Deux listes qui se suivent (« ce qu'on attend », « ce qu'on évite ») se mettent côte à côte ; le reste prend toute la largeur
    const COLONNE = new Set(["oui", "non", "liste", "horaire"]);
    const demi = B.map(() => false);
    for (let i = 0; i < B.length - 1; i++) if (COLONNE.has(B[i].type) && COLONNE.has(B[i + 1].type)) { demi[i] = demi[i + 1] = true; i++; }
    return h("div", { class: "rg-art" }, enteteArticle(a, k),
      texte(a.accroche) ? h("p", { class: "rg-accroche" }, enGras(a.accroche)) : null,
      B.length ? h("div", { class: "rg-blocs" }, B.map((b, i) => blocReglement(b, demi[i]))) : null,
      texte(a.retenir) ? h("p", { class: "rg-retenir" }, enGras(a.retenir)) : null);
  }
  function blocReglement(b, demi) {
    const cls = (x) => `rg-bloc ${x}${demi ? "" : " plein"}`;
    const titre = texte(b.titre) ? h("h3", {}, b.titre) : null;
    const liste = (L) => h("ul", { class: "rg-liste" }, (Array.isArray(L) ? L : []).filter(texte).map((x) => h("li", {}, enGras(x))));
    if (b.type === "oui" || b.type === "non" || b.type === "liste") return h("div", { class: cls(`rg-${b.type}`) }, titre, liste(b.items));
    if (b.type === "texte") return h("p", { class: cls("rg-texte") }, enGras(b.texte));
    if (b.type === "pastilles") return h("div", { class: cls("rg-groupe") }, titre,
      h("ul", { class: "rg-pastilles" }, (Array.isArray(b.items) ? b.items : []).filter((x) => x && texte(x.texte))
        .map((x) => h("li", { class: `rg-pastille${x.icone ? " avec-icone" : ""}` }, x.icone ? icone(x.icone, "sm") : null, h("span", {}, enGras(x.texte))))));
    if (b.type === "cartes") return h("div", { class: cls("rg-cartes") }, (Array.isArray(b.items) ? b.items : []).filter((c) => c && texte(c.titre))
      .map((c) => h("div", { class: "rg-carte" }, h("div", { class: "rg-carte-tete" }, c.icone ? icone(c.icone, "md") : null, h("h3", {}, c.titre)),
        texte(c.texte) ? h("p", {}, enGras(c.texte)) : null, Array.isArray(c.items) ? liste(c.items) : null)));
    if (b.type === "horaire") return h("div", { class: cls("rg-horaire") }, titre,
      h("div", { class: "rg-jours" }, (Array.isArray(b.jours) ? b.jours : []).filter(texte).map((j) => h("span", { class: "rg-jour" }, j))),
      texte(b.heures) ? h("p", { class: "rg-heures" }, b.heures) : null, texte(b.note) ? h("p", { class: "rg-note" }, b.note) : null);
    return null;
  }
  function motDeLaFin(a) {
    return h("div", { class: "rg-art rg-fin" }, enteteArticle(a, 0),
      (Array.isArray(a.textes) ? a.textes : []).filter(texte).map((t) => h("p", { class: "rg-fin-txt" }, enGras(t))),
      texte(a.citation) ? h("blockquote", { class: "rg-citation" }, enGras(a.citation)) : null,
      h("div", { class: "gd-separateur", "aria-hidden": "true" }),
      texte(a.merci) ? h("p", { class: "rg-merci" }, a.merci) : null,
      texte(a.final) ? h("p", { class: "rg-final" }, a.final) : null);
  }

  function pageAddons() {
    const titre = rubrique("addons").titre;
    setTitre(titre);
    vue.append(fil(h("span", {}, titre)), enteteRubrique("addons", rubrique("addons").desc));
    if (!CFG.addons.length) { vue.append(h("div", { class: "stack" }, cadre(null, h("p", { class: "muted center" }, "Aucun addon pour l'instant.")))); return; }
    vue.append(h("div", { class: "gd-addons" }, CFG.addons.map((a) => {
      const A = infoAddon(a.id);
      const date = A.version && A.maj ? dateLongue(A.maj) : null;
      return h("article", { class: "frame gd-addon" },
        h("div", { class: "gd-addon-tete" }, icone(A.icone, "lg"), h("div", { class: "gd-addon-txt" }, h("h2", {}, h("a", { href: lienAddon(A.id) }, A.nom)),
          A.version ? h("p", { class: "gd-version" }, "Version ", h("b", {}, A.version), date ? ` · ${date}` : null) : null)),
        A.desc ? h("p", { class: "gd-addon-desc" }, A.desc) : null,
        h("div", { class: "gd-addon-actions" }, A.curseforge ? h("a", { class: "btn", href: A.installer || A.curseforge, target: "_blank", rel: "noopener" }, A.installer ? "Installer avec l'appli CurseForge" : "Installer avec CurseForge")
          : A.fichier ? h("a", { class: "btn", href: A.fichier, download: "" }, "Télécharger") : null,
          h("a", { class: "btn ghost", href: lienAddon(A.id) }, "En savoir plus ›")));
    })));
  }
  // #/addons/<id> : la page propre de l'addon (PAGES_ADDONS), sinon la page générique d'après site.json
  function pageUnAddon(id) {
    const A = infoAddon(id);
    if (!A) { pageIntrouvable(filAddons()); return; }
    (Object.prototype.hasOwnProperty.call(PAGES_ADDONS, id) ? PAGES_ADDONS[id] : pageAddonGenerique)(A);
  }
  function pageAddonGenerique(A) {
    setTitre(A.nom);
    vue.append(filAddons(h("span", {}, A.nom)),
      h("div", { class: "gd-hero gd-hero-petit" }, h("h1", {}, A.nom), h("div", { class: "gd-separateur", "aria-hidden": "true" }), A.desc ? h("p", { class: "gd-hero-resume" }, A.desc) : null),
      h("div", { class: "stack" }, blocTelecharger(A), blocNouveautesAddon(A)));
  }
  // #/addons/metier-lbf : l'addon des métiers, en toute transparence (le fond de addon/LISEZMOI.txt)
  function pageAddonMetiers(A) {
    setTitre(A.nom);
    const point = (titre, ...contenu) => h("div", { class: "gd-point" }, h("h3", {}, titre), contenu);
    vue.append(filAddons(h("span", {}, A.nom)),
      h("div", { class: "gd-hero gd-hero-petit" }, h("h1", {}, `L'addon ${A.nom}`), h("div", { class: "gd-separateur", "aria-hidden": "true" })),
      h("div", { class: "stack" },
        // D'abord ce qu'il fait, et seulement ça (le fond de addon/LISEZMOI.txt)
        cadre("En toute transparence",
          h("p", { class: "gd-pourquoi" }, h("b", {}, "Pourquoi ? "), "Pour savoir qui, dans la guilde, sait fabriquer quoi. Tu cherches un enchantement ou une pièce de couture : ce site te dit qui connaît la recette."),
          h("div", { class: "gd-transp" },
            h("div", { class: "gd-oui" }, h("h3", {}, "Ce qu'il partage, et seulement ça"),
              h("ul", {}, h("li", {}, "le nom de ton personnage ;"), h("li", {}, "sa classe ;"), h("li", {}, "tes métiers et leur niveau (« Enchantement 279/300 ») ;"), h("li", {}, "ta spécialisation de métier, si tu en as une (ingénieur gnome ou gobelin, fabricant d'armes ou d'armures…) ;"),
                h("li", {}, "les recettes que tu connais dans ces métiers ;"), h("li", {}, "les recharges de tes recettes (« prête dans 2 j ») ;"),
                h("li", {}, "et les fiches des autres membres qu'il a déjà reçues, les mêmes informations, pour que tout le monde arrive sur le site.")),
              h("p", { class: "muted small" }, "Ce que tes compagnons voient déjà quand tu leur montres ta fenêtre de métier : l'addon le rassemble au même endroit.")),
            h("div", { class: "gd-non" }, h("h3", {}, "Ce qu'il ne fait jamais"),
              h("ul", {}, h("li", {}, "Il ne lit ni tes sacs, ni ta banque, ni ton or."), h("li", {}, "Ni ta position, ni tes quêtes, ni tes discussions."),
                h("li", {}, "Ni le niveau de ton personnage, ni ton équipement (la rubrique Membres les prend sur l'armurerie officielle de Blizzard, qui est publique)."),
                h("li", {}, "Il n'envoie rien sur internet : il parle seulement aux addons des membres, par des messages d'addon cachés, sur le canal de la guilde ou d'un membre à l'autre, comme le font DBM ou Details."),
                h("li", {}, "Il ne touche à rien dans le jeu : il lit ta fenêtre de métier quand tu l'ouvres, sans rien y changer, et jamais en combat.")))),
          h("div", { class: "gd-points" },
            point("Comment les métiers sont mis à jour", h("p", {}, "Chaque exemplaire garde ce que les autres membres lui envoient, et le fait passer aux membres qu'il croise. Tes métiers arrivent ainsi sur le site tout seuls, petit à petit, au fil des connexions."),
              h("p", {}, "L'addon lit aussi la liste des membres de la guilde, sur place, sans l'envoyer : il oublie ainsi les fiches de ceux qui ont quitté la guilde.")),
            point("Apparaître tout de suite", h("p", {}, "Sans attendre : tape ", h("code", {}, "/lbf code"), " en jeu, copie le texte et colle-le dans ",
              CFG.service ? h("a", { href: "#/metiers/envoyer" }, "Métiers › Envoyer mes métiers") : "Métiers › Envoyer mes métiers", ". C'est toi qui le fais, quand tu veux : l'addon, lui, n'envoie toujours rien sur internet.")),
            point("Il ne ralentit pas le jeu", h("p", {}, "Rien en continu : une lecture quand tu ouvres une fenêtre de métier, et l'envoi de ta fiche à la connexion ou quand tu apprends une recette, en quelques petits messages espacés.")),
            point("Tu restes maître", h("p", {}, "Un bouton rond près de la mini-carte montre que l'addon tourne : au survol, ce qui est partagé et si le partage est actif ; clic droit pour le mettre en pause (l'icône devient grise)."), h("p", {}, h("code", {}, "/lbf pause"), " : plus rien ne part, et ta fiche s'efface chez les membres connectés. ", h("code", {}, "/lbf reprendre"), " relance le partage."),
              h("p", {}, "Pour que tes métiers disparaissent aussi du site, mets l'addon en pause, puis colle ton code de /lbf code dans Envoyer mes métiers (en pause, il efface ta fiche), ou demande à Tokxity : il l'efface sur demande. Personne n'est obligé de l'installer.")))),
        // Melvin (18/11) : « les gens savent installer un addon » ; reste la seule chose propre à celui-ci
        blocTelecharger(A, "Une fois installé, ouvre une fois chacun de tes métiers : c'est tout."),
        blocNouveautesAddon(A),
        cadre("Les commandes", h("dl", { class: "gd-commandes" },
          h("dt", {}, h("code", {}, "/lbf")), h("dd", {}, "Ce que l'addon partage, et combien de membres sont dans ton carnet."),
          h("dt", {}, h("code", {}, "/lbf qui <recette>")), h("dd", {}, "Qui sait faire cette recette, en jeu (par exemple : /lbf qui révélation). Marche aussi avec un objet lié : /lbf qui, puis Maj + clic sur l'objet."),
          h("dt", {}, h("code", {}, "/lbf envoyer")), h("dd", {}, "Renvoyer tes métiers maintenant."),
          h("dt", {}, h("code", {}, "/lbf code")), h("dd", {}, "Ton code à coller sur le site, rubrique Métiers › Envoyer mes métiers (aussi : Ctrl + clic sur le bouton)."),
          h("dt", {}, h("code", {}, "/lbf pause")), h("dd", {}, "Ne plus rien partager ; les addons des membres connectés effacent ta fiche."),
          h("dt", {}, h("code", {}, "/lbf reprendre")), h("dd", {}, "Relancer le partage."),
          h("dt", {}, h("code", {}, "/lbf bouton")), h("dd", {}, "Cacher ou remettre le bouton de la mini-carte.")))));
  }

  // Envoyer mes métiers : le code de /lbf code, collé ici, part au relais ; la fiche entre aussitôt dans le carnet affiché
  function lireCodeColle(brut) {
    const code = String(brut || "").replace(/\s+/g, "");
    if (!code) return null;
    const m = /^LBF1!([^!]+)!([0-9a-f]{16})$/.exec(code);
    if (!m) return { erreur: code.startsWith("LBF1!") ? "Il manque un morceau : copie tout le texte de la fenêtre." : "Ce n'est pas un code Métiers LBF." };
    if (m[1].startsWith("X;")) return { code, oubli: true, nom: m[1].slice(2) };
    const f = ficheDuCode(m[1]);
    return f && f.metiers.length ? { code, f } : { erreur: "Ce code est abîmé : refais /lbf code et copie tout le texte." };
  }
  function pageEnvoyer() {
    const titre = "Envoyer mes métiers";
    setTitre(titre);
    vue.append(filMetiers(h("span", {}, titre)),
      h("div", { class: "gd-hero gd-hero-petit" }, h("h1", {}, titre), h("div", { class: "gd-separateur", "aria-hidden": "true" }),
        h("p", { class: "gd-hero-resume" }, "Pour apparaître dans le carnet tout de suite, sans attendre que l'addon fasse passer ta fiche.")));
    if (!CFG.service) {
      vue.append(h("div", { class: "stack" }, cadre("Pas encore ouvert", h("div", { class: "gd-vide" },
        h("p", {}, `L'envoi par le site n'est pas encore en place. En attendant, l'addon ${nomAddonMetiers()} fait arriver tes métiers tout seul, au fil de tes connexions.`)))));
      return;
    }
    const champ = h("textarea", { class: "gd-code-champ", rows: 5, placeholder: "LBF1!…", spellcheck: "false", autocomplete: "off", autocapitalize: "off", "aria-label": "Ton code Métiers LBF" });
    const apercu = h("div", { class: "gd-code-apercu", "aria-live": "polite" });
    const bouton = h("button", { type: "button", class: "btn", disabled: true }, "Envoyer");
    const retour = h("div", { class: "gd-code-retour", role: "status", "aria-live": "polite" });
    let lu = null;
    const maj = () => {
      lu = lireCodeColle(champ.value);
      fill(retour);
      bouton.disabled = !lu || !!lu.erreur;
      bouton.textContent = lu && lu.oubli ? "Effacer ma fiche" : "Envoyer";
      if (!lu) { fill(apercu); return; }
      if (lu.erreur) { fill(apercu, h("p", { class: "gd-code-non" }, lu.erreur)); return; }
      if (lu.oubli) { fill(apercu, h("p", {}, "Ce code ", h("b", {}, "efface"), " la fiche de ", h("b", {}, lu.nom), " (ton addon est en pause).")); return; }
      const f = lu.f;
      fill(apercu, h("p", { class: "gd-code-qui" }, h("b", { class: classeCss(f) }, f.nom), ` · ${CLASSES[f.classe] || f.classe || "?"}`),
        h("ul", { class: "gd-code-metiers" }, f.metiers.map((x) => h("li", {}, icone(iconeMetier(x.cle), "xs"), h("span", {}, nomMetier(x.cle)),
          h("span", { class: "muted" }, `${x.rang == null ? "?" : x.rang}/${x.max || "?"}${x.recettes.length ? ` · ${pl(x.recettes.length, "recette")}` : ""}`)))));
    };
    champ.addEventListener("input", maj);
    bouton.addEventListener("click", async () => {
      if (!lu || lu.erreur) return;
      bouton.disabled = true;
      fill(retour, h("p", { class: "muted" }, "Envoi…"));
      let rep = null;
      try {
        // text/plain : une requête simple, sans aller-retour préalable du navigateur
        const r = await fetch(`${CFG.service}/envoyer`, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify({ code: lu.code }) });
        rep = await r.json().catch(() => null);
        if (!rep) rep = { ok: false, message: `Le relais a répondu ${r.status}.` };
      } catch (e) { rep = { ok: false, message: "Le relais ne répond pas : vérifie ta connexion et réessaie dans un instant." }; }
      bouton.disabled = false;
      if (!rep.ok) { fill(retour, h("p", { class: "gd-code-non" }, texte(rep.message) || "Refusé.")); return; }
      const doc = rep.oubli ? { oublis: { [rep.nom]: new Date().toISOString() } } : { fiches: { [rep.nom]: { f: rep.fiche, recu: rep.recu } } };
      try { if (await fusionnerService(doc)) { lier(); dessinerMenu("metiers", ["envoyer"]); } } catch (e) { /* le carnet affiché attend la prochaine visite */ }
      const m = !rep.oubli && D ? D.membres.find((x) => x.nom === rep.nom) : null;
      fill(retour, h("p", { class: "gd-code-oui" }, texte(rep.message) || "C'est fait."),
        m && m.cle ? h("a", { class: "btn ghost", href: lienMembre(m) }, "Voir ma fiche") : null);
      if (!rep.oubli) { champ.value = ""; lu = null; fill(apercu); bouton.disabled = true; }
    });
    const etape = (n, ...contenu) => h("li", {}, h("span", { class: "gd-code-n" }, n), h("div", {}, contenu));
    vue.append(h("div", { class: "stack" },
      cadre("En trois gestes",
        h("ol", { class: "gd-code-etapes" },
          etape("1", h("p", {}, "En jeu, tape ", h("code", {}, "/lbf code"), " (ou Ctrl + clic sur le bouton de l'addon, près de la mini-carte).")),
          etape("2", h("p", {}, "Le code est déjà sélectionné : copie-le avec ", h("kbd", {}, "Ctrl"), " + ", h("kbd", {}, "C"), ".")),
          etape("3", h("p", {}, "Colle-le ici, puis envoie."))),
        champ, apercu, h("div", { class: "gd-code-actions" }, bouton), retour),
      cadre("Ce qui part",
        h("p", { class: "gd-pourquoi" }, "Exactement ce que l'addon partage déjà avec la guilde : ton nom, ta classe, tes métiers et ta spécialisation, tes recettes et tes recharges. Rien d'autre."))));
    if (SURVOL) setTimeout(() => { try { champ.focus({ preventScroll: true }); } catch (e) { champ.focus(); } }, 0);
  }

  // ---------------------------------------------------------------- La progression en raid (data/progression.json, d'après Warcraft Logs)
  // 16/12 (Melvin : « le progress de la guilde, combien de boss on a tombé, sur quels raids, raid 10, raid 20 », « dans le style des Warcraft
  // Logs ») : le robot des Membres lit les journaux de combat que la guilde envoie sur Warcraft Logs (.github/scripts/progression.py) ; les noms
  // français des raids et des boss, leur ordre et leur taille viennent de site.json > progression. Images des boss : celles de Warcraft Logs.
  const IMG_WCL = "https://assets.rpglogs.com/img/warcraft/bosses/";
  const DIFFICULTES = { 3: "Normal", 4: "Héroïque", 5: "Mythique" };
  // 17/12 (Melvin : « limiter la liste aux 4 derniers logs », comme les dernières nouveautés des métiers) : jamais une liste sans fin
  const LOGS_MAX = 4;
  const fSemaine = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "short" });
  const fMois = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, month: "short" });
  const fNumJour = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "numeric" });
  const fJourNum = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "2-digit", month: "2-digit" });   // 13/12, sur les tuiles de pulls
  // la vie qui restait au boss, tronquée au dixième : 99,98 reste « 99,9 % », jamais « 100 % » pour un boss entamé
  const pourcent = (v) => `${(Math.floor(v * 10) / 10).toLocaleString("fr-FR")} %`;
  // « 3:48 » pour un essai ; « 1 h 12 » ou « 22 min » pour un total
  const chrono = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  function dureeCombat(ms) {
    const m = Math.max(0, Math.round(ms / 60000));
    return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`;
  }
  const rangFr = (n) => `${Number(n).toLocaleString("fr-FR")}${n === 1 ? "er" : "e"}`;
  const imageBoss = (b, genre) => `${IMG_WCL}${encodeURIComponent(String(b.image || b.id))}-${genre === "portrait" ? "with-background.jpg" : "icon.jpg?v=4"}`;
  function iconeBoss(b, cls) {
    return h("img", { class: `pr-ic${cls ? ` ${cls}` : ""}`, src: imageBoss(b), alt: "", width: 56, height: 56, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer",
      onerror() { if (!this.dataset.repli) { this.dataset.repli = "1"; this.src = srcIcone(null, "large"); } } });
  }

  // site.json > progression, mis en forme : { site, guilde, raids: [{ id, nom, taille, zone, toujours, boss: [{ id, nom, ids, image }] }] }
  function lireConfigProgression(p) {
    const w = p && p.wcl && typeof p.wcl === "object" ? p.wcl : {};
    const site = typeof w.site === "string" && /^https:\/\/[\w.-]*warcraftlogs\.com$/.test(w.site.trim()) ? w.site.trim() : "https://fr.forever.warcraftlogs.com";
    const vus = new Set();
    const raids = (p && Array.isArray(p.raids) ? p.raids : []).filter((r) => r && typeof r.id === "string" && /^[a-z0-9-]+$/.test(r.id) && texte(r.nom) && !vus.has(r.id) && vus.add(r.id))
      .map((r) => ({ id: r.id, nom: texte(r.nom), taille: nombre(r.taille), zone: nombre(r.zone), toujours: r.toujours === true,
        boss: (Array.isArray(r.boss) ? r.boss : []).filter((b) => b && nombre(b.id) && texte(b.nom))
          .map((b) => ({ id: nombre(b.id), nom: texte(b.nom), image: nombre(b.image), ids: [nombre(b.id), ...(Array.isArray(b.autres) ? b.autres.map(nombre).filter(Boolean) : [])] })) }))
      .filter((r) => r.boss.length);
    return { site, guilde: nombre(w.guilde), raids };
  }

  // Les essais de data/progression.json, rangés par raid et par version (taille, difficulté) ; un boss : ses essais, ses kills, son meilleur essai
  function bilanProgression() {
    if (!PR) return null;
    if (PR.bilan) return PR.bilan;
    const parRencontre = new Map();
    for (const r of CFG.progression.raids) for (const b of r.boss) for (const id of b.ids) parRencontre.set(id, { r, b });
    const versions = new Map();
    const version = (r, taille, diff) => {
      const cle = `${r.id}|${taille || r.taille || ""}|${diff || 3}`;
      if (!versions.has(cle)) versions.set(cle, { cle, raid: r, taille: taille || r.taille, diff: diff || 3, essais: new Map(r.boss.map((b) => [b, []])) });
      return versions.get(cle);
    };
    for (const rap of Array.isArray(PR.rapports) ? PR.rapports : []) {
      for (const c of Array.isArray(rap && rap.combats) ? rap.combats : []) {
        if (!Array.isArray(c) || c.length < 8) continue;
        const x = parRencontre.get(nombre(c[1]));
        if (!x) continue;
        const debut = nombre(c[6]), fin = nombre(c[7]);
        if (!debut || !fin) continue;
        version(x.r, nombre(c[2]), nombre(c[3])).essais.get(x.b).push({ rap, combat: nombre(c[0]), kill: c[4] === 1 || c[4] === true, pct: nombre(c[5]), debut, fin, phase: nombre(c[8]) });
      }
    }
    for (const r of CFG.progression.raids) if (r.toujours && ![...versions.values()].some((v) => v.raid === r)) version(r, r.taille, 3);
    const L = [];
    for (const v of versions.values()) {
      for (const E of v.essais.values()) E.sort((a, c) => a.debut - c.debut);
      // les équipes de raid de cette version (Warcraft Logs, rapport par rapport ; "" = rapport sans équipe), dans l'ordre de leur premier pull
      const vues = new Map();
      for (const E of v.essais.values()) for (const e of E) { const k = equipeDe(e); if (!vues.has(k) || e.debut < vues.get(k)) vues.set(k, e.debut); }
      v.equipes = [...vues].sort((a, b) => (a[0] === "") - (b[0] === "") || a[1] - b[1]).map(([k]) => k);
      L.push(resumerVersion(v, null));
    }
    const ordre = (v) => CFG.progression.raids.indexOf(v.raid);
    L.sort((a, b) => ordre(a) - ordre(b) || (b.taille || 0) - (a.taille || 0));
    PR.bilan = { versions: L };
    return PR.bilan;
  }
  // L'équipe de raid d'un pull, celle de son rapport sur Warcraft Logs (18/12, Melvin : deux groupes de raid 10 le même soir) ; "" = sans équipe
  const equipeDe = (e) => (e && e.rap && typeof e.rap.equipe === "string" ? e.rap.equipe.trim().slice(0, 40) : "");
  const nomEquipe = (k) => k || "Sans équipe";
  // Le bilan d'une version (raid, taille, difficulté) : ses boss, kills, meilleurs pulls ; ceux d'une seule équipe de raid quand on la donne
  function resumerVersion(v, equipe) {
    const boss = [...v.essais].map(([b, tous]) => {
      const E = equipe == null ? tous : tous.filter((e) => equipeDe(e) === equipe);
      const i = E.findIndex((e) => e.kill);
      const avant = i >= 0 ? E.slice(0, i + 1) : E;
      const wipes = E.filter((e) => !e.kill && e.pct != null);
      const meilleur = wipes.reduce((m, e) => (!m || e.pct < m.pct ? e : m), null);
      return { b, E, kill: i >= 0 ? E[i] : null, kills: E.filter((e) => e.kill).length, essais: avant.length, temps: avant.reduce((s, e) => s + (e.fin - e.debut), 0),
        meilleur, dernier: E.length ? E[E.length - 1] : null, rang: v.raid.boss.indexOf(b) };
    });
    // tués dans l'ordre des kills, puis ceux en cours (le plus près d'abord), puis les autres dans l'ordre du raid
    boss.sort((a, c) => (a.kill && c.kill ? a.kill.debut - c.kill.debut : a.kill ? -1 : c.kill ? 1
      : a.E.length && c.E.length ? (a.meilleur ? a.meilleur.pct : 100) - (c.meilleur ? c.meilleur.pct : 100) : a.E.length ? -1 : c.E.length ? 1 : a.rang - c.rang));
    const tous = boss.flatMap((x) => x.E);
    // le boss en prog de ce raid : le dernier pull sur un boss pas encore down
    const prog = boss.filter((x) => !x.kill && x.dernier).reduce((m, x) => (!m || x.dernier.debut > m.dernier.debut ? x : m), null);
    return { ...v, equipe, boss, prog, tues: boss.filter((x) => x.kill).length, total: boss.length, essaisTotal: tous.length, killsTotal: tous.filter((e) => e.kill).length,
      temps: tous.reduce((s, e) => s + (e.fin - e.debut), 0), dernier: tous.reduce((m, e) => Math.max(m, e.debut), 0) };
  }
  const nomVersion = (v) => [v.taille ? `${v.taille} joueurs` : null, v.diff !== 3 ? DIFFICULTES[v.diff] || `Difficulté ${v.diff}` : null].filter(Boolean).join(" · ");
  const lienWcl = (chemin) => `${CFG.progression.site}${chemin}`;
  const lienGuildeWcl = (zone) => (CFG.progression.guilde ? lienWcl(`/guild/progress/${CFG.progression.guilde}${zone ? `?zone=${zone}` : ""}`) : null);

  // ---- Les visuels de Warcraft Logs (audit du 18/12, Melvin : « des graphismes pris de Warcraft Logs », « tu veux cliquer sur pull ou kill pour
  // accéder à Warcraft Logs ») : les tuiles de pulls de leurs rapports (KILL et sa coche en vert ; sinon la vie qui restait au boss dans leur couleur
  // de rareté et la barre du chemin fait ; le numéro, la durée, l'heure), la composition de leur page de progression (niveau d'objet moyen, tanks,
  // heals, DPS en icônes de spé), leurs couleurs des kills (vert) et des wipes (saumon). Une tuile ouvre son combat sur Warcraft Logs.
  const LOGO_WCL = "https://assets.rpglogs.com/img/warcraft/favicon.png?v=4";
  const ICONES_WCL = "https://assets.rpglogs.com/img/warcraft/icons/large/";
  const TUILES_MAX = 24;
  // la couleur de rareté de Warcraft Logs pour la vie qui restait au boss (relevée sur leurs tuiles le 18/12 : 6,4 % orange, 12 et 15 % violet,
  // 26 à 49 % bleu, 54 et 60 % vert, 82 et 85 % gris)
  const rarete = (pct) => (pct == null ? "common" : pct <= 10 ? "legendary" : pct <= 25 ? "epic" : pct <= 50 ? "rare" : pct <= 75 ? "uncommon" : "common");
  // « 39 % » sur une tuile, « 6,4 % » sous 10 %, comme Warcraft Logs (tronqué : jamais « 100 % » pour un boss entamé)
  const pctCourt = (v) => (v < 10 ? `${(Math.floor(v * 10) / 10).toLocaleString("fr-FR")} %` : `${Math.floor(v)} %`);
  const fight = (e) => lienWcl(`/reports/${encodeURIComponent(e.rap.code)}?fight=${e.combat}`);
  const jourHeure = (ms) => `${fJourNum.format(new Date(ms))} ${fHeure.format(new Date(ms))}`;
  const logoWcl = () => h("img", { class: "pr-logo-wcl", src: LOGO_WCL, alt: "", width: 16, height: 16, decoding: "async", referrerpolicy: "no-referrer", onerror() { this.remove(); } });
  // un bouton vers Warcraft Logs : leur logo, le libellé, la flèche
  const boutonWcl = (href, libelle, cls = "") => h("a", { class: `pr-btn-wcl${cls ? ` ${cls}` : ""}`, href, target: "_blank", rel: "noopener" },
    logoWcl(), h("span", {}, libelle), h("span", { class: "pr-fleche", "aria-hidden": "true" }, "↗"));
  // « 11 Pulls · 2 Kills · 9 Wipes » : les kills en vert et les wipes en saumon, comme les rapports de Warcraft Logs
  function compteurs(pulls, kills, extra) {
    const n = (v, mot, cls) => h("span", { class: cls || null }, h("b", {}, v.toLocaleString("fr-FR")), ` ${mot}${v > 1 ? "s" : ""}`);
    return h("span", { class: "pr-compte" }, n(pulls, "Pull"), kills ? n(kills, "Kill", "wcl-kill") : null, pulls - kills ? n(pulls - kills, "Wipe", "wcl-wipe") : null, extra || null);
  }
  function svgCoche(cls) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20"); svg.setAttribute("class", cls); svg.setAttribute("aria-hidden", "true");
    const rond = document.createElementNS(NS, "circle");
    rond.setAttribute("cx", "10"); rond.setAttribute("cy", "10"); rond.setAttribute("r", "8.6");
    const coche = document.createElementNS(NS, "path");
    coche.setAttribute("d", "M6 10.3l2.6 2.6 5.4-5.8");
    svg.append(rond, coche);
    return svg;
  }
  // Le boss tombé : un médaillon d'or coché et « Down » en lettres d'or
  const badgeDown = () => h("span", { class: "pr-tue" }, svgCoche("pr-tue-ic"), h("span", {}, "Down"));

  // Une tuile de pull, comme dans les rapports de Warcraft Logs ; n = le numéro du pull sur ce boss, tous rapports confondus
  function tuilePull(e, n) {
    const duree = chrono(e.fin - e.debut);
    const r = rarete(e.pct);
    const bulle = [`Pull ${n}`, equipeDe(e) || null, jourHeure(e.debut), duree, e.kill ? "Kill" : e.pct != null ? `Boss à ${pourcent(e.pct)}` : null, e.phase > 1 ? `Phase ${e.phase}` : null]
      .filter(Boolean).join(" · ");
    return h("a", { class: `pr-pull ${e.kill ? "kill" : "wipe"}`, href: fight(e), target: "_blank", rel: "noopener", title: `${bulle}\nOuvrir sur Warcraft Logs` },
      h("span", { class: `pr-pull-etat${e.kill ? "" : ` wcl-${r}`}` }, e.kill
        ? [h("span", { class: "pr-pull-kill" }, "Kill"), svgCoche("pr-pull-coche")]
        : [h("b", {}, e.pct != null ? pctCourt(e.pct) : "?"), e.phase > 1 ? h("small", {}, `P${e.phase}`) : null]),
      h("span", { class: "pr-pull-info" }, h("span", { class: "pr-pull-n" }, h("b", {}, String(n)), ` (${duree})`), h("span", { class: "pr-pull-date" }, jourHeure(e.debut))),
      e.kill || e.pct == null ? null : h("span", { class: "pr-pull-barre", "aria-hidden": "true" }, h("span", { class: `wcl-${r}-bg`, style: { width: `${Math.max(1, 100 - e.pct)}%` } })));
  }
  // Des pulls en tuiles ([{ e, n }]), les plus récents au-delà de TUILES_MAX ; les autres comptés, vers « avant » (la progression du raid
  // sur Warcraft Logs, sinon le rapport du premier caché)
  function tuilesPulls(L, avant) {
    const debut = Math.max(0, L.length - TUILES_MAX + (L.length > TUILES_MAX ? 1 : 0));
    return h("div", { class: "pr-pulls" },
      debut ? h("a", { class: "pr-pull plus", href: avant || lienWcl(`/reports/${encodeURIComponent(L[0].e.rap.code)}`), target: "_blank", rel: "noopener",
        title: "Les pulls d'avant sur Warcraft Logs" },
        h("span", { class: "pr-pull-etat" }, h("b", {}, `+${debut}`)), h("span", { class: "pr-pull-info" }, h("span", {}, "Pulls d'avant"))) : null,
      L.slice(debut).map(({ e, n }) => tuilePull(e, n)));
  }

  // Les soirées de raid (Melvin, 18/12 : « le jour où il y aura 150 pulls ») : les pulls d'une même nuit, heure de Paris, jusqu'à 6 h du matin
  const fCleJour = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const DECALAGE_SOIR = 6 * 3600 * 1000;
  const soirDe = (ms) => fCleJour.format(new Date(ms - DECALAGE_SOIR));
  // la soirée choisie par carte de raid (v.cle) : une clé AAAA-MM-JJ, ou "" pour toutes ; la dernière soirée d'office
  const soirChoisi = new Map();
  function soireesDe(v) {
    const M = new Map();
    for (const x of v.boss) for (const e of x.E) {
      const k = soirDe(e.debut);
      if (!M.has(k)) M.set(k, { cle: k, debut: e.debut, pulls: 0, kills: 0, downs: 0 });
      const s = M.get(k);
      s.debut = Math.min(s.debut, e.debut); s.pulls++;
      if (e.kill) s.kills++;
      if (x.kill === e) s.downs++;
    }
    return [...M.values()].sort((a, b) => a.debut - b.debut);
  }

  // La composition d'un combat, comme sur la page de progression de Warcraft Logs : niveau d'objet moyen, puis tanks, heals et DPS en icônes de spé ;
  // un joueur du roster mène à sa page de membre
  const CLASSES_WCL = { Warrior: "Guerrier", Paladin: "Paladin", Hunter: "Chasseur", Rogue: "Voleur", Priest: "Prêtre", Shaman: "Chaman", Mage: "Mage",
    Warlock: "Démoniste", Druid: "Druide" };
  const SPES_WCL = { Protection: "Protection", Holy: "Sacré", Discipline: "Discipline", Shadow: "Ombre", Restoration: "Restauration", Retribution: "Vindicte",
    Arms: "Armes", Fury: "Fureur", BeastMastery: "Maîtrise des bêtes", Marksmanship: "Précision", Survival: "Survie", Assassination: "Assassinat",
    Combat: "Combat", Subtlety: "Finesse", Elemental: "Élémentaire", Enhancement: "Amélioration", Arcane: "Arcanes", Fire: "Feu", Frost: "Givre",
    Affliction: "Affliction", Demonology: "Démonologie", Destruction: "Destruction", Balance: "Équilibre", Feral: "Farouche", Guardian: "Gardien" };
  const nomSpeWcl = (ic) => { const [c, s] = String(ic || "").split("-"); return [CLASSES_WCL[c] || c || null, s ? SPES_WCL[s] || s : null].filter(Boolean).join(" "); };
  const compoDu = (e) => (e && e.rap && e.rap.compo && typeof e.rap.compo === "object" ? e.rap.compo[String(e.combat)] || null : null);
  // le dernier kill du raid qui a sa composition, sinon le dernier pull ; ceux de la soirée choisie d'abord
  function compoDe(v, soir) {
    const tous = v.boss.flatMap((x) => x.E.map((e) => ({ x, e, c: compoDu(e) }))).filter((o) => o.c);
    const duSoir = soir ? tous.filter((o) => soirDe(o.e.debut) === soir) : [];
    const avec = duSoir.length ? duSoir : tous;
    const kills = avec.filter((o) => o.e.kill);
    return (kills.length ? kills : avec).reduce((m, o) => (!m || o.e.debut > m.e.debut ? o : m), null);
  }
  function blocCompo(v, soir, avecEquipe) {
    const o = compoDe(v, soir);
    if (!o) return null;
    const roster = new Map();
    for (const p of listeRoster()) { roster.set(plat(`${p.nom} ${p.surnom || ""}`.trim()), p); if (!roster.has(plat(p.nom))) roster.set(plat(p.nom), p); }
    const joueur = (j) => {
      if (!Array.isArray(j) || typeof j[0] !== "string") return null;
      const [nom, ic, nv] = j;
      const img = h("img", { src: `${ICONES_WCL}${encodeURIComponent(ic || "")}.jpg`, alt: nom, width: 26, height: 26, loading: "lazy", decoding: "async",
        referrerpolicy: "no-referrer", onerror() { if (!this.dataset.repli) { this.dataset.repli = "1"; this.src = srcIcone(null, "large"); } } });
      // la bulle au survol (18/12, Melvin : « au moins le nom de la personne ») : le nom en couleur de classe, la classe et la spé, le niveau d'objet
      const cls = String(ic || "").split("-")[0].toLowerCase();
      const spe = nomSpeWcl(ic);
      const bulle = h("span", { class: "pr-joueur-bulle", "aria-hidden": "true" }, h("b", { class: CLASSES_WCL[String(ic || "").split("-")[0]] ? `c-${cls}` : null }, nom),
        spe ? h("span", {}, spe) : null, nombre(nv) ? h("span", { class: "pr-joueur-il" }, `iLvl ${nv}`) : null);
      const etiquette = [nom, spe, nombre(nv) ? `iLvl ${nv}` : null].filter(Boolean).join(", ");
      const p = roster.get(plat(nom));
      return p ? h("a", { class: "pr-joueur", href: lienMembre(p), "aria-label": etiquette }, img, bulle)
        : h("span", { class: "pr-joueur", tabindex: "0", role: "img", "aria-label": etiquette }, img, bulle);
    };
    const role = (cle, titre) => {
      const L = Array.isArray(o.c[cle]) ? o.c[cle].map(joueur).filter(Boolean) : [];
      return L.length ? h("span", { class: "pr-compo-role" }, h("span", { class: "pr-compo-titre" }, titre), h("span", { class: "pr-compo-ic" }, L)) : null;
    };
    const il = typeof o.c.i === "number" ? o.c.i.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : null;
    return h("div", { class: "pr-compo" },
      h("a", { class: "pr-compo-tete", href: fight(o.e), target: "_blank", rel: "noopener", title: "Ouvrir ce combat sur Warcraft Logs" },
        h("span", { class: "pr-compo-quoi" }, o.e.kill ? "Compo du dernier kill" : "Compo du dernier pull"),
        h("b", {}, o.x.b.nom), h("span", { class: "pr-compo-quand" }, avecEquipe ? `${jourHeure(o.e.debut)} · ${nomEquipe(equipeDe(o.e))}` : jourHeure(o.e.debut))),
      il ? h("span", { class: "pr-ilvl", title: "Niveau d'objet moyen" }, il) : null,
      role("t", "Tanks"), role("h", "Heals"), role("d", "DPS"));
  }

  // L'équipe de raid choisie par carte de raid (V.cle), en mémoire ; rien = toute la guilde
  const equipeChoisie = new Map();
  // La carte d'un raid. Deux équipes de raid ou plus sur Warcraft Logs (18/12, Melvin : « des fois on fait 2 groupes de raids pour la même soirée ») :
  // une rangée « Les deux · <équipe>… » sous l'en-tête ; une équipe choisie, toute la carte se refait sur ses seuls pulls (resumerVersion) ;
  // les deux : la progression de la guilde, et une ligne de tuiles par équipe sous chaque boss
  function carteRaid(V) {
    const equipes = Array.isArray(V.equipes) ? V.equipes : [];
    const plusieurs = equipes.length > 1;
    const choix = plusieurs && equipes.includes(equipeChoisie.get(V.cle)) ? equipeChoisie.get(V.cle) : null;
    const v = choix == null ? V : resumerVersion(V, choix);
    const parEquipe = plusieurs && choix == null;
    const zoneWcl = v.raid.zone;
    const rg = PR.rangs && PR.rangs[String(zoneWcl)] ? PR.rangs[String(zoneWcl)][String(v.taille)] : null;
    const region = PR.guilde && PR.guilde.region === "EU" ? "Europe" : "Région";
    // les rangs de Warcraft Logs sont ceux de la guilde : pas sur la carte d'une seule équipe
    const rangs = rg && choix == null ? [["Monde", rg.monde], [region, rg.region], ["Royaume", rg.serveur]].filter(([, n]) => nombre(n)) : [];
    const progressionWcl = lienGuildeWcl(zoneWcl);
    const versRangee = (x) => () => {
      const el = document.getElementById(`pr-b-${v.raid.id}-${x.b.id}`);
      if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.remove("eclaire"); void el.offsetWidth; el.classList.add("eclaire"); }
    };
    const etat = (x) => (x.kill ? "tue" : x.E.length ? "encours" : "rien");
    // un raid d'un seul boss (Onyxia) : pas de fresque, sa ligne suffit
    const mur = v.total < 2 ? null : h("div", { class: "pr-mur", style: { "--n": String(v.total) } }, v.boss.map((x) => h("button", { type: "button", class: `pr-tranche ${etat(x)}`, onclick: versRangee(x),
      title: `${x.b.nom} · ${x.kill ? `down le ${jourFr(fJourMois, new Date(x.kill.debut))}` : x.meilleur ? `meilleur pull ${pourcent(x.meilleur.pct)}` : "pas encore pull"}` },
      // un portrait que Warcraft Logs n'a pas : son icône, sinon rien
      h("img", { src: imageBoss(x.b, "portrait"), alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer",
        onerror() { if (this.dataset.repli) this.remove(); else { this.dataset.repli = "1"; this.src = imageBoss(x.b, "icone"); } } }),
      h("span", { class: "pr-tranche-bas" }, h("span", { class: "pr-tranche-nom" }, x.b.nom),
        x.kill ? h("span", { class: "pr-tranche-etat" }, "✓")
          : x.meilleur ? h("span", { class: `pr-tranche-etat wcl-${rarete(x.meilleur.pct)}` }, pourcent(x.meilleur.pct)) : null))));
    // Les soirées : une pastille par soirée (jour et date, une coche d'or quand un boss y est tombé pour la première fois), puis « Toutes » ;
    // une seule soirée : pas de rangée
    const soirees = soireesDe(v);
    if (!soirChoisi.has(v.cle) || (soirChoisi.get(v.cle) && !soirees.some((s) => s.cle === soirChoisi.get(v.cle))))
      soirChoisi.set(v.cle, soirees.length > 1 ? soirees[soirees.length - 1].cle : "");
    const soir = () => (soirees.length > 1 ? soirChoisi.get(v.cle) : "");
    // les tuiles d'un boss : ses pulls de la soirée, numérotés sur toute la prog (de son équipe quand les équipes sont à part) ;
    // down une soirée d'avant (en farm) : ses kills seulement
    const pullsDu = (x) => {
      const s = soir();
      const compte = new Map(), premier = new Map();
      const L = x.E.map((e) => {
        const k = parEquipe ? equipeDe(e) : "";
        const n = (compte.get(k) || 0) + 1;
        compte.set(k, n);
        if (e.kill && !premier.has(k)) premier.set(k, e);
        return { e, n, k };
      });
      if (!s) return L;
      return L.filter((o) => soirDe(o.e.debut) === s && (o.e.kill || !premier.has(o.k) || soirDe(premier.get(o.k).debut) >= s));
    };
    const tuiles = (L) => tuilesPulls(L, soir() ? null : progressionWcl);
    const tuilesDu = (L) => (!parEquipe ? tuiles(L) : h("div", { class: "pr-pulls-eq" }, equipes.map((k) => {
      const M = L.filter((o) => o.k === k);
      return M.length ? h("div", { class: "pr-eq-ligne" }, h("span", { class: "pr-eq-nom" }, nomEquipe(k)), tuiles(M)) : null;
    })));
    const bloc = (x) => {
      const L = pullsDu(x);
      const droite = x.kill
        ? h("a", { class: "pr-col-etat", href: fight(x.kill), target: "_blank", rel: "noopener", title: `First Kill · ${jourHeure(x.kill.debut)} · ${chrono(x.kill.fin - x.kill.debut)}\nOuvrir sur Warcraft Logs` }, badgeDown())
        : x.meilleur ? h("a", { class: "pr-col-etat", href: fight(x.meilleur), target: "_blank", rel: "noopener", title: `Meilleur Pull · ${jourHeure(x.meilleur.debut)}\nOuvrir sur Warcraft Logs` },
          h("span", { class: "pr-meilleur" }, h("span", { class: "pr-meilleur-l" }, "Meilleur Pull"),
            h("span", { class: "pr-jauge" }, h("span", { class: `wcl-${rarete(x.meilleur.pct)}-bg`, style: { width: `${Math.max(2, 100 - x.meilleur.pct)}%` } }))),
          h("span", { class: `pr-pct wcl-${rarete(x.meilleur.pct)}` }, pourcent(x.meilleur.pct)))
          : h("div", { class: "pr-col-etat" }, h("span", { class: "pr-rien" }, "—"));
      const c = compoDu(x.kill || x.dernier);
      const il = c && typeof c.i === "number" ? h("span", { title: "Niveau d'objet moyen" }, "iLvl ", h("b", {}, c.i.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }))) : null;
      return h("div", { class: `pr-boss ${etat(x)}${x.E.length && !L.length ? " absent" : ""}`, id: `pr-b-${v.raid.id}-${x.b.id}` },
        h("div", { class: `pr-rangee ${etat(x)}` },
          h("span", { class: "pr-rangee-ic" }, iconeBoss(x.b)),
          h("div", { class: "pr-rangee-id" }, h("span", { class: "pr-rangee-nom" }, x.b.nom,
            v.prog === x ? h("span", { class: "pr-prog" }, "Prochain down") : null),
            x.E.length ? compteurs(x.E.length, x.kills, il) : h("span", { class: "pr-rangee-sous" }, "Pas encore pull")),
          droite),
        L.length ? tuilesDu(L) : null);
    };
    const corps = h("div", { class: "pr-corps" });
    const dessinerCorps = () => fill(corps, blocCompo(v, soir(), plusieurs), h("div", { class: "pr-table" }, v.boss.map(bloc)));
    dessinerCorps();
    let rangeeSoirs = null;
    if (soirees.length > 1) {
      const pastille = (cle, contenu, titre) => h("button", { type: "button", class: `gd-pastille pr-soir${soir() === cle ? " actif" : ""}`, "aria-pressed": String(soir() === cle),
        "data-soir": cle, title: titre,
        onclick() {
          if (soir() === cle) return;
          soirChoisi.set(v.cle, cle);
          for (const b of rangeeSoirs.querySelectorAll(".pr-soir")) { const oui = b.dataset.soir === cle; b.classList.toggle("actif", oui); b.setAttribute("aria-pressed", String(oui)); }
          dessinerCorps();
        } }, contenu);
      const pl = (n, mot) => `${n.toLocaleString("fr-FR")} ${mot}${n > 1 ? "s" : ""}`;
      const defile = h("div", { class: "pr-soirs-defile" }, soirees.map((s) => {
        const d = new Date(s.debut - DECALAGE_SOIR);
        const jour = fSemaine.format(d), date = fJourNum.format(d);
        return pastille(s.cle, [h("span", { class: "pr-soir-j" }, jour), h("b", {}, date), s.downs ? svgCoche("pr-soir-down") : null],
          [`${jour} ${date}`, pl(s.pulls, "Pull"), s.kills ? pl(s.kills, "Kill") : null, s.downs ? `${s.downs} Down` : null].filter(Boolean).join(" · "));
      }));
      rangeeSoirs = h("div", { class: "pr-soirs", role: "group", "aria-label": "Soirées" }, defile,
        pastille("", h("b", {}, "Toutes"), `${pl(soirees.length, "soirée")} · ${pl(v.essaisTotal, "Pull")}`));
      // la soirée choisie en vue, la plus récente au bout à droite
      requestAnimationFrame(() => { const a = defile.querySelector(".actif"); defile.scrollLeft = a ? a.offsetLeft + a.offsetWidth - defile.clientWidth + 2 : defile.scrollWidth; });
    }
    let section = null, rangeeEquipes = null;
    if (plusieurs) {
      const actuelle = choix == null ? "*" : choix;
      const pastilleEq = (k, contenu, titre) => h("button", { type: "button", class: `gd-pastille pr-eq${actuelle === k ? " actif" : ""}`, "aria-pressed": String(actuelle === k),
        "data-equipe": k, title: titre,
        onclick() {
          if (actuelle === k) return;
          if (k === "*") equipeChoisie.delete(V.cle); else equipeChoisie.set(V.cle, k);
          const neuf = carteRaid(V);
          section.replaceWith(neuf);
          const b = [...neuf.querySelectorAll(".pr-eq")].find((x) => x.dataset.equipe === k);
          if (b) b.focus({ preventScroll: true });
        } }, contenu);
      const resume = (r) => `${r.tues}/${r.total} · ${r.essaisTotal.toLocaleString("fr-FR")} Pull${r.essaisTotal > 1 ? "s" : ""}`;
      rangeeEquipes = h("div", { class: "pr-equipes", role: "group", "aria-label": "Équipes de raid" },
        pastilleEq("*", [h("b", {}, equipes.length === 2 ? "Les deux" : "Toute la guilde"), h("span", { class: "pr-eq-n" }, `${V.tues}/${V.total}`)], resume(V)),
        equipes.map((k) => { const r = resumerVersion(V, k); return pastilleEq(k, [h("b", {}, nomEquipe(k)), h("span", { class: "pr-eq-n" }, `${r.tues}/${r.total}`)], resume(r)); }));
    }
    section = h("section", { class: "frame pr-raid", id: `pr-raid-${v.raid.id}` },
      h("header", { class: "pr-raid-tete" },
        h("div", { class: "pr-raid-id" }, h("h2", {}, v.raid.nom),
          h("p", { class: "pr-raid-ligne" }, nomVersion(v) ? h("span", { class: "pr-badge" }, nomVersion(v)) : null,
            v.essaisTotal ? compteurs(v.essaisTotal, v.killsTotal) : h("span", {}, "Pas encore de log"),
            rangs.map(([t, n]) => h("span", { class: "pr-rang" }, `${t} `, h("b", {}, rangFr(nombre(n))))))),
        h("div", { class: "pr-score", role: "img", "aria-label": `${v.tues} boss down sur ${v.total}` },
          h("span", { class: "pr-score-n" }, h("b", {}, String(v.tues)), h("span", {}, `/${v.total}`)),
          h("span", { class: "pr-segments", style: { "--n": String(v.total) } }, v.boss.map((x) => h("span", { class: etat(x) }))))),
      rangeeEquipes,
      mur,
      rangeeSoirs,
      corps,
      progressionWcl && v.essaisTotal ? h("p", { class: "pr-raid-pied" }, boutonWcl(progressionWcl, "La progression sur Warcraft Logs")) : null);
    return section;
  }

  function blocSoirees() {
    const raidDeZone = new Map(CFG.progression.raids.map((r) => [r.zone, r]));
    const parRencontre = new Map();
    for (const r of CFG.progression.raids) for (const b of r.boss) for (const id of b.ids) parRencontre.set(id, b);
    const L = (Array.isArray(PR.rapports) ? PR.rapports : []).filter((r) => r && (r.combats || []).some((c) => parRencontre.has(nombre(c[1]))))
      .sort((a, b) => (b.debut || 0) - (a.debut || 0)).slice(0, LOGS_MAX);
    if (!L.length) return null;
    return cadre("Derniers logs", h("div", { class: "pr-soirees" }, L.map((r) => {
      const d = new Date(r.debut);
      const raid = raidDeZone.get(nombre(r.zone));
      const parBoss = new Map();
      let premier = Infinity, dernier = 0;
      for (const c of r.combats || []) {
        const b = parRencontre.get(nombre(c[1]));
        if (!b) continue;
        const x = parBoss.get(b) || { b, essais: 0, kill: false, kills: 0 };
        x.essais += 1;
        // la soirée va du premier essai au dernier (un journal laissé ouvert gonflerait la durée du rapport)
        if (nombre(c[6])) premier = Math.min(premier, nombre(c[6]));
        if (nombre(c[7])) dernier = Math.max(dernier, nombre(c[7]));
        if (c[4] === 1 || c[4] === true) { x.kill = true; x.kills += 1; }
        parBoss.set(b, x);
      }
      const essais = [...parBoss.values()].reduce((s, x) => s + x.essais, 0), kills = [...parBoss.values()].reduce((s, x) => s + x.kills, 0);
      return h("a", { class: "pr-soiree", href: lienWcl(`/reports/${encodeURIComponent(r.code)}`), target: "_blank", rel: "noopener" },
        h("span", { class: "pr-cal", "aria-hidden": "true" }, h("span", {}, fSemaine.format(d).replace(".", "")), h("b", {}, fNumJour.format(d)), h("span", {}, fMois.format(d).replace(".", ""))),
        h("span", { class: "pr-soiree-id" }, h("span", { class: "pr-soiree-titre" }, r.titre || "Rapport"),
          h("span", { class: "pr-soiree-sous" }, texte(r.equipe) ? h("span", { class: "pr-soiree-eq" }, texte(r.equipe).slice(0, 40)) : null,
            raid ? h("span", {}, raid.nom) : null, compteurs(essais, kills), dernier > premier ? h("span", {}, dureeCombat(dernier - premier)) : null)),
        h("span", { class: "pr-soiree-boss" }, [...parBoss.values()].map((x) => h("span", { class: `pr-mini${x.kill ? " tue" : ""}`, title: `${x.b.nom} : ${x.kill ? "Down" : `${x.essais} Pull${x.essais > 1 ? "s" : ""}`}` }, iconeBoss(x.b)))),
        h("span", { class: "pr-fleche", "aria-hidden": "true" }, "↗"));
    })));
  }

  function pageProgression(params) {
    const titre = rubrique("progression").titre;
    setTitre(titre);
    const B = bilanProgression();
    vue.append(fil(h("span", {}, titre)), enteteRubrique("progression", !PR ? "La progression n'a pas pu être lue." : null,
      B && lienGuildeWcl() ? h("div", { class: "pr-entete-droite" }, boutonWcl(lienGuildeWcl(), "Warcraft Logs")) : null));
    if (!B) return;
    vue.append(h("div", { class: "stack" }, B.versions.map(carteRaid), blocSoirees()));
    const voulu = params[0] && document.getElementById(`pr-raid-${params[0]}`);
    // la carte voulue juste sous le menu (collant sur grand écran)
    if (voulu) requestAnimationFrame(() => {
      const menu = document.querySelector(".gd-menu"), collant = menu && getComputedStyle(menu).position === "sticky" ? menu.getBoundingClientRect().height : 0;
      window.scrollTo({ top: Math.max(0, window.scrollY + voulu.getBoundingClientRect().top - collant - 14) });
    });
  }

  function pageIntrouvable(filAriane) {
    setTitre("Page introuvable");
    ajouter(vue, [filAriane, cadre("Page introuvable", h("div", { class: "gd-vide" }, h("p", {}, "Cette adresse ne mène nulle part."), h("a", { class: "btn", href: "#/" }, "Retour à l'accueil")))]);
  }

  // ---------------------------------------------------------------- Les rubriques et les pages
  // Une rubrique de site.json n'apparaît (menu, tuiles de l'accueil) que si elle est ici. routes : la première est sa page principale ;
  // sous : l'élément de son panneau à allumer ; panneau : ses liens directs dans le menu ; compte : le chiffre de sa tuile.
  // Ses routes marchent même quand site.json ne la cite pas.
  const RUBRIQUES = {
    membres: {
      titre: "Membres", href: "#/membres",
      routes: { membres: (p, q) => pageMembres(q), membre: (p) => pageMembre(p) },
      compte: () => { const n = listeRoster().length; return n ? pl(n, "membre") : null; },
    },
    metiers: {
      titre: "Métiers", href: "#/metiers",
      routes: { metiers: (p, q) => (p[0] === "envoyer" ? pageEnvoyer() : p[0] === "emplacement" ? (D ? pageEmplacement(p[1], p[2]) : pageMetiers(""))
        : pageMetiers(q.get("q") || "", q.get("voir") === "nouveautes")), metier: (p) => (D ? pageMetier(p[0]) : pageMetiers("")), recette: (p) => (D ? pageRecette(p[0]) : pageMetiers("")) },
      compte: () => (D && IX.recherche.recettes.length ? pl(IX.recherche.recettes.length, "recette") : null),
      sous: (page, p) => (page === "metier" ? p[0] : page === "metiers" && p[0] === "envoyer" ? "envoyer" : null),
      panneau: (sous) => [...(D ? listeMetiers().map((cle) => {
        const n = (IX.parMetier.get(cle) || []).length;
        return lienPanneau(`#/metier/${encodeURIComponent(cle)}`, iconeMetier(cle), nomMetier(cle), h("span", { class: "gd-compte", title: pl(n, "membre") }, n), cle === sous);
      }) : [])].filter(Boolean),
    },
    progression: {
      titre: "Progression", href: "#/progression",
      routes: { progression: (p) => pageProgression(p) },
      // 18/12 (Melvin : « 4/13 · 1/9, on sait pas de quel raid on parle », puis « élargir la progression ») : une tuile sur toute la largeur,
      // un bloc par raid (nom, taille, X/N, barre, les boss en icônes, le boss en prog ou le dernier down), chacun mène à sa carte
      tuileLarge: (r) => {
        const B = bilanProgression();
        const L = B ? B.versions.filter((v) => v.essaisTotal || v.raid.toujours) : [];
        if (!L.length) return null;
        return h("div", { class: "gd-tuile gd-rubrique gd-rubrique-large" },
          h("a", { class: "gd-large-tete", href: "#/progression" }, r.icone ? icone(r.icone, "lg") : null, h("span", { class: "gd-tuile-nom" }, r.titre)),
          h("div", { class: "gd-prog-raids" }, L.map(blocRaidAccueil)));
      },
    },
    addons: {
      titre: "Addons", href: "#/addons",
      routes: { addons: (p) => (p[0] ? pageUnAddon(p[0]) : pageAddons()) },
      compte: () => (CFG.addons.length ? pl(CFG.addons.length, "addon") : null),
      sous: (page, p) => p[0] || null,
      // Rempli par site.json > addons : un addon ajouté au fichier entre dans le menu de lui-même
      panneau: (sous) => CFG.addons.map((a) => {
        const A = infoAddon(a.id);
        return lienPanneau(lienAddon(a.id), A.icone, A.nom, A.version ? h("span", { class: "gd-panneau-note" }, A.version) : null, a.id === sous);
      }),
    },
    // 19/12 (Melvin : « le règlement de la guilde […] simple, pas 10 millions de trucs à scroll ») : reglement.json, un article à la fois
    reglement: {
      titre: "Règlement", href: "#/reglement",
      routes: { reglement: (p) => pageReglement(p) },
    },
  };
  // Les addons qui ont une page à eux ; les autres prennent la page générique (site.json : icône, nom, ligne, fichier)
  const PAGES_ADDONS = { [ADDON_METIERS]: pageAddonMetiers };
  const aSoi = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const defRubrique = (id) => (aSoi(RUBRIQUES, id) ? RUBRIQUES[id] : null);
  // Les rubriques de site.json dans leur ordre ; sans site.json lisible, toutes celles d'ici
  const rubriquesConnues = () => (CFG.rubriques.length ? CFG.rubriques : Object.keys(RUBRIQUES).map(rubrique)).filter((r) => defRubrique(r.id));

  // ---------------------------------------------------------------- Les données : site.json, membres.json, guilde.json
  const texte = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const nombre = (v) => (v === "" || v == null || typeof v === "boolean" || !Number.isFinite(Number(v)) ? null : Number(v));
  function lireSite(s) {
    const g = s && s.guilde && typeof s.guilde === "object" ? s.guilde : {};
    const vus = new Set();
    const bon = (x) => x && typeof x.id === "string" && /^[a-z0-9-]+$/.test(x.id) && !vus.has(x.id) && vus.add(x.id);
    CFG = {
      nom: texte(g.nom) || GUILDE_DEFAUT.nom, court: texte(g.court) || GUILDE_DEFAUT.court, accroche: texte(g.accroche),
      presentation: Array.isArray(g.presentation) ? g.presentation.map(texte).filter(Boolean) : texte(g.presentation) ? [texte(g.presentation)] : [],
      rubriques: (s && Array.isArray(s.rubriques) ? s.rubriques : []).filter((r) => texte(r && r.titre) && bon(r))
        .map((r) => ({ id: r.id, titre: texte(r.titre), icone: texte(r.icone), desc: texte(r.desc), accueil: r.accueil !== false })),
      addons: [],
      nouveautesMin: nombre(s && s.nouveautes && s.nouveautes.competenceMin) ?? 200,
      nouveautesForeverMin: nombre(s && s.nouveautes && s.nouveautes.foreverMin) ?? 100,
      // Le nom des rangs, écrit à la main dans site.json (l'armurerie de Blizzard ne le donne pas) : il passe devant tout le reste
      rangs: s && s.rangs && typeof s.rangs === "object" && !Array.isArray(s.rangs)
        ? Object.fromEntries(Object.entries(s.rangs).filter(([k, v]) => /^\d+$/.test(k) && texte(v)).map(([k, v]) => [k, texte(v)])) : {},
      progression: lireConfigProgression(s && s.progression),
      service: typeof (s && s.service) === "string" && /^(https:\/\/[\w.-]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)(\/[\w.-]*)*$/.test(s.service.trim()) ? s.service.trim().replace(/\/+$/, "") : null,
    };
    vus.clear();
    CFG.addons = (s && Array.isArray(s.addons) ? s.addons : []).filter((a) => texte(a && a.nom) && bon(a))
      .map((a) => ({ ...a, nom: texte(a.nom), icone: texte(a.icone), desc: texte(a.desc) }))
      .sort((a, b) => (b.id === ADDON_METIERS) - (a.id === ADDON_METIERS));   // Métiers LBF d'abord
  }
  function lireMembres(d) {
    const M = (d && Array.isArray(d.membres) ? d.membres : []).filter((p) => p && texte(p.nom)).map((p) => ({
      nom: texte(p.nom), surnom: texte(p.surnom), niveau: nombre(p.niveau), classe: texte(p.classe), race: texte(p.race), rang: nombre(p.rang), ilvl: nombre(p.ilvl),
      armurerie: texte(p.armurerie) }));
    R = { membres: M, rangs: d && d.rangs && typeof d.rangs === "object" && !Array.isArray(d.rangs) ? d.rangs : {}, maj: d && d.maj };
  }
  // Une fiche au format de l'addon, telle que le relais la garde : « 1;nom;CLASSE;;maj;métiers;recharges;version » (nombres en base 36)
  const b36 = (s) => (/^[0-9a-z]{1,8}$/.test(s || "") ? parseInt(s, 36) : null);
  const isoDe = (t) => (t ? new Date(t * 1000).toISOString() : null);
  function ficheDuCode(f, recu) {
    const c = String(f || "").split(";");
    if (c.length < 8 || c[0] !== "1" || !texte(c[1])) return null;
    const metiers = [];
    for (const b of (c[5] || "").split("/")) {
      const x = /^([0-9a-z]+):(\d+):(\d+):([0-9a-z.]*)$/.exec(b);
      const cle = x && LIGNES[b36(x[1])];
      if (cle) metiers.push({ cle, rang: Number(x[2]) || null, max: Number(x[3]) || null, recettes: x[4].split(".").map(b36).filter(Boolean).map(String) });
    }
    const recharges = {};
    for (const v of (c[6] || "").split(",")) {
      const x = /^([0-9a-z]+):([0-9a-z]+)$/.exec(v);
      if (x && b36(x[1]) && b36(x[2]) * 1000 > Date.now()) recharges[String(b36(x[1]))] = isoDe(b36(x[2]));
    }
    const maj = isoDe(b36(c[4]));
    const spes = (c[3] || "").split(".").map(b36).filter(Boolean).map(String);
    return { nom: c[1], classe: (c[2] || "").toLowerCase() || null, spes, maj, vu: texte(recu) || maj, version: texte(c[7]), metiers, recharges };
  }
  // Les fiches du relais plus récentes que le carnet (guilde.json) passent devant ; une fiche effacée par son membre (code en pause) disparaît.
  // Une recette que guilde.json ne connaît pas encore vient du catalogue (toutes les recettes), lu seulement dans ce cas.
  async function fusionnerService(doc) {
    const brutes = doc && doc.fiches && typeof doc.fiches === "object" ? doc.fiches : {};
    const oublis = doc && doc.oublis && typeof doc.oublis === "object" ? doc.oublis : {};
    const roster = R && R.membres.length ? new Set(R.membres.map((p) => plat(p.nom))) : null;
    const base = D ? D.membres : [];
    const parNom = new Map(base.map((m) => [m.nom, m]));
    const neuves = [];
    for (const [nom, x] of Object.entries(brutes)) {
      const f = x && typeof x === "object" ? ficheDuCode(x.f, x.recu) : null;
      if (!f || f.nom !== nom || !f.metiers.length || (roster && !roster.has(plat(nom)))) continue;
      const a = parNom.get(nom);
      if (!a || (dateDe(f.maj) || 0) > (dateDe(a.maj) || 0)) neuves.push(f);
    }
    const oublies = new Set(Object.keys(oublis).filter((nom) => !neuves.some((f) => f.nom === nom) && parNom.has(nom)
      && (dateDe(parNom.get(nom).maj) || 0) <= (dateDe(oublis[nom]) || 0)));
    if (!neuves.length && !oublies.size) return false;
    // Une recette apprise ne s'oublie pas : la fiche du relais garde les recettes que le carnet connaissait dans les mêmes métiers
    for (const f of neuves) {
      const a = parNom.get(f.nom);
      for (const x of a ? f.metiers : []) {
        const avant = ((a.metiers || []).find((y) => y.cle === x.cle) || {}).recettes || [];
        const vues = new Set(x.recettes);
        x.recettes = [...x.recettes, ...avant.map(String).filter((id) => !vues.has(id))];
      }
    }
    const membres = base.filter((m) => !oublies.has(m.nom) && !neuves.some((f) => f.nom === m.nom)).concat(neuves);
    const recettes = { ...(D ? D.recettes : {}) }, composants = { ...(D ? D.composants : {}) }, metiers = { ...(D ? D.metiers : {}) };
    let cat = null;
    if (neuves.some((f) => f.metiers.some((x) => x.recettes.some((id) => !recettes[id])))) {
      try { cat = await lire(FICHIERS.catalogue); } catch (e) { /* sans catalogue, ces recettes attendent la prochaine publication */ }
      if (cat && cat.recettes && typeof cat.recettes === "object") {
        const sues = new Set(membres.flatMap((m) => (m.metiers || []).flatMap((x) => (x.recettes || []).map(String))));
        for (const id of sues) {
          if (recettes[id] || !cat.recettes[id]) continue;
          recettes[id] = cat.recettes[id];
          for (const [cid] of cat.recettes[id].co || []) if (!composants[cid] && cat.composants && cat.composants[cid]) composants[cid] = cat.composants[cid];
        }
        for (const [cle, mt] of Object.entries(cat.metiers || {})) {
          if (!mt || !membres.some((m) => (m.metiers || []).some((x) => x.cle === cle))) continue;
          const cats = (mt.categories || []).map((c) => ({ nom: c.nom, recettes: (c.recettes || []).filter((id) => sues.has(String(id))) })).filter((c) => c.recettes.length);
          if (cats.length) metiers[cle] = { ...mt, categories: cats };
        }
      }
    }
    for (const cle of Object.keys(metiers)) if (!membres.some((m) => (m.metiers || []).some((x) => x.cle === cle))) delete metiers[cle];
    const recu = neuves.map((f) => f.vu).filter(Boolean).sort().pop();
    const specialites = (D && Object.keys(D.specialites || {}).length ? D.specialites : null) || (cat && cat.specialites) || {};
    preparer({ ...(D || {}), maj: [D && D.maj, recu].filter(Boolean).sort().pop() || null, membres, recettes, composants, metiers, specialites, historique: D ? D.historique : [] });
    ERREUR = null;
    return true;
  }

  // Relie un membre de guilde.json à sa fiche de l'armurerie (même nom, même classe) et donne à chacun sa clé d'adresse :
  // le nom, ou nom-surnom quand plusieurs membres de l'armurerie portent le même nom
  function lier() {
    FICHES.clear();
    const prises = new Set();
    const unique = (base) => { let k = base, i = 2; while (prises.has(plat(k))) k = `${base}-${i++}`; prises.add(plat(k)); return k; };
    const roster = R ? R.membres : [];
    const parNom = new Map();
    for (const p of roster) pousser(parNom, plat(p.nom), p);
    for (const p of roster) {
      p.cle = unique(parNom.get(plat(p.nom)).length > 1 && p.surnom ? `${p.nom}-${p.surnom}` : p.nom);
      FICHES.set(p.cle, { p, m: null });
    }
    for (const m of D ? D.membres : []) {
      const L = (parNom.get(plat(m.nom)) || []).filter((p) => !p.partage && (!m.classe || !p.classe || p.classe === m.classe)
        && (!texte(m.surnom) || plat(p.surnom) === plat(m.surnom)));
      const p = L.length === 1 ? L[0] : null;
      if (p) { p.partage = m; m.perso = p; m.cle = p.cle; FICHES.get(p.cle).m = m; }
      else { m.cle = unique(m.nom); FICHES.set(m.cle, { p: null, m }); }
    }
  }

  // ---------------------------------------------------------------- Routeur
  const vue = document.getElementById("vue");
  function lireAdresse() {
    let brut = location.hash.replace(/^#\/?/, "");
    let q = new URLSearchParams();
    const i = brut.indexOf("?");
    if (i >= 0) { q = new URLSearchParams(brut.slice(i + 1)); brut = brut.slice(0, i); }
    const parts = brut.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch (e) { return s; } });
    return { parts, q };
  }
  // Une ancienne adresse : remplacée dans l'historique, sans laisser de pas en arrière
  function rediriger(hash) { history.replaceState(null, "", hash); router(); }
  function router() {
    const { parts, q } = lireAdresse();
    const [page = "", ...params] = parts;
    // Les anciennes adresses : la page de l'addon, et la recherche qui était sur l'accueil
    if (page === "addon") { rediriger(lienAddon(ADDON_METIERS)); return; }
    if (page === "" && (q.get("q") || "").trim()) { rediriger(`#/metiers?q=${encodeURIComponent(q.get("q").trim())}`); return; }
    fermerMenu();
    dessinerMenu(page, params);
    vue.textContent = "";
    const def = Object.values(RUBRIQUES).find((r) => aSoi(r.routes, page));
    if (page === "") pageAccueil();
    else if (def) def.routes[page](params, q);
    else pageIntrouvable();
    infobulles();
  }

  async function lire(url) {
    const rep = await fetch(url, { cache: "no-cache" });
    if (!rep.ok) throw new Error(`HTTP ${rep.status}`);
    return rep.json();
  }
  async function demarrer() {
    vue.append(h("p", { class: "gd-chargement" }, "Ouverture des registres de la guilde…"));
    const panne = () => (location.protocol === "file:" ? "fichier" : "lecture");
    const pSite = lire(FICHIERS.site);
    // Le relais des codes, dès que site.json donne son adresse ; 4 s au plus, le site s'ouvre sans lui
    const pRelais = pSite.then((x) => { lireSite(x); return CFG.service ? Promise.race([lire(`${CFG.service}/fiches`), new Promise((ok) => setTimeout(() => ok(null), 4000))]) : null; });
    const [s, mb, mt, rl, pr] = await Promise.allSettled([pSite, lire(FICHIERS.membres), lire(FICHIERS.metiers), pRelais, lire(FICHIERS.progression)]);
    lireSite(s.status === "fulfilled" ? s.value : null);
    try { if (mb.status === "fulfilled") lireMembres(mb.value); else ERREUR_R = panne(); } catch (e) { R = null; ERREUR_R = "lecture"; }
    // Les noms des rangs : site.json > rangs (l'armurerie de Blizzard ne les donne pas)
    if (R) R.rangs = { ...R.rangs, ...CFG.rangs };
    if (mt.status === "fulfilled") {
      const d = mt.value;
      ADDON = d && typeof d.addon === "object" ? d.addon : null;
      try {
        if (d && Array.isArray(d.membres) && d.membres.some((m) => m && m.nom)) preparer(d);
        else ERREUR = "vide";
      } catch (e) { D = null; ERREUR = "lecture"; }
    } else ERREUR = panne();
    // Sans site.json lisible, l'addon des métiers reste au menu (d'après data/guilde.json)
    if (s.status !== "fulfilled" && ADDON) CFG.addons = [{ id: ADDON_METIERS, nom: texte(ADDON.nom) || NOM_ADDON_METIERS }];
    if (rl.status === "fulfilled" && rl.value && ERREUR !== "lecture") { try { await fusionnerService(rl.value); } catch (e) { /* le carnet reste tel quel */ } }
    if (pr.status === "fulfilled" && pr.value && Array.isArray(pr.value.rapports)) PR = pr.value;
    lier();
    router();
    window.addEventListener("hashchange", () => {
      router();
      window.scrollTo(0, 0);
      try { vue.focus({ preventScroll: true }); } catch (e) { /* ancien navigateur */ }
    });
  }

  // Le menu déroulant se ferme d'un clic ailleurs ou avec Échap (le focus revient sur sa flèche) ;
  // le lien d'évitement mène au contenu sans toucher à l'adresse
  document.addEventListener("click", (e) => { const d = document.querySelector(".gd-deroule.ouvert"); if (d && !d.contains(e.target)) fermerMenu(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const d = document.querySelector(".gd-deroule.ouvert");
    if (!d) return;
    const dedans = d.contains(document.activeElement);
    fermerMenu();
    if (dedans) { const b = d.querySelector(".gd-ouvrir"); if (b) b.focus(); }
  });
  const saut = document.querySelector(".gd-saut");
  if (saut) saut.addEventListener("click", (e) => { e.preventDefault(); vue.focus(); });

  demarrer();
})();
