import * as GFX from '../gfx';
import type { BoxDef, MapData, RoomDef } from '../core/types';
import { box, cyl, type SceneMat } from './Scenery';

/**
 * 従業員ゾーン（zone === 'staff'）の設備の飾り。天井際の配管とケーブル棚、壁の下の警告の帯、非常灯、配電箱。
 * 見た目だけで当たりは持たない。建物を問わず、部屋の zone だけを見る。
 */

/** 配管・ケーブル棚のいちばん低い所の、床からの高さの下限 */
const MIN_CLEARANCE = 2.2;
const WALL_INSET = 0.11;
const BAND_H = 0.12;
const BAND_STEP = 0.3;

/** 部屋の内壁のうち、壁の箱が実際にある区間。扉や開口の所は切れている */
interface Face {
  /** 区間が伸びる軸 */
  axis: 'x' | 'z';
  /** 壁の表面の座標（軸に直交する側） */
  c: number;
  /** 部屋の内側へ向く符号 */
  into: 1 | -1;
  lo: number;
  hi: number;
}

function wallFaces(walls: readonly BoxDef[], room: RoomDef): Face[] {
  const floorY = room.floorY ?? 0;
  const faces: Face[] = [];
  for (const w of walls) {
    if (Math.abs((w.y ?? 0) - floorY) > 0.05 || w.height < 0.5) continue;
    const axis: 'x' | 'z' = w.width >= w.depth ? 'x' : 'z';
    const cross = axis === 'x' ? w.z : w.x;
    const thick = axis === 'x' ? w.depth : w.width;
    const along = axis === 'x' ? w.x : w.z;
    const len = axis === 'x' ? w.width : w.depth;
    const mid = axis === 'x' ? room.z : room.x;
    const half = (axis === 'x' ? room.depth : room.width) / 2;
    const roomAlong = axis === 'x' ? room.x : room.z;
    const roomHalf = (axis === 'x' ? room.width : room.depth) / 2;
    if (Math.abs(Math.abs(cross - mid) - half) > 0.15) continue;
    const lo = Math.max(along - len / 2, roomAlong - roomHalf + WALL_INSET);
    const hi = Math.min(along + len / 2, roomAlong + roomHalf - WALL_INSET);
    if (hi - lo < 0.2) continue;
    const into = cross < mid ? 1 : -1;
    faces.push({ axis, c: cross + (into * thick) / 2, into, lo, hi });
  }
  return faces;
}

