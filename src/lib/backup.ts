import JSZip from 'jszip';
import type {
  CheckinRecord,
  CheckinVisitRecord,
  CompanionRecord,
  MapMarkRecord,
  WeiboLinkRecord,
} from '../types/heritage';
import { getSoloColor, setSoloColorStorage } from './companions';
import {
  getAllCheckins,
  getAllCompanions,
  getAllMapMarks,
  getAllVisits,
  getAllWeiboLinks,
  mergeImportedData,
  replaceAllData,
} from './db';

interface BackupManifest {
  app: 'xunji-heritage';
  version: 1 | 2 | 3 | 4;
  exportedAt: string;
  weiboLinks?: WeiboLinkRecord[];
  checkins: CheckinRecord[];
  visits?: CheckinVisitRecord[];
  companions?: CompanionRecord[];
  soloColor?: string;
  mapMarks?: MapMarkRecord[];
}

export async function exportFullBackupZip(): Promise<{ filename: string; blob: Blob }> {
  const [weiboLinks, checkinsMap, visits, companions, mapMarksMap] = await Promise.all([
    getAllWeiboLinks(),
    getAllCheckins(),
    getAllVisits(),
    getAllCompanions(),
    getAllMapMarks(),
  ]);
  const checkins = Object.values(checkinsMap);
  const mapMarks = Object.values(mapMarksMap);

  const zip = new JSZip();
  const manifest: BackupManifest = {
    app: 'xunji-heritage',
    version: 4,
    exportedAt: new Date().toISOString(),
    weiboLinks,
    checkins,
    visits,
    companions,
    soloColor: getSoloColor(),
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
): Promise<{
  weiboLinkCount: number;
  checkinCount: number;
  visitCount: number;
  companionCount: number;
  mapMarkCount: number;
}> {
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
    visits: Array.isArray(manifest.visits) ? manifest.visits : undefined,
    companions: Array.isArray(manifest.companions) ? manifest.companions : [],
    mapMarks: Array.isArray(manifest.mapMarks) ? manifest.mapMarks : [],
  };

  if (manifest.soloColor) {
    setSoloColorStorage(manifest.soloColor);
  }

  if (mode === 'replace') {
    await replaceAllData(payload);
  } else {
    await mergeImportedData(payload);
  }

  return {
    weiboLinkCount: payload.weiboLinks.length,
    checkinCount: payload.checkins.length,
    visitCount: payload.visits ? payload.visits.length : payload.checkins.length,
    companionCount: payload.companions.length,
    mapMarkCount: payload.mapMarks.length,
  };
}
