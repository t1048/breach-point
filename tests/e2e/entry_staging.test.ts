import { describe, expect, it } from 'vitest';
import { validateMap, validateSiege, DEFAULT_SIEGE } from '../../src/core/DataLoader';
import type { MapData, SiegeEntryConfig, WindowDef } from '../../src/core/types';
import { applyEntryPoint, applyEntryStaging, vehicleBoxes } from '../../src/world/EntryStaging';
import type { BoxDef } from '../../src/core/types';
import { hasLineOfSight } from '../../src/weapons/Flashbang';
import { blockedAtFiltered } from '../../src/ai/shared/SquadRoute';
import { probeGround } from '../../src/world/Walk';
import { EventBus } from '../../src/core/EventBus';
import type { GameEventBus } from '../../src/core/events';
import { buildHeadlessWorld, generateRealMap, type GeneratorName } from './helpers/headlessWorld';

/**
 * 突入口の待機エリア: 隊員は車両の裏に立ち、建物の窓から見通せない。屋上階は屋上の床と階段で最上階へ降りられる。
 */
const GENS: GeneratorName[] = ['house_compact', 'house', 'embassy', 'downtown', 'supermarket', 'air_force_one', 'cargo_ship'];
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const FORCE_ROOF: SiegeEntryConfig = { ...DEFAULT_SIEGE.entry, roofAccessChance: 1 };

function stage(gen: GeneratorName, seed: number, cfg: SiegeEntryConfig = FORCE_ROOF): MapData {
  return applyEntryStaging(validateMap(generateRealMap(gen, seed)), cfg);
}

function isIndoor(map: MapData, x: number, z: number, y: number): boolean {
  return map.rooms.some(
    (r) => !r.outdoor && Math.abs((r.floorY ?? 0) - y) < 0.75 && Math.abs(x - r.x) <= r.width / 2 && Math.abs(z - r.z) <= r.depth / 2,
  );
}

/** 外窓の室内側の目線（窓の中心から 0.5m 室内） */
function windowEyes(map: MapData): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  for (const w of map.windows as WindowDef[]) {
    if (w.interior) continue;
    const y0 = w.y ?? 0;
    const nx = Math.abs(((w.yaw % 180) + 180) % 180 - 90) < 1 ? 1 : 0;
    const nz = 1 - nx;
    for (const s of [1, -1]) {
      const x = w.x + nx * 0.5 * s;
      const z = w.z + nz * 0.5 * s;
      if (isIndoor(map, x, z, y0) && !isIndoor(map, w.x - nx * 0.5 * s, w.z - nz * 0.5 * s, y0)) {
        for (const along of [-0.3, 0, 0.3]) {
          out.push({ x: x + nz * along * w.width, y: y0 + Math.min(1.6, w.sill + w.height * 0.6), z: z + nx * along * w.width });
        }
      }
    }
  }
  return out;
}

