import * as THREE from 'three';

/**
 * ドア・ブービートラップの共通 3D モデル（SWAT モード / 容疑者モード / 解放演出で同じ見た目を使う）。
 *
 * 仕掛けは「仕掛けた側（守る側）」の片面だけにある:
 * - 戸当たり側（ラッチ側）の床際に、テープで巻いたパイプ爆弾
 * - 爆弾の起爆ピンから扉板の戸先（ラッチ側の端）の下部へ張ったトリップワイヤー（大きく開けると引かれて起爆。
 *   少し開ける程度は遊びがあり、ワイヤーが隙間を横切って見える）
 * - 起爆装置の小さな赤 LED（点滅はしない）
 * 反対側（攻める側）からは扉に何も見えない。気付くには扉を少し開けて隙間を覗く（ワイヤーの遊びの範囲なら起爆しない）か、
 * オプティワンドが要る（隊員のドアチェックは突入モードに応じてどちらかで行う）。
 *
 * ローカル座標: 原点 = ドア中心の敷居高さ、+X = ラッチ側（Door.axis 方向）、+Z = Door.normal 方向。
 * グループの rotation.y = atan2(normalX, normalZ) でワールドへ合わせる。
 */

export interface TrapModelOptions {
  /** 開口幅(m) */
  width: number;
  /** 両開きドアか（ワイヤーの取り付け位置が変わる） */
  double?: boolean;
  /** 仕掛けがある面（+1 = Door.normal 側, -1 = 反対側） */
  side: 1 | -1;
}

/** 扉面から爆弾までの距離（壁の厚みの半分より外に出す） */
export const TRAP_CHARGE_OFFSET = 0.2;
/** 爆弾の中心の高さ（敷居から） */
export const TRAP_CHARGE_Y = 0.07;

/** ジオメトリ・マテリアルを共有してトラップのメッシュを作る。 */
export class TrapModelKit {
  private readonly pipeGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.26, 12);
  private readonly capGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.03, 12);
  private readonly tapeGeo = new THREE.CylinderGeometry(0.039, 0.039, 0.035, 12);
  private readonly boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly ledGeo = new THREE.SphereGeometry(1, 8, 6);
  private readonly pipeMat = new THREE.MeshStandardMaterial({ color: 0x4a5236, roughness: 0.75, metalness: 0.2 });
  private readonly capMat = new THREE.MeshStandardMaterial({ color: 0x2c2e30, roughness: 0.45, metalness: 0.7 });
  private readonly tapeMat = new THREE.MeshStandardMaterial({ color: 0x6f6f6a, roughness: 0.95 });
  private readonly boxMat = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.6 });
  private readonly ledMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
  private readonly wireMat = new THREE.MeshBasicMaterial({ color: 0xb9b2a2 });

  build(o: TrapModelOptions): THREE.Group {
    const g = new THREE.Group();
    g.name = 'doorTrapModel';
    const s = o.side;
    const half = o.width / 2;
    const z = s * TRAP_CHARGE_OFFSET;
    const cx = half + 0.18;
    const y = TRAP_CHARGE_Y;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, yy: number, zz: number, sx = 1, sy = 1, sz = 1): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yy, zz);
      m.scale.set(sx, sy, sz);
      m.castShadow = false;
      m.userData.noShadow = true;
      g.add(m);
      return m;
    };
    // パイプ爆弾（扉と平行に寝かせる）
    const pipe = add(this.pipeGeo, this.pipeMat, cx, y, z);
    pipe.rotation.z = Math.PI / 2;
    for (const e of [-1, 1]) {
      const cap = add(this.capGeo, this.capMat, cx + e * 0.14, y, z);
      cap.rotation.z = Math.PI / 2;
    }
    for (const e of [-0.06, 0.06]) {
      const tape = add(this.tapeGeo, this.tapeMat, cx + e, y, z);
      tape.rotation.z = Math.PI / 2;
    }
    // 起爆装置（小箱 + 赤 LED）
    add(this.boxGeo, this.boxMat, cx, y + 0.055, z, 0.07, 0.03, 0.05);
    add(this.ledGeo, this.ledMat, cx + 0.022, y + 0.073, z, 0.009, 0.009, 0.009);
    // トリップワイヤー: 起爆ピン → 扉板の下端（ラッチ寄り）。扉を少し開けると隙間を横切って張る
    const wire = add(this.boxGeo, this.wireMat, 0, 0, 0, 0.004, 0.004, 1);
    // 扉板側の留め具
    const clip = add(this.boxGeo, this.capMat, 0, 0, 0, 0.025, 0.025, 0.012);
    const data: TrapWireData = { wire, clip, from: new THREE.Vector3(cx - 0.15, y + 0.01, z), width: o.width, double: o.double === true, side: s };
    g.userData.trapWire = data;
    setTrapLeafAngle(g, 0, 1);
    return g;
  }

  dispose(): void {
    this.pipeGeo.dispose();
    this.capGeo.dispose();
    this.tapeGeo.dispose();
    this.boxGeo.dispose();
    this.ledGeo.dispose();
    this.pipeMat.dispose();
    this.capMat.dispose();
    this.tapeMat.dispose();
    this.boxMat.dispose();
    this.ledMat.dispose();
    this.wireMat.dispose();
  }
}

