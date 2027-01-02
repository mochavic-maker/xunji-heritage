import JSZip from 'jszip';
import type { CheckinRecord, MapMarkRecord, WeiboLinkRecord } from '../types/heritage';
import {
  getAllCheckins,
  getAllMapMarks,
  getAllWeiboLinks,
  mergeImportedData,
  replaceAllData,
} from './db';

interface BackupManifest {
  app: 'xunji-heritage';
  version: 1 | 2 | 3;
  exportedAt: string;
  weiboLinks?: WeiboLinkRecord[];
  checkins: CheckinRecord[];
  mapMarks?: MapMarkRecord[];
}

export async function exportFullBackupZip(): Promise<{ filename: string; blob: Blob }> {
  const [weiboLinks, checkinsMap, mapMarksMap] = await Promise.all([
    getAllWeiboLinks(),
    getAllCheckins(),
    getAllMapMarks(),
  ]);
  const checkins = Object.values(checkinsMap);
  const mapMarks = Object.values(mapMarksMap);

  const zip = new JSZip();
  const manifest: BackupManifest = {
    app: 'xunji-heritage',
    version: 3,
    exportedAt: new Date().toISOString(),
    weiboLinks,
    checkins,
    mapMarks,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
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
): Promise<{ weiboLinkCount: number; checkinCount: number; mapMarkCount: number }> {
  const zip = await JSZip.loadAsync(file);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('备份文件无效：缺少 manifest.json');
  }

  const rawText = await manifestFile.async('string');
  const manifest = JSON.parse(rawText) as BackupManifest;
  if (manifest.app !== 'xunji-heritage' || !Array.isArray(manifest.checkins)) {
    throw new Error('备份文件格式不匹配，请选择「寻迹」导出的 .zip 备份包');
  }

  const payload = {
    weiboLinks: Array.isArray(manifest.weiboLinks) ? manifest.weiboLinks : [],
    checkins: manifest.checkins || [],
    mapMarks: Array.isArray(manifest.mapMarks) ? manifest.mapMarks : [],
  };

  if (mode === 'replace') {
    await replaceAllData(payload);
  } else {
    await mergeImportedData(payload);
  }

  return {
    weiboLinkCount: payload.weiboLinks.length,
    checkinCount: payload.checkins.length,
    mapMarkCount: payload.mapMarks.length,
  };
}
