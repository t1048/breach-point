import type {
  AimSettleParams,
  CombatParams,
  MirrorConfig,
  MobilityParams,
  RoomDef,
  SquadInventoryConfig,
  SwatHearingConfig,
  SwatIntelConfig,
  Vec3,
  WindowDef,
} from '../../../core/types';
import type { GameEventBus } from '../../../core/events';
import type { AllyTarget } from '../SuspectModeCombat';
import type { HumanoidBody } from '../../../ai/shared/HumanoidBody';
import type { StackSlot } from './EnemySwatEntry';
import type { RestrainTarget } from './restrain';
import type { CqbPortal, EntryMode, EntryPlan, EntrySlotRank, FriendlyPos } from './EnemySwatEntry';
import {
  BASE_SHIELD_COMBAT,
  BASE_SHIELD_MOBILITY,
  BASE_SWAT_COMBAT,
  BASE_SWAT_MOBILITY,
  SWAT_RADIO_STAGGER_SEC,
  cloneCombatProfile,
  cloneMobilityProfile,
} from './EnemySwatProfile';
import type { EntryPortal, EntryRoute } from './EnemySwatTactics';
import type { PlayerCombatReceiver } from '../SuspectModeEntities';
import type { Flashbang } from '../../../weapons/Flashbang';
import type { TearGas } from '../../../weapons/TearGas';
import type { WeaponSystem } from '../../../weapons/WeaponSystem';
import type { Door, DoorSystem } from '../../../world/Door';
import type { TextureLibrary } from '../../../world/Materials';
import type { StairMark } from '../../../world/Walk';
import type { Collider } from '../../../world/WorldBuilder';
import type { FlashOverlay } from '../../../ui/FlashOverlay';
import type { Subtitle } from '../../../ui/Subtitle';
import type { BarricadeInfo } from '../Fortify';
import type { SwatHunter } from './SwatHunter';
import type { RoutePlan } from './swatRoutePlanner';
import type { StandoffView } from '../../../ai/shared/Standoff';

/**
 * 容疑者モードの SWAT 戦闘パラメータ既定値（基準値は EnemySwatProfile.ts）。
 * 実行時は圧力に応じて各 SwatTeam インスタンスが保持する combatProfile / shieldCombatProfile / mobilityProfile を更新する。
 */
export const SWAT_COMBAT: Readonly<CombatParams> = Object.freeze(cloneCombatProfile(BASE_SWAT_COMBAT));
export const SWAT_MOBILITY: Readonly<MobilityParams> = Object.freeze(cloneMobilityProfile(BASE_SWAT_MOBILITY));

/**
 * 盾持ち隊員（ポイントマン）の戦闘パラメータ既定値。
 */
export const SHIELD_COMBAT: Readonly<CombatParams> = Object.freeze(cloneCombatProfile(BASE_SHIELD_COMBAT));
export const SHIELD_MOBILITY: Readonly<MobilityParams> = BASE_SHIELD_MOBILITY;

/** 突入開始から圧力が最大になるまでの秒数 */
export const PRESSURE_RAMP_SEC = 180;
/** 隊員が倒されるたびに残りが本気になる加算量 */
export const PRESSURE_PER_DOWN = 0.12;

export const DEG2RAD = Math.PI / 180;
export const VISION_FOV_DEG = 120;
/** 暗視装置を通した視野角（双眼の増幅管で約 40〜97°。周辺視野が無いぶん気付きにくい） */
export const NVG_FOV_DEG = 75;
/** 停電中にプレイヤーのライトが見えるときの視認距離の倍率 */
export const LIT_TARGET_RANGE_MUL = 1.5;
export const VISION_RANGE = 16;
export const VISION_RANGE_CROUCH = 11;
/** 視認してから反応して交戦に入るまで。圧力で短くなる（SwatTeam が更新） */
export const BASE_REACTION_SEC = 0.35;
export const HEARING_MUL = 1.0;
export const ENGAGE_LOST_SEC = 5;
export const SWEEP_SPEED = 1.0;
export const HUNT_SPEED = 0.92;
export const FLASH_TEAM_CD = 14;
export const SELF_NOISE_RADIUS = 3.2;

