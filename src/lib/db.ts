import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  CheckinRecord,
  CheckinVisitRecord,
  CompanionRecord,
  MapMarkRecord,
  MapMarkStatus,
  StorageStats,
  WeiboLinkRecord,
} from '../types/heritage';
import {
  compareVisitsDesc,
  formatLocalDate,
  generateRecordId,
  visitedDateToTimestamp,
} from './companions';

interface XunjiDBSchema extends DBSchema {
  weiboLinks: {
    key: string;
    value: WeiboLinkRecord;
    indexes: { 'by-item': string };
  };
  checkins: {
    key: string;
    value: CheckinRecord;
  };
  visits: {
    key: string;
    value: CheckinVisitRecord;
    indexes: { 'by-item': string };
  };
  companions: {
    key: string;
    value: CompanionRecord;
  };
  mapMarks: {
    key: string;
    value: MapMarkRecord;
  };
}

const DB_NAME = 'xunji-heritage-db';
const DB_VERSION = 4;

let dbPromise: Promise<IDBPDatabase<XunjiDBSchema>> | null = null;

export function getDB(): Promise<IDBPDatabase<XunjiDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<XunjiDBSchema>(DB_NAME, DB_VERSION, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains('checkins')) {
          db.createObjectStore('checkins', { keyPath: 'itemId' });
        }
        if (!db.objectStoreNames.contains('mapMarks')) {
          db.createObjectStore('mapMarks', { keyPath: 'regionId' });
        }
        if (!db.objectStoreNames.contains('weiboLinks')) {
          const store = db.createObjectStore('weiboLinks', { keyPath: 'id' });
          store.createIndex('by-item', 'itemId');
        }
        if (!db.objectStoreNames.contains('visits')) {
          const store = db.createObjectStore('visits', { keyPath: 'id' });
          store.createIndex('by-item', 'itemId');
        }
        if (!db.objectStoreNames.contains('companions')) {
          db.createObjectStore('companions', { keyPath: 'id' });
        }

        // Seamless v3 -> v4 migration: turn every existing single check-in into a visit record
        if (oldVersion > 0 && oldVersion < 4) {
          const legacyCheckins = await tx.objectStore('checkins').getAll();
          const visitsStore = tx.objectStore('visits');
          for (const c of legacyCheckins) {
            const vid = `legacy_${c.itemId}`;
            const exists = await visitsStore.get(vid);
            if (!exists) {
              const visitedDate = c.latestVisitedDate || formatLocalDate(c.checkedAt || Date.now());
              await visitsStore.put({
                id: vid,
                itemId: c.itemId,
                visitedDate,
                companionIds: [],
                source: c.source || 'manual',
                createdAt: c.checkedAt || Date.now(),
              });
            }
          }
        }
      },
    });
  }
  return dbPromise;
}

/** Recompute the per-item summary row inside `checkins` store from `visits` */
async function syncItemCheckinSummary(
  visitsStore: { index: (name: 'by-item') => { getAll: (key: string) => Promise<CheckinVisitRecord[]> } },
  checkinsStore: {
    put: (val: CheckinRecord) => Promise<unknown>;
    delete: (key: string) => Promise<unknown>;
  },
  itemId: string
): Promise<CheckinRecord | null> {
  const itemVisits = await visitsStore.index('by-item').getAll(itemId);
  if (itemVisits.length === 0) {
    await checkinsStore.delete(itemId);
    return null;
  }
  itemVisits.sort(compareVisitsDesc);
  const latest = itemVisits[0];
  const hasDate = Boolean(latest.visitedDate && /^\d{4}-\d{2}-\d{2}$/.test(latest.visitedDate.trim()));
  const summary: CheckinRecord = {
    itemId,
    checkedAt: hasDate
      ? visitedDateToTimestamp(latest.visitedDate, latest.createdAt)
      : latest.createdAt || Date.now(),
    latestVisitedDate: hasDate ? latest.visitedDate : undefined,
    visitCount: itemVisits.length,
    source: latest.source,
  };
  await checkinsStore.put(summary);
  return summary;
}

