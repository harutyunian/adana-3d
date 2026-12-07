import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BLACK_CHANDELIER_POSITIONS,
  CHANDELIER_DRUMS,
  HALL_DIMS,
} from '../config/hallSpec';
import type { CeilingLightsResult, LightingMood } from '../types/assets';
import { createFringeAlphaTexture } from '../utils/textures';

interface DisposableStore {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
  renderTargets: THREE.WebGLRenderTarget[];
}

interface MoodLightPreset {
  exposure: number;
  envIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  dirColor: number;
  dirIntensity: number;
  drumPointColor: number;
  drumPointIntensity: number;
  stagePointColor: number;
  stagePointIntensity: number;
  entrancePointColor: number;
  entrancePointIntensity: number;
  drumFringeEmissive: number;
  drumFringeEmissiveIntensity: number;
  drumDiffuserEmissiveIntensity: number;
  candleEmissive: number;
  candleEmissiveIntensity: number;
  ribbonEmissiveIntensity: number;
  veilEmissiveIntensity: number;
}

const MOOD_PRESETS: Record<LightingMood, MoodLightPreset> = {
  reception: {
    exposure: 1.08,
    envIntensity: 0.72,
    hemiSky: 0xfff4e6,
    hemiGround: 0x262220,
    hemiIntensity: 0.85,
    dirColor: 0xfff7ed,
    dirIntensity: 2.2,
    drumPointColor: 0xfff3de,
    drumPointIntensity: 28,
    stagePointColor: 0xffebd0,
    stagePointIntensity: 20,
    entrancePointColor: 0xfff2dc,
    entrancePointIntensity: 22,
    drumFringeEmissive: 0xfff3de,
    drumFringeEmissiveIntensity: 0.48,
    drumDiffuserEmissiveIntensity: 1.35,
    candleEmissive: 0xfff6e5,
    candleEmissiveIntensity: 1.90,
    ribbonEmissiveIntensity: 0.09,
    veilEmissiveIntensity: 0.24,
  },
  banquet: {
    exposure: 0.96,
    envIntensity: 0.56,
    hemiSky: 0xffe4c0,
    hemiGround: 0x1d1612,
    hemiIntensity: 0.62,
    dirColor: 0xffdea8,
    dirIntensity: 1.45,
    drumPointColor: 0xffd99e,
    drumPointIntensity: 26,
    stagePointColor: 0xffc87d,
    stagePointIntensity: 22,
    entrancePointColor: 0xffd79b,
    entrancePointIntensity: 18,
    drumFringeEmissive: 0xffe4b8,
    drumFringeEmissiveIntensity: 0.68,
    drumDiffuserEmissiveIntensity: 1.70,
    candleEmissive: 0xffe3a8,
    candleEmissiveIntensity: 2.45,
    ribbonEmissiveIntensity: 0.06,
    veilEmissiveIntensity: 0.20,
  },
  concert: {
    exposure: 0.92,
    envIntensity: 0.34,
    hemiSky: 0xc8d6ff,
    hemiGround: 0x101118,
    hemiIntensity: 0.38,
    dirColor: 0xdce6ff,
    dirIntensity: 0.78,
    drumPointColor: 0xffdfb8,
    drumPointIntensity: 13,
    stagePointColor: 0x99b8ff,
    stagePointIntensity: 32,
    entrancePointColor: 0xffc994,
    entrancePointIntensity: 10,
    drumFringeEmissive: 0xffecd2,
    drumFringeEmissiveIntensity: 0.40,
    drumDiffuserEmissiveIntensity: 1.15,
    candleEmissive: 0xfff0cc,
    candleEmissiveIntensity: 2.20,
    ribbonEmissiveIntensity: 0.04,
    veilEmissiveIntensity: 0.14,
  },
};

/**
 * Normalizes a list of geometries (non-indexed, normals, uvs) and merges them cleanly.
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

function placeGeom(
  geom: THREE.BufferGeometry,
  pos: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
): THREE.BufferGeometry {
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  mat.compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    quat,
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  );
  geom.applyMatrix4(mat);
  return geom;
}

/**
 * Builds the exposed matte-black industrial ceiling deck (Y = 10.20 m) and dark steel roof trusses (Y = 9.65 .. 10.15 m).
 */
