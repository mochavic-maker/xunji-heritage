/**
 * Lightweight WGS-84 / GCJ-02 coordinate utilities, haversine distance,
 * and external Apple Maps / AMap (高德) navigation deep-link builders.
 */

const PI = Math.PI;
const EARTH_A = 6378245.0;
const EARTH_EE = 0.00669342162296594323;

function outOfChina(lng: number, lat: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret =
    300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

export function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EARTH_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((EARTH_A * (1 - EARTH_EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((EARTH_A / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}

/**
 * Returns true if the coordinate belongs to China Mainland, Hong Kong, or Macau
 * (whose polygons in china-cities.topo.json use GCJ-02). Taiwan and all foreign countries use WGS-84.
 */
export function usesGcj02MapLayer(
  regionIds: string[] | undefined,
  lat: number,
  lng: number
): boolean {
  if (regionIds && regionIds.length > 0) {
    const first = regionIds[0];
    if (first.startsWith('cn:')) {
      return !first.startsWith('cn:TW-') && first !== 'cn:710000';
    }
    return false;
  }
  // Heuristic fallback for raw GPS points (exclude Taiwan island bbox)
  if (lat >= 21.8 && lat <= 25.4 && lng >= 119.3 && lng <= 122.1) return false;
  return !outOfChina(lng, lat);
}

/** Great-circle distance in kilometers between two WGS-84 points */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0;
  const dLat = ((lat2 - lat1) * PI) / 180;
  const dLng = ((lng2 - lng1) * PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * PI) / 180) *
      Math.cos((lat2 * PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km < 0) return '';
  if (km < 1) {
    const m = Math.max(10, Math.round((km * 1000) / 10) * 10);
    return `${m} m`;
  }
  if (km < 10) {
    return `${km.toFixed(1)} km`;
  }
  return `${Math.round(km)} km`;
}

export function getPrecisionLabel(precision?: 'exact' | 'venue' | 'region'): string {
  if (precision === 'exact') return '精确坐标';
  if (precision === 'venue') return '馆藏机构';
  if (precision === 'region') return '区县近似';
  return '参考位置';
}

export function buildNavigationUrls(lat: number, lng: number, name: string): {
  amapUrl: string;
  appleMapsUrl: string;
} {
  const [gcjLng, gcjLat] = wgs84ToGcj02(lng, lat);
  const encodedName = encodeURIComponent(name);
  return {
    amapUrl: `https://uri.amap.com/marker?position=${gcjLng.toFixed(6)},${gcjLat.toFixed(6)}&name=${encodedName}&coordinate=gaode&callnative=1`,
    appleMapsUrl: `https://maps.apple.com/?ll=${lat.toFixed(6)},${lng.toFixed(6)}&q=${encodedName}`,
  };
}
