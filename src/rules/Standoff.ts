import type { GameEventBus, StandoffBreakReason } from '../core/events';
import type { RoomDef, SiegeStandoffConfig, Vec3 } from '../core/types';
import type { StandoffView } from '../ai/shared/Standoff';

/** 屋内判定で部屋の床から上に数える高さ(m)。目・胸の高さの点が収まり、上の階には届かない */
const INDOOR_BAND_TOP = 2.9;
const INDOOR_BAND_BOTTOM = -0.3;
/** 突入判定に使う位置の高さ（足元から胴の高さへ） */
const ENTRY_PROBE_Y = 1.0;

/** 屋内（outdoor でない部屋）にある点か。どの部屋にも入らない点は屋外として扱う */
export function isIndoorPoint(rooms: readonly RoomDef[], p: Vec3): boolean {
  for (const r of rooms) {
    if (r.outdoor) continue;
    if (Math.abs(p.x - r.x) > r.width / 2 || Math.abs(p.z - r.z) > r.depth / 2) continue;
    const dy = p.y - (r.floorY ?? 0);
    if (dy >= INDOOR_BAND_BOTTOM && dy <= INDOOR_BAND_TOP) return true;
  }
  return false;
}

/**
 * 籠城の膠着。両モードとも、何時間も睨み合った後の場面から始まる。
 * 窓越しに相手が見えるのは当たり前のことで、それだけでは誰も撃たない。
 * 膠着中は屋内と屋外をまたぐ視線で新たな交戦を始めず、次のどれかで膠着が破れる:
 *  - 誰かが撃つ（shotFired）
 *  - ドア破り・C2・閃光弾・催涙ガス・ブービートラップの起爆
 *  - 突入側（SWAT）が建物に踏み込む（checkEntry）
 * 破れた後は従来どおりの交戦規則に戻る。
 */
export class Standoff implements StandoffView {
  private active: boolean;
  private reason: StandoffBreakReason | null = null;
  private readonly unsubs: (() => void)[] = [];

  constructor(
    private readonly cfg: SiegeStandoffConfig,
    private readonly rooms: readonly RoomDef[],
    private readonly bus: GameEventBus,
  ) {
    this.active = cfg.enabled;
    if (!this.active) return;
    this.unsubs.push(
      bus.on('shotFired', () => this.breakNow('gunfire')),
      bus.on('doorBreached', () => this.breakNow('breach')),
      bus.on('c2Detonated', () => this.breakNow('breach')),
      bus.on('flashDetonated', () => this.breakNow('flash')),
      bus.on('gasDetonated', () => this.breakNow('gas')),
      bus.on('doorTrapDetonated', () => this.breakNow('trap')),
    );
  }

  /** 膠着が続いているか */
  get holding(): boolean {
    return this.active;
  }

  /** 膠着を破ったきっかけ（続いている間は null） */
  get brokenBy(): StandoffBreakReason | null {
    return this.reason;
  }

  get shyRetreatM(): number {
    return this.cfg.shyRetreatM;
  }

  get shyHoldSec(): number {
    return this.cfg.shyHoldSec;
  }

  isIndoor(p: Vec3): boolean {
    return isIndoorPoint(this.rooms, p);
  }

  holdsFire(a: Vec3, b: Vec3): boolean {
    return this.active && this.isIndoor(a) !== this.isIndoor(b);
  }

  /** 突入側の誰かが建物に踏み込んだら膠着を破る（毎フレーム、突入側の足元位置を渡す） */
  checkEntry(assaulters: Iterable<{ x: number; z: number; footY: number }>): void {
    if (!this.active) return;
    const p: Vec3 = { x: 0, y: 0, z: 0 };
    for (const a of assaulters) {
      p.x = a.x;
      p.y = a.footY + ENTRY_PROBE_Y;
      p.z = a.z;
      if (this.isIndoor(p)) {
        this.breakNow('entry');
        return;
      }
    }
  }

  breakNow(reason: StandoffBreakReason): void {
    if (!this.active) return;
    this.active = false;
    this.reason = reason;
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.bus.emit('standoffBroken', { reason });
  }

  dispose(): void {
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
  }
}
