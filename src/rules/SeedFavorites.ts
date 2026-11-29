import type { GameMode } from '../modes/SuspectMode';

/**
 * マップシードのお気に入りと「初クリア記念」の保存（ブラウザごと / localStorage）。
 *
 * マップはステージ ID＋シードで決定論的に再生成できるため、その 2 つとモードだけを保存する。
 * - favorites: プレイヤーが手動で登録したシード（新しい順、上限 MAX_FAVORITES）
 * - firstClears: モードごとに最初にクリアしたシード。自動保存で、一度記録したら上書きしない
 *
 * localStorage が使えない環境（プライベートモード等）ではメモリ保持のみ。
 */

export const FAVORITES_STORAGE_KEY = 'cqb.favorites.v1';
export const MAX_FAVORITES = 50;

export interface SeedRef {
  stage: string;
  seed: number;
  mode: GameMode;
  /** 表示用のモチーフ ID（銀行・倉庫など）。再生成には不要 */
  motif?: string;
}

export interface SeedFavorite extends SeedRef {
  /** 保存した日時（epoch ms） */
  savedAt: number;
}

export interface FirstClearMemorial extends SeedFavorite {
  rank: string;
  score: number;
}

export interface FavoritesState {
  version: 1;
  favorites: SeedFavorite[];
  firstClears: Partial<Record<GameMode, FirstClearMemorial>>;
}

export type FavoritesListener = (state: Readonly<FavoritesState>) => void;

let current: FavoritesState | null = null;
const listeners = new Set<FavoritesListener>();

function createDefault(): FavoritesState {
  return { version: 1, favorites: [], firstClears: {} };
}

function isMode(v: unknown): v is GameMode {
  return v === 'swat' || v === 'suspect';
}

function sanitizeRef(raw: unknown): SeedFavorite | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.stage !== 'string' || r.stage.length === 0 || r.stage.length > 64) return null;
  if (typeof r.seed !== 'number' || !Number.isInteger(r.seed) || r.seed < 0 || r.seed > 0xffffffff) return null;
  if (!isMode(r.mode)) return null;
  const out: SeedFavorite = {
    stage: r.stage,
    seed: r.seed,
    mode: r.mode,
    savedAt: typeof r.savedAt === 'number' && Number.isFinite(r.savedAt) ? r.savedAt : 0,
  };
  if (typeof r.motif === 'string' && r.motif.length <= 64) out.motif = r.motif;
  return out;
}

function sanitizeMemorial(raw: unknown, mode: GameMode): FirstClearMemorial | null {
  const base = sanitizeRef(raw);
  if (!base || base.mode !== mode) return null;
  const r = raw as Record<string, unknown>;
  return {
    ...base,
    rank: typeof r.rank === 'string' ? r.rank.slice(0, 8) : '',
    score: typeof r.score === 'number' && Number.isFinite(r.score) ? r.score : 0,
  };
}

export function sanitizeFavorites(raw: unknown): FavoritesState {
  const out = createDefault();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.favorites)) {
    for (const f of r.favorites) {
      const s = sanitizeRef(f);
      if (s && !out.favorites.some((x) => sameRef(x, s))) out.favorites.push(s);
      if (out.favorites.length >= MAX_FAVORITES) break;
    }
  }
  if (r.firstClears && typeof r.firstClears === 'object') {
    const fc = r.firstClears as Record<string, unknown>;
    for (const mode of ['swat', 'suspect'] as const) {
      const m = sanitizeMemorial(fc[mode], mode);
      if (m) out.firstClears[mode] = m;
    }
  }
  return out;
}

function load(): FavoritesState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return createDefault();
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    return raw ? sanitizeFavorites(JSON.parse(raw)) : createDefault();
  } catch {
    return createDefault();
  }
}

function save(state: FavoritesState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // プライベートモードや容量制限時はメモリ保持のみ
  }
}

function commit(next: FavoritesState): Readonly<FavoritesState> {
  current = next;
  save(next);
  for (const fn of listeners) fn(next);
  return next;
}

function clone(s: FavoritesState): FavoritesState {
  return {
    version: 1,
    favorites: s.favorites.map((f) => ({ ...f })),
    firstClears: {
      ...(s.firstClears.swat ? { swat: { ...s.firstClears.swat } } : {}),
      ...(s.firstClears.suspect ? { suspect: { ...s.firstClears.suspect } } : {}),
    },
  };
}

export function sameRef(a: SeedRef, b: SeedRef): boolean {
  return a.stage === b.stage && a.seed === b.seed && a.mode === b.mode;
}

export function getFavorites(): Readonly<FavoritesState> {
  if (!current) current = load();
  return current;
}

export function isFavorite(ref: SeedRef): boolean {
  return getFavorites().favorites.some((f) => sameRef(f, ref));
}

/** お気に入りに追加（既にあれば何もしない）。上限を超えたら最も古いものから捨てる。 */
export function addFavorite(ref: SeedRef, now = Date.now()): Readonly<FavoritesState> {
  const prev = getFavorites() as FavoritesState;
  if (prev.favorites.some((f) => sameRef(f, ref))) return prev;
  const next = clone(prev);
  const entry: SeedFavorite = { stage: ref.stage, seed: ref.seed, mode: ref.mode, savedAt: now };
  if (ref.motif) entry.motif = ref.motif;
  next.favorites.unshift(entry);
  if (next.favorites.length > MAX_FAVORITES) next.favorites.length = MAX_FAVORITES;
  return commit(next);
}

export function removeFavorite(ref: SeedRef): Readonly<FavoritesState> {
  const prev = getFavorites() as FavoritesState;
  if (!prev.favorites.some((f) => sameRef(f, ref))) return prev;
  const next = clone(prev);
  next.favorites = next.favorites.filter((f) => !sameRef(f, ref));
  return commit(next);
}

/** 登録済みなら外し、未登録なら追加する。戻り値は操作後に登録されているか。 */
export function toggleFavorite(ref: SeedRef): boolean {
  if (isFavorite(ref)) {
    removeFavorite(ref);
    return false;
  }
  addFavorite(ref);
  return true;
}

/**
 * そのモードの初クリアを記念に保存する。既に記念があれば上書きせず null を返す。
 * 「初」の判定（これまでクリア 0 回だったか）は呼び出し側が進行度から行う。
 */
export function recordFirstClear(
  ref: SeedRef,
  result: { rank: string; score: number },
  now = Date.now(),
): FirstClearMemorial | null {
  const prev = getFavorites() as FavoritesState;
  if (prev.firstClears[ref.mode]) return null;
  const next = clone(prev);
  const memorial: FirstClearMemorial = {
    stage: ref.stage,
    seed: ref.seed,
    mode: ref.mode,
    savedAt: now,
    rank: result.rank,
    score: result.score,
  };
  if (ref.motif) memorial.motif = ref.motif;
  next.firstClears[ref.mode] = memorial;
  commit(next);
  return memorial;
}

export function subscribeFavorites(fn: FavoritesListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** お気に入りと初クリア記念をすべて消す（セーブデータのリセット用） */
export function resetFavorites(): Readonly<FavoritesState> {
  return commit(createDefault());
}

/** テスト用: 内部キャッシュをクリアしてストレージから再読込させる */
export function _resetFavoritesCacheForTest(): void {
  current = null;
  listeners.clear();
}
