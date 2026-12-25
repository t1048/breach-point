import { OrthographicCamera, PerspectiveCamera } from './camera';
import { Color, Vector2 } from './math';
import { Object3D } from './object3d';

export class Light extends Object3D {
  readonly isLight = true;
  readonly color: Color;
  /** 屋外の灯り。影が無くても壁を抜けて屋内まで照らさないよう、scene.shelter の中では弱める */
  outdoor = false;

  constructor(
    color: Color | number = 0xffffff,
    public intensity = 1,
  ) {
    super();
    this.color = new Color(color);
  }
  protected override get facesNegativeZ(): boolean {
    return true;
  }
  /** 影の描画先などを捨てるための通知口（光源自体は GPU 資源を持たない） */
  dispose(): void {}
}

/** 影の設定。autoUpdate=false なら needsUpdate を立てたフレームだけ描き直す */
export class LightShadow<C extends PerspectiveCamera | OrthographicCamera = PerspectiveCamera | OrthographicCamera> {
  readonly mapSize = new Vector2(512, 512);
  /** 受け側の深度の補正（クリップ空間） */
  bias = 0;
  /** 受け側の点を法線方向へずらす量（m） */
  normalBias = 0;
  /** ぼかしの半径（テクセル） */
  radius = 1;
  autoUpdate = true;
  needsUpdate = false;

  constructor(readonly camera: C) {}
}

/** 空の色と地面の色で上下を染める環境光。向きは position（既定は真上） */
export class HemisphereLight extends Light {
  readonly isHemisphereLight = true;
  readonly groundColor: Color;

  constructor(sky?: Color | number, ground: Color | number = 0xffffff, intensity = 1) {
    super(sky, intensity);
    this.groundColor = new Color(ground);
    this.position.set(0, 1, 0);
  }
}

/** 平行光。position から target へ向かって照らす */
export class DirectionalLight extends Light {
  readonly isDirectionalLight = true;
  target = new Object3D();
  readonly shadow = new LightShadow(new OrthographicCamera(-5, 5, 5, -5, 0.5, 500));

  constructor(color?: Color | number, intensity = 1) {
    super(color, intensity);
    this.position.set(0, 1, 0);
  }
}

export class PointLight extends Light {
  readonly isPointLight = true;
  /** カメラの向きは描画側が 6 面ぶん作る。ここでは near / far だけを使う */
  readonly shadow = new LightShadow(new PerspectiveCamera(90, 1, 0.5, 500));

  constructor(
    color?: Color | number,
    intensity = 1,
    /** 届く距離（m）。0 なら無限 */
    public distance = 0,
    /** 減衰の指数（物理的には 2） */
    public decay = 2,
  ) {
    super(color, intensity);
  }
}

/** 円錐の光。position から target へ向かって照らす */
export class SpotLight extends Light {
  readonly isSpotLight = true;
  target = new Object3D();
  readonly shadow = new LightShadow(new PerspectiveCamera(50, 1, 0.5, 500));

  constructor(
    color?: Color | number,
    intensity = 1,
    public distance = 0,
    /** 円錐の半角（ラジアン） */
    public angle = Math.PI / 3,
    /** 縁をぼかす割合 0..1 */
    public penumbra = 0,
    public decay = 2,
  ) {
    super(color, intensity);
    this.position.set(0, 1, 0);
  }
}
