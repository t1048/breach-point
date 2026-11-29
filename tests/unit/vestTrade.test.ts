import { describe, expect, it } from 'vitest';
import type { Civilian } from '../../src/ai/Civilian';
import type { VestTier } from '../../src/core/types';
import { buildSuspectNegotiation, nextVestTier } from '../../src/modes/PreAssaultNegotiation';
import { unlockLevel } from '../../src/rules/Progression';

const SPECS = {
  light: { durability: 35, absorbPct: 45, speedMul: 0.96, footstepRadiusMul: 1.05, leanSpeedMul: 0.96 },
  standard: { durability: 80, absorbPct: 60, speedMul: 0.88, footstepRadiusMul: 1.25, leanSpeedMul: 0.8 },
  heavy: { durability: 115, absorbPct: 72, speedMul: 0.8, footstepRadiusMul: 1.35, leanSpeedMul: 0.72 },
} as const;

const scenarioWith = (start: VestTier, hostageCount = 2) => {
  const st = { tier: start as VestTier, equipped: [] as VestTier[] };
  const hostages: Civilian[] = Array.from({ length: hostageCount }, (_, i) => ({ id: `h${i}` }) as unknown as Civilian);
  const scenario = buildSuspectNegotiation({
    hostages: () => hostages,
    releaseHostage: (c) => {
      hostages.splice(hostages.indexOf(c), 1);
    },
    addPrep: () => undefined,
    breakdown: () => undefined,
    prepSec: () => 60,
    vestTier: () => st.tier,
    equipVestTier: (tier) => {
      st.tier = tier;
      st.equipped.push(tier);
    },
    vestSpec: (tier) => SPECS[tier],
    giveMagazines: () => undefined,
    giveMedkit: () => undefined,
    medkitSpec: () => ({ holdSec: 3, heal: 40, tradeCount: 1 }),
    withdrawSwat: () => false,
    swatCount: () => 4,
    allies: () => [],
    fatigue: () => 30,
    setFatigue: () => undefined,
    supplyFatigue: () => 10,
    powerCutFatigue: () => 10,
    siegeHour: () => 6,
    fatigueTier: () => 0,
    markScouted: () => undefined,
  });
  const vest = scenario.options.find((o) => o.icon === '🦺')!;
  return { st, scenario, vest };
};

describe('人質と防弾ベストの交換（ベスト強化）', () => {
  it('持っていなければ軽量、持っていれば一段階上へ。重装の上は無い', () => {
    expect(nextVestTier('none')).toBe('light');
    expect(nextVestTier('light')).toBe('standard');
    expect(nextVestTier('standard')).toBe('heavy');
    expect(nextVestTier('heavy')).toBeNull();
  });

  it.each([
    ['none', 'light'],
    ['light', 'standard'],
    ['standard', 'heavy'],
  ] as const)('%s のとき交換すると %s を着る', (start, expected) => {
    const { st, vest } = scenarioWith(start);
    expect(vest.disabledReason()).toBeNull();
    vest.run();
    expect(st.equipped).toEqual([expected]);
    expect(st.tier).toBe(expected);
  });

  it('交換は 1 回だけ（重ねて強化できない）', () => {
    const { st, vest } = scenarioWith('none', 3);
    vest.run();
    expect(st.tier).toBe('light');
    expect(vest.disabledReason()).not.toBeNull();
  });

  it('重装ベストを着ていると選べない', () => {
    const { vest } = scenarioWith('heavy');
    expect(vest.disabledReason()).not.toBeNull();
  });

  it('人質がいなければ選べない', () => {
    const { vest } = scenarioWith('light', 0);
    expect(vest.disabledReason()).not.toBeNull();
  });

  it('表示文はいま着ているベストに追従する（ブリーフィングでの着替えを反映）', () => {
    const { st, vest } = scenarioWith('none');
    expect(vest.desc).toContain('35');
    st.tier = 'light';
    expect(vest.desc).toContain('80');
    expect(vest.label).toMatch(/Standard|標準/);
  });

  it('交渉カードは購入できるベスト（軽量）より先に解放される', () => {
    expect(unlockLevel('suspect', 'neg:trade_vest')).toBeLessThan(unlockLevel('suspect', 'vest:light'));
  });
});
