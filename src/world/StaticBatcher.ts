import * as GFX from '../gfx';

/**
 * 静的メッシュのドローコール削減。
 *
 * root 配下の（skip されない）不透明メッシュを、root ローカル座標へ焼き込んで
 * 「マテリアルの見た目シグネチャ × 空間セル」ごとに 1 メッシュへ統合する。
 * マテリアルの color は頂点カラーへ移すため、色違いだけのメッシュも同じバッチにまとまる。
 * セル分割は統合後もフラスタムカリングが効くようにするため。
 *
 * 前提: 統合対象のメッシュは以後 transform / material を変更しないこと。
 */
export interface BatchOptions {
  /** true を返したオブジェクトはその子孫ごと統合対象外（動くドア板など）。 */
  skip?: (obj: GFX.Object3D) => boolean;
  /** 空間セルの一辺（m）。0 以下でセル分割しない。 */
  cellSize?: number;
  /** 呼び出し側で共有する頂点カラー統合マテリアルプール。 */
  materialPool?: Map<string, GFX.Material>;
}

type Std = GFX.MeshStandardMaterial;

const WHITE = new GFX.Color(1, 1, 1);

function signature(m: Std): string {
  return [
    m.type,
    m.map?.uuid ?? '-',
    m.bumpMap?.uuid ?? '-',
    m.roughnessMap?.uuid ?? '-',
    m.roughness.toFixed(3),
    m.metalness.toFixed(3),
    m.side,
    m.emissive?.getHexString() ?? '-',
    m.emissiveIntensity,
  ].join('|');
}

function batchable(mesh: GFX.Mesh): mesh is GFX.Mesh<GFX.BufferGeometry, Std> {
  if ((mesh as GFX.InstancedMesh).isInstancedMesh) return false;
  const m = mesh.material;
  if (!(m instanceof GFX.MeshStandardMaterial) && !(m instanceof GFX.MeshBasicMaterial)) return false;
  if (m.transparent || m.opacity < 1 || m.vertexColors) return false;
  if (!mesh.visible) return false;
  return mesh.geometry.attributes.position !== undefined && mesh.geometry.attributes.normal !== undefined;
}

function signatureOf(m: GFX.Material): string {
  if (m instanceof GFX.MeshBasicMaterial) return ['basic', m.map?.uuid ?? '-', m.side].join('|');
  return signature(m as Std);
}

/** root ローカル空間へ焼き込み、position/normal/uv/color だけを持つ index 付きジオメトリにする。 */
function bake(mesh: GFX.Mesh, toRoot: GFX.Matrix4, color: GFX.Color): GFX.BufferGeometry {
  const src = mesh.geometry;
  const g = new GFX.BufferGeometry();
  g.setAttribute('position', src.attributes.position!.clone());
  g.setAttribute('normal', src.attributes.normal!.clone());
  const count = src.attributes.position!.count;
  g.setAttribute(
    'uv',
    src.attributes.uv ? src.attributes.uv.clone() : new GFX.Float32BufferAttribute(new Float32Array(count * 2), 2),
  );
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new GFX.Float32BufferAttribute(colors, 3));
  let index: number[] | ArrayLike<number>;
  if (src.index) index = src.index.array;
  else index = Array.from({ length: count }, (_, i) => i);
  const idx = Array.from(index);
  // 鏡像変換（行列式 < 0）は巻き順が反転するので戻す
  if (toRoot.determinant() < 0) {
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const t = idx[i + 1]!;
      idx[i + 1] = idx[i + 2]!;
      idx[i + 2] = t;
    }
  }
  g.setIndex(idx);
  // drawRange / groups を持つものは対象外にしているので全範囲を焼き込む
  g.applyMatrix4(toRoot);
  return g;
}

interface BatchGroup {
  material: GFX.Material;
  matSig: string;
  noShadow: boolean;
  meshes: GFX.Mesh[];
}

/**
 * root 配下の静的メッシュを統合する。元メッシュは取り除き、ジオメトリを破棄する
 * （元マテリアルは統合済みメッシュの所有にはならないので、呼び出し側の管理のまま残る）。
 * 戻り値は追加した統合メッシュ数と、取り除いた元メッシュ数。
 */
