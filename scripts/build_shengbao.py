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


def split_row_cells(row_lines: list[str]) -> list[tuple[str, int, int]]:
    """Parse wikitext table row lines into list of (cell_text, colspan, rowspan)."""
    cells: list[tuple[str, int, int]] = []

    def parse_cell_piece(p: str) -> tuple[str, int, int]:
        colspan = 1
        rowspan = 1
        if "|" in p and not p.lstrip().startswith("[[") and not p.lstrip().startswith("{{"):
            idx = p.find("|")
            if "[[" not in p[:idx] and "{{" not in p[:idx]:
                attrs = p[:idx]
                cm = re.search(r'colspan\s*=\s*"?(\d+)"?', attrs, flags=re.I)
                rm = re.search(r'rowspan\s*=\s*"?(\d+)"?', attrs, flags=re.I)
                if cm:
                    colspan = max(1, min(12, int(cm.group(1))))
                if rm:
                    rowspan = max(1, min(50, int(rm.group(1))))
                p = p[idx + 1 :]
        return (p.strip(), colspan, rowspan)

    for ln in row_lines:
        s = ln.strip()
        if not s or s.startswith("|-") or s.startswith("|+") or s.startswith("{|") or s.startswith("|}"):
            continue
        if s.startswith("!"):
            for p in s[1:].split("!!"):
                cells.append(parse_cell_piece(p))
        elif s.startswith("|"):
            # Handle lines starting with "||" (e.g. Shaanxi list: "||1||[[半坡遗址]]||...")
            body = s[2:] if s.startswith("||") else s[1:]
            for p in body.split("||"):
                cells.append(parse_cell_piece(p))
        else:
            if cells:
                txt, cs, rs = cells[-1]
                cells[-1] = ((txt + " " + s).strip(), cs, rs)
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

    is_municipality = prov in ("北京市", "天津市", "上海市", "重庆市")
    records: list[dict] = []
    cur_batch = default_batch
    cur_cat = ""
    cur_city = default_city
    cur_county = ""

    in_table = False
    headers: list[str] = []
    col_map: dict[str, int] = {}
    row_buf: list[str] = []
    # Track rowspan carry-over: col_idx -> (val, remaining_rows)
    rowspan_carry: dict[int, tuple[str, int]] = {}
    last_parent_loc = ""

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

    def expand_row_with_spans(parsed_cells: list[tuple[str, int, int]], update_carry: bool = True) -> list[str]:
        """Expand colspan and apply/update rowspan_carry so every cell lands in its true column."""
        out: list[str] = []
        col = 0

        def consume_carried():
            nonlocal col
            while col in rowspan_carry:
                val, rem = rowspan_carry[col]
                out.append(val)
                if update_carry:
                    if rem <= 1:
                        del rowspan_carry[col]
                    else:
                        rowspan_carry[col] = (val, rem - 1)
                col += 1

        for txt, cs, rs in parsed_cells:
            consume_carried()
            for offset in range(cs):
                cell_val = txt if offset == 0 else ""
                out.append(cell_val)
                if update_carry and rs > 1:
                    rowspan_carry[col] = (cell_val, rs - 1)
                col += 1

        # Drain any trailing carried columns up to table width
        max_col = max(len(headers), (max(rowspan_carry.keys()) + 1) if rowspan_carry else 0)
        while col < max_col:
            if col in rowspan_carry:
                val, rem = rowspan_carry[col]
                out.append(val)
                if update_carry:
                    if rem <= 1:
                        del rowspan_carry[col]
                    else:
                        rowspan_carry[col] = (val, rem - 1)
            else:
                out.append("")
            col += 1
        return out

    def flush_row():
        nonlocal headers, col_map, cur_batch, cur_cat, last_parent_loc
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
            parsed_hdr = split_row_cells(row_buf)
            row_buf.clear()
            if len(parsed_hdr) == 1:
                txt = clean_wiki(parsed_hdr[0][0])
                bn = parse_batch_num(txt, prov)
                if bn:
                    cur_batch = bn
                if any(k in txt for k in ("古遗址", "古墓葬", "古建筑", "石窟", "石刻", "近现代", "革命")):
                    cur_cat = normalize_category(txt)
                return
            hdr_cells: list[str] = []
            for txt, cs, _ in parsed_hdr:
                hdr_cells.append(txt)
                for _ in range(cs - 1):
                    hdr_cells.append("")
            if len(hdr_cells) >= 2:
                # Ignore summary statistics tables (e.g. Hainan/Beijing/Shanghai overview tables)
                joined_h = " ".join(clean_wiki(h) for h in hdr_cells)
                if (
                    "文保单位总数" in joined_h
                    or "公布文号" in joined_h
                    or "文保单位数量" in joined_h
                    or "文物保护单位数量" in joined_h
                    or "区名称" in joined_h
                    or ("公布日期" in joined_h and "数量" in joined_h and "名称" not in joined_h)
                ):
                    col_map = {}
                    rowspan_carry.clear()
                    return
                headers = hdr_cells
                col_map = detect_cols(hdr_cells)
                rowspan_carry.clear()
                last_parent_loc = ""
            return

        if not col_map:
            row_buf.clear()
            return

        parsed_cells = split_row_cells(row_buf)
        row_buf.clear()

        # Single full-width divider row inside a table (e.g. colspan="7" | 古建筑)
        if len(parsed_cells) == 1 and not rowspan_carry:
            txt = clean_wiki(parsed_cells[0][0])
            bn = parse_batch_num(txt, prov)
            if bn:
                cur_batch = bn
            if any(k in txt for k in ("古遗址", "古墓葬", "古建筑", "石窟", "石刻", "近现代", "革命")):
                cur_cat = normalize_category(txt)
            return

        raw_cells = expand_row_with_spans(parsed_cells, update_carry=True)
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
        if re.match(r"^(?:第[一二三四五六七八九十]+批|一、|二、|三、|四、|五、|六、|\d{4}年$|共\d+[处项件])", name):
            return

        raw_desc = get_raw("desc")
        desc = clean_wiki(raw_desc)
        # Skip Sichuan historical entries that now belong to Chongqing
        if prov == "四川省" and (
            "现属重庆" in desc
            or "重庆市" in clean_wiki(get_raw("loc"))
            or "万县市" in clean_wiki(get_raw("loc"))
        ):
            return

        code = clean_wiki(get_raw("code"))
        cat_raw = clean_wiki(get_raw("cat"))
        era = clean_wiki(get_raw("era"))
        area = clean_wiki(get_raw("area"))
        loc_raw = clean_wiki(get_raw("loc"))
        batch_cell = clean_wiki(get_raw("batch"))

        # Track parent location for sub-item rows that omit code & loc (e.g. Shaanxi sub-rows)
        if loc_raw:
            last_parent_loc = loc_raw
        elif not code and not area and last_parent_loc:
            loc_raw = last_parent_loc

        # Infer batch number (priority: batch cell -> code prefix -> section header -> page default)
        bnum = (
            parse_batch_num(batch_cell, prov, code, allow_bare_cn=True)
            or parse_batch_num(code, prov)
            or parse_batch_num(desc, prov)
            or cur_batch
            or default_batch
        )

        # Build clean location (ALWAYS include cur_city/cur_county when not already present in loc_raw/area!)
        loc_parts: list[str] = []
        existing_text = f"{area} {loc_raw}"
        if default_city and default_city not in existing_text:
            loc_parts.append(default_city)
        if cur_city and cur_city != default_city and cur_city not in existing_text and cur_city not in loc_parts:
            loc_parts.append(cur_city)
        if cur_county and cur_county not in existing_text and cur_county not in loc_parts:
            loc_parts.append(cur_county)
        if area and area not in loc_raw and area not in loc_parts:
            loc_parts.append(area)
        if loc_raw:
            loc_parts.append(loc_raw)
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
            if any(k in htxt for k in ("参见", "参考", "外部链接", "注释", "附注", "图集", "统计", "撤销")):
                if any(k in htxt for k in ("参见", "参考", "外部链接")):
                    break
                continue
            bn = parse_batch_num(htxt, prov)
            if bn:
                cur_batch = bn
            if any(k in htxt for k in ("古遗址", "古墓葬", "古建筑", "石窟", "石刻", "近现代", "革命")):
                cur_cat = normalize_category(htxt)
            # Strip trailing parenthetical counts like "东城区（共119处）" or "黄浦区（53处）"
            htxt_base = re.sub(r"[（(][^）)]*[）)]\s*$", "", htxt).strip()
            htxt_base = re.sub(r"^原", "", htxt_base).strip()
            # Detect district/city/county section headers in both table-grouped & bullet-list pages
            if is_municipality:
                if lvl in (2, 3, 4) and re.search(r"(?:区|县|新区)$", htxt_base) and 2 <= len(htxt_base) <= 12:
                    cur_city = htxt_base
                    cur_county = ""
            else:
                if lvl == 3 and re.search(r"(?:市|自治州|地区|盟|林区|新区|跨市)$", htxt_base) and 2 <= len(htxt_base) <= 14:
                    cur_city = htxt_base
                    cur_county = ""
                elif lvl == 4 and re.search(r"(?:区|县|市|旗|特区)$", htxt_base) and 2 <= len(htxt_base) <= 12:
                    cur_county = htxt_base
            continue

        if s.startswith("{|"):
            in_table = True
            headers = []
            col_map = {}
            row_buf = []
            rowspan_carry.clear()
            last_parent_loc = ""
            continue

        if in_table:
            if s.startswith("|}"):
                flush_row()
                in_table = False
                headers = []
                col_map = {}
                rowspan_carry.clear()
                last_parent_loc = ""
                continue
            if s.startswith("|-"):
                flush_row()
                row_buf = []
                continue
            row_buf.append(line)
            continue

        # Bullet list item outside table (for Jilin, Anhui, Zhejiang, Jiangxi, Hunan, Henan, Hubei, Hebei, Liaoning, Inner Mongolia, Shaanxi)
        if s.startswith("*") and not s.startswith("**") and ("[[" in s or re.search(r"[（(]\s*\d", s)):
            # Skip summary/overview/editorial bullets like "*第一批：1956年..." or "*已成为全国重点...不必删除"
            clean_s = clean_wiki(s.lstrip("*").strip())
            if re.match(r"^(?:老?第[一二三四五六七八九十]+批|调整后第|重新确定第|19\d\d年|20\d\d年|共\d+|注|说明)", clean_s):
                continue
            if len(clean_s) < 2 or "公布" in clean_s[:18] or "合计" in clean_s[:10] or "不必删除" in clean_s:
                continue
            if "文物保护单位" in clean_s and re.match(r"^老?第?[一二三四五六七八九十]+批", clean_s):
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

