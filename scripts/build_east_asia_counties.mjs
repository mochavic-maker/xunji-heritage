#!/usr/bin/env node
/**
 * Builds compact, display-only lazy-loaded Admin-2 (sub-region) TopoJSON files under
 * public/data/map/counties/ for:
 *   - 710000.topo.json : Taiwan's 368 townships/districts (from official taiwan-atlas towns-10t.json)
 *   - 392.topo.json    : Japan's ~1,810 municipalities (市区町村)
 *   - 410.topo.json    : South Korea's 229 si/gun/gu (市郡区)
 *   - 408.topo.json    : North Korea's ~185 si/gun/guyok (市郡区域)
 *   - 704.topo.json    : Vietnam's ~710 districts/towns/cities mapped to 2025 34 provinces
 *
 * Uses the exact same schema (`objects.counties`, `level: 'county'`, `parentId`, `center`)
 * as Mainland China's 27 province county TopoJSONs so MapTab & loadProvinceCounties
 * render them identically with zero extra initial bundle cost.
 */
import fs from 'node:fs';
import path from 'node:path';
import { geoArea, geoCentroid } from 'd3-geo';
import { topology } from 'topojson-server';
import * as topojsonSimplify from 'topojson-simplify';
import { feature, quantize } from 'topojson-client';

const RAW_DIR = '/tmp/map_raw/east_asia_adm2';
const CITIES_TOPO_PATH = path.resolve('public/data/map/china-cities.topo.json');
const OUT_DIR = path.resolve('public/data/map/counties');

fs.mkdirSync(OUT_DIR, { recursive: true });

