import { geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, FeatureCollection, Geometry } from 'geojson';

export type MapRegionLevel = 'country' | 'province' | 'city' | 'district';

export interface MapRegionProps {
  id: string;
  name: string;
  level: MapRegionLevel;
  // Country fields
  code?: string;
  nameEn?: string;
  continent?: string;
  flag?: string;
  // China fields
  adcode?: string;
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
  /** Pre-computed lowercase search string */
  haystack: string;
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

// Clean Web Mercator projection clipped naturally around -58°..82° lat inside 1000x660
const projection = geoMercator()
  .scale(154)
  .translate([MAP_W / 2, MAP_H * 0.6]);

const pathGenerator = geoPath(projection);

let cachedBundlePromise: Promise<MapBundle> | null = null;

function buildRegionFeature(f: Feature<Geometry, MapRegionProps>): MapRegionFeature | null {
  const props = f.properties;
  if (!props || !props.id) return null;

  const pathD = pathGenerator(f) || '';
  if (!pathD) return null;

  const rawBounds = pathGenerator.bounds(f);
  const [[x0, y0], [x1, y1]] = rawBounds;
  const safeBounds: [[number, number], [number, number]] = [
    [Number.isFinite(x0) ? x0 : 0, Number.isFinite(y0) ? y0 : 0],
    [Number.isFinite(x1) ? x1 : MAP_W, Number.isFinite(y1) ? y1 : MAP_H],
  ];

  let xy: [number, number] = [
    (safeBounds[0][0] + safeBounds[1][0]) / 2,
    (safeBounds[0][1] + safeBounds[1][1]) / 2,
  ];
  if (props.center && Array.isArray(props.center) && props.center.length === 2) {
    const projected = projection(props.center);
    if (projected && Number.isFinite(projected[0]) && Number.isFinite(projected[1])) {
      xy = [projected[0], projected[1]];
    }
  }

  const haystack = [
    props.name,
    props.nameEn,
    props.parentName,
    props.continent,
    props.adcode,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return {
    id: props.id,
    props,
    pathD,
    bounds: safeBounds,
    xy,
    haystack,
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
        // Filter out extreme Antarctica sliver below projection bottom if needed, keep all countries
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

      // Compute clean China bounding box from provinces
      const chinaBounds = unionBounds(provinces);
      // Sync China country feature bounds with provincial bounds so "Zoom to China" frames all 34 provinces nicely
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

export function getLevelLabel(props: MapRegionProps): string {
  if (props.level === 'country') return props.continent || '国家/地区';
  if (props.level === 'province') {
    if (props.isMunicipality) return '直辖市';
    if (props.isSar) return '特别行政区';
    return '省级行政区';
  }
  if (props.level === 'district') return '区县/分区';
  return '地级行政区';
}
