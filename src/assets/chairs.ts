import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { HALL_DIMS } from '../config/hallSpec';
import type { ChairAssetBundle } from '../types/assets';
import { createVelvetNormalTexture, createVelvetRoughnessTexture } from '../utils/textures';

const BACKREST_TILT_X = -0.12; // ~7° backward tilt around X
const BACKREST_CENTER_Y = 0.71;
const BACKREST_CENTER_Z = -0.227;
const BACKREST_HALF_W = 0.21; // 0.42 m total width
const BACKREST_HALF_H = 0.2315; // spans Y = 0.48 .. 0.94 m after tilt
const BACKREST_HALF_THICK = 0.029;

const SEAT_FRAME_Y = 0.416;
const SEAT_TOP_Y = HALL_DIMS.chairSeatY; // 0.46 m

/**
 * Normalizes a list of geometries and merges them into a single non-indexed BufferGeometry
 * with matching `position`, `normal`, and `uv` attributes.
 */
function mergeNormalized(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geoms.length === 0) {
    throw new Error('mergeNormalized requires at least one BufferGeometry');
  }

  const normalized: THREE.BufferGeometry[] = [];
  const allowed = new Set(['position', 'normal', 'uv']);

  for (const src of geoms) {
    const g = src.index ? src.toNonIndexed() : src.clone();

    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }

    const posAttr = g.getAttribute('position');
    if (!posAttr) {
      throw new Error('Geometry passed to mergeNormalized is missing position attribute');
    }

    if (!g.getAttribute('uv')) {
      const uvs = new Float32Array(posAttr.count * 2);
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }

    for (const key of Object.keys(g.attributes)) {
      if (!allowed.has(key)) {
        g.deleteAttribute(key);
      }
    }

    normalized.push(g);
    src.dispose();
  }

  const merged = BufferGeometryUtils.mergeGeometries(normalized, false);
  for (const g of normalized) {
    g.dispose();
  }

  if (!merged) {
    throw new Error('BufferGeometryUtils.mergeGeometries returned null');
  }

  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds the contoured, rounded-corner navy velvet seat cushion (underside Y=0.42, crown Y=0.46).
 */
function buildSeatCushionGeometry(): THREE.BufferGeometry {
  const segX = 10;
  const segY = 4;
  const segZ = 10;
  const box = new THREE.BoxGeometry(2, 2, 2, segX, segY, segZ);

  const pos = box.getAttribute('position');
  const uvs = new Float32Array(pos.count * 2);

  const seatCenterZ = 0.020;
  const halfDepth = 0.210; // z spans roughly -0.195 .. +0.235
  const bottomY = 0.420;
  const rimTopY = 0.453;
  const crownLift = SEAT_TOP_Y - rimTopY; // +0.007 m center crown

  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i); // [-1, +1]
    const ny = pos.getY(i); // [-1, +1]
    const nz = pos.getZ(i); // [-1, +1]

    // Squircle corner rounding in XZ plane
    const absX = Math.abs(nx);
    const absZ = Math.abs(nz);
    const maxXZ = Math.max(absX, absZ);
    let rx = nx;
    let rz = nz;
    if (maxXZ > 1e-5) {
      const p = 4.2;
      const superR = Math.pow(Math.pow(absX, p) + Math.pow(absZ, p), 1 / p);
      const scale = maxXZ / superR;
      rx = nx * scale;
      rz = nz * scale;
    }

    // Subtle taper narrower toward the backrest (-Z) and plump mid-height side bulge
    const halfWidth = 0.205 + 0.015 * rz; // ~0.45 m max front width (<= 0.46 m), ~0.38 m rear
    const radialSq = Math.min(1, rx * rx * 0.72 + rz * rz * 0.72);
    const midBulge = 1.0 + 0.025 * (1 - ny * ny);
    const bottomTuck = ny < -0.6 ? 0.96 : 1.0;

    const x = rx * halfWidth * midBulge * bottomTuck;
    const z = seatCenterZ + rz * halfDepth * midBulge * bottomTuck;

    // Height profile: flat-ish underside at 0.420 m, softly crowned top reaching 0.460 m
    const tY = (ny + 1) * 0.5; // [0, 1]
    const edgeRound = Math.max(0, 1 - radialSq);
    const topY = rimTopY + crownLift * Math.pow(edgeRound, 0.7);
    // Softly chamfered perimeter rim at top and bottom
    const rimRadius = Math.max(Math.abs(rx), Math.abs(rz));
    const bevelDrop = rimRadius > 0.88 ? Math.pow((rimRadius - 0.88) / 0.12, 2) * 0.005 : 0;
    const y = bottomY + tY * (topY - bottomY) - (ny > 0 ? bevelDrop : -bevelDrop * 0.5);

    pos.setXYZ(i, x, y, z);

    // Continuous world-meter UVs for even diamond quilting across top & waterfall edges
    uvs[i * 2] = 0.5 + x * 1.45;
    uvs[i * 2 + 1] = 0.5 + (z + (y - 0.44) * 1.15) * 1.45;
  }

  box.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  // Remove box face normals before welding so seam vertices with identical (pos, uv) merge cleanly
  box.deleteAttribute('normal');

  // Weld duplicate vertices across box seams so vertex normals smooth over the rounded cushion
  const welded = BufferGeometryUtils.mergeVertices(box, 1e-4);
  box.dispose();
  welded.computeVertexNormals();
  return welded;
}

