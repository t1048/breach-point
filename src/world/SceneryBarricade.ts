import * as GFX from '../gfx';
import type { BoxDef } from '../core/types';
import { box, cyl, type SceneMat } from './Scenery';

/**
 * 立てこもりのバリケードに使う、倒した・積んだ家具。
 *
 * ローカル +Z が敵（入口）側、-Z が隠れる側。原点は足元の中心。
 * 当たりは BoxDef の箱そのものなので、部品は箱の外へ出さず、正面（+Z）はおおむね面で埋める。
 *
 * Scenery.ts と互いに import しているので、公開するのは関数宣言だけにする（const の表にすると、読み込み順で初期化前に参照される）。
 */

/** 置かれる建物に合わせた色の組。形は共通で、def.material だけで選ぶ。 */
interface Palette {
  /** 天板・枠などの主材 */
  main: GFX.Material;
  /** 天板の縁・裏の骨など、主材より暗い部分 */
  edge: GFX.Material;
  /** 脚・支柱 */
  leg: GFX.Material;
  /** 主材より明るい面（引き出しの前板など） */
  face: GFX.Material;
  cloth: GFX.Material;
  clothDark: GFX.Material;
  carton: GFX.Material;
  cartonDark: GFX.Material;
  tape: GFX.Material;
}

type Family = 'wood' | 'office' | 'steel';

function familyOf(def: BoxDef): Family {
  switch (def.material) {
    case 'metal':
    case 'corrugated':
      return 'steel';
    case 'panel':
    case 'plaster':
    case 'linoleum':
    case 'ceiling':
    case 'concrete':
    case 'marble':
    case 'tile':
      return 'office';
    default:
      return 'wood';
  }
}

function paletteOf(def: BoxDef, mat: SceneMat): Palette {
  switch (familyOf(def)) {
    case 'steel':
      return {
        main: mat('metal', 0xccd8d4), edge: mat('metal', 0x8e9c9a), leg: mat('metal', 0xa6b2b0), face: mat('metal', 0xf0f4f0),
        cloth: mat('linen', 0x6f8478), clothDark: mat('linen', 0x43544c),
        carton: mat('metal', 0xbcc896), cartonDark: mat('metal', 0x8e9a6c), tape: mat('metal', 0xe8d070),
      };
    case 'office':
      return {
        main: mat('plaster', 0xb4b9be), edge: mat('metal', 0x7a828a), leg: mat('metal', 0x9aa2aa), face: mat('metal', 0xe4e8ec),
        cloth: mat('linen', 0x5f7894), clothDark: mat('linen', 0x3a4a5e),
        carton: mat('plaster', 0xdcdcd6), cartonDark: mat('plaster', 0x8e9298), tape: mat('plaster', 0x4a6a92),
      };
    default:
      return {
        main: mat('wood', 0xffffff), edge: mat('wood', 0x8a7060), leg: mat('wood', 0xb09a88), face: mat('wood', 0xffe8c8),
        cloth: mat('linen', 0xb0705a), clothDark: mat('linen', 0x6e4238),
        carton: mat('plaster', 0xb48a5a), cartonDark: mat('plaster', 0x86623c), tape: mat('plaster', 0xdcc898),
      };
  }
}

/** 置き場所と番号だけで決まる -1..1 のずれ。同じマップなら必ず同じ積み方になる。 */
function jitter(def: BoxDef, i: number): number {
  let h = Math.imul(Math.round(def.x * 100) | 0, 73856093) ^ Math.imul(Math.round(def.z * 100) | 0, 19349663) ^ Math.imul(i + 1, 83492791);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (((h ^ (h >>> 15)) >>> 0) / 0xffffffff) * 2 - 1;
}

/** 部品をまとめて傾けるための入れ子。 */
function tilted(g: GFX.Group, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): GFX.Group {
  const sub = new GFX.Group();
  sub.position.set(x, y, z);
  sub.rotation.set(rx, ry, rz);
  g.add(sub);
  return sub;
}

