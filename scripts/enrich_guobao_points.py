#!/usr/bin/env python3
"""
Enrich multi-point National Key Cultural Relics Units (全国重点文物保护单位) in
public/data/guobao.json with comprehensive constituent point lists (【遗产构成点位】)
extracted from:
  1. Curated authoritative official lists (for disambiguation / multi-page / missing-table landmarks)
  2. Rowspan-aware MediaWiki table parser across all 3,959 cached Guobao Wikipedia articles
  3. Structured section bullet/numbered list parser (子项目/构成/建筑列表/名录/分布/文物点)
  4. High-precision constituent-sentence extractor for remaining multi-point Guobao units

All extracted constituent point names are also appended to `searchText` so users can
search any sub-building or constituent site directly.
"""
import json
import os
import re
import opencc

GB_PATH = 'public/data/guobao.json'
CACHE_PATH = '/tmp/heritage_geo/guobao_articles.json'
N2T_PATH = '/tmp/heritage_geo/guobao_name_to_title.json'

cc = opencc.OpenCC('t2s')

def to_sc(s: str) -> str:
    if not s:
        return ''
    return cc.convert(s).replace('臺', '台').replace('𫖯', '頫').replace('姪', '侄').strip()

def clean_wiki(s: str) -> str:
    s = re.sub(r'<ref[^>]*>.*?</ref>', '', s, flags=re.S)
    s = re.sub(r'<ref[^/>]*/>', '', s)
    s = re.sub(r'<!--.*?-->', '', s, flags=re.S)
    s = re.sub(r'\[\[(?:File|Image|文件|檔案|图像|圖像):[^\]]+\]\]', '', s, flags=re.I)
    s = re.sub(r'\[\[([^\]|]+\|)?([^\]]+)\]\]', r'\2', s)
    # Handle nested templates lightly
    for _ in range(3):
        s = re.sub(r'\{\{[^{}]*\}\}', '', s)
    s = re.sub(r"'{2,}", '', s)
    s = re.sub(r'<br\s*/?>', '、', s, flags=re.I)
    s = re.sub(r'<[^>]+>', '', s)
    s = re.sub(r'\s+', ' ', s).strip(' 、，。；：|')
    return to_sc(s)

# Override Wikipedia page lookup for specific Guobao units whose list lives on a dedicated page
EXTRA_TITLE_MAP = {
    '青岛八大关近代建筑': '青岛八大关近代建筑列表',
    '东交民巷使馆建筑群': '东交民巷',
}

# Skip tables on single-monument articles whose wikitables list non-site data (cannon specs, 28 mansions statues, etc.)
SKIP_TABLE_NAMES = {
    '胡里山炮台',
    '玉皇庙',
    '南京南朝陵墓石刻',
    '丹阳南朝陵墓石刻',
    '明十三陵',
    '清东陵',
    '清西陵',
    '大连中山广场近代建筑群',
    '青岛德国建筑',
    '二宜楼',
    '大运河',
    '泰顺廊桥',
}

