import { describe, expect, it } from 'vitest';
import * as GFX from '../../src/gfx';
import { GRID_LIGHTS, LightGrid } from '../../src/gfx/lightGrid';
import { MAX_LIGHTS } from '../../src/gfx/babylon/surfaceShader';
import { atmosphereOf, isNightRaid } from '../../src/world/NightRaid';
import type { MapData } from '../../src/core/types';

/** 決まった乱数（失敗を再現できるように） */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

describe('光源の仕分け表 (LightGrid)', () => {
  it('光が届く点のマスには、必ずその光源が入っている', () => {
    const rand = rng(1);
    const grid = new LightGrid();
    const cam = new GFX.PerspectiveCamera(85, 16 / 9, 0.1, 160);
    const v = new GFX.Vector3();
    let checked = 0;
    let listed = 0;
    for (let round = 0; round < 40; round++) {
      cam.position.set(rand() * 40 - 20, rand() * 8, rand() * 40 - 20);
      cam.rotation.set(rand() - 0.5, rand() * 6.28, 0, 'YXZ');
      cam.updateMatrixWorld();
      const lights = Array.from({ length: 24 }, () => ({ at: new GFX.Vector3(rand() * 60 - 30, rand() * 8, rand() * 60 - 30), r: 1 + rand() * 14 }));
      grid.begin(cam);
      lights.forEach((l, i) => grid.add(i, l.at, l.r));
      expect(grid.dropped).toBe(0);
      for (let k = 0; k < 400; k++) {
        const x = rand() * 2 - 1;
        const y = rand() * 2 - 1;
        const depth = 0.1 + rand() * rand() * 60;
        const p = cam.projectionMatrix.elements;
        v.set((x * depth) / p[0]!, (y * depth) / p[5]!, -depth).applyMatrix4(cam.matrixWorld);
        const cell = grid.lightsAt(x, y, depth);
        listed += cell.length;
        lights.forEach((l, i) => {
          if (l.at.distanceTo(v) >= l.r) return;
          checked++;
          expect(cell, `round ${round} light ${i}`).toContain(i);
        });
      }
    }
    expect(checked).toBeGreaterThan(5000);
    // 仕分けになっている（全光源を並べているだけではない）
    expect(listed / (40 * 400)).toBeLessThan(12);
  });

  it('1 マスの上限を超えた分は捨てて数え、番号は 8 bit に収まる', () => {
    const cam = new GFX.PerspectiveCamera();
    cam.updateMatrixWorld();
    const grid = new LightGrid();
    grid.begin(cam);
    for (let i = 0; i < GRID_LIGHTS + 1; i++) grid.add(i, new GFX.Vector3(0, 0, -5), 1);
    expect(grid.lightsAt(0, 0, 5)).toHaveLength(GRID_LIGHTS);
    expect(grid.dropped).toBeGreaterThan(0);
    expect(MAX_LIGHTS).toBeLessThan(255);
  });
});

describe('夜間の突入 (NightRaid)', () => {
  it('シードと施設だけで決まり、昼夜が混ざる。深夜営業の施設は必ず夜', () => {
    const nights = Array.from({ length: 1000 }, (_, seed) => isNightRaid({ seed, motif: 'residence' })).filter(Boolean).length;
    expect(nights).toBeGreaterThan(380);
    expect(nights).toBeLessThan(520);
    for (let seed = 0; seed < 50; seed++) expect(isNightRaid({ seed, motif: 'diner' })).toBe(true);
  });

  it('夜は外だけが暗くなり、屋内の照明は変わらない', () => {
    const seeds = Array.from({ length: 50 }, (_, i) => i);
    const night = seeds.find((seed) => isNightRaid({ seed, motif: 'office' }))!;
    const dusk = seeds.find((seed) => !isNightRaid({ seed, motif: 'office' }))!;
    const [n, d] = [night, dusk].map((seed) => atmosphereOf({ seed, motif: 'office' } as MapData));
    expect(n!.sunIntensity).toBeLessThan(d!.sunIntensity * 0.4);
    expect(n!.roomIntensity).toBe(d!.roomIntensity);
    expect(n!.exposure).toBe(d!.exposure);
  });
});