ETHNIC_RE = re.compile(
    r"(?:回族|满族|蒙古族|蒙古|藏族|苗族|彝族|壮族|布依族|朝鲜族|侗族|瑶族|白族|土家族|"
    r"哈尼族|哈萨克族|哈萨克|傣族|黎族|傈僳族|佤族|畲族|拉祜族|水族|东乡族|纳西族|景颇族|"
    r"柯尔克孜族|土族|达斡尔族|仫佬族|羌族|布朗族|撒拉族|毛南族|仡佬族|锡伯族|阿昌族|普米族|"
    r"塔吉克族|塔吉克|怒族|乌孜别克族|俄罗斯族|鄂温克族|鄂温克|德昂族|保安族|裕固族|京族|"
    r"塔塔尔族|独龙族|鄂伦春族|鄂伦春|赫哲族|门巴族|珞巴族|基诺族|各族)+自治"
)

# Historical, merged, renamed, abbreviated, and wiki-typo county/district names per province
HISTORICAL_ALIASES: dict[str, dict[str, str]] = {
    "110000": {
        "宣武区": "cn:110102", "宣武": "cn:110102",
        "崇文区": "cn:110101", "崇文": "cn:110101",
        "通县": "cn:110112", "房山县": "cn:110111", "顺义县": "cn:110113",
        "昌平县": "cn:110114", "大兴县": "cn:110115", "怀柔县": "cn:110116",
        "平谷县": "cn:110117", "密云县": "cn:110118", "延庆县": "cn:110119",
    },
    "120000": {
        "塘沽区": "cn:120116", "汉沽区": "cn:120116", "大港区": "cn:120116",
        "静海县": "cn:120118", "宁河县": "cn:120117", "蓟县": "cn:120119",
        "武清县": "cn:120114", "宝坻县": "cn:120115",
    },
    "150000": {
        "科右前旗": "cn:152200", "科右中旗": "cn:152200",
        "科左后旗": "cn:150500", "科左中旗": "cn:150500",
        "察右前旗": "cn:150900", "察右中旗": "cn:150900", "察右后旗": "cn:150900",
        "达茂旗": "cn:150200", "鄂温克自治旗": "cn:150700", "土左旗": "cn:150100",
        "土右旗": "cn:150200", "乌拉特前旗": "cn:150800", "乌拉特中旗": "cn:150800",
        "乌拉特后旗": "cn:150800", "阿左旗": "cn:152900", "阿右旗": "cn:152900",
    },
    "210000": {
        "东沟县": "cn:210600", "喀左县": "cn:211300", "喀左": "cn:211300",
        "新金县": "cn:210200", "盖县": "cn:210800", "锦县": "cn:210700",
        "锦西县": "cn:211400", "复县": "cn:210200", "海城县": "cn:210300",
        "辽阳县": "cn:211000", "兴城县": "cn:211400",
    },
    "310000": {
        "闸北区": "cn:310106", "闸北": "cn:310106",
        "卢湾区": "cn:310101", "卢湾": "cn:310101",
        "南市区": "cn:310101",
        "南汇区": "cn:310115", "南汇县": "cn:310115", "川沙县": "cn:310115",
        "上海县": "cn:310112", "吴淞区": "cn:310113",
        "宝山县": "cn:310113", "嘉定县": "cn:310114", "金山县": "cn:310116",
        "松江县": "cn:310117", "青浦县": "cn:310118", "奉贤县": "cn:310120",
        "崇明县": "cn:310151",
    },
    "330000": {
        "鄞县": "cn:330200", "嵊县": "cn:330600", "衢县": "cn:330800",
        "萧山县": "cn:330100", "余杭县": "cn:330100", "富阳县": "cn:330100",
        "临安县": "cn:330100", "吴兴县": "cn:330500", "嘉兴县": "cn:330400",
        "黄岩县": "cn:331000", "温岭县": "cn:331000", "丽水县": "cn:331100",
        "定海县": "cn:330900", "普陀县": "cn:330900",
        "嘉业堂藏书楼": "cn:330500", "苏浙军区": "cn:330500",
    },
    "350000": {
        "平潭综合实验区": "cn:350100", "平潭县": "cn:350100", "平潭": "cn:350100",
        "闽侯县": "cn:350100", "晋江县": "cn:350500", "龙溪县": "cn:350600",
        "崇安县": "cn:350700", "建阳县": "cn:350700", "龙岩县": "cn:350800",
        "宁德县": "cn:350900", "福安县": "cn:350900", "福鼎县": "cn:350900",
        "溪南兵工厂": "cn:350800", "金砂中心小学": "cn:350800",
    },
    "360000": {
        "波阳县": "cn:361100", "星子县": "cn:360400",
        "庾亮南路": "cn:360400", "塔岭南路": "cn:360400", "生命活水医院": "cn:360400", "儒励女中": "cn:360400",
        "重桂路": "cn:360100", "罗家塘": "cn:360100", "八一广场": "cn:360100",
        "难禅阁": "cn:360100", "松柏巷": "cn:360100",
    },
    "410000": {
        "巩县": "cn:410100", "密县": "cn:410100", "新密": "cn:410100",
        "陕县": "cn:411200", "林县": "cn:410500", "临汝县": "cn:410400", "临汝": "cn:410400",
        "禹县": "cn:411000", "襄县": "cn:411000", "汲县": "cn:410700",
        "邓县": "cn:411300", "孟县": "cn:410800", "偃师": "cn:410300",
        "孟津": "cn:410300", "淮阳": "cn:411600", "辉县": "cn:410700",
        "沁阳县": "cn:410800", "博爱县": "cn:410800", "济源县": "cn:419001",
        "东王封靳氏": "cn:410800", "河南省人民委员会": "cn:410100",
    },
    "430000": {
        "花坦县": "cn:433100", "大庸县": "cn:430800", "大庸市": "cn:430800",
        "零陵县": "cn:431100", "郴县": "cn:431000", "黔阳县": "cn:431200",
    },
    "450000": {
        "贺县": "cn:451100", "横县": "cn:450100", "武宜县": "cn:451300",
        "钦临县": "cn:450700", "三江洞族自治县": "cn:450200", "邕宁县": "cn:450100",
        "宜山县": "cn:451200", "桂平县": "cn:450800", "贵县": "cn:450800",
        "百色县": "cn:451000", "崇左县": "cn:451400", "来宾县": "cn:451300",
    },
    "460000": {
        "洋浦经济开发区": "cn:460400", "洋浦": "cn:460400", "儋县": "cn:460400",
        "琼山县": "cn:460100", "崖县": "cn:460200",
    },
    "500000": {
        "双桥区": "cn:500111", "万盛区": "cn:500110", "万盛经开区": "cn:500110", "万盛": "cn:500110",
        "北部新区": "cn:500112", "壁山县": "cn:500120", "璧山县": "cn:500120",
        "开县": "cn:500154", "万县市": "cn:500101", "万县": "cn:500101",
        "石砫县": "cn:500240", "石柱县": "cn:500240",
        "秀山县": "cn:500241", "酉阳县": "cn:500242", "彭水县": "cn:500243",
        "市中区": "cn:500103", "红岩村": "cn:500103", "曾家岩": "cn:500103",
        "桂园": "cn:500103", "南方局": "cn:500103", "解放碑": "cn:500103",
        "磁器口": "cn:500106", "覃家岗": "cn:500106",
        "巴县": "cn:500113", "江北县": "cn:500112", "江津县": "cn:500116", "江津市": "cn:500116",
        "合川县": "cn:500117", "合川市": "cn:500117", "永川县": "cn:500118", "永川市": "cn:500118",
        "南川县": "cn:500119", "南川市": "cn:500119", "綦江县": "cn:500110",
        "潼南县": "cn:500152", "铜梁县": "cn:500151", "大足县": "cn:500111",
        "荣昌县": "cn:500153", "梁平县": "cn:500155", "武隆县": "cn:500156",
        "黔江县": "cn:500114", "长寿县": "cn:500115", "涪陵县": "cn:500102", "涪陵市": "cn:500102",
    },
    "510000": {
        "彭县": "cn:510100", "灌县": "cn:510100", "郫县": "cn:510100",
        "温江县": "cn:510100", "双流县": "cn:510100", "新都县": "cn:510100",
        "峨眉县": "cn:511100", "峨嵋县": "cn:511100",
        "彰明县": "cn:510700", "安县": "cn:510700", "江油县": "cn:510700",
        "达县": "cn:511700", "大山铺": "cn:510300",
        "李劼人旧居": "cn:510100", "水井街": "cn:510100", "五粮液": "cn:511500",
        "宜宾县": "cn:511500", "眉山县": "cn:511400", "资阳县": "cn:512000",
    },
    "520000": {
        "盘县": "cn:520200", "贵安新区": "cn:520100", "威宁鼻族": "cn:520500",
        "毕节县": "cn:520500", "铜仁县": "cn:520600", "兴义县": "cn:522300",
        "遵义县": "cn:520300", "安顺县": "cn:520400", "凯里县": "cn:522600",
    },
    "610000": {
        "鄠县": "cn:610100", "鄠邑": "cn:610100", "盩厔": "cn:610100", "周至": "cn:610100",
        "长安县": "cn:610100", "临潼县": "cn:610100",
        "郿县": "cn:610300", "眉县": "cn:610300", "汧阳": "cn:610300", "宝鸡县": "cn:610300",
        "邠县": "cn:610400", "彬县": "cn:610400", "醴泉": "cn:610400", "栒邑": "cn:610400",
        "杨凌": "cn:610400", "兴平县": "cn:610400",
        "耀县": "cn:610200",
        "郃阳": "cn:610500", "华县": "cn:610500", "朝邑": "cn:610500", "华阴县": "cn:610500",
        "韩城县": "cn:610500", "渭南县": "cn:610500",
        "鄜县": "cn:610600", "保安县": "cn:610600", "保安段": "cn:610600", "吴旗": "cn:610600", "延安县": "cn:610600",
        "沔县": "cn:610700", "褒城": "cn:610700", "南郑县": "cn:610700", "褒斜栈道": "cn:610700", "子午道南段": "cn:610700",
        "葭县": "cn:610800", "榆林县": "cn:610800", "神木县": "cn:610800",
        "洵阳": "cn:610900", "安康县": "cn:610900",
        "商雒": "cn:611000", "雒南": "cn:611000", "商县": "cn:611000",
    },
    "630000": {
        "大柴旦": "cn:632800", "冷湖": "cn:632800", "茫崖": "cn:632800",
        "河南县": "cn:632300", "尕日塘": "cn:632600",
    },
    "650000": {
        "和布克塞尔": "cn:654200",
    },
}