# Curated authoritative constituent point lists for disambiguated / high-profile complexes
CURATED_POINTS = {
    '东交民巷使馆建筑群': (
        '共包含14处近代使馆与洋行银行建筑（含第八批并入的圣米厄尔教堂）：淳亲王府（东长安街14号）、英国使馆旧址（东长安街14号）、'
        '日本使馆旧址（正义路1号）、横滨正金银行旧址（正义路4号）、意大利使馆旧址（台基厂大街1号）、国际俱乐部旧址（台基厂大街8号）、'
        '奥匈使馆旧址（台基厂头条6号）、法国兵营旧址（台基厂三条3号）、法国使馆旧址（东交民巷15号）、日本公使馆旧址（东交民巷21号）、'
        '东方汇理银行旧址（东交民巷34号）、花旗银行旧址（东交民巷36号）、比利时使馆旧址（崇文门西大街9号）、圣米厄尔教堂（东交民巷甲13号，第八批并入）。'
    ),
    '泰顺廊桥': (
        '第六批全国重点文物保护单位共包含15座代表性古廊桥：溪东桥（泗溪镇）、北涧桥（泗溪镇）、三条桥（洲岭乡）、仙居桥（仙稔乡）、'
        '文兴桥（筱村镇）、薛宅桥（三魁镇）、刘宅桥（三魁镇）、永庆桥（三魁镇）、毓文桥（洲岭乡）、普宾桥（雅阳镇）、'
        '文重桥（筱村镇）、南阳桥（罗阳镇）、霞光桥（百丈镇）、城水桥（雪溪乡）、池源桥（西旸镇）。'
    ),
    '明十三陵': (
        '共13座明代帝陵及附属建筑群：长陵（明成祖）、献陵（明仁宗）、景陵（明宣宗）、裕陵（明英宗）、茂陵（明宪宗）、'
        '泰陵（明孝宗）、康陵（明武宗）、永陵（明世宗）、昭陵（明穆宗）、定陵（明神宗）、庆陵（明光宗）、德陵（明熹宗）、'
        '思陵（明思宗），以及神道石牌坊、大红门、长陵神功圣德碑亭、石像生、龙凤门、七孔桥等附属建筑。'
    ),
    '清东陵': (
        '共15座陵寝（5座帝陵、4座皇后陵、5座妃园寝、1座公主园寝）：孝陵（顺治帝）、景陵（康熙帝）、裕陵（乾隆帝）、'
        '定陵（咸丰帝）、惠陵（同治帝）、昭西陵（孝庄文皇后）、孝东陵（孝惠章皇后）、定东陵（普祥峪慈安太后陵、菩陀峪慈禧太后陵）、'
        '景陵妃园寝、景陵双妃园寝、裕陵妃园寝、定陵妃园寝、惠陵妃园寝、端慧皇太子园寝等。'
    ),
    '清西陵': (
        '共14座陵寝（4座帝陵、3座皇后陵、3座妃园寝、4座王公公主园寝）：泰陵（雍正帝）、昌陵（嘉庆帝）、慕陵（道光帝）、'
        '崇陵（光绪帝）、泰东陵（孝圣宪皇后）、昌西陵（孝和睿皇后）、慕东陵（孝静成皇后）、泰陵妃园寝、昌陵妃园寝、崇陵妃园寝、'
        '怀王园寝、端王园寝、公主园寝、阿哥园寝等。'
    ),
    '南京南朝陵墓石刻': (
        '分布于南京市栖霞区、江宁区及句容等地，共十余处南朝帝王及王侯陵墓神道石刻：宋武帝刘裕初宁陵石刻（麒麟铺）、'
        '梁文帝萧顺之建陵附近及南京栖霞萧景墓石刻（辟邪、石柱）、萧宏墓石刻、萧憺墓石刻（含石碑）、萧绩墓石刻、'
        '萧秀墓石刻（双辟邪、双石柱、四石碑）、萧恢墓石刻、萧融墓石刻、萧伟墓石刻、萧映墓石刻、陈文帝陈蒨永宁陵石刻、'
        '陈武帝陈霸先万安陵石刻、失考墓石刻（狮子冲、方旗庙等）等。'
    ),
    '丹阳南朝陵墓石刻': (
        '分布于江苏省丹阳市胡桥、建山、荆林、陵口一带，共11处南朝齐、梁帝陵及王侯陵神道石刻：齐宣帝萧承之永安陵石刻、'
        '齐景帝萧道生修安陵石刻、齐武帝萧赜景安陵石刻、齐明帝萧鸾兴安陵石刻、齐废帝郁林王/海陵王墓石刻（金王陈、水经山等）、'
        '梁文帝萧顺之建陵石刻、梁武帝萧衍修陵石刻、梁简文帝萧纲庄陵石刻、陵口大石兽（萧梁陵墓神道入口天禄、麒麟）等。'
    ),
    '大连中山广场近代建筑群': (
        '环绕大连中山广场共10座代表性近代建筑：大连宾馆（原大和旅馆）、大连市人民政府办公楼（原大连民政署/警察署）、'
        '中国工商银行中山广场支行（原朝鲜银行大连支店）、中国银行辽宁省分行（原横滨正金银行大连支店）、'
        '交通银行大连分行（原东洋拓殖株式会社大连支店）、中国人民银行大连市中心支行（原大连市役所）、'
        '大连市邮政局（原关东递信局）、大连金融大厦旧址（原大清银行/中国银行旧址）、原英国领事馆旧址、原大连人民文化俱乐部旧址（大广场东侧）。'
    ),
    '鸡公山近代建筑群': (
        '分布于河南省信阳市鸡公山风景区，全国重点文物保护单位核心保护建筑涵盖清末至民国时期多国风格近代别墅与公建：'
        '美龄舞厅、颐庐（马歇尔公馆）、烟雨楼、姊妹楼、万国广场旧址、美国大楼（福德堂）、瑞典教堂旧址、挪威大楼、'
        '花旗楼（美国花旗银行别墅）、约翰教堂、博爱医院旧址、海关大楼旧址、德国邮局旧址、北岗及报晓峰周边多栋近代教会别墅等。'
    ),
    '鼓浪屿近代建筑群': (
        '涵盖第六批原项、第七批扩展项与第八批增补点共30余处代表性近代建筑：美国领事馆旧址、日本领事馆旧址（含警察署等3座）、'
        '英国领事公馆旧址、德国领事公馆旧址、汇丰银行公馆旧址、天主堂、三一堂、安献堂、八卦楼（原林鹤寿别墅）、'
        '番婆楼、海天堂构、黄荣远堂、林氏府（八角楼等）、菽庄花园、怡园（林语堂旧居）、杨家园、亦足山庄、金瓜楼、'
        '观彩楼、春草堂、容谷别墅、毓园、救世医院旧址、博爱医院旧址、圣教书局旧址、英华书院旧址、毓德女校旧址、'
        '厦门海关税务司公馆及理船厅公馆、大北电报局旧址、和记洋行仓库旧址、日光岩寺及延平公园摩崖等。'
    ),
}