describe('entry staging', () => {
  it('siege.json の entry を読み込む', () => {
    const cfg = validateSiege({ entry: { apronDepth: 8, roofAccessChance: 0.5 } });
    expect(cfg.entry.apronDepth).toBe(8);
    expect(cfg.entry.roofAccessChance).toBe(0.5);
    expect(cfg.entry.suspectModeWeights.front).toBe(DEFAULT_SIEGE.entry.suspectModeWeights.front);
  });

  for (const gen of GENS) {
    it(`${gen}: 待機位置は車両の陰で窓から見えず、立てる`, () => {
      const stats = { maps: 0, rear: 0, roof: 0, terrace: 0, exposed: 0, slots: 0 };
      for (const seed of SEEDS) {
        const base = stage(gen, seed);
        stats.maps++;
        const ids = (base.entryPoints ?? []).map((e) => e.id);
        expect(ids[0]).toBe('front');
        if (ids.includes('rear')) stats.rear++;
        const roof = base.entryPoints?.find((e) => e.kind === 'roof');
        if (roof) {
          if (roof.labelEn.includes('terrace')) stats.terrace++;
          else stats.roof++;
        }
        const hw = buildHeadlessWorld(base, new EventBus() as unknown as GameEventBus);
        try {
          const eyes = windowEyes(base);
          for (const ep of base.entryPoints ?? []) {
            const m = applyEntryPoint(base, ep.id);
            expect(m.playerSpawn).toEqual(ep.spawn);
            // 先頭 8 名（プレイヤー + 隊員）
            for (const s of ep.slots.slice(0, 8)) {
              stats.slots++;
              expect(blockedAtFiltered(hw.colliders, s.x, s.z, 0.3, s.y), `${gen}#${seed} ${ep.id} slot blocked @${s.x},${s.z}`).toBe(false);
              const g = probeGround(hw.colliders, s.x, s.z, s.y, 0.3, false);
              expect(g, `${gen}#${seed} ${ep.id} no ground @${s.x},${s.y},${s.z}`).not.toBeNull();
              expect(Math.abs(g! - s.y)).toBeLessThan(0.1);
              if (ep.method !== 'ground') continue;
              const head = { x: s.x, y: s.y + 1.55, z: s.z };
              const seer = eyes.find((e) => hasLineOfSight(hw.colliders, e, head));
              if (seer) {
                stats.exposed++;
                if (process.env.ENTRY_TRACE) console.log(`  exposed ${gen}#${seed} ${ep.id} slot=${ep.slots.indexOf(s)} @${s.x},${s.z} from ${seer.x.toFixed(1)},${seer.y.toFixed(1)},${seer.z.toFixed(1)} floor=${base.floor.width}x${base.floor.depth}`);
              }
            }
          }
        } finally {
          hw.dispose();
        }
      }
      console.log(`[entry] ${gen}: ${JSON.stringify(stats)}`);
      // 地上の待機位置の頭は、窓から見えない
      expect(stats.exposed).toBe(0);
    }, 120000);
  }

  it('屋上階: 屋上の床・階段・手すりができ、確率 0 なら作らない', () => {
    let made = 0;
    for (const seed of SEEDS) {
      const m = stage('embassy', seed);
      const off = stage('embassy', seed, { ...DEFAULT_SIEGE.entry, roofAccessChance: 0 });
      expect(off.stairs.some((s) => s.id === 'roof_access_stair')).toBe(false);
      const st = m.stairs.find((s) => s.id === 'roof_access_stair');
      if (!st) continue;
      made++;
      const roof = m.entryPoints!.find((e) => e.kind === 'roof')!;
      expect(roof.method).toBe('heli');
      expect(st.steps * st.rise + (st.y ?? 0)).toBeCloseTo(roof.target.y, 3);
      expect(m.rooms.some((r) => r.outdoor && r.name === '屋上' && Math.abs((r.floorY ?? 0) - roof.target.y) < 1e-6)).toBe(true);
    }
    expect(made).toBeGreaterThan(SEEDS.length / 2);
  });

  it('車両は雑な向きで止まっていて、車両の間は人が通れる', () => {
    const gap = (a: BoxDef[], b: BoxDef[]): number => {
      let best = Infinity;
      for (const x of a)
        for (const y of b) {
          const gx = Math.max(0, Math.abs(x.x - y.x) - (x.width + y.width) / 2);
          const gz = Math.max(0, Math.abs(x.z - y.z) - (x.depth + y.depth) / 2);
          best = Math.min(best, Math.hypot(gx, gz));
        }
      return best;
    };
    let skewed = 0;
    let total = 0;
    for (const gen of ['house', 'embassy', 'downtown', 'supermarket'] as GeneratorName[]) {
      for (const seed of SEEDS) {
        const m = stage(gen, seed);
        const vs = m.vehicles ?? [];
        expect(vs.length).toBeGreaterThanOrEqual(2);
        for (let i = 0; i < vs.length; i++) {
          total++;
          if (Math.abs(((vs[i]!.rotY % 90) + 90) % 90) > 3 && Math.abs(((vs[i]!.rotY % 90) + 90) % 90) < 87) skewed++;
          for (let j = i + 1; j < vs.length; j++) {
            expect(gap(vehicleBoxes(vs[i]!), vehicleBoxes(vs[j]!)), `${gen}#${seed} vehicles ${i}-${j}`).toBeGreaterThanOrEqual(DEFAULT_SIEGE.entry.vehicleGap.min - 0.01);
          }
        }
      }
    }
    // ほとんどの車両は辺に平行でない（整列していない）
    expect(skewed / total).toBeGreaterThan(0.7);
  });

  it('同じシードなら同じ結果（決定論的）', () => {
    expect(JSON.stringify(stage('house', 5))).toBe(JSON.stringify(stage('house', 5)));
  });
});
