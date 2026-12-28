import type { MapData } from '../core/types';
import type { AABB } from '../world/WorldBuilder';
import { deckAxes } from '../world/deckAxes';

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
/** ヘリの場面の節目の時刻 */
export interface HeliTimes {
  arrive: number;
  rope: number;
  pov: number;
  slideFrom: number;
  touch: number;
  settle: number;
  total: number;
}
export interface HeliPlan {
  at: HeliTimes;
  from: Pt;
  hover: Pt;
  yaw: number;
  ropeA: RopePlan;
  ropeB: RopePlan;
  slideSec: number;
}
export interface TruckPlan {
  /** map.vehicles の番号 */
  vehicleIndex: number;
  /** 車の中心と向き（局所 +X が前） */
  pos: Pt;
  yaw: number;
  /** 隊員が並ぶ側（局所 z の符号） */
  side: 1 | -1;
  /** 自分が荷室から開始位置まで歩く道（足元） */
  path: readonly Pt[];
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
  /** 始めの引きの画（船だけ）。untilSec で exterior に切り替わる */
  wide?: { from: Pt; to: Pt; look: Pt; untilSec: number };
  heli?: HeliPlan;
  truck?: TruckPlan;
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
  truck: {
    totalSec: 8,
    /** 自分の道が塞がれているとき・動きの少ない表示のときの長さ */
    fadeTotalSec: 6.5,
    doorFromSec: 0.8,
    doorToSec: 1.5,
    actorFromSec: 1.5,
    /** 最後の隊員が動き出す時刻。目線に切り替わったとき、前で降りて行くのが見える */
    actorLastSec: 3.5,
    intervalMaxSec: 0.85,
    povSec: 4.2,
    walkFromSec: 4.6,
    walkToSec: 7.6,
    /** 荷室の床と、床の後ろの端（車の局所座標） */
    floorY: 0.55,
    edgeX: -4.12,
    /** 荷室で待つ列: 先頭の x、前後の間、左右のずれ */
    queueX: -3.55,
    queueGap: 0.62,
    queueZ: 0.27,
    /** 降りる所と、車の角を回る所 */
    exitX: [-5.0, -4.8, -4.65],
    cornerZ: 2,
    detourZ: 2.9,
    /** 目線の道の角の丸め、隊員の体から空けたい距離、隊員を避けて通る所の候補 */
    cornerRound: 0.55,
    bodyRoom: 0.7,
    passZ: [2.4, 2.8, 3.2, 3.6, 4],
    passBack: [0, 0.6, 1.2, 2],
    povStartX: -2,
    walkSpeed: 3,
    walkSpeedMax: 4.4,
    /** 外のカメラの候補（車の局所座標。z は並ぶ側の符号を掛ける） */
    cameras: [[-7.5, 6.5], [-9, 6], [-6, 7], [-10, 4], [-4, 7.5]],
    cameraY: [2.1, 3.2],
    /** 目線が外を向いてから、開始の向きまで回り切る間 */
    turnFromSec: 5.15,
    turnToSec: 7.9,
    dolly: 1.1,
    fovFrom: 60,
    fovTo: 52,
  },
  /** 船の甲板: 引きの画のぶん、節目をすべて遅らせる */
  deck: {
    leadSec: 0.5,
    /** 引きの画のカメラの候補: 甲板の中心から、船首・海の向きへ、甲板からの高さ */
    wide: [[23, 19, 5.5], [27, 15, 6.5], [18, 24, 6.5], [30, 20, 8], [24, 12, 9], [16, 16, 11]],
    wideDolly: 3.5,
    wideFov: 56,
    /** 接近の始点（船首・海の向き） */
    approachBow: 25,
    approachSea: 17,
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
const T = INSERTION.truck;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
/** a から b までの進み具合を、初めと終わりを緩めて返す */
export function ease(t: number, a: number, b: number): number {
  const k = clamp01((t - a) / (b - a));
  return k * k * (3 - 2 * k);
}
/** 節目の時刻。lead だけ全体を遅らせる */
function heliTimes(lead: number): HeliTimes {
  return {
    arrive: H.arriveSec + lead,
    rope: H.ropeSec + lead,
    pov: H.povSec + lead,
    slideFrom: H.slideFromSec + lead,
    touch: H.touchSec + lead,
    settle: H.settleSec + lead,
    total: H.totalSec + lead,
  };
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
  const k = clamp01(t / h.at.arrive);
  // 速く入って、止まる前に機首を上げて減速する
  const s = 1 - (1 - k) ** 2.4;
  const p = mixPt(h.from, h.hover, s);
  const sag = Math.sin(Math.PI * k) * 1.2;
  const travel = Math.atan2(-(h.hover.z - h.from.z), h.hover.x - h.from.x);
  const turn = ease(t, h.at.arrive * 0.45, h.at.arrive + 0.35);
  // 止まっている間のごく小さい揺れ（ロープの上端も一緒に動く）
  const idle = ease(t, h.at.arrive, h.at.arrive + 0.6);
  out.pos.x = p.x;
  out.pos.y = p.y - sag + Math.sin(t * 2.1) * 0.05 * idle;
  out.pos.z = p.z;
  out.yaw = travel + angleDiff(h.yaw, travel) * turn;
  const flare = ease(t, 0.35, 1.05) * (1 - ease(t, h.at.arrive - 0.25, h.at.arrive + 0.5));
  out.pitch = -0.14 * (1 - ease(t, 0.1, 0.7)) + 0.27 * flare + Math.sin(t * 1.3) * 0.012 * idle;
  out.roll = Math.sign(angleDiff(h.yaw, travel) || 1) * -0.2 * Math.sin(Math.PI * turn) + Math.sin(t * 1.7) * 0.014 * idle;
  // 自分が降りた後は、ロープを引き上げながら離れ始める
  const leave = ease(t, h.at.touch, h.at.total + 0.6);
  out.pos.y += leave * 1.4;
  return out;
}

/** 車の局所座標を世界座標へ */
export function truckPoint(truck: { pos: Pt; yaw: number }, x: number, y: number, z: number): Pt {
  const c = Math.cos(truck.yaw);
  const s = Math.sin(truck.yaw);
  return { x: truck.pos.x + x * c + z * s, y: truck.pos.y + y, z: truck.pos.z - x * s + z * c };
}
/** 荷室の床から地面へ降りる高さ。past = 床の端を過ぎた水平の距離 */
export function dropHeight(past: number): number {
  if (past <= 0) return T.floorY;
  const k = Math.min(1, past / 0.45);
  return T.floorY * (1 - k * k);
}
export function pathLength(path: readonly Pt[]): number {
  let n = 0;
  for (let i = 1; i < path.length; i++) n += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.z - path[i - 1]!.z);
  return n;
}
/** 折れ線の始めから s m の点（水平） */
export function pathAt(path: readonly Pt[], s: number): Pt {
  let left = Math.max(0, s);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (left <= d && d > 0) return mixPt(a, b, left / d);
    left -= d;
  }
  return { ...path[path.length - 1]! };
}
/** 角を丸めた道（前後の点の平均。端では端の点に一致する） */
function smoothAt(path: readonly Pt[], total: number, s: number, radius: number): Pt {
  const r = Math.min(radius, s, total - s);
  if (r <= 1e-4) return pathAt(path, s);
  const out: Pt = { x: 0, y: 0, z: 0 };
  for (let i = -3; i <= 3; i++) {
    const q = pathAt(path, s + (r * i) / 3);
    out.x += q.x / 7;
    out.y += q.y / 7;
    out.z += q.z / 7;
  }
  return out;
}
/** a から b まで、初めと終わりだけを緩め、途中は同じ速さで進む割合 */
function steady(t: number, a: number, b: number): number {
  const k = clamp01((t - a) / (b - a));
  const e = 0.18;
  const v = 1 / (1 - e);
  return k < e ? (v * k * k) / (2 * e) : k > 1 - e ? 1 - (v * (1 - k) ** 2) / (2 * e) : v * (k - e / 2);
}
/** 自分が時刻 t までに歩いた距離 */
export function truckWalkAt(plan: InsertionPlan, t: number): number {
  return steady(t, T.walkFromSec, T.walkToSec) * pathLength(plan.truck!.path);
}
/** 自分の道で、床の端までの距離 */
export function truckEdge(): number {
  return T.povStartX - T.edgeX;
}

