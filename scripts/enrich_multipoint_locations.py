#!/usr/bin/env python3
"""
Enriches multi-location (serial / cross-region) heritage items in:
  - public/data/world-heritage.json (all 486 UNESCO serial sites -> 5,600+ component points!)
  - public/data/guobao.json (major cross-province sites + all 54 province-only exact-coord sites!)

What this script does:
1. Attaches `points: [{ name, lat, lng }, ...]` for every multi-location heritage item
   so every sub-site renders its own pin on the map, participates in Nearby GPS/map-center
   distance search, and can be individually located/navigated from ItemDetailSheet.
2. Uses Shapely point-in-polygon against `china-cities.topo.json` (with WGS-84 -> GCJ-02
   for Mainland China) + `world-admin1.topo.json` to compute complete leaf `regionIds`
   from ALL component points (never dropping any city/district/province!).
3. Upgrades coarse `"中国"` / country-only `location` strings on World Heritage items to
   concrete Chinese province/city/district labels (and ensures full province/city names
   and sub-site names are indexed in `searchText`).
4. Upgrades all 54 province-only `guobao.json` entries (like 故宫, 天安门, 恭王府, 独乐寺,
   宝顶山摩崖造像, 榆林窟, 武当山金殿, 古格王国遗址) to their exact leaf district/city
   `regionIds` and district-qualified `location`.
"""
import json
import math
import re
import opencc
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

cc = opencc.OpenCC("t2s")
HAS_CJK = re.compile(r"[\u4e00-\u9fff]")

# ============================================================
# WGS-84 -> GCJ-02 (matches src/lib/geo.ts)
# ============================================================
_PI = math.pi
_A = 6378245.0
_EE = 0.00669342162296594323

def _out_of_china_mainland(lng: float, lat: float) -> bool:
    if lng < 72.004 or lng > 137.8347 or lat < 0.8293 or lat > 55.8271:
        return True
    # Exclude Taiwan main island & Penghu (WGS-84 in our china-cities.topo.json)
    if 119.2 <= lng <= 122.2 and 21.8 <= lat <= 25.4:
        return True
    return False

def _tlat(x: float, y: float) -> float:
    r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    r += (20.0 * math.sin(y * _PI) + 40.0 * math.sin(y / 3.0 * _PI)) * 2.0 / 3.0
    r += (160.0 * math.sin(y / 12.0 * _PI) + 320.0 * math.sin(y * _PI / 30.0)) * 2.0 / 3.0
    return r

def _tlng(x: float, y: float) -> float:
    r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    r += (20.0 * math.sin(x * _PI) + 40.0 * math.sin(x / 3.0 * _PI)) * 2.0 / 3.0
    r += (150.0 * math.sin(x / 12.0 * _PI) + 300.0 * math.sin(x / 30.0 * _PI)) * 2.0 / 3.0
    return r

def wgs84_to_gcj02(lng: float, lat: float) -> tuple[float, float]:
    if _out_of_china_mainland(lng, lat):
        return lng, lat
    dlat = _tlat(lng - 105.0, lat - 35.0)
    dlng = _tlng(lng - 105.0, lat - 35.0)
    rad = lat / 180.0 * _PI
    magic = math.sin(rad)
    magic = 1.0 - _EE * magic * magic
    sqrt_magic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((_A * (1.0 - _EE)) / (magic * sqrt_magic) * _PI)
    dlng = (dlng * 180.0) / (_A / sqrt_magic * math.cos(rad) * _PI)
    return lng + dlng, lat + dlat

# ============================================================
# TopoJSON decoder (pure Python, zero extra dependencies)
# ============================================================
def decode_topojson(topo: dict, obj_name: str):
    transform = topo.get("transform")
    raw_arcs = topo["arcs"]
    decoded_arcs = []
    for arc in raw_arcs:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            if transform:
                px = x * transform["scale"][0] + transform["translate"][0]
                py = y * transform["scale"][1] + transform["translate"][1]
            else:
                px, py = x, y
            pts.append((px, py))
        decoded_arcs.append(pts)

    def stitch_ring(arc_indices):
        ring = []
        for idx in arc_indices:
            pts = decoded_arcs[idx] if idx >= 0 else list(reversed(decoded_arcs[~idx]))
            if ring and pts and ring[-1] == pts[0]:
                ring.extend(pts[1:])
            else:
                ring.extend(pts)
        if ring and ring[0] != ring[-1]:
            ring.append(ring[0])
        return ring

    feats = []
    for g in topo["objects"][obj_name]["geometries"]:
        gt = g["type"]
        if gt == "Polygon":
            coords = [stitch_ring(r) for r in g["arcs"]]
            geom = {"type": "Polygon", "coordinates": coords}
        elif gt == "MultiPolygon":
            coords = [[stitch_ring(r) for r in poly] for poly in g["arcs"]]
            geom = {"type": "MultiPolygon", "coordinates": coords}
        else:
            continue
        feats.append({"properties": g.get("properties") or {}, "geometry": geom})
    return feats

