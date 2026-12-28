import * as GFX from '../gfx';
import type { BoxDef } from '../core/types';
import { box, cyl, type SceneMat } from './Scenery';

// 大学の什器（講義室・図書室）。ローカル +Z が部屋の内側（正面）、原点は足元の中心。
// Scenery.ts と互いに import するので、ここではモジュール直下で box / cyl を呼ばない。

/** 置き場所（def.x, def.z）から決まる 0 以上の整数。i ごとに別の値になる。 */
function pick(def: BoxDef, i: number): number {
  const seed = Math.imul(Math.round(def.x * 100), 73856093) ^ Math.imul(Math.round(def.z * 100), 19349663);
  return Math.imul(seed ^ Math.imul(i + 1, 83492791), 0x9e3779b1) >>> 16;
}

/** 正面の面内で傾けた板（黒板の線、傾いて立つ本）。 */
function tilted(g: GFX.Group, material: GFX.Material, w: number, h: number, d: number, x: number, y: number, z: number, angle: number): void {
  const mesh = new GFX.Mesh(new GFX.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.z = angle;
  g.add(mesh);
}

/** 講義室の長机と跳ね上げ椅子の列。座る人は +Z を向くので、机が +Z 側、背もたれが -Z 側。 */
export function lectureDeskRow(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const top = mat('wood', 0xe0c090);
  const front = mat('wood', 0x9a6c42);
  const steel = mat('metal', 0x3c424a);
  const seat = mat('wood', 0xc08a54);
  const deskY = h * 0.88;
  const deskD = d * 0.4;
  const seatY = h * 0.5;
  const seatD = d * 0.32;
  box(g, top, w, 0.045, deskD, 0, deskY - 0.022, d / 2 - deskD / 2);
  box(g, front, w * 0.98, deskY * 0.58, 0.025, 0, deskY * 0.66, d / 2 - 0.04);
  const legs = Math.max(2, Math.round(w / 1.8) + 1);
  for (let i = 0; i < legs; i++) {
    const x = -w / 2 + 0.03 + ((w - 0.06) * i) / (legs - 1);
    box(g, steel, 0.05, deskY - 0.045, deskD * 0.7, x, (deskY - 0.045) / 2, d / 2 - deskD / 2);
  }
  box(g, steel, w * 0.98, 0.06, 0.05, 0, seatY - 0.08, -d / 2 + 0.065);
  const seats = Math.max(1, Math.round(w / 0.6));
  const sw = w / seats;
  for (let i = 0; i < seats; i++) {
    const x = -w / 2 + sw * (i + 0.5);
    box(g, steel, 0.05, h * 0.74, 0.05, x, h * 0.37, -d / 2 + 0.065);
    box(g, seat, sw - 0.09, h * 0.3, 0.035, x, h * 0.85, -d / 2 + 0.022);
    // 3 席に 1 席は座面が下りている（どの席かは置き場所で変わる）
    if ((i + pick(def, 0)) % 3 === 1) box(g, seat, sw - 0.11, 0.045, seatD, x, seatY, -d / 2 + 0.09 + seatD / 2);
    else box(g, seat, sw - 0.11, seatD, 0.045, x, seatY + seatD * 0.4, -d / 2 + 0.115);
  }
  // 机に残ったノートやプリント
  const paper = [mat('plaster', 0xf4f1e8), mat('fabric', 0x3a62a0), mat('fabric', 0xa8443a)];
  for (let i = 0; i < seats; i += 2) {
    const x = -w / 2 + sw * (i + 0.5) + ((pick(def, i + 20) % 9) - 4) * 0.015;
    box(g, paper[pick(def, i + 40) % paper.length]!, 0.22, 0.012, Math.min(0.28, deskD * 0.75), x, deskY + 0.006, d / 2 - deskD / 2);
  }
}

/** 壁付けの黒板。脚は無く、下端は床から 0.8m ほど。チョーク受けと書き跡。 */
export function blackboard(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const frame = mat('metal', 0xc4c8cc);
  const slate = mat('plaster', 0x2c5a44);
  const chalk = mat('plaster', 0xf2f2ec);
  const yellow = mat('plaster', 0xf0dc70);
  const pink = mat('plaster', 0xe89aa0);
  const bottom = Math.min(0.8, h * 0.38);
  const bh = h - bottom;
  const back = -d / 2;
  const face = back + 0.05;
  const rim = 0.04;
  box(g, slate, w - rim * 2, bh - rim * 2, 0.05, 0, bottom + bh / 2, back + 0.025);
  for (const y of [bottom + rim / 2, h - rim / 2]) box(g, frame, w, rim, 0.07, 0, y, back + 0.035);
  for (const s of [-1, 1]) box(g, frame, rim, bh - rim * 2, 0.07, s * (w / 2 - rim / 2), bottom + bh / 2, back + 0.035);
  // チョーク受けと、その上のチョーク・黒板消し
  box(g, frame, w * 0.96, 0.025, d, 0, bottom + 0.0125, 0);
  [chalk, yellow, pink].forEach((m, i) => cyl(g, m, 0.012, 0.08, -w * 0.32 + i * 0.12, bottom + 0.037, d / 2 - 0.035, 'x'));
  box(g, mat('fabric', 0x34465a), 0.16, 0.05, Math.min(0.06, d * 0.45), w * 0.3, bottom + 0.05, d / 2 - 0.04);
  // 書き跡: 見出しと下線、左側に数行の板書、右側にグラフ
  const z = face + 0.003;
  box(g, yellow, w * 0.3, 0.05, 0.008, -w * 0.24, h - bh * 0.16, z);
  box(g, yellow, w * 0.34, 0.012, 0.008, -w * 0.24, h - bh * 0.23, z);
  const rows = Math.max(2, Math.min(5, Math.floor(bh / 0.26)));
  for (let r = 0; r < rows; r++) {
    const y = h - bh * 0.35 - (bh * 0.48 * r) / rows;
    let x = -w * 0.43 + (r % 2) * 0.1;
    for (let k = 0; k < 4; k++) {
      const len = w * (0.05 + (pick(def, r * 4 + k) % 6) * 0.01);
      if (x + len > w * 0.06) break;
      box(g, k === 3 ? pink : chalk, len, 0.028, 0.008, x + len / 2, y, z);
      x += len + 0.06;
    }
  }
  const gx = w * 0.16;
  const gy = bottom + bh * 0.22;
  const gw = w * 0.26;
  const gh = bh * 0.55;
  box(g, chalk, gw, 0.016, 0.008, gx + gw / 2, gy, z);
  box(g, chalk, 0.016, gh, 0.008, gx, gy + gh / 2, z);
  const curve = [0.08, 0.2, 0.55, 0.82, 0.9];
  for (let i = 0; i + 1 < curve.length; i++) {
    const dx = gw / (curve.length - 1);
    const dy = (curve[i + 1]! - curve[i]!) * gh;
    tilted(g, pink, Math.hypot(dx, dy), 0.018, 0.008, gx + dx * (i + 0.5), gy + ((curve[i]! + curve[i + 1]!) / 2) * gh, z, Math.atan2(dy, dx));
  }
}

/** 教壇の机とマイク。聴講側が +Z、教員は -Z 側に立つ。 */
export function lecternDesk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xb8824e);
  const dark = mat('wood', 0x6a4428);
  const metal = mat('metal', 0x2e3238);
  const deskY = h * 0.77;
  const over = h - deskY;
  box(g, wood, w, 0.05, d, 0, deskY - 0.025, 0);
  box(g, wood, w * 0.94, deskY - 0.05, 0.04, 0, (deskY - 0.05) / 2, d / 2 - 0.07);
  for (const s of [-1, 1]) box(g, wood, 0.05, deskY - 0.05, d * 0.84, s * (w * 0.47 - 0.025), (deskY - 0.05) / 2, -d * 0.02);
  box(g, wood, w * 0.9, 0.025, d * 0.6, 0, deskY * 0.45, -d * 0.12);
  // 前板の鏡板と校章
  for (const s of [-1, 1]) box(g, dark, w * 0.3, deskY * 0.6, 0.012, s * w * 0.27, deskY * 0.47, d / 2 - 0.044);
  cyl(g, mat('metal', 0xc8a860), Math.min(w * 0.07, deskY * 0.16), 0.014, 0, deskY * 0.56, d / 2 - 0.043, 'z');
  box(g, dark, w * 1.0, 0.07, 0.03, 0, 0.035, d / 2 - 0.05);
  // マイク（台座・支柱・頭）
  const mx = w * 0.18;
  cyl(g, metal, 0.065, 0.025, mx, deskY + 0.012, d * 0.14);
  cyl(g, metal, 0.011, over - 0.06, mx, deskY + (over - 0.06) / 2 + 0.01, d * 0.14);
  cyl(g, metal, 0.032, 0.1, mx, h - 0.035, d * 0.11, 'z');
  // ノートパソコン、講義ノート、水のボトル
  const screenH = Math.min(0.2, over * 0.8);
  box(g, mat('metal', 0x9aa0a8), 0.34, 0.018, 0.23, -w * 0.2, deskY + 0.009, -d * 0.1);
  box(g, mat('metal', 0x9aa0a8), 0.34, screenH, 0.014, -w * 0.2, deskY + 0.018 + screenH / 2, -d * 0.1 + 0.115);
  box(g, mat('glass', 0x6a9ac0), 0.31, screenH - 0.025, 0.008, -w * 0.2, deskY + 0.018 + screenH / 2, -d * 0.1 + 0.104);
  box(g, mat('plaster', 0xf4f1e8), 0.21, 0.012, 0.28, w * 0.04, deskY + 0.006, -d * 0.14);
  cyl(g, mat('glass', 0xa8d8e8, 0.7), 0.033, over * 0.7, w * 0.36, deskY + over * 0.35, -d * 0.1);
}

