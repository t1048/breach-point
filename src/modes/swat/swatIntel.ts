import type { RoomDef, SwatIntelConfig, Vec3 } from '../../core/types';

/**
 * 敵 SWAT（容疑者モード）の部屋ごとの知識。SWAT モードの隊（ScoutIntel + recommendEntry）と同じく、
 * 閃光弾・CS ガスは「その部屋に誰がいると分かっているか」で使い分ける。知識は実際に知覚したものだけから作る:
 * - seen: 隊員が目視した（交戦・発見）
 * - mirror: ドア下のミラー確認で見た（見落としはそのまま「知らない」）
 * - heard: 容疑者側の物音を聞いた（壁越しなら部屋単位）
 * - shot: 撃たれた（射手の方向・位置）
 * 情報は鮮度で失効する。籠城者が黙って隠れていれば、SWAT は部屋を一つずつ確かめるしかない。
 */
export type IntelSource = 'seen' | 'mirror' | 'heard' | 'shot';

export interface RoomIntelView {
  roomId: string;
  /** 武装した容疑者がいると分かっている（鮮度内） */
  threat: boolean;
  /** 人質・民間人がいると分かっている（鮮度内） */
  civilians: boolean;
  /** 直近に確かめて誰もいなかった（ミラーで空、または隊員が室内を見渡した） */
  empty: boolean;
  /** 最後に脅威を知った位置（無ければ null） */
  threatPos: Vec3 | null;
  /** 最後に脅威を知った手段 */
  threatSource: IntelSource | null;
}

export interface IntelEstimate {
  roomId: string | null;
  pos: Vec3;
  source: IntelSource;
  /** 経過秒 */
  age: number;
}

/** 籠城の推定: 同じ部屋に脅威の証拠が出続けている秒数 */
export interface IntelStay {
  roomId: string;
  pos: Vec3;
  sec: number;
}

/** SWAT モードの分隊（squad.json の inventory）に合わせた既定の携行数 */
export interface UtilityStock {
  flash: number;
  gas: number;
}

export type EntryUtility = 'flash' | 'gas' | 'none';

/**
 * 突入・投げ込み前の判断。SWAT モードの recommendEntry と同じ規則:
 * 容疑者と人質（民間人）が両方 → 閃光（ガスは人質を巻き込む） / 容疑者のみ → ガス（無ければ閃光） / 誰もいない・未確認 → 投げない。
 */
export function decideEntryUtility(k: Pick<RoomIntelView, 'threat' | 'civilians'>, stock: UtilityStock): EntryUtility {
  if (!k.threat) return 'none';
  if (k.civilians) return stock.flash > 0 ? 'flash' : 'none';
  if (stock.gas > 0) return 'gas';
  return stock.flash > 0 ? 'flash' : 'none';
}

/** reportEmpty が打ち消さない、直近の証拠の秒数 */
const EMPTY_OVERRIDE_GRACE_SEC = 5;

interface RoomRecord {
  threatAt: number;
  threatPos: Vec3 | null;
  threatSource: IntelSource | null;
  civAt: number;
  emptyAt: number;
}

export class SwatIntel {
  private clock = 0;
  private readonly rooms = new Map<string, RoomRecord>();
  private latest: { roomId: string | null; pos: Vec3; source: IntelSource; at: number } | null = null;
  private stay: { roomId: string; since: number } | null = null;

  constructor(
    private readonly cfg: SwatIntelConfig,
    private readonly roomAt: (pos: Vec3) => RoomDef | null,
  ) {}

  get now(): number {
    return this.clock;
  }

  tick(dt: number): void {
    this.clock += dt;
  }

  private rec(roomId: string): RoomRecord {
    let r = this.rooms.get(roomId);
    if (!r) {
      r = { threatAt: -Infinity, threatPos: null, threatSource: null, civAt: -Infinity, emptyAt: -Infinity };
      this.rooms.set(roomId, r);
    }
    return r;
  }

