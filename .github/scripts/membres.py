"""Les membres de La Bonne Franquette d'après l'armurerie officielle de Blizzard (publique), pour la rubrique Membres du site.
Lancé par GitHub Actions (.github/workflows/membres.yml) toutes les heures : écrit data/membres.json seulement si la liste a changé, puis la fiche
de chacun (14/12, Melvin : « la même chose que l'armurerie officielle », « une mise à jour toutes les 2 heures ») : data/equipement.json (pièces
portées, niveau d'objet, spé, heure de lecture) et data/fiches/<clé>.json (titre, rendu, talents, caractéristiques, métiers, collections, JcJ,
réputation). Chaque membre se relit toutes les 2 h (sa page de personnage) ; ses autres onglets (mascottes, montures, JcJ, réputation) seulement
quand l'armurerie a changé depuis la dernière lecture (son heure de mise à jour). Blizzard ne met l'armurerie à jour qu'après la déconnexion du perso.
Le niveau d'objet que l'armurerie ne donne plus (25/11) se calcule d'après data/niveaux-objets.json.
Python standard, aucune dépendance. Les noms des rangs viennent d'ailleurs (data/rangs.json, lus en jeu par l'addon de Tokxity)."""
import hashlib
import json
import struct
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path

BASE = "https://worldofwarcraft.blizzard.com"
REGION, GUILDE = "eu", "la-bonne-franquette"
UA = "LBF-site-de-guilde/1.0 (+https://tokxity05.github.io/la-bonne-franquette/)"
SORTIE = Path(__file__).resolve().parents[2] / "data" / "membres.json"
EQUIPEMENT = SORTIE.parent / "equipement.json"
FICHES = SORTIE.parent / "fiches"
MAX_FICHES = int(os.environ.get("LBF_MAX_FICHES") or 100)  # pages de personnage lues par passage (toute la guilde : une page par membre toutes les 2 h)
MAX_ONGLETS = int(os.environ.get("LBF_MAX_ONGLETS") or 100)  # membres dont on relit aussi les quatre autres onglets (ceux dont l'armurerie a changé)
# Une fiche se relit toutes les 2 h ; le passage est horaire (et lancé à une minute qui varie) : 1 h 45 laisse la marge
RELIRE = 2 * 3600 - 15 * 60
# la façon de lire une fiche : une entrée d'une version plus ancienne se relit au passage suivant (2 : le cadre du perso sur son rendu, et les rendus
# dont l'adresse n'a que deux nombres, 14/12)
VERSION = 2
ONGLETS = ["collections/pets", "collections/mounts", "pvp", "reputation"]
# Ligne de compétence du jeu -> métier (les clés du site)
LIGNES = {129: "firstaid", 164: "blacksmithing", 165: "leatherworking", 171: "alchemy", 182: "herbalism", 185: "cooking", 186: "mining",
          197: "tailoring", 202: "engineering", 333: "enchanting", 356: "fishing", 393: "skinning"}
# Les caractéristiques que Forever connaît (l'armurerie donne aussi celles du jeu actuel : hâte, maîtrise, polyvalence… toujours à 0)
STATS = {"HEALTH": "vie", "MANA": "mana", "STRENGTH": "for", "AGILITY": "agi", "INTELLECT": "int", "STAMINA": "end", "CRITICALSTRIKE": "crit",
         "ATTACKPOWER": "pa", "ATTACKSPEED": "vit", "ATTACKDPS": "dps", "SPELLPOWER": "ps", "MANAREGEN": "regen", "ARMOR": "armure",
         "DODGE": "esq", "PARRY": "par", "BLOCK": "blo"}
# Depuis le 25/11, l'armurerie ne donne plus le niveau d'objet (ni la moyenne du roster, ni celui des pièces) : on le calcule d'après la table
# des niveaux tirée du client du jeu (data/niveaux-objets.json, publiée par guilde.py)
NIVEAUX = SORTIE.parent / "niveaux-objets.json"
# La moyenne de l'armurerie, recalée sur 173 relevés d'avant le 25/11 (70 sur 75 au niveau 58 et plus, à 1 près sinon) : 16 emplacements (sans
# chemise, tabard, arme à distance ni relique), une arme à deux mains compte deux fois, un emplacement vide compte 0, arrondi à l'unité inférieure
HORS_MOYENNE = {"SHIRT", "TABARD", "RANGED"}


