import {
  compoundWall,
  CONCRETE,
  CONCRETE_DARK,
  flatRoof,
  frontPanel,
  ground,
  hedge,
  IRON_DARK,
  LAWN,
  Layer,
  LINE_WHITE,
  mat,
  METAL_GREY,
  NO_WIN,
  parking,
  PAVING,
  SANDSTONE,
  shrub,
  SIGN,
  STEEL_DARK,
  Style,
  TAR_ROOF,
  TERRACOTTA,
  WHITE_TRIM,
  win,
  WOOD,
  type Geo,
  type Lot,
  type Mat,
  type RGB,
} from './common';
import { fitBay } from './geo';

/**
 * Department headquarters and the city's landmarks. Same rules as every other design:
 * the lot's local frame has +z toward the road, y = 0 on the pad, and everything is built
 * from the shared materials so it sits in the same light as the rest of the city.
 */

const WATER = mat(Layer.ConcreteWall, [0.2, 0.5, 0.62], 3);
const BRONZE = mat(Layer.Metal, [0.95, 0.68, 0.42], 1.4);
const GOLD = mat(Layer.Metal, [2.2, 1.7, 0.6], 1);
const GLASS = mat(Layer.Metal, [0.55, 0.72, 0.95], 2.4);
const STONE = mat(Layer.ConcreteWall, [1.42, 1.38, 1.28], 3);
const STONE_DARK = mat(Layer.ConcreteWall, [1.12, 1.08, 1.0], 3);
const BRICK_RED = mat(Layer.Brick, [1.3, 0.92, 0.8], 2);
const WHITE = mat(Layer.Plaster2, [1.5, 1.5, 1.48], 3);

function slab(g: Geo, pts: Array<readonly [number, number, number]>, m: Mat): void {
  g.poly(pts, m, NO_WIN, false);
  g.poly([...pts].reverse(), m, NO_WIN, false);
}

function flag(g: Geo, x: number, z: number, h: number, tint: RGB): void {
  g.cyl(x, z, 0.08, 0.04, 0, h, 6, mat(Layer.Concrete, [1.8, 1.8, 1.8]), null);
  slab(g, [[x, h - 0.2, z], [x + 2, h - 0.2, z], [x + 2, h - 1.4, z], [x, h - 1.4, z]], mat(Layer.Plaster2, tint, 3));
}

/** A flat ring (annulus) lying at height y. */
function ring(g: Geo, cx: number, cz: number, r0: number, r1: number, y: number, m: Mat, n = 32): void {
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    g.poly([[cx + Math.cos(a0) * r0, y, cz + Math.sin(a0) * r0], [cx + Math.cos(a0) * r1, y, cz + Math.sin(a0) * r1], [cx + Math.cos(a1) * r1, y, cz + Math.sin(a1) * r1], [cx + Math.cos(a1) * r0, y, cz + Math.sin(a1) * r0]], m);
  }
}

function helipad(g: Geo, cx: number, cz: number, y: number, r: number): void {
  const pad = mat(Layer.Asphalt, [0.42, 0.44, 0.48], 3);
  g.cyl(cx, cz, r, r, y, y + 0.12, 20, pad, pad);
  ring(g, cx, cz, r * 0.78, r * 0.9, y + 0.14, LINE_WHITE, 24);
  const s = r * 0.42;
  g.flat(cx - s * 0.62, cz - s, cx - s * 0.36, cz + s, y + 0.15, LINE_WHITE);
  g.flat(cx + s * 0.36, cz - s, cx + s * 0.62, cz + s, y + 0.15, LINE_WHITE);
  g.flat(cx - s * 0.36, cz - s * 0.14, cx + s * 0.36, cz + s * 0.14, y + 0.15, LINE_WHITE);
}

/** A dome of stacked rings from radius r at y up to the crown. */
function dome(g: Geo, cx: number, cz: number, y: number, r: number, rise: number, m: Mat, rings = 7, sides = 24): void {
  for (let k = 0; k < rings; k++) {
    const a0 = (k / rings) * (Math.PI / 2);
    const a1 = ((k + 1) / rings) * (Math.PI / 2);
    g.cyl(cx, cz, Math.cos(a0) * r, Math.max(0.02, Math.cos(a1) * r), y + Math.sin(a0) * rise, y + Math.sin(a1) * rise, sides, m, k === rings - 1 ? m : null);
  }
}

function sphere(g: Geo, cx: number, cy: number, cz: number, r: number, m: Mat, rings = 6, sides = 12): void {
  for (let k = 0; k < rings; k++) {
    const a0 = -Math.PI / 2 + (k / rings) * Math.PI;
    const a1 = -Math.PI / 2 + ((k + 1) / rings) * Math.PI;
    g.cyl(cx, cz, Math.max(0.02, Math.cos(a0) * r), Math.max(0.02, Math.cos(a1) * r), cy + Math.sin(a0) * r, cy + Math.sin(a1) * r, sides, m, null);
  }
}

