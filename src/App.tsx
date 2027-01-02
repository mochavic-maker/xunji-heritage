import React from 'react';
import { BookMarked, Compass, HardDrive, Map as MapIcon, Plus } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { CheckinSheet } from './components/CheckinSheet';
import { CompanionManagerSheet } from './components/CompanionManagerSheet';
import { FeedTab } from './components/FeedTab';
import { ItemDetailSheet } from './components/ItemDetailSheet';
import { ListsTab } from './components/ListsTab';
import { MapTab } from './components/MapTab';
import { SettingsSheet } from './components/SettingsSheet';
import { WeiboBindSheet } from './components/WeiboBindSheet';

const AppShell: React.FC = () => {
  const { activeTab, setActiveTab, setSettingsOpen, setWeiboBindOpen, toastMessage } = useApp();
  const isMapTab = activeTab === 'map';

  return (
    <div className={`app-shell ${isMapTab ? 'map-mode' : ''}`}>
      {!isMapTab && (
        <header className="top-header">
          <div className="top-header-row">
            <div className="brand-lockup">
              <div className="brand-seal" aria-hidden="true">
                寻
              </div>
              <div>
                <h1 className="brand-title">寻迹</h1>
                <div className="brand-sub">
                  {activeTab === 'feed' ? '打卡时间轴与文博手账' : '九大文化遗产名录与足迹地图'}
                </div>
              </div>
            </div>

            <div className="header-actions">
              <button
                id="header-bind-weibo-btn"
                type="button"
                className="header-compose-btn"
                onClick={() => setWeiboBindOpen(true)}
              >
                <Plus size={15} strokeWidth={2.5} />
                绑微博
              </button>
              <button
                id="header-backup-btn"
                type="button"
                className="icon-btn"
                aria-label="本机数据与备份"
                title="本机数据与备份"
                onClick={() => setSettingsOpen(true)}
              >
                <HardDrive size={17} />
              </button>
            </div>
          </div>
        </header>
      )}

      <main className={`main-content ${isMapTab ? 'map-main' : ''}`}>
        {activeTab === 'feed' && <FeedTab />}
        {activeTab === 'lists' && <ListsTab />}
        {activeTab === 'map' && <MapTab />}
      </main>

      <nav className={`bottom-tabbar ${isMapTab ? 'map-tabbar' : ''}`} aria-label="主导航">
        <button
          id="nav-tab-feed"
          type="button"
          className={`tab-btn ${activeTab === 'feed' ? 'active' : ''}`}
          onClick={() => setActiveTab('feed')}
        >
          <Compass size={21} strokeWidth={activeTab === 'feed' ? 2.3 : 1.8} />
          <span>动态</span>
        </button>

        <button
          id="nav-tab-lists"
          type="button"
          className={`tab-btn ${activeTab === 'lists' ? 'active' : ''}`}
          onClick={() => setActiveTab('lists')}
        >
          <BookMarked size={21} strokeWidth={activeTab === 'lists' ? 2.3 : 1.8} />
          <span>名录</span>
        </button>

        <button
          id="nav-tab-map"
          type="button"
          className={`tab-btn ${activeTab === 'map' ? 'active' : ''}`}
          onClick={() => setActiveTab('map')}
        >
          <MapIcon size={21} strokeWidth={activeTab === 'map' ? 2.3 : 1.8} />
          <span>地图</span>
        </button>
      </nav>

      {/* Overlays */}
      <WeiboBindSheet />
      <ItemDetailSheet />
      <SettingsSheet />
      <CheckinSheet />
      <CompanionManagerSheet />

      {toastMessage && (
        <div className="toast-pill" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}

export default App;
