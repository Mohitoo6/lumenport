import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NormalBlending,
  Object3D,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CELL, WORLD } from '../../core/constants';
import { heightAt } from '../../sim/map/terrain';
import { cycloneEye, floodLevel, type Drone, type Hazard, type HazardKind, type Ruin } from '../../sim/hazards/hazards';
import type { GameState } from '../../sim/state';
import { zoneDensity, type Building } from '../../sim/zoning/zones';

/**
 * Everything a disaster or raid looks like: fire, smoke and dust, explosions, attacking
 * drones and the interceptors that meet them, flood water, a cyclone's cloud spiral with
 * lightning, and the rubble a building leaves. It only reads the simulation's hazard
 * state, so a loaded game or a replay shows the same thing.
 */

const MAX_PARTICLES = 4000;
const MAX_DRONES = 32;

type Kind = 0 | 1 | 2 | 3;
/** Particle looks: flame (additive), spark (additive), smoke (dark, normal blend), dust (pale, normal blend). */
const FLAME: Kind = 0;
const SPARK: Kind = 1;
const SMOKE: Kind = 2;
const DUST: Kind = 3;

class ParticlePool {
  readonly points: Points;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly age: Float32Array;
  private readonly base: Float32Array;
  private readonly kind: Uint8Array;
  private readonly growth: Float32Array;
  private next = 0;
  private live = 0;
  readonly material: ShaderMaterial;

  constructor(additive: boolean, private readonly n: number) {
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.age = new Float32Array(n).fill(1e9);
    this.base = new Float32Array(n);
    this.kind = new Uint8Array(n);
    this.growth = new Float32Array(n);
    const g = new BufferGeometry();
    const attr = (a: Float32Array, k: number): BufferAttribute => {
      const b = new BufferAttribute(a, k);
      b.setUsage(DynamicDrawUsage);
      return b;
    };
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('aColor', attr(this.col, 3));
    g.setAttribute('aSize', attr(this.size, 1));
    g.setAttribute('aAlpha', attr(this.alpha, 1));
    this.material = new ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha <= 0.0 ? 0.0 : clamp(aSize * uScale / -mv.z, 0.0, 256.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d) * 2.0;
          if (r > 1.0) discard;
          float soft = pow(1.0 - r, 1.6);
          gl_FragColor = vec4(vColor, vAlpha * soft);
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 12 : 11;
  }

  emit(kind: Kind, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, growth = 0): void {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.age[i] = 0;
    this.base[i] = size;
    this.kind[i] = kind;
    this.growth[i] = growth;
    this.live = Math.min(this.n, this.live + 1);
  }

  update(dt: number): void {
    for (let i = 0; i < this.n; i++) {
      const a = (this.age[i]! += dt);
      const life = this.life[i]!;
      if (a >= life) {
        this.alpha[i] = 0;
        continue;
      }
      const t = a / life;
      const k = this.kind[i]!;
      const drag = k === SPARK ? 0.6 : 1.6;
      this.vel[i * 3]! *= Math.exp(-drag * dt * 0.5);
      this.vel[i * 3 + 2]! *= Math.exp(-drag * dt * 0.5);
      if (k === SPARK) this.vel[i * 3 + 1]! -= 9.8 * dt;
      else if (k === FLAME) this.vel[i * 3 + 1]! += 4 * dt;
      else this.vel[i * 3 + 1]! *= Math.exp(-0.4 * dt);
      this.pos[i * 3]! += this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1]! += this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2]! += this.vel[i * 3 + 2]! * dt;
      this.size[i] = this.base[i]! * (1 + this.growth[i]! * t);
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      if (k === FLAME) {
        // White-yellow core cooling to deep orange: bright enough to bloom.
        r = 3.4 - 1.6 * t;
        g = 1.45 - 1.15 * t;
        b = 0.28 - 0.25 * t;
        alpha = (1 - t) * (1 - t) * Math.min(1, a * 8) * 0.5;
      } else if (k === SPARK) {
        r = 7;
        g = 3.6;
        b = 1.2;
        alpha = 1 - t;
      } else if (k === SMOKE) {
        r = g = b = 0.05 + 0.1 * t;
        alpha = Math.min(1, a * 2.5) * (1 - t) * 0.78;
      } else {
        r = 0.58;
        g = 0.53;
        b = 0.46;
        alpha = Math.min(1, a * 4) * (1 - t) * 0.5;
      }
      this.col[i * 3] = r;
      this.col[i * 3 + 1] = g;
      this.col[i * 3 + 2] = b;
      this.alpha[i] = alpha;
    }
    const g = this.points.geometry;
    for (const n of ['position', 'aColor', 'aSize', 'aAlpha']) (g.getAttribute(n) as BufferAttribute).needsUpdate = true;
  }
}