BAD_HDR = re.compile(
    r'生产年代|口径|重量|体积|参数|规格|人口|气温|气候|降水|历任|院长|馆长|主编|书名|作者|奖项|票房|集数|演员|歌曲|'
    r'世系|在位|享年|公交|地铁|票价|时间表|轨道交通|路线|线路|里程|站名|车次'
)
NAME_HDR = re.compile(
    r'^(?:.*(?:名称|一般名称|建筑名称|文物名称|遗址名称|点位名称|旧址名称|古民居|建筑|原名|陵名|项目|子项|点位|遗迹|遗址|民居|桥梁|桥名|塔名|洞窟|石窟|窑址|墓名|旧址|保护点|文物点|段名|关口|楼名|炮台|宅名|祠名|牌坊|碉楼|土楼|戏台|会馆|景点))$'
)
ADDR_HDR = re.compile(r'地址|位置|地点|所在|门牌')
BAD_VAL = re.compile(
    r'^(合计|总计|小计|备注|注|说明|序号|编号|名称|无|暂无|不详|未知|已不存在|（已不存在）|已拆除|\d+|角木蛟|亢金龙|尾部阴刻编号|生产年代|全炮重量|合计.+)$'
)

def parse_row_cells(row_str: str):
    cells = []
    for l in row_str.splitlines():
        l = l.strip()
        if not l or l.startswith(('|+', '|-', '{|', '|}')):
            continue
        if l.startswith(('|', '!')):
            is_hdr = l.startswith('!')
            sep = r'!!|\|\|' if is_hdr else r'\|\|'
            parts = re.split(sep, l[1:])
            for p in parts:
                rowspan = 1
                colspan = 1
                # Only split attribute pipe if it occurs BEFORE any [[ or {{
                if '|' in p:
                    pre = p.split('|', 1)[0]
                    if '[[' not in pre and '{{' not in pre and re.search(r'(?:style|width|align|colspan|rowspan|class|bgcolor|scope)\s*=', pre, re.I):
                        attr, val = p.split('|', 1)
                        rm = re.search(r'rowspan\s*=\s*"?(\d+)', attr, re.I)
                        cm = re.search(r'colspan\s*=\s*"?(\d+)', attr, re.I)
                        if rm:
                            rowspan = int(rm.group(1))
                        if cm:
                            colspan = int(cm.group(1))
                        p = val
                cells.append((is_hdr, clean_wiki(p), rowspan, colspan))
    return cells

