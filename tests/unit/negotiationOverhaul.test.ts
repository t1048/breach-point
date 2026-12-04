import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NegotiationOutcome, NegotiationStat, SiegeNegotiationConfig } from '../../src/core/types';
import { applyNegotiationOutcome, type NegotiationWorld } from '../../src/modes/NegotiationOutcome';
import { powerGateMet } from '../../src/modes/PreAssaultNegotiation';
import { PowerGrid } from '../../src/rules/Power';
import { SuspectSelfAid } from '../../src/modes/swat_mode/SuspectSelfAid';
import { validateSiege } from '../../src/core/DataLoader';
import { getSuspectUnlocks, getSwatUnlocks, unlockLevel } from '../../src/rules/Progression';
import type { NegotiationScenario } from '../../src/ui/NegotiationPhase';
import { NEG_CFG, fakeSuspect, suspectFixture, swatFixture } from './helpers/negotiationFixtures';

afterEach(() => vi.restoreAllMocks());

const succeed = () => vi.spyOn(Math, 'random').mockReturnValue(0);
const fail = () => vi.spyOn(Math, 'random').mockReturnValue(0.99);

/** メーター（とBCSM の階段）に出ている値 */
function statsOf(s: NegotiationScenario): Map<NegotiationStat, number> {
  const out = new Map<NegotiationStat, number>();
  for (const m of s.meters()) if (m.stat) out.set(m.stat, m.value);
  const l = s.ladder?.();
  if (l?.stat && l.value !== undefined) out.set(l.stat, l.value);
  return out;
}

/** 時間稼ぎを成功させてターンを進める（容疑者モード） */
function advanceSuspect(f: ReturnType<typeof suspectFixture>, n: number): void {
  const spy = succeed();
  for (let i = 0; i < n; i++) f.opt('sus_stall').run();
  spy.mockRestore();
}

describe('siege.json: negotiation', () => {
  it('既定値で読め、欠けたキーは補われ、不正値は拒否される', () => {
    const cfg = validateSiege({}).negotiation;
    expect(cfg.fatiguePerTurn).toBe(6);
    expect(cfg.fatiguePerTurnBlackout).toBe(12);
    expect(cfg.powerGate).toEqual({ minTurn: 3, minFatigue: 65, minHostages: 1, penaltyMul: 0.25, patiencePenalty: 15 });
    expect(cfg.powerLockSec).toBe(90);
    expect(validateSiege({ negotiation: { powerLockSec: 30 } }).negotiation.powerLockSec).toBe(30);
    expect(() => validateSiege({ negotiation: { fatiguePerTurn: 10, fatiguePerTurnBlackout: 5 } })).toThrow();
    expect(() => validateSiege({ negotiation: { powerGate: { minTurn: 2.5 } } })).toThrow();
  });
});

describe('弾薬・防弾ベストの交換は無い', () => {
  it('どちらのモードのカードにも弾薬・ベストの取引が無い', () => {
    for (const s of [suspectFixture().scenario, swatFixture().scenario]) {
      for (const o of s.options) {
        expect(o.label).not.toMatch(/弾薬|防弾|ベスト|Ammo|Armor|Vest/i);
        expect(o.id).not.toMatch(/ammo|vest/);
      }
    }
  });
});

