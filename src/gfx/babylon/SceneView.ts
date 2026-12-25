import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Camera as BCamera } from '@babylonjs/core/Cameras/camera';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix as BMatrix, Vector3 as BVector3 } from '@babylonjs/core/Maths/math.vector';
import { Geometry } from '@babylonjs/core/Meshes/geometry';
import { Mesh as BMesh } from '@babylonjs/core/Meshes/mesh';
import type { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import type { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import type { Engine } from '@babylonjs/core/Engines/engine';
import { Scene as BScene } from '@babylonjs/core/scene';
import type { Camera } from '../camera';
import type { BufferGeometry, GeometryAttributes } from '../geometry';
import type { Light } from '../light';
import { DoubleSide, type Material, type SpriteMaterial } from '../material';
import { Matrix4 } from '../math';
import type { InstancedMesh, Mesh, Points, Sprite } from '../mesh';
import type { Object3D, Scene } from '../object3d';
import { PlaneGeometry } from '../shapes';
import type { FrameBlock } from './FrameBlock';
import { ShadowMaps, type ShadowCaster } from './ShadowMaps';
import { SurfaceMaterial, createDepthMaterial, surfaceKey } from './SurfaceMaterial';
import type { TextureStore } from './TextureStore';

/** シーン側のカメラの行列をそのまま使う Babylon.js のカメラ */
class MatrixCamera extends BCamera {
  private readonly view = new BMatrix();
  private readonly proj = new BMatrix();

  constructor(scene: BScene) {
    super('view', BVector3.Zero(), scene, true);
    this.freezeProjectionMatrix(this.proj);
  }
  follow(cam: Camera): void {
    BMatrix.FromArrayToRef(cam.matrixWorldInverse.elements, 0, this.view);
    BMatrix.FromArrayToRef(cam.projectionMatrix.elements, 0, this.proj);
    this.layerMask = cam.layers.mask;
  }
  override _isSynchronizedViewMatrix(): boolean {
    return false;
  }
  override _getViewMatrix(): BMatrix {
    return this.view;
  }
}

interface GeometryEntry {
  gpu: Geometry;
  version: number;
  attrVersion: number;
  release: () => void;
}
interface MaterialEntry {
  key: string;
  /** [影を受けない, 影を受ける] */
  variants: [SurfaceMaterial | null, SurfaceMaterial | null];
  pulled: number;
  release: () => void;
}
interface Node {
  mesh: BMesh;
  world: BMatrix;
  worldVersion: number;
  geometry: Geometry | null;
  instanceVersion: number;
  frame: number;
}

const ATTRIBUTE_KINDS: [keyof GeometryAttributes, string][] = [
  ['position', VertexBuffer.PositionKind],
  ['normal', VertexBuffer.NormalKind],
  ['uv', VertexBuffer.UVKind],
  ['color', VertexBuffer.ColorKind],
];
/** 見えなくなった物体がシーンから外れたかを調べる間隔（フレーム） */
const SWEEP_FRAMES = 90;

function attributeVersion(g: BufferGeometry): number {
  let n = 0;
  for (const [name] of ATTRIBUTE_KINDS) n += g.attributes[name]?.version ?? 0;
  return n + (g.index?.version ?? 0);
}

/**
 * シーンの記述（Scene）1 つを Babylon.js のシーンへ写して描く。
 * 記述側が正本で、ここは毎フレーム差分だけを反映する。Babylon.js 側の値を記述へ書き戻すことはない。
 */
export class SceneView {
  readonly scene: BScene;
  private readonly camera: MatrixCamera;
  private readonly nodes = new Map<Object3D, Node>();
  private readonly geometries = new Map<BufferGeometry, GeometryEntry>();
  private readonly materials = new Map<Material, MaterialEntry>();
  private readonly shadows: ShadowMaps;
  private readonly depthMaterials: [ShaderMaterial, ShaderMaterial];
  private readonly spritePlane = new PlaneGeometry(1, 1);
  private readonly lights: Light[] = [];
  private readonly casters: ShadowCaster[] = [];
  private frame = 0;

  constructor(
    engine: Engine,
    private readonly source: Scene,
    private readonly textures: TextureStore,
    private readonly block: FrameBlock,
  ) {
    const s = new BScene(engine, { useGeometryUniqueIdsMap: true, useMaterialMeshMap: false, useClonedMeshMap: false });
    s.detachControl();
    s.useRightHandedSystem = true;
    s.skipPointerMovePicking = true;
    s.lightsEnabled = false;
    s.fogEnabled = false;
    s.shadowsEnabled = false;
    s.postProcessesEnabled = false;
    s.particlesEnabled = false;
    s.spritesEnabled = false;
    s.clearColor = new Color4(0, 0, 0, 0);
    this.scene = s;
    this.camera = new MatrixCamera(s);
    s.activeCamera = this.camera;
    this.shadows = new ShadowMaps(s);
    this.depthMaterials = [createDepthMaterial(s, false), createDepthMaterial(s, true)];
  }

  get geometryCount(): number {
    return this.geometries.size;
  }

  render(
    camera: Camera,
    options: { target: RenderTargetTexture | null; overlay: boolean; exposure: number; targetWidth: number; targetHeight: number; shadows: boolean },
  ): void {
    this.sync(camera);
    this.camera.follow(camera);
    const set = this.shadows.update(this.lights, this.casters, options.shadows);
    const maps = this.shadows.bindings(set);
    for (const e of this.materials.values()) e.variants[1]?.bindShadows(maps);
    const direct = options.target === null;
    this.block.update(this.source, camera, this.lights, set, {
      direct,
      exposure: options.exposure,
      targetWidth: options.targetWidth,
      targetHeight: options.targetHeight,
    });
    const s = this.scene;
    const bg = this.source.background;
    if (bg) {
      // 画面へ直接描くときは背景も sRGB で塗る（トーンマップは掛けない）
      const hex = bg.getHex();
      if (direct) s.clearColor.set(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, 1);
      else s.clearColor.set(bg.r, bg.g, bg.b, 1);
    }
    s.autoClear = !options.overlay;
    s.autoClearDepthAndStencil = true;
    this.camera.outputRenderTarget = options.target;
    s.render(false, true);
  }

  // ---------- 記述 → Babylon.js ----------

  private sync(camera: Camera): void {
    this.frame++;
    this.lights.length = 0;
    this.casters.length = 0;
    this.source.updateMatrixWorld();
    if (!camera.parent) camera.updateMatrixWorld();
    this.visit(this.source, camera);
    const sweep = this.frame % SWEEP_FRAMES === 0;
    for (const [o, n] of this.nodes) {
      if (n.frame === this.frame) continue;
      const justHidden = n.frame === this.frame - 1;
      if (justHidden) n.mesh.setEnabled(false);
      if ((justHidden || sweep) && !this.contains(o)) {
        n.mesh.dispose(true, false);
        this.nodes.delete(o);
      }
    }
  }

  private contains(o: Object3D): boolean {
    let p: Object3D | null = o;
    while (p && p !== this.source) p = p.parent;
    return p !== null;
  }

  private visit(o: Object3D, camera: Camera): void {
    if (!o.visible) return;
    if ((o as Light).isLight) this.lights.push(o as Light);
    else if ((o as Mesh).isMesh) this.syncMesh(o as Mesh);
    else if ((o as Sprite).isSprite) this.syncSprite(o as Sprite, camera);
    else if ((o as Points).isPoints) this.syncDrawable(o, (o as Points).geometry, (o as Points).material);
    for (const c of o.children) this.visit(c, camera);
  }

  private syncMesh(o: Mesh): void {
    const material = o.material;
    if (!o.geometry.attributes.position) return;
    const node = this.syncDrawable(o, o.geometry, material);
    const inst = o as unknown as InstancedMesh;
    if (inst.isInstancedMesh && node.instanceVersion !== inst.instanceMatrix.version) {
      node.instanceVersion = inst.instanceMatrix.version;
      node.mesh.thinInstanceSetBuffer('matrix', inst.instanceMatrix.array, 16, true);
      node.mesh.alwaysSelectAsActiveMesh = true;
    }
    if (o.castShadow) {
      this.casters.push({ mesh: node.mesh, material: this.depthMaterials[material.side === DoubleSide ? 1 : 0] });
    }
  }

  private syncSprite(o: Sprite, camera: Camera): void {
    const node = this.syncDrawable(o, this.spritePlane, o.material);
    // カメラの右・上へ板を広げる。拡縮はワールド行列から取る
    const w = o.matrixWorld.elements;
    const c = camera.matrixWorld.elements;
    const sx = Math.hypot(w[0]!, w[1]!, w[2]!);
    const sy = Math.hypot(w[4]!, w[5]!, w[6]!);
    const rot = (o.material as SpriteMaterial).rotation;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const m = SPRITE_MATRIX.elements;
    for (let k = 0; k < 3; k++) {
      const right = c[k]!;
      const up = c[4 + k]!;
      m[k] = (right * cos + up * sin) * sx;
      m[4 + k] = (up * cos - right * sin) * sy;
      m[8 + k] = c[8 + k]!;
      m[12 + k] = w[12 + k]!;
    }
    this.writeWorld(node, SPRITE_MATRIX);
  }

  private syncDrawable(o: Object3D, geometry: BufferGeometry, material: Material): Node {
    let n = this.nodes.get(o);
    if (!n) {
      const mesh = new BMesh(o.name || 'mesh', this.scene);
      mesh.isPickable = false;
      n = { mesh, world: new BMatrix(), worldVersion: -1, geometry: null, instanceVersion: -1, frame: this.frame };
      this.nodes.set(o, n);
    } else if (n.frame !== this.frame - 1) n.mesh.setEnabled(true);
    n.frame = this.frame;
    const gpu = this.geometryFor(geometry);
    if (n.geometry !== gpu) {
      gpu.applyToMesh(n.mesh);
      n.geometry = gpu;
    }
    const mat = this.materialFor(material, o.receiveShadow);
    if (n.mesh.material !== mat) n.mesh.material = mat;
    n.mesh.layerMask = o.layers.mask;
    n.mesh.alwaysSelectAsActiveMesh = !o.frustumCulled || n.instanceVersion >= 0;
    if (n.worldVersion !== o.matrixWorldVersion) {
      n.worldVersion = o.matrixWorldVersion;
      this.writeWorld(n, o.matrixWorld);
    }
    return n;
  }

  private writeWorld(n: Node, m: Matrix4): void {
    BMatrix.FromArrayToRef(m.elements, 0, n.world);
    n.mesh.freezeWorldMatrix(n.world);
  }

  private geometryFor(g: BufferGeometry): Geometry {
    const attrVersion = attributeVersion(g);
    let e = this.geometries.get(g);
    // 最後のメッシュが消えると Babylon.js が形状も捨てるので、その場合は作り直す
    if (e && e.version === g.version && !e.gpu.isDisposed()) {
      if (e.attrVersion !== attrVersion) {
        e.attrVersion = attrVersion;
        for (const [name, kind] of ATTRIBUTE_KINDS) {
          const a = g.attributes[name];
          if (a) e.gpu.updateVerticesData(kind, a.array, name === 'position');
        }
      }
      return e.gpu;
    }
    if (e) this.dropGeometry(g);
    const gpu = new Geometry(g.uuid, this.scene);
    for (const [name, kind] of ATTRIBUTE_KINDS) {
      const a = g.attributes[name];
      if (a) gpu.setVerticesData(kind, a.array, true, a.itemSize);
    }
    const index = g.index?.array ?? Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
    gpu.setIndices(index, g.attributes.position.count);
    const onDispose = (): void => this.dropGeometry(g);
    g.addEventListener('dispose', onDispose);
    e = { gpu, version: g.version, attrVersion, release: () => g.removeEventListener('dispose', onDispose) };
    this.geometries.set(g, e);
    return gpu;
  }
  private dropGeometry(g: BufferGeometry): void {
    const e = this.geometries.get(g);
    if (!e) return;
    this.geometries.delete(g);
    e.release();
    e.gpu.dispose();
  }

  private materialFor(m: Material, receiveShadow: boolean): SurfaceMaterial {
    let e = this.materials.get(m);
    if (!e || e.pulled !== this.frame) {
      const key = surfaceKey(m);
      if (e && e.key !== key) {
        this.dropMaterial(m);
        e = undefined;
      }
      if (!e) {
        const onDispose = (): void => this.dropMaterial(m);
        m.addEventListener('dispose', onDispose);
        e = { key, variants: [null, null], pulled: 0, release: () => m.removeEventListener('dispose', onDispose) };
        this.materials.set(m, e);
      }
      e.pulled = this.frame;
      e.variants[0]?.pull();
      e.variants[1]?.pull();
    }
    const k = receiveShadow ? 1 : 0;
    return (e.variants[k] ??= new SurfaceMaterial(this.scene, m, this.block, receiveShadow, this.textures));
  }
  private dropMaterial(m: Material): void {
    const e = this.materials.get(m);
    if (!e) return;
    this.materials.delete(m);
    e.release();
    for (const v of e.variants) v?.dispose(false, false);
  }

  /** 描画コンテキストが作り直されたとき */
  invalidate(): void {
    this.shadows.invalidate();
  }

  dispose(): void {
    for (const g of [...this.geometries.keys()]) this.dropGeometry(g);
    for (const m of [...this.materials.keys()]) this.dropMaterial(m);
    this.nodes.clear();
    this.shadows.dispose();
    this.scene.dispose();
  }
}

const SPRITE_MATRIX = new Matrix4();
