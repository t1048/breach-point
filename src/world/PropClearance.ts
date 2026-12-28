import type { AllyDef, BoxDef, DoorDef, EntityDef, PlayerSpawn, RoomDef, StairDef, WindowDef } from '../core/types';
import type { Rect } from './generator/Layout';
import { rectsOverlap, sharedEdge } from './generator/Layout';

/**
 * 家具を置くときの通行の検査（扉・連絡口・階段の前を空ける、部屋の動線を切らない）。
 * 乱数もマップをまたぐ状態も持たない。設計: docs/design/siege-dressing.md §3.2
 */

/** 検査に要る最小のマップ。GeneratedMapRaw と MapData の両方が満たす。 */
export interface ClearanceMap {
  readonly rooms: readonly RoomDef[];
  readonly doors: readonly DoorDef[];
  readonly walls: readonly BoxDef[];
  readonly stairs?: readonly StairDef[];
  readonly playerSpawn: PlayerSpawn;
  readonly allies: readonly AllyDef[];
  readonly entities: readonly EntityDef[];
}

/** 扉の開き幅の先に空ける余裕 */
export const DOOR_CLEAR_MARGIN = 0.45;

export function rectOf(r: RoomDef): Rect {
  return {
    x0: r.x - r.width / 2,
    z0: r.z - r.depth / 2,
    x1: r.x + r.width / 2,
    z1: r.z + r.depth / 2,
  };
}

export function xzOf(b: BoxDef): Rect {
  const yaw = ((b.yaw ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hx = (b.width * c + b.depth * s) / 2;
  const hz = (b.width * s + b.depth * c) / 2;
  return { x0: b.x - hx, z0: b.z - hz, x1: b.x + hx, z1: b.z + hz };
}

export function sameFloor(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.6;
}

export interface FloorRect {
  y: number;
  rect: Rect;
}

/** マップの同一性がキー。別のマップの値は返らず、マップが捨てられれば消える。 */
const openingKeepOutsCache = new WeakMap<ClearanceMap, FloorRect[]>();

/** 隣接部屋の共有辺で壁に覆われていない幅 0.8m 以上の区間（アーチ・連絡口）の前後を禁止矩形にする。 */
export function buildOpeningKeepOuts(map: ClearanceMap): FloorRect[] {
  const cached = openingKeepOutsCache.get(map);
  if (cached) return cached;
  const out: FloorRect[] = [];
  const rooms = map.rooms;
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i]!;
      const b = rooms[j]!;
      const y = a.floorY ?? 0;
      if (!sameFloor(y, b.floorY ?? 0)) continue;
      const edge = sharedEdge(rectOf(a), rectOf(b));
      if (!edge) continue;
      const covered: [number, number][] = [];
      for (const w of map.walls) {
        // 床面から立つ壁（腰壁を含む）だけが通行を塞ぐ。垂れ壁（lintel）は開口として扱わない。
        if (!sameFloor(w.y ?? 0, y)) continue;
        const wr = xzOf(w);
        if (edge.axis === 'x') {
          if (wr.z0 - 0.06 <= edge.c && edge.c <= wr.z1 + 0.06) {
            const lo = Math.max(edge.lo, wr.x0);
            const hi = Math.min(edge.hi, wr.x1);
            if (hi > lo) covered.push([lo, hi]);
          }
        } else if (wr.x0 - 0.06 <= edge.c && edge.c <= wr.x1 + 0.06) {
          const lo = Math.max(edge.lo, wr.z0);
          const hi = Math.min(edge.hi, wr.z1);
          if (hi > lo) covered.push([lo, hi]);
        }
      }
      // 扉の開口は doorKeepRect で別途保護するので、アーチ検出からは除く。
      for (const d of map.doors) {
        if (!sameFloor(d.y ?? 0, y)) continue;
        const along = edge.axis === 'x' ? d.x : d.z;
        const perp = edge.axis === 'x' ? d.z : d.x;
        if (Math.abs(perp - edge.c) < 0.7 && along > edge.lo && along < edge.hi) {
          const half = (d.width ?? 1.2) / 2;
          covered.push([along - half, along + half]);
        }
      }
      const free = subtractIntervals([[edge.lo, edge.hi]], covered);
      for (const [f0, f1] of free) {
        if (f1 - f0 < 0.8) continue;
        out.push({
          y,
          rect: edge.axis === 'x'
            ? { x0: f0 - 0.25, z0: edge.c - 1.25, x1: f1 + 0.25, z1: edge.c + 1.25 }
            : { x0: edge.c - 1.25, z0: f0 - 0.25, x1: edge.c + 1.25, z1: f1 + 0.25 },
        });
      }
    }
  }
  openingKeepOutsCache.set(map, out);
  return out;
}