describe('初手の電源要求は通らない（憔悴ゲート）', () => {
  it('条件は 3 ターン目以降・消耗 65 以上・人質 1 名以上', () => {
    expect(powerGateMet(NEG_CFG, { turn: 2, fatigue: 90, hostages: 3 })).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 64, hostages: 3 })).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 65, hostages: 0 })).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 65, hostages: 1 })).toBe(true);
  });

  it('1〜2 ターン目は消耗が高くても成功率 ×0.25、忍耐を余分に削る', () => {
    // 同じ状態で「1 ターン目から条件を満たす」ルールと比べ、倍率だけが違うことを確かめる
    const open: SiegeNegotiationConfig = { ...NEG_CFG, powerGate: { ...NEG_CFG.powerGate, minTurn: 1 } };
    const gated = suspectFixture({ fatigue: 80 });
    const ungated = suspectFixture({ fatigue: 80, cfg: open });
    const g = gated.opt('sus_keep_power');
    const u = ungated.opt('sus_keep_power');
    expect(g.requires!()!.met).toBe(false);
    expect(u.requires!()!.met).toBe(true);
    expect(g.chance!()!).toBeCloseTo(u.chance!()! * NEG_CFG.powerGate.penaltyMul, 10);
    const pg = gated.scenario.previewAction!('sus_keep_power')!.stats.find((x) => x.stat === 'patience')!;
    const pu = ungated.scenario.previewAction!('sus_keep_power')!.stats.find((x) => x.stat === 'patience')!;
    expect(pg.onSuccessDelta).toBe(pu.onSuccessDelta - NEG_CFG.powerGate.patiencePenalty);
    expect(pg.onFailureDelta).toBe(pu.onFailureDelta! - NEG_CFG.powerGate.patiencePenalty);
    // 2 ターン目でもまだ閉じている
    advanceSuspect(gated, 1);
    expect(g.requires!()!.met).toBe(false);
  });

  it('3 ターン目以降で消耗が 65 以上なら成功率が解放される', () => {
    const f = suspectFixture({ fatigue: 55 });
    const keep = f.opt('sus_keep_power');
    const early = keep.chance!()!;
    advanceSuspect(f, 2);
    expect(f.scenario.turn!()).toBe(3);
    // 55 → +6 → +6 = 67
    expect(f.st.fatigue).toBe(55 + 2 * NEG_CFG.fatiguePerTurn);
    expect(keep.requires!()!.met).toBe(true);
    expect(keep.chance!()!).toBeGreaterThan(early * 2);
  });

  it('消耗が足りなければ 3 ターン目以降でも閉じたまま', () => {
    const f = suspectFixture({ fatigue: 30 });
    advanceSuspect(f, 2);
    expect(f.opt('sus_keep_power').requires!()!.met).toBe(false);
  });

  it('電源の約束を取ると、忍耐が半分を切っても SWAT は電気を止めない', () => {
    const f = suspectFixture({ fatigue: 70 });
    advanceSuspect(f, 2);
    const spy = succeed();
    f.opt('sus_keep_power').run();
    spy.mockRestore();
    const spyF = fail();
    f.opt('sus_stall').run();
    f.opt('sus_stall').run();
    spyF.mockRestore();
    expect(f.power.grid.utility).toBe(true);
    expect(f.scenario.outcome().powerLockSec).toBe(NEG_CFG.powerLockSec);
    expect(f.scenario.outcome().breachBlackout).toBe(false);
  });
});

describe('水・食料のジレンマ', () => {
  it('容疑者モード: 差し入れで消耗が回復すると電源要求のゲートが再び閉じ、居場所が漏れる', () => {
    const f = suspectFixture({ fatigue: 60 });
    advanceSuspect(f, 2);
    expect(f.opt('sus_keep_power').requires!()!.met).toBe(true);
    f.opt('sus_supplies').run();
    expect(f.st.fatigue).toBe(15 + NEG_CFG.fatiguePerTurn);
    expect(f.st.fatigue).toBeLessThan(NEG_CFG.powerGate.minFatigue);
    expect(f.opt('sus_keep_power').requires!()!.met).toBe(false);
    expect(f.st.scouted).toBe(true);
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    expect(f.scenario.lastResult()).toBe('compromised');
  });

  it('容疑者モード: 盗聴器を見つけて壊すと漏洩は無効になる', () => {
    const f = suspectFixture();
    f.opt('sus_supplies').run();
    const spy = succeed();
    f.opt('sus_sweep').run();
    spy.mockRestore();
    const o = f.scenario.outcome();
    expect(o.leakedIntelRoomIds).toEqual([]);
    expect(o.bug.discovered).toBe(true);
    expect(f.st.scouted).toBe(false);
  });

  it('SWAT モード: 差し入れで犯人は回復するが、受け取りで 1 部屋の位置情報を得る', () => {
    const f = swatFixture({ fatigue: 70, cutAtStart: true });
    const before = f.opt('swat_power_trade').chance!()!;
    f.opt('swat_supplies').run();
    expect(f.st.fatigue).toBe(15 + NEG_CFG.fatiguePerTurnBlackout);
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    // 消耗が下がったので電気と人質の取引は通りにくくなる（信頼は上がっているのに）
    expect(f.opt('swat_power_trade').chance!()!).toBeLessThan(before + 0.2);
  });
});

