import type { BoxDef, GeneratedMapRaw, HotelGeneratorTemplate, WindowDef, ZonedRoomDef } from '../../core/types';
import { RetryGeneration } from './GraphPlanner';
import { EPS, MAX_FURNITURE_TRIES, buildWalls, inset, round3, subtractRects, type LineAxis, type Opening, type Rect } from './Layout';
import { PROP_PASS_GAP, PlacementGrid, makesTightWallSlot } from './Placement';
import { Rng } from './Rng';
import { computeSiteFrame, lotSize, mapBox, mapDoor, mapFacing, mapPoint, mapSpawn, mapStair, mapWindow, mapWindowYaw, pickSiteTransform, swapsAxes } from './SiteTransform';
import { OPENING_SIDE_PAD } from './SpatialSolver';
import {
  OpeningList,
  assertReachable,
  furnishRooms,
  indoorArea,
  lockDoors,
  openingStrip,
  openingsToDoors,
  pickDoorCenter,
  placeAllies,
  placeEntities,
  snapLen,
  snapTo,
  toRoomDefs,
  type DRoom,
} from './DedicatedCommon';
import {
  addHoleRailings,
  addStairCore,
  connectZoneBoundary,
  hingeStairDoors,
  pickZonedDefs,
  populateRoomRow,
  subtractFloorHoles,
  type StairCore,
  type StairDoorSpan,
} from './ZonedLayout';

const FRONT_ID = 'front_approach';
const REAR_ID = 'rear_yard';
const RAIL_T = 0.08;
/** 1 層の西側（バーラウンジ・化粧室）の幅 */
const WEST_W = 7.5;
/** 客室を並べるときの最小の間口 */
const MIN_ROOM_W = 3.5;
/** 隣り合う客室を内扉（コネクティングドア）でつなぐ確率 */
const CONNECTING_CHANCE = 0.15;
/**
 * 従業員通路で向かい合う扉の中心を離す距離。両側の扉板が通路へ開いたままでも、間を縫って通れる
 */
const STAFF_DOOR_STAGGER = 2.2;

/**
 * 都市部のホテル（3 層）。正準座標では正面（客用の玄関）が +Z、裏手（搬入口）が -Z。
 *   z ∈ [0, Sd-通路]   裏の従業員帯（従業員階段室・搬入口 / リネン室・厨房 / 配膳室 / 機械室）
 *   z ∈ [.., Sd]       従業員通路
 *   z ∈ [Sd, D]        客用帯。1 層はバー・化粧室 / ロビー / 宴会場・階段ホール・主階段室、
 *                      2・3 層は客室 → 客用廊下 → 客室・主階段室
 * 客用側と従業員側の行き来は「関係者以外立入禁止」の扉だけ（2・3 層は連絡通路の端）。
 * 突入口は正面玄関と裏手の搬入口の 2 方向。設計は docs/design/guest-staff-zones.md の「建物 3」。
 */
export function generateHotel(tpl: HotelGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < tpl.maxAttempts; attempt++) {
    const rng = new Rng((seed + Math.imul(attempt, 0x9e3779b1)) >>> 0);
    try {
      return buildOnce(tpl, rng, seed, mapId, doorLeafHeight, attempt === tpl.maxAttempts - 1);
    } catch (err) {
      if (!(err instanceof RetryGeneration)) throw err;
      lastError = err;
    }
  }
  throw new Error(
    `[generator:${tpl.id}] seed=${seed}: ${tpl.maxAttempts} 回の試行でホテルを生成できませんでした (${lastError instanceof Error ? lastError.message : String(lastError)})`,
  );
}

function defById(defs: readonly ZonedRoomDef[], id: string): ZonedRoomDef {
  const d = defs.find((x) => x.id === id);
  if (!d) throw new Error(`[generator:hotel] 部屋定義 ${id} がありません`);
  return d;
}

function roomFrom(def: ZonedRoomDef, id: string, rect: Rect, floorY: number): DRoom {
  return {
    id,
    name: def.name,
    floorY,
    rect,
    outdoor: false,
    spawnWeight: def.spawnWeight,
    ...(def.floorMaterial !== undefined ? { floorMaterial: def.floorMaterial } : {}),
    zone: def.zone,
    furniture: def.furniture,
  };
}

function plainRoom(id: string, name: string, rect: Rect, floorY: number, zone: 'guest' | 'staff', spawnWeight: number, floorMaterial: string): DRoom {
  return { id, name, floorY, rect, outdoor: false, spawnWeight, floorMaterial, zone, furniture: [] };
}

