import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as GFX from '../../src/gfx';
import { validateSquad } from '../../src/core/DataLoader';
import type { RoomDef, SquadElement } from '../../src/core/types';
import type { OrderContext } from '../../src/ui/CommandMenu';
import type { Door } from '../../src/world/Door';
import { ScoutIntel } from '../../src/modes/swat_mode/ScoutIntel';
import {
  clearQueuedOrders,
  executeOrder,
  executeQueuedOrders,
  getRoster,
  handleShortcuts,
  hasQueuedOrders,
  queueOrder,
  queuedOrderSummary,
  quickOrderHint,
  resetUnitForOrder,
} from '../../src/modes/swat_mode/squad/squadOrders';
import type { AllyUnit, PortalGroup, SquadContext } from '../../src/modes/swat_mode/squad/squadTypes';

const cfg = validateSquad(
  JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data/squad.json'), 'utf-8')),
);

const rooms: RoomDef[] = [
  { id: 'hall', name: 'Hall', x: 0, z: 0, width: 12, depth: 6, floorY: 0 } as RoomDef,
  { id: 'room1', name: 'Room 1', x: -3, z: -5, width: 5, depth: 6, floorY: 0 } as RoomDef,
  { id: 'room2', name: 'Room 2', x: 3, z: -5, width: 5, depth: 6, floorY: 0 } as RoomDef,
];

function makeDoor(id: string, x: number, z = -2, over: Partial<{ locked: boolean; angle: number }> = {}): Door {
  return {
    id,
    centerX: x,
    centerZ: z,
    sillY: 0,
    normalX: 0,
    normalZ: 1,
    axisX: 1,
    axisZ: 0,
    width: 1,
    height: 2.1,
    angle: 0,
    targetAngle: 0,
    locked: false,
    reinforced: false,
    isMoving: false,
    colliders: [],
    settledColliders: () => [],
    ...over,
  } as unknown as Door;
}

function makeAlly(id: string, name: string, callsign: string, elementKey: 'alpha' | 'bravo', x: number, z: number): AllyUnit {
  return {
    id,
    name,
    callsign,
    elementKey,
    index: 0,
    roleIndex: 0,
    groupSize: 2,
    shielded: false,
    hp: 100,
    maxHp: 100,
    down: false,
    engaging: false,
    holdingFire: false,
    blindLeft: 0,
    rushTimer: 0,
    order: 'follow',
    phase: 'follow',
    progress: '追従中',
    settled: false,
    path: [],
    pathGoal: null,
    skippedDoors: new Map(),
    skipped: new Set(),
    pieSteps: [],
    anchor: { x, z },
    body: {
      px: x,
      pz: z,
      footY: 0,
      yawRad: 0,
      setPose: vi.fn(),
      setLean: vi.fn(),
    },
    checkLeft: 0,
    checkStarted: false,
    disarmLeft: 0,
    disarmStarted: false,
    lockpickLeft: 0,
    lockpickStarted: false,
    mirrorLeft: 0,
    mirrorStarted: false,
    door: null,
    entryPortal: null,
    stackPos: null,
    podPos: null,
    podLook: null,
    targetRoom: null,
    holdPos: null,
    moveTarget: null,
    restrainTargetId: null,
    watchYaw: 0,
    entryPlan: null,
    entryOrder: 0,
    slotIndex: -1,
    entryWp: 0,
    entryStartT: -1,
    entryCrossT: -1,
    entryGateWait: 0,
    entryThreatLook: null,
    stairOp: null,
    stairStartT: -1,
  } as unknown as AllyUnit;
}

function makeOrderCtx(element: SquadElement, over: Partial<OrderContext> = {}): OrderContext {
  return {
    element,
    door: null,
    areaTarget: null,
    stairTarget: null,
    groundPoint: null,
    restrainTarget: null,
    aimDir: { x: 0, z: -1 },
    ...over,
  };
}

