import type { RoomDef, Vec3 } from '../../../core/types';
import { ASSAULT_GO, BREACH_COUNTDOWN, STACK_FRONT, STACK_SPLIT, cellSetLine, pickRadio } from './EnemySwatRadio';
import { blockedAtFiltered, pathSegmentClear, reachableRouteLength } from '../../../ai/shared/SquadRoute';
import {
  computeEntryOrder,
  cqbPortalFromStackSlotPortal,
  cqbRoomFromRoomDef,
  layoutStackSlots,
  planEntry,
  type EntryMode,
} from './EnemySwatEntry';
import {
  assignCellPortals,
  buildStackSlotPortal,
  entryRouteDest,
  filterReachableExteriorEntries,
  isIndoorPoint,
  listExteriorEntries,
  type EntryPortal,
  type EntryReach,
  type EntryRoute,
} from './EnemySwatTactics';
import type { Door } from '../../../world/Door';
import type { Collider } from '../../../world/WorldBuilder';
import { assignSwatStackSlots, describePortalDirection } from './swatHelpers';
import type { SwatHunter } from './SwatHunter';
import type { EntryUtility } from './swatIntel';
import {
  ENTRY_COUNTDOWN_SEC,
  ENTRY_DOOR_OPEN_WAIT,
  ENTRY_WALK_RADIUS,
  PIE_TIMEOUT_SEC,
  RADIO_STAGGER_SEC,
  ROUTE_CACHE_MAX,
  ROUTE_CACHE_TTL,
  STACK_OFFSET,
  STACK_PERSONAL_SPACE,
  STACK_TIMEOUT_SEC,
  type BreachIntel,
  type EntryGroup,
  type SwatTeamDeps,
} from './swatTypes';

const ENTRY_FLASH_HOLD_SEC = 1.7;
const ENTRY_GAS_HOLD_SEC = 2.5;

export interface SwatEntryHost {
  readonly d: SwatTeamDeps;
  readonly rooms: readonly RoomDef[];
  readonly hunters: readonly SwatHunter[];
  readonly currentPressure: number;
  readonly mediaScrutiny?: boolean;
  readonly radioSpeakGap: number;
  readonly radioQueueLength: number;
  readonly breachIntel: BreachIntel | null;
  doorById(id: string): Door | null;
  indoorRoomAt(x: number, z: number, y: number): RoomDef | null;
  isDoorBeingBreached(doorId: string, exclude?: SwatHunter): boolean;
  radio(h: SwatHunter | undefined, text: string, voice: string, force?: boolean): void;
  queueRadio(h: SwatHunter | undefined, text: string, voice: string): void;
  trimRadioQueueToOne(): void;
  readonly mirrorSec: number;
  wantsMirror(h: SwatHunter, door: Door): boolean;
  announceMirror(h: SwatHunter): void;
  resolveMirror(h: SwatHunter, door: Door): void;
  throwEntryUtility(by: SwatHunter, target: Vec3, fuse: number, opts?: { suppressFlash?: boolean }): EntryUtility;
}

export interface PredictedSwatEntry {
  /** 外周ドア ID（Door.id） */
  doorId: string;
  /** ドア中心座標（ミニマップ・ウェイポイント表示用。ドア未検出時は outside） */
  doorX: number;
  doorZ: number;
  /** 屋外側スタック基準座標 */
  outside: Vec3;
  /** 屋内側進入座標 */
  inside: Vec3;
  /** 敷居高さ（ミニマップ階層フィルタ用） */
  sillY: number;
  /** 方角ラベル（日本語: '北ドア' / '南ドア' / '東ドア' / '西ドア'） */
  dirJa: string;
  /** 方角ラベル（英語: 'north door' / 'south door' / 'east door' / 'west door'） */
  dirEn: string;
  /** 突入先の室内部屋名（RoomDef.name 原文。未特定時は null） */
  roomName: string | null;
  /** この突入口に割り当てられる班名一覧（例: ['Red'], ['Red', 'Blue']） */
  cells: string[];
}

export class SwatEntryCoordinator {
  private entryCache: EntryPortal[] | null = null;
  private routeClock = 0;
  private readonly portalReachCache: { key: string; at: number; scored: EntryReach[] }[] = [];
  private entryPhase: 'idle' | 'stacking' | 'countdown' | 'entered' = 'idle';
  private entryStackElapsed = 0;
  private entryCountdown = 0;
  private readonly reportedStackCells = new Set<number>();
  private readonly entryGroups: EntryGroup[] = [];
  private entryStyleOverride: EntryMode | null = null;
  private mediaScrutiny = false;
  private soloOpeningBreachDone = false;
  private readonly passableScratch = new Set<Collider>();

