import type { HumanoidBody } from '../../../ai/shared/HumanoidBody';
import { DoorPusher } from '../../../ai/shared/DoorPush';
import type { Vec3 } from '../../../core/types';
import type { Door } from '../../../world/Door';
import { SuspectNavigator, type CombatContext, type NavStepResult, type SuspectNavOptions } from '../SuspectModeCombat';

export interface SwatDoorPushHost {
  /** この行動中は、ふさいでいる扉を閉めてよいか */
  enabled(): boolean;
  /** 扉板の通る範囲に本人以外の誰かがいるか */
  someoneInSweep(door: Door): boolean;
}

/** SuspectNavigator が開けて通る角度と同じ */
const PASSABLE_ANGLE = 70;

/** 敵側で経路を調べるのは 1 フレームに 1 人。同じ人の 2 回目の beginFrame で次のフレームとみなす。 */
const planGates = new WeakMap<CombatContext, { seen: Set<object>; taken: boolean }>();

function planGate(world: CombatContext): { seen: Set<object>; taken: boolean } {
  let gate = planGates.get(world);
  if (!gate) planGates.set(world, (gate = { seen: new Set(), taken: false }));
  return gate;
}

/**
 * SWAT の移動。開いた扉板に通路をふさがれて進めないときは閉めてから進む（DoorPusher）。
 */
export class SwatNavigator extends SuspectNavigator {
  private readonly pusher: DoorPusher;
  private stepped = false;
  private lastOpts: SuspectNavOptions | null = null;
  private readonly gate: { seen: Set<object>; taken: boolean };

  constructor(walker: HumanoidBody, world: CombatContext, host: SwatDoorPushHost) {
    super(walker, world);
    const gate = (this.gate = planGate(world));
    const walk = (dest: Vec3, speed: number, dt: number, arriveDist: number): NavStepResult =>
      super.step(dest, speed, dt, {
        canOpenDoors: this.lastOpts!.canOpenDoors,
        canUseStairs: false,
        faceTravel: true,
        arriveDist,
        smooth: this.lastOpts!.smooth,
      });
    this.pusher = new DoorPusher({
      body: walker,
      colliders: world.colliders,
      get bounds() {
        return world.bounds ?? { width: 0, depth: 0 };
      },
      get stairs() {
        return world.stairs ?? [];
      },
      doors: () => (world.bounds ? (world.doors?.doors ?? []) : []),
      passableAngle: PASSABLE_ANGLE,
      claimPlan: () => {
        if (gate.taken) return false;
        gate.taken = true;
        return true;
      },
      isTrapped: (id) => world.isDoorTrapped?.(id) ?? false,
      enabled: () => host.enabled(),
      someoneInSweep: (door) => host.someoneInSweep(door),
      walk,
      resetWalk: () => super.reset(),
    });
  }

  override beginFrame(): void {
    if (this.gate.seen.has(this)) {
      this.gate.seen.clear();
      this.gate.taken = false;
    }
    this.gate.seen.add(this);
    // 交戦などで移動をやめたら、扉の作業も打ち切る
    if (!this.stepped) {
      this.pusher.abort();
      this.pusher.arrived();
    }
    this.stepped = false;
    super.beginFrame();
  }

  override reset(): void {
    this.pusher.abort();
    super.reset();
  }

  override step(dest: Vec3, speed: number, dt: number, opts: SuspectNavOptions): NavStepResult {
    this.stepped = true;
    this.lastOpts = opts;
    const pushed = this.pusher.step(dest, speed, dt, opts.canOpenDoors, opts.arriveDist ?? 0.55);
    if (pushed) return pushed;
    const res = super.step(dest, speed, dt, opts);
    if (res === 'arrived') this.pusher.arrived();
    return res;
  }
}