function makeHarness(opts: { flashes?: number; gas?: number; c2Allowed?: boolean } = {}) {
  const door1 = makeDoor('door_1', -3, -2);
  const door2 = makeDoor('door_2', 3, -2);
  const a1 = makeAlly('a1', 'Miller', 'ALPHA-1', 'alpha', -3, 0);
  const a2 = makeAlly('a2', 'Ward', 'ALPHA-2', 'alpha', -2, 0);
  const b1 = makeAlly('b1', 'Cole', 'BRAVO-1', 'bravo', 3, 0);
  const b2 = makeAlly('b2', 'Ross', 'BRAVO-2', 'bravo', 4, 0);

  const downKeys = new Set<string>();
  const pressedKeys = new Set<string>();
  let nextCtx = makeOrderCtx('gold', { door: door1 });
  const radioCalls: { allyId: string; text: string }[] = [];

  const ctx = {
    cfg,
    rooms,
    colliders: [],
    doors: { doors: [door1, door2] },
    intel: new ScoutIntel(),
    traps: null,
    doorChecks: new Map(),
    announcedRooms: new Set<string>(),
    announcedStacks: new Set<string>(),
    portalGroups: new Map<string, PortalGroup>(),
    queuedOrders: {},
    flashesLeft: opts.flashes ?? 4,
    gasLeft: opts.gas ?? 3,
    c2Allowed: opts.c2Allowed ?? true,
    entryMode: 'dynamic',
    wandHintAvailable: false,
    quickHintCache: '',
    quickHintTimer: 0,
    disposed: false,
    selectedElement: 'gold' as SquadElement,
    ack: '',
    ackLeft: 0,
    simTime: 0,
    allies: [a1, a2, b1, b2],
    player: {
      alive: true,
      yawRad: 0,
      pitchRad: 0,
      position: new GFX.Vector3(0, 0, 1),
      getEyePosition: (out = new GFX.Vector3()) => out.set(0, 1.6, 1),
    },
    input: {
      isPointerLocked: true,
      suppressSquadShortcuts: false,
      isOrderMenuOpen: false,
      isDown: (action: string) => downKeys.has(action),
      wasPressed: (action: string) => pressedKeys.has(action),
    },
    menu: {
      resolveContext: (el: SquadElement) => ({ ...nextCtx, element: el }),
      syncElementBadge: vi.fn(),
      updateActiveMarkers: vi.fn(),
    },
    entities: {
      suspects: new Map(),
      civilians: new Map(),
    },
    emitRadio: (ally: AllyUnit, text: string) => {
      radioCalls.push({ allyId: ally.id, text });
    },
    resetUnitForOrder: (ally: AllyUnit, order: AllyUnit['order']) => {
      resetUnitForOrder(ally, order);
    },
  } as unknown as SquadContext;

  return {
    ctx,
    door1,
    door2,
    allies: [a1, a2, b1, b2],
    alpha: [a1, a2],
    bravo: [b1, b2],
    radioCalls,
    downKeys,
    pressedKeys,
    setResolveCtx: (c: OrderContext) => {
      nextCtx = c;
    },
  };
}

