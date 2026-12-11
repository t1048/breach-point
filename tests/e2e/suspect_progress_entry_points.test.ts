import { describe, it } from 'vitest';
import { checkSuspectProgress, type Tpl } from './helpers/suspectProgress';

/**
 * 容疑者モード: 敵 SWAT が玄関以外の突入口（裏口の車両の陰・ヘリで降りた屋上）から入っても、
 * 止まらずに建物を掃討して籠城部屋の容疑者まで辿り着く。
 */
const CASES: { tpl: Tpl; seed: number; entry: 'rear' | 'roof' }[] = [
  { tpl: 'house_compact', seed: 3, entry: 'rear' },
  { tpl: 'house', seed: 9, entry: 'rear' },
  { tpl: 'embassy', seed: 4, entry: 'rear' },
  { tpl: 'supermarket', seed: 2, entry: 'rear' },
  { tpl: 'house_compact', seed: 7, entry: 'roof' },
  { tpl: 'house', seed: 12, entry: 'roof' },
  { tpl: 'embassy', seed: 9, entry: 'roof' },
  { tpl: 'supermarket', seed: 3, entry: 'roof' },
];
const ONLY = process.env.PROGRESS_ONLY ?? '';

describe('Suspect mode progress — alternate entry points', () => {
  for (const c of CASES) {
    const key = `${c.tpl}:${c.seed}:${c.entry}`;
    if (ONLY && ONLY !== key) continue;
    it(`${key}: SWAT breaches from the ${c.entry} and reaches the player`, () => {
      checkSuspectProgress(c.tpl, c.seed, 0, c.entry);
    }, 180000);
  }
});
