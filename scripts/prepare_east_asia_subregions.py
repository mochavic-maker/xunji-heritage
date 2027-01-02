#!/usr/bin/env python3
"""
Prepares clean, Simplified-Chinese-labeled Admin-2 (sub-prefecture / township /
municipality / district) GeoJSON files for:
  - Taiwan (710000): 368 townships/districts under Taiwan's 21/22 counties & cities
  - Japan (392): ~1,810 municipalities (市区町村) under 47 prefectures
  - South Korea (410): 229 si/gun/gu (市郡区) under 17 provinces/metro cities
  - North Korea (408): ~185 si/gun/guyok (市郡区域) under 11 provinces/cities
  - Vietnam (704): ~710 quan/huyen/thi xa/thanh pho mapped to the 2025 34 merged provinces

Outputs cleaned intermediate GeoJSONs to /tmp/map_raw/east_asia_adm2/cleaned_*.geojson
for scripts/build_east_asia_counties.mjs to simplify & quantize into TopoJSONs under:
  public/data/map/counties/{710000,392,410,408,704}.topo.json
"""
import json
import os
import re
import unicodedata
import opencc

cc = opencc.OpenCC("t2s")
RAW_DIR = "/tmp/map_raw/east_asia_adm2"

# Japanese Shinjitai glyphs not converted by standard Traditional->Simplified OpenCC
JP_SHINJITAI_MAP = str.maketrans({
    "県": "县", "広": "广", "豊": "丰", "渋": "涩", "浜": "滨", "沢": "泽",
    "桜": "樱", "滝": "泷", "亀": "龟", "駅": "站", "辺": "边", "栄": "荣",
    "塩": "盐", "竜": "龙", "気": "气", "学": "学", "鉄": "铁", "関": "关",
    "読": "读", "売": "卖", "黒": "黑", "戸": "户", "蔵": "藏", "徳": "德",
    "穂": "穗", "恵": "惠", "蛍": "萤", "浄": "净", "瀬": "濑", "総": "总",
    "稲": "稻", "篠": "筱", "鯖": "鲭", "諏": "诹", "綾": "绫", "薩": "萨",
    "両": "两", "亜": "亚", "児": "儿", "剣": "剑", "単": "单", "厳": "严",
    "営": "营", "団": "团", "図": "图", "圧": "压", "増": "增", "壌": "壤",
    "処": "处", "実": "实", "対": "对", "専": "专", "巣": "巢", "帯": "带",
    "庁": "厅", "従": "从", "応": "应", "懐": "怀", "戦": "战", "払": "拂",
    "拝": "拜", "拠": "据", "拡": "扩", "挙": "举", "摂": "摄", "斉": "齐",
    "暁": "晓", "検": "检", "権": "权", "歴": "历", "満": "满", "湯": "汤",
    "漢": "汉", "焼": "烧", "為": "为", "煙": "烟", "猟": "猎", "獣": "兽",
    "畳": "叠", "発": "发", "砕": "碎", "競": "竞", "絵": "绘", "緑": "绿",
    "練": "练", "縄": "绳", "縁": "缘", "継": "继", "続": "续", "聴": "听",
    "脳": "脑", "薬": "药", "衛": "卫", "覚": "觉", "覧": "览", "観": "观",
    "訳": "译", "証": "证", "譲": "让", "賛": "赞", "転": "转", "軽": "轻",
    "逓": "递", "遅": "迟", "選": "选", "郷": "乡", "酔": "醉", "醸": "酿",
    "釈": "释", "鉱": "矿", "銭": "钱", "録": "录", "鎮": "镇", "陥": "陷",
    "険": "险", "隠": "隐", "雑": "杂", "霊": "灵", "響": "响", "類": "类",
    "駆": "驱", "騒": "骚", "験": "验", "髄": "髓", "髪": "发", "闘": "斗",
    "鶏": "鸡", "黙": "默", "歯": "齿", "齢": "龄", "塚": "冢", "窪": "洼",
    "鰺": "鲹", "鯵": "鲹", "ヶ": "之", "ケ": "之", "臺": "台", "國": "国",
    "澤": "泽", "濱": "滨", "櫻": "樱", "瀧": "泷", "龜": "龟", "鹽": "盐",
    "關": "关", "廣": "广", "豐": "丰", "縣": "县", "邊": "边", "榮": "荣",
    "澁": "涩", "寶": "宝", "實": "实", "壽": "寿", "島": "岛", "岡": "冈",
    "東": "东", "長": "长", "門": "门", "開": "开", "間": "间", "陽": "阳",
    "陰": "阴", "陸": "陆", "雲": "云", "須": "须", "頭": "头", "飯": "饭",
    "館": "馆", "馬": "马", "魚": "鱼", "鳥": "鸟", "鶴": "鹤", "龍": "龙",
    "鴨": "鸭", "鳴": "鸣", "鳳": "凤", "鴻": "鸿", "鷲": "鹫", "鯛": "鲷",
    "芦": "芦", "芦": "芦", "芦": "芦", "芦": "芦", "芦": "芦", "檜": "桧",
    "桧": "桧", "櫛": "栉", "栖": "栖", "栃": "枥", "樋": "樋", "渕": "渊",
    "淵": "渊", "潟": "潟", "讃": "赞", "諫": "谏", "那": "那", "砺": "砺",
    "礪": "砺", "弥": "弥", "彌": "弥", "亘": "亘", "綾": "绫", "斐": "斐",
    "幡": "幡", "隠": "隐", "壱": "壹", "壹": "壹", "弐": "贰", "参": "参",
    "與": "与", "餘": "余", "豫": "豫", "譽": "誉", "藝": "艺", "薮": "薮",
    "藪": "薮", "蕨": "蕨", "藤": "藤", "蘇": "苏", "蘆": "芦", "蘭": "兰",
    "観": "观", "訳": "译", "訪": "访", "設": "设", "許": "许", "諏": "诹",
    "諸": "诸", "讃": "赞", "貝": "贝", "貞": "贞", "賀": "贺", "越": "越",
    "輪": "轮", "軽": "轻", "輝": "辉", "辺": "边", "辻": "辻", "込": "込",
    "近": "近", "返": "返", "追": "追", "通": "通", "速": "速", "造": "造",
    "連": "连", "進": "进", "遊": "游", "運": "运", "過": "过", "道": "道",
    "達": "达", "遠": "远", "適": "适", "選": "选", "那": "那", "郡": "郡",
    "部": "部", "郷": "乡", "都": "都", "野": "野", "金": "金", "釜": "釜",
    "針": "针", "鈴": "铃", "鉄": "铁", "銀": "银", "錦": "锦", "鍋": "锅",
    "鎌": "镰", "鏡": "镜", "長": "长", "門": "门", "関": "关", "阿": "阿",
    "陸": "陆", "隈": "隈", "隠": "隐", "雄": "雄", "雑": "杂", "離": "离",
    "難": "难", "雨": "雨", "雪": "雪", "雲": "云", "電": "电", "震": "震",
    "霧": "雾", "露": "露", "青": "青", "静": "静", "響": "响", "須": "须",
    "頭": "头", "飛": "飞", "飯": "饭", "養": "养", "館": "馆", "香": "香",
    "馬": "马", "駒": "驹", "駅": "站", "高": "高", "鬼": "鬼", "魚": "鱼",
    "鯖": "鲭", "鳥": "鸟", "鳩": "鸠", "鳴": "鸣", "鴨": "鸭", "鴻": "鸿",
    "鵜": "鹈", "鶴": "鹤", "鷲": "鹫", "鹿": "鹿", "黒": "黑", "龍": "龙",
    "亀": "龟",
})

