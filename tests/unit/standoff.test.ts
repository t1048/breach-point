import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateSiege } from '../../src/core/DataLoader';
import { createGameEventBus } from '../../src/core/events';
import type { RoomDef } from '../../src/core/types';
import { Standoff, isIndoorPoint } from '../../src/rules/Standoff';

const rooms: RoomDef[] = [
  { id: 'hall', name: 'hall', x: 0, z: 0, width: 8, depth: 8, floorY: 0 },
  { id: 'up', name: 'up', x: 0, z: 0, width: 4, depth: 4, floorY: 3.2 },
  { id: 'yard', name: 'yard', x: 0, z: 10, width: 12, depth: 8, floorY: 0, outdoor: true },
];

describe('siege.json standoff', () => {
  it('同梱データと既定値を読み込める', () => {
    const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data/siege.json'), 'utf-8'));
    expect(validateSiege(raw).standoff.enabled).toBe(true);
    expect(validateSiege({}).standoff).toEqual({ enabled: true, shyRetreatM: 2.5, shyHoldSec: 6 });
  });

  it('不正な値は拒否する', () => {
    expect(() => validateSiege({ standoff: { enabled: 'yes' } })).toThrow();
    expect(() => validateSiege({ standoff: { shyRetreatM: -1 } })).toThrow();
    expect(validateSiege({ standoff: { enabled: false } }).standoff.enabled).toBe(false);
  });
});

describe('Standoff', () => {
  it('屋内判定: 屋外区画・部屋の外・別の階を区別する', () => {
    expect(isIndoorPoint(rooms, { x: 1, y: 1.5, z: 1 })).toBe(true);
    expect(isIndoorPoint(rooms, { x: 0, y: 1.5, z: 10 })).toBe(false); // 前庭
    expect(isIndoorPoint(rooms, { x: 20, y: 1.5, z: 0 })).toBe(false); // どの部屋の外
    expect(isIndoorPoint(rooms, { x: 3, y: 4.7, z: 3 })).toBe(false); // 2 階の床の外側（1 階の部屋の上空）
    expect(isIndoorPoint(rooms, { x: 1, y: 4.7, z: 1 })).toBe(true); // 2 階
  });

  it('爆発物・閃光弾・催涙ガスで破れ、破れた後は何も止めない', () => {
    for (const ev of ['doorBreached', 'flashDetonated', 'gasDetonated', 'c2Detonated', 'doorTrapDetonated'] as const) {
      const bus = createGameEventBus();
      const so = new Standoff(validateSiege({}).standoff, rooms, bus);
      expect(so.holdsFire({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: 10 })).toBe(true);
      // ペイロードは購読側で使わない
      bus.emit(ev, {} as never);
      expect(so.holding).toBe(false);
      expect(so.holdsFire({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: 10 })).toBe(false);
      so.dispose();
    }
  });

  it('enabled=false なら最初から膠着なし', () => {
    const so = new Standoff({ enabled: false, shyRetreatM: 2.5, shyHoldSec: 6 }, rooms, createGameEventBus());
    expect(so.holding).toBe(false);
    expect(so.holdsFire({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: 10 })).toBe(false);
  });
});
