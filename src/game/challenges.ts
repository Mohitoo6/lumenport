import { TICKS_PER_HOUR, TICKS_PER_STEP } from '../core/constants';
import type { Command } from '../sim/commands';
import { FacilityKind } from '../sim/facilities';
import type { HazardKind } from '../sim/hazards/hazards';
import { RoadType } from '../sim/roads/types';
import { Sim } from '../sim/sim';
import type { GameState } from '../sim/state';

/**
 * Challenges: short missions with a clock and one to three stars, for a quick game and a
 * reason to come back. Each sets up its own city (headless, before it is shown), and is
 * judged by plain rules on the live city.
 */

export interface ChallengeStatus {
  /** One line for the HUD: how it is going. */
  line: string;
  /** 0..1 toward the goal. */
  progress: number;
  /** Set when the challenge is over: stars earned (0 = failed) and why. */
  result?: { stars: number; text: string };
}

export interface Challenge {
  id: string;
  title: string;
  brief: string;
  /** Game hours allowed (one is a real minute at normal speed). */
  hours: number;
  /** Builds the starting city. */
  setup(seed: number): GameState;
  /** Scheduled disasters: [game hour, kind, severity]. */
  hazards?: Array<[number, HazardKind, number]>;
  judge(s: GameState, start: ChallengeStart, hoursUsed: number): ChallengeStatus;
}

/** What the city looked like when the challenge began. */
export interface ChallengeStart {
  buildings: number;
  funds: number;
}

type Road = [ax: number, az: number, bx: number, bz: number, road?: number];

/** A street grid on an avenue spine beside the river (the test town). */
const TOWN_ROADS: Road[] = [
  [1040, 584, 1600, 584, 1],
  [1120, 424, 1120, 744],
  [1248, 424, 1248, 744],
  [1376, 424, 1376, 744],
  [1504, 424, 1504, 744],
  [1040, 488, 1600, 488],
  [1040, 680, 1600, 680],
  [1040, 424, 1600, 424],
  [1376, 744, 1376, 1000],
  [1040, 840, 1600, 840],
];

const TOWN_ZONES: Array<[number, number, number, number, number]> = [
  [131, 47, 199, 51, 5],
  [131, 54, 170, 59, 6],
  [173, 54, 199, 59, 6],
  [131, 62, 154, 70, 7],
  [157, 62, 199, 70, 10],
  [131, 75, 154, 83, 7],
  [157, 75, 199, 83, 11],
  [131, 86, 170, 92, 13],
  [173, 86, 199, 92, 14],
];

const TOWN_SEED = 1337;

/** A grown town to start from: roads, zones, power and water, grown for `hours` game hours. */
function grownTown(hours: number, funds: number, extra: Command[] = []): GameState {
  const sim = Sim.create(TOWN_SEED, 'Riverside');
  sim.autoHazards = false;
  sim.state.funds = 1e7;
  for (const [ax, az, bx, bz, road] of TOWN_ROADS) sim.apply({ type: 'buildRoad', road: road ?? RoadType.Street, ax, az, bx, bz });
  sim.apply({ type: 'placeFacility', kind: FacilityKind.CoalPlant, x: 174, y: 100 });
  sim.apply({ type: 'placeFacility', kind: FacilityKind.WaterTower, x: 173, y: 96 });
  sim.apply({ type: 'placeFacility', kind: FacilityKind.WaterTower, x: 169, y: 96 });
  sim.apply({ type: 'foundTownHall' });
  for (const [x0, y0, x1, y1, zone] of TOWN_ZONES) sim.apply({ type: 'zoneRect', x0, y0, x1, y1, zone });
  for (const c of extra) sim.apply(c);
  const ticks = Math.round(hours * TICKS_PER_HOUR);
  for (let i = 0; i < ticks; i++) sim.tick();
  const s = sim.state;
  s.funds = funds;
  s.loans = [];
  s.goalsDone = 99;
  s.budgetReviews = 1;
  // The clock starts now: no disasters left over, nothing scheduled.
  if (s.hazards) {
    s.hazards.active = null;
    s.hazards.next = -1;
    s.hazards.ruins = [];
  }
  return s;
}

