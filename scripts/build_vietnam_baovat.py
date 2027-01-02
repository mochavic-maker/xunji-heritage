#!/usr/bin/env python3
"""
Combine the 3 verified Simplified Chinese translation parts (Batches 1-14, 357 official
Vietnam National Treasures through Feb 2026 Decision 236/QD-TTg) with original Vietnamese
source metadata into public/data/vietnam-baovat.json.
"""
import json
import os
import re

RAW_PATH = '/tmp/heritage_geo/nt_raw/vn_357_raw.json'
PARTS = [
    '/tmp/heritage_geo/nt_raw/vn_zh_part1.json',
    '/tmp/heritage_geo/nt_raw/vn_zh_part2.json',
    '/tmp/heritage_geo/nt_raw/vn_zh_part3.json',
]
OUT_JSON = 'public/data/vietnam-baovat.json'

BATCH_CN = {
    1: '第一批', 2: '第二批', 3: '第三批', 4: '第四批', 5: '第五批',
    6: '第六批', 7: '第七批', 8: '第八批', 9: '第九批', 10: '第十批',
    11: '第十一批', 12: '第十二批', 13: '第十三批', 14: '第十四批',
}

VALID_PROVS = {
    '河内市', '胡志明市', '海防市', '岘港市', '顺化市', '芹苴市',
    '北宁省', '宁平省', '清化省', '乂安省', '河静省', '广治省', '广宁省',
    '兴安省', '富寿省', '太原省', '宣光省', '老街省', '莱州省', '奠边省',
    '山罗省', '高平省', '谅山省', '广义省', '嘉莱省', '多乐省', '庆和省',
    '林同省', '西宁省', '同奈省', '安江省', '同塔省', '永隆省', '金瓯省',
}

VALID_CATS = {
    '铜器与青铜鼓', '宗教造像与祭器', '碑刻与文书', '陶瓷与玉石',
    '印玺与宫廷器物', '书画与工艺', '近现代革命文物',
}

VN_DIACRITIC_RE = re.compile(r'[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐ]')

def main():
    raw_by_idx = {r['global_idx']: r for r in json.load(open(RAW_PATH, encoding='utf-8'))}
    zh_by_idx = {}
    for p in PARTS:
        arr = json.load(open(p, encoding='utf-8'))
        for x in arr:
            zh_by_idx[int(x['global_idx'])] = x

    assert len(raw_by_idx) == 357, f'Raw count {len(raw_by_idx)}'
    assert len(zh_by_idx) == 357, f'Translated count {len(zh_by_idx)}'

    items = []
    bad_diacritics = []
    for gidx in range(1, 358):
        r = raw_by_idx[gidx]
        z = zh_by_idx[gidx]
        batch_cn = BATCH_CN[r['batch']]
        prov = z['group1'].strip()
        cat = z['group2'].strip()
        assert prov in VALID_PROVS, f'Invalid province on #{gidx}: {prov}'
        assert cat in VALID_CATS, f'Invalid category on #{gidx}: {cat}'

        name = z['name'].strip()
        era = z['era'].strip()
        keeper = z['keeper'].strip()
        desc = z['desc'].strip()

        for field, val in [('name', name), ('era', era), ('keeper', keeper), ('desc', desc)]:
            if VN_DIACRITIC_RE.search(val):
                bad_diacritics.append((gidx, field, val))

        loc_str = f'{prov} · {keeper}' if keeper and keeper != prov else prov
        search_parts = [r['vi_name'], r['vi_keeper'], r['vi_loc'], prov, keeper, era, batch_cn, f'第{r["batch"]}批']
        search_text = ' '.join(dict.fromkeys(p.strip() for p in search_parts if p and p.strip()))

        items.append({
            'id': f'vn:{r["batch"]}-{r["batch_idx"]}',
            'name': name,
            'subName': f'{batch_cn}第{r["batch_idx"]}号',
            'group1': prov,
            'group2': cat,
            'group3': batch_cn,
            'batch': batch_cn,
            'location': loc_str,
            'eraOrYear': era,
            'desc': desc,
            'searchText': search_text,
        })

    if bad_diacritics:
        print(f'ERROR: Found {len(bad_diacritics)} fields with Vietnamese diacritics!')
        for b in bad_diacritics[:15]:
            print(' ', b)
        raise SystemExit(1)

    json.dump(items, open(OUT_JSON, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f'Wrote {len(items)} items to {OUT_JSON} ({os.path.getsize(OUT_JSON)/1024:.1f} KB) — 0 diacritics, 100% valid provinces & categories!')

if __name__ == '__main__':
    main()
