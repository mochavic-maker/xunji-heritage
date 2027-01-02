import { geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { usesGcj02MapLayer, wgs84ToGcj02 } from '../lib/geo';

export type MapRegionLevel = 'country' | 'province' | 'city' | 'district' | 'county' | 'admin1';

export interface MapRegionProps {
  id: string;
  name: string;
  level: MapRegionLevel;
  // Country & foreign admin-1 fields
  code?: string;
  countryCode?: string;
  nameEn?: string;
  continent?: string;
  flag?: string;
  // China & hierarchy fields
  adcode?: string;
  cityId?: string;
  cityCode?: string;
  parentId?: string;
  parentCode?: string;
  parentName?: string;
  isMunicipality?: boolean;
  isSar?: boolean;
  childType?: string;
  childCount?: number;
  center?: [number, number] | null;
}

export interface MapRegionFeature {
  id: string;
  props: MapRegionProps;
  /** Pre-computed SVG path string in MAP_W x MAP_H coordinates */
  pathD: string;
  /** Projected bounding box [[x0, y0], [x1, y1]] */
  bounds: [[number, number], [number, number]];
  /** Projected center point [x, y] */
  xy: [number, number];
  /** Concise label displayed directly on the map */
  shortLabel: string;
  /** Pre-computed lowercase search string */
  haystack: string;
}

export interface Admin1IndexEntry {
  id: string;
  props: MapRegionProps;
  haystack: string;
}

export interface WorldAdmin1Store {
  topo: Topology<Record<string, GeometryCollection<MapRegionProps>>>;
  allEntries: Admin1IndexEntry[];
  entriesById: Record<string, Admin1IndexEntry>;
  entriesByCountryCode: Record<string, Admin1IndexEntry[]>;
  /** Lazily decoded & projected features per ISO numeric country code */
  getCountryFeatures: (countryCode: string) => MapRegionFeature[];
  /** Lazily decode and return a single admin-1 feature by ID */
  getFeatureById: (regionId: string) => MapRegionFeature | null;
}

export interface MapBundle {
  countries: MapRegionFeature[];
  provinces: MapRegionFeature[];
  cities: MapRegionFeature[];
  allRegions: MapRegionFeature[];
  regionsById: Record<string, MapRegionFeature>;
  citiesByProvinceId: Record<string, MapRegionFeature[]>;
  chinaBounds: [[number, number], [number, number]];
}

export const MAP_W = 1000;
export const MAP_H = 660;
export const MAP_SCALE = 154;
/** Exact 360° horizontal wrap period in projected SVG coordinates for geoMercator().scale(MAP_SCALE) */
export const WORLD_PERIOD = 2 * Math.PI * MAP_SCALE;
export const MAP_LEFT = MAP_W / 2 - WORLD_PERIOD / 2;
export const MAP_RIGHT = MAP_W / 2 + WORLD_PERIOD / 2;

// Clean Web Mercator projection inside 1000x660
const projection = geoMercator()
  .scale(MAP_SCALE)
  .translate([MAP_W / 2, MAP_H * 0.6]);

const pathGenerator = geoPath(projection);

/**
 * Project a WGS-84 (lat, lng) coordinate into MAP_W x MAP_H SVG coordinates,
 * automatically converting China Mainland / HK / Macau coordinates to GCJ-02
 * so pins align to the meter with our China vector boundaries.
 */
export function projectGeoPoint(
  lat: number,
  lng: number,
  regionIds?: string[]
): [number, number] | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const clampedLat = Math.max(-83, Math.min(83, lat));
  const [projLng, projLat] = usesGcj02MapLayer(regionIds, clampedLat, lng)
    ? wgs84ToGcj02(lng, clampedLat)
    : [lng, clampedLat];
  const pt = projection([projLng, projLat]);
  if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
  return [pt[0], pt[1]];
}

/** Invert projected SVG coordinates [x, y] back to approximate WGS-84 [lat, lng] */
export function invertMapPoint(mapX: number, mapY: number): [number, number] | null {
  if (!projection.invert) return null;
  const res = projection.invert([mapX, mapY]);
  if (!res || !Number.isFinite(res[0]) || !Number.isFinite(res[1])) return null;
  const lng = ((((res[0] + 180) % 360) + 360) % 360) - 180;
  const lat = Math.max(-85, Math.min(85, res[1]));
  return [lat, lng];
}

