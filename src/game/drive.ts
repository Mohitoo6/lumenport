import { Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, type PerspectiveCamera, type Scene } from 'three';
import { CELL, MAP, WORLD } from '../core/constants';
import { buildCars } from '../render/traffic/carGeometry';
import { heightAt } from '../sim/map/terrain';
import { edgeHeight, edgePolyline, otherEnd } from '../sim/roads/graph';
import { closestOnPolyline, newClosest } from '../sim/roads/geometry';
import { ROAD_SPECS } from '../sim/roads/types';
import type { Sim } from '../sim/sim';
import { streetName } from './council/context';

/** Top speed, metres a second: about 80 km/h, 120 with the boost, 22 in reverse. */
const TOP = 22;
const BOOST = 33;
const REVERSE = 6;
const ACCEL = 7.5;
const BRAKE = 16;
const WHEELBASE = 2.7;
const MAX_STEER = 0.55;
/** Autopilot cruising speed, and how far ahead it aims. */
const CRUISE = 12;
const LOOK = 9;

export type DriveView = 'chase' | 'hood';

export interface DriveHud {
  kmh: number;
  street: string;
  view: DriveView;
  auto: boolean;
  blocked: boolean;
}

/**
 * City tour: the player's own car on the city's roads, seen from behind (or from the
 * driver's seat), with arcade handling. It drives on the real road surface, bridges
 * included, cannot go through buildings or into water, and can drive itself along the
 * streets (autopilot) for a sightseeing tour. It is a view, not part of the simulation:
 * the city keeps living around it and nothing is saved.
 */
export class DriveMode {
  active = false;
  view: DriveView = 'chase';
  auto = false;
  x = 0;
  z = 0;
  y = 0;
  heading = 0;
  speed = 0;
  private steer = 0;
  private pitch = 0;
  private blockedFor = 0;
  /** Autopilot backing away from something it ran into, seconds left. */
  private recover = 0;
  private readonly keys = new Set<string>();
  private readonly car: Group;
  private readonly lamps: MeshBasicMaterial;
  private readonly camPos = { x: 0, y: 0, z: 0 };
  private readonly look = { x: 0, y: 0, z: 0 };
  private readonly closest = newClosest();
  /** Autopilot: the edge it follows and the node it is heading for. */
  private edge = -1;
  private toward = -1;

