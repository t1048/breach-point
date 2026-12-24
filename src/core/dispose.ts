import * as GFX from '../gfx';

function disposeMaterial(material: GFX.Material): void {
  if (material.userData.shared === true) return;
  for (const value of Object.values(material)) {
    if (value instanceof GFX.Texture) {
      if (value.userData.shared === true) continue;
      value.dispose();
    }
  }
  material.dispose();
}

/** Object3D 配下の geometry / material / texture を再帰的に解放し、親から取り除く。 */
export function disposeObject(root: GFX.Object3D): void {
  root.traverse((obj) => {
    if ((obj as GFX.Light).isLight) {
      (obj as GFX.Light).dispose?.();
    }
    const mesh = obj as GFX.Mesh;
    if (mesh.geometry && mesh.geometry.userData.shared !== true) mesh.geometry.dispose();
    const mat = mesh.material as GFX.Material | GFX.Material[] | undefined;
    if (mat) {
      if (Array.isArray(mat)) mat.forEach(disposeMaterial);
      else disposeMaterial(mat);
    }
  });
  root.removeFromParent();
}
