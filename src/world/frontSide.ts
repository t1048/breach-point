import type { MapData, RoomDef } from '../core/types';

/** 敷地の 1 辺。n は外向き法線、half は敷地中心から縁まで */
interface SideLike {
  nx: number;
  nz: number;
  half: number;
}

/** 岸壁の部屋 ID（船の生成器が付ける） */
const PIER_ID = 'pier';

/** 部屋の、向き (nx, nz) に沿った範囲 */
function spanAlong(r: RoomDef, nx: number, nz: number): { lo: number; hi: number } {
  const c = r.x * nx + r.z * nz;
  const h = (nx !== 0 ? r.width : r.depth) / 2;
  return { lo: c - h, hi: c + h };
}

/**
 * 正面（突入側）の辺。船は岸壁の部屋が船体のどちら側に接しているかで決め、ほかの建物は開始位置に最も近い辺とする。
 * 船でも開始位置で決めると、タラップが船首に寄ったとき船首側の辺を岸壁と取り違え、海と待機エリアが 90 度ずれる。
 * sides は 4 辺。待機エリアで敷地を広げた後でも結果は変わらない（船の場合）。
 */
export function frontSideOf<S extends SideLike>(map: Pick<MapData, 'rooms'>, sides: readonly S[], start: { x: number; z: number }): S {
  const pier = map.rooms.find((r) => r.id === PIER_ID);
  if (pier) {
    const hull = map.rooms.filter((r) => r !== pier);
    const side = sides.find((s) => hull.length > 0 && spanAlong(pier, s.nx, s.nz).lo >= Math.max(...hull.map((r) => spanAlong(r, s.nx, s.nz).hi)) - 0.01);
    if (side) return side;
  }
  let best = sides[0]!;
  let bestD = Infinity;
  for (const s of sides) {
    const d = s.half - (start.x * s.nx + start.z * s.nz);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