def build_spatial_index():
    # China cities/districts (GCJ-02 for Mainland, WGS-84 for Taiwan)
    cn_topo = json.load(open("public/data/map/china-cities.topo.json", "r", encoding="utf-8"))
    cn_feats = decode_topojson(cn_topo, "cities")
    cn_geoms = []
    cn_props = []
    region_meta = {}

    for f in cn_feats:
        p = f["properties"]
        rid = p.get("id")
        if not rid:
            continue
        region_meta[rid] = p
        try:
            s = shape(f["geometry"])
            if not s.is_valid:
                s = s.buffer(0)
            cn_geoms.append(s)
            cn_props.append(p)
        except Exception:
            pass
    cn_tree = STRtree(cn_geoms)

    # World Admin-1 (WGS-84)
    w_topo = json.load(open("public/data/map/world-admin1.topo.json", "r", encoding="utf-8"))
    w_geoms = []
    w_props = []
    for cc_key in w_topo["objects"]:
        for f in decode_topojson(w_topo, cc_key):
            p = f["properties"]
            rid = p.get("id")
            if not rid:
                continue
            region_meta[rid] = p
            try:
                s = shape(f["geometry"])
                if not s.is_valid:
                    s = s.buffer(0)
                w_geoms.append(s)
                w_props.append(p)
            except Exception:
                pass
    w_tree = STRtree(w_geoms)

    def lookup_region(lat: float, lng: float, prefer_china: bool = False) -> str | None:
        # 1. Try China cities/districts (GCJ-02 for Mainland, WGS-84 for Taiwan)
        if 72.0 <= lng <= 136.0 and 17.0 <= lat <= 54.5:
            glng, glat = wgs84_to_gcj02(lng, lat)
            pt_gcj = Point(glng, glat)
            for idx in cn_tree.query(pt_gcj):
                if cn_geoms[idx].contains(pt_gcj):
                    return cn_props[idx]["id"]
            # Fallback nearest within ~0.04 deg (~4km) for coastal/border points
            pt_wgs = Point(lng, lat)
            for idx in cn_tree.query(pt_wgs):
                if cn_geoms[idx].contains(pt_wgs):
                    return cn_props[idx]["id"]
            if prefer_china:
                best_id, best_d = None, 0.08
                for idx in cn_tree.query(pt_gcj.buffer(0.08)):
                    d = cn_geoms[idx].distance(pt_gcj)
                    if d < best_d:
                        best_d = d
                        best_id = cn_props[idx]["id"]
                if best_id:
                    return best_id

        # 2. Try global Admin-1 (WGS-84)
        pt_wgs = Point(lng, lat)
        for idx in w_tree.query(pt_wgs):
            if w_geoms[idx].contains(pt_wgs):
                return w_props[idx]["id"]
        best_id, best_d = None, 0.08
        for idx in w_tree.query(pt_wgs.buffer(0.08)):
            d = w_geoms[idx].distance(pt_wgs)
            if d < best_d:
                best_d = d
                best_id = w_props[idx]["id"]
        return best_id

    return lookup_region, region_meta