  constructor(private readonly host: SwatEntryHost) {}

  setMediaScrutiny(on: boolean): void {
    this.mediaScrutiny = on;
  }

  get isMediaScrutiny(): boolean {
    return this.mediaScrutiny || Boolean(this.host.mediaScrutiny);
  }

  /**
   * メディア監視下（sus_media_appeal 成功時）かつ圧力 < 0.55 の間は、人質巻き添えを警戒して
   * 開幕ブリーチでのフラッシュバン投入を抑止する。
   */
  shouldSuppressOpeningFlash(doorId?: string): boolean {
    if (!this.isMediaScrutiny || this.host.currentPressure >= 0.55) return false;
    if (doorId === undefined) return true;
    if (this.entryGroups.some((g) => g.portal.id === doorId && g.phase === 'breach')) return true;
    if (this.entryGroups.length === 0 && !this.soloOpeningBreachDone && this.portals().some((p) => p.id === doorId)) {
      return true;
    }
    return false;
  }

  get clock(): number {
    return this.routeClock;
  }

  get phase(): 'idle' | 'stacking' | 'countdown' | 'entered' {
    return this.entryPhase;
  }

  private computeMapCenter(): Vec3 {
    return this.host.rooms.length > 0
      ? {
          x: this.host.rooms.reduce((s, r) => s + r.x, 0) / this.host.rooms.length,
          y: 0,
          z: this.host.rooms.reduce((s, r) => s + r.z, 0) / this.host.rooms.length,
        }
      : { x: 0, y: 0, z: 0 };
  }

  tickClock(dt: number): void {
    this.routeClock += dt;
  }

  routeFrom(
    x: number,
    z: number,
    y: number,
    goal: Vec3,
    preferPortalId?: string | null,
    mode: 'hold' | 'attack' = 'hold',
    blacklist?: { has(id: string): boolean },
    prevPhase?: EntryRoute['phase'] | null,
    prevEntryId?: string | null,
  ): EntryRoute {
    const from = { x, y, z };
    if (isIndoorPoint(this.host.d.rooms, x, z, y) || !isIndoorPoint(this.host.d.rooms, goal.x, goal.z, goal.y)) {
      return entryRouteDest(this.host.d.rooms, this.portals(), from, goal, preferPortalId, { prevPhase, prevEntryId });
    }
    let reachable = this.reachablePortalLengths(from);
    if (blacklist) reachable = reachable.filter((r) => !blacklist.has(r.id));
    return entryRouteDest(this.host.d.rooms, this.portals(), from, goal, preferPortalId, {
      reachable,
      mode,
      prevPhase,
      prevEntryId,
    });
  }

  hasAlternateEntry(from: Vec3, exceptId: string, blacklist?: { has(id: string): boolean }): boolean {
    const scored = this.reachablePortalLengths(from);
    return scored.some((s) => s.id !== exceptId && !blacklist?.has(s.id));
  }

  reachablePortalLengths(from: Vec3): EntryReach[] {
    const key = `${Math.round(from.x / 2)}:${Math.round(from.z / 2)}:${Math.round(from.y)}`;
    const hit = this.portalReachCache.find((c) => c.key === key);
    if (hit && this.routeClock - hit.at < ROUTE_CACHE_TTL) return hit.scored;
    const scored: EntryReach[] = [];
    for (const e of this.portals()) {
      if (Math.abs(e.sillY - from.y) >= 1.1) continue;
      const length = reachableRouteLength(
        { x: from.x, z: from.z },
        { x: e.outside.x, z: e.outside.z },
        from.y,
        this.host.d.colliders,
        this.host.d.bounds,
        ENTRY_WALK_RADIUS,
      );
      if (length === null) continue;
      scored.push({ id: e.id, length });
    }
    const entry = { key, at: this.routeClock, scored };
    const idx = this.portalReachCache.findIndex((c) => c.key === key);
    if (idx >= 0) this.portalReachCache[idx] = entry;
    else this.portalReachCache.push(entry);
    if (this.portalReachCache.length > ROUTE_CACHE_MAX) this.portalReachCache.shift();
    return scored;
  }

