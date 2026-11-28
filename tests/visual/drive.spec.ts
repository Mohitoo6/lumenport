import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { advance, buildTown, openGame, zoneTown } from './helpers';

const DIR = 'screenshots/drive';

/** The city tour: driving through the test town, chase and driver views, autopilot, night. */
test('city tour', async ({ page }) => {
  test.setTimeout(400_000);
  mkdirSync(DIR, { recursive: true });
  await openGame(page);
  await buildTown(page, true);
  await page.evaluate(() => {
    const g = window.__game!;
    g.exec({ type: 'placeFacility', kind: 1, x: 174, y: 100 });
    g.exec({ type: 'placeFacility', kind: 4, x: 173, y: 96 });
  });
  await zoneTown(page);
  await advance(page, 40 * 220);
  await page.evaluate(async () => {
    const g = window.__game!;
    g.exec({ type: 'setSpeed', speed: 1 });
    g.camera({ x: 1250, z: 584, dist: 300 }, true);
    await g.frames(5);
    g.game.toggleTour();
    await g.frames(20);
  });
  await page.screenshot({ path: `${DIR}/1-start.png` });
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${DIR}/2-driving.png` });
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(900);
  await page.keyboard.up('KeyA');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: `${DIR}/3-turned.png` });
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${DIR}/4-driver-view.png` });
  await page.keyboard.press('KeyC');
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${DIR}/5-autopilot.png` });
  await page.evaluate(() => window.__game!.time(21.5));
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${DIR}/6-night.png` });
  const where = await page.evaluate(() => {
    const d = window.__game!.game.drive;
    return { x: Math.round(d.x), z: Math.round(d.z), speed: Math.round(d.speed), auto: d.auto };
  });
  console.log('car', JSON.stringify(where));
  await page.keyboard.press('KeyT');
  await page.evaluate(() => window.__game!.frames(30));
  await page.screenshot({ path: `${DIR}/7-ended.png` });
});
