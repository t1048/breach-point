/**
 * モジュラー建物 × モチーフの構造メトリクス（docs/design/modular-motif-structure.md §10 の受け入れ指標）。
 *
 * - 生成はすべて決定論的（固定シード列 × モチーフ明示指定）。Math.random は使わない。
 * - 生成パイプラインは generator/index.ts の generateMap と同じ順序（generateModularMapWithMeta →
 *   dressWithMotif → applyMotifScenes）。ブリーフィング文の再構成だけ省く（構造には影響しない）。
 * - 製品コードは変更しない。後続の実装ワーカーはこのヘルパの戻り値に閾値を当てて改善を検査する。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGeneratorTemplate } from '../../../src/core/DataLoader';
import type { BoxDef, GeneratedMapRaw, ModularGeneratorTemplate, MotifId, RoomDef } from '../../../src/core/types';
import { dressWithMotif, roleOf } from '../../../src/world/Motif';
import { applyMotifScenes } from '../../../src/world/MotifScenes';
import { generateModularMapWithMeta, type ModularGenerationMeta } from '../../../src/world/generator/ModularGenerator';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export type SizeId = 'house_compact' | 'house' | 'embassy';
export const SIZES: readonly SizeId[] = ['house_compact', 'house', 'embassy'];
const MAP_ID: Record<SizeId, string> = { house_compact: 'random_small', house: 'random_house', embassy: 'random_embassy' };
const STAGE_OF: Record<SizeId, string> = { house_compact: 'random_small', house: 'random_house', embassy: 'random_embassy' };

/** MotifScenes.HALL_NAME の写し（非公開定数のため。名前が変わったらここも直す）。 */
export const HALL_NAME: Partial<Record<MotifId, string>> = {
  hospital: 'メインホール',
  clubhouse: 'メインラウンジ',
  bank: '窓口ホール',
  office: 'ロビー',
  warehouse: '荷捌きホール',
  embassy: 'レセプションホール',
  japanese_house: '座敷',
  diner: 'メインダイニング',
  datacenter: 'メインサーバーホール',
  motel: 'フロントロビー',
  museum: 'メインギャラリー',
  biolab: 'メイン実験ホール',
};

/** 目玉家具（1-3）。どれか 1 つの prop がホール内にあれば「あり」。グループは AND。 */
export const SIGNATURE_PROPS: Partial<Record<MotifId, readonly (readonly string[])[]>> = {
  clubhouse: [['piano'], ['bar']],
  bank: [['teller_line', 'teller']],
  diner: [['booth_seat'], ['order_counter']],
  hospital: [['nurse_station', 'reception_desk']],
};

/**
 * 開放階段（3-2）の対象として設計書が提案する施設モチーフ（製品側の定数が入ったらそちらと一致させる）。
 * 住宅系（residence / japanese_house）・倉庫・モーテル・ダイナーは含めない。
 */
export const OPEN_STAIR_MOTIFS: ReadonlySet<MotifId> = new Set<MotifId>(['hospital', 'embassy', 'bank', 'clubhouse', 'office', 'datacenter', 'museum', 'biolab']);

/** テンプレートの approachFurniture 由来（モチーフ固有ではない）屋外小道具。実行時は各テンプレートの site.approachFurniture の id も除外する */
const TEMPLATE_APPROACH_PROPS = new Set(['car', 'planter']);

export interface Sample {
  size: SizeId;
  motif: MotifId;
  seed: number;
  map: GeneratedMapRaw;
  meta: ModularGenerationMeta;
}

export interface MetricsOptions {
  seeds: number;
  /** 既定: stages.json の各サイズのモチーフ表 + 比較基準の residence */
  motifsBySize?: Partial<Record<SizeId, readonly MotifId[]>>;
  seedBase?: number;
}

function readJson(rel: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as unknown;
}

const tplCache = new Map<SizeId, ModularGeneratorTemplate>();
export function loadTemplate(size: SizeId): ModularGeneratorTemplate {
  const hit = tplCache.get(size);
  if (hit) return hit;
  const tpl = validateGeneratorTemplate(readJson(`public/data/generators/${size}.json`), `${size}.json`);
  if (tpl.type !== 'modular') throw new Error(`${size} is not modular`);
  tplCache.set(size, tpl);
  return tpl;
}

export function doorLeafHeight(): number {
  const d = readJson('public/data/doors.json') as { height: number };
  return d.height;
}

export function stageMotifs(size: SizeId): MotifId[] {
  const s = readJson('public/data/stages.json') as { stages: { id: string; variants?: { generator: string; motifs?: Record<string, number> }[] }[] };
  const st = s.stages.find((x) => x.id === STAGE_OF[size]);
  const v = st?.variants?.find((x) => x.generator === size);
  const ids = Object.keys(v?.motifs ?? {}) as MotifId[];
  if (!ids.includes('residence')) ids.push('residence');
  return ids;
}

export function seedList(n: number, base = 1009): number[] {
  return Array.from({ length: n }, (_, i) => (base + i * 7919) >>> 0);
}

export function generateSample(size: SizeId, motif: MotifId, seed: number, leaf = doorLeafHeight()): Sample {
  const tpl = loadTemplate(size);
  const res = generateModularMapWithMeta(tpl, seed, MAP_ID[size], leaf, motif);
  const map = applyMotifScenes(dressWithMotif(res.map, seed, motif));
  return { size, motif, seed, map, meta: res.meta };
}

export function generateSamples(opts: MetricsOptions): Sample[] {
  const leaf = doorLeafHeight();
  const out: Sample[] = [];
  const seeds = seedList(opts.seeds, opts.seedBase);
  for (const size of SIZES) {
    const motifs = opts.motifsBySize?.[size] ?? stageMotifs(size);
    for (const motif of motifs) for (const seed of seeds) out.push(generateSample(size, motif, seed, leaf));
  }
  return out;
}

// ------------------------------------------------------------------ 幾何ユーティリティ

