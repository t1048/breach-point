import type { BoxDef, GeneratedMapRaw, PassengerShipGeneratorTemplate, StairDef, WindowDef, ZonedRoomDef } from '../../core/types';
import { RetryGeneration } from './GraphPlanner';
import { EPS, MAX_FURNITURE_TRIES, buildWalls, round3, subtractRects, type LineAxis, type Opening, type Rect } from './Layout';
import { PlacementGrid } from './Placement';
import { Rng } from './Rng';
import { computeSiteFrame, lotSize, mapBox, mapDoor, mapFacing, mapPoint, mapSpawn, mapStair, mapWindow, pickSiteTransform, swapsAxes } from './SiteTransform';
import { OPENING_SIDE_PAD } from './SpatialSolver';
import {
  OpeningList,
  assertReachable,
  boxFromBounds,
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
  type FloorHole,
  type StairCore,
} from './ZonedLayout';

/** 岸壁の部屋 ID。SiegePerimeter（海面）と EntryStaging（岸壁の端の手すり）もこの ID で探す */
const PIER_ID = 'pier';
const FORE_DECK = 'fore_deck';
const PROM_STAR = 'promenade_starboard';
const PROM_PORT = 'promenade_port';
const STAFF_LANDING = 'staff_landing';
const RAIL_T = 0.1;
/** 岸壁の海側の縁の手すりの厚み（EntryStaging が待機エリアへ延長する分と同じ） */
const QUAY_RAIL_T = 0.12;
/** 船尾の従業員タラップの先の屋外踊り場の奥行 */
const STAFF_LANDING_DEPTH = 2;
const MIN_ROOM_LEN = 2.4;
/** 船体の縁の防舷材の張り出し */
const BELT_T = 0.12;

/** 窓を等間隔に並べる外壁の区間 */
interface WindowRun {
  floorY: number;
  axis: LineAxis;
  c: number;
  lo: number;
  hi: number;
  /** 外向きの向き（0 = +Z、90 = +X、180 = -Z、270 = -X） */
  yaw: number;
}

/** 間取り（客船・豪華客船で異なる部分）。船体の外形・タラップ・外階段・敷地・壁・床は buildOnce が共通で作る */
interface ShipPlan {
  /** 前部甲板の後端（上部構造の前面）と船尾 */
  X1: number;
  X2: number;
  /** 船幅の半分と、2 層目より上の屋内の幅の半分 */
  hb: number;
  hs: number;
  /** 屋内の床の高さ（下から順） */
  levels: number[];
  /** 屋外の甲板を含む部屋（岸壁は含まない） */
  rooms: DRoom[];
  cores: StairCore[];
  /** 階段室のほかの床の穴（吹き抜け） */
  holes: FloorHole[];
  /** 階段室のほかの屋内階段と、それが結ぶ部屋 */
  stairs: StairDef[];
  links: { a: string; b: string }[];
  windows: WindowRun[];
  /** 位置の決まった什器（配置の衝突管理を通さない。階段室の脇など） */
  fixtures: BoxDef[];
  /** 船尾の屋外踊り場 */
  staffLanding: DRoom;
}

interface ShipContext {
  tpl: PassengerShipGeneratorTemplate;
  rng: Rng;
  ops: OpeningList;
  grid: PlacementGrid;
}

/**
 * 岸壁に接岸した客船。正準座標では船首 x=0 → 船尾 x=X2、船幅は z ∈ [-hb, hb]、岸壁は +Z 側（地表 y=0）、海は -Z 側。
 * 前寄りが客用、船尾寄りが従業員用で、各層の廊下の境に立入禁止の扉がある。
 * 突入は、客用タラップ → 前部甲板 → 乗船ロビーと、船尾の従業員タラップ → 屋外踊り場 → 従業員前室の 2 方向。
 * 左舷（海側）の外階段は、前部甲板から 2 層目の側廊へ上がる補助の経路。屋内は 2 つの階段室だけで全層がつながる。
 */
export function generatePassengerShip(tpl: PassengerShipGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw {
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
    `[generator:${tpl.id}] seed=${seed}: ${tpl.maxAttempts} 回の試行で客船を生成できませんでした (${lastError instanceof Error ? lastError.message : String(lastError)})`,
  );
}

function outdoorRoom(id: string, name: string, rect: Rect, floorY: number, floorMaterial: string): DRoom {
  return { id, name, floorY, rect, outdoor: true, spawnWeight: 0, floorMaterial, furniture: [] };
}

