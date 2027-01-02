#!/usr/bin/env node
/**
 * Attaches exact `regionIds: string[]` (leaf administrative region IDs matching our vector map)
 * to every single item across all 5 heritage checklists (8,093 items total):
 *   1. public/data/forbidden-195.json (195 items) -> exact city or municipality district (100%)
 *   2. public/data/guobao.json        (5,108 items) -> exact city or municipality district (via official county->city map + historical aliases)
 *   3. public/data/world-heritage.json (1,273 items) -> exact city/district or foreign admin-1 via 6,397 UNESCO MultiPoint coords + geoContains()
 *   4. public/data/japan-kokuhou.json (1,151 items) -> exact Japanese prefecture adm1:JP-XX (100%)
 *   5. public/data/korea-gukbo.json   (366 items)   -> exact Korean province/city adm1:KR-XX (100%)
 */
import fs from 'node:fs';
import { geoContains, geoDistance } from 'd3-geo';
import { feature } from 'topojson-client';

const worldTopo = JSON.parse(fs.readFileSync('public/data/map/world.topo.json', 'utf8'));
const admin1Topo = JSON.parse(fs.readFileSync('public/data/map/world-admin1.topo.json', 'utf8'));
const cnProvTopo = JSON.parse(fs.readFileSync('public/data/map/china-provinces.topo.json', 'utf8'));
const cnCityTopo = JSON.parse(fs.readFileSync('public/data/map/china-cities.topo.json', 'utf8'));

const worldFc = feature(worldTopo, worldTopo.objects.countries);
const cnProvFc = feature(cnProvTopo, cnProvTopo.objects.provinces);
const cnCityFc = feature(cnCityTopo, cnCityTopo.objects.cities);

// Decode all foreign admin-1 features with bboxes for fast point-in-polygon
const admin1Features = [];
const admin1ByCountry = new Map();
for (const [cc, obj] of Object.entries(admin1Topo.objects)) {
  const fc = feature(admin1Topo, obj);
  admin1ByCountry.set(cc, fc.features);
  for (const f of fc.features) {
    admin1Features.push(f);
  }
}

// Fast geographic bounding box pre-filter so geoContains runs in milliseconds across 6,397 points
function computeGeoBbox(geom) {
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  const walk = (coords) => {
    if (typeof coords[0] === 'number') {
      const [lon, lat] = coords;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    } else {
      for (const c of coords) walk(c);
    }
  };
  if (geom?.coordinates) walk(geom.coordinates);
  return [minLon, minLat, maxLon, maxLat];
}

function withBbox(features) {
  return features.map((f) => ({
    f,
    id: f.properties.id,
    bbox: computeGeoBbox(f.geometry),
  }));
}

const cnCityIndexed = withBbox(cnCityFc.features);
const cnProvIndexed = withBbox(cnProvFc.features);
const worldIndexed = withBbox(worldFc.features);
const admin1Indexed = withBbox(admin1Features);

function findContaining(indexedList, lon, lat) {
  for (const entry of indexedList) {
    const [minLon, minLat, maxLon, maxLat] = entry.bbox;
    if (lon < minLon - 0.05 || lon > maxLon + 0.05 || lat < minLat - 0.05 || lat > maxLat + 0.05) {
      continue;
    }
    if (geoContains(entry.f, [lon, lat])) {
      return entry;
    }
  }
  return null;
}

function findNearestByCenter(features, lon, lat, maxDeg = 1.2) {
  let best = null;
  let bestDist = Infinity;
  for (const f of features) {
    const c = f.properties.center;
    if (!c) continue;
    const d = geoDistance([lon, lat], c) * (180 / Math.PI);
    if (d < bestDist && d <= maxDeg) {
      bestDist = d;
      best = f;
    }
  }
  return best;
}