// Minimal Traditional->Simplified replacements for Taiwan county/township names
const TW_T2S = new Map([
  ['臺', '台'], ['灣', '湾'], ['縣', '县'], ['區', '区'], ['鎮', '镇'], ['鄉', '乡'],
  ['園', '园'], ['東', '东'], ['門', '门'], ['蓮', '莲'], ['義', '义'], ['雲', '云'],
  ['蘭', '兰'], ['屏', '屏'], ['鳳', '凤'], ['龍', '龙'], ['龜', '龟'], ['蘆', '芦'],
  ['觀', '观'], ['楊', '杨'], ['復興', '复兴'], ['樹', '树'], ['鶯', '莺'], ['萬', '万'],
  ['雙', '双'], ['貢', '贡'], ['烏', '乌'], ['來', '来'], ['頭', '头'], ['蘇', '苏'],
  ['羅', '罗'], ['壯', '壮'], ['圍', '围'], ['員', '员'], ['聖', '圣'], ['關', '关'],
  ['橫', '横'], ['寶', '宝'], ['峨', '峨'], ['獅', '狮'], ['後', '后'], ['造', '造'],
  ['橋', '桥'], ['銅', '铜'], ['鑼', '锣'], ['豐', '丰'], ['潭', '潭'], ['霧', '雾'],
  ['烏', '乌'], ['龍', '龙'], ['線', '线'], ['鹿', '鹿'], ['員', '员'], ['溪', '溪'],
  ['二', '二'], ['鹽', '盐'], ['學', '学'], ['將', '将'], ['軍', '军'], ['歸', '归'],
  ['廟', '庙'], ['左', '左'], ['彌', '弥'], ['岡', '冈'], ['鳥', '鸟'], ['旗', '旗'],
  ['內', '内'], ['茂', '茂'], ['瑪', '玛'], ['霧', '雾'], ['來', '来'], ['滿', '满'],
  ['車', '车'], ['恆', '恒'], ['琉', '琉'], ['綠', '绿'], ['蘭', '兰'], ['嶼', '屿'],
  ['達', '达'], ['長', '长'], ['濱', '滨'], ['壽', '寿'], ['豐', '丰'], ['鳳', '凤'],
  ['瑞', '瑞'], ['穗', '穗'], ['卓', '卓'], ['萬', '万'], ['榮', '荣'], ['連', '连'],
  ['馬', '马'], ['望', '望'], ['嶼', '屿'], ['烈', '烈'], ['烏', '乌'], ['坵', '丘'],
  ['國', '国'], ['魚', '鱼'], ['集', '集'], ['麥', '麦'], ['寮', '寮'], ['崙', '仑'],
  ['勢', '势'], ['褒', '褒'], ['義', '义'], ['樸', '朴'], ['布', '布'], ['過', '过'],
  ['興', '兴'], ['復', '复'], ['華', '华'], ['陽', '阳'], ['陰', '阴'], ['邊', '边'],
  ['廣', '广'], ['濟', '济'], ['寧', '宁'], ['樂', '乐'], ['澤', '泽'], ['濱', '滨'],
  ['嶺', '岭'], ['巖', '岩'], ['崎', '崎'], ['頂', '顶'], ['順', '顺'], ['鎮', '镇'],
  ['暖', '暖'], ['安', '安'], ['樂', '乐'], ['七', '七'], ['堵', '堵'], ['貢', '贡'],
  ['寮', '寮'], ['雙', '双'], ['溪', '溪'], ['平', '平'], ['瑞', '瑞'], ['芳', '芳'],
  ['深', '深'], ['坑', '坑'], ['石', '石'], ['碇', '碇'], ['坪', '坪'], ['林', '林'],
  ['三', '三'], ['峽', '峡'], ['鶯', '莺'], ['歌', '歌'], ['樹', '树'], ['蘆', '芦'],
  ['洲', '洲'], ['五', '五'], ['股', '股'], ['泰', '泰'], ['林', '林'], ['口', '口'],
  ['八', '八'], ['里', '里'], ['淡', '淡'], ['水', '水'], ['芝', '芝'], ['門', '门'],
  ['金', '金'], ['山', '山'], ['萬', '万'], ['汐', '汐'], ['止', '止'], ['永', '永'],
  ['和', '和'], ['中', '中'], ['土', '土'], ['城', '城'], ['板', '板'], ['新', '新'],
  ['莊', '庄'], ['店', '店'], ['壢', '坜'], ['龜', '龟'], ['蘆', '芦'], ['竹', '竹'],
  ['園', '园'], ['觀', '观'], ['音', '音'], ['屋', '屋'], ['楊', '杨'], ['梅', '梅'],
  ['龍', '龙'], ['潭', '潭'], ['復', '复'], ['興', '兴'], ['芎', '芎'], ['湖', '湖'],
  ['豐', '丰'], ['關', '关'], ['埔', '埔'], ['寶', '宝'], ['眉', '眉'], ['尖', '尖'],
  ['峰', '峰'], ['頭', '头'], ['份', '份'], ['竹', '竹'], ['後', '后'], ['造', '造'],
  ['橋', '桥'], ['莊', '庄'], ['獅', '狮'], ['公', '公'], ['館', '馆'], ['銅', '铜'],
  ['鑼', '锣'], ['義', '义'], ['苑', '苑'], ['裡', '里'], ['通', '通'], ['霄', '霄'],
  ['卓', '卓'], ['蘭', '兰'], ['大', '大'], ['湖', '湖'], ['泰', '泰'], ['安', '安'],
  ['后', '后'], ['豐', '丰'], ['原', '原'], ['東', '东'], ['勢', '势'], ['新', '新'],
  ['社', '社'], ['石', '石'], ['岡', '冈'], ['神', '神'], ['潭', '潭'], ['雅', '雅'],
  ['和', '和'], ['平', '平'], ['清', '清'], ['沙', '沙'], ['鹿', '鹿'], ['梧', '梧'],
  ['棲', '栖'], ['龍', '龙'], ['井', '井'], ['肚', '肚'], ['烏', '乌'], ['日', '日'],
  ['霧', '雾'], ['峰', '峰'], ['太', '太'], ['大', '大'], ['里', '里'], ['甲', '甲'],
  ['外', '外'], ['埔', '埔'], ['安', '安'], ['屯', '屯'], ['北', '北'], ['西', '西'],
  ['南', '南'], ['彰', '彰'], ['化', '化'], ['芬', '芬'], ['園', '园'], ['花', '花'],
  ['壇', '坛'], ['秀', '秀'], ['水', '水'], ['鹿', '鹿'], ['港', '港'], ['福', '福'],
  ['興', '兴'], ['線', '线'], ['西', '西'], ['和', '和'], ['美', '美'], ['伸', '伸'],
  ['員', '员'], ['林', '林'], ['社', '社'], ['頭', '头'], ['永', '永'], ['靖', '靖'],
  ['埔', '埔'], ['心', '心'], ['溪', '溪'], ['湖', '湖'], ['村', '村'], ['鹽', '盐'],
  ['田', '田'], ['中', '中'], ['北', '北'], ['斗', '斗'], ['尾', '尾'], ['埤', '埤'],
  ['州', '州'], ['二', '二'], ['林', '林'], ['城', '城'], ['芳', '芳'], ['苑', '苑'],
  ['竹', '竹'], ['塘', '塘'], ['草', '草'], ['屯', '屯'], ['國', '国'], ['姓', '姓'],
  ['埔', '埔'], ['里', '里'], ['仁', '仁'], ['愛', '爱'], ['名', '名'], ['間', '间'],
  ['集', '集'], ['水', '水'], ['魚', '鱼'], ['池', '池'], ['信', '信'], ['義', '义'],
  ['竹', '竹'], ['山', '山'], ['鹿', '鹿'], ['谷', '谷'], ['斗', '斗'], ['六', '六'],
  ['南', '南'], ['古', '古'], ['坑', '坑'], ['埤', '埤'], ['莿', '莿'], ['桐', '桐'],
  ['林', '林'], ['內', '内'], ['二', '二'], ['崙', '仑'], ['西', '西'], ['螺', '螺'],
  ['虎', '虎'], ['尾', '尾'], ['土', '土'], ['庫', '库'], ['褒', '褒'], ['忠', '忠'],
  ['勢', '势'], ['台', '台'], ['西', '西'], ['崙', '仑'], ['背', '背'], ['麥', '麦'],
  ['寮', '寮'], ['北', '北'], ['港', '港'], ['水', '水'], ['口', '口'], ['湖', '湖'],
  ['四', '四'], ['元', '元'], ['長', '长'], ['番', '番'], ['路', '路'], ['梅', '梅'],
  ['山', '山'], ['竹', '竹'], ['崎', '崎'], ['阿', '阿'], ['里', '里'], ['中', '中'],
  ['埔', '埔'], ['水', '水'], ['上', '上'], ['鹿', '鹿'], ['草', '草'], ['太', '太'],
  ['保', '保'], ['朴', '朴'], ['子', '子'], ['東', '东'], ['石', '石'], ['六', '六'],
  ['腳', '脚'], ['新', '新'], ['港', '港'], ['民', '民'], ['雄', '雄'], ['大', '大'],
  ['林', '林'], ['溪', '溪'], ['口', '口'], ['義', '义'], ['竹', '竹'], ['布', '布'],
  ['袋', '袋'], ['鹽', '盐'], ['水', '水'], ['白', '白'], ['河', '河'], ['柳', '柳'],
  ['營', '营'], ['後', '后'], ['壁', '壁'], ['東', '东'], ['山', '山'], ['麻', '麻'],
  ['豆', '豆'], ['下', '下'], ['營', '营'], ['六', '六'], ['甲', '甲'], ['官', '官'],
  ['田', '田'], ['大', '大'], ['內', '内'], ['佳', '佳'], ['里', '里'], ['學', '学'],
  ['甲', '甲'], ['西', '西'], ['港', '港'], ['七', '七'], ['股', '股'], ['將', '将'],
  ['軍', '军'], ['北', '北'], ['門', '门'], ['新', '新'], ['化', '化'], ['善', '善'],
  ['化', '化'], ['新', '新'], ['市', '市'], ['安', '安'], ['定', '定'], ['山', '山'],
  ['上', '上'], ['玉', '玉'], ['井', '井'], ['楠', '楠'], ['西', '西'], ['南', '南'],
  ['化', '化'], ['左', '左'], ['鎮', '镇'], ['仁', '仁'], ['德', '德'], ['歸', '归'],
  ['仁', '仁'], ['關', '关'], ['廟', '庙'], ['龍', '龙'], ['崎', '崎'], ['永', '永'],
  ['康', '康'], ['東', '东'], ['南', '南'], ['北', '北'], ['安', '安'], ['平', '平'],
  ['中', '中'], ['西', '西'], ['鹽', '盐'], ['埕', '埕'], ['鼓', '鼓'], ['山', '山'],
  ['左', '左'], ['營', '营'], ['楠', '楠'], ['梓', '梓'], ['三', '三'], ['民', '民'],
  ['新', '新'], ['興', '兴'], ['前', '前'], ['金', '金'], ['苓', '苓'], ['雅', '雅'],
  ['前', '前'], ['鎮', '镇'], ['旗', '旗'], ['津', '津'], ['小', '小'], ['港', '港'],
  ['鳳', '凤'], ['山', '山'], ['林', '林'], ['園', '园'], ['大', '大'], ['寮', '寮'],
  ['大', '大'], ['樹', '树'], ['大', '大'], ['社', '社'], ['仁', '仁'], ['武', '武'],
  ['鳥', '鸟'], ['松', '松'], ['岡', '冈'], ['山', '山'], ['橋', '桥'], ['頭', '头'],
  ['燕', '燕'], ['巢', '巢'], ['田', '田'], ['寮', '寮'], ['阿', '阿'], ['蓮', '莲'],
  ['路', '路'], ['竹', '竹'], ['湖', '湖'], ['內', '内'], ['茄', '茄'], ['萣', '萣'],
  ['永', '永'], ['安', '安'], ['彌', '弥'], ['陀', '陀'], ['梓', '梓'], ['官', '官'],
  ['旗', '旗'], ['山', '山'], ['美', '美'], ['濃', '浓'], ['六', '六'], ['龜', '龟'],
  ['甲', '甲'], ['仙', '仙'], ['杉', '杉'], ['林', '林'], ['內', '内'], ['門', '门'],
  ['茂', '茂'], ['林', '林'], ['桃', '桃'], ['源', '源'], ['那', '那'], ['瑪', '玛'],
  ['夏', '夏'], ['屏', '屏'], ['東', '东'], ['三', '三'], ['地', '地'], ['門', '门'],
  ['霧', '雾'], ['台', '台'], ['瑪', '玛'], ['家', '家'], ['九', '九'], ['如', '如'],
  ['里', '里'], ['港', '港'], ['高', '高'], ['樹', '树'], ['鹽', '盐'], ['埔', '埔'],
  ['長', '长'], ['治', '治'], ['麟', '麟'], ['洛', '洛'], ['竹', '竹'], ['田', '田'],
  ['內', '内'], ['埔', '埔'], ['萬', '万'], ['丹', '丹'], ['潮', '潮'], ['州', '州'],
  ['泰', '泰'], ['武', '武'], ['來', '来'], ['義', '义'], ['萬', '万'], ['巒', '峦'],
  ['崁', '崁'], ['頂', '顶'], ['新', '新'], ['埤', '埤'], ['南', '南'], ['州', '州'],
  ['林', '林'], ['邊', '边'], ['東', '东'], ['港', '港'], ['琉', '琉'], ['球', '球'],
  ['佳', '佳'], ['冬', '冬'], ['新', '新'], ['園', '园'], ['枋', '枋'], ['寮', '寮'],
  ['枋', '枋'], ['山', '山'], ['春', '春'], ['日', '日'], ['獅', '狮'], ['子', '子'],
  ['車', '车'], ['城', '城'], ['牡', '牡'], ['丹', '丹'], ['恆', '恒'], ['春', '春'],
  ['滿', '满'], ['州', '州'], ['綠', '绿'], ['島', '岛'], ['蘭', '兰'], ['嶼', '屿'],
  ['延', '延'], ['平', '平'], ['卑', '卑'], ['南', '南'], ['鹿', '鹿'], ['野', '野'],
  ['關', '关'], ['山', '山'], ['海', '海'], ['端', '端'], ['池', '池'], ['上', '上'],
  ['東', '东'], ['河', '河'], ['成', '成'], ['功', '功'], ['長', '长'], ['濱', '滨'],
  ['太', '太'], ['麻', '麻'], ['里', '里'], ['金', '金'], ['峰', '峰'], ['大', '大'],
  ['武', '武'], ['達', '达'], ['仁', '仁'], ['花', '花'], ['蓮', '莲'], ['新', '新'],
  ['城', '城'], ['秀', '秀'], ['林', '林'], ['吉', '吉'], ['安', '安'], ['壽', '寿'],
  ['豐', '丰'], ['鳳', '凤'], ['林', '林'], ['光', '光'], ['復', '复'], ['豐', '丰'],
  ['濱', '滨'], ['瑞', '瑞'], ['穗', '穗'], ['萬', '万'], ['榮', '荣'], ['玉', '玉'],
  ['里', '里'], ['卓', '卓'], ['溪', '溪'], ['富', '富'], ['里', '里'], ['馬', '马'],
  ['公', '公'], ['湖', '湖'], ['西', '西'], ['白', '白'], ['沙', '沙'], ['西', '西'],
  ['嶼', '屿'], ['望', '望'], ['安', '安'], ['七', '七'], ['美', '美'], ['金', '金'],
  ['城', '城'], ['金', '金'], ['湖', '湖'], ['金', '金'], ['沙', '沙'], ['金', '金'],
  ['寧', '宁'], ['烈', '烈'], ['嶼', '屿'], ['烏', '乌'], ['坵', '丘'], ['南', '南'],
  ['竿', '竿'], ['北', '北'], ['竿', '竿'], ['莒', '莒'], ['光', '光'], ['東', '东'],
  ['引', '引'],
]);

