import React, { useMemo, useState } from 'react';
import { ExternalLink, Plus, Search, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import { formatWeiboDisplayTitle } from '../lib/weibo';
import type { HeritageItem, WeiboLinkRecord } from '../types/heritage';
import { WeiboIcon } from './WeiboBadge';

interface GroupedWeiboEntry {
  url: string;
  latestAt: number;
  note?: string;
  mid?: string;
  uid?: string;
  records: WeiboLinkRecord[];
  items: HeritageItem[];
}

export const FeedTab: React.FC = () => {
  const {
    weiboLinks,
    itemsById,
    checkins,
    dataReady,
    openItemDetail,
    deleteWeiboLink,
    setWeiboBindOpen,
    setActiveTab,
    showToast,
  } = useApp();

  const [query, setQuery] = useState('');
  const totalChecked = useMemo(() => Object.keys(checkins).length, [checkins]);

  // Group bound Weibo links by normalized URL so a single Weibo post linked to multiple items
  // appears cleanly as one chronological card with all its heritage tags.
  const timelineEntries = useMemo((): GroupedWeiboEntry[] => {
    const byUrl = new Map<string, GroupedWeiboEntry>();
    for (const rec of weiboLinks) {
      let entry = byUrl.get(rec.url);
      if (!entry) {
        entry = {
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
      }
      if (!entry.note && rec.note) {
        entry.note = rec.note;
      }
      const item = itemsById[rec.itemId];
      if (item && !entry.items.some((x) => x.id === item.id)) {
        entry.items.push(item);
      }
    }
    return Array.from(byUrl.values()).sort((a, b) => b.latestAt - a.latestAt);
  }, [weiboLinks, itemsById]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return timelineEntries;
    return timelineEntries.filter((entry) => {
      if ((entry.note || '').toLowerCase().includes(q)) return true;
      if (entry.url.toLowerCase().includes(q)) return true;
      for (const item of entry.items) {
        if (item._haystack.includes(q)) return true;
      }
      return false;
    });
  }, [timelineEntries, query]);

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

  return (
    <section aria-label="寻迹动态流">
      {timelineEntries.length > 0 && (
        <div style={{ padding: '12px 14px 2px' }}>
          <div className="search-bar-wrap">
            <Search size={15} className="search-bar-icon" />
            <input
              id="feed-search-input"
              type="search"
              className="search-input"
              placeholder="搜索微博备注、链接或关联文物…"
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
        </div>
      )}

      <div className="feed-summary-bar">
        <div className="feed-summary-pills">
          <span className="feed-summary-pill">
            动态 <strong>{timelineEntries.length}</strong>
          </span>
          <span className="feed-summary-pill">
            已打卡 <strong>{totalChecked}</strong> 处
          </span>
        </div>
        {query && <span>匹配 {filteredEntries.length} 条</span>}
      </div>

      {!dataReady ? (
        <div className="empty-state">
          <p style={{ margin: 0 }}>正在读取本机动态…</p>
        </div>
      ) : timelineEntries.length === 0 ? (
        <div className="empty-state">
          <div className="empty-seal-art" aria-hidden="true">
            迹
          </div>
          <h3>开始记录你的寻迹手账</h3>
          <p>
            粘贴你的文博游记微博链接，绑定世界遗产、国保省保、禁止出境文物或日韩台朝越国宝，自动点亮打卡名录，所有数据安全存于本机。
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              id="empty-bind-weibo-btn"
              type="button"
              className="primary-cta"
              onClick={() => setWeiboBindOpen(true)}
            >
              <Plus size={16} />
              绑定第一条微博
            </button>
            <button
              id="empty-browse-lists-btn"
              type="button"
              className="secondary-cta"
              onClick={() => setActiveTab('lists')}
            >
              先逛九大名录
            </button>
          </div>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="empty-state">
          <h3>没有找到匹配的动态</h3>
          <p>试试换个关键词，或者清空搜索查看全部微博动态。</p>
          <button type="button" className="secondary-cta" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      ) : (
        <div className="feed-list">
          {filteredEntries.map((entry) => {
            const dateStr = new Date(entry.latestAt).toLocaleString('zh-CN', {
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <article key={entry.url} className="weibo-feed-card">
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