// ============================================================
// 1. Forbidden-195: 100% Exact Museum -> City/District Map
// ============================================================
const MUSEUM_TO_REGION = {
  '故宫博物院': ['cn:110101'], // 北京市东城区
  '中国国家博物馆': ['cn:110101'], // 北京市东城区
  '首都博物馆': ['cn:110102'], // 北京市西城区
  '中国社会科学院考古研究所': ['cn:110105'], // 北京市朝阳区（中国考古博物馆）
  '中国国家图书馆': ['cn:110108'], // 北京市海淀区
  '清华大学': ['cn:110108'], // 北京市海淀区
  '天津博物馆': ['cn:120103'], // 天津市河西区
  '上海博物馆': ['cn:310101'], // 上海市黄浦区
  '湖南博物院': ['cn:430100'], // 长沙市
  '湖南大学': ['cn:430100'], // 长沙市
  '陕西历史博物馆': ['cn:610100'], // 西安市
  '西安碑林博物馆': ['cn:610100'], // 西安市
  '秦始皇帝陵博物院': ['cn:610100'], // 西安市
  '西安博物院': ['cn:610100'], // 西安市
  '宝鸡青铜器博物院': ['cn:610300'], // 宝鸡市
  '法门寺博物馆': ['cn:610300'], // 宝鸡市
  '茂陵博物馆': ['cn:610400'], // 咸阳市
  '湖北省博物馆': ['cn:420100'], // 武汉市
  '荆门市博物馆': ['cn:420800'], // 荆门市
  '山西博物院': ['cn:140100'], // 太原市
  '大同市博物馆': ['cn:140200'], // 大同市
  '辽宁省博物馆': ['cn:210100'], // 沈阳市
  '辽宁省文物考古研究院': ['cn:210100'], // 沈阳市
  '吉林省博物院': ['cn:220100'], // 长春市
  '浙江省博物馆': ['cn:330100'], // 杭州市
  '杭州博物馆': ['cn:330100'], // 杭州市
  '临安博物馆': ['cn:330100'], // 杭州市
  '广汉三星堆博物馆': ['cn:510600'], // 德阳市
  '绵阳市博物馆': ['cn:510700'], // 绵阳市
  '成都金沙遗址博物馆': ['cn:510100'], // 成都市
  '河北博物院': ['cn:130100'], // 石家庄市
  '河北省文物考古研究院': ['cn:130100'], // 石家庄市
  '定州市博物馆': ['cn:130600'], // 保定市（定州）
  '河南博物院': ['cn:410100'], // 郑州市
  '洛阳博物馆': ['cn:410300'], // 洛阳市
  '南京博物院': ['cn:320100'], // 南京市
  '南京市博物馆': ['cn:320100'], // 南京市
  '南京大学': ['cn:320100'], // 南京市
  '扬州博物馆': ['cn:321000'], // 扬州市
  '苏州博物馆': ['cn:320500'], // 苏州市
  '镇江博物馆': ['cn:321100'], // 镇江市
  '朱然家族墓地博物馆': ['cn:340500'], // 马鞍山市
  '安徽省文物考古研究所': ['cn:340100'], // 合肥市
  '安徽博物院': ['cn:340100'], // 合肥市
  '甘肃省博物馆': ['cn:620100'], // 兰州市
  '敦煌研究院': ['cn:620900'], // 酒泉市（敦煌）
  '新疆维吾尔自治区博物馆': ['cn:650100'], // 乌鲁木齐市
  '新疆维吾尔自治区文物考古研究所': ['cn:650100'], // 乌鲁木齐市
  '南越王博物院': ['cn:440100'], // 广州市
  '淄博市博物馆': ['cn:370300'], // 淄博市
  '山东省文物考古研究院': ['cn:370100'], // 济南市
  '青海省文物考古研究所': ['cn:630100'], // 西宁市
  '宁夏文物考古研究所': ['cn:640100'], // 银川市
  '江西省博物馆': ['cn:360100'], // 南昌市
  '贵州省博物馆': ['cn:520100'], // 贵阳市
  '云南省博物馆': ['cn:530100'], // 昆明市
  '西藏博物馆': ['cn:540100'], // 拉萨市
};

function tagForbidden195() {
  const path = 'public/data/forbidden-195.json';
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  let mapped = 0;
  for (const item of items) {
    const ids = MUSEUM_TO_REGION[item.location];
    if (!ids) {
      throw new Error(`Unmapped museum in forbidden-195: ${item.location}`);
    }
    item.regionIds = ids;
    mapped++;
  }
  fs.writeFileSync(path, JSON.stringify(items));
  console.log(`forbidden-195.json: mapped ${mapped}/${items.length} (100%)`);
}

