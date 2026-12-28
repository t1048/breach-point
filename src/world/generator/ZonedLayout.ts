import type { BoxDef, DedicatedDoorDef, DoorDef, StairDef, ZonedRoomDef } from '../../core/types';
import { OpeningList, boxFromBounds, pickDoorCenter, snapLen, type DOpening, type DRoom } from './DedicatedCommon';
import { RetryGeneration } from './GraphPlanner';
import { EPS, inset, round3, sharedEdge, subtractRects, type LineAxis, type Rect } from './Layout';
import type { PlacementGrid } from './Placement';
import type { Rng } from './Rng';
import { mapBox, mapPoint, mapWindowYaw, type SiteFrame } from './SiteTransform';
import { OPENING_SIDE_PAD } from './SpatialSolver';

/**
 * 客用／従業員用に分かれた建物（客船・豪華客船・ホテル）の共通部品。
 * 乱数は渡された Rng だけを使い、置けないときは RetryGeneration を投げる（生成器が別の乱数で組み直す）。
 * 座標はすべて正準座標。設計は docs/design/guest-staff-zones.md の 3.1。
 */

/** 矩形の辺。x0 / x1 は Z 方向に延びる辺、z0 / z1 は X 方向に延びる辺 */
export type RectSide = 'x0' | 'x1' | 'z0' | 'z1';

/** 上階の床に空ける穴（階段の昇降口・吹き抜け） */
export interface FloorHole {
  floorY: number;
  rect: Rect;
  /** 昇降口のある辺（手すりを置かない） */
  openSide?: RectSide;
  /** openSide のうち開ける区間（辺に沿う座標）。省略時は辺の全長 */
  openSpan?: [number, number];
  /** 壁に接していて手すりの要らない辺 */
  wallSides?: readonly RectSide[];
}

/** 手すりの厚み。階段 2 列の間もこの幅だけ空ける */
export const STAIR_GAP = 0.1;
/** 階段室の両端の踊り場の最小の長さ（部屋の境界線から階段の端まで） */
export const MIN_LANDING = 1.8;
/** 階段の脇を人が通れる通路として残す最小の幅。これ未満の余りは階段の幅に足して、詰まる溝を作らない */
const MIN_SIDE_PASSAGE = 0.8;
/** 向かい合う扉・同じ壁の扉どうしの、開口の端の間隔 */
const DOOR_STAGGER = 0.4;

const alongX = (side: RectSide): boolean => side === 'z0' || side === 'z1';
const sameLevel = (a: number, b: number): boolean => Math.abs(a - b) < EPS;

/** 必須数（minCount）を満たしてから、重み付きで count 個まで選ぶ。used を渡すと層や帯をまたいで maxCount を守る。 */
export function pickZonedDefs(rng: Rng, defs: readonly ZonedRoomDef[], count: number, used: Map<string, number> = new Map()): ZonedRoomDef[] {
  const out: ZonedRoomDef[] = [];
  const take = (d: ZonedRoomDef): void => {
    out.push(d);
    used.set(d.id, (used.get(d.id) ?? 0) + 1);
  };
  for (const d of defs) {
    while ((used.get(d.id) ?? 0) < d.minCount && out.length < count) take(d);
  }
  while (out.length < count) {
    const next = rng.weighted(
      defs.filter((d) => (used.get(d.id) ?? 0) < d.maxCount),
      (d) => d.weight,
    );
    if (!next) break;
    take(next);
  }
  return out;
}

/**
 * 長さ total を defs の各室へ、幅の範囲を目安に配分する。合計は total に一致し、各室は minLen 以上。
 * 格子に乗らない端数は最後の室が吸収する。収まらなければ null。
 */
export function splitBand(rng: Rng, defs: readonly ZonedRoomDef[], total: number, snap: number, minLen: number): number[] | null {
  const n = defs.length;
  if (n === 0 || total < n * minLen - EPS) return null;
  const ws = defs.map((d) => Math.max(snapLen(rng, d.width, snap), round3(Math.ceil(minLen / snap - EPS) * snap)));
  let diff = round3(total - ws.reduce((a, b) => a + b, 0));
  const last = n - 1;
  const maxSteps = (Math.ceil(Math.abs(diff) / snap) + 2) * n;
  for (let i = 0; i < maxSteps && Math.abs(diff) > EPS; i++) {
    if (Math.abs(diff) < snap - EPS && ws[last]! + diff >= minLen - EPS) {
      ws[last] = round3(ws[last]! + diff);
      return ws;
    }
    const k = i % n;
    if (diff > 0) {
      ws[k] = round3(ws[k]! + snap);
      diff = round3(diff - snap);
    } else if (ws[k]! - snap >= minLen - EPS) {
      ws[k] = round3(ws[k]! - snap);
      diff = round3(diff + snap);
    }
  }
  return Math.abs(diff) > EPS ? null : ws;
}

