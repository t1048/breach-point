import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_NIGHT_VISION, validatePlayerConfig } from '../../src/core/DataLoader';
import type { PostFX } from '../../src/core/PostFX';
import type { HumanoidBody } from '../../src/ai/shared/HumanoidBody';
import { NightVision, nvgGenerationFor, selfLightBounce, stepWhiteout } from '../../src/player/NightVision';
import { allyDarkModeFor, FlashlightSystem, type FlashlightAlly } from '../../src/world/Flashlights';

const playerJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data/player.json'), 'utf-8'));
const nvCfg = validatePlayerConfig(playerJson).nightVision;

function makeAlly(id: string, x: number, z: number): FlashlightAlly & { down: boolean } {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.updateMatrixWorld(true);
  const head = new THREE.Group();
  group.add(head);
  const body = {
    group,
    px: x,
    pz: z,
    footY: 0,
    yawRad: 0,
    attachToHead: (o: THREE.Object3D) => head.add(o),
  } as unknown as HumanoidBody;
  return { id, body, down: false };
}

function withDomShim<T>(fn: () => T): T {
  const fakeCanvas = { style: { cssText: '', opacity: '0' }, width: 0, height: 0, getContext: () => null, remove: vi.fn() };
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  globalThis.document = { createElement: () => fakeCanvas } as unknown as Document;
  globalThis.window = { innerWidth: 1280, innerHeight: 720 } as unknown as Window & typeof globalThis;
  try {
    return fn();
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
}

describe('暗視装置の世代データ', () => {
  it('player.json の nightVision を読み込み、gen1 は緑・オートゲート無し・白飛びあり', () => {
    expect(nvCfg.gen1.autoGate).toBe(false);
    expect(nvCfg.gen1.whiteoutGain).toBeGreaterThan(0);
    expect(nvCfg.gen1.phosphor[1]).toBeGreaterThan(nvCfg.gen1.phosphor[0]);
    expect(nvCfg.gen1.phosphor[1]).toBeGreaterThan(nvCfg.gen1.phosphor[2]);
    expect(nvCfg.gen3.autoGate).toBe(true);
    expect(nvCfg.gen3.whiteoutGain).toBe(0);
  });

  it('nightVision を省略すると既定値、範囲外は弾く', () => {
    const { nightVision: _omit, ...rest } = playerJson;
    expect(validatePlayerConfig(rest).nightVision).toEqual(DEFAULT_NIGHT_VISION);
    expect(() =>
      validatePlayerConfig({ ...playerJson, nightVision: { gen1: { ...playerJson.nightVision.gen1, phosphor: [1, 1] } } }),
    ).toThrow();
    expect(() =>
      validatePlayerConfig({ ...playerJson, nightVision: { gen1: { ...playerJson.nightVision.gen1, gainDark: 0 } } }),
    ).toThrow();
  });

  it('最初から gen1、gadget:nvg 解放で gen3', () => {
    expect(nvgGenerationFor(false)).toBe('gen1');
    expect(nvgGenerationFor(true)).toBe('gen3');
  });
});

describe('gen1: ライトを浴びると白飛び', () => {
  it('stepWhiteout は浴びた瞬間に飽和し、外れると whiteoutRecoverSec で戻る。gen3 は白飛びしない', () => {
    let w = 0;
    for (let i = 0; i < 10; i++) w = stepWhiteout(w, 0.6, 0.016, nvCfg.gen1);
    expect(w).toBeGreaterThan(0.9);
    // 半分の時間ではまだ残光が残る
    let t = 0;
    while (t < nvCfg.gen1.whiteoutRecoverSec * 0.5) {
      w = stepWhiteout(w, 0, 0.016, nvCfg.gen1);
      t += 0.016;
    }
    expect(w).toBeGreaterThan(0.3);
    while (t < nvCfg.gen1.whiteoutRecoverSec + 0.1) {
      w = stepWhiteout(w, 0, 0.016, nvCfg.gen1);
      t += 0.016;
    }
    expect(w).toBe(0);
    expect(stepWhiteout(0, 1, 0.5, nvCfg.gen3)).toBe(0);
  });

  it('NightVision(gen1) はオートゲートせずゲイン固定、白飛びを PostFX へ渡す。setGeneration で gen3 に切り替わる', () => {
    withDomShim(() => {
      const calls: unknown[][] = [];
      const postfx = { setNightVision: (...a: unknown[]) => calls.push(a) } as unknown as PostFX;
      const sound = vi.fn();
      const nv = new NightVision({
        postfx,
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        host: { appendChild: vi.fn() } as unknown as HTMLElement,
        equipmentLights: [],
        generation: 'gen1',
        config: nvCfg,
        toggleSound: sound,
      });
      nv.setOn(true);
      expect(sound).toHaveBeenCalledWith(true);
      for (let i = 0; i < 10; i++) nv.update(0.05, true, 0);
      expect(nv.effectiveGain).toBeCloseTo(nvCfg.gen1.gainDark, 3);
      for (let i = 0; i < 30; i++) nv.update(0.016, true, { intensity: 1, uvX: 0.4, uvY: 0.5 });
      expect(nv.effectiveGain).toBeCloseTo(nvCfg.gen1.gainDark, 3);
      expect(nv.whiteoutLevel).toBeGreaterThan(0.9);
      const opts = calls[calls.length - 1]![7] as { phosphor: number[]; whiteout: number };
      expect(opts.whiteout).toBeGreaterThan(0.9);
      expect(opts.phosphor).toEqual(nvCfg.gen1.phosphor);

      nv.setGeneration('gen3');
      for (let i = 0; i < 30; i++) nv.update(0.016, true, { intensity: 1, uvX: 0.4, uvY: 0.5 });
      expect(nv.whiteoutLevel).toBe(0);
      expect(nv.effectiveGain).toBeLessThan(nvCfg.gen3.gainDark);
      nv.setOn(false);
      expect(sound).toHaveBeenLastCalledWith(false);
      nv.dispose();
    });
  });

  it('自分のライトの照り返しは gen1 だけ、壁が近いほど強い', () => {
    expect(selfLightBounce(0.2, nvCfg.gen1)).toBeGreaterThan(selfLightBounce(1.5, nvCfg.gen1));
    expect(selfLightBounce(nvCfg.gen1.selfBounceRange + 0.1, nvCfg.gen1)).toBe(0);
    expect(selfLightBounce(0.1, nvCfg.gen3)).toBe(0);
  });
});

describe('分隊のライト / 暗視装置はプレイヤーに合わせる', () => {
  it('allyDarkModeFor: ライト優先、次に暗視装置', () => {
    expect(allyDarkModeFor(true, false)).toBe('light');
    expect(allyDarkModeFor(true, true)).toBe('light');
    expect(allyDarkModeFor(false, true)).toBe('nvg');
    expect(allyDarkModeFor(false, false)).toBe('off');
  });

  it('停電中に light ならライトを点け、nvg なら暗視装置を下ろす。通電中・ダウン中は消える。プールは 4 本のまま', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 100);
    cam.position.set(0, 1.6, 5);
    cam.updateMatrixWorld(true);
    const allies = [makeAlly('a1', 0, 0), makeAlly('a2', 1, 0), makeAlly('a3', 2, 0)];
    for (const a of allies) scene.add(a.body.group);
    const fl = new FlashlightSystem({ scene, camera: cam, colliders: [], suspects: () => [], playerLight: true, allies: () => allies });
    const pool = scene.children.filter((o): o is THREE.SpotLight => o instanceof THREE.SpotLight && o.name === 'flashlight-pool');
    expect(pool.length).toBe(4);

    fl.allyMode = 'light';
    fl.dark = false;
    fl.update(1);
    expect(fl.allyLitCount).toBe(0);

    fl.dark = true;
    fl.update(0.05);
    expect(fl.allyLitCount).toBe(0); // 点灯までの短い手間取り
    fl.update(0.5);
    expect(fl.allyLitCount).toBe(3);
    expect(pool.filter((s) => s.intensity > 0).length).toBe(3);
    // 隊員のライトはプレイヤーの暗視装置を眩ませない
    expect(fl.glareInfo({ x: 0, y: 1.24, z: -3 }, { x: 0, y: 0, z: 1 }, cam).intensity).toBe(0);

    allies[0]!.down = true;
    fl.update(0.016);
    expect(fl.allyLitCount).toBe(2);
    allies[0]!.down = false;

    fl.allyMode = 'nvg';
    fl.update(0.016);
    expect(fl.allyLitCount).toBe(0);
    expect(fl.allyNvgCount).toBe(3);
    expect(pool.every((s) => s.intensity === 0)).toBe(true);

    fl.dark = false;
    fl.update(0.016);
    expect(fl.allyNvgCount).toBe(0);

    fl.dispose();
  });
});
