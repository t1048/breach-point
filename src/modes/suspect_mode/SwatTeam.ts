import * as THREE from 'three';
import { t, tRoomName } from '../../core/i18n';
import { DEFAULT_SWAT_INTEL, type AimSettleParams, type CombatParams, type MobilityParams, type RoomDef, type Vec3 } from '../../core/types';
import { disposeObject } from '../../core/dispose';
import type { AllyTarget, CombatContext } from './SuspectModeCombat';
import { blockedAtFiltered } from '../../ai/shared/SquadRoute';
import { RADIO_SAME_SPEAKER_SEC, RADIO_SAME_TEAM_SEC, RepeatGuard } from '../../ai/shared/actionGuard';
import {
  ARREST_PLAYER,
  CEASE_FIRE_SURRENDER,
  CHALLENGE_CALL,
  CHALLENGE_LESS_LETHAL,
  MIRROR_START,
  mirrorResultLine,
  pickRadio,
  radioGroupKey,
} from './swat/EnemySwatRadio';
import { scanMirrorContacts, type MirrorCandidate } from './swat/EnemySwatMirror';
import { DEFAULT_MIRROR as DEFAULT_SWAT_MIRROR } from '../../core/DataLoader';
import type { EntryMode, FriendlyPos } from './swat/EnemySwatEntry';
import {
  BASE_SHIELD_COMBAT,
  BASE_SWAT_COMBAT,
  BASE_SWAT_MOBILITY,
  cloneCombatProfile,
  cloneMobilityProfile,
  isShieldRole,
} from './swat/EnemySwatProfile';
import {
  C2_BLAST_RADIUS,
  C2_MIN_LOCKED_DOORS,
  C2_PRESSURE_THRESHOLD,
  assignCellPortals,
  buildStackSlotPortal,
  computeBallisticVelocity,
  computeC2Standoff,
  entryRouteDest,
  evaluateC2BlastCone,
  filterReachableExteriorEntries,
  findRoomDoors,
  isIndoorPoint,
  listExteriorEntries,
  planDoorwayFlashThrow,
  planFlashThrow,
  planPincerFlankGoal,
  planWallBankFlashThrow,
  planWindowFlashThrow,
  raycastWallXZ,
  selectPinningCell,
  shouldUseC2Breach,
  type C2BlastResult,
  type EntryPortal,
  type EntryRoute,
  type EntrySample,
  type FlankDoorSample,
  type FlashDoorSample,
  type FlashThrowPlan,
  type PincerFlankGoal,
  type PincerFlankParams,
  type PinningCellInfo,
} from './swat/EnemySwatTactics';
import { hasLineOfSight } from '../../weapons/Flashbang';
import type { Door } from '../../world/Door';
import type { BarricadeHooks, BarricadeInfo } from './Fortify';
import { SwatCoverage } from './swat/swatCoverage';
import { SwatEntryCoordinator, type PredictedSwatEntry } from './swat/swatEntryCoordinator';
import {
  assignSwatStackSlots,
  cellSizes,
  describePortalDirection,
  findObstructingBarricade,
  resolveSwatSpawns,
  updateRoomStay,
} from './swat/swatHelpers';
import { SwatHunter } from './swat/SwatHunter';
import { SwatObstacles } from './swat/swatObstacles';
import { SwatHotSpotCoordinator } from './swat/swatHotSpots';
import { SwatRestraint } from './swat/swatRestraint';
import { SwatRoutePlanner, type RoutePlan } from './swat/swatRoutePlanner';
import { SwatTacticsCoordinator } from './swat/swatTacticsCoordinator';
import { SwatIntel } from './swat/swatIntel';
import {
  BARRICADE_SHOOT_RANGE,
  CELL_NAMES,
  NAMES,
  PRESSURE_PER_DOWN,
  PRESSURE_RAMP_SEC,
  RADIO_STAGGER_SEC,
  SEPARATION_DIST,
  SEPARATION_FIXED_DIST,
  SEPARATION_LOOSE_MUL,
  SEPARATION_SPEED,
  SHIELD_COMBAT,
  SWAT_COMBAT,
  VISION_FOV_DEG,
  NVG_FOV_DEG,
  LIT_TARGET_RANGE_MUL,
  type BreachIntel,
  type CoverCell,
  type HostileReason,
  type HunterState,
  type SwatSpawn,
  type SwatTeamDeps,
  type SwatTeamHost,
  type TrapHooks,
} from './swat/swatTypes';

export interface SwatGearSummary {
  /** 生存隊員の総数 */
  officers: number;
  /** 編成班の数 */
  cellCount: number;
  /** 各班の名称と人数（例: [{ name: 'Red', count: 2 }, { name: 'Blue', count: 3 }]） */
  cells: { name: string; count: number }[];
  /** 突入方針（'stealth' | 'dynamic'） */
  entryStyle: EntryMode;
  /** 防弾盾を携行している生存隊員数 */
  shields: number;
  /** 残り閃光弾数 */
  flashbangs: number;
  /** 残り CS 催涙ガス弾数（tearGas 未接続時は 0） */
  tearGas: number;
  /** C2 爆破チャージの携行有無 */
  hasC2: boolean;
  /** 非致死ペッパーボールの携行有無 */
  hasPepper: boolean;
}

export type { BarricadeHooks, BarricadeInfo, PredictedSwatEntry };
export {
  C2_BLAST_RADIUS,
  C2_MIN_LOCKED_DOORS,
  C2_PRESSURE_THRESHOLD,
  assignCellPortals,
  buildStackSlotPortal,
  computeBallisticVelocity,
  computeC2Standoff,
  entryRouteDest,
  evaluateC2BlastCone,
  filterReachableExteriorEntries,
  findRoomDoors,
  isIndoorPoint,
  listExteriorEntries,
  planDoorwayFlashThrow,
  planFlashThrow,
  planPincerFlankGoal,
  planWallBankFlashThrow,
  planWindowFlashThrow,
  raycastWallXZ,
  selectPinningCell,
  shouldUseC2Breach,
};
export type {
  C2BlastResult,
  EntryPortal,
  EntryRoute,
  EntrySample,
  FlankDoorSample,
  FlashDoorSample,
  FlashThrowPlan,
  PincerFlankGoal,
  PincerFlankParams,
  PinningCellInfo,
};
export {
  BARRICADE_SHOOT_RANGE,
  PRESSURE_PER_DOWN,
  PRESSURE_RAMP_SEC,
  RADIO_STAGGER_SEC,
  SHIELD_COMBAT,
  SWAT_COMBAT,
  VISION_FOV_DEG,
  SwatHunter,
  assignSwatStackSlots,
  cellSizes,
  describePortalDirection,
  findObstructingBarricade,
  updateRoomStay,
};
export type { CoverCell, HunterState, SwatSpawn, SwatTeamDeps, TrapHooks };