export interface RoomRowOptions {
  rng: Rng;
  ops: OpeningList;
  /** 並べる部屋（この順に lo → hi へ置く）。長さが足りなければ必須（minCount）でないものを後ろから減らす */
  defs: readonly ZonedRoomDef[];
  floorY: number;
  /** 部屋を並べる帯。並び軸は doorSide で決まる（z0 / z1 なら X 方向、x0 / x1 なら Z 方向） */
  band: Rect;
  /** 廊下に接する辺 */
  doorSide: RectSide;
  /** 廊下（扉の相手） */
  corridor: DRoom;
  /** 部屋 ID の接尾辞。建物の中で列ごとに変える（`<定義 ID>_<idTag>_<番号>`） */
  idTag: string;
  door: DedicatedDoorDef;
  wallT: number;
  snap: number;
  minLen: number;
  /** 廊下側に扉を置けない区間（並び軸の座標） */
  forbid?: readonly [number, number][];
  /** 廊下の向かいの扉の中心。開き代が重ならないように、できるだけずらす */
  avoid?: readonly number[];
  /** 隣り合う同じゾーンの部屋を扉でつなぐ確率。省略時 0 */
  linkChance?: number;
}

/** 帯に部屋を隙間なく並べ、各室に廊下への扉を付ける。廊下側に置けない室は同じゾーンの隣室から入る。 */
export function populateRoomRow(o: RoomRowOptions): DRoom[] {
  const { rng, band, door, wallT, snap } = o;
  const rowX = alongX(o.doorSide);
  const [lo, hi] = rowX ? [band.x0, band.x1] : [band.z0, band.z1];
  const [cross0, cross1] = rowX ? [band.z0, band.z1] : [band.x0, band.x1];
  const total = round3(hi - lo);

  const defs = [...o.defs];
  let lens = splitBand(rng, defs, total, snap, o.minLen);
  while (!lens) {
    let drop = defs.length - 1;
    while (drop >= 0 && defs.filter((d) => d.id === defs[drop]!.id).length <= defs[drop]!.minCount) drop--;
    if (drop < 0 || defs.length <= 1) throw new RetryGeneration(`${o.idTag} の部屋割りが合いません`);
    defs.splice(drop, 1);
    lens = splitBand(rng, defs, total, snap, o.minLen);
  }

  let cursor = lo;
  const rooms = defs.map((def, i): DRoom => {
    const a = cursor;
    const b = i === defs.length - 1 ? hi : round3(a + lens[i]!);
    cursor = b;
    return {
      id: `${def.id}_${o.idTag}_${i}`,
      name: def.name,
      floorY: o.floorY,
      rect: rowX ? { x0: a, x1: b, z0: cross0, z1: cross1 } : { x0: cross0, x1: cross1, z0: a, z1: b },
      outdoor: false,
      spawnWeight: def.spawnWeight,
      ...(def.floorMaterial !== undefined ? { floorMaterial: def.floorMaterial } : {}),
      zone: def.zone,
      furniture: def.furniture,
    };
  });
  const spanOf = (r: DRoom): [number, number] => (rowX ? [r.rect.x0, r.rect.x1] : [r.rect.z0, r.rect.z1]);
  const wallAxis: LineAxis = rowX ? 'x' : 'z';
  const crossAxis: LineAxis = rowX ? 'z' : 'x';
  const avoid = o.avoid ?? [];

  const linked = new Set<number>();
  rooms.forEach((r, i) => {
    const c = pickSpacedCenter(rng, freeSpans(spanOf(r), o.forbid ?? []), door, wallT, snap, avoid);
    if (c === null) return;
    o.ops.add(o.floorY, wallAxis, band[o.doorSide], c, door.width, r.id, o.corridor.id);
    linked.add(i);
  });

  /** 部屋 i と i + 1 の仕切り壁に扉を付ける */
  const linkPair = (i: number): boolean => {
    const c = pickDoorCenter(rng, cross0, cross1, door.width, wallT, door.margin, snap);
    if (c === null) return false;
    o.ops.add(o.floorY, crossAxis, spanOf(rooms[i]!)[1], c, door.width, rooms[i]!.id, rooms[i + 1]!.id);
    return true;
  };
  const joined = new Set<number>();
  for (let grew = true; grew && linked.size < rooms.length; ) {
    grew = false;
    for (let i = 0; i < rooms.length; i++) {
      if (linked.has(i)) continue;
      const j = [i - 1, i + 1].find((k) => linked.has(k) && rooms[k]!.zone === rooms[i]!.zone);
      if (j === undefined || !linkPair(Math.min(i, j))) continue;
      joined.add(Math.min(i, j));
      linked.add(i);
      grew = true;
    }
  }
  const missing = rooms.find((_, i) => !linked.has(i));
  if (missing) throw new RetryGeneration(`${missing.id} に扉を置けません`);

  const chance = o.linkChance ?? 0;
  for (let i = 0; chance > 0 && i + 1 < rooms.length; i++) {
    if (joined.has(i) || rooms[i]!.zone !== rooms[i + 1]!.zone) continue;
    if (rng.chance(chance)) linkPair(i);
  }
  return rooms;
}