interface Rect { x0: number; z0: number; x1: number; z1: number }
const rectOf = (r: RoomDef): Rect => ({ x0: r.x - r.width / 2, z0: r.z - r.depth / 2, x1: r.x + r.width / 2, z1: r.z + r.depth / 2 });
const boxRect = (b: BoxDef): Rect => {
  const yaw = (((b.yaw ?? 0) % 180) + 180) % 180;
  const swap = Math.abs(yaw - 90) < 1;
  const w = swap ? b.depth : b.width;
  const d = swap ? b.width : b.depth;
  return { x0: b.x - w / 2, z0: b.z - d / 2, x1: b.x + w / 2, z1: b.z + d / 2 };
};
const sameFloor = (a: number, b: number): boolean => Math.abs(a - b) < 0.6;
const inRect = (r: Rect, x: number, z: number, pad = 0): boolean => x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
const baseName = (n: string): string => n.replace(/\d+$/, '') || n;

/** 2D 線分 (ax,az)-(bx,bz) と矩形 r の最短距離。交差・内包時は 0。 */
function distSegToRect(ax: number, az: number, bx: number, bz: number, r: Rect): number {
  const ptDist = (px: number, pz: number): number => {
    const dx = px < r.x0 ? r.x0 - px : px > r.x1 ? px - r.x1 : 0;
    const dz = pz < r.z0 ? r.z0 - pz : pz > r.z1 ? pz - r.z1 : 0;
    return Math.hypot(dx, dz);
  };
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (clip(-dx, ax - r.x0) && clip(dx, r.x1 - ax) && clip(-dz, az - r.z0) && clip(dz, r.z1 - az)) {
    return 0;
  }
  let best = Math.min(ptDist(ax, az), ptDist(bx, bz));
  const len2 = dx * dx + dz * dz;
  const segPtDist = (px: number, pz: number): number => {
    if (len2 < 1e-12) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };
  best = Math.min(
    best,
    segPtDist(r.x0, r.z0),
    segPtDist(r.x1, r.z0),
    segPtDist(r.x0, r.z1),
    segPtDist(r.x1, r.z1),
  );
  return best;
}

/** 点 (x, z) にある全壁（および指定時は prop:'rail' 手すり）の Y 区間和集合が [lo, hi] を隙間なく覆うか。 */
function wallsCoverBand(
  walls: readonly BoxDef[],
  x: number,
  z: number,
  lo: number,
  hi: number,
  rails: readonly BoxDef[] = [],
): boolean {
  const segs: [number, number][] = [];
  for (const w of walls) {
    const y0 = w.y ?? 0;
    const y1 = y0 + w.height;
    if (y1 <= lo + 1e-4 || y0 >= hi - 1e-4) continue;
    if (!inRect(boxRect(w), x, z, 0.02)) continue;
    segs.push([y0, y1]);
  }
  for (const r of rails) {
    const y0 = r.y ?? 0;
    const y1 = y0 + r.height;
    if (y1 <= lo + 1e-4 || y0 >= hi - 1e-4) continue;
    if (!inRect(boxRect(r), x, z, 0.06)) continue;
    segs.push([y0, y1]);
  }
  if (segs.length === 0) return false;
  segs.sort((a, b) => a[0] - b[0]);
  let curLo = segs[0]![0];
  let curHi = segs[0]![1];
  for (let i = 1; i < segs.length; i++) {
    const [a, b] = segs[i]!;
    if (a <= curHi + 0.02) {
      if (b > curHi) curHi = b;
    } else {
      if (curLo <= lo + 0.02 && curHi >= hi - 0.02) return true;
      curLo = a;
      curHi = b;
    }
  }
  return curLo <= lo + 0.02 && curHi >= hi - 0.02;
}

interface SharedEdge { axis: 'x' | 'z'; c: number; lo: number; hi: number }
/** 2 矩形の共有辺（壁厚ぶんの隙間を許容）。axis 'x' は z = c 一定の線で x が lo..hi */
function sharedEdge(a: Rect, b: Rect, tol = 0.35): SharedEdge | null {
  const ox0 = Math.max(a.x0, b.x0);
  const ox1 = Math.min(a.x1, b.x1);
  const oz0 = Math.max(a.z0, b.z0);
  const oz1 = Math.min(a.z1, b.z1);
  if (ox1 - ox0 > 0.3) {
    if (Math.abs(a.z1 - b.z0) <= tol) return { axis: 'x', c: (a.z1 + b.z0) / 2, lo: ox0, hi: ox1 };
    if (Math.abs(b.z1 - a.z0) <= tol) return { axis: 'x', c: (b.z1 + a.z0) / 2, lo: ox0, hi: ox1 };
  }
  if (oz1 - oz0 > 0.3) {
    if (Math.abs(a.x1 - b.x0) <= tol) return { axis: 'z', c: (a.x1 + b.x0) / 2, lo: oz0, hi: oz1 };
    if (Math.abs(b.x1 - a.x0) <= tol) return { axis: 'z', c: (b.x1 + a.x0) / 2, lo: oz0, hi: oz1 };
  }
  return null;
}

const SAMPLE_STEP = 0.1;
/** 目線高（床から）。この高さで壁が無ければ「見通せる」 */
const EYE_LOW = 1.3;
const EYE_HIGH = 1.7;
/** 膝帯（床から）。ここも開いていれば人が通り抜ける・落ちる */
const KNEE_LOW = 0.3;
const KNEE_HIGH = 0.9;

/**
 * 共有辺に沿って SAMPLE_STEP 刻みで、目線帯 [EYE_LOW, EYE_HIGH] を塞ぐ壁（および辺から 0.6m 以内の高さ ≥ 1.3m の cover）が無く、
 * 扉・アーチ開口でもない区間を「見通し開口」とみなし、最長の連続長と合計長を返す（手すり・腰壁・吹き抜けの開放辺の検出用）。
 * unguarded は扉・アーチ以外で膝帯 [KNEE_LOW, KNEE_HIGH] も壁で塞がれていない長さ（転落・すり抜けの穴。常に 0 が期待値）。
 */