/** 図書室の両面書架。棚ごとに、色と高さの違う背表紙を詰める。 */
export function libraryStack(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0x8c949c);
  const side = mat('wood', 0xb08a60);
  const covers = [0x8a3028, 0x2c5a80, 0x3e6e3a, 0xc0943c, 0x5a3c6e, 0xd8d0bc].map((c) => mat('fabric', c));
  for (const s of [-1, 1]) {
    box(g, side, 0.045, h, d, s * (w / 2 - 0.03), h / 2, 0);
    // 端の分類表示
    box(g, mat('plaster', 0xf0ece0), 0.008, 0.2, d * 0.5, s * (w / 2 - 0.004), h * 0.72, 0);
  }
  // 当たりは箱全体なので、本の隙間から向こうが見えないように中央に背板を立てる
  box(g, steel, w - 0.08, h - 0.06, 0.02, 0, (h - 0.06) / 2, 0);
  const base = 0.08;
  const levels = Math.max(3, Math.round((h - base) / 0.4));
  const lh = (h - base - 0.03) / levels;
  box(g, steel, w - 0.08, base, d * 0.96, 0, base / 2, 0);
  for (let l = 1; l <= levels; l++) box(g, steel, w - 0.08, 0.025, d * 0.98, 0, base + lh * l, 0);
  const inner = w - 0.12;
  const books = Math.max(4, Math.round(inner / 0.23));
  const slot = inner / books;
  for (let l = 0; l < levels; l++) {
    const y0 = base + lh * l + 0.012;
    for (let k = 0; k < books; k++) {
      // 1 冊（巻のまとまり）を棚の奥行きいっぱいに通し、両面の背表紙を兼ねる
      const n = pick(def, l * 40 + k);
      const bw = slot * (0.6 + (n % 4) * 0.11);
      const bh = (lh - 0.045) * (0.66 + ((n >> 3) % 5) * 0.08);
      const x = -inner / 2 + slot * k + slot / 2;
      const lean = (n >> 6) % 7 === 0 ? 0.12 : 0;
      tilted(g, covers[(k * 2 + l + ((n >> 9) % 2)) % covers.length]!, lean ? bw * 0.6 : bw, bh, d - 0.09, x, y0 + bh / 2 + (lean ? 0.015 : 0), 0, lean);
    }
  }
}