/** 壁の 4 辺（z0, z1, x0, x1）に背を付けた家具の、正面が部屋の内側を向く yaw */
const INWARD_YAW = [0, 180, 90, 270] as const;

/**
 * 壁際・隅に置いた家具を、背が壁になる向きへ回す（正面はローカル +Z）。
 * 箱は幅・奥行きを家具の向きのまま持ち直すので、当たりの範囲は変わらない。
 */
function faceWallFurniture(covers: BoxDef[], furnitureOf: ReadonlyMap<DRoom, DRoom['furniture']>, wallT: number): void {
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;
  for (const [room, furniture] of furnitureOf) {
    if (room.outdoor) continue;
    const it = inset(room.rect, wallT / 2 + 0.04);
    for (let i = 0; i < covers.length; i++) {
      const c = covers[i]!;
      if (c.yaw !== undefined || Math.abs((c.y ?? 0) - room.floorY) > EPS) continue;
      if (c.x < room.rect.x0 || c.x > room.rect.x1 || c.z < room.rect.z0 || c.z > room.rect.z1) continue;
      const f = furniture.find((d) => d.id === c.prop && d.place !== 'center');
      if (!f) continue;
      const touches = [near(c.z - c.depth / 2, it.z0), near(c.z + c.depth / 2, it.z1), near(c.x - c.width / 2, it.x0), near(c.x + c.width / 2, it.x1)];
      // 隅では 2 辺に接するので、箱の寸法が合う辺を背にする
      const side = touches.findIndex((hit, k) => hit && near(c.width, k < 2 ? f.width : f.depth) && near(c.depth, k < 2 ? f.depth : f.width));
      if (side >= 0) covers[i] = { ...c, width: f.width, depth: f.depth, yaw: INWARD_YAW[side]! };
    }
  }
}

/**
 * ソファと、その前のローテーブルを 1 組にして壁際へ置く。置けた組の数を返す。
 * 2 つの隙間は通れない幅（0.3m）にし、組の外側には他の家具との通路幅を残す。
 */
function placeLoungeSets(rng: Rng, grid: PlacementGrid, room: DRoom, wallT: number, gap: number): number {
  const sofa = room.furniture.find((f) => f.id === 'sofa');
  const table = room.furniture.find((f) => f.id === 'coffee_table');
  if (!sofa || !table) return 0;
  const it = inset(room.rect, wallT / 2 + 0.04);
  const link = 0.3;
  const deep = sofa.depth + link + table.depth;
  const want = rng.intInRange(sofa.count);
  let placed = 0;
  for (let k = 0; k < want * MAX_FURNITURE_TRIES && placed < want; k++) {
    const side = rng.int(0, 3);
    const alongX = side < 2;
    const sign = side % 2 === 0 ? 1 : -1;
    const wall = side === 0 ? it.z0 : side === 1 ? it.z1 : side === 2 ? it.x0 : it.x1;
    const at = rng.range((alongX ? it.x0 : it.z0) + sofa.width / 2, (alongX ? it.x1 : it.z1) - sofa.width / 2);
    const rect = (from: number, depth: number, width: number): Rect => {
      const a = wall + sign * from;
      const b = wall + sign * (from + depth);
      const c: [number, number] = [Math.min(a, b), Math.max(a, b)];
      return alongX ? { x0: at - width / 2, x1: at + width / 2, z0: c[0], z1: c[1] } : { x0: c[0], x1: c[1], z0: at - width / 2, z1: at + width / 2 };
    };
    const whole = rect(0, deep, sofa.width);
    if (makesTightWallSlot(it, whole)) continue;
    // 背を壁へ向ける。yaw を付けた箱は幅・奥行きを家具の向きのまま持つ（当たりと敷地変換が yaw を見る）
    const yaw = INWARD_YAW[side]!;
    const asBox = (from: number, f: { width: number; depth: number; height: number; id?: string }): BoxDef => {
      const r = rect(from, f.depth, f.width);
      return { x: round3((r.x0 + r.x1) / 2), z: round3((r.z0 + r.z1) / 2), width: f.width, depth: f.depth, height: f.height, yaw, ...(f.id ? { prop: f.id } : {}) };
    };
    // 組の全体を 1 つの枠として予約し、家具は 2 個を出力する
    if (!grid.placeBox(whole, asBox(0, sofa), room.floorY, gap)) continue;
    grid.covers.push(asBox(sofa.depth + link, table));
    placed++;
  }
  return placed;
}