describe('SWAT 待機予約指示（Shift + 指示 / 一斉実行）', () => {
  it('ドア突入系を予約するとスタック待機（order: stack）になり queuedOrders に保存される', () => {
    const h = makeHarness();
    queueOrder(h.ctx, 'flashClear', makeOrderCtx('alpha', { door: h.door1 }));

    expect(hasQueuedOrders(h.ctx, 'alpha')).toBe(true);
    expect(hasQueuedOrders(h.ctx, 'bravo')).toBe(false);
    expect(h.ctx.queuedOrders?.alpha?.order).toBe('flashClear');
    expect(h.alpha.every((a) => a.order === 'stack' && a.phase === 'stacking')).toBe(true);
    expect(h.bravo.every((a) => a.order === 'follow')).toBe(true);
    expect(queuedOrderSummary(h.ctx, 'alpha')).toContain('閃光');
    expect(h.radioCalls.length).toBe(1);
  });

  it('ALPHA と BRAVO に別ドアで予約し、GOLD で executeQueuedOrders すると両班が同時実行し予約がクリアされる', () => {
    const h = makeHarness();
    queueOrder(h.ctx, 'flashClear', makeOrderCtx('alpha', { door: h.door1 }));
    queueOrder(h.ctx, 'clear', makeOrderCtx('bravo', { door: h.door2 }));

    expect(queuedOrderSummary(h.ctx, 'gold')).toMatch(/ALPHA:.*\/.*BRAVO:/);

    const ran = executeQueuedOrders(h.ctx, 'gold');
    expect(ran).toBe(true);
    expect(hasQueuedOrders(h.ctx, 'gold')).toBe(false);
    expect(h.alpha.every((a) => a.order === 'flashClear' && a.door?.id === 'door_1')).toBe(true);
    expect(h.bravo.every((a) => a.order === 'clear' && a.door?.id === 'door_2')).toBe(true);
    expect(h.ctx.ack).toContain('一斉実行');
    expect(h.radioCalls.some((r) => r.text.includes('3、2、1、ブリーチ'))).toBe(true);
  });

  it('GOLD で同一ドアに一括予約すると参照を共有し、実行時は 4 名が 1 グループとして突入する', () => {
    const h = makeHarness();
    queueOrder(h.ctx, 'flashClear', makeOrderCtx('gold', { door: h.door1 }));

    expect(h.ctx.queuedOrders?.alpha).toBeDefined();
    expect(h.ctx.queuedOrders?.alpha).toBe(h.ctx.queuedOrders?.bravo);

    const ran = executeQueuedOrders(h.ctx, 'gold');
    expect(ran).toBe(true);
    expect(hasQueuedOrders(h.ctx, 'gold')).toBe(false);
    expect(h.allies.every((a) => a.order === 'flashClear' && a.groupSize === 4 && a.door?.id === 'door_1')).toBe(true);
  });

  it('move / follow / restrain を予約すると現在地で hold 待機し、実行時に本来の指示へ遷移する', () => {
    const h = makeHarness();

    queueOrder(
      h.ctx,
      'move',
      makeOrderCtx('alpha', { groundPoint: { x: -1, y: 0, z: -1, dist: 2, yawRad: 0 } }),
    );
    expect(h.alpha.every((a) => a.order === 'hold' && a.phase === 'hold')).toBe(true);
    executeQueuedOrders(h.ctx, 'alpha');
    expect(h.alpha.every((a) => a.order === 'move' && a.phase === 'move')).toBe(true);

    queueOrder(h.ctx, 'follow', makeOrderCtx('alpha'));
    expect(h.alpha.every((a) => a.order === 'hold' && a.phase === 'hold')).toBe(true);
    executeQueuedOrders(h.ctx, 'alpha');
    expect(h.alpha.every((a) => a.order === 'follow' && a.phase === 'follow')).toBe(true);

    queueOrder(h.ctx, 'restrain', makeOrderCtx('bravo'));
    expect(h.bravo.every((a) => a.order === 'hold' && a.phase === 'hold')).toBe(true);
    executeQueuedOrders(h.ctx, 'bravo');
    expect(h.bravo.every((a) => a.order === 'restrain' && a.phase === 'restraining')).toBe(true);
  });

  it('予約中に通常の指示（executeOrder）を出すと対象チームの予約が自動解除される', () => {
    const h = makeHarness();
    queueOrder(h.ctx, 'flashClear', makeOrderCtx('alpha', { door: h.door1 }));
    queueOrder(h.ctx, 'clear', makeOrderCtx('bravo', { door: h.door2 }));

    executeOrder(h.ctx, 'hold', makeOrderCtx('alpha'));
    expect(hasQueuedOrders(h.ctx, 'alpha')).toBe(false);
    expect(hasQueuedOrders(h.ctx, 'bravo')).toBe(true);

    clearQueuedOrders(h.ctx, 'gold');
    expect(hasQueuedOrders(h.ctx, 'gold')).toBe(false);
  });

  it('Shift+Z で予約され、Shift なし Z で実行される（ヒント表示も切り替わる）', () => {
    const h = makeHarness();
    h.ctx.selectedElement = 'alpha';
    h.setResolveCtx(makeOrderCtx('alpha', { door: h.door1 }));

    // Shift + Z → 予約（ドア未チェック・未スタックなので stack）
    h.downKeys.add('holdOrder');
    h.pressedKeys.add('quickOrder');
    const shiftHint = quickOrderHint(h.ctx, 0.2);
    expect(shiftHint).toContain('Shift');
    handleShortcuts(h.ctx);
    expect(hasQueuedOrders(h.ctx, 'alpha')).toBe(true);

    // Shift を離す → ヒントが実行案内に切り替わる
    h.downKeys.delete('holdOrder');
    h.pressedKeys.clear();
    const runHint = quickOrderHint(h.ctx, 0.01);
    expect(runHint).toContain('予約指示を実行');

    // Shift なし Z → 予約実行
    h.pressedKeys.add('quickOrder');
    handleShortcuts(h.ctx);
    expect(hasQueuedOrders(h.ctx, 'alpha')).toBe(false);
  });

  it('閃光弾が 0 個のとき flashClear の予約は拒否され queuedOrders に残らない', () => {
    const h = makeHarness({ flashes: 0 });
    queueOrder(h.ctx, 'flashClear', makeOrderCtx('alpha', { door: h.door1 }));

    expect(hasQueuedOrders(h.ctx, 'alpha')).toBe(false);
    expect(h.ctx.ack).toContain('閃光弾');
    expect(h.alpha.every((a) => a.order === 'follow')).toBe(true);
  });

  it('getRoster は予約中の隊員に queued: true と ⏳ ラベルを付与する', () => {
    const h = makeHarness();
    queueOrder(h.ctx, 'flashClear', makeOrderCtx('alpha', { door: h.door1 }));

    const roster = getRoster(h.ctx);
    const alphaEntries = roster.filter((r) => r.callsign.startsWith('ALPHA'));
    const bravoEntries = roster.filter((r) => r.callsign.startsWith('BRAVO'));

    expect(alphaEntries.every((r) => r.queued === true && r.orderLabel.startsWith('⏳ '))).toBe(true);
    expect(alphaEntries.every((r) => r.statusText.includes('合図待ち'))).toBe(true);
    expect(bravoEntries.every((r) => !r.queued && !r.orderLabel.startsWith('⏳'))).toBe(true);
  });
});
