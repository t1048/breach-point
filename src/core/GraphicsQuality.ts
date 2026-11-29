/**
 * 画質プリセット（低 / 中 / 高）。性能の低い PC（内蔵 GPU・ソフトウェア描画・コア数の少ない CPU）でも動くよう、
 * ピクセル単価（MSAA・解像度上限）とライト本数（Three.js は全ライトを全ピクセルで計算する）をまとめて下げる。
 *
 * ライト本数・シャドウマップ解像度・MSAA はシェーダ再コンパイルやバッファ再確保を伴うため、
 * ミッション開始（App 生成）とタイトル表示（共有レンダラ取得）の時点のプリセットで固定する。
 * 「高」は従来の値そのもの。
 */
export type GraphicsQuality = 'low' | 'medium' | 'high';

export const GRAPHICS_QUALITIES: readonly GraphicsQuality[] = ['low', 'medium', 'high'];

export interface QualityProfile {
  /** キャンバス（一人称装備・UI オーバーレイ）の MSAA */
  antialias: boolean;
  /** ワールドを描くポストプロセス用レンダーターゲットの MSAA サンプル数（WebGL2 のみ） */
  msaaSamples: number;
  /** 動的解像度の上限・下限（devicePixelRatio に掛ける実効倍率） */
  maxPixelRatio: number;
  minPixelRatio: number;
  /** カメラ近傍の部屋照明に割り当てる PointLight の本数 */
  roomLightSlots: number;
  /** 容疑者 NPC のフラッシュライトに割り当てる SpotLight の本数 */
  flashlightPool: number;
  /** 太陽（指向性ライト）のシャドウマップ解像度 */
  sunShadowMap: number;
  /** フラッシュライト・部屋照明のシャドウマップ解像度 */
  localShadowMap: number;
  /** プリセット選択時に合わせて切り替える AO / 影の既定値 */
  ao: boolean;
  shadows: boolean;
}

export const QUALITY_PROFILES: Readonly<Record<GraphicsQuality, Readonly<QualityProfile>>> = {
  low: {
    antialias: false,
    msaaSamples: 0,
    maxPixelRatio: 1.0,
    minPixelRatio: 0.5,
    roomLightSlots: 4,
    flashlightPool: 2,
    sunShadowMap: 1024,
    localShadowMap: 256,
    ao: false,
    shadows: false,
  },
  medium: {
    antialias: true,
    msaaSamples: 2,
    maxPixelRatio: 1.25,
    minPixelRatio: 0.6,
    roomLightSlots: 6,
    flashlightPool: 3,
    sunShadowMap: 1024,
    localShadowMap: 512,
    ao: false,
    shadows: true,
  },
  high: {
    antialias: true,
    msaaSamples: 4,
    maxPixelRatio: 1.5,
    minPixelRatio: 0.6,
    roomLightSlots: 8,
    flashlightPool: 4,
    sunShadowMap: 2048,
    localShadowMap: 512,
    ao: true,
    shadows: true,
  },
};

export function parseGraphicsQuality(v: unknown): GraphicsQuality | null {
  return v === 'low' || v === 'medium' || v === 'high' ? v : null;
}

/** 端末の性能の手がかり（ブラウザから取れる範囲） */
export interface DeviceHints {
  /** WebGL の UNMASKED_RENDERER（GPU 名）。取れなければ null */
  gpu: string | null;
  /** navigator.hardwareConcurrency */
  cores?: number;
  /** navigator.deviceMemory（GB、Chromium 系のみ） */
  memoryGB?: number;
  /** タッチ主体の端末（スマホ・タブレット） */
  mobile?: boolean;
}

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;
const MOBILE_GPU = /mali|adreno|powervr|videocore/i;
/** Intel 内蔵 GPU のうち比較的新しく速いもの（Iris Xe / Arc） */
const INTEL_FAST = /iris\(r\) xe|iris xe|arc/i;
const INTEL = /intel/i;
/** AMD の APU 内蔵 GPU（"AMD Radeon(TM) Graphics" や "Radeon Vega 8" 等） */
const AMD_APU = /radeon\(tm\) graphics|radeon graphics|vega \d/i;

function lower(a: GraphicsQuality, b: GraphicsQuality): GraphicsQuality {
  return GRAPHICS_QUALITIES.indexOf(a) <= GRAPHICS_QUALITIES.indexOf(b) ? a : b;
}

/** 端末の手がかりから初期プリセットを決める（純関数。判定できない材料は無視して高めに倒す） */
export function classifyDevice(h: DeviceHints): GraphicsQuality {
  let q: GraphicsQuality = 'high';
  const gpu = h.gpu ?? '';
  if (SOFTWARE_GPU.test(gpu)) return 'low';
  if (h.mobile || MOBILE_GPU.test(gpu)) q = lower(q, 'low');
  if (INTEL.test(gpu)) q = lower(q, INTEL_FAST.test(gpu) ? 'medium' : 'low');
  if (AMD_APU.test(gpu)) q = lower(q, 'medium');
  if (h.cores !== undefined && h.cores > 0) {
    if (h.cores <= 2) q = lower(q, 'low');
    else if (h.cores <= 4) q = lower(q, 'medium');
  }
  if (h.memoryGB !== undefined && h.memoryGB > 0) {
    if (h.memoryGB <= 2) q = lower(q, 'low');
    else if (h.memoryGB <= 4) q = lower(q, 'medium');
  }
  return q;
}

function readGpuName(): string | null {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

export function readDeviceHints(): DeviceHints {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof navigator === 'undefined') {
    return { gpu: null };
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  let mobile = false;
  try {
    mobile = window.matchMedia?.('(pointer: coarse)').matches === true && !window.matchMedia('(pointer: fine)').matches;
  } catch {
    mobile = false;
  }
  return {
    gpu: readGpuName(),
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    memoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    mobile,
  };
}

let detected: GraphicsQuality | null = null;

/** 初回起動時の既定プリセット（判定はセッション中 1 回だけ。ブラウザ外では「高」） */
export function detectDefaultQuality(): GraphicsQuality {
  if (detected === null) detected = classifyDevice(readDeviceHints());
  return detected;
}

/** テスト用: 判定結果のキャッシュを差し替える */
export function _setDetectedQualityForTest(q: GraphicsQuality | null): void {
  detected = q;
}
