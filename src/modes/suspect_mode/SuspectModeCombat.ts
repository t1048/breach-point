import * as GFX from '../../gfx';
import type { GameEventBus } from '../../core/events';
import type { AimSettleParams, CombatParams, MobilityParams, RoomDef, Vec3 } from '../../core/types';
import { hasLineOfSight } from '../../weapons/Flashbang';
import type { Door, DoorSystem } from '../../world/Door';
import type { AABB, Collider } from '../../world/WorldBuilder';
import type { HumanoidBody } from '../../ai/shared/HumanoidBody';
import { hasFloorSupport, legacyZeroFallbackOf, nextFootY, probeGround, type StairMark } from '../../world/Walk';
import { collidersNear, raycastColliders } from '../../world/ColliderIndex';
import {
  blockedAt,
  blockedAtFiltered,
  distToSegment,
  pathSegmentClear,
  pickBestStair,
  pushOutCircleAABB,
  squadRoute,
  STAIR_FLOOR_MATCH,
  stairEntry,
  stairRunPlan,
  stairRunTarget,
  stepToward,
  type XZ,
} from '../../ai/shared/SquadRoute';
import { ownCoverBlocking, stepOutPoints } from '../../ai/shared/ShotClearance';
import type { StandoffView } from '../../ai/shared/Standoff';

/** 戦闘系ステートが参照するターゲット情報（プレイヤー・対敵対象） */
export interface CombatTarget {
  getEyePosition(out?: GFX.Vector3): GFX.Vector3;
  readonly position: GFX.Vector3;
  readonly alive?: boolean;
  getBodyBounds?(): AABB;
}

/** 味方/敵対ユニットのターゲット（循環参照防止のため最小 IF） */
export interface AllyTarget {
  readonly id: string;
  readonly px: number;
  readonly pz: number;
  readonly footY: number;
  readonly height: number;
  getEye(): Vec3;
  getChest(): Vec3;
  getAABB(): AABB;
  /** 盾持ち: from から撃たれた弾が hit で盾に止められるか */
  shieldBlocks?(from: Vec3, hit: Vec3): boolean;
}

export interface CombatThreat {
  id: string;
  x: number;
  z: number;
  point: Vec3;
  isPlayer: boolean;
}

export interface CombatContext {
  player: CombatTarget;
  colliders: readonly Collider[];
  /** 人質一覧（味方容疑者の人質室防衛判定用） */
  civilians?: () => Iterable<{ readonly canBeShielded: boolean; readonly body: HumanoidBody }>;
  /** 敵対ターゲット（味方容疑者にとっては SWAT、SWAT にとっては味方容疑者） */
  allies?: () => readonly AllyTarget[];
  /** プレイヤーへの実弾命中コールバック */
  playerDamage?: (amount: number, from: Vec3, shooter: string, hitY?: number) => void;
  /** ドアシステム（未施錠ドア自動開放・経路探索用） */
  doors?: DoorSystem;
  /** マップ床範囲（A* グリッド境界用） */
  bounds?: { width: number; depth: number };
  /** 階段一覧（上下階移動用） */
  stairs?: readonly StairMark[];
  /** 部屋定義（巡回・フランク・人質室防衛・フロア判定用） */
  rooms?: readonly RoomDef[];
  /** true ならプレイヤーを脅威にしない（味方容疑者 NPC 用） */
  ignorePlayer?: boolean;
  /** ブービートラップが仕掛けられたドアか（味方容疑者は自分で仕掛けた罠を避ける） */
  isDoorTrapped?: (doorId: string) => boolean;
  /** 籠城の膠着（屋内外をまたぐ視線では交戦を始めない）。未設定/null なら膠着なし */
  standoff?: () => StandoffView | null;
}

const BODY_RADIUS = 0.3;
const ARRIVE_DIST = 0.08;
const MAX_MOVE_SEC = 4;
const PLAYER_BODY_DROP = 0.6;
const FIRE_DELAY_FACTOR = 0.5;
const MUZZLE_SEC = 0.06;
const STAND_CHEST = 1.25;
const CROUCH_CHEST = 0.85;
const FALLBACK_PLAYER_EYE_Y = 1.6;
/**
 * 行動の切り替わりすぎを防ぐ値（ヒステリシス・最低継続）。
 * - TARGET_STICK_M: いま狙っている相手を、ほかの相手よりこの距離ぶん近いものとして扱う
 * - RESIGHT_CONFIRM_SEC: 追撃・回り込みを打ち切るには、相手がこの秒数続けて見えている必要がある
 * - HIT_RETREAT_HOLD_SEC: 被弾で遮蔽を選んでからこの秒数は、続けて撃たれても遮蔽を選び直さない
 */
export const TARGET_STICK_M = 1.5;
const RESIGHT_CONFIRM_SEC = 0.15;
const HIT_RETREAT_HOLD_SEC = 1.2;

const coverScratch: Collider[] = [];
const threatPlayerEyeTmp = new GFX.Vector3();
const threatFromTmp: Vec3 = { x: 0, y: 0, z: 0 };
const threatPtTmp: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * 現在位置が壁・遮蔽物・ドア板にめり込んでいる場合、円 vs AABB 法線押し出し（および近傍探索）で
 * 支持面のある自由位置へ脱出させる。実際に補正できたら true。
 */
export function resolveOverlap(
  body: HumanoidBody,
  colliders: readonly Collider[],
  radius = BODY_RADIUS,
  maxPasses = 4,
): boolean {
  body.ground = colliders;
  const feet = body.footY;
  if (!blockedAt(colliders, body.px, body.pz, radius, feet)) return false;
  const legacy = legacyZeroFallbackOf(colliders);
  const canStand = (x: number, z: number): boolean =>
    !blockedAt(colliders, x, z, radius, feet) &&
    (legacy || hasFloorSupport(colliders, x, z, feet, radius, false));
  const res = pushOutCircleAABB(colliders, body.px, body.pz, radius, feet, maxPasses);
  if (res.pushed && Math.hypot(res.x - body.px, res.z - body.pz) <= radius * 3 && canStand(res.x, res.z)) {
    const support = probeGround(colliders, res.x, res.z, feet, radius, legacy) ?? feet;
    body.setPosition(res.x, res.z, nextFootY(feet, support, 0.25));
    return true;
  }
  for (const dist of [0.15, 0.3, 0.45, 0.65, 0.9]) {
    for (let i = 0; i < 12; i++) {
      const ang = (i * Math.PI * 2) / 12;
      const nx = body.px + Math.cos(ang) * dist;
      const nz = body.pz + Math.sin(ang) * dist;
      if (canStand(nx, nz)) {
        const support = probeGround(colliders, nx, nz, feet, radius, legacy) ?? feet;
        body.setPosition(nx, nz, nextFootY(feet, support, 0.25));
        return true;
      }
    }
  }
  return false;
}

/**
 * (x,z) の位置から最寄りの視認可能脅威を返す。
 * プレイヤーは胸が見えれば胸、胸が遮られて目だけ見えるときだけ目を狙い点にする。
 */