def extract_table_points(w: str):
    """Return list of (name, optional_addr) from relevant constituent wikitables."""
    all_pts = []
    for tbl in re.findall(r'\{\|[^\n]*\n(.*?)\n\|\}', w, re.S):
        # Split strictly on row-separator lines `|-...`
        raw_rows = re.split(r'(?:^|\n)\|-[^\n]*(?:\n|$)', tbl)
        raw_rows = [r for r in raw_rows if r.strip()]
        if len(raw_rows) < 3:
            continue
        hdr_idx = None
        hdr_cells = []
        for idx, rr in enumerate(raw_rows[:2]):
            c = parse_row_cells(rr)
            if c and sum(1 for x in c if x[0]) >= max(1, len(c) / 2):
                hdr_idx = idx
                hdr_cells = [x[1] for x in c]
                break
        if hdr_idx is None:
            continue
        hdr_joined = ' ! '.join(hdr_cells)
        if BAD_HDR.search(hdr_joined):
            continue
        # Choose best name column
        name_col = None
        addr_col = None
        # Priority 1: exact 名称 / 一般名称 / 建筑名称 / 原名 / 陵名 / 文物点
        for idx, h in enumerate(hdr_cells):
            if re.search(r'名称|原名|陵名|建筑|子项|点位|旧址|遗址|民居|桥名|塔名|洞窟|石窟|窑址|墓名|牌坊|碉楼|土楼|戏台', h) and not re.search(r'编号|序号|图片|备注|说明|简介|年代|时代|保护级别|级别|地址|位置|地点|省份|地级市|市县|区县', h):
                name_col = idx
                break
        if name_col is None:
            for idx, h in enumerate(hdr_cells):
                if NAME_HDR.match(h) and not ADDR_HDR.search(h):
                    name_col = idx
                    break
        for idx, h in enumerate(hdr_cells):
            if idx != name_col and ADDR_HDR.search(h):
                addr_col = idx
                break
        if name_col is None:
            continue

        active_spans = {}
        tbl_pts = []
        for rr in raw_rows[hdr_idx + 1:]:
            c = parse_row_cells(rr)
            if not c:
                continue
            row_vals = []
            col = 0
            ci = 0
            while ci < len(c) or col in active_spans:
                if col in active_spans:
                    rem, val = active_spans[col]
                    row_vals.append(val)
                    if rem <= 1:
                        del active_spans[col]
                    else:
                        active_spans[col] = (rem - 1, val)
                    col += 1
                elif ci < len(c):
                    is_h, val, rs, cs = c[ci]
                    ci += 1
                    for _ in range(cs):
                        row_vals.append(val)
                        if rs > 1:
                            active_spans[col] = (rs - 1, val)
                        col += 1
            val = row_vals[name_col] if name_col < len(row_vals) else ''
            addr = row_vals[addr_col] if (addr_col is not None and addr_col < len(row_vals)) else ''
            # If name is empty (e.g. Badaguan unnamed villas identified by address), use address!
            if not val and addr and len(addr) <= 30:
                val = addr
                addr = ''
            val = re.sub(r'[，,]\s*(?:包括|含|如下)\s*$', '', val)
            val = re.sub(r'\s+', ' ', val).strip(' 、，。；：')
            if val and 2 <= len(val) <= 44 and not BAD_VAL.match(val):
                # Reject pure dates or numbers or photo captions
                if re.match(r'^(\d{4}年?|清|明|宋|唐|元|民国|清末|清代|明代|近代|现代|汉|汉代|晋|南北朝)$', val):
                    continue
                tbl_pts.append((val, addr if (addr and len(addr) <= 24) else ''))
        if len(tbl_pts) >= 2:
            all_pts.extend(tbl_pts)
    # Deduplicate by name preserving order
    seen = set()
    out = []
    for n, a in all_pts:
        if n not in seen:
            seen.add(n)
            out.append((n, a))
    return out

