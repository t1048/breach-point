import type { MapData, RoomDef } from '../../src/core/types';
import { collectFloorLevels } from '../../src/ui/Minimap';
import { detectMapArchOpenings } from '../../src/world/archOpenings';
import type { MapReviewIssue, MapReviewStats } from './types';

const DEG2RAD = Math.PI / 180;
const FLOOR_TOLERANCE_M = 1.5;
const ROOM_ACCESS_MARGIN_M = 1.2;
const SPAWN_ROOM_PAD_M = 0.1;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function distToRoomRect(room: RoomDef, px: number, pz: number): number {
  const dx = Math.max(0, Math.abs(px - room.x) - room.width / 2);
  const dz = Math.max(0, Math.abs(pz - room.z) - room.depth / 2);
  return Math.hypot(dx, dz);
}

function computeFootprint(map: MapData): { footprintWidth: number; footprintDepth: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const expand = (x: number, z: number, hx: number, hz: number): void => {
    if (x - hx < minX) minX = x - hx;
    if (x + hx > maxX) maxX = x + hx;
    if (z - hz < minZ) minZ = z - hz;
    if (z + hz > maxZ) maxZ = z + hz;
  };

  for (const r of map.rooms) {
    expand(r.x, r.z, r.width / 2, r.depth / 2);
  }
  for (const w of map.walls) {
    const yaw = (w.yaw ?? 0) * DEG2RAD;
    const c = Math.abs(Math.cos(yaw));
    const s = Math.abs(Math.sin(yaw));
    const hx = (w.width * c + w.depth * s) / 2;
    const hz = (w.width * s + w.depth * c) / 2;
    expand(w.x, w.z, hx, hz);
  }

  const bboxWidth = Number.isFinite(minX) ? maxX - minX : 0;
  const bboxDepth = Number.isFinite(minZ) ? maxZ - minZ : 0;
  return {
    footprintWidth: round1(Math.max(map.floor.width, bboxWidth)),
    footprintDepth: round1(Math.max(map.floor.depth, bboxDepth)),
  };
}

function collectStairEndpoints(map: MapData): Array<{ x: number; z: number; y: number }> {
  const endpoints: Array<{ x: number; z: number; y: number }> = [];
  for (const st of map.stairs ?? []) {
    const yawRad = st.yaw * DEG2RAD;
    const fx = -Math.sin(yawRad);
    const fz = -Math.cos(yawRad);
    const reach = (st.steps * st.run) / 2;
    const lowY = st.y ?? 0;
    const highY = lowY + st.steps * st.rise;
    endpoints.push(
      { x: st.x - fx * reach, z: st.z - fz * reach, y: lowY },
      { x: st.x + fx * reach, z: st.z + fz * reach, y: highY },
    );
  }
  return endpoints;
}

function isSpawnInAnyRoom(map: MapData): boolean {
  const sp = map.playerSpawn;
  return map.rooms.some(
    (r) =>
      Math.abs((r.floorY ?? 0) - sp.y) <= FLOOR_TOLERANCE_M &&
      Math.abs(sp.x - r.x) <= r.width / 2 + SPAWN_ROOM_PAD_M &&
      Math.abs(sp.z - r.z) <= r.depth / 2 + SPAWN_ROOM_PAD_M,
  );
}

function isSpawnInFloorBounds(map: MapData): boolean {
  const sp = map.playerSpawn;
  return Math.abs(sp.x) <= map.floor.width / 2 && Math.abs(sp.z) <= map.floor.depth / 2;
}

/**
 * 生成済みマップの統計情報と自動チェック結果を返す。
 */
export function analyzeGeneratedMap(map: MapData): { stats: MapReviewStats; issues: MapReviewIssue[] } {
  const floorLevels = collectFloorLevels(map);
  const floorCount = floorLevels.length;
  const roomCount = map.rooms.length;
  let outdoorRoomCount = 0;
  let indoorAreaSum = 0;
  for (const r of map.rooms) {
    if (r.outdoor === true) {
      outdoorRoomCount++;
    } else {
      indoorAreaSum += r.width * r.depth;
    }
  }
  const totalRoomArea = round1(indoorAreaSum);
  const { footprintWidth, footprintDepth } = computeFootprint(map);

  const doorCount = map.doors.length;
  const lockedDoorCount = map.doors.filter((d) => d.locked).length;
  const doubleDoorCount = map.doors.filter((d) => d.double === true).length;
  const windowCount = map.windows.length;
  const stairCount = (map.stairs ?? []).length;
  const coverCount = map.covers.length;
  const suspectCount = map.entities.filter((e) => e.type === 'suspect').length;
  const civilianCount = map.entities.filter((e) => e.type === 'civilian').length;
  const allyCount = map.allies.length;
  const itemCount = (map.items ?? []).length;

  const stats: MapReviewStats = {
    floorCount,
    floorLevels,
    roomCount,
    outdoorRoomCount,
    totalRoomArea,
    footprintWidth,
    footprintDepth,
    doorCount,
    lockedDoorCount,
    doubleDoorCount,
    windowCount,
    stairCount,
    coverCount,
    suspectCount,
    civilianCount,
    allyCount,
    itemCount,
  };

  const issues: MapReviewIssue[] = [];

  if (roomCount === 0) {
    issues.push({
      severity: 'error',
      code: 'NO_ROOMS',
      message: 'Map contains no rooms.',
    });
  }

  if (suspectCount === 0) {
    issues.push({
      severity: 'warning',
      code: 'NO_SUSPECTS',
      message: 'Map contains no suspects.',
    });
  }

  if (floorCount > 1 && stairCount === 0) {
    issues.push({
      severity: 'warning',
      code: 'MISSING_STAIRS',
      message: `Map has ${floorCount} floor levels but no stairs.`,
    });
  }

  if (!isSpawnInAnyRoom(map) && !isSpawnInFloorBounds(map)) {
    issues.push({
      severity: 'warning',
      code: 'SPAWN_OUTSIDE_BOUNDS',
      message: `Player spawn (${map.playerSpawn.x}, ${map.playerSpawn.y}, ${map.playerSpawn.z}) is outside all rooms and floor bounds.`,
    });
  }

  const arches = detectMapArchOpenings(map);
  const stairEndpoints = collectStairEndpoints(map);
  const accessPoints: Array<{ x: number; z: number; y: number }> = [
    ...map.doors.map((d) => ({ x: d.x, z: d.z, y: d.y ?? 0 })),
    ...arches.map((a) => ({ x: a.x, z: a.z, y: a.y ?? 0 })),
    ...stairEndpoints,
  ];

  for (const room of map.rooms) {
    if (room.outdoor) continue;
    const roomFloorY = room.floorY ?? 0;
    const hasAccess = accessPoints.some(
      (pt) =>
        Math.abs(pt.y - roomFloorY) < FLOOR_TOLERANCE_M &&
        distToRoomRect(room, pt.x, pt.z) <= ROOM_ACCESS_MARGIN_M,
    );
    if (!hasAccess) {
      issues.push({
        severity: 'warning',
        code: 'ISOLATED_ROOM',
        message: `Indoor room "${room.id}" (${room.name}) on floor y=${roomFloorY} has no door, arch, or stair within ${ROOM_ACCESS_MARGIN_M}m.`,
        roomId: room.id,
        floorY: roomFloorY,
      });
    }
  }

  return { stats, issues };
}