/** 区間 span から禁止区間を除いた残り（長い順） */
function freeSpans(span: readonly [number, number], forbid: readonly (readonly [number, number])[]): [number, number][] {
  let free: [number, number][] = [[span[0], span[1]]];
  for (const [b0, b1] of forbid) {
    free = free.flatMap(([a, b]): [number, number][] => {
      if (b1 <= a || b0 >= b) return [[a, b]];
      const rest: [number, number][] = [];
      if (b0 > a) rest.push([a, b0]);
      if (b1 < b) rest.push([b1, b]);
      return rest;
    });
  }
  return free.sort((p, q) => q[1] - q[0] - (p[1] - p[0]));
}

/** 長い区間から順に扉の中心を選ぶ。avoid から離せなければ、離れていない候補をそのまま使う。 */
function pickSpacedCenter(
  rng: Rng,
  spans: readonly (readonly [number, number])[],
  door: DedicatedDoorDef,
  wallT: number,
  snap: number,
  avoid: readonly number[],
): number | null {
  let fallback: number | null = null;
  for (const [a, b] of spans) {
    for (let k = 0; k < 16; k++) {
      const c = pickDoorCenter(rng, a, b, door.width, wallT, door.margin, snap);
      if (c === null) break;
      if (avoid.every((v) => Math.abs(v - c) >= door.width + DOOR_STAGGER)) return c;
      fallback ??= c;
    }
  }
  return fallback;
}

/**
 * 客用側と従業員側の境界線 wallCoord に、立入禁止の扉（restricted）を targetCount 枚まで置く。
 * 扉は、境界線で接している部屋の組ごとに 1 枚。つなぎたい部屋（廊下・通路）だけを渡すこと。
 * axis は壁の延びる向き（'z' なら x = wallCoord の壁）。戻り値は置いた枚数（1 枚も置けなければ RetryGeneration）。
 */
export function connectZoneBoundary(
  rng: Rng,
  ops: OpeningList,
  floorY: number,
  axis: LineAxis,
  wallCoord: number,
  guestRooms: readonly DRoom[],
  staffRooms: readonly DRoom[],
  door: DedicatedDoorDef,
  wallT: number,
  snap: number,
  targetCount: number,
): number {
  const pairs: { guest: DRoom; staff: DRoom; lo: number; hi: number }[] = [];
  for (const guest of guestRooms) {
    if (!sameLevel(guest.floorY, floorY)) continue;
    for (const staff of staffRooms) {
      if (!sameLevel(staff.floorY, floorY)) continue;
      const e = sharedEdge(guest.rect, staff.rect);
      if (e && e.axis === axis && Math.abs(e.c - wallCoord) < EPS) pairs.push({ guest, staff, lo: e.lo, hi: e.hi });
    }
  }
  let placed = 0;
  for (const p of rng.shuffle(pairs)) {
    if (placed >= targetCount) break;
    const taken = ops.list
      .filter((op) => sameLevel(op.floorY, floorY) && op.axis === axis && Math.abs(op.c - wallCoord) < EPS)
      .map((op): [number, number] => [op.center - op.width / 2, op.center + op.width / 2]);
    const c = pickSpacedCenter(rng, freeSpans([p.lo, p.hi], taken), door, wallT, snap, []);
    if (c === null) continue;
    const op: DOpening = ops.add(floorY, axis, wallCoord, c, door.width, p.guest.id, p.staff.id);
    op.restricted = true;
    placed++;
  }
  if (placed === 0) throw new RetryGeneration('客用と従業員用の境界に扉を置けません');
  return placed;
}