describe('予測（previewAction）と実際の変化は完全に一致する', () => {
  type Fixture = { scenario: NegotiationScenario & { previewAction: NonNullable<NegotiationScenario['previewAction']> } };
  const builders: [string, () => Fixture][] = [
    ['容疑者: 初期', () => suspectFixture() as Fixture],
    ['容疑者: 停電・消耗大・仲間あり', () => suspectFixture({ cutAtStart: true, fatigue: 80, allies: [fakeSuspect('a1', 50), fakeSuspect('a2', 60)] }) as Fixture],
    ['容疑者: 人質なし', () => suspectFixture({ hostages: 0, fatigue: 90 }) as Fixture],
    ['SWAT: 初期', () => swatFixture() as Fixture],
    ['SWAT: 停電・消耗大', () => swatFixture({ cutAtStart: true, fatigue: 92 }) as Fixture],
    ['SWAT: 人質なし', () => swatFixture({ hostages: 0 }) as Fixture],
  ];
  /** ゲートが開く状態などに進めた盤面（容疑者は 2 手、SWAT は傾聴 2 回） */
  const advanced = (b: () => Fixture): (() => Fixture) => () => {
    const f = b();
    const spy = succeed();
    const step = f.scenario.options.find((o) => o.id === 'sus_stall' || o.id === 'swat_listen')!;
    step.run();
    step.run();
    spy.mockRestore();
    return f;
  };

  for (const [name, build] of builders) {
    for (const [variant, make] of [
      ['1 ターン目', build],
      ['3 ターン目', advanced(build)],
    ] as const) {
      it(`${name}（${variant}）: すべてのカードの成功時・失敗時`, () => {
        const ids = make().scenario.options.filter((o) => !o.lockedReason && o.disabledReason() === null).map((o) => o.id);
        expect(ids.length).toBeGreaterThan(3);
        for (const id of ids) {
          for (const branch of ['success', 'failure'] as const) {
            const f = make();
            const o = f.scenario.options.find((x) => x.id === id)!;
            const pv = f.scenario.previewAction(id)!;
            if (branch === 'failure' && pv.chance === null) continue;
            const before = statsOf(f.scenario);
            const spy = branch === 'success' ? succeed() : fail();
            o.run();
            spy.mockRestore();
            const after = statsOf(f.scenario);
            for (const [stat, v] of after) {
              const sd = pv.stats.find((x) => x.stat === stat);
              const expected = sd ? (branch === 'success' ? sd.onSuccessDelta : (sd.onFailureDelta ?? 0)) : 0;
              expect(Math.round(v - before.get(stat)!), `${id} ${branch} ${stat}`).toBe(expected);
            }
          }
        }
      });
    }
  }

  it('プレビューには自然上昇（通電 +6 / 停電 +12）が合算されている', () => {
    const on = suspectFixture({ fatigue: 40 }).scenario.previewAction!('sus_probe')!;
    const off = suspectFixture({ fatigue: 40, cutAtStart: true }).scenario.previewAction!('sus_probe')!;
    expect(on.stats.find((x) => x.stat === 'fatigue')!.onSuccessDelta).toBe(NEG_CFG.fatiguePerTurn);
    expect(off.stats.find((x) => x.stat === 'fatigue')!.onSuccessDelta).toBe(NEG_CFG.fatiguePerTurnBlackout);
  });

  it('プレイヤー陣営から見た有利・不利で色分けされる', () => {
    // SWAT: 消耗↑は有利、容疑者: 消耗↑は不利
    const swat = swatFixture().scenario.previewAction!('swat_cut_power')!;
    expect(swat.stats.find((x) => x.stat === 'fatigue')!.polarity).toBe('good');
    expect(swat.stats.find((x) => x.stat === 'tension')!.polarity).toBe('bad');
    const sus = suspectFixture().scenario.previewAction!('sus_probe')!;
    expect(sus.stats.find((x) => x.stat === 'fatigue')!.polarity).toBe('bad');
    // 人質との交換は容疑者にとってトレードオフ
    const trade = suspectFixture().scenario.previewAction!('sus_trade_time')!;
    expect(trade.stats.find((x) => x.stat === 'hostages')!.polarity).toBe('neutral');
    // 失敗時の差分は成否のあるカードだけ
    expect(suspectFixture().scenario.previewAction!('sus_trade_time')!.chance).toBeNull();
    expect(trade.stats.every((x) => x.onFailureDelta === undefined)).toBe(true);
  });
});

