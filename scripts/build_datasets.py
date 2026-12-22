#!/usr/bin/env python3
"""
Build clean, compact, verified heritage checklist JSON datasets for Xunji Heritage PWA.
Outputs into public/data/:
  - forbidden-195.json (195 items)
  - guobao.json (5,108 items, Batches 1-8)
  - world-heritage.json (1,273 items, UNESCO World Heritage List through 2026)
"""
import glob
import html
import json
import os
import re

RAW_DIR = "/tmp/heritage_raw"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "public", "data")
os.makedirs(OUT_DIR, exist_ok=True)

COUNTRY_ZH = {
    "Afghanistan": "阿富汗",
    "Albania": "阿尔巴尼亚",
    "Algeria": "阿尔及利亚",
    "Andorra": "安道尔",
    "Angola": "安哥拉",
    "Antigua and Barbuda": "安提瓜和巴布达",
    "Argentina": "阿根廷",
    "Armenia": "亚美尼亚",
    "Australia": "澳大利亚",
    "Austria": "奥地利",
    "Azerbaijan": "阿塞拜疆",
    "Bahrain": "巴林",
    "Bangladesh": "孟加拉国",
    "Barbados": "巴巴多斯",
    "Belarus": "白俄罗斯",
    "Belgium": "比利时",
    "Belize": "伯利兹",
    "Benin": "贝宁",
    "Bolivia (Plurinational State of)": "玻利维亚",
    "Bosnia and Herzegovina": "波黑",
    "Botswana": "博茨瓦纳",
    "Brazil": "巴西",
    "Bulgaria": "保加利亚",
    "Burkina Faso": "布基纳法索",
    "Cabo Verde": "佛得角",
    "Cambodia": "柬埔寨",
    "Cameroon": "喀麦隆",
    "Canada": "加拿大",
    "Central African Republic": "中非",
    "Chad": "乍得",
    "Chile": "智利",
    "China": "中国",
    "Colombia": "哥伦比亚",
    "Comoros": "科摩罗",
    "Congo": "刚果（布）",
    "Costa Rica": "哥斯达黎加",
    "Croatia": "克罗地亚",
    "Cuba": "古巴",
    "Cyprus": "塞浦路斯",
    "Czechia": "捷克",
    "Côte d'Ivoire": "科特迪瓦",
    "Democratic People's Republic of Korea": "朝鲜",
    "Democratic Republic of the Congo": "刚果（金）",
    "Denmark": "丹麦",
    "Dominica": "多米尼克",
    "Dominican Republic": "多米尼加",
    "Ecuador": "厄瓜多尔",
    "Egypt": "埃及",
    "El Salvador": "萨尔瓦多",
    "Eritrea": "厄立特里亚",
    "Estonia": "爱沙尼亚",
    "Ethiopia": "埃塞俄比亚",
    "Fiji": "斐济",
    "Finland": "芬兰",
    "France": "法国",
    "Gabon": "加蓬",
    "Gambia": "冈比亚",
    "Georgia": "格鲁吉亚",
    "Germany": "德国",
    "Ghana": "加纳",
    "Greece": "希腊",
    "Guatemala": "危地马拉",
    "Guinea": "几内亚",
    "Guinea-Bissau": "几内亚比绍",
    "Haiti": "海地",
    "Holy See": "梵蒂冈",
    "Honduras": "洪都拉斯",
    "Hungary": "匈牙利",
    "Iceland": "冰岛",
    "India": "印度",
    "Indonesia": "印度尼西亚",
    "Iran (Islamic Republic of)": "伊朗",
    "Iraq": "伊拉克",
    "Ireland": "爱尔兰",
    "Israel": "以色列",
    "Italy": "意大利",
    "Jamaica": "牙买加",
    "Japan": "日本",
    "Jerusalem (Site proposed by Jordan)": "耶路撒冷",
    "Jordan": "约旦",
    "Kazakhstan": "哈萨克斯坦",
    "Kenya": "肯尼亚",
    "Kiribati": "基里巴斯",
    "Kyrgyzstan": "吉尔吉斯斯坦",
    "Lao People's Democratic Republic": "老挝",
    "Latvia": "拉脱维亚",
    "Lebanon": "黎巴嫩",
    "Lesotho": "莱索托",
    "Libya": "利比亚",
    "Lithuania": "立陶宛",
    "Luxembourg": "卢森堡",
    "Madagascar": "马达加斯加",
    "Malawi": "马拉维",
    "Malaysia": "马来西亚",
    "Mali": "马里",
    "Malta": "马耳他",
    "Marshall Islands": "马绍尔群岛",
    "Mauritania": "毛里塔尼亚",
    "Mauritius": "毛里求斯",
    "Mexico": "墨西哥",
    "Micronesia (Federated States of)": "密克罗尼西亚",
    "Mongolia": "蒙古",
    "Montenegro": "黑山",
    "Morocco": "摩洛哥",
    "Mozambique": "莫桑比克",
    "Myanmar": "缅甸",
    "Namibia": "纳米比亚",
    "Nepal": "尼泊尔",
    "Netherlands (Kingdom of the)": "荷兰",
    "New Zealand": "新西兰",
    "Nicaragua": "尼加拉瓜",
    "Niger": "尼日尔",
    "Nigeria": "尼日利亚",
    "North Macedonia": "北马其顿",
    "Norway": "挪威",
    "Oman": "阿曼",
    "Pakistan": "巴基斯坦",
    "Palau": "帕劳",
    "Panama": "巴拿马",
    "Papua New Guinea": "巴布亚新几内亚",
    "Paraguay": "巴拉圭",
    "Peru": "秘鲁",
    "Philippines": "菲律宾",
    "Poland": "波兰",
    "Portugal": "葡萄牙",
    "Qatar": "卡塔尔",
    "Republic of Korea": "韩国",
    "Republic of Moldova": "摩尔多瓦",
    "Romania": "罗马尼亚",
    "Russian Federation": "俄罗斯",
    "Rwanda": "卢旺达",
    "Saint Kitts and Nevis": "圣基茨和尼维斯",
    "Saint Lucia": "圣卢西亚",
    "San Marino": "圣马力诺",
    "Sao Tome and Principe": "圣多美和普林西比",
    "Saudi Arabia": "沙特阿拉伯",
    "Senegal": "塞内加尔",
    "Serbia": "塞尔维亚",
    "Seychelles": "塞舌尔",
    "Sierra Leone": "塞拉利昂",
    "Singapore": "新加坡",
    "Slovakia": "斯洛伐克",
    "Slovenia": "斯洛文尼亚",
    "Solomon Islands": "所罗门群岛",
    "South Africa": "南非",
    "South Sudan": "南苏丹",
    "Spain": "西班牙",
    "Sri Lanka": "斯里兰卡",
    "State of Palestine": "巴勒斯坦",
    "Sudan": "苏丹",
    "Suriname": "苏里南",
    "Sweden": "瑞典",
    "Switzerland": "瑞士",
    "Syrian Arab Republic": "叙利亚",
    "Tajikistan": "塔吉克斯坦",
    "Thailand": "泰国",
    "Togo": "多哥",
    "Tunisia": "突尼斯",
    "Turkmenistan": "土库曼斯坦",
    "Türkiye": "土耳其",
    "Uganda": "乌干达",
    "Ukraine": "乌克兰",
    "United Arab Emirates": "阿联酋",
    "United Kingdom of Great Britain and Northern Ireland": "英国",
    "United Republic of Tanzania": "坦桑尼亚",
    "United States of America": "美国",
    "Uruguay": "乌拉圭",
    "Uzbekistan": "乌兹别克斯坦",
    "Vanuatu": "瓦努阿图",
    "Venezuela (Bolivarian Republic of)": "委内瑞拉",
    "Viet Nam": "越南",
    "Yemen": "也门",
    "Zambia": "赞比亚",
    "Zimbabwe": "津巴布韦",
}

