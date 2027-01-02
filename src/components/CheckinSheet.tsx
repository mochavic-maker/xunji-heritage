import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, Palette, Plus, Trash2, Users, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LIST_META_MAP } from '../data/listRegistry';
import {
  buildVisitDateBoxStyle,
  COMPANION_COLOR_PRESETS,
  formatLocalDate,
  generateRecordId,
  getContrastTextColor,
} from '../lib/companions';

function shiftDays(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return formatLocalDate(d);
}

export const CheckinSheet: React.FC = () => {
  const {
    checkinSheetTarget,
    closeCheckinSheet,
    itemsById,
    visitsByItemId,
    companions,
    companionsById,
    soloColor,
    addVisit,
    updateVisit,
    deleteVisit,
    saveCompanion,
    setCompanionManagerOpen,
    openItemDetail,
    showToast,
  } = useApp();

  const [visitedDate, setVisitedDate] = useState<string>(() => formatLocalDate());
  const [selectedCompanionIds, setSelectedCompanionIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Inline quick companion creation
  const [addingCompanion, setAddingCompanion] = useState(false);
  const [newCompName, setNewCompName] = useState('');
  const [newCompColor, setNewCompColor] = useState<string>(COMPANION_COLOR_PRESETS[0].hex);

  const editVisit = checkinSheetTarget?.editVisit;
  const item = checkinSheetTarget ? itemsById[checkinSheetTarget.itemId] : undefined;
  const existingVisits = checkinSheetTarget ? visitsByItemId[checkinSheetTarget.itemId] || [] : [];

  useEffect(() => {
    if (!checkinSheetTarget) return;
    if (checkinSheetTarget.editVisit) {
      setVisitedDate(checkinSheetTarget.editVisit.visitedDate);
      setSelectedCompanionIds([...checkinSheetTarget.editVisit.companionIds]);
      setNote(checkinSheetTarget.editVisit.note || '');
    } else {
      setVisitedDate(formatLocalDate());
      setSelectedCompanionIds([]);
      setNote('');
    }
    setAddingCompanion(false);
    setNewCompName('');
    setNewCompColor(
      COMPANION_COLOR_PRESETS[companions.length % COMPANION_COLOR_PRESETS.length].hex
    );
  }, [checkinSheetTarget, companions.length]);

  const previewStyle = useMemo(
    () => buildVisitDateBoxStyle(selectedCompanionIds, companionsById, soloColor),
    [selectedCompanionIds, companionsById, soloColor]
  );

  if (!checkinSheetTarget || !item) return null;

  const listMeta = LIST_META_MAP[item.listId];
  const todayStr = formatLocalDate();
  const yesterdayStr = shiftDays(-1);
  const twoDaysAgoStr = shiftDays(-2);

  const toggleCompanion = (id: string) => {
    setSelectedCompanionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleQuickAddCompanion = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCompName.trim();
    if (!trimmed) return;
    const dup = companions.find((c) => c.name === trimmed);
    if (dup) {
      if (!selectedCompanionIds.includes(dup.id)) {
        setSelectedCompanionIds((prev) => [...prev, dup.id]);
      }
      setAddingCompanion(false);
      setNewCompName('');
      showToast(`已选中已有同行人物「${dup.name}」`);
      return;
    }
    const created = {
      id: generateRecordId('comp'),
      name: trimmed,
      color: newCompColor,
      createdAt: Date.now(),
    };
    await saveCompanion(created);
    setSelectedCompanionIds((prev) => [...prev, created.id]);
    setNewCompName('');
    setAddingCompanion(false);
    showToast(`已添加同行人物「${created.name}」`);
  };

  const handleSave = async () => {
    const cleanDate = visitedDate.trim();
    setSaving(true);
    try {
      if (editVisit) {
        await updateVisit({
          ...editVisit,
          visitedDate: cleanDate,
          companionIds: selectedCompanionIds,
          note: note.trim() || undefined,
        });
        showToast('已更新打卡记录');
      } else {
        await addVisit({
          id: generateRecordId('visit'),
          itemId: item.id,
          visitedDate: cleanDate,
          companionIds: selectedCompanionIds,
          note: note.trim() || undefined,
          source: 'manual',
          createdAt: Date.now(),
        });
        const nextCount = existingVisits.length + 1;
        const suffix = cleanDate ? '' : '（未填日期，不进动态）';
        showToast(
          nextCount > 1
            ? `已记录第 ${nextCount} 次打卡：${item.name}${suffix}`
            : `已点亮打卡：${item.name}${suffix}`
        );
      }
      closeCheckinSheet();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editVisit) return;
    const dateLabel = editVisit.visitedDate.trim() || '未填日期';
    if (!window.confirm(`确认删除「${dateLabel}」的这条打卡记录吗？`)) return;
    setSaving(true);
    try {
      await deleteVisit(editVisit.id);
      showToast('已删除该条打卡记录');
      closeCheckinSheet();
    } finally {
      setSaving(false);
    }
  };

  const isDateless = visitedDate.trim() === '';

  return (
    <div
      id="checkin-modal-backdrop"
      className="sheet-backdrop"
      style={{ zIndex: 82 }}
      role="dialog"
      aria-modal="true"
      aria-label={editVisit ? '编辑打卡记录' : '记录到访打卡'}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeCheckinSheet();
      }}
    >
      <div className="sheet-panel checkin-sheet-panel">
        <div className="sheet-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="sheet-title">
              {editVisit
                ? '编辑打卡记录'
                : existingVisits.length > 0
                  ? `再次打卡（第 ${existingVisits.length + 1} 次）`
                  : '打卡记录'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭打卡面板"
            onClick={closeCheckinSheet}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body" style={{ paddingTop: 12 }}>
          {/* Target Heritage Item Summary */}
          <div className="checkin-target-card">
            <div className="checkin-target-top">
              {listMeta && (
                <span className={`map-heritage-mini-chip theme-${listMeta.theme}`}>
                  {listMeta.shortName}
                </span>
              )}
              {existingVisits.length > 0 && !editVisit && (
                <button
                  type="button"
                  className="checkin-history-link"
                  onClick={() => {
                    const id = item.id;
                    closeCheckinSheet();
                    openItemDetail(id);
                  }}
                >
                  已到访 {existingVisits.length} 次 · 查看全部
                </button>
              )}
            </div>
            <div className="checkin-target-name">{item.name}</div>
            {item.location && <div className="checkin-target-loc">{item.location}</div>}
          </div>

          {/* 1. Date Picker (supports backdating or omitting date) */}
          <div className="checkin-field-block">
            <div className="checkin-field-header">
              <label htmlFor="checkin-date-input" className="checkin-field-label">
                <Calendar size={14} />
                <span>到访日期（可缺省）</span>
              </label>
              <span className="visit-compact-box preview" style={previewStyle}>
                {isDateless ? '未填日期' : visitedDate}
              </span>
            </div>

            <div className="checkin-date-row">
              <input
                id="checkin-date-input"
                type="date"
                className="checkin-date-input"
                value={visitedDate}
                max="2099-12-31"
                onChange={(e) => setVisitedDate(e.target.value)}
              />
              <div className="checkin-date-shortcuts">
                <button
                  type="button"
                  id="checkin-dateless-btn"
                  className={`checkin-quick-chip ${isDateless ? 'active' : ''}`}
                  onClick={() => setVisitedDate('')}
                >
                  不填日期
                </button>
                <button
                  type="button"
                  className={`checkin-quick-chip ${visitedDate === todayStr ? 'active' : ''}`}
                  onClick={() => setVisitedDate(todayStr)}
                >
                  今天
                </button>
                <button
                  type="button"
                  className={`checkin-quick-chip ${visitedDate === yesterdayStr ? 'active' : ''}`}
                  onClick={() => setVisitedDate(yesterdayStr)}
                >
                  昨天
                </button>
                <button
                  type="button"
                  className={`checkin-quick-chip ${visitedDate === twoDaysAgoStr ? 'active' : ''}`}
                  onClick={() => setVisitedDate(twoDaysAgoStr)}
                >
                  前天
                </button>
              </div>
            </div>
            {isDateless && (
              <div className="checkin-date-hint">
                日期缺省时仍计入名录完成率与已打卡状态，但不会出现在「动态」时间线中。
              </div>
            )}
          </div>

          {/* 2. Companions Multi-Select + Inline Add */}
          <div className="checkin-field-block">
            <div className="checkin-field-header">
              <span className="checkin-field-label">
                <Users size={14} />
                <span>同行人物（可多选，不选即独自）</span>
              </span>
              <button
                type="button"
                className="checkin-manage-comp-btn"
                onClick={() => setCompanionManagerOpen(true)}
              >
                <Palette size={12} />
                管理/配色
              </button>
            </div>

            <div className="companion-chips-wrap">
              <button
                type="button"
                className={`companion-pick-chip ${selectedCompanionIds.length === 0 ? 'active' : ''}`}
                style={
                  selectedCompanionIds.length === 0
                    ? {
                        background: soloColor,
                        color: getContrastTextColor(soloColor),
                        borderColor: 'transparent',
                      }
                    : undefined
                }
                onClick={() => setSelectedCompanionIds([])}
              >
                <span className="companion-dot" style={{ background: soloColor }} />
                独自
              </button>

              {companions.map((comp) => {
                const isSelected = selectedCompanionIds.includes(comp.id);
                return (
                  <button
                    key={comp.id}
                    type="button"
                    className={`companion-pick-chip ${isSelected ? 'active' : ''}`}
                    style={
                      isSelected
                        ? {
                            background: comp.color,
                            color: getContrastTextColor(comp.color),
                            borderColor: 'transparent',
                          }
                        : undefined
                    }
                    onClick={() => toggleCompanion(comp.id)}
                  >
                    <span
                      className="companion-dot"
                      style={{
                        background: isSelected ? 'currentColor' : comp.color,
                        opacity: isSelected ? 0.85 : 1,
                      }}
                    />
                    {comp.name}
                  </button>
                );
              })}

              <button
                type="button"
                className="companion-add-inline-btn"
                onClick={() => setAddingCompanion((prev) => !prev)}
              >
                <Plus size={13} />
                添加人物
              </button>
            </div>

            {addingCompanion && (
              <form className="companion-inline-creator" onSubmit={handleQuickAddCompanion}>
                <div className="companion-inline-input-row">
                  <input
                    type="text"
                    className="weibo-note-input"
                    style={{ flex: 1, marginTop: 0 }}
                    placeholder="输入人物昵称（如：爸妈、小明…）"
                    maxLength={20}
                    value={newCompName}
                    onChange={(e) => setNewCompName(e.target.value)}
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="weibo-bind-submit-btn"
                    disabled={!newCompName.trim()}
                  >
                    添加
                  </button>
                </div>
                <div className="color-swatches-row">
                  {COMPANION_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.hex}
                      type="button"
                      className={`color-swatch-btn ${newCompColor.toLowerCase() === preset.hex.toLowerCase() ? 'selected' : ''}`}
                      style={{ background: preset.hex }}
                      title={preset.name}
                      aria-label={`选择颜色 ${preset.name}`}
                      onClick={() => setNewCompColor(preset.hex)}
                    />
                  ))}
                  <label className="color-custom-picker-btn" title="自定义颜色">
                    <input
                      type="color"
                      value={newCompColor}
                      onChange={(e) => setNewCompColor(e.target.value)}
                    />
                    <span>自选</span>
                  </label>
                </div>
              </form>
            )}
          </div>

          {/* 3. Optional Visit Note */}
          <div className="checkin-field-block" style={{ marginBottom: 14 }}>
            <label htmlFor="checkin-note-input" className="checkin-field-label" style={{ marginBottom: 6 }}>
              到访备注（可选）
            </label>
            <input
              id="checkin-note-input"
              type="text"
              className="weibo-note-input"
              style={{ marginTop: 0 }}
              placeholder="如：秋日银杏季、看特展、二刷…"
              maxLength={80}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {/* Submit / Delete Actions */}
          <div className="checkin-submit-stack">
            <button
              id="checkin-confirm-btn"
              type="button"
              className="primary-cta"
              style={{ width: '100%' }}
              disabled={saving}
              onClick={handleSave}
            >
              <Check size={16} />
              {saving
                ? '保存中…'
                : editVisit
                  ? '保存修改'
                  : existingVisits.length > 0
                    ? `确认新增第 ${existingVisits.length + 1} 次打卡`
                    : '确认打卡'}
            </button>

            {editVisit && (
              <button
                type="button"
                className="secondary-cta"
                style={{ width: '100%', color: 'var(--cinnabar)' }}
                disabled={saving}
                onClick={handleDelete}
              >
                <Trash2 size={15} />
                删除这条打卡记录
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
