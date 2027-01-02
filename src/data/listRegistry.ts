import type { HeritageItem, HeritageListMeta, RawHeritageItem } from '../types/heritage';

/**
 * Modular Heritage List Registry.
 * To add a new checklist in the future (e.g. National First-Class Museums or Provincial Heritage),
 * simply place its JSON under `public/data/<id>.json` and append an entry here.
 */
export const HERITAGE_LISTS: HeritageListMeta[] = [
  {
    id: 'forbidden-195',
    name: '195件禁止出境文物',
    shortName: '禁止出境文物',
    subtitle: '国家文物局第一至三批禁止出国（境）展览文物完整名录',
    totalCount: 195,
    dataUrl: './data/forbidden-195.json',
    theme: 'cinnabar',
    filterLabels: {
      group1: '批次',
      group2: '类别',
      group3: '馆藏单位',
    },
  },
  {
    id: 'guobao',
    name: '全国重点文物保护单位',
    shortName: '国保单位',
    subtitle: '国务院公布第一至八批全国重点文物保护单位完整名录（共 5,058 处，子项与合并项归入主项介绍）',
    totalCount: 5058,
    dataUrl: './data/guobao.json',
    theme: 'bronze',
    filterLabels: {
      group1: '省份',
      group2: '类别',
      group3: '批次',
    },
  },
  {
    id: 'world-heritage',
    name: '世界遗产名录',
    shortName: '世界遗产',
    subtitle: 'UNESCO 世界遗产完整名录（全球 174 个国家与地区，更新至 2026）',
    totalCount: 1273,
    dataUrl: './data/world-heritage.json',
    theme: 'jade',
    filterLabels: {
      group1: '国家',
      group2: '类型',
      group3: '大区',
    },
  },
  {
    id: 'japan-kokuhou',
    name: '日本国宝名录',
    shortName: '日本国宝',
    subtitle: '日本文化厅正式指定国宝完整名录（建造物及美术工艺品八大门类，更新至 2026）',
    totalCount: 1151,
    dataUrl: './data/japan-kokuhou.json',
    theme: 'indigo',
    filterLabels: {
      group1: '都道府县',
      group2: '门类',
      group3: '时代',
    },
  },
  {
    id: 'korea-gukbo',
    name: '韩国国宝名录',
    shortName: '韩国国宝',
    subtitle: '韩国国家遗产厅正式指定国宝完整名录（含2021年取消编号制后至2025年新指定项）',
    totalCount: 366,
    dataUrl: './data/korea-gukbo.json',
    theme: 'plum',
    filterLabels: {
      group1: '地区',
      group2: '类别',
      group3: '指定年代',
    },
  },
];

const GUOBAO_BATCH_CHAR: Record<string, string> = {
  第一批: '一',
  第二批: '二',
  第三批: '三',
  第四批: '四',
  第五批: '五',
  第六批: '六',
  第七批: '七',
  第八批: '八',
};

/** Returns the Chinese seal character displayed inside the red check-in stamp box when checked */
export function getCheckedStampChar(item: HeritageItem): string {
  if (item.listId === 'forbidden-195') return '中';
  if (item.listId === 'japan-kokuhou') return '日';
  if (item.listId === 'korea-gukbo') return '韩';
  if (item.listId === 'guobao') {
    const batch = item.batch || item.group3 || '';
    return GUOBAO_BATCH_CHAR[batch] || '国';
  }
  return '迹';
}

export const LIST_META_MAP: Record<string, HeritageListMeta> = Object.fromEntries(
  HERITAGE_LISTS.map((m) => [m.id, m])
);

const listCache = new Map<string, HeritageItem[]>();
const inflightPromises = new Map<string, Promise<HeritageItem[]>>();

function hydrateItems(listId: string, raw: RawHeritageItem[]): HeritageItem[] {
  return raw.map((r) => ({
    ...r,
    listId,
    _haystack: [
      r.name,
      r.subName,
      r.group1,
      r.group2,
      r.group3,
      r.location,
      r.eraOrYear,
      r.searchText,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase(),
  }));
}

export async function loadListItems(listId: string): Promise<HeritageItem[]> {
  const cached = listCache.get(listId);
  if (cached) return cached;

  const inflight = inflightPromises.get(listId);
  if (inflight) return inflight;

  const meta = LIST_META_MAP[listId];
  if (!meta) throw new Error(`Unknown heritage list: ${listId}`);

  const promise = fetch(meta.dataUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`加载名录失败 (${res.status})`);
      return res.json() as Promise<RawHeritageItem[]>;
    })
    .then((raw) => {
      const items = hydrateItems(listId, raw);
      listCache.set(listId, items);
      inflightPromises.delete(listId);
      return items;
    })
    .catch((err) => {
      inflightPromises.delete(listId);
      throw err;
    });

  inflightPromises.set(listId, promise);
  return promise;
}

export async function loadAllLists(): Promise<Record<string, HeritageItem[]>> {
  const entries = await Promise.all(
    HERITAGE_LISTS.map(async (meta) => [meta.id, await loadListItems(meta.id)] as const)
  );
  return Object.fromEntries(entries);
}
