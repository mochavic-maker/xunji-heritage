import React, { useEffect, useRef, useState } from 'react';
import { Download, HardDrive, ShieldCheck, Upload, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { exportFullBackupZip, importFullBackupZip, triggerFileDownload } from '../lib/backup';
import { getStorageStats } from '../lib/db';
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
      !window.confirm('全量覆盖将用备份包替换当前设备上的所有微博绑定、打卡记录和地图足迹，确认继续吗？')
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
        `已恢复 ${res.weiboLinkCount} 条微博绑定、${res.checkinCount} 处名录、${res.mapMarkCount} 处足迹`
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
          <div className="stat-cards-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            <div className="stat-card">
              <div className="stat-card-num">{stats?.checkinCount ?? '—'}</div>
              <div className="stat-card-label">名录打卡</div>
            </div>
            <div className="stat-card">
              <div className="stat-card-num">{stats?.weiboLinkCount ?? '—'}</div>
              <div className="stat-card-label">绑定微博</div>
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
              所有打卡记录、地图足迹与微博关联链接均保存在本机 IndexedDB 中，体积极轻量、无需服务器且完全离线可用。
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
              因为没有服务器、数据全部保存在 iPhone 本机，建议出游打卡后点一下导出，把
              <code>.zip</code> 备份包存到 iPhone「文件 / iCloud 云盘」，换机或清理缓存也能无损恢复（兼容旧版备份包）。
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
              在 Safari 底部点「分享」→「添加到主屏幕」，即可作为全屏独立 App 使用；在任意词条详情中粘贴微博链接即可绑定并一键跳回微博查看图文。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
