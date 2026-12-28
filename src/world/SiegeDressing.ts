import type {
  BoxDef,
  DoorDef,
  EntityDef,
  MapData,
  RoomDef,
  SiegeDressingConfig,
  SiegeDressingInfo,
  SiegeFormation,
  SiegeFormationKind,
  SiegeScale,
  StairDef,
} from '../core/types';
import { applyMissionRoster } from '../rules/MissionRoster';
import { inset, rectContainsPoint, rectsOverlap, round3, type Rect } from './generator/Layout';
import { makesTightWallSlot, PROP_CLOSED_GAP, PROP_PASS_GAP } from './generator/Placement';
import { normalizeSeed, Rng } from './generator/Rng';
import { motifById } from './Motif';
import { blocked, buildOpeningKeepOuts, crowdsPerson, distPointToRect, isToiletId, onRectBoundary, passesOpenLeaves, rectOf, roomOpenings, roomReach, sameFloor, xzOf } from './PropClearance';

/**
 * 立てこもりの家具配置。家具を倒して・積んで作った盾を、突入口から見える部屋と容疑者のいる部屋に置く。
 *
 * - 変えるのは covers だけ（間取り・人物・扉はそのまま）。乱数はマップのシードから作る。
 * - 盾はローカル +Z が敵（その部屋に最初に入ってくる開口）側。
 * - 設計と検査の理由: docs/design/siege-dressing.md
 */

/** SiegePerimeter（0x51e6e）・MotifScenes（0x51e11e）・EntryStaging とは別の乱数の列 */
const SEED_SALT = 0x2d9c4b;

interface ShieldDims {
  width: number;
  depth: number;
  height: number;
}
type ShieldProp =
  | 'tipped_table'
  | 'tipped_desk'
  | 'tipped_low_table'
  | 'shoved_sofa'
  | 'stacked_chairs'
  | 'toppled_shelf'
  | 'stacked_boxes'
  | 'propped_mattress';

/** 高さ 0.94 = しゃがんで越しに撃つ、1.2 = 立って隠れる（間の高さはどちらの AI にも合わない）、1.9 = 窓をふさぐ */
const SHIELDS: Readonly<Record<ShieldProp, ShieldDims>> = {
  tipped_table: { width: 1.6, depth: 0.45, height: 0.94 },
  tipped_desk: { width: 1.4, depth: 0.45, height: 0.94 },
  tipped_low_table: { width: 1.2, depth: 0.4, height: 0.94 },
  shoved_sofa: { width: 1.8, depth: 0.8, height: 0.94 },
  stacked_chairs: { width: 1.2, depth: 0.6, height: 0.94 },
  toppled_shelf: { width: 1.6, depth: 0.5, height: 1.2 },
  stacked_boxes: { width: 1.2, depth: 0.6, height: 1.2 },
  propped_mattress: { width: 1.4, depth: 0.3, height: 1.9 },
};
export const SIEGE_SHIELD_PROPS: ReadonlySet<string> = new Set(Object.keys(SHIELDS));

/** 元の家具 → 盾。ここに無い家具（固定の什器・列柱・大学の講義机など）は動かさない。 */
const SOURCES: ReadonlyMap<string, ShieldProp> = new Map<string, ShieldProp>([
  ['table', 'tipped_table'],
  ['dining_table', 'tipped_table'],
  ['conf_table', 'tipped_table'],
  ['banquet_table', 'tipped_table'],
  ['desk', 'tipped_desk'],
  ['exec_desk', 'tipped_desk'],
  ['comm_desk', 'tipped_desk'],
  ['low_table', 'tipped_low_table'],
  ['coffee_table', 'tipped_low_table'],
  ['sofa', 'shoved_sofa'],
  ['shelf', 'toppled_shelf'],
  ['bookshelf', 'toppled_shelf'],
  ['metal_rack', 'toppled_shelf'],
  ['tool_shelf', 'toppled_shelf'],
  ['file_cabinet', 'toppled_shelf'],
  ['chair', 'stacked_chairs'],
  ['crates', 'stacked_boxes'],
]);
/** 機内の座席は床に固定されている */
const FIXED_IN_AIRCRAFT: ReadonlySet<string> = new Set(['sofa', 'chair']);
/** 建物の目玉なので、最後の 1 個は残す */
const KEEP_ONE: ReadonlySet<string> = new Set(['banquet_table']);
/** 床に固定した講義机の部屋。箱や椅子の山より、近くから運び込んだ机・棚を使う */
const LECTURE_PROPS: ReadonlySet<string> = new Set(['lecture_desk_row', 'blackboard']);

const METAL_SOURCES: ReadonlySet<string> = new Set(['metal_rack', 'tool_shelf', 'file_cabinet']);
/** 盾の部品が色の系統として読む材質（SceneryBarricade の familyOf と揃える） */
const SHIELD_MATERIALS: ReadonlySet<string> = new Set([
  'metal', 'corrugated', 'panel', 'plaster', 'linoleum', 'ceiling', 'concrete', 'marble', 'tile', 'wood',
]);

/** 部屋の矩形は壁の中心線なので、内壁の面まで縮める */
const WALL_INSET = 0.12;
const SHIELD_GAP = PROP_PASS_GAP;
const POST_BEHIND = 0.45;
const POST_RADIUS = 0.32;
const POST_WALL_CLEAR = 0.3;
/** 持ち場どうし・ほかの人との最小の間隔 */
const POST_SEPARATION = 0.7;
const ITEM_CLEAR = 0.3;
const WALL_HUG = 0.02;
const MIN_ROOM_SIDE = 1.9;
const MAX_ENTRY_HOP = 4;
const SINGLE_MAX_POINTS = 160;
const ROW_PITCH = 2.65;
/** 足した箱・椅子の山を 2 つ並べるときの間隔（幅 1.2 + 人が通れる 0.9 + 丸めの余裕） */
const PILE_PITCH = 2.15;
/** 家具の無い広い部屋（㎡）。倒した棚・机の形も足し、2 つ目を前後にずらした所まで探す */
const WIDE_ROOM_AREA = 40;
const PAIR_SIDES: readonly number[] = [PILE_PITCH, -PILE_PITCH, 2.6, -2.6, 3.2, -3.2, 4, -4, 1.6, -1.6, 1.2, -1.2];
const PAIR_DEPTHS: readonly number[] = [0, 0.8, 1.6, 2.4, 3.2, -1.6, -2.4];
const GATE_WIDTH = 1.2;
/** 体（幅 0.56）が隠れる最小の幅 */
const MIN_SHIELD_WIDTH = 0.9;
const ROW_DISTS: readonly number[] = [4, 3.5, 4.5, 3, 5, 5.5, 6];
const SUSPECT_ROOM_LIMIT: Readonly<Record<SiegeScale, number>> = { small: 1, medium: 2, large: 3 };
const STRONGHOLD_TRIES = 4;