const CIVILIAN_SPOT_RANGE = 16;
const MIRROR_SKIP_AFTER_CONTACT_SEC = 6;

export class SwatTeam implements SwatTeamHost {
  readonly root = new THREE.Group();
  readonly hunters: SwatHunter[] = [];
  /** インスタンス固有の戦闘・機動パラメータ（圧力カーブで更新される。チーム同士や基準定数を汚染しない） */
  readonly combatProfile: CombatParams = cloneCombatProfile(BASE_SWAT_COMBAT);
  readonly shieldCombatProfile: CombatParams = cloneCombatProfile(BASE_SHIELD_COMBAT);
  readonly mobilityProfile: MobilityParams = cloneMobilityProfile(BASE_SWAT_MOBILITY);
  private readonly rooms: RoomDef[];
  private readonly unsubs: (() => void)[] = [];
  private shieldHintShown = false;
  private radioCd = 0;
  private started = false;
  private _playerHostile = false;
  private challengeContactCd = 0;
  private surrenderSpottedCd = 0;
  private arrestRadioSent = false;
  private scouted = false;
  private mediaScrutiny = false;
  private readonly intelRooms: string[] = [];
  private _breachIntel: BreachIntel | null = null;
  private disposed = false;
  kills = 0;
  private readonly muzzleOriginTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly muzzleDirTmp: Vec3 = { x: 0, y: 0, z: -1 };
  private readonly radioQueue: { hunter: SwatHunter; text: string; voice: string }[] = [];
  private readonly radioRepeat = new RepeatGuard();
  private radioSpeakGap = 0;
  private readonly livingTargetsBuf: AllyTarget[] = [];
  private readonly combatCtx: CombatContext;
  private readonly baseSpawns: readonly SwatSpawn[];
  private nextHunterId = 1;

  private readonly coverage: SwatCoverage;
  private readonly entry: SwatEntryCoordinator;
  private readonly obstacles: SwatObstacles;
  private readonly tactics: SwatTacticsCoordinator;
  private readonly routePlanner: SwatRoutePlanner;
  private readonly restraint: SwatRestraint;
  private readonly hotSpots: SwatHotSpotCoordinator;
  private readonly downListeners: ((pos: Vec3, byPlayer: boolean) => void)[] = [];
  readonly intel: SwatIntel;
  private civilianScanCd = 0;

