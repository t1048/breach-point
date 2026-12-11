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
import { Rng } from './generator/Rng';
import { subtractRects, type Rect } from './generator/Layout';

/**
 * SWAT の待機エリアと突入口（玄関・裏口・ヘリで屋上）。
 *
 * - 敷地の外周に apronDepth の待機エリア（地面スラブ）を足し、map.floor を広げる。
 *   AI の経路探索・ミニマップ・規制線は map.floor を基準にしているので、待機エリアもそのまま歩ける。
 * - 突入口ごとに装甲車とパトカーを建物側へ置き、隊員はその裏に 2 列で並ぶ（窓から撃たれない）。
 * - ときどき屋上階（屋上の床・縁の手すり・最上階から屋上へ上がる階段）を生成し、ヘリ降下の突入口にする。
 *   屋上階が無くても 2F のルーフテラスがあればそこを降下点に流用する。
 *
 * 乱数はマップのシードから作る（Math.random を消費しない）。生成器の出力（間取り・人物）は変えない。
 */

/** 装甲車・パトカーの当たり寸法（長さ × 幅 × 高さ）。見た目（SiegePerimeter）と揃える */
export const VEHICLE_DIMS: Record<StagingVehicleKind, { length: number; width: number; height: number }> = {
  armored_truck: { length: 8.3, width: 2.6, height: 2.75 },
  police_car: { length: 4.7, width: 1.95, height: 1.6 },
};

/** 車両の中心から敷地の元の縁までの距離（外向き） */
const TRUCK_OUT = 2.2;
const CAR_OUT = 2.3;
/** 隊員の 2 列（車両の裏） */
const ROW_OUT = [4.35, 5.25];
const SLOT_GAP = 0.95;
const SLOT_ALONG = [0, -1, 1, -2, 2, -3, 3];
/** 屋上の縁の手すり・階段口の柵の高さ */
const PARAPET_H = 1.05;
const PARAPET_T = 0.22;
const RAIL_T = 0.08;
/** 屋上へ上がる階段（急勾配の点検用階段） */
const ROOF_STAIR = { targetRise: 0.205, run: 0.245, width: 1.1, landing: 0.9, wallInset: 0.2, exitDepth: 1.0, sideClear: 1.7 };
const NO_ROOF_MOTIFS = new Set(['air_force_one', 'cargo_ship']);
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

