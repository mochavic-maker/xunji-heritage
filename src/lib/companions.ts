import type React from 'react';
import type { CheckinVisitRecord, CompanionRecord } from '../types/heritage';

export interface ColorPreset {
  name: string;
  hex: string;
}

/** Curated traditional-modern palette with crisp readability inside rounded date boxes */
export const COMPANION_COLOR_PRESETS: ColorPreset[] = [
  { name: '朱砂红', hex: '#B83B2A' },
  { name: '琥珀金', hex: '#C87D20' },
  { name: '黛青', hex: '#2B6C5B' },
  { name: '靛蓝', hex: '#2F5FA8' },
  { name: '藕荷紫', hex: '#7C4D8C' },
  { name: '珊瑚橘', hex: '#D95F3B' },
  { name: '松石青', hex: '#0E7490' },
  { name: '竹叶绿', hex: '#4F7739' },
  { name: '胭脂粉', hex: '#BE4B72' },
  { name: '赭石', hex: '#9A5B2C' },
  { name: '青灰', hex: '#475569' },
  { name: '米宣', hex: '#E8DEC8' },
];

const SOLO_COLOR_STORAGE_KEY = 'xunji_solo_visit_color_v1';
const DETAIL_VISITS_MODE_KEY = 'xunji_detail_visits_mode_v1';

export const DEFAULT_SOLO_COLOR = '#E8DEC8';

export function getSoloColor(): string {
  try {
    const val = localStorage.getItem(SOLO_COLOR_STORAGE_KEY);
    if (val && /^#[0-9a-f]{6}$/i.test(val)) return val;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SOLO_COLOR;
}

export function setSoloColorStorage(hex: string): void {
  try {
    if (/^#[0-9a-f]{6}$/i.test(hex)) {
      localStorage.setItem(SOLO_COLOR_STORAGE_KEY, hex);
    }
  } catch {
    // ignore storage errors
  }
}

export function getDetailVisitsMode(): 'detailed' | 'compact' {
  try {
    const val = localStorage.getItem(DETAIL_VISITS_MODE_KEY);
    if (val === 'compact' || val === 'detailed') return val;
  } catch {
    // ignore
  }
  return 'detailed';
}

export function setDetailVisitsModeStorage(mode: 'detailed' | 'compact'): void {
  try {
    localStorage.setItem(DETAIL_VISITS_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

/** Format a local Date or timestamp into YYYY-MM-DD without UTC timezone shift */
export function formatLocalDate(input: Date | number = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Check whether a visit has an explicit YYYY-MM-DD calendar date */
export function isValidVisitedDate(visitedDate?: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test((visitedDate || '').trim());
}

/** Human-readable label for a visit date (returns "未填日期" when omitted) */
export function formatVisitDateLabel(visitedDate?: string): string {
  const trimmed = (visitedDate || '').trim();
  return isValidVisitedDate(trimmed) ? trimmed : '未填日期';
}

/** Convert YYYY-MM-DD to a local noon timestamp for consistent sorting & display */
export function visitedDateToTimestamp(visitedDate?: string, fallbackTs?: number): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((visitedDate || '').trim());
  if (!m) return fallbackTs ?? Date.now();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).getTime();
}

/** Sort visits newest visit date first; dateless visits follow dated ones sorted by creation time descending */
export function compareVisitsDesc(a: CheckinVisitRecord, b: CheckinVisitRecord): number {
  const hasA = isValidVisitedDate(a.visitedDate);
  const hasB = isValidVisitedDate(b.visitedDate);
  if (hasA && hasB) {
    const cmp = b.visitedDate.localeCompare(a.visitedDate);
    if (cmp !== 0) return cmp;
  } else if (hasA !== hasB) {
    return hasA ? -1 : 1;
  }
  return (b.createdAt || 0) - (a.createdAt || 0);
}

/** Compute readable foreground text color (#FFFFFF or dark ink) for a given hex fill */
export function getContrastTextColor(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec((hex || '').trim());
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  // Perceived luminance (sRGB YIQ)
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 168 ? '#2A231D' : '#FFFFFF';
}

/** Build inline fill & text styles for a compact-mode rounded visit date box */
export function buildVisitDateBoxStyle(
  companionIds: string[],
  companionsById: Record<string, CompanionRecord>,
  soloColor: string
): React.CSSProperties {
  const colors = companionIds
    .map((id) => companionsById[id]?.color)
    .filter((c): c is string => Boolean(c && /^#[0-9a-f]{6}$/i.test(c)));

  if (colors.length === 0) {
    const text = getContrastTextColor(soloColor);
    return {
      background: soloColor,
      color: text,
      borderColor: text === '#FFFFFF' ? 'rgba(255,255,255,0.18)' : 'rgba(42,35,29,0.14)',
    };
  }

  if (colors.length === 1) {
    const bg = colors[0];
    const text = getContrastTextColor(bg);
    return {
      background: bg,
      color: text,
      borderColor: text === '#FFFFFF' ? 'rgba(255,255,255,0.2)' : 'rgba(42,35,29,0.16)',
    };
  }

  // 2+ companions: crisp multi-band diagonal split showing every companion's custom color
  const step = 100 / colors.length;
  const stops = colors
    .map((c, idx) => `${c} ${(idx * step).toFixed(1)}%, ${c} ${((idx + 1) * step).toFixed(1)}%`)
    .join(', ');
  // Pick text contrast based on average brightness across colors
  let lightCount = 0;
  for (const c of colors) {
    if (getContrastTextColor(c) !== '#FFFFFF') lightCount++;
  }
  const text = lightCount > colors.length / 2 ? '#1F1A15' : '#FFFFFF';
  return {
    background: `linear-gradient(135deg, ${stops})`,
    color: text,
    borderColor: text === '#FFFFFF' ? 'rgba(255,255,255,0.25)' : 'rgba(42,35,29,0.18)',
    textShadow: text === '#FFFFFF' ? '0 1px 2px rgba(0,0,0,0.32)' : '0 1px 1px rgba(255,255,255,0.45)',
  };
}

export function generateRecordId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}