/** A chhatri: four slim pillars under a small dome, on a roof at height y. */
function chhatri(g: Geo, cx: number, cz: number, y: number, s: number, m: Mat, top: Mat): void {
  for (const [dx, dz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    g.box(cx + dx * s - 0.14, cz + dz * s - 0.14, cx + dx * s + 0.14, cz + dz * s + 0.14, y, y + 2.2, m);
  }
  g.box(cx - s - 0.3, cz - s - 0.3, cx + s + 0.3, cz + s + 0.3, y + 2.2, y + 2.5, m);
  dome(g, cx, cz, y + 2.5, s * 1.05, s * 1.1, top, 4, 12);
  g.cyl(cx, cz, 0.08, 0.02, y + 2.5 + s * 1.1, y + 3.4 + s * 1.1, 5, GOLD, null);
}

/** A street lamp with a warm glowing head. */
function lamp(g: Geo, x: number, z: number, h = 4.2): void {
  g.cyl(x, z, 0.07, 0.05, 0, h, 5, IRON_DARK, null);
  g.box(x - 0.22, z - 0.22, x + 0.22, z + 0.22, h, h + 0.4, mat(Layer.Plaster2, [2.2, 1.8, 1.1], 2), SIGN, IRON_DARK);
}

function bench(g: Geo, x: number, z: number, alongX: boolean): void {
  if (alongX) g.box(x - 0.8, z - 0.22, x + 0.8, z + 0.22, 0.32, 0.45, WOOD);
  else g.box(x - 0.22, z - 0.8, x + 0.22, z + 0.8, 0.32, 0.45, WOOD);
}

/** A truck: cab at +z, body behind. */
function truck(g: Geo, x: number, z: number, cab: Mat, body: Mat, len = 6): void {
  g.box(x - 1.1, z - len / 2, x + 1.1, z + len / 2 - 1.8, 0.7, 3.2, body);
  g.box(x - 1.1, z + len / 2 - 1.8, x + 1.1, z + len / 2, 0.7, 2.7, cab, win(Style.Storefront, 1.6, 1.4, 0.5));
  for (const wz of [z - len / 2 + 1, z + len / 2 - 1]) {
    g.cyl(x - 1.15, wz, 0.5, 0.5, 0, 1, 6, STEEL_DARK);
    g.cyl(x + 1.15, wz, 0.5, 0.5, 0, 1, 6, STEEL_DARK);
  }
}

// ---------------------------------------------------------------------------------------
// Headquarters

/**
 * Army headquarters on a 48 m lot: a red-brick cantonment building with a white arched
 * verandah and a central tower, a parade ground with flags, two tanks on display,
 * barracks with tiled roofs, a watchtower and a walled compound.
 */
export function armyHQ(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Grass, [0.66, 0.9, 0.5], 5));
  const olive = mat(Layer.Plaster2, [0.5, 0.56, 0.34], 3);
  const maroon: RGB = [0.6, 0.08, 0.1];
  const hw = W / 2;
  const hd = D / 2;
  const x0 = -hw + 4;
  const x1 = hw - 4;
  const z0 = -hd + 4;
  const z1 = z0 + 11;
  const fh = 4.2;
  const top = 2 * fh + 0.6;

  // The main block: two storeys of brick behind a white arched verandah.
  g.box(x0, z0, x1, z1, 0, 0.6, STONE_DARK);
  g.walls(x0, z0, x1, z1, 0.6, top, BRICK_RED, win(Style.Punched, 3.2, fh, 0.42));
  g.box(x0 - 0.2, z0 - 0.2, x1 + 0.2, z1 + 0.2, top - 0.4, top + 0.3, WHITE_TRIM);
  g.hip(x0, z0, x1, z1, top + 0.3, 2.8, 0.6, TERRACOTTA);
  const vz = z1 + 2.6;
  const bays = Math.floor((x1 - x0) / 3.6);
  const bay = (x1 - x0) / bays;
  for (let k = 0; k < bays; k++) g.arch(x0 + bay * (k + 0.5), vz, bay, 0.6, 2.8, 1.1, 0.5, WHITE_TRIM, 0.4, 0.3, 5);
  g.flat(x0, z1, x1, vz, 0.62, PAVING);
  g.box(x0, z1, x1, vz, 4.2, 4.5, WHITE_TRIM);
  for (let k = 0; k < bays; k++) g.arch(x0 + bay * (k + 0.5), vz, bay, 4.5, 6.6, 1.0, 0.5, WHITE_TRIM, 0.4, 0.3, 5);
  g.box(x0, z1, x1, vz, top - 0.4, top, WHITE_TRIM);

  // The central tower with a flag on top.
  const tw = 3.4;
  g.box(-tw, z1 - 1, tw, vz + 0.4, 0, top + 6, BRICK_RED, win(Style.Punched, 2.2, 3.4, 0.4));
  g.box(-tw - 0.3, z1 - 1.3, tw + 0.3, vz + 0.7, top + 6, top + 6.6, WHITE_TRIM);
  g.hip(-tw, z1 - 1, tw, vz + 0.4, top + 6.6, 2.4, 0.3, TERRACOTTA);
  frontPanel(g, 0, vz + 0.4, 3, 0.6, 3.6, mat(Layer.Plaster2, [0.35, 0.26, 0.18], 2));
  g.box(-2.6, vz + 0.4, 2.6, vz + 0.6, top + 2.4, top + 4, mat(Layer.Plaster2, [1.6, 1.25, 0.5], 3), SIGN);
  flag(g, 0, (z1 + vz) / 2, top + 6.6 + 2.4 + 5, maroon);

  // Parade ground in front, with a saluting dais and flags.
  const pz0 = vz + 3;
  const pz1 = hd - 6;
  g.flat(-hw + 8, pz0, hw - 8, pz1, 0.04, mat(Layer.Concrete, [1.2, 1.16, 1.08], 3));
  for (let x = -hw + 12; x <= hw - 12; x += 6) g.flat(x - 0.12, pz0 + 1, x + 0.12, pz1 - 1, 0.06, LINE_WHITE);
  g.box(-3, pz0 + 0.5, 3, pz0 + 3, 0, 0.9, STONE, NO_WIN, mat(Layer.Plaster2, [0.6, 0.1, 0.1], 2));
  for (const sx of [-1, 1]) flag(g, sx * 6, pz0 + 1.5, 9, sx < 0 ? maroon : [1.2, 0.9, 0.2]);

  // Two tanks on plinths by the gate, guns toward the road.
  for (const sx of [-1, 1]) {
    const tx = sx * (hw - 9);
    const tz = hd - 9;
    g.box(tx - 2.4, tz - 3.6, tx + 2.4, tz + 3.6, 0, 0.5, STONE_DARK);
    g.box(tx - 1.7, tz - 3.2, tx + 1.7, tz + 3.2, 0.5, 1.9, olive);
    g.box(tx - 1.9, tz - 3.2, tx - 1.5, tz + 3.2, 0.5, 1.3, IRON_DARK);
    g.box(tx + 1.5, tz - 3.2, tx + 1.9, tz + 3.2, 0.5, 1.3, IRON_DARK);
    g.cyl(tx, tz - 0.4, 1.3, 1.1, 1.9, 2.8, 10, olive);
    g.box(tx - 0.13, tz, tx + 0.13, tz + 4.6, 2.2, 2.46, olive);
  }

  // Barracks with tiled roofs along the sides.
  for (const sx of [-1, 1]) {
    const bx0 = sx < 0 ? -hw + 3 : hw - 9;
    const bx1 = bx0 + 6;
    g.box(bx0, z1 + 4, bx1, pz0 + 10, 0, 3.4, mat(Layer.Plaster, [1.2, 1.1, 0.88], 3), win(Style.Punched, 2.6, 3.4, 0.4));
    g.gable(bx0, z1 + 4, bx1, pz0 + 10, 3.4, 1.8, false, 0.4, TERRACOTTA, mat(Layer.Plaster, [1.2, 1.1, 0.88], 3));
  }

  // A watchtower at the back corner, and trees.
  const wx = hw - 3.5;
  const wz = -hd + 3.5;
  for (const [dx, dz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) g.cyl(wx + dx * 1.1, wz + dz * 1.1, 0.14, 0.12, 0, 9, 4, WOOD, null);
  g.box(wx - 1.6, wz - 1.6, wx + 1.6, wz + 1.6, 9, 9.3, WOOD);
  g.box(wx - 1.6, wz - 1.6, wx + 1.6, wz + 1.6, 9.3, 10.3, WOOD);
  g.hip(wx - 1.7, wz - 1.7, wx + 1.7, wz + 1.7, 11.6, 1, 0.2, TERRACOTTA);
  for (let k = 0; k < 4; k++) g.tree(-hw + 3 + k * 4, -hd + 2.5, r.range(0.6, 0.8), r.next() * 6);

  compoundWall(g, -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 2.2, mat(Layer.Plaster, [1.15, 1.05, 0.85], 3), WHITE_TRIM, { cx: 0, w: 8, gateMat: IRON_DARK });
}

/**
 * Disaster response centre on a 32 m lot: a white block with rescue-orange bands and a
 * glazed control room, a helipad and a siren mast on the roof, a training tower, rescue
 * trucks and boats on trailers in the yard.
 */
