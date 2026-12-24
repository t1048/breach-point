import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import { PlayerDoorWork } from '../../src/player/PlayerDoorWork';
import type { InteractProvider } from '../../src/player/Interaction';

const CHECK = { durationSec: 1.7, detectChance: 0.9, spotChance: 0.35 };
const TRAP = { disarmSec: 5, failChance: 0 } as never;

function setup(opts: { rigged?: boolean; rolls?: number[]; aimed?: () => unknown } = {}) {
  const el = () => ({ style: {} as Record<string, string>, append: vi.fn(), appendChild: vi.fn(), remove: vi.fn(), textContent: '' });
  (globalThis as { document?: unknown }).document = { createElement: vi.fn(el), body: { appendChild: vi.fn() } };
  const door = {
    id: 'd1', centerX: 0, centerZ: 0, sillY: 0, normalX: 0, normalZ: 1, angle: 0, targetAngle: 0, locked: false, peekAngle: 25,
    toggle: vi.fn(),
    command: vi.fn((deg: number) => {
      door.targetAngle = deg;
      door.angle = deg;
      return true;
    }),
    stepStage: vi.fn(),
    breachExplosive: vi.fn(() => true),
  };
  let provider!: InteractProvider<typeof door>;
  const state = { rigged: opts.rigged ?? true, discovered: false, disarming: false };
  const traps = {
    isRigged: () => state.rigged,
    isDiscovered: () => state.rigged && state.discovered,
    discover: vi.fn(() => (state.discovered = true)),
    beginDisarm: vi.fn(() => (state.disarming = true)),
    endDisarm: vi.fn(() => (state.disarming = false)),
    isDisarming: () => state.disarming,
    disarm: vi.fn(() => {
      state.rigged = false;
      state.disarming = false;
    }),
    detonate: vi.fn(() => {
      state.rigged = false;
      state.disarming = false;
    }),
    destroy: vi.fn(() => {
      state.rigged = false;
      state.disarming = false;
    }),
  };
  const subtitle = { show: vi.fn() };
  const keys = { c2: false, c2Pressed: false };
  const events: string[] = [];
  const rolls = [...(opts.rolls ?? [])];
  const entities = { applyC2Blast: vi.fn() };
  const work = new PlayerDoorWork({
    player: { alive: true, position: { x: 0, y: 0, z: 1.2 } } as never,
    input: {
      isPointerLocked: true,
      isDown: (a: string) => a === 'c2' && keys.c2,
      wasPressed: (a: string) => {
        if (a === 'c2' && keys.c2Pressed) {
          keys.c2Pressed = false;
          return true;
        }
        return false;
      },
    } as never,
    interaction: { register: (p: InteractProvider<typeof door>) => ((provider = p), () => undefined) } as never,
    doors: { aimed: opts.aimed ?? (() => door) } as never,
    traps: traps as never,
    entities: entities as never,
    bus: { emit: (n: string) => events.push(n) } as never,
    subtitle: subtitle as never,
    root: new GFX.Group(),
    check: CHECK,
    trap: TRAP,
    rand: () => rolls.shift() ?? 0.5,
  });
  const hold = (sec: number) => {
    provider.onPress?.(door);
    provider.onHold?.(door, 0.05, sec);
    provider.onRelease?.(door, sec);
  };
  return { work, door, traps, subtitle, keys, events, entities, provider: () => provider, hold };
}

