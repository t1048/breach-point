import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  _resetSettingsCacheForTest,
  DEFAULT_MASTER_VOLUME,
  getSettings,
  resetSettings,
  subscribeSettings,
  updateSettings,
} from '../../src/core/Settings';
import { PauseMenu } from '../../src/ui/PauseMenu';
import { installDomShim, restoreDomShim, type FakeElement } from '../e2e/helpers/domShim';
import { getLocale, setLocale, t, tMotifLabel, tOrderLabel, tRoeLabel, tRoomName, tStageName, tWeaponName } from '../../src/core/i18n';
import { buildSeedShareUrl, KOFI_URL } from '../../src/ui/shareLinks';

function installMockStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
  };
  (globalThis as unknown as { window?: unknown }).window = {
    localStorage: mockLocalStorage,
    location: { origin: 'https://t1048.github.io', pathname: '/breach-point/' },
  };
  return store;
}

describe('GameSettings (localStorage persistence)', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installMockStorage();
    _resetSettingsCacheForTest();
  });

  afterEach(() => {
    _resetSettingsCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('loads defaults and persists updates to localStorage', () => {
    const initial = getSettings();
    expect(initial.mouseSensitivity).toBe(1.0);
    expect(initial.fov).toBe(85);
    expect(initial.masterVolume).toBe(DEFAULT_MASTER_VOLUME);
    expect(initial.masterVolume).toBe(0.6);
    expect(initial.muted).toBe(false);
    expect(initial.aoEnabled).toBe(true);
    expect(initial.shadowsEnabled).toBe(true);

    updateSettings({
      mouseSensitivity: 1.75,
      invertY: true,
      fov: 95,
      masterVolume: 0.45,
      muted: true,
      aoEnabled: false,
      shadowsEnabled: false,
      language: 'en',
    });

    // Reload from storage cache-free
    _resetSettingsCacheForTest();
    const reloaded = getSettings();
    expect(reloaded).toEqual({
      mouseSensitivity: 1.75,
      invertY: true,
      fov: 95,
      masterVolume: 0.45,
      muted: true,
      aoEnabled: false,
      shadowsEnabled: false,
      language: 'en',
      graphicsQuality: 'high',
      fpsCap: 0,
      insertionScene: true,
    });
    expect(store.size).toBe(1);
  });

  it('clamps out-of-range values and tolerates corrupted JSON', () => {
    updateSettings({ mouseSensitivity: 99, fov: 200, masterVolume: -5 });
    expect(getSettings().mouseSensitivity).toBe(3.0);
    expect(getSettings().fov).toBe(105);
    expect(getSettings().masterVolume).toBe(0);

    updateSettings({ fov: 10, masterVolume: 1.5 });
    expect(getSettings().fov).toBe(65);
    expect(getSettings().masterVolume).toBe(1.0);

    updateSettings({ masterVolume: 0.85 });
    expect(getSettings().masterVolume).toBe(0.85);

    store.set('cqb.settings.v1', '{broken json');
    _resetSettingsCacheForTest();
    expect(getSettings().mouseSensitivity).toBe(1.0);
    expect(getSettings().fov).toBe(85);
    expect(getSettings().masterVolume).toBe(0.6);
    expect(getSettings().muted).toBe(false);
  });

  it('notifies subscribers and preserves language on reset', () => {
    let calls = 0;
    const unsub = subscribeSettings(() => {
      calls++;
    });
    updateSettings({ language: 'en', mouseSensitivity: 2.2, fov: 100, masterVolume: 1.0, muted: true, aoEnabled: false });
    expect(calls).toBe(1);
    expect(getSettings().masterVolume).toBe(1.0);
    expect(getSettings().muted).toBe(true);

    resetSettings();
    expect(calls).toBe(2);
    expect(getSettings().mouseSensitivity).toBe(1.0);
    expect(getSettings().fov).toBe(85);
    expect(getSettings().masterVolume).toBe(0.6);
    expect(getSettings().muted).toBe(false);
    expect(getSettings().aoEnabled).toBe(true);
    expect(getSettings().language).toBe('en');
    unsub();
  });

  it('PauseMenu displays 60% master volume by default, supports 0-100% / mute, and resets to 60%', () => {
    const shim = installDomShim();
    try {
      const mockStore = new Map<string, string>();
      shim.window.localStorage = {
        getItem: (k: string) => (mockStore.has(k) ? mockStore.get(k)! : null),
        setItem: (k: string, v: string) => {
          mockStore.set(k, String(v));
        },
        removeItem: (k: string) => {
          mockStore.delete(k);
        },
      };
      _resetSettingsCacheForTest();

      const menu = new PauseMenu(shim.document.body as unknown as HTMLElement, {
        onResume: () => {},
        onRetry: () => {},
        onBackToBriefing: () => {},
      });

      const ranges = shim.document.body.querySelectorAll('input').filter((el) => el.type === 'range');
      const volInput = ranges[2] as FakeElement;
      const vals = shim.document.body.querySelectorAll('.cqb-setting-val');
      const volVal = vals[2] as FakeElement;
      const resetBtn = shim.document.body.querySelector('.cqb-pause-reset') as FakeElement;
      const volRowBtns = volInput.parentNode!.querySelectorAll('button');
      const muteBtn = volRowBtns[0] as FakeElement;

      // 初期表示は 60%・ミュート解除
      expect(volInput.value).toBe('60');
      expect(volVal.textContent).toBe('60%');
      expect(getSettings().masterVolume).toBe(0.6);
      expect(getSettings().muted).toBe(false);

      // 100% へ引き上げられる余地を確認
      volInput.value = '100';
      volInput.dispatchEvent({ type: 'input', target: volInput });
      expect(getSettings().masterVolume).toBe(1.0);
      expect(getSettings().muted).toBe(false);
      expect(volVal.textContent).toBe('100%');

      // ミュート切替
      muteBtn.click();
      expect(getSettings().muted).toBe(true);
      muteBtn.click();
      expect(getSettings().muted).toBe(false);

      // 0% へ下げると自動でミュート
      volInput.value = '0';
      volInput.dispatchEvent({ type: 'input', target: volInput });
      expect(getSettings().masterVolume).toBe(0);
      expect(getSettings().muted).toBe(true);
      expect(volVal.textContent).toBe('0%');

      // リセットで 60%・ミュート解除へ戻る
      resetBtn.click();
      expect(getSettings().masterVolume).toBe(0.6);
      expect(getSettings().muted).toBe(false);
      expect(volInput.value).toBe('60');
      expect(volVal.textContent).toBe('60%');

      menu.dispose();
    } finally {
      _resetSettingsCacheForTest();
      restoreDomShim();
    }
  });
});

