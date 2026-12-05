import type { Vec3 } from '../../../core/types';
import {
  STAIR_FLOOR_MATCH,
  distToSegment,
  reachableRouteLength,
  squadRoute,
  stairEntry,
  stairExit,
  stairFloorY,
} from '../../../ai/shared/SquadRoute';
import type { Door } from '../../../world/Door';
import type { Collider } from '../../../world/WorldBuilder';
import type { BarricadeHooks, BarricadeInfo } from '../Fortify';
import { isIndoorPoint } from './EnemySwatTactics';
import { ROUTE_PLAN_CACHE_SEC, ROUTE_PLAN_DOOR_RADIUS, ROUTE_WALK_RADIUS, type SwatTeamDeps } from './swatTypes';

export interface RoutePlan {
  reachable: boolean;
  door: Door | null;
  barricade?: BarricadeInfo | null;
  stairId: string | null;
}

interface Leg {
  len: number | null;
  door: Door | null;
  barricade: BarricadeInfo | null;
  hopeless: boolean;
}

export class SwatRoutePlanner {
  private readonly cache = new Map<string, { at: number; plan: RoutePlan }>();
  private clock = 0;
  private readonly openSet = new Set<Collider>();
  private readonly allSet = new Set<Collider>();
  private barricades: BarricadeHooks | null = null;
  private archBarricades: BarricadeInfo[] = [];

  constructor(private readonly d: SwatTeamDeps) {}

  attachBarricades(hooks: BarricadeHooks): void {
    this.barricades = hooks;
    this.cache.clear();
  }

  tick(dt: number): void {
    this.clock += dt;
    if (this.cache.size > 64) {
      for (const [k, v] of this.cache) if (this.clock - v.at > ROUTE_PLAN_CACHE_SEC) this.cache.delete(k);
      if (this.cache.size > 128) this.cache.clear();
    }
  }

  plan(from: Vec3, goal: Vec3, skip?: ReadonlySet<string>): RoutePlan {
    const archCount = this.barricades ? this.barricades.listBoarded().length : 0;
    const key = `${Math.round(from.x / 1.5)}:${Math.round(from.z / 1.5)}:${Math.round(from.y * 2)}>${Math.round(goal.x / 1.5)}:${Math.round(goal.z / 1.5)}:${Math.round(goal.y * 2)}|${archCount}|${skip ? [...skip].join(',') : ''}`;
    const hit = this.cache.get(key);
    if (hit && this.clock - hit.at < ROUTE_PLAN_CACHE_SEC) return hit.plan;
    const plan = this.compute(from, goal, skip);
    this.cache.set(key, { at: this.clock, plan });
    return plan;
  }

  private rebuildSets(): void {
    this.openSet.clear();
    this.allSet.clear();
    for (const door of this.d.doors.doors) {
      for (const c of door.colliders) {
        this.allSet.add(c);
        if (!door.locked) this.openSet.add(c);
      }
    }
    this.archBarricades = [];
    if (this.barricades) {
      for (const b of this.barricades.listBoarded()) {
        if (!b.boarded || b.hp <= 0) continue;
        if (b.kind !== 'arch_full' && b.kind !== 'arch_one_way') continue;
        this.archBarricades.push(b);
        if (b.kind === 'arch_full' && b.aabb) {
          const ba = b.aabb;
          for (const c of this.d.colliders) {
            if (c.kind !== 'wall') continue;
            const ca = c.aabb;
            if (
              Math.abs(ca.min.x - ba.min.x) < 0.08 &&
              Math.abs(ca.max.x - ba.max.x) < 0.08 &&
              Math.abs(ca.min.z - ba.min.z) < 0.08 &&
              Math.abs(ca.max.z - ba.max.z) < 0.08 &&
              Math.abs(ca.min.y - ba.min.y) < 0.2
            ) {
              this.allSet.add(c);
              break;
            }
          }
        }
      }
    }
  }