let cachedBundlePromise: Promise<MapBundle> | null = null;
let cachedAdmin1Promise: Promise<WorldAdmin1Store> | null = null;

/**
 * Produces a concise, readable small map label without stripping essential identity.
 */
export function getShortMapLabel(props: MapRegionProps): string {
  const n = props.name || '';
  if (props.level === 'province') {
    if (n.startsWith('内蒙古')) return '内蒙古';
    if (n.startsWith('黑龙江')) return '黑龙江';
    if (n.startsWith('新疆')) return '新疆';
    if (n.startsWith('西藏')) return '西藏';
    if (n.startsWith('宁夏')) return '宁夏';
    if (n.startsWith('广西')) return '广西';
    if (n.startsWith('香港')) return '香港';
    if (n.startsWith('澳门')) return '澳门';
    return n.replace(/[省市]$/, '');
  }
  if (props.level === 'city') {
    if (n.endsWith('市') && n.length >= 3 && n.length <= 5) {
      return n.slice(0, -1);
    }
    if (n.endsWith('地区') && n.length >= 4) {
      return n.slice(0, -2);
    }
    if (n.includes('自治州')) {
      const cleaned = n
        .replace(
          /(布依族|苗族|土家族|侗族|彝族|藏族|羌族|回族|白族|傣族|景颇族|哈尼族|壮族|傈僳族|蒙古族|哈萨克|柯尔克孜|朝鲜族|黎族)+/g,
          ''
        )
        .replace(/自治州$/, '州');
      return cleaned.length >= 2 ? cleaned : n.slice(0, 3);
    }
    return n;
  }
  if (props.level === 'district' || props.level === 'county') {
    // Keep concise district/county names like 朝阳区, 姑苏区, 昆山市; shorten long autonomous counties
    if (n.length > 5 && (n.endsWith('自治县') || n.endsWith('自治旗'))) {
      const suffix = n.endsWith('自治旗') ? '旗' : '县';
      const cleaned = n
        .replace(
          /(布依族|苗族|土家族|侗族|彝族|藏族|羌族|回族|白族|傣族|景颇族|哈尼族|壮族|傈僳族|蒙古族|满族|瑶族|畲族|水族|拉祜族|佤族|纳西族|仡佬族|毛南族|仫佬族|东乡族|撒拉族|保安族|裕固族|土族|哈萨克|柯尔克孜|锡伯|塔吉克|朝鲜族|黎族|达斡尔族|鄂温克族|鄂伦春族|各族)+/g,
          ''
        )
        .replace(/自治[县旗]$/, suffix);
      return cleaned.length >= 2 && cleaned.length <= 5 ? cleaned : n.slice(0, 2) + suffix;
    }
    return n;
  }
  if (props.level === 'admin1') {
    if (n.endsWith('特别自治道')) return n.replace('特别自治道', '道');
    if (n.endsWith('特别自治市')) return n.replace('特别自治市', '市');
    if (n.endsWith('广域市')) return n.replace('广域市', '');
    if (n.length > 7) return n.slice(0, 6);
    return n;
  }
  return n;
}

