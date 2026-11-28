import { clamp } from '../../core/math';

/**
 * City departments. Each gets a share of the city's hourly income, set by the mayor and
 * reviewed at the start of every year. Every department has a legal minimum the city
 * must pay; above it the mayor can spend as much as they like. How well a department is
 * funded is measured against its recommended share:
 *
 *   ratio = share / recommended   (1 = properly funded)
 *
 * and that ratio drives what the department does for the city.
 */
export const enum Dept {
  Defence = 0,
  Disaster = 1,
  Education = 2,
  Health = 3,
  Sanitation = 4,
}

export interface DeptSpec {
  id: 'defence' | 'disaster' | 'education' | 'health' | 'sanitation';
  name: string;
  /** Legal minimum, percent of hourly income. */
  min: number;
  /** What a well-run city spends, percent of hourly income. */
  recommended: number;
  max: number;
  /** How much a well or badly funded department moves residents' happiness. */
  moodWeight: number;
  blurb: string;
}

export const DEPARTMENTS: readonly DeptSpec[] = [
  {
    id: 'defence',
    name: 'Defence and army',
    min: 1,
    recommended: 4,
    max: 20,
    moodWeight: 0.025,
    blurb: 'Radar, air defence and the city regiment: warns of raids earlier and shoots down more attacking drones.',
  },
  {
    id: 'disaster',
    name: 'Disaster management',
    min: 1,
    recommended: 3,
    max: 20,
    moodWeight: 0.02,
    blurb: 'Early warning, rescue teams and building codes: longer warnings, fewer buildings lost, more people evacuated.',
  },
  {
    id: 'education',
    name: 'Education',
    min: 2,
    recommended: 5,
    max: 20,
    moodWeight: 0.06,
    blurb: 'Teachers, books and labs: makes schools and universities count for more.',
  },
  {
    id: 'health',
    name: 'Health',
    min: 2,
    recommended: 5,
    max: 20,
    moodWeight: 0.06,
    blurb: 'Doctors, medicines and ambulances: makes clinics and hospitals count for more and saves lives in a disaster.',
  },
  {
    id: 'sanitation',
    name: 'Sanitation and cleaning',
    min: 1,
    recommended: 3,
    max: 20,
    moodWeight: 0.06,
    blurb: 'Street sweeping, garbage trucks and drains: cleaner air and streets, fewer complaints.',
  },
];

/** Shares (percent of income) a new city starts with: the recommended ones. */
export function defaultShares(): number[] {
  return DEPARTMENTS.map((d) => d.recommended);
}

/** The shares in force, filling in any a save from before departments is missing. */
export function sharesOf(s: { departments?: number[] }): number[] {
  const d = s.departments;
  return DEPARTMENTS.map((spec, i) => clamp(Math.round(d?.[i] ?? spec.recommended), spec.min, spec.max));
}

/** How well each department is funded: 1 is the recommended share. */
export function fundingRatios(shares: readonly number[]): number[] {
  return DEPARTMENTS.map((spec, i) => (shares[i] ?? spec.recommended) / spec.recommended);
}

/**
 * What one department's funding does to happiness, before its weight: a cut below the
 * recommended share hurts in proportion, generous funding helps with diminishing returns.
 */
export function fundingMood(ratio: number): number {
  return ratio < 1 ? ratio - 1 : Math.min(0.6, 0.6 * (1 - Math.exp(-(ratio - 1) * 1.6)));
}

/** What the departments, as funded, do to the city. Plain numbers the sim multiplies in. */
export interface DeptEffects {
  ratios: number[];
  /** Added to city happiness (about -0.14 at the legal minimum, +0.1 at the maximum). */
  mood: number;
  /** Multiplies pollution: dirtier streets with sanitation cut, cleaner when funded. */
  pollution: number;
  /** Multiplies how much school and clinic cover counts for. */
  education: number;
  health: number;
  /** 0..1: how ready the city is for a disaster (warning time, damage avoided). */
  preparedness: number;
  /** 0..1: the air defence's readiness from its budget alone (bases add to it). */
  defence: number;
}

export function deptEffects(shares: readonly number[]): DeptEffects {
  const r = fundingRatios(shares);
  let mood = 0;
  DEPARTMENTS.forEach((spec, i) => (mood += spec.moodWeight * fundingMood(r[i]!)));
  const capped = (x: number): number => clamp(x, 0, 1.5) / 1.5;
  return {
    ratios: r,
    mood,
    pollution: clamp(1.3 - 0.3 * r[Dept.Sanitation]!, 0.7, 1.3),
    education: clamp(0.5 + 0.5 * r[Dept.Education]!, 0.6, 1.4),
    health: clamp(0.5 + 0.5 * r[Dept.Health]!, 0.6, 1.4),
    preparedness: capped(r[Dept.Disaster]!),
    defence: capped(r[Dept.Defence]!),
  };
}

/**
 * How much of their potential the city's taxpayers deliver, from happiness (0..1). A happy
 * city works harder, spends more and pays its taxes; a miserable one does not.
 *   happiness 0.25 -> 85%, 0.5 -> 100%, 0.75 -> 115%, 1 -> 130%
 * Gentle on purpose: a city in trouble should be able to climb out, not spiral down.
 */
export function prosperity(happiness: number): number {
  return clamp(0.7 + 0.6 * happiness, 0.8, 1.3);
}

/** What each department's headquarters adds, once built. */
export interface Headquarters {
  army: boolean;
  disaster: boolean;
  sanitation: boolean;
}

export const HQ_BONUS = { defence: 0.2, preparedness: 0.25, pollution: 0.85, sanitationMood: 0.015 };

/** Department effects with the headquarters the city has built. */
export function withHeadquarters(e: DeptEffects, hq: Headquarters): DeptEffects {
  return {
    ...e,
    defence: Math.min(1, e.defence + (hq.army ? HQ_BONUS.defence : 0)),
    preparedness: Math.min(1, e.preparedness + (hq.disaster ? HQ_BONUS.preparedness : 0)),
    pollution: e.pollution * (hq.sanitation ? HQ_BONUS.pollution : 1),
    mood: e.mood + (hq.sanitation ? HQ_BONUS.sanitationMood : 0),
  };
}

/** The year's budget review opens on the first day of this month (January). */
export const BUDGET_MONTH = 0;