export function findNearestVisibleThreat(
  ctx: CombatContext,
  x: number,
  z: number,
  eyeY: number,
  range: number,
  preferId: string | null = null,
): CombatThreat | null {
  const score = (id: string, d: number): number => (id === preferId ? d - TARGET_STICK_M : d);
  threatFromTmp.x = x;
  threatFromTmp.y = eyeY;
  threatFromTmp.z = z;
  let best: CombatThreat | null = null;
  let bestD = range;

  if (!ctx.ignorePlayer && ctx.player.alive !== false) {
    const eye = ctx.player.getEyePosition(threatPlayerEyeTmp);
    const pos = ctx.player.position;
    const d = Math.hypot(pos.x - x, pos.z - z);
    if (d <= range && score('player', d) <= bestD) {
      const chestY = eye.y - PLAYER_BODY_DROP;
      threatPtTmp.x = pos.x;
      threatPtTmp.y = chestY;
      threatPtTmp.z = pos.z;
      if (hasLineOfSight(ctx.colliders, threatFromTmp, threatPtTmp)) {
        bestD = score('player', d);
        best = { id: 'player', x: pos.x, z: pos.z, point: { x: pos.x, y: chestY, z: pos.z }, isPlayer: true };
      } else {
        threatPtTmp.x = eye.x;
        threatPtTmp.y = eye.y;
        threatPtTmp.z = eye.z;
        if (hasLineOfSight(ctx.colliders, threatFromTmp, threatPtTmp)) {
          bestD = score('player', d);
          best = { id: 'player', x: pos.x, z: pos.z, point: { x: eye.x, y: eye.y, z: eye.z }, isPlayer: true };
        }
      }
    }
  }

  if (ctx.allies) {
    const allies = ctx.allies();
    for (let i = 0; i < allies.length; i++) {
      const a = allies[i]!;
      const d = Math.hypot(a.px - x, a.pz - z);
      if (d > range || score(a.id, d) > bestD) continue;
      const chest = a.getChest();
      if (hasLineOfSight(ctx.colliders, threatFromTmp, chest)) {
        bestD = score(a.id, d);
        best = { id: a.id, x: a.px, z: a.pz, point: { x: chest.x, y: chest.y, z: chest.z }, isPlayer: false };
      }
    }
  }

  return best;
}

/** (x,z) の位置から脅威が見えるか。視野角は考慮しない（交戦中）。 */
export function playerVisibleFrom(ctx: CombatContext, x: number, z: number, eyeY: number, range: number): boolean {
  return findNearestVisibleThreat(ctx, x, z, eyeY, range) !== null;
}

/** 脅威点から遮蔽が取れる近傍の遮蔽裏を探す（ALERT 待機用）。 */
export function findAlertCover(
  colliders: readonly Collider[],
  px: number,
  pz: number,
  feetY: number,
  threat: XZ,
  searchRange = 4.5,
): XZ | null {
  let best: XZ | null = null;
  let bestD = Infinity;
  const m = 0.45;
  const pad = Math.max(2, m + 0.5);
  const near = collidersNear(colliders, px - searchRange - pad, pz - searchRange - pad, px + searchRange + pad, pz + searchRange + pad);
  coverScratch.length = 0;
  for (let i = 0; i < near.length; i++) {
    const c = near[i]!;
    if (c.kind !== 'cover') continue;
    const a = c.aabb;
    if (a.min.y > feetY + 1.2 || a.max.y < feetY + 0.35) continue;
    if (
      a.max.x + m < px - searchRange ||
      a.min.x - m > px + searchRange ||
      a.max.z + m < pz - searchRange ||
      a.min.z - m > pz + searchRange
    ) {
      continue;
    }
    coverScratch.push(c);
  }
  const threatEye: Vec3 = { x: threat.x, y: feetY + 1.5, z: threat.z };
  const targetPt: Vec3 = { x: 0, y: feetY + 1.1, z: 0 };
  for (let i = 0; i < coverScratch.length; i++) {
    const a = coverScratch[i]!.aabb;
    const cx = (a.min.x + a.max.x) / 2;
    const cz = (a.min.z + a.max.z) / 2;
    const hx = (a.max.x - a.min.x) / 2;
    const hz = (a.max.z - a.min.z) / 2;
    for (let k = 0; k < 4; k++) {
      const hxPos = k === 0 ? cx + hx + m : k === 1 ? cx - hx - m : cx;
      const hzPos = k === 2 ? cz + hz + m : k === 3 ? cz - hz - m : cz;
      const d = Math.hypot(hxPos - px, hzPos - pz);
      if (d > searchRange || d >= bestD) continue;
      if (blockedAt(colliders, hxPos, hzPos, BODY_RADIUS, feetY)) continue;
      targetPt.x = hxPos;
      targetPt.z = hzPos;
      if (hasLineOfSight(colliders, threatEye, targetPt)) continue;
      bestD = d;
      best = { x: hxPos, z: hzPos };
    }
  }
  return best;
}

type Phase = 'toCover' | 'cover' | 'reload' | 'toPeek' | 'peek' | 'advance' | 'flank';

interface CoverSpot {
  hide: XZ;
  peek: XZ[];
  crouch: boolean;
}

const NAV_DOOR_OPEN_ANGLE = 70;
const NAV_DOOR_OPEN_TIMEOUT = 2.5;
const NAV_SKIPPED_DOOR_TTL = 4.0;
const NAV_REPATH_BASE = 0.9;
const NAV_REPATH_JITTER = 0.5;
const NAV_STAIR_PICK_INTERVAL = 2.5;
const NAV_STAIR_PICK_DEST_SLACK = 4;
const NAV_STAIR_ARRIVE = 0.85;
const NAV_STAIR_EXIT_RADIUS = 0.48;
const NAV_STAIR_STALL_RESET = 2.0;
const NAV_STUCK_RESET = 1.2;
const NAV_STUCK_ABORT = 3.2;
const NAV_DOOR_PUSH_SEC = 0.8;
const NAV_DOOR_PUSH_REACH = 0.55;
const NAV_DOOR_PUSH_DOORWAY_CLEAR = 0.9;
const NAV_DOOR_PUSH_MIN_GOAL_DIST = 1.0;
const NAV_DOOR_PUSH_COOLDOWN = 8;

export interface SuspectNavOptions {
  canOpenDoors: boolean;
  canUseStairs: boolean;
  faceTravel?: boolean;
  arriveDist?: number;
  smooth?: { accel?: number; decel?: number; slowRadius?: number };
  restartDist?: number;
}

export type NavStepResult = 'moving' | 'arrived' | 'blocked';

const NAV_SMOOTH_ACCEL = 9;
const NAV_SMOOTH_DECEL = 12;
const NAV_SMOOTH_SLOW_RADIUS = 0.6;
const NAV_SMOOTH_MIN_FRAC = 0.25;

/**
 * 容疑者モード（Accomplice / SwatHunter）共用の部屋間・階段ナビゲータ。
 */
