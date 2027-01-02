import React, { useEffect, useState } from 'react';
import {
  CalendarCheck2,
  ExternalLink,
  Link2,
  MapPin,
  Navigation,
  Palette,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import {
  buildVisitDateBoxStyle,
  formatVisitDateLabel,
  getContrastTextColor,
  getDetailVisitsMode,
  isValidVisitedDate,
  setDetailVisitsModeStorage,
} from '../lib/companions';
import { buildNavigationUrls, getPrecisionLabel } from '../lib/geo';
import { formatWeiboDisplayTitle, parseWeiboInput } from '../lib/weibo';
import { WeiboIcon } from './WeiboBadge';

export const ItemDetailSheet: React.FC = () => {
  const {
    selectedItemId,
    itemsById,
    checkins,
    visitsByItemId,
    companionsById,
    soloColor,
    weiboLinksByItemId,
    closeItemDetail,
    openCheckinSheet,
    setCompanionManagerOpen,
    locateItemOnMap,
    deleteVisit,
    addWeiboLink,
    deleteWeiboLink,
    showToast,
  } = useApp();

  const [urlInput, setUrlInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedPointIdx, setSelectedPointIdx] = useState(0);
  const [visitsViewMode, setVisitsViewMode] = useState<'detailed' | 'compact'>(() =>
    getDetailVisitsMode()
  );

  useEffect(() => {
    setUrlInput('');
    setNoteInput('');
    setUrlError(null);
    setSelectedPointIdx(0);
  }, [selectedItemId]);

  if (!selectedItemId) return null;
  const item = itemsById[selectedItemId];
  if (!item) return null;

  const listMeta = LIST_META_MAP[item.listId];
  const theme = listMeta?.theme || 'cinnabar';
  const checkin = checkins[item.id];
  const itemVisits = visitsByItemId[item.id] || [];
  const boundLinks = weiboLinksByItemId[item.id] || [];

  const handleSwitchViewMode = (mode: 'detailed' | 'compact') => {
    setVisitsViewMode(mode);
    setDetailVisitsModeStorage(mode);
  };

  const handleDeleteVisit = async (visitId: string, visitedDate: string) => {
    const label = formatVisitDateLabel(visitedDate);
    if (!window.confirm(`确认删除「${label}」的这条打卡记录吗？`)) return;
    await deleteVisit(visitId);
    showToast('已删除该条打卡记录');
  };

  const handleBindWeibo = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseWeiboInput(urlInput);
    if (!parsed) {
      setUrlError('请粘贴有效的微博链接（如 https://weibo.com/6768684837/5381157883216911）');
      return;
    }

    if (boundLinks.some((l) => l.url === parsed.url)) {
      setUrlError('该条微博链接已绑定到此词条');
      return;
    }

    setSaving(true);
    setUrlError(null);
    try {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `wb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      await addWeiboLink({
        id,
        itemId: item.id,
        url: parsed.url,
        note: noteInput.trim() || parsed.extractedNote,
        uid: parsed.uid,
        mid: parsed.mid,
        createdAt: Date.now(),
      });
      setUrlInput('');
      setNoteInput('');
      showToast(checkin ? '已绑定微博链接' : '已绑定微博并自动点亮打卡');
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWeibo = async (linkId: string) => {
    await deleteWeiboLink(linkId);
    showToast('已解除该条微博绑定');
  };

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
              {item.group3 && (
                <div className="detail-meta-cell">
                  <label>{listMeta?.filterLabels.group3 || '批次'}</label>
                  <span>{item.group3}</span>
                </div>
              )}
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

            <div className="detail-encyc-row">
              <a
                href={`https://baike.baidu.com/item/${encodeURIComponent(item.name)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="detail-encyc-link"
              >
                <ExternalLink size={12} />
                百度百科详介
              </a>
              <a
                href={`https://zh.wikipedia.org/wiki/${encodeURIComponent(item.name)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="detail-encyc-link"
              >
                <ExternalLink size={12} />
                维基百科
              </a>
            </div>

            {typeof item.lat === 'number' && typeof item.lng === 'number' && (() => {
              const pts = item.points && item.points.length > 1 ? item.points : null;
              const activePt = pts ? pts[Math.min(selectedPointIdx, pts.length - 1)] : undefined;
              const targetLat = activePt ? activePt.lat : item.lat;
              const targetLng = activePt ? activePt.lng : item.lng;
              const targetLabel = activePt?.name || item.venue || item.name;
              const { amapUrl, appleMapsUrl } = buildNavigationUrls(
                targetLat,
                targetLng,
                targetLabel
              );
              return (
                <>
                  {pts && (
                    <div className="detail-multipoint-box">
                      <div className="detail-multipoint-label">
                        多处遗产点位（共 {pts.length} 处，点选切换定位/导航）
                      </div>
                      <div className="detail-multipoint-chips">
                        {pts.map((pt, idx) => (
                          <button
                            key={`${pt.lat}-${pt.lng}-${idx}`}
                            type="button"
                            className={`detail-multipoint-chip ${idx === selectedPointIdx ? 'active' : ''}`}
                            onClick={() => setSelectedPointIdx(idx)}
                          >
                            {pt.name || `点位 ${idx + 1}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="detail-geo-bar">
                    <button
                      id="detail-locate-map-btn"
                      type="button"
                      className="detail-geo-btn primary"
                      onClick={() => locateItemOnMap(item.id, activePt)}
                    >
                      <MapPin size={14} />
                      <span>
                        {activePt?.name ? `定位：${activePt.name.slice(0, 10)}` : '在地图定位'}
                      </span>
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
                </>
              );
            })()}

            <div className="detail-action-row">
              <button
                id="detail-add-checkin-btn"
                type="button"
                className={itemVisits.length > 0 ? 'secondary-cta' : 'primary-cta'}
                onClick={() => openCheckinSheet(item.id)}
                style={{
                  width: '100%',
                  ...(itemVisits.length > 0
                    ? {
                        background: 'var(--cinnabar-soft)',
                        color: 'var(--cinnabar)',
                        borderColor: 'rgba(184, 59, 42, 0.28)',
                        fontWeight: 600,
                      }
                    : {}),
                }}
              >
                <Plus size={15} />
                {itemVisits.length > 0
                  ? `再次打卡 / 补打卡（已到访 ${itemVisits.length} 次）`
                  : '打卡记录（可选日期与同行人物）'}
              </button>
            </div>
          </div>

          {/* All Check-in Visits Section (Reverse Chronological + Detailed / Compact Colored Box Mode) */}
          <div className="detail-visits-section">
            <div className="detail-section-heading" style={{ marginTop: 4 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <CalendarCheck2 size={15} color="var(--cinnabar)" />
                打卡记录
                {itemVisits.length > 0 && (
                  <span className="detail-visits-count-badge">{itemVisits.length} 次</span>
                )}
              </span>

              <div className="detail-visits-controls">
                <div className="detail-visits-mode-seg" role="tablist" aria-label="打卡展示模式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={visitsViewMode === 'detailed'}
                    className={visitsViewMode === 'detailed' ? 'active' : ''}
                    onClick={() => handleSwitchViewMode('detailed')}
                  >
                    详细
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={visitsViewMode === 'compact'}
                    className={visitsViewMode === 'compact' ? 'active' : ''}
                    onClick={() => handleSwitchViewMode('compact')}
                  >
                    简洁
                  </button>
                </div>

                <button
                  type="button"
                  className="detail-palette-btn"
                  title="自定义同行人物与日期方框颜色"
                  aria-label="自定义同行人物与日期方框颜色"
                  onClick={() => setCompanionManagerOpen(true)}
                >
                  <Palette size={13} />
                  <span>配色</span>
                </button>
              </div>
            </div>

            {itemVisits.length === 0 ? (
              <div className="empty-state" style={{ margin: '0 0 14px', padding: '18px 14px' }}>
                <p style={{ margin: 0, fontSize: 13 }}>
                  暂未记录到访。点击上方按钮即可指定日期补打卡并选择同行人物。
                </p>
              </div>
            ) : visitsViewMode === 'compact' ? (
              <div className="detail-visits-compact-card">
                <div className="detail-visits-compact-grid">
                  {itemVisits.map((visit) => {
                    const boxStyle = buildVisitDateBoxStyle(
                      visit.companionIds,
                      companionsById,
                      soloColor
                    );
                    const dateLabel = formatVisitDateLabel(visit.visitedDate);
                    const compLabel =
                      visit.companionIds.length === 0
                        ? '独自'
                        : visit.companionIds
                            .map((cid) => companionsById[cid]?.name)
                            .filter(Boolean)
                            .join('、') || '独自';
                    return (
                      <button
                        key={visit.id}
                        type="button"
                        className="visit-compact-box interactive"
                        style={boxStyle}
                        title={`${dateLabel} · ${compLabel}${visit.note ? ` · ${visit.note}` : ''}（点击编辑）`}
                        aria-label={`${dateLabel}，同行：${compLabel}`}
                        onClick={() => openCheckinSheet(item.id, visit)}
                      >
                        {dateLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="detail-visits-list">
                {itemVisits.map((visit) => {
                  const boxStyle = buildVisitDateBoxStyle(
                    visit.companionIds,
                    companionsById,
                    soloColor
                  );
                  const hasDate = isValidVisitedDate(visit.visitedDate);
                  const dateLabel = formatVisitDateLabel(visit.visitedDate);
                  const resolvedComps = visit.companionIds
                    .map((cid) => companionsById[cid])
                    .filter(Boolean);

                  return (
                    <div key={visit.id} className="detail-visit-row">
                      <div className="detail-visit-main">
                        <div className="detail-visit-top-line">
                          <span className="visit-compact-box" style={boxStyle}>
                            {dateLabel}
                          </span>
                          <div className="visit-feed-companions">
                            {resolvedComps.length === 0 ? (
                              <span className="visit-comp-tag solo">独自</span>
                            ) : (
                              resolvedComps.map((comp) => (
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
                            {!hasDate && (
                              <span className="visit-hidden-tag">不进动态</span>
                            )}
                            {visit.source === 'weibo' && (
                              <span className="visit-source-tag">微博自动</span>
                            )}
                          </div>
                        </div>
                        {visit.note && <div className="detail-visit-note">{visit.note}</div>}
                      </div>

                      <div className="visit-feed-actions">
                        <button
                          type="button"
                          className="visit-feed-icon-btn"
                          aria-label={`编辑 ${dateLabel} 打卡记录`}
                          title="编辑日期或同行人物"
                          onClick={() => openCheckinSheet(item.id, visit)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="visit-feed-icon-btn danger"
                          aria-label={`删除 ${dateLabel} 打卡记录`}
                          title="删除此记录"
                          onClick={() => handleDeleteVisit(visit.id, visit.visitedDate)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Weibo Link Binding Section */}
          <div className="detail-section-heading">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <WeiboIcon size={16} />
              关联微博
            </span>
            <span style={{ fontSize: 12.5, color: 'var(--ink-muted)', fontWeight: 500 }}>
              已绑 {boundLinks.length} 条
            </span>
          </div>

          <form className="weibo-bind-form" onSubmit={handleBindWeibo}>
            <div className="weibo-bind-input-row">
              <div className="weibo-input-wrap">
                <Link2 size={14} className="weibo-input-icon" />
                <input
                  id="detail-weibo-url-input"
                  type="text"
                  inputMode="url"
                  className="weibo-url-input"
                  placeholder="粘贴微博链接（如 https://weibo.com/...）"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (urlError) setUrlError(null);
                  }}
                />
              </div>
              <button
                id="detail-weibo-bind-btn"
                type="submit"
                className="weibo-bind-submit-btn"
                disabled={saving || !urlInput.trim()}
              >
                {saving ? '绑定中…' : '绑定'}
              </button>
            </div>

            <input
              id="detail-weibo-note-input"
              type="text"
              className="weibo-note-input"
              placeholder="可选备注（如：2026春重访、特展记录…）"
              maxLength={80}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
            />

            {urlError && <div className="weibo-bind-error">{urlError}</div>}
          </form>

          {boundLinks.length === 0 ? (
            <div className="empty-state" style={{ margin: 0, padding: '22px 16px' }}>
              <p style={{ margin: 0, fontSize: 13 }}>
                暂未绑定微博，在上方粘贴你的微博链接即可绑定并自动打卡，点微博图标即可直达原博。
              </p>
            </div>
          ) : (
            <div className="weibo-links-stack">
              {boundLinks.map((link) => {
                const dateStr = new Date(link.createdAt).toLocaleDateString('zh-CN', {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                });
                return (
                  <div key={link.id} className="weibo-link-card">
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="weibo-link-main"
                    >
                      <span className="weibo-link-emblem">
                        <WeiboIcon size={20} />
                      </span>
                      <div className="weibo-link-text">
                        <div className="weibo-link-title">{formatWeiboDisplayTitle(link)}</div>
                        <div className="weibo-link-sub">
                          <span>{dateStr}</span>
                          <span>·</span>
                          <span className="weibo-link-url-trunc">
                            {link.url.replace(/^https?:\/\//, '')}
                          </span>
                        </div>
                      </div>
                      <ExternalLink size={14} className="weibo-link-ext" />
                    </a>

                    <button
                      type="button"
                      className="weibo-link-del-btn"
                      aria-label="解除绑定"
                      title="解除绑定"
                      onClick={() => handleDeleteWeibo(link.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