function buildHaystack(props: MapRegionProps): string {
  return [
    props.name,
    props.nameEn,
    props.parentName,
    props.continent,
    props.adcode,
    props.code,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function buildRegionFeature(f: Feature<Geometry, MapRegionProps>): MapRegionFeature | null {
  const props = f.properties;
  if (!props || !props.id) return null;

  const pathD = pathGenerator(f) || '';
  if (!pathD) return null;

  const rawBounds = pathGenerator.bounds(f);
  const [[x0, y0], [x1, y1]] = rawBounds;
  let safeBounds: [[number, number], [number, number]] = [
    [Number.isFinite(x0) ? x0 : 0, Number.isFinite(y0) ? y0 : 0],
    [Number.isFinite(x1) ? x1 : MAP_W, Number.isFinite(y1) ? y1 : MAP_H],
  ];

  // For countries/regions spanning the ±180° antimeridian (e.g. Russia, USA, Fiji, Kiribati),
  // unwrap their MultiPolygon parts modulo WORLD_PERIOD so flyToBounds zooms tightly instead of zooming out to the whole planet.
  if (
    safeBounds[1][0] - safeBounds[0][0] > WORLD_PERIOD * 0.8 &&
    f.geometry.type === 'MultiPolygon' &&
    f.geometry.coordinates.length > 1
  ) {
    const partBounds: Array<{ minX: number; maxX: number; area: number }> = [];
    for (const poly of f.geometry.coordinates) {
      const subFeat: Feature<Geometry> = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: poly },
      };
      const sb = pathGenerator.bounds(subFeat);
      if (Number.isFinite(sb[0][0]) && Number.isFinite(sb[1][0])) {
        const w = sb[1][0] - sb[0][0];
        const h = sb[1][1] - sb[0][1];
        partBounds.push({ minX: sb[0][0], maxX: sb[1][0], area: Math.max(0.01, w * h) });
      }
    }
    if (partBounds.length > 1) {
      // Weight east-of-prime-meridian vs west-of-prime-meridian to pick anchor hemisphere
      let eastWeight = 0;
      let westWeight = 0;
      for (const pb of partBounds) {
        const mid = (pb.minX + pb.maxX) / 2;
        if (mid >= MAP_W / 2) eastWeight += pb.area;
        else westWeight += pb.area;
      }
      let uMinX = Infinity;
      let uMaxX = -Infinity;
      for (const pb of partBounds) {
        let lo = pb.minX;
        let hi = pb.maxX;
        const mid = (lo + hi) / 2;
        if (eastWeight >= westWeight && mid < MAP_LEFT + WORLD_PERIOD * 0.25) {
          lo += WORLD_PERIOD;
          hi += WORLD_PERIOD;
        } else if (westWeight > eastWeight && mid > MAP_RIGHT - WORLD_PERIOD * 0.25) {
          lo -= WORLD_PERIOD;
          hi -= WORLD_PERIOD;
        }
        if (lo < uMinX) uMinX = lo;
        if (hi > uMaxX) uMaxX = hi;
      }
      if (Number.isFinite(uMinX) && uMaxX - uMinX < safeBounds[1][0] - safeBounds[0][0]) {
        safeBounds = [
          [uMinX, safeBounds[0][1]],
          [uMaxX, safeBounds[1][1]],
        ];
      }
    }
  }

  // Prefer projected centroid from metadata when inside bounds, else pathGenerator.centroid / bbox center
  let xy: [number, number] = [
    (safeBounds[0][0] + safeBounds[1][0]) / 2,
    (safeBounds[0][1] + safeBounds[1][1]) / 2,
  ];
  const pathCent = pathGenerator.centroid(f);
  if (
    Number.isFinite(pathCent[0]) &&
    Number.isFinite(pathCent[1]) &&
    pathCent[0] >= safeBounds[0][0] &&
    pathCent[0] <= safeBounds[1][0] &&
    pathCent[1] >= safeBounds[0][1] &&
    pathCent[1] <= safeBounds[1][1]
  ) {
    xy = [pathCent[0], pathCent[1]];
  }
  if (props.center && Array.isArray(props.center) && props.center.length === 2) {
    const projected = projection(props.center);
    if (
      projected &&
      Number.isFinite(projected[0]) &&
      Number.isFinite(projected[1]) &&
      projected[0] >= safeBounds[0][0] - 4 &&
      projected[0] <= safeBounds[1][0] + 4 &&
      projected[1] >= safeBounds[0][1] - 4 &&
      projected[1] <= safeBounds[1][1] + 4
    ) {
      xy = [projected[0], projected[1]];
    }
  }

  return {
    id: props.id,
    props,
    pathD,
    bounds: safeBounds,
    xy,
    shortLabel: getShortMapLabel(props),
    haystack: buildHaystack(props),
  };
}

function unionBounds(list: MapRegionFeature[]): [[number, number], [number, number]] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of list) {
    if (item.bounds[0][0] < minX) minX = item.bounds[0][0];
    if (item.bounds[0][1] < minY) minY = item.bounds[0][1];
    if (item.bounds[1][0] > maxX) maxX = item.bounds[1][0];
    if (item.bounds[1][1] > maxY) maxY = item.bounds[1][1];
  }
  if (!Number.isFinite(minX)) {
    return [
      [0, 0],
      [MAP_W, MAP_H],
    ];
  }
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

