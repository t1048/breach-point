import type { BoxDef, DedicatedRoomDef, GeneratedMapRaw, SupermarketGeneratorTemplate, WindowDef } from '../../core/types';
import { RetryGeneration } from './GraphPlanner';
import { EPS, MAX_FURNITURE_TRIES, buildWalls, round3, subtractRects, type Opening, type Rect } from './Layout';
import { PlacementGrid } from './Placement';
import { Rng } from './Rng';
import { computeSiteFrame, lotSize, mapBox, mapDoor, mapFacing, mapPoint, mapSpawn, mapWindow, pickSiteTransform, swapsAxes } from './SiteTransform';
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

const FRONT_ID = 'front_approach';
const REAR_ID = 'rear_lane';

/**
 * 深夜のスーパーマーケット（ワンフロア）。正準座標では正面（駐車場・レジ帯）が +Z、裏手（搬入ドック）が -Z。
 *   z ∈ [0, Bd]            バックヤード（搬入ドック・冷蔵室・店長事務所・トイレ…）
 *   z ∈ [Bd, Bd+Cd]        従業員通路
 *   z ∈ [.., Fz0]          売場（陳列ゴンドラの平行アイル＋横断通路＋冷凍ケース、正面寄りにレジ列）
 *   z ∈ [Fz0, D]           正面帯（中央の風除室と左右の小部屋）
 * 突入口は正面の風除室（A）と裏手の搬入ドック（B）の 2 方向。
 */
export function generateSupermarket(tpl: SupermarketGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw {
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
    `[generator:${tpl.id}] seed=${seed}: ${tpl.maxAttempts} 回の試行でスーパーマーケットを生成できませんでした (${lastError instanceof Error ? lastError.message : String(lastError)})`,
  );
}

function roomFrom(def: DedicatedRoomDef, id: string, rect: Rect): DRoom {
  return {
    id,
    name: def.name,
    floorY: 0,
    rect,
    outdoor: false,
    spawnWeight: def.spawnWeight,
    ...(def.floorMaterial !== undefined ? { floorMaterial: def.floorMaterial } : {}),
    furniture: def.furniture,
  };
}

/** 必須数（minCount）を満たしてから重み付きで count 個まで選ぶ。 */
function pickDefs(rng: Rng, defs: readonly DedicatedRoomDef[], count: number): DedicatedRoomDef[] {
  const used = new Map<string, number>();
  const out: DedicatedRoomDef[] = [];
  for (const d of defs) {
    for (let k = 0; k < d.minCount && out.length < count; k++) {
      out.push(d);
      used.set(d.id, (used.get(d.id) ?? 0) + 1);
    }
  }
  while (out.length < count) {
    const next = rng.weighted(
      defs.filter((d) => (used.get(d.id) ?? 0) < d.maxCount),
      (d) => d.weight,
    );
    if (!next) break;
    out.push(next);
    used.set(next.id, (used.get(next.id) ?? 0) + 1);
  }
  return out;
}

/** 幅 total を defs の幅範囲に収まるように配分する（最初の要素 = 伸縮担当）。収まらなければ null。 */
function fitWidths(rng: Rng, defs: readonly DedicatedRoomDef[], total: number, s: number): number[] | null {
  const ws = defs.map((d) => snapLen(rng, d.width, s));
  let diff = round3(total - ws.reduce((a, b) => a + b, 0));
  // 足りなければ先頭（搬入ドック・在庫）から伸ばし、余れば最大幅超過も許す。多すぎれば各室を最小まで縮める。
  for (let guard = 0; Math.abs(diff) > EPS && guard < 400; guard++) {
    if (diff > 0) {
      const i = guard % ws.length === 0 || ws.length === 1 ? 0 : guard % ws.length;
      ws[i] = round3(ws[i]! + s);
      diff = round3(diff - s);
    } else {
      let shrunk = false;
      for (let i = 0; i < ws.length && diff < 0; i++) {
        const min = Math.max(defs[i]!.width.min, 2.4);
        if (ws[i]! - s >= min - EPS) {
          ws[i] = round3(ws[i]! - s);
          diff = round3(diff + s);
          shrunk = true;
        }
      }
      if (!shrunk) return null;
    }
  }
  return Math.abs(diff) > EPS ? null : ws;
}

