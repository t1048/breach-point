import type {
  BoxDef,
  DoorDef,
  EntryPointDef,
  EntryPointKind,
  MapData,
  PlayerSpawn,
  RoomDef,
  SiegeEntryConfig,
  StagingVehicleDef,
  StagingVehicleKind,
  StairDef,
} from '../core/types';
import { SHIP_MOTIF_IDS } from '../core/types';
import { Rng } from './generator/Rng';
import { subtractRects, type Rect } from './generator/Layout';
import { frontSideOf } from './frontSide';

/**
 * SWAT の待機エリアと突入口（玄関・裏口・ヘリで屋上／甲板）。
 *
 * - 敷地の外周に apronDepth の待機エリア（地面スラブ）を足し、map.floor を広げる。
 *   AI の経路探索・ミニマップ・規制線は map.floor を基準にしているので、待機エリアもそのまま歩ける。
 * - 突入口ごとに装甲車とパトカーを建物側へ置き、隊員はその裏に 2 列で並ぶ（窓から撃たれない）。
 * - ときどき屋上階（屋上の床・縁の手すり・最上階から屋上へ上がる階段）を生成し、ヘリ降下の突入口にする。
 *   屋上階が無くても 2F のルーフテラスがあればそこを降下点に流用する。
 * - 船は屋上の代わりに甲板へ降りる。豪華客船は前部甲板に波よけの列を足し、その陰に降りる。
 *
 * 乱数はマップのシードから作る（Math.random を消費しない）。生成器の出力（間取り・人物）は変えない。
 */

/** 装甲車・パトカーの当たり寸法（長さ × 幅 × 高さ）。見た目（SiegePerimeter）と揃える */
export const VEHICLE_DIMS: Record<StagingVehicleKind, { length: number; width: number; height: number }> = {
  armored_truck: { length: 8.3, width: 2.6, height: 2.75 },
  police_car: { length: 4.7, width: 1.95, height: 1.6 },
};

/** 隊員の待機位置: 車体の裏側の面から何 m 離れて立つか（1 列目・2 列目） */
const ROW_BEHIND = [0.6, 1.45];
/** 車体に沿った待機位置の間隔と、隊員どうしの最小間隔 */
const SLOT_STEP = 0.8;
const SLOT_SEP = 0.75;
/** 当たり箱の輪切りの長さ（回った車体を軸平行の箱の並びで近似する） */
const VEHICLE_SLICE = 0.6;
/** 待機位置が揃わないときに車両の置き方を引き直す回数 */
const LAYOUT_TRIES = 8;
const MIN_HIDDEN_SLOTS = 8;
/** 屋上の縁の手すり・階段口の柵の高さ */
const PARAPET_H = 1.05;
const PARAPET_T = 0.22;
const RAIL_T = 0.08;
/** 屋上へ上がる階段（急勾配の点検用階段） */
const ROOF_STAIR = { targetRise: 0.205, run: 0.245, width: 1.1, landing: 0.9, wallInset: 0.2, exitDepth: 1.0, sideClear: 1.7, escape: 0.7 };
const NO_ROOF_MOTIFS = new Set<string>(['air_force_one', ...SHIP_MOTIF_IDS]);
const QUAY_APRON_RAIL_MOTIFS = new Set<string>(['ferry', 'cruise_liner']);
const QUAY_RAIL_T = 0.12;
const MIN_ROOF_AREA = 30;

interface Side {
  /** 外向き法線（軸平行） */
  nx: number;
  nz: number;
  /** 敷地中心から元の縁まで */
  half: number;
  /** 元の縁の長さの半分 */
  span: number;
}

interface ExteriorDoor {
  door: DoorDef;
  side: Side;
  /** 辺に沿った座標 */
  along: number;
}

export interface RoofInfo {
  y: number;
  rects: Rect[];
  /** 階段穴（屋上の床に開いた口） */
  hole: Rect;
  /** 階段を上がりきった先の屋上の点 */
  exit: { x: number; z: number };
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

function rectOfRoom(r: RoomDef): Rect {
  return { x0: r.x - r.width / 2, z0: r.z - r.depth / 2, x1: r.x + r.width / 2, z1: r.z + r.depth / 2 };
}

function boxOfRect(rc: Rect, y: number, height: number, material?: string): BoxDef {
  const b: BoxDef = { x: r3((rc.x0 + rc.x1) / 2), z: r3((rc.z0 + rc.z1) / 2), width: r3(rc.x1 - rc.x0), depth: r3(rc.z1 - rc.z0), y: r3(y), height: r3(height) };
  if (material) b.material = material;
  return b;
}

/** 軸平行の外接矩形（yaw 付きの箱も外接で近似） */
function boxRect(b: BoxDef): Rect {
  const yaw = ((b.yaw ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hw = (b.width * c + b.depth * s) / 2;
  const hd = (b.width * s + b.depth * c) / 2;
  return { x0: b.x - hw, z0: b.z - hd, x1: b.x + hw, z1: b.z + hd };
}

function overlaps(a: Rect, b: Rect, pad = 0): boolean {
  return a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad;
}

function inRect(rc: Rect, x: number, z: number, pad = 0): boolean {
  return x >= rc.x0 + pad && x <= rc.x1 - pad && z >= rc.z0 + pad && z <= rc.z1 - pad;
}

function distToRect(rc: Rect, x: number, z: number): number {
  const dx = Math.max(rc.x0 - x, 0, x - rc.x1);
  const dz = Math.max(rc.z0 - z, 0, z - rc.z1);
  return Math.hypot(dx, dz);
}

function roomCeilY(map: MapData, room: RoomDef): number {
  const floorY = room.floorY ?? 0;
  const fallback = map.ceilingHeight > floorY + 0.5 ? map.ceilingHeight : floorY + (map.storyHeight ?? map.ceilingHeight);
  return room.ceilingY ?? fallback;
}

function indoorAt(rooms: readonly RoomDef[], x: number, z: number, y: number): boolean {
  return rooms.some((r) => !r.outdoor && Math.abs((r.floorY ?? 0) - y) < 0.75 && inRect(rectOfRoom(r), x, z));
}

/** 時計回り方位（PlayerSpawn.yaw の規約: 正面 = (sin, -cos)）で (dx, dz) を向く角度（度） */
function spawnYawToward(dx: number, dz: number): number {
  return r3((Math.atan2(dx, -dz) * 180) / Math.PI);
}

function sidesOf(map: MapData): Side[] {
  const hx = map.floor.width / 2;
  const hz = map.floor.depth / 2;
  return [
    { nx: -1, nz: 0, half: hx, span: hz },
    { nx: 1, nz: 0, half: hx, span: hz },
    { nx: 0, nz: -1, half: hz, span: hx },
    { nx: 0, nz: 1, half: hz, span: hx },
  ];
}

/** 外向き out（元の縁から）・辺沿い along の世界座標。辺沿いの向き t = (-nz, nx) */
function place(side: Side, out: number, along: number): { x: number; z: number } {
  return { x: side.nx * (side.half + out) - side.nz * along, z: side.nz * (side.half + out) + side.nx * along };
}

function alongOf(side: Side, x: number, z: number): number {
  return -side.nz * x + side.nx * z;
}

function sideKey(s: Side): string {
  return `${s.nx},${s.nz}`;
}

/** 線分 (x0,z0)-(x1,z1) が箱（腰より上の高さ帯）を横切るか */
function segmentBlocked(boxes: readonly BoxDef[], x0: number, z0: number, x1: number, z1: number, y: number): boolean {
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.25));
  for (const b of boxes) {
    const by = b.y ?? 0;
    if (by > y + 1.6 || by + b.height < y + 0.5) continue;
    const rc = boxRect(b);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (inRect(rc, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 0.05)) return true;
    }
  }
  return false;
}