  constructor(
    private readonly sim: Sim,
    scene: Scene,
  ) {
    const body = new Mesh(buildCars()[0]!, new MeshStandardMaterial({ vertexColors: true, color: new Color(0.78, 0.07, 0.05), roughness: 0.3, metalness: 0.45 }));
    body.castShadow = true;
    this.lamps = new MeshBasicMaterial({ color: new Color(1, 0.95, 0.8) });
    const lamp = new PlaneGeometry(0.34, 0.16);
    const car = new Group();
    car.add(body);
    for (const sx of [-0.62, 0.62]) {
      const head = new Mesh(lamp, this.lamps);
      head.position.set(sx, 0.64, 2.25);
      car.add(head);
    }
    car.visible = false;
    scene.add(car);
    this.car = car;
    window.addEventListener('keydown', (e) => {
      if (this.active) this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private held(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  /** The road surface (on a road or bridge) or the ground; NaN where the car cannot go. */
  private groundAt(x: number, z: number): number {
    const s = this.sim.state;
    if (x < 4 || z < 4 || x > WORLD - 4 || z > WORLD - 4) return NaN;
    const i = Math.floor(x / CELL);
    const j = Math.floor(z / CELL);
    const k = j * MAP + i;
    const id = s.roadCell[k]!;
    if (id >= 0) {
      const e = s.roads.edges[id];
      if (e) {
        closestOnPolyline(edgePolyline(s.roads, e), x, z, this.closest);
        if (this.closest.dist <= ROAD_SPECS[e.type].width / 2 + 2) return edgeHeight(s.roads, e, this.closest.t) + 0.12;
      }
    }
    const b = s.buildingCell[k]!;
    if (b >= 0 && s.buildings[b] && s.buildings[b]!.progress > 0.05) return NaN;
    const h = heightAt(s.heights, x, z);
    return h < -0.25 ? NaN : Math.max(0, h);
  }

  /** Starts the tour on the road nearest (x, z). Returns why it cannot, or null. */
  enter(x: number, z: number): string | null {
    const s = this.sim.state;
    let best = -1;
    let bestD = Infinity;
    for (const e of s.roads.edges) {
      if (!e) continue;
      closestOnPolyline(edgePolyline(s.roads, e), x, z, this.closest);
      if (this.closest.dist < bestD) {
        bestD = this.closest.dist;
        best = e.id;
      }
    }
    if (best < 0) return 'Build a road first: the tour drives on your streets.';
    const e = s.roads.edges[best]!;
    const poly = edgePolyline(s.roads, e);
    closestOnPolyline(poly, x, z, this.closest);
    // Face along the road, keep to the right-hand lane.
    let k = 0;
    for (let n = 0; n < poly.n - 1; n++) if (poly.t[n]! <= this.closest.t) k = n;
    const dx = poly.x[k + 1]! - poly.x[k]!;
    const dz = poly.z[k + 1]! - poly.z[k]!;
    this.heading = Math.atan2(dx, dz);
    const lane = ROAD_SPECS[e.type].width / 4;
    this.x = this.closest.x + Math.cos(this.heading) * -lane;
    this.z = this.closest.z - Math.sin(this.heading) * -lane;
    if (Number.isNaN(this.groundAt(this.x, this.z))) {
      this.x = this.closest.x;
      this.z = this.closest.z;
    }
    this.y = this.groundAt(this.x, this.z);
    if (Number.isNaN(this.y)) this.y = Math.max(0, heightAt(s.heights, this.x, this.z));
    this.speed = 0;
    this.steer = 0;
    this.edge = e.id;
    this.toward = e.b;
    this.active = true;
    this.car.visible = true;
    this.keys.clear();
    // Settle the camera behind the car at once.
    this.placeCamera(1, true);
    return null;
  }

  exit(): void {
    this.active = false;
    this.auto = false;
    this.car.visible = false;
    this.keys.clear();
  }

  toggleView(): void {
    this.view = this.view === 'chase' ? 'hood' : 'chase';
  }

  toggleAuto(): void {
    this.auto = !this.auto;
    if (this.auto) this.pickEdgeHere();
  }

  /** Autopilot: the edge under the car, heading the way the car faces. */
  private pickEdgeHere(): void {
    const s = this.sim.state;
    const i = Math.floor(this.x / CELL);
    const j = Math.floor(this.z / CELL);
    let id = s.roadCell[j * MAP + i] ?? -1;
    if (id < 0) {
      let bestD = Infinity;
      for (const e of s.roads.edges) {
        if (!e) continue;
        closestOnPolyline(edgePolyline(s.roads, e), this.x, this.z, this.closest);
        if (this.closest.dist < bestD) {
          bestD = this.closest.dist;
          id = e.id;
        }
      }
    }
    const e = s.roads.edges[id];
    if (!e) return;
    const a = s.roads.nodes[e.a]!;
    const b = s.roads.nodes[e.b]!;
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.edge = id;
    this.toward = (b.x - a.x) * fx + (b.z - a.z) * fz >= 0 ? e.b : e.a;
  }

  /** Autopilot steering and throttle: follow the right-hand lane, pick turns at junctions. */
  private autopilot(): { throttle: number; steer: number } {
    const s = this.sim.state;
    let e = s.roads.edges[this.edge];
    if (!e) {
      this.pickEdgeHere();
      e = s.roads.edges[this.edge];
      if (!e) return { throttle: -1, steer: 0 };
    }
    const end = s.roads.nodes[this.toward]!;
    // Arrived at the junction: choose the next street, not straight back if there is another.
    if (Math.hypot(end.x - this.x, end.z - this.z) < 7) {
      const options = s.roads.edges.filter((o) => o && o.id !== e!.id && (o.a === this.toward || o.b === this.toward));
      const next = options.length ? options[Math.floor(Math.random() * options.length)]! : e;
      this.edge = next.id;
      this.toward = otherEnd(next, this.toward);
      e = next;
    }
    const poly = edgePolyline(s.roads, e);
    closestOnPolyline(poly, this.x, this.z, this.closest);
    const forward = e.b === this.toward;
    const len = poly.s[poly.n - 1]!;
    const target = Math.max(0, Math.min(len, this.closest.s + (forward ? LOOK : -LOOK)));
    // The point `target` metres along the edge.
    let n = 0;
    while (n < poly.n - 2 && poly.s[n + 1]! < target) n++;
    const seg = Math.max(1e-6, poly.s[n + 1]! - poly.s[n]!);
    const f = (target - poly.s[n]!) / seg;
    let tx = poly.x[n]! + (poly.x[n + 1]! - poly.x[n]!) * f;
    let tz = poly.z[n]! + (poly.z[n + 1]! - poly.z[n]!) * f;
    // Keep right: offset to the right of the direction of travel.
    const dx = (poly.x[n + 1]! - poly.x[n]!) * (forward ? 1 : -1);
    const dz = (poly.z[n + 1]! - poly.z[n]!) * (forward ? 1 : -1);
    const dl = Math.hypot(dx, dz) || 1;
    const lane = ROAD_SPECS[e.type].width / 4;
    tx += (-dz / dl) * lane;
    tz += (dx / dl) * lane;
    const want = Math.atan2(tx - this.x, tz - this.z);
    let diff = want - this.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const toEnd = Math.hypot(end.x - this.x, end.z - this.z);
    const limit = Math.min(CRUISE, 5 + toEnd * 0.35, Math.abs(diff) > 0.5 ? 6 : CRUISE);
    return { throttle: this.speed < limit ? 1 : -0.4, steer: Math.max(-1, Math.min(1, diff * 2.2)) };
  }

  /** One frame: `dt` in real seconds. Moves the car and places the camera. */
  update(dt: number, camera: PerspectiveCamera, night: number): DriveHud {
    dt = Math.min(dt, 0.05);
    let throttle = 0;
    let steerIn = 0;
    const manual = this.held('KeyW', 'ArrowUp', 'KeyS', 'ArrowDown', 'KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight');
    if (manual && this.auto) this.auto = false;
    if (this.auto && this.recover > 0) {
      // Back off and turn away, then pick the street up again.
      this.recover -= dt;
      throttle = -1;
      steerIn = -this.steer / MAX_STEER || 1;
      if (this.recover <= 0) this.pickEdgeHere();
    } else if (this.auto) {
      const a = this.autopilot();
      throttle = a.throttle;
      steerIn = a.steer;
    } else {
      if (this.held('KeyW', 'ArrowUp')) throttle += 1;
      if (this.held('KeyS', 'ArrowDown')) throttle -= 1;
      if (this.held('KeyA', 'ArrowLeft')) steerIn += 1;
      if (this.held('KeyD', 'ArrowRight')) steerIn -= 1;
    }
    const top = this.held('ShiftLeft', 'ShiftRight') ? BOOST : TOP;
    const handbrake = this.held('Space');
    if (throttle > 0) this.speed += (this.speed < 0 ? BRAKE : ACCEL * (1 - Math.max(0, this.speed) / (top * 1.05))) * dt;
    else if (throttle < 0) this.speed -= (this.speed > 0 ? BRAKE : ACCEL * 0.6) * dt;
    else this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), 2.2 * dt);
    if (handbrake) this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), BRAKE * 1.4 * dt);
    this.speed = Math.max(-REVERSE, Math.min(top, this.speed));
    // Steering eases in and is gentler at speed.
    const target = steerIn * MAX_STEER * (1 - Math.min(0.6, Math.abs(this.speed) / 50));
    this.steer += (target - this.steer) * Math.min(1, dt * 6);
    this.heading += ((this.speed * Math.tan(this.steer)) / WHEELBASE) * dt;

    const nx = this.x + Math.sin(this.heading) * this.speed * dt;
    const nz = this.z + Math.cos(this.heading) * this.speed * dt;
    const g = this.groundAt(nx, nz);
    // The bumper leads: check where the front (or the back, reversing) would be.
    const dir = this.speed >= 0 ? 2.3 : -2.3;
    const bumper = this.groundAt(nx + Math.sin(this.heading) * dir, nz + Math.cos(this.heading) * dir);
    if (Number.isNaN(g) || (Math.abs(this.speed) > 0.05 && Number.isNaN(bumper))) {
      // Hit a wall, a building or the water: stop with a little bounce.
      this.speed *= -0.25;
      if (this.auto && this.blockedFor <= 0) this.recover = 1.2;
      this.blockedFor = 0.6;
    } else {
      this.x = nx;
      this.z = nz;
      this.y += (g - this.y) * Math.min(1, dt * 12);
    }
    this.blockedFor = Math.max(0, this.blockedFor - dt);
    // Lean with the ground under the front and back wheels.
    const fx = Math.sin(this.heading) * 1.4;
    const fz = Math.cos(this.heading) * 1.4;
    const yf = this.groundAt(this.x + fx, this.z + fz);
    const yb = this.groundAt(this.x - fx, this.z - fz);
    const pitch = Number.isNaN(yf) || Number.isNaN(yb) ? 0 : Math.atan2(yf - yb, 2.8);
    this.pitch += (pitch - this.pitch) * Math.min(1, dt * 8);
    this.car.position.set(this.x, this.y, this.z);
    this.car.rotation.set(-this.pitch, this.heading, 0, 'YXZ');
    const lit = 0.4 + night * 3;
    this.lamps.color.setRGB(lit, lit * 0.95, lit * 0.8);
    this.placeCamera(dt, false);
    camera.position.set(this.camPos.x, this.camPos.y, this.camPos.z);
    camera.lookAt(this.look.x, this.look.y, this.look.z);
    camera.near = 0.3;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const s = this.sim.state;
    const road = s.roadCell[Math.floor(this.z / CELL) * MAP + Math.floor(this.x / CELL)] ?? -1;
    return { kmh: Math.round(Math.abs(this.speed) * 3.6), street: road >= 0 ? streetName(this.sim, road) : 'Off road', view: this.view, auto: this.auto, blocked: this.blockedFor > 0 };
  }

