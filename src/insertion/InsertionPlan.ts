import type { MapData } from '../core/types';
import type { AABB } from '../world/WorldBuilder';

/**
 * 突入の演出の計画（純粋関数）。時刻 t の機体・カメラ・人物の位置を、マップの寸法だけから決める。
 * DOM・描画・乱数には依存しない。設計は docs/design/insertion-scenes.md。
 */

export type InsertionKind = 'heli' | 'truck';
/** 降りる場所。見出しの文言と時間割の切り替えに使う */
export type InsertionPlace = 'roof' | 'terrace' | 'deck' | 'ground';

export interface Pt {
  x: number;
  y: number;
  z: number;
}
export interface CameraPose {
  pos: Pt;
  yaw: number;
  pitch: number;
  roll: number;
  fov: number;
}
export interface HeliPose {
  pos: Pt;
  yaw: number;
  /** 正で機首上げ */
  pitch: number;
  roll: number;
}
/** 場面が終わるときの、プレイヤーの目線 */
export interface EndPose {
  eye: Pt;
  yaw: number;
  pitch: number;
  fov: number;
}
export interface ActorPlan {
  /** map.allies の番号 */
  allyIndex: number;
  /** 動き始める時刻。null = 最初から待機位置に立っている（先行班） */
  startSec: number | null;
  rope: 'A' | 'B' | null;
  /** 降りた後に歩く折れ線。最後は隊員の待機位置 */
  path: readonly Pt[];
  walkSpeed: number;
  finalYaw: number;
}
export interface RopePlan {
  /** 機体の局所座標での上端 */
  local: Pt;
  foot: Pt;
}
export interface HeliPlan {
  from: Pt;
  hover: Pt;
  yaw: number;
  ropeA: RopePlan;
  ropeB: RopePlan;
  slideSec: number;
}
export interface InsertionPlan {
  kind: InsertionKind;
  place: InsertionPlace;
  totalSec: number;
  /** 自分の目線に切り替わる時刻 */
  povSec: number;
  /** fade = 暗転して開始位置を見せる */
  povMode: 'move' | 'fade';
  /** 影と部屋の明かりの中心 */
  anchor: Pt;
  actors: readonly ActorPlan[];
  exterior: { from: Pt; to: Pt };
  heli?: HeliPlan;
}

/** 秒・速さ・距離の定数はここだけに置く */
export const INSERTION = {
  /** 交渉を終えた操作を拾わないための間 */
  skipGuardSec: 0.35,
  /** 上下の黒い帯が出入りする秒数 */
  barSec: 0.4,
  heli: {
    totalSec: 8,
    /** 機体が止まる時刻 */
    arriveSec: 1.6,
    /** ロープが地面に届く時刻 */
    ropeSec: 2.1,
    /** 隊員が続けて降りる間隔 */
    intervalSec: 0.4,
    povSec: 5.2,
    slideFromSec: 5.6,
    touchSec: 7.4,
    settleSec: 7.6,
    /** 降下点からの機体の高さと、周りの物からの余裕 */
    hoverHeight: 8.5,
    obstacleClear: 3,
    obstacleRadius: 6.5,
    /** 接近の始点（水平・上） */
    approachDist: 30,
    approachUp: 9,
    /** ロープの上端（機体の局所座標。z は左右） */
    ropeTop: { x: 0.2, y: 0.72, z: 1.6 },
    ropeSpread: 2.2,
    slideSpeed: 5,
    walkSpeed: 2.5,
    walkSpeedMax: 4.2,
  },
  /** 握ったロープと目・体の水平の間 */
  eyeToRope: 0.42,
  bodyToRope: 0.17,
  /** noseView = カメラの方位と機首の向きの余弦（1 = 正面、0 = 真横） */
  exterior: { dist: 13, dolly: 2.4, heights: [6, 3, 9], fovFrom: 60, fovTo: 52, noseView: 0.62 },
  /** 目線で滑り始めるときと、着くときの見下ろす角度 */
  povPitchTop: (-55 * Math.PI) / 180,
  povPitchFoot: (-15 * Math.PI) / 180,
  landDip: 0.18,
  fadeOutSec: 0.3,
  fadeInSec: 0.5,
} as const;

const DEG = Math.PI / 180;
const H = INSERTION.heli;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
/** a から b までの進み具合を、初めと終わりを緩めて返す */
export function ease(t: number, a: number, b: number): number {
  const k = clamp01((t - a) / (b - a));
  return k * k * (3 - 2 * k);
}
function mix(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}
function mixPt(a: Pt, b: Pt, k: number): Pt {
  return { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), z: mix(a.z, b.z, k) };
}
function angleDiff(to: number, from: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}
/** ロープを滑った割合（つかんで落ち始め、着く前に締めて緩める） */
export function slideEase(k: number): number {
  const s = clamp01(k);
  return 0.45 * s + 0.55 * s * s * (3 - 2 * s);
}