function truckCamera(plan: InsertionPlan, end: EndPose, t: number, out: CameraPose): CameraPose {
  const truck = plan.truck!;
  const doors = truckPoint(truck, -4.1, 1.35, 0);
  const stack = truckPoint(truck, -2.7, 1.05, truck.side * 1.9);
  if (plan.povMode === 'fade') {
    Object.assign(out.pos, plan.exterior.from);
    lookAt(out, mixPt(doors, stack, 0.5));
    out.fov = T.fovFrom;
    return out;
  }
  if (t < plan.povSec) {
    Object.assign(out.pos, mixPt(plan.exterior.from, plan.exterior.to, ease(t, 0, plan.povSec)));
    lookAt(out, mixPt(doors, stack, 0.55 * ease(t, T.actorFromSec + 0.3, plan.povSec)));
    out.fov = mix(T.fovFrom, T.fovTo, ease(t, 0.3, T.actorFromSec + 1));
    return out;
  }
  const total = pathLength(truck.path);
  const s = truckWalkAt(plan, t);
  const p = smoothAt(truck.path, total, s, T.cornerRound);
  // 足元は、床の端を過ぎると地面まで落ち、着いた所で少し沈む
  const past = s - truckEdge();
  const dip = past > 0.4 ? 0.13 * Math.sin(Math.PI * clamp01((past - 0.4) / 0.75)) : 0;
  const moving = ease(t, T.walkFromSec, T.walkFromSec + 0.3) * (1 - ease(t, T.walkToSec - 0.35, T.walkToSec));
  const eyeH = end.eye.y - truck.path[truck.path.length - 1]!.y;
  // 荷室では身をかがめる
  const crouch = 0.17 * (1 - ease(past, 0.1, 1.1));
  out.pos.x = p.x;
  out.pos.z = p.z;
  out.pos.y = truck.path[truck.path.length - 1]!.y + dropHeight(past) + eyeH - crouch - dip + Math.sin((s / 0.8) * Math.PI) ** 2 * 0.035 * moving;
  // 荷室の外を見て、車の角を回る向きのまま、開始の向きまで一定の速さで回る
  // （進む向きに合わせて急に振ると酔うので、時間だけで決める）
  const rear = truckPoint({ pos: { x: 0, y: 0, z: 0 }, yaw: truck.yaw }, -1, 0, 0);
  const yaw0 = Math.atan2(-rear.x, -rear.z);
  const d = angleDiff(end.yaw, yaw0) * truck.side;
  const turn = (d < -0.5 ? d + Math.PI * 2 : d) * truck.side;
  out.yaw = yaw0 + turn * steady(t, T.turnFromSec, T.turnToSec);
  out.pitch = mix(-0.16 * (1 - ease(past, 0.5, 1.8)) - 0.03, end.pitch, ease(t, T.walkToSec - 0.4, plan.totalSec - 0.05));
  out.roll = Math.sin((s / 0.8) * Math.PI) * 0.006 * moving;
  out.fov = end.fov;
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
  return end.yaw + off * (1 - ease(t, h.at.slideFrom + 0.5, h.at.touch - 0.1));
}

