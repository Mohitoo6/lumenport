import { describe, expect, it } from 'vitest';
import type { CityIssue } from '../../src/game/council/issues';
import { optionsFor } from '../../src/game/council/options';
import { FacilityKind } from '../../src/sim/facilities';
import { RoadType } from '../../src/sim/roads/types';
import type { Sim } from '../../src/sim/sim';
import { grownTown } from './town';

/** Jams on streets where widening would knock down several buildings, or none (cheap). */
function jams(sim: Sim, heavy: boolean): CityIssue[] {
  const out: CityIssue[] = [];
  for (const e of sim.state.roads.edges) {
    if (!e || e.type !== RoadType.Street || e.length < 60) continue;
    const plan = sim.planUpgrade(e.id, RoadType.Avenue);
    if (!plan.ok) continue;
    if (heavy ? plan.displaced.length < 3 : plan.displaced.length > 0) continue;
    const a = sim.state.roads.nodes[e.a]!;
    const b = sim.state.roads.nodes[e.b]!;
    out.push({ key: `traffic:t-${e.id}`, kind: 'traffic', lead: 'roads', severity: 0.8, title: 'Gridlock', summary: 'Jammed.', facts: [], x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, edge: e.id });
  }
  return out;
}

describe('a metro line where a jammed road cannot be widened', () => {
  it('is offered beside the bus line when widening would demolish a block, and demolishes nothing itself', () => {
    const sim = grownTown(400);
    sim.state.funds += 200000;
    const issues = jams(sim, true);
    expect(issues.length).toBeGreaterThan(0);
    let offered = 0;
    for (const issue of issues.slice(0, 4)) {
      const options = optionsFor(sim, issue);
      expect(options.length).toBeLessThanOrEqual(5);
      const metro = options.find((o) => o.title.startsWith('Build a metro line'));
      if (!metro) continue;
      offered++;
      expect(options.some((o) => o.title.startsWith('Start a bus line'))).toBe(true);
      expect(metro.effects.residentsDisplaced).toBe(0);
      expect(metro.effects.jobsLost).toBe(0);
      expect(metro.actions.filter((a) => a.type === 'placeFacility' && a.kind === FacilityKind.MetroStation)).toHaveLength(2);
      expect(options.at(-1)!.title).toBe('Take no action for now');
      // Approving it really builds the stations and the line.
      const lines = sim.state.metro?.lines.filter(Boolean).length ?? 0;
      for (const a of metro.actions) expect(sim.apply(a).ok).toBe(true);
      expect(sim.state.metro!.lines.filter(Boolean).length).toBe(lines + 1);
      break;
    }
    expect(offered).toBe(1);
  });

  it('is not offered where the street can simply be widened', () => {
    const sim = grownTown(400);
    for (const issue of jams(sim, false).slice(0, 3)) expect(optionsFor(sim, issue).some((o) => o.title.startsWith('Build a metro line'))).toBe(false);
  });
});
