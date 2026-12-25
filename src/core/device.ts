/**
 * タッチだけで操作する端末か（スマホ・マウスの無いタブレット）。
 * このゲームはマウスの固定（ポインタロック）とキーボードが必須なので、こうした端末では始められない。
 */
export function isTouchOnlyDevice(): boolean {
  try {
    return navigator.maxTouchPoints > 0 && !window.matchMedia('(any-pointer: fine)').matches;
  } catch {
    return false;
  }
}