function corridorRoom(id: string, name: string, zone: 'guest' | 'staff', rect: Rect, floorY: number): DRoom {
  return { id, name, floorY, rect, outdoor: false, spawnWeight: 0.4, floorMaterial: zone === 'guest' ? 'carpet' : 'metal', zone, furniture: [] };
}

function roomFrom(def: ZonedRoomDef, id: string, rect: Rect, floorY: number): DRoom {
  return {
    id,
    name: def.name,
    floorY,
    rect,
    outdoor: false,
    spawnWeight: def.spawnWeight,
    floorMaterial: def.floorMaterial ?? (def.zone === 'guest' ? 'carpet' : 'metal'),
    zone: def.zone,
    furniture: def.furniture,
  };
}

/** 決まった場所に置く部屋の定義（部屋列の抽選には入れない） */
function namedDef(tpl: PassengerShipGeneratorTemplate, deck: keyof PassengerShipGeneratorTemplate['decks'], id: string): ZonedRoomDef {
  const def = tpl.decks[deck].defs.find((d) => d.id === id);
  if (!def) throw new Error(`[generator:${tpl.id}] decks.${deck}.defs に ${id} がありません`);
  return def;
}

/** 部屋列の定義を選ぶ。fixed は決まった場所に置くので除く */
function rowDefs(ctx: ShipContext, deck: keyof PassengerShipGeneratorTemplate['decks'], fixed: readonly string[]): ZonedRoomDef[] {
  const d = ctx.tpl.decks[deck];
  const pool = d.defs.filter((x) => !fixed.includes(x.id));
  return ctx.rng.shuffle(pickZonedDefs(ctx.rng, pool, ctx.rng.intInRange(d.count)));
}

/** 2 部屋の境の壁（区間 [lo, hi]）に扉を 1 枚置く。向かいの扉 avoid とは、できるだけずらす */
function addDoor(
  ctx: ShipContext,
  floorY: number,
  axis: LineAxis,
  c: number,
  lo: number,
  hi: number,
  roomA: string,
  roomB: string,
  opts: { exterior?: boolean; avoid?: readonly number[] } = {},
): number {
  const { door, wallThickness, snap } = ctx.tpl;
  let center: number | null = null;
  for (let k = 0; k < 12; k++) {
    center = pickDoorCenter(ctx.rng, lo, hi, door.width, wallThickness, door.margin, snap);
    if (center === null) throw new RetryGeneration(`${roomA} に扉を置けません`);
    const v = center;
    if ((opts.avoid ?? []).every((a) => Math.abs(a - v) >= door.width + 0.4)) break;
  }
  ctx.ops.add(floorY, axis, c, center!, door.width, roomA, roomB, opts.exterior ?? false);
  return center!;
}

