import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PostCard } from './PostCard';

export const FeedTab: React.FC = () => {
  const { posts, checkins, itemsById, openComposer, setActiveTab, dataReady } = useApp();
  const [query, setQuery] = useState('');

  const filteredPosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return posts;
    return posts.filter((p) => {
      if (p.content.toLowerCase().includes(q)) return true;
      if ((p.locationText || '').toLowerCase().includes(q)) return true;
      if (p.visitDate.includes(q)) return true;
      for (const id of p.linkedItemIds) {
        const item = itemsById[id];
        if (item && item._haystack.includes(q)) return true;
      }
      return false;
    });
  }, [posts, query, itemsById]);

  const checkinCount = Object.keys(checkins).length;

  return (
    <section aria-label="寻迹动态流">
      {posts.length > 0 && (
        <div style={{ padding: '12px 14px 2px' }}>
          <div className="search-bar-wrap">
            <Search size={15} className="search-bar-icon" />
            <input
              id="feed-search-input"
              type="search"
              className="search-input"
              placeholder="搜索动态文案、地点或关联文物…"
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
            动态 <strong>{posts.length}</strong>
          </span>
          <span className="feed-summary-pill">
            已打卡 <strong>{checkinCount}</strong> 处
          </span>
        </div>
        {query && (
          <span>匹配 {filteredPosts.length} 条</span>
        )}
      </div>

      {!dataReady ? (
        <div className="empty-state">
          <p style={{ margin: 0 }}>正在读取本机动态…</p>
        </div>
      ) : posts.length === 0 ? (
        <div className="empty-state">
          <div className="empty-seal-art">迹</div>
          <h3>开始记录你的寻迹手账</h3>
          <p>
            随手拍下博物馆与古迹的九宫格，绑定禁止出境文物、全国国保、世界遗产或日韩国宝，自动点亮打卡名录，所有数据安全存于本机。
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              id="empty-compose-btn"
              type="button"
              className="primary-cta"
              onClick={() => openComposer()}
            >
              <Plus size={16} />
              写第一条动态
            </button>
            <button
              id="empty-browse-lists-btn"
              type="button"
              className="secondary-cta"
              onClick={() => setActiveTab('lists')}
            >
              先逛五大名录
            </button>
          </div>
        </div>
      ) : filteredPosts.length === 0 ? (
        <div className="empty-state">
          <h3>没有找到匹配的动态</h3>
          <p>试试换个关键词，或者清空搜索查看全部动态。</p>
          <button type="button" className="secondary-cta" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      ) : (
        <div className="feed-list">
          {filteredPosts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      )}
    </section>
  );
};