  private freshFor(source: IntelSource): number {
    switch (source) {
      case 'seen':
      case 'mirror':
        return this.cfg.seenFreshSec;
      case 'heard':
        return this.cfg.heardFreshSec;
      case 'shot':
        return this.cfg.shotFreshSec;
    }
  }

  /** 容疑者側（プレイヤー・仲間の容疑者）の存在を知った。roomId を省くと pos の部屋 */
  reportThreat(pos: Vec3, source: IntelSource, roomId?: string | null): void {
    const id = roomId === undefined ? (this.roomAt(pos)?.id ?? null) : roomId;
    const p = { x: pos.x, y: pos.y, z: pos.z };
    if (id) {
      const r = this.rec(id);
      r.threatAt = this.clock;
      r.threatPos = p;
      r.threatSource = source;
      r.emptyAt = -Infinity;
      if (this.stay?.roomId !== id) this.stay = { roomId: id, since: this.clock };
    }
    this.latest = { roomId: id, pos: p, source, at: this.clock };
  }

  /** 人質・民間人を見た */
  reportCivilian(pos: Vec3, roomId?: string | null): void {
    const id = roomId === undefined ? (this.roomAt(pos)?.id ?? null) : roomId;
    if (id) this.rec(id).civAt = this.clock;
  }

  /**
   * 部屋を確かめて誰もいなかった（ミラーで空、または室内を見渡した）。
   * 確かめている最中に出た新しい証拠（数秒以内の物音・被弾）は打ち消さない: 「見えなかったが、いま音がした」部屋は空とみなさない。
   */
  reportEmpty(roomId: string): void {
    const r = this.rec(roomId);
    if (this.clock - r.threatAt < EMPTY_OVERRIDE_GRACE_SEC) return;
    r.emptyAt = this.clock;
    r.threatAt = -Infinity;
    r.threatPos = null;
    r.threatSource = null;
    if (this.stay?.roomId === roomId) this.stay = null;
    if (this.latest?.roomId === roomId) this.latest = null;
  }

  view(roomId: string | null | undefined): RoomIntelView {
    const none: RoomIntelView = { roomId: roomId ?? '', threat: false, civilians: false, empty: false, threatPos: null, threatSource: null };
    if (!roomId) return none;
    const r = this.rooms.get(roomId);
    if (!r) return none;
    const threat = r.threatSource !== null && this.clock - r.threatAt <= this.freshFor(r.threatSource);
    return {
      roomId,
      threat,
      civilians: this.clock - r.civAt <= this.cfg.civilianFreshSec,
      empty: !threat && this.clock - r.emptyAt <= this.cfg.seenFreshSec,
      threatPos: threat ? r.threatPos : null,
      threatSource: threat ? r.threatSource : null,
    };
  }

  /** 中の様子を知っている（脅威あり、または空と確かめた）か。知らない部屋だけミラーで確かめる */
  knows(roomId: string | null | undefined): boolean {
    const v = this.view(roomId);
    return v.threat || v.empty;
  }

  /** 最新の脅威の推定位置（鮮度内のものだけ） */
  estimate(): IntelEstimate | null {
    const l = this.latest;
    if (!l) return null;
    const age = this.clock - l.at;
    if (age > this.freshFor(l.source)) return null;
    return { roomId: l.roomId, pos: { ...l.pos }, source: l.source, age };
  }

  /**
   * 同じ部屋に脅威の証拠が出続けている時間。証拠が途絶えた（鮮度切れ）ら籠城の推定も消える。
   * 実座標は使わない: 黙って隠れている相手の籠城は SWAT には分からない。
   */
  stayEstimate(): IntelStay | null {
    const s = this.stay;
    if (!s) return null;
    const v = this.view(s.roomId);
    if (!v.threat || !v.threatPos) {
      this.stay = null;
      return null;
    }
    return { roomId: s.roomId, pos: { ...v.threatPos }, sec: this.clock - s.since };
  }

  /** 籠城の推定を区切り直す（ガスを投げ込んだ後など） */
  resetStay(): void {
    if (this.stay) this.stay.since = this.clock;
  }
}
