import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** 開発ビルドが window に出しているもののうち、確認に使う分 */
interface AppProbe {
  phase: string;
  simTime: number;
  mapId: string;
  replay: { durationSec: number; map: { motif?: string } };
  startMission(): void;
  resumeGame(): void;
  endMission(failed?: boolean): void;
}
declare global {
  interface Window {
    __cqbApp?: AppProbe;
    __cqbStep?: (sec: number) => void;
  }
}

/** ページの例外を集める。最後に空であることを確かめる */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

export async function openMission(page: Page, query: string): Promise<void> {
  await page.goto(`./?${query}`);
  await page.waitForFunction(() => window.__cqbApp !== undefined);
  await expect(page.locator('.bfs-card')).toBeVisible();
}

export const app = {
  start: (page: Page) => page.evaluate(() => window.__cqbApp!.startMission()),
  time: (page: Page) => page.evaluate(() => window.__cqbApp!.simTime),
  step: (page: Page, sec: number) => page.evaluate((s) => window.__cqbStep!(s), sec),
  end: (page: Page, failed: boolean) => page.evaluate((f) => window.__cqbApp!.endMission(f), failed),
};

/** 2 つの要素が画面上で重なっていないこと */
export async function expectApart(a: Locator, b: Locator): Promise<void> {
  const [p, q] = [await a.boundingBox(), await b.boundingBox()];
  if (!p || !q) throw new Error('要素が表示されていない');
  const apart = p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y;
  expect(apart, `${JSON.stringify(p)} と ${JSON.stringify(q)} が重なっている`).toBe(true);
}