def table_niveaux():
    try:
        return {int(k): v for k, v in (json.loads(NIVEAUX.read_text(encoding="utf-8")).get("niveaux") or {}).items()}
    except (OSError, ValueError):
        return {}


def poser_niveaux(pieces, niveaux):
    """Le niveau de chaque pièce qui n'en a pas, d'après la table."""
    for p in pieces or []:
        if p.get("l") is None and niveaux.get(p.get("id")):
            p["l"] = niveaux[p["id"]]


def moyenne(pieces):
    """Le niveau d'objet moyen comme l'armurerie le donnait ; None si une pièce comptée n'a pas de niveau connu."""
    comptees = [p for p in pieces or [] if p.get("s") not in HORS_MOYENNE]
    if not comptees or any(p.get("l") is None for p in comptees):
        return None
    total = sum(p["l"] for p in comptees)
    mg = next((p for p in comptees if p.get("s") == "MAIN_HAND"), None)
    if mg and "deux mains" in (mg.get("t") or "").lower() and not any(p.get("s") == "OFF_HAND" for p in comptees):
        total += mg["l"]
    return total // 16


def obtenir(url, corps=None, entetes=None):
    time.sleep(2)  # une requête à la fois, sans presser l'armurerie
    h = {"User-Agent": UA, "Accept-Language": "fr-FR"}
    h.update(entetes or {})
    req = urllib.request.Request(url, data=corps, headers=h, method="POST" if corps is not None else "GET")
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def octets(url):
    time.sleep(2)
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
        return r.read()


