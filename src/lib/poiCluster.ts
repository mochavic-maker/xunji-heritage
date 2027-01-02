import { MAP_W, projectGeoPoint, WORLD_PERIOD } from '../data/mapLoader';
import type { CheckinRecord, HeritageItem } from '../types/heritage';

export interface ProjectedPoiSpot {
  /** Stable key grouping items at the exact same venue / ~50m coordinate */
  spotKey: string;
  /** Projected SVG map coordinates [x, y] in base world copy (copy = 0) */
  mapX: number;
  mapY: number;
  /** Representative WGS-84 coordinates */
  lat: number;
  lng: number;
  /** Representative venue or primary item title */
  label: string;
  precision: 'exact' | 'venue' | 'region';
  /** All heritage items colocated at this exact spot (e.g., 39 items at 故宫博物院) */
  items: HeritageItem[];
}

export interface RenderedPoiCluster {
  key: string;
  /** Screen coordinates in pixels relative to map viewport */
  sx: number;
  sy: number;
  /** Bounding box in base map space (for zoom-in on spatial cluster tap) */
  bounds: [[number, number], [number, number]];
  /** True if all items in this cluster come from the same exact venue/spot (don't zoom further, open drawer directly) */
  isSingleSpot: boolean;
  /** Representative WGS-84 coords */
  lat: number;
  lng: number;
  /** Display title for single spot / venue */
  label: string;
  precision: 'exact' | 'venue' | 'region';
  /** Primary listId for thematic dot coloring */
  primaryListId: string;
  totalCount: number;
  checkedCount: number;
  items: HeritageItem[];
}

const LIST_TIER_PRIORITY: Record<string, number> = {
  'world-heritage': 0,
  guobao: 1,
  'forbidden-195': 2,
  'taiwan-guobao': 3,
  'japan-kokuhou': 4,
  'korea-gukbo': 5,
  'dprk-gukbo': 6,
  'vietnam-baovat': 7,
  shengbao: 8,
};

function normalizeHeritageName(raw: string): string {
  return (raw || '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s·•、，,（）()【】[\]“”"'《》\-—－]/g, '')
    .trim();
}

function normalizeHeritageAlias(raw: string, group1?: string): string {
  let s = normalizeHeritageName(raw)
    .replace(/[及和与暨并]/g, '')
    .replace(/旧居/g, '故居');
  const shortProv = (group1 || '').replace(/(省|市|回族自治区|壮族自治区|维吾尔自治区|自治区|特别行政区)$/, '');
  if (shortProv && s.startsWith(shortProv) && s.length > shortProv.length + 2) {
    s = s.slice(shortProv.length);
  }
  return s;
}

/**
 * Identifies provincial heritage items (`shengbao`) that have been upgraded to
 * National Key Cultural Relics (`guobao`), so in combined map views we only keep
 * the highest designation (`guobao`) and avoid counting the same site twice.
 */