function eyeLevelOpenRuns(
  map: GeneratedMapRaw,
  meta: ModularGenerationMeta,
  edge: SharedEdge,
  floorY: number,
): { longest: number; total: number; length: number; unguarded: number } {
  const walls = map.walls.filter((w) => (w.y ?? 0) < floorY + EYE_HIGH && (w.y ?? 0) + w.height > floorY + KNEE_LOW);
  const rails = map.covers.filter(
    (c) => c.prop === 'rail' && (c.y ?? 0) < floorY + EYE_HIGH && (c.y ?? 0) + c.height > floorY + KNEE_LOW,
  );
  const tallCovers = map.covers.filter(
    (c) => c.prop !== 'rail' && c.height >= 1.3 && (c.y ?? 0) < floorY + EYE_HIGH && (c.y ?? 0) + c.height > floorY + EYE_LOW,
  );
  const ops = meta.openings.filter((o) => sameFloor(o.floorY, floorY) && o.axis === edge.axis && Math.abs(o.c - edge.c) < 0.4);
  const covers = (x: number, z: number, lo: number, hi: number): boolean =>
    walls.some((w) => {
      const y0 = w.y ?? 0;
      if (y0 > floorY + lo || y0 + w.height < floorY + hi) return false;
      return inRect(boxRect(w), x, z, 0.02);
    });
  const railGuardsKnee = (x: number, z: number): boolean =>
    rails.some((r) => {
      const y0 = r.y ?? 0;
      if (y0 > floorY + KNEE_LOW || y0 + r.height < floorY + KNEE_HIGH) return false;
      return inRect(boxRect(r), x, z, 0.04);
    });
  const coverBlocksEye = (x: number, z: number): boolean =>
    tallCovers.some((c) => {
      const r = boxRect(c);
      const padX = edge.axis === 'z' ? 0.6 : 0.02;
      const padZ = edge.axis === 'x' ? 0.6 : 0.02;
      return x >= r.x0 - padX && x <= r.x1 + padX && z >= r.z0 - padZ && z <= r.z1 + padZ;
    });
  let longest = 0;
  let total = 0;
  let run = 0;
  let unguarded = 0;
  const n = Math.max(1, Math.floor((edge.hi - edge.lo) / SAMPLE_STEP));
  for (let i = 0; i < n; i++) {
    const along = edge.lo + (i + 0.5) * SAMPLE_STEP;
    const x = edge.axis === 'x' ? along : edge.c;
    const z = edge.axis === 'x' ? edge.c : along;
    const isOpening = ops.some((o) => Math.abs(o.center - along) <= o.width / 2 + 0.05);
    const blocked = isOpening || covers(x, z, EYE_LOW, EYE_HIGH) || coverBlocksEye(x, z);
    if (!isOpening && !covers(x, z, KNEE_LOW, KNEE_HIGH) && !railGuardsKnee(x, z)) unguarded += SAMPLE_STEP;
    if (blocked) {
      run = 0;
    } else {
      run += SAMPLE_STEP;
      total += SAMPLE_STEP;
      longest = Math.max(longest, run);
    }
  }
  return { longest, total, length: edge.hi - edge.lo, unguarded };
}

/**
 * 階段穴（meta.layout.stairCores[].holes）の非接続辺（openDir 以外の 3 辺）が、
 * 壁またはオープン手すり（prop: 'rail'）で膝帯 [KNEE_LOW, KNEE_HIGH] を隙間なくガードされているかを検査し、
 * ガードされていない合計長を返す（常に 0 が期待値）。
 */
function stairHoleUnguardedLength(map: GeneratedMapRaw, meta: ModularGenerationMeta): number {
  const rails = map.covers.filter((c) => c.prop === 'rail');
  const guardedAt = (x: number, z: number, floorY: number): boolean => {
    if (wallsCoverBand(map.walls, x, z, floorY + KNEE_LOW, floorY + KNEE_HIGH)) return true;
    return rails.some((r) => {
      const y0 = r.y ?? 0;
      if (y0 > floorY + KNEE_LOW || y0 + r.height < floorY + KNEE_HIGH) return false;
      return inRect(boxRect(r), x, z, 0.04);
    });
  };
  let unguarded = 0;
  for (const core of meta.layout.stairCores) {
    for (const h of core.holes) {
      const floorY = h.level * meta.storyRise;
      const H = h.rect;
      const sides: { axis: 'x' | 'z'; c: number; lo: number; hi: number; nx: number; nz: number }[] = [];
      if (!(h.openDir.x < -0.5)) sides.push({ axis: 'z', c: H.x0, lo: H.z0, hi: H.z1, nx: -1, nz: 0 });
      if (!(h.openDir.x > 0.5)) sides.push({ axis: 'z', c: H.x1, lo: H.z0, hi: H.z1, nx: 1, nz: 0 });
      if (!(h.openDir.z < -0.5)) sides.push({ axis: 'x', c: H.z0, lo: H.x0, hi: H.x1, nx: 0, nz: -1 });
      if (!(h.openDir.z > 0.5)) sides.push({ axis: 'x', c: H.z1, lo: H.x0, hi: H.x1, nx: 0, nz: 1 });
      for (const side of sides) {
        const n = Math.max(1, Math.floor((side.hi - side.lo) / SAMPLE_STEP));
        for (let i = 0; i < n; i++) {
          const along = side.lo + (i + 0.5) * SAMPLE_STEP;
          const px = (side.axis === 'x' ? along : side.c) + side.nx * 0.06;
          const pz = (side.axis === 'x' ? side.c : along) + side.nz * 0.06;
          if (!guardedAt(px, pz, floorY)) unguarded += SAMPLE_STEP;
        }
      }
    }
  }
  return unguarded;
}

/**
 * NAV-1b: 階段コア境界のうち、室内側 0.6m 帯が同階から上る flight の平面と交わる区間で、
 * 境界に壁があるにもかかわらず（＝壁なしオープン階段ではなく腰壁くり抜き等）、
 * その位置の段上面 h(s) に対し [h+KNEE_LOW, h+KNEE_HIGH] が壁で覆われていない長さ。
 * （壁なしオープン階段は WorldBuilder.addStair の両脇 rail コライダ＋手すりで保護される）
 */
