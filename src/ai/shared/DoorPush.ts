import { blockedAtFiltered, distToSegment, squadRoute, stairEntry, stairExit, type XZ } from './SquadRoute';
import type { HumanoidBody } from './HumanoidBody';
import type { Vec3 } from '../../core/types';
import type { Door } from '../../world/Door';
import type { StairMark } from '../../world/Walk';
import type { Collider } from '../../world/WorldBuilder';

const BODY_RADIUS = 0.3;
/** 開いた扉板は、この秒数進めなかったときだけ調べる（歩けている間は何も変えない） */
const BLOCK_CHECK_STALL_SEC = 0.5;
const BLOCK_CHECK_INTERVAL = 0.7;
/** 閉める扉が見つからないことが続くと、ここまで間隔を延ばす */
const BLOCK_CHECK_INTERVAL_MAX = 3;
/** この距離に開いた扉がなければ、経路を調べない */
const NEAR_DOOR_DIST = 8;
const PROGRESS_DIST = 0.25;
/** 扉に手をかけてから押し始めるまで */
const HAND_SEC = 0.5;
/** 立ち位置まで回り込む時間の上限と、着いてから閉め切るまでの上限 */
const APPROACH_TIMEOUT_SEC = 25;
const PUSH_TIMEOUT_SEC = 6;
const STAND_ARRIVE = 0.08;
const STAND_NEAR = 0.3;
/** 立ち位置が扉の通る範囲から離れているべき余裕（到着の誤差より大きく取る） */
const STAND_MARGIN = 0.1;
const SKIP_SEC = 4;
/** 体の中心から扉板まで手が届く距離 */
const REACH_MAX = 1.5;
const REACH_MIN = 0.33;
const STAND_GRID = 0.1;
const OTHER_SIDE_PENALTY = 6;
const STAND_ROUTE_TRIES = 24;
/** 経路を調べて駄目だった点の、この距離以内は調べ直さない */
const STAND_RETRY_SPACING = 0.4;

export type DoorPushStep = 'arrived' | 'moving' | 'blocked';

export interface DoorPushHost {
  readonly body: HumanoidBody;
  readonly colliders: readonly Collider[];
  readonly bounds: { width: number; depth: number };
  readonly stairs: readonly StairMark[];
  doors(): readonly Door[];
  /** これより開いていなければ、通りがかりに開けて通る扉（呼び出し側の移動と同じ角度） */
  readonly passableAngle: number;
  /** このフレームに経路を 1 回計算してよいか（同じ側で 1 フレーム 1 人） */
  claimPlan(): boolean;
  isTrapped(doorId: string): boolean;
  /** この行動中は、ふさいでいる扉を閉めてよいか */
  enabled(): boolean;
  /** 扉板の通る範囲に本人以外の誰かがいるか */
  someoneInSweep(door: Door): boolean;
  /** 他の人が使っていて、手を出してはいけない扉か */
  busy?(door: Door): boolean;
  /** 扉を閉める立ち位置まで歩く */
  walk(dest: Vec3, speed: number, dt: number, arriveDist: number): DoorPushStep;
  /** 扉の作業をやめた後、元の目的地への経路を引き直させる */
  resetWalk(): void;
}

/** 扉を調べる計算。経路を 1 回計算するごとに中断し、次のフレームで続ける。 */
type Planning = Generator<void, PushTask | null, void>;

interface PushTask {
  door: Door;
  stand: XZ;
  phase: 'approach' | 'reach' | 'closing';
  hand: number;
  age: number;
}

/**
 * 開いた扉板に通路をふさがれて進めないときは、扉板の通る範囲の外へ寄り、
 * 手をかけて閉めてから元の目的地へ向かう。敵の SWAT と味方の隊員で共通。
 */
export class DoorPusher {
  private task: PushTask | null = null;
  private planning: Planning | null = null;
  private still = 0;
  private checkCd = 0;
  private misses = 0;
  private lastX: number;
  private lastZ: number;
  private readonly skipped = new Map<Door, number>();

  constructor(private readonly host: DoorPushHost) {
    this.lastX = host.body.px;
    this.lastZ = host.body.pz;
  }

  /** 扉に手をかけている間（立ち止まっている）。 */
  get handling(): boolean {
    return this.task !== null && this.task.phase !== 'approach';
  }

