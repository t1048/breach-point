import '@babylonjs/core/Engines/Extensions/engine.dynamicTexture';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { Engine } from '@babylonjs/core/Engines/engine';
import { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import { RepeatWrapping, type Texture, type Wrapping } from '../texture';

interface Entry {
  gpu: BaseTexture;
  version: number;
  release: () => void;
}

const wrapMode = (w: Wrapping): number =>
  w === RepeatWrapping ? Constants.TEXTURE_WRAP_ADDRESSMODE : Constants.TEXTURE_CLAMP_ADDRESSMODE;

/** 画像を GPU へ送り、画像が描き換わったら送り直す。シーンをまたいで共有する */
export class TextureStore {
  private readonly entries = new Map<Texture, Entry>();

  constructor(private readonly engine: Engine) {}

  get size(): number {
    return this.entries.size;
  }

  /** 画像がまだ無いテクスチャは null */
  get(tex: Texture): BaseTexture | null {
    const image = tex.image;
    if (!image || image.width === 0) return null;
    let e = this.entries.get(tex);
    if (!e) {
      const internal = this.engine.createDynamicTexture(
        image.width,
        image.height,
        true,
        Constants.TEXTURE_TRILINEAR_SAMPLINGMODE,
      );
      const gpu = new BaseTexture(this.engine, internal);
      const onDispose = (): void => this.drop(tex);
      tex.addEventListener('dispose', onDispose);
      e = { gpu, version: -1, release: () => tex.removeEventListener('dispose', onDispose) };
      this.entries.set(tex, e);
    }
    if (e.version !== tex.version) {
      e.version = tex.version;
      e.gpu.wrapU = wrapMode(tex.wrapS);
      e.gpu.wrapV = wrapMode(tex.wrapT);
      e.gpu.anisotropicFilteringLevel = tex.anisotropy;
      this.engine.updateDynamicTexture(e.gpu.getInternalTexture(), image as HTMLCanvasElement, true);
    }
    return e.gpu;
  }

  private drop(tex: Texture): void {
    const e = this.entries.get(tex);
    if (!e) return;
    this.entries.delete(tex);
    e.release();
    e.gpu.dispose();
  }
  /** 描画コンテキストが作り直されたとき、全画像を送り直させる */
  invalidate(): void {
    for (const e of this.entries.values()) e.version = -1;
  }
  dispose(): void {
    for (const tex of [...this.entries.keys()]) this.drop(tex);
  }
}