/** Silently request persistent storage on iOS 17+ / modern browsers to reduce eviction risk */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported environments
  }
  return false;
}

// ---- Weibo Links ----

export async function getAllWeiboLinks(): Promise<WeiboLinkRecord[]> {
  const db = await getDB();
  const rows = await db.getAll('weiboLinks');
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function addWeiboLink(link: WeiboLinkRecord): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['weiboLinks', 'visits', 'checkins'], 'readwrite');
  await tx.objectStore('weiboLinks').put(link);

  // Automatically log an initial visit if the heritage item has never been checked in
  const existingVisits = await tx.objectStore('visits').index('by-item').getAll(link.itemId);
  if (existingVisits.length === 0) {
    const visitedDate = formatLocalDate(link.createdAt);
    await tx.objectStore('visits').put({
      id: generateRecordId('visit'),
      itemId: link.itemId,
      visitedDate,
      companionIds: [],
      note: link.note ? `关联微博：${link.note}` : undefined,
      source: 'weibo',
      createdAt: link.createdAt,
    });
    await syncItemCheckinSummary(
      tx.objectStore('visits'),
      tx.objectStore('checkins'),
      link.itemId
    );
  }
  await tx.done;
}

export async function deleteWeiboLink(linkId: string): Promise<void> {
  const db = await getDB();
  await db.delete('weiboLinks', linkId);
}

// ---- Multi-Visit Checkins ----

export async function getAllVisits(): Promise<CheckinVisitRecord[]> {
  const db = await getDB();
  const rows = await db.getAll('visits');
  return rows.sort(compareVisitsDesc);
}

export async function addVisit(visit: CheckinVisitRecord): Promise<CheckinVisitRecord> {
  const db = await getDB();
  const tx = db.transaction(['visits', 'checkins'], 'readwrite');
  await tx.objectStore('visits').put(visit);
  await syncItemCheckinSummary(tx.objectStore('visits'), tx.objectStore('checkins'), visit.itemId);
  await tx.done;
  return visit;
}

export async function updateVisit(visit: CheckinVisitRecord): Promise<CheckinVisitRecord> {
  return addVisit(visit);
}

export async function deleteVisit(visitId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['visits', 'checkins'], 'readwrite');
  const existing = await tx.objectStore('visits').get(visitId);
  if (existing) {
    await tx.objectStore('visits').delete(visitId);
    await syncItemCheckinSummary(
      tx.objectStore('visits'),
      tx.objectStore('checkins'),
      existing.itemId
    );
  }
  await tx.done;
}

export async function getAllCheckins(): Promise<Record<string, CheckinRecord>> {
  const db = await getDB();
  const [visits, checkins] = await Promise.all([db.getAll('visits'), db.getAll('checkins')]);

  // Self-heal if legacy checkins exist without matching visits (e.g. edge-case partial import)
  if (checkins.length > 0 && visits.length === 0) {
    const tx = db.transaction(['visits', 'checkins'], 'readwrite');
    for (const c of checkins) {
      const visitedDate = c.latestVisitedDate || formatLocalDate(c.checkedAt || Date.now());
      await tx.objectStore('visits').put({
        id: `legacy_${c.itemId}`,
        itemId: c.itemId,
        visitedDate,
        companionIds: [],
        source: c.source || 'manual',
        createdAt: c.checkedAt || Date.now(),
      });
    }
    await tx.done;
    return Object.fromEntries(
      checkins.map((c) => [
        c.itemId,
        {
          ...c,
          latestVisitedDate: c.latestVisitedDate || formatLocalDate(c.checkedAt || Date.now()),
          visitCount: c.visitCount || 1,
        },
      ])
    );
  }

  // Build authoritative summary map from visits
  const byItem = new Map<string, CheckinVisitRecord[]>();
  for (const v of visits) {
    let arr = byItem.get(v.itemId);
    if (!arr) {
      arr = [];
      byItem.set(v.itemId, arr);
    }
    arr.push(v);
  }
  const result: Record<string, CheckinRecord> = {};
  for (const [itemId, list] of byItem) {
    list.sort(compareVisitsDesc);
    const latest = list[0];
    const hasDate = Boolean(
      latest.visitedDate && /^\d{4}-\d{2}-\d{2}$/.test(latest.visitedDate.trim())
    );
    result[itemId] = {
      itemId,
      checkedAt: hasDate
        ? visitedDateToTimestamp(latest.visitedDate, latest.createdAt)
        : latest.createdAt || Date.now(),
      latestVisitedDate: hasDate ? latest.visitedDate : undefined,
      visitCount: list.length,
      source: latest.source,
    };
  }
  return result;
}