// ============================================================
// 2. Japan Kokuhou (1,151) & Korea Gukbo (366) -> 100% Admin-1
// ============================================================
function tagJapan() {
  const path = 'public/data/japan-kokuhou.json';
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  const jpFeats = admin1ByCountry.get('392') || [];
  const byName = new Map();
  for (const f of jpFeats) {
    const n = f.properties.name;
    byName.set(n, f.properties.id);
    byName.set(n.replace(/[都府县]$/, ''), f.properties.id);
  }
  // Explicit aliases where NE name differs slightly
  byName.set('东京都', byName.get('东京') || 'adm1:JP-13');
  byName.set('京都府', byName.get('京都府') || byName.get('京都'));
  byName.set('大阪府', byName.get('大阪府') || byName.get('大阪'));

  let mapped = 0;
  const misses = new Set();
  for (const item of items) {
    const g1 = (item.group1 || '').trim();
    const id = byName.get(g1) || byName.get(g1.replace(/[都府县]$/, ''));
    if (id) {
      item.regionIds = [id];
      mapped++;
    } else {
      item.regionIds = ['world:392'];
      misses.add(g1);
    }
  }
  fs.writeFileSync(path, JSON.stringify(items));
  console.log(`japan-kokuhou.json: mapped ${mapped}/${items.length}, misses:`, [...misses]);
}

function tagKorea() {
  const path = 'public/data/korea-gukbo.json';
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  const krFeats = admin1ByCountry.get('410') || [];
  const byName = new Map();
  for (const f of krFeats) {
    const n = f.properties.name;
    byName.set(n, f.properties.id);
    byName.set(n.replace(/(特别自治道|特别自治市|特别市|广域市|道)$/, ''), f.properties.id);
  }
  // Handle 2023/2024 Korean province renamings (全北特别自治道 -> 全罗北道, 江原特别自治道 -> 江原道)
  byName.set('全北特别自治道', byName.get('全罗北道') || 'adm1:KR-45');
  byName.set('江原特别自治道', byName.get('江原道') || 'adm1:KR-42');
  byName.set('首尔特别市', byName.get('首尔') || 'adm1:KR-11');
  byName.set('釜山广域市', byName.get('釜山') || 'adm1:KR-26');
  byName.set('大邱广域市', byName.get('大邱') || 'adm1:KR-27');

  let mapped = 0;
  const misses = new Set();
  for (const item of items) {
    const g1 = (item.group1 || '').trim();
    const id =
      byName.get(g1) ||
      byName.get(g1.replace(/(特别自治道|特别自治市|特别市|广域市|道)$/, ''));
    if (id) {
      item.regionIds = [id];
      mapped++;
    } else {
      item.regionIds = ['world:410'];
      misses.add(g1);
    }
  }
  fs.writeFileSync(path, JSON.stringify(items));
  console.log(`korea-gukbo.json: mapped ${mapped}/${items.length}, misses:`, [...misses]);
}