interface TrapWireData {
  wire: THREE.Mesh;
  clip: THREE.Mesh;
  from: THREE.Vector3;
  width: number;
  double: boolean;
  side: 1 | -1;
}

const WIRE_ANCHOR_Y = 0.14;
const tmpDir = new THREE.Vector3();
const tmpTo = new THREE.Vector3();
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * 扉板の開き角に合わせてワイヤーの留め具（扉板側）を動かす。
 * swingSign: 扉板が開く向き（+1 = Door.normal 側へ開く）。
 */
export function setTrapLeafAngle(g: THREE.Object3D, angleDeg: number, swingSign: number): void {
  const d = g.userData.trapWire as TrapWireData | undefined;
  if (!d) return;
  const a = (angleDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const ss = swingSign >= 0 ? 1 : -1;
  // 扉板の戸先（ラッチ側の端）の、仕掛け側の角に留める（開いても扉板を貫通しない）
  const faceOff = d.side * 0.026;
  if (d.double) {
    // 右扉（ヒンジ +X 端）の召し合わせ側の端
    const len = d.width / 2 - 0.03;
    tmpTo.set(d.width / 2 - len * c + faceOff * ss * sn, WIRE_ANCHOR_Y, ss * len * sn + faceOff * c);
  } else {
    // 単開き（ヒンジ -X 端）の戸先
    const len = d.width - 0.03;
    tmpTo.set(-d.width / 2 + len * c - faceOff * ss * sn, WIRE_ANCHOR_Y, ss * len * sn + faceOff * c);
  }
  tmpDir.copy(tmpTo).sub(d.from);
  const len = Math.max(0.01, tmpDir.length());
  d.wire.position.copy(d.from).addScaledVector(tmpDir, 0.5);
  d.wire.scale.z = len;
  // lookAt はワールド座標を前提にするため使わず、ローカルの +Z をワイヤー方向へ向ける
  d.wire.quaternion.setFromUnitVectors(Z_AXIS, tmpDir.divideScalar(len));
  d.clip.position.copy(tmpTo);
  d.clip.rotation.y = -ss * a;
}

/** ドアに対して、点 (x, z) がどちらの面にあるか（+1 = normal 側）。 */
export function doorSideOf(door: { centerX: number; centerZ: number; normalX: number; normalZ: number }, x: number, z: number): 1 | -1 {
  return (x - door.centerX) * door.normalX + (z - door.centerZ) * door.normalZ >= 0 ? 1 : -1;
}