export interface StairCoreOptions {
  /** 階段室の ID の接頭辞（部屋は `<id>_<番号>f`、階段は `<id>_flight_<番号>`） */
  id: string;
  name: string;
  zone: 'guest' | 'staff';
  floorMaterial: string;
  /** つなぐ床の高さ（下から順に 2〜3 層）。間隔は steps × rise */
  floorYs: readonly number[];
  /** 階段室の矩形（部屋の境界線）。全層で共通の範囲 */
  rect: Rect;
  /** 層によって階段室が rect より広いときの、層ごとの部屋の矩形（rect を含むこと） */
  floorRects?: readonly Rect[];
  /** 廊下に接する辺。階段はこの辺と平行に延び、1 本目を反対側の壁沿い、2 本目をその廊下側に置く */
  doorSide: RectSide;
  /** 1 本目の上る向き（doorSide に沿う軸の + / -）。2 本目は逆向き */
  dir: 1 | -1;
  steps: number;
  rise: number;
  run: number;
  /** 階段 1 本の最小の幅。脇に通路が取れない余りは幅に足す */
  width: number;
  wallT: number;
  grid: PlacementGrid;
}

/** 階段室の扉を置ける区間。階段の昇り口・降り口につながる踊り場だけ */
export interface StairDoorSpan {
  floorY: number;
  roomId: string;
  /** 扉を置く壁の向きと位置 */
  axis: LineAxis;
  c: number;
  lo: number;
  hi: number;
  /** 扉の蝶番を置く端（階段から遠い側）。階段側に付けると、開いた扉板が昇降口をふさぐ */
  hingeAt: 'lo' | 'hi';
}

export interface StairCore {
  stairs: StairDef[];
  holes: FloorHole[];
  rooms: DRoom[];
  links: { a: string; b: string }[];
  /** 層ごとに 1 つ（floorYs と同じ順） */
  doorSpans: StairDoorSpan[];
}

/**
 * 廊下から独立した階段室。2 層なら 1 本、3 層なら 2 本を左右に並べ、2 本目は 1 本目の上端の踊り場から逆向きに上る。
 * 段の当たりは床から段の上面まで詰まった箱なので、同じ列に重ねると下の階段の出口がふさがる。
 */