function buildingCount(s: GameState): number {
  let n = 0;
  for (const b of s.buildings) if (b && b.kind === 0 && b.progress >= 1) n++;
  return n;
}

const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

export const CHALLENGES: readonly Challenge[] = [
  {
    id: 'boomtown',
    title: 'Boomtown',
    brief: 'Empty land and $90,000. Reach 2,000 residents within 24 hours: fast for three stars.',
    hours: 24,
    setup: (seed) => {
      const sim = Sim.create(seed, 'Boomtown');
      sim.apply({ type: 'foundTownHall' });
      const s = sim.state;
      s.goalsDone = 99;
      s.budgetReviews = 1;
      s.disastersOff = true;
      return s;
    },
    judge: (s, _start, hours) => {
      const pop = s.stats.population;
      const line = `${pop.toLocaleString('en-US')} of 2,000 residents`;
      if (pop >= 2000) {
        const stars = hours <= 16 ? 3 : hours <= 20 ? 2 : 1;
        return { line, progress: 1, result: { stars, text: `2,000 residents in ${Math.ceil(hours)} hours.` } };
      }
      if (hours >= 24) return { line, progress: pop / 2000, result: { stars: 0, text: `Time is up at ${pop.toLocaleString('en-US')} residents.` } };
      return { line, progress: pop / 2000 };
    },
  },
  {
    id: 'monsoon',
    title: 'Monsoon test',
    brief: 'A riverside town, a monsoon on its way: two floods and a cyclone in 12 hours. Fund your departments, build defences, and keep the town standing and content.',
    hours: 12,
    setup: () => {
      const s = grownTown(9, 45000);
      s.cityName = 'Riverside';
      return s;
    },
    hazards: [
      [3, 'flood', 0.7],
      [7, 'cyclone', 0.75],
      [10, 'flood', 0.95],
    ],
    judge: (s, start, hours) => {
      const now = buildingCount(s);
      const kept = start.buildings > 0 ? Math.min(1, now / start.buildings) : 1;
      const happy = Math.round(s.stats.happiness * 100);
      const line = `${Math.round(kept * 100)}% of buildings standing · happiness ${happy}%`;
      if (hours < 12) return { line, progress: hours / 12 };
      const stars = kept >= 0.97 && happy >= 50 ? 3 : kept >= 0.93 && happy >= 45 ? 2 : kept >= 0.85 ? 1 : 0;
      return { line, progress: 1, result: { stars, text: stars ? `The town came through the monsoon with ${Math.round(kept * 100)}% of its buildings.` : 'The monsoon was too much for the town.' } };
    },
  },
  {
    id: 'gridlock',
    title: 'Gridlock',
    brief: 'A busy town whose streets are jammed. Get traffic flowing (under 15% of speed lost) within 12 hours, and keep as much of the $60,000 as you can.',
    hours: 12,
    setup: () => {
      const s = grownTown(14, 60000);
      s.cityName = 'Jamnagar';
      s.disastersOff = true;
      return s;
    },
    judge: (s, start, hours) => {
      const c = Math.round(s.stats.congestion * 100);
      const line = `${c}% of speed lost to traffic · ${money(s.funds)} left`;
      if (c < 15 && hours >= 2) {
        const kept = s.funds / start.funds;
        const stars = kept >= 0.6 ? 3 : kept >= 0.3 ? 2 : 1;
        return { line, progress: 1, result: { stars, text: `Traffic flows again after ${Math.ceil(hours)} hours, with ${money(s.funds)} left.` } };
      }
      if (hours >= 12) return { line, progress: 1, result: { stars: 0, text: `Still ${c}% of speed lost when time ran out.` } };
      return { line, progress: Math.min(1, hours / 12) };
    },
  },
];

const BEST_KEY = 'metropolis.challenges.v1';

/** Best stars per challenge, in this browser. */
export function bestStars(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

export function recordStars(id: string, stars: number): void {
  const best = bestStars();
  if ((best[id] ?? 0) >= stars) return;
  best[id] = stars;
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // Not remembered.
  }
}

/** Ticks in an economy step, for scheduling. */
export const STEP = TICKS_PER_STEP;
