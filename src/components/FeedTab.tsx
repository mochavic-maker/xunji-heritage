import React, { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  ExternalLink,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import {
  buildVisitDateBoxStyle,
  getContrastTextColor,
  isValidVisitedDate,
  visitedDateToTimestamp,
} from '../lib/companions';
import { formatWeiboDisplayTitle } from '../lib/weibo';
import type { CheckinVisitRecord, HeritageItem, WeiboLinkRecord } from '../types/heritage';
import { WeiboIcon } from './WeiboBadge';

interface GroupedWeiboEntry {
  kind: 'weibo';
  sortTs: number;
  sortTie: number;
  url: string;
  latestAt: number;
  note?: string;
  mid?: string;
  uid?: string;
  records: WeiboLinkRecord[];
  items: HeritageItem[];
}

interface VisitFeedEntry {
  kind: 'visit';
  sortTs: number;
  sortTie: number;
  visit: CheckinVisitRecord;
  item?: HeritageItem;
}

type TimelineItem = GroupedWeiboEntry | VisitFeedEntry;
type FeedTypeFilter = 'all' | 'visits' | 'weibo';

export const FeedTab: React.FC = () => {
  const {
    weiboLinks,
    visits,
    companions,
    companionsById,
    soloColor,
    itemsById,
    checkins,
    dataReady,
    openItemDetail,
    openCheckinSheet,
    deleteVisit,
    deleteWeiboLink,
    setCompanionManagerOpen,
    setWeiboBindOpen,
    setActiveTab,
    showToast,
  } = useApp();

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<FeedTypeFilter>('all');
  const [companionFilter, setCompanionFilter] = useState<string>('all'); // 'all' | 'solo' | companionId

  const totalCheckedPlaces = useMemo(() => Object.keys(checkins).length, [checkins]);

  // Group bound Weibo links by normalized URL
  const weiboEntries = useMemo((): GroupedWeiboEntry[] => {
    const byUrl = new Map<string, GroupedWeiboEntry>();
    for (const rec of weiboLinks) {
      let entry = byUrl.get(rec.url);
      if (!entry) {
        entry = {
          kind: 'weibo',
          sortTs: rec.createdAt,
          sortTie: rec.createdAt,
          url: rec.url,
          latestAt: rec.createdAt,
          note: rec.note,
          mid: rec.mid,
          uid: rec.uid,
          records: [],
          items: [],
        };
        byUrl.set(rec.url, entry);
      }
      entry.records.push(rec);
      if (rec.createdAt > entry.latestAt) {
        entry.latestAt = rec.createdAt;
        entry.sortTs = rec.createdAt;
        entry.sortTie = rec.createdAt;
      }
      if (!entry.note && rec.note) {
        entry.note = rec.note;
      }
      const item = itemsById[rec.itemId];
      if (item && !entry.items.some((x) => x.id === item.id)) {
        entry.items.push(item);
      }
    }
    return Array.from(byUrl.values());
  }, [weiboLinks, itemsById]);

  // Dateless check-ins still count toward completion rates, but stay off the Feed timeline
  const visitEntries = useMemo((): VisitFeedEntry[] => {
    return visits
      .filter((v) => isValidVisitedDate(v.visitedDate))
      .map((v) => ({
        kind: 'visit',
        sortTs: visitedDateToTimestamp(v.visitedDate, v.createdAt),
        sortTie: v.createdAt || 0,
        visit: v,
        item: itemsById[v.itemId],
      }));
  }, [visits, itemsById]);

  const unifiedTimeline = useMemo((): TimelineItem[] => {
    const combined: TimelineItem[] = [...visitEntries, ...weiboEntries];
    combined.sort((a, b) => {
      if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs;
      return b.sortTie - a.sortTie;
    });
    return combined;
  }, [visitEntries, weiboEntries]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return unifiedTimeline.filter((entry) => {
      if (typeFilter === 'visits' && entry.kind !== 'visit') return false;
      if (typeFilter === 'weibo' && entry.kind !== 'weibo') return false;

      if (companionFilter !== 'all') {
        if (entry.kind !== 'visit') return false;
        if (companionFilter === 'solo') {
          if (entry.visit.companionIds.length > 0) return false;
        } else if (!entry.visit.companionIds.includes(companionFilter)) {
          return false;
        }
      }

      if (!q) return true;
      if (entry.kind === 'visit') {
        const v = entry.visit;
        if (v.visitedDate.toLowerCase().includes(q)) return true;
        if ((v.note || '').toLowerCase().includes(q)) return true;
        if (v.companionIds.length === 0 && '独自'.includes(q)) return true;
        for (const cid of v.companionIds) {
          const cname = companionsById[cid]?.name || '';
          if (cname.toLowerCase().includes(q)) return true;
        }
        if (entry.item && entry.item._haystack.includes(q)) return true;
        return false;
      }

      if ((entry.note || '').toLowerCase().includes(q)) return true;
      if (entry.url.toLowerCase().includes(q)) return true;
      for (const item of entry.items) {
        if (item._haystack.includes(q)) return true;
      }
      return false;
    });
  }, [unifiedTimeline, typeFilter, companionFilter, query, companionsById]);

  const handleDeleteGroup = async (entry: GroupedWeiboEntry) => {
    const count = entry.records.length;
    if (
      count > 1 &&
      !window.confirm(`这条微博关联了 ${count} 个名录词条，确认全部解除绑定吗？`)
    ) {
      return;
    }
    for (const rec of entry.records) {
      await deleteWeiboLink(rec.id);
    }
    showToast('已解除该条微博关联');
  };

  const handleDeleteVisit = async (visit: CheckinVisitRecord, itemName?: string) => {
    if (!window.confirm(`确认删除 ${visit.visitedDate}「${itemName || visit.itemId}」的打卡记录吗？`)) {
      return;
    }
    await deleteVisit(visit.id);
    showToast('已删除该条打卡记录');
  };

  return (
    <section aria-label="寻迹动态流">
      {unifiedTimeline.length > 0 && (
        <div className="feed-controls-wrap">
          <div className="search-bar-wrap">
            <Search size={15} className="search-bar-icon" />
            <input
              id="feed-search-input"
              type="search"
              className="search-input"
              placeholder="搜索景点、地点、同行人物、日期或微博…"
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

          <div className="feed-filter-row">
            <div className="feed-type-seg" role="tablist" aria-label="动态类型筛选">
              {(
                [
                  ['all', '全部'],
                  ['visits', `打卡 (${visitEntries.length})`],
                  ['weibo', `微博 (${weiboEntries.length})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  role="tab"
                  aria-selected={typeFilter === val}
                  className={typeFilter === val ? 'active' : ''}
                  onClick={() => {
                    setTypeFilter(val);
                    if (val === 'weibo') setCompanionFilter('all');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="feed-comp-manage-btn"
              onClick={() => setCompanionManagerOpen(true)}
            >
              <Users size={13} />
              <span>人物</span>
            </button>
          </div>

          {companions.length > 0 && typeFilter !== 'weibo' && (
            <div className="feed-companion-scroll">
              <button
                type="button"
                className={`feed-comp-pill ${companionFilter === 'all' ? 'active' : ''}`}
                onClick={() => setCompanionFilter('all')}
              >
                全部人物
              </button>
              <button
                type="button"
                className={`feed-comp-pill ${companionFilter === 'solo' ? 'active' : ''}`}
                onClick={() => setCompanionFilter(companionFilter === 'solo' ? 'all' : 'solo')}
              >
                <span className="companion-dot" style={{ background: soloColor }} />
                独自
              </button>
              {companions.map((comp) => {
                const active = companionFilter === comp.id;
                return (
                  <button
                    key={comp.id}
                    type="button"
                    className={`feed-comp-pill ${active ? 'active' : ''}`}
                    style={
                      active
                        ? {
                            background: comp.color,
                            color: getContrastTextColor(comp.color),
                            borderColor: 'transparent',
                          }
                        : undefined
                    }
                    onClick={() => setCompanionFilter(active ? 'all' : comp.id)}
                  >
                    <span
                      className="companion-dot"
                      style={{ background: active ? 'currentColor' : comp.color }}
                    />
                    {comp.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="feed-summary-bar">
        <div className="feed-summary-pills">
          <span className="feed-summary-pill">
            打卡 <strong>{visitEntries.length}</strong> 次（{totalCheckedPlaces} 处）
          </span>
          <span className="feed-summary-pill">
            微博 <strong>{weiboEntries.length}</strong> 条
          </span>
        </div>
        {(query || companionFilter !== 'all' || typeFilter !== 'all') && (
          <span>匹配 {filteredEntries.length} 条</span>
        )}
      </div>

      {!dataReady ? (
        <div className="empty-state">
          <p style={{ margin: 0 }}>正在读取本机动态…</p>
        </div>
      ) : unifiedTimeline.length === 0 ? (
        <div className="empty-state">
          <div className="empty-seal-art" aria-hidden="true">
            迹
          </div>
          <h3>开始记录你的寻迹手账</h3>
          <p>
            在名录或地图中打卡（支持指定补打卡日期、多次到访与同行人物），或绑定你的文博微博链接，所有记录将按时间倒序呈现在这里。
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              id="empty-browse-lists-btn"
              type="button"
              className="primary-cta"
              onClick={() => setActiveTab('lists')}
            >
              <CalendarCheck2 size={16} />
              去名录打卡
            </button>
            <button
              id="empty-bind-weibo-btn"
              type="button"
              className="secondary-cta"
              onClick={() => setWeiboBindOpen(true)}
            >
              <Plus size={16} />
              绑定微博
            </button>
          </div>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="empty-state">
          <h3>没有找到匹配的动态</h3>
          <p>试试换个关键词，或清空筛选查看全部打卡与微博记录。</p>
          <button
            type="button"
            className="secondary-cta"
            onClick={() => {
              setQuery('');
              setTypeFilter('all');
              setCompanionFilter('all');
            }}
          >
            重置筛选
          </button>
        </div>
      ) : (
        <div className="feed-list">
          {filteredEntries.map((entry) => {
            if (entry.kind === 'visit') {
              const { visit, item } = entry;
              const meta = item ? LIST_META_MAP[item.listId] : undefined;
              const boxStyle = buildVisitDateBoxStyle(
                visit.companionIds,
                companionsById,
                soloColor
              );
              const resolvedCompanions = visit.companionIds
                .map((cid) => companionsById[cid])
                .filter(Boolean);

              return (
                <article key={`visit-${visit.id}`} className="visit-feed-card">
                  <div className="visit-feed-top">
                    <div className="visit-feed-date-group">
                      <span className="visit-compact-box" style={boxStyle}>
                        {visit.visitedDate}
                      </span>
                      <div className="visit-feed-companions">
                        {resolvedCompanions.length === 0 ? (
                          <span className="visit-comp-tag solo">独自</span>
                        ) : (
                          resolvedCompanions.map((comp) => (
                            <span
                              key={comp.id}
                              className="visit-comp-tag"
                              style={{
                                background: comp.color,
                                color: getContrastTextColor(comp.color),
                              }}
                            >
                              {comp.name}
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="visit-feed-actions">
                      {item && (
                        <button
                          type="button"
                          className="visit-feed-icon-btn"
                          aria-label="编辑这条打卡"
                          title="编辑日期或同行人物"
                          onClick={() => openCheckinSheet(item.id, visit)}
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="visit-feed-icon-btn danger"
                        aria-label="删除这条打卡"
                        title="删除这条打卡"
                        onClick={() => handleDeleteVisit(visit, item?.name)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {item ? (
                    <button
                      type="button"
                      className="visit-feed-place-btn"
                      onClick={() => openItemDetail(item.id)}
                    >
                      <div className="visit-feed-place-title">
                        {meta && (
                          <span className={`map-heritage-mini-chip theme-${meta.theme}`}>
                            {meta.shortName}
                          </span>
                        )}
                        <span className="visit-feed-item-name">{item.name}</span>
                      </div>
                      {item.location && (
                        <div className="visit-feed-place-loc">
                          <MapPin size={12} />
                          <span>{item.location}</span>
                        </div>
                      )}
                    </button>
                  ) : (
                    <div className="visit-feed-place-loc">已归档词条 ({visit.itemId})</div>
                  )}

                  {visit.note && <div className="visit-feed-note">{visit.note}</div>}
                </article>
              );
            }

            const dateStr = new Date(entry.latestAt).toLocaleString('zh-CN', {
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <article key={`wb-${entry.url}`} className="weibo-feed-card">
                <div className="weibo-feed-card-head">
                  <div className="weibo-feed-head-left">
                    <span className="weibo-feed-emblem">
                      <WeiboIcon size={18} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="weibo-feed-title">{formatWeiboDisplayTitle(entry)}</div>
                      <div className="weibo-feed-time">{dateStr}</div>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="weibo-feed-del-btn"
                    aria-label="解除绑定"
                    title="解除绑定"
                    onClick={() => handleDeleteGroup(entry)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <a
                  href={entry.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="weibo-feed-link-bar"
                >
                  <span className="weibo-feed-url">
                    {entry.url.replace(/^https?:\/\//, '')}
                  </span>
                  <span className="weibo-feed-open-cta">
                    打开微博
                    <ExternalLink size={12} />
                  </span>
                </a>

                {entry.items.length > 0 && (
                  <div className="weibo-feed-tags">
                    {entry.items.map((item) => {
                      const meta = LIST_META_MAP[item.listId];
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`heritage-pill theme-${meta?.theme || 'cinnabar'}`}
                          onClick={() => openItemDetail(item.id)}
                        >
                          <span style={{ opacity: 0.72, marginRight: 4 }}>
                            {meta?.shortName}
                          </span>
                          {item.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