SEC_RE = re.compile(r'^(==+)\s*([^=\n]+?)\s*\1\s*$', re.M)
GOOD_SEC = re.compile(
    r'子项目|子项|构成|组成|建筑列表|主要建筑|列表|保护点|文物点|遗址点|名录|分布|保护范围|分处|分点|'
    r'包含|包括|主要遗址|主要遗迹|古民居|主要建筑群|近代建筑|代表建筑|重要建筑|遗存|陵墓|帝陵|'
    r'石窟|洞窟|廊桥|土楼|碉楼|^建筑$|^旧址$|^建筑群$'
)

def extract_bullet_points(w: str):
    pts = []
    matches = list(SEC_RE.finditer(w))
    for i, m in enumerate(matches):
        sec_title = to_sc(m.group(2).strip())
        if not GOOD_SEC.search(sec_title):
            continue
        lvl = len(m.group(1))
        end = len(w)
        for j in range(i + 1, len(matches)):
            if len(matches[j].group(1)) <= lvl:
                end = matches[j].start()
                break
        chunk = w[m.end():end]
        b_pts = []
        for bm in re.finditer(r'^\s*[\*#]+\s*([^\*#\n].+)$', chunk, re.M):
            line = bm.group(1).strip()
            c_line = clean_wiki(line)
            if not c_line or c_line.startswith(('http', '参见', '参考', '注', '详见')):
                continue
            if '：' in c_line:
                head = c_line.split('：', 1)[0].strip()
            elif ':' in c_line and not c_line.startswith('http'):
                head = c_line.split(':', 1)[0].strip()
            elif '，' in c_line and len(c_line.split('，', 1)[0]) <= 24:
                head = c_line.split('，', 1)[0].strip()
            else:
                head = c_line
            head = re.sub(r'^[\d一二三四五六七八九十]+[、.．\s]+', '', head).strip(' “”《》')
            if 2 <= len(head) <= 34 and not BAD_VAL.match(head) and not re.search(r'(出版|出版社|文献|杂志|报纸|年\d+月|全国重点文物保护单位)', head):
                b_pts.append(head)
        if len(b_pts) >= 2:
            pts.extend(b_pts)
    return list(dict.fromkeys(pts))

# Multi-point candidate title pattern for prose fallback
MULTI_TITLE_RE = re.compile(
    r'群|民居|古建筑|近代建筑|现代建筑|传统建筑|早期建筑|工业建筑|旧址|墓群|古墓|石窟|摩崖|石刻|'
    r'塔群|古塔|桥群|古桥|廊桥|祠堂|宗祠|会馆|牌坊|炮台|碉楼|土楼|窑址|矿冶|盐井|梯田|长城|运河|'
    r'古道|栈道|驿道|烽燧|关隘|城堡|寨堡|古村|村落|街区|历史建筑|建筑$|及|与|、|学校|大学|银行|'
    r'使馆|领事|洋行|铁路|工厂|兵工|抗战|红军|革命|故居|宅院|庄园|大院|书院|戏台|林$|陵$|遗址$'
)

