/**
 * 籠城の消耗（0..100）から効果を求める純関数。設定は public/data/siege.json。
 * 効果は段階ではなく消耗に比例する（段階 fatigueTier は HUD・交渉画面の表示用）。
 */
import type { SiegeAiFatigue, SiegePlayerFatigue } from '../core/types';

export type FatigueTier = 0 | 1 | 2;

/** v >= tiers[1] → 2、v >= tiers[0] → 1、他 0 */
export function fatigueTier(v: number, tiers: readonly [number, number]): FatigueTier {
  if (v >= tiers[1]) return 2;
  if (v >= tiers[0]) return 1;
  return 0;
}

export interface PlayerFatigueEffects {
  /** カメラの揺れの振幅（度。見た目だけ） */
  swayDeg: number;
  /** 射撃拡散の加算（度） */
  spreadAddDeg: number;
  /** 装填時間の倍率（>= 1） */
  reloadMul: number;
  /** 移動速度の倍率（<= 1） */
  speedMul: number;
  /** 手の震えが起きる頻度（回/秒。0 = 起きない） */
  tremorPerSec: number;
  /** 手の震え 1 回で照準がずれる角度（度）と長さ（秒） */
  tremorDeg: number;
  tremorSec: number;
  /** 走っている間に息が減る速さ（1 秒あたり。息は 0..1。0 = 息切れしない） */
  breathDrainPerSec: number;
  /** 走っていないときに息が戻る速さ（1 秒あたり） */
  breathRecoverPerSec: number;
  /** 息切れの後、ここまで息が戻るとまた走れる（0..1） */
  breathResumeAt: number;
  /** 装填でもたつく確率と、延びる秒数 */
  fumbleChance: number;
  fumbleAddSec: number;
}

export const NO_PLAYER_FATIGUE: PlayerFatigueEffects = {
  swayDeg: 0,
  spreadAddDeg: 0,
  reloadMul: 1,
  speedMul: 1,
  tremorPerSec: 0,
  tremorDeg: 0,
  tremorSec: 0,
  breathDrainPerSec: 0,
  breathRecoverPerSec: 1,
  breathResumeAt: 1,
  fumbleChance: 0,
  fumbleAddSec: 0,
};

/** 症状の強さ 0..1: symptomStartAt で 0、消耗 100 で 1 */
export function symptomStrength(v: number, cfg: SiegePlayerFatigue): number {
  const start = cfg.symptomStartAt;
  return Math.min(1, Math.max(0, (v - start) / (100 - start)));
}

/** 消耗 v の効果。拡散・装填・速度・揺れは v/100 に比例、症状は symptomStrength に比例 */
export function playerFatigueEffects(v: number, cfg: SiegePlayerFatigue): PlayerFatigueEffects {
  const n = Math.min(100, Math.max(0, v)) / 100;
  const s = symptomStrength(v, cfg);
  return {
    swayDeg: cfg.swayDegAt100 * n,
    spreadAddDeg: cfg.spreadAddDegAt100 * n,
    reloadMul: 1 + (cfg.reloadMulAt100 - 1) * n,
    speedMul: 1 - (1 - cfg.speedMulAt100) * n,
    tremorPerSec: cfg.tremor.perSecAt100 * s,
    tremorDeg: cfg.tremor.deg,
    tremorSec: cfg.tremor.sec,
    breathDrainPerSec: s / cfg.breath.runSecAt100,
    breathRecoverPerSec: 1 / cfg.breath.recoverSec,
    breathResumeAt: cfg.breath.resumeAt,
    fumbleChance: cfg.fumble.chanceAt100 * s,
    fumbleAddSec: cfg.fumble.addSec,
  };
}

export interface AiFatigueEffects {
  /** 基本拡散の倍率（>= 1） */
  spreadMul: number;
  /** 反応時間への加算（秒） */
  reactionAddSec: number;
  /** 士気の変化量（<= 0） */
  moraleDelta: number;
}

/** n = clamp(v, 0, 100) / 100。 */
export function aiFatigueEffects(v: number, cfg: SiegeAiFatigue): AiFatigueEffects {
  const n = Math.min(100, Math.max(0, v)) / 100;
  return {
    spreadMul: 1 + cfg.spreadMulPerNorm * n,
    reactionAddSec: cfg.reactionAddSecAt100 * n,
    moraleDelta: -cfg.moralePenaltyAt100 * n,
  };
}
