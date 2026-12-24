import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateGeneratorTemplate, validateMap } from '../../src/core/DataLoader';
import type { BoxDef, MapData, MotifId, StageEntry } from '../../src/core/types';
import { getLocale, setLocale, tMotifLabel, tRoomName } from '../../src/core/i18n';
import { motifById } from '../../src/world/Motif';
import { buildScenery } from '../../src/world/Scenery';
import { generateMap, pickStageVariant } from '../../src/world/generator';
import * as GFX from '../../src/gfx';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOOR_LEAF = (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number }).height;

function template(id: string) {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, `public/data/generators/${id}.json`), 'utf8')) as unknown;
  return validateGeneratorTemplate(raw, `${id}.json`);
}

function stages(): StageEntry[] {
  return (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/stages.json'), 'utf8')) as { stages: StageEntry[] }).stages;
}

const GENERATORS = [
  ['house_compact', 'random_small'],
  ['house', 'random_house'],
  ['embassy', 'random_embassy'],
] as const;

function mapFor(gen: string, stageId: string, motif: MotifId, seed: number): MapData {
  return validateMap(generateMap(template(gen), seed, stageId, DOOR_LEAF, motif), `${gen}:${motif}#${seed}`);
}

function footprint(b: BoxDef): { x0: number; z0: number; x1: number; z1: number } {
  const yaw = ((b.yaw ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hx = (b.width * c + b.depth * s) / 2;
  const hz = (b.width * s + b.depth * c) / 2;
  return { x0: b.x - hx, z0: b.z - hz, x1: b.x + hx, z1: b.z + hz };
}

describe('diner / datacenter motifs', () => {
  it('appear in the stage pools of the intended map sizes', () => {
    const byId = new Map(stages().map((s) => [s.id, s]));
    const weights = (id: string, motif: MotifId): number =>
      (byId.get(id)?.variants ?? []).reduce((sum, v) => sum + (v.motifs?.[motif] ?? 0), 0);
    expect(weights('random_small', 'diner')).toBeGreaterThan(0);
    expect(weights('random_house', 'diner')).toBeGreaterThan(0);
    expect(weights('random_house', 'datacenter')).toBeGreaterThan(0);
    expect(weights('random_embassy', 'datacenter')).toBeGreaterThan(0);
    // シードから実際に選ばれる
    const small = byId.get('random_small')!;
    const large = byId.get('random_embassy')!;
    const picked = new Set<string>();
    for (let s = 0; s < 400; s++) {
      picked.add(pickStageVariant(small, s).motif ?? '');
      picked.add(pickStageVariant(large, s).motif ?? '');
    }
    expect(picked.has('diner')).toBe(true);
    expect(picked.has('datacenter')).toBe(true);
  });

  it('builds the new props from several meshes', () => {
    const mat = () => new GFX.MeshStandardMaterial();
    for (const [prop, w, h, d] of [
      ['booth_seat', 1.75, 1.15, 1.25],
      ['kitchen_counter', 1.9, 0.92, 0.75],
      ['order_counter', 2.4, 1.05, 0.72],
      ['server_rack', 2.4, 2.1, 1.0],
      ['noc_console', 2.0, 1.2, 0.85],
      ['cooling_unit', 1.6, 1.95, 0.85],
    ] as const) {
      const g = buildScenery({ x: 0, z: 0, width: w, height: h, depth: d, prop }, mat);
      expect(g, prop).not.toBeNull();
      expect(g!.children.length, prop).toBeGreaterThan(4);
      // 見た目が当たり判定の箱から大きくはみ出さない
      const bb = new GFX.Box3().setFromObject(g!);
      expect(bb.max.y, prop).toBeLessThanOrEqual(h + 0.3);
      expect(bb.max.x - bb.min.x, prop).toBeLessThanOrEqual(w + 0.12);
    }
  });

  it('generates valid maps with signature props on every building size', () => {
    for (const [gen, stageId] of GENERATORS) {
      for (const motif of ['diner', 'datacenter'] as const) {
        for (const seed of [11, 4242, 90017]) {
          const map = mapFor(gen, stageId, motif, seed);
          const label = `${gen}:${motif}#${seed}`;
          expect(map.motif, label).toBe(motif);
          expect(map.name.startsWith(motifById(motif).label), label).toBe(true);
          const sig = motif === 'diner' ? 'booth_seat' : 'server_rack';
          expect(map.covers.some((c) => c.prop === sig), label).toBe(true);
          expect(map.briefing.summary, label).toMatch(/6時間|長時間/);
          for (const c of map.covers) {
            const near = Math.hypot(c.x - map.playerSpawn.x, c.z - map.playerSpawn.z) < 1.4;
            if (near && Math.abs((c.y ?? 0) - map.playerSpawn.y) < 0.8) throw new Error(`${label}: ${c.prop} covers the spawn`);
          }
        }
      }
    }
  });

  it('keeps tall server rack rows off doorways', () => {
    for (const [gen, stageId] of GENERATORS) {
      for (const seed of [3, 77, 5150, 31337]) {
        const map = mapFor(gen, stageId, 'datacenter', seed);
        for (const rack of map.covers.filter((c) => c.prop === 'server_rack')) {
          const r = footprint(rack);
          for (const d of map.doors) {
            if (Math.abs((d.y ?? 0) - (rack.y ?? 0)) > 0.6) continue;
            const inside = d.x > r.x0 - 0.3 && d.x < r.x1 + 0.3 && d.z > r.z0 - 0.3 && d.z < r.z1 + 0.3;
            expect(inside, `${gen}#${seed} rack at ${rack.x},${rack.z} blocks door ${d.id}`).toBe(false);
          }
        }
      }
    }
  });

  it('translates labels and room names to English', () => {
    const prev = getLocale();
    setLocale('en');
    try {
      expect(tMotifLabel('diner', 'レストラン')).toBe('Diner / Restaurant');
      expect(tMotifLabel('datacenter', 'データセンター')).toBe('Data Center');
      for (const name of Object.values(motifById('diner').roomNames).flat()) expect(tRoomName(name), name).not.toBe(name);
      for (const name of Object.values(motifById('datacenter').roomNames).flat()) expect(tRoomName(name), name).not.toBe(name);
      expect(tRoomName('メインダイニング')).toBe('Main Dining Room');
      expect(tRoomName('メインサーバーホール')).toBe('Main Server Hall');
    } finally {
      setLocale(prev);
    }
  });
});
