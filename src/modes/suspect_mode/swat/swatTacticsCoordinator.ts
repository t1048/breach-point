import * as THREE from 'three';
import type { NoiseKind, NoiseSource } from '../../../core/events';
import { t } from '../../../core/i18n';
import {
  BREACH_CALL,
  C2_DETONATE,
  C2_PLANT,
  FLASH,
  LESS_LETHAL,
  NOISE_BY_KIND,
  PRESS_BY_STEP,
  RUSH_BY_REASON,
  contactInRoom,
  dugInGasLine,
  flankLine,
  OUT_OF_FLASH,
  manDownLine,
  pickRadio,
} from './EnemySwatRadio';
import { DEFAULT_SWAT_HEARING, type RoomDef, type SwatHearingConfig, type Vec3 } from '../../../core/types';
import { decideEntryUtility, type EntryUtility, type SwatIntel } from './swatIntel';
import type { CombatContext } from '../SuspectModeCombat';
import { resolveFloorY } from '../../../ai/shared/SquadRoute';
import { noiseRayOriginY } from '../AccomplicePerception';
import {
  BASE_SHIELD_COMBAT,
  BASE_SWAT_COMBAT,
  BASE_SWAT_MOBILITY,
  SWAT_C2_BEEP_INTERVAL,
  SWAT_C2_FUSE_SEC,
  SWAT_C2_URGENT_AT_SEC,
  SWAT_C2_URGENT_BEEP_INTERVAL,
  SWAT_FLASH_MAX_DIST,
  SWAT_FLASH_MIN_DIST,
  SWAT_GAS_MAX_DIST,
  SWAT_GAS_MIN_DIST,
  SWAT_DEFAULT_GEAR,
  SWAT_PEPPER_RANGE,
  SWAT_RUSH_RADIUS,
  SWAT_RUSH_TEAM_COOLDOWN,
} from './EnemySwatProfile';
import {
  C2_BLAST_RADIUS,
  computeBallisticVelocity,
  evaluateC2BlastCone,
  isIndoorPoint,
  planFlashThrow,
  planPincerFlankGoal,
  selectPinningCell,
  shouldUseC2Breach,
  type EntryPortal,
  type EntryReach,
  type PinningCellInfo,
} from './EnemySwatTactics';
import { hasLineOfSight } from '../../../weapons/Flashbang';
import { RepeatGuard } from '../../../ai/shared/actionGuard';
import type { Door } from '../../../world/Door';
import { CAMP_FIREFIGHT_GRACE_SEC, lerp } from './swatHelpers';
import type { SwatHunter } from './SwatHunter';
import {
  BASE_REACTION_SEC,
  CAMP_GAS_THRESHOLD_SEC,
  FLASH_TEAM_CD,
  GAS_TEAM_CD,
  HEARING_MUL,
  PRESSURE_PER_DOWN,
  PRESSURE_RAMP_SEC,
  SELF_NOISE_RADIUS,
  type SwatSpawn,
  type SwatTeamDeps,
  type SwatTeamHost,
} from './swatTypes';

const C2_FIREBALL_GEO = new THREE.SphereGeometry(1, 10, 8);
C2_FIREBALL_GEO.userData.shared = true;

const MEDIA_SCRUTINY_PRESSURE_RATE_MUL = 1 / 1.35;
const MEDIA_SCRUTINY_C2_PRESSURE_THRESHOLD = 0.55;
const MEDIA_SCRUTINY_C2_MIN_LOCKED_DOORS = 3;

export interface SwatTacticsHost {
  readonly d: SwatTeamDeps;
  readonly intel: SwatIntel;
  readonly root: THREE.Group;
  readonly rooms: readonly RoomDef[];
  readonly hunters: SwatHunter[];
  readonly combatCtx: CombatContext;
  readonly baseSpawns: readonly SwatSpawn[];
  readonly teamHost: SwatTeamHost;
  readonly started: boolean;
  readonly disposed: boolean;
  readonly kills: number;
  readonly aliveCount: number;
  readonly radioCd: number;
  readonly mediaScrutiny?: boolean;
  nextHunterId(): number;
  assignCells(): void;
  portals(): EntryPortal[];
  reachablePortalLengths?(from: Vec3): readonly EntryReach[];
  abortStacking(): void;
  onDoorBreached(by: SwatHunter, doorId: string): void;
  shouldSuppressOpeningFlash?(doorId?: string): boolean;
  disarmTrappedDoorOnC2(door: Door): void;
  roomAt(x: number, z: number, y: number): RoomDef | null;
  indoorRoomAt(x: number, z: number, y: number): RoomDef | null;
  unclearedIndoorRoom(h: SwatHunter): RoomDef | null;
  roomName(pos: Vec3): string;
  hostageShieldUp(): boolean;
  coveredByHostage(x: number, z: number): boolean;
  canPlayerHear(pos: Vec3, range: number): boolean;
  firstAlive(): SwatHunter | undefined;
  radio(h: SwatHunter | undefined, text: string, voice: string, force?: boolean): void;
  queueRadio(h: SwatHunter | undefined, text: string, voice: string): void;
}

