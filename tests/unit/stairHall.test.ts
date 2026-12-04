import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { ModularGeneratorTemplate } from '../../src/core/types';
import { generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';

/** 階段室は廊下ホールに繋ぎ、廊下との共有壁は腰高の手すりにして吹き抜けにする。 */
const TEMPLATES = ['house_compact', 'house', 'embassy'] as const;
const SEEDS = 40;

function load(id: string): ModularGeneratorTemplate {
  return validateGeneratorTemplate(JSON.parse(readFileSync(`public/data/generators/${id}.json`, 'utf8'))) as ModularGeneratorTemplate;
}

describe('階段室の廊下ホール化・吹き抜け手すり', () => {
  for (const id of TEMPLATES) {
    it(`${id}: 階段室に部屋が直結する間取りは少数派で、手すり壁が生成される`, () => {
      const tpl = load(id);
      let maps = 0;
      let direct = 0;
      let railMaps = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const { map, meta } = generateModularMapWithMeta(tpl, seed * 7919, id, 2.1);
        if (meta.usedFallback) continue;
        const rm = meta.roomMeta;
        if (!Object.values(rm).some((r) => r.coreId !== undefined)) continue;
        maps++;
        const hit = meta.openings.some((o) => {
          const a = rm[o.roomA];
          const b = rm[o.roomB];
          if (!a || !b || (a.coreId !== undefined) === (b.coreId !== undefined)) return false;
          return (a.coreId !== undefined ? b : a).category !== 'corridor';
        });
        if (hit) direct++;
        // 腰高（落下防止壁と同じ高さ）の壁が階段室の外周に載っている = 手すり
        const parapet = meta.guardWalls.length > 0 ? tpl.parapetHeight : 0;
        const low = map.walls.filter((w) => w.height > 0 && Math.abs(w.height - tpl.parapetHeight) < 1e-6 && parapet > 0);
        if (low.length > meta.guardWalls.length) railMaps++;
      }
      expect(maps).toBeGreaterThan(0);
      expect(direct / maps).toBeLessThan(0.4);
      expect(railMaps).toBeGreaterThan(0);
    });
  }
});