function flightSideUnguarded(
  map: GeneratedMapRaw,
  core: RoomDef,
  edge: SharedEdge,
  floorY: number,
): number {
  const flights = (map.stairs ?? []).filter((f) => sameFloor(f.y ?? 0, floorY));
  if (flights.length === 0) return 0;
  const rails = map.covers.filter((c) => c.prop === 'rail');
  const nx = edge.axis === 'z' ? (core.x > edge.c ? 1 : -1) : 0;
  const nz = edge.axis === 'x' ? (core.z > edge.c ? 1 : -1) : 0;
  let unguarded = 0;
  const n = Math.max(1, Math.floor((edge.hi - edge.lo) / SAMPLE_STEP));
  for (let i = 0; i < n; i++) {
    const along = edge.lo + (i + 0.5) * SAMPLE_STEP;
    const ex = edge.axis === 'x' ? along : edge.c;
    const ez = edge.axis === 'x' ? edge.c : along;
    // 壁なしオープン階段（境界に壁そのものが無い）なら addStair の手すり・rail コライダが保護する
    if (!wallsCoverBand(map.walls, ex, ez, floorY + KNEE_LOW, floorY + KNEE_HIGH)) continue;
    let bad = false;
    for (const f of flights) {
      const yaw = f.yaw * (Math.PI / 180);
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const total = f.steps * f.run;
      const halfL = total / 2;
      const halfW = f.width / 2;
      let hitU: number | null = null;
      for (const d of [0.15, 0.35, 0.55]) {
        const px = ex + nx * d;
        const pz = ez + nz * d;
        const u = (px - f.x) * fx + (pz - f.z) * fz;
        const v = (px - f.x) * rx + (pz - f.z) * rz;
        if (Math.abs(u) <= halfL + 1e-3 && Math.abs(v) <= halfW + 1e-3) {
          hitU = u;
          break;
        }
      }
      if (hitU === null) continue;
      const stepIdx = Math.max(0, Math.min(f.steps - 1, Math.floor((hitU + halfL) / f.run)));
      const h = (f.y ?? 0) + f.rise * (stepIdx + 1);
      if (!wallsCoverBand(map.walls, ex, ez, h + KNEE_LOW, h + KNEE_HIGH, rails)) {
        bad = true;
        break;
      }
    }
    if (bad) unguarded += SAMPLE_STEP;
  }
  return unguarded;
}

function isCore(r: RoomDef): boolean {
  return r.id.startsWith('core') || r.id.includes('stair');
}

function hallOf(s: Sample): RoomDef | undefined {
  const name = HALL_NAME[s.motif];
  if (!name) return undefined;
  return s.map.rooms.find((r) => baseName(r.name) === name && !r.outdoor);
}

function levelsOf(s: Sample): string {
  const lv = new Set<number>();
  for (const m of Object.values(s.meta.roomMeta)) if (!m.outdoor) lv.add(m.storyLevel);
  return [...lv].sort((a, b) => a - b).join(',');
}

function moduleSet(s: Sample): Set<string> {
  const out = new Set<string>();
  for (const m of Object.values(s.meta.roomMeta)) if (!m.coreId && m.moduleDefId) out.add(m.moduleDefId);
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const uni = a.size + b.size - inter;
  return uni === 0 ? 1 : inter / uni;
}

// ------------------------------------------------------------------ 指標

export interface MetricsReport {
  maps: number;
  generated: { size: SizeId; motif: MotifId; count: number }[];
  /** 生成健全性: フォールバック率・平均試行回数（サイズ別） */
  generation: Record<SizeId, { maps: number; fallbackCount: number; fallbackRate: number; avgAttemptsUsed: number }>;
  /** M1: 病院の廊下（corridor 室・廊下サブ室）のうち、扉/アーチで病室（role private）3 室以上に接続するもの + サイズ別マップ数 */
  hospitalWard: {
    corridors: number;
    ward3: number;
    twoSided: number;
    bySize: Record<SizeId, { maps: number; mapsWithWard3: number; mapsWithTwoSided: number }>;
  };
  /** M2: 大マップ病院 1 枚あたりの work / private 室数の平均 */
  hospitalLargeRoles: { maps: number; avgWork: number; avgPrivate: number };
  /** M3: クラブハウスでホール内に舞台（prop 'stage' の遮蔽物、またはホール床より 0.25〜0.6m 高い床箱）がある枚数と、設置適格ホール（短辺 ≥ 6m かつ面積 ≥ 40m² かつ 1F）数 */
  clubhouseStage: {
    maps: number;
    eligibleMaps: number;
    withStage: number;
    bySize: Record<SizeId, { maps: number; eligibleMaps: number; withStage: number }>;
  };
  /** M4: 目玉家具がメインホール内にある枚数（サイズ別）。key = `${motif}:${size}` */
  signature: Record<string, { maps: number; withHall: number; allInHall: number; perGroup: number[] }>;
  /**
   * M5: 階段コア（id が core / stair を含む室。階ごとに 1 インスタンス）の開放度。
   * open = 同階の隣室との共有辺に、扉・アーチ以外で目線高が通る連続 1.5m 以上の区間がある。
   * facility* は OPEN_STAIR_MOTIFS のマップだけを数えた内訳。
   * flightSideUnguardedLength = NAV-1b（flight 側面境界で段上面 h(s) の膝帯が壁で覆われていない長さ。常に 0 が期待値）。
   */
  stairs: Record<SizeId, { cores: number; openCores: number; facilityCores: number; facilityOpenCores: number; doorConnectedCores: number; meanWidth: number; widths: number[]; unguardedLength: number; flightSideUnguardedLength: number }>;
  /** M6: 吹き抜け（手すり）付きホールに階段コアが接している枚数と、その共有辺が目線高で開いている枚数 */
  stairAtrium: { mapsWithAtrium: number; coreTouchingAtriumHall: number; coreOpenToAtriumHall: number };
  /**
   * M7: モチーフ専用モジュール（JSON の allowedMotifs 付き）の定義数、それを含む枚数、
   * 許可されていないモチーフで出た件数（violations。常に 0 でなければならない）
   */
  motifModules: Record<SizeId, { defs: number; mapsWith: number; maps: number; violations: number }>;
  /** M8: 同一シードで residence と階層構成が異なる割合（モチーフ別・サイズ別）。key = `${motif}:${size}` */
  floorVariance: Record<string, { pairs: number; differ: number }>;
  /** M9: 同一シードの residence とのモジュール定義集合の Jaccard 平均。key = `${motif}:${size}` */
  jaccardVsResidence: Record<string, number>;
  /** M10: 1 枚の中で同じ基底名（末尾数字を除く）の部屋の最大個数（サイズ別平均・最悪例） */
  duplicateNames: Record<SizeId, { avgMax: number; worst: number; worstName: string; worstMotif: string }>;
  /** M11: 2 層吹き抜け室の 2F 側境界（隣接 2F 屋内室との共有辺）の目線高見通し率 */
  doubleHeight: { rooms: number; sharedLength: number; openLength: number; roomsWithOpening: number; unguardedLength: number };
  /** M12: モチーフ別の階層プロファイル分布（平屋・地下あり・2F あり の割合）。key = `${motif}:${size}` */
  profileMix: Record<string, { n: number; flat: number; basement: number; upper: number }>;
  /** M13: 正面アプローチ（屋外）にあるモチーフ固有小道具（テンプレートの approachFurniture 以外）の平均個数、屋外小道具の端とスポーンの最小距離、突入レーン（スポーン→アプローチ境界の屋外扉 ±1.25m）交差件数 */
  approach: Record<string, { maps: number; avgMotifProps: number; minSpawnDist: number; assaultLaneViolations: number; motifAssaultLaneViolations: number }>;
}

