import { describe, expect, it } from 'vitest';
import {
  assignStackSlots,
  cqbPortalFromStackSlotPortal,
  cqbRoomFromRoomDef,
  nearStackSide,
  planEntry,
  toPortalFrame,
  type XZ,
} from '../../src/modes/swat_mode/SwatSquadEntry';
import { layoutStackSlots, type StackSlotPortal } from '../../src/modes/swat_mode/SwatSquadEntry';
import type { Vec3 } from '../../src/core/types';

// 南壁 (z=0) 中央の開口（扉なしアーチ想定）。屋内は +z、axis=+x。部屋は x∈[-3,3], z∈[0,6]
const SP: StackSlotPortal = { centerX: 0, centerZ: 0, intoX: 0, intoZ: 1, axisX: 1, axisZ: 0, width: 0.9 };
const portal = cqbPortalFromStackSlotPortal(SP, 0);
const room = cqbRoomFromRoomDef({ x: 0, z: 3, width: 6, depth: 6 });
const outsideStandable = (_x: number, z: number): boolean => z < -0.05;
const inRoom = (p: XZ): boolean => Math.abs(p.x - room.x) <= room.width / 2 && Math.abs(p.z - room.z) <= room.depth / 2;
const hw = SP.width / 2;

/** 移動線分が開口正面帯（|u| < 幅/2、外側 0.3m）を通るか */
const crossesOpening = (a: XZ, b: XZ): boolean => {
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const { u, v } = toPortalFrame(portal, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    if (Math.abs(u) < hw - 1e-3 && v > -0.3 && v <= 0) return true;
  }
  return false;
};

describe('nearStackSide', () => {
  it('returns the side every member is on', () => {
    expect(nearStackSide(portal, [{ x: -3, z: -1 }, { x: -4, z: -2 }])).toBe(-1);
    expect(nearStackSide(portal, [{ x: 3, z: -1 }, { x: 2.5, z: -3 }])).toBe(1);
  });
  it('returns undefined when members are already on both sides', () => {
    expect(nearStackSide(portal, [{ x: -3, z: -1 }, { x: 3, z: -1 }])).toBeUndefined();
  });
  it('ignores members already inside the room', () => {
    expect(nearStackSide(portal, [{ x: 2, z: 2 }, { x: -3, z: -1 }])).toBe(-1);
  });
});

describe('layoutStackSlots onlySide', () => {
  for (const n of [2, 3, 4]) {
    it(`${n} members approaching from the left all stack left and nobody crosses the opening`, () => {
      const members: XZ[] = Array.from({ length: n }, (_, i) => ({ x: -3 - i * 0.6, z: -1 - i * 0.7 }));
      const side = nearStackSide(portal, members);
      const slots = layoutStackSlots(SP, n, 0.35, 0.6, outsideStandable, undefined, side);
      expect(slots).toHaveLength(n);
      for (const s of slots) expect(toPortalFrame(portal, s).u).toBeLessThan(-hw);
      const a = assignStackSlots(members, slots, portal);
      members.forEach((m, i) => expect(crossesOpening(m, slots[a[i]!]!)).toBe(false));
    });
  }

  it('falls back to both sides when the near side is not standable', () => {
    const rightOnly = (x: number, z: number): boolean => z < -0.05 && x > 0;
    const slots = layoutStackSlots(SP, 2, 0.35, 0.6, rightOnly, undefined, -1);
    for (const s of slots) expect(toPortalFrame(portal, s).u).toBeGreaterThan(0);
  });
});

describe('planEntry single-side stack', () => {
  it('lead crosses to the far corner and #2 hooks the near corner', () => {
    const slots = layoutStackSlots(SP, 2, 0.35, 0.6, outsideStandable, undefined, -1);
    const plans = planEntry(portal, room, slots, {
      isStandable: (p: Vec3) => inRoom(p),
      reachable: () => true,
    });
    const lead = plans.find((p) => p.order === 0)!;
    const second = plans.find((p) => p.order === 1)!;
    expect(lead.side).toBe(-1);
    expect(second.side).toBe(-1);
    expect(toPortalFrame(portal, lead.pod).u).toBeGreaterThan(0.5);
    expect(toPortalFrame(portal, second.pod).u).toBeLessThan(-0.5);
  });
});
