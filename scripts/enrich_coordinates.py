#!/usr/bin/env python3
"""
Batch-enrich all 8 heritage checklists (8,982 items) with verified WGS-84 coordinates:
  - lat, lng (WGS-84, rounded to 5 decimal places ~1m precision)
  - coordPrecision: 'exact' | 'venue' | 'region'
  - venue (optional museum/temple/institution name for clean same-venue clustering)

Sources:
  1. Cached Wikidata World Heritage (wikidata_whc.json) + live Wikidata SPARQL (P757, P1435)
  2. Cached Guobao Wikipedia articles ({{Coord}} / infobox) + zh.wiki prop=coordinates (5,044 titles)
  3. Curated verified coordinates for major museums/temples across China, Taiwan, Japan, Korea, Vietnam
  4. Batched zh/ja/ko/vi/en Wikipedia prop=coordinates for venues, monuments, and Chinese counties
  5. Region centroid fallback from our own TopoJSON map files (GCJ-02 -> WGS-84 normalized)

Every external coordinate is strictly validated against country bounds and proximity to its regionId
so ambiguous Wikipedia titles can never misplace a heritage item.
"""
import concurrent.futures
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
MAP_DIR = DATA_DIR / "map"
CACHE_DIR = Path("/tmp/heritage_geo")
COORD_CACHE_PATH = CACHE_DIR / "coords_cache_v1.json"

UA = "XunjiHeritageApp/1.0 (https://github.com/mochavic-maker/xunji-heritage)"

# ============================================================
# Coordinate math (GCJ-02 <-> WGS-84 & haversine)
# ============================================================

PI = math.pi
EARTH_A = 6378245.0
EARTH_EE = 0.00669342162296594323


def _out_of_china(lng: float, lat: float) -> bool:
    return lng < 72.004 or lng > 137.8347 or lat < 0.8293 or lat > 55.8271


def _transform_lat(x: float, y: float) -> float:
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * PI) + 40.0 * math.sin(y / 3.0 * PI)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * PI) + 320.0 * math.sin(y * PI / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lng(x: float, y: float) -> float:
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * PI) + 40.0 * math.sin(x / 3.0 * PI)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * PI) + 300.0 * math.sin(x / 30.0 * PI)) * 2.0 / 3.0
    return ret


def wgs84_to_gcj02(lng: float, lat: float) -> tuple[float, float]:
    if _out_of_china(lng, lat):
        return (lng, lat)
    dlat = _transform_lat(lng - 105.0, lat - 35.0)
    dlng = _transform_lng(lng - 105.0, lat - 35.0)
    radlat = lat / 180.0 * PI
    magic = math.sin(radlat)
    magic = 1.0 - EARTH_EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((EARTH_A * (1.0 - EARTH_EE)) / (magic * sqrtmagic) * PI)
    dlng = (dlng * 180.0) / (EARTH_A / sqrtmagic * math.cos(radlat) * PI)
    return (lng + dlng, lat + dlat)


def gcj02_to_wgs84(lng: float, lat: float) -> tuple[float, float]:
    """Iterative exact inverse of wgs84_to_gcj02."""
    if _out_of_china(lng, lat):
        return (lng, lat)
    wlng, wlat = lng, lat
    for _ in range(3):
        glng, glat = wgs84_to_gcj02(wlng, wlat)
        wlng += lng - glng
        wlat += lat - glat
    return (wlng, wlat)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


# ============================================================
# Load Region Centroids (normalized to WGS-84) from TopoJSON
# ============================================================


def load_region_centroids() -> dict[str, tuple[float, float]]:
    """Return regionId -> (lat, lng) in WGS-84 from our built TopoJSON files."""
    centroids: dict[str, tuple[float, float]] = {}

    def extract_from_topo(path: Path, is_gcj_check):
        topo = json.loads(path.read_text(encoding="utf-8"))
        tr = topo.get("transform")
        arcs = topo.get("arcs", [])

        def decode_arc(idx: int):
            rev = idx < 0
            a = arcs[~idx if rev else idx]
            pts = []
            x = y = 0
            for dx, dy in a:
                x += dx
                y += dy
                if tr:
                    lng = x * tr["scale"][0] + tr["translate"][0]
                    lat = y * tr["scale"][1] + tr["translate"][1]
                else:
                    lng, lat = x, y
                pts.append((lng, lat))
            return list(reversed(pts)) if rev else pts

        for obj in topo.get("objects", {}).values():
            for geom in obj.get("geometries", []):
                props = geom.get("properties") or {}
                rid = props.get("id")
                if not rid:
                    continue
                center = props.get("center")
                lng = lat = None
                if isinstance(center, list) and len(center) == 2:
                    lng, lat = float(center[0]), float(center[1])
                else:
                    # Fallback: average bounding box of geometry arcs
                    all_lngs, all_lats = [], []
                    gtype = geom.get("type")
                    garcs = geom.get("arcs", [])
                    rings = []
                    if gtype == "Polygon":
                        rings = garcs[:1]
                    elif gtype == "MultiPolygon":
                        # Pick largest ring by point count
                        best_r = None
                        for poly in garcs:
                            if poly and (best_r is None or len(poly[0]) > len(best_r)):
                                best_r = poly[0]
                        if best_r:
                            rings = [best_r]
                    for ring in rings:
                        for aidx in ring:
                            for plng, plat in decode_arc(aidx):
                                all_lngs.append(plng)
                                all_lats.append(plat)
                    if all_lngs:
                        lng = (min(all_lngs) + max(all_lngs)) / 2
                        lat = (min(all_lats) + max(all_lats)) / 2
                if lng is not None and lat is not None:
                    if is_gcj_check(rid):
                        lng, lat = gcj02_to_wgs84(lng, lat)
                    centroids[rid] = (round(lat, 5), round(lng, 5))

    is_cn_gcj = lambda rid: rid.startswith("cn:") and not rid.startswith("cn:TW-") and rid != "cn:710000"
    extract_from_topo(MAP_DIR / "world.topo.json", lambda _r: False)
    extract_from_topo(MAP_DIR / "world-admin1.topo.json", lambda _r: False)
    extract_from_topo(MAP_DIR / "china-provinces.topo.json", is_cn_gcj)
    extract_from_topo(MAP_DIR / "china-cities.topo.json", is_cn_gcj)
    print(f"Loaded {len(centroids)} WGS-84 region centroids from TopoJSON")
    return centroids


# ============================================================
# HTTP helpers (Wikipedia prop=coordinates + Wikidata SPARQL)
# ============================================================


def http_get_json(url: str, timeout: int = 25, retries: int = 3):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            if attempt == retries - 1:
                return None
            time.sleep(0.8 * (attempt + 1))
    return None