/** 地上の外周ドア（片側が屋内・反対側が屋外で、屋外側から敷地の縁まで壁に遮られない） */
function exteriorGroundDoors(map: MapData, sides: readonly Side[]): ExteriorDoor[] {
  const out: ExteriorDoor[] = [];
  for (const door of map.doors) {
    const y = door.y ?? 0;
    if (Math.abs(y) > 0.3) continue;
    const yawN = ((door.yaw % 180) + 180) % 180;
    let ax: number;
    let az: number;
    if (Math.abs(yawN) < 1 || Math.abs(yawN - 180) < 1) {
      ax = 0;
      az = 1;
    } else if (Math.abs(yawN - 90) < 1) {
      ax = 1;
      az = 0;
    } else continue;
    const aIn = indoorAt(map.rooms, door.x + ax * 0.8, door.z + az * 0.8, y);
    const bIn = indoorAt(map.rooms, door.x - ax * 0.8, door.z - az * 0.8, y);
    if (aIn === bIn) continue;
    const nx = aIn ? -ax : ax;
    const nz = aIn ? -az : az;
    const side = sides.find((s) => s.nx === nx && s.nz === nz);
    if (!side) continue;
    // 屋外側から敷地の縁までまっすぐ出られる（中庭に面したドアは除く）
    const sx = door.x + nx * 0.6;
    const sz = door.z + nz * 0.6;
    const edgeDist = side.half - (sx * nx + sz * nz);
    if (edgeDist < 0) continue;
    if (segmentBlocked(map.walls, sx, sz, sx + nx * edgeDist, sz + nz * edgeDist, y)) continue;
    out.push({ door, side, along: alongOf(side, door.x, door.z) });
  }
  return out;
}

/** 車両を置く辺のローカル座標: u = 辺沿い、v = 元の縁から外向き。phi は辺に平行な向きからの回転（v 側が正） */
interface LocalVehicle {
  kind: StagingVehicleKind;
  u: number;
  v: number;
  phi: number;
  flip: boolean;
}

/** 回った車体の、辺沿い (eu) と外向き (ev) の半幅 */
function extentsOf(kind: StagingVehicleKind, phi: number): { eu: number; ev: number } {
  const d = VEHICLE_DIMS[kind];
  const c = Math.abs(Math.cos(phi));
  const s = Math.abs(Math.sin(phi));
  return { eu: (d.length * c + d.width * s) / 2, ev: (d.length * s + d.width * c) / 2 };
}

function toVehicleDef(side: Side, lv: LocalVehicle): StagingVehicleDef {
  const d = VEHICLE_DIMS[lv.kind];
  const p = place(side, lv.v, lv.u);
  const c = Math.cos(lv.phi);
  const s = Math.sin(lv.phi);
  const dx = c * -side.nz + s * side.nx;
  const dz = c * side.nx + s * side.nz;
  let rot = (Math.atan2(-dz, dx) * 180) / Math.PI + (lv.flip ? 180 : 0);
  if (rot > 180) rot -= 360;
  return { kind: lv.kind, x: r3(p.x), z: r3(p.z), rotY: r3(rot), length: d.length, width: d.width, height: d.height };
}

/** 2 つの箱の水平方向の隙間（重なっていれば 0） */
function boxGap(a: BoxDef, b: BoxDef): number {
  const gx = Math.max(0, Math.abs(a.x - b.x) - (a.width + b.width) / 2);
  const gz = Math.max(0, Math.abs(a.z - b.z) - (a.depth + b.depth) / 2);
  return Math.hypot(gx, gz);
}

function setGap(a: readonly BoxDef[], b: readonly BoxDef[]): number {
  let best = Infinity;
  for (const x of a) for (const y of b) best = Math.min(best, boxGap(x, y));
  return best;
}

/** 線分 p→q が箱（y は底面）を通るか */
function segmentHitsBox(p: Vec3, q: Vec3, b: BoxDef): boolean {
  const by = b.y ?? 0;
  const lo = [b.x - b.width / 2, by, b.z - b.depth / 2];
  const hi = [b.x + b.width / 2, by + b.height, b.z + b.depth / 2];
  const ps = [p.x, p.y, p.z];
  const qs = [q.x, q.y, q.z];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = qs[i]! - ps[i]!;
    if (Math.abs(d) < 1e-9) {
      if (ps[i]! < lo[i]! || ps[i]! > hi[i]!) return false;
      continue;
    }
    let ta = (lo[i]! - ps[i]!) / d;
    let tb = (hi[i]! - ps[i]!) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 外窓の室内側の目線（窓の中心付近から 0.5m 室内）と、窓の外向き法線 */
interface WindowEye extends Vec3 {
  wx: number;
  wz: number;
  nx: number;
  nz: number;
}

function windowEyes(map: MapData): WindowEye[] {
  const out: WindowEye[] = [];
  for (const w of map.windows) {
    if (w.interior) continue;
    const y0 = w.y ?? 0;
    const ax = Math.abs((((w.yaw % 180) + 180) % 180) - 90) < 1 ? 1 : 0;
    const az = 1 - ax;
    for (const s of [1, -1]) {
      const x = w.x + ax * 0.5 * s;
      const z = w.z + az * 0.5 * s;
      if (!indoorAt(map.rooms, x, z, y0) || indoorAt(map.rooms, w.x - ax * 0.5 * s, w.z - az * 0.5 * s, y0)) continue;
      for (const along of [-0.35, 0, 0.35]) {
        out.push({
          x: x + az * along * w.width,
          y: y0 + Math.min(1.6, w.sill + w.height * 0.6),
          z: z + ax * along * w.width,
          wx: w.x,
          wz: w.z,
          nx: -ax * s,
          nz: -az * s,
        });
      }
    }
  }
  return out;
}

/** 頭の高さ（立ち）の点が、どの外窓からも車両に遮られて見えないか（建物自身の壁は遮蔽に数えない＝控えめ） */
function hiddenFromWindows(head: Vec3, eyes: readonly WindowEye[], cover: readonly BoxDef[]): boolean {
  for (const e of eyes) {
    // 窓の外側の半空間だけが窓から見える
    if ((head.x - e.wx) * e.nx + (head.z - e.wz) * e.nz < 0.3) continue;
    if (!cover.some((b) => segmentHitsBox(e, head, b))) return false;
  }
  return true;
}

interface GroundStaging {
  vehicles: StagingVehicleDef[];
  spawn: PlayerSpawn;
  slots: { x: number; y: number; z: number }[];
}

interface StagingCtx {
  apron: number;
  cfg: SiegeEntryConfig;
  rng: Rng;
  eyes: readonly WindowEye[];
  /** 既に置いた車両（別の突入口のもの） */
  others: readonly StagingVehicleDef[];
  /** 敷地内の壁・遮蔽物（待機位置が重ならないように） */
  obstacles: readonly BoxDef[];
}

/** 装甲車と両脇のパトカーを、駆けつけて止めたままの雑な向きで置く。車両の間は人が通れるだけ空ける */
function layoutVehicles(side: Side, along: number, ctx: StagingCtx): LocalVehicle[] | null {
  const { rng, cfg } = ctx;
  const reach = side.span + ctx.apron;
  const deg = Math.PI / 180;
  const otherBoxes = ctx.others.flatMap(vehicleBoxes);
  const clearOfOthers = (lv: LocalVehicle): boolean => otherBoxes.length === 0 || setGap(vehicleBoxes(toVehicleDef(side, lv)), otherBoxes) >= cfg.vehicleGap.min;

  const tPhi = rng.range(-1, 1) * cfg.truckYawJitter * deg;
  const te = extentsOf('armored_truck', tPhi);
  const tMax = reach - te.eu - 0.4;
  if (tMax < 0) return null;
  const truck: LocalVehicle = {
    kind: 'armored_truck',
    u: Math.max(-tMax, Math.min(tMax, along + rng.range(-0.9, 0.9))),
    v: rng.range(0.5, 1.2) + te.ev,
    phi: tPhi,
    flip: rng.chance(0.5),
  };
  if (!clearOfOthers(truck)) return null;
  const out: LocalVehicle[] = [truck];
  const truckBoxes = vehicleBoxes(toVehicleDef(side, truck));
  const order = rng.chance(0.5) ? [-1, 1] : [1, -1];
  for (const s of order) {
    const phi = rng.range(-1, 1) * cfg.carYawJitter * deg;
    const ce = extentsOf('police_car', phi);
    const gap = rng.range(cfg.vehicleGap.min, cfg.vehicleGap.max);
    const car: LocalVehicle = { kind: 'police_car', u: truck.u + s * (te.eu + ce.eu + gap), v: rng.range(0.4, 1.5) + ce.ev, phi, flip: rng.chance(0.5) };
    // 当たり箱（輪切り）どうしの隙間が通路の幅になるまで離す
    for (let i = 0; i < 40 && setGap(vehicleBoxes(toVehicleDef(side, car)), truckBoxes) < gap; i++) car.u += s * 0.15;
    if (Math.abs(car.u) + ce.eu > reach - 0.3) continue;
    if (!clearOfOthers(car)) continue;
    out.push(car);
  }
  return out;
}

/** 車体の裏（建物と反対側）に沿って、窓から見えない待機位置を拾う */
function stagingSlots(side: Side, lvs: readonly LocalVehicle[], defs: readonly StagingVehicleDef[], ctx: StagingCtx): { x: number; y: number; z: number }[] {
  const reach = side.span + ctx.apron;
  const cover = [...ctx.others, ...defs].flatMap(vehicleBoxes);
  const solids = ctx.obstacles.filter((b) => (b.y ?? 0) < 1.8);
  const cands: { x: number; z: number; key: number }[] = [];
  const truck = lvs[0]!;
  const td = VEHICLE_DIMS[truck.kind];
  const anchor = place(side, truck.v + Math.cos(truck.phi) * (td.width / 2 + ROW_BEHIND[0]!), truck.u - Math.sin(truck.phi) * (td.width / 2 + ROW_BEHIND[0]!));
  for (const lv of lvs) {
    const d = VEHICLE_DIMS[lv.kind];
    const au = Math.cos(lv.phi);
    const av = Math.sin(lv.phi);
    for (let t = -d.length / 2 + 0.45; t <= d.length / 2 - 0.45 + 1e-6; t += SLOT_STEP) {
      for (const row of ROW_BEHIND) {
        const off = d.width / 2 + row;
        const u = lv.u + au * t - av * off;
        const v = lv.v + av * t + au * off;
        if (v < 0.3 || v > ctx.apron - 0.6 || Math.abs(u) > reach - 0.6) continue;
        const p = place(side, v, u);
        const probe: BoxDef = { x: p.x, z: p.z, width: 0, depth: 0, height: 1.8 };
        if (cover.some((b) => boxGap(b, probe) < 0.42)) continue;
        if (solids.some((b) => distToRect(boxRect(b), p.x, p.z) < 0.42)) continue;
        if (!hiddenFromWindows({ x: p.x, y: 1.55, z: p.z }, ctx.eyes, cover)) continue;
        cands.push({ x: p.x, z: p.z, key: Math.hypot(p.x - anchor.x, p.z - anchor.z) });
      }
    }
  }
  cands.sort((a, b) => a.key - b.key);
  const slots: { x: number; y: number; z: number }[] = [];
  for (const c of cands) {
    if (slots.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < SLOT_SEP)) continue;
    slots.push({ x: r3(c.x), y: 0, z: r3(c.z) });
  }
  return slots;
}

