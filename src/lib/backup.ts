import JSZip from 'jszip';
import type { CheckinRecord, MapMarkRecord, PhotoRecord, PostRecord } from '../types/heritage';
import {
  getAllCheckins,
  getAllMapMarks,
  getAllPhotos,
  getAllPosts,
  mergeImportedData,
  replaceAllData,
} from './db';

interface BackupPhotoMeta {
  id: string;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: number;
}

interface BackupManifest {
  app: 'xunji-heritage';
  version: 1 | 2;
  exportedAt: string;
  posts: PostRecord[];
  checkins: CheckinRecord[];
  mapMarks?: MapMarkRecord[];
  photos: BackupPhotoMeta[];
}

export async function exportFullBackupZip(): Promise<{ filename: string; blob: Blob }> {
  const [posts, photos, checkinsMap, mapMarksMap] = await Promise.all([
    getAllPosts(),
    getAllPhotos(),
    getAllCheckins(),
    getAllMapMarks(),
  ]);
  const checkins = Object.values(checkinsMap);
  const mapMarks = Object.values(mapMarksMap);

  const zip = new JSZip();
  const manifest: BackupManifest = {
    app: 'xunji-heritage',
    version: 2,
    exportedAt: new Date().toISOString(),
    posts,
    checkins,
    mapMarks,
    photos: photos.map((p) => ({
      id: p.id,
      width: p.width,
      height: p.height,
      sizeBytes: p.sizeBytes,
      createdAt: p.createdAt,
    })),
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  const photosFolder = zip.folder('photos');
  if (photosFolder) {
    for (const photo of photos) {
      photosFolder.file(`${photo.id}_full.jpg`, photo.fullBlob);
      photosFolder.file(`${photo.id}_thumb.jpg`, photo.thumbBlob);
    }
  }

  // Store-only (no re-compressing JPEGs) makes ZIP generation instant on iPhone
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE',
  });

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const filename = `寻迹备份-${stamp}.zip`;

  return { filename, blob };
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function importFullBackupZip(
  file: File,
  mode: 'merge' | 'replace'
): Promise<{ postCount: number; photoCount: number; checkinCount: number; mapMarkCount: number }> {
  const zip = await JSZip.loadAsync(file);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('备份文件无效：缺少 manifest.json');
  }

  const rawText = await manifestFile.async('string');
  const manifest = JSON.parse(rawText) as BackupManifest;
  if (manifest.app !== 'xunji-heritage' || !Array.isArray(manifest.posts)) {
    throw new Error('备份文件格式不匹配，请选择「寻迹」导出的 .zip 备份包');
  }

  const photos: PhotoRecord[] = [];
  for (const meta of manifest.photos || []) {
    const fullEntry = zip.file(`photos/${meta.id}_full.jpg`);
    const thumbEntry = zip.file(`photos/${meta.id}_thumb.jpg`);
    if (!fullEntry || !thumbEntry) continue;
    const [fullArr, thumbArr] = await Promise.all([
      fullEntry.async('arraybuffer'),
      thumbEntry.async('arraybuffer'),
    ]);
    const fullBlob = new Blob([fullArr], { type: 'image/jpeg' });
    const thumbBlob = new Blob([thumbArr], { type: 'image/jpeg' });
    photos.push({
      id: meta.id,
      fullBlob,
      thumbBlob,
      width: meta.width,
      height: meta.height,
      sizeBytes: fullBlob.size + thumbBlob.size,
      createdAt: meta.createdAt || Date.now(),
    });
  }

  const payload = {
    posts: manifest.posts || [],
    checkins: manifest.checkins || [],
    mapMarks: Array.isArray(manifest.mapMarks) ? manifest.mapMarks : [],
    photos,
  };

  if (mode === 'replace') {
    await replaceAllData(payload);
  } else {
    await mergeImportedData(payload);
  }

  return {
    postCount: payload.posts.length,
    photoCount: photos.length,
    checkinCount: payload.checkins.length,
    mapMarkCount: payload.mapMarks.length,
  };
}