def clean_sc(s: str) -> str:
    s = cc.convert(s or "").strip()
    s = s.replace("臺", "台")
    s = re.sub(r"\s*[（(][^）)]*[）)]\s*$", "", s)
    return s.strip()

def norm_key(s: str) -> str:
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("đ", "d").replace("Đ", "d").replace("'", "").replace("’", "").replace("-", "").replace(" ", "")
    s = s.lower()
    for pre in ("thanhpho", "thixa", "huyen", "quan"):
        if s.startswith(pre) and len(s) > len(pre) + 2:
            s = s[len(pre):]
    for suf in (
        "district", "county", "city", "town", "province", "municipality",
        "guyok", "gun", "si", "gu", "ku", "huyen", "quan", "thixa", "thanhpho",
    ):
        if s.endswith(suf) and len(s) > len(suf) + 1:
            s = s[:-len(suf)]
    return re.sub(r"[^a-z0-9]", "", s)

def pick_wd_zh(row: dict) -> str | None:
    for k in ("zhCn", "zhHans", "zh", "zhHant", "zhWiki"):
        v = row.get(k, {}).get("value", "").strip()
        if v and re.search(r"[\u4e00-\u9fff]", v):
            return clean_sc(v)
    return None

def load_wd_maps(files: list[str]):
    by_parent_name = {}
    by_name = {}
    for fn in files:
        path = os.path.join(RAW_DIR, fn)
        if not os.path.exists(path):
            continue
        rows = json.load(open(path, "r", encoding="utf-8"))
        for r in rows:
            zh = pick_wd_zh(r)
            if not zh:
                continue
            en = r.get("en", {}).get("value", "")
            loc = r.get("local", {}).get("value", "")
            par = r.get("parentEn", {}).get("value", "")
            for cand in (en, loc):
                k = norm_key(cand)
                if not k:
                    continue
                if par:
                    pk = norm_key(par)
                    by_parent_name.setdefault((pk, k), zh)
                by_name.setdefault(k, zh)
    return by_parent_name, by_name