export class SuspectNavigator {
  private path: XZ[] = [];
  private pathGoal: XZ | null = null;
  private repathCd = 0;
  private readonly repathInterval: number;
  private activeStair: { id: string; up: boolean } | null = null;
  private stairPick: { up: boolean; floorY: number; id: string; timer: number; destX: number; destZ: number; destY: number } | null = null;
  private doorWait = 0;
  private doorOpenTimer = 0;
  private doorOpenTargetId: string | null = null;
  private readonly skippedDoors = new Map<string, number>();
  private readonly pushedDoors = new Map<string, number>();
  private stalled = 0;
  private anchor: XZ;
  private openingDoorNow = false;
  private curSpeed = 0;
  private steppedThisFrame = false;
  private settledAt: XZ | null = null;
  private readonly passableSet = new Set<Collider>();
  private passableDirty = true;
  private readonly doorSegPts: XZ[] = [
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 0 },
  ];

  constructor(
    private readonly body: HumanoidBody,
    private readonly ctx: CombatContext,
  ) {
    this.repathInterval = NAV_REPATH_BASE + Math.random() * NAV_REPATH_JITTER;
    this.anchor = { x: body.px, z: body.pz };
  }

  get isOpeningDoor(): boolean {
    return this.openingDoorNow;
  }

  get onStair(): boolean {
    return this.activeStair !== null;
  }

  get speed(): number {
    return this.curSpeed;
  }

  beginFrame(): void {
    if (!this.steppedThisFrame) this.curSpeed = 0;
    this.steppedThisFrame = false;
  }

  reset(): void {
    this.path.length = 0;
    this.pathGoal = null;
    this.repathCd = 0;
    this.activeStair = null;
    this.doorWait = 0;
    this.doorOpenTimer = 0;
    this.doorOpenTargetId = null;
    this.stalled = 0;
    this.anchor = { x: this.body.px, z: this.body.pz };
    this.settledAt = null;
  }

  private stepDistance(dest: Vec3, speed: number, dt: number, opts: SuspectNavOptions): number {
    this.steppedThisFrame = true;
    const sm = opts.smooth;
    if (!sm) {
      this.curSpeed = speed;
      return speed * dt;
    }
    const slow = sm.slowRadius ?? NAV_SMOOTH_SLOW_RADIUS;
    const d = Math.hypot(dest.x - this.body.px, dest.z - this.body.pz);
    const frac = slow > 0 ? Math.max(NAV_SMOOTH_MIN_FRAC, Math.min(1, d / slow)) : 1;
    const want = speed * frac;
    const diff = want - this.curSpeed;
    const lim = (diff >= 0 ? sm.accel ?? NAV_SMOOTH_ACCEL : sm.decel ?? NAV_SMOOTH_DECEL) * dt;
    this.curSpeed = Math.max(0, this.curSpeed + Math.max(-lim, Math.min(lim, diff)));
    return this.curSpeed * dt;
  }

  private getPassable(opts: SuspectNavOptions): ReadonlySet<Collider> | undefined {
    if (!opts.canOpenDoors) return undefined;
    const doors = this.ctx.doors?.doors;
    if (!doors) return undefined;
    if (this.passableDirty) {
      this.passableDirty = false;
      this.passableSet.clear();
      for (const d of doors) {
        if (this.skippedDoors.has(d.id)) continue;
        if (this.ctx.isDoorTrapped?.(d.id)) continue;
        if (!d.locked && d.angle < NAV_DOOR_OPEN_ANGLE) {
          for (const c of d.colliders) this.passableSet.add(c);
        }
      }
    }
    return this.passableSet;
  }

  private pickDoorOnPath(routeDest: XZ): Door | null {
    const doors = this.ctx.doors?.doors;
    if (!doors) return null;
    const pts = this.doorSegPts;
    pts[0]!.x = this.body.px;
    pts[0]!.z = this.body.pz;
    let ptCount = 1;
    if (this.path.length > 0) {
      const limit = Math.min(this.path.length, 3);
      for (let i = 0; i < limit; i++) {
        pts[ptCount]!.x = this.path[i]!.x;
        pts[ptCount]!.z = this.path[i]!.z;
        ptCount++;
      }
    } else {
      pts[1]!.x = routeDest.x;
      pts[1]!.z = routeDest.z;
      ptCount = 2;
    }

    let best: Door | null = null;
    let bestSegDist = 0.85;
    let bestDist = Infinity;
    for (const door of doors) {
      if (this.skippedDoors.has(door.id)) continue;
      if (this.ctx.isDoorTrapped?.(door.id)) continue;
      if (door.locked || door.angle >= NAV_DOOR_OPEN_ANGLE) continue;
      if (Math.abs(door.sillY - this.body.footY) > 0.65) continue;
      const dist = Math.hypot(this.body.px - door.centerX, this.body.pz - door.centerZ);
      if (dist >= 1.35) continue;
      let segDist = Infinity;
      for (let i = 0; i < ptCount - 1; i++) {
        const d = distToSegment(door.centerX, door.centerZ, pts[i]!, pts[i + 1]!);
        if (d < segDist) segDist = d;
      }
      if (segDist > bestSegDist) continue;
      if (segDist < bestSegDist - 0.05 || (Math.abs(segDist - bestSegDist) <= 0.05 && dist < bestDist)) {
        best = door;
        bestSegDist = segDist;
        bestDist = dist;
      }
    }
    return best;
  }

  private pushBlockingDoor(): boolean {
    const doors = this.ctx.doors?.doors;
    if (!doors) return false;
    const body = this.body;
    const reach2 = (BODY_RADIUS + NAV_DOOR_PUSH_REACH) ** 2;
    for (const door of doors) {
      if (door.locked || door.isMoving || door.angle < NAV_DOOR_OPEN_ANGLE) continue;
      if (this.ctx.isDoorTrapped?.(door.id)) continue;
      if (this.pushedDoors.has(door.id)) continue;
      if (Math.abs(door.sillY - body.footY) > 0.65) continue;
      if (Math.hypot(body.px - door.centerX, body.pz - door.centerZ) < NAV_DOOR_PUSH_DOORWAY_CLEAR) continue;
      let near = false;
      for (const c of door.colliders) {
        const a = c.aabb;
        const dx = body.px - Math.max(a.min.x, Math.min(body.px, a.max.x));
        const dz = body.pz - Math.max(a.min.z, Math.min(body.pz, a.max.z));
        if (dx * dx + dz * dz <= reach2) {
          near = true;
          break;
        }
      }
      if (!near) continue;
      this.openingDoorNow = true;
      let moved = false;
      try {
        moved = door.command(0, false, body.px, body.pz);
      } finally {
        this.openingDoorNow = false;
      }
      if (!moved) continue;
      this.pushedDoors.set(door.id, NAV_DOOR_PUSH_COOLDOWN);
      return true;
    }
    return false;
  }

  private chooseStair(
    up: boolean,
    dt: number,
    opts: SuspectNavOptions,
    dest: Vec3,
  ): StairMark | null {
    const stairs = this.ctx.stairs;
    const bounds = this.ctx.bounds;
    if (!stairs || stairs.length === 0 || !bounds) return null;
    const cache = this.stairPick;
    if (cache) cache.timer -= dt;
    if (
      cache &&
      cache.up === up &&
      cache.timer > 0 &&
      Math.abs(cache.floorY - this.body.footY) <= STAIR_FLOOR_MATCH &&
      Math.abs(cache.destY - dest.y) <= STAIR_FLOOR_MATCH &&
      Math.hypot(cache.destX - dest.x, cache.destZ - dest.z) <= NAV_STAIR_PICK_DEST_SLACK
    ) {
      const hit = stairs.find((m) => m.id === cache.id);
      if (hit) return hit;
    }
    const choice = pickBestStair(
      stairs,
      { x: this.body.px, z: this.body.pz, footY: this.body.footY },
      up,
      this.ctx.colliders,
      bounds,
      BODY_RADIUS,
      this.getPassable(opts),
      dest,
    );
    if (!choice) return null;
    this.stairPick = {
      up,
      floorY: this.body.footY,
      id: choice.stair.id,
      timer: NAV_STAIR_PICK_INTERVAL,
      destX: dest.x,
      destZ: dest.z,
      destY: dest.y,
    };
    return choice.stair;
  }

  step(dest: Vec3, speed: number, dt: number, opts: SuspectNavOptions): NavStepResult {
    const body = this.body;
    const arriveDist = opts.arriveDist ?? 0.55;
    this.steppedThisFrame = true;
    this.passableDirty = true;
    this.repathCd = Math.max(0, this.repathCd - dt);
    this.doorWait = Math.max(0, this.doorWait - dt);
    for (const [doorId, left] of this.skippedDoors) {
      if (left - dt <= 0) this.skippedDoors.delete(doorId);
      else this.skippedDoors.set(doorId, left - dt);
    }
    for (const [doorId, left] of this.pushedDoors) {
      if (left - dt <= 0) this.pushedDoors.delete(doorId);
      else this.pushedDoors.set(doorId, left - dt);
    }

    const sameFloor = Math.abs(dest.y - body.footY) <= 0.75;
    const distToDest = Math.hypot(dest.x - body.px, dest.z - body.pz);
    if (opts.restartDist !== undefined) {
      const s = this.settledAt;
      if (s && Math.hypot(s.x - dest.x, s.z - dest.z) > 0.35) this.settledAt = null;
      if (sameFloor && this.settledAt && distToDest <= arriveDist + opts.restartDist) {
        this.steppedThisFrame = true;
        this.curSpeed = 0;
        return 'arrived';
      }
      this.settledAt = null;
    }
    if (sameFloor && distToDest <= arriveDist) {
      if (opts.restartDist !== undefined) this.settledAt = { x: dest.x, z: dest.z };
      this.curSpeed = 0;
      return 'arrived';
    }

    if (Math.hypot(body.px - this.anchor.x, body.pz - this.anchor.z) >= 0.1) {
      this.anchor = { x: body.px, z: body.pz };
      this.stalled = 0;
    } else {
      this.stalled += dt;
      if (this.stalled >= NAV_STUCK_ABORT) {
        this.activeStair = null;
        this.stairPick = null;
        this.path.length = 0;
        this.pathGoal = null;
        resolveOverlap(body, this.ctx.colliders, BODY_RADIUS);
        this.stalled = 0;
        return 'blocked';
      }
      if (
        opts.canOpenDoors &&
        this.stalled >= NAV_DOOR_PUSH_SEC &&
        this.pathGoal !== null &&
        this.path.length === 0 &&
        Math.hypot(this.pathGoal.x - body.px, this.pathGoal.z - body.pz) > NAV_DOOR_PUSH_MIN_GOAL_DIST &&
        this.pushBlockingDoor()
      ) {
        this.path.length = 0;
        this.pathGoal = null;
        this.stalled = 0;
        this.anchor = { x: body.px, z: body.pz };
      }
      if (this.stalled >= NAV_STUCK_RESET && this.path.length > 0) {
        resolveOverlap(body, this.ctx.colliders, BODY_RADIUS);
        this.path.length = 0;
        this.pathGoal = null;
        this.stairPick = null;
      }
    }

    let routeDest: XZ = { x: dest.x, z: dest.z };
    let onStairRun = false;

    let forcedStair: { stair: StairMark; up: boolean } | null = null;
    const allStairs = this.ctx.stairs;
    if (allStairs && allStairs.length > 0) {
      const plan = stairRunPlan({
        stairs: allStairs,
        active: this.activeStair,
        px: body.px,
        pz: body.pz,
        footY: body.footY,
        stalled: this.stalled,
        stallResetSec: NAV_STAIR_STALL_RESET,
        exitRadius: NAV_STAIR_EXIT_RADIUS,
        arriveTol: arriveDist,
        dest: { x: dest.x, z: dest.z, y: dest.y },
      });
      if (plan.kind === 'arrived') {
        this.activeStair = null;
        this.stalled = 0;
        this.anchor = { x: body.px, z: body.pz };
        this.curSpeed = 0;
        return 'arrived';
      }
      if (plan.kind === 'exit') {
        this.activeStair = null;
      } else if (plan.kind === 'giveup') {
        this.activeStair = null;
      } else if (plan.kind === 'run' && plan.stair) {
        this.activeStair = { id: plan.stair.id, up: plan.up ?? true };
        onStairRun = true;
        routeDest = plan.target ?? routeDest;
      } else if (plan.kind === 'enter' && plan.stair && opts.canUseStairs) {
        forcedStair = { stair: plan.stair, up: plan.up ?? true };
      }
    }

    if (!onStairRun && (forcedStair || !sameFloor)) {
      if (!opts.canUseStairs || !this.ctx.stairs || this.ctx.stairs.length === 0) {
        return 'blocked';
      }
      const up = forcedStair ? forcedStair.up : dest.y > body.footY;
      const stair = forcedStair?.stair ?? this.chooseStair(up, dt, opts, dest);
      if (!stair) return 'blocked';
      const entry = stairEntry(stair, up);
      const onFlight =
        (up ? body.footY > stair.baseY + 0.35 : body.footY < stair.topY - 0.35) &&
        distToSegment(body.px, body.pz, stair.approachLow, stair.approachHigh) <= 1.0;
      const entryClear =
        Math.hypot(body.px - entry.x, body.pz - entry.z) <= NAV_STAIR_ARRIVE &&
        pathSegmentClear(
          this.ctx.colliders,
          { x: body.px, z: body.pz },
          entry,
          BODY_RADIUS,
          body.footY,
          this.getPassable(opts),
        );
      if (entryClear || onFlight) {
        this.activeStair = { id: stair.id, up };
        this.stairPick = null;
        onStairRun = true;
        routeDest = stairRunTarget(stair, up, body.px, body.pz);
      } else {
        routeDest = entry;
      }
    }

    if (onStairRun) {
      if (opts.faceTravel) body.faceToward(routeDest.x, routeDest.z, Math.PI * 1.8 * dt);
      stepToward(body, this.ctx.colliders, routeDest.x, routeDest.z, this.stepDistance(dest, speed, dt, opts), BODY_RADIUS);
      return 'moving';
    }

    if (this.ctx.bounds) {
      const goalShifted =
        !this.pathGoal || Math.hypot(this.pathGoal.x - routeDest.x, this.pathGoal.z - routeDest.z) > 0.45;
      if (!this.pathGoal || (this.repathCd <= 0 && (goalShifted || this.path.length === 0))) {
        this.path = squadRoute(
          { x: body.px, z: body.pz },
          routeDest,
          body.footY,
          this.ctx.colliders,
          this.ctx.bounds,
          BODY_RADIUS,
          this.getPassable(opts),
          { solidStairs: true },
        );
        this.pathGoal = { x: routeDest.x, z: routeDest.z };
        this.repathCd = this.repathInterval;
      }
    }

    if (opts.canOpenDoors && this.ctx.doors) {
      const door = this.pickDoorOnPath(routeDest);
      if (door) {
        if (!door.isMoving) {
          this.openingDoorNow = true;
          try {
            door.command(door.maxAngle, false, body.px, body.pz);
          } finally {
            this.openingDoorNow = false;
          }
        }
        if (this.doorOpenTargetId === door.id) {
          this.doorOpenTimer += dt;
        } else {
          this.doorOpenTargetId = door.id;
          this.doorOpenTimer = dt;
        }
        if (this.doorOpenTimer >= NAV_DOOR_OPEN_TIMEOUT) {
          this.skippedDoors.set(door.id, NAV_SKIPPED_DOOR_TTL);
          this.doorOpenTargetId = null;
          this.doorOpenTimer = 0;
          this.doorWait = 0;
          this.pathGoal = null;
          this.path.length = 0;
        } else {
          this.doorWait = 0.15;
          return 'moving';
        }
      } else if (this.doorOpenTargetId !== null) {
        this.doorOpenTargetId = null;
        this.doorOpenTimer = 0;
        this.doorWait = 0;
      }
    }

    if (this.doorWait > 0) return 'moving';

    const next = this.path[0] ?? routeDest;
    const dNext = Math.hypot(next.x - body.px, next.z - body.pz);
    if (dNext < 0.1) {
      if (this.path.length > 0) this.path.shift();
      return 'moving';
    }

    if (opts.faceTravel) {
      body.faceToward(next.x, next.z, Math.PI * 2 * dt);
    }
    const moved = stepToward(body, this.ctx.colliders, next.x, next.z, this.stepDistance(dest, speed, dt, opts), BODY_RADIUS);
    const remaining = Math.hypot(next.x - body.px, next.z - body.pz);
    if (remaining < 0.16 && this.path.length > 0) {
      this.path.shift();
    } else if (!moved && this.stalled > 0.7) {
      this.path.length = 0;
      this.pathGoal = null;
    }
    return 'moving';
  }
}

