import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createGameEventBus } from '../../src/core/events';
import type { RoomDef } from '../../src/core/types';
import { SwatCoverage, type SwatCoverageHost } from '../../src/modes/suspect_mode/swat/swatCoverage';
import type { SwatIntel } from '../../src/modes/suspect_mode/swat/swatIntel';
import { CELL_PURSUE_LIMIT_SEC } from '../../src/modes/suspect_mode/swat/swatTypes';
import { SwatTeam, type SwatTeamDeps } from '../../src/modes/suspect_mode/SwatTeam';
import type { SwatHunter } from '../../src/modes/suspect_mode/swat/SwatHunter';
import type { DoorSystem } from '../../src/world/Door';
import type { Flashbang } from '../../src/weapons/Flashbang';
import type { WeaponSystem } from '../../src/weapons/WeaponSystem';
import type { Subtitle } from '../../src/ui/Subtitle';

function makeCoverageHarness(rooms: RoomDef[]) {
  const intel = {
    reportEmpty: vi.fn(),
    estimate: vi.fn(() => null),
    reset: vi.fn(),
  } as unknown as SwatIntel;
  const fakeHunter = {
    alive: true,
    state: 'sweep',
    blindLeft: 0,
    leader: null,
    goalCell: null,
    goalRoom: null,
    goalTime: 0,
    body: { px: rooms[0]!.x, pz: rooms[0]!.z, footY: rooms[0]!.floorY ?? 0, eye: (o: THREE.Vector3) => o.set(0, 1.6, 0), yawRad: 0 },
    resetPlanning: vi.fn(),
    setState: vi.fn(),
  } as unknown as SwatHunter;

  const host: SwatCoverageHost = {
    d: {
      colliders: [],
      bounds: { width: 30, depth: 30 },
      rooms,
      doors: { doors: [] } as unknown as DoorSystem,
      civilians: () => [],
      spawns: [],
      count: 1,
      player: {} as SwatTeamDeps['player'],
      bus: createGameEventBus(),
      weapons: {} as WeaponSystem,
      stairs: [],
      windows: [],
      flashbang: { gravity: 9.8, throwFrom: vi.fn() } as unknown as Flashbang,
      subtitle: { show: vi.fn() } as unknown as Subtitle,
    },
    rooms,
    hunters: [fakeHunter],
    radioCd: 10,
    lastSightingAge: 99,
    portals: () => [],
    doorById: () => null,
    planRoute: () => ({ reachable: true, door: null, points: [] } as unknown as ReturnType<SwatCoverageHost['planRoute']>),
    radio: vi.fn(),
    intel,
  };

  return { cov: new SwatCoverage(host), intel, hunter: fakeHunter };
}