function buildCeilingDeckAndTrusses(
  ceilingGroup: THREE.Group,
  store: DisposableStore,
): void {
  const centerZ = (HALL_DIMS.stageBackZ + HALL_DIMS.rearWallZ) * 0.5; // -0.75 m

  // 1. Matte-black industrial ceiling slab (underside at Y = 10.21 m to avoid z-fighting with stage soffit at 10.20 m)
  const deckGeom = new THREE.BoxGeometry(HALL_DIMS.width, 0.06, HALL_DIMS.totalDepth);
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0x0d0e12,
    roughness: 0.92,
    metalness: 0.08,
  });
  const deckMesh = new THREE.Mesh(deckGeom, deckMat);
  deckMesh.name = 'industrial-ceiling-deck';
  deckMesh.position.set(0, HALL_DIMS.ceilingY + 0.04, centerZ);
  deckMesh.receiveShadow = false;
  ceilingGroup.add(deckMesh);
  store.geometries.push(deckGeom);
  store.materials.push(deckMat);

  // 2. Instanced dark steel Warren roof trusses spanning across X every 4.0 m (Y = 9.65 .. 10.15 m)
  const spanX = HALL_DIMS.width - 0.20; // 28.20 m
  const halfSpan = spanX * 0.5;
  const trussHeight = 0.50; // centered at Y = 9.90 -> spans 9.65 .. 10.15
  const topY = trussHeight * 0.5 - 0.025;
  const botY = -trussHeight * 0.5 + 0.025;
  const chordSize = 0.065;

  const trussParts: THREE.BufferGeometry[] = [];
  // Top and bottom chords along X
  trussParts.push(placeGeom(new THREE.BoxGeometry(spanX, chordSize, 0.16), [0, topY, 0]));
  trussParts.push(placeGeom(new THREE.BoxGeometry(spanX, chordSize, 0.16), [0, botY, 0]));

  // Vertical posts and Warren diagonals across 16 bays
  const bays = 16;
  const bayWidth = spanX / bays;
  const webH = topY - botY;
  const diagLen = Math.hypot(bayWidth, webH);
  const diagAngle = Math.atan2(webH, bayWidth);

  for (let i = 0; i <= bays; i++) {
    const x = -halfSpan + i * bayWidth;
    trussParts.push(placeGeom(new THREE.BoxGeometry(0.045, webH, 0.08), [x, 0, 0]));

    if (i < bays) {
      const midX = x + bayWidth * 0.5;
      const sign = i % 2 === 0 ? 1 : -1;
      trussParts.push(
        placeGeom(
          new THREE.BoxGeometry(diagLen, 0.038, 0.06),
          [midX, 0, 0],
          [0, 0, sign * diagAngle],
        ),
      );
    }
  }

  const trussGeom = mergeNormalized(trussParts);
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x16181f,
    roughness: 0.58,
    metalness: 0.65,
  });

  const trussZPositions: number[] = [];
  for (let z = -22.5; z <= 22.0; z += 4.0) {
    trussZPositions.push(z);
  }

  const trussInstances = new THREE.InstancedMesh(trussGeom, steelMat, trussZPositions.length);
  trussInstances.name = 'ceiling-steel-trusses';
  const dummy = new THREE.Object3D();
  trussZPositions.forEach((z, idx) => {
    dummy.position.set(0, 9.90, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    trussInstances.setMatrixAt(idx, dummy.matrix);
  });
  trussInstances.instanceMatrix.needsUpdate = true;
  trussInstances.computeBoundingSphere();
  ceilingGroup.add(trussInstances);

  // 3. Longitudinal steel purlin beams tying trusses together along Z
  const purlinParts: THREE.BufferGeometry[] = [];
  for (const px of [-10.0, -3.6, 3.6, 10.0]) {
    purlinParts.push(
      placeGeom(new THREE.BoxGeometry(0.10, 0.12, HALL_DIMS.totalDepth - 0.6), [px, 10.14, centerZ]),
    );
  }
  const purlinGeom = mergeNormalized(purlinParts);
  const purlinMesh = new THREE.Mesh(purlinGeom, steelMat);
  purlinMesh.name = 'ceiling-steel-purlins';
  ceilingGroup.add(purlinMesh);

  store.geometries.push(trussGeom, purlinGeom);
  store.materials.push(steelMat);
}

/**
 * Sweeps a rectangular ribbon cross-section (width × thickness) along a 3D curve with outward normals and UVs.
 */
function buildSweptRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  segments: number,
  width: number,
  thickness: number,
): THREE.BufferGeometry {
  const halfW = width * 0.5;
  const halfH = thickness * 0.5;
  const up = new THREE.Vector3(0, 1, 0);

  const pts = curve.getSpacedPoints(segments);
  const totalLen = curve.getLength();

  const positions: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    ua: [number, number],
    ub: [number, number],
    uc: [number, number],
  ) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };

  const pushQuad = (
    v00: THREE.Vector3,
    v10: THREE.Vector3,
    v11: THREE.Vector3,
    v01: THREE.Vector3,
    u0: number,
    u1: number,
  ) => {
    pushTri(v00, v10, v11, [u0, 0], [u1, 0], [u1, 1]);
    pushTri(v00, v11, v01, [u0, 0], [u1, 1], [u0, 1]);
  };

  const stations: Array<{
    tl: THREE.Vector3;
    tr: THREE.Vector3;
    br: THREE.Vector3;
    bl: THREE.Vector3;
    u: number;
  }> = [];

  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const binormal = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const p = pts[i];
    if (i === 0) {
      tangent.subVectors(pts[1], pts[0]);
    } else if (i === segments) {
      tangent.subVectors(pts[segments], pts[segments - 1]);
    } else {
      tangent.subVectors(pts[i + 1], pts[i - 1]);
    }
    tangent.normalize();

    // S = T x UP, B = S x T -> (T, B, S) right-handed: T x B = S, S x T = B
    side.crossVectors(tangent, up);
    if (side.lengthSq() < 1e-6) {
      side.set(1, 0, 0);
    } else {
      side.normalize();
    }
    binormal.crossVectors(side, tangent).normalize();

    const sOff = side.clone().multiplyScalar(halfW);
    const bOff = binormal.clone().multiplyScalar(halfH);

    stations.push({
      tl: p.clone().sub(sOff).add(bOff),
      tr: p.clone().add(sOff).add(bOff),
      br: p.clone().add(sOff).sub(bOff),
      bl: p.clone().sub(sOff).sub(bOff),
      u: (i / segments) * (totalLen / 4.0),
    });
  }

  for (let i = 0; i < segments; i++) {
    const a = stations[i];
    const b = stations[i + 1];

    // Top face (+B)
    pushQuad(a.tl, a.tr, b.tr, b.tl, a.u, b.u);
    // Bottom face (-B)
    pushQuad(a.br, a.bl, b.bl, b.br, a.u, b.u);
    // Right face (+S)
    pushQuad(a.tr, a.br, b.br, b.tr, a.u, b.u);
    // Left face (-S)
    pushQuad(a.bl, a.tl, b.tl, b.bl, a.u, b.u);
  }

  // Start & end caps
  const start = stations[0];
  pushQuad(start.tl, start.bl, start.br, start.tr, 0, 1);
  const end = stations[segments];
  pushQuad(end.tr, end.br, end.bl, end.tl, 0, 1);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the 11 sweeping white wavy architectural ceiling ribbons (Y = 8.45 .. 9.20 m)
 * creating the signature Adana contrast against the black ceiling.
 */
