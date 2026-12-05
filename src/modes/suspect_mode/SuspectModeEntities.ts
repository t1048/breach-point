import * as THREE from 'three';
import { disposeObject } from '../../core/dispose';
import type { GameEventBus } from '../../core/events';
import { SuspectState } from '../../core/events';
import type { AIProfile, EntityDef, PerceptionConfig, RoomDef, Vec3, WarningConfig } from '../../core/types';
import { AIDebugLabel } from '../../ui/AIDebugLabel';
import { hasLineOfSight } from '../../weapons/Flashbang';
import type { WeaponSystem } from '../../weapons/WeaponSystem';
import type { DoorSystem } from '../../world/Door';
import type { TextureLibrary } from '../../world/Materials';
import type { StairMark } from '../../world/Walk';
import type { AABB, Collider } from '../../world/WorldBuilder';
import type { RestrainTarget } from './swat/restrain';
import type { DarknessView } from '../../ai/shared/DarknessView';
import { MoraleSystem } from '../../ai/shared/Morale';
import { SWAT_C2_BLAST_HALF_ANGLE_DEG, SWAT_C2_BLAST_RADIUS, SWAT_C2_MAX_DAMAGE } from './swat/EnemySwatProfile';
import { evaluateC2BlastCone } from './swat/EnemySwatTactics';
import { Accomplice, type GasSample } from './Accomplice';
import { AccomplicePerception } from './AccomplicePerception';
import type { AllyTarget, CombatTarget } from './SuspectModeCombat';
import { SuspectModeHostage } from './SuspectModeHostage';
import type { StandoffView } from '../../ai/shared/Standoff';

export interface GasField {
  exposureAt(pos: THREE.Vector3): number;
}

export interface PlayerCombatReceiver extends CombatTarget {
  takeDamage(amount: number, hitY?: number): number;
  getBodyBounds(): AABB;
  readonly alive: boolean;
  readonly hp?: number;
  readonly lastHitHead?: boolean;
}

/**
 * 容疑者モードの NPC 管理: 味方容疑者（Accomplice）と人質（SuspectModeHostage）を生成・更新・破棄する。
 */
export class SuspectModeEntities {
  readonly root = new THREE.Group();
  readonly accomplices = new Map<string, Accomplice>();
  readonly hostages = new Map<string, SuspectModeHostage>();
  private readonly unsubs: (() => void)[] = [];
  private readonly moraleSystem: MoraleSystem;
  private readonly labels = new Map<string, AIDebugLabel>();
  private debugVisible = false;
  private readonly perception: AccomplicePerception | null = null;
  private swatTargets: (() => readonly AllyTarget[]) | null = null;
  private disposed = false;
  private tearGas: GasField | null = null;
  private isDoorTrappedFn: ((doorId: string) => boolean) | null = null;
  private standoff: StandoffView | null = null;
  private readonly gasProbe = new THREE.Vector3();
  private readonly chestTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly recentGasClouds: { pos: Vec3; radius: number; remainingSec: number }[] = [];
  private readonly accompliceTargets = new Map<string, AllyTarget>();
  private readonly armedAccomplicesBuf: AllyTarget[] = [];
  private readonly restrainTargetMap = new Map<string, RestrainTarget>();
  private readonly restrainBuf: RestrainTarget[] = [];
  private readonly gasCache = new Map<string, { cd: number; origin: Vec3 | null; sample: GasSample }>();