/** 交戦規定（RoE）・投降勧告（challenge）の定数 */
export const CHALLENGE_GRACE_SEC = 3.5;
export const CHALLENGE_LOST_SEC = 3.0;
export const HOSTILE_AIM_DEG = 20;
export const HOSTILE_AIM_SEC = 1.2;
export const CHALLENGE_HOLD_DIST = 4.5;
export const HUNT_DOOR_PAUSE_SEC = 0.5;
export const STACK_OFFSET = 0.48;
export const STACK_PERSONAL_SPACE = 0.68;
export const STACK_TIMEOUT_SEC = 18;
export const ENTRY_COUNTDOWN_SEC = 2.4;
export const BARRICADE_SHOOT_RANGE = 14;
export const BARRICADE_MIN_DIST = 1.0;
export const BARRICADE_FACE_OFFSET = 0.18;
export const COVER_CELL = 1.4;
export const COVER_TICK = 0.18;
export const COVER_RANGE = 11;
export const COVER_FOV_DEG = 120;
export const COVER_NEAR = 1.5;
export const GOAL_TIMEOUT_SEC = 30;
export const CELL_PURSUE_LIMIT_SEC = 45;
export const GOAL_KEEP_SEC = 1.5;
export const GOAL_KEEP_DIST = 2.0;

export const ENTRY_STAGGER_SEC = 0.45;
export const ENTRY_FAILSAFE_SEC = 2.5;
export const ENTRY_POD_HOLD_SEC = 1.0;
export const ENTRY_WP_ARRIVE = 0.3;
export const ENTRY_TIMEOUT_SEC = 6;
export const ENTRY_CROSS_DEPTH = 0.25;
export const ENTRY_LOOK_HALF_DEG = 50;
export const ENTRY_LOOK_RANGE = 8;
export const ENTRY_DOOR_OPEN_WAIT = 3;
export const FRIENDLY_STEP_OUT_SEC = 0.4;
export const PIE_PEEK_HOLD_SEC = 0.65;
export const PIE_STEP_HOLD_SEC = 0.3;
export const PIE_TIMEOUT_SEC = 6.0;
export const STEALTH_ENTRY_SPEED_MUL = 0.78;
export const STACK_CELL_SPLIT_PENALTY = 2;
export const STACK_SIDE_PREF_PENALTY = 1;

export const NAV_SMOOTH = {} as const;
export const NAV_SMOOTH_PASS = { slowRadius: 0 } as const;

export const HEADING_MIN_SPEED = 0.5;
export const HEADING_TAU = 0.5;
export const FOLLOW_BACK = 1.1;
export const FOLLOW_SIDE = 0.5;
export const FOLLOW_SIDE_3 = 0.6;
export const FOLLOW_START = 2.4;
export const FOLLOW_START_PER_SLOT = 0.6;
export const FOLLOW_STOP = 1.4;
export const FOLLOW_STOP_PER_SLOT = 0.4;
export const FOLLOW_WATCH_SIDE = 0.6;
export const LOOK_HOLD_SEC = 0.4;
export const SCAN_AMP = 0.9;
export const SCAN_RATE = 0.9;
export const SCAN_IDLE_SEC = 0.6;
export const SEPARATION_FIXED_DIST = 0.42;
export const SEPARATION_LOOSE_MUL = 0.5;

export const TRAP_SPOT_DIST = 2.1;
export const TRAP_SPOT_CHANCE = 0.35;
export const TRAP_SPOT_CHANCE_WARY = 0.65;
export const DISARM_SEC_MIN = 7;
export const DISARM_SEC_MAX = 12;
export const DISARM_FAIL_CHANCE = 0.15;

export const HOSTAGE_COVER_DEG = 65;

export const SEPARATION_DIST = 0.7;
export const SEPARATION_SPEED = 1.6;
export const CELL_NAMES = ['Red', 'Blue', 'Gold', 'Green'];
export const PORTAL_BLOCK_SEC = 8;
export const ROUTE_CACHE_TTL = 1;
export const ROUTE_CACHE_MAX = 6;
export const ENTRY_WALK_RADIUS = 0.3;

export const ROUTE_PLAN_CACHE_SEC = 1.2;
export const ROUTE_PLAN_DOOR_RADIUS = 0.95;
export const ROUTE_WALK_RADIUS = 0.3;
export const ROUTE_CHECK_SEC = 1.0;
export const SKIP_DOOR_TTL_SEC = 25;
export const BREACH_RETRY_MAX = 3;
export const BREACH_RETRY_WINDOW_SEC = 40;
export const ABANDON_TTL_SEC = 20;
export const ABANDON_RADIUS = 3.5;
export const ROUTE_BREACH_WAIT_SEC = 10;

export const STALL_LEVEL_SEC = [16, 28, 42, 60] as const;
export const STALL_BUSY_CAP_SEC = 4;

export const RESTRAIN_REACH = 1.3;
export const RESTRAIN_COVER_DIST = 3.0;
export const RESTRAIN_REACT_PENALTY = 0.3;
export const RESTRAIN_MAX_DIST = 45;
export const RESTRAIN_FAKE_AT_MIN = 0.35;
export const RESTRAIN_FAKE_AT_SPAN = 0.45;
export const RESTRAIN_GIVEUP_SEC = 45;