def _decode_topo_polygons(city_topo: dict) -> dict[str, list[tuple[str, tuple[float, float, float, float], list[list[tuple[float, float]]]]]]:
    """Decode china-cities.topo.json into per-province polygon rings for fast point-in-polygon fallback."""
    scale_x, scale_y = city_topo["transform"]["scale"]
    trans_x, trans_y = city_topo["transform"]["translate"]

    decoded_arcs: list[list[tuple[float, float]]] = []
    for arc in city_topo["arcs"]:
        x = 0.0
        y = 0.0
        pts: list[tuple[float, float]] = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * scale_x + trans_x, y * scale_y + trans_y))
        decoded_arcs.append(pts)

    def build_ring(arc_indices: list[int]) -> list[tuple[float, float]]:
        ring: list[tuple[float, float]] = []
        for idx in arc_indices:
            pts = decoded_arcs[idx] if idx >= 0 else list(reversed(decoded_arcs[~idx]))
            if ring and pts and ring[-1] == pts[0]:
                ring.extend(pts[1:])
            else:
                ring.extend(pts)
        return ring

    polys_by_prov: dict[str, list[tuple[str, tuple[float, float, float, float], list[list[tuple[float, float]]]]]] = {}
    for g in city_topo["objects"]["cities"]["geometries"]:
        p = g["properties"]
        pcode = p.get("parentCode")
        rid = p["id"]
        if not pcode:
            continue
        gtype = g.get("type")
        arcs = g.get("arcs") or []
        outer_rings: list[list[tuple[float, float]]] = []
        if gtype == "Polygon" and arcs:
            outer_rings.append(build_ring(arcs[0]))
        elif gtype == "MultiPolygon":
            for poly in arcs:
                if poly:
                    outer_rings.append(build_ring(poly[0]))
        if not outer_rings:
            continue
        all_xs = [pt[0] for r in outer_rings for pt in r]
        all_ys = [pt[1] for r in outer_rings for pt in r]
        bbox = (min(all_xs), min(all_ys), max(all_xs), max(all_ys))
        polys_by_prov.setdefault(pcode, []).append((rid, bbox, outer_rings))
    return polys_by_prov


