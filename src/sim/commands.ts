import type { RoadRequest } from './roads/plan';
import type { Speed } from './state';

/** Every mutation of the game goes through a command. Commands are plain serialisable data. */
export type Command =
  | { type: 'setSpeed'; speed: Speed }
  | { type: 'renameCity'; name: string }
  | ({ type: 'buildRoad' } & RoadRequest)
  | { type: 'bulldozeRoad'; edge: number }
  /** Rebuilds an existing road segment as another type (for example, street to avenue). */
  | { type: 'upgradeRoad'; edge: number; road: number }
  /** Paints a zone code (0 clears) over a rectangle of cells, inclusive. */
  | { type: 'zoneRect'; x0: number; y0: number; x1: number; y1: number; zone: number }
  /** A metro line between two stations, bent through `via` points ([x, z] in metres). */
  | { type: 'buildMetro'; a: number; b: number; via: Array<[number, number]> }
  | { type: 'removeMetro'; line: number }
  /**
   * A metro line between the stations standing on two cells (i, j). Lets a plan place two
   * stations and join them in one go without knowing the new buildings' ids in advance.
   */
  | { type: 'metroBetween'; a: [number, number]; b: [number, number] }
  /** Zones both sides of these road edges, as deep as lots can reach (or clears them with zone 0). */
  | { type: 'zoneAlong'; edges: number[]; zone: number }
  | { type: 'bulldozeBuilding'; id: number }
  /** Places a facility with its centre on cell (x, y). */
  | { type: 'placeFacility'; kind: number; x: number; y: number }
  /** zone: 1 residential, 2 commercial, 3 industrial. rate in percent, 0..20. */
  | { type: 'setTax'; zone: number; rate: number }
  | { type: 'takeLoan'; tier: number }
  | { type: 'setSandbox'; on: boolean }
  | { type: 'setPolicy'; policy: 'flexHours'; on: boolean }
  /** Places the town hall, already built, on the best site near the city centre. */
  | { type: 'foundTownHall' }
  /** The mayor approved a council decision (counts toward the council goal). */
  | { type: 'recordCouncilDecision' }
  /** Sets one department's share of hourly income (percent; clamped to its legal range). */
  | { type: 'setDepartment'; dept: number; share: number }
  /** The mayor has reviewed this year's budget. */
  | { type: 'reviewBudget' }
  /** Starts a disaster or raid now (developer codes, tests). */
  | { type: 'triggerHazard'; kind: import('./hazards/hazards').HazardKind; severity?: number }
  /**
   * Clears every ruin now, so the land can be built on again at once. `free` when a
   * portal reward pays for it; otherwise it costs RUBBLE_COST a cell.
   */
  | { type: 'clearRubble'; free?: boolean }
  /** Ends the disaster or raid under way, at once (developer codes). */
  | { type: 'cancelHazard' }
  /** Turns automatic disasters and raids on or off. */
  | { type: 'setDisasters'; on: boolean }
  /** Developer code: every building can be placed regardless of city size. */
  | { type: 'unlockAll' };

export interface CommandResult {
  ok: boolean;
  /** Human-readable reason when ok is false. */
  reason?: string;
  /** Money spent, when the command cost something. */
  cost?: number;
  /** How many cells or items the command affected, when that is useful to report. */
  count?: number;
}

export const OK: CommandResult = { ok: true };

export function fail(reason: string): CommandResult {
  return { ok: false, reason };
}