/** 階段フットプリントを進行方向前後 +1.1m・幅方向 +0.35m 広げた乗降口保護矩形。 */
export function stairKeepRect(st: StairDef): Rect {
  const base = xzOf({ x: st.x, z: st.z, y: st.y ?? 0, width: st.width, depth: st.steps * st.run, height: 1, yaw: st.yaw });
  const yawRad = ((st.yaw ?? 0) * Math.PI) / 180;
  const runX = Math.abs(Math.sin(yawRad));
  const runZ = Math.abs(Math.cos(yawRad));
  const ex = 1.1 * runX + 0.35 * runZ;
  const ez = 1.1 * runZ + 0.35 * runX;
  return { x0: base.x0 - ex, z0: base.z0 - ez, x1: base.x1 + ex, z1: base.z1 + ez };
}

/** 人物の体の半径（0.28m）と従来の中心間距離（0.7 / 0.9 / 1.7m）から決めた、箱の矩形からの最小間隔。 */
const ENTITY_CLEAR = 0.45;
const ALLY_CLEAR = 0.65;
const SPAWN_CLEAR = 1.4;

export function distPointToRect(px: number, pz: number, r: Rect): number {
  const dx = px < r.x0 ? r.x0 - px : px > r.x1 ? px - r.x1 : 0;
  const dz = pz < r.z0 ? r.z0 - pz : pz > r.z1 ? pz - r.z1 : 0;
  return Math.hypot(dx, dz);
}

/** 人物が箱の矩形に近すぎるか（同じ階だけ） */
export function crowdsPerson(p: { x: number; z: number; y?: number }, r: Rect, y: number): boolean {
  return sameFloor(p.y ?? 0, y) && distPointToRect(p.x, p.z, r) < ENTITY_CLEAR;
}

export function blocked(covers: readonly BoxDef[], box: BoxDef, map: ClearanceMap, gap: number, stageRects: readonly FloorRect[] = []): boolean {
  const r = xzOf(box);
  const y = box.y ?? 0;
  const padded = { x0: r.x0 - gap, z0: r.z0 - gap, x1: r.x1 + gap, z1: r.z1 + gap };
  for (const sr of stageRects) {
    if (Math.abs(y - sr.y) < 0.2) {
      const sp = { x0: sr.rect.x0 - 0.3, z0: sr.rect.z0 - 0.3, x1: sr.rect.x1 + 0.3, z1: sr.rect.z1 + 0.3 };
      if (rectsOverlap(r, sp)) return true;
    }
  }
  for (const c of covers) {
    if (!sameFloor(c.y ?? 0, y)) continue;
    if (rectsOverlap(padded, xzOf(c))) return true;
  }
  for (const d of map.doors) {
    if (!sameFloor(d.y ?? 0, y)) continue;
    if (rectsOverlap(r, doorKeepRect(d))) return true;
  }
  for (const k of buildOpeningKeepOuts(map)) {
    if (!sameFloor(k.y, y)) continue;
    if (rectsOverlap(r, k.rect)) return true;
  }
  for (const st of map.stairs ?? []) {
    const baseY = st.y ?? 0;
    if (!sameFloor(baseY, y) && !sameFloor(baseY + st.steps * st.rise, y)) continue;
    if (rectsOverlap(r, stairKeepRect(st))) return true;
  }
  const spawn = map.playerSpawn;
  if (sameFloor(spawn.y, y) && distPointToRect(spawn.x, spawn.z, r) < SPAWN_CLEAR) return true;
  for (const a of map.allies) {
    if (sameFloor(a.y ?? 0, y) && distPointToRect(a.x, a.z, r) < ALLY_CLEAR) return true;
  }
  for (const e of map.entities) {
    if (crowdsPerson(e, r, y)) return true;
  }
  return false;
}

/**
 * 壁付けの什器（黒板・掲示板・壁際の書架）の背面が使えるか。部屋の辺 side に沿う箱の横幅全体が高さ 1.5m 以上の壁に付き、
 * 外窓・室内窓に重ならなければ true。
 */
