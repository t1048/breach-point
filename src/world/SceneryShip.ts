import * as GFX from '../gfx';
import type { BoxDef } from '../core/types';
import { box, cyl, type SceneMat } from './Scenery';

/**
 * 客船・豪華客船・ホテルの什器。
 *
 * ローカル +Z が正面（部屋の内側）で、原点は足元の中心。当たりは BoxDef の箱そのものなので、
 * 部品は箱の外へ出さず、向こうが見える大きな隙間も作らない。
 * 布は linen を使う（fabric は緑がかった迷彩地なので、赤やラシャの色が濁る）。
 *
 * Scenery.ts と互いに import しているので、公開するのは関数宣言だけにする。
 */

/** 置き場所と番号だけで決まる 0..1 の値。同じマップなら必ず同じ色になる。 */
function noise(def: BoxDef, i: number): number {
  let h = Math.imul(Math.round(def.x * 100) | 0, 73856093) ^ Math.imul(Math.round(def.z * 100) | 0, 19349663) ^ Math.imul(i + 1, 83492791);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0x100000000;
}

function pick(def: BoxDef, i: number, colors: readonly number[]): number {
  return colors[Math.floor(noise(def, i) * colors.length)]!;
}

/** 大型ディーゼル機関: 台板の上のクランクケースと 4 気筒、背側の排気管、両端の弾み車と過給機。 */
export function marineEngine(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const paint = pick(def, 0, [0x7fae98, 0x8ea6bc, 0xa8b09a]);
  const body = mat('metal', paint);
  const dark = mat('metal', 0x4a5056);
  const steel = mat('metal', 0xc4ccd0);
  const cover = mat('metal', 0x8a949a);
  const lag = mat('linen', 0xd8d4c8);
  const red = mat('metal', 0xc85040);
  const yellow = mat('plaster', 0xf0c020);
  const white = mat('plaster', 0xf4f4ee);
  const brass = mat('metal', 0xd8a860);
  box(g, dark, w, h * 0.1, d, 0, h * 0.05, 0);
  // クランクケース（下段）と、4 つの点検扉を前後に
  const caseW = w * 0.8;
  const caseD = d * 0.84;
  box(g, body, caseW, h * 0.38, caseD, 0, h * 0.29, 0);
  const cell = caseW / 4;
  for (let i = 0; i < 4; i++) {
    const x = -caseW / 2 + cell * (i + 0.5);
    for (const s of [-1, 1]) box(g, cover, cell * 0.66, h * 0.22, 0.03, x, h * 0.28, s * (caseD / 2 + 0.01));
  }
  // シリンダブロックとシリンダヘッドの列
  box(g, body, caseW * 0.96, h * 0.2, d * 0.62, 0, h * 0.58, 0);
  for (let i = 0; i < 4; i++) {
    const x = -caseW / 2 + cell * (i + 0.5);
    box(g, dark, cell * 0.78, h * 0.05, d * 0.54, x, h * 0.705, 0.01);
    cyl(g, steel, Math.min(cell * 0.3, d * 0.19), h * 0.13, x, h * 0.795, d * 0.08);
    box(g, red, cell * 0.66, h * 0.08, d * 0.26, x, h * 0.9, d * 0.08);
    box(g, lag, cell * 0.24, h * 0.18, d * 0.14, x, h * 0.82, -d * 0.2);
  }
  // 断熱材を巻いた排気集合管
  const pipeR = Math.min(h * 0.085, d * 0.13);
  cyl(g, lag, pipeR, caseW * 0.98, 0, h - pipeR, -d * 0.24, 'x');
  for (const x of [-0.25, 0.25]) cyl(g, steel, pipeR * 1.08, 0.05, x * caseW, h - pipeR * 1.09, -d * 0.24, 'x');
  // 右端の過給機
  const turbo = Math.min(h * 0.17, d * 0.3);
  cyl(g, steel, turbo, w * 0.07, w * 0.435, h * 0.7, -d * 0.1, 'x');
  cyl(g, dark, turbo * 0.72, w * 0.035, w * 0.482, h * 0.7, -d * 0.1, 'x');
  box(g, body, w * 0.08, h * 0.5, d * 0.4, w * 0.43, h * 0.34, -d * 0.1);
  // 左端の弾み車
  const wheel = Math.min(h * 0.33, d * 0.46);
  cyl(g, dark, wheel, w * 0.055, -w * 0.45, h * 0.1 + wheel, 0, 'x');
  cyl(g, red, wheel * 0.7, w * 0.015, -w * 0.484, h * 0.1 + wheel, 0, 'x');
  cyl(g, steel, wheel * 0.2, w * 0.012, -w * 0.493, h * 0.1 + wheel, 0, 'x');
  // 正面の燃料管と黄色の計器箱
  cyl(g, brass, h * 0.022, caseW, 0, h * 0.51, d * 0.4, 'x');
  const gx = w * (noise(def, 1) < 0.5 ? -0.2 : 0.2);
  box(g, yellow, w * 0.2, h * 0.2, d * 0.1, gx, h * 0.57, d * 0.41);
  for (const i of [-1, 0, 1]) {
    const r = Math.min(w * 0.027, h * 0.045);
    cyl(g, white, r, 0.02, gx + i * w * 0.062, h * 0.59, d * 0.46, 'z');
    box(g, dark, 0.009, r, 0.008, gx + i * w * 0.062, h * 0.59 + r * 0.4, d * 0.46 + 0.012);
  }
}

