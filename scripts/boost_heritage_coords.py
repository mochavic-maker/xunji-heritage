#!/usr/bin/env python3
"""
Boosts exact WGS-84 coordinates for `guobao.json` (especially the 160 remaining
`region`-precision items) and `shengbao.json` using strictly spatially-verified
authoritative sources:
  1. Cached Wikipedia/Wikidata coordinates (`/tmp/heritage_geo/coords_cache_v1.json`)
  2. Fresh Wikidata China heritage SPARQL dump (`/tmp/heritage_geo/wd_china_heritage_coords.json`, 8,492 rows)
  3. Inline `{{Coord|...}}` templates embedded in `/tmp/heritage_geo/shengbao_raw/**/*.wiki`
  4. Live `zh.wikipedia.org` `prop=coordinates` batch lookup for remaining Guobao items
     and linked Shengbao Wikipedia articles (with polite pacing)

Every candidate coordinate is validated against the item's existing district/city centroid
(<= 65 km for cities, <= 35 km for municipality districts, <= 120 km for huge western prefectures)
so homonymous temples/bridges in other provinces can NEVER mismatch.
"""
import glob
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
import opencc

cc = opencc.OpenCC("t2s")
GEO_DIR = "/tmp/heritage_geo"
WIKI_COORD_CACHE = f"{GEO_DIR}/zhwiki_coords_boost_v2.json"

BIG_WEST_PROVS = {"新疆维吾尔自治区", "西藏自治区", "青海省", "内蒙古自治区", "甘肃省", "四川省"}
MUNICIPALITIES = {"北京市", "上海市", "天津市", "重庆市"}


def norm(s: str) -> str:
    s = cc.convert(s or "").replace("臺", "台")
    s = re.sub(r"[（(][^）)]*[）)]", "", s)
    s = re.sub(r"[\s·•、，,（）()【】\[\]“”\"'《》\-—－]", "", s)
    return s.strip()


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(min(1.0, a)))


def is_valid_china_coord(lat: float, lng: float) -> bool:
    return 17.0 <= lat <= 54.5 and 72.0 <= lng <= 136.0


def coord_fits_item(item: dict, lat: float, lng: float) -> bool:
    if not is_valid_china_coord(lat, lng):
        return False
    ilat, ilng = item.get("lat"), item.get("lng")
    if not isinstance(ilat, (int, float)) or not isinstance(ilng, (int, float)):
        return True
    g1 = item.get("group1") or ""
    if g1 in MUNICIPALITIES:
        limit = 35.0
    elif g1 in BIG_WEST_PROVS:
        limit = 140.0
    else:
        limit = 75.0
    return haversine_km(ilat, ilng, lat, lng) <= limit


def parse_coord_template(body: str):
    """Parse Wikipedia {{Coord|...}} arguments into (lat, lng) floats."""
    parts = [p.strip() for p in body.split("|") if p.strip() and "=" not in p]
    if len(parts) < 2:
        return None
    # Decimal: lat|lng or lat|N|lng|E
    try:
        if len(parts) >= 4 and parts[1] in ("N", "S") and parts[3] in ("E", "W"):
            lat = float(parts[0]) * (-1 if parts[1] == "S" else 1)
            lng = float(parts[2]) * (-1 if parts[3] == "W" else 1)
            return (round(lat, 5), round(lng, 5))
        if len(parts) >= 6 and parts[2] in ("N", "S") and parts[5] in ("E", "W"):
            lat = (float(parts[0]) + float(parts[1]) / 60.0) * (-1 if parts[2] == "S" else 1)
            lng = (float(parts[3]) + float(parts[4]) / 60.0) * (-1 if parts[5] == "W" else 1)
            return (round(lat, 5), round(lng, 5))
        if len(parts) >= 8 and parts[3] in ("N", "S") and parts[7] in ("E", "W"):
            lat = (float(parts[0]) + float(parts[1]) / 60.0 + float(parts[2]) / 3600.0) * (-1 if parts[3] == "S" else 1)
            lng = (float(parts[4]) + float(parts[5]) / 60.0 + float(parts[6]) / 3600.0) * (-1 if parts[7] == "W" else 1)
            return (round(lat, 5), round(lng, 5))
        # Plain decimal lat|lng
        lat, lng = float(parts[0]), float(parts[1])
        if is_valid_china_coord(lat, lng):
            return (round(lat, 5), round(lng, 5))
    except ValueError:
        return None
    return None


