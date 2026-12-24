import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import { validateWeapons } from '../../src/core/DataLoader';
import { createGameEventBus } from '../../src/core/events';
import type { InputManager } from '../../src/core/InputManager';
import type { PlayerController } from '../../src/player/PlayerController';
import { WeaponSystem } from '../../src/weapons/WeaponSystem';
import { suspectWeapons, swatWeapons } from '../../src/modes/suspect_mode/SuspectMode';

const defs = validateWeapons(JSON.parse(readFileSync(resolve(__dirname, '../../public/data/weapons.json'), 'utf8')));
const byId = (id: string) => defs.find((w) => w.id === id)!;

function makePlayer() {
  const position = new GFX.Vector3();
  return {
    position,
    alive: true,
    isMoving: false,
    yawRad: 0,
    pitchRad: 0,
    speedMultiplier: 1,
    getEyePosition: (out = new GFX.Vector3()) => out.set(position.x, 1.6, position.z),
    addViewKick: vi.fn(),
  };
}

function makeInput() {
  const pressed = new Set<string>();
  return {
    pressed,
    wasPressed: (a: string) => pressed.has(a),
    isMouseDown: () => false,
    isPointerLocked: false,
    isOrderMenuOpen: false,
  };
}

describe('sidearm (handgun)', () => {
  it('both modes have a slot-2 secondary pistol; the SWAT one uses the C.A.R. stance', () => {
    const swat = byId('pistol');
    const suspect = byId('suspect_pistol');
    expect(swat.category).toBe('secondary');
    expect(swat.slot).toBe(2);
    expect(swat.faction).toBe('swat');
    expect(swat.stance).toBe('car');
    expect(suspect.category).toBe('secondary');
    expect(suspect.slot).toBe(2);
    expect(suspect.faction).toBe('suspect');
    expect(suspect.stance).toBeUndefined();
  });

  it('moves about 5% faster than the SMG and faster than every primary', () => {
    const smg = byId('smg').moveSpeedMul!;
    for (const id of ['pistol', 'suspect_pistol']) {
      const mul = byId(id).moveSpeedMul!;
      expect(mul / smg).toBeGreaterThan(1.04);
      expect(mul / smg).toBeLessThan(1.06);
      for (const p of defs.filter((w) => w.category === 'primary')) expect(mul).toBeGreaterThan(p.moveSpeedMul ?? 1);
    }
  });

  it('key 2 swaps to the pistol (applying its speed) and key 1 goes back to the primary', () => {
    for (const [list, primary, side] of [
      [swatWeapons(defs, 'rifle'), 'rifle', 'pistol'],
      [suspectWeapons(defs, undefined, 'suspect_smg'), 'suspect_smg', 'suspect_pistol'],
    ] as const) {
      const player = makePlayer();
      const input = makeInput();
      const ws = new WeaponSystem(
        player as unknown as PlayerController,
        input as unknown as InputManager,
        [],
        list,
        createGameEventBus(),
        primary,
      );
      expect(ws.weapon.id).toBe(primary);
      input.pressed.add('slot2');
      ws.update(0.016);
      input.pressed.clear();
      expect(ws.weapon.id).toBe(side);
      expect(player.speedMultiplier).toBeCloseTo(byId(side).moveSpeedMul!, 5);
      input.pressed.add('slot1');
      ws.update(0.016);
      expect(ws.weapon.id).toBe(primary);
      ws.dispose();
    }
  });
});
