import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { HERITAGE_LISTS, loadAllLists } from '../data/listRegistry';
import {
  addWeiboLink as dbAddWeiboLink,
  deleteWeiboLink as dbDeleteWeiboLink,
  getAllCheckins,
  getAllMapMarks,
  getAllWeiboLinks,
  requestPersistentStorage,
  setMapMark as dbSetMapMark,
  toggleCheckin as dbToggleCheckin,
} from '../lib/db';
import type {
  CheckinRecord,
  HeritageItem,
  HeritagePoint,
  MapMarkRecord,
  MapMarkStatus,
  WeiboLinkRecord,
} from '../types/heritage';

export type ActiveTab = 'feed' | 'lists' | 'map';

export interface PendingMapTarget {
  itemId: string;
  point?: HeritagePoint;
}

interface AppContextValue {
  // Heritage datasets
  listsById: Record<string, HeritageItem[]>;
  itemsById: Record<string, HeritageItem>;
  allItems: HeritageItem[];
  listsLoading: boolean;
  listsError: string | null;

  // User data (IndexedDB)
  weiboLinks: WeiboLinkRecord[];
  weiboLinksByItemId: Record<string, WeiboLinkRecord[]>;
  checkins: Record<string, CheckinRecord>;
  mapMarks: Record<string, MapMarkRecord>;
  dataReady: boolean;

  // Actions
  refreshUserData: () => Promise<void>;
  addWeiboLink: (link: WeiboLinkRecord) => Promise<void>;
  deleteWeiboLink: (linkId: string) => Promise<void>;
  toggleCheckin: (itemId: string) => Promise<void>;
  setMapMark: (regionId: string, status: MapMarkStatus | null) => Promise<void>;

  // Global overlays & cross-tab navigation
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  selectedItemId: string | null;
  openItemDetail: (itemId: string) => void;
  closeItemDetail: () => void;
  pendingMapTarget: PendingMapTarget | null;
  locateItemOnMap: (itemId: string, point?: HeritagePoint) => void;
  clearPendingMapItem: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  weiboBindOpen: boolean;
  setWeiboBindOpen: (open: boolean) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [listsById, setListsById] = useState<Record<string, HeritageItem[]>>({});
  const [listsLoading, setListsLoading] = useState(true);
  const [listsError, setListsError] = useState<string | null>(null);

  const [weiboLinks, setWeiboLinks] = useState<WeiboLinkRecord[]>([]);
  const [checkins, setCheckins] = useState<Record<string, CheckinRecord>>({});
  const [mapMarks, setMapMarks] = useState<Record<string, MapMarkRecord>>({});
  const [dataReady, setDataReady] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('feed');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [pendingMapTarget, setPendingMapTarget] = useState<PendingMapTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [weiboBindOpen, setWeiboBindOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const refreshUserData = useCallback(async () => {
    const [loadedLinks, loadedCheckins, loadedMapMarks] = await Promise.all([
      getAllWeiboLinks(),
      getAllCheckins(),
      getAllMapMarks(),
    ]);
    setWeiboLinks(loadedLinks);
    setCheckins(loadedCheckins);
    setMapMarks(loadedMapMarks);
    setDataReady(true);
  }, []);

  useEffect(() => {
    requestPersistentStorage();
    refreshUserData();

    let cancelled = false;
    loadAllLists()
      .then((loaded) => {
        if (cancelled) return;
        setListsById(loaded);
        setListsLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setListsError(err instanceof Error ? err.message : '加载文化遗产名录失败');
        setListsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [refreshUserData]);

  const { itemsById, allItems } = useMemo(() => {
    const map: Record<string, HeritageItem> = {};
    const flat: HeritageItem[] = [];
    for (const meta of HERITAGE_LISTS) {
      const arr = listsById[meta.id] || [];
      for (const item of arr) {
        map[item.id] = item;
        flat.push(item);
      }
    }
    return { itemsById: map, allItems: flat };
  }, [listsById]);

  const weiboLinksByItemId = useMemo(() => {
    const idx: Record<string, WeiboLinkRecord[]> = {};
    for (const link of weiboLinks) {
      if (!idx[link.itemId]) idx[link.itemId] = [];
      idx[link.itemId].push(link);
    }
    return idx;
  }, [weiboLinks]);

  const addWeiboLink = useCallback(
    async (link: WeiboLinkRecord) => {
      await dbAddWeiboLink(link);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const deleteWeiboLink = useCallback(
    async (linkId: string) => {
      await dbDeleteWeiboLink(linkId);
      setWeiboLinks((prev) => prev.filter((l) => l.id !== linkId));
    },
    []
  );

  const toggleCheckin = useCallback(async (itemId: string) => {
    const next = await dbToggleCheckin(itemId);
    setCheckins((prev) => {
      const copy = { ...prev };
      if (next) copy[itemId] = next;
      else delete copy[itemId];
      return copy;
    });
  }, []);

  const setMapMark = useCallback(async (regionId: string, status: MapMarkStatus | null) => {
    const next = await dbSetMapMark(regionId, status);
    setMapMarks((prev) => {
      const copy = { ...prev };
      if (next) copy[regionId] = next;
      else delete copy[regionId];
      return copy;
    });
  }, []);

  const openItemDetail = useCallback((itemId: string) => {
    setSelectedItemId(itemId);
  }, []);

  const closeItemDetail = useCallback(() => {
    setSelectedItemId(null);
  }, []);

  const locateItemOnMap = useCallback((itemId: string, point?: HeritagePoint) => {
    setSelectedItemId(null);
    setPendingMapTarget({ itemId, point });
    setActiveTab('map');
  }, []);

  const clearPendingMapItem = useCallback(() => {
    setPendingMapTarget(null);
  }, []);

  const value: AppContextValue = {
    listsById,
    itemsById,
    allItems,
    listsLoading,
    listsError,
    weiboLinks,
    weiboLinksByItemId,
    checkins,
    mapMarks,
    dataReady,
    refreshUserData,
    addWeiboLink,
    deleteWeiboLink,
    toggleCheckin,
    setMapMark,
    activeTab,
    setActiveTab,
    selectedItemId,
    openItemDetail,
    closeItemDetail,
    pendingMapTarget,
    locateItemOnMap,
    clearPendingMapItem,
    settingsOpen,
    setSettingsOpen,
    weiboBindOpen,
    setWeiboBindOpen,
    toastMessage,
    showToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