function twToSc(str) {
  let out = '';
  for (const ch of str || '') {
    out += TW_T2S.get(ch) || ch;
  }
  return out;
}

function fixPolygonWinding(rings) {
  return rings.map((ring, idx) => {
    const area = geoArea({ type: 'Polygon', coordinates: [ring] });
    if (idx === 0) {
      return area > 2 * Math.PI ? [...ring].reverse() : ring;
    }
    return area < 2 * Math.PI ? [...ring].reverse() : ring;
  });
}

function fixD3Geometry(geometry) {
  if (!geometry) return geometry;
  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: fixPolygonWinding(geometry.coordinates) };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map(fixPolygonWinding),
    };
  }
  return geometry;
}

function largestPolyCentroid(geom) {
  let polys = [];
  if (geom.type === 'Polygon') polys = [geom.coordinates];
  else if (geom.type === 'MultiPolygon') polys = geom.coordinates;
  let bestPoly = null;
  let bestArea = -1;
  for (const poly of polys) {
    const a = geoArea({ type: 'Polygon', coordinates: poly });
    const normA = a > 2 * Math.PI ? 4 * Math.PI - a : a;
    if (normA > bestArea) {
      bestArea = normA;
      bestPoly = poly;
    }
  }
  if (!bestPoly) return null;
  const c = geoCentroid({ type: 'Polygon', coordinates: bestPoly });
  if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
    return [Number(c[0].toFixed(5)), Number(c[1].toFixed(5))];
  }
  return null;
}

