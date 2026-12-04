/**
 * 停電中の見え方（world/Flashlights.ts が実装）。
 * 暗闇では素の視認距離が rangeMul 倍に縮み、ライトを点けた容疑者だけがライトの円錐の中を遠くまで見える。
 */
export interface DarknessView {
  readonly dark: boolean;
  readonly rangeMul: number;
  /** プレイヤーがライトを点灯しているか（停電中でも遠距離から視認されやすくなる） */
  readonly playerLightOn?: boolean;
  /** 点灯中のライトの円錐（cos(半角) と届く距離）。消灯なら null */
  beamOf(suspectId: string): { cosHalf: number; range: number } | null;
}