  portals(): EntryPortal[] {
    if (!this.entryCache) {
      this.entryCache = listExteriorEntries(this.host.d.rooms, this.host.d.doors.doors);
    }
    return this.entryCache;
  }

  /**
   * beginAssault() と同一の到達判定・班割り当てロジックで、各班が狙う外周突入口を予測する（状態を変更しない純粋メソッド）。
   */
  predictEntryPortals(intelOverride?: BreachIntel | null): PredictedSwatEntry[] {
    const mapCenter = this.computeMapCenter();
    const toEntry = (portal: EntryPortal, members: readonly SwatHunter[]): PredictedSwatEntry => {
      const door = this.host.doorById(portal.id);
      const dir = describePortalDirection(portal.outside, mapCenter);
      const room = this.host.indoorRoomAt(portal.inside.x, portal.inside.z, portal.sillY);
      const cells: string[] = [];
      const sorted = [...members].sort((a, b) => a.cellIndex - b.cellIndex);
      for (const m of sorted) {
        if (!cells.includes(m.cellName)) cells.push(m.cellName);
      }
      return {
        doorId: portal.id,
        doorX: door ? door.centerX : portal.outside.x,
        doorZ: door ? door.centerZ : portal.outside.z,
        outside: { ...portal.outside },
        inside: { ...portal.inside },
        sillY: portal.sillY,
        dirJa: dir.ja,
        dirEn: dir.en,
        roomName: room ? room.name : null,
        cells,
      };
    };

    if (this.entryGroups.length > 0) {
      return this.entryGroups.map((g) => toEntry(g.portal, g.members));
    }

    const living = this.host.hunters.filter((h) => h.alive);
    const anchor = living[0];
    if (!anchor || isIndoorPoint(this.host.d.rooms, anchor.body.px, anchor.body.pz, anchor.body.footY)) {
      return [];
    }

    let reachable = filterReachableExteriorEntries(
      this.portals(),
      { x: anchor.body.px, y: anchor.body.footY, z: anchor.body.pz },
      this.host.d.colliders,
      this.host.d.bounds,
    );
    const intel = intelOverride !== undefined ? intelOverride : this.host.breachIntel;
    if (intel) {
      const dist = (p: EntryPortal): number =>
        Math.hypot(p.inside.x - intel.x, p.inside.z - intel.z) + 3 * Math.abs(p.sillY - intel.y);
      reachable = reachable
        .map((p, i) => ({ p, i, d: dist(p) }))
        .sort((a, b) => a.d - b.d || a.i - b.i)
        .map((e) => e.p);
    }
    if (reachable.length === 0) return [];

    const cellGroups = new Map<number, SwatHunter[]>();
    for (const h of living) {
      let grp = cellGroups.get(h.cellIndex);
      if (!grp) {
        grp = [];
        cellGroups.set(h.cellIndex, grp);
      }
      grp.push(h);
    }
    const orderedCells = [...cellGroups.entries()].sort((a, b) => a[0] - b[0]);
    const assignedPortals = assignCellPortals(orderedCells.length, reachable);

    const byPortal = new Map<string, { portal: EntryPortal; members: SwatHunter[] }>();
    orderedCells.forEach(([, members], idx) => {
      const portal = assignedPortals[idx];
      if (!portal) return;
      let bucket = byPortal.get(portal.id);
      if (!bucket) {
        bucket = { portal, members: [] };
        byPortal.set(portal.id, bucket);
      }
      for (const m of members) bucket.members.push(m);
    });

    return [...byPortal.values()].map(({ portal, members }) => toEntry(portal, members));
  }

