/**
 * Local-only map settings stored strictly in the user's browser localStorage.
 * The Tencent Map Key is NEVER committed to the repository or uploaded anywhere;
 * it is only read locally on this device to load Tencent Map GL JS tiles.
 */

const TENCENT_KEY_STORAGE = 'xunji_tencent_map_key_v1';
const STREET_PROVIDER_STORAGE = 'xunji_street_provider_v1';
const MAP_SETTINGS_EVENT = 'xunji:map-settings-changed';

export type StreetMapProvider = 'tencent' | 'overseas';

export function getTencentMapKey(): string {
  try {
    return (localStorage.getItem(TENCENT_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setTencentMapKey(rawKey: string): string {
  const cleaned = rawKey.trim().replace(/\s+/g, '');
  try {
    if (cleaned) {
      localStorage.setItem(TENCENT_KEY_STORAGE, cleaned);
    } else {
      localStorage.removeItem(TENCENT_KEY_STORAGE);
    }
    window.dispatchEvent(new CustomEvent(MAP_SETTINGS_EVENT));
  } catch {
    // ignore storage quota errors
  }
  return cleaned;
}

export function getPreferredStreetProvider(): StreetMapProvider {
  try {
    const v = localStorage.getItem(STREET_PROVIDER_STORAGE);
    if (v === 'overseas' || v === 'tencent') return v;
  } catch {
    // ignore
  }
  return 'tencent';
}

export function setPreferredStreetProvider(provider: StreetMapProvider): void {
  try {
    localStorage.setItem(STREET_PROVIDER_STORAGE, provider);
    window.dispatchEvent(new CustomEvent(MAP_SETTINGS_EVENT));
  } catch {
    // ignore
  }
}

export function subscribeMapSettings(listener: () => void): () => void {
  window.addEventListener(MAP_SETTINGS_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(MAP_SETTINGS_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}