/** 配管棚: 背板の前を通る識別色の太い配管 3 本と、手前に突き出た丸ハンドルのバルブ。 */
export function pipeRack(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const back = mat('metal', pick(def, 0, [0x5c666c, 0x687068, 0x646a76]));
  const frame = mat('metal', 0x99a2a8);
  const pipes = [mat('plaster', 0xc02c22), mat('plaster', 0xe8b414), mat('plaster', pick(def, 1, [0x2c7a48, 0x2a64a8]))];
  const flange = mat('metal', 0xb8c0c4);
  const handles = [mat('plaster', 0x1c1c1e), mat('plaster', 0xc02c22), mat('plaster', 0xeeeae0)];
  box(g, back, w, h, 0.03, 0, h / 2, -d / 2 + 0.016);
  for (const x of [-1, 1]) box(g, frame, 0.07, h, d * 0.36, x * (w / 2 - 0.035), h / 2, -d / 2 + 0.03 + d * 0.18);
  for (const y of [0.04, h - 0.04]) box(g, frame, w - 0.14, 0.06, d * 0.3, 0, y, -d / 2 + 0.03 + d * 0.15);
  const r = Math.min(h * 0.08, d * 0.22);
  const pz = -d / 2 + 0.04 + r;
  for (let i = 0; i < 3; i++) {
    const y = h * (0.78 - i * 0.28);
    cyl(g, pipes[i]!, r, w - 0.02, 0, y, pz, 'x');
    for (const s of [-1, 1]) cyl(g, flange, r * 1.14, 0.06, s * w * (0.34 + noise(def, i + 2) * 0.05), y, pz + 0.005, 'x');
    // バルブ: 弁棒の先に、8 辺の輪と十字の丸ハンドル
    const x = w * [-0.22, 0.2, -0.02][i]!;
    const z = d / 2 - 0.02;
    const rim = Math.min(h * 0.095, w * 0.09);
    cyl(g, flange, 0.028, z - pz, x, y, (pz + z) / 2, 'z');
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const sub = new GFX.Group();
      sub.position.set(x + Math.cos(a) * rim, y + Math.sin(a) * rim, z);
      sub.rotation.z = a;
      g.add(sub);
      box(sub, handles[i]!, 0.032, rim * 0.86, 0.032, 0, 0, 0);
    }
    box(g, handles[i]!, rim * 2, 0.022, 0.022, x, y, z);
    box(g, handles[i]!, 0.022, rim * 2, 0.022, x, y, z);
  }
  // 圧力計
  cyl(g, mat('plaster', 0xf4f4ee), Math.min(h * 0.055, w * 0.05), 0.04, w * 0.22, h * 0.905, pz, 'z');
  box(g, handles[0]!, 0.01, h * 0.035, 0.01, w * 0.22, h * 0.92, pz + 0.025);
}

