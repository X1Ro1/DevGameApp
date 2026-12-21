import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
CHARS_IMG_DIR = ROOT / "public" / "images" / "chars"
CHARS_IMG_DIR.mkdir(parents=True, exist_ok=True)

ANILIST_URL = "https://graphql.anilist.co"
USER_AGENT = "AnimeBattleDraft/1.0 (+local-game-asset-builder)"

MEDIA_QUERY = """
query ($search: String, $page: Int) {
  Media(search: $search, type: ANIME, sort: [POPULARITY_DESC]) {
    id
    title {
      romaji
      english
      native
    }
    characters(page: $page, perPage: 25, sort: [ROLE, FAVOURITES_DESC]) {
      pageInfo {
        hasNextPage
      }
      nodes {
        id
        name {
          full
          native
          alternative
          alternativeSpoiler
        }
        image {
          large
          medium
        }
      }
    }
  }
}
"""

CHAR_SEARCH_QUERY = """
query ($search: String) {
  Page(page: 1, perPage: 10) {
    characters(search: $search, sort: [FAVOURITES_DESC]) {
      id
      name {
        full
        native
        alternative
        alternativeSpoiler
      }
      image {
        large
        medium
      }
      media(type: ANIME, perPage: 10, sort: [POPULARITY_DESC]) {
        nodes {
          id
          title {
            romaji
            english
          }
        }
      }
    }
  }
}
"""


def norm(s: str) -> str:
    if not s:
        return ""
    s = s.lower()
    replacements = [
        ("☆", " "),
        ("★", " "),
        ("×", "x"),
        ("ü", "u"),
        ("é", "e"),
        ("ō", "o"),
        ("ū", "u"),
        ("ā", "a"),
        ("ī", "i"),
        ("ē", "e"),
        ("'", ""),
        ("’", ""),
        (".", ""),
        ("-", " "),
        ("_", " "),
        ("(", " "),
        (")", " "),
    ]
    for a, b in replacements:
        s = s.replace(a, b)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def norm_loose(s: str) -> str:
    """Fold Japanese romanization variants like ou/o, uu/u, sh/s? keep gentle."""
    s = norm(s)
    s = s.replace("ou", "o").replace("uu", "u").replace("oo", "o").replace("ii", "i")
    s = s.replace("tch", "ch").replace("dzu", "zu")
    return s


def name_variants(name: str) -> set[str]:
    out = set()
    n = norm(name)
    if not n:
        return out
    out.add(n)
    out.add(norm_loose(n))
    parts = n.split()
    if len(parts) == 2:
        rev = f"{parts[1]} {parts[0]}"
        out.add(rev)
        out.add(norm_loose(rev))
    return out