export function addStairCore(o: StairCoreOptions): StairCore {
  const { floorYs, rect, doorSide, dir } = o;
  const flights = floorYs.length - 1;
  if (flights < 1 || flights > 2) throw new Error(`addStairCore(${o.id}): 層は 2〜3 にしてください`);
  const H = round3(o.steps * o.rise);
  for (let i = 0; i < flights; i++) {
    if (Math.abs(floorYs[i + 1]! - floorYs[i]! - H) > 1e-3) throw new Error(`addStairCore(${o.id}): 層の間隔が階段の高さ ${H} と合いません`);
  }
  const roomRects = floorYs.map((_, i) => o.floorRects?.[i] ?? rect);
  for (const r of roomRects) {
    if (r.x0 > rect.x0 + EPS || r.z0 > rect.z0 + EPS || r.x1 < rect.x1 - EPS || r.z1 < rect.z1 - EPS) {
      throw new Error(`addStairCore(${o.id}): 層の部屋が階段室の範囲を含んでいません`);
    }
  }

  // 階段に沿う方向 = a（along）、横切る方向 = c（cross）
  const isX = alongX(doorSide);
  const a0 = isX ? rect.x0 : rect.z0;
  const a1 = isX ? rect.x1 : rect.z1;
  const flightL = round3(o.steps * o.run);
  if (a1 - a0 < flightL + 2 * MIN_LANDING - EPS) throw new RetryGeneration(`${o.name}の長さが足りません`);
  const f0 = round3((a0 + a1 - flightL) / 2);
  const f1 = round3(f0 + flightL);

  // 廊下の反対側の壁から順に [1 本目][隙間][2 本目]。余りは廊下側の通路にし、通れない幅なら階段に足す
  const inner = inset(rect, o.wallT / 2);
  const c0 = isX ? inner.z0 : inner.x0;
  const c1 = isX ? inner.z1 : inner.x1;
  const net = round3(c1 - c0 - (flights - 1) * STAIR_GAP);
  if (net < flights * o.width - EPS) throw new RetryGeneration(`${o.name}の幅が足りません`);
  const passage = net - flights * o.width - STAIR_GAP >= MIN_SIDE_PASSAGE - EPS;
  const width = passage ? o.width : round3(net / flights);
  const doorAtHi = doorSide === 'x1' || doorSide === 'z1';
  const laneOf = (i: number): [number, number] => {
    const d0 = i * (width + STAIR_GAP);
    return doorAtHi ? [round3(c0 + d0), round3(c0 + d0 + width)] : [round3(c1 - d0 - width), round3(c1 - d0)];
  };
  const toRect = (la: number, ha: number, lc: number, hc: number): Rect => (isX ? { x0: la, x1: ha, z0: lc, z1: hc } : { x0: lc, x1: hc, z0: la, z1: ha });
  const endSide = (atHi: boolean): RectSide => (isX ? (atHi ? 'x1' : 'x0') : atHi ? 'z1' : 'z0');

  const rooms = floorYs.map((fy, i): DRoom => ({
    id: `${o.id}_${i + 1}f`,
    name: o.name,
    floorY: round3(fy),
    rect: { ...roomRects[i]! },
    outdoor: false,
    spawnWeight: 0,
    floorMaterial: o.floorMaterial,
    isStair: true,
    zone: o.zone,
    furniture: [],
  }));
  for (const r of rooms) o.grid.addKeepOut(r.rect, r.floorY);

  const stairs: StairDef[] = [];
  const holes: FloorHole[] = [];
  for (let i = 0; i < flights; i++) {
    const up = (i === 0 ? dir : -dir) as 1 | -1;
    const [l0, l1] = laneOf(i);
    const hole = toRect(f0, f1, l0, l1);
    const base = rooms[i]!.floorY;
    const stair: StairDef = {
      id: `${o.id}_flight_${i + 1}`,
      x: round3((hole.x0 + hole.x1) / 2),
      z: round3((hole.z0 + hole.z1) / 2),
      // yaw 0 は -Z へ上る（270 = +X、90 = -X、180 = +Z）
      yaw: isX ? (up === 1 ? 270 : 90) : up === 1 ? 180 : 0,
      width,
      steps: o.steps,
      rise: o.rise,
      run: o.run,
    };
    if (base !== 0) stair.y = base;
    stairs.push(stair);
    const upper = rooms[i + 1]!;
    const wallSides = (['x0', 'x1', 'z0', 'z1'] as const).filter((s) => Math.abs(hole[s] - upper.rect[s]) <= o.wallT / 2 + EPS);
    holes.push({ floorY: upper.floorY, rect: hole, openSide: endSide(up === 1), wallSides });
  }

  // 1 本目の下端側の踊り場（最下層と 3 層目）と、上端側の踊り場（2 層目）
  const doorSpans = rooms.map((r, i): StairDoorSpan => {
    const atHi = (i % 2 === 1) === (dir === 1);
    const lo = isX ? r.rect.x0 : r.rect.z0;
    const hi = isX ? r.rect.x1 : r.rect.z1;
    return {
      floorY: r.floorY,
      roomId: r.id,
      axis: isX ? 'x' : 'z',
      c: r.rect[doorSide],
      lo: atHi ? f1 : lo,
      hi: atHi ? hi : f0,
      hingeAt: atHi ? 'hi' : 'lo',
    };
  });
  const links = rooms.slice(1).map((r, i) => ({ a: rooms[i]!.id, b: r.id }));
  return { stairs, holes, rooms, links, doorSpans };
}

/**
 * 階段室の扉の蝶番を、階段から遠い側へそろえる。openingsToDoors の後、敷地変換（mapDoor）の前に呼ぶ。
 * openingsToDoors は蝶番の側を乱数で決めるため、そのままだと開いた扉板が昇降口をふさぐことがある。
 */