/** 握っているロープ A の、目の高さでの水平の位置 */
function ropeAAt(plan: InsertionPlan, t: number, y: number): Pt {
  const h = plan.heli!;
  const top = heliPoint(heliPoseAt(plan, Math.min(t, h.at.touch), heliScratch), h.ropeA.local, ptScratch);
  const k = clamp01((top.y - y) / Math.max(0.1, top.y - h.ropeA.foot.y));
  return { x: mix(top.x, h.ropeA.foot.x, k), y, z: mix(top.z, h.ropeA.foot.z, k) };
}

/** 時刻 t のカメラ。t >= totalSec では end と同じ値を返す */
export function cameraAt(plan: InsertionPlan, end: EndPose, t: number, out: CameraPose): CameraPose {
  out.roll = 0;
  const showEnd = t >= plan.totalSec || (plan.povMode === 'fade' && t >= plan.totalSec - INSERTION.fadeInSec);
  if (showEnd || (!plan.heli && !plan.truck)) {
    out.pos.x = end.eye.x;
    out.pos.y = end.eye.y;
    out.pos.z = end.eye.z;
    out.yaw = end.yaw;
    out.pitch = end.pitch;
    out.fov = end.fov;
    return out;
  }
  if (plan.truck) return truckCamera(plan, end, t, out);
  const h = plan.heli!;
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
    const w = plan.wide;
    if (w && t < w.untilSec) {
      Object.assign(out.pos, mixPt(w.from, w.to, t / w.untilSec));
      const at = heliPoseAt(plan, t, heliScratch).pos;
      lookAt(out, mixPt(w.look, at, 0.34));
      out.fov = INSERTION.deck.wideFov;
      return out;
    }
    const push = ease(t, h.at.arrive * 0.5, plan.povSec);
    Object.assign(out.pos, mixPt(plan.exterior.from, plan.exterior.to, push));
    const heli = heliPoseAt(plan, t, heliScratch).pos;
    // 機体が画面の外から入って来るよう、少し遅れて追う
    const follow = mixPt(h.hover, heli, 0.62);
    const settle = ease(t, h.at.arrive - 0.45, h.at.rope + 0.35);
    const low = mix(0.62, 0.4, ease(t, h.at.rope, plan.povSec));
    lookAt(out, mixPt(follow, mixPt(footMid, h.hover, low), settle));
    out.fov = mix(E.fovFrom, E.fovTo, ease(t, h.at.rope, plan.povSec));
    return out;
  }
  const top = h.hover.y - 0.5;
  const k = slideEase((t - h.at.slideFrom) / (h.at.touch - h.at.slideFrom));
  const dip = t < h.at.touch ? 0 : Math.sin(Math.PI * clamp01((t - h.at.touch) / (h.at.settle - h.at.touch))) * INSERTION.landDip;
  const y = mix(top, end.eye.y, k);
  const yaw = povYawAt(plan, end, t);
  const rope = ropeAAt(plan, t, y);
  const land = ease(t, h.at.touch - 0.25, h.at.touch);
  out.pos.x = mix(rope.x + Math.sin(yaw) * INSERTION.eyeToRope, end.eye.x, land);
  out.pos.z = mix(rope.z + Math.cos(yaw) * INSERTION.eyeToRope, end.eye.z, land);
  out.pos.y = y - dip;
  out.yaw = yaw;
  const down = mix(INSERTION.povPitchTop, INSERTION.povPitchFoot, ease(t, h.at.slideFrom + 0.35, h.at.touch + 0.05));
  out.pitch = mix(down, end.pitch, ease(t, h.at.touch, h.at.total - 0.05));
  // 滑っている間だけ、ロープのわずかなねじれ
  out.roll = Math.sin((t - h.at.slideFrom) * 5) * 0.018 * Math.sin(Math.PI * clamp01((t - h.at.slideFrom) / (h.at.touch - h.at.slideFrom)));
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
  if (!entry) return null;
  if (entry.method === 'ground') return planTruck(map, solids, opts);
  const axes = entry.zone === 'deck' ? deckAxes(map) : null;
  const at = heliTimes(axes ? INSERTION.deck.leadSec : 0);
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
  // 船は、岸壁の側ではなく、海と船首の側から見る
  const frontAz = axes ? Math.atan2(axes.sea.z + axes.bow.z, axes.sea.x + axes.bow.x) : Math.atan2(front.z - hover.z, front.x - hover.x);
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
      const spot = (d: number, y: number): Pt => ({ x: hover.x + Math.cos(az) * d, y: a.y + y, z: hover.z + Math.sin(az) * d });
      const from = spot(E.dist, h);
      const to = spot(E.dist - E.dolly, h - 0.6);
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
  let from: Pt = { x: hover.x + ax * H.approachDist, y: hover.y + H.approachUp, z: hover.z + az * H.approachDist };

  // 船: 海の上から船全体・海・岸壁の灯りを見渡す。ヘリは船首の側の海から入って来る
  let wide: InsertionPlan['wide'];
  if (axes) {
    const D = INSERTION.deck;
    const { bow, sea, centre: dc } = axes;
    const off = (b: number, s: number, y: number): Pt => ({ x: dc.x + bow.x * b + sea.x * s, y: dc.y + y, z: dc.z + bow.z * b + sea.z * s });
    from = { x: hover.x + bow.x * D.approachBow + sea.x * D.approachSea, y: hover.y + H.approachUp, z: hover.z + bow.z * D.approachBow + sea.z * D.approachSea };
    const look = off(-axes.halfLong * 0.6, 0, 3.2);
    for (const [b, s, y] of D.wide) {
      const p = off(b, s, y);
      const d = Math.hypot(look.x - p.x, look.z - p.z);
      const q = mixPt(p, { ...look, y: p.y }, D.wideDolly / d);
      if (!clear(solids, p, q, 0.5) || !clear(solids, p, belly) || !clear(solids, q, belly)) continue;
      wide = { from: p, to: q, look, untilSec: at.arrive };
      break;
    }
  }

  const slideSec = Math.max(1.3, Math.min(2, (hover.y - 2.1 - a.y) / H.slideSpeed));

  // 順番: B に残る隊員が最後。ほかは待機位置が遠い順。A と B を交互に使い、最後が B になるようにする
  const others = slots
    .map((s, i) => ({ i, d: Math.hypot(s.x - a.x, s.z - a.z) }))
    .filter((o) => o.i !== bi)
    .sort((p, q) => q.d - p.d || p.i - q.i)
    .map((o) => o.i);
  /** 滑る人の体（ロープの外側）が、物に触れずに降りられるか */
  const slideClear = (foot: Pt, z: number): boolean => {
    const top = heliPoint({ pos: hover, yaw, pitch: 0, roll: 0 }, { ...H.ropeTop, z }, { x: 0, y: 0, z: 0 });
    const d = Math.hypot(top.x - hover.x, top.z - hover.z) || 1;
    const ox = ((top.x - hover.x) / d) * INSERTION.bodyToRope;
    const oz = ((top.z - hover.z) / d) * INSERTION.bodyToRope;
    return clear(solids, { x: top.x + ox, y: top.y, z: top.z + oz }, { x: foot.x + ox, y: foot.y + 0.3, z: foot.z + oz }, 0.22);
  };
  // 片方のロープの脇が狭ければ、隊員は全員もう片方から降りる
  const clearA = slideClear(footA, H.ropeTop.z * side);
  const clearB = slideClear(footB, -H.ropeTop.z * side);
  const only = clearA === clearB ? null : clearA ? 'A' : 'B';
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
    const rope: 'A' | 'B' = only ?? ((movers.length - 1 - k) % 2 === 0 ? 'B' : 'A');
    const foot = rope === 'A' ? footA : footB;
    const startSec = at.rope + k * H.intervalSec;
    const dist = Math.hypot(s.x - foot.x, s.z - foot.z);
    const left = at.settle - 0.2 - (startSec + slideSec);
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
    place: axes ? 'deck' : entry.doorId ? 'terrace' : 'roof',
    totalSec: at.total,
    povSec: at.pov,
    povMode: opts.reducedMotion ? 'fade' : 'move',
    anchor: { x: a.x, y: a.y + 1.6, z: a.z },
    actors,
    exterior: ext,
    ...(wide ? { wide } : {}),
    heli: {
      at,
      from,
      hover,
      yaw,
      ropeA: { local: { x: H.ropeTop.x, y: H.ropeTop.y, z: H.ropeTop.z * side }, foot: footA },
      ropeB: { local: { x: H.ropeTop.x, y: H.ropeTop.y, z: -H.ropeTop.z * side }, foot: footB },
      slideSec,
    },
  };
}