function rolesCount(rooms: readonly RoomDef[], role: string): number {
  return rooms.filter((r) => !r.outdoor && !isCore(r) && roleOf(r.id) === role).length;
}

export function computeMetrics(samples: readonly Sample[]): MetricsReport {
  const genMap = new Map<string, { size: SizeId; motif: MotifId; count: number }>();
  for (const s of samples) {
    const k = `${s.size}:${s.motif}`;
    const e = genMap.get(k) ?? { size: s.size, motif: s.motif, count: 0 };
    e.count++;
    genMap.set(k, e);
  }

  // 生成健全性（フォールバック率・平均試行回数）
  const generation = {} as MetricsReport['generation'];
  for (const size of SIZES) {
    const ss = samples.filter((x) => x.size === size);
    const fb = ss.filter((x) => x.meta.usedFallback).length;
    const avgAtt = ss.length ? ss.reduce((a, x) => a + x.meta.attemptsUsed, 0) / ss.length : 0;
    generation[size] = {
      maps: ss.length,
      fallbackCount: fb,
      fallbackRate: ss.length ? fb / ss.length : 0,
      avgAttemptsUsed: avgAtt,
    };
  }

  // M1
  const hospitalWard: MetricsReport['hospitalWard'] = {
    corridors: 0,
    ward3: 0,
    twoSided: 0,
    bySize: {
      house_compact: { maps: 0, mapsWithWard3: 0, mapsWithTwoSided: 0 },
      house: { maps: 0, mapsWithWard3: 0, mapsWithTwoSided: 0 },
      embassy: { maps: 0, mapsWithWard3: 0, mapsWithTwoSided: 0 },
    },
  };
  for (const s of samples.filter((x) => x.motif === 'hospital')) {
    const bs = hospitalWard.bySize[s.size];
    bs.maps++;
    let mapHasWard3 = false;
    let mapHasTwoSided = false;
    const byId = new Map(s.map.rooms.map((r) => [r.id, r] as const));
    for (const r of s.map.rooms) {
      if (r.outdoor || isCore(r)) continue;
      const rm = s.meta.roomMeta[r.id];
      const isCorr = rm?.category === 'corridor' || (rm?.isSubRoom === true && roleOf(r.id) === 'circ');
      if (!isCorr) continue;
      hospitalWard.corridors++;
      const patients = new Set<string>();
      for (const o of s.meta.openings) {
        const other = o.roomA === r.id ? o.roomB : o.roomB === r.id ? o.roomA : null;
        if (!other) continue;
        const or = byId.get(other);
        if (or && !or.outdoor && roleOf(or.id) === 'private') patients.add(other);
      }
      if (patients.size >= 3) {
        hospitalWard.ward3++;
        mapHasWard3 = true;
      }
      const longX = r.width >= r.depth;
      let neg = 0;
      let pos = 0;
      for (const pid of patients) {
        const p = byId.get(pid)!;
        const d = longX ? p.z - r.z : p.x - r.x;
        if (d < 0) neg++;
        else pos++;
      }
      if (neg >= 1 && pos >= 1) {
        hospitalWard.twoSided++;
        mapHasTwoSided = true;
      }
    }
    if (mapHasWard3) bs.mapsWithWard3++;
    if (mapHasTwoSided) bs.mapsWithTwoSided++;
  }

  // M2
  const largeHosp = samples.filter((s) => s.motif === 'hospital' && s.size === 'embassy');
  const hospitalLargeRoles = {
    maps: largeHosp.length,
    avgWork: largeHosp.length ? largeHosp.reduce((a, s) => a + rolesCount(s.map.rooms, 'work'), 0) / largeHosp.length : 0,
    avgPrivate: largeHosp.length ? largeHosp.reduce((a, s) => a + rolesCount(s.map.rooms, 'private'), 0) / largeHosp.length : 0,
  };

  // M3
  const club = samples.filter((s) => s.motif === 'clubhouse');
  let eligibleMaps = 0;
  let withStage = 0;
  const clubBySize: MetricsReport['clubhouseStage']['bySize'] = {
    house_compact: { maps: 0, eligibleMaps: 0, withStage: 0 },
    house: { maps: 0, eligibleMaps: 0, withStage: 0 },
    embassy: { maps: 0, eligibleMaps: 0, withStage: 0 },
  };
  for (const s of club) {
    const bs = clubBySize[s.size];
    bs.maps++;
    const hall = hallOf(s);
    if (!hall) continue;
    const hr = rectOf(hall);
    const hy = hall.floorY ?? 0;
    const eligible = Math.min(hall.width, hall.depth) >= 6.0 && hall.width * hall.depth >= 40 && Math.abs(hy) < 0.3;
    if (eligible) {
      eligibleMaps++;
      bs.eligibleMaps++;
    }
    const coverStage = s.map.covers.some((c) => c.prop === 'stage' && sameFloor(c.y ?? 0, hy) && inRect(hr, c.x, c.z));
    const floorStage = (s.map.floors ?? []).some((f) => {
      const top = (f.y ?? 0) + f.height;
      return top - hy >= 0.25 && top - hy <= 0.6 && inRect(hr, f.x, f.z);
    });
    if (coverStage || floorStage) {
      withStage++;
      bs.withStage++;
    }
  }
  const clubhouseStage = { maps: club.length, eligibleMaps, withStage, bySize: clubBySize };

  // M4
  const signature: MetricsReport['signature'] = {};
  for (const s of samples) {
    const groups = SIGNATURE_PROPS[s.motif];
    if (!groups) continue;
    const key = `${s.motif}:${s.size}`;
    const e = signature[key] ?? { maps: 0, withHall: 0, allInHall: 0, perGroup: groups.map(() => 0) };
    e.maps++;
    const hall = hallOf(s);
    if (hall) {
      e.withHall++;
      const hr = rectOf(hall);
      const hy = hall.floorY ?? 0;
      const hits = groups.map((g) => s.map.covers.some((c) => g.includes(c.prop ?? '') && sameFloor(c.y ?? 0, hy) && inRect(hr, c.x, c.z)));
      hits.forEach((h, i) => {
        if (h) e.perGroup[i] = (e.perGroup[i] ?? 0) + 1;
      });
      if (hits.every(Boolean)) e.allInHall++;
    }
    signature[key] = e;
  }

  // M5 / M6
  const stairs = {} as MetricsReport['stairs'];
  for (const size of SIZES) stairs[size] = { cores: 0, openCores: 0, facilityCores: 0, facilityOpenCores: 0, doorConnectedCores: 0, meanWidth: 0, widths: [], unguardedLength: 0, flightSideUnguardedLength: 0 };
  const stairAtrium = { mapsWithAtrium: 0, coreTouchingAtriumHall: 0, coreOpenToAtriumHall: 0 };
  for (const s of samples) {
    const st = stairs[s.size];
    for (const w of s.map.stairs ?? []) if (!st.widths.includes(w.width)) st.widths.push(w.width);
    const cores = s.map.rooms.filter((r) => !r.outdoor && isCore(r));
    const others = s.map.rooms.filter((r) => !r.outdoor && !isCore(r));
    st.unguardedLength += stairHoleUnguardedLength(s.map, s.meta);
    for (const c of cores) {
      st.cores++;
      const cy = c.floorY ?? 0;
      let open = false;
      for (const o of others) {
        if (!sameFloor(o.floorY ?? 0, cy)) continue;
        const e = sharedEdge(rectOf(c), rectOf(o));
        if (!e) continue;
        const runs = eyeLevelOpenRuns(s.map, s.meta, e, cy);
        if (runs.longest >= 1.5) open = true;
        st.flightSideUnguardedLength += flightSideUnguarded(s.map, c, e, cy);
      }
      if (open) st.openCores++;
      if (OPEN_STAIR_MOTIFS.has(s.motif)) {
        st.facilityCores++;
        if (open) st.facilityOpenCores++;
      }
      if (s.meta.openings.some((o) => (o.roomA === c.id || o.roomB === c.id) && o.style === 'door')) st.doorConnectedCores++;
    }
    const hall = hallOf(s);
    if (hall) {
      const hr = rectOf(hall);
      const hy = hall.floorY ?? 0;
      const hallMeta = s.meta.roomMeta[hall.id];
      const atrium =
        hallMeta?.doubleHeight === true ||
        s.map.covers.some((c) => c.prop === 'rail' && (c.y ?? 0) > hy + 2 && inRect(hr, c.x, c.z, 0.2));
      if (atrium) {
        stairAtrium.mapsWithAtrium++;
        const touching = cores.filter((c) => sameFloor(c.floorY ?? 0, hy) && sharedEdge(rectOf(c), hr) !== null);
        if (touching.length > 0) stairAtrium.coreTouchingAtriumHall++;
        if (touching.some((c) => eyeLevelOpenRuns(s.map, s.meta, sharedEdge(rectOf(c), hr)!, hy).longest >= 1.5)) stairAtrium.coreOpenToAtriumHall++;
      }
    }
  }
  for (const size of SIZES) {
    const st = stairs[size];
    st.widths.sort((a, b) => a - b);
    let sum = 0;
    let n = 0;
    for (const s of samples.filter((x) => x.size === size)) for (const w of s.map.stairs ?? []) { sum += w.width; n++; }
    st.meanWidth = n ? sum / n : 0;
  }

  // M7
  const motifModules = {} as MetricsReport['motifModules'];
  for (const size of SIZES) {
    const raw = readJson(`public/data/generators/${size}.json`) as { modules: { id: string; allowedMotifs?: unknown }[] };
    const allowed = new Map<string, readonly string[]>();
    for (const m of raw.modules) if (Array.isArray(m.allowedMotifs) && m.allowedMotifs.length > 0) allowed.set(m.id, m.allowedMotifs as string[]);
    const ss = samples.filter((s) => s.size === size);
    let violations = 0;
    let mapsWith = 0;
    for (const s of ss) {
      const used = [...moduleSet(s)].filter((m) => allowed.has(m));
      if (used.length > 0) mapsWith++;
      violations += used.filter((m) => !allowed.get(m)!.includes(s.motif)).length;
    }
    motifModules[size] = { defs: allowed.size, maps: ss.length, mapsWith, violations };
  }

  // M8 / M9
  const floorVariance: MetricsReport['floorVariance'] = {};
  const jacc: Record<string, { sum: number; n: number }> = {};
  const resIdx = new Map<string, Sample>();
  for (const s of samples) if (s.motif === 'residence') resIdx.set(`${s.size}:${s.seed}`, s);
  for (const s of samples) {
    if (s.motif === 'residence') continue;
    const r = resIdx.get(`${s.size}:${s.seed}`);
    if (!r) continue;
    const key = `${s.motif}:${s.size}`;
    const fv = floorVariance[key] ?? { pairs: 0, differ: 0 };
    fv.pairs++;
    if (levelsOf(s) !== levelsOf(r)) fv.differ++;
    floorVariance[key] = fv;
    const j = jacc[key] ?? { sum: 0, n: 0 };
    j.sum += jaccard(moduleSet(s), moduleSet(r));
    j.n++;
    jacc[key] = j;
  }
  const jaccardVsResidence: Record<string, number> = {};
  for (const [k, v] of Object.entries(jacc)) jaccardVsResidence[k] = v.sum / v.n;

  // M10
  const duplicateNames = {} as MetricsReport['duplicateNames'];
  for (const size of SIZES) {
    let sum = 0;
    let n = 0;
    let worst = 0;
    let worstName = '';
    let worstMotif = '';
    for (const s of samples.filter((x) => x.size === size && x.motif !== 'residence')) {
      const counts = new Map<string, number>();
      for (const r of s.map.rooms) {
        if (isCore(r)) continue;
        const b = baseName(r.name);
        counts.set(b, (counts.get(b) ?? 0) + 1);
      }
      let mx = 0;
      let mxName = '';
      for (const [b, c] of counts) if (c > mx) { mx = c; mxName = b; }
      sum += mx;
      n++;
      if (mx > worst) { worst = mx; worstName = mxName; worstMotif = s.motif; }
    }
    duplicateNames[size] = { avgMax: n ? sum / n : 0, worst, worstName, worstMotif };
  }

  // M11
  const SHARED_2F_CATS = new Set(['corridor', 'living_hub', 'entry']);
  const doubleHeight = { rooms: 0, sharedLength: 0, openLength: 0, roomsWithOpening: 0, unguardedLength: 0 };
  for (const s of samples) {
    const rise = s.meta.storyRise;
    for (const r of s.map.rooms) {
      const rm = s.meta.roomMeta[r.id];
      if (!rm || !rm.doubleHeight || rm.outdoor) continue;
      const upper = s.map.rooms.filter((o) => !o.outdoor && Math.abs((o.floorY ?? 0) - rise) < 0.3 && o.id !== r.id);
      if (upper.length === 0) continue;
      const allAdj = upper
        .map((o) => ({ room: o, edge: sharedEdge(rectOf(r), rectOf(o), 0.05) }))
        .filter((x): x is { room: RoomDef; edge: SharedEdge } => x.edge !== null);
      if (allAdj.length === 0) continue;
      const sharedAdj = allAdj.filter(({ room }) => {
        const om = s.meta.roomMeta[room.id];
        return om !== undefined && (om.coreId !== undefined || SHARED_2F_CATS.has(om.category));
      });
      // 全 2F 隣接辺（個室含む）で転落穴（壁も rail も無い区間）が 0 であることを検査
      for (const { edge } of allAdj) {
        const res = eyeLevelOpenRuns(s.map, s.meta, edge, rise);
        doubleHeight.unguardedLength += res.unguarded;
      }
      if (sharedAdj.length === 0) continue;
      const hasOpenableEdge = sharedAdj.some(({ edge }) => edge.hi - edge.lo >= 1.0);
      if (hasOpenableEdge) doubleHeight.rooms++;
      let anyOpen = false;
      for (const { edge } of sharedAdj) {
        const res = eyeLevelOpenRuns(s.map, s.meta, edge, rise);
        doubleHeight.sharedLength += res.length;
        doubleHeight.openLength += res.total;
        if (res.longest >= 1.0) anyOpen = true;
      }
      if (hasOpenableEdge && anyOpen) doubleHeight.roomsWithOpening++;
    }
  }

  // M12
  const profileMix: MetricsReport['profileMix'] = {};
  for (const s of samples) {
    const key = `${s.motif}:${s.size}`;
    const e = profileMix[key] ?? { n: 0, flat: 0, basement: 0, upper: 0 };
    const lv = levelsOf(s).split(',').map(Number);
    e.n++;
    if (lv.length === 1) e.flat++;
    if (lv.includes(-1)) e.basement++;
    if (lv.includes(1)) e.upper++;
    profileMix[key] = e;
  }

  // M13
  const approach: MetricsReport['approach'] = {};
  for (const s of samples) {
    const ap = s.map.rooms.find((r) => r.outdoor && /(front_approach|approach)/.test(r.id));
    if (!ap) continue;
    const key = `${s.motif}:${s.size}`;
    const e = approach[key] ?? { maps: 0, avgMotifProps: 0, minSpawnDist: Infinity, assaultLaneViolations: 0, motifAssaultLaneViolations: 0 };
    const ar = rectOf(ap);
    const apY = ap.floorY ?? 0;
    const tplProps = new Set([...TEMPLATE_APPROACH_PROPS, ...loadTemplate(s.size).site.approachFurniture.map((f) => f.id)]);
    const allProps = s.map.covers.filter((c) => (c.y ?? 0) < 0.3 && inRect(ar, c.x, c.z));
    const motifProps = allProps.filter((c) => !tplProps.has(c.prop ?? ''));
    e.avgMotifProps = (e.avgMotifProps * e.maps + motifProps.length) / (e.maps + 1);
    e.maps++;
    const approachDoors = s.map.doors.filter((d) => sameFloor(d.y ?? 0, apY) && inRect(ar, d.x, d.z, 0.35));
    for (const c of allProps) {
      const cr = boxRect(c);
      const spawn = s.map.playerSpawn;
      e.minSpawnDist = Math.min(e.minSpawnDist, distSegToRect(spawn.x, spawn.z, spawn.x, spawn.z, cr));
      const blocksLane = approachDoors.some((d) => distSegToRect(s.map.playerSpawn.x, s.map.playerSpawn.z, d.x, d.z, cr) < 1.25);
      if (blocksLane) {
        e.assaultLaneViolations++;
        if (!tplProps.has(c.prop ?? '')) e.motifAssaultLaneViolations++;
      }
    }
    approach[key] = e;
  }

  return {
    maps: samples.length,
    generated: [...genMap.values()],
    generation,
    hospitalWard,
    hospitalLargeRoles,
    clubhouseStage,
    signature,
    stairs,
    stairAtrium,
    motifModules,
    floorVariance,
    jaccardVsResidence,
    duplicateNames,
    doubleHeight,
    profileMix,
    approach,
  };
}