PROSE_NOISE_RE = re.compile(
    r'接待过|游客|港澳台|全国重点文物保护单位名单|包括多个全国重点|文物保护单位、.*文物保护单位|中华人民共和国|行政区划|辖区包括|人口包括|面积|门票|'
    r'遗物|文物.*包括.*(上衣|笔筒|照片|书籍|信件|手稿)|出土.*包括.*(陶器|铜器|玉器|瓷器|铁器|石器|骨器|钱币)|'
    r'收藏.*包括|藏品.*包括|展品.*包括|主要景点包括.*公园|饮食|特产|气候|交通|公交|地铁'
)

def extract_prose_constituents(w: str, name: str) -> str:
    """Extract 1-2 clean sentences from lead/architecture sections explicitly enumerating constituent sites/buildings."""
    # Remove infoboxes & tables
    body = re.sub(r'\{\|.*?\|\}', '', w, flags=re.S)
    # Strip top templates line by line
    lines = []
    depth = 0
    for l in body.splitlines():
        opens = l.count('{{')
        closes = l.count('}}')
        if depth > 0:
            depth = max(0, depth + opens - closes)
            continue
        if l.strip().startswith('{{'):
            depth = max(0, opens - closes)
            continue
        if l.strip().startswith(('[[Category:', '[[分类:', '[[分類:')):
            continue
        lines.append(l)
    text = '\n'.join(lines)
    # Cut off references / see also / external links
    text = re.split(r'\n==+\s*(?:参考|參攷|参见|參見|外部|注释|註釋|延伸|图集|圖集)', text)[0]
    clean = clean_wiki(text)
    if not clean:
        return ''
    sents = [s.strip() for s in re.split(r'[。！？\n]+', clean) if len(s.strip()) >= 14]
    picked = []
    for s in sents[:30]:
        if PROSE_NOISE_RE.search(s):
            continue
        # Must explicitly enumerate constituent structures/sites with >= 2 items (contains `、` or `和` or `及`)
        if re.search(r'(?:主要包括|包括|包含|主要有|由[^，。]{2,60}组成|可分为|分为|分别为|共有[^，。]{0,16}[处座栋幢个段片组群][^，。]*[：，]|现存[^，。]{0,20}[处座栋幢个段片组][^，。]*[：，]|最具代表性的有)', s):
            if ('、' in s or '和' in s or '及' in s) and re.search(r'旧址|遗址|建筑|楼|堂|馆|院|宅|府|居|第|祠|庙|寺|殿|阁|亭|桥|塔|窟|龛|湾|墓|陵|城|关|门|堡|寨|坊|窑|村|镇|街|段|处|座|栋|幢|园|台|桥|堤|闸|码头|炮台|碉楼|土楼|使馆|领事|银行|洋行|教堂|医院|学校|礼堂|会址|司令部|指挥部|办事处|石刻|造像|碑|井|池|区', s):
                # Trim overly long sentences
                if len(s) > 220:
                    s = s[:217].rstrip('，、； ') + '…'
                picked.append(s + '。')
                if len(picked) >= 2:
                    break
    return ''.join(picked)

def format_points_block(pts, include_addr=False) -> str:
    n = len(pts)
    if include_addr and n <= 20:
        parts = [f'{name}（{addr}）' if addr else name for name, addr in pts]
    else:
        parts = [name for name, _ in pts]
    joined = '、'.join(parts)
    # Keep extremely huge tables readable (e.g. >80 items)
    if len(parts) > 75:
        joined = '、'.join(parts[:75]) + f'等共{n}处'
        return f'共收录{n}处构成点位：{joined}。'
    return f'共包含{n}处构成点位：{joined}。'