  beginAssault(): void {
    this.soloOpeningBreachDone = false;
    const living = this.host.hunters.filter((h) => h.alive);
    const anchor = living[0];
    if (!anchor || isIndoorPoint(this.host.d.rooms, anchor.body.px, anchor.body.pz, anchor.body.footY)) {
      this.entryPhase = 'entered';
      for (const h of living) h.setState('sweep');
      const [goJa, goEn] = pickRadio(ASSAULT_GO);
      this.host.radio(anchor, goJa, goEn);
      return;
    }

    let reachable = filterReachableExteriorEntries(
      this.portals(),
      { x: anchor.body.px, y: anchor.body.footY, z: anchor.body.pz },
      this.host.d.colliders,
      this.host.d.bounds,
    );
    const intel = this.host.breachIntel;
    if (intel) {
      const dist = (p: EntryPortal): number =>
        Math.hypot(p.inside.x - intel.x, p.inside.z - intel.z) + 3 * Math.abs(p.sillY - intel.y);
      reachable = reachable
        .map((p, i) => ({ p, i, d: dist(p) }))
        .sort((a, b) => a.d - b.d || a.i - b.i)
        .map((e) => e.p);
    }
    if (reachable.length === 0) {
      this.entryPhase = 'entered';
      for (const h of living) h.setState('sweep');
      const [goJa, goEn] = pickRadio(ASSAULT_GO);
      this.host.radio(anchor, goJa, goEn);
      return;
    }

    const cellGroups = new Map<number, SwatHunter[]>();
    for (const h of living) {
      let grp = cellGroups.get(h.cellIndex);
      if (!grp) {
        grp = [];
        cellGroups.set(h.cellIndex, grp);
      }
      grp.push(h);
    }
    const orderedCells = [...cellGroups.entries()].sort((a, b) => a[0] - b[0]);
    const assignedPortals = assignCellPortals(orderedCells.length, reachable);

    if (living.length <= 1) {
      const portal = assignedPortals[0] ?? null;
      for (const h of living) {
        h.assignedPortal = portal;
        h.stackSlot = null;
        h.stackReady = false;
        h.setState('sweep');
      }
      this.entryPhase = 'entered';
      const [soloJa, soloEn] = pickRadio(ASSAULT_GO);
      this.host.radio(anchor, soloJa, soloEn, true);
      return;
    }

    const byPortal = new Map<string, { portal: EntryPortal; members: SwatHunter[] }>();
    orderedCells.forEach(([, members], idx) => {
      const portal = assignedPortals[idx]!;
      let bucket = byPortal.get(portal.id);
      if (!bucket) {
        bucket = { portal, members: [] };
        byPortal.set(portal.id, bucket);
      }
      for (const m of members) bucket.members.push(m);
    });

    this.entryGroups.length = 0;
    for (const { portal, members } of byPortal.values()) {
      const door = this.host.doorById(portal.id);
      const standable = (x: number, z: number): boolean => !blockedAtFiltered(this.host.d.colliders, x, z, 0.3, portal.sillY);
      const reachableSeg = (from: { x: number; z: number }, to: { x: number; z: number }): boolean =>
        pathSegmentClear(this.host.d.colliders, from, to, 0.3, portal.sillY);
      const sp = door ? buildStackSlotPortal(portal, door) : null;
      const cqb = sp ? cqbPortalFromStackSlotPortal(sp, portal.sillY) : null;
      const slots = sp
        ? layoutStackSlots(sp, members.length, STACK_OFFSET, STACK_PERSONAL_SPACE, standable, reachableSeg)
        : [];
      const ranks = cqb && slots.length > 0 ? computeEntryOrder(cqb, slots) : [];
      const assignment = assignSwatStackSlots(
        members.map((m) => ({ x: m.body.px, z: m.body.pz })),
        members.map((m) => m.cellIndex),
        slots,
        cqb,
      );
      const room = this.host.indoorRoomAt(portal.inside.x, portal.inside.z, portal.sillY);
      const group: EntryGroup = {
        portal,
        cqb,
        room,
        slots,
        members: [...members],
        ranks,
        plans: null,
        phase: 'stacking',
        entryStyle: 'dynamic',
        breacher: null,
        pieHunter: null,
        clock: 0,
        mirrorT: 0,
        mirrored: false,
        utilityDone: false,
        utilityHold: 0,
      };
      members.forEach((h, idx) => {
        const slotIdx = assignment[idx] ?? -1;
        const slot = slotIdx >= 0 ? slots[slotIdx] : undefined;
        const rankInfo = slotIdx >= 0 ? ranks[slotIdx] : undefined;
        h.assignedPortal = portal;
        h.stackSlot = slot ? { x: slot.x, y: portal.sillY, z: slot.z } : { ...portal.outside };
        h.stackReady = false;
        h.entryGroup = group;
        h.slotIndex = slotIdx;
        h.entryOrder = rankInfo ? rankInfo.order : members.length + idx;
        h.entryPlan = null;
        h.entryWp = 0;
        h.entryHold = 0;
        h.entryStartAt = null;
        h.entryCrossed = false;
        h.formSide = rankInfo ? rankInfo.side : h.cellIndex % 2 === 0 ? -1 : 1;
        h.setState('stack');
      });
      this.entryGroups.push(group);
    }

    this.entryPhase = 'stacking';
    this.entryStackElapsed = 0;
    this.entryCountdown = 0;
    this.reportedStackCells.clear();
    if (reachable.length >= 2 && orderedCells.length >= 2) {
      const [splitJa, splitEn] = pickRadio(STACK_SPLIT);
      this.host.radio(anchor, splitJa, splitEn, true);
    } else {
      const [frontJa, frontEn] = pickRadio(STACK_FRONT);
      this.host.radio(anchor, frontJa, frontEn, true);
    }
  }

