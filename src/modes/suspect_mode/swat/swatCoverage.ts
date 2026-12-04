import * as THREE from 'three';
import { t, tRoomName } from '../../../core/i18n';
import { RESCAN, pickRadio, roomClearLine } from './EnemySwatRadio';
import type { RoomDef, Vec3 } from '../../../core/types';
import { blockedAtFiltered, segmentHitsAABB } from '../../../ai/shared/SquadRoute';
import type { FriendlyPos } from './EnemySwatEntry';
import type { EntryPortal } from './EnemySwatTactics';
import { hasLineOfSight } from '../../../weapons/Flashbang';
import type { Door } from '../../../world/Door';
import type { AABB } from '../../../world/WorldBuilder';
import type { SwatHunter } from './SwatHunter';
import type { SwatIntel } from './swatIntel';
import type { RoutePlan } from './swatRoutePlanner';
import {
  COVER_CELL,
  COVER_FOV_DEG,
  COVER_NEAR,
  COVER_RANGE,
  COVER_TICK,
  DEG2RAD,
  ENTRY_LOOK_HALF_DEG,
  ENTRY_LOOK_RANGE,
  HOSTAGE_COVER_DEG,
  STALL_BUSY_CAP_SEC,
  STALL_LEVEL_SEC,
  type CoverCell,
  type SwatTeamDeps,
} from './swatTypes';

export interface SwatCoverageHost {
  readonly d: SwatTeamDeps;
  readonly rooms: readonly RoomDef[];
  readonly hunters: readonly SwatHunter[];
  readonly radioCd: number;
  readonly lastSightingAge: number;
  portals(): EntryPortal[];
  doorById(id: string): Door | null;
  planRoute(from: Vec3, goal: Vec3, skip?: ReadonlySet<string>): RoutePlan;
  radio(h: SwatHunter | undefined, text: string, voice: string, force?: boolean): void;
  readonly intel: SwatIntel;
}

