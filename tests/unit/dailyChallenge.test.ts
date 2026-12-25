import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  _resetDailyCacheForTest,
  buildDailyShareText,
  dailyChallenge,
  dailyNumber,
  dailyRecord,
  dailyStreak,
  recordDailyResult,
  recordDailyStart,
  todaysChallenge,
  type DailyOutcome,
} from '../../src/rules/DailyChallenge';

/** 第 n 回の日の昼（端末の現地時刻） */
const day = (n: number, hour = 12): Date => new Date(2026, 11, 24 + n, hour);
const outcome = (over: Partial<DailyOutcome> = {}): DailyOutcome => ({
  cleared: true, rank: 'A', score: 500, timeSec: 332, captured: 2, neutralized: 1, remaining: 0, hostagesSafe: 3, hostagesLost: 1, ...over,
});

describe('日替わり事件', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    (globalThis as unknown as { window?: unknown }).window = {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
      location: { origin: 'https://t1048.github.io', pathname: '/breach-point/' },
    };
    _resetDailyCacheForTest();
  });
  afterEach(() => {
    _resetDailyCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('端末の暦日で 0 時に切り替わり、同じ日なら必ず同じ事件になる', () => {
    expect(dailyNumber(day(1, 0))).toBe(1);
    expect(dailyNumber(day(1, 23))).toBe(1);
    expect(dailyNumber(day(2, 0))).toBe(2);
    expect(dailyNumber(day(366))).toBe(366);
    expect(todaysChallenge(day(3, 1))).toEqual(todaysChallenge(day(3, 22)));
    // 公開後に式を変えると、人によって違う事件になってしまう
    expect(dailyChallenge(1, day(1))).toMatchObject({ number: 1, month: 12, day: 25, stage: 'random_small', mode: 'swat' });
  });

  it('シードは日ごとに違い、1 週間で全ステージ・両モードが回る', () => {
    const now = day(400);
    const all = Array.from({ length: 365 }, (_, i) => dailyChallenge(i + 1, now));
    expect(new Set(all.map((c) => c.seed)).size).toBe(365);
    const ids = (JSON.parse(fs.readFileSync(new URL('../../public/data/stages.json', import.meta.url), 'utf8')) as { stages: { id: string }[] }).stages.map((s) => s.id);
    const week = all.slice(0, 7);
    expect(new Set(week.map((c) => c.stage))).toEqual(new Set(ids));
    expect(new Set(week.map((c) => c.mode))).toEqual(new Set(['swat', 'suspect']));
  });

  it('まだ来ていない回は今日の事件になる', () => {
    expect(dailyChallenge(99, day(5)).number).toBe(5);
  });

  it('最初にクリアした回が公式記録になり、読み直しても残る', () => {
    recordDailyStart(1);
    expect(recordDailyResult(1, outcome({ cleared: false, rank: 'D' }), day(1)).result).toMatchObject({ cleared: false, attempt: 1 });
    recordDailyStart(1);
    recordDailyResult(1, outcome({ rank: 'B' }), day(1));
    recordDailyStart(1);
    recordDailyResult(1, outcome({ rank: 'S' }), day(1));
    _resetDailyCacheForTest();
    expect(dailyRecord(1)).toMatchObject({ attempts: 3, result: { cleared: true, rank: 'B', attempt: 2 } });
  });

  it('連続記録はその日のうちのクリアだけを数え、今日が未挑戦でも途切れない', () => {
    for (const n of [1, 2, 3]) recordDailyResult(n, outcome(), day(n));
    expect(dailyStreak(day(3))).toBe(3);
    expect(dailyStreak(day(4))).toBe(3);
    expect(dailyStreak(day(5))).toBe(0);
    recordDailyResult(4, outcome(), day(5)); // 翌日に遊んだ
    recordDailyResult(5, outcome(), day(5));
    expect(dailyStreak(day(5))).toBe(1);
  });

  it('壊れた保存データでも動く', () => {
    store.set('cqb.daily.v1', '{"version":1,"records":{"1":{"attempts":"x","result":{"rank":"<b>"}},"-3":{},"a":1}}');
    expect(dailyRecord(1)).toMatchObject({ attempts: 0, result: { rank: 'D', cleared: false } });
    store.set('cqb.daily.v1', '{');
    _resetDailyCacheForTest();
    expect(dailyRecord(1).result).toBeNull();
  });

  it('共有の文面は結果を絵文字で並べ、建物の種類は明かさない', () => {
    recordDailyStart(1);
    const r = recordDailyResult(1, outcome(), day(1)).result!;
    const c = dailyChallenge(1, day(1));
    expect(buildDailyShareText(c, r, false, 3)).toBe(
      ['BREACH POINT 日替わり事件 #1（12/25）🛡 SWAT・小', '✅ RANK A ⏱ 5:32（1回目）', '🔫 🟦🟦🟥', '🙋 🟩🟩🟩💔', '🔥 3日連続', 'https://t1048.github.io/breach-point/?daily=1'].join('\n'),
    );
    expect(buildDailyShareText(c, r, true)).toContain('✅ RANK A ⏱ 5:32 (try 1)');
  });
});
