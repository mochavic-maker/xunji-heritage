import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { HERITAGE_LISTS, loadAllLists } from '../data/listRegistry';
import {
  deletePost as dbDeletePost,
  getAllCheckins,
  getAllMapMarks,
  getAllPosts,
  requestPersistentStorage,
  savePost as dbSavePost,
  setMapMark as dbSetMapMark,
  toggleCheckin as dbToggleCheckin,
} from '../lib/db';
import type {
  CheckinRecord,
  HeritageItem,
  MapMarkRecord,
  MapMarkStatus,
  PhotoRecord,
  PostRecord,
} from '../types/heritage';

export type ActiveTab = 'feed' | 'lists' | 'map';

export interface LightboxState {
  photoIds: string[];
  index: number;
}

export interface ComposerLaunchState {
  editingPost?: PostRecord;
  prelinkedItemIds?: string[];
}

interface AppContextValue {
  // Heritage datasets
  listsById: Record<string, HeritageItem[]>;
  itemsById: Record<string, HeritageItem>;
  allItems: HeritageItem[];
  listsLoading: boolean;
  listsError: string | null;

  // User data (IndexedDB)
  posts: PostRecord[];
  checkins: Record<string, CheckinRecord>;
  mapMarks: Record<string, MapMarkRecord>;
  postsByItemId: Record<string, PostRecord[]>;
  dataReady: boolean;

  // Actions
  refreshUserData: () => Promise<void>;
  savePost: (post: PostRecord, newPhotos?: PhotoRecord[], removedPhotoIds?: string[]) => Promise<void>;
  deletePost: (postId: string) => Promise<void>;
  toggleCheckin: (itemId: string) => Promise<void>;
  setMapMark: (regionId: string, status: MapMarkStatus | null) => Promise<void>;

  // Global overlays & cross-tab navigation
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  selectedItemId: string | null;
  openItemDetail: (itemId: string) => void;
  closeItemDetail: () => void;
  pendingMapItemId: string | null;
  locateItemOnMap: (itemId: string) => void;
  clearPendingMapItem: () => void;
  composerState: ComposerLaunchState | null;
  openComposer: (opts?: ComposerLaunchState) => void;
  closeComposer: () => void;
  lightbox: LightboxState | null;
  openLightbox: (photoIds: string[], index: number) => void;
  closeLightbox: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [listsById, setListsById] = useState<Record<string, HeritageItem[]>>({});
  const [listsLoading, setListsLoading] = useState(true);
  const [listsError, setListsError] = useState<string | null>(null);

  const [posts, setPosts] = useState<PostRecord[]>([]);
  const [checkins, setCheckins] = useState<Record<string, CheckinRecord>>({});
  const [mapMarks, setMapMarks] = useState<Record<string, MapMarkRecord>>({});
  const [dataReady, setDataReady] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('feed');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [pendingMapItemId, setPendingMapItemId] = useState<string | null>(null);
  const [composerState, setComposerState] = useState<ComposerLaunchState | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
    const [loadedPosts, loadedCheckins, loadedMapMarks] = await Promise.all([
      getAllPosts(),
      getAllCheckins(),
      getAllMapMarks(),
    ]);
    setPosts(loadedPosts);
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

  const postsByItemId = useMemo(() => {
    const idx: Record<string, PostRecord[]> = {};
    for (const post of posts) {
      for (const itemId of post.linkedItemIds) {
        if (!idx[itemId]) idx[itemId] = [];
        idx[itemId].push(post);
      }
    }
    return idx;
  }, [posts]);

  const savePost = useCallback(
    async (post: PostRecord, newPhotos: PhotoRecord[] = [], removedPhotoIds: string[] = []) => {
      await dbSavePost(post, newPhotos, removedPhotoIds);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const deletePost = useCallback(
    async (postId: string) => {
      await dbDeletePost(postId);
      await refreshUserData();
    },
    [refreshUserData]
  );

  const toggleCheckin = useCallback(
    async (itemId: string) => {
      const next = await dbToggleCheckin(itemId);
      setCheckins((prev) => {
        const copy = { ...prev };
        if (next) copy[itemId] = next;
        else delete copy[itemId];
        return copy;
      });
    },
    []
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

  const locateItemOnMap = useCallback((itemId: string) => {
    setSelectedItemId(null);
    setPendingMapItemId(itemId);
    setActiveTab('map');
  }, []);

  const clearPendingMapItem = useCallback(() => {
    setPendingMapItemId(null);
  }, []);

  const openComposer = useCallback((opts: ComposerLaunchState = {}) => {
    setComposerState(opts);
  }, []);

  const closeComposer = useCallback(() => {
    setComposerState(null);
  }, []);

  const openLightbox = useCallback((photoIds: string[], index: number) => {
    setLightbox({ photoIds, index });
  }, []);

  const closeLightbox = useCallback(() => {
    setLightbox(null);
  }, []);

  const value: AppContextValue = {
    listsById,
    itemsById,
    allItems,
    listsLoading,
    listsError,
    posts,
    checkins,
    mapMarks,
    postsByItemId,
    dataReady,
    refreshUserData,
    savePost,
    deletePost,
    toggleCheckin,
    setMapMark,
    activeTab,
    setActiveTab,
    selectedItemId,
    openItemDetail,
    closeItemDetail,
    pendingMapItemId,
    locateItemOnMap,
    clearPendingMapItem,
    composerState,
    openComposer,
    closeComposer,
    lightbox,
    openLightbox,
    closeLightbox,
    settingsOpen,
    setSettingsOpen,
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