/** 線分が箱を通るか（grow だけ箱を広げる） */
function segmentHitsBox(b: AABB, p: Pt, q: Pt, grow: number): boolean {
  let lo = 0;
  let hi = 1;
  for (const a of ['x', 'y', 'z'] as const) {
    const d = q[a] - p[a];
    const min = b.min[a] - grow;
    const max = b.max[a] + grow;
    if (Math.abs(d) < 1e-9) {
      if (p[a] < min || p[a] > max) return false;
      continue;
    }
    const t0 = (min - p[a]) / d;
    const t1 = (max - p[a]) / d;
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
    if (lo > hi) return false;
  }
  return true;
}
function clear(solids: readonly AABB[], p: Pt, q: Pt, grow = 0): boolean {
  return !solids.some((b) => segmentHitsBox(b, p, q, grow));
}
/** 人が歩けるか。足元 +0.5〜+1.6m に掛かる箱だけを見る（床・段差は当たりにしない） */
function walkClear(solids: readonly AABB[], p: Pt, q: Pt): boolean {
  const y = p.y;
  for (const b of solids) {
    if (b.min.y > y + 1.6 || b.max.y < y + 0.5) continue;
    if (segmentHitsBox(b, { x: p.x, y: (b.min.y + b.max.y) / 2, z: p.z }, { x: q.x, y: (b.min.y + b.max.y) / 2, z: q.z }, 0.25)) return false;
  }
  return true;
}

/** 機体の局所座標を世界座標へ（呼び出し側が毎フレーム使うので out に書く） */
export function heliPoint(pose: HeliPose, local: Pt, out: Pt): Pt {
  // SiegePerimeter の機体は rotation (roll, yaw, pitch) を YZX の順（yaw → pitch → roll）で回す
  const cr = Math.cos(pose.roll);
  const sr = Math.sin(pose.roll);
  const y1 = local.y * cr - local.z * sr;
  const z1 = local.y * sr + local.z * cr;
  const cp = Math.cos(pose.pitch);
  const sp = Math.sin(pose.pitch);
  const x2 = local.x * cp - y1 * sp;
  const y2 = local.x * sp + y1 * cp;
  const cy = Math.cos(pose.yaw);
  const sy = Math.sin(pose.yaw);
  out.x = pose.pos.x + x2 * cy + z1 * sy;
  out.y = pose.pos.y + y2;
  out.z = pose.pos.z - x2 * sy + z1 * cy;
  return out;
}

/** 時刻 t の機体の姿勢 */
export function heliPoseAt(plan: InsertionPlan, t: number, out: HeliPose): HeliPose {
  const h = plan.heli!;
  const k = clamp01(t / H.arriveSec);
  // 速く入って、止まる前に機首を上げて減速する
  const s = 1 - (1 - k) ** 2.4;
  const p = mixPt(h.from, h.hover, s);
  const sag = Math.sin(Math.PI * k) * 1.2;
  const travel = Math.atan2(-(h.hover.z - h.from.z), h.hover.x - h.from.x);
  const turn = ease(t, H.arriveSec * 0.45, H.arriveSec + 0.35);
  // 止まっている間のごく小さい揺れ（ロープの上端も一緒に動く）
  const idle = ease(t, H.arriveSec, H.arriveSec + 0.6);
  out.pos.x = p.x;
  out.pos.y = p.y - sag + Math.sin(t * 2.1) * 0.05 * idle;
  out.pos.z = p.z;
  out.yaw = travel + angleDiff(h.yaw, travel) * turn;
  const flare = ease(t, 0.35, 1.05) * (1 - ease(t, H.arriveSec - 0.25, H.arriveSec + 0.5));
  out.pitch = -0.14 * (1 - ease(t, 0.1, 0.7)) + 0.27 * flare + Math.sin(t * 1.3) * 0.012 * idle;
  out.roll = Math.sign(angleDiff(h.yaw, travel) || 1) * -0.2 * Math.sin(Math.PI * turn) + Math.sin(t * 1.7) * 0.014 * idle;
  // 自分が降りた後は、ロープを引き上げながら離れ始める
  const leave = ease(t, H.touchSec, H.totalSec + 0.6);
  out.pos.y += leave * 1.4;
  return out;
}

