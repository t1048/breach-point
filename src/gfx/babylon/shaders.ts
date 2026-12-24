import '@babylonjs/core/Shaders/ShadersInclude/instancesDeclaration';
import '@babylonjs/core/Shaders/ShadersInclude/instancesVertex';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import { DEPTH_FRAGMENT, DEPTH_VERTEX, SURFACE_FRAGMENT, SURFACE_VERTEX } from './surfaceShader';

/** コメントを落とす（日本語を GLSL に渡さない） */
export function glsl(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

export const SURFACE_SHADER = 'cqbSurface';
export const DEPTH_SHADER = 'cqbDepth';

let registered = false;
export function registerShaders(): void {
  if (registered) return;
  registered = true;
  const store = ShaderStore.ShadersStore;
  store[`${SURFACE_SHADER}VertexShader`] = glsl(SURFACE_VERTEX);
  store[`${SURFACE_SHADER}PixelShader`] = glsl(SURFACE_FRAGMENT);
  store[`${DEPTH_SHADER}VertexShader`] = glsl(DEPTH_VERTEX);
  store[`${DEPTH_SHADER}PixelShader`] = glsl(DEPTH_FRAGMENT);
}