export interface EngageOptions {
  /** true なら enter() 時に遮蔽へ退避せず、視認・射程内ならまず数発撃ち込んでから遮蔽を取る（容疑者モード SWAT 用） */
  immediateFireOnEnter?: boolean;
  /** immediateFireOnEnter で遮蔽へ移る前に撃つ発数（既定: 3） */
  immediateFireShots?: number;
  /** true を返すときは onHit() で beginRetreat() せず現在のフェーズ/前進を維持する */
  skipRetreatOnHit?: () => boolean;
  /** 照準の収束（撃ち始めは横に散り、徐々に締まる） */
  aimSettle?: AimSettleParams;
}

/** ENGAGE 中の行動: 遮蔽物へ退避 → 待機/リロード → ピーク位置へ → 発砲 → 退避 …を基本とし、視認喪失時は追撃・回り込み再配置を行う。 */
export class EngageBehavior {
  private phase: Phase = 'cover';
  private ammo: number;
  private timer = 0;
  private shots = 0;
  private fireCd = 0;
  private flinch = 0;
  private moveTime = 0;
  private lostSightSec = 0;
  private seenStreakSec = 0;
  private sinceHitRetreat = Infinity;
  private repositionGoal: Vec3 | null = null;
  private repositionTimer = 0;
  private burstLimit: number | null = null;
  private spot: CoverSpot | null = null;
  private peekTarget: XZ | null = null;
  /** 最後に見えた相手の狙う高さ（相手の足元から）。見えるまでは立った相手の胸 */
  private aimRise = FALLBACK_PLAYER_EYE_Y - PLAYER_BODY_DROP;
  /** このピークで、自分の盾を避けて横へ出たか */
  private steppedOut = false;
  private preAimShots = 0;
  private preAimSpreadMul = 1;
  private surpriseDelaySec = 0;
  private surpriseSpreadMul = 1;
  private surpriseShots = 0;
  private spreadBurstLeft = 0;
  private readonly settle: AimSettleParams | null;
  private settleTargetId: string | null = null;
  private settleElapsed = 0;
  private settleUnseen = 0;
  private preAimPending = false;
  private readonly ray = new GFX.Ray();
  private readonly tmpBox = new GFX.Box3();
  private readonly tmpHit = new GFX.Vector3();
  private readonly shotOrigin = new GFX.Vector3();
  private readonly shotDir = new GFX.Vector3();
  private readonly localRay = new GFX.Vector3();
  private readonly aimRight = new GFX.Vector3();
  private readonly aimUp = new GFX.Vector3();
  private readonly aimUpAxis = new GFX.Vector3(0, 1, 0);