export function loadMapBundle(): Promise<MapBundle> {
  if (cachedBundlePromise) return cachedBundlePromise;

  const base = import.meta.env.BASE_URL || '/';

  cachedBundlePromise = Promise.all([
    fetch(`${base}data/map/world.topo.json`).then((r) => {
      if (!r.ok) throw new Error('世界地图数据加载失败');
      return r.json() as Promise<Topology<{ countries: GeometryCollection<MapRegionProps> }>>;
    }),
    fetch(`${base}data/map/china-provinces.topo.json`).then((r) => {
      if (!r.ok) throw new Error('中国省级地图数据加载失败');
      return r.json() as Promise<Topology<{ provinces: GeometryCollection<MapRegionProps> }>>;
    }),
    fetch(`${base}data/map/china-cities.topo.json`).then((r) => {
      if (!r.ok) throw new Error('中国地市地图数据加载失败');
      return r.json() as Promise<Topology<{ cities: GeometryCollection<MapRegionProps> }>>;
    }),
  ])
    .then(([worldTopo, provTopo, cityTopo]) => {
      const worldFc = feature(
        worldTopo,
        worldTopo.objects.countries
      ) as unknown as FeatureCollection<Geometry, MapRegionProps>;
      const provFc = feature(
        provTopo,
        provTopo.objects.provinces
      ) as unknown as FeatureCollection<Geometry, MapRegionProps>;
      const cityFc = feature(
        cityTopo,
        cityTopo.objects.cities
      ) as unknown as FeatureCollection<Geometry, MapRegionProps>;

      const countries: MapRegionFeature[] = [];
      const provinces: MapRegionFeature[] = [];
      const cities: MapRegionFeature[] = [];
      const regionsById: Record<string, MapRegionFeature> = {};
      const citiesByProvinceId: Record<string, MapRegionFeature[]> = {};

      for (const f of worldFc.features) {
        const built = buildRegionFeature(f);
        if (!built) continue;
        countries.push(built);
        regionsById[built.id] = built;
      }

      for (const f of provFc.features) {
        const built = buildRegionFeature(f);
        if (!built) continue;
        provinces.push(built);
        regionsById[built.id] = built;
        citiesByProvinceId[built.id] = [];
      }

      for (const f of cityFc.features) {
        const built = buildRegionFeature(f);
        if (!built) continue;
        cities.push(built);
        regionsById[built.id] = built;
        const pid = built.props.parentId;
        if (pid) {
          if (!citiesByProvinceId[pid]) citiesByProvinceId[pid] = [];
          citiesByProvinceId[pid].push(built);
        }
      }

      const chinaBounds = unionBounds(provinces);
      if (regionsById['world:156']) {
        regionsById['world:156'] = {
          ...regionsById['world:156'],
          bounds: chinaBounds,
        };
      }

      const allRegions = [...provinces, ...cities, ...countries];

      return {
        countries,
        provinces,
        cities,
        allRegions,
        regionsById,
        citiesByProvinceId,
        chinaBounds,
      };
    })
    .catch((err) => {
      cachedBundlePromise = null;
      throw err;
    });

  return cachedBundlePromise;
}

/**
 * Loads the global foreign Admin-1 TopoJSON (207 countries, 4,469 provinces/states/prefectures).
 * Decodes each country's SVG paths lazily on demand so boot & search remain instant on iPhone.
 */