export class SwatTacticsCoordinator {
  lastSighting: Vec3 | null = null;
  private sightingAge = 0;
  private flashCd = 6;
  private flashesLeft = SWAT_DEFAULT_GEAR.flashbang;
  private outOfFlashAnnounced = false;
  private assaultSec = 0;
  private downBonus = 0;
  private pressure = 0;
  private pressureTick = 0;
  private pressureStep = 0;
  private mediaScrutiny = false;
  reactionSec = BASE_REACTION_SEC;
  private contactCd = 0;
  private rushCd = 0;
  private pinningCellIndex: number | null = null;
  private pincerTargetRoomId: string | null = null;
  private pincerRefreshCd = 0;
  private pincerPlanCd = 0;
  private pincerRadioCd = 0;
  private readonly encounteredLockedDoors = new Set<string>();
  readonly c2BlastLight = new THREE.PointLight(0xffb866, 0, 14, 2);
  private readonly c2Blasts: { mesh: THREE.Mesh; t: number }[] = [];
  private readonly c2Choice = new Map<string, boolean>();
  private readonly c2PlantSec = new Map<string, number>();
  private readonly armedC2 = new Map<string, { door: Door; side: number; by: SwatHunter; t: number; beepT: number }>();
  private readonly c2Announce = new RepeatGuard();
  private c2Clock = 0;
  private sinceFirefightSec = Infinity;
  private gasCd = 8;
  private gasRetryCd = 0;
  private gasLeft = SWAT_DEFAULT_GEAR.gas;
  pepperShots = 0;
  private readonly chestScratch: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly rayOriginScratch: Vec3 = { x: 0, y: 0, z: 0 };

  private noiseClock = 0;
  private readonly noiseDecisionUntil = new Map<SwatHunter, number>();
  private readonly hearing: SwatHearingConfig;

  constructor(private readonly host: SwatTacticsHost) {
    this.hearing = host.d.hearing ?? DEFAULT_SWAT_HEARING;
    const gear = host.d.gear ?? SWAT_DEFAULT_GEAR;
    this.flashesLeft = gear.flashbang;
    this.gasLeft = gear.gas;
    this.c2BlastLight.visible = false;
    this.host.root.add(this.c2BlastLight);
  }

  setMediaScrutiny(on: boolean): void {
    if (this.mediaScrutiny !== on) {
      this.mediaScrutiny = on;
      this.c2Choice.clear();
    }
  }

  get isMediaScrutiny(): boolean {
    return this.mediaScrutiny || Boolean(this.host.mediaScrutiny);
  }

  get currentPressure(): number {
    return this.pressure;
  }

  get lastSightingAge(): number {
    return this.sightingAge;
  }

  tickTimers(dt: number): void {
    this.flashCd = Math.max(0, this.flashCd - dt);
    this.gasCd = Math.max(0, this.gasCd - dt);
    this.gasRetryCd = Math.max(0, this.gasRetryCd - dt);
    this.contactCd = Math.max(0, this.contactCd - dt);
    this.rushCd = Math.max(0, this.rushCd - dt);
    this.pincerRefreshCd = Math.max(0, this.pincerRefreshCd - dt);
    this.pincerPlanCd = Math.max(0, this.pincerPlanCd - dt);
    this.pincerRadioCd = Math.max(0, this.pincerRadioCd - dt);
    this.sightingAge += dt;
    this.c2Clock += dt;
    this.noiseClock += dt;
  }

  withdraw(): boolean {
    if (this.host.started || this.host.hunters.length <= 1) return false;
    const h = this.host.hunters.pop()!;
    this.host.assignCells();
    this.host.d.weapons.removeTarget(h);
    this.host.root.remove(h.body.group);
    this.host.root.remove(h.optics.group);
    h.dispose();
    return true;
  }

  shareSighting(pos: Vec3): void {
    this.lastSighting = { x: pos.x, y: pos.y, z: pos.z };
    this.sightingAge = 0;
  }

  onContact(by: SwatHunter, pos: Vec3): void {
    this.host.abortStacking();
    this.shareSighting(pos);
    if (this.contactCd <= 0) {
      this.contactCd = 6;
      const chest = by.body.chestPos();
      const dx = pos.x - by.body.px;
      const dz = pos.z - by.body.pz;
      const l = Math.hypot(dx, dz) || 1;
      this.host.d.bus.emit('warningCall', { pos: chest, dir: { x: dx / l, y: 0, z: dz / l } });
      if (this.host.canPlayerHear(chest, 18)) {
        this.host.d.subtitle.show(t('SWAT「警察だ！武器を捨てろ！」', 'SWAT: "Police! Drop your weapon!"'), 2.0);
      }
      const room = this.host.roomName(pos);
      const [contactJa, contactEn] = contactInRoom(room);
      this.host.radio(by, contactJa, contactEn, true);
    }
    this.alertTeam(pos, true, 30, by);
  }

  triggerRush(pos: Vec3, reason: 'blind' | 'reload' | 'pepper' | 'lowHp'): boolean {
    if (!this.host.started || this.rushCd > 0) return false;
    if (reason === 'lowHp') return false;
    if (this.host.teamHost.playerSurrendering || this.host.teamHost.playerSurrendered) return false;
    this.host.abortStacking();
    const maxRadius = reason === 'reload' ? 6 : SWAT_RUSH_RADIUS;
    const candidates = this.host.hunters
      .filter(
        (h) =>
          h.alive &&
          h.blindLeft <= 0 &&
          h.state !== 'staging' &&
          h.state !== 'breach' &&
          h.state !== 'disarm' &&
          h.state !== 'challenge',
      )
      .map((h) => ({
        h,
        dist: Math.hypot(h.body.px - pos.x, h.body.pz - pos.z) + Math.abs(h.body.footY - pos.y) * 3,
      }))
      .filter((x) => x.dist <= maxRadius)
      .sort((a, b) => a.dist - (a.h.shielded ? 3 : 0) - (b.dist - (b.h.shielded ? 3 : 0)))
      .slice(0, 2);
    if (candidates.length === 0) return false;
    for (const { h } of candidates) {
      h.rushTarget = { x: pos.x, y: pos.y, z: pos.z };
      h.known = { x: pos.x, y: pos.y, z: pos.z };
      h.setState('rush');
    }
    this.rushCd = SWAT_RUSH_TEAM_COOLDOWN;
    this.shareSighting(pos);
    const [ja, en] = pickRadio(RUSH_BY_REASON[reason]);
    this.host.radio(candidates[0]!.h, ja, en, true);
    return true;
  }