  getEntryStyle(): EntryMode {
    if (this.entryStyleOverride) return this.entryStyleOverride;
    return this.host.currentPressure < 0.55 && this.hasLivingCivilians() ? 'stealth' : 'dynamic';
  }

  setEntryStyleOverride(mode: EntryMode | null): void {
    this.entryStyleOverride = mode;
  }

  private hasLivingCivilians(): boolean {
    for (const c of this.host.d.civilians()) {
      if (c.alive && !c.evacuated) return true;
    }
    return false;
  }

  shouldUseStealthForDoor(door: Door | null, group: EntryGroup): boolean {
    if (!door || door.locked || !group.cqb || !group.room) return false;
    if (this.entryStyleOverride === 'stealth') return true;
    if (this.entryStyleOverride === 'dynamic') return false;
    return door.angle < 45 && this.host.currentPressure < 0.55 && this.hasLivingCivilians();
  }

  updateEntryCoordination(dt: number): void {
    if (this.entryPhase !== 'stacking' && this.entryPhase !== 'countdown') return;
    const stacking = this.host.hunters.filter((h) => h.alive && h.state === 'stack');
    if (stacking.length === 0) {
      this.entryPhase = 'entered';
      return;
    }
    if (this.entryPhase === 'stacking') {
      this.entryStackElapsed += dt;
      const cellMap = new Map<number, SwatHunter[]>();
      for (const h of stacking) {
        let list = cellMap.get(h.cellIndex);
        if (!list) {
          list = [];
          cellMap.set(h.cellIndex, list);
        }
        list.push(h);
      }
      const mapCenter = this.computeMapCenter();
      for (const [cellIdx, members] of cellMap) {
        if (this.reportedStackCells.has(cellIdx)) continue;
        if (members.every((m) => m.stackReady)) {
          this.reportedStackCells.add(cellIdx);
          const lead = members[0]!;
          const portalPos = lead.assignedPortal?.outside ?? { x: lead.body.px, y: lead.body.footY, z: lead.body.pz };
          const dir = describePortalDirection(portalPos, mapCenter);
          const [setJa, setEn] = cellSetLine(lead.cellName, dir.ja, dir.en);
          this.host.queueRadio(lead, setJa, setEn);
        }
      }
      this.updateStackMirrors(dt);
      const allReady = stacking.every((h) => h.stackReady) && this.entryGroups.every((g) => g.mirrored || g.phase !== 'stacking');
      if (allReady || this.entryStackElapsed >= STACK_TIMEOUT_SEC) {
        this.entryPhase = 'countdown';
        this.host.trimRadioQueueToOne();
        this.host.queueRadio(stacking[0], BREACH_COUNTDOWN[0], BREACH_COUNTDOWN[1]);
        this.entryCountdown = Math.min(
          3.1,
          Math.max(ENTRY_COUNTDOWN_SEC, this.host.radioSpeakGap + this.host.radioQueueLength * RADIO_STAGGER_SEC + 0.15),
        );
      }
      return;
    }
    this.entryCountdown -= dt;
    if (this.entryCountdown <= 0) this.releaseStackedEntry();
  }