function buildOnce(
  tpl: SupermarketGeneratorTemplate,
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
  const sf = tpl.salesFloor;
  const door = tpl.door;

  // 1. 外形
  const W = snapLen(rng, tpl.building.width, s);
  const Bd = snapLen(rng, tpl.building.backDepth, s);
  const Cd = snapLen(rng, tpl.building.corridorDepth, s);
  const S = snapLen(rng, tpl.building.salesDepth, s);
  const Fd = snapLen(rng, tpl.building.frontDepth, s);
  const salesZ0 = round3(Bd + Cd);
  const Fz0 = round3(salesZ0 + S);
  const D = round3(Fz0 + Fd);

  const rooms: DRoom[] = [];
  const ops = new OpeningList();
  const grid = new PlacementGrid();

  // 2. 正面帯: 風除室と左右の小部屋
  const vw = snapLen(rng, tpl.building.vestibuleWidth, s);
  const vCenter = snapTo(W / 2 + rng.range(-W * 0.18, W * 0.18), s);
  const vx0 = round3(Math.max(4, Math.min(W - 4 - vw, vCenter - vw / 2)));
  const vx1 = round3(vx0 + vw);
  const vestibule: DRoom = {
    id: 'vestibule',
    name: tpl.names.vestibule,
    floorY: 0,
    rect: { x0: vx0, z0: Fz0, x1: vx1, z1: D },
    outdoor: false,
    spawnWeight: 0,
    floorMaterial: 'tile',
    furniture: [],
  };
  const sales: DRoom = {
    id: 'sales_floor',
    name: tpl.names.sales,
    floorY: 0,
    rect: { x0: 0, z0: salesZ0, x1: W, z1: Fz0 },
    outdoor: false,
    spawnWeight: sf.spawnWeight,
    floorMaterial: 'tile',
    furniture: [],
  };
  const corridor: DRoom = {
    id: 'staff_corridor',
    name: tpl.names.corridor,
    floorY: 0,
    rect: { x0: 0, z0: Bd, x1: W, z1: salesZ0 },
    outdoor: false,
    spawnWeight: tpl.corridorSpawnWeight,
    floorMaterial: 'concrete',
    furniture: [],
  };
  rooms.push(vestibule, sales, corridor);
  const sideDefs = pickDefs(rng, tpl.frontSideRooms, 2);
  if (sideDefs.length < 2) throw new RetryGeneration('正面の小部屋候補が足りません');
  const sideRooms = [
    roomFrom(sideDefs[0]!, `${sideDefs[0]!.id}_0`, { x0: 0, z0: Fz0, x1: vx0, z1: D }),
    roomFrom(sideDefs[1]!, `${sideDefs[1]!.id}_1`, { x0: vx1, z0: Fz0, x1: W, z1: D }),
  ];
  rooms.push(...sideRooms);

  // 3. バックヤード
  const nBack = rng.intInRange(tpl.backRooms.count);
  const others = rng.shuffle(pickDefs(rng, tpl.backRooms.others, Math.max(0, nBack - 1)));
  let backDefs: DedicatedRoomDef[] = [tpl.backRooms.dock, ...others];
  let widths = fitWidths(rng, backDefs, W, s);
  while (!widths && backDefs.length > 1) {
    backDefs = backDefs.slice(0, -1);
    widths = fitWidths(rng, backDefs, W, s);
  }
  if (!widths) throw new RetryGeneration('バックヤードの幅が合いません');
  // 並び順は搬入ドックの位置を含めてランダム
  const order = rng.shuffle(backDefs.map((_, i) => i));
  const backRooms: DRoom[] = [];
  let cx = 0;
  for (const i of order) {
    const def = backDefs[i]!;
    const x1 = round3(cx + widths[i]!);
    const room = roomFrom(def, `${def.id}_${backRooms.length}`, { x0: cx, z0: 0, x1, z1: Bd });
    backRooms.push(room);
    cx = x1;
  }
  rooms.push(...backRooms);
  const dock = backRooms.find((r) => r.id.startsWith(`${tpl.backRooms.dock.id}_`))!;

  // 4. 開口
  const entranceX = snapTo((vx0 + vx1) / 2, s);
  ops.add(0, 'x', D, entranceX, door.entranceWidth, vestibule.id, FRONT_ID, true);
  // 風除室 → 売場は自動ドアの開口（扉板なし）。二重扉の狭い風除室で突入隊が詰まらない
  ops.add(0, 'x', Fz0, entranceX, door.entranceWidth, vestibule.id, sales.id).open = true;
  for (const r of sideRooms) {
    const c = pickDoorCenter(rng, r.rect.x0, r.rect.x1, door.width, t, door.margin, s);
    if (c === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
    ops.add(0, 'x', Fz0, c, door.width, r.id, sales.id);
  }
  // 売場 → 従業員通路は左右 2 か所
  const thirds: [number, number][] = [
    [0, round3(W * 0.4)],
    [round3(W * 0.6), W],
  ];
  for (const [lo, hi] of thirds) {
    const c = pickDoorCenter(rng, lo, hi, door.width, t, door.margin, s);
    if (c === null) throw new RetryGeneration('売場から通路への扉を置けません');
    ops.add(0, 'x', salesZ0, c, door.width, sales.id, corridor.id);
  }
  for (const r of backRooms) {
    const w = r === dock ? door.dockWidth : door.width;
    const c = pickDoorCenter(rng, r.rect.x0, r.rect.x1, w, t, door.margin, s);
    if (c === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
    ops.add(0, 'x', Bd, c, w, r.id, corridor.id);
  }
  // 裏口（搬入ドック）
  const dockDoorX = pickDoorCenter(rng, dock.rect.x0, dock.rect.x1, door.dockWidth, t, door.margin, s);
  if (dockDoorX === null) throw new RetryGeneration('搬入口を置けません');
  ops.add(0, 'x', 0, dockDoorX, door.dockWidth, dock.id, REAR_ID, true);
  // 隣り合うバックヤードの連絡扉（トイレは除く）
  for (let i = 0; i + 1 < backRooms.length; i++) {
    const a = backRooms[i]!;
    const b = backRooms[i + 1]!;
    if (/toilet/.test(a.id) || /toilet/.test(b.id) || !rng.chance(0.45)) continue;
    const c = pickDoorCenter(rng, 0, Bd, door.width, t, door.margin, s);
    if (c !== null) ops.add(0, 'z', a.rect.x1, c, door.width, a.id, b.id);
  }
  lockDoors(rng, ops.list, door.lockedChance, door.maxLocked);

  // 5. 窓（正面のガラス張り）
  const windows: WindowDef[] = [];
  const windowOps: Opening[] = [];
  const win = tpl.window;
  const wm = win.width / 2 + t / 2 + door.margin;
  for (const r of [...sideRooms, vestibule]) {
    const len = r.rect.x1 - r.rect.x0;
    const k = Math.max(0, Math.floor((len - 1) / win.spacing));
    for (let i = 0; i < k; i++) {
      const x = snapTo(r.rect.x0 + (len * (i + 1)) / (k + 1), s);
      if (x < r.rect.x0 + wm - EPS || x > r.rect.x1 - wm + EPS) continue;
      if (ops.list.some((o) => o.axis === 'x' && Math.abs(o.c - D) < EPS && Math.abs(o.center - x) < o.width / 2 + win.width / 2 + 0.3)) continue;
      if (windowOps.some((o) => Math.abs(o.center - x) < win.width + 0.3)) continue;
      windowOps.push({ axis: 'x', c: D, center: x, width: win.width, window: { sill: win.sill, height: win.height } });
      windows.push({ x, z: D, yaw: 0, width: win.width, height: win.height, sill: win.sill });
    }
  }

  // 6. 敷地とスポーン
  const spawn = { x: entranceX, y: 0, z: round3(D + tpl.site.spawnSetback), yaw: 0 };
  const indoorSq = indoorArea(rooms);
  const allies = placeAllies(spawn, indoorSq, tpl.site.allyLateralOffset, tpl.site.allyBackOffset);
  const allyMaxZ = Math.max(spawn.z, ...allies.map((a) => a.z));
  const lotBounds: Rect = {
    x0: -tpl.site.margin,
    z0: round3(-tpl.lot.rearDepth - tpl.site.margin),
    x1: round3(W + tpl.site.margin),
    z1: round3(Math.max(D + tpl.lot.frontDepth, allyMaxZ + 2) + tpl.site.margin),
  };
  const { rot, mirrorX } = pickSiteTransform(tpl.site.rotationsAllowed, tpl.site.mirrorAllowed, () => rng.next());
  const frame = computeSiteFrame(lotBounds, 0, s, rot, mirrorX);
  const lot: Rect = {
    x0: round3((-frame.halfW - frame.dX) * s),
    z0: round3((-frame.halfD - frame.dZ) * s),
    x1: round3((frame.halfW - frame.dX) * s),
    z1: round3((frame.halfD - frame.dZ) * s),
  };
  const front: DRoom = { id: FRONT_ID, name: tpl.site.approachName, floorY: 0, rect: { x0: lot.x0, z0: D, x1: lot.x1, z1: lot.z1 }, outdoor: true, spawnWeight: 0, furniture: [] };
  const rear: DRoom = { id: REAR_ID, name: tpl.names.rearLane, floorY: 0, rect: { x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: 0 }, outdoor: true, spawnWeight: 0, furniture: [] };
  rooms.push(front, rear);
  for (const a of allies) grid.addKeepOut({ x0: a.x - 0.6, z0: a.z - 0.6, x1: a.x + 0.6, z1: a.z + 0.6 }, 0);
  grid.addKeepOut({ x0: spawn.x - 1.6, z0: spawn.z - 1.6, x1: spawn.x + 1.6, z1: spawn.z + 1.6 }, 0);

  // 7. 扉の開き代・入口からの見通し通路
  for (const o of ops.list) {
    const reach = o.width + door.swingClearance;
    grid.addKeepOut(openingStrip(o, o.width / 2 + OPENING_SIDE_PAD, -reach, reach), 0);
  }
  // 正面入口からまっすぐ売場奥へ抜ける通路（レジを置かない）
  grid.addKeepOut({ x0: entranceX - 1.1, z0: salesZ0, x1: entranceX + 1.1, z1: Fz0 }, 0);
  // 正面入口から駐車場への動線と、搬入口の外
  grid.addKeepOut({ x0: entranceX - 1.6, z0: D, x1: entranceX + 1.6, z1: spawn.z }, 0);
  grid.addKeepOut({ x0: dockDoorX - 2.0, z0: -3.5, x1: dockDoorX + 2.0, z1: 0 }, 0);

  // 8. 売場の什器
  const pushBox = (rect: Rect, prop: string, height: number, yaw: 0 | 90, gap = 0.05): boolean => {
    const w = rect.x1 - rect.x0;
    const d = rect.z1 - rect.z0;
    const box: BoxDef =
      yaw === 90
        ? { x: round3((rect.x0 + rect.x1) / 2), z: round3((rect.z0 + rect.z1) / 2), width: round3(d), depth: round3(w), height, yaw: 90, prop }
        : { x: round3((rect.x0 + rect.x1) / 2), z: round3((rect.z0 + rect.z1) / 2), width: round3(w), depth: round3(d), height, yaw: 0, prop };
    return grid.placeBox(rect, box, 0, gap);
  };
  const inner = { x0: t / 2, x1: W - t / 2, z0: salesZ0 + t / 2, z1: Fz0 - t / 2 };
  // レジ列（正面壁寄り。ベルトは Z 方向）
  const co = sf.checkout;
  const coZ1 = round3(inner.z1 - sf.frontAisle);
  const coZ0 = round3(coZ1 - co.length);
  const nCo = rng.intInRange(co.count);
  const coPitch = co.width + co.gap;
  const coSpan = nCo * coPitch - co.gap;
  const coStart = snapTo(Math.min(Math.max(inner.x0 + sf.perimeterAisle, entranceX - coSpan / 2 + rng.range(-2, 2)), inner.x1 - sf.perimeterAisle - coSpan), s);
  let placedCo = 0;
  for (let i = 0; i < nCo + 3 && placedCo < nCo; i++) {
    const x0 = round3(coStart + i * coPitch);
    if (x0 + co.width > inner.x1 - sf.perimeterAisle) break;
    if (pushBox({ x0, x1: round3(x0 + co.width), z0: coZ0, z1: coZ1 }, 'checkout_lane', co.height, 90)) placedCo++;
  }
  // 陳列ゴンドラ（Z 方向に平行なアイル）
  const wallShelves = rng.chance(sf.wallShelf.chance);
  const sideInset = sf.perimeterAisle + (wallShelves ? sf.wallShelf.depth : 0);
  const shX0 = inner.x0 + sideInset;
  const shX1 = inner.x1 - sideInset;
  const shZ0 = round3(inner.z0 + sf.perimeterAisle);
  const shZ1 = round3(coZ0 - co.backGap);
  const shelfLen = shZ1 - shZ0;
  if (shelfLen < 2.4) throw new RetryGeneration('売場の奥行が足りません');
  const aisle = snapLen(rng, sf.aisleWidth, s);
  const pitch = sf.shelf.depth + aisle;
  const nCols = Math.floor((shX1 - shX0 + aisle) / pitch);
  if (nCols < 2) throw new RetryGeneration('陳列棚の列が足りません');
  const blockW = nCols * pitch - aisle;
  const colX0 = round3(shX0 + (shX1 - shX0 - blockW) / 2);
  const segments: [number, number][] = [];
  let crossZ: [number, number] | null = null;
  if (shelfLen >= 2 * sf.crossAisle.minShelfLen + sf.crossAisle.width) {
    const lo = shZ0 + sf.crossAisle.minShelfLen;
    const hi = shZ1 - sf.crossAisle.minShelfLen - sf.crossAisle.width;
    const cz0 = snapTo(rng.range(lo, Math.max(lo, hi)), s);
    crossZ = [cz0, round3(cz0 + sf.crossAisle.width)];
    segments.push([shZ0, cz0], [crossZ[1], shZ1]);
  } else {
    segments.push([shZ0, shZ1]);
  }
  const colCenters: number[] = [];
  for (let i = 0; i < nCols; i++) {
    const cxCol = round3(colX0 + i * pitch + sf.shelf.depth / 2);
    colCenters.push(cxCol);
    // 入口からの見通し通路にかかる列は抜く
    if (Math.abs(cxCol - entranceX) < 1.1 + sf.shelf.depth / 2) continue;
    for (const [z0, z1] of segments) {
      pushBox({ x0: round3(cxCol - sf.shelf.depth / 2), x1: round3(cxCol + sf.shelf.depth / 2), z0, z1 }, 'gondola_shelf', sf.shelf.height, 90);
    }
  }
  // 壁際の棚（売場の両側壁）
  if (wallShelves) {
    for (const [z0, z1] of segments) {
      pushBox({ x0: inner.x0, x1: round3(inner.x0 + sf.wallShelf.depth), z0, z1 }, 'gondola_shelf', sf.wallShelf.height, 90);
      pushBox({ x0: round3(inner.x1 - sf.wallShelf.depth), x1: inner.x1, z0, z1 }, 'gondola_shelf', sf.wallShelf.height, 90);
    }
  }
  // 横断通路の平置き冷凍ケース（棚の列の延長上）
  if (crossZ) {
    const fz = round3((crossZ[0] + crossZ[1]) / 2);
    for (const cxCol of colCenters) {
      if (Math.abs(cxCol - entranceX) < 1.1 + sf.freezer.width / 2) continue;
      if (!rng.chance(sf.freezer.chance)) continue;
      pushBox(
        { x0: round3(cxCol - sf.freezer.width / 2), x1: round3(cxCol + sf.freezer.width / 2), z0: round3(fz - sf.freezer.depth / 2), z1: round3(fz + sf.freezer.depth / 2) },
        'freezer_case',
        sf.freezer.height,
        0,
      );
    }
  }
  // 倒れた商品の箱（アイルの棚側に寄せ、通路幅を半分以上残す）
  const nClutter = rng.intInRange(sf.clutter.count);
  for (let k = 0, tries = 0; k < nClutter && tries < 30; tries++) {
    const i = rng.int(0, nCols - 2);
    const seg = rng.pick(segments)!;
    const ax0 = round3(colCenters[i]! + sf.shelf.depth / 2);
    const left = rng.chance(0.5);
    const x0 = left ? round3(ax0 + 0.02) : round3(ax0 + aisle - sf.clutter.width - 0.02);
    const z0 = round3(rng.range(seg[0], Math.max(seg[0], seg[1] - sf.clutter.depth)));
    if (pushBox({ x0, x1: round3(x0 + sf.clutter.width), z0, z1: round3(z0 + sf.clutter.depth) }, rng.chance(0.5) ? 'crates' : 'pallet', rng.chance(0.5) ? sf.clutter.height : 0.16, 0, 0)) k++;
  }

  // 9. 各室の家具
  furnishRooms(rng, grid, rooms, t, tpl.furnitureGap, tpl.wallClearance, MAX_FURNITURE_TRIES);

  // 10. 駐車場: 入口脇のカート置き場と駐車車両
  const nBays = rng.intInRange(tpl.lot.cartBays);
  for (let k = 0, tries = 0; k < nBays && tries < 12; tries++) {
    const side = rng.chance(0.5) ? 1 : -1;
    const bx = round3(entranceX + side * rng.range(2.6, 5.5));
    const rect = { x0: round3(bx - 1.2), x1: round3(bx + 1.2), z0: round3(D + 0.9), z1: round3(D + 1.8) };
    if (rect.x0 < 0.5 || rect.x1 > W - 0.5) continue;
    if (pushBox(rect, 'cart_bay', 1.0, 0, 0.4)) k++;
  }
  const nCars = rng.intInRange(tpl.lot.cars);
  const carZ = round3(D + tpl.lot.frontDepth * 0.5);
  for (let k = 0, tries = 0; k < nCars && tries < 24; tries++) {
    const x = round3(rng.range(lot.x0 + 3, lot.x1 - 3));
    const vertical = rng.chance(0.6);
    const len = 4.4;
    const wid = 1.85;
    const rect = vertical
      ? { x0: round3(x - wid / 2), x1: round3(x + wid / 2), z0: round3(carZ - len / 2), z1: round3(carZ + len / 2) }
      : { x0: round3(x - len / 2), x1: round3(x + len / 2), z0: round3(carZ - wid / 2), z1: round3(carZ + wid / 2) };
    if (rect.z1 > lot.z1 - 0.5) continue;
    if (Math.abs(x - entranceX) < 3.2) continue;
    if (pushBox(rect, rng.chance(0.5) ? 'car' : 'suv', 1.5, vertical ? 90 : 0, 0.8)) k++;
  }

  // 11. 人物
  const entities = placeEntities(tpl.entities, rng, grid, rooms, ops.list, spawn, indoorSq, t, isLastAttempt, {
    exclude: new Set([vestibule.id]),
  });

  // 12. 到達性（正面と裏手は敷地の外周で繋がる）
  assertReachable(rooms, ops.list, [{ a: FRONT_ID, b: REAR_ID }], FRONT_ID);

  // 13. 壁・床
  const buildingRect: Rect = { x0: 0, z0: 0, x1: W, z1: D };
  const indoorRects = rooms.filter((r) => !r.outdoor).map((r) => r.rect);
  const wallOps: Opening[] = [
    ...ops.list.map((o) => ({ axis: o.axis, c: o.c, center: o.center, width: o.width, lintelY: lintel })),
    ...windowOps,
  ];
  const walls = buildWalls(indoorRects, wallOps, t, clear, 0).map((w) => {
    const exterior = Math.abs(w.x - w.width / 2 - 0) < 0.25 || Math.abs(w.x + w.width / 2 - W) < 0.25 || Math.abs(w.z - w.depth / 2 - 0) < 0.25 || Math.abs(w.z + w.depth / 2 - D) < 0.25;
    const isOuter = exterior && (w.depth <= w.width + EPS ? Math.abs(w.z) < 0.25 || Math.abs(w.z - D) < 0.25 : Math.abs(w.x) < 0.25 || Math.abs(w.x - W) < 0.25);
    w.material = isOuter ? 'brick' : w.z < salesZ0 - 0.15 ? 'concrete' : 'plaster';
    return w;
  });
  const slab = tpl.slabThickness;
  const floors: BoxDef[] = [];
  const addSlab = (r: Rect, material: string): void => {
    floors.push({ x: round3((r.x0 + r.x1) / 2), z: round3((r.z0 + r.z1) / 2), y: round3(-slab), width: round3(r.x1 - r.x0), depth: round3(r.z1 - r.z0), height: slab, material });
  };
  for (const piece of subtractRects(lot, [buildingRect])) addSlab(piece, 'concrete');
  for (const r of rooms) if (!r.outdoor) addSlab(r.rect, r.floorMaterial ?? 'tile');

  const doors = openingsToDoors(rng, ops.list, door.maxAngle);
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
    motif: 'supermarket',
    seed,
    briefing: { summary, estimatedSuspects: est(nS), estimatedHostages: est(nC) },
    ceilingHeight: clear,
    storyHeight: clear,
    floor: lotSize(frame),
    playerSpawn: mapSpawn(frame, spawn),
    allies: allies.map((a) => mapFacing(frame, a)),
    walls: walls.map((b) => mapBox(frame, b)),
    doors: doors.map((d) => mapDoor(frame, d)),
    windows: windows.map((w) => mapWindow(frame, w)),
    covers: grid.covers.map((b) => mapBox(frame, b)),
    entities: entities.map((e) => mapFacing(frame, e)),
    rooms: roomDefs.map((r) => {
      const p = mapPoint(frame, r.x, r.z);
      return { ...r, x: p.x, z: p.z, width: sw ? r.depth : r.width, depth: sw ? r.width : r.depth };
    }),
    floors: floors.map((b) => mapBox(frame, b)),
    stairs: [],
    items: [],
  };
}
