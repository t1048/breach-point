import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { ModularGeneratorTemplate, RoomDef } from '../../src/core/types';
import { generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';
import { detectArchOpenings, type ArchWallCollider } from '../../src/world/archOpenings';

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
        for (const [r, n] of perRoom) expect(n, `${id} seed ${seed}: ${r} のアーチ数`).toBeLessThanOrEqual(1);
      }
      expect(fallbacks).toBeLessThanOrEqual(Math.ceil(SEEDS * 0.1));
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
    const { blockedAtFiltered } = await import('../../src/ai/shared/SquadRoute');
    // 1 段目（上面 -3.02）の真上
    expect(blockedAtFiltered(colliders, 0, 0.15, 0.3, -3.2)).toBe(false);
    expect(blockedAtFiltered(colliders, 0, 0.15, 0.3, -3.2, undefined, { solidStairs: true })).toBe(true);
    // 段から離れた床は通れる
    expect(blockedAtFiltered(colliders, 2, 0.15, 0.3, -3.2, undefined, { solidStairs: true })).toBe(false);
  });
});

describe('detectArchOpenings: 壁なしオープン境界と通常アーチの区別', () => {
  const wall = (x0: number, x1: number, z0: number, z1: number, y0 = 0, y1 = 3.0): ArchWallCollider => ({
    kind: 'wall',
    aabb: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
  });
  const rail = (x0: number, x1: number, z0: number, z1: number, y0 = 0, y1 = 1.05): ArchWallCollider => ({
    kind: 'rail',
    aabb: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
  });

  // 共有辺: z = 0, x ∈ [0, 3.6]（幅 3.6m <= 4.2m）
  const rooms: RoomDef[] = [
    { id: 'stair_core_1F_0', name: '階段', x: 1.8, z: -1.5, width: 3.6, depth: 3.0, floorY: 0 },
    { id: 'living_hub_1F_0', name: 'リビング', x: 1.8, z: 2.0, width: 3.6, depth: 4.0, floorY: 0 },
  ];

  it('共有壁が全面除去されたオープン階段境界（端の直交壁の半厚み t/2 のみ接する）はアーチとして検出しない', () => {
    const colliders: ArchWallCollider[] = [
      // 端 x=0, x=3.6 の直交壁（厚さ 0.24m → 境界内側へ 0.12m はみ出す）
      wall(-0.12, 0.12, -3.0, 4.0),
      wall(3.48, 3.72, -3.0, 4.0),
    ];
    expect(detectArchOpenings(rooms, colliders, [], [])).toEqual([]);
  });

  it('2F オープン階段・吹き抜け境界（壁なし＋一部に rail 手すり）はアーチとして検出しない', () => {
    const upperRooms: RoomDef[] = [
      { id: 'stair_core_2F_0', name: '階段', x: 1.8, z: -1.5, width: 3.6, depth: 3.0, floorY: 3.2 },
      { id: 'corridor_2F_0', name: '廊下', x: 1.8, z: 2.0, width: 3.6, depth: 4.0, floorY: 3.2 },
    ];
    const colliders: ArchWallCollider[] = [
      wall(-0.12, 0.12, -3.0, 4.0, 3.2, 6.2),
      wall(3.48, 3.72, -3.0, 4.0, 3.2, 6.2),
      rail(0.12, 2.3, -0.06, 0.06, 3.2, 4.25),
    ];
    expect(detectArchOpenings(upperRooms, colliders, [], [])).toEqual([]);
  });

  it('壁囲い階段室や通常部屋間のアーチ（袖壁＋垂れ壁あり）は従来どおり検出する', () => {
    const colliders: ArchWallCollider[] = [
      wall(-0.12, 0.12, -3.0, 4.0),
      wall(3.48, 3.72, -3.0, 4.0),
      // 共有辺 z=0 の左右袖壁と開口 x∈[1.1, 2.5] 上部の垂れ壁
      wall(0.12, 1.1, -0.12, 0.12),
      wall(2.5, 3.48, -0.12, 0.12),
      wall(1.1, 2.5, -0.12, 0.12, 2.25, 3.0),
    ];
    const arches = detectArchOpenings(rooms, colliders, [], []);
    expect(arches).toHaveLength(1);
    expect(arches[0]!.x).toBeCloseTo(1.8, 2);
    expect(arches[0]!.z).toBeCloseTo(0, 2);
    expect(arches[0]!.width).toBeCloseTo(1.4, 2);
    expect(arches[0]!.height).toBeCloseTo(2.25, 2);
  });

  it('全幅アーチでも上部垂れ壁（lintel）があれば検出する', () => {
    const narrowRooms: RoomDef[] = [
      { id: 'corridor_1F_0', name: '廊下', x: 0.8, z: -1.5, width: 1.6, depth: 3.0, floorY: 0 },
      { id: 'living_1F_0', name: 'リビング', x: 0.8, z: 2.0, width: 1.6, depth: 4.0, floorY: 0 },
    ];
    const colliders: ArchWallCollider[] = [
      wall(-0.12, 0.12, -3.0, 4.0),
      wall(1.48, 1.72, -3.0, 4.0),
      wall(0.12, 1.48, -0.12, 0.12, 2.25, 3.0),
    ];
    const arches = detectArchOpenings(narrowRooms, colliders, [], []);
    expect(arches).toHaveLength(1);
    expect(arches[0]!.width).toBeCloseTo(1.36, 2);
  });
});
