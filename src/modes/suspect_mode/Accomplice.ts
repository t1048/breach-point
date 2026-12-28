import type { GameEventBus, NoiseKind, NoiseSource } from '../../core/events';
import { SuspectState } from '../../core/events';
import type { AIProfile, CombatParams, EntityDef, MobilityParams, RoomDef, Vec3 } from '../../core/types';
import type { HitTarget } from '../../weapons/WeaponSystem';
import { hasLineOfSight } from '../../weapons/Flashbang';
import type { AABB } from '../../world/WorldBuilder';
import type { TextureLibrary } from '../../world/Materials';
import { HumanoidBody } from '../../ai/shared/HumanoidBody';
import { Morale } from '../../ai/shared/Morale';
import type { NegotiationSuspect } from '../../ai/shared/NegotiationContracts';
import { StateMachine } from '../../ai/shared/StateMachine';
import { SiegePost } from '../../ai/shared/SiegePost';
import { StandoffShy, type StandoffView } from '../../ai/shared/Standoff';
import { blockedAtFiltered, resolveFloorY, stepToward, type XZ } from '../../ai/shared/SquadRoute';
import type { AiFatigueEffects } from '../../rules/siegeFatigue';
import {
  EngageBehavior,
  SuspectNavigator,
  findAlertCover,
  findNearestVisibleThreat,
  type CombatContext,
  type CombatThreat,
} from './SuspectModeCombat';

const ACCOMPLICE_COLOR = 0x937969;
const ARRESTED_COLOR = 0x3060b0;
/** 解放された味方の復帰時士気: 降伏しきい値 + この値（ほぼ折れる寸前で戦線に戻る） */
const FREED_MORALE_MARGIN = 6;
/** 鼓舞(Space)で投降状態から復帰した味方の士気: 降伏しきい値 + この値 */
const RALLY_MORALE_MARGIN = 12;
const DEFAULT_HP = 100;
const MAX_DT = 0.05;
const NOISE_RETARGET_DIST = 3;
const NOISE_DECISION_HOLD_SEC = 4;

const GAS_BUILD_PER_SEC = 55;
const GAS_DECAY_PER_SEC = 18;
const GAS_MAX_SPREAD_PENALTY = 7.5;
const GAS_MAX_SLOWDOWN = 0.42;
const GAS_COUGH_THRESHOLD = 0.3;
const GAS_COUGH_NOISE_RADIUS = 16;
const GAS_MORALE_DRAIN_PER_SEC = 14;
const GAS_FLUSH_THRESHOLD = 0.2;

/** 味方容疑者位置における CS 催涙ガスサンプル */
export interface GasSample {
  /** 現在位置のガス濃度 (0..1) */
  density: number;
  /** ガス雲中心または高濃度方向の推定座標（あぶり出し退避用、不明時は null） */
  origin: Vec3 | null;
}

type AccompliceState = Exclude<SuspectState, SuspectState.HOSTAGE_SHIELD | SuspectState.NEGOTIATION>;

/**
 * 容疑者モードの味方容疑者 NPC（プレイヤーと共闘し、SWAT と交戦する）。
 * BARRICADED / ALERT / CONFRONTATION / HESITATE / SURRENDER / ENGAGE / ARRESTED / DOWN の FSM を持つ。
 */
export class Accomplice implements HitTarget, NegotiationSuspect {
  readonly id: string;
  readonly body: HumanoidBody;
  readonly morale: Morale;
  private readonly fsm: StateMachine<AccompliceState>;
  private readonly engage: EngageBehavior | null;
  private readonly combat: CombatParams | null;
  private readonly mobility: MobilityParams | null;
  private readonly nav: SuspectNavigator | null;
  hp: number;
  warned = false;
  warnCount = 0;
  private known: Vec3 | null = null;
  private sees = false;
  private visibleThreat: CombatThreat | null = null;
  private alertTimer = 0;
  private heardAt: Vec3 | null = null;
  private alertCover: XZ | null = null;
  private alertMoveTarget: Vec3 | null = null;
  private alertMoveMode: 'investigate' | 'reinforce' | null = null;
  private alertMoveElapsed = 0;
  private sinceNoiseDecision = Infinity;
  private patrolTimer = 0;
  private patrolTarget: Vec3 | null = null;
  private patrolElapsed = 0;
  /** 膠着中に窓越しに SWAT を見た: 撃たずに窓から身を引く */
  private readonly standoffShy = new StandoffShy();
  /** 立てこもりの盾の裏の持ち場（無い仲間は null） */
  private readonly post: SiegePost | null;
  private readonly standoffSelfTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private prevMorale: number;
  private hesitateRetreated = 0;
  private unwatchedSurrenderSec = 0;
  private fakeSurrenderChecked = false;
  private blindLeft = 0;
  private warningLeft = 0;
  private readonly baseMoveSpeed: number;
  private baseSpreadDeg: number;
  private fatigueSpreadMul = 1;
  private fatigueReactionAddSecValue = 0;
  private fatigueMoraleApplied = false;
  private gasLevel = 0;
  private gasCoughCd = 0;
  private gasFlushTarget: Vec3 | null = null;
  private gasFlushElapsed = 0;
  private ammoSupplies = 0;

