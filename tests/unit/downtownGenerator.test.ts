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
import { probeGround } from '../../src/world/Walk';
import { boxToAABB, WorldBuilder } from '../../src/world/WorldBuilder';
import { blockedAt } from '../../src/ai/shared/SquadRoute';
import { getLocale, setLocale, tRoomName } from '../../src/core/i18n';
import { createStubTextures } from '../e2e/helpers/headlessWorld';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOOR_LEAF = (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number }).height;

function readJson(rel: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as unknown;
}

const tpl = validateGeneratorTemplate(readJson('public/data/generators/downtown.json'), 'downtown.json');
const gen = (seed: number): MapData => validateMap(generateMap(tpl, seed, 'random_house', DOOR_LEAF), `downtown#${seed}`);

function inRoom(r: RoomDef, x: number, z: number, pad = 0.05): boolean {
  return Math.abs(x - r.x) <= r.width / 2 + pad && Math.abs(z - r.z) <= r.depth / 2 + pad;
}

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

/** 屋内の外形（全階の部屋の外接矩形） */
function footprint(map: MapData): { w: number; d: number } {
  const indoor = map.rooms.filter((r) => !r.outdoor);
  const xs = indoor.flatMap((r) => [r.x - r.width / 2, r.x + r.width / 2]);
  const zs = indoor.flatMap((r) => [r.z - r.depth / 2, r.z + r.depth / 2]);
  const a = Math.max(...xs) - Math.min(...xs);
  const b = Math.max(...zs) - Math.min(...zs);
  return { w: Math.max(a, b), d: Math.min(a, b) };
}

