import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapData } from '../../src/core/types';
import type { StairMark } from '../../src/world/Walk';
import { stairExitFloorY, stairTravelDir } from '../../src/modes/swat_mode/squad/squadStairs';
import { blockedAt } from '../../src/ai/shared/SquadRoute';
import { createSquadHarness, generateRealMap, type SquadHarness } from './helpers/squadSimDriver';

/**
 * 階段クリア（他エリアのオープン&クリアと同じく、階段を見て指示する）。
 * 実際に生成した 2 階建ての家で、階段口スタック → 縦列で昇降 → 出口確保まで通す。
 */
const active: SquadHarness[] = [];
afterEach(() => {
  while (active.length > 0) active.pop()!.dispose();
  vi.restoreAllMocks();
});

/** 1F→2F の階段がある家のシードを探す */
function findHouseWithStair(): { map: MapData; stair: StairMark } {
  for (let seed = 1; seed < 80; seed++) {
    const map = generateRealMap('house', seed);
    const probe = createSquadHarness({ map, allies: [], entities: [] });
    const stair = probe.world.stairs.find((s) => Math.abs(s.baseY) < 0.1 && s.topY > 2);
    probe.dispose();
    if (stair) return { map, stair };
  }
  throw new Error('no two-story house with a stair found');
}

function setup(allyCount = 3) {
  const { map, stair } = findHouseWithStair();
  // 階段の手前の踊り場に隊員とプレイヤーを置き、階段の中ほどを見る。階段室の寸法は実寸（幅 1m 前後・踊り場 2m 前後）なので、
  // 段の手前の中心線 → 横の通路側の順に、壁にめり込まない位置を選ぶ
  const dx = stair.highX - stair.lowX;
  const dz = stair.highZ - stair.lowZ;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const probe = createSquadHarness({ map, allies: [], entities: [] });
  const spots: { x: number; z: number }[] = [];
  // 先頭はプレイヤー（段の正面・中心線の後方から階段を見る）、残りを隊員に割り当てる
  for (const [back, sides] of [[1.6, [0]], [0.9, [0, 0.7, -0.7, 1.4, -1.4]], [1.6, [0.7, -0.7, 1.4, -1.4]]] as const) {
    for (const side of sides) {
      const x = stair.approachLow.x - ux * back - uz * side;
      const z = stair.approachLow.z - uz * back + ux * side;
      if (blockedAt(probe.colliders, x, z, 0.35, 0)) continue;
      if (!map.rooms.some((r) => !r.outdoor && Math.abs((r.floorY ?? 0)) < 0.5
        && x >= r.x - r.width / 2 + 0.25 && x <= r.x + r.width / 2 - 0.25
        && z >= r.z - r.depth / 2 + 0.25 && z <= r.z + r.depth / 2 - 0.25)) continue;
      if (spots.some((p) => Math.hypot(p.x - x, p.z - z) < 0.65)) continue;
      spots.push({ x, z });
    }
  }
  probe.dispose();
  if (spots.length < allyCount + 1) throw new Error(`階段の手前に ${allyCount + 1} 人分の立ち位置がありません`);
  const allies = Array.from({ length: allyCount }, (_, i) => ({
    id: `ally_${i + 1}`,
    name: ['Miller', 'Vance', 'Cole', 'Reeves'][i]!,
    x: spots[i + 1]!.x,
    y: 0,
    z: spots[i + 1]!.z,
    yaw: 0,
  }));
  const pp = spots[0]!;
  const h = createSquadHarness({
    map,
    allies,
    entities: [],
    playerPos: { x: pp.x, y: 0, z: pp.z },
  });
  active.push(h);
  const stairOnWorld = h.world.stairs.find((s) => s.id === stair.id)!;
  const aimAtStair = (): void => {
    h.doors.setAimedDoor(null);
    h.player.aimAt({
      x: (stairOnWorld.lowX + stairOnWorld.highX) / 2,
      y: (stairOnWorld.baseY + stairOnWorld.topY) / 2 + 0.45,
      z: (stairOnWorld.lowZ + stairOnWorld.highZ) / 2,
    });
  };
  return { h, stair: stairOnWorld, aimAtStair };
}

