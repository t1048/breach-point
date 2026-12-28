import type { AllyDef, BoxDef, DoorDef, EntityDef, ModularEntitiesDef, ModularFurnitureDef, NumRange, RoomDef } from '../../core/types';
import { missionRoster } from '../../rules/MissionRoster';
import { RetryGeneration } from './GraphPlanner';
import { EPS, MAX_ENTITY_TRIES, inset, rectArea, round3, type LineAxis, type Opening, type Rect } from './Layout';
import { ALLY_SLOTS } from './ModularGenerator';
import type { PlacementGrid } from './Placement';
import type { Rng } from './Rng';

/**
 * 専用生成器（スーパーマーケット・貨物船）の共通部品。
 * 大統領専用機（AircraftGenerator）と同じく、正準座標で部屋矩形・開口を組んでから敷地変換で写す。
 * 正準座標では突入側（正面）が +Z、プレイヤーは +Z 側から -Z を向いて建物へ近づく。
 */

export interface DRoom {
  id: string;
  name: string;
  floorY: number;
  rect: Rect;
  outdoor: boolean;
  spawnWeight: number;
  floorMaterial?: string;
  isStair?: boolean;
  /** 床から天井までの有効高（屋内のみ） */
  clear?: number;
  /** 客用／従業員用のゾーン区分 */
  zone?: 'guest' | 'staff';
  furniture: readonly ModularFurnitureDef[];
}

export interface DOpening extends Opening {
  id: string;
  floorY: number;
  roomA: string;
  roomB: string;
  exterior: boolean;
  locked: boolean;
  /** 扉板の無い開口（アーチ・自動ドア跡）。扉を生成せず施錠対象にもしない */
  open?: boolean;
  /** true = 関係者以外立入禁止の境界扉 */
  restricted?: boolean;
}

export const ceilTo = (v: number, s: number): number => round3(Math.ceil(v / s - 1e-9) * s);
export const floorTo = (v: number, s: number): number => round3(Math.floor(v / s + 1e-9) * s);
export const snapTo = (v: number, s: number): number => round3(Math.round(v / s) * s);

/** 範囲から格子スナップした長さを引く（範囲外へははみ出さない） */
export function snapLen(rng: Rng, r: NumRange, s: number): number {
  const lo = ceilTo(r.min, s);
  const hi = floorTo(r.max, s);
  if (hi <= lo) return round3(lo);
  const v = snapTo(rng.inRange(r), s);
  return round3(Math.min(hi, Math.max(lo, v)));
}

export function boxFromBounds(x0: number, x1: number, z0: number, z1: number, y: number, height: number, material?: string): BoxDef {
  const b: BoxDef = {
    x: round3((x0 + x1) / 2),
    z: round3((z0 + z1) / 2),
    width: round3(x1 - x0),
    depth: round3(z1 - z0),
    height: round3(height),
  };
  if (material !== undefined) b.material = material;
  if (y !== 0) b.y = round3(y);
  return b;
}

export function openingPoint(o: { axis: LineAxis; c: number; center: number }): { x: number; z: number } {
  return o.axis === 'x' ? { x: o.center, z: o.c } : { x: o.c, z: o.center };
}

export function openingStrip(o: { axis: LineAxis; c: number; center: number }, half: number, d0: number, d1: number): Rect {
  return o.axis === 'x'
    ? { x0: o.center - half, x1: o.center + half, z0: o.c + d0, z1: o.c + d1 }
    : { x0: o.c + d0, x1: o.c + d1, z0: o.center - half, z1: o.center + half };
}

export class OpeningList {
  readonly list: DOpening[] = [];
  private seq = 0;

  add(floorY: number, axis: LineAxis, c: number, center: number, width: number, roomA: string, roomB: string, exterior = false): DOpening {
    const op: DOpening = {
      id: `op_${this.seq++}`,
      floorY: round3(floorY),
      axis,
      c: round3(c),
      center: round3(center),
      width,
      roomA,
      roomB,
      exterior,
      locked: false,
    };
    this.list.push(op);
    return op;
  }
}