export function disasterHQ(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, PAVING);
  const orange: RGB = [1.7, 0.62, 0.12];
  const band = mat(Layer.Plaster2, orange, 3);
  const hw = W / 2;
  const hd = D / 2;
  const x0 = -hw + 1.5;
  const x1 = hw * 0.25;
  const z0 = -hd + 1.5;
  const z1 = hd * 0.3;
  const fh = 3.6;
  const top = 3 * fh + 0.5;
  g.walls(x0, z0, x1, z1, 0, 0.5, CONCRETE_DARK);
  g.walls(x0, z0, x1, z1, 0.5, top, WHITE, win(Style.Ribbon, 2.4, fh, 0.5));
  for (let f = 1; f <= 3; f++) g.box(x0 - 0.06, z0 - 0.06, x1 + 0.06, z1 + 0.06, f * fh - 0.1, f * fh + 0.45, band);
  // The control room: a glazed box cantilevered over the entrance.
  g.box(x0 + 3, z1, x1 - 3, z1 + 3, fh + 0.5, 2 * fh + 0.5, GLASS, win(Style.Curtain, 1.6, fh, 0.5), WHITE);
  g.box(x0 + 3.5, z1, x0 + 4.1, z1 + 3, 0, fh + 0.5, WHITE);
  g.box(x1 - 4.1, z1, x1 - 3.5, z1 + 3, 0, fh + 0.5, WHITE);
  frontPanel(g, (x0 + x1) / 2, z1, 4, 0.5, 3.2, GLASS, win(Style.Storefront, 2, 2.7, 0.5));
  g.box(x0 + 4, z1 + 3, x1 - 4, z1 + 3.2, 2 * fh + 0.6, 2 * fh + 1.7, mat(Layer.Plaster2, orange, 3), SIGN);
  flatRoof(g, x0, z0, x1, z1, top, WHITE, TAR_ROOF, 0.6);
  helipad(g, (x0 + x1) / 2 - 2, (z0 + z1) / 2, top + 0.05, Math.min(5.4, (z1 - z0) * 0.36));
  // Siren and comms mast.
  const mx = x1 - 2;
  const mz = z0 + 2;
  g.cyl(mx, mz, 0.2, 0.08, top, top + 11, 6, METAL_GREY, null);
  g.cyl(mx, mz, 0.7, 0.7, top + 7, top + 7.8, 8, band);
  g.cyl(mx - 1.2, mz, 1, 0.2, top + 4, top + 4.4, 10, WHITE_TRIM);

  // Training tower, striped orange and white.
  const tx = hw - 4;
  const tz = -hd + 4;
  for (let k = 0; k < 6; k++) g.box(tx - 2, tz - 2, tx + 2, tz + 2, k * 3, k * 3 + 3, k % 2 ? WHITE : band, win(Style.Punched, 2, 3, 0.35));
  flatRoof(g, tx - 2, tz - 2, tx + 2, tz + 2, 18, WHITE);

  // The yard: rescue trucks and two boats on trailers.
  const yx0 = x1 + 2;
  const yx1 = hw - 1.5;
  parking(g, yx0, tz + 3.5, yx1, hd - 1.5);
  const cab = mat(Layer.Plaster2, orange, 2);
  for (let k = 0; k < 2; k++) truck(g, yx0 + 2 + k * 3, tz + 9, cab, WHITE, 7);
  for (let k = 0; k < 2; k++) {
    const bx = yx1 - 2 - k * 3;
    const bz = hd - 6;
    g.box(bx - 0.9, bz - 2.6, bx + 0.9, bz + 2.6, 0.4, 0.7, IRON_DARK);
    g.poly([[bx - 1, 0.7, bz + 2.2], [bx + 1, 0.7, bz + 2.2], [bx + 1.1, 1.6, bz + 2.6], [bx - 1.1, 1.6, bz + 2.6]], cab);
    g.box(bx - 1, bz - 2.4, bx + 1, bz + 2.2, 0.7, 1.6, cab, NO_WIN, mat(Layer.Concrete, [0.4, 0.42, 0.46], 2));
  }
  g.tree(x0 + 2, hd - 2.5, r.range(0.5, 0.65), r.next() * 6);
  compoundWall(g, -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 1.4, WHITE, band, { cx: (x1 + hw) / 2, w: 7, gateMat: IRON_DARK });
}

/**
 * Sanitation depot on a 40 m lot: the department's green-and-white offices with solar
 * panels, an open recycling shed with sorted heaps, a row of garbage trucks, coloured
 * bins, compost rows and a planted edge.
 */
export function sanitationHQ(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Concrete, [1.1, 1.1, 1.06], 4));
  const green: RGB = [0.3, 0.8, 0.36];
  const greenM = mat(Layer.Plaster2, green, 3);
  const hw = W / 2;
  const hd = D / 2;

  // Offices at the front left.
  const ox0 = -hw + 1.5;
  const ox1 = -2;
  const oz0 = hd - 13;
  const oz1 = hd - 3.5;
  g.walls(ox0, oz0, ox1, oz1, 0, 7.4, WHITE, win(Style.Ribbon, 2.4, 3.6, 0.5));
  g.box(ox0 - 0.05, oz0 - 0.05, ox1 + 0.05, oz1 + 0.05, 3.4, 3.9, greenM);
  flatRoof(g, ox0, oz0, ox1, oz1, 7.4, WHITE, GRAVEL(), 0.5);
  const panel = mat(Layer.Metal, [0.18, 0.24, 0.42], 1.4);
  for (let x = ox0 + 1; x < ox1 - 2; x += 2.6) slab(g, [[x, 7.9, oz0 + 1.5], [x + 2.2, 7.9, oz0 + 1.5], [x + 2.2, 8.7, oz1 - 4], [x, 8.7, oz1 - 4]], panel);
  g.box((ox0 + ox1) / 2 - 4, oz1, (ox0 + ox1) / 2 + 4, oz1 + 0.2, 7.5, 8.6, greenM, SIGN);
  frontPanel(g, (ox0 + ox1) / 2, oz1, 3, 0, 2.8, GLASS, win(Style.Storefront, 1.5, 2.6, 0.5));

  // The recycling shed: open-sided, steel columns, a pitched corrugated roof.
  const sx0 = -hw + 2;
  const sx1 = hw - 2;
  const sz0 = -hd + 2;
  const sz1 = -hd + 14;
  for (let x = sx0; x <= sx1 + 0.01; x += (sx1 - sx0) / 6) {
    g.box(x - 0.2, sz0, x + 0.2, sz0 + 0.4, 0, 7, STEEL_DARK);
    g.box(x - 0.2, sz1 - 0.4, x + 0.2, sz1, 0, 7, STEEL_DARK);
  }
  g.wall(sx1, sz0, sx0, sz0, 0, 7, mat(Layer.Metal, [0.7, 0.8, 0.72], 2));
  g.gable(sx0, sz0, sx1, sz1, 7, 2.2, true, 0.5, mat(Layer.Metal, [0.6, 0.72, 0.62], 2), mat(Layer.Metal, [0.7, 0.8, 0.72], 2));
  // Sorted heaps under it: paper, plastic, glass, metal.
  const heaps: RGB[] = [
    [1.4, 1.3, 1.1],
    [0.5, 0.8, 1.4],
    [0.6, 1.2, 0.8],
    [0.8, 0.8, 0.85],
  ];
  heaps.forEach((c, k) => g.cyl(sx0 + 5 + k * ((sx1 - sx0 - 10) / 3), (sz0 + sz1) / 2, 3.2, 0.6, 0, 2.6, 10, mat(Layer.Dirt, c, 2)));

  // Garbage trucks on the apron.
  const truckCab = greenM;
  for (let k = 0; k < 4; k++) truck(g, 2 + k * 3.2, (sz1 + oz0) / 2 + 1, truckCab, WHITE, 7);
  // Bins by the offices, and compost rows at the back corner.
  const bins: RGB[] = [
    [0.3, 0.9, 0.35],
    [0.3, 0.5, 1.4],
    [1.4, 1.2, 0.3],
  ];
  bins.forEach((c, k) => g.box(ox1 + 1 + k * 1.6, oz1 - 2, ox1 + 2.2 + k * 1.6, oz1 - 0.8, 0, 1.2, mat(Layer.Plaster2, c, 2)));
  hedge(g, -hw + 0.4, hd - 1.4, hw - 9, hd - 0.6, 1.1);
  for (let k = 0; k < 3; k++) g.tree(hw - 3 - k * 4, hd - 2.5, r.range(0.5, 0.7), r.next() * 6);
  compoundWall(g, -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 1.2, WHITE, greenM, { cx: hw - 6, w: 8, gateMat: IRON_DARK });
}