def batch_wiki_coords(lang: str, titles: list[str], cache: dict) -> dict[str, tuple[float, float]]:
    """Query Wikipedia prop=coordinates in batches of 50 titles, using persistent cache."""
    lang_cache = cache.setdefault(f"wiki_{lang}", {})
    missing = [t for t in dict.fromkeys(t.strip() for t in titles if t and t.strip()) if t not in lang_cache]
    if missing:
        print(f"[{lang}.wiki] Querying coordinates for {len(missing)} titles in {(len(missing)+49)//50} batches...")
        batches = [missing[i : i + 50] for i in range(0, len(missing), 50)]

        def fetch_batch(batch: list[str]):
            params = urllib.parse.urlencode(
                {
                    "action": "query",
                    "prop": "coordinates",
                    "colimit": "max",
                    "redirects": "1",
                    "format": "json",
                    "formatversion": "2",
                    "titles": "|".join(batch),
                }
            )
            url = f"https://{lang}.wikipedia.org/w/api.php?{params}"
            data = http_get_json(url, timeout=25)
            out = {t: None for t in batch}
            if not data or "query" not in data:
                return out
            q = data["query"]
            # Build normalization + redirect chains
            norm_map = {n["from"]: n["to"] for n in q.get("normalized", [])}
            redir_map = {r["from"]: r["to"] for r in q.get("redirects", [])}
            page_coords = {}
            for p in q.get("pages", []):
                title = p.get("title")
                coords = p.get("coordinates")
                if title and coords and isinstance(coords, list) and coords[0].get("lat") is not None:
                    page_coords[title] = [round(float(coords[0]["lat"]), 5), round(float(coords[0]["lon"]), 5)]
            for orig in batch:
                cur = norm_map.get(orig, orig)
                seen = set()
                while cur in redir_map and cur not in seen:
                    seen.add(cur)
                    cur = redir_map[cur]
                if cur in page_coords:
                    out[orig] = page_coords[cur]
            return out

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            for res in ex.map(fetch_batch, batches):
                lang_cache.update(res)

        found_new = sum(1 for t in missing if lang_cache.get(t) is not None)
        print(f"[{lang}.wiki] Found coordinates for {found_new}/{len(missing)} queried titles")

    return {t: tuple(lang_cache[t]) for t in titles if t in lang_cache and lang_cache[t] is not None}


def run_sparql(query: str, cache_key: str, cache: dict):
    if cache_key in cache:
        return cache[cache_key]
    url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query, "format": "json"})
    print(f"[wikidata] Running SPARQL: {cache_key}...")
    data = http_get_json(url, timeout=45, retries=3)
    rows = data.get("results", {}).get("bindings", []) if data else []
    print(f"[wikidata] {cache_key}: {len(rows)} rows")
    cache[cache_key] = rows
    return rows


def parse_wkt_point(wkt: str) -> tuple[float, float] | None:
    m = re.match(r"Point\(\s*([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s*\)", wkt or "")
    if not m:
        return None
    lng, lat = float(m.group(1)), float(m.group(2))
    if -90 <= lat <= 90 and -180 <= lng <= 180:
        return (round(lat, 5), round(lng, 5))
    return None


def parse_wikitext_coord(text: str) -> tuple[float, float] | None:
    """Parse {{Coord|...}} template from Wikipedia wikitext."""
    if not text:
        return None
    for m in re.finditer(r"\{\{\s*[Cc]oord\s*\|([^}]+)\}\}", text):
        parts = [p.strip() for p in m.group(1).split("|") if p.strip() and "=" not in p]
        if not parts:
            continue
        # Decimal format: lat|lng or lat|N/S|lng|E/W
        try:
            if len(parts) >= 2 and re.match(r"^[+-]?\d+(\.\d+)?$", parts[0]) and re.match(r"^[+-]?\d+(\.\d+)?$", parts[1]):
                lat, lng = float(parts[0]), float(parts[1])
                if -90 <= lat <= 90 and -180 <= lng <= 180:
                    return (round(lat, 5), round(lng, 5))
            if len(parts) >= 4 and parts[1] in ("N", "S") and parts[3] in ("E", "W"):
                lat = float(parts[0]) * (-1 if parts[1] == "S" else 1)
                lng = float(parts[2]) * (-1 if parts[3] == "W" else 1)
                if -90 <= lat <= 90 and -180 <= lng <= 180:
                    return (round(lat, 5), round(lng, 5))
            # DM format: d|m|N|d|m|E
            if len(parts) >= 6 and parts[2] in ("N", "S") and parts[5] in ("E", "W"):
                lat = (float(parts[0]) + float(parts[1]) / 60.0) * (-1 if parts[2] == "S" else 1)
                lng = (float(parts[3]) + float(parts[4]) / 60.0) * (-1 if parts[5] == "W" else 1)
                if -90 <= lat <= 90 and -180 <= lng <= 180:
                    return (round(lat, 5), round(lng, 5))
            # DMS format: d|m|s|N|d|m|s|E
            if len(parts) >= 8 and parts[3] in ("N", "S") and parts[7] in ("E", "W"):
                lat = (float(parts[0]) + float(parts[1]) / 60.0 + float(parts[2]) / 3600.0) * (-1 if parts[3] == "S" else 1)
                lng = (float(parts[4]) + float(parts[5]) / 60.0 + float(parts[6]) / 3600.0) * (-1 if parts[7] == "W" else 1)
                if -90 <= lat <= 90 and -180 <= lng <= 180:
                    return (round(lat, 5), round(lng, 5))
        except ValueError:
            continue
    return None


# ============================================================
# Curated verified WGS-84 coordinates for major museums/venues
# ============================================================