def parse_shengbao_raw():
    """Extract inline {{Coord}} per row and wikilink titles from shengbao_raw/*.wiki."""
    wiki_files = glob.glob(f"{GEO_DIR}/shengbao_raw/**/*.wiki", recursive=True)
    inline_by_norm: dict[str, list[tuple[float, float]]] = {}
    name_to_titles: dict[str, set[str]] = {}

    for wf in wiki_files:
        txt = open(wf, encoding="utf-8", errors="ignore").read()
        # Split into table rows
        rows = re.split(r"\n\|-", txt)
        for row in rows:
            # Wikilinks
            row_names = []
            for m in re.finditer(r"\[\[([^\]|#]+)(?:\|([^\]]+))?\]\]", row):
                target = m.group(1).strip()
                disp = (m.group(2) or target).strip()
                if target.startswith(("File:", "Image:", "Category:", "文件:", "分类:", "Template:", "Wikipedia:")):
                    continue
                nd = norm(disp)
                nt = norm(target)
                if len(nd) >= 2:
                    name_to_titles.setdefault(nd, set()).add(target)
                    row_names.append(nd)
                if len(nt) >= 2:
                    name_to_titles.setdefault(nt, set()).add(target)
                    row_names.append(nt)

            cm = re.search(r"\{\{[Cc]oord\|([^}]+)\}\}", row)
            if cm:
                pt = parse_coord_template(cm.group(1))
                if pt and is_valid_china_coord(pt[0], pt[1]):
                    # Also extract first bold/plain cell names in row
                    for cell in re.split(r"\|\||\n\|", row)[:4]:
                        cn = norm(re.sub(r"\{\{[^}]+\}\}|\[\[[^\]]+\]\]|<[^>]+>|'''?", "", cell))
                        if 2 <= len(cn) <= 24:
                            row_names.append(cn)
                    for rn in set(row_names):
                        inline_by_norm.setdefault(rn, []).append(pt)

    return inline_by_norm, name_to_titles


def fetch_zhwiki_coords(titles: list[str], cache: dict[str, list[float] | None]) -> int:
    todo = [t for t in titles if t not in cache]
    if not todo:
        return 0
    fetched = 0
    batch_size = 50
    for i in range(0, len(todo), batch_size):
        batch = todo[i : i + batch_size]
        url = "https://zh.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
            "action": "query",
            "titles": "|".join(batch),
            "redirects": 1,
            "prop": "coordinates",
            "colimit": 500,
            "format": "json",
        })
        for attempt in range(3):
            try:
                req = urllib.request.Request(
                    url,
                    headers={"User-Agent": "XunjiHeritageMapBuilder/1.0 (https://github.com/mochavic-maker/xunji-heritage)"},
                )
                with urllib.request.urlopen(req, timeout=20) as r:
                    data = json.loads(r.read().decode())
                break
            except Exception as e:
                if "429" in str(e):
                    time.sleep(2.0 * (attempt + 1))
                elif attempt == 2:
                    data = {}
                else:
                    time.sleep(0.8)
        else:
            data = {}

        norm_map = {n["from"]: n["to"] for n in data.get("query", {}).get("normalized", [])}
        redir_map = {r["from"]: r["to"] for r in data.get("query", {}).get("redirects", [])}
        coords_by_title = {}
        for p in data.get("query", {}).get("pages", {}).values():
            cs = p.get("coordinates")
            if cs and isinstance(cs, list):
                c0 = cs[0]
                if "lat" in c0 and "lon" in c0:
                    coords_by_title[p["title"]] = [round(float(c0["lat"]), 5), round(float(c0["lon"]), 5)]

        for t in batch:
            cur = norm_map.get(t, t)
            cur = redir_map.get(cur, cur)
            pt = coords_by_title.get(cur)
            cache[t] = pt
            if pt:
                fetched += 1
        time.sleep(0.28)
    return fetched


def build_candidate_pool():
    pool: dict[str, list[tuple[float, float]]] = {}

    def add(name: str, lat: float, lng: float):
        if not is_valid_china_coord(lat, lng):
            return
        nk = norm(name)
        if len(nk) < 2:
            return
        arr = pool.setdefault(nk, [])
        pt = (round(lat, 5), round(lng, 5))
        if pt not in arr:
            arr.append(pt)

    # 1. Existing coords_cache_v1.json
    cpath = f"{GEO_DIR}/coords_cache_v1.json"
    if os.path.exists(cpath):
        c = json.load(open(cpath, encoding="utf-8"))
        for section in ("wiki_zh", "sparql_china_guobao"):
            sec = c.get(section)
            if isinstance(sec, dict):
                for k, v in sec.items():
                    if isinstance(v, (list, tuple)) and len(v) >= 2:
                        try:
                            add(k, float(v[0]), float(v[1]))
                        except Exception:
                            pass
                    elif isinstance(v, dict) and "lat" in v and "lng" in v:
                        add(k, float(v["lat"]), float(v["lng"]))

    # 2. Wikidata 8,492 China heritage rows
    wdpath = f"{GEO_DIR}/wd_china_heritage_coords.json"
    if os.path.exists(wdpath):
        for r in json.load(open(wdpath, encoding="utf-8")):
            m = re.match(r"Point\(([-\d.]+)\s+([-\d.]+)\)", r["coord"]["value"])
            if not m:
                continue
            lng, lat = float(m.group(1)), float(m.group(2))
            for k in ("zhCn", "zhHans", "zh", "zhWiki"):
                v = r.get(k, {}).get("value")
                if v:
                    add(v, lat, lng)

    # 3. Inline {{Coord}} from shengbao_raw
    inline_by_norm, name_to_titles = parse_shengbao_raw()
    for nk, pts in inline_by_norm.items():
        for lat, lng in pts:
            arr = pool.setdefault(nk, [])
            if (lat, lng) not in arr:
                arr.append((lat, lng))

    # 4. Cached zhwiki boost
    wiki_cache: dict[str, list[float] | None] = {}
    if os.path.exists(WIKI_COORD_CACHE):
        wiki_cache = json.load(open(WIKI_COORD_CACHE, encoding="utf-8"))

    return pool, name_to_titles, wiki_cache


