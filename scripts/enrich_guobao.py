#!/usr/bin/env python3
"""
Rebuilds public/data/guobao.json strictly according to the official State Council Batches 1-8 catalog:
- Removes the 50 standalone 8-0000-* merged items so total = exact official 5,058 units
- Extracts ALL 238 official State Council merged/extension projects across Batches 4, 5, 6, 7, 8
  plus official sub-item/remark notes from Batches 1-8 Wikipedia/State Council tables
- Enriches every parent item's `desc` with its complete sub-items and merged/extension items
- Adds sub-item & merged-item names to `searchText` for instant lookup
- Outputs /tmp/heritage_geo/guobao_extra_locs.json for multi-location map region tagging
"""
import glob
import json
import re
import opencc

cc = opencc.OpenCC("t2s")


def clean_wiki(text: str) -> str:
    if not text:
        return ""
    s = text
    # Remove refs, NoteTag, File/Image links, HTML comments
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = re.sub(r"<ref[^>]*/\s*>", "", s)
    s = re.sub(r"\{\{(?:R|NoteTag|efn|refn|sfn|cite)[^}]*\}\}", "", s, flags=re.I)
    s = re.sub(r"\[\[(?:File|Image|文件|图像):[^\]]*\]\]", "", s, flags=re.I)
    # Replace [[target|display]] -> display, [[target]] -> target
    s = re.sub(r"\[\[[^|\]]+\|([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[\[([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"<br\s*/?>", "；", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"'{2,}", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    s = cc.convert(s).replace("臺", "台")
    return s


def extract_wikitable_rows(section_text: str) -> list[list[str]]:
    rows: list[list[str]] = []
    # Find all {| ... |} blocks
    for tbl in re.findall(r"\{\|(.*?)\|\}", section_text, flags=re.S):
        raw_rows = re.split(r"\n\|-[^\n]*\n", tbl)
        for rr in raw_rows:
            # Skip header rows starting with !
            lines = [l.strip() for l in rr.splitlines() if l.strip()]
            if not lines or lines[0].startswith("!") or lines[0].startswith("class="):
                continue
            cells: list[str] = []
            for l in lines:
                if l.startswith("!"):
                    continue
                if l.startswith("|"):
                    l = l[1:]
                    for part in l.split("||"):
                        # Strip cell style attributes like style="..." |
                        part = re.sub(r'^[^|]*style\s*=[^|]*\|', "", part).strip()
                        part = re.sub(r'^[^|]*rowspan\s*=[^|]*\|', "", part).strip()
                        part = re.sub(r'^[^|]*colspan\s*=[^|]*\|', "", part).strip()
                        part = re.sub(r'^[^|]*align\s*=[^|]*\|', "", part).strip()
                        cells.append(clean_wiki(part))
                elif cells:
                    cells[-1] = (cells[-1] + " " + clean_wiki(l)).strip()
            if cells:
                rows.append(cells)
    return rows


def extract_target_name(note: str) -> tuple[str, str]:
    """Extract parent unit name and optional batch hint from a merge note like '归入第四批全国重点文物保护单位青岛德国建筑'."""
    batch_hint = ""
    bm = re.search(r"第([一二三四五六七八])批", note)
    if bm:
        batch_hint = f"第{bm.group(1)}批"

    # Match patterns: 归入/并入 ... 全国重点文物保护单位 X  OR  与 ... 合并
    patterns = [
        r"(?:归入|并入)(?:第[一二三四五六七八]批)?(?:全国重点文物保护单位)?([^，。；\s（(]+(?:[（(][^）)]+[）)])?)",
        r"与(?:第[一二三四五六七八]批)?(?:全国重点文物保护单位)?([^，。；\s]+)合并",
    ]
    for pat in patterns:
        m = re.search(pat, note)
        if m:
            cand = m.group(1).strip("“”\"'《》[] ")
            # Clean trailing "合并" or "，名称：..."
            cand = re.sub(r"(?:合并|项目)$", "", cand).strip()
            return cand, batch_hint
    return "", batch_hint


def parse_all_merged_items() -> list[dict]:
    merged: list[dict] = []

    # 1. Batch 4: 12 merged items listed under '归入'
    b4 = open("/tmp/heritage_geo/guobao_wiki/batch4.wiki", encoding="utf-8").read()
    m4 = re.search(r"以下12处归入.*?(?:\n==|\Z)", b4, flags=re.S)
    if m4:
        for row in extract_wikitable_rows(m4.group(0)):
            if len(row) < 4:
                continue
            name_cell = row[1]
            # format: 镇朔楼（归入清远楼）
            pm = re.match(r"^(.*?)[（(](?:归入|并入)(.*?)[）)]$", name_cell)
            if pm:
                sub_name = pm.group(1).strip()
                target = pm.group(2).strip()
            else:
                sub_name = name_cell
                target = ""
            # Row has [seq, name, img, era, addr]
            era = row[3] if len(row) >= 5 else row[2]
            addr = row[4] if len(row) >= 5 else row[3]
            merged.append(
                {
                    "mergeBatch": "第四批",
                    "name": sub_name,
                    "era": era,
                    "addr": addr,
                    "note": f"归入{target}",
                    "target": target,
                    "targetBatch": "",
                }
            )

    # 2. Batch 5: 23 merged items
    b5 = open("/tmp/heritage_geo/guobao_wiki/batch5.wiki", encoding="utf-8").read()
    m5 = re.search(r"==\s*与现有全国重点文物保护单位合并项目.*?==(.*?)(?:\n==[^=]|\Z)", b5, flags=re.S)
    if m5:
        for row in extract_wikitable_rows(m5.group(1)):
            # [seq, name, img, era, addr, note]
            if len(row) < 5:
                continue
            name = row[1]
            era = row[3] if len(row) >= 6 else row[2]
            addr = row[4] if len(row) >= 6 else row[3]
            note = row[5] if len(row) >= 6 else row[4]
            target, tbatch = extract_target_name(note)
            merged.append(
                {
                    "mergeBatch": "第五批",
                    "name": name,
                    "era": era,
                    "addr": addr,
                    "note": note,
                    "target": target,
                    "targetBatch": tbatch,
                }
            )

    # 3. Batch 6: 106 merged items
    b6 = open("/tmp/heritage_geo/guobao_wiki/batch6.wiki", encoding="utf-8").read()
    m6 = re.search(r"==\s*与现有全国重点文物保护单位合并的项目\s*==(.*?)(?:\n==[^=]|\Z)", b6, flags=re.S)
    if m6:
        for row in extract_wikitable_rows(m6.group(1)):
            # [seq, name, era, addr, note]
            if len(row) < 5:
                continue
            name, era, addr, note = row[1], row[2], row[3], row[4]
            target, tbatch = extract_target_name(note)
            merged.append(
                {
                    "mergeBatch": "第六批",
                    "name": name,
                    "era": era,
                    "addr": addr,
                    "note": note,
                    "target": target,
                    "targetBatch": tbatch,
                }
            )

    # 4. Batch 7: 47 merged items across cat 1..5
    for idx in range(1, 7):
        b7 = open(f"/tmp/heritage_geo/guobao_wiki/batch7_cat{idx}.wiki", encoding="utf-8").read()
        m7 = re.search(r"==\s*合并\s*==(.*?)(?:\n==[^=]|\Z)", b7, flags=re.S)
        if not m7:
            continue
        for row in extract_wikitable_rows(m7.group(1)):
            # [seq, code, name, era, addr, note]
            if len(row) < 6:
                continue
            name, era, addr, note = row[2], row[3], row[4], row[5]
            target, tbatch = extract_target_name(note)
            merged.append(
                {
                    "mergeBatch": "第七批",
                    "name": name,
                    "era": era,
                    "addr": addr,
                    "note": note,
                    "target": target,
                    "targetBatch": tbatch,
                }
            )

    # 5. Batch 8: 50 merged items
    b8 = open("/tmp/heritage_geo/guobao_wiki/batch8.wiki", encoding="utf-8").read()
    m8 = re.search(r"==\s*合并项目\s*==(.*?)(?:\n==[^=]|\Z)", b8, flags=re.S)
    if m8:
        for row in extract_wikitable_rows(m8.group(1)):
            # [seq, code, name, era, addr, note]
            if len(row) < 6:
                continue
            name, era, addr, note = row[2], row[3], row[4], row[5]
            target, tbatch = extract_target_name(note)
            merged.append(
                {
                    "mergeBatch": "第八批",
                    "name": name,
                    "era": era,
                    "addr": addr,
                    "note": note,
                    "target": target,
                    "targetBatch": tbatch,
                }
            )

    return merged


def parse_wiki_subitem_notes() -> dict[str, str]:
    """Extract sub-item / remark notes from Batches 1-5 and 8 main tables keyed by unit name or catalog code."""
    notes_by_key: dict[str, str] = {}
    files = sorted(glob.glob("/tmp/heritage_geo/guobao_wiki/batch*.wiki"))
    for fn in files:
        txt = open(fn, encoding="utf-8").read()
        # Exclude merged section so we only read main standalone unit tables
        main_txt = re.split(r"\n==\s*(?:与现有全国重点文物保护单位合并|合并项目|合并\s*==)", txt)[0]
        for row in extract_wikitable_rows(main_txt):
            if len(row) < 5:
                continue
            # Identify catalog code cell like 1-0001-5-001 or 4-0206-5-008
            code = ""
            name = ""
            note = ""
            for ci, cell in enumerate(row[:3]):
                if re.match(r"^[1-8]-\d{4}-\d-\d{3}$", cell):
                    code = cell
                    if ci + 1 < len(row):
                        name = row[ci + 1]
                    break
            # Last cell might be a remark/note if row has >= 6 cols and doesn't look like an address
            if len(row) >= 6:
                cand_note = row[-1]
                if cand_note and any(
                    k in cand_note
                    for k in ("包括", "含", "原名", "更名", "归入", "并入", "附属", "子项", "又名", "现名", "已")
                ):
                    note = cand_note
            # Also check inline parenthetical sub-items in name (e.g. "（含……）" / "（包括……）")
            if name:
                im = re.search(r"[（(]((?:含|包括|附)[^）)]+)[）)]", name)
                if im:
                    sub = im.group(1)
                    note = f"{sub}；{note}" if note and sub not in note else (note or sub)
            if note:
                if code:
                    notes_by_key[f"gb:{code}"] = note
                if name:
                    clean_n = re.sub(r"[（(][^）)]+[）)]", "", name).strip()
                    notes_by_key.setdefault(clean_n, note)
    return notes_by_key


# Explicit parent-name alias overrides where State Council merge notice used abbreviated or renamed parent title
PARENT_TARGET_ALIASES = {
    "清远楼": "宣化古城",
    "丸都山城": "丸都山故城",
    "湖田窑遗址": "湖田古瓷窑址",
    "辽陵": "辽陵及奉陵邑",
    "雅尔湖故城": "交河故城",
    "古荥冶铁遗址": "荥阳故城",
    "驼山石窟": "驼山石窟",
    "屈斗宫德化窑": "屈斗宫德化窑遗址",
    "秦代造船遗址、南越国宫署遗址及南越文王墓": "秦代造船遗址及南越国宫署遗址及南越文王墓",
    "兴城古城墙": "兴城城墙",
    "福建土楼": "二宜楼",
    "福建土楼（扩展项目）": "二宜楼",
    "明中都皇故城皇陵石刻": "明中都皇故城及皇陵石刻",
    "广元千佛岩摩崖造像": "广元千佛崖摩崖造像",
    "库木吐拉千佛洞": "库木吐喇千佛洞",
    "大生纱厂": "南通博物苑",
    "侵华日军第七三一部队旧址": "侵华日军第七三一部队旧址",
    "房山云居寺塔及石经": "房山云居寺塔及石经",
    "青岛德国建筑": "青岛德国建筑",
    "牡丹江边墙": "牡丹江边墙",
    "长城": "长城",
    "大运河": "大运河",
    "秦直道遗址": "秦直道遗址",
    "茶马古道": "茶马古道",
    "蜀道": "蜀道",
    "万里茶道": "万里茶道",
    "明清皇家陵寝": "明十三陵",
    "八路军总司令部旧址": "八路军总司令部旧址",
    "红军长征突破湘江烈士纪念碑园": "湘江战役旧址",
    "中国共产党第一次全国代表大会会址": "中国共产党第一次全国代表大会会址",
    "中共“一大”会址": "中国共产党第一次全国代表大会会址",
    "韶山冲毛主席旧居": "韶山冲毛主席旧居",
    "秋收起义文家市会师旧址": "秋收起义文家市会师旧址",
    "汉魏洛阳故城": "汉魏洛阳故城",
    "隋唐洛阳城遗址": "隋唐洛阳城遗址",
    "殷墟": "殷墟",
    "郑韩故城": "郑韩故城",
    "曲阜鲁国故城": "曲阜鲁国故城",
    "齐国故城": "临淄齐国故城",
    "燕下都遗址": "燕下都遗址",
    "三江平原汉魏时期遗址": "三江平原汉魏时期遗址",
    "上林湖越窑遗址": "上林湖越窑遗址",
    "龙泉大窑枫洞岩窑址": "大窑龙泉窑遗址",
    "大窑龙泉窑遗址": "大窑龙泉窑遗址",
    "繁昌窑遗址": "繁昌窑遗址",
    "龙虎山古建筑群": "仙水岩崖墓群",
    "魏长城遗址": "魏长城遗址",
    "齐长城遗址": "齐长城遗址",
    "战国秦长城遗址": "秦长城遗址",
    "赵长城遗址": "赵长城遗址",
}

# Detailed official constituent sub-items for notable multi-component Guobao monuments
CURATED_SUBITEMS = {
    "gb:4-0206-5-008": (
        "第四批原项含2处：青岛德国总督府旧址、青岛德国总督楼旧址（迎宾馆）；"
        "第六批合并「青岛德国建筑群」23处：德国警察署旧址、胶州帝国法院旧址、欧人监狱旧址、俾斯麦兵营旧址、"
        "伊尔蒂斯兵营旧址、青岛山炮台遗址、游内山灯塔、小青岛灯塔、胶澳海关旧址、观象台办公楼、德国领事馆旧址、"
        "德华银行旧址、山东路矿公司旧址、德华高等学堂旧址、基督教堂、天主教堂（圣弥爱尔大教堂）、海滨旅馆旧址、"
        "德国第二海军营部大楼旧址、青岛国际俱乐部旧址、侯爵饭店旧址、路德公寓旧址、医药商店旧址、水师饭店旧址；"
        "第八批合并1处：德国海军军官俱乐部旧址（1909年，市南区莱阳路8号）。共26处德式历史建筑。"
    ),
    "gb:4-0172-3-094": (
        "第四批公布原名为「二宜楼」（华安县），第五批合并永定、南靖、平和土楼并定名「福建土楼」，"
        "第六批、第七批继续扩展合并多处华安、南靖、永定土楼群（含大地土楼群、田螺坑土楼群、河坑土楼群、"
        "洪坑土楼群、高北土楼群、初溪土楼群、振福楼、衍香楼、怀远楼、和贵楼等）。"
    ),
    "gb:6-0810-3-513": (
        "第六批公布「京杭大运河」，第七批合并「浙东运河」与「隋唐大运河」并统称「大运河」，"
        "涵盖北京、天津、河北、山东、河南、安徽、江苏、浙江8省市数十处河道、水工枢纽、古闸与码头遗址。"
    ),
}


def main() -> None:
    with open("public/data/guobao.json", "r", encoding="utf-8") as f:
        raw_items = json.load(f)

    # 1. Remove any standalone 8-0000-* merged items -> exact official 5,058 units
    standalone = [x for x in raw_items if not x["id"].startswith("gb:8-0000-")]
    removed = len(raw_items) - len(standalone)
    print(f"Guobao standalone count: {len(standalone)} (removed {removed} standalone 8-0000-* merged rows)")

    # Build fast parent lookup indices
    by_exact: dict[str, list[dict]] = {}
    by_norm: dict[str, list[dict]] = {}

    def norm_name(s: str) -> str:
        s = cc.convert(s or "").replace("臺", "台")
        s = re.sub(r"[（(][^）)]+[）)]", "", s)
        s = re.sub(r"[\s·•\-—―、，,：:「」『』“”\"'《》]", "", s)
        return s.strip()

    for it in standalone:
        n = cc.convert(it["name"]).replace("臺", "台")
        it["name"] = n
        by_exact.setdefault(n, []).append(it)
        by_norm.setdefault(norm_name(n), []).append(it)

    merged_list = parse_all_merged_items()
    print(f"Parsed {len(merged_list)} official merged/extension entries across Batches 4-8")

    def find_parent(entry: dict) -> dict | None:
        raw_t = entry["target"]
        t = PARENT_TARGET_ALIASES.get(raw_t, raw_t)
        tbatch = entry["targetBatch"]
        addr = entry["addr"]

        def pick_best(cands: list[dict]) -> dict | None:
            if not cands:
                return None
            if len(cands) == 1:
                return cands[0]
            if tbatch:
                bmatch = [c for c in cands if c.get("batch") == tbatch]
                if len(bmatch) == 1:
                    return bmatch[0]
                if bmatch:
                    cands = bmatch
            for c in cands:
                prov_short = (c.get("group1") or "")[:2]
                if prov_short and prov_short in addr:
                    return c
            return cands[0]

        for key in (t, raw_t):
            if not key:
                continue
            hit = pick_best(by_exact.get(key, []))
            if hit:
                return hit
            hit = pick_best(by_norm.get(norm_name(key), []))
            if hit:
                return hit

        nt = norm_name(t)
        if len(nt) >= 2:
            sub_cands = []
            for it in standalone:
                ni = norm_name(it["name"])
                if nt in ni or (len(ni) >= 3 and ni in nt):
                    sub_cands.append(it)
            hit = pick_best(sub_cands)
            if hit:
                return hit

        nm = re.search(r"名称[：:]\s*([^\s，。；]+)", entry["note"])
        if nm:
            new_title = nm.group(1)
            hit = pick_best(by_norm.get(norm_name(new_title), []))
            if hit:
                return hit

        mn = norm_name(entry["name"])
        if len(mn) >= 2:
            hit = pick_best(by_norm.get(mn, []))
            if hit:
                return hit
            sub_cands = [
                it
                for it in standalone
                if mn in norm_name(it["name"]) or (len(norm_name(it["name"])) >= 3 and norm_name(it["name"]) in mn)
            ]
            hit = pick_best(sub_cands)
            if hit:
                return hit

        return None

    merged_by_parent_id: dict[str, list[dict]] = {}
    unmatched = []
    for entry in merged_list:
        parent = find_parent(entry)
        if parent:
            merged_by_parent_id.setdefault(parent["id"], []).append(entry)
        else:
            unmatched.append(entry)

    print(f"Matched merged items: {len(merged_list) - len(unmatched)}/{len(merged_list)}, unmatched: {len(unmatched)}")
    for u in unmatched[:25]:
        print("  UNMATCHED:", u["mergeBatch"], "|", u["name"], "| target:", u["target"], "| note:", u["note"][:80])

    wiki_notes = parse_wiki_subitem_notes()
    print(f"Extracted {len(wiki_notes)} official sub-item/remark notes from Batches 1-8 tables")

    extra_locs_by_id: dict[str, list[str]] = {}
    enriched_merged_parents = 0
    enriched_subnote_parents = 0

    for item in standalone:
        code = item["id"].replace("gb:", "")
        batch = item.get("batch") or item.get("group3") or ""
        cat = item.get("group2") or ""
        era = item.get("eraOrYear") or ""
        loc = item.get("location") or item.get("group1") or ""

        parts = [f"{batch}全国重点文物保护单位（编号 {code}），类别为{cat}，时代为{era}，位于{loc}。"]
        extra_search: list[str] = []

        # Curated rich sub-items take priority, else official Wikipedia Batches 1-8 remark note
        clean_n = re.sub(r"[（(][^）)]+[）)]", "", item["name"]).strip()
        sub_note = CURATED_SUBITEMS.get(item["id"]) or wiki_notes.get(item["id"]) or wiki_notes.get(clean_n)
        if sub_note:
            parts.append(f"【包含子项与官方说明】{sub_note}")
            extra_search.append(sub_note)
            enriched_subnote_parents += 1

        # Merged / extension items across Batches 4-8
        m_entries = merged_by_parent_id.get(item["id"], [])
        if m_entries:
            enriched_merged_parents += 1
            seen_m = set()
            lines = []
            extra_locs = []
            for me in m_entries:
                key = (me["mergeBatch"], me["name"])
                if key in seen_m:
                    continue
                seen_m.add(key)
                meta_bits = [b for b in (me["era"], me["addr"]) if b]
                meta_str = f"（{'，'.join(meta_bits)}）" if meta_bits else ""
                lines.append(f"• {me['mergeBatch']}合并：{me['name']}{meta_str}")
                extra_search.append(me["name"])
                if me["addr"]:
                    extra_search.append(me["addr"])
                    extra_locs.append(me["addr"])
            parts.append("【历次合并/扩展项目】\n" + "\n".join(lines))
            if extra_locs:
                extra_locs_by_id[item["id"]] = extra_locs

        if extra_search:
            item["searchText"] = " ".join(dict.fromkeys(extra_search))
        else:
            item.pop("searchText", None)

        item["desc"] = "\n".join(parts)

    with open("public/data/guobao.json", "w", encoding="utf-8") as f:
        json.dump(standalone, f, ensure_ascii=False, separators=(",", ":"))
    with open("/tmp/heritage_geo/guobao_extra_locs.json", "w", encoding="utf-8") as f:
        json.dump(extra_locs_by_id, f, ensure_ascii=False, indent=2)

    print(
        f"Saved {len(standalone)} Guobao items -> {enriched_merged_parents} parents enriched with merged/extension items, {enriched_subnote_parents} with official sub-item notes."
    )
    qd = next((x for x in standalone if x["name"] == "青岛德国建筑"), None)
    if qd:
        print("SPOT CHECK 青岛德国建筑:\n" + qd["desc"])


if __name__ == "__main__":
    main()
