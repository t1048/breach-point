import { describe, expect, it } from 'vitest';
import { pickAutoOption } from '../../src/ui/NegotiationPhase';
import { swatFixture } from './helpers/negotiationFixtures';

/** オート交渉を 3 手進め、電気を止める手を選んだかを返す */
function autoCuts(autoCutPower: boolean | undefined, v: number): boolean {
  const f = swatFixture({ autoCutPower });
  const used = new Set<number>();
  for (let r = 0; r < 3 && !f.scenario.isOver(); r++) {
    const pick = pickAutoOption(f.scenario, used, () => v);
    if (pick < 0) break;
    const opt = f.scenario.options[pick]!;
    if (opt.id === 'swat_cut_power') return true;
    opt.run();
    used.add(pick);
  }
  return false;
}
/** rand を 0..1 で走査して全分岐を見る */
const sweep = (autoCutPower: boolean | undefined): number =>
  Array.from({ length: 100 }, (_, k) => (k + 0.5) / 100).filter((v) => autoCuts(autoCutPower, v)).length;

describe('オート交渉と停電', () => {
  it('SWAT Lv.3 未満（autoCutPower 未指定 / false）のオート交渉は電気を止めない', () => {
    expect(sweep(undefined)).toBe(0);
    expect(sweep(false)).toBe(0);
  });

  it('SWAT Lv.3 以上（autoCutPower: true）のオート交渉は電気を止めることがある', () => {
    expect(swatFixture({ autoCutPower: true }).opt('swat_cut_power').autoSkip?.()).toBe(false);
    expect(sweep(true)).toBeGreaterThan(0);
  });

  it('手動ではレベルに関係なく電気を止められる（autoSkip はオートだけに効く）', () => {
    const { opt, power } = swatFixture();
    const cut = opt('swat_cut_power');
    expect(cut.autoSkip?.()).toBe(true);
    expect(cut.disabledReason()).toBeNull();
    cut.run();
    expect(power.utilityOn()).toBe(false);
  });
});
