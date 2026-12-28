import type { Vec3 } from '../../core/types';
import type { Collider } from '../../world/WorldBuilder';
import type { HumanoidBody } from './HumanoidBody';
import { stepToward, type XZ } from './SquadRoute';

/**
 * 籠城の膠着（rules/Standoff.ts が実装）。
 * 何時間も睨み合ってきた双方は、窓越しに相手が見えたくらいでは撃ち始めない。
 * 膠着が続いている間、屋内と屋外をまたぐ視線では新たな交戦（発砲・警告の応酬）を始めない。
 */
export interface StandoffView {
  /** true = 膠着中で、a と b が屋内と屋外に分かれている（この 2 点の間では交戦を始めない） */
  holdsFire(a: Vec3, b: Vec3): boolean;
  /** 膠着が続いているか */
  readonly holding?: boolean;
  /** 窓越しに相手を見た容疑者が身を引く距離(m)と、警戒を続ける秒数 */
  readonly shyRetreatM: number;
  readonly shyHoldSec: number;
}

/**
 * 膠着中に窓越しに SWAT を見た容疑者の反応: 撃たずに相手を睨んだまま、窓から身を引く。
 * 6 時間の籠城で「窓際に立てば外の狙撃手に撃たれる」と学んでいる、という振る舞い。
 */
export class StandoffShy {
  private from: XZ | null = null;
  private left = 0;
  private moved = 0;

  /** 窓越しに相手を見た。from = 相手の位置 */
  trigger(from: XZ, holdSec: number): void {
    if (!this.from) this.moved = 0;
    this.from = { x: from.x, z: from.z };
    this.left = holdSec;
  }

  get active(): boolean {
    return this.from !== null;
  }

  reset(): void {
    this.from = null;
    this.left = 0;
    this.moved = 0;
  }

  /**
   * 相手を睨みながら、相手と反対方向へ maxRetreat(m) まで下がる。
   * 戻り値 true = このフレームの行動を占有した（巡回などを止める）。
   */
  update(body: HumanoidBody, colliders: readonly Collider[], dt: number, speed: number, maxRetreat: number): boolean {
    const from = this.from;
    if (!from) return false;
    this.left -= dt;
    if (this.left <= 0) {
      this.reset();
      return false;
    }
    if (this.moved < maxRetreat) {
      const dx = body.px - from.x;
      const dz = body.pz - from.z;
      const l = Math.hypot(dx, dz) || 1;
      const step = Math.min(speed * dt, maxRetreat - this.moved);
      const x0 = body.px;
      const z0 = body.pz;
      if (stepToward(body, colliders, x0 + (dx / l) * step, z0 + (dz / l) * step, step)) {
        this.moved += Math.hypot(body.px - x0, body.pz - z0);
      } else {
        this.moved = maxRetreat; // 壁際で下がれない: その場で睨む
      }
    }
    body.faceToward(from.x, from.z);
    return true;
  }
}