  constructor(
    private readonly p: CombatParams,
    private readonly id: string,
    private readonly body: HumanoidBody,
    private readonly bus: GameEventBus,
    private readonly ctx: CombatContext,
    private readonly hasWarned: () => boolean,
    private readonly mobility: MobilityParams | null = null,
    private readonly nav: SuspectNavigator | null = null,
    private readonly opts: EngageOptions = {},
  ) {
    this.ammo = p.magazineSize;
    this.settle = opts.aimSettle ?? null;
  }

  tickAim(dt: number, visibleTargetId: string | null): void {
    const s = this.settle;
    if (!s || this.settleTargetId === null) return;
    if (visibleTargetId === this.settleTargetId) this.settleUnseen = 0;
    else this.settleUnseen += dt;
    if (this.settleUnseen >= s.resetSec) {
      this.settleTargetId = null;
      return;
    }
    this.settleElapsed += dt;
  }

  get label(): string {
    return this.flinch > 0 ? 'flinch' : this.phase;
  }

  get ammoLeft(): number {
    return this.ammo;
  }

  armPreAim(shots: number, spreadMul: number): void {
    this.preAimShots = Math.max(1, Math.floor(shots));
    this.preAimSpreadMul = spreadMul;
  }

  armSurprise(delaySec: number, spreadMul: number, shots: number): void {
    this.preAimShots = 0;
    this.preAimSpreadMul = 1;
    this.surpriseDelaySec = Math.max(0, delaySec);
    this.surpriseSpreadMul = spreadMul;
    this.surpriseShots = Math.max(0, Math.floor(shots));
  }

  enter(known: Vec3 | null): void {
    const preAimShots = this.preAimShots;
    const preAimMul = this.preAimSpreadMul;
    const surpriseDelay = this.surpriseDelaySec;
    const surpriseMul = this.surpriseSpreadMul;
    const surpriseShots = this.surpriseShots;
    this.surpriseDelaySec = 0;
    this.surpriseSpreadMul = 1;
    this.surpriseShots = 0;
    this.preAimShots = 0;
    this.preAimSpreadMul = 1;
    this.spreadBurstLeft = 0;
    this.lostSightSec = 0;
    this.repositionGoal = null;
    this.repositionTimer = 0;
    this.burstLimit = null;
    this.steppedOut = false;
    this.nav?.reset();
    if ((this.opts.immediateFireOnEnter || preAimShots > 0) && known && this.ammo > 0 && this.inRange(known)) {
      const selfPos = { x: this.body.px, z: this.body.pz };
      const chestY = this.body.footY + STAND_CHEST;
      const visible =
        this.seesFrom(selfPos, known, chestY) ||
        hasLineOfSight(
          this.ctx.colliders,
          { x: known.x, y: known.y + CROUCH_CHEST, z: known.z },
          { x: this.body.px, y: chestY, z: this.body.pz },
        );
      if (visible) {
        this.spot = null;
        this.peekTarget = null;
        this.body.setPose('stand');
        this.body.faceToward(known.x, known.z);
        this.phase = 'peek';
        const want = Math.max(1, preAimShots > 0 ? preAimShots : (this.opts.immediateFireShots ?? 3));
        this.burstLimit = Math.min(want, Math.max(this.p.shotsPerPeek, preAimShots));
        if (preAimShots > 0) {
          this.spreadBurstLeft = this.burstLimit;
          this.preAimPending = true;
          this.preAimSpreadMul = preAimMul;
        }
        this.timer = Math.min(this.p.peekSecMax, this.p.fireInterval * (this.burstLimit + 1));
        this.shots = 0;
        this.fireCd = 0;
        if (preAimShots <= 0 && (surpriseDelay > 0 || surpriseShots > 0)) {
          this.fireCd = surpriseDelay;
          this.timer += surpriseDelay;
          this.spreadBurstLeft = surpriseShots;
          this.preAimSpreadMul = surpriseMul;
        }
        this.stepOut(this.aimAtKnown(known));
        return;
      }
    }
    this.beginRetreat(known);
  }

