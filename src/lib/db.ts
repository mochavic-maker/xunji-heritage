import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  CheckinRecord,
  MapMarkRecord,
  MapMarkStatus,
  StorageStats,
  WeiboLinkRecord,
} from '../types/heritage';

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
  mapMarks: {
    key: string;
    value: MapMarkRecord;
  };
}

const DB_NAME = 'xunji-heritage-db';
const DB_VERSION = 3;

let dbPromise: Promise<IDBPDatabase<XunjiDBSchema>> | null = null;

export function getDB(): Promise<IDBPDatabase<XunjiDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<XunjiDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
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
      },
    });
  }
  return dbPromise;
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
  const tx = db.transaction(['weiboLinks', 'checkins'], 'readwrite');
  await tx.objectStore('weiboLinks').put(link);

  // Automatically mark the linked heritage item as checked-in
  const existing = await tx.objectStore('checkins').get(link.itemId);
  if (!existing) {
    await tx.objectStore('checkins').put({
      itemId: link.itemId,
      checkedAt: link.createdAt,
      source: 'weibo',
    });
  }
  await tx.done;
}

export async function deleteWeiboLink(linkId: string): Promise<void> {
  const db = await getDB();
  await db.delete('weiboLinks', linkId);
}

// ---- Checkins ----

export async function getAllCheckins(): Promise<Record<string, CheckinRecord>> {
  const db = await getDB();
  const rows = await db.getAll('checkins');
  return Object.fromEntries(rows.map((r) => [r.itemId, r]));
}

export async function toggleCheckin(itemId: string): Promise<CheckinRecord | null> {
  const db = await getDB();
  const existing = await db.get('checkins', itemId);
  if (existing) {
    await db.delete('checkins', itemId);
    return null;
  }
  const next: CheckinRecord = {
    itemId,
    checkedAt: Date.now(),
    source: 'manual',
  };
  await db.put('checkins', next);
  return next;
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
  const [weiboLinks, checkins, mapMarks] = await Promise.all([
    db.getAll('weiboLinks'),
    db.getAll('checkins'),
    db.getAll('mapMarks'),
  ]);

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
    checkinCount: checkins.length,
    mapMarkCount: mapMarks.length,
    quotaBytes,
    usageBytes,
    persisted,
  };
}

export async function replaceAllData(data: {
  weiboLinks: WeiboLinkRecord[];
  checkins: CheckinRecord[];
  mapMarks?: MapMarkRecord[];
}): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['weiboLinks', 'checkins', 'mapMarks'], 'readwrite');
  await Promise.all([
    tx.objectStore('weiboLinks').clear(),
    tx.objectStore('checkins').clear(),
    tx.objectStore('mapMarks').clear(),
  ]);
  for (const w of data.weiboLinks) {
    await tx.objectStore('weiboLinks').put(w);
  }
  for (const c of data.checkins) {
    await tx.objectStore('checkins').put(c);
  }
  for (const m of data.mapMarks || []) {
    await tx.objectStore('mapMarks').put(m);
  }
  await tx.done;
}

export async function mergeImportedData(data: {
  weiboLinks: WeiboLinkRecord[];
  checkins: CheckinRecord[];
  mapMarks?: MapMarkRecord[];
}): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['weiboLinks', 'checkins', 'mapMarks'], 'readwrite');
  for (const w of data.weiboLinks) {
    const existing = await tx.objectStore('weiboLinks').get(w.id);
    if (!existing) {
      await tx.objectStore('weiboLinks').put(w);
    }
  }
  for (const c of data.checkins) {
    const existing = await tx.objectStore('checkins').get(c.itemId);
    if (!existing) {
      await tx.objectStore('checkins').put(c);
    }
  }
  for (const m of data.mapMarks || []) {
    const existing = await tx.objectStore('mapMarks').get(m.regionId);
    if (!existing) {
      await tx.objectStore('mapMarks').put(m);
    }
  }
  await tx.done;
}
