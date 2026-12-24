import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    chunkSizeWarningLimit: 750,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // ゲーム本体（App）と DataLoader（マップ生成器を含む）は main.ts の動的 import で別チャンクになる。
          // 生成器を手動グループにすると、共有モジュール（core/types・core/seed 等）ごと巻き込んで
          // 起動チャンクから静的に読まれてしまうため、グループは描画エンジンだけにする
          groups: [
            {
              name: 'babylon',
              test: /[\\/]node_modules[\\/]@babylonjs[\\/]/,
            },
          ],
        },
      },
    },
  },
});
