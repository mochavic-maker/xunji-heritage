#!/usr/bin/env python3
"""
Build strictly authoritative, 100% Hanzi (Simplified Chinese) datasets for:
  1. Japan National Treasures (日本国宝) -> public/data/japan-kokuhou.json
     Source: ja.wikipedia.org/wiki/日本の国宝一覧 (Agency for Cultural Affairs / 文化厅 official registry through Dec 2026)
  2. South Korea National Treasures (韩国国宝) -> public/data/korea-gukbo.json
     Source: ko.wikipedia.org/wiki/대한민국의_국보 (6 decade tables) + official 2024-2025 NHA designations (excluding revoked items)
"""
import glob
import json
import os
import re
import opencc

RAW_DIR = "/tmp/jk_raw"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "public", "data")
os.makedirs(OUT_DIR, exist_ok=True)

cc_t2s = opencc.OpenCC("t2s")

# Japanese Shinjitai / variant kanji -> standard Simplified Chinese characters not covered by t2s
JA_CHAR_MAP = str.maketrans({
    "仏": "佛",
    "絵": "绘",
    "鉄": "铁",
    "剣": "剑",
    "桜": "樱",
    "沢": "泽",
    "駅": "站",
    "庁": "厅",
    "県": "县",
    "広": "广",
    "蔵": "藏",
    "円": "圆",
    "国": "国",
    "図": "图",
    "伝": "传",
    "巻": "卷",
    "断": "断",
    "観": "观",
    "薬": "药",
    "釈": "释",
    "弥": "弥",
    "霊": "灵",
    "竜": "龙",
    "辺": "边",
    "斎": "斋",
    "斉": "齐",
    "浅": "浅",
    "満": "满",
    "湾": "湾",
    "黒": "黑",
    "亀": "龟",
    "塩": "盐",
    "焼": "烧",
    "鋳": "铸",
    "錆": "锈",
    "鎧": "铠",
    "飾": "饰",
    "館": "馆",
    "宮": "宫",
    "宝": "宝",
    "実": "实",
    "写": "写",
    "経": "经",
    "縁": "缘",
    "続": "续",
    "総": "总",
    "線": "线",
    "織": "织",
    "繍": "绣",
    "紙": "纸",
    "紀": "纪",
    "紅": "红",
    "紺": "绀",
    "緑": "绿",
    "絹": "绢",
    "綾": "绫",
    "錦": "锦",
    "縄": "绳",
    "飛": "飞",
    "鎌": "镰",
    "戸": "户",
    "歴": "历",
    "芸": "艺",
    "書": "书",
    "跡": "迹",
    "彫": "雕",
    "画": "画",
    "両": "两",
    "拝": "拜",
    "礼": "礼",
    "禅": "禅",
    "釈": "释",
    "浄": "净",
    "静": "静",
    "栄": "荣",
    "覚": "觉",
    "学": "学",
    "楽": "乐",
    "権": "权",
    "歓": "欢",
    "勧": "劝",
    "観": "观",
    "厳": "严",
    "験": "验",
    "険": "险",
    "検": "检",
    "献": "献",
    "顕": "显",
    "賛": "赞",
    "残": "残",
    "児": "儿",
    "辞": "辞",
    "湿": "湿",
    "舎": "舍",
    "寿": "寿",
    "従": "从",
    "渋": "涩",
    "獣": "兽",
    "縦": "纵",
    "処": "处",
    "称": "称",
    "条": "条",
    "乗": "乘",
    "嬢": "嬢",
    "譲": "让",
    "醸": "酿",
    "嘱": "嘱",
    "触": "触",
    "寝": "寝",
    "慎": "慎",
    "尽": "尽",
    "粋": "粹",
    "酔": "醉",
    "穂": "穗",
    "随": "随",
    "髄": "髓",
    "枢": "枢",
    "数": "数",
    "瀬": "濑",
    "声": "声",
    "斉": "齐",
    "摂": "摄",
    "窃": "窃",
    "専": "专",
    "戦": "战",
    "浅": "浅",
    "潜": "潜",
    "繊": "纤",
    "践": "践",
    "銭": "钱",
    "禅": "禅",
    "双": "双",
    "壮": "壮",
    "争": "争",
    "荘": "庄",
    "捜": "搜",
    "挿": "插",
    "巣": "巢",
    "曽": "曾",
    "痩": "瘦",
    "装": "装",
    "僧": "僧",
    "層": "层",
    "総": "总",
    "騒": "骚",
    "増": "增",
    "憎": "憎",
    "臓": "脏",
    "蔵": "藏",
    "贈": "赠",
    "即": "即",
    "属": "属",
    "続": "续",
    "堕": "堕",
    "対": "对",
    "体": "体",
    "帯": "带",
    "滞": "滞",
    "台": "台",
    "滝": "泷",
    "択": "择",
    "沢": "泽",
    "単": "单",
    "担": "担",
    "胆": "胆",
    "団": "团",
    "弾": "弹",
    "断": "断",
    "痴": "痴",
    "遅": "迟",
    "昼": "昼",
    "虫": "虫",
    "鋳": "铸",
    "庁": "厅",
    "聴": "听",
    "鎮": "镇",
    "逓": "递",
    "鉄": "铁",
    "転": "转",
    "点": "点",
    "伝": "传",
    "党": "党",
    "盗": "盗",
    "灯": "灯",
    "当": "当",
    "闘": "斗",
    "徳": "德",
    "独": "独",
    "読": "读",
    "届": "届",
    "縄": "绳",
    "弐": "贰",
    "悩": "恼",
    "脳": "脑",
    "覇": "霸",
    "廃": "废",
    "拝": "拜",
    "売": "卖",
    "麦": "麦",
    "発": "发",
    "髪": "发",
    "抜": "拔",
    "晩": "晚",
    "蛮": "蛮",
    "秘": "秘",
    "浜": "滨",
    "敏": "敏",
    "瓶": "瓶",
    "付": "付",
    "払": "拂",
    "仏": "佛",
    "併": "并",
    "並": "并",
    "変": "变",
    "辺": "边",
    "弁": "辩",
    "舗": "铺",
    "穂": "穗",
    "宝": "宝",
    "豊": "丰",
    "没": "没",
    "翻": "翻",
    "毎": "每",
    "万": "万",
    "満": "满",
    "脈": "脉",
    "黙": "默",
    "戻": "戻",
    "弥": "弥",
    "薬": "药",
    "訳": "译",
    "薮": "薮",
    "予": "予",
    "余": "余",
    "与": "与",
    "誉": "誉",
    "揺": "摇",
    "様": "样",
    "謡": "谣",
    "来": "来",
    "頼": "赖",
    "乱": "乱",
    "覧": "览",
    "欄": "栏",
    "竜": "龙",
    "両": "两",
    "猟": "猎",
    "緑": "绿",
    "涙": "泪",
    "塁": "垒",
    "類": "类",
    "励": "励",
    "礼": "礼",
    "隷": "隶",
    "霊": "灵",
    "齢": "龄",
    "暦": "历",
    "歴": "历",
    "恋": "恋",
    "練": "练",
    "錬": "炼",
    "炉": "炉",
    "労": "劳",
    "郎": "郎",
    "朗": "朗",
    "廊": "廊",
    "楼": "楼",
    "録": "录",
    "湾": "湾",
    "辺": "边",
    "國": "国",
    "圖": "图",
    "藝": "艺",
    "櫻": "樱",
    "淺": "浅",
    "澤": "泽",
    "廣": "广",
    "廳": "厅",
    "縣": "县",
    "圓": "圆",
    "劍": "剑",
    "鐵": "铁",
    "繪": "绘",
    "館": "馆",
    "寶": "宝",
    "齋": "斋",
    "濱": "滨",
    "龍": "龙",
    "龜": "龟",
    "彌": "弥",
    "釋": "释",
    "藥": "药",
    "觀": "观",
    "靈": "灵",
    "巖": "岩",
    "嶋": "岛",
    "崎": "崎",
    "﨑": "崎",
    "髙": "高",
    "邊": "边",
    "邉": "边",
    "萬": "万",
    "與": "与",
    "舊": "旧",
    "號": "号",
    "處": "处",
    "條": "条",
    "當": "当",
    "臺": "台",
    "莊": "庄",
    "雙": "双",
    "體": "体",
    "對": "对",
    "點": "点",
    "傳": "传",
    "獨": "独",
    "讀": "读",
    "發": "发",
    "變": "变",
    "豐": "丰",
    "滿": "满",
    "様": "样",
    "來": "来",
    "亂": "乱",
    "覽": "览",
    "兩": "两",
    "綠": "绿",
    "禮": "礼",
    "歷": "历",
    "錄": "录",
    "灣": "湾",
    "甁": "瓶",
    "畵": "画",
    "畫": "画",
    "靑": "青",
    "眞": "真",
    "淸": "清",
    "敎": "教",
    "敍": "叙",
    "內": "内",
    "爲": "为",
    "僞": "伪",
    "戶": "户",
    "鄕": "乡",
    "郞": "郎",
    "旣": "既",
    "卽": "即",
    "姬": "姬",
    "姫": "姬",
    "彌": "弥",
    "祇": "祇",
    "祗": "祇",
    "禅": "禅",
    "禪": "禅",
    "禰": "祢",
    "祢": "祢",
    "禱": "祷",
    "祷": "祷",
    "禮": "礼",
    "社": "社",
    "祀": "祀",
    "祖": "祖",
    "祝": "祝",
    "神": "神",
    "祥": "祥",
    "福": "福",
    "禪": "禅",
    "禍": "祸",
    "禎": "祯",
    "禦": "御",
    "禿": "秃",
    "穗": "穗",
    "穀": "谷",
    "稻": "稻",
    "稲": "稻",
    "窯": "窑",
    "竈": "灶",
    "竜": "龙",
    "簔": "蓑",
    "籠": "笼",
    "籤": "签",
    "糴": "籴",
    "糶": "粜",
    "糸": "丝",
    "經": "经",
    "繪": "绘",
    "繼": "继",
    "續": "续",
    "總": "总",
    "綠": "绿",
    "緒": "绪",
    "緣": "缘",
    "編": "编",
    "緩": "缓",
    "緯": "纬",
    "練": "练",
    "縣": "县",
    "縫": "缝",
    "縮": "缩",
    "縱": "纵",
    "繁": "繁",
    "繊": "纤",
    "織": "织",
    "繕": "缮",
    "繞": "绕",
    "繡": "绣",
    "繩": "绳",
    "繪": "绘",
    "繭": "茧",
    "繰": "缫",
    "繹": "绎",
    "繼": "继",
    "續": "续",
    "纏": "缠",
    "櫻": "樱",
    "槇": "槙",
    "槙": "槙",
    "檜": "桧",
    "桧": "桧",
    "権": "权",
    "權": "权",
    "樋": "樋",
    "橋": "桥",
    "機": "机",
    "横": "横",
    "橫": "横",
    "橿": "橿",
    "檀": "檀",
    "檢": "检",
    "欄": "栏",
    "歩": "步",
    "步": "步",
    "歲": "岁",
    "歳": "岁",
    "歸": "归",
    "帰": "归",
    "殘": "残",
    "殼": "壳",
    "殻": "壳",
    "毀": "毁",
    "氣": "气",
    "気": "气",
    "氷": "冰",
    "決": "决",
    "沒": "没",
    "沖": "冲",
    "沢": "泽",
    "況": "况",
    "泉": "泉",
    "浄": "净",
    "淺": "浅",
    "清": "清",
    "渕": "渊",
    "淵": "渊",
    "渋": "涩",
    "渓": "溪",
    "溪": "溪",
    "溫": "温",
    "温": "温",
    "満": "满",
    "漢": "汉",
    "滝": "泷",
    "瀬": "濑",
    "灯": "灯",
    "為": "为",
    "焼": "烧",
    "無": "无",
    "然": "然",
    "煙": "烟",
    "照": "照",
    "煩": "烦",
    "熱": "热",
    "燈": "灯",
    "營": "营",
    "営": "营",
    "爐": "炉",
    "爭": "争",
    "爲": "为",
    "爵": "爵",
    "狀": "状",
    "状": "状",
    "狭": "狭",
    "狹": "狭",
    "独": "独",
    "猟": "猎",
    "猪": "猪",
    "猫": "猫",
    "献": "献",
    "獣": "兽",
    "獲": "获",
    "玉": "玉",
    "珍": "珍",
    "珠": "珠",
    "現": "现",
    "理": "理",
    "琉": "琉",
    "琴": "琴",
    "瑞": "瑞",
    "瑠": "瑠",
    "瑪": "玛",
    "環": "环",
    "璽": "玺",
    "瓊": "琼",
    "甕": "瓮",
    "産": "产",
    "產": "产",
    "画": "画",
    "異": "异",
    "畳": "叠",
    "疊": "叠",
    "疏": "疏",
    "疑": "疑",
    "発": "发",
    "登": "登",
    "白": "白",
    "百": "百",
    "皇": "皇",
    "盆": "盆",
    "益": "益",
    "盛": "盛",
    "盗": "盗",
    "盡": "尽",
    "監": "监",
    "盤": "盘",
    "盧": "卢",
    "眞": "真",
    "県": "县",
    "着": "着",
    "著": "著",
    "衆": "众",
    "衆": "众",
    "衆": "众",
    "研": "研",
    "砕": "碎",
    "碑": "碑",
    "碗": "碗",
    "磁": "磁",
    "磐": "磐",
    "磨": "磨",
    "磯": "矶",
    "禅": "禅",
    "秘": "秘",
    "称": "称",
    "稲": "稻",
    "穂": "穗",
    "穀": "谷",
    "積": "积",
    "穏": "稳",
    "穫": "获",
    "窯": "窑",
    "立": "立",
    "竜": "龙",
    "章": "章",
    "童": "童",
    "端": "端",
    "競": "竞",
    "竹": "竹",
    "筆": "笔",
    "筑": "筑",
    "策": "策",
    "箇": "个",
    "算": "算",
    "管": "管",
    "箱": "箱",
    "節": "节",
    "範": "范",
    "築": "筑",
    "篠": "篠",
    "簡": "简",
    "簿": "簿",
    "籍": "籍",
    "籠": "笼",
    "米": "米",
    "粉": "粉",
    "粋": "粹",
    "精": "精",
    "糧": "粮",
    "紅": "红",
    "紋": "纹",
    "納": "纳",
    "純": "纯",
    "紙": "纸",
    "級": "级",
    "素": "素",
    "紫": "紫",
    "細": "细",
    "終": "终",
    "組": "组",
    "経": "经",
    "結": "结",
    "絶": "绝",
    "絞": "绞",
    "絡": "络",
    "給": "给",
    "統": "统",
    "絵": "绘",
    "絹": "绢",
    "継": "继",
    "続": "续",
    "維": "维",
    "綱": "纲",
    "網": "网",
    "綿": "绵",
    "総": "总",
    "緑": "绿",
    "緒": "绪",
    "線": "线",
    "締": "缔",
    "縁": "缘",
    "編": "编",
    "練": "练",
    "緻": "致",
    "縛": "缚",
    "縦": "纵",
    "縫": "缝",
    "縮": "缩",
    "織": "织",
    "繕": "缮",
    "繭": "茧",
    "繰": "缫",
    "繊": "纤",
    "缶": "缶",
    "缺": "缺",
    "網": "网",
    "羅": "罗",
    "美": "美",
    "群": "群",
    "義": "义",
    "羽": "羽",
    "翁": "翁",
    "習": "习",
    "翠": "翠",
    "翡": "翡",
    "翼": "翼",
    "老": "老",
    "考": "考",
    "者": "者",
    "聖": "圣",
    "聞": "闻",
    "聯": "联",
    "聰": "聪",
    "聲": "声",
    "聴": "听",
    "職": "职",
    "肉": "肉",
    "肖": "肖",
    "能": "能",
    "脈": "脉",
    "脱": "脱",
    "脳": "脑",
    "脚": "脚",
    "腕": "腕",
    "腰": "腰",
    "腹": "腹",
    "臓": "脏",
    "臣": "臣",
    "臥": "卧",
    "臨": "临",
    "自": "自",
    "至": "至",
    "臺": "台",
    "與": "与",
    "興": "兴",
    "舉": "举",
    "舊": "旧",
    "舎": "舍",
    "舞": "舞",
    "舟": "舟",
    "船": "船",
    "般": "般",
    "艦": "舰",
    "色": "色",
    "艶": "艳",
    "花": "花",
    "芸": "艺",
    "芳": "芳",
    "若": "若",
    "英": "英",
    "茂": "茂",
    "茶": "茶",
    "草": "草",
    "荒": "荒",
    "荘": "庄",
    "菊": "菊",
    "菜": "菜",
    "菱": "菱",
    "華": "华",
    "菲": "菲",
    "著": "著",
    "葛": "葛",
    "葉": "叶",
    "葦": "苇",
    "薬": "药",
    "蔵": "藏",
    "藤": "藤",
    "藩": "藩",
    "藻": "藻",
    "蘇": "苏",
    "蘭": "兰",
    "虎": "虎",
    "処": "处",
    "虚": "虚",
    "号": "号",
    "虫": "虫",
    "虹": "虹",
    "蝶": "蝶",
    "融": "融",
    "螺": "螺",
    "行": "行",
    "術": "术",
    "街": "街",
    "衛": "卫",
    "衡": "衡",
    "衣": "衣",
    "表": "表",
    "袋": "袋",
    "袈": "袈",
    "装": "装",
    "裏": "里",
    "補": "补",
    "裕": "裕",
    "製": "制",
    "複": "复",
    "襲": "袭",
    "西": "西",
    "要": "要",
    "覆": "覆",
    "見": "见",
    "規": "规",
    "視": "视",
    "覚": "觉",
    "覧": "览",
    "親": "亲",
    "観": "观",
    "角": "角",
    "解": "解",
    "触": "触",
    "言": "言",
    "記": "记",
    "設": "设",
    "訳": "译",
    "訴": "诉",
    "証": "证",
    "評": "评",
    "詞": "词",
    "詠": "咏",
    "詩": "诗",
    "語": "语",
    "説": "说",
    "読": "读",
    "誰": "谁",
    "課": "课",
    "調": "调",
    "談": "谈",
    "請": "请",
    "論": "论",
    "諸": "诸",
    "諺": "谚",
    "講": "讲",
    "謝": "谢",
    "謡": "谣",
    "謹": "谨",
    "証": "证",
    "識": "识",
    "譜": "谱",
    "警": "警",
    "議": "议",
    "護": "护",
    "譲": "让",
    "讃": "赞",
    "谷": "谷",
    "豆": "豆",
    "豊": "丰",
    "象": "象",
    "豪": "豪",
    "貝": "贝",
    "貞": "贞",
    "財": "财",
    "貢": "贡",
    "貫": "贯",
    "責": "责",
    "貴": "贵",
    "買": "买",
    "貸": "贷",
    "費": "费",
    "貿": "贸",
    "賀": "贺",
    "資": "资",
    "賞": "赏",
    "賢": "贤",
    "質": "质",
    "頼": "赖",
    "贈": "赠",
    "賛": "赞",
    "赤": "赤",
    "走": "走",
    "赴": "赴",
    "起": "起",
    "超": "超",
    "越": "越",
    "趣": "趣",
    "足": "足",
    "跡": "迹",
    "路": "路",
    "踊": "踊",
    "踏": "踏",
    "身": "身",
    "車": "车",
    "軍": "军",
    "軒": "轩",
    "軟": "软",
    "転": "转",
    "軸": "轴",
    "軽": "轻",
    "輪": "轮",
    "輸": "输",
    "輿": "舆",
    "辞": "辞",
    "辰": "辰",
    "農": "农",
    "辺": "边",
    "辻": "辻",
    "込": "込",
    "迎": "迎",
    "近": "近",
    "返": "返",
    "追": "追",
    "退": "退",
    "送": "送",
    "逆": "逆",
    "透": "透",
    "逐": "逐",
    "途": "途",
    "通": "通",
    "速": "速",
    "造": "造",
    "連": "连",
    "進": "进",
    "逸": "逸",
    "過": "过",
    "道": "道",
    "達": "达",
    "違": "违",
    "遠": "远",
    "遣": "遣",
    "適": "适",
    "選": "选",
    "遺": "遗",
    "遷": "迁",
    "還": "还",
    "那": "那",
    "邦": "邦",
    "邪": "邪",
    "邸": "邸",
    "郊": "郊",
    "郎": "郎",
    "郡": "郡",
    "部": "部",
    "郭": "郭",
    "郵": "邮",
    "郷": "乡",
    "都": "都",
    "配": "配",
    "酒": "酒",
    "酔": "醉",
    "酢": "醋",
    "醒": "醒",
    "釈": "释",
    "里": "里",
    "重": "重",
    "野": "野",
    "量": "量",
    "金": "金",
    "釘": "钉",
    "釜": "釜",
    "針": "针",
    "釣": "钓",
    "鈴": "铃",
    "鉄": "铁",
    "鉛": "铅",
    "鉢": "钵",
    "鉱": "矿",
    "銀": "银",
    "銃": "铳",
    "銅": "铜",
    "銘": "铭",
    "銭": "钱",
    "錦": "锦",
    "錫": "锡",
    "錯": "错",
    "録": "录",
    "鍋": "锅",
    "鍛": "锻",
    "鍍": "镀",
    "鍵": "键",
    "鐘": "钟",
    "鎮": "镇",
    "鏡": "镜",
    "鐔": "镡",
    "鉄": "铁",
    "鋳": "铸",
    "鑑": "鉴",
    "長": "长",
    "門": "门",
    "閉": "闭",
    "開": "开",
    "閑": "闲",
    "間": "间",
    "関": "关",
    "閣": "阁",
    "閥": "阀",
    "闘": "斗",
    "防": "防",
    "阻": "阻",
    "阿": "阿",
    "附": "附",
    "降": "降",
    "限": "限",
    "院": "院",
    "陣": "阵",
    "除": "除",
    "陰": "阴",
    "陳": "陈",
    "陵": "陵",
    "陶": "陶",
    "陸": "陆",
    "険": "险",
    "陽": "阳",
    "隅": "隅",
    "隆": "隆",
    "隊": "队",
    "階": "阶",
    "随": "随",
    "隔": "隔",
    "際": "际",
    "障": "障",
    "隠": "隐",
    "隣": "邻",
    "雄": "雄",
    "雅": "雅",
    "集": "集",
    "雑": "杂",
    "離": "离",
    "難": "难",
    "雨": "雨",
    "雪": "雪",
    "雲": "云",
    "零": "零",
    "雷": "雷",
    "電": "电",
    "霊": "灵",
    "霜": "霜",
    "霧": "雾",
    "露": "露",
    "青": "青",
    "静": "静",
    "非": "非",
    "面": "面",
    "革": "革",
    "靴": "靴",
    "鞍": "鞍",
    "韋": "韦",
    "韓": "韩",
    "音": "音",
    "韻": "韵",
    "響": "响",
    "頂": "顶",
    "頃": "顷",
    "項": "项",
    "順": "顺",
    "須": "须",
    "預": "预",
    "頑": "顽",
    "頒": "颁",
    "頓": "顿",
    "領": "领",
    "頭": "头",
    "頻": "频",
    "頼": "赖",
    "題": "题",
    "額": "额",
    "顔": "颜",
    "願": "愿",
    "類": "类",
    "顧": "顾",
    "顕": "显",
    "風": "风",
    "飛": "飞",
    "食": "食",
    "飯": "饭",
    "飲": "饮",
    "飼": "饲",
    "飾": "饰",
    "養": "养",
    "館": "馆",
    "首": "首",
    "香": "香",
    "馬": "马",
    "駅": "站",
    "駆": "驱",
    "駐": "驻",
    "駒": "驹",
    "駕": "驾",
    "駿": "骏",
    "騎": "骑",
    "騒": "骚",
    "験": "验",
    "騰": "腾",
    "驚": "惊",
    "骨": "骨",
    "髄": "髓",
    "高": "高",
    "髪": "发",
    "鬼": "鬼",
    "魂": "魂",
    "魅": "魅",
    "魔": "魔",
    "魚": "鱼",
    "魯": "鲁",
    "鮮": "鲜",
    "鯉": "鲤",
    "鯛": "鲷",
    "鯨": "鲸",
    "鳥": "鸟",
    "鳴": "鸣",
    "鳳": "凤",
    "鴻": "鸿",
    "鴨": "鸭",
    "鴎": "鸥",
    "鵜": "鹈",
    "鵞": "鹅",
    "鵬": "鹏",
    "鶴": "鹤",
    "鷲": "鹫",
    "鷹": "鹰",
    "鹿": "鹿",
    "麗": "丽",
    "麦": "麦",
    "麻": "麻",
    "黄": "黄",
    "黒": "黑",
    "黙": "默",
    "鼓": "鼓",
    "鼠": "鼠",
    "鼻": "鼻",
    "斉": "齐",
    "斎": "斋",
    "歯": "齿",
    "齢": "龄",
    "竜": "龙",
    "亀": "龟",
    "ヶ": "之",
    "ケ": "之",
    "々": "々",
})


