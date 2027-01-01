#!/usr/bin/env python3
"""
Cleans Natural Earth 10m Admin-1 states/provinces GeoJSON for Xunji Map Check-in:
- Excludes CN/TW/HK/MO (handled by official Aliyun DataV GeoAtlas data)
- Converts all name_zh to clean Simplified Chinese via OpenCC (t2s)
- Maps iso_a2 to ISO 3166-1 numeric codes matching world.topo.json
- Outputs /tmp/map_raw/world_admin1/cleaned_admin1.json
"""
import json
import re
import opencc

cc = opencc.OpenCC("t2s")

A2_TO_NUM = {
    "AF": "004", "AL": "008", "AQ": "010", "DZ": "012", "AS": "016", "AD": "020",
    "AO": "024", "AG": "028", "AZ": "031", "AR": "032", "AU": "036", "AT": "040",
    "BS": "044", "BH": "048", "BD": "050", "AM": "051", "BB": "052", "BE": "056",
    "BM": "060", "BT": "064", "BO": "068", "BA": "070", "BW": "072", "BR": "076",
    "BZ": "084", "IO": "086", "SB": "090", "VG": "092", "BN": "096", "BG": "100",
    "MM": "104", "BI": "108", "BY": "112", "KH": "116", "CM": "120", "CA": "124",
    "CV": "132", "KY": "136", "CF": "140", "LK": "144", "TD": "148", "CL": "152",
    "CO": "170", "KM": "174", "CG": "178", "CD": "180", "CK": "184", "CR": "188",
    "HR": "191", "CU": "192", "CY": "196", "CZ": "203", "BJ": "204", "DK": "208",
    "DM": "212", "DO": "214", "EC": "218", "SV": "222", "GQ": "226", "ET": "231",
    "ER": "232", "EE": "233", "FO": "234", "FK": "238", "GS": "239", "FJ": "242",
    "FI": "246", "AX": "248", "FR": "250", "PF": "258", "TF": "260", "DJ": "262",
    "GA": "266", "GE": "268", "GM": "270", "PS": "275", "DE": "276", "GH": "288",
    "KI": "296", "GR": "300", "GL": "304", "GD": "308", "GU": "316", "GT": "320",
    "GN": "324", "GY": "328", "HT": "332", "HM": "334", "VA": "336", "HN": "340",
    "HU": "348", "IS": "352", "IN": "356", "ID": "360", "IR": "364", "IQ": "368",
    "IE": "372", "IL": "376", "IT": "380", "CI": "384", "JM": "388", "JP": "392",
    "KZ": "398", "JO": "400", "KE": "404", "KP": "408", "KR": "410", "KW": "414",
    "KG": "417", "LA": "418", "LB": "422", "LS": "426", "LV": "428", "LR": "430",
    "LY": "434", "LI": "438", "LT": "440", "LU": "442", "MG": "450", "MW": "454",
    "MY": "458", "MV": "462", "ML": "466", "MT": "470", "MR": "478", "MU": "480",
    "MX": "484", "MC": "492", "MN": "496", "MD": "498", "ME": "499", "MS": "500",
    "MA": "504", "MZ": "508", "OM": "512", "NA": "516", "NR": "520", "NP": "524",
    "NL": "528", "CW": "531", "AW": "533", "SX": "534", "NC": "540", "VU": "548",
    "NZ": "554", "NI": "558", "NE": "562", "NG": "566", "NU": "570", "NF": "574",
    "NO": "578", "MP": "580", "FM": "583", "MH": "584", "PW": "585", "PK": "586",
    "PA": "591", "PG": "598", "PY": "600", "PE": "604", "PH": "608", "PN": "612",
    "PL": "616", "PT": "620", "GW": "624", "TL": "626", "PR": "630", "QA": "634",
    "RO": "642", "RU": "643", "RW": "646", "BL": "652", "SH": "654", "KN": "659",
    "AI": "660", "LC": "662", "MF": "663", "PM": "666", "VC": "670", "SM": "674",
    "ST": "678", "SA": "682", "SN": "686", "RS": "688", "SC": "690", "SL": "694",
    "SG": "702", "SK": "703", "VN": "704", "SI": "705", "SO": "706", "ZA": "710",
    "ZW": "716", "ES": "724", "SS": "728", "SD": "729", "EH": "732", "SR": "740",
    "SZ": "748", "SE": "752", "CH": "756", "SY": "760", "TJ": "762", "TH": "764",
    "TG": "768", "TO": "776", "TT": "780", "AE": "784", "TN": "788", "TR": "792",
    "TM": "795", "TC": "796", "UG": "800", "UA": "804", "MK": "807", "EG": "818",
    "GB": "826", "GG": "831", "JE": "832", "IM": "833", "TZ": "834", "US": "840",
    "VI": "850", "BF": "854", "UY": "858", "UZ": "860", "VE": "862", "WF": "876",
    "WS": "882", "YE": "887", "ZM": "894", "XK": "xk",
}


