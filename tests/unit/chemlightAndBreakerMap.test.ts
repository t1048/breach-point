import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createGameEventBus } from '../../src/core/events';
import { validateWeapons } from '../../src/core/DataLoader';
import type { InputManager } from '../../src/core/InputManager';
import type { PlayerController } from '../../src/player/PlayerController';
import type { FlashOverlay } from '../../src/ui/FlashOverlay';
import { Flashbang } from '../../src/weapons/Flashbang';
import type { WeaponSystem } from '../../src/weapons/WeaponSystem';
import { suspectWeapons, swatWeapons } from '../../src/modes/suspect_mode/SuspectMode';
import type { Collider } from '../../src/world/WorldBuilder';

const weaponsJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data/weapons.json'), 'utf-8'));
const defs = validateWeapons(weaponsJson);

const floor: Collider = { kind: 'floor', aabb: { min: { x: -20, y: -0.2, z: -20 }, max: { x: 20, y: 0, z: 20 } } } as Collider;

function makeHarness() {
  const position = new THREE.Vector3(0, 0, 0);
  const player = {
    position,
    yawRad: 0,
    pitchRad: -0.3,
    getEyePosition: (out = new THREE.Vector3()) => out.set(position.x, position.y + 1.6, position.z),
  };
  const pressed = new Set<string>();
  let mouse = false;
  const input = {
    isOrderMenuOpen: false,
    isPointerLocked: true,
    isMouseDown: () => mouse,
    wasMousePressed: () => false,
    wasPressed: (a: string) => pressed.delete(a),
  };
  const ws = { suppressFire: false } as unknown as WeaponSystem;
  const overlay = { trigger: vi.fn(), update: vi.fn() };
  const fb = new Flashbang(
    player as unknown as PlayerController,
    input as unknown as InputManager,
    [floor],
    defs,
    createGameEventBus(),
    ws,
    overlay as unknown as FlashOverlay,
    3.0,
  );
  const click = () => {
    mouse = true;
    fb.update(0.016);
    mouse = false;
    fb.update(0.016);
  };
  return { fb, pressed, click, player };
}

describe('ケミカルライト（容疑者モードの投擲ガジェット）', () => {
  it('weapons.json の chemlight は容疑者用の投擲物で、発光パラメータを持つ。武器スロットには入らない', () => {
    const chem = defs.find((w) => w.id === 'chemlight')!;
    expect(chem.category).toBe('throwable');
    expect(chem.faction).toBe('suspect');
    expect(chem.throwable?.glow?.maxLit).toBeGreaterThan(0);
    expect(suspectWeapons(defs).some((w) => w.id === 'chemlight')).toBe(false);
    expect(swatWeapons(defs).some((w) => w.id === 'chemlight')).toBe(false);
  });

  it('3 で構えて投げると転がって止まり、光り続ける。光の中に立つと chemLitAt が true。PointLight は maxLit 本で固定', () => {
    const { fb, pressed, click } = makeHarness();
    fb.setCount(0);
    fb.setGasCount(0);
    fb.setChemCount(4);
    const glow = defs.find((w) => w.id === 'chemlight')!.throwable!.glow!;
    const pool = fb.root.children.filter((o) => o.name === 'chemlight-pool');
    expect(pool.length).toBe(glow.maxLit);

    pressed.add('slot3');
    fb.update(0.016);
    expect(fb.equipped).toBe(true);
    expect(fb.weapon.id).toBe('chemlight');

    click();
    expect(fb.remainingChem).toBe(3);
    expect(fb.activeChemCount).toBe(1);
    for (let i = 0; i < 200; i++) fb.update(0.02);
    const stick = fb.root.children.find((o) => o.name === 'chemlight')!;
    expect(stick.position.y).toBeLessThan(0.2); // 床に落ちた
    expect(fb.activeChemCount).toBe(1); // 起爆せず残る
    const lit = pool.filter((l) => (l as THREE.PointLight).intensity > 0);
    expect(lit.length).toBe(1);
    expect(fb.chemLitAt({ x: stick.position.x, y: 0.9, z: stick.position.z + 0.5 })).toBe(true);
    expect(fb.chemLitAt({ x: stick.position.x + 10, y: 0.9, z: stick.position.z })).toBe(false);

    // 本数を超えて投げても照らすライトは maxLit 本まで
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 60; k++) fb.update(0.02);
      if (!fb.equipped) {
        pressed.add('slot3');
        fb.update(0.016);
      }
      click();
    }
    for (let i = 0; i < 100; i++) fb.update(0.02);
    expect(fb.remainingChem).toBe(0);
    expect(fb.activeChemCount).toBe(4);
    expect(fb.equipped).toBe(false);
    expect(fb.root.children.filter((o) => o.name === 'chemlight-pool').length).toBe(glow.maxLit);
    expect(pool.filter((l) => (l as THREE.PointLight).intensity > 0).length).toBe(glow.maxLit);
    fb.dispose();
  });

  it('支給されていなければ PointLight を作らない（SWAT モードのライト数を増やさない）', () => {
    const { fb } = makeHarness();
    expect(fb.root.children.filter((o) => o.name === 'chemlight-pool').length).toBe(0);
    fb.dispose();
  });
});

describe('ミニマップ: 配電盤の位置', () => {
  function recordingCtx() {
    const texts: string[] = [];
    const fills: string[] = [];
    let fillStyle = '';
    const target: Record<string, unknown> = {
      canvas: { width: 200, height: 200 },
      fillText: (s: string) => texts.push(s),
      measureText: () => ({ width: 10 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      fill: () => fills.push(fillStyle),
    };
    const ctx = new Proxy(target, {
      get: (t, k: string) => (k in t ? t[k] : () => {}),
      set: (t, k: string, v) => {
        if (k === 'fillStyle') fillStyle = String(v);
        t[k] = v;
        return true;
      },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, fills };
  }

  it('同じ階なら配電盤アイコンとラベルを描き、落ちていれば赤、別の階なら描かない', async () => {
    const { drawFloorPlan } = await import('../../src/ui/Minimap');
    const map = {
      id: 'm',
      rooms: [{ id: 'r', name: 'R', x: 0, z: 0, width: 10, depth: 10, floorY: 0 }],
      walls: [],
      doors: [],
      covers: [],
      stairs: [],
      playerSpawn: { x: 0, z: 0, yaw: 0 },
      floor: { width: 20, depth: 20 },
      ceilingHeight: 3,
    } as unknown as Parameters<typeof drawFloorPlan>[1];
    const a = recordingCtx();
    drawFloorPlan(a.ctx, map, { floorY: 0, breaker: { x: 1, z: 1, floorY: 0, on: true } });
    expect(a.texts.some((s) => /配電盤|Breaker/.test(s))).toBe(true);
    expect(a.fills.some((f) => f.includes('255, 210, 77'))).toBe(true);

    const b = recordingCtx();
    drawFloorPlan(b.ctx, map, { floorY: 0, breaker: { x: 1, z: 1, floorY: 0, on: false } });
    expect(b.fills.some((f) => f.includes('255, 96, 72'))).toBe(true);

    const c = recordingCtx();
    drawFloorPlan(c.ctx, map, { floorY: 0, breaker: { x: 1, z: 1, floorY: 4, on: true } });
    expect(c.texts.some((s) => /配電盤|Breaker/.test(s))).toBe(false);
  });
});