/** 扉中心を区間 [lo, hi] の中に、壁の交点から margin 以上離して選ぶ。置けなければ null。 */
export function pickDoorCenter(rng: Rng, lo: number, hi: number, width: number, wallT: number, margin: number, snap: number): number | null {
  const m = width / 2 + wallT / 2 + margin;
  const a = lo + m;
  const b = hi - m;
  if (b < a - EPS) return null;
  if (b - a < EPS) return round3((a + b) / 2);
  const raw = rng.range(a, b);
  return round3(Math.min(b, Math.max(a, snapTo(raw, snap))));
}

/** 内側扉を確率で施錠する（外部扉は施錠しない）。 */
export function lockDoors(rng: Rng, openings: readonly DOpening[], chance: number, max: number): void {
  let n = 0;
  for (const op of rng.shuffle(openings.filter((o) => !o.exterior && !o.open))) {
    if (n >= max) break;
    if (rng.chance(chance)) {
      op.locked = true;
      n++;
    }
  }
}

export function openingsToDoors(rng: Rng, openings: readonly DOpening[], maxAngle: number): DoorDef[] {
  const ids = new Set<string>();
  return openings.filter((o) => !o.open).map((o) => {
    const base = `door_${o.roomA}_${o.roomB}`;
    let id = base;
    for (let k = 2; ids.has(id); k++) id = `${base}_${k}`;
    ids.add(id);
    const p = openingPoint(o);
    const flip = rng.chance(0.5);
    const yaw = o.axis === 'x' ? (flip ? 180 : 0) : flip ? 270 : 90;
    const d: DoorDef = { id, x: p.x, z: p.z, yaw, locked: o.locked, maxAngle, width: o.width };
    if (o.floorY !== 0) d.y = o.floorY;
    if (o.restricted) d.restricted = true;
    return d;
  });
}

/** 屋内全室が rootId（屋外の突入側）から扉・階段・連絡（links）で辿れるか。辿れなければ再試行。 */
export function assertReachable(rooms: readonly DRoom[], openings: readonly DOpening[], links: readonly { a: string; b: string }[], rootId: string): void {
  const parent = new Map<string, string>(rooms.map((r) => [r.id, r.id]));
  const find = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    return cur;
  };
  const unite = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const o of openings) unite(o.roomA, o.roomB);
  for (const l of links) unite(l.a, l.b);
  const root = find(rootId);
  for (const r of rooms) {
    if (!r.outdoor && find(r.id) !== root) throw new RetryGeneration(`区画 ${r.id} が突入側から到達不能です`);
  }
}

