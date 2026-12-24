import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import { checkResultLine } from '../../src/modes/swat_mode/SwatSquadRadio';
import { ScoutIntel } from '../../src/modes/swat_mode/ScoutIntel';
import { executeOrder, resetUnitForOrder } from '../../src/modes/swat_mode/squad/squadOrders';
import { doorCheckMethod, rollTrapSpot, startCheck, tickCheck, tickDisarm } from '../../src/modes/swat_mode/squad/squadScout';
import type { AllyUnit, SquadContext } from '../../src/modes/swat_mode/squad/squadTypes';
import { validateSquad } from '../../src/core/DataLoader';
import { createGameEventBus } from '../../src/core/events';
import type { OrderContext } from '../../src/ui/CommandMenu';
import type { Door, DoorSystem } from '../../src/world/Door';
import { DoorTrapSystem, SAFE_DISARM_PEEK_DEG } from '../../src/world/DoorTraps';

const cfg = validateSquad(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data/squad.json'), 'utf-8')));

function mockDoor(over: Record<string, unknown> = {}): Door {
  return {
    id: 'd1',
    centerX: 0,
    centerZ: -2,
    sillY: 0,
    width: 1,
    normalX: 0,
    normalZ: 1,
    axisX: 1,
    axisZ: 0,
    angle: 0,
    targetAngle: 0,
    maxAngle: 90,
    locked: false,
    command: () => true,
    ...over,
  } as unknown as Door;
}

function setup(
  opts: {
    trapped?: boolean;
    locked?: boolean;
    rand?: number;
    flashes?: number;
    gas?: number;
    entryMode?: 'dynamic' | 'stealth';
    wand?: boolean;
    /** 扉の向こう（-z 側）に部屋を置く */
    withRoom?: boolean;
  } = {},
) {
  const commands: { deg: number; fast: boolean }[] = [];
  const door = mockDoor({
    locked: opts.locked ?? false,
    command(this: { angle: number; targetAngle: number }, deg: number, fast: boolean) {
      commands.push({ deg, fast });
      this.angle = deg;
      this.targetAngle = deg;
      return true;
    },
  });
  const bus = createGameEventBus();
  const detonations: string[] = [];
  bus.on('doorTrapDetonated', (e) => detonations.push(e.doorId));
  const traps = new DoorTrapSystem({
    doors: { doors: [door], getDoor: () => door } as unknown as DoorSystem,
    bus,
    colliders: [],
    cfg: cfg.doorTrap,
    swatPositions: () => [],
    suspectPositions: () => [],
    victims: () => [],
  });
  // 仕掛けは隊員（z = +4 側）から見て扉の奥（-1 面）
  if (opts.trapped) traps.place(door, -1);
  const radio: { ja: string; en?: string }[] = [];
  const ally = {
    id: 'ally_1',
    door,
    entryPortal: { door },
    path: [],
    skippedDoors: new Map(),
    skipped: new Set(),
    checkLeft: 0,
    checkStarted: false,
    disarmLeft: 0,
    disarmStarted: false,
    mirrorLeft: 0,
    mirrorStarted: false,
    progress: '',
    down: false,
    body: { px: 0, pz: 4, footY: 0, setPose: vi.fn(), aimAt: vi.fn(), setLean: vi.fn() },
  } as unknown as AllyUnit;
  const ctx = {
    cfg,
    traps,
    intel: new ScoutIntel(),
    colliders: [],
    portalGroups: new Map(),
    announcedStacks: new Set<string>(),
    announcedRooms: new Set<string>(),
    doorChecks: new Map(),
    trapSpotRolled: new Set<string>(),
    rand: () => opts.rand ?? 0,
    simTime: 3,
    ack: '',
    ackLeft: 0,
    flashesLeft: opts.flashes ?? 4,
    gasLeft: opts.gas ?? 3,
    allies: [ally],
    player: { position: new GFX.Vector3(0, 0, 0) },
    rooms: opts.withRoom ? [{ id: 'r_in', x: 0, z: -5, width: 6, depth: 6, floorY: 0 }] : [],
    entities: { suspects: new Map(), civilians: new Map() },
    bus,
    entryMode: opts.entryMode ?? 'dynamic',
    stealthEntryAllowed: true,
    wandHintAvailable: opts.wand ?? false,
    resetUnitForOrder,
    emitRadio: (_a: AllyUnit, ja: string, en?: string) => radio.push({ ja, en }),
  } as unknown as SquadContext;
  const reports: { roomId: string | null; source: string }[] = [];
  bus.on('scoutReport', (e) => reports.push({ roomId: e.roomId, source: e.source }));
  return { ctx, ally, door, traps, radio, detonations, commands, reports };
}

function runTick(fn: (dt: number) => boolean, dt = 0.1, max = 400): number {
  let n = 0;
  while (n < max && fn(dt)) n++;
  return n * dt;
}

describe('ドアチェック（Z #2）: 突入モードと解放状況で確認方法が変わり、罠があれば確実に見つける', () => {
  it('doorCheckMethod: ダイナミック = 素早く少し開ける / ステルス + ワンド = ワンド / ステルスでワンド未解放 = 静かに少し開ける', () => {
    expect(doorCheckMethod({ entryMode: 'dynamic', stealthEntryAllowed: true, wandHintAvailable: true })).toBe('crackFast');
    expect(doorCheckMethod({ entryMode: 'stealth', stealthEntryAllowed: true, wandHintAvailable: true })).toBe('wand');
    expect(doorCheckMethod({ entryMode: 'stealth', stealthEntryAllowed: true, wandHintAvailable: false })).toBe('crackQuiet');
    // ステルス未解放ならダイナミック扱い
    expect(doorCheckMethod({ entryMode: 'stealth', stealthEntryAllowed: false, wandHintAvailable: true })).toBe('crackFast');
  });

  it('所要時間 doorCheck.durationSec（1.5〜2 秒）・しゃがむ・結果を記録して報告する', () => {
    const { ctx, ally, door } = setup({ trapped: false });
    startCheck(ctx, ally);
    const sec = runTick((dt) => tickCheck(ctx, ally, dt));
    expect(sec).toBeGreaterThanOrEqual(1.5 - 0.15);
    expect(sec).toBeLessThanOrEqual(2 + 0.15);
    expect(ally.body.setPose).toHaveBeenCalledWith('crouch');
    expect(ctx.doorChecks.get(door.id)).toMatchObject({ locked: false, trapFound: false });
    expect(ctx.ack).toContain('未施錠');
    expect(ctx.ack).toContain('トラップ無し');
    expect(ctx.ackLeft).toBeGreaterThan(0);
  });

  it('ダイナミック: 扉を素早く少し開けて隙間を見て、罠を確実に見つける（起爆しない）', () => {
    const { ctx, ally, door, traps, radio, detonations, commands } = setup({ trapped: true, rand: 0.99, entryMode: 'dynamic' });
    startCheck(ctx, ally);
    runTick((dt) => {
      const busy = tickCheck(ctx, ally, dt);
      traps.update(dt);
      return busy;
    });
    // 少し開けて覗いたら、確認後に閉じ戻す（遊びの範囲内なので起爆しない）
    expect(commands).toEqual([
      { deg: SAFE_DISARM_PEEK_DEG, fast: true },
      { deg: 0, fast: true },
    ]);
    expect(door.angle).toBe(0);
    traps.update(0.1);
    expect(detonations).toEqual([]);
    expect(traps.isDiscovered(door.id)).toBe(true);
    expect(ctx.doorChecks.get(door.id)).toMatchObject({ trapFound: true, locked: false });
    expect(ctx.ack).toContain('トラップ有り');
    expect(radio.some((l) => l.ja.includes('トラップ有り') && l.ja.includes('未施錠'))).toBe(true);
    const aims = (ally.body.aimAt as ReturnType<typeof vi.fn>).mock.calls;
    expect(aims.every((c) => (c[1] as number) > 0.5)).toBe(true);
    expect(ally.progress).toContain('少し開けて');
  });

  it('ステルスでワンド未解放: 静かに（slow）少し開けて確認する', () => {
    const { ctx, ally, door, traps, commands } = setup({ trapped: true, entryMode: 'stealth', wand: false });
    startCheck(ctx, ally);
    runTick((dt) => tickCheck(ctx, ally, dt));
    expect(commands).toEqual([
      { deg: SAFE_DISARM_PEEK_DEG, fast: false },
      { deg: 0, fast: false },
    ]);
    expect(door.angle).toBe(0);
    expect(traps.isDiscovered(door.id)).toBe(true);
  });

  it('元から開いていた扉は閉じない', () => {
    const { ctx, ally, door, commands } = setup({ trapped: false, entryMode: 'dynamic' });
    door.angle = 40;
    door.targetAngle = 40;
    startCheck(ctx, ally);
    runTick((dt) => tickCheck(ctx, ally, dt));
    expect(commands).toEqual([]);
    expect(door.angle).toBe(40);
  });

  it('途中で別の指示に切り替えても、少し開けた扉は閉じ戻す', () => {
    const { ctx, ally, door, commands } = setup({ trapped: false, entryMode: 'dynamic' });
    startCheck(ctx, ally);
    tickCheck(ctx, ally, 0.1);
    expect(door.angle).toBe(SAFE_DISARM_PEEK_DEG);
    resetUnitForOrder(ally, 'follow');
    expect(commands.at(-1)).toEqual({ deg: 0, fast: false });
    expect(door.angle).toBe(0);
  });

  it('ステルス + ワンド: 罠と一緒に扉の向こうの部屋も偵察して報告する', () => {
    const { ctx, ally, radio, reports } = setup({ trapped: false, entryMode: 'stealth', wand: true, withRoom: true });
    startCheck(ctx, ally);
    runTick((dt) => tickCheck(ctx, ally, dt));
    expect(ctx.intel.isScouted('r_in')).toBe(true);
    expect(reports).toEqual([{ roomId: 'r_in', source: 'ally' }]);
    expect(radio.some((l) => l.ja.startsWith('ワンド確認'))).toBe(true);
  });

  it('ステルス + ワンド: 扉を開けずに扉の下から見て、罠を確実に見つける', () => {
    const { ctx, ally, door, traps, commands } = setup({ trapped: true, entryMode: 'stealth', wand: true });
    startCheck(ctx, ally);
    runTick((dt) => tickCheck(ctx, ally, dt));
    expect(commands).toEqual([]);
    expect(door.angle).toBe(0);
    expect(traps.isDiscovered(door.id)).toBe(true);
    const aims = (ally.body.aimAt as ReturnType<typeof vi.fn>).mock.calls;
    expect(aims.every((c) => (c[1] as number) < 0.5)).toBe(true);
    expect(ally.progress).toContain('ワンド');
  });

  it('施錠ドア: 少し開ける確認では罠は未確認 / ワンドなら施錠でも確認できる', () => {
    const crack = setup({ trapped: true, locked: true, entryMode: 'dynamic' });
    startCheck(crack.ctx, crack.ally);
    runTick((dt) => tickCheck(crack.ctx, crack.ally, dt));
    expect(crack.commands).toEqual([]);
    expect(crack.traps.isDiscovered(crack.door.id)).toBe(false);
    expect(crack.ctx.doorChecks.get(crack.door.id)).toMatchObject({ locked: true, trapFound: false, trapUnknown: true });
    expect(crack.ctx.ack).toContain('未確認');

    const wand = setup({ trapped: true, locked: true, entryMode: 'stealth', wand: true });
    startCheck(wand.ctx, wand.ally);
    runTick((dt) => tickCheck(wand.ctx, wand.ally, dt));
    expect(wand.traps.isDiscovered(wand.door.id)).toBe(true);
    expect(wand.ctx.doorChecks.get(wand.door.id)).toMatchObject({ locked: true, trapFound: true });
  });

  it('報告文: 施錠/未施錠 × トラップ有り/無し/未確認', () => {
    expect(checkResultLine(true, true)[0]).toMatch(/施錠.*トラップ有り/);
    expect(checkResultLine(false, false)[0]).toMatch(/未施錠.*トラップ無し/);
    expect(checkResultLine(true, false, true)[0]).toMatch(/施錠.*未確認/);
  });
});

describe('トラップ解除: 数秒かかり、100% 成功する（施錠ドアの魔法解除は不可）', () => {
  it('成功: disarmSec 秒後にトラップが消え、rand=0 でも起爆しない（100% 解除）', () => {
    const { ctx, ally, door, traps, detonations } = setup({ trapped: true, rand: 0 });
    traps.discover(door.id);
    ally.disarmLeft = cfg.doorTrap.disarmSec;
    const sec = runTick((dt) => tickDisarm(ctx, ally, dt));
    expect(sec).toBeGreaterThanOrEqual(cfg.doorTrap.disarmSec - 0.2);
    expect(traps.isRigged(door.id)).toBe(false);
    expect(detonations).toEqual([]);
    expect(traps.disarmed).toBe(1);
    expect(ctx.ack).toContain('解除');
  });

  it('施錠ドアの反対側: tickDisarm 単体では魔法で解錠せず解除できない', () => {
    const { ctx, ally, door, traps, commands } = setup({ trapped: true, locked: true, rand: 0 });
    traps.discover(door.id);
    ally.disarmLeft = cfg.doorTrap.disarmSec;
    expect(tickDisarm(ctx, ally, 0.1)).toBe(false);
    expect(door.locked).toBe(true);
    expect(commands).toEqual([]);
    expect(traps.isRigged(door.id)).toBe(true);
  });

  it('施錠ドアでも罠と同じ面からなら扉を開けずに直接解除できる', () => {
    const { ctx, ally, door, traps, commands } = setup({ trapped: true, locked: true, rand: 0 });
    // setup の trap は normalZ=1 側（side=+1）に仕掛けられる想定、ally を仕掛け側に移動
    const trapSide = traps.sideOf(door.id);
    ally.body.pz = door.centerZ + door.normalZ * trapSide * 0.8;
    traps.discover(door.id);
    ally.disarmLeft = cfg.doorTrap.disarmSec;
    runTick((dt) => tickDisarm(ctx, ally, dt));
    expect(traps.isRigged(door.id)).toBe(false);
    expect(door.locked).toBe(true);
    expect(commands).toEqual([]);
  });

  it('トラップが無ければ何もしない', () => {
    const { ctx, ally } = setup({ trapped: false });
    ally.disarmLeft = 3;
    expect(tickDisarm(ctx, ally, 0.1)).toBe(false);
    expect(ally.disarmLeft).toBe(0);
  });
});

describe('チェックなしで開けようとしたとき: 先頭が気付くことがある（1 ドア 1 回判定）', () => {
  it('spotChance 内なら発見して無線で知らせる / 外れたら見落とし、再判定しない', () => {
    const hit = setup({ trapped: true, rand: 0.1 });
    expect(rollTrapSpot(hit.ctx, hit.ally, hit.door)).toBe(true);
    expect(hit.traps.isDiscovered(hit.door.id)).toBe(true);
    expect(hit.radio.length).toBe(1);
    const miss = setup({ trapped: true, rand: 0.9 });
    expect(rollTrapSpot(miss.ctx, miss.ally, miss.door)).toBe(false);
    expect(miss.traps.isDiscovered(miss.door.id)).toBe(false);
    expect(rollTrapSpot(miss.ctx, miss.ally, miss.door)).toBe(false); // 再判定しない
    const none = setup({ trapped: false, rand: 0 });
    expect(rollTrapSpot(none.ctx, none.ally, none.door)).toBe(false);
  });
});

describe('閃光弾・CS ガスの携行数は有限（squad.json の inventory）', () => {
  const orderCtx = (door: Door): OrderContext => ({
    element: 'gold',
    door,
    areaTarget: null,
    groundPoint: null,
    restrainTarget: null,
    aimDir: { x: 0, z: -1 },
  });

  it('在庫 0 の flashClear / gasClear は発令されない（何も変わらず、理由を表示）', () => {
    const s = setup({ flashes: 0, gas: 0 });
    executeOrder(s.ctx, 'flashClear', orderCtx(s.door));
    expect(s.ctx.ack).toContain('閃光弾');
    s.ctx.ack = '';
    executeOrder(s.ctx, 'gasClear', orderCtx(s.door));
    expect(s.ctx.ack).toContain('ガス');
    expect(s.ctx.flashesLeft).toBe(0);
    expect(s.ctx.gasLeft).toBe(0);
  });

  it('未チェックの閉じたドアへの stack 指示は check に置き換わり、即座に応答無線を発行する', () => {
    const s = setup({ trapped: true });
    executeOrder(s.ctx, 'stack', orderCtx(s.door));
    expect(s.ctx.ack).toContain('ドアチェック');
    expect(s.radio.length).toBe(1);
    expect(s.radio[0]!.ja).toContain('了解');
    expect(s.radio[0]!.en).toBeTruthy();
  });

  it('check / disarm / mirror の指示発令時にも即座に応答無線を発行する', () => {
    const s = setup({ trapped: true });
    executeOrder(s.ctx, 'check', orderCtx(s.door));
    executeOrder(s.ctx, 'mirror', orderCtx(s.door));
    s.traps.discover(s.door.id);
    executeOrder(s.ctx, 'disarm', orderCtx(s.door));
    expect(s.radio.length).toBe(3);
    for (const r of s.radio) {
      expect(r.ja).toContain('了解');
      expect(r.en && r.en.length > 0).toBe(true);
    }
  });

  it('check/disarm はドアが必要。解除対象が無ければ発令されない', () => {
    const s = setup({ trapped: true });
    executeOrder(s.ctx, 'disarm', orderCtx(s.door));
    expect(s.ctx.ack).toBe('解除できる確認済みのトラップがありません');
    executeOrder(s.ctx, 'check', { ...orderCtx(s.door), door: null });
    expect(s.ctx.ack).toBe('ドアを見て実行します');
  });

  it('初期値は inventory（フラッシュ 4 / ガス 3）', () => {
    expect(cfg.inventory.flashbang).toBe(4);
    expect(cfg.inventory.gas).toBe(3);
  });
});