/** 突入口の前の待機位置: 建物側に装甲車とパトカーを雑に止め、隊員はその裏に隠れる */
function groundStaging(side: Side, along: number, ctx: StagingCtx): GroundStaging | null {
  let best: { defs: StagingVehicleDef[]; slots: { x: number; y: number; z: number }[] } | null = null;
  for (let i = 0; i < LAYOUT_TRIES; i++) {
    const lvs = layoutVehicles(side, along, ctx);
    if (!lvs) continue;
    const defs = lvs.map((lv) => toVehicleDef(side, lv));
    const slots = stagingSlots(side, lvs, defs, ctx);
    if (!best || slots.length > best.slots.length) best = { defs, slots };
    if (slots.length >= MIN_HIDDEN_SLOTS + 2) break;
  }
  if (!best || best.slots.length === 0) return null;
  const first = best.slots[0]!;
  return { vehicles: best.defs, spawn: { x: first.x, y: 0, z: first.z, yaw: spawnYawToward(-side.nx, -side.nz) }, slots: best.slots };
}

/** 敷地の外周に待機エリアの地面を足す（元の敷地の地面スラブと同じ厚み・材質） */
function expandLot(map: MapData, apron: number): MapData {
  const W = map.floor.width;
  const D = map.floor.depth;
  const hx = W / 2;
  const hz = D / 2;
  const ground = map.floors.find((f) => Math.abs((f.y ?? 0) + f.height) < 1e-3);
  const floors = [...map.floors];
  if (ground) {
    const h = ground.height;
    const mat = ground.material;
    const ring: Rect[] = [
      { x0: -hx - apron, z0: -hz - apron, x1: hx + apron, z1: -hz },
      { x0: -hx - apron, z0: hz, x1: hx + apron, z1: hz + apron },
      { x0: -hx - apron, z0: -hz, x1: -hx, z1: hz },
      { x0: hx, z0: -hz, x1: hx + apron, z1: hz },
    ];
    for (const rc of ring) floors.push(boxOfRect(rc, -h, h, mat));
  }
  return { ...map, floor: { width: r3(W + apron * 2), depth: r3(D + apron * 2) }, floors };
}

// ---------------------------------------------------------------- 屋上階

/** 矩形群の外周（他の矩形と接していない辺）の線分 */
function boundarySegments(rects: readonly Rect[]): { axis: 'x' | 'z'; c: number; lo: number; hi: number }[] {
  const EPS = 0.06;
  const out: { axis: 'x' | 'z'; c: number; lo: number; hi: number }[] = [];
  const subtract = (lo: number, hi: number, cuts: [number, number][]): [number, number][] => {
    let segs: [number, number][] = [[lo, hi]];
    for (const [a, b] of cuts) {
      const next: [number, number][] = [];
      for (const [s, e] of segs) {
        if (b <= s || a >= e) {
          next.push([s, e]);
          continue;
        }
        if (a > s) next.push([s, a]);
        if (b < e) next.push([b, e]);
      }
      segs = next;
    }
    return segs.filter(([s, e]) => e - s > 0.1);
  };
  rects.forEach((r, i) => {
    const others = rects.filter((_, j) => j !== i);
    // axis 'x' = 線が X 方向に延びる（z = c 一定）
    const edges: { axis: 'x' | 'z'; c: number; lo: number; hi: number; outward: number }[] = [
      { axis: 'x', c: r.z0, lo: r.x0, hi: r.x1, outward: -1 },
      { axis: 'x', c: r.z1, lo: r.x0, hi: r.x1, outward: 1 },
      { axis: 'z', c: r.x0, lo: r.z0, hi: r.z1, outward: -1 },
      { axis: 'z', c: r.x1, lo: r.z0, hi: r.z1, outward: 1 },
    ];
    for (const e of edges) {
      const cuts: [number, number][] = [];
      for (const o of others) {
        if (e.axis === 'x') {
          const touches = e.outward < 0 ? Math.abs(o.z1 - e.c) < EPS || (o.z0 < e.c - EPS && o.z1 > e.c + EPS) : Math.abs(o.z0 - e.c) < EPS || (o.z0 < e.c - EPS && o.z1 > e.c + EPS);
          if (touches) cuts.push([o.x0, o.x1]);
        } else {
          const touches = e.outward < 0 ? Math.abs(o.x1 - e.c) < EPS || (o.x0 < e.c - EPS && o.x1 > e.c + EPS) : Math.abs(o.x0 - e.c) < EPS || (o.x0 < e.c - EPS && o.x1 > e.c + EPS);
          if (touches) cuts.push([o.z0, o.z1]);
        }
      }
      for (const [lo, hi] of subtract(e.lo, e.hi, cuts)) out.push({ axis: e.axis, c: e.c, lo, hi });
    }
  });
  return out;
}

interface StairPick {
  stair: StairDef;
  hole: Rect;
  exit: { x: number; z: number };
  removeCovers: Set<number>;
  score: number;
  /** 下端の踊り場、階段と踊り場を合わせた範囲、置いた部屋 */
  land: Rect;
  both: Rect;
  room: Rect;
}

/** 屋上階段のためにできるだけ消さない什器（大学の講義室・図書室） */
const ROOF_KEEP_FIXTURES = ['blackboard', 'lectern_desk', 'lecture_desk_row', 'library_stack'] as const;