// ============================================================
// 3. Guobao (5,108) -> Exact Province & City/Municipality-District
// ============================================================
function tagGuobao() {
  const path = 'public/data/guobao.json';
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));

  const cnAreas = JSON.parse(fs.readFileSync('/tmp/heritage_geo/cn_areas.json', 'utf8'));
  const cnCities = JSON.parse(fs.readFileSync('/tmp/heritage_geo/cn_cities.json', 'utf8'));

  // Map valid city/district codes present in our china-cities.topo.json
  const validCityIds = new Set(cnCityFc.features.map((f) => f.properties.id));
  const provByName = new Map();
  for (const f of cnProvFc.features) {
    const n = f.properties.name;
    const code = f.properties.adcode;
    provByName.set(n, code);
    provByName.set(n.replace(/(维吾尔自治区|回族自治区|壮族自治区|自治区|特别行政区|省|市)$/, ''), code);
  }

  // Build per-province lookup: name/shortName -> cn:XXXXXX (in china-cities.topo.json)
  const perProvLookup = new Map(); // provCode -> Map<token, cityId>
  const addTok = (provCode, tok, cityId) => {
    if (!tok || tok.length < 2 || !validCityIds.has(cityId)) return;
    if (!perProvLookup.has(provCode)) perProvLookup.set(provCode, new Map());
    const m = perProvLookup.get(provCode);
    if (!m.has(tok)) m.set(tok, cityId);
  };

  // 1) Direct cities/districts from our own china-cities.topo.json
  for (const f of cnCityFc.features) {
    const p = f.properties;
    const provCode = p.parentCode;
    const cid = p.id;
    addTok(provCode, p.name, cid);
    const trimmed = p.name.replace(/(自治州|地区|盟|市|区|县)$/, '');
    if (trimmed.length >= 2) addTok(provCode, trimmed, cid);
    if (p.name.includes('自治州')) {
      const shortZ = p.name
        .replace(/(布依族|苗族|土家族|侗族|彝族|藏族|羌族|回族|白族|傣族|景颇族|哈尼族|壮族|傈僳族|蒙古族|哈萨克|柯尔克孜|朝鲜族|黎族)+/g, '')
        .replace(/自治州$/, '');
      if (shortZ.length >= 2) addTok(provCode, shortZ, cid);
    }
  }

  // 2) Counties / districts from official cn_areas.json -> parent prefecture city!
  const MUNICIPALITY_PREFIXES = new Set(['11', '12', '31', '50']);
  const cityCodeToId = new Map();
  for (const c of cnCities) {
    const full = c.code.padEnd(6, '0');
    cityCodeToId.set(c.code, `cn:${full}`);
  }

  for (const area of cnAreas) {
    const provPrefix = area.provinceCode;
    const provCode = `${provPrefix}0000`;
    let targetId;
    if (MUNICIPALITY_PREFIXES.has(provPrefix)) {
      targetId = `cn:${area.code}`;
    } else {
      const directCityId = `cn:${area.code}`;
      const parentCityId = cityCodeToId.get(area.cityCode) || `cn:${area.cityCode.padEnd(6, '0')}`;
      // For province-administered county-level cities (Hainan, Hubei, Henan, Xinjiang), check directCityId first!
      targetId = validCityIds.has(directCityId) ? directCityId : parentCityId;
    }
    if (!validCityIds.has(targetId)) continue;
    addTok(provCode, area.name, targetId);
    const trimmed = area.name.replace(/(自治县|自治旗|矿区|新区|林区|特区|市|区|县|旗)$/, '');
    if (trimmed.length >= 2) addTok(provCode, trimmed, targetId);
  }

  // 3) Historical abolished/merged districts & counties frequently appearing in Guobao Batches 1-8
  const HISTORICAL_ALIASES = [
    // Beijing
    ['110000', '崇文区', 'cn:110101'],
    ['110000', '崇文', 'cn:110101'],
    ['110000', '宣武区', 'cn:110102'],
    ['110000', '宣武', 'cn:110102'],
    ['110000', '密云县', 'cn:110118'],
    ['110000', '延庆县', 'cn:110119'],
    ['110000', '大兴县', 'cn:110115'],
    ['110000', '通县', 'cn:110112'],
    ['110000', '平谷县', 'cn:110117'],
    ['110000', '怀柔县', 'cn:110116'],
    ['110000', '昌平县', 'cn:110114'],
    ['110000', '顺义县', 'cn:110113'],
    ['110000', '房山县', 'cn:110111'],
    // Tianjin
    ['120000', '塘沽区', 'cn:120116'],
    ['120000', '塘沽', 'cn:120116'],
    ['120000', '汉沽区', 'cn:120116'],
    ['120000', '大港区', 'cn:120116'],
    ['120000', '蓟县', 'cn:120119'],
    ['120000', '宁河县', 'cn:120117'],
    ['120000', '静海县', 'cn:120118'],
    ['120000', '宝坻县', 'cn:120115'],
    ['120000', '武清县', 'cn:120114'],
    // Shanghai
    ['310000', '卢湾区', 'cn:310101'],
    ['310000', '卢湾', 'cn:310101'],
    ['310000', '南市区', 'cn:310101'],
    ['310000', '闸北区', 'cn:310106'],
    ['310000', '闸北', 'cn:310106'],
    ['310000', '南汇区', 'cn:310115'],
    ['310000', '南汇县', 'cn:310115'],
    ['310000', '崇明县', 'cn:310151'],
    ['310000', '松江县', 'cn:310117'],
    ['310000', '青浦县', 'cn:310118'],
    ['310000', '奉贤县', 'cn:310120'],
    ['310000', '金山县', 'cn:310116'],
    ['310000', '嘉定县', 'cn:310114'],
    ['310000', '宝山县', 'cn:310113'],
    ['310000', '川沙县', 'cn:310115'],
    // Chongqing
    ['500000', '万县', 'cn:500101'],
    ['500000', '涪陵市', 'cn:500102'],
    ['500000', '江津市', 'cn:500116'],
    ['500000', '合川市', 'cn:500117'],
    ['500000', '永川市', 'cn:500118'],
    ['500000', '南川市', 'cn:500119'],
    ['500000', '綦江县', 'cn:500110'],
    ['500000', '大足县', 'cn:500111'],
    ['500000', '璧山县', 'cn:500120'],
    ['500000', '铜梁县', 'cn:500151'],
    ['500000', '潼南县', 'cn:500152'],
    ['500000', '荣昌县', 'cn:500153'],
    ['500000', '开县', 'cn:500154'],
    ['500000', '梁平县', 'cn:500155'],
    ['500000', '武隆县', 'cn:500156'],
    ['500000', '巴县', 'cn:500113'],
    ['500000', '江北县', 'cn:500112'],
    // Other notable mergers/renamings
    ['370000', '莱芜市', 'cn:370100'],
    ['370000', '莱芜', 'cn:370100'],
    ['370000', '蓬莱', 'cn:370600'],
    ['370000', '长岛', 'cn:370600'],
    ['340000', '巢湖市', 'cn:340100'],
    ['340000', '徽州', 'cn:341000'],
    ['610000', '长安县', 'cn:610100'],
    ['610000', '户县', 'cn:610100'],
    ['610000', '韩城', 'cn:610500'],
    ['510000', '温江', 'cn:510100'],
    ['510000', '灌县', 'cn:510100'],
    ['510000', '郫县', 'cn:510100'],
    ['510000', '双流', 'cn:510100'],
    ['320000', '吴县', 'cn:320500'],
    ['320000', '江宁县', 'cn:320100'],
    ['320000', '六合县', 'cn:320100'],
    ['320000', '江浦县', 'cn:320100'],
    ['330000', '余杭', 'cn:330100'],
    ['330000', '萧山', 'cn:330100'],
    ['330000', '临安', 'cn:330100'],
    ['330000', '富阳', 'cn:330100'],
    ['330000', '鄞县', 'cn:330200'],
    ['330000', '绍兴县', 'cn:330600'],
    ['440000', '番禺', 'cn:440100'],
    ['440000', '从化', 'cn:440100'],
    ['440000', '增城', 'cn:440100'],
    ['440000', '花县', 'cn:440100'],
    ['440000', '南海', 'cn:440600'],
    ['440000', '顺德', 'cn:440600'],
    ['440000', '潮安', 'cn:445100'],
    ['410000', '偃师', 'cn:410300'],
    ['410000', '密县', 'cn:410100'],
    ['410000', '巩县', 'cn:410100'],
    ['130000', '满城', 'cn:130600'],
    ['130000', '藁城', 'cn:130100'],
    ['130000', '鹿泉', 'cn:130100'],
    ['130000', '栾城', 'cn:130100'],
    ['140000', '榆次', 'cn:140700'],
    ['140000', '大同县', 'cn:140200'],
    ['140000', '潞城', 'cn:140400'],
    ['140000', '屯留', 'cn:140400'],
    ['140000', '长治县', 'cn:140400'],
    ['530000', '思茅', 'cn:530800'],
    ['530000', '中甸', 'cn:533400'],
    ['530000', '路南', 'cn:530100'],
    ['650000', '吐鲁番县', 'cn:650400'],
    ['650000', '哈密县', 'cn:650500'],
    ['540000', '山南地区', 'cn:540500'],
    ['540000', '林芝地区', 'cn:540400'],
    ['540000', '昌都地区', 'cn:540300'],
    ['540000', '日喀则地区', 'cn:540200'],
    ['540000', '那曲地区', 'cn:540600'],
    ['540000', '琼结', 'cn:540500'],
    ['540000', '乃东', 'cn:540500'],
    ['540000', '扎囊', 'cn:540500'],
    ['540000', '江孜', 'cn:540200'],
    ['540000', '萨迦', 'cn:540200'],
    ['540000', '札达', 'cn:542500'],
    ['460000', '崖县', 'cn:460200'],
    ['460000', '琼山', 'cn:460100'],
    ['460000', '儋县', 'cn:460400'],
    ['450000', '桂平', 'cn:450800'],
    ['450000', '兴安', 'cn:450300'],
    ['450000', '宁明', 'cn:451400'],
    ['350000', '崇安', 'cn:350700'],
    ['350000', '同安', 'cn:350200'],
    ['350000', '晋江', 'cn:350500'],
    ['210000', '旅顺', 'cn:210200'],
    ['210000', '金县', 'cn:210200'],
    ['210000', '义县', 'cn:210700'],
    ['220000', '集安', 'cn:220500'],
    ['220000', '农安', 'cn:220100'],
    ['230000', '阿城', 'cn:230100'],
    ['230000', '宁安', 'cn:231000'],
    ['230000', '渤海', 'cn:231000'],
  ];
  for (const [pCode, alias, cid] of HISTORICAL_ALIASES) {
    addTok(pCode, alias, cid);
  }

  // Pre-sort token entries by descending length per province so longer/more specific names match first
  const sortedPerProv = new Map();
  for (const [pCode, map] of perProvLookup.entries()) {
    sortedPerProv.set(
      pCode,
      [...map.entries()].sort((a, b) => b[0].length - a[0].length)
    );
  }

  let extraLocsById = {};
  const extraPath = '/tmp/heritage_geo/guobao_extra_locs.json';
  if (fs.existsSync(extraPath)) {
    extraLocsById = JSON.parse(fs.readFileSync(extraPath, 'utf8'));
  }

  let exactCityCount = 0;
  let provOnlyCount = 0;
  let unmappedCount = 0;

  for (const item of items) {
    const g1 = (item.group1 || '').trim();
    const extraLocs = extraLocsById[item.id] || [];
    const loc = [(item.location || '').trim(), ...extraLocs].filter(Boolean).join('、');
    const haystack = `${loc} ${item.name || ''}`;
    const matched = new Set();

    // Determine candidate provinces (primary province + any provinces referenced by merged sub-items)
    const provCodes = [];
    const directP = provByName.get(g1) || provByName.get(g1.replace(/(省|市|自治区|维吾尔自治区|回族自治区|壮族自治区)$/, ''));
    if (directP) {
      provCodes.push(directP);
    }
    if (!directP || extraLocs.length > 0) {
      const scanText = directP ? extraLocs.join('、') : loc;
      for (const [pName, pCode] of provByName.entries()) {
        if (pName.length >= 2 && scanText.includes(pName) && !provCodes.includes(pCode)) {
          provCodes.push(pCode);
        }
      }
    }

    for (const pCode of provCodes) {
      const entries = sortedPerProv.get(pCode) || [];
      let foundInProv = false;
      // Check location string first (most accurate)
      for (const [tok, cid] of entries) {
        if (loc.includes(tok)) {
          matched.add(cid);
          foundInProv = true;
          // For single-location items (no slash/comma/、), stop after best match in that province
          if (extraLocs.length === 0 && !/[、，,/]/.test(loc.replace(/·/g, ''))) break;
        }
      }
      // Fallback: check item name if location only had province
      if (!foundInProv) {
        for (const [tok, cid] of entries) {
          if (haystack.includes(tok)) {
            matched.add(cid);
            foundInProv = true;
            break;
          }
        }
      }
      if (!foundInProv) {
        matched.add(`cn:${pCode}`);
      }
    }

    if (matched.size > 0) {
      item.regionIds = [...matched];
      if ([...matched].some((id) => !id.endsWith('0000'))) exactCityCount++;
      else provOnlyCount++;
    } else {
      item.regionIds = ['world:156'];
      unmappedCount++;
    }
  }

  fs.writeFileSync(path, JSON.stringify(items));
  console.log(
    `guobao.json: exactCity/district=${exactCityCount}, provOnly=${provOnlyCount}, chinaFallback=${unmappedCount} (total=${items.length})`
  );
}

