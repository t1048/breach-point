import * as GFX from '../../../gfx';
import type { GameEventBus } from '../../../core/events';
import type { CombatParams, Vec3 } from '../../../core/types';
import {
  EngageBehavior,
  findNearestVisibleThreat,
  type AllyTarget,
  type CombatContext,
  type CombatThreat,
} from '../SuspectModeCombat';
import { HumanoidBody } from '../../../ai/shared/HumanoidBody';
import { SwatNavigator } from './SwatNavigator';
import { shieldBlocks } from '../../../ai/shared/ShieldGuard';
import type { RestrainTarget } from './restrain';
import { blockedAtFiltered, resolveFloorY } from '../../../ai/shared/SquadRoute';
import {
  computeCornerLean,
  computeStackLookPoint,
  computeStepOutPoint,
  cqbRoomFromRoomDef,
  fromPortalFrame,
  planDoorPieArc,
  portalLeanToBodyLean,
  shouldUseLowReady,
  toPortalFrame,
  type EntryPlan,
  type PieStep,
} from './EnemySwatEntry';
import {
  SWAT_C2_PLANT_SEC,
  SWAT_FOOTSTEP_STRIDE_FAST,
  SWAT_FOOTSTEP_STRIDE_NORMAL,
  SWAT_HP,
  SWAT_PEPPER_INTERVAL,
  SWAT_READY_POSE,
  SWAT_RUSH_DURATION_SEC,
  SWAT_RUSH_SPEED_MAX,
  SWAT_RUSH_SPEED_MIN,
  SWAT_SHIELD_RUSH_SPEED,
  SWAT_SUPPRESS_END_SEC,
  SWAT_SUPPRESS_INTERVAL,
  SWAT_SUPPRESS_START_SEC,
  SWAT_UNIFORM_COLOR,
} from './EnemySwatProfile';
import { computeC2Standoff, isIndoorPoint, type EntryPortal, type EntryRoute } from './EnemySwatTactics';
import { AttemptLog } from '../../../ai/shared/actionGuard';
import { TacticalOptics } from '../../../ai/shared/TacticalOptics';
import { hasLineOfSight } from '../../../weapons/Flashbang';
import type { HitTarget } from '../../../weapons/WeaponSystem';
import type { Door } from '../../../world/Door';
import type { TextureLibrary } from '../../../world/Materials';
import type { AABB, Collider } from '../../../world/WorldBuilder';
import type { BarricadeInfo } from '../Fortify';
import { lerp } from './swatHelpers';
import {
  CHALLENGE_GRACE_SEC,
  CHALLENGE_HOLD_DIST,
  CHALLENGE_LOST_SEC,
  COVER_NEAR,
  DEG2RAD,
  DISARM_FAIL_CHANCE,
  DISARM_SEC_MAX,
  DISARM_SEC_MIN,
  ENGAGE_LOST_SEC,
  ENTRY_CROSS_DEPTH,
  ENTRY_FAILSAFE_SEC,
  ENTRY_POD_HOLD_SEC,
  ENTRY_STAGGER_SEC,
  ENTRY_TIMEOUT_SEC,
  ENTRY_WP_ARRIVE,
  FOLLOW_BACK,
  FOLLOW_SIDE,
  FOLLOW_SIDE_3,
  FOLLOW_START,
  FOLLOW_START_PER_SLOT,
  FOLLOW_STOP,
  FOLLOW_STOP_PER_SLOT,
  FOLLOW_WATCH_SIDE,
  FRIENDLY_STEP_OUT_SEC,
  GOAL_KEEP_DIST,
  GOAL_KEEP_SEC,
  GOAL_TIMEOUT_SEC,
  CELL_PURSUE_LIMIT_SEC,
  HEADING_MIN_SPEED,
  HEADING_TAU,
  HOSTILE_AIM_DEG,
  HOSTILE_AIM_SEC,
  HOT_PREAIM_RADIUS,
  HOT_PREAIM_REACT_SEC,
  HUNT_DOOR_PAUSE_SEC,
  HUNT_SPEED,
  LOOK_HOLD_SEC,
  NAV_SMOOTH,
  NAV_SMOOTH_PASS,
  PIE_PEEK_HOLD_SEC,
  PIE_STEP_HOLD_SEC,
  PIE_TIMEOUT_SEC,
  PORTAL_BLOCK_SEC,
  RESTRAIN_COVER_DIST,
  RESTRAIN_GIVEUP_SEC,
  RESTRAIN_REACH,
  RESTRAIN_REACT_PENALTY,
  ROUTE_BREACH_WAIT_SEC,
  ROUTE_CHECK_SEC,
  SKIP_DOOR_TTL_SEC,
  BREACH_RETRY_MAX,
  BREACH_RETRY_WINDOW_SEC,
  ABANDON_TTL_SEC,
  ABANDON_RADIUS,
  SCAN_AMP,
  SCAN_IDLE_SEC,
  SCAN_RATE,
  SHIELD_MOBILITY,
  STEALTH_ENTRY_SPEED_MUL,
  SWEEP_SPEED,
  VISION_RANGE,
  VISION_RANGE_CROUCH,
  type CoverCell,
  type EntryGroup,
  type HunterState,
  type SwatSpawn,
  type SwatTeamHost,
} from './swatTypes';

/** ふさいでいる扉を閉めてよい行動。突入の手順中と交戦中は扉に触らない。 */
const DOOR_PUSH_STATES: ReadonlySet<HunterState> = new Set<HunterState>(['sweep', 'hunt', 'rush', 'restrain', 'breach', 'challenge']);

