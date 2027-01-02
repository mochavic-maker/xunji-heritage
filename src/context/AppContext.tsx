import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { HERITAGE_LISTS, loadAllLists } from '../data/listRegistry';
import {
  compareVisitsDesc,
  getSoloColor,
  setSoloColorStorage,
} from '../lib/companions';
import {
  addVisit as dbAddVisit,
  addWeiboLink as dbAddWeiboLink,
  deleteCompanion as dbDeleteCompanion,
  deleteVisit as dbDeleteVisit,
  deleteWeiboLink as dbDeleteWeiboLink,
  getAllCheckins,
  getAllCompanions,
  getAllMapMarks,
  getAllVisits,
  getAllWeiboLinks,
  requestPersistentStorage,
  saveCompanion as dbSaveCompanion,
  setMapMark as dbSetMapMark,
  toggleCheckin as dbToggleCheckin,
  updateVisit as dbUpdateVisit,
} from '../lib/db';
import type {
  CheckinRecord,
  CheckinVisitRecord,
  CompanionRecord,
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

export interface CheckinSheetTarget {
  itemId: string;
  editVisit?: CheckinVisitRecord;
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
  visits: CheckinVisitRecord[];
  visitsByItemId: Record<string, CheckinVisitRecord[]>;
  companions: CompanionRecord[];
  companionsById: Record<string, CompanionRecord>;
  soloColor: string;
  setSoloColor: (hex: string) => void;
  mapMarks: Record<string, MapMarkRecord>;
  dataReady: boolean;

  // Actions
  refreshUserData: () => Promise<void>;
  addWeiboLink: (link: WeiboLinkRecord) => Promise<void>;
  deleteWeiboLink: (linkId: string) => Promise<void>;
  toggleCheckin: (itemId: string) => Promise<void>;
  addVisit: (visit: CheckinVisitRecord) => Promise<void>;
  updateVisit: (visit: CheckinVisitRecord) => Promise<void>;
  deleteVisit: (visitId: string) => Promise<void>;
  saveCompanion: (companion: CompanionRecord) => Promise<void>;
  deleteCompanion: (companionId: string) => Promise<void>;
  setMapMark: (regionId: string, status: MapMarkStatus | null) => Promise<void>;

  // Global overlays & cross-tab navigation
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  selectedItemId: string | null;
  openItemDetail: (itemId: string) => void;
  closeItemDetail: () => void;
  checkinSheetTarget: CheckinSheetTarget | null;
  openCheckinSheet: (itemId: string, editVisit?: CheckinVisitRecord) => void;
  closeCheckinSheet: () => void;
  companionManagerOpen: boolean;
  setCompanionManagerOpen: (open: boolean) => void;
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
  const [visits, setVisits] = useState<CheckinVisitRecord[]>([]);
  const [companions, setCompanions] = useState<CompanionRecord[]>([]);
  const [soloColor, setSoloColorState] = useState<string>(() => getSoloColor());
  const [mapMarks, setMapMarks] = useState<Record<string, MapMarkRecord>>({});
  const [dataReady, setDataReady] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('feed');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [checkinSheetTarget, setCheckinSheetTarget] = useState<CheckinSheetTarget | null>(null);
  const [companionManagerOpen, setCompanionManagerOpen] = useState(false);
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

  const setSoloColor = useCallback((hex: string) => {
    setSoloColorStorage(hex);
    setSoloColorState(hex);
  }, []);

  const refreshUserData = useCallback(async () => {
    const [loadedLinks, loadedCheckins, loadedVisits, loadedCompanions, loadedMapMarks] =
      await Promise.all([
        getAllWeiboLinks(),
        getAllCheckins(),
        getAllVisits(),
        getAllCompanions(),
        getAllMapMarks(),
      ]);
    setWeiboLinks(loadedLinks);
    setCheckins(loadedCheckins);
    setVisits(loadedVisits);
    setCompanions(loadedCompanions);
    setSoloColorState(getSoloColor());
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

  const visitsByItemId = useMemo(() => {
    const idx: Record<string, CheckinVisitRecord[]> = {};
    for (const v of visits) {
      if (!idx[v.itemId]) idx[v.itemId] = [];
      idx[v.itemId].push(v);
    }
    for (const list of Object.values(idx)) {
      list.sort(compareVisitsDesc);
    }
    return idx;
  }, [visits]);

  const companionsById = useMemo(() => {
    const map: Record<string, CompanionRecord> = {};
    for (const c of companions) {
      map[c.id] = c;
    }
    return map;
  }, [companions]);

  const addWeiboLink = useCallback(
    async (link: WeiboLinkRecord) => {
      await dbAddWeiboLink(link);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const deleteWeiboLink = useCallback(async (linkId: string) => {
    await dbDeleteWeiboLink(linkId);
    setWeiboLinks((prev) => prev.filter((l) => l.id !== linkId));
  }, []);

  const toggleCheckin = useCallback(
    async (itemId: string) => {
      await dbToggleCheckin(itemId);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const addVisit = useCallback(
    async (visit: CheckinVisitRecord) => {
      await dbAddVisit(visit);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const updateVisit = useCallback(
    async (visit: CheckinVisitRecord) => {
      await dbUpdateVisit(visit);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const deleteVisit = useCallback(
    async (visitId: string) => {
      await dbDeleteVisit(visitId);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const saveCompanion = useCallback(
    async (companion: CompanionRecord) => {
      await dbSaveCompanion(companion);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const deleteCompanion = useCallback(
    async (companionId: string) => {
      await dbDeleteCompanion(companionId);
      await refreshUserData();
    },
    [refreshUserData]
  );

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

  const openCheckinSheet = useCallback((itemId: string, editVisit?: CheckinVisitRecord) => {
    setCheckinSheetTarget({ itemId, editVisit });
  }, []);

  const closeCheckinSheet = useCallback(() => {
    setCheckinSheetTarget(null);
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
    visits,
    visitsByItemId,
    companions,
    companionsById,
    soloColor,
    setSoloColor,
    mapMarks,
    dataReady,
    refreshUserData,
    addWeiboLink,
    deleteWeiboLink,
    toggleCheckin,
    addVisit,
    updateVisit,
    deleteVisit,
    saveCompanion,
    deleteCompanion,
    setMapMark,
    activeTab,
    setActiveTab,
    selectedItemId,
    openItemDetail,
    closeItemDetail,
    checkinSheetTarget,
    openCheckinSheet,
    closeCheckinSheet,
    companionManagerOpen,
    setCompanionManagerOpen,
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
