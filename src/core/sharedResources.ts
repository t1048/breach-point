import { createStudioEnvironment, type Environment } from '../gfx';
import { BabylonRenderer } from '../gfx/babylon/BabylonRenderer';
import { AudioEngine } from './Audio';
import { getQualityProfile } from './Settings';
import type { TextureLibrary } from '../world/Materials';

/**
 * タイトルとゲーム（App）で共有する Babylon.js のレンダラ・環境光・テクスチャ・オーディオ。
 * App は動的 import の別チャンクなので、共有状態は両者が静的に読むこの小さなモジュールに置く。
 */
let sharedRenderer: BabylonRenderer | null = null;
let sharedRendererAA = true;
const environment = createStudioEnvironment();
let sharedTextures: TextureLibrary | null = null;
let sharedAudio: AudioEngine | null = null;

export function acquireSharedRenderer(container: HTMLElement): {
  renderer: BabylonRenderer;
  environment: Environment;
} {
  // MSAA はコンテキスト生成時にしか決められないため、画質プリセットと食い違ったら作り直す。
  // 呼ばれるのはタイトル表示・ミッション開始の時点だけで、旧レンダラを使う画面は既に破棄されている
  const antialias = getQualityProfile().antialias;
  if (sharedRenderer && sharedRendererAA !== antialias) {
    sharedRenderer.dispose();
    sharedRenderer = null;
  }
  if (!sharedRenderer) {
    sharedRenderer = new BabylonRenderer({ antialias });
    sharedRendererAA = antialias;
  }
  if (sharedRenderer.domElement.parentElement !== container) {
    container.appendChild(sharedRenderer.domElement);
  }
  return { renderer: sharedRenderer, environment };
}

export function acquireSharedTextures(create: () => TextureLibrary): TextureLibrary {
  if (!sharedTextures) {
    sharedTextures = create();
  }
  return sharedTextures;
}

export function acquireSharedAudio(): AudioEngine {
  if (!sharedAudio || sharedAudio.isDisposed) {
    sharedAudio = new AudioEngine();
  }
  return sharedAudio;
}


/** HMR 破棄用: 共有リソースをすべて解放する */
export function disposeSharedResources(): void {
  sharedAudio?.dispose();
  sharedAudio = null;
  sharedTextures?.dispose();
  sharedTextures = null;
  sharedRenderer?.dispose();
  sharedRenderer = null;
}
