import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateGeneratorTemplate, validateMap } from '../../src/core/DataLoader';
import type { MapData } from '../../src/core/types';
import { generateMap } from '../../src/world/generator';
import { analyzeGeneratedMap } from '../../tools/map-review/analyzer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function loadDoorLeafHeight(): number {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/doors.json'), 'utf8')) as { height: number };
  return raw.height;
}

function loadHouseCompactTemplate() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public/data/generators/house_compact.json'), 'utf8'),
  ) as unknown;
  return validateGeneratorTemplate(raw, 'house_compact.json');
}

describe('analyzeGeneratedMap', () => {
  it('computes valid stats for a map generated from house_compact.json', () => {
    const template = loadHouseCompactTemplate();
    const doorLeafHeight = loadDoorLeafHeight();
    const raw = generateMap(template, 12345, 'review_house_compact', doorLeafHeight);
    const map = validateMap(raw, 'review_house_compact');

    const { stats, issues } = analyzeGeneratedMap(map);

    expect(stats.roomCount).toBeGreaterThan(0);
    expect(stats.doorCount).toBeGreaterThan(0);
    expect(stats.suspectCount).toBeGreaterThan(0);
    expect(stats.floorCount).toBeGreaterThanOrEqual(1);
    expect(stats.floorLevels.length).toBe(stats.floorCount);
    expect(stats.totalRoomArea).toBeGreaterThan(0);
    expect(stats.footprintWidth).toBeGreaterThanOrEqual(map.floor.width);
    expect(stats.footprintDepth).toBeGreaterThanOrEqual(map.floor.depth);
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(0);
  });

  it('detects MISSING_STAIRS, ISOLATED_ROOM, and NO_SUSPECTS on a flawed multi-floor map', () => {
    const mockMap: MapData = {
      id: 'mock_flawed',
      name: 'Mock Flawed Map',
      ceilingHeight: 3.0,
      floor: { width: 20, depth: 20 },
      playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 },
      rooms: [
        { id: 'r_ground', name: 'Ground Room', x: 0, z: 0, width: 6, depth: 6, floorY: 0 },
        { id: 'r_upper_isolated', name: 'Upper Isolated', x: 0, z: 0, width: 4, depth: 4, floorY: 3.05 },
      ],
      walls: [
        { x: 0, z: -2, width: 4, height: 3, depth: 0.2, y: 3.05 },
        { x: 0, z: 2, width: 4, height: 3, depth: 0.2, y: 3.05 },
        { x: -2, z: 0, width: 0.2, height: 3, depth: 4, y: 3.05 },
        { x: 2, z: 0, width: 0.2, height: 3, depth: 4, y: 3.05 },
      ],
      doors: [{ id: 'd1', x: 0, z: 3, yaw: 0, locked: false, maxAngle: 90, y: 0 }],
      covers: [],
      entities: [{ id: 'civ1', type: 'civilian', x: 1, z: 1, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { stats, issues } = analyzeGeneratedMap(mockMap);

    expect(stats.floorCount).toBe(2);
    expect(stats.stairCount).toBe(0);
    expect(stats.suspectCount).toBe(0);
    expect(stats.civilianCount).toBe(1);

    const codes = issues.map((i) => i.code);
    expect(codes).toContain('MISSING_STAIRS');
    expect(codes).toContain('NO_SUSPECTS');

    const isolated = issues.find((i) => i.code === 'ISOLATED_ROOM');
    expect(isolated).toBeDefined();
    expect(isolated?.severity).toBe('warning');
    expect(isolated?.roomId).toBe('r_upper_isolated');
    expect(isolated?.floorY).toBe(3.05);
  });

  it('detects NO_ROOMS and SPAWN_OUTSIDE_BOUNDS when rooms are empty and spawn is outside floor', () => {
    const emptyMap: MapData = {
      id: 'mock_empty',
      name: 'Mock Empty Map',
      ceilingHeight: 3.0,
      floor: { width: 10, depth: 10 },
      playerSpawn: { x: 50, y: 0, z: 50, yaw: 0 },
      rooms: [],
      walls: [],
      doors: [],
      covers: [],
      entities: [],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { stats, issues } = analyzeGeneratedMap(emptyMap);

    expect(stats.roomCount).toBe(0);
    expect(stats.floorCount).toBe(0);

    const noRooms = issues.find((i) => i.code === 'NO_ROOMS');
    expect(noRooms).toBeDefined();
    expect(noRooms?.severity).toBe('error');

    const spawnOut = issues.find((i) => i.code === 'SPAWN_OUTSIDE_BOUNDS');
    expect(spawnOut).toBeDefined();
    expect(spawnOut?.severity).toBe('warning');
    expect(issues.some((i) => i.code === 'SINGLE_ENTRY_POINT')).toBe(false);
    expect(issues.some((i) => i.code === 'EMPTY_FLOOR_NO_SUSPECTS')).toBe(false);
  });

  it('detects SINGLE_ENTRY_POINT when only one exterior entry door exists', () => {
    const baseMap: MapData = {
      id: 'mock_single_entry',
      name: 'Mock Single Entry',
      ceilingHeight: 3.0,
      floor: { width: 20, depth: 20 },
      playerSpawn: { x: 0, y: 0, z: 6, yaw: 0 },
      rooms: [
        { id: 'front_approach', name: 'Front Approach', x: 0, z: 6, width: 6, depth: 4, floorY: 0, outdoor: true },
        { id: 'entry_1F_0', name: 'Entry', x: 0, z: 2, width: 4, depth: 4, floorY: 0 },
        { id: 'living_1F_0', name: 'Living', x: 0, z: -2, width: 4, depth: 4, floorY: 0 },
      ],
      walls: [],
      doors: [
        { id: 'door_front_approach_entry_1F_0', x: 0, z: 4, yaw: 0, locked: false, maxAngle: 90, y: 0 },
        { id: 'door_entry_1F_0_living_1F_0', x: 0, z: 0, yaw: 0, locked: false, maxAngle: 90, y: 0 },
      ],
      covers: [],
      entities: [{ id: 'sus1', type: 'suspect', x: 0, z: -2, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const single = analyzeGeneratedMap(baseMap);
    const singleIssue = single.issues.find((i) => i.code === 'SINGLE_ENTRY_POINT');
    expect(singleIssue).toBeDefined();
    expect(singleIssue?.severity).toBe('warning');

    // Adding a second exterior door ('exterior' side) resolves SINGLE_ENTRY_POINT
    const twoEntries = analyzeGeneratedMap({
      ...baseMap,
      doors: [
        ...baseMap.doors,
        { id: 'door_living_1F_0_exterior', x: 0, z: -4, yaw: 0, locked: false, maxAngle: 90, y: 0 },
      ],
    });
    expect(twoEntries.issues.some((i) => i.code === 'SINGLE_ENTRY_POINT')).toBe(false);
  });

  it('detects EMPTY_FLOOR_NO_SUSPECTS only on floors with indoor rooms and 0 suspects', () => {
    const map: MapData = {
      id: 'mock_empty_floor',
      name: 'Mock Empty Floor',
      ceilingHeight: 3.0,
      floor: { width: 20, depth: 20 },
      playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 },
      rooms: [
        { id: 'living_1F_0', name: 'Living', x: 0, z: 0, width: 5, depth: 5, floorY: 0 },
        { id: 'core0_1F', name: 'Stairs 1F', x: -5, z: 0, width: 3, depth: 4, floorY: 0 },
        { id: 'core0_2F', name: 'Stairs 2F', x: -5, z: 0, width: 3, depth: 4, floorY: 3.05 },
        { id: 'bedroom_2F_0', name: 'Bedroom 2F', x: 0, z: 0, width: 5, depth: 5, floorY: 3.05 },
        { id: 'core0_3F', name: 'Stairs 3F', x: -5, z: 0, width: 3, depth: 4, floorY: 6.1 },
        { id: 'terrace_3F', name: 'Terrace 3F', x: 0, z: 0, width: 5, depth: 5, floorY: 6.1, outdoor: true },
      ],
      walls: [],
      doors: [],
      covers: [],
      entities: [{ id: 'sus1', type: 'suspect', x: 0, z: 0, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { stats, issues } = analyzeGeneratedMap(map);
    const emptyFloorIssues = issues.filter((i) => i.code === 'EMPTY_FLOOR_NO_SUSPECTS');
    expect(emptyFloorIssues).toHaveLength(1);
    expect(emptyFloorIssues[0]?.severity).toBe('warning');
    expect(emptyFloorIssues[0]?.floorY).toBe(stats.floorLevels[1]);
    expect(emptyFloorIssues[0]?.floorY).toBe(3.1);
  });

  it('detects ADJACENT_STAIR_CORES when two stair cores on the same floor are closer than 4.0m', () => {
    const map: MapData = {
      id: 'mock_adj_cores',
      name: 'Mock Adjacent Cores',
      ceilingHeight: 3.0,
      floor: { width: 30, depth: 30 },
      playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 },
      rooms: [
        { id: 'core0_1F', name: 'Core 0', x: 0, z: 0, width: 3, depth: 4, floorY: 0 },
        { id: 'core1_1F', name: 'Core 1', x: 5.5, z: 0, width: 3, depth: 4, floorY: 0 }, // edge distance = 5.5 - 3 = 2.5m < 4.0m
        { id: 'core2_1F', name: 'Core 2', x: 15, z: 0, width: 3, depth: 4, floorY: 0 }, // far enough from both
        { id: 'core0_2F', name: 'Core 0 2F', x: 0, z: 0, width: 3, depth: 4, floorY: 3.05 }, // different floor
      ],
      walls: [],
      doors: [],
      covers: [],
      entities: [{ id: 'sus1', type: 'suspect', x: 0, z: 0, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { issues } = analyzeGeneratedMap(map);
    const adj = issues.filter((i) => i.code === 'ADJACENT_STAIR_CORES');
    expect(adj).toHaveLength(1);
    expect(adj[0]?.severity).toBe('warning');
    expect(adj[0]?.roomId).toBe('core0_1F');
    expect(adj[0]?.floorY).toBe(0);
  });

  it('detects PRIVATE_ROOM_THROUGH_TRAFFIC when a private room connects to >= 2 distinct rooms via doors or arches', () => {
    const map: MapData = {
      id: 'mock_through_traffic',
      name: 'Mock Through Traffic',
      ceilingHeight: 3.0,
      floor: { width: 20, depth: 20 },
      playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 },
      rooms: [
        { id: 'corridor_1F_0', name: 'Corridor', x: -4, z: 0, width: 4, depth: 4, floorY: 0 },
        { id: 'bedroom_1F_0', name: 'Bedroom', x: 0, z: 0, width: 4, depth: 4, floorY: 0 },
        { id: 'living_1F_0', name: 'Living', x: 4, z: 0, width: 4, depth: 4, floorY: 0 },
        { id: 'bathroom_1F_0', name: 'Bathroom', x: 0, z: -4, width: 4, depth: 4, floorY: 0 },
      ],
      // Wall between corridor and bedroom has door; wall between bedroom and living has NO wall -> arch opening!
      // Bathroom only connects to bedroom (1 connection -> should NOT warn).
      walls: [
        { x: -2, z: 1.5, width: 0.2, height: 3, depth: 1, y: 0 },
        { x: -2, z: -1.5, width: 0.2, height: 3, depth: 1, y: 0 },
        { x: 0, z: -2, width: 1.2, height: 3, depth: 0.2, y: 0 },
      ],
      doors: [
        { id: 'door_corridor_1F_0_bedroom_1F_0', x: -2, z: 0, yaw: 90, locked: false, maxAngle: 90, y: 0 },
        { id: 'door_bedroom_1F_0_bathroom_1F_0', x: 0, z: -2, yaw: 0, locked: false, maxAngle: 90, y: 0 },
      ],
      covers: [],
      entities: [{ id: 'sus1', type: 'suspect', x: 4, z: 0, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { issues } = analyzeGeneratedMap(map);
    const tt = issues.filter((i) => i.code === 'PRIVATE_ROOM_THROUGH_TRAFFIC');
    expect(tt).toHaveLength(1);
    expect(tt[0]?.severity).toBe('warning');
    expect(tt[0]?.roomId).toBe('bedroom_1F_0');
    expect(tt[0]?.floorY).toBe(0);
  });

  it('detects UNFURNISHED_LARGE_ROOM for non-corridor indoor rooms >= 30m² lacking effective cover', () => {
    const map: MapData = {
      id: 'mock_unfurnished',
      name: 'Mock Unfurnished',
      ceilingHeight: 3.0,
      floor: { width: 30, depth: 30 },
      playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 },
      rooms: [
        // 6x6 = 36m² with only lamp and height 0.3m box -> should warn
        { id: 'living_1F_0', name: 'Living', x: 0, z: 0, width: 6, depth: 6, floorY: 0 },
        // 6x6 = 36m² with height 0.8m sofa -> should NOT warn
        { id: 'office_1F_0', name: 'Office', x: 8, z: 0, width: 6, depth: 6, floorY: 0 },
        // 10x4 = 40m² corridor -> excluded, should NOT warn
        { id: 'corridor_1F_0', name: 'Corridor', x: 0, z: 6, width: 10, depth: 4, floorY: 0 },
      ],
      walls: [],
      doors: [],
      covers: [
        { x: 0, z: 0, width: 0.4, height: 1.5, depth: 0.4, y: 0, prop: 'lamp' },
        { x: 1, z: 1, width: 1.0, height: 0.3, depth: 1.0, y: 0, prop: 'rug' },
        { x: 8, z: 0, width: 2.0, height: 0.8, depth: 1.0, y: 0, prop: 'sofa' },
      ],
      entities: [{ id: 'sus1', type: 'suspect', x: 0, z: 0, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { issues } = analyzeGeneratedMap(map);
    const unfurnished = issues.filter((i) => i.code === 'UNFURNISHED_LARGE_ROOM');
    expect(unfurnished).toHaveLength(1);
    expect(unfurnished[0]?.severity).toBe('warning');
    expect(unfurnished[0]?.roomId).toBe('living_1F_0');
    expect(unfurnished[0]?.floorY).toBe(0);
  });

  it('detects MOTIF_FURNITURE_MISMATCH once per room on facility motifs with residential furniture', () => {
    const map: MapData = {
      id: 'mock_motif_mismatch',
      name: 'Mock Motif Mismatch',
      motif: 'hospital',
      ceilingHeight: 3.0,
      floor: { width: 20, depth: 20 },
      playerSpawn: { x: 0, y: 0, z: 0, yaw: 0 },
      rooms: [
        { id: 'ward_1F_0', name: 'Ward', x: 0, z: 0, width: 6, depth: 6, floorY: 0 },
        { id: 'lobby_1F_0', name: 'Lobby', x: 6, z: 0, width: 6, depth: 6, floorY: 0 },
      ],
      walls: [],
      doors: [],
      covers: [
        { x: -1, z: 0, width: 2.0, height: 0.6, depth: 1.0, y: 0, prop: 'bed' },
        { x: 1, z: 0, width: 2.0, height: 0.6, depth: 1.0, y: 0, prop: 'bed' },
        { x: 0, z: 1.5, width: 1.6, height: 0.6, depth: 0.8, y: 0, prop: 'bathtub' },
        { x: 6, z: 0, width: 1.5, height: 0.9, depth: 0.7, y: 0, prop: 'desk' },
      ],
      entities: [{ id: 'sus1', type: 'suspect', x: 0, z: 0, y: 0 }],
      floors: [],
      stairs: [],
      windows: [],
      items: [],
      allies: [],
    };

    const { issues } = analyzeGeneratedMap(map);
    const mismatches = issues.filter((i) => i.code === 'MOTIF_FURNITURE_MISMATCH');
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]?.severity).toBe('warning');
    expect(mismatches[0]?.roomId).toBe('ward_1F_0');
    expect(mismatches[0]?.floorY).toBe(0);
    expect(mismatches[0]?.message).toContain('bed');
    expect(mismatches[0]?.message).toContain('bathtub');

    // Residence motif should not trigger MOTIF_FURNITURE_MISMATCH
    const residential = analyzeGeneratedMap({ ...map, motif: 'residence' });
    expect(residential.issues.some((i) => i.code === 'MOTIF_FURNITURE_MISMATCH')).toBe(false);
  });
});