/** 客船（2〜3 層）の間取り。寸法と区画は docs/design/guest-staff-zones.md の 2.5「建物 1」 */
function planFerry(ctx: ShipContext): ShipPlan {
  const { tpl, rng, ops, grid } = ctx;
  const t = tpl.wallThickness;
  const s = tpl.snap;
  const st = tpl.stairs;
  const H = round3(st.steps * st.rise);
  const y1 = H;
  const y2 = round3(2 * H);
  const y3 = round3(3 * H);
  const coreL = round3(st.steps * st.run + 2 * st.landing);

  const hb = snapLen(rng, { min: tpl.hull.beam.min / 2, max: tpl.hull.beam.max / 2 }, s);
  const hs = round3(hb - snapLen(rng, tpl.hull.promenadeWidth, s));
  const X1 = snapLen(rng, tpl.hull.foreDeckLength, s);
  const Xm = round3(X1 + snapLen(rng, tpl.hull.guestLength, s));
  const X2 = round3(Xm + snapLen(rng, tpl.hull.staffLength, s));
  /** 客用の階段室・廊下・船室の帯の前端（その前は全幅の広間）と、従業員階段室の後端 */
  const xG = round3(Xm - coreL);
  const xS = round3(Xm + coreL);
  /** 階段室帯の内側の端と、客用・従業員用の廊下の右舷側の端 */
  const zC = round3(-hs + 3.5);
  const zG = round3(zC + tpl.corridorWidth.guest);
  const zS = round3(zC + tpl.corridorWidth.staff);
  const third = rng.chance(tpl.thirdDeckChance);
  const levels = third ? [y1, y2, y3] : [y1, y2];

  const rooms: DRoom[] = [
    outdoorRoom(FORE_DECK, tpl.names.foreDeck, { x0: 0, z0: -hb, x1: X1, z1: hb }, y1, 'wood'),
    outdoorRoom(PROM_STAR, tpl.names.promenadeStarboard, { x0: X1, z0: hs, x1: X2, z1: hb }, y2, 'wood'),
    outdoorRoom(PROM_PORT, tpl.names.promenadePort, { x0: X1, z0: -hb, x1: X2, z1: -hs }, y2, 'wood'),
  ];
  const windows: WindowRun[] = [];

  // 階段室。1 層目だけ船幅いっぱいまで広い。1 層目と 3 層目の扉が境界扉から離れる向きに上る
  const core = (zone: 'guest' | 'staff', x0: number): StairCore =>
    addStairCore({
      id: `${zone}_stair`,
      name: zone === 'guest' ? tpl.names.guestStair : tpl.names.staffStair,
      zone,
      floorMaterial: zone === 'guest' ? 'wood' : 'metal',
      floorYs: levels,
      rect: { x0, z0: -hs, x1: round3(x0 + coreL), z1: zC },
      floorRects: levels.map((_, i) => ({ x0, z0: i === 0 ? -hb : -hs, x1: round3(x0 + coreL), z1: zC })),
      doorSide: 'z1',
      dir: zone === 'guest' ? 1 : -1,
      steps: st.steps,
      rise: st.rise,
      run: st.run,
      width: zone === 'guest' ? st.guestWidth : st.width,
      wallT: t,
      grid,
    });
  const guestCore = core('guest', xG);
  const staffCore = core('staff', Xm);

  // 1 層目の階段室は側廊の下のぶん広い。船体側の壁沿いに什器を置き、脇を人が通れる幅だけ残す
  const fixtures: BoxDef[] = [];
  const nook = (x: number, w: number, depth: number, height: number, prop: string): void => {
    const z0 = round3(-hb + t / 2 + 0.03);
    fixtures.push({ ...boxFromBounds(round3(x - w / 2), round3(x + w / 2), z0, round3(z0 + depth), y1, height), prop });
  };
  for (const f of [0.3, 0.7]) {
    nook(round3(xG + coreL * f), 0.7, 0.7, 0.85, 'planter');
    nook(round3(Xm + coreL * f), 0.9, 0.5, 1.9, 'gear_locker');
  }
  nook(round3(xG + coreL * 0.5), 1.6, 0.55, 0.8, 'bench');

  const staffLanding = outdoorRoom(STAFF_LANDING, tpl.names.staffLanding, { x0: xS, z0: round3(hb - STAFF_LANDING_DEPTH), x1: X2, z1: hb }, y1, 'metal');

  levels.forEach((fy, li) => {
    const tag = `${li + 1}f`;
    /** この層の屋内の幅の半分 */
    const hw = li === 0 ? hb : hs;
    const guestCorridor = corridorRoom(`guest_corridor_${tag}`, tpl.names.guestCorridor, 'guest', { x0: xG, z0: zC, x1: Xm, z1: zG }, fy);
    const staffCorridor = corridorRoom(`staff_corridor_${tag}`, tpl.names.staffCorridor, 'staff', { x0: Xm, z0: zC, x1: X2, z1: zS }, fy);
    rooms.push(guestCorridor, staffCorridor);

    // 前寄りの全幅の広間（乗船ロビー・客席ラウンジ・展望ラウンジ）。客用廊下へは扉の無い開口
    const hallDef = [namedDef(tpl, 'deck1Guest', 'ferry_lobby'), namedDef(tpl, 'deck2Guest', 'ferry_lounge'), namedDef(tpl, 'deck3Guest', 'ferry_obs_lounge')][li]!;
    const hallX0 = li === 2 ? round3(X1 + 3) : X1;
    const hall = roomFrom(hallDef, hallDef.id, { x0: hallX0, z0: -hw, x1: xG, z1: hw }, fy);
    rooms.push(hall);
    ops.add(fy, 'z', xG, round3((zC + zG) / 2), round3(tpl.corridorWidth.guest - t), hall.id, guestCorridor.id).open = true;
    windows.push({ floorY: fy, axis: 'x', c: hw, lo: hallX0, hi: xG, yaw: 0 }, { floorY: fy, axis: 'x', c: -hw, lo: hallX0, hi: xG, yaw: 180 });
    if (li === 0) {
      // 前部甲板からの正面の扉。左舷の外階段の前を避け、左右に 1 枚ずつ
      addDoor(ctx, fy, 'z', X1, 0.4, hs, hall.id, FORE_DECK, { exterior: true });
      addDoor(ctx, fy, 'z', X1, -hs, -0.4, hall.id, FORE_DECK, { exterior: true });
    } else {
      windows.push({ floorY: fy, axis: 'z', c: hallX0, lo: -hw, hi: hw, yaw: 270 });
    }
    if (li === 1) {
      addDoor(ctx, fy, 'x', hs, X1, xG, hall.id, PROM_STAR, { exterior: true });
      addDoor(ctx, fy, 'x', -hs, X1, xG, hall.id, PROM_PORT, { exterior: true });
    }

    // 階段室の扉は、昇り口につながる踊り場だけ
    const stairDoors = ([guestCore, staffCore] as const).map((c, i) => {
      const sp = c.doorSpans[li]!;
      return addDoor(ctx, fy, sp.axis, sp.c, sp.lo, sp.hi, sp.roomId, (i === 0 ? guestCorridor : staffCorridor).id);
    });

    // 船尾の左舷側（厨房・船員室・海図室）
    const aftDef = [namedDef(tpl, 'deck1Staff', 'galley'), namedDef(tpl, 'deck2Staff', 'crew_cabin'), namedDef(tpl, 'deck3Staff', 'chart_room')][li]!;
    const aft = roomFrom(aftDef, `${aftDef.id}_${tag}_aft_port`, { x0: xS, z0: -hw, x1: X2, z1: zC }, fy);
    rooms.push(aft);
    const staffDoors = [stairDoors[1]!, addDoor(ctx, fy, 'x', zC, xS, X2, aft.id, staffCorridor.id)];
    windows.push({ floorY: fy, axis: 'z', c: X2, lo: -hw, hi: zC, yaw: 90 });

    const row = { rng, ops, floorY: fy, doorSide: 'z0' as const, door: tpl.door, wallT: t, snap: s, minLen: MIN_ROOM_LEN };
    // 右舷側の客室（売店・船室）
    const guestRow = populateRoomRow({
      ...row,
      defs: rowDefs(ctx, (['deck1Guest', 'deck2Guest', 'deck3Guest'] as const)[li]!, [hallDef.id]),
      band: { x0: xG, z0: zG, x1: Xm, z1: hw },
      corridor: guestCorridor,
      idTag: `${tag}_guest`,
      avoid: [stairDoors[0]!],
      linkChance: 0.35,
    });
    rooms.push(...guestRow);
    for (const r of guestRow) windows.push({ floorY: fy, axis: 'x', c: hw, lo: r.rect.x0, hi: r.rect.x1, yaw: 0 });

    // 右舷側の従業員区画
    if (li === 2) {
      const def = namedDef(tpl, 'deck3Staff', 'wheelhouse');
      const wheelhouse = roomFrom(def, 'wheelhouse', { x0: Xm, z0: zS, x1: X2, z1: hw }, fy);
      rooms.push(wheelhouse);
      addDoor(ctx, fy, 'x', zS, Xm, X2, wheelhouse.id, staffCorridor.id, { avoid: staffDoors });
      windows.push({ floorY: fy, axis: 'x', c: hw, lo: Xm, hi: X2, yaw: 0 }, { floorY: fy, axis: 'z', c: X2, lo: zS, hi: hw, yaw: 90 });
    } else {
      const staffRow = populateRoomRow({
        ...row,
        defs: rowDefs(ctx, li === 0 ? 'deck1Staff' : 'deck2Staff', li === 0 ? ['galley', 'staff_vestibule'] : []),
        band: { x0: Xm, z0: zS, x1: xS, z1: hw },
        corridor: staffCorridor,
        idTag: `${tag}_staff`,
        avoid: staffDoors,
        linkChance: 0.35,
      });
      rooms.push(...staffRow);
      if (li === 1) for (const r of staffRow) windows.push({ floorY: fy, axis: 'x', c: hw, lo: r.rect.x0, hi: r.rect.x1, yaw: 0 });
      // 船尾の右舷側: 1 層目は従業員タラップからの前室、2 層目は船員室
      const def = li === 0 ? namedDef(tpl, 'deck1Staff', 'staff_vestibule') : aftDef;
      const z1 = li === 0 ? staffLanding.rect.z0 : hw;
      const end = roomFrom(def, li === 0 ? 'staff_vestibule' : `${def.id}_${tag}_aft_starboard`, { x0: xS, z0: zS, x1: X2, z1 }, fy);
      rooms.push(end);
      addDoor(ctx, fy, 'x', zS, xS, X2, end.id, staffCorridor.id, { avoid: staffDoors });
      if (li === 0) addDoor(ctx, fy, 'x', z1, xS, X2, end.id, STAFF_LANDING, { exterior: true });
      else windows.push({ floorY: fy, axis: 'x', c: hw, lo: xS, hi: X2, yaw: 0 });
    }

    // 客用と従業員用の境の扉（廊下どうし）
    connectZoneBoundary(rng, ops, fy, 'z', Xm, [guestCorridor], [staffCorridor], tpl.door, t, s, 1);
  });
  rooms.push(staffLanding, ...guestCore.rooms, ...staffCore.rooms);
  return { X1, X2, hb, hs, levels, rooms, cores: [guestCore, staffCore], holes: [], stairs: [], links: [], windows, fixtures, staffLanding };
}

