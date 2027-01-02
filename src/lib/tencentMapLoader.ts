/**
 * Dynamic loader for Tencent Map JavaScript API GL (https://map.qq.com/api/gljs).
 * Loaded strictly on demand when the user enters Street Map mode with their own local Key.
 */

export interface TMapLatLng {
  getLat(): number;
  getLng(): number;
}

export interface TMapLatLngBounds {
  getSouthWest(): TMapLatLng;
  getNorthEast(): TMapLatLng;
}

export interface TMapMapInstance {
  getCenter(): TMapLatLng;
  getZoom(): number;
  getBounds(): TMapLatLngBounds;
  setCenter(center: TMapLatLng): void;
  setZoom(zoom: number): void;
  easeTo(options: { center?: TMapLatLng; zoom?: number; pitch?: number; rotation?: number }, opts?: { duration?: number }): void;
  setBaseMap(baseMap: { type: string; features?: string[] }): void;
  on(event: string, handler: (...args: unknown[]) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
  destroy(): void;
}

export interface TMapOverlayLayer {
  setGeometries(geometries: Record<string, unknown>[]): void;
  setMap(map: TMapMapInstance | null): void;
  on(event: string, handler: (evt: { geometry?: { id?: string; properties?: Record<string, unknown> } }) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
}

export interface TMapNamespace {
  LatLng: new (lat: number, lng: number) => TMapLatLng;
  Map: new (container: HTMLElement, options: Record<string, unknown>) => TMapMapInstance;
  MarkerStyle: new (options: Record<string, unknown>) => unknown;
  MultiMarker: new (options: Record<string, unknown>) => TMapOverlayLayer;
  LabelStyle: new (options: Record<string, unknown>) => unknown;
  MultiLabel: new (options: Record<string, unknown>) => TMapOverlayLayer;
}

declare global {
  interface Window {
    TMap?: TMapNamespace;
    __xunjiTMapLoadedKey?: string;
  }
}

let inflightPromise: Promise<TMapNamespace> | null = null;
let inflightKey = '';

export function loadTencentMapGL(key: string): Promise<TMapNamespace> {
  const cleanKey = key.trim();
  if (!cleanKey) {
    return Promise.reject(new Error('未配置腾讯位置服务 Key'));
  }

  if (window.TMap && window.__xunjiTMapLoadedKey === cleanKey) {
    return Promise.resolve(window.TMap);
  }

  if (inflightPromise && inflightKey === cleanKey) {
    return inflightPromise;
  }

  // If switching to a different key, remove old script and reset global namespace
  const oldScript = document.getElementById('xunji-tmap-gl-sdk');
  if (oldScript) {
    oldScript.remove();
    delete window.TMap;
    delete window.__xunjiTMapLoadedKey;
  }

  inflightKey = cleanKey;
  inflightPromise = new Promise<TMapNamespace>((resolve, reject) => {
    const script = document.createElement('script');
    script.id = 'xunji-tmap-gl-sdk';
    script.async = true;
    script.defer = true;
    script.src = `https://map.qq.com/api/gljs?v=1.exp&key=${encodeURIComponent(cleanKey)}`;

    const timer = window.setTimeout(() => {
      inflightPromise = null;
      reject(new Error('腾讯地图脚本加载超时，请检查网络连接或 Key 配置'));
    }, 12000);

    script.onload = () => {
      window.clearTimeout(timer);
      if (window.TMap) {
        window.__xunjiTMapLoadedKey = cleanKey;
        resolve(window.TMap);
      } else {
        inflightPromise = null;
        reject(new Error('腾讯地图初始化失败，请确认 Key 已启用 JavaScript API'));
      }
    };

    script.onerror = () => {
      window.clearTimeout(timer);
      inflightPromise = null;
      reject(new Error('无法加载腾讯地图脚本（可能离线或被拦截）'));
    };

    document.head.appendChild(script);
  });

  return inflightPromise;
}