  /** 目的地に着いた・移動をやめた（停滞の計測をやり直す）。 */
  arrived(): void {
    this.still = 0;
  }

  /**
   * 移動の 1 フレームを扉の作業に使ったらその結果、使わなければ null（呼び出し側が普通に歩く）。
   */
  step(dest: Vec3, speed: number, dt: number, canOpenDoors: boolean, arriveDist: number): DoorPushStep | null {
    this.checkCd -= dt;
    for (const [door, left] of this.skipped) {
      if (left - dt <= 0) this.skipped.delete(door);
      else this.skipped.set(door, left - dt);
    }
    if (this.task) return this.runTask(this.task, speed, dt);

    const body = this.host.body;
    if (Math.hypot(body.px - this.lastX, body.pz - this.lastZ) > PROGRESS_DIST) {
      this.lastX = body.px;
      this.lastZ = body.pz;
      this.still = 0;
      this.misses = 0;
      this.checkCd = Math.min(this.checkCd, BLOCK_CHECK_INTERVAL);
    } else {
      this.still += dt;
    }
    if (!this.planning && this.still >= BLOCK_CHECK_STALL_SEC && this.checkCd <= 0 && this.host.enabled() && this.openDoorNearby()) {
      this.planning = this.planPush(dest, canOpenDoors, arriveDist);
    }
    if (this.planning && this.host.enabled() && this.host.claimPlan()) {
      const next = this.planning.next();
      if (next.done) {
        this.planning = null;
        const task = next.value;
        this.task = task && this.closable(task.door) ? task : null;
        this.misses = this.task ? 0 : this.misses + 1;
        this.checkCd = Math.min(BLOCK_CHECK_INTERVAL_MAX, BLOCK_CHECK_INTERVAL * Math.max(1, this.misses));
        if (this.task) return 'moving';
      }
    }
    return null;
  }

  /** 作業を打ち切る（閉めかけの扉は止める）。 */
  abort(): void {
    // 閉まり切る直前は止めない（0 度より少し開いて残ると、次に同じ側へ開いてまたふさぐ）
    if (this.task?.phase === 'closing' && this.task.door.angle >= 1) this.task.door.halt();
    this.task = null;
    this.planning = null;
    this.misses = 0;
  }

  private finishTask(skip: boolean): DoorPushStep {
    const task = this.task!;
    if (skip) this.skipped.set(task.door, SKIP_SEC);
    this.abort();
    this.still = 0;
    this.host.resetWalk();
    return 'moving';
  }

  private runTask(task: PushTask, speed: number, dt: number): DoorPushStep {
    const body = this.host.body;
    const door = task.door;
    task.age += dt;
    if (door.angle < 1) return this.finishTask(false);
    if (task.phase !== 'closing' && this.host.busy?.(door)) return this.finishTask(true);
    if (door.locked || task.age > (task.phase === 'approach' ? APPROACH_TIMEOUT_SEC : PUSH_TIMEOUT_SEC)) return this.finishTask(true);

    if (task.phase === 'approach') {
      const res = this.host.walk({ x: task.stand.x, y: door.sillY, z: task.stand.z }, speed, dt, STAND_ARRIVE);
      // 経路の格子の都合で立ち位置の手前で止まることがある。扉の通る範囲の外なら、そこから手をかける
      const near =
        Math.hypot(body.px - task.stand.x, body.pz - task.stand.z) <= STAND_NEAR &&
        !door.closingSweepsCircle(body.px, body.pz, BODY_RADIUS - 0.02);
      if (res === 'blocked' && !near) return this.finishTask(true);
      if (res === 'arrived' || (res === 'blocked' && near)) {
        task.phase = 'reach';
        task.age = 0;
      }
      return 'moving';
    }

    const hand = nearestPanelPoint(door, body.px, body.pz);
    body.faceToward(hand.x, hand.z, Math.PI * 3 * dt);
    const inWay = door.closingSweepsCircle(body.px, body.pz, BODY_RADIUS - 0.02) || this.host.someoneInSweep(door);

    if (task.phase === 'reach') {
      task.hand = inWay ? 0 : task.hand + dt;
      if (task.hand >= HAND_SEC) {
        if (!door.command(0, false, body.px, body.pz)) return this.finishTask(true);
        task.phase = 'closing';
      }
      return 'moving';
    }

    if (inWay) {
      door.halt();
      task.phase = 'reach';
      task.hand = 0;
    } else if (!door.isMoving) {
      // 挟み込み停止（プレイヤー）
      return this.finishTask(true);
    }
    return 'moving';
  }