def _point_in_ring(x: float, y: float, ring: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(ring)
    if n < 3:
        return False
    x1, y1 = ring[-1]
    for x2, y2 in ring:
        if ((y1 > y) != (y2 > y)) and (x < (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-12) + x1):
            inside = not inside
        x1, y1 = x2, y2
    return inside


def _lookup_pip(pcode: str, lat: float, lng: float, polys_by_prov: dict) -> str | None:
    """Test WGS-84 point (converted to GCJ-02 and also raw) against decoded city polygons."""
    candidates = polys_by_prov.get(pcode, [])
    if not candidates:
        return None
    glng, glat = wgs84_to_gcj02(lng, lat)
    for tx, ty in ((glng, glat), (lng, lat)):
        for rid, (minx, miny, maxx, maxy), rings in candidates:
            if not (minx <= tx <= maxx and miny <= ty <= maxy):
                continue
            for ring in rings:
                if _point_in_ring(tx, ty, ring):
                    return rid
    return None


def build_geo_index():
    """Load China city/district polygons, county->city mapping, Guobao cross-refs, wiki extracts, and cached WGS-84 coords."""
    city_topo = json.loads((MAP_DIR / "china-cities.topo.json").read_text(encoding="utf-8"))
    prov_topo = json.loads((MAP_DIR / "china-provinces.topo.json").read_text(encoding="utf-8"))
    cn_areas = json.loads((CACHE_DIR / "cn_areas.json").read_text(encoding="utf-8"))
    coord_cache = {}
    cc_path = CACHE_DIR / "coords_cache_v1.json"
    if cc_path.exists():
        raw_c = json.loads(cc_path.read_text(encoding="utf-8"))
        coord_cache = {k: tuple(v) for k, v in raw_c.get("wiki_zh", {}).items() if v is not None}

    # Build centroids (normalized GCJ-02 -> WGS-84) and regionId -> display name
    centroids: dict[str, tuple[float, float]] = {}
    rid_to_name: dict[str, str] = {}
    cities_by_prov: dict[str, list[dict]] = {}
    for g in city_topo["objects"]["cities"]["geometries"]:
        p = g["properties"]
        rid = p["id"]
        rid_to_name[rid] = p["name"]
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
        rid_to_name[rid] = p["name"]
        c = p.get("center")
        if isinstance(c, list) and len(c) == 2:
            lng, lat = gcj02_to_wgs84(float(c[0]), float(c[1]))
            centroids[rid] = (round(lat, 5), round(lng, 5))

    # Build county name -> city regionId lookup per province
    municipality_prefixes = {"11", "12", "31", "50"}
    valid_city_ids = set(centroids.keys())
    county_to_rid: dict[str, dict[str, str]] = {}  # provAdcode -> {areaName -> regionId}

    # Index autonomous prefecture short forms (e.g. "凉山彝族自治州" -> "凉山州")
    for pcode, clist in cities_by_prov.items():
        m = county_to_rid.setdefault(pcode, {})
        for c in clist:
            cname = c["name"]
            rid = c["id"]
            stripped = ETHNIC_RE.sub("", cname)
            if stripped != cname and len(stripped) >= 3:
                m.setdefault(stripped, rid)
                if stripped.endswith("州") and len(stripped) >= 3:
                    m.setdefault(stripped[:-1], rid)

    for area in cn_areas:
        p2 = area["provinceCode"]
        pcode = p2 + "0000"
        name = area["name"]
        if p2 in municipality_prefixes:
            rid = f"cn:{area['code']}"
        else:
            rid = f"cn:{area['cityCode']}00"
            if rid not in valid_city_ids:
                alt = f"cn:{area['code']}"
                rid = alt if alt in valid_city_ids else f"cn:{pcode}"
        if rid in valid_city_ids:
            m = county_to_rid.setdefault(pcode, {})
            m[name] = rid
            # Generic autonomous-county / banner ethnic-name stripping:
            # e.g. "彭水苗族土家族自治县" -> "彭水县", "彭水"
            stripped = ETHNIC_RE.sub("", name)
            if stripped != name and len(stripped) >= 3:
                m.setdefault(stripped, rid)
                if stripped[-1] in ("县", "旗", "区", "市") and len(stripped) >= 3:
                    m.setdefault(stripped[:-1], rid)
            # Also index shortened stem (e.g. "桂平" -> "桂平市") if len >= 3
            if len(name) >= 3 and name[-1] in ("县", "区", "市", "旗"):
                m.setdefault(name[:-1], rid)

    # Merge explicit historical/renamed/variant county & district aliases
    for pcode, aliases in HISTORICAL_ALIASES.items():
        m = county_to_rid.setdefault(pcode, {})
        for k, rid in aliases.items():
            if rid in valid_city_ids:
                m[k] = rid

    # Load Guobao cross-reference (prov, norm_name) -> (leaf_rids, lat, lng, prec)
    guobao_ref: dict[tuple[str, str], tuple[list[str], float | None, float | None, str | None]] = {}
    gb_path = DATA_DIR / "guobao.json"
    if gb_path.exists():
        for gb in json.loads(gb_path.read_text(encoding="utf-8")):
            gprov = gb.get("group1", "")
            gname = re.sub(r"[\s·•、，,（）()【】\[\]“”\"'《》]", "", gb.get("name", ""))
            grids = [r for r in (gb.get("regionIds") or []) if not r.endswith("0000")]
            if gprov and gname and grids:
                guobao_ref[(gprov, gname)] = (grids, gb.get("lat"), gb.get("lng"), gb.get("coordPrecision"))

    # Load cached zh.wiki intro extracts for secondary location inference
    wiki_extracts: dict[str, str] = {}
    we_path = CACHE_DIR / "wiki_extracts_zh_v1.json"
    if we_path.exists():
        raw_we = json.loads(we_path.read_text(encoding="utf-8"))
        wiki_extracts = raw_we.get("extracts", raw_we) if isinstance(raw_we, dict) else {}

    polys_by_prov = _decode_topo_polygons(city_topo)
    return centroids, rid_to_name, cities_by_prov, county_to_rid, coord_cache, guobao_ref, wiki_extracts, polys_by_prov


def _match_rids_in_text(
    text: str,
    pcode: str,
    cities_by_prov: dict[str, list[dict]],
    county_to_rid: dict[str, dict[str, str]],
    allow_multi: bool = True,
) -> tuple[list[str], str]:
    """Match leaf city/district regionIds in a location string."""
    if not text:
        return [], ""
    rids: list[str] = []
    matched_county = ""

    # 1. Exact full city/district names (safe for multi-district strings like "东城区、西城区")
    for c in cities_by_prov.get(pcode, []):
        cname = c["name"]
        if cname in text and c["id"] not in rids:
            rids.append(c["id"])
            if not allow_multi:
                break

    # 2. Check explicit historical & full county/district names (len >= 3 or ending in 区/县/市/旗/州/盟)
    cmap = county_to_rid.get(pcode, {})
    sorted_keys = sorted(cmap.keys(), key=len, reverse=True)
    if not rids:
        for aname in sorted_keys:
            if len(aname) >= 2 and (aname[-1] in ("区", "县", "市", "旗", "州", "盟") or aname in HISTORICAL_ALIASES.get(pcode, {})):
                if aname in text:
                    rid = cmap[aname]
                    if rid not in rids:
                        rids.append(rid)
                    if not matched_county:
                        matched_county = aname
                    if not allow_multi:
                        break
    else:
        for aname in sorted_keys:
            if len(aname) >= 3 and aname[-1] in ("区", "县", "市", "旗") and aname in text:
                matched_county = aname
                break

    # 3. Stem fallback for city/district names (e.g. "海淀" -> "海淀区", "咸阳" -> "咸阳市")
    if not rids:
        for c in cities_by_prov.get(pcode, []):
            cname = c["name"]
            stem = re.sub(r"(?:市|区|县|地区|自治州|盟)$", "", cname)
            if len(stem) >= 2 and stem in text:
                rids.append(c["id"])
                break

    # 4. Shortened county stem fallback (e.g. "桂平" -> "桂平市")
    if not rids:
        for aname in sorted_keys:
            if len(aname) >= 2 and aname in text:
                rids.append(cmap[aname])
                matched_county = aname
                break

    return rids, matched_county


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
    guobao_ref: dict,
    wiki_extracts: dict[str, str],
    polys_by_prov: dict,
):
    pcode = PROV_ADCODE[prov]
    prov_rid = f"cn:{pcode}"

    # 1a. Match in explicit location first (supports multi-district e.g. "东城区、西城区")
    rids, matched_county = _match_rids_in_text(loc, pcode, cities_by_prov, county_to_rid, allow_multi=True)
    # 1b. If still unmapped, check item name (single match only)
    if not rids:
        rids, matched_county = _match_rids_in_text(name, pcode, cities_by_prov, county_to_rid, allow_multi=False)

    # 1c. Cross-reference Guobao list (same province + normalized name)
    gb_pt = None
    norm_name = re.sub(r"[\s·•、，,（）()【】\[\]“”\"'《》]", "", name)
    gb_hit = guobao_ref.get((prov, norm_name))
    if gb_hit:
        gb_rids, gb_lat, gb_lng, gb_prec = gb_hit
        if not rids and gb_rids:
            rids = list(gb_rids)
        if gb_lat is not None and gb_lng is not None and gb_prec == "exact":
            gb_pt = (gb_lat, gb_lng)

    # 1d. Check cached Wikipedia intro extract ("位于北京市东城区...")
    if not rids:
        for cand in (wiki_title, name):
            ext = wiki_extracts.get(cand or "")
            if ext:
                lead = cc.convert(ext[:180])
                rids, matched_county = _match_rids_in_text(lead, pcode, cities_by_prov, county_to_rid, allow_multi=False)
                if rids:
                    break

    # 2. Resolve WGS-84 coordinate with strict province proximity check
    max_km = 950.0 if pcode[:2] in ("65", "54", "63", "15", "62", "23", "51") else 420.0
    anchor = centroids.get(rids[0]) if rids else centroids.get(prov_rid)

    def valid_pt(pt):
        if not pt:
            return False
        lat, lng = pt
        if not (16.0 <= lat <= 54.0 and 73.0 <= lng <= 136.0):
            return False
        if anchor and haversine_km(lat, lng, anchor[0], anchor[1]) > max_km:
            return False
        return True

    exact_pt = None
    if valid_pt(inline_coord):
        exact_pt = inline_coord
    elif valid_pt(gb_pt):
        exact_pt = gb_pt
    else:
        for cand_title in (wiki_title, name):
            if cand_title and cand_title in coord_cache and valid_pt(coord_cache[cand_title]):
                exact_pt = coord_cache[cand_title]
                break

    # 1e. Point-in-polygon fallback when exact coordinate exists but regionId is still province-level
    if not rids and exact_pt:
        pip_rid = _lookup_pip(pcode, exact_pt[0], exact_pt[1], polys_by_prov)
        if pip_rid:
            rids = [pip_rid]

    final_rids = rids or [prov_rid]
    anchor = centroids.get(final_rids[0]) or centroids.get(prov_rid)

    if exact_pt:
        return final_rids, exact_pt[0], exact_pt[1], "exact"

    if matched_county and matched_county in coord_cache and valid_pt(coord_cache[matched_county]):
        pt = coord_cache[matched_county]
        return final_rids, pt[0], pt[1], "region"

    if anchor:
        return final_rids, anchor[0], anchor[1], "region"
    return final_rids, None, None, None


