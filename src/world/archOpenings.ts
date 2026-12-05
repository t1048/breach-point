import type { MapData, RoomDef, WindowDef } from '../core/types';

/**
 * ドアなし開口部（アーチ）の検出。three.js に依存しない純粋関数として
 * 容疑者モードのバリケード（Fortify）と間取り図（Minimap）の両方から使う。
 */

const DEG2RAD = Math.PI / 180;

/** 検出に必要なコライダの最小形（WorldBuilder の Collider と構造互換） */
export interface ArchWallCollider {
  kind: string;
  aabb: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
}

/** 検出に必要なドアの最小形（Door クラスと構造互換） */
export interface ArchDoorLike {
  readonly sillY: number;
  readonly centerX: number;
  readonly centerZ: number;
}

/** ドアなし開口部（アーチ）の定義 */
export interface ArchDef {
  x: number;
  z: number;
  /** 度数。0 = 開口が X 軸方向（壁が X 方向）、90 = Z 方向 */
  yaw: number;
  width: number;
  height: number;
  /** 床の高さ(m)。省略時 0 */
  y?: number;
}

/**
 * 隣接する屋内部屋どうしの共有境界から、ドアも窓も壁も無い「ドアなし開口部（アーチ）」を自動検出する。
 * Fortify が自身のバリケードコライダを colliders へ追加する前に呼ぶこと。
 */
export function detectArchOpenings(
  rooms: readonly RoomDef[],
  colliders: readonly ArchWallCollider[],
  doors: readonly ArchDoorLike[],
  windows: readonly WindowDef[],
): ArchDef[] {
  const indoor = rooms.filter((r) => !r.outdoor);
  const out: ArchDef[] = [];
  for (let i = 0; i < indoor.length; i++) {
    const a = indoor[i]!;
    const aFloor = a.floorY ?? 0;
    const aMinX = a.x - a.width / 2;
    const aMaxX = a.x + a.width / 2;
    const aMinZ = a.z - a.depth / 2;
    const aMaxZ = a.z + a.depth / 2;
    for (let j = i + 1; j < indoor.length; j++) {
      const b = indoor[j]!;
      const bFloor = b.floorY ?? 0;
      if (Math.abs(aFloor - bFloor) > 0.15) continue;
      const floorY = (aFloor + bFloor) / 2;
      const bMinX = b.x - b.width / 2;
      const bMaxX = b.x + b.width / 2;
      const bMinZ = b.z - b.depth / 2;
      const bMaxZ = b.z + b.depth / 2;

      let alongX = false;
      let c = 0;
      let lo = 0;
      let hi = 0;
      if (Math.abs(aMaxZ - bMinZ) < 0.08) {
        alongX = true;
        c = (aMaxZ + bMinZ) / 2;
        lo = Math.max(aMinX, bMinX);
        hi = Math.min(aMaxX, bMaxX);
      } else if (Math.abs(bMaxZ - aMinZ) < 0.08) {
        alongX = true;
        c = (bMaxZ + aMinZ) / 2;
        lo = Math.max(aMinX, bMinX);
        hi = Math.min(aMaxX, bMaxX);
      } else if (Math.abs(aMaxX - bMinX) < 0.08) {
        alongX = false;
        c = (aMaxX + bMinX) / 2;
        lo = Math.max(aMinZ, bMinZ);
        hi = Math.min(aMaxZ, bMaxZ);
      } else if (Math.abs(bMaxX - aMinX) < 0.08) {
        alongX = false;
        c = (bMaxX + aMinX) / 2;
        lo = Math.max(aMinZ, bMinZ);
        hi = Math.min(aMaxZ, bMaxZ);
      } else {
        continue;
      }
      if (hi - lo < 0.85) continue;

      // 境界線上の腰〜胸高にある壁・手すり区間を収集（開口上の垂れ壁 lintel は除外される）
      const blocked: [number, number][] = [];
      let hasBoundaryWall = false;
      for (const col of colliders) {
        if (col.kind !== 'wall' && col.kind !== 'rail') continue;
        const ca = col.aabb;
        if (ca.min.y >= floorY + 1.8 || ca.max.y <= floorY + 0.3) continue;
        if (alongX) {
          if (ca.min.z > c + 0.22 || ca.max.z < c - 0.22) continue;
          if (ca.max.x <= lo || ca.min.x >= hi) continue;
          const s = Math.max(lo, ca.min.x);
          const e = Math.min(hi, ca.max.x);
          blocked.push([s, e]);
          // 共有辺に沿う壁（端の直交壁の半厚み t/2 のはみ出しを除く）があるか
          if (col.kind === 'wall' && ca.max.z - ca.min.z <= 0.45 && e > lo + 0.18 && s < hi - 0.18) {
            hasBoundaryWall = true;
          }
        } else {
          if (ca.min.x > c + 0.22 || ca.max.x < c - 0.22) continue;
          if (ca.max.z <= lo || ca.min.z >= hi) continue;
          const s = Math.max(lo, ca.min.z);
          const e = Math.min(hi, ca.max.z);
          blocked.push([s, e]);
          if (col.kind === 'wall' && ca.max.x - ca.min.x <= 0.45 && e > lo + 0.18 && s < hi - 0.18) {
            hasBoundaryWall = true;
          }
        }
      }
      blocked.sort((u, v) => u[0] - v[0]);
      const gaps: [number, number][] = [];
      let cur = lo;
      for (const [s, e] of blocked) {
        if (s > cur + 0.05) gaps.push([cur, s]);
        if (e > cur) cur = e;
      }
      if (hi > cur + 0.05) gaps.push([cur, hi]);

      for (const [g0, g1] of gaps) {
        const width = g1 - g0;
        if (width < 0.85 || width > 4.2) continue;
        const mid = (g0 + g1) / 2;
        const cx = alongX ? mid : c;
        const cz = alongX ? c : mid;
        const overlapDist = Math.max(0.7, width / 2 + 0.2);
        const hasDoor = doors.some(
          (d) => Math.abs(d.sillY - floorY) < 0.45 && Math.hypot(d.centerX - cx, d.centerZ - cz) < overlapDist,
        );
        if (hasDoor) continue;
        const hasWindow = windows.some(
          (w) => Math.abs((w.y ?? 0) - floorY) < 0.45 && Math.hypot(w.x - cx, w.z - cz) < overlapDist,
        );
        if (hasWindow) continue;
        const dup = out.some(
          (o) => Math.abs((o.y ?? 0) - floorY) < 0.4 && Math.hypot(o.x - cx, o.z - cz) < 0.5,
        );
        if (dup) continue;

        // 開口上部の垂れ壁（lintel）があればその下端を高さにする
        let height = 2.25;
        let hasLintel = false;
        for (const col of colliders) {
          if (col.kind !== 'wall') continue;
          const ca = col.aabb;
          if (ca.min.y < floorY + 1.8 || ca.min.y > floorY + 3.0) continue;
          if (cx >= ca.min.x - 0.1 && cx <= ca.max.x + 0.1 && cz >= ca.min.z - 0.1 && cz <= ca.max.z + 0.1) {
            height = Math.min(height, ca.min.y - floorY);
            hasLintel = true;
          }
        }
        // 共有壁が全面除去されたオープン境界（壁なしオープン階段・吹き抜け等）はアーチ開口にしない
        if (!hasBoundaryWall && !hasLintel) continue;
        out.push({ x: cx, z: cz, y: floorY, yaw: alongX ? 0 : 90, width, height });
      }
    }
  }
  return out;
}

