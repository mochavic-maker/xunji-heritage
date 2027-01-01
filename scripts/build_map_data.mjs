#!/usr/bin/env node
/**
 * Builds 3 compact, pre-simplified, 100% Chinese-localized TopoJSON bundles for Xunji Map Check-in:
 *   1. public/data/map/world.topo.json          (~200 KB) - World countries/territories
 *   2. public/data/map/china-provinces.topo.json (~60 KB) - China 34 provincial units (incl. HK/MO/TW)
 *   3. public/data/map/china-cities.topo.json   (~220 KB) - China prefecture-level cities + 4 municipalities' districts
 */
import fs from 'node:fs';
import path from 'node:path';
import { geoArea, geoCentroid } from 'd3-geo';
import { topology } from 'topojson-server';
import * as topojsonSimplify from 'topojson-simplify';
import { feature, merge, quantize } from 'topojson-client';

const OUT_DIR = path.resolve('public/data/map');
fs.mkdirSync(OUT_DIR, { recursive: true });

/**
 * d3-geo interprets GeoJSON polygons on the sphere using clockwise exterior rings
 * and counter-clockwise holes (opposite of RFC 7946). Fix winding per ring so
 * no polygon wraps the whole globe (area > 2*PI).
 */
function fixPolygonWinding(rings) {
  return rings.map((ring, idx) => {
    const area = geoArea({ type: 'Polygon', coordinates: [ring] });
    if (idx === 0) {
      // Exterior ring should have area < 2*PI
      return area > 2 * Math.PI ? [...ring].reverse() : ring;
    }
    // Interior hole should have area > 2*PI (counter-clockwise in d3-geo)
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

// Complete Chinese localization + continent + flag map for world-atlas/countries-50m.json
// Format: [chineseName, continent, flag]
const WORLD_META = {
  '004': ['阿富汗', '亚洲', '🇦🇫'],
  '008': ['阿尔巴尼亚', '欧洲', '🇦🇱'],
  '010': ['南极洲', '南极洲', '🇦🇶'],
  '012': ['阿尔及利亚', '非洲', '🇩🇿'],
  '016': ['美属萨摩亚', '大洋洲', '🇦🇸'],
  '020': ['安道尔', '欧洲', '🇦🇩'],
  '024': ['安哥拉', '非洲', '🇦🇴'],
  '028': ['安提瓜和巴布达', '北美洲', '🇦🇬'],
  '031': ['阿塞拜疆', '亚洲', '🇦🇿'],
  '032': ['阿根廷', '南美洲', '🇦🇷'],
  '036': ['澳大利亚', '大洋洲', '🇦🇺'],
  '040': ['奥地利', '欧洲', '🇦🇹'],
  '044': ['巴哈马', '北美洲', '🇧🇸'],
  '048': ['巴林', '亚洲', '🇧🇭'],
  '050': ['孟加拉国', '亚洲', '🇧🇩'],
  '051': ['亚美尼亚', '亚洲', '🇦🇲'],
  '052': ['巴巴多斯', '北美洲', '🇧🇧'],
  '056': ['比利时', '欧洲', '🇧🇪'],
  '060': ['百慕大', '北美洲', '🇧🇲'],
  '064': ['不丹', '亚洲', '🇧🇹'],
  '068': ['玻利维亚', '南美洲', '🇧🇴'],
  '070': ['波黑', '欧洲', '🇧🇦'],
  '072': ['博茨瓦纳', '非洲', '🇧🇼'],
  '076': ['巴西', '南美洲', '🇧🇷'],
  '084': ['伯利兹', '北美洲', '🇧🇿'],
  '086': ['英属印度洋领地', '非洲', '🇮🇴'],
  '090': ['所罗门群岛', '大洋洲', '🇸🇧'],
  '092': ['英属维尔京群岛', '北美洲', '🇻🇬'],
  '096': ['文莱', '亚洲', '🇧🇳'],
  '100': ['保加利亚', '欧洲', '🇧🇬'],
  '104': ['缅甸', '亚洲', '🇲🇲'],
  '108': ['布隆迪', '非洲', '🇧🇮'],
  '112': ['白俄罗斯', '欧洲', '🇧🇾'],
  '116': ['柬埔寨', '亚洲', '🇰🇭'],
  '120': ['喀麦隆', '非洲', '🇨🇲'],
  '124': ['加拿大', '北美洲', '🇨🇦'],
  '132': ['佛得角', '非洲', '🇨🇻'],
  '136': ['开曼群岛', '北美洲', '🇰🇾'],
  '140': ['中非', '非洲', '🇨🇫'],
  '144': ['斯里兰卡', '亚洲', '🇱🇰'],
  '148': ['乍得', '非洲', '🇹🇩'],
  '152': ['智利', '南美洲', '🇨🇱'],
  '156': ['中国', '亚洲', '🇨🇳'],
  '170': ['哥伦比亚', '南美洲', '🇨🇴'],
  '174': ['科摩罗', '非洲', '🇰🇲'],
  '178': ['刚果（布）', '非洲', '🇨🇬'],
  '180': ['刚果（金）', '非洲', '🇨🇩'],
  '184': ['库克群岛', '大洋洲', '🇨🇰'],
  '188': ['哥斯达黎加', '北美洲', '🇨🇷'],
  '191': ['克罗地亚', '欧洲', '🇭🇷'],
  '192': ['古巴', '北美洲', '🇨🇺'],
  '196': ['塞浦路斯', '欧洲', '🇨🇾'],
  '203': ['捷克', '欧洲', '🇨🇿'],
  '204': ['贝宁', '非洲', '🇧🇯'],
  '208': ['丹麦', '欧洲', '🇩🇰'],
  '212': ['多米尼克', '北美洲', '🇩🇲'],
  '214': ['多米尼加', '北美洲', '🇩🇴'],
  '218': ['厄瓜多尔', '南美洲', '🇪🇨'],
  '222': ['萨尔瓦多', '北美洲', '🇸🇻'],
  '226': ['赤道几内亚', '非洲', '🇬🇶'],
  '231': ['埃塞俄比亚', '非洲', '🇪🇹'],
  '232': ['厄立特里亚', '非洲', '🇪🇷'],
  '233': ['爱沙尼亚', '欧洲', '🇪🇪'],
  '234': ['法罗群岛', '欧洲', '🇫🇴'],
  '238': ['福克兰群岛', '南美洲', '🇫🇰'],
  '239': ['南乔治亚和南桑威奇群岛', '南美洲', '🇬🇸'],
  '242': ['斐济', '大洋洲', '🇫🇯'],
  '246': ['芬兰', '欧洲', '🇫🇮'],
  '248': ['奥兰群岛', '欧洲', '🇦🇽'],
  '250': ['法国', '欧洲', '🇫🇷'],
  '258': ['法属波利尼西亚', '大洋洲', '🇵🇫'],
  '260': ['法属南部领地', '非洲', '🇹🇫'],
  '262': ['吉布提', '非洲', '🇩🇯'],
  '266': ['加蓬', '非洲', '🇬🇦'],
  '268': ['格鲁吉亚', '亚洲', '🇬🇪'],
  '270': ['冈比亚', '非洲', '🇬🇲'],
  '275': ['巴勒斯坦', '亚洲', '🇵🇸'],
  '276': ['德国', '欧洲', '🇩🇪'],
  '288': ['加纳', '非洲', '🇬🇭'],
  '296': ['基里巴斯', '大洋洲', '🇰🇮'],
  '300': ['希腊', '欧洲', '🇬🇷'],
  '304': ['格陵兰', '北美洲', '🇬🇱'],
  '308': ['格林纳达', '北美洲', '🇬🇩'],
  '316': ['关岛', '大洋洲', '🇬🇺'],
  '320': ['危地马拉', '北美洲', '🇬🇹'],
  '324': ['几内亚', '非洲', '🇬🇳'],
  '328': ['圭亚那', '南美洲', '🇬🇾'],
  '332': ['海地', '北美洲', '🇭🇹'],
  '334': ['赫德岛和麦克唐纳群岛', '大洋洲', '🇭🇲'],
  '336': ['梵蒂冈', '欧洲', '🇻🇦'],
  '340': ['洪都拉斯', '北美洲', '🇭🇳'],
  '348': ['匈牙利', '欧洲', '🇭🇺'],
  '352': ['冰岛', '欧洲', '🇮🇸'],
  '356': ['印度', '亚洲', '🇮🇳'],
  '360': ['印度尼西亚', '亚洲', '🇮🇩'],
  '364': ['伊朗', '亚洲', '🇮🇷'],
  '368': ['伊拉克', '亚洲', '🇮🇶'],
  '372': ['爱尔兰', '欧洲', '🇮🇪'],
  '376': ['以色列', '亚洲', '🇮🇱'],
  '380': ['意大利', '欧洲', '🇮🇹'],
  '384': ['科特迪瓦', '非洲', '🇨🇮'],
  '388': ['牙买加', '北美洲', '🇯🇲'],
  '392': ['日本', '亚洲', '🇯🇵'],
  '398': ['哈萨克斯坦', '亚洲', '🇰🇿'],
  '400': ['约旦', '亚洲', '🇯🇴'],
  '404': ['肯尼亚', '非洲', '🇰🇪'],
  '408': ['朝鲜', '亚洲', '🇰🇵'],
  '410': ['韩国', '亚洲', '🇰🇷'],
  '414': ['科威特', '亚洲', '🇰🇼'],
  '417': ['吉尔吉斯斯坦', '亚洲', '🇰🇬'],
  '418': ['老挝', '亚洲', '🇱🇦'],
  '422': ['黎巴嫩', '亚洲', '🇱🇧'],
  '426': ['莱索托', '非洲', '🇱🇸'],
  '428': ['拉脱维亚', '欧洲', '🇱🇻'],
  '430': ['利比里亚', '非洲', '🇱🇷'],
  '434': ['利比亚', '非洲', '🇱🇾'],
  '438': ['列支敦士登', '欧洲', '🇱🇮'],
  '440': ['立陶宛', '欧洲', '🇱🇹'],
  '442': ['卢森堡', '欧洲', '🇱🇺'],
  '450': ['马达加斯加', '非洲', '🇲🇬'],
  '454': ['马拉维', '非洲', '🇲🇼'],
  '458': ['马来西亚', '亚洲', '🇲🇾'],
  '462': ['马尔代夫', '亚洲', '🇲🇻'],
  '466': ['马里', '非洲', '🇲🇱'],
  '470': ['马耳他', '欧洲', '🇲🇹'],
  '478': ['毛里塔尼亚', '非洲', '🇲🇷'],
  '480': ['毛里求斯', '非洲', '🇲🇺'],
  '484': ['墨西哥', '北美洲', '🇲🇽'],
  '492': ['摩纳哥', '欧洲', '🇲🇨'],
  '496': ['蒙古', '亚洲', '🇲🇳'],
  '498': ['摩尔多瓦', '欧洲', '🇲🇩'],
  '499': ['黑山', '欧洲', '🇲🇪'],
  '500': ['蒙特塞拉特', '北美洲', '🇲🇸'],
  '504': ['摩洛哥', '非洲', '🇲🇦'],
  '508': ['莫桑比克', '非洲', '🇲🇿'],
  '512': ['阿曼', '亚洲', '🇴🇲'],
  '516': ['纳米比亚', '非洲', '🇳🇦'],
  '520': ['瑙鲁', '大洋洲', '🇳🇷'],
  '524': ['尼泊尔', '亚洲', '🇳🇵'],
  '528': ['荷兰', '欧洲', '🇳🇱'],
  '531': ['库拉索', '北美洲', '🇨🇼'],
  '533': ['阿鲁巴', '北美洲', '🇦🇼'],
  '534': ['荷属圣马丁', '北美洲', '🇸🇽'],
  '540': ['新喀里多尼亚', '大洋洲', '🇳🇨'],
  '548': ['瓦努阿图', '大洋洲', '🇻🇺'],
  '554': ['新西兰', '大洋洲', '🇳🇿'],
  '558': ['尼加拉瓜', '北美洲', '🇳🇮'],
  '562': ['尼日尔', '非洲', '🇳🇪'],
  '566': ['尼日利亚', '非洲', '🇳🇬'],
  '570': ['纽埃', '大洋洲', '🇳🇺'],
  '574': ['诺福克岛', '大洋洲', '🇳🇫'],
  '578': ['挪威', '欧洲', '🇳🇴'],
  '580': ['北马里亚纳群岛', '大洋洲', '🇲🇵'],
  '583': ['密克罗尼西亚', '大洋洲', '🇫🇲'],
  '584': ['马绍尔群岛', '大洋洲', '🇲🇭'],
  '585': ['帕劳', '大洋洲', '🇵🇼'],
  '586': ['巴基斯坦', '亚洲', '🇵🇰'],
  '591': ['巴拿马', '北美洲', '🇵🇦'],
  '598': ['巴布亚新几内亚', '大洋洲', '🇵🇬'],
  '600': ['巴拉圭', '南美洲', '🇵🇾'],
  '604': ['秘鲁', '南美洲', '🇵🇪'],
  '608': ['菲律宾', '亚洲', '🇵🇭'],
  '612': ['皮特凯恩群岛', '大洋洲', '🇵🇳'],
  '616': ['波兰', '欧洲', '🇵🇱'],
  '620': ['葡萄牙', '欧洲', '🇵🇹'],
  '624': ['几内亚比绍', '非洲', '🇬🇼'],
  '626': ['东帝汶', '亚洲', '🇹🇱'],
  '630': ['波多黎各', '北美洲', '🇵🇷'],
  '634': ['卡塔尔', '亚洲', '🇶🇦'],
  '642': ['罗马尼亚', '欧洲', '🇷🇴'],
  '643': ['俄罗斯', '欧洲', '🇷🇺'],
  '646': ['卢旺达', '非洲', '🇷🇼'],
  '652': ['圣巴泰勒米', '北美洲', '🇧🇱'],
  '654': ['圣赫勒拿', '非洲', '🇸🇭'],
  '659': ['圣基茨和尼维斯', '北美洲', '🇰🇳'],
  '660': ['安圭拉', '北美洲', '🇦🇮'],
  '662': ['圣卢西亚', '北美洲', '🇱🇨'],
  '663': ['法属圣马丁', '北美洲', '🇲🇫'],
  '666': ['圣皮埃尔和密克隆', '北美洲', '🇵🇲'],
  '667': ['圣文森特', '北美洲', '🇻🇨'],
  '670': ['圣文森特和格林纳丁斯', '北美洲', '🇻🇨'],
  '674': ['圣马力诺', '欧洲', '🇸🇲'],
  '678': ['圣多美和普林西比', '非洲', '🇸🇹'],
  '682': ['沙特阿拉伯', '亚洲', '🇸🇦'],
  '686': ['塞内加尔', '非洲', '🇸🇳'],
  '688': ['塞尔维亚', '欧洲', '🇷🇸'],
  '690': ['塞舌尔', '非洲', '🇸🇨'],
  '694': ['塞拉利昂', '非洲', '🇸🇱'],
  '702': ['新加坡', '亚洲', '🇸🇬'],
  '703': ['斯洛伐克', '欧洲', '🇸🇰'],
  '704': ['越南', '亚洲', '🇻🇳'],
  '705': ['斯洛文尼亚', '欧洲', '🇸🇮'],
  '706': ['索马里', '非洲', '🇸🇴'],
  '710': ['南非', '非洲', '🇿🇦'],
  '716': ['津巴布韦', '非洲', '🇿🇼'],
  '724': ['西班牙', '欧洲', '🇪🇸'],
  '728': ['南苏丹', '非洲', '🇸🇸'],
  '729': ['苏丹', '非洲', '🇸🇩'],
  '732': ['西撒哈拉', '非洲', '🇪🇭'],
  '740': ['苏里南', '南美洲', '🇸🇷'],
  '748': ['斯威士兰', '非洲', '🇸🇿'],
  '752': ['瑞典', '欧洲', '🇸🇪'],
  '756': ['瑞士', '欧洲', '🇨🇭'],
  '760': ['叙利亚', '亚洲', '🇸🇾'],
  '762': ['塔吉克斯坦', '亚洲', '🇹🇯'],
  '764': ['泰国', '亚洲', '🇹🇭'],
  '768': ['多哥', '非洲', '🇹🇬'],
  '776': ['汤加', '大洋洲', '🇹🇴'],
  '780': ['特立尼达和多巴哥', '北美洲', '🇹🇹'],
  '784': ['阿联酋', '亚洲', '🇦🇪'],
  '788': ['突尼斯', '非洲', '🇹🇳'],
  '792': ['土耳其', '亚洲', '🇹🇷'],
  '795': ['土库曼斯坦', '亚洲', '🇹🇲'],
  '796': ['特克斯和凯科斯群岛', '北美洲', '🇹🇨'],
  '800': ['乌干达', '非洲', '🇺🇬'],
  '804': ['乌克兰', '欧洲', '🇺🇦'],
  '807': ['北马其顿', '欧洲', '🇲🇰'],
  '818': ['埃及', '非洲', '🇪🇬'],
  '826': ['英国', '欧洲', '🇬🇧'],
  '831': ['根西岛', '欧洲', '🇬🇬'],
  '832': ['泽西岛', '欧洲', '🇯🇪'],
  '833': ['马恩岛', '欧洲', '🇮🇲'],
  '834': ['坦桑尼亚', '非洲', '🇹🇿'],
  '840': ['美国', '北美洲', '🇺🇸'],
  '850': ['美属维尔京群岛', '北美洲', '🇻🇮'],
  '854': ['布基纳法索', '非洲', '🇧🇫'],
  '858': ['乌拉圭', '南美洲', '🇺🇾'],
  '860': ['乌兹别克斯坦', '亚洲', '🇺🇿'],
  '862': ['委内瑞拉', '南美洲', '🇻🇪'],
  '876': ['瓦利斯和富图纳', '大洋洲', '🇼🇫'],
  '882': ['萨摩亚', '大洋洲', '🇼🇸'],
  '887': ['也门', '亚洲', '🇾🇪'],
  '894': ['赞比亚', '非洲', '🇿🇲'],
};

const EXTRA_BY_NAME = {
  'Kosovo': ['xk', '科索沃', '欧洲', '🏳️'],
  'N. Cyprus': ['nc', '北塞浦路斯', '欧洲', '🏳️'],
  'Somaliland': ['sl', '索马里兰', '非洲', '🏳️'],
};

const COUNTRY_CHILD_TYPE = {
  '156': '省级行政区',
  '392': '都道府县',
  '410': '道/广域市',
  '840': '州/特区',
  '276': '联邦州',
  '036': '州/领地',
  '124': '省/地区',
  '643': '联邦主体',
  '764': '府',
  '356': '邦/直辖区',
  '076': '州/特区',
  '484': '州/特区',
  '250': '省/海外省',
  '380': '省',
  '724': '省/自治市',
  '826': '郡/区',
  '704': '省/直辖市',
  '458': '州/直辖区',
  '360': '省/特区',
  '792': '省',
  '756': '州',
  '040': '联邦州',
  '528': '省',
  '056': '省/大区',
  '620': '区/自治区',
  '554': '大区',
};

/**
 * Official 2025 Vietnam Provincial Reform (Resolution 202/2025/QH15, effective 2025-07-01):
 * Consolidates 63 former provinces/cities into 34 provincial-level units (6 centrally-run cities + 28 provinces).
 * Format: [newCode, zhName, enName, formerIso3166_2Codes[]]
 */
const VIETNAM_2025_UNITS = [
  // 6 Centrally-run Cities
  ['VN-HN', '河内市', 'Hanoi', ['VN-HN']],
  ['VN-HP', '海防市', 'Hai Phong (incl. Hai Duong)', ['VN-HP', 'VN-61']],
  ['VN-26', '顺化市', 'Hue', ['VN-26']],
  ['VN-DN', '岘港市', 'Da Nang (incl. Quang Nam)', ['VN-DN', 'VN-27']],
  ['VN-SG', '胡志明市', 'Ho Chi Minh City (incl. Binh Duong, Ba Ria-Vung Tau)', ['VN-SG', 'VN-43', 'VN-57']],
  ['VN-CT', '芹苴市', 'Can Tho (incl. Soc Trang, Hau Giang)', ['VN-CT', 'VN-52', 'VN-73']],
  // 11 Unchanged Provinces (9 provinces + Hanoi & Hue above = 11 unchanged total)
  ['VN-04', '高平省', 'Cao Bang', ['VN-04']],
  ['VN-71', '奠边省', 'Dien Bien', ['VN-71']],
  ['VN-23', '河静省', 'Ha Tinh', ['VN-23']],
  ['VN-01', '莱州省', 'Lai Chau', ['VN-01']],
  ['VN-09', '谅山省', 'Lang Son', ['VN-09']],
  ['VN-22', '乂安省', 'Nghe An', ['VN-22']],
  ['VN-13', '广宁省', 'Quang Ninh', ['VN-13']],
  ['VN-05', '山罗省', 'Son La', ['VN-05']],
  ['VN-21', '清化省', 'Thanh Hoa', ['VN-21']],
  // 19 Merged Provinces
  ['VN-07', '宣光省', 'Tuyen Quang (incl. Ha Giang)', ['VN-03', 'VN-07']],
  ['VN-02', '老街省', 'Lao Cai (incl. Yen Bai)', ['VN-06', 'VN-02']],
  ['VN-69', '太原省', 'Thai Nguyen (incl. Bac Kan)', ['VN-53', 'VN-69']],
  ['VN-68', '富寿省', 'Phu Tho (incl. Vinh Phuc, Hoa Binh)', ['VN-70', 'VN-14', 'VN-68']],
  ['VN-56', '北宁省', 'Bac Ninh (incl. Bac Giang)', ['VN-54', 'VN-56']],
  ['VN-66', '兴安省', 'Hung Yen (incl. Thai Binh)', ['VN-20', 'VN-66']],
  ['VN-18', '宁平省', 'Ninh Binh (incl. Ha Nam, Nam Dinh)', ['VN-63', 'VN-67', 'VN-18']],
  ['VN-25', '广治省', 'Quang Tri (incl. Quang Binh)', ['VN-24', 'VN-25']],
  ['VN-29', '广义省', 'Quang Ngai (incl. Kon Tum)', ['VN-28', 'VN-29']],
  ['VN-30', '嘉莱省', 'Gia Lai (incl. Binh Dinh)', ['VN-31', 'VN-30']],
  ['VN-34', '庆和省', 'Khanh Hoa (incl. Ninh Thuan)', ['VN-36', 'VN-34']],
  ['VN-35', '林同省', 'Lam Dong (incl. Dak Nong, Binh Thuan)', ['VN-72', 'VN-40', 'VN-35']],
  ['VN-33', '多乐省', 'Dak Lak (incl. Phu Yen)', ['VN-32', 'VN-33']],
  ['VN-39', '同奈省', 'Dong Nai (incl. Binh Phuoc)', ['VN-58', 'VN-39']],
  ['VN-37', '西宁省', 'Tay Ninh (incl. Long An)', ['VN-41', 'VN-37']],
  ['VN-49', '永隆省', 'Vinh Long (incl. Ben Tre, Tra Vinh)', ['VN-50', 'VN-51', 'VN-49']],
  ['VN-45', '同塔省', 'Dong Thap (incl. Tien Giang)', ['VN-46', 'VN-45']],
  ['VN-59', '金瓯省', 'Ca Mau (incl. Bac Lieu)', ['VN-55', 'VN-59']],
  ['VN-44', '安江省', 'An Giang (incl. Kien Giang)', ['VN-47', 'VN-44']],
];

function mergeVietnam2025(vnOldFeatures) {
  const vnTopo = topology({ vn: { type: 'FeatureCollection', features: vnOldFeatures } });
  const geomsByCode = new Map();
  for (const g of vnTopo.objects.vn.geometries) {
    geomsByCode.set(g.properties.code, g);
  }

  const mergedFeatures = [];
  const usedCodes = new Set();

  for (const [newCode, zhName, enName, oldCodes] of VIETNAM_2025_UNITS) {
    const matched = [];
    for (const c of oldCodes) {
      const g = geomsByCode.get(c);
      if (!g) throw new Error(`Missing old Vietnam province geometry: ${c} for ${zhName}`);
      matched.push(g);
      usedCodes.add(c);
    }

    const mergedGeom = fixD3Geometry(merge(vnTopo, matched));
    const centroid = geoCentroid({ type: 'Feature', properties: {}, geometry: mergedGeom });
    const center =
      Number.isFinite(centroid[0]) && Number.isFinite(centroid[1])
        ? [Number(centroid[0].toFixed(3)), Number(centroid[1].toFixed(3))]
        : null;

    mergedFeatures.push({
      type: 'Feature',
      id: `adm1:${newCode}`,
      properties: {
        id: `adm1:${newCode}`,
        code: newCode,
        countryCode: '704',
        parentId: 'world:704',
        parentName: '越南',
        continent: '亚洲',
        flag: '🇻🇳',
        name: zhName,
        nameEn: enName,
        level: 'admin1',
        center,
      },
      geometry: mergedGeom,
    });
  }

  if (usedCodes.size !== vnOldFeatures.length) {
    const unused = vnOldFeatures.map((f) => f.properties.code).filter((c) => !usedCodes.has(c));
    throw new Error(`Vietnam 2025 merge missed old provinces: ${unused.join(', ')}`);
  }

  console.log(`Vietnam 2025 reform: topologically merged ${vnOldFeatures.length} -> ${mergedFeatures.length} provincial units`);
  return mergedFeatures;
}

function buildWorldAdmin1() {
  const cleanedPath = '/tmp/map_raw/world_admin1/cleaned_admin1.json';
  if (!fs.existsSync(cleanedPath)) {
    throw new Error(`Missing ${cleanedPath}. Run python3 scripts/prepare_world_admin1.py first.`);
  }
  const raw = JSON.parse(fs.readFileSync(cleanedPath, 'utf8'));

  // Group features by countryCode so TopoJSON objects are keyed by countryCode (instant lazy decode per country!)
  const grouped = {};
  const vnRawFeatures = [];

  for (const f of raw.features) {
    const p = f.properties;
    const cc = p.countryCode;
    const countryMeta = WORLD_META[cc];
    const countryName = countryMeta ? countryMeta[0] : (cc === 'xk' ? '科索沃' : '');
    const countryFlag = countryMeta ? countryMeta[2] : '🌐';
    const continent = countryMeta ? countryMeta[1] : '其他';

    const fixedFeat = {
      type: 'Feature',
      id: p.id,
      properties: {
        id: p.id,
        code: p.code,
        countryCode: cc,
        parentId: `world:${cc}`,
        parentName: countryName,
        continent,
        flag: countryFlag,
        name: p.name,
        nameEn: p.nameEn,
        level: 'admin1',
        center: p.center,
      },
      geometry: fixD3Geometry(f.geometry),
    };

    if (cc === '704') {
      vnRawFeatures.push(fixedFeat);
      continue;
    }

    if (!grouped[cc]) {
      grouped[cc] = { type: 'FeatureCollection', features: [] };
    }
    grouped[cc].features.push(fixedFeat);
  }

  // Replace Vietnam (704) with the official 2025 34-province topologically merged boundaries
  if (vnRawFeatures.length > 0) {
    grouped['704'] = {
      type: 'FeatureCollection',
      features: mergeVietnam2025(vnRawFeatures),
    };
  }

  // Only keep countries that actually have >= 2 admin-1 divisions (single-unit microstates like Vatican/Monaco don't need an admin1 layer)
  const filteredGrouped = {};
  const finalCounts = {};
  let totalRegions = 0;
  for (const [cc, fc] of Object.entries(grouped)) {
    if (fc.features.length < 2) continue;
    filteredGrouped[cc] = fc;
    finalCounts[cc] = fc.features.length;
    totalRegions += fc.features.length;
  }

  const topoRaw = topology(filteredGrouped);
  const pre = topojsonSimplify.presimplify(topoRaw);
  // Keep 22% highest-weight vertices (~3.1MB raw / ~750KB gzipped) with crisp worldwide borders
  const simp = topojsonSimplify.simplify(pre, topojsonSimplify.quantile(pre, 0.22));
  const q = quantize(simp, 5e4);

  const outPath = path.join(OUT_DIR, 'world-admin1.topo.json');
  fs.writeFileSync(outPath, JSON.stringify(q));
  console.log(
    `world-admin1.topo.json: ${totalRegions} regions across ${Object.keys(filteredGrouped).length} countries, ${(fs.statSync(outPath).size / 1024).toFixed(1)} KB`
  );
  return finalCounts;
}

function buildWorld(admin1Counts) {
  const raw = JSON.parse(fs.readFileSync('node_modules/world-atlas/countries-50m.json', 'utf8'));
  const rawFc = feature(raw, raw.objects.countries);
  const filteredGeoms = [];
  const seenIds = new Set();

  raw.objects.countries.geometries.forEach((g, idx) => {
    const rawId = g.id;
    const rawName = g.properties?.name || '';
    // Taiwan (158), Hong Kong (344), Macao (446) are rendered as official Chinese provincial divisions
    if (['158', '344', '446'].includes(rawId)) return;
    // Skip disputed tiny/duplicate territories
    if (['Siachen Glacier', 'Ashmore and Cartier Is.', 'Indian Ocean Ter.'].includes(rawName)) return;

    let code = rawId;
    let zhName = rawName;
    let continent = '其他';
    let flag = '🌐';

    if (rawId && WORLD_META[rawId]) {
      [zhName, continent, flag] = WORLD_META[rawId];
    } else if (EXTRA_BY_NAME[rawName]) {
      [code, zhName, continent, flag] = EXTRA_BY_NAME[rawName];
    } else {
      return;
    }

    if (seenIds.has(code)) return;
    seenIds.add(code);

    const centroid = geoCentroid(rawFc.features[idx]);
    const center =
      Number.isFinite(centroid[0]) && Number.isFinite(centroid[1])
        ? [Number(centroid[0].toFixed(3)), Number(centroid[1].toFixed(3))]
        : null;

    const childCount = code === '156' ? 34 : admin1Counts[code] || 0;
    const childType = childCount > 0 ? COUNTRY_CHILD_TYPE[code] || '省级区划' : undefined;

    filteredGeoms.push({
      ...g,
      id: `world:${code}`,
      properties: {
        id: `world:${code}`,
        code,
        name: zhName,
        nameEn: rawName,
        continent,
        flag,
        level: 'country',
        childCount,
        childType,
        center,
      },
    });
  });

  // Preserve full 50m geometry precision (already compact & keeps Vatican, Monaco, Maldives, Singapore!)
  const trimmed = {
    ...raw,
    objects: {
      countries: {
        type: 'GeometryCollection',
        geometries: filteredGeoms,
      },
    },
  };
  // Prune unreferenced arcs without simplifying away microstates
  const pre = topojsonSimplify.presimplify(trimmed);
  const pruned = topojsonSimplify.simplify(pre, 0);
  const q = quantize(pruned, 1e5);

  const outPath = path.join(OUT_DIR, 'world.topo.json');
  fs.writeFileSync(outPath, JSON.stringify(q));
  console.log(`world.topo.json: ${filteredGeoms.length} countries/territories, ${(fs.statSync(outPath).size / 1024).toFixed(1)} KB`);
}

function buildChina() {
  const MUNICIPALITIES = new Set(['110000', '120000', '310000', '500000']);
  const SARS = new Set(['810000', '820000']);

  const provRaw = JSON.parse(fs.readFileSync('/tmp/map_raw/china/100000_full.json', 'utf8'));
  const provFeatures = [];
  const cityFeatures = [];

  const provMetaByAdcode = new Map();

  for (const f of provRaw.features) {
    const p = f.properties || {};
    const adcode = String(p.adcode || '');
    if (!/^\d{6}$/.test(adcode) || adcode === '100000') continue;
    if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) continue;

    const name = p.name;
    const isMunicipality = MUNICIPALITIES.has(adcode);
    const isSar = SARS.has(adcode);
    const isTaiwan = adcode === '710000';
    const childType = isMunicipality ? '区县' : isSar ? '分区' : isTaiwan ? '县市' : '地级市';

    // Load child cities / municipality districts / Taiwan counties & cities
    const childPath = `/tmp/map_raw/china/${adcode}_full.json`;
    let childCount = 0;

    if (isTaiwan) {
      const twPath = '/tmp/map_raw/world_admin1/taiwan_counties.json';
      if (fs.existsSync(twPath)) {
        const twGeo = JSON.parse(fs.readFileSync(twPath, 'utf8'));
        for (const tf of twGeo.features || []) {
          if (!tf.geometry || !['Polygon', 'MultiPolygon'].includes(tf.geometry.type)) continue;
          childCount++;
          cityFeatures.push({
            type: 'Feature',
            id: tf.id,
            properties: tf.properties,
            geometry: fixD3Geometry(tf.geometry),
          });
        }
      }
    } else if (fs.existsSync(childPath)) {
      const childGeo = JSON.parse(fs.readFileSync(childPath, 'utf8'));
      for (const cf of childGeo.features || []) {
        const cp = cf.properties || {};
        const cadcode = String(cp.adcode || '');
        if (!/^\d{6}$/.test(cadcode) || !cf.geometry || !['Polygon', 'MultiPolygon'].includes(cf.geometry.type)) {
          continue;
        }
        childCount++;
        const rawCenter = cp.centroid || cp.center || null;
        const center = Array.isArray(rawCenter)
          ? [Number(rawCenter[0].toFixed(3)), Number(rawCenter[1].toFixed(3))]
          : null;
        cityFeatures.push({
          type: 'Feature',
          id: `cn:${cadcode}`,
          properties: {
            id: `cn:${cadcode}`,
            adcode: cadcode,
            name: cp.name,
            parentId: `cn:${adcode}`,
            parentCode: adcode,
            parentName: name,
            level: isMunicipality || isSar ? 'district' : 'city',
            center,
          },
          geometry: fixD3Geometry(cf.geometry),
        });
      }
    }

    const rawCenter = p.centroid || p.center || null;
    const center = Array.isArray(rawCenter)
      ? [Number(rawCenter[0].toFixed(3)), Number(rawCenter[1].toFixed(3))]
      : null;

    provMetaByAdcode.set(adcode, {
      id: `cn:${adcode}`,
      adcode,
      name,
      parentId: 'world:156',
      level: 'province',
      isMunicipality,
      isSar,
      childType,
      childCount,
      center,
      fallbackGeom: fixD3Geometry(f.geometry),
    });
  }

  // 1. Build simplified & quantized china-cities TopoJSON first (1e5 precision)
  const cityTopoRaw = topology({ cities: { type: 'FeatureCollection', features: cityFeatures } });
  const cityPre = topojsonSimplify.presimplify(cityTopoRaw);
  const citySimp = topojsonSimplify.simplify(cityPre, topojsonSimplify.quantile(cityPre, 0.85));
  const cityQ = quantize(citySimp, 1e5);
  const cityOut = path.join(OUT_DIR, 'china-cities.topo.json');
  fs.writeFileSync(cityOut, JSON.stringify(cityQ));
  console.log(`china-cities.topo.json: ${cityFeatures.length} cities/districts, ${(fs.statSync(cityOut).size / 1024).toFixed(1)} KB`);

  // 2. Derive EVERY province boundary directly by topologically merging its cities from cityQ!
  //    This guarantees bit-for-bit identical outer borders between provinces and cities/districts (0 edge slivers at any zoom).
  const geomsByParent = new Map();
  for (const g of cityQ.objects.cities.geometries) {
    const pcode = g.properties.parentCode;
    if (!geomsByParent.has(pcode)) geomsByParent.set(pcode, []);
    geomsByParent.get(pcode).push(g);
  }

  for (const [adcode, meta] of provMetaByAdcode.entries()) {
    const childGeoms = geomsByParent.get(adcode) || [];
    const { fallbackGeom, ...props } = meta;
    const mergedGeom =
      childGeoms.length > 0 ? fixD3Geometry(merge(cityQ, childGeoms)) : fallbackGeom;
    provFeatures.push({
      type: 'Feature',
      id: props.id,
      properties: props,
      geometry: mergedGeom,
    });
  }

  // Quantize derived provinces onto the exact same grid (no extra destructive simplification on shared borders)
  const provTopoRaw = topology({ provinces: { type: 'FeatureCollection', features: provFeatures } });
  const provQ = quantize(provTopoRaw, 1e5);
  const provOut = path.join(OUT_DIR, 'china-provinces.topo.json');
  fs.writeFileSync(provOut, JSON.stringify(provQ));
  console.log(`china-provinces.topo.json: ${provFeatures.length} provinces (exact-merged from cities), ${(fs.statSync(provOut).size / 1024).toFixed(1)} KB`);
}

const admin1Counts = buildWorldAdmin1();
buildWorld(admin1Counts);
buildChina();