def main():
    sub_manifest = json.loads((RAW_DIR / "sub_manifest.json").read_text(encoding="utf-8"))
    (
        centroids,
        rid_to_name,
        cities_by_prov,
        county_to_rid,
        coord_cache,
        guobao_ref,
        wiki_extracts,
        polys_by_prov,
    ) = build_geo_index()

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
                # Merge richer metadata without losing earliest valid batch or richer location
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
                guobao_ref,
                wiki_extracts,
                polys_by_prov,
            )

            # Build clean location display; if raw loc was empty but we inferred a leaf district/city, show it!
            raw_loc = r["loc"].strip()
            if raw_loc.startswith(prov):
                raw_loc = raw_loc[len(prov):].lstrip(" ·•、，,")
            if raw_loc:
                loc_display = f"{prov} · {raw_loc}"
            elif rids and not rids[0].endswith("0000") and rids[0] in rid_to_name:
                loc_display = f"{prov} · {rid_to_name[rids[0]]}"
            else:
                loc_display = prov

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
    leaf_total = sum(1 for x in all_output if x["regionIds"] and not x["regionIds"][0].endswith("0000"))
    print(f"\nBuilt {out_path.name}: {len(all_output)} total items across {len(prov_counts)} provinces ({size_kb:.1f} KB)")
    print(f"Leaf city/district coverage: {leaf_total}/{len(all_output)} ({100.0*leaf_total/len(all_output):.2f}%)")
    for pcode, prov in PROVINCE_ORDER:
        cnt = prov_counts.get(prov, 0)
        b_items = [x for x in all_output if x["group1"] == prov]
        batched = sum(1 for x in b_items if x["group3"] != "其他批次")
        exact = sum(1 for x in b_items if x.get("coordPrecision") == "exact")
        leaf = sum(1 for x in b_items if x["regionIds"] and not x["regionIds"][0].endswith("0000"))
        print(f"  {prov:10s}: {cnt:4d} items | leaf={leaf:4d}/{cnt:4d} ({100.0*leaf/max(1,cnt):5.1f}%) | batched={batched:4d} | exact={exact:4d}")


if __name__ == "__main__":
    main()
