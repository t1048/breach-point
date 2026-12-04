import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { ModularGeneratorTemplate } from '../../src/core/types';
import {
  findDestStair,
  stairDestLateral,
  stairExitLateral,
  stairOnFlightLateral,
  stairRunPlan,
} from '../../src/ai/shared/SquadRoute';
import { stairStaggerOffset } from '../../src/modes/swat_mode/squad/squadStairs';
import type { StairMark } from '../../src/world/Walk';
import { buildSafeMinimalModularLayout } from '../../src/world/generator/ModularGenerator';

function loadTemplate(id: string): ModularGeneratorTemplate {
  return validateGeneratorTemplate(JSON.parse(readFileSync(`public/data/generators/${id}.json`, 'utf8'))) as ModularGeneratorTemplate;
}

const narrowStair: StairMark = {
  id: 'core0_1F_2F',
  lowX: 0,
  lowZ: 0,
  lowY: 0.2,
  highX: 0,
  highZ: -4.0,
  highY: 3.15,
  baseY: 0,
  topY: 3.15,
  width: 1.0,
  approachLow: { x: 0, z: 0.45 },
  approachHigh: { x: 0, z: -4.45 },
};

describe('Squad 階段寸法追従 & 複数コアフォールバック', () => {
  it('stairStaggerOffset が階段幅（1.0 / 1.05 / 1.4）の手すり内面余裕内に収まる', () => {
    const bodyRadius = 0.3;
    for (const width of [1.0, 1.05, 1.4]) {
      const clearance = width / 2 - bodyRadius;
      const even = Math.abs(stairStaggerOffset(0, width, bodyRadius));
      const odd = Math.abs(stairStaggerOffset(1, width, bodyRadius));
      expect(even).toBeLessThan(clearance);
      expect(odd).toBeLessThan(clearance);
      expect(stairStaggerOffset(0, width, bodyRadius)).toBe(-stairStaggerOffset(1, width, bodyRadius));
    }
  });

  it('1.0m 幅階段の横判定が外壁（0.22m）を越えた隣室（x = 0.85m）を誤判定しない', () => {
    expect(stairOnFlightLateral(narrowStair)).toBeCloseTo(0.68, 4);
    expect(stairDestLateral(narrowStair)).toBeCloseTo(0.62, 4);
    expect(stairExitLateral(narrowStair)).toBeCloseTo(0.75, 4);

    // 階段途中高さにいても、外壁を越えた隣室位置 (x = 0.85) は階段途中目的地／段上とみなさない
    expect(findDestStair([narrowStair], { x: 0.85, y: 1.5, z: -2.0 })).toBeNull();
    const planNeighbor = stairRunPlan({
      stairs: [narrowStair],
      active: null,
      px: 0.85,
      pz: -2.0,
      footY: 1.5,
      stalled: 0,
      stallResetSec: 6,
      exitRadius: 0.48,
      arriveTol: 0.4,
      dest: { x: 2.0, y: 3.15, z: -2.0 },
    });
    expect(planNeighbor.kind).toBe('none');

    // 段の内部 (x = 0.4) なら昇降を再開する
    const planInside = stairRunPlan({
      stairs: [narrowStair],
      active: null,
      px: 0.4,
      pz: -2.0,
      footY: 1.5,
      stalled: 0,
      stallResetSec: 6,
      exitRadius: 0.48,
      arriveTol: 0.4,
      dest: { x: 2.0, y: 3.15, z: -2.0 },
    });
    expect(planInside.kind).toBe('run');
  });

  it('buildSafeMinimalModularLayout が embassy の多層プロファイルで階段コアを 2 基生成する', () => {
    const tpl = loadTemplate('embassy');
    for (const profileId of ['two_story', 'basement', 'three_level']) {
      const profile = tpl.storyProfiles.find((p) => p.id === profileId)!;
      const layout = buildSafeMinimalModularLayout(tpl, profile);
      expect(layout.stairCores.length).toBe(2);
      const coreIds = new Set(layout.stairCores.map((c) => c.id));
      expect(coreIds).toEqual(new Set(['core0', 'core1']));
      // すべてのコアが非 1F 階でも stairLinks で繋がっている
      for (const lv of profile.levels) {
        if (lv === 0) continue;
        expect(layout.stairLinks.some((l) => l.coreId === 'core0')).toBe(true);
        expect(layout.stairLinks.some((l) => l.coreId === 'core1')).toBe(true);
      }
    }
  });
});
