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

/**
 * SWAT の移動。開いた扉板に通路をふさがれて進めないときは閉めてから進む（DoorPusher）。
 */
export class SwatNavigator extends SuspectNavigator {
  private readonly pusher: DoorPusher;
  private stepped = false;
  private lastOpts: SuspectNavOptions | null = null;

  constructor(walker: HumanoidBody, world: CombatContext, host: SwatDoorPushHost) {
    super(walker, world);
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
      isTrapped: (id) => world.isDoorTrapped?.(id) ?? false,
      enabled: () => host.enabled(),
      someoneInSweep: (door) => host.someoneInSweep(door),
      walk,
      resetWalk: () => super.reset(),
    });
  }

  override beginFrame(): void {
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