describe('i18n & shareLinks', () => {
  beforeEach(() => {
    installMockStorage();
    _resetSettingsCacheForTest();
  });

  afterEach(() => {
    _resetSettingsCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('switches between Japanese and English dictionaries', () => {
    setLocale('ja');
    expect(getLocale()).toBe('ja');
    expect(t('設定', 'Settings')).toBe('設定');
    expect(tWeaponName('carbine', 'カービン')).toBe('カービン');
    expect(tRoomName('玄関ホール')).toBe('玄関ホール');

    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(t('設定', 'Settings')).toBe('Settings');
    expect(tWeaponName('carbine', 'カービン')).toBe('Carbine');
    expect(tWeaponName('auto_pistol', '改造フルオート拳銃（改）')).toBe('Modded Auto Pistol (Mod)');
    expect(tStageName('random_house', '標準')).toBe('Standard');
    expect(tMotifLabel('hospital', '病院')).toBe('Clinic / Hospital');
    expect(tOrderLabel('flash_clear', 'フラッシュ＆クリア')).toBe('Flash & Clear');
    expect(tRoeLabel('arrest', '逮捕')).toBe('Suspect Arrested');
    expect(tRoomName('玄関ホール')).toBe('Entry Hall');
    expect(tRoomName('渡り廊下')).toBe('Skybridge Hallway');
    expect(tRoomName('2F寝室 2')).toBe('2F Bedroom 2');
  });

  it('builds shareable seed URLs and exports the Ko-fi URL', () => {
    expect(KOFI_URL).toBe('https://ko-fi.com/t1048');
    expect(
      buildSeedShareUrl({ stage: 'random_house', seed: 12345, mode: 'swat' }),
    ).toBe('https://t1048.github.io/breach-point/?stage=random_house&seed=12345');
    expect(
      buildSeedShareUrl({ stage: 'random_embassy', seed: 999, mode: 'suspect' }),
    ).toBe('https://t1048.github.io/breach-point/?stage=random_embassy&seed=999&mode=suspect');
  });
});
