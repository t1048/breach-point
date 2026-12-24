import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as GFX from '../../src/gfx';
import { validateGeneratorTemplate, validateMap } from '../../src/core/DataLoader';
import type { BoxDef, MapData, MotifId, StageEntry } from '../../src/core/types';
import { getLocale, setLocale, tMotifLabel, tRoomName } from '../../src/core/i18n';
import { motifById } from '../../src/world/Motif';
import { buildScenery } from '../../src/world/Scenery';
import { generateMap, pickStageVariant } from '../../src/world/generator';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOOR_LEAF = (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number }).height;

const templates = new Map(
  ['house_compact', 'house', 'embassy'].map((id) => [
    id,
    validateGeneratorTemplate(JSON.parse(fs.readFileSync(path.join(ROOT, `public/data/generators/${id}.json`), 'utf8')) as unknown, `${id}.json`),
  ]),
);

function stages(): StageEntry[] {
  return (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/stages.json'), 'utf8')) as { stages: StageEntry[] }).stages;
}

const GENERATORS = [
  ['house_compact', 'random_small'],
  ['house', 'random_house'],
  ['embassy', 'random_embassy'],
] as const;

const SIGNATURE: Record<'motel' | 'museum' | 'biolab', string> = {
  motel: 'reception_desk',
  museum: 'display_case',
  biolab: 'lab_bench',
};

function mapFor(gen: string, stageId: string, motif: MotifId, seed: number): MapData {
  return validateMap(generateMap(templates.get(gen)!, seed, stageId, DOOR_LEAF, motif), `${gen}:${motif}#${seed}`);
}

function footprint(b: BoxDef): { x0: number; z0: number; x1: number; z1: number } {
  const yaw = ((b.yaw ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hx = (b.width * c + b.depth * s) / 2;
  const hz = (b.width * s + b.depth * c) / 2;
  return { x0: b.x - hx, z0: b.z - hz, x1: b.x + hx, z1: b.z + hz };
}

describe('motel / museum / biolab motifs', () => {
  it('appear in the stage pools of the intended map sizes', () => {
    const byId = new Map(stages().map((s) => [s.id, s]));
    const weight = (id: string, motif: MotifId): number =>
      (byId.get(id)?.variants ?? []).reduce((sum, v) => sum + (v.motifs?.[motif] ?? 0), 0);
    expect(weight('random_small', 'motel')).toBeGreaterThan(0);
    expect(weight('random_house', 'motel')).toBeGreaterThan(0);
    expect(weight('random_house', 'museum')).toBeGreaterThan(0);
    expect(weight('random_embassy', 'museum')).toBeGreaterThan(0);
    expect(weight('random_house', 'biolab')).toBeGreaterThan(0);
    expect(weight('random_embassy', 'biolab')).toBeGreaterThan(0);
    // 小マップに大型施設、大マップにモーテルは出さない
    expect(weight('random_small', 'museum')).toBe(0);
    expect(weight('random_small', 'biolab')).toBe(0);
    expect(weight('random_embassy', 'motel')).toBe(0);
    const picked = new Set<string>();
    for (let s = 0; s < 600; s++) {
      picked.add(pickStageVariant(byId.get('random_small')!, s).motif ?? '');
      picked.add(pickStageVariant(byId.get('random_embassy')!, s).motif ?? '');
    }
    for (const m of ['motel', 'museum', 'biolab']) expect(picked.has(m), m).toBe(true);
  });

  it('builds the new props from several meshes that stay inside their collision box', () => {
    const mat = () => new GFX.MeshStandardMaterial();
    for (const [prop, w, h, d] of [
      ['reception_desk', 2.4, 1.6, 0.9],
      ['vending_machine', 0.95, 1.85, 0.8],
      ['laundry_washer', 2.1, 0.9, 0.7],
      ['display_case', 1.4, 1.25, 0.8],
      ['pedestal', 0.7, 1.4, 0.7],
      ['gallery_wall', 3.2, 2.2, 0.2],
      ['lab_bench', 2.4, 1.45, 1.2],
      ['fume_hood', 1.6, 2.2, 0.9],
      ['bio_tank', 1.1, 2.0, 1.1],
    ] as const) {
      const g = buildScenery({ x: 0, z: 0, width: w, height: h, depth: d, prop }, mat);
      expect(g, prop).not.toBeNull();
      expect(g!.children.length, prop).toBeGreaterThan(4);
      const bb = new GFX.Box3().setFromObject(g!);
      expect(bb.max.y, prop).toBeLessThanOrEqual(h + 0.3);
      expect(bb.max.x - bb.min.x, prop).toBeLessThanOrEqual(w + 0.12);
      expect(bb.max.z - bb.min.z, prop).toBeLessThanOrEqual(d + 0.2);
    }
  });

  it('generates valid maps with signature props on every building size', () => {
    for (const [gen, stageId] of GENERATORS) {
      for (const motif of ['motel', 'museum', 'biolab'] as const) {
        for (const seed of [11, 4242, 90017]) {
          const map = mapFor(gen, stageId, motif, seed);
          const label = `${gen}:${motif}#${seed}`;
          expect(map.motif, label).toBe(motif);
          expect(map.name.startsWith(motifById(motif).label), label).toBe(true);
          expect(map.covers.some((c) => c.prop === SIGNATURE[motif]), label).toBe(true);
          expect(map.briefing?.summary, label).toMatch(/6時間|長時間/);
          for (const c of map.covers) {
            const near = Math.hypot(c.x - map.playerSpawn.x, c.z - map.playerSpawn.z) < 1.4;
            if (near && Math.abs((c.y ?? 0) - map.playerSpawn.y) < 0.8) throw new Error(`${label}: ${c.prop} covers the spawn`);
          }
        }
      }
    }
  });

  it('keeps one front desk per motel and furnishes guest rooms', () => {
    for (const [gen, stageId] of GENERATORS.slice(0, 2)) {
      for (const seed of [5, 66, 777]) {
        const map = mapFor(gen, stageId, 'motel', seed);
        expect(map.covers.filter((c) => c.prop === 'reception_desk').length, `${gen}#${seed}`).toBe(1);
        expect(map.covers.filter((c) => c.prop === 'bed').length, `${gen}#${seed}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('keeps gallery walls, display rows and lab bench rows off doorways', () => {
    const rowProps = new Set(['gallery_wall', 'display_case', 'lab_bench']);
    for (const [gen, stageId] of GENERATORS) {
      for (const motif of ['museum', 'biolab'] as const) {
        for (const seed of [3, 77, 5150]) {
          const map = mapFor(gen, stageId, motif, seed);
          for (const row of map.covers.filter((c) => c.prop && rowProps.has(c.prop))) {
            const r = footprint(row);
            for (const d of map.doors) {
              if (Math.abs((d.y ?? 0) - (row.y ?? 0)) > 0.6) continue;
              const inside = d.x > r.x0 - 0.3 && d.x < r.x1 + 0.3 && d.z > r.z0 - 0.3 && d.z < r.z1 + 0.3;
              expect(inside, `${gen}:${motif}#${seed} ${row.prop} at ${row.x},${row.z} blocks door ${d.id}`).toBe(false);
            }
          }
        }
      }
    }
  });

  it('translates labels and room names to English', () => {
    const prev = getLocale();
    setLocale('en');
    try {
      expect(tMotifLabel('motel', 'モーテル')).toBe('Motel');
      expect(tMotifLabel('museum', '美術館')).toBe('Museum');
      expect(tMotifLabel('biolab', '研究所')).toBe('Research Lab');
      for (const motif of ['motel', 'museum', 'biolab'] as const) {
        for (const name of Object.values(motifById(motif).roomNames).flat()) expect(tRoomName(name), `${motif}:${name}`).not.toBe(name);
      }
      expect(tRoomName('フロントロビー')).toBe('Front Lobby');
      expect(tRoomName('メインギャラリー')).toBe('Main Gallery');
      expect(tRoomName('メイン実験ホール')).toBe('Main Lab Hall');
    } finally {
      setLocale(prev);
    }
  });
});