function GRAVEL(): Mat {
  return mat(Layer.Concrete, [1.0, 1.0, 0.98], 2.5);
}

/**
 * City Bank headquarters on a 32 m lot: a stone temple of money on a podium of steps,
 * eight fluted columns under a pediment, a gold name band, bronze lamp standards, and a
 * five-storey stone office block behind with a copper roof.
 */
export function bankHQ(l: Lot): void {
  const { g, W, D } = l;
  ground(l, mat(Layer.Pavement, [1.15, 1.13, 1.08], 3));
  const copper = mat(Layer.Metal, [0.55, 1.02, 0.86], 2);
  const hw = W / 2;
  const hd = D / 2;
  const x0 = -hw + 2;
  const x1 = hw - 2;
  const z0 = -hd + 2;
  const z1 = 2;
  const fh = 3.8;
  const top = 5 * fh + 1.4;

  // The office block behind.
  g.box(x0, z0, x1, z1, 0, 1.4, STONE_DARK, NO_WIN, STONE);
  g.walls(x0, z0, x1, z1, 1.4, top, STONE, win(Style.Punched, fitBay(x1 - x0, 2.8), fh, 0.45));
  for (let f = 1; f <= 4; f++) g.box(x0 - 0.12, z0 - 0.12, x1 + 0.12, z1 + 0.12, 1.4 + f * fh - 0.15, 1.4 + f * fh + 0.1, STONE_DARK);
  g.box(x0 - 0.4, z0 - 0.4, x1 + 0.4, z1 + 0.4, top, top + 0.8, WHITE_TRIM);
  g.hip(x0, z0, x1, z1, top + 0.8, 3, 0.2, copper);

  // The portico: steps, eight columns, entablature with the gold name band, pediment.
  const py = 1.6;
  const pz0 = z1;
  const pz1 = z1 + 6;
  g.box(x0 + 1, pz0, x1 - 1, pz1, 0, py, STONE_DARK, NO_WIN, STONE);
  g.stair(x0 + 3, pz1, x1 - 3, pz1 + 2.4, 0, py, 6, STONE);
  const ch = 10.5;
  for (let k = 0; k < 8; k++) {
    const x = x0 + 2.5 + k * ((x1 - x0 - 5) / 7);
    g.box(x - 0.7, pz1 - 1.6, x + 0.7, pz1 - 0.2, py, py + 0.5, STONE);
    g.cyl(x, pz1 - 0.9, 0.55, 0.46, py + 0.5, py + ch - 0.6, 12, WHITE_TRIM, null);
    g.box(x - 0.7, pz1 - 1.6, x + 0.7, pz1 - 0.2, py + ch - 0.6, py + ch, STONE);
  }
  const ey = py + ch;
  g.box(x0 + 1, pz0, x1 - 1, pz1, ey, ey + 1.6, WHITE_TRIM, NO_WIN, STONE);
  g.box(x0 + 5, pz1, x1 - 5, pz1 + 0.15, ey + 0.3, ey + 1.3, mat(Layer.Metal, [2.4, 1.85, 0.7], 1), SIGN);
  const apex = ey + 1.6 + 4.2;
  g.poly([[x0 + 0.6, ey + 1.6, pz1], [x1 - 0.6, ey + 1.6, pz1], [0, apex, pz1]], STONE, NO_WIN, false);
  g.poly([[x1 - 0.6, ey + 1.6, pz1], [x1 - 0.6, ey + 1.6, pz0], [0, apex, pz0], [0, apex, pz1]], copper);
  g.poly([[x0 + 0.6, ey + 1.6, pz0], [x0 + 0.6, ey + 1.6, pz1], [0, apex, pz1], [0, apex, pz0]], copper);
  // Bronze doors in the shade of the portico.
  frontPanel(g, 0, z1, 5, py, py + 5.5, mat(Layer.Metal, [0.8, 0.55, 0.32], 1.4));
  // Lamp standards and two clipped trees at the foot of the steps.
  for (const sx of [-1, 1]) {
    lamp(g, sx * (hw - 3), hd - 2.4, 5);
    g.box(sx * 6 - 0.9, pz1 + 2.6, sx * 6 + 0.9, pz1 + 4.4, 0, 1, STONE);
    shrub(g, sx * 6, pz1 + 3.5, 0.9, [0.4, 0.62, 0.3]);
  }
}

// ---------------------------------------------------------------------------------------
// Landmarks

/**
 * City museum on a 40 by 48 m lot: a long stone building with a colonnade along its
 * front and a pediment over the entrance, top-lit galleries, coloured exhibition banners,
 * and a sculpture lawn with a fountain toward the road.
 */
