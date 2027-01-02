import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Globe2,
  Home,
  MapPin,
  Search,
  Star,
  X,
} from 'lucide-react';
import { getCheckedStampChar, HERITAGE_LISTS, LIST_META_MAP } from '../data/listRegistry';
import {
  getLevelLabel,
  type Admin1IndexEntry,
  type MapBundle,
  type MapRegionFeature,
  type MapRegionProps,
  type WorldAdmin1Store,
} from '../data/mapLoader';
import type {
  CheckinRecord,
  HeritageItem,
  MapMarkRecord,
  MapMarkStatus,
  WeiboLinkRecord,
} from '../types/heritage';
import { WeiboRowBadge } from './WeiboBadge';

export const STATUS_CONFIG: Record<
  MapMarkStatus,
  { label: string; color: string; bgSoft: string; textDark: string }
> = {
  been: {
    label: '去过',
    color: '#74B64A',
    bgSoft: 'rgba(116, 182, 74, 0.14)',
    textDark: '#3F7A1C',
  },
  lived: {
    label: '住过',
    color: '#F2994A',
    bgSoft: 'rgba(242, 153, 74, 0.15)',
    textDark: '#B85D0E',
  },
  want: {
    label: '想去',
    color: '#A76BC4',
    bgSoft: 'rgba(167, 107, 196, 0.14)',
    textDark: '#6E358A',
  },
};

const STATUS_PRIORITY: Record<MapMarkStatus, number> = {
  want: 1,
  been: 2,
  lived: 3,
};

/**
 * Compute effective display status for any region:
 * explicit mark takes priority; otherwise roll up from marked sub-regions (lived > been > want).
 */
export function getEffectiveStatus(
  regionId: string,
  bundle: MapBundle | null,
  admin1Store: WorldAdmin1Store | null,
  mapMarks: Record<string, MapMarkRecord>
): { status: MapMarkStatus | null; isDerived: boolean } {
  const explicit = mapMarks[regionId]?.status;
  if (explicit) return { status: explicit, isDerived: false };
  if (!bundle) return { status: null, isDerived: false };

  const region = bundle.regionsById[regionId];
  if (!region) return { status: null, isDerived: false };

  let best: MapMarkStatus | null = null;
  const pick = (s?: MapMarkStatus | null) => {
    if (!s) return;
    if (!best || STATUS_PRIORITY[s] > STATUS_PRIORITY[best]) best = s;
  };

  if (region.props.level === 'province') {
    const children = bundle.citiesByProvinceId[regionId] || [];
    for (const c of children) {
      pick(mapMarks[c.id]?.status);
    }
  } else if (regionId === 'world:156') {
    for (const p of bundle.provinces) {
      pick(mapMarks[p.id]?.status);
    }
    for (const c of bundle.cities) {
      pick(mapMarks[c.id]?.status);
    }
  } else if (region.props.level === 'country' && region.props.code && admin1Store) {
    const children = admin1Store.entriesByCountryCode[region.props.code] || [];
    for (const child of children) {
      pick(mapMarks[child.id]?.status);
    }
  }

  return { status: best, isDerived: Boolean(best) };
}

export function countSubRegionStatuses(
  children: Array<{ id: string }>,
  bundle: MapBundle,
  admin1Store: WorldAdmin1Store | null,
  mapMarks: Record<string, MapMarkRecord>
): { been: number; lived: number; want: number; total: number } {
  let been = 0;
  let lived = 0;
  let want = 0;
  for (const child of children) {
    const { status } = getEffectiveStatus(child.id, bundle, admin1Store, mapMarks);
    if (status === 'been') been++;
    else if (status === 'lived') lived++;
    else if (status === 'want') want++;
  }
  return { been, lived, want, total: children.length };
}

// ============================================================
// 1. Bottom Interactive Region Sheet (Countries Been style)
// ============================================================