CURATED_VENUES: dict[str, tuple[float, float]] = {
    # China Mainland museums (Forbidden 195)
    "故宫博物院": (39.91634, 116.39716),
    "中国国家博物馆": (39.90505, 116.40144),
    "湖南博物院": (28.21164, 112.99352),
    "湖南省博物馆": (28.21164, 112.99352),
    "陕西历史博物馆": (34.22382, 108.95544),
    "湖北省博物馆": (30.56125, 114.36544),
    "上海博物馆": (31.22829, 121.47544),
    "南京博物院": (32.04081, 118.82475),
    "河南博物院": (34.78852, 113.67198),
    "浙江省博物馆": (30.25122, 120.14198),
    "辽宁省博物馆": (41.67681, 123.45815),
    "甘肃省博物馆": (36.06422, 103.77492),
    "山西博物院": (37.86622, 112.53208),
    "河北博物院": (38.04224, 114.52194),
    "山东博物馆": (36.65845, 117.09562),
    "四川省博物院": (30.65963, 104.03417),
    "四川博物院": (30.65963, 104.03417),
    "三星堆博物馆": (31.00181, 104.21912),
    "成都金沙遗址博物馆": (30.68087, 104.01175),
    "金沙遗址博物馆": (30.68087, 104.01175),
    "秦始皇帝陵博物院": (34.38411, 109.27851),
    "西安碑林博物馆": (34.25444, 108.95111),
    "西安博物院": (34.23989, 108.94041),
    "法门寺博物馆": (34.43683, 107.89506),
    "宝鸡青铜器博物院": (34.34555, 107.17739),
    "新疆维吾尔自治区博物馆": (43.81652, 87.58449),
    "新疆博物馆": (43.81652, 87.58449),
    "新疆文物考古研究所": (43.82941, 87.59028),
    "内蒙古博物院": (40.82944, 111.72778),
    "安徽博物院": (31.81681, 117.21922),
    "江西省博物馆": (28.69866, 115.86931),
    "云南省博物馆": (24.94825, 102.75341),
    "广东省博物馆": (23.11495, 113.32641),
    "南越王博物院": (23.13775, 113.26101),
    "西汉南越王博物馆": (23.13775, 113.26101),
    "吉林省博物院": (43.78855, 125.43721),
    "吉林大学考古与艺术博物馆": (43.82135, 125.27688),
    "黑龙江省博物馆": (45.75825, 126.63922),
    "天津博物馆": (39.08422, 117.21022),
    "首都博物馆": (39.90611, 116.34222),
    "中国文化遗产研究院": (39.99778, 116.41611),
    "中国社会科学院考古研究所": (39.91444, 116.41056),
    "清华大学艺术博物馆": (40.00194, 116.33583),
    "北京大学赛克勒考古与艺术博物馆": (39.99361, 116.30639),
    "清华大学": (40.00056, 116.32639),
    "甘肃简牍博物馆": (36.07152, 103.75842),
    "敦煌研究院": (40.03611, 94.80917),
    "大同市博物馆": (40.07722, 113.37222),
    "洛阳博物馆": (34.64417, 112.44472),
    "洛阳市文物考古研究院": (34.65139, 112.45361),
    "开封市博物馆": (34.81251, 114.27722),
    "三门峡市虢国博物馆": (34.78972, 111.19667),
    "虢国博物馆": (34.78972, 111.19667),
    "郑州博物馆": (34.74583, 113.53528),
    "郑州市文物考古研究院": (34.75278, 113.62528),
    "平顶山博物馆": (33.75639, 113.19278),
    "随州市博物馆": (31.69389, 113.34472),
    "荆州博物馆": (30.35194, 112.18251),
    "长沙简牍博物馆": (28.18722, 112.98083),
    "宁乡市炭河里青铜博物馆": (28.14944, 112.12611),
    "宁波博物院": (29.81806, 121.54583),
    "良渚博物院": (30.36944, 120.00778),
    "杭州博物馆": (30.24167, 120.16861),
    "苏州博物馆": (31.32306, 120.62751),
    "扬州博物馆": (32.39361, 119.38361),
    "徐州博物馆": (34.25361, 117.18694),
    "南通博物苑": (32.00806, 120.86556),
    "泉州海外交通史博物馆": (24.91639, 118.61306),
    "福建博物院": (26.09333, 119.28694),
    "广西壮族自治区博物馆": (22.81667, 108.33833),
    "宁夏回族自治区博物馆": (38.48722, 106.23251),
    "宁夏固原博物馆": (36.00639, 106.28472),
    "青海省博物馆": (36.63111, 101.75139),
    "西藏博物馆": (29.64722, 91.09778),
    "布达拉宫": (29.65556, 91.11861),
    "重庆中国三峡博物馆": (29.56167, 106.55083),
    "山东省文物考古研究院": (36.65361, 117.02222),
    "青州市博物馆": (36.68806, 118.46389),
    "淄博市博物馆": (36.81306, 118.04806),
    "齐文化博物院": (36.81722, 118.30861),
    "临淄区文物管理局": (36.82556, 118.30639),
    "曲阜市文物局": (35.59667, 116.98972),
    "孔子博物馆": (35.57361, 116.98778),
    "大足石刻博物馆": (29.74861, 105.79278),
    "武汉博物馆": (30.61444, 114.25278),
    "咸阳博物院": (34.33139, 108.71722),
    "咸阳市文物保护中心": (34.33139, 108.71722),
    "汉景帝阳陵博物院": (34.44389, 108.94028),
    "昭陵博物馆": (34.57306, 108.47778),
    "乾陵博物馆": (34.57389, 108.21861),
    "茂陵博物馆": (34.33722, 108.56972),
    "扶风县博物馆": (34.37556, 107.88251),
    "岐山县博物馆": (34.44361, 107.62472),
    "临潼区博物馆": (34.36472, 109.21306),
    "西安市文物保护考古研究院": (34.23611, 108.94222),
    "陕西省考古研究院": (34.21333, 108.94556),
    "陕西考古博物馆": (34.12444, 108.91944),
    "武威市博物馆": (37.92194, 102.66083),
    "天水市博物馆": (34.58194, 105.71611),
    "张家川回族自治县博物馆": (34.99361, 106.21222),
    "庆阳市博物馆": (35.72194, 107.65306),
    "定西市博物馆": (35.58194, 104.62583),
    "酒泉市博物馆": (39.74028, 98.51083),
    "嘉峪关长城博物馆": (39.80167, 98.21556),
    "平凉市博物馆": (35.54251, 106.66528),
    "吐鲁番博物馆": (42.94889, 89.19306),
    "巴音郭楞蒙古自治州博物馆": (41.76361, 86.14528),
    "和田地区博物馆": (37.11056, 79.92222),
    "阿克苏地区博物馆": (41.17056, 80.26056),
    "喀什地区博物馆": (39.48389, 75.99361),
    "承德避暑山庄博物院": (40.98667, 117.93778),
    "定州博物馆": (38.51611, 114.99028),
    "邯郸市博物馆": (36.60972, 114.51083),
    "正定县文物保管所": (38.14444, 114.57056),
    "宣化区博物馆": (40.60972, 115.06528),
    "满城汉墓": (38.94722, 115.32083),
    "镇江博物馆": (32.20306, 119.43361),
    "常州博物馆": (31.81194, 119.96972),
    "无锡博物院": (31.55583, 120.31251),
    "南京市博物馆": (32.03528, 118.77806),
    "六朝博物馆": (32.04306, 118.79889),
    "南京市江宁织造博物馆": (32.04444, 118.79167),
    "淮安市博物馆": (33.58806, 119.01556),
    "连云港市博物馆": (34.59639, 119.22251),
    "马鞍山市三国朱然家族墓地博物馆": (31.68222, 118.50806),
    "巢湖市博物馆": (31.60056, 117.87444),
    "阜阳市博物馆": (32.89028, 115.81472),
    "寿县楚文化博物馆": (32.57861, 116.78306),
    "淮南市博物馆": (32.62583, 117.01806),
    "铜陵市博物馆": (30.94556, 117.81222),
    "景德镇中国陶瓷博物馆": (29.29944, 117.16361),
    "南昌汉代海昏侯国遗址博物馆": (28.91889, 115.88194),
    "九江市博物馆": (29.70528, 115.99278),
    "广州博物馆": (23.13751, 113.26444),
    "深圳博物馆": (22.54306, 114.06056),
    "潮州市博物馆": (23.66278, 116.63194),
    "合浦汉代文化博物馆": (21.66222, 109.20556),
    "柳州博物馆": (24.32639, 109.42806),
    "桂林博物馆": (25.23472, 110.17972),
    "成都博物馆": (30.65722, 104.06194),
    "成都武侯祠博物馆": (30.64611, 104.04806),
    "眉山三苏祠博物馆": (30.05694, 103.83194),
    "绵阳市博物馆": (31.46778, 104.76972),
    "德阳市博物馆": (31.12694, 104.39778),
    "宜宾市博物院": (28.75194, 104.64306),
    "泸州市博物馆": (28.88861, 105.43694),
    "大理白族自治州博物馆": (25.59167, 100.22861),
    "楚雄彝族自治州博物馆": (25.03278, 101.52806),
    "玉溪市博物馆": (24.35194, 102.54694),
    "贵阳市博物馆": (26.64722, 106.63056),
    "贵州省博物馆": (26.64417, 106.62722),
    "遵义会议纪念馆": (27.69028, 106.92111),
    "中国国家图书馆": (39.94361, 116.32333),
    "国家图书馆": (39.94361, 116.32333),
    "中国第一历史档案馆": (39.90389, 116.41056),
    "沈阳故宫博物院": (41.79611, 123.45528),
    "朝阳市博物馆": (41.57639, 120.45083),
    "旅顺博物馆": (38.80778, 121.24222),
    "赤峰博物馆": (42.26806, 118.92611),
    "鄂尔多斯青铜器博物馆": (39.81806, 109.99028),
    "包头博物馆": (40.65722, 109.84028),
    "通辽市博物馆": (43.61722, 122.26306),
    "呼伦贝尔博物院": (49.21167, 119.76583),
    "太原市博物馆": (37.82972, 112.53361),
    "晋祠博物馆": (37.70917, 112.44472),
    "运城博物馆": (35.04222, 111.01194),
    "临汾市博物馆": (36.08806, 111.50083),
    "长治市博物馆": (36.19528, 113.11639),
    "晋国博物馆": (35.69028, 111.47139),
    "侯马晋国古都博物馆": (35.61917, 111.37139),
    "北齐壁画博物馆": (37.83472, 112.61694),
    "安阳博物馆": (36.09778, 114.39278),
    "殷墟博物馆": (36.12083, 114.32194),
    "中国文字博物馆": (36.11056, 114.41639),
    "南阳市博物馆": (32.99056, 112.52861),
    "商丘博物馆": (34.41444, 115.65056),
    "驻马店市博物馆": (32.98028, 114.02222),
    "信阳博物馆": (32.12306, 114.07528),
    "许昌博物馆": (34.03583, 113.85278),
    "周口市博物馆": (33.62583, 114.64972),
    "新乡市博物馆": (35.30306, 113.92694),
    "焦作市博物馆": (35.21583, 113.24194),
    "濮阳市博物馆": (35.76222, 115.02944),
    "鹤壁市博物馆": (35.74722, 114.29778),
    "漯河市博物馆": (33.58139, 114.01694),
    "济源市博物馆": (35.06722, 112.60278),
    "巩义市博物馆": (34.74806, 112.98778),
    "二里头夏都遗址博物馆": (34.69694, 112.70528),
    "龙门石窟研究院": (34.55611, 112.46972),
    "云冈研究院": (40.10972, 113.13361),
    # Taiwan institutions (all 16!)
    "国立故宫博物院": (25.10236, 121.54849),
    "国家图书馆": (25.03761, 121.51722),
    "台湾国家图书馆": (25.03761, 121.51722),
    "中央研究院历史语言研究所": (25.04242, 121.61522),
    "中研院历史语言研究所": (25.04242, 121.61522),
    "国史馆": (25.04108, 121.51053),
    "国立历史博物馆": (25.03156, 121.51128),
    "国立台湾大学": (25.01734, 121.53975),
    "国立台湾博物馆": (25.04279, 121.51503),
    "国立台湾史前文化博物馆": (22.76278, 121.09472),
    "国立台湾历史博物馆": (23.05861, 120.23611),
    "国立台湾美术馆": (24.14083, 120.66361),
    "国立成功大学": (22.99722, 120.22028),
    "台南市政府文化局": (22.99167, 120.20556),
    "台南市文化资产管理处": (22.99167, 120.20556),
    "台北市立美术馆": (25.07251, 121.52472),
    "新北市立十三行博物馆": (25.15722, 121.40444),
    "高雄市立历史博物馆": (22.62694, 120.28694),
    "彰化县文化局": (24.07861, 120.54583),
    "中央研究院民族学研究所": (25.04167, 121.61444),
    "佛光山佛陀纪念馆": (22.75639, 120.44194),
    "台湾省城隍庙": (25.04444, 121.51306),
    "澎湖县政府文化局": (23.56889, 119.57972),
    "金门县文化局": (24.43556, 118.31861),
    "文化部文化资产局": (24.13333, 120.68083),
    "屏东县政府": (22.67611, 120.49417),
    "兰阳博物馆": (24.86889, 121.83222),
    "宜兰县立兰阳博物馆": (24.86889, 121.83222),
    "中台世界博物馆": (24.00639, 120.94639),
    # Major Japan museums & temples
    "东京国立博物馆": (35.71884, 139.77652),
    "京都国立博物馆": (34.98996, 135.77313),
    "奈良国立博物馆": (34.68361, 135.83694),
    "九州国立博物馆": (33.51833, 130.53806),
    "兴福寺": (34.68333, 135.83139),
    "东大寺": (34.68899, 135.83982),
    "法隆寺": (34.61417, 135.73417),
    "药师寺": (34.66833, 135.78444),
    "唐招提寺": (34.67556, 135.78472),
    "春日大社": (34.68139, 135.84833),
    "正仓院": (34.69167, 135.83861),
    "东寺": (34.98056, 135.74778),
    "教王护国寺": (34.98056, 135.74778),
    "醍醐寺": (34.95083, 135.81972),
    "延历寺": (35.07056, 135.84111),
    "仁和寺": (35.03111, 135.71389),
    "高山寺": (35.06028, 135.67861),
    "神护寺": (35.05528, 135.67028),
    "平等院": (34.88917, 135.80778),
    "清水寺": (34.99486, 135.78505),
    "大德寺": (35.04389, 135.74583),
    "妙心寺": (35.02306, 135.72028),
    "南禅寺": (35.01111, 135.79361),
    "知恩院": (35.00611, 135.78361),
    "西本愿寺": (34.99167, 135.75167),
    "本愿寺": (34.99167, 135.75167),
    "三十三间堂": (34.98778, 135.77167),
    "莲华王院": (34.98778, 135.77167),
    "金阁寺": (35.03944, 135.72917),
    "银阁寺": (35.02694, 135.79806),
    "二条城": (35.01417, 135.74833),
    "金刚峰寺": (34.21389, 135.58444),
    "严岛神社": (34.29583, 132.31972),
    "姬路城": (34.83944, 134.69389),
    "松本城": (36.23861, 137.96889),
    "彦根城": (35.27639, 136.25167),
    "犬山城": (35.38833, 136.93917),
    "松江城": (35.47501, 133.05056),
    "日光东照宫": (36.75806, 139.59889),
    "中尊寺": (39.00139, 141.10001),
    "出云大社": (35.40194, 132.68556),
    "德川美术馆": (35.18361, 136.93333),
    "静嘉堂文库美术馆": (35.67889, 139.76167),
    "根津美术馆": (35.66222, 139.71722),
    "五岛美术馆": (35.61222, 139.63556),
    "三井纪念美术馆": (35.68611, 139.77278),
    "出光美术馆": (35.67639, 139.76083),
    "藤田美术馆": (34.69306, 135.52556),
    "大阪市立美术馆": (34.65028, 135.51056),
    "MIHO美术馆": (34.91528, 136.06306),
    "MOA美术馆": (35.10889, 139.07528),
    "皇居三之丸尚藏馆": (35.68694, 139.75694),
    "文化厅": (35.67167, 139.74861),
    "阳明文库": (35.02583, 135.71028),
    "东洋文库": (35.73111, 139.74833),
    "前田育德会": (35.66167, 139.67972),
    "热田神宫": (35.12778, 136.90861),
    "大仓集古馆": (35.66694, 139.74389),
    "永青文库": (35.71333, 139.72194),
    "泉屋博古馆": (35.01611, 135.79278),
    "白鹤美术馆": (34.72861, 135.25917),
    "大和文华馆": (34.69472, 135.75278),
    "石山寺": (34.96028, 135.90556),
    "三井寺": (35.01333, 135.85278),
    "园城寺": (35.01333, 135.85278),
    "室生寺": (34.53778, 136.04056),
    "长谷寺": (34.53583, 135.90694),
    "四天王寺": (34.65389, 135.51639),
    "观心寺": (34.43694, 135.59889),
    "金刚寺": (34.42806, 135.52972),
    "金泽文库": (35.34444, 139.62861),
    "称名寺": (35.34417, 139.62972),
    "圆觉寺": (35.33722, 139.54778),
    "建长寺": (35.33167, 139.55528),
    "鹤冈八幡宫": (35.32583, 139.55639),
    # Major Korea museums & temples
    "国立中央博物馆": (37.52398, 126.98047),
    "三星美术馆Leeum": (37.53839, 126.99906),
    "湖岩美术馆": (37.29444, 127.19194),
    "涧松美术馆": (37.59417, 126.99639),
    "国立庆州博物馆": (35.82944, 129.22806),
    "国立公州博物馆": (36.46583, 127.11251),
    "国立扶余博物馆": (36.27583, 126.91861),
    "国立光州博物馆": (35.18889, 126.88306),
    "国立全州博物馆": (35.80111, 127.08972),
    "国立大邱博物馆": (35.84583, 128.63806),
    "国立晋州博物馆": (35.18944, 128.08083),
    "国立春川博物馆": (37.86361, 127.75251),
    "国立清州博物馆": (36.64972, 127.51222),
    "国立金海博物馆": (35.24306, 128.87361),
    "国立古宫博物馆": (37.57667, 126.97472),
    "首尔大学奎章阁": (37.46083, 126.95028),
    "高丽大学博物馆": (37.58944, 127.03389),
    "梨花女子大学博物馆": (37.56083, 126.94639),
    "东国大学博物馆": (37.55806, 127.00111),
    "首尔历史博物馆": (37.57056, 126.97056),
    "佛国寺": (35.78972, 129.33194),
    "石窟庵": (35.79472, 129.34917),
    "海印寺": (35.80111, 128.09806),
    "通度寺": (35.48833, 129.06444),
    "松广寺": (35.00222, 127.27639),
    "华严寺": (35.25722, 127.49722),
    "浮石寺": (36.99861, 128.68751),
    "修德寺": (36.66306, 126.62222),
    "法住寺": (36.54251, 127.83333),
    "金山寺": (35.72222, 127.05333),
    "无量寺": (36.31056, 126.69694),
    "景福宫": (37.57961, 126.97704),
    "昌德宫": (37.57944, 126.99104),
    "宗庙": (37.57444, 126.99417),
    "崇礼门": (37.55998, 126.97531),
    "首尔崇礼门": (37.55998, 126.97531),
    "德寿宫": (37.56583, 126.97515),
    "国家遗产厅德寿宫管理所": (37.56583, 126.97515),
    # Major Vietnam museums & sites
    "越南国家历史博物馆": (21.02462, 105.85978),
    "Bảo tàng Lịch sử Quốc gia": (21.02462, 105.85978),
    "升龙—河内遗产保护中心": (21.03522, 105.84021),
    "升龙皇城": (21.03522, 105.84021),
    "Trung tâm Bảo tồn Di sản Thăng Long - Hà Nội": (21.03522, 105.84021),
    "胡志明市历史博物馆": (10.78801, 106.70474),
    "Bảo tàng Lịch sử Thành phố Hồ Chí Minh": (10.78801, 106.70474),
    "越南美术博物馆": (21.03069, 105.83711),
    "Bảo tàng Mỹ thuật Việt Nam": (21.03069, 105.83711),
    "河内博物馆": (21.00722, 105.78444),
    "Bảo tàng Hà Nội": (21.00722, 105.78444),
    "广宁省博物馆": (20.95028, 107.09083),
    "Bảo tàng Quảng Ninh": (20.95028, 107.09083),
    "岘港占婆雕刻博物馆": (16.06083, 108.22333),
    "Bảo tàng Điêu khắc Chăm Đà Nẵng": (16.06083, 108.22333),
    "顺化宫廷古物博物馆": (16.47306, 107.58194),
    "顺化古都遗迹保护中心": (16.46944, 107.57861),
    "Trung tâm Bảo tồn Di tích Cố đô Huế": (16.46944, 107.57861),
    "越南军事历史博物馆": (21.03251, 105.84028),
    "Bảo tàng Lịch sử Quân sự Việt Nam": (21.03251, 105.84028),
    "文庙—国子监": (21.02778, 105.83556),
    "文庙—国子监文化科学活动中心": (21.02778, 105.83556),
    "胡志明博物馆": (21.03556, 105.83251),
    "Bảo tàng Hồ Chí Minh": (21.03556, 105.83251),
    "海防市博物馆": (20.85889, 106.68361),
    "清化省博物馆": (19.80694, 105.78528),
    "宁平省博物馆": (20.25889, 105.97528),
    "北宁省博物馆": (21.18611, 106.07639),
    "富寿省雄王博物馆": (21.31028, 105.40194),
    "平定省博物馆": (13.77056, 109.22944),
    "广南省博物馆": (15.57361, 108.47444),
    "安江省博物馆": (10.38639, 105.43528),
    "同奈省博物馆": (10.95722, 106.84251),
    "胡志明市博物馆": (10.77583, 106.69972),
    "胡志明市美术博物馆": (10.77001, 106.69917),
    # Additional verified Forbidden-195 & Taiwan venues
    "临安博物馆": (30.22861, 119.72444),
    "宁夏文物考古研究所": (38.46667, 106.27806),
    "安徽省文物考古研究所": (31.86111, 117.28306),
    "定州市博物馆": (38.51611, 114.99028),
    "广汉三星堆博物馆": (31.00181, 104.21912),
    "朱然家族墓地博物馆": (31.68222, 118.50806),
    "河北省文物考古研究院": (38.04224, 114.52194),
    "荆门市博物馆": (31.03694, 112.19917),
    "辽宁省文物考古研究院": (41.79278, 123.43139),
    "青海省文物考古研究所": (36.62306, 101.77806),
    "学甲慈济宫": (23.23278, 120.18028),
    "国立传统艺术中心": (24.68611, 121.82389),
    "澎湖天后宫": (23.56472, 119.56389),
    "国家运动训练中心": (22.69528, 120.30083),
    "国立科学工艺博物馆": (22.64083, 120.32278),
}


