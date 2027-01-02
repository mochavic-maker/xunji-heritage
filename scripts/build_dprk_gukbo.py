#!/usr/bin/env python3
"""
Build public/data/dprk-gukbo.json (朝鲜民主主义人民共和国国宝完整名录, 193 items)
by combining:
  - zh.wikipedia.org 朝鲜民主主义人民共和国国宝 (exact official Chinese/Hanja names)
  - ko.wikipedia.org 제1호~제200호 (exact province/city/county, era, UNESCO remarks)
  - en.wikipedia.org National Treasure (North Korea) (English names, Hangul, Hancha)
  - batched zh.wikipedia.org article extracts for linked treasures.
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request
import opencc

RAW_DIR = '/tmp/heritage_geo/nt_raw'
EXTRACTS_CACHE = f'{RAW_DIR}/kp_wiki_extracts.json'
OUT_JSON = 'public/data/dprk-gukbo.json'

cc = opencc.OpenCC('t2s')

def to_sc(text: str) -> str:
    if not text:
        return ''
    s = cc.convert(text)
    s = s.replace('臺', '台').replace('畵', '画').replace('蹟', '迹').replace('墳', '坟').replace('巖', '岩')
    return re.sub(r'\s+', ' ', s).strip()

PROV_MAP = {
    '평양시': '平壤直辖市',
    '개성시': '开城特别市',
    '남포시': '南浦特别市',
    '평안남도': '平安南道',
    '평안북도': '平安北道',
    '황해남도': '黄海南道',
    '황해북도': '黄海北道',
    '강원도': '江原道',
    '자강도': '慈江道',
    '함경남도': '咸镜南道',
    '함경북도': '咸镜北道',
    '량강도': '两江道',
}

ERA_MAP = {
    '구석기': '旧石器时代',
    '청동기': '青铜器时代',
    '고조선': '古朝鲜',
    '고구려': '高句丽',
    '신라': '新罗',
    '통일신라': '统一新罗',
    '발해': '渤海',
    '고려': '高丽',
    '조선': '朝鲜王朝',
    '미상': '年代未详',
}

def infer_category(name: str) -> str:
    if re.search(r'碑|钟|桥|幢|石灯|石槽|石像|石刻|磨崖|陀罗尼|幢竿|石冰库|水标', name):
        return '碑刻与石造'
    if re.search(r'陵|墓|坟|冢|支石墓|殉葬', name):
        return '陵墓与古坟'
    if re.search(r'寺|庵|塔|佛|观音|菩萨|弥勒|罗汉|浮屠|妙吉祥|石窟|大雄|天王|普贤|表训|正阳|释王|安国|广法|成佛|神溪|灵通|演福|悬庵', name):
        return '寺庙与佛塔'
    if re.search(r'城|门|炮台|堡|长城|关门|关防|铁关', name):
        return '城郭与关隘'
    if re.search(r'楼|亭|台|宫|馆|院|堂|阁|校|祠|庙|斋|殿|社稷|官衙|客舍|书院|乡校|成均馆|本宫|满月台', name):
        return '宫殿与古建'
    if re.search(r'遗迹|遗址|窑|池|莲池|井', name):
        return '古遗址'
    return '历史遗迹与文物'

def strip_wiki(s: str) -> tuple[str, list[str]]:
    links = []
    s = re.sub(r'<ref[^>]*>.*?</ref>', '', s, flags=re.S)
    s = re.sub(r'<ref[^/>]*/>', '', s)
    s = re.sub(r'<!--.*?-->', '', s, flags=re.S)
    # {{linktext|A|B}} -> AB
    s = re.sub(r'\{\{linktext\|([^}]+)\}\}', lambda m: ''.join(m.group(1).split('|')), s)
    def repl(m):
        inner = m.group(1)
        if '|' in inner:
            t, l = inner.split('|', 1)
        else:
            t, l = inner, inner
        t = t.split('#')[0].strip()
        if t and not t.startswith(('File:', 'Image:', '파일:')):
            links.append(t)
        return l.strip()
    s = re.sub(r'\[\[([^\]]+)\]\]', repl, s)
    s = re.sub(r"'{2,}", '', s)
    s = re.sub(r'<[^>]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip(), links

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
            norm = {n['to']: n['from'] for n in data.get('query', {}).get('normalized', [])}
            redir = {r['to']: r['from'] for r in data.get('query', {}).get('redirects', [])}
            for p in data.get('query', {}).get('pages', {}).values():
                if 'missing' in p:
                    continue
                t = p.get('title', '')
                ext = re.sub(r'\s+', ' ', (p.get('extract') or '').strip())
                if not ext:
                    continue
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
            print('Warn batch:', e)
        time.sleep(0.25)
    json.dump(extracts, open(EXTRACTS_CACHE, 'w'), ensure_ascii=False, indent=2)
    return extracts

def main():
    # 1. Parse zh
    zh_txt = open(f'{RAW_DIR}/kp_zh.wiki').read()
    zh_map = {}
    all_links = []
    for m in re.finditer(r'^\|\s*(\d+)\s*\|\|\s*(.+)$', zh_txt, re.M):
        num = int(m.group(1))
        name_raw, links = strip_wiki(m.group(2))
        zh_map[num] = (name_raw, links)
        all_links.extend(links)

    # 2. Parse ko
    ko_map = {}
    for fn in ['kp_ko_1.wiki', 'kp_ko_2.wiki']:
        txt = open(f'{RAW_DIR}/{fn}').read()
        for b in re.split(r'\n\|-\s*\n', txt):
            m = re.match(r'^!\s*(\d+)호\s*\n(.*)', b.strip(), re.S)
            if not m:
                continue
            num = int(m.group(1))
            cols = [l.lstrip('|').strip() for l in m.group(2).splitlines() if l.strip().startswith('|')]
            ko_name, _ = strip_wiki(cols[1] if len(cols) > 1 else '')
            ko_loc, _ = strip_wiki(cols[2] if len(cols) > 2 else '')
            ko_era, _ = strip_wiki(cols[3] if len(cols) > 3 else '')
            ko_note, _ = strip_wiki(cols[4] if len(cols) > 4 else '')
            ko_map[num] = (ko_name, ko_loc, ko_era, ko_note)

    # 3. Parse en
    en_txt = open(f'{RAW_DIR}/kp_en.wiki').read()
    en_map = {}
    for m in re.finditer(r'^\|\s*(\d+)\s*\|\|\s*(.+)$', en_txt, re.M):
        num = int(m.group(1))
        cols = [strip_wiki(c)[0] for c in m.group(2).split('||')]
        en_name = cols[0] if len(cols) > 0 else ''
        en_loc = cols[1] if len(cols) > 1 else ''
        en_hangul = cols[2] if len(cols) > 2 else ''
        en_hancha = cols[3] if len(cols) > 3 else ''
        en_map[num] = (en_name, en_loc, en_hangul, en_hancha)

    print(f'Fetching extracts for {len(set(all_links))} DPRK zh.wiki links...')
    extracts = fetch_extracts(all_links)
    print(f'Fetched {len(extracts)} DPRK zh.wiki extracts.')

    items = []
    for num in sorted(zh_map):
        name_raw, links = zh_map[num]
        name_sc = to_sc(name_raw)
        ko_name, ko_loc, ko_era, ko_note = ko_map[num]
        en_name, en_loc, en_hangul, en_hancha = en_map.get(num, ('', '', '', ''))

        ko_prov = ko_loc.split()[0] if ko_loc else ''
        prov_cn = PROV_MAP[ko_prov]
        era_cn = ERA_MAP.get(ko_era, ko_era or '历史时期')
        cat_cn = infer_category(name_sc)

        is_whc = '세계유산' in ko_note
        whc_clause = '，同时列入联合国教科文组织世界文化遗产。' if is_whc else '。'
        base_desc = f'朝鲜民主主义人民共和国指定国宝（第{num}号），类别：{cat_cn}，时代：{era_cn}，位于{prov_cn}{whc_clause}'

        wiki_sum = ''
        for lk in links:
            if lk in extracts:
                wiki_sum = to_sc(extracts[lk])
                break
        desc = f'{base_desc}\n{wiki_sum}' if wiki_sum else base_desc

        search_parts = [name_raw, ko_name, en_hangul, en_hancha, en_name, prov_cn, era_cn, f'第{num}号']
        if is_whc:
            search_parts.append('世界遗产')
        search_text = ' '.join(dict.fromkeys(p for p in search_parts if p and p != name_sc))

        items.append({
            'id': f'kp:{num}',
            'name': name_sc,
            'subName': f'朝鲜国宝第{num}号',
            'group1': prov_cn,
            'group2': cat_cn,
            'group3': era_cn,
            'location': prov_cn,
            'eraOrYear': era_cn,
            'desc': desc,
            'searchText': search_text,
        })

    json.dump(items, open(OUT_JSON, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f'Wrote {len(items)} items to {OUT_JSON} ({os.path.getsize(OUT_JSON)/1024:.1f} KB)')
    print('Sample #1 & #36 & #193:')
    for idx in [0, 35, -1]:
        print(json.dumps(items[idx], ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
