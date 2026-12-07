import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import type { ChairAssetBundle } from '../types/assets';
import { createVelvetNormalTexture, createVelvetRoughnessTexture } from '../utils/textures';

const BACKREST_TILT_X = -0.09; // ~5.2° backward tilt around X
const BACKREST_CENTER_Y = 0.70;
const BACKREST_CENTER_Z = -0.205;
const BACKREST_HALF_W = 0.225; // 0.45 m total width
const BACKREST_HALF_H = 0.255; // 0.51 m total height
const BACKREST_HALF_THICK = 0.036;

const SEAT_BOTTOM_Y = 0.422;
const SEAT_TOP_Y = 0.464;
const LEG_TOP_Y = 0.422;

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
 * Builds the contoured, smoothly rounded squircle dark-velvet seat cushion (Y = 0.422 .. 0.464, front ~0.44 m wide).
 */
function buildSeatCushionGeometry(): THREE.BufferGeometry {
  const segX = 10;
  const segY = 4;
  const segZ = 10;
  const box = new THREE.BoxGeometry(2, 2, 2, segX, segY, segZ);

  const pos = box.getAttribute('position');
  const uvs = new Float32Array(pos.count * 2);

  const seatCenterZ = 0.025;
  const halfDepth = 0.205; // z spans roughly -0.184 .. +0.235, tucking cleanly under backrest
  const bottomY = SEAT_BOTTOM_Y;
  const rimTopY = 0.456;
  const crownLift = SEAT_TOP_Y - rimTopY; // +0.008 m center crown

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
      const p = 3.8;
      const superR = Math.pow(Math.pow(absX, p) + Math.pow(absZ, p), 1 / p);
      const scale = maxXZ / superR;
      rx = nx * scale;
      rz = nz * scale;
    }

    // Subtle taper narrower toward the backrest (-Z) and plump mid-height side bulge (~0.44 m front width)
    const halfWidth = 0.202 + 0.013 * rz;
    const radialSq = Math.min(1, rx * rx * 0.72 + rz * rz * 0.72);
    const midBulge = 1.0 + 0.022 * (1 - ny * ny);
    const bottomTuck = ny < -0.6 ? 0.96 : 1.0;

    const x = rx * halfWidth * midBulge * bottomTuck;
    const z = seatCenterZ + rz * halfDepth * midBulge * bottomTuck;

    // Height profile: flat-ish underside at 0.422 m, softly crowned top reaching 0.464 m
    const tY = (ny + 1) * 0.5; // [0, 1]
    const edgeRound = Math.max(0, 1 - radialSq);
    const topY = rimTopY + crownLift * Math.pow(edgeRound, 0.7);
    const rimRadius = Math.max(Math.abs(rx), Math.abs(rz));
    const bevelDrop = rimRadius > 0.86 ? Math.pow((rimRadius - 0.86) / 0.14, 2) * 0.005 : 0;
    const y = bottomY + tY * (topY - bottomY) - (ny > 0 ? bevelDrop : -bevelDrop * 0.5);

    pos.setXYZ(i, x, y, z);

    // Continuous world-meter UVs for even diamond quilting across top & waterfall edges
    uvs[i * 2] = 0.5 + x * 1.45;
    uvs[i * 2 + 1] = 0.5 + (z + (y - 0.44) * 1.15) * 1.45;
  }

  box.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  box.deleteAttribute('normal');

  const welded = BufferGeometryUtils.mergeVertices(box, 1e-4);
  box.dispose();
  welded.computeVertexNormals();
  return welded;
}

/**
 * Builds the large, full oval medallion backrest (0.45 m wide × 0.51 m tall, tilted -0.09 rad)
 * seated flush against the rear of the seat cushion with subtle rear vertical center crease/tufting.
 */