  exit(): void {
    this.body.setFlash(false);
    this.body.setPose('stand');
    this.flinch = 0;
    this.lostSightSec = 0;
    this.repositionGoal = null;
    this.repositionTimer = 0;
    this.burstLimit = null;
    this.preAimPending = false;
    this.nav?.reset();
  }

  onHit(known: Vec3 | null): void {
    this.flinch = this.p.flinchSec;
    if (this.flinch > 0) this.body.setFlash(true);
    this.lostSightSec = 0;
    if (this.opts.skipRetreatOnHit?.()) {
      return;
    }
    if ((this.phase === 'toCover' || this.phase === 'cover') && this.sinceHitRetreat < HIT_RETREAT_HOLD_SEC) {
      return;
    }
    this.sinceHitRetreat = 0;
    this.burstLimit = null;
    this.repositionGoal = null;
    this.nav?.reset();
    this.beginRetreat(known);
  }

  update(dt: number, known: Vec3 | null, sees: boolean, threat: CombatThreat | null = null): void {
    this.sinceHitRetreat += dt;
    this.seenStreakSec = sees ? this.seenStreakSec + dt : 0;
    if (threat && known) this.aimRise = threat.point.y - known.y;
    if (this.flinch > 0) {
      this.flinch -= dt;
      if (this.flinch <= 0) this.body.setFlash(false);
      return;
    }

    if (sees) {
      this.lostSightSec = 0;
      if ((this.phase === 'advance' || this.phase === 'flank') && this.seenStreakSec >= RESIGHT_CONFIRM_SEC) {
        this.repositionGoal = null;
        this.burstLimit = null;
        this.nav?.reset();
        if (this.ammo > 0 && this.inRange(known)) {
          this.phase = 'peek';
          this.timer = this.p.peekSecMax;
          this.shots = 0;
          this.fireCd = this.p.fireInterval * FIRE_DELAY_FACTOR;
        } else {
          this.beginRetreat(known);
        }
      }
    } else {
      this.lostSightSec += dt;
    }

    if (
      !sees &&
      known &&
      this.mobility &&
      this.nav &&
      this.ammo > 0 &&
      this.lostSightSec >= this.mobility.repositionAfterLostSec &&
      (this.phase === 'cover' || this.phase === 'peek' || this.phase === 'toPeek')
    ) {
      this.beginReposition(known);
    }

    if (known && this.phase !== 'advance' && this.phase !== 'flank') {
      this.body.faceToward(known.x, known.z);
    }

    switch (this.phase) {
      case 'toCover':
        if (this.moveTo(this.spot?.hide ?? null, dt)) this.arriveCover();
        break;
      case 'cover':
        this.timer -= dt;
        if (this.ammo <= 0) {
          this.phase = 'reload';
          this.timer = this.p.reloadSec;
        } else if (this.timer <= 0) {
          this.beginPeek(known);
        }
        break;
      case 'reload':
        this.timer -= dt;
        if (this.timer <= 0) {
          this.ammo = this.p.magazineSize;
          this.phase = 'cover';
          this.timer = 0.2;
        }
        break;
      case 'toPeek':
        if (this.moveTo(this.peekTarget, dt)) {
          this.phase = 'peek';
          this.timer = this.p.peekSecMax;
          this.shots = 0;
          this.fireCd = this.p.fireInterval * FIRE_DELAY_FACTOR;
        }
        break;
      case 'peek': {
        this.timer -= dt;
        this.fireCd -= dt;
        if (this.burstLimit !== null && !sees) {
          this.burstLimit = null;
          this.beginRetreat(known);
          break;
        }
        if (sees && this.fireCd <= 0 && this.ammo > 0 && this.inRange(known)) {
          if (threat && this.stepOut(threat.point)) break;
          this.fire(threat, known);
        }
        const maxShots = this.burstLimit ?? this.p.shotsPerPeek;
        if (this.shots >= maxShots || this.ammo <= 0 || this.timer <= 0) {
          this.burstLimit = null;
          this.beginRetreat(known);
        }
        break;
      }
      case 'advance':
      case 'flank':
        this.updateReposition(dt, known);
        break;
    }
  }

  private beginReposition(known: Vec3): void {
    const mob = this.mobility;
    if (!mob || !this.nav) return;
    this.nav.reset();
    this.body.setPose('stand');
    this.repositionTimer = 0;

    if (Math.random() < mob.flankChance) {
      const flankPt = this.findFlankTarget(known, mob);
      if (flankPt) {
        this.phase = 'flank';
        this.repositionGoal = flankPt;
        return;
      }
    }
    this.phase = 'advance';
    this.repositionGoal = { x: known.x, y: known.y, z: known.z };
  }

  private updateReposition(dt: number, known: Vec3 | null): void {
    if (!this.repositionGoal || !this.nav || !this.mobility) {
      this.lostSightSec = 0;
      this.beginRetreat(known);
      return;
    }
    this.repositionTimer += dt;
    if (
      this.phase === 'advance' &&
      known &&
      (Math.hypot(known.x - this.repositionGoal.x, known.z - this.repositionGoal.z) > 1.0 ||
        Math.abs(known.y - this.repositionGoal.y) > 0.75)
    ) {
      this.repositionGoal = { x: known.x, y: known.y, z: known.z };
    }
    const res = this.nav.step(this.repositionGoal, this.p.moveSpeed, dt, {
      canOpenDoors: this.mobility.canOpenDoors,
      canUseStairs: this.mobility.canUseStairs,
      faceTravel: true,
      arriveDist: this.phase === 'advance' ? 2.2 : 1.0,
    });
    if (res !== 'moving' || this.repositionTimer >= 10) {
      this.repositionGoal = null;
      this.lostSightSec = 0;
      this.nav.reset();
      this.beginRetreat(known);
    }
  }