  private updateStackMirrors(dt: number): void {
    for (const g of this.entryGroups) {
      if (g.mirrored || g.phase !== 'stacking') continue;
      const ready = g.members.filter((h) => h.alive && h.state === 'stack' && h.stackReady);
      if (ready.length === 0) continue;
      const door = this.host.doorById(g.portal.id);
      const lead = ready.slice().sort((a, b) => a.entryOrder - b.entryOrder)[0]!;
      if (!door || door.locked || door.angle > 20 || (g.mirrorT === 0 && !this.host.wantsMirror(lead, door))) {
        g.mirrored = true;
        continue;
      }
      if (g.mirrorT === 0) this.host.announceMirror(lead);
      g.mirrorT += dt;
      lead.body.setPose('crouch');
      if (g.mirrorT < this.host.mirrorSec) continue;
      this.host.resolveMirror(lead, door);
      lead.body.setPose('stand');
      g.mirrored = true;
    }
  }

  releaseStackedEntry(): void {
    this.entryPhase = 'entered';
    const handled = new Set<SwatHunter>();
    for (const group of this.entryGroups) {
      const stacked = group.members.filter((h) => h.alive && h.state === 'stack');
      for (const h of stacked) handled.add(h);
      if (stacked.length === 0) {
        group.phase = 'done';
        continue;
      }
      const door = this.host.doorById(group.portal.id);
      if (door?.locked) {
        group.entryStyle = 'dynamic';
        const order = stacked
          .slice()
          .sort((a, b) => (a.leader ? 1 : 0) - (b.leader ? 1 : 0) || a.entryOrder - b.entryOrder);
        let breacher: SwatHunter | null = null;
        for (const cand of order) {
          if (!this.host.isDoorBeingBreached(door.id, cand) && cand.tryBeginBreach(group.portal.inside, door.id)) {
            breacher = cand;
            break;
          }
        }
        if (breacher) {
          group.phase = 'breach';
          group.breacher = breacher;
          group.clock = 0;
          for (const h of stacked) {
            if (h !== breacher) h.setState('entry');
          }
          continue;
        }
      }
      if (this.shouldUseStealthForDoor(door, group)) {
        const lead = stacked.slice().sort((a, b) => a.entryOrder - b.entryOrder)[0]!;
        group.entryStyle = 'stealth';
        group.phase = 'pie';
        group.pieHunter = lead;
        group.clock = 0;
        lead.beginPie(group, door!);
        continue;
      }
      group.entryStyle = 'dynamic';
      for (const h of stacked) h.setState('entry');
      this.beginGroupEntry(group, null);
    }
    for (const h of this.host.hunters) {
      if (h.alive && h.state === 'stack' && !handled.has(h)) h.setState('sweep');
    }
  }

  beginGroupEntry(group: EntryGroup, breacher: SwatHunter | null): void {
    group.phase = 'entering';
    group.pieHunter = null;
    group.clock = 0;
    group.plans = null;
    if (breacher && breacher.alive) {
      const oldOrder = breacher.entryOrder;
      for (const m of group.members) {
        if (m === breacher) m.entryOrder = 0;
        else if (m.entryOrder < oldOrder) m.entryOrder += 1;
      }
      breacher.setState('entry');
    }
    for (const m of group.members) {
      if (!m.alive) continue;
      if (m.state === 'stack' || m.state === 'pie') m.setState('entry');
      if (m.state === 'entry') {
        m.entryPlan = null;
        m.entryWp = 0;
        m.entryHold = 0;
        m.entryStartAt = null;
        m.entryCrossed = false;
        m.resetHeading();
      }
    }
    const door = this.host.doorById(group.portal.id);
    if (door && !door.locked && door.angle < 55 && !door.isMoving) {
      door.command(door.maxAngle, group.entryStyle !== 'stealth', group.portal.outside.x, group.portal.outside.z);
    }
  }

  onDoorBreached(by: SwatHunter, doorId: string): void {
    if (this.entryGroups.length === 0 && !this.soloOpeningBreachDone && this.portals().some((p) => p.id === doorId)) {
      this.soloOpeningBreachDone = true;
    }
    const grp = this.entryGroups.find((g) => g.portal.id === doorId && g.phase === 'breach');
    if (grp) {
      grp.utilityDone = true;
      this.beginGroupEntry(grp, by);
    }
  }