/** 脚つきの掲示板。掲示物を画鋲で留める。 */
export function noticeBoard(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0x6a7078);
  const frame = mat('metal', 0xc4c8cc);
  const cork = mat('fabric', 0xc08c58);
  const ink = mat('metal', 0x30343a);
  const pin = mat('plaster', 0xd83c30);
  // 掲示物の重ね順（+Z 方向）。奥行きが浅くても箱からはみ出さないように縮める
  const front = Math.min(1, d / 0.1);
  const bottom = h * 0.4;
  const bh = h - bottom;
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.025);
    box(g, steel, 0.05, h, 0.04, x, h / 2, 0);
    box(g, steel, 0.05, 0.035, d, x, 0.0175, 0);
  }
  box(g, steel, w - 0.1, 0.035, 0.025, 0, h * 0.18, 0);
  box(g, cork, w - 0.1, bh - 0.04, 0.035, 0, bottom + bh / 2, 0);
  for (const y of [bottom + 0.0175, h - 0.0175]) box(g, frame, w - 0.1, 0.035, 0.055, 0, y, 0);
  // 見出しの帯
  const headH = bh * 0.14;
  box(g, mat('fabric', 0x2c6a4c), w - 0.12, headH, 0.012, 0, h - 0.035 - headH / 2, 0.022 * front);
  box(g, mat('plaster', 0xf2f2ec), w * 0.3, headH * 0.4, 0.008, 0, h - 0.035 - headH / 2, 0.03 * front);
  const sheets = [0xf6f4ec, 0xf0dc70, 0x9cc8e8, 0xf0a8b0, 0xb4dc9c, 0xf6f4ec].map((c) => mat('plaster', c));
  const cols = Math.max(2, Math.round((w - 0.1) / 0.36));
  const cw = (w - 0.14) / cols;
  const rh = (bh - headH - 0.1) / 2;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < cols; c++) {
      const n = pick(def, r * cols + c);
      const pw = cw * (0.66 + (n % 4) * 0.08);
      const ph = rh * (0.68 + ((n >> 3) % 4) * 0.08);
      const x = -(w - 0.14) / 2 + cw * (c + 0.5) + (((n >> 6) % 5) - 2) * 0.008;
      const y = bottom + 0.045 + rh * (r + 0.5);
      box(g, sheets[(n >> 9) % sheets.length]!, pw, ph, 0.008, x, y, 0.022 * front);
      box(g, ink, pw * 0.7, ph * 0.1, 0.008, x, y + ph * 0.22, 0.027 * front);
      box(g, ink, pw * 0.55, ph * 0.05, 0.008, x - pw * 0.08, y - ph * 0.06, 0.027 * front);
      cyl(g, pin, 0.016, 0.016, x, y + ph * 0.42, 0.034 * front, 'z');
    }
  }
}
