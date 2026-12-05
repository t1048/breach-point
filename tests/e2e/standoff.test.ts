import { afterEach, describe, expect, it } from 'vitest';
import { SuspectState } from '../../src/core/events';
import type { EntityDef } from '../../src/core/types';
import { validateSiege } from '../../src/core/DataLoader';
import { Standoff, isIndoorPoint } from '../../src/rules/Standoff';
import { prepareSuspectMode } from '../../src/modes/suspect_mode/SuspectMode';
import { hasLineOfSight } from '../../src/weapons/Flashbang';
import { createSquadHarness, makeWindowedSiegeMap } from './helpers/squadSimDriver';
import { createSwatHarness } from './helpers/simDriver';
import { generateRealMap, type GeneratorName } from './helpers/headlessWorld';

/**
 * 籠城の膠着: 開始時に窓越しに相手が見えても撃ち合いにならない。
 * 窓付きの 8x8 の家（東壁 x=4 に窓）を使い、屋内の容疑者と屋外の SWAT が窓越しに見える配置にする。
 */

const harnesses: Array<{ dispose(): void }> = [];
afterEach(() => {
  while (harnesses.length > 0) harnesses.pop()!.dispose();
});
function track<T extends { dispose(): void }>(h: T): T {
  harnesses.push(h);
  return h;
}

const standoffCfg = validateSiege({}).standoff;
const HOT_STATES: string[] = [SuspectState.CONFRONTATION, SuspectState.HESITATE, SuspectState.ENGAGE];

function suspectAt(x: number, z: number): EntityDef {
  // yaw -90°: +X（東の窓の外）を向く
  return { id: 's1', type: 'suspect', x, z, y: 0, yaw: -90, profile: 'hardcore_leader', hp: 100 };
}

/** SWAT モード: 屋内の容疑者 (2.5, 0) と、窓の外のプレイヤー (7, 0) */
function swatModeSetup(withStandoff: boolean) {
  const map = makeWindowedSiegeMap();
  const h = track(
    createSquadHarness({
      map,
      allies: [],
      entities: [suspectAt(2.5, 0)],
      playerPos: { x: 7, y: 0, z: 0 },
      playerYawRad: Math.PI / 2, // 西（建物の方）を向く
    }),
  );
  const standoff = withStandoff ? new Standoff(standoffCfg, map.rooms, h.bus) : null;
  if (standoff) {
    h.entities.attachStandoff(standoff);
    track(standoff);
  }
  const s = h.entities.suspects.get('s1')!;
  return { h, s, standoff, map };
}

describe('籠城の膠着 — SWAT モード（窓越しの容疑者）', () => {
  it('前提: 窓越しに視線が通る配置である', () => {
    const { h } = swatModeSetup(false);
    expect(hasLineOfSight(h.colliders, { x: 2.5, y: 1.55, z: 0 }, { x: 7, y: 1.6, z: 0 })).toBe(true);
  });

  it('膠着なしでは、窓越しに見えた容疑者がそのまま交戦に移る（従来挙動）', () => {
    const { h, s } = swatModeSetup(false);
    h.step(4);
    expect(HOT_STATES.includes(s.state) || h.recorder.count('suspectFired') > 0).toBe(true);
  });

  it('膠着中は、窓越しに見えても撃たず、窓から身を引く', () => {
    const { h, s, standoff } = swatModeSetup(true);
    const x0 = s.body.px;
    h.step(6);
    expect(standoff!.holding).toBe(true);
    expect(HOT_STATES).not.toContain(s.state);
    expect(h.recorder.count('suspectFired')).toBe(0);
    expect(h.recorder.count('shotFired')).toBe(0);
    // 窓（+X）から遠ざかる方向へ下がっている
    expect(s.body.px).toBeLessThan(x0 - 0.5);
  });

  it('膠着中の窓越しの警告には応じない（交戦の応酬を始めない）', () => {
    const { h, s } = swatModeSetup(true);
    s.onWarned({ x: 7, y: 1.6, z: 0 }, 1);
    h.step(3);
    expect(HOT_STATES).not.toContain(s.state);
    expect(s.warned).toBe(false);
  });

  it('誰かが撃つと膠着が破れ、以後は従来どおり交戦する', () => {
    const { h, s, standoff } = swatModeSetup(true);
    let broken = 0;
    h.bus.on('standoffBroken', () => broken++);
    h.step(1);
    h.bus.emit('shotFired', { shooter: 'player', pos: { x: 7, y: 1.6, z: 0 } });
    h.bus.emit('shotFired', { shooter: 'player', pos: { x: 7, y: 1.6, z: 0 } });
    expect(standoff!.holding).toBe(false);
    expect(standoff!.brokenBy).toBe('gunfire');
    expect(broken).toBe(1);
    h.step(6);
    expect(
      HOT_STATES.includes(s.state) || s.state === SuspectState.SURRENDER || h.recorder.count('suspectFired') > 0,
    ).toBe(true);
  });

  it('SWAT が建物に踏み込むと膠着が破れる（屋外にいる間は破れない）', () => {
    const { standoff } = swatModeSetup(true);
    standoff!.checkEntry([{ x: 7, z: 0, footY: 0 }]);
    expect(standoff!.holding).toBe(true);
    standoff!.checkEntry([{ x: 7, z: 0, footY: 0 }, { x: 0, z: 3, footY: 0 }]);
    expect(standoff!.holding).toBe(false);
    expect(standoff!.brokenBy).toBe('entry');
  });

  it('屋内どうしの視線は膠着の対象外', () => {
    const { standoff } = swatModeSetup(true);
    expect(standoff!.holdsFire({ x: 2, y: 1.5, z: 0 }, { x: -2, y: 1.5, z: 0 })).toBe(false);
    expect(standoff!.holdsFire({ x: 2, y: 1.5, z: 0 }, { x: 7, y: 1.5, z: 0 })).toBe(true);
    expect(standoff!.holdsFire({ x: 7, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: 8 })).toBe(false);
  });
});

