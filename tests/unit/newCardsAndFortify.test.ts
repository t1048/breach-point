import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CivilianState, createGameEventBus, SuspectState } from '../../src/core/events';
import type { AIProfile, DoorConfig, RoomDef, SuspectAlertConfig, WindowDef } from '../../src/core/types';
import type { InputManager } from '../../src/core/InputManager';
import { setLocale } from '../../src/core/i18n';
import { buildSwatNegotiation } from '../../src/modes/PreAssaultNegotiation';
import { Accomplice } from '../../src/modes/suspect_mode/Accomplice';
import { Fortify } from '../../src/modes/suspect_mode/Fortify';
import { SwatTeam } from '../../src/modes/suspect_mode/SwatTeam';
import { EnemySuspect } from '../../src/modes/swat_mode/EnemySuspect';
import { HostageThreat } from '../../src/modes/swat_mode/HostageThreat';
import type { Interaction } from '../../src/player/Interaction';
import type { PlayerController } from '../../src/player/PlayerController';
import { NegotiationPhase, pickAutoOption, type NegotiationScenario } from '../../src/ui/NegotiationPhase';
import type { Subtitle } from '../../src/ui/Subtitle';
import { hasLineOfSight, type Flashbang } from '../../src/weapons/Flashbang';
import type { WeaponSystem } from '../../src/weapons/WeaponSystem';
import { Door, swatBreachKicks, type DoorSystem } from '../../src/world/Door';
import type { TextureLibrary } from '../../src/world/Materials';
import { WindowBarricadeGroup } from '../../src/world/WindowBarricadeGroup';
import type { Collider } from '../../src/world/WorldBuilder';
import { installDomShim, restoreDomShim, type DomShimHandle } from '../e2e/helpers/domShim';
import { NEG_CFG, fakeHostages, fakeSuspect, powerCtl, suspectFixture, swatFixture } from './helpers/negotiationFixtures';

afterEach(() => {
  setLocale('ja');
  vi.restoreAllMocks();
});

const succeed = () => vi.spyOn(Math, 'random').mockReturnValue(0);
const fail = () => vi.spyOn(Math, 'random').mockReturnValue(0.99);

function statsOf(s: NegotiationScenario): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of s.meters()) if (m.stat) out.set(m.stat, m.value);
  const l = s.ladder?.();
  if (l?.stat && l.value !== undefined) out.set(l.stat, l.value);
  return out;
}

const TEST_DOOR_CFG: DoorConfig = {
  thickness: 0.05,
  height: 2.1,
  peekAngle: 22,
  swingSpeed: 90,
  knobSpeedMultiplier: 2,
  segmentLength: 0.35,
  interactRange: 2.2,
  breach: { speedMultiplier: 6, noiseRadius: 18, effectRadius: 5 },
  noise: { slowRadius: 5, fastRadius: 10 },
};

const TEST_PROFILE: AIProfile = {
  id: 'test_suspect_profile',
  reactionTime: 0.3,
  initialMorale: 80,
  moraleRecoveryPerSec: 0.5,
  thresholds: { hesitateBelow: 45, surrenderBelow: 25 },
  factors: { warningCall: -15, flashbang: -30, allyDown: -20, outnumbered: -10, nonlethalHit: -25 },
  combat: {
    decisionSec: 0.6,
    alertCalmSec: 12,
    hesitateFireSec: 2,
    hesitateRetreatSpeed: 1.1,
    hesitateRetreatMax: 2,
    hesitateShakeDeg: 3,
    moveSpeed: 2.2,
    fireInterval: 0.2,
    shotsPerPeek: 3,
    magazineSize: 15,
    reloadSec: 2.0,
    coverSecMin: 1,
    coverSecMax: 2,
    peekSecMax: 1.5,
    engageRange: 18,
    coverSearchRange: 8,
    coverMargin: 0.5,
    shotDamage: 20,
    baseSpreadDeg: 4.0,
    flinchSec: 0.25,
  },
};