export const HOT_APPROACH_DIST = 7.5;
export const HOT_PREAIM_REACT_SEC = 0.15;
export const HOT_PREAIM_RADIUS = 2.8;
export const HOT_FLASH_WAIT_SEC = 2.4;
export const HOT_GAS_WAIT_SEC = 4.0;
export const HOT_SUPPRESS_SEC = 3.0;
export const HOT_SHIELD_MAX_SEC = 8;
export const HOT_PINCER_MAX_SEC = 14;
export const HOT_ADVANCE_SEC = 7;
export const HOT_REUSE_SEC = 25;
export const HOT_DOOR_STABLE_SEC = 1.0;
export const HOT_BLIND_TEAM_SEC = 1.2;
export const HOT_SUSPECT_NEAR = 4.5;

export const NAMES = ['アルファ', 'ブラボー', 'チャーリー', 'デルタ', 'エコー', 'フォックス'];

export const CAMP_GAS_THRESHOLD_SEC = 20;
export const GAS_TEAM_CD = 24;

export const RADIO_STAGGER_SEC = SWAT_RADIO_STAGGER_SEC;

export interface CoverCell {
  x: number;
  y: number;
  z: number;
  room: string;
  seen: boolean;
  bad: boolean;
  pursued?: number;
  pursuedAt?: number;
  zone?: string | null;
}

export type HunterState =
  | 'staging'
  | 'stack'
  | 'pie'
  | 'entry'
  | 'sweep'
  | 'hunt'
  | 'breach'
  | 'challenge'
  | 'engage'
  | 'rush'
  | 'disarm'
  | 'restrain'
  | 'down';

export type HostileReason = 'shot' | 'aim' | 'hostage' | 'trap' | 'fakeSurrender';

export interface EntryGroup {
  portal: EntryPortal;
  cqb: CqbPortal | null;
  room: RoomDef | null;
  slots: StackSlot[];
  members: SwatHunter[];
  ranks: EntrySlotRank[];
  plans: EntryPlan[] | null;
  phase: 'stacking' | 'breach' | 'pie' | 'entering' | 'done';
  entryStyle: EntryMode;
  breacher: SwatHunter | null;
  pieHunter: SwatHunter | null;
  clock: number;
  mirrorT: number;
  mirrored: boolean;
  utilityDone: boolean;
  utilityHold: number;
}

export interface ShieldBody {
  readonly alive: boolean;
  readonly body: HumanoidBody;
  readonly shieldedBy?: string | null;
  readonly evacuated?: boolean;
}

export interface SwatSpawn {
  x: number;
  y: number;
  z: number;
}

export interface SwatTeamDeps {
  /** 籠城の膠着（屋内外をまたぐ視線では交戦を始めない）。未設定/null なら膠着なし */
  standoff?: () => StandoffView | null;
  hearing?: SwatHearingConfig;
  intel?: SwatIntelConfig;
  gear?: SquadInventoryConfig;
  mirror?: MirrorConfig;
  aimSettle?: AimSettleParams;
  spawns: readonly SwatSpawn[];
  count: number;
  player: PlayerCombatReceiver & {
    isCrouching: boolean;
    readonly yawRad: number;
    readonly hp?: number;
    addViewKick?: (pitchRad: number, yawRad: number) => void;
  };
  colliders: readonly Collider[];
  bus: GameEventBus;
  weapons: WeaponSystem;
  doors: DoorSystem;
  bounds: { width: number; depth: number };
  stairs: readonly StairMark[];
  rooms: readonly RoomDef[];
  windows?: readonly WindowDef[];
  flashbang: Flashbang;
  tearGas?: Pick<TearGas, 'throwFrom'> & { readonly gravity?: number };
  flashOverlay?: Pick<FlashOverlay, 'trigger'>;
  subtitle: Subtitle;
  civilians: () => Iterable<ShieldBody>;
  textures?: TextureLibrary;
  suspects?: () => readonly AllyTarget[];
  restrainables?: () => readonly RestrainTarget[];
  shieldActive?: () => boolean;
  onPepper?: (target: 'player' | 'hostage') => void;
  isPlayerSurrendering?: () => boolean;
  isPlayerSurrendered?: () => boolean;
}

export interface TrapHooks {
  isTrapped(doorId: string): boolean;
  /** 仕掛けがある面（+1 = Door.normal 側、0 = 不明/無し）。仕掛けの面にいれば目視で必ず気付く */
  trapSide?(doorId: string): 1 | -1 | 0;
  trappedDoorIds(): Iterable<string>;
  detonate(doorId: string): void;
  disarm(doorId: string): void;
}

