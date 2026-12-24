import { afterEach, describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import { createGameEventBus } from '../../src/core/events';
import type { DoorConfig, NegotiationOutcome, NegotiationStat, RoomDef, SiegeNegotiationConfig } from '../../src/core/types';
import { applyNegotiationOutcome, type NegotiationWorld } from '../../src/modes/NegotiationOutcome';
import { powerGateMet } from '../../src/modes/PreAssaultNegotiation';
import { SwatTeam, type SwatTeamDeps } from '../../src/modes/suspect_mode/SwatTeam';
import { PowerGrid } from '../../src/rules/Power';
import { SuspectSelfAid } from '../../src/modes/swat_mode/SuspectSelfAid';
import { validateSiege } from '../../src/core/DataLoader';
import { getSuspectUnlocks, getSwatUnlocks, unlockLevel } from '../../src/rules/Progression';
import { pickAutoOption, type NegotiationScenario } from '../../src/ui/NegotiationPhase';
import type { Flashbang } from '../../src/weapons/Flashbang';
import type { WeaponSystem } from '../../src/weapons/WeaponSystem';
import { Door, type DoorSystem } from '../../src/world/Door';
import type { Collider } from '../../src/world/WorldBuilder';
import type { Subtitle } from '../../src/ui/Subtitle';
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
    expect(cfg.fatiguePerTurn).toBe(5);
    expect(cfg.fatiguePerTurnBlackout).toBe(12);
    expect(cfg.supplyFatigueRecover).toBe(30);
    expect(cfg.powerGate).toEqual({ minTurn: 3, minFatigue: 65, minHostages: 1, penaltyMul: 0.25, patiencePenalty: 15 });
    expect(cfg.powerLockSec).toBe(90);
    expect(cfg.suspectPrepPerTurn).toBe(15);
    expect(cfg.prepSecPerTrap).toBe(30);
    expect(cfg.prepSecPerLock).toBe(30);
    expect(cfg.prepSecPerWindow).toBe(35);
    expect(cfg.prepSecPerReinforce).toBe(45);
    expect(cfg.prepAmmoAtSec).toBe(45);
    expect(cfg.prepWeaponModAtSec).toBe(75);
    expect(cfg.prepSupplyAtSec).toBe(90);
    expect(cfg.prepAmbushPerSec).toBe(0.005);
    expect(cfg.prepAmbushMaxAdd).toBe(0.5);
    expect(validateSiege({ negotiation: { powerLockSec: 30 } }).negotiation.powerLockSec).toBe(30);
    expect(
      validateSiege({
        negotiation: {
          prepSecPerWindow: 40,
          prepSecPerReinforce: 50,
          prepAmmoAtSec: 60,
          prepWeaponModAtSec: 80,
          prepSupplyAtSec: 100,
        },
      }).negotiation,
    ).toMatchObject({
      prepSecPerWindow: 40,
      prepSecPerReinforce: 50,
      prepAmmoAtSec: 60,
      prepWeaponModAtSec: 80,
      prepSupplyAtSec: 100,
    });
    expect(() => validateSiege({ negotiation: { fatiguePerTurn: 10, fatiguePerTurnBlackout: 5 } })).toThrow();
    expect(() => validateSiege({ negotiation: { powerGate: { minTurn: 2.5 } } })).toThrow();
    expect(() => validateSiege({ negotiation: { supplyFatigueRecover: 120 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepSecPerLock: 0 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepSecPerWindow: 0 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepSecPerReinforce: 601 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepAmmoAtSec: 0 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepWeaponModAtSec: -5 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepSupplyAtSec: 700 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepAmbushPerSec: 0.5 } })).toThrow();
    expect(() => validateSiege({ negotiation: { prepAmbushMaxAdd: -1 } })).toThrow();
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

describe('初手の電源要求は通らない（電源ゲート分離）', () => {
  it('power_back は 3T・消耗65+・人質1+、keep_power は消耗条件なし（3T・人質1+のみ）', () => {
    expect(powerGateMet(NEG_CFG, { turn: 2, fatigue: 90, hostages: 3 })).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 64, hostages: 3 })).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 65, hostages: 0 })).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 65, hostages: 1 })).toBe(true);

    // requireFatigue = false（sus_keep_power）
    expect(powerGateMet(NEG_CFG, { turn: 2, fatigue: 90, hostages: 3 }, false)).toBe(false);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 20, hostages: 1 }, false)).toBe(true);
    expect(powerGateMet(NEG_CFG, { turn: 3, fatigue: 90, hostages: 0 }, false)).toBe(false);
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

  it('sus_keep_power は通電中の消耗に関係なく 3 ターン目・人質ありで解放される', () => {
    const f = suspectFixture({ fatigue: 30 });
    const keep = f.opt('sus_keep_power');
    const early = keep.chance!()!;
    advanceSuspect(f, 2);
    expect(f.scenario.turn!()).toBe(3);
    expect(f.st.fatigue).toBe(30 + 2 * NEG_CFG.fatiguePerTurn);
    expect(keep.requires!()!.met).toBe(true);
    expect(keep.chance!()!).toBeGreaterThan(early * 2);
  });

  it('sus_power_back は停電中でも消耗が 65 未満なら 3 ターン目では閉じたまま、65 到達で開く', () => {
    const f = suspectFixture({ cutAtStart: true, fatigue: 30 });
    advanceSuspect(f, 2);
    // 30 + 12 + 12 = 54 < 65
    expect(f.st.fatigue).toBe(30 + 2 * NEG_CFG.fatiguePerTurnBlackout);
    expect(f.opt('sus_power_back').requires!()!.met).toBe(false);
    advanceSuspect(f, 1);
    // 54 + 12 = 66 >= 65
    expect(f.st.fatigue).toBe(30 + 3 * NEG_CFG.fatiguePerTurnBlackout);
    expect(f.opt('sus_power_back').requires!()!.met).toBe(true);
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
  it('容疑者モード: 差し入れで一定量（-30・下限15）回復し、電源要求の説得力が下がり居場所が漏れる', () => {
    const f = suspectFixture({ fatigue: 60 });
    advanceSuspect(f, 2);
    expect(f.opt('sus_keep_power').requires!()!.met).toBe(true);
    const beforeKeepChance = f.opt('sus_keep_power').chance!()!;
    f.opt('sus_supplies').run();
    expect(f.st.fatigue).toBe(60 + 2 * NEG_CFG.fatiguePerTurn - NEG_CFG.supplyFatigueRecover + NEG_CFG.fatiguePerTurn);
    // keep_power のゲート自体は開いたままだが、消耗回復により成功率は低下する
    expect(f.opt('sus_keep_power').requires!()!.met).toBe(true);
    expect(f.opt('sus_keep_power').chance!()!).toBeLessThan(beforeKeepChance);
    expect(f.st.scouted).toBe(true);
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    expect(f.scenario.lastResult()).toBe('compromised');

    // 停電中の sus_power_back は消耗 65 未満に落ちるとゲート自体が再び閉じる
    const fb = suspectFixture({ cutAtStart: true, fatigue: 45 });
    advanceSuspect(fb, 2); // 45 + 24 = 69 >= 65
    expect(fb.opt('sus_power_back').requires!()!.met).toBe(true);
    fb.opt('sus_supplies').run(); // 69 - 30 + 12 = 51 < 65
    expect(fb.st.fatigue).toBe(51);
    expect(fb.opt('sus_power_back').requires!()!.met).toBe(false);

    // 下限 supplyFatigue(15) 未満には下がらない
    const low = suspectFixture({ fatigue: 30 });
    low.opt('sus_supplies').run();
    expect(low.st.fatigue).toBe(15 + NEG_CFG.fatiguePerTurn); // 床まで回復してから、この 1 手ぶんの自然上昇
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

  it('SWAT モード: 差し入れで犯人は一定量回復するが、受け取りで 1 部屋の位置情報を得る', () => {
    const f = swatFixture({ fatigue: 70, cutAtStart: true });
    // 先に Stage 1（共感）へ上げて同段階内で比較する
    const spy = succeed();
    f.opt('swat_listen').run(); // fatigue: 70 + 12 = 82, trust: 24
    spy.mockRestore();
    const before = f.opt('swat_power_trade').chance!()!;
    f.opt('swat_supplies').run();
    expect(f.st.fatigue).toBe(82 - NEG_CFG.supplyFatigueRecover + NEG_CFG.fatiguePerTurnBlackout);
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    // 信頼 +20・緊張 -15 の上昇分が、消耗回復（82 → 64）でほぼ相殺される
    expect(f.opt('swat_power_trade').chance!()!).toBeLessThan(before + 0.05);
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

  it('プレビューには自然上昇（通電 +5 / 停電 +12）が反映される', () => {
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
    const sus = suspectFixture({ cutAtStart: true }).scenario.previewAction!('sus_probe')!;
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
      prepBonus: 0,
      breachBlackout: false,
      mediaCordon: false,
      mediaAppeal: false,
      hostageRooms: [] as string[],
      hostageThreatDelaySec: 0,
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
      addPrepBonus: (sec) => {
        state.prepBonus += sec;
      },
      setBreachBlackout: (v) => {
        state.breachBlackout = v;
      },
      applyMediaCordon: () => {
        state.mediaCordon = true;
      },
      applyMediaAppeal: () => {
        state.mediaAppeal = true;
      },
      revealHostageRooms: (ids) => {
        state.hostageRooms.push(...ids);
      },
      delayHostageThreat: (sec) => {
        state.hostageThreatDelaySec = sec;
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
      prepBonus: state.prepBonus,
      breachBlackout: state.breachBlackout,
      mediaCordon: state.mediaCordon,
      mediaAppeal: state.mediaAppeal,
      hostageRooms: [...state.hostageRooms],
      hostageThreatDelaySec: state.hostageThreatDelaySec,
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
    mediaCordon: true,
    mediaAppeal: true,
    hostageIntelRoomIds: ['bedroom', 'bedroom', 'study'],
    hostageThreatDelaySec: 35,
  });

  it('同じ outcome は両モードで同じワールド状態（停電ロック・疲労・Intel・人質・準備時間・メディア・人質部屋）を作る', () => {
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
      prepBonus: 30,
      // 約束がある間は突入と同時の停電は起きない
      breachBlackout: false,
      mediaCordon: true,
      mediaAppeal: true,
      hostageRooms: ['bedroom', 'study'],
      hostageThreatDelaySec: 35,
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

  it('SWAT モード: 交渉が長引くほど犯人の補強（ドアの罠・準備秒数）が増える', () => {
    const f = swatFixture();
    const listen = f.opt('swat_listen');
    const spy = succeed();
    for (let i = 0; i < 4; i++) listen.run();
    spy.mockRestore();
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
    // 情報戦（聞き出す・スローフォン ⇔ 探り・盗聴器を調べる）・強い圧力（最後通告 ⇔ 脅迫）・メディア戦（報道協定 ⇔ SNS配信）
    expect(unlockLevel('swat', 'neg:intel')).toBe(unlockLevel('suspect', 'neg:probe'));
    expect(unlockLevel('swat', 'neg:ultimatum')).toBe(unlockLevel('suspect', 'neg:threaten'));
    expect(unlockLevel('swat', 'neg:media')).toBe(unlockLevel('suspect', 'neg:media'));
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

describe('SWAT 交渉リワーク: 傾聴減衰・限定情報開示・医療品再試行・説得上限', () => {
  it('swat_listen: 回数上限なしで繰り返すほど成功率が落ち、失敗時の緊張上昇・信頼低下が重くなる', () => {
    const f = swatFixture();
    const listen = f.opt('swat_listen');
    expect(f.scenario.maxTurns).toBe(7);

    const chances: number[] = [];
    for (let i = 0; i < 3; i++) {
      chances.push(listen.chance!()!);
      const pv = f.scenario.previewAction!('swat_listen')!;
      const expectedFailT = 14 + i * 4;
      expect(pv.stats.find((x) => x.stat === 'tension')!.onFailureDelta).toBe(expectedFailT);
      const before = statsOf(f.scenario);
      const spy = fail();
      listen.run();
      spy.mockRestore();
      const after = statsOf(f.scenario);
      expect(after.get('tension')! - before.get('tension')!).toBe(expectedFailT);
      // trust: 初期 10 → -6 で 4 → -9 で下限 0 クランプ
      expect(after.get('trust')!).toBe(Math.max(0, before.get('trust')! - (6 + i * 3)));
      expect(listen.disabledReason()).toBeNull();
    }
    expect(chances[1]!).toBeLessThan(chances[0]!);
    expect(chances[2]!).toBeLessThan(chances[1]!);
  });

  it('swat_intel: 3部屋以上でも最大 2 部屋のみ開示し、previewAction で乱数を消費しない', () => {
    const s1 = fakeSuspect('s1');
    const s2 = fakeSuspect('s2');
    const s3 = fakeSuspect('s3');
    const s4 = fakeSuspect('s4');
    const roomMap: Record<string, string> = { s1: 'r1', s2: 'r2', s3: 'r3', s4: 'r4' };
    const f = swatFixture({
      suspects: [s1, s2, s3, s4],
      roomIdOf: (s) => roomMap[s.id] ?? null,
      roomName: (s) => roomMap[s.id] ?? 'Unknown',
    });

    const randSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
    f.scenario.previewAction!('swat_intel');
    expect(randSpy).not.toHaveBeenCalled();

    f.opt('swat_intel').run();
    randSpy.mockRestore();
    expect(f.scenario.outcome().leakedIntelRoomIds).toHaveLength(2);
    expect(f.opt('swat_intel').disabledReason()).not.toBeNull();

    // 2 部屋しか無い場合は 1 部屋のみ（既漏洩部屋を避けて未確認部屋を優先）
    const f2 = swatFixture({
      suspects: [s1, s2],
      roomIdOf: (s) => roomMap[s.id] ?? null,
      roomName: (s) => roomMap[s.id] ?? 'Unknown',
    });
    f2.opt('swat_supplies').run(); // active()[0] = s1 ('r1') が漏洩済みになる
    const spy2 = succeed();
    f2.opt('swat_intel').run(); // 未漏洩の 'r2' が 1 部屋だけ選ばれる
    spy2.mockRestore();
    expect(f2.scenario.outcome().leakedIntelRoomIds.sort()).toEqual(['r1', 'r2']);
  });

  it('swat_medical_trade: 失敗しても再試行でき、Stage 1 かつ低緊張なら確定（chance=null）になる', () => {
    const f = swatFixture();
    const med = f.opt('swat_medical_trade');
    // 初期 trust=10（Stage 0）では高確率だが確定ではない
    expect(med.chance!()).not.toBeNull();

    const spyFail = fail();
    med.run();
    spyFail.mockRestore();
    expect(f.scenario.outcome().suspectMedkits).toBe(0);
    expect(f.hostages).toHaveLength(2);
    // 失敗しても封印されない
    expect(med.disabledReason()).toBeNull();

    // 傾聴成功で trust=24 >= 15（Stage 1）かつ tension=45 < 65 にすると確定（null）になる
    const spyOk = succeed();
    f.opt('swat_listen').run();
    spyOk.mockRestore();
    expect(med.chance!()).toBeNull();

    med.run();
    expect(f.scenario.outcome().suspectMedkits).toBe(1);
    expect(f.hostages).toHaveLength(1);
    expect(med.disabledReason()).not.toBeNull();
  });

  it('swat_persuade & swat_ultimatum: 説得は失敗時 +25/-15 の重罰かつ成功 2 名上限、最後通告は autoSkip', () => {
    const s1 = fakeSuspect('s1', 30);
    const s2 = fakeSuspect('s2', 35);
    const s3 = fakeSuspect('s3', 40);
    let surrenderedState: Record<string, boolean> = {};
    for (const s of [s1, s2, s3]) {
      s.forceSurrender = () => {
        surrenderedState[s.id] = true;
        (s as { state: string }).state = 'SURRENDER';
        return true;
      };
    }
    const f = swatFixture({ suspects: [s1, s2, s3] });
    // Stage 3 まで上げる（差し入れ +20、傾聴 +14+11 = 55）
    f.opt('swat_supplies').run();
    const spyOk = succeed();
    f.opt('swat_listen').run();
    f.opt('swat_listen').run();
    spyOk.mockRestore();

    // 失敗すると tension +25, trust -15（Stage 3 → Stage 2 へ転落）
    const beforeFail = statsOf(f.scenario);
    const spyFail = fail();
    f.opt('swat_persuade').run();
    spyFail.mockRestore();
    const afterFail = statsOf(f.scenario);
    expect(afterFail.get('tension')! - beforeFail.get('tension')!).toBe(25);
    expect(afterFail.get('trust')! - beforeFail.get('trust')!).toBe(-15);

    // 2 名投降させると 3 名目が残っていても上限で無効化される
    const spyOk2 = succeed();
    f.opt('swat_persuade').run();
    f.opt('swat_persuade').run();
    spyOk2.mockRestore();
    expect(f.scenario.outcome().surrenderedSuspectIds).toEqual(['s1', 's2']);
    expect(f.opt('swat_persuade').disabledReason()).not.toBeNull();

    // swat_ultimatum は autoSkip=true のため pickAutoOption に選ばれない
    expect(f.opt('swat_ultimatum').autoSkip?.()).toBe(true);
    const fAuto = swatFixture();
    const ultIdx = fAuto.scenario.options.findIndex((o) => o.id === 'swat_ultimatum');
    for (let r = 0; r < 20; r++) {
      expect(pickAutoOption(fAuto.scenario, new Set(), () => r / 20)).not.toBe(ultIdx);
    }
  });
});

describe('容疑者交渉リワーク: 3段階プローブ・盗聴再調査・脅迫2回上限', () => {
  it('sus_probe: 最大 3 段階で深掘りし、失敗時は段階が進まず再試行可、3/3 達成で無効化される', () => {
    const stages: number[] = [];
    const f = suspectFixture({
      swatIntel: {
        stage1: () => '5名（2班） / 静音進入',
        stage2: () => '防弾盾 1 / 閃光 4・ガス 3 / C2',
        stage3: () => 'Red班 → 南ドア / Blue班 → 北ドア',
      },
      onProbeStage: (st) => stages.push(st),
    });
    expect(f.scenario.maxTurns).toBe(7);
    const probe = f.opt('sus_probe');
    expect(probe.label).toContain('1/3');

    // 1回目失敗: patience -12、段階は進まない
    const p0 = statsOf(f.scenario).get('patience')!;
    const spyFail = fail();
    probe.run();
    spyFail.mockRestore();
    expect(statsOf(f.scenario).get('patience')).toBe(p0 - 12);
    expect(stages).toEqual([]);
    expect(probe.label).toContain('1/3');
    expect(probe.disabledReason()).toBeNull();

    // 1→2→3 段階連続成功: 忍耐コストは -5, -6, -7
    const spyOk = succeed();
    probe.run();
    expect(stages).toEqual([1]);
    expect(probe.label).toContain('2/3');
    const p1 = statsOf(f.scenario).get('patience')!;

    probe.run();
    expect(stages).toEqual([1, 2]);
    expect(statsOf(f.scenario).get('patience')).toBe(p1 - 6);
    expect(probe.label).toContain('3/3');
    const p2 = statsOf(f.scenario).get('patience')!;

    probe.run();
    spyOk.mockRestore();
    expect(stages).toEqual([1, 2, 3]);
    expect(statsOf(f.scenario).get('patience')).toBe(p2 - 7);
    expect(probe.disabledReason()).not.toBeNull();

    const planValues = f.scenario.plan!.items().map((it) => it.value);
    expect(planValues).toContain('5名（2班） / 静音進入');
    expect(planValues).toContain('防弾盾 1 / 閃光 4・ガス 3 / C2');
    expect(planValues).toContain('Red班 → 南ドア / Blue班 → 北ドア');
  });

  it('sus_sweep: 未受取および 40% スローフォン非投下時は無効、見落とし時は再調査でき、発見時は忍耐ペナ 0・士気 +8', () => {
    // 1. 初期状態では調べる対象がないため無効
    const fNoPhone = suspectFixture({ allies: [fakeSuspect('a1', 50)] });
    expect(fNoPhone.opt('sus_sweep').disabledReason()).not.toBeNull();

    // T1(成功率0.90)・T2(成功率0.65)は成功しつつ、T2 後のスローフォン抽選（0.60 未満で投下）だけ外す（0.62）
    const spyNoDeliver = vi.spyOn(Math, 'random').mockReturnValue(0.62);
    fNoPhone.opt('sus_stall').run();
    fNoPhone.opt('sus_stall').run();
    spyNoDeliver.mockRestore();
    // 非投下なので scouted にならず、sus_sweep も誤って有効化されない
    expect(fNoPhone.st.scouted).toBe(false);
    expect(fNoPhone.opt('sus_sweep').disabledReason()).not.toBeNull();

    // 2. スローフォンが投下された場合（差し入れ未受取でも有効化＋即時 markScouted）
    const ally = fakeSuspect('a1', 50);
    const fPhone = suspectFixture({ allies: [ally] });
    const spyDeliver = succeed();
    fPhone.opt('sus_stall').run();
    fPhone.opt('sus_stall').run(); // T2 終了時にスローフォン着弾
    spyDeliver.mockRestore();
    expect(fPhone.st.scouted).toBe(true);
    expect(fPhone.opt('sus_sweep').disabledReason()).toBeNull();

    // 見落とし（失敗）: patience -6、無効化されず次ターンも再調査可能
    const patBeforeMiss = statsOf(fPhone.scenario).get('patience')!;
    const moraleBeforeMiss = ally.morale.value;
    const spyMiss = fail();
    fPhone.opt('sus_sweep').run();
    spyMiss.mockRestore();
    expect(statsOf(fPhone.scenario).get('patience')).toBe(patBeforeMiss - 6);
    expect(ally.morale.value).toBe(moraleBeforeMiss);
    expect(fPhone.st.scouted).toBe(true);
    expect(fPhone.opt('sus_sweep').disabledReason()).toBeNull();

    // 再調査で発見（成功）: 忍耐ペナルティ 0、仲間士気 +8、偵察クリア、調査済みで無効化
    const patBeforeFind = statsOf(fPhone.scenario).get('patience')!;
    const spyFind = succeed();
    fPhone.opt('sus_sweep').run();
    spyFind.mockRestore();
    expect(statsOf(fPhone.scenario).get('patience')).toBe(patBeforeFind);
    expect(ally.morale.value).toBe(moraleBeforeMiss + 8);
    expect(fPhone.st.scouted).toBe(false);
    expect(fPhone.scenario.outcome().leakedIntelRoomIds).toEqual([]);
    expect(fPhone.opt('sus_sweep').disabledReason()).not.toBeNull();
  });

  it('sus_threaten: 成功率が底上げされ、SWAT 人数に余裕があっても最大 2 回で打ち止めになる', () => {
    const f = suspectFixture({ swatCount: 6, hostages: 4 });
    const threaten = f.opt('sus_threaten');
    // 1回目: 0.42 + 4 * 0.06 = 0.66
    expect(threaten.chance!()!).toBeCloseTo(0.66, 5);
    const spy = succeed();
    threaten.run();
    // 2回目: 0.66 - 0.08 = 0.58
    expect(threaten.disabledReason()).toBeNull();
    expect(threaten.chance!()!).toBeCloseTo(0.58, 5);
    threaten.run();
    spy.mockRestore();

    // SWAT は 6 → 4 名（> 3 名）だが、試行回数上限 2 回により無効化される
    expect(f.st.withdrawn).toBe(2);
    expect(threaten.disabledReason()).not.toBeNull();
  });
});

describe('SwatTeam: predictEntryPortals・getGearSummary・人質退避後の突入方針', () => {
  const TEST_DOOR_CFG: DoorConfig = {
    peekAngle: 25,
    thickness: 0.05,
    height: 2.18,
    frameThickness: 0.055,
    frameDepth: 0.3,
    casingWidth: 0.075,
    casingDepth: 0.018,
    handleHeight: 0.98,
    segmentLength: 0.1,
    swingSpeed: 90,
    knobSpeedMultiplier: 2.5,
    knobZone: 0.35,
    interactRange: 1.8,
    wheelStepThreshold: 100,
    noise: { slowRadius: 4, fastRadius: 9 },
    breach: { speedMultiplier: 6, noiseRadius: 18, effectRadius: 5 },
  };

  function makeTwoDoorSwatHarness(count: number, hostages: { alive: boolean; evacuated?: boolean }[]) {
    const bus = createGameEventBus();
    const doorSouth = new Door({ id: 'door_south', x: 0, z: 5, yaw: 0, width: 1.2, maxAngle: 90, locked: false }, TEST_DOOR_CFG, 2.8, bus);
    const doorNorth = new Door({ id: 'door_north', x: 0, z: -5, yaw: 0, width: 1.2, maxAngle: 90, locked: false }, TEST_DOOR_CFG, 2.8, bus);
    const wall = (minX: number, maxX: number, minZ: number, maxZ: number): Collider => ({
      kind: 'wall',
      aabb: { min: { x: minX, y: 0, z: minZ }, max: { x: maxX, y: 3, z: maxZ } },
    });
    const colliders: Collider[] = [
      wall(-5.2, -0.65, 4.9, 5.1),
      wall(0.65, 5.2, 4.9, 5.1),
      wall(-5.2, -0.65, -5.1, -4.9),
      wall(0.65, 5.2, -5.1, -4.9),
      wall(-5.1, -4.9, -5.1, 5.1),
      wall(4.9, 5.1, -5.1, 5.1),
      ...doorSouth.colliders,
      ...doorNorth.colliders,
    ];
    const rooms: RoomDef[] = [
      { id: 'foyer', name: '玄関', x: 0, z: 2.5, width: 10, depth: 5, floorY: 0 },
      { id: 'back_hall', name: '勝手口', x: 0, z: -2.5, width: 10, depth: 5, floorY: 0 },
    ];
    const playerPos = new GFX.Vector3(0, 0, 2.5);
    const player = {
      position: playerPos,
      alive: true,
      isCrouching: false,
      yawRad: 0,
      hp: 100,
      getEyePosition: (out = new GFX.Vector3()) => out.set(playerPos.x, playerPos.y + 1.6, playerPos.z),
      getBodyBounds: () => ({
        min: { x: playerPos.x - 0.3, y: playerPos.y, z: playerPos.z - 0.3 },
        max: { x: playerPos.x + 0.3, y: playerPos.y + 1.75, z: playerPos.z + 0.3 },
      }),
      takeDamage: vi.fn(() => 100),
    };
    const spawns = [
      { x: -1.2, y: 0, z: 7.5 },
      { x: 1.2, y: 0, z: 7.5 },
      { x: -1.2, y: 0, z: 8.6 },
      { x: 1.2, y: 0, z: 8.6 },
    ].slice(0, count);
    const civBodies = hostages.map((h) => ({
      alive: h.alive,
      evacuated: h.evacuated,
      body: { chestPos: () => ({ x: 0, y: 1.2, z: 0 }), px: 0, pz: 0, footY: 0 } as never,
    }));
    const deps: SwatTeamDeps = {
      spawns,
      count,
      player,
      colliders,
      bus,
      weapons: { addTarget: vi.fn(), removeTarget: vi.fn() } as unknown as WeaponSystem,
      doors: { doors: [doorSouth, doorNorth] } as unknown as DoorSystem,
      bounds: { width: 28, depth: 28 },
      stairs: [],
      rooms,
      windows: [],
      flashbang: { gravity: 9.8, throwFrom: vi.fn() } as unknown as Flashbang,
      tearGas: { gravity: 9.8, throwFrom: vi.fn() },
      gear: { flashbang: 4, gas: 3 },
      subtitle: { show: vi.fn() } as unknown as Subtitle,
      civilians: () => civBodies,
    };
    const team = new SwatTeam(deps);
    const cleanup = () => {
      team.dispose();
      doorSouth.dispose();
      doorNorth.dispose();
    };
    return { team, playerPos, civBodies, cleanup };
  }

  it('predictEntryPortals は状態を汚さず、beginAssault の実際の割当ドア・方角と完全一致する', () => {
    const hostages = [{ alive: true, evacuated: false }];
    const { team, civBodies, cleanup } = makeTwoDoorSwatHarness(4, hostages);
    try {
      const gear = team.getGearSummary();
      expect(gear).toMatchObject({
        officers: 4,
        cellCount: 2,
        entryStyle: 'stealth',
        shields: 1,
        flashbangs: 4,
        tearGas: 3,
        hasC2: true,
      });

      // 人質が全員解放（evacuated=true）されると突入方針が dynamic に切り替わる
      civBodies[0]!.evacuated = true;
      expect(team.getEntryStyle()).toBe('dynamic');

      const predicted = team.predictEntryPortals();
      expect(team.hasStarted).toBe(false);
      expect(team.entryPhase).toBe('idle');
      expect(team.hunters.every((h) => h.state === 'staging')).toBe(true);
      expect(predicted.map((p) => p.doorId)).toEqual(['door_south', 'door_north']);
      expect(predicted[0]!.cells).toEqual(['Red']);
      expect(predicted[0]!.dirJa).toBe('南ドア');
      expect(predicted[1]!.cells).toEqual(['Blue']);
      expect(predicted[1]!.dirJa).toBe('北ドア');

      team.beginAssault();
      const actualByCell = new Map<string, string>();
      for (const h of team.hunters) {
        actualByCell.set(h.cellName, h.assignedPortal!.id);
      }
      expect(actualByCell.get('Red')).toBe(predicted[0]!.doorId);
      expect(actualByCell.get('Blue')).toBe(predicted[1]!.doorId);
    } finally {
      cleanup();
    }
  });

  it('seedIntelRooms 設定時は準備中にプレイヤーが別室へ移動しても予測突入口と実突入口が一致する', () => {
    const { team, playerPos, cleanup } = makeTwoDoorSwatHarness(3, [{ alive: true, evacuated: false }]);
    try {
      // 3名（1班 Red）は通常スポーンに近い南ドアを選ぶが、北側の勝手口が漏洩すると北ドアを狙う
      team.seedIntelRooms(['back_hall']);
      const beforeMove = team.predictEntryPortals();
      expect(beforeMove).toHaveLength(1);
      expect(beforeMove[0]!.doorId).toBe('door_north');

      // 準備中にプレイヤーが南の玄関へ移動しても、予測・実突入ともに漏洩部屋（勝手口→北ドア）で一致する
      playerPos.set(0, 0, 4.0);
      expect(team.predictEntryPortals()[0]!.doorId).toBe('door_north');
      team.beginAssault();
      expect(team.hunters[0]!.assignedPortal!.id).toBe('door_north');
    } finally {
      cleanup();
    }
  });
});
