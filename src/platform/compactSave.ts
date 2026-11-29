import { generateHeights } from '../sim/map/terrain';
import { generateTrees } from '../sim/map/trees';
import type { GameState } from '../sim/state';
import { validateState } from '../sim/save/serialize';

/**
 * A city as one short string, for storage with a size limit (a portal's 1 MB save slot).
 *
 * The terrain and the trees take most of a save, but both are generated from the city's
 * seed: only what the player changed (graded road beds, cleared trees) is kept, as a
 * difference from the generated map, which is almost all zeros. Everything is then
 * gzipped and base64-encoded. A grown city comes to a few hundred kilobytes.
 */

type Packed = { t: 'f32' | 'i32' | 'u8'; b: string };

function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

function pack(a: Float32Array | Int32Array | Uint8Array): Packed {
  const t = a instanceof Float32Array ? 'f32' : a instanceof Int32Array ? 'i32' : 'u8';
  return { t, b: bytesToB64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)) };
}

function unpack(p: Packed): Float32Array | Int32Array | Uint8Array {
  const bytes = b64ToBytes(p.b);
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return p.t === 'f32' ? new Float32Array(buf) : p.t === 'i32' ? new Int32Array(buf) : new Uint8Array(buf);
}

/** The city as a compact string. */
export async function encodeCity(s: GameState): Promise<string> {
  const baseHeights = generateHeights(s.seed);
  const baseTrees = generateTrees(baseHeights, s.seed);
  const dh = new Float32Array(s.heights.length);
  for (let i = 0; i < dh.length; i++) dh[i] = s.heights[i]! - baseHeights[i]!;
  const dt = new Uint8Array(s.trees.length);
  for (let i = 0; i < dt.length; i++) dt[i] = s.trees[i]! ^ baseTrees[i]!;
  const body = {
    ...s,
    heights: pack(dh),
    trees: pack(dt),
    roadCell: pack(s.roadCell),
    roadLock: pack(s.roadLock),
    zone: pack(s.zone),
    buildingCell: pack(s.buildingCell),
  };
  const json = new TextEncoder().encode(JSON.stringify(body));
  return `LP1:${bytesToB64(await pipe(json, new CompressionStream('gzip')))}`;
}

/** Reads a city written by `encodeCity`, or says why it cannot. */
export async function decodeCity(text: string): Promise<GameState | string> {
  if (!text.startsWith('LP1:')) return 'Not a saved city';
  try {
    const json = await pipe(b64ToBytes(text.slice(4)), new DecompressionStream('gzip'));
    const body = JSON.parse(new TextDecoder().decode(json)) as Record<string, unknown>;
    const seed = body.seed as number;
    const baseHeights = generateHeights(seed);
    const baseTrees = generateTrees(baseHeights, seed);
    const dh = unpack(body.heights as Packed) as Float32Array;
    const heights = new Float32Array(dh.length);
    for (let i = 0; i < dh.length; i++) heights[i] = baseHeights[i]! + dh[i]!;
    const dt = unpack(body.trees as Packed) as Uint8Array;
    const trees = new Uint8Array(dt.length);
    for (let i = 0; i < dt.length; i++) trees[i] = dt[i]! ^ baseTrees[i]!;
    return validateState({
      ...body,
      heights,
      trees,
      roadCell: unpack(body.roadCell as Packed),
      roadLock: unpack(body.roadLock as Packed),
      zone: unpack(body.zone as Packed),
      buildingCell: unpack(body.buildingCell as Packed),
    });
  } catch (err) {
    return `The saved city is damaged (${err instanceof Error ? err.message : 'unreadable'})`;
  }
}