interface Dir {
  x: number;
  z: number;
}
interface Point {
  x: number;
  z: number;
}

/** 部屋どうしをつなぐ開口（扉・連絡口・階段）。a・b が null なら屋外の空き地。 */
interface Passage extends Point {
  a: RoomDef | null;
  b: RoomDef | null;
  /** 階段だけ: 両端の点（a 側・b 側）と、a から b へ進む向き */
  stair?: { atA: Point; atB: Point; dir: Dir };
}

interface RoomInfo {
  room: RoomDef;
  y: number;
  rect: Rect;
  inner: Rect;
  shortSide: number;
  area: number;
  hop: number;
  /** この部屋に最初に入ってくる開口の位置と、そこから部屋の内側へ向かう向き */
  via: Point;
  v: Dir;
  suspects: number;
  hostages: number;
  usable: boolean;
  /** 部屋の中の手すり・腰壁・仕切り */
  innerWalls: Rect[];
  stairRects: Rect[];
  openings: DoorDef[];
  neighbors: RoomDef[];
  /** 床に固定した講義机の部屋 */
  lecture: boolean;
}

interface Source {
  box: BoxDef;
  shield: ShieldProp;
  /** false = 隣の部屋にある（材質だけ写し、取り除かない） */
  remove: boolean;
}

interface Placed {
  box: BoxDef;
  info: RoomInfo;
  post: Point | null;
  /** 敵側 */
  n: Dir;
  /** false = 部屋に家具が無く、足した箱・椅子の山 */
  fromFurniture: boolean;
}

interface Candidate {
  prop: ShieldProp;
  source: Source | null;
}

/** 家具が足りないときに足す山。null = 足さない（家具だけで置けるか試す） */
type Filler = 'stacked_boxes' | 'stacked_chairs' | null;
const otherFiller = (f: Filler): Filler => (f === null ? null : f === 'stacked_boxes' ? 'stacked_chairs' : 'stacked_boxes');
const opposite = (d: Dir): Dir => ({ x: -d.x, z: -d.z });

function yawOf(n: Dir): number {
  if (Math.abs(n.z) > Math.abs(n.x)) return n.z > 0 ? 0 : 180;
  return n.x > 0 ? 90 : 270;
}

const snap = (v: number): number => round3(Math.round(v * 20) / 20);

/** 点を含む同じ階の部屋。入れ子・重なりは小さい方。 */
function roomAt(rooms: readonly RoomDef[], x: number, z: number, y: number): RoomDef | null {
  let best: RoomDef | null = null;
  let bestArea = Infinity;
  for (const r of rooms) {
    if (!sameFloor(r.floorY ?? 0, y) || !rectContainsPoint(rectOf(r), x, z)) continue;
    const area = r.width * r.depth;
    if (area < bestArea) {
      best = r;
      bestArea = area;
    }
  }
  return best;
}

export function siegeScaleOf(mapId: string): SiegeScale {
  if (mapId.includes('small') || mapId.includes('compact')) return 'small';
  return mapId.includes('embassy') ? 'large' : 'medium';
}

function shieldMaterial(prop: ShieldProp, source: BoxDef | null, motif: MapData['motif']): string {
  if (source?.prop && METAL_SOURCES.has(source.prop)) return 'metal';
  if (source?.material && SHIELD_MATERIALS.has(source.material)) return source.material;
  if (!motif || motif === 'residence') return 'wood';
  const p = motifById(motif).props;
  if (prop === 'tipped_table' || prop === 'tipped_desk' || prop === 'tipped_low_table') return p.counter;
  return prop === 'toppled_shelf' ? p.tall : p.misc;
}

// ---------------------------------------------------------------- 部屋のつながり

/** 中心から法線の両側を探り、それぞれの側の部屋を返す */
function sidesOf(rooms: readonly RoomDef[], p: Point, n: Dir, y: number): [RoomDef | null, RoomDef | null] {
  const side = (s: number): RoomDef | null => {
    for (const d of [0.35, 0.6, 0.9]) {
      const r = roomAt(rooms, p.x + n.x * d * s, p.z + n.z * d * s, y);
      if (r) return r;
    }
    return null;
  };
  return [side(1), side(-1)];
}

/** 階段の上る向きと、足元の両端から 0.4m 先の点 */
function stairEnds(st: StairDef): { low: Point; high: Point; dir: Dir; lowY: number; highY: number } {
  const yaw = (st.yaw * Math.PI) / 180;
  const dir = { x: Math.round(-Math.sin(yaw)), z: Math.round(-Math.cos(yaw)) };
  const reach = (st.steps * st.run) / 2 + 0.4;
  const lowY = st.y ?? 0;
  return {
    low: { x: st.x - dir.x * reach, z: st.z - dir.z * reach },
    high: { x: st.x + dir.x * reach, z: st.z + dir.z * reach },
    dir,
    lowY,
    highY: lowY + st.steps * st.rise,
  };
}

function doorPassage(map: MapData, d: DoorDef): Passage {
  const yaw = ((d.yaw % 180) + 180) % 180;
  const n = yaw < 45 || yaw > 135 ? { x: 0, z: 1 } : { x: 1, z: 0 };
  const [a, b] = sidesOf(map.rooms, d, n, d.y ?? 0);
  return { x: d.x, z: d.z, a, b };
}

function collectPassages(map: MapData): Passage[] {
  const out: Passage[] = map.doors.map((d) => doorPassage(map, d));
  for (const k of buildOpeningKeepOuts(map)) {
    const p = { x: (k.rect.x0 + k.rect.x1) / 2, z: (k.rect.z0 + k.rect.z1) / 2 };
    // 保護矩形からは開口の向きが決まらないことがあるので、両側が別の部屋になる方を採る
    for (const n of [{ x: 1, z: 0 }, { x: 0, z: 1 }]) {
      const [a, b] = sidesOf(map.rooms, p, n, k.y);
      if (!a || !b || a === b) continue;
      out.push({ ...p, a, b });
      break;
    }
  }
  for (const st of map.stairs) {
    const e = stairEnds(st);
    const a = roomAt(map.rooms, e.low.x, e.low.z, e.lowY);
    const b = roomAt(map.rooms, e.high.x, e.high.z, e.highY);
    if (a && b && a !== b) out.push({ x: st.x, z: st.z, a, b, stair: { atA: e.low, atB: e.high, dir: e.dir } });
  }
  return out;
}

