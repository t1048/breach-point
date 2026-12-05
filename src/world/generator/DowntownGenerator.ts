import type { BoxDef, DedicatedRoomDef, DowntownGeneratorTemplate, GeneratedMapRaw, StairDef, WindowDef } from '../../core/types';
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

const STREET_ID = 'street';
const REAR_ID = 'rear_lane';
/** 吹き抜けの手すり・階段 2 列の間の隙間 */
const RAIL_T = 0.1;
/** 部屋の最小の並び方向の長さ */
const MIN_ROOM_LEN = 2.4;

/** 両端の階段室。往路（下の階 → 中の階）は奥の壁沿い、復路（中の階 → 上の階）は廊下側に並べて折り返す */
interface StairCore {
  key: 'main' | 'emergency';
  name: string;
  x0: number;
  x1: number;
  /** 階段の範囲（両端は踊り場） */
  f0: number;
  f1: number;
  /** +1: 往路は +x へ上がる（下端が f0 側）。-1: 逆向き */
  dir: 1 | -1;
  laneA: [number, number];
  laneB: [number, number];
  rooms: DRoom[];
}

/**
 * 通りに面したレンガ造りの市街地ビル（地上 3 階・箱形）。タイトル画面の籠城現場の建物。
 * 正準座標では正面（通り・警察の包囲）が +Z（z = D）、裏通りが -Z（z = 0）、正面幅は x ∈ [0, W]。
 * 各階は奥行方向に 3 帯:
 *   z ∈ [0, Rd]       奥の帯: 両端の階段室（主階段・避難階段。折り返し）と、その間の便所・倉庫・金庫など
 *   z ∈ [Rd, Fz0]     廊下（全幅）
 *   z ∈ [Fz0, D]      正面の部屋。1F は中央のロビー（正面入口・窓口列）と左右のショーウィンドウの部屋
 * 1F は銀行の店舗、2F は銀行の事務、3F は貸事務所。突入口は正面入口と 1F 奥の裏口の 2 方向。
 */