type RGB = [number, number, number];
function colored(g: BufferGeometry, c: RGB): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set(c, i * 3);
  out.setAttribute('color', new BufferAttribute(col, 3));
  out.deleteAttribute('uv');
  return out;
}

/** A combat quadcopter about 3 m across: body, four arms, rotor discs. */
function droneGeometry(): BufferGeometry {
  const dark: RGB = [0.05, 0.055, 0.06];
  const grey: RGB = [0.22, 0.23, 0.25];
  const parts: BufferGeometry[] = [colored(new BoxGeometry(1.1, 0.45, 1.6), dark), colored(new BoxGeometry(0.5, 0.3, 0.6).translate(0, -0.35, 0.3), grey)];
  for (const [x, z] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    parts.push(colored(new BoxGeometry(1.5, 0.12, 0.16).rotateY(Math.atan2(z, x)).translate(x * 0.65, 0.1, z * 0.65), dark));
    parts.push(colored(new CylinderGeometry(0.62, 0.62, 0.04, 14).translate(x * 1.25, 0.22, z * 1.25), grey));
  }
  return mergeGeometries(parts)!;
}

/** An interceptor missile, 2.4 m, pointing along +y. */
function missileGeometry(): BufferGeometry {
  const white: RGB = [0.85, 0.86, 0.88];
  const red: RGB = [0.7, 0.08, 0.06];
  return mergeGeometries([
    colored(new CylinderGeometry(0.16, 0.16, 2, 8), white),
    colored(new CylinderGeometry(0.0, 0.16, 0.5, 8).translate(0, 1.25, 0), red),
    colored(new BoxGeometry(0.7, 0.35, 0.05).translate(0, -0.8, 0), white),
    colored(new BoxGeometry(0.05, 0.35, 0.7).translate(0, -0.8, 0), white),
  ])!;
}

/** Height of a building's roof, roughly, from its density and level (the renderer's own models vary). */
function roofOf(b: Building): number {
  const d = zoneDensity(b.zone);
  return b.baseY + (d === 1 ? 6 : d === 2 ? 13 : 26) * (0.75 + 0.25 * b.level);
}

const CRUISE = 110;

export class HazardRenderer {
  readonly group = new Group();
  private readonly glow = new ParticlePool(true, MAX_PARTICLES);
  private readonly smoke = new ParticlePool(false, MAX_PARTICLES);
  private readonly drones: InstancedMesh;
  private readonly lights: InstancedMesh;
  private readonly missiles: InstancedMesh;
  private readonly flood: Mesh;
  private readonly floodMat: MeshStandardMaterial;
  private readonly cyclone: Mesh;
  private readonly cycloneMat: ShaderMaterial;
  private readonly bolt: LineSegments;
  private readonly boltMat: LineBasicMaterial;
  private rubble: Mesh | null = null;
  private rubbleKey = '';
  private readonly rubbleMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  private readonly seenRuins = new Set<string>();
  private readonly exploded = new Set<string>();
  private readonly launched = new Set<string>();
  private readonly tmp = new Object3D();
  private readonly m4 = new Matrix4();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();
  private readonly up = new Vector3(0, 1, 0);
  private time = 0;
  private boltTimer = 0;
  private emitAcc = 0;
  /** Set each frame: how hard the camera should shake, 0..1. */
  shake = 0;
  /** Set when lightning strikes this frame (the game flashes the screen and plays thunder). */
  lightning = false;
  /** Events for sounds: explosions and launches this frame. */
  booms = 0;
  launches = 0;
  /** The rain the weather should show on top of the season's, 0..1. */
  rain = 0;
  /** Extra darkness for the sky during a cyclone, 0..1. */
  storm = 0;

