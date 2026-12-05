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
import { getLocale, setLocale, tMotifLabel, tRoomName } from '../../src/core/i18n';
import { createStubTextures } from '../e2e/helpers/headlessWorld';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOOR_LEAF = (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number }).height;

function readJson(rel: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as unknown;
}

const tpl = validateGeneratorTemplate(readJson('public/data/generators/cargo_ship.json'), 'cargo_ship.json');
const gen = (seed: number): MapData => validateMap(generateMap(tpl, seed, 'random_embassy', DOOR_LEAF), `cargo_ship#${seed}`);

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

describe('CargoShipGenerator', () => {
  it('validates template, maps and cross-references across seeds 1..40', () => {
    expect(tpl.type).toBe('cargo_ship');
    const profiles = validateAIProfiles(readJson('public/data/ai_profiles.json'), 'ai_profiles.json');
    validateGeneratorReferences(tpl, profiles);
    for (let seed = 1; seed <= 40; seed++) {
      const map = gen(seed);
      const label = `#${seed}`;
      validateCrossReferences(map, profiles);
      expect(map.motif).toBe('cargo_ship');
      expect(map.playerSpawn.y).toBe(0);
      const indoor = map.rooms.filter((r) => !r.outdoor);
      // 3 層すべてに屋内区画
      const decks = new Set(indoor.map((r) => r.floorY ?? 0));
      expect([...decks].sort((a, b) => a - b), label).toEqual([3, 6, 9]);
      for (const name of ['操舵室', '居住区通路', '船内階段1', '船内階段2']) expect(indoor.some((r) => r.name === name), `${label} ${name}`).toBe(true);
      for (const id of ['cargo_deck', 'promenade_starboard', 'promenade_port', 'wing_starboard', 'wing_port', 'pier']) {
        expect(map.rooms.some((r) => r.id === id && r.outdoor), `${label} ${id}`).toBe(true);
      }
      // タラップ・両舷の外階段・船内階段 2 本
      expect(map.stairs.map((s) => s.id).sort(), label).toEqual(['bridge_stair', 'companionway', 'deck_stair_port', 'deck_stair_starboard', 'gangway']);
      // 突入口: 甲板階の水密扉 1〜2・両舷の側廊の水密扉
      const exterior = map.doors.filter((d) => /cargo_deck|promenade/.test(d.id));
      expect(exterior.length, label).toBeGreaterThanOrEqual(3);
      expect(map.doors.filter((d) => /promenade_starboard/.test(d.id)).length, label).toBe(1);
      expect(map.doors.filter((d) => /promenade_port/.test(d.id)).length, label).toBe(1);
      // 看板の小道具
      expect(map.covers.some((c) => c.prop === 'helm_console' && (c.y ?? 0) === 9), label).toBe(true);
      expect(map.covers.some((c) => c.prop === 'container' && (c.y ?? 0) === 3), label).toBe(true);
      expect(map.covers.some((c) => c.prop === 'life_raft_box'), label).toBe(true);
      expect(map.briefing.summary, label).toMatch(/6時間|長時間/);
      // 人物は屋内・什器の外、各デッキに容疑者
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
      const suspectDecks = new Set(map.entities.filter((e) => e.type === 'suspect').map((e) => e.y ?? 0));
      expect(suspectDecks.size, label).toBeGreaterThanOrEqual(2);
    }
  });

  it('is deterministic for identical seeds', () => {
    expect(generateMap(tpl, 31, 'random_embassy', DOOR_LEAF)).toEqual(generateMap(tpl, 31, 'random_embassy', DOOR_LEAF));
  });

  it('builds a world with floor support on every deck and stair landings', () => {
    for (const seed of [1, 4, 9, 17]) {
      const map = gen(seed);
      const textures = createStubTextures();
      const world = new WorldBuilder(map, textures);
      try {
        const g = probeGround(world.colliders, map.playerSpawn.x, map.playerSpawn.z, 0.05, 0.3, false);
        expect(g, `#${seed} spawn ground`).not.toBeNull();
        expect(Math.abs(g!)).toBeLessThan(0.05);
        // 階段室は大半が吹き抜け・階段なので除く（踊り場は階段の当たりで別途検証される）
        for (const r of map.rooms.filter((x) => x.id !== 'pier' && !/stairwell|landing/.test(x.id))) {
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

  it('is picked from the large stage pool and translated to English', () => {
    const stages = (readJson('public/data/stages.json') as { stages: StageEntry[] }).stages;
    const large = stages.find((s) => s.id === 'random_embassy')!;
    let hits = 0;
    for (let s = 0; s < 400; s++) if (pickStageVariant(large, s).generator === 'cargo_ship') hits++;
    expect(hits).toBeGreaterThan(0);
    const prev = getLocale();
    setLocale('en');
    try {
      expect(tMotifLabel('cargo_ship', '貨物船')).toBe('Cargo Ship');
      for (const seed of [2, 5]) for (const r of gen(seed).rooms) expect(tRoomName(r.name), r.name).not.toBe(r.name);
    } finally {
      setLocale(prev);
    }
  });
});