/** ビュッフェ台: 大理石天板に保温皿 3 つ、客側にガラスの覆いと盆を滑らせる手すり。 */
export function buffetCounter(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', pick(def, 0, [0xffffff, 0xd8b8a0, 0xb89880]));
  const panel = mat('wood', 0x8a6450);
  const marble = mat('marble', 0xf0ece4);
  const steel = mat('metal', 0xe8eef2);
  const brass = mat('metal', 0xe0b860);
  const glass = mat('glass', 0xd8f0f4, 0.3);
  const china = mat('plaster', 0xfaf8f2);
  const foods = [mat('plaster', 0xc86a28), mat('plaster', 0x5a8a30), mat('plaster', 0xb83828), mat('plaster', 0xe8c858)];
  box(g, panel, w * 0.94, h * 0.08, d * 0.72, 0, h * 0.04, 0);
  box(g, wood, w * 0.96, h * 0.63, d * 0.8, 0, h * 0.395, 0);
  for (let i = 0; i < 4; i++) box(g, panel, w * 0.19, h * 0.46, 0.02, w * (-0.33 + i * 0.22), h * 0.4, d * 0.4 + 0.008);
  box(g, marble, w, h * 0.06, d * 0.9, 0, h * 0.74, 0);
  cyl(g, brass, h * 0.018, w * 0.96, 0, h * 0.68, d / 2 - h * 0.02, 'x');
  const top = h * 0.77;
  // 保温皿。1 つはふたを開けて料理が見える
  const open = Math.floor(noise(def, 1) * 3);
  for (let i = 0; i < 3; i++) {
    const x = w * (-0.3 + i * 0.23);
    box(g, steel, w * 0.19, h * 0.07, d * 0.46, x, top + h * 0.035, -d * 0.04);
    if (i === open) {
      for (const s of [-1, 1]) box(g, foods[(i + (s > 0 ? 2 : 0)) % 4]!, w * 0.08, h * 0.02, d * 0.36, x + s * w * 0.043, top + h * 0.078, -d * 0.04);
    } else {
      cyl(g, steel, Math.min(h * 0.065, d * 0.18), w * 0.18, x, top + h * 0.072, -d * 0.04, 'x');
      box(g, brass, w * 0.05, h * 0.018, 0.03, x, top + h * 0.142, -d * 0.04);
    }
  }
  // 端に重ねた皿と果物の鉢
  const plate = Math.min(w * 0.065, d * 0.2);
  for (let i = 0; i < 4; i++) cyl(g, china, plate, h * 0.012, w * 0.4, top + h * (0.009 + i * 0.018), d * 0.1);
  cyl(g, china, plate * 0.9, h * 0.05, w * 0.4, top + h * 0.025, -d * 0.24);
  for (const s of [-1, 1]) box(g, foods[s > 0 ? 0 : 2]!, plate * 0.7, h * 0.045, plate * 0.7, w * 0.4 + s * plate * 0.35, top + h * 0.07, -d * 0.24);
  // ガラスの覆い: 支柱 3 本、前の斜め板と天板
  const postW = w * 0.6;
  for (const i of [-1, 0, 1]) box(g, brass, 0.025, h - top, 0.025, -w * 0.07 + i * (postW / 2 + w * 0.042), (top + h) / 2, d * 0.24);
  const pane = new GFX.Group();
  pane.position.set(-w * 0.07, h * 0.915, d * 0.3);
  pane.rotation.x = -0.35;
  g.add(pane);
  box(pane, glass, postW + w * 0.1, h * 0.13, 0.012, 0, 0, 0);
  box(g, glass, postW + w * 0.1, 0.014, d * 0.34, -w * 0.07, h - 0.008, d * 0.09);
  box(g, brass, postW + w * 0.1, 0.022, 0.022, -w * 0.07, h - 0.011, d * 0.25);
}

