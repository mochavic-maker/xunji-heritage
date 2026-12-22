import React, { useState } from 'react';
import { Bookmark, MapPin, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import { useThumbUrls } from '../hooks/usePhotoUrls';
import type { PostRecord } from '../types/heritage';

interface PostCardProps {
  post: PostRecord;
  /** Hide edit/delete actions when embedded in read-only or compact contexts */
  compact?: boolean;
  /** Highlight a specific linked item when viewed from that item's detail sheet */
  highlightItemId?: string;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const PostCard: React.FC<PostCardProps> = ({ post, compact = false, highlightItemId }) => {
  const { itemsById, openItemDetail, openComposer, deletePost, openLightbox, showToast } = useApp();
  const thumbUrls = useThumbUrls(post.photoIds);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const count = post.photoIds.length;
  const gridClass =
    count === 1
      ? 'count-1'
      : count === 2
      ? 'count-2'
      : count === 4
      ? 'count-4'
      : 'count-many';

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3500);
      return;
    }
    await deletePost(post.id);
    showToast('已删除该条动态');
  };

  return (
    <article className="post-card" id={`post-${post.id}`}>
      <div className="post-card-header">
        <div className="post-meta-left">
          <div className="post-date-row">
            <span className="post-date">{post.visitDate}</span>
            <span className="post-time-sub">{formatTime(post.createdAt)}</span>
          </div>
          {post.locationText && (
            <span className="post-location">
              <MapPin size={12} strokeWidth={2} />
              {post.locationText}
            </span>
          )}
        </div>

        {!compact && (
          <div className="post-card-actions">
            <button
              type="button"
              className="post-action-btn"
              aria-label="编辑动态"
              onClick={() => openComposer({ editingPost: post })}
            >
              <Pencil size={15} />
            </button>
            <button
              type="button"
              className="post-action-btn danger"
              aria-label={confirmDelete ? '确认删除' : '删除动态'}
              onClick={handleDelete}
              style={
                confirmDelete
                  ? {
                      width: 'auto',
                      padding: '0 8px',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      background: 'var(--cinnabar)',
                      color: '#fff',
                    }
                  : undefined
              }
            >
              {confirmDelete ? '确认删?' : <Trash2 size={15} />}
            </button>
          </div>
        )}
      </div>

      {post.content && <p className="post-content">{post.content}</p>}

      {count > 0 && (
        <div className={`photo-grid ${gridClass}`}>
          {post.photoIds.map((pid, idx) => {
            const src = thumbUrls[pid];
            return (
              <button
                key={pid}
                type="button"
                className="photo-tile"
                aria-label={`查看第 ${idx + 1} 张照片`}
                onClick={() => openLightbox(post.photoIds, idx)}
              >
                {src ? (
                  <img src={src} alt={`动态配图 ${idx + 1}`} loading="lazy" />
                ) : (
                  <div style={{ width: '100%', height: '100%', minHeight: 84 }} />
                )}
              </button>
            );
          })}
        </div>
      )}

      {post.linkedItemIds.length > 0 && (
        <div className="linked-items-row">
          {post.linkedItemIds.map((itemId) => {
            const item = itemsById[itemId];
            if (!item) return null;
            const listMeta = LIST_META_MAP[item.listId];
            const theme = listMeta?.theme || 'cinnabar';
            const isHighlighted = highlightItemId === itemId;
            return (
              <button
                key={itemId}
                type="button"
                className={`heritage-pill theme-${theme}`}
                onClick={() => openItemDetail(itemId)}
                style={
                  isHighlighted
                    ? { boxShadow: 'inset 0 0 0 1.2px currentColor' }
                    : undefined
                }
              >
                <Bookmark size={11} strokeWidth={2.3} style={{ flexShrink: 0 }} />
                <span className="pill-text">{item.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </article>
  );
};
