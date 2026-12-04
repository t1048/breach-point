import type { MirrorConfig, Vec3 } from '../../../core/types';
import { hasLineOfSight } from '../../../weapons/Flashbang';
import type { Collider } from '../../../world/WorldBuilder';

const DEG2RAD = Math.PI / 180;

export interface MirrorCandidate {
  id: string;
  kind: 'suspect' | 'civilian';
  armed: boolean;
  /** 胸の位置 */
  chest: Vec3;
}

export interface MirrorScanInput {
  doorCenter: { x: number; z: number };
  /** 部屋の内側（向こう側）へ向かう単位ベクトル */
  far: { x: number; z: number };
  sillY: number;
  candidates: readonly MirrorCandidate[];
  cfg: MirrorConfig;
  colliders: readonly Collider[];
  rand?: () => number;
}

export interface MirrorScanResult {
  seen: MirrorCandidate[];
  missed: MirrorCandidate[];
}

/**
 * 敵 SWAT 隊員のドア下ミラー確認。
 * 固定視野（ドア中心から向こう側へ halfFovDeg）内・視線が通る接触を拾うが、
 * 視線中心線から centerBandM より外れた接触は missChance で見落とす。
 */
export function scanMirrorContacts(inp: MirrorScanInput): MirrorScanResult {
  const rand = inp.rand ?? Math.random;
  const seen: MirrorCandidate[] = [];
  const missed: MirrorCandidate[] = [];
  const tip: Vec3 = {
    x: inp.doorCenter.x + inp.far.x * 0.1,
    y: inp.sillY + 0.1,
    z: inp.doorCenter.z + inp.far.z * 0.1,
  };
  const cosHalf = Math.cos(inp.cfg.halfFovDeg * DEG2RAD);
  for (const c of inp.candidates) {
    const dx = c.chest.x - inp.doorCenter.x;
    const dz = c.chest.z - inp.doorCenter.z;
    const dist = Math.hypot(dx, dz);
    if (dist > inp.cfg.range) continue;
    const along = dx * inp.far.x + dz * inp.far.z;
    if (along <= 0.05) continue;
    if (dist > 0.01 && along / dist < cosHalf) continue;
    if (!hasLineOfSight(inp.colliders, tip, c.chest)) continue;
    const lateral = Math.abs(dx * -inp.far.z + dz * inp.far.x);
    if (lateral > inp.cfg.centerBandM && rand() < inp.cfg.missChance) {
      missed.push(c);
      continue;
    }
    seen.push(c);
  }
  return { seen, missed };
}
