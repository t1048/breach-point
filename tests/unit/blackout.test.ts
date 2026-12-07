import { afterEach, describe, expect, it, vi } from 'vitest';
import { PowerGrid } from '../../src/rules/Power';
import { BCSM_SKIP_MUL, BCSM_STEPS, bcsmStage } from '../../src/modes/PreAssaultNegotiation';
import { findPanelPlacement } from '../../src/world/BreakerPanel';
import type { Collider } from '../../src/world/WorldBuilder';
import type { RoomDef } from '../../src/core/types';
import { NEG_CFG, suspectFixture, swatFixture } from './helpers/negotiationFixtures';

afterEach(() => vi.restoreAllMocks());

describe('PowerGrid: 外部の供給 × 配電盤', () => {
  it('両方が入っているときだけ通電し、変化したときだけ通知する', () => {
    const p = new PowerGrid();
    const seen: boolean[] = [];
    p.onChange((c) => seen.push(c.on));
    expect(p.on).toBe(true);
    p.setBreaker(false, 'suspect');
    expect(p.on).toBe(false);
    // 停電中にさらに外部を止めても通知は出ない
    p.setUtility(false, 'negotiation');
    // 外部が止まっている間は、ブレーカーを上げても戻らない
    p.setBreaker(true, 'swat');
    expect(p.on).toBe(false);
    p.setUtility(true, 'restore');
    expect(p.on).toBe(true);
    expect(seen).toEqual([false, true]);
  });

  it('交渉の約束: 突入開始から N 秒は SWAT 側だけ電源を落とせない', () => {
    const p = new PowerGrid();
    p.armSwatLock(90);
    // 時計は突入開始まで動かない
    expect(p.tick(30)).toBe(false);
    expect(p.swatLockSec).toBe(90);
    p.startSwatLockClock();
    p.setUtility(false, 'breach');
    expect(p.setBreaker(false, 'swat')).toBe(false);
    expect(p.on).toBe(true);
    // 容疑者側は縛られない
    expect(p.setBreaker(false, 'suspect')).toBe(true);
    p.setBreaker(true, 'suspect');
    expect(p.tick(89)).toBe(false);
    expect(p.tick(1)).toBe(true);
    expect(p.swatCanCut).toBe(true);
    expect(p.setBreaker(false, 'swat')).toBe(true);
  });
});

describe('SWAT 交渉: 行動変化の階段（BCSM）', () => {
  it('信頼の値から段階が決まる', () => {
    expect(bcsmStage(0)).toBe(0);
    expect(bcsmStage(BCSM_STEPS[2]!.at)).toBe(2);
    expect(bcsmStage(100)).toBe(BCSM_STEPS.length - 1);
  });

  it('段階を飛ばした要求は成功率が下がり、傾聴で段階を上げると戻る', () => {
    const { scenario, opt } = swatFixture();
    const release = opt('swat_release');
    expect(release.requires?.()?.met).toBe(false);
    const skipped = release.chance!()!;
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    for (let i = 0; i < 3; i++) opt('swat_listen').run();
    spy.mockRestore();
    expect(scenario.ladder!().index).toBeGreaterThanOrEqual(2);
    expect(release.requires?.()?.met).toBe(true);
    expect(release.chance!()!).toBeGreaterThan(skipped / BCSM_SKIP_MUL - 0.3);
    expect(release.chance!()!).toBeGreaterThan(skipped);
  });

  it('傾聴の伸びは繰り返すほど鈍る（予測の信頼の差分で確認）', () => {
    const { scenario } = swatFixture();
    const gain = () => scenario.previewAction!('swat_listen')!.stats.find((x) => x.stat === 'trust')!.onSuccessDelta;
    const first = gain();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    scenario.options.find((o) => o.id === 'swat_listen')!.run();
    scenario.options.find((o) => o.id === 'swat_listen')!.run();
    spy.mockRestore();
    expect(gain()).toBeLessThan(first);
  });
});