  alertTeam(pos: Vec3, visual: boolean, maxDist = 30, contactBy?: SwatHunter): void {
    if (visual) {
      this.host.abortStacking();
      const cellMap = new Map<number, SwatHunter[]>();
      for (const h of this.host.hunters) {
        if (!h.alive) continue;
        let grp = cellMap.get(h.cellIndex);
        if (!grp) {
          grp = [];
          cellMap.set(h.cellIndex, grp);
        }
        grp.push(h);
      }
      if (cellMap.size >= 2) {
        const cellInfos: PinningCellInfo[] = [];
        for (const [cellIndex, members] of cellMap) {
          let sx = 0;
          let sy = 0;
          let sz = 0;
          for (const m of members) {
            sx += m.body.px;
            sy += m.body.footY;
            sz += m.body.pz;
          }
          const n = members.length;
          cellInfos.push({
            cellIndex,
            aliveCount: n,
            hasShield: members.some((m) => m.shielded),
            engaged: members.some((m) => m.state === 'engage' || m.state === 'rush'),
            center: { x: sx / n, y: sy / n, z: sz / n },
          });
        }
        const prevPin = this.pinningCellIndex;
        const preferredPin = contactBy?.cellIndex ?? prevPin ?? cellInfos[0]!.cellIndex;
        const pinIdx = selectPinningCell(cellInfos, preferredPin, pos);
        this.pinningCellIndex = pinIdx;
        const newRoomId = this.host.roomAt(pos.x, pos.z, pos.y)?.id ?? null;
        const roomChanged = newRoomId !== this.pincerTargetRoomId;
        this.pincerTargetRoomId = newRoomId;

        let activeFlanking = false;
        if (!roomChanged && pinIdx === prevPin && this.pincerPlanCd > 0) {
          for (const [cellIndex, members] of cellMap) {
            if (cellIndex === pinIdx) continue;
            if (members.some((m) => m.huntingFlank && m.huntTarget !== null)) {
              activeFlanking = true;
              break;
            }
          }
        }
        if (activeFlanking) {
          const pinMembers = cellMap.get(pinIdx);
          if (pinMembers) {
            for (const h of pinMembers) {
              if (h.state === 'challenge' || h.state === 'engage' || h.state === 'rush' || h.state === 'staging' || h.state === 'breach' || h.state === 'disarm') continue;
              const target = { x: pos.x, y: pos.y, z: pos.z };
              if (this.holdUnclearedRoom(h, target, false)) continue;
              h.huntTarget = target;
              h.huntingFlank = false;
              h.setState('hunt');
            }
          }
          return;
        }

        this.pincerPlanCd = 1.0;
        const pinInfo = cellInfos.find((c) => c.cellIndex === pinIdx)!;
        const portals = this.host.portals();
        const usedFlankDoors = new Set<string>();
        let flankSpeaker: SwatHunter | undefined;
        let flankAssigned = false;

        for (const [cellIndex, members] of cellMap) {
          if (cellIndex === pinIdx) {
            for (const h of members) {
              if (h.state === 'challenge' || h.state === 'engage' || h.state === 'rush' || h.state === 'staging' || h.state === 'breach' || h.state === 'disarm') continue;
              const target = { x: pos.x, y: pos.y, z: pos.z };
              if (this.holdUnclearedRoom(h, target, false)) continue;
              h.huntTarget = target;
              h.huntingFlank = false;
              h.setState('hunt');
            }
            continue;
          }
          const lead = members[0]!;
          const flankerPos = { x: lead.body.px, y: lead.body.footY, z: lead.body.pz };
          const flankerIndoor = isIndoorPoint(this.host.rooms, flankerPos.x, flankerPos.z, flankerPos.y);
          const flank = planPincerFlankGoal({
            playerPos: pos,
            frontalPos: pinInfo.center,
            flankerPos,
            rooms: this.host.rooms,
            doors: this.host.d.doors.doors,
            stairs: this.host.d.stairs,
            colliders: this.host.d.colliders,
            excludeDoorIds: usedFlankDoors,
            bounds: this.host.d.bounds,
            entries: portals,
            entryLengths: !flankerIndoor ? this.host.reachablePortalLengths?.(flankerPos) : undefined,
          });
          if (flank?.doorId) usedFlankDoors.add(flank.doorId);
          for (const h of members) {
            if (h.state === 'challenge' || h.state === 'engage' || h.state === 'rush' || h.state === 'staging' || h.state === 'breach' || h.state === 'disarm') continue;
            const target = flank ? { ...flank.target } : { x: pos.x, y: pos.y, z: pos.z };
            if (this.holdUnclearedRoom(h, target, flank !== null)) continue;
            h.huntTarget = target;
            h.huntingFlank = flank !== null;
            h.setState('hunt');
            if (flank) {
              flankAssigned = true;
              flankSpeaker = flankSpeaker ?? h;
            }
          }
        }
        if (flankAssigned && (roomChanged || this.pincerRadioCd <= 0)) {
          this.pincerRadioCd = 10;
          const pinMembers = cellMap.get(pinIdx)!;
          const pinName = pinMembers[0]!.cellName;
          const flankName = flankSpeaker!.cellName;
          const [flankJa, flankEn] = flankLine(`${pinName}班`, `${flankName}班`);
          this.host.radio(pinMembers[0], flankJa, flankEn, true);
        }
        return;
      }
    }

    for (const h of this.host.hunters) {
      if (!h.alive || h.state === 'challenge' || h.state === 'engage' || h.state === 'rush' || h.state === 'staging' || h.state === 'breach' || h.state === 'disarm') continue;
      const d = Math.hypot(h.body.px - pos.x, h.body.pz - pos.z) + Math.abs(h.body.footY - pos.y) * 3;
      if (!visual && d > maxDist) continue;
      if (h.leader && h.leader.alive && !visual) continue;
      const target = { x: pos.x, y: pos.y, z: pos.z };
      if (this.holdUnclearedRoom(h, target, false)) continue;
      h.huntTarget = target;
      h.huntingFlank = false;
      h.setState('hunt');
    }
  }

