import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PUBLIC = ROOT

anime = json.loads((DATA / "anime.json").read_text(encoding="utf-8"))
anime_ids = {a["id"] for a in anime}
assert len(anime) == 31, f"Expected 31 anime, got {len(anime)}"

chars_path = DATA / "characters.json"
if chars_path.exists():
    chars = json.loads(chars_path.read_text(encoding="utf-8"))
else:
    chars = []
    for p in ("roster_part1.json", "roster_part2.json", "roster_part3.json"):
        chars.extend(json.loads((DATA / p).read_text(encoding="utf-8")))

seen_ids = set()
stat_keys = {"str", "spd", "agi", "abl", "iq", "sta", "lck", "wil"}
ability_types = {"shield", "burst", "crit", "blitz", "counter", "drain", "regen", "mind", "hax", "summon", "buff", "will"}
errors = []

for c in chars:
    cid = c["id"]
    if cid in seen_ids:
        errors.append(f"Duplicate id: {cid}")
    seen_ids.add(cid)
    if c["animeId"] not in anime_ids:
        errors.append(f"Unknown animeId {c['animeId']} on {cid}")
    if set(c["stats"].keys()) != stat_keys:
        errors.append(f"Invalid stats keys on {cid}: {c['stats']}")
    for k, v in c["stats"].items():
        if not isinstance(v, int) or not (1 <= v <= 100):
            errors.append(f"Stat out of range on {cid}.{k}={v}")
    ab = c.get("ability") or {}
    if ab.get("type") not in ability_types:
        errors.append(f"Invalid ability type on {cid}: {ab.get('type')}")
    if not ab.get("name") or not ab.get("desc"):
        errors.append(f"Missing ability text on {cid}")
    if not ab.get("tag") or not isinstance(ab.get("fx"), dict) or len(ab["fx"]) == 0:
        errors.append(f"Missing unique ability tag/fx on {cid}")
    if chars_path.exists():
        img = c.get("image", "")
        if not img:
            errors.append(f"Missing image on {cid}")
        elif img.startswith("/images/"):
            fp = PUBLIC / img.lstrip("/")
            if not fp.exists() or fp.stat().st_size < 800:
                errors.append(f"Broken local image file on {cid}: {fp}")

by_id = {c["id"]: c for c in chars}
import json as _json
seen_fx = set()
for c in chars:
    fp = _json.dumps(c["ability"].get("fx", {}), sort_keys=True, ensure_ascii=False)
    if fp in seen_fx:
        errors.append(f"Duplicate ability fx fingerprint on {c['id']}")
    seen_fx.add(fp)
if by_id["byakuya_kuchiki"]["stats"]["str"] <= by_id["asuka_langley"]["stats"]["str"]:
    errors.append("Balance check failed: byakuya_kuchiki STR must exceed asuka_langley STR")
if by_id["byakuya_kuchiki"]["stats"]["str"] <= by_id["yor_forger"]["stats"]["str"]:
    errors.append("Balance check failed: byakuya_kuchiki STR must exceed yor_forger STR")
if by_id["ichigo_kurosaki"]["stats"]["str"] <= by_id["thorkell"]["stats"]["str"]:
    errors.append("Balance check failed: ichigo_kurosaki STR must exceed thorkell STR")
if by_id["satoru_gojo"]["stats"]["spd"] <= by_id["levi_ackerman"]["stats"]["spd"]:
    errors.append("Balance check failed: satoru_gojo SPD must exceed levi_ackerman SPD")
if by_id["king_opm"]["stats"]["lck"] != 100:
    errors.append("Balance check failed: king_opm LCK must equal 100")
if by_id["king_opm"]["stats"]["lck"] <= by_id["subaru_natsuki"]["stats"]["lck"]:
    errors.append("Balance check failed: king_opm LCK must exceed subaru_natsuki LCK")

counts = Counter(c["animeId"] for c in chars)
print(f"Total anime: {len(anime)} | Total characters: {len(chars)}")
for a in anime:
    cnt = counts[a["id"]]
    flag = "OK" if 10 <= cnt <= 20 else "OUT_OF_RANGE!"
    print(f"  {a['id']:25s} {cnt:2d}  [{flag}]  {a['ruTitle']}")
    if not (10 <= cnt <= 20):
        errors.append(f"Anime {a['id']} has {cnt} chars (expected 10-20)")

if errors:
    print(f"\nERRORS ({len(errors)}):")
    for e in errors[:40]:
        print(" -", e)
    raise SystemExit(1)
else:
    print("\nALL VALIDATIONS PASSED!")
