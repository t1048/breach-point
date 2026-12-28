import * as GFX from '../gfx';
import type { BoxDef, MapData, RoomDef, StairDef } from '../core/types';
import type { TextureLibrary } from './Materials';
import { box, cyl, type SceneMat } from './Scenery';

/**
 * 従業員ゾーン（zone === 'staff'）の設備の飾り。天井際の配管とケーブル棚、壁の下の警告の帯、非常灯、配電箱。
 * 見た目だけで当たりは持たない。建物を問わず、部屋の zone だけを見る。
 */

/** 配管・ケーブル棚のいちばん低い所の、床からの高さの下限 */
const MIN_CLEARANCE = 2.2;
const WALL_INSET = 0.11;
const BAND_H = 0.12;
/** 警告の帯の縞 1 組の長さ */
const BAND_REPEAT = 0.6;
/** 天井の開口の縁から配管・棚を離す幅 */
const HOLE_MARGIN = 0.1;

interface Area {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** この高さの天井を貫く階段（屋上階段など）の平面の範囲。ここには天井が無い */
function ceilingHoles(stairs: readonly StairDef[], ceilY: number): Area[] {
  const holes: Area[] = [];
  for (const s of stairs) {
    const low = s.y ?? 0;
    if (low > ceilY - 0.3 || low + s.steps * s.rise < ceilY - 0.05) continue;
    const yaw = (s.yaw * Math.PI) / 180;
    const c = Math.abs(Math.cos(yaw));
    const sn = Math.abs(Math.sin(yaw));
    const run = s.steps * s.run;
    const hx = (s.width * c + run * sn) / 2;
    const hz = (s.width * sn + run * c) / 2;
    holes.push({ x0: s.x - hx, z0: s.z - hz, x1: s.x + hx, z1: s.z + hz });
  }
  return holes;
}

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
  /** 壁の箱の高さ。窓の下の腰壁は低い */
  height: number;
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
    faces.push({ axis, c: cross + (into * thick) / 2, into, lo, hi, height: w.height });
  }
  return faces;
}