  constructor(private readonly d: SwatTeamDeps) {
    this.root.name = 'swatTeam';
    this.rooms = d.rooms.filter((r) => !r.outdoor);
    this.baseSpawns = d.spawns.map((s) => ({ ...s }));
    const ctx: CombatContext = {
      player: d.player,
      colliders: d.colliders,
      playerDamage: (dmg, from, shooter, hitY) => {
        const before = d.player.hp;
        const hp = d.player.takeDamage(dmg, hitY);
        const dealt = before !== undefined && before > hp ? before - hp : dmg;
        d.bus.emit('playerHit', { shooter, damage: dealt, from, hp, head: d.player.lastHitHead === true });
      },
      doors: d.doors,
      bounds: d.bounds,
      stairs: d.stairs,
      rooms: d.rooms,
      allies: d.suspects,
      standoff: () => d.standoff?.() ?? null,
    };
    this.combatCtx = ctx;
    this.intel = new SwatIntel(d.intel ?? DEFAULT_SWAT_INTEL, (pos) => this.coverage.indoorRoomAt(pos.x, pos.z, pos.y));
    this.routePlanner = new SwatRoutePlanner(d);
    this.restraint = new SwatRestraint({
      d,
      hunters: this.hunters,
      radio: (h, text, voice, force) => this.radio(h, text, voice, force),
      queueRadio: (h, text, voice) => this.queueRadio(h, text, voice),
    });

    const self = this;
    this.coverage = new SwatCoverage({
      d: this.d,
      rooms: this.rooms,
      hunters: this.hunters,
      get radioCd() {
        return self.radioCd;
      },
      get lastSightingAge() {
        return self.lastSightingAge;
      },
      portals: () => this.entry.portals(),
      doorById: (id) => this.doorById(id),
      planRoute: (from, goal, skip) => this.routePlanner.plan(from, goal, skip),
      radio: (h, text, voice, force) => this.radio(h, text, voice, force),
      intel: this.intel,
    });

    this.entry = new SwatEntryCoordinator({
      d: this.d,
      rooms: this.rooms,
      hunters: this.hunters,
      get currentPressure() {
        return self.currentPressure;
      },
      get mediaScrutiny() {
        return self.mediaScrutiny;
      },
      get radioSpeakGap() {
        return self.radioSpeakGap;
      },
      get radioQueueLength() {
        return self.radioQueue.length;
      },
      get breachIntel() {
        return self._breachIntel;
      },
      doorById: (id) => this.doorById(id),
      indoorRoomAt: (x, z, y) => this.coverage.indoorRoomAt(x, z, y),
      isDoorBeingBreached: (doorId, exclude) => this.isDoorBeingBreached(doorId, exclude),
      radio: (h, text, voice, force) => this.radio(h, text, voice, force),
      queueRadio: (h, text, voice) => this.queueRadio(h, text, voice),
      trimRadioQueueToOne: () => {
        while (this.radioQueue.length > 1) this.radioQueue.pop();
      },
      get mirrorSec() {
        return self.mirrorSec;
      },
      wantsMirror: (h, door) => this.wantsMirror(h, door),
      announceMirror: (h) => this.announceMirror(h),
      resolveMirror: (h, door) => this.resolveMirror(h, door),
      throwEntryUtility: (by, target, fuse, opts) => this.tactics.throwEntryUtility(by, target, fuse, opts),
    });

    this.obstacles = new SwatObstacles({
      d: this.d,
      hunters: this.hunters,
      get started() {
        return self.started;
      },
      get lastSighting() {
        return self.lastSighting;
      },
      doorById: (id) => this.doorById(id),
      civilianInLine: (from, to) => this.coverage.civilianInLine(from, to),
      coveredByHostage: (x, z) => this.coverage.coveredByHostage(x, z),
      canPlayerHear: (pos, range) => this.canPlayerHear(pos, range),
      firstAlive: () => this.firstAlive(),
      radio: (h, text, voice, force) => this.radio(h, text, voice, force),
      onBlastKill: (h) => {
        this.d.weapons.removeTarget(h);
        this.kills++;
        this.tactics.onManDown(h);
      },
    });

    this.tactics = new SwatTacticsCoordinator({
      d: this.d,
      intel: this.intel,
      root: this.root,
      rooms: this.rooms,
      hunters: this.hunters,
      combatCtx: this.combatCtx,
      baseSpawns: this.baseSpawns,
      teamHost: this,
      get started() {
        return self.started;
      },
      get disposed() {
        return self.disposed;
      },
      get kills() {
        return self.kills;
      },
      get aliveCount() {
        return self.aliveCount;
      },
      get radioCd() {
        return self.radioCd;
      },
      get mediaScrutiny() {
        return self.mediaScrutiny;
      },
      nextHunterId: () => this.nextHunterId++,
      assignCells: () => this.assignCells(),
      portals: () => this.entry.portals(),
      reachablePortalLengths: (from) => this.entry.reachablePortalLengths(from),
      abortStacking: () => this.entry.abortStacking(),
      onDoorBreached: (by, doorId) => this.entry.onDoorBreached(by, doorId),
      shouldSuppressOpeningFlash: (doorId) => this.entry.shouldSuppressOpeningFlash(doorId),
      disarmTrappedDoorOnC2: (door) => this.obstacles.disarmTrappedDoorOnC2(door),
      roomAt: (x, z, y) => this.coverage.roomAt(x, z, y),
      indoorRoomAt: (x, z, y) => this.coverage.indoorRoomAt(x, z, y),
      unclearedIndoorRoom: (h) => this.coverage.unclearedIndoorRoom(h),
      roomName: (pos) => this.coverage.roomName(pos),
      hostageShieldUp: () => this.coverage.hostageShieldUp(),
      coveredByHostage: (x, z) => this.coverage.coveredByHostage(x, z),
      canPlayerHear: (pos, range) => this.canPlayerHear(pos, range),
      firstAlive: () => this.firstAlive(),
      radio: (h, text, voice, force) => this.radio(h, text, voice, force),
      queueRadio: (h, text, voice) => this.queueRadio(h, text, voice),
    });

    this.hotSpots = new SwatHotSpotCoordinator({
      d: this.d,
      rooms: this.rooms,
      hunters: this.hunters,
      get clock() {
        return self.clock;
      },
      get currentPressure() {
        return self.currentPressure;
      },
      get lastSightingAge() {
        return self.lastSightingAge;
      },
      doorById: (id) => this.doorById(id),
      portals: () => this.entry.portals(),
      roomName: (pos) => this.coverage.roomName(pos),
      flashAvailable: (target) => this.tactics.flashAvailable(target),
      gasAvailable: (target) => this.tactics.gasAvailable(target),
      throwFlashAtSpot: (by, target) => this.tactics.throwFlashAtSpot(by, target),
      throwGasAtSpot: (by, target) => this.tactics.throwGasAtSpot(by, target),
      suppress: (by, at) => this.tactics.suppress(by, at),
      radio: (h, text, voice, force) => this.radio(h, text, voice, force),
      queueRadio: (h, text, voice) => this.queueRadio(h, text, voice),
    });

    const spawns = resolveSwatSpawns(d.spawns, d.count, d.colliders);
    for (let i = 0; i < spawns.length; i++) {
      const idNum = this.nextHunterId++;
      const h = new SwatHunter(
        `swat_${idNum}`,
        `Red-${i + 1}`,
        NAMES[(idNum - 1) % NAMES.length]!,
        spawns[i]!,
        this,
        ctx,
        d.bus,
        d.textures,
        isShieldRole(i, spawns.length),
      );
      this.hunters.push(h);
      this.root.add(h.body.group);
      this.root.add(h.optics.group);
      d.weapons.addTarget(h);
    }
    this.assignCells();
    const focus = this.rooms[0];
    if (focus) for (const h of this.hunters) h.body.faceToward(focus.x, focus.z);

    this.unsubs.push(
      d.bus.on('shotFired', (e) => {
        if (e.shooter === 'player') this.markPlayerHostile('shot');
      }),
      d.bus.on('entityHit', (e) => {
        if (e.shooter === 'player' && !e.nonlethal) this.markPlayerHostile('shot');
        if (e.nonlethal || e.shooter.startsWith('swat_')) return;
        const h = this.hunters.find((x) => x.id === e.targetId);
        if (!h || !h.alive) return;
        const p = d.player.position;
        const from = { x: p.x, y: p.y, z: p.z };
        this.intel.reportThreat(from, 'shot');
        const victimSaw = h.sees || (h.state === 'engage' && h.lostSec < 0.8);
        const downed = h.takeHit(e.damage, from);
        this.hotSpots.onOfficerShot(h, from, downed, victimSaw);
        if (downed) {
          d.weapons.removeTarget(h);
          this.kills++;
          this.tactics.onManDown(h);
          this.notifyDown(h, true);
        } else {
          this.abortStacking();
          this.shareSighting(from);
          this.tactics.alertTeam(from, true, 30, h);
        }
      }),
      d.bus.on('bulletImpact', (e) => {
        if (e.shooter !== 'player' || this.shieldHintShown) return;
        for (const h of this.hunters) {
          if (!h.alive || !h.shielded) continue;
          const b = h.body.getAABB();
          const m = 0.12;
          if (e.pos.x < b.min.x - m || e.pos.x > b.max.x + m || e.pos.z < b.min.z - m || e.pos.z > b.max.z + m || e.pos.y > b.max.y + m) continue;
          this.shieldHintShown = true;
          d.subtitle.show(
            t('防弾盾に弾かれた！ 腰より下を撃つか、側面・背後へ回り込め', 'Blocked by ballistic shield! Aim below the waist or flank around!'),
            2.6,
          );
          return;
        }
      }),
      d.bus.on('noise', (e) => this.tactics.onNoise(e.pos, e.radius, e.kind, e.source)),
      d.bus.on('playerBlinded', (e) => {
        if (e.duration > 0.3) this.triggerRush(e.pos, 'blind');
      }),
      d.bus.on('flashDetonated', (e) => {
        if (e.thrower && e.thrower.startsWith('swat_')) return;
        for (const h of this.hunters) {
          if (!h.alive) continue;
          const c = h.body.chestPos();
          const dist = Math.hypot(c.x - e.pos.x, c.y - e.pos.y, c.z - e.pos.z);
          if (dist > e.radius) continue;
          if (!hasLineOfSight(d.colliders, c, { x: e.pos.x, y: e.pos.y + 0.1, z: e.pos.z })) continue;
          h.onFlashed(e.blindSec * (1 - 0.6 * (dist / e.radius)));
        }
      }),
    );
  }

