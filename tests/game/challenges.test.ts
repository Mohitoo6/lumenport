import { describe, expect, it } from 'vitest';
import { CHALLENGES } from '../../src/game/challenges';

describe('challenges', () => {
  for (const c of CHALLENGES) {
    it(`${c.id}: sets up a playable city and judges it`, () => {
      const t0 = Date.now();
      const s = c.setup(42);
      const ms = Date.now() - t0;
      const pop = s.stats.population;
      const built = s.buildings.filter((b) => b && b.kind === 0).length;
      process.stdout.write(`\n${c.id}: setup ${ms} ms, ${pop} residents, ${built} buildings, congestion ${(s.stats.congestion * 100).toFixed(0)}%, funds ${s.funds}\n`);
      expect(s.buildings.some((b) => b && b.kind === 11)).toBe(true);
      const status = c.judge(s, { buildings: built, funds: s.funds }, 0);
      expect(status.result).toBeUndefined();
      const over = c.judge(s, { buildings: built, funds: s.funds }, c.hours);
      expect(over.result).toBeDefined();
    });
  }
});