export function buildSupersededShengbaoSet(allItems: HeritageItem[]): Set<string> {
  const gbByProvName = new Set<string>();
  const gbByProvAlias = new Set<string>();
  const gbByBucket = new Map<string, string[]>();

  for (let i = 0; i < allItems.length; i++) {
    const it = allItems[i];
    if (it.listId !== 'guobao') continue;
    const norm = normalizeHeritageName(it.name);
    const alias = normalizeHeritageAlias(it.name, it.group1);
    if (norm.length >= 2) {
      gbByProvName.add(`${it.group1}|${norm}`);
    }
    if (alias.length >= 2) {
      gbByProvAlias.add(`${it.group1}|${alias}`);
    }
    if (typeof it.lat === 'number' && typeof it.lng === 'number') {
      const bk = `${Math.round(it.lat * 2000)}:${Math.round(it.lng * 2000)}`;
      let arr = gbByBucket.get(bk);
      if (!arr) {
        arr = [];
        gbByBucket.set(bk, arr);
      }
      arr.push(norm);
      if (alias !== norm) arr.push(alias);
    }
  }

  const superseded = new Set<string>();
  for (let i = 0; i < allItems.length; i++) {
    const it = allItems[i];
    if (it.listId !== 'shengbao') continue;
    const norm = normalizeHeritageName(it.name);
    const alias = normalizeHeritageAlias(it.name, it.group1);

    // 1. Exact or normalized-alias name match in the same province (e.g. 北京鲁迅旧居 ↔ 鲁迅故居, 北海及团城 ↔ 北海、团城)
    if (
      (norm.length >= 2 && gbByProvName.has(`${it.group1}|${norm}`)) ||
      (alias.length >= 3 && gbByProvAlias.has(`${it.group1}|${alias}`))
    ) {
      superseded.add(it.id);
      continue;
    }

    // 2. Same ~55m coordinate bucket with a Guobao item whose name overlaps or whose desc states upgrade to Guobao
    if (typeof it.lat === 'number' && typeof it.lng === 'number') {
      const bk = `${Math.round(it.lat * 2000)}:${Math.round(it.lng * 2000)}`;
      const gbNames = gbByBucket.get(bk);
      if (gbNames && gbNames.length > 0) {
        const desc = it.desc || '';
        const mentionsGuobao =
          desc.includes('全国重点文物保护单位') ||
          desc.includes('全国重点') ||
          desc.includes('列为国保') ||
          desc.includes('公布为国保') ||
          desc.includes('升为国保');
        const nameOverlaps =
          (norm.length >= 2 &&
            gbNames.some(
              (gn) => gn.length >= 2 && (gn.includes(norm) || norm.includes(gn))
            )) ||
          (alias.length >= 3 &&
            gbNames.some(
              (gn) => gn.length >= 3 && (gn.includes(alias) || alias.includes(gn))
            ));
        if (mentionsGuobao || nameOverlaps) {
          superseded.add(it.id);
        }
      }
    }
  }

  return superseded;
}

/**
 * Group all heritage items with valid coordinates (including all sub-points of serial /
 * multi-location sites like 明清故宫, 明清皇家陵寝, 中国大运河, 丝绸之路) into deduplicated
 * physical spots (~50m grid bucket so same-museum items stack cleanly into one venue pin).
 * Runs once when `allItems` loads.
 */
