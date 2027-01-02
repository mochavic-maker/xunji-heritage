#!/usr/bin/env python3
"""
Enriches public/data/world-heritage.json (all 1,273 UNESCO sites) with complete Chinese sub-items
and extension history (`【包含子项/构成要素】` & `【扩展记录】`) while keeping 100% Simplified Chinese text:
- Uses official UNESCO `components_list` & `secondary_dates` from unesco_official.json
- Uses Wikidata P757 Chinese labels for international sub-components
- Uses complete authoritative Chinese sub-item & extension lists for all Chinese serial/extended sites
- Appends Chinese sub-item names to `searchText` for instant lookup
"""
import json
import re
import opencc

cc = opencc.OpenCC("t2s")
HAS_CJK = re.compile(r"[\u4e00-\u9fff]")

# Complete authoritative Chinese sub-item & extension records for China's serial/extended UNESCO sites
CHINA_WHC_SUBITEMS = {
    "438": (
        "【包含子项/构成】核心展示段落包括：北京八达岭长城、河北秦皇岛山海关、甘肃嘉峪关，及跨越北京、天津、河北、山西、内蒙古、辽宁、吉林、黑龙江、山东、河南、陕西、甘肃、青海、宁夏、新疆15省区市的历代长城墙体、关隘与烽燧遗存。"
    ),
    "439": (
        "【包含子项与扩展记录】1987年首次列入：北京故宫（紫禁城，北京市东城区）；2004年扩展列入：沈阳故宫（辽宁省沈阳市）。"
    ),
    "441": (
        "【包含子项/构成】包括秦始皇陵封土及陵园核心区、秦兵马俑一/二/三号陪葬坑及铜车马陪葬坑等。"
    ),
    "705": (
        "【包含子项/构成】共包含武当山45处古建筑遗存，主要有太和宫（含金殿）、紫霄宫、南岩宫、遇真宫、玉虚宫遗址、复真观（太子坡）、净乐宫遗迹、玄岳门（治世玄岳牌坊）、五龙宫遗址、磨针井、回龙观等。"
    ),
    "707": (
        "【包含子项与扩展记录】1994年首次列入：布达拉宫；2000年扩展列入：大昭寺；2001年扩展列入：罗布林卡（均位于西藏自治区拉萨市）。"
    ),
    "779": (
        "【包含子项/构成】包括峨眉山风景区（含万年寺、报国寺、伏虎寺、金顶及生态区）与乐山大佛（凌云寺大佛及麻浩崖墓等）2大核心片区。"
    ),
    "811": (
        "【包含子项/构成】包括大研古城（含木府、四方街）、束河古镇、白沙古镇（含白沙壁画）及黑龙潭等片区。"
    ),
    "812": (
        "【包含子项/构成】包括平遥古城（城墙、日昇昌票号、县衙、文庙、城隍庙等）、双林寺、镇国寺共3处核心子项。"
    ),
    "813": (
        "【包含子项与扩展记录】1997年首批列入4处：拙政园、留园、网师园、环秀山庄；2000年扩展列入5处：沧浪亭、狮子林、艺圃、耦园、退思园（共9座古典园林）。"
    ),
    "911": (
        "【包含子项/构成】包括武夷山自然保护区与九曲溪生态保护区、武夷山风景名胜区（含悬棺遗存与朱熹紫阳书院遗址）及城村汉城（闽越王城）遗址。"
    ),
    "912": (
        "【包含子项/构成】共5处石刻区：宝顶山石刻、北山石刻、南山石刻、石门山石刻、石篆山石刻。"
    ),
    "1002": (
        "【包含子项/构成】包括安徽省黟县西递村、宏村2处徽派古村落。"
    ),
    "1004": (
        "【包含子项与扩展记录】2000年首批列入：湖北钟祥明显陵、河北遵化清东陵、河北易县清西陵；2003年扩展列入：北京昌平明十三陵、江苏南京明孝陵（含常遇春墓、仇成墓、吴良墓、吴桢墓、徐达墓、李文忠墓等功臣墓）；2004年扩展列入：辽宁盛京三陵（新宾清永陵、沈阳清福陵、沈阳清昭陵）。共14处构成片区。"
    ),
    "1110": (
        "【包含子项/构成】由22座历史建筑和8个广场前地组成，串联妈阁庙、港务局大楼、亚婆井前地、郑家大屋、圣老楞佐教堂、圣若瑟修院及圣堂、岗顶剧院、何东图书馆、圣奥斯定教堂、民政总署大楼、议事亭前地、三街会馆、仁慈堂大楼、大堂、卢家大屋、玫瑰堂、大三巴牌坊、哪吒庙、旧城墙遗址、大炮台、圣安多尼教堂、东方基金会会址、基督教坟场及东望洋炮台（含灯塔及圣母雪地殿圣堂）。"
    ),
    "1112": (
        "【包含子项/构成】共4处核心片区：三门里迎龙楼、自力村碉楼群与方氏灯楼、马降龙村落群、锦江里瑞石楼与碉楼群。"
    ),
    "1113": (
        "【包含子项/构成】共包含10处片区、46座土楼：永定初溪土楼群、洪坑土楼群、高北土楼群、衍香楼、振福楼；南靖田螺坑土楼群、河坑土楼群、怀远楼、和贵楼；华安大地土楼群（含二宜楼）。"
    ),
    "1114": (
        "【包含子项/构成】包括殷墟宫殿宗庙遗址区（小屯村）与殷墟王陵遗址区（侯家庄、武官村）2大核心片区。"
    ),
    "1135": (
        "【包含子项/构成】共5处片区：辽宁桓仁五女山山城；吉林集安国内城、丸都山城、王陵（含太王陵、将军坟及好太王碑）与贵族墓葬（含洞沟古墓群、禹山墓地等）。"
    ),
    "1248": (
        "【包含子项与扩展记录】2007年一期列入3处：云南石林喀斯特、贵州荔波喀斯特、重庆武隆喀斯特；2014年二期扩展列入4处：广西桂林喀斯特、贵州施秉喀斯特、重庆金佛山喀斯特、广西环江喀斯特（共7大喀斯特片区、12处提名地）。"
    ),
    "1279": (
        "【包含子项/构成】包括台怀寺庙建筑群（显通寺、塔院寺、菩萨顶、殊像寺、罗睺寺等）与佛光寺片区2大核心区。"
    ),
    "1305": (
        "【包含子项/构成】共8处11项历史建筑：太室阙和中岳庙、少室阙、启母阙、嵩岳寺塔、少林寺建筑群（常住院、初祖庵、塔林）、会善寺、嵩阳书院、观星台。"
    ),
    "1335": (
        "【包含子项/构成】由中国南方6大丹霞地貌提名地（9个子片区）组成：贵州赤水、福建泰宁、湖南崀山、广东丹霞山、江西龙虎山（含龟峰）、浙江江郎山。"
    ),
    "1414": (
        "【包含子项/构成】共4大核心片区：托木尔峰片区、喀拉峻—库尔德宁片区、巴音布鲁克片区、博格达（天池）片区。"
    ),
    "1442": (
        "【包含子项/构成】中哈吉三国联合申报，共33处遗产点。中国境内22处：汉长安城未央宫遗址、唐长安城大明宫遗址、大雁塔、小雁塔、兴教寺塔、彬县大佛寺石窟、张骞墓（陕西）；汉魏洛阳故城、隋唐洛阳城定鼎门遗址、龙门石窟周边之新安汉函谷关遗址、崤函古道石壕段遗址（河南）；炳灵寺石窟、麦积山石窟、玉门关遗址、悬泉置遗址、锁阳城遗址（甘肃）；高昌故城、交河故城、北庭故城遗址、克孜尔尕哈烽燧、克孜尔石窟、苏巴什佛寺遗址（新疆）。哈萨克斯坦8处、吉尔吉斯斯坦3处（碎叶城、新城、八剌沙衮城）。"
    ),
    "1443": (
        "【包含子项/构成】涵盖京杭大运河、隋唐大运河、浙东运河共27段河道与58处遗产点（31个遗产区），横跨北京（通惠河北京旧城段、玉河故道、什刹海、澄清上闸/中闸、通州段）、天津（南运河与北运河三岔口段）、河北（沧州—衡水—邢台段、连镇谢家坝、华家口夯土险工）、山东（临清运河钞关、阳谷阿城下闸/上闸、南旺枢纽、台儿庄段等）、河南（洛阳含嘉仓与回洛仓遗址、郑州通济渠段、商丘南关码头、滑县道口与浚县黎阳仓）、安徽（淮北柳孜遗址、宿州通济渠段）、江苏（清口枢纽、洪泽湖大堤、扬州瘦西湖与个园/盐商宅第、镇江、常州、无锡清名桥、苏州山塘与平江历史街区等）、浙江（湖州南浔、嘉兴长安闸、杭州拱宸桥与广济桥、绍兴古纤道、宁波三江口与庆安会馆等）。"
    ),
    "1474": (
        "【包含子项/构成】共3处土司遗址：湖南永顺老司城遗址、湖北咸丰唐崖土司城址、贵州遵义海龙屯。"
    ),
    "1508": (
        "【包含子项/构成】共3处岩画遗产区：广西宁明花山岩画片区（第1区）、龙州岩画片区（第2区）、江州—扶绥岩画片区（第3区），涵盖38个岩画点。"
    ),
    "1509": (
        "【包含子项/构成】包括神农顶—巴东片区与老君山片区2大遗产区。"
    ),
    "1561": (
        "【包含子项/构成】共22处代表性古迹遗址：九日山祈风石刻、市舶司遗址、德济门遗址、天后宫、真武庙、南外宗正司遗址、泉州府文庙、开元寺、老君岩造像、清净寺、伊斯兰教圣墓、草庵摩尼光佛造像、磁灶窑址、德化窑址、安溪青阳下草埔冶铁遗址、洛阳桥、安平桥、顺济桥遗址、江口码头、石湖码头、六胜塔、万寿塔。"
    ),
    "1592": (
        "【包含子项/构成】共4大遗产区：瑶山遗址区、谷口高坝区、平原低坝—山前长堤区、城址区（含莫角山宫殿区、反山王陵、内外城垣）。"
    ),
    "1606": (
        "【包含子项与扩展记录】2019年一期列入2处：江苏盐城湿地珍禽国家级自然保护区南段及大丰麋鹿保护区、条子泥湿地区；2024年二期扩展列入5大核心区（共19个子片区）：上海崇明东滩、山东东营黄河口、河北沧州南大港、辽宁大连蛇岛—老铁山、辽宁丹东鸭绿江口候鸟栖息地。"
    ),
    "1714": (
        "【包含子项/构成】全长7.8公里，包含15处核心构成要素（跨越北京市东城区、西城区）：钟鼓楼、万宁桥、景山、故宫、端门、天安门、外金水桥、太庙、社稷坛、天安门广场及建筑群、正阳门、南段道路遗存、天坛、先农坛、永定门。"
    ),
    "1765": (
        "【包含子项/构成】涵盖景德镇御窑厂遗址、高岭瓷土矿遗址、湖田窑遗址、刘家下弄/落马桥等制瓷作坊与码头街区共5大核心遗产区。"
    ),
}


