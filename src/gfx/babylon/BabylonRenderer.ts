import { Constants } from '@babylonjs/core/Engines/constants';
import { Engine } from '@babylonjs/core/Engines/engine';
import { EffectRenderer } from '@babylonjs/core/Materials/effectRenderer';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import { Scene as BScene } from '@babylonjs/core/scene';
import type { Camera } from '../camera';
import type { Scene } from '../object3d';
import type { FeedUniforms, RenderTarget, Renderer, ScreenRect } from '../renderer';
import { FrameBlock } from './FrameBlock';
import { FullscreenPass, bindInternal } from './FullscreenPass';
import { SceneView } from './SceneView';
import { FEED_FRAGMENT, FEED_UNIFORMS } from './postShaders';
import { registerShaders } from './shaders';
import { TextureStore } from './TextureStore';

export interface BabylonRendererOptions {
  antialias: boolean;
  /** 背景を透かして下の DOM を見せるか */
  alpha?: boolean;
  powerPreference?: WebGLPowerPreference;
}

/** Babylon.js（WebGL2）による描画。画面 1 枚（canvas）につき 1 つ作る */
export class BabylonRenderer implements Renderer {
  readonly domElement: HTMLCanvasElement;
  toneMappingExposure = 1;
  shadowsEnabled = true;
  readonly engine: Engine;
  /** 全画面パス用の矩形（PostFX と共用） */
  readonly quad: EffectRenderer;
  private readonly textures: TextureStore;
  private readonly block: FrameBlock;
  private readonly views = new Map<Scene, SceneView>();
  private readonly targets = new Map<RenderTarget, RenderTargetTexture>();
  /** 画面外の描画先の持ち主になる空のシーン */
  readonly resourceScene: BScene;
  private readonly feedPass: FullscreenPass;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private disposed = false;

  constructor(options: BabylonRendererOptions) {
    registerShaders();
    this.domElement = document.createElement('canvas');
    this.domElement.style.display = 'block';
    this.engine = new Engine(
      this.domElement,
      options.antialias,
      {
        alpha: options.alpha ?? false,
        premultipliedAlpha: true,
        stencil: false,
        powerPreference: options.powerPreference ?? 'high-performance',
        audioEngine: false,
        disableWebGL2Support: false,
        doNotHandleTouchAction: true,
        // 解放演出や画質変更で作り直すたびに残ると、ブラウザの上限で他の画面が落ちる
        loseContextOnDispose: true,
      },
      false,
    );
    if (this.engine.webGLVersion < 2) throw new Error('WebGL2 に対応したブラウザが必要です');
    // 一度だけ描く画面（ブリーフィング等）が欠けないよう、シェーダは使う時点で必ず出来上がっているようにする
    this.engine.getCaps().parallelShaderCompile = undefined;
    this.textures = new TextureStore(this.engine);
    this.block = new FrameBlock(this.engine);
    this.quad = new EffectRenderer(this.engine);
    this.resourceScene = new BScene(this.engine);
    this.resourceScene.detachControl();
    this.feedPass = new FullscreenPass(this.engine, this.quad, 'cqbFeed', FEED_FRAGMENT, FEED_UNIFORMS, ['source']);
    this.engine.onContextRestoredObservable.add(() => {
      this.textures.invalidate();
      for (const v of this.views.values()) v.invalidate();
    });
  }

  // ---------- 大きさ ----------