function buildWavyCeilingRibbons(
  ceilingGroup: THREE.Group,
  store: DisposableStore,
): THREE.MeshStandardMaterial {
  interface RibbonConfig {
    startX: number;
    endX: number;
    startZ: number;
    endZ: number;
    ampX: number;
    freq: number;
    phase: number;
    baseY: number;
    ampY: number;
  }

  const configs: RibbonConfig[] = [
    // 9 longitudinal/diagonal sweeping S-curves across the hall
    { startX: -12.8, endX: -8.6, startZ: -24.5, endZ: 24.0, ampX: 2.2, freq: 1.75, phase: 0.2, baseY: 8.88, ampY: 0.22 },
    { startX: -9.8, endX: -11.4, startZ: -24.5, endZ: 24.0, ampX: 2.6, freq: 1.90, phase: 1.5, baseY: 8.62, ampY: 0.18 },
    { startX: -6.4, endX: -3.2, startZ: -24.5, endZ: 24.0, ampX: 2.8, freq: 1.65, phase: 2.6, baseY: 8.96, ampY: 0.20 },
    { startX: -3.2, endX: -6.2, startZ: -24.5, endZ: 24.0, ampX: 2.5, freq: 2.05, phase: 0.9, baseY: 8.58, ampY: 0.16 },
    { startX: -0.4, endX: 2.4, startZ: -24.5, endZ: 24.0, ampX: 3.1, freq: 1.70, phase: 3.4, baseY: 8.98, ampY: 0.18 },
    { startX: 3.0, endX: -0.6, startZ: -24.5, endZ: 24.0, ampX: 2.7, freq: 1.95, phase: 5.0, baseY: 8.64, ampY: 0.18 },
    { startX: 6.2, endX: 9.2, startZ: -24.5, endZ: 24.0, ampX: 2.6, freq: 1.75, phase: 2.1, baseY: 8.92, ampY: 0.20 },
    { startX: 9.6, endX: 6.4, startZ: -24.5, endZ: 24.0, ampX: 2.4, freq: 2.00, phase: 4.1, baseY: 8.56, ampY: 0.16 },
    { startX: 12.6, endX: 10.4, startZ: -24.5, endZ: 24.0, ampX: 2.1, freq: 1.80, phase: 0.7, baseY: 8.86, ampY: 0.22 },
    // 2 broad diagonal cross-ribbons weaving across the central nave
    { startX: -12.6, endX: 12.2, startZ: -16.0, endZ: 19.0, ampX: 2.9, freq: 1.45, phase: 1.1, baseY: 8.76, ampY: 0.24 },
    { startX: 12.4, endX: -12.0, startZ: -19.5, endZ: 15.5, ampX: 2.9, freq: 1.50, phase: 3.9, baseY: 9.04, ampY: 0.14 },
  ];

  const ribbonGeoms: THREE.BufferGeometry[] = [];
  const halfHallW = HALL_DIMS.halfWidth - 0.55;

  for (const cfg of configs) {
    const ctrlPts: THREE.Vector3[] = [];
    const ctrlCount = 16;
    for (let i = 0; i <= ctrlCount; i++) {
      const t = i / ctrlCount;
      const baseX = THREE.MathUtils.lerp(cfg.startX, cfg.endX, t);
      const waveX = Math.sin(t * Math.PI * 2 * cfg.freq + cfg.phase) * cfg.ampX;
      const x = THREE.MathUtils.clamp(baseX + waveX, -halfHallW, halfHallW);
      const z = THREE.MathUtils.lerp(cfg.startZ, cfg.endZ, t);
      const y = THREE.MathUtils.clamp(
        cfg.baseY + Math.cos(t * Math.PI * 2 * cfg.freq + cfg.phase * 0.7) * cfg.ampY,
        8.45,
        9.20,
      );
      ctrlPts.push(new THREE.Vector3(x, y, z));
    }
    const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'catmullrom', 0.5);
    ribbonGeoms.push(buildSweptRibbonGeometry(curve, 76, 0.65, 0.22));
  }

  const mergedRibbons = mergeNormalized(ribbonGeoms);
  const ribbonMat = new THREE.MeshStandardMaterial({
    color: 0xf0eee9,
    roughness: 0.45,
    metalness: 0.05,
    emissive: new THREE.Color(0xfff8ee),
    emissiveIntensity: 0.08,
  });

  const ribbonMesh = new THREE.Mesh(mergedRibbons, ribbonMat);
  ribbonMesh.name = 'ceiling-white-wavy-ribbons';
  ceilingGroup.add(ribbonMesh);

  store.geometries.push(mergedRibbons);
  store.materials.push(ribbonMat);
  return ribbonMat;
}