/** 横倒しの机の置き方。天板の縁と下側の脚先の 2 点で床に着くので、天板が少し後ろへ傾く。 */
interface Tipped {
  /** 3 つとも同じ座標系。天板の表が z = 0、下の縁が y = 0。+Y が天板の奥行き方向、-Z が脚の方向 */
  top: GFX.Group;
  frame: GFX.Group;
  legs: GFX.Group;
  /** 天板の奥行き（立てた高さ） */
  panelH: number;
  /** 天板の裏から脚先まで */
  legL: number;
}

function tip(g: GFX.Group, def: BoxDef, thick: number, inset: number, front: number): Tipped {
  const { height: h, depth: d } = def;
  // 傾きと脚の長さは互いに決まるので、数回で収束させる（薄くて高い寸法では傾きを抑える）
  let a = 0;
  let reach = d - front;
  for (let i = 0; i < 4; i++) {
    a = Math.min(Math.atan2(inset, reach), (d * 0.12) / h);
    reach = (d - front - h * Math.sin(a)) / Math.cos(a);
  }
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const part = (): GFX.Group => tilted(g, 0, thick * sin, d / 2 - front, -a);
  return { top: part(), frame: part(), legs: part(), panelH: (h - thick * sin) / cos - 0.004, legL: reach - thick - 0.004 };
}

/**
 * 倒れた机の 4 本脚。上側の脚は外へ開かせ、正面からも天板の上に脚先が見えるようにする。
 * 下側の脚は床と平行のまま。
 */
function tippedLegs(s: GFX.Group, material: GFX.Material, size: number, x: number, lowY: number, topY: number, from: number, len: number, rise: number): void {
  const splay = Math.atan2(rise, len);
  const run = len * Math.cos(splay) - size * Math.sin(splay);
  for (const side of [-1, 1]) {
    box(s, material, size, size, len, side * x, lowY, -from - len / 2);
    const up = tilted(s, side * x, topY, -from, splay);
    box(up, material, size, size, run, 0, 0, -run / 2);
  }
}

/** 食卓: 継ぎ板に掛け布が残った天板が正面、幕板と 4 本脚が裏。 */
export function tippedTable(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h } = def;
  const p = paletteOf(def, mat);
  const t = 0.05;
  const leg = 0.07;
  const { top, frame, legs, panelH, legL } = tip(g, def, t, 0.05, 0.016);
  const topH = panelH - h * 0.07;
  const endW = w * 0.07;
  box(top, p.edge, w - 0.02, topH - 0.01, t - 0.004, 0, topH / 2, -t / 2 - 0.002);
  const planks = 3;
  const ph = topH / planks;
  for (let i = 0; i < planks; i++) box(top, p.main, w - endW * 2 - 0.006, ph - 0.008, 0.02, 0, ph * (i + 0.5), -0.01);
  for (const x of [-1, 1]) {
    box(top, p.main, endW, topH, t, x * (w / 2 - endW / 2), topH / 2, -t / 2);
    box(frame, p.edge, 0.025, topH - 0.2, 0.09, x * (w / 2 - 0.09), topH / 2, -t - 0.045);
  }
  for (const y of [0.085, topH - 0.085]) box(frame, p.edge, w - 0.24, 0.025, 0.09, 0, y, -t - 0.045);
  // ずれて垂れたテーブルランナー。上の縁を越えて裏へ回る
  const rx = w * (0.04 + jitter(def, 3) * 0.05);
  box(top, p.cloth, w * 0.2, topH * 0.8, 0.012, rx, topH * 0.6, 0.004);
  box(top, p.clothDark, w * 0.2, topH * 0.05, 0.014, rx, topH * 0.26, 0.005);
  box(top, p.cloth, w * 0.2, 0.012, t + 0.016, rx, topH + 0.004, -t / 2);
  tippedLegs(legs, p.leg, leg, w / 2 - 0.075, 0.05 + leg / 2, topH - leg / 2 - 0.01, t, legL, h * 0.07 + 0.006);
}

