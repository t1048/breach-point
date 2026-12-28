import type { MapData, MotifId } from '../../src/core/types';

export interface MapReviewIssue {
  severity: 'warning' | 'error';
  code: string;
  message: string;
  roomId?: string;
  floorY?: number;
}

export interface MapReviewStats {
  floorCount: number;
  floorLevels: number[];
  roomCount: number;
  outdoorRoomCount: number;
  totalRoomArea: number;
  footprintWidth: number;
  footprintDepth: number;
  doorCount: number;
  lockedDoorCount: number;
  doubleDoorCount: number;
  windowCount: number;
  stairCount: number;
  coverCount: number;
  suspectCount: number;
  civilianCount: number;
  allyCount: number;
  itemCount: number;
  /** 立てこもりの陣形の数・その目標・盾の数 */
  siegeFormationCount?: number;
  siegeTarget?: number;
  siegePropCount?: number;
  /** 盾の裏へ移した容疑者の数 */
  siegePostCount?: number;
}

export interface MapReviewBreaker {
  x: number;
  y: number;
  z: number;
  floorY: number;
  roomId: string;
  roomName: string;
}

export interface MapReviewRecord {
  id: string;
  kind: 'fixed' | 'random';
  label: string;
  stageId: string;
  stageName: string;
  generatorId: string;
  motifId?: MotifId | string;
  seed: number;
  status: 'ok' | 'warning' | 'error';
  durationMs: number;
  map?: MapData;
  stats?: MapReviewStats;
  issues: MapReviewIssue[];
  breaker?: MapReviewBreaker | null;
  errorMessage?: string;
  errorStack?: string;
}

export interface MapReviewBundle {
  version: 1;
  generatedAt: string;
  records: MapReviewRecord[];
}

export interface FixedSeedPreset {
  label: string;
  stageId: string;
  generatorId?: string;
  motifId?: MotifId;
  seed: number;
}