/**
 * Builds ~14 undulating sheer white fringe veil curtains («Световой дождь», Y = 6.30 .. 9.40 m)
 * with scalloped wave bottom profiles.
 */
function buildSheerFringeVeils(
  ceilingGroup: THREE.Group,
  fringeAlphaTex: THREE.Texture,
  store: DisposableStore,
): THREE.MeshStandardMaterial {
  interface VeilConfig {
    xStart: number;
    xEnd: number;
    zStart: number;
    zEnd: number;
    ampX: number;
    curveFreq: number;
    phase: number;
    scallops: number;
    scallopPhase: number;
  }

  const veils: VeilConfig[] = [
    // Left nave framing veils (4)
    { xStart: -5.4, xEnd: -6.1, zStart: -20.5, zEnd: -10.5, ampX: 0.75, curveFreq: 1.2, phase: 0.3, scallops: 3.0, scallopPhase: 0.0 },
    { xStart: -5.8, xEnd: -5.3, zStart: -10.0, zEnd: 0.5, ampX: 0.80, curveFreq: 1.3, phase: 1.6, scallops: 3.5, scallopPhase: 0.8 },
    { xStart: -5.4, xEnd: -6.0, zStart: 1.0, zEnd: 11.5, ampX: 0.75, curveFreq: 1.1, phase: 2.9, scallops: 3.0, scallopPhase: 1.5 },
    { xStart: -5.9, xEnd: -5.2, zStart: 12.0, zEnd: 21.5, ampX: 0.65, curveFreq: 1.2, phase: 4.1, scallops: 2.5, scallopPhase: 2.2 },

    // Right nave framing veils (4)
    { xStart: 5.4, xEnd: 6.1, zStart: -20.5, zEnd: -10.5, ampX: -0.75, curveFreq: 1.2, phase: 0.3, scallops: 3.0, scallopPhase: 0.4 },
    { xStart: 5.8, xEnd: 5.3, zStart: -10.0, zEnd: 0.5, ampX: -0.80, curveFreq: 1.3, phase: 1.6, scallops: 3.5, scallopPhase: 1.2 },
    { xStart: 5.4, xEnd: 6.0, zStart: 1.0, zEnd: 11.5, ampX: -0.75, curveFreq: 1.1, phase: 2.9, scallops: 3.0, scallopPhase: 1.9 },
    { xStart: 5.9, xEnd: 5.2, zStart: 12.0, zEnd: 21.5, ampX: -0.65, curveFreq: 1.2, phase: 4.1, scallops: 2.5, scallopPhase: 2.6 },

    // Outer left seating wing veils (3)
    { xStart: -9.4, xEnd: -10.4, zStart: -19.0, zEnd: -6.0, ampX: 0.90, curveFreq: 1.4, phase: 0.9, scallops: 3.5, scallopPhase: 0.5 },
    { xStart: -10.0, xEnd: -9.1, zStart: -4.5, zEnd: 8.5, ampX: 0.85, curveFreq: 1.3, phase: 2.2, scallops: 3.5, scallopPhase: 1.7 },
    { xStart: -9.3, xEnd: -10.2, zStart: 9.5, zEnd: 21.0, ampX: 0.75, curveFreq: 1.2, phase: 3.5, scallops: 3.0, scallopPhase: 2.8 },

    // Outer right seating wing veils (3)
    { xStart: 9.4, xEnd: 10.4, zStart: -19.0, zEnd: -6.0, ampX: -0.90, curveFreq: 1.4, phase: 0.9, scallops: 3.5, scallopPhase: 1.1 },
    { xStart: 10.0, xEnd: 9.1, zStart: -4.5, zEnd: 8.5, ampX: -0.85, curveFreq: 1.3, phase: 2.2, scallops: 3.5, scallopPhase: 2.1 },
    { xStart: 9.3, xEnd: 10.2, zStart: 9.5, zEnd: 21.0, ampX: -0.75, curveFreq: 1.2, phase: 3.5, scallops: 3.0, scallopPhase: 0.2 },
  ];

  const veilGeoms: THREE.BufferGeometry[] = [];
  const segs = 20;

  for (const cfg of veils) {
    const positions: number[] = [];
    const uvs: number[] = [];
    const topPts: THREE.Vector3[] = [];
    const botPts: THREE.Vector3[] = [];

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x =
        THREE.MathUtils.lerp(cfg.xStart, cfg.xEnd, t) +
        Math.sin(t * Math.PI * 2 * cfg.curveFreq + cfg.phase) * cfg.ampX;
      const z = THREE.MathUtils.lerp(cfg.zStart, cfg.zEnd, t);
      const topY = HALL_DIMS.fringeTopY; // 9.40 m
      // Scalloped bottom wave strictly within Y = 6.30 .. 7.80 m
      const botY = 7.05 + 0.72 * Math.sin(t * Math.PI * cfg.scallops + cfg.scallopPhase);
      topPts.push(new THREE.Vector3(x, topY, z));
      botPts.push(new THREE.Vector3(x, botY, z));
    }

    let accumLen = 0;
    const uCoords: number[] = [0];
    for (let i = 1; i <= segs; i++) {
      accumLen += topPts[i].distanceTo(topPts[i - 1]);
      uCoords.push(accumLen / 3.2);
    }

    for (let i = 0; i < segs; i++) {
      const t0 = topPts[i];
      const t1 = topPts[i + 1];
      const b0 = botPts[i];
      const b1 = botPts[i + 1];
      const u0 = uCoords[i];
      const u1 = uCoords[i + 1];

      // Note: v = 1 at top (header band of fringeAlphaTex), v = 0 at bottom (feathered strand tips)
      positions.push(
        b0.x, b0.y, b0.z,
        b1.x, b1.y, b1.z,
        t1.x, t1.y, t1.z,
        b0.x, b0.y, b0.z,
        t1.x, t1.y, t1.z,
        t0.x, t0.y, t0.z,
      );
      uvs.push(
        u0, 0,
        u1, 0,
        u1, 1,
        u0, 0,
        u1, 1,
        u0, 1,
      );
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.computeVertexNormals();
    veilGeoms.push(g);
  }

  const mergedVeils = mergeNormalized(veilGeoms);
  const veilMat = new THREE.MeshStandardMaterial({
    color: 0xfbf9f4,
    alphaMap: fringeAlphaTex,
    transparent: true,
    alphaTest: 0.05,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0xfff5e6),
    emissiveIntensity: 0.22,
    roughness: 0.78,
    metalness: 0.0,
  });

  const veilMesh = new THREE.Mesh(mergedVeils, veilMat);
  veilMesh.name = 'ceiling-sheer-fringe-veils';
  veilMesh.renderOrder = 2;
  ceilingGroup.add(veilMesh);

  store.geometries.push(mergedVeils);
  store.materials.push(veilMat);
  return veilMat;
}

