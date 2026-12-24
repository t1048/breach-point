import { afterEach, describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import fs from 'node:fs';
import path from 'node:path';
import { createGameEventBus, SuspectState } from '../../src/core/events';
import { DEFAULT_SWAT_HEARING, type RoomDef, type SwatHearingConfig } from '../../src/core/types';
import { validatePerception } from '../../src/core/DataLoader';
import { SwatTeam } from '../../src/modes/suspect_mode/SwatTeam';
import { SuspectAllyDirector } from '../../src/modes/suspect_mode/SuspectAllies';
import type { Accomplice } from '../../src/modes/suspect_mode/Accomplice';
import type { Interaction } from '../../src/player/Interaction';
import type { DoorSystem } from '../../src/world/Door';
import type { Collider } from '../../src/world/WorldBuilder';
import type { Flashbang } from '../../src/weapons/Flashbang';
import type { WeaponSystem } from '../../src/weapons/WeaponSystem';
import type { Subtitle } from '../../src/ui/Subtitle';

/** z=3 に x 方向へ伸びる壁（隊員 z=6 と部屋 z<3 の間を遮る） */
const WALL: Collider = { kind: 'wall', aabb: { min: { x: -10, y: 0, z: 2.9 }, max: { x: 10, y: 3, z: 3.1 } } };

function makeTeam(opts: { colliders?: Collider[]; hearing?: Partial<SwatHearingConfig> } = {}) {
  const bus = createGameEventBus();
  const playerPos = new GFX.Vector3(0, 0, -2);
  const rooms: RoomDef[] = [{ id: 'room_1', name: 'Living Room', x: 0, z: -2, width: 10, depth: 8, floorY: 0 }];
  const team = new SwatTeam({
    spawns: [{ x: 0, y: 0, z: 6 }],
    count: 1,
    player: {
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
    },
    colliders: opts.colliders ?? [],
    bus,
    weapons: { addTarget: vi.fn(), removeTarget: vi.fn() } as unknown as WeaponSystem,
    doors: { doors: [] } as unknown as DoorSystem,
    bounds: { width: 30, depth: 30 },
    stairs: [],
    rooms,
    windows: [],
    flashbang: { gravity: 9.8, throwFrom: vi.fn() } as unknown as Flashbang,
    subtitle: { show: vi.fn() } as unknown as Subtitle,
    civilians: () => [],
    hearing: { ...DEFAULT_SWAT_HEARING, ...opts.hearing },
  });
  team.beginAssault();
  const h = team.hunters[0]!;
  h.state = 'sweep';
  h.huntTarget = null;
  return { team, bus, h };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('敵 SWAT の聴覚（容疑者モード）', () => {
  it('仲間の容疑者の発砲にも向かう（プレイヤーの音だけを拾わない）', () => {
    const { team, bus, h } = makeTeam();
    bus.emit('noise', { pos: { x: 1, y: 1.3, z: -2 }, radius: 40, kind: 'gunshot', source: 'suspect' });
    expect(h.state).toBe('hunt');
    expect(h.huntTarget).toMatchObject({ x: 1, z: -2 });
    team.dispose();
  });

  it('隊員自身の発砲（撃った本人の位置）には向かわない', () => {
    const { team, bus, h } = makeTeam();
    bus.emit('noise', { pos: { x: h.body.px, y: 1.3, z: h.body.pz }, radius: 40, kind: 'gunshot', source: 'suspect' });
    expect(h.state).toBe('sweep');
    team.dispose();
  });

  it('壁越しの足音は確率で向かい、向かう時は正確な位置ではなく音源の部屋の中心へ', () => {
    {
      const { team, bus, h } = makeTeam({ colliders: [WALL], hearing: { investigateChance: { footstep: 0 } } });
      bus.emit('noise', { pos: { x: 2, y: 0, z: -1 }, radius: 20, kind: 'footstep', source: 'player' });
      expect(h.state).toBe('sweep');
      team.dispose();
    }
    {
      const { team, bus, h } = makeTeam({ colliders: [WALL], hearing: { investigateChance: { footstep: 1 } } });
      bus.emit('noise', { pos: { x: 2, y: 0, z: -1 }, radius: 20, kind: 'footstep', source: 'player' });
      expect(h.state).toBe('hunt');
      expect(h.huntTarget).toMatchObject({ x: 0, z: -2 });
      team.dispose();
    }
  });

  it('investigateMaxDist より遠い足音には向かわない', () => {
    const { team, bus, h } = makeTeam({ hearing: { investigateChance: { footstep: 1 }, investigateMaxDist: { footstep: 5 } } });
    bus.emit('noise', { pos: { x: 0, y: 0, z: -2 }, radius: 20, kind: 'footstep', source: 'player' });
    expect(h.state).toBe('sweep');
    team.dispose();
  });

  it('一度判断したら保持時間中は連続した足音でくじを引き直さない', () => {
    const { team, bus, h } = makeTeam({ colliders: [WALL] });
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.99); // 向かわない
    for (let i = 0; i < 5; i++) {
      bus.emit('noise', { pos: { x: 2, y: 0, z: -1 }, radius: 20, kind: 'footstep', source: 'player' });
    }
    expect(rnd).toHaveBeenCalledTimes(1);
    expect(h.state).toBe('sweep');
    // 保持時間が過ぎれば改めて判断する
    (team as unknown as { tactics: { tickTimers(dt: number): void } }).tactics.tickTimers(DEFAULT_SWAT_HEARING.decisionHoldSec + 0.1);
    rnd.mockReturnValue(0);
    bus.emit('noise', { pos: { x: 2, y: 0, z: -1 }, radius: 20, kind: 'footstep', source: 'player' });
    expect(h.state).toBe('hunt');
    team.dispose();
  });

  it('壁越しのリロード音では突入しない', () => {
    const { team, bus, h } = makeTeam({ colliders: [WALL] });
    h.body.setPosition(0, 0, 3.5);
    bus.emit('noise', { pos: { x: 0, y: 1.0, z: 0 }, radius: 12, kind: 'reload', source: 'player' });
    expect(h.state).not.toBe('rush');
    team.dispose();
  });
});

describe('perception.json の swatHearing', () => {
  it('省略時は既定値で補う', () => {
    const cfg = validatePerception({
      hearing: { occludedMultiplier: 0.65, unoccludedKinds: [], kinds: {} },
      vision: { fovDeg: 110, range: 18, alertFovDeg: 140, eyeHeight: 1.55, bodyPointDrop: 0.6, crouchRangeMultiplier: 0.7, alertReactionMultiplier: 0.6 },
    });
    expect(cfg.swatHearing).toEqual(DEFAULT_SWAT_HEARING);
  });

  it('同梱データを読み込める', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../../public/data/perception.json'), 'utf-8'));
    const cfg = validatePerception(raw);
    expect(cfg.swatHearing.investigateChance.footstep).toBeGreaterThan(0);
    expect(cfg.swatHearing.investigateChance.footstep).toBeLessThan(1);
  });
});