def main():
    gb = json.load(open(GB_PATH, encoding='utf-8'))
    cache = json.load(open(CACHE_PATH, encoding='utf-8'))
    n2t = json.load(open(N2T_PATH, encoding='utf-8'))

    counts = {'curated': 0, 'table': 0, 'bullet': 0, 'prose': 0, 'skipped_already_rich': 0}

    for item in gb:
        name = item['name']
        desc = item.get('desc', '')
        # Idempotency: strip any prior 【遗产构成点位】 section
        if '\n【遗产构成点位】' in desc:
            desc = desc.split('\n【遗产构成点位】', 1)[0]

        point_text = ''
        extra_search_tokens = []
        src = None

        # 1. Curated authoritative overrides
        if name in CURATED_POINTS:
            point_text = CURATED_POINTS[name]
            src = 'curated'
            # extract tokens for searchText
            extra_search_tokens = re.findall(r'[\u4e00-\u9fffA-Za-z0-9]{2,18}', point_text)
        else:
            title = EXTRA_TITLE_MAP.get(name) or n2t.get(name, name)
            w = cache.get(title) or ''
            # 2. Wikitables
            if w and name not in SKIP_TABLE_NAMES:
                t_pts = extract_table_points(w)
                if len(t_pts) >= 2:
                    # Include addresses for concise residential/architectural groups (<=16 items like 潮州老城古民居建筑群)
                    inc_addr = (len(t_pts) <= 16 and any(a for _, a in t_pts))
                    point_text = format_points_block(t_pts, include_addr=inc_addr)
                    extra_search_tokens = [p[0] for p in t_pts]
                    src = 'table'
            # 3. Section bullet / numbered lists
            if not point_text and w and name not in SKIP_TABLE_NAMES:
                b_pts = extract_bullet_points(w)
                if len(b_pts) >= 2:
                    point_text = format_points_block([(p, '') for p in b_pts], include_addr=False)
                    extra_search_tokens = b_pts
                    src = 'bullet'
            # 4. High-precision prose enumeration for remaining multi-point Guobao units
            if not point_text and w and MULTI_TITLE_RE.search(name):
                # Skip if already has detailed curated 【包含子项与官方说明】
                if '【包含子项与官方说明】' in desc and len(desc) > 180:
                    counts['skipped_already_rich'] += 1
                else:
                    prose = extract_prose_constituents(w, name)
                    if prose:
                        point_text = prose
                        src = 'prose'

        if point_text:
            counts[src] += 1
            desc = f'{desc}\n【遗产构成点位】{point_text}'
            if extra_search_tokens:
                cur_st = item.get('searchText', '')
                # Append unique tokens not already in name or searchText
                added = [t for t in dict.fromkeys(extra_search_tokens) if t and t not in name and t not in cur_st]
                if added:
                    item['searchText'] = (cur_st + ' ' + ' '.join(added[:60])).strip()

        item['desc'] = desc

    json.dump(gb, open(GB_PATH, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'Enriched Guobao constituent points! Stats: {counts}')
    print(f'Total enriched with 【遗产构成点位】: {counts["curated"]+counts["table"]+counts["bullet"]+counts["prose"]} / {len(gb)}')
    print(f'guobao.json size: {os.path.getsize(GB_PATH)/1024:.1f} KB')

    print('\n=== VERIFICATION SAMPLES ===')
    by_name = {x['name']: x for x in gb}
    for kw in [
        '潮州老城古民居建筑群',
        '烟台山近代建筑群',
        '青岛八大关近代建筑',
        '上海外滩建筑群',
        '广州沙面建筑群',
        '天津五大道近代建筑群',
        '东交民巷使馆建筑群',
        '鼓浪屿近代建筑群',
        '汉口近代建筑群',
        '原国民政府旧址',
        '伪满皇宫及日伪军政机构旧址',
        '重庆抗战兵器工业旧址群',
        '重庆抗战金融机构旧址群',
        '中东铁路建筑群',
        '北戴河近代建筑群',
        '大连中山广场近代建筑群',
        '泰顺廊桥',
        '闽东北廊桥',
        '明十三陵',
        '安溪土楼',
        '斯氏古民居建筑群',
    ]:
        x = by_name.get(kw)
        if x:
            idx = x['desc'].find('【遗产构成点位】')
            snippet = x['desc'][idx:idx+220] if idx != -1 else 'NO POINTS BLOCK'
            print(f'• {kw}: {snippet}')

if __name__ == '__main__':
    main()