/** SWAT 隊員 1 名。部屋の掃討・音/目撃情報の追跡・施錠ドアのブリーチ・交戦を行う。 */
export class SwatHunter implements HitTarget {
  readonly body: HumanoidBody;
  readonly nav: SwatNavigator;
  readonly engage: EngageBehavior;
  hp = SWAT_HP;
  state: HunterState = 'staging';
  cell: SwatHunter[] = [this];
  cellIndex = 0;
  cellName = 'Red';
  callsign: string;
  assignedPortal: EntryPortal | null = null;
  stackSlot: Vec3 | null = null;
  stackReady = false;
  goalCell: CoverCell | null = null;
  goalTime = 0;
  goalRoom = '';
  huntTarget: Vec3 | null = null;
  private intelUsed = false;
  huntingFlank = false;
  rushTarget: Vec3 | null = null;
  rushTimer = 0;
  rushFireCd = 0;
  rushFlinch = 0;
  known: Vec3 | null = null;
  sees = false;
  threat: CombatThreat | null = null;
  spotTimer = 0;
  lostSec = 0;
  stateTime = 0;
  blindLeft = 0;
  breachDoor: Door | null = null;
  get breachDoorId(): string | null {
    return this.breachDoor?.id ?? null;
  }
  breachBarricade: BarricadeInfo | null = null;
  get breachBarricadeId(): string | null {
    return this.breachBarricade?.id ?? null;
  }
  breachApproach: Vec3 | null = null;
  breachWait = 0;
  breachMode: 'kick' | 'c2' = 'kick';
  c2Phase: 'approach' | 'plant' | 'standoff' = 'approach';
  c2Timer = 0;
  c2BeepTimer = 0;
  c2Side = 1;
  c2Standoff: Vec3 | null = null;
  barricadeCd = 0;
  barricadeBurst = 0;
  pepperThreat: Vec3 | null = null;
  private challengePlayerPoint: Vec3 | null = null;
  private challengeSec = 0;
  private challengeNonLethalCalled = false;
  private aimAtMeSec = 0;
  private huntDoorPause = 0;
  private huntPausedDoorId: string | null = null;
  holdingFriendlyFire = false;
  friendlyBlockSec = 0;
  private stepOutTarget: Vec3 | null = null;
  pieDoor: Door | null = null;
  piePhase: 'peek' | 'open' | 'arc' = 'peek';
  pieTimer = 0;
  pieSteps: PieStep[] = [];
  pieStepIdx = 0;
  pieStepHold = 0;
  pieDone = false;
  private acquiring = false;
  pepperCd = Math.random() * SWAT_PEPPER_INTERVAL;
  suppressCd = 0;
  readonly combat: CombatParams;
  disarmDoor: Door | null = null;
  hotHold: { until: number; aim: Vec3 } | null = null;
  preAim: { pos: Vec3; until: number } | null = null;
  restrainTarget: RestrainTarget | null = null;
  restrainRole: 'cuff' | 'cover' = 'cuff';
  disarmSec = 0;
  readonly checkedTraps = new Set<string>();
  private readonly skipDoors = new Set<string>();
  private readonly abandoned: Array<{ x: number; y: number; z: number; left: number }> = [];
  private readonly skipDoorLeft = new Map<string, number>();
  private readonly breachTries = new AttemptLog();
  private readonly disarmLeft = new Map<string, number>();
  private routeCheckCd = Math.random() * ROUTE_CHECK_SEC;
  private routeWaitSec = 0;
  private readonly blockedPortals = new Map<string, number>();
  private blockedCount = 0;
  private blockedWindow = 0;
  private scanPhase = Math.random() * Math.PI * 2;
  private entryPhase: EntryRoute['phase'] | null = null;
  private entryRouteId: string | null = null;
  private hasEntered = false;
  entryGroup: EntryGroup | null = null;
  slotIndex = -1;
  entryOrder = 0;
  entryPlan: EntryPlan | null = null;
  entryWp = 0;
  entryHold = 0;
  entryStartAt: number | null = null;
  entryCrossed = false;
  headX = 0;
  headZ = -1;
  moveSpeedEst = 0;
  stillTime = 0;
  private scanBaseYaw = 0;
  private following = false;
  formSide: -1 | 0 | 1 = 0;
  private lookMode: 'travel' | 'watch' | 'scan' = 'scan';
  private lookModeTime = 0;
  readonly optics = new TacticalOptics();
  private stepAccum = 0;
  private lastStepX: number;
  private lastStepZ: number;
  flashRetryCd = 0;
  readonly targetWrapper: AllyTarget;
  private readonly selfPosTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly standoffEyeTmp: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(
    readonly id: string,
    callsign: string,
    readonly name: string,
    spawn: SwatSpawn,
    private readonly team: SwatTeamHost,
    private readonly ctx: CombatContext,
    bus: GameEventBus,
    textures?: TextureLibrary,
    readonly shielded = false,
  ) {
    this.callsign = callsign;
    this.hasEntered = isIndoorPoint(ctx.rooms ?? [], spawn.x, spawn.z, spawn.y);
    this.lastStepX = spawn.x;
    this.lastStepZ = spawn.z;
    this.combat = shielded ? team.shieldCombatProfile : team.combatProfile;
    this.body = new HumanoidBody(spawn.x, spawn.z, 0, SWAT_UNIFORM_COLOR, true, { role: 'ally', footY: spawn.y, textures, shield: shielded });
    this.body.ground = ctx.colliders;
    this.body.setReadyPose(SWAT_READY_POSE);
    const body = this.body;
    const eyeScratch = new GFX.Vector3();
    const chestScratch: Vec3 = { x: 0, y: 0, z: 0 };
    const aabbScratch: AABB = { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
    this.targetWrapper = {
      id,
      get px() {
        return body.px;
      },
      get pz() {
        return body.pz;
      },
      get footY() {
        return body.footY;
      },
      get height() {
        return body.height;
      },
      getEye: () => body.eye(eyeScratch),
      getChest: () => body.chestPos(chestScratch),
      getAABB: () => body.getAABB(aabbScratch),
      shieldBlocks: (from, hit) => shieldBlocks(body, from, hit),
    };
    this.nav = new SwatNavigator(this.body, ctx, {
      enabled: () => DOOR_PUSH_STATES.has(this.state),
      someoneInSweep: (door) => this.someoneInSweep(door),
    });
    this.engage = new EngageBehavior(
      this.combat,
      id,
      this.body,
      bus,
      ctx,
      () => true,
      shielded ? SHIELD_MOBILITY : team.mobilityProfile,
      this.nav,
      {
        immediateFireOnEnter: true,
        immediateFireShots: 3,
        aimSettle: this.team.aimSettle,
        skipRetreatOnHit: () => this.shielded || this.state === 'rush',
      },
    );
  }

  /** 閉める扉板の通る範囲に、ほかの人がいるか。 */
  private someoneInSweep(door: Door): boolean {
    const within = (x: number, y: number, z: number): boolean =>
      Math.abs(y - door.sillY) < 1.2 && door.closingSweepsCircle(x, z, 0.32);
    const p = this.ctx.player;
    if (p.alive !== false && within(p.position.x, p.position.y, p.position.z)) return true;
    for (const o of this.team.otherHunterPositions(this)) if (within(o.x, o.y, o.z)) return true;
    for (const a of this.ctx.allies?.() ?? []) if (within(a.px, a.footY, a.pz)) return true;
    return door.closingSegments().some(([from, to]) => this.team.civilianInLine(from, to));
  }

  get alive(): boolean {
    return this.state !== 'down';
  }

  get leader(): SwatHunter | null {
    for (const m of this.cell) {
      if (m === this) return null;
      if (m.alive) return m;
    }
    return null;
  }

  private followerSlot(leader: SwatHunter): { slot: number; count: number } {
    let slot = 0;
    let count = 0;
    let passedLeader = false;
    for (const m of this.cell) {
      if (m === leader) {
        passedLeader = true;
        continue;
      }
      if (!passedLeader || !m.alive) continue;
      if (m === this) slot = count;
      count++;
    }
    return { slot, count };
  }

  getAABB() {
    return this.body.getAABB();
  }

  shieldBlocks(from: Vec3, hit: Vec3): boolean {
    return shieldBlocks(this.body, from, hit);
  }

  private mirrorT = 0;
  private breachMirrored = false;

  private mirrorBeforeBreach(dt: number, door: Door): boolean {
    if (this.breachMirrored) return false;
    if (this.mirrorT === 0) {
      if (!this.team.wantsMirror(this, door)) {
        this.breachMirrored = true;
        return false;
      }
      this.team.announceMirror(this);
    }
    this.mirrorT += dt;
    this.body.faceToward(door.centerX, door.centerZ);
    this.body.setPose('crouch');
    if (this.mirrorT < this.team.mirrorSec) return true;
    this.team.resolveMirror(this, door);
    this.breachMirrored = true;
    this.mirrorT = 0;
    this.body.setPose('stand');
    return false;
  }

  private clearBreachState(): void {
    if (this.breachDoor && this.breachMode === 'c2' && this.c2Phase === 'plant' && this.c2Timer > 0) {
      this.team.saveC2PlantProgress(this.breachDoor.id, this.c2Timer);
    }
    if (this.mirrorT > 0) this.body.setPose('stand');
    this.mirrorT = 0;
    this.breachMirrored = false;
    this.breachDoor = null;
    this.breachBarricade = null;
    this.breachApproach = null;
    this.breachWait = 0;
    this.breachMode = 'kick';
    this.c2Phase = 'approach';
    this.c2Timer = 0;
    this.c2BeepTimer = 0;
    this.c2Standoff = null;
  }

  setState(next: HunterState): void {
    if (this.state === 'down') return;
    if (this.state === next) return;
    const prevStateTime = this.stateTime;
    if (this.state === 'engage') {
      this.engage.exit();
      this.holdingFriendlyFire = false;
      this.friendlyBlockSec = 0;
      this.stepOutTarget = null;
    }
    if (this.state === 'rush') {
      this.body.setFlash(false);
      this.rushFlinch = 0;
    }
    if (this.state === 'stack') this.stackReady = false;
    if (this.state === 'pie') {
      this.pieDoor = null;
      this.pieSteps = [];
      this.pieStepIdx = 0;
      this.pieStepHold = 0;
      this.pieTimer = 0;
    }
    if (this.state === 'hunt') {
      this.huntingFlank = false;
      this.huntDoorPause = 0;
      this.huntPausedDoorId = null;
    }
    if (this.state === 'sweep') this.following = false;
    if (this.state === 'breach') {
      this.clearBreachState();
      this.body.setPose('stand');
    }
    this.body.setLean(0);
    this.state = next;
    this.stateTime = 0;
    if (!this.nav.onStair) this.nav.reset();
    if (next === 'challenge') {
      this.body.setPose('stand');
      this.lostSec = 0;
      this.challengeSec = 0;
      this.challengeNonLethalCalled = false;
    }
    if (next === 'engage') {
      this.body.setPose('stand');
      this.engage.enter(this.known);
    }
    if (next === 'rush') {
      this.body.setPose('stand');
      this.rushTimer = SWAT_RUSH_DURATION_SEC;
      this.rushFireCd = 0;
      this.rushFlinch = 0;
    }
    if (next === 'sweep') this.goalCell = null;
    if (next !== 'disarm' && this.disarmDoor) {
      this.disarmLeft.set(this.disarmDoor.id, Math.max(0.5, this.disarmSec - prevStateTime));
      this.team.abandonDisarm(this.disarmDoor);
      this.disarmDoor = null;
    }
  }

  takeHit(amount: number, from: Vec3): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      if (this.state === 'engage') this.engage.exit();
      this.clearBreachState();
      this.stackReady = false;
      this.holdingFriendlyFire = false;
      this.friendlyBlockSec = 0;
      this.stepOutTarget = null;
      this.pieDoor = null;
      this.state = 'down';
      this.optics.hide();
      this.body.setFlash(false);
      this.body.setShake(0);
      this.body.setLean(0);
      this.body.setPose('down');
      return true;
    }
    this.known = { x: from.x, y: resolveFloorY(from, this.ctx.rooms, 'gunshot'), z: from.z };
    this.body.faceToward(from.x, from.z);
    if (this.state === 'rush') {
      this.rushTarget = { ...this.known };
      this.rushFlinch = Math.min(this.combat.flinchSec, 0.08);
      if (this.rushFlinch > 0) this.body.setFlash(true);
      return false;
    }
    if (this.state !== 'engage') this.setState('engage');
    this.engage.onHit(this.known);
    return false;
  }

  onFlashed(sec: number): void {
    if (this.alive) this.blindLeft = Math.max(this.blindLeft, sec);
  }

  update(dt: number): void {
    this.body.tick(dt);
    if (!this.alive) return;
    this.nav.beginFrame();
    const sx = this.body.px;
    const sz = this.body.pz;
    this.updateInner(dt);
    this.enforceOneWayBarricades(sx, sz);
    this.trackMotion(sx, sz, dt);
  }

  private enforceOneWayBarricades(prevX: number, prevZ: number): void {
    if (!this.alive || this.state === 'staging') return;
    const arches = this.team.listArchBarricades();
    if (arches.length === 0) return;
    const px = this.body.px;
    const pz = this.body.pz;
    const fy = this.body.footY;
    const r = 0.32;
    for (const b of arches) {
      if (b.kind !== 'arch_one_way' || !b.aabb) continue;
      if (Math.abs(b.floorY - fy) > 0.85) continue;
      const a = b.aabb;
      const inBox =
        px >= a.min.x - r && px <= a.max.x + r && pz >= a.min.z - r && pz <= a.max.z + r;
      const dPrev = (prevX - b.center.x) * b.normal.x + (prevZ - b.center.z) * b.normal.z;
      const dCur = (px - b.center.x) * b.normal.x + (pz - b.center.z) * b.normal.z;
      const crossed =
        dPrev * dCur < 0 &&
        Math.hypot(px - b.center.x, pz - b.center.z) <= Math.max(1.0, (b.width ?? 1.4) / 2 + r);
      if (!inBox && !crossed) continue;
      const prevInBox =
        prevX >= a.min.x - r && prevX <= a.max.x + r && prevZ >= a.min.z - r && prevZ <= a.max.z + r;
      if (!prevInBox) {
        this.body.setPosition(prevX, prevZ, fy, false);
      } else {
        const side = dPrev >= 0 ? 1 : -1;
        this.body.setPosition(b.center.x + b.normal.x * side * 0.55, b.center.z + b.normal.z * side * 0.55, fy, false);
      }
      if (this.state !== 'breach' && this.state !== 'engage' && this.state !== 'disarm') {
        this.beginArchBreach(b);
      }
      return;
    }
  }

  resetHeading(): void {
    this.headX = -Math.sin(this.body.yawRad);
    this.headZ = -Math.cos(this.body.yawRad);
    this.scanBaseYaw = this.body.yawRad;
  }

  private trackMotion(sx: number, sz: number, dt: number): void {
    if (dt <= 0) return;
    const dx = this.body.px - sx;
    const dz = this.body.pz - sz;
    const d = Math.hypot(dx, dz);
    this.moveSpeedEst = d < 1.5 ? d / dt : 0;
    if (this.moveSpeedEst > HEADING_MIN_SPEED) {
      const k = 1 - Math.exp(-dt / HEADING_TAU);
      const hx = this.headX + (dx / d - this.headX) * k;
      const hz = this.headZ + (dz / d - this.headZ) * k;
      const l = Math.hypot(hx, hz);
      if (l > 1e-4) {
        this.headX = hx / l;
        this.headZ = hz / l;
      }
    }
    if (d > 0.004) {
      this.stillTime = 0;
      this.scanBaseYaw = this.body.yawRad;
    } else {
      this.stillTime += dt;
    }
  }

  private switchLookMode(want: 'travel' | 'watch' | 'scan', dt: number): 'travel' | 'watch' | 'scan' {
    this.lookModeTime += dt;
    if (want !== this.lookMode && this.lookModeTime >= LOOK_HOLD_SEC) {
      this.lookMode = want;
      this.lookModeTime = 0;
    }
    return this.lookMode;
  }

  private updateInner(dt: number): void {
    this.stateTime += dt;
    this.flashRetryCd = Math.max(0, this.flashRetryCd - dt);
    this.blockedWindow = Math.max(0, this.blockedWindow - dt);
    if (this.blockedWindow <= 0) this.blockedCount = 0;
    this.tickBlockedPortals(dt);
    this.tickSkipDoors(dt);
    this.tickAbandoned(dt);
    if (this.state === 'staging') return;
    if (!this.hasEntered && isIndoorPoint(this.ctx.rooms ?? [], this.body.px, this.body.pz, this.body.footY)) {
      this.hasEntered = true;
      this.assignedPortal = null;
    }
    if (this.blindLeft > 0) {
      this.blindLeft = Math.max(0, this.blindLeft - dt);
      this.body.setPose('crouch');
      this.body.setLean(0);
      this.body.setShake(Math.sin(this.blindLeft * 26) * 0.12);
      if (this.blindLeft <= 0) {
        this.body.setShake(0);
        this.body.setPose('stand');
      }
      return;
    }
    this.sense(dt);
    this.engage.tickAim(dt, this.sees ? (this.threat?.id ?? null) : null);
    if (
      this.state !== 'challenge' &&
      this.state !== 'engage' &&
      this.state !== 'rush' &&
      this.state !== 'disarm' &&
      this.state !== 'stack' &&
      this.state !== 'pie'
    ) {
      this.team.checkTraps(this);
    }
    if (this.hotHold && (this.state === 'sweep' || this.state === 'hunt')) {
      if (this.team.clock >= this.hotHold.until) this.hotHold = null;
      else {
        this.body.faceToward(this.hotHold.aim.x, this.hotHold.aim.z, 5 * dt);
        this.updateReadyPose();
        return;
      }
    }
    switch (this.state) {
      case 'stack':
        this.updateStack(dt);
        break;
      case 'pie':
        this.updatePie(dt);
        break;
      case 'entry':
        this.updateEntry(dt);
        break;
      case 'challenge':
        this.updateChallenge(dt);
        break;
      case 'engage':
        this.updateEngage(dt);
        break;
      case 'rush':
        this.updateRush(dt);
        break;
      case 'hunt':
        this.updateHunt(dt);
        break;
      case 'breach':
        this.updateBreach(dt);
        break;
      case 'disarm':
        this.updateDisarm(dt);
        break;
      case 'restrain':
        this.updateRestrain(dt);
        break;
      case 'sweep':
        this.updateSweep(dt);
        break;
    }
    if (this.preAim && (this.state === 'sweep' || this.state === 'hunt')) {
      if (this.team.clock >= this.preAim.until) this.preAim = null;
      else if (Math.hypot(this.preAim.pos.x - this.body.px, this.preAim.pos.z - this.body.pz) < 10) {
        this.body.faceToward(this.preAim.pos.x, this.preAim.pos.z, 3.2 * dt);
      }
    }
    this.updateReadyPose();
    const moved = Math.hypot(this.body.px - this.lastStepX, this.body.pz - this.lastStepZ);
    this.lastStepX = this.body.px;
    this.lastStepZ = this.body.pz;
    if (moved > 0.001 && moved < 1.5) {
      this.stepAccum += moved;
      const stealthMove =
        this.state === 'pie' || (this.state === 'entry' && this.entryGroup?.entryStyle === 'stealth');
      const stride =
        this.state === 'rush' || this.state === 'stack'
          ? SWAT_FOOTSTEP_STRIDE_FAST
          : stealthMove
            ? SWAT_FOOTSTEP_STRIDE_NORMAL * 1.25
            : SWAT_FOOTSTEP_STRIDE_NORMAL;
      if (this.stepAccum >= stride) {
        this.stepAccum -= stride;
        const heavy =
          !stealthMove && (this.shielded || this.state === 'rush' || this.state === 'stack' || this.state === 'breach');
        this.team.emitSwatFootstep({ x: this.body.px, y: this.body.footY, z: this.body.pz }, heavy);
      }
    }
  }

  private updateReadyPose(): void {
    if (this.sees || this.pepperThreat || this.state === 'challenge') {
      this.body.setReadyPose('high');
      return;
    }
    const fx = -Math.sin(this.body.yawRad);
    const fz = -Math.cos(this.body.yawRad);
    const wallClose = blockedAtFiltered(
      this.ctx.colliders,
      this.body.px + fx * 0.55,
      this.body.pz + fz * 0.55,
      0.18,
      this.body.footY,
    );
    this.selfPosTmp.x = this.body.px;
    this.selfPosTmp.y = this.body.footY;
    this.selfPosTmp.z = this.body.pz;
    const low = shouldUseLowReady(
      this.selfPosTmp,
      this.body.yawRad,
      this.team.otherHunterPositions(this),
      wallClose,
    );
    this.body.setReadyPose(low ? 'low' : 'high');
  }

  private faceStackSector(dt: number, door: Door | null): void {
    const group = this.entryGroup;
    if (group?.cqb) {
      const rankInfo = this.slotIndex >= 0 ? group.ranks[this.slotIndex] : undefined;
      const rank = rankInfo ? rankInfo.rank : this.entryOrder;
      const side: -1 | 1 = rankInfo ? rankInfo.side : this.formSide === 1 ? 1 : -1;
      const look = computeStackLookPoint(group.cqb, this.entryOrder, group.members.length, rank, side);
      this.body.faceToward(look.x, look.z, 5 * dt);
    } else if (door) {
      this.body.faceToward(door.centerX, door.centerZ, 5 * dt);
    }
  }

  private updateStack(dt: number): void {
    const slot = this.stackSlot;
    const portal = this.assignedPortal;
    if (!slot || !portal) {
      this.setState('sweep');
      return;
    }
    if (!this.sees && !this.pepperThreat && this.team.tryShootBarricade(this, dt)) return;
    const door = this.team.doorById(portal.id);
    const dist = Math.hypot(this.body.px - slot.x, this.body.pz - slot.z);
    if (this.stackReady || dist <= 0.55) {
      this.stackReady = true;
      this.faceStackSector(dt, door);
      return;
    }
    const res = this.nav.step(slot, this.combat.moveSpeed * 1.15, dt, {
      canOpenDoors: false,
      canUseStairs: false,
      faceTravel: true,
      arriveDist: 0.45,
      smooth: NAV_SMOOTH,
    });
    if (res === 'arrived') {
      this.stackReady = true;
      this.faceStackSector(dt, door);
    } else if (res === 'blocked') {
      const distOut = Math.hypot(this.body.px - portal.outside.x, this.body.pz - portal.outside.z);
      if (distOut <= 2.2) {
        this.stackReady = true;
        this.faceStackSector(dt, door);
      }
    }
  }

  beginPie(group: EntryGroup, door: Door): void {
    this.entryGroup = group;
    this.pieDoor = door;
    this.pieDone = false;
    this.pieTimer = 0;
    this.pieStepIdx = 0;
    this.pieStepHold = 0;
    const rankInfo = this.slotIndex >= 0 ? group.ranks[this.slotIndex] : undefined;
    const side: -1 | 1 = rankInfo ? rankInfo.side : this.formSide === 1 ? 1 : -1;
    const passable = new Set<Collider>(door.colliders);
    this.pieSteps =
      group.cqb && group.room
        ? planDoorPieArc(group.cqb, cqbRoomFromRoomDef(group.room), side, {
            isStandable: (p) => !blockedAtFiltered(this.ctx.colliders, p.x, p.z, 0.3, p.y, passable),
          })
        : [];
    if (door.angle < door.peekAngle - 2) {
      this.piePhase = 'peek';
      door.command(door.peekAngle, false, this.body.px, this.body.pz);
    } else if (door.angle < 55) {
      this.piePhase = 'open';
      door.command(door.maxAngle, false, this.body.px, this.body.pz);
    } else {
      this.piePhase = 'arc';
    }
    this.setState('pie');
  }

  private updatePie(dt: number): void {
    const group = this.entryGroup;
    const door = this.pieDoor;
    if (!group || !door || !group.cqb || group.phase !== 'pie') {
      this.pieDone = true;
      this.body.setLean(0);
      return;
    }
    if (this.stateTime >= PIE_TIMEOUT_SEC) {
      this.pieDone = true;
      this.body.setLean(0);
      return;
    }
    const cqb = group.cqb;
    if (this.piePhase === 'peek') {
      const look = fromPortalFrame(cqb, 0, 1.8);
      this.body.faceToward(look.x, look.z, 5 * dt);
      const uPos = toPortalFrame(cqb, { x: this.body.px, z: this.body.pz }).u;
      const crackAxis: -1 | 0 | 1 = Math.abs(uPos) > 0.12 ? (uPos > 0 ? -1 : 1) : 0;
      this.body.setLean(portalLeanToBodyLean(cqb, this.body.yawRad, crackAxis));
      if (door.angle >= Math.min(door.peekAngle, door.maxAngle) - 3 || !door.isMoving) {
        this.pieTimer += dt;
        if (this.pieTimer >= PIE_PEEK_HOLD_SEC) {
          door.command(door.maxAngle, false, this.body.px, this.body.pz);
          this.piePhase = 'open';
          this.pieTimer = 0;
        }
      }
      return;
    }
    if (this.piePhase === 'open') {
      const look = fromPortalFrame(cqb, 0, 2.2);
      this.body.faceToward(look.x, look.z, 5 * dt);
      const uPos = toPortalFrame(cqb, { x: this.body.px, z: this.body.pz }).u;
      const crackAxis: -1 | 0 | 1 = Math.abs(uPos) > 0.12 ? (uPos > 0 ? -1 : 1) : 0;
      this.body.setLean(portalLeanToBodyLean(cqb, this.body.yawRad, crackAxis));
      this.pieTimer += dt;
      if (door.angle >= Math.min(55, door.maxAngle - 5) || this.pieTimer >= 1.8) {
        this.piePhase = 'arc';
        this.pieStepIdx = 0;
        this.pieStepHold = 0;
      }
      return;
    }
    if (this.pieStepIdx >= this.pieSteps.length) {
      this.pieDone = true;
      this.body.setLean(0);
      return;
    }
    const step = this.pieSteps[this.pieStepIdx]!;
    const dist = Math.hypot(step.pos.x - this.body.px, step.pos.z - this.body.pz);
    if (dist > 0.28) {
      const res = this.nav.step(step.pos, this.combat.moveSpeed * STEALTH_ENTRY_SPEED_MUL, dt, {
        canOpenDoors: false,
        canUseStairs: false,
        faceTravel: false,
        arriveDist: 0.25,
        smooth: NAV_SMOOTH,
      });
      this.body.faceToward(step.look.x, step.look.z, 5.5 * dt);
      this.body.setLean(portalLeanToBodyLean(cqb, this.body.yawRad, step.portalLeanAxis));
      if (res === 'blocked') {
        this.pieStepIdx++;
        this.pieStepHold = 0;
      }
    } else {
      this.body.faceToward(step.look.x, step.look.z, 5.5 * dt);
      this.body.setLean(portalLeanToBodyLean(cqb, this.body.yawRad, step.portalLeanAxis));
      this.pieStepHold += dt;
      if (this.pieStepHold >= PIE_STEP_HOLD_SEC) {
        this.pieStepIdx++;
        this.pieStepHold = 0;
      }
    }
  }

  private updateEntry(dt: number): void {
    const group = this.entryGroup;
    if (!group || group.phase === 'done') {
      this.setState('sweep');
      return;
    }
    if (group.phase === 'breach' || !group.plans) {
      this.body.faceToward(group.portal.inside.x, group.portal.inside.z, 5 * dt);
      return;
    }
    const plan = this.entryPlan;
    if (!plan || plan.waypoints.length === 0) {
      this.setState('sweep');
      return;
    }

    const now = this.team.clock;
    if (this.entryStartAt === null) {
      let pred: SwatHunter | null = null;
      for (const m of group.members) {
        if (!m.alive || m.entryOrder >= this.entryOrder) continue;
        if (!pred || m.entryOrder > pred.entryOrder) pred = m;
      }
      let canGo = false;
      if (!pred) {
        canGo = true;
      } else if (pred.state !== 'entry') {
        canGo = pred.entryStartAt === null || now - pred.entryStartAt >= ENTRY_STAGGER_SEC;
      } else if (pred.entryStartAt !== null) {
        const elapsed = now - pred.entryStartAt;
        canGo = (pred.entryCrossed && elapsed >= ENTRY_STAGGER_SEC) || elapsed >= ENTRY_FAILSAFE_SEC;
      }
      if (!canGo) {
        this.body.faceToward(group.portal.inside.x, group.portal.inside.z, 5 * dt);
        return;
      }
      this.entryStartAt = now;
    }

    if (!this.entryCrossed && group.cqb) {
      const { v } = toPortalFrame(group.cqb, { x: this.body.px, z: this.body.pz });
      if (v >= ENTRY_CROSS_DEPTH) this.entryCrossed = true;
    }

    if (this.entryWp < plan.waypoints.length && now - this.entryStartAt > ENTRY_TIMEOUT_SEC) {
      if (this.entryCrossed) {
        this.entryWp = plan.waypoints.length;
        this.entryHold = 0;
      } else {
        this.setState('sweep');
        return;
      }
    }

    if (this.entryWp < plan.waypoints.length) {
      const wp = plan.waypoints[this.entryWp]!;
      const isLast = this.entryWp === plan.waypoints.length - 1;
      const speedMul = group.entryStyle === 'stealth' ? STEALTH_ENTRY_SPEED_MUL : 1.1;
      const res = this.nav.step(wp, this.combat.moveSpeed * speedMul, dt, {
        canOpenDoors: false,
        canUseStairs: false,
        faceTravel: false,
        arriveDist: ENTRY_WP_ARRIVE,
        smooth: isLast ? NAV_SMOOTH : NAV_SMOOTH_PASS,
      });
      const lookPt =
        this.entryWp === 0 && !this.entryCrossed && group.cqb
          ? fromPortalFrame(group.cqb, -plan.side * 1.5, 2.5)
          : plan.rank === 0 && this.entryWp < plan.waypoints.length - 1
            ? plan.hardCornerLook
            : plan.look;
      this.body.faceToward(lookPt.x, lookPt.z, 5.5 * dt);
      if (res === 'arrived') {
        this.entryWp++;
        if (this.entryWp >= plan.waypoints.length) this.entryHold = 0;
      } else if (res === 'blocked') {
        if (isLast) {
          this.entryWp = plan.waypoints.length;
          this.entryHold = 0;
        } else {
          this.entryWp++;
        }
      }
      return;
    }

    this.body.faceToward(plan.look.x, plan.look.z, 4 * dt);
    const prevHold = this.entryHold;
    this.entryHold += dt;
    if (prevHold === 0 || Math.floor(prevHold / 0.25) !== Math.floor(this.entryHold / 0.25)) {
      this.team.markEntryLookSector(this, plan.look);
    }
    if (this.entryHold >= ENTRY_POD_HOLD_SEC) {
      this.assignedPortal = null;
      this.setState('sweep');
    }
  }

  get seesThreat(): boolean {
    return this.sees || this.challengePlayerPoint !== null;
  }

  private sense(dt: number): void {
    const prevThreatId = this.threat?.id ?? null;
    this.sees = false;
    this.threat = null;
    this.pepperThreat = null;
    this.challengePlayerPoint = null;
    this.holdingFriendlyFire = false;
    this.acquiring = false;
    const p = this.ctx.player;
    if (p.alive === false) return;
    const engaged = this.state === 'engage' || this.state === 'rush' || this.state === 'challenge';
    const range =
      (engaged ? this.combat.engageRange : this.team.playerCrouching ? VISION_RANGE_CROUCH : VISION_RANGE) *
      this.team.visionRangeMul;
    const eyeY = this.body.footY + 1.55;
    const threat = findNearestVisibleThreat(this.ctx, this.body.px, this.body.pz, eyeY, range, prevThreatId);
    if (!threat) {
      this.spotTimer = Math.max(0, this.spotTimer - dt);
      this.aimAtMeSec = Math.max(0, this.aimAtMeSec - dt * 2);
      return;
    }
    // 膠着中: 窓越しに容疑者が見えても、照準を向けられても交戦を始めない（建物に踏み込むか誰かが撃つまで）
    const standoff = this.ctx.standoff?.() ?? null;
    if (standoff) {
      const eye = this.standoffEyeTmp;
      eye.x = this.body.px;
      eye.y = eyeY;
      eye.z = this.body.pz;
      if (standoff.holdsFire(eye, threat.point)) {
        this.spotTimer = Math.max(0, this.spotTimer - dt);
        this.aimAtMeSec = Math.max(0, this.aimAtMeSec - dt * 2);
        return;
      }
    }
    if (!engaged) {
      const dx = threat.x - this.body.px;
      const dz = threat.z - this.body.pz;
      const d = Math.hypot(dx, dz);
      const fx = -Math.sin(this.body.yawRad);
      const fz = -Math.cos(this.body.yawRad);
      if (d > 1.2 && (dx * fx + dz * fz) / d < Math.cos((this.team.visionFovDeg / 2) * DEG2RAD)) {
        this.spotTimer = Math.max(0, this.spotTimer - dt);
        return;
      }
      this.acquiring = true;
      this.spotTimer += dt;
      let react = this.team.reactionSec + (this.state === 'restrain' && this.restrainRole === 'cuff' ? RESTRAIN_REACT_PENALTY : 0);
      const pa = this.preAim;
      if (
        pa &&
        this.team.clock < pa.until &&
        Math.hypot(threat.x - pa.pos.x, threat.z - pa.pos.z) < HOT_PREAIM_RADIUS &&
        Math.abs(p.position.y - pa.pos.y) < 1.8
      ) {
        react = Math.min(react, HOT_PREAIM_REACT_SEC);
      }
      if (this.spotTimer < react) return;
      this.spotTimer = 0;
      this.known = { x: threat.x, y: p.position.y, z: threat.z };

      if (threat.isPlayer && (!this.team.playerHostile || this.team.playerSurrendering || this.team.playerSurrendered)) {
        this.challengePlayerPoint = threat.point;
        this.setState('challenge');
        if (this.team.playerSurrendering || this.team.playerSurrendered) {
          this.team.onPlayerSurrenderSpotted(this);
        } else {
          this.team.onChallengeContact(this, this.known);
        }
        return;
      }

      this.team.onContact(this, this.known);
      if (this.state !== 'rush') this.setState('engage');
    }

    this.known = { x: threat.x, y: p.position.y, z: threat.z };
    this.team.shareSighting(this.known);

    if (threat.isPlayer) {
      if (this.team.playerSurrendering || this.team.playerSurrendered) {
        this.challengePlayerPoint = threat.point;
        this.aimAtMeSec = 0;
        if (this.state !== 'challenge') {
          this.setState('challenge');
          this.team.onPlayerSurrenderSpotted(this);
        }
        return;
      }
      if (!this.team.playerHostile) {
        this.challengePlayerPoint = threat.point;
        const pyaw = this.team.playerYawRad;
        const pfx = -Math.sin(pyaw);
        const pfz = -Math.cos(pyaw);
        const toMeX = this.body.px - threat.x;
        const toMeZ = this.body.pz - threat.z;
        const toMeD = Math.hypot(toMeX, toMeZ);
        const aimingAtMe = toMeD > 0.1 && (pfx * toMeX + pfz * toMeZ) / toMeD >= Math.cos(HOSTILE_AIM_DEG * DEG2RAD);
        if (aimingAtMe) this.aimAtMeSec += dt;
        else this.aimAtMeSec = Math.max(0, this.aimAtMeSec - dt * 1.5);

        if (this.aimAtMeSec >= HOSTILE_AIM_SEC) {
          this.team.markPlayerHostile('aim');
          this.team.onContact(this, this.known);
          this.setState('engage');
        } else {
          if (this.state !== 'challenge') {
            this.setState('challenge');
            this.team.onChallengeContact(this, this.known);
          }
          return;
        }
      } else if (this.state === 'challenge') {
        this.setState('engage');
      }
    }

    const from = { x: this.body.px, y: eyeY, z: this.body.pz };
    if (this.team.civilianInLine(from, threat.point) || this.team.coveredByHostage(this.body.px, this.body.pz)) {
      if (threat.id === 'player') this.pepperThreat = threat.point;
      return;
    }
    if (this.team.friendlyInLine(this, from, threat.point)) {
      this.holdingFriendlyFire = true;
      return;
    }
    this.sees = true;
    this.threat = threat;
  }

  private updateChallenge(dt: number): void {
    const seesPlayer = this.challengePlayerPoint !== null;
    if (seesPlayer) this.lostSec = 0;
    else this.lostSec += dt;
    const k = this.known ?? this.team.lastSighting;
    if (k) this.body.faceToward(k.x, k.z, 6 * dt);

    if (this.team.playerSurrendered) {
      this.team.onPlayerArrestMove(this);
      if (k) {
        const dist = Math.hypot(k.x - this.body.px, k.z - this.body.pz);
        if (dist > 1.35) {
          this.nav.step(k, this.combat.moveSpeed * 0.85, dt, {
            canOpenDoors: true,
            canUseStairs: true,
            faceTravel: false,
            arriveDist: 1.25,
            smooth: NAV_SMOOTH,
          });
          this.body.faceToward(k.x, k.z, 6 * dt);
        } else {
          this.body.setPose('crouch');
        }
      }
      return;
    }

    if (this.team.playerSurrendering) {
      this.challengeSec = 0;
      this.body.setPose('stand');
      return;
    }

    if (this.team.playerHostile && seesPlayer) {
      this.setState('engage');
      return;
    }

    if (seesPlayer && k) {
      this.challengeSec += dt;
      const dist = Math.hypot(k.x - this.body.px, k.z - this.body.pz);
      if (dist > CHALLENGE_HOLD_DIST + 1.2) {
        this.nav.step(k, this.combat.moveSpeed * 0.65, dt, {
          canOpenDoors: false,
          canUseStairs: false,
          faceTravel: false,
          arriveDist: CHALLENGE_HOLD_DIST,
          smooth: NAV_SMOOTH,
        });
        this.body.faceToward(k.x, k.z, 6 * dt);
      } else if (this.moveSpeedEst < 0.25) {
        const lean = computeCornerLean(
          { x: this.body.px, y: this.body.footY, z: this.body.pz },
          this.body.yawRad,
          (x, z) => blockedAtFiltered(this.ctx.colliders, x, z, 0.2, this.body.footY),
        );
        this.body.setLean(lean);
      }

      this.pepperCd = Math.max(0, this.pepperCd - dt);
      if (this.challengeSec >= CHALLENGE_GRACE_SEC && this.challengePlayerPoint) {
        if (!this.challengeNonLethalCalled) {
          this.challengeNonLethalCalled = true;
          this.team.onChallengeLessLethal(this);
        }
        if (this.pepperCd <= 0) {
          this.pepperCd = SWAT_PEPPER_INTERVAL * 1.4;
          this.team.firePepper(this, this.challengePlayerPoint);
        }
      }
      return;
    }

    if (this.lostSec >= CHALLENGE_LOST_SEC) {
      this.setState('sweep');
    }
  }

  private updateEngage(dt: number): void {
    if (this.sees || this.pepperThreat) this.lostSec = 0;
    else this.lostSec += dt;
    const k = this.known ?? this.team.lastSighting;

    let steppingOut = false;
    if (this.holdingFriendlyFire) {
      this.friendlyBlockSec += dt;
      this.lostSec = Math.min(this.lostSec, 1.0);
      if (this.friendlyBlockSec >= FRIENDLY_STEP_OUT_SEC && k) {
        if (!this.stepOutTarget) {
          const targetPt: Vec3 = { x: k.x, y: k.y + 1.1, z: k.z };
          this.stepOutTarget = computeStepOutPoint(
            { x: this.body.px, y: this.body.footY, z: this.body.pz },
            k,
            (p) => !blockedAtFiltered(this.ctx.colliders, p.x, p.z, 0.3, p.y),
            (p) =>
              !this.team.friendlyInLine(this, { x: p.x, y: p.y + 1.55, z: p.z }, targetPt) &&
              hasLineOfSight(this.ctx.colliders, { x: p.x, y: p.y + 1.55, z: p.z }, targetPt),
          );
        }
        if (this.stepOutTarget) {
          steppingOut = true;
          const res = this.nav.step(this.stepOutTarget, this.combat.moveSpeed * 0.9, dt, {
            canOpenDoors: false,
            canUseStairs: false,
            faceTravel: false,
            arriveDist: 0.25,
            smooth: NAV_SMOOTH,
          });
          this.body.faceToward(k.x, k.z, 6 * dt);
          if (res === 'arrived' || res === 'blocked') this.stepOutTarget = null;
        }
      }
    } else {
      this.friendlyBlockSec = 0;
      this.stepOutTarget = null;
    }

    if (!steppingOut) {
      this.engage.update(dt, k, this.sees, this.threat);
    }

    if (!steppingOut && this.moveSpeedEst < 0.25) {
      const lean = computeCornerLean(
        { x: this.body.px, y: this.body.footY, z: this.body.pz },
        this.body.yawRad,
        (x, z) => blockedAtFiltered(this.ctx.colliders, x, z, 0.2, this.body.footY),
      );
      this.body.setLean(lean);
    } else {
      this.body.setLean(0);
    }

    this.pepperCd = Math.max(0, this.pepperCd - dt);
    if (!this.sees && this.pepperThreat && this.pepperCd <= 0) {
      this.pepperCd = SWAT_PEPPER_INTERVAL * (0.8 + Math.random() * 0.5);
      this.lostSec = 0;
      this.body.faceToward(this.pepperThreat.x, this.pepperThreat.z);
      this.team.firePepper(this, this.pepperThreat);
    }
    this.suppressCd = Math.max(0, this.suppressCd - dt);
    if (
      !this.sees &&
      !this.pepperThreat &&
      !this.holdingFriendlyFire &&
      k &&
      this.lostSec >= SWAT_SUPPRESS_START_SEC &&
      this.lostSec <= SWAT_SUPPRESS_END_SEC
    ) {
      if (this.lostSec >= 0.6) this.team.tryFlash(this, k);
      if (!this.team.tryShootBarricade(this, dt) && this.suppressCd <= 0) {
        this.suppressCd = SWAT_SUPPRESS_INTERVAL * (0.8 + Math.random() * 0.5);
        this.team.suppress(this, k);
      }
    }
    if (!this.sees && this.lostSec >= ENGAGE_LOST_SEC) {
      this.huntTarget = k ? { ...k } : null;
      this.setState(this.huntTarget ? 'hunt' : 'sweep');
    }
  }

  private updateRush(dt: number): void {
    this.rushTimer -= dt;
    if (this.rushTimer <= 0) {
      this.huntTarget = this.rushTarget ? { ...this.rushTarget } : null;
      this.setState(this.sees ? 'engage' : this.huntTarget ? 'hunt' : 'sweep');
      return;
    }
    if (this.rushFlinch > 0) {
      this.rushFlinch -= dt;
      if (this.rushFlinch <= 0) this.body.setFlash(false);
      return;
    }
    if (this.sees && this.known) {
      this.rushTarget = { ...this.known };
    } else if (this.team.lastSighting && this.team.lastSightingAge < 1.5) {
      this.rushTarget = { ...this.team.lastSighting };
    }
    const goal = this.rushTarget;
    if (!goal) {
      this.setState('sweep');
      return;
    }
    const speed = this.shielded ? SWAT_SHIELD_RUSH_SPEED : lerp(SWAT_RUSH_SPEED_MIN, SWAT_RUSH_SPEED_MAX, this.team.currentPressure);
    const route = this.initialEntryRoute(goal, 'attack');
    if (route) {
      this.followEntry(route, dt, speed / this.combat.moveSpeed);
    } else {
      if (this.entryPhase) {
        this.entryPhase = null;
        this.entryRouteId = null;
        this.nav.reset();
      }
      if (!this.sees && this.checkBlockedRoute(goal, dt) === true) return;
      const res = this.nav.step(goal, speed, dt, {
        canOpenDoors: true,
        canUseStairs: true,
        faceTravel: !this.sees,
        arriveDist: 1.4,
      });
      if (res === 'blocked') {
        this.noteBlocked();
        if (this.tryBeginBreach(goal)) return;
      }
    }
    this.rushFireCd = Math.max(0, this.rushFireCd - dt);
    this.pepperCd = Math.max(0, this.pepperCd - dt);
    if (this.sees && this.threat) {
      if (this.threat.isPlayer && (!this.team.playerHostile || this.team.playerSurrendering || this.team.playerSurrendered)) {
        this.setState('challenge');
        return;
      }
      this.body.faceToward(this.threat.x, this.threat.z);
      if (this.engage.ammoLeft <= 0) {
        this.setState('engage');
        return;
      }
      if (this.rushFireCd <= 0) {
        this.engage.fireAt(this.threat, this.known);
        this.rushFireCd = this.combat.fireInterval;
      }
    } else if (!this.sees && this.pepperThreat && this.pepperCd <= 0) {
      this.pepperCd = SWAT_PEPPER_INTERVAL * (0.8 + Math.random() * 0.5);
      this.body.faceToward(this.pepperThreat.x, this.pepperThreat.z);
      this.team.firePepper(this, this.pepperThreat);
    }
  }

  private updateHunt(dt: number): void {
    if (this.confineHuntToRoom(dt)) return;
    const t = this.huntTarget;
    if (!t) {
      this.setState('sweep');
      return;
    }
    if (!this.sees && !this.pepperThreat) this.team.tryShootBarricade(this, dt);
    const route = this.initialEntryRoute(t, 'attack');
    if (route) {
      this.followEntry(route, dt, HUNT_SPEED);
      if (this.stateTime > 45) {
        this.abandonTarget(t);
        this.huntTarget = null;
        this.setState('sweep');
      }
      return;
    }
    if (this.entryPhase) {
      this.entryPhase = null;
      this.entryRouteId = null;
      this.nav.reset();
    }
    this.team.tryFlash(this, t);
    const blockedRoute = this.checkBlockedRoute(t, dt);
    if (blockedRoute === true) return;
    if (blockedRoute === 'unreachable') {
      this.abandonTarget(t);
      this.huntTarget = null;
      this.setState('sweep');
      return;
    }
    if (this.huntDoorPause > 0) {
      this.huntDoorPause = Math.max(0, this.huntDoorPause - dt);
      const d = this.huntPausedDoorId ? this.team.doorById(this.huntPausedDoorId) : null;
      if (d) this.body.faceToward(d.centerX, d.centerZ, 5 * dt);
      return;
    }
    for (const door of this.ctx.doors?.doors ?? []) {
      if (door.locked || door.angle > 5 || door.id === this.huntPausedDoorId) continue;
      if (Math.abs(door.sillY - this.body.footY) > 0.75) continue;
      if (Math.hypot(door.centerX - this.body.px, door.centerZ - this.body.pz) < 1.65) {
        this.huntPausedDoorId = door.id;
        this.huntDoorPause = HUNT_DOOR_PAUSE_SEC;
        this.body.faceToward(door.centerX, door.centerZ, 5 * dt);
        return;
      }
    }
    const res = this.nav.step(t, this.combat.moveSpeed * HUNT_SPEED, dt, {
      canOpenDoors: true,
      canUseStairs: true,
      faceTravel: true,
      arriveDist: 1.4,
      smooth: NAV_SMOOTH,
    });
    if (res === 'blocked') {
      this.noteBlocked();
      if (this.tryBeginBreach(t)) return;
    }
    if (res === 'arrived' && this.huntingFlank) {
      this.huntingFlank = false;
      if (this.team.lastSighting && this.team.lastSightingAge < 10) {
        this.huntTarget = { ...this.team.lastSighting };
        this.stateTime = 0;
        return;
      }
    }
    if (res !== 'moving' || this.stateTime > 30) {
      if (res === 'arrived') this.team.markRoomAt(this.body.px, this.body.pz, this.body.footY);
      else this.abandonTarget(t);
      this.huntTarget = null;
      this.setState('sweep');
    }
  }

  private confineHuntToRoom(dt: number): boolean {
    const room = this.team.unclearedIndoorRoom(this);
    if (!room) return false;
    const target = this.huntTarget;
    const destId = target ? this.team.indoorRoomAt(target.x, target.z, target.y)?.id : null;
    if (this.huntingFlank || !target || destId !== room.id) {
      this.huntingFlank = false;
      this.huntTarget = null;
      this.setState('sweep');
      this.updateSweep(dt);
      return true;
    }
    if (!this.sees && !this.pepperThreat) this.team.tryShootBarricade(this, dt);
    const res = this.nav.step(target, this.combat.moveSpeed * HUNT_SPEED, dt, {
      canOpenDoors: false,
      canUseStairs: false,
      faceTravel: !this.acquiring,
      arriveDist: 1.4,
      smooth: NAV_SMOOTH,
    });
    if (res === 'blocked') this.noteBlocked();
    if (res !== 'moving' || this.stateTime > 30) {
      if (res === 'arrived') this.team.markRoomAt(this.body.px, this.body.pz, this.body.footY);
      else this.abandonTarget(target);
      this.huntTarget = null;
      this.setState('sweep');
    }
    return true;
  }

  private initialEntryRoute(goal: Vec3, mode: 'hold' | 'attack'): EntryRoute | null {
    if (this.hasEntered) return null;
    const route = this.team.routeFrom(
      this.body.px,
      this.body.pz,
      this.body.footY,
      goal,
      this.assignedPortal?.id,
      mode,
      this.blockedPortals,
      this.entryPhase,
      this.entryRouteId,
    );
    return route.phase !== 'direct' ? route : null;
  }

  private followEntry(route: EntryRoute, dt: number, speedScale: number): void {
    if (this.entryRouteId !== route.entryId) {
      this.entryRouteId = route.entryId;
      this.nav.reset();
    }
    this.entryPhase = route.phase;
    const door = route.entryId ? this.team.doorById(route.entryId) : null;
    if (door?.locked) {
      const near =
        Math.hypot(this.body.px - door.centerX, this.body.pz - door.centerZ) < 2.3 &&
        Math.abs(this.body.footY - door.sillY) < 0.85;
      if (near && this.tryBeginBreach(route.dest, door.id)) return;
    }
    const res = this.nav.step(route.dest, this.combat.moveSpeed * speedScale, dt, {
      canOpenDoors: true,
      canUseStairs: true,
      faceTravel: true,
      arriveDist: 0.55,
      smooth: route.phase === 'approach' ? NAV_SMOOTH_PASS : NAV_SMOOTH,
    });
    if (res === 'blocked') {
      this.noteBlocked();
      this.noteEntryBlocked(route.entryId);
      if (door) this.tryBeginBreach(route.dest, door.id);
    }
  }

  beginRestrain(target: RestrainTarget, role: 'cuff' | 'cover'): void {
    this.restrainTarget = target;
    this.restrainRole = role;
    this.huntTarget = null;
    this.setState('restrain');
  }

  endRestrain(): void {
    this.restrainTarget = null;
    this.body.setPose('stand');
    if (this.state === 'restrain') this.setState('sweep');
  }

  engageFrom(pos: Vec3): void {
    if (!this.alive) return;
    this.known = { x: pos.x, y: pos.y, z: pos.z };
    this.body.setPose('stand');
    this.body.faceToward(pos.x, pos.z);
    this.team.shareSighting(this.known);
    this.setState('engage');
  }

  private updateRestrain(dt: number): void {
    const t = this.restrainTarget;
    if (!t || !t.alive || !t.surrendered || this.stateTime > RESTRAIN_GIVEUP_SEC) {
      this.endRestrain();
      return;
    }
    const dx = t.px - this.body.px;
    const dz = t.pz - this.body.pz;
    const dist = Math.hypot(dx, dz);
    const goal = { x: t.px, y: t.footY, z: t.pz };
    const want = this.restrainRole === 'cuff' ? RESTRAIN_REACH - 0.25 : RESTRAIN_COVER_DIST;
    if (dist > want || Math.abs(t.footY - this.body.footY) > 0.75) {
      if (this.checkBlockedRoute(goal, dt) === true) return;
      const res = this.nav.step(goal, this.combat.moveSpeed * HUNT_SPEED, dt, {
        canOpenDoors: true,
        canUseStairs: true,
        faceTravel: true,
        arriveDist: want,
        smooth: NAV_SMOOTH,
      });
      if (res === 'blocked') {
        this.noteBlocked();
        this.endRestrain();
      }
      return;
    }
    if (this.restrainRole === 'cuff') {
      this.body.faceToward(t.px, t.pz, 5 * dt);
      this.body.setPose('crouch');
    } else {
      const yaw = Math.atan2(dx, dz);
      this.scanAround(dt, yaw);
    }
  }

  resetPlanning(): void {
    this.skipDoors.clear();
    this.skipDoorLeft.clear();
    this.blockedPortals.clear();
    this.routeWaitSec = 0;
    this.routeCheckCd = 0;
    this.goalCell = null;
    this.goalTime = 0;
    this.entryPhase = null;
    this.entryRouteId = null;
    this.huntingFlank = false;
    if (this.state === 'hunt') {
      this.huntTarget = null;
      this.setState('sweep');
    } else if (!this.nav.onStair) this.nav.reset();
  }

  abandonTarget(p: Vec3): void {
    if (this.abandoned.length >= 6) this.abandoned.shift();
    this.abandoned.push({ x: p.x, y: p.y, z: p.z, left: ABANDON_TTL_SEC });
  }

  isAbandoned(p: Vec3): boolean {
    for (const a of this.abandoned) {
      if (Math.abs(a.y - p.y) < 1.2 && Math.hypot(a.x - p.x, a.z - p.z) < ABANDON_RADIUS) return true;
    }
    return false;
  }

  private tickAbandoned(dt: number): void {
    for (let i = this.abandoned.length - 1; i >= 0; i--) {
      this.abandoned[i]!.left -= dt;
      if (this.abandoned[i]!.left <= 0) this.abandoned.splice(i, 1);
    }
  }

  private skipDoor(id: string): void {
    this.skipDoors.add(id);
    this.skipDoorLeft.set(id, SKIP_DOOR_TTL_SEC);
  }

  private tickSkipDoors(dt: number): void {
    if (this.skipDoorLeft.size === 0) return;
    for (const [id, left] of this.skipDoorLeft) {
      if (left - dt <= 0) {
        this.skipDoorLeft.delete(id);
        this.skipDoors.delete(id);
      } else this.skipDoorLeft.set(id, left - dt);
    }
  }

  private checkBlockedRoute(goal: Vec3, dt: number): boolean | 'unreachable' {
    this.routeCheckCd -= dt;
    if (this.routeCheckCd > 0) return this.routeWaitSec > 0 && this.routeWaitSec < ROUTE_BREACH_WAIT_SEC ? this.waitingForBreach(dt) : false;
    this.routeCheckCd = ROUTE_CHECK_SEC + Math.random() * 0.4;
    const plan = this.team.planRoute({ x: this.body.px, y: this.body.footY, z: this.body.pz }, goal, this.skipDoors);
    if (plan.reachable) {
      this.routeWaitSec = 0;
      return false;
    }
    if (plan.barricade) {
      if (this.team.isBarricadeBeingBreached(plan.barricade.id, this)) {
        this.routeWaitSec = Math.max(this.routeWaitSec, 0.01);
        return this.waitingForBreach(dt);
      }
      if (this.beginArchBreach(plan.barricade)) {
        this.routeWaitSec = 0;
        return true;
      }
      return false;
    }
    if (!plan.door) return 'unreachable';
    if (this.team.isDoorBeingBreached(plan.door.id, this)) {
      this.routeWaitSec = Math.max(this.routeWaitSec, 0.01);
      return this.waitingForBreach(dt);
    }
    if (this.tryBeginBreach(goal, plan.door.id)) {
      this.routeWaitSec = 0;
      return true;
    }
    return false;
  }

  private waitingForBreach(dt: number): boolean {
    this.routeWaitSec += dt;
    if (this.routeWaitSec >= ROUTE_BREACH_WAIT_SEC) {
      this.routeWaitSec = 0;
      return false;
    }
    this.scanAround(dt, this.scanBaseYaw);
    return true;
  }

  private tickBlockedPortals(dt: number): void {
    if (this.blockedPortals.size === 0) return;
    for (const [id, left] of this.blockedPortals) {
      const next = left - dt;
      if (next <= 0) this.blockedPortals.delete(id);
      else this.blockedPortals.set(id, next);
    }
  }

  private noteEntryBlocked(entryId: string | null): void {
    if (!entryId || this.blockedPortals.has(entryId)) return;
    const from = { x: this.body.px, y: this.body.footY, z: this.body.pz };
    if (!this.team.hasAlternateEntry(from, entryId, this.blockedPortals)) return;
    this.blockedPortals.set(entryId, PORTAL_BLOCK_SEC);
    this.entryPhase = null;
    this.entryRouteId = null;
    this.nav.reset();
  }

  private updateSweep(dt: number): void {
    const leader = this.leader;
    const intel = this.team.breachIntel;
    if (intel && !leader && !this.intelUsed) {
      this.intelUsed = true;
      this.huntTarget = { x: intel.x, y: intel.y, z: intel.z };
      this.setState('hunt');
      return;
    }
    if (leader && leader.state !== 'engage' && leader.state !== 'rush' && leader.state !== 'staging') {
      const { slot, count } = this.followerSlot(leader);
      const lfx = leader.headX;
      const lfz = leader.headZ;
      const rx = -lfz;
      const rz = lfx;
      const side: -1 | 1 =
        count > 1 ? (slot === 0 ? -1 : 1) : this.formSide !== 0 ? this.formSide : this.cellIndex % 2 === 0 ? -1 : 1;
      const sideOff = count > 1 ? FOLLOW_SIDE_3 : FOLLOW_SIDE;
      const gx = leader.body.px - lfx * FOLLOW_BACK + rx * sideOff * side;
      const gz = leader.body.pz - lfz * FOLLOW_BACK + rz * sideOff * side;
      let goal: Vec3;
      if (!blockedAtFiltered(this.ctx.colliders, gx, gz, 0.3, leader.body.footY)) {
        goal = { x: gx, y: leader.body.footY, z: gz };
      } else {
        const bx = leader.body.px - lfx * FOLLOW_BACK;
        const bz = leader.body.pz - lfz * FOLLOW_BACK;
        goal = !blockedAtFiltered(this.ctx.colliders, bx, bz, 0.3, leader.body.footY)
          ? { x: bx, y: leader.body.footY, z: bz }
          : { x: leader.body.px, y: leader.body.footY, z: leader.body.pz };
      }
      const dist = Math.hypot(leader.body.px - this.body.px, leader.body.pz - this.body.pz);
      const sameFloor = Math.abs(leader.body.footY - this.body.footY) < 0.75;
      const startDist = FOLLOW_START + slot * FOLLOW_START_PER_SLOT;
      const stopDist = FOLLOW_STOP + slot * FOLLOW_STOP_PER_SLOT;
      if (!sameFloor || dist > startDist) this.following = true;
      else if (sameFloor && dist < stopDist) this.following = false;

      if (this.following) {
        const mode = this.switchLookMode('travel', dt);
        const fres = this.nav.step(
          goal,
          this.combat.moveSpeed * Math.min(1, SWEEP_SPEED * (dist > 4 ? 1.35 : 1)),
          dt,
          {
            canOpenDoors: true,
            canUseStairs: true,
            faceTravel: mode === 'travel',
            arriveDist: 0.45,
            restartDist: 0.35,
            smooth: NAV_SMOOTH,
          },
        );
        if (fres === 'arrived') this.following = false;
        else if (fres === 'blocked') this.noteBlocked();
      } else {
        const leaderYaw = Math.atan2(-lfx, -lfz);
        const leaderMoving = leader.moveSpeedEst > HEADING_MIN_SPEED;
        const mode = this.switchLookMode(leaderMoving ? 'watch' : 'scan', dt);
        if (mode === 'watch') {
          const watchYaw = leaderYaw + side * FOLLOW_WATCH_SIDE;
          this.body.faceToward(this.body.px - Math.sin(watchYaw), this.body.pz - Math.cos(watchYaw), 3.0 * dt);
        } else {
          const baseYaw = leaderYaw + Math.PI * (count > 1 ? (side < 0 ? 0.65 : 1.35) : 0.9);
          this.scanAround(dt, baseYaw);
        }
      }
      return;
    }
    if (leader && (leader.state === 'engage' || leader.state === 'rush') && leader.known) {
      this.huntTarget = { ...leader.known };
      this.setState('hunt');
      return;
    }
    if (!leader && this.sweepUnclearedRoom(dt)) return;

    const keepGoal =
      this.goalCell &&
      !this.goalCell.bad &&
      (!this.goalCell.seen ||
        this.goalTime < GOAL_KEEP_SEC ||
        Math.hypot(this.goalCell.x - this.body.px, this.goalCell.z - this.body.pz) < GOAL_KEEP_DIST);
    if (!keepGoal) {
      this.goalCell = this.team.pickCell(this);
      this.goalTime = 0;
      if (!this.goalCell) {
        this.scanAround(dt, this.scanBaseYaw);
        return;
      }
    }
    this.goalTime += dt;
    const cell = this.goalCell!;
    const goal = { x: cell.x, y: cell.y, z: cell.z };
    if (this.advanceCellPursuit(cell, dt)) return;
    if (!this.sees && !this.pepperThreat) this.team.tryShootBarricade(this, dt);
    const route = this.initialEntryRoute(goal, 'hold');
    if (route) {
      this.followEntry(route, dt, SWEEP_SPEED);
      return;
    }
    if (this.entryPhase) {
      this.entryPhase = null;
      this.entryRouteId = null;
      this.nav.reset();
    }
    const blockedRoute = this.checkBlockedRoute(goal, dt);
    if (blockedRoute === true) return;
    if (blockedRoute === 'unreachable') {
      this.team.markBad(cell, this);
      this.goalCell = null;
      return;
    }
    const res = this.nav.step(goal, this.combat.moveSpeed * SWEEP_SPEED, dt, {
      canOpenDoors: true,
      canUseStairs: true,
      faceTravel: true,
      arriveDist: 0.9,
      smooth: NAV_SMOOTH,
    });
    if (res === 'arrived') {
      this.team.markSeenAround(this.body.px, this.body.pz, this.body.footY, COVER_NEAR);
      cell.seen = true;
      this.goalCell = null;
    } else if (res === 'blocked') {
      this.noteBlocked();
      if (this.tryBeginBreach(goal)) return;
      this.team.markBad(cell, this);
      this.goalCell = null;
    }
  }

  private advanceCellPursuit(cell: CoverCell, dt: number): boolean {
    if (!cell.seen && cell.pursuedAt !== this.team.clock) {
      cell.pursued = (cell.pursued ?? 0) + dt;
      cell.pursuedAt = this.team.clock;
    }
    if (this.goalTime > GOAL_TIMEOUT_SEC || (cell.pursued ?? 0) > CELL_PURSUE_LIMIT_SEC) {
      this.team.markBad(cell, this);
      this.goalCell = null;
      return true;
    }
    return false;
  }

  private sweepUnclearedRoom(dt: number): boolean {
    const room = this.team.unclearedIndoorRoom(this);
    if (!room) return false;
    this.huntingFlank = false;
    const keepRoomGoal =
      this.goalCell &&
      this.goalCell.room === room.id &&
      !this.goalCell.bad &&
      (!this.goalCell.seen ||
        this.goalTime < GOAL_KEEP_SEC ||
        Math.hypot(this.goalCell.x - this.body.px, this.goalCell.z - this.body.pz) < GOAL_KEEP_DIST);
    if (!keepRoomGoal) {
      this.goalCell = null;
    }
    if (!this.goalCell) {
      this.goalCell = this.team.nextClearCell(this);
      this.goalTime = 0;
      if (!this.goalCell) {
        if (!this.acquiring) this.scanAround(dt, this.scanBaseYaw);
        return true;
      }
    }
    this.goalTime += dt;
    const cell = this.goalCell;
    if (this.advanceCellPursuit(cell, dt)) return true;
    if (!this.sees && !this.pepperThreat) this.team.tryShootBarricade(this, dt);
    const goal = { x: cell.x, y: cell.y, z: cell.z };
    const res = this.nav.step(goal, this.combat.moveSpeed * SWEEP_SPEED, dt, {
      canOpenDoors: false,
      canUseStairs: false,
      faceTravel: !this.acquiring,
      arriveDist: 0.9,
      smooth: NAV_SMOOTH,
    });
    if (res === 'arrived') {
      this.team.markSeenAround(this.body.px, this.body.pz, this.body.footY, COVER_NEAR);
      cell.seen = true;
      this.goalCell = null;
    } else if (res === 'blocked') {
      this.noteBlocked();
      this.team.markBad(cell, this);
      this.goalCell = null;
    }
    return true;
  }

  noteBlocked(): void {
    this.blockedCount++;
    this.blockedWindow = 3;
    if (this.blockedCount < 3) return;
    this.blockedCount = 0;
    const fy = this.body.footY;
    for (const st of this.ctx.stairs ?? []) {
      if (fy < st.baseY + 0.2 || fy > st.topY - 0.2) continue;
      const minX = Math.min(st.lowX, st.highX) - 1.2;
      const maxX = Math.max(st.lowX, st.highX) + 1.2;
      const minZ = Math.min(st.lowZ, st.highZ) - 1.2;
      const maxZ = Math.max(st.lowZ, st.highZ) + 1.2;
      if (this.body.px < minX || this.body.px > maxX || this.body.pz < minZ || this.body.pz > maxZ) continue;
      const up = fy - st.baseY > st.topY - fy;
      const p = up ? st.approachHigh : st.approachLow;
      this.body.setPosition(p.x, p.z, up ? st.topY : st.baseY);
      this.nav.reset();
      return;
    }
  }

  private scanAround(dt: number, baseYaw: number): void {
    if (this.stillTime < SCAN_IDLE_SEC) {
      this.scanPhase = 0;
      this.body.faceToward(this.body.px - Math.sin(baseYaw), this.body.pz - Math.cos(baseYaw), 2.5 * dt);
      return;
    }
    this.scanPhase += dt * SCAN_RATE;
    const yaw = baseYaw + Math.sin(this.scanPhase) * SCAN_AMP;
    this.body.faceToward(this.body.px - Math.sin(yaw), this.body.pz - Math.cos(yaw), 2.5 * dt);
  }

  tryBeginBreach(goal: Vec3, preferId?: string): boolean {
    if (!preferId && this.team.sameIndoorRoom(this.body.px, this.body.pz, this.body.footY, goal)) return false;
    const preferred = preferId ? this.team.doorById(preferId) : null;
    let door: Door | null =
      preferred &&
      preferred.locked &&
      !this.skipDoors.has(preferred.id) &&
      !this.team.trapHeld(preferred) &&
      !this.team.isDoorBeingBreached(preferred.id, this)
        ? preferred
        : null;
    if (!door) {
      const plan = this.team.planRoute({ x: this.body.px, y: this.body.footY, z: this.body.pz }, goal, this.skipDoors);
      if (plan.barricade) {
        if (this.team.isBarricadeBeingBreached(plan.barricade.id, this)) return false;
        return this.beginArchBreach(plan.barricade);
      }
      if (plan.door) {
        if (this.team.trapHeld(plan.door) || this.team.isDoorBeingBreached(plan.door.id, this)) return false;
        door = plan.door;
      } else if (!plan.reachable) {
        return false;
      } else {
        door = this.team.findLockedDoor(this, goal, this.skipDoors);
      }
    }
    if (!door || this.team.isDoorBeingBreached(door.id, this)) return false;
    if (this.breachTries.note(door.id, this.team.clock, BREACH_RETRY_WINDOW_SEC) > BREACH_RETRY_MAX) {
      this.breachTries.clear(door.id);
      this.skipDoor(door.id);
      return false;
    }
    const side = (this.body.px - door.centerX) * door.normalX + (this.body.pz - door.centerZ) * door.normalZ >= 0 ? 1 : -1;
    this.breachDoor = door;
    this.breachWait = 0;
    this.c2Side = side;
    this.breachMode = this.team.shouldUseC2(door.id) ? 'c2' : 'kick';
    this.c2Phase = 'approach';
    this.c2Timer = 0;
    this.c2BeepTimer = 0;
    this.c2Standoff = null;
    this.breachApproach = {
      x: door.centerX + door.normalX * side * 0.85,
      y: door.sillY,
      z: door.centerZ + door.normalZ * side * 0.85,
    };
    this.setState('breach');
    return true;
  }

  beginArchBreach(b: BarricadeInfo): boolean {
    if (this.team.isBarricadeBeingBreached(b.id, this)) return false;
    const side =
      (this.body.px - b.center.x) * b.normal.x + (this.body.pz - b.center.z) * b.normal.z >= 0 ? 1 : -1;
    this.breachDoor = null;
    this.breachBarricade = b;
    this.breachWait = 0;
    this.breachMode = 'kick';
    this.breachApproach = {
      x: b.center.x + b.normal.x * side * 0.95,
      y: b.floorY,
      z: b.center.z + b.normal.z * side * 0.95,
    };
    this.setState('breach');
    return true;
  }

  private updateBreach(dt: number): void {
    if (this.breachBarricade) {
      this.updateArchBarricadeBreach(dt, this.breachBarricade);
      return;
    }
    const door = this.breachDoor;
    const ap = this.breachApproach;
    if (!door || !ap) {
      this.clearBreachState();
      this.setState(this.huntTarget ? 'hunt' : 'sweep');
      return;
    }
    if (this.breachMode === 'c2') {
      this.updateC2Breach(dt, door, ap);
      return;
    }
    if (!door.locked) {
      this.clearBreachState();
      this.setState(this.huntTarget ? 'hunt' : 'sweep');
      return;
    }
    const nearDoor =
      Math.abs(this.body.footY - door.sillY) < 0.75 &&
      Math.hypot(this.body.px - door.centerX, this.body.pz - door.centerZ) < 1.35;
    const res = nearDoor
      ? 'arrived'
      : this.nav.step(ap, this.combat.moveSpeed * HUNT_SPEED, dt, {
          canOpenDoors: true,
          canUseStairs: true,
          faceTravel: true,
          arriveDist: 0.7,
          smooth: NAV_SMOOTH,
        });
    if (res === 'arrived') {
      if (this.mirrorBeforeBreach(dt, door)) return;
      this.breachWait += dt;
      this.body.faceToward(door.centerX, door.centerZ);
      if (this.breachWait < 0.6) return;
      const opened = door.breach(this.body.px, this.body.pz, 'swat');
      if (!opened) {
        this.breachWait = 0;
        return;
      }
      this.team.onBreach(this, door);
      if (this.state === 'breach') {
        this.clearBreachState();
        this.setState(this.huntTarget ? 'hunt' : 'sweep');
      }
    } else if (res === 'blocked' || this.stateTime > 20) {
      this.skipDoor(door.id);
      this.clearBreachState();
      this.setState('sweep');
    }
  }

  private updateArchBarricadeBreach(dt: number, b: BarricadeInfo): void {
    const active = this.team.listArchBarricades().find((x) => x.id === b.id);
    const ap = this.breachApproach;
    if (!active || !active.boarded || active.hp <= 0 || !ap) {
      this.clearBreachState();
      this.setState(this.huntTarget ? 'hunt' : 'sweep');
      return;
    }
    const nearArch =
      Math.abs(this.body.footY - active.floorY) < 0.85 &&
      Math.hypot(this.body.px - active.center.x, this.body.pz - active.center.z) < 1.5;
    const res = nearArch
      ? 'arrived'
      : this.nav.step(ap, this.combat.moveSpeed * HUNT_SPEED, dt, {
          canOpenDoors: true,
          canUseStairs: true,
          faceTravel: true,
          arriveDist: 0.75,
          smooth: NAV_SMOOTH,
        });
    if (res === 'arrived') {
      this.breachWait += dt;
      this.body.faceToward(active.center.x, active.center.z);
      if (this.breachWait < 0.65) return;
      this.breachWait = 0;
      const broken = this.team.damageBarricade(active.id, 90);
      if (broken && this.state === 'breach') {
        this.clearBreachState();
        this.setState(this.huntTarget ? 'hunt' : 'sweep');
      }
    } else if (res === 'blocked' || this.stateTime > 20) {
      this.clearBreachState();
      this.setState('sweep');
    }
  }

  private updateC2Breach(dt: number, door: Door, ap: Vec3): void {
    const doorOpeningOrOpen =
      door.angle > 5 || (!door.locked && door.targetAngle >= door.maxAngle - 1) || (door.stage === 'open' && !door.isMoving);
    if ((this.c2Phase !== 'standoff' && !door.locked) || (this.c2Phase === 'standoff' && doorOpeningOrOpen)) {
      this.body.setPose('stand');
      this.clearBreachState();
      this.setState(this.huntTarget ? 'hunt' : 'sweep');
      return;
    }
    if (this.c2Phase === 'approach') {
      const nearDoor =
        Math.abs(this.body.footY - door.sillY) < 0.75 &&
        Math.hypot(this.body.px - door.centerX, this.body.pz - door.centerZ) < 1.35;
      const res = nearDoor
        ? 'arrived'
        : this.nav.step(ap, this.combat.moveSpeed * HUNT_SPEED, dt, {
            canOpenDoors: true,
            canUseStairs: true,
            faceTravel: true,
            arriveDist: 0.7,
            smooth: NAV_SMOOTH,
          });
      if (res === 'arrived') {
        if (this.mirrorBeforeBreach(dt, door)) return;
        this.c2Phase = 'plant';
        this.c2Timer = this.team.c2PlantProgress(door.id);
        this.body.setPose('crouch');
        this.team.onC2PlantStart(this, door);
      } else if (res === 'blocked' || this.stateTime > 20) {
        this.skipDoor(door.id);
        this.clearBreachState();
        this.setState('sweep');
      }
      return;
    }
    if (this.c2Phase === 'plant') {
      this.body.faceToward(door.centerX, door.centerZ);
      this.body.setPose('crouch');
      this.c2Timer += dt;
      if (this.c2Timer >= SWAT_C2_PLANT_SEC) {
        this.body.setPose('stand');
        this.c2Standoff = computeC2Standoff(door, this.c2Side, this.ctx.colliders, {
          x: this.body.px,
          y: this.body.footY,
          z: this.body.pz,
        });
        this.c2Phase = 'standoff';
        this.c2Timer = 0;
        this.c2BeepTimer = 0;
        this.team.armC2(this, door, this.c2Side);
      }
      return;
    }
    if (!this.team.isC2Armed(door.id)) {
      this.breachTries.clear(door.id);
      this.clearBreachState();
      this.setState(this.huntTarget ? 'hunt' : 'sweep');
      return;
    }
    const standoff = this.c2Standoff;
    if (standoff && Math.hypot(this.body.px - standoff.x, this.body.pz - standoff.z) > 0.35) {
      this.nav.step(standoff, this.combat.moveSpeed * HUNT_SPEED, dt, {
        canOpenDoors: false,
        canUseStairs: false,
        faceTravel: false,
        arriveDist: 0.35,
        smooth: NAV_SMOOTH,
      });
    }
    this.body.faceToward(door.centerX, door.centerZ);
  }

  beginDisarm(door: Door): void {
    this.setState('disarm');
    this.disarmDoor = door;
    this.disarmSec = this.disarmLeft.get(door.id) ?? DISARM_SEC_MIN + Math.random() * (DISARM_SEC_MAX - DISARM_SEC_MIN);
    this.disarmLeft.delete(door.id);
    this.body.setPose('crouch');
  }

  private updateDisarm(_dt: number): void {
    const door = this.disarmDoor;
    if (!door || !this.team.trapStillThere(door)) {
      if (door) this.disarmLeft.delete(door.id);
      this.disarmDoor = null;
      this.body.setPose('stand');
      this.setState('sweep');
      return;
    }
    this.body.faceToward(door.centerX, door.centerZ, 3 * _dt);
    this.body.setPose('crouch');
    if (this.stateTime < this.disarmSec) return;
    this.disarmDoor = null;
    this.body.setPose('stand');
    this.team.finishDisarm(this, door, Math.random() >= DISARM_FAIL_CHANCE);
    if (this.alive) this.setState('sweep');
  }

  dispose(): void {
    this.optics.dispose();
    this.body.dispose();
  }
}
