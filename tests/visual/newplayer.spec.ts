import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openGame } from './helpers';

const DIR = 'screenshots/newplayer';

/** A first visit, as a new player sees it, at a desktop size and at CrazyGames' smallest iframe. */
for (const [w, h] of [
  [1600, 900],
  [907, 510],
] as const) {
  test(`new player at ${w}x${h}`, async ({ page }) => {
    test.setTimeout(240_000);
    mkdirSync(DIR, { recursive: true });
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => localStorage.clear());
    await openGame(page, 'seed=4242');
    await page.waitForSelector('.welcome-go', { timeout: 60_000 });
    await page.screenshot({ path: `${DIR}/${w}-1-welcome.png` });
    await page.click('.welcome-go');
    await page.evaluate(() => window.__game!.frames(30));
    await page.screenshot({ path: `${DIR}/${w}-2-start.png` });
    await page.getByRole('button', { name: 'Homes' }).click();
    await page.evaluate(() => window.__game!.frames(10));
    await page.screenshot({ path: `${DIR}/${w}-3-zone.png` });
    await page.getByRole('button', { name: 'Civic' }).click();
    await page.evaluate(() => window.__game!.frames(10));
    await page.screenshot({ path: `${DIR}/${w}-4-civic.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press('KeyB');
    await page.evaluate(() => window.__game!.frames(10));
    await page.screenshot({ path: `${DIR}/${w}-5-bank.png` });
    await page.keyboard.press('KeyB');
    await page.keyboard.press('KeyM');
    await page.evaluate(() => window.__game!.frames(10));
    await page.screenshot({ path: `${DIR}/${w}-6-menu.png` });
  });
}
