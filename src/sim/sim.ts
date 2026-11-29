import { CELL, MAP, START_HOUR, TICKS_PER_DAY, TICKS_PER_HOUR, TICKS_PER_STEP } from '../core/constants';
import { Rng } from '../core/rng';
import { Emitter } from '../core/events';
import { OK, fail, type Command, type CommandResult } from './commands';
import { demolishEdge, executePlan, executeUpgrade, planRoad, planUpgrade, type UpgradePlan, type RoadChange, type RoadPlan, type RoadRequest } from './roads/plan';
import { LOAN_TIERS, creditView, loanOffer, cityBudget } from './economy/budget';
import { economyStep, growthRateFor } from './economy/economy';
import { advanceGoals, type Goal } from './goals';
import { FacilityKind, findTownHallSite, isLandmark, isUnique, lockedReason, planFacility, type FacilityPlan } from './facilities';
import { ROAD_SPECS } from './roads/types';
import { Fields } from './fields/fields';
import { weatherAt, type Weather } from './seasons';
import { cellMinHeight } from './map/terrain';
import { Traffic } from './traffic/traffic';
import { POWERED, WATERED, computeUtilities, newNetworks, type Networks } from './utilities/network';
import { MAX_DEPTH, frontageOf, reachesRoad } from './zoning/lots';
import { zoneAlongCells } from './zoning/along';
import { roadAngle } from './zoning/orient';
import { BUS, busLines, servedStops, type BusLine } from './transit/bus';
import { METRO, activeStations, emptyMetro, planMetro, pruneMetro, type MetroPlan } from './transit/metro';
import { ZoneType, zoneCellCost, zoneType } from './zoning/zones';
import { FACING_DX, FACING_DY } from './zoning/zones';
import { createState, type GameState } from './state';
import { advanceConstruction, buildFrontier, growthStep, lotRect, removeBuilding, spawnBuilding, type GrowthResult } from './zoning/growth';
import type { Building } from './zoning/zones';
import { DEPARTMENTS, deptEffects, sharesOf, withHeadquarters, type DeptEffects } from './economy/departments';
import { RUIN_HOURS, emptyHazards, shockNow, startHazard, stepHazards, type Hazard, type HazardEnv, type HazardEvents, type HazardKind, type HazardRecord, type Ruin } from './hazards/hazards';
import { dateOf } from './state';

export interface CellRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type SimEvents = {
  /** Terrain heights changed inside this vertex rectangle. */
  terrainChanged: CellRect;
  /** Tree bytes changed inside this cell rectangle. */
  treesChanged: CellRect;
  /** Roads were added, split or removed. */
  roadsChanged: RoadChange;
  /** Zone codes changed inside this cell rectangle. */
  zonesChanged: CellRect;
  /** Buildings appeared, changed stage or level (`changed`), or were removed. */
  buildingsChanged: { changed: number[]; removed: Building[] };
  speedChanged: number;
  /** The economy took a step (every TICKS_PER_STEP ticks). */
  stepPassed: number;
  /** Midnight passed; the payload is the number of the day that has begun. */
  dayPassed: number;
  /** An hour's budget was settled; the report is in state.report. */
  hourPassed: number;
  /** A goal was reached (and its grant paid, outside sandbox). */
  goalReached: Goal;
  /** A command was applied (or refused). */
  command: { cmd: Command; result: CommandResult };
  /** A whole new state was installed (new game or load). */
  stateReplaced: null;
  /** Metro lines were added or removed. */
  metroChanged: null;
  /** A disaster or raid is coming (warning), has arrived, or is over. */
  hazardWarned: Hazard;
  hazardStruck: Hazard;
  hazardEnded: HazardRecord;
  /** January: the year's department budget is open for review. Payload: the year. */
  budgetReview: number;
};

/**
 * The simulation. Pure TypeScript: no DOM, no three.js (enforced by tsconfig.sim.json).
 * State changes only through `apply` (player commands) and `tick` (time).
 */
/** Happiness lost (0..1 scale) while the treasury is below zero. */
export const EMPTY_TREASURY_MOOD = 0.15;
/** Clearing rubble at once, per cell of ruined lot. */
export const RUBBLE_COST = 120;

export function rubbleCost(ruins: ReadonlyArray<{ w: number; h: number }>): number {
  let cells = 0;
  for (const r of ruins) cells += r.w * r.h;
  return cells * RUBBLE_COST;
}

/** Game hour of the first budget session. */
export const FIRST_BUDGET_HOUR = 12;

