import { describe, expect, it } from 'vitest';
import { pickAutoOption } from '../../src/ui/NegotiationPhase';
import { swatFixture } from './helpers/negotiationFixtures';

describe('オート交渉と停電', () => {
  it('オート交渉は電気を止める手を選ばない（rand を 0..1 で走査して全分岐を見る）', () => {
    for (let k = 0; k < 100; k++) {
      const v = (k + 0.5) / 100;
      const f = swatFixture();
      const used = new Set<number>();
      for (let r = 0; r < 3 && !f.scenario.isOver(); r++) {
        const pick = pickAutoOption(f.scenario, used, () => v);
        if (pick < 0) break;
        const opt = f.scenario.options[pick]!;
        expect(opt.id).not.toBe('swat_cut_power');
        opt.run();
        used.add(pick);
      }
      expect(f.power.utilityOn()).toBe(true);
    }
  });

  it('手動では電気を止める手を選べる（autoSkip はオートだけに効く）', () => {
    const { opt, power } = swatFixture();
    const cut = opt('swat_cut_power');
    expect(cut.autoSkip?.()).toBe(true);
    expect(cut.disabledReason()).toBeNull();
    cut.run();
    expect(power.utilityOn()).toBe(false);
  });
});
