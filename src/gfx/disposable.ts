type DisposeListener = () => void;

/** 解放を描画側へ知らせる。GPU 側の実体は描画側（babylon/）が持ち、ここから通知を受けて捨てる */
export class Disposable {
  private listeners: Set<DisposeListener> | null = null;

  addEventListener(type: 'dispose', fn: DisposeListener): void {
    if (type === 'dispose') (this.listeners ??= new Set()).add(fn);
  }
  removeEventListener(type: 'dispose', fn: DisposeListener): void {
    if (type === 'dispose') this.listeners?.delete(fn);
  }
  dispose(): void {
    if (!this.listeners) return;
    for (const fn of [...this.listeners]) fn();
  }
}
