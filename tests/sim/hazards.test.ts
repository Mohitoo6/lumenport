import { describe, expect, it } from 'vitest';
import { MAP, TICKS_PER_HOUR } from '../../src/core/constants';
import { cityBudget } from '../../src/sim/economy/budget';
import { DEPARTMENTS, deptEffects, prosperity, sharesOf } from '../../src/sim/economy/departments';
import { FacilityKind } from '../../src/sim/facilities';
import { RUIN_HOURS, interceptChance, type HazardKind } from '../../src/sim/hazards/hazards';
import type { Sim } from '../../src/sim/sim';
import { grownTown, runTicks } from '../game/town';

function runUntilQuiet(sim: Sim, max = 6000): void {
  for (let i = 0; i < max && sim.state.hazards?.active; i++) sim.tick();
}

describe('bulldozing', () => {
  it('clears the zoning under a demolished building, so it does not grow back', () => {
    const sim = grownTown(150);
    const b = sim.state.buildings.find((x) => x && x.kind === 0 && x.progress >= 1)!;
    expect(sim.apply({ type: 'bulldozeBuilding', id: b.id }).ok).toBe(true);
    for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) expect(sim.state.zone[j * MAP + i]).toBe(0);
    runTicks(sim, 2000);
    for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) expect(sim.state.buildingCell[j * MAP + i]).toBe(-1);
  });
});

describe('departments', () => {
  it('every department takes its share of income, and the legal minimum cannot be undercut', () => {
    const sim = grownTown(150);
    const s = sim.state;
    const b = cityBudget(s);
    const total = sharesOf(s).reduce((a, x) => a + x, 0);
    expect(Math.abs(b.departments - (b.income * total) / 100)).toBeLessThan(6);
    sim.apply({ type: 'setDepartment', dept: 0, share: 0 });
    expect(sharesOf(s)[0]).toBe(DEPARTMENTS[0]!.min);
    sim.apply({ type: 'setDepartment', dept: 0, share: 99 });
    expect(sharesOf(s)[0]).toBe(DEPARTMENTS[0]!.max);
    expect(cityBudget(s).defence).toBeGreaterThan(b.defence);
  });

  it('cuts hurt happiness and generous funding helps', () => {
    const low = deptEffects(DEPARTMENTS.map((d) => d.min));
    const rec = deptEffects(DEPARTMENTS.map((d) => d.recommended));
    const high = deptEffects(DEPARTMENTS.map((d) => d.max));
    expect(low.mood).toBeLessThan(-0.05);
    expect(rec.mood).toBeCloseTo(0, 5);
    expect(high.mood).toBeGreaterThan(0.05);
    expect(low.pollution).toBeGreaterThan(1);
    expect(high.preparedness).toBe(1);
  });

  it('a happy city earns more tax than an unhappy one', () => {
    expect(prosperity(0.5)).toBeCloseTo(1);
    expect(prosperity(0.9)).toBeGreaterThan(1.2);
    expect(prosperity(0.1)).toBeLessThan(0.85);
    const sim = grownTown(150);
    const s = sim.state;
    const sad = cityBudget(s, undefined, { ...s.stats, happiness: 0.2 });
    const glad = cityBudget(s, undefined, { ...s.stats, happiness: 0.8 });
    expect(glad.taxR).toBeGreaterThan(sad.taxR * 1.3);
  });
});

describe('disasters and raids', () => {
  const kinds: HazardKind[] = ['earthquake', 'fire', 'flood', 'cyclone', 'raid'];
  for (const kind of kinds) {
    it(`${kind}: warns, strikes, ends with a report`, () => {
      const sim = grownTown(150);
      sim.autoHazards = false;
      let warned = 0;
      let ended = 0;
      sim.events.on('hazardWarned', () => warned++);
      sim.events.on('hazardEnded', () => ended++);
      expect(sim.apply({ type: 'triggerHazard', kind, severity: 1 }).ok).toBe(true);
      expect(sim.apply({ type: 'triggerHazard', kind: 'fire' }).ok).toBe(false);
      runUntilQuiet(sim);
      expect(warned).toBe(1);
      expect(ended).toBe(1);
      const rec = sim.state.hazards!.history.at(-1)!;
      expect(rec.kind).toBe(kind);
      expect(rec.warning).toBeGreaterThan(0);
      expect(sim.state.hazards!.ruins.length).toBe(rec.destroyed);
    });
  }

  it('an earthquake knocks buildings down; the rubble clears and the zoning comes back', () => {
    const sim = grownTown(150);
    sim.autoHazards = false;
    sim.apply({ type: 'triggerHazard', kind: 'earthquake', severity: 1 });
    runUntilQuiet(sim);
    const h = sim.state.hazards!;
    expect(h.history.at(-1)!.destroyed).toBeGreaterThan(0);
    const r = h.ruins[0]!;
    expect(sim.state.zone[r.y * MAP + r.x]).toBe(0);
    expect(sim.state.stats.happiness).toBeLessThan(0.9);
    runTicks(sim, Math.round(RUIN_HOURS * TICKS_PER_HOUR) + 50);
    expect(sim.state.hazards!.ruins.length).toBe(0);
    expect(sim.state.zone[r.y * MAP + r.x]).toBe(r.zone);
  });

  it('a funded defence shoots down more drones', () => {
    expect(interceptChance(0, 0)).toBeLessThan(0.2);
    expect(interceptChance(1, 3)).toBeGreaterThan(0.9);
    const shot = (share: number): number => {
      const sim = grownTown(150);
      sim.autoHazards = false;
      sim.apply({ type: 'setDepartment', dept: 0, share });
      sim.refreshFields();
      sim.apply({ type: 'triggerHazard', kind: 'raid', severity: 1 });
      const d = sim.state.hazards!.active!.drones!;
      return d.filter((x) => x.shot >= 0).length / d.length;
    };
    expect(shot(20)).toBeGreaterThan(shot(2));
  });

  it('better preparedness gives a longer warning', () => {
    const lead = (share: number): number => {
      const sim = grownTown(150);
      sim.autoHazards = false;
      sim.apply({ type: 'setDepartment', dept: 1, share });
      sim.apply({ type: 'triggerHazard', kind: 'cyclone' });
      const hz = sim.state.hazards!.active!;
      return hz.strikeAt - hz.warnAt;
    };
    expect(lead(15)).toBeGreaterThan(lead(1) * 1.6);
  });

  it('a city of a few hundred gets its first hazard scheduled; off means never', () => {
    const sim = grownTown(150);
    expect(sim.state.stats.population).toBeGreaterThan(400);
    runTicks(sim, 8);
    expect(sim.state.hazards!.next).toBeGreaterThan(sim.state.tick);
    sim.apply({ type: 'setDisasters', on: false });
    sim.state.hazards!.next = sim.state.tick + 5;
    runTicks(sim, 40);
    expect(sim.state.hazards!.active).toBeNull();
  });

  it('a developer code unlocks buildings before the city is big enough', () => {
    const sim = grownTown(10);
    expect(sim.planFacility(FacilityKind.DefenceBase, 150, 110).reason).toMatch(/Unlocks/);
    sim.apply({ type: 'unlockAll' });
    expect(sim.planFacility(FacilityKind.DefenceBase, 150, 110).reason).not.toMatch(/Unlocks/);
  });
});