export function batchStaticMeshes(
  root: GFX.Object3D,
  opts: BatchOptions | number = {},
  materialPool?: Map<string, GFX.Material>,
): { batches: number; removed: number } {
  const options: BatchOptions = typeof opts === 'number' ? { cellSize: opts } : opts;
  const cell = options.cellSize ?? 0;
  const skip = options.skip;
  root.updateWorldMatrix(true, true);
  const rootInv = new GFX.Matrix4().copy(root.matrixWorld).invert();
  const groups = new Map<string, BatchGroup>();
  const center = new GFX.Vector3();

  const visit = (obj: GFX.Object3D, parentNoShadow: boolean): void => {
    if (obj !== root && skip?.(obj)) return;
    if (!obj.visible) return;
    const noShadow = parentNoShadow || Boolean(obj.userData.noShadow);
    const mesh = obj as GFX.Mesh;
    if (mesh.isMesh && batchable(mesh)) {
      const material = mesh.material as GFX.Material;
      const matSig = signatureOf(material);
      let key = `${matSig}|ns:${noShadow ? 1 : 0}`;
      if (cell > 0) {
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        center.copy(mesh.geometry.boundingSphere!.center).applyMatrix4(mesh.matrixWorld).applyMatrix4(rootInv);
        key += `@${Math.floor(center.x / cell)},${Math.floor(center.y / cell)},${Math.floor(center.z / cell)}`;
      }
      let gr = groups.get(key);
      if (!gr) groups.set(key, (gr = { material, matSig, noShadow, meshes: [] }));
      gr.meshes.push(mesh);
    }
    for (const c of obj.children) visit(c, noShadow);
  };
  visit(root, Boolean(root.userData.noShadow));

  let batches = 0;
  let removed = 0;
  const removedGeos = new Set<GFX.BufferGeometry>();
  const removedMats = new Set<GFX.Material>();
  const mats = materialPool ?? options.materialPool ?? new Map<string, GFX.Material>();
  const toRoot = new GFX.Matrix4();
  for (const [, gr] of groups) {
    if (gr.meshes.length < 2) continue;
    const geos: GFX.BufferGeometry[] = [];
    for (const mesh of gr.meshes) {
      toRoot.multiplyMatrices(rootInv, mesh.matrixWorld);
      const c = (mesh.material as GFX.MeshStandardMaterial).color ?? WHITE;
      geos.push(bake(mesh, toRoot, c));
    }
    const merged = GFX.mergeGeometries(geos);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    let mat = mats.get(gr.matSig);
    if (!mat) {
      const srcMat = gr.material as Std;
      if (srcMat.map === undefined) srcMat.map = null;
      mat = gr.material.clone();
      (mat as GFX.MeshStandardMaterial).color.set(0xffffff);
      mat.vertexColors = true;
      mats.set(gr.matSig, mat);
    }
    const out = new GFX.Mesh(merged, mat);
    out.name = 'static-batch';
    if (gr.noShadow) {
      out.castShadow = false;
      out.receiveShadow = true;
      out.userData.noShadow = true;
    }
    out.updateMatrix();
    out.matrixAutoUpdate = false;
    root.add(out);
    batches++;
    for (const mesh of gr.meshes) {
      // 子を持つメッシュ（照明ハウジング等）は子を残すため、空の Group に置き換える
      if (mesh.children.length > 0) {
        const holder = new GFX.Group();
        holder.position.copy(mesh.position);
        holder.quaternion.copy(mesh.quaternion);
        holder.scale.copy(mesh.scale);
        holder.updateMatrix();
        holder.matrixAutoUpdate = false;
        mesh.parent?.add(holder);
        for (const ch of [...mesh.children]) holder.add(ch);
      }
      mesh.removeFromParent();
      removedGeos.add(mesh.geometry);
      removedMats.add(mesh.material as GFX.Material);
      removed++;
    }
  }

  // バッチ化後に空になった Group 殻（ライト・door-pivot*・skip 対象以外）を除去する
  const pruneEmptyGroups = (obj: GFX.Object3D): void => {
    for (let i = obj.children.length - 1; i >= 0; i--) {
      pruneEmptyGroups(obj.children[i]!);
    }
    if (
      obj !== root &&
      (obj as GFX.Group).isGroup &&
      !(obj as GFX.Light).isLight &&
      obj.children.length === 0 &&
      !obj.name.startsWith('door-pivot') &&
      !skip?.(obj)
    ) {
      obj.removeFromParent();
    }
  };
  pruneEmptyGroups(root);

  // 残ったメッシュが共有していないものだけ解放する（テクスチャや userData.shared マテリアルは触らない）
  root.traverse((o) => {
    const m = o as GFX.Mesh;
    if (!m.isMesh) return;
    removedGeos.delete(m.geometry);
    const mat = m.material;
    removedMats.delete(mat);
  });
  for (const g of removedGeos) g.dispose();
  for (const m of removedMats) {
    if (!m.userData.shared) m.dispose();
  }
  return { batches, removed };
}