export function hingeStairDoors(doors: readonly DoorDef[], cores: readonly StairCore[]): DoorDef[] {
  const spans = cores.flatMap((c) => c.doorSpans);
  return doors.map((d) => {
    const s = spans.find((sp) => {
      if (!sameLevel(sp.floorY, d.y ?? 0)) return false;
      const [along, across] = sp.axis === 'x' ? [d.x, d.z] : [d.z, d.x];
      return Math.abs(across - sp.c) < EPS && along > sp.lo && along < sp.hi;
    });
    if (!s) return d;
    // 蝶番 → 取っ手の向きは、yaw 0 = +X、180 = -X、270 = +Z、90 = -Z
    const yaw = s.axis === 'x' ? (s.hingeAt === 'lo' ? 0 : 180) : s.hingeAt === 'lo' ? 270 : 90;
    return { ...d, yaw };
  });
}

/** 向かい合う扉どうしの蝶番を気にする距離（中心の間） */
const OPPOSITE_REACH = 3;

/**
 * 廊下を挟んで近くに向かい合う扉は、蝶番を互いに遠い側へ付ける。両方が廊下へ開いても扉板が交差せず、間を通れる。
 * hingeStairDoors の後、敷地変換（mapDoor）の前に呼ぶ。階段室の扉と両開きの扉はそのまま。廊下は X 方向に延びるものだけを渡す。
 */
export function hingeAwayFromOpposite(doors: readonly DoorDef[], corridors: readonly DRoom[], cores: readonly StairCore[]): DoorDef[] {
  const isStair = (d: DoorDef): boolean =>
    cores.some((c) => c.doorSpans.some((s) => s.axis === 'x' && sameLevel(s.floorY, d.y ?? 0) && Math.abs(d.z - s.c) < EPS && d.x > s.lo && d.x < s.hi));
  const out = [...doors];
  for (const room of corridors) {
    const { x0, x1, z0, z1 } = room.rect;
    const on = (c: number): number[] =>
      doors.flatMap((d, i) => (sameLevel(d.y ?? 0, room.floorY) && d.yaw % 180 === 0 && Math.abs(d.z - c) < EPS && d.x > x0 && d.x < x1 ? [i] : []));
    const sides = [on(z0), on(z1)] as const;
    sides.forEach((mine, k) => {
      for (const i of mine) {
        const d = doors[i]!;
        if (d.double || isStair(d)) continue;
        const near = sides[1 - k]!.map((j) => doors[j]!.x - d.x).sort((p, q) => Math.abs(p) - Math.abs(q))[0];
        if (near === undefined || Math.abs(near) > OPPOSITE_REACH) continue;
        // 蝶番 → 取っ手の向きは、yaw 0 = +X（蝶番は低い側）、180 = -X
        const hingeHigh = Math.abs(near) < EPS ? k === 1 : near < 0;
        out[i] = { ...d, yaw: hingeHigh ? 180 : 0 };
      }
    });
  }
  return out;
}

/** 扉の前で家具を置かない範囲の、扉の中心からの半幅。全開（90 度超）の扉板の先端は、蝶番より外へ振れる */
export function doorKeepOutHalf(width: number, maxAngle: number): number {
  const overswing = width * Math.max(0, -Math.cos((maxAngle * Math.PI) / 180));
  return width / 2 + Math.max(OPENING_SIDE_PAD, overswing + 0.08);
}

/** 部屋の 4 辺（z0, z1, x0, x1）に背を付けた家具の、正面が部屋の内側を向く yaw */
export const INWARD_YAW = [0, 180, 90, 270] as const;

/**
 * 抽選で置いた家具（yaw なし）に向きを付ける。什器の正面はローカル +Z。
 * 壁際・隅の家具は背を壁に付け、中央の家具は幅の向きだけを合わせる（縦横を入れ替えたまま描くと形がゆがむ）。
 * 箱は幅・奥行きを家具の向きのまま持ち直すので、当たりの範囲は変わらない。敷地変換は mapFurniture で行う。
 */