  private firstArchAlongPath(
    pts: readonly { x: number; z: number }[],
    y: number,
    onlyOneWay: boolean,
  ): { barricade: BarricadeInfo; along: number } | null {
    let best: BarricadeInfo | null = null;
    let bestPos = Infinity;
    for (const b of this.archBarricades) {
      if (onlyOneWay && b.kind !== 'arch_one_way') continue;
      if (Math.abs(b.floorY - y) > 0.85) continue;
      const radius = Math.max(ROUTE_PLAN_DOOR_RADIUS, (b.width ?? 1.4) / 2 + 0.25);
      for (let i = 0; i + 1 < pts.length; i++) {
        const dist = distToSegment(b.center.x, b.center.z, pts[i]!, pts[i + 1]!);
        if (dist > radius) continue;
        const along = i + Math.min(1, dist / 4);
        if (along < bestPos) {
          bestPos = along;
          best = b;
        }
        break;
      }
    }
    return best ? { barricade: best, along: bestPos } : null;
  }

  private pathGoesOutdoors(start: Vec3, path: readonly { x: number; z: number }[], y: number): boolean {
    let prev: { x: number; z: number } = { x: start.x, z: start.z };
    for (const p of path) {
      if (!isIndoorPoint(this.d.rooms, p.x, p.z, y)) return true;
      const dist = Math.hypot(p.x - prev.x, p.z - prev.z);
      if (dist > 0.9) {
        const steps = Math.ceil(dist / 0.75);
        for (let i = 1; i < steps; i++) {
          const t = i / steps;
          if (!isIndoorPoint(this.d.rooms, prev.x + (p.x - prev.x) * t, prev.z + (p.z - prev.z) * t, y)) {
            return true;
          }
        }
      }
      prev = p;
    }
    return false;
  }

  private leg(a: Vec3, b: Vec3, y: number, skip?: ReadonlySet<string>): Leg {
    const colliders = this.d.colliders;
    const len = reachableRouteLength({ x: a.x, z: a.z }, { x: b.x, z: b.z }, y, colliders, this.d.bounds, ROUTE_WALK_RADIUS, this.openSet);
    if (len !== null) {
      const hasOneWay = this.archBarricades.some((x) => x.kind === 'arch_one_way' && Math.abs(x.floorY - y) <= 0.85);
      const checkIndoorDetour =
        isIndoorPoint(this.d.rooms, a.x, a.z, y) &&
        isIndoorPoint(this.d.rooms, b.x, b.z, y) &&
        this.d.doors.doors.some((d) => d.locked && !skip?.has(d.id) && Math.abs(d.sillY - y) <= 0.85);
      if (hasOneWay || checkIndoorDetour) {
        const openPath = squadRoute({ x: a.x, z: a.z }, { x: b.x, z: b.z }, y, colliders, this.d.bounds, ROUTE_WALK_RADIUS, this.openSet);
        if (hasOneWay) {
          const pts = [{ x: a.x, z: a.z }, ...openPath];
          const hitOneWay = this.firstArchAlongPath(pts, y, true);
          if (hitOneWay) return { len: null, door: null, barricade: hitOneWay.barricade, hopeless: false };
        }
        // 屋内同士の移動で未施錠ルートが屋外へ迂回するなら、室内施錠ドアのブリーチ候補を探す
        if (!checkIndoorDetour || !this.pathGoesOutdoors(a, openPath, y)) {
          return { len, door: null, barricade: null, hopeless: false };
        }
      } else {
        return { len, door: null, barricade: null, hopeless: false };
      }
    }
    const ghostLen = reachableRouteLength({ x: a.x, z: a.z }, { x: b.x, z: b.z }, y, colliders, this.d.bounds, ROUTE_WALK_RADIUS, this.allSet);
    if (ghostLen === null) {
      if (len !== null) return { len, door: null, barricade: null, hopeless: false };
      return { len: null, door: null, barricade: null, hopeless: true };
    }
    const path = squadRoute({ x: a.x, z: a.z }, { x: b.x, z: b.z }, y, colliders, this.d.bounds, ROUTE_WALK_RADIUS, this.allSet);
    let bestDoor: Door | null = null;
    let bestPos = Infinity;
    const pts = [{ x: a.x, z: a.z }, ...path];
    for (const door of this.d.doors.doors) {
      if (!door.locked || skip?.has(door.id) || Math.abs(door.sillY - y) > 0.85) continue;
      for (let i = 0; i + 1 < pts.length; i++) {
        const dist = distToSegment(door.centerX, door.centerZ, pts[i]!, pts[i + 1]!);
        if (dist > ROUTE_PLAN_DOOR_RADIUS) continue;
        const along = i + Math.min(1, dist / 4);
        if (along < bestPos) {
          bestPos = along;
          bestDoor = door;
        }
        break;
      }
    }
    const hitArch = this.firstArchAlongPath(pts, y, false);
    if (len !== null) {
      if ((bestDoor !== null || hitArch !== null) && !this.pathGoesOutdoors(a, path, y)) {
        if (hitArch && hitArch.along < bestPos) {
          return { len: null, door: null, barricade: hitArch.barricade, hopeless: false };
        }
        if (bestDoor !== null) {
          return { len: null, door: bestDoor, barricade: null, hopeless: false };
        }
      }
      return { len, door: null, barricade: null, hopeless: false };
    }
    if (hitArch && hitArch.along < bestPos) {
      return { len: null, door: null, barricade: hitArch.barricade, hopeless: false };
    }
    return { len: null, door: bestDoor, barricade: null, hopeless: bestDoor === null };
  }