describe('籠城の膠着 — 容疑者モード（窓越しの敵 SWAT）', () => {
  function suspectModeSetup(withStandoff: boolean) {
    const map = makeWindowedSiegeMap();
    let standoff: Standoff | null = null;
    const h = track(
      createSwatHarness({
        map,
        spawns: [{ x: 7, y: 0, z: 0 }],
        count: 1,
        playerPos: { x: 2.5, y: 0, z: 0 },
        playerYawRad: -Math.PI / 2, // 東（窓の外の SWAT）へ銃を向ける
        startAssault: true,
        standoff: withStandoff ? () => standoff : undefined,
      }),
    );
    if (withStandoff) standoff = track(new Standoff(standoffCfg, map.rooms, h.bus));
    return { h, standoff: () => standoff };
  }

  it('膠着なしでは、窓越しに銃を向けた容疑者を SWAT が敵対視する（従来挙動）', () => {
    const { h } = suspectModeSetup(false);
    for (const hunter of h.team.hunters) hunter.body.faceToward(2.5, 0);
    h.step(3, 0.05);
    expect(h.team.playerHostile).toBe(true);
  });

  it('膠着中は、窓越しに銃を向けられても SWAT は撃たない', () => {
    const { h, standoff } = suspectModeSetup(true);
    for (const hunter of h.team.hunters) hunter.body.faceToward(2.5, 0);
    h.step(3, 0.05);
    expect(standoff()!.holding).toBe(true);
    expect(h.team.playerHostile).toBe(false);
    expect(h.recorder.count('shotFired')).toBe(0);
  });
});

describe('籠城の膠着 — 実際の生成マップ', () => {
  const generators: GeneratorName[] = ['house_compact', 'house', 'embassy', 'air_force_one', 'supermarket', 'cargo_ship', 'downtown'];

  // 膠着は「突入側は屋外から始まり、容疑者は屋内にいる」ことを前提に効く。
  // 開始位置が屋内なら開始直後に膠着が破れ、屋外の容疑者は窓越しの判定から外れてしまう。
  it.each(generators)('%s: SWAT 側の開始位置は屋外、容疑者は屋内', (g) => {
    for (let i = 1; i <= 8; i++) {
      const map = generateRealMap(g, i * 7919);
      const up = (p: { x: number; y?: number; z: number }) => ({ x: p.x, y: (p.y ?? 0) + 1, z: p.z });
      expect(isIndoorPoint(map.rooms, up(map.playerSpawn))).toBe(false);
      for (const a of map.allies ?? []) expect(isIndoorPoint(map.rooms, up(a))).toBe(false);
      for (const e of map.entities) {
        if (e.type === 'suspect') expect(isIndoorPoint(map.rooms, up(e))).toBe(true);
      }
      const setup = prepareSuspectMode(map);
      for (const w of setup.swatSpawns) expect(isIndoorPoint(setup.map.rooms, up(w))).toBe(false);
    }
  });
});