function nearestSide(sides: readonly Side[], x: number, z: number): Side {
  let best = sides[0]!;
  let bestD = Infinity;
  for (const s of sides) {
    const d = s.half - (x * s.nx + z * s.nz);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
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

function vehicle(kind: StagingVehicleKind, side: Side, out: number, along: number, flip: boolean): StagingVehicleDef {
  const dims = VEHICLE_DIMS[kind];
  const p = place(side, out, along);
  const tx = -side.nz;
  const tz = side.nx;
  const sign = flip ? -1 : 1;
  const rotY = (Math.atan2(-tz * sign, tx * sign) * 180) / Math.PI;
  const alongX = Math.abs(tx) > 0.5;
  return {
    kind,
    x: r3(p.x),
    z: r3(p.z),
    rotY: r3(rotY),
    sizeX: alongX ? dims.length : dims.width,
    sizeZ: alongX ? dims.width : dims.length,
    height: dims.height,
  };
}

interface GroundStaging {
  vehicles: StagingVehicleDef[];
  spawn: PlayerSpawn;
  slots: { x: number; y: number; z: number }[];
}

/** 突入口の前の待機位置: 建物側に装甲車（と両脇のパトカー）、その裏に隊員が 2 列で並ぶ */
function groundStaging(side: Side, along: number, apron: number, cars: number, rng: Rng): GroundStaging {
  const truck = VEHICLE_DIMS.armored_truck;
  const car = VEHICLE_DIMS.police_car;
  const reach = side.span + apron;
  const maxAlong = Math.max(0, reach - truck.length / 2 - 0.6);
  const a = Math.max(-maxAlong, Math.min(maxAlong, along));
  const vehicles: StagingVehicleDef[] = [vehicle('armored_truck', side, TRUCK_OUT, a, rng.chance(0.5))];
  const carOffset = truck.length / 2 + car.length / 2 + 0.25;
  const carSides = cars >= 2 ? [-1, 1] : cars === 1 ? [rng.chance(0.5) ? -1 : 1] : [];
  for (const s of carSides) {
    let ca = a + s * carOffset;
    if (Math.abs(ca) + car.length / 2 > reach - 0.3) ca = a - s * carOffset;
    if (Math.abs(ca) + car.length / 2 > reach - 0.3) continue;
    if (vehicles.some((v) => v.kind === 'police_car' && Math.abs(alongOf(side, v.x, v.z) - ca) < 1)) continue;
    vehicles.push(vehicle('police_car', side, CAR_OUT, ca, rng.chance(0.5)));
  }
  const yaw = spawnYawToward(-side.nx, -side.nz);
  const slots: { x: number; y: number; z: number }[] = [];
  for (const k of SLOT_ALONG) {
    for (const out of ROW_OUT) {
      const p = place(side, out, a + k * SLOT_GAP);
      slots.push({ x: r3(p.x), y: 0, z: r3(p.z) });
    }
  }
  const first = slots[0]!;
  return { vehicles, spawn: { x: first.x, y: 0, z: first.z, yaw }, slots };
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
}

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
          picks.push({ stair, hole: foot, exit: exitPt, removeCovers, score: removeCovers.size * 3 + rng.next() });
        }
      }
    }
  }
  if (picks.length === 0) return null;
  picks.sort((a, b) => a.score - b.score);
  return picks[0]!;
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

// ---------------------------------------------------------------- 公開 API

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

  const sp = map.playerSpawn;
  const frontSide = nearestSide(sides, sp.x, sp.z);
  const frontDoors = doors.filter((d) => d.side === frontSide).sort((a, b) => Math.hypot(a.door.x - sp.x, a.door.z - sp.z) - Math.hypot(b.door.x - sp.x, b.door.z - sp.z));
  const frontDoor = frontDoors[0] ?? null;
  const vehicles: StagingVehicleDef[] = [];
  const entries: EntryPointDef[] = [];
  const front = groundStaging(frontSide, frontDoor ? frontDoor.along : alongOf(frontSide, sp.x, sp.z), apron, 2, rng);
  vehicles.push(...front.vehicles);
  entries.push({
    id: 'front',
    kind: 'front',
    method: 'ground',
    labelJa: 'メイン玄関',
    labelEn: 'Main entrance',
    ...(frontDoor ? { doorId: frontDoor.door.id } : {}),
    spawn: front.spawn,
    slots: front.slots,
    target: frontDoor ? { x: frontDoor.door.x, y: 0, z: frontDoor.door.z } : { x: sp.x, y: sp.y, z: sp.z },
  });

  // 裏口: 玄関と別の辺の外周ドア（向かいの辺を優先し、玄関から遠いもの）
  const opposite = (s: Side): boolean => s.nx === -frontSide.nx && s.nz === -frontSide.nz;
  const rear = doors
    .filter((d) => sideKey(d.side) !== sideKey(frontSide))
    .map((d) => ({ d, score: (opposite(d.side) ? 100 : 0) + (frontDoor ? Math.hypot(d.door.x - frontDoor.door.x, d.door.z - frontDoor.door.z) : 0) }))
    .sort((a, b) => b.score - a.score || a.d.door.id.localeCompare(b.d.door.id))[0]?.d;
  if (rear) {
    const st = groundStaging(rear.side, rear.along, apron, 2, rng);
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

  const heli = roof ? roofEntry(roof) : terraceEntry(m);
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

/** 車両の当たり箱（軸平行・接地） */
export function vehicleBox(v: StagingVehicleDef): BoxDef {
  return { x: v.x, z: v.z, width: v.sizeX, depth: v.sizeZ, height: v.height };
}