export function museum(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Pavement, [1.18, 1.15, 1.08], 3));
  const hw = W / 2;
  const hd = D / 2;
  const x0 = -hw + 2;
  const x1 = hw - 2;
  const z0 = -hd + 2;
  const z1 = z0 + Math.min(22, D * 0.5);
  const py = 1.2;
  const top = py + 11;
  g.box(x0 - 1, z0 - 1, x1 + 1, z1 + 4, 0, py, STONE_DARK, NO_WIN, STONE);
  g.walls(x0, z0, x1, z1, py, top, SANDSTONE);
  g.box(x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.3, top - 1.4, top, WHITE_TRIM);
  flatRoof(g, x0, z0, x1, z1, top, SANDSTONE, mat(Layer.Concrete, [1.1, 1.1, 1.06], 3), 0.7);
  // Skylights over the galleries.
  for (let k = 0; k < 3; k++) {
    const sx = x0 + 4 + k * ((x1 - x0 - 8) / 2);
    g.box(sx - 2.6, z0 + 3, sx + 2.6, z1 - 3, top, top + 1.6, GLASS, win(Style.Curtain, 1.3, 1.6, 0.5), GLASS);
  }
  // Colonnade along the front.
  const cz = z1 + 3;
  const n = Math.max(8, Math.round((x1 - x0) / 3.4));
  for (let k = 0; k <= n; k++) {
    const x = x0 + (k * (x1 - x0)) / n;
    g.cyl(x, cz, 0.45, 0.4, py, top - 1.4, 10, WHITE_TRIM, null);
  }
  g.box(x0 - 0.3, z1, x1 + 0.3, cz + 0.6, top - 1.4, top, WHITE_TRIM, NO_WIN, STONE);
  // The entrance pediment and doors.
  const apex = top + 4.5;
  g.poly([[-8, top, cz + 0.6], [8, top, cz + 0.6], [0, apex, cz + 0.6]], STONE, NO_WIN, false);
  g.poly([[8, top, cz + 0.6], [8, top, z1], [0, apex, z1], [0, apex, cz + 0.6]], TERRACOTTA);
  g.poly([[-8, top, z1], [-8, top, cz + 0.6], [0, apex, cz + 0.6], [0, apex, z1]], TERRACOTTA);
  frontPanel(g, 0, z1, 6, py, py + 5, mat(Layer.Metal, [0.8, 0.55, 0.32], 1.4));
  g.box(-5, cz + 0.6, 5, cz + 0.75, top - 1.2, top - 0.2, mat(Layer.Plaster2, [1.5, 1.3, 1.0], 3), SIGN);
  g.stair(-7, cz + 0.6, 7, cz + 3, 0, py, 4, STONE);
  // Banners between the columns.
  const banners: RGB[] = [
    [1.6, 0.4, 0.2],
    [0.3, 0.5, 1.5],
    [1.4, 1.1, 0.3],
    [0.5, 1.2, 0.6],
  ];
  banners.forEach((c, k) => {
    const x = (k < 2 ? x0 + 4 + k * 4 : x1 - 4 - (k - 2) * 4) + 1.7;
    g.box(x - 0.6, cz - 0.05, x + 0.6, cz + 0.05, py + 3, top - 2.4, mat(Layer.Plaster2, c, 3), SIGN);
  });
  // Sculpture lawn and fountain toward the road.
  const lz0 = cz + 4;
  const lz1 = hd - 1.5;
  if (lz1 - lz0 > 6) {
    g.flat(x0, lz0, -3, lz1, 0.04, LAWN);
    g.flat(3, lz0, x1, lz1, 0.04, LAWN);
    const fz = (lz0 + lz1) / 2;
    g.cyl(0, fz, 3.6, 3.6, 0, 0.5, 18, STONE, WATER);
    g.cyl(0, fz, 0.3, 0.2, 0.5, 2.4, 8, STONE);
    g.cyl(0, fz, 1.1, 0.9, 2.4, 2.6, 10, STONE, WATER);
    // Abstract sculptures on the lawns.
    sphere(g, x0 + 6, lz0 + 3.4, (lz0 + lz1) / 2, 1.4, BRONZE, 5, 10);
    g.box(x0 + 5.2, (lz0 + lz1) / 2 - 0.8, x0 + 6.8, (lz0 + lz1) / 2 + 0.8, 0, 2, STONE);
    g.box(x1 - 7, (lz0 + lz1) / 2 - 0.5, x1 - 6, (lz0 + lz1) / 2 + 0.5, 0, 5, BRONZE);
    for (const sx of [-1, 1]) g.tree(sx * (hw - 3), lz1 - 2, r.range(0.6, 0.8), r.next() * 6);
  }
}

/**
 * Planetarium on a 32 m lot: a white dome on a drum ringed with a glowing band, an
 * entrance pavilion of glass, an observatory tower with its slit dome, and a plaza with a
 * sundial and a row of planets.
 */
export function planetarium(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Pavement, [1.2, 1.18, 1.14], 3));
  const hw = W / 2;
  const hd = D / 2;
  const cx = -2;
  const cz = -3;
  const R = 10;
  g.cyl(cx, cz, R + 1.2, R + 1.2, 0, 1, 28, STONE_DARK, STONE);
  g.cyl(cx, cz, R, R, 1, 6, 28, WHITE, null);
  g.cyl(cx, cz, R + 0.15, R + 0.15, 4.2, 5.0, 28, mat(Layer.Plaster2, [0.5, 0.9, 2.4], 3), null);
  // The glowing ring has to glow: draw it as a lit band too.
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const x = cx + Math.cos(a) * (R + 0.2);
    const z = cz + Math.sin(a) * (R + 0.2);
    g.box(x - 0.6, z - 0.6, x + 0.6, z + 0.6, 4.3, 4.9, mat(Layer.Plaster2, [0.5, 0.9, 2.4], 3), SIGN, null);
  }
  dome(g, cx, cz, 6, R, R * 0.92, mat(Layer.Plaster2, [1.6, 1.6, 1.62], 3), 9, 28);
  // Entrance pavilion toward the road.
  g.box(cx - 5, cz + R - 1, cx + 5, cz + R + 6, 0, 4.6, GLASS, win(Style.Curtain, 1.6, 4.6, 0.5), WHITE);
  g.box(cx - 5.6, cz + R - 1, cx + 5.6, cz + R + 6.8, 4.6, 5.2, WHITE);
  g.box(cx - 4, cz + R + 6.8, cx + 4, cz + R + 6.95, 5.3, 6.4, mat(Layer.Plaster2, [0.6, 0.9, 2.0], 3), SIGN);
  // The observatory: a tower with a small domed top and a dark slit.
  const ox = hw - 5;
  const oz = -hd + 5;
  g.cyl(ox, oz, 2.8, 2.6, 0, 11, 14, WHITE, null);
  dome(g, ox, oz, 11, 3, 2.8, METAL_GREY, 5, 14);
  g.poly([[ox - 0.5, 11.2, oz + 2.9], [ox + 0.5, 11.2, oz + 2.9], [ox + 0.4, 13.6, oz + 1.3], [ox - 0.4, 13.6, oz + 1.3]], IRON_DARK, NO_WIN, false);
  // Plaza: a sundial and the planets in a line.
  const pz = hd - 4;
  g.cyl(-hw + 5, pz, 2.2, 2.2, 0, 0.4, 16, STONE);
  g.poly([[-hw + 5, 0.4, pz], [-hw + 5, 2.4, pz - 0.2], [-hw + 5, 0.4, pz - 1.8]], BRONZE, NO_WIN, false);
  g.poly([[-hw + 5, 0.4, pz - 1.8], [-hw + 5, 2.4, pz - 0.2], [-hw + 5, 0.4, pz]], BRONZE, NO_WIN, false);
  const planets: Array<[number, RGB]> = [
    [0.5, [1.1, 0.9, 0.7]],
    [0.8, [1.6, 1.3, 0.8]],
    [0.85, [0.5, 0.8, 1.6]],
    [0.6, [1.6, 0.6, 0.4]],
    [1.6, [1.5, 1.2, 0.9]],
    [1.4, [1.6, 1.4, 1.0]],
  ];
  planets.forEach(([size, c], k) => {
    const x = -hw + 9 + k * 3.4;
    g.cyl(x, pz, 0.3, 0.3, 0, 1.6, 6, STONE);
    sphere(g, x, 1.6 + size, pz, size, mat(Layer.Plaster2, c, 3), 5, 10);
  });
  for (const sx of [-1, 1]) g.tree(sx * (hw - 2.5), hd - 2.5, r.range(0.5, 0.65), r.next() * 6);
}

