import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { ModularGeneratorTemplate } from '../../src/core/types';
import { generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';

/**
 * ドアの無い開口（アーチ）の出方。突入した先で開口越しの射線が通り続けないよう、
 * 閉路はドア、廊下以外の部屋はアーチ 1 つまで、という建物らしさの契約を検証する。
 */
const TEMPLATES = ['house_compact', 'house', 'embassy'] as const;
const SEEDS = 40;

function load(id: string): ModularGeneratorTemplate {
  return validateGeneratorTemplate(JSON.parse(readFileSync(`public/data/generators/${id}.json`, 'utf8'))) as ModularGeneratorTemplate;
}

describe('アーチ開口の分布', () => {
  for (const id of TEMPLATES) {
    it(`${id}: 閉路はドア・廊下以外の部屋のアーチは 1 つまで・アーチは少数派`, () => {
      const tpl = load(id);
      let arches = 0;
      let total = 0;
      let fallbacks = 0;
      let multiArchMaps = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const { meta } = generateModularMapWithMeta(tpl, seed * 7919, id, 2.1);
        if (meta.usedFallback) {
          fallbacks++;
          continue;
        }
        const cat = new Map(Object.entries(meta.roomMeta).map(([rid, r]) => [rid, r.category] as const));
        const perRoom = new Map<string, number>();
        for (const o of meta.openings) {
          if (o.style === 'exterior_door') continue;
          total++;
          if (o.style !== 'arch') continue;
          const core = meta.roomMeta[o.roomA]?.coreId !== undefined || meta.roomMeta[o.roomB]?.coreId !== undefined;
          // 階段室↔廊下のアーチは「階段を上がったら廊下」という仕様なので少数派の集計から除く
          if (core) total--;
          else arches++;
          if (!core) expect(o.kind, `${id} seed ${seed}: 閉路 ${o.id} がアーチ`).not.toBe('loop');
          for (const r of [o.roomA, o.roomB]) {
            if (cat.get(r) === 'corridor' || meta.roomMeta[r]?.coreId !== undefined) continue;
            perRoom.set(r, (perRoom.get(r) ?? 0) + 1);
          }
        }
        // 扉が収まらない短い共有辺では連結を優先してアーチのまま開ける（SpatialSolver.tryOpen）ため、ごく稀に 2 本目が出る
        if ([...perRoom.values()].some((n) => n > 1)) multiArchMaps++;
      }
      expect(fallbacks).toBeLessThanOrEqual(Math.ceil(SEEDS * 0.1));
      expect(multiArchMaps, `${id}: 廊下以外の部屋にアーチが 2 つ以上ある間取り`).toBeLessThanOrEqual(Math.ceil(SEEDS * 0.05));
      expect(arches / Math.max(1, total)).toBeLessThan(0.2);
    });
  }
});

describe('段を横切らない平面経路（solidStairs）', () => {
  // 床（y=-3.2）の上に、z=0 から +z へ 0.3m ごとに 0.18m ずつ上がる段を 6 段置く（x は -1..1）
  const floor = { kind: 'floor' as const, aabb: { min: { x: -10, y: -3.42, z: -10 }, max: { x: 10, y: -3.2, z: 10 } } };
  const steps = Array.from({ length: 6 }, (_, i) => ({
    kind: 'stair' as const,
    aabb: { min: { x: -1, y: -3.2, z: i * 0.3 }, max: { x: 1, y: -3.2 + 0.18 * (i + 1), z: (i + 1) * 0.3 } },
  }));
  const colliders = [floor, ...steps] as never;

  it('既定では低い段は段差として越えられるが、solidStairs では段の上を床として扱わない', async () => {
    const { blockedAtFiltered } = await import('../../src/ai/SquadRoute');
    // 1 段目（上面 -3.02）の真上
    expect(blockedAtFiltered(colliders, 0, 0.15, 0.3, -3.2)).toBe(false);
    expect(blockedAtFiltered(colliders, 0, 0.15, 0.3, -3.2, undefined, { solidStairs: true })).toBe(true);
    // 段から離れた床は通れる
    expect(blockedAtFiltered(colliders, 2, 0.15, 0.3, -3.2, undefined, { solidStairs: true })).toBe(false);
  });
});
