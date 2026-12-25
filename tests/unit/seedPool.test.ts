import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { StageEntry } from '../../src/core/types';
import { LV1_SMALL_MOTIFS } from '../../src/rules/Progression';
import { buildSeedShareUrl } from '../../src/ui/shareLinks';
import { pickStageVariant, poolForMotif } from '../../src/world/generator/StageVariant';

const stages = (JSON.parse(fs.readFileSync(new URL('../../public/data/stages.json', import.meta.url), 'utf8')) as { stages: StageEntry[] }).stages;
const small = stages.find((s) => s.id === 'random_small')!;

describe('建物の候補を絞ったマップの再現 (poolForMotif)', () => {
  it('Lv.1 で作ったマップは、シードと建物の種類から同じ建物に戻せる', () => {
    let changed = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const made = pickStageVariant(small, seed, LV1_SMALL_MOTIFS);
      if (pickStageVariant(small, seed).motif !== made.motif) changed++;
      const again = pickStageVariant(small, seed, poolForMotif(small, seed, made.motif, LV1_SMALL_MOTIFS));
      expect(again, `seed ${seed}`).toEqual(made);
    }
    // シードだけでは半数以上が別の建物になっていた
    expect(changed).toBeGreaterThan(250);
  });

  it('全候補から作ったマップは絞り込まない', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const made = pickStageVariant(small, seed);
      expect(poolForMotif(small, seed, made.motif, LV1_SMALL_MOTIFS)).toBeUndefined();
    }
    expect(poolForMotif(small, 1, undefined, LV1_SMALL_MOTIFS)).toBeUndefined();
  });

  it('ブラウザテストで使うシードは、絞らなければ別の建物になる', () => {
    expect(pickStageVariant(small, 3).motif).toBe('diner');
    expect(pickStageVariant(small, 3, LV1_SMALL_MOTIFS).motif).toBe('japanese_house');
  });

  it('共有 URL には、絞ったときだけ建物の種類を載せる', () => {
    const base = { stage: 'random_small', seed: 5, mode: 'swat' as const, motif: 'residence' };
    expect(buildSeedShareUrl(base)).not.toContain('motif');
    expect(buildSeedShareUrl({ ...base, limitedPool: true })).toContain('motif=residence');
  });
});