/**
 * Statue square on a 24 m lot: a bronze lamp-bearer, the city of light's figure, raising
 * a lamp that glows at night, on a stepped stone plinth in a round pool with fountains,
 * paved in rings with benches, lamps and trees.
 */
export function monument(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Pavement, [1.2, 1.16, 1.08], 3));
  const hw = W / 2;
  const hd = D / 2;
  ring(g, 0, 0, 8.4, 9.2, 0.04, mat(Layer.Pavement, [0.9, 0.8, 0.7], 3), 36);
  // The pool and its fountains.
  g.cyl(0, 0, 7, 7, 0, 0.6, 32, STONE, WATER);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.cyl(Math.cos(a) * 5.6, Math.sin(a) * 5.6, 0.25, 0.15, 0.6, 1.1, 6, STONE);
    g.cyl(Math.cos(a) * 5.6, Math.sin(a) * 5.6, 0.12, 0.02, 1.1, 2.6, 5, mat(Layer.ConcreteWall, [1.2, 1.5, 1.7], 3), null);
  }
  // The stepped plinth.
  g.box(-3.2, -3.2, 3.2, 3.2, 0, 1.2, STONE_DARK, NO_WIN, STONE);
  g.box(-2.4, -2.4, 2.4, 2.4, 1.2, 2.4, STONE_DARK, NO_WIN, STONE);
  g.box(-1.6, -1.6, 1.6, 1.6, 2.4, 8, STONE, NO_WIN, STONE);
  g.box(-1.8, -1.8, 1.8, 1.8, 7.6, 8.2, WHITE_TRIM);
  g.box(-1.0, 1.6, 1.0, 1.7, 4.2, 5.4, GOLD);
  // The figure: a robed body, shoulders, head, one arm raised with the lamp.
  const y = 8.2;
  g.cyl(0, 0, 1.3, 0.75, y, y + 4.6, 12, BRONZE);
  g.cyl(0, 0, 0.75, 0.9, y + 4.6, y + 5.6, 12, BRONZE, null);
  g.cyl(0, 0, 0.9, 0.5, y + 5.6, y + 6.0, 12, BRONZE, null);
  g.cyl(0, 0, 0.28, 0.28, y + 6.0, y + 6.4, 8, BRONZE, null);
  sphere(g, 0, y + 6.9, 0.05, 0.55, BRONZE, 5, 10);
  g.poly([[0.7, y + 5.5, -0.3], [0.7, y + 5.5, 0.3], [1.1, y + 8.6, 0.3], [1.1, y + 8.6, -0.3]], BRONZE, NO_WIN, false);
  g.poly([[1.1, y + 8.6, -0.3], [1.1, y + 8.6, 0.3], [0.7, y + 5.5, 0.3], [0.7, y + 5.5, -0.3]], BRONZE, NO_WIN, false);
  g.poly([[0.85, y + 5.5, 0.3], [1.25, y + 8.6, 0.3], [1.0, y + 8.6, -0.3], [0.6, y + 5.5, -0.3]], BRONZE, NO_WIN, false);
  g.box(-1.0, -0.3, -0.6, 0.3, y + 3.2, y + 5.5, BRONZE);
  // The lamp: a bronze cup holding a warm light.
  g.cyl(1.15, 0, 0.15, 0.5, y + 8.6, y + 9.2, 8, BRONZE);
  g.box(0.85, -0.3, 1.45, 0.3, y + 9.2, y + 10.1, mat(Layer.Plaster2, [2.6, 1.8, 0.7], 2), SIGN, mat(Layer.Plaster2, [2.6, 1.8, 0.7], 2));
  // Benches, lamps and trees around the square.
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    bench(g, Math.cos(a) * 9.8, Math.sin(a) * 9.8, Math.abs(Math.sin(a)) > 0.5);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.tree(sx * (hw - 2), sz * (hd - 2), r.range(0.55, 0.7), r.next() * 6);
      lamp(g, sx * 8.2, sz * 2.2);
    }
  }
}

/** Hub height and wheel radius of the giant wheel: the turning part is drawn by giantWheel.ts. */
export const WHEEL = { hub: 19, radius: 16, z: -4 };

/**
 * Giant wheel on a 40 m lot (the frame only; the wheel itself turns, see giantWheel.ts):
 * two A-frame legs and the boarding platform, fair stalls with striped awnings, food
 * carts, a ticket booth, string lights and a lawn for families.
 */
export function giantWheelBase(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Grass, [0.7, 1.0, 0.52], 5));
  const hw = W / 2;
  const hd = D / 2;
  const wz = WHEEL.z;
  const hub = WHEEL.hub;
  g.flat(-hw + 1, -hd + 1, hw - 1, hd - 1, 0.03, mat(Layer.Dirt, [1.15, 1.0, 0.82], 4));
  // The A-frame legs on both sides of the wheel, leaning in to the hub.
  const steel = mat(Layer.Metal, [1.5, 1.5, 1.55], 2);
  for (const side of [-1, 1]) {
    const z = wz + side * 2.4;
    for (const lean of [-1, 1]) {
      const fx = lean * 9;
      g.poly([[fx - 0.5, 0, z], [fx + 0.5, 0, z], [0.3, hub, z], [-0.3, hub, z]], steel, NO_WIN, false);
      g.poly([[fx + 0.5, 0, z], [fx - 0.5, 0, z], [-0.3, hub, z], [0.3, hub, z]], steel, NO_WIN, false);
    }
    g.box(-6, z - 0.2, 6, z + 0.2, 6, 6.4, steel);
  }
  g.box(-0.6, wz - 2.6, 0.6, wz + 2.6, hub - 0.6, hub + 0.6, steel);
  // Boarding platform under the wheel.
  g.box(-4, wz - 2, 4, wz + 2, 0, 0.9, mat(Layer.Concrete, [1.3, 1.1, 0.9], 3));
  g.stair(-1.5, wz + 2, 1.5, wz + 3.4, 0, 0.9, 3, CONCRETE);
  // Fair stalls with striped awnings along the front.
  const stripes: RGB[] = [
    [1.7, 0.3, 0.3],
    [0.3, 0.6, 1.7],
    [1.7, 1.3, 0.3],
    [0.4, 1.4, 0.5],
    [1.5, 0.5, 1.3],
  ];
  const stallZ = hd - 6;
  stripes.forEach((c, k) => {
    const x = -hw + 4 + k * ((W - 8) / 4);
    g.box(x - 1.6, stallZ - 1.4, x + 1.6, stallZ + 1.4, 0, 2.4, WOOD, win(Style.Storefront, 1.6, 2.2, 0.5));
    g.poly([[x - 1.9, 2.4, stallZ + 2.2], [x + 1.9, 2.4, stallZ + 2.2], [x + 1.9, 3.2, stallZ - 1.4], [x - 1.9, 3.2, stallZ - 1.4]], mat(Layer.Plaster2, c, 1.2));
    g.box(x - 1.2, stallZ + 1.4, x + 1.2, stallZ + 1.55, 2.5, 3.0, mat(Layer.Plaster2, c, 3), SIGN);
  });
  // Food carts and the ticket booth.
  for (let k = 0; k < 3; k++) {
    const x = -6 + k * 6;
    const z = wz + 9;
    g.box(x - 1, z - 0.6, x + 1, z + 0.6, 0.5, 1.4, mat(Layer.Plaster2, stripes[k]!, 2));
    g.cyl(x - 0.7, z, 0.4, 0.4, 0, 0.6, 6, STEEL_DARK);
    g.poly([[x - 1.3, 2.4, z - 0.9], [x + 1.3, 2.4, z - 0.9], [x + 1.3, 2.4, z + 0.9], [x - 1.3, 2.4, z + 0.9]], mat(Layer.Plaster2, stripes[(k + 2) % 5]!, 2));
    g.cyl(x, z, 0.05, 0.05, 1.4, 2.4, 4, STEEL_DARK, null);
  }
  g.box(hw - 6, wz + 4, hw - 3, wz + 6.5, 0, 2.8, mat(Layer.Plaster2, [1.6, 0.5, 0.4], 3), win(Style.Storefront, 1.4, 2.4, 0.5));
  g.box(hw - 6.2, wz + 3.8, hw - 2.8, wz + 6.7, 2.8, 3.1, WHITE_TRIM);
  // Lamps, and trees at the back.
  for (const sx of [-1, 1]) {
    lamp(g, sx * (hw - 2), wz + 8);
    g.tree(sx * (hw - 3), -hd + 3, r.range(0.6, 0.8), r.next() * 6);
  }
}

