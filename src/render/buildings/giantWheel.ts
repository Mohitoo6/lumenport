import { BoxGeometry, type BufferGeometry, Color, CylinderGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, SphereGeometry, TorusGeometry, type Scene } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CELL } from '../../core/constants';
import { FacilityKind } from '../../sim/facilities';
import { FACING_DX, FACING_DY, type Building } from '../../sim/zoning/zones';
import { WHEEL } from './civic';

const SPOKES = 16;
const CABINS = 16;
const BULBS = 48;
/** One turn in this many seconds at normal game speed. */
const TURN_SECONDS = 70;

interface Wheel {
  id: number;
  holder: Group;
  pivot: Group;
  cabins: InstancedMesh;
}

const CABIN_COLORS = [
  new Color(1.6, 0.35, 0.3),
  new Color(0.3, 0.6, 1.6),
  new Color(1.6, 1.25, 0.3),
  new Color(0.4, 1.3, 0.5),
];

/**
 * The turning part of each giant wheel: two rims, spokes and cross-bars, coloured
 * cabins that hang level as it turns, and bulbs along the rims that light up at night.
 * The frame and the fair around it are part of the building (civic.ts).
 */
export class GiantWheels {
  private readonly wheels: Wheel[] = [];
  private key = '';
  private angle = 0;
  private readonly steel = new MeshStandardMaterial({ color: new Color(0.92, 0.93, 0.95), roughness: 0.4, metalness: 0.6 });
  private readonly bulbMat = new MeshBasicMaterial({ color: new Color(1, 1, 1) });
  private readonly cabinMat = new MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 });
  private readonly frameGeo;
  private readonly bulbGeo;
  private readonly cabinGeo = new BoxGeometry(1.7, 1.9, 1.7).translate(0, -1.1, 0);
  private readonly tmp = new Object3D();

  constructor(private readonly scene: Scene) {
    const R = WHEEL.radius;
    const parts: BufferGeometry[] = [new TorusGeometry(R, 0.28, 6, 64).translate(0, 0, -1.6), new TorusGeometry(R, 0.28, 6, 64).translate(0, 0, 1.6), new CylinderGeometry(0.9, 0.9, 4, 12).rotateX(Math.PI / 2)];
    for (let k = 0; k < SPOKES; k++) {
      const a = (k / SPOKES) * Math.PI * 2;
      for (const z of [-1.6, 1.6]) parts.push(new BoxGeometry(0.16, R, 0.16).translate(0, R / 2, z).rotateZ(a));
      parts.push(new BoxGeometry(0.18, 0.18, 3.2).translate(Math.cos(a) * R, Math.sin(a) * R, 0));
    }
    for (const p of parts) p.deleteAttribute('uv');
    this.frameGeo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
    const bulbs = [];
    for (let k = 0; k < BULBS; k++) {
      const a = (k / BULBS) * Math.PI * 2;
      for (const z of [-1.9, 1.9]) bulbs.push(new SphereGeometry(0.22, 6, 4).translate(Math.cos(a) * R, Math.sin(a) * R, z));
    }
    this.bulbGeo = mergeGeometries(bulbs.map((b) => b.toNonIndexed()))!;
  }

  /** Rebuilds the set of wheels when finished giant wheels appear or go. */
  sync(buildings: ReadonlyArray<Building | null>): void {
    const list = buildings.filter((b): b is Building => !!b && b.kind === FacilityKind.GiantWheel && b.progress >= 1);
    const key = list.map((b) => b.id).join(',');
    if (key === this.key) return;
    this.key = key;
    for (const w of this.wheels) {
      this.scene.remove(w.holder);
      w.cabins.dispose();
    }
    this.wheels.length = 0;
    for (const b of list) {
      const holder = new Group();
      // Lot frame: +z toward the road, the wheel turns about that axis.
      const zx = FACING_DX[b.facing]!;
      const zz = FACING_DY[b.facing]!;
      const cx = (b.x + b.w / 2) * CELL + zx * WHEEL.z;
      const cz = (b.y + b.h / 2) * CELL + zz * WHEEL.z;
      holder.position.set(cx, b.baseY + WHEEL.hub, cz);
      holder.rotation.y = Math.atan2(zx, zz);
      const pivot = new Group();
      const frame = new Mesh(this.frameGeo, this.steel);
      frame.castShadow = true;
      pivot.add(frame, new Mesh(this.bulbGeo, this.bulbMat));
      const cabins = new InstancedMesh(this.cabinGeo, this.cabinMat, CABINS);
      for (let k = 0; k < CABINS; k++) cabins.setColorAt(k, CABIN_COLORS[k % CABIN_COLORS.length]!);
      cabins.castShadow = true;
      holder.add(pivot, cabins);
      this.scene.add(holder);
      this.wheels.push({ id: b.id, holder, pivot, cabins });
    }
  }

  /** `dt` in game-speed seconds; `night` 0..1 lights the bulbs. */
  update(dt: number, night: number): void {
    if (this.wheels.length === 0) return;
    this.angle += (dt / TURN_SECONDS) * Math.PI * 2;
    const glow = 0.9 + night * 3.2;
    const hue = (Math.sin(this.angle * 3) + 1) / 2;
    this.bulbMat.color.setRGB(glow * (0.9 + 0.1 * hue), glow * (0.75 + 0.15 * hue), glow * (0.45 + 0.4 * (1 - hue)));
    const R = WHEEL.radius;
    for (const w of this.wheels) {
      w.pivot.rotation.z = this.angle;
      for (let k = 0; k < CABINS; k++) {
        const a = this.angle + (k / CABINS) * Math.PI * 2;
        this.tmp.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
        this.tmp.updateMatrix();
        w.cabins.setMatrixAt(k, this.tmp.matrix);
      }
      w.cabins.instanceMatrix.needsUpdate = true;
    }
  }
}