  constructor(
    def: EntityDef,
    readonly profile: AIProfile,
    private readonly bus: GameEventBus,
    private readonly ctx: CombatContext | null = null,
    textures?: TextureLibrary,
    private readonly warningCooldown = 2,
  ) {
    this.id = def.id;
    this.morale = new Morale(profile);
    this.prevMorale = this.morale.value;
    this.hp = def.hp ?? DEFAULT_HP;
    this.body = new HumanoidBody(def.x, def.z, def.yaw ?? 0, ACCOMPLICE_COLOR, true, {
      role: 'suspect',
      footY: def.y ?? 0,
      textures,
    });
    this.combat = profile.combat ? { ...profile.combat } : null;
    this.baseMoveSpeed = this.combat?.moveSpeed ?? 0;
    this.baseSpreadDeg = this.combat?.baseSpreadDeg ?? 0;
    this.mobility = profile.mobility ?? null;
    this.nav = ctx ? new SuspectNavigator(this.body, ctx) : null;
    if (this.mobility) {
      this.patrolTimer = this.nextPatrolInterval();
    }
    this.engage =
      this.combat && ctx
        ? new EngageBehavior(this.combat, this.id, this.body, bus, ctx, () => this.warned, this.mobility, this.nav, {
            aimSettle: this.combat.aimSettle,
          })
        : null;
    // StateMachine は作るときに最初の enter を呼ぶので、先に代入する
    this.post = def.post ? new SiegePost({ x: def.x, z: def.z }, def.post) : null;
    this.fsm = new StateMachine<AccompliceState>(
      {
        [SuspectState.BARRICADED]: {
          enter: () => {
            this.patrolTarget = null;
            this.patrolElapsed = 0;
            this.nav?.reset();
            if (this.blindLeft <= 0) this.body.setPose(this.post?.holding && this.post.crouch ? 'crouch' : 'stand');
            if (this.mobility) this.patrolTimer = this.nextPatrolInterval();
          },
          update: (dt) => this.updateBarricaded(dt),
          exit: () => {
            this.patrolTarget = null;
            this.patrolElapsed = 0;
            this.nav?.reset();
          },
        },
        [SuspectState.ALERT]: {
          enter: () => {
            this.alertTimer = 0;
            this.body.setReadyPose('high');
          },
          update: (dt) => this.updateAlert(dt),
          exit: () => {
            this.alertMoveTarget = null;
            this.alertMoveMode = null;
            this.alertMoveElapsed = 0;
            this.alertCover = null;
            this.nav?.reset();
          },
        },
        [SuspectState.CONFRONTATION]: { update: () => this.updateConfrontation() },
        [SuspectState.HESITATE]: {
          enter: () => (this.hesitateRetreated = 0),
          update: (dt) => this.updateHesitate(dt),
          exit: () => this.body.setShake(0),
        },
        [SuspectState.SURRENDER]: {
          enter: () => {
            this.body.setFlash(false);
            this.body.setShake(0);
            this.body.setPose('kneel');
            this.unwatchedSurrenderSec = 0;
          },
        },
        [SuspectState.ENGAGE]: {
          enter: () => {
            this.body.setPose('stand');
            this.body.setReadyPose('high');
            this.engage?.enter(this.known);
          },
          update: (dt) => this.engage?.update(dt, this.known, this.sees, this.visibleThreat),
          exit: () => this.engage?.exit(),
        },
        [SuspectState.ARRESTED]: {
          enter: () => {
            this.body.setPose('kneel');
            this.body.setRestrained(true);
            this.body.setTint(ARRESTED_COLOR);
          },
        },
        [SuspectState.DOWN]: {
          enter: () => {
            this.body.setFlash(false);
            this.body.setShake(0);
            this.body.setPose('down');
          },
        },
      },
      SuspectState.BARRICADED,
      (from, to) => {
        if (from !== null) this.bus.emit('suspectStateChanged', { id: this.id, from, to, morale: this.morale.value });
      },
    );
  }

  get state(): SuspectState {
    return this.fsm.state;
  }

  get debugState(): string {
    return this.state === SuspectState.ENGAGE && this.engage ? `ENGAGE/${this.engage.label}` : this.state;
  }

  get gasExposure(): number {
    return this.gasLevel;
  }

  get isCoughing(): boolean {
    return this.gasLevel / 100 > GAS_COUGH_THRESHOLD;
  }

  get isFlashed(): boolean {
    return this.blindLeft > 0;
  }

  get currentMoveSpeed(): number {
    return this.combat?.moveSpeed ?? 0;
  }

  get currentSpreadDeg(): number {
    return this.combat?.baseSpreadDeg ?? 0;
  }

