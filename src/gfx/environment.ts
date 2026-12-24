import { Disposable } from './disposable';

/**
 * 環境光（IBL）の代わりに使う、6 方向の明るさ。
 * 面の法線・反射方向を 6 方向の重みで混ぜて引くので、環境テクスチャも起動時の事前計算も要らない。
 */
export class Environment extends Disposable {
  /** +x, -x, +y, -y, +z, -z から届く光（線形） */
  readonly ambient: readonly [number, number, number, number, number, number];

  constructor(ambient: readonly [number, number, number, number, number, number]) {
    super();
    this.ambient = ambient;
  }
}

/** 天井と +Z 側に大きな照明がある白いスタジオ。金属と石材に向きによる明暗を付ける */
export function createStudioEnvironment(): Environment {
  return new Environment([0.9, 0.73, 1.62, 0.52, 1.68, 0.66]);
}
