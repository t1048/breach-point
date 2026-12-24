import { Constants } from '@babylonjs/core/Engines/constants';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import type { PerspectiveCamera } from '../camera';
import type { Scene } from '../object3d';
import type { BabylonRenderer } from './BabylonRenderer';
import { FullscreenPass, bindInternal } from './FullscreenPass';
import {
  AO_BLUR_FRAGMENT,
  AO_BLUR_UNIFORMS,
  AO_FRAGMENT,
  AO_UNIFORMS,
  OUTPUT_FRAGMENT,
  OUTPUT_UNIFORMS,
} from './postShaders';

const AO_INTENSITY = 0.85;

interface Buffers {
  width: number;
  height: number;
  color: RenderTargetTexture;
  ao: RenderTargetTexture;
  aoTmp: RenderTargetTexture;
}

/**
 * ワールド描画のポストプロセス: AO（接地・隅の陰影）→ 周辺減光・暗視装置・トーンマップ・sRGB。
 * 一人称装備は別シーンで後から重ねるため、ここには含めない。
 */
export class PostFX {
  private buffers: Buffers | null = null;
  private readonly aoPass: FullscreenPass;
  private readonly blurPass: FullscreenPass;
  private readonly outputPass: FullscreenPass;
  private aoEnabled = true;
  private readonly nvg = {
    amount: 0,
    gain: 14,
    bloom: 0,
    flare: 0,
    glareX: 0.5,
    glareY: 0.5,
    time: 0,
    phosphor: [0.8, 0.9, 1] as [number, number, number],
    grain: 1,
    whiteout: 0,
  };

  constructor(
    private readonly renderer: BabylonRenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly msaaSamples = 4,
  ) {
    const { engine, quad } = renderer;
    this.aoPass = new FullscreenPass(engine, quad, 'cqbAo', AO_FRAGMENT, AO_UNIFORMS, ['depthSampler']);
    this.blurPass = new FullscreenPass(engine, quad, 'cqbAoBlur', AO_BLUR_FRAGMENT, AO_BLUR_UNIFORMS, ['aoSampler', 'depthSampler']);
    this.outputPass = new FullscreenPass(engine, quad, 'cqbOutput', OUTPUT_FRAGMENT, OUTPUT_UNIFORMS, ['source', 'aoSampler']);
  }

  /**
   * 暗視装置の画面効果。amount 0..1（装着の切り替えで補間）、gain は増幅率（暗いほど大きく、オートゲートで低下）、
   * bloom 0..1 は光源周囲の局所ハロー強度、flare 0..1 は急照射直後の一瞬の露出跳ね上がり。
   */
  setNightVision(
    amount: number,
    gain: number,
    bloom: number,
    time: number,
    flare = 0,
    glareUvX = 0.5,
    glareUvY = 0.5,
    opts?: { phosphor?: readonly [number, number, number]; grain?: number; whiteout?: number },
  ): void {
    const n = this.nvg;
    if (opts?.phosphor) n.phosphor = [...opts.phosphor];
    if (opts?.grain !== undefined) n.grain = opts.grain;
    n.whiteout = opts?.whiteout ?? 0;
    n.amount = amount;
    n.gain = gain;
    n.bloom = bloom;
    n.flare = flare;
    n.glareX = glareUvX;
    n.glareY = glareUvY;
    n.time = time;
  }

  /** 低解像度まで落ちた環境では AO を切って負荷を下げる。 */
  setAO(on: boolean): void {
    this.aoEnabled = on;
  }

  /** 画面の画素数に合わせて描画先を用意する（解像度倍率・窓の大きさが変わったら作り直す） */
  private ensureBuffers(): Buffers {
    const { width, height } = this.renderer.pixelSize;
    const old = this.buffers;
    if (old && old.width === width && old.height === height) return old;
    this.releaseBuffers();
    const half = { width: Math.max(1, width >> 1), height: Math.max(1, height >> 1) };
    const gray = (name: string): RenderTargetTexture => {
      const t = new RenderTargetTexture(name, half, this.renderer.resourceScene, {
        generateMipMaps: false,
        generateDepthBuffer: false,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA,
        samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
      });
      t.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
      t.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
      return t;
    };
    this.buffers = {
      width,
      height,
      color: this.renderer.createColorTarget('world', width, height, this.msaaSamples),
      ao: gray('ao'),
      aoTmp: gray('aoTmp'),
    };
    return this.buffers;
  }
  private releaseBuffers(): void {
    this.buffers?.color.dispose();
    this.buffers?.ao.dispose();
    this.buffers?.aoTmp.dispose();
    this.buffers = null;
  }

  render(): void {
    const b = this.ensureBuffers();
    this.renderer.renderLinear(this.scene, this.camera, b.color);
    if (this.aoEnabled) this.drawAo(b);
    const n = this.nvg;
    this.outputPass.draw(null, (e) => {
      bindInternal(e, 'source', b.color.getInternalTexture());
      bindInternal(e, 'aoSampler', b.ao.getInternalTexture());
      e.setFloat('aoIntensity', this.aoEnabled ? AO_INTENSITY : 0);
      e.setFloat('exposure', this.renderer.toneMappingExposure);
      e.setFloat4('nvg', n.amount, n.gain, n.bloom, n.flare);
      e.setFloat2('nvgLook', n.grain, n.whiteout);
      e.setFloat3('phosphor', n.phosphor[0], n.phosphor[1], n.phosphor[2]);
      e.setFloat2('glarePos', n.glareX, n.glareY);
      e.setFloat2('aspectTime', b.width / b.height, n.time);
    });
  }

  private drawAo(b: Buffers): void {
    const depth = b.color.depthStencilTexture;
    const p = this.camera.projectionMatrix.elements;
    const lens = [1 / p[0]!, 1 / p[5]!, this.camera.near, this.camera.far] as const;
    this.aoPass.draw(b.ao, (e) => {
      bindInternal(e, 'depthSampler', depth);
      e.setFloat4('lens', ...lens);
      e.setFloat2('texel', 1 / b.width, 1 / b.height);
    });
    const blur = (from: RenderTargetTexture, to: RenderTargetTexture, x: number, y: number): void =>
      this.blurPass.draw(to, (e) => {
        bindInternal(e, 'aoSampler', from.getInternalTexture());
        bindInternal(e, 'depthSampler', depth);
        e.setFloat4('lens', ...lens);
        e.setFloat2('stride', x, y);
      });
    blur(b.ao, b.aoTmp, 2 / b.width, 0);
    blur(b.aoTmp, b.ao, 0, 2 / b.height);
  }

  dispose(): void {
    this.releaseBuffers();
    this.aoPass.dispose();
    this.blurPass.dispose();
    this.outputPass.dispose();
  }
}
