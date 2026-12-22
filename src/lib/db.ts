import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CheckinRecord, PhotoRecord, PostRecord, StorageStats } from '../types/heritage';

interface XunjiDBSchema extends DBSchema {
  posts: {
    key: string;
    value: PostRecord;
    indexes: { 'by-created': number };
  };
  photos: {
    key: string;
    value: PhotoRecord;
  };
  checkins: {
    key: string;
    value: CheckinRecord;
  };
}

const DB_NAME = 'xunji-heritage-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<XunjiDBSchema>> | null = null;

export function getDB(): Promise<IDBPDatabase<XunjiDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<XunjiDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('posts')) {
          const postStore = db.createObjectStore('posts', { keyPath: 'id' });
          postStore.createIndex('by-created', 'createdAt');
        }
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('checkins')) {
          db.createObjectStore('checkins', { keyPath: 'itemId' });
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

// ---- Posts ----

export async function getAllPosts(): Promise<PostRecord[]> {
  const db = await getDB();
  const posts = await db.getAll('posts');
  return posts.sort((a, b) => {
    if (a.visitDate !== b.visitDate) return b.visitDate.localeCompare(a.visitDate);
    return b.createdAt - a.createdAt;
  });
}

export async function savePost(
  post: PostRecord,
  newPhotos: PhotoRecord[] = [],
  removedPhotoIds: string[] = []
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['posts', 'photos', 'checkins'], 'readwrite');
  const postStore = tx.objectStore('posts');
  const photoStore = tx.objectStore('photos');
  const checkinStore = tx.objectStore('checkins');

  for (const photo of newPhotos) {
    await photoStore.put(photo);
  }
  for (const oldId of removedPhotoIds) {
    await photoStore.delete(oldId);
  }
  await postStore.put(post);

  // Auto-mark every linked heritage item as checked in
  const now = Date.now();
  for (const itemId of post.linkedItemIds) {
    const existing = await checkinStore.get(itemId);
    if (!existing) {
      await checkinStore.put({
        itemId,
        checkedAt: now,
        source: 'post',
      });
    }
  }

  await tx.done;
}

export async function deletePost(postId: string): Promise<void> {
  const db = await getDB();
  const existing = await db.get('posts', postId);
  if (!existing) return;

  const tx = db.transaction(['posts', 'photos'], 'readwrite');
  await tx.objectStore('posts').delete(postId);
  for (const photoId of existing.photoIds) {
    await tx.objectStore('photos').delete(photoId);
  }
  await tx.done;
}

// ---- Photos ----

export async function getPhoto(photoId: string): Promise<PhotoRecord | undefined> {
  const db = await getDB();
  return db.get('photos', photoId);
}

export async function getPhotosMap(photoIds: string[]): Promise<Map<string, PhotoRecord>> {
  const db = await getDB();
  const map = new Map<string, PhotoRecord>();
  await Promise.all(
    photoIds.map(async (id) => {
      const rec = await db.get('photos', id);
      if (rec) map.set(id, rec);
    })
  );
  return map;
}

export async function getAllPhotos(): Promise<PhotoRecord[]> {
  const db = await getDB();
  return db.getAll('photos');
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

// ---- Storage stats & Bulk replace ----

export async function getStorageStats(): Promise<StorageStats> {
  const db = await getDB();
  const [posts, photos, checkins] = await Promise.all([
    db.getAll('posts'),
    db.getAll('photos'),
    db.getAll('checkins'),
  ]);
  const photoBytes = photos.reduce((acc, p) => acc + (p.sizeBytes || 0), 0);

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
    postCount: posts.length,
    photoCount: photos.length,
    checkinCount: checkins.length,
    photoBytes,
    quotaBytes,
    usageBytes,
    persisted,
  };
}

export async function replaceAllData(data: {
  posts: PostRecord[];
  photos: PhotoRecord[];
  checkins: CheckinRecord[];
}): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['posts', 'photos', 'checkins'], 'readwrite');
  await Promise.all([
    tx.objectStore('posts').clear(),
    tx.objectStore('photos').clear(),
    tx.objectStore('checkins').clear(),
  ]);
  for (const p of data.photos) {
    await tx.objectStore('photos').put(p);
  }
  for (const post of data.posts) {
    await tx.objectStore('posts').put(post);
  }
  for (const c of data.checkins) {
    await tx.objectStore('checkins').put(c);
  }
  await tx.done;
}

export async function mergeImportedData(data: {
  posts: PostRecord[];
  photos: PhotoRecord[];
  checkins: CheckinRecord[];
}): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['posts', 'photos', 'checkins'], 'readwrite');
  for (const p of data.photos) {
    await tx.objectStore('photos').put(p);
  }
  for (const post of data.posts) {
    await tx.objectStore('posts').put(post);
  }
  for (const c of data.checkins) {
    const existing = await tx.objectStore('checkins').get(c.itemId);
    if (!existing) {
      await tx.objectStore('checkins').put(c);
    }
  }
  await tx.done;
}
