import { describe, expect, it } from 'vitest';
import { computeMetrics, formatReport, generateSamples, SIZES } from './helpers/modularMetrics';

/**
 * モジュラー建物 × モチーフの構造ベースライン（docs/design/modular-motif-structure.md §10）。
 * 現時点では計測して表を出すだけで、改善の閾値は後続の実装ステップのテストが当てる。
 * ここでの assert は「生成できた」「指標が計算できた」程度の健全性に留める。
 */
const SEEDS = 12;

describe('modular motif structure baseline metrics', () => {
  it('generates every size × stage motif deterministically and prints the baseline table', () => {
    const t0 = Date.now();
    const samples = generateSamples({ seeds: SEEDS });
    const report = computeMetrics(samples);
    console.log(`\n=== modular motif baseline (${SEEDS} seeds, ${Date.now() - t0} ms) ===\n${formatReport(report)}\n`);

    expect(report.maps).toBeGreaterThan(0);
    for (const size of SIZES) expect(report.generated.some((g) => g.size === size)).toBe(true);
    expect(report.hospitalWard.corridors).toBeGreaterThan(0);
    expect(report.hospitalLargeRoles.maps).toBe(SEEDS);
    expect(report.clubhouseStage.maps).toBeGreaterThan(0);
    for (const size of SIZES) expect(report.stairs[size].cores).toBeGreaterThan(0);
    // 不変条件（現時点でも将来も常に成立すべきもの）: 許可外モチーフに専用モジュールが出ない
    for (const size of SIZES) expect(report.motifModules[size].violations).toBe(0);
    // 不変条件: 階段コアの境界と、2 層吹き抜けの 2F 側境界に、扉・アーチ以外で膝高まで抜けた穴（転落・すり抜け）が無い（NAV-1 / NAV-1b）
    for (const size of SIZES) {
      expect(report.stairs[size].unguardedLength).toBe(0);
      expect(report.stairs[size].flightSideUnguardedLength).toBe(0);
      expect(report.generation[size].maps).toBeGreaterThan(0);
    }
    expect(report.doubleHeight.unguardedLength).toBe(0);
    // 不変条件: アプローチの小道具が突入レーン（スポーン→屋外扉 ±1.25m）と交わらない（S8）
    for (const [k, ap] of Object.entries(report.approach)) {
      expect(ap.assaultLaneViolations, `assault lane violation in ${k}`).toBe(0);
    }
  }, 120_000);

  it('is deterministic for the same seed list', () => {
    const a = computeMetrics(generateSamples({ seeds: 1, motifsBySize: { house_compact: ['hospital', 'residence'], house: ['clubhouse', 'residence'], embassy: ['bank', 'residence'] } }));
    const b = computeMetrics(generateSamples({ seeds: 1, motifsBySize: { house_compact: ['hospital', 'residence'], house: ['clubhouse', 'residence'], embassy: ['bank', 'residence'] } }));
    expect(formatReport(a)).toBe(formatReport(b));
  }, 60_000);
});
