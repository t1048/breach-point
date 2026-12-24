import type { Camera } from './camera';
import { Disposable } from './disposable';
import type { Scene } from './object3d';

/** 画面以外の描画先（半精度の線形色）。GPU の実体は描画側が初回に作る */
export class RenderTarget extends Disposable {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    super();
  }
}

/** 先端カメラ映像（オプティワンド）の見え方 */
export interface FeedUniforms {
  time: number;
  gain: number;
  /** 暗視映像なら 1 */
  nvg: number;
  nvgGain: number;
  nvgGrain: number;
  phosphor: [number, number, number];
  glareX: number;
  glareY: number;
  bloom: number;
  whiteout: number;
}

/** 画面上の矩形（CSS ピクセル、左上原点） */
export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 描画の窓口。実装は babylon/BabylonRenderer */
export interface Renderer {
  readonly domElement: HTMLCanvasElement;
  toneMappingExposure: number;
  shadowsEnabled: boolean;
  getPixelRatio(): number;
  setPixelRatio(ratio: number): void;
  /** CSS ピクセルでの大きさ。updateStyle=false なら canvas の CSS には触らない */
  setSize(width: number, height: number, updateStyle?: boolean): void;
  getSize(): { width: number; height: number };
  /** 画面へ直接描く。overlay なら色を残し、深度だけ消して重ねる */
  render(scene: Scene, camera: Camera, options?: { overlay?: boolean }): void;
  /** 画面外へ線形色のまま描く */
  renderToTarget(scene: Scene, camera: Camera, target: RenderTarget): void;
  /** renderToTarget の結果を先端カメラ映像に加工して画面の一部へ描く */
  drawFeed(target: RenderTarget, uniforms: Readonly<FeedUniforms>, rect: ScreenRect): void;
  /** シーンのために作った GPU 資源を捨てる（シーンを使い終わったら必ず呼ぶ） */
  releaseScene(scene: Scene): void;
  readonly stats: { geometries: number; textures: number; programs: number };
  dispose(): void;
}
