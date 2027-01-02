import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  Compass,
  Globe2,
  KeyRound,
  Layers,
  LocateFixed,
  Minus,
  Plus,
  Settings2,
} from 'lucide-react';
import { HERITAGE_LISTS } from '../data/listRegistry';
import { usesGcj02MapLayer, wgs84ToGcj02 } from '../lib/geo';
import {
  getPreferredStreetProvider,
  getTencentMapKey,
  setPreferredStreetProvider,
  setTencentMapKey,
  subscribeMapSettings,
  type StreetMapProvider,
} from '../lib/mapSettings';
import {
  loadTencentMapGL,
  type TMapMapInstance,
  type TMapNamespace,
  type TMapOverlayLayer,
} from '../lib/tencentMapLoader';
import type { CheckinRecord, HeritageItem } from '../types/heritage';

export interface StreetSpotCluster {
  id: string;
  lat: number;
  lng: number;
  wgsLat: number;
  wgsLng: number;
  items: HeritageItem[];
  checkedCount: number;
  totalCount: number;
  label: string;
  theme: string;
  isSingleSpot: boolean;
  spreadDeg: number;
}

interface IndexedGeoSpot {
  id: string;
  wgsLat: number;
  wgsLng: number;
  gcjLat: number;
  gcjLng: number;
  items: HeritageItem[];
  venueLabel: string;
  primaryTheme: string;
}

interface StreetHeritageMapProps {
  allItems: HeritageItem[];
  checkins: Record<string, CheckinRecord>;
  initialCenter: { lat: number; lng: number; zoom: number };
  poiListFilter: string;
  setPoiListFilter: (v: string) => void;
  poiStatusFilter: 'all' | 'unchecked' | 'checked';
  setPoiStatusFilter: (v: 'all' | 'unchecked' | 'checked') => void;
  onExitStreetMode: () => void;
  onOpenSettings: () => void;
  onOpenNearby: (centerLat: number, centerLng: number) => void;
  onOpenItemDetail: (itemId: string) => void;
  onOpenSpotModal: (items: HeritageItem[], title: string) => void;
  showToast: (msg: string) => void;
}

type TencentBaseStyle = 'clean' | 'full' | 'satellite';
type OverseasTileStyle = 'carto' | 'osm';

const LIST_THEME_HEX: Record<string, string> = {
  jade: '#2B6C5B',
  bronze: '#8B5A2B',
  teal: '#1F6F78',
  cinnabar: '#B83B2A',
  celadon: '#2F6F68',
  indigo: '#2E4C80',
  plum: '#733B6B',
  slate: '#475569',
  ochre: '#A36518',
};