  update(rawDt: number, gas?: GasSample): void {
    const dt = Math.min(rawDt, MAX_DT);
    this.body.tick(dt);
    this.warningLeft = Math.max(0, this.warningLeft - dt);
    this.blindLeft = Math.max(0, this.blindLeft - dt);
    this.sinceNoiseDecision += dt;
    const density = Math.max(0, Math.min(1, gas?.density ?? 0));
    const st = this.fsm.state;
    if (st === SuspectState.DOWN || st === SuspectState.ARRESTED) {
      this.gasLevel = Math.max(0, this.gasLevel - GAS_DECAY_PER_SEC * dt);
      this.gasFlushTarget = null;
      this.gasFlushElapsed = 0;
      this.syncGasCombatParams();
      return;
    }
    if (st === SuspectState.SURRENDER) {
      this.gasLevel = Math.max(0, this.gasLevel - GAS_DECAY_PER_SEC * dt);
      this.gasFlushTarget = null;
      this.gasFlushElapsed = 0;
      this.syncGasCombatParams();
      this.fsm.update(dt);
      this.checkFakeSurrender(dt);
      return;
    }
    if (density > 0) {
      this.gasLevel = Math.min(100, this.gasLevel + GAS_BUILD_PER_SEC * density * dt);
    } else {
      this.gasLevel = Math.max(0, this.gasLevel - GAS_DECAY_PER_SEC * dt);
    }
    this.syncGasCombatParams();
    const gasK = this.gasLevel / 100;
    if (density > 0) {
      this.releasePost();
      this.morale.shift(-GAS_MORALE_DRAIN_PER_SEC * Math.max(0.35, density) * dt);
    }
    this.gasCoughCd = Math.max(0, this.gasCoughCd - dt);
    if (gasK > GAS_COUGH_THRESHOLD && this.gasCoughCd <= 0) {
      this.gasCoughCd = 2.4 + Math.random() * 1.4;
      this.bus.emit('noise', {
        pos: this.body.chestPos(),
        radius: GAS_COUGH_NOISE_RADIUS,
        kind: 'voice',
        source: 'suspect',
      });
    }
    if (
      this.morale.value < this.prevMorale - 1e-6 ||
      (density > 0 && this.managed && this.morale.value < this.profile.thresholds.surrenderBelow)
    ) {
      this.evaluateDrop();
    }
    if (this.state !== SuspectState.SURRENDER && density <= 0 && this.gasLevel <= 0) {
      this.morale.recover(dt);
    }
    this.prevMorale = this.morale.value;
    if (this.state === SuspectState.SURRENDER) {
      this.gasFlushTarget = null;
      this.gasFlushElapsed = 0;
      return;
    }
    this.senseTarget();
    this.engage?.tickAim(dt, this.visibleThreat?.id ?? null);
    const flushing = this.updateGasFlush(dt, density, gasK, gas?.origin ?? null);
    if (!flushing) {
      this.fsm.update(dt);
    }
    if (this.blindLeft > 0 && this.managed) {
      this.body.setPose('crouch');
      this.body.setShake(Math.sin(this.blindLeft * 28) * 0.12);
    } else if (gasK > GAS_COUGH_THRESHOLD && this.managed && this.state !== SuspectState.HESITATE) {
      this.body.setShake(Math.sin(this.gasLevel * 0.45 + this.gasCoughCd * 18) * 0.06 * gasK);
    } else if (this.managed && this.state !== SuspectState.HESITATE) {
      this.body.setShake(0);
    }
  }

  private syncGasCombatParams(): void {
    if (!this.combat) return;
    const k = this.gasLevel / 100;
    this.combat.moveSpeed = this.baseMoveSpeed * (1 - GAS_MAX_SLOWDOWN * k);
    this.combat.baseSpreadDeg = this.baseSpreadDeg * this.fatigueSpreadMul + k * GAS_MAX_SPREAD_PENALTY;
  }

  private updateGasFlush(dt: number, density: number, gasK: number, origin: Vec3 | null): boolean {
    if (this.blindLeft > 0 || !this.managed) {
      return false;
    }
    if (density > 0 && gasK >= GAS_FLUSH_THRESHOLD && !this.gasFlushTarget) {
      this.gasFlushTarget = this.pickGasEscapePoint(origin);
      this.gasFlushElapsed = 0;
      this.nav?.reset();
      if (this.gasFlushTarget && this.state === SuspectState.BARRICADED) {
        this.setState(SuspectState.ALERT);
      }
    }
    if (!this.gasFlushTarget) return false;
    if (density <= 0) {
      this.gasFlushTarget = null;
      this.gasFlushElapsed = 0;
      this.nav?.reset();
      return false;
    }
    this.gasFlushElapsed += dt;
    const speed = Math.max(0.8, this.combat?.moveSpeed ?? 1.8);
    if (this.nav) {
      const res = this.nav.step(this.gasFlushTarget, speed, dt, {
        canOpenDoors: true,
        canUseStairs: !!this.mobility?.canUseStairs,
        faceTravel: true,
        arriveDist: 0.7,
      });
      if (res !== 'moving' || this.gasFlushElapsed >= 5.0) {
        this.gasFlushTarget = null;
        this.gasFlushElapsed = 0;
        this.nav.reset();
      }
    } else {
      stepToward(this.body, this.ctx?.colliders ?? [], this.gasFlushTarget.x, this.gasFlushTarget.z, speed * dt);
      this.body.faceToward(this.gasFlushTarget.x, this.gasFlushTarget.z);
      const dist = Math.hypot(this.gasFlushTarget.x - this.body.px, this.gasFlushTarget.z - this.body.pz);
      if (dist <= 0.7 || this.gasFlushElapsed >= 5.0) {
        this.gasFlushTarget = null;
        this.gasFlushElapsed = 0;
      }
    }
    return true;
  }

  private pickGasEscapePoint(origin: Vec3 | null): Vec3 | null {
    const px = this.body.px;
    const pz = this.body.pz;
    const fy = this.body.footY;
    const colliders = this.ctx?.colliders ?? [];
    const rooms = this.ctx?.rooms;
    if (rooms && rooms.length > 0) {
      const cur = this.currentRoom();
      const refX = origin?.x ?? px;
      const refZ = origin?.z ?? pz;
      const minSafeDist = origin ? 4.5 : 3.0;
      let best: { pt: Vec3; dist: number } | null = null;
      for (const r of rooms) {
        if (r.outdoor) continue;
        const rfy = r.floorY ?? 0;
        if (!this.mobility?.canUseStairs && Math.abs(rfy - fy) > 0.65) continue;
        if (cur && r.id === cur.id) continue;
        if (Math.hypot(r.x - refX, r.z - refZ) < minSafeDist) continue;
        if (blockedAtFiltered(colliders, r.x, r.z, 0.3, rfy)) continue;
        const dist = Math.hypot(r.x - px, r.z - pz);
        if (!best || dist < best.dist) {
          best = { pt: { x: r.x, y: rfy, z: r.z }, dist };
        }
      }
      if (best) return best.pt;
    }

    let awayAngle = this.body.yawRad + Math.PI;
    if (origin) {
      const dx = px - origin.x;
      const dz = pz - origin.z;
      if (Math.hypot(dx, dz) > 0.05) {
        awayAngle = Math.atan2(dx, dz);
      }
    }
    const offsets = [0, 0.6, -0.6, 1.2, -1.2, 2.0, -2.0, Math.PI];
    const dists = [4.8, 3.6, 2.4];
    for (const d of dists) {
      for (const off of offsets) {
        const a = awayAngle + off;
        const tx = px + Math.sin(a) * d;
        const tz = pz + Math.cos(a) * d;
        if (this.ctx?.bounds) {
          if (Math.abs(tx) > this.ctx.bounds.width / 2 - 0.5 || Math.abs(tz) > this.ctx.bounds.depth / 2 - 0.5) {
            continue;
          }
        }
        if (!blockedAtFiltered(colliders, tx, tz, 0.3, fy)) {
          return { x: tx, y: fy, z: tz };
        }
      }
    }
    return null;
  }