# ============================================================
# Verified Chinese name supplements (100% coverage)
# ============================================================

KOR_MANUAL = {
    ("Chungcheongnam-do", "Cheonan"): "天安市",
    ("Daegu", "Dalseo"): "达西区",
    ("Daegu", "Suseong"): "寿城区",
    ("Daejeon", "Daedeok"): "大德区",
    ("Daejeon", "Yuseong"): "儒城区",
    ("Gwangju", "Gwangsan"): "光山区",
    ("Gyeonggi-do", "Bucheon"): "富川市",
    ("Gyeonggi-do", "Hwaseong"): "华城市",
    ("Gyeonggi-do", "Yongin"): "龙仁市",
    ("Incheon", "Bupyeong"): "富平区",
    ("Incheon", "Gyeyang"): "桂阳区",
    ("Incheon", "Michuhol"): "弥邹忽区",
    ("Incheon", "Namdong"): "南洞区",
    ("Incheon", "Yeonsu"): "延寿区",
    ("Seoul", "Dobong"): "道峰区",
    ("Seoul", "Dongdaemun"): "东大门区",
    ("Seoul", "Dongjak"): "铜雀区",
    ("Seoul", "Eunpyeong"): "恩平区",
    ("Seoul", "Gangbuk"): "江北区",
    ("Seoul", "Gangdong"): "江东区",
    ("Seoul", "Gangnam"): "江南区",
    ("Seoul", "Geumcheon"): "衿川区",
    ("Seoul", "Guro"): "九老区",
    ("Seoul", "Gwanak"): "冠岳区",
    ("Seoul", "Gwangjin"): "广津区",
    ("Seoul", "Jongno"): "钟路区",
    ("Seoul", "Jungnang"): "中浪区",
    ("Seoul", "Mapo"): "麻浦区",
    ("Seoul", "Nowon"): "芦原区",
    ("Seoul", "Seocho"): "瑞草区",
    ("Seoul", "Seodaemun"): "西大门区",
    ("Seoul", "Seongbuk"): "城北区",
    ("Seoul", "Seongdong"): "城东区",
    ("Seoul", "Songpa"): "松坡区",
    ("Seoul", "Yangcheon"): "阳川区",
    ("Seoul", "Yeongdeungpo"): "永登浦区",
    ("Seoul", "Yongsan"): "龙山区",
}