/**
 * Scales U coordinate of an open cylinder so fringe strands tile crisply around its circumference.
 */
function makeFringeSkirtCylinder(
  radius: number,
  height: number,
  centerX: number,
  centerY: number,
  centerZ: number,
): THREE.BufferGeometry {
  const geom = new THREE.CylinderGeometry(radius, radius, height, 56, 1, true);
  const uv = geom.getAttribute('uv');
  const repeatU = Math.max(4, Math.round((2 * Math.PI * radius) / 2.2));
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, uv.getX(i) * repeatU);
  }
  uv.needsUpdate = true;
  return placeGeom(geom, [centerX, centerY, centerZ]);
}

/**
 * Builds the 3 giant circular drum fringe chandeliers along X = 0 (Z = +3.50, -4.50, -12.50 m).
 */
function buildDrumChandeliers(
  ceilingGroup: THREE.Group,
  fringeAlphaTex: THREE.Texture,
  store: DisposableStore,
): {
  fringeMat: THREE.MeshStandardMaterial;
  diffuserMat: THREE.MeshStandardMaterial;
} {
  const skirtGeoms: THREE.BufferGeometry[] = [];
  const diffuserGeoms: THREE.BufferGeometry[] = [];
  const frameGeoms: THREE.BufferGeometry[] = [];

  for (const drum of CHANDELIER_DRUMS) {
    const outerRadius = drum.diameter * 0.5;
    // Outer fringe skirt: height 1.45 m, hanging Y = 5.65 .. 7.10 m
    skirtGeoms.push(makeFringeSkirtCylinder(outerRadius, 1.45, drum.x, 6.375, drum.z));

    // Inner tier 2 fringe skirt: 0.78× radius, hanging Y = 5.35 .. 6.80 m
    const innerRadius = outerRadius * 0.78;
    skirtGeoms.push(makeFringeSkirtCylinder(innerRadius, 1.45, drum.x, 6.075, drum.z));

    // Inner tier 3 core fringe skirt (matching tiers: 3 in photo): 0.54× radius, hanging Y = 5.18 .. 6.45 m
    const coreRadius = outerRadius * 0.54;
    skirtGeoms.push(makeFringeSkirtCylinder(coreRadius, 1.27, drum.x, 5.815, drum.z));

    // Warm glowing ceiling diffuser discs inside (downward + upward bounce)
    const upperDiffuser = new THREE.CylinderGeometry(outerRadius * 0.96, outerRadius * 0.96, 0.04, 48);
    diffuserGeoms.push(placeGeom(upperDiffuser, [drum.x, 7.06, drum.z]));

    const lowerDiffuser = new THREE.CylinderGeometry(innerRadius * 0.94, innerRadius * 0.94, 0.035, 40);
    diffuserGeoms.push(placeGeom(lowerDiffuser, [drum.x, 6.76, drum.z]));

    const coreDiffuser = new THREE.CylinderGeometry(coreRadius * 0.92, coreRadius * 0.92, 0.03, 32);
    diffuserGeoms.push(placeGeom(coreDiffuser, [drum.x, 6.42, drum.z]));

    // Top support rim rings & 6 slender suspension rods to Y = 10.15 m
    for (const [ringR, ringY] of [
      [outerRadius, 7.10],
      [innerRadius, 6.80],
      [coreRadius, 6.45],
    ] as const) {
      const hoop = new THREE.TorusGeometry(ringR, 0.028, 8, 48);
      frameGeoms.push(placeGeom(hoop, [drum.x, ringY, drum.z], [Math.PI / 2, 0, 0]));
    }

    const rodBottomY = 7.10;
    const rodTopY = HALL_DIMS.ceilingY - 0.02;
    const rodLen = rodTopY - rodBottomY;
    const rodMidY = (rodBottomY + rodTopY) * 0.5;
    const rodRadius = outerRadius * 0.88;

    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const rx = drum.x + Math.cos(ang) * rodRadius;
      const rz = drum.z + Math.sin(ang) * rodRadius;
      const rod = new THREE.CylinderGeometry(0.014, 0.014, rodLen, 6);
      frameGeoms.push(placeGeom(rod, [rx, rodMidY, rz]));
    }
  }

  const fringeMat = new THREE.MeshStandardMaterial({
    color: 0xfcfaf6,
    alphaMap: fringeAlphaTex,
    transparent: true,
    alphaTest: 0.04,
    opacity: 0.88,
    depthWrite: false,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0xfff3de),
    emissiveIntensity: 0.48,
    roughness: 0.68,
    metalness: 0.02,
  });

  const diffuserMat = new THREE.MeshStandardMaterial({
    color: 0xfff8ec,
    emissive: new THREE.Color(0xfff3de),
    emissiveIntensity: 1.35,
    roughness: 0.35,
    metalness: 0.05,
  });

  const frameMat = new THREE.MeshStandardMaterial({
    color: 0xd8d3ca,
    roughness: 0.35,
    metalness: 0.65,
  });

  const mergedSkirts = mergeNormalized(skirtGeoms);
  const skirtMesh = new THREE.Mesh(mergedSkirts, fringeMat);
  skirtMesh.name = 'drum-chandeliers-fringe';
  skirtMesh.renderOrder = 3;
  ceilingGroup.add(skirtMesh);

  const mergedDiffusers = mergeNormalized(diffuserGeoms);
  const diffuserMesh = new THREE.Mesh(mergedDiffusers, diffuserMat);
  diffuserMesh.name = 'drum-chandeliers-diffusers';
  ceilingGroup.add(diffuserMesh);

  const mergedFrames = mergeNormalized(frameGeoms);
  const frameMesh = new THREE.Mesh(mergedFrames, frameMat);
  frameMesh.name = 'drum-chandeliers-frames-rods';
  ceilingGroup.add(frameMesh);

  store.geometries.push(mergedSkirts, mergedDiffusers, mergedFrames);
  store.materials.push(fringeMat, diffuserMat, frameMat);

  return { fringeMat, diffuserMat };
}

