import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, ImagePlus, Loader2, MapPin, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { HERITAGE_LISTS, LIST_META_MAP } from '../data/listRegistry';
import { getPhotosMap } from '../lib/db';
import { compressPhotoFile } from '../lib/imageCompressor';
import type { PhotoRecord, PostRecord } from '../types/heritage';

interface DraftPhoto {
  id: string;
  previewUrl: string;
  isNew: boolean;
  record?: PhotoRecord;
}

function getTodayStr(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export const PostComposer: React.FC = () => {
  const { composerState, closeComposer, savePost, allItems, itemsById, showToast } = useApp();

  const editing = composerState?.editingPost;
  const [content, setContent] = useState(editing?.content || '');
  const [locationText, setLocationText] = useState(editing?.locationText || '');
  const [visitDate, setVisitDate] = useState(editing?.visitDate || getTodayStr());
  const [linkedIds, setLinkedIds] = useState<string[]>(() => {
    if (editing) return [...editing.linkedItemIds];
    if (composerState?.prelinkedItemIds) return [...composerState.prelinkedItemIds];
    return [];
  });

  const [draftPhotos, setDraftPhotos] = useState<DraftPhoto[]>([]);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);

  // Heritage picker state
  const [pickerListId, setPickerListId] = useState<string>('all');
  const [pickerQuery, setPickerQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const createdUrlsRef = useRef<string[]>([]);

  // Load existing photos if editing an existing post
  useEffect(() => {
    if (!editing || editing.photoIds.length === 0) return;
    let cancelled = false;
    getPhotosMap(editing.photoIds).then((map) => {
      if (cancelled) return;
      const loaded: DraftPhoto[] = [];
      for (const id of editing.photoIds) {
        const rec = map.get(id);
        if (rec) {
          const url = URL.createObjectURL(rec.thumbBlob);
          createdUrlsRef.current.push(url);
          loaded.push({ id, previewUrl: url, isNew: false });
        }
      }
      setDraftPhotos(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [editing]);

  // Revoke all draft preview object URLs on unmount
  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, []);

  const pickerMatches = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const pool =
      pickerListId === 'all'
        ? allItems
        : allItems.filter((item) => item.listId === pickerListId);

    if (!q) {
      return pool.slice(0, 24);
    }

    const terms = q.split(/\s+/).filter(Boolean);
    const matches = [];
    for (const item of pool) {
      if (terms.every((t) => item._haystack.includes(t))) {
        matches.push(item);
        if (matches.length >= 36) break;
      }
    }
    return matches;
  }, [allItems, pickerListId, pickerQuery]);

  if (!composerState) return null;

  const remainingSlots = 9 - draftPhotos.length;

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const toProcess = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      showToast(`最多上传 9 张照片，已自动截取前 ${remainingSlots} 张`);
    }

    setCompressing(true);
    try {
      const added: DraftPhoto[] = [];
      for (const file of toProcess) {
        const record = await compressPhotoFile(file);
        const previewUrl = URL.createObjectURL(record.thumbBlob);
        createdUrlsRef.current.push(previewUrl);
        added.push({
          id: record.id,
          previewUrl,
          isNew: true,
          record,
        });
      }
      setDraftPhotos((prev) => [...prev, ...added]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '部分图片处理失败');
    } finally {
      setCompressing(false);
    }
  };

  const handleRemovePhoto = (photo: DraftPhoto) => {
    setDraftPhotos((prev) => prev.filter((p) => p.id !== photo.id));
    if (!photo.isNew) {
      setRemovedPhotoIds((prev) => [...prev, photo.id]);
    }
  };

  const toggleLinkItem = (itemId: string) => {
    setLinkedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const canPublish =
    !compressing &&
    !saving &&
    (content.trim().length > 0 || draftPhotos.length > 0 || linkedIds.length > 0);

  const handleSubmit = async () => {
    if (!canPublish) return;
    setSaving(true);
    try {
      const now = Date.now();
      const post: PostRecord = {
        id: editing?.id || `post_${now}_${Math.random().toString(36).slice(2, 7)}`,
        content: content.trim(),
        photoIds: draftPhotos.map((p) => p.id),
        linkedItemIds: linkedIds,
        locationText: locationText.trim() || undefined,
        visitDate: visitDate || getTodayStr(),
        createdAt: editing?.createdAt || now,
        updatedAt: now,
      };
      const newPhotos = draftPhotos
        .filter((p) => p.isNew && p.record)
        .map((p) => p.record as PhotoRecord);

      await savePost(post, newPhotos, removedPhotoIds);
      closeComposer();
      if (linkedIds.length > 0) {
        showToast(editing ? '动态已更新并同步打卡状态' : `发布成功，已自动点亮 ${linkedIds.length} 处打卡`);
      } else {
        showToast(editing ? '动态已更新' : '动态已发布');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={editing ? '编辑动态' : '发布新动态'}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeComposer();
      }}
    >
      <div className="sheet-panel full-height">
        <div className="sheet-header">
          <button
            type="button"
            onClick={closeComposer}
            style={{ fontSize: 14, color: 'var(--ink-secondary)', padding: '4px 6px' }}
          >
            取消
          </button>
          <h2 className="sheet-title">{editing ? '编辑寻迹动态' : '记一条寻迹'}</h2>
          <button
            id="composer-publish-btn"
            type="button"
            className="primary-cta"
            disabled={!canPublish}
            onClick={handleSubmit}
            style={{
              padding: '7px 16px',
              fontSize: 13.5,
              opacity: canPublish ? 1 : 0.45,
            }}
          >
            {saving ? '保存中…' : editing ? '保存' : '发布'}
          </button>
        </div>

        <div className="sheet-body">
          <textarea
            id="composer-textarea"
            className="composer-textarea"
            placeholder="写下此刻看展或探访古迹的所见所感…"
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />

          <div className="composer-meta-grid">
            <label style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Calendar
                size={14}
                style={{ position: 'absolute', left: 10, color: 'var(--ink-muted)', pointerEvents: 'none' }}
              />
              <input
                type="date"
                className="field-input"
                style={{ paddingLeft: 32 }}
                value={visitDate}
                onChange={(e) => setVisitDate(e.target.value)}
                aria-label="到访日期"
              />
            </label>
            <label style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <MapPin
                size={14}
                style={{ position: 'absolute', left: 10, color: 'var(--ink-muted)', pointerEvents: 'none' }}
              />
              <input
                type="text"
                className="field-input"
                style={{ paddingLeft: 32 }}
                placeholder="地点（选填，如故宫）"
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
              />
            </label>
          </div>

          {/* 9-Grid Photo Uploader */}
          <div className="composer-section-label">
            <span>九宫格照片（{draftPhotos.length} / 9）</span>
            <span style={{ fontWeight: 400, fontSize: 11.5, color: 'var(--ink-muted)' }}>
              自动压缩存本机
            </span>
          </div>

          <input
            ref={fileInputRef}
            id="composer-photo-input"
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={handleSelectFiles}
          />

          <div className="composer-photo-grid">
            {draftPhotos.map((photo) => (
              <div key={photo.id} className="composer-photo-slot">
                <img src={photo.previewUrl} alt="已选照片" />
                <button
                  type="button"
                  className="photo-remove-btn"
                  aria-label="移除照片"
                  onClick={() => handleRemovePhoto(photo)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}

            {remainingSlots > 0 && (
              <button
                type="button"
                className="composer-add-photo"
                disabled={compressing}
                onClick={() => fileInputRef.current?.click()}
              >
                {compressing ? (
                  <>
                    <Loader2 size={20} className="spin-icon" />
                    <span>压缩中…</span>
                  </>
                ) : (
                  <>
                    <ImagePlus size={22} />
                    <span>添加照片</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Linked Heritage Item Picker */}
          <div className="composer-section-label">
            <span>绑定名录打卡项（{linkedIds.length}）</span>
            <span style={{ fontWeight: 400, fontSize: 11.5, color: 'var(--cinnabar)' }}>
              绑定即自动标为已打卡
            </span>
          </div>

          <div className="linked-picker-box">
            {linkedIds.length > 0 && (
              <div className="selected-chips-wrap">
                {linkedIds.map((id) => {
                  const item = itemsById[id];
                  if (!item) return null;
                  return (
                    <span key={id} className="selected-chip">
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: 210,
                        }}
                      >
                        {item.name}
                      </span>
                      <button
                        type="button"
                        aria-label={`取消绑定 ${item.name}`}
                        onClick={() => toggleLinkItem(id)}
                        style={{ display: 'inline-flex', color: 'currentColor' }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`status-chip ${pickerListId === 'all' ? 'active' : ''}`}
                style={{
                  background: pickerListId === 'all' ? 'var(--cinnabar)' : 'var(--bg-subtle)',
                  color: pickerListId === 'all' ? '#fff' : 'var(--ink-secondary)',
                  whiteSpace: 'nowrap',
                }}
                onClick={() => setPickerListId('all')}
              >
                全部名录
              </button>
              {HERITAGE_LISTS.map((list) => {
                const active = pickerListId === list.id;
                return (
                  <button
                    key={list.id}
                    type="button"
                    className={`status-chip ${active ? 'active' : ''}`}
                    style={{
                      background: active ? 'var(--cinnabar)' : 'var(--bg-subtle)',
                      color: active ? '#fff' : 'var(--ink-secondary)',
                      whiteSpace: 'nowrap',
                    }}
                    onClick={() => setPickerListId(list.id)}
                  >
                    {list.shortName}
                  </button>
                );
              })}
            </div>

            <div className="search-bar-wrap">
              <Search size={14} className="search-bar-icon" />
              <input
                id="composer-item-search"
                type="search"
                className="search-input"
                style={{ height: 35, fontSize: 13 }}
                placeholder="搜文物、国保单位、世界遗产、博物馆或省份…"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
              />
              {pickerQuery && (
                <button
                  type="button"
                  className="search-clear-btn"
                  aria-label="清空"
                  onClick={() => setPickerQuery('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="picker-results-list">
              {pickerMatches.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 14, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  未找到匹配词条，试试换个关键词
                </div>
              ) : (
                pickerMatches.map((item) => {
                  const selected = linkedIds.includes(item.id);
                  const meta = LIST_META_MAP[item.listId];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`picker-result-row ${selected ? 'selected' : ''}`}
                      onClick={() => toggleLinkItem(item.id)}
                    >
                      <div className="picker-result-info">
                        <div className="picker-result-name">{item.name}</div>
                        <div className="picker-result-sub">
                          {meta?.shortName} · {item.location || item.group1}
                        </div>
                      </div>
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: '50%',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          background: selected ? 'var(--cinnabar)' : 'transparent',
                          border: selected ? 'none' : '1.5px solid var(--border-strong)',
                          color: '#fff',
                        }}
                      >
                        {selected && <Check size={13} strokeWidth={2.8} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