export async function toggleCheckin(itemId: string): Promise<CheckinRecord | null> {
  const db = await getDB();
  const tx = db.transaction(['visits', 'checkins'], 'readwrite');
  const existing = await tx.objectStore('visits').index('by-item').getAll(itemId);
  if (existing.length > 0) {
    for (const v of existing) {
      await tx.objectStore('visits').delete(v.id);
    }
    await tx.objectStore('checkins').delete(itemId);
    await tx.done;
    return null;
  }
  const now = Date.now();
  const visitedDate = formatLocalDate(now);
  await tx.objectStore('visits').put({
    id: generateRecordId('visit'),
    itemId,
    visitedDate,
    companionIds: [],
    source: 'manual',
    createdAt: now,
  });
  const summary = await syncItemCheckinSummary(
    tx.objectStore('visits'),
    tx.objectStore('checkins'),
    itemId
  );
  await tx.done;
  return summary;
}

// ---- Companions ----

export async function getAllCompanions(): Promise<CompanionRecord[]> {
  const db = await getDB();
  const rows = await db.getAll('companions');
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveCompanion(companion: CompanionRecord): Promise<CompanionRecord> {
  const db = await getDB();
  await db.put('companions', companion);
  return companion;
}

export async function deleteCompanion(companionId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['companions', 'visits'], 'readwrite');
  await tx.objectStore('companions').delete(companionId);
  // Strip removed companionId from any visits referencing it
  const allVisits = await tx.objectStore('visits').getAll();
  for (const v of allVisits) {
    if (v.companionIds.includes(companionId)) {
      await tx.objectStore('visits').put({
        ...v,
        companionIds: v.companionIds.filter((id) => id !== companionId),
      });
    }
  }
  await tx.done;
}

// ---- Map Marks ----

export async function getAllMapMarks(): Promise<Record<string, MapMarkRecord>> {
  const db = await getDB();
  const rows = await db.getAll('mapMarks');
  return Object.fromEntries(rows.map((r) => [r.regionId, r]));
}

export async function setMapMark(
  regionId: string,
  status: MapMarkStatus | null
): Promise<MapMarkRecord | null> {
  const db = await getDB();
  if (!status) {
    await db.delete('mapMarks', regionId);
    return null;
  }
  const next: MapMarkRecord = {
    regionId,
    status,
    updatedAt: Date.now(),
  };
  await db.put('mapMarks', next);
  return next;
}

// ---- Storage stats & Bulk replace ----

export async function getStorageStats(): Promise<StorageStats> {
  const db = await getDB();
  const [weiboLinks, visits, companions, mapMarks] = await Promise.all([
    db.getAll('weiboLinks'),
    db.getAll('visits'),
    db.getAll('companions'),
    db.getAll('mapMarks'),
  ]);

  const uniqueCheckedItems = new Set(visits.map((v) => v.itemId)).size;

  let quotaBytes: number | undefined;
  let usageBytes: number | undefined;
  let persisted: boolean | undefined;

  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      quotaBytes = est.quota;
      usageBytes = est.usage;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore unsupported storage APIs
  }

  return {
    weiboLinkCount: weiboLinks.length,
    checkinCount: uniqueCheckedItems,
    visitCount: visits.length,
    companionCount: companions.length,
    mapMarkCount: mapMarks.length,
    quotaBytes,
    usageBytes,
    persisted,
  };
}

