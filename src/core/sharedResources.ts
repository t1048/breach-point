import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AudioEngine } from './Audio';
import type { TextureLibrary } from '../world/Materials';

/**
 * タイトルとゲーム（App）で共有する WebGL レンダラ・環境マップ・テクスチャ・オーディオ。
 * App は動的 import の別チャンクなので、共有状態は両者が静的に読むこの小さなモジュールに置く。
 */
let sharedRenderer: THREE.WebGLRenderer | null = null;
let sharedEnvTex: THREE.Texture | null = null;
let sharedTextures: TextureLibrary | null = null;
let sharedAudio: AudioEngine | null = null;

export function acquireSharedRenderer(container: HTMLElement): {
  renderer: THREE.WebGLRenderer;
  envTex: THREE.Texture;
} {
  if (!sharedRenderer) {
    sharedRenderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // 室内の明暗差を潰さないトーンマップ + 近傍照明の柔らかい影
    sharedRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    sharedRenderer.shadowMap.type = THREE.PCFShadowMap;
    // GTAOPass 内の法線描画パスでシャドウマップが二重レンダリングされるのを防ぐ
    sharedRenderer.shadowMap.autoUpdate = false;
  }
  if (sharedRenderer.domElement.parentElement !== container) {
    container.appendChild(sharedRenderer.domElement);
  }
  if (!sharedEnvTex) {
    // 軽量プロシージャル環境マップ（IBL）をセッション中 1 回だけ生成して PBR の金属・石材に立体感を与える
    const pmrem = new THREE.PMREMGenerator(sharedRenderer);
    const roomEnv = new RoomEnvironment();
    sharedEnvTex = pmrem.fromScene(roomEnv, 0.04).texture;
    sharedEnvTex.userData.shared = true;
    roomEnv.dispose();
    pmrem.dispose();
  }
  return { renderer: sharedRenderer, envTex: sharedEnvTex };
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
  sharedEnvTex?.dispose();
  sharedEnvTex = null;
  sharedRenderer?.dispose();
  sharedRenderer?.domElement.remove();
  sharedRenderer = null;
}
