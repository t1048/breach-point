import * as GFX from '../gfx';
import type { GameEventBus } from '../core/events';

const LIFE_SEC = 0.07;
const COLOR = 0xffc37a;
const INTENSITY = 16;
const RANGE = 9;

/** 発砲炎が周りの壁や人を一瞬照らす光。撃ち合いで何本も重なるので使い回す */
export class MuzzleLights {
  private readonly slots: { light: GFX.PointLight; left: number }[] = [];
  private readonly unsub: () => void;
  private next = 0;

  constructor(parent: GFX.Object3D, bus: GameEventBus, count: number) {
    for (let i = 0; i < count; i++) {
      const light = new GFX.PointLight(COLOR, 0, RANGE, 1.8);
      light.name = 'muzzle-light';
      parent.add(light);
      this.slots.push({ light, left: 0 });
    }
    this.unsub = bus.on('noise', ({ kind, pos }) => {
      if (kind !== 'gunshot' || this.slots.length === 0) return;
      const s = this.slots[this.next]!;
      this.next = (this.next + 1) % this.slots.length;
      s.light.position.set(pos.x, pos.y, pos.z);
      s.light.intensity = INTENSITY;
      s.left = LIFE_SEC;
    });
  }

  update(dt: number): void {
    for (const s of this.slots) {
      if (s.left <= 0) continue;
      s.left -= dt;
      s.light.intensity = s.left > 0 ? INTENSITY * (s.left / LIFE_SEC) : 0;
    }
  }

  dispose(): void {
    this.unsub();
    for (const s of this.slots) s.light.parent?.remove(s.light);
    this.slots.length = 0;
  }
}
