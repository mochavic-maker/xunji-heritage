#!/usr/bin/env python3
"""
Build public/data/taiwan-guobao.json (中华民国国宝完整名录)
from official zh.wikipedia.org 中華民國國寶 table (389 official items as of 2025/2026,
matching Taiwan MOC Bureau of Cultural Heritage nchdb.boch.gov.tw 國寶 389 筆)
enriched with batched zh.wikipedia.org article extracts for linked treasures.
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request
import opencc

RAW_WIKI = '/tmp/heritage_geo/nt_raw/tw_zh.wiki'
EXTRACTS_CACHE = '/tmp/heritage_geo/nt_raw/tw_wiki_extracts.json'
OUT_JSON = 'public/data/taiwan-guobao.json'

cc = opencc.OpenCC('t2s')

def to_sc(text: str) -> str:
    if not text:
        return ''
    s = cc.convert(text)
    # Prefer standard iOS-friendly simplified forms for common historical chars
    replacements = {
        '姪': '侄',
        '𫖯': '頫',
        '臺': '台',
        '臺灣': '台湾',
        '∕': '·',
        '/': '·',
    }
    for k, v in replacements.items():
        s = s.replace(k, v)
    return re.sub(r'\s+', ' ', s).strip()

# Official custodian institution normalization & Taiwan county/city mapping
ORG_INFO = {
    '国立故宫博物院': ('台北市', '台北市 · 国立故宫博物院'),
    '国家图书馆': ('台北市', '台北市 · 国家图书馆'),
    '中研院历史语言研究所': ('台北市', '台北市 · 中央研究院历史语言研究所'),
    '中研院民族学研究所': ('台北市', '台北市 · 中央研究院民族学研究所'),
    '国史馆': ('台北市', '台北市 · 国史馆'),
    '国立历史博物馆': ('台北市', '台北市 · 国立历史博物馆'),
    '国立台湾博物馆': ('台北市', '台北市 · 国立台湾博物馆'),
    '国立台湾大学': ('台北市', '台北市 · 国立台湾大学'),
    '台北市中山堂': ('台北市', '台北市 · 台北市中山堂'),
    '国立台湾史前文化博物馆': ('台东县', '台东县 · 国立台湾史前文化博物馆'),
    '财团法人学甲慈济宫': ('台南市', '台南市 · 学甲慈济宫'),
    '国立台湾美术馆': ('台中市', '台中市 · 国立台湾美术馆'),
    '国立传统艺术中心': ('宜兰县', '宜兰县 · 国立传统艺术中心'),
    '澎湖天后宫': ('澎湖县', '澎湖县 · 澎湖天后宫'),
    '国立科学工艺博物馆': ('高雄市', '高雄市 · 国立科学工艺博物馆'),
    '国家运动训练中心': ('高雄市', '高雄市 · 国家运动训练中心'),
}

CAT_MAP = {
    '藝術作品': '艺术作品',
    '圖書文獻': '图书文献',
    '生活及儀禮器物': '生活及仪礼器物',
    '生活及禮儀器物': '生活及仪礼器物',
}

def strip_wiki(cell: str) -> tuple[str, list[str]]:
    """Strip wikitext markup and return (clean_text, list_of_article_titles)."""
    links = []
    # remove refs
    s = re.sub(r'<ref[^>]*>.*?</ref>', '', cell, flags=re.S)
    s = re.sub(r'<ref[^/>]*/>', '', s)
    s = re.sub(r'<!--.*?-->', '', s, flags=re.S)
    def repl_link(m):
        inner = m.group(1)
        if '|' in inner:
            target, label = inner.split('|', 1)
        else:
            target, label = inner, inner
        target = target.split('#')[0].strip()
        if target and not target.startswith('File:'):
            links.append(target)
        return label.strip()
    s = re.sub(r'\[\[([^\]]+)\]\]', repl_link, s)
    s = re.sub(r"'{2,}", '', s)
    s = re.sub(r'<br\s*/?>', ' ', s, flags=re.I)
    s = re.sub(r'<[^>]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip(), links

def extract_era(name: str) -> str:
    """Best-effort extract era from official treasure title if explicitly stated."""
    patterns = [
        (r'新石器|卑南文化|大坌坑|十三行|史前', '史前时代'),
        (r'商代|商晚|商中|商早|殷商|甲骨|^(?:商|殷)', '商'),
        (r'西周', '西周'),
        (r'东周|春秋|战国', '东周'),
        (r'秦代|^秦', '秦'),
        (r'西汉|东汉|汉代|永元|建昭|新莽|^汉', '汉'),
        (r'三国|西晋|东晋|晋代|王羲之|王献之|陆机|^晋', '魏晋'),
        (r'南北朝|北魏|北齐|北周|南朝|刘宋|梁代|陈代', '南北朝'),
        (r'隋代|^隋', '隋'),
        (r'唐代|唐人|中唐|晚唐|盛唐|初唐|颜真卿|怀素|孙过庭|褚遂良|韩干|^唐', '唐'),
        (r'五代|南唐|后梁|后唐|后晋|后汉|后周|董源|巨然|荆浩|关仝', '五代'),
        (r'北宋|南宋|宋代|宋人|宋徽宗|范宽|郭熙|李唐|苏轼|黄庭坚|米芾|蔡襄|马远|夏圭|崔白|刘松年|马麟|汝窑|官窑|哥窑|定窑|钧窑|^宋', '宋'),
        (r'辽代|金代|西夏|^辽|^金', '辽金西夏'),
        (r'元代|元人|赵孟頫|黄公望|倪瓒|吴镇|王蒙|鲜于枢|^元', '元'),
        (r'明代|明人|明宣宗|明太祖|明成祖|沈周|文征明|唐寅|仇英|祝允明|董其昌|陈洪绶|永乐|宣德|成化|嘉靖|万历|^明', '明'),
        (r'清代|清人|清院本|康熙|雍正|乾隆|嘉庆|道光|咸丰|同治|光绪|郎世宁|石涛|石谿|八大山人|恽寿平|王时敏|王鉴|王翚|王原祁|吴历|^清', '清'),
        (r'19\d\d|民国|中华民国|宪政|训政|奥运|日治|昭和|大正|明治', '近现代'),
    ]
    for pat, era in patterns:
        if re.search(pat, name):
            return era
    return ''

def fetch_extracts(titles: list[str]) -> dict[str, str]:
    if os.path.exists(EXTRACTS_CACHE):
        return json.load(open(EXTRACTS_CACHE))
    extracts = {}
    unique = sorted(set(titles))
    for i in range(0, len(unique), 20):
        batch = unique[i:i+20]
        params = urllib.parse.urlencode({
            'action': 'query',
            'prop': 'extracts',
            'exintro': '1',
            'explaintext': '1',
            'exsentences': '2',
            'redirects': '1',
            'format': 'json',
            'titles': '|'.join(batch),
        })
        url = 'https://zh.wikipedia.org/w/api.php?' + params
        req = urllib.request.Request(url, headers={'User-Agent': 'XunjiHeritageBot/1.0'})
        try:
            data = json.loads(urllib.request.urlopen(req, timeout=20).read())
            # map normalized/redirected titles back to requested titles
            norm = {n['to']: n['from'] for n in data.get('query', {}).get('normalized', [])}
            redir = {r['to']: r['from'] for r in data.get('query', {}).get('redirects', [])}
            for p in data.get('query', {}).get('pages', {}).values():
                t = p.get('title', '')
                ext = (p.get('extract') or '').strip()
                if not ext:
                    continue
                ext = re.sub(r'\s+', ' ', ext)
                if len(ext) > 220:
                    ext = ext[:217].rstrip('，、； ') + '…'
                extracts[t] = ext
                if t in redir:
                    orig = redir[t]
                    extracts[orig] = ext
                    if orig in norm:
                        extracts[norm[orig]] = ext
                if t in norm:
                    extracts[norm[t]] = ext
        except Exception as e:
            print('Warn batch fetch:', e)
        time.sleep(0.3)
    json.dump(extracts, open(EXTRACTS_CACHE, 'w'), ensure_ascii=False, indent=2)
    return extracts

def main():
    raw = open(RAW_WIKI).read()
    m = re.search(r'\{\|\s*class="wikitable[^\n]*\n(.*?)\n\|\}', raw, re.S)
    assert m, 'wikitable not found in tw_zh.wiki'
    rows_raw = re.split(r'\n\|-[^\n]*\n', m.group(1))[1:]

    parsed = []
    all_art_links = []
    for r in rows_raw:
        lines = [l.lstrip('|').strip() for l in r.strip().splitlines() if l.strip().startswith('|')]
        if len(lines) == 1 and '||' in lines[0]:
            lines = [x.strip() for x in lines[0].split('||')]
        if len(lines) < 5:
            continue
        num_str, name_raw, cat_raw, org_raw, date_raw = lines[:5]
        num = int(re.sub(r'\D', '', num_str))
        name_tc, art_links = strip_wiki(name_raw)
        cat_tc, _ = strip_wiki(cat_raw)
        org_tc, _ = strip_wiki(org_raw)
        date_str, _ = strip_wiki(date_raw)

        # Normalize date YYYY/M/D -> YYYY年M月D日
        dm = re.match(r'(\d{4})[/-](\d{1,2})[/-](\d{1,2})', date_str)
        if dm:
            y, mo, d = int(dm.group(1)), int(dm.group(2)), int(dm.group(3))
            date_cn = f'{y}年{mo}月{d}日'
            year_group = f'{y}年指定'
        else:
            date_cn = date_str
            year_group = '其他年代'

        all_art_links.extend(art_links)
        parsed.append((num, name_tc, art_links, cat_tc, org_tc, date_cn, year_group))

    print(f'Parsed {len(parsed)} Taiwan National Treasures; fetching {len(set(all_art_links))} wiki extracts...')
    extracts = fetch_extracts(all_art_links)
    print(f'Fetched {len(extracts)} wiki extracts.')

    items = []
    for num, name_tc, art_links, cat_tc, org_tc, date_cn, year_group in parsed:
        name_sc = to_sc(name_tc)
        cat_sc = CAT_MAP.get(cat_tc, to_sc(cat_tc))
        org_sc = to_sc(org_tc).replace('国立台湾博物馆', '国立台湾博物馆')
        if org_sc not in ORG_INFO:
            raise ValueError(f'Unknown Taiwan org: {org_sc} (raw: {org_tc})')
        city, loc_label = ORG_INFO[org_sc]
        era = extract_era(name_sc)

        # Build concise rich Chinese description
        wiki_summary = ''
        for lk in art_links:
            if lk in extracts:
                wiki_summary = to_sc(extracts[lk])
                break
        base_desc = f'中华民国文化部依据《文化资产保存法》指定国宝（第{num}号），类别：{cat_sc}，保管机构：{org_sc}（{city}），{date_cn}公告指定。'
        if wiki_summary:
            desc = f'{base_desc}\n{wiki_summary}'
        else:
            desc = base_desc

        era_or_year = f'{era} · {date_cn}指定' if era else f'{date_cn}指定'
        search_parts = [name_tc, org_tc, city, f'第{num}号']
        if era:
            search_parts.append(era)
        search_text = ' '.join(dict.fromkeys(p for p in search_parts if p and p != name_sc))

        items.append({
            'id': f'tw:{num}',
            'name': name_sc,
            'subName': f'中华民国国宝第{num}号',
            'group1': org_sc,
            'group2': cat_sc,
            'group3': city,
            'location': loc_label,
            'eraOrYear': era_or_year,
            'desc': desc,
            'searchText': search_text,
        })

    json.dump(items, open(OUT_JSON, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f'Wrote {len(items)} items to {OUT_JSON} ({os.path.getsize(OUT_JSON)/1024:.1f} KB)')
    print('Sample first 2:', json.dumps(items[:2], ensure_ascii=False, indent=2))
    print('Sample #389:', json.dumps(items[-1], ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