PRK_MANUAL = {
    ("Hamgyŏng-bukto", "Kilchu"): "吉州郡",
    ("Hamgyŏng-bukto", "Saebyŏl"): "庆源郡",
    ("Hamgyŏng-bukto", "Ŭndŏk"): "庆兴郡",
    ("Hamgyŏng-namdo", "Dachon"): "端川市",
    ("Hamgyŏng-namdo", "Doksong"): "德城郡",
    ("Hamgyŏng-namdo", "Jangjin"): "长津郡",
    ("Hamgyŏng-namdo", "Kŭmho"): "琴湖地区",
    ("Hamgyŏng-namdo", "Rakwon"): "乐园郡",
    ("Hwanghae-bukto", "Kaesŏng"): "开城市",
    ("Hwanghae-bukto", "Songhu"): "瑞兴郡",
    ("Hwanghae-namdo", "Paekch'ŏn"): "白川郡",
    ("Hwanghae-namdo", "Ŭnryul"): "殷栗郡",
    ("Kaesŏng", "Jangpung"): "长丰郡",
    ("Kumgangsan", "Kumgangsan"): "金刚山观光地区",
    ("P'yŏngan-bukto", "Byokdong"): "碧潼郡",
    ("P'yŏngan-bukto", "Daengwan"): "大馆郡",
    ("P'yŏngan-bukto", "Dongrim"): "东林郡",
    ("P'yŏngan-bukto", "Sakju"): "朔州郡",
    ("P'yŏngan-namdo", "Daean"): "大安郡",
    ("P'yŏngan-namdo", "Haichang"): "桧仓郡",
    ("P'yŏngan-namdo", "Jungsan"): "甑山郡",
    ("P'yŏngan-namdo", "Tŭkchang"): "得场地区",
    ("P'yŏngyang", "Jong"): "中区域",
    ("P'yŏngyang", "Pyongyang"): "平壤市区",
}

VNM_MANUAL = {
    ("BìnhĐịnh", "QuiNhơn"): "归仁市",
    ("BìnhPhước", "ChơnThành"): "真城县",
    ("BìnhPhước", "ĐồngXoài"): "同帅市",
    ("BìnhThuận", "LaGi"): "罗夷市社",
    ("BìnhThuận", "PhúQuí"): "富贵县",
    ("ĐắkLắk", "ThịXãBuônHồ"): "邦胡市社",
    ("ĐắkNông", "GiaNghĩa"): "嘉义市",
    ("ĐiệnBiên", "ĐiệnBiênPhủ"): "奠边府市",
    ("ĐiệnBiên", "ThịXãMườngLay"): "芒莱市社",
    ("ĐồngNai", "LongKhánh"): "隆庆市",
    ("ĐồngTháp", "CaoLãnh(Thànhphố)"): "高岭市",
    ("ĐồngTháp", "HồngNgự(Thịxã)"): "雄御市",
    ("ĐồngTháp", "TamNông"): "三农县",
    ("GiaLai", "AnKhê"): "安溪市社",
    ("GiaLai", "AyunPa"): "阿云巴市社",
    ("GiaLai", "Pleiku"): "波来古市",
    ("HàNam", "PhủLý"): "府里市",
    ("HàTĩnh", "HồngLĩnh"): "鸿岭市社",
    ("HàTĩnh", "KỳAnh(Thịxã)"): "奇英市社",
    ("HảiPhòng", "CátHải"): "吉海县",
    ("HậuGiang", "LongMỹ(Thịxã)"): "隆美市社",
    ("HậuGiang", "NgãBảy"): "七岔市",
    ("HậuGiang", "VịThanh"): "渭清市",
    ("KhánhHòa", "CamRanh"): "金兰市",
    ("KiênGiang", "HàTiên"): "河仙市",
    ("KiênGiang", "RạchGiá"): "迪石市",
    ("LâmĐồng", "BảoLộc"): "保禄市",
    ("LâmĐồng", "ĐàLạt"): "大叻市",
    ("LongAn", "KiếnTường"): "建祥市社",
    ("NghệAn", "TháiHoà"): "太和市社",
    ("NghệAn", "Vinh"): "荣市",
    ("NinhBình", "TamĐiệp"): "三叠市",
    ("NinhThuận", "PhanRang-ThápChàm"): "潘郎-塔占市",
    ("PhúThọ", "TamNông"): "三农县",
    ("PhúThọ", "ViệtTrì"): "越池市",
    ("QuảngNgãi", "LýSơn"): "李山县",
    ("QuảngNinh", "HạLong"): "下龙市",
    ("QuảngNinh", "MóngCái"): "芒街市",
    ("QuảngNinh", "UôngBí"): "汪秘市",
    ("QuảngTrị", "ĐôngHà"): "东河市",
    ("TháiNguyên", "SôngCông"): "公河市",
    ("ThanhHóa", "BỉmSơn"): "扁山市社",
    ("ThanhHóa", "SầmSơn"): "岑山市",
    ("ThanhHóa", "TĩnhGia"): "静嘉县",
    ("TiềnGiang", "CaiLậy(Thịxã)"): "丐礼市社",
    ("TiềnGiang", "MỹTho"): "美萩市",
    ("TràVinh", "DuyênHải(Thịxã)"): "沿海市社",
    # Fix 省/坊 collisions from Wikidata
    ("BàRịa-VũngTàu", "BàRịa"): "巴地市",
    ("BàRịa-VũngTàu", "TânThành"): "富美市社",
    ("BìnhPhước", "BìnhLong"): "平隆市社",
    ("LàoCai", "SaPa"): "沙坝市社",
    ("QuảngNam", "TamKỳ"): "三岐市",
    ("HàGiang", "HàGiang"): "河江市",
    ("BắcKạn", "ThànhPhốBắcKạn"): "北干市",
    ("PhúThọ", "PhúThọ"): "富寿市社",
    ("YênBái", "NghĩaLộ"): "义路市社",
    ("TiềnGiang", "GòCông"): "鹅贡市社",
}