export function addStaffFixtures(
  root: GFX.Object3D,
  map: MapData,
  textures: TextureLibrary,
  mat: SceneMat,
  keep: (m: GFX.Material) => void,
): void {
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
  const stripeMap = textures.getDecal('wall_stripe') as GFX.CanvasTexture | undefined;
  const stripe = new GFX.MeshStandardMaterial({ ...(stripeMap ? { map: stripeMap } : {}), color: 0xffffff, roughness: 0.85, metalness: 0 });
  keep(stripe);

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

    const holes = ceilingHoles(map.stairs, ceilY);
    /** 直交方向の帯 [c0, c1] で、天井の開口を避けた長手方向の区間 */
    const spans = (c0: number, c1: number): [number, number][] => {
      let out: [number, number][] = [[-len / 2, len / 2]];
      for (const h of holes) {
        const cross0 = axis === 'x' ? h.z0 - room.z : h.x0 - room.x;
        const cross1 = axis === 'x' ? h.z1 - room.z : h.x1 - room.x;
        if (cross1 + HOLE_MARGIN <= c0 || cross0 - HOLE_MARGIN >= c1) continue;
        const lo = (axis === 'x' ? h.x0 - room.x : h.z0 - room.z) - HOLE_MARGIN;
        const hi = (axis === 'x' ? h.x1 - room.x : h.z1 - room.z) + HOLE_MARGIN;
        out = out.flatMap(([p, q]): [number, number][] => {
          if (hi <= p || lo >= q) return [[p, q]];
          const rest: [number, number][] = [];
          if (lo > p) rest.push([p, lo]);
          if (hi < q) rest.push([hi, q]);
          return rest;
        });
      }
      return out.filter(([p, q]) => q - p > 0.3);
    };

    if (ceilY - 0.45 - floorY >= MIN_CLEARANCE && len > 1) {
      // 配管 3 本（片側の壁沿い）
      const radii = [0.085, 0.055, 0.045];
      const offsets = [0.11, 0.27, 0.39];
      for (const [p, q] of spans(-halfCross, -halfCross + 0.45)) {
        const mid = (p + q) / 2;
        radii.forEach((r, i) => {
          const c = -halfCross + offsets[i]!;
          const y = ceilY - 0.2 - (i === 0 ? 0.02 : 0);
          cyl(group, pipes[i]!, r, q - p, axis === 'x' ? room.x + mid : room.x + c, y, axis === 'x' ? room.z + c : room.z + mid, axis);
          for (let a = p + 0.5; a <= q - 0.3; a += 1.7) along(steel, a + i * 0.06, c, y, 0.07, r * 2.5, r * 2.5);
        });
      }
      // ケーブル棚（反対側の壁沿い）: 2 本の縁と横桟、上に束ねたケーブル
      const tc = halfCross - 0.2;
      const ty = ceilY - 0.34;
      for (const [p, q] of spans(halfCross - 0.4, halfCross)) {
        const mid = (p + q) / 2;
        for (const s of [-1, 1]) along(steel, mid, tc + s * 0.16, ty, q - p, 0.07, 0.025);
        for (let a = p + 0.2; a <= q - 0.1; a += 0.4) along(steel, a, tc, ty - 0.025, 0.05, 0.015, 0.32);
        for (const [dc, th] of [[-0.08, 0.05], [0, 0.035], [0.07, 0.045]] as const) along(cable, mid, tc + dc, ty, q - p, th, th);
        for (let a = p + 0.6; a <= q - 0.3; a += 1.7) along(steel, a, tc + 0.17, (ty + ceilY) / 2, 0.03, ceilY - ty, 0.02);
      }
    }

    const faces = wallFaces(map.walls, room);
    const onFace = (f: Face, m: GFX.Material, a: number, y: number, la: number, h: number, depth: number): void => {
      const c = f.c + (f.into * depth) / 2;
      if (f.axis === 'x') box(group, m, la, h, depth, a, y, c);
      else box(group, m, depth, h, la, c, y, a);
    };

    // 警告の帯は壁 1 区間につき板 1 枚。縞はテクスチャを繰り返す
    for (const f of faces) {
      const length = f.hi - f.lo;
      const geo = new GFX.PlaneGeometry(length, BAND_H);
      const uv = geo.getAttribute('uv')!;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (length / BAND_REPEAT));
      const plate = new GFX.Mesh(geo, stripe);
      const a = (f.lo + f.hi) / 2;
      const c = f.c + f.into * 0.006;
      if (f.axis === 'x') {
        plate.position.set(a, floorY + 0.1, c);
        plate.rotation.y = f.into > 0 ? 0 : Math.PI;
      } else {
        plate.position.set(c, floorY + 0.1, a);
        plate.rotation.y = f.into > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      group.add(plate);
    }

    // 非常灯と配電箱。長い壁から順に、家具に隠れない所へ
    const free = faces
      .filter((f) => f.hi - f.lo >= 1.2 && f.height > MIN_CLEARANCE)
      .sort((p, q) => q.hi - q.lo - (p.hi - p.lo))
      .filter((f) => {
        const a = (f.lo + f.hi) / 2;
        const x = f.axis === 'x' ? a : f.c;
        const z = f.axis === 'x' ? f.c : a;
        if (holes.some((h) => x > h.x0 - 0.4 && x < h.x1 + 0.4 && z > h.z0 - 0.4 && z < h.z1 + 0.4)) return false;
        return !map.covers.some((b) => {
          // 向きを付けた家具は、横向きだと幅と奥行きが入れ替わる
          const turned = Math.abs(Math.sin(((b.yaw ?? 0) * Math.PI) / 180)) > 0.5;
          const bw = turned ? b.depth : b.width;
          const bd = turned ? b.width : b.depth;
          return Math.abs((b.y ?? 0) - floorY) < 1 && Math.abs(b.x - x) < bw / 2 + 0.45 && Math.abs(b.z - z) < bd / 2 + 0.45;
        });
      });
    const lampFace = free[0];
    if (lampFace) {
      const a = (lampFace.lo + lampFace.hi) / 2;
      // 天井の低い所では、ケーブル棚の下に下げる
      const y = Math.min(floorY + 2.36, ceilY - 0.49);
      onFace(lampFace, cabinet, a, y, 0.46, 0.14, 0.07);
      for (const s of [-1, 1]) onFace(lampFace, s < 0 ? green : amber, a + s * 0.11, y, 0.15, 0.08, 0.09);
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
