import { BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedMesh, MeshBasicMaterial, Object3D, type Scene } from 'three';
import { WORLD } from '../../core/constants';

const FLOCKS = 5;
const PER_FLOCK = 9;

interface Flock {
  cx: number;
  cz: number;
  radius: number;
  height: number;
  speed: number;
  phase: number;
  /** Drift of the circle's centre, metres a second. */
  vx: number;
  vz: number;
}

/** A gliding bird about 1.4 m across: two swept wings and a body, facing +z. */
function birdGeometry(): BufferGeometry {
  const v = [
    // Left wing.
    0, 0, 0.35, -0.75, 0.18, -0.15, 0, 0, -0.25,
    // Right wing.
    0, 0, 0.35, 0, 0, -0.25, 0.75, 0.18, -0.15,
    // Body.
    -0.06, 0, 0.45, 0.06, 0, 0.45, 0, 0, -0.45,
  ];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Flocks of birds wheeling over the city by day: a little life in the sky, and nothing
 * mechanical about it. Each flock circles a slowly drifting point near where the camera
 * looks; the birds flap (their wings flip up and down) and glide in turns. They roost at
 * night and keep away from heavy rain.
 */
export class Birds {
  private readonly mesh: InstancedMesh;
  private readonly flocks: Flock[] = [];
  private readonly tmp = new Object3D();
  private time = 0;

  constructor(scene: Scene) {
    this.mesh = new InstancedMesh(birdGeometry(), new MeshBasicMaterial({ color: new Color(0.08, 0.08, 0.09), side: DoubleSide }), FLOCKS * PER_FLOCK);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  private place(f: Flock, x: number, z: number): void {
    const a = Math.random() * Math.PI * 2;
    const d = 120 + Math.random() * 380;
    f.cx = Math.min(WORLD - 50, Math.max(50, x + Math.cos(a) * d));
    f.cz = Math.min(WORLD - 50, Math.max(50, z + Math.sin(a) * d));
  }

  /** `focus` is where the camera looks; `hidden` at night, in storms and in scripted shots. */
  update(focus: { x: number; z: number }, groundY: number, dt: number, hidden: boolean): void {
    this.time += dt;
    if (hidden) {
      this.mesh.count = 0;
      return;
    }
    while (this.flocks.length < FLOCKS) {
      const f: Flock = { cx: 0, cz: 0, radius: 30 + Math.random() * 50, height: 35 + Math.random() * 45, speed: 0.25 + Math.random() * 0.2, phase: Math.random() * 10, vx: (Math.random() - 0.5) * 4, vz: (Math.random() - 0.5) * 4 };
      this.place(f, focus.x, focus.z);
      this.flocks.push(f);
    }
    let n = 0;
    for (const f of this.flocks) {
      f.cx += f.vx * dt;
      f.cz += f.vz * dt;
      // A flock that has drifted far from the view comes back somewhere nearer.
      if (Math.hypot(f.cx - focus.x, f.cz - focus.z) > 900) this.place(f, focus.x, focus.z);
      for (let k = 0; k < PER_FLOCK; k++) {
        // Loose formation: each bird a little behind and beside the leader, wavering.
        const lag = k * 0.07 + Math.sin(k * 3.7) * 0.03;
        const a = (this.time + f.phase) * f.speed - lag;
        const r = f.radius + Math.sin(k * 1.9) * 6 + Math.sin(this.time * 0.6 + k) * 2;
        const x = f.cx + Math.cos(a) * r;
        const z = f.cz + Math.sin(a) * r;
        const y = groundY + f.height + Math.sin(k * 2.3 + this.time * 0.8) * 2.5;
        // Flap for a while, then glide.
        const flapping = Math.sin(this.time * 0.5 + k + f.phase) > -0.2;
        const flap = flapping ? Math.sin(this.time * 11 + k * 1.3) : 0.35;
        this.tmp.position.set(x, y, z);
        this.tmp.rotation.set(0, -a, Math.sin(a) * 0.08);
        this.tmp.scale.set(1.6, 1.6 * flap, 1.6);
        this.tmp.updateMatrix();
        this.mesh.setMatrixAt(n++, this.tmp.matrix);
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
