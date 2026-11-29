/**
 * 建物の電源。2 系統の直列で、両方が入っているときだけ屋内の照明が点く。
 * - utility: 外部からの供給（電力会社・SWAT が交渉で止める / 戻す）。屋内からは操作できない
 * - breaker: 屋内の配電盤のメインブレーカー（容疑者・SWAT のどちらも、その場で落とす / 上げる）
 *
 * 外部から止められた電気は、配電盤のブレーカーを上げても戻らない。
 *
 * 交渉で「電気を落とさない」約束を勝ち取ると、突入開始から一定時間 SWAT 側（プレイヤー・分隊・敵 SWAT AI の
 * どれでも）は電源を落とせない（swatLock）。容疑者側のブレーカー操作は縛らない。
 */
export type PowerCause = 'negotiation' | 'breach' | 'panel' | 'restore';
export type PowerActor = 'swat' | 'suspect';

export interface PowerChange {
  on: boolean;
  cause: PowerCause;
  by: PowerActor;
}

export class PowerGrid {
  private utilityOn = true;
  private breakerOn = true;
  /** 突入前（交渉中）に電気を止められ、犯人が暗闇に慣れたか（突入時、最初からライトを点けて待ち構える） */
  adapted = false;
  private readonly listeners: ((c: PowerChange) => void)[] = [];
  /** SWAT 側が電源を落とせない残り秒数（交渉で勝ち取った約束） */
  private swatLockLeft = 0;
  /** 約束の時計が動いているか（突入開始で動き出す） */
  private swatLockRunning = false;

  get on(): boolean {
    return this.utilityOn && this.breakerOn;
  }

  get utility(): boolean {
    return this.utilityOn;
  }

  get breaker(): boolean {
    return this.breakerOn;
  }

  onChange(fn: (c: PowerChange) => void): () => void {
    this.listeners.push(fn);
    return () => {
      const i = this.listeners.indexOf(fn);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  /** 交渉の約束: 突入開始から sec 秒、SWAT 側は電源を落とせない（startSwatLockClock で時計が動き出す） */
  armSwatLock(sec: number): void {
    this.swatLockLeft = Math.max(this.swatLockLeft, Math.max(0, sec));
  }

  /** 突入開始: 約束の時計を動かす */
  startSwatLockClock(): void {
    this.swatLockRunning = true;
  }

  /** 約束の残り秒数（0 = 約束なし・期限切れ） */
  get swatLockSec(): number {
    return this.swatLockLeft;
  }

  /** SWAT 側が電源を落とせるか */
  get swatCanCut(): boolean {
    return this.swatLockLeft <= 0;
  }

  /** 毎フレーム。約束の残り時間を減らし、切れた瞬間に true を返す */
  tick(dt: number): boolean {
    if (!this.swatLockRunning || this.swatLockLeft <= 0) return false;
    this.swatLockLeft = Math.max(0, this.swatLockLeft - dt);
    return this.swatLockLeft <= 0;
  }

  /** 外部の供給を切り替える（SWAT 側だけ）。約束の期間中は止められない */
  setUtility(on: boolean, cause: PowerCause): void {
    if (this.utilityOn === on) return;
    if (!on && !this.swatCanCut) return;
    const before = this.on;
    this.utilityOn = on;
    this.emit(before, cause, 'swat');
  }

  /** 配電盤のブレーカーを切り替える。切り替えたら true */
  setBreaker(on: boolean, by: PowerActor): boolean {
    if (this.breakerOn === on) return false;
    if (!on && by === 'swat' && !this.swatCanCut) return false;
    const before = this.on;
    this.breakerOn = on;
    this.emit(before, 'panel', by);
    return true;
  }

  private emit(before: boolean, cause: PowerCause, by: PowerActor): void {
    if (before === this.on) return;
    const c: PowerChange = { on: this.on, cause, by };
    for (const fn of [...this.listeners]) fn(c);
  }
}