/** 最上階の部屋の壁沿いに、屋上へ上がる階段を置ける場所を探す */
function pickRoofStair(map: MapData, tops: readonly RoomDef[], topRects: readonly Rect[], floorY: number, roofY: number, rng: Rng): StairPick | null {
  const h = roofY - floorY;
  const steps = Math.max(2, Math.ceil(h / ROOF_STAIR.targetRise - 1e-6));
  const rise = h / steps;
  const run = ROOF_STAIR.run;
  const len = steps * run;
  const w = ROOF_STAIR.width;
  const sameLevel = (y: number | undefined): boolean => Math.abs((y ?? 0) - floorY) < 0.5;
  const doors = map.doors.filter((d) => sameLevel(d.y));
  const windows = map.windows.filter((d) => sameLevel(d.y));
  const people = [...map.entities, ...map.items].filter((e) => sameLevel(e.y));
  const covers = map.covers.map((c, i) => ({ i, rc: boxRect(c), y: c.y ?? 0 })).filter((c) => sameLevel(c.y));
  // 大学の黒板・書架などを消す候補は後回し。マップに残り 1 つも無くなる候補は最後にする
  const fixtureCost = (removed: ReadonlySet<number>): number => {
    let cost = 0;
    for (const prop of ROOF_KEEP_FIXTURES) {
      let total = 0;
      let lost = 0;
      map.covers.forEach((c, i) => {
        if (c.prop !== prop) return;
        total++;
        if (removed.has(i)) lost++;
      });
      if (lost > 0) cost += lost === total ? 1000 : 30 * lost;
    }
    return cost;
  };
  const innerWalls = map.walls.filter((b) => (b.y ?? 0) < floorY + 1 && (b.y ?? 0) + b.height > floorY + 0.3);
  const backWalls = map.walls.filter((b) => (b.y ?? 0) <= floorY + 0.3 && (b.y ?? 0) + b.height >= floorY + 2);
  const insideUnion = (x: number, z: number): boolean => topRects.some((rc) => inRect(rc, x, z, -0.01));
  const picks: StairPick[] = [];
  for (const room of tops) {
    if (/^core/.test(room.id)) continue;
    const rc = rectOfRoom(room);
    const inner: Rect = { x0: rc.x0 + ROOF_STAIR.wallInset, z0: rc.z0 + ROOF_STAIR.wallInset, x1: rc.x1 - ROOF_STAIR.wallInset, z1: rc.z1 - ROOF_STAIR.wallInset };
    // 壁 4 辺 × 上る向き 2 通り。階段は壁に沿って置き、下端の手前に踊り場を空ける
    for (const wall of ['z0', 'z1', 'x0', 'x1'] as const) {
      const alongX = wall === 'z0' || wall === 'z1';
      const lo = alongX ? inner.x0 : inner.z0;
      const hi = alongX ? inner.x1 : inner.z1;
      if (hi - lo < len + ROOF_STAIR.landing) continue;
      // 階段の横に AI の経路探索でも通れる幅を残す（狭い廊下に置くと建物が分断される）
      if ((alongX ? inner.z1 - inner.z0 : inner.x1 - inner.x0) < w + ROOF_STAIR.sideClear) continue;
      const across0 = wall === 'z0' ? inner.z0 : wall === 'z1' ? inner.z1 - w : wall === 'x0' ? inner.x0 : inner.x1 - w;
      for (const dir of [1, -1]) {
        for (let s = lo; s + len + ROOF_STAIR.landing <= hi + 1e-6; s += 0.5) {
          // 上る向き dir: +1 なら low 端が s 側
          const runLo = dir > 0 ? s + ROOF_STAIR.landing : s;
          const runHi = runLo + len;
          const landLo = dir > 0 ? s : runHi;
          const landHi = landLo + ROOF_STAIR.landing;
          const mk = (a0: number, a1: number, c0: number, c1: number): Rect => (alongX ? { x0: a0, x1: a1, z0: c0, z1: c1 } : { x0: c0, x1: c1, z0: a0, z1: a1 });
          const foot = mk(runLo, runHi, across0, across0 + w);
          const land = mk(landLo, landHi, across0, across0 + w);
          const both: Rect = { x0: Math.min(foot.x0, land.x0), z0: Math.min(foot.z0, land.z0), x1: Math.max(foot.x1, land.x1), z1: Math.max(foot.z1, land.z1) };
          // 上がりきった先（屋上）が屋上の範囲に収まる
          const exitA = dir > 0 ? runHi + ROOF_STAIR.exitDepth : runLo - ROOF_STAIR.exitDepth;
          const exitPt = alongX ? { x: exitA, z: across0 + w / 2 } : { x: across0 + w / 2, z: exitA };
          const exitSide = alongX ? [{ x: exitA, z: across0 }, { x: exitA, z: across0 + w }] : [{ x: across0, z: exitA }, { x: across0 + w, z: exitA }];
          if (!exitSide.every((p) => insideUnion(p.x, p.z))) continue;
          if (doors.some((d) => distToRect(both, d.x, d.z) < (d.width ?? 1.2) / 2 + 0.9)) continue;
          if (windows.some((wd) => distToRect(foot, wd.x, wd.z) < wd.width / 2 + 0.3)) continue;
          if (people.some((p) => distToRect(both, p.x, p.z) < 0.75)) continue;
          if (map.stairs.some((st) => overlaps(boxRect({ x: st.x, z: st.z, width: st.width, depth: st.steps * st.run, height: 1, yaw: st.yaw }), both, 0.4))) continue;
          if (innerWalls.some((b) => overlaps(boxRect(b), both, -0.02))) continue;
          // 背にする辺は全長が実際の壁（アーチ開口・ひと続きの LDK の境目の前に置くと部屋が分断される）
          const edge = wall === 'z0' ? rc.z0 : wall === 'z1' ? rc.z1 : wall === 'x0' ? rc.x0 : rc.x1;
          const a0 = alongX ? both.x0 : both.z0;
          const a1 = alongX ? both.x1 : both.z1;
          let solid = true;
          for (let a = a0; a <= a1 + 1e-6 && solid; a += 0.25) {
            const px = alongX ? a : edge;
            const pz = alongX ? edge : a;
            solid = backWalls.some((b) => inRect(boxRect(b), px, pz, -0.03));
          }
          if (!solid) continue;
          const removeCovers = new Set<number>();
          for (const c of covers) if (overlaps(c.rc, both, 0.35)) removeCovers.add(c.i);
          // ascending f = (-sin yaw, -cos yaw)
          const fx = alongX ? dir : 0;
          const fz = alongX ? 0 : dir;
          const yaw = fx > 0 ? -90 : fx < 0 ? 90 : fz < 0 ? 0 : 180;
          const stair: StairDef = {
            id: 'roof_access_stair',
            x: r3((foot.x0 + foot.x1) / 2),
            z: r3((foot.z0 + foot.z1) / 2),
            yaw,
            width: w,
            steps,
            rise,
            run,
          };
          if (Math.abs(floorY) > 1e-6) stair.y = r3(floorY);
          picks.push({ stair, hole: foot, exit: exitPt, land, both, room: rc, removeCovers, score: removeCovers.size * 3 + rng.next() + fixtureCost(removeCovers) });
        }
      }
    }
  }
  picks.sort((a, b) => a.score - b.score);
  // 下端が家具に囲まれて部屋から出られない置き方は、周りの家具をどけるか次の候補にする。
  // 出られる置き方には手を付けないので、他のマップの結果は変わらない
  for (const pick of picks) {
    if (leavesRoom(map, pick, floorY)) return pick;
    const removeCovers = new Set(pick.removeCovers);
    for (const c of covers) if (map.covers[c.i]!.prop !== 'rail' && overlaps(c.rc, pick.both, ROOF_STAIR.escape)) removeCovers.add(c.i);
    const widened = { ...pick, removeCovers };
    if (leavesRoom(map, widened, floorY)) return widened;
  }
  return null;
}