# ============================================================
# Curated Chinese component names for Chinese UNESCO serial sites
# ============================================================
CHINA_COMP_ZH = {
    # 438 长城
    "438-001": "八达岭长城",
    "438-002": "山海关长城",
    "438-003": "嘉峪关长城",
    # 439 明清故宫
    "439-001": "北京故宫",
    "439-002": "沈阳故宫",
    # 441 秦始皇陵及兵马俑坑
    "441-001": "秦始皇陵",
    "441-002": "秦兵马俑坑",
    # 707 布达拉宫历史建筑群
    "707-001": "布达拉宫",
    "707-002": "大昭寺",
    "707-003": "罗布林卡",
    # 779 峨眉山—乐山大佛
    "779-001": "峨眉山",
    "779-002": "乐山大佛",
    # 811 丽江古城
    "811-001": "大研古城",
    "811-002": "黑龙潭",
    "811-003": "白沙古镇",
    "811-004": "束河古镇",
    # 812 平遥古城
    "812-001": "平遥古城",
    "812-002": "双林寺",
    "812-003": "镇国寺",
    # 813 苏州古典园林
    "813-001": "拙政园",
    "813-002": "留园",
    "813-003": "网师园",
    "813-004": "环秀山庄",
    "813-005": "沧浪亭",
    "813-006": "狮子林",
    "813-007": "艺圃",
    "813-008": "耦园",
    "813-009": "退思园",
    # 911 武夷山
    "911-001": "武夷山（核心景区）",
    "911-002": "武夷山（城村汉城遗址）",
    # 1002 皖南古村落
    "1002-001": "西递村",
    "1002-002": "宏村",
    # 1004 明清皇家陵寝
    "1004-001": "明显陵",
    "1004-002": "清东陵",
    "1004-003": "清西陵",
    "1004-004": "明十三陵",
    "1004-005": "明孝陵",
    "1004-006": "常遇春墓",
    "1004-007": "仇成墓",
    "1004-008": "吴良墓",
    "1004-009": "吴桢墓",
    "1004-010": "徐达墓",
    "1004-011": "李文忠墓",
    "1004-012": "清永陵",
    "1004-013": "清福陵",
    "1004-014": "清昭陵",
    # 1110 澳门历史城区
    "1110-001": "澳门历史城区（第一区）",
    "1110-002": "东望洋炮台及灯塔（第二区）",
    # 1112 开平碉楼
    "1112-001": "三门里迎龙楼",
    "1112-002": "自力村碉楼群",
    "1112-003": "马降龙村落群",
    "1112-004": "锦江里碉楼群",
    # 1113 福建土楼
    "1113-001": "初溪土楼群",
    "1113-002": "田螺坑土楼群",
    "1113-003": "河坑土楼群",
    "1113-004": "洪坑土楼群",
    "1113-005": "高北土楼群",
    "1113-006": "衍香楼",
    "1113-007": "振福楼",
    "1113-008": "怀远楼",
    "1113-009": "和贵楼",
    "1113-010": "大地土楼群（二宜楼）",
    # 1114 殷墟
    "1114-001": "殷墟宫殿宗庙遗址区",
    "1114-002": "殷墟王陵遗址区",
    # 1135 高句丽王城王陵
    "1135-001": "五女山山城",
    "1135-002": "国内城",
    "1135-003": "丸都山城",
    "1135-004": "高句丽王陵与贵族墓葬",
    "1135-005": "好太王碑与太王陵",
    # 1248 中国南方喀斯特
    "1248-001": "石林喀斯特（乃古石林）",
    "1248-002": "石林喀斯特（大小石林）",
    "1248-003": "荔波喀斯特（小七孔）",
    "1248-004": "荔波喀斯特（洞多）",
    "1248-005": "武隆喀斯特（箐口天坑）",
    "1248-006": "武隆喀斯特（天生三桥）",
    "1248-007": "武隆喀斯特（芙蓉洞）",
    "1248-008": "桂林喀斯特（葡萄峰林）",
    "1248-009": "桂林喀斯特（漓江峰丛）",
    "1248-010": "施秉喀斯特",
    "1248-011": "金佛山喀斯特",
    "1248-012": "环江喀斯特",
    # 1305 登封天地之中
    "1305-001": "太室阙与中岳庙",
    "1305-002": "少室阙",
    "1305-003": "启母阙",
    "1305-004": "嵩岳寺塔",
    "1305-005": "少林寺建筑群",
    "1305-006": "会善寺",
    "1305-007": "嵩阳书院",
    "1305-008": "周公测景台与观星台",
    # 1335 中国丹霞
    "1335-001": "赤水丹霞（西段）",
    "1335-002": "赤水丹霞（东段）",
    "1335-003": "泰宁丹霞（北段）",
    "1335-004": "泰宁丹霞（南段）",
    "1335-005": "崀山丹霞",
    "1335-006": "丹霞山",
    "1335-007": "龙虎山丹霞",
    "1335-008": "龟峰丹霞",
    "1335-009": "江郎山丹霞",
    # 1414 新疆天山
    "1414-001": "新疆天山·托木尔峰",
    "1414-002": "新疆天山·喀拉峻—库尔德宁",
    "1414-003": "新疆天山·巴音布鲁克",
    "1414-004": "新疆天山·博格达",
    # 1442 丝绸之路
    "1442-001": "汉长安城未央宫遗址",
    "1442-002": "唐长安城大明宫遗址",
    "1442-003": "大雁塔",
    "1442-004": "小雁塔",
    "1442-005": "兴教寺塔",
    "1442-006": "彬县大佛寺石窟",
    "1442-007": "张骞墓",
    "1442-008": "汉魏洛阳故城",
    "1442-009": "隋唐洛阳城定鼎门遗址",
    "1442-010": "汉函谷关遗址",
    "1442-017": "崤函古道石壕段遗址",
    "1442-018": "炳灵寺石窟",
    "1442-019": "麦积山石窟",
    "1442-020": "玉门关遗址",
    "1442-021": "悬泉置遗址",
    "1442-022": "锁阳城遗址",
    "1442-023": "高昌故城",
    "1442-024": "交河故城",
    "1442-025": "北庭故城遗址",
    "1442-026": "克孜尔尕哈烽燧",
    "1442-027": "克孜尔石窟",
    "1442-028": "苏巴什佛寺遗址",
    # 1443 中国大运河 (31处)
    "1443-001": "大运河·洛阳含嘉仓遗址",
    "1443-002": "大运河·洛阳回洛仓遗址",
    "1443-003": "大运河·通济渠郑州段",
    "1443-004": "大运河·商丘南关码头段",
    "1443-005": "大运河·商丘夏邑段",
    "1443-006": "大运河·淮北柳孜运河遗址",
    "1443-007": "大运河·通济渠泗县段",
    "1443-008": "大运河·卫河滑县浚县段",
    "1443-009": "大运河·浚县黎阳仓遗址",
    "1443-010": "大运河·淮安清口枢纽",
    "1443-011": "大运河·淮安总督漕运公署遗址",
    "1443-012": "大运河·淮扬运河扬州段",
    "1443-013": "大运河·江南运河常州城区段",
    "1443-014": "大运河·江南运河无锡城区段",
    "1443-015": "大运河·江南运河苏州段",
    "1443-016": "大运河·江南运河嘉兴—杭州段",
    "1443-017": "大运河·江南运河南浔段",
    "1443-018": "大运河·浙东运河萧山—绍兴段",
    "1443-019": "大运河·浙东运河上虞—余姚段",
    "1443-020": "大运河·浙东运河宁波段",
    "1443-021": "大运河·宁波三江口",
    "1443-022": "大运河·通惠河北京旧城段",
    "1443-023": "大运河·通惠河通州段",
    "1443-024": "大运河·天津三岔口段",
    "1443-025": "大运河·南运河沧州—德州段",
    "1443-026": "大运河·会通河临清段",
    "1443-027": "大运河·会通河阳谷段",
    "1443-028": "大运河·南旺分水枢纽",
    "1443-029": "大运河·会通河微山段",
    "1443-030": "大运河·中运河台儿庄段",
    "1443-031": "大运河·中运河宿迁段",
    # 1474 土司遗址
    "1474-001": "老司城遗址",
    "1474-002": "唐崖土司城址",
    "1474-003": "海龙屯遗址",
    # 1508 左江花山岩画
    "1508-001": "宁明花山岩画片区",
    "1508-002": "龙州岩画片区",
    "1508-003": "江州—扶绥岩画片区",
    # 1509 湖北神农架
    "1509-001": "神农架·神农顶片区",
    "1509-002": "神农架·老君山片区",
    # 1561 泉州
    "1561rev-001": "泉州古城（开元寺/府文庙/清净寺等）",
    "1561rev-002": "顺济桥遗址",
    "1561rev-003": "真武庙与江口码头",
    "1561rev-004": "石湖码头",
    "1561rev-005": "六胜塔",
    "1561rev-006": "万寿塔",
    "1561rev-007": "安平桥",
    "1561rev-008": "草庵摩尼光佛造像",
    "1561rev-009": "洛阳桥",
    "1561rev-010": "伊斯兰教圣墓",
    "1561rev-011": "老君岩造像",
    "1561rev-012": "九日山祈风石刻",
    "1561rev-013": "磁灶窑址",
    "1561rev-014": "德化窑址（尾林—内坂窑址）",
    "1561rev-015": "德化窑址（屈斗宫窑址）",
    "1561rev-016": "安溪青阳下草埔冶铁遗址",
    # 1592 良渚古城遗址
    "1592-001": "良渚·瑶山遗址区",
    "1592-002": "良渚·谷口高坝区",
    "1592-003": "良渚·平原低坝—山前长堤区",
    "1592-004": "良渚·城址区",
    # 1606 黄（渤）海候鸟栖息地
    "1606-001": "盐城候鸟栖息地（南段）",
    "1606-002": "盐城候鸟栖息地（北段）",
    "1606-003": "上海崇明东滩候鸟栖息地",
    "1606-004": "东营黄河口（故道）",
    "1606-005": "东营黄河口（北段）",
    "1606-006": "东营黄河口（南段）",
    "1606-007": "东营大汶流湿地",
    "1606-008": "沧州南大港湿地",
    "1606-009": "大连老铁山—九头山",
    "1606-010": "大连蛇岛",
    "1606-011": "丹东大洋河口",
    "1606-012": "丹东鸭绿江口（二道沟）",
    "1606-013": "大连广鹿岛矾坨子",
    "1606-014": "大连葛仙岛头坨子A",
    "1606-015": "大连葛仙岛头坨子B",
    "1606-016": "大连葛仙岛头坨子C",
    "1606-017": "大连大耗子岛",
    "1606-018": "大连巴梢岛南岩礁A",
    "1606-019": "大连巴梢岛南岩礁B",
    # 1765 景德镇手工瓷业遗存
    "1765-001": "景德镇御窑厂及老城制瓷区",
    "1765-002": "湖田古窑址",
    "1765-003": "高岭瓷土矿遗址",
    "1765-004": "长岭瓷石矿遗址",
    "1765-005": "焦潭窑柴产区",
}