/**
 * Builds the 36 classic black forged-metal candle chandeliers (InstancedMesh: metal frame + LED candle bulbs).
 */
function buildBlackCandleChandeliers(
  ceilingGroup: THREE.Group,
  store: DisposableStore,
): THREE.MeshStandardMaterial {
  const metalParts: THREE.BufferGeometry[] = [];
  const candleParts: THREE.BufferGeometry[] = [];

  // Central baluster stem & finials
  metalParts.push(placeGeom(new THREE.SphereGeometry(0.055, 10, 8), [0, -0.52, 0]));
  metalParts.push(placeGeom(new THREE.ConeGeometry(0.05, 0.14, 10), [0, -0.43, 0], [Math.PI, 0, 0]));
  metalParts.push(placeGeom(new THREE.CylinderGeometry(0.085, 0.06, 0.12, 12), [0, -0.26, 0]));
  metalParts.push(placeGeom(new THREE.CylinderGeometry(0.028, 0.042, 0.34, 10), [0, -0.05, 0]));
  metalParts.push(placeGeom(new THREE.SphereGeometry(0.052, 10, 8), [0, 0.14, 0]));
  metalParts.push(placeGeom(new THREE.CylinderGeometry(0.022, 0.028, 0.22, 10), [0, 0.28, 0]));
  metalParts.push(placeGeom(new THREE.TorusGeometry(0.11, 0.015, 6, 16), [0, -0.24, 0], [Math.PI / 2, 0, 0]));
  metalParts.push(placeGeom(new THREE.TorusGeometry(0.065, 0.012, 6, 14), [0, 0.22, 0], [Math.PI / 2, 0, 0]));

  // Suspension chain / rod up to ceiling Y = 10.20 m (local +4.10 m handles y = 6.15 .. 6.25 m)
  const chainLen = 3.74;
  metalParts.push(
    placeGeom(new THREE.CylinderGeometry(0.010, 0.010, chainLen, 6), [0, 0.38 + chainLen * 0.5, 0]),
  );
  // Decorative chain link beads near bottom of chain
  for (let l = 0; l < 6; l++) {
    metalParts.push(
      placeGeom(new THREE.SphereGeometry(0.018, 6, 6), [0, 0.42 + l * 0.075, 0], [0, 0, 0], [1, 1.4, 1]),
    );
  }

  // 8 curved S-arms + upper inner scrolls + bobeches + frosted LED candles
  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.08, -0.25, 0),
    new THREE.Vector3(0.26, -0.37, 0),
    new THREE.Vector3(0.49, -0.24, 0),
    new THREE.Vector3(0.65, -0.02, 0),
  ]);
  const upperScrollCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.05, 0.20, 0),
    new THREE.Vector3(0.24, 0.08, 0),
    new THREE.Vector3(0.43, -0.18, 0),
  ]);

  for (let i = 0; i < 8; i++) {
    const yaw = (i / 8) * Math.PI * 2;
    const armTube = new THREE.TubeGeometry(armCurve, 12, 0.013, 6, false);
    metalParts.push(placeGeom(armTube, [0, 0, 0], [0, yaw, 0]));

    const scrollTube = new THREE.TubeGeometry(upperScrollCurve, 8, 0.009, 5, false);
    metalParts.push(placeGeom(scrollTube, [0, 0, 0], [0, yaw, 0]));

    const tipX = Math.cos(-yaw) * 0.65;
    const tipZ = Math.sin(-yaw) * 0.65;

    // Bobeche saucer & candle cup
    metalParts.push(
      placeGeom(new THREE.CylinderGeometry(0.056, 0.032, 0.024, 10), [tipX, -0.012, tipZ]),
    );
    metalParts.push(
      placeGeom(new THREE.CylinderGeometry(0.022, 0.024, 0.032, 8), [tipX, 0.012, tipZ]),
    );

    // Frosted-white cylindrical LED candle bulb
    candleParts.push(
      placeGeom(new THREE.CylinderGeometry(0.016, 0.017, 0.16, 8), [tipX, 0.105, tipZ]),
    );
    candleParts.push(
      placeGeom(new THREE.SphereGeometry(0.017, 8, 6), [tipX, 0.205, tipZ], [0, 0, 0], [1, 1.75, 1]),
    );
  }

  const metalGeom = mergeNormalized(metalParts);
  const candleGeom = mergeNormalized(candleParts);

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x15171c,
    metalness: 0.70,
    roughness: 0.35,
  });

  const candleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xfff6e5),
    emissiveIntensity: 1.90,
    roughness: 0.32,
    metalness: 0.02,
  });

  const count = BLACK_CHANDELIER_POSITIONS.length;
  const frameInstanced = new THREE.InstancedMesh(metalGeom, metalMat, count);
  frameInstanced.name = 'black-candle-chandeliers-frame';

  const candleInstanced = new THREE.InstancedMesh(candleGeom, candleMat, count);
  candleInstanced.name = 'black-candle-chandeliers-bulbs';

  const dummy = new THREE.Object3D();
  BLACK_CHANDELIER_POSITIONS.forEach((spec, idx) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    // Slight deterministic yaw offset per chandelier for organic realism
    dummy.rotation.set(0, (idx % 4) * (Math.PI / 8), 0);
    dummy.scale.setScalar(spec.scale);
    dummy.updateMatrix();
    frameInstanced.setMatrixAt(idx, dummy.matrix);
    candleInstanced.setMatrixAt(idx, dummy.matrix);
  });

  frameInstanced.instanceMatrix.needsUpdate = true;
  candleInstanced.instanceMatrix.needsUpdate = true;
  frameInstanced.computeBoundingSphere();
  candleInstanced.computeBoundingSphere();

  ceilingGroup.add(frameInstanced);
  ceilingGroup.add(candleInstanced);

  store.geometries.push(metalGeom, candleGeom);
  store.materials.push(metalMat, candleMat);

  return candleMat;
}

