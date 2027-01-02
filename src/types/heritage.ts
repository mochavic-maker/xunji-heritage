export interface HeritageListMeta {
  id: string;
  name: string;
  shortName: string;
  subtitle: string;
  totalCount: number;
  dataUrl: string;
  /** Thematic badge accent style key */
  theme: 'cinnabar' | 'bronze' | 'jade' | 'indigo' | 'plum' | 'celadon' | 'slate' | 'ochre' | 'teal';
  filterLabels: {
    group1: string;
    group2: string;
    group3: string;
  };
}

export interface HeritagePoint {
  /** Sub-site / component name (e.g. "北京故宫", "沈阳故宫", "明十三陵") */
  name?: string;
  lat: number;
  lng: number;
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
  /** WGS-84 latitude (primary / canonical point) */
  lat?: number;
  /** WGS-84 longitude (primary / canonical point) */
  lng?: number;
  /** Multiple WGS-84 component coordinates for serial / cross-region heritage items */
  points?: HeritagePoint[];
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

export interface WeiboLinkRecord {
  id: string;
  itemId: string;
  /** Normalized Weibo post URL (e.g. https://weibo.com/6768684837/5381157883216911) */
  url: string;
  /** Optional short note or pasted share caption */
  note?: string;
  uid?: string;
  mid?: string;
  createdAt: number;
}

export interface CompanionRecord {
  id: string;
  name: string;
  /** Custom hex fill color for companion tags & compact mode visit date boxes */
  color: string;
  createdAt: number;
}

export interface CheckinVisitRecord {
  id: string;
  itemId: string;
  /** Local calendar date YYYY-MM-DD (supports backdating / 补打卡), or empty string "" when omitted */
  visitedDate: string;
  /** Companion IDs accompanying this visit (empty = 独自) */
  companionIds: string[];
  /** Optional short note for this visit */
  note?: string;
  source: 'manual' | 'weibo' | 'post';
  createdAt: number;
}

export interface CheckinRecord {
  itemId: string;
  checkedAt: number;
  /** Latest visited date YYYY-MM-DD (omitted if all visits for this item have no date) */
  latestVisitedDate?: string;
  /** Total number of recorded visits for this item */
  visitCount?: number;
  source: 'manual' | 'weibo' | 'post';
}

export type MapMarkStatus = 'been' | 'lived' | 'want';

export interface MapMarkRecord {
  /** Region ID: "world:156", "cn:370000" (province), "cn:370200" (city), "cn:110105" (municipality district) */
  regionId: string;
  status: MapMarkStatus;
  updatedAt: number;
}

export interface StorageStats {
  weiboLinkCount: number;
  checkinCount: number;
  visitCount?: number;
  companionCount?: number;
  mapMarkCount: number;
  quotaBytes?: number;
  usageBytes?: number;
  persisted?: boolean;
}
