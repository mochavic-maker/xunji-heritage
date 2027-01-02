import React, { useMemo } from 'react';
import { BookMarked, ExternalLink, Trash2 } from 'lucide-react';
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
    openItemDetail,
    deleteWeiboLink,
    setActiveTab,
    showToast,
  } = useApp();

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
    <section className="feed-section" aria-label="关联微博动态时间线">
      <div className="feed-stats-strip">
        <span>
          动态 <strong>{timelineEntries.length}</strong>
        </span>
        <span>
          已打卡 <strong>{totalChecked}</strong> 处
        </span>
      </div>

      {timelineEntries.length === 0 ? (
        <div className="empty-state">
          <div className="empty-seal" aria-hidden="true">
            迹
          </div>
          <h3>关联你的文博微博足迹</h3>
          <p>
            在任意名录词条详情中粘贴你的微博链接，即可自动点亮打卡，并按时间先后顺序汇聚展示在此处，随时一键跳回微博重温图文。
          </p>
          <div className="empty-actions">
            <button
              id="feed-go-lists-btn"
              type="button"
              className="primary-cta"
              onClick={() => setActiveTab('lists')}
            >
              <BookMarked size={15} />
              浏览九大名录
            </button>
          </div>
        </div>
      ) : (
        <div className="weibo-feed-list">
          {timelineEntries.map((entry) => {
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
                    <div>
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
