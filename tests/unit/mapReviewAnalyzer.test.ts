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
  });
});
