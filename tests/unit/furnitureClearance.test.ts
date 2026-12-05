import { describe, expect, it } from 'vitest';
import type { BoxDef } from '../../src/core/types';
import type { Collider } from '../../src/world/WorldBuilder';
import { registerGroundPolicy } from '../../src/world/Walk';
import { squadRoute } from '../../src/ai/shared/SquadRoute';
import { makesTightWallSlot, PROP_CLOSED_GAP, PROP_PASS_GAP } from '../../src/world/generator/Placement';
import { generateSample, seedList } from './helpers/modularMetrics';

function box(minX: number, minZ: number, maxX: number, maxZ: number, kind: Collider['kind'] = 'wall'): Collider {
  return { kind, aabb: { min: { x: minX, y: 0, z: minZ }, max: { x: maxX, y: 2.4, z: maxZ } } };
}

function rectOf(c: BoxDef): { x0: number; z0: number; x1: number; z1: number } {
  const yaw = ((c.yaw ?? 0) * Math.PI) / 180;
  const co = Math.abs(Math.cos(yaw));
  const si = Math.abs(Math.sin(yaw));
  const hx = (c.width * co + c.depth * si) / 2;
  const hz = (c.width * si + c.depth * co) / 2;
  return { x0: c.x - hx, z0: c.z - hz, x1: c.x + hx, z1: c.z + hz };
}

describe('家具まわりの通行性（隊員が体ぎりぎりの隙間で詰まらない）', () => {
  it('squadRoute は体ぎりぎりの近道より、少し遠くても広い通路を選ぶ', () => {
    // 北の壁と家具の間に 0.7m の隙間（体の直径 0.6m ぎりぎり）、南側に 2.4m の広い通路
    const colliders: Collider[] = [
      box(-6, 1.08, 6, 1.3),
      box(-6, -5.3, 6, -5.0),
      box(-1, -2.6, 1, 0.38, 'cover'),
    ];
    registerGroundPolicy(colliders, true);
    const bounds = { width: 14, depth: 14 };
    const path = squadRoute({ x: -4, z: 0 }, { x: 4, z: 0 }, 0, colliders, bounds, 0.3);
    expect(path.length).toBeGreaterThan(0);
    const last = path[path.length - 1]!;
    expect(Math.hypot(last.x - 4, last.z)).toBeLessThan(0.3);
    // 家具の横（-1 < x < 1）を通る区間は南の通路側
    expect(path.some((p) => p.z < -2.6)).toBe(true);
    expect(path.every((p) => !(p.x > -1.2 && p.x < 1.2 && p.z > 0.3))).toBe(true);
  });

  it('squadRoute は他に道が無ければ狭い隙間も通す（禁止ではなくコスト）', () => {
    const colliders: Collider[] = [box(-6, 1.08, 6, 1.3), box(-6, -3.3, 6, -3.0), box(-1, -3.0, 1, 0.38, 'cover')];
    registerGroundPolicy(colliders, true);
    const path = squadRoute({ x: -4, z: 0 }, { x: 4, z: 0 }, 0, colliders, { width: 14, depth: 14 }, 0.3);
    const last = path[path.length - 1]!;
    expect(Math.hypot(last.x - 4, last.z)).toBeLessThan(0.3);
  });

  it('makesTightWallSlot は閉じた隙間と通れる隙間を許し、その間の細い溝だけを拒む', () => {
    const room = { x0: 0, z0: 0, x1: 6, z1: 6 };
    const at = (gap: number) => ({ x0: gap, z0: 2, x1: gap + 0.6, z1: 4 });
    expect(makesTightWallSlot(room, at(0.1))).toBe(false);
    expect(makesTightWallSlot(room, at(PROP_CLOSED_GAP - 0.01))).toBe(false);
    expect(makesTightWallSlot(room, at(0.65))).toBe(true);
    expect(makesTightWallSlot(room, at(PROP_PASS_GAP + 0.01))).toBe(false);
    // 短い面（柱など）は溝にならない
    expect(makesTightWallSlot(room, { x0: 0.65, z0: 2, x1: 1.05, z1: 2.4 })).toBe(false);
  });

  it('オフィスの島型デスク列と他の家具の間に体ぎりぎりの隙間を作らない', () => {
    for (const size of ['house_compact', 'house'] as const) {
      for (const seed of seedList(8)) {
        const map = generateSample(size, 'office', seed).map;
        const rows = map.covers.filter((c) => c.prop === 'cubicle_row');
        for (const row of rows) {
          const a = rectOf(row);
          for (const o of map.covers) {
            if (o === row || !o.prop || o.height < 0.5 || Math.abs((o.y ?? 0) - (row.y ?? 0)) > 0.5) continue;
            const b = rectOf(o);
            const gx = Math.max(b.x0 - a.x1, a.x0 - b.x1);
            const gz = Math.max(b.z0 - a.z1, a.z0 - b.z1);
            const gap = gx > 0 && gz < 0 ? gx : gz > 0 && gx < 0 ? gz : -1;
            if (gap < 0) continue;
            const tight = gap > PROP_CLOSED_GAP + 0.02 && gap < PROP_PASS_GAP - 0.02;
            expect(tight, `${size}#${seed} cubicle_row-${o.prop} gap=${gap.toFixed(2)}`).toBe(false);
          }
        }
      }
    }
  });
});