export function orientFurniture(covers: BoxDef[], furnitureOf: ReadonlyMap<DRoom, DRoom['furniture']>, wallT: number): void {
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;
  for (const [room, furniture] of furnitureOf) {
    if (room.outdoor) continue;
    const it = inset(room.rect, wallT / 2 + 0.04);
    for (let i = 0; i < covers.length; i++) {
      const c = covers[i]!;
      if (c.yaw !== undefined || !sameLevel(c.y ?? 0, room.floorY)) continue;
      if (c.x < room.rect.x0 || c.x > room.rect.x1 || c.z < room.rect.z0 || c.z > room.rect.z1) continue;
      const f = furniture.find((d) => d.id === c.prop);
      if (!f) continue;
      const fits = (turned: boolean): boolean => near(c.width, turned ? f.depth : f.width) && near(c.depth, turned ? f.width : f.depth);
      if (f.place === 'center') {
        covers[i] = { ...c, width: f.width, depth: f.depth, yaw: fits(false) ? 0 : 90 };
        continue;
      }
      const touches = [near(c.z - c.depth / 2, it.z0), near(c.z + c.depth / 2, it.z1), near(c.x - c.width / 2, it.x0), near(c.x + c.width / 2, it.x1)];
      // 隅では 2 辺に接するので、箱の寸法が合う辺を背にする
      const side = touches.findIndex((hit, k) => hit && fits(k >= 2));
      if (side >= 0) covers[i] = { ...c, width: f.width, depth: f.depth, yaw: INWARD_YAW[side]! };
    }
  }
}

/**
 * 家具・什器の箱を敷地の向きへ写す。家具の yaw は正面の向き（(sin, cos)。窓と同じ決まり）なので、
 * 扉の接線の決まりを使う mapBox で写すと、左右反転のとき逆を向く。
 */
export function mapFurniture(f: SiteFrame, b: BoxDef): BoxDef {
  if (b.yaw === undefined) return mapBox(f, b);
  const p = mapPoint(f, b.x, b.z);
  return { ...b, x: p.x, z: p.z, yaw: mapWindowYaw(f, b.yaw) };
}

/** 各室の床スラブを、その層の穴（階段の昇降口・吹き抜け）を抜いて返す。上面が floorY。 */
export function subtractFloorHoles(
  rooms: readonly DRoom[],
  holesByFloor: ReadonlyMap<number, readonly Rect[]>,
  slabThickness: number,
  defaultMat: (r: DRoom) => string,
): BoxDef[] {
  const out: BoxDef[] = [];
  for (const r of rooms) {
    const holes = [...holesByFloor].filter(([fy]) => sameLevel(fy, r.floorY)).flatMap(([, list]) => list);
    for (const p of subtractRects(r.rect, holes)) {
      if (p.x1 - p.x0 < 0.02 || p.z1 - p.z0 < 0.02) continue;
      out.push(boxFromBounds(p.x0, p.x1, p.z0, p.z1, round3(r.floorY - slabThickness), slabThickness, r.floorMaterial ?? defaultMat(r)));
    }
  }
  return out;
}

/**
 * 穴の縁の手すり。穴の外側に置き、昇降口（openSide の openSpan）と壁に接する辺は空ける。
 * 戻り値は covers に入れる（prop: 'rail' は射撃・視線・投擲を通し、人だけを止める）。
 */
export function addHoleRailings(holes: readonly FloorHole[], railH: number, railT: number): BoxDef[] {
  const out: BoxDef[] = [];
  for (const h of holes) {
    const { x0, x1, z0, z1 } = h.rect;
    const walled = (s: RectSide): boolean => h.wallSides?.includes(s) ?? false;
    const push = (rx0: number, rx1: number, rz0: number, rz1: number): void => {
      if (rx1 - rx0 < 0.05 || rz1 - rz0 < 0.05) return;
      out.push({ ...boxFromBounds(rx0, rx1, rz0, rz1, h.floorY, railH), prop: 'rail' });
    };
    // X 方向の手すりが角を受け持つ。昇降口の側へは延ばさない（通り道を狭めない）
    const ext = (s: RectSide): number => (walled(s) || h.openSide === s ? 0 : railT);
    for (const side of ['x0', 'x1', 'z0', 'z1'] as const) {
      if (walled(side)) continue;
      const isX = alongX(side);
      const lo = isX ? x0 - ext('x0') : z0;
      const hi = isX ? x1 + ext('x1') : z1;
      let runs: [number, number][] = [[lo, hi]];
      if (h.openSide === side) runs = h.openSpan ? freeSpans([lo, hi], [h.openSpan]) : [];
      for (const [p, q] of runs) {
        if (side === 'x0') push(x0 - railT, x0, p, q);
        else if (side === 'x1') push(x1, x1 + railT, p, q);
        else if (side === 'z0') push(p, q, z0 - railT, z0);
        else push(p, q, z1, z1 + railT);
      }
    }
  }
  return out;
}
