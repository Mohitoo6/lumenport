import { CELL, MAP, TICKS_PER_HOUR, WORLD } from '../../core/constants';
import { clamp } from '../../core/math';
import { Rng } from '../../core/rng';
import { capacityOf } from '../economy/capacity';
import { ZoneType, zoneDensity, zoneType, type Building } from '../zoning/zones';

/**
 * Disasters and raids. Nothing here is random in the Math.random sense: hazards draw from
 * their own PRNG stream in the save, so a city replays the same way and the growth
 * stream is left alone.
 *
 * Every hazard has three moments: a warning (how early depends on the disaster and
 * defence budgets), the strike, and an end. Damage is decided by a roll per building
 * against a probability that preparedness lowers. The same roll is compared with the
 * unmitigated probability too, so the report can say how many buildings preparation
 * saved.
 */
export type HazardKind = 'earthquake' | 'flood' | 'fire' | 'cyclone' | 'raid';

export const HAZARD_NAMES: Record<HazardKind, string> = {
  earthquake: 'Earthquake',
  flood: 'Flood',
  fire: 'Fire',
  cyclone: 'Cyclone',
  raid: 'Drone raid',
};

/** One attacking drone: where it comes from, what it is aimed at, and its fate. */
export interface Drone {
  fx: number;
  fz: number;
  tx: number;
  tz: number;
  /** Building it is aimed at. */
  target: number;
  /** Ticks: launch and arrival. */
  t0: number;
  t1: number;
  /** Tick it is shot down, or -1 if it gets through. */
  shot: number;
  /** Which launcher fires at it (index into `launchers`). */
  from: number;
  done: boolean;
}

export interface Burning {
  id: number;
  since: number;
}

export interface Hazard {
  id: number;
  kind: HazardKind;
  warnAt: number;
  strikeAt: number;
  endAt: number;
  /** Centre (epicentre, eye, target area) in metres, and reach in metres. */
  x: number;
  z: number;
  radius: number;
  /** 0..1. */
  severity: number;
  /** What the report quotes: Richter magnitude, cyclone category, flood metres, drone count. */
  magnitude: number;
  /** Cyclone: the eye moves from (x0, z0) to (x1, z1) between strike and end. */
  path?: [number, number, number, number];
  /** Flood: highest water level, metres. */
  level?: number;
  drones?: Drone[];
  /** Where interceptors are fired from: defence bases, or the town hall. */
  launchers?: Array<[number, number]>;
  burning?: Burning[];
  /** Damage so far. */
  destroyed: number;
  casualties: number;
  cost: number;
  /** Buildings that would have fallen without preparation. */
  saved: number;
  /** Next tick damage is rolled (cyclone, fire). */
  nextRoll: number;
  /**
   * Most buildings one natural disaster may destroy: 1.5% to 5% of the city by severity.
   * Losing hours of building to one roll of the dice is no fun, however realistic.
   */
  cap?: number;
  /** True once the strike's effects have started. */
  struck: boolean;
}

export interface HazardRecord {
  id: number;
  kind: HazardKind;
  tick: number;
  severity: number;
  magnitude: number;
  destroyed: number;
  casualties: number;
  cost: number;
  saved: number;
  /** Raids: drones sent and shot down. */
  drones?: number;
  intercepted?: number;
  /** Seconds of warning the city had (at normal speed). */
  warning: number;
}

/** Rubble where a building stood. Its zoning comes back when the site is cleared. */
export interface Ruin {
  x: number;
  y: number;
  w: number;
  h: number;
  baseY: number;
  zone: number;
  until: number;
  kind: HazardKind;
  seed: number;
}

export interface HazardState {
  rng: number;
  /** Tick of the next hazard, or -1 while the city is too small to be scheduled. */
  next: number;
  seq: number;
  active: Hazard | null;
  /** Most recent last, at most 12. */
  history: HazardRecord[];
  ruins: Ruin[];
  /** Happiness lost (or, after a repelled raid, gained as negative) and when. */
  shock: number;
  shockAt: number;
}

