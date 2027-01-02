import React from 'react';
import { Check, MapPin, Navigation, PenLine, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import { buildNavigationUrls, getPrecisionLabel } from '../lib/geo';
import { PostCard } from './PostCard';

export const ItemDetailSheet: React.FC = () => {
  const {
    selectedItemId,
    itemsById,
    checkins,
    postsByItemId,
    closeItemDetail,
    locateItemOnMap,
    toggleCheckin,
    openComposer,
    showToast,
  } = useApp();

  if (!selectedItemId) return null;
  const item = itemsById[selectedItemId];
  if (!item) return null;

  const listMeta = LIST_META_MAP[item.listId];
  const theme = listMeta?.theme || 'cinnabar';
  const checkin = checkins[item.id];
  const refPosts = postsByItemId[item.id] || [];

  const handleToggle = async () => {
    const wasChecked = Boolean(checkin);
    await toggleCheckin(item.id);
    showToast(wasChecked ? '已取消该项打卡' : '已点亮打卡印记');
  };

  const handleComposeWithItem = () => {
    closeItemDetail();
    openComposer({ prelinkedItemIds: [item.id] });
  };

  const checkedDateStr = checkin
    ? new Date(checkin.checkedAt).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    : null;

  return (
    <div
      className="sheet-backdrop"
      style={{ zIndex: 70 }}
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeItemDetail();
      }}
    >
      <div className="sheet-panel full-height">
        <div className="sheet-header">
          <h2 className="sheet-title">词条详情</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭详情"
            onClick={closeItemDetail}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="detail-hero-card">
            <span className={`detail-list-kicker heritage-pill theme-${theme}`}>
              {listMeta?.name}
            </span>

            <h3 className="detail-name">{item.name}</h3>
            {item.subName && <div className="detail-subname">{item.subName}</div>}

            <div className="detail-meta-grid">
              <div className="detail-meta-cell">
                <label>{listMeta?.filterLabels.group1 || '分类'}</label>
                <span>{item.group1}</span>
              </div>
              <div className="detail-meta-cell">
                <label>{listMeta?.filterLabels.group2 || '类别'}</label>
                <span>{item.group2}</span>
              </div>
              {item.location && (
                <div className="detail-meta-cell">
                  <label>地点 / 馆藏</label>
                  <span>{item.location}</span>
                </div>
              )}
              {item.eraOrYear && (
                <div className="detail-meta-cell">
                  <label>年代 / 列入时间</label>
                  <span>{item.eraOrYear}</span>
                </div>
              )}
            </div>

            {item.tags && item.tags.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {item.tags.map((t) => (
                  <span key={t} className="meta-tag">
                    {t}
                  </span>
                ))}
              </div>
            )}

            {item.desc && <p className="detail-desc">{item.desc}</p>}

            {checkedDateStr && (
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--cinnabar)',
                  marginBottom: 12,
                  fontWeight: 500,
                }}
              >
                ✓ 已于 {checkedDateStr} 点亮打卡
                {checkin?.source === 'post' ? '（由关联动态自动点亮）' : ''}
              </div>
            )}

            {typeof item.lat === 'number' && typeof item.lng === 'number' && (() => {
              const { amapUrl, appleMapsUrl } = buildNavigationUrls(item.lat, item.lng, item.venue || item.name);
              return (
                <div className="detail-geo-bar">
                  <button
                    id="detail-locate-map-btn"
                    type="button"
                    className="detail-geo-btn primary"
                    onClick={() => locateItemOnMap(item.id)}
                  >
                    <MapPin size={14} />
                    <span>在地图定位</span>
                    <em className="detail-geo-prec">{getPrecisionLabel(item.coordPrecision)}</em>
                  </button>
                  <a
                    href={amapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="detail-geo-btn"
                  >
                    <Navigation size={13} />
                    <span>高德</span>
                  </a>
                  <a
                    href={appleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="detail-geo-btn"
                  >
                    <Navigation size={13} />
                    <span>Apple</span>
                  </a>
                </div>
              );
            })()}

            <div className="detail-action-row">
              <button
                id="detail-toggle-checkin-btn"
                type="button"
                className="secondary-cta"
                onClick={handleToggle}
                style={
                  checkin
                    ? {
                        background: 'var(--cinnabar-soft)',
                        color: 'var(--cinnabar)',
                        borderColor: 'rgba(184, 59, 42, 0.25)',
                        fontWeight: 600,
                      }
                    : undefined
                }
              >
                <Check size={15} />
                {checkin ? '已打卡' : '标记打卡'}
              </button>

              <button
                id="detail-compose-linked-btn"
                type="button"
                className="primary-cta"
                onClick={handleComposeWithItem}
                style={{ whiteSpace: 'nowrap', padding: '10px 14px' }}
              >
                <PenLine size={15} />
                发打卡动态
              </button>
            </div>
          </div>

          {/* Reverse-linked Posts Section */}
          <div className="detail-section-heading">
            <span>引用该词条的动态</span>
            <span style={{ fontSize: 12.5, color: 'var(--ink-muted)', fontWeight: 500 }}>
              共 {refPosts.length} 条
            </span>
          </div>

          {refPosts.length === 0 ? (
            <div className="empty-state" style={{ margin: 0, padding: '26px 18px' }}>
              <p style={{ margin: '0 0 12px' }}>
                还没有动态引用过「{item.name}」，点击上方按钮发一条九宫格记录此刻吧。
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {refPosts.map((post) => (
                <PostCard key={post.id} post={post} highlightItemId={item.id} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
