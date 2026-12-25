import { expect, test } from '@playwright/test';
import { app, collectErrors, expectApart, openMission } from './helpers';

const SMALL = 'stage=random_small&seed=7';

test('ブリーフィングは先頭から表示され、開始ボタンも見えている', async ({ page }) => {
  const errors = collectErrors(page);
  await openMission(page, SMALL);
  expect(await page.locator('.bfs-card').evaluate((e) => e.scrollTop)).toBe(0);
  await expect(page.locator('.bfs-start')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.bfs-start')).toBeFocused();
  expect(errors).toEqual([]);
});

test('チュートリアルは字幕・照準・分隊パネル・ミニマップに重ならない', async ({ page }) => {
  await openMission(page, SMALL);
  await app.start(page);
  const tour = page.locator('.sqt-tip');
  await expect(tour).toBeVisible();
  for (const other of ['.cqb-hud .dot', '.cqb-hud .bottom-left']) await expectApart(tour, page.locator(other));
  await expectApart(tour, page.getByText(/膠着中/));
  await expectApart(tour, page.locator('[data-role="minimap"]'));
});

test('マウスが固定されるまで時間は進まず、クリックで動き出す', async ({ page }) => {
  // 最初の固定要求を拒む（Esc の直後に Chrome が拒むのと同じ状態）
  await page.addInitScript(() => {
    const real = Element.prototype.requestPointerLock;
    let denied = 2;
    Element.prototype.requestPointerLock = function (...args) {
      return denied-- > 0 ? Promise.reject(new DOMException('denied', 'SecurityError')) : real.apply(this, args);
    };
  });
  const errors = collectErrors(page);
  await openMission(page, SMALL);
  await app.start(page);
  await expect(page.locator('.cqb-hud .prompt')).toContainText('時間は止まっています');
  await page.waitForTimeout(2000);
  expect(await app.time(page)).toBe(0);
  await page.mouse.click(640, 200);
  await expect(page.locator('.cqb-hud .prompt')).toBeHidden();
  await expect.poll(() => app.time(page)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('容疑者モードの案内に、使えない操作と未解放の仕掛けが出ない', async ({ page }) => {
  await openMission(page, `${SMALL}&mode=suspect`);
  const card = page.locator('.bfs-card');
  await expect(card).toContainText('ドアを施錠');
  await expect(card).not.toContainText('窓を板で塞ぐ');
  await expect(card).not.toContainText('罠を仕掛ける');
  await expect(card).not.toContainText('拳銃のみ');
  const prompt = page.locator('.cqb-hud .prompt');
  await expect(prompt).not.toContainText('部隊指揮');
  await expect(prompt).toContainText('人質確保');
});

test('容疑者モードは、最初から停電している状況でも始められる', async ({ page }) => {
  await page.route('**/data/siege.json', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ json: { ...(await res.json()), powerPreCutChance: 1 } });
  });
  const errors = collectErrors(page);
  await openMission(page, `${SMALL}&mode=suspect`);
  await app.start(page);
  await app.step(page, 2);
  await app.end(page, true);
  await expect(page.locator('.rs-panel')).toBeVisible();
  expect(errors).toEqual([]);
});

test('ブリーフィングと交渉の経過時間が食い違わない', async ({ page }) => {
  await openMission(page, SMALL);
  await expect(page.locator('.bfs-card')).toContainText('約1時間');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/通報から約 1 時間、交渉が始まった/)).toBeVisible();
});

test('建物の候補を絞ったマップは、突入口を選び直しても同じ建物のまま', async ({ page }) => {
  // シード 3 は、絞らなければ別の建物になる（tests/unit/seedPool.test.ts が保証する）
  await openMission(page, 'stage=random_small&seed=3&motif=japanese_house');
  const motif = (): Promise<string | undefined> => page.evaluate(() => window.__cqbApp!.replay.map.motif);
  expect(await motif()).toBe('japanese_house');
  const other = page.locator('.bfs-lo-btn[data-entry-id]:not(.active)').first();
  const id = await other.getAttribute('data-entry-id');
  await other.click();
  await expect(page.locator(`.bfs-lo-btn.active[data-entry-id="${id}"]`)).toBeVisible();
  expect(await motif()).toBe('japanese_house');
});

test.describe('スマホ', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('出動の代わりに PC で開く案内が出る（共有 URL でも）', async ({ page }) => {
    await page.goto(`./?${SMALL}`);
    await expect(page.locator('[data-role="pc-required"]')).toBeVisible();
    await expect(page.locator('.tts-start')).toContainText('PC に送る');
    expect(await page.evaluate(() => window.__cqbApp)).toBeUndefined();
  });
});

test('日替わり事件: タイトルから始まり、結果が記録・共有できる', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.tts-daily')).toContainText('日替わり事件 #');
  await page.locator('[data-action="daily"]').click();
  await page.waitForFunction(() => window.__cqbApp !== undefined);
  await expect(page.locator('.bfs-card')).toContainText('日替わり事件 #');
  await expect(page.locator('.bfs-reroll')).toHaveCount(0);
  await app.start(page);
  await app.step(page, 2);
  await app.end(page, true);
  await expect(page.locator('[data-role="daily"]')).toContainText('🙋');
  await expect(page.locator('[data-action="share-daily"]')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cqb.daily.v1')!));
  expect(Object.values(saved.records)).toMatchObject([{ attempts: 1, result: { cleared: false } }]);
});

test('リプレイ: 結果画面から開いて再生し、閉じると結果画面に戻る', async ({ page }) => {
  const errors = collectErrors(page);
  await openMission(page, SMALL);
  await app.start(page);
  await app.step(page, 12);
  await app.end(page, true);
  await page.locator('[data-action="replay"]').click();
  const replay = page.locator('[data-role="replay"]');
  await expect(replay).toBeVisible();
  // 間取り図と人物が描かれている（1 色の画面ではない）
  const colors = await replay.locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
    return { count: seen.size, swat: seen.has(0x56c8d8), suspect: seen.has(0xff6b6b), civilian: seen.has(0xffd24d) };
  });
  expect(colors.count).toBeGreaterThan(50);
  expect(colors).toMatchObject({ swat: true, suspect: true, civilian: true });
  // Enter が裏のリザルト画面（リトライ）に届かない
  await replay.locator('canvas').focus().catch(() => undefined);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(replay).toHaveCount(0);
  await expect(page.locator('.rs-panel')).toBeVisible();
  expect(errors).toEqual([]);
});
