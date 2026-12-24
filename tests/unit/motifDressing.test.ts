import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as GFX from '../../src/gfx';
import { validateGeneratorTemplate, validateMap } from '../../src/core/DataLoader';
import type { BoxDef, MapData, MotifId } from '../../src/core/types';
import { remapFurnitureForMotif } from '../../src/world/Motif';
import { buildScenery, SCENERY_PROPS } from '../../src/world/Scenery';
import { generateMap } from '../../src/world/generator';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOOR_LEAF = (JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number }).height;
const TEMPLATES = ['house_compact', 'house', 'embassy'] as const;
const STAGE: Record<(typeof TEMPLATES)[number], string> = { house_compact: 'random_small', house: 'random_house', embassy: 'random_embassy' };

const templates = new Map(
  [...TEMPLATES, 'air_force_one'].map((id) => [
    id,
    validateGeneratorTemplate(JSON.parse(fs.readFileSync(path.join(ROOT, `public/data/generators/${id}.json`), 'utf8')) as unknown, `${id}.json`),
  ]),
);

function mapFor(gen: (typeof TEMPLATES)[number], motif: MotifId, seed: number): MapData {
  return validateMap(generateMap(templates.get(gen)!, seed, STAGE[gen], DOOR_LEAF, motif), `${gen}:${motif}#${seed}`);
}

/** テンプレート JSON に現れる家具 ID（寸法付きの定義） */
function templateFurnitureIds(id: string): Set<string> {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, `public/data/generators/${id}.json`), 'utf8')) as unknown;
  const out = new Set<string>();
  const walk = (o: unknown): void => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') {
      const r = o as Record<string, unknown>;
      if (typeof r.id === 'string' && typeof r.width === 'number' && typeof r.place === 'string') out.add(r.id);
      Object.values(r).forEach(walk);
    }
  };
  walk(raw);
  return out;
}

function footprint(b: BoxDef): { x0: number; z0: number; x1: number; z1: number } {
  const yaw = ((b.yaw ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hx = (b.width * c + b.depth * s) / 2;
  const hz = (b.width * s + b.depth * c) / 2;
  return { x0: b.x - hx, z0: b.z - hz, x1: b.x + hx, z1: b.z + hz };
}

const mat = () => new GFX.MeshStandardMaterial();

describe('motif dressing quality floor', () => {
  it('has a multi-part model for every furniture id the templates and motif remaps can produce', () => {
    const missing: string[] = [];
    for (const id of ['house_compact', 'house', 'embassy', 'air_force_one']) {
      for (const f of templateFurnitureIds(id)) {
        const motifs: MotifId[] = ['residence', 'japanese_house', 'hospital', 'clubhouse', 'bank', 'office', 'warehouse', 'embassy', 'diner', 'datacenter', 'motel', 'museum', 'biolab'];
        for (const m of motifs) {
          const remapped = remapFurnitureForMotif([{ id: f, width: 1, depth: 1, height: 1, place: 'wall', count: { min: 1, max: 1 } }], m);
          for (const r of remapped) if (!SCENERY_PROPS.has(r.id)) missing.push(`${id}:${f}→${r.id} (${m})`);
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('builds every registered prop from several meshes', () => {
    for (const prop of SCENERY_PROPS) {
      const g = buildScenery({ x: 0, z: 0, width: 1.6, height: 1.2, depth: 0.9, prop }, mat);
      expect(g, prop).not.toBeNull();
      expect(g!.children.length, prop).toBeGreaterThanOrEqual(3);
    }
  });

  const signatureLayouts: [MotifId, string][] = [
    ['office', 'cubicle_row'],
    ['warehouse', 'pallet_rack'],
    ['hospital', 'chair_row'],
    ['bank', 'teller'],
    ['clubhouse', 'pool_table'],
    ['datacenter', 'server_rack'],
    ['diner', 'booth_seat'],
    ['motel', 'reception_desk'],
    ['museum', 'gallery_wall'],
    ['biolab', 'lab_bench'],
  ];

  it.each(signatureLayouts)(
    'gives %s motif its signature layout (%s) on a mid-size building',
    (motif, prop) => {
      let hits = 0;
      const seeds = [101, 202, 303, 404, 505, 606];
      for (const seed of seeds) if (mapFor('house', motif, seed).covers.some((c) => c.prop === prop)) hits++;
      expect(hits, `${motif}:${prop}`).toBeGreaterThanOrEqual(seeds.length / 2);
    },
  );

  it('keeps row furniture off doorways', () => {
    const rowProps = new Set(['server_rack', 'pallet_rack', 'cubicle_row', 'chair_row', 'gallery_wall', 'lab_bench']);
    for (const gen of TEMPLATES) {
      for (const motif of ['office', 'warehouse', 'hospital', 'datacenter', 'museum', 'biolab'] as MotifId[]) {
        for (const seed of [7, 1234, 98765]) {
          const map = mapFor(gen, motif, seed);
          for (const row of map.covers.filter((c) => c.prop && rowProps.has(c.prop))) {
            const r = footprint(row);
            for (const d of map.doors) {
              if (Math.abs((d.y ?? 0) - (row.y ?? 0)) > 0.6) continue;
              const blocked = d.x > r.x0 - 0.3 && d.x < r.x1 + 0.3 && d.z > r.z0 - 0.3 && d.z < r.z1 + 0.3;
              expect(blocked, `${gen}:${motif}#${seed} ${row.prop} blocks ${d.id}`).toBe(false);
            }
          }
        }
      }
    }
  });

  it('does not leave home furniture in facility motifs built from house templates', () => {
    const homeOnly = new Set(['bed', 'bathtub', 'tv_board', 'shoe_cabinet', 'low_table', 'island']);
    for (const motif of ['office', 'bank', 'hospital', 'warehouse', 'datacenter', 'diner', 'museum', 'biolab'] as MotifId[]) {
      for (const seed of [11, 22, 33]) {
        const found = mapFor('house', motif, seed).covers.filter((c) => c.prop && homeOnly.has(c.prop)).map((c) => c.prop);
        expect(found, `${motif}#${seed}`).toEqual([]);
      }
    }
  });
});