  /** 突入前交渉の結果を反映する: 士気の増減（正 = 強気） */
  adjustMorale(delta: number): void {
    if (!this.managed) return;
    this.morale.shift(delta);
    this.prevMorale = this.morale.value;
  }

  /** 籠城の消耗の効果（拡散倍率・反応時間の加算）を反映する。士気は触らない（applyFatigueMorale） */
  applyFatigue(e: AiFatigueEffects): void {
    this.fatigueSpreadMul = e.spreadMul;
    this.fatigueReactionAddSecValue = e.reactionAddSec;
    this.syncGasCombatParams();
  }

  /** 籠城の消耗による士気の変化を 1 体につき最初の 1 回だけ適用する */
  applyFatigueMorale(delta: number): void {
    if (this.fatigueMoraleApplied) return;
    this.fatigueMoraleApplied = true;
    this.adjustMorale(delta);
  }

  /** 消耗による反応時間への加算（秒。既定 0） */
  get fatigueReactionAddSec(): number {
    return this.fatigueReactionAddSecValue;
  }

  /** 容疑者モードの籠城準備: 武器を改造（与ダメージ倍率・拡散倍率）。EngageBehavior は同じパラメータオブジェクトを参照する */
  upgradeWeapon(damageMul: number, spreadMul: number): void {
    if (!this.combat) return;
    this.combat.shotDamage = Math.round(this.combat.shotDamage * damageMul);
    this.baseSpreadDeg *= spreadMul;
    this.syncGasCombatParams();
  }

  /** 容疑者モードの籠城準備: 予備弾倉の装填整備（リロード時間 ×0.92、ピーク射撃数 +1、最大 2 回まで適用可能） */
  supplyAmmo(): void {
    if (!this.combat || this.ammoSupplies >= 2) return;
    this.ammoSupplies++;
    this.combat.reloadSec *= 0.92;
    this.combat.shotsPerPeek += 1;
  }

  get ammoSupplyCount(): number {
    return this.ammoSupplies;
  }

  /** 突入前交渉で説得に応じた: その場で投降（拘束待ち） */
  forceSurrender(): boolean {
    if (!this.managed) return false;
    this.setState(SuspectState.SURRENDER);
    return true;
  }

  /** 盾の裏の持ち場を守っているか（デバッグ・検証用） */
  get isHoldingPost(): boolean {
    return this.post?.holding ?? false;
  }

  onFlashed(seconds: number): void {
    if (!this.alive || !Number.isFinite(seconds) || seconds <= 0) return;
    this.releasePost();
    this.blindLeft = Math.max(this.blindLeft, seconds);
  }

  getAABB(): AABB {
    return this.body.getAABB();
  }

  get alive(): boolean {
    return this.state !== SuspectState.DOWN;
  }

  private setState(to: AccompliceState): void {
    if (to !== SuspectState.BARRICADED && to !== SuspectState.ALERT) this.releasePost();
    this.fsm.transition(to);
  }

  private get managed(): boolean {
    const st = this.state;
    return (
      st === SuspectState.BARRICADED ||
      st === SuspectState.ALERT ||
      st === SuspectState.CONFRONTATION ||
      st === SuspectState.HESITATE ||
      st === SuspectState.ENGAGE
    );
  }

  /** 膠着中で、自分と相手（point）が屋内と屋外に分かれているなら膠着の設定を返す（＝交戦を始めない） */
  private standoffAgainst(point: Vec3): StandoffView | null {
    const so = this.ctx?.standoff?.() ?? null;
    if (!so) return null;
    const st = this.state;
    if (st !== SuspectState.BARRICADED && st !== SuspectState.ALERT) return null;
    return so.holdsFire(this.body.chestPos(this.standoffSelfTmp), point) ? so : null;
  }

  private shyFromWindow(pos: Vec3, so: StandoffView): void {
    this.standoffShy.trigger(pos, so.shyHoldSec);
    this.body.faceToward(pos.x, pos.z);
  }

  /** 膠着中の身を引く動き（BARRICADED のみ）。戻り値 true = このフレームの行動を占有した */
  private updateStandoffShy(dt: number): boolean {
    if (!this.standoffShy.active || !this.ctx || this.blindLeft > 0) return false;
    const so = this.ctx.standoff?.() ?? null;
    const retreat = this.mobility ? (so?.shyRetreatM ?? 0) : 0;
    const speed = (this.combat?.moveSpeed ?? 1) * 0.6;
    if (!this.standoffShy.update(this.body, this.ctx.colliders, dt, speed, retreat)) return false;
    if (this.patrolTarget) {
      this.patrolTarget = null;
      this.patrolElapsed = 0;
      this.nav?.reset();
    }
    return true;
  }

  // ---------------------------------------------------------------- 盾の裏の持ち場

