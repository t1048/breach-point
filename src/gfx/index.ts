/**
 * シーンの記述（位置・形・材質・光源）と数学型。描画エンジンにも DOM にも依存しない。
 * Babylon.js を import してよいのは src/gfx/babylon/ だけ。設計は docs/design/babylon-migration.md。
 */
export * from './math';
export * from './object3d';
export * from './camera';
export * from './light';
export * from './texture';
export * from './geometry';
export * from './shapes';
export * from './material';
export * from './mesh';
export * from './raycaster';
export * from './environment';
export * from './renderer';
