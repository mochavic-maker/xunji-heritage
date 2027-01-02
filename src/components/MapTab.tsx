import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Compass,
  Globe2,
  HardDrive,
  Layers,
  Map as StreetMapIcon,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Tag,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { HERITAGE_LISTS, LIST_META_MAP } from '../data/listRegistry';
import {
  invertMapPoint,
  loadMapBundle,
  loadProvinceCounties,
  loadWorldAdmin1,
  MAP_H,
  MAP_LEFT,
  MAP_RIGHT,
  MAP_W,
  projectGeoPoint,
  WORLD_PERIOD,
  type MapBundle,
  type MapRegionFeature,
  type WorldAdmin1Store,
} from '../data/mapLoader';
import {
  buildProjectedPoiSpots,
  buildSupersededShengbaoSet,
  clusterVisiblePois,
  type RenderedPoiCluster,
} from '../lib/poiCluster';
import type { HeritageItem, HeritagePoint, MapMarkStatus } from '../types/heritage';
import {
  getEffectiveStatus,
  MapSearchModal,
  MapStatsModal,
  RegionBottomSheet,
  RegionHeritageModal,
  STATUS_CONFIG,
} from './MapModals';
import {
  getPreferredStreetProvider,
  getTencentMapKey,
  setPreferredStreetProvider,
  subscribeMapSettings,
  type StreetMapProvider,
} from '../lib/mapSettings';
import { NearbyHeritageModal, PoiSpotModal } from './MapPoiModals';
import {
  StreetUnderlay,
  type OverseasTileStyle,
  type TencentBaseStyle,
} from './StreetUnderlay';

type AdminOverlayMode = 'translucent' | 'borders' | 'hidden';