describe('仲間の容疑者の足音', () => {
  it('動いている仲間はプレイヤーと同じ歩幅で source: suspect の足音を出す', () => {
    const bus = createGameEventBus();
    const steps: { radius: number; source?: string }[] = [];
    bus.on('noise', (e) => {
      if (e.kind === 'footstep') steps.push({ radius: e.radius, source: e.source });
    });
    const ally = {
      id: 's1',
      alive: true,
      isRestrained: false,
      state: SuspectState.ALERT,
      body: { px: 0, pz: 0, footY: 0 },
    } as unknown as Accomplice;
    const director = new SuspectAllyDirector({
      suspects: () => [ally],
      player: { alive: false, yawRad: 0, position: { x: 0, y: 0, z: 0 } } as never,
      interaction: { register: () => () => {} } as unknown as Interaction,
      subtitle: { show: vi.fn() },
      bus,
      team: { hunters: [], onOfficerDown: () => () => {} },
      colliders: [],
      showGauge: vi.fn(),
      footstep: {
        speeds: { run: 2.95, quiet: 1.45 },
        footstep: { interval: { run: 0.48, quiet: 0.78 }, radius: { run: 12, quiet: 3 } },
      },
    });
    // 走り（3 m/s）で 2 秒: 歩幅 2.95*0.48≈1.42m → 4 歩
    for (let i = 0; i < 40; i++) {
      (ally.body as { px: number }).px += 3 * 0.05;
      director.update(0.05);
    }
    expect(steps.length).toBe(4);
    expect(steps.every((s) => s.radius === 12 && s.source === 'suspect')).toBe(true);
    // 止まると足音は出ない
    const n = steps.length;
    for (let i = 0; i < 20; i++) director.update(0.05);
    expect(steps.length).toBe(n);
    director.dispose();
  });
});