describe('両モードのパリティ（NegotiationOutcome → ワールド）', () => {
  /** モードごとのワールドの窓口（main の negotiationWorld と同じく、窓口の中だけが違う） */
  function fakeWorld(mode: 'swat' | 'suspect') {
    const power = new PowerGrid();
    const state = {
      fatigue: 0,
      released: new Set<string>(),
      intel: [] as string[],
      medkits: 0,
      traps: 0,
      breachBlackout: false,
    };
    // SWAT モード: Intel はミニマップ、救急キットは犯人 AI。容疑者モード: Intel は敵 SWAT、救急キットはプレイヤー
    const minimap: string[] = [];
    const swatHotSpots: string[] = [];
    const selfAid = new SuspectSelfAid({ heal: 40, belowHp: 50, quietSec: 4 });
    let playerKits = 0;
    const world: NegotiationWorld = {
      power,
      setFatigue: (v) => {
        state.fatigue = v;
      },
      ensureReleased: (id) => {
        state.released.add(id);
      },
      leakIntel: (ids) => {
        (mode === 'swat' ? minimap : swatHotSpots).push(...ids);
      },
      giveSuspectMedkits: (n) => {
        if (mode === 'swat') selfAid.add(n);
        else playerKits += n;
      },
      addFortifySlots: (n) => {
        state.traps += n;
      },
      setBreachBlackout: (v) => {
        state.breachBlackout = v;
      },
    };
    const snapshot = () => ({
      utility: power.utility,
      lock: power.swatLockSec,
      fatigue: state.fatigue,
      released: [...state.released].sort(),
      intel: mode === 'swat' ? minimap : swatHotSpots,
      medkits: mode === 'swat' ? selfAid.count : playerKits,
      traps: state.traps,
      breachBlackout: state.breachBlackout,
    });
    return { world, snapshot, power };
  }

  const sample = (mode: 'swat' | 'suspect'): NegotiationOutcome => ({
    mode,
    broken: false,
    turnsUsed: 4,
    fatigue: 72,
    utilityOn: true,
    powerLockSec: 90,
    breachBlackout: true,
    leakedIntelRoomIds: ['living', 'kitchen'],
    bug: { planted: true, discovered: false, roomId: 'office' },
    releasedHostageIds: ['h0'],
    surrenderedSuspectIds: [],
    executedHostageIds: [],
    suspectMedkits: 1,
    prepBonusSec: 30,
    fortifyBonusSlots: 1,
    swatWithdrawn: 0,
  });

  it('同じ outcome は両モードで同じワールド状態（停電ロック・疲労・Intel・人質）を作る', () => {
    const a = fakeWorld('swat');
    const b = fakeWorld('suspect');
    const ra = applyNegotiationOutcome(sample('swat'), a.world);
    const rb = applyNegotiationOutcome(sample('suspect'), b.world);
    expect(ra).toEqual(rb);
    expect(a.snapshot()).toEqual(b.snapshot());
    expect(a.snapshot()).toEqual({
      utility: true,
      lock: 90,
      fatigue: 72,
      released: ['h0'],
      intel: ['living', 'kitchen', 'office'],
      medkits: 1,
      traps: 1,
      // 約束がある間は突入と同時の停電は起きない
      breachBlackout: false,
    });
    // 約束の時計は突入開始で動き、SWAT 側だけを縛る
    for (const w of [a, b]) {
      w.power.startSwatLockClock();
      expect(w.power.setBreaker(false, 'swat')).toBe(false);
      w.power.tick(90);
      expect(w.power.setBreaker(false, 'swat')).toBe(true);
    }
  });

  it('停電で終わった交渉は両モードとも停電のまま突入する', () => {
    const o: NegotiationOutcome = { ...sample('swat'), utilityOn: false, powerLockSec: 0 };
    const a = fakeWorld('swat');
    const b = fakeWorld('suspect');
    applyNegotiationOutcome(o, a.world);
    applyNegotiationOutcome({ ...o, mode: 'suspect' }, b.world);
    expect(a.power.on).toBe(false);
    expect(b.power.on).toBe(false);
    expect(a.snapshot()).toEqual(b.snapshot());
  });

  it('どちらのモードの交渉も同じ形の NegotiationOutcome を返す', () => {
    const s = suspectFixture().scenario.outcome();
    const w = swatFixture().scenario.outcome();
    expect(Object.keys(s).sort()).toEqual(Object.keys(w).sort());
    expect(s.mode).toBe('suspect');
    expect(w.mode).toBe('swat');
  });

  it('鏡合わせ: 電源の約束はどちらの側から勝ち取っても同じ秒数のロックになる', () => {
    const sus = suspectFixture({ fatigue: 70, cutAtStart: true });
    advanceSuspect(sus, 2);
    const spy = succeed();
    sus.opt('sus_power_back').run();
    const swat = swatFixture({ cutAtStart: true });
    swat.opt('swat_listen').run();
    swat.opt('swat_listen').run();
    swat.opt('swat_power_trade').run();
    spy.mockRestore();
    const a = sus.scenario.outcome();
    const b = swat.scenario.outcome();
    expect(a.utilityOn).toBe(true);
    expect(b.utilityOn).toBe(true);
    expect(a.powerLockSec).toBe(b.powerLockSec);
    expect(a.powerLockSec).toBe(NEG_CFG.powerLockSec);
  });

  it('鏡合わせ: 医療品の取引はどちらの側でも人質 −1・容疑者側の救急キット +1', () => {
    const sus = suspectFixture();
    sus.opt('sus_medkit_trade').run();
    const swat = swatFixture();
    const spy = succeed();
    swat.opt('swat_medical_trade').run();
    spy.mockRestore();
    const a = sus.scenario.outcome();
    const b = swat.scenario.outcome();
    expect(a.releasedHostageIds).toHaveLength(1);
    expect(b.releasedHostageIds).toHaveLength(1);
    expect(a.suspectMedkits).toBe(1);
    expect(b.suspectMedkits).toBe(1);
  });

  it('SWAT モード: 交渉が長引くほど犯人の補強（ドアの罠）が増える', () => {
    const f = swatFixture();
    const listen = f.opt('swat_listen');
    for (let i = 0; i < 4; i++) listen.run();
    const o = f.scenario.outcome();
    expect(o.prepBonusSec).toBe(4 * NEG_CFG.suspectPrepPerTurn);
    expect(o.fortifyBonusSlots).toBe(Math.floor((4 * NEG_CFG.suspectPrepPerTurn) / NEG_CFG.prepSecPerTrap));
  });
});