  getPixelRatio(): number {
    return this.ratio;
  }
  setPixelRatio(ratio: number): void {
    if (ratio === this.ratio) return;
    this.ratio = ratio;
    this.applySize();
  }
  setSize(width: number, height: number, updateStyle = true): void {
    this.width = width;
    this.height = height;
    if (updateStyle) {
      this.domElement.style.width = `${width}px`;
      this.domElement.style.height = `${height}px`;
    }
    this.applySize();
  }
  getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }
  /** 実際に描く画素数 */
  get pixelSize(): { width: number; height: number } {
    return {
      width: Math.max(1, Math.floor(this.width * this.ratio)),
      height: Math.max(1, Math.floor(this.height * this.ratio)),
    };
  }
  private applySize(): void {
    const { width, height } = this.pixelSize;
    this.engine.setSize(width, height);
  }

  // ---------- 描画 ----------

  private viewOf(scene: Scene): SceneView {
    let v = this.views.get(scene);
    if (!v) this.views.set(scene, (v = new SceneView(this.engine, scene, this.textures, this.block)));
    return v;
  }

  render(scene: Scene, camera: Camera, options: { overlay?: boolean } = {}): void {
    this.engine.restoreDefaultFramebuffer();
    this.viewOf(scene).render(camera, {
      target: null,
      overlay: options.overlay ?? false,
      exposure: this.toneMappingExposure,
      targetWidth: this.pixelSize.width,
      targetHeight: this.pixelSize.height,
      shadows: this.shadowsEnabled,
    });
  }

  /** 線形色のまま Babylon.js の描画先へ描く（PostFX と先端カメラが使う） */
  renderLinear(scene: Scene, camera: Camera, target: RenderTargetTexture): void {
    this.viewOf(scene).render(camera, {
      target,
      overlay: false,
      exposure: 1,
      targetWidth: target.getRenderWidth(),
      targetHeight: target.getRenderHeight(),
      shadows: this.shadowsEnabled,
    });
    // MSAA の結果を読める形にまとめる
    this.engine.restoreDefaultFramebuffer();
  }

  createColorTarget(name: string, width: number, height: number, samples = 1): RenderTargetTexture {
    const rtt = new RenderTargetTexture(name, { width, height }, this.resourceScene, {
      generateMipMaps: false,
      generateDepthBuffer: true,
      type: Constants.TEXTURETYPE_HALF_FLOAT,
      format: Constants.TEXTUREFORMAT_RGBA,
      samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
    });
    rtt.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    rtt.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    // 深度は AO が読む
    rtt.createDepthStencilTexture(0, false, false, 1, Constants.TEXTUREFORMAT_DEPTH32_FLOAT);
    if (samples > 1) {
      rtt.samples = samples;
      rtt.renderTarget!.resolveMSAADepth = true;
    }
    return rtt;
  }

  private targetOf(t: RenderTarget): RenderTargetTexture {
    let rtt = this.targets.get(t);
    if (!rtt) {
      rtt = this.createColorTarget('feed', t.width, t.height);
      this.targets.set(t, rtt);
      const drop = (): void => {
        t.removeEventListener('dispose', drop);
        this.targets.get(t)?.dispose();
        this.targets.delete(t);
      };
      t.addEventListener('dispose', drop);
    }
    return rtt;
  }
  renderToTarget(scene: Scene, camera: Camera, target: RenderTarget): void {
    this.renderLinear(scene, camera, this.targetOf(target));
  }

  drawFeed(target: RenderTarget, u: Readonly<FeedUniforms>, rect: ScreenRect): void {
    const engine = this.engine;
    const source = this.targetOf(target).getInternalTexture();
    engine.restoreDefaultFramebuffer();
    const { width, height } = this.pixelSize;
    const x = rect.left / this.width;
    const y = 1 - (rect.top + rect.height) / this.height;
    const w = rect.width / this.width;
    const h = rect.height / this.height;
    // 矩形は切り抜きと座標変換で表す（全画面パスは表示範囲を毎回全体へ戻すため）
    engine.enableScissor(Math.round(x * width), Math.round(y * height), Math.round(w * width), Math.round(h * height));
    this.feedPass.draw(null, (e) => {
      bindInternal(e, 'source', source);
      e.setFloat4('rect', x, y, w, h);
      e.setFloat4('look', u.time, u.gain, u.nvg, u.nvgGain);
      e.setFloat4('phosphor', u.phosphor[0], u.phosphor[1], u.phosphor[2], u.nvgGrain);
      e.setFloat4('glare', u.glareX, u.glareY, u.bloom, u.whiteout);
      e.setFloat('exposure', this.toneMappingExposure);
    });
    engine.disableScissor();
  }

  // ---------- 後始末 ----------

  releaseScene(scene: Scene): void {
    this.views.get(scene)?.dispose();
    this.views.delete(scene);
  }

  /** 光源の仕分け（クラスタードライティング）。切るのは見比べ・調査用 */
  get lightGridEnabled(): boolean {
    return this.block.gridEnabled;
  }
  set lightGridEnabled(on: boolean) {
    this.block.gridEnabled = on;
  }
  /** 直近に描いたシーンで点いていた光源の数と、そのうち仕分けた数 */
  get lightStats(): { lights: number; gridded: number } {
    return { lights: this.block.lightCount, gridded: this.block.griddedCount };
  }

  get stats(): { geometries: number; textures: number; programs: number } {
    let geometries = 0;
    for (const v of this.views.values()) geometries += v.geometryCount;
    return {
      geometries,
      textures: this.textures.size,
      programs: Object.keys((this.engine as unknown as { _compiledEffects: object })._compiledEffects).length,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of [...this.views.keys()]) this.releaseScene(s);
    for (const t of this.targets.values()) t.dispose();
    this.targets.clear();
    this.feedPass.dispose();
    this.quad.dispose();
    this.block.dispose();
    this.textures.dispose();
    this.resourceScene.dispose();
    this.engine.dispose();
    this.domElement.remove();
  }
}

