import type { GameEventBus } from '../core/events';
import type { MapData, Vec3 } from '../core/types';

/**
 * 突入の記録。全員の位置と主な出来事を貯め、終わったあとに間取り図の上で再生する（ui/ReplayScreen.ts）。
 * AI は Math.random で動くので、シードからは同じ展開を再現できない。そのため結果を記録しておく。
 */

export type ReplaySide = 'swat' | 'suspect' | 'civilian';

export enum ReplayState {
  /** 動ける */
  Active = 0,
  /** 投降した容疑者・指示に従って伏せた民間人 */
  Yielded = 1,
  /** 拘束・保護された */
  Secured = 2,
  Down = 3,
  /** 建物を出た・まだ現れていない */
  Gone = 4,
}

export interface ReplayActor {
  id: string;
  side: ReplaySide;
  label: string;
  isPlayer: boolean;
}

export interface ReplayPose {
  id: string;
  side: ReplaySide;
  label: string;
  isPlayer?: boolean;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  state: ReplayState;
}

export type ReplayEventKind = 'shot' | 'flash' | 'gas' | 'blast' | 'kick' | 'down' | 'yield' | 'secured' | 'power';

export interface ReplayEvent {
  t: number;
  kind: ReplayEventKind;
  x: number;
  y: number;
  z: number;
  side?: ReplaySide;
  /** shot: 着弾点。当たらず見失った弾には無い */
  to?: Vec3;
  /** flash / gas / blast: 効果半径（m） */
  radius?: number;
  /** down / yield / secured: 誰の出来事か */
  actor?: number;
  /** power: 通電しているか */
  on?: boolean;
}

export interface Replay {
  map: MapData;
  actors: readonly ReplayActor[];
  durationSec: number;
  events: readonly ReplayEvent[];
  /** 時刻 t の全員の位置（間は補間）。out は actors と同じ並び */
  poseAt(t: number, out: ReplayPose[]): ReplayPose[];
}

/** 位置を記録する間隔（秒）。5 回 / 秒なら 26 人・20 分でも数 MB */
const STEP_SEC = 0.2;
/** 記録の上限（秒）。超えた分は記録しない */
const MAX_SEC = 30 * 60;
const STRIDE = 5; // x, y, z, yaw, state

export class ReplayRecorder implements Replay {
  readonly actors: ReplayActor[] = [];
  readonly events: ReplayEvent[] = [];
  private readonly frames: Float32Array[] = [];
  private readonly indexOf = new Map<string, number>();
  private readonly unsubs: (() => void)[];
  private time = 0;
  private nextSample = 0;
  private stopped = false;
  /** 銃声と着弾は別のイベントで届くので、撃った人ごとに直前のものを覚えて結びつける */
  private readonly lastShot = new Map<string, ReplayEvent>();
  private readonly lastImpact = new Map<string, { t: number; pos: Vec3 }>();

  constructor(
    readonly map: MapData,
    bus: GameEventBus,
    /** いまの全員の位置 */
    private readonly poses: () => ReplayPose[],
  ) {
    const area = (kind: ReplayEventKind) => (e: { pos: Vec3; radius?: number }) => this.push({ kind, ...copy(e.pos), radius: e.radius });
    this.unsubs = [
      bus.on('shotFired', (e) => this.shot(e.shooter, e.pos)),
      // 隊員・敵 SWAT の発砲は音だけが流れるので、いちばん近い SWAT が撃ったとみなす
      bus.on('noise', (e) => {
        if (e.kind === 'gunshot' && e.source === 'ally') this.shot(this.nearestSwat(e.pos), e.pos);
      }),
      bus.on('bulletImpact', (e) => this.impact(e.shooter, e.pos)),
      bus.on('entityHit', (e) => this.impact(e.shooter, e.pos)),
      bus.on('playerHit', (e) => {
        const p = this.latest('player');
        if (p) this.impact(e.shooter, { x: p.x, y: p.y + 1.3, z: p.z });
      }),
      bus.on('flashDetonated', area('flash')),
      bus.on('gasDetonated', area('gas')),
      bus.on('c2Detonated', area('blast')),
      bus.on('doorTrapDetonated', area('blast')),
      bus.on('doorBreached', area('kick')),
    ];
  }

  get durationSec(): number {
    return this.time;
  }

  power(on: boolean): void {
    this.push({ kind: 'power', x: 0, y: 0, z: 0, on });
  }

  update(dt: number): void {
    if (this.stopped) return;
    if (this.time >= MAX_SEC) {
      this.stop();
      return;
    }
    this.time += dt;
    if (this.time < this.nextSample) return;
    this.nextSample = this.time + STEP_SEC;
    this.sample();
  }

  /** ミッション終了。最後の状態を記録して購読を外す */
  stop(): void {
    if (this.stopped) return;
    this.sample();
    this.stopped = true;
    for (const f of this.unsubs) f();
  }

  dispose(): void {
    this.stopped = true;
    for (const f of this.unsubs) f();
  }

  // ---------- 記録 ----------

  private readonly sampleTimes: number[] = [];