export function buildProjectedPoiSpots(allItems: HeritageItem[]): ProjectedPoiSpot[] {
  const buckets = new Map<
    string,
    {
      items: HeritageItem[];
      itemIds: Set<string>;
      subLabelById: Map<string, string>;
      sumLat: number;
      sumLng: number;
      coordCount: number;
    }
  >();

  const addPoint = (item: HeritageItem, lat: number, lng: number, subName?: string) => {
    const latKey = Math.round(lat * 2000);
    const lngKey = Math.round(lng * 2000);
    const key = `${latKey}:${lngKey}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        items: [],
        itemIds: new Set<string>(),
        subLabelById: new Map<string, string>(),
        sumLat: 0,
        sumLng: 0,
        coordCount: 0,
      };
      buckets.set(key, b);
    }
    if (!b.itemIds.has(item.id)) {
      b.itemIds.add(item.id);
      b.items.push(item);
    }
    if (subName && !b.subLabelById.has(item.id)) {
      b.subLabelById.set(item.id, subName);
    }
    b.sumLat += lat;
    b.sumLng += lng;
    b.coordCount += 1;
  };

  for (const item of allItems) {
    if (item.points && item.points.length > 0) {
      for (const pt of item.points) {
        if (typeof pt.lat === 'number' && typeof pt.lng === 'number') {
          addPoint(item, pt.lat, pt.lng, pt.name);
        }
      }
    } else if (typeof item.lat === 'number' && typeof item.lng === 'number') {
      addPoint(item, item.lat, item.lng);
    }
  }

  const spots: ProjectedPoiSpot[] = [];
  for (const [spotKey, b] of buckets) {
    // Sort colocated items by highest heritage tier first (世遗 > 国保 > 195 > ... > 省保)
    if (b.items.length > 1) {
      b.items.sort(
        (a, c) => (LIST_TIER_PRIORITY[a.listId] ?? 9) - (LIST_TIER_PRIORITY[c.listId] ?? 9)
      );
    }

    const count = b.items.length;
    const lat = b.sumLat / b.coordCount;
    const lng = b.sumLng / b.coordCount;
    const first = b.items[0];
    const proj = projectGeoPoint(lat, lng, first.regionIds);
    if (!proj) continue;

    // Pick best precision among colocated items: exact > venue > region
    let precision: 'exact' | 'venue' | 'region' = 'region';
    for (const it of b.items) {
      if (it.coordPrecision === 'exact') {
        precision = 'exact';
        break;
      }
      if (it.coordPrecision === 'venue') {
        precision = 'venue';
      }
    }

    // Pick cleanest scenic-spot / museum / sub-site label (NEVER fall back to administrative district!)
    const firstSub = b.subLabelById.get(first.id);
    let label = firstSub || first.name;
    if (count > 1) {
      const venueCounts = new Map<string, number>();
      for (const it of b.items) {
        if (it.venue) {
          venueCounts.set(it.venue, (venueCounts.get(it.venue) || 0) + 1);
        }
      }
      if (venueCounts.size > 0) {
        let bestVenue = '';
        let bestCnt = 0;
        for (const [v, c] of venueCounts) {
          if (c > bestCnt) {
            bestVenue = v;
            bestCnt = c;
          }
        }
        label = bestVenue;
      } else {
        label = firstSub || first.name;
      }
    }

    spots.push({
      spotKey,
      mapX: proj[0],
      mapY: proj[1],
      lat,
      lng,
      label,
      precision,
      items: b.items,
    });
  }

  return spots;
}

export interface ClusterViewportParams {
  spots: ProjectedPoiSpot[];
  listFilter: string; // 'all' or specific listId
  statusFilter: 'all' | 'unchecked' | 'checked';
  hideApprox?: boolean;
  supersededIds?: Set<string>;
  checkins: Record<string, CheckinRecord>;
  camera: { x: number; y: number; k: number };
  vpWidth: number;
  vpHeight: number;
  visibleCopies: number[];
  hasBottomSheet: boolean;
}

/**
 * Viewport-culled screen-space spatial grid clustering.
 * Always produces a small, clean set (~15-65) of crisp cluster/pin markers for 60fps mobile rendering.
 */
export function clusterVisiblePois(params: ClusterViewportParams): RenderedPoiCluster[] {
  const {
    spots,
    listFilter,
    statusFilter,
    hideApprox = false,
    supersededIds,
    checkins,
    camera,
    vpWidth,
    vpHeight,
    visibleCopies,
    hasBottomSheet,
  } = params;

  const { x: tx, y: ty, k } = camera;
  const topClip = 62;
  const bottomClip = hasBottomSheet ? vpHeight - 205 : vpHeight - 36;
  const pad = 28;
  const cellSize = k > 60 ? 38 : 46;
  const dedupShengbao = listFilter === 'all' && Boolean(supersededIds && supersededIds.size > 0);

  // Map-space vertical cull bounds
  const minMapY = (topClip - pad - ty) / k;
  const maxMapY = (bottomClip + pad - ty) / k;

  interface GridAcc {
    cellKey: string;
    copy: number;
    sumSx: number;
    sumSy: number;
    weight: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    spotCount: number;
    firstSpot: ProjectedPoiSpot;
    items: HeritageItem[];
    checkedCount: number;
  }

  const cells = new Map<string, GridAcc>();

  for (let i = 0; i < spots.length; i++) {
    const spot = spots[i];
    if (spot.mapY < minMapY || spot.mapY > maxMapY) continue;
    if (hideApprox && spot.precision === 'region') continue;

    // Filter items inside this spot (deduplicating Guobao-upgraded Shengbao when viewing all lists)
    const tmp: HeritageItem[] = [];
    let checkedInSpot = 0;
    for (let j = 0; j < spot.items.length; j++) {
      const it = spot.items[j];
      if (hideApprox && it.coordPrecision === 'region') continue;
      if (listFilter !== 'all' && it.listId !== listFilter) continue;
      if (dedupShengbao && it.listId === 'shengbao' && supersededIds!.has(it.id)) continue;
      const isChk = Boolean(checkins[it.id]);
      if (statusFilter === 'checked' && !isChk) continue;
      if (statusFilter === 'unchecked' && isChk) continue;
      tmp.push(it);
      if (isChk) checkedInSpot++;
    }
    if (tmp.length === 0) continue;
    const matchedItems = tmp;

    const sy = spot.mapY * k + ty;
    if (sy < topClip - pad || sy > bottomClip + pad) continue;

    for (let ci = 0; ci < visibleCopies.length; ci++) {
      const copy = visibleCopies[ci];
      const worldX = spot.mapX + copy * WORLD_PERIOD;
      const sx = worldX * k + tx;
      if (sx < -pad || sx > vpWidth + pad) continue;

      const gx = Math.floor(sx / cellSize);
      const gy = Math.floor(sy / cellSize);
      const cellKey = `${copy}:${gx}:${gy}`;

      let acc = cells.get(cellKey);
      if (!acc) {
        acc = {
          cellKey,
          copy,
          sumSx: 0,
          sumSy: 0,
          weight: 0,
          minX: spot.mapX,
          maxX: spot.mapX,
          minY: spot.mapY,
          maxY: spot.mapY,
          spotCount: 0,
          firstSpot: spot,
          items: [],
          checkedCount: 0,
        };
        cells.set(cellKey, acc);
      }

      const w = matchedItems.length;
      acc.sumSx += sx * w;
      acc.sumSy += sy * w;
      acc.weight += w;
      if (spot.mapX < acc.minX) acc.minX = spot.mapX;
      if (spot.mapX > acc.maxX) acc.maxX = spot.mapX;
      if (spot.mapY < acc.minY) acc.minY = spot.mapY;
      if (spot.mapY > acc.maxY) acc.maxY = spot.mapY;
      acc.spotCount += 1;
      for (let m = 0; m < matchedItems.length; m++) {
        acc.items.push(matchedItems[m]);
      }
      acc.checkedCount += checkedInSpot;
    }
  }

  const clusters: RenderedPoiCluster[] = [];
  for (const acc of cells.values()) {
    const sx = acc.sumSx / acc.weight;
    const sy = acc.sumSy / acc.weight;
    if (sx < -12 || sx > vpWidth + 12 || sy < topClip - 8 || sy > bottomClip + 8) continue;

    // Sort cluster items by highest tier so the representative label & icon favor 世遗/国保 over 省保
    if (acc.items.length > 1) {
      acc.items.sort(
        (a, b) => (LIST_TIER_PRIORITY[a.listId] ?? 9) - (LIST_TIER_PRIORITY[b.listId] ?? 9)
      );
    }

    const firstItem = acc.items[0];
    let primaryListId = firstItem.listId;
    if (acc.items.length > 1 && listFilter === 'all') {
      // Highest-priority tier leads the pin color (e.g. 国保 bronze over 省保 teal)
      primaryListId = firstItem.listId;
    }

    // Determine scenic spot label cleanly; when all items at a multi-item spot are region-centroid approximations,
    // label honestly as "XX区（近似中心）" instead of a single unrelated monument name
    const allRegionApprox =
      acc.items.length > 1 && acc.items.every((it) => it.coordPrecision === 'region');
    let label = acc.firstSpot.label || firstItem.name;
    if (acc.spotCount === 1) {
      if (acc.items.length === 1) {
        label = acc.firstSpot.label || firstItem.name;
      } else if (allRegionApprox) {
        const regName = firstItem.location?.split('·').pop()?.trim() || firstItem.group1;
        label = `${regName}（区县近似）`;
      } else {
        label = firstItem.venue || acc.firstSpot.label || firstItem.name;
      }
    } else if (allRegionApprox) {
      const regName = firstItem.location?.split('·').pop()?.trim() || firstItem.group1;
      label = `${regName}等（区县近似）`;
    } else {
      const leadName = firstItem.venue || acc.firstSpot.label || firstItem.name;
      label = `${leadName} 等 ${acc.spotCount} 处`;
    }

    const bMinX = Number.isFinite(acc.minX) ? acc.minX : MAP_W / 2;
    const bMaxX = Number.isFinite(acc.maxX) ? acc.maxX : MAP_W / 2;

    clusters.push({
      key: acc.cellKey,
      sx,
      sy,
      bounds: [
        [bMinX, acc.minY],
        [bMaxX, acc.maxY],
      ],
      isSingleSpot: acc.spotCount === 1,
      lat: acc.firstSpot.lat,
      lng: acc.firstSpot.lng,
      label,
      precision: allRegionApprox ? 'region' : acc.firstSpot.precision,
      primaryListId,
      totalCount: acc.items.length,
      checkedCount: acc.checkedCount,
      items: acc.items,
    });
  }

  // Render larger clusters on top slightly after smaller dots so counts are always legible
  clusters.sort((a, b) => a.totalCount - b.totalCount);
  return clusters;
}