describe('SWAT 交渉: 電源と盗聴器', () => {
  it('電気を止めると消耗が上がり（遮断分＋停電の自然上昇）、電気と人質の取引が選べるようになる', () => {
    const { power, opt, st } = swatFixture({ fatigue: 40 });
    const trade = opt('swat_power_trade');
    expect(trade.disabledReason()).not.toBeNull();
    opt('swat_cut_power').run();
    expect(power.grid.on).toBe(false);
    expect(st.fatigue).toBe(40 + 10 + NEG_CFG.fatiguePerTurnBlackout);
    expect(trade.disabledReason()).toBeNull();
    expect(opt('swat_cut_power').disabledReason()).not.toBeNull();
  });

  it('電気と引き換えの解放が成功すると、人質が減って電気が戻り、もう止めない約束になる', () => {
    const { scenario, power, hostages, opt } = swatFixture();
    opt('swat_cut_power').run();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    opt('swat_power_trade').run();
    spy.mockRestore();
    expect(hostages.length).toBe(1);
    expect(power.grid.on).toBe(true);
    expect(opt('swat_cut_power').disabledReason()).not.toBeNull();
    expect(scenario.plan!.toggles![0]!.disabledReason()).not.toBeNull();
    expect(scenario.outcome().powerLockSec).toBe(NEG_CFG.powerLockSec);
  });

  it('電気と人質の取引は、室内の消耗が高いほど通りやすい', () => {
    const low = swatFixture({ fatigue: 40, cutAtStart: true }).opt('swat_power_trade').chance!()!;
    const high = swatFixture({ fatigue: 90, cutAtStart: true }).opt('swat_power_trade').chance!()!;
    expect(high).toBeGreaterThan(low);
  });

  it('突入プランの停電は、電気が通っているときだけ切り替えられる', () => {
    const { scenario, power, opt } = swatFixture();
    const tg = scenario.plan!.toggles![0]!;
    expect(tg.disabledReason()).toBeNull();
    tg.set(true);
    expect(power.blackout).toBe(true);
    expect(scenario.outcome().breachBlackout).toBe(true);
    opt('swat_cut_power').run();
    expect(tg.disabledReason()).not.toBeNull();
  });

  it('スローフォンは 1 回だけ。成功すると盗聴器が仕掛かる', () => {
    const { scenario, opt } = swatFixture();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    opt('swat_bug').run();
    spy.mockRestore();
    expect(opt('swat_bug').disabledReason()).not.toBeNull();
    expect(scenario.plan!.items().some((it) => it.icon === '📞' && it.tone === 'good')).toBe(true);
    expect(scenario.outcome().bug).toEqual({ planted: true, discovered: false, roomId: 'living' });
  });

  it('選択肢は 6 軸のグループ順に並び、13 個までに収まる（キー 1〜0・Q・W・E）', () => {
    for (const scenario of [swatFixture().scenario, suspectFixture().scenario]) {
      const order = scenario.groups!.map((g) => g.id);
      expect(order).toEqual(['power', 'supplies', 'medical', 'intel', 'time', 'pressure']);
      const idx = scenario.options.map((o) => order.indexOf(o.group ?? ''));
      expect(idx.every((v) => v >= 0)).toBe(true);
      expect([...idx].sort((a, b) => a - b)).toEqual(idx);
      expect(scenario.options.length).toBeLessThanOrEqual(13);
      // 6 軸すべてにカードがある
      expect(new Set(idx).size).toBe(6);
    }
  });
});