/**
 * 宴会場は、ビュッフェ台と演台を先に壁際へ置いてから、テーブルを端から詰めて並べる。
 * 乱数で置くと狭い奥行きに 1 列しか入らないため。残りの家具は後で配る。置けたテーブルの数を返す。
 */
function furnishBanquet(rng: Rng, grid: PlacementGrid, room: DRoom, wallT: number, gap: number, wallClearance: number): number {
  const table = room.furniture.find((f) => f.id === 'banquet_table');
  if (!table) return 0;
  const it = inset(room.rect, wallT / 2 + 0.04);
  const first = new Set(['buffet_counter', 'podium']);
  for (const f of room.furniture) {
    if (!first.has(f.id ?? '') || !rng.chance(f.chance)) continue;
    grid.placeFurniture(rng, f, it, gap, wallClearance, MAX_FURNITURE_TRIES, room.floorY);
  }
  room.furniture = room.furniture.filter((f) => f !== table && !first.has(f.id ?? ''));
  const want = rng.intInRange(table.count);
  let placed = 0;
  const step = 0.1;
  for (let x = it.x0 + PROP_PASS_GAP; x + table.width <= it.x1 - PROP_PASS_GAP + EPS; x += step) {
    for (let z = it.z0 + PROP_PASS_GAP; z + table.depth <= it.z1 - PROP_PASS_GAP + EPS; z += step) {
      if (placed >= want) return placed;
      const r = { x0: x, x1: x + table.width, z0: z, z1: z + table.depth };
      const box = { x: round3(x + table.width / 2), z: round3(z + table.depth / 2), width: table.width, depth: table.depth, height: table.height, prop: 'banquet_table' };
      if (grid.placeBox(r, box, room.floorY, gap)) placed++;
    }
  }
  return placed;
}

