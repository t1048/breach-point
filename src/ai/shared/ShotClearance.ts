import type { Vec3 } from '../../core/types';
import { collidersNear } from '../../world/ColliderIndex';
import type { AABB, Collider } from '../../world/WorldBuilder';
import { segmentHitsAABB, type XZ } from './SquadRoute';

/** 自分が裏にいる盾とみなす、銃口からの距離(m) */
const OWN_COVER_REACH = 2;
/** 弾の散り（円錐の半角）のうち、下と左右に見込む割合 */
const SPREAD_SHARE = 0.7;
/** 横へ出る余裕に足していく距離(m)。相手が近いほど斜めに狙うので、端から遠くへ出ないと角に当たる */
const STEP_OUT_EXTRA: readonly number[] = [0, 0.4, 0.8, 1.2];
const DEG2RAD = Math.PI / 180;

/**
 * 銃口のすぐ先で弾を止める立てこもりの盾（自分が裏にいるもの）。無ければ null。
 * ふつうの家具は対象にしない（撃ち合いの間合いと当たり方を変えないため）。
 * 目線は銃口より高いので、相手が見えていても弾は手前の盾の上縁に当たることがある。散りの分だけ下と左右も見る。
 */
export function ownCoverBlocking(colliders: readonly Collider[], muzzle: Vec3, aim: Vec3, spreadDeg: number): AABB | null {
  const dx = aim.x - muzzle.x;
  const dy = aim.y - muzzle.y;
  const dz = aim.z - muzzle.z;
  const flat = Math.hypot(dx, dz);
  if (flat < 1e-3) return null;
  const k = Math.min(1, OWN_COVER_REACH / flat);
  const end = { x: muzzle.x + dx * k, y: muzzle.y + dy * k, z: muzzle.z + dz * k };
  // 散りの下側の左右の端（盾の上縁と、横へ出たときの角の両方をかすめないか）
  const off = Math.tan(spreadDeg * SPREAD_SHARE * DEG2RAD) * flat * k;
  const sx = (-dz / flat) * off;
  const sz = (dx / flat) * off;
  const left = { x: end.x + sx, y: end.y - off, z: end.z + sz };
  const right = { x: end.x - sx, y: end.y - off, z: end.z - sz };
  const near = collidersNear(
    colliders,
    Math.min(muzzle.x, end.x) - off,
    Math.min(muzzle.z, end.z) - off,
    Math.max(muzzle.x, end.x) + off,
    Math.max(muzzle.z, end.z) + off,
  );
  for (const c of near) {
    if (!c.siegeShield) continue;
    if (segmentHitsAABB(c.aabb, muzzle, end) || segmentHitsAABB(c.aabb, muzzle, left) || segmentHitsAABB(c.aabb, muzzle, right)) return c.aabb;
  }
  return null;
}

/** 盾 a の左右の端から margin 以上外へ出た点（近い順）。at から相手への向きに直交して動く。 */
export function stepOutPoints(a: AABB, at: XZ, aim: XZ, margin: number): XZ[] {
  const dx = aim.x - at.x;
  const dz = aim.z - at.z;
  const l = Math.hypot(dx, dz) || 1;
  const lx = -dz / l;
  const lz = dx / l;
  const center = ((a.min.x + a.max.x) / 2 - at.x) * lx + ((a.min.z + a.max.z) / 2 - at.z) * lz;
  const reach = (Math.abs(lx) * (a.max.x - a.min.x) + Math.abs(lz) * (a.max.z - a.min.z)) / 2 + margin;
  return STEP_OUT_EXTRA.flatMap((e) => [center + reach + e, center - reach - e])
    .sort((p, q) => Math.abs(p) - Math.abs(q))
    .map((s) => ({ x: at.x + lx * s, z: at.z + lz * s }));
}