function writeCountyTopo(code, features, keepQuantile) {
  const cleaned = [];
  for (const f of features) {
    if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) continue;
    const geom = fixD3Geometry(f.geometry);
    const center = largestPolyCentroid(geom);
    cleaned.push({
      type: 'Feature',
      id: f.id,
      properties: {
        ...f.properties,
        level: 'county',
        center,
      },
      geometry: geom,
    });
  }

  const rawTopo = topology({ counties: { type: 'FeatureCollection', features: cleaned } });
  const pre = topojsonSimplify.presimplify(rawTopo);
  const minWeight = topojsonSimplify.quantile(pre, keepQuantile);
  const simplified = topojsonSimplify.simplify(pre, minWeight);
  const quantized = quantize(simplified, 1e5);

  const outPath = path.join(OUT_DIR, `${code}.topo.json`);
  const content = JSON.stringify(quantized);
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(
    `  ${code}.topo.json: ${cleaned.length} sub-regions (${(content.length / 1024).toFixed(1)} KB)`
  );
  return content.length;
}

function buildTaiwan() {
  const citiesTopo = JSON.parse(fs.readFileSync(CITIES_TOPO_PATH, 'utf8'));
  const twCities = citiesTopo.objects.cities.geometries
    .map((g) => g.properties)
    .filter((p) => p.parentCode === '710000');

  const twByName = new Map();
  for (const c of twCities) {
    twByName.set(c.name, c);
  }

  const twTopo = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'tw_towns_10t.json'), 'utf8'));
  const townsFc = feature(twTopo, twTopo.objects.towns);

  const features = [];
  const unmatchedCounties = new Set();

  for (const f of townsFc.features) {
    const p = f.properties || {};
    const countyNameSc = twToSc(p.COUNTYNAME || '');
    const townNameSc = twToSc(p.TOWNNAME || '');
    const parent = twByName.get(countyNameSc);
    if (!parent) {
      unmatchedCounties.add(countyNameSc);
      continue;
    }
    const townId = `cn:TW-${p.TOWNCODE || p.TOWNID || features.length}`;
    features.push({
      type: 'Feature',
      id: townId,
      properties: {
        id: townId,
        name: townNameSc,
        nameEn: p.TOWNENG || '',
        cityId: parent.id,
        parentId: parent.id,
        parentName: parent.name,
        level: 'county',
      },
      geometry: f.geometry,
    });
  }

  if (unmatchedCounties.size > 0) {
    console.log(`  [TW note] Skipped counties not in china-cities.topo.json: ${[...unmatchedCounties].join(', ')}`);
  }
  return writeCountyTopo('710000', features, 0.22);
}

function main() {
  let total = 0;
  total += buildTaiwan();

  const specs = [
    { code: '392', q: 0.14 }, // Japan (~1,810 municipalities)
    { code: '410', q: 0.16 }, // South Korea (229 si/gun/gu)
    { code: '408', q: 0.22 }, // North Korea (~185 si/gun/guyok)
    { code: '704', q: 0.15 }, // Vietnam (~710 districts/towns/cities)
  ];

  for (const { code, q } of specs) {
    const fc = JSON.parse(fs.readFileSync(path.join(RAW_DIR, `cleaned_${code}.geojson`), 'utf8'));
    total += writeCountyTopo(code, fc.features, q);
  }

  console.log(`\nDone! Built 5 East Asia sub-region TopoJSONs (total ${(total / 1024).toFixed(1)} KB).`);
}

main();