  constructor(scene: Scene) {
    this.group.add(this.smoke.points, this.glow.points);
    const dm = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.6 });
    this.drones = new InstancedMesh(droneGeometry(), dm, MAX_DRONES);
    this.drones.count = 0;
    this.drones.frustumCulled = false;
    this.lights = new InstancedMesh(new SphereGeometry(0.35, 8, 6), new MeshBasicMaterial({ color: new Color(9, 0.6, 0.4) }), MAX_DRONES);
    this.lights.count = 0;
    this.lights.frustumCulled = false;
    this.missiles = new InstancedMesh(missileGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3 }), MAX_DRONES);
    this.missiles.count = 0;
    this.missiles.frustumCulled = false;
    this.group.add(this.drones, this.lights, this.missiles);

    // Flood water: one muddy sheet over the whole map. The terrain hides it wherever the
    // ground is higher, so only low land is under water.
    this.floodMat = new MeshStandardMaterial({ color: new Color(0.24, 0.2, 0.13), roughness: 0.18, metalness: 0.1, transparent: true, opacity: 0.86 });
    this.flood = new Mesh(new PlaneGeometry(WORLD + 800, WORLD + 800).rotateX(-Math.PI / 2).translate(WORLD / 2, 0, WORLD / 2), this.floodMat);
    this.flood.visible = false;
    this.flood.renderOrder = 2;
    this.group.add(this.flood);

    // The cyclone: a spiral of cloud bands around a clear eye, turning.
    this.cycloneMat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uAlpha;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float a = atan(vUv.y, vUv.x);
          // Spiral arms that wind inward, and turn faster near the eye.
          float spin = uTime * (0.25 + 0.6 * (1.0 - r));
          float arms = sin(a * 3.0 + log(r + 0.02) * 7.0 + spin * 3.0) * 0.5 + 0.5;
          float n = noise(vec2(a * 3.0 + spin, r * 9.0)) * 0.6 + noise(vUv * 14.0 + spin) * 0.4;
          float cloud = smoothstep(0.25, 0.85, arms * 0.6 + n * 0.6);
          float eye = smoothstep(0.06, 0.16, r);
          float edge = 1.0 - smoothstep(0.7, 1.0, r);
          vec3 col = mix(vec3(0.16, 0.17, 0.19), vec3(0.55, 0.57, 0.6), n);
          gl_FragColor = vec4(col, cloud * eye * edge * uAlpha * 0.9);
        }`,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.cyclone = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.cycloneMat);
    this.cyclone.visible = false;
    this.cyclone.renderOrder = 13;
    this.group.add(this.cyclone);

    // Lightning: a jagged bolt rebuilt for each strike.
    this.boltMat = new LineBasicMaterial({ color: new Color(14, 14, 20), transparent: true, opacity: 1 });
    this.bolt = new LineSegments(new BufferGeometry(), this.boltMat);
    this.bolt.visible = false;
    this.bolt.frustumCulled = false;
    this.group.add(this.bolt);
    scene.add(this.group);
  }

  /** `fraction` is how far between ticks the clock is; `dt` real seconds scaled by game speed. */
  update(s: GameState, fraction: number, dt: number, camDist: number): void {
    this.time += dt;
    this.lightning = false;
    this.booms = 0;
    this.launches = 0;
    this.rain = 0;
    this.storm = 0;
    this.shake *= Math.exp(-3 * dt);
    const scale = Math.max(300, Math.min(1400, 900 * (500 / Math.max(60, camDist)) ** 0.15));
    this.glow.material.uniforms.uScale!.value = scale;
    this.smoke.material.uniforms.uScale!.value = scale;
    const h = s.hazards;
    const tick = s.tick + fraction;
    this.emitAcc += dt;
    // Particles are emitted at a fixed 30 Hz so a fast game speed does not flood the pool.
    const emitSteps = Math.min(4, Math.floor(this.emitAcc * 30));
    this.emitAcc -= emitSteps / 30;

    this.ruins(s, h?.ruins ?? [], emitSteps);

    const hz = h?.active ?? null;
    this.drones.count = 0;
    this.lights.count = 0;
    this.missiles.count = 0;
    this.flood.visible = false;
    this.cyclone.visible = false;
    if (this.bolt.visible) {
      this.boltTimer -= dt;
      this.boltMat.opacity = Math.max(0, this.boltTimer / 0.18);
      if (this.boltTimer <= 0) this.bolt.visible = false;
    }
    if (hz) {
      switch (hz.kind) {
        case 'raid':
          this.raid(s, hz, tick, emitSteps);
          break;
        case 'fire':
          this.fire(s, hz, tick, emitSteps);
          break;
        case 'flood':
          this.floodFrame(hz, tick);
          break;
        case 'cyclone':
          this.cycloneFrame(s, hz, tick, dt, emitSteps);
          break;
        case 'earthquake':
          this.quake(s, hz, tick, emitSteps);
          break;
      }
    }
    this.glow.update(dt);
    this.smoke.update(dt);
  }

  private ground(s: GameState, x: number, z: number): number {
    return Math.max(0, heightAt(s.heights, x, z));
  }

  /** Fireball, sparks and a smoke column: an explosion. */
  private explode(x: number, y: number, z: number, big: number): void {
    this.booms++;
    for (let k = 0; k < 26 * big; k++) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 2 - 0.3;
      const sp = (6 + Math.random() * 14) * big;
      this.glow.emit(FLAME, x, y, z, Math.cos(a) * sp, e * sp * 0.6, Math.sin(a) * sp, 0.5 + Math.random() * 0.5, (5 + Math.random() * 5) * big, 1.5);
    }
    for (let k = 0; k < 30 * big; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (10 + Math.random() * 25) * big;
      this.glow.emit(SPARK, x, y, z, Math.cos(a) * sp, 8 + Math.random() * 20, Math.sin(a) * sp, 0.6 + Math.random() * 0.9, 0.7 + Math.random() * 0.6);
    }
    for (let k = 0; k < 14 * big; k++) {
      this.smoke.emit(SMOKE, x + (Math.random() - 0.5) * 6, y, z + (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 4, 3 + Math.random() * 5, (Math.random() - 0.5) * 4, 4 + Math.random() * 3, 8 * big, 3);
    }
  }

  private dronePos(s: GameState, d: Drone, tick: number, out: Vector3): void {
    const u = Math.min(1, Math.max(0, (tick - d.t0) / Math.max(1, d.t1 - d.t0)));
    const x = d.fx + (d.tx - d.fx) * u;
    const z = d.fz + (d.tz - d.fz) * u;
    const gy = this.ground(s, d.tx, d.tz);
    // Cruise high, then dive on the target over the last stretch.
    const dive = Math.max(0, (u - 0.86) / 0.14);
    const y = (gy + CRUISE) * (1 - dive * dive) + (gy + 6) * dive * dive + Math.sin(this.time * 3 + d.t0) * 1.5;
    out.set(x, y, z);
  }

  private raid(s: GameState, hz: Hazard, tick: number, emitSteps: number): void {
    const launchers = hz.launchers ?? [];
    let nd = 0;
    let nm = 0;
    const p = new Vector3();
    const prev = new Vector3();
    for (let i = 0; i < (hz.drones?.length ?? 0); i++) {
      const d = hz.drones![i]!;
      const key = `${hz.id}:${i}`;
      const end = d.shot >= 0 ? d.shot : d.t1;
      if (tick >= end) {
        if (!this.exploded.has(key)) {
          this.exploded.add(key);
          this.dronePos(s, d, end, p);
          this.explode(p.x, p.y, p.z, d.shot >= 0 ? 0.8 : 1.4);
          this.shake = Math.max(this.shake, d.shot >= 0 ? 0.05 : 0.18);
        }
        continue;
      }
      if (tick < d.t0) continue;
      this.dronePos(s, d, tick, p);
      this.dronePos(s, d, tick - 4, prev);
      // Face the direction of flight, banked a little.
      this.tmp.position.copy(p);
      this.tmp.lookAt(p.x * 2 - prev.x, p.y * 2 - prev.y, p.z * 2 - prev.z);
      this.tmp.rotateZ(Math.sin(this.time * 2 + i) * 0.12);
      this.tmp.scale.setScalar(3.2);
      this.tmp.updateMatrix();
      this.drones.setMatrixAt(nd, this.tmp.matrix);
      // A red light that blinks.
      const on = Math.sin(this.time * 9 + i) > 0 ? 3.5 : 0.3;
      this.m4.makeScale(on, on, on).setPosition(p.x, p.y - 1.2, p.z);
      // A faint exhaust glow so the swarm can be followed from far off.
      if (emitSteps > 0) this.glow.emit(FLAME, prev.x, prev.y, prev.z, 0, 0, 0, 0.35, 3.2);
      this.lights.setMatrixAt(nd, this.m4);
      nd++;
      // The interceptor: launched about three seconds before it meets the drone.
      if (d.shot >= 0 && launchers.length > 0) {
        const launch = Math.max(d.t0, d.shot - 60);
        if (tick >= launch) {
          const [lx, lz] = launchers[d.from % launchers.length]!;
          const ly = this.ground(s, lx, lz) + 4;
          if (!this.launched.has(key)) {
            this.launched.add(key);
            this.launches++;
          }
          const u = (tick - launch) / Math.max(1, d.shot - launch);
          const meet = new Vector3();
          this.dronePos(s, d, d.shot, meet);
          // A curve that climbs steeply off the launcher, then bends onto the target.
          const cx = lx + (meet.x - lx) * 0.2;
          const cz = lz + (meet.z - lz) * 0.2;
          const cy = Math.max(ly, meet.y) + 70;
          const bez = (a: number, b: number, c: number, t: number): number => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
          const at = (t: number, out: Vector3): Vector3 => out.set(bez(lx, cx, meet.x, t), bez(ly, cy, meet.y, t), bez(lz, cz, meet.z, t));
          const mp = at(u, new Vector3());
          const mn = at(Math.min(1, u + 0.02), new Vector3());
          this.v.subVectors(mn, mp).normalize();
          this.q.setFromUnitVectors(this.up, this.v);
          this.m4.compose(mp, this.q, new Vector3(1.3, 1.3, 1.3));
          this.missiles.setMatrixAt(nm++, this.m4);
          for (let k = 0; k < emitSteps * 2; k++) {
            this.glow.emit(FLAME, mp.x - this.v.x * 2, mp.y - this.v.y * 2, mp.z - this.v.z * 2, -this.v.x * 8, -this.v.y * 8, -this.v.z * 8, 0.22, 2.6);
            this.smoke.emit(DUST, mp.x - this.v.x * 3, mp.y - this.v.y * 3, mp.z - this.v.z * 3, (Math.random() - 0.5) * 0.8, 0.3, (Math.random() - 0.5) * 0.8, 3.5, 2.2, 2.5);
          }
        }
      }
    }
    this.drones.count = nd;
    this.lights.count = nd;
    this.missiles.count = nm;
    this.drones.instanceMatrix.needsUpdate = true;
    this.lights.instanceMatrix.needsUpdate = true;
    this.missiles.instanceMatrix.needsUpdate = true;
  }

  /** Flames over every burning building, and a column of smoke. */
  private fire(s: GameState, hz: Hazard, tick: number, emitSteps: number): void {
    if (tick < hz.strikeAt) return;
    for (const f of hz.burning ?? []) {
      const b = s.buildings[f.id];
      if (!b) continue;
      this.burn(b.x * CELL, b.y * CELL, b.w * CELL, b.h * CELL, b.baseY, roofOf(b), emitSteps, 1);
    }
  }

  private burn(x: number, z: number, w: number, d: number, y0: number, y1: number, steps: number, strength: number): void {
    for (let s = 0; s < steps; s++) {
      for (let k = 0; k < 8 * strength; k++) {
        const px = x + 1 + Math.random() * (w - 2);
        const pz = z + 1 + Math.random() * (d - 2);
        const py = y0 + Math.random() * (y1 - y0) * (Math.random() < 0.6 ? 1 : 0.4) + 1;
        this.glow.emit(FLAME, px, py, pz, (Math.random() - 0.5) * 2, 4 + Math.random() * 5, (Math.random() - 0.5) * 2, 0.8 + Math.random() * 0.7, 6 + Math.random() * 6, 0.5);
      }
      if (Math.random() < 0.6 * strength) this.glow.emit(SPARK, x + w / 2, y1, z + d / 2, (Math.random() - 0.5) * 6, 6 + Math.random() * 8, (Math.random() - 0.5) * 6, 1.2, 0.6);
      for (let k = 0; k < 2 * strength; k++) {
        this.smoke.emit(SMOKE, x + Math.random() * w, y1 + 2, z + Math.random() * d, 1.5 + Math.random(), 6 + Math.random() * 4, 0.6, 8 + Math.random() * 5, 10, 4);
      }
    }
  }

  private floodFrame(hz: Hazard, tick: number): void {
    const level = floodLevel(hz, tick);
    if (level <= 0.02) return;
    this.flood.visible = true;
    this.flood.position.y = level;
    this.floodMat.opacity = 0.6 + 0.26 * Math.min(1, level);
    this.rain = 0.8;
  }

  private cycloneFrame(s: GameState, hz: Hazard, tick: number, dt: number, emitSteps: number): void {
    // The storm builds over the warning and fades at the end.
    const fadeIn = Math.min(1, Math.max(0, (tick - hz.warnAt) / Math.max(1, hz.strikeAt - hz.warnAt)));
    const fadeOut = Math.min(1, Math.max(0, (hz.endAt - tick) / 200));
    const a = Math.min(fadeIn, fadeOut);
    const [ex, ez] = tick < hz.strikeAt ? [hz.path![0], hz.path![1]] : cycloneEye(hz, tick);
    const r = hz.radius * 3.2;
    this.cyclone.visible = true;
    this.cyclone.position.set(ex, 230, ez);
    this.cyclone.scale.set(r * 2, 1, r * 2);
    this.cycloneMat.uniforms.uTime!.value = this.time;
    this.cycloneMat.uniforms.uAlpha!.value = a;
    this.rain = a * 0.7;
    this.storm = a;
    // Debris whipped up under the eye wall.
    if (tick >= hz.strikeAt) {
      for (let k = 0; k < emitSteps * 4; k++) {
        const ang = Math.random() * Math.PI * 2;
        const rr = hz.radius * (0.3 + Math.random() * 0.7);
        const px = ex + Math.cos(ang) * rr;
        const pz = ez + Math.sin(ang) * rr;
        const gy = this.ground(s, px, pz);
        // Tangential wind, anticlockwise.
        this.smoke.emit(DUST, px, gy + 2 + Math.random() * 25, pz, -Math.sin(ang) * 30, 2, Math.cos(ang) * 30, 1.6, 4, 2);
      }
    }
    // Lightning every second or two.
    if (a > 0.4 && Math.random() < dt * 0.9) {
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.random() * r * 0.7;
      const bx = ex + Math.cos(ang) * rr;
      const bz = ez + Math.sin(ang) * rr;
      const gy = this.ground(s, bx, bz);
      const pts: number[] = [];
      let x = bx;
      let z = bz;
      let y = 270;
      while (y > gy) {
        const ny = Math.max(gy, y - 18 - Math.random() * 22);
        const nx = x + (Math.random() - 0.5) * 22;
        const nz = z + (Math.random() - 0.5) * 22;
        pts.push(x, y, z, nx, ny, nz);
        if (Math.random() < 0.25) pts.push(nx, ny, nz, nx + (Math.random() - 0.5) * 30, ny - 20, nz + (Math.random() - 0.5) * 30);
        x = nx;
        y = ny;
        z = nz;
      }
      this.bolt.geometry.dispose();
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
      this.bolt.geometry = g;
      this.bolt.visible = true;
      this.boltTimer = 0.18;
      this.lightning = true;
    }
  }

  private quake(s: GameState, hz: Hazard, tick: number, emitSteps: number): void {
    if (tick < hz.strikeAt) return;
    const t = (tick - hz.strikeAt) / Math.max(1, hz.endAt - hz.strikeAt);
    // A sharp jolt, a long rolling shake, then aftershock tremors.
    const env = t < 0.08 ? t / 0.08 : Math.max(0, 1 - (t - 0.08) / 0.75) + (t > 0.85 ? 0.15 * Math.sin(t * 60) ** 2 : 0);
    this.shake = Math.max(this.shake, (0.25 + 0.75 * hz.severity) * env);
    // Dust rising from the ground across the shaking area.
    for (let k = 0; k < emitSteps * 14 * env; k++) {
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * hz.radius;
      const px = hz.x + Math.cos(ang) * rr;
      const pz = hz.z + Math.sin(ang) * rr;
      this.smoke.emit(DUST, px, this.ground(s, px, pz) + 1, pz, (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 3, 3 + Math.random() * 2, 14, 2.5);
    }
  }

  /** Rubble on every ruined lot, a burst of dust when it falls, and smoke for a while after. */
  private ruins(s: GameState, ruins: readonly Ruin[], emitSteps: number): void {
    const key = ruins.map((r) => `${r.x},${r.y},${r.until}`).join('|');
    if (key !== this.rubbleKey) {
      this.rubbleKey = key;
      for (const r of ruins) {
        const k = `${r.x},${r.y},${r.until}`;
        if (this.seenRuins.has(k)) continue;
        this.seenRuins.add(k);
        // It just came down: a cloud of dust, and fire for what burnt or was hit.
        const cx = (r.x + r.w / 2) * CELL;
        const cz = (r.y + r.h / 2) * CELL;
        for (let n = 0; n < 40; n++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 4 + Math.random() * 10;
          this.smoke.emit(DUST, cx, r.baseY + 2 + Math.random() * 10, cz, Math.cos(a) * sp, 1 + Math.random() * 4, Math.sin(a) * sp, 5 + Math.random() * 4, 16, 2.5);
        }
        if (r.kind === 'raid') this.explode(cx, r.baseY + 5, cz, 1.2);
        this.shake = Math.max(this.shake, 0.08);
      }
      this.rebuildRubble(ruins);
    }
    // Fires smoulder on ruins for a while.
    for (const r of ruins) {
      const fresh = r.until - s.tick;
      if (fresh < 1800 || Math.random() > 0.5) continue;
      const x = r.x * CELL;
      const z = r.y * CELL;
      if (r.kind === 'fire' || r.kind === 'raid') this.burn(x, z, r.w * CELL, r.h * CELL, r.baseY, r.baseY + 3, emitSteps, 0.35);
      else if (Math.random() < 0.3) this.smoke.emit(DUST, x + Math.random() * r.w * CELL, r.baseY + 1, z + Math.random() * r.h * CELL, 0.5, 1.2, 0.3, 4, 5, 2);
    }
  }

  private rebuildRubble(ruins: readonly Ruin[]): void {
    if (this.rubble) {
      this.group.remove(this.rubble);
      this.rubble.geometry.dispose();
      this.rubble = null;
    }
    if (ruins.length === 0) return;
    const parts: BufferGeometry[] = [];
    const palette: RGB[] = [
      [0.42, 0.4, 0.37],
      [0.5, 0.47, 0.42],
      [0.32, 0.3, 0.28],
      [0.55, 0.36, 0.26],
      [0.18, 0.17, 0.16],
    ];
    for (const r of ruins) {
      // A seeded jumble of slabs and blocks, low in the middle of the lot.
      let seed = r.seed >>> 0 || 1;
      const rnd = (): number => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const x0 = r.x * CELL;
      const z0 = r.y * CELL;
      const W = r.w * CELL;
      const D = r.h * CELL;
      const n = Math.min(60, 10 + r.w * r.h * 5);
      for (let k = 0; k < n; k++) {
        const sx = 0.6 + rnd() * 3.2;
        const sy = 0.3 + rnd() * 1.6;
        const sz = 0.6 + rnd() * 3.2;
        const px = x0 + 1 + rnd() * (W - 2);
        const pz = z0 + 1 + rnd() * (D - 2);
        const mid = 1 - Math.hypot((px - x0) / W - 0.5, (pz - z0) / D - 0.5) * 1.6;
        const g = new BoxGeometry(sx, sy, sz);
        g.rotateX((rnd() - 0.5) * 0.9);
        g.rotateY(rnd() * Math.PI);
        g.rotateZ((rnd() - 0.5) * 0.9);
        g.translate(px, r.baseY + sy * 0.3 + Math.max(0, mid) * 1.8 * rnd(), pz);
        parts.push(colored(g, palette[Math.floor(rnd() * palette.length)]!));
      }
      // A broken wall stump or two.
      for (let k = 0; k < 2; k++) {
        const h = 2 + rnd() * 5;
        const g = new BoxGeometry(0.5, h, 2 + rnd() * 4).rotateY(rnd() * Math.PI).translate(x0 + 2 + rnd() * (W - 4), r.baseY + h / 2, z0 + 2 + rnd() * (D - 4));
        parts.push(colored(g, palette[k]!));
      }
    }
    const geo = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    if (!geo) return;
    this.rubble = new Mesh(geo, this.rubbleMat);
    this.rubble.castShadow = true;
    this.rubble.receiveShadow = true;
    this.group.add(this.rubble);
  }

  /** True while anything is drawn (so the caller can keep shadows fresh). */
  get busy(): boolean {
    return this.drones.count > 0 || this.flood.visible || this.cyclone.visible;
  }
}

export type { HazardKind };