/** 事務机: 袖引き出しの前板が上を向き、反対側は板脚。天板にはコードで垂れたキーボード。 */
export function tippedDesk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w } = def;
  const p = paletteOf(def, mat);
  const dark = mat('metal', 0x24282e);
  const t = 0.045;
  const { top, frame, legs, panelH, legL } = tip(g, def, t, 0.03, 0.035);
  box(top, p.main, w - 0.03, panelH - 0.03, t, 0, panelH / 2, -t / 2);
  for (const y of [0.0125, panelH - 0.0125]) box(top, p.edge, w, 0.025, t + 0.012, 0, y, -t / 2);
  for (const x of [-1, 1]) box(top, p.edge, 0.025, panelH - 0.05, t + 0.012, x * (w / 2 - 0.0125), panelH / 2, -t / 2);
  // 袖引き出し。使う人の側（引き出しの前）が上を向く
  const pw = w * 0.29;
  const px = -w / 2 + pw / 2 + 0.05;
  const ph = panelH - 0.08;
  box(legs, p.main, pw, ph - 0.03, legL, px, 0.03 + (ph - 0.03) / 2, -t - legL / 2);
  const drawers = 3;
  const dl = legL / drawers;
  for (let i = 0; i < drawers; i++) {
    const z = -t - dl * (i + 0.5);
    box(legs, p.face, pw - 0.03, 0.022, dl - 0.02, px, 0.03 + ph - 0.019, z);
    box(legs, dark, pw * 0.42, 0.018, 0.025, px, 0.03 + ph + 0.001, z);
  }
  // 反対側の板脚と、奥の幕板
  box(legs, p.leg, 0.04, panelH - 0.12, legL, w / 2 - 0.09, 0.03 + (panelH - 0.12) / 2, -t - legL / 2);
  box(frame, p.edge, w - pw - 0.18, 0.025, legL * 0.6, pw / 2 - 0.02, 0.07, -t - legL * 0.3);
  // 配線穴から垂れたコードとキーボード
  const kx = w * 0.16;
  const ky = panelH * 0.42;
  cyl(top, dark, 0.04, 0.012, kx + 0.1, panelH * 0.86, 0.004, 'z');
  box(top, dark, 0.012, panelH * 0.86 - ky, 0.012, kx + 0.1, (panelH * 0.86 + ky) / 2, 0.006);
  const kb = tilted(top, kx, ky, 0.012, 0, 0, 0.32);
  box(kb, dark, Math.min(0.44, w * 0.32), 0.15, 0.018, 0, 0, 0);
  box(kb, p.face, Math.min(0.4, w * 0.29), 0.1, 0.01, 0, 0.008, 0.009);
}

/** 座卓: 太い枠に一段落ちた鏡板、裏は短く太い脚。 */
export function tippedLowTable(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h } = def;
  const p = paletteOf(def, mat);
  const t = 0.07;
  const leg = Math.min(0.1, w * 0.085);
  const { top, frame, legs, panelH, legL } = tip(g, def, t, 0.03, 0.006);
  const topH = panelH - h * 0.1;
  const rim = Math.min(w, topH) * 0.12;
  box(top, p.edge, w - rim, topH - rim, t - 0.018, 0, topH / 2, -t / 2 - 0.006);
  box(top, p.face, w - rim * 2 - 0.02, topH - rim * 2 - 0.02, 0.02, 0, topH / 2, -0.016);
  for (const y of [rim / 2, topH - rim / 2]) box(top, p.main, w, rim, t, 0, y, -t / 2);
  for (const x of [-1, 1]) box(top, p.main, rim, topH - rim * 2, t, x * (w / 2 - rim / 2), topH / 2, -t / 2);
  for (const y of [rim, topH - rim]) box(frame, p.edge, w - rim * 2, 0.03, 0.06, 0, y, -t - 0.03);
  tippedLegs(legs, p.leg, leg, w / 2 - 0.03 - leg / 2, 0.03 + leg / 2, topH - leg / 2 - 0.01, t, legL, h * 0.1 + 0.006);
}

interface ChairSize {
  w: number;
  d: number;
  /** 座面の下端まで */
  leg: number;
  /** 座面から背もたれの上端まで */
  back: number;
}

