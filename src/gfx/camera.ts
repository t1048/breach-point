import { MathUtils, Matrix4, type Vector3 } from './math';
import { Object3D } from './object3d';

export class Camera extends Object3D {
  readonly isCamera = true;
  readonly matrixWorldInverse = new Matrix4();
  readonly projectionMatrix = new Matrix4();
  readonly projectionMatrixInverse = new Matrix4();
  near = 0.1;
  far = 2000;

  protected override get facesNegativeZ(): boolean {
    return true;
  }
  protected override onWorldMatrixChanged(): void {
    this.matrixWorldInverse.copy(this.matrixWorld).invert();
  }
  override getWorldDirection(out: Vector3): Vector3 {
    return super.getWorldDirection(out).negate();
  }
}

export class PerspectiveCamera extends Camera {
  readonly isPerspectiveCamera = true;

  constructor(
    /** 縦の画角（度） */
    public fov = 50,
    public aspect = 1,
    near = 0.1,
    far = 2000,
  ) {
    super();
    this.near = near;
    this.far = far;
    this.updateProjectionMatrix();
  }
  /** fov・aspect・near・far を変えたら呼ぶ */
  updateProjectionMatrix(): void {
    const top = this.near * Math.tan((MathUtils.DEG2RAD * this.fov) / 2);
    const right = top * this.aspect;
    this.projectionMatrix.makePerspective(-right, right, top, -top, this.near, this.far);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

export class OrthographicCamera extends Camera {
  readonly isOrthographicCamera = true;

  constructor(
    public left = -1,
    public right = 1,
    public top = 1,
    public bottom = -1,
    near = 0.1,
    far = 2000,
  ) {
    super();
    this.near = near;
    this.far = far;
    this.updateProjectionMatrix();
  }
  updateProjectionMatrix(): void {
    this.projectionMatrix.makeOrthographic(this.left, this.right, this.top, this.bottom, this.near, this.far);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
