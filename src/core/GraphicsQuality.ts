/**
 * 画質プリセット（低 / 中 / 高）。性能の低い PC（内蔵 GPU・ソフトウェア描画・コア数の少ない CPU）でも動くよう、
 * ピクセル単価（MSAA・解像度上限）とライト本数（全ライトを全ピクセルで計算する）をまとめて下げる。
 *
 * ライト本数・シャドウマップ解像度・MSAA はシェーダ再コンパイルやバッファ再確保を伴うため、
 * ミッション開始（App 生成）とタイトル表示（共有レンダラ取得）の時点のプリセットで固定する。
 * 光源は画面のマスごとに仕分けて計算するので（gfx/lightGrid.ts）、中・高では部屋の照明や外の灯りを多めに点ける。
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
  /** 描画総ピクセル数の上限（WQHD / 4K 画面での過剰な描画を防ぐ） */
  maxPixels: number;
  /** カメラ近傍の部屋照明に割り当てる PointLight の本数 */
  roomLightSlots: number;
  /** 容疑者 NPC のフラッシュライトに割り当てる SpotLight の本数 */
  flashlightPool: number;
  /** 外の灯り: 0 = 赤青の照り返し 1 灯だけ、1 = 警察車両ごとの回転灯、2 = さらに街灯と前照灯 */
  siegeLights: 0 | 1 | 2;
  /** 発砲炎で周りを照らす光の本数 */
  muzzleLights: number;
  /** 太陽（指向性ライト）のシャドウマップ解像度 */
  sunShadowMap: number;
  /** フラッシュライト・部屋照明のシャドウマップ解像度 */
  localShadowMap: number;
  /** 建築・家具マテリアルに派生 bump / roughness マップを使うか */
  detailedMaterials: boolean;
  /** プリセット選択時に合わせて切り替える AO / 影 / FPS 上限の既定値 */
  ao: boolean;
  shadows: boolean;
  fpsCap: 0 | 60;
}

export const QUALITY_PROFILES: Readonly<Record<GraphicsQuality, Readonly<QualityProfile>>> = {
  low: {
    antialias: false,
    msaaSamples: 0,
    maxPixelRatio: 1.0,
    minPixelRatio: 0.5,
    maxPixels: 1280 * 720,
    roomLightSlots: 4,
    flashlightPool: 2,
    siegeLights: 0,
    muzzleLights: 2,
    sunShadowMap: 1024,
    localShadowMap: 256,
    detailedMaterials: false,
    ao: false,
    shadows: false,
    fpsCap: 60,
  },
  medium: {
    antialias: false,
    msaaSamples: 2,
    maxPixelRatio: 1.25,
    minPixelRatio: 0.6,
    maxPixels: 1920 * 1080,
    roomLightSlots: 12,
    flashlightPool: 3,
    siegeLights: 1,
    muzzleLights: 4,
    sunShadowMap: 1024,
    localShadowMap: 512,
    detailedMaterials: false,
    ao: false,
    shadows: true,
    fpsCap: 60,
  },
  high: {
    antialias: true,
    msaaSamples: 4,
    maxPixelRatio: 1.5,
    minPixelRatio: 0.6,
    maxPixels: 2560 * 1440,
    roomLightSlots: 24,
    flashlightPool: 4,
    siegeLights: 2,
    muzzleLights: 6,
    sunShadowMap: 2048,
    localShadowMap: 512,
    detailedMaterials: true,
    ao: true,
    shadows: true,
    fpsCap: 0,
  },
};

export function effectiveMaxPixelRatio(
  profile: Pick<QualityProfile, 'maxPixelRatio' | 'minPixelRatio' | 'maxPixels'>,
  cssW: number,
  cssH: number,
  dpr: number,
): number {
  const base = Math.min(dpr || 1, profile.maxPixelRatio);
  const area = Math.max(1, cssW * cssH);
  const capByPixels = Math.sqrt(profile.maxPixels / area);
  return Math.max(profile.minPixelRatio, Math.min(base, capByPixels));
}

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
/** AMD の APU 内蔵 GPU（"AMD Radeon(TM) Graphics" や "Radeon Vega 8" / "Radeon 680M" / "780M" 等） */
const AMD_APU = /radeon\(tm\) graphics|radeon graphics|vega \d|radeon\s*(?:\(tm\)|\(r\))?\s*(?:610m|660m|680m|740m|760m|780m|860m|880m|890m|r[2-7]\b)/i;
/** NVIDIA エントリー GPU（GeForce MX / GT 系） */
const NVIDIA_ENTRY = /geforce\s*(?:mx\s*\d+|gt\s*\d+)/i;
/** Apple GPU（MacBook Air 等や Firefox の一般化名） */
const APPLE_GPU = /^apple gpu$/i;

function lower(a: GraphicsQuality, b: GraphicsQuality): GraphicsQuality {
  return GRAPHICS_QUALITIES.indexOf(a) <= GRAPHICS_QUALITIES.indexOf(b) ? a : b;
}

/** 端末の手がかりから初期プリセットを決める（純関数。判定できない材料は無視して高めに倒す） */
export function classifyDevice(h: DeviceHints): GraphicsQuality {
  let q: GraphicsQuality = 'high';
  const gpu = (h.gpu ?? '').trim();
  if (SOFTWARE_GPU.test(gpu)) return 'low';
  if (h.mobile || MOBILE_GPU.test(gpu)) q = lower(q, 'low');
  if (INTEL.test(gpu)) q = lower(q, INTEL_FAST.test(gpu) ? 'medium' : 'low');
  if (AMD_APU.test(gpu)) q = lower(q, 'medium');
  if (NVIDIA_ENTRY.test(gpu)) q = lower(q, 'medium');
  if (APPLE_GPU.test(gpu)) q = lower(q, 'medium');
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
