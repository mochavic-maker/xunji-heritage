export interface HeritageListMeta {
  id: string;
  name: string;
  shortName: string;
  subtitle: string;
  totalCount: number;
  dataUrl: string;
  /** Thematic badge accent style key */
  theme: 'cinnabar' | 'bronze' | 'jade' | 'indigo' | 'plum' | 'celadon' | 'slate' | 'ochre';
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
  /** Pre-computed leaf administrative region IDs matching the vector map (e.g. "cn:110101", "adm1:JP-29", "world:250") */
  regionIds?: string[];
  /** WGS-84 latitude */
  lat?: number;
  /** WGS-84 longitude */
  lng?: number;
  /** Coordinate accuracy level: exact monument/site, museum/temple venue, or admin region centroid */
  coordPrecision?: 'exact' | 'venue' | 'region';
  /** Museum, temple, or custody institution name for same-venue grouping on the map */
  venue?: string;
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

export type MapMarkStatus = 'been' | 'lived' | 'want';

export interface MapMarkRecord {
  /** Region ID: "world:156", "cn:370000" (province), "cn:370200" (city), "cn:110105" (municipality district) */
  regionId: string;
  status: MapMarkStatus;
  updatedAt: number;
}

export interface StorageStats {
  postCount: number;
  photoCount: number;
  checkinCount: number;
  mapMarkCount: number;
  photoBytes: number;
  quotaBytes?: number;
  usageBytes?: number;
  persisted?: boolean;
}
