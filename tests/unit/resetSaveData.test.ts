import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { _resetProgressionCacheForTest, getProgression, PROGRESSION_STORAGE_KEY, recordMissionResult } from '../../src/rules/Progression';
import { _resetFavoritesCacheForTest, addFavorite, FAVORITES_STORAGE_KEY, getFavorites, recordFirstClear, subscribeFavorites } from '../../src/rules/SeedFavorites';
import { dailyRecord, recordDailyStart } from '../../src/rules/DailyChallenge';
import { isFirstRun, markSeen } from '../../src/ui/firstRun';
import { resetSaveData } from '../../src/rules/resetSaveData';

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

describe('resetSaveData', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installMockStorage();
    _resetProgressionCacheForTest();
    _resetFavoritesCacheForTest();
  });

  afterEach(() => {
    _resetProgressionCacheForTest();
    _resetFavoritesCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('clears every cqb.* key except settings and resets in-memory state', () => {
    store.set('cqb.settings.v1', JSON.stringify({ language: 'en' }));
    store.set('other.key', 'keep');
    recordMissionResult({ mode: 'swat', cleared: true, rank: 'S', score: 999, stageId: 'random_small' });
    addFavorite({ stage: 'random_small', seed: 1, mode: 'swat' });
    recordFirstClear({ stage: 'random_small', seed: 1, mode: 'swat' }, { rank: 'S', score: 999 });
    recordDailyStart(1);
    expect(store.has('cqb.daily.v1')).toBe(true);
    markSeen('negotiation');
    markSeen('squad');
    expect(getProgression().swat.level).toBeGreaterThan(1);
    expect(store.has(PROGRESSION_STORAGE_KEY)).toBe(true);
    expect(store.has(FAVORITES_STORAGE_KEY)).toBe(true);
    expect(isFirstRun('squad')).toBe(false);

    let favNotified = 0;
    subscribeFavorites(() => favNotified++);
    resetSaveData();

    expect([...store.keys()].sort()).toEqual(['cqb.settings.v1', 'other.key']);
    expect(dailyRecord(1).attempts).toBe(0);
    expect(getProgression().swat.level).toBe(1);
    expect(getProgression().swat.clears).toBe(0);
    expect(getFavorites().favorites).toEqual([]);
    expect(getFavorites().firstClears).toEqual({});
    expect(favNotified).toBe(1);
    // メモリ上の既読も解除され、同じページ内でもツアーが再表示される
    expect(isFirstRun('negotiation')).toBe(true);
    expect(isFirstRun('squad')).toBe(true);

    // 再読込しても既定値のまま
    _resetProgressionCacheForTest();
    _resetFavoritesCacheForTest();
    expect(getProgression().swat.xp).toBe(0);
    expect(getFavorites().favorites).toEqual([]);
  });

  it('does not throw when localStorage is unavailable', () => {
    (globalThis as unknown as { window: unknown }).window = {
      get localStorage(): Storage {
        throw new Error('denied');
      },
    };
    _resetProgressionCacheForTest();
    _resetFavoritesCacheForTest();
    addFavorite({ stage: 'random_small', seed: 2, mode: 'swat' });
    expect(() => resetSaveData()).not.toThrow();
    expect(getFavorites().favorites).toEqual([]);
  });
});