def cadre_png(data):
    """Le cadre du personnage sur le rendu officiel (PNG 1 600 × 1 200, fond transparent), arme comprise : [gauche, haut, droite, bas] en part de
    la largeur et de la hauteur, ou None. Seul le canal alpha est déchiffré (un octet sur quatre : les filtres du PNG ne mêlent pas les canaux)."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    i, idat, tete = 8, [], None
    while i + 8 <= len(data):
        n, t = struct.unpack(">I4s", data[i:i + 8])
        if t == b"IHDR":
            tete = struct.unpack(">IIBBBBB", data[i + 8:i + 21])
        elif t == b"IDAT":
            idat.append(data[i + 8:i + 8 + n])
        i += 12 + n
    if not tete or tete[2] != 8 or tete[3] != 6 or tete[6] != 0:  # RGBA 8 bits, sans entrelacement
        return None
    w, hh = tete[0], tete[1]
    brut = zlib.decompress(b"".join(idat))
    pas = w * 4 + 1
    prec = [0] * w
    x0, x1, y0, y1 = w, -1, None, None
    for y in range(hh):
        f = brut[y * pas]
        ligne = brut[y * pas + 4:(y + 1) * pas:4]  # l'alpha de chaque pixel
        a = [0] * w
        if f == 0:
            a = list(ligne)
        elif f == 1:
            g = 0
            for x in range(w):
                g = a[x] = (ligne[x] + g) & 255
        elif f == 2:
            a = [(ligne[x] + prec[x]) & 255 for x in range(w)]
        elif f == 3:
            g = 0
            for x in range(w):
                g = a[x] = (ligne[x] + ((g + prec[x]) >> 1)) & 255
        elif f == 4:
            g = c = 0
            for x in range(w):
                b = prec[x]
                pa, pb, pc = abs(b - c), abs(g - c), abs(g + b - 2 * c)
                g = a[x] = (ligne[x] + (g if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
                c = b
        prec = a
        vus = [x for x in range(w) if a[x] > 40]
        if vus:
            y0 = y if y0 is None else y0
            y1 = y
            x0, x1 = min(x0, vus[0]), max(x1, vus[-1])
    if y0 is None:
        return None
    return [round(x0 / w, 3), round(y0 / hh, 3), round(x1 / w, 3), round(y1 / hh, 3)]


def id_requete():
    page = obtenir(f"{BASE}/fr-fr/forever/{REGION}/armory/guild/{GUILDE}")
    m = re.search(r'src="(https://assets-bwa\.worldofwarcraft\.blizzard\.com/guild-profile\.[0-9a-f]+\.js)"', page)
    if not m:
        raise RuntimeError("script de la page de guilde introuvable")
    js = obtenir(m.group(1))
    m = re.search(r'"GetGuildRoster"\),t\.documentId="([0-9a-f]{64})"', js) or re.search(r'GetGuildRoster[^"]{0,4000}?documentId="([0-9a-f]{64})"', js)
    if not m:
        raise RuntimeError("identifiant de la requête du roster introuvable")
    return m.group(1)


def roster():
    corps = json.dumps({"operationName": "GetGuildRoster",
                        "variables": {"guild": {"nameSlug": GUILDE, "region": REGION}, "showMessageOfTheDay": False, "showRoles": False},
                        "extensions": {"persistedQuery": {"version": 1, "sha256Hash": id_requete()}}}).encode("utf-8")
    rep = json.loads(obtenir(f"{BASE}/fr-fr/graphql", corps, {"Content-Type": "application/json", "Accept": "application/graphql-response+json,application/json;q=0.9",
                                                               "x-static": "false", "Referer": f"{BASE}/fr-fr/forever/{REGION}/armory/guild/{GUILDE}"}))
    if rep.get("errors"):
        raise RuntimeError("; ".join(str(e.get("message")) for e in rep["errors"]))
    g = (rep.get("data") or {}).get("Guild") or {}
    membres = []
    for m in g.get("roster") or []:
        c = (m or {}).get("character") or {}
        if not c.get("name"):
            continue
        adresse = (f"{c['name']}-{c['surname']}" if c.get("surname") else c["name"]).strip().lower().replace(" ", "-")
        fiche = {"adresse": adresse, "nom": c.get("name"), "surnom": c.get("surname"), "niveau": c.get("level"), "classe": ((c.get("class") or {}).get("enum") or "").lower() or None,
                 "race": (c.get("race") or {}).get("name"), "rang": (m.get("rank") or {}).get("rankId"), "ilvl": c.get("averageItemLevel"),
                 "armurerie": f"{BASE}/fr-fr/forever/{REGION}/armory/character/{urllib.parse.quote(adresse)}" if c.get("url") else None}
        membres.append({k: v for k, v in fiche.items() if v is not None})
    membres.sort(key=lambda x: (x.get("rang", 99), -(x.get("niveau") or 0), x["nom"]))
    return membres


def piece(it):
    """Une pièce portée, en bref : emplacement, objet, nom, qualité, niveau d'objet, icône (numéro du fichier), enchantements, stats en clair."""
    icone = next((a.get("value") for a in ((it.get("media") or {}).get("content") or {}).get("assets") or [] if a.get("key") == "icon"), None)
    m = re.search(r"/icons/\d+/(\d+)\.jpg", icone or "")
    p = {"s": (it.get("slot") or {}).get("type"), "id": it.get("id"), "n": it.get("name"), "q": ((it.get("quality") or {}).get("type") or "").lower() or None,
         "l": (it.get("level") or {}).get("value"), "i": int(m.group(1)) if m else None,
         "t": " ".join(x for x in [(it.get("item_subclass") or {}).get("name") if not it.get("is_subclass_hidden") else None, (it.get("inventory_type") or {}).get("name")] if x) or None,
         "e": [e.get("display_string") for e in it.get("enchantments") or [] if isinstance(e, dict) and e.get("display_string")] or None,
         "st": [((s.get("display") or {}).get("display_string")) for s in it.get("stats") or [] if isinstance(s, dict) and (s.get("display") or {}).get("display_string")] or None}
    return {k: v for k, v in p.items() if v is not None}


def page_perso(adresse, onglet=""):
    """L'état d'une page de l'armurerie d'un personnage (characterProfileInitialState), ou None."""
    page = obtenir(f"{BASE}/fr-fr/forever/{REGION}/armory/character/{urllib.parse.quote(adresse)}" + (f"/{onglet}" if onglet else ""))
    cle = "var characterProfileInitialState = "
    i = page.find(cle)
    return json.JSONDecoder().raw_decode(page, i + len(cle))[0] if i >= 0 else None


def num(motif, texte):
    m = re.search(motif, texte or "")
    return int(m.group(1)) if m else None


def arrondi(v):
    return (round(v, 1) if v != int(v) else int(v)) if isinstance(v, (int, float)) and not isinstance(v, bool) else v