function normalizeImportedVisits(
  visits?: CheckinVisitRecord[],
  legacyCheckins?: CheckinRecord[]
): CheckinVisitRecord[] {
  if (Array.isArray(visits) && visits.length > 0) {
    return visits.map((v) => ({
      id: v.id || generateRecordId('visit'),
      itemId: v.itemId,
      visitedDate:
        typeof v.visitedDate === 'string'
          ? v.visitedDate.trim()
          : formatLocalDate(v.createdAt || Date.now()),
      companionIds: Array.isArray(v.companionIds) ? v.companionIds : [],
      note: v.note,
      source: v.source || 'manual',
      createdAt: v.createdAt || Date.now(),
    }));
  }
  return (legacyCheckins || []).map((c) => ({
    id: `legacy_${c.itemId}`,
    itemId: c.itemId,
    visitedDate: c.latestVisitedDate || formatLocalDate(c.checkedAt || Date.now()),
    companionIds: [],
    source: c.source || 'manual',
    createdAt: c.checkedAt || Date.now(),
  }));
}

export async function replaceAllData(data: {
  weiboLinks: WeiboLinkRecord[];
  checkins: CheckinRecord[];
  visits?: CheckinVisitRecord[];
  companions?: CompanionRecord[];
  mapMarks?: MapMarkRecord[];
}): Promise<void> {
  const db = await getDB();
  const normalizedVisits = normalizeImportedVisits(data.visits, data.checkins);
  const tx = db.transaction(
    ['weiboLinks', 'checkins', 'visits', 'companions', 'mapMarks'],
    'readwrite'
  );
  await Promise.all([
    tx.objectStore('weiboLinks').clear(),
    tx.objectStore('checkins').clear(),
    tx.objectStore('visits').clear(),
    tx.objectStore('companions').clear(),
    tx.objectStore('mapMarks').clear(),
  ]);
  for (const w of data.weiboLinks) {
    await tx.objectStore('weiboLinks').put(w);
  }
  for (const comp of data.companions || []) {
    await tx.objectStore('companions').put(comp);
  }
  const touchedItems = new Set<string>();
  for (const v of normalizedVisits) {
    await tx.objectStore('visits').put(v);
    touchedItems.add(v.itemId);
  }
  for (const itemId of touchedItems) {
    await syncItemCheckinSummary(tx.objectStore('visits'), tx.objectStore('checkins'), itemId);
  }
  for (const m of data.mapMarks || []) {
    await tx.objectStore('mapMarks').put(m);
  }
  await tx.done;
}

export async function mergeImportedData(data: {
  weiboLinks: WeiboLinkRecord[];
  checkins: CheckinRecord[];
  visits?: CheckinVisitRecord[];
  companions?: CompanionRecord[];
  mapMarks?: MapMarkRecord[];
}): Promise<void> {
  const db = await getDB();
  const normalizedVisits = normalizeImportedVisits(data.visits, data.checkins);
  const tx = db.transaction(
    ['weiboLinks', 'checkins', 'visits', 'companions', 'mapMarks'],
    'readwrite'
  );
  for (const w of data.weiboLinks) {
    const existing = await tx.objectStore('weiboLinks').get(w.id);
    if (!existing) {
      await tx.objectStore('weiboLinks').put(w);
    }
  }
  for (const comp of data.companions || []) {
    const existing = await tx.objectStore('companions').get(comp.id);
    if (!existing) {
      await tx.objectStore('companions').put(comp);
    }
  }
  const touchedItems = new Set<string>();
  for (const v of normalizedVisits) {
    const existing = await tx.objectStore('visits').get(v.id);
    if (!existing) {
      await tx.objectStore('visits').put(v);
      touchedItems.add(v.itemId);
    }
  }
  for (const itemId of touchedItems) {
    await syncItemCheckinSummary(tx.objectStore('visits'), tx.objectStore('checkins'), itemId);
  }
  for (const m of data.mapMarks || []) {
    const existing = await tx.objectStore('mapMarks').get(m.regionId);
    if (!existing) {
      await tx.objectStore('mapMarks').put(m);
    }
  }
  await tx.done;
}