  onOfficerDown(cb: (pos: Vec3, byPlayer: boolean) => void): () => void {
    this.downListeners.push(cb);
    return () => {
      const i = this.downListeners.indexOf(cb);
      if (i >= 0) this.downListeners.splice(i, 1);
    };
  }

  private notifyDown(h: SwatHunter, byPlayer: boolean): void {
    const pos = { x: h.body.px, y: h.body.footY, z: h.body.pz };
    for (const cb of [...this.downListeners]) cb(pos, byPlayer);
  }

  private assignCells(): void {
    let i = 0;
    const sizes = cellSizes(this.hunters.length);
    sizes.forEach((size, c) => {
      const members = this.hunters.slice(i, i + size);
      const name = CELL_NAMES[c % CELL_NAMES.length]!;
      members.forEach((m, k) => {
        m.cell = members;
        m.cellIndex = c;
        m.cellName = name;
        m.callsign = `${name}-${k + 1}`;
      });
      i += size;
    });
  }

  get lastSighting(): Vec3 | null {
    return this.tactics.lastSighting;
  }
  set lastSighting(v: Vec3 | null) {
    this.tactics.lastSighting = v;
  }

  get aimSettle(): AimSettleParams | undefined {
    return this.d.aimSettle;
  }

  get playerHostile(): boolean {
    return this._playerHostile;
  }

  get playerSurrendering(): boolean {
    return this.d.isPlayerSurrendering?.() ?? false;
  }

  get playerSurrendered(): boolean {
    return this.d.isPlayerSurrendered?.() ?? false;
  }

  markPlayerHostile(_reason: HostileReason): void {
    this._playerHostile = true;
  }

  onChallengeContact(by: SwatHunter, pos: Vec3): void {
    this.abortStacking();
    this.shareSighting(pos);
    if (this.challengeContactCd <= 0) {
      this.challengeContactCd = 5.5;
      const chest = by.body.chestPos();
      const dx = pos.x - by.body.px;
      const dz = pos.z - by.body.pz;
      const l = Math.hypot(dx, dz) || 1;
      this.d.bus.emit('warningCall', { pos: chest, dir: { x: dx / l, y: 0, z: dz / l } });
      if (this.canPlayerHear(chest, 18)) {
        this.d.subtitle.show(
          t(
            'SWAT「警察だ！武器を捨てろ！」（Space 長押しで投降）',
            'SWAT: "Police! Drop your weapon!" (Hold Space to surrender)',
          ),
          2.6,
        );
      }
      const [ja, en] = pickRadio(CHALLENGE_CALL);
      this.radio(by, ja, en, true);
    }
  }

  onChallengeLessLethal(by: SwatHunter): void {
    const [ja, en] = pickRadio(CHALLENGE_LESS_LETHAL);
    this.radio(by, ja, en, true);
  }

  onPlayerSurrenderSpotted(by: SwatHunter): void {
    if (this.surrenderSpottedCd > 0) return;
    this.surrenderSpottedCd = 4.0;
    const [ja, en] = pickRadio(CEASE_FIRE_SURRENDER);
    this.radio(by, ja, en, true);
    const chest = by.body.chestPos();
    if (this.canPlayerHear(chest, 18)) {
      this.d.subtitle.show(
        t('SWAT「撃つな！両手を上げている！そのまま動くな！」', 'SWAT: "Hold fire! Hands are up! Do not move!"'),
        2.2,
      );
    }
  }

  onPlayerArrestMove(by: SwatHunter): void {
    if (this.arrestRadioSent) return;
    this.arrestRadioSent = true;
    const [ja, en] = pickRadio(ARREST_PLAYER);
    this.radio(by, ja, en, true);
    const chest = by.body.chestPos();
    if (this.canPlayerHear(chest, 18)) {
      this.d.subtitle.show(
        t('SWAT「よし、そのまま動くな！確保する！」', 'SWAT: "Good, stay down! Moving to cuff!"'),
        2.2,
      );
    }
  }

  get reactionSec(): number {
    return this.tactics.reactionSec;
  }
  set reactionSec(v: number) {
    this.tactics.reactionSec = v;
  }

  get pepperShots(): number {
    return this.tactics.pepperShots;
  }
  set pepperShots(v: number) {
    this.tactics.pepperShots = v;
  }

  get trapsDisarmed(): number {
    return this.obstacles.trapsDisarmed;
  }
  set trapsDisarmed(v: number) {
    this.obstacles.trapsDisarmed = v;
  }

  get trapKills(): number {
    return this.obstacles.trapKills;
  }
  set trapKills(v: number) {
    this.obstacles.trapKills = v;
  }

  visionFovDeg = VISION_FOV_DEG;
  visionRangeMul = 1;

  setDarkness(dark: boolean, playerLit: boolean): void {
    this.visionFovDeg = dark && !playerLit ? NVG_FOV_DEG : VISION_FOV_DEG;
    this.visionRangeMul = dark && playerLit ? LIT_TARGET_RANGE_MUL : 1;
  }

  get playerCrouching(): boolean {
    return this.d.player.isCrouching;
  }

  get playerYawRad(): number {
    return this.d.player.yawRad;
  }

  get aliveCount(): number {
    return this.hunters.filter((h) => h.alive).length;
  }

  get total(): number {
    return this.hunters.length;
  }

  get hotSpotMemory(): SwatHotSpotCoordinator['memory'] {
    return this.hotSpots.memory;
  }

  get hotSpotTacticLog(): readonly string[] {
    return this.hotSpots.tacticLog;
  }

  get restraintStats(): { cuffed: number; betrayed: number; active: number } {
    return { cuffed: this.restraint.cuffed, betrayed: this.restraint.betrayed, active: this.restraint.activeJobs };
  }

  portalIds(): string[] {
    return this.entry.portals().map((p) => p.id);
  }

  get hasStarted(): boolean {
    return this.started;
  }

  get entryPhase(): 'idle' | 'stacking' | 'countdown' | 'entered' {
    return this.entry.phase;
  }

  get currentPressure(): number {
    return this.tactics.currentPressure;
  }

  get lastSightingAge(): number {
    return this.tactics.lastSightingAge;
  }

  get clock(): number {
    return this.entry.clock;
  }

  get sweepProgress(): { seen: number; cleared: number; total: number; rooms: number } {
    return this.coverage.progress();
  }

  withdraw(): boolean {
    return this.tactics.withdraw();
  }

  livingTargets(): AllyTarget[] {
    this.livingTargetsBuf.length = 0;
    for (let i = 0; i < this.hunters.length; i++) {
      const h = this.hunters[i]!;
      if (h.alive) this.livingTargetsBuf.push(h.targetWrapper);
    }
    return this.livingTargetsBuf;
  }

