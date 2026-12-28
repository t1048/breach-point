import type { MapData } from '../core/types';

/** これより遠い装甲車は、降りる場面に使わない（m） */
const MAX_DIST = 12;

/** 突入の演出で隊員が降りる装甲車（開始位置に最も近いもの）の map.vehicles の番号。地上の突入口でなければ -1 */
export function entryTruckIndex(map: MapData): number {
  const entry = map.entryPoints?.find((e) => e.id === map.activeEntryId);
  if (entry?.method !== 'ground') return -1;
  let index = -1;
  let near = MAX_DIST;
  (map.vehicles ?? []).forEach((v, i) => {
    const d = Math.hypot(v.x - map.playerSpawn.x, v.z - map.playerSpawn.z);
    if (v.kind === 'armored_truck' && d < near) {
      near = d;
      index = i;
    }
  });
  return index;
}