/** カジノのゲーム台: 緑のラシャと革の縁、片側にルーレット盤、賭け枠とチップの山。 */
export function gamingTable(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xc89880);
  const darkWood = mat('wood', 0x70483a);
  const pad = mat('linen', 0x3a2420);
  const felt = mat('linen', pick(def, 0, [0x1b6b3a, 0x14603a, 0x2a7034]));
  const brass = mat('metal', 0xe8c060);
  const red = mat('plaster', 0xc02a24);
  const black = mat('plaster', 0x18181a);
  const white = mat('plaster', 0xf4f2ea);
  const blue = mat('plaster', 0x2a50a8);
  box(g, darkWood, w * 0.9, h * 0.1, d * 0.78, 0, h * 0.05, 0);
  box(g, wood, w * 0.84, h * 0.7, d * 0.72, 0, h * 0.44, 0);
  box(g, brass, w * 0.85, h * 0.025, d * 0.73, 0, h * 0.66, 0);
  box(g, darkWood, w * 0.96, h * 0.08, d * 0.94, 0, h * 0.82, 0);
  box(g, felt, w * 0.9, h * 0.03, d * 0.84, 0, h * 0.873, 0);
  const rim = Math.min(w, d) * 0.08;
  for (const s of [-1, 1]) {
    box(g, pad, w, h * 0.09, rim, 0, h * 0.89, s * (d / 2 - rim / 2));
    box(g, pad, rim, h * 0.09, d - rim * 2, s * (w / 2 - rim / 2), h * 0.89, 0);
  }
  const top = h * 0.888;
  // ルーレット盤
  const side = noise(def, 1) < 0.5 ? -1 : 1;
  const wx = side * w * 0.26;
  const r = Math.min(d * 0.32, w * 0.18);
  cyl(g, darkWood, r, h * 0.05, wx, top + h * 0.025, 0);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const sub = new GFX.Group();
    sub.position.set(wx + Math.cos(a) * r * 0.72, top + h * 0.055, Math.sin(a) * r * 0.72);
    sub.rotation.y = -a;
    g.add(sub);
    box(sub, i % 2 === 0 ? red : white, r * 0.36, h * 0.012, r * 0.34, 0, 0, 0);
  }
  cyl(g, black, r * 0.5, h * 0.07, wx, top + h * 0.035, 0);
  cyl(g, brass, r * 0.12, h * 0.11, wx, top + h * 0.055, 0);
  box(g, brass, r * 0.7, h * 0.012, 0.018, wx, top + h * 0.1, 0);
  box(g, brass, 0.018, h * 0.012, r * 0.7, wx, top + h * 0.1, 0);
  // 賭け枠: 赤黒の升目
  const cw = w * 0.065;
  const cd = d * 0.14;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 3; j++) {
      box(g, (i + j) % 2 === 0 ? red : black, cw * 0.86, 0.01, cd * 0.86, -side * w * 0.14 + (i - 1.5) * cw, top + 0.001, (j - 1) * cd - d * 0.08);
    }
  }
  // チップの山
  const chips = [red, blue, white, black];
  const cr = Math.min(w * 0.022, d * 0.04);
  for (let i = 0; i < 8; i++) {
    const ch = h * (0.025 + noise(def, i + 10) * 0.05);
    const x = -side * w * (0.04 + (i % 4) * 0.075 + noise(def, i + 20) * 0.02);
    const z = d * (i < 4 ? 0.2 : 0.3);
    cyl(g, chips[(i + Math.floor(noise(def, i + 30) * 4)) % 4]!, cr, ch, x, top + ch / 2, z);
  }
  // 配られた札
  for (const s of [-1, 1]) box(g, white, w * 0.045, 0.01, d * 0.12, -side * w * 0.36, top + 0.003, s * d * 0.09);
}

/** 劇場の固定座席 4 連: 深紅の背もたれと座面、黒い肘掛け。座る人は +Z を向く。 */
export function theaterSeatRow(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const shade = pick(def, 0, [0x8c1f2a, 0x7c1c30, 0x96241f]);
  const velvet = mat('linen', shade);
  const roll = mat('linen', 0x6a121c);
  const black = mat('metal', 0x2a2a2e);
  const wood = mat('wood', 0xa87058);
  const brass = mat('metal', 0xe0b860);
  const cell = (w - 0.06) / 4;
  const rollR = Math.min(d * 0.11, h * 0.08);
  // 後ろの裏板（下をふさぐ）
  box(g, black, w - 0.06, h * 0.46, 0.04, 0, h * 0.23, -d * 0.3);
  box(g, black, w - 0.06, h * 0.06, d * 0.24, 0, h * 0.03, -d * 0.16);
  for (let i = 0; i < 4; i++) {
    const x = -w / 2 + 0.03 + cell * (i + 0.5);
    const sw = cell - 0.064;
    box(g, velvet, sw, h * 0.56, d * 0.18, x, h * 0.4 + h * 0.28, -d * 0.33);
    cyl(g, roll, rollR, sw, x, h - rollR, -d * 0.33, 'x');
    box(g, velvet, sw, h * 0.13, d * 0.56, x, h * 0.41, d * 0.11);
    cyl(g, roll, h * 0.065, sw, x, h * 0.41, d / 2 - h * 0.066, 'x');
    box(g, black, sw, h * 0.2, d * 0.3, x, h * 0.245, -d * 0.02);
    box(g, brass, sw * 0.22, h * 0.05, 0.012, x, h * 0.78, -d * 0.42 - 0.006);
  }
  for (let i = 0; i <= 4; i++) {
    const x = -w / 2 + 0.03 + cell * i;
    box(g, black, 0.05, h * 0.58, d * 0.72, x, h * 0.29, -d * 0.04);
    box(g, wood, 0.06, h * 0.055, d * 0.76, x, h * 0.61, -d * 0.02);
  }
}

