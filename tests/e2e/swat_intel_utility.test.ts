import { afterEach, describe, expect, it } from 'vitest';
import { TearGas } from '../../src/weapons/TearGas';
import { makeSingleRoomMap } from './helpers/headlessWorld';
import { createSwatHarness, type SwatHarness } from './helpers/simDriver';

/**
 * 敵 SWAT（容疑者モード）の閃光弾・CS ガス:
 * - 携行数は SWAT モードの分隊と同じ（閃光 4・ガス 3）で、時間で補充されない
 * - 施錠扉を破る前にドア下をミラーで確かめ、見えたものだけで閃光・ガス・素の突入を決める
 */
describe('敵 SWAT: 索敵に基づく閃光・ガスと有限の携行数', () => {
  const harnesses: SwatHarness[] = [];
  afterEach(() => {
    while (harnesses.length > 0) harnesses.pop()!.dispose();
  });
  const make = (playerPos: { x: number; y: number; z: number }): SwatHarness => {
    const h = createSwatHarness({
      map: makeSingleRoomMap({ lockedDoor: true, includeCover: false }),
      spawns: [{ x: 0, y: 0, z: 7 }],
      count: 1,
      playerPos,
      playerHp: 1e9,
      startAssault: true,
      tearGasFactory: (colliders, bus, ceiling) => new TearGas(colliders, bus, ceiling),
    });
    harnesses.push(h);
    h.player.isCrouching = true;
    return h;
  };
  const radioTexts = (h: SwatHarness): string[] => h.recorder.of('allyRadio').map((e) => e.payload.text);
  const flashThrows = (h: SwatHarness): number => h.recorder.of('flashDetonated').filter((e) => e.payload.thrower?.startsWith('swat_')).length;

  it('ミラーで中に容疑者が見えた部屋は、破った直後にガスを入れる（人質なし）', () => {
    // ドア（z=4）の正面奥。ミラーの視野の中心線上
    const h = make({ x: 0, y: 0, z: -2 });
    for (let t = 0; t < 60 && h.recorder.count('doorBreached') === 0; t += 0.5) h.step(0.5, 0.05);
    expect(h.recorder.count('doorBreached')).toBeGreaterThanOrEqual(1);
    expect(radioTexts(h).some((s) => s.includes('ミラー') || s.includes('ドア下') || s.includes('ワンド'))).toBe(true);
    h.step(4, 0.05);
    expect(h.recorder.count('gasDetonated')).toBeGreaterThanOrEqual(1);
  });

  it('ミラーの視野の外に潜んでいれば、何も投げずに素で破って入る', () => {
    // ドアと同じ壁際の隅（ドア中心から見て 80° 以上横）。ミラーの半視野 55° の外
    const h = make({ x: 3.4, y: 0, z: 3.4 });
    for (let t = 0; t < 60 && h.recorder.count('doorBreached') === 0; t += 0.5) h.step(0.5, 0.05);
    expect(h.recorder.count('doorBreached')).toBeGreaterThanOrEqual(1);
    h.step(1.0, 0.05);
    expect(flashThrows(h)).toBe(0);
    expect(h.recorder.count('gasDetonated')).toBe(0);
  });

  it('閃光弾・ガスは時間で補充されない（突入後 5 分経っても携行数のまま）', () => {
    const h = make({ x: 3.4, y: 0, z: -30 }); // 建物の外の遠く（見つからない）
    const tactics = (h.team as unknown as { tactics: { utilityLeft: { flash: number; gas: number } } }).tactics;
    expect(tactics.utilityLeft).toEqual({ flash: 4, gas: 3 });
    h.step(300, 0.1);
    expect(tactics.utilityLeft.flash).toBeLessThanOrEqual(4);
    expect(tactics.utilityLeft.gas).toBeLessThanOrEqual(3);
    expect(flashThrows(h)).toBe(4 - tactics.utilityLeft.flash);
  });
});
