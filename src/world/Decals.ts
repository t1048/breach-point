import * as GFX from '../gfx';
import type { BoxDef, MapData, RoomDef } from '../core/types';
import type { TextureLibrary } from './Materials';
import { motifById, type DecalKind, type MotifDef } from './Motif';
import { Rng } from './generator/Rng';

const MAX_DECALS = 36;

const FLOOR_KINDS: ReadonlySet<DecalKind> = new Set(['blood', 'dirt', 'scuff', 'hazard', 'stripe']);
const WALL_KINDS: ReadonlySet<DecalKind> = new Set([
  'poster', 'graffiti', 'sign', 'vault', 'medcross', 'stripe', 'hazard', 'scuff',
]);

interface DecalBucket {
  geos: GFX.BufferGeometry[];
  hasSign: boolean;
}

const _pos = new GFX.Vector3();
const _euler = new GFX.Euler();
const _quat = new GFX.Quaternion();
const _one = new GFX.Vector3(1, 1, 1);
const _mat4 = new GFX.Matrix4();

function addBakedDecal(
  buckets: Map<GFX.Material, DecalBucket>,
  mat: GFX.Material,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  isSign = false,
): void {
  const geo = new GFX.PlaneGeometry(w, h);
  _pos.set(x, y, z);
  _euler.set(rx, ry, rz);
  _quat.setFromEuler(_euler);
  _mat4.compose(_pos, _quat, _one);
  geo.applyMatrix4(_mat4);
  let bucket = buckets.get(mat);
  if (!bucket) {
    bucket = { geos: [], hasSign: false };
    buckets.set(mat, bucket);
  }
  bucket.geos.push(geo);
  if (isSign) bucket.hasSign = true;
}

/**
 * 部屋の床と壁にモチーフ用デカールを貼る。コライダは足さない。
 * テクスチャは TextureLibrary にキャッシュし、種類ごとにマテリアル・メッシュを共有統合する。
 */
