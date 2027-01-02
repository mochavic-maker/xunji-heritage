import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, RotateCcw, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getCheckedStampChar, HERITAGE_LISTS } from '../data/listRegistry';
import { WeiboRowBadge } from './WeiboBadge';

const PAGE_SIZE = 60;

export const ListsTab: React.FC = () => {
  const {
    listsById,
    listsLoading,
    listsError,
    checkins,
    weiboLinksByItemId,
    openCheckinSheet,
    openItemDetail,
  } = useApp();

  const [activeListId, setActiveListId] = useState<string>(HERITAGE_LISTS[0].id);
  const [query, setQuery] = useState('');
  const [g1, setG1] = useState('');
  const [g2, setG2] = useState('');
  const [g3, setG3] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'checked' | 'unchecked'>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const activeMeta = useMemo(
    () => HERITAGE_LISTS.find((l) => l.id === activeListId) || HERITAGE_LISTS[0],
    [activeListId]
  );

  const activeItems = useMemo(() => listsById[activeListId] || [], [listsById, activeListId]);

  // Reset filters when switching lists
  const handleSwitchList = (listId: string) => {
    setActiveListId(listId);
    setQuery('');
    setG1('');
    setG2('');
    setG3('');
    setStatusFilter('all');
    setVisibleCount(PAGE_SIZE);
  };

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, g1, g2, g3, statusFilter]);

  // Compute checked count per list
  const checkedCountByList = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const meta of HERITAGE_LISTS) {
      const items = listsById[meta.id] || [];
      let c = 0;
      for (const item of items) {
        if (checkins[item.id]) c++;
      }
      counts[meta.id] = c;
    }
    return counts;
  }, [listsById, checkins]);

  // Compute filter dropdown options with smart ordering (e.g. China first for World Heritage, batch order for batches)
  const filterOptions = useMemo(() => {
    const s1 = new Map<string, number>();
    const s2 = new Map<string, number>();
    const s3 = new Map<string, number>();
    for (const item of activeItems) {
      if (item.group1) s1.set(item.group1, (s1.get(item.group1) || 0) + 1);
      if (item.group2) s2.set(item.group2, (s2.get(item.group2) || 0) + 1);
      if (item.group3) s3.set(item.group3, (s3.get(item.group3) || 0) + 1);
    }

    const batchOrder = [
      '第一批', '第二批', '第三批', '第四批', '第五批', '第六批', '第七批',
      '第八批', '第九批', '第十批', '第十一批', '第十二批', '第十三批', '第十四批',
    ];
    const sortEntries = (m: Map<string, number>, pinChina = false) => {
      return Array.from(m.entries()).sort((a, b) => {
        if (pinChina) {
          if (a[0] === '中国') return -1;
          if (b[0] === '中国') return 1;
        }
        const ba = batchOrder.indexOf(a[0]);
        const bb = batchOrder.indexOf(b[0]);
        if (ba !== -1 && bb !== -1) return ba - bb;
        // For countries/museums/provinces, sort by count descending then name
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], 'zh-CN');
      });
    };

    return {
      group1: sortEntries(s1, activeListId === 'world-heritage'),
      group2: sortEntries(s2, false),
      group3: sortEntries(s3, false),
    };
  }, [activeItems, activeListId]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const g1Short = g1
      ? g1.replace(/(省|市|回族自治区|壮族自治区|维吾尔自治区|自治区|特别行政区)$/, '')
      : '';

    return activeItems.filter((item) => {
      if (g1 && item.group1 !== g1) {
        const isMultiProvHit =
          activeListId === 'guobao' &&
          Boolean(item.points && item.points.length > 1) &&
          g1Short.length >= 2 &&
          (item._haystack.includes(g1.toLowerCase()) ||
            item._haystack.includes(g1Short.toLowerCase()));
        if (!isMultiProvHit) return false;
      }
      if (g2 && item.group2 !== g2) return false;
      if (g3 && item.group3 !== g3) return false;
      if (statusFilter === 'checked' && !checkins[item.id]) return false;
      if (statusFilter === 'unchecked' && checkins[item.id]) return false;
      if (terms.length > 0 && !terms.every((t) => item._haystack.includes(t))) return false;
      return true;
    });
  }, [activeItems, activeListId, query, g1, g2, g3, statusFilter, checkins]);

  const displayedItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount]
  );

  const activeChecked = checkedCountByList[activeListId] || 0;
  const activeTotal = activeItems.length || activeMeta.totalCount;
  const pct = activeTotal > 0 ? Math.min(100, (activeChecked / activeTotal) * 100) : 0;
  const hasActiveFilters = Boolean(query || g1 || g2 || g3 || statusFilter !== 'all');

  const handleOpenStampCheckin = (e: React.MouseEvent, itemId: string) => {
    e.stopPropagation();
    openCheckinSheet(itemId);
  };

  return (
    <section aria-label="文化遗产打卡名录">
      {/* Horizontal List Switcher */}
      <div className="list-switcher-scroll" role="tablist" aria-label="切换名录">
        {HERITAGE_LISTS.map((meta) => {
          const isActive = meta.id === activeListId;
          const done = checkedCountByList[meta.id] || 0;
          const total = listsById[meta.id]?.length || meta.totalCount;
          return (
            <button
              key={meta.id}
              id={`list-switch-${meta.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`list-tab-card theme-${meta.theme} ${isActive ? 'active' : ''}`}
              onClick={() => handleSwitchList(meta.id)}
            >
              <div className="list-tab-name">{meta.shortName}</div>
              <div className="list-tab-count">
                <strong>{done}</strong> / {total}
              </div>
            </button>
          );
        })}
      </div>

      {/* Progress Banner */}
      <div className={`progress-banner theme-${activeMeta.theme}`}>
        <div className="progress-banner-top">
          <h2 className="progress-banner-title">{activeMeta.name}</h2>
          <span className="progress-banner-stat">
            {activeChecked} / {activeTotal} ({pct.toFixed(1)}%)
          </span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="progress-banner-sub">{activeMeta.subtitle}</div>
      </div>

      {/* Search & Multi-Facet Filters */}
      <div className="filter-panel">
        <div className="search-bar-wrap">
          <Search size={15} className="search-bar-icon" />
          <input
            id="list-search-input"
            type="search"
            className="search-input"
            placeholder={`在${activeMeta.shortName}中搜索名称、地点、朝代…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="search-clear-btn"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="filter-select-row">
          <select
            className="filter-select"
            aria-label={`按${activeMeta.filterLabels.group1}筛选`}
            value={g1}
            onChange={(e) => setG1(e.target.value)}
          >
            <option value="">全部{activeMeta.filterLabels.group1}</option>
            {filterOptions.group1.map(([val, cnt]) => (
              <option key={val} value={val}>
                {val} ({cnt})
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            aria-label={`按${activeMeta.filterLabels.group2}筛选`}
            value={g2}
            onChange={(e) => setG2(e.target.value)}
          >
            <option value="">全部{activeMeta.filterLabels.group2}</option>
            {filterOptions.group2.map(([val, cnt]) => (
              <option key={val} value={val}>
                {val} ({cnt})
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            aria-label={`按${activeMeta.filterLabels.group3}筛选`}
            value={g3}
            onChange={(e) => setG3(e.target.value)}
          >
            <option value="">全部{activeMeta.filterLabels.group3}</option>
            {filterOptions.group3.map(([val, cnt]) => (
              <option key={val} value={val}>
                {val} ({cnt})
              </option>
            ))}
          </select>
        </div>

        <div className="status-chips-row">
          <div className="status-chip-group" role="group" aria-label="打卡状态筛选">
            {(
              [
                ['all', '全部'],
                ['checked', '已打卡'],
                ['unchecked', '未打卡'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`status-chip ${statusFilter === val ? 'active' : ''}`}
                onClick={() => setStatusFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="result-count-hint">共 {filteredItems.length} 项</span>
            {hasActiveFilters && (
              <button
                type="button"
                aria-label="重置筛选"
                onClick={() => {
                  setQuery('');
                  setG1('');
                  setG2('');
                  setG3('');
                  setStatusFilter('all');
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  fontSize: 12,
                  color: 'var(--cinnabar)',
                  fontWeight: 500,
                }}
              >
                <RotateCcw size={12} />
                重置
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Heritage Items List */}
      {listsLoading ? (
        <div className="empty-state">
          <p style={{ margin: 0 }}>正在加载文化遗产名录…</p>
        </div>
      ) : listsError ? (
        <div className="empty-state">
          <h3>名录加载失败</h3>
          <p>{listsError}</p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="empty-state">
          <h3>暂无符合条件的名录项</h3>
          <p>试试调整筛选条件或清空搜索关键词。</p>
        </div>
      ) : (
        <div className="heritage-list">
          {displayedItems.map((item) => {
            const checkin = checkins[item.id];
            const isChecked = Boolean(checkin);
            const visitCount = checkin?.visitCount ?? (isChecked ? 1 : 0);
            const boundLinks = weiboLinksByItemId[item.id] || [];
            return (
              <div
                key={item.id}
                className={`heritage-row ${isChecked ? 'checked' : ''}`}
              >
                <button
                  type="button"
                  className={`checkin-stamp-btn ${isChecked ? 'checked' : ''}`}
                  aria-label={
                    isChecked
                      ? `已打卡 ${visitCount} 次，点击再次打卡 ${item.name}`
                      : `打卡 ${item.name}`
                  }
                  aria-pressed={isChecked}
                  onClick={(e) => handleOpenStampCheckin(e, item.id)}
                >
                  <span className="stamp-char">{isChecked ? getCheckedStampChar(item) : '○'}</span>
                  {visitCount > 1 && <span className="stamp-visit-badge">×{visitCount}</span>}
                </button>

                <button
                  type="button"
                  className="heritage-row-body"
                  onClick={() => openItemDetail(item.id)}
                >
                  <div className="heritage-row-title-line">
                    <span className="heritage-row-name">{item.name}</span>
                  </div>
                  <div className="heritage-row-meta">
                    {activeListId === 'shengbao' && item.group3 && (
                      <span className="meta-tag">{item.group3}</span>
                    )}
                    {item.location && <span className="meta-tag">{item.location}</span>}
                    {item.group2 && <span className="meta-tag">{item.group2}</span>}
                    {item.eraOrYear && <span>{item.eraOrYear}</span>}
                  </div>
                </button>

                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    color: 'var(--ink-faint)',
                    flexShrink: 0,
                  }}
                >
                  <WeiboRowBadge
                    links={boundLinks}
                    onOpenMultiple={() => openItemDetail(item.id)}
                  />
                  <button
                    type="button"
                    onClick={() => openItemDetail(item.id)}
                    aria-label={`查看 ${item.name} 详情`}
                    style={{ display: 'inline-flex', alignItems: 'center', color: 'inherit' }}
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
              </div>
            );
          })}

          {visibleCount < filteredItems.length && (
            <button
              type="button"
              className="load-more-btn"
              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            >
              加载更多（已显示 {displayedItems.length} / {filteredItems.length}）
            </button>
          )}
        </div>
      )}
    </section>
  );
};