function buildOnce(
  tpl: HotelGeneratorTemplate,
  rng: Rng,
  seed: number,
  mapId: string,
  doorLeafHeight: number,
  isLastAttempt: boolean,
): GeneratedMapRaw {
  const t = tpl.wallThickness;
  const s = tpl.snap;
  const clear = tpl.ceilingHeight;
  const lintel = round3(Math.min(doorLeafHeight, clear));
  const st = tpl.stairs;
  const b = tpl.building;
  const door = tpl.door;
  const H = round3(st.steps * st.rise);
  const floorYs = [0, H, round3(2 * H)] as const;

  // 1. 外形と帯の位置
  const W = snapLen(rng, b.width, s);
  const D = snapLen(rng, b.depth, s);
  const Sd = snapLen(rng, b.staffBandDepth, s);
  const zSC = round3(Sd - b.staffCorridorWidth);
  const rearRoomD = snapTo((D - Sd - b.guestCorridorWidth) / 2, s);
  const zGC0 = round3(Sd + rearRoomD);
  const zGC1 = round3(zGC0 + b.guestCorridorWidth);
  const zHall = round3(zGC1 - b.stairHallDepth);
  const stairLen = round3(st.steps * st.run + 2 * st.landing);
  const xSt = round3(W - stairLen);
  const staffStairW = stairLen;
  const xMid = snapTo(staffStairW + (W - staffStairW) / 2, s);

  const rooms: DRoom[] = [];
  const ops = new OpeningList();
  const grid = new PlacementGrid();

  // 2. 階段室（従業員: 裏の西端、客用: 表の東端）
  const staffCore = addStairCore({
    id: 'staff_stair',
    name: tpl.names.staffStair,
    zone: 'staff',
    floorMaterial: 'concrete',
    floorYs,
    rect: { x0: 0, z0: 0, x1: staffStairW, z1: zSC },
    doorSide: 'z1',
    dir: 1,
    steps: st.steps,
    rise: st.rise,
    run: st.run,
    width: st.staffWidth,
    wallT: t,
    grid,
  });
  const guestCore = addStairCore({
    id: 'guest_stair',
    name: tpl.names.guestStair,
    zone: 'guest',
    floorMaterial: 'wood',
    floorYs,
    rect: { x0: xSt, z0: zGC1, x1: W, z1: D },
    doorSide: 'z0',
    dir: 1,
    steps: st.steps,
    rise: st.rise,
    run: st.run,
    width: st.guestWidth,
    wallT: t,
    grid,
  });
  const cores: StairCore[] = [staffCore, guestCore];
  rooms.push(...staffCore.rooms, ...guestCore.rooms);

  /** 従業員区画と階段室の扉 */
  const staffDoor = { ...door, width: door.staffWidth };
  /** 区間 [lo, hi] の扉中心。向かいの扉（avoid）から gap 以上離す。離せなければ、いちばん離れた候補を使う */
  const centerAway = (lo: number, hi: number, width: number, avoid: readonly number[], gap = width + 0.4): number => {
    let best: number | null = null;
    let bestD = -1;
    for (let k = 0; k < 24 && bestD < gap; k++) {
      const c = pickDoorCenter(rng, lo, hi, width, t, door.margin, s);
      if (c === null) break;
      const d = Math.min(Infinity, ...avoid.map((v) => Math.abs(v - c)));
      if (d > bestD) [best, bestD] = [c, d];
    }
    if (best === null) throw new RetryGeneration('扉を置く長さが足りません');
    return best;
  };
  const join = (floorY: number, axis: LineAxis, c: number, lo: number, hi: number, a: string, other: string, avoid: readonly number[] = []) =>
    ops.add(floorY, axis, c, centerAway(lo, hi, door.width, avoid), door.width, a, other);
  /** 従業員区画の扉。通路を挟んで向かい合う扉（avoid）とは大きくずらす */
  const joinStaff = (floorY: number, axis: LineAxis, c: number, lo: number, hi: number, a: string, other: string, avoid: readonly number[] = []) =>
    ops.add(floorY, axis, c, centerAway(lo, hi, staffDoor.width, avoid, STAFF_DOOR_STAGGER), staffDoor.width, a, other);
  const stairDoor = (span: StairDoorSpan, other: string, avoid: readonly number[] = []): void => {
    joinStaff(span.floorY, span.axis, span.c, span.lo, span.hi, span.roomId, other, avoid);
  };
  /** この層の z = c の壁にある扉の中心 */
  const centersOn = (floorY: number, c: number): number[] =>
    ops.list.filter((o) => o.axis === 'x' && Math.abs(o.floorY - floorY) < EPS && Math.abs(o.c - c) < EPS).map((o) => o.center);

  // 3. 1 層: ロビー・バー・化粧室・宴会場・階段ホールと、裏の搬入口・厨房
  const g1 = tpl.floors.f1Guest.defs;
  const s1 = tpl.floors.f1Staff.defs;
  const lobby = roomFrom(defById(g1, 'hotel_lobby'), 'hotel_lobby', { x0: WEST_W, z0: Sd, x1: xSt, z1: D }, 0);
  lobby.name = tpl.names.lobby;
  const bar = roomFrom(defById(g1, 'hotel_bar'), 'hotel_bar', { x0: 0, z0: Sd, x1: WEST_W, z1: zGC1 }, 0);
  const restroom = roomFrom(defById(g1, 'guest_restroom'), 'guest_restroom', { x0: 0, z0: zGC1, x1: WEST_W, z1: D }, 0);
  const banquet = roomFrom(defById(g1, 'banquet_hall'), 'banquet_hall', { x0: xSt, z0: Sd, x1: W, z1: zHall }, 0);
  const stairHall = plainRoom('stair_hall', tpl.names.stairHall, { x0: xSt, z0: zHall, x1: W, z1: zGC1 }, 0, 'guest', 0, 'marble');
  const corridor1 = plainRoom('staff_corridor_1f', tpl.names.staffCorridor, { x0: 0, z0: zSC, x1: W, z1: Sd }, 0, 'staff', 0.5, 'concrete');
  const dock = roomFrom(defById(s1, 'loading_dock'), 'loading_dock', { x0: staffStairW, z0: 0, x1: xMid, z1: zSC }, 0);
  const kitchen = roomFrom(defById(s1, 'hotel_kitchen'), 'hotel_kitchen', { x0: xMid, z0: 0, x1: W, z1: zSC }, 0);
  rooms.push(lobby, bar, restroom, banquet, stairHall, corridor1, dock, kitchen);

  const entranceX = snapTo((WEST_W + xSt) / 2, s);
  ops.add(0, 'x', D, entranceX, door.entranceWidth, lobby.id, FRONT_ID, true);
  join(0, 'z', WEST_W, Sd, zGC1, bar.id, lobby.id);
  join(0, 'z', WEST_W, zGC1, D, restroom.id, lobby.id);
  join(0, 'z', xSt, Sd, zHall, lobby.id, banquet.id);
  // ロビー → 階段ホールは扉の無い開口
  ops.add(0, 'z', xSt, round3((zHall + zGC1) / 2), round3(b.stairHallDepth - t), lobby.id, stairHall.id).open = true;
  stairDoor(guestCore.doorSpans[0]!, stairHall.id);
  // 立入禁止の扉はロビー側と宴会場側に 1 枚ずつ
  connectZoneBoundary(rng, ops, 0, 'x', Sd, [lobby, banquet], [corridor1], staffDoor, t, s, 2);
  const across1 = centersOn(0, Sd);
  stairDoor(staffCore.doorSpans[0]!, corridor1.id, across1);
  joinStaff(0, 'x', zSC, dock.rect.x0, dock.rect.x1, dock.id, corridor1.id, across1);
  joinStaff(0, 'x', zSC, kitchen.rect.x0, kitchen.rect.x1, kitchen.id, corridor1.id, across1);
  if (rng.chance(0.6)) joinStaff(0, 'z', xMid, 0, zSC, dock.id, kitchen.id);
  const rearDoorX = centerAway(dock.rect.x0, dock.rect.x1, door.dockWidth, []);
  ops.add(0, 'x', 0, rearDoorX, door.dockWidth, dock.id, REAR_ID, true);

  // 4. 2・3 層: 客室と、裏のリネン室・配膳室・機械室
  const guestDefs = tpl.floors.upperGuest.defs;
  const guestRoom = defById(guestDefs, 'guest_room');
  const suite = defById(guestDefs, 'hotel_suite');
  const nRear = Math.round(tpl.floors.upperGuest.roomsPerSide.min);
  const nFront = Math.round(tpl.floors.upperGuest.roomsPerSide.max);
  const staffDefs = tpl.floors.upperStaff.defs;
  const usedStaff = new Map<string, number>();
  const linkX1 = round3(staffStairW + b.serviceLinkWidth);
  floorYs.slice(1).forEach((fy, i) => {
    const fl = i + 2;
    const corridor = plainRoom(`guest_corridor_${fl}f`, tpl.names.guestCorridor, { x0: 0, z0: zGC0, x1: W, z1: zGC1 }, fy, 'guest', 0.5, 'carpet');
    const back = plainRoom(`staff_corridor_${fl}f`, tpl.names.staffCorridor, { x0: 0, z0: zSC, x1: W, z1: Sd }, fy, 'staff', 0.5, 'concrete');
    const link = plainRoom(`service_link_${fl}f`, tpl.names.serviceLink, { x0: staffStairW, z0: Sd, x1: linkX1, z1: zGC0 }, fy, 'guest', 0.3, 'carpet');
    rooms.push(corridor, back, link);

    const fixed = staffDefs.filter((d) => d.minCount > 0);
    const others = staffDefs.filter((d) => d.minCount === 0);
    const picked = [...fixed, ...pickZonedDefs(rng, others, tpl.floors.upperStaff.count.max - fixed.length, usedStaff)];
    if (picked.length < 2) throw new RetryGeneration('裏の部屋の候補が足りません');
    const backRects: Rect[] = [
      { x0: staffStairW, z0: 0, x1: xMid, z1: zSC },
      { x0: xMid, z0: 0, x1: W, z1: zSC },
    ];
    const backRooms = backRects.map((rect, k) => roomFrom(picked[k]!, `${picked[k]!.id}_${fl}f`, rect, fy));
    rooms.push(...backRooms);

    ops.add(fy, 'x', zGC0, round3((staffStairW + linkX1) / 2), round3(b.serviceLinkWidth - t - 0.2), link.id, corridor.id).open = true;
    connectZoneBoundary(rng, ops, fy, 'x', Sd, [link], [back], staffDoor, t, s, 1);
    // 2 層は従業員階段室の扉が連絡通路のすぐ脇に来るので、境界の扉は階段室から遠い側へ寄せる
    ops.list[ops.list.length - 1]!.center = round3(linkX1 - t / 2 - door.margin - staffDoor.width / 2);
    stairDoor(guestCore.doorSpans[i + 1]!, corridor.id);
    const across = centersOn(fy, Sd);
    stairDoor(staffCore.doorSpans[i + 1]!, back.id, across);
    for (const r of backRooms) joinStaff(fy, 'x', zSC, r.rect.x0, r.rect.x1, r.id, back.id, across);
    if (rng.chance(0.5)) joinStaff(fy, 'z', xMid, 0, zSC, backRooms[0]!.id, backRooms[1]!.id);

    const row = (tag: string, defs: ZonedRoomDef[], band: Rect, doorSide: 'z0' | 'z1', avoid: number[]): void => {
      rooms.push(
        ...populateRoomRow({ rng, ops, defs, floorY: fy, band, doorSide, corridor, idTag: `${fl}f${tag}`, door, wallT: t, snap: s, minLen: MIN_ROOM_W, avoid, linkChance: CONNECTING_CHANCE }),
      );
    };
    const many = (def: ZonedRoomDef, n: number): ZonedRoomDef[] => Array.from({ length: n }, () => def);
    row('w', many(guestRoom, nRear), { x0: 0, z0: Sd, x1: staffStairW, z1: zGC0 }, 'z1', []);
    // 最上階の東側の後列はスイート
    row('e', many(fl === floorYs.length ? suite : guestRoom, nRear), { x0: linkX1, z0: Sd, x1: W, z1: zGC0 }, 'z1', []);
    row('s', many(guestRoom, nFront), { x0: 0, z0: zGC1, x1: xSt, z1: D }, 'z0', centersOn(fy, zGC0));
  });
  lockDoors(rng, ops.list, door.lockedChance, door.maxLocked);

  // 5. 窓（客用の外壁だけ。裏の従業員帯は窓を作らない）
  const windows: WindowDef[] = [];
  const winOpsBy = new Map<number, Opening[]>();
  const win = tpl.window;
  const wm = win.width / 2 + t / 2 + door.margin;
  const addWindows = (floorY: number, axis: LineAxis, c: number, lo: number, hi: number, yaw: number): void => {
    const len = hi - lo;
    const k = Math.max(1, Math.floor((len - 1) / win.spacing));
    for (let i = 0; i < k; i++) {
      const at = snapTo(lo + (len * (i + 1)) / (k + 1), s);
      if (at < lo + wm - EPS || at > hi - wm + EPS) continue;
      if (ops.list.some((o) => Math.abs(o.floorY - floorY) < EPS && o.axis === axis && Math.abs(o.c - c) < EPS && Math.abs(o.center - at) < o.width / 2 + win.width / 2 + 0.3)) continue;
      const list = winOpsBy.get(floorY) ?? [];
      list.push({ axis, c, center: at, width: win.width, window: { sill: win.sill, height: win.height } });
      winOpsBy.set(floorY, list);
      const w: WindowDef = axis === 'x' ? { x: at, z: c, yaw, width: win.width, height: win.height, sill: win.sill } : { x: c, z: at, yaw, width: win.width, height: win.height, sill: win.sill };
      if (floorY !== 0) w.y = floorY;
      windows.push(w);
    }
  };
  // ロビーは玄関の両脇
  addWindows(0, 'x', D, lobby.rect.x0, round3(entranceX - door.entranceWidth / 2), 0);
  addWindows(0, 'x', D, round3(entranceX + door.entranceWidth / 2), lobby.rect.x1, 0);
  addWindows(0, 'z', 0, bar.rect.z0, bar.rect.z1, 270);
  addWindows(0, 'z', W, banquet.rect.z0, banquet.rect.z1, 90);
  for (const r of rooms) {
    if (r.floorY < H - EPS || r.isStair || (!r.id.startsWith(guestRoom.id) && !r.id.startsWith(suite.id))) continue;
    if (Math.abs(r.rect.z1 - D) < EPS) addWindows(r.floorY, 'x', D, r.rect.x0, r.rect.x1, 0);
    if (Math.abs(r.rect.x0) < EPS) addWindows(r.floorY, 'z', 0, r.rect.z0, r.rect.z1, 270);
    if (Math.abs(r.rect.x1 - W) < EPS) addWindows(r.floorY, 'z', W, r.rect.z0, r.rect.z1, 90);
  }

  // 6. 敷地とスポーン
  const spawn = { x: entranceX, y: 0, z: round3(D + tpl.site.spawnSetback), yaw: 0 };
  const indoorSq = indoorArea(rooms);
  const allies = placeAllies(spawn, indoorSq, tpl.site.allyLateralOffset, tpl.site.allyBackOffset);
  const allyMaxZ = Math.max(spawn.z, ...allies.map((a) => a.z));
  const lotBounds: Rect = {
    x0: -tpl.site.margin,
    z0: round3(-b.rearYardDepth - tpl.site.margin),
    x1: round3(W + tpl.site.margin),
    z1: round3(Math.max(D + b.frontPorticoDepth, allyMaxZ + 2) + tpl.site.margin),
  };
  const { rot, mirrorX } = pickSiteTransform(tpl.site.rotationsAllowed, tpl.site.mirrorAllowed, () => rng.next());
  const frame = computeSiteFrame(lotBounds, 0, s, rot, mirrorX);
  const lot: Rect = {
    x0: round3((-frame.halfW - frame.dX) * s),
    z0: round3((-frame.halfD - frame.dZ) * s),
    x1: round3((frame.halfW - frame.dX) * s),
    z1: round3((frame.halfD - frame.dZ) * s),
  };
  const front: DRoom = { id: FRONT_ID, name: tpl.names.frontApproach, floorY: 0, rect: { x0: lot.x0, z0: D, x1: lot.x1, z1: lot.z1 }, outdoor: true, spawnWeight: 0, furniture: [] };
  const rear: DRoom = { id: REAR_ID, name: tpl.names.rearYard, floorY: 0, rect: { x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: 0 }, outdoor: true, spawnWeight: 0, furniture: [] };
  rooms.push(front, rear);

  // 7. 配置禁止域（扉の開き代・玄関と搬入口の動線）。階段室は addStairCore が登録済み
  for (const a of allies) grid.addKeepOut({ x0: a.x - 0.6, z0: a.z - 0.6, x1: a.x + 0.6, z1: a.z + 0.6 }, 0);
  grid.addKeepOut({ x0: spawn.x - 1.6, z0: spawn.z - 1.6, x1: spawn.x + 1.6, z1: spawn.z + 1.6 }, 0);
  for (const o of ops.list) {
    const reach = o.width + door.swingClearance;
    grid.addKeepOut(openingStrip(o, o.width / 2 + OPENING_SIDE_PAD, -reach, reach), o.floorY);
  }
  grid.addKeepOut({ x0: entranceX - 1.4, z0: D - 4, x1: entranceX + 1.4, z1: spawn.z }, 0);
  grid.addKeepOut({ x0: rearDoorX - 2.0, z0: -3.5, x1: rearDoorX + 2.0, z1: 2.0 }, 0);

  // 8. 玄関脇の植え込みと搬入ヤードの荷物、各室の家具
  const pushBox = (x: number, z: number, w: number, d: number, height: number, prop: string): void => {
    grid.placeBox({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 }, { x: round3(x), z: round3(z), width: w, depth: d, height, prop }, 0, 0.9);
  };
  for (const side of [-1, 1]) pushBox(entranceX + side * 2.2, D + 0.6, 0.7, 0.7, 1.1, 'planter');
  const yardSide = rearDoorX > W / 2 ? -1 : 1;
  pushBox(rearDoorX + yardSide * 3.2, -1.4, 1.2, 0.85, 1.0, 'crates');
  pushBox(rearDoorX + yardSide * 4.8, -1.4, 1.2, 0.85, 0.16, 'pallet');
  const furnitureOf = new Map(rooms.map((r) => [r, r.furniture]));
  // 搬入ヤードの荷台・パレット・ドラム缶（裏口の動線は空ける）
  pushBox(rearDoorX - yardSide * 3.2, -1.4, 1.5, 0.8, 1.0, 'flatbed_cart');
  pushBox(rearDoorX + yardSide * 3.2, -3.4, 1.0, 1.0, 1.1, 'drums');
  pushBox(rearDoorX - yardSide * 5.2, -1.4, 1.2, 0.85, 0.45, 'pallet');
  pushBox(rearDoorX - yardSide * 4.0, -3.4, 1.0, 1.0, 1.1, 'drums');
  if (placeLoungeSets(rng, grid, lobby, t, tpl.furnitureGap) < 2 && !isLastAttempt) throw new RetryGeneration('ロビーにソファの組を置けません');
  // ロビーのソファとテーブルは組で置いたので、残りの家具だけを配る
  lobby.furniture = lobby.furniture.filter((f) => f.id !== 'sofa' && f.id !== 'coffee_table');
  if (furnishBanquet(rng, grid, banquet, t, tpl.furnitureGap, tpl.wallClearance) < 2 && !isLastAttempt) throw new RetryGeneration('宴会テーブルを置けません');
  furnishRooms(rng, grid, rooms, t, tpl.furnitureGap, tpl.wallClearance, MAX_FURNITURE_TRIES);

  faceWallFurniture(grid.covers, furnitureOf, t);

  // 9. 人物（各階に 1 人ずつ容疑者を置いてから散らす）
  const entities = placeEntities(tpl.entities, rng, grid, rooms, ops.list, spawn, indoorSq, t, isLastAttempt, { spreadFloors: floorYs });

  // 10. 到達性（屋外を経由せず、ロビーから扉と屋内階段だけで全室へ）
  const links = cores.flatMap((c) => c.links);
  assertReachable(rooms, ops.list.filter((o) => !o.exterior), links, lobby.id);

  // 11. 壁・床・手すり
  const walls: BoxDef[] = [];
  for (const fy of floorYs) {
    const rects = rooms.filter((r) => !r.outdoor && Math.abs(r.floorY - fy) < EPS).map((r) => r.rect);
    const lvOps: Opening[] = [
      ...ops.list.filter((o) => Math.abs(o.floorY - fy) < EPS).map((o) => ({ axis: o.axis, c: o.c, center: o.center, width: o.width, lintelY: lintel })),
      ...(winOpsBy.get(fy) ?? []),
    ];
    for (const w of buildWalls(rects, lvOps, t, clear, fy)) {
      w.material = 'plaster';
      walls.push(w);
    }
  }
  const slab = tpl.slabThickness;
  const holesByFloor = new Map<number, Rect[]>();
  const holes = cores.flatMap((c) => c.holes);
  for (const h of holes) holesByFloor.set(h.floorY, [...(holesByFloor.get(h.floorY) ?? []), h.rect]);
  const floors: BoxDef[] = [];
  for (const p of subtractRects(lot, [{ x0: 0, z0: 0, x1: W, z1: D }])) {
    floors.push({ x: round3((p.x0 + p.x1) / 2), z: round3((p.z0 + p.z1) / 2), y: round3(-slab), width: round3(p.x1 - p.x0), depth: round3(p.z1 - p.z0), height: slab, material: 'concrete' });
  }
  floors.push(...subtractFloorHoles(rooms.filter((r) => !r.outdoor), holesByFloor, slab, (r) => (r.zone === 'staff' ? 'tile' : 'carpet')));
  const rails = addHoleRailings(holes, st.railHeight, RAIL_T);

  // 境界の扉の蝶番は、通路の向かいのいちばん近い扉から遠い側に付ける（扉板どうしが通路を挟んで並ばない）
  const doors = hingeStairDoors(openingsToDoors(rng, ops.list, door.maxAngle), cores).map((d) => {
    if (!d.restricted) return d;
    const near = centersOn(d.y ?? 0, zSC).sort((p, q) => Math.abs(p - d.x) - Math.abs(q - d.x))[0];
    return near === undefined ? d : { ...d, yaw: near < d.x ? 180 : 0 };
  });
  // 正面玄関は両開き
  for (const d of doors) if ((d.width ?? 0) >= door.entranceWidth - EPS) d.double = true;
  const nS = entities.filter((e) => e.type === 'suspect').length;
  const nC = entities.length - nS;
  const u = tpl.entities.briefingUncertainty;
  const est = (n: number): { min: number; max: number } => ({ min: Math.max(0, n - rng.int(0, u)), max: n + rng.int(0, u) });
  const summary = rng.pick(tpl.summaries) ?? tpl.summaries[0]!;
  const sw = swapsAxes(frame);
  const roomDefs = toRoomDefs(rooms, clear);

  return {
    id: mapId,
    name: tpl.name,
    motif: 'hotel',
    seed,
    briefing: { summary, estimatedSuspects: est(nS), estimatedHostages: est(nC) },
    // ceilingHeight は最上層の天井、storyHeight は各室の有効高
    ceilingHeight: round3(floorYs[2] + clear),
    storyHeight: clear,
    floor: lotSize(frame),
    playerSpawn: mapSpawn(frame, spawn),
    allies: allies.map((a) => mapFacing(frame, a)),
    walls: walls.map((x) => mapBox(frame, x)),
    doors: doors.map((d) => mapDoor(frame, d)),
    windows: windows.map((w) => mapWindow(frame, w)),
    covers: [...grid.covers, ...rails].map((x) => {
      if (x.yaw === undefined) return mapBox(frame, x);
      // 家具の yaw は正面の向き（(sin, cos)、窓と同じ決まり）。扉の接線の決まりを使う mapBox で写すと反転で逆を向く
      const p = mapPoint(frame, x.x, x.z);
      return { ...x, x: p.x, z: p.z, yaw: mapWindowYaw(frame, x.yaw) };
    }),
    entities: entities.map((e) => mapFacing(frame, e)),
    rooms: roomDefs.map((r) => {
      const p = mapPoint(frame, r.x, r.z);
      return { ...r, x: p.x, z: p.z, width: sw ? r.depth : r.width, depth: sw ? r.width : r.depth };
    }),
    floors: floors.map((x) => mapBox(frame, x)),
    stairs: cores.flatMap((c) => c.stairs).map((x) => mapStair(frame, x)),
    items: [],
  };
}
