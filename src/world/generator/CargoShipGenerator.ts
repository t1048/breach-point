import type { BoxDef, CargoShipGeneratorTemplate, DedicatedRoomDef, GeneratedMapRaw, StairDef, WindowDef } from '../../core/types';
import { RetryGeneration } from './GraphPlanner';
import { EPS, MAX_FURNITURE_TRIES, buildWalls, round3, subtractRects, type Opening, type Rect } from './Layout';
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

const PIER_ID = 'pier';
const CARGO_ID = 'cargo_deck';
const PROM_STAR = 'promenade_starboard';
const PROM_PORT = 'promenade_port';
const WING_STAR = 'wing_starboard';
const WING_PORT = 'wing_port';
const RAIL_T = 0.1;

/**
 * 岸壁に係留された貨物船。正準座標では船首 x=0 → 船尾 x=L、船幅は z ∈ [-hb, hb]、岸壁は +Z 側（地表 y=0）。
 *   y1（甲板階）  : 前方は屋外の貨物甲板（コンテナ）。後方の上部構造 1 層目は前面通路と機関制御室・調理室など。
 *   y2（居住区）  : 前面ロビー（両舷の水密扉）→ 中央の狭い通路と左右の船室。両舷は屋外の側廊で、貨物甲板から外階段で上がる。
 *   y3（船橋）    : 操舵室・海図室・通信室と両舷のウィング。居住区の通路から船内階段で上がる。
 * 突入は岸壁のタラップ → 貨物甲板から、甲板階の水密扉・両舷の側廊（挟撃）の 3 方向。
 */
export function generateCargoShip(tpl: CargoShipGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw {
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
    `[generator:${tpl.id}] seed=${seed}: ${tpl.maxAttempts} 回の試行で貨物船を生成できませんでした (${lastError instanceof Error ? lastError.message : String(lastError)})`,
  );
}

function roomFrom(def: DedicatedRoomDef, id: string, rect: Rect, floorY: number): DRoom {
  return {
    id,
    name: def.name,
    floorY,
    rect,
    outdoor: false,
    spawnWeight: def.spawnWeight,
    ...(def.floorMaterial !== undefined ? { floorMaterial: def.floorMaterial } : {}),
    furniture: def.furniture,
  };
}

function plainRoom(id: string, name: string, rect: Rect, floorY: number, spawnWeight: number, floorMaterial = 'metal'): DRoom {
  return { id, name, floorY, rect, outdoor: false, spawnWeight, floorMaterial, furniture: [] };
}