export function addStaffFixtures(root: GFX.Object3D, map: MapData, mat: SceneMat, keep: (m: GFX.Material) => void): void {
  const rooms = map.rooms.filter((r) => r.zone === 'staff' && !r.outdoor && !r.id.includes('stair'));
  if (rooms.length === 0) return;
  const group = new GFX.Group();
  group.name = 'staff-fixtures';

  const pipes = [mat('metal', 0xc4ced6), mat('plaster', 0xb84a32), mat('plaster', 0x3a78a0)];
  const steel = mat('metal', 0x9aa4ac);
  const cable = mat('plaster', 0x24262a);
  const yellow = mat('plaster', 0xe0b020);
  const black = mat('plaster', 0x222224);
  const cabinet = mat('metal', 0xb8c0b4);
  const green = new GFX.MeshBasicMaterial({ color: 0x58f090 });
  const amber = new GFX.MeshBasicMaterial({ color: 0xff8a40 });
  keep(green);
  keep(amber);

  for (const room of rooms) {
    const floorY = room.floorY ?? 0;
    const ceilY = room.ceilingY ?? floorY + (map.storyHeight ?? map.ceilingHeight);
    const axis: 'x' | 'z' = room.width >= room.depth ? 'x' : 'z';
    const len = (axis === 'x' ? room.width : room.depth) - WALL_INSET * 2 - 0.1;
    const halfCross = (axis === 'x' ? room.depth : room.width) / 2 - WALL_INSET;

    /** 長手方向の位置 a・直交方向の位置 c を世界座標の箱にする */
    const along = (m: GFX.Material, a: number, c: number, y: number, la: number, h: number, lc: number): void => {
      if (axis === 'x') box(group, m, la, h, lc, room.x + a, y, room.z + c);
      else box(group, m, lc, h, la, room.x + c, y, room.z + a);
    };

    if (ceilY - 0.45 - floorY >= MIN_CLEARANCE && len > 1) {
      // 配管 3 本（片側の壁沿い）
      const radii = [0.085, 0.055, 0.045];
      const offsets = [0.11, 0.27, 0.39];
      radii.forEach((r, i) => {
        const c = -halfCross + offsets[i]!;
        const y = ceilY - 0.2 - (i === 0 ? 0.02 : 0);
        cyl(group, pipes[i]!, r, len, axis === 'x' ? room.x : room.x + c, y, axis === 'x' ? room.z + c : room.z, axis);
        for (let a = -len / 2 + 0.5; a <= len / 2 - 0.3; a += 1.7) along(steel, a + i * 0.06, c, y, 0.07, r * 2.5, r * 2.5);
      });
      // ケーブル棚（反対側の壁沿い）: 2 本の縁と横桟、上に束ねたケーブル
      const tc = halfCross - 0.2;
      const ty = ceilY - 0.34;
      for (const s of [-1, 1]) along(steel, 0, tc + s * 0.16, ty, len, 0.07, 0.025);
      for (let a = -len / 2 + 0.2; a <= len / 2 - 0.1; a += 0.4) along(steel, a, tc, ty - 0.025, 0.05, 0.015, 0.32);
      for (const [dc, th] of [[-0.08, 0.05], [0, 0.035], [0.07, 0.045]] as const) along(cable, 0, tc + dc, ty, len, th, th);
      for (let a = -len / 2 + 0.6; a <= len / 2 - 0.3; a += 1.7) along(steel, a, tc + 0.17, (ty + ceilY) / 2, 0.03, ceilY - ty, 0.02);
    }

    const faces = wallFaces(map.walls, room);
    const onFace = (f: Face, m: GFX.Material, a: number, y: number, la: number, h: number, depth: number): void => {
      const c = f.c + (f.into * depth) / 2;
      if (f.axis === 'x') box(group, m, la, h, depth, a, y, c);
      else box(group, m, depth, h, la, c, y, a);
    };

    // 警告の帯（黄と黒を交互に）
    for (const f of faces) {
      for (let a = f.lo, i = 0; a < f.hi - 0.02; a += BAND_STEP, i++) {
        const l = Math.min(BAND_STEP, f.hi - a);
        onFace(f, i % 2 === 0 ? yellow : black, a + l / 2, floorY + 0.1, l, BAND_H, 0.008);
      }
    }

    // 非常灯と配電箱。長い壁から順に、家具に隠れない所へ
    const free = faces
      .filter((f) => f.hi - f.lo >= 1.2)
      .sort((p, q) => q.hi - q.lo - (p.hi - p.lo))
      .filter((f) => {
        const a = (f.lo + f.hi) / 2;
        const x = f.axis === 'x' ? a : f.c;
        const z = f.axis === 'x' ? f.c : a;
        return !map.covers.some(
          (b) => Math.abs((b.y ?? 0) - floorY) < 1 && Math.abs(b.x - x) < b.width / 2 + 0.45 && Math.abs(b.z - z) < b.depth / 2 + 0.45,
        );
      });
    const lampFace = free[0];
    if (lampFace) {
      const a = (lampFace.lo + lampFace.hi) / 2;
      onFace(lampFace, cabinet, a, floorY + 2.36, 0.46, 0.14, 0.07);
      for (const s of [-1, 1]) onFace(lampFace, s < 0 ? green : amber, a + s * 0.11, floorY + 2.36, 0.15, 0.08, 0.09);
    }
    const boxFace = free[1];
    if (boxFace) {
      const a = (boxFace.lo + boxFace.hi) / 2;
      onFace(boxFace, cabinet, a, floorY + 1.45, 0.6, 0.75, 0.09);
      onFace(boxFace, black, a, floorY + 1.62, 0.34, 0.1, 0.096);
      onFace(boxFace, yellow, a, floorY + 1.3, 0.2, 0.12, 0.096);
      onFace(boxFace, steel, a, (floorY + 1.82 + ceilY) / 2, 0.05, ceilY - floorY - 1.82, 0.04);
    }
  }

  group.traverse((obj) => {
    obj.castShadow = false;
    obj.receiveShadow = true;
    obj.userData.noShadow = true;
  });
  root.add(group);
}
