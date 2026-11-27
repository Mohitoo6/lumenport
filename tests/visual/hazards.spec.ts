import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { advance, buildTown, openGame, zoneTown } from './helpers';

const DIR = 'screenshots/hazards';

/** Each disaster and a raid on the test town: the warning, then the strike in progress. */
test('disasters and raids', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(DIR, { recursive: true });
  await openGame(page);
  await buildTown(page, true);
  await page.evaluate(() => {
    const g = window.__game!;
    g.exec({ type: 'placeFacility', kind: 1, x: 174, y: 100 });
    g.exec({ type: 'placeFacility', kind: 4, x: 173, y: 96 });
    // The first site south of the town where an air defence base fits.
    for (let y = 96; y < 112; y++) {
      for (let x = 132; x < 200; x += 2) {
        if (g.game.sim.planFacility(25, x, y).ok && g.exec({ type: 'placeFacility', kind: 25, x, y }).ok) return;
      }
    }
  });
  await zoneTown(page);
  await advance(page, 40 * 260);
  const pop = await page.evaluate(() => window.__game!.game.sim.state.stats.population);
  console.log('population', pop);

  const run = async (kind: string, cam: { x: number; z: number; yaw: number; pitch: number; dist: number }, waitFrames: number, warnShot: boolean): Promise<void> => {
    const info = await page.evaluate(
      ({ kind, cam }) => {
        const g = window.__game!;
        g.exec({ type: 'cancelHazard' });
        const r = g.exec({ type: 'triggerHazard', kind: kind as 'fire', severity: 0.9 });
        g.camera(cam, true);
        const hz = g.game.sim.state.hazards!.active;
        return { ok: r.ok, reason: r.reason, lead: hz ? hz.strikeAt - hz.warnAt : 0 };
      },
      { kind, cam },
    );
    console.log(kind, JSON.stringify(info));
    if (!info.ok) return;
    if (warnShot) {
      await page.evaluate(() => window.__game!.frames(20));
      await page.screenshot({ path: `${DIR}/${kind}-warning.png` });
    }
    // Jump to just before the strike, then let it play at normal speed.
    await page.evaluate(async (lead) => {
      const g = window.__game!;
      g.advance(Math.max(0, lead - 10));
      g.exec({ type: 'setSpeed', speed: 1 });
      await g.frames(2);
    }, info.lead);
    await page.evaluate((n) => window.__game!.frames(n), waitFrames);
    await page.screenshot({ path: `${DIR}/${kind}-strike.png` });
    await page.evaluate(() => window.__game!.exec({ type: 'setSpeed', speed: 0 }));
  };

  const city = { x: 1320, z: 600, yaw: 0.5, pitch: 0.62, dist: 620 };
  await run('raid', { x: 1320, z: 600, yaw: 0.5, pitch: 0.38, dist: 650 }, 480, true);
  await run('fire', { x: 1320, z: 600, yaw: 0.5, pitch: 0.6, dist: 420 }, 120, false);
  await page.evaluate(async () => {
    const hz = window.__game!.game.sim.state.hazards!.active;
    if (hz) window.__game!.camera({ x: hz.x, z: hz.z, yaw: 0.5, pitch: 0.55, dist: 260 }, true);
    await window.__game!.frames(30);
  });
  await page.screenshot({ path: `${DIR}/fire-close.png` });
  await run('earthquake', city, 50, true);
  await run('cyclone', { x: 1320, z: 600, yaw: 0.5, pitch: 0.75, dist: 1500 }, 400, false);
  await run('flood', { x: 1376, z: 1150, yaw: 0.3, pitch: 0.55, dist: 700 }, 700, false);
  // The aftermath: rubble, and the report card.
  await page.evaluate(async () => {
    const g = window.__game!;
    g.exec({ type: 'cancelHazard' });
    g.exec({ type: 'triggerHazard', kind: 'earthquake', severity: 1 });
    g.advance(1200);
    g.camera({ x: 1300, z: 600, yaw: 0.5, pitch: 0.7, dist: 380 }, true);
    await g.frames(40);
  });
  await page.screenshot({ path: `${DIR}/aftermath.png` });
  await page.evaluate(async () => {
    const ui = window.__game!.ui;
    ui.bankTab.value = 'departments';
    ui.showBudget.value = true;
    await window.__game!.frames(10);
  });
  await page.screenshot({ path: `${DIR}/departments.png` });
  await page.evaluate(async () => {
    const base = window.__game!.game.sim.state.buildings.find((b) => b && b.kind === 25);
    if (base) window.__game!.camera({ x: (base.x + base.w / 2) * 8, z: (base.y + base.h / 2) * 8, yaw: 0.6, pitch: 0.6, dist: 140 }, true);
    const ui = window.__game!.ui;
    ui.showBudget.value = false;
    await window.__game!.frames(30);
  });
  await page.screenshot({ path: `${DIR}/defence-base.png` });
});
