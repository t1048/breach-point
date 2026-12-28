import type { DoorDef, MapData, RoomDef, StairDef } from '../../src/core/types';
import { collectFloorLevels } from '../../src/ui/Minimap';
import { detectMapArchOpenings } from '../../src/world/archOpenings';
import type { MapReviewIssue, MapReviewStats } from './types';

const DEG2RAD = Math.PI / 180;
const FLOOR_TOLERANCE_M = 1.5;
const ROOM_ACCESS_MARGIN_M = 1.2;
const SPAWN_ROOM_PAD_M = 0.1;
const DOOR_TOUCH_MARGIN_M = 0.45;
const STAIR_CORE_MIN_DIST_M = 4.0;
const LARGE_ROOM_MIN_AREA_M2 = 30;
const EFFECTIVE_COVER_MIN_HEIGHT_M = 0.5;
const PRIVATE_ROOM_RE = /(bedroom|bathroom|restroom|closet|ensuite)/i;
const CORRIDOR_HALL_RE = /(corridor|hall(?:_|\b)|hallway|grand_hall)/i;
const FACILITY_MOTIFS = new Set(['hospital', 'bank', 'office', 'warehouse', 'clubhouse', 'embassy', 'diner', 'datacenter', 'motel', 'museum', 'biolab', 'supermarket', 'cargo_ship', 'ferry', 'cruise_liner', 'hotel']);
const RESIDENTIAL_ONLY_PROPS = new Set([
  'bed',
  'bathtub',
  'shoe_cabinet',
  'tv_board',
  'wardrobe',
  'fridge',
  'island',
]);
/** 施設モチーフでも実物がある家具（業務用冷蔵庫のある厨房など）。 */
const MOTIF_ALLOWED_PROPS: Readonly<Record<string, ReadonlySet<string>>> = {
  diner: new Set(['fridge']),
  // モーテルの客室には実物のベッド・テレビ台・浴槽・クローゼットがある
  motel: new Set(['bed', 'tv_board', 'bathtub', 'wardrobe']),
  // 貨物船の調理室の冷蔵庫・船長室のベッド
  cargo_ship: new Set(['bed', 'fridge']),
  // 客船の客室のベッド・テレビ台・クローゼットと、厨房の冷蔵庫
  ferry: new Set(['bed', 'tv_board', 'wardrobe', 'fridge']),
  cruise_liner: new Set(['bed', 'tv_board', 'wardrobe', 'fridge']),
  // ホテルの客室のベッド・テレビ台・クローゼットと、厨房の冷蔵庫
  hotel: new Set(['bed', 'tv_board', 'wardrobe', 'fridge']),
};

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

function isInsideRoomXZ(room: RoomDef, x: number, z: number): boolean {
  return Math.abs(x - room.x) <= room.width / 2 && Math.abs(z - room.z) <= room.depth / 2;
}

function findRoomAt(rooms: readonly RoomDef[], x: number, z: number, floorY: number, indoorOnly = false): RoomDef | undefined {
  let best: RoomDef | undefined;
  let bestArea = Infinity;
  for (const r of rooms) {
    if (indoorOnly && r.outdoor) continue;
    if (Math.abs((r.floorY ?? 0) - floorY) >= 1.3) continue;
    if (!isInsideRoomXZ(r, x, z)) continue;
    const area = r.width * r.depth;
    if (area < bestArea) {
      bestArea = area;
      best = r;
    }
  }
  return best;
}

function splitDoorIdSides(
  str: string,
  roomMap: ReadonlyMap<string, RoomDef>,
): { a: string; b: string; exactBoth: boolean } | null {
  let bestExact: { a: string; b: string; score: number } | null = null;
  let bestPartial: { a: string; b: string; score: number } | null = null;

  for (let i = 1; i < str.length - 1; i++) {
    if (str[i] !== '_') continue;
    const a = str.slice(0, i);
    const b = str.slice(i + 1);
    const aKnown = a === 'exterior' || roomMap.has(a);
    const bKnown = b === 'exterior' || roomMap.has(b);
    if (aKnown && bKnown) {
      const score = a.length + b.length;
      if (!bestExact || score > bestExact.score) {
        bestExact = { a, b, score };
      }
    } else if (roomMap.has(a) || roomMap.has(b)) {
      const score = (roomMap.has(a) ? a.length : 0) + (roomMap.has(b) ? b.length : 0);
      if (!bestPartial || score > bestPartial.score) {
        bestPartial = { a, b, score };
      }
    }
  }
  if (bestExact) return { a: bestExact.a, b: bestExact.b, exactBoth: true };
  if (bestPartial) return { a: bestPartial.a, b: bestPartial.b, exactBoth: false };
  return null;
}