export function emptyHazards(seed = 0): HazardState {
  return { rng: (seed ^ 0x2c1b3c6d) | 0, next: -1, seq: 0, active: null, history: [], ruins: [], shock: 0, shockAt: 0 };
}

/** Residents a city needs before disasters are scheduled, and before raiders take an interest. */
export const HAZARD_MIN_POPULATION = 400;
export const RAID_MIN_POPULATION = 1000;
/** Hours between hazards, and before the first one. */
export const HAZARD_GAP_HOURS: readonly [number, number] = [9, 16];
export const FIRST_HAZARD_HOURS: readonly [number, number] = [5, 9];
/** Ruins are cleared and the land can be built on again after this many hours. */
export const RUIN_HOURS = 2.5;
/** How long a disaster weighs on the city's mood. */
export const SHOCK_HOURS = 5;
/** Drone flight speed, metres per tick (64 m/s), and how far out they are first seen. */
const DRONE_SPEED = 3.2;
const DRONE_RANGE = 950;

/** Share of the people in a destroyed building who die, before evacuation and hospitals. */
const LETHALITY: Record<HazardKind, number> = { earthquake: 0.1, flood: 0.04, fire: 0.06, cyclone: 0.05, raid: 0.12 };

export interface HazardEnv {
  /** 0..1 from the disaster-management budget. */
  preparedness: number;
  /** 0..1 from the defence budget. */
  defence: number;
  /** Health department's multiplier (0.6..1.4): fewer deaths with better hospitals. */
  health: number;
  /** Fire cover per cell, 0..1. */
  fireCover: Float32Array;
  /** Centres of finished defence bases, metres. */
  bases: Array<[number, number]>;
  /** Centre of the town hall, metres (where interceptors fire from without a base). */
  townHall: [number, number] | null;
  season: string;
  /** True if the map has open water (rivers can flood). */
  hasWater: boolean;
  /** Removes a building as a ruin. Returns false if it could not. */
  destroy(b: Building, kind: HazardKind): boolean;
  /** Charges a repair bill. */
  charge(cost: number): void;
}

export interface HazardEvents {
  warned: Hazard | null;
  struck: Hazard | null;
  ended: HazardRecord | null;
}

/** How likely the city is to intercept each drone, 0..0.97. */
export function interceptChance(defence: number, bases: number): number {
  return clamp(0.12 + 0.6 * defence + 0.13 * Math.min(3, bases), 0, 0.97);
}

/** Warning in ticks, from the budgets (and, for raids, the radar of each base). */
export function warningTicks(kind: HazardKind, env: Pick<HazardEnv, 'preparedness' | 'defence' | 'bases'>): number {
  if (kind === 'raid') return Math.round(200 + 700 * env.defence + 200 * Math.min(2, env.bases.length));
  // Earthquakes give seconds, not minutes, even with the best seismic network.
  if (kind === 'earthquake') return Math.round(60 + 300 * env.preparedness);
  return Math.round(200 + 900 * env.preparedness);
}

function centre(b: Building): [number, number] {
  return [(b.x + b.w / 2) * CELL, (b.y + b.h / 2) * CELL];
}

function finishedZoned(buildings: ReadonlyArray<Building | null>): Building[] {
  const out: Building[] = [];
  for (const b of buildings) if (b && b.kind === 0 && b.progress >= 1) out.push(b);
  return out;
}

/** Relative chance of each kind of hazard in this city and season. */
export function hazardWeights(population: number, funds: number, season: string, hasWater: boolean): Record<HazardKind, number> {
  const monsoon = season === 'varsha';
  const summer = season === 'grishma';
  const autumn = season === 'sharad' || season === 'hemant';
  return {
    earthquake: 0.8,
    fire: summer ? 2.2 : 1.1,
    flood: hasWater ? (monsoon ? 3 : 0.25) : 0,
    cyclone: monsoon || autumn ? 1.3 : 0.2,
    raid: population >= RAID_MIN_POPULATION ? clamp(0.8 + funds / 150000, 0.8, 2.5) : 0,
  };
}

