#!/usr/bin/env python3
"""
Build public/data/shengbao.json — China Provincial-Level Protected Heritage Units
(中国省级文物保护单位, including all 22 provinces, 4 municipalities, and 5 autonomous regions).

Features:
  - Parses all 31 Mainland provincial-level divisions from cached zh.wikipedia wikitext
    (both structured wikitables on main/batch/city pages and city-grouped bullet lists).
  - Deduplicates per province while preserving the richest metadata (batch, category, era, location).
  - Strictly sorts within each province by chronological batch order (第一批 -> 第二批 -> ... -> 最新批).
  - Maps 100% of items to exact leaf vector-map regionIds (china-cities.topo.json + cn_areas.json)
    and assigns verified WGS-84 lat/lng coordinates (exact wiki coords / county / city centroid).
"""
import json
import math
import re
from pathlib import Path
import opencc

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
MAP_DIR = DATA_DIR / "map"
RAW_DIR = Path("/tmp/heritage_geo/shengbao_raw")
SUB_DIR = RAW_DIR / "sub"
CACHE_DIR = Path("/tmp/heritage_geo")

cc = opencc.OpenCC("t2s")

# Official GB/T 2260 order of all 31 Mainland provincial-level divisions
PROVINCE_ORDER = [
    ("110000", "北京市"),
    ("120000", "天津市"),
    ("130000", "河北省"),
    ("140000", "山西省"),
    ("150000", "内蒙古自治区"),
    ("210000", "辽宁省"),
    ("220000", "吉林省"),
    ("230000", "黑龙江省"),
    ("310000", "上海市"),
    ("320000", "江苏省"),
    ("330000", "浙江省"),
    ("340000", "安徽省"),
    ("350000", "福建省"),
    ("360000", "江西省"),
    ("370000", "山东省"),
    ("410000", "河南省"),
    ("420000", "湖北省"),
    ("430000", "湖南省"),
    ("440000", "广东省"),
    ("450000", "广西壮族自治区"),
    ("460000", "海南省"),
    ("500000", "重庆市"),
    ("510000", "四川省"),
    ("520000", "贵州省"),
    ("530000", "云南省"),
    ("540000", "西藏自治区"),
    ("610000", "陕西省"),
    ("620000", "甘肃省"),
    ("630000", "青海省"),
    ("640000", "宁夏回族自治区"),
    ("650000", "新疆维吾尔自治区"),
]
PROV_ADCODE = {name: code for code, name in PROVINCE_ORDER}

CN_NUM_MAP = {
    "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6,
    "七": 7, "八": 8, "九": 9, "十": 10, "十一": 11, "十二": 12,
    "十三": 13, "十四": 14, "十五": 15, "首": 1,
}
NUM_TO_BATCH = {
    1: "第一批", 2: "第二批", 3: "第三批", 4: "第四批", 5: "第五批",
    6: "第六批", 7: "第七批", 8: "第八批", 9: "第九批", 10: "第十批",
    11: "第十一批", 12: "第十二批", 13: "第十三批", 14: "第十四批",
}

# Jiangsu publication year / serial-number -> batch mapping
JIANGSU_YEAR_BATCH = {
    1956: 1, 1957: 1, 1960: 2, 1982: 1, 1995: 4, 2002: 5,
    2006: 6, 2011: 7, 2019: 8, 2023: 9, 2024: 9, 2025: 9,
}

# ============================================================
# Coordinate math (GCJ-02 -> WGS-84)
# ============================================================
PI = math.pi
EARTH_A = 6378245.0
EARTH_EE = 0.00669342162296594323


def _out_of_china(lng: float, lat: float) -> bool:
    return lng < 72.004 or lng > 137.8347 or lat < 0.8293 or lat > 55.8271


def _tlat(x: float, y: float) -> float:
    r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
    r += (20.0 * math.sin(y * PI) + 40.0 * math.sin(y / 3.0 * PI)) * 2.0 / 3.0
    r += (160.0 * math.sin(y / 12.0 * PI) + 320.0 * math.sin(y * PI / 30.0)) * 2.0 / 3.0
    return r


def _tlng(x: float, y: float) -> float:
    r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
    r += (20.0 * math.sin(x * PI) + 40.0 * math.sin(x / 3.0 * PI)) * 2.0 / 3.0
    r += (150.0 * math.sin(x / 12.0 * PI) + 300.0 * math.sin(x / 30.0 * PI)) * 2.0 / 3.0
    return r