  private findFlankTarget(known: Vec3, mob: MobilityParams): Vec3 | null {
    const px = this.body.px;
    const pz = this.body.pz;
    const fy = this.body.footY;
    const dx = known.x - px;
    const dz = known.z - pz;
    const baseDist = Math.hypot(dx, dz);
    const baseAng = Math.atan2(dz, dx);

    const candidates: Vec3[] = [];
    if (this.ctx.rooms) {
      for (const r of this.ctx.rooms) {
        if (r.outdoor) continue;
        const rfy = r.floorY ?? 0;
        const sameCurFloor = Math.abs(rfy - fy) <= 0.65;
        const sameKnownFloor = Math.abs(rfy - known.y) <= 0.65;
        if (!sameCurFloor && !(mob.canUseStairs && sameKnownFloor)) continue;
        const inCurRoom =
          sameCurFloor && Math.abs(px - r.x) <= r.width / 2 && Math.abs(pz - r.z) <= r.depth / 2;
        if (inCurRoom) continue;
        const distFromSelf = Math.hypot(r.x - px, r.z - pz);
        const distFromKnown = Math.hypot(r.x - known.x, r.z - known.z);
        if (distFromSelf < 2.2 || distFromSelf > 14 || distFromKnown > 14) continue;
        if (!blockedAtFiltered(this.ctx.colliders, r.x, r.z, BODY_RADIUS, rfy)) {
          candidates.push({ x: r.x, y: rfy, z: r.z });
        }
      }
    }

    const sideSign = Math.random() < 0.5 ? 1 : -1;
    for (const s of [sideSign, -sideSign]) {
      for (const deg of [75, 105, 55]) {
        const ang = baseAng + s * deg * (Math.PI / 180);
        for (const dist of [Math.min(6.5, Math.max(3.2, baseDist * 0.75)), 4.0]) {
          const cx = px + Math.cos(ang) * dist;
          const cz = pz + Math.sin(ang) * dist;
          if (!blockedAtFiltered(this.ctx.colliders, cx, cz, BODY_RADIUS, fy)) {
            candidates.push({ x: cx, y: fy, z: cz });
          }
        }
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const da = Math.abs(Math.hypot(a.x - known.x, a.z - known.z) - 5.5);
      const db = Math.abs(Math.hypot(b.x - known.x, b.z - known.z) - 5.5);
      return da - db;
    });
    return candidates[0] ?? null;
  }

  private inRange(known: Vec3 | null): boolean {
    if (!known) return false;
    return Math.hypot(known.x - this.body.px, known.z - this.body.pz) <= this.p.engageRange;
  }

  fireAt(threat: CombatThreat | null, known: Vec3 | null): void {
    this.fire(threat, known);
  }

  private fire(threat: CombatThreat | null, known: Vec3 | null): void {
    this.ammo--;
    this.shots++;
    this.fireCd = this.p.fireInterval;
    this.body.showMuzzleFlash(MUZZLE_SEC);
    const pos = { x: this.body.px, y: this.body.footY + STAND_CHEST, z: this.body.pz };
    this.bus.emit('suspectFired', { id: this.id, pos, warned: this.hasWarned() });
    this.bus.emit('shotFired', { shooter: this.id, pos });
    this.bus.emit('noise', { pos, radius: this.p.gunshotNoiseRadius, kind: 'gunshot', source: 'suspect' });

    const aimTarget = threat?.point ?? (known ? { x: known.x, y: known.y + STAND_CHEST, z: known.z } : null);
    if (!aimTarget || this.p.shotDamage <= 0) return;

    this.shotOrigin.set(pos.x, pos.y, pos.z);
    this.shotDir.set(aimTarget.x - pos.x, aimTarget.y - pos.y, aimTarget.z - pos.z);
    if (this.shotDir.lengthSq() < 1e-6) return;
    this.shotDir.normalize();

    const spreadMul = this.spreadBurstLeft > 0 ? this.preAimSpreadMul : 1;
    if (this.spreadBurstLeft > 0) this.spreadBurstLeft--;
    const spreadRad = this.p.baseSpreadDeg * spreadMul * (Math.PI / 180);
    const angle = Math.acos(1 - Math.random() * (1 - Math.cos(spreadRad)));
    const around = Math.random() * Math.PI * 2;
    const [mulH, mulV] = this.aimMuls(threat);
    if (Math.abs(this.shotDir.y) > 0.99) this.aimRight.set(1, 0, 0);
    else this.aimRight.crossVectors(this.shotDir, this.aimUpAxis).normalize();
    this.aimUp.crossVectors(this.aimRight, this.shotDir);
    const t = Math.tan(angle);
    this.localRay
      .copy(this.shotDir)
      .addScaledVector(this.aimRight, t * Math.cos(around) * mulH)
      .addScaledVector(this.aimUp, t * Math.sin(around) * mulV)
      .normalize();

    this.ray.set(this.shotOrigin, this.localRay);
    let bestT = raycastColliders(this.ctx.colliders, this.shotOrigin, this.localRay, this.p.engageRange);
    let hitKind: 'wall' | 'player' | 'ally' = 'wall';
    let hitAllyId = '';

    if (!this.ctx.ignorePlayer && this.ctx.player.alive !== false && this.ctx.player.getBodyBounds) {
      const d = this.rayDist(this.ctx.player.getBodyBounds());
      if (d !== null && d < bestT) {
        bestT = d;
        hitKind = 'player';
      }
    }

    if (this.ctx.allies) {
      const allies = this.ctx.allies();
      for (let i = 0; i < allies.length; i++) {
        const a = allies[i]!;
        const d = this.rayDist(a.getAABB());
        if (d !== null && d < bestT) {
          if (a.shieldBlocks) {
            this.ray.at(d, this.tmpHit);
            if (a.shieldBlocks(pos, this.tmpHit)) {
              bestT = d;
              hitKind = 'wall';
              hitAllyId = '';
              continue;
            }
          }
          bestT = d;
          hitKind = 'ally';
          hitAllyId = a.id;
        }
      }
    }

    if (hitKind === 'wall' && bestT < this.p.engageRange) {
      this.ray.at(bestT, this.tmpHit);
      this.bus.emit('bulletImpact', { shooter: this.id, pos: { x: this.tmpHit.x, y: this.tmpHit.y, z: this.tmpHit.z }, damage: this.p.shotDamage });
    }
    if (hitKind === 'player') {
      this.ray.at(bestT, this.tmpHit);
      this.ctx.playerDamage?.(this.p.shotDamage, pos, this.id, this.tmpHit.y);
    } else if (hitKind === 'ally' && hitAllyId) {
      this.ray.at(bestT, this.tmpHit);
      this.bus.emit('entityHit', {
        targetId: hitAllyId,
        shooter: this.id,
        damage: this.p.shotDamage,
        pos: { x: this.tmpHit.x, y: this.tmpHit.y, z: this.tmpHit.z },
        weaponId: 'suspect_rifle',
      });
    }
  }

  private aimMuls(threat: CombatThreat | null): [number, number] {
    const s = this.settle;
    if (!s || !threat || !threat.isPlayer) return [1, 1];
    if (threat.id !== this.settleTargetId) {
      this.settleTargetId = threat.id;
      this.settleUnseen = 0;
      this.settleElapsed = this.preAimPending ? s.settleSec : 0;
      this.preAimPending = false;
    } else if (this.preAimPending) {
      this.settleElapsed = Math.max(this.settleElapsed, s.settleSec);
      this.preAimPending = false;
    }
    const mulH = 1 + (s.startMul - 1) * Math.max(0, 1 - this.settleElapsed / s.settleSec);
    return [mulH, 1 + (mulH - 1) * s.verticalShare];
  }

  private rayDist(a: AABB): number | null {
    this.tmpBox.min.set(a.min.x, a.min.y, a.min.z);
    this.tmpBox.max.set(a.max.x, a.max.y, a.max.z);
    const hit = this.ray.intersectBox(this.tmpBox, this.tmpHit);
    return hit ? this.tmpHit.distanceTo(this.ray.origin) : null;
  }