  private holdUnclearedRoom(h: SwatHunter, target: Vec3, flanking: boolean): boolean {
    const room = this.host.unclearedIndoorRoom(h);
    if (!room) return false;
    const dest = this.host.indoorRoomAt(target.x, target.z, target.y);
    if (!flanking && dest?.id === room.id) return false;
    h.huntingFlank = false;
    h.huntTarget = null;
    if (h.state !== 'sweep') h.setState('sweep');
    return true;
  }

  onNoise(pos: Vec3, radius: number, kind: NoiseKind, source?: NoiseSource): void {
    if (!this.host.started || source === 'ally' || kind === 'flash') return;
    if (kind === 'gunshot' && source === 'suspect' && this.isOwnShot(pos)) return;
    if (kind === 'gunshot') this.sinceFirefightSec = 0;
    const suspectSide = source === 'player' || source === 'suspect';
    if (kind !== 'gunshot' && !suspectSide) {
      for (const h of this.host.hunters) {
        if (h.alive && Math.hypot(h.body.px - pos.x, h.body.pz - pos.z) < SELF_NOISE_RADIUS) return;
      }
    }
    const cfg = this.hearing;
    const certain = kind === 'gunshot' || kind === 'breach';
    const exact = { x: pos.x, y: resolveFloorY(pos, this.host.d.rooms, kind), z: pos.z };
    this.rayOriginScratch.x = pos.x;
    this.rayOriginScratch.y = Math.max(noiseRayOriginY(pos, kind), exact.y + 1.0);
    this.rayOriginScratch.z = pos.z;
    let roomTarget: Vec3 | null | undefined;
    const occludedTarget = (): Vec3 => {
      if (!cfg.occludedToRoomCenter) return exact;
      if (roomTarget === undefined) {
        const room = this.host.indoorRoomAt(exact.x, exact.z, exact.y);
        roomTarget = room ? { x: room.x, y: exact.y, z: room.z } : null;
      }
      return roomTarget ?? exact;
    };
    let heard = false;
    let heardClear = false;
    for (const h of this.host.hunters) {
      if (!h.alive || h.state === 'staging') continue;
      const c = h.body.chestPos(this.chestScratch);
      const dist = Math.hypot(c.x - pos.x, c.y - pos.y, c.z - pos.z);
      let r = radius * HEARING_MUL;
      if (dist > r) continue;
      let occluded = false;
      if (!certain && !hasLineOfSight(this.host.d.colliders, this.rayOriginScratch, c)) {
        r *= cfg.occludedMultiplier;
        if (dist > r) continue;
        occluded = true;
      }
      heard = true;
      if (!occluded) heardClear = true;
      if (!certain) {
        const maxDist = cfg.investigateMaxDist[kind];
        if (maxDist !== undefined && dist > maxDist) continue;
        if ((this.noiseDecisionUntil.get(h) ?? -Infinity) > this.noiseClock) continue;
        this.noiseDecisionUntil.set(h, this.noiseClock + cfg.decisionHoldSec);
        if (Math.random() >= (cfg.investigateChance[kind] ?? 1)) continue;
      }
      const target = occluded ? occludedTarget() : exact;
      if (suspectSide && h.state === 'stack') {
        h.huntTarget = target;
      }
      if (
        h.state === 'challenge' ||
        h.state === 'engage' ||
        h.state === 'rush' ||
        h.state === 'breach' ||
        h.state === 'stack' ||
        h.state === 'pie' ||
        h.state === 'entry' ||
        h.state === 'disarm' ||
        h.state === 'restrain'
      ) continue;
      if (h.huntingFlank) continue;
      if (h.leader && h.leader.alive) continue;
      if (h.isAbandoned(target)) continue;
      if (this.holdUnclearedRoom(h, target, false)) continue;
      h.huntTarget = { ...target };
      h.setState('hunt');
    }
    if (heard && suspectSide) {
      const room = this.host.indoorRoomAt(exact.x, exact.z, exact.y);
      this.host.intel.reportThreat(heardClear ? exact : occludedTarget(), 'heard', room?.id ?? null);
    }
    if (heardClear && kind === 'reload' && source === 'player') {
      this.triggerRush(exact, 'reload');
      return;
    }
    if (heard && this.host.radioCd <= 0) {
      const noisePool = NOISE_BY_KIND[kind];
      if (noisePool) {
        const [noiseJa, noiseEn] = pickRadio(noisePool);
        this.host.radio(this.host.firstAlive(), noiseJa, noiseEn);
      }
    }
  }

  private isOwnShot(pos: Vec3): boolean {
    for (const h of this.host.hunters) {
      if (h.alive && Math.abs(h.body.px - pos.x) < 0.05 && Math.abs(h.body.pz - pos.z) < 0.05) return true;
    }
    return false;
  }

  onManDown(h: SwatHunter): void {
    const buddy = h.cell.find((x) => x !== h && x.alive);
    const speaker = buddy ?? this.host.firstAlive();
    this.downBonus += PRESSURE_PER_DOWN;
    this.applyPressure();
    if (this.host.aliveCount === 0) return;
    if (h.cellIndex === this.pinningCellIndex && !h.cell.some((m) => m.alive)) {
      this.pinningCellIndex = null;
    }
    const [downJa, downEn] = manDownLine(h.callsign);
    this.host.radio(speaker, downJa, downEn, true);
    const est = this.host.intel.estimate();
    this.alertTeam(est ? est.pos : { x: h.body.px, y: h.body.footY, z: h.body.pz }, true);
  }