describe('階段クリア（実機）', () => {
  it('階段を見ると照準対象が階段（上り）になり、メニューに階段クリアが出る', () => {
    const { h, stair, aimAtStair } = setup();
    aimAtStair();
    const ctx = h.squad.menu.resolveContext('gold');
    expect(ctx.stairTarget?.stair.id).toBe(stair.id);
    expect(ctx.stairTarget?.up).toBe(true);
  });

  it('階段クリア: 階段口でスタック → 縦列で上り → 上階の階段口を全員で確保（報告あり）', () => {
    const { h, stair, aimAtStair } = setup();
    aimAtStair();
    const ctx = h.squad.menu.resolveContext('gold');
    const radios: string[] = [];
    h.bus.on('allyRadio', (e) => radios.push(e.text));
    h.squad.executeOrder('stairClear', ctx);
    for (const a of h.squad.allies) {
      expect(a.order).toBe('stairClear');
      expect(a.phase).toBe('stair_stack');
    }

    // 昇降中は、先に出た隊員から間隔を空けて発進する（同時に段へ殺到しない）
    let sawFile = false;
    for (let i = 0; i < 400; i++) {
      h.step(0.1);
      const climbing = h.squad.allies.filter((a) => a.phase === 'stair_climb');
      const started = climbing.filter((a) => a.stairStartT >= 0).length;
      if (climbing.length >= 2 && started >= 1 && started < climbing.length) sawFile = true;
      if (h.squad.allies.every((a) => a.phase === 'stair_secure')) break;
    }
    expect(sawFile).toBe(true);
    const topY = stairExitFloorY(stair, true);
    for (const a of h.squad.allies) {
      expect(a.phase).toBe('stair_secure');
      expect(Math.abs(a.body.footY - topY)).toBeLessThan(0.4);
    }
    // 確保位置は重ならない（扇状に展開）
    const ps = h.squad.allies.map((a) => a.body);
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        expect(Math.hypot(ps[i]!.px - ps[j]!.px, ps[i]!.pz - ps[j]!.pz)).toBeGreaterThan(0.35);
      }
    }
    h.step(3); // 無線は間隔を空けて流れる
    expect(radios.some((r) => /階段上クリア|上の階口クリア/.test(r)), radios.join(' / ')).toBe(true);
  });

  it('フラッシュ＆階段クリア: 閃光弾を 1 発使い、炸裂してから上る', () => {
    const { h, aimAtStair } = setup(2);
    aimAtStair();
    const ctx = h.squad.menu.resolveContext('gold');
    const before = h.squad.getGear().flash;
    let detonatedAt = -1;
    let t = 0;
    h.bus.on('flashDetonated', () => {
      if (detonatedAt < 0) detonatedAt = t;
    });
    h.squad.executeOrder('stairFlashClear', ctx);
    let firstStartAt = -1;
    for (let i = 0; i < 400; i++) {
      h.step(0.1);
      t += 0.1;
      if (firstStartAt < 0 && h.squad.allies.some((a) => a.stairStartT >= 0)) firstStartAt = t;
      if (h.squad.allies.every((a) => a.phase === 'stair_secure')) break;
    }
    expect(h.squad.getGear().flash).toBe(before - 1);
    expect(detonatedAt).toBeGreaterThan(0);
    expect(firstStartAt).toBeGreaterThanOrEqual(detonatedAt);
    for (const a of h.squad.allies) expect(a.phase).toBe('stair_secure');
  });

  it('スタックのみ: 階段口で待機し、上らない', () => {
    const { h, stair, aimAtStair } = setup(2);
    aimAtStair();
    const ctx = h.squad.menu.resolveContext('gold');
    h.squad.executeOrder('stack', ctx);
    h.step(12);
    for (const a of h.squad.allies) {
      expect(a.phase).toBe('stair_stack');
      expect(Math.abs(a.body.footY - stair.baseY)).toBeLessThan(0.3);
    }
  });

  it('上階から見下ろすと照準対象は階段（下り）になる', () => {
    const { h, stair } = setup(1);
    const dx = stair.highX - stair.lowX;
    const dz = stair.highZ - stair.lowZ;
    const len = Math.hypot(dx, dz);
    h.player.position.set(stair.approachHigh.x + (dx / len) * 1.2, stair.topY, stair.approachHigh.z + (dz / len) * 1.2);
    h.player.aimAt({
      x: (stair.lowX + stair.highX) / 2,
      y: (stair.baseY + stair.topY) / 2 + 0.45,
      z: (stair.lowZ + stair.highZ) / 2,
    });
    const ctx = h.squad.menu.resolveContext('gold');
    expect(ctx.stairTarget?.stair.id).toBe(stair.id);
    expect(ctx.stairTarget?.up).toBe(false);
  });

  it('容疑者: 下の階の物音を聞くと、上階の階段口（上り切った所）へ照準を置いて待ち伏せる', () => {
    const { map, stair } = findHouseWithStair();
    const room = map.rooms.find(
      (r) =>
        !r.outdoor &&
        Math.abs((r.floorY ?? 0) - stair.topY) < 0.75 &&
        Math.abs(stair.approachHigh.x - r.x) <= r.width / 2 &&
        Math.abs(stair.approachHigh.z - r.z) <= r.depth / 2,
    );
    expect(room).toBeTruthy();
    const probe = createSquadHarness({ map, allies: [], entities: [] });
    // 上階の階段口から 2〜4m 離れた立てる位置
    let spot: { x: number; z: number } | null = null;
    for (let r = 2.5; r <= 4.5 && !spot; r += 0.5) {
      for (let k = 0; k < 16 && !spot; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = stair.approachHigh.x + Math.cos(a) * r;
        const z = stair.approachHigh.z + Math.sin(a) * r;
        if (Math.abs(x - room!.x) > room!.width / 2 - 0.4 || Math.abs(z - room!.z) > room!.depth / 2 - 0.4) continue;
        if (!blockedAt(probe.colliders, x, z, 0.35, stair.topY)) spot = { x, z };
      }
    }
    probe.dispose();
    expect(spot).toBeTruthy();
    const h = createSquadHarness({
      map,
      allies: [],
      entities: [{ id: 'sus_top', type: 'suspect', x: spot!.x, z: spot!.z, y: stair.topY, yaw: 0, profile: 'hardcore_leader', hp: 100 }],
      playerPos: { x: stair.approachLow.x, y: 0, z: stair.approachLow.z },
    });
    active.push(h);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const sus = h.entities.suspects.get('sus_top')!;
    sus.onHeardNoise({ x: stair.approachLow.x, y: 0, z: stair.approachLow.z }, 'footstep', 'player');
    const target = sus.ambushTarget;
    expect(target?.doorwayId).toBe(`stair:${stair.id}:top`);
    expect(Math.abs(target!.aim.y - (stair.topY + 1.1))).toBeLessThan(0.05);
  });

  it('3人分隊の階段クリア: 最後尾は背後を警戒し、先頭はクレストで腰を落として左右をスキャンする', () => {
    const { h, stair, aimAtStair } = setup(3);
    aimAtStair();
    const ctx = h.squad.menu.resolveContext('gold');
    h.squad.executeOrder('stairClear', ctx);
    const dir = stairTravelDir(stair, true);
    let sawRearWatch = false;
    let sawLeadCrestCrouch = false;
    let leadYawMin = Infinity;
    let leadYawMax = -Infinity;

    for (let i = 0; i < 400; i++) {
      h.step(0.1);
      const lead = h.squad.allies.find((a) => a.roleIndex === 0)!;
      const rear = h.squad.allies.find((a) => a.roleIndex === 2)!;
      if (lead.phase === 'stair_climb' && lead.stairStartT >= 0) {
        if (lead.body.height < 1.3) sawLeadCrestCrouch = true;
        leadYawMin = Math.min(leadYawMin, lead.body.yawRad);
        leadYawMax = Math.max(leadYawMax, lead.body.yawRad);
      }
      if (rear.phase === 'stair_climb' && rear.stairStartT >= 0) {
        const fx = -Math.sin(rear.body.yawRad);
        const fz = -Math.cos(rear.body.yawRad);
        if (fx * dir.x + fz * dir.z < -0.5) sawRearWatch = true;
      }
      if (h.squad.allies.every((a) => a.phase === 'stair_secure')) break;
    }

    expect(sawRearWatch).toBe(true);
    expect(sawLeadCrestCrouch).toBe(true);
    expect(leadYawMax - leadYawMin).toBeGreaterThan(0.25);
    for (const a of h.squad.allies) expect(a.phase).toBe('stair_secure');
  });

  it('下り方向の階段クリア: 上階から縦列で降り、下階の階段口を全員で確保（報告あり）', () => {
    const { map, stair } = findHouseWithStair();
    const dx = stair.highX - stair.lowX;
    const dz = stair.highZ - stair.lowZ;
    const len = Math.hypot(dx, dz);
    const ux = dx / len;
    const uz = dz / len;
    const probe = createSquadHarness({ map, allies: [], entities: [] });
    const spots: { x: number; z: number }[] = [];
    for (const [fwd, sides] of [[1.4, [0]], [0.8, [0, 0.65, -0.65, 1.3, -1.3]], [1.4, [0.65, -0.65]]] as const) {
      for (const side of sides) {
        const x = stair.approachHigh.x + ux * fwd - uz * side;
        const z = stair.approachHigh.z + uz * fwd + ux * side;
        if (blockedAt(probe.colliders, x, z, 0.35, stair.topY)) continue;
        if (spots.some((p) => Math.hypot(p.x - x, p.z - z) < 0.65)) continue;
        spots.push({ x, z });
      }
    }
    probe.dispose();
    expect(spots.length).toBeGreaterThanOrEqual(3);

    const pp = spots[0]!;
    const h = createSquadHarness({
      map,
      allies: [1, 2].map((i) => ({
        id: `ally_${i}`,
        name: ['Miller', 'Vance'][i - 1]!,
        x: spots[i]!.x,
        y: stair.topY,
        z: spots[i]!.z,
        yaw: 0,
      })),
      entities: [],
      playerPos: { x: pp.x, y: stair.topY, z: pp.z },
    });
    active.push(h);
    const stairOnWorld = h.world.stairs.find((s) => s.id === stair.id)!;
    h.doors.setAimedDoor(null);
    h.player.aimAt({
      x: (stairOnWorld.lowX + stairOnWorld.highX) / 2,
      y: (stairOnWorld.baseY + stairOnWorld.topY) / 2 + 0.45,
      z: (stairOnWorld.lowZ + stairOnWorld.highZ) / 2,
    });
    const ctx = h.squad.menu.resolveContext('gold');
    expect(ctx.stairTarget?.up).toBe(false);
    const radios: string[] = [];
    h.bus.on('allyRadio', (e) => radios.push(e.text));

    h.squad.executeOrder('stairClear', ctx);
    for (let i = 0; i < 400; i++) {
      h.step(0.1);
      if (h.squad.allies.every((a) => a.phase === 'stair_secure')) break;
    }

    const baseY = stairExitFloorY(stairOnWorld, false);
    for (const a of h.squad.allies) {
      expect(a.phase).toBe('stair_secure');
      expect(Math.abs(a.body.footY - baseY)).toBeLessThan(0.4);
    }
    h.step(3);
    expect(radios.some((r) => /階段下クリア|下の階口クリア/.test(r)), radios.join(' / ')).toBe(true);
  });

  it('3層1Fの中仕切り壁あり・扉付き階段室でもスタックが壁外に出ず、フラッシュ跳ね返り自爆なく上り切る', () => {
    let found: { map: MapData; stair: StairMark } | null = null;
    for (let seed = 1; seed < 120; seed++) {
      const map = generateRealMap('embassy', seed);
      const probe = createSquadHarness({ map, allies: [], entities: [] });
      const hasDown = probe.world.stairs.some((s) => s.id === 'core0_B1_1F');
      const upStair = probe.world.stairs.find((s) => s.id === 'core0_1F_2F');
      probe.dispose();
      if (hasDown && upStair) {
        found = { map, stair: upStair };
        break;
      }
    }
    expect(found).toBeTruthy();
    const { map, stair } = found!;
    const dx = stair.highX - stair.lowX;
    const dz = stair.highZ - stair.lowZ;
    const len = Math.hypot(dx, dz);
    const ux = dx / len;
    const uz = dz / len;
    const probe = createSquadHarness({ map, allies: [], entities: [] });
    const spots: { x: number; z: number }[] = [];
    for (const [back, sides] of [[1.4, [0]], [0.8, [0, 0.65, -0.65, 1.3, -1.3]], [1.5, [0.65, -0.65]]] as const) {
      for (const side of sides) {
        const x = stair.approachLow.x - ux * back - uz * side;
        const z = stair.approachLow.z - uz * back + ux * side;
        if (blockedAt(probe.colliders, x, z, 0.35, 0)) continue;
        if (spots.some((p) => Math.hypot(p.x - x, p.z - z) < 0.65)) continue;
        spots.push({ x, z });
      }
    }
    probe.dispose();
    expect(spots.length).toBeGreaterThanOrEqual(3);

    const pp = spots[0]!;
    const h = createSquadHarness({
      map,
      allies: [1, 2].map((i) => ({
        id: `ally_${i}`,
        name: ['Miller', 'Vance'][i - 1]!,
        x: spots[i]!.x,
        y: 0,
        z: spots[i]!.z,
        yaw: 0,
      })),
      entities: [],
      playerPos: { x: pp.x, y: 0, z: pp.z },
    });
    active.push(h);
    const stairOnWorld = h.world.stairs.find((s) => s.id === stair.id)!;
    h.doors.setAimedDoor(null);
    h.player.aimAt({
      x: (stairOnWorld.lowX + stairOnWorld.highX) / 2,
      y: (stairOnWorld.baseY + stairOnWorld.topY) / 2 + 0.45,
      z: (stairOnWorld.lowZ + stairOnWorld.highZ) / 2,
    });
    const ctx = h.squad.menu.resolveContext('gold');
    const detonations: { x: number; y: number; z: number }[] = [];
    h.bus.on('flashDetonated', (e) => detonations.push(e.pos));

    h.squad.executeOrder('stairFlashClear', ctx);
    for (let i = 0; i < 450; i++) {
      h.step(0.1);
      if (h.squad.allies.every((a) => a.phase === 'stair_secure')) break;
    }

    for (const a of h.squad.allies) {
      expect(a.phase).toBe('stair_secure');
      expect(Math.abs(a.body.footY - stairOnWorld.topY)).toBeLessThan(0.4);
    }
    // 投擲が行われた場合も、1F 進入点の手前（味方の目の前）で炸裂していないこと
    for (const pos of detonations) {
      const distFromEntry = Math.hypot(pos.x - stairOnWorld.approachLow.x, pos.z - stairOnWorld.approachLow.z);
      expect(pos.y > 0.5 || distFromEntry > 1.2).toBe(true);
    }
  });
});