describe('新規交渉カード 6 枚（13 枚対称構成）', () => {
  it('両モードとも 13 枚構成・禁止語句なし・NegotiationOutcome 20 キー完全一致を満たす', () => {
    const sw = swatFixture().scenario;
    const su = suspectFixture().scenario;
    expect(sw.options).toHaveLength(13);
    expect(su.options).toHaveLength(13);

    for (const s of [sw, su]) {
      for (const o of s.options) {
        expect(o.label).not.toMatch(/弾薬|防弾|ベスト|Ammo|Armor|Vest/i);
        expect(o.id).not.toMatch(/ammo|vest/i);
      }
    }

    const swOut = sw.outcome();
    const suOut = su.outcome();
    expect(Object.keys(swOut).sort()).toEqual(Object.keys(suOut).sort());
    expect(swOut.mediaCordon).toBe(false);
    expect(swOut.mediaAppeal).toBe(false);
    expect(swOut.hostageIntelRoomIds).toEqual([]);
    expect(swOut.hostageThreatDelaySec).toBe(0);
    expect(suOut.mediaCordon).toBe(false);
    expect(suOut.mediaAppeal).toBe(false);
    expect(suOut.hostageIntelRoomIds).toEqual([]);
    expect(suOut.hostageThreatDelaySec).toBe(0);
  });

  it('swat_comfort_items: 確定・1回限定・autoSkip・tension -12 / trust +8 / prep +15s(計+30s) / fatigue -6(下限15)', () => {
    const f = swatFixture({ fatigue: 50 });
    const card = f.opt('swat_comfort_items');
    expect(card.autoSkip?.()).toBe(true);
    expect(f.scenario.previewAction!('swat_comfort_items')!.chance).toBeNull();
    expect(f.scenario.previewAction!('swat_comfort_items')!.stats.find((s) => s.stat === 'fatigue')!.polarity).toBe('bad');

    // autoSkip のため pickAutoOption に選ばれない
    const idx = f.scenario.options.findIndex((o) => o.id === 'swat_comfort_items');
    for (let r = 0; r < 20; r++) {
      expect(pickAutoOption(f.scenario, new Set(), () => r / 20)).not.toBe(idx);
    }

    const before = statsOf(f.scenario);
    card.run();
    const after = statsOf(f.scenario);
    expect(after.get('tension')! - before.get('tension')!).toBe(-12);
    expect(after.get('trust')! - before.get('trust')!).toBe(8);
    expect(after.get('fatigue')!).toBe(50 - 6);
    expect(f.scenario.outcome().prepBonusSec).toBe(NEG_CFG.suspectPrepPerTurn + 15);
    expect(card.disabledReason()).not.toBeNull();

    // 下限 supplyFatigue (15) を割らない
    const low = swatFixture({ fatigue: 18 });
    low.opt('swat_comfort_items').run();
    expect(low.st.fatigue).toBe(15);
  });

  it('swat_proof_of_life: Stage 1 条件・失敗時再試行可・成功で人質部屋最大 2 件特定＋処刑抑止 35s', () => {
    const power = powerCtl();
    const hostages = fakeHostages(4);
    const roomByHostage: Record<string, string> = {
      h0: 'bedroom_1',
      h1: 'bedroom_1', // 重複部屋
      h2: 'study',
      h3: 'dining', // 3 部屋目（最大 2 部屋制限で除外される）
    };
    let fatigue = 55;
    const suspects = [fakeSuspect('s1')];
    const scenario = buildSwatNegotiation({
      cfg: NEG_CFG,
      suspects: () => suspects,
      hostages: () => hostages,
      releaseHostage: (c) => {
        hostages.splice(hostages.indexOf(c), 1);
      },
      executeHostage: (c) => {
        hostages.splice(hostages.indexOf(c), 1);
      },
      roomName: () => 'Living',
      roomIdOf: () => 'living',
      hostageRoomIdOf: (c) => roomByHostage[c.id] ?? null,
      hostageRoomName: (c) => roomByHostage[c.id] ?? 'Unknown',
      fatigue: () => fatigue,
      setFatigue: (v) => {
        fatigue = Math.max(0, Math.min(100, v));
      },
      supplyFatigue: () => 15,
      powerCutFatigue: () => 10,
      siegeHour: () => 6,
      fatigueTier: () => 1,
      power,
      bug: { plant: () => 'Living', planted: () => false },
    });
    const proof = scenario.options.find((o) => o.id === 'swat_proof_of_life')!;
    const listen = scenario.options.find((o) => o.id === 'swat_listen')!;

    // Stage 0 (trust=10) ではゲート未達
    expect(proof.requires!()!.met).toBe(false);
    const gatedChance = proof.chance!()!;

    // 傾聴成功で Stage 1 (trust=24 >= 15) へ進めるとゲート達成し確率上昇
    const spyListen = succeed();
    listen.run();
    spyListen.mockRestore();
    expect(proof.requires!()!.met).toBe(true);
    expect(proof.chance!()!).toBeGreaterThan(gatedChance);

    // 失敗時: tension +12, trust -5、封印されず再試行可
    const beforeFail = statsOf(scenario);
    const spyFail = fail();
    proof.run();
    spyFail.mockRestore();
    const afterFail = statsOf(scenario);
    expect(afterFail.get('tension')! - beforeFail.get('tension')!).toBe(12);
    expect(afterFail.get('trust')! - beforeFail.get('trust')!).toBe(-5);
    expect(proof.disabledReason()).toBeNull();
    expect(scenario.outcome().hostageThreatDelaySec).toBe(0);

    // 成功時: tension -6, trust +6、重複排除で最大 2 部屋のみ記録、hostageThreatDelaySec = 35
    const beforeOk = statsOf(scenario);
    const spyOk = succeed();
    proof.run();
    spyOk.mockRestore();
    const afterOk = statsOf(scenario);
    expect(afterOk.get('tension')! - beforeOk.get('tension')!).toBe(-6);
    expect(afterOk.get('trust')! - beforeOk.get('trust')!).toBe(6);
    expect(scenario.outcome().hostageIntelRoomIds).toEqual(['bedroom_1', 'study']);
    expect(scenario.outcome().hostageThreatDelaySec).toBe(35);
    expect(proof.disabledReason()).not.toBeNull();

    // 人質 0 名時は最初から使用不可
    expect(swatFixture({ hostages: 0 }).opt('swat_proof_of_life').disabledReason()).not.toBeNull();
  });

  it('swat_media_cordon: autoSkip・確定・1回限定・tension +8 / trust -4・mediaCordon = true', () => {
    const f = swatFixture();
    const card = f.opt('swat_media_cordon');
    expect(card.autoSkip?.()).toBe(true);
    expect(f.scenario.previewAction!('swat_media_cordon')!.chance).toBeNull();

    const idx = f.scenario.options.findIndex((o) => o.id === 'swat_media_cordon');
    for (let r = 0; r < 20; r++) {
      expect(pickAutoOption(f.scenario, new Set(), () => r / 20)).not.toBe(idx);
    }

    const before = statsOf(f.scenario);
    card.run();
    const after = statsOf(f.scenario);
    expect(after.get('tension')! - before.get('tension')!).toBe(8);
    expect(after.get('trust')! - before.get('trust')!).toBe(-4);
    expect(f.scenario.outcome().mediaCordon).toBe(true);
    expect(card.disabledReason()).not.toBeNull();
  });

  it('sus_comfort_items: 隙間投函で位置漏れなし・消耗 -12(下限15)・patience -8 / prep +10s / 仲間士気 +4', () => {
    const ally = fakeSuspect('a1', 50);
    const f = suspectFixture({ fatigue: 60, allies: [ally] });
    const card = f.opt('sus_comfort_items');

    const before = statsOf(f.scenario);
    card.run();
    const after = statsOf(f.scenario);
    expect(after.get('fatigue')!).toBe(48);
    expect(after.get('patience')! - before.get('patience')!).toBe(-8);
    expect(after.get('prepSeconds')! - before.get('prepSeconds')!).toBe(10);
    expect(ally.morale.value).toBe(54);
    // 位置漏れなし
    expect(f.st.scouted).toBe(false);
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual([]);
    expect(card.disabledReason()).not.toBeNull();

    // 人質 0 名では使用不可
    expect(suspectFixture({ hostages: 0 }).opt('sus_comfort_items').disabledReason()).not.toBeNull();
  });

  it('sus_demand_meds: fatigue >= 55 ゲート（未達時 ×0.5）・失敗再試行可・成功で人質非消費 medkits +1 ＆位置バレ', () => {
    const lowF = suspectFixture({ fatigue: 40 });
    const highF = suspectFixture({ fatigue: 55 });
    expect(lowF.opt('sus_demand_meds').requires!()!.met).toBe(false);
    expect(highF.opt('sus_demand_meds').requires!()!.met).toBe(true);

    // 同一条件で fatigue 54 vs 55 の境界を比較（54 は ×0.5 ペナルティ）
    const f54 = suspectFixture({ fatigue: 54 });
    const f55 = suspectFixture({ fatigue: 55 });
    expect(f54.opt('sus_demand_meds').chance!()!).toBeLessThan(f55.opt('sus_demand_meds').chance!()! * 0.55);

    // 失敗時は patience -12・再試行可・人質も救急キットも動かない
    const p0 = statsOf(highF.scenario).get('patience')!;
    const spyFail = fail();
    highF.opt('sus_demand_meds').run();
    spyFail.mockRestore();
    expect(statsOf(highF.scenario).get('patience')).toBe(p0 - 12);
    expect(highF.opt('sus_demand_meds').disabledReason()).toBeNull();
    expect(highF.scenario.outcome().suspectMedkits).toBe(0);

    // 成功時は人質消費 0・medkits +1・fatigue -10・prep +15・patience -14・位置バレ
    const beforeOk = statsOf(highF.scenario);
    const spyOk = succeed();
    highF.opt('sus_demand_meds').run();
    spyOk.mockRestore();
    const afterOk = statsOf(highF.scenario);
    expect(highF.hostages).toHaveLength(2);
    expect(highF.scenario.outcome().releasedHostageIds).toEqual([]);
    expect(highF.scenario.outcome().suspectMedkits).toBe(1);
    expect(afterOk.get('fatigue')! - beforeOk.get('fatigue')!).toBe(-10);
    expect(afterOk.get('prepSeconds')! - beforeOk.get('prepSeconds')!).toBe(15);
    expect(afterOk.get('patience')! - beforeOk.get('patience')!).toBe(-14);
    expect(highF.st.scouted).toBe(true);
    expect(highF.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    expect(highF.opt('sus_demand_meds').disabledReason()).not.toBeNull();
  });

  it('sus_media_appeal: 停電有無に関わらず再試行可、成功で prep +25 / patience -18 / mediaAppeal = true、mediaLeaked は sus_sweep で消えない', () => {
    const f = suspectFixture({ cutAtStart: true, hostages: 2 });
    const card = f.opt('sus_media_appeal');
    expect(card.disabledReason()).toBeNull();

    // 失敗時: patience -28、封印されず再試行可
    const p0 = statsOf(f.scenario).get('patience')!;
    const spyFail = fail();
    card.run();
    spyFail.mockRestore();
    expect(statsOf(f.scenario).get('patience')).toBe(p0 - 28);
    expect(card.disabledReason()).toBeNull();
    expect(f.scenario.outcome().mediaAppeal).toBe(false);

    // 成功時: prep +25, patience -18, mediaAppeal = true, 配信室が特定される
    const beforeOk = statsOf(f.scenario);
    const spyOk = succeed();
    card.run();
    spyOk.mockRestore();
    const afterOk = statsOf(f.scenario);
    expect(afterOk.get('prepSeconds')! - beforeOk.get('prepSeconds')!).toBe(25);
    expect(afterOk.get('patience')! - beforeOk.get('patience')!).toBe(-18);
    expect(f.scenario.outcome().mediaAppeal).toBe(true);
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    expect(f.st.scouted).toBe(true);
    expect(card.disabledReason()).not.toBeNull();

    // 物理盗聴器ではないため、直後に sus_sweep は有効化されず、差し入れ受取後に sus_sweep 成功しても配信室の特定は消えない
    f.opt('sus_supplies').run();
    expect(f.opt('sus_sweep').disabledReason()).toBeNull();
    const spySweep = succeed();
    f.opt('sus_sweep').run();
    spySweep.mockRestore();
    expect(f.scenario.outcome().leakedIntelRoomIds).toEqual(['living']);
    expect(f.st.scouted).toBe(true);
  });

  it('新規 6 枚を含む全 13 枚で previewAction と run（成功・失敗）のメーター変化が完全一致する', () => {
    for (const make of [
      () => swatFixture({ fatigue: 70 }),
      () => suspectFixture({ fatigue: 70, allies: [fakeSuspect('a1', 50)] }),
    ]) {
      const base = make();
      expect(base.scenario.options).toHaveLength(13);
      for (const optDef of base.scenario.options) {
        if (optDef.disabledReason() !== null) continue;
        for (const branch of ['success', 'failure'] as const) {
          const f = make();
          const pv = f.scenario.previewAction!(optDef.id)!;
          if (branch === 'failure' && pv.chance === null) continue;
          const before = statsOf(f.scenario);
          const spy = branch === 'success' ? succeed() : fail();
          f.opt(optDef.id).run();
          spy.mockRestore();
          const after = statsOf(f.scenario);
          for (const [stat, v] of after) {
            const sd = pv.stats.find((x) => x.stat === stat);
            const expected = sd ? (branch === 'success' ? sd.onSuccessDelta : (sd.onFailureDelta ?? 0)) : 0;
            expect(Math.round(v - before.get(stat)!), `${optDef.id} (${branch}) ${stat}`).toBe(expected);
          }
        }
      }
    }
  });
});

describe('NegotiationPhase UI: 13 枠キー表記（1〜9, 0, Q, W, E）と物理キーエイリアス選択', () => {
  let dom: DomShimHandle;

  beforeEach(() => {
    dom = installDomShim();
    dom.window.setTimeout = setTimeout;
    dom.window.clearTimeout = clearTimeout;
  });

  afterEach(() => {
    restoreDomShim();
  });

  it('13 枚のカードに 1..9, 0, Q, W, E を表示し、KeyQ/Minus・KeyW/Equal・KeyE で 11〜13 枚目を選択できる', () => {
    const picked: number[] = [];
    const base = swatFixture().scenario;
    const make13Scenario = (): NegotiationScenario => ({
      ...base,
      turnsLeft: () => 10,
      isOver: () => false,
      options: base.options.map((o, i) => ({
        ...o,
        lockedReason: undefined,
        disabledReason: () => null,
        run: () => {
          picked.push(i);
          return [{ text: `Ran ${o.id}`, tone: 'info' as const }];
        },
      })),
    });

    const ui = new NegotiationPhase(dom.document.body as unknown as HTMLElement, make13Scenario(), () => {});
    ui.show();

    const keyEls = dom.document.querySelectorAll('.ngp-key');
    expect(keyEls.map((e) => e.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'Q', 'W', 'E']);
    expect(dom.document.querySelector('.ngp-help')?.textContent).toContain('Q・W・E');

    const fireKey = (code: string, ctrlKey = false) => {
      (dom.window.dispatchEvent as (evt: unknown) => boolean)({
        type: 'keydown',
        code,
        repeat: false,
        ctrlKey,
        metaKey: false,
        altKey: false,
        preventDefault: () => {},
      });
    };

    // 修飾キー付きは無視される
    fireKey('KeyQ', true);
    expect(picked).toEqual([]);

    // KeyQ / Minus -> index 10, KeyW / Equal -> index 11, KeyE -> index 12（ロール中は Space で即スキップ）
    for (const [code, expectedIdx] of [
      ['KeyQ', 10],
      ['Minus', 10],
      ['KeyW', 11],
      ['Equal', 11],
      ['KeyE', 12],
    ] as const) {
      const prevLen = picked.length;
      fireKey(code);
      fireKey('Space');
      expect(picked).toHaveLength(prevLen + 1);
      expect(picked[picked.length - 1]).toBe(expectedIdx);
    }

    ui.dispose();
  });
});

describe('新規システム単体テスト（Fortify・補強ドア・WindowBarricadeGroup・EnemySuspect・HostageThreat・MediaScrutiny）', () => {
  const origDocument = globalThis.document;
  let lastStatusText = '';

  beforeEach(() => {
    lastStatusText = '';
    const stubDoc = {
      createElement: () => ({
        style: { cssText: '', display: '' },
        get textContent() {
          return lastStatusText;
        },
        set textContent(v: string) {
          lastStatusText = v;
        },
        remove: vi.fn(),
      }),
      body: { appendChild: vi.fn() },
    };
    (globalThis as unknown as { document: typeof stubDoc }).document = stubDoc;
  });

  afterEach(() => {
    (globalThis as unknown as { document: Document }).document = origDocument;
  });

  it('Accomplice.supplyAmmo と Fortify 継続強化ループ: 周回コスト・上限・allyWorkRateMul・バリケード耐久 +25% ＆高速化・日英表示', () => {
    const bus = createGameEventBus();
    const acc1 = new Accomplice({ id: 'a1', type: 'suspect', x: 0, z: 0 }, TEST_PROFILE, bus);
    const acc2 = new Accomplice({ id: 'a2', type: 'suspect', x: 1, z: 0 }, TEST_PROFILE, bus);

    let resolveWin: (() => unknown) | undefined;
    let holdWin: ((b: unknown, dt: number, sec: number) => void) | undefined;
    let pressWin: (() => void) | undefined;
    const interaction = {
      register: vi.fn((def: { id: string; resolve: () => unknown; onPress?: () => void; onHold: (b: unknown, dt: number, sec: number) => void }) => {
        if (def.id === 'barricade') {
          resolveWin = def.resolve;
          holdWin = def.onHold;
          pressWin = def.onPress;
        }
        return () => {};
      }),
    } as unknown as Interaction;

    const addReserveMagazines = vi.fn();
    const addChemlights = vi.fn();
    let rateMul = 1.0;

    const windows: WindowDef[] = [
      { x: 0, z: 0, yaw: 0, width: 1.4, sill: 0.9, height: 1.2 },
      { x: 3, z: 0, yaw: 0, width: 1.4, sill: 0.9, height: 1.2 },
    ];
    const playerPos = new THREE.Vector3(0, 0, 1.0);
    const fortify = new Fortify({
      windows,
      colliders: [] as Collider[],
      scene: new THREE.Scene(),
      textures: { get: () => null } as unknown as TextureLibrary,
      player: { position: playerPos, alive: true, yawRad: 0 } as unknown as PlayerController,
      input: {} as unknown as InputManager,
      interaction,
      doors: { doors: [] } as unknown as DoorSystem,
      subtitle: { show: vi.fn() } as unknown as Subtitle,
      bus,
      weapons: { addReserveMagazines, upgradeWeapons: vi.fn() } as unknown as WeaponSystem,
      allies: () => [acc1, acc2],
      civilians: () => [],
      entry: { x: 0, y: 0, z: 5 },
      isPrep: () => true,
      showGauge: vi.fn(),
      onCivilianKilled: vi.fn(),
      allyWorkRateMul: () => rateMul,
      addChemlights,
    });

    // 補強前に窓 0 を封鎖（HP 170）
    pressWin?.();
    holdWin!(resolveWin!(), 0.1, 2.5);
    expect(fortify.listBoarded()[0]!.hp).toBe(170);

    // 2 名・rateMul=1.0 -> 1.55/s。30 秒（46.5 work）で upgrade(22) + trap#1(18) = 40 完了
    for (let i = 0; i < 600; i++) fortify.update(0.05);
    expect(fortify.weaponUpgraded).toBe(true);
    expect(fortify.isUpgraded).toBe(true);
    expect(fortify.trapsLeft).toBe(3);
    expect(fortify.trapCount).toBe(0);

    // さらに 30 秒（累計 60 秒 = 93 work）で Round 0 の ammo(20) + barricade(22) 完了
    for (let i = 0; i < 600; i++) fortify.update(0.05);
    expect(fortify.extraAmmoMagazines).toBe(1);
    expect(addReserveMagazines).toHaveBeenCalledWith(1);
    expect(acc1.ammoSupplyCount).toBe(1);
    expect(fortify.reinforceLevel).toBe(1);
    // 既設の窓バリケードにも即座に +25% (170 -> 213) が加算される
    expect(fortify.listBoarded()[0]!.hp).toBe(Math.round(170 * 1.25));
    // 通電中の 1 周目では chemlight はまだ発動しない
    expect(addChemlights).not.toHaveBeenCalled();

    // Tier 1 では板張り所要時間が 2.4 * 0.85 = 2.04 秒に短縮される（2.1 秒ホールドで完了）
    playerPos.set(3, 0, 1.0);
    pressWin?.();
    holdWin!(resolveWin!(), 0.1, 2.1);
    expect(fortify.boardedCount).toBe(2);

    // allyWorkRateMul = 1.45（fortify 方針）で上限まで回す
    rateMul = 1.45;
    for (let i = 0; i < 6000; i++) fortify.update(0.05);
    expect(fortify.extraAmmoMagazines).toBe(4);
    expect(acc1.ammoSupplyCount).toBe(2); // Accomplice.supplyAmmo は 2 回上限
    expect(fortify.reinforceLevel).toBe(3);
    expect(fortify.windowMaxHp).toBe(Math.round(170 * 1.75));
    expect(fortify.trapsLeft).toBe(6); // 初期 2 + 上限 (craftedTraps 2 + 2)
    expect(fortify.extraChemlights).toBe(4); // 2 回 × +2 本
    expect(addChemlights).toHaveBeenCalledTimes(2);
    expect(lastStatusText).toContain('補強材 Lv.3');
    expect(lastStatusText).toContain('予備弾 +4');

    setLocale('en');
    fortify.update(0.05);
    expect(lastStatusText).toContain('Reinforce Lv.3');
    expect(lastStatusText).toContain('Spare Mags +4');

    fortify.dispose();
    acc1.dispose();
    acc2.dispose();
  });

  it('Fortify Lv.1 未解放時は初期 trap#1 を ammo#1 に自動置換し、停電時は 1 周目から chemlight を回収する', () => {
    const bus = createGameEventBus();
    const acc = new Accomplice({ id: 'a1', type: 'suspect', x: 0, z: 0 }, TEST_PROFILE, bus);
    const addReserveMagazines = vi.fn();
    const addChemlights = vi.fn();
    const fortify = new Fortify({
      windows: [],
      colliders: [] as Collider[],
      scene: new THREE.Scene(),
      textures: { get: () => null } as unknown as TextureLibrary,
      player: { position: new THREE.Vector3(), alive: true, yawRad: 0 } as unknown as PlayerController,
      input: {} as unknown as InputManager,
      interaction: { register: () => () => {} } as unknown as Interaction,
      doors: { doors: [] } as unknown as DoorSystem,
      subtitle: { show: vi.fn() } as unknown as Subtitle,
      bus,
      weapons: { addReserveMagazines, upgradeWeapons: vi.fn() } as unknown as WeaponSystem,
      allies: () => [acc],
      civilians: () => [],
      entry: { x: 0, y: 0, z: 5 },
      isPrep: () => true,
      showGauge: vi.fn(),
      onCivilianKilled: vi.fn(),
      unlocks: { windowBarricade: false, doorTrap: false, archPlankBarricade: false, archOneWayBarricade: false },
      addChemlights,
      isPowerOut: () => true,
    });

    // 1 名 (1.0/s): upgrade(22) + ammo#1(18) + Round0 ammo(20) + Round0 chemlight(16) = 76s
    for (let i = 0; i < 1560; i++) fortify.update(0.05);
    expect(fortify.weaponUpgraded).toBe(true);
    expect(fortify.trapsLeft).toBe(0);
    expect(fortify.reinforceLevel).toBe(0);
    expect(fortify.extraAmmoMagazines).toBe(2);
    expect(fortify.extraChemlights).toBe(2);
    expect(addChemlights).toHaveBeenCalledWith(2);

    fortify.dispose();
    acc.dispose();
  });

  it('Door.setReinforced(true): SWAT の蹴破り必要回数が +2 回増え、蹴破り完了および C2 破壊時に補強が解除される', () => {
    const bus = createGameEventBus();
    const baseKicks = swatBreachKicks('d_reinf');
    const door = new Door({ id: 'd_reinf', x: 0, z: 0, yaw: 0, maxAngle: 90, locked: true }, TEST_DOOR_CFG, 2.8, bus);
    door.setReinforced(true);
    expect(door.reinforced).toBe(true);

    // baseKicks + 1 回目まではまだ開かない（通常なら開いている回数でも補強により耐える）
    for (let k = 1; k < baseKicks + 2; k++) {
      expect(door.breach(0, 1.2, 'swat')).toBe(false);
      expect(door.locked).toBe(true);
      expect(door.reinforced).toBe(true);
      // クールダウン (0.48s) を消化
      for (let t = 0; t < 12; t++) door.update(0.05, 10, 10, 0.35);
    }
    // (baseKicks + 2) 回目の蹴りで突破＆補強解除
    expect(door.breach(0, 1.2, 'swat')).toBe(true);
    expect(door.locked).toBe(false);
    expect(door.reinforced).toBe(false);
    door.dispose();

    // C2 爆破（breachExplosive）は一撃で破壊し reinforced も false になる
    const c2Door = new Door({ id: 'd_reinf_c2', x: 0, z: 0, yaw: 0, maxAngle: 90, locked: true }, TEST_DOOR_CFG, 2.8, bus);
    c2Door.setReinforced(true);
    expect(c2Door.breachExplosive(0, 1.5)).toBe(true);
    expect(c2Door.locked).toBe(false);
    expect(c2Door.reinforced).toBe(false);
    c2Door.dispose();
  });

  it('WindowBarricadeGroup: priorityPoints 優先で boardUp し、bulletImpact で破壊・noise 発火、dispose でクリーンアップする', () => {
    const bus = createGameEventBus();
    const noises: Array<{ kind: string; source?: string }> = [];
    bus.on('noise', (e) => noises.push({ kind: e.kind, source: e.source }));

    const colliders: Collider[] = [];
    const scene = new THREE.Scene();
    const windows: WindowDef[] = [
      { x: 10, z: 0, yaw: 0, width: 1.4, sill: 0.9, height: 1.2 },
      { x: 0, z: 0, yaw: 0, width: 1.4, sill: 0.9, height: 1.2 },
    ];
    const group = new WindowBarricadeGroup({ windows, colliders, scene, bus });
    expect(group.windowCount).toBe(2);
    expect(group.boardedCount).toBe(0);

    // (0, 0, 0) に近い 2 番目の窓 (swat_barricade_1) が優先して封鎖される
    expect(group.boardUp(1, [{ x: 0, y: 0, z: 0.5 }])).toBe(1);
    expect(group.boardedCount).toBe(1);
    expect(group.listBoarded()[0]!.id).toBe('swat_barricade_1');
    expect(group.listBoarded()[0]!.hp).toBe(170);
    expect(hasLineOfSight(colliders, { x: 0, y: 1.5, z: -2 }, { x: 0, y: 1.5, z: 2 })).toBe(false);

    // 被弾で破壊すると射線が再び通り、source: 'player' の noise が発火する
    bus.emit('bulletImpact', { shooter: 'player', pos: { x: 0, y: 1.5, z: 0 }, damage: 100 });
    expect(group.listBoarded()[0]!.hp).toBe(70);
    bus.emit('bulletImpact', { shooter: 'player', pos: { x: 0, y: 1.5, z: 0 }, damage: 80 });
    expect(group.boardedCount).toBe(0);
    expect(hasLineOfSight(colliders, { x: 0, y: 1.5, z: -2 }, { x: 0, y: 1.5, z: 2 })).toBe(true);
    expect(noises).toContainEqual({ kind: 'door', source: 'player' });

    // もう 1 枚を封鎖してから dispose すると、破壊済み（地下退避）と有効分の全コライダが colliders から完全に除去される
    expect(group.boardUp(1)).toBe(1);
    expect(colliders.length).toBe(2);
    group.dispose();
    expect(colliders.length).toBe(0);
  });

  it('EnemySuspect.applyPrepTier: ammo / weapon の二重適用を防止し、update() 時の syncGasCombatParams でも拡散軽減を維持する', () => {
    const bus = createGameEventBus();
    const suspect = new EnemySuspect({ id: 'es1', type: 'suspect', x: 0, z: 0 }, TEST_PROFILE, bus);
    const c0 = suspect.currentCombat!;
    expect(c0.magazineSize).toBe(15);
    expect(c0.reloadSec).toBeCloseTo(2.0, 5);
    expect(c0.shotsPerPeek).toBe(3);
    expect(c0.shotDamage).toBe(20);
    expect(c0.baseSpreadDeg).toBeCloseTo(4.0, 5);

    suspect.applyPrepTier('ammo');
    suspect.applyPrepTier('ammo'); // 二重適用されない
    expect(suspect.currentCombat!.magazineSize).toBe(Math.round(15 * 1.4));
    expect(suspect.currentCombat!.reloadSec).toBeCloseTo(2.0 * 0.8, 5);
    expect(suspect.currentCombat!.shotsPerPeek).toBe(4);

    suspect.applyPrepTier('weapon');
    suspect.applyPrepTier('weapon'); // 二重適用されない
    expect(suspect.currentCombat!.shotDamage).toBe(Math.round(20 * 1.2));
    expect(suspect.currentCombat!.baseSpreadDeg).toBeCloseTo(4.0 * 0.82, 5);

    // update() で syncGasCombatParams() が呼ばれても baseSpreadDeg が上書きリセットされない
    suspect.update(0.05, { visible: false, distance: 99, inFov: false });
    expect(suspect.currentCombat!.baseSpreadDeg).toBeCloseTo(4.0 * 0.82, 5);

    suspect.dispose();
  });

  it('HostageThreat.setInitialDelay(35): 処刑発火条件を満たしていても 35 秒経過するまで脅迫発動を保留する', () => {
    const bus = createGameEventBus();
    const cfg: SuspectAlertConfig = {
      tiers: { ready: 25, ambush: 55, hostage: 75, execute: 90 },
      decayPerSec: 0,
      decayQuietSec: 10,
      events: { gunshot: 10, unsuppressedBonus: 5, doorBreach: 15, c2Detonated: 25, flashbang: 15, tearGas: 10, warningCall: 5 },
      negotiation: { tensionMul: 0.4, brokenBonus: 20 },
      execution: { sustainSec: 3, countdownSec: 8, cooldownSec: 25, cancelBelow: 70, repeatedFlashes: 2, warnComplyChance: 0.5 },
    };
    const threat = new HostageThreat({
      cfg,
      alert: { value: 95, executeSustainSec: 10, flashCount: 3 },
      suspects: () => [
        {
          id: 's1',
          alive: true,
          state: SuspectState.BARRICADED,
          body: { px: 0, pz: 0, footY: 0 },
          warnCount: 0,
          isHoldingHostage: true,
          forceSurrender: () => true,
        },
      ],
      civilians: () => [
        {
          id: 'c1',
          alive: true,
          evacuated: false,
          state: CivilianState.IDLE,
          body: { px: 0.5, pz: 0, footY: 0 },
        },
      ],
      rooms: [{ id: 'r1', name: 'Room', x: 0, z: 0, width: 8, depth: 8, floorY: 0 }],
      officers: () => [{ x: 20, z: 20, footY: 0 }],
      bus,
      say: () => {},
      execute: () => {},
      tensionHigh: () => true,
      rand: () => 0,
    });

    threat.setInitialDelay(35);
    expect(threat.initialDelay).toBe(35);

    // 34.5 秒時点ではまだ保留中
    threat.update(34.5);
    expect(threat.isActive).toBe(false);
    expect(threat.eventCount).toBe(0);

    // 35 秒到達で脅迫開始
    threat.update(0.6);
    expect(threat.isActive).toBe(true);
    expect(threat.eventCount).toBe(1);
  });

  it('SwatTeam.setMediaScrutiny(true): 圧力上昇を 1/1.35 に鈍化し、C2 閾値を施錠 3 枚 / 圧力 0.55 に引き上げ、低圧時の開幕フラッシュを抑止する', () => {
    const runAssault = (scrutiny: boolean) => {
      const bus = createGameEventBus();
      const throwFlash = vi.fn();
      const entryDoor = new Door({ id: 'ext_door', x: 0, z: 5, yaw: 0, maxAngle: 90, locked: true }, TEST_DOOR_CFG, 2.8, bus);
      const rooms: RoomDef[] = [{ id: 'r1', name: 'Lobby', x: 0, z: 1.5, width: 8, depth: 7, floorY: 0 }];
      const playerPos = new THREE.Vector3(40, 0, 40);
      const team = new SwatTeam({
        spawns: [
          { x: -0.8, y: 0, z: 6.5 },
          { x: 0.8, y: 0, z: 6.5 },
        ],
        count: 2,
        player: {
          position: playerPos,
          alive: true,
          isCrouching: false,
          yawRad: 0,
          hp: 100,
          getEyePosition: (out = new THREE.Vector3()) => out.set(40, 1.6, 40),
          getBodyBounds: () => ({ min: { x: 39.7, y: 0, z: 39.7 }, max: { x: 40.3, y: 1.75, z: 40.3 } }),
          takeDamage: vi.fn(() => 100),
        },
        colliders: [],
        bus,
        weapons: { addTarget: vi.fn(), removeTarget: vi.fn() } as unknown as WeaponSystem,
        doors: { doors: [entryDoor] } as unknown as DoorSystem,
        bounds: { width: 24, depth: 24 },
        stairs: [],
        rooms,
        windows: [],
        flashbang: { gravity: 9.8, throwFrom: throwFlash } as unknown as Flashbang,
        subtitle: { show: vi.fn() } as unknown as Subtitle,
        civilians: () => [],
      });
      team.setMediaScrutiny(scrutiny);
      team.seedIntelRooms(['r1']);

      // C2 判定の差を確認するため、別ドア ID で閾値テストを行う別インスタンスも検証
      const checkBus = createGameEventBus();
      const checkTeam = new SwatTeam({
        spawns: [{ x: 0, y: 0, z: 6.5 }],
        count: 1,
        player: {
          position: playerPos,
          alive: true,
          isCrouching: false,
          yawRad: 0,
          hp: 100,
          getEyePosition: (out = new THREE.Vector3()) => out.set(40, 1.6, 40),
          getBodyBounds: () => ({ min: { x: 39.7, y: 0, z: 39.7 }, max: { x: 40.3, y: 1.75, z: 40.3 } }),
          takeDamage: vi.fn(() => 100),
        },
        colliders: [],
        bus: checkBus,
        weapons: { addTarget: vi.fn(), removeTarget: vi.fn() } as unknown as WeaponSystem,
        doors: { doors: [] } as unknown as DoorSystem,
        bounds: { width: 24, depth: 24 },
        stairs: [],
        rooms,
        windows: [],
        flashbang: { gravity: 9.8, throwFrom: vi.fn() } as unknown as Flashbang,
        subtitle: { show: vi.fn() } as unknown as Subtitle,
        civilians: () => [],
      });
      checkTeam.setMediaScrutiny(scrutiny);
      const c2On1st = checkTeam.shouldUseC2('d1');
      const c2On2nd = checkTeam.shouldUseC2('d2');
      const c2On3rd = checkTeam.shouldUseC2('d3');
      checkTeam.dispose();

      team.beginAssault();
      for (let i = 0; i < 1800; i++) {
        team.update(0.05); // 90 秒経過
        entryDoor.update(0.05, 40, 40, 0.35);
      }
      const pressureAt90s = team.currentPressure;
      const flashesThrown = throwFlash.mock.calls.length;
      team.dispose();
      entryDoor.dispose();
      return { c2On1st, c2On2nd, c2On3rd, pressureAt90s, flashesThrown };
    };

    const normal = runAssault(false);
    const underMedia = runAssault(true);

    // 通常: 施錠 2 枚目で C2 解禁、90s 時点圧力 = 0.50、開幕ブリーチでフラッシュ投入あり
    expect(normal.c2On1st).toBe(false);
    expect(normal.c2On2nd).toBe(true);
    expect(normal.pressureAt90s).toBeCloseTo(90 / 180, 2);
    expect(normal.flashesThrown).toBeGreaterThanOrEqual(1);

    // メディア監視下: 施錠 2 枚目は蹴り・3 枚目で C2 解禁、90s 時点圧力 = (90/1.35)/180 ≈ 0.37、低圧開幕フラッシュ抑止 (0 回)
    expect(underMedia.c2On1st).toBe(false);
    expect(underMedia.c2On2nd).toBe(false);
    expect(underMedia.c2On3rd).toBe(true);
    expect(underMedia.pressureAt90s).toBeCloseTo(90 / 1.35 / 180, 2);
    expect(underMedia.flashesThrown).toBe(0);
  });
});