def fiche_perso(c):
    """Ce que la page de personnage donne en plus de l'équipement : titre, rendu, talents, caractéristiques, métiers, rang JcJ."""
    f = {"maj": int(((c.get("lastUpdatedTimestamp") or {}).get("epoch") or 0) / 1000) or None, "titre": c.get("title"),
         "genre": ((c.get("gender") or {}).get("enum") or "").lower() or None}
    m = re.search(r"/character/(\d+(?:/\d+){1,2})-main", json.dumps(c.get("render") or {}) + json.dumps(c.get("media") or {}))
    f["rendu"] = m.group(1) if m else None
    # un arbre par spé où il y a des points, ses talents appris (l'armurerie ne donne pas les autres)
    f["talents"] = [{"id": s.get("id"), "n": s.get("name"), "pts": s.get("spentPoints"), "i": num(r"/icons/\d+/(\d+)\.jpg", (s.get("icon") or {}).get("url")),
                     "t": [[t.get("id"), t.get("name"), t.get("rank"), num(r"/icons/\d+/(\d+)\.jpg", (t.get("icon") or {}).get("url")), t.get("description")]
                           for t in s.get("talents") or [] if isinstance(t, dict)]}
                    for s in c.get("specs") or [] if isinstance(s, dict) and (s.get("spentPoints") or 0) > 0]
    st = {}
    for g in (c.get("stats") or {}).get("groups") or []:
        for x in g.get("stats") or []:
            k, v = STATS.get(x.get("enum")), x.get("value") or {}
            if not k:
                if x.get("enum") == "DAMAGE" and (v.get("min") or {}).get("value") is not None:
                    st["deg"] = [int(v["min"]["value"]), int((v.get("max") or {}).get("value") or v["min"]["value"])]
                continue
            if v.get("value") is not None:
                st[k] = arrondi(v["value"])
    f["stats"] = st
    f["metiers"] = [[LIGNES.get(p.get("id"), p.get("name")), ((p.get("tiers") or [{}])[-1]).get("skillPoints"), ((p.get("tiers") or [{}])[-1]).get("maxSkillPoints")]
                    for k in ("primaries", "secondaries") for p in (c.get("professions") or {}).get(k) or [] if isinstance(p, dict)]
    pvp = c.get("pvp") or {}
    f["jcj"] = {"rang": (pvp.get("rank") or {}).get("value"), "vh": (pvp.get("honorableKills") or {}).get("value")}
    return {k: v for k, v in f.items() if v not in (None, [], {})}


def fiche_onglets(pages):
    """Les quatre autres onglets : mascottes et montures obtenues (et combien en tout), champs de bataille, réputations."""
    f = {}
    pets = (pages.get("collections/pets") or {}).get("pets") or {}
    f["mascottes"] = {"total": len(pets.get("pets") or []), "L": [[p.get("id"), p.get("name"), ((p.get("quality") or {}).get("enum") or "").lower(),
                      num(r"creature-display-(\d+)\.jpg", (p.get("render") or {}).get("url")), p.get("level"), (p.get("family") or {}).get("name"),
                      num(r"/icons/\d+/(\d+)\.jpg", (p.get("icon") or {}).get("url"))]
                      for p in pets.get("pets") or [] if isinstance(p, dict) and p.get("collected")]}
    mts = (pages.get("collections/mounts") or {}).get("mounts") or {}
    f["montures"] = {"total": len(mts.get("mounts") or []), "L": [[x.get("id"), x.get("name"), num(r"creature-display-(\d+)\.jpg", (x.get("render") or {}).get("url"))]
                     for x in mts.get("mounts") or [] if isinstance(x, dict) and x.get("collected")]}
    pvp = (pages.get("pvp") or {}).get("pvp") or {}
    f["bg"] = [[b.get("name"), b.get("games"), b.get("winCount")] for b in pvp.get("battlegrounds") or [] if isinstance(b, dict)]
    rep = (pages.get("reputation") or {}).get("reputations") or {}
    f["reputs"] = [[g.get("name"), [[x.get("name"), (x.get("standingType") or {}).get("enum"), x.get("standing"), x.get("value"), x.get("maxValue")]
                    for x in g.get("reputations") or [] if isinstance(x, dict)]] for g in rep.get("reputations") or [] if isinstance(g, dict)]
    return f


def cle_fiche(adresse):
    """Le nom du fichier de la fiche (data/fiches/<clé>.json) : une adresse peut porter des lettres accentuées (« titøu »)."""
    return hashlib.sha1(adresse.encode("utf-8")).hexdigest()[:12]