/**
 * Botanical garden on a 48 m lot: a white Victorian glasshouse with a domed centre and
 * two pitched wings, a lotus pond, flower beds in bright colours, gravel walks, benches
 * and big shady trees.
 */
export function botanicalGarden(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Grass, [0.68, 1.02, 0.5], 5));
  const hw = W / 2;
  const hd = D / 2;
  const walk = mat(Layer.Dirt, [1.3, 1.18, 0.98], 3);
  g.flat(-1.4, -hd, 1.4, hd, 0.035, walk);
  g.flat(-hw, -1.4, hw, 1.4, 0.035, walk);
  // The glasshouse at the back: dome in the middle, a wing each side.
  const gz = -hd + 9;
  const frame = mat(Layer.Plaster2, [1.6, 1.6, 1.58], 3);
  const pane = mat(Layer.Metal, [0.62, 0.85, 0.82], 2.2);
  g.box(-14, gz - 4, 14, gz + 4, 0, 0.8, STONE_DARK, NO_WIN, STONE);
  for (const sx of [-1, 1]) {
    const x0 = sx < 0 ? -14 : 5;
    const x1 = sx < 0 ? -5 : 14;
    g.box(x0, gz - 3.4, x1, gz + 3.4, 0.8, 5, pane, win(Style.Curtain, 1.2, 4.2, 0.5));
    g.gable(x0, gz - 3.4, x1, gz + 3.4, 5, 2.6, true, 0.15, pane, pane, win(Style.Curtain, 1.2, 2.6, 0.5));
    g.box(x0 - 0.1, gz - 3.5, x1 + 0.1, gz + 3.5, 4.9, 5.1, frame);
  }
  const domeGlass = mat(Layer.Metal, [1.15, 1.45, 1.4], 2.2);
  g.cyl(0, gz, 6, 6, 0.8, 8, 20, domeGlass, null);
  for (let k = 0; k < 20; k += 2) {
    const a = (k / 20) * Math.PI * 2;
    g.box(Math.cos(a) * 6 - 0.12, gz + Math.sin(a) * 6 - 0.12, Math.cos(a) * 6 + 0.12, gz + Math.sin(a) * 6 + 0.12, 0.8, 8, frame, NO_WIN, null);
  }
  g.cyl(0, gz, 6.2, 6.2, 8, 8.4, 20, frame);
  dome(g, 0, gz, 8.4, 6.2, 5.5, domeGlass, 6, 20);
  // White ribs over the dome.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    for (let q = 0; q < 5; q++) {
      const t0 = (q / 5) * (Math.PI / 2);
      const t1 = ((q + 1) / 5) * (Math.PI / 2);
      const r0 = 6.3 * Math.cos(t0);
      const r1 = 6.3 * Math.cos(t1);
      const c = Math.cos(a);
      const sn = Math.sin(a);
      g.poly([[c * r0 - sn * 0.12, 8.4 + 5.6 * Math.sin(t0), gz + sn * r0 + c * 0.12], [c * r0 + sn * 0.12, 8.4 + 5.6 * Math.sin(t0), gz + sn * r0 - c * 0.12], [c * r1 + sn * 0.12, 8.4 + 5.6 * Math.sin(t1), gz + sn * r1 - c * 0.12], [c * r1 - sn * 0.12, 8.4 + 5.6 * Math.sin(t1), gz + sn * r1 + c * 0.12]], frame, NO_WIN, false);
    }
  }
  g.cyl(0, gz, 0.6, 0.4, 13.9, 15, 8, frame);
  // Lotus pond in the front left quarter, flower beds in the right.
  const pondX = -hw / 2;
  const pondZ = hd / 2;
  g.cyl(pondX, pondZ, 7, 7, 0, 0.35, 24, STONE, WATER);
  for (let k = 0; k < 9; k++) {
    const a = r.next() * Math.PI * 2;
    const d = r.range(1.5, 5.5);
    g.cyl(pondX + Math.cos(a) * d, pondZ + Math.sin(a) * d, 0.7, 0.7, 0.36, 0.4, 8, mat(Layer.Grass, [0.4, 0.9, 0.35], 2));
    if (k % 3 === 0) g.cyl(pondX + Math.cos(a) * d, pondZ + Math.sin(a) * d, 0.22, 0.32, 0.4, 0.8, 6, mat(Layer.Plaster2, [1.8, 0.8, 1.2], 2));
  }
  const beds: RGB[] = [
    [1.8, 0.35, 0.3],
    [1.8, 1.4, 0.3],
    [1.2, 0.5, 1.6],
    [1.8, 0.8, 0.3],
  ];
  beds.forEach((c, k) => {
    const x = 4 + (k % 2) * ((hw - 6) / 2);
    const z = 4 + Math.floor(k / 2) * ((hd - 6) / 2);
    g.box(x, z, x + (hw - 8) / 2, z + (hd - 8) / 2, 0, 0.45, STONE, NO_WIN, mat(Layer.Grass, c, 1.5));
  });
  // Trees all round, benches by the walks.
  for (let k = 0; k < 6; k++) {
    g.tree(-hw + 3, -hd + 4 + k * ((D - 8) / 5), r.range(0.7, 0.95), r.next() * 6);
    g.tree(hw - 3, -hd + 4 + k * ((D - 8) / 5), r.range(0.7, 0.95), r.next() * 6);
  }
  for (const s of [-1, 1]) {
    bench(g, 2.4, s * 8, false);
    bench(g, s * 8, 2.4, true);
  }
  hedge(g, -hw + 0.3, hd - 1, -2, hd - 0.3, 1);
  hedge(g, 2, hd - 1, hw - 0.3, hd - 0.3, 1);
}