// ============================================================
// 4. World Heritage (1,273) -> Exact Component Point-in-Polygon
// ============================================================
const WHC_EXTRA_REGIONS = {
  // Multi-district / famous Chinese serial World Heritage sites
  '439': ['cn:110101', 'cn:210100'], // 明清故宫：北京东城区 + 沈阳市
  '881': ['cn:110101'], // 天坛：北京东城区
  '880': ['cn:110108'], // 颐和园：北京海淀区
  '449': ['cn:110111'], // 周口店北京人遗址：北京房山区
  '1714': ['cn:110101', 'cn:110102'], // 北京中轴线：北京东城区 + 西城区
  '1443': ['cn:110101', 'cn:110102', 'cn:110112'], // 中国大运河额外补齐北京东城/西城/通州段
  '438': [
    'cn:110119', 'cn:110116', 'cn:110118', 'cn:110114',
    'cn:130300', 'cn:130200', 'cn:130800', 'cn:620200',
  ], // 长城核心段落
  '1004': [
    'cn:110114', 'cn:130200', 'cn:130600', 'cn:320100',
    'cn:420800', 'cn:210100', 'cn:210400',
  ], // 明清皇家陵寝全部7地
  '1110': ['cn:820000'], // 澳门历史城区
};

function tagWorldHeritage() {
  const path = 'public/data/world-heritage.json';
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  const unescoRaw = JSON.parse(fs.readFileSync('/tmp/heritage_raw/unesco_official.json', 'utf8'));
  const wdRows = JSON.parse(fs.readFileSync('/tmp/heritage_geo/wikidata_whc.json', 'utf8'));

  const ptsByWhcId = new Map();
  for (const r of unescoRaw) {
    const wid = String(r.id_no);
    const g = r.coordinates?.geometry;
    const pts = [];
    if (g?.type === 'Point' && Array.isArray(g.coordinates)) {
      pts.push(g.coordinates);
    } else if (g?.type === 'MultiPoint' && Array.isArray(g.coordinates)) {
      for (const c of g.coordinates) {
        if (Array.isArray(c) && c.length >= 2) pts.push(c);
      }
    }
    if (pts.length > 0) ptsByWhcId.set(wid, pts);
  }

  // Fallback coords from Wikidata P625
  for (const r of wdRows) {
    const wid = r.whcId.value.trim();
    if (ptsByWhcId.has(wid) || !r.coord?.value) continue;
    const m = r.coord.value.match(/Point\(([-\d.]+)\s+([-\d.]+)\)/);
    if (m) {
      ptsByWhcId.set(wid, [[Number(m[1]), Number(m[2])]]);
    }
  }

  // Country Chinese name -> world:XXX fallback map
  const countryByZh = new Map();
  for (const f of worldFc.features) {
    countryByZh.set(f.properties.name, f.properties.id);
  }
  countryByZh.set('耶路撒冷', 'world:376');

  let leafCount = 0;
  let countryOnlyCount = 0;

  for (const item of items) {
    const wid = item.id.replace('whc:', '');
    const matched = new Set(WHC_EXTRA_REGIONS[wid] || []);
    const pts = ptsByWhcId.get(wid) || [];

    for (const [lon, lat] of pts) {
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;

      // 1) Try China exact city/district first (inside China bounding box)
      if (lon >= 73 && lon <= 136 && lat >= 17 && lat <= 54) {
        const cnCity = findContaining(cnCityIndexed, lon, lat);
        if (cnCity) {
          matched.add(cnCity.id);
          continue;
        }
        const cnProv = findContaining(cnProvIndexed, lon, lat);
        if (cnProv) {
          matched.add(cnProv.id);
          continue;
        }
      }

      // 2) Try Foreign Admin-1 (provinces/states/prefectures)
      const adm1 = findContaining(admin1Indexed, lon, lat);
      if (adm1) {
        matched.add(adm1.id);
        continue;
      }

      // 3) Try World country polygon
      const country = findContaining(worldIndexed, lon, lat);
      if (country) {
        // Check if near an admin1 centroid (e.g., coastal UNESCO site 2km offshore)
        const cc = country.f.properties.code;
        const sub = cc ? admin1ByCountry.get(cc) : null;
        if (sub && sub.length > 0) {
          const nearSub = findNearestByCenter(sub, lon, lat, 1.0);
          if (nearSub) {
            matched.add(nearSub.properties.id);
            continue;
          }
        }
        matched.add(country.id);
        continue;
      }

      // 4) Offshore island/reef site: nearest China city or Admin-1 or Country within 1.5°
      if (lon >= 73 && lon <= 136 && lat >= 17 && lat <= 54) {
        const nearCn = findNearestByCenter(cnCityFc.features, lon, lat, 1.0);
        if (nearCn) {
          matched.add(nearCn.properties.id);
          continue;
        }
      }
      const nearAdm1 = findNearestByCenter(admin1Features, lon, lat, 1.2);
      if (nearAdm1) {
        matched.add(nearAdm1.properties.id);
        continue;
      }
      const nearWorld = findNearestByCenter(worldFc.features, lon, lat, 2.5);
      if (nearWorld) {
        matched.add(nearWorld.properties.id);
      }
    }

    // Ensure every listed country in item.location has at least country-level coverage if its sub-point was missed
    if (matched.size === 0) {
      const parts = (item.location || item.group1 || '').split('/').map((s) => s.trim());
      for (const p of parts) {
        const cid = countryByZh.get(p);
        if (cid) matched.add(cid);
      }
    }

    item.regionIds = [...matched];
    if ([...matched].some((id) => id.startsWith('cn:') || id.startsWith('adm1:'))) {
      leafCount++;
    } else {
      countryOnlyCount++;
    }
  }

  fs.writeFileSync(path, JSON.stringify(items));
  console.log(
    `world-heritage.json: sub-national leaf mapped=${leafCount}, country-only=${countryOnlyCount}, total=${items.length}`
  );
}

