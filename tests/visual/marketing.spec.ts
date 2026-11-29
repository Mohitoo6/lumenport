import { test, type Page } from '@playwright/test';
import { advance, buildTown, openGame, zoneTown } from './helpers';

const OUT = 'crazygames-assets/raw';

/** Builds the showcase city: the test town grown tall, with landmarks beside it. */
export async function showcaseCity(page: Page): Promise<void> {
  await openGame(page);
  await page.addStyleTag({ content: '#hud{display:none!important}' });
  await buildTown(page, true);
  await page.evaluate(() => {
    const g = window.__game!;
    g.exec({ type: 'placeFacility', kind: 1, x: 174, y: 100 });
    g.exec({ type: 'placeFacility', kind: 4, x: 173, y: 96 });
    // Landmarks on the first free sites near the town.
    for (const kind of [33, 36, 30, 34, 31, 32]) {
      let done = false;
      for (let y = 40; y < 130 && !done; y++) for (let x = 118; x < 230 && !done; x++) if (g.game.sim.planFacility(kind, x, y).ok) done = g.exec({ type: 'placeFacility', kind, x, y }).ok;
    }
  });
  await zoneTown(page);
  await advance(page, 40 * 420);
  await page.evaluate(() => {
    for (const b of window.__game!.game.sim.state.buildings) if (b && b.kind !== 0) b.progress = 1;
  });
  await advance(page, 400);
}

const SIZES: Array<[string, number, number, number]> = [
  ['land', 1920, 1080, 1],
  ['port', 1200, 1800, 1.35],
  ['square', 1200, 1200, 1.15],
];

for (const [name, w, h, zoom] of SIZES) {
  test(`cover shots ${name}`, async ({ page }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width: w, height: h });
    await showcaseCity(page);
    const poses: Array<[string, { x: number; z: number; yaw: number; pitch: number; dist: number }]> = [
      ['wheel', { x: 1150, z: 490, yaw: 2.16, pitch: 0.2, dist: 470 * zoom }],
      ['skyline', { x: 1310, z: 600, yaw: 2.6, pitch: 0.3, dist: 620 * zoom }],
      ['low', { x: 1240, z: 560, yaw: 2.3, pitch: 0.14, dist: 420 * zoom }],
    ];
    for (const [pose, p] of poses) {
      await page.evaluate(
        async (p) => {
          window.__game!.time(18.75);
          window.__game!.camera(p, true);
          await window.__game!.frames(60);
        },
        p,
      );
      await page.screenshot({ path: `${OUT}/${name}-${pose}.png` });
    }
  });
}