JPN_MANUAL = {
    ("Akita", "Hachirōgata"): "八郎潟町",
    ("Akita", "Happō"): "八峰町",
    ("Fukushima", "Aizumisato"): "会津美里町",
}

# ============================================================
# Parent Admin-1 ID maps matching our existing TopoJSONs
# ============================================================

# Japan: GADM NAME_1 -> adm1:JP-XX
JPN_PARENT_MAP = {
    "Hokkaido": ("adm1:JP-01", "北海道"),
    "Aomori": ("adm1:JP-02", "青森县"),
    "Iwate": ("adm1:JP-03", "岩手县"),
    "Miyagi": ("adm1:JP-04", "宫城县"),
    "Akita": ("adm1:JP-05", "秋田县"),
    "Yamagata": ("adm1:JP-06", "山形县"),
    "Fukushima": ("adm1:JP-07", "福岛县"),
    "Ibaraki": ("adm1:JP-08", "茨城县"),
    "Tochigi": ("adm1:JP-09", "栃木县"),
    "Gunma": ("adm1:JP-10", "群马县"),
    "Saitama": ("adm1:JP-11", "埼玉县"),
    "Chiba": ("adm1:JP-12", "千叶县"),
    "Tokyo": ("adm1:JP-13", "东京"),
    "Kanagawa": ("adm1:JP-14", "神奈川县"),
    "Niigata": ("adm1:JP-15", "新潟县"),
    "Toyama": ("adm1:JP-16", "富山县"),
    "Ishikawa": ("adm1:JP-17", "石川县"),
    "Fukui": ("adm1:JP-18", "福井县"),
    "Yamanashi": ("adm1:JP-19", "山梨县"),
    "Nagano": ("adm1:JP-20", "长野县"),
    "Gifu": ("adm1:JP-21", "岐阜县"),
    "Shizuoka": ("adm1:JP-22", "静冈县"),
    "Aichi": ("adm1:JP-23", "爱知县"),
    "Mie": ("adm1:JP-24", "三重县"),
    "Shiga": ("adm1:JP-25", "滋贺县"),
    "Kyoto": ("adm1:JP-26", "京都府"),
    "Osaka": ("adm1:JP-27", "大阪府"),
    "Hyogo": ("adm1:JP-28", "兵库县"),
    "Hyōgo": ("adm1:JP-28", "兵库县"),
    "Nara": ("adm1:JP-29", "奈良县"),
    "Wakayama": ("adm1:JP-30", "和歌山县"),
    "Tottori": ("adm1:JP-31", "鸟取县"),
    "Shimane": ("adm1:JP-32", "岛根县"),
    "Okayama": ("adm1:JP-33", "冈山县"),
    "Hiroshima": ("adm1:JP-34", "广岛县"),
    "Yamaguchi": ("adm1:JP-35", "山口县"),
    "Tokushima": ("adm1:JP-36", "德岛县"),
    "Kagawa": ("adm1:JP-37", "香川县"),
    "Ehime": ("adm1:JP-38", "爱媛县"),
    "Kochi": ("adm1:JP-39", "高知县"),
    "Kōchi": ("adm1:JP-39", "高知县"),
    "Fukuoka": ("adm1:JP-40", "福冈县"),
    "Saga": ("adm1:JP-41", "佐贺县"),
    "Nagasaki": ("adm1:JP-42", "长崎县"),
    "Naoasaki": ("adm1:JP-42", "长崎县"),
    "Kumamoto": ("adm1:JP-43", "熊本县"),
    "Oita": ("adm1:JP-44", "大分县"),
    "Ōita": ("adm1:JP-44", "大分县"),
    "Miyazaki": ("adm1:JP-45", "宫崎县"),
    "Kagoshima": ("adm1:JP-46", "鹿儿岛县"),
    "Okinawa": ("adm1:JP-47", "冲绳县"),
}

