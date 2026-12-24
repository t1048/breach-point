import type { Engine } from '@babylonjs/core/Engines/engine';
import { EffectRenderer, EffectWrapper } from '@babylonjs/core/Materials/effectRenderer';
import type { Effect } from '@babylonjs/core/Materials/effect';
import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture';
import type { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import { glsl } from './shaders';

/** 全画面の矩形に 1 つのシェーダを掛ける。座標は vUV（左下原点） */
export class FullscreenPass {
  private readonly wrapper: EffectWrapper;
  private bind: ((e: Effect) => void) | null = null;

  constructor(
    engine: Engine,
    private readonly quad: EffectRenderer,
    name: string,
    fragment: string,
    uniforms: string[],
    samplers: string[],
  ) {
    this.wrapper = new EffectWrapper({
      engine,
      name,
      fragmentShader: glsl(fragment),
      uniformNames: uniforms,
      samplerNames: samplers,
    });
    this.wrapper.onApplyObservable.add(() => this.bind?.(this.wrapper.effect));
  }

  /** target が null なら今つながっている画面へ描く */
  draw(target: RenderTargetTexture | null, bind: (e: Effect) => void): void {
    this.bind = bind;
    this.quad.render(this.wrapper, target);
    this.bind = null;
  }
  dispose(): void {
    this.wrapper.dispose();
  }
}

/** レンダーターゲットの色・深度を入力に挿す */
export function bindInternal(e: Effect, name: string, tex: InternalTexture | null | undefined): void {
  if (tex) e._bindTexture(name, tex);
}
