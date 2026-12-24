import { Disposable } from './disposable';
import { Vector2, nextUuid } from './math';

export const RepeatWrapping = 'repeat';
export const ClampToEdgeWrapping = 'clamp';
export type Wrapping = typeof RepeatWrapping | typeof ClampToEdgeWrapping;

/** 画像が sRGB の色か、数値（凹凸・粗さ）か */
export const SRGBColorSpace = 'srgb';
export const NoColorSpace = '';
export type ColorSpace = typeof SRGBColorSpace | typeof NoColorSpace;

export type TextureImage = HTMLCanvasElement | HTMLImageElement | ImageBitmap | null;

/** 画像と貼り方。GPU への転送は描画側が version の変化を見て行う */
export class Texture extends Disposable {
  readonly isTexture = true;
  readonly uuid = nextUuid();
  name = '';
  colorSpace: ColorSpace = NoColorSpace;
  wrapS: Wrapping = ClampToEdgeWrapping;
  wrapT: Wrapping = ClampToEdgeWrapping;
  readonly repeat = new Vector2(1, 1);
  readonly offset = new Vector2(0, 0);
  anisotropy = 1;
  userData: Record<string, unknown> = {};
  version = 0;

  constructor(public image: TextureImage = null) {
    super();
  }
  /** 画像を描き換えたら true にする */
  set needsUpdate(v: boolean) {
    if (v) this.version++;
  }
}

/** canvas に描いた絵。作った時点で転送対象になる */
export class CanvasTexture extends Texture {
  readonly isCanvasTexture = true;

  constructor(canvas: HTMLCanvasElement) {
    super(canvas);
    this.needsUpdate = true;
  }
}
