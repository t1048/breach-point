import { describe, expect, it } from 'vitest';
import { createGameEventBus } from '../../src/core/events';
import type { MapData } from '../../src/core/types';
import { ReplayRecorder, ReplayState, type ReplayPose } from '../../src/rules/ReplayRecorder';

const map = { rooms: [], floor: { width: 10, depth: 10 } } as unknown as MapData;
const pose = (id: string, side: ReplayPose['side'], x: number, over: Partial<ReplayPose> = {}): ReplayPose => ({
  id, side, label: id, x, y: 0, z: 0, yawRad: 0, state: ReplayState.Active, isPlayer: id === 'player', ...over,
});

function setup(initial: ReplayPose[]) {
  const bus = createGameEventBus();
  const world = { poses: initial };
  const rec = new ReplayRecorder(map, bus, () => world.poses);
  const run = (sec: number, each?: (t: number) => void): void => {
    for (let i = 0; i < Math.round(sec / 0.05); i++) {
      const t = i * 0.05;
      each?.(t);
      rec.update(0.05);
    }
  };
  return { bus, world, rec, run };
}

describe('ReplayRecorder', () => {
  it('間の時刻は補間し、向きは近い側へ回る', () => {
    const { world, rec, run } = setup([pose('player', 'swat', 0)]);
    run(2, (t) => (world.poses = [pose('player', 'swat', t, { yawRad: t < 1 ? 3.1 : -3.1 })]));
    rec.stop();
    const at = rec.poseAt(1.5, [])[0]!;
    expect(at.x).toBeCloseTo(1.5, 1);
    for (let t = 0.9; t < 1.3; t += 0.02) expect(Math.abs(rec.poseAt(t, [])[0]!.yawRad)).toBeGreaterThan(3);
  });

  it('途中から現れた人・いなくなった人は、その間だけ「いない」になる', () => {
    const { world, rec, run } = setup([pose('player', 'swat', 0)]);
    run(1);
    world.poses = [pose('player', 'swat', 0), pose('late', 'suspect', 5)];
    run(1);
    world.poses = [pose('player', 'swat', 0)];
    run(1);
    rec.stop();
    const state = (t: number): ReplayState => rec.poseAt(t, [])[1]!.state;
    expect([state(0.5), state(1.7), state(2.8)]).toEqual([ReplayState.Gone, ReplayState.Active, ReplayState.Gone]);
  });

  it('銃声と着弾は、どちらが先に届いても同じ 1 発になる', () => {
    const { bus, rec, run } = setup([pose('player', 'swat', 0), pose('s1', 'suspect', 5)]);
    run(0.5);
    const hit = { x: 5, y: 1, z: 0 };
    bus.emit('bulletImpact', { shooter: 'player', pos: hit, damage: 1 });
    bus.emit('shotFired', { shooter: 'player', pos: { x: 0, y: 1.5, z: 0 } });
    bus.emit('shotFired', { shooter: 's1', pos: { x: 5, y: 1.5, z: 0 } });
    bus.emit('entityHit', { shooter: 's1', targetId: 'player', damage: 1, pos: { x: 0, y: 1, z: 0 } });
    const shots = rec.events.filter((e) => e.kind === 'shot');
    expect(shots).toMatchObject([{ side: 'swat', to: hit }, { side: 'suspect', to: { x: 0 } }]);
  });

  it('隊員の発砲は銃声だけから、いちばん近い SWAT のものとして記録する', () => {
    const { bus, rec, run } = setup([pose('player', 'swat', 0), pose('ally', 'swat', 6), pose('s1', 'suspect', 6.5)]);
    run(0.3);
    bus.emit('noise', { pos: { x: 6.1, y: 1.4, z: 0 }, radius: 14, kind: 'gunshot', source: 'ally' });
    bus.emit('entityHit', { shooter: 'ally', targetId: 's1', damage: 1, pos: { x: 9, y: 1, z: 0 } });
    expect(rec.events).toMatchObject([{ kind: 'shot', side: 'swat', to: { x: 9 } }]);
  });

  it('倒れた・投降した・拘束したを出来事として残し、終了後は何も足さない', () => {
    const { bus, world, rec, run } = setup([pose('player', 'swat', 0), pose('s1', 'suspect', 3), pose('s2', 'suspect', 4)]);
    run(0.5);
    world.poses = [pose('player', 'swat', 0), pose('s1', 'suspect', 3, { state: ReplayState.Yielded }), pose('s2', 'suspect', 4)];
    run(0.5);
    world.poses = [pose('player', 'swat', 0), pose('s1', 'suspect', 3, { state: ReplayState.Secured }), pose('s2', 'suspect', 4, { state: ReplayState.Down })];
    rec.stop(); // 決着と同時の変化も最後の記録に入る
    expect(rec.events.map((e) => e.kind)).toEqual(['yield', 'secured', 'down']);
    bus.emit('shotFired', { shooter: 'player', pos: { x: 0, y: 1, z: 0 } });
    rec.update(5);
    expect(rec.events).toHaveLength(3);
    expect(rec.durationSec).toBeCloseTo(1, 1);
  });
});
