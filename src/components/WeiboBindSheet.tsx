import React, { useEffect, useMemo, useState } from 'react';
import { Check, Link2, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import { parseWeiboInput } from '../lib/weibo';
import { WeiboIcon } from './WeiboBadge';

export const WeiboBindSheet: React.FC = () => {
  const {
    weiboBindOpen,
    setWeiboBindOpen,
    allItems,
    itemsById,
    weiboLinksByItemId,
    addWeiboLink,
    showToast,
  } = useApp();

  const [urlInput, setUrlInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (weiboBindOpen) {
      setUrlInput('');
      setNoteInput('');
      setSearchQuery('');
      setSelectedIds([]);
      setError(null);
    }
  }, [weiboBindOpen]);

  const matchedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      let ok = true;
      for (let j = 0; j < tokens.length; j++) {
        if (!it._haystack.includes(tokens[j])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        out.push(it);
        if (out.length >= 24) break;
      }
    }
    return out;
  }, [allItems, searchQuery]);

  if (!weiboBindOpen) return null;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
    setError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseWeiboInput(urlInput);
    if (!parsed) {
      setError('请粘贴有效的微博链接（如 https://weibo.com/6768684837/5381157883216911）');
      return;
    }
    if (selectedIds.length === 0) {
      setError('请至少搜索并选择一个要绑定的名录词条');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const now = Date.now();
      let addedCount = 0;
      for (const itemId of selectedIds) {
        const existing = weiboLinksByItemId[itemId] || [];
        if (existing.some((l) => l.url === parsed.url)) continue;
        const id =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `wb_${now}_${Math.random().toString(36).slice(2, 8)}`;
        await addWeiboLink({
          id,
          itemId,
          url: parsed.url,
          note: noteInput.trim() || parsed.extractedNote,
          uid: parsed.uid,
          mid: parsed.mid,
          createdAt: now,
        });
        addedCount += 1;
      }
      setWeiboBindOpen(false);
      if (addedCount > 0) {
        showToast(`已绑定微博并点亮 ${addedCount} 处名录打卡`);
      } else {
        showToast('该微博已绑定过所选词条');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="sheet-backdrop"
      style={{ zIndex: 75 }}
      role="dialog"
      aria-modal="true"
      aria-label="绑定微博动态"
      onClick={(e) => {
        if (e.target === e.currentTarget) setWeiboBindOpen(false);
      }}
    >
      <div className="sheet-panel full-height">
        <div className="sheet-header">
          <button
            type="button"
            className="sheet-cancel-btn"
            onClick={() => setWeiboBindOpen(false)}
          >
            取消
          </button>
          <span className="sheet-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <WeiboIcon size={17} />
            绑定微博动态
          </span>
          <button
            type="button"
            className="sheet-done-btn"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>

        <form className="sheet-body" onSubmit={handleSave}>
          <div className="weibo-bind-block">
            <label className="weibo-bind-label" htmlFor="quick-weibo-url">
              微博链接
            </label>
            <input
              id="quick-weibo-url"
              type="url"
              inputMode="url"
              className="weibo-input"
              placeholder="粘贴微博链接，如 https://weibo.com/..."
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (error) setError(null);
              }}
              autoComplete="off"
            />
            <input
              id="quick-weibo-note"
              type="text"
              className="weibo-input"
              placeholder="可选：填写简短游记标题或备注"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              maxLength={80}
            />
          </div>

          <div className="weibo-bind-block" style={{ marginTop: 14 }}>
            <div className="weibo-bind-label-row">
              <label className="weibo-bind-label" htmlFor="quick-weibo-search">
                关联名录词条（绑定后自动点亮打卡）
              </label>
              {selectedIds.length > 0 && (
                <span className="weibo-bind-count">已选 {selectedIds.length} 项</span>
              )}
            </div>

            {selectedIds.length > 0 && (
              <div className="weibo-bind-selected-pills">
                {selectedIds.map((id) => {
                  const it = itemsById[id];
                  if (!it) return null;
                  const meta = LIST_META_MAP[it.listId];
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`heritage-pill theme-${meta?.theme || 'cinnabar'}`}
                      onClick={() => toggleSelect(id)}
                    >
                      <span>{it.name}</span>
                      <X size={12} style={{ marginLeft: 4 }} />
                    </button>
                  );
                })}
              </div>
            )}

            <div className="search-bar-wrap" style={{ marginTop: 6 }}>
              <Search size={15} className="search-bar-icon" />
              <input
                id="quick-weibo-search"
                type="search"
                className="search-input"
                placeholder="搜索文物、国保、省保、世界遗产或日韩国宝名称…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-clear-btn"
                  aria-label="清空搜索"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {searchQuery.trim() ? (
              matchedItems.length > 0 ? (
                <div className="weibo-bind-results">
                  {matchedItems.map((it) => {
                    const checked = selectedIds.includes(it.id);
                    const meta = LIST_META_MAP[it.listId];
                    return (
                      <button
                        key={it.id}
                        type="button"
                        className={`weibo-bind-result-row ${checked ? 'selected' : ''}`}
                        onClick={() => toggleSelect(it.id)}
                      >
                        <div className="weibo-bind-result-main">
                          <div className="weibo-bind-result-name">{it.name}</div>
                          <div className="weibo-bind-result-sub">
                            <span>{meta?.shortName}</span>
                            {it.location && <span> · {it.location}</span>}
                          </div>
                        </div>
                        <span className={`weibo-bind-check ${checked ? 'on' : ''}`}>
                          {checked && <Check size={13} strokeWidth={2.8} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="weibo-bind-hint">未找到匹配词条，试试缩短关键词</p>
              )
            ) : (
              <p className="weibo-bind-hint">
                输入关键词搜索九大名录中的任意词条（例如“故宫”“卢沟桥”“法隆寺”），支持一次绑定多项。
              </p>
            )}
          </div>

          {error && <div className="weibo-error-text">{error}</div>}

          <button
            type="submit"
            className="primary-cta"
            style={{ width: '100%', marginTop: 16 }}
            disabled={saving}
          >
            <Link2 size={15} />
            {saving ? '保存中…' : '绑定微博并自动打卡'}
          </button>
        </form>
      </div>
    </div>
  );
};
