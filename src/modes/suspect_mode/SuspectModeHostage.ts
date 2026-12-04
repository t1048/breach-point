import type { GameEventBus } from '../../core/events';
import { CivilianState } from '../../core/events';
import type { AIProfile, EntityDef } from '../../core/types';
import { hasLineOfSight } from '../../weapons/Flashbang';
import type { HitTarget } from '../../weapons/WeaponSystem';
import type { TextureLibrary } from '../../world/Materials';
import type { AABB, Collider } from '../../world/WorldBuilder';
import { HumanoidBody } from '../../ai/shared/HumanoidBody';
import type { NegotiationHostage } from '../../ai/shared/NegotiationContracts';
import { stepToward } from '../../ai/shared/SquadRoute';
import { noiseRayOriginY } from './AccomplicePerception';

const HOSTAGE_COLOR = 0xb7a895;
const DEFAULT_HP = 100;

/**
 * 容疑者モードの人質（民間人）FSM: IDLE / PANIC / COMPLY / SHIELDED。
 *  - IDLE→PANIC: 閃光 / 銃声で逃走しうずくまる。
 *  - IDLE/PANIC→COMPLY: 警告コール（伏せる）。
 *  - →SHIELDED: プレイヤーに人間の盾として保持された(beginShield)。解放(endShield)で COMPLY、振りほどき(breakFree)で PANIC。
 *  - evacuate(): 交渉による解放で建物外へ退避。
 */
export class SuspectModeHostage implements HitTarget, NegotiationHostage {
  readonly id: string;
  readonly body: HumanoidBody;
  state: CivilianState = CivilianState.IDLE;
  morale: number;
  hp: number;
  /** 盾にしている保持者（'player' 等、state=SHIELDED の間のみ非 null） */
  shieldedBy: string | null = null;
  /** 交渉で解放され建物外へ退避した */
  evacuated = false;
  private fleeFrom: { x: number; z: number } | null = null;
  private fleeTimer = 0;
  private readonly unsubs: (() => void)[] = [];

  constructor(
    def: EntityDef,
    readonly profile: AIProfile,
    private readonly bus: GameEventBus,
    private readonly colliders: readonly Collider[] = [],
    textures?: TextureLibrary,
  ) {
    this.id = def.id;
    this.morale = profile.initialMorale;
    this.hp = def.hp ?? DEFAULT_HP;
    this.body = new HumanoidBody(def.x, def.z, def.yaw ?? 0, HOSTAGE_COLOR, false, {
      role: 'civilian',
      footY: def.y ?? 0,
      textures,
    });
    this.unsubs.push(
      bus.on('flashDetonated', (e) => {
        if (!this.canPanic) return;
        const c = this.body.chestPos();
        if (Math.hypot(c.x - e.pos.x, c.y - e.pos.y, c.z - e.pos.z) > e.radius) return;
        const from = { x: e.pos.x, y: noiseRayOriginY(e.pos, 'flash'), z: e.pos.z };
        if (!hasLineOfSight(this.colliders, from, c)) return;
        this.panic(e.pos.x, e.pos.z);
      }),
      bus.on('noise', (e) => {
        if (e.kind !== 'gunshot' || !this.canPanic) return;
        const cp = this.profile.civilian;
        if (!cp) return;
        const dist = Math.hypot(this.body.px - e.pos.x, this.body.footY - e.pos.y, this.body.pz - e.pos.z);
        let r = e.radius * this.profile.hearingMultiplier * cp.gunshotHearScale;
        if (dist > r) return;
        const from = { x: e.pos.x, y: noiseRayOriginY(e.pos, e.kind), z: e.pos.z };
        if (!hasLineOfSight(this.colliders, from, this.body.chestPos())) {
          r *= cp.occludedScale;
          if (dist > r) return;
        }
        this.panic(e.pos.x, e.pos.z);
      }),
    );
  }

  getAABB(): AABB {
    return this.body.getAABB();
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  private get canPanic(): boolean {
    return this.alive && this.state === CivilianState.IDLE;
  }

  private setState(to: CivilianState): void {
    if (this.state === to) return;
    const from = this.state;
    this.state = to;
    this.bus.emit('civilianStateChanged', { id: this.id, from, to });
  }

  private panic(x: number, z: number): void {
    this.fleeFrom = { x, z };
    this.fleeTimer = this.profile.civilian?.panicFleeSec ?? 0;
    this.body.setPose('stand');
    this.setState(CivilianState.PANIC);
  }

  update(dt: number): void {
    this.body.tick(dt);
    if (!this.alive || this.state !== CivilianState.PANIC || !this.fleeFrom) return;
    const cp = this.profile.civilian;
    if (this.fleeTimer > 0 && cp) {
      this.fleeTimer -= dt;
      const dx = this.body.px - this.fleeFrom.x;
      const dz = this.body.pz - this.fleeFrom.z;
      const d = Math.hypot(dx, dz) || 1;
      this.body.faceToward(this.body.px + dx / d, this.body.pz + dz / d);
      stepToward(this.body, this.colliders, this.body.px + dx / d, this.body.pz + dz / d, cp.panicFleeSpeed * dt);
      if (this.fleeTimer <= 0) this.body.setPose('crouch');
    }
  }

  onWarned(): void {
    if (!this.alive) return;
    if (this.state !== CivilianState.IDLE && this.state !== CivilianState.PANIC) return;
    const m = this.profile.modifiers.warningCall;
    this.morale = Math.max(0, this.morale - (m.min + Math.random() * (m.max - m.min)));
    this.fleeFrom = null;
    this.body.setPose('kneel');
    this.setState(CivilianState.COMPLY);
  }

  /** 人質盾として掴めるか（生存・未保持・未退避）。 */
  get canBeShielded(): boolean {
    return this.alive && !this.shieldedBy && !this.evacuated && this.state !== CivilianState.SECURED;
  }

  /** 人間の盾として保持された（立たされる）。IDLE/PANIC/COMPLY → SHIELDED。 */
  beginShield(by = 'player'): void {
    if (!this.canBeShielded) return;
    this.shieldedBy = by;
    this.fleeFrom = null;
    this.body.setPose('stand');
    this.setState(CivilianState.SHIELDED);
  }

  /** 解放された（その場にしゃがむ）。SHIELDED → COMPLY。 */
  endShield(): void {
    this.shieldedBy = null;
    if (!this.alive || this.state !== CivilianState.SHIELDED) return;
    this.body.setPose('kneel');
    this.setState(CivilianState.COMPLY);
  }

  /** 人質が拘束を振りほどいた: SHIELDED → PANIC（拘束者から逃げてうずくまる）。 */
  breakFree(fromX: number, fromZ: number): void {
    this.shieldedBy = null;
    if (!this.alive || this.state !== CivilianState.SHIELDED) return;
    this.panic(fromX, fromZ);
  }

  /** 交渉で解放され建物外へ退避した。 */
  evacuate(): boolean {
    if (!this.alive || this.shieldedBy || this.evacuated) return false;
    this.fleeFrom = null;
    this.evacuated = true;
    this.body.setPose('kneel');
    this.body.group.visible = false;
    this.body.setPosition(this.body.px, this.body.pz, this.body.footY - 50);
    this.setState(CivilianState.SECURED);
    return true;
  }

  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp > 0) return false;
    this.body.setPose('down');
    return true;
  }

  dispose(): void {
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.body.dispose();
  }
}
