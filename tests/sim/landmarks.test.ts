import { describe, expect, it } from 'vitest';
import { cityBudget, creditView, loanOffer } from '../../src/sim/economy/budget';
import { FacilityKind } from '../../src/sim/facilities';
import type { Sim } from '../../src/sim/sim';
import { grownTown } from '../game/town';

/** Places a facility on the first site that takes it, and finishes building it. */
function place(sim: Sim, kind: number): boolean {
  sim.state.funds += 100000;
  for (let y = 96; y < 120; y++) {
    for (let x = 120; x < 210; x += 2) {
      if (!sim.planFacility(kind, x, y).ok) continue;
      if (!sim.apply({ type: 'placeFacility', kind, x, y }).ok) continue;
      for (const b of sim.state.buildings) if (b && b.kind === kind) b.progress = 1;
      sim.refreshFields();
      return true;
    }
  }
  return false;
}

describe('headquarters and landmarks', () => {
  it('a city gets one of each', () => {
    const sim = grownTown(150);
    sim.apply({ type: 'unlockAll' });
    expect(place(sim, FacilityKind.Museum)).toBe(true);
    expect(place(sim, FacilityKind.Museum)).toBe(false);
  });

  it('landmarks earn tourism, more in a bigger city', () => {
    const sim = grownTown(150);
    sim.apply({ type: 'unlockAll' });
    expect(cityBudget(sim.state).tourism).toBe(0);
    place(sim, FacilityKind.GiantWheel);
    const now = cityBudget(sim.state).tourism;
    expect(now).toBeGreaterThan(0);
    expect(cityBudget(sim.state, undefined, { ...sim.state.stats, population: 8000 }).tourism).toBeGreaterThan(now);
  });

  it('the bank headquarters lends cheaper and lifts shop and office taxes', () => {
    const sim = grownTown(150);
    sim.apply({ type: 'unlockAll' });
    const before = loanOffer(0, creditView(sim.state)).rate;
    const level = { ...sim.state.stats, happiness: 0.5 };
    const taxC = cityBudget(sim.state, undefined, level).taxC;
    place(sim, FacilityKind.BankHQ);
    expect(loanOffer(0, creditView(sim.state)).rate).toBeCloseTo(before - 0.02, 5);
    expect(cityBudget(sim.state, undefined, level).taxC).toBeGreaterThanOrEqual(Math.round(taxC * 1.05));
  });

  it('the army, disaster and sanitation headquarters strengthen their departments', () => {
    const sim = grownTown(150);
    sim.apply({ type: 'unlockAll' });
    const d0 = { ...sim.dept };
    place(sim, FacilityKind.ArmyHQ);
    place(sim, FacilityKind.DisasterHQ);
    place(sim, FacilityKind.SanitationHQ);
    expect(sim.dept.defence).toBeGreaterThan(d0.defence);
    expect(sim.dept.preparedness).toBeGreaterThan(d0.preparedness);
    expect(sim.dept.pollution).toBeLessThan(d0.pollution);
  });
});