  private beginRetreat(known: Vec3 | null): void {
    this.burstLimit = null;
    this.steppedOut = false;
    this.spot = known ? this.findCover(known) : null;
    this.moveTime = 0;
    if (this.spot) {
      this.phase = 'toCover';
      this.body.setPose('stand');
    } else {
      this.arriveCover();
    }
  }

  private arriveCover(): void {
    this.phase = 'cover';
    this.timer = this.p.coverSecMin + Math.random() * (this.p.coverSecMax - this.p.coverSecMin);
    this.body.setPose(this.spot?.crouch ? 'crouch' : 'stand');
  }

  private beginPeek(known: Vec3 | null): void {
    this.burstLimit = null;
    this.body.setPose('stand');
    this.peekTarget = this.choosePeek(known);
    this.moveTime = 0;
    this.phase = 'toPeek';
  }

  private moveTo(target: XZ | null, dt: number): boolean {
    if (!target) return true;
    this.moveTime += dt;
    if (Math.hypot(target.x - this.body.px, target.z - this.body.pz) <= ARRIVE_DIST) return true;
    const moved = stepToward(this.body, this.ctx.colliders, target.x, target.z, this.p.moveSpeed * dt);
    return !moved || this.moveTime > MAX_MOVE_SEC;
  }

  private choosePeek(known: Vec3 | null): XZ | null {
    if (!this.spot) return null;
    if (!known) return this.spot.hide;
    const aim = this.aimAtKnown(known);
    let seen: XZ | null = null;
    for (const c of this.spot.peek) {
      if (!this.seesFrom(c, known, this.body.footY + STAND_CHEST)) continue;
      // 見えても、弾が自分の盾の上縁に当たる所では撃たない
      if (!this.coverBefore(c, aim)) return c;
      seen ??= c;
    }
    return seen ?? this.spot.hide;
  }

  private aimAtKnown(known: Vec3): Vec3 {
    return { x: known.x, y: known.y + this.aimRise, z: known.z };
  }

  /** at から aim へ撃つと当たってしまう、立てこもりの盾 */
  private coverBefore(at: XZ, aim: Vec3): AABB | null {
    return ownCoverBlocking(this.ctx.colliders, { x: at.x, y: this.body.footY + STAND_CHEST, z: at.z }, aim, this.p.baseSpreadDeg);
  }

  /** 今の位置からの射線が自分の盾に当たるなら、左右の射線が通る側へ出てから撃つ（1 回のピークで 1 度だけ）。 */
  private stepOut(aim: Vec3): boolean {
    if (this.steppedOut) return false;
    const at = { x: this.body.px, z: this.body.pz };
    const cover = this.coverBefore(at, aim);
    if (!cover) return false;
    this.steppedOut = true;
    for (const p of stepOutPoints(cover, at, aim, this.p.coverMargin)) {
      if (blockedAt(this.ctx.colliders, p.x, p.z, BODY_RADIUS, this.body.footY)) continue;
      if (!this.pathClear(at.x, at.z, p.x, p.z) || this.coverBefore(p, aim)) continue;
      if (!hasLineOfSight(this.ctx.colliders, aim, { x: p.x, y: this.body.footY + STAND_CHEST, z: p.z })) continue;
      this.peekTarget = p;
      this.moveTime = 0;
      this.phase = 'toPeek';
      return true;
    }
    return false;
  }

  private playerEyeAt(known: Vec3): { x: number; y: number; z: number } {
    return { x: known.x, y: known.y + FALLBACK_PLAYER_EYE_Y, z: known.z };
  }

  private seesFrom(at: XZ, known: Vec3, chestY: number): boolean {
    return hasLineOfSight(this.ctx.colliders, this.playerEyeAt(known), { x: at.x, y: chestY, z: at.z });
  }

  private findCover(known: Vec3): CoverSpot | null {
    const range = this.p.coverSearchRange;
    if (range <= 0) return null;
    const m = this.p.coverMargin;
    const px = this.body.px;
    const pz = this.body.pz;
    const feetY = this.body.footY;
    const pad = Math.max(2, m + 0.5);
    const near = collidersNear(this.ctx.colliders, px - range - pad, pz - range - pad, px + range + pad, pz + range + pad);
    coverScratch.length = 0;
    for (let i = 0; i < near.length; i++) {
      const c = near[i]!;
      if (c.kind !== 'cover') continue;
      const a = c.aabb;
      if (a.min.y > feetY + 1.2 || a.max.y < feetY + 0.25) continue;
      if (
        a.max.x + m < px - range ||
        a.min.x - m > px + range ||
        a.max.z + m < pz - range ||
        a.min.z - m > pz + range
      ) {
        continue;
      }
      coverScratch.push(c);
    }

    let best: CoverSpot | null = null;
    let bestD = Infinity;
    const candTmp: XZ = { x: 0, z: 0 };
    for (let i = 0; i < coverScratch.length; i++) {
      const a = coverScratch[i]!.aabb;
      const cx = (a.min.x + a.max.x) / 2;
      const cz = (a.min.z + a.max.z) / 2;
      const hx = (a.max.x - a.min.x) / 2;
      const hz = (a.max.z - a.min.z) / 2;
      const crouch = a.max.y - feetY < this.p.crouchCoverMaxHeight;
      const chestY = feetY + (crouch ? CROUCH_CHEST : STAND_CHEST);
      for (let k = 0; k < 8; k++) {
        const xOff = k === 0 || k === 4 || k === 6 ? hx + m : k === 1 || k === 5 || k === 7 ? -(hx + m) : 0;
        const zOff = k === 2 || k === 4 || k === 5 ? hz + m : k === 3 || k === 6 || k === 7 ? -(hz + m) : 0;
        const hxPos = cx + xOff;
        const hzPos = cz + zOff;
        const d = Math.hypot(hxPos - px, hzPos - pz);
        if (d > range || d >= bestD) continue;
        if (blockedAt(this.ctx.colliders, hxPos, hzPos, BODY_RADIUS, feetY)) continue;
        candTmp.x = hxPos;
        candTmp.z = hzPos;
        if (this.seesFrom(candTmp, known, chestY)) continue;
        if (!this.pathClear(px, pz, hxPos, hzPos)) continue;
        bestD = d;
        const hide: XZ = { x: hxPos, z: hzPos };
        best = { hide, crouch, peek: this.peekCandidates(hide, known, hx, hz, m) };
      }
    }
    return best;
  }

  private peekCandidates(hide: XZ, known: XZ, hx: number, hz: number, m: number): XZ[] {
    const dx = known.x - hide.x;
    const dz = known.z - hide.z;
    const l = Math.hypot(dx, dz) || 1;
    const lx = -dz / l;
    const lz = dx / l;
    const ext = Math.abs(lx) * hx + Math.abs(lz) * hz + m;
    const out: XZ[] = [hide];
    for (const s of [1, -1]) {
      const p = { x: hide.x + lx * s * ext, z: hide.z + lz * s * ext };
      if (!blockedAt(this.ctx.colliders, p.x, p.z, BODY_RADIUS, this.body.footY)) out.push(p);
    }
    return out;
  }

  private pathClear(x0: number, z0: number, x1: number, z1: number): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.ceil(d / 0.25));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (blockedAt(this.ctx.colliders, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, BODY_RADIUS, this.body.footY)) return false;
    }
    return true;
  }
}