export class Sim {
  readonly events = new Emitter<SimEvents>();
  state: GameState;
  /** How eagerly zoned land develops in sandbox mode, 0..1. Otherwise demand decides. */
  growthRate = 0.7;
  /** Road networks and their power and water balance. Derived, never saved. */
  readonly net: Networks = newNetworks();
  /** Pollution, crime, land value, happiness and service coverage. Derived, never saved. */
  readonly fields = new Fields();
  /** Vehicles on the roads. Derived, never saved. */
  readonly traffic: Traffic;
  /** Bus lines, from where the stops are. Derived, never saved. */
  busLines: BusLine[] = [];
  /** The season's weather at the current tick. Derived from the tick and the seed, never saved. */
  weather: Weather;
  private netDirty = true;
  private utilDirty = true;
  private readonly rates: number[] = [0, 0, 0, 0];
  /** Cached list of cells where a building could start; null means it must be rebuilt. */
  private frontier: number[] | null = null;
  private readonly changedIds: number[] = [];
  /** What the departments do, as funded now. Derived, never saved. */
  dept: DeptEffects = deptEffects(sharesOf({}));
  /** Called before every command is carried out (the game keeps undo snapshots with it). */
  beforeCommand: ((cmd: Command) => void) | null = null;
  /** Automatic disasters can be held off by scripts (tests, screenshots) without touching the save. */
  autoHazards = true;
  private readonly hazardOut: HazardEvents = { warned: null, struck: null, ended: null };

  constructor(state: GameState) {
    this.state = state;
    this.traffic = new Traffic(state);
    this.traffic.reset(state);
    this.weather = weatherAt(state.tick, state.seed);
    this.traffic.speedFactor = this.weather.roadSpeed;
  }

  static create(seed: number, cityName?: string): Sim {
    return new Sim(createState(seed, cityName));
  }

  replaceState(state: GameState): void {
    this.state = state;
    this.waterKnown = null;
    this.dept = this.computeDept();
    this.weather = weatherAt(state.tick, state.seed);
    this.traffic.speedFactor = this.weather.roadSpeed;
    this.frontier = null;
    this.netDirty = true;
    this.utilDirty = true;
    this.traffic.reset(state);
    this.refreshUtilities();
    this.refreshFields();
    this.events.emit('stateReplaced', null);
  }

  /** Advances the simulation by one fixed step. */
  tick(): void {
    const s = this.state;
    s.tick++;

    const changed = this.changedIds;
    changed.length = 0;
    const building = s.constructing.length;
    advanceConstruction(s, changed);
    // A young town builds twice as fast: the first minutes should show things happening.
    if (this.earlyBoom()) advanceConstruction(s, changed);
    if (s.constructing.length !== building) this.utilDirty = true;
    const newStep = s.tick % TICKS_PER_STEP === 0;
    if (newStep) {
      // The weather moves with the clock: a new season changes what the city needs.
      const before = this.weather;
      this.weather = weatherAt(s.tick, s.seed);
      this.traffic.speedFactor = this.weather.roadSpeed;
      if (before.powerDemand !== this.weather.powerDemand || before.waterDemand !== this.weather.waterDemand) this.utilDirty = true;
    }
    if (s.tick % 8 === 0) {
      if (this.utilDirty || newStep) this.refreshUtilities();
      this.grow(changed);
    }
    if (changed.length > 0) this.events.emit('buildingsChanged', { changed: changed.slice(), removed: [] });

    this.traffic.tick();
    if (s.tick % 4 === 0) this.stepHazards();
    if (s.tick % 40 === 0) this.clearRuins();

    if (newStep) {
      const step = s.tick / TICKS_PER_STEP;
      s.stats.congestion = this.traffic.congestion;
      s.stats.vehicles = this.traffic.count;
      // The layers change slowly; every few steps is plenty.
      if (step % 4 === 0) this.refreshFields();
      economyStep(s.buildings, s.tax, s.stats);
      for (const g of advanceGoals(s)) this.events.emit('goalReached', g);
      this.events.emit('stepPassed', step);
      // The budget settles on the hour.
      if (s.tick % TICKS_PER_HOUR === 0) {
        this.settleBudget(s.tick / TICKS_PER_HOUR);
        // The first budget session comes early (12 hours in, about 12 minutes of play), so
        // players meet the departments long before the first January.
        if (s.tick / TICKS_PER_HOUR === FIRST_BUDGET_HOUR && !(s.budgetReviews ?? 0) && s.stats.population > 0) this.events.emit('budgetReview', dateOf(s.tick).year);
      }
      // The day turns at midnight; a city is founded at START_HOUR.
      if ((s.tick + START_HOUR * TICKS_PER_HOUR) % TICKS_PER_DAY === 0) {
        this.events.emit('dayPassed', (s.tick + START_HOUR * TICKS_PER_HOUR) / TICKS_PER_DAY);
        // Each January the year's budget comes up for review.
        const d = dateOf(s.tick);
        if (d.month === 0 && (s.budgetYear ?? 0) < d.year) this.events.emit('budgetReview', d.year);
      }
    }
  }