/** 装甲車から降りる場面。使う車は、開始位置に最も近い装甲車 */
function planTruck(map: MapData, solids: readonly AABB[], opts: { reducedMotion: boolean }): InsertionPlan | null {
  const sp = map.playerSpawn;
  let vehicleIndex = -1;
  let near = Infinity;
  (map.vehicles ?? []).forEach((v, i) => {
    const d = Math.hypot(v.x - sp.x, v.z - sp.z);
    if (v.kind === 'armored_truck' && d < near) {
      near = d;
      vehicleIndex = i;
    }
  });
  if (vehicleIndex < 0 || near > 12) return null;
  const v = map.vehicles![vehicleIndex]!;
  const truck = { pos: { x: v.x, y: 0, z: v.z }, yaw: v.rotY * DEG };
  const localZ = (p: { x: number; z: number }): number => (p.x - v.x) * Math.sin(truck.yaw) + (p.z - v.z) * Math.cos(truck.yaw);
  const side: 1 | -1 = localZ(sp) >= 0 ? 1 : -1;
  const at = (x: number, y: number, z: number): Pt => truckPoint(truck, x, y, z);

  // 斜めに止めた車の当たりは軸に沿った箱の並びで、実際の車体より外へ張り出す。自分の車だけは、実際の向きの箱で調べる
  const local = (p: { x: number; z: number }): { x: number; z: number } => ({
    x: (p.x - v.x) * Math.cos(truck.yaw) - (p.z - v.z) * Math.sin(truck.yaw),
    z: localZ(p),
  });
  const others = solids.filter((b) => {
    const m = local({ x: (b.min.x + b.max.x) / 2, z: (b.min.z + b.max.z) / 2 });
    return !(Math.abs(b.min.y) < 0.01 && Math.abs(b.max.y - v.height) < 0.01 && Math.abs(m.x) < v.length / 2 && Math.abs(m.z) < 0.1);
  });
  const hull: AABB = { min: { x: -v.length / 2, y: 0, z: -v.width / 2 }, max: { x: v.length / 2, y: v.height, z: v.width / 2 } };
  const free = (p: Pt, q: Pt): boolean =>
    walkClear(others, p, q) && !segmentHitsBox(hull, { ...local(p), y: 1 }, { ...local(q), y: 1 }, 0.25);

  /** 荷室の床の端から待機位置まで。塞がれていれば null */
  const outside = (to: Pt): Pt[] | null => {
    for (const x of T.exitX) {
      const e0 = at(x, to.y, 0);
      const e1 = at(x, to.y, side * T.cornerZ);
      if (!free(e0, e1)) continue;
      if (free(e1, to)) return [e0, e1, to];
      const via = at(0, to.y, side * T.detourZ);
      if (free(e1, via) && free(via, to)) return [e0, e1, via, to];
    }
    return null;
  };

  // 外からのカメラ: 後ろの扉と、角を回った所の両方が見える最初の点（必ず車の後ろ側なので、自分の車は遮る物に数えない）
  const door = at(-4.45, 1.3, 0);
  const corner = at(T.exitX[0], 1.2, side * T.cornerZ);
  let ext: { from: Pt; to: Pt } | null = null;
  for (const y of T.cameraY) {
    for (const [x, z] of T.cameras) {
      const from = at(x, y, z * side);
      const d = Math.hypot(door.x - from.x, door.z - from.z);
      const near = mixPt(from, { x: door.x, y: from.y - 0.15 * (d / T.dolly), z: door.z }, T.dolly / d);
      if (!clear(others, from, near, 0.35)) continue;
      if (![door, corner].every((p) => clear(others, from, p) && clear(others, near, p))) continue;
      ext = { from, to: near };
      break;
    }
    if (ext) break;
  }
  if (!ext) return null;

  // 自分の道: 並んだ隊員の体を通り抜けないよう、隊員の待機位置から最も離れる道を選ぶ
  const goal: Pt = { x: sp.x, y: sp.y, z: sp.z };
  const room = (way: readonly Pt[]): number => {
    const n = pathLength(way);
    let best = Infinity;
    for (let d = 0; d <= n; d += 0.15) {
      const q = smoothAt(way, n, d, T.cornerRound);
      for (const al of map.allies) best = Math.min(best, Math.hypot(al.x - q.x, al.z - q.z));
    }
    return best;
  };
  let own = outside(goal);
  if (own && room(own) < T.bodyRoom) {
    let best = room(own);
    const gx = local(goal).x;
    for (const z of T.passZ) {
      for (const back of T.passBack) {
        for (const x of T.exitX) {
          const e0 = at(x, sp.y, 0);
          const e1 = at(x, sp.y, side * T.cornerZ);
          const via = at(Math.max(x + 0.6, gx - back), sp.y, side * z);
          if (!free(e0, e1) || !free(e1, via) || !free(via, goal)) continue;
          const way = [e0, e1, via, goal];
          const k = room(way);
          if (k > best + 0.02) {
            best = k;
            own = way;
          }
          break;
        }
      }
    }
  }
  const fade = opts.reducedMotion || !own;
  const totalSec = fade ? T.fadeTotalSec : T.totalSec;

  const actors: ActorPlan[] = [];
  const movers: { i: number; yaw: number; way: Pt[]; d: number }[] = [];
  map.allies.forEach((al, i) => {
    const slot: Pt = { x: al.x, y: al.y ?? 0, z: al.z };
    const yaw = (al.yaw ?? 0) * DEG;
    const way = outside(slot);
    if (way) movers.push({ i, yaw, way, d: pathLength(way) });
    else actors.push({ allyIndex: i, startSec: null, rope: null, path: [slot], walkSpeed: 0, finalYaw: yaw });
  });
  // 遠い待機位置へ行く隊員から降りる
  movers.sort((p, q) => q.d - p.d || p.i - q.i);
  const interval = Math.min(T.intervalMaxSec, (T.actorLastSec - T.actorFromSec) / Math.max(1, movers.length - 1));
  movers.forEach((m, k) => {
    const startSec = T.actorFromSec + k * interval;
    const path = [at(T.queueX + k * T.queueGap, T.floorY, (k % 2 === 0 ? 1 : -1) * T.queueZ), at(T.edgeX, T.floorY, 0), ...m.way];
    const left = totalSec - 0.35 - startSec;
    actors.push({
      allyIndex: m.i,
      startSec,
      rope: null,
      path,
      walkSpeed: Math.min(T.walkSpeedMax, Math.max(T.walkSpeed, pathLength(path) / left)),
      finalYaw: m.yaw,
    });
  });

  return {
    kind: 'truck',
    place: 'ground',
    totalSec,
    povSec: fade ? totalSec : T.povSec,
    povMode: fade ? 'fade' : 'move',
    anchor: { x: sp.x, y: sp.y + 1.6, z: sp.z },
    actors,
    exterior: ext,
    truck: { vehicleIndex, ...truck, side, path: own ? [at(T.povStartX, sp.y, 0), at(T.edgeX, sp.y, 0), ...own] : [] },
  };
}
