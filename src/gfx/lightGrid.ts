import type { Camera, PerspectiveCamera } from './camera';
import type { Vector3 } from './math';

/**
 * クラスタードライティングの仕分け表（エンジンに依存しない）。
 *
 * 画面をタイルに、奥行きを等比の層に区切り、マスごとに「そこへ届く光源の番号」を並べる。
 * ピクセルは自分のマスの光源だけを計算すればよいので、光源の総数を増やしても 1 ピクセルの負荷は
 * 「その場所を照らす本数」で決まる（Babylon.js 9 の ClusteredLightContainer と同じ考え方。
 * あちらは標準の材質用なので、独自シェーダのこのゲームでは同じ方式を自前で持つ）。
 */
export const GRID_X = 16;
export const GRID_Y = 9;
export const GRID_Z = 16;
/** 1 マスに入れられる光源の数（4 の倍数。テクスチャの 1 画素に 4 本入れる） */
export const GRID_LIGHTS = 32;
/** 表のテクスチャの大きさ（横 = タイル × 画素数、縦 = 層 × タイル） */
export const GRID_TEX_W = GRID_X * (GRID_LIGHTS / 4);
export const GRID_TEX_H = GRID_Y * GRID_Z;
/** 手前の 1 層目の奥行きと、等比で区切る範囲の終わり（m）。最後の層は無限遠まで */
export const GRID_NEAR = 1.5;
export const GRID_FAR = 90;
export const GRID_LOG_SCALE = (GRID_Z - 1) / Math.log(GRID_FAR / GRID_NEAR);
/** GPU 側との丸めの違いで縁が欠けないよう、届く範囲を少しだけ広く見る */
const PAD = 1.01;

/** 奥行き（m）→ 層の番号。シェーダの式と揃える */
export function gridSlice(depth: number): number {
  if (depth < GRID_NEAR) return 0;
  return Math.min(GRID_Z - 1, 1 + Math.floor(Math.log(depth / GRID_NEAR) * GRID_LOG_SCALE));
}
function sliceStart(s: number): number {
  return s === 0 ? 0 : GRID_NEAR * Math.exp((s - 1) / GRID_LOG_SCALE);
}

export function supportsLightGrid(camera: Camera): camera is PerspectiveCamera {
  return 'isPerspectiveCamera' in camera;
}

export class LightGrid {
  /** マスごとに GRID_LIGHTS 個。値は「光源の番号 + 1」、0 で終わり */
  readonly data = new Uint8Array(GRID_TEX_W * GRID_TEX_H * 4);
  private readonly counts = new Uint8Array(GRID_X * GRID_Y * GRID_Z);
  /** 1 マスの上限を超えて入れられなかった数（調整用） */
  dropped = 0;
  private view: ArrayLike<number> = [];
  private px = 1;
  private py = 1;
  private ox = 0;
  private oy = 0;

  begin(camera: PerspectiveCamera): void {
    this.data.fill(0);
    this.counts.fill(0);
    this.dropped = 0;
    this.view = camera.matrixWorldInverse.elements;
    const p = camera.projectionMatrix.elements;
    this.px = p[0]!;
    this.py = p[5]!;
    this.ox = p[8]!;
    this.oy = p[9]!;
  }

  /** index = 光源の番号（0..254）。球（中心・半径）が触れるマスへ登録する */
  add(index: number, center: Vector3, radius: number): void {
    const m = this.view;
    const r = radius * PAD;
    const x = m[0]! * center.x + m[4]! * center.y + m[8]! * center.z + m[12]!;
    const y = m[1]! * center.x + m[5]! * center.y + m[9]! * center.z + m[13]!;
    const d = -(m[2]! * center.x + m[6]! * center.y + m[10]! * center.z + m[14]!);
    if (d + r <= 0) return;
    const s1 = gridSlice(d + r);
    for (let s = gridSlice(Math.max(0, d - r)); s <= s1; s++) {
      const near = Math.max(sliceStart(s) * 0.999, d - r, 0);
      const far = s === GRID_Z - 1 ? d + r : Math.min(sliceStart(s + 1) * 1.001, d + r);
      // この層の中での球の断面の最大半径
      const off = d < near ? near - d : d > far ? d - far : 0;
      const rr = Math.sqrt(Math.max(0, r * r - off * off));
      const tx = this.span(x - rr, x + rr, near, far, this.px, this.ox, GRID_X);
      const ty = this.span(y - rr, y + rr, near, far, this.py, this.oy, GRID_Y);
      if (!tx || !ty) continue;
      for (let j = ty[0]; j <= ty[1]; j++) {
        for (let i = tx[0]; i <= tx[1]; i++) this.put(i, j, s, index);
      }
    }
  }

  /** 奥行き near〜far にある幅 lo〜hi が画面のどのタイルにかかるか */
  private span(lo: number, hi: number, near: number, far: number, scale: number, offset: number, tiles: number): [number, number] | null {
    if (near < 0.05) return [0, tiles - 1];
    const a = (lo * scale) / (lo < 0 ? near : far) - offset;
    const b = (hi * scale) / (hi > 0 ? near : far) - offset;
    if (b < -1 || a > 1) return null;
    const tile = (v: number): number => Math.max(0, Math.min(tiles - 1, Math.floor((v * 0.5 + 0.5) * tiles)));
    return [tile(a - 0.002), tile(b + 0.002)];
  }

  private put(i: number, j: number, s: number, index: number): void {
    const cell = (s * GRID_Y + j) * GRID_X + i;
    const n = this.counts[cell]!;
    if (n >= GRID_LIGHTS) {
      this.dropped++;
      return;
    }
    this.data[cell * GRID_LIGHTS + n] = index + 1;
    this.counts[cell] = n + 1;
  }

  /** テスト・調整用: 画面位置（-1..1）と奥行きのマスに入っている光源の番号 */
  lightsAt(ndcX: number, ndcY: number, depth: number): number[] {
    const i = Math.min(GRID_X - 1, Math.floor((ndcX * 0.5 + 0.5) * GRID_X));
    const j = Math.min(GRID_Y - 1, Math.floor((ndcY * 0.5 + 0.5) * GRID_Y));
    const cell = (gridSlice(depth) * GRID_Y + j) * GRID_X + i;
    return [...this.data.subarray(cell * GRID_LIGHTS, cell * GRID_LIGHTS + this.counts[cell]!)].map((v) => v - 1);
  }
}