/**
 * Builds the padded oval medallion backrest (0.42 m wide × 0.46 m tall, tilted back -0.12 rad).
 */
function buildBackrestMedallionGeometry(): THREE.BufferGeometry {
  const radialSegs = 28;
  const profileSegs = 10;

  // Parameterize like a sphere whose poles lie on +Z (front center) and -Z (rear center)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let p = 0; p <= profileSegs; p++) {
    const alpha = (p / profileSegs) * Math.PI; // 0 (front center) -> PI (rear center)
    const r = Math.sin(alpha);
    const s = Math.cos(alpha);
    const zLocal =
      Math.sign(s) * Math.pow(Math.abs(s), 0.56) * BACKREST_HALF_THICK;

    for (let j = 0; j <= radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const xLocal = r * Math.cos(theta) * BACKREST_HALF_W;
      const yLocal = r * Math.sin(theta) * BACKREST_HALF_H;

      positions.push(xLocal, yLocal, zLocal);
      uvs.push(0.5 + xLocal * 1.45, 0.5 + yLocal * 1.45);
    }
  }

  const stride = radialSegs + 1;
  for (let p = 0; p < profileSegs; p++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = p * stride + j;
      const b = (p + 1) * stride + j;
      const c = (p + 1) * stride + (j + 1);
      const d = p * stride + (j + 1);

      if (p > 0) {
        indices.push(a, b, d);
      }
      if (p < profileSegs - 1) {
        indices.push(b, c, d);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  geom.rotateX(BACKREST_TILT_X);
  geom.translate(0, BACKREST_CENTER_Y, BACKREST_CENTER_Z);
  return geom;
}

/**
 * Builds a single splayed tapered leg using horizontal cross-section rings
 * so the foot rests completely flat on Y = 0.00 and the top meets the seat frame flush.
 */
function buildSplayedLegGeometry(
  top: THREE.Vector3,
  bottom: THREE.Vector3,
  radiusTop = 0.016,
  radiusBottom = 0.009,
  radialSegs = 10,
): THREE.BufferGeometry {
  const ringT = [0.0, 0.92, 1.0];
  const ringRadii = [
    radiusBottom,
    radiusBottom + (radiusTop - radiusBottom) * 0.92,
    radiusTop * 1.08, // subtle top collar flare into frame
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < ringT.length; r++) {
    const t = ringT[r];
    const rad = ringRadii[r];
    const cx = THREE.MathUtils.lerp(bottom.x, top.x, t);
    const cy = THREE.MathUtils.lerp(bottom.y, top.y, t);
    const cz = THREE.MathUtils.lerp(bottom.z, top.z, t);

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      positions.push(cx + Math.cos(a) * rad, cy, cz + Math.sin(a) * rad);
      uvs.push(j / radialSegs, t);
    }
  }

  const stride = radialSegs + 1;
  for (let r = 0; r < ringT.length - 1; r++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = r * stride + j;
      const b = r * stride + (j + 1);
      const c = (r + 1) * stride + j;
      const d = (r + 1) * stride + (j + 1);

      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Bottom foot cap at Y = 0.00
  const botCenterIdx = positions.length / 3;
  positions.push(bottom.x, bottom.y, bottom.z);
  uvs.push(0.5, 0);
  for (let j = 0; j < radialSegs; j++) {
    indices.push(botCenterIdx, j, j + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the under-seat gold perimeter rail, structural cross-bars,
 * rear backrest upright posts, and slim gold medallion base collar.
 */
function buildGoldFrameParts(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];

  // 1. 4 splayed tapered legs (Y = 0.00 .. 0.42 m)
  const legSpecs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(-0.172, 0.420, 0.162), new THREE.Vector3(-0.214, 0.0, 0.218)],
    [new THREE.Vector3(0.172, 0.420, 0.162), new THREE.Vector3(0.214, 0.0, 0.218)],
    [new THREE.Vector3(-0.156, 0.420, -0.162), new THREE.Vector3(-0.204, 0.0, -0.232)],
    [new THREE.Vector3(0.156, 0.420, -0.162), new THREE.Vector3(0.204, 0.0, -0.232)],
  ];
  for (const [top, bottom] of legSpecs) {
    parts.push(buildSplayedLegGeometry(top, bottom, 0.016, 0.009, 10));
  }

  // 2. Under-seat perimeter frame bar loop at Y = 0.416 m
  const railPts: THREE.Vector3[] = [];
  const railSteps = 28;
  for (let i = 0; i < railSteps; i++) {
    const a = (i / railSteps) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const p = 4.2;
    const maxC = Math.max(Math.abs(ca), Math.abs(sa));
    const superR = Math.pow(Math.pow(Math.abs(ca), p) + Math.pow(Math.abs(sa), p), 1 / p);
    const rx = (ca * maxC) / superR;
    const rz = (sa * maxC) / superR;
    const halfW = 0.194 + 0.014 * rz;
    railPts.push(new THREE.Vector3(rx * halfW, SEAT_FRAME_Y, 0.020 + rz * 0.194));
  }
  const railCurve = new THREE.CatmullRomCurve3(railPts, true, 'catmullrom', 0.25);
  parts.push(new THREE.TubeGeometry(railCurve, 28, 0.010, 6, true));

  // 3. Under-seat structural cross-bars
  for (const barZ of [-0.075, 0.095]) {
    const bar = new THREE.CylinderGeometry(0.0065, 0.0065, 0.36, 6);
    bar.rotateZ(Math.PI * 0.5);
    bar.translate(0, SEAT_FRAME_Y, barZ);
    parts.push(bar);
  }

  // 4. Twin rear upright posts connecting rear seat frame to medallion backrest
  for (const side of [-1, 1]) {
    const postCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.092, SEAT_FRAME_Y, -0.170),
      new THREE.Vector3(side * 0.088, 0.470, -0.198),
      new THREE.Vector3(side * 0.082, 0.545, -0.214),
    ]);
    parts.push(new THREE.TubeGeometry(postCurve, 6, 0.0085, 6, false));
  }

  // 5. Slim gold medallion rim/collar cradling the lower arc of the oval backrest
  const collarPts: THREE.Vector3[] = [];
  const collarSegs = 16;
  const startTheta = -Math.PI * 0.84;
  const endTheta = -Math.PI * 0.16;
  const rotMat = new THREE.Matrix4().makeRotationX(BACKREST_TILT_X);
  for (let i = 0; i <= collarSegs; i++) {
    const theta = THREE.MathUtils.lerp(startTheta, endTheta, i / collarSegs);
    const pt = new THREE.Vector3(
      Math.cos(theta) * (BACKREST_HALF_W + 0.003),
      Math.sin(theta) * (BACKREST_HALF_H + 0.003),
      0,
    );
    pt.applyMatrix4(rotMat);
    pt.y += BACKREST_CENTER_Y;
    pt.z += BACKREST_CENTER_Z;
    collarPts.push(pt);
  }
  const collarCurve = new THREE.CatmullRomCurve3(collarPts, false, 'catmullrom', 0.2);
  parts.push(new THREE.TubeGeometry(collarCurve, 16, 0.0075, 6, false));

  // Central collar lug tying the bottom medallion arc cleanly to the rear seat frame
  const centerSpine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, SEAT_FRAME_Y, -0.172),
    new THREE.Vector3(0, 0.448, -0.190),
    new THREE.Vector3(0, 0.480, -0.200),
  ]);
  parts.push(new THREE.TubeGeometry(centerSpine, 4, 0.009, 6, false));

  return parts;
}

