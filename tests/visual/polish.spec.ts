import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openGame } from './helpers';

const DIR = 'screenshots/polish';

/** The playability pass: tutorial pulse, undo, photo mode, challenges, rubble, resume. */
test('playability features', async ({ page }) => {
  test.setTimeout(400_000);
  mkdirSync(DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('cleared')) {
      localStorage.clear();
      sessionStorage.setItem('cleared', '1');
    }
  });
  await openGame(page, 'seed=4242');
  await page.waitForSelector('.welcome-go', { timeout: 60_000 });
  await page.click('.welcome-go');
  await page.evaluate(() => window.__game!.frames(20));
  await page.screenshot({ path: `${DIR}/1-tutorial-pulse.png` });

  // Undo: build a road, take it back.
  const undo = await page.evaluate(async () => {
    const g = window.__game!;
    const before = { roads: g.game.sim.state.roads.edges.filter(Boolean).length, funds: g.game.sim.state.funds };
    const r = g.exec({ type: 'buildRoad', road: 0, ax: 1040, az: 584, bx: 1600, bz: 584 });
    if (!r.ok) return { error: r.reason };
    const built = g.game.sim.state.roads.edges.filter(Boolean).length;
    await g.frames(5);
    g.game.undo();
    await g.frames(5);
    return { before, built, after: g.game.sim.state.roads.edges.filter(Boolean).length, funds: g.game.sim.state.funds };
  });
  console.log('undo', JSON.stringify(undo));

  // Photo mode and a saved picture.
  await page.keyboard.press('KeyH');
  await page.evaluate(() => window.__game!.frames(10));
  await page.screenshot({ path: `${DIR}/2-photo-mode.png` });
  const download = page.waitForEvent('download', { timeout: 15_000 });
  await page.click('text=Save picture');
  const d = await download;
  await d.saveAs(`${DIR}/3-saved-picture.png`);
  await page.keyboard.press('KeyH');

  // A challenge: the card, then the result.
  await page.evaluate(() => (window.__game!.game as unknown as { startChallenge(id: string): void }).startChallenge('monsoon'));
  await page.waitForFunction(() => window.__game!.ui.challenge.value !== null, undefined, { timeout: 60_000 });
  await page.evaluate(async () => {
    window.__game!.advance(1200 * 3 + 300);
    await window.__game!.frames(60);
  });
  await page.screenshot({ path: `${DIR}/4-challenge.png` });
  await page.evaluate(async () => {
    const g = window.__game!;
    g.exec({ type: 'cancelHazard' });
    g.exec({ type: 'triggerHazard', kind: 'earthquake', severity: 1 });
    g.advance(400);
    await g.frames(30);
  });
  await page.screenshot({ path: `${DIR}/5-rubble-report.png` });
  await page.evaluate(async () => {
    window.__game!.ui.challengeResult.value = { id: 'monsoon', title: 'Monsoon test', stars: 2, text: 'The town came through the monsoon with 94% of its buildings.' };
    await window.__game!.frames(10);
  });
  await page.screenshot({ path: `${DIR}/6-challenge-result.png` });
  await page.click('text=Back to my city');
  await page.evaluate(() => window.__game!.frames(30));

  // Coming back later: the autosave is offered.
  await page.evaluate(async () => {
    const g = window.__game!;
    g.advance(1500);
    await (g.game as unknown as { autosave(): Promise<void> }).autosave();
  });
  await page.reload();
  await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: 120_000 });
  await page.waitForSelector('.resume-card', { timeout: 30_000 });
  await page.screenshot({ path: `${DIR}/7-resume.png` });
});