  private closable(d: Door): boolean {
    return (
      d.angle > 5 &&
      !d.locked &&
      !d.isMoving &&
      Math.abs(d.sillY - this.host.body.footY) <= 0.65 &&
      !this.skipped.has(d) &&
      !this.host.isTrapped(d.id) &&
      !this.host.busy?.(d)
    );
  }

  private openDoorNearby(): boolean {
    const { px, pz } = this.host.body;
    return this.host.doors().some((d) => Math.hypot(d.centerX - px, d.centerZ - pz) <= NEAR_DOOR_DIST && this.closable(d));
  }

  private passableClosed(canOpenDoors: boolean): Set<Collider> {
    const set = new Set<Collider>();
    if (!canOpenDoors) return set;
    for (const d of this.host.doors()) {
      if (d.locked || d.angle >= this.host.passableAngle || this.host.isTrapped(d.id)) continue;
      for (const c of d.colliders) set.add(c);
    }
    return set;
  }

  private route(to: XZ, passable: ReadonlySet<Collider>): XZ[] {
    const body = this.host.body;
    return squadRoute({ x: body.px, z: body.pz }, to, body.footY, this.host.colliders, this.host.bounds, BODY_RADIUS, passable, {
      solidStairs: true,
    });
  }

  /** 同じ階なら目的地そのもの、別の階なら今の階の階段の乗り口。 */
  private localGoals(dest: Vec3): XZ[] {
    const fy = this.host.body.footY;
    if (Math.abs(dest.y - fy) <= 0.75) return [{ x: dest.x, z: dest.z }];
    const up = dest.y > fy;
    const out: XZ[] = [];
    for (const s of this.host.stairs) {
      if (Math.abs((up ? s.baseY : s.topY) - fy) <= 0.55) out.push(stairEntry(s, up));
      else if (Math.abs((up ? s.topY : s.baseY) - fy) <= 0.55) out.push(stairExit(s, up));
    }
    return out;
  }

  private *planPush(dest: Vec3, canOpenDoors: boolean, arriveDist: number): Planning {
    const open = this.host.doors().filter((d) => this.closable(d));
    if (open.length === 0) return null;

    const closed = this.passableClosed(canOpenDoors);
    const through = new Set<Collider>(closed);
    for (const d of open) for (const c of d.colliders) through.add(c);
    const arrive = arriveDist + 0.15;
    const reaches = (path: XZ[], goal: XZ): boolean => {
      const end = path[path.length - 1] ?? { x: this.host.body.px, z: this.host.body.pz };
      return Math.hypot(end.x - goal.x, end.z - goal.z) <= arrive;
    };

    for (const goal of this.localGoals(dest)) {
      const direct = this.route(goal, closed);
      yield;
      if (reaches(direct, goal)) continue;
      const ghost = this.route(goal, through);
      yield;
      if (!reaches(ghost, goal)) continue;
      const path = [{ x: this.host.body.px, z: this.host.body.pz }, ...ghost];
      for (const door of doorsAlong(path, open)) {
        const stand = yield* this.findStand(door, closed, goesThrough(path, door));
        if (stand) return { door, stand, phase: 'approach', hand: 0, age: 0 };
      }
    }
    return null;
  }