  /** 持ち場を離れる（戻らない）。プレイヤーが仲間に指示を出すときも、先にこれを呼ぶ。 */
  releasePost(): void {
    if (!this.post?.holding) return;
    this.post.release();
    this.afterPostLost();
  }

  private afterPostLost(): void {
    if (this.canPerceive && this.blindLeft <= 0) this.body.setPose('stand');
  }

  /** 守る時間を進める。突入が始まるまで（膠着中）は数えない。戻り値 = まだ持ち場にいるか */
  private tickPost(dt: number): boolean {
    if (!this.post?.holding) return false;
    this.post.tick(this.body, this.ctx?.standoff?.()?.holding ? 0 : dt);
    if (this.post.holding) return true;
    this.afterPostLost();
    return false;
  }

  /** 盾の裏で入口へ構える。窓越しに SWAT を見ている間は、下がらずにしゃがんで相手を向く。 */
  private holdPost(dt: number): void {
    const post = this.post;
    if (!post) return;
    const watching = this.standoffShy.update(this.body, this.ctx?.colliders ?? [], dt, 0, 0);
    this.body.setPose(watching || post.crouch ? 'crouch' : 'stand');
    this.body.setReadyPose('high');
    if (watching) return;
    if (this.state === SuspectState.ALERT && this.heardAt && post.inFront(this.heardAt.x, this.heardAt.z)) {
      this.body.faceToward(this.heardAt.x, this.heardAt.z);
    } else {
      post.face(this.body);
    }
  }

  /** SWAT の警告コールを受けた。 */
  onWarned(pos: Vec3, pressureScale = 1): void {
    // 膠着中の窓越しの呼びかけには応じない（撃ち返しもしない）
    const so = this.standoffAgainst(pos);
    if (so) {
      this.shyFromWindow(pos, so);
      return;
    }
    if (this.alive) this.warned = true;
    if (!this.managed || this.warningLeft > 0) return;
    this.warningLeft = this.warningCooldown;
    this.warnCount++;
    this.morale.apply('warningCall', pressureScale);
    this.known = { x: pos.x, y: resolveFloorY(pos, this.ctx?.rooms, 'voice'), z: pos.z };
    this.body.faceToward(pos.x, pos.z);
    if (this.state === SuspectState.BARRICADED || this.state === SuspectState.ALERT) {
      this.setState(SuspectState.CONFRONTATION);
    }
    this.evaluateDrop();
    this.prevMorale = this.morale.value;
  }

  private evaluateDrop(): void {
    if (!this.managed) return;
    const th = this.profile.thresholds;
    const st = this.state;
    if (this.morale.value < th.surrenderBelow) {
      this.setState(SuspectState.SURRENDER);
    } else if (
      this.morale.value < th.hesitateBelow &&
      (st === SuspectState.BARRICADED || st === SuspectState.ALERT || st === SuspectState.ENGAGE)
    ) {
      this.setState(SuspectState.HESITATE);
    }
  }

  private nextPatrolInterval(): number {
    const m = this.mobility;
    if (!m) return 15;
    return m.patrolIntervalMin + Math.random() * Math.max(0, m.patrolIntervalMax - m.patrolIntervalMin);
  }

  private currentRoom(): RoomDef | null {
    const rooms = this.ctx?.rooms;
    if (!rooms) return null;
    const px = this.body.px;
    const pz = this.body.pz;
    const fy = this.body.footY;
    return (
      rooms.find(
        (r) =>
          Math.abs((r.floorY ?? 0) - fy) <= 0.65 &&
          Math.abs(px - r.x) <= r.width / 2 &&
          Math.abs(pz - r.z) <= r.depth / 2,
      ) ?? null
    );
  }

  private hasUnsecuredCivilianInSameRoom(): boolean {
    if (!this.ctx?.civilians) return false;
    const room = this.currentRoom();
    if (!room) return false;
    const fy = room.floorY ?? 0;
    for (const c of this.ctx.civilians()) {
      if (!c.canBeShielded) continue;
      if (
        Math.abs(c.body.footY - fy) <= 0.65 &&
        Math.abs(c.body.px - room.x) <= room.width / 2 &&
        Math.abs(c.body.pz - room.z) <= room.depth / 2
      ) {
        return true;
      }
    }
    return false;
  }

  private pickPatrolPoint(): Vec3 | null {
    const rooms = this.ctx?.rooms;
    const mob = this.mobility;
    if (!rooms || rooms.length === 0 || !mob || !this.ctx) return null;
    const cur = this.currentRoom();
    const candidates = rooms.filter((r) => {
      if (r.outdoor) return false;
      if (!mob.canUseStairs && Math.abs((r.floorY ?? 0) - this.body.footY) > 0.65) return false;
      return !cur || r.id !== cur.id;
    });
    const pool = candidates.length > 0 ? candidates : cur ? [cur] : [];
    if (pool.length === 0) return null;
    for (let attempt = 0; attempt < Math.min(4, pool.length); attempt++) {
      const r = pool[Math.floor(Math.random() * pool.length)]!;
      const fy = r.floorY ?? 0;
      const marginX = Math.max(0, r.width / 2 - 0.6);
      const marginZ = Math.max(0, r.depth / 2 - 0.6);
      const tx = r.x + (Math.random() * 2 - 1) * marginX * 0.5;
      const tz = r.z + (Math.random() * 2 - 1) * marginZ * 0.5;
      if (!blockedAtFiltered(this.ctx.colliders, tx, tz, 0.3, fy)) {
        return { x: tx, y: fy, z: tz };
      }
      if (!blockedAtFiltered(this.ctx.colliders, r.x, r.z, 0.3, fy)) {
        return { x: r.x, y: fy, z: r.z };
      }
    }
    return null;
  }

