import { afterEach, describe, expect, it } from 'vitest';
import type { EntityDef } from '../../src/core/types';
import { createSquadHarness, defaultAllies, makeSingleRoomMap, type SquadHarness } from './helpers/squadSimDriver';

/**
 * 偵察の有無で突入の結果が変わる（実際の SquadSystem で通す）。
 * - 未偵察の部屋で敵と鉢合わせた隊員は、構え直すまで初弾が遅れる（不意の接敵）
 * - 位置を偵察済みの敵には、敵対した瞬間に撃ち込む（予期した接敵）
 * - プレイヤーが目で見た敵（スライシングパイ）も偵察情報として隊に共有される
 */
const active: SquadHarness[] = [];
afterEach(() => {
  while (active.length > 0) active.pop()!.dispose();
});

const SUSPECT: EntityDef = { id: 'sus_corner', type: 'suspect', x: -3, z: 2.5, y: 0, yaw: 0, profile: 'hardcore_leader', hp: 100 };

function setup(playerPos = { x: 0, y: 0, z: 8.5 }) {
  const map = makeSingleRoomMap({ includeCover: false });
  const h = createSquadHarness({
    map,
    allies: defaultAllies(2, { x: 0, y: 0, z: 6.5 }),
    entities: [SUSPECT],
    playerPos,
  });
  active.push(h);
  return { h, door: h.doors.findById('door_south')! };
}

/** オープン&クリアで突入し、隊員が敵対した容疑者を捉えてから初弾を撃つまでの秒数（撃たなければ Infinity）。 */
function reactionAfterSighting(scouted: boolean): { reaction: number } {
  const { h, door } = setup();
  const s = h.entities.suspects.get(SUSPECT.id)!;
  if (scouted) {
    h.squad.intel.reportContact('room_main', {
      id: s.id,
      kind: 'suspect',
      armed: true,
      x: s.body.px,
      y: s.body.footY,
      z: s.body.pz,
      time: 0,
    });
  }
  const allyIds = new Set(h.squad.allies.map((a) => a.id));
  let t = 0;
  let sightedAt = -1;
  let allyShotAt = -1;
  h.bus.on('shotFired', ({ shooter }) => {
    if (allyShotAt >= 0 || !allyIds.has(shooter)) return;
    // 捉えたフレームのうちに撃った（即応）場合も数える
    if (sightedAt < 0 && h.squad.allies.some((a) => a.engageActive)) sightedAt = t;
    if (sightedAt >= 0) allyShotAt = t;
  });
  expect(h.issueOrder('clear', { door })).toBe(true);
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 14 && allyShotAt < 0; i++) {
    if (sightedAt < 0 && h.squad.allies.some((a) => a.engageActive)) sightedAt = t;
    h.step(dt, dt);
    t += dt;
  }
  return { reaction: allyShotAt < 0 ? Infinity : allyShotAt - sightedAt };
}

describe('偵察と突入（実機）', () => {
  it('未偵察の部屋では隊員の初弾が遅れ、偵察済みなら敵対した直後に撃つ', () => {
    const blind = reactionAfterSighting(false);
    const scouted = reactionAfterSighting(true);
    expect(Number.isFinite(scouted.reaction)).toBe(true);
    expect(scouted.reaction).toBeLessThan(0.15);
    expect(blind.reaction).toBeGreaterThan(scouted.reaction + 0.25);
  });

  it('プレイヤーが目視した容疑者は偵察情報に登録される（スライシングパイの結果を隊が共有）', () => {
    const { h } = setup({ x: 0, y: 0, z: 1 });
    h.player.aimAt({ x: SUSPECT.x, y: 1.3, z: SUSPECT.z });
    expect(h.squad.intel.knownContact(SUSPECT.id)).toBeNull();
    h.step(0.5);
    const c = h.squad.intel.knownContact(SUSPECT.id);
    expect(c).not.toBeNull();
    expect(Math.hypot(c!.x - SUSPECT.x, c!.z - SUSPECT.z)).toBeLessThan(1);
    expect(h.squad.intel.isScouted('room_main')).toBe(true);
  });
});