describe('容疑者側の交渉: SWAT の電源遮断', () => {
  /** 時間稼ぎを 2 回失敗させて忍耐を 40 まで削る */
  const failStallTwice = (opt: (id: string) => { run(): { text: string }[] }) => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const lines = [...opt('sus_stall').run(), ...opt('sus_stall').run()];
    spy.mockRestore();
    return lines;
  };

  it('忍耐が半分を切ると SWAT が電気を止め、電気を戻せと要求できる', () => {
    const { power, st, scenario, opt } = suspectFixture({ fatigue: 30, hostages: 0 });
    expect(scenario.intro.some((l) => /電気を止められ|cut the power/.test(l.text))).toBe(false);
    expect(opt('sus_power_back').disabledReason()).not.toBeNull();
    const lines = failStallTwice(opt);
    expect(power.grid.on).toBe(false);
    // 通電中の自然上昇 1 回 → 遮断（+10）→ 停電中の自然上昇 1 回
    expect(st.fatigue).toBe(30 + NEG_CFG.fatiguePerTurn + 10 + NEG_CFG.fatiguePerTurnBlackout);
    expect(lines.some((l) => /電気が止められた|power was cut/.test(l.text))).toBe(true);
    expect(opt('sus_power_back').disabledReason()).toBeNull();
  });

  it('交渉の最初から停電していると導入で知らされ、電気を戻させたらもう止められない', () => {
    const { power, scenario, opt, st } = suspectFixture({ cutAtStart: true, hostages: 1, fatigue: 70 });
    expect(scenario.intro.some((l) => /電気を止められ|cut the power/.test(l.text))).toBe(true);
    expect(opt('sus_power_back').disabledReason()).toBeNull();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    opt('sus_power_back').run();
    spy.mockRestore();
    expect(power.grid.on).toBe(true);
    const before = st.fatigue;
    failStallTwice(opt);
    expect(power.grid.on).toBe(true);
    // 通電中の自然上昇だけ（遮断は起きない）
    expect(st.fatigue).toBe(Math.min(100, before + 2 * NEG_CFG.fatiguePerTurn));
    expect(scenario.plan!.items().some((it) => it.icon === '🔒' && it.tone === 'good')).toBe(true);
    expect(scenario.outcome().powerLockSec).toBe(NEG_CFG.powerLockSec);
  });

  it('人質がいないと「電気を戻せ」は通りにくい', () => {
    const withHostage = suspectFixture({ cutAtStart: true, hostages: 1, fatigue: 80 });
    const without = suspectFixture({ cutAtStart: true, hostages: 0, fatigue: 80 });
    // 3 ターン目まで進める（傾聴に相当する安全な手が無いので時間稼ぎを成功させる）
    for (const f of [withHostage, without]) {
      const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
      f.opt('sus_stall').run();
      f.opt('sus_stall').run();
      spy.mockRestore();
    }
    expect(without.opt('sus_power_back').requires!()!.met).toBe(false);
    expect(withHostage.opt('sus_power_back').requires!()!.met).toBe(true);
    expect(without.opt('sus_power_back').chance!()!).toBeLessThan(withHostage.opt('sus_power_back').chance!()!);
  });
});

describe('配電盤の設置場所', () => {
  it('壁があってドアから離れた室内側の面に付く', () => {
    const room: RoomDef = { id: 'k', name: 'キッチン', x: 0, z: 0, width: 6, depth: 4, floorY: 0 };
    const wall = (minX: number, maxX: number, minZ: number, maxZ: number): Collider => ({
      kind: 'wall',
      aabb: { min: { x: minX, y: 0, z: minZ }, max: { x: maxX, y: 3, z: maxZ } },
    });
    const colliders = [wall(-3.1, -2.9, -2, 2), wall(2.9, 3.1, -2, 2), wall(-3, 3, -2.1, -1.9), wall(-3, 3, 1.9, 2.1)];
    // 西の壁の真ん中にドア
    const p = findPanelPlacement({
      rooms: [room],
      doors: [{ id: 'd', x: -3, z: 0, yaw: 90, locked: false, maxAngle: 90 }],
      windows: [],
      colliders,
    });
    expect(p).not.toBeNull();
    expect(Math.hypot(p!.x + 3, p!.z)).toBeGreaterThan(1);
    // 面は壁の室内側で、法線は部屋の中心を向く
    expect(p!.nx * (0 - p!.x) + p!.nz * (0 - p!.z)).toBeGreaterThan(0);
    expect(p!.y).toBeCloseTo(1.45);
  });

  it('屋内の部屋が無ければ置かない', () => {
    const room: RoomDef = { id: 'y', name: 'Yard', x: 0, z: 0, width: 10, depth: 10, outdoor: true };
    expect(findPanelPlacement({ rooms: [room], doors: [], windows: [], colliders: [] })).toBeNull();
  });
});
