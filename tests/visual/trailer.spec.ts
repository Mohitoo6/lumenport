import { test } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import { showcaseCity } from './marketing.spec';

/** The 18-second preview video for the portal, recorded live (no sound, no HUD). */
const FORMATS: Array<[string, number, number, number]> = [
  ['landscape', 1920, 1080, 1],
  ['portrait', 1080, 1620, 1.4],
];

for (const [name, w, h, zoom] of FORMATS) {
  test(`trailer ${name}`, async ({ browser }) => {
      test.setTimeout(600_000);
      const ctx = await browser.newContext({ baseURL: 'http://localhost:5199', viewport: { width: w, height: h }, recordVideo: { dir: 'test-results/trailer', size: { width: w, height: h } } });
      const page = await ctx.newPage();
      const t0 = Date.now();
      await showcaseCity(page);
      // Hold a camera move for `seconds`, easing from one pose to the next, in real time.
      const move = (from: object, to: object, seconds: number, hour: number): Promise<void> =>
        page.evaluate(
          ({ from, to, seconds, hour }) =>
            new Promise<void>((done) => {
              const g = window.__game!;
              g.time(hour);
              const start = performance.now();
              const step = (): void => {
                const t = Math.min(1, (performance.now() - start) / (seconds * 1000));
                const e = t * t * (3 - 2 * t);
                const p: Record<string, number> = {};
                for (const k of Object.keys(from)) p[k] = (from as Record<string, number>)[k]! + ((to as Record<string, number>)[k]! - (from as Record<string, number>)[k]!) * e;
                g.camera(p, true);
                if (t < 1) requestAnimationFrame(step);
                else done();
              };
              step();
            }),
          { from, to, seconds, hour },
        );
      await page.evaluate(async () => {
        const g = window.__game!;
        g.exec({ type: 'setSpeed', speed: 1 });
        g.camera({ x: 1240, z: 560, yaw: 2.3, pitch: 0.14, dist: 420 }, true);
        g.time(18.75);
        await g.frames(30);
      });
      const marks: number[] = [(Date.now() - t0) / 1000];
      // 1. The lit city, the camera drifting round it.
      await move({ x: 1240, z: 560, yaw: 2.3, pitch: 0.14, dist: 420 * zoom }, { x: 1280, z: 580, yaw: 2.75, pitch: 0.2, dist: 360 * zoom }, 6, 18.75);
      // 2. A drone raid: interceptors meet the swarm over the towers.
      await page.evaluate(() => {
        const g = window.__game!;
        g.exec({ type: 'triggerHazard', kind: 'raid', severity: 1 });
        const hz = g.game.sim.state.hazards!.active!;
        g.advance(hz.strikeAt - hz.warnAt + 150);
        g.exec({ type: 'setSpeed', speed: 2 });
      });
      await move({ x: 1290, z: 560, yaw: 2.35, pitch: 0.05, dist: 430 * zoom }, { x: 1300, z: 570, yaw: 2.55, pitch: 0.07, dist: 400 * zoom }, 6, 18.9);
      await page.evaluate(() => window.__game!.exec({ type: 'setSpeed', speed: 1 }));
      // 3. The city tour: the car on autopilot down the lit streets.
      await page.evaluate(async () => {
        const g = window.__game!;
        g.exec({ type: 'cancelHazard' });
        g.camera({ x: 1250, z: 584, dist: 200 }, true);
        g.time(19.2);
        g.game.toggleTour();
        g.game.drive.toggleAuto();
        await g.frames(5);
      });
      await page.waitForTimeout(6500);
      marks.push((Date.now() - t0) / 1000);
      const video = page.video()!;
      await ctx.close();
      copyFileSync(await video.path(), `crazygames-assets/raw/trailer-${name}.webm`);
      writeFileSync(`crazygames-assets/raw/trailer-${name}.json`, JSON.stringify({ start: marks[0], end: marks[1] }));
  });
}