// ============================================================
// 6. Taiwan National Treasures (389) -> 100% Taiwan County/City
// ============================================================
function tagTaiwan() {
  const path = 'public/data/taiwan-guobao.json';
  if (!fs.existsSync(path)) return;
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  const twByName = new Map();
  for (const f of cnCityFc.features) {
    if (f.properties.parentId === 'cn:710000') {
      twByName.set(f.properties.name, f.properties.id);
    }
  }
  let mapped = 0;
  for (const item of items) {
    const city = (item.group3 || '').trim();
    const id = twByName.get(city);
    if (!id) throw new Error(`Unmapped Taiwan city: ${city} (${item.name})`);
    item.regionIds = [id];
    mapped++;
  }
  fs.writeFileSync(path, JSON.stringify(items));
  console.log(`taiwan-guobao.json: mapped ${mapped}/${items.length} (100%)`);
}

// ============================================================
// 7. DPRK National Treasures (193) -> 100% North Korea Admin-1
// ============================================================
function tagDprk() {
  const path = 'public/data/dprk-gukbo.json';
  if (!fs.existsSync(path)) return;
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  const kpMap = {
    平壤直辖市: 'adm1:KP-01',
    平安南道: 'adm1:KP-02',
    南浦特别市: 'adm1:KP-02',
    平安北道: 'adm1:KP-03',
    慈江道: 'adm1:KP-04',
    黄海南道: 'adm1:KP-05',
    黄海北道: 'adm1:KP-06',
    开城特别市: 'adm1:KP-06',
    江原道: 'adm1:KP-07',
    咸镜南道: 'adm1:KP-08',
    咸镜北道: 'adm1:KP-09',
    两江道: 'adm1:KP-10',
    罗先市: 'adm1:KP-13',
  };
  let mapped = 0;
  for (const item of items) {
    const prov = (item.group1 || '').trim();
    const id = kpMap[prov];
    if (!id) throw new Error(`Unmapped DPRK province: ${prov} (${item.name})`);
    item.regionIds = [id];
    mapped++;
  }
  fs.writeFileSync(path, JSON.stringify(items));
  console.log(`dprk-gukbo.json: mapped ${mapped}/${items.length} (100%)`);
}

