import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { advance, buildTown, openGame, zoneTown } from './helpers';

/** A drone raid on the test town with an air defence base: drones, interceptors, blasts. */
test('drone raid', async ({ page }) => {
  test.setTimeout(400_000);
  mkdirSync('screenshots/hazards', { recursive: true });
  await openGame(page);
  await buildTown(page, true);
  await page.evaluate(() => {
    const g = window.__game!;
    g.exec({ type: 'placeFacility', kind: 1, x: 174, y: 100 });
    g.exec({ type: 'placeFacility', kind: 4, x: 173, y: 96 });
    for (let y = 96; y < 112; y++) for (let x = 132; x < 200; x += 2) if (g.game.sim.planFacility(25, x, y).ok && g.exec({ type: 'placeFacility', kind: 25, x, y }).ok) return;
  });
  await zoneTown(page);
  await advance(page, 40 * 200);
  const lead = await page.evaluate(() => {
    const g = window.__game!;
    g.exec({ type: 'setDepartment', dept: 0, share: 10 });
    g.game.sim.refreshFields();
    g.exec({ type: 'triggerHazard', kind: 'raid', severity: 1 });
    const hz = g.game.sim.state.hazards!.active!;
    g.camera({ x: (hz.drones![0]!.tx + hz.x) / 2, z: (hz.drones![0]!.tz + hz.z) / 2, yaw: 0.5, pitch: 0.3, dist: 700 }, true);
    return hz.strikeAt - hz.warnAt;
  });
  for (const [i, ticks] of [lead + 120, 90, 60, 60].entries()) {
    await page.evaluate(async (n) => {
      window.__game!.advance(n);
      await window.__game!.frames(20);
    }, ticks);
    await page.screenshot({ path: `screenshots/hazards/raid-${i}.png` });
  }
});
