import { useEffect, useState } from 'react';
import { getPhoto, getPhotosMap } from '../lib/db';

/**
 * Loads thumbnail object URLs for a list of photoIds and revokes them on cleanup
 * to keep iOS Safari memory usage minimal.
 */
export function useThumbUrls(photoIds: string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = photoIds.join(',');

  useEffect(() => {
    if (!photoIds.length) {
      setUrls({});
      return;
    }

    let cancelled = false;
    const created: string[] = [];

    getPhotosMap(photoIds).then((map) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const id of photoIds) {
        const rec = map.get(id);
        if (rec) {
          const u = URL.createObjectURL(rec.thumbBlob);
          created.push(u);
          next[id] = u;
        }
      }
      setUrls(next);
    });

    return () => {
      cancelled = true;
      for (const u of created) URL.revokeObjectURL(u);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return urls;
}

/**
 * Loads full-resolution object URL for a single photoId (used in Lightbox or single-photo view).
 */
export function useFullPhotoUrl(photoId: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!photoId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let created: string | null = null;

    getPhoto(photoId).then((rec) => {
      if (cancelled || !rec) return;
      created = URL.createObjectURL(rec.fullBlob);
      setUrl(created);
    });

    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [photoId]);

  return url;
}