def clean_zh(zh: str | None, en: str | None) -> str:
    s = cc.convert(zh or "").strip()
    s = s.replace("臺", "台")
    return s if s else (en or "").strip()


def main() -> None:
    with open("/tmp/map_raw/world_admin1/ne_10m_admin_1.geojson", "r", encoding="utf-8") as f:
        geo = json.load(f)

    out = []
    taiwan_out = []
    seen_ids: set[str] = set()
    unmapped: set[tuple[str, str | None]] = set()

    for idx, feat in enumerate(geo["features"]):
        p = feat.get("properties") or {}
        a2 = p.get("iso_a2") or ""
        geom = feat.get("geometry")
        if not geom or geom.get("type") not in ("Polygon", "MultiPolygon"):
            continue

        if a2 == "TW":
            name_en = (p.get("name") or "").strip()
            name_zh = clean_zh(p.get("name_zh"), name_en)
            if not name_zh:
                continue
            raw_code = (p.get("iso_3166_2") or f"TW-{idx}").strip()
            code = re.sub(r"[^A-Za-z0-9_-]", "", raw_code)
            lat = p.get("latitude")
            lon = p.get("longitude")
            center = (
                [round(float(lon), 3), round(float(lat), 3)]
                if (lat is not None and lon is not None)
                else None
            )
            taiwan_out.append(
                {
                    "type": "Feature",
                    "id": f"cn:{code}",
                    "properties": {
                        "id": f"cn:{code}",
                        "adcode": code,
                        "name": name_zh,
                        "nameEn": name_en,
                        "parentId": "cn:710000",
                        "parentCode": "710000",
                        "parentName": "台湾省",
                        "level": "city",
                        "center": center,
                    },
                    "geometry": geom,
                }
            )
            continue

        if a2 in ("CN", "HK", "MO"):
            continue
        num = A2_TO_NUM.get(a2)
        if not num:
            unmapped.add((a2, p.get("admin")))
            continue
        name_en = (p.get("name") or "").strip()
        name_zh = clean_zh(p.get("name_zh"), name_en)
        if not name_en or not name_zh:
            continue

        raw_code = (p.get("iso_3166_2") or p.get("adm1_code") or f"{a2}-{idx}").strip()
        code = re.sub(r"[^A-Za-z0-9_-]", "", raw_code) or f"{a2}_{idx}"
        rid = f"adm1:{code}"
        if rid in seen_ids:
            rid = f"adm1:{code}_{idx}"
        seen_ids.add(rid)

        lat = p.get("latitude")
        lon = p.get("longitude")
        center = (
            [round(float(lon), 3), round(float(lat), 3)]
            if (lat is not None and lon is not None)
            else None
        )

        out.append(
            {
                "type": "Feature",
                "id": rid,
                "properties": {
                    "id": rid,
                    "code": code,
                    "countryCode": num,
                    "parentId": f"world:{num}",
                    "name": name_zh,
                    "nameEn": name_en,
                    "level": "admin1",
                    "center": center,
                },
                "geometry": geom,
            }
        )

    with open("/tmp/map_raw/world_admin1/cleaned_admin1.json", "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": out}, f, ensure_ascii=False)

    with open("/tmp/map_raw/world_admin1/taiwan_counties.json", "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": taiwan_out}, f, ensure_ascii=False)

    countries = {x["properties"]["countryCode"] for x in out}
    print(
        f"Cleaned {len(out)} foreign admin-1 features across {len(countries)} countries + {len(taiwan_out)} Taiwan counties/cities"
    )
    print("Unmapped:", unmapped)


if __name__ == "__main__":
    main()
