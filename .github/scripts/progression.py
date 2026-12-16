"""La progression de La Bonne Franquette en raid, d'après Warcraft Logs (API v2, données publiques), pour la rubrique Progression du site.
Lancé par GitHub Actions avec le robot des Membres (.github/workflows/membres.yml), deux fois par heure. Identifiants du client de l'API dans les
secrets du dépôt WCL_ID et WCL_SECRET (créés par Melvin sur Warcraft Logs, 16/12) : sans eux, le script ne fait rien.
Écrit data/progression.json, et seulement quand quelque chose a changé :
  { maj, site, guilde { id, nom, serveur, region }, rangs { <zone>: { <taille>: { monde, region, serveur } } },
    rapports: [ { code, titre, par, debut, fin, zone, combats: [ [combat, rencontre, taille, difficulté, tué 1|0, pourcentage, début, fin, phase] ] } ] }
  (heures en millisecondes UNIX ; un combat = un essai sur un boss, les monstres entre deux boss n'y sont pas).
Un rapport déjà lu ne se relit que si sa fin a bougé (journal envoyé en direct pendant la soirée). Les noms français des boss et des raids sont
dans site.json > progression, la page les pose. Python standard, aucune dépendance."""
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
SORTIE = RACINE / "data" / "progression.json"
SITE = RACINE / "site.json"
UA = "LBF-site-de-guilde/1.0 (+https://tokxity05.github.io/la-bonne-franquette/)"
GUILDE_DEFAUT = {"id": 833358, "nom": "La Bonne Franquette", "royaume": "normal", "region": "EU", "site": "https://fr.forever.warcraftlogs.com"}
# Le jeton (OAuth, client credentials) et l'adresse de l'API, par paires : la documentation de Warcraft Logs Forever donne le jeton sur son site
# (forever…/oauth/token) et l'API sur celui de Classic (classic…/api/v2/client ; forever…/api/v2/client répond 404, relevé le 17/12) ; la
# première paire qui connaît la guilde sous son nom est gardée, chaque essai est écrit dans le journal du passage
PAIRES = [("https://forever.warcraftlogs.com/oauth/token", "https://classic.warcraftlogs.com/api/v2/client"),
          ("https://classic.warcraftlogs.com/oauth/token", "https://classic.warcraftlogs.com/api/v2/client"),
          ("https://www.warcraftlogs.com/oauth/token", "https://classic.warcraftlogs.com/api/v2/client"),
          ("https://www.warcraftlogs.com/oauth/token", "https://www.warcraftlogs.com/api/v2/client")]
PAGES_MAX = 10      # 100 rapports par page
LOT = 8             # rapports lus par requête (alias GraphQL)
CODE = re.compile(r"^[A-Za-z0-9]{8,32}$")


class Refus(Exception):
    pass