function hexToRgba(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface CameraState {
  x: number;
  y: number;
  k: number;
}

interface PlacedLabel {
  key: string;
  id: string;
  text: string;
  x: number;
  y: number;
  isSelected: boolean;
  level: string;
}

const UNVISITED_FILL = '#F8FAFC';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Normalize camera.x modulo the exact 360° Mercator world period (WORLD_PERIOD * k)
 * so the map can pan infinitely east/west across the Pacific with zero seam or jump.
 */
function wrapCameraX(x: number, k: number, vw: number): number {
  const periodPx = WORLD_PERIOD * k;
  if (!Number.isFinite(periodPx) || periodPx <= 0) return x;
  const offsetFromCenter = x + (MAP_W / 2) * k - vw / 2;
  const wrapped =
    ((((offsetFromCenter + periodPx / 2) % periodPx) + periodPx) % periodPx) -
    periodPx / 2;
  return wrapped + vw / 2 - (MAP_W / 2) * k;
}

function clampCameraY(y: number, k: number, vh: number): number {
  const minY = vh * 0.15 - (MAP_H + 60) * k;
  const maxY = vh * 0.85 + 60 * k;
  return clamp(y, minY, maxY);
}

function getSoftParentTint(status?: MapMarkStatus): string {
  if (status === 'been') return '#CFE8BE';
  if (status === 'lived') return '#FADAB8';
  if (status === 'want') return '#E3CEEE';
  return '#FFFFFF';
}

export const MapTab: React.FC = () => {
  const {
    allItems,
    itemsById,
    checkins,
    weiboLinksByItemId,
    toggleCheckin,
    openItemDetail,
    pendingMapTarget,
    clearPendingMapItem,
    mapMarks,
    setMapMark,
    setSettingsOpen,
    showToast,
  } = useApp();

  const [bundle, setBundle] = useState<MapBundle | null>(null);
  const [admin1Store, setAdmin1Store] = useState<WorldAdmin1Store | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [showChinaProvinces, setShowChinaProvinces] = useState(true);
  const [expandedProvinceId, setExpandedProvinceId] = useState<string | null>(null);
  const [expandedCountryCode, setExpandedCountryCode] = useState<string | null>(null);
  const [showAllChinaCities, setShowAllChinaCities] = useState(false);
  const [showLabels, setShowLabels] = useState(true);

  // Unified fused street basemap underlay state (shares exact same camera & gestures!)
  const [streetEnabled, setStreetEnabled] = useState(false);
  const [streetProvider, setStreetProvider] = useState<StreetMapProvider>(() =>
    getPreferredStreetProvider()
  );
  const [tencentKey, setTencentKey] = useState<string>(() => getTencentMapKey());
  const [tencentStyle, setTencentStyle] = useState<TencentBaseStyle>('clean');
  const [overseasStyle, setOverseasStyle] = useState<OverseasTileStyle>('carto');
  const [adminOverlayMode, setAdminOverlayMode] = useState<AdminOverlayMode>('translucent');

  useEffect(() => {
    return subscribeMapSettings(() => {
      setTencentKey(getTencentMapKey());
    });
  }, []);

  // Heritage POI markers & Nearby discovery state
  const [showPois, setShowPois] = useState(false);
  const [poiListFilter, setPoiListFilter] = useState<string>('all');
  const [poiStatusFilter, setPoiStatusFilter] = useState<'all' | 'unchecked' | 'checked'>('all');
  const [poiHideApprox, setPoiHideApprox] = useState(true);
  const [activePoiCluster, setActivePoiCluster] = useState<RenderedPoiCluster | null>(null);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [focusedItemPin, setFocusedItemPin] = useState<{
    id: string;
    name: string;
    mapX: number;
    mapY: number;
  } | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [heritageModalOpen, setHeritageModalOpen] = useState(false);

  // Viewport measurement & camera transform
  const viewportRef = useRef<HTMLDivElement>(null);
  const [vpSize, setVpSize] = useState({ width: 390, height: 680 });
  const vpSizeRef = useRef(vpSize);
  vpSizeRef.current = vpSize;
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, k: 0.45 });
  const cameraRef = useRef<CameraState>(camera);
  cameraRef.current = camera;
  const rafAnimRef = useRef<number | null>(null);
  const hasInitializedCamera = useRef(false);

  // Multi-touch / pointer gesture tracking (timestamped to auto-prune stale iOS pointers)
  const pointersRef = useRef<Map<number, { x: number; y: number; ts: number }>>(new Map());
  const lastDragSuppressUntilRef = useRef<number>(0);
  const gestureRef = useRef<{
    startCam: CameraState;
    startCenter: { x: number; y: number };
    startDist: number;
    moved: number;
    wasPinch: boolean;
  } | null>(null);

  const cancelCameraAnimation = useCallback(() => {
    if (rafAnimRef.current !== null) {
      cancelAnimationFrame(rafAnimRef.current);
      rafAnimRef.current = null;
    }
  }, []);

  // Smooth rAF camera tween with shortest-path east-west wrap across the Pacific
  const animateCameraTo = useCallback(
    (target: CameraState, durationMs = 280) => {
      cancelCameraAnimation();
      const start = { ...cameraRef.current };
      const { width: vw, height: vh } = vpSizeRef.current;
      const startCx = (vw / 2 - start.x) / start.k;
      const startCy = (vh / 2 - start.y) / start.k;
      const rawTargetCx = (vw / 2 - target.x) / target.k;
      const targetCy = (vh / 2 - target.y) / target.k;

      // Choose the shortest horizontal path around the globe (crossing ±180° Pacific seamlessly)
      let deltaCx = rawTargetCx - startCx;
      deltaCx =
        ((((deltaCx + WORLD_PERIOD / 2) % WORLD_PERIOD) + WORLD_PERIOD) % WORLD_PERIOD) -
        WORLD_PERIOD / 2;

      const t0 = performance.now();

      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / durationMs);
        // Ease-out cubic
        const e = 1 - Math.pow(1 - p, 3);
        const nextK = start.k + (target.k - start.k) * e;
        const nextCx = startCx + deltaCx * e;
        const nextCy = startCy + (targetCy - startCy) * e;
        const nextX = wrapCameraX(vw / 2 - nextCx * nextK, nextK, vw);
        const nextY = clampCameraY(vh / 2 - nextCy * nextK, nextK, vh);
        setCamera({ x: nextX, y: nextY, k: nextK });
        if (p < 1) {
          rafAnimRef.current = requestAnimationFrame(step);
        } else {
          rafAnimRef.current = null;
        }
      };

      rafAnimRef.current = requestAnimationFrame(step);
    },
    [cancelCameraAnimation]
  );

  useEffect(() => () => cancelCameraAnimation(), [cancelCameraAnimation]);

  // Load core map bundle immediately, then lazily load global foreign Admin-1 divisions in background
  useEffect(() => {
    let cancelled = false;
    loadMapBundle()
      .then((loaded) => {
        if (cancelled) return;
        setBundle(loaded);
        setLoading(false);
        // Background-load worldwide foreign provinces/states/prefectures
        loadWorldAdmin1()
          .then((store) => {
            if (!cancelled) setAdmin1Store(store);
          })
          .catch(() => {
            // Non-fatal; core world + China map still works
          });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '地图加载失败');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Measure viewport container
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setVpSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const minScale = useMemo(
    () => Math.max(0.24, Math.min(vpSize.width / WORLD_PERIOD, vpSize.height / MAP_H) * 0.85),
    [vpSize]
  );
  // Support deep street-level zoom (up to 36000x ≈ Web Mercator zoom 17) for streets, alleys, and Macau/HK parishes
  const maxScale = useMemo(() => Math.max(36000, (vpSize.width / MAP_W) * 38000), [vpSize]);

  const computeWorldCamera = useCallback((vw: number, vh: number): CameraState => {
    const fitW = (vw * 0.98) / WORLD_PERIOD;
    const fitH = ((vh - 110) * 0.94) / 560;
    const k = Math.max(fitW, Math.min(fitH, fitW * 1.15));
    const x = wrapCameraX((vw - MAP_W * k) / 2, k, vw);
    const y = (vh - MAP_H * k) / 2 + 10;
    return { x, y, k };
  }, []);

  useEffect(() => {
    if (hasInitializedCamera.current || vpSize.width <= 0) return;
    hasInitializedCamera.current = true;
    setCamera(computeWorldCamera(vpSize.width, vpSize.height));
  }, [vpSize, computeWorldCamera]);

  const flyToBounds = useCallback(
    (
      bounds: [[number, number], [number, number]],
      hasBottomSheet = true,
      maxTargetK?: number
    ) => {
      const vw = vpSize.width;
      const vh = vpSize.height;
      const topInset = 88;
      const bottomInset = hasBottomSheet ? 228 : 24;
      const padX = 28;
      const padY = 24;
      const availW = Math.max(120, vw - padX * 2);
      const availH = Math.max(140, vh - topInset - bottomInset - padY * 2);

      // Tiny floor (0.035) lets even tiny Macau parishes (bw ~0.03) and Hong Kong districts zoom cleanly to fill the viewport
      const bw = Math.max(bounds[1][0] - bounds[0][0], 0.035);
      const bh = Math.max(bounds[1][1] - bounds[0][1], 0.035);
      const upperK = maxTargetK ? Math.min(maxScale, maxTargetK) : maxScale;
      const targetK = clamp(Math.min(availW / bw, availH / bh) * 0.88, minScale, upperK);
      const cx = (bounds[0][0] + bounds[1][0]) / 2;
      const cy = (bounds[0][1] + bounds[1][1]) / 2;
      const targetX = wrapCameraX(vw / 2 - cx * targetK, targetK, vw);
      const targetY = clampCameraY(
        topInset + (vh - topInset - bottomInset) / 2 - cy * targetK,
        targetK,
        vh
      );

      animateCameraTo({ x: targetX, y: targetY, k: targetK });
    },
    [vpSize, minScale, maxScale, animateCameraTo]
  );

  const resolveRegionById = useCallback(
    (regionId: string): MapRegionFeature | null => {
      if (bundle?.regionsById[regionId]) return bundle.regionsById[regionId];
      if (regionId.startsWith('adm1:') && admin1Store) {
        return admin1Store.getFeatureById(regionId);
      }
      return null;
    },
    [bundle, admin1Store]
  );

  const handleResetWorld = useCallback(() => {
    setSelectedRegionId(null);
    setExpandedProvinceId(null);
    setExpandedCountryCode(null);
    animateCameraTo(computeWorldCamera(vpSize.width, vpSize.height));
  }, [vpSize, computeWorldCamera, animateCameraTo]);

  const handleFocusChina = useCallback(() => {
    if (!bundle) return;
    setShowChinaProvinces(true);
    setExpandedCountryCode(null);
    const china = bundle.regionsById['world:156'];
    if (china) {
      setSelectedRegionId(china.id);
    }
    flyToBounds(bundle.chinaBounds, true);
  }, [bundle, flyToBounds]);

  const handleSelectRegion = useCallback(
    (region: MapRegionFeature, shouldFly = false) => {
      setSelectedRegionId(region.id);

      if (region.props.level === 'province') {
        setShowChinaProvinces(true);
        setExpandedCountryCode(null);
        if ((region.props.childCount || 0) > 0) {
          setExpandedProvinceId(region.id);
        } else {
          setExpandedProvinceId(null);
        }
      } else if (region.props.level === 'city' || region.props.level === 'district') {
        setShowChinaProvinces(true);
        setExpandedCountryCode(null);
        if (region.props.parentId) {
          setExpandedProvinceId(region.props.parentId);
        }
      } else if (region.props.level === 'admin1') {
        setExpandedProvinceId(null);
        if (region.props.countryCode) {
          setExpandedCountryCode(region.props.countryCode);
        }
      } else if (region.props.level === 'country') {
        setExpandedProvinceId(null);
        if (region.id === 'world:156') {
          setExpandedCountryCode(null);
        } else if (
          region.props.code &&
          admin1Store &&
          (admin1Store.entriesByCountryCode[region.props.code]?.length || 0) > 0
        ) {
          // Auto-expand foreign country's provinces/states/prefectures just like Countries Been!
          setExpandedCountryCode(region.props.code);
        } else {
          setExpandedCountryCode(null);
        }
      }

      if (shouldFly) {
        flyToBounds(region.bounds, true);
      }
    },
    [admin1Store, flyToBounds]
  );

  const handleSelectRegionById = useCallback(
    (regionId: string, shouldFly = true) => {
      const region = resolveRegionById(regionId);
      if (region) {
        handleSelectRegion(region, shouldFly);
      }
    },
    [resolveRegionById, handleSelectRegion]
  );

  const handleToggleExpandProvince = useCallback(
    (provinceId: string) => {
      if (!bundle) return;
      if (expandedProvinceId === provinceId) {
        setExpandedProvinceId(null);
      } else {
        setExpandedProvinceId(provinceId);
        const prov = bundle.regionsById[provinceId];
        if (prov) flyToBounds(prov.bounds, true);
      }
    },
    [bundle, expandedProvinceId, flyToBounds]
  );

  const handleToggleExpandCountry = useCallback(
    (countryCode: string) => {
      if (!bundle) return;
      if (expandedCountryCode === countryCode) {
        setExpandedCountryCode(null);
        // Step selection back up to the country if currently on one of its admin-1 children
        if (selectedRegionId?.startsWith('adm1:')) {
          setSelectedRegionId(`world:${countryCode}`);
        }
      } else {
        setExpandedCountryCode(countryCode);
        const country = bundle.regionsById[`world:${countryCode}`];
        if (country) flyToBounds(country.bounds, true);
      }
    },
    [bundle, expandedCountryCode, selectedRegionId, flyToBounds]
  );

  const handleSetMark = useCallback(
    async (regionId: string, status: MapMarkStatus | null) => {
      await setMapMark(regionId, status);
      const name =
        bundle?.regionsById[regionId]?.props.name ||
        admin1Store?.entriesById[regionId]?.props.name ||
        '';
      if (status) {
        showToast(`${name} · 已标记为「${STATUS_CONFIG[status].label}」`);
      } else {
        showToast(`${name} · 已取消标记`);
      }
    },
    [bundle, admin1Store, setMapMark, showToast]
  );

  // Zoom button helper (zoom around visible map center)
  const handleZoomStep = useCallback(
    (factor: number) => {
      const cur = cameraRef.current;
      const sx = vpSize.width / 2;
      const sy = (vpSize.height - (selectedRegionId ? 190 : 0)) / 2;
      const nextK = clamp(cur.k * factor, minScale, maxScale);
      const nextX = wrapCameraX(sx - ((sx - cur.x) / cur.k) * nextK, nextK, vpSize.width);
      const nextY = clampCameraY(sy - ((sy - cur.y) / cur.k) * nextK, nextK, vpSize.height);
      animateCameraTo({ x: nextX, y: nextY, k: nextK }, 200);
    },
    [vpSize, selectedRegionId, minScale, maxScale, animateCameraTo]
  );

  const releasePointerId = useCallback((pointerId: number) => {
    if (!pointersRef.current.has(pointerId)) return;
    pointersRef.current.delete(pointerId);
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      gestureRef.current = {
        startCam: cameraRef.current,
        startCenter: pts[0],
        startDist: 0,
        moved: 99,
        wasPinch: false,
      };
    } else if (pts.length === 0) {
      if (gestureRef.current && gestureRef.current.moved > 7) {
        lastDragSuppressUntilRef.current = performance.now() + 120;
      }
      gestureRef.current = null;
    }
  }, []);

  // Global window cleanup so iOS Safari can NEVER leak a pointerId if a child unmounts or finger leaves viewport
  useEffect(() => {
    const onWinPointerEnd = (e: PointerEvent) => releasePointerId(e.pointerId);
    const onResetAll = () => {
      pointersRef.current.clear();
      gestureRef.current = null;
    };
    window.addEventListener('pointerup', onWinPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onWinPointerEnd, { passive: true });
    window.addEventListener('blur', onResetAll);
    document.addEventListener('visibilitychange', onResetAll);
    return () => {
      window.removeEventListener('pointerup', onWinPointerEnd);
      window.removeEventListener('pointercancel', onWinPointerEnd);
      window.removeEventListener('blur', onResetAll);
      document.removeEventListener('visibilitychange', onResetAll);
    };
  }, [releasePointerId]);

  // Pointer & pinch-zoom handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;

    const now = performance.now();
    // Auto-prune any stale pointers (e.g. interrupted system gesture)
    if (e.pointerType === 'mouse') {
      pointersRef.current.clear();
    } else {
      for (const [id, entry] of pointersRef.current) {
        if (now - entry.ts > 2000) pointersRef.current.delete(id);
      }
    }

    cancelCameraAnimation();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top, ts: now };
    pointersRef.current.set(e.pointerId, pt);

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      gestureRef.current = {
        startCam: cameraRef.current,
        startCenter: pts[0],
        startDist: 0,
        moved: 0,
        wasPinch: false,
      };
    } else if (pts.length >= 2) {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      gestureRef.current = {
        startCam: cameraRef.current,
        startCenter: { x: cx, y: cy },
        startDist: Math.max(dist, 1),
        moved: 99,
        wasPinch: true,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId) || !gestureRef.current) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;

    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top, ts: performance.now() };
    pointersRef.current.set(e.pointerId, pt);

    const pts = Array.from(pointersRef.current.values());
    const g = gestureRef.current;

    if (pts.length === 1 && !g.wasPinch) {
      const dx = pts[0].x - g.startCenter.x;
      const dy = pts[0].y - g.startCenter.y;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      if (g.moved > 3) {
        setCamera({
          x: wrapCameraX(g.startCam.x + dx, g.startCam.k, rect.width),
          y: clampCameraY(g.startCam.y + dy, g.startCam.k, rect.height),
          k: g.startCam.k,
        });
      }
    } else if (pts.length >= 2) {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const scaleFactor = dist / g.startDist;
      const nextK = clamp(g.startCam.k * scaleFactor, minScale, maxScale);
      const mapX = (g.startCenter.x - g.startCam.x) / g.startCam.k;
      const mapY = (g.startCenter.y - g.startCam.y) / g.startCam.k;
      const nextX = wrapCameraX(cx - mapX * nextK, nextK, rect.width);
      const nextY = clampCameraY(cy - mapY * nextK, nextK, rect.height);
      setCamera({ x: nextX, y: nextY, k: nextK });
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    releasePointerId(e.pointerId);
  };

  // Mouse wheel zoom
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelCameraAnimation();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cur = cameraRef.current;
      const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
      const nextK = clamp(cur.k * factor, minScale, maxScale);
      const nextX = wrapCameraX(sx - ((sx - cur.x) / cur.k) * nextK, nextK, rect.width);
      const nextY = clampCameraY(sy - ((sy - cur.y) / cur.k) * nextK, nextK, rect.height);
      setCamera({ x: nextX, y: nextY, k: nextK });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [minScale, maxScale, cancelCameraAnimation]);

  const handleRegionTap = useCallback(
    (region: MapRegionFeature, e: React.MouseEvent) => {
      e.stopPropagation();
      if (performance.now() < lastDragSuppressUntilRef.current) return;

      // Smart auto-zoom when tapping a province or foreign country whose screen size is currently small
      const curK = cameraRef.current.k;
      const screenW = (region.bounds[1][0] - region.bounds[0][0]) * curK;
      const screenH = (region.bounds[1][1] - region.bounds[0][1]) * curK;
      const isTinyOnScreen = Math.max(screenW, screenH) < 120;

      const shouldZoomIn =
        (region.props.level === 'province' && isTinyOnScreen) ||
        (region.props.level === 'country' &&
          region.id !== 'world:156' &&
          (region.props.childCount || 0) > 0 &&
          isTinyOnScreen);

      handleSelectRegion(region, shouldZoomIn);
    },
    [handleSelectRegion]
  );

  // Compute fill colors for core regions + all marked foreign admin-1 regions
  const fillById = useMemo(() => {
    const map: Record<string, string> = {};
    if (!bundle) return map;

    for (const r of bundle.allRegions) {
      const eff = getEffectiveStatus(r.id, bundle, admin1Store, mapMarks);
      if (eff.status) {
        map[r.id] = STATUS_CONFIG[eff.status].color;
      }
    }
    for (const [id, rec] of Object.entries(mapMarks)) {
      if (id.startsWith('adm1:')) {
        map[id] = STATUS_CONFIG[rec.status].color;
      }
    }
    return map;
  }, [bundle, admin1Store, mapMarks]);

  // Visible China cities/districts
  const visibleCities = useMemo(() => {
    if (!bundle) return [];
    if (showAllChinaCities) return bundle.cities;
    if (expandedProvinceId) return bundle.citiesByProvinceId[expandedProvinceId] || [];
    return [];
  }, [bundle, showAllChinaCities, expandedProvinceId]);

  // Visible Foreign Admin-1 provinces/states/prefectures:
  // 1) All sub-divisions of the currently expanded foreign country (e.g. Japan's 47 prefectures)
  // 2) Plus any ALREADY-MARKED foreign sub-divisions in other countries so your footprint stays visible on the map!
  const { expandedForeignFeatures, passiveMarkedForeignFeatures } = useMemo(() => {
    if (!admin1Store) {
      return {
        expandedForeignFeatures: [] as MapRegionFeature[],
        passiveMarkedForeignFeatures: [] as MapRegionFeature[],
      };
    }

    const expanded = expandedCountryCode
      ? admin1Store.getCountryFeatures(expandedCountryCode)
      : [];

    const passive: MapRegionFeature[] = [];
    for (const id of Object.keys(mapMarks)) {
      if (!id.startsWith('adm1:')) continue;
      const entry = admin1Store.entriesById[id];
      if (!entry?.props.countryCode) continue;
      if (entry.props.countryCode === expandedCountryCode) continue;
      const feat = admin1Store.getFeatureById(id);
      if (feat) passive.push(feat);
    }

    return {
      expandedForeignFeatures: expanded,
      passiveMarkedForeignFeatures: passive,
    };
  }, [admin1Store, expandedCountryCode, mapMarks]);

  const selectedRegion = useMemo(
    () => (selectedRegionId ? resolveRegionById(selectedRegionId) : null),
    [selectedRegionId, resolveRegionById]
  );

  // Lazily load display-only sub-region boundaries (no check-in or item grouping)
  // for: Mainland non-municipality prefecture cities, Taiwan counties/cities,
  // and Japan (392) / South Korea (410) / North Korea (408) / Vietnam (704) Admin-1 units.
  const [selectedCityCounties, setSelectedCityCounties] = useState<MapRegionFeature[]>([]);

  useEffect(() => {
    const props = selectedRegion?.props;
    if (!selectedRegion || !props) {
      setSelectedCityCounties([]);
      return;
    }

    let bucketKey: string | null = null;
    if (props.level === 'city' && props.parentCode === '710000') {
      bucketKey = '710000';
    } else if (
      props.level === 'city' &&
      props.adcode &&
      props.adcode.endsWith('00') &&
      props.parentCode
    ) {
      bucketKey = props.parentCode;
    } else if (
      props.level === 'admin1' &&
      props.countryCode &&
      (props.countryCode === '392' ||
        props.countryCode === '410' ||
        props.countryCode === '408' ||
        props.countryCode === '704')
    ) {
      bucketKey = props.countryCode;
    }

    if (!bucketKey) {
      setSelectedCityCounties([]);
      return;
    }

    let cancelled = false;
    const parentId = selectedRegion.id;
    loadProvinceCounties(bucketKey).then((byParent) => {
      if (cancelled) return;
      const list = byParent[parentId] || [];
      setSelectedCityCounties(list.length > 1 ? list : []);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedRegion]);

  // Quick badge counter for top bar
  const visitedSummary = useMemo(() => {
    if (!bundle) return { countries: 0, provinces: 0, cities: 0 };
    let countries = 0;
    let provinces = 0;
    let cities = 0;
    for (const c of bundle.countries) {
      const s = getEffectiveStatus(c.id, bundle, admin1Store, mapMarks).status;
      if (s === 'been' || s === 'lived') countries++;
    }
    for (const p of bundle.provinces) {
      const s = getEffectiveStatus(p.id, bundle, admin1Store, mapMarks).status;
      if (s === 'been' || s === 'lived') provinces++;
    }
    for (const ct of bundle.cities) {
      const s = mapMarks[ct.id]?.status;
      if (s === 'been' || s === 'lived') cities++;
    }
    return { countries, provinces, cities };
  }, [bundle, admin1Store, mapMarks]);

  // Pre-index all 8,093 heritage checklist items by their exact leaf region IDs (< 3ms once)
  const itemsByLeafRegionId = useMemo(() => {
    const idx = new Map<string, HeritageItem[]>();
    for (const item of allItems) {
      const rids = item.regionIds;
      if (!rids || rids.length === 0) continue;
      for (const rid of rids) {
        let arr = idx.get(rid);
        if (!arr) {
          arr = [];
          idx.set(rid, arr);
        }
        arr.push(item);
      }
    }
    return idx;
  }, [allItems]);

  // Collect & deduplicate all heritage checklist items inside the currently selected region (including descendants!)
  const selectedRegionHeritageItems = useMemo((): HeritageItem[] => {
    if (!selectedRegion || !bundle) return [];
    const targetIds: string[] = [selectedRegion.id];

    if (selectedRegion.id === 'world:156') {
      for (const p of bundle.provinces) targetIds.push(p.id);
      for (const c of bundle.cities) targetIds.push(c.id);
    } else if (selectedRegion.props.level === 'province') {
      for (const c of bundle.citiesByProvinceId[selectedRegion.id] || []) {
        targetIds.push(c.id);
      }
    } else if (
      selectedRegion.props.level === 'country' &&
      selectedRegion.props.code &&
      admin1Store
    ) {
      for (const entry of admin1Store.entriesByCountryCode[selectedRegion.props.code] || []) {
        targetIds.push(entry.id);
      }
    }

    const seen = new Set<string>();
    const result: HeritageItem[] = [];
    for (const rid of targetIds) {
      const bucket = itemsByLeafRegionId.get(rid);
      if (!bucket) continue;
      for (const item of bucket) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
      }
    }
    return result;
  }, [selectedRegion, bundle, admin1Store, itemsByLeafRegionId]);

  // Compute which horizontal 360° world copies intersect the current viewport
  const visibleCopies = useMemo(() => {
    const leftMapX = -camera.x / camera.k - 6;
    const rightMapX = (vpSize.width - camera.x) / camera.k + 6;
    const minCopy = Math.max(-2, Math.floor((leftMapX - MAP_RIGHT) / WORLD_PERIOD) + 1);
    const maxCopy = Math.min(2, Math.ceil((rightMapX - MAP_LEFT) / WORLD_PERIOD) - 1);
    const copies: number[] = [];
    for (let c = minCopy; c <= maxCopy; c++) {
      copies.push(c);
    }
    return copies.length > 0 ? copies : [0];
  }, [camera.x, camera.k, vpSize.width]);

  // Smart, viewport-culled, collision-free small text labels directly on the map (across all wrapped copies)
  const visibleLabels = useMemo((): PlacedLabel[] => {
    if (!showLabels || !bundle) return [];

    const { x: tx, y: ty, k } = camera;
    const vw = vpSize.width;
    const vh = vpSize.height;
    const topClip = 58;
    const bottomClip = selectedRegion ? vh - 205 : vh - 24;

    const placed: PlacedLabel[] = [];
    const boxes: Array<[number, number, number, number]> = [];

    const tryPlace = (feat: MapRegionFeature, minScreenW: number, force = false) => {
      const sy = feat.xy[1] * k + ty;
      if (sy < topClip || sy > bottomClip) return;

      const sw = (feat.bounds[1][0] - feat.bounds[0][0]) * k;
      const sh = (feat.bounds[1][1] - feat.bounds[0][1]) * k;
      if (!force && Math.max(sw, sh) < minScreenW) return;

      const text = feat.shortLabel;
      const isCounty = feat.props.level === 'county';
      const estW = isCounty ? Math.max(18, text.length * 8.5 + 4) : Math.max(22, text.length * 10 + 6);
      const estH = isCounty ? 12 : 14;

      let placedAny = false;
      for (const copy of visibleCopies) {
        const sx = (feat.xy[0] + copy * WORLD_PERIOD) * k + tx;
        if (sx < -20 || sx > vw + 20) continue;

        const x0 = sx - estW / 2;
        const y0 = sy - estH / 2;
        const x1 = sx + estW / 2;
        const y1 = sy + estH / 2;

        if (!force) {
          let overlaps = false;
          for (const [bx0, by0, bx1, by1] of boxes) {
            if (x0 < bx1 + 2 && x1 > bx0 - 2 && y0 < by1 + 1 && y1 > by0 - 1) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;
        }

        boxes.push([x0, y0, x1, y1]);
        placed.push({
          key: `${feat.id}@${copy}`,
          id: feat.id,
          text,
          x: sx,
          y: sy,
          isSelected: feat.id === selectedRegionId,
          level: feat.props.level,
        });
        placedAny = true;
      }
      return placedAny;
    };

    // Priority 0: Currently selected region ALWAYS shows its label unless it is an expanded parent showing child labels
    const selectedCitySpan =
      selectedRegion && selectedCityCounties.length > 0
        ? Math.max(
            (selectedRegion.bounds[1][0] - selectedRegion.bounds[0][0]) * k,
            (selectedRegion.bounds[1][1] - selectedRegion.bounds[0][1]) * k
          )
        : 0;
    const showCountyLabels = selectedCityCounties.length > 0 && selectedCitySpan >= 42;

    let placedCountyCount = 0;
    if (showCountyLabels) {
      for (const county of selectedCityCounties) {
        if (tryPlace(county, 14, false)) {
          placedCountyCount += 1;
        }
      }
    }

    const isExpandedParent = Boolean(
      selectedRegion &&
        ((selectedRegion.id === 'world:156' && showChinaProvinces) ||
          selectedRegion.id === expandedProvinceId ||
          placedCountyCount > 0 ||
          (selectedRegion.props.level === 'country' &&
            selectedRegion.props.code &&
            selectedRegion.props.code === expandedCountryCode &&
            expandedForeignFeatures.length > 0))
    );
    if (selectedRegion && !isExpandedParent) {
      tryPlace(selectedRegion, 0, true);
    }

    // Priority 1: Expanded China cities / districts
    if (visibleCities.length > 0) {
      for (const city of visibleCities) {
        if (city.id === selectedRegionId) continue;
        tryPlace(city, showAllChinaCities ? 28 : 18, false);
      }
    }

    // Priority 2: Expanded foreign country's provinces / states / prefectures
    if (expandedForeignFeatures.length > 0) {
      for (const f of expandedForeignFeatures) {
        if (f.id === selectedRegionId) continue;
        tryPlace(f, 18, false);
      }
    }

    // Priority 3: China provinces (skip expanded province & skip when all-cities zoomed in deeply)
    if (showChinaProvinces && !(showAllChinaCities && k > 3.5)) {
      for (const p of bundle.provinces) {
        if (p.id === selectedRegionId || p.id === expandedProvinceId) continue;
        tryPlace(p, 18, false);
      }
    }

    // Priority 4: World countries (skip China when provinces shown & skip expanded foreign country)
    for (const c of bundle.countries) {
      if (c.id === selectedRegionId) continue;
      if (c.id === 'world:156' && showChinaProvinces && k > 1.1) continue;
      if (c.props.code && c.props.code === expandedCountryCode) continue;
      tryPlace(c, 26, false);
    }

    return placed;
  }, [
    showLabels,
    bundle,
    camera,
    vpSize,
    visibleCopies,
    selectedRegion,
    selectedRegionId,
    selectedCityCounties,
    visibleCities,
    showAllChinaCities,
    expandedForeignFeatures,
    showChinaProvinces,
    expandedProvinceId,
    expandedCountryCode,
  ]);

  // Identify provincial heritage entries already upgraded to National Key Cultural Relics (国保优先去重)
  const supersededShengbaoIds = useMemo(
    () => buildSupersededShengbaoSet(allItems),
    [allItems]
  );

  // Deduplicated regional heritage list for bottom sheet summary count
  const dedupedRegionHeritageItems = useMemo(() => {
    if (supersededShengbaoIds.size === 0) return selectedRegionHeritageItems;
    return selectedRegionHeritageItems.filter(
      (it) => !(it.listId === 'shengbao' && supersededShengbaoIds.has(it.id))
    );
  }, [selectedRegionHeritageItems, supersededShengbaoIds]);

  // Pre-project & group all heritage items with WGS-84 coordinates lazily when 文物点 is enabled
  const allPoiSpots = useMemo(
    () => (showPois ? buildProjectedPoiSpots(allItems) : []),
    [showPois, allItems]
  );

  // Viewport-culled spatial grid clusters for smooth 60fps mobile rendering
  const visiblePoiClusters = useMemo(() => {
    if (!showPois || !bundle || allPoiSpots.length === 0) return [];
    return clusterVisiblePois({
      spots: allPoiSpots,
      listFilter: poiListFilter,
      statusFilter: poiStatusFilter,
      hideApprox: poiHideApprox,
      supersededIds: supersededShengbaoIds,
      checkins,
      camera,
      vpWidth: vpSize.width,
      vpHeight: vpSize.height,
      visibleCopies,
      hasBottomSheet: Boolean(selectedRegion),
    });
  }, [
    showPois,
    bundle,
    allPoiSpots,
    poiListFilter,
    poiStatusFilter,
    poiHideApprox,
    supersededShengbaoIds,
    checkins,
    camera,
    vpSize.width,
    vpSize.height,
    visibleCopies,
    selectedRegion,
  ]);

  const flyToPoint = useCallback(
    (mapX: number, mapY: number, minK = 22) => {
      const vw = vpSizeRef.current.width;
      const vh = vpSizeRef.current.height;
      const targetK = clamp(Math.max(cameraRef.current.k, minK), minScale, maxScale);
      const targetX = wrapCameraX(vw / 2 - mapX * targetK, targetK, vw);
      const targetY = clampCameraY(vh / 2 - mapY * targetK, targetK, vh);
      animateCameraTo({ x: targetX, y: targetY, k: targetK });
    },
    [minScale, maxScale, animateCameraTo]
  );

  const handleLocateHeritageItem = useCallback(
    (item: HeritageItem, targetPoint?: HeritagePoint) => {
      const targetLat = targetPoint ? targetPoint.lat : item.lat;
      const targetLng = targetPoint ? targetPoint.lng : item.lng;
      const targetLabel = targetPoint?.name || item.name;
      if (typeof targetLat !== 'number' || typeof targetLng !== 'number') {
        showToast('该条目暂未收录地理坐标');
        return;
      }
      const pt = projectGeoPoint(targetLat, targetLng, item.regionIds);
      if (!pt) return;

      setShowPois(true);
      if (poiListFilter !== 'all' && poiListFilter !== item.listId) {
        setPoiListFilter('all');
      }
      setSelectedRegionId(null);
      setNearbyOpen(false);
      setActivePoiCluster(null);
      setHeritageModalOpen(false);
      setSearchOpen(false);
      setStatsOpen(false);

      // Expand China province or foreign country in background for rich local context
      const firstRid = item.regionIds?.[0];
      if (firstRid && bundle) {
        const feat = bundle.regionsById[firstRid];
        if (feat?.props.level === 'province') {
          setShowChinaProvinces(true);
          setExpandedProvinceId(feat.id);
        } else if (feat?.props.parentId && feat.props.parentId.startsWith('cn:')) {
          setShowChinaProvinces(true);
          setExpandedProvinceId(feat.props.parentId);
        } else if (firstRid.startsWith('adm1:') && admin1Store) {
          const entry = admin1Store.entriesById[firstRid];
          if (entry?.props.countryCode) {
            setExpandedCountryCode(entry.props.countryCode);
          }
        }
      }

      setFocusedItemPin({ id: item.id, name: targetLabel, mapX: pt[0], mapY: pt[1] });
      flyToPoint(pt[0], pt[1], item.coordPrecision === 'region' ? 14 : 36);
      showToast(`已定位至「${targetLabel}」`);
    },
    [bundle, admin1Store, poiListFilter, flyToPoint, showToast]
  );

  // Consume cross-tab "locate item on map" trigger from ItemDetailSheet
  useEffect(() => {
    if (!pendingMapTarget || !bundle) return;
    const item = itemsById[pendingMapTarget.itemId];
    if (item) {
      handleLocateHeritageItem(item, pendingMapTarget.point);
    }
    clearPendingMapItem();
  }, [pendingMapTarget, bundle, itemsById, handleLocateHeritageItem, clearPendingMapItem]);

  const handlePoiClusterTap = useCallback(
    (cluster: RenderedPoiCluster, e: React.MouseEvent) => {
      e.stopPropagation();
      if (performance.now() < lastDragSuppressUntilRef.current) return;
      setFocusedItemPin(null);

      // Single-item pin or label tap -> open item detail sheet directly in 1 tap
      if (cluster.totalCount === 1 && cluster.items[0]) {
        openItemDetail(cluster.items[0].id);
        return;
      }

      const curK = cameraRef.current.k;
      const spreadPx =
        Math.max(
          cluster.bounds[1][0] - cluster.bounds[0][0],
          cluster.bounds[1][1] - cluster.bounds[0][1]
        ) * curK;

      if (
        cluster.isSingleSpot ||
        cluster.totalCount <= 5 ||
        spreadPx < 24 ||
        curK >= 80
      ) {
        setActivePoiCluster(cluster);
        return;
      }

      // Zoom into larger spatial cluster smoothly without over-zooming into blank space
      const pad = Math.max(
        (cluster.bounds[1][0] - cluster.bounds[0][0]) * 0.25,
        (cluster.bounds[1][1] - cluster.bounds[0][1]) * 0.25,
        0.18 / Math.max(1, curK / 4)
      );
      const maxZoomCap = Math.min(Math.max(curK * 2.8, 30), 160);
      flyToBounds(
        [
          [cluster.bounds[0][0] - pad, cluster.bounds[0][1] - pad],
          [cluster.bounds[1][0] + pad, cluster.bounds[1][1] + pad],
        ],
        Boolean(selectedRegionId),
        maxZoomCap
      );
    },
    [selectedRegionId, flyToBounds, openItemDetail]
  );

  const handleRequestGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocateError('当前浏览器不支持 GPS 定位');
      return;
    }
    setLocatingGps(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setUserLocation({ lat, lng });
        setLocatingGps(false);
        setLocateError(null);
        showToast('已获取当前位置');
      },
      (err) => {
        setLocatingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocateError('定位权限未开启');
        } else if (err.code === err.TIMEOUT) {
          setLocateError('定位超时，请重试');
        } else {
          setLocateError('暂时无法获取定位');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }, [showToast]);

  // Compute current map center in WGS-84 for Nearby modal "以当前地图中心" mode
  const currentMapCenter = useMemo(() => {
    const mapCx = (vpSize.width / 2 - camera.x) / camera.k;
    const mapCy = (vpSize.height / 2 - camera.y) / camera.k;
    const inv = invertMapPoint(mapCx, mapCy);
    if (inv) return { lat: inv[0], lng: inv[1] };
    return { lat: 39.9042, lng: 116.4074 };
  }, [camera, vpSize]);

  // Screen positions for user's blue GPS dot
  const userDotPositions = useMemo(() => {
    if (!userLocation) return [];
    const pt = projectGeoPoint(userLocation.lat, userLocation.lng);
    if (!pt) return [];
    const sy = pt[1] * camera.k + camera.y;
    if (sy < 0 || sy > vpSize.height) return [];
    const out: Array<{ key: string; x: number; y: number }> = [];
    for (const copy of visibleCopies) {
      const sx = (pt[0] + copy * WORLD_PERIOD) * camera.k + camera.x;
      if (sx >= -20 && sx <= vpSize.width + 20) {
        out.push({ key: `gps@${copy}`, x: sx, y: sy });
      }
    }
    return out;
  }, [userLocation, camera, vpSize, visibleCopies]);

  // Screen positions for pulsing focused item pin
  const focusedPinPositions = useMemo(() => {
    if (!focusedItemPin) return [];
    const sy = focusedItemPin.mapY * camera.k + camera.y;
    if (sy < 20 || sy > vpSize.height) return [];
    const out: Array<{ key: string; x: number; y: number }> = [];
    for (const copy of visibleCopies) {
      const sx = (focusedItemPin.mapX + copy * WORLD_PERIOD) * camera.k + camera.x;
      if (sx >= -20 && sx <= vpSize.width + 20) {
        out.push({ key: `focus@${copy}`, x: sx, y: sy });
      }
    }
    return out;
  }, [focusedItemPin, camera, vpSize, visibleCopies]);

  // Street basemap is visibly rendered beneath the SVG when enabled and within valid zoom range
  const isStreetCanvasVisible =
    streetEnabled &&
    (streetProvider === 'overseas' || (Boolean(tencentKey) && camera.k >= 2.15));

  const getOverlayFill = (rawFill: string): string => {
    if (!isStreetCanvasVisible) return rawFill;
    if (adminOverlayMode === 'hidden' || adminOverlayMode === 'borders') {
      return 'rgba(255, 255, 255, 0.008)';
    }
    if (rawFill === UNVISITED_FILL || rawFill === '#FFFFFF') {
      return 'rgba(255, 255, 255, 0.008)';
    }
    return hexToRgba(rawFill, 0.34);
  };

  const handleToggleStreet = useCallback(() => {
    setStreetEnabled((prev) => {
      const next = !prev;
      if (next && !showPois) {
        // Turning on street basemap keeps exact center & zoom; gently hint if zoomed at world level
        if (streetProvider === 'tencent' && tencentKey && cameraRef.current.k < 2.2) {
          showToast('已开启街道底图，放大至国家/省市级即可显现高清路网');
        }
      }
      return next;
    });
  }, [showPois, streetProvider, tencentKey, showToast]);

  const handleSwitchStreetProvider = useCallback((next: StreetMapProvider) => {
    setStreetProvider(next);
    setPreferredStreetProvider(next);
  }, []);

  const handleCycleAdminOverlay = useCallback(() => {
    setAdminOverlayMode((prev) => {
      const next: AdminOverlayMode =
        prev === 'translucent' ? 'borders' : prev === 'borders' ? 'hidden' : 'translucent';
      showToast(
        next === 'translucent'
          ? '行政层：半透明着色叠加'
          : next === 'borders'
            ? '行政层：仅显示边界线'
            : '行政层：已隐藏（纯街道）'
      );
      return next;
    });
  }, [showToast]);

  const handleCycleStreetStyle = useCallback(() => {
    if (streetProvider === 'tencent') {
      setTencentStyle((prev) => {
        const next: TencentBaseStyle =
          prev === 'clean' ? 'full' : prev === 'full' ? 'satellite' : 'clean';
        showToast(
          next === 'clean'
            ? '腾讯底图：简约去噪'
            : next === 'full'
              ? '腾讯底图：完整街景'
              : '腾讯底图：卫星影像'
        );
        return next;
      });
    } else {
      setOverseasStyle((prev) => {
        const next: OverseasTileStyle = prev === 'carto' ? 'osm' : 'carto';
        showToast(next === 'carto' ? '海外底图：Carto 清爽街道' : '海外底图：OpenStreetMap');
        return next;
      });
    }
  }, [streetProvider, showToast]);

  return (
    <div className="map-tab-root">
      {/* Floating dark translucent top toolbar */}
      <header className="map-topbar">
        <div className="map-topbar-left">
          <button
            id="map-stats-open-btn"
            type="button"
            className="map-tool-btn"
            aria-label="打开足迹统计"
            title="足迹统计"
            onClick={() => setStatsOpen(true)}
          >
            <BarChart3 size={18} />
          </button>

          <div className="map-topbar-title-group">
            <h1 className="map-topbar-title">世界足迹</h1>
            <div className="map-topbar-sub">
              {visitedSummary.countries} 国 · {visitedSummary.provinces} 省 · {visitedSummary.cities} 市县
            </div>
          </div>
        </div>

        <div className="map-topbar-actions">
          <button
            id="map-search-open-btn"
            type="button"
            className="map-tool-btn"
            aria-label="搜索行政区"
            title="搜索国家/省市/区县/海外州县"
            onClick={() => setSearchOpen(true)}
          >
            <Search size={18} />
          </button>

          <button
            id="map-backup-open-btn"
            type="button"
            className="map-tool-btn"
            aria-label="本机数据与备份"
            title="本机数据与备份"
            onClick={() => setSettingsOpen(true)}
          >
            <HardDrive size={17} />
          </button>
        </div>
      </header>

      {/* Floating quick view switcher pills */}
      <div className="map-quickbar" role="toolbar" aria-label="快捷视角切换">
        <button
          id="map-view-world-btn"
          type="button"
          className="map-quick-pill"
          onClick={handleResetWorld}
        >
          <Globe2 size={13} />
          <span>全球</span>
        </button>

        <button
          id="map-view-china-btn"
          type="button"
          className="map-quick-pill"
          onClick={handleFocusChina}
        >
          <span>🇨🇳 中国</span>
        </button>

        <button
          id="map-view-all-cities-btn"
          type="button"
          className={`map-quick-pill ${showAllChinaCities ? 'active' : ''}`}
          onClick={() => {
            const next = !showAllChinaCities;
            setShowAllChinaCities(next);
            if (next && bundle) {
              setShowChinaProvinces(true);
              setExpandedCountryCode(null);
              if (cameraRef.current.k < 1.8) {
                flyToBounds(bundle.chinaBounds, Boolean(selectedRegionId));
              }
            }
          }}
        >
          <Layers size={12} />
          <span>地市</span>
        </button>

        <button
          id="map-toggle-labels-btn"
          type="button"
          className={`map-quick-pill ${showLabels ? 'active' : ''}`}
          onClick={() => setShowLabels((prev) => !prev)}
          title="显示或隐藏地图小字地名"
        >
          <Tag size={12} />
          <span>地名</span>
        </button>

        <button
          id="map-toggle-pois-btn"
          type="button"
          className={`map-quick-pill ${showPois ? 'active poi-active' : ''}`}
          onClick={() => {
            setShowPois((prev) => {
              const next = !prev;
              if (!next) setFocusedItemPin(null);
              return next;
            });
          }}
          title="在地图上叠加显示九大名录文物点位"
        >
          <MapPin size={12} />
          <span>文物点</span>
        </button>

        <button
          id="map-toggle-street-btn"
          type="button"
          className={`map-quick-pill ${streetEnabled ? 'active street-active' : ''}`}
          onClick={handleToggleStreet}
          title="叠加腾讯/海外街道底图（保持当前中心与比例尺不变，行政区划自动半透明融合）"
        >
          <StreetMapIcon size={12} />
          <span>街道</span>
        </button>

        <button
          id="map-open-nearby-btn"
          type="button"
          className="map-quick-pill"
          onClick={() => setNearbyOpen(true)}
          title="查看附近的文化遗产"
        >
          <Compass size={12} />
          <span>附近</span>
        </button>
      </div>

      {/* Compact fused street underlay controls (visible only when 街道 is ON) */}
      {streetEnabled && (
        <div
          className={`map-street-controlbar ${showPois ? 'with-poi-bar' : ''}`}
          role="toolbar"
          aria-label="街道底图融合设置"
        >
          <button
            type="button"
            className={`map-poi-filter-chip ${streetProvider === 'tencent' ? 'active theme-teal' : ''}`}
            onClick={() => handleSwitchStreetProvider('tencent')}
          >
            国内·腾讯
          </button>
          <button
            type="button"
            className={`map-poi-filter-chip ${streetProvider === 'overseas' ? 'active theme-indigo' : ''}`}
            onClick={() => handleSwitchStreetProvider('overseas')}
          >
            海外·全球
          </button>
          <button
            type="button"
            className="map-poi-filter-chip"
            onClick={handleCycleStreetStyle}
          >
            底图:
            {streetProvider === 'tencent'
              ? tencentStyle === 'clean'
                ? '简约'
                : tencentStyle === 'full'
                  ? '完整'
                  : '卫星'
              : overseasStyle === 'carto'
                ? 'Carto'
                : 'OSM'}
          </button>
          <button
            type="button"
            className={`map-poi-filter-chip ${adminOverlayMode !== 'hidden' ? 'active-status' : ''}`}
            onClick={handleCycleAdminOverlay}
          >
            {adminOverlayMode === 'translucent'
              ? '行政:半透'
              : adminOverlayMode === 'borders'
                ? '行政:仅边框'
                : '行政:隐藏'}
          </button>
        </div>
      )}

      {/* Slim floating POI category & status filter bar (visible when 文物点 layer is ON) */}
      {showPois && (
        <div className="map-poi-filterbar" role="toolbar" aria-label="文物点位筛选">
          <button
            type="button"
            className={`map-poi-filter-chip ${poiStatusFilter === 'unchecked' ? 'active-status' : ''}`}
            onClick={() =>
              setPoiStatusFilter((prev) =>
                prev === 'all' ? 'unchecked' : prev === 'unchecked' ? 'checked' : 'all'
              )
            }
          >
            {poiStatusFilter === 'all'
              ? '状态:全部'
              : poiStatusFilter === 'unchecked'
                ? '只看未打'
                : '只看已打'}
          </button>

          <button
            type="button"
            className={`map-poi-filter-chip ${poiHideApprox ? 'active-status' : ''}`}
            onClick={() => setPoiHideApprox((prev) => !prev)}
            title="默认隐藏仅精确到区县中心的扎堆近似点，点击可切换显示全部"
          >
            {poiHideApprox ? '仅精准点' : '含区县近似'}
          </button>

          <button
            type="button"
            className={`map-poi-filter-chip ${poiListFilter === 'all' ? 'active' : ''}`}
            onClick={() => setPoiListFilter('all')}
          >
            全部名录
          </button>

          {HERITAGE_LISTS.map((meta) => (
            <button
              key={meta.id}
              type="button"
              className={`map-poi-filter-chip ${poiListFilter === meta.id ? `active theme-${meta.theme}` : ''}`}
              onClick={() => setPoiListFilter(meta.id)}
            >
              {meta.shortName}
            </button>
          ))}
        </div>
      )}

      {/* Floating zoom controls */}
      <div className={`map-zoom-controls ${selectedRegion ? 'with-sheet' : ''}`}>
        <button
          id="map-zoom-in-btn"
          type="button"
          className="map-zoom-btn"
          aria-label="放大地图"
          onClick={() => handleZoomStep(1.85)}
        >
          <Plus size={17} />
        </button>
        <button
          id="map-zoom-out-btn"
          type="button"
          className="map-zoom-btn"
          aria-label="缩小地图"
          onClick={() => handleZoomStep(1 / 1.85)}
        >
          <Minus size={17} />
        </button>
        <button
          id="map-zoom-reset-btn"
          type="button"
          className="map-zoom-btn"
          aria-label="重置世界视角"
          onClick={handleResetWorld}
        >
          <RotateCcw size={15} />
        </button>
      </div>

      {/* Legend badge (when no bottom sheet is open) */}
      {!selectedRegion && !loading && (
        <div className="map-legend-pill" aria-label="图例">
          <span className="map-legend-item">
            <i style={{ background: STATUS_CONFIG.been.color }} />
            去过
          </span>
          <span className="map-legend-item">
            <i style={{ background: STATUS_CONFIG.lived.color }} />
            住过
          </span>
          <span className="map-legend-item">
            <i style={{ background: STATUS_CONFIG.want.color }} />
            想去
          </span>
          <span className="map-legend-tip">点国家/省市展开打卡</span>
        </div>
      )}

      {/* Interactive SVG Map Viewport (with optional pixel-locked Street Underlay underneath!) */}
      <div
        ref={viewportRef}
        id="map-canvas-viewport"
        className={`map-viewport ${isStreetCanvasVisible ? 'street-active' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onClick={() => {
          if (performance.now() < lastDragSuppressUntilRef.current) return;
          setSelectedRegionId(null);
        }}
      >
        {streetEnabled && (
          <StreetUnderlay
            provider={streetProvider}
            tencentKey={tencentKey}
            tencentStyle={tencentStyle}
            overseasStyle={overseasStyle}
            camera={camera}
            vpSize={vpSize}
            visibleCopies={visibleCopies}
            onSwitchProvider={handleSwitchStreetProvider}
            onOpenSettings={() => setSettingsOpen(true)}
            showToast={showToast}
          />
        )}

        {loading && (
          <div className="map-loading-overlay">
            <div className="map-loading-card">正在载入离线世界与省市矢量地图…</div>
          </div>
        )}

        {error && (
          <div className="map-loading-overlay">
            <div className="map-loading-card">{error}</div>
          </div>
        )}

        {bundle && !(isStreetCanvasVisible && adminOverlayMode === 'hidden') && (
          <svg
            className="map-svg"
            width={vpSize.width}
            height={vpSize.height}
            viewBox={`${-camera.x / camera.k} ${-camera.y / camera.k} ${vpSize.width / camera.k} ${vpSize.height / camera.k}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="世界与中国省市县政治区划打卡地图"
          >
            <g className="map-camera-group">
              {visibleCopies.map((copy) => {
                const offsetX = copy * WORLD_PERIOD;
                const leftMapX = -camera.x / camera.k - 10;
                const rightMapX = (vpSize.width - camera.x) / camera.k + 10;
                const chinaVisibleInCopy =
                  bundle.chinaBounds[1][0] + offsetX >= leftMapX &&
                  bundle.chinaBounds[0][0] + offsetX <= rightMapX;

                return (
                  <g
                    key={`world-copy-${copy}`}
                    className="map-world-copy"
                    transform={copy === 0 ? undefined : `translate(${offsetX}, 0)`}
                  >
                    {/* Layer 1: World Countries */}
                    <g className="map-layer-world">
                      {bundle.countries.map((c) => {
                        // Hide Natural Earth China when official 34 Chinese provinces layer is active
                        if (c.id === 'world:156' && showChinaProvinces) return null;
                        // Hide base country polygon when its own Admin-1 layer is expanded on top
                        if (
                          c.props.code &&
                          c.props.code === expandedCountryCode &&
                          expandedForeignFeatures.length > 0
                        ) {
                          return null;
                        }
                        const isSelected = selectedRegionId === c.id;
                        const fill = getOverlayFill(fillById[c.id] || UNVISITED_FILL);
                        return (
                          <path
                            key={c.id}
                            d={c.pathD}
                            fill={fill}
                            stroke={isSelected ? '#0F172A' : isStreetCanvasVisible ? 'rgba(51, 65, 85, 0.45)' : '#8BA4BC'}
                            strokeWidth={isSelected ? 1.8 : 0.65}
                            vectorEffect="non-scaling-stroke"
                            className="map-region-path"
                            onClick={(e) => handleRegionTap(c, e)}
                          />
                        );
                      })}
                    </g>

                    {/* Layer 1B: Passive marked foreign provinces (stay visibly colored when zoomed out) */}
                    {passiveMarkedForeignFeatures.length > 0 && (
                      <g className="map-layer-foreign-marked">
                        {passiveMarkedForeignFeatures.map((f) => (
                          <path
                            key={`marked-${f.id}`}
                            d={f.pathD}
                            fill={getOverlayFill(fillById[f.id] || UNVISITED_FILL)}
                            stroke="rgba(15, 23, 42, 0.38)"
                            strokeWidth={0.55}
                            vectorEffect="non-scaling-stroke"
                            className="map-region-path"
                            onClick={(e) => handleRegionTap(f, e)}
                          />
                        ))}
                      </g>
                    )}

                    {/* Layer 1C: Expanded Foreign Country's Provinces / States / Prefectures */}
                    {expandedForeignFeatures.length > 0 && (
                      <g className="map-layer-foreign-admin1">
                        {expandedForeignFeatures.map((f) => {
                          const isSelected = selectedRegionId === f.id;
                          const ownFill = fillById[f.id];
                          const parentExplicit = f.props.parentId
                            ? mapMarks[f.props.parentId]?.status
                            : undefined;
                          const fill = getOverlayFill(ownFill || getSoftParentTint(parentExplicit));
                          return (
                            <path
                              key={f.id}
                              d={f.pathD}
                              fill={fill}
                              stroke={isSelected ? '#0F172A' : isStreetCanvasVisible ? 'rgba(51, 65, 85, 0.48)' : '#64748B'}
                              strokeWidth={isSelected ? 2 : 0.65}
                              vectorEffect="non-scaling-stroke"
                              className="map-region-path"
                              onClick={(e) => handleRegionTap(f, e)}
                            />
                          );
                        })}
                      </g>
                    )}

                    {/* Layer 2: China 34 Provinces (overlaid directly on World Map) */}
                    {showChinaProvinces && chinaVisibleInCopy && (
                      <g className="map-layer-china-provinces">
                        {bundle.provinces.map((p) => {
                          const hasCities = (bundle.citiesByProvinceId[p.id]?.length || 0) > 0;
                          if (hasCities && (expandedProvinceId === p.id || showAllChinaCities)) {
                            return null;
                          }
                          const isSelected = selectedRegionId === p.id;
                          const isChinaSelected = selectedRegionId === 'world:156';
                          const fill = getOverlayFill(fillById[p.id] || UNVISITED_FILL);
                          return (
                            <path
                              key={p.id}
                              d={p.pathD}
                              fill={fill}
                              stroke={
                                isSelected
                                  ? '#0F172A'
                                  : isChinaSelected
                                    ? '#334155'
                                    : isStreetCanvasVisible
                                      ? 'rgba(51, 65, 85, 0.5)'
                                      : '#7C93AA'
                              }
                              strokeWidth={isSelected ? 2 : isChinaSelected ? 0.95 : 0.7}
                              vectorEffect="non-scaling-stroke"
                              className="map-region-path"
                              onClick={(e) => handleRegionTap(p, e)}
                            />
                          );
                        })}
                      </g>
                    )}

                    {/* Layer 3: China Prefecture-Level Cities & Municipality/SAR Districts */}
                    {visibleCities.length > 0 && chinaVisibleInCopy && (
                      <g className="map-layer-china-cities">
                        {visibleCities.map((city) => {
                          const isSelected = selectedRegionId === city.id;
                          const ownFill = fillById[city.id];
                          const parentExplicit = city.props.parentId
                            ? mapMarks[city.props.parentId]?.status
                            : undefined;
                          const fill = getOverlayFill(ownFill || getSoftParentTint(parentExplicit));
                          return (
                            <path
                              key={city.id}
                              d={city.pathD}
                              fill={fill}
                              stroke={isSelected ? '#0F172A' : isStreetCanvasVisible ? 'rgba(51, 65, 85, 0.52)' : '#64748B'}
                              strokeWidth={isSelected ? 2 : 0.65}
                              vectorEffect="non-scaling-stroke"
                              className="map-region-path"
                              onClick={(e) => handleRegionTap(city, e)}
                            />
                          );
                        })}
                      </g>
                    )}

                    {/* Layer 3b: Display-only Sub-region Borders (Mainland prefecture cities, Taiwan counties/cities, JP/KR/KP/VN admin-1) */}
                    {selectedCityCounties.length > 0 && (
                      <g className="map-layer-city-counties" pointerEvents="none">
                        {selectedCityCounties.map((county) => (
                          <path
                            key={`county-${county.id}`}
                            d={county.pathD}
                            fill="none"
                            stroke="rgba(15, 23, 42, 0.46)"
                            strokeWidth={0.75}
                            vectorEffect="non-scaling-stroke"
                          />
                        ))}
                      </g>
                    )}

                    {/* Crisp Province Outline Overlay when viewing all China cities */}
                    {showAllChinaCities && showChinaProvinces && chinaVisibleInCopy && (
                      <g className="map-layer-province-outlines" pointerEvents="none">
                        {bundle.provinces.map((p) => (
                          <path
                            key={`outline-${p.id}`}
                            d={p.pathD}
                            fill="none"
                            stroke="rgba(15, 23, 42, 0.42)"
                            strokeWidth={1.1}
                            vectorEffect="non-scaling-stroke"
                          />
                        ))}
                      </g>
                    )}

                    {/* Highlight ring for currently selected region rendered on top */}
                    {selectedRegion &&
                      !(selectedRegion.id === 'world:156' && showChinaProvinces) &&
                      !(
                        selectedRegion.props.level === 'country' &&
                        selectedRegion.props.code &&
                        selectedRegion.props.code === expandedCountryCode &&
                        expandedForeignFeatures.length > 0
                      ) && (
                        <path
                          d={selectedRegion.pathD}
                          fill="none"
                          stroke="#0F172A"
                          strokeWidth={2.2}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                      )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Crisp native-font small text labels overlaid in exact screen coordinates */}
        {visibleLabels.length > 0 && !(isStreetCanvasVisible && adminOverlayMode === 'hidden') && (
          <div className="map-labels-layer" aria-hidden="true">
            {visibleLabels.map((lbl) => (
              <span
                key={lbl.key}
                className={`map-region-label level-${lbl.level} ${lbl.isSelected ? 'selected' : ''}`}
                style={{
                  transform: `translate3d(${lbl.x}px, ${lbl.y}px, 0) translate(-50%, -50%)`,
                }}
              >
                {lbl.text}
              </span>
            ))}
          </div>
        )}

        {/* Clustered Heritage POI Markers Layer (60fps GPU-composited screen overlay) */}
        {showPois && visiblePoiClusters.length > 0 && (
          <div className="map-poi-layer" aria-label="文化遗产点位标记">
            {(() => {
              const showPoiPills = (streetEnabled && camera.k >= 42) || camera.k >= 120;
              const pillBoxes: Array<[number, number, number, number]> = [];
              return visiblePoiClusters.map((c) => {
                const allChecked = c.checkedCount > 0 && c.checkedCount === c.totalCount;
                const partialChecked = c.checkedCount > 0 && c.checkedCount < c.totalCount;
                const listMeta = LIST_META_MAP[c.primaryListId];
                const themeClass = listMeta ? `theme-${listMeta.theme}` : 'theme-cinnabar';
                const isSingleItem = c.totalCount === 1;
                const isVenueStack = c.isSingleSpot && c.totalCount > 1;
                const sizeClass =
                  c.totalCount >= 100
                    ? 'size-lg'
                    : c.totalCount >= 10
                      ? 'size-md'
                      : isSingleItem
                        ? 'size-dot'
                        : 'size-sm';

                let pillText: string | null = null;
                if (
                  showPoiPills &&
                  (isSingleItem || isVenueStack || c.totalCount <= 5) &&
                  pillBoxes.length < 30
                ) {
                  const rawLbl = c.label.length > 10 ? c.label.slice(0, 9) + '…' : c.label;
                  const estW = rawLbl.length * 10 + 14;
                  const bx0 = c.sx - estW / 2;
                  const by0 = c.sy + 10;
                  const bx1 = c.sx + estW / 2;
                  const by1 = c.sy + 28;
                  let collides = false;
                  for (const [ox0, oy0, ox1, oy1] of pillBoxes) {
                    if (bx0 < ox1 + 3 && bx1 > ox0 - 3 && by0 < oy1 + 2 && by1 > oy0 - 2) {
                      collides = true;
                      break;
                    }
                  }
                  if (!collides) {
                    pillBoxes.push([bx0, by0, bx1, by1]);
                    pillText = rawLbl;
                  }
                }

                return (
                  <button
                    key={c.key}
                    type="button"
                    className={`map-poi-pin ${sizeClass} ${themeClass} ${
                      allChecked ? 'all-checked' : partialChecked ? 'partial-checked' : ''
                    } ${isVenueStack ? 'venue-stack' : ''}`}
                    style={{
                      transform: `translate3d(${c.sx}px, ${c.sy}px, 0) translate(-50%, -50%)`,
                    }}
                    title={
                      isSingleItem
                        ? c.label
                        : `${c.label}（${c.totalCount} 项，已打 ${c.checkedCount}）`
                    }
                    aria-label={
                      isSingleItem
                        ? c.label
                        : `${c.label}，共 ${c.totalCount} 项名录`
                    }
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => handlePoiClusterTap(c, e)}
                  >
                    {isSingleItem ? (
                      <span className="map-poi-dot-core" />
                    ) : (
                      <span className="map-poi-count">
                        {c.totalCount > 999 ? '999+' : c.totalCount}
                      </span>
                    )}
                    {pillText && (
                      <span className={`map-poi-street-pill ${allChecked ? 'checked' : ''}`}>
                        {pillText}
                      </span>
                    )}
                  </button>
                );
              });
            })()}
          </div>
        )}

        {/* Pulsing Focused Heritage Item Callout */}
        {focusedPinPositions.length > 0 && focusedItemPin && (
          <div className="map-poi-focus-layer" aria-hidden="true">
            {focusedPinPositions.map((p) => (
              <div
                key={p.key}
                className="map-poi-focus-callout"
                style={{
                  transform: `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -100%)`,
                }}
              >
                <span className="map-poi-focus-pill">{focusedItemPin.name}</span>
                <span className="map-poi-focus-pulse" />
              </div>
            ))}
          </div>
        )}

        {/* User GPS Location Pulsing Blue Dot */}
        {userDotPositions.length > 0 && (
          <div className="map-gps-layer" aria-hidden="true">
            {userDotPositions.map((p) => (
              <div
                key={p.key}
                className="map-gps-dot"
                style={{
                  transform: `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`,
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bottom Interactive Region Sheet */}
      {bundle && selectedRegion && (
        <RegionBottomSheet
          bundle={bundle}
          admin1Store={admin1Store}
          region={selectedRegion}
          mapMarks={mapMarks}
          heritageItems={dedupedRegionHeritageItems}
          checkins={checkins}
          onOpenHeritageList={() => setHeritageModalOpen(true)}
          showChinaProvinces={showChinaProvinces}
          onToggleChinaProvinces={() => {
            setShowChinaProvinces((prev) => {
              const next = !prev;
              if (!next) {
                setExpandedProvinceId(null);
                setShowAllChinaCities(false);
              }
              return next;
            });
          }}
          expandedProvinceId={expandedProvinceId}
          onToggleExpandProvince={handleToggleExpandProvince}
          expandedCountryCode={expandedCountryCode}
          onToggleExpandCountry={handleToggleExpandCountry}
          onSelectRegionById={handleSelectRegionById}
          onSetMark={handleSetMark}
          onResetWorld={handleResetWorld}
          onClose={() => setSelectedRegionId(null)}
        />
      )}

      {/* Region Heritage Checklist Drawer */}
      <RegionHeritageModal
        open={heritageModalOpen}
        region={selectedRegion}
        items={selectedRegionHeritageItems}
        supersededIds={supersededShengbaoIds}
        checkins={checkins}
        weiboLinksByItemId={weiboLinksByItemId}
        onToggleCheckin={async (itemId) => {
          const wasChecked = Boolean(checkins[itemId]);
          await toggleCheckin(itemId);
          showToast(wasChecked ? '已取消该项打卡' : '已点亮打卡印记');
        }}
        onOpenItemDetail={openItemDetail}
        onClose={() => setHeritageModalOpen(false)}
      />

      {/* POI Spot / Same-Venue Drawer */}
      <PoiSpotModal
        cluster={activePoiCluster}
        checkins={checkins}
        weiboLinksByItemId={weiboLinksByItemId}
        onToggleCheckin={async (itemId) => {
          const wasChecked = Boolean(checkins[itemId]);
          await toggleCheckin(itemId);
          showToast(wasChecked ? '已取消该项打卡' : '已点亮打卡印记');
        }}
        onOpenItemDetail={openItemDetail}
        onClose={() => setActivePoiCluster(null)}
      />

      {/* Nearby Heritage Discovery Modal */}
      <NearbyHeritageModal
        open={nearbyOpen}
        allItems={allItems}
        supersededIds={supersededShengbaoIds}
        checkins={checkins}
        weiboLinksByItemId={weiboLinksByItemId}
        userLocation={userLocation}
        mapCenter={currentMapCenter}
        locating={locatingGps}
        locateError={locateError}
        onRequestGps={handleRequestGps}
        onLocateItem={handleLocateHeritageItem}
        onToggleCheckin={async (itemId) => {
          const wasChecked = Boolean(checkins[itemId]);
          await toggleCheckin(itemId);
          showToast(wasChecked ? '已取消该项打卡' : '已点亮打卡印记');
        }}
        onOpenItemDetail={openItemDetail}
        onClose={() => setNearbyOpen(false)}
      />

      {/* Search Modal */}
      <MapSearchModal
        open={searchOpen}
        bundle={bundle}
        admin1Store={admin1Store}
        mapMarks={mapMarks}
        onSelectById={(id) => handleSelectRegionById(id, true)}
        onClose={() => setSearchOpen(false)}
      />

      {/* Footprint Stats Modal */}
      <MapStatsModal
        open={statsOpen}
        bundle={bundle}
        admin1Store={admin1Store}
        mapMarks={mapMarks}
        onSelectById={(id) => handleSelectRegionById(id, true)}
        onClose={() => setStatsOpen(false)}
      />
    </div>
  );
};