/** 表示名の重複には連番を付ける。屋内室は ceilingY（床 + 有効高）を持つ。 */
export function toRoomDefs(rooms: readonly DRoom[], defaultClear: number): RoomDef[] {
  const totals = new Map<string, number>();
  for (const r of rooms) totals.set(r.name, (totals.get(r.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return rooms.map((r) => {
    const n = (seen.get(r.name) ?? 0) + 1;
    seen.set(r.name, n);
    const def: RoomDef = {
      id: r.id,
      name: (totals.get(r.name) ?? 0) > 1 ? `${r.name}${n}` : r.name,
      x: round3((r.rect.x0 + r.rect.x1) / 2),
      z: round3((r.rect.z0 + r.rect.z1) / 2),
      width: round3(r.rect.x1 - r.rect.x0),
      depth: round3(r.rect.z1 - r.rect.z0),
      floorY: r.floorY,
    };
    if (r.outdoor) def.outdoor = true;
    else def.ceilingY = round3(r.floorY + (r.clear ?? defaultClear));
    if (r.zone !== undefined) def.zone = r.zone;
    return def;
  });
}

export function indoorArea(rooms: readonly DRoom[]): number {
  let sq = 0;
  for (const r of rooms) if (!r.outdoor) sq += rectArea(r.rect);
  return sq;
}

/** スポーン後方に SWAT 隊員を並べる（正準座標: プレイヤーは -Z を向く。後方 = +Z）。 */
export function placeAllies(
  spawn: { x: number; z: number },
  indoorSq: number,
  lateral: number,
  back: number,
  floorY = 0,
): AllyDef[] {
  const allyN = Math.max(0, missionRoster(indoorSq).swat - 1);
  const allies: AllyDef[] = [];
  for (const a of ALLY_SLOTS.slice(0, allyN)) {
    const ax = round3(spawn.x + a.side * lateral);
    let az = round3(spawn.z + back + a.back);
    for (let g = 0; allies.some((o) => Math.hypot(o.x - ax, o.z - az) < 0.7) && g < 6; g++) az = round3(az + 0.45);
    const ally: AllyDef = { id: a.id, name: a.name, x: ax, z: az, yaw: 0 };
    if (floorY !== 0) ally.y = round3(floorY);
    allies.push(ally);
  }
  return allies;
}

const HOSTAGE_NEAR = { min: 1.2, max: 2.6 };
const FACING_JITTER = 15;
const ENTITY_WALL_PAD = 0.05;

/**
 * 容疑者・民間人を置く。人数は床面積の編成（missionRoster）。
 * spreadFloors を渡すと、まず各階に 1 人ずつ容疑者を置いてから残りを重み付きで散らす（上下階の制圧を必須にする）。
 * 民間人は hostagePairChance で容疑者の近く（人質）に置く。
 */
export function placeEntities(
  ec: ModularEntitiesDef,
  rng: Rng,
  grid: PlacementGrid,
  rooms: readonly DRoom[],
  openings: readonly DOpening[],
  spawn: { x: number; y: number; z: number },
  indoorSq: number,
  wallT: number,
  isLastAttempt: boolean,
  opts: { exclude?: ReadonlySet<string>; spreadFloors?: readonly number[]; nearSpawnMin?: number } = {},
): EntityDef[] {
  const r = ec.clearance;
  const dist3 = (x: number, y: number, z: number): number => Math.hypot(x - spawn.x, y - spawn.y, z - spawn.z);
  interface SpawnRoom {
    room: DRoom;
    it: Rect;
  }
  const candidates: SpawnRoom[] = rooms
    .filter((rm) => !rm.outdoor && !rm.isStair && rm.spawnWeight > 0 && !opts.exclude?.has(rm.id))
    .map((room) => ({ room, it: inset(room.rect, wallT / 2 + r + ENTITY_WALL_PAD) }))
    .filter((c) => c.it.x1 > c.it.x0 && c.it.z1 > c.it.z0);
  const roster = missionRoster(indoorSq);
  const nSuspects = roster.suspects;
  const nCivilians = roster.hostages;

  const okAt = (x: number, z: number, floorY: number, list: readonly EntityDef[], minDist: number): boolean =>
    dist3(x, floorY, z) >= minDist - EPS && grid.canStand(x, z, r, list, ec.minEntitySeparation, floorY);

  const yawToward = (x: number, z: number, room: DRoom): number => {
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    for (const o of openings) {
      if (o.roomA !== room.id && o.roomB !== room.id) continue;
      const p = openingPoint(o);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best) return round3(rng.range(0, 360));
    const yaw = (Math.atan2(-(best.x - x), -(best.z - z)) * 180) / Math.PI;
    return round3(yaw + rng.range(-FACING_JITTER, FACING_JITTER));
  };

  const profileCounts = new Map<string, number>();
  const pickProfile = (): string | null => {
    const prof = rng.weighted(
      ec.suspectProfiles.filter((p) => (profileCounts.get(p.profile) ?? 0) < p.max),
      (p) => p.weight,
    );
    if (!prof) return null;
    profileCounts.set(prof.profile, (profileCounts.get(prof.profile) ?? 0) + 1);
    return prof.profile;
  };

  const entities: EntityDef[] = [];
  const make = (type: 'suspect' | 'civilian', x: number, z: number, room: DRoom, profile: string): EntityDef => {
    const n = entities.filter((e) => e.type === type).length + 1;
    const e: EntityDef = {
      id: `${type}_${n}`,
      type,
      profile,
      x: round3(x),
      z: round3(z),
      yaw: type === 'suspect' ? yawToward(x, z, room) : round3(rng.range(0, 360)),
    };
    if (room.floorY !== 0) e.y = round3(room.floorY);
    return e;
  };

  const occupancy = new Map<DRoom, number>();
  const tryIn = (c: SpawnRoom, minDist: number, near?: { x: number; z: number }): { x: number; z: number } | null => {
    for (let i = 0; i < MAX_ENTITY_TRIES; i++) {
      let x: number;
      let z: number;
      if (near) {
        const ang = rng.range(0, Math.PI * 2);
        const dd = rng.range(HOSTAGE_NEAR.min, HOSTAGE_NEAR.max);
        x = near.x + Math.cos(ang) * dd;
        z = near.z + Math.sin(ang) * dd;
        if (x < c.it.x0 || x > c.it.x1 || z < c.it.z0 || z > c.it.z1) continue;
      } else {
        x = rng.range(c.it.x0, c.it.x1);
        z = rng.range(c.it.z0, c.it.z1);
      }
      if (!okAt(round3(x), round3(z), c.room.floorY, entities, minDist)) continue;
      return { x: round3(x), z: round3(z) };
    }
    return null;
  };
  const pickRoom = (exclude: Set<SpawnRoom>, pool: readonly SpawnRoom[]): SpawnRoom | undefined =>
    rng.weighted(
      pool.filter((c) => !exclude.has(c)),
      (c) => c.room.spawnWeight / (1 + (occupancy.get(c.room) ?? 0)),
    );

  const suspectAt: { c: SpawnRoom; x: number; z: number }[] = [];
  const tryPlaceSuspect = (pool: readonly SpawnRoom[], minDist: number): boolean => {
    const tried = new Set<SpawnRoom>();
    for (let k = 0; k < pool.length; k++) {
      const c = pickRoom(tried, pool);
      if (!c) break;
      tried.add(c);
      const pos = tryIn(c, minDist);
      if (!pos) continue;
      const prof = pickProfile();
      if (!prof) return false;
      entities.push(make('suspect', pos.x, pos.z, c.room, prof));
      occupancy.set(c.room, (occupancy.get(c.room) ?? 0) + 1);
      suspectAt.push({ c, ...pos });
      return true;
    }
    return false;
  };
  const nearMin = opts.nearSpawnMin ?? ec.minSpawnDistance;
  for (const fy of opts.spreadFloors ?? []) {
    if (suspectAt.length >= nSuspects) break;
    const pool = candidates.filter((c) => Math.abs(c.room.floorY - fy) < 0.5);
    if (pool.length > 0) tryPlaceSuspect(pool, Math.min(ec.minSpawnDistance, nearMin));
  }
  while (suspectAt.length < nSuspects) {
    if (!tryPlaceSuspect(candidates, ec.minSpawnDistance)) break;
  }

  for (let i = 0; i < nCivilians; i++) {
    let pos: { x: number; z: number } | null = null;
    let at: SpawnRoom | undefined;
    if (suspectAt.length > 0 && rng.chance(ec.hostagePairChance)) {
      const sAt = rng.pick(suspectAt);
      if (sAt) {
        pos = tryIn(sAt.c, ec.minSpawnDistance, sAt);
        at = sAt.c;
      }
    }
    if (!pos) {
      const tried = new Set<SpawnRoom>();
      for (let k = 0; k < candidates.length && !pos; k++) {
        const c = pickRoom(tried, candidates);
        if (!c) break;
        tried.add(c);
        pos = tryIn(c, ec.minSpawnDistance);
        at = c;
      }
    }
    if (!pos || !at) continue;
    entities.push(make('civilian', pos.x, pos.z, at.room, ec.civilianProfile));
    occupancy.set(at.room, (occupancy.get(at.room) ?? 0) + 1);
  }

  const sCount = entities.filter((e) => e.type === 'suspect').length;
  const cCount = entities.length - sCount;
  if (sCount >= nSuspects && cCount >= nCivilians) return entities;
  if (isLastAttempt && sCount >= 1) return entities;
  throw new RetryGeneration(`人物を配置できません (容疑者 ${sCount}/${nSuspects}, 民間人 ${cCount}/${nCivilians})`);
}

/** 部屋の家具定義（JSON）を室内へ置く。 */
export function furnishRooms(rng: Rng, grid: PlacementGrid, rooms: readonly DRoom[], wallT: number, gap: number, wallClearance: number, tries: number): void {
  for (const r of rooms) {
    if (r.outdoor || r.isStair) continue;
    const interior = inset(r.rect, wallT / 2 + 0.04);
    if (interior.x1 <= interior.x0 || interior.z1 <= interior.z0) continue;
    for (const f of r.furniture) {
      if (!rng.chance(f.chance)) continue;
      const n = rng.intInRange(f.count);
      for (let k = 0; k < n; k++) grid.placeFurniture(rng, f, interior, gap, wallClearance, tries, r.floorY);
    }
  }
}
