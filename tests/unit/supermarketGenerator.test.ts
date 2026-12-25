import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  validateAIProfiles,
  validateCrossReferences,
  validateGeneratorReferences,
  validateGeneratorTemplate,
  validateMap,
} from '../../src/core/DataLoader';
import type { MapData, RoomDef, StageEntry } from '../../src/core/types';
import { generateMap, pickStageVariant } from '../../src/world/generator';
import { probeGround, STEP_HEIGHT } from '../../src/world/Walk';
import { boxToAABB, WorldBuilder } from '../../src/world/WorldBuilder';
import { blockedAt, reachableRouteLength } from '../../src/ai/shared/SquadRoute';
import { getLocale, setLocale, tMotifLabel, tRoomName } from '../../src/core/i18n';
import { createStubTextures } from '../e2e/helpers/headlessWorld';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOOR_LEAF = (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number }).height;

function readJson(rel: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as unknown;
}

const tpl = validateGeneratorTemplate(readJson('public/data/generators/supermarket.json'), 'supermarket.json');
const gen = (seed: number): MapData => validateMap(generateMap(tpl, seed, 'random_house', DOOR_LEAF), `supermarket#${seed}`);

function inRoom(r: RoomDef, x: number, z: number, pad = 0.05): boolean {
  return Math.abs(x - r.x) <= r.width / 2 + pad && Math.abs(z - r.z) <= r.depth / 2 + pad;
}

/** 部屋の中で立てる点（中心から外へ螺旋状に探す） */
function standPoint(world: WorldBuilder, r: RoomDef): { x: number; z: number } | null {
  for (let rad = 0; rad < Math.max(r.width, r.depth) / 2; rad += 0.3) {
    for (let a = 0; a < 12; a++) {
      const x = r.x + Math.cos((a * Math.PI) / 6) * rad;
      const z = r.z + Math.sin((a * Math.PI) / 6) * rad;
      if (inRoom(r, x, z, -0.4) && !blockedAt(world.colliders, x, z, 0.3, r.floorY ?? 0)) return { x, z };
    }
  }
  return null;
}

describe('SupermarketGenerator', () => {
  it('validates template, maps and cross-references across seeds 1..40', () => {
    expect(tpl.type).toBe('supermarket');
    const profiles = validateAIProfiles(readJson('public/data/ai_profiles.json'), 'ai_profiles.json');
    validateGeneratorReferences(tpl, profiles);
    const backCounts = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const map = gen(seed);
      validateCrossReferences(map, profiles);
      expect(map.motif).toBe('supermarket');
      expect(map.stairs).toEqual([]);
      const indoor = map.rooms.filter((r) => !r.outdoor);
      expect(indoor.some((r) => r.id === 'sales_floor')).toBe(true);
      expect(indoor.some((r) => r.id.startsWith('loading_dock'))).toBe(true);
      backCounts.add(indoor.length);
      // 看板の什器
      expect(map.covers.filter((c) => c.prop === 'gondola_shelf').length, `#${seed}`).toBeGreaterThanOrEqual(2);
      expect(map.covers.some((c) => c.prop === 'checkout_lane'), `#${seed}`).toBe(true);
      // ブリーフィングは通報から約 1 時間（交渉の直前）の前提
      expect(map.briefing.summary, `#${seed}`).toMatch(/約1時間/);
      // 人物は屋内・什器の外
      const covers = map.covers.map((c) => boxToAABB(c));
      for (const e of map.entities) {
        expect(indoor.some((r) => inRoom(r, e.x, e.z)), `#${seed} ${e.id} indoors`).toBe(true);
        for (const a of covers) {
          if (a.max.y <= (e.y ?? 0) + 0.05) continue;
          const inside = e.x >= a.min.x && e.x <= a.max.x && e.z >= a.min.z && e.z <= a.max.z;
          expect(inside, `#${seed} ${e.id} inside cover`).toBe(false);
        }
      }
      // 正面の窓は腰壁が段差許容より高い（窓を歩いて抜ける経路にならない）
      for (const w of map.windows ?? []) expect(w.sill).toBeGreaterThan(STEP_HEIGHT + 0.1);
    }
    expect(backCounts.size).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic for identical seeds', () => {
    expect(generateMap(tpl, 23, 'random_house', DOOR_LEAF)).toEqual(generateMap(tpl, 23, 'random_house', DOOR_LEAF));
  });

  it('builds a walkable world where every indoor room is reachable from the spawn', () => {
    for (const seed of [1, 2, 5, 11, 29]) {
      const map = gen(seed);
      const textures = createStubTextures();
      const world = new WorldBuilder(map, textures);
      try {
        const g = probeGround(world.colliders, map.playerSpawn.x, map.playerSpawn.z, 0, 0.3, false);
        expect(g, `#${seed} spawn ground`).not.toBeNull();
        // 扉板は DoorSystem 側の当たりなので、ここでは開口として通れる
        const bounds = { width: map.floor.width, depth: map.floor.depth };
        for (const r of map.rooms.filter((x) => !x.outdoor)) {
          const p = standPoint(world, r);
          expect(p, `#${seed} ${r.id} standable`).not.toBeNull();
          const ground = probeGround(world.colliders, p!.x, p!.z, 0.05, 0.3, false);
          expect(ground, `#${seed} ${r.id} floor`).not.toBeNull();
          const len = reachableRouteLength(map.playerSpawn, p!, 0, world.colliders, bounds, 0.3);
          expect(len, `#${seed} ${r.id} reachable from spawn`).not.toBeNull();
        }
      } finally {
        world.dispose();
        textures.dispose();
      }
    }
  });

  it('is picked from the medium stage pool and translated to English', () => {
    const stages = (readJson('public/data/stages.json') as { stages: StageEntry[] }).stages;
    const medium = stages.find((s) => s.id === 'random_house')!;
    let hits = 0;
    for (let s = 0; s < 400; s++) if (pickStageVariant(medium, s).generator === 'supermarket') hits++;
    expect(hits).toBeGreaterThan(0);
    const prev = getLocale();
    setLocale('en');
    try {
      expect(tMotifLabel('supermarket', 'スーパーマーケット')).toBe('Supermarket');
      for (const r of gen(3).rooms) expect(tRoomName(r.name), r.name).not.toBe(r.name);
    } finally {
      setLocale(prev);
    }
  });
});
