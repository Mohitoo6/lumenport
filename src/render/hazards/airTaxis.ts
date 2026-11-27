import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Object3D, SphereGeometry, type Scene } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CELL } from '../../core/constants';
import type { GameState } from '../../sim/state';
import { ZoneType, zoneDensity, zoneType } from '../../sim/zoning/zones';

/**
 * The city of light's sky traffic: electric air taxis and delivery drones hopping between
 * the taller blocks once the city is big enough. Purely for looks: they carry nobody the
 * simulation counts. Their routes come from the city's own dense buildings, so they fly
 * over the busy parts of town, cruising at a few fixed flight levels like real corridors.
 */

const MAX = 28;
/** Residents before the first air taxis appear, and how many residents per extra craft. */
const FROM = 2500;
const PER = 600;

type RGB = [number, number, number];
function part(g: BufferGeometry, c: RGB): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set(c, i * 3);
  out.setAttribute('color', new BufferAttribute(col, 3));
  out.deleteAttribute('uv');
  return out;
}

/** A four-rotor air taxi about 6 m across: a white pod with a dark canopy. */
function taxiGeometry(): BufferGeometry {
  const white: RGB = [0.92, 0.93, 0.95];
  const glass: RGB = [0.08, 0.12, 0.18];
  const grey: RGB = [0.35, 0.37, 0.4];
  const parts = [part(new SphereGeometry(1.1, 12, 8).scale(1, 0.7, 1.7), white), part(new SphereGeometry(0.85, 10, 6).scale(1, 0.55, 1.1).translate(0, 0.35, 0.55), glass)];
  for (const [x, z] of [
    [1.9, 1.4],
    [-1.9, 1.4],
    [1.9, -1.4],
    [-1.9, -1.4],
  ] as const) {
    parts.push(part(new BoxGeometry(Math.abs(x) * 1.1, 0.12, 0.2).translate(x / 2, 0.2, z), grey));
    parts.push(part(new CylinderGeometry(0.9, 0.9, 0.05, 14).translate(x, 0.32, z), grey));
  }
  return mergeGeometries(parts)!;
}

interface Flight {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Ground heights of the two pads. */
  ay: number;
  by: number;
  cruise: number;
  t: number;
  speed: number;
}

export class AirTaxis {
  private readonly mesh: InstancedMesh;
  private readonly lights: InstancedMesh;
  private readonly flights: Flight[] = [];
  private pads: Array<[number, number, number]> = [];
  private padTimer = 0;
  private readonly tmp = new Object3D();
  private readonly m4 = new Matrix4();
  private time = 0;

  constructor(scene: Scene) {
    this.mesh = new InstancedMesh(taxiGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.4 }), MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    // Navigation lights: cyan, bright enough to bloom at night.
    this.lights = new InstancedMesh(new SphereGeometry(0.4, 8, 6), new MeshBasicMaterial({ color: new Color(0.6, 4, 5) }), MAX);
    this.lights.count = 0;
    this.lights.frustumCulled = false;
    scene.add(this.mesh, this.lights);
  }

  /** Rooftops of the city's dense blocks: where taxis land. Refreshed every few seconds. */
  private refreshPads(s: GameState): void {
    const pads: Array<[number, number, number]> = [];
    for (const b of s.buildings) {
      if (!b || b.progress < 1) continue;
      if (b.kind === 0 && zoneDensity(b.zone) >= 2 && zoneType(b.zone) !== ZoneType.Industrial) {
        const top = b.baseY + (zoneDensity(b.zone) === 3 ? 30 : 15) * (0.75 + 0.25 * b.level);
        pads.push([(b.x + b.w / 2) * CELL, top, (b.y + b.h / 2) * CELL]);
      } else if (b.kind !== 0) pads.push([(b.x + b.w / 2) * CELL, b.baseY + 12, (b.y + b.h / 2) * CELL]);
    }
    this.pads = pads;
  }

  update(s: GameState, dt: number, night: number, hidden: boolean): void {
    this.time += dt;
    this.padTimer -= dt;
    if (this.padTimer <= 0) {
      this.padTimer = 6;
      this.refreshPads(s);
    }
    const want = hidden || this.pads.length < 6 ? 0 : Math.min(MAX, Math.max(0, Math.floor((s.stats.population - FROM) / PER) + (s.stats.population >= FROM ? 3 : 0)));
    while (this.flights.length > want) this.flights.pop();
    while (this.flights.length < want) this.flights.push(this.newFlight(Math.random()));
    let n = 0;
    for (let i = 0; i < this.flights.length; i++) {
      let f = this.flights[i]!;
      f.t += (dt * f.speed) / Math.max(1, Math.hypot(f.bx - f.ax, f.bz - f.az));
      if (f.t >= 1) {
        f = this.newFlight(0);
        this.flights[i] = f;
      }
      // Climb off the pad, cruise, descend: a smooth profile over the trip.
      const t = f.t;
      const climb = Math.min(1, t / 0.15);
      const land = Math.min(1, (1 - t) / 0.15);
      const e = (x: number): number => x * x * (3 - 2 * x);
      const ground = f.ay + (f.by - f.ay) * t;
      const y = ground + (f.cruise - ground) * e(Math.min(climb, land));
      const x = f.ax + (f.bx - f.ax) * e(Math.max(0, Math.min(1, (t - 0.08) / 0.84)));
      const z = f.az + (f.bz - f.az) * e(Math.max(0, Math.min(1, (t - 0.08) / 0.84)));
      this.tmp.position.set(x, y + Math.sin(this.time * 1.7 + i) * 0.4, z);
      this.tmp.rotation.set(0, Math.atan2(f.bx - f.ax, f.bz - f.az), 0);
      this.tmp.scale.setScalar(2.4);
      this.tmp.updateMatrix();
      this.mesh.setMatrixAt(n, this.tmp.matrix);
      const blink = 0.4 + 0.6 * night + (Math.sin(this.time * 5 + i * 1.3) > 0.7 ? 0.8 : 0);
      this.m4.makeScale(blink, blink, blink).setPosition(x, y - 1, z);
      this.lights.setMatrixAt(n, this.m4);
      n++;
    }
    this.mesh.count = n;
    this.lights.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.lights.instanceMatrix.needsUpdate = true;
  }

  private newFlight(start: number): Flight {
    const p = this.pads;
    const a = p[Math.floor(Math.random() * p.length)] ?? [0, 0, 0];
    let b = a;
    for (let k = 0; k < 6 && (b === a || Math.hypot(b[0] - a[0], b[2] - a[2]) < 150); k++) b = p[Math.floor(Math.random() * p.length)] ?? a;
    // Three flight levels, like real drone corridors.
    const level = [70, 95, 120][Math.floor(Math.random() * 3)]!;
    return { ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], cruise: Math.max(level, a[1] + 20, b[1] + 20), t: start, speed: 22 + Math.random() * 14 };
  }
}