describe('DowntownGenerator', () => {
  it('builds a 3-floor box building with rooms on every floor across seeds 1..60', () => {
    expect(tpl.type).toBe('downtown');
    const profiles = validateAIProfiles(readJson('public/data/ai_profiles.json'), 'ai_profiles.json');
    validateGeneratorReferences(tpl, profiles);
    for (let seed = 1; seed <= 60; seed++) {
      const map = gen(seed);
      const label = `#${seed}`;
      validateCrossReferences(map, profiles);
      expect(map.motif).toBe('downtown');
      const indoor = map.rooms.filter((r) => !r.outdoor);
      // 地上 3 階すべてに、階段室以外の部屋がある（外観だけの階は無い）
      const floors = [...new Set(indoor.map((r) => r.floorY ?? 0))].sort((a, b) => a - b);
      expect(floors, label).toEqual([0, 3, 6]);
      for (const fy of floors) {
        const usable = indoor.filter((r) => (r.floorY ?? 0) === fy && !/stair|corridor/.test(r.id));
        expect(usable.length, `${label} ${fy}F rooms`).toBeGreaterThanOrEqual(3);
      }
      // 箱形（タイトル画面の建物と同程度）。横長の翼は無い
      const fp = footprint(map);
      expect(fp.w, label).toBeGreaterThanOrEqual(21 - 0.01);
      expect(fp.w, label).toBeLessThanOrEqual(24 + 0.01);
      expect(fp.d, label).toBeGreaterThanOrEqual(10 - 0.01);
      expect(fp.d, label).toBeLessThanOrEqual(13 + 0.01);
      // 各階の床面積は同じ（積み重ねた箱）
      const area = (fy: number): number => indoor.filter((r) => (r.floorY ?? 0) === fy).reduce((s, r) => s + r.width * r.depth, 0);
      expect(Math.abs(area(0) - area(3)), label).toBeLessThan(0.01);
      expect(Math.abs(area(0) - area(6)), label).toBeLessThan(0.01);
      // 主階段・避難階段は各 2 本（1F→2F・2F→3F）。上端が次の階の床
      expect(map.stairs.map((s) => s.id).sort(), label).toEqual(['emergency_stair_1', 'emergency_stair_2', 'main_stair_1', 'main_stair_2']);
      for (const s of map.stairs) {
        const topY = (s.y ?? 0) + s.steps * s.rise;
        expect(floors.some((fy) => Math.abs(fy - topY) < 0.01), `${label} ${s.id} top`).toBe(true);
      }
      // 突入口: 正面入口と裏口
      const exterior = map.doors.filter((d) => /street|rear_lane/.test(d.id));
      expect(exterior.length, label).toBe(2);
      expect(map.covers.some((c) => c.prop === 'teller'), `${label} teller`).toBe(true);
      expect(indoor.some((r) => r.name === '店舗ロビー'), label).toBe(true);
      expect(indoor.some((r) => r.name === '金庫室'), label).toBe(true);
      // 窓は扉と重ならない
      for (const w of map.windows) {
        for (const d of map.doors) {
          if (Math.abs((w.y ?? 0) - (d.y ?? 0)) > 0.5) continue;
          const sameLine = Math.abs(w.x - d.x) < 0.05 || Math.abs(w.z - d.z) < 0.05;
          if (!sameLine) continue;
          const dist = Math.hypot(w.x - d.x, w.z - d.z);
          expect(dist, `${label} window/door overlap`).toBeGreaterThan(w.width / 2 + d.width / 2 - 0.01);
        }
      }
      // 人物は屋内・什器の外。容疑者は複数の階に散る
      const covers = map.covers.map((c) => boxToAABB(c));
      for (const e of map.entities) {
        const ey = e.y ?? 0;
        expect(indoor.some((r) => Math.abs((r.floorY ?? 0) - ey) < 0.05 && inRoom(r, e.x, e.z)), `${label} ${e.id} indoors`).toBe(true);
        for (const a of covers) {
          if (a.max.y <= ey + 0.05 || a.min.y >= ey + 1.6) continue;
          const inside = e.x >= a.min.x && e.x <= a.max.x && e.z >= a.min.z && e.z <= a.max.z;
          expect(inside, `${label} ${e.id} inside cover`).toBe(false);
        }
      }
      const suspectFloors = new Set(map.entities.filter((e) => e.type === 'suspect').map((e) => e.y ?? 0));
      expect(suspectFloors.size, label).toBe(3);
      expect(map.briefing.summary, label).toMatch(/6時間|長時間|膠着/);
      expect(map.briefing.summary, label).toMatch(/地上3階建て/);
    }
  });

  it('is deterministic for identical seeds', () => {
    expect(generateMap(tpl, 31, 'random_house', DOOR_LEAF)).toEqual(generateMap(tpl, 31, 'random_house', DOOR_LEAF));
  });

  it('builds a world with floor support in every room on every floor', () => {
    for (const seed of [1, 4, 9, 17]) {
      const map = gen(seed);
      const textures = createStubTextures();
      const world = new WorldBuilder(map, textures);
      try {
        const g = probeGround(world.colliders, map.playerSpawn.x, map.playerSpawn.z, 0.05, 0.3, false);
        expect(g, `#${seed} spawn ground`).not.toBeNull();
        expect(Math.abs(g!)).toBeLessThan(0.05);
        for (const r of map.rooms.filter((x) => !x.outdoor && !/stair/.test(x.id))) {
          const fy = r.floorY ?? 0;
          const p = standPoint(world, r);
          expect(p, `#${seed} ${r.id} standable`).not.toBeNull();
          const ground = probeGround(world.colliders, p!.x, p!.z, fy + 0.05, 0.3, false);
          expect(ground, `#${seed} ${r.id} floor`).not.toBeNull();
          expect(Math.abs(ground! - fy), `#${seed} ${r.id} floor height`).toBeLessThan(0.05);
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
    for (let s = 0; s < 700; s++) if (pickStageVariant(medium, s).generator === 'downtown') hits++;
    // 重み 1 / 7
    expect(hits).toBeGreaterThan(60);
    expect(hits).toBeLessThan(140);
    const prev = getLocale();
    setLocale('en');
    try {
      for (const seed of [2, 5]) for (const r of gen(seed).rooms) expect(tRoomName(r.name), r.name).not.toBe(r.name);
    } finally {
      setLocale(prev);
    }
  });
});