  onBreach(by: SwatHunter, door: Door): void {
    const [breachJa, breachEn] = pickRadio(BREACH_CALL);
    this.host.radio(by, breachJa, breachEn, true);
    const side = (by.body.px - door.centerX) * door.normalX + (by.body.pz - door.centerZ) * door.normalZ >= 0 ? 1 : -1;
    const target = {
      x: door.centerX - door.normalX * side * 2.6,
      y: door.sillY,
      z: door.centerZ - door.normalZ * side * 2.6,
    };
    const suppressFlash = this.host.shouldSuppressOpeningFlash?.(door.id) ?? false;
    this.throwEntryUtility(by, target, 1.4, { suppressFlash });
    this.host.onDoorBreached(by, door.id);
  }

  updatePincerRefresh(): void {
    if (this.pinningCellIndex === null || this.pincerRefreshCd > 0) return;
    const active = this.host.hunters.some((h) => h.alive && (h.state === 'engage' || h.state === 'rush')) || this.sightingAge < 6;
    if (!active) {
      this.pinningCellIndex = null;
      this.pincerTargetRoomId = null;
      return;
    }
    if (!this.lastSighting) return;
    const curRoomId = this.host.roomAt(this.lastSighting.x, this.lastSighting.z, this.lastSighting.y)?.id ?? null;
    if (curRoomId !== this.pincerTargetRoomId) {
      this.pincerRefreshCd = 2.5;
      this.alertTeam(this.lastSighting, true);
    }
  }

  shouldUseC2(doorId: string): boolean {
    if ((this.c2PlantSec.get(doorId) ?? 0) > 0 || this.armedC2.has(doorId)) return true;
    const memo = this.c2Choice.get(doorId);
    if (memo !== undefined) return memo;
    this.encounteredLockedDoors.add(doorId);
    const lockedCount = this.encounteredLockedDoors.size;
    const use = this.isMediaScrutiny
      ? this.pressure >= MEDIA_SCRUTINY_C2_PRESSURE_THRESHOLD || lockedCount >= MEDIA_SCRUTINY_C2_MIN_LOCKED_DOORS
      : shouldUseC2Breach(this.pressure, lockedCount);
    this.c2Choice.set(doorId, use);
    return use;
  }

  c2PlantProgress(doorId: string): number {
    return this.c2PlantSec.get(doorId) ?? 0;
  }

  saveC2PlantProgress(doorId: string, sec: number): void {
    if (sec > 0) this.c2PlantSec.set(doorId, Math.max(sec, this.c2PlantSec.get(doorId) ?? 0));
  }

  isC2Armed(doorId: string): boolean {
    return this.armedC2.has(doorId);
  }

  armC2(by: SwatHunter, door: Door, side: number): void {
    this.c2PlantSec.delete(door.id);
    if (this.armedC2.has(door.id)) return;
    this.armedC2.set(door.id, { door, side, by, t: 0, beepT: 0 });
    this.emitC2Beep(door, false);
  }

  updateArmedC2(dt: number): void {
    for (const [id, c] of this.armedC2) {
      const door = c.door;
      if (!door.locked && (door.angle > 5 || door.targetAngle >= door.maxAngle - 1)) {
        this.armedC2.delete(id);
        continue;
      }
      c.t += dt;
      c.beepT += dt;
      const urgent = c.t >= SWAT_C2_URGENT_AT_SEC;
      const interval = urgent ? SWAT_C2_URGENT_BEEP_INTERVAL : SWAT_C2_BEEP_INTERVAL;
      if (c.beepT >= interval && c.t < SWAT_C2_FUSE_SEC) {
        c.beepT = 0;
        this.emitC2Beep(door, urgent);
      }
      if (c.t >= SWAT_C2_FUSE_SEC) {
        this.armedC2.delete(id);
        this.c2Choice.delete(id);
        const speaker = c.by.alive ? c.by : (this.host.hunters.find((h) => h.alive) ?? c.by);
        this.detonateC2(speaker, door, c.side);
      }
    }
  }

  c2FuseLeft(doorId: string): number | null {
    const c = this.armedC2.get(doorId);
    return c ? Math.max(0, SWAT_C2_FUSE_SEC - c.t) : null;
  }

  onC2PlantStart(by: SwatHunter, door: Door): void {
    if (!this.c2Announce.allow(door.id, this.c2Clock, 25)) return;
    const [plantJa, plantEn] = pickRadio(C2_PLANT);
    this.host.radio(by, plantJa, plantEn, true);
    if (this.host.canPlayerHear({ x: door.centerX, y: door.sillY, z: door.centerZ }, 10)) {
      this.host.d.subtitle.show(
        t('ドアの向こうで C2 爆薬を設置している音がする…！', 'You hear C2 explosives being planted on the other side of the door...!'),
        2.0,
      );
    }
  }

  emitC2Beep(door: Door, urgent: boolean): void {
    this.host.d.bus.emit('c2Beep', {
      pos: { x: door.centerX, y: door.sillY + 1.0, z: door.centerZ },
      urgent,
    });
  }