describe('SuspectSelfAid: 犯人 AI の救急キット', () => {
  it('負傷して静かになった犯人が使い、最初の HP を超えない', () => {
    const aid = new SuspectSelfAid({ heal: 40, belowHp: 50, quietSec: 4 });
    aid.add(1);
    const s = { id: 's', alive: true, hp: 100 };
    aid.update(0.1, [s]);
    s.hp = 30;
    aid.update(0.1, [s]);
    aid.update(3, [s]);
    expect(s.hp).toBe(30);
    aid.update(1.5, [s]);
    expect(s.hp).toBe(70);
    expect(aid.count).toBe(0);
    s.hp = 20;
    aid.update(10, [s]);
    aid.update(10, [s]);
    expect(s.hp).toBe(20);
  });
});

describe('進行度: 鏡合わせのカードは同じレベルで解放される', () => {
  it('対になるカードの解放レベルがそろっている', () => {
    // 情報戦（聞き出す・スローフォン ⇔ 探り・盗聴器を調べる）と強い圧力（最後通告 ⇔ 脅迫）
    expect(unlockLevel('swat', 'neg:intel')).toBe(unlockLevel('suspect', 'neg:probe'));
    expect(unlockLevel('swat', 'neg:ultimatum')).toBe(unlockLevel('suspect', 'neg:threaten'));
  });

  it('Lv.1 ではどちらも電源・水食料・医療・時間・軽い圧力の基本カードだけが使える', () => {
    const sw = swatFixture({ unlocked: getSwatUnlocks().negotiationCards }).scenario;
    const su = suspectFixture({ unlocked: getSuspectUnlocks().negotiationCards }).scenario;
    const open = (s: NegotiationScenario) => s.options.filter((o) => !o.lockedReason).map((o) => o.group);
    // 対になる組（水食料・医療・時間・軽い圧力）は両方同じ数だけ開いている
    for (const axis of ['supplies', 'medical', 'time']) {
      expect(open(sw).filter((g) => g === axis).length, axis).toBe(open(su).filter((g) => g === axis).length);
    }
    // 情報戦はどちらも閉じている
    expect(open(sw)).not.toContain('intel');
    expect(open(su)).not.toContain('intel');
    // 軽い圧力（説得 ⇔ 鼓舞）は開き、強い圧力（最後通告 ⇔ 脅迫）は閉じている
    expect(sw.options.find((o) => o.id === 'swat_persuade')!.lockedReason).toBeUndefined();
    expect(su.options.find((o) => o.id === 'sus_rally')!.lockedReason).toBeUndefined();
    expect(sw.options.find((o) => o.id === 'swat_ultimatum')!.lockedReason).toBeDefined();
    expect(su.options.find((o) => o.id === 'sus_threaten')!.lockedReason).toBeDefined();
    // 電源: 容疑者の「電源を落とすな」は Lv.1 では閉じている（「電気を戻せ」は開いている）
    expect(su.options.find((o) => o.id === 'sus_keep_power')!.lockedReason).toBeDefined();
    expect(su.options.find((o) => o.id === 'sus_power_back')!.lockedReason).toBeUndefined();
  });

  it('対抗手段が未解放のうちは SWAT もその手を使わない（スローフォン・突入時の停電）', () => {
    const run = (unlocked: NonNullable<Parameters<typeof suspectFixture>[0]>['unlocked']) => {
      // くじ（突入時の停電・スローフォン）をすべて「起きる」側に倒す
      const spy = succeed();
      const f = suspectFixture({ unlocked });
      for (let i = 0; i < 3; i++) f.opt('sus_stall').run();
      spy.mockRestore();
      return f.scenario.outcome();
    };
    const locked = run({ sweep: false, keep_power: false, probe: false });
    expect(locked.leakedIntelRoomIds).toEqual([]);
    expect(locked.breachBlackout).toBe(false);
    const open = run({});
    expect(open.leakedIntelRoomIds).toEqual(['living']);
    expect(open.breachBlackout).toBe(true);
  });
});