export function wallSpanClear(
  map: Pick<ClearanceMap, 'walls'> & { readonly windows: readonly WindowDef[] },
  room: Rect,
  box: BoxDef,
  side: 's' | 'n' | 'w' | 'e',
): boolean {
  const y = box.y ?? 0;
  const alongX = side === 's' || side === 'n';
  const c = side === 's' ? room.z0 : side === 'n' ? room.z1 : side === 'w' ? room.x0 : room.x1;
  const mid = alongX ? box.x : box.z;
  const half = box.width / 2;
  const walls = map.walls
    .filter((w) => sameFloor(w.y ?? 0, y) && w.height >= 1.5)
    .map((w) => xzOf(w))
    .filter((r) => (alongX ? r.z0 - 0.25 <= c && c <= r.z1 + 0.25 : r.x0 - 0.25 <= c && c <= r.x1 + 0.25));
  const steps = Math.ceil(box.width / 0.1);
  for (let i = 0; i <= steps; i++) {
    const u = mid - half + (box.width * i) / steps;
    if (!walls.some((r) => (alongX ? r.x0 - 0.02 <= u && u <= r.x1 + 0.02 : r.z0 - 0.02 <= u && u <= r.z1 + 0.02))) return false;
  }
  return !map.windows.some((w) => {
    if (!sameFloor(w.y ?? 0, y)) return false;
    const along = alongX ? w.x : w.z;
    const perp = alongX ? w.z : w.x;
    return Math.abs(perp - c) < 0.45 && Math.abs(along - mid) < half + w.width / 2 + 0.08;
  });
}

export function isToiletId(id: string): boolean {
  return /(bath|toilet|restroom|washroom|wash_|ensuite)/.test(id);
}

export type Interval = [number, number];

export function subtractIntervals(base: readonly Interval[], cuts: readonly Interval[]): Interval[] {
  let free: Interval[] = base.map(([a, b]): Interval => [a, b]).filter(([a, b]) => b - a > 1e-9);
  for (const [c0, c1] of cuts) {
    const next: Interval[] = [];
    for (const [f0, f1] of free) {
      if (c1 <= f0 || c0 >= f1) { next.push([f0, f1]); continue; }
      if (c0 > f0) next.push([f0, Math.min(c0, f1)]);
      if (c1 < f1) next.push([Math.max(c1, f0), f1]);
    }
    free = next.filter(([a, b]) => b - a > 1e-9);
  }
  free.sort((a, b) => a[0] - b[0]);
  return free;
}

/** 扉の中心が部屋矩形の辺上（壁厚ぶんの余裕込み）にあるか */
export function onRectBoundary(r: Rect, x: number, z: number): boolean {
  const tol = 0.35;
  const inX = x > r.x0 - tol && x < r.x1 + tol;
  const inZ = z > r.z0 - tol && z < r.z1 + tol;
  if (!inX || !inZ) return false;
  return Math.min(Math.abs(x - r.x0), Math.abs(x - r.x1), Math.abs(z - r.z0), Math.abs(z - r.z1)) < tol;
}

/** 人が通れる幅（体の半径 + 余裕） */
export const WALK_CLEAR = 0.4;
const WALK_GRID = 0.2;

/** 部屋の境界上にある扉と連絡口（アーチ）。室内の動線の起点にする。 */
export function roomOpenings(map: ClearanceMap, rect: Rect, y: number): DoorDef[] {
  const doors: DoorDef[] = map.doors.filter((d) => sameFloor(d.y ?? 0, y) && onRectBoundary(rect, d.x, d.z));
  for (const k of buildOpeningKeepOuts(map)) {
    if (!sameFloor(k.y, y)) continue;
    const cx = (k.rect.x0 + k.rect.x1) / 2;
    const cz = (k.rect.z0 + k.rect.z1) / 2;
    if (onRectBoundary(rect, cx, cz)) doors.push({ id: `arch_${doors.length}`, x: cx, z: cz, yaw: 0, locked: false, maxAngle: 0 });
  }
  return doors;
}

/** これ未満の孤立した自由域（格子セル数）は「人が立てる袋小路」とみなさない（格子の端数） */
const POCKET_MIN_CELLS = 3;

