import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { BoxDef, ModularGeneratorTemplate } from '../../src/core/types';
import { generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';

/**
 * 階段・階段室の寸法と構成が実際の建物に近いこと。
 * - 戸建て（house_compact）の階段は幅 1.0m・1 基、大型邸宅（house）は P3 で 1.45m・1 基、大使館（embassy）は P3 で 1.90m・多層なら避難用に 2 基
 * - 階段室の外形は compact で 3.5m × 10m、house で 3.75m × 10m、embassy で 4.5m × 12.5m 以内
 * - 3 層（B1・1F・2F）の階段室では、1F で地下からの穴の横を 1F→2F の段が上るので、その間を天井までの壁で仕切る
 */
const SEEDS = 30;

function load(id: string): ModularGeneratorTemplate {
  return validateGeneratorTemplate(JSON.parse(readFileSync(`public/data/generators/${id}.json`, 'utf8'))) as ModularGeneratorTemplate;
}

const CASES = [
  { id: 'house', maxWidth: 1.5, maxCoreShort: 3.75, maxCoreLong: 10, cores: [1, 1] },
  { id: 'house_compact', maxWidth: 1.1, maxCoreShort: 3.5, maxCoreLong: 10, cores: [1, 1] },
  { id: 'embassy', maxWidth: 1.95, maxCoreShort: 4.5, maxCoreLong: 12.5, cores: [2, 2] },
] as const;

const contains = (w: BoxDef, x: number, y: number, z: number): boolean =>
  Math.abs(x - w.x) <= w.width / 2 + 1e-6 &&
  Math.abs(z - w.z) <= w.depth / 2 + 1e-6 &&
  y >= (w.y ?? 0) - 1e-6 &&
  y <= (w.y ?? 0) + w.height + 1e-6;

describe('階段の実寸・構成', () => {
  for (const c of CASES) {
    it(`${c.id}: 階段幅・階段室の外形・基数・段の間の仕切り壁`, () => {
      const tpl = load(c.id);
      let multiMaps = 0;
      let threeLevelCores = 0;
      let fallbacks = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const { map, meta } = generateModularMapWithMeta(tpl, seed * 7919, c.id, 2.18);
        if (meta.usedFallback) {
          fallbacks++;
          continue;
        }
        if (map.stairs.length === 0) continue;
        multiMaps++;
        for (const st of map.stairs) {
          expect(st.width, `${c.id} seed ${seed}: ${st.id} の幅`).toBeLessThanOrEqual(c.maxWidth);
          expect(st.steps * st.run, `${c.id} seed ${seed}: ${st.id} の水平長`).toBeLessThanOrEqual(6);
        }
        const coreIds = new Set(Object.values(meta.roomMeta).flatMap((r) => (r.coreId !== undefined ? [r.coreId] : [])));
        expect(coreIds.size, `${c.id} seed ${seed}: 階段室の基数`).toBeGreaterThanOrEqual(c.cores[0]);
        expect(coreIds.size, `${c.id} seed ${seed}: 階段室の基数`).toBeLessThanOrEqual(c.cores[1]);
        for (const r of map.rooms) {
          if (meta.roomMeta[r.id]?.coreId === undefined) continue;
          expect(Math.min(r.width, r.depth), `${c.id} seed ${seed}: ${r.id} の短辺`).toBeLessThanOrEqual(c.maxCoreShort);
          expect(Math.max(r.width, r.depth), `${c.id} seed ${seed}: ${r.id} の長辺`).toBeLessThanOrEqual(c.maxCoreLong);
        }
        // 3 層: 同じコアの B1→1F と 1F→2F の段の中間（1F 床上 1.5m）に天井までの壁がある
        for (const core of coreIds) {
          const down = map.stairs.find((s) => s.id === `${core}_B1_1F`);
          const up = map.stairs.find((s) => s.id === `${core}_1F_2F`);
          if (!down || !up) continue;
          threeLevelCores++;
          const mx = (down.x + up.x) / 2;
          const mz = (down.z + up.z) / 2;
          const wall = map.walls.find((w) => contains(w, mx, 1.5, mz));
          expect(wall, `${c.id} seed ${seed}: ${core} の 1F で段と穴の間に仕切り壁がない`).toBeTruthy();
          expect(wall!.height, `${c.id} seed ${seed}: ${core} の仕切り壁が天井まで届かない`).toBeGreaterThan(2.5);
        }
      }
      expect(fallbacks, `${c.id}: フォールバック率が高すぎる`).toBeLessThanOrEqual(Math.ceil(SEEDS * 0.1));
      expect(multiMaps).toBeGreaterThan(0);
      if (c.id !== 'house_compact') expect(threeLevelCores).toBeGreaterThan(0);
    });
  }
});