  private sample(): void {
    const list = this.poses();
    for (const p of list) {
      if (this.indexOf.has(p.id)) continue;
      this.indexOf.set(p.id, this.actors.length);
      this.actors.push({ id: p.id, side: p.side, label: p.label, isPlayer: p.isPlayer === true });
    }
    const prev = this.frames[this.frames.length - 1];
    const f = new Float32Array(this.actors.length * STRIDE);
    for (let i = 0; i < this.actors.length; i++) {
      // 一覧から消えた人は最後の位置のまま「いない」にする
      if (prev && i * STRIDE < prev.length) f.set(prev.subarray(i * STRIDE, i * STRIDE + 4), i * STRIDE);
      f[i * STRIDE + 4] = ReplayState.Gone;
    }
    for (const p of list) {
      const i = this.indexOf.get(p.id)!;
      const o = i * STRIDE;
      f[o] = p.x;
      f[o + 1] = p.y;
      f[o + 2] = p.z;
      f[o + 3] = p.yawRad;
      f[o + 4] = p.state;
      const was = prev && o < prev.length ? (prev[o + 4] as ReplayState) : p.state;
      if (was !== p.state) this.stateChanged(i, p, was);
    }
    this.frames.push(f);
    this.sampleTimes.push(this.time);
  }

  private stateChanged(actor: number, p: ReplayPose, was: ReplayState): void {
    const kind = p.state === ReplayState.Down ? 'down' : p.state === ReplayState.Secured ? 'secured' : p.state === ReplayState.Yielded && was === ReplayState.Active ? 'yield' : null;
    if (kind) this.push({ kind, x: p.x, y: p.y, z: p.z, side: p.side, actor });
  }

  private push(e: Omit<ReplayEvent, 't'>): ReplayEvent {
    const ev: ReplayEvent = { t: this.time, ...e };
    if (!this.stopped) this.events.push(ev);
    return ev;
  }

  private shot(shooter: string | null, pos: Vec3): void {
    const i = shooter === null ? undefined : this.indexOf.get(shooter);
    const ev = this.push({ kind: 'shot', ...copy(pos), side: i === undefined ? undefined : this.actors[i]!.side });
    if (shooter === null) return;
    const hit = this.lastImpact.get(shooter);
    // 武器によっては着弾が先、銃声が後に届く
    if (hit && hit.t === this.time) {
      ev.to = hit.pos;
      this.lastImpact.delete(shooter);
    } else this.lastShot.set(shooter, ev);
  }

  private impact(shooter: string, pos: Vec3): void {
    const ev = this.lastShot.get(shooter);
    if (ev && this.time - ev.t < 0.05) {
      ev.to = copy(pos);
      this.lastShot.delete(shooter);
    } else this.lastImpact.set(shooter, { t: this.time, pos: copy(pos) });
  }

  private nearestSwat(pos: Vec3): string | null {
    let best: string | null = null;
    let bestD = 4;
    for (const p of this.poses()) {
      if (p.side !== 'swat') continue;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z) + Math.abs(p.y + 1.4 - pos.y);
      if (d < bestD) {
        bestD = d;
        best = p.id;
      }
    }
    return best;
  }

  private latest(id: string): ReplayPose | undefined {
    return this.poses().find((p) => p.id === id);
  }

  // ---------- 再生 ----------

  poseAt(t: number, out: ReplayPose[]): ReplayPose[] {
    const times = this.sampleTimes;
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid]! <= t) lo = mid;
      else hi = mid - 1;
    }
    const a = this.frames[lo];
    const b = this.frames[Math.min(lo + 1, this.frames.length - 1)];
    const span = (times[lo + 1] ?? t) - (times[lo] ?? 0);
    const k = span > 0 ? Math.max(0, Math.min(1, (t - times[lo]!) / span)) : 0;
    for (let i = 0; i < this.actors.length; i++) {
      const actor = this.actors[i]!;
      const p = (out[i] ??= { id: '', side: actor.side, label: '', x: 0, y: 0, z: 0, yawRad: 0, state: ReplayState.Gone });
      p.id = actor.id;
      p.side = actor.side;
      p.label = actor.label;
      p.isPlayer = actor.isPlayer;
      const o = i * STRIDE;
      if (!a || !b || o >= a.length) {
        p.state = ReplayState.Gone;
        continue;
      }
      // 階段の途中以外で一気に離れた移動（救出された人質など）は補間しない
      const jump = Math.hypot(b[o]! - a[o]!, b[o + 2]! - a[o + 2]!) > 3;
      const q = jump ? 0 : k;
      p.x = a[o]! + (b[o]! - a[o]!) * q;
      p.y = a[o + 1]! + (b[o + 1]! - a[o + 1]!) * q;
      p.z = a[o + 2]! + (b[o + 2]! - a[o + 2]!) * q;
      const turn = b[o + 3]! - a[o + 3]!;
      p.yawRad = a[o + 3]! + Math.atan2(Math.sin(turn), Math.cos(turn)) * q;
      p.state = a[o + 4]! as ReplayState;
    }
    out.length = this.actors.length;
    return out;
  }
}

function copy(p: Vec3): Vec3 {
  return { x: p.x, y: p.y, z: p.z };
}