/**
 * 屋外の甲板を、真下の部屋の境で分ける（床スラブを作るためだけの分割）。
 * スラブの下面は下の部屋の天井になり、1 枚に 1 つのゾーンの材質しか付かないため。
 */
function splitDecksByRoomsBelow(rooms: readonly DRoom[], storyH: number): DRoom[] {
  return rooms.flatMap((r) => {
    if (!r.outdoor) return [r];
    const xs = new Set([r.rect.x0, r.rect.x1]);
    for (const b of rooms) {
      if (b.outdoor || Math.abs(b.floorY + storyH - r.floorY) > EPS || b.rect.z1 <= r.rect.z0 + EPS || b.rect.z0 >= r.rect.z1 - EPS) continue;
      for (const x of [b.rect.x0, b.rect.x1]) if (x > r.rect.x0 + EPS && x < r.rect.x1 - EPS) xs.add(x);
    }
    const cuts = [...xs].sort((a, b) => a - b);
    return cuts.slice(1).map((x1, i) => ({ ...r, rect: { ...r.rect, x0: cuts[i]!, x1 } }));
  });
}

function buildOnce(
  tpl: PassengerShipGeneratorTemplate,
  rng: Rng,
  seed: number,
  mapId: string,
  doorLeafHeight: number,
  isLastAttempt: boolean,
): GeneratedMapRaw {
  const t = tpl.wallThickness;
  const s = tpl.snap;
  const slab = tpl.slabThickness;
  const clear = tpl.ceilingHeight;
  const door = tpl.door;
  const st = tpl.stairs;
  const lintel = round3(Math.min(doorLeafHeight, clear));
  const H = round3(st.steps * st.rise);
  const Fl = round3(st.steps * st.run);

  // 1. 間取り
  const ops = new OpeningList();
  const grid = new PlacementGrid();
  if (tpl.atrium) throw new Error(`[generator:${tpl.id}] 吹き抜けのある船の間取りは未実装です`);
  const plan = planFerry({ tpl, rng, ops, grid });
  const { X1, X2, hb, hs, levels, rooms, staffLanding } = plan;
  const y1 = levels[0]!;
  const y2 = levels[1]!;
  const top = levels[levels.length - 1]!;
  lockDoors(rng, ops.list, door.lockedChance, door.maxLocked);

  // 2. タラップ（客用は前部甲板、従業員用は船尾の屋外踊り場）と左舷の外階段
  const gw = st.gangwayWidth;
  const flight = { steps: st.steps, rise: st.rise, run: st.run };
  const gx = snapTo(rng.range(gw / 2 + 1.25, X1 - gw / 2 - 1.5), s);
  const sx = round3((staffLanding.rect.x0 + staffLanding.rect.x1) / 2);
  const gangways = [
    { id: 'gangway', x: gx },
    { id: 'staff_gangway', x: sx },
  ];
  const extZ = round3(-(hb + hs) / 2);
  const stairs: StairDef[] = [
    ...gangways.map((g): StairDef => ({ id: g.id, x: g.x, z: round3(hb + Fl / 2), yaw: 0, width: gw, ...flight })),
    { id: 'deck_stair_port', x: round3(X1 - Fl / 2), z: extZ, yaw: 270, width: st.width, ...flight, y: y1 },
    ...plan.cores.flatMap((c) => c.stairs),
    ...plan.stairs,
  ];
  const holes = [...plan.cores.flatMap((c) => c.holes), ...plan.holes];
  const holesByFloor = new Map(levels.map((fy) => [fy, holes.filter((h) => Math.abs(h.floorY - fy) < EPS).map((h) => h.rect)]));

  // 3. 窓
  const windows: WindowDef[] = [];
  const windowOps: (Opening & { floorY: number })[] = [];
  const win = tpl.window;
  const wm = win.width / 2 + t / 2 + door.margin;
  for (const run of plan.windows) {
    const len = run.hi - run.lo;
    const n = Math.max(1, Math.floor((len - 0.6) / win.spacing));
    for (let i = 0; i < n; i++) {
      const v = snapTo(run.lo + (len * (i + 1)) / (n + 1), s);
      if (v < run.lo + wm - EPS || v > run.hi - wm + EPS) continue;
      const near = (o: Opening & { floorY: number }): boolean =>
        Math.abs(o.floorY - run.floorY) < EPS && o.axis === run.axis && Math.abs(o.c - run.c) < EPS && Math.abs(o.center - v) < (o.width + win.width) / 2 + 0.3;
      if (ops.list.some(near) || windowOps.some(near)) continue;
      windowOps.push({ floorY: run.floorY, axis: run.axis, c: run.c, center: v, width: win.width, window: { sill: win.sill, height: win.height } });
      const at = run.axis === 'x' ? { x: v, z: run.c } : { x: run.c, z: v };
      windows.push({ ...at, y: run.floorY, yaw: run.yaw, width: win.width, height: win.height, sill: win.sill });
    }
  }

  // 4. 敷地とスポーン（岸壁）
  const spawn = { x: gx, y: 0, z: round3(hb + Fl + tpl.site.spawnSetback), yaw: 0 };
  const holeArea = plan.holes.reduce((a, h) => a + (h.rect.x1 - h.rect.x0) * (h.rect.z1 - h.rect.z0), 0);
  const indoorSq = indoorArea(rooms) - holeArea;
  const allies = placeAllies(spawn, indoorSq, tpl.site.allyLateralOffset, tpl.site.allyBackOffset);
  const lotZ1 = round3(Math.max(hb + tpl.pier.depth, ...allies.map((a) => a.z + 2)) + tpl.site.margin);
  // 待機エリアと海面は、スポーンに最も近い敷地の縁を岸壁の側とみなす。船首側の縁の方が近くならないよう岸壁を延ばす
  const toPierEdge = lotZ1 - spawn.z;
  const lotBounds: Rect = {
    x0: round3(Math.min(-tpl.site.margin, gx - toPierEdge - 2)),
    z0: round3(-hb - 1),
    x1: round3(Math.max(X2 + tpl.site.margin, gx + toPierEdge + 2)),
    z1: lotZ1,
  };
  const { rot, mirrorX } = pickSiteTransform(tpl.site.rotationsAllowed, tpl.site.mirrorAllowed, () => rng.next());
  const frame = computeSiteFrame(lotBounds, 0, s, rot, mirrorX);
  const lot: Rect = {
    x0: round3((-frame.halfW - frame.dX) * s),
    z0: round3((-frame.halfD - frame.dZ) * s),
    x1: round3((frame.halfW - frame.dX) * s),
    z1: round3((frame.halfD - frame.dZ) * s),
  };
  rooms.push(outdoorRoom(PIER_ID, tpl.names.pier, { x0: lot.x0, z0: hb, x1: lot.x1, z1: lot.z1 }, 0, 'concrete'));

  // 5. 配置禁止域（スポーン・扉の開き代・タラップの上下・吹き抜け）。階段室は addStairCore が登録済み
  for (const a of allies) grid.addKeepOut({ x0: a.x - 0.6, z0: a.z - 0.6, x1: a.x + 0.6, z1: a.z + 0.6 }, 0);
  grid.addKeepOut({ x0: spawn.x - 1.6, z0: spawn.z - 1.6, x1: spawn.x + 1.6, z1: spawn.z + 1.6 }, 0);
  for (const o of ops.list) {
    const reach = o.width + door.swingClearance;
    grid.addKeepOut(openingStrip(o, o.width / 2 + OPENING_SIDE_PAD, -reach, reach), o.floorY);
  }
  for (const g of gangways) grid.addKeepOut({ x0: g.x - gw / 2 - 1.2, z0: hb, x1: g.x + gw / 2 + 1.2, z1: round3(spawn.z + 1.6) }, 0);
  for (const h of plan.holes) grid.addKeepOut({ x0: h.rect.x0 - 0.9, z0: h.rect.z0 - 0.9, x1: h.rect.x1 + 0.9, z1: h.rect.z1 + 0.9 }, h.floorY);

  // 6. 決まった場所の什器（操舵盤・側廊の救命いかだ・岸壁の係船柱）
  const pushBox = (rect: Rect, prop: string, height: number, floorY: number, gap: number): boolean =>
    grid.placeBox(rect, { ...boxFromBounds(rect.x0, rect.x1, rect.z0, rect.z1, 0, height), prop }, floorY, gap);
  const wheelhouse = rooms.find((r) => r.id === 'wheelhouse');
  if (wheelhouse) {
    const r = wheelhouse.rect;
    const cx = snapTo((r.x0 + r.x1) / 2 + rng.range(-1, 1), s);
    pushBox({ x0: round3(cx - 1.3), x1: round3(cx + 1.3), z0: round3(r.z1 - t / 2 - 0.9), z1: round3(r.z1 - t / 2 - 0.05) }, 'helm_console', 1.2, wheelhouse.floorY, 0);
  }
  for (const side of [1, -1] as const) {
    const z0 = side === 1 ? round3(hb - RAIL_T - 0.95) : round3(-hb + RAIL_T + 0.05);
    pushBox({ x0: round3(X2 - 2.4), x1: round3(X2 - 0.6), z0, z1: round3(z0 + 0.9) }, 'life_raft_box', 0.85, y2, 0);
  }
  const nBollard = rng.intInRange(tpl.pier.bollards);
  for (let k = 0, tries = 0; k < nBollard && tries < 30; tries++) {
    const x = snapTo(rng.range(1, X2 - 1), s);
    if (pushBox({ x0: round3(x - 0.25), x1: round3(x + 0.25), z0: round3(hb + 0.4), z1: round3(hb + 0.9) }, 'bollard', 0.75, 0, 1.5)) k++;
  }

  // 7. 家具と人物（各層に 1 人ずつ容疑者を置いてから散らす）
  furnishRooms(rng, grid, rooms, t, tpl.furnitureGap, tpl.wallClearance, MAX_FURNITURE_TRIES);
  const entities = placeEntities(tpl.entities, rng, grid, rooms, ops.list, spawn, indoorSq, t, isLastAttempt, { spreadFloors: levels });

  // 8. 到達性。左舷の外階段は数えない（屋内だけで全層がつながること）
  assertReachable(
    rooms,
    ops.list,
    [{ a: PIER_ID, b: FORE_DECK }, ...plan.cores.flatMap((c) => c.links), ...plan.links],
    PIER_ID,
  );

  // 9. 壁（下の階は次の階の床面まで立ち上げ、外から継ぎ目が見えないようにする）・船体・岸壁の海側の縁
  const walls: BoxDef[] = [];
  for (const fy of levels) {
    const rects = rooms.filter((r) => !r.outdoor && Math.abs(r.floorY - fy) < EPS).map((r) => r.rect);
    const openings: Opening[] = [
      ...ops.list.filter((o) => Math.abs(o.floorY - fy) < EPS).map((o) => ({ axis: o.axis, c: o.c, center: o.center, width: o.width, lintelY: lintel })),
      ...windowOps.filter((o) => Math.abs(o.floorY - fy) < EPS),
    ];
    walls.push(...buildWalls(rects, openings, t, fy < top - EPS ? H : clear, fy));
  }
  walls.push(boxFromBounds(0, X2, -hb, hb, 0, round3(y1 - slab), 'metal'));
  // 防舷材の帯。甲板のスラブの小口（床材の色）を隠す。上面は甲板よりわずかに低く、タラップの昇降を妨げない
  const beltY = round3(y1 - slab - 0.06);
  const belt = (x0: number, x1: number, z0: number, z1: number): void => {
    walls.push(boxFromBounds(x0, x1, z0, z1, beltY, round3(y1 - 0.02 - beltY), 'metal'));
  };
  belt(-BELT_T, X2 + BELT_T, hb, hb + BELT_T);
  belt(-BELT_T, X2 + BELT_T, -hb - BELT_T, -hb);
  belt(-BELT_T, 0, -hb, hb);
  belt(X2, X2 + BELT_T, -hb, hb);
  // 煙突（屋根の上。見た目だけ）
  const roofY = round3(top + clear);
  const fx = round3(X2 - 6);
  walls.push(boxFromBounds(fx, fx + 2.6, -1.1, 1.1, roofY, 2.6, 'metal'));
  walls.push(boxFromBounds(fx - 0.12, fx + 2.72, -1.22, 1.22, roofY + 2.6, 0.3, 'metal'));
  const quay = (x0: number, x1: number): void => {
    if (x1 - x0 > 0.05) walls.push(boxFromBounds(x0, x1, round3(hb - QUAY_RAIL_T / 2), round3(hb + QUAY_RAIL_T / 2), 0, st.railHeight, 'metal'));
  };
  quay(lot.x0, 0);
  quay(X2, lot.x1);

  // 10. 手すり（甲板・側廊・船尾の踊り場・階段穴）。人だけを止め、海と岸壁を見通せる
  const rails: BoxDef[] = addHoleRailings(holes, st.railHeight, RAIL_T);
  const rail = (x0: number, x1: number, z0: number, z1: number, y: number): void => {
    if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return;
    rails.push({ ...boxFromBounds(round3(x0), round3(x1), round3(z0), round3(z1), y, st.railHeight), prop: 'rail' });
  };
  const inHb = hb - RAIL_T;
  rail(0, gx - gw / 2, inHb, hb, y1);
  rail(gx + gw / 2, X1, inHb, hb, y1);
  rail(0, X1, -hb, -inHb, y1);
  rail(0, RAIL_T, -inHb, inHb, y1);
  rail(staffLanding.rect.x0, sx - gw / 2, inHb, hb, y1);
  rail(sx + gw / 2, X2, inHb, hb, y1);
  rail(X2 - RAIL_T, X2, staffLanding.rect.z0 + t / 2, inHb, y1);
  rail(X1, X2, inHb, hb, y2);
  rail(X1, X2, -hb, -inHb, y2);
  for (const x of [X1, X2 - RAIL_T]) rail(x, x + RAIL_T, hs + t / 2, inHb, y2);
  rail(X2 - RAIL_T, X2, -inHb, -hs - t / 2, y2);
  // 左舷の前端は、外階段の上がり口だけ開ける
  rail(X1, X1 + RAIL_T, -inHb, extZ - st.width / 2, y2);
  rail(X1, X1 + RAIL_T, extZ + st.width / 2, -hs - t / 2, y2);

  // 11. 床（岸壁は船体の外。船の下は船体の箱）
  const hullRect: Rect = { x0: 0, z0: -hb, x1: X2, z1: hb };
  const floors: BoxDef[] = [
    ...subtractRects(lot, [hullRect]).map((p) => boxFromBounds(p.x0, p.x1, p.z0, p.z1, -slab, slab, 'concrete')),
    ...subtractFloorHoles(splitDecksByRoomsBelow(rooms.filter((r) => r.id !== PIER_ID), H), holesByFloor, slab, () => 'metal'),
  ];

  const doors = hingeStairDoors(openingsToDoors(rng, ops.list, door.maxAngle), plan.cores);
  const nS = entities.filter((e) => e.type === 'suspect').length;
  const u = tpl.entities.briefingUncertainty;
  const est = (n: number): { min: number; max: number } => ({ min: Math.max(0, n - rng.int(0, u)), max: n + rng.int(0, u) });
  const summary = rng.pick(tpl.summaries) ?? tpl.summaries[0]!;
  const sw = swapsAxes(frame);

  return {
    id: mapId,
    name: tpl.name,
    motif: tpl.motif,
    seed,
    briefing: { summary, estimatedSuspects: est(nS), estimatedHostages: est(entities.length - nS) },
    // ceilingHeight は最上層の天井、storyHeight は各室の有効高
    ceilingHeight: round3(top + clear),
    storyHeight: clear,
    floor: lotSize(frame),
    playerSpawn: mapSpawn(frame, spawn),
    allies: allies.map((a) => mapFacing(frame, a)),
    walls: walls.map((b) => mapBox(frame, b)),
    doors: doors.map((d) => mapDoor(frame, d)),
    windows: windows.map((w) => mapWindow(frame, w)),
    covers: [...grid.covers, ...plan.fixtures, ...rails].map((b) => mapBox(frame, b)),
    entities: entities.map((e) => mapFacing(frame, e)),
    rooms: toRoomDefs(rooms, clear).map((r) => {
      const p = mapPoint(frame, r.x, r.z);
      return { ...r, x: p.x, z: p.z, width: sw ? r.depth : r.width, depth: sw ? r.width : r.depth };
    }),
    floors: floors.map((b) => mapBox(frame, b)),
    stairs: stairs.map((sd) => mapStair(frame, sd)),
    items: [],
  };
}