  constructor(
    defs: readonly EntityDef[],
    profiles: readonly AIProfile[],
    private readonly weapons: WeaponSystem,
    private readonly colliders: readonly Collider[],
    private readonly warning: WarningConfig,
    bus: GameEventBus,
    rooms: readonly RoomDef[] = [],
    private readonly playerCtx?: { cfg: PerceptionConfig; player: PlayerCombatReceiver },
    textures?: TextureLibrary,
    nav?: { doors: DoorSystem; bounds: { width: number; depth: number }; stairs: readonly StairMark[] },
    tearGas: GasField | null = null,
  ) {
    this.tearGas = tearGas;
    this.root.name = 'entities';
    for (const def of defs) {
      if (def.type !== 'suspect' && def.type !== 'civilian') continue;
      const profile = profiles.find((p) => p.id === def.profile);
      if (!profile) throw new Error(`entity ${def.id}: profile "${def.profile ?? ''}" がありません`);
      if (def.type === 'suspect') {
        const s = new Accomplice(
          def,
          profile,
          bus,
          playerCtx
            ? {
                player: playerCtx.player,
                colliders,
                civilians: () => this.hostages.values(),
                allies: () => this.swatTargets?.() ?? [],
                ignorePlayer: true,
                doors: nav?.doors,
                bounds: nav?.bounds,
                stairs: nav?.stairs,
                rooms,
                isDoorTrapped: (doorId) => this.isDoorTrappedFn?.(doorId) === true,
                standoff: () => this.standoff,
              }
            : null,
          textures,
          warning.cooldown,
        );
        this.accomplices.set(s.id, s);
        const b = s.body;
        const eyeScratch = new THREE.Vector3();
        const chestScratch: Vec3 = { x: 0, y: 0, z: 0 };
        const aabbScratch: AABB = { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
        this.accompliceTargets.set(s.id, {
          id: s.id,
          get px() {
            return b.px;
          },
          get pz() {
            return b.pz;
          },
          get footY() {
            return b.footY;
          },
          get height() {
            return b.height;
          },
          getEye: () => b.eye(eyeScratch),
          getChest: () => b.chestPos(chestScratch),
          getAABB: () => b.getAABB(aabbScratch),
        });
        this.root.add(s.body.group);
        weapons.addTarget(s);
      } else {
        const h = new SuspectModeHostage(def, profile, bus, colliders, textures);
        this.hostages.set(h.id, h);
        this.root.add(h.body.group);
        weapons.addTarget(h);
      }
    }
    if (playerCtx) {
      this.perception = new AccomplicePerception(
        playerCtx.cfg,
        () => this.accomplices.values(),
        colliders,
        bus,
      );
    }
    this.moraleSystem = new MoraleSystem(bus, () => this.accomplices.values(), colliders, rooms);
    if (typeof window !== 'undefined') {
      const onKey = (e: KeyboardEvent): void => {
        if (e.code !== 'F3') return;
        e.preventDefault();
        this.debugVisible = !this.debugVisible;
        if (this.debugVisible) {
          for (const s of this.accomplices.values()) {
            if (!this.labels.has(s.id)) {
              const label = new AIDebugLabel();
              this.labels.set(s.id, label);
              this.root.add(label.sprite);
            }
          }
        }
        for (const label of this.labels.values()) {
          label.sprite.visible = this.debugVisible;
        }
      };
      window.addEventListener('keydown', onKey);
      this.unsubs.push(() => window.removeEventListener('keydown', onKey));
    }
    this.unsubs.push(
      bus.on('warningCall', (e) => this.applyWarning(e.pos, e.dir)),
      bus.on('entityHit', (e) => {
        const s = this.accomplices.get(e.targetId);
        if (s) {
          const shooterPos = this.resolveShooterPos(e.shooter, e.pos);
          if (e.nonlethal) {
            s.takeNonlethalHit(shooterPos, e.moraleScale);
            return;
          }
          if (s.takeHit(e.damage, shooterPos)) weapons.removeTarget(s);
          return;
        }
        const h = this.hostages.get(e.targetId);
        if (h && !e.nonlethal && h.damage(e.damage)) weapons.removeTarget(h);
      }),
      bus.on('gasDetonated', (e) => {
        this.recentGasClouds.push({ pos: { x: e.pos.x, y: e.pos.y, z: e.pos.z }, radius: e.radius, remainingSec: 18 });
      }),
    );
  }

  attachDoorTraps(fn: ((doorId: string) => boolean) | null): void {
    this.isDoorTrappedFn = fn;
  }

  setTearGas(tg: GasField | null): void {
    this.tearGas = tg;
  }

  /** 籠城の膠着を接続（窓越しに見えただけでは撃ち始めない） */
  attachStandoff(view: StandoffView | null): void {
    this.standoff = view;
  }

  attachDarkness(d: DarknessView): void {
    this.perception?.attachDarkness(d);
  }

  attachSwatTargets(fn: () => readonly AllyTarget[]): void {
    this.swatTargets = fn;
    this.perception?.attachTargets(fn);
  }

  applyC2Blast(
    doorPos: Vec3,
    blastDir: Vec3,
    radius = SWAT_C2_BLAST_RADIUS,
    halfAngleDeg = SWAT_C2_BLAST_HALF_ANGLE_DEG,
    maxDamage = SWAT_C2_MAX_DAMAGE,
    _sourceId = 'c2',
  ): { damagedIds: string[]; stunnedIds: string[]; killedIds: string[] } {
    const damagedIds: string[] = [];
    const stunnedIds: string[] = [];
    const killedIds: string[] = [];
    if (
      !Number.isFinite(radius) ||
      radius <= 0 ||
      !Number.isFinite(halfAngleDeg) ||
      halfAngleDeg <= 0 ||
      !Number.isFinite(maxDamage) ||
      maxDamage < 0 ||
      !Number.isFinite(doorPos.x) ||
      !Number.isFinite(doorPos.y) ||
      !Number.isFinite(doorPos.z) ||
      !Number.isFinite(blastDir.x) ||
      !Number.isFinite(blastDir.z)
    ) {
      return { damagedIds, stunnedIds, killedIds };
    }

    const dirLen = Math.hypot(blastDir.x, blastDir.z);
    if (!Number.isFinite(dirLen) || dirLen <= 1e-6) {
      return { damagedIds, stunnedIds, killedIds };
    }
    const normDir: Vec3 = { x: blastDir.x / dirLen, y: 0, z: blastDir.z / dirLen };
    const blastOrigin: Vec3 = {
      x: doorPos.x + normDir.x * 0.25,
      y: doorPos.y,
      z: doorPos.z + normDir.z * 0.25,
    };
    const coneCos = Math.cos(halfAngleDeg * (Math.PI / 180));

    for (const s of this.accomplices.values()) {
      if (!s.alive) continue;
      if (s.state === SuspectState.SURRENDER || s.state === SuspectState.ARRESTED) continue;
      const chest = s.body.chestPos();
      const blast = evaluateC2BlastCone(blastOrigin, normDir, chest, radius, coneCos, maxDamage);
      if (!blast.inCone) continue;
      if (!hasLineOfSight(this.colliders, blastOrigin, chest)) continue;
      s.morale.apply('breach', Math.max(0.5, blast.stunScale));
      s.onFlashed(1.4 * blast.stunScale);
      stunnedIds.push(s.id);
      if (blast.damage > 0) {
        const died = s.takeHit(blast.damage, blastOrigin);
        damagedIds.push(s.id);
        if (died) {
          this.weapons.removeTarget(s);
          killedIds.push(s.id);
        }
      }
    }
    return { damagedIds, stunnedIds, killedIds };
  }

  /** SWAT が射撃対象にする味方容疑者。投降・拘束済みは撃たない（拘束しに行く） */
  armedAccompliceTargets(): AllyTarget[] {
    this.armedAccomplicesBuf.length = 0;
    for (const s of this.accomplices.values()) {
      if (!s.alive || s.state === SuspectState.SURRENDER || s.state === SuspectState.ARRESTED) continue;
      const t = this.accompliceTargets.get(s.id);
      if (t) this.armedAccomplicesBuf.push(t);
    }
    return this.armedAccomplicesBuf;
  }

  /** SWAT が拘束する投降・拘束済みの味方容疑者（生存中のみ） */
  restrainTargets(): readonly RestrainTarget[] {
    this.restrainBuf.length = 0;
    for (const s of this.accomplices.values()) {
      if (!s.alive || (s.state !== SuspectState.SURRENDER && s.state !== SuspectState.ARRESTED)) continue;
      let rt = this.restrainTargetMap.get(s.id);
      if (!rt) {
        const b = s.body;
        rt = {
          id: s.id,
          get px() {
            return b.px;
          },
          get pz() {
            return b.pz;
          },
          get footY() {
            return b.footY;
          },
          get alive() {
            return s.alive;
          },
          get surrendered() {
            return s.state === SuspectState.SURRENDER;
          },
          get restrained() {
            return s.state === SuspectState.ARRESTED;
          },
          get fakeChance() {
            return s.fakeSurrenderChance;
          },
          cuff: () => s.arrest(),
          betray: (at) => s.fakeSurrenderAttack(at),
        };
        this.restrainTargetMap.set(s.id, rt);
      }
      this.restrainBuf.push(rt);
    }
    return this.restrainBuf;
  }

  private resolveShooterPos(shooter: string, fallback: Vec3): Vec3 {
    if (shooter === 'player' && this.playerCtx) {
      const p = this.playerCtx.player.position;
      return { x: p.x, y: p.y, z: p.z };
    }
    const hostile = this.swatTargets?.().find((a) => a.id === shooter);
    if (hostile) return { x: hostile.px, y: hostile.footY, z: hostile.pz };
    return fallback;
  }

  private sampleGasAt(accompliceId: string, pos: Vec3, dt: number): GasSample | undefined {
    const tg = this.tearGas;
    if (!tg) return undefined;
    let entry = this.gasCache.get(accompliceId);
    if (!entry) {
      entry = { cd: 0, origin: null, sample: { density: 0, origin: null } };
      this.gasCache.set(accompliceId, entry);
    }
    const density = tg.exposureAt(this.gasProbe.set(pos.x, pos.y, pos.z));
    if (density <= 0) {
      entry.cd = 0;
      entry.origin = null;
      entry.sample.density = 0;
      entry.sample.origin = null;
      return entry.sample;
    }

    if (entry.cd > 0) {
      entry.cd -= dt;
      entry.sample.density = density;
      entry.sample.origin = entry.origin;
      return entry.sample;
    }

    entry.cd = 0.25;
    const h = 0.75;
    const gx =
      tg.exposureAt(this.gasProbe.set(pos.x + h, pos.y, pos.z)) -
      tg.exposureAt(this.gasProbe.set(pos.x - h, pos.y, pos.z));
    const gz =
      tg.exposureAt(this.gasProbe.set(pos.x, pos.y, pos.z + h)) -
      tg.exposureAt(this.gasProbe.set(pos.x, pos.y, pos.z - h));
    const gLen = Math.hypot(gx, gz);
    if (gLen > 1e-4) {
      entry.origin = { x: pos.x + (gx / gLen) * 2.5, y: pos.y, z: pos.z + (gz / gLen) * 2.5 };
      entry.sample.density = density;
      entry.sample.origin = entry.origin;
      return entry.sample;
    }

    let bestOrigin: Vec3 | null = null;
    let bestDist = Infinity;
    for (const c of this.recentGasClouds) {
      if (Math.abs(pos.y - c.pos.y) > 2.6) continue;
      const d = Math.hypot(pos.x - c.pos.x, pos.z - c.pos.z);
      if (d <= c.radius + 1.5 && d < bestDist) {
        bestDist = d;
        bestOrigin = c.pos;
      }
    }
    entry.origin = bestOrigin;
    entry.sample.density = density;
    entry.sample.origin = bestOrigin;
    return entry.sample;
  }

  update(rawDt: number): void {
    const dt = Math.min(rawDt, 0.05);
    for (let i = this.recentGasClouds.length - 1; i >= 0; i--) {
      const c = this.recentGasClouds[i]!;
      c.remainingSec -= dt;
      if (c.remainingSec <= 0) this.recentGasClouds.splice(i, 1);
    }
    this.perception?.update(dt);
    for (const h of this.hostages.values()) {
      h.update(dt);
    }
    const hasGas = this.tearGas !== null;
    for (const s of this.accomplices.values()) {
      const gas =
        hasGas && s.alive && s.state !== SuspectState.ARRESTED && s.state !== SuspectState.SURRENDER
          ? this.sampleGasAt(s.id, s.body.chestPos(this.chestTmp), dt)
          : undefined;
      s.update(dt, gas);
      if (!this.debugVisible) continue;
      const label = this.labels.get(s.id);
      if (!label) continue;
      label.sprite.position.set(s.body.px, s.body.footY + s.body.height + 0.35, s.body.pz);
      label.set(`${s.debugState} M:${Math.round(s.morale.value)}`, s.alive ? '#ffffff' : '#999999');
    }
  }

  private applyWarning(pos: Vec3, dir: Vec3): void {
    const cfg = this.warning;
    const cosHalf = Math.cos((cfg.coneDeg / 2) * (Math.PI / 180));
    const hl = Math.hypot(dir.x, dir.z) || 1;
    const test = (b: { chestPos(out?: Vec3): Vec3; px: number; pz: number }): boolean => {
      const c = b.chestPos(this.chestTmp);
      const dx = c.x - pos.x;
      const dz = c.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > cfg.range) return false;
      if (dist > 0.01 && (dx * dir.x + dz * dir.z) / (dist * hl) < cosHalf) return false;
      return hasLineOfSight(this.colliders, pos, c);
    };
    for (const s of this.accomplices.values()) {
      if (s.alive && test(s.body)) {
        s.onWarned(pos, 1);
      }
    }
    for (const h of this.hostages.values()) if (h.alive && test(h.body)) h.onWarned();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubs) u();
    this.moraleSystem.dispose();
    this.perception?.dispose();
    for (const l of this.labels.values()) l.dispose();
    this.labels.clear();
    for (const s of this.accomplices.values()) {
      this.weapons.removeTarget(s);
      s.dispose();
    }
    for (const h of this.hostages.values()) {
      this.weapons.removeTarget(h);
      h.dispose();
    }
    this.accomplices.clear();
    this.accompliceTargets.clear();
    this.armedAccomplicesBuf.length = 0;
    this.restrainTargetMap.clear();
    this.restrainBuf.length = 0;
    this.gasCache.clear();
    this.hostages.clear();
    disposeObject(this.root);
  }

  destroy(): void {
    this.dispose();
  }
}