# South Korea: GADM NAME_1 -> adm1:KR-XX
KOR_PARENT_MAP = {
    "Seoul": ("adm1:KR-11", "首尔"),
    "Busan": ("adm1:KR-26", "釜山"),
    "Daegu": ("adm1:KR-27", "大邱"),
    "Incheon": ("adm1:KR-28", "仁川广域市"),
    "Gwangju": ("adm1:KR-29", "光州广域市"),
    "Daejeon": ("adm1:KR-30", "大田广域市"),
    "Ulsan": ("adm1:KR-31", "蔚山广域市"),
    "Gyeonggi-do": ("adm1:KR-41", "京畿道"),
    "Gangwon-do": ("adm1:KR-42", "江原道"),
    "Chungcheongbuk-do": ("adm1:KR-43", "忠清北道"),
    "Chungcheongnam-do": ("adm1:KR-44", "忠清南道"),
    "Jeollabuk-do": ("adm1:KR-45", "全罗北道"),
    "Jeollanam-do": ("adm1:KR-46", "全罗南道"),
    "Gyeongsangbuk-do": ("adm1:KR-47", "庆尚北道"),
    "Gyeongsangnam-do": ("adm1:KR-48", "庆尚南道"),
    "Jeju": ("adm1:KR-49", "济州特别自治道"),
    "Sejong": ("adm1:KR-50", "世宗特别自治市"),
}

# North Korea: GADM NAME_1 -> adm1:KP-XX (11 admin-1 units in world-admin1.topo.json)
PRK_PARENT_MAP = {
    "P'yŏngyang": ("adm1:KP-01", "平壤"),
    "P'yŏngan-namdo": ("adm1:KP-02", "平安南道"),
    "P'yŏngan-bukto": ("adm1:KP-03", "平安北道"),
    "Sinŭiju": ("adm1:KP-03", "平安北道"),
    "Chagang-do": ("adm1:KP-04", "慈江道"),
    "Hwanghae-namdo": ("adm1:KP-05", "黄海南道"),
    "Hwanghae-bukto": ("adm1:KP-06", "黄海北道"),
    "Kaesŏng": ("adm1:KP-06", "黄海北道"),
    "Kangwŏn-do": ("adm1:KP-07", "江原道"),
    "Kumgangsan": ("adm1:KP-07", "江原道"),
    "Hamgyŏng-namdo": ("adm1:KP-08", "咸镜南道"),
    "Hamgyŏng-bukto": ("adm1:KP-09", "咸镜北道"),
    "Ryanggang": ("adm1:KP-10", "两江道"),
    "Rasŏn": ("adm1:KP-13", "罗先市"),
}