/** 甲板の通風筒: 箱いっぱいの胴の上に、口を正面へ向けた大きな曲がり筒。 */
export function ventCowl(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const white = mat('metal', 0xe4e8e6);
  const band = mat('metal', 0x8a949a);
  const red = mat('plaster', 0xb8352c);
  const dark = mat('metal', 0x30363c);
  box(g, band, w, h * 0.08, d, 0, h * 0.04, 0);
  box(g, white, w * 0.96, h * 0.6, d * 0.9, 0, h * 0.38, 0);
  for (const y of [0.3, 0.55]) box(g, band, w, h * 0.03, d * 0.94, 0, h * y, 0);
  box(g, white, w, h * 0.32, d * 0.8, 0, h * 0.84, -d * 0.1);
  const r = Math.min(w * 0.4, h * 0.15);
  cyl(g, white, r, d * 0.2, 0, h * 0.84, d * 0.39, 'z');
  cyl(g, red, r * 0.82, 0.02, 0, h * 0.84, d * 0.48, 'z');
  cyl(g, dark, r * 0.35, 0.02, 0, h * 0.84, d / 2 - 0.01, 'z');
}

/** 救命いかだの架台: 背板の前の鋼の枠に、白い樽形の格納筒を 2 段。 */
export function raftRack(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const frame = mat('metal', 0x5a6670);
  const shell = mat('plaster', 0xeceae4);
  const strap = mat('linen', 0xd86a30);
  const plate = mat('metal', 0x7c8890);
  box(g, plate, w, h, 0.06, 0, h / 2, -d * 0.1);
  for (const x of [-1, 1]) box(g, frame, 0.08, h, d, x * (w / 2 - 0.04), h / 2, 0);
  for (const y of [0.05, h * 0.5, h - 0.04]) box(g, frame, w, 0.08, d, 0, y, 0);
  const r = Math.min(d * 0.46, h * 0.21);
  for (const y of [h * 0.27, h * 0.73]) {
    cyl(g, shell, r, w - 0.2, 0, y, 0, 'x');
    for (const x of [-0.28, 0.28]) cyl(g, strap, r * 1.04, 0.07, x * w, y, 0, 'x');
  }
}

/**
 * 吹き抜けの大きな吊り灯。ほかの什器と違い、箱（= 当たり）は吊り棒の途中の数 cm だけで、
 * 灯りはその上下へはみ出す見た目だけの部品。天井は箱の 0.8m 上にある。人・弾・視線を妨げない。光源は足さず、発光する材質で灯りに見せる。
 */
export function chandelier(g: GFX.Group, _def: BoxDef, mat: SceneMat): void {
  const gold = mat('metal', 0xe8b850);
  const bulb = mat('glass', 0xfff0cc);
  if (bulb instanceof GFX.MeshStandardMaterial) {
    bulb.emissive = new GFX.Color(0xffd890);
    bulb.emissiveIntensity = 1.6;
  }
  cyl(g, gold, 0.28, 0.06, 0, 0.77, 0);
  cyl(g, gold, 0.03, 2.9, 0, -0.65, 0);
  // 上から下へ小さくなる 3 段の輪。輪は 12 角形の帯で、下に灯りの玉を並べる
  for (const [y, r, n] of [[-0.55, 1.25, 12], [-1.25, 0.9, 10], [-1.85, 0.52, 6]] as const) {
    const seg = 2 * r * Math.tan(Math.PI / n);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const band = new GFX.Mesh(new GFX.BoxGeometry(0.05, 0.1, seg), gold);
      band.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      band.rotation.y = -a;
      g.add(band);
      const p = a + Math.PI / n;
      cyl(g, bulb, 0.055, 0.17, Math.cos(p) * r, y - 0.13, Math.sin(p) * r);
    }
    for (const axis of ['x', 'z'] as const) cyl(g, gold, 0.016, r * 2, 0, y, 0, axis);
  }
  cyl(g, bulb, 0.16, 0.24, 0, -2.18, 0);
}