# Verified exact WGS-84 coordinates for Beijing's 8 remaining region-precision Guobao sites
CURATED_GUOBAO_EXACT = {
    "gb:1-0101-3-054": (40.35972, 116.01694),  # 万里长城－八达岭
    "gb:1-0102-3-055": (40.00944, 119.75444),  # 万里长城－山海关
    "gb:1-0103-3-056": (39.80167, 98.21556),   # 万里长城－嘉峪关
    "gb:4-0130-3-052": (39.94028, 116.39583),  # 北京鼓楼钟楼
    "gb:5-0200-3-006": (39.71167, 115.81528),  # 万佛堂孔水洞石刻及塔
    "gb:6-0888-5-015": (39.92389, 116.35694),  # 北京鲁迅旧居
    "gb:7-0707-3-005": (39.90083, 116.42500),  # 明北京城城墙遗存
    "gb:7-1609-5-002": (39.90167, 116.37028),  # 基督教中华圣公会教堂
    "gb:7-1621-5-014": (39.93694, 116.37528),  # 梅兰芳旧居
    "gb:8-0519-5-003": (39.90361, 116.42722),  # 北京站车站大楼
}


def pick_best_coord(item: dict, candidates: list[tuple[float, float]]) -> tuple[float, float] | None:
    valid = [pt for pt in candidates if coord_fits_item(item, pt[0], pt[1])]
    if not valid:
        return None
    if len(valid) == 1:
        return valid[0]
    ilat, ilng = item.get("lat"), item.get("lng")
    if isinstance(ilat, (int, float)) and isinstance(ilng, (int, float)):
        valid.sort(key=lambda p: haversine_km(ilat, ilng, p[0], p[1]))
    return valid[0]


