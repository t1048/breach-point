import {
  QUALITY_PROFILES,
  detectDefaultQuality,
  parseGraphicsQuality,
  type GraphicsQuality,
  type QualityProfile,
} from './GraphicsQuality';

export type Locale = 'ja' | 'en';

export const DEFAULT_FOV = 85;
export const MIN_FOV = 65;
export const MAX_FOV = 105;
export const DEFAULT_MASTER_VOLUME = 0.6;

export interface GameSettings {
  /** マウス感度倍率 (0.25 - 3.00, 既定 1.0) */
  mouseSensitivity: number;
  /** Y 軸反転 */
  invertY: boolean;
  /** 垂直視野角 (65 - 105 度, 既定 85) */
  fov: number;
  /** マスター音量 (0.0 - 1.0, 既定 0.6) */
  masterVolume: number;
  /** ミュート */
  muted: boolean;
  /** アンビエントオクルージョン（AO）有効 */
  aoEnabled: boolean;
  /** リアルタイムシャドウ有効 */
  shadowsEnabled: boolean;
  /** UI・無線字幕の表示言語 */
  language: Locale;
  /** 画質プリセット（ライト本数・MSAA・解像度上限）。初回は端末から自動判定 */
  graphicsQuality: GraphicsQuality;
  /** フレームレート上限（0 = 無制限, 60 = 60 FPS 上限） */
  fpsCap: 0 | 60;
  /** 突入の演出（ヘリからの降下など）を流す */
  insertionScene: boolean;
}

export const SETTINGS_STORAGE_KEY = 'cqb.settings.v1';
const STORAGE_KEY = SETTINGS_STORAGE_KEY;

export function detectDefaultLocale(): Locale {
  if (
    typeof window !== 'undefined' &&
    typeof window.navigator !== 'undefined' &&
    typeof window.navigator.language === 'string'
  ) {
    return window.navigator.language.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  }
  return 'ja';
}

export function createDefaultSettings(): GameSettings {
  const graphicsQuality = detectDefaultQuality();
  const profile = QUALITY_PROFILES[graphicsQuality];
  return {
    mouseSensitivity: 1.0,
    invertY: false,
    fov: DEFAULT_FOV,
    masterVolume: DEFAULT_MASTER_VOLUME,
    muted: false,
    aoEnabled: profile.ao,
    shadowsEnabled: profile.shadows,
    language: detectDefaultLocale(),
    graphicsQuality,
    fpsCap: profile.fpsCap,
    insertionScene: true,
  };
}

/** 現在の画質プリセットの中身（ミッション開始・レンダラ生成時に読む） */
export function getQualityProfile(): Readonly<QualityProfile> {
  return QUALITY_PROFILES[getSettings().graphicsQuality];
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
}

function sanitize(raw: unknown, fallback: GameSettings): GameSettings {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Record<string, unknown>;
  const mouseSensitivity =
    typeof obj.mouseSensitivity === 'number'
      ? Math.round(clamp(obj.mouseSensitivity, 0.25, 3.0) * 100) / 100
      : fallback.mouseSensitivity;
  const invertY = typeof obj.invertY === 'boolean' ? obj.invertY : fallback.invertY;
  const fov =
    typeof obj.fov === 'number'
      ? Math.round(clamp(obj.fov, MIN_FOV, MAX_FOV))
      : fallback.fov;
  const masterVolume =
    typeof obj.masterVolume === 'number'
      ? Math.round(clamp(obj.masterVolume, 0, 1) * 100) / 100
      : fallback.masterVolume;
  const muted = typeof obj.muted === 'boolean' ? obj.muted : fallback.muted;
  const storedQuality = parseGraphicsQuality(obj.graphicsQuality);
  const graphicsQuality = storedQuality ?? fallback.graphicsQuality;
  // 画質プリセット導入前の保存データ: 低性能と判定した端末では AO / 影もプリセットの既定まで下げる
  const migrateDown = storedQuality === null && graphicsQuality !== 'high';
  let aoEnabled = typeof obj.aoEnabled === 'boolean' ? obj.aoEnabled : fallback.aoEnabled;
  let shadowsEnabled = typeof obj.shadowsEnabled === 'boolean' ? obj.shadowsEnabled : fallback.shadowsEnabled;
  if (migrateDown) {
    aoEnabled = aoEnabled && QUALITY_PROFILES[graphicsQuality].ao;
    shadowsEnabled = shadowsEnabled && QUALITY_PROFILES[graphicsQuality].shadows;
  }
  const language: Locale =
    obj.language === 'ja' || obj.language === 'en' ? obj.language : fallback.language;
  const fpsCap: 0 | 60 = obj.fpsCap === 0 || obj.fpsCap === 60 ? obj.fpsCap : fallback.fpsCap;
  const insertionScene = typeof obj.insertionScene === 'boolean' ? obj.insertionScene : fallback.insertionScene;
  return {
    mouseSensitivity,
    invertY,
    fov,
    masterVolume,
    muted,
    aoEnabled,
    shadowsEnabled,
    language,
    graphicsQuality,
    fpsCap,
    insertionScene,
  };
}

type Listener = (settings: Readonly<GameSettings>, prev: Readonly<GameSettings>) => void;

let current: GameSettings | null = null;
const listeners = new Set<Listener>();

function loadFromStorage(): GameSettings {
  const defaults = createDefaultSettings();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    return sanitize(JSON.parse(raw), defaults);
  } catch {
    return defaults;
  }
}

function saveToStorage(settings: GameSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // プライベートモードやストレージ制限時はメモリ保持のみ
  }
}

function syncDocumentLang(lang: Locale): void {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = lang;
    }
  } catch {
    // noop
  }
}

export function getSettings(): Readonly<GameSettings> {
  if (!current) {
    current = loadFromStorage();
    syncDocumentLang(current.language);
  }
  return current;
}

export function updateSettings(patch: Partial<GameSettings>): Readonly<GameSettings> {
  const prev = { ...getSettings() };
  const next = sanitize({ ...prev, ...patch }, createDefaultSettings());
  current = next;
  saveToStorage(next);
  if (next.language !== prev.language) {
    syncDocumentLang(next.language);
  }
  for (const fn of listeners) fn(next, prev);
  return next;
}

export function resetSettings(): Readonly<GameSettings> {
  const prev = { ...getSettings() };
  const defaults = createDefaultSettings();
  // 言語だけはリセットしても現在の選択を維持するほうが親切
  defaults.language = prev.language;
  current = defaults;
  saveToStorage(defaults);
  for (const fn of listeners) fn(defaults, prev);
  return defaults;
}

export function subscribeSettings(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** テスト用: 内部キャッシュをクリアしてストレージから再読込させる */
export function _resetSettingsCacheForTest(): void {
  current = null;
  listeners.clear();
}