/**
 * Builds the multi-layered Adana ceiling (black deck & trusses, 11 sweeping white wavy ribbons,
 * 14 sheer fringe veils, 3 giant drum fringe chandeliers, 36 black candle chandeliers),
 * PMREM RoomEnvironment IBL, frozen shadow-casting DirectionalLight, HemisphereLight,
 * 5 PointLights, and 3 lighting moods ('reception', 'banquet', 'concert').
 */
export function buildCeilingAndLights(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
): CeilingLightsResult {
  const store: DisposableStore = {
    geometries: [],
    materials: [],
    textures: [],
    renderTargets: [],
  };

  const group = new THREE.Group();
  group.name = 'adana-ceiling-and-lights';

  const ceilingGroup = new THREE.Group();
  ceilingGroup.name = 'adana-ceiling-assembly';
  group.add(ceilingGroup);

  // Shared linear alpha texture for fringe veils & giant drum chandeliers
  const fringeAlphaTex = createFringeAlphaTexture();
  store.textures.push(fringeAlphaTex);

  // 1. Ceiling architectural layers inside toggleable ceilingGroup
  buildCeilingDeckAndTrusses(ceilingGroup, store);
  const ribbonMat = buildWavyCeilingRibbons(ceilingGroup, store);
  const veilMat = buildSheerFringeVeils(ceilingGroup, fringeAlphaTex, store);
  const { fringeMat: drumFringeMat, diffuserMat: drumDiffuserMat } = buildDrumChandeliers(
    ceilingGroup,
    fringeAlphaTex,
    store,
  );
  const candleMat = buildBlackCandleChandeliers(ceilingGroup, store);

  // 2. Physically-based PMREM RoomEnvironment IBL
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  const envRT = pmremGenerator.fromScene(roomEnvironment, 0.04);
  roomEnvironment.dispose();
  pmremGenerator.dispose();

  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.72;
  store.renderTargets.push(envRT);

  // 3. Hemisphere fill + 1 shadow-casting DirectionalLight (frozen 2048×2048 shadow map)
  const hemiLight = new THREE.HemisphereLight(0xfff4e6, 0x262220, 0.85);
  hemiLight.name = 'hall-hemisphere-light';
  group.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
  dirLight.name = 'hall-key-directional-light';
  dirLight.position.set(10, 18, 12);
  dirLight.target.position.set(0, 0, -2);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  dirLight.shadow.camera.left = -28;
  dirLight.shadow.camera.right = 28;
  dirLight.shadow.camera.top = 28;
  dirLight.shadow.camera.bottom = -28;
  dirLight.shadow.camera.near = 1;
  dirLight.shadow.camera.far = 65;
  dirLight.shadow.bias = -0.0004;
  dirLight.shadow.normalBias = 0.03;
  group.add(dirLight);
  group.add(dirLight.target);

  // Freeze static shadow map for smooth 60fps performance
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const refreshShadows = () => {
    renderer.shadowMap.needsUpdate = true;
  };

  // 4. Five strategic non-shadow PointLights
  const drumPointLights: THREE.PointLight[] = CHANDELIER_DRUMS.map((drum) => {
    const pt = new THREE.PointLight(0xfff3de, 28, 26, 1.4);
    pt.name = `point-light-${drum.id}`;
    pt.position.set(drum.x, 5.15, drum.z);
    pt.castShadow = false;
    group.add(pt);
    return pt;
  });

  const stageWashLight = new THREE.PointLight(0xffebd0, 20, 24, 1.4);
  stageWashLight.name = 'point-light-stage-wash';
  stageWashLight.position.set(0, 6.50, -21.00);
  stageWashLight.castShadow = false;
  group.add(stageWashLight);

  const entranceFillLight = new THREE.PointLight(0xfff2dc, 22, 24, 1.4);
  entranceFillLight.name = 'point-light-entrance-fill';
  entranceFillLight.position.set(0, 5.50, 21.00);
  entranceFillLight.castShadow = false;
  group.add(entranceFillLight);

  scene.add(group);

  let activeMood: LightingMood = 'reception';
  let baseCandleIntensity = MOOD_PRESETS.reception.candleEmissiveIntensity;
  let baseDiffuserIntensity = MOOD_PRESETS.reception.drumDiffuserEmissiveIntensity;

  const setLightingMood = (mood: LightingMood) => {
    activeMood = mood;
    const p = MOOD_PRESETS[mood];

    renderer.toneMappingExposure = p.exposure;
    scene.environmentIntensity = p.envIntensity;

    hemiLight.color.setHex(p.hemiSky);
    hemiLight.groundColor.setHex(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity;

    dirLight.color.setHex(p.dirColor);
    dirLight.intensity = p.dirIntensity;

    for (const pt of drumPointLights) {
      pt.color.setHex(p.drumPointColor);
      pt.intensity = p.drumPointIntensity;
    }

    stageWashLight.color.setHex(p.stagePointColor);
    stageWashLight.intensity = p.stagePointIntensity;

    entranceFillLight.color.setHex(p.entrancePointColor);
    entranceFillLight.intensity = p.entrancePointIntensity;

    drumFringeMat.emissive.setHex(p.drumFringeEmissive);
    drumFringeMat.emissiveIntensity = p.drumFringeEmissiveIntensity;

    baseDiffuserIntensity = p.drumDiffuserEmissiveIntensity;
    drumDiffuserMat.emissiveIntensity = baseDiffuserIntensity;

    candleMat.emissive.setHex(p.candleEmissive);
    baseCandleIntensity = p.candleEmissiveIntensity;
    candleMat.emissiveIntensity = baseCandleIntensity;

    ribbonMat.emissiveIntensity = p.ribbonEmissiveIntensity;
    veilMat.emissiveIntensity = p.veilEmissiveIntensity;
  };

  setLightingMood('reception');

  const setCeilingVisible = (visible: boolean) => {
    ceilingGroup.visible = visible;
  };

  const update = (elapsedTime: number, _delta: number) => {
    // Gentle candle warmth shimmer and subtle drum chandelier breathing
    const candlePulse =
      activeMood === 'concert'
        ? Math.sin(elapsedTime * 4.2) * 0.14
        : Math.sin(elapsedTime * 2.1) * 0.06 + Math.sin(elapsedTime * 5.3) * 0.03;
    candleMat.emissiveIntensity = baseCandleIntensity + candlePulse;

    const drumBreath = Math.sin(elapsedTime * 1.4) * 0.05;
    drumDiffuserMat.emissiveIntensity = baseDiffuserIntensity + drumBreath;
  };

  const dispose = () => {
    scene.remove(group);
    if (scene.environment === envRT.texture) {
      scene.environment = null;
    }
    dirLight.shadow.map?.dispose();
    for (const rt of store.renderTargets) {
      rt.dispose();
    }
    for (const tex of store.textures) {
      tex.dispose();
    }
    for (const mat of store.materials) {
      mat.dispose();
    }
    for (const geom of store.geometries) {
      geom.dispose();
    }
  };

  return {
    group,
    ceilingGroup,
    setCeilingVisible,
    setMood: setLightingMood,
    setLightingMood,
    refreshShadows,
    update,
    dispose,
  };
}
