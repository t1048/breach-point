import type { MapData } from '../core/types';

export interface DeckAxes {
  /** 甲板の中心と高さ */
  centre: { x: number; y: number; z: number };
  /** 船首へ向かう単位ベクトル（甲板の扉がある辺の反対側） */
  bow: { x: number; z: number };
  /** 海へ向かう単位ベクトル（岸壁の反対側。船首と直交する） */
  sea: { x: number; z: number };
  /** 甲板の、船首の向きの半分の長さ */
  halfLong: number;
}

/** ヘリで降りる船の甲板の向き。甲板の突入口が無ければ null */
export function deckAxes(map: MapData): DeckAxes | null {
  const entry = map.entryPoints?.find((e) => e.zone === 'deck');
  if (!entry) return null;
  const sp = entry.spawn;
  const room = map.rooms.find(
    (r) => r.outdoor && Math.abs((r.floorY ?? 0) - sp.y) < 0.3 && Math.abs(sp.x - r.x) <= r.width / 2 && Math.abs(sp.z - r.z) <= r.depth / 2,
  );
  if (!room) return null;
  const dx = entry.target.x - room.x;
  const dz = entry.target.z - room.z;
  // 扉が付いている辺（甲板の縁に最も近い軸）
  const alongX = room.width / 2 - Math.abs(dx) < room.depth / 2 - Math.abs(dz);
  const bow = alongX ? { x: dx > 0 ? -1 : 1, z: 0 } : { x: 0, z: dz > 0 ? -1 : 1 };
  const quay = map.entryPoints!.find((e) => e.kind === 'front')?.spawn ?? { x: 0, z: 0 };
  const side = (room.x - quay.x) * -bow.z + (room.z - quay.z) * bow.x >= 0 ? 1 : -1;
  return {
    centre: { x: room.x, y: sp.y, z: room.z },
    bow,
    sea: { x: -bow.z * side + 0, z: bow.x * side + 0 },
    halfLong: (alongX ? room.width : room.depth) / 2,
  };
}
