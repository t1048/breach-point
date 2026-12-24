import { describe, expect, it } from 'vitest';
import * as GFX from '../../src/gfx';
import type { MapData } from '../../src/core/types';
import type { TextureLibrary } from '../../src/world/Materials';
import { WorldBuilder } from '../../src/world/WorldBuilder';
import { raycastColliders } from '../../src/world/ColliderIndex';
import { hasLineOfSight, hasThrowLineOfSight } from '../../src/weapons/Flashbang';
import { blockedAt } from '../../src/ai/shared/SquadRoute';
import { findAmbushSpot } from '../../src/modes/swat_mode/Ambush';

const stubTextures = (): TextureLibrary => {
  const t = new GFX.Texture();
  return { get: () => t, getDecal: () => t, getDerivedMaps: () => ({ bumpMap: t, roughnessMap: t }) } as unknown as TextureLibrary;
};

function makeMapWithCover(prop: 'rail' | 'sofa'): MapData {
  return {
    id: `test_${prop}`,
    name: `Test ${prop}`,
    ceilingHeight: 3.0,
    floor: { width: 12, depth: 12 },
    playerSpawn: { x: 0, y: 0, z: 4, yaw: 0 },
    rooms: [{ id: 'room_1F_0', name: '部屋', x: 0, z: 0, width: 10, depth: 10, floorY: 0 }],
    walls: [],
    floors: [{ x: 0, z: 0, y: -0.2, width: 10, height: 0.2, depth: 10 }],
    doors: [],
    windows: [],
    stairs: [],
    covers: [{ x: 0, z: 0, y: 0, width: 3.0, height: 1.05, depth: 0.12, prop }],
    items: [],
    entities: [],
    allies: [],
  };
}

describe("prop: 'rail' のコライダ挙動（移動は止めるが視線・弾丸・投擲物・待ち伏せ遮蔽から除外）", () => {
  it("prop: 'rail' は kind: 'rail', throwPass: true として登録され、移動を止めつつ LOS・レイキャスト・投擲物を通す", () => {
    const world = new WorldBuilder(makeMapWithCover('rail'), stubTextures());
    try {
      const rails = world.colliders.filter((c) => c.kind === 'rail');
      expect(rails).toHaveLength(1);
      expect(rails[0]!.throwPass).toBe(true);
      expect(world.colliders.some((c) => c.kind === 'cover')).toBe(false);

      // 移動・落下防止: 手すりの位置は blockedAt で通行不可
      expect(blockedAt(world.colliders, 0, 0.15, 0.3, 0)).toBe(true);
      expect(blockedAt(world.colliders, 0, 1.5, 0.3, 0)).toBe(false);

      // 視線・弾丸・投擲物: 手すり越し（高さ 0.7m）に素通りする
      const from = { x: 0, y: 0.7, z: -2 };
      const to = { x: 0, y: 0.7, z: 2 };
      expect(hasLineOfSight(world.colliders, from, to)).toBe(true);
      expect(hasThrowLineOfSight(world.colliders, from, to)).toBe(true);
      expect(raycastColliders(world.colliders, from, { x: 0, y: 0, z: 1 }, 4)).toBe(4);
    } finally {
      world.dispose();
    }
  });

  it("通常の遮蔽物（prop: 'sofa'）は kind: 'cover' として登録され、視線・弾丸・投擲物を遮る", () => {
    const world = new WorldBuilder(makeMapWithCover('sofa'), stubTextures());
    try {
      const covers = world.colliders.filter((c) => c.kind === 'cover');
      expect(covers).toHaveLength(1);
      expect(covers[0]!.throwPass).toBeUndefined();

      const from = { x: 0, y: 0.7, z: -2 };
      const to = { x: 0, y: 0.7, z: 2 };
      expect(hasLineOfSight(world.colliders, from, to)).toBe(false);
      expect(hasThrowLineOfSight(world.colliders, from, to)).toBe(false);
      expect(raycastColliders(world.colliders, from, { x: 0, y: 0, z: 1 }, 4)).toBeLessThan(2.5);
    } finally {
      world.dispose();
    }
  });

  it('Ambush.findAmbushSpot は手すりをしゃがみ遮蔽物として選ばない', () => {
    const world = new WorldBuilder(makeMapWithCover('rail'), stubTextures());
    try {
      const spot = findAmbushSpot({
        colliders: world.colliders,
        room: { id: 'room_1F_0', x: 0, z: 0, width: 10, depth: 10, floorY: 0 },
        doorway: { x: 0, z: -5, sillY: 0, ax: 1, az: 0 },
        from: { x: 0, z: 0.5 },
        maxDist: 8,
        rand: () => 0.5,
      });
      expect(spot).not.toBeNull();
      expect(spot!.crouch).toBe(false);
    } finally {
      world.dispose();
    }
  });
});
