import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Globe2,
  HardDrive,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { loadMapBundle, MAP_H, MAP_W, type MapBundle, type MapRegionFeature } from '../data/mapLoader';
import type { MapMarkStatus } from '../types/heritage';
import {
  getEffectiveStatus,
  MapSearchModal,
  MapStatsModal,
  RegionBottomSheet,
  STATUS_CONFIG,
} from './MapModals';

interface CameraState {
  x: number;
  y: number;
  k: number;
}

const UNVISITED_FILL = '#F8FAFC';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const MapTab: React.FC = () => {
  const { mapMarks, setMapMark, setSettingsOpen, showToast } = useApp();

  const [bundle, setBundle] = useState<MapBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [showChinaProvinces, setShowChinaProvinces] = useState(true);
  const [expandedProvinceId, setExpandedProvinceId] = useState<string | null>(null);
  const [showAllChinaCities, setShowAllChinaCities] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);

  // Viewport measurement & camera transform
  const viewportRef = useRef<HTMLDivElement>(null);
  const [vpSize, setVpSize] = useState({ width: 390, height: 680 });
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, k: 0.45 });
  const cameraRef = useRef<CameraState>(camera);
  cameraRef.current = camera;
  const [isAnimating, setIsAnimating] = useState(false);
  const hasInitializedCamera = useRef(false);

  // Multi-touch / pointer gesture tracking
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    startCam: CameraState;
    startCenter: { x: number; y: number };
    startDist: number;
    moved: number;
    wasPinch: boolean;
  } | null>(null);

  // Load TopoJSON map bundle once
  useEffect(() => {
    let cancelled = false;
    loadMapBundle()
      .then((loaded) => {
        if (cancelled) return;
        setBundle(loaded);
        setLoading(false);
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
    () => Math.max(0.24, Math.min(vpSize.width / MAP_W, vpSize.height / MAP_H) * 0.85),
    [vpSize]
  );
  const maxScale = useMemo(() => Math.max(26, (vpSize.width / MAP_W) * 58), [vpSize]);

  const computeWorldCamera = useCallback(
    (vw: number, vh: number): CameraState => {
      // Fit the entire world horizontally so user sees the full world map immediately
      const fitW = (vw * 0.98) / MAP_W;
      const fitH = ((vh - 110) * 0.94) / 560;
      const k = Math.max(fitW, Math.min(fitH, fitW * 1.15));
      const x = (vw - MAP_W * k) / 2;
      const y = (vh - MAP_H * k) / 2 + 10;
      return { x, y, k };
    },
    []
  );

  // Set initial world view once viewport is measured
  useEffect(() => {
    if (hasInitializedCamera.current || vpSize.width <= 0) return;
    hasInitializedCamera.current = true;
    setCamera(computeWorldCamera(vpSize.width, vpSize.height));
  }, [vpSize, computeWorldCamera]);

  const flyToBounds = useCallback(
    (bounds: [[number, number], [number, number]], hasBottomSheet = true) => {
      const vw = vpSize.width;
      const vh = vpSize.height;
      const topInset = 64;
      const bottomInset = hasBottomSheet ? 225 : 24;
      const padX = 28;
      const padY = 24;
      const availW = Math.max(120, vw - padX * 2);
      const availH = Math.max(140, vh - topInset - bottomInset - padY * 2);

      const bw = Math.max(bounds[1][0] - bounds[0][0], 5);
      const bh = Math.max(bounds[1][1] - bounds[0][1], 5);
      const targetK = clamp(Math.min(availW / bw, availH / bh), minScale, maxScale);
      const cx = (bounds[0][0] + bounds[1][0]) / 2;
      const cy = (bounds[0][1] + bounds[1][1]) / 2;
      const targetX = vw / 2 - cx * targetK;
      const targetY = topInset + (vh - topInset - bottomInset) / 2 - cy * targetK;

      setIsAnimating(true);
      setCamera({ x: targetX, y: targetY, k: targetK });
    },
    [vpSize, minScale, maxScale]
  );

  const handleResetWorld = useCallback(() => {
    setIsAnimating(true);
    setSelectedRegionId(null);
    setExpandedProvinceId(null);
    setCamera(computeWorldCamera(vpSize.width, vpSize.height));
  }, [vpSize, computeWorldCamera]);

  const handleFocusChina = useCallback(() => {
    if (!bundle) return;
    setShowChinaProvinces(true);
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
        // Automatically expand this province's cities/districts when selected so user can immediately tap cities/districts
        if ((region.props.childCount || 0) > 0) {
          setExpandedProvinceId(region.id);
        } else {
          setExpandedProvinceId(null);
        }
      } else if (region.props.level === 'city' || region.props.level === 'district') {
        setShowChinaProvinces(true);
        if (region.props.parentId) {
          setExpandedProvinceId(region.props.parentId);
        }
      } else if (region.id !== 'world:156') {
        setExpandedProvinceId(null);
      }

      if (shouldFly) {
        flyToBounds(region.bounds, true);
      }
    },
    [flyToBounds]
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

  const handleSetMark = useCallback(
    async (regionId: string, status: MapMarkStatus | null) => {
      await setMapMark(regionId, status);
      const name = bundle?.regionsById[regionId]?.props.name || '';
      if (status) {
        showToast(`${name} · 已标记为「${STATUS_CONFIG[status].label}」`);
      } else {
        showToast(`${name} · 已取消标记`);
      }
    },
    [bundle, setMapMark, showToast]
  );

  // Zoom button helper (zoom around screen center)
  const handleZoomStep = useCallback(
    (factor: number) => {
      const cur = cameraRef.current;
      const sx = vpSize.width / 2;
      const sy = (vpSize.height - (selectedRegionId ? 180 : 0)) / 2;
      const nextK = clamp(cur.k * factor, minScale, maxScale);
      const nextX = sx - ((sx - cur.x) / cur.k) * nextK;
      const nextY = sy - ((sy - cur.y) / cur.k) * nextK;
      setIsAnimating(true);
      setCamera({ x: nextX, y: nextY, k: nextK });
    },
    [vpSize, selectedRegionId, minScale, maxScale]
  );

  // Pointer & pinch-zoom handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;

    setIsAnimating(false);
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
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

    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    pointersRef.current.set(e.pointerId, pt);

    const pts = Array.from(pointersRef.current.values());
    const g = gestureRef.current;

    if (pts.length === 1 && !g.wasPinch) {
      const dx = pts[0].x - g.startCenter.x;
      const dy = pts[0].y - g.startCenter.y;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      if (g.moved > 3) {
        setCamera({
          x: g.startCam.x + dx,
          y: g.startCam.y + dy,
          k: g.startCam.k,
        });
      }
    } else if (pts.length >= 2) {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const scaleFactor = dist / g.startDist;
      const nextK = clamp(g.startCam.k * scaleFactor, minScale, maxScale);
      // Anchor zoom to the midpoint between the two fingers
      const mapX = (g.startCenter.x - g.startCam.x) / g.startCam.k;
      const mapY = (g.startCenter.y - g.startCam.y) / g.startCam.k;
      const nextX = cx - mapX * nextK;
      const nextY = cy - mapY * nextK;
      setCamera({ x: nextX, y: nextY, k: nextK });
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      // Transition cleanly from 2-finger pinch back to 1-finger pan
      gestureRef.current = {
        startCam: cameraRef.current,
        startCenter: pts[0],
        startDist: 0,
        moved: 99,
        wasPinch: false,
      };
    } else if (pts.length === 0) {
      // Reset after click event has a chance to inspect moved distance
      setTimeout(() => {
        if (pointersRef.current.size === 0) {
          gestureRef.current = null;
        }
      }, 30);
    }
  };

  // Mouse wheel zoom (non-passive listener so we can preventDefault)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cur = cameraRef.current;
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      const nextK = clamp(cur.k * factor, minScale, maxScale);
      const nextX = sx - ((sx - cur.x) / cur.k) * nextK;
      const nextY = sy - ((sy - cur.y) / cur.k) * nextK;
      setIsAnimating(false);
      setCamera({ x: nextX, y: nextY, k: nextK });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [minScale, maxScale]);

  const handleRegionTap = useCallback(
    (region: MapRegionFeature, e: React.MouseEvent) => {
      e.stopPropagation();
      // Ignore tap if user was panning or pinching
      if (gestureRef.current && gestureRef.current.moved > 7) return;

      // Smart zoom-in when tapping a Chinese province from zoomed-out world view
      const shouldZoomIn =
        region.props.level === 'province' && cameraRef.current.k < 2.2;
      handleSelectRegion(region, shouldZoomIn);
    },
    [handleSelectRegion]
  );

  // Compute fill colors once per mapMarks change
  const fillById = useMemo(() => {
    const map: Record<string, string> = {};
    if (!bundle) return map;

    for (const r of bundle.allRegions) {
      const eff = getEffectiveStatus(r.id, bundle, mapMarks);
      if (eff.status) {
        map[r.id] = STATUS_CONFIG[eff.status].color;
      }
    }
    return map;
  }, [bundle, mapMarks]);

  // Visible China cities/districts: either ALL 475 (when 地市视图 is toggled) or the expanded province's children
  const visibleCities = useMemo(() => {
    if (!bundle) return [];
    if (showAllChinaCities) return bundle.cities;
    if (expandedProvinceId) return bundle.citiesByProvinceId[expandedProvinceId] || [];
    return [];
  }, [bundle, showAllChinaCities, expandedProvinceId]);

  const selectedRegion = useMemo(
    () => (bundle && selectedRegionId ? bundle.regionsById[selectedRegionId] || null : null),
    [bundle, selectedRegionId]
  );

  // Quick badge counter for top bar
  const visitedSummary = useMemo(() => {
    if (!bundle) return { countries: 0, provinces: 0, cities: 0 };
    let countries = 0;
    let provinces = 0;
    let cities = 0;
    for (const c of bundle.countries) {
      const s = getEffectiveStatus(c.id, bundle, mapMarks).status;
      if (s === 'been' || s === 'lived') countries++;
    }
    for (const p of bundle.provinces) {
      const s = getEffectiveStatus(p.id, bundle, mapMarks).status;
      if (s === 'been' || s === 'lived') provinces++;
    }
    for (const ct of bundle.cities) {
      const s = mapMarks[ct.id]?.status;
      if (s === 'been' || s === 'lived') cities++;
    }
    return { countries, provinces, cities };
  }, [bundle, mapMarks]);

  return (
    <div className="map-tab-root">
      {/* Floating dark translucent top toolbar (Countries Been inspired) */}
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
            title="搜索国家/省市/区县"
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
              if (cameraRef.current.k < 1.8) {
                flyToBounds(bundle.chinaBounds, Boolean(selectedRegionId));
              }
            }
          }}
        >
          <Layers size={13} />
          <span>{showAllChinaCities ? '地市层:开' : '全国地市'}</span>
        </button>
      </div>

      {/* Floating zoom controls */}
      <div className={`map-zoom-controls ${selectedRegion ? 'with-sheet' : ''}`}>
        <button
          id="map-zoom-in-btn"
          type="button"
          className="map-zoom-btn"
          aria-label="放大地图"
          onClick={() => handleZoomStep(1.65)}
        >
          <Plus size={17} />
        </button>
        <button
          id="map-zoom-out-btn"
          type="button"
          className="map-zoom-btn"
          aria-label="缩小地图"
          onClick={() => handleZoomStep(1 / 1.65)}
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
          <span className="map-legend-tip">点任意国家或省市打卡</span>
        </div>
      )}

      {/* Interactive SVG Map Viewport */}
      <div
        ref={viewportRef}
        id="map-canvas-viewport"
        className="map-viewport"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onClick={() => {
          if (gestureRef.current && gestureRef.current.moved > 7) return;
          setSelectedRegionId(null);
        }}
      >
        {loading && (
          <div className="map-loading-overlay">
            <div className="map-loading-card">正在载入离线世界与中国省市矢量地图…</div>
          </div>
        )}

        {error && (
          <div className="map-loading-overlay">
            <div className="map-loading-card">{error}</div>
          </div>
        )}

        {bundle && (
          <svg
            className="map-svg"
            width={vpSize.width}
            height={vpSize.height}
            role="img"
            aria-label="世界与中国省市县政治区划打卡地图"
          >
            <g
              className={isAnimating ? 'map-camera-group animating' : 'map-camera-group'}
              style={{
                transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.k})`,
              }}
            >
              {/* Layer 1: World Countries */}
              <g className="map-layer-world">
                {bundle.countries.map((c) => {
                  // When China's 34 official provinces are shown, avoid double-border overlap from Natural Earth China
                  if (c.id === 'world:156' && showChinaProvinces) return null;
                  const isSelected = selectedRegionId === c.id;
                  const fill = fillById[c.id] || UNVISITED_FILL;
                  return (
                    <path
                      key={c.id}
                      d={c.pathD}
                      fill={fill}
                      stroke={isSelected ? '#0F172A' : '#8BA4BC'}
                      strokeWidth={isSelected ? 1.8 : 0.65}
                      vectorEffect="non-scaling-stroke"
                      className="map-region-path"
                      onClick={(e) => handleRegionTap(c, e)}
                    />
                  );
                })}
              </g>

              {/* Layer 2: China 34 Provinces (overlaid directly on World Map) */}
              {showChinaProvinces && (
                <g className="map-layer-china-provinces">
                  {bundle.provinces.map((p) => {
                    const isSelected = selectedRegionId === p.id;
                    const isExpanded = expandedProvinceId === p.id;
                    const isChinaSelected = selectedRegionId === 'world:156';
                    const fill = fillById[p.id] || UNVISITED_FILL;
                    return (
                      <path
                        key={p.id}
                        d={p.pathD}
                        fill={fill}
                        stroke={
                          isSelected
                            ? '#0F172A'
                            : isExpanded
                              ? '#1E293B'
                              : isChinaSelected
                                ? '#334155'
                                : '#7C93AA'
                        }
                        strokeWidth={isSelected ? 2 : isExpanded ? 1.5 : isChinaSelected ? 0.95 : 0.7}
                        vectorEffect="non-scaling-stroke"
                        className="map-region-path"
                        onClick={(e) => handleRegionTap(p, e)}
                      />
                    );
                  })}
                </g>
              )}

              {/* Layer 3: China Prefecture-Level Cities & Municipality Districts */}
              {visibleCities.length > 0 && (
                <g className="map-layer-china-cities">
                  {visibleCities.map((city) => {
                    const isSelected = selectedRegionId === city.id;
                    const ownFill = fillById[city.id];
                    const parentExplicit = city.props.parentId
                      ? mapMarks[city.props.parentId]?.status
                      : undefined;
                    const parentSoftTint =
                      parentExplicit === 'been'
                        ? '#CFE8BE'
                        : parentExplicit === 'lived'
                          ? '#FADAB8'
                          : parentExplicit === 'want'
                            ? '#E3CEEE'
                            : '#FFFFFF';
                    const fill = ownFill || parentSoftTint;
                    return (
                      <path
                        key={city.id}
                        d={city.pathD}
                        fill={fill}
                        stroke={isSelected ? '#0F172A' : '#64748B'}
                        strokeWidth={isSelected ? 2 : 0.65}
                        vectorEffect="non-scaling-stroke"
                        className="map-region-path"
                        onClick={(e) => handleRegionTap(city, e)}
                      />
                    );
                  })}
                </g>
              )}

              {/* Crisp Province Outline Overlay when viewing all cities so provinces remain easy to read */}
              {showAllChinaCities && showChinaProvinces && (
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
              {selectedRegion && !(selectedRegion.id === 'world:156' && showChinaProvinces) && (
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
          </svg>
        )}
      </div>

      {/* Bottom Interactive Region Sheet */}
      {bundle && selectedRegion && (
        <RegionBottomSheet
          bundle={bundle}
          region={selectedRegion}
          mapMarks={mapMarks}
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
          onSelectRegion={(r, fly) => handleSelectRegion(r, fly)}
          onSetMark={handleSetMark}
          onResetWorld={handleResetWorld}
          onClose={() => setSelectedRegionId(null)}
        />
      )}

      {/* Search Modal */}
      <MapSearchModal
        open={searchOpen}
        bundle={bundle}
        mapMarks={mapMarks}
        onSelect={(region) => handleSelectRegion(region, true)}
        onClose={() => setSearchOpen(false)}
      />

      {/* Footprint Stats Modal */}
      <MapStatsModal
        open={statsOpen}
        bundle={bundle}
        mapMarks={mapMarks}
        onSelect={(region) => handleSelectRegion(region, true)}
        onClose={() => setStatsOpen(false)}
      />
    </div>
  );
};