/**
 * Central library on a 32 m lot: a two-storey sandstone hall with tall arched windows,
 * a balustraded roof with a chhatri at each corner, a reading garden with trees and
 * benches, and broad steps up to the doors.
 */
export function library(l: Lot): void {
  const { g, r, W, D } = l;
  ground(l, mat(Layer.Pavement, [1.15, 1.12, 1.05], 3));
  const red = mat(Layer.Plaster, [1.35, 0.85, 0.62], 2.8);
  const hw = W / 2;
  const hd = D / 2;
  const x0 = -hw + 3;
  const x1 = hw - 3;
  const z0 = -hd + 3;
  const z1 = 3;
  const py = 1;
  const top = py + 10;
  g.box(x0 - 0.6, z0 - 0.6, x1 + 0.6, z1 + 0.6, 0, py, STONE_DARK, NO_WIN, STONE);
  g.wall(x1, z0, x0, z0, py, top, SANDSTONE, win(Style.Punched, fitBay(x1 - x0, 3.2), 5, 0.42));
  g.wall(x0, z0, x0, z1, py, top, SANDSTONE, win(Style.Punched, fitBay(z1 - z0, 3.2), 5, 0.42));
  g.wall(x1, z1, x1, z0, py, top, SANDSTONE, win(Style.Punched, fitBay(z1 - z0, 3.2), 5, 0.42));
  // Front: tall arched windows in a red sandstone frame.
  g.wall(x0, z1, x1, z1, py, top, red);
  const n = 5;
  for (let k = 0; k < n; k++) {
    const cx = x0 + ((k + 0.5) * (x1 - x0)) / n;
    g.wall(cx - 1.1, z1 + 0.02, cx + 1.1, z1 + 0.02, py + 1, py + 6.2, GLASS, win(Style.Curtain, 1.1, 2.6, 0.5));
    g.arch(cx, z1 + 0.6, 3.2, py + 0.6, py + 6.2, 1.2, 0.6, SANDSTONE, 0.5, 0.3, 6);
  }
  g.box(x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.9, top - 0.8, top, WHITE_TRIM);
  flatRoof(g, x0, z0, x1, z1, top, SANDSTONE, mat(Layer.Concrete, [1.1, 1.08, 1.02], 3), 1.1);
  for (const [cx, cz] of [
    [x0 + 1.4, z0 + 1.4],
    [x1 - 1.4, z0 + 1.4],
    [x0 + 1.4, z1 - 1.4],
    [x1 - 1.4, z1 - 1.4],
  ] as const) chhatri(g, cx, cz, top, 1, SANDSTONE, WHITE_TRIM);
  g.box(-4.5, z1 + 0.9, 4.5, z1 + 1.05, top - 2.8, top - 1.4, mat(Layer.Plaster2, [1.5, 1.3, 0.9], 3), SIGN);
  g.stair(-5, z1 + 0.6, 5, z1 + 3, 0, py, 4, STONE);
  // Reading garden toward the road.
  const gz0 = z1 + 4;
  const gz1 = hd - 1.5;
  g.flat(x0, gz0, -2, gz1, 0.04, LAWN);
  g.flat(2, gz0, x1, gz1, 0.04, LAWN);
  for (const sx of [-1, 1]) {
    g.tree(sx * (hw - 6), (gz0 + gz1) / 2, r.range(0.65, 0.85), r.next() * 6);
    bench(g, sx * 4, (gz0 + gz1) / 2 + 2, true);
    lamp(g, sx * 2.4, gz1 - 1);
  }
}

/**
 * Clock tower on a 16 m lot: a ghanta ghar of banded stone rising 24 m, a lit clock face
 * on each side, a balcony and a small dome on top, in a little paved square with lamps.
 */
export function clockTower(l: Lot): void {
  const { g, W, D } = l;
  ground(l, mat(Layer.Pavement, [1.18, 1.12, 1.02], 3));
  const hw = W / 2;
  const hd = D / 2;
  const s = 2.4;
  g.box(-s - 1.4, -s - 1.4, s + 1.4, s + 1.4, 0, 0.6, STONE_DARK, NO_WIN, STONE);
  g.box(-s - 0.6, -s - 0.6, s + 0.6, s + 0.6, 0.6, 3, STONE);
  // The shaft, banded every few metres, with slit windows.
  const top = 19;
  g.box(-s, -s, s, s, 3, top, SANDSTONE, win(Style.Punched, 2.4, 4, 0.25));
  for (let y = 6; y < top; y += 4) g.box(-s - 0.15, -s - 0.15, s + 0.15, s + 0.15, y, y + 0.4, STONE);
  // The clock stage, slightly wider, with a face on each side.
  const cs = s + 0.4;
  g.box(-cs, -cs, cs, cs, top, top + 4.6, STONE);
  const face = mat(Layer.Plaster2, [2.3, 2.15, 1.7], 2);
  const hand = mat(Layer.Metal, [0.2, 0.2, 0.22], 1);
  const cy = top + 2.3;
  const fr = 1.6;
  const sides: Array<[number, number]> = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ];
  for (const [nx, nz] of sides) {
    g.withFacing(nx, nz, () => {
      g.wall(-fr, cs + 0.03, fr, cs + 0.03, cy - fr, cy + fr, face, SIGN);
      g.box(-fr - 0.15, cs, fr + 0.15, cs + 0.05, cy - fr - 0.15, cy - fr, GOLD);
      g.box(-fr - 0.15, cs, fr + 0.15, cs + 0.05, cy + fr, cy + fr + 0.15, GOLD);
      g.box(-0.07, cs + 0.04, 0.07, cs + 0.1, cy, cy + 1.2, hand);
      g.poly([[0, cy - 0.05, cs + 0.1], [0.95, cy + 0.45, cs + 0.1], [0.95, cy + 0.6, cs + 0.1], [0, cy + 0.1, cs + 0.1]], hand, NO_WIN, false);
    });
  }
  // Balcony and dome.
  g.box(-cs - 0.6, -cs - 0.6, cs + 0.6, cs + 0.6, top + 4.6, top + 5, WHITE_TRIM);
  chhatri(g, 0, 0, top + 5, 1.7, SANDSTONE, mat(Layer.Metal, [0.55, 1.02, 0.86], 2));
  // Lamps at the corners of the square.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) lamp(g, sx * (hw - 1.4), sz * (hd - 1.4), 3.8);
  for (const sx of [-1, 1]) bench(g, sx * (s + 2.6), 0, false);
  g.flat(-hw, hd - 2, hw, hd, 0.035, mat(Layer.Asphalt, [0.8, 0.8, 0.8], 4));
}
