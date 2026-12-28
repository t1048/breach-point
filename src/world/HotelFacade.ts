import * as GFX from '../gfx';
import type { MapData } from '../core/types';
import type { TextureLibrary } from './Materials';
import { box, cyl, type SceneMat } from './Scenery';

/** 庇の下面の高さ。1 層の窓の上端（2.5m）より上に置く */
const CANOPY_Y = 2.62;
const CANOPY_W = 4.4;
const CANOPY_D = 1.7;

/**
 * ホテルの正面玄関の庇と、光る「HOTEL」の看板。見た目だけで当たりは持たない。
 * 2 層の窓（下端 4.3m）より下に収めるので、窓や屋上の突入口とは重ならない。
 */
export function addHotelFacade(
  root: GFX.Object3D,
  map: MapData,
  textures: TextureLibrary,
  mat: SceneMat,
  keep: (m: GFX.Material) => void,
): void {
  const door = map.doors.find((d) => d.double === true && (d.y ?? 0) === 0);
  if (!door) return;
  // 扉の法線のうち、屋内の部屋が無い側が外
  const rad = ((door.yaw ?? 0) * Math.PI) / 180;
  const nx = Math.round(Math.sin(rad));
  const nz = Math.round(Math.cos(rad));
  const indoor = (x: number, z: number): boolean =>
    map.rooms.some((r) => !r.outdoor && (r.floorY ?? 0) === 0 && Math.abs(x - r.x) < r.width / 2 && Math.abs(z - r.z) < r.depth / 2);
  const out = indoor(door.x + nx * 0.6, door.z + nz * 0.6) ? -1 : 1;

  const g = new GFX.Group();
  g.name = 'hotel-facade';
  g.position.set(door.x, 0, door.z);
  // ローカルの +Z が外向き
  g.rotation.y = Math.atan2(nx * out, nz * out);

  const roof = mat('fabric', 0x8a2a24);
  const trim = mat('metal', 0xd8b060);
  const rod = mat('metal', 0x3a3632);
  const lamp = new GFX.MeshBasicMaterial({ color: 0xffe2a8 });
  keep(lamp);

  const z = 0.1 + CANOPY_D / 2;
  box(g, roof, CANOPY_W, 0.16, CANOPY_D, 0, CANOPY_Y + 0.08, z);
  box(g, trim, CANOPY_W + 0.08, 0.07, 0.07, 0, CANOPY_Y + 0.04, 0.1 + CANOPY_D);
  for (const s of [-1, 1]) {
    box(g, trim, 0.07, 0.07, CANOPY_D, s * (CANOPY_W / 2), CANOPY_Y + 0.04, z);
    // 吊り材
    const tie = new GFX.Group();
    tie.position.set(s * (CANOPY_W / 2 - 0.2), CANOPY_Y + 0.55, 0.1 + CANOPY_D * 0.4);
    tie.rotation.x = Math.atan2(CANOPY_D * 0.8, 0.8);
    cyl(tie, rod, 0.022, Math.hypot(CANOPY_D * 0.8, 0.8), 0, 0, 0);
    g.add(tie);
    // 庇の下の灯り
    box(g, lamp, 0.3, 0.03, 0.3, s * 1.2, CANOPY_Y - 0.01, z);
  }

  const signMap = textures.getDecal('hotel_sign') as GFX.CanvasTexture | undefined;
  const signMat = new GFX.MeshBasicMaterial({ ...(signMap ? { map: signMap } : {}), color: 0xffffff });
  keep(signMat);
  box(g, rod, 3.3, 0.82, 0.1, 0, CANOPY_Y + 0.6, 0.1 + CANOPY_D - 0.12);
  const face = new GFX.Mesh(new GFX.PlaneGeometry(3.2, 0.74), signMat);
  face.position.set(0, CANOPY_Y + 0.6, 0.1 + CANOPY_D - 0.06);
  g.add(face);

  g.traverse((obj) => {
    obj.castShadow = false;
    obj.userData.noShadow = true;
  });
  root.add(g);
}
