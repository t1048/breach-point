import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  _resetFavoritesCacheForTest,
  addFavorite,
  FAVORITES_STORAGE_KEY,
  getFavorites,
  isFavorite,
  MAX_FAVORITES,
  recordFirstClear,
  removeFavorite,
  subscribeFavorites,
  toggleFavorite,
} from '../../src/rules/SeedFavorites';

function installMockStorage(): Map<string, string> {
  const store = new Map<string, string>();
  (globalThis as unknown as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
    },
    location: { origin: 'https://t1048.github.io', pathname: '/breach-point/', search: '' },
  };
  return store;
}

const A = { stage: 'random_small', seed: 12345, mode: 'swat' as const, motif: 'bank' };
const B = { stage: 'random_house', seed: 777, mode: 'suspect' as const };

describe('SeedFavorites', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installMockStorage();
    _resetFavoritesCacheForTest();
  });

  afterEach(() => {
    _resetFavoritesCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('adds, dedupes, removes and persists favorites (newest first)', () => {
    addFavorite(A, 1000);
    addFavorite(B, 2000);
    addFavorite({ ...A }, 3000); // 同じシードは重複しない
    expect(getFavorites().favorites.map((f) => f.seed)).toEqual([777, 12345]);
    expect(getFavorites().favorites[1]).toMatchObject({ motif: 'bank', savedAt: 1000 });
    expect(isFavorite(A)).toBe(true);
    // 同じシードでもモードが違えば別物
    expect(isFavorite({ ...A, mode: 'suspect' })).toBe(false);

    _resetFavoritesCacheForTest();
    expect(JSON.parse(store.get(FAVORITES_STORAGE_KEY)!).favorites).toHaveLength(2);
    expect(isFavorite(B)).toBe(true);

    removeFavorite(B);
    expect(isFavorite(B)).toBe(false);
    expect(toggleFavorite(B)).toBe(true);
    expect(toggleFavorite(B)).toBe(false);
  });

  it('caps the list and drops the oldest', () => {
    for (let i = 0; i < MAX_FAVORITES + 5; i++) addFavorite({ stage: 'random_small', seed: i, mode: 'swat' }, i);
    const favs = getFavorites().favorites;
    expect(favs).toHaveLength(MAX_FAVORITES);
    expect(favs[0]!.seed).toBe(MAX_FAVORITES + 4);
    expect(favs.some((f) => f.seed === 0)).toBe(false);
  });

  it('records the first clear once per mode and never overwrites it', () => {
    const m = recordFirstClear(A, { rank: 'B', score: 420 }, 5000);
    expect(m).toMatchObject({ seed: 12345, mode: 'swat', rank: 'B', score: 420, savedAt: 5000 });
    expect(recordFirstClear({ ...A, seed: 99 }, { rank: 'S', score: 900 })).toBeNull();
    expect(getFavorites().firstClears.swat?.seed).toBe(12345);

    expect(recordFirstClear(B, { rank: 'A', score: 300 })).not.toBeNull();
    _resetFavoritesCacheForTest();
    expect(getFavorites().firstClears.suspect?.seed).toBe(777);
    expect(getFavorites().firstClears.swat?.rank).toBe('B');
    // 記念はお気に入りリストとは別枠
    expect(getFavorites().favorites).toHaveLength(0);
  });

  it('notifies subscribers and ignores corrupted storage', () => {
    let calls = 0;
    const unsub = subscribeFavorites(() => calls++);
    addFavorite(A);
    removeFavorite(A);
    unsub();
    addFavorite(A);
    expect(calls).toBe(2);

    store.set(
      FAVORITES_STORAGE_KEY,
      JSON.stringify({
        favorites: [{ stage: 'random_small', seed: -1, mode: 'swat' }, { stage: 'x', seed: 5, mode: 'nope' }, A],
        firstClears: { swat: { ...B, rank: 'A' }, suspect: { ...B, rank: 'S', score: 10 } },
      }),
    );
    _resetFavoritesCacheForTest();
    const s = getFavorites();
    expect(s.favorites.map((f) => f.seed)).toEqual([12345]);
    expect(s.firstClears.swat).toBeUndefined(); // モード不一致は破棄
    expect(s.firstClears.suspect?.rank).toBe('S');

    store.set(FAVORITES_STORAGE_KEY, '{not json');
    _resetFavoritesCacheForTest();
    expect(getFavorites().favorites).toEqual([]);
  });

  it('keeps working in memory when localStorage throws', () => {
    (globalThis as unknown as { window: unknown }).window = {
      get localStorage(): Storage {
        throw new Error('denied');
      },
    };
    _resetFavoritesCacheForTest();
    addFavorite(A);
    expect(isFavorite(A)).toBe(true);
  });
});