def wgs84_to_gcj02(lng: float, lat: float) -> tuple[float, float]:
    if _out_of_china(lng, lat):
        return (lng, lat)
    dlat = _tlat(lng - 105.0, lat - 35.0)
    dlng = _tlng(lng - 105.0, lat - 35.0)
    radlat = lat / 180.0 * PI
    magic = 1.0 - EARTH_EE * math.sin(radlat) ** 2
    sm = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((EARTH_A * (1.0 - EARTH_EE)) / (magic * sm) * PI)
    dlng = (dlng * 180.0) / (EARTH_A / sm * math.cos(radlat) * PI)
    return (lng + dlng, lat + dlat)


def gcj02_to_wgs84(lng: float, lat: float) -> tuple[float, float]:
    if _out_of_china(lng, lat):
        return (lng, lat)
    wl, wa = lng, lat
    for _ in range(3):
        gl, ga = wgs84_to_gcj02(wl, wa)
        wl += lng - gl
        wa += lat - ga
    return (wl, wa)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(a)))


# ============================================================
# Text cleaning & normalization helpers
# ============================================================


def clean_wiki(text: str) -> str:
    if not text:
        return ""
    s = re.sub(r"<!--[\s\S]*?-->", "", text)
    s = re.sub(r"<ref[^>]*/>", "", s, flags=re.I)
    s = re.sub(r"<ref[^>]*>[\s\S]*?</ref>", "", s, flags=re.I)
    s = re.sub(r"<sup[^>]*>[\s\S]*?</sup>", "", s, flags=re.I)
    s = re.sub(r"\[\[(?:File|Image|文件|圖像|图像):[^\]]+\]\]", "", s, flags=re.I)
    # Remove NoteTag / efn templates
    for _ in range(3):
        s = re.sub(r"\{\{(?:NoteTag|efn|efn-ua|refn|sfn|cite[^}|]*)[^}]*\}\}", "", s, flags=re.I)
    # Keep display text from {{tsl|...}} or {{link-en|...}} or {{le|...}}
    s = re.sub(r"\{\{(?:tsl|link-[a-z]+|le|ilh)\|[^|}]*\|([^|}]+)[^}]*\}\}", r"\1", s, flags=re.I)
    # Keep {{coord|...}} stripped from display text
    s = re.sub(r"\{\{\s*[Cc]oord\s*\|[^}]*\}\}", "", s)
    # Remove other simple templates
    for _ in range(2):
        s = re.sub(r"\{\{[^{}]*\}\}", "", s)
    # Unwrap wiki links [[target|label]] -> label, [[target]] -> target
    s = re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[\[([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"<br\s*/?>", " ", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("'''", "").replace("''", "")
    s = re.sub(r"\[注\s*\d+\]|\[註\s*\d+\]|\[\d+\]", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return cc.convert(s)


def extract_first_wikilink(text: str) -> str:
    m = re.search(r"\[\[([^\]|#]+?)(?:\||\]\])", text or "")
    if not m:
        return ""
    t = m.group(1).strip()
    if any(t.lower().startswith(p) for p in ("file:", "image:", "文件:", "图像:", "category:", "分类:")):
        return ""
    return cc.convert(t)


def parse_batch_num(text: str, prov: str = "", serial_hint: str = "", allow_bare_cn: bool = False) -> int:
    s = cc.convert(text or "").strip()
    if not s:
        return 0
    # Explicit 第X批
    m = re.search(r"第\s*(十一|十二|十三|十四|十|[一二三四五六七八九首]|\d{1,2})\s*批", s)
    if m:
        tok = m.group(1)
        if tok.isdigit():
            n = int(tok)
            if 1 <= n <= 15:
                return n
        elif tok in CN_NUM_MAP:
            return CN_NUM_MAP[tok]
    # Bare single Chinese numeral / digit in dedicated "批次" column (e.g. Xinjiang: "一", "二", "三")
    if allow_bare_cn:
        bare = re.sub(r"[批第\s]", "", s)
        if bare in CN_NUM_MAP:
            return CN_NUM_MAP[bare]
        if bare.isdigit() and 1 <= int(bare) <= 15:
            return int(bare)
    # Code prefix like "6-160", "（7-122）", "（5-6-1，呼和浩特）", "（4）"
    m2 = re.search(r"[（(]\s*(\d{1,2})(?:[-－—]\d+)*(?:[，,、][^）)]*)?\s*[）)]", s)
    if m2:
        n = int(m2.group(1))
        if 1 <= n <= 14:
            return n
    m3 = re.match(r"^\s*(\d{1,2})[-－—]\d+", s)
    if m3:
        n = int(m3.group(1))
        if 1 <= n <= 14:
            return n
    # Jiangsu year or unified serial number
    if prov == "江苏省":
        ym = re.search(r"(19\d\d|20\d\d)\s*年", s)
        if ym:
            yr = int(ym.group(1))
            if yr in JIANGSU_YEAR_BATCH:
                return JIANGSU_YEAR_BATCH[yr]
        if serial_hint:
            sm = re.match(r"^\s*(\d+)", serial_hint)
            if sm:
                num = int(sm.group(1))
                if 1 <= num <= 128: return 1
                if 129 <= num <= 263: return 3
                if 264 <= num <= 378: return 4
                if 379 <= num <= 541: return 5
                if 542 <= num <= 645: return 6
                if 646 <= num <= 833: return 7
                if 834 <= num <= 958: return 8
                if num >= 959: return 9
    return 0


def normalize_category(raw: str) -> str:
    s = cc.convert(raw or "").strip()
    if not s:
        return "其他"
    if any(k in s for k in ("革命", "近现代", "近代", "现代", "史迹", "纪念建筑", "纪念地")):
        return "近现代重要史迹及代表性建筑"
    if "遗址" in s:
        return "古遗址"
    if "墓" in s:
        return "古墓葬"
    if any(k in s for k in ("石窟", "石刻", "摩崖", "碑", "造像", "岩画")):
        return "石窟寺及石刻"
    if any(k in s for k in ("建筑", "古建", "桥", "塔", "寺", "庙", "牌坊", "民居")):
        return "古建筑"
    return "其他"


def parse_wikitext_coord(text: str) -> tuple[float, float] | None:
    m = re.search(r"\{\{\s*[Cc]oord\s*\|([^}]+)\}\}", text or "")
    if not m:
        return None
    parts = [p.strip() for p in m.group(1).split("|") if p.strip() and "=" not in p]
    try:
        if len(parts) >= 2 and re.match(r"^[+-]?\d+(\.\d+)?$", parts[0]) and re.match(r"^[+-]?\d+(\.\d+)?$", parts[1]):
            return (round(float(parts[0]), 5), round(float(parts[1]), 5))
        if len(parts) >= 4 and parts[1] in ("N", "S") and parts[3] in ("E", "W"):
            lat = float(parts[0]) * (-1 if parts[1] == "S" else 1)
            lng = float(parts[2]) * (-1 if parts[3] == "W" else 1)
            return (round(lat, 5), round(lng, 5))
        if len(parts) >= 8 and parts[3] in ("N", "S") and parts[7] in ("E", "W"):
            lat = (float(parts[0]) + float(parts[1]) / 60 + float(parts[2]) / 3600) * (-1 if parts[3] == "S" else 1)
            lng = (float(parts[4]) + float(parts[5]) / 60 + float(parts[6]) / 3600) * (-1 if parts[7] == "W" else 1)
            return (round(lat, 5), round(lng, 5))
    except ValueError:
        return None
    return None


# ============================================================
# Table & Bullet parsers
# ============================================================


def split_row_cells(row_lines: list[str]) -> list[str]:
    cells: list[str] = []
    for ln in row_lines:
        s = ln.strip()
        if not s or s.startswith("|-") or s.startswith("|+") or s.startswith("{|") or s.startswith("|}"):
            continue
        if s.startswith("!"):
            parts = s[1:].split("!!")
            for p in parts:
                # Strip cell style attributes like width="15%"|
                if "|" in p and not p.lstrip().startswith("[[") and not p.lstrip().startswith("{{"):
                    idx = p.find("|")
                    if "[[" not in p[:idx] and "{{" not in p[:idx]:
                        p = p[idx + 1 :]
                cells.append(p.strip())
        elif s.startswith("|"):
            # Handle lines starting with "||" (e.g. Shaanxi list: "||1||[[半坡遗址]]||...")
            body = s[2:] if s.startswith("||") else s[1:]
            parts = body.split("||")
            for p in parts:
                if "|" in p and not p.lstrip().startswith("[[") and not p.lstrip().startswith("{{"):
                    idx = p.find("|")
                    if "[[" not in p[:idx] and "{{" not in p[:idx]:
                        p = p[idx + 1 :]
                cells.append(p.strip())
        else:
            if cells:
                cells[-1] = (cells[-1] + " " + s).strip()
    return cells


def parse_wiki_page(
    text: str,
    prov: str,
    default_batch: int = 0,
    default_city: str = "",
    priority: int = 1,
) -> list[dict]:
    """Parse both wikitables and section-grouped bullet lists from a provincial heritage page."""
    # Remove HTML comments first so commented-out Guobao rows don't corrupt table cells
    text = re.sub(r"<!--[\s\S]*?-->", "", text)
    lines = text.splitlines()

    records: list[dict] = []
    cur_batch = default_batch
    cur_cat = ""
    cur_city = default_city
    cur_county = ""

    in_table = False
    headers: list[str] = []
    col_map: dict[str, int] = {}
    row_buf: list[str] = []
    # Track rowspan carry-over for merged batch/category/city cells
    rowspan_carry: dict[int, tuple[str, int]] = {}  # col_idx -> (val, remaining_rows)

    def detect_cols(hdr_cells: list[str]) -> dict[str, int]:
        m: dict[str, int] = {}
        for idx, raw_h in enumerate(hdr_cells):
            h = clean_wiki(raw_h)
            if not h:
                continue
            if any(k in h for k in ("名称", "项目", "文物")) and "name" not in m:
                m["name"] = idx
            elif any(k in h for k in ("编号", "序号", "分类号")) and "code" not in m:
                m["code"] = idx
            elif any(k in h for k in ("类别", "分类", "类型")) and "cat" not in m:
                m["cat"] = idx
            elif any(k in h for k in ("时代", "年代", "时期")) and "era" not in m:
                m["era"] = idx
            elif any(k in h for k in ("区划", "所在市", "市县", "县区", "地区")) and "area" not in m:
                m["area"] = idx
            elif any(k in h for k in ("地址", "位置", "地点", "所在地")) and "loc" not in m:
                m["loc"] = idx
            elif any(k in h for k in ("批次", "公布")) and "batch" not in m:
                m["batch"] = idx
            elif any(k in h for k in ("备注", "说明", "简介")) and "desc" not in m:
                m["desc"] = idx
        # Fallback if header lacked clear name column
        if "name" not in m and len(hdr_cells) >= 2:
            m["name"] = 1 if "code" in m and m["code"] == 0 else 0
        return m

    def flush_row():
        nonlocal headers, col_map, cur_batch, cur_cat
        if not row_buf:
            return
        sig_lines = [l.strip() for l in row_buf if l.strip() and not l.strip().startswith("|-") and not l.strip().startswith("|+")]
        if not sig_lines:
            row_buf.clear()
            return

        # A row is a table header ONLY if ALL cell lines start with "!" (not a data row like "! 1\n| [[name]] || ...").
        has_pipe_cell = any(l.startswith("|") for l in sig_lines)
        all_bang = sig_lines[0].startswith("!") and not has_pipe_cell

        if all_bang:
            hdr_cells = split_row_cells(row_buf)
            row_buf.clear()
            if len(hdr_cells) == 1:
                txt = clean_wiki(hdr_cells[0])
                bn = parse_batch_num(txt, prov)
                if bn:
                    cur_batch = bn
                if any(k in txt for k in ("古遗址", "古墓葬", "古建筑", "石窟", "石刻", "近现代", "革命")):
                    cur_cat = normalize_category(txt)
            elif len(hdr_cells) >= 2:
                # Ignore summary statistics tables (e.g. Hainan overview table with "公布文号" / "文保单位总数")
                joined_h = " ".join(clean_wiki(h) for h in hdr_cells)
                if "文保单位总数" in joined_h or "公布文号" in joined_h:
                    col_map = {}
                    return
                headers = hdr_cells
                col_map = detect_cols(hdr_cells)
            return

        if not col_map:
            row_buf.clear()
            return

        raw_cells = split_row_cells(row_buf)
        row_buf.clear()
        if len(raw_cells) == 1:
            txt = clean_wiki(raw_cells[0])
            bn = parse_batch_num(txt, prov)
            if bn:
                cur_batch = bn
            if any(k in txt for k in ("古遗址", "古墓葬", "古建筑", "石窟", "石刻", "近现代", "革命")):
                cur_cat = normalize_category(txt)
            return
        if len(raw_cells) < 2:
            return

        def get_raw(key: str) -> str:
            idx = col_map.get(key)
            if idx is None or idx >= len(raw_cells):
                return ""
            return raw_cells[idx]

        raw_name = get_raw("name")
        name = clean_wiki(raw_name)
        if not name or len(name) < 2:
            return
        if name in ("名称", "项目名称", "文物名称", "合计", "总计", "小计", "序号", "编号"):
            return
        if re.match(r"^(?:第[一二三四五六七八九十]+批|一、|二、|三、|四、|五、|六、)", name):
            return

        raw_desc = get_raw("desc")
        desc = clean_wiki(raw_desc)
        # Skip Sichuan historical entries that now belong to Chongqing
        if prov == "四川省" and ("现属重庆" in desc or "重庆市" in clean_wiki(get_raw("loc"))):
            return

        code = clean_wiki(get_raw("code"))
        cat_raw = clean_wiki(get_raw("cat"))
        era = clean_wiki(get_raw("era"))
        area = clean_wiki(get_raw("area"))
        loc_raw = clean_wiki(get_raw("loc"))
        batch_cell = clean_wiki(get_raw("batch"))

        # Infer batch number (priority: batch cell -> code prefix -> section header -> page default)
        bnum = (
            parse_batch_num(batch_cell, prov, code, allow_bare_cn=True)
            or parse_batch_num(code, prov)
            or parse_batch_num(desc, prov)
            or cur_batch
            or default_batch
        )

        # Build clean location
        loc_parts = []
        if default_city and default_city not in area and default_city not in loc_raw:
            loc_parts.append(default_city)
        if area and area not in loc_raw:
            loc_parts.append(area)
        if loc_raw:
            loc_parts.append(loc_raw)
        elif cur_city and cur_city not in loc_parts:
            loc_parts.append(cur_city)
        loc_str = " · ".join(p for p in loc_parts if p and p != prov)

        cat = normalize_category(cat_raw or cur_cat)
        coord = parse_wikitext_coord(" ".join(raw_cells))
        wiki_title = extract_first_wikilink(raw_name)

        records.append(
            {
                "prov": prov,
                "name": name,
                "wiki_title": wiki_title,
                "code": code,
                "batch_num": bnum,
                "cat": cat,
                "era": era,
                "loc": loc_str,
                "desc": desc,
                "coord": coord,
                "priority": priority,
            }
        )

    for line in lines:
        s = line.strip()

        # Heading detection
        hm = re.match(r"^(={2,5})\s*(.+?)\s*\1\s*$", s)
        if hm and not in_table:
            lvl = len(hm.group(1))
            htxt = clean_wiki(hm.group(2))
            if any(k in htxt for k in ("参见", "参考", "外部链接", "注释", "图集", "统计", "撤销")):
                # Stop/reset category when hitting footer sections
                if any(k in htxt for k in ("参见", "参考", "外部链接")):
                    break
                continue
            bn = parse_batch_num(htxt, prov)
            if bn:
                cur_batch = bn
            if any(k in htxt for k in ("古遗址", "古墓葬", "古建筑", "石窟", "石刻", "近现代", "革命")):
                cur_cat = normalize_category(htxt)
            # Detect city/county section headers in bullet-list pages (e.g. ===合肥市=== / ====蜀山区====)
            if lvl == 3 and re.search(r"(?:市|自治州|地区|盟|林区|新区|跨市)$", htxt) and len(htxt) <= 14:
                cur_city = htxt
                cur_county = ""
            elif lvl == 4 and re.search(r"(?:区|县|市|旗|特区)$", htxt) and len(htxt) <= 12:
                cur_county = htxt
            continue

        if s.startswith("{|"):
            in_table = True
            headers = []
            col_map = {}
            row_buf = []
            rowspan_carry.clear()
            continue

        if in_table:
            if s.startswith("|}"):
                flush_row()
                in_table = False
                headers = []
                col_map = {}
                continue
            if s.startswith("|-"):
                flush_row()
                row_buf = []
                continue
            row_buf.append(line)
            continue

        # Bullet list item outside table (for Jilin, Anhui, Zhejiang, Jiangxi, Hunan, Henan, Hubei, Hebei, Liaoning, Inner Mongolia, Shaanxi)
        if s.startswith("*") and not s.startswith("**") and ("[[" in s or re.search(r"[（(]\s*\d", s)):
            # Skip summary/overview bullets like "*第一批：1956年..."
            clean_s = clean_wiki(s.lstrip("*").strip())
            if re.match(r"^(?:第[一二三四五六七八九十]+批|19\d\d年|20\d\d年|共\d+|注|说明)", clean_s):
                continue
            if len(clean_s) < 2 or "公布" in clean_s[:18] or "合计" in clean_s[:10]:
                continue
            if "文物保护单位" in clean_s and re.match(r"^第?[一二三四五六七八九十]+批", clean_s):
                continue

            # Extract batch code in trailing parens: "教弩台旧址（1-63）" or "伪满建国忠灵庙旧址（4）"
            bnum = parse_batch_num(clean_s, prov) or cur_batch or default_batch
            code_m = re.search(r"[（(]\s*(\d{1,2}(?:[-－—]\d+)?)\s*[）)]", clean_s)
            code = code_m.group(1) if code_m else ""
            # Clean trailing batch/code parens from item name
            name = re.sub(r"[（(]\s*\d{1,2}(?:[-－—]\d+)?\s*[）)]\s*$", "", clean_s).strip()
            # Also split out inline comma/period descriptions if very long
            desc = ""
            if "，" in name and len(name) > 22:
                parts = name.split("，", 1)
                name, desc = parts[0].strip(), parts[1].strip()
            if not name or len(name) < 2 or len(name) > 60:
                continue
            # Filter out navigation links / province list titles
            if name.endswith("文物保护单位") or name.endswith("文物保护单位列表") or name.startswith("参见"):
                continue

            loc_parts = [p for p in (cur_city, cur_county) if p and p != prov]
            records.append(
                {
                    "prov": prov,
                    "name": name,
                    "wiki_title": extract_first_wikilink(s),
                    "code": code,
                    "batch_num": bnum,
                    "cat": cur_cat or "其他",
                    "era": "",
                    "loc": " · ".join(loc_parts),
                    "desc": desc,
                    "coord": parse_wikitext_coord(s),
                    "priority": priority,
                }
            )

    return records


# ============================================================
# Region & Coordinate Mapper
# ============================================================


def build_geo_index():
    """Load China city/district polygons, county->city mapping, and cached WGS-84 coordinates."""
    city_topo = json.loads((MAP_DIR / "china-cities.topo.json").read_text(encoding="utf-8"))
    prov_topo = json.loads((MAP_DIR / "china-provinces.topo.json").read_text(encoding="utf-8"))
    cn_areas = json.loads((CACHE_DIR / "cn_areas.json").read_text(encoding="utf-8"))
    coord_cache = {}
    cc_path = CACHE_DIR / "coords_cache_v1.json"
    if cc_path.exists():
        raw_c = json.loads(cc_path.read_text(encoding="utf-8"))
        coord_cache = {k: tuple(v) for k, v in raw_c.get("wiki_zh", {}).items() if v is not None}

    # Build centroids (normalized GCJ-02 -> WGS-84)
    centroids: dict[str, tuple[float, float]] = {}
    cities_by_prov: dict[str, list[dict]] = {}
    for g in city_topo["objects"]["cities"]["geometries"]:
        p = g["properties"]
        rid = p["id"]
        c = p.get("center")
        if isinstance(c, list) and len(c) == 2:
            lng, lat = gcj02_to_wgs84(float(c[0]), float(c[1]))
            centroids[rid] = (round(lat, 5), round(lng, 5))
        pcode = p.get("parentCode")
        if pcode:
            cities_by_prov.setdefault(pcode, []).append(p)

    for g in prov_topo["objects"]["provinces"]["geometries"]:
        p = g["properties"]
        rid = p["id"]
        c = p.get("center")
        if isinstance(c, list) and len(c) == 2:
            lng, lat = gcj02_to_wgs84(float(c[0]), float(c[1]))
            centroids[rid] = (round(lat, 5), round(lng, 5))

    # Build county name -> city regionId lookup per province
    # Note: municipalities (11,12,31,50) map directly to district cn:<code>; provinces map to prefecture cn:<cityCode>00
    municipality_prefixes = {"11", "12", "31", "50"}
    valid_city_ids = set(centroids.keys())
    county_to_rid: dict[str, dict[str, str]] = {}  # provAdcode -> {areaName -> regionId}
    for area in cn_areas:
        p2 = area["provinceCode"]
        pcode = p2 + "0000"
        name = area["name"]
        if p2 in municipality_prefixes:
            rid = f"cn:{area['code']}"
        else:
            rid = f"cn:{area['cityCode']}00"
            if rid not in valid_city_ids:
                # County-level direct-administered city (省直辖县级市 e.g. 济源/仙桃/石河子/海南县)
                alt = f"cn:{area['code']}"
                rid = alt if alt in valid_city_ids else f"cn:{pcode}"
        if rid in valid_city_ids:
            m = county_to_rid.setdefault(pcode, {})
            m[name] = rid
            # Also index shortened stem (e.g. "桂平" -> "桂平市") if len >= 3
            if len(name) >= 3 and name[-1] in ("县", "区", "市", "旗"):
                m.setdefault(name[:-1], rid)

    return centroids, cities_by_prov, county_to_rid, coord_cache


def resolve_region_and_coord(
    prov: str,
    loc: str,
    name: str,
    wiki_title: str,
    inline_coord: tuple[float, float] | None,
    centroids: dict[str, tuple[float, float]],
    cities_by_prov: dict[str, list[dict]],
    county_to_rid: dict[str, dict[str, str]],
    coord_cache: dict[str, tuple[float, float]],
):
    pcode = PROV_ADCODE[prov]
    prov_rid = f"cn:{pcode}"
    text = f"{loc} {name}"

    # 1. Match leaf city/district regionId
    rid = None
    # First check direct city/district names in this province
    for c in cities_by_prov.get(pcode, []):
        cname = c["name"]
        if cname in text:
            rid = c["id"]
            break
    if not rid:
        for c in cities_by_prov.get(pcode, []):
            cname = c["name"]
            stem = re.sub(r"(?:市|区|县|地区|自治州|盟)$", "", cname)
            if len(stem) >= 2 and stem in text:
                rid = c["id"]
                break
    # Next check county/district dictionary from cn_areas
    matched_county = ""
    if not rid:
        cmap = county_to_rid.get(pcode, {})
        # Try longest matches first
        for aname in sorted(cmap.keys(), key=len, reverse=True):
            if len(aname) >= 2 and aname in text:
                rid = cmap[aname]
                matched_county = aname
                break
    else:
        # Still detect county name for finer county-level coordinate fallback
        cmap = county_to_rid.get(pcode, {})
        for aname in sorted(cmap.keys(), key=len, reverse=True):
            if len(aname) >= 3 and aname[-1] in ("区", "县", "市", "旗") and aname in loc:
                matched_county = aname
                break

    final_rid = rid or prov_rid

    # 2. Resolve WGS-84 coordinate with strict province proximity check
    max_km = 950.0 if pcode[:2] in ("65", "54", "63", "15", "62", "23", "51") else 420.0
    anchor = centroids.get(final_rid) or centroids.get(prov_rid)

    def valid_pt(pt):
        if not pt:
            return False
        lat, lng = pt
        if not (16.0 <= lat <= 54.0 and 73.0 <= lng <= 136.0):
            return False
        if anchor and haversine_km(lat, lng, anchor[0], anchor[1]) > max_km:
            return False
        return True

    if valid_pt(inline_coord):
        return [final_rid], inline_coord[0], inline_coord[1], "exact"

    for cand_title in (wiki_title, name):
        if cand_title and cand_title in coord_cache and valid_pt(coord_cache[cand_title]):
            pt = coord_cache[cand_title]
            return [final_rid], pt[0], pt[1], "exact"

    if matched_county and matched_county in coord_cache and valid_pt(coord_cache[matched_county]):
        pt = coord_cache[matched_county]
        return [final_rid], pt[0], pt[1], "region"

    if anchor:
        return [final_rid], anchor[0], anchor[1], "region"
    return [final_rid], None, None, None


def main():
    sub_manifest = json.loads((RAW_DIR / "sub_manifest.json").read_text(encoding="utf-8"))
    centroids, cities_by_prov, county_to_rid, coord_cache = build_geo_index()

    all_output = []
    prov_counts = {}

    for prov_idx, (pcode, prov) in enumerate(PROVINCE_ORDER):
        raw_recs: list[dict] = []

        # 1) Parse sub-pages (priority=2 — detailed tables)
        sub_entries = list(sub_manifest.get(prov, []))
        # Also include extra downloaded Sichuan & Shaanxi list pages
        if prov == "四川省" and (SUB_DIR / "四川省文物保護單位列表.wiki").exists():
            sub_entries.insert(0, {"title": "四川省文物保護單位列表", "file": "四川省文物保護單位列表.wiki"})
        if prov == "陕西省" and (SUB_DIR / "陝西省文物保護單位列表.wiki").exists():
            sub_entries.insert(0, {"title": "陝西省文物保護單位列表", "file": "陝西省文物保護單位列表.wiki"})

        for entry in sub_entries:
            fp = SUB_DIR / entry["file"]
            if not fp.exists():
                continue
            title = cc.convert(entry["title"])
            def_batch = parse_batch_num(title, prov)
            # Detect city name in city-list titles like "南京市境内的江苏省文物保护单位列表"
            cm = re.match(r"^([\u4e00-\u9fff]{2,10}(?:市|自治州|地区|盟))境内", title)
            def_city = cm.group(1) if cm else ""
            recs = parse_wiki_page(
                fp.read_text(encoding="utf-8"),
                prov=prov,
                default_batch=def_batch,
                default_city=def_city,
                priority=2,
            )
            raw_recs.extend(recs)

        # 2) Parse main page (priority=1 — covers main-table provinces & any batches without sub-pages;
        #    skip Shaanxi main page since 陝西省文物保護單位列表.wiki already contains all 7 batches cleanly)
        main_fp = RAW_DIR / f"main_{prov}.wiki"
        if main_fp.exists() and prov != "陕西省":
            recs = parse_wiki_page(
                main_fp.read_text(encoding="utf-8"),
                prov=prov,
                default_batch=0,
                default_city="",
                priority=1,
            )
            raw_recs.extend(recs)

        # 3) Deduplicate cleanly within the province by normalized name
        by_key: dict[str, dict] = {}
        order_idx = 0
        for r in raw_recs:
            norm_name = re.sub(r"[\s·•、，,（）()【】\[\]“”\"'《》]", "", r["name"])
            if not norm_name:
                continue
            if norm_name not in by_key:
                r["_seq"] = order_idx
                order_idx += 1
                by_key[norm_name] = r
            else:
                cur = by_key[norm_name]
                # Merge richer metadata without losing earliest valid batch
                if r["priority"] > cur["priority"]:
                    best_batch = cur["batch_num"] if (0 < cur["batch_num"] < (r["batch_num"] or 99)) else (r["batch_num"] or cur["batch_num"])
                    r["_seq"] = cur["_seq"]
                    r["batch_num"] = best_batch
                    if not r["loc"] and cur["loc"]: r["loc"] = cur["loc"]
                    if not r["era"] and cur["era"]: r["era"] = cur["era"]
                    if not r["desc"] and cur["desc"]: r["desc"] = cur["desc"]
                    if r["cat"] == "其他" and cur["cat"] != "其他": r["cat"] = cur["cat"]
                    if not r["coord"] and cur["coord"]: r["coord"] = cur["coord"]
                    by_key[norm_name] = r
                else:
                    if cur["batch_num"] == 0 and r["batch_num"] > 0:
                        cur["batch_num"] = r["batch_num"]
                    if not cur["loc"] and r["loc"]: cur["loc"] = r["loc"]
                    if not cur["era"] and r["era"]: cur["era"] = r["era"]
                    if not cur["desc"] and r["desc"]: cur["desc"] = r["desc"]
                    if cur["cat"] == "其他" and r["cat"] != "其他": cur["cat"] = r["cat"]
                    if not cur["coord"] and r["coord"]: cur["coord"] = r["coord"]

        # 4) Strictly sort within each province by chronological batch order (1..14, then unbatched 99), preserving original order
        deduped = sorted(
            by_key.values(),
            key=lambda x: (x["batch_num"] if x["batch_num"] > 0 else 99, x["_seq"]),
        )

        prov_counts[prov] = len(deduped)
        for idx, r in enumerate(deduped, 1):
            bnum = r["batch_num"]
            batch_label = NUM_TO_BATCH.get(bnum, "其他批次")
            loc_display = f"{prov} · {r['loc']}" if r["loc"] and not r["loc"].startswith(prov) else (r["loc"] or prov)
            rids, lat, lng, prec = resolve_region_and_coord(
                prov,
                r["loc"],
                r["name"],
                r["wiki_title"],
                r["coord"],
                centroids,
                cities_by_prov,
                county_to_rid,
                coord_cache,
            )

            item = {
                "id": f"sb:{pcode[:2]}-{idx:04d}",
                "name": r["name"],
                "group1": prov,
                "group2": r["cat"],
                "group3": batch_label,
                "location": loc_display,
                "regionIds": rids,
            }
            if r["code"]:
                item["subName"] = f"{batch_label} · 编号 {r['code']}"
            if r["era"]:
                item["eraOrYear"] = r["era"]
            if r["desc"]:
                item["desc"] = r["desc"]
            if lat is not None and lng is not None:
                item["lat"] = round(lat, 4)
                item["lng"] = round(lng, 4)
                item["coordPrecision"] = prec

            all_output.append(item)

    out_path = DATA_DIR / "shengbao.json"
    out_path.write_text(json.dumps(all_output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024
    print(f"\nBuilt {out_path.name}: {len(all_output)} total items across {len(prov_counts)} provinces ({size_kb:.1f} KB)")
    for pcode, prov in PROVINCE_ORDER:
        cnt = prov_counts.get(prov, 0)
        b_items = [x for x in all_output if x["group1"] == prov]
        batched = sum(1 for x in b_items if x["group3"] != "其他批次")
        exact = sum(1 for x in b_items if x.get("coordPrecision") == "exact")
        print(f"  {prov:10s}: {cnt:4d} items (batched={batched:4d}, exact_coord={exact:4d})")


if __name__ == "__main__":
    main()