  /** Checks a metro line without building it (for the tool's preview). */
  planMetro(a: number, b: number, via: ReadonlyArray<readonly [number, number]>): MetroPlan {
    return planMetro(this.state, a, b, via);
  }

  /** Recomputes the data layers and the city's average happiness. */
  refreshFields(): void {
    const s = this.state;
    const st = s.stats;
    const labor = st.population * 0.55;
    const unemployment = labor > 0 ? Math.max(0, 1 - st.employed / labor) : 0;
    // Stations on a metro line and stops on a bus line are the ones that serve anyone.
    const live = activeStations(s);
    for (const id of servedStops(this.busLines)) live.add(id);
    this.dept = this.computeDept();
    const mood = this.fields.update(s.buildings, s.roads, s.roadCell, s.heights, this.traffic.density, s.tax, unemployment, st.congestion, live, this.dept);
    // The season colours the mood a little: festivals lift it, heat and cold wear on it.
    // An empty treasury means unpaid staff and patchy services: residents notice.
    const broke = !s.sandbox && s.funds < 0 ? EMPTY_TREASURY_MOOD : 0;
    // Departments: underfunded ones hurt, generous ones help. A disaster weighs on the
    // city for some hours afterwards.
    const people = st.population > 0 ? this.dept.mood : 0;
    st.happiness = Math.max(0, Math.min(1, mood + this.weather.mood - broke + people - shockNow(s.hazards, s.tick)));
    // Residents within reach of a connected station ride instead of driving.
    // A resident near both takes the metro; the bus picks up some of the rest.
    const transit = this.fields.coverage[6]!;
    const bus = this.fields.coverage[7]!;
    let riders = 0;
    let busRiders = 0;
    for (const b of s.buildings) {
      if (!b || b.kind !== 0 || b.pop <= 0 || zoneType(b.zone) !== ZoneType.Residential) continue;
      const k = (b.y + (b.h >> 1)) * MAP + b.x + (b.w >> 1);
      const metro = METRO.uptake * transit[k]!;
      riders += b.pop * metro;
      busRiders += b.pop * (1 - metro) * BUS.uptake * bus[k]!;
    }
    st.metroRiders = Math.round(riders);
    st.busRiders = Math.round(busRiders);
  }

  /** Recomputes power and water on every road network. */
  refreshUtilities(): void {
    const s = this.state;
    computeUtilities(s.buildings, s.roadCell, this.net, this.netDirty, Math.floor(s.tick / TICKS_PER_STEP), s.stats, { power: this.weather.powerDemand, water: this.weather.waterDemand });
    // Bus lines follow the road networks and the stops on them.
    this.busLines = busLines(s.buildings, this.net);
    this.traffic.setBusLines(this.busLines);
    s.stats.buses = this.busLines.reduce((a, l) => a + l.buses, 0);
    // Sandbox cities need no plants: everything counts as connected.
    if (s.sandbox) for (const b of s.buildings) if (b) b.flags |= POWERED | WATERED;
    this.netDirty = false;
    this.utilDirty = false;
  }

  /** Books one hour of income and spending, and moves every loan one payment on. */
  private settleBudget(hour: number): void {
    const s = this.state;
    cityBudget(s, s.report);
    if (!s.sandbox) s.funds += s.report.net;
    for (let i = s.loans.length - 1; i >= 0; i--) {
      if (--s.loans[i]!.hoursLeft <= 0) s.loans.splice(i, 1);
    }
    this.events.emit('hourPassed', hour);
  }

  /** True if the street in front of cell (i, j) has spare power and water. */
  readonly served = (i: number, j: number): boolean => {
    const f: number = frontageOf(this.state, i, j);
    if (f < 0) return false;
    const c = this.net.comp[(j + FACING_DY[f as 0]!) * MAP + i + FACING_DX[f as 0]!]!;
    if (c < 0) return false;
    const n = this.net;
    return n.powerSupply[c]! > n.powerDemand[c]! && n.waterSupply[c]! > n.waterDemand[c]!;
  };

  /** Takes money for a build. Returns false (and takes nothing) if the city cannot pay. */
  /** Sets the zone of each cell; re-zoning under a building clears it (the land gets a new use). */
  private paintZone(cells: readonly number[], zone: number): Building[] {
    const s = this.state;
    const removed: Building[] = [];
    for (const k of cells) {
      const id = s.buildingCell[k]!;
      if (id >= 0) {
        const b = removeBuilding(s, id);
        if (b) removed.push(b);
      }
      s.zone[k] = zone;
    }
    return removed;
  }

  private charge(cost: number): boolean {
    const s = this.state;
    if (s.sandbox) return true;
    if (s.funds < cost) return false;
    s.funds -= cost;
    return true;
  }