/** 昇順の列 v で、limit より大きい最初の番号 */
function firstAbove(v: Float64Array, limit: number): number {
  let lo = 0;
  let hi = v.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v[mid]! > limit) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * 部屋 room の中で、blockers（吹き抜け・家具）を体の半径 + 余裕（WALK_CLEAR）だけ太らせて避けたときの動線。
 * - connected: 扉の内側どうしが格子上で繋がっているか（扉が 1 枚以下なら true）
 * - labels: 扉ごとの、内側の自由域の番号（同じ番号なら歩いて行き来できる。1m 以内に立てる点が無ければ -1）
 * - unreached: 扉から（扉が無ければ最大の連結域から）歩いて行けない自由域のセル数（袋小路・閉じ込め）
 */
export function roomReach(room: Rect, blockers: readonly Rect[], doors: readonly DoorDef[]): { connected: boolean; unreached: number; labels: number[] } {
  const nx = Math.max(1, Math.floor((room.x1 - room.x0) / WALK_GRID));
  const nz = Math.max(1, Math.floor((room.z1 - room.z0) / WALK_GRID));
  const cx = (i: number): number => room.x0 + (i + 0.5) * ((room.x1 - room.x0) / nx);
  const cz = (j: number): number => room.z0 + (j + 0.5) * ((room.z1 - room.z0) / nz);
  const free = new Uint8Array(nx * nz);
  const xs = Float64Array.from({ length: nx }, (_, i) => cx(i));
  const zs = Float64Array.from({ length: nz }, (_, j) => cz(j));
  for (let i = 0; i < nx; i++) {
    const x = xs[i]!;
    if (x < room.x0 + WALK_CLEAR - 0.1 || x > room.x1 - WALK_CLEAR + 0.1) continue;
    for (let j = 0; j < nz; j++) {
      const z = zs[j]!;
      if (z >= room.z0 + WALK_CLEAR - 0.1 && z <= room.z1 - WALK_CLEAR + 0.1) free[i * nz + j] = 1;
    }
  }
  // 障害物ごとに、太らせた矩形の中のマスだけを塗りつぶす（全マス × 全障害物の総当たりは広い部屋で遅い）
  for (const b of blockers) {
    const bx0 = b.x0 - WALK_CLEAR;
    const bx1 = b.x1 + WALK_CLEAR;
    const bz0 = b.z0 - WALK_CLEAR;
    const bz1 = b.z1 + WALK_CLEAR;
    if (bx1 <= xs[0]! || bx0 >= xs[nx - 1]! || bz1 <= zs[0]! || bz0 >= zs[nz - 1]!) continue;
    for (let i = firstAbove(xs, bx0); i < nx && xs[i]! < bx1; i++) {
      for (let j = firstAbove(zs, bz0); j < nz && zs[j]! < bz1; j++) free[i * nz + j] = 0;
    }
  }
  // 連結成分ラベリング（4 近傍）
  const label = new Int32Array(nx * nz).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let k0 = 0; k0 < nx * nz; k0++) {
    if (!free[k0] || label[k0]! >= 0) continue;
    const id = sizes.length;
    let size = 0;
    label[k0] = id;
    stack.push(k0);
    while (stack.length > 0) {
      const k = stack.pop()!;
      size++;
      const i = Math.floor(k / nz);
      const j = k % nz;
      const nb = [i > 0 ? k - nz : -1, i < nx - 1 ? k + nz : -1, j > 0 ? k - 1 : -1, j < nz - 1 ? k + 1 : -1];
      for (const n of nb) {
        if (n < 0 || !free[n] || label[n]! >= 0) continue;
        label[n] = id;
        stack.push(n);
      }
    }
    sizes.push(size);
  }
  /** 扉の室内側で最も近い通行可能セル（扉から 1m 以内） */
  const seedOf = (d: DoorDef): number => {
    let best = -1;
    let bestD = 1.0;
    for (let i = firstAbove(xs, d.x - 1); i < nx && xs[i]! < d.x + 1; i++) {
      for (let j = firstAbove(zs, d.z - 1); j < nz && zs[j]! < d.z + 1; j++) {
        if (!free[i * nz + j]) continue;
        const dd = Math.hypot(xs[i]! - d.x, zs[j]! - d.z);
        if (dd < bestD) {
          bestD = dd;
          best = i * nz + j;
        }
      }
    }
    return best;
  };
  const seedLabels = doors.map((d) => {
    const s0 = seedOf(d);
    return s0 < 0 ? -1 : label[s0]!;
  });
  const connected = doors.length < 2 || (seedLabels.every((l) => l >= 0) && seedLabels.every((l) => l === seedLabels[0]));
  const reached = new Set(seedLabels.filter((l) => l >= 0));
  if (reached.size === 0 && sizes.length > 0) {
    let big = 0;
    for (let i = 1; i < sizes.length; i++) if (sizes[i]! > sizes[big]!) big = i;
    reached.add(big);
  }
  let unreached = 0;
  for (let i = 0; i < sizes.length; i++) {
    if (!reached.has(i) && sizes[i]! >= POCKET_MIN_CELLS) unreached += sizes[i]!;
  }
  return { connected, unreached, labels: seedLabels };
}

