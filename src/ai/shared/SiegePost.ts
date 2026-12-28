import type { SiegePostDef } from '../../core/types';
import type { HumanoidBody } from './HumanoidBody';
import type { XZ } from './SquadRoute';

/** 押されてこれより離れたら、持ち場を失う(m) */
const LEASH = 0.6;
/** 正面とみなす左右の角度 60 度の余弦 */
const FRONT_COS = 0.5;
/** 向く先の距離(m)。向きだけを決めるので値に意味は無い */
const FACE_DIST = 4;

/**
 * 立てこもりの盾の裏の持ち場（両モード共通）。世界に置いた盾の側は world/SiegeDressing.ts。
 * 持ち場にいるかどうかと残り時間だけを持ち、姿勢や行動は持ち主の AI が決める。一度離れたら戻らない。
 */
export class SiegePost {
  private left: number;
  private held = true;

  constructor(
    readonly at: XZ,
    private readonly def: SiegePostDef,
  ) {
    this.left = def.holdSec;
  }

  /** しゃがんで盾越しに撃つ高さか（false = 立って隠れる高さ） */
  get crouch(): boolean {
    return this.def.crouch;
  }

  get holding(): boolean {
    return this.held;
  }

  /** 守る時間を進める。押されて離れたとき・時間を過ぎたときは持ち場を失う。 */
  tick(body: HumanoidBody, dt: number): void {
    if (!this.held) return;
    this.left -= dt;
    if (this.left <= 0 || Math.hypot(body.px - this.at.x, body.pz - this.at.z) > LEASH) this.held = false;
  }

  /** 点が盾の正面側か（持ち場から見て左右 60 度以内） */
  inFront(x: number, z: number): boolean {
    const dx = x - this.at.x;
    const dz = z - this.at.z;
    const d = Math.hypot(dx, dz);
    return d < 1e-3 || (dx * this.def.nx + dz * this.def.nz) / d >= FRONT_COS;
  }

  /** 敵側を向く（旋回の速さは HumanoidBody の 1 フレームの上限に従う） */
  face(body: HumanoidBody): void {
    body.faceToward(body.px + this.def.nx * FACE_DIST, body.pz + this.def.nz * FACE_DIST);
  }

  release(): void {
    this.held = false;
  }
}