def poster(url, corps, entetes):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(entetes)
    req = urllib.request.Request(url, data=corps, headers=h, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        texte = e.read().decode("utf-8", "replace")[:200]
        raise Refus(f"HTTP {e.code} sur {url} : {texte}") from None
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        raise Refus(f"{type(e).__name__} sur {url}") from None


def jeton(url, ident, secret):
    auth = base64.b64encode(f"{ident}:{secret}".encode("utf-8")).decode("ascii")
    d = poster(url, b"grant_type=client_credentials", {"Authorization": f"Basic {auth}", "Content-Type": "application/x-www-form-urlencoded"})
    if not d.get("access_token"):
        raise Refus(f"pas de jeton dans la réponse de {url}")
    return d["access_token"]


def requete(api, jt, q, variables=None):
    time.sleep(0.5)
    d = poster(api, json.dumps({"query": q, "variables": variables or {}}).encode("utf-8"),
               {"Authorization": f"Bearer {jt}", "Content-Type": "application/json"})
    if d.get("errors"):
        raise Refus("GraphQL : " + "; ".join(str(x.get("message")) for x in d["errors"][:3]))
    return d.get("data") or {}


CHAMPS_GUILDE = "id name server { name slug region { compactName } }"


def trouver_api(ident, secret, cfg):
    """La première paire jeton + API qui connaît la guilde : par son numéro, sinon par son nom, son royaume et sa région."""
    jetons = {}
    for url_jeton, api in PAIRES:
        if url_jeton not in jetons:
            try:
                jetons[url_jeton] = jeton(url_jeton, ident, secret)
                print(f"  jeton : {url_jeton} (accordé)")
            except Refus as e:
                jetons[url_jeton] = None
                print(f"  jeton : {url_jeton} : {e}")
        jt = jetons[url_jeton]
        if not jt:
            continue
        try:
            g = (requete(api, jt, "query($g: Int) { guildData { guild(id: $g) { " + CHAMPS_GUILDE + " } } }", {"g": cfg["id"]})
                 .get("guildData") or {}).get("guild")
            if not (g and str(g.get("name", "")).casefold() == cfg["nom"].casefold()):
                print(f"  {api} : guilde {cfg['id']} = {(g or {}).get('name')!r}, recherche par nom")
                g = (requete(api, jt, "query($n: String, $s: String, $r: String) { guildData { guild(name: $n, serverSlug: $s, serverRegion: $r) { "
                             + CHAMPS_GUILDE + " } } }", {"n": cfg["nom"], "s": cfg["royaume"], "r": cfg["region"]}).get("guildData") or {}).get("guild")
        except Refus as e:
            print(f"  {api} : {e}")
            continue
        if g and str(g.get("name", "")).casefold() == cfg["nom"].casefold():
            return api, jt, g
        print(f"  {api} : la guilde n'y est pas ({(g or {}).get('name')!r})")
    raise Refus("aucune paire jeton + API ne connaît la guilde")


def config():
    """site.json > progression.wcl (la guilde sur Warcraft Logs) et le nom de la guilde, pour la reconnaître."""
    try:
        s = json.loads(SITE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        s = {}
    p = (s.get("progression") or {}).get("wcl") or {}
    return {"id": int(p.get("guilde") or GUILDE_DEFAUT["id"]), "nom": (s.get("guilde") or {}).get("nom") or GUILDE_DEFAUT["nom"],
            "royaume": p.get("royaume") or GUILDE_DEFAUT["royaume"], "region": p.get("region") or GUILDE_DEFAUT["region"],
            "site": p.get("site") or GUILDE_DEFAUT["site"]}


def lire_ancien():
    try:
        return json.loads(SORTIE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def liste_rapports(api, jt, gid):
    q = ("query($g: Int, $p: Int) { reportData { reports(guildID: $g, limit: 100, page: $p) { has_more_pages "
         "data { code title startTime endTime owner { name } zone { id } } } } }")
    L, page = [], 1
    while page <= PAGES_MAX:
        r = (requete(api, jt, q, {"g": gid, "p": page}).get("reportData") or {}).get("reports") or {}
        L += [x for x in (r.get("data") or []) if x and CODE.match(str(x.get("code") or ""))]
        if not r.get("has_more_pages"):
            break
        page += 1
    return L


def combats_de(api, jt, codes):
    """Les essais sur des boss de chaque rapport, par lots (un alias GraphQL par rapport)."""
    champs = "fights(killType: Encounters, translate: false) { id encounterID size difficulty kill fightPercentage lastPhase startTime endTime }"
    sortie = {}
    for i in range(0, len(codes), LOT):
        lot = codes[i:i + LOT]
        corps = " ".join(f'r{k}: report(code: "{c}") {{ startTime {champs} }}' for k, c in enumerate(lot))
        d = requete(api, jt, "query { reportData { " + corps + " } }").get("reportData") or {}
        for k, c in enumerate(lot):
            r = d.get(f"r{k}") or {}
            t0 = r.get("startTime") or 0
            L = []
            for f in r.get("fights") or []:
                if not f or not f.get("encounterID"):
                    continue
                pct = f.get("fightPercentage")
                L.append([f.get("id"), f["encounterID"], f.get("size"), f.get("difficulty"), 1 if f.get("kill") else 0,
                          round(pct, 2) if isinstance(pct, (int, float)) else None,
                          int(t0 + (f.get("startTime") or 0)), int(t0 + (f.get("endTime") or 0)), f.get("lastPhase")])
            sortie[c] = L
    return sortie


def rangs(api, jt, gid, cles):
    """Le rang de progression de la guilde par zone et par taille de raid (monde, région, royaume) ; rien quand Warcraft Logs n'en donne pas."""
    sortie = {}
    for zone, taille in sorted(cles):
        q = ("query($g: Int, $z: Int, $s: Int) { guildData { guild(id: $g) { zoneRanking(zoneId: $z) { progress(size: $s) { "
             "worldRank { number } regionRank { number } serverRank { number } } } } } }")
        try:
            p = ((((requete(api, jt, q, {"g": gid, "z": zone, "s": taille}).get("guildData") or {}).get("guild") or {}).get("zoneRanking") or {})
                 .get("progress") or {})
        except Refus as e:
            print(f"  rang {zone}/{taille} : {e}")
            continue
        r = {k: (p.get(c) or {}).get("number") for k, c in (("monde", "worldRank"), ("region", "regionRank"), ("serveur", "serverRank"))}
        if any(r.values()):
            sortie.setdefault(str(zone), {})[str(taille)] = r
    return sortie


def main():
    ident, secret = os.environ.get("WCL_ID", "").strip(), os.environ.get("WCL_SECRET", "").strip()
    if not ident or not secret:
        print("::warning::Progression : identifiants de Warcraft Logs absents (secrets WCL_ID et WCL_SECRET).")
        return 0
    cfg = config()
    try:
        api, jt, g = trouver_api(ident, secret, cfg)
        cfg["id"] = int(g.get("id") or cfg["id"])
        print(f"Warcraft Logs : {api} (guilde {cfg['id']}, {g.get('name')}, {((g.get('server') or {}).get('name'))})")
        ancien = lire_ancien()
        garde = {r["code"]: r for r in ancien.get("rapports") or [] if isinstance(r, dict) and r.get("code")}
        liste = liste_rapports(api, jt, cfg["id"])
        a_lire = [r["code"] for r in liste if r["code"] not in garde or garde[r["code"]].get("fin") != int(r.get("endTime") or 0)]
        lus = combats_de(api, jt, a_lire) if a_lire else {}
        rapports = []
        for r in sorted(liste, key=lambda x: x.get("startTime") or 0, reverse=True):
            c = r["code"]
            combats = lus[c] if c in lus else (garde.get(c) or {}).get("combats") or []
            rapports.append({"code": c, "titre": r.get("title") or "", "par": (r.get("owner") or {}).get("name"), "debut": int(r.get("startTime") or 0),
                             "fin": int(r.get("endTime") or 0), "zone": (r.get("zone") or {}).get("id"), "combats": combats})
        zones = {}
        for r in rapports:
            for f in r["combats"]:
                if r["zone"] and f[2]:
                    zones[(r["zone"], f[2])] = 1
        rg = rangs(api, jt, cfg["id"], zones.keys())
        try:
            lim = requete(api, jt, "{ rateLimitData { limitPerHour pointsSpentThisHour } }").get("rateLimitData") or {}
            print(f"Points de l'API : {lim.get('pointsSpentThisHour')} / {lim.get('limitPerHour')} cette heure")
        except Refus:
            pass
    except Refus as e:
        print(f"::warning::Progression : Warcraft Logs injoignable ({e}). Le fichier reste tel quel.")
        return 0
    serveur = g.get("server") or {}
    d = {"site": cfg["site"], "guilde": {"id": cfg["id"], "nom": g.get("name"), "serveur": serveur.get("name"),
                                         "region": (serveur.get("region") or {}).get("compactName")},
         "rangs": rg, "rapports": rapports}
    sans_maj = {k: v for k, v in ancien.items() if k != "maj"}
    if sans_maj == d:
        print(f"Progression : rien de neuf ({len(rapports)} rapports, {sum(len(r['combats']) for r in rapports)} essais).")
        return 0
    d = {"maj": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), **d}
    SORTIE.parent.mkdir(parents=True, exist_ok=True)
    tmp = SORTIE.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(SORTIE)
    print(f"Progression écrite : {len(rapports)} rapports, {sum(len(r['combats']) for r in rapports)} essais ({len(a_lire)} rapport(s) relu(s)).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
