import { expect, test } from '@playwright/test';
import { openMission } from './helpers';

/** 光源の仕分け（gfx/lightGrid.ts）は速くするためのもので、絵は変わってはいけない */
test('光源を仕分けても、全部を計算したときと同じ絵になる', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 270 });
  await page.addInitScript(() =>
    localStorage.setItem('cqb.settings.v1', JSON.stringify({ graphicsQuality: 'high', aoEnabled: false, shadowsEnabled: true })),
  );
  await openMission(page, 'stage=random_house&seed=12345');
  const views = await page.evaluate(() => {
    const a = window.__cqbApp as any;
    a.startMission();
    a.loop.stop();
    const r = a.renderer;
    const gl: WebGL2RenderingContext = r.domElement.getContext('webgl2');
    const grab = (): Uint8Array => {
      a.postfx.render();
      const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    };
    const room = a.rooms.find((x: { outdoor?: boolean }) => !x.outdoor);
    const p = a.camera.position;
    return [[p.x, p.y + 6, p.z + 6, 0.2], [room.x, (room.floorY ?? 0) + 1.6, room.z, 0.7]].map(([x, y, z, yaw]) => {
      a.camera.position.set(x, y, z);
      a.camera.rotation.set(-0.2, yaw, 0, 'YXZ');
      a.world.lights.snap(a.camera.position);
      a.world.update(0.3, a.camera.position);
      r.lightGridEnabled = true;
      grab();
      const on = grab();
      const stats = r.lightStats;
      r.lightGridEnabled = false;
      const off = grab();
      r.lightGridEnabled = true;
      let worst = 0;
      for (let i = 0; i < on.length; i++) worst = Math.max(worst, Math.abs(on[i]! - off[i]!));
      return { worst, gridded: stats.gridded as number };
    });
  });
  for (const v of views) {
    expect(v.gridded).toBeGreaterThan(20);
    expect(v.worst).toBeLessThanOrEqual(1);
  }
});