  updateEntryGroups(dt: number): void {
    for (const group of this.entryGroups) {
      if (group.phase === 'done' || group.phase === 'stacking') continue;
      group.clock += dt;
      if (group.phase === 'pie') {
        const p = group.pieHunter;
        if (!p || !p.alive || p.state !== 'pie' || p.pieDone || group.clock >= PIE_TIMEOUT_SEC) {
          group.pieHunter = null;
          const remaining = group.members.filter((h) => h.alive && (h.state === 'stack' || h.state === 'pie'));
          if (remaining.length > 0) {
            for (const h of remaining) h.setState('entry');
            this.beginGroupEntry(group, null);
          } else {
            group.phase = 'done';
          }
        }
        continue;
      }
      if (group.phase === 'breach') {
        const b = group.breacher;
        if (!b || !b.alive || b.state !== 'breach') {
          const door = this.host.doorById(group.portal.id);
          if (!door || !door.locked) {
            this.beginGroupEntry(group, null);
          } else {
            const waiting = group.members
              .filter((h) => h.alive && h.state === 'entry')
              .sort((a, b2) => a.entryOrder - b2.entryOrder);
            let nextBreacher: SwatHunter | null = null;
            for (const cand of waiting) {
              if (!this.host.isDoorBeingBreached(door.id, cand) && cand.tryBeginBreach(group.portal.inside, door.id)) {
                nextBreacher = cand;
                break;
              }
            }
            if (nextBreacher) {
              group.breacher = nextBreacher;
            } else {
              group.phase = 'done';
              for (const h of waiting) h.setState('sweep');
            }
          }
        }
        continue;
      }
      const entering = group.members.filter((h) => h.alive && h.state === 'entry');
      if (entering.length === 0) {
        group.phase = 'done';
        continue;
      }
      const door = this.host.doorById(group.portal.id);
      if (door && !door.locked && door.angle < 55) {
        if (!door.isMoving) {
          door.command(door.maxAngle, group.entryStyle !== 'stealth', group.portal.outside.x, group.portal.outside.z);
        }
        if (group.clock < ENTRY_DOOR_OPEN_WAIT) continue;
      }
      if (!group.utilityDone) {
        group.utilityDone = true;
        if (group.entryStyle === 'dynamic' && door) {
          const lead = entering.slice().sort((a, b) => a.entryOrder - b.entryOrder)[0]!;
          const target: Vec3 = {
            x: group.portal.inside.x + (group.portal.inside.x - group.portal.outside.x) * 0.8,
            y: group.portal.sillY,
            z: group.portal.inside.z + (group.portal.inside.z - group.portal.outside.z) * 0.8,
          };
          const used = this.host.throwEntryUtility(lead, target, 1.4, {
            suppressFlash: this.shouldSuppressOpeningFlash(),
          });
          if (used !== 'none') group.utilityHold = used === 'flash' ? ENTRY_FLASH_HOLD_SEC : ENTRY_GAS_HOLD_SEC;
        }
      }
      if (group.utilityHold > 0) {
        group.utilityHold -= dt;
        continue;
      }
      if (!group.plans) {
        if (group.cqb && group.room && group.slots.length > 0) {
          let passable: ReadonlySet<Collider> | undefined;
          if (door && !door.locked) {
            this.passableScratch.clear();
            for (const c of door.colliders) this.passableScratch.add(c);
            passable = this.passableScratch;
          }
          group.plans = planEntry(group.cqb, cqbRoomFromRoomDef(group.room), group.slots, {
            isStandable: (p) => !blockedAtFiltered(this.host.d.colliders, p.x, p.z, 0.3, p.y, passable),
            reachable: (a, b) => pathSegmentClear(this.host.d.colliders, a, b, 0.25, group.portal.sillY, passable),
          });
          for (const m of group.members) {
            m.entryPlan = m.slotIndex >= 0 ? (group.plans[m.slotIndex] ?? null) : null;
          }
        } else {
          group.phase = 'done';
          for (const h of entering) h.setState('sweep');
        }
      }
    }
  }

  abortStacking(): void {
    const wasStacking = this.entryPhase === 'stacking' || this.entryPhase === 'countdown';
    if (wasStacking) this.entryPhase = 'entered';
    for (const g of this.entryGroups) {
      if (g.phase === 'stacking' || g.phase === 'pie') {
        g.phase = 'done';
        g.pieHunter = null;
        for (const m of g.members) {
          if (m.alive && (m.state === 'stack' || m.state === 'pie')) m.setState('sweep');
        }
      } else if (wasStacking) {
        g.phase = 'done';
      }
    }
    if (wasStacking) {
      for (const h of this.host.hunters) {
        if (h.alive && h.state === 'stack') h.setState('sweep');
      }
    }
  }

  dispose(): void {
    this.entryGroups.length = 0;
  }
}
