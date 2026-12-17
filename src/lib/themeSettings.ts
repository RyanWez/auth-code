export type BackgroundPresetId =
  | 'none'
  | 'frond-burst'
  | 'cursor-ring-field'
  | 'snowfall';

export type BackgroundIntensity = 'subtle' | 'balanced' | 'vivid';

export interface VaultThemeSettings {
  background: BackgroundPresetId;
  intensity: BackgroundIntensity;
}

export interface BackgroundPresetMeta {
  id: BackgroundPresetId;
  name: string;
  originKitName?: string;
  tagline: string;
  description: string;
  badge: string;
  accentFrom: string;
  accentTo: string;
}

export const DEFAULT_THEME_SETTINGS: VaultThemeSettings = {
  background: 'frond-burst',
  intensity: 'balanced',
};

export const BACKGROUND_PRESETS: BackgroundPresetMeta[] = [
  {
    id: 'none',
    name: 'Minimal Dark',
    tagline: 'Pure zero-overhead canvas',
    description: 'Clean ambient gradient with zero continuous GPU animation.',
    badge: '0% GPU',
    accentFrom: '#1e293b',
    accentTo: '#0f172a',
  },
  {
    id: 'frond-burst',
    name: 'Frond Burst',
    originKitName: 'frond-burst',
    tagline: 'Official OriginKit WebGL2',
    description: 'Hundreds of HDR glowing hairlines bursting from a white-hot core into teal and electric-blue curling fronds.',
    badge: 'OriginKit WebGL2',
    accentFrom: '#1fb8a8',
    accentTo: '#2e3fd8',
  },
  {
    id: 'cursor-ring-field',
    name: 'Cursor Ring Field',
    originKitName: 'cursor-ring-field',
    tagline: 'Official OriginKit GPGPU',
    description: 'Poisson-scattered WebGL capsule field with a pulsing ring trailing your cursor in emerald, gold, and crimson.',
    badge: 'OriginKit GPGPU',
    accentFrom: '#00ffda',
    accentTo: '#fff500',
  },
  {
    id: 'snowfall',
    name: 'Snowfall',
    originKitName: 'snowfall',
    tagline: 'Official OriginKit Canvas',
    description: 'Dense gentle snowfall with per-flake wind drift over the winter-dark canvas.',
    badge: 'OriginKit Canvas',
    accentFrom: '#7dd3fc',
    accentTo: '#ffffff',
  },
];

export const INTENSITY_OPACITY: Record<BackgroundIntensity, number> = {
  subtle: 0.48,
  balanced: 0.76,
  vivid: 1,
};

const THEME_STORAGE_KEY = 'auth_vault_theme_settings_v1';
const PAUSED_STORAGE_KEY = 'auth_vault_bg_paused_v1';
const VIEW_MODE_STORAGE_KEY = 'auth_vault_view_mode_v1';

const VALID_PRESETS = new Set<string>(BACKGROUND_PRESETS.map((p) => p.id));
const VALID_INTENSITIES = new Set<string>(['subtle', 'balanced', 'vivid']);

export function sanitizeThemeSettings(raw: unknown): VaultThemeSettings {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_THEME_SETTINGS;
  }
  const obj = raw as Record<string, unknown>;
  const background =
    typeof obj.background === 'string' && VALID_PRESETS.has(obj.background)
      ? (obj.background as BackgroundPresetId)
      : DEFAULT_THEME_SETTINGS.background;
  const intensity =
    typeof obj.intensity === 'string' && VALID_INTENSITIES.has(obj.intensity)
      ? (obj.intensity as BackgroundIntensity)
      : DEFAULT_THEME_SETTINGS.intensity;

  return { background, intensity };
}

export function loadCachedThemeSettings(): VaultThemeSettings {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_THEME_SETTINGS;
    return sanitizeThemeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_THEME_SETTINGS;
  }
}

export function saveCachedThemeSettings(settings: VaultThemeSettings): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadBackgroundPaused(): boolean {
  try {
    return localStorage.getItem(PAUSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveBackgroundPaused(paused: boolean): void {
  try {
    localStorage.setItem(PAUSED_STORAGE_KEY, paused ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export type VaultViewMode = 'grid' | 'compact';

export function loadViewMode(): VaultViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'compact' ? 'compact' : 'grid';
  } catch {
    return 'grid';
  }
}

export function saveViewMode(mode: VaultViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}