function makePinSvgDataUri(fillHex: string, ringHex: string, labelText: string, size = 28): string {
  const safeText = labelText.replace(/[<>&"']/g, '');
  const fontSize = safeText.length >= 3 ? 9 : safeText.length === 2 ? 10 : 12;
  const r = size / 2 - 2;
  const cx = size / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${cx}" cy="${cx}" r="${r}" fill="${fillHex}" stroke="${ringHex}" stroke-width="2.2"/><text x="${cx}" y="${cx + fontSize * 0.36}" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="${fontSize}" font-weight="700">${safeText}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeGpsDotDataUri(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="12" fill="rgba(37,99,235,0.22)"/><circle cx="13" cy="13" r="6.5" fill="#2563EB" stroke="#FFFFFF" stroke-width="2.4"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function getListBadgeChar(listId: string): string {
  switch (listId) {
    case 'world-heritage':
      return '世';
    case 'guobao':
      return '国';
    case 'shengbao':
      return '省';
    case 'forbidden-195':
      return '中';
    case 'taiwan-guobao':
      return '台';
    case 'japan-kokuhou':
      return '日';
    case 'korea-gukbo':
      return '韩';
    case 'dprk-gukbo':
      return '朝';
    case 'vietnam-baovat':
      return '越';
    default:
      return '迹';
  }
}

function getListTheme(listId: string): string {
  return HERITAGE_LISTS.find((l) => l.id === listId)?.theme || 'cinnabar';
}

function buildIndexedSpots(allItems: HeritageItem[]): IndexedGeoSpot[] {
  const groups = new Map<string, IndexedGeoSpot>();
  for (const item of allItems) {
    if (typeof item.lat !== 'number' || typeof item.lng !== 'number') continue;
    const isGcj = usesGcj02MapLayer(item.regionIds, item.lat, item.lng);
    const [gcjLng, gcjLat] = isGcj ? wgs84ToGcj02(item.lng, item.lat) : [item.lng, item.lat];
    // Group items that share the exact same venue coordinate (~11m bucket)
    const key = `${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        id: `sp_${key}`,
        wgsLat: item.lat,
        wgsLng: item.lng,
        gcjLat,
        gcjLng,
        items: [],
        venueLabel: item.venue || item.name,
        primaryTheme: getListTheme(item.listId),
      };
      groups.set(key, g);
    }
    g.items.push(item);
    if (item.venue && g.items.length > 1) {
      g.venueLabel = item.venue;
    }
  }
  return Array.from(groups.values());
}

function clusterSpotsInBounds(
  spots: IndexedGeoSpot[],
  bounds: { south: number; north: number; west: number; east: number },
  zoom: number,
  useGcj: boolean,
  listFilter: string,
  statusFilter: 'all' | 'unchecked' | 'checked',
  checkins: Record<string, CheckinRecord>
): StreetSpotCluster[] {
  const padLat = (bounds.north - bounds.south) * 0.12;
  const padLng = (bounds.east - bounds.west) * 0.12;
  const minLat = bounds.south - padLat;
  const maxLat = bounds.north + padLat;
  const minLng = bounds.west - padLng;
  const maxLng = bounds.east + padLng;

  interface FilteredSpot {
    spot: IndexedGeoSpot;
    lat: number;
    lng: number;
    items: HeritageItem[];
    checkedCount: number;
  }

  const inView: FilteredSpot[] = [];
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const lat = useGcj ? s.gcjLat : s.wgsLat;
    const lng = useGcj ? s.gcjLng : s.wgsLng;
    if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) continue;

    let matched: HeritageItem[] | null = null;
    let checked = 0;
    for (let j = 0; j < s.items.length; j++) {
      const it = s.items[j];
      if (listFilter !== 'all' && it.listId !== listFilter) continue;
      const isCk = Boolean(checkins[it.id]);
      if (statusFilter === 'checked' && !isCk) continue;
      if (statusFilter === 'unchecked' && isCk) continue;
      if (!matched) matched = [];
      matched.push(it);
      if (isCk) checked += 1;
    }
    if (!matched || matched.length === 0) continue;
    inView.push({ spot: s, lat, lng, items: matched, checkedCount: checked });
  }

  if (inView.length === 0) return [];

  // If zoomed in close enough OR few enough spots in viewport, display individual spots cleanly
  const shouldCluster = zoom < 13 && inView.length > 55;
  if (!shouldCluster) {
    // Cap to top 160 spots sorted by exact precision first to guarantee 60fps on iOS Safari
    const sorted =
      inView.length > 160
        ? inView
            .slice()
            .sort((a, b) => {
              const aExact = a.items[0].coordPrecision === 'exact' ? 1 : 0;
              const bExact = b.items[0].coordPrecision === 'exact' ? 1 : 0;
              if (aExact !== bExact) return bExact - aExact;
              return b.items.length - a.items.length;
            })
            .slice(0, 160)
        : inView;

    return sorted.map((entry) => {
      const label =
        entry.items.length === 1
          ? entry.items[0].name
          : entry.spot.venueLabel || `${entry.items[0].name} 等${entry.items.length}处`;
      return {
        id: entry.spot.id,
        lat: entry.lat,
        lng: entry.lng,
        wgsLat: entry.spot.wgsLat,
        wgsLng: entry.spot.wgsLng,
        items: entry.items,
        checkedCount: entry.checkedCount,
        totalCount: entry.items.length,
        label,
        theme: getListTheme(entry.items[0].listId),
        isSingleSpot: true,
        spreadDeg: 0,
      };
    });
  }

  // Spatial degree grid clustering tuned to current zoom level
  const degPerPx = 360 / (256 * Math.pow(2, Math.max(3, zoom)));
  const cellDeg = degPerPx * 46;
  const cells = new Map<
    string,
    {
      sumLat: number;
      sumLng: number;
      sumWgsLat: number;
      sumWgsLng: number;
      minLat: number;
      maxLat: number;
      minLng: number;
      maxLng: number;
      spotCount: number;
      items: HeritageItem[];
      checkedCount: number;
      firstSpot: FilteredSpot;
    }
  >();

  for (const entry of inView) {
    const gx = Math.floor(entry.lng / cellDeg);
    const gy = Math.floor(entry.lat / cellDeg);
    const key = `${gx}_${gy}`;
    let c = cells.get(key);
    if (!c) {
      c = {
        sumLat: 0,
        sumLng: 0,
        sumWgsLat: 0,
        sumWgsLng: 0,
        minLat: entry.lat,
        maxLat: entry.lat,
        minLng: entry.lng,
        maxLng: entry.lng,
        spotCount: 0,
        items: [],
        checkedCount: 0,
        firstSpot: entry,
      };
      cells.set(key, c);
    }
    c.sumLat += entry.lat;
    c.sumLng += entry.lng;
    c.sumWgsLat += entry.spot.wgsLat;
    c.sumWgsLng += entry.spot.wgsLng;
    c.minLat = Math.min(c.minLat, entry.lat);
    c.maxLat = Math.max(c.maxLat, entry.lat);
    c.minLng = Math.min(c.minLng, entry.lng);
    c.maxLng = Math.max(c.maxLng, entry.lng);
    c.spotCount += 1;
    c.checkedCount += entry.checkedCount;
    for (let k = 0; k < entry.items.length; k++) {
      c.items.push(entry.items[k]);
    }
  }

  const out: StreetSpotCluster[] = [];
  for (const [key, c] of cells.entries()) {
    const isSingleSpot = c.spotCount === 1;
    const label = isSingleSpot
      ? c.items.length === 1
        ? c.items[0].name
        : c.firstSpot.spot.venueLabel || c.items[0].name
      : `${c.items[0].name} 等${c.items.length}处`;
    out.push({
      id: `cl_${key}`,
      lat: c.sumLat / c.spotCount,
      lng: c.sumLng / c.spotCount,
      wgsLat: c.sumWgsLat / c.spotCount,
      wgsLng: c.sumWgsLng / c.spotCount,
      items: c.items,
      checkedCount: c.checkedCount,
      totalCount: c.items.length,
      label,
      theme: getListTheme(c.items[0].listId),
      isSingleSpot,
      spreadDeg: Math.max(c.maxLat - c.minLat, c.maxLng - c.minLng),
    });
  }
  return out;
}

export const StreetHeritageMap: React.FC<StreetHeritageMapProps> = ({
  allItems,
  checkins,
  initialCenter,
  poiListFilter,
  setPoiListFilter,
  poiStatusFilter,
  setPoiStatusFilter,
  onExitStreetMode,
  onOpenSettings,
  onOpenNearby,
  onOpenItemDetail,
  onOpenSpotModal,
  showToast,
}) => {
  const [provider, setProvider] = useState<StreetMapProvider>(() => getPreferredStreetProvider());
  const [tencentKey, setTencentKeyState] = useState<string>(() => getTencentMapKey());
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [tencentStyle, setTencentStyle] = useState<TencentBaseStyle>('clean');
  const [overseasStyle, setOverseasStyle] = useState<OverseasTileStyle>('carto');

  const [sdkLoading, setSdkLoading] = useState(false);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsPos, setGpsPos] = useState<{ lat: number; lng: number } | null>(null);
  const [visibleItemCount, setVisibleItemCount] = useState(0);
  const [currentZoom, setCurrentZoom] = useState(initialCenter.zoom);

  // Sync key changes made inside SettingsSheet
  useEffect(() => {
    return subscribeMapSettings(() => {
      setTencentKeyState(getTencentMapKey());
    });
  }, []);

  const indexedSpots = useMemo(() => buildIndexedSpots(allItems), [allItems]);

  // Refs for map instances & latest callbacks
  const tencentContainerRef = useRef<HTMLDivElement>(null);
  const leafletContainerRef = useRef<HTMLDivElement>(null);
  const tmapRef = useRef<TMapMapInstance | null>(null);
  const tmapNsRef = useRef<TMapNamespace | null>(null);
  const tmapMarkerLayerRef = useRef<TMapOverlayLayer | null>(null);
  const tmapLabelLayerRef = useRef<TMapOverlayLayer | null>(null);
  const tmapGpsLayerRef = useRef<TMapOverlayLayer | null>(null);
  const tmapClusterMapRef = useRef<Map<string, StreetSpotCluster>>(new Map());

  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletTileRef = useRef<L.TileLayer | null>(null);
  const leafletMarkerGroupRef = useRef<L.LayerGroup | null>(null);
  const leafletGpsMarkerRef = useRef<L.CircleMarker | null>(null);

  const viewStateRef = useRef<{ lat: number; lng: number; zoom: number }>(initialCenter);
  const filtersRef = useRef({
    indexedSpots,
    poiListFilter,
    poiStatusFilter,
    checkins,
  });
  filtersRef.current = { indexedSpots, poiListFilter, poiStatusFilter, checkins };

  const callbacksRef = useRef({ onOpenItemDetail, onOpenSpotModal });
  callbacksRef.current = { onOpenItemDetail, onOpenSpotModal };

  const handleClusterActivate = useCallback(
    (cluster: StreetSpotCluster, zoomFn: (lat: number, lng: number, nextZoom: number) => void, curZoom: number) => {
      if (cluster.items.length === 1) {
        callbacksRef.current.onOpenItemDetail(cluster.items[0].id);
        return;
      }
      if (cluster.isSingleSpot || cluster.totalCount <= 6 || cluster.spreadDeg < 0.002 || curZoom >= 14) {
        callbacksRef.current.onOpenSpotModal(cluster.items, cluster.label);
        return;
      }
      zoomFn(cluster.lat, cluster.lng, Math.min(curZoom + 2.2, 16));
    },
    []
  );

  // =========================================================================
  // 1. TENCENT MAP GL RENDER & MARKER SYNC
  // =========================================================================
  const syncTencentMarkers = useCallback(() => {
    const map = tmapRef.current;
    const TMap = tmapNsRef.current;
    const markerLayer = tmapMarkerLayerRef.current;
    const labelLayer = tmapLabelLayerRef.current;
    if (!map || !TMap || !markerLayer || !labelLayer) return;

    const bounds = map.getBounds();
    if (!bounds) return;
    const sw = bounds.getSouthWest();
    const ne = bounds.getNorthEast();
    const zoom = map.getZoom();
    setCurrentZoom(zoom);

    const center = map.getCenter();
    viewStateRef.current = { lat: center.getLat(), lng: center.getLng(), zoom };

    const { indexedSpots: spots, poiListFilter: lf, poiStatusFilter: sf, checkins: ck } =
      filtersRef.current;
    const clusters = clusterSpotsInBounds(
      spots,
      { south: sw.getLat(), north: ne.getLat(), west: sw.getLng(), east: ne.getLng() },
      zoom,
      true,
      lf,
      sf,
      ck
    );

    const totalVisible = clusters.reduce((acc, c) => acc + c.totalCount, 0);
    setVisibleItemCount(totalVisible);

    const lookup = new Map<string, StreetSpotCluster>();
    const markerGeoms: Record<string, unknown>[] = [];
    const labelGeoms: Record<string, unknown>[] = [];
    const showTextLabels = zoom >= 11;

    // Simple degree spacing filter for labels so pills don't pile on top of each other
    const placedLabels: Array<[number, number]> = [];
    const minLabelLatGap = (ne.getLat() - sw.getLat()) * 0.055;
    const minLabelLngGap = (ne.getLng() - sw.getLng()) * 0.22;

    for (const cl of clusters) {
      lookup.set(cl.id, cl);
      const isCluster = !cl.isSingleSpot || cl.totalCount > 1;
      const allChecked = cl.checkedCount === cl.totalCount && cl.totalCount > 0;
      const anyChecked = cl.checkedCount > 0;

      let styleId = 'unchecked_guobao';
      if (isCluster) {
        styleId = allChecked
          ? 'cluster_checked'
          : anyChecked
            ? 'cluster_partial'
            : 'cluster_default';
      } else {
        styleId = allChecked ? 'spot_checked' : `spot_${cl.theme}`;
      }

      markerGeoms.push({
        id: cl.id,
        styleId,
        position: new TMap.LatLng(cl.lat, cl.lng),
        content: isCluster ? String(cl.totalCount > 99 ? '99+' : cl.totalCount) : getListBadgeChar(cl.items[0].listId),
        properties: { clusterId: cl.id },
      });

      if (showTextLabels && labelGeoms.length < 36) {
        let tooClose = false;
        for (const [plat, plng] of placedLabels) {
          if (Math.abs(cl.lat - plat) < minLabelLatGap && Math.abs(cl.lng - plng) < minLabelLngGap) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          placedLabels.push([cl.lat, cl.lng]);
          const shortTxt = cl.label.length > 12 ? cl.label.slice(0, 11) + '…' : cl.label;
          labelGeoms.push({
            id: `lbl_${cl.id}`,
            styleId: allChecked ? 'lbl_checked' : 'lbl_default',
            position: new TMap.LatLng(cl.lat, cl.lng),
            content: shortTxt,
          });
        }
      }
    }

    tmapClusterMapRef.current = lookup;
    markerLayer.setGeometries(markerGeoms);
    labelLayer.setGeometries(labelGeoms);
  }, []);

  // Initialize / teardown Tencent GL Map
  useEffect(() => {
    if (provider !== 'tencent' || !tencentKey || !tencentContainerRef.current) return;

    let disposed = false;
    let debounceTimer: number | null = null;
    setSdkLoading(true);
    setSdkError(null);

    loadTencentMapGL(tencentKey)
      .then((TMap) => {
        if (disposed || !tencentContainerRef.current) return;
        tmapNsRef.current = TMap;

        const init = viewStateRef.current;
        const isInChina = usesGcj02MapLayer(undefined, init.lat, init.lng);
        const [initLng, initLat] = isInChina ? wgs84ToGcj02(init.lng, init.lat) : [init.lng, init.lat];

        const map = new TMap.Map(tencentContainerRef.current, {
          center: new TMap.LatLng(initLat, initLng),
          zoom: Math.max(4, Math.min(18, init.zoom)),
          pitch: 0,
          rotation: 0,
          viewMode: '2D',
          showControl: false,
          baseMap: {
            type: 'vector',
            features: ['base', 'label'],
          },
        });
        tmapRef.current = map;

        // Build clean SVG pin styles per heritage theme + checked/cluster variants
        const styles: Record<string, unknown> = {
          spot_checked: new TMap.MarkerStyle({
            width: 28,
            height: 28,
            anchor: { x: 14, y: 14 },
            src: makePinSvgDataUri('#C8372D', '#FFFFFF', '', 28),
            color: '#FFFFFF',
            size: 11,
            direction: 'center',
          }),
          cluster_default: new TMap.MarkerStyle({
            width: 32,
            height: 32,
            anchor: { x: 16, y: 16 },
            src: makePinSvgDataUri('#2563EB', '#FFFFFF', '', 32),
            color: '#FFFFFF',
            size: 11,
            direction: 'center',
          }),
          cluster_partial: new TMap.MarkerStyle({
            width: 32,
            height: 32,
            anchor: { x: 16, y: 16 },
            src: makePinSvgDataUri('#D97706', '#FFFFFF', '', 32),
            color: '#FFFFFF',
            size: 11,
            direction: 'center',
          }),
          cluster_checked: new TMap.MarkerStyle({
            width: 32,
            height: 32,
            anchor: { x: 16, y: 16 },
            src: makePinSvgDataUri('#C8372D', '#FFFFFF', '', 32),
            color: '#FFFFFF',
            size: 11,
            direction: 'center',
          }),
        };

        for (const [theme, hex] of Object.entries(LIST_THEME_HEX)) {
          styles[`spot_${theme}`] = new TMap.MarkerStyle({
            width: 26,
            height: 26,
            anchor: { x: 13, y: 13 },
            src: makePinSvgDataUri(hex, '#FFFFFF', '', 26),
            color: '#FFFFFF',
            size: 11,
            direction: 'center',
          });
        }

        const markerLayer = new TMap.MultiMarker({
          id: 'xunji-heritage-markers',
          map,
          styles,
          geometries: [],
          isStopPropagation: true,
        });
        tmapMarkerLayerRef.current = markerLayer;

        const labelLayer = new TMap.MultiLabel({
          id: 'xunji-heritage-labels',
          map,
          styles: {
            lbl_default: new TMap.LabelStyle({
              color: '#1E293B',
              size: 11,
              offset: { x: 0, y: 22 },
              angle: 0,
              alignment: 'center',
              verticalAlignment: 'middle',
              backgroundColor: 'rgba(255, 255, 255, 0.94)',
              borderWidth: 1,
              borderColor: 'rgba(15, 23, 42, 0.14)',
              borderRadius: 6,
              padding: '2px 6px',
            }),
            lbl_checked: new TMap.LabelStyle({
              color: '#991B1B',
              size: 11,
              offset: { x: 0, y: 22 },
              angle: 0,
              alignment: 'center',
              verticalAlignment: 'middle',
              backgroundColor: 'rgba(255, 245, 245, 0.96)',
              borderWidth: 1,
              borderColor: 'rgba(184, 59, 42, 0.35)',
              borderRadius: 6,
              padding: '2px 6px',
            }),
          },
          geometries: [],
        });
        tmapLabelLayerRef.current = labelLayer;

        const gpsLayer = new TMap.MultiMarker({
          id: 'xunji-gps-dot',
          map,
          styles: {
            gps: new TMap.MarkerStyle({
              width: 26,
              height: 26,
              anchor: { x: 13, y: 13 },
              src: makeGpsDotDataUri(),
            }),
          },
          geometries: [],
        });
        tmapGpsLayerRef.current = gpsLayer;

        markerLayer.on('click', (evt) => {
          const cid = evt.geometry?.id;
          if (!cid) return;
          const cl = tmapClusterMapRef.current.get(cid);
          if (!cl) return;
          handleClusterActivate(
            cl,
            (lat, lng, nextZoom) => {
              map.easeTo({ center: new TMap.LatLng(lat, lng), zoom: nextZoom }, { duration: 300 });
            },
            map.getZoom()
          );
        });

        const scheduleSync = () => {
          if (debounceTimer) window.clearTimeout(debounceTimer);
          debounceTimer = window.setTimeout(() => {
            if (!disposed) syncTencentMarkers();
          }, 90);
        };

        map.on('tilesloaded', scheduleSync);
        map.on('idle', scheduleSync);
        map.on('zoom', scheduleSync);
        map.on('panend', scheduleSync);

        setSdkLoading(false);
        scheduleSync();
      })
      .catch((err) => {
        if (disposed) return;
        setSdkLoading(false);
        setSdkError(err instanceof Error ? err.message : '加载腾讯地图失败');
      });

    return () => {
      disposed = true;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      try {
        tmapRef.current?.destroy();
      } catch {
        // ignore
      }
      tmapRef.current = null;
      tmapMarkerLayerRef.current = null;
      tmapLabelLayerRef.current = null;
      tmapGpsLayerRef.current = null;
    };
  }, [provider, tencentKey, handleClusterActivate, syncTencentMarkers]);

  // Apply Tencent base map style changes (简约去噪 / 完整底图 / 卫星图)
  useEffect(() => {
    const map = tmapRef.current;
    if (!map || provider !== 'tencent') return;
    try {
      if (tencentStyle === 'clean') {
        map.setBaseMap({ type: 'vector', features: ['base', 'label'] });
      } else if (tencentStyle === 'full') {
        map.setBaseMap({ type: 'vector', features: ['base', 'building2d', 'point', 'label'] });
      } else {
        map.setBaseMap({ type: 'satellite' });
      }
    } catch {
      // ignore if map not ready
    }
  }, [tencentStyle, provider]);

  // Update Tencent GPS blue dot
  useEffect(() => {
    const layer = tmapGpsLayerRef.current;
    const TMap = tmapNsRef.current;
    if (!layer || !TMap || provider !== 'tencent') return;
    if (!gpsPos) {
      layer.setGeometries([]);
      return;
    }
    const isInChina = usesGcj02MapLayer(undefined, gpsPos.lat, gpsPos.lng);
    const [glng, glat] = isInChina ? wgs84ToGcj02(gpsPos.lng, gpsPos.lat) : [gpsPos.lng, gpsPos.lat];
    layer.setGeometries([
      {
        id: 'gps-me',
        styleId: 'gps',
        position: new TMap.LatLng(glat, glng),
      },
    ]);
  }, [gpsPos, provider]);

  // Re-sync Tencent markers whenever filters or checkins change
  useEffect(() => {
    if (provider === 'tencent' && tmapRef.current) {
      syncTencentMarkers();
    }
  }, [provider, poiListFilter, poiStatusFilter, checkins, indexedSpots, syncTencentMarkers]);

  // =========================================================================
  // 2. OVERSEAS LEAFLET STREET MAP (ZERO-KEY CARTO VOYAGER / OSM)
  // =========================================================================
  const syncLeafletMarkers = useCallback(() => {
    const map = leafletMapRef.current;
    const group = leafletMarkerGroupRef.current;
    if (!map || !group) return;

    const b = map.getBounds();
    const zoom = map.getZoom();
    setCurrentZoom(zoom);
    const c = map.getCenter();
    viewStateRef.current = { lat: c.lat, lng: c.lng, zoom };

    const { indexedSpots: spots, poiListFilter: lf, poiStatusFilter: sf, checkins: ck } =
      filtersRef.current;
    const clusters = clusterSpotsInBounds(
      spots,
      { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() },
      zoom,
      false,
      lf,
      sf,
      ck
    );

    const totalVisible = clusters.reduce((acc, item) => acc + item.totalCount, 0);
    setVisibleItemCount(totalVisible);

    group.clearLayers();
    const showTextLabels = zoom >= 11;
    const placedLabels: Array<[number, number]> = [];
    const minLatGap = (b.getNorth() - b.getSouth()) * 0.06;
    const minLngGap = (b.getEast() - b.getWest()) * 0.22;

    for (const cl of clusters) {
      const isCluster = !cl.isSingleSpot || cl.totalCount > 1;
      const allChecked = cl.checkedCount === cl.totalCount && cl.totalCount > 0;
      const anyChecked = cl.checkedCount > 0;

      const bg = isCluster
        ? allChecked
          ? '#C8372D'
          : anyChecked
            ? '#D97706'
            : '#2563EB'
        : allChecked
          ? '#C8372D'
          : LIST_THEME_HEX[cl.theme] || '#2E4C80';

      const badgeTxt = isCluster
        ? String(cl.totalCount > 99 ? '99+' : cl.totalCount)
        : getListBadgeChar(cl.items[0].listId);

      let labelHtml = '';
      if (showTextLabels && placedLabels.length < 36) {
        let tooClose = false;
        for (const [plat, plng] of placedLabels) {
          if (Math.abs(cl.lat - plat) < minLatGap && Math.abs(cl.lng - plng) < minLngGap) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          placedLabels.push([cl.lat, cl.lng]);
          const shortTxt = cl.label.length > 12 ? cl.label.slice(0, 11) + '…' : cl.label;
          const escaped = shortTxt
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          labelHtml = `<div class="street-leaflet-label ${allChecked ? 'checked' : ''}">${escaped}</div>`;
        }
      }

      const icon = L.divIcon({
        className: 'street-leaflet-pin-wrap',
        html: `<div class="street-leaflet-dot ${isCluster ? 'cluster' : ''}" style="background:${bg}">${badgeTxt}</div>${labelHtml}`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([cl.lat, cl.lng], { icon });
      marker.on('click', () => {
        handleClusterActivate(
          cl,
          (lat, lng, nextZoom) => {
            map.flyTo([lat, lng], Math.round(nextZoom), { duration: 0.35 });
          },
          map.getZoom()
        );
      });
      marker.addTo(group);
    }
  }, [handleClusterActivate]);

  useEffect(() => {
    if (provider !== 'overseas' || !leafletContainerRef.current) return;

    const init = viewStateRef.current;
    const map = L.map(leafletContainerRef.current, {
      center: [init.lat, init.lng],
      zoom: Math.max(3, Math.min(18, Math.round(init.zoom))),
      zoomControl: false,
      attributionControl: false,
    });
    leafletMapRef.current = map;

    const tileUrl =
      overseasStyle === 'carto'
        ? 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const tileLayer = L.tileLayer(tileUrl, {
      maxZoom: 19,
      subdomains: overseasStyle === 'carto' ? 'abcd' : 'abc',
    }).addTo(map);
    leafletTileRef.current = tileLayer;

    const group = L.layerGroup().addTo(map);
    leafletMarkerGroupRef.current = group;

    let timer: number | null = null;
    const schedule = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(syncLeafletMarkers, 80);
    };
    map.on('moveend', schedule);
    map.on('zoomend', schedule);
    schedule();

    return () => {
      if (timer) window.clearTimeout(timer);
      map.remove();
      leafletMapRef.current = null;
      leafletTileRef.current = null;
      leafletMarkerGroupRef.current = null;
      leafletGpsMarkerRef.current = null;
    };
  }, [provider, syncLeafletMarkers]);

  // Swap Carto <-> OSM tile URL cleanly without rebuilding map
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map || provider !== 'overseas') return;
    if (leafletTileRef.current) {
      map.removeLayer(leafletTileRef.current);
    }
    const tileUrl =
      overseasStyle === 'carto'
        ? 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    leafletTileRef.current = L.tileLayer(tileUrl, {
      maxZoom: 19,
      subdomains: overseasStyle === 'carto' ? 'abcd' : 'abc',
    }).addTo(map);
  }, [overseasStyle, provider]);

  // Sync Leaflet GPS blue dot
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map || provider !== 'overseas') return;
    if (leafletGpsMarkerRef.current) {
      map.removeLayer(leafletGpsMarkerRef.current);
      leafletGpsMarkerRef.current = null;
    }
    if (gpsPos) {
      leafletGpsMarkerRef.current = L.circleMarker([gpsPos.lat, gpsPos.lng], {
        radius: 7,
        fillColor: '#2563EB',
        fillOpacity: 1,
        color: '#FFFFFF',
        weight: 2.5,
      }).addTo(map);
    }
  }, [gpsPos, provider]);

  useEffect(() => {
    if (provider === 'overseas' && leafletMapRef.current) {
      syncLeafletMarkers();
    }
  }, [provider, poiListFilter, poiStatusFilter, checkins, indexedSpots, syncLeafletMarkers]);

  // =========================================================================
  // 3. CONTROLS (PROVIDER SWITCH, GPS, ZOOM, INLINE KEY SAVE)
  // =========================================================================
  const handleSwitchProvider = (next: StreetMapProvider) => {
    setProvider(next);
    setPreferredStreetProvider(next);
  };

  const handleInlineSaveKey = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = setTencentMapKey(inlineKeyInput);
    if (!cleaned) {
      showToast('请先粘贴你的腾讯位置服务 Key');
      return;
    }
    setTencentKeyState(cleaned);
    setInlineKeyInput('');
    showToast('已保存腾讯地图 Key（仅存本机）');
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      showToast('当前浏览器不支持 GPS 定位');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setGpsPos({ lat, lng });
        setLocating(false);

        if (provider === 'tencent' && tmapRef.current && tmapNsRef.current) {
          const isInChina = usesGcj02MapLayer(undefined, lat, lng);
          const [glng, glat] = isInChina ? wgs84ToGcj02(lng, lat) : [lng, lat];
          tmapRef.current.easeTo(
            { center: new tmapNsRef.current.LatLng(glat, glng), zoom: 14 },
            { duration: 400 }
          );
        } else if (provider === 'overseas' && leafletMapRef.current) {
          leafletMapRef.current.flyTo([lat, lng], 14, { duration: 0.45 });
        }
        showToast('已定位到当前位置');
      },
      () => {
        setLocating(false);
        showToast('无法获取定位，请在 iPhone 设置中允许 Safari 定位权限');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleZoomStep = (delta: number) => {
    if (provider === 'tencent' && tmapRef.current) {
      const z = tmapRef.current.getZoom();
      tmapRef.current.setZoom(Math.max(3, Math.min(18, z + delta)));
    } else if (provider === 'overseas' && leafletMapRef.current) {
      const z = leafletMapRef.current.getZoom();
      leafletMapRef.current.setZoom(Math.max(3, Math.min(18, z + delta)));
    }
  };

  const cycleBaseStyle = () => {
    if (provider === 'tencent') {
      const next: TencentBaseStyle =
        tencentStyle === 'clean' ? 'full' : tencentStyle === 'full' ? 'satellite' : 'clean';
      setTencentStyle(next);
      showToast(
        next === 'clean'
          ? '已切至：腾讯简约古迹底图'
          : next === 'full'
            ? '已切至：腾讯完整街景标注'
            : '已切至：腾讯卫星影像'
      );
    } else {
      const next: OverseasTileStyle = overseasStyle === 'carto' ? 'osm' : 'carto';
      setOverseasStyle(next);
      showToast(next === 'carto' ? '已切至：Carto 清爽街道图' : '已切至：OpenStreetMap 详图');
    }
  };

  return (
    <section className="street-map-shell" aria-label="街道古迹地图">
      {/* Top Bar */}
      <header className="street-topbar">
        <button
          id="street-back-admin-btn"
          type="button"
          className="street-back-btn"
          onClick={onExitStreetMode}
        >
          <ArrowLeft size={15} />
          <span>行政图</span>
        </button>

        <div className="street-provider-tabs" role="tablist" aria-label="街道底图源">
          <button
            type="button"
            role="tab"
            aria-selected={provider === 'tencent'}
            className={`street-provider-tab ${provider === 'tencent' ? 'active' : ''}`}
            onClick={() => handleSwitchProvider('tencent')}
          >
            国内·腾讯
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={provider === 'overseas'}
            className={`street-provider-tab ${provider === 'overseas' ? 'active' : ''}`}
            onClick={() => handleSwitchProvider('overseas')}
          >
            <Globe2 size={12} />
            海外·全球
          </button>
        </div>

        <button
          type="button"
          className="map-tool-btn"
          aria-label="配置地图 Key 与本机备份"
          title="配置地图 Key"
          onClick={onOpenSettings}
        >
          <Settings2 size={16} />
        </button>
      </header>

      {/* Compact Heritage List & Status Filter Bar */}
      <div className="street-filter-bar" role="toolbar" aria-label="街道古迹筛选">
        <button
          type="button"
          className={`map-poi-chip ${poiStatusFilter === 'all' ? 'active' : ''}`}
          onClick={() => setPoiStatusFilter('all')}
        >
          全部
        </button>
        <button
          type="button"
          className={`map-poi-chip ${poiStatusFilter === 'unchecked' ? 'active' : ''}`}
          onClick={() => setPoiStatusFilter('unchecked')}
        >
          未打卡
        </button>
        <button
          type="button"
          className={`map-poi-chip ${poiStatusFilter === 'checked' ? 'active' : ''}`}
          onClick={() => setPoiStatusFilter('checked')}
        >
          已打卡
        </button>
        <span className="map-poi-divider" />
        <button
          type="button"
          className={`map-poi-chip ${poiListFilter === 'all' ? 'active' : ''}`}
          onClick={() => setPoiListFilter('all')}
        >
          全部名录
        </button>
        {HERITAGE_LISTS.map((meta) => (
          <button
            key={meta.id}
            type="button"
            className={`map-poi-chip ${poiListFilter === meta.id ? 'active' : ''}`}
            onClick={() => setPoiListFilter(meta.id)}
          >
            {meta.shortName}
          </button>
        ))}
      </div>

      {/* Main Street Map Canvas */}
      <div className="street-map-stage">
        {provider === 'tencent' ? (
          !tencentKey ? (
            <div className="street-key-gate">
              <div className="street-key-card">
                <div className="street-key-icon">
                  <KeyRound size={24} />
                </div>
                <h3>粘贴腾讯地图 Key 开启国内街道图</h3>
                <p>
                  Key 仅保存在你 iPhone 本机浏览器中，绝不上传或写入代码库。粘贴你在腾讯位置服务申请好的 Key 后即可加载与截图同款的高清街道古迹地图。
                </p>
                <form onSubmit={handleInlineSaveKey} className="street-key-form">
                  <input
                    id="street-inline-key-input"
                    type="text"
                    className="weibo-input"
                    style={{ fontFamily: 'monospace', fontSize: 13 }}
                    placeholder="粘贴你的腾讯位置服务 Key…"
                    value={inlineKeyInput}
                    onChange={(e) => setInlineKeyInput(e.target.value)}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <button type="submit" className="primary-cta" style={{ width: '100%' }}>
                    保存并打开腾讯街道图
                  </button>
                </form>
                <button
                  type="button"
                  className="secondary-cta"
                  style={{ width: '100%', marginTop: 8 }}
                  onClick={() => handleSwitchProvider('overseas')}
                >
                  <Globe2 size={14} />
                  先用海外免 Key 街道底图（日韩欧美）
                </button>
              </div>
            </div>
          ) : (
            <>
              <div ref={tencentContainerRef} className="street-map-canvas" />
              {sdkLoading && (
                <div className="street-status-banner">正在加载腾讯高清街道地图…</div>
              )}
              {sdkError && (
                <div className="street-error-card">
                  <div className="street-error-title">腾讯地图加载失败</div>
                  <p>{sdkError}</p>
                  <div className="street-error-actions">
                    <button type="button" className="primary-cta" onClick={onOpenSettings}>
                      修改 Key
                    </button>
                    <button
                      type="button"
                      className="secondary-cta"
                      onClick={() => handleSwitchProvider('overseas')}
                    >
                      切海外街道图
                    </button>
                  </div>
                </div>
              )}
            </>
          )
        ) : (
          <div ref={leafletContainerRef} className="street-map-canvas" />
        )}

        {/* Right Floating Tool Dock (inspired by 古迹地图 screenshot) */}
        {(provider === 'overseas' || Boolean(tencentKey)) && (
          <div className="street-right-dock">
            <button type="button" className="street-dock-btn" onClick={cycleBaseStyle}>
              <Layers size={16} />
              <span>
                {provider === 'tencent'
                  ? tencentStyle === 'clean'
                    ? '简约'
                    : tencentStyle === 'full'
                      ? '完整'
                      : '卫星'
                  : overseasStyle === 'carto'
                    ? 'Carto'
                    : 'OSM'}
              </span>
            </button>
            <button
              type="button"
              className="street-dock-btn"
              onClick={handleLocateMe}
              disabled={locating}
            >
              <LocateFixed size={16} />
              <span>{locating ? '定位中' : '定位'}</span>
            </button>
            <button
              type="button"
              className="street-dock-btn"
              onClick={() => onOpenNearby(viewStateRef.current.lat, viewStateRef.current.lng)}
            >
              <Compass size={16} />
              <span>附近</span>
            </button>
            <div className="street-dock-divider" />
            <button
              type="button"
              className="street-dock-zoom-btn"
              aria-label="放大"
              onClick={() => handleZoomStep(1)}
            >
              <Plus size={16} />
            </button>
            <button
              type="button"
              className="street-dock-zoom-btn"
              aria-label="缩小"
              onClick={() => handleZoomStep(-1)}
            >
              <Minus size={16} />
            </button>
          </div>
        )}

        {/* Bottom Floating Summary Pill */}
        {(provider === 'overseas' || Boolean(tencentKey)) && !sdkError && (
          <div className="street-bottom-pill">
            <span>
              当前视野 <strong>{visibleItemCount}</strong> 处古迹
            </span>
            <span className="street-bottom-sep">·</span>
            <span>
              {currentZoom >= 11 ? '点击图标查看详情或打卡' : '双指放大查看逐个古迹名'}
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