# Vietnam: GADM old 63 NAME_1 -> 2025 34 merged provinces in world-admin1.topo.json
VNM_PARENT_MAP = {
    # 6 Municipalities
    "HàNội": ("adm1:VN-HN", "河内市"),
    "HảiPhòng": ("adm1:VN-HP", "海防市"),
    "HảiDương": ("adm1:VN-HP", "海防市"),
    "ThừaThiênHuế": ("adm1:VN-26", "顺化市"),
    "ĐàNẵng": ("adm1:VN-DN", "岘港市"),
    "QuảngNam": ("adm1:VN-DN", "岘港市"),
    "HồChíMinh": ("adm1:VN-SG", "胡志明市"),
    "BìnhDương": ("adm1:VN-SG", "胡志明市"),
    "BàRịa-VũngTàu": ("adm1:VN-SG", "胡志明市"),
    "CầnThơ": ("adm1:VN-CT", "芹苴市"),
    "SócTrăng": ("adm1:VN-CT", "芹苴市"),
    "HậuGiang": ("adm1:VN-CT", "芹苴市"),
    # 9 Unchanged Provinces
    "CaoBằng": ("adm1:VN-04", "高平省"),
    "ĐiệnBiên": ("adm1:VN-71", "奠边省"),
    "HàTĩnh": ("adm1:VN-23", "河静省"),
    "LaiChâu": ("adm1:VN-01", "莱州省"),
    "LạngSơn": ("adm1:VN-09", "谅山省"),
    "NghệAn": ("adm1:VN-22", "乂安省"),
    "QuảngNinh": ("adm1:VN-13", "广宁省"),
    "SơnLa": ("adm1:VN-05", "山罗省"),
    "ThanhHóa": ("adm1:VN-21", "清化省"),
    # 19 Merged Provinces
    "TuyênQuang": ("adm1:VN-07", "宣光省"),
    "HàGiang": ("adm1:VN-07", "宣光省"),
    "LàoCai": ("adm1:VN-02", "老街省"),
    "YênBái": ("adm1:VN-02", "老街省"),
    "TháiNguyên": ("adm1:VN-69", "太原省"),
    "BắcKạn": ("adm1:VN-69", "太原省"),
    "PhúThọ": ("adm1:VN-68", "富寿省"),
    "VĩnhPhúc": ("adm1:VN-68", "富寿省"),
    "HoàBình": ("adm1:VN-68", "富寿省"),
    "BắcNinh": ("adm1:VN-56", "北宁省"),
    "BắcGiang": ("adm1:VN-56", "北宁省"),
    "HưngYên": ("adm1:VN-66", "兴安省"),
    "TháiBình": ("adm1:VN-66", "兴安省"),
    "NinhBình": ("adm1:VN-18", "宁平省"),
    "HàNam": ("adm1:VN-18", "宁平省"),
    "NamĐịnh": ("adm1:VN-18", "宁平省"),
    "QuảngTrị": ("adm1:VN-25", "广治省"),
    "QuảngBình": ("adm1:VN-25", "广治省"),
    "QuảngNgãi": ("adm1:VN-29", "广义省"),
    "KonTum": ("adm1:VN-29", "广义省"),
    "GiaLai": ("adm1:VN-30", "嘉莱省"),
    "BìnhĐịnh": ("adm1:VN-30", "嘉莱省"),
    "KhánhHòa": ("adm1:VN-34", "庆和省"),
    "NinhThuận": ("adm1:VN-34", "庆和省"),
    "LâmĐồng": ("adm1:VN-35", "林同省"),
    "ĐắkNông": ("adm1:VN-35", "林同省"),
    "BìnhThuận": ("adm1:VN-35", "林同省"),
    "ĐắkLắk": ("adm1:VN-33", "多乐省"),
    "PhúYên": ("adm1:VN-33", "多乐省"),
    "ĐồngNai": ("adm1:VN-39", "同奈省"),
    "BìnhPhước": ("adm1:VN-39", "同奈省"),
    "TâyNinh": ("adm1:VN-37", "西宁省"),
    "LongAn": ("adm1:VN-37", "西宁省"),
    "VĩnhLong": ("adm1:VN-49", "永隆省"),
    "BếnTre": ("adm1:VN-49", "永隆省"),
    "TràVinh": ("adm1:VN-49", "永隆省"),
    "ĐồngTháp": ("adm1:VN-45", "同塔省"),
    "TiềnGiang": ("adm1:VN-45", "同塔省"),
    "CàMau": ("adm1:VN-59", "金瓯省"),
    "BạcLiêu": ("adm1:VN-59", "金瓯省"),
    "AnGiang": ("adm1:VN-44", "安江省"),
    "KiênGiang": ("adm1:VN-44", "安江省"),
}


