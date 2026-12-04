/** 救急キットを使える容疑者（SWAT モードの AI）。 */
export interface SelfAidSuspect {
  readonly id: string;
  readonly alive: boolean;
  hp: number;
  /** 投降・拘束済みなどで手当てできない */
  readonly incapacitated?: boolean;
}

export interface SelfAidConfig {
  /** 1 回の回復量 */
  heal: number;
  /** 使い始める HP（これ未満） */
  belowHp: number;
  /** 被弾してからこの秒数撃たれなければ手当てする */
  quietSec: number;
}

/**
 * 交渉で犯人側に渡った救急キット（SWAT モード）。チームで共有し、負傷して少し静かになった犯人が使う。
 * 容疑者モードのプレイヤーの MedkitUse と同じ「キットの数」を、AI 側で消費する。
 */
export class SuspectSelfAid {
  private kits = 0;
  private readonly lastHp = new Map<string, number>();
  private readonly quiet = new Map<string, number>();
  /** 最初に見た HP（回復の上限） */
  private readonly maxHp = new Map<string, number>();
  /** 使ったとき（字幕・効果音など） */
  onUse: ((id: string) => void) | null = null;

  constructor(private readonly cfg: SelfAidConfig) {}

  get count(): number {
    return this.kits;
  }

  add(n: number): void {
    this.kits += Math.max(0, Math.floor(n));
  }

  update(dt: number, suspects: Iterable<SelfAidSuspect>): void {
    if (this.kits <= 0) return;
    for (const s of suspects) {
      if (!s.alive || s.incapacitated) continue;
      if (!this.maxHp.has(s.id)) this.maxHp.set(s.id, s.hp);
      const prev = this.lastHp.get(s.id) ?? s.hp;
      this.lastHp.set(s.id, s.hp);
      if (s.hp < prev) {
        this.quiet.set(s.id, 0);
        continue;
      }
      if (s.hp >= this.cfg.belowHp) continue;
      const q = (this.quiet.get(s.id) ?? 0) + dt;
      this.quiet.set(s.id, q);
      if (q < this.cfg.quietSec) continue;
      s.hp = Math.min(this.maxHp.get(s.id) ?? s.hp, s.hp + this.cfg.heal);
      this.lastHp.set(s.id, s.hp);
      this.quiet.set(s.id, 0);
      this.kits--;
      this.onUse?.(s.id);
      if (this.kits <= 0) return;
    }
  }
}