# Preferred canonical primary ref for Chinese serial sites (so main lat/lng is canonical!)
CANONICAL_PRIMARY_REF = {
    "438": "438-001",   # 八达岭长城
    "439": "439-001",   # 北京故宫
    "1004": "1004-004", # 明十三陵
    "1442": "1442-001", # 汉长安城未央宫遗址
    "1443": "1443bis-022", # 大运河·通惠河北京旧城段
    "1561": "1561rev-001", # 泉州古城
    "1592": "1592-004", # 良渚城址区
}

# Multi-point coordinates for major cross-province / multi-city Guobao sites
GUOBAO_MULTIPOINTS = {
    "gb:5-0442-3-248": [  # 长城
        {"name": "八达岭长城", "lat": 40.3597, "lng": 116.0169},
        {"name": "慕田峪长城", "lat": 40.4314, "lng": 116.5644},
        {"name": "金山岭长城", "lat": 40.6761, "lng": 117.2442},
        {"name": "司马台长城", "lat": 40.6489, "lng": 117.2775},
        {"name": "山海关长城", "lat": 40.0094, "lng": 119.7544},
        {"name": "雁门关长城", "lat": 39.1939, "lng": 112.8703},
        {"name": "老牛湾长城", "lat": 39.5553, "lng": 111.4525},
        {"name": "镇北台长城", "lat": 38.3347, "lng": 109.7117},
        {"name": "嘉峪关长城", "lat": 39.8017, "lng": 98.2156},
    ],
    "gb:7-0516-1-516": [  # 茶马古道
        {"name": "茶马古道·雅安段", "lat": 29.9806, "lng": 103.0014},
        {"name": "茶马古道·康定泸定段", "lat": 29.9145, "lng": 102.2302},
        {"name": "茶马古道·普洱那柯里段", "lat": 22.9056, "lng": 101.0319},
        {"name": "茶马古道·大理沙溪段", "lat": 26.3164, "lng": 99.8492},
        {"name": "茶马古道·丽江束河段", "lat": 26.9219, "lng": 100.2058},
        {"name": "茶马古道·香格里拉段", "lat": 27.8267, "lng": 99.7064},
        {"name": "茶马古道·贵州安顺段", "lat": 26.2531, "lng": 105.9464},
    ],
    "gb:1-0011-5-011": [  # 中共一大会址
        {"name": "中共一大会址（上海）", "lat": 31.2220, "lng": 121.4707},
        {"name": "嘉兴南湖红船旧址", "lat": 30.7544, "lng": 120.7611},
    ],
    "gb:6-0923-5-050": [  # 中东铁路建筑群
        {"name": "中东铁路·横道河子机车库", "lat": 44.8166, "lng": 129.0617},
        {"name": "中东铁路·哈尔滨管理局旧址", "lat": 45.7647, "lng": 126.6336},
        {"name": "中东铁路·昂昂溪车站建筑群", "lat": 47.1567, "lng": 123.8069},
        {"name": "中东铁路·满洲里建筑群", "lat": 49.5978, "lng": 117.4561},
        {"name": "中东铁路·长春宽城子站", "lat": 43.9169, "lng": 125.3311},
        {"name": "中东铁路·旅顺火车站", "lat": 38.8075, "lng": 121.2511},
    ],
    "gb:3-0032-5-032": [  # 鄂豫皖革命根据地旧址
        {"name": "鄂豫皖苏区首府旧址（新县）", "lat": 31.6238, "lng": 114.8699},
        {"name": "鄂豫皖革命根据地旧址（金寨）", "lat": 31.6789, "lng": 115.8758},
        {"name": "黄麻起义和鄂豫皖苏区旧址（红安）", "lat": 31.2872, "lng": 114.6181},
    ],
    "gb:6-1048-5-175": [  # 红军四渡赤水战役旧址
        {"name": "四渡赤水·习水土城渡口", "lat": 28.2758, "lng": 105.9961},
        {"name": "四渡赤水·仁怀茅台渡口", "lat": 27.8558, "lng": 106.3742},
        {"name": "四渡赤水·古蔺太平渡口", "lat": 28.1836, "lng": 106.0342},
    ],
    "gb:4-0242-5-044": [  # 八路军一二九师司令部旧址
        {"name": "八路军一二九师司令部旧址（涉县）", "lat": 36.5869, "lng": 113.6291},
        {"name": "八路军总部旧址（左权）", "lat": 37.0819, "lng": 113.3772},
    ],
}