function outdoorRoom(id: string, name: string, rect: Rect, floorY: number): DRoom {
  return { id, name, floorY, rect, outdoor: true, spawnWeight: 0, furniture: [] };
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

/** total を n 室へ、各室の幅範囲を目安に配分する（格子スナップ・最小 minW）。収まらなければ null。 */
function splitLength(rng: Rng, defs: readonly DedicatedRoomDef[], total: number, s: number, minW: number): number[] | null {
  const ws = defs.map((d) => snapLen(rng, d.width, s));
  let diff = round3(total - ws.reduce((a, b) => a + b, 0));
  for (let guard = 0; Math.abs(diff) > EPS && guard < 600; guard++) {
    // 格子に乗らない端数は最後の室で吸収する
    if (Math.abs(diff) < s - EPS && ws[ws.length - 1]! + diff >= minW - EPS) {
      ws[ws.length - 1] = round3(ws[ws.length - 1]! + diff);
      diff = 0;
      break;
    }
    const i = guard % ws.length;
    if (diff > 0) {
      ws[i] = round3(ws[i]! + s);
      diff = round3(diff - s);
    } else if (ws[i]! - s >= minW - EPS) {
      ws[i] = round3(ws[i]! - s);
      diff = round3(diff + s);
    } else if (ws.every((w) => w - s < minW - EPS)) {
      return null;
    }
  }
  return Math.abs(diff) > EPS ? null : ws;
}

function buildOnce(
  tpl: CargoShipGeneratorTemplate,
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
  const lintel = round3(Math.min(doorLeafHeight, clear));
  const st = tpl.stairs;
  const H = round3(st.steps * st.rise);
  const Fl = round3(st.steps * st.run);
  const y1 = H;
  const y2 = round3(2 * H);
  const y3 = round3(3 * H);
  const door = tpl.door;
  const su = tpl.superstructure;
  const dm = door.width / 2 + t / 2 + door.margin;

  // 1. 船体と上部構造の寸法
  const hb = snapLen(rng, { min: tpl.hull.beam.min / 2, max: tpl.hull.beam.max / 2 }, s);
  const X1 = snapLen(rng, tpl.hull.cargoLength, s);
  const pw = snapLen(rng, su.promenadeWidth, s);
  const hs = round3(hb - pw);
  const pp = tpl.superstructure.passageWidth;
  const ph = round3(pp / 2);
  if (hs - ph < door.width + t + 2 * door.margin + 0.2) throw new RetryGeneration('船室の奥行が足りません');
  const cw = snapLen(rng, su.corridorDepth, s);
  const lw = snapLen(rng, su.lobbyDepth, s);
  const nCab = rng.intInRange(su.cabinsPerSide);
  const cabLens: number[] = [];
  for (let i = 0; i < nCab; i++) cabLens.push(snapLen(rng, su.cabinLength, s));
  const passX0 = round3(X1 + lw);
  // 船内階段は 2 本: 甲板階 → 居住区（コンパニオンウェイ）と居住区 → 船橋。通路の左右の壁沿いに互い違いに置く
  const lowSide: 1 | -1 = rng.chance(0.5) ? 1 : -1;
  const stairSide: 1 | -1 = lowSide === 1 ? -1 : 1;
  const bandOf = (side: 1 | -1, w: number): [number, number] => (side === 1 ? [round3(ph - w), ph] : [-ph, round3(-ph + w)]);
  // 甲板階の階段室（前面通路から入る細長い区画。z 範囲は居住区の通路の内側）
  const wellW = round3(Math.max(2.0, 2 * dm));
  const [wz0, wz1] = bandOf(lowSide, wellW);
  const [lz0, lz1] = bandOf(lowSide, st.width);
  const lx0 = snapTo(Math.max(X1 + cw + 1.6, passX0 + 0.3), s);
  const lx1 = round3(lx0 + Fl);
  // 船橋への階段: 低い側（前）に扉の取れる余地、高い側（後）に上階の踊り場
  const fx0 = snapTo(Math.max(lx1 + 1.0, passX0 + 2 * dm + 0.6), s);
  const fx1 = round3(fx0 + Fl);
  const X2 = round3(fx1 + st.landing);
  // 船室の長さを通路の長さに合わせる（不足分は各室へ均等に足す）
  for (let guard = 0; round3(cabLens.reduce((a, b) => a + b, 0)) < round3(X2 - passX0) - EPS && guard < 400; guard++) {
    cabLens[guard % nCab] = round3(cabLens[guard % nCab]! + s);
  }
  if (round3(cabLens.reduce((a, b) => a + b, 0)) > round3(X2 - passX0) + EPS) {
    // 長すぎるときは最後の船室で吸収
    const over = round3(cabLens.reduce((a, b) => a + b, 0) - (X2 - passX0));
    cabLens[nCab - 1] = round3(cabLens[nCab - 1]! - over);
    if (cabLens[nCab - 1]! < 2.6 - EPS) throw new RetryGeneration('船室の長さが合いません');
  }
  const [sz0, sz1] = bandOf(stairSide, st.width);
  const X3a = round3(Math.max(X1, fx0 - snapLen(rng, su.wheelhouseDepth, s)));
  if (fx0 - X3a < 2.4 - EPS) throw new RetryGeneration('操舵室の奥行が足りません');

  const rooms: DRoom[] = [];
  const ops = new OpeningList();
  const grid = new PlacementGrid();

  // 2. 甲板階（y1）
  const cargoDeck = outdoorRoom(CARGO_ID, tpl.names.cargoDeck, { x0: 0, z0: -hb, x1: X1, z1: hb }, y1);
  const corridor = plainRoom('deck_corridor', tpl.names.corridor, { x0: X1, z0: -hb, x1: round3(X1 + cw), z1: hb }, y1, 0.6);
  rooms.push(cargoDeck, corridor);
  const well = plainRoom('deck_stairwell', tpl.names.stairLanding, { x0: round3(X1 + cw), z0: wz0, x1: X2, z1: wz1 }, y1, 0);
  well.isStair = true;
  rooms.push(well);
  const nDeck = rng.intInRange(tpl.deckRooms.count);
  const deckDefs = rng.shuffle(pickDefs(rng, tpl.deckRooms.defs, nDeck));
  const bands: [number, number][] = [
    [-hb, wz0],
    [wz1, hb],
  ];
  const lenA = bands[0]![1] - bands[0]![0];
  const lenB = bands[1]![1] - bands[1]![0];
  const nA = Math.min(deckDefs.length - 1, Math.max(1, Math.round((deckDefs.length * lenA) / (lenA + lenB))));
  const deckRooms: DRoom[] = [];
  for (const [bi, [b0, b1]] of bands.entries()) {
    let defs = bi === 0 ? deckDefs.slice(0, nA) : deckDefs.slice(nA);
    let ws = splitLength(rng, defs, round3(b1 - b0), s, 2.6);
    while (!ws && defs.length > 1) {
      defs = defs.slice(0, -1);
      ws = splitLength(rng, defs, round3(b1 - b0), s, 2.6);
    }
    if (!ws) throw new RetryGeneration('甲板階の部屋割りが合いません');
    let z = b0;
    defs.forEach((def, i) => {
      const z1 = round3(z + ws![i]!);
      deckRooms.push(roomFrom(def, `${def.id}_${deckRooms.length}`, { x0: round3(X1 + cw), z0: z, x1: X2, z1 }, y1));
      z = z1;
    });
  }
  rooms.push(...deckRooms);
  // 貨物甲板 → 前面通路の水密扉（外階段の下を避けて両舷寄りに 1〜2 枚）
  const foreDoorSides: (1 | -1)[] = rng.chance(0.6) ? [1, -1] : [rng.chance(0.5) ? 1 : -1];
  for (const side of foreDoorSides) {
    const lo = side === 1 ? 0.4 : -hs + 0.2;
    const hi = side === 1 ? hs - 0.2 : -0.4;
    const c = pickDoorCenter(rng, lo, hi, door.width, t, door.margin, s);
    if (c === null) throw new RetryGeneration('甲板階の水密扉を置けません');
    ops.add(y1, 'z', X1, c, door.width, corridor.id, CARGO_ID, true);
  }
  // 前面通路は狭いので、向かい合う扉の開き代が重ならないように z をずらす
  const foreZs = ops.list.filter((o) => o.roomB === CARGO_ID).map((o) => o.center);
  for (const r of [well, ...deckRooms]) {
    let c: number | null = null;
    for (let k = 0; k < 12; k++) {
      const cand = pickDoorCenter(rng, r.rect.z0, r.rect.z1, door.width, t, door.margin, s);
      if (cand === null) break;
      c = cand;
      if (foreZs.every((z) => Math.abs(z - cand) >= door.width + 0.4)) break;
      c = null;
    }
    if (c === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
    ops.add(y1, 'z', corridor.rect.x1, c, door.width, r.id, corridor.id);
  }
  for (let i = 0; i + 1 < deckRooms.length; i++) {
    if (!rng.chance(0.35)) continue;
    const a = deckRooms[i]!;
    const b = deckRooms[i + 1]!;
    if (Math.abs(a.rect.z1 - b.rect.z0) > EPS) continue;
    if (/toilet/.test(a.id) || /toilet/.test(b.id)) continue;
    const c = pickDoorCenter(rng, round3(X1 + cw), X2, door.width, t, door.margin, s);
    if (c !== null) ops.add(y1, 'x', a.rect.z1, c, door.width, a.id, b.id);
  }

  // 3. 居住区（y2）
  const lobby = plainRoom('cabin_lobby', tpl.names.lobby, { x0: X1, z0: -hs, x1: passX0, z1: hs }, y2, 0.5);
  const passage = plainRoom('cabin_corridor', tpl.names.passage, { x0: passX0, z0: -ph, x1: X2, z1: ph }, y2, 0.4);
  const promStar = outdoorRoom(PROM_STAR, tpl.names.promenadeStarboard, { x0: X1, z0: hs, x1: X2, z1: hb }, y2);
  const promPort = outdoorRoom(PROM_PORT, tpl.names.promenadePort, { x0: X1, z0: -hb, x1: X2, z1: -hs }, y2);
  rooms.push(lobby, passage, promStar, promPort);
  // 両舷の水密扉（挟撃の突入口）
  for (const side of [1, -1] as const) {
    const c = pickDoorCenter(rng, X1, passX0, door.width, t, door.margin, s);
    if (c === null) throw new RetryGeneration('ロビーの水密扉を置けません');
    ops.add(y2, 'x', side * hs, c, door.width, lobby.id, side === 1 ? PROM_STAR : PROM_PORT, true);
  }
  // ロビー → 通路は扉の無い開口
  ops.add(y2, 'z', passX0, 0, round3(pp - t), lobby.id, passage.id).open = true;
  const cabinDefs = pickDefs(rng, tpl.cabins, nCab * 2);
  if (cabinDefs.length < nCab * 2) throw new RetryGeneration('船室の候補が足りません');
  const shuffled = rng.shuffle(cabinDefs);
  const cabins: DRoom[] = [];
  for (const side of [1, -1] as const) {
    let x = passX0;
    const row: DRoom[] = [];
    for (let i = 0; i < nCab; i++) {
      const def = shuffled[(side === 1 ? 0 : nCab) + i]!;
      const x1 = round3(x + cabLens[i]!);
      const rect = side === 1 ? { x0: x, z0: ph, x1, z1: hs } : { x0: x, z0: -hs, x1, z1: -ph };
      row.push(roomFrom(def, `${def.id}_${side === 1 ? 's' : 'p'}${i}`, rect, y2));
      x = x1;
    }
    // 通路への扉。階段（吹き抜け）の脇は避ける
    const forbid: [number, number] = side === lowSide ? [round3(lx0 - 0.3), round3(lx1 + 0.3)] : [round3(fx0 - 0.4), X2];
    const linked = new Set<number>();
    for (let i = 0; i < row.length; i++) {
      const r = row[i]!;
      const spans: [number, number][] = [
        [r.rect.x0, Math.min(r.rect.x1, forbid[0])],
        [Math.max(r.rect.x0, forbid[1]), r.rect.x1],
      ];
      spans.sort((p, q) => q[1] - q[0] - (p[1] - p[0]));
      for (const [lo, hi] of spans) {
        if (hi - lo < 2 * dm - EPS) continue;
        const c = pickDoorCenter(rng, lo, hi, door.width, t, door.margin, s);
        if (c === null) continue;
        ops.add(y2, 'x', side * ph, c, door.width, r.id, passage.id);
        linked.add(i);
        break;
      }
    }
    // 通路側に扉を取れない船室は隣の船室から入る
    for (let i = 0; i < row.length; i++) {
      if (linked.has(i)) continue;
      const r = row[i]!;
      const j = linked.has(i - 1) ? i - 1 : linked.has(i + 1) ? i + 1 : -1;
      if (j < 0) throw new RetryGeneration(`${r.id} に扉を置けません`);
      const zc = pickDoorCenter(rng, r.rect.z0, r.rect.z1, door.width, t, door.margin, s);
      if (zc === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
      ops.add(y2, 'z', j < i ? r.rect.x0 : r.rect.x1, zc, door.width, row[j]!.id, r.id);
      linked.add(i);
    }
    cabins.push(...row);
  }
  rooms.push(...cabins);

  // 4. 船橋（y3）
  const br = tpl.bridge;
  const wheelhouse = roomFrom(br.wheelhouse, 'wheelhouse', { x0: X3a, z0: -hs, x1: fx0, z1: hs }, y3);
  const landing = plainRoom('bridge_landing', tpl.names.stairLanding, { x0: fx0, z0: -ph, x1: X2, z1: ph }, y3, 0);
  landing.isStair = true;
  const bStar = roomFrom(br.starboard, `${br.starboard.id}_s`, { x0: fx0, z0: ph, x1: X2, z1: hs }, y3);
  const bPort = roomFrom(br.port, `${br.port.id}_p`, { x0: fx0, z0: -hs, x1: X2, z1: -ph }, y3);
  const wingStar = outdoorRoom(WING_STAR, tpl.names.wingStarboard, { x0: X3a, z0: hs, x1: fx0, z1: hb }, y3);
  const wingPort = outdoorRoom(WING_PORT, tpl.names.wingPort, { x0: X3a, z0: -hb, x1: fx0, z1: -hs }, y3);
  rooms.push(wheelhouse, landing, bStar, bPort, wingStar, wingPort);
  for (const [side, r] of [
    [1, bStar],
    [-1, bPort],
  ] as const) {
    const c = pickDoorCenter(rng, fx1, X2, door.width, t, door.margin, s);
    if (c === null) throw new RetryGeneration('船橋の踊り場に扉を置けません');
    ops.add(y3, 'x', side * ph, c, door.width, landing.id, r.id);
    const zc = pickDoorCenter(rng, r.rect.z0, r.rect.z1, door.width, t, door.margin, s);
    if (zc === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
    ops.add(y3, 'z', fx0, zc, door.width, r.id, wheelhouse.id);
    const wc = pickDoorCenter(rng, X3a, fx0, door.width, t, door.margin, s);
    if (wc === null) throw new RetryGeneration('ウィングへの扉を置けません');
    ops.add(y3, 'x', side * hs, wc, door.width, wheelhouse.id, side === 1 ? WING_STAR : WING_PORT, true);
  }
  lockDoors(rng, ops.list, door.lockedChance, door.maxLocked);

  // 5. 階段（タラップ・両舷の外階段・船内階段）
  const stairs: StairDef[] = [];
  const gw = st.gangwayWidth;
  const gxLo = 2.5 + gw / 2;
  const gxHi = X1 - Fl - 2.5 - gw / 2;
  if (gxHi < gxLo) throw new RetryGeneration('タラップを置く甲板の長さが足りません');
  const gx = snapTo(rng.range(gxLo, gxHi), s);
  stairs.push({ id: 'gangway', x: gx, z: round3(hb + Fl / 2), yaw: 0, width: gw, steps: st.steps, rise: st.rise, run: st.run });
  const extZ = (side: 1 | -1): number => round3(side * (hs + pw / 2));
  for (const side of [1, -1] as const) {
    stairs.push({
      id: side === 1 ? 'deck_stair_starboard' : 'deck_stair_port',
      x: round3(X1 - Fl / 2),
      z: extZ(side),
      yaw: 270,
      width: st.width,
      steps: st.steps,
      rise: st.rise,
      run: st.run,
      y: y1,
    });
  }
  stairs.push({
    id: 'companionway',
    x: round3((lx0 + lx1) / 2),
    z: round3((lz0 + lz1) / 2),
    yaw: 270,
    width: st.width,
    steps: st.steps,
    rise: st.rise,
    run: st.run,
    y: y1,
  });
  stairs.push({
    id: 'bridge_stair',
    x: round3((fx0 + fx1) / 2),
    z: round3((sz0 + sz1) / 2),
    yaw: 270,
    width: st.width,
    steps: st.steps,
    rise: st.rise,
    run: st.run,
    y: y2,
  });
  const hole: Rect = { x0: fx0, z0: sz0, x1: fx1, z1: sz1 };
  const lowHole: Rect = { x0: lx0, z0: lz0, x1: lx1, z1: lz1 };

  // 6. 窓（操舵室の前面・船室の舷側・甲板階の舷側）
  const windows: WindowDef[] = [];
  const winOpsBy = new Map<number, Opening[]>();
  const win = tpl.window;
  const addWindow = (floorY: number, axis: 'x' | 'z', c: number, center: number, yaw: number): void => {
    const list = winOpsBy.get(floorY) ?? [];
    const clash =
      ops.list.some((o) => o.floorY === floorY && o.axis === axis && Math.abs(o.c - c) < EPS && Math.abs(o.center - center) < o.width / 2 + win.width / 2 + 0.3) ||
      list.some((o) => o.axis === axis && Math.abs(o.c - c) < EPS && Math.abs(o.center - center) < win.width + 0.3);
    if (clash) return;
    list.push({ axis, c, center, width: win.width, window: { sill: win.sill, height: win.height } });
    winOpsBy.set(floorY, list);
    const w: WindowDef = axis === 'x' ? { x: center, z: c, yaw, width: win.width, height: win.height, sill: win.sill } : { x: c, z: center, yaw, width: win.width, height: win.height, sill: win.sill };
    if (floorY !== 0) w.y = floorY;
    windows.push(w);
  };
  const wm = win.width / 2 + t / 2 + door.margin;
  const spread = (lo: number, hi: number, cb: (x: number) => void): void => {
    const len = hi - lo;
    const k = Math.max(1, Math.floor((len - 1) / win.spacing));
    for (let i = 0; i < k; i++) {
      const x = snapTo(lo + (len * (i + 1)) / (k + 1), s);
      if (x < lo + wm - EPS || x > hi - wm + EPS) continue;
      cb(x);
    }
  };
  spread(-hs, hs, (z) => addWindow(y3, 'z', X3a, z, 270));
  for (const r of cabins) {
    const outward = r.rect.z1 > 0 ? 1 : -1;
    spread(r.rect.x0, r.rect.x1, (x) => addWindow(y2, 'x', outward * hs, x, outward === 1 ? 0 : 180));
  }
  for (const r of [deckRooms[0]!, deckRooms[deckRooms.length - 1]!]) {
    const outward = r.rect.z1 > 0 ? 1 : -1;
    if (!rng.chance(0.7)) continue;
    spread(r.rect.x0, r.rect.x1, (x) => addWindow(y1, 'x', outward * hb, x, outward === 1 ? 0 : 180));
  }

  // 7. 敷地とスポーン（岸壁）
  const spawn = { x: gx, y: 0, z: round3(hb + Fl + tpl.site.spawnSetback), yaw: 0 };
  const indoorSq = indoorArea(rooms);
  const allies = placeAllies(spawn, indoorSq, tpl.site.allyLateralOffset, tpl.site.allyBackOffset);
  const allyMaxZ = Math.max(spawn.z, ...allies.map((a) => a.z));
  const lotBounds: Rect = {
    x0: -tpl.site.margin,
    z0: round3(-hb - 1),
    x1: round3(X2 + tpl.site.margin),
    z1: round3(Math.max(hb + tpl.pier.depth, allyMaxZ + 2) + tpl.site.margin),
  };
  const { rot, mirrorX } = pickSiteTransform(tpl.site.rotationsAllowed, tpl.site.mirrorAllowed, () => rng.next());
  const frame = computeSiteFrame(lotBounds, 0, s, rot, mirrorX);
  const lot: Rect = {
    x0: round3((-frame.halfW - frame.dX) * s),
    z0: round3((-frame.halfD - frame.dZ) * s),
    x1: round3((frame.halfW - frame.dX) * s),
    z1: round3((frame.halfD - frame.dZ) * s),
  };
  const pier = outdoorRoom(PIER_ID, tpl.site.approachName, { x0: lot.x0, z0: hb, x1: lot.x1, z1: lot.z1 }, 0);
  rooms.push(pier);

  // 8. 配置禁止域（扉の開き代・階段・吹き抜け・動線）
  for (const a of allies) grid.addKeepOut({ x0: a.x - 0.6, z0: a.z - 0.6, x1: a.x + 0.6, z1: a.z + 0.6 }, 0);
  grid.addKeepOut({ x0: spawn.x - 1.6, z0: spawn.z - 1.6, x1: spawn.x + 1.6, z1: spawn.z + 1.6 }, 0);
  for (const o of ops.list) {
    const reach = o.width + door.swingClearance;
    grid.addKeepOut(openingStrip(o, o.width / 2 + OPENING_SIDE_PAD, -reach, reach), o.floorY);
  }
  // タラップの足元〜スポーン、タラップ上の甲板
  grid.addKeepOut({ x0: gx - gw / 2 - 1.2, z0: hb, x1: gx + gw / 2 + 1.2, z1: spawn.z + 1.6 }, 0);
  grid.addKeepOut({ x0: gx - gw / 2 - 1.5, z0: round3(hb - 3.5), x1: gx + gw / 2 + 1.5, z1: hb }, y1);
  for (const side of [1, -1] as const) {
    const zc = extZ(side);
    grid.addKeepOut({ x0: round3(X1 - Fl - 2.5), z0: zc - st.width / 2 - 0.5, x1: X1, z1: zc + st.width / 2 + 0.5 }, y1);
    grid.addKeepOut({ x0: X1, z0: zc - pw / 2, x1: round3(X1 + 2.2), z1: zc + pw / 2 }, y2);
  }
  // 甲板階の水密扉の前は空ける
  grid.addKeepOut({ x0: round3(X1 - 3), z0: -hs, x1: X1, z1: hs }, y1);
  grid.addKeepOut({ x0: round3(fx0 - 1.6), z0: -ph, x1: X2, z1: ph }, y2);
  grid.addKeepOut({ x0: round3(lx0 - 0.4), z0: -ph, x1: round3(lx1 + 1.2), z1: ph }, y2);
  grid.addKeepOut(well.rect, y1);
  grid.addKeepOut({ x0: hole.x0 - 0.3, z0: -ph, x1: X2, z1: ph }, y3);

  // 9. 船橋の操舵盤（前面窓の内側）と救命いかだ
  const pushBox = (rect: Rect, prop: string, height: number, yaw: 0 | 90, floorY: number, gap = 0.05): boolean => {
    const w = rect.x1 - rect.x0;
    const d = rect.z1 - rect.z0;
    const box: BoxDef =
      yaw === 90
        ? { x: round3((rect.x0 + rect.x1) / 2), z: round3((rect.z0 + rect.z1) / 2), width: round3(d), depth: round3(w), height, yaw: 90, prop }
        : { x: round3((rect.x0 + rect.x1) / 2), z: round3((rect.z0 + rect.z1) / 2), width: round3(w), depth: round3(d), height, yaw: 0, prop };
    return grid.placeBox(rect, box, floorY, gap);
  };
  {
    const hx0 = round3(X3a + t / 2 + 0.05);
    const hw = Math.min(2.6, round3(2 * hs - 2.4));
    const hz = snapTo(rng.range(-0.6, 0.6), s);
    pushBox({ x0: hx0, x1: round3(hx0 + 0.85), z0: round3(hz - hw / 2), z1: round3(hz + hw / 2) }, 'helm_console', 1.2, 90, y3);
  }
  for (const side of [1, -1] as const) {
    const z1 = side === 1 ? round3(hb - RAIL_T - 0.05) : round3(-hb + RAIL_T + 0.05 + 0.9);
    const z0 = round3(z1 - 0.9);
    const x1 = round3(X2 - 0.6);
    pushBox({ x0: round3(x1 - 1.8), x1, z0, z1 }, 'life_raft_box', 0.85, 0, y2, 0);
    if (rng.chance(0.6)) {
      const wz1 = side === 1 ? round3(hb - RAIL_T - 0.05) : round3(-hb + RAIL_T + 0.05 + 0.8);
      pushBox({ x0: round3(fx0 - 1.9), x1: round3(fx0 - 0.4), z0: round3(wz1 - 0.8), z1: wz1 }, 'life_raft_box', 0.8, 0, y3, 0);
    }
  }

  // 10. 貨物甲板のコンテナ・岸壁の係船柱とコンテナ
  const cg = tpl.cargo;
  const cn = cg.container;
  const nCont = rng.intInRange(cg.containers);
  for (let k = 0, tries = 0; k < nCont && tries < nCont * 30; tries++) {
    const x0 = snapTo(rng.range(1.2, Math.max(1.2, X1 - Fl - 3 - cn.width)), s);
    const z0 = snapTo(rng.range(-hb + cg.aisle, hb - cg.aisle - cn.depth), s);
    const rect = { x0, x1: round3(x0 + cn.width), z0, z1: round3(z0 + cn.depth) };
    if (rect.x1 > X1 - 3 + EPS || rect.z0 < -hb + cg.aisle - EPS || rect.z1 > hb - cg.aisle + EPS) continue;
    const h = rng.chance(0.35) ? round3(cn.height * 2) : cn.height;
    if (pushBox(rect, 'container', h, 0, y1, cg.aisle)) k++;
  }
  const nPier = rng.intInRange(tpl.pier.containers);
  for (let k = 0, tries = 0; k < nPier && tries < 30; tries++) {
    const x0 = snapTo(rng.range(lot.x0 + 1.5, lot.x1 - 1.5 - cn.width), s);
    const z0 = snapTo(rng.range(hb + 3, lot.z1 - 1.5 - cn.depth), s);
    if (pushBox({ x0, x1: round3(x0 + cn.width), z0, z1: round3(z0 + cn.depth) }, 'container', cn.height, 0, 0, 2.2)) k++;
  }
  const nBollard = rng.intInRange(tpl.pier.bollards);
  for (let k = 0, tries = 0; k < nBollard && tries < 30; tries++) {
    const x = snapTo(rng.range(1, X2 - 1), s);
    if (pushBox({ x0: round3(x - 0.3), x1: round3(x + 0.3), z0: round3(hb + 0.5), z1: round3(hb + 1.1) }, 'crates', 0.7, 0, 0, 1.5)) k++;
  }

  // 11. 各室の家具
  furnishRooms(rng, grid, rooms, t, tpl.furnitureGap, tpl.wallClearance, MAX_FURNITURE_TRIES);

  // 12. 人物（各デッキに 1 人ずつ容疑者を置いてから散らす）
  const entities = placeEntities(tpl.entities, rng, grid, rooms, ops.list, spawn, indoorSq, t, isLastAttempt, {
    spreadFloors: [y1, y2, y3],
  });

  // 13. 到達性
  assertReachable(
    rooms,
    ops.list,
    [
      { a: PIER_ID, b: CARGO_ID },
      { a: CARGO_ID, b: PROM_STAR },
      { a: CARGO_ID, b: PROM_PORT },
      { a: passage.id, b: landing.id },
      { a: well.id, b: passage.id },
    ],
    PIER_ID,
  );

  // 14. 壁・手すり・船体
  const walls: BoxDef[] = [];
  for (const fy of [y1, y2, y3]) {
    const rects = rooms.filter((r) => !r.outdoor && Math.abs(r.floorY - fy) < EPS).map((r) => r.rect);
    const lvOps: Opening[] = [
      ...ops.list.filter((o) => Math.abs(o.floorY - fy) < EPS).map((o) => ({ axis: o.axis, c: o.c, center: o.center, width: o.width, lintelY: lintel })),
      ...(winOpsBy.get(fy) ?? []),
    ];
    for (const w of buildWalls(rects, lvOps, t, clear, fy)) {
      w.material = 'metal';
      walls.push(w);
    }
  }
  const rail = (x0: number, x1: number, z0: number, z1: number, y: number): void => {
    if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return;
    walls.push(boxFromBounds(round3(x0), round3(x1), round3(z0), round3(z1), y, st.railHeight, 'metal'));
  };
  // 貨物甲板の舷側（岸壁側はタラップの所だけ開ける）・船首
  rail(0, round3(gx - gw / 2), round3(hb - RAIL_T), hb, y1);
  rail(round3(gx + gw / 2), X1, round3(hb - RAIL_T), hb, y1);
  rail(0, X1, -hb, round3(-hb + RAIL_T), y1);
  rail(0, RAIL_T, round3(-hb + RAIL_T), round3(hb - RAIL_T), y1);
  // 側廊: 舷側・前端（外階段の所は開ける）・後端
  for (const side of [1, -1] as const) {
    const zo0 = side === 1 ? round3(hb - RAIL_T) : -hb;
    rail(X1, X2, zo0, round3(zo0 + RAIL_T), y2);
    const zc = extZ(side);
    const bandLo = side === 1 ? hs : -hb;
    const bandHi = side === 1 ? hb : -hs;
    rail(X1, round3(X1 + RAIL_T), bandLo, round3(zc - st.width / 2), y2);
    rail(X1, round3(X1 + RAIL_T), round3(zc + st.width / 2), bandHi, y2);
    rail(round3(X2 - RAIL_T), X2, bandLo, bandHi, y2);
    // ウィング
    rail(X3a, fx0, zo0, round3(zo0 + RAIL_T), y3);
    rail(X3a, round3(X3a + RAIL_T), bandLo, bandHi, y3);
    rail(round3(fx0 - RAIL_T), fx0, bandLo, bandHi, y3);
  }
  // 船橋の踊り場: 吹き抜けの縁
  const zi = stairSide === 1 ? sz0 : sz1;
  rail(fx0, round3(fx1 + t), stairSide === 1 ? round3(zi - t) : zi, stairSide === 1 ? zi : round3(zi + t), y3);
  // 居住区の通路: コンパニオンウェイの吹き抜けの縁と前端
  const li = lowSide === 1 ? lz0 : lz1;
  rail(lx0, round3(lx1 + t), lowSide === 1 ? round3(li - t) : li, lowSide === 1 ? li : round3(li + t), y2);
  rail(round3(lx0 - t), lx0, lz0, lz1, y2);
  // 船体（岸壁から甲板下まで）
  walls.push(boxFromBounds(0, X2, -hb, hb, 0, round3(y1 - slab), 'metal'));

  // 15. 床
  const floors: BoxDef[] = [];
  const addSlab = (r: Rect, floorY: number, material: string): void => {
    if (r.x1 - r.x0 < 0.02 || r.z1 - r.z0 < 0.02) return;
    floors.push({ x: round3((r.x0 + r.x1) / 2), z: round3((r.z0 + r.z1) / 2), y: round3(floorY - slab), width: round3(r.x1 - r.x0), depth: round3(r.z1 - r.z0), height: slab, material });
  };
  const hullRect: Rect = { x0: 0, z0: -hb, x1: X2, z1: hb };
  for (const piece of subtractRects(lot, [hullRect])) addSlab(piece, 0, 'concrete');
  for (const r of rooms) {
    if (r.id === PIER_ID) continue;
    const pieces = r.id === landing.id ? subtractRects(r.rect, [hole]) : r.floorY === y2 ? subtractRects(r.rect, [lowHole]) : [r.rect];
    for (const p of pieces) addSlab(p, r.floorY, r.floorMaterial ?? 'metal');
  }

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
    motif: 'cargo_ship',
    seed,
    briefing: { summary, estimatedSuspects: est(nS), estimatedHostages: est(nC) },
    // 航空機と同じ扱い: ceilingHeight は最上層の天井、storyHeight は各室の有効高
    ceilingHeight: round3(y3 + clear),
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
    stairs: stairs.map((sd) => mapStair(frame, sd)),
    items: [],
  };
}

