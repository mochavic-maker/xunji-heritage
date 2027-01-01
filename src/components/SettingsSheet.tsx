import React, { useEffect, useRef, useState } from 'react';
import { Download, HardDrive, ShieldCheck, Upload, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { exportFullBackupZip, importFullBackupZip, triggerFileDownload } from '../lib/backup';
import { getStorageStats } from '../lib/db';
import { formatBytes } from '../lib/imageCompressor';
import type { StorageStats } from '../types/heritage';

export const SettingsSheet: React.FC = () => {
  const { settingsOpen, setSettingsOpen, refreshUserData, showToast } = useApp();
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    getStorageStats().then(setStats);
  }, [settingsOpen]);

  if (!settingsOpen) return null;

  const handleExport = async () => {
    setBusy(true);
    try {
      const { filename, blob } = await exportFullBackupZip();
      triggerFileDownload(blob, filename);
      showToast(`已导出备份包：${filename}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出备份失败');
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerImport = (mode: 'merge' | 'replace') => {
    setImportMode(mode);
    fileInputRef.current?.click();
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (
      importMode === 'replace' &&
      !window.confirm('全量覆盖将用备份包替换当前设备上的所有动态、照片和打卡记录，确认继续吗？')
    ) {
      return;
    }

    setBusy(true);
    try {
      const res = await importFullBackupZip(file, importMode);
      await refreshUserData();
      const freshStats = await getStorageStats();
      setStats(freshStats);
      showToast(
        `已恢复 ${res.postCount} 条动态、${res.photoCount} 张照片、${res.checkinCount} 处名录、${res.mapMarkCount} 处足迹`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败，请检查备份文件');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="本机数据与备份"
      onClick={(e) => {
        if (e.target === e.currentTarget) setSettingsOpen(false);
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-header">
          <h2 className="sheet-title">本机数据与备份</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭设置"
            onClick={() => setSettingsOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="stat-cards-grid stat-cards-grid-4">
            <div className="stat-card">
              <div className="stat-card-num">{stats?.postCount ?? '—'}</div>
              <div className="stat-card-label">动态条数</div>
            </div>
            <div className="stat-card">
              <div className="stat-card-num">{stats?.photoCount ?? '—'}</div>
              <div className="stat-card-label">本机照片</div>
            </div>
            <div className="stat-card">
              <div className="stat-card-num">{stats?.checkinCount ?? '—'}</div>
              <div className="stat-card-label">名录打卡</div>
            </div>
            <div className="stat-card">
              <div className="stat-card-num">{stats?.mapMarkCount ?? '—'}</div>
              <div className="stat-card-label">地图足迹</div>
            </div>
          </div>

          <div className="settings-card">
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <HardDrive size={16} color="var(--cinnabar)" />
              本机存储状态
            </h4>
            <p style={{ marginBottom: 6 }}>
              当前照片占用本机空间：<strong>{formatBytes(stats?.photoBytes || 0)}</strong>
              （已启用 1600px 高清图 + 420px 缩略图双级压缩）。
            </p>
            <p style={{ marginBottom: 0, color: 'var(--ink-muted)' }}>
              持久化保护状态：{stats?.persisted ? '已开启持久化存储 ✓' : '浏览器默认管理（建议定期导出备份）'}
            </p>
          </div>

          <div className="settings-card">
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={16} color="var(--jade)" />
              一键备份与恢复（推荐存至 iCloud 文件）
            </h4>
            <p>
              因为没有服务器、数据全部保存在 iPhone 本机，建议每次出游打卡后点一下导出，把单个
              <code>.zip</code> 备份包存到 iPhone「文件 / iCloud 云盘」，换机或清理缓存也能无损恢复。
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={handleImportFile}
            />

            <div className="settings-btn-stack">
              <button
                id="export-backup-btn"
                type="button"
                className="primary-cta"
                disabled={busy}
                onClick={handleExport}
                style={{ width: '100%' }}
              >
                <Download size={16} />
                {busy ? '打包处理中…' : '导出完整备份 (.zip)'}
              </button>

              <button
                id="import-merge-btn"
                type="button"
                className="secondary-cta"
                disabled={busy}
                onClick={() => handleTriggerImport('merge')}
                style={{ width: '100%' }}
              >
                <Upload size={15} />
                从备份合并导入（保留现有记录）
              </button>

              <button
                id="import-replace-btn"
                type="button"
                className="secondary-cta"
                disabled={busy}
                onClick={() => handleTriggerImport('replace')}
                style={{ width: '100%', color: 'var(--cinnabar)' }}
              >
                <Upload size={15} />
                从备份全量覆盖恢复
              </button>
            </div>
          </div>

          <div className="settings-card" style={{ marginBottom: 0 }}>
            <h4>iPhone 使用小贴士</h4>
            <p style={{ marginBottom: 0 }}>
              在 Safari 底部点「分享」→「添加到主屏幕」，即可作为全屏独立 App 使用，支持无网离线打卡与翻看九宫格；切勿轻易删除主屏幕图标，删前请先导出备份。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
