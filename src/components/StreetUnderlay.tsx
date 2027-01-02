import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe2, KeyRound } from 'lucide-react';
import { invertMapPoint, MAP_H, MAP_LEFT, WORLD_PERIOD } from '../data/mapLoader';
import { setTencentMapKey, type StreetMapProvider } from '../lib/mapSettings';
import { loadTencentMapGL, type TMapMapInstance, type TMapNamespace } from '../lib/tencentMapLoader';

export type TencentBaseStyle = 'clean' | 'full' | 'satellite';
export type OverseasTileStyle = 'carto' | 'osm';

interface StreetUnderlayProps {
  provider: StreetMapProvider;
  tencentKey: string;
  tencentStyle: TencentBaseStyle;
  overseasStyle: OverseasTileStyle;
  camera: { x: number; y: number; k: number };
  vpSize: { width: number; height: number };
  visibleCopies: number[];
  onSwitchProvider: (next: StreetMapProvider) => void;
  onOpenSettings: () => void;
  showToast: (msg: string) => void;
}

const MERCATOR_TOP_Y = MAP_H * 0.6 - WORLD_PERIOD / 2;

/**
 * Pure Web Mercator slippy tile underlay (Carto Voyager / OpenStreetMap) that locks
 * 1:1 to MapTab's exact SVG camera coordinates & infinite horizontal wrap with zero lag.
 */
const SlippyTileUnderlay: React.FC<{
  styleMode: OverseasTileStyle;
  camera: { x: number; y: number; k: number };
  vpSize: { width: number; height: number };
  visibleCopies: number[];
}> = ({ styleMode, camera, vpSize, visibleCopies }) => {
  const { x: tx, y: ty, k } = camera;
  const vw = vpSize.width;
  const vh = vpSize.height;

  const tiles = useMemo(() => {
    const worldPx = WORLD_PERIOD * k;
    const rawZoom = Math.log2(worldPx / 256);
    const z = Math.max(2, Math.min(18, Math.round(rawZoom)));
    const n = 1 << z;
    const tileMapSize = WORLD_PERIOD / n;
    const tileScreenSize = tileMapSize * k;

    if (tileScreenSize <= 8 || vw <= 0 || vh <= 0) return [];

    // Visible y-range in tile indices
    const mapY0 = (0 - ty) / k;
    const mapY1 = (vh - ty) / k;
    const tyMin = Math.max(0, Math.floor((mapY0 - MERCATOR_TOP_Y) / tileMapSize));
    const tyMax = Math.min(n - 1, Math.floor((mapY1 - MERCATOR_TOP_Y) / tileMapSize));

    const out: Array<{
      key: string;
      url: string;
      left: number;
      top: number;
      size: number;
    }> = [];

    const subs = styleMode === 'carto' ? ['a', 'b', 'c', 'd'] : ['a', 'b', 'c'];

    for (const copy of visibleCopies) {
      const copyOffsetX = copy * WORLD_PERIOD;
      const mapX0 = (0 - tx) / k - copyOffsetX;
      const mapX1 = (vw - tx) / k - copyOffsetX;
      const txMin = Math.max(0, Math.floor((mapX0 - MAP_LEFT) / tileMapSize));
      const txMax = Math.min(n - 1, Math.floor((mapX1 - MAP_LEFT) / tileMapSize));

      for (let tileY = tyMin; tileY <= tyMax; tileY++) {
        const top = (MERCATOR_TOP_Y + tileY * tileMapSize) * k + ty;
        for (let tileX = txMin; tileX <= txMax; tileX++) {
          const left = (MAP_LEFT + tileX * tileMapSize + copyOffsetX) * k + tx;
          const sub = subs[(tileX + tileY) % subs.length];
          const url =
            styleMode === 'carto'
              ? `https://${sub}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${tileX}/${tileY}@2x.png`
              : `https://tile.openstreetmap.org/${z}/${tileX}/${tileY}.png`;
          out.push({
            key: `${styleMode}_${z}_${tileX}_${tileY}@${copy}`,
            url,
            left,
            top,
            size: tileScreenSize + 0.6, // +0.6px bleed prevents hairline subpixel tile seams
          });
        }
      }
    }

    return out;
  }, [styleMode, tx, ty, k, vw, vh, visibleCopies]);

  return (
    <div className="street-tile-underlay" aria-hidden="true">
      {tiles.map((t) => (
        <img
          key={t.key}
          src={t.url}
          alt=""
          draggable={false}
          decoding="async"
          className="street-tile-img"
          style={{
            transform: `translate3d(${t.left}px, ${t.top}px, 0)`,
            width: t.size,
            height: t.size,
          }}
        />
      ))}
    </div>
  );
};

