/** ゲームモード（swat = SWAT 隊長として突入、suspect = 容疑者として籠城し SWAT と戦う）。起動処理（main.ts）がゲーム本体のチャンクを読まずに使えるよう、依存のない独立ファイルに置く。 */
export type GameMode = 'swat' | 'suspect';

export function parseGameMode(v: string | null | undefined): GameMode {
  return v === 'suspect' ? 'suspect' : 'swat';
}