function parseDoorRoomPair(
  door: DoorDef,
  roomMap: ReadonlyMap<string, RoomDef>,
): { a: string; b: string; exactBoth: boolean } | null {
  if (!door.id.startsWith('door_')) return null;
  const rest = door.id.slice('door_'.length);
  const direct = splitDoorIdSides(rest, roomMap);
  const stripped = rest.replace(/_\d+$/, '');
  if (stripped !== rest) {
    const fromStripped = splitDoorIdSides(stripped, roomMap);
    if (fromStripped && (!direct || (!direct.exactBoth && fromStripped.exactBoth))) {
      return fromStripped;
    }
  }
  return direct;
}

function isExteriorDoor(
  door: DoorDef,
  rooms: readonly RoomDef[],
  roomMap: ReadonlyMap<string, RoomDef>,
): boolean {
  const parsed = parseDoorRoomPair(door, roomMap);
  if (parsed) {
    const ra = roomMap.get(parsed.a);
    const rb = roomMap.get(parsed.b);
    if (ra && rb) {
      return Boolean(ra.outdoor) !== Boolean(rb.outdoor);
    }
    if (ra && !ra.outdoor && (parsed.b === 'exterior' || !roomMap.has(parsed.b))) {
      return true;
    }
    if (rb && !rb.outdoor && (parsed.a === 'exterior' || !roomMap.has(parsed.a))) {
      return true;
    }
    return false;
  }

  const dy = door.y ?? 0;
  const touching = rooms.filter(
    (r) => Math.abs((r.floorY ?? 0) - dy) < FLOOR_TOLERANCE_M && distToRoomRect(r, door.x, door.z) <= DOOR_TOUCH_MARGIN_M,
  );
  const indoorCount = touching.filter((r) => !r.outdoor).length;
  const outdoorCount = touching.filter((r) => r.outdoor === true).length;
  if (indoorCount >= 1 && outdoorCount >= 1) return true;
  if (indoorCount === 1 && outdoorCount === 0) return true;
  return false;
}