  /**
   * 扉板の通る範囲の外で、手が届き、今いる場所から歩いて行ける立ち位置。
   * through = 経路がこの開口を通り抜ける。手前で閉めると通るときにまた開けるので、抜けた先で閉める。
   */
  private *findStand(door: Door, closed: ReadonlySet<Collider>, through: boolean): Generator<void, XZ | null, void> {
    const body = this.host.body;
    const fy = body.footY;
    const colliders = this.host.colliders;
    const solid = new Set<Collider>();
    for (const d of this.host.doors()) for (const c of d.colliders) solid.add(c);

    // 甲板のような狭い場所では立てる帯がわずかなので、扉板のまわりを格子で調べる
    const boxes = door.colliders.map((c) => c.aabb);
    const minX = Math.min(...boxes.map((a) => a.min.x)) - REACH_MAX;
    const maxX = Math.max(...boxes.map((a) => a.max.x)) + REACH_MAX;
    const minZ = Math.min(...boxes.map((a) => a.min.z)) - REACH_MAX;
    const maxZ = Math.max(...boxes.map((a) => a.max.z)) + REACH_MAX;
    // 通り抜けないのに開口の向こう側から閉めると、出てくるときに同じ扉をまた開けるので、今いる側を優先する
    const sideOf = (x: number, z: number): boolean => (x - door.centerX) * door.normalX + (z - door.centerZ) * door.normalZ >= 0;
    const mySide = sideOf(body.px, body.pz);
    const candidates: { p: XZ; d: number }[] = [];
    for (let x = minX; x <= maxX; x += STAND_GRID) {
      for (let z = minZ; z <= maxZ; z += STAND_GRID) {
        candidates.push({ p: { x, z }, d: Math.hypot(x - body.px, z - body.pz) + ((sideOf(x, z) === mySide) === through ? OTHER_SIDE_PENALTY : 0) });
      }
    }
    candidates.sort((a, b) => a.d - b.d);

    let tries = 0;
    const tried: XZ[] = [];
    for (const { p } of candidates) {
      if (tried.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < STAND_RETRY_SPACING)) continue;
      const hand = nearestPanelPoint(door, p.x, p.z);
      const gap = Math.hypot(hand.x - p.x, hand.z - p.z);
      if (gap < REACH_MIN || gap > REACH_MAX) continue;
      if (blockedAtFiltered(colliders, p.x, p.z, BODY_RADIUS, fy)) continue;
      if (door.closingSweepsCircle(p.x, p.z, BODY_RADIUS + STAND_MARGIN)) continue;
      // 壁越しには手をかけない
      if (wallBetween(colliders, p, hand, fy, solid)) continue;
      tried.push(p);
      const path = this.route(p, closed);
      yield;
      const end = path[path.length - 1] ?? { x: body.px, z: body.pz };
      if (Math.hypot(end.x - p.x, end.z - p.z) <= 0.12) return p;
      if (++tries >= STAND_ROUTE_TRIES) break;
    }
    return null;
  }
}

/** 扉板の上で (x,z) にいちばん近い点。 */
function nearestPanelPoint(door: Door, x: number, z: number): XZ {
  let best: XZ = { x: door.centerX, z: door.centerZ };
  let bestD = Infinity;
  for (const c of door.colliders) {
    const a = c.aabb;
    const px = Math.max(a.min.x, Math.min(x, a.max.x));
    const pz = Math.max(a.min.z, Math.min(z, a.max.z));
    const d = Math.hypot(px - x, pz - z);
    if (d < bestD) {
      bestD = d;
      best = { x: px, z: pz };
    }
  }
  return best;
}

/** 経路が閉じた扉の位置（開口）を横切るか。 */
function goesThrough(path: readonly XZ[], door: Door): boolean {
  const half = door.width / 2;
  const local = (p: XZ): { along: number; off: number } => ({
    along: (p.x - door.centerX) * door.axisX + (p.z - door.centerZ) * door.axisZ,
    off: (p.x - door.centerX) * door.normalX + (p.z - door.centerZ) * door.normalZ,
  });
  for (let i = 0; i + 1 < path.length; i++) {
    const a = local(path[i]!);
    const b = local(path[i + 1]!);
    if (a.off >= 0 === b.off >= 0) continue;
    const t = a.off / (a.off - b.off);
    if (Math.abs(a.along + (b.along - a.along) * t) <= half) return true;
  }
  return false;
}

/** 経路が扉板を横切る順に、ふさいでいる扉を返す。 */
function doorsAlong(path: readonly XZ[], open: readonly Door[]): Door[] {
  const hits: Door[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    for (const door of open) {
      if (hits.includes(door)) continue;
      const blocks = door.colliders.some((c) => {
        const box = c.aabb;
        return distToSegment((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2, a, b) < BODY_RADIUS + 0.04;
      });
      if (blocks) hits.push(door);
    }
  }
  return hits;
}

function wallBetween(colliders: readonly Collider[], a: XZ, b: XZ, feetY: number, doors: ReadonlySet<Collider>): boolean {
  for (let i = 1; i < 6; i++) {
    const t = i / 6;
    if (blockedAtFiltered(colliders, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, 0.03, feetY, doors)) return true;
  }
  return false;
}