  private updateBarricaded(dt: number): void {
    if (this.tickPost(dt)) {
      this.holdPost(dt);
      return;
    }
    if (this.updateStandoffShy(dt)) return;
    const mob = this.mobility;
    if (!mob || !this.combat || !this.nav || this.blindLeft > 0) return;
    if (mob.guardHostageRoom && this.hasUnsecuredCivilianInSameRoom()) {
      this.patrolTarget = null;
      return;
    }
    if (!this.patrolTarget) {
      this.patrolTimer -= dt;
      if (this.patrolTimer > 0) return;
      this.patrolTimer = this.nextPatrolInterval();
      if (Math.random() > mob.patrolChance) return;
      const pt = this.pickPatrolPoint();
      if (!pt) return;
      this.patrolTarget = pt;
      this.patrolElapsed = 0;
      this.nav.reset();
      return;
    }

    this.patrolElapsed += dt;
    const res = this.nav.step(this.patrolTarget, this.combat.moveSpeed * mob.patrolSpeedScale, dt, {
      canOpenDoors: mob.canOpenDoors,
      canUseStairs: mob.canUseStairs,
      faceTravel: true,
      arriveDist: 0.7,
    });
    if (res !== 'moving' || this.patrolElapsed >= 20) {
      this.patrolTarget = null;
      this.patrolElapsed = 0;
      this.patrolTimer = this.nextPatrolInterval();
      this.nav.reset();
    }
  }

  private updateAlert(dt: number): void {
    if (this.tickPost(dt)) {
      this.holdPost(dt);
      this.alertTimer += dt;
      this.calmDown();
      return;
    }
    if (this.alertMoveTarget && this.combat && this.mobility && this.nav && this.blindLeft <= 0) {
      this.alertMoveElapsed += dt;
      const speedScale =
        this.alertMoveMode === 'reinforce'
          ? Math.min(1.0, this.mobility.investigateSpeedScale * 1.1)
          : this.mobility.investigateSpeedScale;
      const res = this.nav.step(this.alertMoveTarget, this.combat.moveSpeed * speedScale, dt, {
        canOpenDoors: this.mobility.canOpenDoors,
        canUseStairs: this.mobility.canUseStairs,
        faceTravel: true,
        arriveDist: 1.6,
      });
      if (res !== 'moving' || this.alertMoveElapsed >= 16) {
        this.alertMoveTarget = null;
        this.alertMoveMode = null;
        this.alertMoveElapsed = 0;
        this.nav.reset();
      }
      return;
    }

    this.alertTimer += dt;
    if (this.alertCover && this.ctx && this.combat) {
      const d = Math.hypot(this.alertCover.x - this.body.px, this.alertCover.z - this.body.pz);
      if (d > 0.14) {
        stepToward(this.body, this.ctx.colliders, this.alertCover.x, this.alertCover.z, this.combat.moveSpeed * 0.75 * dt);
      } else {
        this.alertCover = null;
      }
    }
    if (this.heardAt) {
      const dx = this.heardAt.x - this.body.px;
      const dz = this.heardAt.z - this.body.pz;
      if (Math.hypot(dx, dz) > 0.05) {
        const scan = Math.max(0, this.alertTimer - this.profile.reactionTime * 2);
        const bearing = Math.atan2(dx, dz) + Math.sin(scan * 1.5) * 0.45;
        this.body.faceToward(this.body.px + Math.sin(bearing), this.body.pz + Math.cos(bearing));
      }
    }
    this.calmDown();
  }

  /** ALERT のまま何も起きなければ BARRICADED へ戻る */
  private calmDown(): void {
    if (this.combat && this.alertTimer >= this.combat.alertCalmSec) {
      this.heardAt = null;
      this.alertCover = null;
      this.body.setReadyPose('low');
      this.setState(SuspectState.BARRICADED);
    }
  }

  private updateConfrontation(): void {
    if (this.known) this.body.faceToward(this.known.x, this.known.z);
    if (!this.combat || this.fsm.timeInState < this.combat.decisionSec) return;
    const th = this.profile.thresholds;
    if (this.morale.value < th.surrenderBelow) this.setState(SuspectState.SURRENDER);
    else if (this.morale.value < th.hesitateBelow) this.setState(SuspectState.HESITATE);
    else this.setState(SuspectState.ENGAGE);
  }

  private updateHesitate(dt: number): void {
    if (!this.combat) return;
    const c = this.combat;
    if (this.known) {
      this.body.faceToward(this.known.x, this.known.z);
      if (this.ctx && this.hesitateRetreated < c.hesitateRetreatMax) {
        const dx = this.body.px - this.known.x;
        const dz = this.body.pz - this.known.z;
        const l = Math.hypot(dx, dz) || 1;
        const step = c.hesitateRetreatSpeed * dt;
        const x0 = this.body.px;
        const z0 = this.body.pz;
        stepToward(this.body, this.ctx.colliders, x0 + (dx / l) * step, z0 + (dz / l) * step, step);
        this.hesitateRetreated += Math.hypot(this.body.px - x0, this.body.pz - z0);
      }
    }
    const shake = Math.sin(this.fsm.timeInState * 40) * c.hesitateShakeDeg * (Math.PI / 180);
    this.body.setShake(shake);
    if (this.fsm.timeInState >= c.hesitateFireSec) this.setState(SuspectState.ENGAGE);
  }