/** 椅子 1 脚。足元の中心が原点で、背もたれは -Z 側。 */
function looseChair(g: GFX.Group, frame: GFX.Material, cloth: GFX.Material, c: ChairSize): void {
  const post = 0.036;
  box(g, cloth, c.w, 0.05, c.d, 0, c.leg + 0.025, 0);
  box(g, cloth, c.w - 0.01, c.back * 0.87, 0.035, 0, c.leg + 0.05 + c.back * 0.565, -c.d / 2 + 0.02);
  for (const x of [-1, 1]) {
    const lx = x * (c.w / 2 - post / 2 - 0.004);
    box(g, frame, post, c.leg, post, lx, c.leg / 2, c.d / 2 - post / 2 - 0.004);
    box(g, frame, post, c.leg + c.back * 0.4, post, lx, (c.leg + c.back * 0.4) / 2, -c.d / 2 + post / 2 + 0.004);
  }
}

/** 椅子の山: 背を敵へ向けた列、その足元に倒した椅子、上に逆さの椅子。 */
export function stackedChairs(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const p = paletteOf(def, mat);
  const n = Math.max(2, Math.min(3, Math.round(w / 0.55)));
  const cell = w / n;
  const cd = d * 0.46;
  const leg = h * 0.38;
  // 奥の列。背もたれが正面の上半分を埋める
  for (let i = 0; i < n; i++) {
    const s = tilted(g, -w / 2 + cell * (i + 0.5), 0, -d * 0.18 + jitter(def, i) * d * 0.015, 0, Math.PI + jitter(def, i + 10) * 0.06);
    looseChair(s, p.leg, i % 2 === 0 ? p.cloth : p.clothDark, { w: cell * 0.9, d: cd, leg, back: h * (0.42 + jitter(def, i + 20) * 0.03) });
  }
  // 手前。仰向けに倒れ、座面の裏と脚が敵を向く
  const m = n - 1;
  const fallen = w / m;
  const fallenLeg = d * 0.4;
  for (let i = 0; i < m; i++) {
    const s = tilted(g, -w / 2 + fallen * (i + 0.5), leg * 0.5 + 0.006, d / 2 - 0.012, -Math.PI / 2, 0, 0);
    looseChair(s, p.leg, i % 2 === 0 ? p.clothDark : p.cloth, { w: Math.min(fallen * 0.9, 0.62), d: leg, leg: fallenLeg, back: d * 0.36 });
  }
  // 上。座面どうしを合わせて逆さに載せる
  const topLeg = h * 0.42;
  const lean = jitter(def, 40) * 0.05;
  const s = tilted(g, (jitter(def, 41) * 0.5) * cell * 0.5, leg + 0.11 + topLeg, -d * 0.24, 0, 0, Math.PI + lean);
  looseChair(s, p.leg, p.cloth, { w: Math.min(cell * 0.95, 0.5), d: cd, leg: topLeg, back: h * 0.3 });
}