export interface BreachIntel {
  roomId: string;
  x: number;
  y: number;
  z: number;
  name: string;
}

export interface SwatTeamHost {
  readonly combatProfile: CombatParams;
  readonly shieldCombatProfile: CombatParams;
  readonly mobilityProfile: MobilityParams;
  readonly breachIntel: BreachIntel | null;
  readonly currentPressure: number;
  readonly playerCrouching: boolean;
  readonly playerYawRad: number;
  readonly reactionSec: number;
  readonly visionFovDeg: number;
  readonly visionRangeMul: number;
  readonly lastSighting: Vec3 | null;
  readonly lastSightingAge: number;
  readonly clock: number;
  readonly aimSettle?: AimSettleParams;
  readonly playerHostile: boolean;
  readonly playerSurrendering: boolean;
  readonly playerSurrendered: boolean;

  markPlayerHostile(reason: HostileReason): void;
  onChallengeContact(by: SwatHunter, pos: Vec3): void;
  onChallengeLessLethal(by: SwatHunter): void;
  onPlayerSurrenderSpotted(by: SwatHunter): void;
  onPlayerArrestMove(by: SwatHunter): void;

  abandonDisarm(door: Door): void;
  checkTraps(h: SwatHunter): void;
  emitSwatFootstep(pos: Vec3, heavy: boolean): void;
  otherHunterPositions(exclude: SwatHunter): FriendlyPos[];
  tryShootBarricade(h: SwatHunter, dt: number): boolean;
  doorById(id: string): Door | null;
  markEntryLookSector(h: SwatHunter, look: Vec3): void;
  onContact(by: SwatHunter, pos: Vec3): void;
  shareSighting(pos: Vec3): void;
  civilianInLine(from: Vec3, to: Vec3): boolean;
  coveredByHostage(x: number, z: number): boolean;
  friendlyInLine(shooter: SwatHunter, from: Vec3, to: Vec3): boolean;
  firePepper(by: SwatHunter, at: Vec3): void;
  tryFlash(by: SwatHunter, target: Vec3): void;
  suppress(by: SwatHunter, at: Vec3): void;
  routeFrom(
    x: number,
    z: number,
    y: number,
    goal: Vec3,
    preferPortalId?: string | null,
    mode?: 'hold' | 'attack',
    blacklist?: { has(id: string): boolean },
    prevPhase?: EntryRoute['phase'] | null,
    prevEntryId?: string | null,
  ): EntryRoute;
  hasAlternateEntry(from: Vec3, exceptId: string, blacklist?: { has(id: string): boolean }): boolean;
  unclearedIndoorRoom(h: SwatHunter): RoomDef | null;
  indoorRoomAt(x: number, z: number, y: number): RoomDef | null;
  markRoomAt(x: number, z: number, y: number): void;
  pickCell(h: SwatHunter): CoverCell | null;
  nextClearCell(h: SwatHunter): CoverCell | null;
  markBad(c: CoverCell, by?: SwatHunter): void;
  markSeenAround(x: number, z: number, y: number, radius: number): void;
  sameIndoorRoom(x: number, z: number, y: number, goal: Vec3): boolean;
  planRoute(from: Vec3, goal: Vec3, skip?: ReadonlySet<string>): RoutePlan;
  trapHeld(door: Door): boolean;
  isDoorBeingBreached(doorId: string, exclude?: SwatHunter): boolean;
  isBarricadeBeingBreached(barricadeId: string, exclude?: SwatHunter): boolean;
  listArchBarricades(): readonly BarricadeInfo[];
  damageBarricade(barricadeId: string, damage: number): boolean;
  findLockedDoor(h: SwatHunter, goal: Vec3, skip: ReadonlySet<string>): Door | null;
  shouldUseC2(doorId: string): boolean;
  readonly mirrorSec: number;
  wantsMirror(h: SwatHunter, door: Door): boolean;
  announceMirror(h: SwatHunter): void;
  resolveMirror(h: SwatHunter, door: Door): void;
  onBreach(by: SwatHunter, door: Door): void;
  onC2PlantStart(by: SwatHunter, door: Door): void;
  c2PlantProgress(doorId: string): number;
  saveC2PlantProgress(doorId: string, sec: number): void;
  armC2(by: SwatHunter, door: Door, side: number): void;
  isC2Armed(doorId: string): boolean;
  emitC2Beep(door: Door, urgent: boolean): void;
  detonateC2(by: SwatHunter, door: Door, side: number): void;
  trapStillThere(door: Door): boolean;
  finishDisarm(h: SwatHunter, door: Door, success: boolean): void;
}