def norm_zh(s: str) -> str:
    return cc.convert(s or "").replace("臺", "台").strip()


def format_region_location(country_name: str, region_ids: list[str], region_meta: dict) -> str:
    if not region_ids:
        return country_name
    # Collect clean Chinese region labels (province + city/district for China; admin1 for overseas)
    cn_labels = []
    cn_provs = []
    foreign_labels = []
    for rid in region_ids:
        m = region_meta.get(rid)
        if not m:
            continue
        if rid.startswith("cn:"):
            pname = m.get("parentName") or ""
            cname = m.get("name") or ""
            short_p = pname.replace("省", "").replace("市", "").replace("回族自治区", "").replace("壮族自治区", "").replace("维吾尔自治区", "").replace("自治区", "").replace("特别行政区", "")
            if short_p and short_p not in cn_provs:
                cn_provs.append(short_p)
            full = f"{short_p}{cname}" if short_p and not cname.startswith(short_p) else cname
            if full and full not in cn_labels:
                cn_labels.append(full)
        else:
            aname = m.get("name") or ""
            if aname and aname not in foreign_labels:
                foreign_labels.append(aname)

    if cn_labels:
        if len(cn_labels) <= 3:
            loc = "、".join(cn_labels)
        elif len(cn_provs) <= 5:
            loc = f"{'、'.join(cn_provs)}等 {len(cn_labels)} 地"
        else:
            loc = f"{'、'.join(cn_provs[:5])}等 {len(cn_provs)} 省市（{len(cn_labels)} 地）"
        if foreign_labels:
            loc += f"及海外 {len(foreign_labels)} 地"
        return f"中国 · {loc}" if country_name == "中国" else f"{country_name} · {loc}"

    if foreign_labels:
        if len(foreign_labels) <= 3:
            return f"{country_name} · {'、'.join(foreign_labels)}"
        return f"{country_name} · {'、'.join(foreign_labels[:3])}等 {len(foreign_labels)} 地"

    return country_name


