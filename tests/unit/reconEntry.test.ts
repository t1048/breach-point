import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import { EngageBehavior, type CombatContext } from '../../src/modes/swat_mode/SwatModeCombat';
import { HumanoidBody } from '../../src/ai/shared/HumanoidBody';
import { ScoutIntel, isAnticipatedContact } from '../../src/modes/swat_mode/ScoutIntel';
import { classifyEntryContact, isClearingEntry } from '../../src/modes/swat_mode/squad/squadCombat';
import { unscoutedText } from '../../src/modes/swat_mode/squad/squadOrders';
import { roomContaining } from '../../src/modes/swat_mode/squad/squadScout';
import { BASE_SWAT_COMBAT } from '../../src/modes/swat_mode/SwatSquadProfile';
import {
  DEFAULT_ENTRY_CONTACT,
  DEFAULT_STAGE_THREAT,
  stageThreatOf,
  validateSquad,
  validateStages,
} from '../../src/core/DataLoader';
import { createGameEventBus } from '../../src/core/events';
import { setLocale } from '../../src/core/i18n';
import type { RoomDef } from '../../src/core/types';
import { rigCount } from '../../src/world/DoorTraps';

const dataDir = path.resolve(__dirname, '../../public/data');
const readJson = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf-8'));

afterEach(() => {
  vi.restoreAllMocks();
});

const contact = (id: string, x: number, z: number) => ({ id, kind: 'suspect' as const, armed: true, x, y: 0, z, time: 0 });

describe('ScoutIntel: 既知の接触と予期した接敵', () => {
  it('knownContact は部屋を横断して引け、移動した対象は古い部屋から外れる', () => {
    const intel = new ScoutIntel();
    intel.reportContact('a', contact('s1', 1, 1));
    expect(intel.knownContact('s1')?.x).toBe(1);
    intel.reportContact('b', contact('s1', 5, 5));
    expect(intel.contactsIn('a')).toHaveLength(0);
    expect(intel.knownContact('s1')?.x).toBe(5);
    expect(intel.knownContact('nobody')).toBeNull();
  });

  it('確認した位置から許容距離以内なら予期した接敵、動いていれば不意の接敵', () => {
    const intel = new ScoutIntel();
    intel.reportContact('a', contact('s1', 0, 0));
    expect(isAnticipatedContact(intel, 's1', { x: 1, z: 1 }, 2.5)).toBe(true);
    expect(isAnticipatedContact(intel, 's1', { x: 4, z: 0 }, 2.5)).toBe(false);
    expect(isAnticipatedContact(intel, 's2', { x: 0, z: 0 }, 2.5)).toBe(false);
  });

  it('民間人の記録は予期した接敵にならない', () => {
    const intel = new ScoutIntel();
    intel.reportContact('a', { ...contact('c1', 0, 0), kind: 'civilian', armed: false });
    expect(isAnticipatedContact(intel, 'c1', { x: 0, z: 0 }, 2.5)).toBe(false);
  });
});

describe('接敵の種類: 偵察の有無で隊員の初弾が変わる', () => {
  it('偵察済みは anticipated、突入中の未偵察は surprise、閃光・ガスで無力な相手は対象外', () => {
    expect(classifyEntryContact(true, true, false)).toBe('anticipated');
    expect(classifyEntryContact(true, false, false)).toBe('anticipated');
    expect(classifyEntryContact(false, true, false)).toBe('surprise');
    expect(classifyEntryContact(false, true, true)).toBe('none');
    expect(classifyEntryContact(false, false, false)).toBe('none');
  });

  it('突入・室内の掃討中だけが不意の接敵の場面', () => {
    const room = { id: 'r' } as RoomDef;
    expect(isClearingEntry({ targetRoom: room, phase: 'entering' })).toBe(true);
    expect(isClearingEntry({ targetRoom: room, phase: 'sweeping' })).toBe(true);
    expect(isClearingEntry({ targetRoom: room, phase: 'pieing' })).toBe(true);
    expect(isClearingEntry({ targetRoom: null, phase: 'entering' })).toBe(false);
    expect(isClearingEntry({ targetRoom: room, phase: 'follow' })).toBe(false);
  });
});