function pickKind(rng: Rng, w: Record<HazardKind, number>): HazardKind {
  const kinds = Object.keys(w) as HazardKind[];
  let total = 0;
  for (const k of kinds) total += w[k];
  let r = rng.next() * total;
  for (const k of kinds) {
    r -= w[k];
    if (r <= 0) return k;
  }
  return 'fire';
}

export interface StartArgs {
  kind: HazardKind;
  tick: number;
  severity: number;
  buildings: ReadonlyArray<Building | null>;
  population: number;
}

/** Begins a hazard's warning. Returns null when there is nothing for it to hit. */
export function startHazard(h: HazardState, env: HazardEnv, a: StartArgs): Hazard | null {
  const rng = new Rng(h.rng);
  const homes = finishedZoned(a.buildings);
  const sev = clamp(a.severity, 0.05, 1);
  const lead = warningTicks(a.kind, env);
  const strikeAt = a.tick + lead;
  const any = homes.length > 0 ? homes[rng.int(homes.length)]! : null;
  const [cx, cz] = any ? centre(any) : [WORLD / 2, WORLD / 2];
  const hz: Hazard = {
    id: ++h.seq,
    kind: a.kind,
    warnAt: a.tick,
    strikeAt,
    endAt: strikeAt + 200,
    x: cx,
    z: cz,
    radius: 300,
    severity: sev,
    magnitude: 0,
    destroyed: 0,
    casualties: 0,
    cost: 0,
    saved: 0,
    nextRoll: strikeAt,
    struck: false,
    cap: Math.max(2, Math.round(homes.length * (0.015 + 0.035 * sev))),
  };
  switch (a.kind) {
    case 'earthquake':
      hz.radius = 220 + 380 * sev;
      hz.magnitude = Math.round((5.2 + 2.3 * sev) * 10) / 10;
      hz.endAt = strikeAt + 220;
      hz.nextRoll = strikeAt + 40;
      break;
    case 'flood':
      hz.level = Math.round((1 + 2.2 * sev) * 10) / 10;
      hz.magnitude = hz.level;
      hz.endAt = strikeAt + 1500;
      hz.nextRoll = strikeAt + 600;
      break;
    case 'cyclone': {
      // The eye crosses the map through the city, from a random side.
      const ang = rng.next() * Math.PI * 2;
      const reach = 900;
      hz.path = [cx - Math.cos(ang) * reach, cz - Math.sin(ang) * reach, cx + Math.cos(ang) * reach, cz + Math.sin(ang) * reach];
      hz.radius = 200 + 160 * sev;
      hz.magnitude = 1 + Math.round(4 * sev);
      hz.endAt = strikeAt + 1400;
      hz.nextRoll = strikeAt + 40;
      break;
    }
    case 'fire': {
      // Fires start where there is fuel: factories, then dense shops and flats.
      if (homes.length === 0) return null;
      let best = homes[rng.int(homes.length)]!;
      for (let k = 0; k < 6; k++) {
        const c = homes[rng.int(homes.length)]!;
        const score = (b: Building): number => (zoneType(b.zone) === ZoneType.Industrial ? 2 : 0) + zoneDensity(b.zone) + rng.next();
        if (score(c) > score(best)) best = c;
      }
      [hz.x, hz.z] = centre(best);
      hz.radius = 60;
      hz.burning = [{ id: best.id, since: strikeAt }];
      hz.magnitude = 1;
      hz.endAt = strikeAt + 2400;
      hz.nextRoll = strikeAt + 60;
      break;
    }
    case 'raid': {
      if (homes.length === 0) return null;
      const n = Math.round(clamp(4 + Math.floor(a.population / 700), 4, 26) * (0.7 + 0.6 * sev));
      const p = interceptChance(env.defence, env.bases.length);
      const launchers: Array<[number, number]> = env.bases.length > 0 ? env.bases.slice(0, 4) : env.townHall ? [env.townHall] : [[cx, cz]];
      const ang = rng.next() * Math.PI * 2;
      const drones: Drone[] = [];
      // Raiders go for the valuable parts of town: shops and offices, dense blocks.
      const targets = homes.slice().sort((p1, p2) => zoneDensity(p2.zone) * (zoneType(p2.zone) === ZoneType.Commercial ? 1.5 : 1) - zoneDensity(p1.zone) * (zoneType(p1.zone) === ZoneType.Commercial ? 1.5 : 1));
      const pool = targets.slice(0, Math.max(n * 3, 12));
      let last = strikeAt;
      for (let i = 0; i < n; i++) {
        const t = pool[rng.int(pool.length)]!;
        const [tx, tz] = centre(t);
        const spread = (rng.next() - 0.5) * 0.7;
        const fx = cx + Math.cos(ang + spread) * DRONE_RANGE;
        const fz = cz + Math.sin(ang + spread) * DRONE_RANGE;
        const t0 = strikeAt + i * 14 + rng.int(10);
        const t1 = t0 + Math.round(Math.hypot(tx - fx, tz - fz) / DRONE_SPEED);
        const shot = rng.next() < p ? Math.round(t0 + (t1 - t0) * rng.range(0.5, 0.88)) : -1;
        drones.push({ fx, fz, tx, tz, target: t.id, t0, t1, shot, from: rng.int(launchers.length), done: false });
        last = Math.max(last, t1);
      }
      hz.drones = drones;
      hz.launchers = launchers;
      hz.magnitude = n;
      hz.x = cx + Math.cos(ang) * DRONE_RANGE * 0.6;
      hz.z = cz + Math.sin(ang) * DRONE_RANGE * 0.6;
      hz.endAt = last + 100;
      break;
    }
  }
  h.rng = rng.state;
  h.active = hz;
  return hz;
}