/**
 * Pixel-synchronized Tencent Map GL underlay rendered directly underneath the semi-transparent
 * SVG administrative overlay. Auto-calibrates tileBasePx (256 vs 512) from getBounds() so
 * center coordinates and scale lock 1:1 with China GCJ-02 administrative polygons.
 */
const TencentMapUnderlay: React.FC<{
  tencentKey: string;
  styleMode: TencentBaseStyle;
  camera: { x: number; y: number; k: number };
  vpSize: { width: number; height: number };
  onSwitchOverseas: () => void;
  onOpenSettings: () => void;
}> = ({ tencentKey, styleMode, camera, vpSize, onSwitchOverseas, onOpenSettings }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<TMapMapInstance | null>(null);
  const nsRef = useRef<TMapNamespace | null>(null);
  const tileBasePxRef = useRef<number>(256);
  const calibratedRef = useRef<boolean>(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cameraRef = useRef(camera);
  const vpRef = useRef(vpSize);
  cameraRef.current = camera;
  vpRef.current = vpSize;

  const computeCenterAndZoom = (cam: { x: number; y: number; k: number }, vp: { width: number; height: number }) => {
    const mapCx = (vp.width / 2 - cam.x) / cam.k;
    const mapCy = (vp.height / 2 - cam.y) / cam.k;
    // Note: China polygons in china-cities.topo.json are already in GCJ-02, so invertMapPoint
    // directly yields exact GCJ-02 [lat, lng] matching Tencent Map GL with zero offset!
    const inv = invertMapPoint(mapCx, mapCy) || [39.9087, 116.3975];
    const lat = Math.max(-80, Math.min(80, inv[0]));
    const lng = inv[1];
    const exactZoom = Math.log2((WORLD_PERIOD * cam.k) / tileBasePxRef.current);
    return { lat, lng, zoom: exactZoom };
  };

  // Initialize Tencent Map GL instance (non-interactive; MapTab owns all gestures)
  useEffect(() => {
    if (!tencentKey || !containerRef.current) return;

    let disposed = false;
    calibratedRef.current = false;
    setLoading(true);
    setError(null);

    loadTencentMapGL(tencentKey)
      .then((TMap) => {
        if (disposed || !containerRef.current) return;
        nsRef.current = TMap;

        const init = computeCenterAndZoom(cameraRef.current, vpRef.current);
        const initZoom = Math.max(3, Math.min(18, init.zoom));

        const map = new TMap.Map(containerRef.current, {
          center: new TMap.LatLng(init.lat, init.lng),
          zoom: initZoom,
          pitch: 0,
          rotation: 0,
          viewMode: '2D',
          showControl: false,
          draggable: false,
          scrollable: false,
          doubleClickZoom: false,
          pitchable: false,
          rotatable: false,
          baseMap: {
            type: 'vector',
            features: ['base', 'label'],
          },
        });
        mapRef.current = map;

        const calibrateOnce = () => {
          if (disposed || calibratedRef.current) return;
          try {
            const b = map.getBounds();
            const vw = vpRef.current.width;
            if (!b || vw <= 0) return;
            let dlng = b.getNorthEast().getLng() - b.getSouthWest().getLng();
            if (dlng <= 0) dlng += 360;
            const z = map.getZoom();
            if (dlng > 0.0001 && dlng < 350 && Number.isFinite(z)) {
              const measuredWorldPx = vw * (360 / dlng);
              const rawBase = measuredWorldPx / Math.pow(2, z);
              // Snap to standard 256 or 512 Mercator tile base (or keep exact if custom DPR)
              if (Math.abs(rawBase - 256) < 30) tileBasePxRef.current = 256;
              else if (Math.abs(rawBase - 512) < 60) tileBasePxRef.current = 512;
              else if (rawBase > 100 && rawBase < 1200) tileBasePxRef.current = rawBase;
              calibratedRef.current = true;

              // Immediately re-sync to exact calibrated zoom
              const synced = computeCenterAndZoom(cameraRef.current, vpRef.current);
              map.setCenter(new TMap.LatLng(synced.lat, synced.lng));
              map.setZoom(Math.max(3, Math.min(20, synced.zoom)));
            }
          } catch {
            // retry on next tilesloaded
          }
        };

        map.on('tilesloaded', () => {
          calibrateOnce();
          if (!disposed) setLoading(false);
        });
        map.on('idle', calibrateOnce);

        // Fallback clear loading & calibrate shortly after init
        window.setTimeout(() => {
          if (!disposed) {
            calibrateOnce();
            setLoading(false);
          }
        }, 600);
      })
      .catch((err) => {
        if (disposed) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : '加载腾讯地图失败');
      });

    return () => {
      disposed = true;
      try {
        mapRef.current?.destroy();
      } catch {
        // ignore
      }
      mapRef.current = null;
    };
  }, [tencentKey]);

  // Apply Tencent style changes (clean / full / satellite)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      if (styleMode === 'clean') {
        map.setBaseMap({ type: 'vector', features: ['base', 'label'] });
      } else if (styleMode === 'full') {
        map.setBaseMap({ type: 'vector', features: ['base', 'building2d', 'point', 'label'] });
      } else {
        map.setBaseMap({ type: 'satellite' });
      }
    } catch {
      // ignore
    }
  }, [styleMode]);

  // Sync camera every frame smoothly with exact center + zoom
  useEffect(() => {
    const map = mapRef.current;
    const TMap = nsRef.current;
    if (!map || !TMap || vpSize.width <= 0 || vpSize.height <= 0) return;

    const { lat, lng, zoom } = computeCenterAndZoom(camera, vpSize);
    if (zoom < 3) return;
    try {
      map.setCenter(new TMap.LatLng(lat, lng));
      map.setZoom(Math.max(3, Math.min(20, zoom)));
    } catch {
      // ignore transient resize errors
    }
  }, [camera, vpSize]);

  // Fade out Tencent canvas cleanly when zoomed out past its minimum zoom (z < 3.05)
  const rawZoom = Math.log2((WORLD_PERIOD * camera.k) / tileBasePxRef.current);
  const belowMinZoom = rawZoom < 3.05;

  return (
    <>
      <div
        ref={containerRef}
        className="street-tencent-underlay"
        style={{ opacity: belowMinZoom ? 0 : 1 }}
        aria-hidden="true"
      />
      {loading && !error && !belowMinZoom && (
        <div className="street-status-banner">正在加载腾讯高清街道底图…</div>
      )}
      {error && (
        <div className="street-error-card">
          <div className="street-error-title">腾讯底图加载失败</div>
          <p>{error}</p>
          <div className="street-error-actions">
            <button type="button" className="primary-cta" onClick={onOpenSettings}>
              检查 Key
            </button>
            <button type="button" className="secondary-cta" onClick={onSwitchOverseas}>
              切海外底图
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const StreetUnderlay: React.FC<StreetUnderlayProps> = ({
  provider,
  tencentKey,
  tencentStyle,
  overseasStyle,
  camera,
  vpSize,
  visibleCopies,
  onSwitchProvider,
  onOpenSettings,
  showToast,
}) => {
  const [inlineKey, setInlineKey] = useState('');

  const handleSaveInlineKey = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = setTencentMapKey(inlineKey);
    if (!cleaned) {
      showToast('请先粘贴你的腾讯位置服务 Key');
      return;
    }
    setInlineKey('');
    showToast('已保存腾讯地图 Key（仅存本机）');
  };

  if (provider === 'tencent') {
    if (!tencentKey) {
      return (
        <div className="street-inline-key-float" role="dialog" aria-label="配置腾讯地图 Key">
          <div className="street-inline-key-head">
            <KeyRound size={15} color="var(--cinnabar)" />
            <span>粘贴腾讯地图 Key 开启国内街道融合底图</span>
          </div>
          <form onSubmit={handleSaveInlineKey} className="street-inline-key-row">
            <input
              type="text"
              className="weibo-input"
              style={{ flex: 1, fontFamily: 'monospace', fontSize: 12.5, padding: '7px 10px' }}
              placeholder="粘贴 Key（仅存本机，不上传）"
              value={inlineKey}
              onChange={(e) => setInlineKey(e.target.value)}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button
              type="submit"
              className="primary-cta"
              style={{ padding: '7px 13px', fontSize: 12.5, flexShrink: 0 }}
            >
              启用
            </button>
          </form>
          <button
            type="button"
            className="street-inline-overseas-link"
            onClick={() => onSwitchProvider('overseas')}
          >
            <Globe2 size={12} />
            或先切换至海外免 Key 街道底图（Carto / OSM）
          </button>
        </div>
      );
    }

    return (
      <TencentMapUnderlay
        tencentKey={tencentKey}
        styleMode={tencentStyle}
        camera={camera}
        vpSize={vpSize}
        onSwitchOverseas={() => onSwitchProvider('overseas')}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  return (
    <SlippyTileUnderlay
      styleMode={overseasStyle}
      camera={camera}
      vpSize={vpSize}
      visibleCopies={visibleCopies}
    />
  );
};