  doorById(id: string): Door | null {
    return this.d.doors.doors.find((door) => door.id === id) ?? null;
  }

  routeFrom(
    x: number,
    z: number,
    y: number,
    goal: Vec3,
    preferPortalId?: string | null,
    mode: 'hold' | 'attack' = 'hold',
    blacklist?: { has(id: string): boolean },
    prevPhase?: EntryRoute['phase'] | null,
    prevEntryId?: string | null,
  ): EntryRoute {
    return this.entry.routeFrom(x, z, y, goal, preferPortalId, mode, blacklist, prevPhase, prevEntryId);
  }

  hasAlternateEntry(from: Vec3, exceptId: string, blacklist?: { has(id: string): boolean }): boolean {
    return this.entry.hasAlternateEntry(from, exceptId, blacklist);
  }

  setScouted(on: boolean): void {
    this.scouted = on;
    if (!on) this.intelRooms.length = 0;
  }

  setMediaScrutiny(on: boolean): void {
    this.mediaScrutiny = on;
    this.tactics.setMediaScrutiny(on);
    this.entry.setMediaScrutiny(on);
  }

  get isMediaScrutiny(): boolean {
    return this.mediaScrutiny;
  }

  seedIntelRooms(roomIds: readonly string[]): void {
    for (const id of roomIds) if (!this.intelRooms.includes(id)) this.intelRooms.push(id);
    if (roomIds.length > 0) this.scouted = true;
    if (this.started) this.recordIntelRooms();
  }

  private recordIntelRooms(): void {
    for (const id of this.intelRooms) {
      const room = this.rooms.find((r) => r.id === id);
      if (!room) continue;
      this.hotSpots.memory.record({ x: room.x, y: room.floorY ?? 0, z: room.z }, null, this.clock, false, true);
    }
  }

  private resolveScoutedBreachIntel(): BreachIntel | null {
    if (this._breachIntel) return this._breachIntel;
    if (!this.scouted) return null;
    const leakedId = this.intelRooms[0];
    const leakedRoom = leakedId ? (this.rooms.find((r) => r.id === leakedId) ?? null) : null;
    if (leakedRoom) {
      return {
        roomId: leakedRoom.id,
        x: leakedRoom.x,
        y: leakedRoom.floorY ?? 0,
        z: leakedRoom.z,
        name: leakedRoom.name,
      };
    }
    const p = this.d.player.position;
    const room = this.coverage.indoorRoomAt(p.x, p.z, p.y);
    if (!room) return null;
    return { roomId: room.id, x: room.x, y: room.floorY ?? p.y, z: room.z, name: room.name };
  }

  get leakedIntelRooms(): readonly string[] {
    return this.intelRooms;
  }

  get breachIntel(): BreachIntel | null {
    return this._breachIntel;
  }

  clearBreachIntel(): void {
    this._breachIntel = null;
  }

  beginAssault(): void {
    if (this.started) return;
    this.started = true;
    if (this.scouted) {
      const bi = this.resolveScoutedBreachIntel();
      if (bi) {
        this._breachIntel = bi;
        this.intel.reportThreat({ x: bi.x, y: bi.y, z: bi.z }, 'seen', bi.roomId);
        const speaker = this.hunters.find((h) => h.alive);
        this.radio(
          speaker,
          this.mediaScrutiny
            ? `配信映像の内装から特定した。犯人は${bi.name}だ`
            : `差し入れのカメラで確認した。犯人は${bi.name}だ`,
          this.mediaScrutiny
            ? `Livestream background matched. Suspect is in ${tRoomName(bi.name)}.`
            : `The supply-drop camera confirms it. Suspect is in ${tRoomName(bi.name)}.`,
          true,
        );
      }
    }
    this.recordIntelRooms();
    this.entry.beginAssault();
  }

  getEntryStyle(): EntryMode {
    return this.entry.getEntryStyle();
  }

  setEntryStyleOverride(mode: EntryMode | null): void {
    this.entry.setEntryStyleOverride(mode);
  }