export function loadWorldAdmin1(): Promise<WorldAdmin1Store> {
  if (cachedAdmin1Promise) return cachedAdmin1Promise;

  const base = import.meta.env.BASE_URL || '/';

  cachedAdmin1Promise = fetch(`${base}data/map/world-admin1.topo.json`)
    .then((r) => {
      if (!r.ok) throw new Error('全球省级区划数据加载失败');
      return r.json() as Promise<Topology<Record<string, GeometryCollection<MapRegionProps>>>>;
    })
    .then((topo) => {
      const allEntries: Admin1IndexEntry[] = [];
      const entriesById: Record<string, Admin1IndexEntry> = {};
      const entriesByCountryCode: Record<string, Admin1IndexEntry[]> = {};
      const decodedCache = new Map<string, MapRegionFeature[]>();
      const decodedById = new Map<string, MapRegionFeature>();

      for (const [cc, col] of Object.entries(topo.objects)) {
        const list: Admin1IndexEntry[] = [];
        for (const geom of col.geometries) {
          const props = geom.properties as MapRegionProps | undefined;
          if (!props || !props.id) continue;
          const entry: Admin1IndexEntry = {
            id: props.id,
            props,
            haystack: buildHaystack(props),
          };
          list.push(entry);
          allEntries.push(entry);
          entriesById[entry.id] = entry;
        }
        entriesByCountryCode[cc] = list;
      }

      const getCountryFeatures = (countryCode: string): MapRegionFeature[] => {
        const hit = decodedCache.get(countryCode);
        if (hit) return hit;
        const obj = topo.objects[countryCode];
        if (!obj) {
          decodedCache.set(countryCode, []);
          return [];
        }
        const fc = feature(topo, obj) as unknown as FeatureCollection<Geometry, MapRegionProps>;
        const builtList: MapRegionFeature[] = [];
        for (const f of fc.features) {
          const built = buildRegionFeature(f);
          if (!built) continue;
          builtList.push(built);
          decodedById.set(built.id, built);
        }
        decodedCache.set(countryCode, builtList);
        return builtList;
      };

      const getFeatureById = (regionId: string): MapRegionFeature | null => {
        const cached = decodedById.get(regionId);
        if (cached) return cached;
        const entry = entriesById[regionId];
        if (!entry?.props.countryCode) return null;
        getCountryFeatures(entry.props.countryCode);
        return decodedById.get(regionId) || null;
      };

      return {
        topo,
        allEntries,
        entriesById,
        entriesByCountryCode,
        getCountryFeatures,
        getFeatureById,
      };
    })
    .catch((err) => {
      cachedAdmin1Promise = null;
      throw err;
    });

  return cachedAdmin1Promise;
}

const provinceCountiesCache = new Map<string, Promise<Record<string, MapRegionFeature[]>>>();

/**
 * Lazily fetches and projects county-level (区/县/县级市/旗) boundaries for a single
 * non-municipality Mainland province, grouped by prefecture city ID (e.g. "cn:320500").
 */
export function loadProvinceCounties(
  provCode: string
): Promise<Record<string, MapRegionFeature[]>> {
  const hit = provinceCountiesCache.get(provCode);
  if (hit) return hit;

  const base = import.meta.env.BASE_URL || '/';
  const promise = fetch(`${base}data/map/counties/${provCode}.topo.json`)
    .then((r) => {
      if (!r.ok) return null;
      return r.json() as Promise<Topology<{ counties: GeometryCollection<MapRegionProps> }>>;
    })
    .then((topo) => {
      if (!topo || !topo.objects?.counties) return {};
      const fc = feature(topo, topo.objects.counties) as unknown as FeatureCollection<
        Geometry,
        MapRegionProps
      >;
      const byCity: Record<string, MapRegionFeature[]> = {};
      for (const f of fc.features) {
        const built = buildRegionFeature(f);
        if (!built) continue;
        const cid = built.props.cityId || built.props.parentId;
        if (!cid) continue;
        if (!byCity[cid]) byCity[cid] = [];
        byCity[cid].push(built);
      }
      // Sort counties inside each city by descending bounding-box area so major counties place labels first
      for (const list of Object.values(byCity)) {
        list.sort((a, b) => {
          const areaA = (a.bounds[1][0] - a.bounds[0][0]) * (a.bounds[1][1] - a.bounds[0][1]);
          const areaB = (b.bounds[1][0] - b.bounds[0][0]) * (b.bounds[1][1] - b.bounds[0][1]);
          return areaB - areaA;
        });
      }
      return byCity;
    })
    .catch(() => {
      provinceCountiesCache.delete(provCode);
      return {};
    });

  provinceCountiesCache.set(provCode, promise);
  return promise;
}

export function getLevelLabel(props: MapRegionProps): string {
  if (props.level === 'country') return props.continent || '国家/地区';
  if (props.level === 'province') {
    if (props.isMunicipality) return '直辖市';
    if (props.isSar) return '特别行政区';
    return '省级行政区';
  }
  if (props.level === 'district') return '区县/分区';
  if (props.level === 'county') return '区县级行政区';
  if (props.level === 'admin1') return '一级行政区';
  return '地级行政区';
}