/**
 * 部屋 room の中で、blockers（吹き抜け・家具）を体の半径だけ太らせて避けたとき、扉の内側どうしが格子上で繋がっているか。
 * 扉が 1 枚以下なら常に true。
 */
export function doorsStayConnected(room: Rect, blockers: readonly Rect[], doors: readonly DoorDef[]): boolean {
  return roomReach(room, blockers, doors).connected;
}

export function doorKeepRect(d: DoorDef): Rect {
  const width = d.width ?? 1.2;
  const leaf = d.double ? width / 2 : width;
  const reach = leaf + DOOR_CLEAR_MARGIN;
  const along = width / 2 + 0.3;
  const yaw = ((d.yaw % 180) + 180) % 180;
  const wallAlongX = yaw < 45 || yaw > 135;
  return wallAlongX
    ? { x0: d.x - along, z0: d.z - reach, x1: d.x + along, z1: d.z + reach }
    : { x0: d.x - reach, z0: d.z - along, x1: d.x + reach, z1: d.z + along };
}

/** 開いた扉板を避けて歩けるかを調べるときの、体の半径と格子 */
const LEAF_BODY = 0.3;
const LEAF_GRID = 0.1;
/** 扉板の厚みの半分 */
const LEAF_HALF = 0.025;

interface Leaf {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** 部屋の内側へ angle 度開いた扉板（蝶番 → 先端） */
function leafInto(room: Rect, d: DoorDef, angle: number): Leaf {
  const yaw = (d.yaw * Math.PI) / 180;
  const u = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const n = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const inward = ((room.x0 + room.x1) / 2 - d.x) * n.x + ((room.z0 + room.z1) / 2 - d.z) * n.z > 0 ? 1 : -1;
  const w = d.width ?? 1.2;
  const a = (angle * Math.PI) / 180;
  const x0 = d.x - (u.x * w) / 2;
  const z0 = d.z - (u.z * w) / 2;
  return { x0, z0, x1: x0 + (u.x * Math.cos(a) + inward * n.x * Math.sin(a)) * w, z1: z0 + (u.z * Math.cos(a) + inward * n.z * Math.sin(a)) * w };
}

function distToLeaf(x: number, z: number, l: Leaf): number {
  const vx = l.x1 - l.x0;
  const vz = l.z1 - l.z0;
  const t = Math.max(0, Math.min(1, ((x - l.x0) * vx + (z - l.z0) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(x - l.x0 - vx * t, z - l.z0 - vz * t);
}

/** 部屋の中で、体（LEAF_BODY）の中心を置ける格子点 */
class LeafGrid {
  private readonly nx: number;
  private readonly nz: number;
  private readonly free: Uint8Array;

  constructor(private readonly room: Rect, blockers: readonly Rect[]) {
    this.nx = Math.floor((room.x1 - room.x0) / LEAF_GRID) + 1;
    this.nz = Math.floor((room.z1 - room.z0) / LEAF_GRID) + 1;
    const { nx, nz } = this;
    this.free = new Uint8Array(nx * nz);
    // 壁の面（中心線から 0.1m）から体の半径だけ内側
    const edge = Math.ceil((0.1 + LEAF_BODY) / LEAF_GRID - 1e-6);
    for (let i = edge; i < nx - edge; i++) this.free.fill(1, i * nz + edge, i * nz + nz - edge);
    for (const b of blockers) this.eachNear(b, LEAF_BODY, (k, x, z) => {
      if (distPointToRect(x, z, b) < LEAF_BODY - 1e-6) this.free[k] = 0;
    });
  }

  /** 矩形 r を pad 広げた範囲の格子点 */
  private eachNear(r: Rect, pad: number, fn: (k: number, x: number, z: number) => void): void {
    const { room, nx, nz } = this;
    const i1 = Math.min(nx - 1, Math.floor((r.x1 + pad - room.x0) / LEAF_GRID));
    const j1 = Math.min(nz - 1, Math.floor((r.z1 + pad - room.z0) / LEAF_GRID));
    for (let i = Math.max(0, Math.ceil((r.x0 - pad - room.x0) / LEAF_GRID)); i <= i1; i++) {
      for (let j = Math.max(0, Math.ceil((r.z0 - pad - room.z0) / LEAF_GRID)); j <= j1; j++) {
        fn(i * nz + j, room.x0 + i * LEAF_GRID, room.z0 + j * LEAF_GRID);
      }
    }
  }

  /** 扉板を開いたときに、各開口の前（中心から 0.6m 以内）から行ける域の番号。前が分かれていればすべて返す */
  areas(leaf: Leaf, openings: readonly DoorDef[]): Set<number>[] {
    const { nx, nz } = this;
    // 0 = 立てない、1 = まだ、2 以上 = 域の番号
    const label = Int32Array.from(this.free);
    const box = { x0: Math.min(leaf.x0, leaf.x1), z0: Math.min(leaf.z0, leaf.z1), x1: Math.max(leaf.x0, leaf.x1), z1: Math.max(leaf.z0, leaf.z1) };
    this.eachNear(box, LEAF_BODY + LEAF_HALF, (k, x, z) => {
      if (distToLeaf(x, z, leaf) < LEAF_BODY + LEAF_HALF) label[k] = 0;
    });
    let next = 2;
    const stack: number[] = [];
    const visit = (k: number): void => {
      if (label[k] !== 1) return;
      label[k] = next;
      stack.push(k);
    };
    return openings.map((o) => {
      const set = new Set<number>();
      this.eachNear({ x0: o.x, z0: o.z, x1: o.x, z1: o.z }, 0.62, (k0, x, z) => {
        if (label[k0] === 0 || Math.hypot(x - o.x, z - o.z) >= 0.62) return;
        if (label[k0] === 1) {
          visit(k0);
          while (stack.length > 0) {
            const k = stack.pop()!;
            const j = k % nz;
            if (k >= nz) visit(k - nz);
            if (k < (nx - 1) * nz) visit(k + nz);
            if (j > 0) visit(k - 1);
            if (j < nz - 1) visit(k + 1);
          }
          next++;
        }
        set.add(label[k0]!);
      });
      return set;
    });
  }
}

/**
 * 箱 added を足しても、扉が 1 枚ずつ部屋の内側へ開いた状態（90 度と全開）で、開口の間を半径 0.3m で歩けるか。
 * もともと歩けなかった組は問わない。before / after は箱を足す前と後の障害物。
 * openings にはアーチや階段の口（maxAngle = 0）も入れてよい。箱の脇を人が通れるだけ離れた扉板は調べない。
 */
export function passesOpenLeaves(room: Rect, before: readonly Rect[], after: readonly Rect[], added: Rect, openings: readonly DoorDef[]): boolean {
  let was: LeafGrid | null = null;
  let now: LeafGrid | null = null;
  for (const d of openings) {
    if (d.maxAngle <= 0 || d.double) continue;
    for (const angle of [90, d.maxAngle]) {
      const leaf = leafInto(room, d, angle);
      let near = Infinity;
      for (let i = 0; i <= 8; i++) near = Math.min(near, distPointToRect(leaf.x0 + ((leaf.x1 - leaf.x0) * i) / 8, leaf.z0 + ((leaf.z1 - leaf.z0) * i) / 8, added));
      if (near > LEAF_BODY * 2 + 0.2) continue;
      now ??= new LeafGrid(room, after);
      was ??= new LeafGrid(room, before);
      const a = was.areas(leaf, openings);
      const b = now.areas(leaf, openings);
      const joined = (s: readonly Set<number>[], i: number, j: number): boolean => [...s[i]!].some((l) => s[j]!.has(l));
      for (let i = 0; i < openings.length; i++) for (let j = 0; j < i; j++) if (joined(a, i, j) && !joined(b, i, j)) return false;
    }
  }
  return true;
}
