import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { validatePlayerConfig, validateSiege, validateWeapons } from '../../src/core/DataLoader';
import { createGameEventBus } from '../../src/core/events';
import type { InputManager } from '../../src/core/InputManager';
import type { MapData } from '../../src/core/types';
import { PlayerController } from '../../src/player/PlayerController';
import { fatigueTier, playerFatigueEffects, symptomStrength } from '../../src/rules/siegeFatigue';
import { WeaponSystem } from '../../src/weapons/WeaponSystem';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf-8'));
const siege = validateSiege(read('siege.json'));
const playerCfg = validatePlayerConfig(read('player.json'));
const DEG2RAD = Math.PI / 180;

afterEach(() => {
  vi.restoreAllMocks();
});

function makePlayer(fatigue: number, held: Set<string> = new Set()) {
  const input = {
    consumeMouseDelta: () => ({ x: 0, y: 0 }),
    isDown: (a: string) => held.has(a),
    wasPressed: () => false,
  } as unknown as InputManager;
  const map = { playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 } } as unknown as MapData;
  const p = new PlayerController(new THREE.PerspectiveCamera(), input, [], playerCfg, createGameEventBus(), map);
  p.setFatigueEffects(playerFatigueEffects(fatigue, siege.player));
  const cues: string[] = [];
  p.onFatigueCue = (cue) => cues.push(cue);
  return { p, cues, held };
}

describe('籠城の消耗: 効果は消耗に比例する', () => {
  it('siege.json は比例の設定で読める。キーが無ければ既定値で補う', () => {
    expect(siege.player.spreadAddDegAt100).toBeGreaterThan(0);
    expect(siege.player.breath.runSecAt100).toBeGreaterThan(0);
    const d = validateSiege({ startFatigue: 55, supplyFatigue: 15 });
    expect(d.player.tremor.deg).toBeGreaterThan(0);
    expect(d.player.fumble.chanceAt100).toBeGreaterThan(0);
  });

  it('同じ段階の中でも、消耗が増えれば効果が強まる（停電の +10 も、差し入れの回復も効く）', () => {
    const e55 = playerFatigueEffects(55, siege.player);
    const e65 = playerFatigueEffects(65, siege.player);
    const e15 = playerFatigueEffects(15, siege.player);
    expect(fatigueTier(55, siege.player.tiers)).toBe(fatigueTier(65, siege.player.tiers));
    expect(e65.spreadAddDeg).toBeGreaterThan(e55.spreadAddDeg);
    expect(e65.reloadMul).toBeGreaterThan(e55.reloadMul);
    expect(e65.speedMul).toBeLessThan(e55.speedMul);
    expect(e65.tremorPerSec).toBeGreaterThan(e55.tremorPerSec);
    expect(e65.breathDrainPerSec).toBeGreaterThan(e55.breathDrainPerSec);
    expect(e65.fumbleChance).toBeGreaterThan(e55.fumbleChance);
    expect(e15.spreadAddDeg).toBeLessThan(e55.spreadAddDeg);
  });

  it('症状は symptomStartAt 以下では出ず、消耗 100 で最大になる', () => {
    const start = siege.player.symptomStartAt;
    expect(symptomStrength(start, siege.player)).toBe(0);
    expect(symptomStrength(100, siege.player)).toBe(1);
    const e = playerFatigueEffects(start, siege.player);
    expect(e.tremorPerSec).toBe(0);
    expect(e.breathDrainPerSec).toBe(0);
    expect(e.fumbleChance).toBe(0);
  });
});

describe('籠城の消耗: プレイヤーの症状', () => {
  it('走り続けると息が切れて走れなくなり、休むとまた走れる', () => {
    const { p, cues, held } = makePlayer(100, new Set(['moveForward']));
    const runSec = siege.player.breath.runSecAt100;
    for (let t = 0; t < runSec + 0.5; t += 0.05) p.update(0.05);
    expect(p.isWinded).toBe(true);
    expect(p.moveMode).toBe('quiet');
    expect(cues).toContain('winded');
    expect(cues).toContain('breath');
    held.clear();
    const restSec = siege.player.breath.recoverSec * siege.player.breath.resumeAt;
    for (let t = 0; t < restSec + 0.5; t += 0.05) p.update(0.05);
    expect(p.isWinded).toBe(false);
  });

  it('消耗が症状の出始め以下なら、いくら走っても息は切れない', () => {
    const { p } = makePlayer(siege.player.symptomStartAt, new Set(['moveForward']));
    for (let t = 0; t < 30; t += 0.05) p.update(0.05);
    expect(p.isWinded).toBe(false);
    expect(p.breathLevel).toBe(1);
  });

  it('手が震えると、照準（撃つ向き）そのものが tremor.deg ずれる', () => {
    const { p, cues } = makePlayer(100);
    const yaw0 = p.yawRad;
    vi.spyOn(Math, 'random').mockReturnValue(0); // 震えが起き、向きは真横（yaw だけ）
    p.update(0.016);
    vi.restoreAllMocks();
    vi.spyOn(Math, 'random').mockReturnValue(0.999); // 次の震えは起こさない
    for (let t = 0; t < siege.player.tremor.sec + 0.2; t += 0.016) p.update(0.016);
    expect(cues).toContain('tremor');
    expect(p.yawRad - yaw0).toBeCloseTo(siege.player.tremor.deg * DEG2RAD, 3);
  });
});

describe('籠城の消耗: 装填のもたつき', () => {
  it('もたつくと装填が addSec 延び、合図が出る', () => {
    const rifle = validateWeapons(read('weapons.json')).find((w) => w.id === 'machine_pistol')!;
    const player = {
      position: new THREE.Vector3(),
      alive: true,
      isMoving: false,
      yawRad: 0,
      pitchRad: 0,
      speedMultiplier: 1,
      reloadTimeMul: 1,
      reloadFumbleChance: 1,
      reloadFumbleAddSec: siege.player.fumble.addSec,
      getEyePosition: (out = new THREE.Vector3()) => out.set(0, 1.6, 0),
      addViewKick: () => undefined,
    };
    const pressed = new Set<string>();
    const input = {
      isMouseDown: () => false,
      wasMousePressed: () => false,
      wasPressed: (a: string) => pressed.delete(a),
      isDown: () => false,
      isPointerLocked: true,
      isOrderMenuOpen: false,
    };
    const ws = new WeaponSystem(
      player as unknown as PlayerController,
      input as unknown as InputManager,
      [],
      [{ ...rifle, reserveMagazines: undefined }],
      createGameEventBus(),
    );
    let fumbles = 0;
    ws.onReloadFumble = () => fumbles++;
    // 1 発撃った扱いにして装填できるようにする
    (ws as unknown as { ammo: Map<string, number> }).ammo.set(rifle.id, rifle.magazineSize - 1);
    pressed.add('reload');
    ws.update(0.016);
    expect(fumbles).toBe(1);
    expect(ws.isReloading).toBe(true);
    // 本来の装填時間を過ぎてもまだ終わらない
    for (let t = 0; t < rifle.reloadTime + 0.1; t += 0.05) ws.update(0.05);
    expect(ws.isReloading).toBe(true);
    for (let t = 0; t < siege.player.fumble.addSec; t += 0.05) ws.update(0.05);
    expect(ws.isReloading).toBe(false);
  });
});
