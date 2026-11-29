import { describe, expect, it } from 'vitest';
import { decodeCity, encodeCity } from '../../src/platform/compactSave';
import { grownTown } from '../game/town';

describe('compact saves', () => {
  it('round-trips a grown city, small enough for a 1 MB portal slot', async () => {
    const sim = grownTown(300);
    const s = sim.state;
    const text = await encodeCity(s);
    expect(text.length).toBeLessThan(700_000);
    const back = await decodeCity(text);
    if (typeof back === 'string') throw new Error(back);
    expect(back.funds).toBe(s.funds);
    expect(back.tick).toBe(s.tick);
    expect(Array.from(back.heights)).toEqual(Array.from(s.heights));
    expect(Array.from(back.trees)).toEqual(Array.from(s.trees));
    expect(Array.from(back.zone)).toEqual(Array.from(s.zone));
    expect(Array.from(back.buildingCell)).toEqual(Array.from(s.buildingCell));
    expect(back.buildings.length).toBe(s.buildings.length);
    expect(back.roads.edges.length).toBe(s.roads.edges.length);
    process.stdout.write(`\ncompact save: ${(text.length / 1024).toFixed(0)} KB for ${s.stats.population} residents, ${s.buildings.length} buildings\n`);
  });

  it('refuses text that is not a save', async () => {
    expect(typeof (await decodeCity('hello'))).toBe('string');
    expect(typeof (await decodeCity('LP1:not-base64-gzip'))).toBe('string');
  });
});
