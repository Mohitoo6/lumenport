import { test } from '@playwright/test';
import { advance, buildTown, openGame, zoneTown } from './helpers';

/** Air taxis over a grown city, in normal play mode (they are hidden in screenshot mode). */
test('air taxis', async ({ page }) => {
  test.setTimeout(300_000);
  await openGame(page, 'seed=1337');
  await page.evaluate(async () => {
    await window.__game!.frames(400);
    window.__game!.ui.intro.value = false;
    for (const b of document.querySelectorAll('.welcome button, .welcome-card button')) (b as HTMLButtonElement).click();
  });
  await buildTown(page, true);
  await zoneTown(page);
  await advance(page, 40 * 200);
  await page.evaluate(async () => {
    const g = window.__game!;
    g.game.sim.autoHazards = false;
    g.exec({ type: 'setSpeed', speed: 1 });
    g.camera({ x: 1320, z: 600, yaw: 0.9, pitch: 0.35, dist: 420 }, true);
    await g.frames(240);
  });
  await page.screenshot({ path: 'screenshots/hazards/air-taxis.png' });
});
