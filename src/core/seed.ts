/**
 * マップシードの正規化・新規発行。起動処理（main.ts）が world-gen チャンクを読まずに使えるよう、
 * 生成器（world/generator/Rng.ts は再エクスポート）とは別の依存のないファイルに置く。
 */
export function normalizeSeed(value: number): number {
  return Math.abs(Math.trunc(value)) >>> 0;
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000_000);
}
