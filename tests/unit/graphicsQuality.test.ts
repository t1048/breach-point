import * as GFX from '../../src/gfx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../../src/core/AdaptiveResolution';
import {
  QUALITY_PROFILES,
  _setDetectedQualityForTest,
  classifyDevice,
  effectiveMaxPixelRatio,
} from '../../src/core/GraphicsQuality';
import { _resetSettingsCacheForTest, getQualityProfile, getSettings, updateSettings } from '../../src/core/Settings';
import { RoomLightPool, type LightSpot } from '../../src/world/RoomLightPool';

describe('画質プリセットの自動判定 (classifyDevice)', () => {
  it('ソフトウェア描画・旧世代 Intel 内蔵 GPU・モバイル GPU は「低」', () => {
    expect(classifyDevice({ gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' })).toBe('low');
    expect(classifyDevice({ gpu: 'llvmpipe (LLVM 15.0.7, 256 bits)' })).toBe('low');
    expect(classifyDevice({ gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe('low');
    expect(classifyDevice({ gpu: 'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe('low');
    expect(classifyDevice({ gpu: 'Mali-G78', mobile: true })).toBe('low');
  });

  it('Iris Xe や AMD APU・エントリー NVIDIA・Apple GPU は「中」、単体 GPU は「高」', () => {
    expect(classifyDevice({ gpu: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (AMD, AMD Radeon 680M Graphics, Vulkan)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (AMD, AMD Radeon(TM) 780M, D3D11)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (AMD, AMD Radeon 610M, D3D11)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (NVIDIA, NVIDIA GeForce MX450, D3D11)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (NVIDIA, NVIDIA GeForce GT 1030, D3D11)' })).toBe('medium');
    expect(classifyDevice({ gpu: 'Apple GPU' })).toBe('medium');
    expect(classifyDevice({ gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', cores: 12, memoryGB: 8 })).toBe('high');
  });

  it('GPU 名が取れなくても CPU コア数・メモリが少なければ下げる', () => {
    expect(classifyDevice({ gpu: null })).toBe('high');
    expect(classifyDevice({ gpu: null, cores: 4 })).toBe('medium');
    expect(classifyDevice({ gpu: null, cores: 2 })).toBe('low');
    expect(classifyDevice({ gpu: null, cores: 16, memoryGB: 2 })).toBe('low');
    expect(classifyDevice({ gpu: 'NVIDIA GeForce GTX 1650', cores: 4 })).toBe('medium');
  });

  it('「低」「中」はライト本数・MSAA・解像度上限・ピクセル上限を下げる', () => {
    const hi = QUALITY_PROFILES.high;
    expect(hi).toMatchObject({ antialias: true, msaaSamples: 4, maxPixelRatio: 1.5, roomLightSlots: 24, flashlightPool: 4, siegeLights: 2, sunShadowMap: 2048 });
    const med = QUALITY_PROFILES.medium;
    expect(med.antialias).toBe(false);
    expect(med.msaaSamples).toBe(2);
    expect(med.fpsCap).toBe(60);
    const lo = QUALITY_PROFILES.low;
    expect(lo.antialias).toBe(false);
    expect(lo.msaaSamples).toBe(0);
    expect(lo.maxPixelRatio).toBeLessThanOrEqual(1);
    expect(lo.roomLightSlots).toBeLessThan(hi.roomLightSlots);
    expect(lo.flashlightPool).toBeLessThan(hi.flashlightPool);
    expect(lo.shadows).toBe(false);
    expect(lo.ao).toBe(false);
    expect(lo.fpsCap).toBe(60);
  });

  it('effectiveMaxPixelRatio は 4K/WQHD 環境でもプリセットの総ピクセル上限内に収める', () => {
    const med = effectiveMaxPixelRatio(QUALITY_PROFILES.medium, 2560, 1440, 2);
    expect(2560 * med * (1440 * med)).toBeLessThanOrEqual(QUALITY_PROFILES.medium.maxPixels * 1.01);
    const lo = effectiveMaxPixelRatio(QUALITY_PROFILES.low, 1920, 1080, 2);
    expect(1920 * lo * (1080 * lo)).toBeLessThanOrEqual(QUALITY_PROFILES.low.maxPixels * 1.01);
    expect(effectiveMaxPixelRatio(QUALITY_PROFILES.high, 1920, 1080, 2)).toBeCloseTo(4 / 3, 2);
  });
});

describe('画質設定の保存と移行', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    (globalThis as unknown as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
      },
    };
    _resetSettingsCacheForTest();
  });
  afterEach(() => {
    _setDetectedQualityForTest(null);
    _resetSettingsCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('初回起動は端末判定のプリセットで AO / 影の既定も決まる', () => {
    _setDetectedQualityForTest('low');
    const s = getSettings();
    expect(s.graphicsQuality).toBe('low');
    expect(s.aoEnabled).toBe(false);
    expect(s.shadowsEnabled).toBe(false);
    expect(getQualityProfile()).toBe(QUALITY_PROFILES.low);
  });

  it('プリセット導入前の保存データは、低性能と判定した端末でだけ AO / 影を下げる（既存キーはそのまま）', () => {
    store.set('cqb.settings.v1', JSON.stringify({ aoEnabled: true, shadowsEnabled: true, fov: 90 }));
    _setDetectedQualityForTest('medium');
    const s = getSettings();
    expect(s.graphicsQuality).toBe('medium');
    expect(s.aoEnabled).toBe(false);
    expect(s.shadowsEnabled).toBe(true);
    expect(s.fov).toBe(90);

    _setDetectedQualityForTest('high');
    _resetSettingsCacheForTest();
    expect(getSettings()).toMatchObject({ graphicsQuality: 'high', aoEnabled: true, shadowsEnabled: true });
  });

  it('選んだプリセットは保存され、不正値は判定結果に戻る', () => {
    _setDetectedQualityForTest('high');
    updateSettings({ graphicsQuality: 'low', aoEnabled: true, fpsCap: 60 });
    _resetSettingsCacheForTest();
    // 明示的に選んだあとの AO 個別設定は尊重する
    expect(getSettings()).toMatchObject({ graphicsQuality: 'low', aoEnabled: true, fpsCap: 60 });
    store.set('cqb.settings.v1', JSON.stringify({ graphicsQuality: 'ultra', fpsCap: 120 }));
    _resetSettingsCacheForTest();
    expect(getSettings().graphicsQuality).toBe('high');
    expect(getSettings().fpsCap).toBe(0);
  });
});

describe('AdaptiveResolution: 低FPSで高倍率へ戻って凍結しない', () => {
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('低FPSが続いても段階的に下げ続け、改善しないからといって高倍率に戻して固定しない', () => {
    (globalThis as unknown as { window?: unknown }).window = { devicePixelRatio: 1.5, innerWidth: 1280, innerHeight: 720 };
    let ratio = 1.5;
    const renderer = { setPixelRatio: (r: number) => { ratio = r; } } as unknown as GFX.Renderer;
    const ar = new AdaptiveResolution(renderer, true, { maxPixelRatio: 1.5, minPixelRatio: 0.6, maxPixels: 2560 * 1440 });

    // 40 FPS 相当のウィンドウを複数回流す（AO 切断後も改善しないケース）
    const stepWindow = (fps: number) => {
      const dt = 1 / fps;
      const frames = Math.ceil(1.5 / dt) + 1;
      for (let i = 0; i < frames; i++) ar.sample(dt, true);
    };
    stepWindow(40);
    expect(ar.pixelRatio).toBeLessThan(1.5);
    stepWindow(40);
    stepWindow(40);
    stepWindow(40); // 1.5 -> 1.35 -> 1.2 -> 1.05 -> 1.0
    expect(ar.pixelRatio).toBe(1.0);
    stepWindow(40); // 1.0 で AO オフ
    expect(ar.aoActive).toBe(false);
    const afterAoOff = ar.pixelRatio;
    stepWindow(40);
    stepWindow(40);
    stepWindow(40);
    expect(ar.pixelRatio).toBeLessThanOrEqual(afterAoOff);
    expect(ar.pixelRatio).toBe(0.6);
    expect(ratio).toBe(0.6);

    // 負荷が引いて 60 FPS が続けば再び回復できる
    stepWindow(60);
    stepWindow(60);
    expect(ar.pixelRatio).toBeGreaterThan(0.6);
  });
});

describe('RoomLightPool: 画質プリセットのスロット数', () => {
  it('slots 指定で PointLight の本数が減り、影付きは先頭 1 灯のまま', () => {
    const spots: LightSpot[] = Array.from({ length: 12 }, (_, i) => ({
      x: i * 3, y: 2.6, z: 0, color: 0xffffff, intensity: 8, distance: 10, decay: 1.7,
    }));
    const parent = new GFX.Group();
    new RoomLightPool(spots, parent, { slots: QUALITY_PROFILES.low.roomLightSlots, shadowMap: 256 });
    const lights = parent.children as GFX.PointLight[];
    expect(lights.length).toBe(QUALITY_PROFILES.low.roomLightSlots);
    expect(lights.filter((l) => l.castShadow).length).toBe(1);
    expect(lights[0]!.shadow.mapSize.x).toBe(256);
  });
});