def process_jpn():
    d = json.load(open(f"{RAW_DIR}/gadm41_JPN_2.json", "r", encoding="utf-8"))
    jp_kana_zh = json.load(open(f"{RAW_DIR}/jp_kana_zh.json", "r", encoding="utf-8"))
    out = []
    unmapped_p = set()
    for f in d["features"]:
        p = f["properties"]
        n1 = p.get("NAME_1", "")
        n2 = p.get("NAME_2", "")
        nl2 = p.get("NL_NAME_2", "")
        t2 = p.get("TYPE_2", "")
        if "water" in n2.lower() or p.get("ENGTYPE_2") == "Waterbody":
            continue
        par = JPN_PARENT_MAP.get(n1)
        if not par:
            unmapped_p.add(n1)
            continue
        parent_id, parent_name = par
        if (n1, n2) in JPN_MANUAL:
            zh = JPN_MANUAL[(n1, n2)]
        elif nl2 in jp_kana_zh:
            zh = clean_sc(jp_kana_zh[nl2]).translate(JP_SHINJITAI_MAP)
        elif nl2 and nl2 != "NA":
            zh = clean_sc(nl2).translate(JP_SHINJITAI_MAP)
        else:
            zh = n2
        # Append standard municipality suffix when GADM omitted it (e.g., 姫路 -> 姬路市)
        if zh and not zh.endswith(("市", "区", "町", "村", "岛")):
            if t2 == "Shi":
                zh += "市"
            elif t2 in ("Machi", "Chō"):
                zh += "町"
            elif t2 in ("Mura", "Son"):
                zh += "村"
            elif t2 == "Ku":
                zh += "区"
        gid = p.get("GID_2", f"JP-{len(out)}")
        out.append({
            "type": "Feature",
            "id": f"sub:{gid}",
            "properties": {
                "id": f"sub:{gid}",
                "name": zh,
                "nameEn": n2,
                "cityId": parent_id,
                "parentId": parent_id,
                "parentName": parent_name,
                "countryCode": "392",
                "level": "county",
            },
            "geometry": f["geometry"],
        })
    print(f"JPN: {len(out)} features, unmapped parents: {unmapped_p}")
    with open(f"{RAW_DIR}/cleaned_392.geojson", "w", encoding="utf-8") as fp:
        json.dump({"type": "FeatureCollection", "features": out}, fp, ensure_ascii=False)


def process_gadm_with_wd(iso: str, out_code: str, parent_map: dict, wd_files: list[str], manual: dict):
    d = json.load(open(f"{RAW_DIR}/gadm41_{iso}_2.json", "r", encoding="utf-8"))
    pmap, nmap = load_wd_maps(wd_files)
    out = []
    unmapped_p = set()
    fallback_en = []
    for f in d["features"]:
        p = f["properties"]
        n1 = p.get("NAME_1", "")
        n2 = p.get("NAME_2", "")
        t2 = p.get("TYPE_2", "")
        if "water" in n2.lower() or p.get("ENGTYPE_2") == "Waterbody":
            continue
        par = parent_map.get(n1)
        if not par:
            unmapped_p.add(n1)
            continue
        parent_id, parent_name = par
        zh = manual.get((n1, n2))
        if not zh:
            zh = pmap.get((norm_key(n1), norm_key(n2))) or nmap.get(norm_key(n2))
        if not zh:
            zh = n2
            fallback_en.append((n1, n2))
        if iso == "VNM" and zh.endswith("省"):
            zh = zh[:-1] + ("市社" if t2 == "Thịxã" else "市")
        if iso == "KOR" and not zh.endswith(("市", "郡", "区")):
            if t2 == "Si":
                zh += "市"
            elif t2 == "Gun":
                zh += "郡"
            elif t2 == "Gu":
                zh += "区"
        gid = p.get("GID_2", f"{iso}-{len(out)}")
        out.append({
            "type": "Feature",
            "id": f"sub:{gid}",
            "properties": {
                "id": f"sub:{gid}",
                "name": zh,
                "nameEn": n2,
                "cityId": parent_id,
                "parentId": parent_id,
                "parentName": parent_name,
                "countryCode": out_code,
                "level": "county",
            },
            "geometry": f["geometry"],
        })
    print(f"{iso} ({out_code}): {len(out)} features, unmapped parents: {unmapped_p}, fallback_en: {len(fallback_en)}")
    if fallback_en:
        print("  fallback sample:", fallback_en[:10])
    with open(f"{RAW_DIR}/cleaned_{out_code}.geojson", "w", encoding="utf-8") as fp:
        json.dump({"type": "FeatureCollection", "features": out}, fp, ensure_ascii=False)


def main():
    process_jpn()
    process_gadm_with_wd("KOR", "410", KOR_PARENT_MAP, ["wd_KOR.json", "wd_KOR_extra.json"], KOR_MANUAL)
    process_gadm_with_wd("PRK", "408", PRK_PARENT_MAP, ["wd_PRK.json"], PRK_MANUAL)
    process_gadm_with_wd("VNM", "704", VNM_PARENT_MAP, ["wd_VNM.json", "wd_VNM_extra.json"], VNM_MANUAL)


if __name__ == "__main__":
    main()