REGION_ZH = {
    "Europe and North America": "欧洲与北美",
    "Asia and the Pacific": "亚洲及太平洋",
    "Latin America and the Caribbean": "拉丁美洲及加勒比",
    "Africa": "非洲",
    "Arab States": "阿拉伯国家",
}

WHC_CAT_ZH = {
    "Cultural": "文化遗产",
    "Natural": "自然遗产",
    "Mixed": "文化与自然双遗产",
}

GUOBAO_CAT_ZH = {
    "ancient-buildings": "古建筑",
    "archaeological-sites": "古遗址",
    "modern-historic": "近现代重要史迹及代表性建筑",
    "ancient-tombs": "古墓葬",
    "stone-carvings": "石窟寺及石刻",
    "others": "其他",
}

BATCH_ZH = {
    1: "第一批",
    2: "第二批",
    3: "第三批",
    4: "第四批",
    5: "第五批",
    6: "第六批",
    7: "第七批",
    8: "第八批",
}


def strip_html(text: str) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"<[^>]+>", "", text)
    cleaned = html.unescape(cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def build_forbidden_195():
    raw = json.load(open(os.path.join(RAW_DIR, "wenwu195.json"), encoding="utf-8"))["items"]
    out = []
    for item in raw:
        exc_parts = [p for p in [item.get("excavation_time"), item.get("excavation_place")] if p]
        exc_info = " · ".join(exc_parts)
        desc_parts = [item.get("note", "").strip()]
        if exc_info:
            desc_parts.append(f"出土信息：{exc_info}")
        out.append({
            "id": f"f195:{item['id']}",
            "name": item["name"].strip(),
            "subName": f"第{item['index']:03d}号 · {item['period']}" if item.get("period") else f"第{item['index']:03d}号",
            "group1": item["batch"].strip(),
            "group2": item["category"].strip(),
            "group3": item["museum"].strip(),
            "location": item["museum"].strip(),
            "eraOrYear": item.get("period", "").strip(),
            "batch": item["batch"].strip(),
            "desc": " ".join(p for p in desc_parts if p),
        })
    assert len(out) == 195, f"Expected 195 relics, got {len(out)}"
    path = os.path.join(OUT_DIR, "forbidden-195.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"forbidden-195.json: {len(out)} items, {os.path.getsize(path)/1024:.1f} KB")


def build_guobao():
    raw = []
    for fpath in sorted(glob.glob(os.path.join(RAW_DIR, "guobao/sources/data/national-level/*.json"))):
        data = json.load(open(fpath, encoding="utf-8"))
        if isinstance(data, list):
            raw.extend(data)
        elif isinstance(data, dict):
            for k in ("items", "sites", "data"):
                if k in data and isinstance(data[k], list):
                    raw.extend(data[k])
                    break
    seen_ids = set()
    out = []
    for item in raw:
        raw_id = str(item.get("id", "")).strip()
        if raw_id == "7-1944-5-331":
            # Known upstream duplicate of 7-1991-5-330 (八宝山革命公墓)
            continue
        if raw_id in seen_ids:
            continue
        seen_ids.add(raw_id)
        batch_num = int(item.get("batch", 0))
        batch_label = BATCH_ZH.get(batch_num, f"第{batch_num}批")
        cat_label = GUOBAO_CAT_ZH.get(item.get("category", ""), "其他")
        prov = (item.get("province") or "").strip()
        city = (item.get("city") or "").strip()
        district = (item.get("district") or "").strip()
        loc_parts = []
        for p in (prov, city, district):
            if p and p not in loc_parts:
                loc_parts.append(p)
        era = (item.get("era") or "").strip()
        rec = {
            "id": f"gb:{raw_id}",
            "name": item["name"].strip(),
            "subName": raw_id,
            "group1": prov or "其他",
            "group2": cat_label,
            "group3": batch_label,
            "location": " · ".join(loc_parts),
            "eraOrYear": era,
            "batch": batch_label,
        }
        out.append(rec)

    # Sort by batch asc, then id asc
    out.sort(key=lambda x: (list(BATCH_ZH.values()).index(x["batch"]) if x["batch"] in BATCH_ZH.values() else 99, x["subName"]))
    path = os.path.join(OUT_DIR, "guobao.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"guobao.json: {len(out)} items, {os.path.getsize(path)/1024:.1f} KB")


def build_world_heritage():
    raw = json.load(open(os.path.join(RAW_DIR, "unesco_official.json"), encoding="utf-8"))
    out = []
    unmapped = set()
    for item in raw:
        id_no = str(item["id_no"]).strip()
        name_zh = (item.get("name_zh") or "").strip()
        name_en = (item.get("name_en") or "").strip()
        primary_name = name_zh or name_en
        sub_name = name_en if name_zh else ""

        states_en = item.get("states_names") or []
        states_zh = []
        for s in states_en:
            zh = COUNTRY_ZH.get(s)
            if not zh:
                unmapped.add(s)
                zh = s
            states_zh.append(zh)

        # Primary country facet: if China is among transboundary countries, put China first!
        if "中国" in states_zh:
            primary_country = "中国"
        elif states_zh:
            primary_country = states_zh[0]
        else:
            primary_country = "其他"

        cat_zh = WHC_CAT_ZH.get(item.get("category", ""), item.get("category", "其他"))
        reg_zh = REGION_ZH.get(item.get("region", ""), item.get("region", "其他"))
        year = str(item.get("date_inscribed") or "").strip()
        desc = strip_html(item.get("short_description_zh") or item.get("short_description_en") or "")
        if len(desc) > 220:
            desc = desc[:218].rstrip("，。；、 ") + "…"

        tags = []
        if str(item.get("danger", "")).lower() == "true":
            tags.append("濒危遗产")
        if str(item.get("transboundary", "")).lower() == "true" or len(states_zh) > 1:
            tags.append("跨国遗产")
        criteria = (item.get("criteria_txt") or "").strip()
        if criteria:
            tags.append(f"标准 {criteria}")

        rec = {
            "id": f"whc:{id_no}",
            "name": primary_name,
            "subName": sub_name,
            "group1": primary_country,
            "group2": cat_zh,
            "group3": reg_zh,
            "location": " / ".join(states_zh),
            "eraOrYear": f"{year}年列入" if year else "",
            "desc": desc,
        }
        if tags:
            rec["tags"] = tags
        # Keep English country names searchable
        en_search = " ".join(states_en)
        if en_search:
            rec["searchText"] = en_search
        out.append(rec)

    if unmapped:
        print("WARNING unmapped countries:", unmapped)

    # Sort: China first (newest to oldest or oldest to newest -> oldest to newest feels iconic: 1987长城/故宫...), then by year asc, id asc
    out.sort(key=lambda x: (0 if x["group1"] == "中国" else 1, x["group1"], x["eraOrYear"], x["name"]))
    path = os.path.join(OUT_DIR, "world-heritage.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"world-heritage.json: {len(out)} items, {os.path.getsize(path)/1024:.1f} KB")


if __name__ == "__main__":
    build_forbidden_195()
    build_guobao()
    build_world_heritage()