/**
 * The damage roll for one building: destroyed if `r` is under the mitigated chance; it
 * would have been destroyed (and so was saved by preparation) if under the unmitigated one.
 */
function roll(hz: Hazard, env: HazardEnv, b: Building, r: number, p: number, mitigation: number): void {
  if (hz.kind !== 'raid' && hz.cap !== undefined && hz.destroyed >= hz.cap) return;
  const pm = p * (1 - mitigation);
  if (r < pm) {
    const people = b.pop;
    if (env.destroy(b, hz.kind)) {
      hz.destroyed++;
      const evac = hz.kind === 'raid' ? 0.5 * env.defence : 0.75 * env.preparedness;
      hz.casualties += Math.round(people * LETHALITY[hz.kind] * (1 - evac) * (1.5 - 0.5 * env.health));
      // Owners rebuild; the city pays to clear the site and patch the streets.
      const bill = Math.round(45 * b.w * b.h * b.level * (1 + zoneDensity(b.zone) * 0.5) + capacityOf(b) * 2);
      hz.cost += bill;
      env.charge(bill);
    }
  } else if (r < p) hz.saved++;
}

/** Advances the active hazard (or schedules the next). Call every tick or few ticks. */
export function stepHazards(
  h: HazardState,
  env: HazardEnv,
  s: { tick: number; buildings: ReadonlyArray<Building | null>; population: number; funds: number; auto: boolean },
  out: HazardEvents,
): void {
  out.warned = out.struck = out.ended = null;
  const tick = s.tick;
  const hz = h.active;
  if (!hz) {
    if (!s.auto) return;
    if (h.next < 0) {
      if (s.population < HAZARD_MIN_POPULATION) return;
      const rng = new Rng(h.rng);
      h.next = tick + Math.round(rng.range(FIRST_HAZARD_HOURS[0], FIRST_HAZARD_HOURS[1]) * TICKS_PER_HOUR);
      h.rng = rng.state;
      return;
    }
    if (tick < h.next) return;
    const rng = new Rng(h.rng);
    // The city's first disaster is a mild, natural one: a lesson, not a punishment.
    const first = h.history.length === 0;
    const weights = hazardWeights(s.population, s.funds, env.season, env.hasWater);
    if (first) weights.raid = 0;
    const kind = pickKind(rng, weights);
    const severity = first ? rng.range(0.15, 0.35) : Math.pow(rng.range(0.15, 1), 1.3);
    h.next = tick + Math.round(rng.range(HAZARD_GAP_HOURS[0], HAZARD_GAP_HOURS[1]) * TICKS_PER_HOUR);
    h.rng = rng.state;
    out.warned = startHazard(h, env, { kind, tick, severity, buildings: s.buildings, population: s.population });
    return;
  }
  if (tick < hz.strikeAt) return;
  if (!hz.struck) {
    hz.struck = true;
    out.struck = hz;
  }
  const rng = new Rng(h.rng);
  const prep = env.preparedness;
  switch (hz.kind) {
    case 'earthquake':
      if (tick >= hz.nextRoll && hz.nextRoll > 0) {
        hz.nextRoll = -1;
        for (const b of finishedZoned(s.buildings)) {
          const [bx, bz] = centre(b);
          const d = Math.hypot(bx - hz.x, bz - hz.z) / hz.radius;
          if (d >= 1) continue;
          const p = 0.3 * hz.severity * Math.pow(1 - d, 1.4) * (zoneDensity(b.zone) === 3 ? 1.15 : 1);
          roll(hz, env, b, rng.next(), p, 0.6 * prep);
        }
      }
      break;
    case 'flood':
      if (tick >= hz.nextRoll && hz.nextRoll > 0) {
        hz.nextRoll = -1;
        const level = hz.level ?? 1;
        for (const b of finishedZoned(s.buildings)) {
          const depth = level - b.baseY;
          if (depth <= 0.2) continue;
          roll(hz, env, b, rng.next(), clamp(0.28 * depth, 0, 0.8), 0.65 * prep);
        }
      }
      break;
    case 'cyclone':
      if (tick >= hz.nextRoll && tick < hz.endAt) {
        hz.nextRoll = tick + 40;
        const [ex, ez] = cycloneEye(hz, tick);
        for (const b of finishedZoned(s.buildings)) {
          const [bx, bz] = centre(b);
          const d = Math.hypot(bx - ex, bz - ez) / hz.radius;
          if (d >= 1) continue;
          roll(hz, env, b, rng.next(), 0.05 * hz.severity * (1 - d) * (zoneDensity(b.zone) === 1 ? 1.3 : 0.8), 0.6 * prep);
        }
      }
      break;
    case 'fire':
      if (tick >= hz.nextRoll && hz.burning && hz.burning.length > 0) {
        hz.nextRoll = tick + 60;
        const next: Burning[] = [];
        for (const f of hz.burning) {
          const b = s.buildings[f.id];
          if (!b) continue;
          const k = (b.y + (b.h >> 1)) * MAP + b.x + (b.w >> 1);
          const cover = env.fireCover[k] ?? 0;
          // Firefighters put it out, or it burns down.
          if (tick - f.since >= 120 && rng.next() < 0.04 + 0.16 * cover + 0.06 * prep) {
            continue;
          }
          if (tick - f.since >= 480) {
            roll(hz, env, b, rng.next(), 0.9, 0.35 * cover);
            continue;
          }
          next.push(f);
          // Sparks catch the neighbours.
          if (hz.magnitude >= 30) continue;
          for (const o of finishedZoned(s.buildings)) {
            if (o.id === b.id || next.some((n) => n.id === o.id) || hz.burning.some((n) => n.id === o.id)) continue;
            if (o.x > b.x + b.w + 2 || o.x + o.w < b.x - 2 || o.y > b.y + b.h + 2 || o.y + o.h < b.y - 2) continue;
            const p = 0.22 * (1 - 0.85 * cover) * (1 - 0.3 * prep) * (env.season === 'grishma' ? 1.3 : 1);
            if (rng.next() < p) {
              next.push({ id: o.id, since: tick });
              hz.magnitude++;
            }
          }
        }
        hz.burning = next;
        if (next.length === 0) hz.endAt = Math.min(hz.endAt, tick + 60);
      }
      break;
    case 'raid':
      for (const d of hz.drones ?? []) {
        if (d.done) continue;
        if (d.shot >= 0 && tick >= d.shot) {
          d.done = true;
          continue;
        }
        if (tick < d.t1) continue;
        d.done = true;
        const b = s.buildings[d.target];
        if (b && b.kind === 0) roll(hz, env, b, rng.next(), 0.85, 0);
        // The blast reaches the buildings beside it.
        for (const o of finishedZoned(s.buildings)) {
          if (!b || o.id === b.id) continue;
          if (Math.hypot((o.x + o.w / 2) * CELL - d.tx, (o.y + o.h / 2) * CELL - d.tz) > 14) continue;
          roll(hz, env, o, rng.next(), 0.3, 0);
        }
      }
      break;
  }
  h.rng = rng.state;
  if (tick >= hz.endAt) out.ended = endHazard(h, tick, s.buildings);
}