  /** True if a planned road would run over the town hall. */
  private roadHitsLandmark(plan: RoadPlan): boolean {
    const s = this.state;
    const hw = ROAD_SPECS[plan.type].width / 2;
    const steps = Math.max(2, Math.ceil(plan.length / 3));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      const x = u * u * plan.ax + 2 * u * t * plan.cx + t * t * plan.bx;
      const z = u * u * plan.az + 2 * u * t * plan.cz + t * t * plan.bz;
      for (let j = Math.floor((z - hw) / CELL); j <= Math.floor((z + hw) / CELL); j++) {
        for (let i = Math.floor((x - hw) / CELL); i <= Math.floor((x + hw) / CELL); i++) {
          if (i < 0 || j < 0 || i >= MAP || j >= MAP) continue;
          if (Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) >= hw) continue;
          const id = s.buildingCell[j * MAP + i]!;
          if (id >= 0 && isLandmark(s.buildings[id]?.kind ?? 0)) return true;
        }
      }
    }
    return false;
  }

  /** Dry run of rebuilding a road segment as another type. */
  planUpgrade(edge: number, road: number): UpgradePlan {
    return planUpgrade(this.state.roads, this.state, edge, road);
  }

  /** Dry run of placing a facility centred on a cell. */
  planFacility(kind: number, i: number, j: number): FacilityPlan {
    const plan = planFacility(this.state, kind, i, j);
    const locked = lockedReason(kind, this.state.stats.population, this.state.sandbox || !!this.state.unlockAll);
    if (locked) return { ...plan, ok: false, reason: locked };
    if (isUnique(kind) && this.state.buildings.some((b) => b && b.kind === kind)) return { ...plan, ok: false, reason: 'The city already has one' };
    return plan;
  }

  private grow(changed: number[]): void {
    const s = this.state;
    this.frontier ??= buildFrontier(s);
    const rng = new Rng(s.rng);
    const result: GrowthResult = { spawned: [], upgraded: [] };
    const rates = this.rates;
    for (let t = 1; t <= 3; t++) rates[t] = s.sandbox ? this.growthRate : Math.min(1, growthRateFor(s.stats.demand[t]!) * (this.earlyBoom() ? 1.6 : 1));
    // Nothing grows on rubble until the site is cleared.
    const ruins = s.hazards?.ruins ?? [];
    const free = (i: number, j: number): boolean => !ruins.some((r) => i >= r.x && i < r.x + r.w && j >= r.y && j < r.y + r.h);
    const canGrow = s.sandbox ? (ruins.length ? free : undefined) : ruins.length ? (i: number, j: number) => free(i, j) && this.served(i, j) : this.served;
    growthStep(s, this.frontier, rng, rates, result, canGrow, s.sandbox ? undefined : this.fields.landValue);
    if (result.spawned.length > 0) this.utilDirty = true;
    s.rng = rng.state;
    for (const b of result.spawned) {
      const dir = roadAngle(s.roads, s.roadCell, b);
      if (dir !== undefined) b.dir = dir;
      const r = lotRect(b);
      this.events.emit('terrainChanged', r);
      this.events.emit('treesChanged', r);
      changed.push(b.id);
    }
    for (const b of result.upgraded) changed.push(b.id);
  }

  /** Removes zoning and buildings from cells a road now covers. */
  private clearUnderRoads(change: RoadChange): void {
    const s = this.state;
    if (!(change.x1 >= change.x0)) return;
    const pad = 40;
    const x0 = Math.max(0, Math.floor((change.x0 - pad) / CELL));
    const y0 = Math.max(0, Math.floor((change.z0 - pad) / CELL));
    const x1 = Math.min(MAP - 1, Math.ceil((change.x1 + pad) / CELL));
    const y1 = Math.min(MAP - 1, Math.ceil((change.z1 + pad) / CELL));
    const removed: Building[] = [];
    let zoned = false;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const k = j * MAP + i;
        if (s.roadCell[k]! < 0) continue;
        if (s.zone[k] !== 0) {
          s.zone[k] = 0;
          zoned = true;
        }
        const id = s.buildingCell[k]!;
        if (id >= 0) {
          const b = removeBuilding(s, id);
          if (b) removed.push(b);
        }
      }
    }
    // Zoning that no longer reaches any road (its road was removed) can never be built on.
    const r0x = Math.max(0, x0 - MAX_DEPTH);
    const r0y = Math.max(0, y0 - MAX_DEPTH);
    const r1x = Math.min(MAP - 1, x1 + MAX_DEPTH);
    const r1y = Math.min(MAP - 1, y1 + MAX_DEPTH);
    for (let j = r0y; j <= r1y; j++) {
      for (let i = r0x; i <= r1x; i++) {
        const k = j * MAP + i;
        if (s.zone[k] !== 0 && s.buildingCell[k]! < 0 && !reachesRoad(s, i, j)) {
          s.zone[k] = 0;
          zoned = true;
        }
      }
    }
    if (zoned) this.events.emit('zonesChanged', { x0: r0x, y0: r0y, x1: r1x, y1: r1y });
    if (removed.length > 0) this.events.emit('buildingsChanged', { changed: [], removed });
  }

  /** The departments as funded, with the headquarters the city has finished. */
  computeDept(): DeptEffects {
    const s = this.state;
    const has = (k: number): boolean => s.buildings.some((b) => b && b.kind === k && b.progress >= 1);
    return withHeadquarters(deptEffects(sharesOf(s)), { army: has(FacilityKind.ArmyHQ), disaster: has(FacilityKind.DisasterHQ), sanitation: has(FacilityKind.SanitationHQ) });
  }

  /** Below this many residents a new town grows faster (see `tick` and `grow`). */
  static readonly BOOM_UNTIL = 500;

  private earlyBoom(): boolean {
    return !this.state.sandbox && this.state.stats.population < Sim.BOOM_UNTIL;
  }

  /** What the hazards module needs to know about the city right now. */
  private hazardEnv(): HazardEnv {
    const s = this.state;
    const bases: Array<[number, number]> = [];
    let townHall: [number, number] | null = null;
    for (const b of s.buildings) {
      if (!b || b.progress < 1) continue;
      const c: [number, number] = [(b.x + b.w / 2) * CELL, (b.y + b.h / 2) * CELL];
      if (b.kind === FacilityKind.DefenceBase) bases.push(c);
      else if (b.kind === FacilityKind.TownHall) townHall = c;
    }
    return {
      preparedness: this.dept.preparedness,
      defence: this.dept.defence,
      health: this.dept.health,
      fireCover: this.fields.coverage[2]!,
      bases,
      townHall,
      season: this.weather.season,
      hasWater: this.hasWater(),
      destroy: (b, kind) => this.destroy(b, kind),
      charge: (cost) => {
        if (!s.sandbox) s.funds -= cost;
      },
    };
  }

  private waterKnown: boolean | null = null;
  private hasWater(): boolean {
    if (this.waterKnown === null) {
      const h = this.state.heights;
      let n = 0;
      for (let k = 0; k < h.length; k += 7) if (h[k]! < -0.3) n++;
      this.waterKnown = n > 20;
    }
    return this.waterKnown;
  }

  /** Moves the active disaster on, or schedules the next one. */
  private stepHazards(): void {
    const s = this.state;
    s.hazards ??= emptyHazards(s.seed);
    const h = s.hazards;
    const auto = this.autoHazards && !s.disastersOff && !s.sandbox;
    if (!h.active && !auto) return;
    const out = this.hazardOut;
    stepHazards(h, this.hazardEnv(), { tick: s.tick, buildings: s.buildings, population: s.stats.population, funds: s.funds, auto }, out);
    if (out.warned) this.events.emit('hazardWarned', out.warned);
    if (out.struck) this.events.emit('hazardStruck', out.struck);
    if (out.ended) {
      this.refreshFields();
      this.events.emit('hazardEnded', out.ended);
    }
  }

  /** Knocks a zoned building down to rubble. Its zoning returns once the site is cleared. */
  private destroy(b: Building, kind: HazardKind): boolean {
    const s = this.state;
    if (b.kind !== 0 || !s.buildings[b.id]) return false;
    const zone = b.zone;
    removeBuilding(s, b.id);
    for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) s.zone[j * MAP + i] = 0;
    s.hazards!.ruins.push({ x: b.x, y: b.y, w: b.w, h: b.h, baseY: b.baseY, zone, until: s.tick + Math.round(RUIN_HOURS * TICKS_PER_HOUR), kind, seed: b.seed });
    this.frontier = null;
    this.utilDirty = true;
    this.events.emit('zonesChanged', lotRect(b));
    this.events.emit('buildingsChanged', { changed: [], removed: [b] });
    return true;
  }

  /** Clears rubble whose time is up and gives the land its zoning back. */
  private clearRuins(): void {
    const s = this.state;
    const ruins = s.hazards?.ruins;
    if (!ruins || ruins.length === 0) return;
    const keep: Ruin[] = [];
    for (const r of ruins) {
      if (s.tick < r.until) {
        keep.push(r);
        continue;
      }
      for (let j = r.y; j < r.y + r.h; j++) {
        for (let i = r.x; i < r.x + r.w; i++) {
          const k = j * MAP + i;
          if (s.zone[k] === 0 && s.buildingCell[k]! < 0 && s.roadCell[k]! < 0) s.zone[k] = r.zone;
        }
      }
      this.frontier = null;
      this.events.emit('zonesChanged', lotRect(r));
    }
    s.hazards!.ruins = keep;
  }

  /** Dry run of a road: validity, attachment points, length and cost. Changes nothing. */
  planRoad(req: RoadRequest): RoadPlan {
    return planRoad(this.state.roads, this.state.heights, req);
  }

  private roadChanged(change: RoadChange): void {
    this.traffic.reset();
    this.frontier = null;
    this.netDirty = true;
    this.utilDirty = true;
    this.clearUnderRoads(change);
    if (change.terrain) this.events.emit('terrainChanged', change.terrain);
    if (change.trees) this.events.emit('treesChanged', change.trees);
    this.events.emit('roadsChanged', change);
  }

  /** Carries out a player command and announces the outcome. */
  apply(cmd: Command): CommandResult {
    this.beforeCommand?.(cmd);
    const result = this.run(cmd);
    // A station that was demolished (or built over) takes its lines with it.
    if (result.ok && pruneMetro(this.state)) this.events.emit('metroChanged', null);
    this.events.emit('command', { cmd, result });
    return result;
  }

  private run(cmd: Command): CommandResult {
    const s = this.state;
    switch (cmd.type) {
      case 'setSpeed':
        if (cmd.speed < 0 || cmd.speed > 3) return fail('Invalid speed');
        s.speed = cmd.speed;
        this.events.emit('speedChanged', cmd.speed);
        return OK;
      case 'renameCity': {
        const name = cmd.name.trim();
        if (!name) return fail('Name cannot be empty');
        s.cityName = name.slice(0, 40);
        return OK;
      }
      case 'buildRoad': {
        const plan = planRoad(s.roads, s.heights, cmd);
        if (!plan.ok) return fail(plan.reason);
        if (this.roadHitsLandmark(plan)) return fail('The town hall is in the way');
        if (!this.charge(plan.cost)) return fail('Not enough money');
        this.roadChanged(executePlan(s.roads, s, plan));
        return { ok: true, cost: plan.cost };
      }
      case 'upgradeRoad': {
        const plan = planUpgrade(s.roads, s, cmd.edge, cmd.road);
        if (!plan.ok) return fail(plan.reason);
        if (plan.displaced.some((id) => isLandmark(s.buildings[id]?.kind ?? 0))) return fail('The town hall is in the way');
        if (!this.charge(plan.cost)) return fail('Not enough money');
        this.roadChanged(executeUpgrade(s.roads, s, cmd.edge, cmd.road));
        return { ok: true, cost: plan.cost };
      }
      case 'bulldozeRoad': {
        const change = demolishEdge(s.roads, s, cmd.edge);
        if (!change) return fail('No road there');
        this.roadChanged(change);
        return OK;
      }
      case 'zoneRect': {
        const x0 = Math.max(1, Math.min(cmd.x0, cmd.x1));
        const y0 = Math.max(1, Math.min(cmd.y0, cmd.y1));
        const x1 = Math.min(MAP - 2, Math.max(cmd.x0, cmd.x1));
        const y1 = Math.min(MAP - 2, Math.max(cmd.y0, cmd.y1));
        if (x1 < x0 || y1 < y0) return fail('Outside the city limits');
        if (cmd.zone < 0 || cmd.zone > 15 || (cmd.zone !== 0 && ((cmd.zone & 3) === 0 || cmd.zone >> 2 === 0))) return fail('Invalid zone');
        const cells: number[] = [];
        let tooFar = 0;
        for (let j = y0; j <= y1; j++) {
          for (let i = x0; i <= x1; i++) {
            const k = j * MAP + i;
            if (s.zone[k] === cmd.zone || s.roadCell[k]! >= 0) continue;
            if (cmd.zone !== 0 && cellMinHeight(s.heights, i, j) < 0.5) continue;
            if (cmd.zone !== 0 && !reachesRoad(s, i, j)) {
              tooFar++;
              continue;
            }
            // The town hall is never zoned over.
            const id = s.buildingCell[k]!;
            if (id >= 0 && isLandmark(s.buildings[id]?.kind ?? 0)) continue;
            cells.push(k);
          }
        }
        if (cells.length === 0) {
          if (cmd.zone === 0) return fail('Nothing to clear here');
          return fail(tooFar > 0 ? `Zone land within ${MAX_DEPTH} cells of a road` : 'Nothing here can be zoned');
        }
        const cost = cells.length * zoneCellCost(cmd.zone);
        if (!this.charge(cost)) return fail(`Not enough money: zoning these ${cells.length} cells costs $${cost.toLocaleString('en-US')}`);
        const removed = this.paintZone(cells, cmd.zone);
        this.frontier = null;
        this.events.emit('zonesChanged', { x0, y0, x1, y1 });
        if (removed.length > 0) this.events.emit('buildingsChanged', { changed: [], removed });
        return { ok: true, cost: s.sandbox ? 0 : cost, count: cells.length };
      }
      case 'buildMetro': {
        const plan = planMetro(s, cmd.a, cmd.b, cmd.via ?? []);
        if (!plan.ok) return fail(plan.reason);
        if (!s.sandbox && s.funds < plan.cost) return fail(`Not enough money: this line costs $${plan.cost.toLocaleString('en-US')}`);
        s.metro ??= emptyMetro();
        const line = { id: s.metro.lines.length, a: cmd.a, b: cmd.b, pts: plan.pts, length: Math.round(plan.length) };
        s.metro.lines.push(line);
        if (!s.sandbox) s.funds -= plan.cost;
        this.refreshFields();
        this.events.emit('metroChanged', null);
        return { ok: true, cost: plan.cost };
      }
      case 'metroBetween': {
        const at = ([i, j]: [number, number]): number => (i >= 0 && j >= 0 && i < MAP && j < MAP ? s.buildingCell[j * MAP + i]! : -1);
        const a = at(cmd.a);
        const b = at(cmd.b);
        if (a < 0 || b < 0 || s.buildings[a]?.kind !== FacilityKind.MetroStation || s.buildings[b]?.kind !== FacilityKind.MetroStation) return fail('No metro station there');
        // Stations a plan has just placed are still going up: the line is laid with them.
        const plan = planMetro(s, a, b, [], true);
        if (!plan.ok) return fail(plan.reason);
        if (!s.sandbox && s.funds < plan.cost) return fail(`Not enough money: this line costs $${plan.cost.toLocaleString('en-US')}`);
        s.metro ??= emptyMetro();
        s.metro.lines.push({ id: s.metro.lines.length, a, b, pts: plan.pts, length: Math.round(plan.length) });
        if (!s.sandbox) s.funds -= plan.cost;
        this.refreshFields();
        this.events.emit('metroChanged', null);
        return { ok: true, cost: plan.cost };
      }
      case 'removeMetro': {
        const l = s.metro?.lines[cmd.line];
        if (!l) return fail('No metro line there');
        s.metro!.lines[cmd.line] = null;
        this.refreshFields();
        this.events.emit('metroChanged', null);
        return OK;
      }
      case 'zoneAlong': {
        if (cmd.zone < 0 || cmd.zone > 15 || (cmd.zone !== 0 && ((cmd.zone & 3) === 0 || cmd.zone >> 2 === 0))) return fail('Invalid zone');
        const cells = zoneAlongCells(s, cmd.edges, cmd.zone);
        if (cells.length === 0) return fail(cmd.zone === 0 ? 'Nothing to clear along this road' : 'No free land along this road');
        const cost = cells.length * zoneCellCost(cmd.zone);
        if (!this.charge(cost)) return fail(`Not enough money: zoning these ${cells.length} cells costs $${cost.toLocaleString('en-US')}`);
        const removed = this.paintZone(cells, cmd.zone);
        let x0 = MAP;
        let y0 = MAP;
        let x1 = 0;
        let y1 = 0;
        for (const k of cells) {
          const i = k % MAP;
          const j = (k / MAP) | 0;
          if (i < x0) x0 = i;
          if (i > x1) x1 = i;
          if (j < y0) y0 = j;
          if (j > y1) y1 = j;
        }
        this.frontier = null;
        this.events.emit('zonesChanged', { x0, y0, x1, y1 });
        if (removed.length > 0) this.events.emit('buildingsChanged', { changed: [], removed });
        return { ok: true, cost: s.sandbox ? 0 : cost, count: cells.length };
      }
      case 'bulldozeBuilding': {
        if (isLandmark(s.buildings[cmd.id]?.kind ?? 0)) return fail('The town hall cannot be demolished');
        const b = removeBuilding(s, cmd.id);
        if (!b) return fail('No building there');
        // Demolishing clears the lot's zoning too, or the same kind of building would
        // simply grow back. Re-zone the land to build on it again.
        let cleared = false;
        if (b.kind === 0) {
          for (let j = b.y; j < b.y + b.h; j++) {
            for (let i = b.x; i < b.x + b.w; i++) {
              if (s.zone[j * MAP + i] !== 0) cleared = true;
              s.zone[j * MAP + i] = 0;
            }
          }
        }
        this.frontier = null;
        this.utilDirty = true;
        if (cleared) this.events.emit('zonesChanged', lotRect(b));
        this.events.emit('buildingsChanged', { changed: [], removed: [b] });
        return OK;
      }
      case 'recordCouncilDecision':
        s.councilDecisions = (s.councilDecisions ?? 0) + 1;
        return OK;
      case 'foundTownHall': {
        if (s.buildings.some((b) => b && b.kind === FacilityKind.TownHall)) return fail('The city already has a town hall');
        const site = findTownHallSite(s, MAP >> 1, MAP >> 1);
        if (!site) return fail('No flat land for a town hall');
        const plan = planFacility(s, FacilityKind.TownHall, site.x, site.y);
        const rng = new Rng(s.rng);
        const b = spawnBuilding(s, { x: plan.x, y: plan.y, w: plan.w, h: plan.h, facing: plan.facing }, 0, rng, FacilityKind.TownHall);
        s.rng = rng.state;
        // It stands from the first day.
        b.progress = 1;
        s.constructing = s.constructing.filter((id) => id !== b.id);
        const r = lotRect(b);
        this.frontier = null;
        this.events.emit('terrainChanged', r);
        this.events.emit('treesChanged', r);
        this.events.emit('buildingsChanged', { changed: [b.id], removed: [] });
        return OK;
      }
      case 'placeFacility': {
        if (isUnique(cmd.kind) && s.buildings.some((b) => b && b.kind === cmd.kind)) return fail('The city already has one');
        const locked = lockedReason(cmd.kind, s.stats.population, s.sandbox || !!s.unlockAll);
        if (locked) return fail(locked);
        const plan = planFacility(s, cmd.kind, cmd.x, cmd.y);
        if (!plan.ok) return fail(plan.reason);
        if (!this.charge(plan.cost)) return fail('Not enough money');
        const rng = new Rng(s.rng);
        const b = spawnBuilding(s, { x: plan.x, y: plan.y, w: plan.w, h: plan.h, facing: plan.facing }, 0, rng, plan.kind);
        s.rng = rng.state;
        // Clear any zoning under it.
        const r = lotRect(b);
        for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) s.zone[j * MAP + i] = 0;
        this.frontier = null;
        this.utilDirty = true;
        this.events.emit('zonesChanged', r);
        this.events.emit('terrainChanged', r);
        this.events.emit('treesChanged', r);
        this.events.emit('buildingsChanged', { changed: [b.id], removed: [] });
        return { ok: true, cost: plan.cost };
      }
      case 'setTax': {
        if (cmd.zone < 1 || cmd.zone > 3) return fail('Invalid zone');
        if (!(cmd.rate >= 0 && cmd.rate <= 20)) return fail('Tax must be between 0 and 20%');
        s.tax[cmd.zone] = Math.round(cmd.rate);
        return OK;
      }
      case 'takeLoan': {
        const offer = loanOffer(cmd.tier, creditView(s));
        if (!offer.ok) return fail(`The bank says no: ${offer.reason}`);
        const tier = LOAN_TIERS[cmd.tier]!;
        s.loans.push({ tier: cmd.tier, payment: offer.payment, hoursLeft: tier.hours });
        s.funds += tier.amount;
        return OK;
      }
      case 'setSandbox':
        s.sandbox = cmd.on;
        return OK;
      case 'setDepartment': {
        const spec = DEPARTMENTS[cmd.dept];
        if (!spec) return fail('No such department');
        if (!Number.isFinite(cmd.share)) return fail('Invalid share');
        const shares = sharesOf(s);
        shares[cmd.dept] = Math.max(spec.min, Math.min(spec.max, Math.round(cmd.share)));
        s.departments = shares;
        this.dept = this.computeDept();
        return OK;
      }
      case 'reviewBudget':
        s.budgetYear = dateOf(s.tick).year;
        s.budgetReviews = (s.budgetReviews ?? 0) + 1;
        return OK;
      case 'triggerHazard': {
        s.hazards ??= emptyHazards(s.seed);
        if (s.hazards.active) return fail('Something is already happening');
        const hz = startHazard(s.hazards, this.hazardEnv(), { kind: cmd.kind, tick: s.tick, severity: cmd.severity ?? 0.75, buildings: s.buildings, population: s.stats.population });
        if (!hz) return fail('Nothing here for it to hit yet');
        this.events.emit('hazardWarned', hz);
        return OK;
      }
      case 'clearRubble': {
        const ruins = s.hazards?.ruins ?? [];
        if (ruins.length === 0) return fail('There is no rubble to clear');
        const cost = cmd.free ? 0 : rubbleCost(ruins);
        if (!this.charge(cost)) return fail(`Not enough money: clearing the rubble costs $${cost.toLocaleString('en-US')}`);
        for (const r of ruins) r.until = s.tick;
        this.clearRuins();
        return { ok: true, cost, count: ruins.length };
      }
      case 'cancelHazard':
        if (!s.hazards?.active) return fail('Nothing is happening');
        s.hazards.active = null;
        return OK;
      case 'setDisasters':
        s.disastersOff = !cmd.on;
        return OK;
      case 'unlockAll':
        s.unlockAll = true;
        return OK;
      case 'setPolicy': {
        if (cmd.policy !== 'flexHours') return fail('Unknown policy');
        s.policies = { ...(s.policies ?? {}), [cmd.policy]: cmd.on };
        return OK;
      }
    }
  }
}