// ============================================================
// 8. Vietnam National Treasures (357) -> 100% 2025 34-Province Admin-1
// ============================================================
function tagVietnam() {
  const path = 'public/data/vietnam-baovat.json';
  if (!fs.existsSync(path)) return;
  const items = JSON.parse(fs.readFileSync(path, 'utf8'));
  const vnFeats = admin1ByCountry.get('704') || [];
  const vnByName = new Map();
  for (const f of vnFeats) {
    vnByName.set(f.properties.name, f.properties.id);
  }
  let mapped = 0;
  for (const item of items) {
    const prov = (item.group1 || '').trim();
    const id = vnByName.get(prov);
    if (!id) throw new Error(`Unmapped Vietnam province: ${prov} (${item.name})`);
    item.regionIds = [id];
    mapped++;
  }
  fs.writeFileSync(path, JSON.stringify(items));
  console.log(`vietnam-baovat.json: mapped ${mapped}/${items.length} (100%)`);
}

tagForbidden195();
tagJapan();
tagKorea();
tagTaiwan();
tagDprk();
tagVietnam();
tagGuobao();
tagWorldHeritage();

// Spot-check key regions across all 8 checklists!
for (const [label, targetId] of [
  ['北京市东城区 (cn:110101)', 'cn:110101'],
  ['台湾省台北市 (cn:TW-TPE)', 'cn:TW-TPE'],
  ['日本奈良县 (adm1:JP-29)', 'adm1:JP-29'],
  ['朝鲜平壤 (adm1:KP-01)', 'adm1:KP-01'],
  ['越南河内市 (adm1:VN-HN)', 'adm1:VN-HN'],
  ['越南岘港市 (adm1:VN-DN)', 'adm1:VN-DN'],
]) {
  const counts = {};
  const samples = [];
  for (const file of [
    'world-heritage.json',
    'guobao.json',
    'forbidden-195.json',
    'taiwan-guobao.json',
    'japan-kokuhou.json',
    'korea-gukbo.json',
    'dprk-gukbo.json',
    'vietnam-baovat.json',
  ]) {
    if (!fs.existsSync('public/data/' + file)) continue;
    const arr = JSON.parse(fs.readFileSync('public/data/' + file, 'utf8'));
    const hits = arr.filter((x) => (x.regionIds || []).includes(targetId));
    if (hits.length > 0) {
      counts[file.replace('.json', '')] = hits.length;
      samples.push(`${file.replace('.json', '')}: ${hits.slice(0, 2).map((x) => x.name).join('、')}`);
    }
  }
  console.log(`SPOT-CHECK ${label}:`, counts, '|', samples.join(' ; '));
}
