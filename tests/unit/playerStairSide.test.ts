import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validatePlayerConfig } from '../../src/core/DataLoader';
import { createGameEventBus } from '../../src/core/events';
import type { InputManager } from '../../src/core/InputManager';
import type { MapData } from '../../src/core/types';
import { PlayerController } from '../../src/player/PlayerController';
import { registerGroundPolicy } from '../../src/world/Walk';
import type { Collider } from '../../src/world/WorldBuilder';

const dataDir = path.resolve(__dirname, '../../public/data');
const playerCfg = validatePlayerConfig(JSON.parse(fs.readFileSync(path.join(dataDir, 'player.json'), 'utf-8')));

const STEPS = 17;
const RISE = 0.18;
const RUN = 0.31;
/** 階段の幅方向（z）の範囲。段は +x へ上る（x=0 が最下段の手前）。 */
const STAIR_Z0 = -0.9;
const STAIR_Z1 = 0.9;
const TOP = STEPS * RISE;

const box = (kind: Collider['kind'], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Collider => ({
  kind,
  aabb: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
});

/**
 * 地下へ下りた先の階段室: 下階の床、+x へ上る階段、階段の脇の通路の上を覆う上階の床スラブ（天井）。
 * 階段の最上段の先（x > 段の全長）の下階に、反対方向のドアがある想定。
 */
function stairRoom(): Collider[] {
  const cs: Collider[] = [box('floor', -4, -0.2, -4, 10, 0, 4)];
  for (let i = 0; i < STEPS; i++) cs.push(box('stair', i * RUN, 0, STAIR_Z0, (i + 1) * RUN, RISE * (i + 1), STAIR_Z1));
  // 階段の脇（z < STAIR_Z0）の上を覆う上階スラブ。吹き抜けは階段の上だけ
  cs.push(box('floor', -4, TOP - 0.22, -4, 10, TOP, STAIR_Z0));
  // 上階の踊り場（最上段の先）
  cs.push(box('floor', STEPS * RUN, TOP - 0.22, STAIR_Z0, 10, TOP, 4));
  registerGroundPolicy(cs, false);
  return cs;
}

function makePlayer(colliders: Collider[], x: number, y: number, z: number) {
  const held = new Set<string>();
  const input = {
    consumeMouseDelta: () => ({ x: 0, y: 0 }),
    isDown: (a: string) => held.has(a),
    wasPressed: () => false,
  } as unknown as InputManager;
  const map = { playerSpawn: { x, y, z, yaw: 0 } } as unknown as MapData;
  const p = new PlayerController(new THREE.PerspectiveCamera(), input, colliders, playerCfg, createGameEventBus(), map);
  const walkTo = (tx: number, tz: number, maxSec = 10): boolean => {
    for (let t = 0; t < maxSec; t += 1 / 60) {
      const dx = tx - p.position.x;
      const dz = tz - p.position.z;
      if (Math.hypot(dx, dz) < 0.1) break;
      (p as unknown as { yaw: number }).yaw = Math.atan2(-dx, -dz);
      held.add('moveForward');
      p.update(1 / 60);
    }
    held.clear();
    return Math.hypot(tx - p.position.x, tz - p.position.z) < 0.1;
  };
  return { p, walkTo };
}

describe('階段の脇を歩く（プレイヤー）', () => {
  it('階段を下りた先から、体が段の横の縁に掛かったまま反対方向へ歩いても段へ吸い上げられない', () => {
    const cs = stairRoom();
    // 体の円（半径 0.3）が段の縁に 2cm 掛かる位置
    const z = STAIR_Z0 - playerCfg.radius + 0.02;
    const { p, walkTo } = makePlayer(cs, -0.6, 0, z);
    let maxY = 0;
    const target = STEPS * RUN + 1.0;
    for (let i = 0; i < 40 && Math.abs(p.position.x - target) > 0.1; i++) {
      walkTo(target, z, 0.25);
      maxY = Math.max(maxY, p.position.y);
    }
    expect(Math.abs(p.position.x - target)).toBeLessThan(0.15);
    expect(maxY).toBeLessThan(0.01);
  });

  it('階段の正面からはこれまでどおり上り下りできる', () => {
    const cs = stairRoom();
    const { p, walkTo } = makePlayer(cs, -0.6, 0, 0);
    expect(walkTo(STEPS * RUN + 0.5, 0)).toBe(true);
    expect(p.position.y).toBeCloseTo(TOP, 2);
    expect(walkTo(-0.6, 0)).toBe(true);
    for (let i = 0; i < 30; i++) p.update(1 / 60); // 着地まで
    expect(p.position.y).toBeCloseTo(0, 2);
  });

  it('段の横から体の中心寄りに踏み込めば、低い段には乗れる', () => {
    const cs = stairRoom();
    // 最下段の横（x は最下段の中ほど）から階段の中心へ向かう
    const { p, walkTo } = makePlayer(cs, RUN * 0.5, 0, STAIR_Z0 - 0.6);
    expect(walkTo(RUN * 0.5, 0)).toBe(true);
    expect(p.position.y).toBeGreaterThan(RISE - 0.01);
  });
});
