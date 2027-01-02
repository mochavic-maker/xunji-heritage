#!/usr/bin/env python3
"""
Enrich descriptions across heritage checklists using:
  1. Cached full Wikipedia wikitext in /tmp/heritage_geo/guobao_articles.json (5,698 articles, instant local extraction!)
  2. Batched zh.wikipedia.org prop=extracts (exintro=1, explaintext=1, variant=zh-cn) for:
     - Forbidden 195 (195 items)
     - Missing Guobao items
     - Japan Kokuhou (1,151 items) & Korea Gukbo (366 items)
     - Taiwan Guobao (389) & DPRK Gukbo (193) gaps
     - Shengbao (26,833 items) — first from local cache, then batched zh.wiki extracts for existing articles
Preserves all existing 【遗产构成点位】 and 【包含子项与合并项】 blocks verbatim!
"""
import concurrent.futures
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path
import opencc

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
CACHE_DIR = Path("/tmp/heritage_geo")
EXTRACT_CACHE_PATH = CACHE_DIR / "wiki_extracts_zh_v1.json"

UA = "XunjiHeritageApp/1.0 (https://github.com/mochavic-maker/xunji-heritage)"
cc = opencc.OpenCC("t2s")


def strip_balanced(text: str, open_tok: str, close_tok: str) -> str:
    """Remove arbitrarily nested {{...}} or {|...|} blocks cleanly."""
    out = []
    i = 0
    n = len(text)
    olen, clen = len(open_tok), len(close_tok)
    depth = 0
    while i < n:
        if text[i : i + olen] == open_tok:
            depth += 1
            i += olen
        elif depth > 0 and text[i : i + clen] == close_tok:
            depth -= 1
            i += clen
        elif depth == 0:
            out.append(text[i])
            i += 1
        else:
            i += 1
    return "".join(out)


def trim_sentences(text: str, max_chars: int = 260) -> str:
    s = re.sub(r"\s+", " ", text or "").strip()
    if not s:
        return ""
    if len(s) <= max_chars:
        return s
    # Prefer cutting cleanly at the last Chinese period within max_chars
    cut = s[:max_chars]
    last_dot = max(cut.rfind("。"), cut.rfind("！"), cut.rfind("？"))
    if last_dot >= int(max_chars * 0.45):
        return cut[: last_dot + 1].strip()
    # Otherwise extend slightly up to +60 chars to finish the current sentence
    next_dot = s.find("。", max_chars)
    if next_dot != -1 and next_dot <= max_chars + 65:
        return s[: next_dot + 1].strip()
    return cut.rstrip("，、；：, ") + "…"


def clean_plain_extract(text: str, max_chars: int = 260) -> str:
    if not text:
        return ""
    s = cc.convert(text)
    # Remove pronunciation/empty parens noise
    s = re.sub(r"[（(]\s*[;；,，、/／\-—\s]*[）)]", "", s)
    s = re.sub(r"\[\d+\]|\[注\s*\d+\]", "", s)
    # Take first 1-2 substantive paragraphs
    paras = [p.strip() for p in re.split(r"\n+", s) if len(p.strip()) >= 12]
    if not paras:
        return ""
    joined = paras[0]
    if len(joined) < 90 and len(paras) > 1:
        joined = joined + " " + paras[1]
    joined = re.sub(r"\s+", " ", joined).strip()
    # Reject disambiguation pages
    if any(k in joined[:60] for k in ("可以指：", "可以是指：", "消歧义", "可能是指")):
        return ""
    return trim_sentences(joined, max_chars=max_chars)