const pct = (a: number, b: number): string => (b === 0 ? '-' : `${((100 * a) / b).toFixed(1)}%`);
const f2 = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : '-');

/** console 出力用の平文表（ディレクター・実装ワーカーが before/after を比べる用）。 */
export function formatReport(r: MetricsReport): string {
  const L: string[] = [];
  L.push(`maps generated: ${r.maps}`);
  for (const size of SIZES) {
    const g = r.generation[size];
    L.push(`[GEN] ${size}: fallback=${g.fallbackCount}/${g.maps} (${pct(g.fallbackCount, g.maps)}) avgAttempts=${f2(g.avgAttemptsUsed)}`);
  }
  const hwHE = {
    maps: r.hospitalWard.bySize.house.maps + r.hospitalWard.bySize.embassy.maps,
    ward3: r.hospitalWard.bySize.house.mapsWithWard3 + r.hospitalWard.bySize.embassy.mapsWithWard3,
    twoSided: r.hospitalWard.bySize.house.mapsWithTwoSided + r.hospitalWard.bySize.embassy.mapsWithTwoSided,
  };
  L.push(
    `[M1] hospital corridors: ${r.hospitalWard.corridors}, with>=3 patient rooms: ${r.hospitalWard.ward3} (${pct(r.hospitalWard.ward3, r.hospitalWard.corridors)}), two-sided: ${r.hospitalWard.twoSided} (${pct(r.hospitalWard.twoSided, r.hospitalWard.corridors)}) | mapsWithWard3 house+embassy=${hwHE.ward3}/${hwHE.maps} (${pct(hwHE.ward3, hwHE.maps)}) [${SIZES.map((sz) => `${sz}=${r.hospitalWard.bySize[sz].mapsWithWard3}/${r.hospitalWard.bySize[sz].maps}`).join(', ')}]`,
  );
  L.push(`[M2] large hospital (${r.hospitalLargeRoles.maps} maps): avg work=${f2(r.hospitalLargeRoles.avgWork)} avg private(patient)=${f2(r.hospitalLargeRoles.avgPrivate)}`);
  L.push(
    `[M3] clubhouse stage in main hall: ${r.clubhouseStage.withStage}/${r.clubhouseStage.maps} (eligible >=6m & >=40m2: ${r.clubhouseStage.eligibleMaps}/${r.clubhouseStage.maps}; ${SIZES.map((sz) => `${sz}=${r.clubhouseStage.bySize[sz].withStage}/${r.clubhouseStage.bySize[sz].eligibleMaps}elig/${r.clubhouseStage.bySize[sz].maps}`).join(', ')})`,
  );
  for (const [k, v] of Object.entries(r.signature)) {
    L.push(`[M4] signature ${k}: hall ${v.withHall}/${v.maps}, all-in-hall ${v.allInHall}/${v.maps}, per-group [${v.perGroup.join(', ')}]`);
  }
  for (const size of SIZES) {
    const s = r.stairs[size];
    L.push(`[M5] stairs ${size}: cores=${s.cores} open(>=1.5m eye-level)=${s.openCores} (${pct(s.openCores, s.cores)}) facility-open=${s.facilityOpenCores}/${s.facilityCores} (${pct(s.facilityOpenCores, s.facilityCores)}) door-connected=${s.doorConnectedCores} (${pct(s.doorConnectedCores, s.cores)}) widths=[${s.widths.map(f2).join(', ')}] mean=${f2(s.meanWidth)} unguarded=${f2(s.unguardedLength)}m flightUnguarded=${f2(s.flightSideUnguardedLength)}m`);
  }
  L.push(`[M6] atrium halls: ${r.stairAtrium.mapsWithAtrium}, with stair core touching atrium hall: ${r.stairAtrium.coreTouchingAtriumHall}, core open to atrium hall: ${r.stairAtrium.coreOpenToAtriumHall}`);
  for (const size of SIZES) {
    const m = r.motifModules[size];
    L.push(`[M7] motif-only modules ${size}: defs=${m.defs} maps-with=${m.mapsWith}/${m.maps} violations=${m.violations}`);
  }
  const fvRows = Object.entries(r.floorVariance);
  const fvTot = fvRows.reduce((a, [, v]) => a + v.differ, 0);
  const fvN = fvRows.reduce((a, [, v]) => a + v.pairs, 0);
  L.push(`[M8] same-seed level-set differs from residence: ${fvTot}/${fvN} (${pct(fvTot, fvN)})`);
  for (const [k, v] of fvRows) L.push(`      ${k}: ${v.differ}/${v.pairs}`);
  for (const size of SIZES) {
    const rows = Object.entries(r.jaccardVsResidence).filter(([k]) => k.endsWith(`:${size}`));
    if (rows.length === 0) continue;
    const vals = rows.map(([, v]) => v);
    L.push(`[M9] Jaccard vs residence ${size}: min=${f2(Math.min(...vals))} max=${f2(Math.max(...vals))} mean=${f2(vals.reduce((a, b) => a + b, 0) / vals.length)}  ${rows.map(([k, v]) => `${k.split(':')[0]}=${f2(v)}`).join(' ')}`);
  }
  for (const size of SIZES) {
    const d = r.duplicateNames[size];
    L.push(`[M10] duplicate room names ${size}: avg max=${f2(d.avgMax)} worst=${d.worst} (${d.worstName} / ${d.worstMotif})`);
  }
  const dh = r.doubleHeight;
  L.push(`[M11] doubleHeight rooms with 2F neighbours: ${dh.rooms}, rooms with >=1.0m eye-level opening: ${dh.roomsWithOpening}, open length ${f2(dh.openLength)}/${f2(dh.sharedLength)}m (${pct(dh.openLength, dh.sharedLength)}), unguarded ${f2(dh.unguardedLength)}m`);
  for (const [k, v] of Object.entries(r.profileMix)) {
    L.push(`[M12] profile ${k}: n=${v.n} flat=${pct(v.flat, v.n)} basement=${pct(v.basement, v.n)} upper=${pct(v.upper, v.n)}`);
  }
  for (const [k, v] of Object.entries(r.approach)) {
    L.push(`[M13] approach ${k}: avg motif props=${f2(v.avgMotifProps)} min spawn dist=${f2(v.minSpawnDist)} laneViol=${v.assaultLaneViolations} (motif=${v.motifAssaultLaneViolations})`);
  }
  return L.join('\n');
}