export class SwatCoverage {
  private readonly cleared = new Set<string>();
  private readonly sweptRooms = new Set<string>();
  private readonly pendingHunt = new Set<SwatHunter>();
  private cells: CoverCell[] | null = null;
  private readonly cellsByRoom = new Map<string, CoverCell[]>();
  private readonly cellsByZone = new Map<string, CoverCell[]>();
  private readonly touchedRooms = new Set<string>();
  private readonly takenScratch: CoverCell[] = [];
  private readonly otherPosPool: FriendlyPos[] = [];
  private readonly otherPosOut: FriendlyPos[] = [];
  private readonly aabbScratch: AABB = { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  private readonly eyeTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly cellPtTmp: Vec3 = { x: 0, y: 0, z: 0 };
  private scanBudget = 2;
  private scanCursor = 0;
  private rescanCd = 0;
  private readonly ray = new THREE.Ray();
  private readonly box = new THREE.Box3();
  private readonly hit = new THREE.Vector3();

  constructor(private readonly host: SwatCoverageHost) {}

  tickTimers(dt: number): void {
    this.rescanCd = Math.max(0, this.rescanCd - dt);
  }

  private stallSig = -1;
  private stallSec = 0;

  tickCoverage(dt: number, started: boolean): void {
    if (!started) return;
    this.watchStall(dt);
    const hunters = this.host.hunters;
    const n = hunters.length;
    if (n === 0) return;
    this.scanBudget = Math.min(n, this.scanBudget + (dt * n) / COVER_TICK);
    const toVisit = Math.min(n, Math.floor(this.scanBudget));
    if (toVisit <= 0) return;
    let scanned = 0;
    let visited = 0;
    while (visited < toVisit && scanned < 2) {
      if (this.scanCursor >= n) this.scanCursor = 0;
      const h = hunters[this.scanCursor++]!;
      visited++;
      if (h.alive && h.state !== 'staging' && h.blindLeft <= 0) {
        this.scanCoverage(h);
        scanned++;
      }
    }
    this.scanBudget -= visited;
  }

  progress(): { seen: number; cleared: number; total: number; rooms: number } {
    const cells = this.coverCells();
    let seen = 0;
    for (let i = 0; i < cells.length; i++) if (cells[i]!.seen) seen++;
    return { seen, cleared: this.cleared.size, total: cells.length, rooms: this.sweptRooms.size };
  }

  flushPendingHunt(): void {
    for (const h of this.pendingHunt) {
      if (h.alive && h.state === 'sweep' && h.huntTarget) h.setState('hunt');
    }
    this.pendingHunt.clear();
  }

  coverCells(): CoverCell[] {
    if (this.cells) return this.cells;
    const out: CoverCell[] = [];
    this.cellsByRoom.clear();
    this.cellsByZone.clear();
    for (const r of this.host.rooms) {
      const fy = r.floorY ?? 0;
      const nx = Math.max(1, Math.round((r.width - 0.8) / COVER_CELL));
      const nz = Math.max(1, Math.round((r.depth - 0.8) / COVER_CELL));
      let roomBucket = this.cellsByRoom.get(r.id);
      if (!roomBucket) {
        roomBucket = [];
        this.cellsByRoom.set(r.id, roomBucket);
      }
      let roomZoneBucket = this.cellsByZone.get(r.id);
      if (!roomZoneBucket) {
        roomZoneBucket = [];
        this.cellsByZone.set(r.id, roomZoneBucket);
      }
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          const x = r.x - r.width / 2 + 0.4 + ((i + 0.5) * (r.width - 0.8)) / nx;
          const z = r.z - r.depth / 2 + 0.4 + ((j + 0.5) * (r.depth - 0.8)) / nz;
          if (blockedAtFiltered(this.host.d.colliders, x, z, 0.3, fy)) continue;
          const zone = this.indoorRoomAt(x, z, fy)?.id ?? r.id;
          const cell: CoverCell = { x, y: fy, z, room: r.id, seen: false, bad: false, zone };
          out.push(cell);
          roomBucket.push(cell);
          roomZoneBucket.push(cell);
          if (zone !== r.id) {
            let zb = this.cellsByZone.get(zone);
            if (!zb) {
              zb = [];
              this.cellsByZone.set(zone, zb);
            }
            zb.push(cell);
          }
        }
      }
    }
    this.cells = out;
    return out;
  }

  scanCoverage(h: SwatHunter): void {
    const here = this.indoorRoomAt(h.body.px, h.body.pz, h.body.footY);
    let nearSillRoom: string | null = null;
    if (!here && h.state !== 'stack') {
      for (const p of this.host.portals()) {
        if (Math.abs(p.sillY - h.body.footY) > 0.75) continue;
        const door = this.host.doorById(p.id);
        const cx = door ? door.centerX : (p.outside.x + p.inside.x) / 2;
        const cz = door ? door.centerZ : (p.outside.z + p.inside.z) / 2;
        if (Math.hypot(h.body.px - cx, h.body.pz - cz) <= 0.6) {
          nearSillRoom = this.indoorRoomAt(p.inside.x, p.inside.z, p.sillY)?.id ?? null;
          break;
        }
      }
    }
    const allowedRoom = here?.id ?? nearSillRoom;
    if (!allowedRoom) return;

    this.coverCells();
    const roomCells = this.cellsByZone.get(allowedRoom);
    if (!roomCells || roomCells.length === 0) return;

    const eye = this.eyeTmp;
    eye.x = h.body.px;
    eye.y = h.body.footY + 1.5;
    eye.z = h.body.pz;
    const fx = -Math.sin(h.body.yawRad);
    const fz = -Math.cos(h.body.yawRad);
    const cosHalf = Math.cos((COVER_FOV_DEG / 2) * DEG2RAD);
    this.touchedRooms.clear();
    const cellPt = this.cellPtTmp;
    for (let i = 0; i < roomCells.length; i++) {
      const c = roomCells[i]!;
      if (c.seen || Math.abs(c.y - h.body.footY) > 0.9) continue;
      const dx = c.x - eye.x;
      const dz = c.z - eye.z;
      const d = Math.hypot(dx, dz);
      if (d > COVER_RANGE) continue;
      if (d > COVER_NEAR && (dx * fx + dz * fz) / d < cosHalf) continue;
      if (d > 0.6) {
        cellPt.x = c.x;
        cellPt.y = c.y + 1.0;
        cellPt.z = c.z;
        if (!hasLineOfSight(this.host.d.colliders, eye, cellPt)) continue;
      }
      c.seen = true;
      this.touchedRooms.add(c.room);
    }
    for (const id of this.touchedRooms) this.checkRoomClear(id, h);
  }

  markEntryLookSector(h: SwatHunter, look: Vec3): void {
    const here = this.indoorRoomAt(h.body.px, h.body.pz, h.body.footY);
    if (!here) return;
    this.coverCells();
    const roomCells = this.cellsByZone.get(here.id);
    if (!roomCells || roomCells.length === 0) return;

    const eye = this.eyeTmp;
    eye.x = h.body.px;
    eye.y = h.body.footY + 1.5;
    eye.z = h.body.pz;
    const lx = look.x - eye.x;
    const lz = look.z - eye.z;
    const ll = Math.hypot(lx, lz);
    if (ll < 1e-4) return;
    const fx = lx / ll;
    const fz = lz / ll;
    const cosHalf = Math.cos(ENTRY_LOOK_HALF_DEG * DEG2RAD);
    this.touchedRooms.clear();
    const cellPt = this.cellPtTmp;
    for (let i = 0; i < roomCells.length; i++) {
      const c = roomCells[i]!;
      if (c.seen || Math.abs(c.y - h.body.footY) > 0.9) continue;
      const dx = c.x - eye.x;
      const dz = c.z - eye.z;
      const d = Math.hypot(dx, dz);
      if (d > ENTRY_LOOK_RANGE) continue;
      if (d > 0.6 && (dx * fx + dz * fz) / d < cosHalf) continue;
      if (d > 0.6) {
        cellPt.x = c.x;
        cellPt.y = c.y + 1.0;
        cellPt.z = c.z;
        if (!hasLineOfSight(this.host.d.colliders, eye, cellPt)) continue;
      }
      c.seen = true;
      this.touchedRooms.add(c.room);
    }
    for (const id of this.touchedRooms) this.checkRoomClear(id, h);
  }

  checkRoomClear(roomId: string, by?: SwatHunter): void {
    if (this.cleared.has(roomId)) return;
    this.coverCells();
    const mine = this.cellsByRoom.get(roomId);
    if (!mine) return;
    for (let i = 0; i < mine.length; i++) {
      const c = mine[i]!;
      if (!c.seen && !c.bad) return;
    }
    const r = this.host.rooms.find((x) => x.id === roomId);
    if (r) this.markCleared(r, by);
  }

  markSeenAround(x: number, z: number, y: number, radius: number): void {
    for (const c of this.coverCells()) {
      if (Math.abs(c.y - y) < 0.9 && Math.hypot(c.x - x, c.z - z) <= radius) c.seen = true;
    }
  }

  markBad(c: CoverCell, by?: SwatHunter): void {
    if (c.bad) return;
    c.bad = true;
    this.checkRoomClear(c.room, by);
  }

  pickCell(h: SwatHunter): CoverCell | null {
    let cell = this.nearestCell(h);
    if (cell) return cell;
    const allCells = this.coverCells();
    for (let i = 0; i < allCells.length; i++) {
      const c = allCells[i]!;
      c.seen = false;
      c.bad = false;
      c.pursued = 0;
      c.pursuedAt = undefined;
    }
    this.cleared.clear();
    const guess = this.rescanCd <= 0 ? this.intelGuess(h) : null;
    if (guess) {
      this.rescanCd = 30;
      const [scanJa, scanEn] = pickRadio(RESCAN);
      this.host.radio(h, scanJa, scanEn, true);
      for (const x of this.host.hunters) {
        if (
          !x.alive ||
          x.state === 'engage' ||
          x.state === 'rush' ||
          x.state === 'breach' ||
          x.state === 'pie' ||
          x.state === 'entry' ||
          x.state === 'stack' ||
          x.state === 'disarm' ||
          x.state === 'restrain' ||
          x.state === 'staging' ||
          (x.leader && x.leader.alive)
        ) continue;
        x.huntTarget = { ...guess };
        if (x !== h) x.setState('hunt');
      }
      if (!h.leader || !h.leader.alive) {
        h.huntTarget = { ...guess };
        this.pendingHunt.add(h);
      }
    }
    cell = this.nearestCell(h);
    return cell;
  }

  nextClearCell(h: SwatHunter): CoverCell | null {
    if (!this.unclearedIndoorRoom(h)) return null;
    return this.nearestCell(h);
  }

  private bordersSeen(c: CoverCell): boolean {
    const pool = this.cellsByRoom.get(c.room) ?? [];
    for (let i = 0; i < pool.length; i++) {
      const o = pool[i]!;
      if (o.seen && Math.hypot(o.x - c.x, o.z - c.z) < 3.5) return true;
    }
    for (const o of this.coverCells()) {
      if (o.seen && o.room !== c.room && Math.abs(o.y - c.y) < 0.9 && Math.hypot(o.x - c.x, o.z - c.z) < 3.5) return true;
    }
    return false;
  }

  private pursuitSec = 0;

  private watchPursuit(dt: number): void {
    if (this.cleared.size < this.host.rooms.length) {
      this.pursuitSec = 0;
      return;
    }
    const hs = this.host.hunters;
    let busy = false;
    for (const x of hs) {
      if (x.alive && (x.state === 'engage' || x.state === 'rush' || x.state === 'challenge')) busy = true;
    }
    if (busy || this.host.lastSightingAge < 20) {
      this.pursuitSec = 0;
      return;
    }
    this.pursuitSec += dt;
    if (this.pursuitSec < 4) return;
    this.pursuitSec = -16;
    for (const x of hs) {
      if (!x.alive || x.state !== 'sweep' || x.leader) continue;
      const guess = this.intelGuess(x);
      if (!guess) continue;
      x.huntTarget = guess;
      x.setState('hunt');
    }
  }

  private stallLevel = 0;

  private watchStall(dt: number): void {
    this.watchPursuit(dt);
    const cells = this.coverCells();
    let seen = 0;
    for (let i = 0; i < cells.length; i++) if (cells[i]!.seen) seen++;
    let unlocked = 0;
    for (const door of this.host.d.doors.doors) if (!door.locked) unlocked++;
    const sig = seen + this.cleared.size * 1000 + unlocked * 100000;
    if (sig !== this.stallSig) {
      this.stallSig = sig;
      this.stallSec = 0;
      this.stallLevel = 0;
      return;
    }
    for (const x of this.host.hunters) {
      if (!x.alive) continue;
      if (
        x.state === 'challenge' ||
        x.state === 'engage' ||
        x.state === 'rush' ||
        x.state === 'breach' ||
        x.state === 'disarm' ||
        x.state === 'restrain' ||
        x.state === 'stack' ||
        x.state === 'pie' ||
        x.state === 'entry'
      ) {
        this.stallSec = Math.min(this.stallSec, STALL_BUSY_CAP_SEC);
        return;
      }
    }
    this.stallSec += dt;
    const next = STALL_LEVEL_SEC[Math.min(this.stallLevel, STALL_LEVEL_SEC.length - 1)]!;
    if (this.stallSec < next) return;
    this.stallLevel = Math.min(this.stallLevel + 1, STALL_LEVEL_SEC.length);
    if (this.stallLevel >= STALL_LEVEL_SEC.length) this.stallSec = STALL_LEVEL_SEC[STALL_LEVEL_SEC.length - 2]!;
    this.escalateStall(this.stallLevel);
  }

  escalateStall(level: number): void {
    const hs = this.host.hunters.filter((x) => x.alive && x.state !== 'staging');
    const free = hs.filter((x) => !x.leader && (x.state === 'sweep' || x.state === 'hunt'));
    if (free.length === 0) return;
    const cells = this.coverCells();
    if (level === 1) {
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i]!;
        c.bad = false;
        c.pursued = 0;
        c.pursuedAt = undefined;
      }
      for (const x of hs) x.resetPlanning();
      return;
    }
    if (level === 2) {
      const pool = cells.filter((c) => !c.seen);
      for (const x of free) {
        const here = { x: x.body.px, y: x.body.footY, z: x.body.pz };
        const ranked = pool
          .map((c) => ({ c, d: Math.hypot(c.x - here.x, c.z - here.z) + Math.abs(c.y - here.y) * 6 }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 8);
        for (const { c } of ranked) {
          const plan = this.host.planRoute(here, { x: c.x, y: c.y, z: c.z });
          if (plan.reachable) {
            x.goalCell = c;
            x.goalTime = 0;
            break;
          }
          if (plan.door && x.tryBeginBreach({ x: c.x, y: c.y, z: c.z }, plan.door.id)) return;
        }
      }
      return;
    }
    if (level === 3) {
      const guess = this.intelGuess(free[0]!);
      if (!guess) return;
      const [scanJa, scanEn] = pickRadio(RESCAN);
      this.host.radio(free[0], scanJa, scanEn, true);
      for (const x of free) {
        x.resetPlanning();
        x.huntTarget = { ...guess };
        x.setState('hunt');
      }
      return;
    }
    for (const x of free) {
      const guess = this.intelGuess(x);
      if (!guess) continue;
      x.resetPlanning();
      x.huntTarget = guess;
      x.huntingFlank = false;
      x.setState('hunt');
    }
  }

  nearestCell(h: SwatHunter): CoverCell | null {
    const confine = this.unclearedIndoorRoom(h)?.id ?? null;
    this.coverCells();
    const pool = confine ? (this.cellsByRoom.get(confine) ?? []) : this.coverCells();
    const taken = this.takenScratch;
    taken.length = 0;
    for (const x of this.host.hunters) if (x !== h && x.alive && x.goalCell) taken.push(x.goalCell);
    let best: CoverCell | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i]!;
      if (c.seen || c.bad) continue;
      let score = Math.hypot(c.x - h.body.px, c.z - h.body.pz) + Math.abs(c.y - h.body.footY) * 6;
      if (h.goalRoom === c.room) score -= 3;
      if (this.bordersSeen(c)) score -= 5;
      for (let j = 0; j < taken.length; j++) {
        const tCell = taken[j]!;
        if (Math.hypot(tCell.x - c.x, tCell.z - c.z) < 4 && Math.abs(tCell.y - c.y) < 0.9) score += 20;
      }
      score += Math.random() * 1.2;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best) h.goalRoom = best.room;
    return best;
  }

  intelGuess(h: SwatHunter): Vec3 | null {
    const est = this.host.intel.estimate();
    if (est) return { ...est.pos };
    let best: RoomDef | null = null;
    let bestD = Infinity;
    for (const r of this.host.rooms) {
      if (this.sweptRooms.has(r.id) || this.cleared.has(r.id)) continue;
      const d = Math.hypot(r.x - h.body.px, r.z - h.body.pz) + Math.abs((r.floorY ?? 0) - h.body.footY) * 6;
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best ? { x: best.x, y: best.floorY ?? 0, z: best.z } : null;
  }

  markCleared(r: RoomDef, by?: SwatHunter): void {
    this.sweptRooms.add(r.id);
    this.host.intel.reportEmpty(r.id);
    if (this.cleared.has(r.id)) return;
    this.cleared.add(r.id);
    if (this.host.radioCd <= 0 && Math.random() < 0.45) {
      const [clearJa, clearEn] = roomClearLine(r.name, false);
      this.host.radio(by, clearJa, clearEn);
    }
  }

  markRoomAt(x: number, z: number, y: number): void {
    this.markSeenAround(x, z, y, 2.5);
  }

  roomAt(x: number, z: number, y: number): RoomDef | null {
    return (
      this.host.rooms.find(
        (r) => Math.abs((r.floorY ?? 0) - y) < 0.75 && Math.abs(x - r.x) <= r.width / 2 && Math.abs(z - r.z) <= r.depth / 2,
      ) ?? null
    );
  }

  indoorRoomAt(x: number, z: number, y: number): RoomDef | null {
    let best: RoomDef | null = null;
    let bestArea = Infinity;
    for (const r of this.host.rooms) {
      if (r.outdoor) continue;
      if (Math.abs((r.floorY ?? 0) - y) > 0.75) continue;
      if (Math.abs(x - r.x) > r.width / 2 || Math.abs(z - r.z) > r.depth / 2) continue;
      const area = r.width * r.depth;
      if (area < bestArea) {
        bestArea = area;
        best = r;
      }
    }
    return best;
  }

  unclearedIndoorRoom(h: SwatHunter): RoomDef | null {
    const room = this.indoorRoomAt(h.body.px, h.body.pz, h.body.footY);
    if (!room || this.cleared.has(room.id) || this.sweptRooms.has(room.id)) return null;
    this.coverCells();
    const cells = this.cellsByRoom.get(room.id);
    if (!cells || cells.length === 0) return null;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (!c.seen && !c.bad) return room;
    }
    return null;
  }

  sameIndoorRoom(x: number, z: number, y: number, goal: Vec3): boolean {
    const here = this.indoorRoomAt(x, z, y);
    if (!here) return false;
    return this.indoorRoomAt(goal.x, goal.z, goal.y)?.id === here.id;
  }

  roomName(pos: Vec3): string {
    const r = this.roomAt(pos.x, pos.z, pos.y);
    return r ? tRoomName(r.name) : t('前方', 'ahead');
  }

  hostageShieldUp(): boolean {
    return this.playerHoldsHostage() && (this.host.d.shieldActive?.() ?? true);
  }

  playerHoldsHostage(): boolean {
    for (const c of this.host.d.civilians()) if (c.alive && c.shieldedBy === 'player') return true;
    return false;
  }

  coveredByHostage(x: number, z: number): boolean {
    let holding = false;
    for (const c of this.host.d.civilians()) {
      if (c.alive && c.shieldedBy === 'player') {
        holding = true;
        break;
      }
    }
    if (!holding) return false;
    if (this.host.d.shieldActive && !this.host.d.shieldActive()) return false;
    const p = this.host.d.player.position;
    const yaw = this.host.d.player.yawRad;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const tx = x - p.x;
    const tz = z - p.z;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-3) return true;
    return (fx * tx + fz * tz) / tl >= Math.cos(HOSTAGE_COVER_DEG * DEG2RAD);
  }

  civilianInLine(from: Vec3, to: Vec3): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-3) return false;
    this.ray.origin.set(from.x, from.y, from.z);
    this.ray.direction.set(dx / len, dy / len, dz / len);
    for (const c of this.host.d.civilians()) {
      if (!c.alive) continue;
      const a = c.body.getAABB(this.aabbScratch);
      this.box.min.set(a.min.x - 0.05, a.min.y, a.min.z - 0.05);
      this.box.max.set(a.max.x + 0.05, a.max.y, a.max.z + 0.05);
      if (this.ray.intersectBox(this.box, this.hit) && this.hit.distanceTo(this.ray.origin) < len - 0.2) return true;
    }
    return false;
  }

  friendlyInLine(shooter: SwatHunter, from: Vec3, to: Vec3): boolean {
    for (const other of this.host.hunters) {
      if (other === shooter || !other.alive) continue;
      if (segmentHitsAABB(other.body.getAABB(this.aabbScratch), from, to)) return true;
    }
    return false;
  }

  otherHunterPositions(exclude: SwatHunter): FriendlyPos[] {
    let count = 0;
    for (let i = 0; i < this.host.hunters.length; i++) {
      const other = this.host.hunters[i]!;
      if (other === exclude || !other.alive) continue;
      let slot = this.otherPosPool[count];
      if (!slot) {
        slot = { x: 0, y: 0, z: 0 };
        this.otherPosPool.push(slot);
      }
      slot.x = other.body.px;
      slot.y = other.body.footY;
      slot.z = other.body.pz;
      this.otherPosOut[count++] = slot;
    }
    this.otherPosOut.length = count;
    return this.otherPosOut;
  }
}