/** 屋上階段を下りた所から、半径 0.3m の体で部屋の外へ歩いて出られるか */
function leavesRoom(map: MapData, pick: StairPick, floorY: number): boolean {
  const radius = 0.3;
  const step = 0.1;
  const room = pick.room;
  const solid: Rect[] = [...map.walls, ...map.covers.filter((_, i) => !pick.removeCovers.has(i))]
    // 床に立つ高さ 0.3m 超の箱だけが妨げになる
    .filter((b) => (b.y ?? 0) < floorY + 1.5 && (b.y ?? 0) + b.height > floorY + 0.3)
    .map(boxRect);
  // 屋上階段の胴体と、下の階から上がってくる階段の穴には入れない
  solid.push(pick.hole);
  for (const s of map.stairs) {
    if (Math.abs((s.y ?? 0) + s.steps * s.rise - floorY) < 0.3) solid.push(boxRect({ x: s.x, z: s.z, width: s.width, depth: s.steps * s.run, height: 1, yaw: s.yaw }));
  }
  const free = (x: number, z: number): boolean => !solid.some((r) => distToRect(r, x, z) < radius - 1e-6);
  const start = { x: (pick.land.x0 + pick.land.x1) / 2, z: (pick.land.z0 + pick.land.z1) / 2 };
  const seen = new Set<string>(['0,0']);
  const queue: [number, number][] = [[0, 0]];
  for (let head = 0; head < queue.length; head++) {
    const [i, j] = queue[head]!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const key = `${i + di},${j + dj}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const x = start.x + (i + di) * step;
      const z = start.z + (j + dj) * step;
      if (!free(x, z)) continue;
      if (!inRect(room, x, z, -0.3)) return true;
      queue.push([i + di, j + dj]);
    }
  }
  return false;
}

/** 屋上階を足す。最上階の天井の上に屋上の床・縁の手すり・最上階から上がる階段を置く。置けなければ null */
export function addRoofAccess(map: MapData, rng: Rng): { map: MapData; roof: RoofInfo } | null {
  if (map.motif && NO_ROOF_MOTIFS.has(map.motif)) return null;
  const indoor = map.rooms.filter((r) => !r.outdoor);
  if (indoor.length === 0) return null;
  const topFloor = Math.max(...indoor.map((r) => r.floorY ?? 0));
  const atTop = indoor.filter((r) => Math.abs((r.floorY ?? 0) - topFloor) < 0.3);
  // 天井高ごとに面積を集計し、最も広い天井面を屋上にする（吹き抜け・平屋ウイングは除く）
  const byCeil = new Map<number, number>();
  for (const r of atTop) {
    const k = Math.round(roomCeilY(map, r) * 20);
    byCeil.set(k, (byCeil.get(k) ?? 0) + r.width * r.depth);
  }
  const [ceilKey] = [...byCeil.entries()].sort((a, b) => b[1] - a[1])[0]!;
  const tops = atTop.filter((r) => Math.round(roomCeilY(map, r) * 20) === ceilKey);
  const ceilY = roomCeilY(map, tops[0]!);
  const topRects = tops.map(rectOfRoom);
  const area = tops.reduce((s, r) => s + r.width * r.depth, 0);
  if (area < MIN_ROOF_AREA) return null;
  // すでに天井の上に床がある（上階がある）なら作らない
  if (map.floors.some((f) => Math.abs((f.y ?? 0) - ceilY) < 0.35 && topRects.some((rc) => overlaps(rc, boxRect(f), -0.2)))) return null;
  if (map.rooms.some((r) => (r.floorY ?? 0) > ceilY - 0.1 && topRects.some((rc) => overlaps(rc, rectOfRoom(r), -0.2)))) return null;
  // スラブ厚: 下の階の天井と最上階の床の差（平屋は既定 0.24m）
  let slab = 0.24;
  const below = indoor.find((r) => (r.floorY ?? 0) < topFloor - 1 && topFloor - roomCeilY(map, r) > 0.08 && topFloor - roomCeilY(map, r) < 0.6);
  if (below) slab = topFloor - roomCeilY(map, below);
  const roofY = r3(ceilY + slab);

  const pick = pickRoofStair(map, tops, topRects, topFloor, roofY, rng);
  if (!pick) return null;

  const floors = [...map.floors];
  for (const rc of topRects) {
    for (const piece of subtractRects(rc, [pick.hole])) {
      if (piece.x1 - piece.x0 < 0.05 || piece.z1 - piece.z0 < 0.05) continue;
      floors.push(boxOfRect(piece, ceilY, slab, 'concrete'));
    }
  }
  const walls = [...map.walls];
  // 縁の手すり壁（既に屋上の高さまで立ち上がる外壁＝パラペットがある辺は足さない）
  for (const seg of boundarySegments(topRects)) {
    const mid = seg.axis === 'x' ? { x: (seg.lo + seg.hi) / 2, z: seg.c } : { x: seg.c, z: (seg.lo + seg.hi) / 2 };
    const covered = map.walls.some((b) => {
      const by = b.y ?? 0;
      return by <= roofY + 0.1 && by + b.height >= roofY + 0.6 && inRect(boxRect(b), mid.x, mid.z, -0.05);
    });
    if (covered) continue;
    const rc: Rect =
      seg.axis === 'x'
        ? { x0: seg.lo - PARAPET_T / 2, x1: seg.hi + PARAPET_T / 2, z0: seg.c - PARAPET_T / 2, z1: seg.c + PARAPET_T / 2 }
        : { x0: seg.c - PARAPET_T / 2, x1: seg.c + PARAPET_T / 2, z0: seg.lo - PARAPET_T / 2, z1: seg.hi + PARAPET_T / 2 };
    walls.push(boxOfRect(rc, ceilY, slab + PARAPET_H));
  }
  // 階段口の柵（上がり口以外の 3 辺）
  const hole = pick.hole;
  const alongX = Math.abs(hole.x1 - hole.x0) > Math.abs(hole.z1 - hole.z0);
  const exitIsMax = alongX ? pick.exit.x > hole.x1 : pick.exit.z > hole.z1;
  const rails: Rect[] = alongX
    ? [
        { x0: hole.x0 - RAIL_T, x1: hole.x1, z0: hole.z0 - RAIL_T, z1: hole.z0 },
        { x0: hole.x0 - RAIL_T, x1: hole.x1, z0: hole.z1, z1: hole.z1 + RAIL_T },
        exitIsMax ? { x0: hole.x0 - RAIL_T, x1: hole.x0, z0: hole.z0, z1: hole.z1 } : { x0: hole.x1, x1: hole.x1 + RAIL_T, z0: hole.z0, z1: hole.z1 },
      ]
    : [
        { x0: hole.x0 - RAIL_T, x1: hole.x0, z0: hole.z0 - RAIL_T, z1: hole.z1 },
        { x0: hole.x1, x1: hole.x1 + RAIL_T, z0: hole.z0 - RAIL_T, z1: hole.z1 },
        exitIsMax ? { x0: hole.x0, x1: hole.x1, z0: hole.z0 - RAIL_T, z1: hole.z0 } : { x0: hole.x0, x1: hole.x1, z0: hole.z1, z1: hole.z1 + RAIL_T },
      ];
  if (alongX) {
    // 上がり口側の端は柵を延ばさない
    if (exitIsMax) for (const r of rails.slice(0, 2)) r.x1 = hole.x1 - 0.02;
    else for (const r of rails.slice(0, 2)) {
      r.x0 = hole.x0 + 0.02;
      r.x1 = hole.x1 + RAIL_T;
    }
  } else if (exitIsMax) for (const r of rails.slice(0, 2)) r.z1 = hole.z1 - 0.02;
  else for (const r of rails.slice(0, 2)) {
    r.z0 = hole.z0 + 0.02;
    r.z1 = hole.z1 + RAIL_T;
  }
  for (const rc of rails) walls.push(boxOfRect(rc, roofY, PARAPET_H, 'metal'));

  const rooms: RoomDef[] = [...map.rooms];
  topRects.forEach((rc, i) => {
    rooms.push({ id: `rooftop_${i}`, name: '屋上', x: r3((rc.x0 + rc.x1) / 2), z: r3((rc.z0 + rc.z1) / 2), width: r3(rc.x1 - rc.x0), depth: r3(rc.z1 - rc.z0), floorY: roofY, outdoor: true });
  });
  const covers = map.covers.filter((_, i) => !pick.removeCovers.has(i));
  return {
    map: { ...map, floors, walls, rooms, covers, stairs: [...map.stairs, pick.stair] },
    roof: { y: roofY, rects: topRects, hole, exit: { x: r3(pick.exit.x), z: r3(pick.exit.z) } },
  };
}

// ---------------------------------------------------------------- 降下点（屋上・テラス）

function heliSlots(
  areas: readonly Rect[],
  y: number,
  target: { x: number; z: number },
  blocked: readonly Rect[],
): { x: number; y: number; z: number }[] {
  const pts: { x: number; z: number; d: number }[] = [];
  for (const rc of areas) {
    for (let x = rc.x0 + 0.7; x <= rc.x1 - 0.7 + 1e-6; x += 0.9) {
      for (let z = rc.z0 + 0.7; z <= rc.z1 - 0.7 + 1e-6; z += 0.9) {
        if (blocked.some((b) => distToRect(b, x, z) < 0.55)) continue;
        if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 0.8)) continue;
        pts.push({ x, z, d: Math.hypot(x - target.x, z - target.z) });
      }
    }
  }
  pts.sort((a, b) => a.d - b.d);
  // 降下口のすぐ前は空ける
  return pts.filter((p) => p.d > 0.9).slice(0, 14).map((p) => ({ x: r3(p.x), y: r3(y), z: r3(p.z) }));
}

function roofEntry(roof: RoofInfo): EntryPointDef | null {
  const slots = heliSlots(roof.rects, roof.y, roof.exit, [roof.hole]);
  if (slots.length < 4) return null;
  const first = slots[0]!;
  return {
    id: 'roof',
    kind: 'roof',
    method: 'heli',
    labelJa: 'ヘリで屋上へ降下',
    labelEn: 'Helicopter insertion (roof)',
    spawn: { ...first, yaw: spawnYawToward(roof.exit.x - first.x, roof.exit.z - first.z) },
    slots,
    target: { x: roof.exit.x, y: roof.y, z: roof.exit.z },
  };
}

/** 屋上階が無いときは 2F のルーフテラス（屋外・上階・屋内へのドアあり）を降下点にする */
function terraceEntry(map: MapData): EntryPointDef | null {
  // 機体・船の甲板は降下点にしない（手すり・貨物で降りる場所が無い）
  if (map.motif && NO_ROOF_MOTIFS.has(map.motif)) return null;
  const terraces = map.rooms
    .filter((r) => r.outdoor && (r.floorY ?? 0) > 1.5)
    .sort((a, b) => b.width * b.depth - a.width * a.depth);
  for (const t of terraces) {
    const y = t.floorY ?? 0;
    const rc = rectOfRoom(t);
    const door = map.doors.find((d) => Math.abs((d.y ?? 0) - y) < 0.3 && distToRect(rc, d.x, d.z) < 0.3);
    if (!door) continue;
    const blocked = [...map.covers, ...map.walls]
      .filter((c) => (c.y ?? 0) < y + 1.8 && (c.y ?? 0) + c.height > y + 0.1)
      .map(boxRect);
    const slots = heliSlots([rc], y, door, blocked);
    if (slots.length < 4) continue;
    const first = slots[0]!;
    return {
      id: 'roof',
      kind: 'roof',
      method: 'heli',
      labelJa: 'ヘリでルーフテラスへ降下',
      labelEn: 'Helicopter insertion (roof terrace)',
      doorId: door.id,
      spawn: { ...first, yaw: spawnYawToward(door.x - first.x, door.z - first.z) },
      slots,
      target: { x: door.x, y, z: door.z },
    };
  }
  return null;
}

// ---------------------------------------------------------------- 降下点（船の甲板）

/** 甲板の突入口を持つ部屋（貨物船 / 客船・豪華客船） */
const DECK_ROOM_IDS = new Set(['cargo_deck', 'fore_deck']);
const BREAKWATER_MOTIF = 'cruise_liner';
/** 甲板の隊員の人数（プレイヤー + 隊員 + 予備）と、窓から見えてはいけない先頭の人数 */
const DECK_SLOTS = 8;
const DECK_HIDDEN_SLOTS = 6;
const DECK = { step: 0.9, inset: 0.7, clear: 0.45, stairFront: 1.8, stairSide: 0.4, underStair: 0.3, doorClear: 1.7, reachCell: 0.25, bodyRadius: 0.35, spread: 5 };
/** 波よけの列: 船首の側から順の部品と、位置の決め方 */
const BREAKWATER = {
  parts: [
    { prop: 'vent_cowl', width: 1.0 },
    { prop: 'raft_rack', width: 1.8 },
    { prop: 'raft_rack', width: 1.8 },
    { prop: 'raft_rack', width: 1.8 },
    { prop: 'vent_cowl', width: 1.0 },
  ],
  depth: 0.9,
  height: 2.3,
  /** 船首の縁から列の手前の面まで */
  fromBow: 1.4,
  /** 船首の縁から待機位置の列まで */
  slotFromBow: 0.75,
  slotAlong: [0.4, -0.4, 1.2, -1.2, 2.0, -2.0, 2.8, -2.8],
  shift: 0.45,
  endGap: 1.3,
};

interface DeckSite {
  y: number;
  rect: Rect;
  doors: DoorDef[];
  /** 甲板の上に立つ箱（手すり・壁・貨物） */
  boxes: Rect[];
  /** 甲板から上がる階段の胴体 */
  underStairs: Rect[];
  /** 階段の上り口・下り口の前 */
  stairFronts: Rect[];
  /** タラップを上がりきって甲板に入った点 */
  gangwayTop: { x: number; z: number } | null;
}

/** 階段の上る向き（軸平行） */
function ascendOf(st: StairDef): { x: number; z: number } {
  const a = (st.yaw * Math.PI) / 180;
  return { x: Math.round(-Math.sin(a)), z: Math.round(-Math.cos(a)) };
}

function deckSiteOf(map: MapData): DeckSite | null {
  const room = map.rooms.find((r) => r.outdoor && DECK_ROOM_IDS.has(r.id));
  if (!room) return null;
  const y = room.floorY ?? 0;
  const rect = rectOfRoom(room);
  const doors = map.doors.filter((d) => Math.abs((d.y ?? 0) - y) < 0.3 && distToRect(rect, d.x, d.z) < 0.3);
  if (doors.length === 0) return null;
  const boxes = [...map.walls, ...map.covers].filter((b) => (b.y ?? 0) < y + 1.8 && (b.y ?? 0) + b.height > y + 0.1).map(boxRect);
  const underStairs: Rect[] = [];
  const stairFronts: Rect[] = [];
  let gangwayTop: { x: number; z: number } | null = null;
  for (const st of map.stairs) {
    const bottom = st.y ?? 0;
    const f = ascendOf(st);
    const half = (st.steps * st.run) / 2;
    const w = st.width / 2 + DECK.stairSide;
    /** 端 (sign: 上 = 1 / 下 = -1) から外へ stairFront の範囲 */
    const front = (sign: 1 | -1): Rect => {
      const ex = st.x + f.x * half * sign;
      const ez = st.z + f.z * half * sign;
      const fx = ex + f.x * DECK.stairFront * sign;
      const fz = ez + f.z * DECK.stairFront * sign;
      return { x0: Math.min(ex, fx) - Math.abs(f.z) * w, x1: Math.max(ex, fx) + Math.abs(f.z) * w, z0: Math.min(ez, fz) - Math.abs(f.x) * w, z1: Math.max(ez, fz) + Math.abs(f.x) * w };
    };
    if (Math.abs(bottom - y) < 0.3) {
      stairFronts.push(front(-1));
      underStairs.push(boxRect({ x: st.x, z: st.z, width: st.width, depth: st.steps * st.run, height: 1, yaw: st.yaw }));
    }
    if (Math.abs(bottom + st.steps * st.rise - y) < 0.3) {
      stairFronts.push(front(1));
      const top = { x: st.x + f.x * (half + 0.45), z: st.z + f.z * (half + 0.45) };
      if (inRect(rect, top.x, top.z)) gangwayTop = top;
    }
  }
  return { y, rect, doors, boxes, underStairs, stairFronts, gangwayTop };
}

/** タラップの上端から、体の半径を保って歩いて届く点を判定する関数 */
function deckReach(site: DeckSite): (x: number, z: number) => boolean {
  const start = site.gangwayTop;
  if (!start) return () => false;
  const c = DECK.reachCell;
  const solid = [...site.boxes, ...site.underStairs];
  const free = (x: number, z: number): boolean => inRect(site.rect, x, z) && !solid.some((r) => distToRect(r, x, z) < DECK.bodyRadius - 1e-6);
  const seen = new Set<string>(['0,0']);
  const queue: [number, number][] = [[0, 0]];
  for (let head = 0; head < queue.length; head++) {
    const [i, j] = queue[head]!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const key = `${i + di},${j + dj}`;
      if (seen.has(key) || !free(start.x + (i + di) * c, start.z + (j + dj) * c)) continue;
      seen.add(key);
      queue.push([i + di, j + dj]);
    }
  }
  return (x, z) => seen.has(`${Math.round((x - start.x) / c)},${Math.round((z - start.z) / c)}`);
}

/** 甲板の点の頭が、どの外窓からも見えないかを判定する関数。壁・床・手すり以外の什器を遮るものに数える */
function deckHidden(map: MapData, y: number): (x: number, z: number) => boolean {
  const eyes = windowEyes(map);
  const isRail = (b: BoxDef): boolean => Math.min(b.width, b.depth) <= QUAY_RAIL_T + 0.01 && b.height <= PARAPET_H + 0.1;
  const cover = [...map.walls.filter((b) => !isRail(b)), ...map.floors, ...map.covers.filter((c) => c.prop !== 'rail')].map((b) => boxOfRect(boxRect(b), b.y ?? 0, b.height));
  return (x, z) => hiddenFromWindows({ x, y: y + 1.55, z }, eyes, cover);
}

/**
 * 豪華客船の前部甲板に、波よけの列（通風筒と救命いかだの架台）を船首側に一列に並べる。
 * slots は列の船首側の陰の待機位置。置けなければ map はそのままで slots は空。乱数は引かず、covers の末尾に足すだけ。
 */
export function addForeDeckBreakwater(map: MapData): { map: MapData; slots: Vec3[] } {
  const site = deckSiteOf(map);
  if (!site) return { map, slots: [] };
  const rc = site.rect;
  const door = site.doors[0]!;
  // 船首 = 甲板の扉がある辺の反対側
  const edges = [
    { d: Math.abs(door.x - rc.x0), x: 1, z: 0 },
    { d: Math.abs(door.x - rc.x1), x: -1, z: 0 },
    { d: Math.abs(door.z - rc.z0), x: 0, z: 1 },
    { d: Math.abs(door.z - rc.z1), x: 0, z: -1 },
  ].sort((a, b) => a.d - b.d);
  const bow = { x: edges[0]!.x, z: edges[0]!.z };
  const t = { x: -bow.z, z: bow.x };
  const halfLong = (bow.x !== 0 ? rc.x1 - rc.x0 : rc.z1 - rc.z0) / 2;
  const halfBeam = (bow.x !== 0 ? rc.z1 - rc.z0 : rc.x1 - rc.x0) / 2;
  const at = (fromBow: number, along: number): { x: number; z: number } => ({
    x: r3((rc.x0 + rc.x1) / 2 + bow.x * (halfLong - fromBow) + t.x * along),
    z: r3((rc.z0 + rc.z1) / 2 + bow.z * (halfLong - fromBow) + t.z * along),
  });
  const length = BREAKWATER.parts.reduce((s, p) => s + p.width, 0);
  const yaw = (Math.round((Math.atan2(bow.x, bow.z) * 180) / Math.PI) + 360) % 360;
  const rowAt = (off: number): { map: MapData; slots: Vec3[] } => {
    let s = off - length / 2;
    const parts: BoxDef[] = BREAKWATER.parts.map((p) => {
      const c = at(BREAKWATER.fromBow + BREAKWATER.depth / 2, s + p.width / 2);
      s += p.width;
      return { x: c.x, z: c.z, width: p.width, depth: BREAKWATER.depth, height: BREAKWATER.height, y: r3(site.y), yaw, prop: p.prop };
    });
    const slots = BREAKWATER.slotAlong.map((a) => {
      const p = at(BREAKWATER.slotFromBow, off + a);
      return { x: p.x, y: r3(site.y), z: p.z };
    });
    return { map: { ...map, covers: [...map.covers, ...parts] }, slots };
  };
  let best: { map: MapData; slots: Vec3[]; seen: number } | null = null;
  const maxOff = halfBeam - length / 2 - BREAKWATER.endGap;
  for (let k = 0; Math.ceil(k / 2) * BREAKWATER.shift <= maxOff + 1e-6; k++) {
    // 中央、次に左右へ 1 段ずつ
    const off = (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * BREAKWATER.shift;
    const row = rowAt(off);
    const footprint = row.map.covers.slice(map.covers.length).map(boxRect);
    if (footprint.some((f) => site.doors.some((d) => distToRect(f, d.x, d.z) < DECK.doorClear))) continue;
    if (footprint.some((f) => [...site.stairFronts, ...site.underStairs, ...site.boxes].some((b) => overlaps(f, b, -0.01)))) continue;
    const hidden = deckHidden(row.map, site.y);
    const seen = row.slots.slice(0, DECK_HIDDEN_SLOTS).filter((p) => !hidden(p.x, p.z)).length;
    if (!best || seen < best.seen) best = { ...row, seen };
    if (seen === 0 && row.slots.every((p) => hidden(p.x, p.z))) return row;
  }
  return best ? { map: best.map, slots: best.slots } : { map, slots: [] };
}

/** 甲板の待機位置 8 か所（先頭が自分）。そろわない、または先頭 6 か所に窓から見える所があれば null */
function pickDeckSlots(map: MapData, site: DeckSite): Vec3[] | null {
  const reach = deckReach(site);
  const hidden = deckHidden(map, site.y);
  const cands: { x: number; z: number; hidden: boolean }[] = [];
  for (let x = site.rect.x0 + DECK.inset; x <= site.rect.x1 - DECK.inset + 1e-6; x += DECK.step) {
    for (let z = site.rect.z0 + DECK.inset; z <= site.rect.z1 - DECK.inset + 1e-6; z += DECK.step) {
      if (site.boxes.some((b) => distToRect(b, x, z) < DECK.clear)) continue;
      if (site.stairFronts.some((b) => inRect(b, x, z))) continue;
      if (site.underStairs.some((b) => distToRect(b, x, z) < DECK.underStair)) continue;
      if (site.doors.some((d) => Math.hypot(d.x - x, d.z - z) < DECK.doorClear)) continue;
      if (!reach(x, z)) continue;
      cands.push({ x, z, hidden: hidden(x, z) });
    }
  }
  let best: { slots: typeof cands; score: number } | null = null;
  // cands は座標順なので、同点は先のものが残る
  for (const start of cands) {
    const dist = (p: { x: number; z: number }): number => Math.hypot(p.x - start.x, p.z - start.z);
    const near = cands
      .filter((p) => p !== start && dist(p) <= DECK.spread)
      .sort((a, b) => Number(b.hidden) - Number(a.hidden) || dist(a) - dist(b) || a.x - b.x || a.z - b.z)
      .slice(0, DECK_SLOTS - 1);
    if (near.length < DECK_SLOTS - 1) continue;
    const slots = [start, ...near];
    const score = slots.filter((p) => p.hidden).length * 10 - Math.max(...near.map(dist)) + (start.hidden ? 5 : 0);
    if (!best || score > best.score + 1e-9) best = { slots, score };
  }
  if (!best || best.slots.slice(0, DECK_HIDDEN_SLOTS).some((p) => !p.hidden)) return null;
  return best.slots.map((p) => ({ x: r3(p.x), y: r3(site.y), z: r3(p.z) }));
}

/** 船の甲板へのヘリ降下。rowSlots は波よけの列の陰の待機位置（豪華客船のみ） */
export function deckEntry(map: MapData, rowSlots: readonly Vec3[] = []): EntryPointDef | null {
  if (!map.motif || !SHIP_MOTIF_IDS.has(map.motif)) return null;
  const site = deckSiteOf(map);
  if (!site) return null;
  const slots = rowSlots.length > 0 ? [...rowSlots] : pickDeckSlots(map, site);
  if (!slots) return null;
  const first = slots[0]!;
  const door = [...site.doors].sort((a, b) => Math.hypot(a.x - first.x, a.z - first.z) - Math.hypot(b.x - first.x, b.z - first.z))[0]!;
  let dx = door.x - first.x;
  let dz = door.z - first.z;
  if (rowSlots.length > 0) {
    // 扉へ向くと目の前の架台だけが見えるので、扉に近い方の列の端へ向ける
    const end = slots[1]!;
    const ax = end.x - first.x;
    const az = end.z - first.z;
    const sign = dx * ax + dz * az >= 0 ? 1 : -1;
    dx = ax * sign;
    dz = az * sign;
  }
  return {
    id: 'roof',
    kind: 'roof',
    method: 'heli',
    zone: 'deck',
    labelJa: 'ヘリで甲板へ降下',
    labelEn: 'Helicopter insertion (deck)',
    spawn: { ...first, yaw: spawnYawToward(dx, dz) },
    slots,
    target: { x: door.x, y: r3(site.y), z: door.z },
  };
}

// ---------------------------------------------------------------- 公開 API

/** 客船・豪華客船のみ: 岸壁（pier）の海側の縁の延長線上にある左右エプロン幅へ高さ 1.05m の手すりの当たりを足す。 */
function addQuayApronRailings(map: MapData, origSides: readonly Side[], apron: number, sp: PlayerSpawn): MapData {
  if (!map.motif || !QUAY_APRON_RAIL_MOTIFS.has(map.motif)) return map;
  const pier = map.rooms.find((r) => r.id === 'pier');
  if (!pier || apron <= 0.05) return map;
  const frontSide = frontSideOf(map, origSides, sp);
  const span = frontSide.span;
  const halfT = QUAY_RAIL_T / 2;
  const walls = [...map.walls];
  if (frontSide.nz !== 0) {
    // 岸壁の海側の縁: z = quayEdge（X 方向に延びる）
    const quayEdge = frontSide.nz > 0 ? pier.z - pier.depth / 2 : pier.z + pier.depth / 2;
    const leftRect: Rect = { x0: -span - apron, x1: -span, z0: quayEdge - halfT, z1: quayEdge + halfT };
    const rightRect: Rect = { x0: span, x1: span + apron, z0: quayEdge - halfT, z1: quayEdge + halfT };
    walls.push(boxOfRect(leftRect, 0, PARAPET_H, 'metal'), boxOfRect(rightRect, 0, PARAPET_H, 'metal'));
  } else {
    // 岸壁の海側の縁: x = quayEdge（Z 方向に延びる）
    const quayEdge = frontSide.nx > 0 ? pier.x - pier.width / 2 : pier.x + pier.width / 2;
    const lowRect: Rect = { x0: quayEdge - halfT, x1: quayEdge + halfT, z0: -span - apron, z1: -span };
    const highRect: Rect = { x0: quayEdge - halfT, x1: quayEdge + halfT, z0: span, z1: span + apron };
    walls.push(boxOfRect(lowRect, 0, PARAPET_H, 'metal'), boxOfRect(highRect, 0, PARAPET_H, 'metal'));
  }
  return { ...map, walls };
}

/**
 * 生成済みマップに待機エリア・車両・突入口を足す（既定の突入口 = メイン玄関を適用済みで返す）。
 * 同じマップ・同じシードなら同じ結果になる。
 */
export function applyEntryStaging(map: MapData, cfg: SiegeEntryConfig): MapData {
  if (map.entryPoints) return map;
  const seed = (map.seed ?? 1) >>> 0;
  const rng = new Rng((seed ^ 0x3e7a7) >>> 0);
  const roofRoll = new Rng((seed ^ 0x2f00f) >>> 0).next();
  let m = map;
  let roof: RoofInfo | null = null;
  if (roofRoll < cfg.roofAccessChance) {
    const added = addRoofAccess(m, rng);
    if (added) {
      m = added.map;
      roof = added.roof;
    }
  }
  const sides = sidesOf(m);
  const doors = exteriorGroundDoors(m, sides);
  const apron = cfg.apronDepth;
  m = expandLot(m, apron);
  m = addQuayApronRailings(m, sides, apron, map.playerSpawn);
  let rowSlots: Vec3[] = [];
  if (m.motif === BREAKWATER_MOTIF) ({ map: m, slots: rowSlots } = addForeDeckBreakwater(m));

  const sp = map.playerSpawn;
  const frontSide = frontSideOf(map, sides, sp);
  const frontDoors = doors.filter((d) => d.side === frontSide).sort((a, b) => Math.hypot(a.door.x - sp.x, a.door.z - sp.z) - Math.hypot(b.door.x - sp.x, b.door.z - sp.z));
  const frontDoor = frontDoors[0] ?? null;
  const vehicles: StagingVehicleDef[] = [];
  const entries: EntryPointDef[] = [];
  const ctx: StagingCtx = { apron, cfg, rng, eyes: windowEyes(m), others: vehicles, obstacles: [...m.walls, ...m.covers] };
  const front = groundStaging(frontSide, frontDoor ? frontDoor.along : alongOf(frontSide, sp.x, sp.z), ctx);
  if (front) vehicles.push(...front.vehicles);
  // 車両を置けなかったとき（ほぼ無い）は生成器の開始位置のまま
  entries.push({
    id: 'front',
    kind: 'front',
    method: 'ground',
    labelJa: 'メイン玄関',
    labelEn: 'Main entrance',
    ...(frontDoor ? { doorId: frontDoor.door.id } : {}),
    spawn: front ? front.spawn : { ...sp },
    slots: front ? front.slots : [],
    target: frontDoor ? { x: frontDoor.door.x, y: 0, z: frontDoor.door.z } : { x: sp.x, y: sp.y, z: sp.z },
  });

  // 裏口: 玄関と別の辺の外周ドア（向かいの辺を優先し、玄関から遠いもの）
  const opposite = (s: Side): boolean => s.nx === -frontSide.nx && s.nz === -frontSide.nz;
  const rear = doors
    .filter((d) => sideKey(d.side) !== sideKey(frontSide))
    .map((d) => ({ d, score: (opposite(d.side) ? 100 : 0) + (frontDoor ? Math.hypot(d.door.x - frontDoor.door.x, d.door.z - frontDoor.door.z) : 0) }))
    .sort((a, b) => b.score - a.score || a.d.door.id.localeCompare(b.d.door.id))[0]?.d;
  const st = rear ? groundStaging(rear.side, rear.along, ctx) : null;
  if (rear && st) {
    vehicles.push(...st.vehicles);
    const opp = opposite(rear.side);
    entries.push({
      id: 'rear',
      kind: 'rear',
      method: 'ground',
      labelJa: opp ? '裏口' : '側面の通用口',
      labelEn: opp ? 'Rear door' : 'Side door',
      doorId: rear.door.id,
      spawn: st.spawn,
      slots: st.slots,
      target: { x: rear.door.x, y: 0, z: rear.door.z },
    });
  }

  const heli = roof ? roofEntry(roof) : (deckEntry(m, rowSlots) ?? terraceEntry(m));
  if (heli) entries.push(heli);

  return applyEntryPoint({ ...m, vehicles, entryPoints: entries }, 'front');
}

/** 突入口を選ぶ: プレイヤーの開始位置と隊員の並びをその待機位置へ移す */
export function applyEntryPoint(map: MapData, id: string | null | undefined): MapData {
  const list = map.entryPoints ?? [];
  const ep = list.find((e) => e.id === id) ?? list[0];
  if (!ep) return map;
  const slotAt = (i: number): { x: number; y: number; z: number } => {
    const s = ep.slots[i];
    if (s) return s;
    const last = ep.slots[ep.slots.length - 1] ?? ep.spawn;
    return { x: r3(last.x + 0.45 * (i - ep.slots.length + 1)), y: last.y, z: last.z };
  };
  const allies = map.allies.map((a, i) => {
    const s = slotAt(i + 1);
    const out = { ...a, x: s.x, z: s.z, yaw: r3(-ep.spawn.yaw) };
    if (Math.abs(s.y) > 1e-4) out.y = s.y;
    else delete out.y;
    return out;
  });
  return { ...map, playerSpawn: { ...ep.spawn }, allies, activeEntryId: ep.id };
}

/** 容疑者モード: 敵 SWAT が使う突入口を重み付きで選ぶ（rand は 0〜1） */
export function pickSuspectModeEntry(map: MapData, weights: SiegeEntryConfig['suspectModeWeights'], rand: () => number): string | null {
  const list = map.entryPoints ?? [];
  if (list.length <= 1) return list[0]?.id ?? null;
  const w = (k: EntryPointKind): number => weights[k];
  const total = list.reduce((s, e) => s + w(e.kind), 0);
  if (total <= 0) return list[0]!.id;
  let roll = rand() * total;
  for (const e of list) {
    roll -= w(e.kind);
    if (roll <= 0) return e.id;
  }
  return list[list.length - 1]!.id;
}

/**
 * 車両の当たり箱（接地）。回った車体は短い輪切りの軸平行の箱を並べて近似する（向きが軸に沿っていれば 1 箱）。
 */
export function vehicleBoxes(v: StagingVehicleDef): BoxDef[] {
  const r = (v.rotY * Math.PI) / 180;
  const ax = Math.abs(Math.cos(r));
  const az = Math.abs(Math.sin(r));
  if (az < 1e-3) return [{ x: v.x, z: v.z, width: v.length, depth: v.width, height: v.height }];
  if (ax < 1e-3) return [{ x: v.x, z: v.z, width: v.width, depth: v.length, height: v.height }];
  const dx = Math.cos(r);
  const dz = -Math.sin(r);
  const n = Math.max(1, Math.ceil(v.length / VEHICLE_SLICE));
  const s = v.length / n;
  const out: BoxDef[] = [];
  for (let i = 0; i < n; i++) {
    const c = -v.length / 2 + (i + 0.5) * s;
    out.push({ x: r3(v.x + dx * c), z: r3(v.z + dz * c), width: r3(s * ax + v.width * az), depth: r3(s * az + v.width * ax), height: v.height });
  }
  return out;
}