describe('EngageBehavior.armSurprise: 不意を突かれると初弾が遅れ、ばらつく', () => {
  function run(arm: 'surprise' | 'preAim' | 'none', spreadDeg = 3.2): { firstShotT: number; hits: number } {
    const combat = { ...BASE_SWAT_COMBAT, baseSpreadDeg: spreadDeg, engageRange: 25 };
    const bus = createGameEventBus();
    const body = new HumanoidBody(0, 0, 0, 0x2b3440, true, { role: 'ally' });
    let hits = 0;
    let firstShotT = -1;
    let t = 0;
    bus.on('shotFired', () => {
      if (firstShotT < 0) firstShotT = t;
    });
    const ctx: CombatContext = {
      player: {
        position: new GFX.Vector3(0, 0, -10),
        alive: true,
        getEyePosition: (out = new GFX.Vector3()) => out.set(0, 1.6, -10),
        getBodyBounds: () => ({ min: { x: -0.3, y: 0, z: -10.3 }, max: { x: 0.3, y: 1.7, z: -9.7 } }),
      },
      colliders: [],
      playerDamage: () => {
        hits++;
      },
    };
    const eb = new EngageBehavior(combat, 'ally', body, bus, ctx, () => true, null, null, {
      immediateFireOnEnter: true,
      immediateFireShots: 3,
    });
    const known = { x: 0, y: 0, z: -10 };
    const threat = { id: 'player', x: 0, z: -10, point: { x: 0, y: 1.3, z: -10 }, isPlayer: true };
    if (arm === 'surprise') eb.armSurprise(0.55, 2.2, 3);
    else if (arm === 'preAim') eb.armPreAim(3, 0.6);
    eb.enter(known);
    for (let i = 0; i < 30; i++) {
      eb.update(0.05, known, true, threat);
      t += 0.05;
    }
    return { firstShotT, hits };
  }

  it('不意の接敵では delaySec まで撃てない。素の即時射撃・予期した接敵は即座に撃つ', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const surprised = run('surprise');
    const plain = run('none');
    const anticipated = run('preAim');
    expect(plain.firstShotT).toBeGreaterThanOrEqual(0);
    expect(plain.firstShotT).toBeLessThan(0.1);
    expect(anticipated.firstShotT).toBeLessThan(0.1);
    expect(surprised.firstShotT).toBeGreaterThanOrEqual(0.5);
  });

  it('予期した接敵は初弾の精度が上がり、不意の接敵は下がる', () => {
    let surprise = 0;
    let anticipated = 0;
    for (let i = 0; i < 60; i++) {
      surprise += run('surprise', 6).hits;
      anticipated += run('preAim', 6).hits;
    }
    expect(anticipated).toBeGreaterThan(surprise);
  });
});

describe('データ: 規模ごとの脅威と接敵の設定', () => {
  it('stages.json: 大きい建物ほど待ち伏せが多く、未偵察の不利が大きい', () => {
    const stages = validateStages(readJson('stages.json'));
    const small = stageThreatOf(stages, 'random_small');
    const house = stageThreatOf(stages, 'random_house');
    const embassy = stageThreatOf(stages, 'random_embassy');
    expect(house.ambushChanceMul).toBeGreaterThan(small.ambushChanceMul);
    expect(embassy.ambushChanceMul).toBeGreaterThan(house.ambushChanceMul);
    expect(small.unscoutedReactionMul).toBeLessThan(house.unscoutedReactionMul);
    expect(embassy.trapBonus).toBeGreaterThanOrEqual(house.trapBonus);
    expect(stageThreatOf(stages, 'unknown_stage')).toEqual(DEFAULT_STAGE_THREAT);
  });

  it('threat / entryContact を省略すると既定値', () => {
    const stages = validateStages({ stages: [{ id: 'x', name: 'x', generator: 'house_compact' }] });
    expect(stages[0]!.threat).toBeUndefined();
    const raw = readJson('squad.json') as Record<string, unknown>;
    delete raw.entryContact;
    expect(validateSquad(raw).entryContact).toEqual(DEFAULT_ENTRY_CONTACT);
  });

  it('範囲外の値は検証で弾く', () => {
    expect(() =>
      validateStages({ stages: [{ id: 'x', name: 'x', generator: 'house_compact', threat: { ambushChanceMul: -1 } }] }),
    ).toThrow();
  });
});

describe('rigCount: 建物の規模による追加の設置枠', () => {
  const cfg = validateSquad(readJson('squad.json')).doorTrap;

  it('追加枠ごとに基礎確率で抽選し、上限も枠の分だけ増える', () => {
    expect(rigCount(cfg, 0, () => 0, 0)).toBe(1);
    expect(rigCount(cfg, 0, () => 0, 2)).toBe(3);
    expect(rigCount(cfg, 0, () => 0.99, 2)).toBe(0);
    expect(rigCount(cfg, 100, () => 0, 2)).toBeLessThanOrEqual(cfg.maxCount + 2);
  });
});

describe('HUD: 未偵察の突入の警告', () => {
  it('突入段階で未偵察なら警告し、ワンド解放済みならワンドを勧める', () => {
    setLocale('ja');
    expect(unscoutedText({ wandHintAvailable: true }, { stage: 'entry', scouted: false })).toContain('ワンド');
    expect(unscoutedText({ wandHintAvailable: false }, { stage: 'entry', scouted: false })).toContain('ミラー');
    expect(unscoutedText({ wandHintAvailable: true }, { stage: 'entry', scouted: true })).toBe('');
    expect(unscoutedText({ wandHintAvailable: true }, { stage: 'stack', scouted: false })).toBe('');
  });
});

describe('roomContaining', () => {
  it('床の高さと矩形で部屋を決める', () => {
    const rooms = [
      { id: 'a', x: 0, z: 0, width: 4, depth: 4, floorY: 0 },
      { id: 'b', x: 0, z: 0, width: 4, depth: 4, floorY: 3 },
    ] as RoomDef[];
    expect(roomContaining(rooms, 1, 0, 1)?.id).toBe('a');
    expect(roomContaining(rooms, 1, 3, 1)?.id).toBe('b');
    expect(roomContaining(rooms, 5, 0, 1)).toBeNull();
  });
});