const isIndoor = (r: RoomDef | null): r is RoomDef => r !== null && !r.outdoor;

/**
 * 正面の扉。突入口に扉が無い建物（機内のタラップ・船の甲板）では、開始位置から屋外だけを通って
 * いちばん少ない区画数で着く外周の扉を選ぶ。直線距離だけだと、船の上甲板の扉のほうが近くなってしまう。
 */
function findFrontPassage(map: MapData, passages: readonly Passage[]): Passage | null {
  const isEntrance = (p: Passage): boolean => !p.stair && isIndoor(p.a) !== isIndoor(p.b);
  const id = map.entryPoints?.[0]?.doorId;
  const door = id === undefined ? undefined : map.doors.find((d) => d.id === id);
  if (door) {
    const p = doorPassage(map, door);
    if (isEntrance(p)) return p;
  }
  const sp = map.playerSpawn;
  const outdoor = map.rooms.filter((r) => r.outdoor && sameFloor(r.floorY ?? 0, sp.y));
  outdoor.sort((a, b) => distPointToRect(sp.x, sp.z, rectOf(a)) - distPointToRect(sp.x, sp.z, rectOf(b)));
  const steps = new Map<RoomDef, number>();
  const queue: RoomDef[] = [];
  if (outdoor[0]) {
    steps.set(outdoor[0], 0);
    queue.push(outdoor[0]);
  }
  for (let i = 0; i < queue.length; i++) {
    const r = queue[i]!;
    for (const p of passages) {
      const next = p.a === r ? p.b : p.b === r ? p.a : null;
      if (!next?.outdoor || steps.has(next)) continue;
      steps.set(next, steps.get(r)! + 1);
      queue.push(next);
    }
  }
  let best: Passage | null = null;
  let bestScore = Infinity;
  for (const d of map.doors) {
    const p = doorPassage(map, d);
    if (!isEntrance(p)) continue;
    const out = isIndoor(p.a) ? p.b : p.a;
    const far = 100;
    const hops = out ? (steps.get(out) ?? far) : sameFloor(d.y ?? 0, sp.y) ? 0 : far;
    const score = hops * 1000 + Math.hypot(d.x - sp.x, d.z - sp.z) + Math.abs((d.y ?? 0) - sp.y) * 0.01;
    if (score < bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}

/** 開口のある辺から部屋の内側へ向かう向き */
function inwardFrom(r: Rect, p: Point): Dir {
  const sides: readonly (readonly [number, Dir])[] = [
    [Math.abs(p.x - r.x0), { x: 1, z: 0 }],
    [Math.abs(p.x - r.x1), { x: -1, z: 0 }],
    [Math.abs(p.z - r.z0), { x: 0, z: 1 }],
    [Math.abs(p.z - r.z1), { x: 0, z: -1 }],
  ];
  return sides.reduce((best, s) => (s[0] < best[0] - 1e-6 ? s : best))[1];
}

/** 点から向き d に、部屋の端までの長さ */
function roomAhead(r: Rect, p: Point, d: Dir): number {
  if (d.x !== 0) return d.x > 0 ? r.x1 - p.x : p.x - r.x0;
  return d.z > 0 ? r.z1 - p.z : p.z - r.z0;
}

interface Arrival {
  hop: number;
  via: Point;
  v: Dir;
}

/** 正面の扉から屋内だけをたどり、各部屋の歩数と、最初に入ってくる開口を求める */
function walkFrom(front: Passage, passages: readonly Passage[]): Map<RoomDef, Arrival> {
  const out = new Map<RoomDef, Arrival>();
  const start = isIndoor(front.a) ? front.a : front.b;
  if (!start) return out;
  out.set(start, { hop: 0, via: { x: front.x, z: front.z }, v: inwardFrom(rectOf(start), front) });
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const r = queue[i]!;
    const hop = out.get(r)!.hop + 1;
    for (const p of passages) {
      const next = p.a === r ? p.b : p.b === r ? p.a : null;
      if (!isIndoor(next) || out.has(next)) continue;
      const rect = rectOf(next);
      if (p.stair) {
        const up = p.b === next;
        const via = up ? p.stair.atB : p.stair.atA;
        const travel = up ? p.stair.dir : opposite(p.stair.dir);
        // 上がりきった先がすぐ壁なら、部屋の広がっている側を内側とみなす
        const v = roomAhead(rect, via, travel) >= 2 ? travel : roomAhead(rect, via, opposite(travel)) >= 2 ? opposite(travel) : travel;
        out.set(next, { hop, via, v });
      } else {
        out.set(next, { hop, via: { x: p.x, z: p.z }, v: inwardFrom(rect, p) });
      }
      queue.push(next);
    }
  }
  return out;
}

/** 部屋の中の、床から 0.3〜1.6m の帯にかかる壁（手すり・腰壁・吹き抜けの柵）。外周の壁は内側へ出た分だけ。 */
function wallsInside(map: MapData, inner: Rect, y: number): Rect[] {
  const area = inset(inner, 0.2);
  const out: Rect[] = [];
  for (const w of map.walls) {
    const base = w.y ?? 0;
    if (base >= y + 1.6 || base + w.height <= y + 0.3) continue;
    const r = xzOf(w);
    if (!rectsOverlap(r, area)) continue;
    out.push({ x0: Math.max(r.x0, area.x0), z0: Math.max(r.z0, area.z0), x1: Math.min(r.x1, area.x1), z1: Math.min(r.z1, area.z1) });
  }
  return out;
}

function stairsTouching(map: MapData, rect: Rect, y: number): { rects: Rect[]; ends: Point[] } {
  const rects: Rect[] = [];
  const ends: Point[] = [];
  for (const st of map.stairs) {
    const e = stairEnds(st);
    const atLow = sameFloor(e.lowY, y);
    if (!atLow && !sameFloor(e.highY, y)) continue;
    const foot = xzOf({ x: st.x, z: st.z, width: st.width, depth: st.steps * st.run, height: 1, yaw: st.yaw });
    if (!rectsOverlap(foot, rect)) continue;
    rects.push(foot);
    const end = atLow ? e.low : e.high;
    if (rectContainsPoint(rect, end.x, end.z)) ends.push(end);
  }
  return { rects, ends };
}

const pseudoDoor = (id: string, p: Point): DoorDef => ({ id, x: p.x, z: p.z, yaw: 0, locked: false, maxAngle: 0 });

function collectRooms(map: MapData, roster: readonly EntityDef[]): RoomInfo[] {
  const passages = collectPassages(map);
  const front = findFrontPassage(map, passages);
  if (!front) return [];
  const homes = roster.map((e) => ({ type: e.type, room: roomAt(map.rooms, e.x, e.z, e.y ?? 0) }));
  const infos: RoomInfo[] = [];
  for (const [room, arrival] of walkFrom(front, passages)) {
    const rect = rectOf(room);
    const y = room.floorY ?? 0;
    const inner = inset(rect, WALL_INSET);
    const shortSide = Math.min(room.width, room.depth);
    const stairs = stairsTouching(map, rect, y);
    const count = (type: EntityDef['type']): number => homes.filter((h) => h.room === room && h.type === type).length;
    infos.push({
      room,
      y,
      rect,
      inner,
      shortSide,
      area: room.width * room.depth,
      ...arrival,
      suspects: count('suspect'),
      hostages: count('civilian'),
      usable: !room.id.includes('stair') && !room.id.startsWith('core') && !isToiletId(room.id) && shortSide >= MIN_ROOM_SIDE,
      innerWalls: wallsInside(map, inner, y),
      stairRects: stairs.rects,
      openings: [...roomOpenings(map, rect, y), ...stairs.ends.map((p, i) => pseudoDoor(`stair_${i}`, p))],
      neighbors: passages.flatMap((p) => (p.stair ? [] : p.a === room && p.b ? [p.b] : p.b === room && p.a ? [p.a] : [])),
      lecture: map.covers.some((c) => LECTURE_PROPS.has(c.prop ?? '') && sameFloor(c.y ?? 0, y) && rectContainsPoint(rect, c.x, c.z)),
    });
  }
  return infos;
}

// ---------------------------------------------------------------- 配置

class Dresser {
  covers: BoxDef[];
  readonly formations: SiegeFormation[] = [];
  entryRoomId: string | null = null;
  private readonly placed: Placed[] = [];
  private readonly used = new Set<RoomInfo>();
  private readonly baseline = new Map<RoomInfo, ReturnType<typeof roomReach>>();
  private semicircleAt: RoomInfo | null = null;
  private readonly suspectRooms: RoomInfo[] = [];
  /** 突入口の正面を置いている間だけ、その部屋（近くの部屋の机・棚も使う） */
  private carryInto: RoomInfo | null = null;
  private sourceCache = new Map<RoomDef, Source[]>();
  private sourceCacheOf: BoxDef[] | null = null;

  constructor(
    private readonly map: MapData,
    private readonly cfg: SiegeDressingConfig,
    private readonly rng: Rng,
    private readonly rooms: readonly RoomInfo[],
    private readonly people: readonly EntityDef[],
    private readonly target: number,
    private readonly scale: SiegeScale,
  ) {
    this.covers = [...map.covers];
  }

  run(): void {
    this.dressEntry();
    this.dressSuspectRooms();
    if (!this.semicircleAt) this.dressStronghold();
    this.dressCorridors();
    for (const info of this.free().sort((a, b) => b.suspects - a.suspects || a.hop - b.hop)) {
      if (this.full) break;
      this.single(info, false);
    }
    this.propMattress();
  }

  private get full(): boolean {
    return this.formations.length >= this.target;
  }

  private free(): RoomInfo[] {
    return this.rooms.filter((r) => r.usable && !this.used.has(r));
  }

  // ---- 置く順番（設計 §6.3）

  /** ① 突入口から最初に見える 1 か所 */
  private dressEntry(): void {
    if (this.full) return;
    const near = this.free().filter((r) => r.hop <= 1 && r.suspects > 0);
    near.sort((a, b) => b.suspects - a.suspects || a.hop - b.hop || b.area - a.area);
    const rest = this.free().filter((r) => r.hop <= MAX_ENTRY_HOP && !near.includes(r));
    rest.sort((a, b) => a.hop - b.hop || b.area - a.area);
    for (const info of [...near, ...rest]) {
      this.carryInto = info;
      // 1 個しか入らないなら、箱の山より先に、倒した机や棚で置ける所を探す
      const one = (filler: Filler): boolean => this.row(info, 1, ROW_DISTS, filler) || this.row(info, 1, [2.5, 2], filler) || this.single(info, false, filler);
      const ok = this.row(info, 3) || this.row(info, 2) || this.gate(info) || one(null) || one(this.pickFiller()) || (info.suspects > 0 && this.single(info, true));
      // 広い部屋の正面に 1 個だけだと、立てこもりに見えない
      if (ok && info.area >= WIDE_ROOM_AREA && this.formations[this.formations.length - 1]!.props === 1) this.addSecond(info);
      this.carryInto = null;
      if (!ok) continue;
      this.entryRoomId = info.room.id;
      return;
    }
  }

  /** ② 容疑者のいる部屋（①で置いた部屋は上限に数えない） */
  private dressSuspectRooms(): void {
    const rooms = this.free().filter((r) => r.suspects > 0);
    rooms.sort((a, b) => b.suspects - a.suspects || a.hop - b.hop);
    for (const info of rooms) {
      if (this.full || this.suspectRooms.length >= SUSPECT_ROOM_LIMIT[this.scale]) return;
      if ((!this.semicircleAt && this.semicircle(info)) || this.single(info, false) || this.single(info, true)) this.suspectRooms.push(info);
    }
  }

  /** ③ 拠点。半円がどこにも置けなければ、列か 1 個に下げる */
  private dressStronghold(): void {
    if (this.full) return;
    const score = (r: RoomInfo): number => 1.5 * r.hostages + 2 * r.suspects + 0.4 * r.hop + Math.min(2, r.area / 20);
    const top = this.free().sort((a, b) => score(b) - score(a)).slice(0, STRONGHOLD_TRIES);
    if (top.some((r) => this.semicircle(r))) return;
    for (const r of top) if (this.row(r, 3) || this.row(r, 2) || this.single(r, false)) return;
  }

  /** ④ 廊下の互い違い */
  private dressCorridors(): void {
    let n = 0;
    for (const info of this.free().sort((a, b) => a.hop - b.hop)) {
      if (this.full || n >= this.cfg.maxStagger[this.scale]) return;
      if (this.stagger(info)) n++;
    }
  }

  // ---- 陣形（設計 §6.4）

  private row(info: RoomInfo, k: number, dists: readonly number[] = ROW_DISTS, filler: Filler = this.pickFiller()): boolean {
    const { via, v } = info;
    const t = { x: Math.abs(v.z), z: Math.abs(v.x) };
    for (const d of dists) {
      for (const s of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.6, -2.6, 3.4, -3.4]) {
        const spots = Array.from({ length: k }, (_, i) => {
          const a = s + (i - (k - 1) / 2) * ROW_PITCH;
          return { x: snap(via.x + v.x * d + t.x * a), z: snap(via.z + v.z * d + t.z * a), n: opposite(v) };
        });
        if (this.group(info, k === 1 ? 'single' : 'row', spots, k, filler)) return true;
      }
    }
    return false;
  }

  /** 列の幅が取れない玄関など: 左右の壁に寄せた 2 個で、間だけを通れるようにする */
  private gate(info: RoomInfo): boolean {
    const { via, v, inner } = info;
    const lo = (v.x !== 0 ? inner.z0 : inner.x0) + WALL_HUG + GATE_WIDTH / 2;
    const hi = (v.x !== 0 ? inner.z1 : inner.x1) - WALL_HUG - GATE_WIDTH / 2;
    const gap = hi - lo - GATE_WIDTH;
    if (gap < SHIELD_GAP || gap > 2.6) return false;
    const filler = this.pickFiller();
    for (const d of [...ROW_DISTS, 2.5, 2]) {
      const spots = [lo, hi].map((side) =>
        v.x !== 0 ? { x: snap(via.x + v.x * d), z: round3(side), n: opposite(v) } : { x: round3(side), z: snap(via.z + v.z * d), n: opposite(v) },
      );
      if (this.group(info, 'row', spots, 2, filler, GATE_WIDTH)) return true;
    }
    return false;
  }

  private semicircle(info: RoomInfo): boolean {
    if (info.shortSide < 4.5) return false;
    const { v, rect } = info;
    const n = opposite(v);
    const t = { x: Math.abs(v.z), z: Math.abs(v.x) };
    const depth = v.x !== 0 ? info.room.width : info.room.depth;
    const near = { x: v.x > 0 ? rect.x0 : v.x < 0 ? rect.x1 : info.room.x, z: v.z > 0 ? rect.z0 : v.z < 0 ? rect.z1 : info.room.z };
    const filler = this.pickFiller();
    for (const R of [2.4, 2]) {
      for (const f of [0.7, 0.6, 0.8, 0.5]) {
        for (const u of [0, 0.8, -0.8, 1.6, -1.6]) {
          const A = { x: near.x + v.x * depth * f + t.x * u, z: near.z + v.z * depth * f + t.z * u };
          const at = (along: number, side: number, dir: Dir): Point & { n: Dir } => ({
            x: snap(A.x + n.x * along + t.x * side),
            z: snap(A.z + n.z * along + t.z * side),
            n: dir,
          });
          const spots = [at(R, -1.3, n), at(R, 1.3, n), at(0, -(R + 0.6), opposite(t)), at(0, R + 0.6, t)];
          if (this.group(info, 'semicircle', spots, 3, filler)) {
            this.semicircleAt = info;
            return true;
          }
        }
      }
    }
    return false;
  }

  private stagger(info: RoomInfo): boolean {
    const { room, inner, via } = info;
    if (info.shortSide < 2.4 || info.shortSide > 4 || Math.max(room.width, room.depth) < 6) return false;
    const alongX = room.width >= room.depth;
    const axis = alongX ? { x: 1, z: 0 } : { x: 0, z: 1 };
    const dir = roomAhead(inner, via, axis) >= roomAhead(inner, via, opposite(axis)) ? axis : opposite(axis);
    const width = round3(Math.min(1.2, info.shortSide - 1.24));
    const lo = (alongX ? inner.z0 : inner.x0) + WALL_HUG + width / 2;
    const hi = (alongX ? inner.z1 : inner.x1) - WALL_HUG - width / 2;
    for (const k of [3, 2]) {
      for (let start = 1.8; start <= 3.81; start += 0.4) {
        for (const first of [0, 1]) {
          const spots = Array.from({ length: k }, (_, i) => {
            const a = start + i * 2.4;
            const side = round3((i + first) % 2 === 0 ? lo : hi);
            return alongX ? { x: snap(via.x + dir.x * a), z: side, n: opposite(dir) } : { x: side, z: snap(via.z + dir.z * a), n: opposite(dir) };
          });
          if (this.group(info, 'stagger', spots, k, 'stacked_boxes', width)) return true;
        }
      }
    }
    return false;
  }

  /** narrow = 狭い部屋用（入口に近く、幅も縮める） */
  private single(info: RoomInfo, narrow: boolean, filler: Filler = narrow ? 'stacked_chairs' : this.pickFiller()): boolean {
    const { inner, via, v } = info;
    const minDist = narrow ? 1.5 : 2.2;
    const pts: { x: number; z: number; score: number }[] = [];
    for (let x = inner.x0 + 0.5; x <= inner.x1 - 0.5 + 1e-6; x += 0.4) {
      for (let z = inner.z0 + 0.5; z <= inner.z1 - 0.5 + 1e-6; z += 0.4) {
        const score = Math.abs(Math.hypot(x - via.x, z - via.z) - 4) + this.rng.range(0, 0.3);
        const p = { x: snap(x), z: snap(z), score };
        if (Math.hypot(p.x - via.x, p.z - via.z) >= minDist) pts.push(p);
      }
    }
    pts.sort((a, b) => a.score - b.score);
    for (const p of pts.slice(0, SINGLE_MAX_POINTS)) {
      const n = this.towardEntry(info, p, v);
      if (!this.group(info, 'single', [{ ...p, n }], 1, filler, narrow ? 1 : undefined)) continue;
      if (!narrow && !this.placed[this.placed.length - 1]!.fromFurniture) this.addSecond(info);
      return true;
    }
    return this.besideWall(info, pts, minDist, filler);
  }

  /** 船室や通路など、真ん中に置くと両脇がどちらも狭くなる部屋: 片側の壁に寄せ、反対側を通れるようにする */
  private besideWall(info: RoomInfo, pts: readonly Point[], minDist: number, filler: Filler): boolean {
    const { inner, via } = info;
    const tried = new Set<string>();
    for (const p of pts) {
      const n = this.towardEntry(info, p, info.v);
      const alongX = n.x !== 0;
      const key = alongX ? `x${p.x}${n.x}` : `z${p.z}${n.z}`;
      if (tried.has(key)) continue;
      tried.add(key);
      const [lo, hi] = alongX ? [inner.z0, inner.z1] : [inner.x0, inner.x1];
      const width = Math.floor(Math.min(1.2, hi - lo - WALL_HUG - SHIELD_GAP) * 20) / 20;
      if (width < MIN_SHIELD_WIDTH) continue;
      for (const side of [round3(lo + WALL_HUG + width / 2), round3(hi - WALL_HUG - width / 2)]) {
        const at = alongX ? { x: p.x, z: side } : { x: side, z: p.z };
        if (Math.hypot(at.x - via.x, at.z - via.z) < minDist) continue;
        if (this.group(info, 'single', [{ ...at, n }], 1, filler, width)) return true;
      }
    }
    return false;
  }

  /** 盾の向き。長い部屋の横腹から入るときは、部屋の奥でなく入口のある側を向ける。 */
  private towardEntry(info: RoomInfo, p: Point, v: Dir): Dir {
    const dx = info.via.x - p.x;
    const dz = info.via.z - p.z;
    const ahead = Math.abs(dx * v.x + dz * v.z);
    const aside = Math.abs(v.x !== 0 ? dz : dx);
    if (aside <= ahead) return opposite(v);
    return v.x !== 0 ? { x: 0, z: Math.sign(dz) } : { x: Math.sign(dx), z: 0 };
  }

  /** 直前に置いた盾の隣にもう 1 つ並べて列にする（置けなければ 1 つのまま）。箱や椅子の山は 1 つだけだと置き忘れに見える。 */
  private addSecond(info: RoomInfo): void {
    const { box: p, n } = this.placed[this.placed.length - 1]!;
    const t = { x: Math.abs(n.z), z: Math.abs(n.x) };
    const filler = p.prop === 'stacked_boxes' ? 'stacked_chairs' : 'stacked_boxes';
    // 広い部屋では、棚や通路に挟まれて真横が空かないことが多いので、前後にずらした所も探す
    const depths = info.area >= WIDE_ROOM_AREA ? PAIR_DEPTHS : [0];
    // 入口から見て 1 つ目に隠れないよう、横のずれが大きい所から探す
    for (const s of info.area >= WIDE_ROOM_AREA ? PAIR_SIDES : [PILE_PITCH, -PILE_PITCH]) {
      for (const back of depths) {
        const at = { x: round3(p.x + t.x * s - n.x * back), z: round3(p.z + t.z * s - n.z * back) };
        if (!this.shield(info, at, n, filler)) continue;
        const f = this.formations[this.formations.length - 1]!;
        f.kind = 'row';
        f.props = 2;
        return;
      }
    }
  }

  /** ⑥ 窓に立てかけたマットレス（陣形に数えない） */
  private propMattress(): void {
    if (!this.rng.chance(this.cfg.mattressChance)) return;
    const rooms = new Set([...(this.semicircleAt ? [this.semicircleAt] : []), ...this.suspectRooms]);
    for (const info of rooms) {
      const bed = this.map.covers.find((c) => c.prop === 'bed' && this.inRoom(c, info.room));
      if (!bed) continue;
      const dims = SHIELDS.propped_mattress;
      for (const w of this.map.windows) {
        const base = w.y ?? 0;
        if (w.interior || !sameFloor(base, info.y) || !onRectBoundary(info.rect, w.x, w.z)) continue;
        const v = inwardFrom(info.rect, w);
        const off = WALL_HUG + dims.depth / 2;
        const spot = {
          x: v.x > 0 ? round3(info.inner.x0 + off) : v.x < 0 ? round3(info.inner.x1 - off) : snap(w.x),
          z: v.z > 0 ? round3(info.inner.z0 + off) : v.z < 0 ? round3(info.inner.z1 - off) : snap(w.z),
        };
        const box = this.makeBox(info, 'propped_mattress', spot, opposite(v), bed);
        if (!this.fits(info, box, null, this.covers)) continue;
        this.covers = [...this.covers, box];
        this.placed.push({ box, info, post: null, n: opposite(v), fromFurniture: true });
        return;
      }
    }
  }

  // ---- 盾 1 個

  private pickFiller(): Filler {
    return this.rng.chance(0.5) ? 'stacked_boxes' : 'stacked_chairs';
  }

  /** spots に順に置く。need 個に届かなければ元に戻す。 */
  private group(
    info: RoomInfo,
    kind: SiegeFormationKind,
    spots: readonly (Point & { n: Dir })[],
    need: number,
    filler: Filler,
    maxWidth?: number,
  ): boolean {
    const covers = this.covers;
    const count = this.placed.length;
    let missed = 0;
    let pile = filler;
    for (const s of spots) {
      if (this.shield(info, s, s.n, pile, maxWidth)) {
        // 廊下（箱だけ）を除き、箱と椅子を交互にして、寄せ集めに見せる
        if (kind !== 'stagger') pile = otherFiller(pile);
        continue;
      }
      if (spots.length - ++missed < need) {
        this.covers = covers;
        this.placed.length = count;
        return false;
      }
    }
    this.formations.push({ kind, roomId: info.room.id, props: spots.length - missed });
    this.used.add(info);
    return true;
  }

  private shield(info: RoomInfo, at: Point, n: Dir, filler: Filler, maxWidth?: number): boolean {
    // どの盾でも置けない点を先に落とす
    if (!rectContainsPoint(inset(info.inner, 0.2), at.x, at.z)) return false;
    for (const c of this.candidates(info, at, filler)) {
      const box = this.makeBox(info, c.prop, at, n, c.source?.box ?? null, maxWidth);
      const removed = c.source?.remove ? c.source.box : null;
      const cov = removed ? this.covers.filter((b) => b !== removed) : this.covers;
      const behind = box.depth / 2 + POST_BEHIND;
      const post = { x: at.x - n.x * behind, z: at.z - n.z * behind };
      if (!this.fits(info, box, post, cov)) continue;
      this.covers = [...cov, box];
      this.placed.push({ box, info, post, n, fromFurniture: c.source !== null });
      return true;
    }
    return false;
  }

  /** 盾の中心に近い元の家具から順に、最後に足す箱・椅子 */
  private candidates(info: RoomInfo, at: Point, filler: Filler): Candidate[] {
    const byDistance = (list: Source[]): Candidate[] =>
      list
        .map((source, i) => ({ source, i, d: Math.hypot(source.box.x - at.x, source.box.z - at.z) }))
        .sort((a, b) => a.d - b.d || a.i - b.i)
        .map(({ source }) => ({ prop: source.shield, source }));
    const own = this.sourcesIn(info.room, true);
    const out = byDistance(own);
    out.push(...byDistance(this.carriedInto(info)));
    if (filler) {
      // 家具の無い広い部屋: どこかから運び込んだことにした棚・机を、箱や椅子より先に使う
      if (own.length === 0 && info.area >= WIDE_ROOM_AREA) {
        out.push({ prop: filler === 'stacked_boxes' ? 'toppled_shelf' : 'tipped_desk', source: null }, { prop: 'tipped_low_table', source: null });
      }
      out.push({ prop: filler, source: null });
    }
    return out;
  }

  /** 近くの部屋から運び込んだことにする机・棚（元の部屋からは取り除かない）。講義室は隣、突入口の正面は 2 部屋先まで。 */
  private carriedInto(info: RoomInfo): Source[] {
    const entry = this.carryInto === info;
    if (!entry && !info.lecture) return [];
    const near = new Set(info.neighbors);
    if (entry) for (const r of info.neighbors) for (const far of this.rooms.find((i) => i.room === r)?.neighbors ?? []) near.add(far);
    near.delete(info.room);
    return [...near].flatMap((r) => this.sourcesIn(r, false)).filter((s) => s.shield.startsWith('tipped') || s.shield === 'toppled_shelf');
  }

  private inRoom(b: BoxDef, room: RoomDef): boolean {
    return sameFloor(b.y ?? 0, room.floorY ?? 0) && roomAt(this.map.rooms, b.x, b.z, b.y ?? 0) === room;
  }

  private sourcesIn(room: RoomDef, remove: boolean): Source[] {
    if (this.sourceCacheOf !== this.covers) {
      this.sourceCacheOf = this.covers;
      this.sourceCache.clear();
    }
    let all = this.sourceCache.get(room);
    if (!all) this.sourceCache.set(room, (all = this.findSources(room)));
    return remove ? all.filter((s) => this.removable(s.box)) : all.map((s) => ({ ...s, remove: false }));
  }

  private findSources(room: RoomDef): Source[] {
    const out: Source[] = [];
    for (const box of this.covers) {
      const shield = SOURCES.get(box.prop ?? '');
      if (!shield || (this.map.motif === 'air_force_one' && FIXED_IN_AIRCRAFT.has(box.prop!))) continue;
      if (this.inRoom(box, room)) out.push({ box, shield, remove: true });
    }
    return out;
  }

  /** 上に物が載っていない家具で、建物の目玉の最後の 1 個でもない */
  private removable(box: BoxDef): boolean {
    if (KEEP_ONE.has(box.prop!) && this.covers.filter((c) => c.prop === box.prop).length <= 1) return false;
    const r = xzOf(box);
    const y = box.y ?? 0;
    const above = (v: number): boolean => v > y + 0.05 && v < y + box.height + 0.3;
    if (this.map.items.some((i) => above(i.y ?? 0) && rectContainsPoint(r, i.x, i.z))) return false;
    return !this.covers.some((c) => c !== box && above(c.y ?? 0) && rectsOverlap(xzOf(c), r));
  }

  private makeBox(info: RoomInfo, prop: ShieldProp, at: Point, n: Dir, source: BoxDef | null, maxWidth = Infinity): BoxDef {
    const d = SHIELDS[prop];
    const box: BoxDef = {
      x: at.x,
      z: at.z,
      width: Math.min(d.width, maxWidth),
      depth: d.depth,
      height: d.height,
      yaw: yawOf(n),
      prop,
      material: shieldMaterial(prop, source, this.map.motif),
    };
    if (info.y !== 0) box.y = round3(info.y);
    return box;
  }

  /** 設計 §6.2 の検査。post が null なら（マットレス）裏に立てなくてよい。 */
  private fits(info: RoomInfo, box: BoxDef, post: Point | null, cov: readonly BoxDef[]): boolean {
    const { inner, y } = info;
    const r = xzOf(box);
    const gaps = [r.x0 - inner.x0, inner.x1 - r.x1, r.z0 - inner.z0, inner.z1 - r.z1];
    if (gaps.some((g) => g < 0 || (g > PROP_CLOSED_GAP && g < SHIELD_GAP))) return false;
    if (makesTightWallSlot(inner, r)) return false;
    if (info.innerWalls.some((w) => rectsOverlap(inset(r, -SHIELD_GAP), w))) return false;
    if (blocked(cov, box, this.map, SHIELD_GAP)) return false;
    if (this.people.some((p) => crowdsPerson(p, r, y))) return false;
    if (this.map.items.some((i) => Math.abs((i.y ?? 0) - y) < 1.5 && distPointToRect(i.x, i.z, r) < ITEM_CLEAR)) return false;
    const same = cov.filter((c) => sameFloor(c.y ?? 0, y)).map(xzOf);
    if (post) {
      if (!rectContainsPoint(inset(inner, POST_WALL_CLEAR), post.x, post.z)) return false;
      if ([...same, ...info.innerWalls].some((b) => distPointToRect(post.x, post.z, b) < POST_RADIUS)) return false;
    }
    const posts = this.placed.flatMap((p) => (p.info === info && p.post ? [p.post] : []));
    if (posts.some((p) => distPointToRect(p.x, p.z, r) < POST_RADIUS)) return false;
    if (!this.onFloor(info, r, post)) return false;
    if (!this.staysWalkable(info, [...same, r], post ? [...posts, post] : posts)) return false;
    // 客用・従業員用に分かれた建物（船・ホテル）は廊下が狭い。扉が部屋の内側へ開いたままでも、扉板と盾の間を通れること
    if (info.room.zone === undefined) return true;
    const fixed = [...info.innerWalls, ...info.stairRects];
    const before = this.map.covers.filter((c) => sameFloor(c.y ?? 0, y)).map(xzOf);
    return passesOpenLeaves(info.rect, [...before, ...fixed], [...same, r, ...fixed], r, info.openings);
  }

  /** 四隅と持ち場の下に、部屋と同じ高さの床があるか（吹き抜けの上に置かない） */
  private onFloor(info: RoomInfo, r: Rect, post: Point | null): boolean {
    const slabs = this.map.floors.filter((f) => Math.abs((f.y ?? 0) + f.height - info.y) <= 0.1).map(xzOf);
    if (!slabs.some((s) => rectsOverlap(s, info.inner))) return this.map.floors.length === 0 || info.y === 0;
    const pts: Point[] = [{ x: r.x0, z: r.z0 }, { x: r.x1, z: r.z0 }, { x: r.x0, z: r.z1 }, { x: r.x1, z: r.z1 }];
    if (post) pts.push(post);
    return pts.every((p) => slabs.some((s) => rectContainsPoint(s, p.x, p.z)));
  }

  /** つながっていた開口どうしが切れず、行き止まりが増えず、持ち場に歩いて行けるか */
  private staysWalkable(info: RoomInfo, boxes: readonly Rect[], posts: readonly Point[]): boolean {
    const fixed = [...info.innerWalls, ...info.stairRects];
    let was = this.baseline.get(info);
    if (!was) {
      const before = this.map.covers.filter((c) => sameFloor(c.y ?? 0, info.y)).map(xzOf);
      was = roomReach(info.rect, [...before, ...fixed], info.openings);
      this.baseline.set(info, was);
    }
    const now = roomReach(info.rect, [...boxes, ...fixed], [...info.openings, ...posts.map((p, i) => pseudoDoor(`post_${i}`, p))]);
    if (now.unreached > was.unreached) return false;
    const n = info.openings.length;
    for (let i = 0; i < n; i++) {
      if (was.labels[i]! < 0) continue;
      if (now.labels[i]! < 0) return false;
      for (let j = 0; j < i; j++) if (was.labels[j] === was.labels[i] && now.labels[j] !== now.labels[i]) return false;
    }
    const doors = now.labels.slice(0, n);
    return now.labels.slice(n).every((l) => l >= 0 && doors.includes(l));
  }
}