/** 横倒しの本棚: 棚板が縦の仕切りになり、崩れた本が横積みで残る。 */
export function toppledShelf(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const p = paletteOf(def, mat);
  const t = 0.035;
  const steel = familyOf(def) === 'steel';
  const books = steel
    ? [p.carton, p.cartonDark, p.cloth, p.tape]
    : [mat('linen', 0x8a3a30), mat('linen', 0x3a5a78), mat('linen', 0xd8caa4), mat('linen', 0x4a6a48)];
  for (const y of [t / 2, h - t / 2]) box(g, p.main, w, t, d, 0, y, 0);
  box(g, p.edge, w - 0.02, h - t * 2, 0.02, 0, h / 2, -d / 2 + 0.02);
  // 左端は本棚の足元（台輪）、右端は天板
  const plinth = w * 0.05;
  box(g, p.edge, plinth, h - t * 2, d - 0.06, -w / 2 + plinth / 2 + 0.006, h / 2, -0.02);
  const x0 = -w / 2 + plinth + 0.006;
  const bays = Math.max(3, Math.round(w / 0.45));
  const bw = (w / 2 - x0 - t) / bays;
  for (let i = 0; i <= bays; i++) box(g, p.main, t, h - t * 2, d - 0.012, x0 + t / 2 + bw * i, h / 2, 0);
  for (let i = 0; i < bays; i++) {
    const cx = x0 + t / 2 + bw * (i + 0.5);
    const room = bw - t - 0.01;
    let y = t;
    for (let k = 0; k < 4; k++) {
      const bh = (h - t * 2) * (0.17 + jitter(def, i * 4 + k) * 0.05);
      const bwk = room * (0.9 + jitter(def, i * 4 + k + 50) * 0.09);
      const bd = d * (0.74 + jitter(def, i * 4 + k + 80) * 0.1);
      box(g, books[(i * 3 + k) % books.length]!, bwk, bh - 0.006, bd, cx + (room - bwk) / 2 * (k % 2 === 0 ? 1 : -1), y + bh / 2, -d / 2 + 0.03 + bd / 2);
      y += bh;
    }
  }
}

/** 立て掛けたマットレス: 縞の布地と縁の玉飾りが正面、裏はベッドのすのこで支える。 */
export function proppedMattress(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const p = paletteOf(def, mat);
  const fam = familyOf(def);
  const tick = mat('linen', fam === 'steel' ? 0xa4ae9c : fam === 'office' ? 0xd2d8de : 0xf0e6d2);
  const stripe = mat('linen', fam === 'steel' ? 0x56665a : 0x5a708e);
  const t = d * 0.46;
  const front = 0.016;
  const a = Math.asin(Math.min(0.3, (d * 0.92 - front - t) / h));
  const len = (h - t * Math.sin(a)) / Math.cos(a) - 0.008;
  const s = tilted(g, 0, t * Math.sin(a) + 0.002, d / 2 - front, -a);
  const mw = w - 0.02;
  box(s, tick, mw - 0.02, len - 0.02, t - 0.01, 0, len / 2, -t / 2);
  const stripes = Math.max(4, Math.round(w / 0.2));
  for (let i = 0; i < stripes; i++) box(s, stripe, mw / stripes * 0.3, len - 0.05, 0.01, -mw / 2 + (mw / stripes) * (i + 0.5), len / 2, -0.001);
  // 縁の玉飾り（表と裏の輪郭）
  for (const z of [-0.012, -t + 0.012]) {
    for (const y of [0.014, len - 0.014]) box(s, p.clothDark, mw, 0.028, 0.026, 0, y, z);
    for (const x of [-1, 1]) box(s, p.clothDark, 0.028, len - 0.05, 0.026, x * (mw / 2 - 0.014), len / 2, z);
  }
  // キルティングの綴じ目
  for (const y of [0.25, 0.5, 0.75]) box(s, p.clothDark, mw - 0.05, 0.014, 0.012, 0, len * y, 0.001);
  // 支えのすのこ
  const z = -d / 2 + 0.018;
  for (const x of [-1, 1]) box(g, p.leg, 0.06, h * 0.8, 0.03, x * w * 0.36, h * 0.4, z);
  for (const y of [0.12, 0.34, 0.56]) box(g, p.main, w * 0.84, 0.09, 0.02, 0, h * y, z + 0.024);
}

