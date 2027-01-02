import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  Compass,
  Crosshair,
  LocateFixed,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import { getCheckedStampChar, HERITAGE_LISTS, LIST_META_MAP } from '../data/listRegistry';
import {
  buildNavigationUrls,
  formatDistance,
  getPrecisionLabel,
  haversineKm,
} from '../lib/geo';
import type { RenderedPoiCluster } from '../lib/poiCluster';
import type { CheckinRecord, HeritageItem, WeiboLinkRecord } from '../types/heritage';
import { WeiboRowBadge } from './WeiboBadge';

// ============================================================
// 1. POI Spot / Same-Venue Drawer Modal
// ============================================================

interface PoiSpotModalProps {
  cluster: RenderedPoiCluster | null;
  checkins: Record<string, CheckinRecord>;
  weiboLinksByItemId: Record<string, WeiboLinkRecord[]>;
  onToggleCheckin: (itemId: string) => Promise<void>;
  onOpenItemDetail: (itemId: string) => void;
  onClose: () => void;
}

const POI_PAGE_SIZE = 50;

export const PoiSpotModal: React.FC<PoiSpotModalProps> = ({
  cluster,
  checkins,
  weiboLinksByItemId,
  onToggleCheckin,
  onOpenItemDetail,
  onClose,
}) => {
  const [listFilter, setListFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unchecked' | 'checked'>('all');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(POI_PAGE_SIZE);

  useEffect(() => {
    if (cluster) {
      setListFilter('all');
      setStatusFilter('all');
      setQuery('');
      setVisibleLimit(POI_PAGE_SIZE);
    }
  }, [cluster?.key]);

  const items = cluster?.items || [];

  const listCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const it of items) {
      map[it.listId] = (map[it.listId] || 0) + 1;
    }
    return map;
  }, [items]);

  const availableLists = useMemo(
    () => HERITAGE_LISTS.filter((m) => (listCounts[m.id] || 0) > 0),
    [listCounts]
  );

  const checkedTotal = useMemo(
    () => items.reduce((acc, it) => acc + (checkins[it.id] ? 1 : 0), 0),
    [items, checkins]
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (listFilter !== 'all' && item.listId !== listFilter) return false;
      const isChecked = Boolean(checkins[item.id]);
      if (statusFilter === 'checked' && !isChecked) return false;
      if (statusFilter === 'unchecked' && isChecked) return false;
      if (q && !item._haystack.includes(q)) return false;
      return true;
    });
  }, [items, listFilter, statusFilter, query, checkins]);

  if (!cluster) return null;

  const { amapUrl, appleMapsUrl } = buildNavigationUrls(
    cluster.lat,
    cluster.lng,
    cluster.label
  );
  const visibleSlice = filteredItems.slice(0, visibleLimit);

  return (
    <div
      id="map-poi-spot-modal"
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={cluster.label}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel map-heritage-modal-panel">
        <div className="sheet-header">
          <div className="map-heritage-modal-head">
            <span className="map-poi-modal-icon" aria-hidden="true">
              <MapPin size={18} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h2 className="sheet-title" style={{ wordBreak: 'break-word' }}>
                {cluster.label}
              </h2>
              <div className="map-heritage-modal-sub">
                共 {items.length} 项名录 · 已打卡 {checkedTotal} 项 ·{' '}
                {getPrecisionLabel(cluster.precision)}
              </div>
            </div>
          </div>

          <button
            id="map-poi-spot-close-btn"
            type="button"
            className="icon-btn"
            aria-label="关闭点位名录"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation quick bar + optional filter controls */}
        <div className="map-heritage-modal-controls">
          <div className="map-poi-nav-row">
            <span className="map-poi-coord-text">
              {cluster.lat.toFixed(4)}°N, {cluster.lng.toFixed(4)}°E
            </span>
            <div className="map-poi-nav-links">
              <a
                href={amapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="map-poi-nav-btn"
              >
                <Navigation size={12} />
                高德导航
              </a>
              <a
                href={appleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="map-poi-nav-btn"
              >
                <Navigation size={12} />
                Apple 地图
              </a>
            </div>
          </div>

          {availableLists.length > 1 && (
            <div className="map-stats-filters" style={{ marginTop: 8, marginBottom: 0 }}>
              <button
                type="button"
                className={`map-stats-filter-pill ${listFilter === 'all' ? 'active' : ''}`}
                onClick={() => {
                  setListFilter('all');
                  setVisibleLimit(POI_PAGE_SIZE);
                }}
              >
                全部 ({items.length})
              </button>
              {availableLists.map((meta) => (
                <button
                  key={meta.id}
                  type="button"
                  className={`map-stats-filter-pill ${listFilter === meta.id ? 'active' : ''}`}
                  onClick={() => {
                    setListFilter(meta.id);
                    setVisibleLimit(POI_PAGE_SIZE);
                  }}
                >
                  {meta.shortName} ({listCounts[meta.id]})
                </button>
              ))}
            </div>
          )}

          {items.length >= 6 && (
            <div className="map-heritage-search-row" style={{ marginTop: 8 }}>
              <div className="map-search-input-wrap" style={{ height: 34 }}>
                <Search size={14} className="map-search-icon" />
                <input
                  type="search"
                  className="map-search-input"
                  style={{ fontSize: 13 }}
                  placeholder="筛选该处文物或遗产名…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setVisibleLimit(POI_PAGE_SIZE);
                  }}
                />
                {query && (
                  <button
                    type="button"
                    className="map-search-clear"
                    aria-label="清空筛选"
                    onClick={() => setQuery('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="map-heritage-status-seg">
                {(
                  [
                    ['all', '全部'],
                    ['unchecked', '未打'],
                    ['checked', '已打'],
                  ] as const
                ).map(([st, label]) => (
                  <button
                    key={st}
                    type="button"
                    className={statusFilter === st ? 'active' : ''}
                    onClick={() => {
                      setStatusFilter(st);
                      setVisibleLimit(POI_PAGE_SIZE);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="sheet-body" style={{ paddingTop: 10 }}>
          {filteredItems.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 16px' }}>
              <BookMarked size={26} style={{ opacity: 0.35, marginBottom: 8 }} />
              <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
                没有符合筛选条件的名录条目
              </div>
            </div>
          ) : (
            <div className="heritage-list-stack">
              {visibleSlice.map((item) => {
                const isChecked = Boolean(checkins[item.id]);
                const listMeta = LIST_META_MAP[item.listId];
                const boundLinks = weiboLinksByItemId[item.id] || [];
                return (
                  <div key={item.id} className={`heritage-row ${isChecked ? 'checked' : ''}`}>
                    <button
                      type="button"
                      className={`checkin-stamp-btn ${isChecked ? 'checked' : ''}`}
                      aria-label={isChecked ? `取消打卡 ${item.name}` : `打卡 ${item.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleCheckin(item.id);
                      }}
                    >
                      <span className="stamp-char">
                        {isChecked ? getCheckedStampChar(item) : '○'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="heritage-row-body"
                      onClick={() => onOpenItemDetail(item.id)}
                    >
                      <div className="heritage-row-title-line">
                        <span className="heritage-row-name">{item.name}</span>
                      </div>
                      <div className="heritage-row-meta">
                        {listMeta && (
                          <span className={`map-heritage-mini-chip theme-${listMeta.theme}`}>
                            {listMeta.shortName}
                          </span>
                        )}
                        {item.location && <span className="meta-tag">{item.location}</span>}
                        {item.group2 && <span className="meta-tag">{item.group2}</span>}
                        {item.eraOrYear && <span>{item.eraOrYear}</span>}
                      </div>
                    </button>

                    <WeiboRowBadge
                      links={boundLinks}
                      onOpenMultiple={() => onOpenItemDetail(item.id)}
                    />
                  </div>
                );
              })}

              {visibleLimit < filteredItems.length && (
                <button
                  type="button"
                  className="load-more-btn"
                  onClick={() => setVisibleLimit((prev) => prev + POI_PAGE_SIZE)}
                >
                  展开更多（还剩 {filteredItems.length - visibleLimit} 项）
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================
// 2. Nearby Heritage Modal (iPhone GPS or Current Map Center)
// ============================================================

interface NearbyHeritageModalProps {
  open: boolean;
  allItems: HeritageItem[];
  supersededIds?: Set<string>;
  checkins: Record<string, CheckinRecord>;
  weiboLinksByItemId: Record<string, WeiboLinkRecord[]>;
  userLocation: { lat: number; lng: number } | null;
  mapCenter: { lat: number; lng: number };
  locating: boolean;
  locateError: string | null;
  onRequestGps: () => void;
  onLocateItem: (item: HeritageItem, point?: import('../types/heritage').HeritagePoint) => void;
  onToggleCheckin: (itemId: string) => Promise<void>;
  onOpenItemDetail: (itemId: string) => void;
  onClose: () => void;
}

const RADIUS_OPTIONS = [
  { label: '5 km', km: 5 },
  { label: '20 km', km: 20 },
  { label: '50 km', km: 50 },
  { label: '200 km', km: 200 },
  { label: '最近 100 项', km: Infinity },
] as const;

export const NearbyHeritageModal: React.FC<NearbyHeritageModalProps> = ({
  open,
  allItems,
  supersededIds,
  checkins,
  weiboLinksByItemId,
  userLocation,
  mapCenter,
  locating,
  locateError,
  onRequestGps,
  onLocateItem,
  onToggleCheckin,
  onOpenItemDetail,
  onClose,
}) => {
  const [anchorMode, setAnchorMode] = useState<'gps' | 'map'>(userLocation ? 'gps' : 'map');
  const [radiusKm, setRadiusKm] = useState<number>(20);
  const [listFilter, setListFilter] = useState<string>('all');
  const [uncheckedOnly, setUncheckedOnly] = useState(false);
  const [exactOnly, setExactOnly] = useState(true);
  const [visibleLimit, setVisibleLimit] = useState(50);

  // Auto-switch to GPS mode as soon as GPS succeeds
  useEffect(() => {
    if (userLocation) {
      setAnchorMode('gps');
    }
  }, [userLocation]);

  useEffect(() => {
    if (open) {
      setVisibleLimit(50);
    }
  }, [open, anchorMode, radiusKm, listFilter, uncheckedOnly, exactOnly]);

  const activeAnchor = anchorMode === 'gps' && userLocation ? userLocation : mapCenter;

  const nearbyRows = useMemo(() => {
    if (!open) return [];
    const results: Array<{
      item: HeritageItem;
      distKm: number;
      nearestPoint?: import('../types/heritage').HeritagePoint;
    }> = [];
    const { lat: aLat, lng: aLng } = activeAnchor;
    const dedupShengbao = listFilter === 'all' && Boolean(supersededIds && supersededIds.size > 0);

    // Fast degree pre-filter when radius is finite
    const latDegLimit = Number.isFinite(radiusKm) ? radiusKm / 110.5 + 0.1 : 180;

    for (let i = 0; i < allItems.length; i++) {
      const item = allItems[i];
      if (exactOnly && item.coordPrecision === 'region') continue;
      if (listFilter !== 'all' && item.listId !== listFilter) continue;
      if (dedupShengbao && item.listId === 'shengbao' && supersededIds!.has(item.id)) continue;
      if (uncheckedOnly && checkins[item.id]) continue;

      if (item.points && item.points.length > 0) {
        let bestDist = Infinity;
        let bestPt: import('../types/heritage').HeritagePoint | undefined;
        for (let p = 0; p < item.points.length; p++) {
          const pt = item.points[p];
          if (Math.abs(pt.lat - aLat) > latDegLimit) continue;
          const d = haversineKm(aLat, aLng, pt.lat, pt.lng);
          if (d < bestDist) {
            bestDist = d;
            bestPt = pt;
          }
        }
        if (bestPt && bestDist <= radiusKm) {
          results.push({ item, distKm: bestDist, nearestPoint: bestPt });
        }
        continue;
      }

      if (typeof item.lat !== 'number' || typeof item.lng !== 'number') continue;
      if (Math.abs(item.lat - aLat) > latDegLimit) continue;

      const distKm = haversineKm(aLat, aLng, item.lat, item.lng);
      if (distKm <= radiusKm) {
        results.push({ item, distKm });
      }
    }

    results.sort((a, b) => a.distKm - b.distKm);
    return Number.isFinite(radiusKm) ? results : results.slice(0, 100);
  }, [open, allItems, supersededIds, activeAnchor, radiusKm, listFilter, uncheckedOnly, exactOnly, checkins]);

  if (!open) return null;

  const visibleRows = nearbyRows.slice(0, visibleLimit);

  return (
    <div
      id="map-nearby-modal"
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="附近的文化遗产"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel map-heritage-modal-panel">
        <div className="sheet-header">
          <div className="map-heritage-modal-head">
            <span className="map-poi-modal-icon nearby" aria-hidden="true">
              <Compass size={18} />
            </span>
            <div>
              <h2 className="sheet-title">附近的文化遗产</h2>
              <div className="map-heritage-modal-sub">
                {anchorMode === 'gps' && userLocation
                  ? `以本机 GPS 为中心 · 发现 ${nearbyRows.length} 项`
                  : `以当前地图中心为参考 · 发现 ${nearbyRows.length} 项`}
              </div>
            </div>
          </div>

          <button
            id="map-nearby-close-btn"
            type="button"
            className="icon-btn"
            aria-label="关闭附近文物"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="map-heritage-modal-controls">
          {/* Anchor selector: iPhone GPS vs Map Center */}
          <div className="map-nearby-anchor-row">
            <button
              id="map-nearby-gps-btn"
              type="button"
              className={`map-nearby-anchor-btn ${anchorMode === 'gps' && userLocation ? 'active' : ''}`}
              onClick={() => {
                setAnchorMode('gps');
                onRequestGps();
              }}
              disabled={locating}
            >
              <LocateFixed size={14} />
              <span>{locating ? '定位中…' : userLocation ? '重新 GPS 定位' : '使用本机 GPS'}</span>
            </button>

            <button
              id="map-nearby-center-btn"
              type="button"
              className={`map-nearby-anchor-btn ${anchorMode === 'map' || !userLocation ? 'active' : ''}`}
              onClick={() => setAnchorMode('map')}
            >
              <Crosshair size={14} />
              <span>以当前地图中心</span>
            </button>
          </div>

          {locateError && (
            <div className="map-nearby-error">
              {locateError}（已自动切换为以当前地图中心查找）
            </div>
          )}

          {/* Radius + Unchecked filter */}
          <div className="map-stats-filters" style={{ marginTop: 8, marginBottom: 6 }}>
            {RADIUS_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                className={`map-stats-filter-pill ${radiusKm === opt.km ? 'active' : ''}`}
                onClick={() => setRadiusKm(opt.km)}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              className={`map-stats-filter-pill ${uncheckedOnly ? 'active' : ''}`}
              onClick={() => setUncheckedOnly((p) => !p)}
            >
              只看未打
            </button>
            <button
              type="button"
              className={`map-stats-filter-pill ${exactOnly ? 'active' : ''}`}
              onClick={() => setExactOnly((p) => !p)}
            >
              {exactOnly ? '仅精准点' : '含区县近似'}
            </button>
          </div>

          {/* List category pills */}
          <div className="map-stats-filters" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className={`map-stats-filter-pill ${listFilter === 'all' ? 'active' : ''}`}
              onClick={() => setListFilter('all')}
            >
              全部名录
            </button>
            {HERITAGE_LISTS.map((meta) => (
              <button
                key={meta.id}
                type="button"
                className={`map-stats-filter-pill ${listFilter === meta.id ? 'active' : ''}`}
                onClick={() => setListFilter(meta.id)}
              >
                {meta.shortName}
              </button>
            ))}
          </div>
        </div>

        <div className="sheet-body" style={{ paddingTop: 10 }}>
          {visibleRows.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 16px' }}>
              <Compass size={28} style={{ opacity: 0.35, marginBottom: 8 }} />
              <div style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginBottom: 10 }}>
                当前范围内没有收录的文化遗产，试试放宽距离范围吧
              </div>
              {radiusKm < 200 && (
                <button
                  type="button"
                  className="secondary-cta"
                  onClick={() => setRadiusKm(200)}
                >
                  扩大至 200 km
                </button>
              )}
            </div>
          ) : (
            <div className="heritage-list-stack">
              {visibleRows.map(({ item, distKm, nearestPoint }) => {
                const isChecked = Boolean(checkins[item.id]);
                const listMeta = LIST_META_MAP[item.listId];
                const boundLinks = weiboLinksByItemId[item.id] || [];
                const targetLat = nearestPoint ? nearestPoint.lat : item.lat!;
                const targetLng = nearestPoint ? nearestPoint.lng : item.lng!;
                const targetLabel = nearestPoint?.name || item.venue || item.name;
                const { amapUrl } = buildNavigationUrls(targetLat, targetLng, targetLabel);

                return (
                  <div key={item.id} className={`heritage-row ${isChecked ? 'checked' : ''}`}>
                    <button
                      type="button"
                      className={`checkin-stamp-btn ${isChecked ? 'checked' : ''}`}
                      aria-label={isChecked ? `取消打卡 ${item.name}` : `打卡 ${item.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleCheckin(item.id);
                      }}
                    >
                      <span className="stamp-char">
                        {isChecked ? getCheckedStampChar(item) : '○'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="heritage-row-body"
                      onClick={() => onOpenItemDetail(item.id)}
                    >
                      <div className="heritage-row-title-line">
                        <span className="heritage-row-name">{item.name}</span>
                        <span className="map-nearby-dist-pill">{formatDistance(distKm)}</span>
                        <WeiboRowBadge
                          links={boundLinks}
                          onOpenMultiple={() => onOpenItemDetail(item.id)}
                        />
                      </div>
                      <div className="heritage-row-meta">
                        {listMeta && (
                          <span className={`map-heritage-mini-chip theme-${listMeta.theme}`}>
                            {listMeta.shortName}
                          </span>
                        )}
                        {nearestPoint?.name && nearestPoint.name !== item.name && (
                          <span className="meta-tag">{nearestPoint.name}</span>
                        )}
                        <span className="meta-tag">{getPrecisionLabel(item.coordPrecision)}</span>
                        {item.location && <span className="meta-tag">{item.location}</span>}
                      </div>
                    </button>

                    <div className="map-nearby-row-actions">
                      <button
                        type="button"
                        className="map-nearby-mini-btn"
                        title="在地图上定位"
                        aria-label={`在地图上定位 ${targetLabel}`}
                        onClick={() => {
                          onLocateItem(item, nearestPoint);
                          onClose();
                        }}
                      >
                        <MapPin size={14} />
                      </button>
                      <a
                        href={amapUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="map-nearby-mini-btn"
                        title="高德地图导航"
                        aria-label={`导航前往 ${targetLabel}`}
                      >
                        <Navigation size={13} />
                      </a>
                    </div>
                  </div>
                );
              })}

              {visibleLimit < nearbyRows.length && (
                <button
                  type="button"
                  className="load-more-btn"
                  onClick={() => setVisibleLimit((prev) => prev + 50)}
                >
                  展开更多（还剩 {nearbyRows.length - visibleLimit} 项）
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