  private senseTarget(): void {
    const prevThreatId = this.visibleThreat?.id ?? null;
    this.sees = false;
    this.visibleThreat = null;
    if (this.blindLeft > 0) return;
    const st = this.state;
    if (!this.ctx || !this.combat) return;
    if (st !== SuspectState.CONFRONTATION && st !== SuspectState.HESITATE && st !== SuspectState.ENGAGE) {
      return;
    }
    const eyeY = this.body.footY + (st === SuspectState.ENGAGE ? 1.45 : 1.55);
    const threat = findNearestVisibleThreat(this.ctx, this.body.px, this.body.pz, eyeY, this.combat.engageRange, prevThreatId);
    if (threat) {
      this.sees = true;
      this.visibleThreat = threat;
      this.known = { x: threat.x, y: resolveFloorY(threat.point, this.ctx.rooms, 'gunshot'), z: threat.z };
    }
  }

  private checkFakeSurrender(dt: number): void {
    const chance = this.combat?.fakeSurrenderChance ?? 0;
    const waitSec = this.combat?.fakeSurrenderSec ?? 9;
    if (this.fakeSurrenderChecked || chance <= 0 || !this.ctx) return;
    if (this.body.getDroppedWeaponPos() === null) return;

    const chest = this.body.chestPos();
    let watched = false;
    if (this.ctx.player.alive !== false) {
      const pEye = this.ctx.player.getEyePosition();
      const d = Math.hypot(chest.x - pEye.x, chest.z - pEye.z);
      if (d <= 14 && hasLineOfSight(this.ctx.colliders, pEye, chest)) watched = true;
    }

    if (watched) {
      this.unwatchedSurrenderSec = 0;
      return;
    }
    this.unwatchedSurrenderSec += dt;
    if (this.unwatchedSurrenderSec < waitSec) return;

    this.fakeSurrenderChecked = true;
    if (Math.random() < chance) {
      this.morale.shift(Math.max(15, this.profile.thresholds.hesitateBelow + 12 - this.morale.value));
      this.prevMorale = this.morale.value;
      this.setState(SuspectState.ENGAGE);
    }
  }

  get canPerceive(): boolean {
    return this.state === SuspectState.BARRICADED || this.state === SuspectState.ALERT;
  }

  get canUpdateKnownFromNoise(): boolean {
    return this.state === SuspectState.ENGAGE;
  }

  get isOpeningDoor(): boolean {
    return this.nav?.isOpeningDoor ?? false;
  }

  onHeardNoise(pos: Vec3, kind: NoiseKind, _source?: NoiseSource): void {
    if (!this.canPerceive) return;
    const floorY = resolveFloorY(pos, this.ctx?.rooms, kind);
    const target: Vec3 = { x: pos.x, y: floorY, z: pos.z };
    this.heardAt = target;
    this.alertTimer = 0;

    // 横や後ろから敵の音がしたら持ち場を離れる。突入前の屋外の物音と、味方・プレイヤーの音では離れない
    const friendly = _source === 'suspect' || _source === 'player';
    if (!friendly && !this.post?.inFront(pos.x, pos.z) && !this.standoffAgainst(pos)) this.releasePost();
    if (this.post?.holding) {
      this.setState(SuspectState.ALERT);
      return;
    }

    const wantsReinforce =
      Boolean(this.mobility?.reinforceOnGunshot) &&
      (kind === 'gunshot' || kind === 'breach') &&
      this.alertMoveMode !== 'reinforce';
    if (this.alertMoveTarget && this.nav && !wantsReinforce) {
      const shift = Math.hypot(target.x - this.alertMoveTarget.x, target.z - this.alertMoveTarget.z);
      if (shift < NOISE_RETARGET_DIST && Math.abs(target.y - this.alertMoveTarget.y) < 0.75) {
        this.alertMoveTarget = target;
        this.setState(SuspectState.ALERT);
        return;
      }
    }
    if (!wantsReinforce && !this.alertMoveTarget && this.alertCover && this.sinceNoiseDecision < NOISE_DECISION_HOLD_SEC) {
      this.setState(SuspectState.ALERT);
      return;
    }
    this.sinceNoiseDecision = 0;

    const mob = this.mobility;
    const guardRoom = Boolean(mob?.guardHostageRoom && this.hasUnsecuredCivilianInSameRoom());
    const dist = Math.hypot(pos.x - this.body.px, pos.z - this.body.pz);
    const diffFloor = Math.abs(floorY - this.body.footY) > 0.75;
    const canReachFloor = !diffFloor || Boolean(mob?.canUseStairs);

    if (mob && this.nav && !guardRoom && canReachFloor) {
      if (mob.reinforceOnGunshot && (kind === 'gunshot' || kind === 'breach') && dist <= mob.investigateMaxDist * 1.4) {
        this.alertMoveTarget = target;
        this.alertMoveMode = 'reinforce';
        this.alertMoveElapsed = 0;
        this.alertCover = null;
        this.nav.reset();
      } else if (dist <= mob.investigateMaxDist && Math.random() < mob.investigateChance) {
        this.alertMoveTarget = target;
        this.alertMoveMode = 'investigate';
        this.alertMoveElapsed = 0;
        this.alertCover = null;
        this.nav.reset();
      }
    }

    if (!this.alertMoveTarget && this.ctx && !this.alertCover) {
      this.alertCover = findAlertCover(this.ctx.colliders, this.body.px, this.body.pz, this.body.footY, { x: pos.x, z: pos.z });
    }
    this.setState(SuspectState.ALERT);
  }

  onEngageNoise(pos: Vec3, kind: NoiseKind): void {
    if (this.state !== SuspectState.ENGAGE || this.sees) return;
    this.known = { x: pos.x, y: resolveFloorY(pos, this.ctx?.rooms, kind), z: pos.z };
  }