  private placeCamera(dt: number, snap: boolean): void {
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    let cx: number;
    let cy: number;
    let cz: number;
    if (this.view === 'hood') {
      cx = this.x + fx * 0.3;
      cz = this.z + fz * 0.3;
      cy = this.y + 1.45;
      this.look.x = this.x + fx * 30;
      this.look.z = this.z + fz * 30;
      this.look.y = this.y + 1.2;
      this.car.visible = false;
    } else {
      // Further back and higher at speed, for a sense of pace.
      const back = 8.5 + Math.abs(this.speed) * 0.12;
      cx = this.x - fx * back;
      cz = this.z - fz * back;
      cy = this.y + 3.4 + Math.abs(this.speed) * 0.03;
      const ground = heightAt(this.sim.state.heights, cx, cz);
      if (cy < ground + 1.5) cy = ground + 1.5;
      this.look.x = this.x + fx * 5;
      this.look.z = this.z + fz * 5;
      this.look.y = this.y + 1.3;
      this.car.visible = this.active;
    }
    const k = snap || this.view === 'hood' ? 1 : Math.min(1, dt * 6);
    this.camPos.x += (cx - this.camPos.x) * k;
    this.camPos.y += (cy - this.camPos.y) * k;
    this.camPos.z += (cz - this.camPos.z) * k;
  }
}
