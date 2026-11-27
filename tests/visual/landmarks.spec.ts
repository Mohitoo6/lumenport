import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { buildTown, openGame } from './helpers';

const KINDS: Array<[number, string]> = [
  [26, 'army-hq'],
  [27, 'disaster-hq'],
  [28, 'sanitation-depot'],
  [29, 'bank-hq'],
  [30, 'museum'],
  [31, 'planetarium'],
  [32, 'statue-square'],
  [33, 'giant-wheel'],
  [34, 'botanical-garden'],
  [35, 'library'],
  [36, 'clock-tower'],
];

/** Every headquarters and landmark, placed beside the test town's roads, day and night. */
test('headquarters and landmarks', async ({ page }) => {
  test.setTimeout(400_000);
  mkdirSync('screenshots/landmarks', { recursive: true });
  await openGame(page);
  await buildTown(page, true);
  const placed = await page.evaluate((kinds) => {
    const g = window.__game!;
    const out: Record<string, [number, number, number]> = {};
    for (const [kind] of kinds) {
      search: for (let y = 40; y < 140; y++) {
        for (let x = 120; x < 230; x++) {
          if (g.game.sim.planFacility(kind, x, y).ok && g.exec({ type: 'placeFacility', kind, x, y }).ok) {
            const b = g.game.sim.state.buildings.find((b) => b && b.kind === kind)!;
            b.progress = 1;
            out[kind] = [(b.x + b.w / 2) * 8, (b.y + b.h / 2) * 8, b.w * 8];
            break search;
          }
        }
      }
    }
    g.advance(200);
    return out;
  }, KINDS);
  await page.evaluate(() => window.__game!.frames(30));
  for (const night of [false, true]) {
    await page.evaluate((n) => window.__game!.time(n ? 21.5 : 15), night);
    for (const [kind, name] of KINDS) {
      const p = placed[kind];
      if (!p) {
        console.log('not placed', name);
        continue;
      }
      if (night && ![33, 36, 31, 32, 30].includes(kind)) continue;
      await page.evaluate(async ([x, z, size]) => {
        window.__game!.camera({ x, z, yaw: 0.7, pitch: 0.55, dist: Math.max(70, size * 2.2) }, true);
        await window.__game!.frames(20);
      }, p);
      await page.screenshot({ path: `screenshots/landmarks/${name}${night ? '-night' : ''}.png` });
    }
  }
});