  onSpotted(pos: Vec3): void {
    if (!this.canPerceive || this.blindLeft > 0) return;
    // 膠着中: 窓越しに見えただけでは撃たない（pos は相手の足元。胴の高さで屋内外を判定する）
    const so = this.standoffAgainst({ x: pos.x, y: pos.y + 1.0, z: pos.z });
    if (so) {
      this.shyFromWindow(pos, so);
      return;
    }
    this.releasePost();
    this.body.faceToward(pos.x, pos.z);
    this.known = { x: pos.x, y: pos.y, z: pos.z };
    this.setState(SuspectState.CONFRONTATION);
  }

  get fakeSurrenderChance(): number {
    return this.combat?.fakeSurrenderChance ?? 0;
  }

  get isRestrained(): boolean {
    return this.state === SuspectState.ARRESTED;
  }

  /**
   * 偽装投降の反撃。拘束に来た隊員の至近で武器を拾い直し、不意に撃つ（投降状態のみ・1 度きり）。
   * 続けて通常の交戦へ移る。
   */
  fakeSurrenderAttack(at: Vec3): boolean {
    if (this.state !== SuspectState.SURRENDER) return false;
    this.fakeSurrenderChecked = true;
    this.known = { x: at.x, y: at.y, z: at.z };
    this.body.faceToward(at.x, at.z);
    this.morale.shift(Math.max(15, this.profile.thresholds.hesitateBelow + 12 - this.morale.value));
    this.prevMorale = this.morale.value;
    this.setState(SuspectState.ENGAGE);
    this.engage?.fireAt(null, this.known);
    return true;
  }

  /**
   * プレイヤーが拘束(ARRESTED)の味方を解放した。士気は降伏しきい値の少し上まで下がった状態で
   * 戦線に復帰し、まず遮蔽へ退避してから戦う（偽装投降の再抽選はしない）。
   */
  freeFromRestraint(): boolean {
    if (this.state !== SuspectState.ARRESTED) return false;
    this.releasePost();
    this.body.setRestrained(false);
    this.body.setTint(ACCOMPLICE_COLOR);
    this.fakeSurrenderChecked = true;
    this.unwatchedSurrenderSec = 0;
    const th = this.profile.thresholds;
    this.morale.shift(th.surrenderBelow + FREED_MORALE_MARGIN - this.morale.value);
    this.prevMorale = this.morale.value;
    this.setState(SuspectState.ENGAGE);
    return true;
  }

  /**
   * プレイヤーの呼びかけ(Space)で投降(SURRENDER)中の味方を戦線復帰させる。
   */
  rallyFromSurrender(): boolean {
    if (this.state !== SuspectState.SURRENDER) return false;
    this.releasePost();
    this.unwatchedSurrenderSec = 0;
    const th = this.profile.thresholds;
    const target = th.surrenderBelow + RALLY_MORALE_MARGIN;
    if (this.morale.value < target) {
      this.morale.shift(target - this.morale.value);
    }
    this.prevMorale = this.morale.value;
    this.setState(SuspectState.ENGAGE);
    return true;
  }

  get readyForArrest(): boolean {
    return this.state === SuspectState.SURRENDER && this.fsm.timeInState >= 0.8;
  }

  arrest(): boolean {
    if (!this.readyForArrest) return false;
    this.setState(SuspectState.ARRESTED);
    return true;
  }

  /**
   * 被弾処理。プレイヤーの流れ弾では敵対化せず HP のみ減少し、SWAT からの被弾で交戦・怯みに入る。
   */
  takeHit(amount: number, shooterPos?: Vec3): boolean {
    if (!this.alive) return false;
    const fromPlayer = this.isFromPlayer(shooterPos);
    if (!fromPlayer) this.releasePost();
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.setState(SuspectState.DOWN);
      return true;
    }
    if (!fromPlayer && shooterPos && this.managed) {
      this.known = { x: shooterPos.x, y: resolveFloorY(shooterPos, this.ctx?.rooms), z: shooterPos.z };
      this.body.faceToward(shooterPos.x, shooterPos.z);
      if (this.morale.value < this.profile.thresholds.surrenderBelow) {
        this.setState(SuspectState.SURRENDER);
      } else {
        this.setState(SuspectState.ENGAGE);
        this.engage?.onHit(this.known);
      }
    }
    return false;
  }

  /** 撃った位置がプレイヤーか（味方の流れ弾） */
  private isFromPlayer(shooterPos?: Vec3): boolean {
    const player = this.ctx?.player.position;
    return (
      !!shooterPos &&
      !!player &&
      Math.hypot(shooterPos.x - player.x, shooterPos.z - player.z) < 0.75 &&
      Math.abs(shooterPos.y - player.y) < 1.2
    );
  }

  /** 非致死性命中: HP は減らさず、士気低下＋怯みのみ適用。プレイヤーの流れ弾は敵の攻撃とみなさない。 */
  takeNonlethalHit(shooterPos?: Vec3, moraleScale = 1): void {
    if (!this.alive || !this.managed || this.isFromPlayer(shooterPos)) return;
    this.releasePost();
    this.morale.apply('nonlethalHit', moraleScale);
    this.prevMorale = this.morale.value;
    if (shooterPos) {
      this.known = { x: shooterPos.x, y: resolveFloorY(shooterPos, this.ctx?.rooms), z: shooterPos.z };
      this.body.faceToward(shooterPos.x, shooterPos.z);
    }
    if (this.morale.value < this.profile.thresholds.surrenderBelow) {
      this.setState(SuspectState.SURRENDER);
      return;
    }
    if (this.state !== SuspectState.ENGAGE) this.setState(SuspectState.ENGAGE);
    this.engage?.onHit(this.known);
  }

  dispose(): void {
    this.body.dispose();
  }
}