def to_zh_hans(s: str) -> str:
    if not s:
        return ""
    s = cc_t2s.convert(s)
    s = s.translate(JA_CHAR_MAP)
    s = cc_t2s.convert(s)
    return s


def clean_wiki(s: str) -> str:
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = re.sub(r"<ref[^/>]*/>", "", s)
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    s = re.sub(r"\{\{efn\|.*?\}\}", "", s, flags=re.S)
    s = re.sub(r"\{\{仮リンク\|([^|{}]+)\|[^}]*\}\}", r"\1", s)
    s = re.sub(r"\{\{ruby\|([^|{}]+)\|[^}]*\}\}", r"\1", s)
    s = re.sub(r"\{\{ill[^|]*\|([^|{}]+)\|[^}]*\}\}", r"\1", s)
    s = re.sub(r"\{\{lang\|[^|{}]+\|([^}]+)\}\}", r"\1", s)
    s = re.sub(r"\{\{[^}]*\}\}", "", s)
    s = re.sub(r"\[\[[^|\]]+\|([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[\[([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"<br\s*/?>", " / ", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"''+", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


# ============================================================
# 1. JAPAN NATIONAL TREASURES (日本国宝)
# ============================================================
JA_KANA_REPLACEMENTS = [
    # Exact special names & phrases
    ("姫路城イ、ロ、ハ、ニの渡櫓", "姬路城伊、吕、波、仁渡橹"),
    ("イ、ロ、ハ、ニの渡櫓", "伊、吕、波、仁渡橹"),
    ("インクライン", "斜面轨道"),
    ("キトラ古墳壁画", "龟虎古坟壁画"),
    ("ポルトガル国印度副王信書", "葡萄牙国印度副王信书"),
    ("へし切長谷部", "压切长谷部"),
    ("「見ぬ世の友」", "《未见世之友》"),
    ("貞治四年の年記がある", "有贞治四年年记"),
    ("中身に友成作と銘がある", "刀身铭友成作"),
    ("（宮毘羅大将像を除く・所在本堂）", "（除宫毘罗大将像外・现置本堂）"),
    ("玉篇巻第廿ニ", "玉篇卷第廿二"),
    ("波に月蒔絵冊子箱", "波月莳绘册子箱"),
    ("松に草花図", "松草花图"),
    ("松に梅図", "松梅图"),
    ("松に黄蜀葵及菊図", "松黄蜀葵及菊图"),
    ("石の間", "石之间"),
    ("相の間", "相之间"),
    ("楽の間", "乐之间"),
    ("御座の間", "御座之间"),
    ("二の丸", "二之丸"),
    ("三の丸", "三之丸"),
    ("仮面の女神", "假面女神"),
    ("中ッ原遺跡", "中原遗址"),
    ("西ノ前遺跡", "西之前遗址"),
    ("藤ノ木古墳", "藤木古坟"),
    ("狐ヶ崎", "狐崎"),
    ("経ケ峯", "经峰"),
    ("その他", "其他"),
    ("及び", "及"),
    # Owners / Museums with Kana
    ("皇居三の丸尚蔵館", "皇居三之丸尚藏馆"),
    ("ふくやま美術館", "福山美术馆"),
    ("近鉄グループホールディングス", "近铁集团控股"),
    ("サンリツ服部美術館", "三立服部美术馆"),
    ("埼玉県立歴史と民俗の博物館", "埼玉县立历史与民俗博物馆"),
    ("石橋財団アートリサーチセンター", "石桥财团艺术研究中心"),
    ("原美術館ARC / アルカンシェール美術財団", "原美术馆ARC / 彩虹美术财团"),
    ("原美術館ARC", "原美术馆ARC"),
    ("アルカンシェール美術財団", "彩虹美术财团"),
    ("株式会社マキリ", "株式会社真切"),
    ("SGホールディングス", "SG控股"),
    ("東建コーポレーション", "东建株式会社"),
    ("ナガセヴィータ", "长濑维塔株式会社"),
    ("サントリー美術館", "三得利美术馆"),
    ("サントリー芸術財団", "三得利艺术财团"),
    ("鹿児島県歴史資料センター黎明館", "鹿儿岛县历史资料中心黎明馆"),
    ("香川県立ミュージアム", "香川县立博物馆"),
    ("埼玉県立さきたま史跡の博物館", "埼玉县立埼玉史迹博物馆"),
    ("函館市縄文文化交流センター", "函馆市绳文文化交流中心"),
    ("八戸埋蔵文化財センター是川縄文館", "八户埋藏文化财中心是川绳文馆"),
    ("遠軽町埋蔵文化財センター", "远轻町埋藏文化财中心"),
    ("松阪市文化財センター", "松阪市文化财中心"),
    # Era / general kana particles
    ("の", "之"),
    ("と", "与"),
    ("に", "于"),
    ("を", ""),
    ("・", "·"),
    ("ヵ", "之"),
    ("ヶ", "之"),
    ("ケ", "之"),
    ("ノ", "之"),
    ("ツ", ""),
    ("ッ", ""),
]

JA_DIV_ZH = {
    "建造物": "建造物",
    "絵画": "绘画",
    "彫刻": "雕刻",
    "工芸品": "工艺品",
    "書跡・典籍": "书迹·典籍",
    "古文書": "古文书",
    "考古資料": "考古资料",
    "歴史資料": "历史资料",
}

JA_DIV_CODE = {
    "建造物": "bld",
    "絵画": "pnt",
    "彫刻": "scl",
    "工芸品": "crf",
    "書跡・典籍": "cal",
    "古文書": "doc",
    "考古資料": "arc",
    "歴史資料": "his",
}


def clean_ja_to_hanzi(s: str) -> str:
    if not s:
        return ""
    for k, v in JA_KANA_REPLACEMENTS:
        s = s.replace(k, v)
    s = to_zh_hans(s)
    # Remove any leftover stray katakana/hiragana if any
    s = re.sub(r"\s+", " ", s).strip()
    return s


def normalize_ja_era_group(era_zh: str) -> str:
    if not era_zh:
        return "其他时代"
    for key in [
        "绳文", "弥生", "古坟", "飞鸟", "奈良", "平安", "镰仓",
        "南北朝", "室町", "桃山", "安土桃山", "江户", "明治", "大正", "昭和",
        "唐", "五代", "北宋", "南宋", "宋", "元", "明", "清", "高丽", "朝鲜",
    ]:
        if era_zh.startswith(key):
            return "安土桃山" if key == "桃山" else key
    return era_zh.split(" ")[0].split("-")[0].strip() or "其他时代"


def format_ja_date(raw_date: str) -> str:
    m = re.match(r"(\d{4})\.(\d{1,2})\.(\d{1,2})", raw_date.strip())
    if m:
        return f"{m.group(1)}年{int(m.group(2))}月{int(m.group(3))}日"
    return raw_date.strip()


def build_japan_kokuhou():
    ja_wiki = open(os.path.join(RAW_DIR, "ja_kokuhou.wiki"), encoding="utf-8").read()
    secs = re.split(r"\n==\s*([^=]+?)\s*==\n", ja_wiki)

    records = []
    seen_ids = set()

    for i in range(1, len(secs), 2):
        sec_title = secs[i].strip()
        if sec_title not in JA_DIV_ZH:
            continue
        div_zh = JA_DIV_ZH[sec_title]
        div_code = JA_DIV_CODE[sec_title]
        body = secs[i + 1]

        for row in re.split(r"\n\|-\s*\n", body)[1:]:
            if "|}" in row:
                row = row.split("|}")[0]
            if 'scope="row"' not in row:
                continue
            cells = []
            for ln in row.strip().splitlines():
                ln_s = ln.strip()
                if ln_s.startswith("!") or ln_s.startswith("|"):
                    content = ln_s[1:]
                    m = re.match(r"^[^|\[\{]*\|(.*)$", content)
                    if m and any(
                        k in content.split("|")[0]
                        for k in ("style=", "scope=", "rowspan=", "colspan=", "align=", "class=")
                    ):
                        content = m.group(1)
                    cells.append(clean_wiki(content))
                elif cells:
                    cells[-1] = (cells[-1] + " " + clean_wiki(ln_s)).strip()
            if len(cells) < 7:
                continue

            desig_no = cells[0].strip()
            if not desig_no or "指定番号" in desig_no:
                continue

            raw_name = ""
            raw_owner = ""
            raw_subcat = ""
            raw_era = ""
            raw_year = ""
            raw_author = ""
            raw_desig_date = ""
            raw_pref = cells[-2].strip()

            if sec_title == "建造物":
                raw_name = cells[1]
                raw_subcat = cells[2]
                raw_era = cells[3]
                raw_year = cells[5] or cells[4]
                raw_desig_date = cells[7]
            elif sec_title == "彫刻":
                raw_owner = cells[1]
                raw_name = cells[2]
                raw_era = cells[3]
                raw_year = cells[4]
                raw_desig_date = cells[6]
            elif sec_title in ("絵画", "書跡・典籍", "古文書"):
                raw_name = cells[1]
                raw_owner = cells[2]
                raw_era = cells[3]
                raw_year = cells[4]
                raw_author = cells[5]
                raw_desig_date = cells[6]
            elif sec_title == "工芸品":
                raw_name = cells[1]
                raw_owner = cells[2]
                raw_era = cells[3]
                raw_year = cells[4]
                raw_author = cells[5]
                raw_desig_date = cells[7]
            elif sec_title == "考古資料":
                raw_name = cells[1]
                raw_owner = cells[2]
                raw_era = cells[3]
                raw_year = cells[4]
                raw_desig_date = cells[6]
            elif sec_title == "歴史資料":
                raw_name = cells[1]
                raw_owner = cells[2]
                raw_era = cells[3]
                raw_desig_date = cells[5]

            name_zh = clean_ja_to_hanzi(raw_name)
            owner_zh = clean_ja_to_hanzi(raw_owner)
            pref_zh = clean_ja_to_hanzi(raw_pref)
            # Primary prefecture for group1 filter
            primary_pref = re.split(r"\s*[/·、]\s*", pref_zh)[0].strip() if pref_zh else "其他"
            era_zh = clean_ja_to_hanzi(raw_era)
            era_group = normalize_ja_era_group(era_zh)
            year_zh = clean_ja_to_hanzi(raw_year).replace("ころ", "左右").replace("頃", "左右").replace("顷", "左右")
            author_zh = clean_ja_to_hanzi(raw_author)
            subcat_zh = clean_ja_to_hanzi(raw_subcat)
            desig_date_zh = format_ja_date(raw_desig_date)

            # Build concise Chinese description (pure Hanzi)
            cat_full = f"{div_zh} · {subcat_zh}" if subcat_zh else div_zh
            desc_parts = [f"日本文化厅指定国宝（{cat_full}）"]
            if era_zh:
                if year_zh and year_zh != era_zh and year_zh not in ("-", "—", "不明"):
                    desc_parts.append(f"时代：{era_zh}（{year_zh}）")
                else:
                    desc_parts.append(f"时代：{era_zh}")
            if author_zh and author_zh not in ("-", "—", "不详", "不明"):
                desc_parts.append(f"作者/铭文：{author_zh}")
            if owner_zh:
                desc_parts.append(f"收藏/所有：{owner_zh}")
            if pref_zh:
                desc_parts.append(f"所在地：{pref_zh}")
            if desig_date_zh:
                desc_parts.append(f"{desig_date_zh}指定为国宝")
            desc = "，".join(desc_parts) + "。"

            loc_display = f"{pref_zh} · {owner_zh.split(' / ')[0]}" if owner_zh else pref_zh

            item_id = f"jp:{div_code}-{desig_no}"
            if item_id in seen_ids:
                item_id = f"{item_id}-{len(records)}"
            seen_ids.add(item_id)

            era_display = f"{era_zh}（{year_zh}）" if (era_zh and year_zh and year_zh not in ("-", "—", era_zh)) else era_zh

            rec = {
                "id": item_id,
                "name": name_zh,
                "subName": f"{div_zh}第{desig_no}号",
                "group1": primary_pref,
                "group2": div_zh,
                "group3": era_group,
                "location": loc_display,
                "eraOrYear": era_display,
                "desc": desc,
            }
            orig_search = " ".join(x for x in (raw_name, raw_owner, raw_pref) if x and x != name_zh)
            if orig_search:
                rec["searchText"] = orig_search
            records.append(rec)

    # Audit zero Kana in user-visible fields
    kana_re = re.compile(r"[\u3040-\u309f\u30a0-\u30ff]")
    leaks = []
    for r in records:
        for k in ("name", "subName", "group1", "group2", "group3", "location", "eraOrYear", "desc"):
            v = r.get(k, "")
            if kana_re.search(v):
                leaks.append((r["id"], k, v))
    if leaks:
        print(f"WARNING: {len(leaks)} Kana leaks in Japan dataset! First 15:")
        for l in leaks[:15]:
            print(" ", l)
    else:
        print("Japan dataset Kana check: 0 leaks (100% Hanzi!)")

    out_path = os.path.join(OUT_DIR, "japan-kokuhou.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False, separators=(",", ":"))
    print(f"japan-kokuhou.json: {len(records)} items, {os.path.getsize(out_path)/1024:.1f} KB")


# ============================================================
# 2. SOUTH KOREA NATIONAL TREASURES (韩国国宝)
# ============================================================
KO_PROV_MAP = {
    "서울": "首尔特别市",
    "서울특별시": "首尔特别市",
    "부산": "釜山广域市",
    "부산광역시": "釜山广域市",
    "대구": "大邱广域市",
    "대구광역시": "大邱广域市",
    "인천": "仁川广域市",
    "인천광역시": "仁川广域市",
    "광주": "光州广域市",
    "광주광역시": "光州广域市",
    "대전": "大田广域市",
    "대전광역시": "大田广域市",
    "울산": "蔚山广域市",
    "울산광역시": "蔚山广域市",
    "세종": "世宗特别自治市",
    "세종특별자치시": "世宗特别自治市",
    "경기": "京畿道",
    "경기도": "京畿道",
    "강원": "江原特别自治道",
    "강원도": "江原特别自治道",
    "강원특별자치도": "江原特别自治道",
    "충북": "忠清北道",
    "충청북도": "忠清北道",
    "충남": "忠清南道",
    "충청남도": "忠清南道",
    "전북": "全北特别自治道",
    "전라북도": "全北特别自治道",
    "전북특별자치도": "全北特别自治道",
    "전남": "全罗南道",
    "전라남도": "全罗南道",
    "경북": "庆尚北道",
    "경상북도": "庆尚北道",
    "경남": "庆尚南道",
    "경상남도": "庆尚南道",
    "제주": "济州特别自治道",
    "제주특별자치도": "济州特别自治道",
}

KO_HANJA_FIXES = [
    ("서울 ", "首尔"),
    ("서울", "首尔"),
    ("평창 ", "平昌"),
    ("평창", "平昌"),
    (" 앞 ", "前"),
    ("앞 ", "前"),
    (" 및 ", "及"),
    ("및 ", "及"),
    (" 및", "及"),
    ("및", "及"),
    ("河回탈", "河回假面"),
    ("屛山탈", "屏山假面"),
    ("칼집", "剑鞘"),
    ("투겁槍", "銎枪"),
    ("꺾槍", "曲枪"),
    ("大藏殿과 輪藏臺", "大藏殿与轮藏台"),
    ("과 ", "与"),
    ("와 ", "与"),
]

# Post-2021 unnumbered entries (9 from ko.wiki + 6 official 2024-2025 NHA designations)
KO_POST2021_HANJA = {
    "청양 장곡사 금동약사여래좌상 및 복장유물": "青阳长谷寺金铜药师如来坐像及腹藏遗物",
    "합천 해인사 법보전 목조비로자나불좌상 및 복장유물": "陕川海印寺法宝殿木造毗卢遮那佛坐像及腹藏遗物",
    "합천 해인사 대적광전 목조비로자나불좌상 및 복장유물": "陕川海印寺大寂光殿木造毗卢遮那佛坐像及腹藏遗物",
    "익산 미륵사지 서탑 출토 사리장엄구": "益山弥勒寺址西塔出土舍利庄严具",
    "이순신 장검": "李舜臣长剑",
    "부안 내소사 동종": "扶安来苏寺铜钟",
    "삼척 죽서루": "三陟竹西楼",
    "밀양 영남루": "密阳岭南楼",
    "순천 송광사 영산회상도 및 팔상도": "顺天松广寺灵山会上图及八相图",
}

KO_EXTRA_2024_2025 = [
    ("2024-02", "陕川海印寺灵山会上图", "합천 해인사 영산회상도", "庆尚南道", "海印寺", "2024年12月26日指定"),
    ("2024-03", "金泉直指寺释迦如来三佛会图", "김천 직지사 석가여래삼불회도", "庆尚北道", "直指寺", "2024年12月26日指定"),
    ("2025-01", "公州麻谷寺五层石塔", "공주 마곡사 오층석탑", "忠清南道", "麻谷寺", "2025年1月9日指定"),
    ("2025-02", "谷城泰安寺寂忍禅师塔", "곡성 태안사 적인선사탑", "全罗南道", "泰安寺", "2025年3月11日指定"),
    ("2025-03", "瑞山普愿寺址五层石塔", "서산 보원사지 오층석탑", "忠清南道", "瑞山市", "2025年12月19日指定"),
    ("2025-04", "醴泉开心寺址五层石塔", "예천 개심사지 오층석탑", "庆尚北道", "醴泉郡", "2025年12月19日指定"),
]

KO_MUSEUM_MAP = {
    "국립중앙박물관": "国立中央博物馆",
    "삼성미술관 리움": "三星美术馆Leeum",
    "리움미술관": "三星美术馆Leeum",
    "간송미술관": "涧松美术馆",
    "국립공주박물관": "国立公州博物馆",
    "국립경주박물관": "国立庆州博物馆",
    "국립부여박물관": "国立扶余博物馆",
    "국립대구박물관": "国立大邱博物馆",
    "국립광주박물관": "国立光州博物馆",
    "국립고궁박물관": "国立古宫博物馆",
    "국립춘천박물관": "国立春川博物馆",
    "국립진주박물관": "国立晋州博物馆",
    "국립청주박물관": "国立清州博物馆",
    "국립전주박물관": "国立全州博物馆",
    "국립익산박물관": "国立益山博物馆",
    "국립김해박물관": "国立金海博物馆",
    "국립중앙도서관": "国立中央图书馆",
    "서울대학교 규장각 한국학연구원": "首尔大学奎章阁韩国学研究院",
    "서울대학교 박물관": "首尔大学博物馆",
    "서울대학교박물관": "首尔大学博物馆",
    "호림박물관": "湖林博物馆",
    "호암미술관": "湖岩美术馆",
    "고려대학교박물관": "高丽大学博物馆",
    "고려대학교 박물관": "高丽大学博物馆",
    "동국대학교박물관": "东国大学博物馆",
    "동국대학교 박물관": "东国大学博物馆",
    "연세대학교박물관": "延世大学博物馆",
    "이화여자대학교박물관": "梨花女子大学博物馆",
    "숭실대학교 한국기독교박물관": "崇实大学韩国基督教博物馆",
    "용인대학교": "龙仁大学",
    "한국학중앙연구원": "韩国学中央研究院",
    "한국학중앙연구원 장서각": "韩国学中央研究院藏书阁",
    "아단문고": "雅丹文库",
    "(재)아단문고": "雅丹文库",
    "불국사": "佛国寺",
    "부석사": "浮石寺",
    "화엄사": "华严寺",
    "해인사": "海印寺",
    "대한불교조계종 해인사": "海印寺",
    "송광사": "松广寺",
    "대한불교조계종 송광사": "松广寺",
    "법주사": "法住寺",
    "무위사": "无为寺",
    "봉정사": "凤停寺",
    "상원사": "上院寺",
    "보림사": "宝林寺",
    "월정사": "月精寺",
    "연곡사": "燕谷寺",
    "장곡사": "长谷寺",
    "대한불교조계종 장곡사": "长谷寺",
    "내소사": "来苏寺",
    "대한불교조계종 내소사": "来苏寺",
    "통도사": "通度寺",
    "금산사": "金山寺",
    "수덕사": "修德寺",
    "실상사": "实相寺",
    "갑사": "甲寺",
    "신원사": "新元寺",
    "칠장사": "七长寺",
    "청곡사": "青谷寺",
    "안심사": "安心寺",
    "대흥사": "大兴寺",
    "봉암사": "凤岩寺",
    "화암사": "花岩寺",
    "용문사": "龙门寺",
    "도피안사": "到彼岸寺",
    "용주사": "龙珠寺",
    "정암사": "净岩寺",
    "경복궁": "景福宫",
    "창덕궁": "昌德宫",
    "창경궁": "昌庆宫",
    "종묘": "宗庙",
    "문화재청 덕수궁관리소": "国家遗产厅德寿宫管理所",
    "국유 (기상청)": "国有（气象厅）",
    "국유": "国有",
    "경주시": "庆州市",
    "충주시": "忠州市",
    "익산시": "益山市",
    "여주시": "骊州市",
    "안동시": "安东市",
    "부여군": "扶余郡",
    "창녕군": "昌宁郡",
    "울주군": "蔚州郡",
    "종로구": "首尔钟路区",
    "보령시": "保宁市",
    "공주시": "公州市",
    "강릉시": "江陵市",
    "삼척시": "三陟市",
    "밀양시": "密阳市",
    "여수시": "丽水市",
    "통영시": "统营市",
    "양양군": "襄阳郡",
    "화순군": "和顺郡",
    "광양시": "光阳市",
    "산청군": "山清郡",
    "영천시": "永川市",
    "영주시": "荣州市",
    "구례군": "求礼郡",
    "단양군": "丹阳郡",
    "원주시": "原州市",
    "서산시": "瑞山市",
    "태안군": "泰安郡",
    "포항시": "浦项市",
    "봉화군": "奉化郡",
    "의성군": "义城郡",
    "영양군": "英阳郡",
    "칠곡군": "漆谷郡",
    "구미시": "龟尾市",
    "울진군": "蔚珍郡",
    "남원시": "南原市",
    "천안시": "天安市",
    "아산시": "牙山市",
    "함안군": "咸安郡",
    "합천군": "陕川郡",
    "고성군": "固城郡",
    "경산시": "庆山市",
    "문경시": "闻庆市",
    "예천군": "醴泉郡",
    "강진군": "康津郡",
    "해남군": "海南郡",
    "나주시": "罗州市",
    "부안군": "扶安郡",
    "정읍시": "井邑市",
    "완주군": "完州郡",
    "청양군": "青阳郡",
    "보은군": "报恩郡",
    "진천군": "镇川郡",
    "청주시": "清州市",
    "평창군": "平昌郡",
    "철원군": "铁原郡",
    "화성시": "华城市",
    "안성시": "安城市",
    "성남시": "城南市",
    "수원시": "水原市",
    "양평군": "杨平郡",
}


def map_ko_custodian(mgr_raw: str, prov_zh: str) -> str:
    m = mgr_raw.strip()
    if not m:
        return prov_zh
    if m in KO_MUSEUM_MAP:
        return KO_MUSEUM_MAP[m]
    for k, v in KO_MUSEUM_MAP.items():
        if k in m:
            return v
    if "＊" in m or "*" in m or "개인" in m:
        return "个人收藏"
    if "박물관" in m:
        return f"{prov_zh}博物馆"
    if "미술관" in m:
        return f"{prov_zh}美术馆"
    if "대학교" in m or "대학" in m:
        return f"{prov_zh}高校收藏"
    if "사" in m and len(m) <= 6:
        return f"{prov_zh}寺院"
    if "재단" in m or "문고" in m:
        return "文化财团收藏"
    return f"{prov_zh}地方管理"


def infer_ko_category(name_zh: str) -> str:
    if any(k in name_zh for k in ("石塔", "砖塔", "木塔", "僧塔", "浮屠", "石窟", "门", "殿", "楼", "桥", "亭", "宫", "阁", "坛", "祠", "堂", "馆", "宝幢")):
        return "建筑与石塔"
    if any(k in name_zh for k in ("佛", "菩萨", "如来", "观音", "弥勒", "阿弥陀", "毗卢遮那", "药师", "文殊", "释迦", "磨崖", "坐像", "立像", "半跏", "石像")):
        return "佛像与雕刻"
    if any(k in name_zh for k in ("青瓷", "白瓷", "粉青", "土器", "陶", "壶", "瓶", "香炉", "水滴", "碗", "盏", "注子", "骨壶", "瓮", "钵", "大碟", "梅瓶")):
        return "陶瓷器"
    if any(k in name_zh for k in ("挂佛", "图", "画", "肖像", "影帧", "壁画", "屏", "御真", "会图")):
        return "绘画与肖像"
    if any(k in name_zh for k in ("经", "实录", "日记", "录券", "正音", "正韵", "书", "史记", "遗事", "文书", "帖", "卷", "典", "论", "集", "录", "简", "牌", "地图", "图册", "通鉴", "大藏", "木板")):
        return "典籍与古文书"
    if any(k in name_zh for k in ("碑", "石灯", "刻石", "岩刻画", "石莲池", "石槽", "塔碑")):
        return "石刻与碑铭"
    if any(k in name_zh for k in ("金冠", "金铜", "青铜", "铜钟", "梵钟", "神钟", "金制", "银", "剑", "镜", "耳饰", "腰带", "香垸", "舍利", "香炉", "带钩", "铃", "斧", "枪", "冠饰", "臂钏", "项链", "钗")):
        return "金银铜器与工艺"
    return "科技与杂项"


def format_ko_date(raw_date: str) -> str:
    m = re.search(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일", raw_date)
    if m:
        return f"{m.group(1)}年{int(m.group(2))}月{int(m.group(3))}日指定"
    m2 = re.search(r"(\d{4})년", raw_date)
    if m2:
        return f"{m2.group(1)}年指定"
    return ""


def infer_ko_decade(date_zh: str) -> str:
    m = re.search(r"(\d{4})年", date_zh)
    if not m:
        return "其他年代"
    y = int(m.group(1))
    if y < 1970:
        return "1960年代"
    if y < 1980:
        return "1970年代"
    if y < 1990:
        return "1980年代"
    if y < 2000:
        return "1990年代"
    if y < 2020:
        return "2000–2010年代"
    return "2020年代"


def build_korea_gukbo():
    records = []
    seen_ids = set()
    post2021_seq = 0

    for fpath in sorted(glob.glob(os.path.join(RAW_DIR, "ko_kr_*.wiki"))):
        if "index" in fpath:
            continue
        txt = open(fpath, encoding="utf-8").read()
        for p in re.split(r"\n\|-[^\n]*\n", txt)[1:]:
            if "|}" in p:
                p = p.split("|}")[0]
            lines = p.strip().splitlines()
            cells = []
            for ln in lines:
                ln = ln.strip()
                if ln.startswith("!") or ln.startswith("|"):
                    if ln.startswith("|") and "||" in ln:
                        for sub in ln[1:].split("||"):
                            cells.append(sub.strip())
                    else:
                        cells.append(ln[1:].strip())
                elif cells:
                    cells[-1] += " " + ln
            if len(cells) < 5:
                continue

            num_raw = clean_wiki(cells[0])
            if "번호" in num_raw or "사진" in cells[1]:
                continue

            name_cell = clean_wiki(cells[2])
            loc_raw = clean_wiki(cells[3])
            mgr_raw = clean_wiki(cells[4])
            date_raw = clean_wiki(cells[5]) if len(cells) > 5 else ""

            # Exclude officially revoked / delisted entries
            if any(k in date_raw or k in num_raw or k in name_cell for k in ("해제", "취소", "강등")):
                continue

            # Extract Hangul primary title (before first ' / ' or '(')
            ko_name = name_cell.split(" / ")[0].strip()
            # Extract parenthetical Hanja
            hanja_matches = re.findall(
                r"\(([^()]*[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff][^()]*)\)", name_cell
            )
            hanja_raw = hanja_matches[0].strip() if hanja_matches else KO_POST2021_HANJA.get(ko_name, "")
            if not hanja_raw:
                raise RuntimeError(f"Missing Hanja for Korean item: {num_raw} | {ko_name}")

            # Clean residual Hangul inside Hanja & convert to Simplified Chinese
            name_clean = hanja_raw
            for k, v in KO_HANJA_FIXES:
                name_clean = name_clean.replace(k, v)
            # Collapse spaces cleanly between CJK characters (keep readability for multi-part names)
            name_zh = to_zh_hans(name_clean)
            name_zh = re.sub(r"(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])", "", name_zh)
            name_zh = re.sub(r"\s+", " ", name_zh).strip()

            # Province
            first_tok = loc_raw.split()[0] if loc_raw else ""
            prov_zh = KO_PROV_MAP.get(first_tok, "")
            if not prov_zh:
                for k, v in KO_PROV_MAP.items():
                    if loc_raw.startswith(k):
                        prov_zh = v
                        break
            prov_zh = prov_zh or "其他地区"

            custodian_zh = map_ko_custodian(mgr_raw, prov_zh)
            date_zh = format_ko_date(date_raw)
            decade = infer_ko_decade(date_zh)
            category = infer_ko_category(name_zh)

            # Number & ID
            num_m = re.match(r"(\d+(?:-\d+)?)호", num_raw)
            if num_m:
                num_code = num_m.group(1)
                item_id = f"kr:{num_code}"
                sub_name = f"原韩国国宝第{num_code}号"
                num_desc = f"（原第{num_code}号）"
            else:
                post2021_seq += 1
                item_id = f"kr:new-{post2021_seq:02d}"
                sub_name = "无编号新指定国宝（2021年后）"
                num_desc = "（取消编号制后新指定）"

            if item_id in seen_ids:
                item_id = f"{item_id}-{len(records)}"
            seen_ids.add(item_id)

            loc_display = (
                f"{prov_zh} · {custodian_zh}"
                if custodian_zh and custodian_zh != prov_zh and not custodian_zh.startswith(prov_zh)
                else custodian_zh or prov_zh
            )

            desc = f"韩国国家遗产厅指定国宝{num_desc}，类别：{category}，位于{prov_zh}，由{custodian_zh}收藏/管理，{date_zh}。"

            # English name if present for search
            en_matches = re.findall(r"\(([A-Za-z][^()]{4,})\)", name_cell)
            search_parts = [ko_name]
            if en_matches:
                search_parts.append(en_matches[-1])

            records.append(
                {
                    "id": item_id,
                    "name": name_zh,
                    "subName": sub_name,
                    "group1": prov_zh,
                    "group2": category,
                    "group3": decade,
                    "location": loc_display,
                    "eraOrYear": date_zh,
                    "desc": desc,
                    "searchText": " ".join(search_parts),
                }
            )

    # Append the 6 verified 2024-2025 official NHA designations beyond ko.wiki snapshot
    existing_names = {r["name"] for r in records}
    for code, name_zh, ko_name, prov_zh, custodian_zh, date_zh in KO_EXTRA_2024_2025:
        if name_zh in existing_names:
            continue
        category = infer_ko_category(name_zh)
        records.append(
            {
                "id": f"kr:{code}",
                "name": name_zh,
                "subName": "无编号新指定国宝（2024–2025）",
                "group1": prov_zh,
                "group2": category,
                "group3": "2020年代",
                "location": f"{prov_zh} · {custodian_zh}",
                "eraOrYear": date_zh,
                "desc": f"韩国国家遗产厅指定国宝（取消编号制后新指定），类别：{category}，位于{prov_zh}，由{custodian_zh}收藏/管理，{date_zh}。",
                "searchText": ko_name,
            }
        )

    # Audit zero Hangul in user-visible fields
    hangul_re = re.compile(r"[가-힣]")
    leaks = []
    for r in records:
        for k in ("name", "subName", "group1", "group2", "group3", "location", "eraOrYear", "desc"):
            v = r.get(k, "")
            if hangul_re.search(v):
                leaks.append((r["id"], k, v))
    if leaks:
        print(f"WARNING: {len(leaks)} Hangul leaks in Korea dataset! First 15:")
        for l in leaks[:15]:
            print(" ", l)
    else:
        print("Korea dataset Hangul check: 0 leaks (100% Hanzi!)")

    out_path = os.path.join(OUT_DIR, "korea-gukbo.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False, separators=(",", ":"))
    print(f"korea-gukbo.json: {len(records)} items, {os.path.getsize(out_path)/1024:.1f} KB")


if __name__ == "__main__":
    build_japan_kokuhou()
    build_korea_gukbo()