function lookAt(out: CameraPose, to: Pt): void {
  const dx = to.x - out.pos.x;
  const dy = to.y - out.pos.y;
  const dz = to.z - out.pos.z;
  out.yaw = Math.atan2(-dx, -dz);
  out.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

const heliScratch: HeliPose = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, roll: 0 };
const ptScratch: Pt = { x: 0, y: 0, z: 0 };

/** 目線で滑り降りるときの、体の向き。降りる途中は味方の側を見て、着く前に開始の向きへ戻す */
export function povYawAt(plan: InsertionPlan, end: EndPose, t: number): number {
  const h = plan.heli;
  if (!h) return end.yaw;
  const toB = Math.atan2(-(h.ropeB.foot.x - end.eye.x), -(h.ropeB.foot.z - end.eye.z));
  const off = Math.max(-0.6, Math.min(0.6, angleDiff(toB, end.yaw)));
  return end.yaw + off * (1 - ease(t, H.slideFromSec + 0.5, H.touchSec - 0.1));
}

/** 握っているロープ A の、目の高さでの水平の位置 */
function ropeAAt(plan: InsertionPlan, t: number, y: number): Pt {
  const h = plan.heli!;
  const top = heliPoint(heliPoseAt(plan, Math.min(t, H.touchSec), heliScratch), h.ropeA.local, ptScratch);
  const k = clamp01((top.y - y) / Math.max(0.1, top.y - h.ropeA.foot.y));
  return { x: mix(top.x, h.ropeA.foot.x, k), y, z: mix(top.z, h.ropeA.foot.z, k) };
}

/** 時刻 t のカメラ。t >= totalSec では end と同じ値を返す */
export function cameraAt(plan: InsertionPlan, end: EndPose, t: number, out: CameraPose): CameraPose {
  out.roll = 0;
  const showEnd = t >= plan.totalSec || (plan.povMode === 'fade' && t >= plan.totalSec - INSERTION.fadeInSec);
  if (showEnd || !plan.heli) {
    out.pos.x = end.eye.x;
    out.pos.y = end.eye.y;
    out.pos.z = end.eye.z;
    out.yaw = end.yaw;
    out.pitch = end.pitch;
    out.fov = end.fov;
    return out;
  }
  const h = plan.heli;
  const E = INSERTION.exterior;
  const footMid: Pt = { x: h.hover.x, y: (h.ropeA.foot.y + h.ropeB.foot.y) / 2, z: h.hover.z };
  if (plan.povMode === 'fade') {
    // 動きの少ない表示: 機体と降下点の両方が入る向きで固定する
    Object.assign(out.pos, plan.exterior.from);
    lookAt(out, mixPt(footMid, h.hover, 0.5));
    out.fov = E.fovFrom;
    return out;
  }
  if (t < plan.povSec) {
    const push = ease(t, H.arriveSec * 0.5, plan.povSec);
    Object.assign(out.pos, mixPt(plan.exterior.from, plan.exterior.to, push));
    const heli = heliPoseAt(plan, t, heliScratch).pos;
    // 機体が画面の外から入って来るよう、少し遅れて追う
    const follow = mixPt(h.hover, heli, 0.62);
    const settle = ease(t, H.arriveSec - 0.45, H.ropeSec + 0.35);
    const low = mix(0.62, 0.4, ease(t, H.ropeSec, plan.povSec));
    lookAt(out, mixPt(follow, mixPt(footMid, h.hover, low), settle));
    out.fov = mix(E.fovFrom, E.fovTo, ease(t, H.ropeSec, plan.povSec));
    return out;
  }
  const top = h.hover.y - 0.5;
  const k = slideEase((t - H.slideFromSec) / (H.touchSec - H.slideFromSec));
  const dip = t < H.touchSec ? 0 : Math.sin(Math.PI * clamp01((t - H.touchSec) / (H.settleSec - H.touchSec))) * INSERTION.landDip;
  const y = mix(top, end.eye.y, k);
  const yaw = povYawAt(plan, end, t);
  const rope = ropeAAt(plan, t, y);
  const land = ease(t, H.touchSec - 0.25, H.touchSec);
  out.pos.x = mix(rope.x + Math.sin(yaw) * INSERTION.eyeToRope, end.eye.x, land);
  out.pos.z = mix(rope.z + Math.cos(yaw) * INSERTION.eyeToRope, end.eye.z, land);
  out.pos.y = y - dip;
  out.yaw = yaw;
  const down = mix(INSERTION.povPitchTop, INSERTION.povPitchFoot, ease(t, H.slideFromSec + 0.35, H.touchSec + 0.05));
  out.pitch = mix(down, end.pitch, ease(t, H.touchSec, H.totalSec - 0.05));
  // 滑っている間だけ、ロープのわずかなねじれ
  out.roll = Math.sin((t - H.slideFromSec) * 5) * 0.018 * Math.sin(Math.PI * clamp01((t - H.slideFromSec) / (H.touchSec - H.slideFromSec)));
  out.fov = end.fov;
  return out;
}