/**
 * 立てこもりの盾を置いたマップを返す（covers と dressing だけが変わる）。
 * 同じマップ・同じ設定なら同じ結果。置ける場所が無ければ置けた分だけで終える。
 */
export function applySiegeDressing(map: MapData, cfg: SiegeDressingConfig): MapData {
  if (!cfg.enabled || map.dressing) return map;
  const rng = new Rng((normalizeSeed(map.seed ?? 1) ^ SEED_SALT) >>> 0);
  const scale = siegeScaleOf(map.id);
  const target = rng.intInRange(cfg.formations[scale]);
  // 人物はミッション開始時に人数に合わせて足し引きされる。結果は部屋と人物だけで決まるので、ここで先に求めて避ける
  const roster = applyMissionRoster(map).entities;
  const people = [...map.entities, ...roster];
  const rooms = collectRooms(map, roster);
  const dresser = new Dresser(map, cfg, rng, rooms, people, target, scale);
  dresser.run();
  const dressing: SiegeDressingInfo = { formations: dresser.formations, target, entryRoomId: dresser.entryRoomId };
  return { ...map, covers: dresser.covers, dressing };
}

/** 盾の裏に立つ人の位置。n は敵側 */
interface ShieldPost extends Point {
  room: RoomDef | null;
  y: number;
  n: Dir;
  crouch: boolean;
}