const mapArchCache = new WeakMap<MapData, readonly ArchDef[]>();

/**
 * MapData の静的定義（壁・ドア・窓・部屋）だけからアーチ開口を検出する（結果はマップ単位でキャッシュ）。
 * 壁コライダは WorldBuilder と同じく壁箱の外接 AABB とみなす。
 */
export function detectMapArchOpenings(map: MapData): readonly ArchDef[] {
  const cached = mapArchCache.get(map);
  if (cached) return cached;
  const toCol = (w: MapData['walls'][number], kind: 'wall' | 'rail'): ArchWallCollider => {
    const yaw = (w.yaw ?? 0) * DEG2RAD;
    const c = Math.abs(Math.cos(yaw));
    const s = Math.abs(Math.sin(yaw));
    const hx = (w.width * c + w.depth * s) / 2;
    const hz = (w.width * s + w.depth * c) / 2;
    const y0 = w.y ?? 0;
    return {
      kind,
      aabb: { min: { x: w.x - hx, y: y0, z: w.z - hz }, max: { x: w.x + hx, y: y0 + w.height, z: w.z + hz } },
    };
  };
  const colliders: ArchWallCollider[] = [
    ...map.walls.map((w) => toCol(w, 'wall')),
    ...map.covers.filter((c) => c.prop === 'rail').map((c) => toCol(c, 'rail')),
  ];
  const doors: ArchDoorLike[] = map.doors.map((d) => ({ sillY: d.y ?? 0, centerX: d.x, centerZ: d.z }));
  const out = detectArchOpenings(map.rooms, colliders, doors, map.windows);
  mapArchCache.set(map, out);
  return out;
}