function buildBackrestMedallionGeometry(): THREE.BufferGeometry {
  const radialSegs = 36;
  const profileSegs = 12;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let p = 0; p <= profileSegs; p++) {
    const alpha = (p / profileSegs) * Math.PI; // 0 (front center) -> PI (rear center)
    const r = Math.sin(alpha);
    const s = Math.cos(alpha);
    const baseZ = Math.sign(s) * Math.pow(Math.abs(s), 0.58) * BACKREST_HALF_THICK;

    for (let j = 0; j <= radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const xLocal = r * Math.cos(theta) * BACKREST_HALF_W;
      const yLocal = r * Math.sin(theta) * BACKREST_HALF_H;
      let zLocal = baseZ;

      // Subtle rear vertical center crease & quilted velvet cushion lobes on rear hemisphere (s < 0)
      if (s < 0) {
        const rearFactor = Math.pow(-s, 0.72);
        const crease = Math.exp(-(xLocal * xLocal) / (2 * 0.022 * 0.022));
        const flankSwell = Math.exp(
          -Math.pow(Math.abs(xLocal) - 0.072, 2) / (2 * 0.052 * 0.052),
        );
        const tuftWave = Math.cos(Math.abs(xLocal) * 24.0 + yLocal * 16.0) * 0.0011;
        zLocal += rearFactor * (0.0062 * crease - 0.0022 * flankSwell + tuftWave);
      }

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
 * Generates a 12-segment closed rounded-rectangle 2D profile in CCW order in the (A, B) plane.
 * Index 12 duplicates index 0 for clean UV wrapping.
 */
function buildRoundedRectProfile(
  halfA: number,
  halfB: number,
  cornerRatio = 0.30,
): ReadonlyArray<[number, number]> {
  const r = Math.min(halfA, halfB) * cornerRatio;
  const ia = halfA - r;
  const ib = halfB - r;
  const d = r * Math.SQRT1_2;

  return [
    [ia + r, ib],
    [ia + d, ib + d],
    [ia, ib + r],
    [-ia, ib + r],
    [-ia - d, ib + d],
    [-ia - r, ib],
    [-ia - r, -ib],
    [-ia - d, -ib - d],
    [-ia, -ib - r],
    [ia, -ib - r],
    [ia + d, -ib - d],
    [ia + r, -ib],
    [ia + r, ib],
  ];
}

/**
 * Builds a single sculpted wide-shouldered tapered leg with a rounded-rectangular / flat-chamfered
 * cross-section flaring from 0.013 x 0.013 m at Y = 0.00 up to 0.046 x 0.022 m at Y = 0.422.
 * All faces and end caps are strictly CCW outward-wound.
 */
function buildSculptedLegGeometry(top: THREE.Vector3, bottom: THREE.Vector3): THREE.BufferGeometry {
  // Horizontal outward radial direction & tangential direction with (tang × rad = +Y)
  const rawRx = bottom.x - top.x;
  const rawRz = bottom.z - top.z;
  const rLen = Math.hypot(rawRx, rawRz) || 1;
  const radX = rawRx / rLen;
  const radZ = rawRz / rLen;
  const tangX = -radZ;
  const tangZ = radX;

  const rings: ReadonlyArray<{ t: number; halfW: number; halfD: number }> = [
    { t: 0.0, halfW: 0.0065, halfD: 0.0065 },
    { t: 0.35, halfW: 0.0082, halfD: 0.0076 },
    { t: 0.72, halfW: 0.0108, halfD: 0.0092 },
    { t: 0.86, halfW: 0.0148, halfD: 0.0102 },
    { t: 0.94, halfW: 0.0192, halfD: 0.0107 },
    { t: 1.0, halfW: 0.023, halfD: 0.011 },
  ];

  const radialSegs = 12;
  const stride = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const { t, halfW, halfD } = rings[r];
    const cx = THREE.MathUtils.lerp(bottom.x, top.x, t);
    const cy = THREE.MathUtils.lerp(bottom.y, top.y, t);
    const cz = THREE.MathUtils.lerp(bottom.z, top.z, t);
    const profile = buildRoundedRectProfile(halfW, halfD, 0.30);

    for (let j = 0; j <= radialSegs; j++) {
      const [pa, pb] = profile[j];
      positions.push(cx + tangX * pa + radX * pb, cy, cz + tangZ * pa + radZ * pb);
      uvs.push(j / radialSegs, t);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = r * stride + j;
      const b = r * stride + (j + 1);
      const c = (r + 1) * stride + j;
      const d = (r + 1) * stride + (j + 1);

      // (tang × rad = +Y) => (b - a) × (d - a) points outward
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  // Bottom foot cap at Y = 0.00 (outward normal -Y)
  const botCenterIdx = positions.length / 3;
  positions.push(bottom.x, bottom.y, bottom.z);
  uvs.push(0.5, 0);
  for (let j = 0; j < radialSegs; j++) {
    indices.push(botCenterIdx, j + 1, j);
  }

  // Top cap at Y = 0.422 (outward normal +Y)
  const topCenterIdx = positions.length / 3;
  positions.push(top.x, top.y, top.z);
  uvs.push(0.5, 1);
  const topRingStart = (rings.length - 1) * stride;
  for (let j = 0; j < radialSegs; j++) {
    indices.push(topCenterIdx, topRingStart + j, topRingStart + j + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds one curved arched under-seat gold apron bridge seamlessly joining two leg shoulders:
 * bottom edge sweeps from Y = 0.366 at the leg shoulders up to Y = 0.406 at mid-span
 * (mid-span centerline Y = 0.415, top edge tucked flush into the velvet seat underside).
 * All triangles are strictly CCW outward-wound.
 */
function buildArchedApronBridgeGeometry(
  xzStart: [number, number],
  xzMid: [number, number],
  xzEnd: [number, number],
  segs = 12,
): THREE.BufferGeometry {
  const curvePts: THREE.Vector3[] = [];
  const halfHeights: number[] = [];
  const halfThicks: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const oneMinusS = 1 - s;
    const x =
      oneMinusS * oneMinusS * xzStart[0] +
      2 * oneMinusS * s * xzMid[0] +
      s * s * xzEnd[0];
    const z =
      oneMinusS * oneMinusS * xzStart[1] +
      2 * oneMinusS * s * xzMid[1] +
      s * s * xzEnd[1];

    const archH = Math.pow(Math.sin(s * Math.PI), 0.72);
    const bottomY = THREE.MathUtils.lerp(0.366, 0.406, archH);
    const topY = THREE.MathUtils.lerp(0.421, 0.424, archH);
    const centerY = 0.5 * (bottomY + topY);

    curvePts.push(new THREE.Vector3(x, centerY, z));
    halfHeights.push(0.5 * (topY - bottomY));
    halfThicks.push(THREE.MathUtils.lerp(0.008, 0.009, archH));
  }

  const radialSegs = 12;
  const stride = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const worldUp = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3();
  const side = new THREE.Vector3();
  const binormalUp = new THREE.Vector3();

  for (let i = 0; i <= segs; i++) {
    const iPrev = Math.max(0, i - 1);
    const iNext = Math.min(segs, i + 1);
    forward.subVectors(curvePts[iNext], curvePts[iPrev]).normalize();
    side.crossVectors(forward, worldUp).normalize();
    binormalUp.crossVectors(side, forward).normalize();

    const center = curvePts[i];
    const profile = buildRoundedRectProfile(halfThicks[i], halfHeights[i], 0.30);

    for (let j = 0; j <= radialSegs; j++) {
      const [pa, pb] = profile[j];
      positions.push(
        center.x + side.x * pa + binormalUp.x * pb,
        center.y + side.y * pa + binormalUp.y * pb,
        center.z + side.z * pa + binormalUp.z * pb,
      );
      uvs.push(i / segs, j / radialSegs);
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = i * stride + (j + 1);
      const c = (i + 1) * stride + j;
      const d = (i + 1) * stride + (j + 1);

      // forward × tangentTheta = +radialOutward => (a, c, b) & (b, c, d)
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Start cap (i = 0, outward normal -forward)
  const startCenterIdx = positions.length / 3;
  positions.push(curvePts[0].x, curvePts[0].y, curvePts[0].z);
  uvs.push(0, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    indices.push(startCenterIdx, j, j + 1);
  }

  // End cap (i = segs, outward normal +forward)
  const endCenterIdx = positions.length / 3;
  positions.push(curvePts[segs].x, curvePts[segs].y, curvePts[segs].z);
  uvs.push(1, 0.5);
  const endStart = segs * stride;
  for (let j = 0; j < radialSegs; j++) {
    indices.push(endCenterIdx, endStart + j + 1, endStart + j);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the sculpted brushed-gold base: 4 wide-shouldered tapered legs, 4 curved arched
 * under-seat apron bridges, hidden under-seat cross-bars, and a tiny recessed backrest lug.
 */
function buildGoldFrameParts(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];

  // 1. 4 sculpted wide-shouldered splayed legs (feet flat on Y = 0.00, shoulders at Y = 0.422)
  const legFL = new THREE.Vector3(-0.17, LEG_TOP_Y, 0.166);
  const legFR = new THREE.Vector3(0.17, LEG_TOP_Y, 0.166);
  const legRL = new THREE.Vector3(-0.156, LEG_TOP_Y, -0.156);
  const legRR = new THREE.Vector3(0.156, LEG_TOP_Y, -0.156);

  const legSpecs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [legFL, new THREE.Vector3(-0.218, 0.0, 0.232)],
    [legFR, new THREE.Vector3(0.218, 0.0, 0.232)],
    [legRL, new THREE.Vector3(-0.208, 0.0, -0.232)],
    [legRR, new THREE.Vector3(0.208, 0.0, -0.232)],
  ];
  for (const [top, bottom] of legSpecs) {
    parts.push(buildSculptedLegGeometry(top, bottom));
  }

  // 2. 4 curved arched under-seat apron bridges joining the 4 leg shoulders
  const shoulderFL: [number, number] = [-0.171, 0.167];
  const shoulderFR: [number, number] = [0.171, 0.167];
  const shoulderRL: [number, number] = [-0.158, -0.158];
  const shoulderRR: [number, number] = [0.158, -0.158];

  parts.push(
    buildArchedApronBridgeGeometry(shoulderFL, [0.0, 0.192], shoulderFR, 12), // Front
    buildArchedApronBridgeGeometry(shoulderFR, [0.184, 0.015], shoulderRR, 12), // Right
    buildArchedApronBridgeGeometry(shoulderRR, [0.0, -0.166], shoulderRL, 12), // Rear
    buildArchedApronBridgeGeometry(shoulderRL, [-0.184, 0.015], shoulderFL, 12), // Left
  );

  // 3. Recessed under-seat structural cross-bars (tucked cleanly under cushion)
  for (const barZ of [-0.065, 0.085]) {
    const bar = new THREE.CylinderGeometry(0.006, 0.006, 0.34, 6);
    bar.rotateZ(Math.PI * 0.5);
    bar.translate(0, 0.416, barZ);
    parts.push(bar);
  }

  // 4. Tiny recessed internal spine lug tying rear bridge into backrest bottom interior
  const internalLug = new THREE.CylinderGeometry(0.007, 0.007, 0.026, 6);
  internalLug.rotateX(-0.22);
  internalLug.translate(0, 0.429, -0.170);
  parts.push(internalLug);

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
    color: 0x0b0c12,
    roughness: 0.88,
    metalness: 0.02,
    sheen: 0.72,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color(0x1f2538),
    normalMap: velvetNormalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: velvetRoughnessMap,
  });

  const goldFrameMaterial = new THREE.MeshStandardMaterial({
    color: 0xd4aa5e,
    metalness: 0.88,
    roughness: 0.23,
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