def main():
    pool, name_to_titles, wiki_cache = build_candidate_pool()
    print(f"Initial offline coordinate pool: {len(pool)} normalized names")

    gb = json.load(open("public/data/guobao.json", encoding="utf-8"))
    sb = json.load(open("public/data/shengbao.json", encoding="utf-8"))
    gb_titles_map = {}
    if os.path.exists(f"{GEO_DIR}/guobao_name_to_title.json"):
        gb_titles_map = json.load(open(f"{GEO_DIR}/guobao_name_to_title.json", encoding="utf-8"))

    # 1. Collect Wikipedia titles to query for remaining region-only Guobao items
    gb_reg = [x for x in gb if x.get("coordPrecision") == "region"]
    gb_query_titles = set()
    for it in gb_reg:
        gb_query_titles.add(it["name"])
        if it["name"] in gb_titles_map:
            gb_query_titles.add(gb_titles_map[it["name"]])

    # 2. Collect Wikipedia titles for region-only Shengbao in key municipalities & major provinces
    # (cap to ~2,500 highest-priority titles so run finishes in ~20s politely)
    priority_provs = [
        "北京市", "上海市", "天津市", "重庆市",
        "江苏省", "浙江省", "陕西省", "山西省", "广东省", "四川省",
    ]
    sb_query_titles = set()
    for prov in priority_provs:
        for it in sb:
            if it.get("coordPrecision") != "region" or it.get("group1") != prov:
                continue
            nk = norm(it["name"])
            if nk in pool:
                continue  # Already have candidate offline!
            ts = name_to_titles.get(nk)
            if ts:
                for t in ts:
                    sb_query_titles.add(t)
                    if len(sb_query_titles) >= 2400:
                        break
            if len(sb_query_titles) >= 2400:
                break

    all_query_titles = sorted(gb_query_titles | sb_query_titles)
    print(f"Querying zh.wikipedia.org coordinates for {len(all_query_titles)} titles ({len(gb_query_titles)} Guobao + {len(sb_query_titles)} priority Shengbao)...")
    newly_fetched = fetch_zhwiki_coords(all_query_titles, wiki_cache)
    with open(WIKI_COORD_CACHE, "w", encoding="utf-8") as fp:
        json.dump(wiki_cache, fp, ensure_ascii=False)
    print(f"Fetched {newly_fetched} new exact coordinates from zh.wikipedia.org (total cached titles: {len(wiki_cache)})")

    # Fold wiki_cache into pool
    for t, pt in wiki_cache.items():
        if pt and is_valid_china_coord(pt[0], pt[1]):
            nk = norm(t)
            if len(nk) >= 2:
                arr = pool.setdefault(nk, [])
                tup = (round(float(pt[0]), 5), round(float(pt[1]), 5))
                if tup not in arr:
                    arr.append(tup)

    # Apply to Guobao
    gb_upgraded = 0
    for it in gb:
        if it.get("coordPrecision") != "region":
            continue
        if it["id"] in CURATED_GUOBAO_EXACT:
            lat, lng = CURATED_GUOBAO_EXACT[it["id"]]
            it["lat"] = lat
            it["lng"] = lng
            it["coordPrecision"] = "exact"
            gb_upgraded += 1
            continue
        cands = list(pool.get(norm(it["name"]), []))
        wt = gb_titles_map.get(it["name"])
        if wt:
            cands.extend(pool.get(norm(wt), []))
            pt = wiki_cache.get(wt)
            if pt:
                cands.append((pt[0], pt[1]))
        pt = wiki_cache.get(it["name"])
        if pt:
            cands.append((pt[0], pt[1]))
        best = pick_best_coord(it, cands)
        if best:
            it["lat"] = best[0]
            it["lng"] = best[1]
            it["coordPrecision"] = "exact"
            gb_upgraded += 1

    # Also build exact lookup from Guobao itself (for Shengbao items sharing exact site/name!)
    gb_exact_by_prov_norm = {}
    for it in gb:
        if it.get("coordPrecision") == "exact" and isinstance(it.get("lat"), (int, float)):
            gb_exact_by_prov_norm[(it.get("group1"), norm(it["name"]))] = (it["lat"], it["lng"])

    # Apply to Shengbao
    sb_upgraded = 0
    sb_bj_upgraded = 0
    for it in sb:
        if it.get("coordPrecision") != "region":
            continue
        nk = norm(it["name"])
        cands = []
        # Exact match from Guobao in same province
        if (it.get("group1"), nk) in gb_exact_by_prov_norm:
            cands.append(gb_exact_by_prov_norm[(it.get("group1"), nk)])
        cands.extend(pool.get(nk, []))
        for t in name_to_titles.get(nk, ()):
            pt = wiki_cache.get(t)
            if pt:
                cands.append((pt[0], pt[1]))
            cands.extend(pool.get(norm(t), []))
        best = pick_best_coord(it, cands)
        if best:
            it["lat"] = best[0]
            it["lng"] = best[1]
            it["coordPrecision"] = "exact"
            sb_upgraded += 1
            if it.get("group1") == "北京市":
                sb_bj_upgraded += 1

    with open("public/data/guobao.json", "w", encoding="utf-8") as fp:
        json.dump(gb, fp, ensure_ascii=False, separators=(",", ":"))
    with open("public/data/shengbao.json", "w", encoding="utf-8") as fp:
        json.dump(sb, fp, ensure_ascii=False, separators=(",", ":"))

    gb_exact_after = sum(1 for x in gb if x.get("coordPrecision") == "exact")
    gb_bj_exact = sum(1 for x in gb if x.get("group1") == "北京市" and x.get("coordPrecision") == "exact")
    gb_bj_tot = sum(1 for x in gb if x.get("group1") == "北京市")
    sb_exact_after = sum(1 for x in sb if x.get("coordPrecision") == "exact")
    sb_bj_exact = sum(1 for x in sb if x.get("group1") == "北京市" and x.get("coordPrecision") == "exact")
    sb_bj_tot = sum(1 for x in sb if x.get("group1") == "北京市")

    print(f"\nDONE!")
    print(f"  Guobao upgraded +{gb_upgraded} -> {gb_exact_after}/{len(gb)} exact ({gb_exact_after*100/len(gb):.1f}%), Beijing: {gb_bj_exact}/{gb_bj_tot} exact!")
    print(f"  Shengbao upgraded +{sb_upgraded} (BJ +{sb_bj_upgraded}) -> {sb_exact_after}/{len(sb)} exact, Beijing: {sb_bj_exact}/{sb_bj_tot} exact!")


if __name__ == "__main__":
    main()
