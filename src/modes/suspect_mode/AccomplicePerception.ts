import type { GameEventBus, NoiseKind, NoiseSource } from '../../core/events';
import type { PerceptionConfig, Vec3 } from '../../core/types';
import { hasLineOfSight } from '../../weapons/Flashbang';
import type { Collider } from '../../world/WorldBuilder';
import type { DarknessView } from '../../ai/shared/DarknessView';
import type { AllyTarget } from './SuspectModeCombat';
import type { Accomplice } from './Accomplice';

export type { DarknessView };

const DEG2RAD = Math.PI / 180;
const NOISE_FOOTSTEP_OFFSET = 1.2;
const NOISE_FLASH_OFFSET = 0.25;

/** 音源種別ごとの聴覚レイ始点の高さ。 */
export function noiseRayOriginY(pos: Vec3, kind: string): number {
  if (kind === 'footstep') return pos.y + NOISE_FOOTSTEP_OFFSET;
  if (kind === 'flash') return pos.y + NOISE_FLASH_OFFSET;
  return pos.y;
}

/**
 * 容疑者モードの味方容疑者 NPC の知覚。
 * プレイヤーの姿や足音等('player')では警戒せず、敵対する SWAT 隊員だけを視認・検知する。
 */
export class AccomplicePerception {
  private readonly unsubs: (() => void)[] = [];
  private readonly seen = new Map<string, number>();
  private readonly originTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly noiseFromTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly chestTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private targetsProvider?: () => readonly AllyTarget[];
  private darkness?: DarknessView;
  private disposed = false;

  constructor(
    private readonly cfg: PerceptionConfig,
    private readonly accomplices: () => Iterable<Accomplice>,
    private readonly colliders: readonly Collider[],
    bus: GameEventBus,
  ) {
    this.unsubs.push(bus.on('noise', (e) => this.onNoise(e.pos, e.radius, e.kind, e.source)));
  }

  attachTargets(targets: () => readonly AllyTarget[]): void {
    this.targetsProvider = targets;
  }

  attachDarkness(d: DarknessView): void {
    this.darkness = d;
  }

  private anyAccompliceOpeningDoor(): boolean {
    for (const s of this.accomplices()) {
      if (s.isOpeningDoor) return true;
    }
    return false;
  }

  private onNoise(pos: Vec3, radius: number, kind: NoiseKind, source?: NoiseSource): void {
    if (kind === 'door' && (source === 'suspect' || this.anyAccompliceOpeningDoor())) return;
    if (kind === 'footstep' && source === 'suspect') return;
    if (source === 'player') return;
    const h = this.cfg.hearing;
    const kindMul = h.kinds[kind] ?? 1;
    const checkWalls = !h.unoccludedKinds.includes(kind);
    this.noiseFromTmp.x = pos.x;
    this.noiseFromTmp.y = noiseRayOriginY(pos, kind);
    this.noiseFromTmp.z = pos.z;
    for (const s of this.accomplices()) {
      const canAlert = s.canPerceive;
      const canEngage = s.canUpdateKnownFromNoise && source !== 'suspect';
      if (!canAlert && !canEngage) continue;
      const dist = Math.hypot(s.body.px - pos.x, s.body.footY - pos.y, s.body.pz - pos.z);
      let r = radius * s.profile.hearingMultiplier * kindMul;
      if (dist > r) continue;
      if (
        checkWalls &&
        h.occludedMultiplier < 1 &&
        !hasLineOfSight(this.colliders, this.noiseFromTmp, s.body.chestPos(this.chestTmp))
      ) {
        r *= h.occludedMultiplier;
        if (dist > r) continue;
      }
      if (canAlert) {
        s.onHeardNoise(pos, kind, source);
      } else if (canEngage) {
        s.onEngageNoise(pos, kind);
      }
    }
  }

  /** 視覚判定（毎フレーム）。敵対する SWAT 隊員のみをスキャン。 */
  update(dt: number): void {
    const v = this.cfg.vision;
    const targets = this.targetsProvider?.();
    const targetLen = targets ? targets.length : 0;

    for (const s of this.accomplices()) {
      if (!s.canPerceive) {
        this.seen.delete(s.id);
        continue;
      }
      const alert = s.state === 'ALERT';
      const cosHalf = Math.cos(((alert ? v.alertFovDeg : v.fovDeg) / 2) * DEG2RAD);
      const sx = s.body.px;
      const sz = s.body.pz;
      this.originTmp.x = sx;
      this.originTmp.y = s.body.footY + v.eyeHeight;
      this.originTmp.z = sz;
      const fx = -Math.sin(s.body.yawRad);
      const fz = -Math.cos(s.body.yawRad);
      const dark = this.darkness?.dark === true;
      const darkMul = dark ? this.darkness!.rangeMul : 1;
      const beam = dark ? this.darkness!.beamOf(s.id) : null;

      let hasSpotted = false;
      let spottedX = 0;
      let spottedY = 0;
      let spottedZ = 0;
      let bestDist = Infinity;

      if (targets) {
        for (let i = 0; i < targetLen; i++) {
          const a = targets[i]!;
          const dx = a.px - sx;
          const dz = a.pz - sz;
          const d = Math.hypot(dx, dz);
          if (d >= bestDist) continue;
          const dot = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
          const inPlain = d <= v.range * darkMul && dot >= cosHalf;
          const inBeam = beam !== null && d <= Math.min(v.range, beam.range) && dot >= beam.cosHalf;
          if (!inPlain && !inBeam) continue;
          if (
            hasLineOfSight(this.colliders, this.originTmp, a.getEye()) ||
            hasLineOfSight(this.colliders, this.originTmp, a.getChest())
          ) {
            bestDist = d;
            hasSpotted = true;
            spottedX = a.px;
            spottedY = a.footY;
            spottedZ = a.pz;
          }
        }
      }

      const t = this.seen.get(s.id) ?? 0;
      if (!hasSpotted) {
        this.seen.set(s.id, Math.max(0, t - dt));
        continue;
      }
      const need = (s.profile.reactionTime + s.fatigueReactionAddSec) * (alert ? v.alertReactionMultiplier : 1);
      const nt = t + dt;
      this.seen.set(s.id, nt);
      if (nt >= need) {
        s.onSpotted({ x: spottedX, y: spottedY, z: spottedZ });
        this.seen.delete(s.id);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.seen.clear();
  }
}