/**
 * Builds the signature Adana banquet chair asset bundle:
 * strictly 2 merged geometries (`velvetGeometry`, `goldFrameGeometry`) so all 1,088 chairs
 * render in 2 instanced draw calls.
 */
export function buildChairAssetBundle(): ChairAssetBundle {
  const velvetGeometry = mergeNormalized([
    buildSeatCushionGeometry(),
    buildBackrestMedallionGeometry(),
  ]);

  const goldFrameGeometry = mergeNormalized(buildGoldFrameParts());

  const velvetNormalMap = createVelvetNormalTexture();
  const velvetRoughnessMap = createVelvetRoughnessTexture();

  const velvetMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x0e1529,
    roughness: 0.86,
    metalness: 0.02,
    sheen: 0.8,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0x283c72),
    normalMap: velvetNormalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: velvetRoughnessMap,
  });

  const goldFrameMaterial = new THREE.MeshStandardMaterial({
    color: 0xc9a565,
    metalness: 0.88,
    roughness: 0.25,
  });

  const dispose = (): void => {
    velvetGeometry.dispose();
    goldFrameGeometry.dispose();
    velvetNormalMap.dispose();
    velvetRoughnessMap.dispose();
    velvetMaterial.dispose();
    goldFrameMaterial.dispose();
  };

  return {
    velvetGeometry,
    velvetMaterial,
    goldFrameGeometry,
    goldFrameMaterial,
    dispose,
  };
}