def collect_region_search_tokens(region_ids: list[str], region_meta: dict) -> list[str]:
    tokens = []
    seen = set()
    for rid in region_ids:
        m = region_meta.get(rid)
        if not m:
            continue
        for val in (m.get("parentName"), m.get("name")):
            if not val:
                continue
            if val not in seen:
                seen.add(val)
                tokens.append(val)
            short = val.replace("省", "").replace("市", "").replace("区", "").replace("县", "")
            if len(short) >= 2 and short not in seen:
                seen.add(short)
                tokens.append(short)
    return tokens


def main():
    print("1. Building Shapely spatial index for China districts/cities + World Admin-1...")
    lookup_region, region_meta = build_spatial_index()

    raw_unesco = json.load(open("/tmp/heritage_raw/unesco_official.json", "r", encoding="utf-8"))
    unesco_by_id = {str(r["id_no"]): r for r in raw_unesco}

    wd_whc = json.load(open("/tmp/heritage_geo/wikidata_whc.json", "r", encoding="utf-8"))
    wd_sub_by_ref = {}
    for r in wd_whc:
        wid = r["whcId"]["value"].strip()
        lbl = r.get("itemLabelZhCn", r.get("itemLabelZh", {})).get("value", "")
        if not lbl or not HAS_CJK.search(lbl):
            continue
        zh = norm_zh(lbl)
        wd_sub_by_ref[wid] = zh
        wd_sub_by_ref.setdefault(re.sub(r"(bis|ter|quater)", "", wid), zh)

    # ------------------------------------------------------------------
    # 2. Enrich public/data/world-heritage.json
    # ------------------------------------------------------------------
    wh = json.load(open("public/data/world-heritage.json", "r", encoding="utf-8"))
    wh_multipoint_count = 0
    wh_total_points = 0
    wh_loc_upgraded = 0
    grand_canal_pts = []

    for item in wh:
        wid = item["id"].replace("whc:", "")
        u = unesco_by_id.get(wid) or {}
        cl = u.get("components_list")
        if isinstance(cl, str):
            try:
                cl = json.loads(cl)
            except Exception:
                cl = []

        is_china = item.get("group1") == "中国" or "中国" in (item.get("group1") or "")
        pts = []
        if isinstance(cl, list) and len(cl) > 1:
            # Sort by ref cleanly (e.g. 439-001 before 439-002)
            def ref_sort_key(c):
                ref = str(c.get("ref") or "")
                m = re.search(r"[-_](\d+)", ref)
                return (int(m.group(1)) if m else 9999, ref)

            for c in sorted(cl, key=ref_sort_key):
                lat = c.get("latitude")
                lng = c.get("longitude")
                if lat is None or lng is None:
                    continue
                lat_f = round(float(lat), 5)
                lng_f = round(float(lng), 5)
                if not (-90 <= lat_f <= 90 and -180 <= lng_f <= 180):
                    continue
                ref = str(c.get("ref") or "").strip()
                norm_ref = re.sub(r"(bis|ter|quater|rev)", "", ref)
                zh_name = (
                    CHINA_COMP_ZH.get(ref)
                    or CHINA_COMP_ZH.get(norm_ref)
                    or wd_sub_by_ref.get(ref)
                    or wd_sub_by_ref.get(norm_ref)
                )
                raw_name = str(c.get("name") or "").strip()
                # Keep concise Chinese name when available; for China items never fall back to raw English
                if zh_name:
                    pt_name = zh_name
                elif is_china:
                    pt_name = item["name"]
                elif raw_name:
                    pt_name = raw_name[:42].strip()
                else:
                    pt_name = item["name"]
                pts.append({"name": pt_name, "lat": lat_f, "lng": lng_f, "_ref": ref})

        # Deduplicate points within ~20m inside the exact same item
        dedup_pts = []
        seen_coord = set()
        for p in pts:
            ck = (round(p["lat"] * 1000), round(p["lng"] * 1000))
            if ck in seen_coord:
                continue
            seen_coord.add(ck)
            dedup_pts.append(p)

        if len(dedup_pts) > 1:
            # Put canonical primary component first if configured (e.g. 北京故宫 before 沈阳故宫, 明十三陵 first)
            pref_ref = CANONICAL_PRIMARY_REF.get(wid)
            if pref_ref:
                dedup_pts.sort(key=lambda p: (0 if p.get("_ref") == pref_ref else 1))

            clean_pts = [{"name": p["name"], "lat": p["lat"], "lng": p["lng"]} for p in dedup_pts]
            item["points"] = clean_pts
            item["lat"] = clean_pts[0]["lat"]
            item["lng"] = clean_pts[0]["lng"]
            item["coordPrecision"] = "exact"
            wh_multipoint_count += 1
            wh_total_points += len(clean_pts)

            if wid == "1443":
                grand_canal_pts = clean_pts

            # Re-compute complete leaf regionIds from ALL component points
            rids = list(item.get("regionIds") or [])
            for p in clean_pts:
                rid = lookup_region(p["lat"], p["lng"], prefer_china=is_china)
                if rid and rid not in rids:
                    rids.append(rid)
            # Filter out coarse country/province codes when leaf codes exist
            leaf_rids = [r for r in rids if not (r.startswith("world:") or (r.startswith("cn:") and r.endswith("0000")))]
            if leaf_rids:
                item["regionIds"] = leaf_rids
            elif rids:
                item["regionIds"] = rids
        else:
            item.pop("points", None)
            # Ensure single-point sites also have leaf regionIds
            if isinstance(item.get("lat"), (int, float)) and isinstance(item.get("lng"), (int, float)):
                rids = list(item.get("regionIds") or [])
                if not rids or any(r.startswith("world:") or (r.startswith("cn:") and r.endswith("0000")) for r in rids):
                    rid = lookup_region(item["lat"], item["lng"], prefer_china=is_china)
                    if rid and rid not in rids:
                        rids.append(rid)
                        leaf_rids = [r for r in rids if not (r.startswith("world:") or (r.startswith("cn:") and r.endswith("0000")))]
                        if leaf_rids:
                            item["regionIds"] = leaf_rids

        # Upgrade bare country `location` -> specific province/city names!
        rids = item.get("regionIds") or []
        country_lbl = item.get("group1") or item.get("location") or ""
        new_loc = format_region_location(country_lbl, rids, region_meta)
        if new_loc != item.get("location"):
            item["location"] = new_loc
            wh_loc_upgraded += 1

        # Guarantee ALL province/city/district names are present in searchText (never truncated out!)
        reg_tokens = collect_region_search_tokens(rids, region_meta)
        if reg_tokens:
            prev_st = item.get("searchText") or ""
            reg_str = " ".join(reg_tokens)
            # Avoid repeating if already present
            missing_toks = [t for t in reg_tokens if t not in prev_st and t not in (item.get("location") or "")]
            if missing_toks:
                item["searchText"] = f"{prev_st} | {' '.join(missing_toks)}".strip(" |")

    with open("public/data/world-heritage.json", "w", encoding="utf-8") as fp:
        json.dump(wh, fp, ensure_ascii=False, separators=(",", ":"))
    print(f"2. World Heritage enriched: {wh_multipoint_count} serial sites with {wh_total_points} total points, {wh_loc_upgraded} locations upgraded!")

    # ------------------------------------------------------------------
    # 3. Enrich public/data/guobao.json
    # ------------------------------------------------------------------
    gb = json.load(open("public/data/guobao.json", "r", encoding="utf-8"))
    gb_prov_fixed = 0
    gb_multi_added = 0

    # Reuse UNESCO's 31 Grand Canal exact points for gb:6-0810-3-513 (京杭大运河)
    if grand_canal_pts:
        GUOBAO_MULTIPOINTS["gb:6-0810-3-513"] = grand_canal_pts

    for item in gb:
        iid = item["id"]
        # A. Multi-point cross-province Guobao sites
        if iid in GUOBAO_MULTIPOINTS:
            pts = GUOBAO_MULTIPOINTS[iid]
            item["points"] = pts
            item["lat"] = pts[0]["lat"]
            item["lng"] = pts[0]["lng"]
            item["coordPrecision"] = "exact"
            rids = [r for r in (item.get("regionIds") or []) if not (r.startswith("cn:") and r.endswith("0000"))]
            for p in pts:
                rid = lookup_region(p["lat"], p["lng"], prefer_china=True)
                if rid and rid not in rids:
                    rids.append(rid)
            if rids:
                item["regionIds"] = rids
            reg_tokens = collect_region_search_tokens(rids, region_meta)
            prev_st = item.get("searchText") or ""
            missing_toks = [t for t in reg_tokens if t not in prev_st]
            if missing_toks:
                item["searchText"] = f"{prev_st} {' '.join(missing_toks)}".strip()
            gb_multi_added += 1
            continue

        # B. Fix all 54 province-only Guobao items that have exact coordinates
        rids = item.get("regionIds") or []
        has_prov_only = bool(rids) and all(r.startswith("cn:") and r.endswith("0000") for r in rids)
        has_mixed_prov = any(r.startswith("cn:") and r.endswith("0000") for r in rids)
        if (has_prov_only or has_mixed_prov) and isinstance(item.get("lat"), (int, float)) and isinstance(item.get("lng"), (int, float)):
            rid = lookup_region(item["lat"], item["lng"], prefer_china=True)
            if rid and not rid.endswith("0000"):
                new_rids = [r for r in rids if not (r.startswith("cn:") and r.endswith("0000"))]
                if rid not in new_rids:
                    new_rids.insert(0, rid)
                item["regionIds"] = new_rids
                m = region_meta.get(rid)
                if m and has_prov_only:
                    pname = m.get("parentName") or item.get("group1") or ""
                    cname = m.get("name") or ""
                    # Update bare "北京市" / "上海市" / "天津市" location -> "北京市 · 东城区"
                    loc = item.get("location") or ""
                    if loc in ("北京市", "上海市", "天津市", "重庆市") or " · " not in loc:
                        item["location"] = f"{pname} · {cname}"
                    elif cname not in loc:
                        item["location"] = f"{loc}（{cname}）"
                    gb_prov_fixed += 1

    with open("public/data/guobao.json", "w", encoding="utf-8") as fp:
        json.dump(gb, fp, ensure_ascii=False, separators=(",", ":"))
    print(f"3. Guobao enriched: {gb_multi_added} multi-point cross-province sites, {gb_prov_fixed} province-only items upgraded to exact district/city!")

    # Spot-check 故宫, 明清皇家陵寝, 长城, 中国大运河, 国保故宫
    print("\n--- SPOT CHECK ---")
    for wid in ("whc:439", "whc:1004", "whc:438", "whc:1443"):
        it = next(x for x in wh if x["id"] == wid)
        print(f"  {it['id']} {it['name']}: loc={it['location']} | rids={it['regionIds'][:6]}({len(it['regionIds'])}) | pts={len(it.get('points',[]))} first={it.get('points',[{}])[0]}")
    for gid in ("gb:1-0100-3-053", "gb:1-0030-5-030", "gb:2-0040-3-025", "gb:1-0084-3-037", "gb:5-0442-3-248", "gb:6-0810-3-513", "gb:7-0516-1-516"):
        it = next(x for x in gb if x["id"] == gid)
        print(f"  {it['id']} {it['name']}: loc={it['location']} | rids={it['regionIds'][:6]}({len(it['regionIds'])}) | pts={len(it.get('points',[]))}")


if __name__ == "__main__":
    main()