  /** 現在の生存隊員と装備残数から、交渉の「探りを入れる」用の編成・装備サマリを返す */
  getGearSummary(): SwatGearSummary {
    const living = this.hunters.filter((h) => h.alive);
    const cellMap = new Map<number, SwatHunter[]>();
    for (const h of living) {
      let list = cellMap.get(h.cellIndex);
      if (!list) {
        list = [];
        cellMap.set(h.cellIndex, list);
      }
      list.push(h);
    }
    const cells = [...cellMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, members]) => ({ name: members[0]!.cellName, count: members.length }));
    const util = this.tactics.utilityLeft;
    return {
      officers: living.length,
      cellCount: cells.length,
      cells,
      entryStyle: this.getEntryStyle(),
      shields: living.filter((h) => h.shielded).length,
      flashbangs: util.flash,
      tearGas: this.d.tearGas ? util.gas : 0,
      hasC2: true,
      hasPepper: true,
    };
  }

  /** beginAssault() と同一ロジックで、各班が狙っている外周突入口の一覧を返す（純粋参照） */
  predictEntryPortals(): PredictedSwatEntry[] {
    return this.entry.predictEntryPortals(this.resolveScoutedBreachIntel());
  }

  /** 探り 1 段階目: 人数・班編成・突入方針（日英） */
  describeProbeStage1(): string {
    const g = this.getGearSummary();
    const sizeText =
      g.cellCount >= 2
        ? t(`${g.officers} 名（${g.cellCount} 班編成）`, `${g.officers} officers (${g.cellCount} elements)`)
        : t(`${g.officers} 名`, `${g.officers} officers`);
    const postureText =
      g.entryStyle === 'stealth'
        ? t('静音進入の構え（無施錠扉はミラー・パイ切り、施錠扉はブリーチ）', 'quiet entry posture (mirror & pie unlocked doors, breach locked)')
        : t('強襲突入の構え（閃光弾で一気に踏み込む）', 'dynamic assault posture (fast breach with flashbangs)');
    return `${sizeText} / ${postureText}`;
  }

  /** 探り 2 段階目: 防弾盾・閃光弾・CS ガス・C2 携行構成（日英） */
  describeProbeStage2(): string {
    const g = this.getGearSummary();
    const shieldText =
      g.shields > 0
        ? t(`防弾盾 ${g.shields} 名`, `${g.shields} ballistic ${g.shields === 1 ? 'shield' : 'shields'}`)
        : t('防弾盾なし', 'no shield');
    const utilText = t(
      `閃光弾 ${g.flashbangs}・CS ガス ${g.tearGas}`,
      `${g.flashbangs} flash, ${g.tearGas} CS gas`,
    );
    const c2Text = g.hasC2 ? t('C2 爆薬携行', 'C2 charges') : '';
    return [shieldText, utilText, c2Text].filter(Boolean).join(' / ');
  }

  /** 探り 3 段階目: 狙っている突入口の方角・部屋名（compact=true は準備 HUD 用短縮表記） */
  describeProbeStage3(compact = false): string {
    const entries = this.predictEntryPortals();
    if (entries.length === 0) {
      return t('外周の突入口を特定できず', 'Could not pinpoint exterior entries');
    }
    const items = entries.map((e) => {
      const roomLabel = e.roomName ? tRoomName(e.roomName) : null;
      const roomPart = roomLabel ? t(`（${roomLabel}）`, ` (${roomLabel})`) : '';
      const dirPart = t(e.dirJa, e.dirEn);
      if (compact) return `${dirPart}${roomPart}`;
      return t(
        `${e.cells.join('・')}班 → ${e.dirJa}${roomPart}`,
        `${e.cells.join('/')} → ${e.dirEn}${roomPart}`,
      );
    });
    return items.join(compact ? t('・', ', ') : ' / ');
  }

  abortStacking(): void {
    this.entry.abortStacking();
  }

  update(rawDt: number): void {
    if (this.disposed) return;
    const dt = Math.min(rawDt, 0.05);
    this.radioCd = Math.max(0, this.radioCd - dt);
    this.radioSpeakGap = Math.max(0, this.radioSpeakGap - dt);
    this.challengeContactCd = Math.max(0, this.challengeContactCd - dt);
    this.surrenderSpottedCd = Math.max(0, this.surrenderSpottedCd - dt);
    if (this.started && !this._playerHostile && this.coverage.playerHoldsHostage()) {
      this.markPlayerHostile('hostage');
    }
    this.tactics.tickTimers(dt);
    this.intel.tick(dt);
    if (this.started) this.scanCivilians(dt);
    this.routePlanner.tick(dt);
    this.coverage.tickTimers(dt);
    this.obstacles.tickTimers(dt);
    this.entry.tickClock(dt);

    if (this.radioSpeakGap <= 0 && this.radioQueue.length > 0) {
      const next = this.radioQueue.shift()!;
      const speaker = next.hunter.alive ? next.hunter : this.firstAlive();
      if (speaker) this.emitRadioNow(speaker, next.text, next.voice);
    }

    if (this.started) {
      this.tactics.updatePressure(dt);
      this.entry.updateEntryCoordination(dt);
      this.entry.updateEntryGroups(dt);
      this.tactics.updateAntiCamping(dt);
      this.restraint.update(dt);
      this.hotSpots.update(dt);
    }
    for (const h of this.hunters) h.update(dt);
    this.tactics.updateArmedC2(dt);
    this.tactics.updatePincerRefresh();
    this.tactics.updateC2Blasts(dt);
    this.coverage.tickCoverage(dt, this.started);
    this.separate(dt);
    this.updateOptics();
    this.coverage.flushPendingHunt();
  }

  private updateOptics(): void {
    for (const h of this.hunters) {
      if (
        !h.alive ||
        h.state === 'staging' ||
        h.state === 'disarm' ||
        h.blindLeft > 0 ||
        h.body.getReadyPose() === 'low' ||
        !h.body.getMuzzlePose(this.muzzleOriginTmp, this.muzzleDirTmp)
      ) {
        h.optics.hide();
        continue;
      }
      h.optics.update(this.muzzleOriginTmp, this.muzzleDirTmp, this.d.colliders);
    }
  }

  private separate(dt: number): void {
    const hs = this.hunters;
    const maxPush = SEPARATION_SPEED * dt;
    const isFixed = (h: SwatHunter): boolean =>
      (h.state === 'stack' && h.stackReady) || h.state === 'pie' || h.state === 'entry';
    for (let i = 0; i < hs.length; i++) {
      const a = hs[i]!;
      if (!a.alive || a.state === 'staging') continue;
      for (let j = i + 1; j < hs.length; j++) {
        const b = hs[j]!;
        if (!b.alive || b.state === 'staging') continue;
        if (Math.abs(a.body.footY - b.body.footY) > 0.6) continue;
        let dx = b.body.px - a.body.px;
        let dz = b.body.pz - a.body.pz;
        let d = Math.hypot(dx, dz);
        const fa = isFixed(a);
        const fb = isFixed(b);
        if (fa || fb) {
          if (d >= SEPARATION_FIXED_DIST) continue;
          if (d < 1e-4) {
            dx = Math.cos(i * 2.4);
            dz = Math.sin(i * 2.4);
            d = 1;
          }
          const push = Math.min(maxPush, SEPARATION_FIXED_DIST - Math.min(d, SEPARATION_FIXED_DIST));
          const ux = dx / d;
          const uz = dz / d;
          let aHigher = true;
          if (fa && !fb) aHigher = true;
          else if (!fa && fb) aHigher = false;
          else if (a.entryGroup && a.entryGroup === b.entryGroup) aHigher = a.entryOrder <= b.entryOrder;
          else aHigher = a.cellIndex <= b.cellIndex;
          if (aHigher) this.nudge(b, ux * push, uz * push);
          else this.nudge(a, -ux * push, -uz * push);
          continue;
        }
        if (d >= SEPARATION_DIST) continue;
        if (d < 1e-4) {
          dx = Math.cos(i * 2.4);
          dz = Math.sin(i * 2.4);
          d = 1;
        }
        const push = Math.min(maxPush * SEPARATION_LOOSE_MUL, ((SEPARATION_DIST - Math.min(d, SEPARATION_DIST)) / 2) * SEPARATION_LOOSE_MUL);
        const ux = dx / d;
        const uz = dz / d;
        this.nudge(a, -ux * push, -uz * push);
        this.nudge(b, ux * push, uz * push);
      }
    }
  }

  private nudge(h: SwatHunter, dx: number, dz: number): void {
    const x = h.body.px + dx;
    const z = h.body.pz + dz;
    if (blockedAtFiltered(this.d.colliders, x, z, 0.3, h.body.footY)) return;
    h.body.setPosition(x, z, h.body.footY, false);
  }

  getMinimapStates(): { name: string; x: number; z: number; y: number; yawRad: number; down: boolean }[] {
    return this.hunters.map((h) => ({
      name: h.callsign,
      x: h.body.px,
      z: h.body.pz,
      y: h.body.footY,
      yawRad: h.body.yawRad,
      down: !h.alive,
    }));
  }

  shareSighting(pos: Vec3): void {
    this.intel.reportThreat(pos, 'seen');
    this.tactics.shareSighting(pos);
  }

  private scanCivilians(dt: number): void {
    this.civilianScanCd -= dt;
    if (this.civilianScanCd > 0) return;
    this.civilianScanCd = 0.5;
    for (const c of this.d.civilians()) {
      if (!c.alive) continue;
      const cc = c.body.chestPos();
      for (const h of this.hunters) {
        if (!h.alive || h.state === 'staging' || h.blindLeft > 0) continue;
        const eye = h.body.chestPos();
        if (Math.abs(eye.y - cc.y) > 2.2 || Math.hypot(eye.x - cc.x, eye.z - cc.z) > CIVILIAN_SPOT_RANGE) continue;
        if (!hasLineOfSight(this.d.colliders, eye, cc)) continue;
        this.intel.reportCivilian({ x: c.body.px, y: c.body.footY, z: c.body.pz });
        break;
      }
    }
  }

  get mirrorSec(): number {
    return (this.d.mirror ?? DEFAULT_SWAT_MIRROR).durationSec;
  }

  roomBeyondDoor(h: SwatHunter, door: Door): RoomDef | null {
    const side = (h.body.px - door.centerX) * door.normalX + (h.body.pz - door.centerZ) * door.normalZ >= 0 ? 1 : -1;
    return this.coverage.indoorRoomAt(door.centerX - door.normalX * side * 1.6, door.centerZ - door.normalZ * side * 1.6, door.sillY);
  }

  wantsMirror(h: SwatHunter, door: Door): boolean {
    if (!this.started || h.sees || h.blindLeft > 0) return false;
    if (this.lastSighting && this.lastSightingAge < MIRROR_SKIP_AFTER_CONTACT_SEC) return false;
    const room = this.roomBeyondDoor(h, door);
    if (!room) return false;
    return !this.intel.knows(room.id);
  }

  resolveMirror(h: SwatHunter, door: Door): void {
    const room = this.roomBeyondDoor(h, door);
    if (!room) return;
    const side = (h.body.px - door.centerX) * door.normalX + (h.body.pz - door.centerZ) * door.normalZ >= 0 ? 1 : -1;
    const candidates: MirrorCandidate[] = [];
    const p = this.d.player;
    const pc = { x: p.position.x, y: p.position.y + 1.2, z: p.position.z };
    if (p.alive !== false && !this.playerSurrendered) candidates.push({ id: 'player', kind: 'suspect', armed: true, chest: pc });
    for (const a of this.d.suspects?.() ?? []) candidates.push({ id: a.id, kind: 'suspect', armed: true, chest: a.getChest() });
    for (const c of this.d.civilians()) {
      if (c.alive) candidates.push({ id: `civ_${candidates.length}`, kind: 'civilian', armed: false, chest: c.body.chestPos() });
    }
    const res = scanMirrorContacts({
      doorCenter: { x: door.centerX, z: door.centerZ },
      far: { x: -door.normalX * side, z: -door.normalZ * side },
      sillY: door.sillY,
      candidates,
      cfg: this.d.mirror ?? DEFAULT_SWAT_MIRROR,
      colliders: this.d.colliders,
    });
    let threats = 0;
    let civs = 0;
    for (const c of res.seen) {
      const pos = { x: c.chest.x, y: c.chest.y - 1.2, z: c.chest.z };
      if (c.kind === 'suspect') {
        threats++;
        this.intel.reportThreat(pos, 'mirror', room.id);
      } else {
        civs++;
        this.intel.reportCivilian(pos, room.id);
      }
    }
    if (threats === 0 && civs === 0) this.intel.reportEmpty(room.id);
    const [ja, en] = mirrorResultLine(threats, civs);
    this.queueRadio(h, ja, en);
  }

  announceMirror(h: SwatHunter): void {
    const [ja, en] = pickRadio(MIRROR_START);
    this.queueRadio(h, ja, en);
  }

  onContact(by: SwatHunter, pos: Vec3): void {
    this._breachIntel = null;
    this.tactics.onContact(by, pos);
  }

  triggerRush(pos: Vec3, reason: 'blind' | 'reload' | 'pepper' | 'lowHp'): boolean {
    return this.tactics.triggerRush(pos, reason);
  }

  onBreach(by: SwatHunter, door: Door): void {
    this.tactics.onBreach(by, door);
  }

  shouldUseC2(doorId: string): boolean {
    return this.tactics.shouldUseC2(doorId);
  }

  onC2PlantStart(by: SwatHunter, door: Door): void {
    this.tactics.onC2PlantStart(by, door);
  }

  c2PlantProgress(doorId: string): number {
    return this.tactics.c2PlantProgress(doorId);
  }

  saveC2PlantProgress(doorId: string, sec: number): void {
    this.tactics.saveC2PlantProgress(doorId, sec);
  }

  armC2(by: SwatHunter, door: Door, side: number): void {
    this.tactics.armC2(by, door, side);
  }

  isC2Armed(doorId: string): boolean {
    return this.tactics.isC2Armed(doorId);
  }

  emitC2Beep(door: Door, urgent: boolean): void {
    this.tactics.emitC2Beep(door, urgent);
  }

  detonateC2(by: SwatHunter, door: Door, side: number): void {
    this.tactics.detonateC2(by, door, side);
  }

  tryFlash(by: SwatHunter, target: Vec3): void {
    this.tactics.tryFlash(by, target);
  }

  suppress(by: SwatHunter, at: Vec3): void {
    this.tactics.suppress(by, at);
  }

  firePepper(by: SwatHunter, at: Vec3): void {
    this.tactics.firePepper(by, at);
  }

  markEntryLookSector(h: SwatHunter, look: Vec3): void {
    this.coverage.markEntryLookSector(h, look);
  }

  markSeenAround(x: number, z: number, y: number, radius: number): void {
    this.coverage.markSeenAround(x, z, y, radius);
  }

  markBad(c: CoverCell, by?: SwatHunter): void {
    this.coverage.markBad(c, by);
  }

  pickCell(h: SwatHunter): CoverCell | null {
    return this.coverage.pickCell(h);
  }

  nextClearCell(h: SwatHunter): CoverCell | null {
    return this.coverage.nextClearCell(h);
  }

  markCleared(r: RoomDef, by?: SwatHunter): void {
    if (this._breachIntel?.roomId === r.id) this._breachIntel = null;
    this.coverage.markCleared(r, by);
  }

  markRoomAt(x: number, z: number, y: number): void {
    if (this._breachIntel && this.coverage.indoorRoomAt(x, z, y)?.id === this._breachIntel.roomId) {
      this._breachIntel = null;
    }
    this.coverage.markRoomAt(x, z, y);
  }

  indoorRoomAt(x: number, z: number, y: number): RoomDef | null {
    return this.coverage.indoorRoomAt(x, z, y);
  }

  unclearedIndoorRoom(h: SwatHunter): RoomDef | null {
    return this.coverage.unclearedIndoorRoom(h);
  }

  sameIndoorRoom(x: number, z: number, y: number, goal: Vec3): boolean {
    return this.coverage.sameIndoorRoom(x, z, y, goal);
  }

  isDoorBeingBreached(doorId: string, exclude?: SwatHunter): boolean {
    if (this.tactics.isC2Armed(doorId)) return true;
    return this.hunters.some((h) => h !== exclude && h.alive && h.state === 'breach' && h.breachDoorId === doorId);
  }

  isBarricadeBeingBreached(barricadeId: string, exclude?: SwatHunter): boolean {
    return this.hunters.some((h) => h !== exclude && h.alive && h.state === 'breach' && h.breachBarricadeId === barricadeId);
  }

  listArchBarricades(): readonly BarricadeInfo[] {
    return this.obstacles.listArchBarricades();
  }

  damageBarricade(barricadeId: string, damage: number): boolean {
    return this.obstacles.damageBarricade(barricadeId, damage);
  }

  planRoute(from: Vec3, goal: Vec3, skip?: ReadonlySet<string>): RoutePlan {
    return this.routePlanner.plan(from, goal, skip);
  }

  findLockedDoor(h: SwatHunter, goal: Vec3, skip: ReadonlySet<string>): Door | null {
    let best: Door | null = null;
    let bestScore = Infinity;
    for (const door of this.d.doors.doors) {
      if (!door.locked || skip.has(door.id) || this.trapHeld(door) || this.isDoorBeingBreached(door.id, h)) continue;
      if (Math.abs(door.sillY - h.body.footY) > 0.75 && Math.abs(door.sillY - goal.y) > 0.75) continue;
      const dh = Math.hypot(door.centerX - h.body.px, door.centerZ - h.body.pz);
      if (dh > 22) continue;
      const score = dh + Math.hypot(door.centerX - goal.x, door.centerZ - goal.z);
      if (score < bestScore) {
        bestScore = score;
        best = door;
      }
    }
    return best;
  }

  coveredByHostage(x: number, z: number): boolean {
    return this.coverage.coveredByHostage(x, z);
  }

  civilianInLine(from: Vec3, to: Vec3): boolean {
    return this.coverage.civilianInLine(from, to);
  }

  friendlyInLine(shooter: SwatHunter, from: Vec3, to: Vec3): boolean {
    return this.coverage.friendlyInLine(shooter, from, to);
  }

  otherHunterPositions(exclude: SwatHunter): FriendlyPos[] {
    return this.coverage.otherHunterPositions(exclude);
  }

  attachBarricades(hooks: BarricadeHooks): void {
    this.obstacles.attachBarricades(hooks);
    this.routePlanner.attachBarricades(hooks);
  }

  tryShootBarricade(h: SwatHunter, dt: number): boolean {
    return this.obstacles.tryShootBarricade(h, dt);
  }

  attachTraps(traps: TrapHooks): void {
    this.obstacles.attachTraps(traps);
  }

  trapHeld(door: Door): boolean {
    return this.obstacles.trapHeld(door);
  }

  trapStillThere(door: Door): boolean {
    return this.obstacles.trapStillThere(door);
  }

  checkTraps(h: SwatHunter): void {
    this.obstacles.checkTraps(h);
  }

  abandonDisarm(door: Door): void {
    this.obstacles.abandonDisarm(door);
  }

  finishDisarm(h: SwatHunter, door: Door, success: boolean): void {
    this.obstacles.finishDisarm(h, door, success);
  }

  applyBlast(pos: Vec3, radius: number, maxDamage: number): void {
    this.markPlayerHostile('trap');
    this.obstacles.applyBlast(pos, radius, maxDamage);
  }

  /** ドアトラップの起爆・目視発見の判定に使う生存隊員の位置 */
  *trapTriggerPositions(): Generator<{ x: number; z: number; footY: number }> {
    if (!this.started) return;
    for (const h of this.hunters) if (h.alive) yield { x: h.body.px, z: h.body.pz, footY: h.body.footY };
  }

  private firstAlive(): SwatHunter | undefined {
    return this.hunters.find((h) => h.alive);
  }

  private canPlayerHear(pos: Vec3, range: number): boolean {
    const p = this.d.player.position;
    return Math.hypot(p.x - pos.x, p.z - pos.z) <= range;
  }

  emitSwatFootstep(pos: Vec3, heavy: boolean): void {
    if (this.disposed) return;
    this.d.bus.emit('swatFootstep', { pos, heavy });
  }

  private emitRadioNow(h: SwatHunter, text: string, voice: string): void {
    this.radioCd = 3.5;
    this.radioSpeakGap = RADIO_STAGGER_SEC;
    const radioName = t('SWAT無線(傍受)', 'SWAT Radio (Intercepted)');
    this.d.bus.emit('allyRadio', { allyId: h.id, name: `${radioName} ${h.callsign}`, text, voiceText: voice });
  }

  private queueRadio(h: SwatHunter | undefined, text: string, voice: string): void {
    if (!h) return;
    const group = radioGroupKey(text);
    const now = this.clock;
    const teamKey = `team|${group}`;
    const selfKey = `${h.id}|${group}`;
    if (
      !this.radioRepeat.ready(teamKey, now, RADIO_SAME_TEAM_SEC) ||
      !this.radioRepeat.ready(selfKey, now, RADIO_SAME_SPEAKER_SEC)
    ) {
      return;
    }
    if (this.radioSpeakGap <= 0 && this.radioQueue.length === 0) {
      this.emitRadioNow(h, text, voice);
    } else if (this.radioQueue.length < 4) {
      this.radioQueue.push({ hunter: h, text, voice });
    } else {
      return;
    }
    this.radioRepeat.mark(teamKey, now);
    this.radioRepeat.mark(selfKey, now);
  }

  private radio(h: SwatHunter | undefined, text: string, voice: string, force = false): void {
    if (!h || (!force && this.radioCd > 0)) return;
    this.queueRadio(h, text, voice);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.tactics.dispose();
    this.hotSpots.dispose();
    this.radioQueue.length = 0;
    this.radioSpeakGap = 0;
    this.entry.dispose();
    for (const h of this.hunters) {
      this.d.weapons.removeTarget(h);
      h.dispose();
    }
    this.hunters.length = 0;
    disposeObject(this.root);
  }
}