export function addMotifDecals(
  root: GFX.Object3D,
  map: MapData,
  textures: TextureLibrary,
  keep: (material: GFX.Material) => void,
): void {
  if (!map.motif || map.motif === 'residence' || map.seed === undefined) return;
  const motif = motifById(map.motif);
  const rng = new Rng((map.seed ^ 0x51edec01) >>> 0);
  const floorMats = new Map<DecalKind, GFX.MeshStandardMaterial>();
  const wallMats = new Map<DecalKind, GFX.MeshStandardMaterial>();
  const buckets = new Map<GFX.Material, DecalBucket>();

  const matOfFloor = (kind: DecalKind): GFX.MeshStandardMaterial => {
    const hit = floorMats.get(kind);
    if (hit) return hit;
    const decalMap = textures.getDecal(kind) as GFX.CanvasTexture | undefined;
    const m = new GFX.MeshStandardMaterial({
      ...(decalMap ? { map: decalMap } : {}),
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      roughness: 0.9,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    floorMats.set(kind, m);
    keep(m);
    return m;
  };
  const matOfWall = (kind: DecalKind): GFX.MeshStandardMaterial => {
    const hit = wallMats.get(kind);
    if (hit) return hit;
    const decalMap = textures.getDecal(kind) as GFX.CanvasTexture | undefined;
    const m = new GFX.MeshStandardMaterial({
      ...(decalMap ? { map: decalMap } : {}),
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      roughness: 0.9,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    wallMats.set(kind, m);
    keep(m);
    return m;
  };

  let placed = 0;
  const rooms = map.rooms.filter((r) => !r.outdoor && r.width > 1.8 && r.depth > 1.8);
  for (const room of rooms) {
    if (placed >= MAX_DECALS) break;
    if (rng.chance(0.45)) {
      if (addFloorDecal(buckets, room, map, motif, rng, matOfFloor)) placed++;
    }
    if (placed < MAX_DECALS && rng.chance(0.5)) {
      if (addWallDecal(buckets, room, map, motif, rng, matOfWall)) placed++;
    }
  }
  // ホテルは玄関の庇に光る看板を出すので、外壁の貼り札は付けない
  if (map.motif !== 'hotel') addFacadeSign(buckets, map, motif, matOfWall);

  for (const [mat, bucket] of buckets) {
    let geo: GFX.BufferGeometry | null;
    if (bucket.geos.length === 1) {
      geo = bucket.geos[0]!;
    } else {
      geo = GFX.mergeGeometries(bucket.geos);
      for (const g of bucket.geos) g.dispose();
    }
    if (!geo) continue;
    const mesh = new GFX.Mesh(geo, mat);
    mesh.name = bucket.hasSign ? 'decal-sign' : 'decal';
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
}

/** 黄黒の警告の帯・シール。客用の部屋には出さない */
const WARNING_KINDS: ReadonlySet<DecalKind> = new Set(['hazard', 'stripe']);
const allowedIn = (room: RoomDef, kind: DecalKind): boolean => room.zone !== 'guest' || !WARNING_KINDS.has(kind);

function pickFloorKind(motif: MotifDef, room: RoomDef, rng: Rng): DecalKind | undefined {
  const pool = motif.decals.filter((k) => FLOOR_KINDS.has(k) && allowedIn(room, k));
  if (pool.length === 0) return undefined;
  return rng.pick(pool) ?? pool[0];
}

function pickWallKind(motif: MotifDef, room: RoomDef, rng: Rng): DecalKind | undefined {
  const pool = motif.decals.filter((k) => WALL_KINDS.has(k) && allowedIn(room, k));
  if (pool.length === 0) return undefined;
  return rng.pick(pool) ?? pool[0];
}

function addFloorDecal(
  buckets: Map<GFX.Material, DecalBucket>,
  room: RoomDef,
  map: MapData,
  motif: MotifDef,
  rng: Rng,
  matOf: (kind: DecalKind) => GFX.Material,
): boolean {
  const kind = pickFloorKind(motif, room, rng);
  if (!kind) return false;
  const w = 0.4 + rng.next() * 0.5;
  const d = kind === 'stripe' || kind === 'hazard' ? 0.25 + rng.next() * 0.45 : 0.25 + rng.next() * 0.45;
  const ix = room.width / 2 - 0.7;
  const iz = room.depth / 2 - 0.7;
  const rz = rng.next() * Math.PI * 2;
  const px = room.x + (rng.next() - 0.5) * Math.max(0.2, ix * 1.2);
  const pz = room.z + (rng.next() - 0.5) * Math.max(0.2, iz * 1.2);
  const spawn = map.playerSpawn;
  if (Math.hypot(px - spawn.x, pz - spawn.z) < 1.5) return false;
  addBakedDecal(buckets, matOf(kind), w, d, px, (room.floorY ?? 0) + 0.025, pz, -Math.PI / 2, 0, rz);
  return true;
}

function facePlane(side: number, room: RoomDef): number {
  if (side === 0) return room.z - room.depth / 2;
  if (side === 1) return room.z + room.depth / 2;
  if (side === 2) return room.x - room.width / 2;
  return room.x + room.width / 2;
}

function distToFacePlane(wall: BoxDef, faceZ: number, axis: 'x' | 'z'): number {
  const lo = (axis === 'z' ? wall.z : wall.x) - (axis === 'z' ? wall.depth : wall.width) / 2;
  const hi = (axis === 'z' ? wall.z : wall.x) + (axis === 'z' ? wall.depth : wall.width) / 2;
  if (faceZ >= lo && faceZ <= hi) return 0;
  return Math.min(Math.abs(faceZ - lo), Math.abs(faceZ - hi));
}

function findWallAlongFace(
  walls: readonly BoxDef[],
  side: number,
  room: RoomDef,
  cx: number,
  cz: number,
  y: number,
  h: number,
  w: number,
): BoxDef | undefined {
  const face = facePlane(side, room);
  const axis: 'x' | 'z' = side < 2 ? 'x' : 'z';
  const along = side < 2 ? cx : cz;
  const marginH = w / 2 + 0.4;
  const y0 = y - h / 2;
  const y1 = y + h / 2;
  for (const wall of walls) {
    if (distToFacePlane(wall, face, axis === 'x' ? 'z' : 'x') > 0.35) continue;
    const wy = wall.y ?? 0;
    if (wy + wall.height < y0 || wy > y1) continue;
    const spanLo = (axis === 'x' ? wall.x : wall.z) - (axis === 'x' ? wall.width : wall.depth) / 2;
    const spanHi = (axis === 'x' ? wall.x : wall.z) + (axis === 'x' ? wall.width : wall.depth) / 2;
    if (spanHi < along - marginH || spanLo > along + marginH) continue;
    return wall;
  }
  return undefined;
}

function openingOverlapsDecal(
  map: MapData,
  side: number,
  room: RoomDef,
  cx: number,
  cz: number,
  y: number,
  w: number,
  h: number,
): boolean {
  const margin = w / 2 + 0.35;
  const along = side < 2 ? cx : cz;
  const cross = side < 2 ? cz : cx;
  const face = facePlane(side, room);
  const y0 = y - h / 2;
  const y1 = y + h / 2;
  const floorY = room.floorY ?? 0;

  const nearFace = (ox: number, oz: number): boolean => {
    const d = side < 2 ? Math.abs(oz - face) : Math.abs(ox - face);
    return d < 0.5;
  };

  for (const win of map.windows) {
    if (!nearFace(win.x, win.z)) continue;
    const walong = side < 2 ? win.x : win.z;
    if (Math.abs(walong - along) > margin) continue;
    const base = win.y ?? floorY;
    const wsill = base + win.sill;
    const wtop = wsill + win.height;
    if (wtop >= y0 && wsill <= y1) return true;
  }

  for (const door of map.doors) {
    if (!nearFace(door.x, door.z)) continue;
    const dalong = side < 2 ? door.x : door.z;
    if (Math.abs(dalong - along) > margin) continue;
    const base = door.y ?? floorY;
    const dtop = base + 2.1;
    if (dtop >= y0 && base <= y1) return true;
  }

  void cross;
  return false;
}

function addWallDecal(
  buckets: Map<GFX.Material, DecalBucket>,
  room: RoomDef,
  map: MapData,
  motif: MotifDef,
  rng: Rng,
  matOf: (kind: DecalKind) => GFX.Material,
): boolean {
  const picked = pickWallKind(motif, room, rng);
  if (!picked) return false;
  // 客用のポスター・看板は従業員エリアに出さず、注意書きの札にする
  const kind: DecalKind = room.zone === 'staff' && (picked === 'poster' || picked === 'sign') ? 'notice' : picked;
  const wide = kind === 'stripe' || kind === 'hazard' || kind === 'sign' || kind === 'poster' || kind === 'notice';
  const w = wide ? 0.7 + rng.next() * 0.4 : 0.55 + rng.next() * 0.35;
  const h = kind === 'stripe' || kind === 'hazard' ? 0.22 : 0.7 + rng.next() * 0.35;

  for (let attempt = 0; attempt < 3; attempt++) {
    const side = rng.int(0, 3);
    const y = (room.floorY ?? 0) + (kind === 'stripe' || kind === 'hazard' ? 0.35 : 1.35);
    const along = (rng.next() - 0.5) * (side < 2 ? room.width : room.depth) * 0.55;
    let cx = room.x;
    let cz = room.z;
    if (side === 0 || side === 1) cx += along;
    else cz += along;

    const wall = findWallAlongFace(map.walls, side, room, cx, cz, y, h, w);
    if (!wall) continue;
    if (openingOverlapsDecal(map, side, room, cx, cz, y, w, h)) continue;

    const gap = 0.015;
    if (side === 0) {
      addBakedDecal(buckets, matOf(kind), w, h, cx, y, wall.z + wall.depth / 2 + gap, 0, 0, 0);
    } else if (side === 1) {
      addBakedDecal(buckets, matOf(kind), w, h, cx, y, wall.z - wall.depth / 2 - gap, 0, Math.PI, 0);
    } else if (side === 2) {
      addBakedDecal(buckets, matOf(kind), w, h, wall.x + wall.width / 2 + gap, y, cz, 0, Math.PI / 2, 0);
    } else {
      addBakedDecal(buckets, matOf(kind), w, h, wall.x - wall.width / 2 - gap, y, cz, 0, -Math.PI / 2, 0);
    }
    return true;
  }
  return false;
}

/** 突入側から見える外壁に、モチーフ名の看板を 1 枚だけ貼る。 */
function addFacadeSign(
  buckets: Map<GFX.Material, DecalBucket>,
  map: MapData,
  motif: MotifDef,
  matOf: (kind: DecalKind) => GFX.Material,
): void {
  const spawn = map.playerSpawn;
  let best: BoxDef | undefined;
  let bestD = Infinity;
  for (const w of map.walls) {
    if (w.material !== motif.exteriorTex) continue;
    if (w.height < 1.6) continue;
    const d = Math.hypot(w.x - spawn.x, w.z - spawn.z);
    if (d < bestD) {
      bestD = d;
      best = w;
    }
  }
  if (!best || bestD > 28) return;
  const thinX = best.width < best.depth;
  const y = (best.y ?? 0) + Math.min(best.height - 0.4, 2.35);
  const gap = 0.06;
  if (thinX) {
    const sign = spawn.x >= best.x ? 1 : -1;
    addBakedDecal(
      buckets,
      matOf('sign'),
      1.7,
      0.62,
      best.x + sign * (best.width / 2 + gap),
      y,
      best.z,
      0,
      sign > 0 ? Math.PI / 2 : -Math.PI / 2,
      0,
      true,
    );
  } else {
    const sign = spawn.z >= best.z ? 1 : -1;
    addBakedDecal(
      buckets,
      matOf('sign'),
      1.7,
      0.62,
      best.x,
      y,
      best.z + sign * (best.depth / 2 + gap),
      0,
      sign > 0 ? 0 : Math.PI,
      0,
      true,
    );
  }
}