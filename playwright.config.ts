import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

/**
 * 実ブラウザでの画面確認。Node のテストでは分からない「見えているか・重なっていないか・始められるか」だけを見る。
 * GPU の無い CI でも動くようソフトウェア描画（SwiftShader）を使う。
 */
const PORT = 4179;
/** Chromium を同梱した環境ではそれを使う（無ければ `npx playwright install chromium` で入れたもの） */
const BUNDLED = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'tests/browser',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  // ソフトウェア描画は CPU を使い切るので、並べすぎない
  workers: process.env.CI ? 2 : 3,
  reporter: 'list',
  use: {
    actionTimeout: 15_000,
    baseURL: `http://localhost:${PORT}/`,
    locale: 'ja-JP',
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      ...(existsSync(BUNDLED) ? { executablePath: BUNDLED } : {}),
    },
  },
  webServer: {
    // 開発ビルドだけが公開する window.__cqbApp / __cqbStep を使うので dev サーバーで動かす
    command: `npx vite --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
  },
});