/** Where a cyclone's eye is at a tick. */
export function cycloneEye(hz: Hazard, tick: number): [number, number] {
  const p = hz.path ?? [hz.x, hz.z, hz.x, hz.z];
  const t = clamp((tick - hz.strikeAt) / Math.max(1, hz.endAt - hz.strikeAt), 0, 1);
  return [p[0] + (p[2] - p[0]) * t, p[1] + (p[3] - p[1]) * t];
}

/** Flood water level at a tick: rises for 600 ticks, holds, recedes over the last 600. */
export function floodLevel(hz: Hazard, tick: number): number {
  const top = hz.level ?? 0;
  if (tick < hz.strikeAt) return 0;
  const up = clamp((tick - hz.strikeAt) / 600, 0, 1);
  const down = clamp((hz.endAt - tick) / 600, 0, 1);
  const e = (x: number): number => x * x * (3 - 2 * x);
  return top * Math.min(e(up), e(down));
}

function endHazard(h: HazardState, tick: number, buildings: ReadonlyArray<Building | null>): HazardRecord {
  const hz = h.active!;
  h.active = null;
  const drones = hz.drones?.length;
  const intercepted = hz.drones?.filter((d) => d.shot >= 0).length;
  const rec: HazardRecord = {
    id: hz.id,
    kind: hz.kind,
    tick,
    severity: hz.severity,
    magnitude: hz.magnitude,
    destroyed: hz.destroyed,
    casualties: hz.casualties,
    cost: hz.cost,
    saved: hz.saved,
    drones,
    intercepted,
    warning: Math.round((hz.strikeAt - hz.warnAt) / 20),
  };
  h.history = [...h.history, rec].slice(-12);
  let total = 0;
  for (const b of buildings) if (b && b.kind === 0) total++;
  if (hz.kind === 'raid' && hz.destroyed === 0) {
    // Seeing the sky defended lifts the city a little.
    h.shock = -0.04;
  } else {
    h.shock = clamp(0.03 + (hz.destroyed / Math.max(10, total + hz.destroyed)) * 1.5 + hz.casualties * 0.0015, 0.03, 0.12);
  }
  h.shockAt = tick;
  return rec;
}

/** Happiness the latest disaster is still taking away now (negative after a repelled raid). */
export function shockNow(h: HazardState | undefined, tick: number): number {
  if (!h || h.shock === 0) return 0;
  return h.shock * Math.max(0, 1 - (tick - h.shockAt) / (SHOCK_HOURS * TICKS_PER_HOUR));
}
