export interface HeritageListMeta {
  id: string;
  name: string;
  shortName: string;
  subtitle: string;
  totalCount: number;
  dataUrl: string;
  /** Thematic badge accent style key */
  theme: 'cinnabar' | 'bronze' | 'jade' | 'indigo' | 'plum';
  filterLabels: {
    group1: string;
    group2: string;
    group3: string;
  };
}

export interface RawHeritageItem {
  id: string;
  name: string;
  subName?: string;
  group1: string;
  group2: string;
  group3?: string;
  location?: string;
  eraOrYear?: string;
  batch?: string;
  desc?: string;
  tags?: string[];
  searchText?: string;
}

export interface HeritageItem extends RawHeritageItem {
  listId: string;
  /** Pre-computed lowercase search haystack for fast mobile filtering */
  _haystack: string;
}

export interface PhotoRecord {
  id: string;
  thumbBlob: Blob;
  fullBlob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: number;
}

export interface PostRecord {
  id: string;
  content: string;
  photoIds: string[];
  linkedItemIds: string[];
  locationText?: string;
  /** YYYY-MM-DD display date (defaults to today, editable for retroactive trips) */
  visitDate: string;
  createdAt: number;
  updatedAt: number;
}

export interface CheckinRecord {
  itemId: string;
  checkedAt: number;
  source: 'manual' | 'post';
}

export interface StorageStats {
  postCount: number;
  photoCount: number;
  checkinCount: number;
  photoBytes: number;
  quotaBytes?: number;
  usageBytes?: number;
  persisted?: boolean;
}
