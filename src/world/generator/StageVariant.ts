import { LATE_MOTIF_IDS, type MotifId, type StageEntry, type StageVariant } from '../../core/types';
import { normalizeSeed } from './Rng';

export interface PickedStageVariant {
  generator: string;
  /** 指定があればこのモチーフで飾る。undefined なら従来どおりシードから均等 */
  motif?: MotifId;
}

/** 生成器の乱数ストリームとは独立のハッシュ（salt で用途を分ける）。0 以上 1 未満。 */
function unit(seed: number, salt: number): number {
  let h = Math.imul(normalizeSeed(seed) ^ salt, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

function pickWeighted<T>(items: readonly (readonly [T, number])[], u: number): T | undefined {
  const pos = items.filter(([, w]) => w > 0);
  const total = pos.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return undefined;
  let acc = u * total;
  for (const [v, w] of pos) {
    acc -= w;
    if (acc < 0) return v;
  }
  return pos[pos.length - 1]![0];
}

/**
 * 重み付きでモチーフを選ぶ。後から足したモチーフ（LATE_MOTIF_IDS）は別ハッシュで重みの割合だけ先に判定し、
 * 外れたら従来の一覧から従来の乱数で選ぶ（既存シードの建物が入れ替わらない）。
 */
function pickMotif(entries: readonly (readonly [MotifId, number])[], seed: number): MotifId | undefined {
  const legacy = entries.filter(([m]) => !LATE_MOTIF_IDS.has(m));
  const late = entries.filter(([m, w]) => LATE_MOTIF_IDS.has(m) && w > 0);
  if (late.length > 0) {
    const total = entries.reduce((s, [, w]) => s + Math.max(0, w), 0);
    let acc = unit(seed, 0x165667b1) * total;
    for (const [m, w] of late) {
      acc -= w;
      if (acc < 0) return m;
    }
  }
  return pickWeighted(legacy.length > 0 ? legacy : entries, unit(seed, 0x27d4eb2f));
}

/**
 * 重み付きで建物候補を選ぶ。後から足した候補（late）は別ハッシュで重みの割合だけ先に判定し、
 * 外れたら従来の候補から従来の乱数で選ぶ（既存シードの建物が入れ替わらない）。
 */
function pickVariant(pool: readonly StageVariant[], seed: number): StageVariant {
  const legacy = pool.filter((x) => !x.late);
  const late = pool.filter((x) => x.late && x.weight > 0);
  if (late.length > 0) {
    const total = pool.reduce((s, x) => s + Math.max(0, x.weight), 0);
    let acc = unit(seed, 0x2f9be6cd) * total;
    for (const x of late) {
      acc -= x.weight;
      if (acc < 0) return x;
    }
  }
  const base = legacy.length > 0 ? legacy : pool;
  return pickWeighted(base.map((x) => [x, x.weight] as const), unit(seed, 0x5bd1e995)) ?? base[0]!;
}

/**
 * ステージの建物候補（variants）から、シードで生成器とモチーフを 1 つ決める。
 * 同じシードなら同じ結果。variants が無ければ stage.generator とシード由来のモチーフ。
 * allowedMotifs が指定された場合、許可されたモチーフに絞り込んで選択する（未指定時は従来と完全同一）。
 */
export function pickStageVariant(
  stage: StageEntry,
  seed: number,
  allowedMotifs?: readonly string[],
): PickedStageVariant {
  const filter = allowedMotifs && allowedMotifs.length > 0 ? new Set(allowedMotifs) : null;
  const variants = stage.variants;
  if (!variants || variants.length === 0) {
    if (filter) {
      const motif = pickWeighted(
        allowedMotifs!.map((m) => [m as MotifId, 1] as const),
        unit(seed, 0x27d4eb2f),
      );
      return motif !== undefined ? { generator: stage.generator, motif } : { generator: stage.generator };
    }
    return { generator: stage.generator };
  }
  const eligibleVariants = filter
    ? variants.filter((x) =>
        x.motifs ? Object.keys(x.motifs).some((m) => filter.has(m)) : filter.has(x.generator),
      )
    : variants;
  const pool = eligibleVariants.length > 0 ? eligibleVariants : variants;
  const v = pickVariant(pool, seed);
  if (!v.motifs) return { generator: v.generator };
  const allEntries = Object.entries(v.motifs) as [MotifId, number][];
  const entries = filter ? allEntries.filter(([m]) => filter.has(m)) : allEntries;
  const motif =
    entries.length > 0
      ? pickMotif(entries, seed)
      : filter
        ? pickWeighted(
            allowedMotifs!.map((m) => [m as MotifId, 1] as const),
            unit(seed, 0x27d4eb2f),
          )
        : undefined;
  return motif !== undefined ? { generator: v.generator, motif } : { generator: v.generator };
}

/**
 * 解放前で候補を絞って作ったマップを、シードと建物の種類から同じように作り直すための候補を返す。
 * シードだけでは絞り込みの有無が分からず、別の建物になってしまう。
 * 絞らなくても同じ建物になるとき・どちらでも一致しないときは undefined（絞り込みなし）。
 */
export function poolForMotif(
  stage: StageEntry,
  seed: number,
  motif: string | undefined,
  restricted: readonly MotifId[],
): readonly MotifId[] | undefined {
  if (!motif || !restricted.some((m) => m === motif)) return undefined;
  if (pickStageVariant(stage, seed).motif === motif) return undefined;
  return pickStageVariant(stage, seed, restricted).motif === motif ? restricted : undefined;
}