def anilist_post(query: str, variables: dict, retries: int = 5):
    payload = json.dumps({"query": query, "variables": variables}).encode("utf-8")
    for attempt in range(retries):
        req = urllib.request.Request(
            ANILIST_URL,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                retry_after = int(e.headers.get("Retry-After", "30"))
                wait = min(max(retry_after, 5), 65)
                print(f"  [AniList 429] Waiting {wait}s...", flush=True)
                time.sleep(wait)
                continue
            if 500 <= e.code < 600:
                time.sleep(2 + attempt * 2)
                continue
            body = e.read().decode("utf-8", errors="ignore")
            print(f"  [AniList HTTP {e.code}] {body[:200]}", flush=True)
            return None
        except Exception as ex:
            time.sleep(2 + attempt * 2)
            if attempt == retries - 1:
                print(f"  [AniList ERR] {ex}", flush=True)
    return None


def fetch_anime_char_pool(anime: dict) -> tuple[list[dict], set[int]]:
    seen_char_ids = set()
    pool = []
    media_ids = set()
    for title in anime.get("searchTitles", [anime["enTitle"]]):
        for page in range(1, 5):
            data = anilist_post(MEDIA_QUERY, {"search": title, "page": page})
            time.sleep(0.55)
            if not data or not data.get("data") or not data["data"].get("Media"):
                break
            media = data["data"]["Media"]
            media_ids.add(media["id"])
            nodes = media.get("characters", {}).get("nodes", []) or []
            for node in nodes:
                cid = node["id"]
                if cid in seen_char_ids:
                    continue
                seen_char_ids.add(cid)
                pool.append(node)
            if not media.get("characters", {}).get("pageInfo", {}).get("hasNextPage"):
                break
    return pool, media_ids


def node_names(node: dict) -> tuple[set[str], set[str]]:
    exact = set()
    loose = set()
    nobj = node.get("name") or {}
    cands = [nobj.get("full") or ""]
    cands.extend(nobj.get("alternative") or [])
    cands.extend(nobj.get("alternativeSpoiler") or [])
    for c in cands:
        if not c:
            continue
        nv = norm(c)
        exact.add(nv)
        loose.add(norm_loose(nv))
        parts = nv.split()
        if len(parts) == 2:
            exact.add(f"{parts[1]} {parts[0]}")
            loose.add(norm_loose(f"{parts[1]} {parts[0]}"))
    return exact, loose


def is_default_img(url: str) -> bool:
    return not url or "default.jpg" in url or "default.png" in url


def match_in_pool(char: dict, pool: list[dict]):
    targets = [char["nameEn"]] + (char.get("aliases") or [])
    target_exact = set()
    target_loose = set()
    for t in targets:
        n = norm(t)
        target_exact.add(n)
        target_loose.add(norm_loose(n))
        parts = n.split()
        if len(parts) == 2:
            target_exact.add(f"{parts[1]} {parts[0]}")
            target_loose.add(norm_loose(f"{parts[1]} {parts[0]}"))

    # Pass 1: exact normalized match
    for node in pool:
        ex, _ = node_names(node)
        if target_exact & ex:
            return node

    # Pass 2: loose romanization match
    for node in pool:
        _, lo = node_names(node)
        if target_loose & lo:
            return node

    # Pass 3: unambiguous full-token subset match (e.g. "Asuka Langley Souryuu" vs "Asuka Langley")
    best = None
    best_score = 0
    for node in pool:
        ex, lo = node_names(node)
        all_names = ex | lo
        for t in target_loose:
            t_tokens = set(t.split())
            if not t_tokens or (len(t_tokens) == 1 and len(t) < 4):
                continue
            for n in all_names:
                n_tokens = set(n.split())
                if not n_tokens:
                    continue
                if t_tokens.issubset(n_tokens) or (len(n_tokens) >= 2 and n_tokens.issubset(t_tokens)):
                    score = len(t_tokens & n_tokens) * 10 - abs(len(t_tokens) - len(n_tokens))
                    if score > best_score:
                        best_score = score
                        best = node
    if best and best_score >= 10:
        return best
    return None


def fallback_char_search(char: dict, anime: dict, media_ids: set[int]):
    keywords = [norm(t) for t in anime.get("searchTitles", [anime["enTitle"]])]
    base_kw = [k.split(":")[0].strip() for k in keywords if k]
    queries = [char["nameEn"]] + (char.get("aliases") or [])[:2]
    for q in queries:
        data = anilist_post(CHAR_SEARCH_QUERY, {"search": q})
        time.sleep(0.55)
        nodes = (((data or {}).get("data") or {}).get("Page") or {}).get("characters") or []
        for node in nodes:
            media_nodes = ((node.get("media") or {}).get("nodes")) or []
            matched_media = False
            for m in media_nodes:
                if m.get("id") in media_ids:
                    matched_media = True
                    break
                mt = norm((m.get("title") or {}).get("romaji") or "")
                me = norm((m.get("title") or {}).get("english") or "")
                for bk in base_kw:
                    if len(bk) >= 4 and (bk in mt or bk in me or (mt and mt in bk)):
                        matched_media = True
                        break
                if matched_media:
                    break
            if matched_media:
                return node
    return None


def download_image(url: str, dest: Path, retries: int = 3) -> bool:
    if dest.exists() and dest.stat().st_size > 1200:
        return True
    for attempt in range(retries):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = resp.read()
                if len(data) < 800:
                    return False
                dest.write_bytes(data)
                return True
        except Exception:
            time.sleep(1.5 + attempt)
    return False


def main():
    anime_list = json.loads((DATA_DIR / "anime.json").read_text(encoding="utf-8"))
    anime_map = {a["id"]: a for a in anime_list}

    chars = []
    for part in ("roster_part1.json", "roster_part2.json", "roster_part3.json"):
        chars.extend(json.loads((DATA_DIR / part).read_text(encoding="utf-8")))

    print(f"Loaded {len(anime_list)} anime and {len(chars)} characters.", flush=True)

    # Check if we already have cached matches to speed up retries
    cache_path = DATA_DIR / "fetch_cache.json"
    cache = {}
    if cache_path.exists():
        cache = json.loads(cache_path.read_text(encoding="utf-8"))

    by_anime = {}
    for c in chars:
        by_anime.setdefault(c["animeId"], []).append(c)

    missing = []
    resolved = {}

    for idx, anime in enumerate(anime_list, 1):
        aid = anime["id"]
        roster = by_anime.get(aid, [])
        need_lookup = [c for c in roster if c["id"] not in cache or is_default_img(cache[c["id"]].get("remoteImage", ""))]
        if not need_lookup:
            print(f"[{idx:02d}/{len(anime_list)}] {anime['ruTitle']} — all {len(roster)} cached.", flush=True)
            for c in roster:
                resolved[c["id"]] = cache[c["id"]]
            continue

        print(f"[{idx:02d}/{len(anime_list)}] Fetching {anime['ruTitle']} ({len(need_lookup)}/{len(roster)} to match)...", flush=True)
        pool, media_ids = fetch_anime_char_pool(anime)
        print(f"    Pool size: {len(pool)} characters across {len(media_ids)} media IDs", flush=True)

        for c in roster:
            if c["id"] in cache and not is_default_img(cache[c["id"]].get("remoteImage", "")):
                resolved[c["id"]] = cache[c["id"]]
                continue
            node = match_in_pool(c, pool)
            method = "pool"
            if not node:
                node = fallback_char_search(c, anime, media_ids)
                method = "search"
            if node:
                img = node.get("image") or {}
                url = img.get("large") or img.get("medium") or ""
                if not is_default_img(url):
                    entry = {
                        "anilistId": node["id"],
                        "matchedName": (node.get("name") or {}).get("full"),
                        "remoteImage": url,
                        "method": method,
                    }
                    cache[c["id"]] = entry
                    resolved[c["id"]] = entry
                else:
                    missing.append({"id": c["id"], "anime": anime["ruTitle"], "nameEn": c["nameEn"], "reason": "default_image"})
                    print(f"    [WARN default img] {c['nameRu']} ({c['nameEn']})", flush=True)
            else:
                missing.append({"id": c["id"], "anime": anime["ruTitle"], "nameEn": c["nameEn"], "reason": "not_found"})
                print(f"    [MISS] {c['nameRu']} ({c['nameEn']})", flush=True)

        cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")

    # Download all resolved images locally in parallel
    print(f"\nDownloading {len(resolved)} images locally...", flush=True)
    failed_dl = []
    with ThreadPoolExecutor(max_workers=10) as ex:
        fut_map = {}
        for c in chars:
            info = resolved.get(c["id"])
            if not info:
                continue
            url = info["remoteImage"]
            ext = ".png" if url.lower().endswith(".png") else ".jpg"
            dest = CHARS_IMG_DIR / f"{c['id']}{ext}"
            fut_map[ex.submit(download_image, url, dest)] = (c["id"], dest, url)

        done = 0
        for fut in as_completed(fut_map):
            cid, dest, url = fut_map[fut]
            ok = fut.result()
            done += 1
            if ok:
                resolved[cid]["localImage"] = f"/images/chars/{dest.name}"
            else:
                failed_dl.append({"id": cid, "url": url})
            if done % 50 == 0 or done == len(fut_map):
                print(f"  Downloaded {done}/{len(fut_map)}...", flush=True)

    # Compile final characters.json
    final_chars = []
    for c in chars:
        info = resolved.get(c["id"]) or {}
        anime = anime_map[c["animeId"]]
        final_chars.append({
            "id": c["id"],
            "animeId": c["animeId"],
            "animeRu": anime["ruTitle"],
            "animeShort": anime["short"],
            "animeAccent": anime["accent"],
            "nameRu": c["nameRu"],
            "nameEn": c["nameEn"],
            "image": info.get("localImage") or info.get("remoteImage") or "",
            "remoteImage": info.get("remoteImage") or "",
            "stats": c["stats"],
            "ability": c["ability"],
        })

    (DATA_DIR / "characters.json").write_text(json.dumps(final_chars, ensure_ascii=False, indent=2), encoding="utf-8")
    report = {
        "totalAnime": len(anime_list),
        "totalCharacters": len(final_chars),
        "matchedWithImage": sum(1 for x in final_chars if x["image"]),
        "missing": missing,
        "failedDownloads": failed_dl,
    }
    (DATA_DIR / "fetch_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== DONE ===", flush=True)
    print(f"Matched: {report['matchedWithImage']}/{report['totalCharacters']}", flush=True)
    print(f"Missing: {len(missing)} | Failed downloads: {len(failed_dl)}", flush=True)
    if missing:
        print("Missing entries:", json.dumps(missing, ensure_ascii=False), flush=True)
    if failed_dl:
        print("Failed downloads:", json.dumps(failed_dl, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
