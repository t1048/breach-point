import { describe, expect, it } from 'vitest';
import { DEFAULT_SWAT_INTEL, type RoomDef } from '../../src/core/types';
import { decideEntryUtility, SwatIntel } from '../../src/modes/suspect_mode/swat/swatIntel';

const ROOMS: RoomDef[] = [
  { id: 'a', name: 'A', x: 0, z: 0, width: 4, depth: 4 },
  { id: 'b', name: 'B', x: 10, z: 0, width: 4, depth: 4 },
];
const roomAt = (p: { x: number; z: number }): RoomDef | null =>
  ROOMS.find((r) => Math.abs(p.x - r.x) <= r.width / 2 && Math.abs(p.z - r.z) <= r.depth / 2) ?? null;

function run(intel: SwatIntel, sec: number): void {
  for (let t = 0; t < sec; t += 0.1) intel.tick(0.1);
}

describe('decideEntryUtility（SWAT モードの recommendEntry と同じ規則）', () => {
  const full = { flash: 4, gas: 3 };
  it('何も分からない・誰もいない部屋には投げない', () => {
    expect(decideEntryUtility({ threat: false, civilians: false }, full)).toBe('none');
    expect(decideEntryUtility({ threat: false, civilians: true }, full)).toBe('none');
  });
  it('容疑者と人質 → 閃光（ガスは人質を巻き込む）。閃光が尽きていれば投げない', () => {
    expect(decideEntryUtility({ threat: true, civilians: true }, full)).toBe('flash');
    expect(decideEntryUtility({ threat: true, civilians: true }, { flash: 0, gas: 3 })).toBe('none');
  });
  it('容疑者のみ → ガス。ガスが無ければ閃光、どちらも無ければ素で入る', () => {
    expect(decideEntryUtility({ threat: true, civilians: false }, full)).toBe('gas');
    expect(decideEntryUtility({ threat: true, civilians: false }, { flash: 2, gas: 0 })).toBe('flash');
    expect(decideEntryUtility({ threat: true, civilians: false }, { flash: 0, gas: 0 })).toBe('none');
  });
});

describe('SwatIntel', () => {
  it('知識は手段ごとの鮮度で失効する（物音は目視より早く古くなる）', () => {
    const intel = new SwatIntel(DEFAULT_SWAT_INTEL, roomAt);
    intel.reportThreat({ x: 0, y: 0, z: 0 }, 'heard');
    intel.reportThreat({ x: 10, y: 0, z: 0 }, 'seen');
    expect(intel.view('a').threat).toBe(true);
    run(intel, DEFAULT_SWAT_INTEL.heardFreshSec + 1);
    expect(intel.view('a').threat).toBe(false);
    expect(intel.view('b').threat).toBe(true);
    run(intel, DEFAULT_SWAT_INTEL.seenFreshSec);
    expect(intel.view('b').threat).toBe(false);
    expect(intel.estimate()).toBeNull();
  });

  it('確かめて空だった部屋は「知っている」。確かめている最中の新しい物音は打ち消さない', () => {
    const intel = new SwatIntel(DEFAULT_SWAT_INTEL, roomAt);
    expect(intel.knows('a')).toBe(false);
    intel.reportEmpty('a');
    expect(intel.knows('a')).toBe(true);
    expect(intel.view('a').empty).toBe(true);
    intel.reportThreat({ x: 0, y: 0, z: 1 }, 'heard');
    intel.reportEmpty('a');
    expect(intel.view('a').threat).toBe(true);
    run(intel, 6);
    intel.reportEmpty('a');
    expect(intel.view('a').threat).toBe(false);
  });

  it('籠城の推定は同じ部屋に証拠が出続ける間だけ伸び、途絶えたら消える', () => {
    const intel = new SwatIntel(DEFAULT_SWAT_INTEL, roomAt);
    expect(intel.stayEstimate()).toBeNull();
    for (let i = 0; i < 5; i++) {
      intel.reportThreat({ x: 0, y: 0, z: 0 }, 'heard');
      run(intel, 5);
    }
    expect(intel.stayEstimate()?.roomId).toBe('a');
    expect(intel.stayEstimate()!.sec).toBeGreaterThan(20);
    // 別の部屋で聞こえたら数え直し
    intel.reportThreat({ x: 10, y: 0, z: 0 }, 'heard');
    expect(intel.stayEstimate()?.roomId).toBe('b');
    expect(intel.stayEstimate()!.sec).toBeLessThan(1);
    run(intel, DEFAULT_SWAT_INTEL.heardFreshSec + 1);
    expect(intel.stayEstimate()).toBeNull();
  });
});
