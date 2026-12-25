import type { MapData } from '../core/types';
import { motifById, type MotifAtmosphere } from './Motif';

/**
 * 夜間の突入。見た目（空・霧・日差し・外の灯り）だけを変え、AI の見つけやすさや停電の扱いは変えない。
 * シードから決めるので、同じシードなら誰が遊んでも同じ時間帯になる。
 */

/** 施設の設定がもともと夜のもの（深夜営業・夜の市街地・閉館後） */
const ALWAYS_NIGHT: ReadonlySet<string> = new Set(['downtown', 'diner', 'supermarket', 'museum']);
/** それ以外の施設が夜になる割合 */
const NIGHT_CHANCE = 0.45;

export function isNightRaid(map: Pick<MapData, 'seed' | 'motif'>): boolean {
  if (map.motif && ALWAYS_NIGHT.has(map.motif)) return true;
  if (map.seed === undefined) return false;
  // マップ生成の乱数列とは独立に、シードだけから決める
  let h = (map.seed ^ 0x6e19a7) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0x1_0000_0000 < NIGHT_CHANCE;
}

/** モチーフを持たない家（従来の夕暮れ）の既定値 */
const DUSK: MotifAtmosphere = {
  background: 0x3a4656,
  fog: 0x3a4656,
  fogNear: 30,
  fogFar: 100,
  hemiSky: 0xb8c6dc,
  hemiGround: 0x2a2620,
  hemiIntensity: 0.5,
  sunColor: 0xffe6c4,
  sunIntensity: 2.4,
  roomLights: [0xffd9a8, 0xffe6c4, 0xf2f0ea, 0xffdcb4, 0xe6eef8],
  roomIntensity: 11,
  exposure: 1.15,
};

/** 夜: 日差しを月明かりに、空を暗くする。屋内の照明はそのままなので、建物だけが浮かび上がる */
function nightOf(a: MotifAtmosphere): MotifAtmosphere {
  return {
    ...a,
    background: 0x070b14,
    fog: 0x0a1120,
    hemiSky: 0x8fa6cc,
    hemiGround: 0x1a1c22,
    hemiIntensity: a.hemiIntensity * 0.42,
    sunColor: 0x9db8e8,
    sunIntensity: 0.42,
  };
}

/** このマップの空・霧・日差し・照明の色 */
export function atmosphereOf(map: MapData): MotifAtmosphere {
  const motif = map.motif && map.motif !== 'residence' ? motifById(map.motif) : null;
  const base = motif?.atmosphere ?? DUSK;
  return isNightRaid(map) ? nightOf(base) : base;
}
