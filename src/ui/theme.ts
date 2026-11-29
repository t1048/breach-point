/**
 * UI の色の役割（全画面共通）。モードによってボタンの色は変えない。
 *
 * - 黄: 先へ進むボタン（出動・籠城開始・交渉へ・交渉を終えて出動・次の現場へ等）と「選択中」の状態
 * - 中立: それ以外のボタン
 * - モード色: 小さな SWAT / SUSPECT タグだけ（ボタンや選択状態には使わない）
 * - 赤 / 緑: 失敗・減点 / 加点・XP
 */
export const THEME = {
  /** 先へ進むボタンの背景 */
  ctaBg: 'linear-gradient(180deg,#ffe07a,#f2b630)',
  ctaText: '#0a121a',
  ctaGlow: '0 0 18px rgba(242,193,78,.35)',
  /** 選択中の枠・塗り */
  select: '#f2c14e',
  selectTint: 'rgba(242,193,78,.16)',
  /** 報酬（RANK・LEVEL UP・解放・初クリア記念） */
  reward: '#ffd24d',
  bad: '#ff6b6b',
  good: '#8fe38f',
  xpBar: '#5cd67d',
  /** モード識別タグ専用 */
  modeTag: { swat: '#56c8d8', suspect: '#ff7b7b' },
} as const;