describe('PlayerDoorWork（プレイヤー自身のドアチェック・罠解除・C2）', () => {
  let prevDoc: unknown;
  beforeEach(() => {
    prevDoc = (globalThis as { document?: unknown }).document;
  });
  afterEach(() => {
    (globalThis as { document?: unknown }).document = prevDoc;
  });

  it('F タップは通常の開閉、長押しは開閉しない', () => {
    const s = setup();
    s.hold(0.1);
    expect(s.door.toggle).toHaveBeenCalledTimes(1);
    s.hold(0.5);
    expect(s.door.toggle).toHaveBeenCalledTimes(1);
  });

  it('F 長押しのドアチェックは無い（罠は少し開けて目視 / オプティワンドで見つける）', () => {
    const s = setup();
    s.hold(0.25 + CHECK.durationSec + 0.01);
    expect(s.traps.discover).not.toHaveBeenCalled();
    expect(s.door.toggle).not.toHaveBeenCalled();
  });

  it('施錠ドアは F 長押し 1 回でそのままキーピック解錠できる（チェック不要）', () => {
    const s = setup({ rigged: false });
    s.door.locked = true;
    s.hold(0.25 + 3 + 0.01);
    expect(s.door.locked).toBe(false);
    expect(s.traps.discover).not.toHaveBeenCalled();
  });

  it('発見済みの罠は F 長押しで 100% 解除できる（failChance=0 なら rand=0 でも起爆しない）', () => {
    const ok = setup({ rolls: [0] });
    ok.traps.discover();
    ok.hold(0.25 + 5 + 0.01);
    expect(ok.traps.disarm).toHaveBeenCalledWith('d1');
    expect(ok.traps.detonate).not.toHaveBeenCalled();
  });

  it('施錠（補強）ドア＋発見済みの罠（反対側）: 魔法で解錠せず、先にキーピック解錠してから罠を解除する', () => {
    const s = setup({ rolls: [0] });
    s.door.locked = true;
    (s.door as { reinforced?: boolean; setReinforced?: (v: boolean) => void }).reinforced = true;
    (s.door as { setReinforced?: (v: boolean) => void }).setReinforced = vi.fn();
    s.traps.discover();
    // 1 回目の F 長押し: 補強ドアのキーピック（3 * 1.8 = 5.4s）。途中でドアは開かない
    s.hold(0.25 + 5.4 + 0.01);
    expect(s.door.locked).toBe(false);
    expect((s.door as { reinforced?: boolean }).reinforced).toBe(false);
    expect(s.door.angle).toBe(0);
    expect(s.traps.disarm).not.toHaveBeenCalled();
    // 2 回目の F 長押し: 解錠済みなので扉を 12° 開いてワイヤー切断
    s.hold(0.25 + 5 + 0.01);
    expect(s.door.angle).toBe(12);
    expect(s.traps.disarm).toHaveBeenCalledWith('d1');
  });

  it('罠の解除を途中で離しても何も起きない', () => {
    const s = setup();
    s.traps.discover();
    s.hold(0.25 + 2);
    expect(s.traps.disarm).not.toHaveBeenCalled();
    expect(s.traps.detonate).not.toHaveBeenCalled();
  });

  it('B で C2 を設置すると信管のあと起爆し、罠ごとドアを吹き飛ばす（個数無制限）', () => {
    const s = setup();
    for (let n = 0; n < 2; n++) {
      s.door.breachExplosive.mockClear();
      s.keys.c2 = true;
      s.keys.c2Pressed = true;
      for (let i = 0; i < 20; i++) s.work.update(0.05); // 設置 0.8s
      s.keys.c2 = false;
      for (let i = 0; i < 60; i++) s.work.update(0.05); // 信管 1.8s
      expect(s.door.breachExplosive).toHaveBeenCalledTimes(1);
      expect(s.traps.destroy).toHaveBeenCalledWith('d1');
      expect(s.entities.applyC2Blast).toHaveBeenCalledTimes(n + 1);
    }
    expect(s.events).toContain('c2Detonated');
    expect(s.events).toContain('c2Beep');
  });

  it('設置の途中で B を離すと中断される', () => {
    const s = setup();
    s.keys.c2 = true;
    s.keys.c2Pressed = true;
    for (let i = 0; i < 6; i++) s.work.update(0.05);
    s.keys.c2 = false;
    for (let i = 0; i < 100; i++) s.work.update(0.05);
    expect(s.door.breachExplosive).not.toHaveBeenCalled();
  });

  it('発見済みの罠があるドアは F 短押しで開かず、ホイールでも「少し開ける」より先へは開けない', () => {
    const s = setup();
    s.traps.discover();
    s.hold(0.1);
    expect(s.door.toggle).not.toHaveBeenCalled();
    expect(s.subtitle.show).toHaveBeenCalled();
    // 閉じている → 少し開けるのは可（ワイヤーの遊びの範囲）
    s.provider().onWheel?.(s.door, -1);
    expect(s.door.stepStage).toHaveBeenCalledTimes(1);
    // 少し開けた状態からさらに開けるのは不可
    s.door.angle = s.door.targetAngle = 25;
    s.provider().onWheel?.(s.door, -1);
    expect(s.door.stepStage).toHaveBeenCalledTimes(1);
  });

  it('少し開けて罠を見つけたドアも、そのまま F 長押しの解除対象になる', () => {
    const s = setup({ rolls: [0.9] });
    s.traps.discover();
    s.door.angle = s.door.targetAngle = 25;
    expect(s.provider().resolve()).toBe(s.door);
    s.hold(0.25 + 5 + 0.01);
    expect(s.traps.disarm).toHaveBeenCalledWith('d1');
  });

  it('解除中に扉が 12 度開いて aimed() が一瞬 null になっても近距離なら解除が継続する', () => {
    let aimResult: unknown = null;
    const s = setup({ rolls: [0.9], aimed: () => aimResult });
    aimResult = s.door;
    s.traps.discover();
    const p = s.provider();
    expect(p.resolve()).toBe(s.door);
    p.onPress?.(s.door);
    p.onHold?.(s.door, 0.05, 0.3); // SAFE_DISARM_PEEK_DEG (12°) まで開く
    expect(s.door.angle).toBe(12);
    aimResult = null; // 扉の隙間でレイが外れた想定
    expect(p.resolve()).toBe(s.door);
    p.onHold?.(s.door, 0.05, 0.25 + 5 + 0.01);
    expect(s.traps.disarm).toHaveBeenCalledWith('d1');
  });
});