/** 押し寄せたソファ: 背を敵へ向け、座面の上に外した座布団を立てて高さを足す。 */
export function shovedSofa(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const p = paletteOf(def, mat);
  // 布は元のソファ（Scenery の sofa）と同じ材質。張り地の色を決めた建物では、WorldBuilder がどちらも同じ色に替える
  const cloth = mat('fabric', 0xffffff);
  const clothDark = mat('fabric', 0x8c8c8c);
  const cushion = mat('linen', 0xd0ccc2);
  const armR = Math.min(0.13, w * 0.07);
  const armH = h * 0.7;
  const inner = w - armR * 4;
  for (const x of [-1, 1]) {
    const ax = x * (w / 2 - armR);
    // 丸い肘掛け。正面からは両端の渦巻きに見える
    box(g, cloth, armR * 1.7, armH - armR - 0.05, d - 0.03, ax, 0.05 + (armH - armR - 0.05) / 2, 0);
    cyl(g, cloth, armR, d - 0.01, ax, armH - armR, 0, 'z');
    cyl(g, clothDark, armR * 0.55, d - 0.002, ax, armH - armR, 0, 'z');
    for (const z of [-1, 1]) box(g, p.edge, 0.06, 0.05, 0.06, ax, 0.025, z * (d / 2 - 0.07));
  }
  const backT = d * 0.24;
  const backH = h * 0.86;
  box(g, clothDark, inner + 0.04, h * 0.36, d - 0.06, 0, 0.05 + h * 0.18, 0);
  // 背の裏張り。中央の縫い目で 2 枚に分かれる
  for (const x of [-1, 1]) box(g, cloth, inner / 2 - 0.008, backH - 0.07, backT, x * inner / 4, 0.07 + (backH - 0.07) / 2, d / 2 - backT / 2 - 0.012);
  box(g, clothDark, inner + 0.03, 0.035, backT + 0.01, 0, backH, d / 2 - backT / 2 - 0.012);
  // 座布団: 1 枚は座面に残り、2 枚は背の内側に立てて縁の上へ出す
  const seatY = 0.05 + h * 0.36;
  const cw = inner * 0.46;
  const ch = h - seatY - 0.03;
  for (const x of [-1, 1]) {
    const c = tilted(g, x * inner * 0.25, seatY + ch / 2, d / 2 - backT - 0.09, 0, 0, jitter(def, x + 1) * 0.03);
    box(c, x < 0 ? cushion : cloth, cw, ch, 0.13, 0, 0, 0);
  }
  const loose = tilted(g, -inner * 0.18, seatY + 0.06, -d * 0.16, 0, jitter(def, 5) * 0.12, 0);
  box(loose, cloth, cw, 0.12, d * 0.46, 0, 0, 0);
}

/** 積んだ段ボール箱: 下に大きい箱、上に小さい箱。ふたの合わせ目に粘着テープ。 */
export function stackedBoxes(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const p = paletteOf(def, mat);
  const label = mat('plaster', 0xe8e4d8);
  let k = 0;
  const carton = (x: number, y: number, bw: number, bh: number, bd: number): void => {
    const i = k++;
    const yaw = jitter(def, i) * 0.05;
    // 回しても箱の外へ出ないだけ、奥行きを詰める
    const fit = bd - Math.abs(Math.sin(yaw)) * bw - 0.012;
    const s = tilted(g, x, y, (d - bd) / 2 * jitter(def, i + 30) * 0.6, 0, yaw);
    const body = i % 3 === 1 ? p.cartonDark : p.carton;
    box(s, body, bw, bh - 0.004, fit, 0, bh / 2, 0);
    // 上面から前後へ折り返す粘着テープ
    box(s, p.tape, 0.06, bh * 0.26, fit + 0.008, 0, bh * 0.87 - 0.002, 0);
    // ふたの影と宛名札
    box(s, p.edge, bw * 0.98, 0.01, fit + 0.004, 0, bh * 0.72, 0);
    box(s, label, bw * 0.26, bh * 0.2, 0.01, bw * 0.28, bh * 0.36, fit / 2);
  };
  const low = h * 0.52;
  const cols = Math.max(2, Math.round(w / 0.7));
  const cell = (w - 0.02) / cols;
  for (let i = 0; i < cols; i++) carton(-w / 2 + 0.01 + cell * (i + 0.5), 0, cell - 0.05, low, d);
  const upper = w - 0.06;
  const split = 0.56 + jitter(def, 60) * 0.05;
  carton(-upper / 2 + (upper * split) / 2, low, upper * split - 0.05, h - low, d * 0.88);
  carton(upper / 2 - (upper * (1 - split)) / 2, low, upper * (1 - split) - 0.05, (h - low) * 0.82, d * 0.8);
}
