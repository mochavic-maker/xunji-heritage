import React, { useMemo, useState } from 'react';
import { Check, Palette, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  COMPANION_COLOR_PRESETS,
  formatLocalDate,
  generateRecordId,
  getContrastTextColor,
} from '../lib/companions';
import type { CompanionRecord } from '../types/heritage';

export const CompanionManagerSheet: React.FC = () => {
  const {
    companionManagerOpen,
    setCompanionManagerOpen,
    companions,
    visits,
    soloColor,
    setSoloColor,
    saveCompanion,
    deleteCompanion,
    showToast,
  } = useApp();

  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<string>(COMPANION_COLOR_PRESETS[0].hex);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('');

  const visitCountByCompanion = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const v of visits) {
      for (const cid of v.companionIds) {
        counts[cid] = (counts[cid] || 0) + 1;
      }
    }
    return counts;
  }, [visits]);

  if (!companionManagerOpen) return null;

  const sampleDate = formatLocalDate();

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (companions.some((c) => c.name === trimmed)) {
      showToast(`已存在同名人物「${trimmed}」`);
      return;
    }
    await saveCompanion({
      id: generateRecordId('comp'),
      name: trimmed,
      color: newColor,
      createdAt: Date.now(),
    });
    setNewName('');
    setNewColor(
      COMPANION_COLOR_PRESETS[(companions.length + 1) % COMPANION_COLOR_PRESETS.length].hex
    );
    showToast(`已添加人物「${trimmed}」`);
  };

  const startEdit = (comp: CompanionRecord) => {
    setEditingId(comp.id);
    setEditName(comp.name);
    setEditColor(comp.color);
  };

  const handleSaveEdit = async (comp: CompanionRecord) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    await saveCompanion({
      ...comp,
      name: trimmed,
      color: editColor || comp.color,
    });
    setEditingId(null);
    showToast(`已更新「${trimmed}」及日期方框配色`);
  };

  const handleDelete = async (comp: CompanionRecord) => {
    const used = visitCountByCompanion[comp.id] || 0;
    const msg =
      used > 0
        ? `「${comp.name}」已关联 ${used} 条打卡记录，删除后这些打卡记录会保留但移除该同行人物，确定删除吗？`
        : `确定删除同行人物「${comp.name}」吗？`;
    if (!window.confirm(msg)) return;
    await deleteCompanion(comp.id);
    if (editingId === comp.id) setEditingId(null);
    showToast(`已删除人物「${comp.name}」`);
  };

  return (
    <div
      id="companion-manager-backdrop"
      className="sheet-backdrop"
      style={{ zIndex: 92 }}
      role="dialog"
      aria-modal="true"
      aria-label="同行人物与颜色管理"
      onClick={(e) => {
        if (e.target === e.currentTarget) setCompanionManagerOpen(false);
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-header">
          <h2 className="sheet-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <Users size={17} />
            同行人物与方框配色
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭人物管理"
            onClick={() => setCompanionManagerOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body" style={{ paddingTop: 12 }}>
          {/* Add new companion */}
          <form className="settings-card" onSubmit={handleCreate} style={{ marginBottom: 12 }}>
            <h4 style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Plus size={15} color="var(--cinnabar)" />
                新增同行人物
              </span>
              <span
                className="visit-compact-box preview"
                style={{
                  background: newColor,
                  color: getContrastTextColor(newColor),
                }}
              >
                {sampleDate}
              </span>
            </h4>
            <div className="companion-inline-input-row" style={{ marginBottom: 8 }}>
              <input
                type="text"
                className="weibo-note-input"
                style={{ flex: 1, marginTop: 0 }}
                placeholder="输入同行人物名称（如：家人、朋友名…）"
                maxLength={20}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button type="submit" className="weibo-bind-submit-btn" disabled={!newName.trim()}>
                添加
              </button>
            </div>
            <div className="color-swatches-row">
              {COMPANION_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  className={`color-swatch-btn ${newColor.toLowerCase() === preset.hex.toLowerCase() ? 'selected' : ''}`}
                  style={{ background: preset.hex }}
                  title={preset.name}
                  aria-label={`选择颜色 ${preset.name}`}
                  onClick={() => setNewColor(preset.hex)}
                />
              ))}
              <label className="color-custom-picker-btn" title="自定义颜色">
                <input
                  type="color"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                />
                <span>自选</span>
              </label>
            </div>
          </form>

          {/* Existing Companions List */}
          <div className="settings-card" style={{ marginBottom: 12 }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <Palette size={15} color="var(--indigo)" />
              已添加的人物（{companions.length} 人）
            </h4>
            {companions.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                还没有添加同行人物。添加后，打卡时可选择同行人物，并在词条详情的「简洁模式」中按对应颜色填充打卡日期方框。
              </p>
            ) : (
              <div className="companion-manage-list">
                {companions.map((comp) => {
                  const isEditing = editingId === comp.id;
                  const used = visitCountByCompanion[comp.id] || 0;
                  return (
                    <div key={comp.id} className="companion-manage-row">
                      {isEditing ? (
                        <div style={{ width: '100%' }}>
                          <div className="companion-inline-input-row" style={{ marginBottom: 8 }}>
                            <input
                              type="text"
                              className="weibo-note-input"
                              style={{ flex: 1, marginTop: 0 }}
                              value={editName}
                              maxLength={20}
                              onChange={(e) => setEditName(e.target.value)}
                            />
                            <button
                              type="button"
                              className="weibo-bind-submit-btn"
                              onClick={() => handleSaveEdit(comp)}
                            >
                              <Check size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label="取消编辑"
                              onClick={() => setEditingId(null)}
                            >
                              <X size={15} />
                            </button>
                          </div>
                          <div className="color-swatches-row">
                            {COMPANION_COLOR_PRESETS.map((preset) => (
                              <button
                                key={preset.hex}
                                type="button"
                                className={`color-swatch-btn ${editColor.toLowerCase() === preset.hex.toLowerCase() ? 'selected' : ''}`}
                                style={{ background: preset.hex }}
                                title={preset.name}
                                onClick={() => setEditColor(preset.hex)}
                              />
                            ))}
                            <label className="color-custom-picker-btn" title="自定义颜色">
                              <input
                                type="color"
                                value={editColor}
                                onChange={(e) => setEditColor(e.target.value)}
                              />
                              <span>自选</span>
                            </label>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="companion-manage-info">
                            <span
                              className="visit-compact-box preview"
                              style={{
                                background: comp.color,
                                color: getContrastTextColor(comp.color),
                              }}
                            >
                              {comp.name}
                            </span>
                            <span className="companion-manage-count">
                              同行 {used} 次
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`编辑 ${comp.name}`}
                              title="编辑姓名与颜色"
                              onClick={() => startEdit(comp)}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`删除 ${comp.name}`}
                              title="删除人物"
                              onClick={() => handleDelete(comp)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Solo (no companion) box fill color */}
          <div className="settings-card" style={{ marginBottom: 4 }}>
            <h4 style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span>「独自」打卡日期方框颜色</span>
              <span
                className="visit-compact-box preview"
                style={{
                  background: soloColor,
                  color: getContrastTextColor(soloColor),
                }}
              >
                {sampleDate}
              </span>
            </h4>
            <div className="color-swatches-row">
              {COMPANION_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  className={`color-swatch-btn ${soloColor.toLowerCase() === preset.hex.toLowerCase() ? 'selected' : ''}`}
                  style={{ background: preset.hex }}
                  title={preset.name}
                  onClick={() => setSoloColor(preset.hex)}
                />
              ))}
              <label className="color-custom-picker-btn" title="自定义颜色">
                <input
                  type="color"
                  value={soloColor}
                  onChange={(e) => setSoloColor(e.target.value)}
                />
                <span>自选</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