def lire_fiche(cle):
    try:
        return json.loads((FICHES / f"{cle}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def relire(adresse, ancienne, avec_onglets):
    """Relit un membre : (pièces, spé, fiche, onglets relus ?) ; la page de personnage toujours, les quatre autres onglets si l'armurerie a changé
    depuis leur dernière lecture (et que le passage en a encore le droit). Un onglet qui échoue garde l'ancienne lecture."""
    etat = page_perso(adresse)
    if etat is None:
        return None
    c = (etat or {}).get("character") or {}
    # la spé : l'arbre qui a le plus de points (l'armurerie marque « active » tous ceux qui en ont) ; « » sans talent
    specs = [s for s in c.get("specs") or [] if isinstance(s, dict) and s.get("id") and (s.get("spentPoints") or 0) > 0]
    spe = max(specs, key=lambda s: s.get("spentPoints") or 0)["id"] if specs else ""
    pieces = [piece(it) for it in (c.get("gear") or {}).values() if isinstance(it, dict) and it.get("id")]
    fiche = fiche_perso(c)
    ancienne = ancienne or {}
    for k in ("mascottes", "montures", "reputs", "o"):  # les onglets de la dernière lecture
        if k in ancienne:
            fiche[k] = ancienne[k]
    if "bg" in (ancienne.get("jcj") or {}):
        fiche["bg"] = ancienne["jcj"]["bg"]
    relus = False
    if avec_onglets and (ancienne.get("o") != fiche.get("maj") or not fiche.get("maj")):
        try:
            pages = {o: page_perso(adresse, o) for o in ONGLETS}
            if any(v is None for v in pages.values()):
                raise ValueError("onglet sans fiche")
            fiche.update(fiche_onglets(pages))
            fiche["o"] = fiche.get("maj")
            relus = True
        except Exception as err:  # un onglet refusé : la fiche garde l'ancienne lecture, on réessaiera
            print(f"  {adresse} (onglets) : {type(err).__name__}")
    # le cadre du personnage sur son rendu (Melvin, 14/12 : un elfe de la nuit coupé, « que ça ne se reproduise sur aucun membre ») : remesuré quand
    # l'armurerie a changé (une autre arme, une autre tenue), sinon gardé
    if fiche.get("rendu"):
        if ancienne.get("cadre") and ancienne.get("rendu") == fiche["rendu"] and ancienne.get("cadreDe") == fiche.get("maj"):
            fiche["cadre"], fiche["cadreDe"] = ancienne["cadre"], ancienne.get("cadreDe")
        else:
            try:
                c = cadre_png(octets(f"https://render.worldofwarcraft.com/forever-{REGION}/character/{fiche['rendu']}-main-raw.png"))
                if c:
                    fiche["cadre"], fiche["cadreDe"] = c, fiche.get("maj")
            except Exception as err:  # l'image refusée : le site prend sa marge large
                print(f"  {adresse} (rendu) : {type(err).__name__}")
                if ancienne.get("cadre") and ancienne.get("rendu") == fiche["rendu"]:
                    fiche["cadre"], fiche["cadreDe"] = ancienne["cadre"], ancienne.get("cadreDe")
    if "bg" in fiche:  # les champs de bataille vont avec le rang JcJ
        fiche.setdefault("jcj", {})["bg"] = fiche.pop("bg")
    return pieces, spe, {k: v for k, v in fiche.items() if v not in (None, [], {})}, relus


def maj_equipement(membres):
    """Relit la fiche de ceux qui en ont besoin (nouveaux, niveau d'objet ou niveau changé, sans fiche, lus il y a plus de 2 h), 40 au plus ;
    écrit data/equipement.json et data/fiches/ si quelque chose change. Un membre dont l'armurerie ne donne pas le niveau d'objet prend celui de
    son équipement (calculé), avant et après la relecture."""
    ancien = json.loads(EQUIPEMENT.read_text(encoding="utf-8")) if EQUIPEMENT.exists() else {}
    persos = json.loads(json.dumps(ancien.get("persos") or {}))  # une copie : l'ancien sert à savoir si quelque chose a changé
    presents = {m["adresse"] for m in membres if m.get("adresse") and m.get("armurerie")}
    persos = {k: v for k, v in persos.items() if k in presents}  # un membre parti s'en va
    maintenant = time.time()
    niveaux = table_niveaux()
    roster = {m["adresse"] for m in membres if m.get("ilvl") is not None}  # ceux dont l'armurerie donne encore le niveau d'objet

    def calculer(m):
        e = persos.get(m.get("adresse"))
        if not e:
            return
        poser_niveaux(e.get("pieces"), niveaux)
        if m["adresse"] not in roster:
            v = moyenne(e.get("pieces"))
            if v is None:
                m.pop("ilvl", None)
            else:
                m["ilvl"] = v
            e["ilvl"] = v
    for m in membres:
        calculer(m)

    def priorite(m):
        e = persos.get(m["adresse"])
        if not e:
            return (0, 0)
        # une fiche annoncée dont le fichier manque (14/12 : un passage l'avait lue sans l'enregistrer) se relit tout de suite
        if (e.get("ilvl") != m.get("ilvl") or e.get("niveau") != m.get("niveau") or "spe" not in e or not e.get("fiche")
                or not (FICHES / f"{e['fiche']}.json").exists() or e.get("v") != VERSION):
            return (1, e.get("lu") or 0)
        if maintenant - (e.get("lu") or 0) > RELIRE:
            return (2, e.get("lu") or 0)
        return None
    file = sorted((m for m in membres if m.get("adresse") in presents and priorite(m) is not None), key=priorite)[:MAX_FICHES]
    lus = onglets = ecrites = 0
    for m in file:
        cle = cle_fiche(m["adresse"])
        ancienne = lire_fiche(cle)
        try:
            res = relire(m["adresse"], ancienne, onglets < MAX_ONGLETS)
        except Exception as err:  # une fiche absente ou refusée : on garde l'ancienne, on réessaiera
            print(f"  {m['nom']} : {type(err).__name__}")
            continue
        if res is None:
            continue
        pieces, spe, fiche, relus = res
        onglets += relus
        if fiche != ancienne:
            FICHES.mkdir(parents=True, exist_ok=True)
            (FICHES / f"{cle}.json").write_text(json.dumps(fiche, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            ecrites += 1
        persos[m["adresse"]] = {"lu": int(maintenant), "ilvl": m.get("ilvl"), "niveau": m.get("niveau"), "spe": spe, "pieces": pieces, "fiche": cle, "v": VERSION}
        calculer(m)
        lus += 1
    # les fiches des membres partis s'en vont
    gardees = {cle_fiche(a) for a in presents}
    for f in FICHES.glob("*.json") if FICHES.exists() else []:
        if f.stem not in gardees:
            f.unlink()
            ecrites += 1
    if persos == (ancien.get("persos") or {}):
        print(f"Équipement : rien de changé ({lus} fiche(s) relue(s), {onglets} avec leurs onglets, {ecrites} fichier(s) de fiche écrit(s)).")
        return
    d = {"_meta": {"source": "Armurerie officielle de Blizzard (publique), fiche de chaque personnage, relue par GitHub Actions",
                   "updated": datetime.now(timezone.utc).date().isoformat()},
         "maj": datetime.now(timezone.utc).isoformat(timespec="seconds"), "region": REGION, "persos": persos}
    EQUIPEMENT.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Équipement : {lus} fiche(s) relue(s), {onglets} avec leurs onglets, {ecrites} fichier(s) de fiche écrit(s), {len(persos)} perso(s) en tout.")


def main():
    try:
        membres = roster()
    except Exception as err:  # l'armurerie ne répond pas ou a changé : on réessaiera au prochain passage, sans faire échouer le robot
        print(f"::warning::Armurerie injoignable ({type(err).__name__} : {err}) : rien de changé, on réessaiera.")
        return 0
    if not membres:
        print("Liste vide : rien d'écrit.")
        return 0
    try:  # d'abord l'équipement : le niveau d'objet que l'armurerie ne donne plus en vient
        maj_equipement(membres)
    except Exception as err:
        print(f"::warning::Équipement non relu ({type(err).__name__} : {err}) : on réessaiera.")
    ancien = json.loads(SORTIE.read_text(encoding="utf-8")) if SORTIE.exists() else {}
    if ancien.get("membres") == membres:
        print(f"{len(membres)} membres, rien de changé.")
    else:
        d = {"_meta": {"source": "Armurerie officielle de Blizzard (publique), relue par GitHub Actions", "updated": datetime.now(timezone.utc).date().isoformat()},
             "maj": datetime.now(timezone.utc).isoformat(timespec="seconds"), "membres": membres}
        SORTIE.parent.mkdir(parents=True, exist_ok=True)
        SORTIE.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{len(membres)} membres écrits.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
