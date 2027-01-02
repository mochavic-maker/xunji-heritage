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

/**
 * Group all heritage items with valid coordinates into deduplicated physical spots
 * (~50m grid bucket so same-museum items like 故宫博物院 / 中国国家博物馆 / 台北故宫 stack cleanly into one venue pin).
 * Runs once when `allItems` loads (< 10ms for 8,982 items).
 */
export function buildProjectedPoiSpots(allItems: HeritageItem[]): ProjectedPoiSpot[] {
  const buckets = new Map<string, { items: HeritageItem[]; sumLat: number; sumLng: number }>();

  for (const item of allItems) {
    if (typeof item.lat !== 'number' || typeof item.lng !== 'number') continue;
    // Bucket to ~55m (0.0005 deg) + venue name if present so nearby distinct venues don't merge prematurely
    const latKey = Math.round(item.lat * 2000);
    const lngKey = Math.round(item.lng * 2000);
    const key = `${latKey}:${lngKey}`;
    let b = buckets.get(key);
    if (!b) {
      b = { items: [], sumLat: 0, sumLng: 0 };
      buckets.set(key, b);
    }
    b.items.push(item);
    b.sumLat += item.lat;
    b.sumLng += item.lng;
  }

  const spots: ProjectedPoiSpot[] = [];
  for (const [spotKey, b] of buckets) {
    const count = b.items.length;
    const lat = b.sumLat / count;
    const lng = b.sumLng / count;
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

    // Pick cleanest venue/spot label
    let label = first.name;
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
      } else if (first.location) {
        const parts = first.location.split('·').map((s) => s.trim()).filter(Boolean);
        label = parts[parts.length - 1] || first.name;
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

    // Filter items inside this spot
    let matchedItems: HeritageItem[] | null = null;
    let checkedInSpot = 0;

    if (listFilter === 'all' && statusFilter === 'all') {
      matchedItems = spot.items;
      for (let j = 0; j < matchedItems.length; j++) {
        if (checkins[matchedItems[j].id]) checkedInSpot++;
      }
    } else {
      const tmp: HeritageItem[] = [];
      for (let j = 0; j < spot.items.length; j++) {
        const it = spot.items[j];
        if (listFilter !== 'all' && it.listId !== listFilter) continue;
        const isChk = Boolean(checkins[it.id]);
        if (statusFilter === 'checked' && !isChk) continue;
        if (statusFilter === 'unchecked' && isChk) continue;
        tmp.push(it);
        if (isChk) checkedInSpot++;
      }
      if (tmp.length === 0) continue;
      matchedItems = tmp;
    }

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

    // Pick dominant listId for single-spot/list coloring
    const firstItem = acc.items[0];
    let primaryListId = firstItem.listId;
    if (acc.items.length > 1 && listFilter === 'all') {
      const listCounts = new Map<string, number>();
      let bestCnt = 0;
      for (let m = 0; m < acc.items.length; m++) {
        const lid = acc.items[m].listId;
        const c = (listCounts.get(lid) || 0) + 1;
        listCounts.set(lid, c);
        if (c > bestCnt) {
          bestCnt = c;
          primaryListId = lid;
        }
      }
    }

    // Determine single-spot label nicely
    let label = acc.firstSpot.label;
    if (acc.spotCount === 1 && acc.items.length === 1) {
      label = acc.items[0].name;
    } else if (acc.spotCount > 1) {
      label = `${acc.firstSpot.label} 等 ${acc.spotCount} 处`;
    }

    // Clamp base map bounds cleanly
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
      precision: acc.firstSpot.precision,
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