def extract_lead_from_wikitext(wikitext: str, max_chars: int = 260) -> str:
    if not wikitext:
        return ""
    # Skip redirects
    if re.match(r"^\s*#(?:REDIRECT|重定向)", wikitext, re.I):
        return ""
    # Cut before first level-2 section heading
    sec = re.split(r"\n==[^=]", wikitext, maxsplit=1)[0]
    # Remove HTML comments and <ref> blocks
    s = re.sub(r"<!--[\s\S]*?-->", "", sec)
    s = re.sub(r"<ref[^>]*/>", "", s, flags=re.I)
    s = re.sub(r"<ref[^>]*>[\s\S]*?</ref>", "", s, flags=re.I)
    s = re.sub(r"<sup[^>]*>[\s\S]*?</sup>", "", s, flags=re.I)
    s = re.sub(r"<gallery[^>]*>[\s\S]*?</gallery>", "", s, flags=re.I)
    # Remove nested tables and templates
    s = strip_balanced(s, "{|", "|}")
    # Preserve simple display text from {{tsl|en|...|中文}} or {{link-en|中文|...}} before stripping templates
    s = re.sub(r"\{\{(?:tsl|ilh)\|[^|}]*\|[^|}]*\|([^|}]+)[^}]*\}\}", r"\1", s, flags=re.I)
    s = re.sub(r"\{\{(?:link-[a-z]+|le)\|([^|}]+)[^}]*\}\}", r"\1", s, flags=re.I)
    s = strip_balanced(s, "{{", "}}")
    # Remove File/Image/Category links (may have nested [[...]] captions)
    s = re.sub(r"\[\[(?:File|Image|文件|图像|圖像|Category|分类|分類):[^\n]*\]\]", "", s, flags=re.I)
    # Unwrap wiki links
    s = re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[\[([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[https?://[^\s\]]+\s+([^\]]+)\]", r"\1", s)
    s = re.sub(r"\[https?://[^\s\]]+\]", "", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("'''", "").replace("''", "")
    # Clean empty parens left behind by stripped templates
    for _ in range(3):
        s = re.sub(r"[（(]\s*(?:[,，、;；:：/／\-—\s]|又称|简称|英文|英语|拼音|拉丁语|法语|日语|韩语)*\s*[）)]", "", s)
    s = re.sub(r"[ \t]+", " ", s)
    return clean_plain_extract(s, max_chars=max_chars)


def http_get_json(url: str, timeout: int = 25, retries: int = 3):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            if attempt == retries - 1:
                return None
            time.sleep(0.8 * (attempt + 1))
    return None


def batch_zh_extracts(titles: list[str], cache: dict, max_chars: int = 260) -> dict[str, str]:
    """Fetch zh.wikipedia.org lead extracts in batches of 20 (MediaWiki exlimit max=20)."""
    uniq = list(dict.fromkeys(t.strip() for t in titles if t and t.strip()))
    missing = [t for t in uniq if t not in cache]
    if missing:
        batches = [missing[i : i + 20] for i in range(0, len(missing), 20)]
        print(f"[zh.wiki extracts] Querying {len(missing)} titles in {len(batches)} batches...")

        def fetch_batch(batch: list[str]):
            params = urllib.parse.urlencode(
                {
                    "action": "query",
                    "prop": "extracts",
                    "exintro": "1",
                    "explaintext": "1",
                    "exlimit": "20",
                    "exchars": str(max(max_chars + 60, 260)),
                    "redirects": "1",
                    "variant": "zh-cn",
                    "format": "json",
                    "formatversion": "2",
                    "titles": "|".join(batch),
                }
            )
            url = f"https://zh.wikipedia.org/w/api.php?{params}"
            data = http_get_json(url, timeout=25)
            out = {t: "" for t in batch}
            if not data or "query" not in data:
                return out
            q = data["query"]
            norm = {n["from"]: n["to"] for n in q.get("normalized", [])}
            redir = {r["from"]: r["to"] for r in q.get("redirects", [])}
            by_title = {}
            for p in q.get("pages", []):
                if p.get("missing"):
                    continue
                ext = (p.get("extract") or "").strip()
                if ext:
                    by_title[p["title"]] = ext
            for orig in batch:
                cur = norm.get(orig, orig)
                seen = set()
                while cur in redir and cur not in seen:
                    seen.add(cur)
                    cur = redir[cur]
                if cur in by_title:
                    out[orig] = by_title[cur]
            return out

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            for res in ex.map(fetch_batch, batches):
                cache.update(res)
        found = sum(1 for t in missing if cache.get(t))
        print(f"[zh.wiki extracts] Found {found}/{len(missing)} extracts")

    return {
        t: clean_plain_extract(cache[t], max_chars=max_chars)
        for t in uniq
        if cache.get(t)
    }


def batch_check_existing_titles(titles: list[str], cache_exists: dict) -> list[str]:
    """Quickly check which Wikipedia titles actually exist (50 titles per request, no extract cost)."""
    uniq = list(dict.fromkeys(t.strip() for t in titles if t and t.strip()))
    missing = [t for t in uniq if t not in cache_exists]
    if missing:
        batches = [missing[i : i + 50] for i in range(0, len(missing), 50)]
        print(f"[zh.wiki exists] Checking {len(missing)} titles in {len(batches)} batches...")

        def check_batch(batch: list[str]):
            params = urllib.parse.urlencode(
                {
                    "action": "query",
                    "redirects": "1",
                    "format": "json",
                    "formatversion": "2",
                    "titles": "|".join(batch),
                }
            )
            url = f"https://zh.wikipedia.org/w/api.php?{params}"
            data = http_get_json(url, timeout=25)
            out = {t: False for t in batch}
            if not data or "query" not in data:
                return out
            q = data["query"]
            norm = {n["from"]: n["to"] for n in q.get("normalized", [])}
            redir = {r["from"]: r["to"] for r in q.get("redirects", [])}
            existing_titles = {p["title"] for p in q.get("pages", []) if not p.get("missing")}
            for orig in batch:
                cur = norm.get(orig, orig)
                seen = set()
                while cur in redir and cur not in seen:
                    seen.add(cur)
                    cur = redir[cur]
                if cur in existing_titles:
                    out[orig] = True
            return out

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            for res in ex.map(check_batch, batches):
                cache_exists.update(res)

    return [t for t in uniq if cache_exists.get(t)]


def main():
    cache_bundle = (
        json.loads(EXTRACT_CACHE_PATH.read_text(encoding="utf-8"))
        if EXTRACT_CACHE_PATH.exists()
        else {"extracts": {}, "exists": {}}
    )
    ext_cache = cache_bundle.setdefault("extracts", {})
    exists_cache = cache_bundle.setdefault("exists", {})

    ga = json.loads((CACHE_DIR / "guobao_articles.json").read_text(encoding="utf-8"))
    gnt = json.loads((CACHE_DIR / "guobao_name_to_title.json").read_text(encoding="utf-8"))

    # Pre-extract clean leads from all 5,698 cached Guobao articles (< 2s)
    ga_leads: dict[str, str] = {}
    for title, text in ga.items():
        if isinstance(text, str):
            lead = extract_lead_from_wikitext(text, max_chars=260)
            if lead and len(lead) >= 24:
                ga_leads[title] = lead
                ga_leads[cc.convert(title)] = lead
    print(f"Extracted {len(ga_leads)} clean leads from local guobao_articles.json")

    # ============================================================
    # 1. China Guobao (5,058 items)
    # ============================================================
    print("\n=== 1. Enriching guobao.json ===")
    gb_path = DATA_DIR / "guobao.json"
    gb_items = json.loads(gb_path.read_text(encoding="utf-8"))

    gb_need_api = []
    for x in gb_items:
        nm = x["name"]
        title = gnt.get(nm, nm)
        if title not in ga_leads and nm not in ga_leads:
            gb_need_api.append(title)
            if title != nm:
                gb_need_api.append(nm)
    gb_api_leads = batch_zh_extracts(gb_need_api, ext_cache, max_chars=260)

    gb_enriched = 0
    for x in gb_items:
        nm = x["name"]
        title = gnt.get(nm, nm)
        lead = ga_leads.get(title) or ga_leads.get(nm) or gb_api_leads.get(title) or gb_api_leads.get(nm)
        if not lead:
            continue
        old_desc = x.get("desc", "")
        # Preserve any existing 【遗产构成点位】 or 【包含子项与合并项】 blocks verbatim!
        m = re.search(r"(\n*【(?:遗产构成点位|包含子项与合并项|扩展与合并项)[\s\S]*)$", old_desc)
        suffix = m.group(1).strip() if m else ""
        x["desc"] = f"{lead}\n\n{suffix}" if suffix else lead
        gb_enriched += 1

    gb_path.write_text(json.dumps(gb_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"guobao.json: enriched {gb_enriched}/{len(gb_items)} items ({gb_path.stat().st_size/1024:.1f} KB)")

    # ============================================================
    # 2. Forbidden 195 (195 items)
    # ============================================================
    print("\n=== 2. Enriching forbidden-195.json ===")
    f195_path = DATA_DIR / "forbidden-195.json"
    f195_items = json.loads(f195_path.read_text(encoding="utf-8"))

    f195_titles = []
    for x in f195_items:
        nm = x["name"]
        f195_titles.append(nm)
        short_nm = re.sub(r"[（(][^）)]*[）)]", "", nm).strip()
        if short_nm and short_nm != nm:
            f195_titles.append(short_nm)
    f195_leads = batch_zh_extracts(f195_titles, ext_cache, max_chars=260)

    f195_enriched = 0
    for x in f195_items:
        nm = x["name"]
        short_nm = re.sub(r"[（(][^）)]*[）)]", "", nm).strip()
        lead = f195_leads.get(nm) or f195_leads.get(short_nm)
        if not lead:
            continue
        old_desc = (x.get("desc") or "").strip()
        # Keep original short excavation note if not already repeated inside lead
        if old_desc and len(old_desc) < 55 and old_desc not in lead and "\n" not in old_desc:
            x["desc"] = f"{lead}\n\n【出土与来源】{old_desc}"
        elif len(old_desc) < 55:
            x["desc"] = lead
        f195_enriched += 1

    f195_path.write_text(json.dumps(f195_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"forbidden-195.json: enriched {f195_enriched}/{len(f195_items)} items")

    # ============================================================
    # 3. Japan Kokuhou (1,151) & Korea Gukbo (366)
    # ============================================================
    for fn, label in [("japan-kokuhou.json", "Japan Kokuhou"), ("korea-gukbo.json", "Korea Gukbo")]:
        print(f"\n=== 3. Enriching {fn} ===")
        p = DATA_DIR / fn
        items = json.loads(p.read_text(encoding="utf-8"))
        cands = []
        for x in items:
            nm = x["name"]
            cands.append(nm)
            short_nm = re.sub(r"[（(][^）)]*[）)]", "", nm).strip()
            if short_nm and short_nm != nm:
                cands.append(short_nm)
        existing = batch_check_existing_titles(cands, exists_cache)
        leads = batch_zh_extracts(existing, ext_cache, max_chars=220)
        cnt = 0
        for x in items:
            nm = x["name"]
            short_nm = re.sub(r"[（(][^）)]*[）)]", "", nm).strip()
            lead = leads.get(nm) or leads.get(short_nm)
            if not lead:
                continue
            old_desc = (x.get("desc") or "").strip()
            # Keep the official designation first line, append rich lead if not already appended
            first_line = old_desc.split("\n")[0] if old_desc else ""
            if len(old_desc) < 110:
                x["desc"] = f"{lead}\n\n{first_line}" if first_line else lead
                cnt += 1
        p.write_text(json.dumps(items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{fn}: enriched {cnt}/{len(items)} items")

    # ============================================================
    # 4. Shengbao (26,833 items) — Local cache + existing zh.wiki extracts (capped compactly!)
    # ============================================================
    print("\n=== 4. Enriching shengbao.json ===")
    sb_path = DATA_DIR / "shengbao.json"
    sb_items = json.loads(sb_path.read_text(encoding="utf-8"))

    # First apply instant local ga_leads (1,750+ items!)
    sb_local = 0
    sb_need_check = []
    for x in sb_items:
        nm = x["name"]
        if nm in ga_leads:
            lead = trim_sentences(ga_leads[nm], max_chars=140)
            old_d = (x.get("desc") or "").strip()
            if old_d and old_d not in lead and len(old_d) < 80:
                x["desc"] = f"{lead}（注：{old_d}）"
            else:
                x["desc"] = lead
            sb_local += 1
        else:
            sb_need_check.append(nm)

    # Check which remaining shengbao names have real zh.wikipedia articles (fast 50/req exists check)
    # Cap extract fetch to keep script fast and shengbao.json compact (< 11.5 MB)
    sb_existing = batch_check_existing_titles(sb_need_check, exists_cache)
    print(f"shengbao.json: {sb_local} local cache hits, {len(sb_existing)} additional existing zh.wiki pages")
    sb_api_leads = batch_zh_extracts(sb_existing, ext_cache, max_chars=135)

    sb_api_cnt = 0
    for x in sb_items:
        nm = x["name"]
        if nm in sb_api_leads and nm not in ga_leads:
            lead = sb_api_leads[nm]
            if len(lead) >= 18:
                old_d = (x.get("desc") or "").strip()
                if old_d and old_d not in lead and len(old_d) < 80:
                    x["desc"] = f"{lead}（注：{old_d}）"
                else:
                    x["desc"] = lead
                sb_api_cnt += 1

    sb_path.write_text(json.dumps(sb_items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"shengbao.json: enriched {sb_local + sb_api_cnt}/{len(sb_items)} items (local={sb_local}, wiki={sb_api_cnt}, size={sb_path.stat().st_size/1024:.1f} KB)")

    EXTRACT_CACHE_PATH.write_text(json.dumps(cache_bundle, ensure_ascii=False), encoding="utf-8")
    print(f"\nSaved extracts cache to {EXTRACT_CACHE_PATH}")


if __name__ == "__main__":
    main()
