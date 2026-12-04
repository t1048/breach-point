import type { RoomDef, SwatIntelConfig, Vec3 } from '../../../core/types';

/**
 * 敵 SWAT（容疑者モード）の部屋ごとの知識。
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
  threat: boolean;
  civilians: boolean;
  empty: boolean;
  threatPos: Vec3 | null;
  threatSource: IntelSource | null;
}

export interface IntelEstimate {
  roomId: string | null;
  pos: Vec3;
  source: IntelSource;
  age: number;
}

export interface IntelStay {
  roomId: string;
  pos: Vec3;
  sec: number;
}

export interface UtilityStock {
  flash: number;
  gas: number;
}

export type EntryUtility = 'flash' | 'gas' | 'none';

export function decideEntryUtility(k: Pick<RoomIntelView, 'threat' | 'civilians'>, stock: UtilityStock): EntryUtility {
  if (!k.threat) return 'none';
  if (k.civilians) return stock.flash > 0 ? 'flash' : 'none';
  if (stock.gas > 0) return 'gas';
  return stock.flash > 0 ? 'flash' : 'none';
}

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

  reportCivilian(pos: Vec3, roomId?: string | null): void {
    const id = roomId === undefined ? (this.roomAt(pos)?.id ?? null) : roomId;
    if (id) this.rec(id).civAt = this.clock;
  }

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

  knows(roomId: string | null | undefined): boolean {
    const v = this.view(roomId);
    return v.threat || v.empty;
  }

  estimate(): IntelEstimate | null {
    const l = this.latest;
    if (!l) return null;
    const age = this.clock - l.at;
    if (age > this.freshFor(l.source)) return null;
    return { roomId: l.roomId, pos: { ...l.pos }, source: l.source, age };
  }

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

  resetStay(): void {
    if (this.stay) this.stay.since = this.clock;
  }
}