export function generateDowntown(tpl: DowntownGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw {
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
    `[generator:${tpl.id}] seed=${seed}: ${tpl.maxAttempts} 回の試行で市街地ビルを生成できませんでした (${lastError instanceof Error ? lastError.message : String(lastError)})`,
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

/** 必須数（minCount）を満たしてから重み付きで count 個まで選ぶ。 */
function pickDefs(rng: Rng, defs: readonly DedicatedRoomDef[], count: number, used = new Map<string, number>()): DedicatedRoomDef[] {
  const out: DedicatedRoomDef[] = [];
  for (const d of defs) {
    for (let k = used.get(d.id) ?? 0; k < d.minCount && out.length < count; k++) {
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

/** total を各室へ、幅範囲を目安に配分する（格子スナップ・最小 minW）。収まらなければ null。 */
function splitLength(rng: Rng, defs: readonly DedicatedRoomDef[], total: number, s: number, minW: number): number[] | null {
  const ws = defs.map((d) => snapLen(rng, d.width, s));
  let diff = round3(total - ws.reduce((a, b) => a + b, 0));
  for (let guard = 0; Math.abs(diff) > EPS && guard < 800; guard++) {
    if (Math.abs(diff) < s - EPS && ws[ws.length - 1]! + diff >= minW - EPS) {
      ws[ws.length - 1] = round3(ws[ws.length - 1]! + diff);
      diff = 0;
      break;
    }
    const i = guard % ws.length;
    if (diff > 0) {
      // 最大幅を超える室は後回し（全室が最大なら超過を許す）
      const allMax = ws.every((w, k) => w >= defs[k]!.width.max - EPS);
      if (!allMax && ws[i]! >= defs[i]!.width.max - EPS) continue;
      ws[i] = round3(ws[i]! + s);
      diff = round3(diff - s);
    } else if (ws[i]! - s >= Math.max(minW, defs[i]!.width.min) - EPS) {
      ws[i] = round3(ws[i]! - s);
      diff = round3(diff + s);
    } else if (ws.every((w, k) => w - s < Math.max(minW, defs[k]!.width.min) - EPS)) {
      return null;
    }
  }
  return Math.abs(diff) > EPS ? null : ws;
}

/** minCount の合計（pickDefs が先頭に並べる必須の部屋の数） */
function requiredCount(defs: readonly DedicatedRoomDef[]): number {
  return defs.reduce((a, d) => a + d.minCount, 0);
}

/** [x0, x1] に部屋を並べる。収まらないときは末尾の候補から減らす（keep 個の先頭は残す）。 */
function layRow(
  rng: Rng,
  defs: DedicatedRoomDef[],
  x0: number,
  x1: number,
  s: number,
  keep: number,
  make: (def: DedicatedRoomDef, a: number, b: number) => DRoom,
): DRoom[] {
  let list = defs;
  let ws = splitLength(rng, list, round3(x1 - x0), s, MIN_ROOM_LEN);
  while (!ws && list.length > Math.max(1, keep)) {
    list = list.slice(0, -1);
    ws = splitLength(rng, list, round3(x1 - x0), s, MIN_ROOM_LEN);
  }
  if (!ws) throw new RetryGeneration('部屋割りが合いません');
  // 並び順は残した候補の中でランダム（幅は候補ごとに決めたものを使う）
  const order = rng.shuffle(list.map((_, i) => i));
  const out: DRoom[] = [];
  let x = x0;
  for (const i of order) {
    const b = round3(x + ws[i]!);
    out.push(make(list[i]!, x, b));
    x = b;
  }
  return out;
}

function buildOnce(
  tpl: DowntownGeneratorTemplate,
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
  const levels = [0, H, round3(2 * H)] as const;
  const top = levels[2];
  const door = tpl.door;

  // 1. 外形（箱形。正面幅と奥行の帯）
  const W = snapLen(rng, tpl.building.width, s);
  const Rd = snapLen(rng, tpl.building.rearDepth, s);
  const Cd = snapLen(rng, tpl.building.corridorDepth, s);
  const Fd = snapLen(rng, tpl.building.frontDepth, s);
  const Fz0 = round3(Rd + Cd);
  const D = round3(Fz0 + Fd);
  const Ls = round3(2 * st.landing + Fl);
  const midX0 = Ls;
  const midX1 = round3(W - Ls);
  if (midX1 - midX0 < MIN_ROOM_LEN - EPS) throw new RetryGeneration('階段室の間に部屋が取れません');
  const laneA: [number, number] = [round3(t / 2), round3(t / 2 + st.width)];
  const laneB: [number, number] = [round3(laneA[1] + RAIL_T), round3(laneA[1] + RAIL_T + st.width)];
  if (Rd - t / 2 - (laneB[1] + RAIL_T) < 0.8 - EPS) throw new RetryGeneration('階段室の通り道が狭すぎます');

  const rooms: DRoom[] = [];
  const ops = new OpeningList();
  const grid = new PlacementGrid();
  const corridors: DRoom[] = [];
  let seq = 0;

  // 2. 両端の階段室（主階段はランダムな側、反対端に避難階段）
  const mainLeft = rng.chance(0.5);
  const cores: StairCore[] = (['main', 'emergency'] as const).map((key) => {
    const left = key === 'main' ? mainLeft : !mainLeft;
    const x0 = left ? 0 : midX1;
    const x1 = left ? Ls : W;
    const f0 = round3(x0 + st.landing);
    const core: StairCore = {
      key,
      name: key === 'main' ? tpl.names.mainStair : tpl.names.emergencyStair,
      x0,
      x1,
      f0,
      f1: round3(f0 + Fl),
      dir: rng.chance(0.5) ? 1 : -1,
      laneA,
      laneB,
      rooms: [],
    };
    levels.forEach((fy, li) => {
      const r: DRoom = { id: `${key}_stair_${li + 1}f`, name: core.name, floorY: fy, rect: { x0, z0: 0, x1, z1: Rd }, outdoor: false, spawnWeight: 0, floorMaterial: 'concrete', isStair: true, furniture: [] };
      core.rooms.push(r);
      rooms.push(r);
    });
    return core;
  });
  /** 往路の下端側の踊り場（1F と 3F の出入口）と上端側の踊り場（2F の出入口） */
  const lowLanding = (c: StairCore): [number, number] => (c.dir === 1 ? [c.x0, c.f0] : [c.f1, c.x1]);
  const highLanding = (c: StairCore): [number, number] => (c.dir === 1 ? [c.f1, c.x1] : [c.x0, c.f0]);

  // 3. 廊下と奥の部屋
  for (const [li, fy] of levels.entries()) {
    const corridor: DRoom = { id: `corridor_${li + 1}f`, name: tpl.names.corridor, floorY: fy, rect: { x0: 0, z0: Rd, x1: W, z1: Fz0 }, outdoor: false, spawnWeight: tpl.corridorSpawnWeight, floorMaterial: 'tile', furniture: [] };
    corridors.push(corridor);
    rooms.push(corridor);
  }
  const rearRooms: DRoom[][] = [];
  for (const [li, fy] of levels.entries()) {
    const fd = tpl.floors[li]!;
    const room = (def: DedicatedRoomDef, a: number, b: number): DRoom => roomFrom(def, `${def.id}_${li + 1}f_${seq++}`, { x0: a, z0: 0, x1: b, z1: Rd }, fy);
    const maxN = Math.max(1, Math.floor((midX1 - midX0) / MIN_ROOM_LEN));
    if (li === 0) {
      const n = Math.min(maxN - 1, rng.intInRange(fd.rear.count));
      // 必須の部屋（裏口・金庫室など minCount）は先頭に並べ、幅が足りなくても削らない
      const picked = pickDefs(rng, fd.rear.defs, Math.max(0, n));
      const defs = [tpl.rearEntry, ...picked];
      rearRooms.push(layRow(rng, defs, midX0, midX1, s, 1 + requiredCount(fd.rear.defs), room));
    } else {
      const n = Math.max(1, Math.min(maxN, rng.intInRange(fd.rear.count)));
      rearRooms.push(layRow(rng, pickDefs(rng, fd.rear.defs, n), midX0, midX1, s, Math.max(1, requiredCount(fd.rear.defs)), room));
    }
    rooms.push(...rearRooms[li]!);
  }
  const rearEntry = rearRooms[0]!.find((r) => r.id.startsWith(`${tpl.rearEntry.id}_`));
  if (!rearEntry) throw new RetryGeneration('裏口を置けません');

  // 4. 正面の部屋（1F は中央のロビーと左右の部屋）
  const Lw = snapLen(rng, tpl.building.lobbyWidth, s);
  const lx0 = snapTo(Math.min(W - 3 - Lw, Math.max(3, (W - Lw) / 2 + rng.range(-1, 1))), s);
  const lx1 = round3(lx0 + Lw);
  const lobby = roomFrom(tpl.lobby, 'bank_lobby', { x0: lx0, z0: Fz0, x1: lx1, z1: D }, 0);
  rooms.push(lobby);
  const frontRooms: DRoom[][] = [];
  {
    const fd = tpl.floors[0]!;
    const sideN = (len: number): number => (len >= 2 * 3.5 && rng.chance(0.5) ? 2 : 1);
    const nL = sideN(lx0);
    const nR = sideN(W - lx1);
    const defs = rng.shuffle(pickDefs(rng, fd.front.defs, nL + nR));
    if (defs.length < 2) throw new RetryGeneration('ロビー脇の部屋候補が足りません');
    const room = (def: DedicatedRoomDef, a: number, b: number): DRoom => roomFrom(def, `${def.id}_1f_${seq++}`, { x0: a, z0: Fz0, x1: b, z1: D }, 0);
    const left = layRow(rng, defs.slice(0, Math.min(nL, defs.length - 1)), 0, lx0, s, 1, room);
    rooms.push(...left);
    const right = layRow(rng, defs.slice(Math.min(nL, defs.length - 1)), lx1, W, s, 1, room);
    rooms.push(...right);
    frontRooms.push([...left, lobby, ...right]);
  }
  for (const li of [1, 2] as const) {
    const fd = tpl.floors[li];
    const fy = levels[li];
    const maxN = Math.max(1, Math.floor(W / 3));
    const n = Math.min(maxN, rng.intInRange(fd.front.count));
    const room = (def: DedicatedRoomDef, a: number, b: number): DRoom => roomFrom(def, `${def.id}_${li + 1}f_${seq++}`, { x0: a, z0: Fz0, x1: b, z1: D }, fy);
    const row = layRow(rng, pickDefs(rng, fd.front.defs, n), 0, W, s, Math.max(1, requiredCount(fd.front.defs)), room);
    rooms.push(...row);
    frontRooms.push(row);
  }

  // 5. 開口
  const entranceX = snapTo((lx0 + lx1) / 2, s);
  ops.add(0, 'x', D, entranceX, door.entranceWidth, lobby.id, STREET_ID, true);
  ops.add(0, 'x', 0, (() => {
    const c = pickDoorCenter(rng, rearEntry.rect.x0, rearEntry.rect.x1, door.width, t, door.margin, s);
    if (c === null) throw new RetryGeneration('裏口の扉を置けません');
    return c;
  })(), door.width, rearEntry.id, REAR_ID, true);
  for (const [li, fy] of levels.entries()) {
    const corridor = corridors[li]!;
    const rearXs: number[] = [];
    // 階段室: 1F・3F は往路の下端側、2F は上端側の踊り場に扉
    for (const c of cores) {
      const [a, b] = li === 1 ? highLanding(c) : lowLanding(c);
      const x = pickDoorCenter(rng, a, b, door.width, t, door.margin, s);
      if (x === null) throw new RetryGeneration('階段室の扉を置けません');
      ops.add(fy, 'x', Rd, x, door.width, c.rooms[li]!.id, corridor.id);
      rearXs.push(x);
    }
    for (const r of rearRooms[li]!) {
      const x = pickDoorCenter(rng, r.rect.x0, r.rect.x1, door.width, t, door.margin, s);
      if (x === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
      ops.add(fy, 'x', Rd, x, door.width, r.id, corridor.id);
      rearXs.push(x);
    }
    // 正面の部屋 → 廊下。狭い廊下で向かい合う扉の開き代が重ならないよう、奥の扉とずらす
    for (const r of frontRooms[li]!) {
      let x: number | null = null;
      for (let k = 0; k < 16; k++) {
        const cand = pickDoorCenter(rng, r.rect.x0, r.rect.x1, door.width, t, door.margin, s);
        if (cand === null) break;
        x = cand;
        if (rearXs.every((rx) => Math.abs(rx - cand) >= door.width + 0.4)) break;
      }
      if (x === null) throw new RetryGeneration(`${r.id} に扉を置けません`);
      ops.add(fy, 'x', Fz0, x, door.width, r.id, corridor.id);
    }
    // 隣り合う正面の部屋の連絡扉（ロビーとの間は 1F の窓口の脇）
    const row = frontRooms[li]!;
    for (let i = 0; i + 1 < row.length; i++) {
      const a = row[i]!;
      const b = row[i + 1]!;
      if (!rng.chance(0.4)) continue;
      const z = pickDoorCenter(rng, Fz0, D, door.width, t, door.margin, s);
      if (z !== null) ops.add(fy, 'z', a.rect.x1, z, door.width, a.id, b.id);
    }
  }
  lockDoors(rng, ops.list, door.lockedChance, door.maxLocked);

  // 6. 階段（折り返し: 往路は奥の壁沿い、復路は廊下側）と吹き抜け
  const stairs: StairDef[] = [];
  const holes = new Map<number, Rect[]>([
    [levels[1], []],
    [levels[2], []],
  ]);
  for (const c of cores) {
    const cx = round3((c.f0 + c.f1) / 2);
    stairs.push({ id: `${c.key}_stair_1`, x: cx, z: round3((c.laneA[0] + c.laneA[1]) / 2), yaw: c.dir === 1 ? 270 : 90, width: st.width, steps: st.steps, rise: st.rise, run: st.run });
    stairs.push({ id: `${c.key}_stair_2`, x: cx, z: round3((c.laneB[0] + c.laneB[1]) / 2), yaw: c.dir === 1 ? 90 : 270, width: st.width, steps: st.steps, rise: st.rise, run: st.run, y: levels[1] });
    holes.get(levels[1])!.push({ x0: c.f0, z0: c.laneA[0], x1: c.f1, z1: c.laneA[1] });
    holes.get(levels[2])!.push({ x0: c.f0, z0: c.laneB[0], x1: c.f1, z1: c.laneB[1] });
  }

  // 7. 窓（1F 正面はショーウィンドウ、上階は正面に等間隔・端の部屋は側面にも）
  const windows: WindowDef[] = [];
  const winOpsBy = new Map<number, Opening[]>();
  const addWindow = (spec: DowntownGeneratorTemplate['window'], floorY: number, axis: 'x' | 'z', c: number, center: number, yaw: number): void => {
    const list = winOpsBy.get(floorY) ?? [];
    const clash =
      ops.list.some((o) => Math.abs(o.floorY - floorY) < EPS && o.axis === axis && Math.abs(o.c - c) < EPS && Math.abs(o.center - center) < o.width / 2 + spec.width / 2 + 0.3) ||
      list.some((o) => o.axis === axis && Math.abs(o.c - c) < EPS && Math.abs(o.center - center) < (o.width + spec.width) / 2 + 0.3);
    if (clash) return;
    list.push({ axis, c, center, width: spec.width, window: { sill: spec.sill, height: spec.height } });
    winOpsBy.set(floorY, list);
    const w: WindowDef = axis === 'x' ? { x: center, z: c, yaw, width: spec.width, height: spec.height, sill: spec.sill } : { x: c, z: center, yaw, width: spec.width, height: spec.height, sill: spec.sill };
    if (floorY !== 0) w.y = floorY;
    windows.push(w);
  };
  const spread = (spec: DowntownGeneratorTemplate['window'], lo: number, hi: number, cb: (v: number) => void): void => {
    const wm = spec.width / 2 + t / 2 + door.margin;
    const len = hi - lo;
    const k = Math.max(1, Math.floor((len - 0.6) / spec.spacing));
    for (let i = 0; i < k; i++) {
      const v = snapTo(lo + (len * (i + 1)) / (k + 1), s);
      if (v < lo + wm - EPS || v > hi - wm + EPS) continue;
      cb(v);
    }
  };
  for (const [li, fy] of levels.entries()) {
    const spec = li === 0 ? tpl.showWindow : tpl.window;
    for (const r of frontRooms[li]!) {
      if (r === lobby) {
        // 入口の左右に 1 枚ずつ
        spread(spec, r.rect.x0, round3(entranceX - door.entranceWidth / 2), (x) => addWindow(spec, fy, 'x', D, x, 0));
        spread(spec, round3(entranceX + door.entranceWidth / 2), r.rect.x1, (x) => addWindow(spec, fy, 'x', D, x, 0));
        continue;
      }
      spread(spec, r.rect.x0, r.rect.x1, (x) => addWindow(spec, fy, 'x', D, x, 0));
    }
    if (li > 0) {
      if (rng.chance(0.7)) spread(tpl.window, Fz0, D, (z) => addWindow(tpl.window, fy, 'z', 0, z, 270));
      if (rng.chance(0.7)) spread(tpl.window, Fz0, D, (z) => addWindow(tpl.window, fy, 'z', W, z, 90));
      // 奥の部屋は裏通り側に小窓
      for (const r of rearRooms[li]!) if (rng.chance(0.5)) spread(tpl.window, r.rect.x0, r.rect.x1, (x) => addWindow(tpl.window, fy, 'x', 0, x, 180));
    }
  }

  // 8. 敷地とスポーン（正面の通り）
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
  const street: DRoom = { id: STREET_ID, name: tpl.names.street, floorY: 0, rect: { x0: lot.x0, z0: D, x1: lot.x1, z1: lot.z1 }, outdoor: true, spawnWeight: 0, furniture: [] };
  const rear: DRoom = { id: REAR_ID, name: tpl.names.rearLane, floorY: 0, rect: { x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: 0 }, outdoor: true, spawnWeight: 0, furniture: [] };
  rooms.push(street, rear);

  // 9. 配置禁止域（扉の開き代・階段室・入口からの動線）
  for (const a of allies) grid.addKeepOut({ x0: a.x - 0.6, z0: a.z - 0.6, x1: a.x + 0.6, z1: a.z + 0.6 }, 0);
  grid.addKeepOut({ x0: spawn.x - 1.6, z0: spawn.z - 1.6, x1: spawn.x + 1.6, z1: spawn.z + 1.6 }, 0);
  for (const o of ops.list) {
    const reach = o.width + door.swingClearance;
    grid.addKeepOut(openingStrip(o, o.width / 2 + OPENING_SIDE_PAD, -reach, reach), o.floorY);
  }
  for (const c of cores) for (const r of c.rooms) grid.addKeepOut(r.rect, r.floorY);
  grid.addKeepOut({ x0: entranceX - 1.6, z0: D, x1: entranceX + 1.6, z1: spawn.z }, 0);
  const rearDoor = ops.list.find((o) => o.roomB === REAR_ID)!;
  grid.addKeepOut({ x0: rearDoor.center - 1.8, z0: -3, x1: rearDoor.center + 1.8, z1: 0 }, 0);

  // 10. ロビーの窓口列（正面と平行。片端に通り抜けの切れ目）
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
    const tl = tpl.teller;
    const z0 = round3(Fz0 + tl.setback);
    const z1 = round3(z0 + tl.depth);
    const gateLeft = rng.chance(0.5);
    const a = round3(lx0 + t / 2 + (gateLeft ? tl.gate : 0.05));
    const b = round3(lx1 - t / 2 - (gateLeft ? 0.05 : tl.gate));
    const n = Math.max(1, Math.ceil((b - a) / tl.segment - 1e-6));
    const seg = round3((b - a) / n);
    for (let i = 0; i < n; i++) pushBox({ x0: round3(a + i * seg), x1: round3(a + (i + 1) * seg), z0, z1 }, 'teller', tl.height, 0, 0, 0);
    // 入口から窓口までの客溜まりは空ける
    grid.addKeepOut({ x0: entranceX - 1.1, z0: z1, x1: entranceX + 1.1, z1: D }, 0);
  }

  // 11. 各室の家具
  furnishRooms(rng, grid, rooms, t, tpl.furnitureGap, tpl.wallClearance, MAX_FURNITURE_TRIES);

  // 12. 人物（各階に容疑者を置いてから散らす）
  const entities = placeEntities(tpl.entities, rng, grid, rooms, ops.list, spawn, indoorSq, t, isLastAttempt, {
    spreadFloors: [...levels],
  });

  // 13. 到達性（正面と裏通りは敷地の外周、階は階段室の階段で繋がる）
  const links: { a: string; b: string }[] = [{ a: STREET_ID, b: REAR_ID }];
  for (const c of cores) for (let i = 0; i + 1 < c.rooms.length; i++) links.push({ a: c.rooms[i]!.id, b: c.rooms[i + 1]!.id });
  assertReachable(rooms, ops.list, links, STREET_ID);

  // 14. 壁（下の階は次の階の床面まで立ち上げ、外から階の継ぎ目が見えないようにする）・胸壁・吹き抜けの手すり
  const walls: BoxDef[] = [];
  for (const fy of levels) {
    const rects = rooms.filter((r) => !r.outdoor && Math.abs(r.floorY - fy) < EPS).map((r) => r.rect);
    const lvOps: Opening[] = [
      ...ops.list.filter((o) => Math.abs(o.floorY - fy) < EPS).map((o) => ({ axis: o.axis, c: o.c, center: o.center, width: o.width, lintelY: lintel })),
      ...(winOpsBy.get(fy) ?? []),
    ];
    const height = fy < top - EPS ? H : clear;
    for (const w of buildWalls(rects, lvOps, t, height, fy)) walls.push(w);
  }
  const ph = tpl.building.parapetHeight;
  if (ph > 0) {
    const py = round3(top + clear);
    const ht = t / 2;
    const pH = round3(ph + slab);
    walls.push(boxFromBounds(-ht, round3(W + ht), -ht, ht, py, pH));
    walls.push(boxFromBounds(-ht, round3(W + ht), round3(D - ht), round3(D + ht), py, pH));
    walls.push(boxFromBounds(-ht, ht, ht, round3(D - ht), py, pH));
    walls.push(boxFromBounds(round3(W - ht), round3(W + ht), ht, round3(D - ht), py, pH));
  }
  const rail = (x0: number, x1: number, z0: number, z1: number, y: number): void => {
    if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return;
    walls.push(boxFromBounds(round3(x0), round3(x1), round3(z0), round3(z1), y, st.railHeight, 'metal'));
  };
  for (const c of cores) {
    const y1 = levels[1];
    const y2 = levels[2];
    // 2F: 往路の吹き抜け。復路側の縁と、到着しない側の端
    rail(c.f0, c.f1, c.laneA[1], c.laneB[0], y1);
    if (c.dir === 1) rail(round3(c.f0 - RAIL_T), c.f0, c.laneA[0], c.laneA[1], y1);
    else rail(c.f1, round3(c.f1 + RAIL_T), c.laneA[0], c.laneA[1], y1);
    // 3F: 復路の吹き抜け。両側の縁と、到着しない側の端
    rail(c.f0, c.f1, c.laneA[1], c.laneB[0], y2);
    rail(c.f0, c.f1, c.laneB[1], round3(c.laneB[1] + RAIL_T), y2);
    if (c.dir === 1) rail(c.f1, round3(c.f1 + RAIL_T), c.laneB[0], round3(c.laneB[1] + RAIL_T), y2);
    else rail(round3(c.f0 - RAIL_T), c.f0, c.laneB[0], round3(c.laneB[1] + RAIL_T), y2);
  }

  // 15. 床（敷地の地面・各階のスラブ。吹き抜けは抜く）
  const floors: BoxDef[] = [];
  const addSlab = (r: Rect, floorY: number, material: string): void => {
    if (r.x1 - r.x0 < 0.02 || r.z1 - r.z0 < 0.02) return;
    floors.push({ x: round3((r.x0 + r.x1) / 2), z: round3((r.z0 + r.z1) / 2), y: round3(floorY - slab), width: round3(r.x1 - r.x0), depth: round3(r.z1 - r.z0), height: slab, material });
  };
  const buildingRect: Rect = { x0: 0, z0: 0, x1: W, z1: D };
  for (const piece of subtractRects(lot, [buildingRect])) addSlab(piece, 0, 'concrete');
  for (const r of rooms) {
    if (r.outdoor) continue;
    const hs = holes.get(r.floorY) ?? [];
    for (const p of hs.length > 0 ? subtractRects(r.rect, hs) : [r.rect]) addSlab(p, r.floorY, r.floorMaterial ?? 'wood');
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
    motif: 'downtown',
    seed,
    briefing: { summary, estimatedSuspects: est(nS), estimatedHostages: est(nC) },
    // ceilingHeight は最上階の天井、storyHeight は各階の有効高
    ceilingHeight: round3(top + clear),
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
