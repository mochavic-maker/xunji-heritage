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
    shortName: '全国国保单位',
    subtitle: '国务院公布第一至八批全国重点文物保护单位（含第八批合并项）',
    totalCount: 5108,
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
    shortName: '全球世界遗产',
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
];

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
