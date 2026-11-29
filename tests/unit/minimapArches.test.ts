import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { MapData, ModularGeneratorTemplate } from '../../src/core/types';
import { generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';
import { detectMapArchOpenings } from '../../src/world/archOpenings';

/** 間取り図（Minimap）が点線で描くドアなしアーチは、生成器が置いたアーチと一致する */
const TEMPLATES = ['house_compact', 'house', 'embassy'] as const;

function load(id: string): ModularGeneratorTemplate {
  return validateGeneratorTemplate(JSON.parse(readFileSync(`public/data/generators/${id}.json`, 'utf8'))) as ModularGeneratorTemplate;
}

describe('間取り図のアーチ開口検出', () => {
  for (const id of TEMPLATES) {
    it(`${id}: 生成器のアーチを検出し、ドアの位置は点線にしない`, () => {
      const tpl = load(id);
      let archTotal = 0;
      let archHit = 0;
      for (let seed = 1; seed <= 25; seed++) {
        const { map, meta } = generateModularMapWithMeta(tpl, seed * 7919, id, 2.1);
        if (meta.usedFallback) continue;
        const found = detectMapArchOpenings(map as unknown as MapData);
        for (const o of meta.openings) {
          if (o.style !== 'arch') continue;
          archTotal++;
          const x = o.axis === 'x' ? o.center : o.c;
          const z = o.axis === 'x' ? o.c : o.center;
          if (found.some((a) => Math.hypot(a.x - x, a.z - z) < 0.6 && Math.abs((a.y ?? 0) - o.floorY) < 0.5)) archHit++;
        }
        for (const a of found) {
          for (const d of map.doors) {
            if (Math.abs((d.y ?? 0) - (a.y ?? 0)) > 0.45) continue;
            expect(Math.hypot(d.x - a.x, d.z - a.z), `${id} seed ${seed}: アーチ検出がドア ${d.id} と重なる`).toBeGreaterThan(0.5);
          }
        }
      }
      expect(archTotal).toBeGreaterThan(0);
      expect(archHit / archTotal).toBeGreaterThanOrEqual(0.9);
    });
  }
});