function isRoomCoveredByStair(room: RoomDef, stairs: readonly StairDef[]): boolean {
  const rfy = room.floorY ?? 0;
  const rMinX = room.x - room.width / 2;
  const rMaxX = room.x + room.width / 2;
  const rMinZ = room.z - room.depth / 2;
  const rMaxZ = room.z + room.depth / 2;

  for (const st of stairs) {
    const lowY = st.y ?? 0;
    const highY = lowY + st.steps * st.rise;
    if (rfy < lowY - 1.4 || rfy > highY + 1.4) continue;
    const total = st.steps * st.run;
    const yawRad = st.yaw * DEG2RAD;
    const c = Math.abs(Math.cos(yawRad));
    const s = Math.abs(Math.sin(yawRad));
    const shx = (st.width * c + total * s) / 2;
    const shz = (st.width * s + total * c) / 2;
    if (
      rMinX >= st.x - shx - 0.15 &&
      rMaxX <= st.x + shx + 0.15 &&
      rMinZ >= st.z - shz - 0.15 &&
      rMaxZ <= st.z + shz + 0.15
    ) {
      return true;
    }
  }
  return false;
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

  const roomMap = new Map(map.rooms.map((r) => [r.id, r]));

  // 1. SINGLE_ENTRY_POINT
  if (roomCount > 0) {
    let exteriorDoorCount = 0;
    for (const door of map.doors) {
      if (isExteriorDoor(door, map.rooms, roomMap)) {
        exteriorDoorCount++;
      }
    }
    if (exteriorDoorCount === 1) {
      issues.push({
        severity: 'warning',
        code: 'SINGLE_ENTRY_POINT',
        message: 'Building has only 1 exterior entry door.',
      });
    }
  }

  // 2. EMPTY_FLOOR_NO_SUSPECTS
  const stairs = map.stairs ?? [];
  for (const fy of floorLevels) {
    const floorRooms = map.rooms.filter(
      (r) =>
        !r.outdoor &&
        !r.id.startsWith('core') &&
        Math.abs((r.floorY ?? 0) - fy) < 1.3 &&
        !isRoomCoveredByStair(r, stairs),
    );
    if (floorRooms.length === 0) continue;
    const suspectsOnFloor = map.entities.filter(
      (e) => e.type === 'suspect' && Math.abs((e.y ?? 0) - fy) < 1.3,
    ).length;
    if (suspectsOnFloor === 0) {
      issues.push({
        severity: 'warning',
        code: 'EMPTY_FLOOR_NO_SUSPECTS',
        message: `Floor y=${fy} has ${floorRooms.length} indoor room(s) but 0 suspects.`,
        floorY: fy,
      });
    }
  }

  // 3. ADJACENT_STAIR_CORES
  const coreRooms = map.rooms.filter((r) => r.id.startsWith('core'));
  for (let i = 0; i < coreRooms.length; i++) {
    const a = coreRooms[i]!;
    const aFloorY = a.floorY ?? 0;
    for (let j = i + 1; j < coreRooms.length; j++) {
      const b = coreRooms[j]!;
      const bFloorY = b.floorY ?? 0;
      if (Math.abs(aFloorY - bFloorY) >= 1.3) continue;
      const dx = Math.max(0, Math.abs(a.x - b.x) - (a.width + b.width) / 2);
      const dz = Math.max(0, Math.abs(a.z - b.z) - (a.depth + b.depth) / 2);
      const dist = Math.hypot(dx, dz);
      if (dist < STAIR_CORE_MIN_DIST_M) {
        issues.push({
          severity: 'warning',
          code: 'ADJACENT_STAIR_CORES',
          message: `Stair cores "${a.id}" and "${b.id}" on floor y=${aFloorY} are ${round1(dist)}m apart (< ${STAIR_CORE_MIN_DIST_M}m).`,
          roomId: a.id,
          floorY: aFloorY,
        });
      }
    }
  }

  // 4. PRIVATE_ROOM_THROUGH_TRAFFIC
  for (const room of map.rooms) {
    if (room.outdoor || !PRIVATE_ROOM_RE.test(room.id)) continue;
    const rfy = room.floorY ?? 0;
    let connectionCount = 0;
    const connectedRoomIds = new Set<string>();

    for (const d of map.doors) {
      if (Math.abs((d.y ?? 0) - rfy) >= FLOOR_TOLERANCE_M) continue;
      const parsed = parseDoorRoomPair(d, roomMap);
      if (parsed) {
        if (parsed.a === room.id) {
          connectionCount++;
          connectedRoomIds.add(parsed.b);
        } else if (parsed.b === room.id) {
          connectionCount++;
          connectedRoomIds.add(parsed.a);
        }
        continue;
      }
      if (distToRoomRect(room, d.x, d.z) <= DOOR_TOUCH_MARGIN_M) {
        const others = map.rooms.filter(
          (o) =>
            o.id !== room.id &&
            Math.abs((o.floorY ?? 0) - rfy) < FLOOR_TOLERANCE_M &&
            distToRoomRect(o, d.x, d.z) <= DOOR_TOUCH_MARGIN_M,
        );
        connectionCount++;
        if (others.length > 0) {
          for (const o of others) connectedRoomIds.add(o.id);
        } else {
          connectedRoomIds.add('exterior');
        }
      }
    }

    for (const a of arches) {
      if (Math.abs((a.y ?? 0) - rfy) >= FLOOR_TOLERANCE_M) continue;
      const nx = Math.sin(a.yaw * DEG2RAD);
      const nz = Math.cos(a.yaw * DEG2RAD);
      const r1 = findRoomAt(map.rooms, a.x + nx * 0.25, a.z + nz * 0.25, rfy, true);
      const r2 = findRoomAt(map.rooms, a.x - nx * 0.25, a.z - nz * 0.25, rfy, true);
      if (r1 && r2 && r1.id !== r2.id) {
        if (r1.id === room.id) {
          connectionCount++;
          connectedRoomIds.add(r2.id);
        } else if (r2.id === room.id) {
          connectionCount++;
          connectedRoomIds.add(r1.id);
        }
      } else if (distToRoomRect(room, a.x, a.z) <= 0.25) {
        const others = map.rooms.filter(
          (o) =>
            o.id !== room.id &&
            !o.outdoor &&
            Math.abs((o.floorY ?? 0) - rfy) < FLOOR_TOLERANCE_M &&
            distToRoomRect(o, a.x, a.z) <= 0.25,
        );
        if (others.length > 0) {
          connectionCount++;
          for (const o of others) connectedRoomIds.add(o.id);
        }
      }
    }

    if (connectionCount >= 2 && connectedRoomIds.size >= 2) {
      issues.push({
        severity: 'warning',
        code: 'PRIVATE_ROOM_THROUGH_TRAFFIC',
        message: `Private room "${room.id}" (${room.name}) has ${connectionCount} connections across ${connectedRoomIds.size} rooms (${[...connectedRoomIds].join(', ')}).`,
        roomId: room.id,
        floorY: rfy,
      });
    }
  }

  // 5. UNFURNISHED_LARGE_ROOM
  for (const room of map.rooms) {
    if (room.outdoor || room.id.startsWith('core') || room.id.startsWith('stair') || CORRIDOR_HALL_RE.test(room.id)) continue;
    const area = room.width * room.depth;
    if (area < LARGE_ROOM_MIN_AREA_M2) continue;
    const rfy = room.floorY ?? 0;
    const effectiveCoverCount = map.covers.filter(
      (c) =>
        c.prop !== 'lamp' &&
        c.height >= EFFECTIVE_COVER_MIN_HEIGHT_M &&
        Math.abs((c.y ?? 0) - rfy) < 1.3 &&
        isInsideRoomXZ(room, c.x, c.z),
    ).length;
    if (effectiveCoverCount === 0) {
      issues.push({
        severity: 'warning',
        code: 'UNFURNISHED_LARGE_ROOM',
        message: `Large indoor room "${room.id}" (${room.name}, ${round1(area)}m²) on floor y=${rfy} has no effective cover.`,
        roomId: room.id,
        floorY: rfy,
      });
    }
  }

  // 6. MOTIF_FURNITURE_MISMATCH
  if (map.motif && FACILITY_MOTIFS.has(map.motif)) {
    const mismatchByRoom = new Map<string, { roomId?: string; floorY: number; props: Set<string> }>();
    for (const c of map.covers) {
      if (!c.prop || !RESIDENTIAL_ONLY_PROPS.has(c.prop) || MOTIF_ALLOWED_PROPS[map.motif]?.has(c.prop)) continue;
      const cy = c.y ?? 0;
      const room = findRoomAt(map.rooms, c.x, c.z, cy);
      const floorY = room ? (room.floorY ?? 0) : cy;
      const key = `${room?.id ?? '__unassigned__'}@${floorY}`;
      let entry = mismatchByRoom.get(key);
      if (!entry) {
        entry = {
          ...(room ? { roomId: room.id } : {}),
          floorY,
          props: new Set<string>(),
        };
        mismatchByRoom.set(key, entry);
      }
      entry.props.add(c.prop);
    }
    for (const entry of mismatchByRoom.values()) {
      const propList = [...entry.props].join(', ');
      issues.push({
        severity: 'warning',
        code: 'MOTIF_FURNITURE_MISMATCH',
        message: `Facility motif "${map.motif}" contains residential furniture (${propList})${entry.roomId ? ` in "${entry.roomId}"` : ''}.`,
        ...(entry.roomId ? { roomId: entry.roomId } : {}),
        floorY: entry.floorY,
      });
    }
  }

  return { stats, issues };
}