def norm_zh(s: str) -> str:
    return cc.convert(s or "").replace("臺", "台").strip()


def strip_previous_sections(desc: str) -> str:
    """Keep script idempotent by removing previously appended 【包含子项...】/【扩展记录】 blocks."""
    return re.split(r"\n【(?:包含子项|扩展记录)", desc or "")[0].strip()


def main() -> None:
    with open("public/data/world-heritage.json", "r", encoding="utf-8") as f:
        wh = json.load(f)
    with open("/tmp/heritage_raw/unesco_official.json", "r", encoding="utf-8") as f:
        raw = json.load(f)
    with open("/tmp/heritage_geo/wikidata_whc.json", "r", encoding="utf-8") as f:
        wd = json.load(f)

    raw_by_id = {str(r.get("id_no")): r for r in raw}

    # Map Wikidata sub-component refs (both exact and normalized without bis/ter) -> Simplified Chinese label
    wd_sub_by_ref: dict[str, str] = {}
    wd_subs_by_parent: dict[str, list[str]] = {}
    for r in wd:
        wid = r["whcId"]["value"].strip()
        lbl = r.get("itemLabelZhCn", r.get("itemLabelZh", {})).get("value", "")
        if not lbl or not HAS_CJK.search(lbl):
            continue
        zh = norm_zh(lbl)
        wd_sub_by_ref[wid] = zh
        norm_ref = re.sub(r"(bis|ter|quater)", "", wid)
        wd_sub_by_ref.setdefault(norm_ref, zh)
        m = re.match(r"^(\d+)(?:bis|ter|quater)?[-_](\d+[a-z]*)$", wid)
        if m:
            pid = m.group(1)
            lst = wd_subs_by_parent.setdefault(pid, [])
            if zh not in lst:
                lst.append(zh)

    curated_count = 0
    subitem_enriched = 0
    ext_enriched = 0

    for item in wh:
        wid = item["id"].replace("whc:", "")
        base_desc = strip_previous_sections(item.get("desc") or "")
        extra_blocks: list[str] = []
        extra_search_tokens: list[str] = []

        r = raw_by_id.get(wid) or {}
        di = str(r.get("date_inscribed") or "").strip()
        sd = str(r.get("secondary_dates") or "").strip()

        # Check extensions (secondary_dates containing years other than initial date_inscribed)
        ext_years: list[str] = []
        if sd and sd != di:
            yrs = [y.strip() for y in re.split(r"[,，;/\s]+", sd) if re.match(r"^\d{4}$", y.strip())]
            ext_years = [y for y in yrs if y != di]

        if wid in CHINA_WHC_SUBITEMS:
            curated_text = CHINA_WHC_SUBITEMS[wid]
            extra_blocks.append(curated_text)
            extra_search_tokens.append(curated_text)
            curated_count += 1
            subitem_enriched += 1
            if ext_years:
                ext_enriched += 1
        else:
            # 1) Extension years block if extended after initial inscription
            if ext_years:
                ext_str = "、".join(f"{y}年" for y in ext_years)
                extra_blocks.append(f"【扩展记录】{di}年首次列入，后于{ext_str}经联合国教科文组织批准扩展边界或增补子项。")
                ext_enriched += 1

            # 2) Serial components block
            cl_str = r.get("components_list")
            cl = []
            if cl_str:
                try:
                    cl = json.loads(cl_str) if isinstance(cl_str, str) else cl_str
                except Exception:
                    cl = []
            comp_count = len(cl) if isinstance(cl, list) and len(cl) > 0 else int(r.get("components_count") or 0)

            if comp_count > 1:
                zh_names: list[str] = []
                for c in cl:
                    ref = str(c.get("ref") or "").strip()
                    norm_ref = re.sub(r"(bis|ter|quater)", "", ref)
                    z = wd_sub_by_ref.get(ref) or wd_sub_by_ref.get(norm_ref)
                    if z and z not in zh_names:
                        zh_names.append(z)
                # Also merge any Wikidata P757 parent-matched Chinese sub-items
                for z in wd_subs_by_parent.get(wid, []):
                    if z not in zh_names:
                        zh_names.append(z)

                if zh_names:
                    # Show up to 24 Chinese sub-items cleanly (all if <= 24)
                    shown = "、".join(zh_names[:24])
                    tail = f"等共{comp_count}处构成子项" if len(zh_names) < comp_count or len(zh_names) > 24 else f"（共{comp_count}处构成子项）"
                    extra_blocks.append(f"【包含子项/构成】本遗产为系列遗产，包含{shown}{tail}。")
                    extra_search_tokens.extend(zh_names[:30])
                else:
                    loc = item.get("location") or item.get("group1") or ""
                    extra_blocks.append(f"【包含子项/构成】本遗产为系列世界遗产，由分布于{loc}的共{comp_count}处法定遗产构成片区/子项组成。")
                subitem_enriched += 1

        if extra_blocks:
            item["desc"] = (base_desc + "\n" + "\n".join(extra_blocks)).strip()
        else:
            item["desc"] = base_desc

        if extra_search_tokens:
            prev_st = item.get("searchText") or ""
            # Keep original searchText (country English name) + append Chinese sub-items cleanly without duplicating
            first_tok = prev_st.split(" | ")[0].strip() if prev_st else ""
            sub_str = " ".join(dict.fromkeys(extra_search_tokens))[:400]
            item["searchText"] = f"{first_tok} | {sub_str}" if first_tok else sub_str

    # Zero-English audit
    bad_names = [x for x in wh if not HAS_CJK.search(x.get("name") or "")]
    bad_descs = [x for x in wh if not HAS_CJK.search(x.get("desc") or "")]
    print(f"World Heritage enriched -> curated CN serial: {curated_count}, total with sub-items: {subitem_enriched}, with extensions: {ext_enriched}")
    print(f"Audit -> total: {len(wh)}, non-CN names: {len(bad_names)}, non-CN descs: {len(bad_descs)}")

    with open("public/data/world-heritage.json", "w", encoding="utf-8") as f:
        json.dump(wh, f, ensure_ascii=False, separators=(",", ":"))

    for wid in ("439", "1004", "1714", "688"):
        it = next(x for x in wh if x["id"] == f"whc:{wid}")
        print(f"--- SPOT CHECK {it['name']} ---\n{it['desc']}\n")


if __name__ == "__main__":
    main()