  private compute(from: Vec3, goal: Vec3, skip?: ReadonlySet<string>): RoutePlan {
    this.rebuildSets();
    const sameFloor = Math.abs(goal.y - from.y) <= 0.75;
    if (sameFloor) {
      const l = this.leg(from, goal, from.y, skip);
      return { reachable: l.len !== null, door: l.door, barricade: l.barricade, stairId: null };
    }
    const up = goal.y > from.y;
    let bestOk: { len: number; id: string } | null = null;
    let bestDoor: { door: Door; dist: number; id: string } | null = null;
    let bestBarricade: { barricade: BarricadeInfo; dist: number; id: string } | null = null;
    let anyLeg1 = false;
    for (const s of this.d.stairs) {
      if (Math.abs(stairFloorY(s, up) - from.y) > STAIR_FLOOR_MATCH) continue;
      const exitY = up ? s.topY : s.baseY;
      const direct = Math.abs(exitY - goal.y) <= STAIR_FLOOR_MATCH;
      if (!direct && (up ? exitY > goal.y + 0.5 : exitY < goal.y - 0.5)) continue;
      const entry = stairEntry(s, up);
      const exit = stairExit(s, up);
      const l1 = this.leg(from, { x: entry.x, y: from.y, z: entry.z }, from.y, skip);
      if (l1.len === null) {
        if (l1.door) {
          const dist = Math.hypot(l1.door.centerX - from.x, l1.door.centerZ - from.z);
          if (!bestDoor || dist < bestDoor.dist) bestDoor = { door: l1.door, dist, id: s.id };
        }
        if (l1.barricade) {
          const dist = Math.hypot(l1.barricade.center.x - from.x, l1.barricade.center.z - from.z);
          if (!bestBarricade || dist < bestBarricade.dist) bestBarricade = { barricade: l1.barricade, dist, id: s.id };
        }
        continue;
      }
      anyLeg1 = true;
      let total = l1.len;
      if (direct) {
        const l2 = this.leg({ x: exit.x, y: exitY, z: exit.z }, goal, exitY, skip);
        if (l2.len !== null) total += l2.len;
        else if (l2.hopeless && !l2.door && !l2.barricade) continue;
      }
      if (!bestOk || total < bestOk.len) bestOk = { len: total, id: s.id };
    }
    if (bestOk) return { reachable: true, door: null, barricade: null, stairId: bestOk.id };
    if (bestDoor && (!bestBarricade || bestDoor.dist <= bestBarricade.dist)) {
      return { reachable: false, door: bestDoor.door, barricade: null, stairId: bestDoor.id };
    }
    if (bestBarricade) {
      return { reachable: false, door: null, barricade: bestBarricade.barricade, stairId: bestBarricade.id };
    }
    return { reachable: anyLeg1, door: null, barricade: null, stairId: null };
  }
}