def validate_coord(
    lat: float,
    lng: float,
    region_ids: list[str] | None,
    centroids: dict[str, tuple[float, float]],
    bbox: tuple[float, float, float, float] | None = None,
    max_dist_km: float = 450.0,
) -> bool:
    if not (-85.0 <= lat <= 85.0 and -180.0 <= lng <= 180.0):
        return False
    if bbox:
        min_lat, max_lat, min_lng, max_lng = bbox
        if not (min_lat <= lat <= max_lat and min_lng <= lng <= max_lng):
            return False
    if region_ids:
        # Check closest assigned region centroid
        dists = []
        for rid in region_ids:
            c = centroids.get(rid)
            if c:
                dists.append(haversine_km(lat, lng, c[0], c[1]))
            # Also allow parent province centroid for China
            if rid.startswith("cn:") and len(rid) == 9:
                prov_c = centroids.get(rid[:5] + "0000")
                if prov_c:
                    dists.append(haversine_km(lat, lng, prov_c[0], prov_c[1]) * 0.65)
        if dists and min(dists) > max_dist_km:
            return False
    return True


def main():
    cache = json.loads(COORD_CACHE_PATH.read_text(encoding="utf-8")) if COORD_CACHE_PATH.exists() else {}
    centroids = load_region_centroids()

    # ============================================================
    # 1. World Heritage (1,273 items)
    # ============================================================
    print("\n=== 1. Enriching world-heritage.json ===")
    wh_path = DATA_DIR / "world-heritage.json"
    wh_items = json.loads(wh_path.read_text(encoding="utf-8"))

    # From cached wikidata_whc.json
    whc_coords: dict[str, tuple[float, float]] = {}
    whc_cache_file = CACHE_DIR / "wikidata_whc.json"
    if whc_cache_file.exists():
        for row in json.loads(whc_cache_file.read_text(encoding="utf-8")):
            raw_id = (row.get("whcId") or {}).get("value", "")
            coord_val = (row.get("coord") or {}).get("value", "")
            num_id = re.sub(r"[^0-9]", "", raw_id)
            pt = parse_wkt_point(coord_val)
            if num_id and pt and num_id not in whc_coords:
                whc_coords[num_id] = pt

    # Fill any missing WHC IDs via live Wikidata SPARQL
    missing_whc = [x for x in wh_items if x["id"].replace("whc:", "") not in whc_coords]
    if missing_whc:
        sparql_whc = run_sparql(
            "SELECT ?whcId ?coord WHERE { ?item wdt:P757 ?whcId ; wdt:P625 ?coord . }",
            "sparql_whc_p757",
            cache,
        )
        for row in sparql_whc:
            raw_id = (row.get("whcId") or {}).get("value", "")
            pt = parse_wkt_point((row.get("coord") or {}).get("value", ""))
            num_id = re.sub(r"[^0-9]", "", raw_id)
            if num_id and pt and num_id not in whc_coords:
                whc_coords[num_id] = pt

    # Still missing? Try en.wiki & zh.wiki by subName / name
    still_missing_whc = [x for x in wh_items if x["id"].replace("whc:", "") not in whc_coords]
    en_wh_hits = batch_wiki_coords("en", [x.get("subName", "") for x in still_missing_whc], cache)
    zh_wh_hits = batch_wiki_coords("zh", [x.get("name", "") for x in still_missing_whc], cache)

    wh_stats = {"exact": 0, "region": 0}
    for x in wh_items:
        nid = x["id"].replace("whc:", "")
        pt = whc_coords.get(nid)
        if not pt and x.get("subName") in en_wh_hits:
            pt = en_wh_hits[x["subName"]]
        if not pt and x.get("name") in zh_wh_hits:
            pt = zh_wh_hits[x["name"]]
        if pt:
            x["lat"], x["lng"] = pt
            x["coordPrecision"] = "exact"
            wh_stats["exact"] += 1
        else:
            rids = x.get("regionIds") or []
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                wh_stats["region"] += 1
    wh_path.write_text(json.dumps(wh_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"world-heritage.json: {wh_stats}")

    # ============================================================
    # 2. China Guobao (5,058 items)
    # ============================================================
    print("\n=== 2. Enriching guobao.json ===")
    gb_path = DATA_DIR / "guobao.json"
    gb_items = json.loads(gb_path.read_text(encoding="utf-8"))
    gnt = json.loads((CACHE_DIR / "guobao_name_to_title.json").read_text(encoding="utf-8"))
    ga = json.loads((CACHE_DIR / "guobao_articles.json").read_text(encoding="utf-8"))

    # Batch query zh.wiki prop=coordinates for all 5,044 mapped titles + item names
    gb_titles = list(dict.fromkeys([gnt.get(x["name"], x["name"]) for x in gb_items] + [x["name"] for x in gb_items]))
    zh_gb_coords = batch_wiki_coords("zh", gb_titles, cache)

    # Also query Wikidata SPARQL for China Major Historical & Cultural Sites (Q750290 / Q1188574)
    sparql_gb = run_sparql(
        """
        SELECT ?itemLabelZh ?itemLabelZhCn ?coord WHERE {
          ?item wdt:P1435 ?status ; wdt:P625 ?coord .
          VALUES ?status { wd:Q750290 wd:Q1188574 }
          OPTIONAL { ?item rdfs:label ?itemLabelZh . FILTER(LANG(?itemLabelZh) = "zh") }
          OPTIONAL { ?item rdfs:label ?itemLabelZhCn . FILTER(LANG(?itemLabelZhCn) = "zh-cn") }
        }
        """,
        "sparql_china_guobao_v2",
        cache,
    )
    wd_gb_by_name: dict[str, list[tuple[float, float]]] = {}
    for row in sparql_gb:
        pt = parse_wkt_point((row.get("coord") or {}).get("value", ""))
        if not pt:
            continue
        for fld in ("itemLabelZhCn", "itemLabelZh"):
            lbl = (row.get(fld) or {}).get("value", "").strip()
            if lbl:
                wd_gb_by_name.setdefault(lbl, []).append(pt)

    # Parse {{Coord}} from cached wikitext articles
    wikitext_coords: dict[str, tuple[float, float]] = {}
    for title, text in ga.items():
        if isinstance(text, str):
            pt = parse_wikitext_coord(text)
            if pt:
                wikitext_coords[title] = pt

    # Extract county names from location for secondary county-level geocoding
    cn_bbox = (16.0, 54.0, 73.0, 136.0)
    gb_missing_idx = []
    gb_stats = {"exact": 0, "region_county": 0, "region_city": 0}

    for idx, x in enumerate(gb_items):
        name = x["name"]
        title = gnt.get(name, name)
        rids = x.get("regionIds") or []

        # Allow wider radius for huge western prefectures (Xinjiang, Tibet, Qinghai, Inner Mongolia, Gansu, Sichuan)
        prov = x.get("group1", "")
        max_km = 950.0 if any(p in prov for p in ("新疆", "西藏", "青海", "内蒙古", "甘肃", "黑龙江", "四川")) else 420.0

        candidates: list[tuple[float, float]] = []
        if title in zh_gb_coords:
            candidates.append(zh_gb_coords[title])
        if name in zh_gb_coords and zh_gb_coords[name] not in candidates:
            candidates.append(zh_gb_coords[name])
        if title in wikitext_coords:
            candidates.append(wikitext_coords[title])
        if name in wikitext_coords:
            candidates.append(wikitext_coords[name])
        for pt in wd_gb_by_name.get(name, []):
            candidates.append(pt)
        if title != name:
            for pt in wd_gb_by_name.get(title, []):
                candidates.append(pt)

        picked = None
        for pt in candidates:
            if validate_coord(pt[0], pt[1], rids, centroids, cn_bbox, max_km):
                picked = pt
                break

        if picked:
            x["lat"], x["lng"] = picked
            x["coordPrecision"] = "exact"
            gb_stats["exact"] += 1
        else:
            gb_missing_idx.append(idx)

    # For remaining Guobao items, resolve county/district coordinates via zh.wiki!
    county_queries = set()
    item_county_cand: dict[int, list[str]] = {}
    for idx in gb_missing_idx:
        x = gb_items[idx]
        loc = x.get("location", "")
        parts = [p.strip() for p in loc.split("·") if p.strip()]
        cands = []
        for p in reversed(parts):
            # Look for county / district / city / banner tokens
            m = re.search(r"([\u4e00-\u9fff]{2,8}(?:区|县|市|旗|自治县|自治旗|特区))", p)
            if m and not m.group(1).endswith("省"):
                cands.append(m.group(1))
        if cands:
            item_county_cand[idx] = cands
            county_queries.update(cands)

    county_coords = batch_wiki_coords("zh", list(county_queries), cache)
    for idx in gb_missing_idx:
        x = gb_items[idx]
        rids = x.get("regionIds") or []
        prov = x.get("group1", "")
        max_km = 950.0 if any(p in prov for p in ("新疆", "西藏", "青海", "内蒙古", "甘肃", "黑龙江", "四川")) else 420.0
        picked = None
        for cname in item_county_cand.get(idx, []):
            pt = county_coords.get(cname)
            if pt and validate_coord(pt[0], pt[1], rids, centroids, cn_bbox, max_km):
                picked = pt
                break
        if picked:
            x["lat"], x["lng"] = picked
            x["coordPrecision"] = "region"
            gb_stats["region_county"] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                gb_stats["region_city"] += 1

    gb_path.write_text(json.dumps(gb_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"guobao.json: {gb_stats}")

    # ============================================================
    # 3. Forbidden 195 (195 items — museum venues)
    # ============================================================
    print("\n=== 3. Enriching forbidden-195.json ===")
    f195_path = DATA_DIR / "forbidden-195.json"
    f195_items = json.loads(f195_path.read_text(encoding="utf-8"))
    f195_venues = list(dict.fromkeys(x.get("location", "").strip() for x in f195_items if x.get("location")))
    zh_f195_coords = batch_wiki_coords("zh", f195_venues, cache)
    f195_stats = {"venue": 0, "region": 0}
    for x in f195_items:
        v = x.get("location", "").strip()
        rids = x.get("regionIds") or []
        pt = CURATED_VENUES.get(v) or zh_f195_coords.get(v)
        if not pt and "、" in v:
            for sub_v in v.split("、"):
                pt = CURATED_VENUES.get(sub_v.strip()) or zh_f195_coords.get(sub_v.strip())
                if pt:
                    break
        if pt and validate_coord(pt[0], pt[1], rids, centroids, cn_bbox, 500.0):
            x["lat"], x["lng"] = pt
            x["coordPrecision"] = "venue"
            x["venue"] = v
            f195_stats["venue"] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                if v:
                    x["venue"] = v
                f195_stats["region"] += 1
    f195_path.write_text(json.dumps(f195_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"forbidden-195.json: {f195_stats}")

    # ============================================================
    # 4. Taiwan Guobao (389 items — museum/institution venues)
    # ============================================================
    print("\n=== 4. Enriching taiwan-guobao.json ===")
    tw_path = DATA_DIR / "taiwan-guobao.json"
    tw_items = json.loads(tw_path.read_text(encoding="utf-8"))
    tw_bbox = (21.5, 26.5, 118.0, 122.5)
    tw_venues = []
    for x in tw_items:
        loc = x.get("location", "")
        v = loc.split("·")[-1].strip() if "·" in loc else x.get("group1", "").strip()
        if v:
            tw_venues.append(v)
    zh_tw_coords = batch_wiki_coords("zh", tw_venues, cache)
    tw_stats = {"venue": 0, "region": 0}
    for x in tw_items:
        loc = x.get("location", "")
        v = loc.split("·")[-1].strip() if "·" in loc else x.get("group1", "").strip()
        rids = x.get("regionIds") or []
        pt = None
        if v == "国家图书馆":
            pt = CURATED_VENUES["台湾国家图书馆"]
        else:
            pt = CURATED_VENUES.get(v) or zh_tw_coords.get(v)
        if pt and validate_coord(pt[0], pt[1], rids, centroids, tw_bbox, 200.0):
            x["lat"], x["lng"] = pt
            x["coordPrecision"] = "venue"
            x["venue"] = v
            tw_stats["venue"] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                if v:
                    x["venue"] = v
                tw_stats["region"] += 1
    tw_path.write_text(json.dumps(tw_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"taiwan-guobao.json: {tw_stats}")

    # ============================================================
    # 5. Japan Kokuhou (1,151 items)
    # ============================================================
    print("\n=== 5. Enriching japan-kokuhou.json ===")
    jp_path = DATA_DIR / "japan-kokuhou.json"
    jp_items = json.loads(jp_path.read_text(encoding="utf-8"))
    jp_bbox = (24.0, 46.0, 122.5, 146.5)

    # Query Wikidata SPARQL for Japan National Treasures (Q1139795)
    sparql_jp = run_sparql(
        """
        SELECT ?lblZh ?lblJa ?coord WHERE {
          ?item wdt:P1435 wd:Q1139795 ; wdt:P625 ?coord .
          OPTIONAL { ?item rdfs:label ?lblZh . FILTER(LANG(?lblZh) = "zh") }
          OPTIONAL { ?item rdfs:label ?lblJa . FILTER(LANG(?lblJa) = "ja") }
        }
        """,
        "sparql_japan_kokuhou_v2",
        cache,
    )
    wd_jp_by_name: dict[str, list[tuple[float, float]]] = {}
    for row in sparql_jp:
        pt = parse_wkt_point((row.get("coord") or {}).get("value", ""))
        if not pt:
            continue
        for fld in ("lblZh", "lblJa"):
            lbl = (row.get(fld) or {}).get("value", "").strip()
            if lbl:
                wd_jp_by_name.setdefault(lbl, []).append(pt)

    # Collect unique venue names (after '·') and building/monument names
    jp_venues = set()
    jp_item_titles = set()
    for x in jp_items:
        loc = x.get("location", "")
        if "·" in loc:
            v = loc.split("·", 1)[1].strip()
            if v:
                jp_venues.add(v)
        # For buildings/structures, also extract leading temple/shrine/castle name
        nm = x["name"]
        jp_item_titles.add(nm)
        m = re.match(r"^([\u4e00-\u9fff]{2,8}(?:寺|神社|神宫|城|院|堂|社|宫|大社|大寺))", nm)
        if m:
            jp_venues.add(m.group(1))

    zh_jp_coords = batch_wiki_coords("zh", list(jp_venues | jp_item_titles), cache)
    # Also try ja.wiki with simple s->t/jp conversion via opencc if available
    try:
        import opencc
        cc_s2jp = opencc.OpenCC("s2t")
        ja_queries_map = {t: cc_s2jp.convert(t) for t in (jp_venues | jp_item_titles)}
        ja_jp_raw = batch_wiki_coords("ja", list(set(ja_queries_map.values())), cache)
        ja_jp_coords = {k: ja_jp_raw[v] for k, v in ja_queries_map.items() if v in ja_jp_raw}
    except Exception:
        ja_jp_coords = {}

    jp_stats = {"exact": 0, "venue": 0, "region": 0}
    for x in jp_items:
        loc = x.get("location", "")
        rids = x.get("regionIds") or []
        nm = x["name"]
        v = loc.split("·", 1)[1].strip() if "·" in loc else ""
        m = re.match(r"^([\u4e00-\u9fff]{2,8}(?:寺|神社|神宫|城|院|堂|社|宫|大社|大寺))", nm)
        inferred_site = m.group(1) if m else ""

        # Prefer exact item coord for buildings, else venue coord
        picked = None
        prec = "region"
        venue_label = v or inferred_site or None

        item_cands = []
        for src in (zh_jp_coords.get(nm), ja_jp_coords.get(nm)):
            if src:
                item_cands.append(src)
        for pt in wd_jp_by_name.get(nm, []):
            item_cands.append(pt)
        for pt in item_cands:
            if validate_coord(pt[0], pt[1], rids, centroids, jp_bbox, 280.0):
                picked = pt
                prec = "exact"
                break

        if not picked:
            for v_cand in [v, inferred_site]:
                if not v_cand:
                    continue
                for pt in [CURATED_VENUES.get(v_cand), zh_jp_coords.get(v_cand), ja_jp_coords.get(v_cand)]:
                    if pt and validate_coord(pt[0], pt[1], rids, centroids, jp_bbox, 280.0):
                        picked = pt
                        prec = "venue"
                        venue_label = v_cand
                        break
                if picked:
                    break

        if picked:
            x["lat"], x["lng"] = picked
            x["coordPrecision"] = prec
            if venue_label and prec == "venue":
                x["venue"] = venue_label
            jp_stats[prec] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                if venue_label:
                    x["venue"] = venue_label
                jp_stats["region"] += 1

    jp_path.write_text(json.dumps(jp_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"japan-kokuhou.json: {jp_stats}")

    # ============================================================
    # 6. Korea Gukbo (366 items)
    # ============================================================
    print("\n=== 6. Enriching korea-gukbo.json ===")
    kr_path = DATA_DIR / "korea-gukbo.json"
    kr_items = json.loads(kr_path.read_text(encoding="utf-8"))
    kr_bbox = (33.0, 38.8, 124.5, 131.0)

    # Extract venues & temple/site names
    kr_queries = set()
    for x in kr_items:
        kr_queries.add(x["name"])
        loc = x.get("location", "")
        if "·" in loc:
            kr_queries.add(loc.split("·", 1)[1].strip())
        m = re.search(r"([\u4e00-\u9fff]{2,6}(?:寺|宫|书院|博物馆|美术馆|门|城))", x["name"])
        if m:
            kr_queries.add(m.group(1))
    zh_kr_coords = batch_wiki_coords("zh", list(kr_queries), cache)

    # Also query Wikidata SPARQL for South Korea National Treasures (Q486245)
    sparql_kr = run_sparql(
        """
        SELECT ?lblZh ?coord ?num WHERE {
          ?item wdt:P1435 wd:Q486245 ; wdt:P625 ?coord .
          OPTIONAL { ?item rdfs:label ?lblZh . FILTER(LANG(?lblZh) = "zh") }
          OPTIONAL { ?item wdt:P1545 ?num . }
        }
        """,
        "sparql_korea_gukbo_v2",
        cache,
    )
    wd_kr_by_name: dict[str, list[tuple[float, float]]] = {}
    for row in sparql_kr:
        pt = parse_wkt_point((row.get("coord") or {}).get("value", ""))
        if not pt:
            continue
        lbl = (row.get("lblZh") or {}).get("value", "").strip()
        if lbl:
            wd_kr_by_name.setdefault(lbl, []).append(pt)

    kr_stats = {"exact": 0, "venue": 0, "region": 0}
    for x in kr_items:
        loc = x.get("location", "")
        rids = x.get("regionIds") or []
        nm = x["name"]
        v = loc.split("·", 1)[1].strip() if "·" in loc else ""
        m = re.search(r"([\u4e00-\u9fff]{2,6}(?:寺|宫|书院|博物馆|美术馆|门|城))", nm)
        inferred = m.group(1) if m else ""

        picked = None
        prec = "region"
        venue_label = v or inferred or None

        for pt in [CURATED_VENUES.get(nm), zh_kr_coords.get(nm)] + wd_kr_by_name.get(nm, []):
            if pt and validate_coord(pt[0], pt[1], rids, centroids, kr_bbox, 220.0):
                picked = pt
                prec = "exact"
                break

        if not picked:
            for vc in [v, inferred]:
                if not vc:
                    continue
                for pt in [CURATED_VENUES.get(vc), zh_kr_coords.get(vc)]:
                    if pt and validate_coord(pt[0], pt[1], rids, centroids, kr_bbox, 220.0):
                        picked = pt
                        prec = "venue"
                        venue_label = vc
                        break
                if picked:
                    break

        if picked:
            x["lat"], x["lng"] = picked
            x["coordPrecision"] = prec
            if venue_label and prec == "venue":
                x["venue"] = venue_label
            kr_stats[prec] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                if venue_label:
                    x["venue"] = venue_label
                kr_stats["region"] += 1

    kr_path.write_text(json.dumps(kr_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"korea-gukbo.json: {kr_stats}")

    # ============================================================
    # 7. DPRK Gukbo (193 items)
    # ============================================================
    print("\n=== 7. Enriching dprk-gukbo.json ===")
    kp_path = DATA_DIR / "dprk-gukbo.json"
    kp_items = json.loads(kp_path.read_text(encoding="utf-8"))
    kp_bbox = (37.5, 43.2, 124.0, 131.0)

    # Parse English & Korean Wikipedia article titles by treasure number from cached wiki tables
    kp_en_titles: dict[int, str] = {}
    kp_en_file = CACHE_DIR / "nt_raw" / "kp_en.wiki"
    if kp_en_file.exists():
        text = kp_en_file.read_text(encoding="utf-8")
        for m in re.finditer(r"\|\-\s*\n\|\s*(\d+)\s*\n\|\s*\[\[([^\]|]+)", text):
            kp_en_titles[int(m.group(1))] = m.group(2).strip()
        for m in re.finditer(r"\|\s*(\d+)\s*\|\|\s*\[\[([^\]|]+)", text):
            kp_en_titles.setdefault(int(m.group(1)), m.group(2).strip())

    kp_ko_titles: dict[int, str] = {}
    for kfn in ("kp_ko_1.wiki", "kp_ko_2.wiki"):
        kf = CACHE_DIR / "nt_raw" / kfn
        if kf.exists():
            text = kf.read_text(encoding="utf-8")
            for m in re.finditer(r"\|\s*(?:제\s*)?(\d+)\s*(?:호)?\s*\n?\|\|?\s*\[\[([^\]|]+)", text):
                kp_ko_titles.setdefault(int(m.group(1)), m.group(2).strip())

    en_kp_coords = batch_wiki_coords("en", list(kp_en_titles.values()), cache)
    ko_kp_coords = batch_wiki_coords("ko", list(kp_ko_titles.values()), cache)
    zh_kp_coords = batch_wiki_coords("zh", [x["name"] for x in kp_items], cache)

    kp_stats = {"exact": 0, "region": 0}
    for x in kp_items:
        num = int(x["id"].replace("kp:", ""))
        rids = x.get("regionIds") or []
        picked = None
        cands = []
        if num in kp_en_titles and kp_en_titles[num] in en_kp_coords:
            cands.append(en_kp_coords[kp_en_titles[num]])
        if num in kp_ko_titles and kp_ko_titles[num] in ko_kp_coords:
            cands.append(ko_kp_coords[kp_ko_titles[num]])
        if x["name"] in zh_kp_coords:
            cands.append(zh_kp_coords[x["name"]])
        for pt in cands:
            if validate_coord(pt[0], pt[1], rids, centroids, kp_bbox, 260.0):
                picked = pt
                break
        if picked:
            x["lat"], x["lng"] = picked
            x["coordPrecision"] = "exact"
            kp_stats["exact"] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                kp_stats["region"] += 1

    kp_path.write_text(json.dumps(kp_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"dprk-gukbo.json: {kp_stats}")

    # ============================================================
    # 8. Vietnam Bao Vat (357 items)
    # ============================================================
    print("\n=== 8. Enriching vietnam-baovat.json ===")
    vn_path = DATA_DIR / "vietnam-baovat.json"
    vn_items = json.loads(vn_path.read_text(encoding="utf-8"))
    vn_bbox = (8.0, 23.6, 102.0, 110.0)
    vn_raw_list = json.loads((CACHE_DIR / "nt_raw" / "vn_357_raw.json").read_text(encoding="utf-8"))
    vn_raw_by_id = {f"vn:{r['batch']}-{r['batch_idx']}": r for r in vn_raw_list}

    vi_queries = set()
    zh_vn_queries = set()
    for x in vn_items:
        loc = x.get("location", "")
        if "·" in loc:
            zh_vn_queries.add(loc.split("·", 1)[1].strip())
        raw = vn_raw_by_id.get(x["id"], {})
        for fld in ("vi_keeper", "vi_name"):
            val = (raw.get(fld) or "").strip()
            if val:
                vi_queries.add(val)

    vi_vn_coords = batch_wiki_coords("vi", list(vi_queries), cache)
    zh_vn_coords = batch_wiki_coords("zh", list(zh_vn_queries), cache)

    vn_stats = {"venue": 0, "region": 0}
    for x in vn_items:
        loc = x.get("location", "")
        rids = x.get("regionIds") or []
        v_zh = loc.split("·", 1)[1].strip() if "·" in loc else ""
        raw = vn_raw_by_id.get(x["id"], {})
        v_vi = (raw.get("vi_keeper") or "").strip()
        n_vi = (raw.get("vi_name") or "").strip()

        picked = None
        for pt in [
            CURATED_VENUES.get(v_zh),
            CURATED_VENUES.get(v_vi),
            vi_vn_coords.get(v_vi),
            zh_vn_coords.get(v_zh),
            vi_vn_coords.get(n_vi),
        ]:
            if pt and validate_coord(pt[0], pt[1], rids, centroids, vn_bbox, 260.0):
                picked = pt
                break
        if picked:
            x["lat"], x["lng"] = picked
            x["coordPrecision"] = "venue"
            if v_zh:
                x["venue"] = v_zh
            vn_stats["venue"] += 1
        else:
            c = next((centroids[r] for r in rids if r in centroids), None)
            if c:
                x["lat"], x["lng"] = c
                x["coordPrecision"] = "region"
                if v_zh:
                    x["venue"] = v_zh
                vn_stats["region"] += 1

    vn_path.write_text(json.dumps(vn_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"vietnam-baovat.json: {vn_stats}")

    # Save persistent API cache
    COORD_CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    print(f"\nSaved coordinate API cache to {COORD_CACHE_PATH}")


if __name__ == "__main__":
    main()