  detonateC2(by: SwatHunter, door: Door, side: number): void {
    this.host.disarmTrappedDoorOnC2(door);
    const opened = door.breachExplosive(by.body.px, by.body.pz);
    if (!opened) return;

    const blastDir: Vec3 = { x: -door.normalX * side, y: 0, z: -door.normalZ * side };
    const doorCenter: Vec3 = { x: door.centerX, y: door.sillY + 1.0, z: door.centerZ };
    const blastOrigin: Vec3 = {
      x: doorCenter.x + blastDir.x * 0.25,
      y: doorCenter.y,
      z: doorCenter.z + blastDir.z * 0.25,
    };

    const fireball = new THREE.Mesh(
      C2_FIREBALL_GEO,
      new THREE.MeshBasicMaterial({
        color: 0xffb85c,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    fireball.scale.setScalar(0.45);
    fireball.position.set(blastOrigin.x, blastOrigin.y, blastOrigin.z);
    this.host.root.add(fireball);
    this.c2Blasts.push({ mesh: fireball, t: 0 });
    this.c2BlastLight.position.set(blastOrigin.x, blastOrigin.y, blastOrigin.z);

    this.host.d.bus.emit('c2Detonated', { doorId: door.id, pos: doorCenter, dir: blastDir, radius: C2_BLAST_RADIUS });
    const [detJa, detEn] = pickRadio(C2_DETONATE);
    this.host.radio(by, detJa, detEn, true);

    let playerStunned = false;
    if (this.host.d.player.alive) {
      const eye = this.host.d.player.getEyePosition();
      const blast = evaluateC2BlastCone(blastOrigin, blastDir, eye);
      if (blast.dist < C2_BLAST_RADIUS * 1.6) {
        const shakeScale = blast.inCone ? 1.0 : 0.45;
        const k = (1 - blast.dist / (C2_BLAST_RADIUS * 1.6)) * shakeScale;
        this.host.d.player.addViewKick?.((0.08 + Math.random() * 0.06) * k, (Math.random() - 0.5) * 0.14 * k);
      }
      if (blast.inCone && hasLineOfSight(this.host.d.colliders, blastOrigin, eye)) {
        const hp = this.host.d.player.takeDamage(blast.damage);
        this.host.d.bus.emit('playerHit', { shooter: by.id, damage: blast.damage, from: blastOrigin, hp });
        const blindDur = 1.4 * blast.stunScale;
        this.host.d.flashOverlay?.trigger(0.45 * blast.stunScale, blindDur, 0.75 * blast.stunScale);
        this.host.d.bus.emit('playerBlinded', {
          duration: blindDur,
          pos: { x: this.host.d.player.position.x, y: this.host.d.player.position.y, z: this.host.d.player.position.z },
        });
        this.host.d.subtitle.show(t('C2爆破の爆風と衝撃波を受けた！', 'Hit by the C2 blast and shockwave!'), 2.0);
        playerStunned = true;
      }
    }
    if (!playerStunned) {
      const target = {
        x: door.centerX + blastDir.x * 2.6,
        y: door.sillY,
        z: door.centerZ + blastDir.z * 2.6,
      };
      const suppressFlash = this.host.shouldSuppressOpeningFlash?.(door.id) ?? false;
      this.throwEntryUtility(by, target, 1.4, { suppressFlash });
    }
    this.host.onDoorBreached(by, door.id);
  }

  updateC2Blasts(dt: number): void {
    for (let i = this.c2Blasts.length - 1; i >= 0; i--) {
      const b = this.c2Blasts[i]!;
      b.t += dt;
      if (b.t < 0.45) {
        const s = 0.45 * (1 + b.t * 5.2);
        b.mesh.scale.setScalar(s);
        (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - b.t / 0.45));
      } else {
        b.mesh.visible = false;
      }
      if (b.t > 0.55) {
        this.host.root.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        this.c2Blasts.splice(i, 1);
      }
    }
  }

  tryFlash(by: SwatHunter, target: Vec3): void {
    if (by.flashRetryCd > 0 || this.flashCd > 0 || this.flashesLeft <= 0 || this.sightingAge > 12 || this.host.hostageShieldUp()) return;
    if (!this.roomThreat(target)) return;
    const d = Math.hypot(target.x - by.body.px, target.z - by.body.pz);
    if (d < 2.0 || d > SWAT_FLASH_MAX_DIST + 2 || Math.abs(target.y - by.body.footY) > 0.75) return;
    const from = by.body.chestPos(this.chestScratch);
    const origin = { x: from.x, y: from.y + 0.25, z: from.z };
    const plan = planFlashThrow(
      origin,
      target,
      this.host.d.doors.doors,
      this.host.d.windows ?? [],
      this.host.d.colliders,
      this.host.d.flashbang.gravity,
      SWAT_FLASH_MIN_DIST,
      SWAT_FLASH_MAX_DIST,
    );
    if (!plan) {
      by.flashRetryCd = 0.35;
      return;
    }
    this.launchFlash(by, origin, plan.velocity, plan.fuse);
  }

  flashAvailable(target?: Vec3): boolean {
    if (target && !this.roomThreat(target)) return false;
    return this.flashesLeft > 0 && this.flashCd <= 3 && !this.host.hostageShieldUp();
  }

  get utilityLeft(): { flash: number; gas: number } {
    return { flash: this.flashesLeft, gas: this.gasLeft };
  }

  roomThreat(p: Vec3): boolean {
    const room = this.host.indoorRoomAt(p.x, p.z, p.y);
    return !!room && this.host.intel.view(room.id).threat;
  }

  throwEntryUtility(by: SwatHunter, target: Vec3, fuse: number, opts?: { suppressFlash?: boolean }): EntryUtility {
    const room = this.host.indoorRoomAt(target.x, target.z, target.y);
    if (!room || this.host.hostageShieldUp()) return 'none';
    const stock = {
      flash: opts?.suppressFlash ? 0 : this.flashesLeft,
      gas: this.host.d.tearGas ? this.gasLeft : 0,
    };
    const pick = decideEntryUtility(this.host.intel.view(room.id), stock);
    if (pick === 'flash') {
      this.throwFlash(by, target, fuse);
      return 'flash';
    }
    if (pick === 'gas' && this.throwGasDirect(by, target, room)) return 'gas';
    return 'none';
  }

  throwFlashAtSpot(by: SwatHunter, target: Vec3): boolean {
    if (!this.flashAvailable(target)) return false;
    const from = by.body.chestPos(this.chestScratch);
    const origin = { x: from.x, y: from.y + 0.25, z: from.z };
    const d = Math.hypot(target.x - origin.x, target.z - origin.z);
    if (d < 1.8 || d > SWAT_FLASH_MAX_DIST + 2) return false;
    const plan = planFlashThrow(
      origin,
      target,
      this.host.d.doors.doors,
      this.host.d.windows ?? [],
      this.host.d.colliders,
      this.host.d.flashbang.gravity,
      Math.min(SWAT_FLASH_MIN_DIST, 2.2),
      SWAT_FLASH_MAX_DIST,
    );
    if (plan) {
      this.launchFlash(by, origin, plan.velocity, plan.fuse);
      return true;
    }
    if (Math.abs(target.y - origin.y) > 4) return false;
    this.throwFlash(by, target, 1.5);
    return true;
  }

  gasAvailable(target?: Vec3): boolean {
    if (target && !this.roomThreat(target)) return false;
    return !!this.host.d.tearGas && this.gasLeft > 0 && this.gasCd <= 0 && !this.host.hostageShieldUp();
  }

  private throwGasDirect(by: SwatHunter, target: Vec3, room: RoomDef): boolean {
    const gas = this.host.d.tearGas;
    if (!gas || this.gasLeft <= 0) return false;
    const from = by.body.chestPos(this.chestScratch);
    const origin = { x: from.x, y: from.y + 0.25, z: from.z };
    const vel = computeBallisticVelocity(origin, { x: target.x, y: target.y + 0.3, z: target.z }, gas.gravity ?? 9.8, 9, 0.35, 0.9);
    gas.throwFrom(origin, vel, by.id, 1.2);
    this.gasLeft--;
    this.gasCd = THREE.MathUtils.lerp(GAS_TEAM_CD, GAS_TEAM_CD * 0.65, this.pressure);
    this.host.intel.resetStay();
    const [gasJa, gasEn] = dugInGasLine(room.name);
    this.host.queueRadio(by, gasJa, gasEn);
    return true;
  }

  throwGasAtSpot(by: SwatHunter, target: Vec3): boolean {
    const gas = this.host.d.tearGas;
    if (!gas || !this.gasAvailable(target)) return false;
    const origin: Vec3 = { x: by.body.px, y: by.body.footY + 1.35, z: by.body.pz };
    const plan = planFlashThrow(
      origin,
      target,
      this.host.d.doors.doors,
      this.host.d.windows ?? [],
      this.host.d.colliders,
      gas.gravity ?? 9.8,
      SWAT_GAS_MIN_DIST,
      SWAT_GAS_MAX_DIST,
    );
    if (!plan) return false;
    gas.throwFrom(origin, plan.velocity, by.id, plan.fuse);
    this.gasLeft--;
    this.gasCd = THREE.MathUtils.lerp(GAS_TEAM_CD, GAS_TEAM_CD * 0.65, this.pressure);
    const [gasJa, gasEn] = dugInGasLine(this.host.roomName(target));
    this.host.queueRadio(by, gasJa, gasEn);
    return true;
  }

  throwFlash(by: SwatHunter, target: Vec3, fuse: number): void {
    const from = by.body.chestPos(this.chestScratch);
    const origin = { x: from.x, y: from.y + 0.25, z: from.z };
    const vel = computeBallisticVelocity(origin, { x: target.x, y: target.y + 0.3, z: target.z }, this.host.d.flashbang.gravity, 9, 0.35, 0.9);
    this.launchFlash(by, origin, vel, fuse);
  }

  launchFlash(by: SwatHunter, origin: Vec3, velocity: Vec3, fuse: number): void {
    this.host.d.flashbang.throwFrom(origin, velocity, by.id, fuse);
    this.flashesLeft--;
    this.flashCd = lerp(FLASH_TEAM_CD, FLASH_TEAM_CD * 0.5, this.pressure);
    const [flashJa, flashEn] = pickRadio(FLASH);
    this.host.radio(by, flashJa, flashEn, true);
    if (this.flashesLeft <= 0 && !this.outOfFlashAnnounced) {
      this.outOfFlashAnnounced = true;
      const [outJa, outEn] = pickRadio(OUT_OF_FLASH);
      this.host.queueRadio(by, outJa, outEn);
    }
  }

  updateAntiCamping(dt: number): void {
    this.sinceFirefightSec += dt;
    for (const h of this.host.hunters) {
      if (h.alive && h.seesThreat) {
        this.sinceFirefightSec = 0;
        break;
      }
    }
    const stay = this.host.intel.stayEstimate();
    if (!stay || this.sinceFirefightSec < CAMP_FIREFIGHT_GRACE_SEC) return;
    const room = this.host.rooms.find((r) => r.id === stay.roomId);
    if (!room || !this.host.d.tearGas || this.gasLeft <= 0 || this.gasCd > 0 || this.gasRetryCd > 0) return;
    const campSec = this.host.d.intel?.campSec ?? CAMP_GAS_THRESHOLD_SEC;
    const threshold = THREE.MathUtils.lerp(campSec, Math.max(1, campSec - 4), this.pressure);
    if (stay.sec < threshold) return;
    if (this.host.hostageShieldUp()) return;

    if (this.tryThrowGas(room, stay.pos)) {
      this.host.intel.resetStay();
    } else {
      this.gasRetryCd = 0.5;
    }
  }

  tryThrowGas(room: RoomDef, estimate: Vec3): boolean {
    const gas = this.host.d.tearGas;
    if (!gas) return false;
    const playerPos = estimate;
    const targets: Vec3[] = [
      estimate,
      { x: room.x, y: room.floorY ?? 0, z: room.z },
    ];
    for (const h of this.host.hunters) {
      if (
        !h.alive ||
        h.state === 'staging' ||
        h.state === 'disarm' ||
        h.state === 'breach' ||
        h.blindLeft > 0
      ) {
        continue;
      }
      if (Math.abs(h.body.footY - playerPos.y) > 0.85) continue;
      const origin: Vec3 = { x: h.body.px, y: h.body.footY + 1.35, z: h.body.pz };
      for (const target of targets) {
        const plan = planFlashThrow(
          origin,
          target,
          this.host.d.doors.doors,
          this.host.d.windows ?? [],
          this.host.d.colliders,
          gas.gravity ?? 9.8,
          SWAT_GAS_MIN_DIST,
          SWAT_GAS_MAX_DIST,
        );
        if (!plan) continue;
        gas.throwFrom(origin, plan.velocity, h.id, plan.fuse);
        this.gasLeft--;
        this.gasCd = THREE.MathUtils.lerp(GAS_TEAM_CD, GAS_TEAM_CD * 0.65, this.pressure);
        const [gasJa, gasEn] = dugInGasLine(room.name);
        this.host.queueRadio(h, gasJa, gasEn);
        return true;
      }
    }
    return false;
  }

  firePepper(by: SwatHunter, at: Vec3): void {
    const eye = by.body.footY + 1.55;
    const from = { x: by.body.px, y: eye, z: by.body.pz };
    const dist = Math.hypot(at.x - from.x, at.z - from.z);
    if (dist > SWAT_PEPPER_RANGE) return;
    this.pepperShots++;
    this.host.d.bus.emit('noise', { pos: from, radius: 14, kind: 'gunshot', source: 'ally' });
    if (this.host.radioCd <= 0 && Math.random() < 0.3) {
      const [lessJa, lessEn] = pickRadio(LESS_LETHAL);
      this.host.radio(by, lessJa, lessEn);
    }
    const hitChance = Math.max(0.2, 0.75 - dist * 0.025);
    if (Math.random() >= hitChance) return;
    let holding = false;
    for (const c of this.host.d.civilians()) {
      if (c.alive && c.shieldedBy === 'player') {
        holding = true;
        break;
      }
    }
    const target = holding && Math.random() < 0.15 ? 'hostage' : 'player';
    this.host.d.onPepper?.(target);
    if (target === 'player' && this.host.teamHost.playerHostile) {
      const p = this.host.d.player.position;
      this.triggerRush({ x: p.x, y: p.y, z: p.z }, 'pepper');
    }
  }

  updatePressure(dt: number): void {
    const shieldMul = this.host.hostageShieldUp() ? 0.5 : 1;
    const mediaMul = this.isMediaScrutiny ? MEDIA_SCRUTINY_PRESSURE_RATE_MUL : 1;
    this.assaultSec += dt * shieldMul * mediaMul;
    this.pressureTick -= dt;
    if (this.pressureTick <= 0) {
      this.pressureTick = 0.5;
      this.applyPressure();
    }
  }

  applyPressure(): void {
    const p = Math.min(1, this.assaultSec / PRESSURE_RAMP_SEC + this.downBonus);
    this.pressure = p;
    this.reactionSec = lerp(BASE_REACTION_SEC, 0.16, p);
    const c = this.host.teamHost.combatProfile;
    const b = BASE_SWAT_COMBAT;
    c.coverSecMin = lerp(b.coverSecMin, 0.65, p);
    c.coverSecMax = lerp(b.coverSecMax, 1.3, p);
    c.fireInterval = lerp(b.fireInterval, 0.14, p);
    c.baseSpreadDeg = lerp(b.baseSpreadDeg, 2.0, p);
    c.shotsPerPeek = Math.round(lerp(b.shotsPerPeek, 6, p));
    c.peekSecMax = lerp(b.peekSecMax, 2.1, p);
    c.moveSpeed = lerp(b.moveSpeed, 2.1, p);
    c.flinchSec = lerp(b.flinchSec, 0.09, p);
    c.decisionSec = lerp(b.decisionSec, 0.5, p);
    const sc = this.host.teamHost.shieldCombatProfile;
    const sb = BASE_SHIELD_COMBAT;
    sc.fireInterval = lerp(sb.fireInterval, 0.22, p);
    sc.baseSpreadDeg = lerp(sb.baseSpreadDeg, 1.8, p);
    sc.moveSpeed = lerp(sb.moveSpeed, 1.87, p);
    sc.flinchSec = lerp(sb.flinchSec, 0.05, p);
    sc.decisionSec = c.decisionSec;
    const m = this.host.teamHost.mobilityProfile;
    const bm = BASE_SWAT_MOBILITY;
    m.repositionAfterLostSec = lerp(bm.repositionAfterLostSec, 1.6, p);
    m.flankChance = lerp(bm.flankChance, 0.85, p);
    const step = p >= 1 ? 4 : p >= 0.66 ? 3 : p >= 0.33 ? 2 : 1;
    if (step > this.pressureStep) {
      this.pressureStep = step;
      const pressPool = PRESS_BY_STEP[step];
      if (pressPool) {
        const [pressJa, pressEn] = pickRadio(pressPool);
        this.host.radio(this.host.firstAlive(), pressJa, pressEn, true);
      }
    }
  }

  suppress(by: SwatHunter, at: Vec3): void {
    if (by.engage.ammoLeft <= 0 || by.engage.label === 'reload' || by.engage.label === 'toCover') return;
    const d = Math.hypot(at.x - by.body.px, at.z - by.body.pz);
    if (d > by.combat.engageRange || Math.abs(at.y - by.body.footY) > 1.2) return;
    if (this.host.coveredByHostage(by.body.px, by.body.pz)) return;
    by.engage.fireAt(null, at);
  }

  dispose(): void {
    for (const b of this.c2Blasts) {
      this.host.root.remove(b.mesh);
      (b.mesh.material as THREE.Material).dispose();
    }
    this.c2Blasts.length = 0;
    this.c2BlastLight.intensity = 0;
    this.c2BlastLight.visible = false;
  }
}