describe('SwatCoverage — markBad / pursued / escalateStall / 再捜索', () => {
  it('markBad が部屋の最後の未視認マスを潰したときに checkRoomClear → cleared / sweptRooms / reportEmpty が発火する', () => {
    const rooms: RoomDef[] = [
      { id: 'room_a', name: '部屋A', x: 0, z: 0, width: 4, depth: 4, floorY: 0 },
      { id: 'room_b', name: '部屋B', x: 10, z: 0, width: 4, depth: 4, floorY: 0 },
    ];
    const { cov, intel, hunter } = makeCoverageHarness(rooms);
    const cells = cov.coverCells();
    const roomACells = cells.filter((c) => c.room === 'room_a');
    expect(roomACells.length).toBeGreaterThanOrEqual(2);

    // 最後の 1 マス以外をすべて seen にしておく（この時点では未クリア）
    for (let i = 0; i < roomACells.length - 1; i++) roomACells[i]!.seen = true;
    expect(cov.progress().cleared).toBe(0);

    // 残り 1 マスを markBad すると部屋Aがクリア扱いになる
    const last = roomACells[roomACells.length - 1]!;
    cov.markBad(last, hunter);

    expect(last.bad).toBe(true);
    expect(cov.progress().cleared).toBe(1);
    expect(cov.progress().rooms).toBe(1);
    expect(intel.reportEmpty).toHaveBeenCalledWith('room_a');
  });

  it('escalateStall(1) で bad = false とともに pursued / pursuedAt が 0 / undefined にリセットされる', () => {
    const rooms: RoomDef[] = [{ id: 'room_a', name: '部屋A', x: 0, z: 0, width: 4, depth: 4, floorY: 0 }];
    const { cov, hunter } = makeCoverageHarness(rooms);
    const cells = cov.coverCells();
    cells[0]!.bad = true;
    cells[0]!.pursued = CELL_PURSUE_LIMIT_SEC + 5;
    cells[0]!.pursuedAt = 12.5;

    cov.escalateStall(1);

    expect(cells[0]!.bad).toBe(false);
    expect(cells[0]!.pursued).toBe(0);
    expect(cells[0]!.pursuedAt).toBeUndefined();
    expect(hunter.resetPlanning).toHaveBeenCalled();
  });

  it('pickCell の再捜索周回で、一部のマスだけ bad = true でもすべての bad が解除される', () => {
    const rooms: RoomDef[] = [{ id: 'room_a', name: '部屋A', x: 0, z: 0, width: 4, depth: 4, floorY: 0 }];
    const { cov, hunter } = makeCoverageHarness(rooms);
    const cells = cov.coverCells();
    expect(cells.length).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < cells.length - 1; i++) cells[i]!.seen = true;
    cells[cells.length - 1]!.bad = true;
    cells[cells.length - 1]!.pursued = CELL_PURSUE_LIMIT_SEC + 2;

    const picked = cov.pickCell(hunter);
    expect(picked).not.toBeNull();
    expect(cells.every((c) => !c.bad)).toBe(true);
    expect(cells.every((c) => !c.seen)).toBe(true);
    expect(cells.every((c) => c.pursued === 0)).toBe(true);
  });

  it('複数隊員が同一クロックで同じセルを追っても cell.pursued が重複加算されず、上限超過で部屋クリアになる', () => {
    const bus = createGameEventBus();
    const playerPos = new THREE.Vector3(20, 0, 20);
    const player = {
      position: playerPos,
      alive: true,
      isCrouching: false,
      yawRad: 0,
      hp: 100,
      getEyePosition: (out = new THREE.Vector3()) => out.set(playerPos.x, playerPos.y + 1.6, playerPos.z),
      getBodyBounds: () => ({
        min: { x: playerPos.x - 0.3, y: playerPos.y, z: playerPos.z - 0.3 },
        max: { x: playerPos.x + 0.3, y: playerPos.y + 1.75, z: playerPos.z + 0.3 },
      }),
      takeDamage: vi.fn(() => 100),
    };
    const rooms: RoomDef[] = [
      { id: 'room_1', name: '部屋1', x: 0, z: 0, width: 4, depth: 4, floorY: 0 },
      { id: 'room_2', name: '部屋2', x: -12, z: -12, width: 4, depth: 4, floorY: 0 },
    ];
    // 部屋の遠くに置いて 1 フレームで視認されないようにする（視認外）
    // 4 人編成にすると 2 組のバディ（独立リーダー 2 人）になる
    const team = new SwatTeam({
      spawns: [
        { x: 0, y: 0, z: 18 },
        { x: 1, y: 0, z: 18 },
        { x: 2, y: 0, z: 18 },
        { x: 3, y: 0, z: 18 },
      ],
      count: 4,
      player,
      colliders: [],
      bus,
      weapons: { addTarget: vi.fn(), removeTarget: vi.fn() } as unknown as WeaponSystem,
      doors: { doors: [] } as unknown as DoorSystem,
      bounds: { width: 50, depth: 50 },
      stairs: [],
      rooms,
      windows: [],
      flashbang: { gravity: 9.8, throwFrom: vi.fn() } as unknown as Flashbang,
      subtitle: { show: vi.fn() } as unknown as Subtitle,
      civilians: () => [],
    });

    try {
      team.beginAssault();
      const cov = (team as unknown as { coverage: SwatCoverage }).coverage;
      const room1Cells = cov.coverCells().filter((c) => c.room === 'room_1');
      expect(room1Cells.length).toBeGreaterThanOrEqual(2);
      const targetCell = room1Cells[0]!;
      // room_1 の残り 1 マスだけを 2 人のリーダーで追い、room_2 は未視認のまま残す（全区画再捜索の発火を防ぐ）
      for (const c of room1Cells) {
        if (c !== targetCell) c.seen = true;
      }
      const leaders = team.hunters.filter((h) => !h.leader);
      expect(leaders.length).toBeGreaterThanOrEqual(2);
      for (const h of leaders) {
        h.setState('sweep');
        h.goalCell = targetCell;
        h.goalTime = 0;
      }

      team.update(0.05);
      // 2 人とも同じ goalCell を追っても 1 フレームの加算は 0.05 のみ（0.1 にならない）
      expect(targetCell.pursued).toBeCloseTo(0.05, 4);
      expect(leaders.map((h) => h.state)).toEqual(['sweep', 'sweep']);
      expect(leaders.map((h) => h.goalCell === targetCell)).toEqual([true, true]);
      expect(targetCell.seen).toBe(false);

      // 上限直前まで進めたあと 1 ステップ超過させると markBad → checkRoomClear が発火する
      targetCell.pursued = CELL_PURSUE_LIMIT_SEC - 0.02;
      for (const h of leaders) h.goalTime = 0;
      team.update(0.05);
      expect(targetCell.pursued).toBeGreaterThan(CELL_PURSUE_LIMIT_SEC);
      expect(targetCell.bad).toBe(true);
      expect(team.sweepProgress.cleared).toBe(1);
      expect(team.sweepProgress.rooms).toBe(1);
    } finally {
      team.dispose();
    }
  });
});
