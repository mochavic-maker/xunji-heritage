#!/usr/bin/env python3
"""
Batch-fetch zh.wikipedia.org wikitext for all Guobao units (in polite batches of 50)
and cache raw wikitext under /tmp/heritage_geo/guobao_articles.json so we can
comprehensively extract official constituent point lists (构成点位 / 子项 / 建筑列表)
across all 5,058 National Key Cultural Relics units without blind spots.
"""
import glob
import json
import os
import re
import time
import urllib.parse
import urllib.request
import opencc

CACHE_PATH = '/tmp/heritage_geo/guobao_articles.json'
GB_PATH = 'public/data/guobao.json'

cc = opencc.OpenCC('t2s')

# Known Wikipedia title overrides where batch table link is red/ambiguous or points elsewhere
TITLE_OVERRIDES = {
    '青岛八大关近代建筑': '八大关',
    '上海外滩建筑群': '外滩',
    '广州沙面建筑群': '沙面岛',
    '烟台山近代建筑群': '烟台山近代建筑群 (山东省)',
    '天津五大道近代建筑群': '五大道',
    '天津意式风情区': '天津意租界',
    '汉口近代建筑群': '汉口近代建筑群',
    '潮州老城古民居建筑群': '潮州老城古民居建筑群',
    '鼓浪屿近代建筑群': '鼓浪屿近代建筑群',
    '东交民巷使馆建筑群': '东交民巷使馆建筑群',
    '原国民政府旧址': '原国民政府旧址',
    '重庆国民政府外交机构旧址': '重庆国民政府外交机构旧址',
    '重庆抗战兵器工业旧址群': '重庆抗战兵器工业旧址群',
    '长春伪满皇宫及日伪军政机构旧址': '伪满皇宫及日伪军政机构旧址',
}

def main():
    gb = json.load(open(GB_PATH, encoding='utf-8'))
    gb_by_name = {x['name']: x for x in gb}

    # 1. Extract wikilinks from all 8 batch tables
    links_by_name = {}
    for fn in sorted(glob.glob('/tmp/heritage_geo/guobao_wiki/*.wiki')):
        txt = open(fn, encoding='utf-8').read()
        for m in re.finditer(r'\[\[([^\]|#]+)(?:\|([^\]]+))?\]\]', txt):
            target = m.group(1).strip()
            label = (m.group(2) or target).strip()
            if target.startswith(('File:', 'Image:', 'Category:', 'Wikipedia:', 'Template:')):
                continue
            label_sc = cc.convert(label)
            target_sc = cc.convert(target)
            if label_sc in gb_by_name and label_sc not in links_by_name:
                links_by_name[label_sc] = target
            elif target_sc in gb_by_name and target_sc not in links_by_name:
                links_by_name[target_sc] = target

    # Apply overrides + fallback to exact name
    name_to_title = {}
    for x in gb:
        n = x['name']
        if n in TITLE_OVERRIDES:
            name_to_title[n] = TITLE_OVERRIDES[n]
        elif n in links_by_name:
            name_to_title[n] = links_by_name[n]
        else:
            name_to_title[n] = n

    # Load existing cache if any
    cache = {}
    if os.path.exists(CACHE_PATH):
        cache = json.load(open(CACHE_PATH, encoding='utf-8'))

    unique_titles = sorted(set(t for t in name_to_title.values() if t not in cache))
    print(f'Total Guobao items: {len(gb)}, unique titles to fetch: {len(unique_titles)} (already cached: {len(cache)})')

    fetched_ok = 0
    missing = 0
    batch_size = 50
    for i in range(0, len(unique_titles), batch_size):
        batch = unique_titles[i:i+batch_size]
        params = urllib.parse.urlencode({
            'action': 'query',
            'prop': 'revisions',
            'rvprop': 'content',
            'rvslots': 'main',
            'redirects': '1',
            'format': 'json',
            'titles': '|'.join(batch),
        })
        url = 'https://zh.wikipedia.org/w/api.php?' + params
        req = urllib.request.Request(url, headers={'User-Agent': 'XunjiHeritageBot/1.0 (https://github.com/mochavic-maker/xunji-heritage)'})
        try:
            raw = urllib.request.urlopen(req, timeout=30).read()
            data = json.loads(raw)
        except Exception as e:
            print(f'Batch {i//batch_size} error: {e}, retrying in 2s...')
            time.sleep(2.0)
            try:
                raw = urllib.request.urlopen(req, timeout=30).read()
                data = json.loads(raw)
            except Exception as e2:
                print(f'Batch {i//batch_size} retry failed: {e2}')
                continue

        q = data.get('query', {})
        norm_rev = {}
        for n in q.get('normalized', []):
            norm_rev.setdefault(n['to'], []).append(n['from'])
        redir_rev = {}
        for r in q.get('redirects', []):
            redir_rev.setdefault(r['to'], []).append(r['from'])

        def trace_originals(t):
            res = {t}
            queue = [t]
            while queue:
                cur = queue.pop()
                for prev in redir_rev.get(cur, []) + norm_rev.get(cur, []):
                    if prev not in res:
                        res.add(prev)
                        queue.append(prev)
            return res

        for p in q.get('pages', {}).values():
            t = p.get('title', '')
            origs = trace_originals(t)
            if 'missing' in p:
                missing += 1
                for o in origs:
                    cache[o] = None
            else:
                content = p.get('revisions', [{}])[0].get('slots', {}).get('main', {}).get('*', '')
                fetched_ok += 1
                for o in origs:
                    cache[o] = content

        if (i // batch_size + 1) % 15 == 0 or i + batch_size >= len(unique_titles):
            print(f'  Progress: {min(i+batch_size, len(unique_titles))}/{len(unique_titles)} | found={fetched_ok}, missing={missing}')
            json.dump(cache, open(CACHE_PATH, 'w', encoding='utf-8'), ensure_ascii=False)
        time.sleep(0.25)

    # Save name->title mapping too
    json.dump(name_to_title, open('/tmp/heritage_geo/guobao_name_to_title.json', 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'DONE! Cached {len(cache)} titles ({sum(1 for v in cache.values() if v)} with wikitext).')

if __name__ == '__main__':
    main()