function postsOf(map: MapData): ShieldPost[] {
  const out: ShieldPost[] = [];
  for (const c of map.covers) {
    if (!SIEGE_SHIELD_PROPS.has(c.prop ?? '') || c.prop === 'propped_mattress') continue;
    const yaw = ((c.yaw ?? 0) * Math.PI) / 180;
    const n = { x: Math.round(Math.sin(yaw)), z: Math.round(Math.cos(yaw)) };
    const behind = c.depth / 2 + POST_BEHIND;
    out.push({
      x: round3(c.x - n.x * behind),
      z: round3(c.z - n.z * behind),
      y: c.y ?? 0,
      room: roomAt(map.rooms, c.x, c.z, c.y ?? 0),
      n,
      crouch: c.height < 1,
    });
  }
  return out;
}

/**
 * 盾と同じ部屋にいる容疑者を、近い組から盾の裏へ移し、入口を向かせる。
 * 部屋はまたがず、人数・id・順序も変えない。applyMissionRoster の後にかける。
 */
export function assignSiegePosts(map: MapData, cfg: SiegeDressingConfig): MapData {
  if (!cfg.enabled || map.entities.some((e) => e.post)) return map;
  const suspects = map.entities.filter((e) => e.type === 'suspect');
  const limit = Math.ceil(suspects.length * cfg.postShare);
  const posts = postsOf(map);
  const pairs = suspects.flatMap((e) => {
    const room = roomAt(map.rooms, e.x, e.z, e.y ?? 0);
    if (!room) return [];
    return posts.flatMap((post, i) => (post.room === room ? [{ e, post, i, d: Math.hypot(e.x - post.x, e.z - post.z) }] : []));
  });
  pairs.sort((a, b) => a.d - b.d || a.e.id.localeCompare(b.e.id) || a.i - b.i);
  const moved = new Map<string, EntityDef>();
  const taken = new Set<number>();
  for (const { e, post, i } of pairs) {
    if (moved.size >= limit) break;
    if (moved.has(e.id) || taken.has(i)) continue;
    const crowded = map.entities.some((o) => {
      const p = moved.get(o.id) ?? o;
      return o !== e && sameFloor(p.y ?? 0, post.y) && Math.hypot(p.x - post.x, p.z - post.z) < POST_SEPARATION;
    });
    if (crowded) continue;
    taken.add(i);
    moved.set(e.id, {
      ...e,
      x: post.x,
      z: post.z,
      yaw: round3((Math.atan2(-post.n.x, -post.n.z) * 180) / Math.PI),
      post: { crouch: post.crouch, nx: post.n.x, nz: post.n.z, holdSec: cfg.postHoldSec },
    });
  }
  if (moved.size === 0) return map;
  return { ...map, entities: map.entities.map((e) => moved.get(e.id) ?? e) };
}