interface RegionBottomSheetProps {
  bundle: MapBundle;
  admin1Store: WorldAdmin1Store | null;
  region: MapRegionFeature;
  mapMarks: Record<string, MapMarkRecord>;
  heritageItems: HeritageItem[];
  checkins: Record<string, CheckinRecord>;
  onOpenHeritageList: () => void;
  showChinaProvinces: boolean;
  onToggleChinaProvinces: () => void;
  expandedProvinceId: string | null;
  onToggleExpandProvince: (provinceId: string) => void;
  expandedCountryCode: string | null;
  onToggleExpandCountry: (countryCode: string) => void;
  onSelectRegionById: (regionId: string, fly?: boolean) => void;
  onSetMark: (regionId: string, status: MapMarkStatus | null) => void;
  onResetWorld: () => void;
  onClose: () => void;
}

export const RegionBottomSheet: React.FC<RegionBottomSheetProps> = ({
  bundle,
  admin1Store,
  region,
  mapMarks,
  heritageItems,
  checkins,
  onOpenHeritageList,
  showChinaProvinces,
  onToggleChinaProvinces,
  expandedProvinceId,
  onToggleExpandProvince,
  expandedCountryCode,
  onToggleExpandCountry,
  onSelectRegionById,
  onSetMark,
  onResetWorld,
  onClose,
}) => {
  const [childListOpen, setChildListOpen] = useState(false);

  const heritageBreakdown = useMemo(() => {
    const byList: Record<string, number> = {};
    let checked = 0;
    for (const item of heritageItems) {
      byList[item.listId] = (byList[item.listId] || 0) + 1;
      if (checkins[item.id]) checked++;
    }
    const chips = HERITAGE_LISTS.filter((m) => (byList[m.id] || 0) > 0).map((m) => ({
      id: m.id,
      shortName: m.shortName,
      theme: m.theme,
      count: byList[m.id],
    }));
    return { total: heritageItems.length, checked, chips };
  }, [heritageItems, checkins]);

  const explicitStatus = mapMarks[region.id]?.status || null;
  const effective = useMemo(
    () => getEffectiveStatus(region.id, bundle, admin1Store, mapMarks),
    [region.id, bundle, admin1Store, mapMarks]
  );

  // Determine children for sub-region counter & quick-select drawer
  const { children, childLabel } = useMemo((): {
    children: Array<{ id: string; props: MapRegionProps }>;
    childLabel: string;
  } => {
    if (region.id === 'world:156') {
      return { children: bundle.provinces, childLabel: '省级行政区' };
    }
    if (region.props.level === 'province') {
      const list = bundle.citiesByProvinceId[region.id] || [];
      return { children: list, childLabel: region.props.childType || '地级市' };
    }
    if (region.props.level === 'country' && region.props.code && admin1Store) {
      const list = admin1Store.entriesByCountryCode[region.props.code] || [];
      return { children: list, childLabel: region.props.childType || '省级区划' };
    }
    return { children: [], childLabel: '' };
  }, [region, bundle, admin1Store]);

  const subCounts = useMemo(
    () => countSubRegionStatuses(children, bundle, admin1Store, mapMarks),
    [children, bundle, admin1Store, mapMarks]
  );

  // Breadcrumbs: World > Continent > Country > Province > City/District
  const isChinaSub = region.id.startsWith('cn:');
  const isForeignAdmin1 = region.props.level === 'admin1';
  const parentProvince =
    region.props.parentId && region.props.parentId.startsWith('cn:')
      ? bundle.regionsById[region.props.parentId]
      : null;
  const parentCountry = isChinaSub
    ? bundle.regionsById['world:156']
    : isForeignAdmin1 && region.props.parentId
      ? bundle.regionsById[region.props.parentId]
      : null;

  const continentLabel = isChinaSub
    ? '亚洲'
    : region.props.continent || parentCountry?.props.continent || '世界';
  const flagBadge = isChinaSub
    ? '🇨🇳'
    : region.props.flag || parentCountry?.props.flag || '🌐';

  const isProvinceExpanded =
    region.props.level === 'province' && expandedProvinceId === region.id;
  const foreignCountryCode =
    region.props.level === 'country' && region.id !== 'world:156'
      ? region.props.code || null
      : isForeignAdmin1
        ? region.props.countryCode || null
        : null;
  const foreignChildLabel =
    region.props.level === 'country'
      ? region.props.childType || '省级区划'
      : parentCountry?.props.childType || '省级区划';
  const hasForeignSubdivisions = Boolean(
    foreignCountryCode &&
      admin1Store &&
      (admin1Store.entriesByCountryCode[foreignCountryCode]?.length || 0) > 0
  );
  const isForeignCountryExpanded = Boolean(
    foreignCountryCode && expandedCountryCode === foreignCountryCode
  );

  const handleToggleStatus = (target: MapMarkStatus) => {
    if (explicitStatus === target) {
      onSetMark(region.id, null);
    } else {
      onSetMark(region.id, target);
    }
  };

  return (
    <section
      id="map-region-sheet"
      className={`map-region-sheet ${childListOpen ? 'expanded' : ''}`}
      aria-label={`${region.props.name} 打卡面板`}
    >
      {/* Breadcrumb bar */}
      <div className="map-sheet-crumbs-row">
        <div className="map-sheet-crumbs">
          <button
            type="button"
            className="map-crumb-btn"
            onClick={onResetWorld}
            title="回到世界地图"
          >
            <Globe2 size={13} />
            <span>世界</span>
          </button>

          <ChevronRight size={12} className="map-crumb-sep" />
          <span className="map-crumb-static">{continentLabel}</span>

          {parentCountry && (
            <>
              <ChevronRight size={12} className="map-crumb-sep" />
              <button
                type="button"
                className="map-crumb-btn"
                onClick={() => {
                  setChildListOpen(false);
                  onSelectRegionById(parentCountry.id, true);
                }}
              >
                {parentCountry.props.name}
              </button>
            </>
          )}

          {parentProvince && (
            <>
              <ChevronRight size={12} className="map-crumb-sep" />
              <button
                type="button"
                className="map-crumb-btn"
                onClick={() => {
                  setChildListOpen(false);
                  onSelectRegionById(parentProvince.id, true);
                }}
              >
                {parentProvince.props.name}
              </button>
            </>
          )}

          <ChevronRight size={12} className="map-crumb-sep" />
          <span className="map-crumb-current">{region.props.name}</span>
        </div>

        <button
          id="map-sheet-close-btn"
          type="button"
          className="map-sheet-close"
          aria-label="收起底部面板"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      {/* Main title row + action toggle */}
      <div className="map-sheet-head">
        <div className="map-sheet-title-wrap">
          <span className="map-sheet-flag" aria-hidden="true">
            {flagBadge}
          </span>
          <div className="map-sheet-titles">
            <div className="map-sheet-name-line">
              <h2 className="map-sheet-name">{region.props.name}</h2>
              <span className="map-sheet-level-pill">{getLevelLabel(region.props)}</span>
            </div>
            {effective.isDerived && effective.status && (
              <div className="map-sheet-derived-hint">
                已由下级足迹自动点亮（{STATUS_CONFIG[effective.status].label}），也可直接标记本级
              </div>
            )}
          </div>
        </div>

        {region.id === 'world:156' && (
          <button
            id="map-toggle-provinces-btn"
            type="button"
            className="map-sheet-action-btn"
            onClick={onToggleChinaProvinces}
          >
            {showChinaProvinces ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>{showChinaProvinces ? '隐藏省界' : '显示省界'}</span>
          </button>
        )}

        {region.props.level === 'province' && children.length > 0 && (
          <button
            id="map-toggle-cities-btn"
            type="button"
            className={`map-sheet-action-btn ${isProvinceExpanded ? 'active' : ''}`}
            onClick={() => onToggleExpandProvince(region.id)}
          >
            {isProvinceExpanded ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>
              {isProvinceExpanded ? `收起${childLabel}` : `展开${childLabel}`}
            </span>
          </button>
        )}

        {foreignCountryCode && hasForeignSubdivisions && (
          <button
            id="map-toggle-foreign-provinces-btn"
            type="button"
            className={`map-sheet-action-btn ${isForeignCountryExpanded ? 'active' : ''}`}
            onClick={() => onToggleExpandCountry(foreignCountryCode)}
          >
            {isForeignCountryExpanded ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>
              {isForeignCountryExpanded
                ? `隐藏${foreignChildLabel}`
                : `展开${foreignChildLabel}`}
            </span>
          </button>
        )}
      </div>

      {/* 3 Status Pills: 去过 / 住过 / 想去 */}
      <div className="map-status-pills" role="group" aria-label="打卡状态">
        <button
          id="map-mark-been-btn"
          type="button"
          className={`map-status-pill been ${explicitStatus === 'been' ? 'active' : ''}`}
          onClick={() => handleToggleStatus('been')}
        >
          <Check size={15} strokeWidth={2.5} />
          <span>去过</span>
        </button>

        <button
          id="map-mark-lived-btn"
          type="button"
          className={`map-status-pill lived ${explicitStatus === 'lived' ? 'active' : ''}`}
          onClick={() => handleToggleStatus('lived')}
        >
          <Home size={15} strokeWidth={2.2} />
          <span>住过</span>
        </button>

        <button
          id="map-mark-want-btn"
          type="button"
          className={`map-status-pill want ${explicitStatus === 'want' ? 'active' : ''}`}
          onClick={() => handleToggleStatus('want')}
        >
          <Star size={15} strokeWidth={2.2} />
          <span>想去</span>
        </button>
      </div>

      {/* Sub-region summary & collapsible quick-select grid */}
      {children.length > 0 && (
        <div className="map-subregion-block">
          <button
            id="map-subregion-list-toggle"
            type="button"
            className="map-subregion-summary"
            onClick={() => setChildListOpen((prev) => !prev)}
          >
            <span className="map-subregion-stats">
              <strong>
                {childLabel}（{subCounts.total}）
              </strong>
              <span className="map-sub-dot been">{subCounts.been} 去过</span>
              <span className="map-sub-sep">·</span>
              <span className="map-sub-dot lived">{subCounts.lived} 住过</span>
              <span className="map-sub-sep">·</span>
              <span className="map-sub-dot want">{subCounts.want} 想去</span>
            </span>
            <span className="map-subregion-toggle-label">
              {childListOpen ? '收起列表' : '点选列表'}
              {childListOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </span>
          </button>

          {childListOpen && (
            <div className="map-subregion-grid" role="list">
              {children.map((child) => {
                const eff = getEffectiveStatus(child.id, bundle, admin1Store, mapMarks);
                return (
                  <button
                    key={child.id}
                    type="button"
                    className={`map-subregion-chip ${eff.status ? `st-${eff.status}` : ''}`}
                    onClick={() => {
                      setChildListOpen(false);
                      onSelectRegionById(child.id, true);
                    }}
                  >
                    <span
                      className="map-subregion-chip-dot"
                      style={{
                        backgroundColor: eff.status
                          ? STATUS_CONFIG[eff.status].color
                          : '#CBD5E1',
                      }}
                    />
                    <span className="map-subregion-chip-name">{child.props.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Heritage checklist items located inside this selected region */}
      {heritageBreakdown.total > 0 && (
        <button
          id="map-open-region-heritage-btn"
          type="button"
          className="map-heritage-bar"
          onClick={onOpenHeritageList}
        >
          <div className="map-heritage-bar-left">
            <div className="map-heritage-bar-title">
              <BookMarked size={14} className="map-heritage-bar-icon" />
              <span>
                本区收录名录 <strong>{heritageBreakdown.total}</strong> 项
              </span>
              {heritageBreakdown.checked > 0 && (
                <span className="map-heritage-checked-pill">
                  已打卡 {heritageBreakdown.checked}
                </span>
              )}
            </div>
            <div className="map-heritage-bar-chips">
              {heritageBreakdown.chips.map((c) => (
                <span key={c.id} className={`map-heritage-mini-chip theme-${c.theme}`}>
                  {c.shortName} {c.count}
                </span>
              ))}
            </div>
          </div>
          <span className="map-heritage-bar-cta">
            查看 <ChevronRight size={14} />
          </span>
        </button>
      )}
    </section>
  );
};

// ============================================================
// 2. Search Modal (Countries + China Provinces/Cities + Foreign Admin-1)
// ============================================================

interface MapSearchModalProps {
  open: boolean;
  bundle: MapBundle | null;
  admin1Store: WorldAdmin1Store | null;
  mapMarks: Record<string, MapMarkRecord>;
  onSelectById: (regionId: string) => void;
  onClose: () => void;
}

export const MapSearchModal: React.FC<MapSearchModalProps> = ({
  open,
  bundle,
  admin1Store,
  mapMarks,
  onSelectById,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  const results = useMemo((): Array<{ id: string; props: MapRegionProps }> => {
    if (!bundle) return [];
    const q = query.trim().toLowerCase();
    if (!q) {
      const quickIds = [
        'world:156',
        'cn:110000',
        'cn:310000',
        'cn:810000',
        'cn:370000',
        'cn:440000',
        'world:392',
        'adm1:JP-29',
        'adm1:JP-26',
        'adm1:JP-13',
        'world:410',
        'world:840',
        'world:250',
        'world:380',
        'world:826',
        'world:764',
      ];
      return quickIds
        .map((id): MapRegionFeature | Admin1IndexEntry | undefined =>
          bundle.regionsById[id] || admin1Store?.entriesById[id]
        )
        .filter((x): x is MapRegionFeature | Admin1IndexEntry => Boolean(x));
    }

    const exact: Array<{ id: string; props: MapRegionProps }> = [];
    const starts: Array<{ id: string; props: MapRegionProps }> = [];
    const contains: Array<{ id: string; props: MapRegionProps }> = [];

    const scan = (list: Array<{ id: string; props: MapRegionProps; haystack: string }>) => {
      for (const r of list) {
        if (!r.haystack.includes(q)) continue;
        const nameLower = r.props.name.toLowerCase();
        if (nameLower === q) exact.push(r);
        else if (nameLower.startsWith(q)) starts.push(r);
        else contains.push(r);
        if (exact.length + starts.length + contains.length >= 100) return;
      }
    };

    scan(bundle.allRegions);
    if (admin1Store && exact.length + starts.length + contains.length < 100) {
      scan(admin1Store.allEntries);
    }

    return [...exact, ...starts, ...contains].slice(0, 60);
  }, [bundle, admin1Store, query]);

  if (!open) return null;

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="搜索国家、省市或区县"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel map-modal-panel">
        <div className="sheet-header">
          <div className="map-search-input-wrap">
            <Search size={16} className="map-search-icon" />
            <input
              id="map-search-input"
              type="search"
              className="map-search-input"
              placeholder="搜国家、省市、区县或海外州县（如 香港 / 奈良 / 加州）"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="map-search-clear"
                aria-label="清空搜索"
                onClick={() => setQuery('')}
              >
                <X size={14} />
              </button>
            )}
          </div>
          <button
            id="map-search-close-btn"
            type="button"
            className="icon-btn"
            aria-label="关闭搜索"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body map-modal-list">
          {!query.trim() && <div className="map-modal-section-hint">热门常用区域</div>}
          {results.length === 0 ? (
            <div className="empty-state" style={{ padding: '36px 16px' }}>
              <MapPin size={28} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div style={{ fontSize: 14, color: 'var(--ink-muted)' }}>
                未找到匹配「{query}」的行政区
              </div>
            </div>
          ) : (
            results.map((r) => {
              const eff = bundle
                ? getEffectiveStatus(r.id, bundle, admin1Store, mapMarks)
                : { status: null, isDerived: false };
              const subtitle =
                r.props.level === 'country'
                  ? `${r.props.continent || ''}${r.props.nameEn ? ` · ${r.props.nameEn}` : ''}`
                  : r.props.level === 'admin1'
                    ? `${r.props.parentName || ''}${r.props.nameEn ? ` · ${r.props.nameEn}` : ''}`
                    : r.props.parentName
                      ? `中国 · ${r.props.parentName} · ${getLevelLabel(r.props)}`
                      : `中国 · ${getLevelLabel(r.props)}`;

              return (
                <button
                  key={r.id}
                  type="button"
                  className="map-list-row"
                  onClick={() => {
                    onSelectById(r.id);
                    onClose();
                  }}
                >
                  <span className="map-list-flag">
                    {r.id.startsWith('cn:') ? '🇨🇳' : r.props.flag || '🌐'}
                  </span>
                  <div className="map-list-text">
                    <div className="map-list-name">{r.props.name}</div>
                    <div className="map-list-sub">{subtitle}</div>
                  </div>
                  {eff.status && (
                    <span
                      className="map-list-status-tag"
                      style={{
                        backgroundColor: STATUS_CONFIG[eff.status].bgSoft,
                        color: STATUS_CONFIG[eff.status].textDark,
                      }}
                    >
                      {STATUS_CONFIG[eff.status].label}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================
// 3. Footprint Stats Drawer (Countries / CN Provinces / CN Cities / Foreign Admin-1)
// ============================================================

interface MapStatsModalProps {
  open: boolean;
  bundle: MapBundle | null;
  admin1Store: WorldAdmin1Store | null;
  mapMarks: Record<string, MapMarkRecord>;
  onSelectById: (regionId: string) => void;
  onClose: () => void;
}

export const MapStatsModal: React.FC<MapStatsModalProps> = ({
  open,
  bundle,
  admin1Store,
  mapMarks,
  onSelectById,
  onClose,
}) => {
  const [scope, setScope] = useState<'countries' | 'provinces' | 'cities' | 'foreign'>('provinces');
  const [statusFilter, setStatusFilter] = useState<'all' | MapMarkStatus>('all');

  const summary = useMemo(() => {
    if (!bundle) return null;
    const countGroup = (list: Array<{ id: string; props: MapRegionProps }>) => {
      let been = 0;
      let lived = 0;
      let want = 0;
      const marked: Array<{
        id: string;
        props: MapRegionProps;
        status: MapMarkStatus;
        isDerived: boolean;
      }> = [];
      for (const r of list) {
        const eff = getEffectiveStatus(r.id, bundle, admin1Store, mapMarks);
        if (eff.status === 'been') been++;
        else if (eff.status === 'lived') lived++;
        else if (eff.status === 'want') want++;
        if (eff.status) {
          marked.push({ id: r.id, props: r.props, status: eff.status, isDerived: eff.isDerived });
        }
      }
      return { been, lived, want, visited: been + lived, total: list.length, marked };
    };

    const foreignMarkedList = admin1Store
      ? Object.keys(mapMarks)
          .filter((id) => id.startsWith('adm1:'))
          .map((id) => admin1Store.entriesById[id])
          .filter((x): x is Admin1IndexEntry => Boolean(x))
      : [];

    const foreignStats = countGroup(foreignMarkedList);

    return {
      countries: countGroup(bundle.countries),
      provinces: countGroup(bundle.provinces),
      cities: countGroup(bundle.cities),
      foreign: {
        ...foreignStats,
        total: admin1Store?.allEntries.length || 0,
      },
    };
  }, [bundle, admin1Store, mapMarks]);

  if (!open || !summary) return null;

  const currentGroup = summary[scope];
  const filteredRows =
    statusFilter === 'all'
      ? currentGroup.marked
      : currentGroup.marked.filter((item) => item.status === statusFilter);

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="足迹统计"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel map-modal-panel">
        <div className="sheet-header">
          <h2 className="sheet-title">足迹统计</h2>
          <button
            id="map-stats-close-btn"
            type="button"
            className="icon-btn"
            aria-label="关闭足迹统计"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          {/* 4 progress summary cards */}
          <div className="map-stats-cards map-stats-cards-4">
            <button
              type="button"
              className={`map-stat-tile ${scope === 'countries' ? 'active' : ''}`}
              onClick={() => setScope('countries')}
            >
              <div className="map-stat-tile-num">
                {summary.countries.visited}
                <span>/{summary.countries.total}</span>
              </div>
              <div className="map-stat-tile-label">国家地区</div>
              <div className="map-stat-bar">
                <div
                  style={{
                    width: `${Math.min(100, (summary.countries.visited / Math.max(1, summary.countries.total)) * 100)}%`,
                  }}
                />
              </div>
            </button>

            <button
              type="button"
              className={`map-stat-tile ${scope === 'provinces' ? 'active' : ''}`}
              onClick={() => setScope('provinces')}
            >
              <div className="map-stat-tile-num">
                {summary.provinces.visited}
                <span>/{summary.provinces.total}</span>
              </div>
              <div className="map-stat-tile-label">中国省级</div>
              <div className="map-stat-bar">
                <div
                  style={{
                    width: `${Math.min(100, (summary.provinces.visited / Math.max(1, summary.provinces.total)) * 100)}%`,
                  }}
                />
              </div>
            </button>

            <button
              type="button"
              className={`map-stat-tile ${scope === 'cities' ? 'active' : ''}`}
              onClick={() => setScope('cities')}
            >
              <div className="map-stat-tile-num">
                {summary.cities.visited}
                <span>/{summary.cities.total}</span>
              </div>
              <div className="map-stat-tile-label">中国市县</div>
              <div className="map-stat-bar">
                <div
                  style={{
                    width: `${Math.min(100, (summary.cities.visited / Math.max(1, summary.cities.total)) * 100)}%`,
                  }}
                />
              </div>
            </button>

            <button
              type="button"
              className={`map-stat-tile ${scope === 'foreign' ? 'active' : ''}`}
              onClick={() => setScope('foreign')}
            >
              <div className="map-stat-tile-num">
                {summary.foreign.visited}
                <span>处</span>
              </div>
              <div className="map-stat-tile-label">海外省州</div>
              <div className="map-stat-bar">
                <div
                  style={{
                    width: `${Math.min(100, summary.foreign.visited > 0 ? Math.max(8, (summary.foreign.visited / 100) * 100) : 0)}%`,
                  }}
                />
              </div>
            </button>
          </div>

          {/* Status filter pills */}
          <div className="map-stats-filters">
            {(
              [
                ['all', `全部 (${currentGroup.marked.length})`],
                ['been', `去过 (${currentGroup.been})`],
                ['lived', `住过 (${currentGroup.lived})`],
                ['want', `想去 (${currentGroup.want})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`map-stats-filter-pill ${statusFilter === key ? 'active' : ''}`}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Marked list */}
          <div className="map-stats-list">
            {filteredRows.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
                  暂无对应标记，点地图任意国家、省市或海外州县即可开始打卡
                </div>
              </div>
            ) : (
              filteredRows.map(({ id, props, status, isDerived }) => (
                <button
                  key={id}
                  type="button"
                  className="map-list-row"
                  onClick={() => {
                    onSelectById(id);
                    onClose();
                  }}
                >
                  <span className="map-list-flag">
                    {id.startsWith('cn:') ? '🇨🇳' : props.flag || '🌐'}
                  </span>
                  <div className="map-list-text">
                    <div className="map-list-name">{props.name}</div>
                    <div className="map-list-sub">
                      {props.parentName
                        ? `${props.parentName} · ${getLevelLabel(props)}`
                        : getLevelLabel(props)}
                      {isDerived ? '（由下级点亮）' : ''}
                    </div>
                  </div>
                  <span
                    className="map-list-status-tag"
                    style={{
                      backgroundColor: STATUS_CONFIG[status].bgSoft,
                      color: STATUS_CONFIG[status].textDark,
                    }}
                  >
                    {STATUS_CONFIG[status].label}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================
// 4. Region Heritage Items Drawer (All 5 Checklists in Selected Region)
// ============================================================

interface RegionHeritageModalProps {
  open: boolean;
  region: MapRegionFeature | null;
  items: HeritageItem[];
  supersededIds?: Set<string>;
  checkins: Record<string, CheckinRecord>;
  weiboLinksByItemId: Record<string, WeiboLinkRecord[]>;
  onToggleCheckin: (itemId: string) => Promise<void>;
  onOpenItemDetail: (itemId: string) => void;
  onClose: () => void;
}

const PAGE_SIZE = 60;

export const RegionHeritageModal: React.FC<RegionHeritageModalProps> = ({
  open,
  region,
  items,
  supersededIds,
  checkins,
  weiboLinksByItemId,
  onToggleCheckin,
  onOpenItemDetail,
  onClose,
}) => {
  const [listFilter, setListFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unchecked' | 'checked'>('all');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  // Reset filters whenever region changes or modal opens
  useEffect(() => {
    if (open) {
      setListFilter('all');
      setStatusFilter('all');
      setQuery('');
      setVisibleLimit(PAGE_SIZE);
    }
  }, [open, region?.id]);

  // Deduplicated combined list: drop Shengbao items already upgraded to Guobao
  const dedupedAllItems = useMemo(() => {
    if (!supersededIds || supersededIds.size === 0) return items;
    return items.filter((it) => !(it.listId === 'shengbao' && supersededIds.has(it.id)));
  }, [items, supersededIds]);

  const listCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of items) {
      map[item.listId] = (map[item.listId] || 0) + 1;
    }
    return map;
  }, [items]);

  const checkedTotal = useMemo(
    () => dedupedAllItems.reduce((acc, it) => acc + (checkins[it.id] ? 1 : 0), 0),
    [dedupedAllItems, checkins]
  );

  const availableLists = useMemo(
    () => HERITAGE_LISTS.filter((m) => (listCounts[m.id] || 0) > 0),
    [listCounts]
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = listFilter === 'all' ? dedupedAllItems : items;
    return base.filter((item) => {
      if (listFilter !== 'all' && item.listId !== listFilter) return false;
      const isChecked = Boolean(checkins[item.id]);
      if (statusFilter === 'checked' && !isChecked) return false;
      if (statusFilter === 'unchecked' && isChecked) return false;
      if (q && !item._haystack.includes(q)) return false;
      return true;
    });
  }, [dedupedAllItems, items, listFilter, statusFilter, query, checkins]);

  if (!open || !region) return null;

  const isChinaSub = region.id.startsWith('cn:');
  const flag = isChinaSub ? '🇨🇳' : region.props.flag || '🌐';
  const titlePrefix = region.props.parentName ? `${region.props.parentName} · ` : '';
  const visibleSlice = filteredItems.slice(0, visibleLimit);

  return (
    <div
      id="map-region-heritage-modal"
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${region.props.name} 收录名录`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel map-heritage-modal-panel">
        <div className="sheet-header">
          <div className="map-heritage-modal-head">
            <span className="map-heritage-modal-flag" aria-hidden="true">
              {flag}
            </span>
            <div>
              <h2 className="sheet-title">
                {titlePrefix}
                {region.props.name}
              </h2>
              <div className="map-heritage-modal-sub">
                共收录 {dedupedAllItems.length} 项名录 · 已打卡 {checkedTotal} 项
              </div>
            </div>
          </div>

          <button
            id="map-region-heritage-close-btn"
            type="button"
            className="icon-btn"
            aria-label="关闭区域名录"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="map-heritage-modal-controls">
          {/* Checklist category tabs */}
          <div className="map-stats-filters" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className={`map-stats-filter-pill ${listFilter === 'all' ? 'active' : ''}`}
              onClick={() => {
                setListFilter('all');
                setVisibleLimit(PAGE_SIZE);
              }}
            >
              全部 ({dedupedAllItems.length})
            </button>
            {availableLists.map((meta) => (
              <button
                key={meta.id}
                type="button"
                className={`map-stats-filter-pill ${listFilter === meta.id ? 'active' : ''}`}
                onClick={() => {
                  setListFilter(meta.id);
                  setVisibleLimit(PAGE_SIZE);
                }}
              >
                {meta.shortName} ({listCounts[meta.id]})
              </button>
            ))}
          </div>

          {/* Search + Checked status toggle */}
          <div className="map-heritage-search-row">
            <div className="map-search-input-wrap" style={{ height: 34 }}>
              <Search size={14} className="map-search-icon" />
              <input
                id="map-region-heritage-search"
                type="search"
                className="map-search-input"
                style={{ fontSize: 13 }}
                placeholder="筛选本区文物、博物馆或遗产名…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setVisibleLimit(PAGE_SIZE);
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
                    setVisibleLimit(PAGE_SIZE);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="sheet-body" style={{ paddingTop: 10 }}>
          {filteredItems.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 16px' }}>
              <BookMarked size={28} style={{ opacity: 0.35, marginBottom: 8 }} />
              <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
                没有符合当前筛选条件的名录条目
              </div>
            </div>
          ) : (
            <div className="heritage-list-stack">
              {visibleSlice.map((item) => {
                const isChecked = Boolean(checkins[item.id]);
                const listMeta = LIST_META_MAP[item.listId];
                const boundLinks = weiboLinksByItemId[item.id] || [];
                return (
                  <div
                    key={item.id}
                    className={`heritage-row ${isChecked ? 'checked' : ''}`}
                  >
                    <button
                      type="button"
                      className={`checkin-stamp-btn ${isChecked ? 'checked' : ''}`}
                      aria-label={isChecked ? `取消打卡 ${item.name}` : `打卡 ${item.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleCheckin(item.id);
                      }}
                    >
                      <span className="stamp-char">{isChecked ? getCheckedStampChar(item) : '○'}</span>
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
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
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