/** 時刻 t の暗転の濃さ（fade のときだけ） */
export function fadeAt(plan: InsertionPlan, t: number): number {
  if (plan.povMode !== 'fade') return 0;
  const show = plan.totalSec - INSERTION.fadeInSec;
  if (t < show) return ease(t, show - INSERTION.fadeOutSec * 2, show - INSERTION.fadeOutSec);
  return 1 - ease(t, show, show + 0.3);
}

/**
 * 場面の計画を作る。作れないときは null（呼び出し側はすぐ startMission へ進む）。
 * map は applyEntryPoint の後のもの、solids は手すりの当たりと天井を除いた箱。
 */
export function planInsertion(map: MapData, solids: readonly AABB[], end: EndPose, opts: { reducedMotion: boolean }): InsertionPlan | null {
  const entry = map.entryPoints?.find((e) => e.id === map.activeEntryId);
  if (!entry || entry.method !== 'heli') return null;
  const sp = map.playerSpawn;
  const a: Pt = { x: sp.x, y: sp.y, z: sp.z };
  // ロープ A は目の少し前に下ろす（着いたときに、目が開始位置に来る）
  const footA: Pt = { x: a.x - Math.sin(end.yaw) * INSERTION.eyeToRope, y: a.y, z: a.z - Math.cos(end.yaw) * INSERTION.eyeToRope };
  const slots = map.allies.map((al) => ({ x: al.x, y: al.y ?? 0, z: al.z, yaw: (al.yaw ?? 0) * DEG }));

  // B は、A からの距離がロープの左右の間隔に最も近い待機位置
  let bi = -1;
  for (let i = 0; i < slots.length; i++) {
    const off = (s: Pt): number => Math.abs(Math.hypot(s.x - footA.x, s.z - footA.z) - H.ropeSpread);
    if (bi < 0 || off(slots[i]!) < off(slots[bi]!) - 1e-6) bi = i;
  }
  const footB: Pt = bi >= 0 ? { x: slots[bi]!.x, y: slots[bi]!.y, z: slots[bi]!.z } : { ...footA };
  const alone = bi < 0;
  let dx = footA.x - footB.x;
  let dz = footA.z - footB.z;
  if (alone || Math.hypot(dx, dz) < 0.2) {
    // 隊員がいないときは、A が右舷に来るよう開始の向きに合わせる
    dx = Math.cos(end.yaw);
    dz = -Math.sin(end.yaw);
  }
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const centre = alone
    ? { x: footA.x - ux * H.ropeTop.z, z: footA.z - uz * H.ropeTop.z }
    : { x: (footA.x + footB.x) / 2, z: (footA.z + footB.z) / 2 };
  const distXZ = (b: AABB, x: number, z: number): number =>
    Math.hypot(Math.max(b.min.x - x, 0, x - b.max.x), Math.max(b.min.z - z, 0, z - b.max.z));
  let top = a.y + H.hoverHeight;
  for (const b of solids) if (distXZ(b, centre.x, centre.z) < H.obstacleRadius) top = Math.max(top, b.max.y + H.obstacleClear);
  const hover: Pt = { x: centre.x, y: top, z: centre.z };

  // 機体の +Z（右舷）を A 側にするか、逆にするか。尾が高い物から遠い方
  const yawR = Math.atan2(ux, uz);
  const tailRoom = (yaw: number): number => {
    const tx = hover.x - Math.cos(yaw) * 7;
    const tz = hover.z + Math.sin(yaw) * 7;
    let room = 20;
    for (const b of solids) if (b.max.y > hover.y - 2.5) room = Math.min(room, distXZ(b, tx, tz));
    return room;
  };
  const starboard = tailRoom(yawR) >= tailRoom(yawR + Math.PI);
  const yaw = starboard ? yawR : yawR + Math.PI;
  const side = starboard ? 1 : -1;

  // 外からのカメラ: 16 方位 × 高さのうち、降下点と機体が見通せる点。
  // 機体を斜め前から見る方位（真横だと 2 本のロープが重なる）を先に、次に敷地の正面側に近い方位から
  const front = map.entryPoints?.find((e) => e.kind === 'front')?.spawn ?? sp;
  const frontAz = Math.atan2(front.z - hover.z, front.x - hover.x);
  const E = INSERTION.exterior;
  const chests: Pt[] = [{ ...a, y: a.y + 1.2 }, ...(alone ? [] : [{ ...footB, y: footB.y + 1.2 }])];
  const belly: Pt = { x: hover.x, y: hover.y - 1.1, z: hover.z };
  let ext: { from: Pt; to: Pt } | null = null;
  for (const h of E.heights) {
    const cost = (az: number): number => {
      const nose = Math.cos(az) * Math.cos(yaw) - Math.sin(az) * Math.sin(yaw);
      return Math.abs(Math.abs(nose) - E.noseView) * 1.6 + (nose < 0 ? 0.25 : 0) + (Math.abs(angleDiff(az, frontAz)) / Math.PI) * 0.4;
    };
    const order = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).sort((p, q) => cost(p) - cost(q) || p - q);
    for (const az of order) {
      const at = (d: number, y: number): Pt => ({ x: hover.x + Math.cos(az) * d, y: a.y + y, z: hover.z + Math.sin(az) * d });
      const from = at(E.dist, h);
      const to = at(E.dist - E.dolly, h - 0.6);
      if (!clear(solids, from, to, 0.35)) continue;
      if (![...chests, belly].every((p) => clear(solids, from, p) && clear(solids, to, p))) continue;
      ext = { from, to };
      break;
    }
    if (ext) break;
  }
  if (!ext) return null;

  // 接近: 機首の向きを主に、カメラの反対側から入って来る
  const away = { x: hover.x - ext.from.x, z: hover.z - ext.from.z };
  const al = Math.hypot(away.x, away.z) || 1;
  let ax = -Math.cos(yaw) * 0.85 + (away.x / al) * 0.65;
  let az = Math.sin(yaw) * 0.85 + (away.z / al) * 0.65;
  const an = Math.hypot(ax, az);
  if (an < 0.3) {
    ax = away.x / al;
    az = away.z / al;
  } else {
    ax /= an;
    az /= an;
  }
  const from: Pt = { x: hover.x + ax * H.approachDist, y: hover.y + H.approachUp, z: hover.z + az * H.approachDist };

  const slideSec = Math.max(1.3, Math.min(2, (hover.y - 2.1 - a.y) / H.slideSpeed));

  // 順番: B に残る隊員が最後。ほかは待機位置が遠い順。A と B を交互に使い、最後が B になるようにする
  const others = slots
    .map((s, i) => ({ i, d: Math.hypot(s.x - a.x, s.z - a.z) }))
    .filter((o) => o.i !== bi)
    .sort((p, q) => q.d - p.d || p.i - q.i)
    .map((o) => o.i);
  const actors: ActorPlan[] = [];
  const movers: number[] = [];
  for (const i of others) {
    const s = slots[i]!;
    if (walkClear(solids, footA, s) && walkClear(solids, footB, s)) movers.push(i);
    else actors.push({ allyIndex: i, startSec: null, rope: null, path: [s], walkSpeed: 0, finalYaw: s.yaw });
  }
  if (bi >= 0) movers.push(bi);
  movers.forEach((i, k) => {
    const s = slots[i]!;
    const rope: 'A' | 'B' = (movers.length - 1 - k) % 2 === 0 ? 'B' : 'A';
    const foot = rope === 'A' ? footA : footB;
    const startSec = H.ropeSec + k * H.intervalSec;
    const dist = Math.hypot(s.x - foot.x, s.z - foot.z);
    const left = H.settleSec - 0.2 - (startSec + slideSec);
    actors.push({
      allyIndex: i,
      startSec,
      rope,
      path: [foot, { x: s.x, y: s.y, z: s.z }],
      walkSpeed: Math.min(H.walkSpeedMax, Math.max(H.walkSpeed, dist / Math.max(0.3, left))),
      finalYaw: s.yaw,
    });
  });

  return {
    kind: 'heli',
    place: entry.doorId ? 'terrace' : 'roof',
    totalSec: H.totalSec,
    povSec: H.povSec,
    povMode: opts.reducedMotion ? 'fade' : 'move',
    anchor: { x: a.x, y: a.y + 1.6, z: a.z },
    actors,
    exterior: ext,
    heli: {
      from,
      hover,
      yaw,
      ropeA: { local: { x: H.ropeTop.x, y: H.ropeTop.y, z: H.ropeTop.z * side }, foot: footA },
      ropeB: { local: { x: H.ropeTop.x, y: H.ropeTop.y, z: -H.ropeTop.z * side }, foot: footB },
      slideSec,
    },
  };
}
