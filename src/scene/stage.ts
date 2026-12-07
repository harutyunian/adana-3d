import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { HALL_DIMS, STAGE_CURVE_POINTS, getStageFrontZ } from '../config/hallSpec';
import type { LightingMood, StageBuildResult } from '../types/assets';
import { createCurtainTexture, createStageLedTexture } from '../utils/textures';

interface MovingHeadHandle {
  yokeGroup: THREE.Group;
  headGroup: THREE.Group;
  beamMesh: THREE.Mesh;
  lensMat: THREE.MeshStandardMaterial;
  beamMat: THREE.MeshBasicMaterial;
  index: number;
  baseTilt: number;
}

const MOOD_PRESETS: Record<
  LightingMood,
  {
    ledEmissive: number;
    coveEmissive: number;
    stepEmissive: number;
    beamOpacity: number;
    beamVisible: boolean;
    lensEmissive: number;
    sweepSpeed: number;
    sweepAmp: number;
  }
> = {
  reception: {
    ledEmissive: 0.72,
    coveEmissive: 1.15,
    stepEmissive: 0.85,
    beamOpacity: 0.0,
    beamVisible: false,
    lensEmissive: 0.25,
    sweepSpeed: 0.25,
    sweepAmp: 0.12,
  },
  banquet: {
    ledEmissive: 1.05,
    coveEmissive: 1.55,
    stepEmissive: 1.10,
    beamOpacity: 0.085,
    beamVisible: true,
    lensEmissive: 1.25,
    sweepSpeed: 0.45,
    sweepAmp: 0.24,
  },
  concert: {
    ledEmissive: 1.48,
    coveEmissive: 2.05,
    stepEmissive: 1.45,
    beamOpacity: 0.22,
    beamVisible: true,
    lensEmissive: 2.40,
    sweepSpeed: 1.35,
    sweepAmp: 0.44,
  },
};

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

function makeTransformed(
  geom: THREE.BufferGeometry,
  pos: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(scale[0], scale[1], scale[2]));
  geom.applyMatrix4(m);
  return geom;
}

/**
 * Soft vertical gradient texture for volumetric stage spotlight cones.
 */
function createVolumetricBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context for volumetric beam texture');
  }

  const vGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  vGrad.addColorStop(0.0, 'rgba(255, 240, 205, 0.95)');
  vGrad.addColorStop(0.18, 'rgba(255, 224, 165, 0.52)');
  vGrad.addColorStop(0.55, 'rgba(255, 210, 145, 0.16)');
  vGrad.addColorStop(0.88, 'rgba(255, 205, 135, 0.03)');
  vGrad.addColorStop(1.0, 'rgba(255, 200, 130, 0.0)');

  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Micro-perforated dark acoustic speaker grille texture.
 */
function createSpeakerGrilleTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context for speaker grille texture');
  }

  ctx.fillStyle = '#181a1f';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#08090b';
  const step = 8;
  for (let row = 0; row < size / step; row++) {
    const offset = (row % 2) * (step * 0.5);
    for (let col = 0; col < size / step + 1; col++) {
      ctx.beginPath();
      ctx.arc(col * step + offset, row * step + 2, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  return tex;
}

/**
 * Builds the 2D shape of the stage platform in (x, -z) coordinates so `rotateX(-PI/2)`
 * extrudes upward along +Y and places Z accurately in world coordinates.
 */
function createStagePlanShape(outset = 0): THREE.Shape {
  const shape = new THREE.Shape();
  const backZ = HALL_DIMS.stageBackZ - outset;
  const backHalfW = 7.10 + outset;
  const shoulderHalfW = 9.15 + outset;
  const shoulderZ = -24.85;
  const prosceniumWingZ = -23.00;
  const frontOuterX = HALL_DIMS.stageHalfWidth + outset;
  const frontEdgeZ = HALL_DIMS.stageFrontEdgeZ + outset * 0.5;

  // Start at back-left corner, go clockwise in (x, -z)
  shape.moveTo(-backHalfW, -backZ);
  shape.lineTo(backHalfW, -backZ);
  shape.lineTo(shoulderHalfW, -shoulderZ);
  shape.lineTo(shoulderHalfW, -prosceniumWingZ);
  shape.lineTo(frontOuterX, -frontEdgeZ);

  // Sweep curved front apron from right (+11.80) to left (-11.80)
  for (let i = STAGE_CURVE_POINTS.length - 1; i >= 0; i--) {
    const [cx, cz] = STAGE_CURVE_POINTS[i];
    const scaledX = cx * (frontOuterX / HALL_DIMS.stageHalfWidth);
    const scaledZ = cz + outset * 0.85;
    shape.lineTo(scaledX, -scaledZ);
  }

  shape.lineTo(-frontOuterX, -frontEdgeZ);
  shape.lineTo(-shoulderHalfW, -prosceniumWingZ);
  shape.lineTo(-shoulderHalfW, -shoulderZ);
  shape.closePath();

  return shape;
}

/**
 * Builds the curved stage deck, draped matte-black fascia, champagne LED front cove,
 * and left/right 6-step staircases.
 */
function buildStagePlatformAndStairs(
  group: THREE.Group,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; textures: THREE.Texture[] },
): {
  coveMat: THREE.MeshStandardMaterial;
  stepLedMat: THREE.MeshStandardMaterial;
} {
  const deckHeight = HALL_DIMS.stageHeight; // 1.05 m

  // 1. Dark satin-gloss top slab (Y = 0.99 .. 1.05 m) with 0.03 m lip overhang
  const topShape = createStagePlanShape(0.03);
  const topGeom = new THREE.ExtrudeGeometry(topShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 32,
  });
  topGeom.rotateX(-Math.PI / 2);
  // ExtrudeGeometry bevelThickness (0.008) adds +0.008 m on +Z (+Y after rotation)
  topGeom.translate(0, deckHeight - 0.06 - 0.008, 0);

  const deckMat = new THREE.MeshStandardMaterial({
    color: '#141519',
    roughness: 0.25,
    metalness: 0.14,
  });
  const topMesh = new THREE.Mesh(topGeom, deckMat);
  topMesh.name = 'stage-deck-top';
  topMesh.receiveShadow = true;
  topMesh.castShadow = true;
  group.add(topMesh);

  // 2. Matte-black stage core + pleated vertical stage fascia/skirt (Y = 0 .. 1.00 m)
  const coreShape = createStagePlanShape(-0.02);
  const coreGeom = new THREE.ExtrudeGeometry(coreShape, {
    depth: deckHeight - 0.05,
    bevelEnabled: false,
    curveSegments: 32,
  });
  coreGeom.rotateX(-Math.PI / 2);

  const curtainTex = createCurtainTexture();
  curtainTex.repeat.set(16, 1);
  const fasciaMat = new THREE.MeshStandardMaterial({
    color: '#18181c',
    map: curtainTex,
    roughness: 0.88,
    metalness: 0.04,
  });

  // Add subtle pleated vertical skirt ribbon along the curved front apron for crisp draped shadow lines
  const skirtGeoms: THREE.BufferGeometry[] = [coreGeom];
  const frontPts = STAGE_CURVE_POINTS;
  for (let i = 0; i < frontPts.length - 1; i++) {
    const [x1, z1] = frontPts[i];
    const [x2, z2] = frontPts[i + 1];
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const segLen = Math.hypot(dx, dz);
    const yaw = -Math.atan2(dz, dx);

    // 3 gentle vertical drape folds per curve segment
    for (let f = 0; f < 3; f++) {
      const t = (f + 0.5) / 3 - 0.5;
      const fx = mx + (dx * t) - (dz / segLen) * 0.012;
      const fz = mz + (dz * t) + (dx / segLen) * 0.012;
      const fold = new THREE.CylinderGeometry(0.042, 0.048, deckHeight - 0.06, 7);
      makeTransformed(fold, [fx, (deckHeight - 0.06) * 0.5, fz], [0, yaw, 0], [1, 1, 0.72]);
      skirtGeoms.push(fold);
    }
  }

  const fasciaGeom = mergeNormalized(skirtGeoms);
  const fasciaMesh = new THREE.Mesh(fasciaGeom, fasciaMat);
  fasciaMesh.name = 'stage-fascia-skirt';
  fasciaMesh.receiveShadow = true;
  fasciaMesh.castShadow = true;
  group.add(fasciaMesh);

  // 3. Recessed warm champagne LED cove strip just under the curved front lip (Y = 0.982 m)
  const coveCurvePts = STAGE_CURVE_POINTS.map(
    ([x, z]) => new THREE.Vector3(x * 0.998, deckHeight - 0.068, z + 0.014),
  );
  const covePath = new THREE.CatmullRomCurve3(coveCurvePts);
  const coveGeom = new THREE.TubeGeometry(covePath, 96, 0.016, 8, false);
  const coveMat = new THREE.MeshStandardMaterial({
    color: '#ffe8c2',
    emissive: new THREE.Color('#ffcf86'),
    emissiveIntensity: MOOD_PRESETS.banquet.coveEmissive,
    roughness: 0.25,
  });
  const coveMesh = new THREE.Mesh(coveGeom, coveMat);
  coveMesh.name = 'stage-front-led-cove';
  group.add(coveMesh);

  // 4. Left and right 6-step staircases (width 1.85 m, X = ±9.15 .. ±11.15 m, Z ≈ -23.95 m)
  const stairBodyGeoms: THREE.BufferGeometry[] = [];
  const stairLedGeoms: THREE.BufferGeometry[] = [];
  const stairRailGeoms: THREE.BufferGeometry[] = [];

  const stepCount = 6;
  const stairWidthZ = 1.85;
  const stairCenterZ = -23.95;
  const totalRunX = 2.00;
  const treadDepth = totalRunX / stepCount;
  const stepRise = deckHeight / stepCount;

  for (const side of [-1, 1] as const) {
    // Steps rise inward from outer floor X = side * 11.15 to stage shoulder X = side * 9.15
    for (let s = 0; s < stepCount; s++) {
      const stepHeight = (s + 1) * stepRise;
      const outerX = side * (11.15 - s * treadDepth);
      const centerX = outerX - side * (treadDepth * 0.5);

      const stepBox = new THREE.BoxGeometry(treadDepth + 0.01, stepHeight, stairWidthZ);
      makeTransformed(stepBox, [centerX, stepHeight * 0.5, stairCenterZ]);
      stairBodyGeoms.push(stepBox);

      // Subtle step nose overhang
      const noseBox = new THREE.BoxGeometry(treadDepth + 0.035, 0.028, stairWidthZ + 0.02);
      makeTransformed(noseBox, [centerX + side * 0.012, stepHeight - 0.014, stairCenterZ]);
      stairBodyGeoms.push(noseBox);

      // Warm LED step-edge accent strip along outer stair lip
      const ledStrip = new THREE.BoxGeometry(0.018, 0.016, stairWidthZ - 0.08);
      makeTransformed(ledStrip, [outerX + side * 0.008, stepHeight - 0.032, stairCenterZ]);
      stairLedGeoms.push(ledStrip);
    }

    // Matte-black steel handrails along north & south edges of each staircase
    for (const zOff of [-stairWidthZ * 0.5 - 0.03, stairWidthZ * 0.5 + 0.03]) {
      const railZ = stairCenterZ + zOff;
      // Bottom & top posts
      const lowPost = new THREE.CylinderGeometry(0.02, 0.02, 0.88, 10);
      makeTransformed(lowPost, [side * 11.05, 0.44, railZ]);
      stairRailGeoms.push(lowPost);

      const midPost = new THREE.CylinderGeometry(0.02, 0.02, 0.88, 10);
      makeTransformed(midPost, [side * 10.12, deckHeight * 0.5 + 0.44, railZ]);
      stairRailGeoms.push(midPost);

      const highPost = new THREE.CylinderGeometry(0.02, 0.02, 0.90, 10);
      makeTransformed(highPost, [side * 9.20, deckHeight + 0.45, railZ]);
      stairRailGeoms.push(highPost);

      // Sloped top handrail bar
      const p1 = new THREE.Vector3(side * 11.12, 0.86, railZ);
      const p2 = new THREE.Vector3(side * 9.15, deckHeight + 0.88, railZ);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      const rail = new THREE.CylinderGeometry(0.022, 0.022, len, 10);
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
      rail.applyMatrix4(mat);
      stairRailGeoms.push(rail);
    }
  }

  const stairMesh = new THREE.Mesh(mergeNormalized(stairBodyGeoms), deckMat);
  stairMesh.name = 'stage-stairs';
  stairMesh.castShadow = true;
  stairMesh.receiveShadow = true;
  group.add(stairMesh);

  const railMat = new THREE.MeshStandardMaterial({
    color: '#1d1f24',
    roughness: 0.42,
    metalness: 0.78,
  });
  const railMesh = new THREE.Mesh(mergeNormalized(stairRailGeoms), railMat);
  railMesh.name = 'stage-stair-rails';
  railMesh.castShadow = true;
  group.add(railMesh);

  const stepLedMat = new THREE.MeshStandardMaterial({
    color: '#ffe8c2',
    emissive: new THREE.Color('#ffcb7d'),
    emissiveIntensity: MOOD_PRESETS.banquet.stepEmissive,
    roughness: 0.25,
  });
  const stepLedMesh = new THREE.Mesh(mergeNormalized(stairLedGeoms), stepLedMat);
  stepLedMesh.name = 'stage-stair-leds';
  group.add(stepLedMesh);

  disposables.geometries.push(topGeom, fasciaGeom, coveGeom, stairMesh.geometry, railMesh.geometry, stepLedMesh.geometry);
  disposables.materials.push(deckMat, fasciaMat, coveMat, railMat, stepLedMat);
  disposables.textures.push(curtainTex);

  return { coveMat, stepLedMat };
}

/**
 * Builds the matte-black acoustic stage back walls, angled returns, soffit,
 * structural rear columns, and left/right backstage service doors.
 */
function buildStageBackWallsAndDoors(
  group: THREE.Group,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
): void {
  const wallH = HALL_DIMS.ceilingY; // 10.20 m
  const wallGeoms: THREE.BufferGeometry[] = [];
  const trimGeoms: THREE.BufferGeometry[] = [];
  const doorGeoms: THREE.BufferGeometry[] = [];
  const hardwareGeoms: THREE.BufferGeometry[] = [];

  // 1. Center matte-black back wall at Z = -26.50, X = -7.15 .. +7.15
  const centerBack = new THREE.BoxGeometry(14.50, wallH, 0.24);
  makeTransformed(centerBack, [0, wallH * 0.5, HALL_DIMS.stageBackZ - 0.12]);
  wallGeoms.push(centerBack);

  // Subtle vertical acoustic batten ribs along the back wall
  for (let x = -6.8; x <= 6.8; x += 0.42) {
    const batten = new THREE.BoxGeometry(0.08, wallH - 0.4, 0.06);
    makeTransformed(batten, [x, wallH * 0.5, HALL_DIMS.stageBackZ + 0.03]);
    trimGeoms.push(batten);
  }

  // 2. Angled side returns from (±7.10, -26.50) to (±9.20, -25.00)
  for (const side of [-1, 1] as const) {
    const p1 = new THREE.Vector2(side * 7.10, HALL_DIMS.stageBackZ);
    const p2 = new THREE.Vector2(side * 9.20, -25.00);
    const dx = p2.x - p1.x;
    const dz = p2.y - p1.y;
    const len = Math.hypot(dx, dz) + 0.25;
    const yaw = -Math.atan2(dz, dx);
    const mx = (p1.x + p2.x) * 0.5;
    const mz = (p1.y + p2.y) * 0.5;

    const angledWall = new THREE.BoxGeometry(len, wallH, 0.22);
    makeTransformed(angledWall, [mx, wallH * 0.5, mz - 0.08], [0, yaw, 0]);
    wallGeoms.push(angledWall);

    // Rear wing corridor wall at Z = -25.00 out to X = ±14.20
    const wingLen = HALL_DIMS.halfWidth - 9.15 + 0.25;
    const wingWall = new THREE.BoxGeometry(wingLen, wallH, 0.22);
    makeTransformed(wingWall, [side * (9.15 + wingLen * 0.5 - 0.1), wallH * 0.5, -25.05]);
    wallGeoms.push(wingWall);

    // Side closure wall at X = ±14.20 from Z = -25.10 to -23.00 (meets HallShell side walls cleanly)
    const sideReturn = new THREE.BoxGeometry(0.24, wallH, 2.20);
    makeTransformed(sideReturn, [side * (HALL_DIMS.halfWidth + 0.12), wallH * 0.5, -24.00]);
    wallGeoms.push(sideReturn);

    // Proscenium upper header soffit near X = ±11.80..14.20 at Z = -23.00 (above Y = 8.20 m)
    const upperHeader = new THREE.BoxGeometry(2.60, wallH - HALL_DIMS.wallHeight, 0.30);
    makeTransformed(upperHeader, [side * 12.95, HALL_DIMS.wallHeight + (wallH - HALL_DIMS.wallHeight) * 0.5, HALL_DIMS.prosceniumZ]);
    wallGeoms.push(upperHeader);

    // Double service / exit doors on the rear corridor wall (X = ±12.50, Z = -24.92)
    const doorCenterX = side * 12.45;
    const doorW = 1.90;
    const doorH = 2.55;
    // Frame surround
    const frameTop = new THREE.BoxGeometry(doorW + 0.16, 0.10, 0.08);
    makeTransformed(frameTop, [doorCenterX, doorH + 0.05, -24.92]);
    trimGeoms.push(frameTop);

    for (const dxDoor of [-doorW * 0.5 - 0.04, 0, doorW * 0.5 + 0.04]) {
      const mullion = new THREE.BoxGeometry(0.06, doorH, 0.08);
      makeTransformed(mullion, [doorCenterX + dxDoor, doorH * 0.5, -24.92]);
      trimGeoms.push(mullion);
    }

    // Two door leaves
    for (const leaf of [-1, 1] as const) {
      const lx = doorCenterX + leaf * (doorW * 0.25);
      const leafMesh = new THREE.BoxGeometry(doorW * 0.46, doorH - 0.04, 0.05);
      makeTransformed(leafMesh, [lx, (doorH - 0.04) * 0.5, -24.92]);
      doorGeoms.push(leafMesh);

      // Push bar / handle
      const pushBar = new THREE.BoxGeometry(doorW * 0.32, 0.04, 0.05);
      makeTransformed(pushBar, [lx, 1.05, -24.88]);
      hardwareGeoms.push(pushBar);
    }
  }

  // 3. Structural rear columns matching blueprint & hallSpec (`X = ±4.60, ±10.50`)
  const rearColX = [-10.50, -4.60, 4.60, 10.50] as const;
  for (const cx of rearColX) {
    const cz = Math.abs(cx) < 6 ? HALL_DIMS.stageBackZ + 0.25 : -24.75;
    const col = new THREE.BoxGeometry(0.52, wallH, 0.52);
    makeTransformed(col, [cx, wallH * 0.5, cz]);
    trimGeoms.push(col);
  }

  // 4. Acoustic matte-black ceiling soffit enclosing stage bay Z = -26.50 .. -23.00
  const soffit = new THREE.BoxGeometry(HALL_DIMS.width + 0.4, 0.16, 3.65);
  makeTransformed(soffit, [0, wallH + 0.08, -24.75]);
  wallGeoms.push(soffit);

  const wallMat = new THREE.MeshStandardMaterial({
    color: '#111216',
    roughness: 0.90,
    metalness: 0.05,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#181a20',
    roughness: 0.72,
    metalness: 0.18,
  });
  const doorMat = new THREE.MeshStandardMaterial({
    color: '#20232b',
    roughness: 0.55,
    metalness: 0.22,
  });
  const hardwareMat = new THREE.MeshStandardMaterial({
    color: '#b8bec8',
    roughness: 0.28,
    metalness: 0.85,
  });

  const wallMesh = new THREE.Mesh(mergeNormalized(wallGeoms), wallMat);
  wallMesh.name = 'stage-acoustic-walls';
  wallMesh.receiveShadow = true;
  group.add(wallMesh);

  const trimMesh = new THREE.Mesh(mergeNormalized(trimGeoms), trimMat);
  trimMesh.name = 'stage-acoustic-battens-cols';
  trimMesh.castShadow = true;
  trimMesh.receiveShadow = true;
  group.add(trimMesh);

  const doorMesh = new THREE.Mesh(mergeNormalized(doorGeoms), doorMat);
  doorMesh.name = 'stage-service-doors';
  group.add(doorMesh);

  const hardwareMesh = new THREE.Mesh(mergeNormalized(hardwareGeoms), hardwareMat);
  hardwareMesh.name = 'stage-door-hardware';
  group.add(hardwareMesh);

  disposables.geometries.push(wallMesh.geometry, trimMesh.geometry, doorMesh.geometry, hardwareMesh.geometry);
  disposables.materials.push(wallMat, trimMat, doorMat, hardwareMat);
}

/**
 * Builds the 3 giant LED screens (10.40×4.90m center + two 5.40×4.20m angled side screens)
 * with black truss frames and emissive stage visuals.
 */
function buildLedScreens(
  group: THREE.Group,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; textures: THREE.Texture[] },
): {
  centerLedMat: THREE.MeshStandardMaterial;
  sideLedMat: THREE.MeshStandardMaterial;
} {
  const bezelGeoms: THREE.BufferGeometry[] = [];

  const addBezelAndMounts = (
    w: number,
    h: number,
    pos: [number, number, number],
    rotY: number,
  ) => {
    const frameThick = 0.14;
    const frameDepth = 0.18;

    // Backing cabinet behind LED panels
    const backing = new THREE.BoxGeometry(w + frameThick * 2, h + frameThick * 2, frameDepth);
    makeTransformed(backing, [0, 0, -frameDepth * 0.5 - 0.01]);
    makeTransformed(backing, pos, [0, rotY, 0]);
    bezelGeoms.push(backing);

    // Top/bottom/left/right raised lip bezel
    const topBar = new THREE.BoxGeometry(w + frameThick * 2, frameThick, 0.06);
    makeTransformed(topBar, [0, h * 0.5 + frameThick * 0.5, 0.01]);
    makeTransformed(topBar, pos, [0, rotY, 0]);
    bezelGeoms.push(topBar);

    const botBar = new THREE.BoxGeometry(w + frameThick * 2, frameThick, 0.06);
    makeTransformed(botBar, [0, -h * 0.5 - frameThick * 0.5, 0.01]);
    makeTransformed(botBar, pos, [0, rotY, 0]);
    bezelGeoms.push(botBar);

    for (const s of [-1, 1] as const) {
      const sideBar = new THREE.BoxGeometry(frameThick, h, 0.06);
      makeTransformed(sideBar, [s * (w * 0.5 + frameThick * 0.5), 0, 0.01]);
      makeTransformed(sideBar, pos, [0, rotY, 0]);
      bezelGeoms.push(sideBar);
    }

    // Rear wall standoffs
    for (const sx of [-w * 0.35, w * 0.35]) {
      for (const sy of [-h * 0.3, h * 0.3]) {
        const strut = new THREE.BoxGeometry(0.08, 0.08, 0.55);
        makeTransformed(strut, [sx, sy, -0.35]);
        makeTransformed(strut, pos, [0, rotY, 0]);
        bezelGeoms.push(strut);
      }
    }
  };

  // Center LED screen: 10.40 × 4.90 m at (0, 4.20, -25.90) — cleanly clear of rear columns at Z = -25.99
  const centerTex = createStageLedTexture('center', 0);
  centerTex.colorSpace = THREE.SRGBColorSpace;
  const centerLedMat = new THREE.MeshStandardMaterial({
    map: centerTex,
    emissiveMap: centerTex,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: MOOD_PRESETS.banquet.ledEmissive,
    roughness: 0.24,
    metalness: 0.06,
  });
  const centerGeom = new THREE.PlaneGeometry(10.40, 4.90);
  const centerMesh = new THREE.Mesh(centerGeom, centerLedMat);
  centerMesh.position.set(0, 4.20, -25.90);
  centerMesh.name = 'stage-led-center';
  group.add(centerMesh);
  addBezelAndMounts(10.40, 4.90, [0, 4.20, -25.90], 0);

  // Flanking LED screens: 5.40 × 4.20 m at (±8.80, 4.10, -24.50), angled inward
  const sideTex = createStageLedTexture('side', 0.8);
  sideTex.colorSpace = THREE.SRGBColorSpace;
  const sideLedMat = new THREE.MeshStandardMaterial({
    map: sideTex,
    emissiveMap: sideTex,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: MOOD_PRESETS.banquet.ledEmissive * 0.94,
    roughness: 0.26,
    metalness: 0.06,
  });

  const leftGeom = new THREE.PlaneGeometry(5.40, 4.20);
  const leftMesh = new THREE.Mesh(leftGeom, sideLedMat);
  leftMesh.position.set(-8.80, 4.10, -24.50);
  leftMesh.rotation.y = 0.26;
  leftMesh.name = 'stage-led-left';
  group.add(leftMesh);
  addBezelAndMounts(5.40, 4.20, [-8.80, 4.10, -24.50], 0.26);

  const rightGeom = new THREE.PlaneGeometry(5.40, 4.20);
  const rightMesh = new THREE.Mesh(rightGeom, sideLedMat);
  rightMesh.position.set(8.80, 4.10, -24.50);
  rightMesh.rotation.y = -0.26;
  rightMesh.name = 'stage-led-right';
  group.add(rightMesh);
  addBezelAndMounts(5.40, 4.20, [8.80, 4.10, -24.50], -0.26);

  const bezelMat = new THREE.MeshStandardMaterial({
    color: '#101114',
    roughness: 0.55,
    metalness: 0.55,
  });
  const bezelMesh = new THREE.Mesh(mergeNormalized(bezelGeoms), bezelMat);
  bezelMesh.name = 'stage-led-bezels';
  bezelMesh.castShadow = true;
  group.add(bezelMesh);

  disposables.geometries.push(centerGeom, leftGeom, rightGeom, bezelMesh.geometry);
  disposables.materials.push(centerLedMat, sideLedMat, bezelMat);
  disposables.textures.push(centerTex, sideTex);

  return { centerLedMat, sideLedMat };
}

/**
 * Builds a single trapezoidal line-array speaker enclosure centered around its local origin.
 */
function buildTrapezoidalCabinet(
  width: number,
  frontH: number,
  rearH: number,
  depth: number,
): THREE.BufferGeometry {
  // Side profile in (z, y) extruded along X
  const halfD = depth * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfD, -rearH * 0.5);
  shape.lineTo(halfD, -frontH * 0.5);
  shape.lineTo(halfD, frontH * 0.5);
  shape.lineTo(-halfD, rearH * 0.5);
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1,
  });
  // Rotate so extrusion depth (Z) spans along X centered at 0, and profile (X, Y) maps to (Z, Y)
  g.translate(0, 0, -width * 0.5);
  g.rotateY(-Math.PI / 2);
  return g;
}

/**
 * Builds left & right J-curved flown line-array speaker hangs (X=±5.80, Z=-21.80, Y=4.80..7.40),
 * paired dual-18" floor subwoofers, and 6 curved-apron stage wedge monitors.
 */
function buildAudioRig(
  group: THREE.Group,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; textures: THREE.Texture[] },
): void {
  const cabinetGeoms: THREE.BufferGeometry[] = [];
  const grilleGeoms: THREE.BufferGeometry[] = [];
  const steelGeoms: THREE.BufferGeometry[] = [];

  // 1. Flown J-curved line arrays: 8 cabinets per side
  const arrayX = 5.80;
  const arrayZ = -21.80;
  const bumperY = 7.36;
  const cabinetCount = 8;
  const pitchAnglesDeg = [2, 4, 7, 11, 15, 20, 25, 30];

  for (const side of [-1, 1] as const) {
    const yaw = side === -1 ? 0.14 : -0.14; // slight toe-in toward center hall

    // Top flying bumper frame
    const bumperCenter: [number, number, number] = [side * arrayX, bumperY, arrayZ];
    for (const bx of [-0.46, 0.46]) {
      const sideRail = new THREE.BoxGeometry(0.05, 0.08, 0.78);
      makeTransformed(sideRail, [bx, 0, -0.04]);
      makeTransformed(sideRail, bumperCenter, [0, yaw, 0]);
      steelGeoms.push(sideRail);
    }
    for (const bz of [-0.36, 0.0, 0.28]) {
      const crossBar = new THREE.BoxGeometry(0.96, 0.06, 0.05);
      makeTransformed(crossBar, [0, 0, bz]);
      makeTransformed(crossBar, bumperCenter, [0, yaw, 0]);
      steelGeoms.push(crossBar);
    }

    // Dual steel rigging cables up to Y = 9.80 m
    const cableLen = 9.80 - bumperY;
    for (const cz of [-0.26, 0.20]) {
      const cable = new THREE.CylinderGeometry(0.009, 0.009, cableLen, 6);
      makeTransformed(cable, [0, cableLen * 0.5, cz]);
      makeTransformed(cable, bumperCenter, [0, yaw, 0]);
      steelGeoms.push(cable);
    }

    // Stack 8 cabinets downward in a smooth J-curve from Y ≈ 7.16 down to Y ≈ 4.88 m
    let curY = bumperY - 0.18;
    let curZ = 0.0;
    for (let i = 0; i < cabinetCount; i++) {
      const pitch = (pitchAnglesDeg[i] * Math.PI) / 180; // tilt front (+Z) downward
      const cabW = 0.90;
      const frontH = 0.26;
      const rearH = 0.18;
      const depth = 0.52;

      const cabBody = buildTrapezoidalCabinet(cabW, frontH, rearH, depth);
      // Place in local array space, then apply yaw and world offset
      makeTransformed(cabBody, [0, curY - bumperY, curZ], [pitch, 0, 0]);
      makeTransformed(cabBody, bumperCenter, [0, yaw, 0]);
      cabinetGeoms.push(cabBody);

      // Front acoustic grille plate
      const grille = new THREE.BoxGeometry(cabW - 0.04, frontH - 0.03, 0.018);
      makeTransformed(grille, [0, 0, depth * 0.5 + 0.004]);
      makeTransformed(grille, [0, 0, 0], [pitch, 0, 0]);
      makeTransformed(grille, [0, curY - bumperY, curZ]);
      makeTransformed(grille, bumperCenter, [0, yaw, 0]);
      grilleGeoms.push(grille);

      // Side rigging link brackets
      for (const sx of [-cabW * 0.5 - 0.015, cabW * 0.5 + 0.015]) {
        const bracket = new THREE.BoxGeometry(0.025, frontH * 0.72, 0.12);
        makeTransformed(bracket, [sx, 0, 0.12]);
        makeTransformed(bracket, [0, 0, 0], [pitch, 0, 0]);
        makeTransformed(bracket, [0, curY - bumperY, curZ]);
        makeTransformed(bracket, bumperCenter, [0, yaw, 0]);
        steelGeoms.push(bracket);
      }

      // Advance downward and slightly backward along the J-curve
      curY -= 0.285 * Math.cos(pitch * 0.6);
      curZ -= 0.065 * Math.sin(pitch);
    }
  }

  // 2. Paired dual-18" floor subwoofers at stage left & right (X = ±6.6 m, Z = -22.2 m, Y = 1.05 m)
  const deckY = HALL_DIMS.stageHeight;
  for (const side of [-1, 1] as const) {
    const yaw = side === -1 ? 0.12 : -0.12;
    for (let stack = 0; stack < 2; stack++) {
      const subW = 1.16;
      const subH = 0.60;
      const subD = 0.74;
      const subY = deckY + subH * 0.5 + stack * (subH + 0.01);
      const pos: [number, number, number] = [side * 6.60, subY, -22.20];

      const box = new THREE.BoxGeometry(subW, subH, subD);
      makeTransformed(box, pos, [0, yaw, 0]);
      cabinetGeoms.push(box);

      const grille = new THREE.BoxGeometry(subW - 0.06, subH - 0.06, 0.024);
      makeTransformed(grille, [0, 0, subD * 0.5 + 0.006]);
      makeTransformed(grille, pos, [0, yaw, 0]);
      grilleGeoms.push(grille);

      // Twin 18" woofer dust-cap rings faintly recessed behind grille
      for (const wx of [-0.28, 0.28]) {
        const coneRing = new THREE.TorusGeometry(0.20, 0.018, 8, 20);
        makeTransformed(coneRing, [wx, 0, subD * 0.5 + 0.005]);
        makeTransformed(coneRing, pos, [0, yaw, 0]);
        steelGeoms.push(coneRing);
      }
    }
  }

  // 3. 6 low-profile wedge stage monitors along the curved front apron (Y = 1.05 m)
  const wedgeXList = [-4.30, -2.55, -0.85, 0.85, 2.55, 4.30];
  for (const wx of wedgeXList) {
    const wz = getStageFrontZ(wx) - 0.62;
    const yaw = Math.atan2(-wx, -23.5 - wz); // aim back toward performers on stage

    // Wedge profile: low rear, angled 45° baffle facing upward & back toward band
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(-0.24, 0);
    wedgeShape.lineTo(0.24, 0);
    wedgeShape.lineTo(0.24, 0.14);
    wedgeShape.lineTo(-0.08, 0.34);
    wedgeShape.lineTo(-0.24, 0.26);
    wedgeShape.closePath();

    const wedgeBody = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: 0.64,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 1,
    });
    wedgeBody.translate(0, 0, -0.32);
    wedgeBody.rotateY(-Math.PI / 2);
    makeTransformed(wedgeBody, [wx, deckY, wz], [0, yaw, 0]);
    cabinetGeoms.push(wedgeBody);

    const wGrille = new THREE.BoxGeometry(0.58, 0.02, 0.36);
    makeTransformed(wGrille, [0, 0.24, 0.08], [0.56, 0, 0]);
    makeTransformed(wGrille, [wx, deckY, wz], [0, yaw, 0]);
    grilleGeoms.push(wGrille);
  }

  const grilleTex = createSpeakerGrilleTexture();
  const cabinetMat = new THREE.MeshStandardMaterial({
    color: '#131418',
    roughness: 0.62,
    metalness: 0.18,
  });
  const grilleMat = new THREE.MeshStandardMaterial({
    color: '#262930',
    map: grilleTex,
    roughness: 0.48,
    metalness: 0.42,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#343842',
    roughness: 0.32,
    metalness: 0.85,
  });

  const cabMesh = new THREE.Mesh(mergeNormalized(cabinetGeoms), cabinetMat);
  cabMesh.name = 'stage-audio-cabinets';
  cabMesh.castShadow = true;
  cabMesh.receiveShadow = true;
  group.add(cabMesh);

  const grilleMesh = new THREE.Mesh(mergeNormalized(grilleGeoms), grilleMat);
  grilleMesh.name = 'stage-audio-grilles';
  group.add(grilleMesh);

  const steelMesh = new THREE.Mesh(mergeNormalized(steelGeoms), steelMat);
  steelMesh.name = 'stage-audio-rigging';
  group.add(steelMesh);

  disposables.geometries.push(cabMesh.geometry, grilleMesh.geometry, steelMesh.geometry);
  disposables.materials.push(cabinetMat, grilleMat, steelMat);
  disposables.textures.push(grilleTex);
}

/**
 * Builds the drum riser + 5-piece drum kit & cymbals, stage keyboard/synth stand,
 * and 3 vocal microphone stands for human/musical scale on stage.
 */
function buildBandGear(
  group: THREE.Group,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
): void {
  const deckY = HALL_DIMS.stageHeight;
  const darkGearGeoms: THREE.BufferGeometry[] = [];
  const chromeGeoms: THREE.BufferGeometry[] = [];
  const brassGeoms: THREE.BufferGeometry[] = [];
  const shellGeoms: THREE.BufferGeometry[] = [];
  const whiteKeyGeoms: THREE.BufferGeometry[] = [];

  // 1. Drum riser (2.60 × 2.00 × 0.35 m) centered at (0, 1.05, -24.10)
  const riserW = 2.60;
  const riserD = 2.00;
  const riserH = 0.35;
  const riserX = 0.0;
  const riserZ = -24.10;
  const riserTopY = deckY + riserH;

  const riserBox = new THREE.BoxGeometry(riserW, riserH, riserD);
  makeTransformed(riserBox, [riserX, deckY + riserH * 0.5, riserZ]);
  darkGearGeoms.push(riserBox);

  // Chrome edge trim on riser
  const riserTrim = new THREE.BoxGeometry(riserW + 0.03, 0.04, riserD + 0.03);
  makeTransformed(riserTrim, [riserX, riserTopY - 0.02, riserZ]);
  chromeGeoms.push(riserTrim);

  // Kick drum (22" = 0.28m radius, depth 0.46m)
  const kick = new THREE.CylinderGeometry(0.28, 0.28, 0.46, 20);
  makeTransformed(kick, [riserX, riserTopY + 0.30, riserZ + 0.12], [Math.PI / 2, 0, 0]);
  shellGeoms.push(kick);

  // Front white/cream resonant kick head
  const kickHead = new THREE.CylinderGeometry(0.265, 0.265, 0.02, 20);
  makeTransformed(kickHead, [riserX, riserTopY + 0.30, riserZ + 0.35], [Math.PI / 2, 0, 0]);
  whiteKeyGeoms.push(kickHead);

  // Snare, 2 rack toms, 1 floor tom
  const snare = new THREE.CylinderGeometry(0.18, 0.18, 0.15, 16);
  makeTransformed(snare, [riserX - 0.38, riserTopY + 0.68, riserZ - 0.10], [0.14, 0, 0]);
  shellGeoms.push(snare);

  const tomL = new THREE.CylinderGeometry(0.15, 0.15, 0.22, 16);
  makeTransformed(tomL, [riserX - 0.18, riserTopY + 0.80, riserZ + 0.10], [0.32, 0, -0.1]);
  shellGeoms.push(tomL);

  const tomR = new THREE.CylinderGeometry(0.165, 0.165, 0.24, 16);
  makeTransformed(tomR, [riserX + 0.18, riserTopY + 0.78, riserZ + 0.10], [0.32, 0, 0.1]);
  shellGeoms.push(tomR);

  const floorTom = new THREE.CylinderGeometry(0.21, 0.21, 0.40, 16);
  makeTransformed(floorTom, [riserX + 0.48, riserTopY + 0.56, riserZ - 0.05]);
  shellGeoms.push(floorTom);

  // Drum throne
  const thronePad = new THREE.CylinderGeometry(0.16, 0.16, 0.08, 14);
  makeTransformed(thronePad, [riserX, riserTopY + 0.50, riserZ - 0.46]);
  darkGearGeoms.push(thronePad);
  const thronePole = new THREE.CylinderGeometry(0.02, 0.025, 0.46, 8);
  makeTransformed(thronePole, [riserX, riserTopY + 0.23, riserZ - 0.46]);
  chromeGeoms.push(thronePole);

  // Cymbals + chrome stands (hi-hat + 3 crash/ride cymbals)
  const cymbalSpecs: ReadonlyArray<[number, number, number, number, number]> = [
    [-0.66, 0.96, -0.08, 0.19, 0.0], // hi-hat
    [-0.56, 1.24, 0.24, 0.24, 0.22], // crash L
    [0.54, 1.18, 0.22, 0.27, -0.20], // ride R
    [0.72, 1.28, -0.04, 0.23, -0.22], // crash R
  ];
  for (const [cx, cy, cz, rad, tiltZ] of cymbalSpecs) {
    const standPole = new THREE.CylinderGeometry(0.014, 0.018, cy, 8);
    makeTransformed(standPole, [riserX + cx, riserTopY + cy * 0.5, riserZ + cz]);
    chromeGeoms.push(standPole);

    // Tripod base
    for (let leg = 0; leg < 3; leg++) {
      const a = (leg / 3) * Math.PI * 2;
      const legGeom = new THREE.CylinderGeometry(0.01, 0.01, 0.34, 6);
      makeTransformed(legGeom, [0, 0.10, 0.13], [1.15, 0, 0]);
      makeTransformed(legGeom, [riserX + cx, riserTopY, riserZ + cz], [0, a, 0]);
      chromeGeoms.push(legGeom);
    }

    const cym = new THREE.CylinderGeometry(rad * 0.22, rad, 0.018, 20);
    makeTransformed(cym, [riserX + cx, riserTopY + cy, riserZ + cz], [0.15, 0, tiltZ]);
    brassGeoms.push(cym);
  }

  // 2. Keyboard / synth on X-stand (stage left X = -2.85, Z = -23.15)
  const kbX = -2.85;
  const kbZ = -23.15;
  const kbYaw = 0.24;
  const kbBody = new THREE.BoxGeometry(1.36, 0.11, 0.38);
  makeTransformed(kbBody, [kbX, deckY + 0.86, kbZ], [0, kbYaw, 0]);
  darkGearGeoms.push(kbBody);

  const keybed = new THREE.BoxGeometry(1.18, 0.025, 0.15);
  makeTransformed(keybed, [0, 0.055, 0.09]);
  makeTransformed(keybed, [kbX, deckY + 0.86, kbZ], [0, kbYaw, 0]);
  whiteKeyGeoms.push(keybed);

  // X-stand legs
  for (const sx of [-0.46, 0.46]) {
    for (const angle of [0.55, -0.55]) {
      const leg = new THREE.BoxGeometry(0.035, 0.96, 0.035);
      makeTransformed(leg, [sx, 0.42, 0], [angle, 0, 0]);
      makeTransformed(leg, [kbX, deckY, kbZ], [0, kbYaw, 0]);
      chromeGeoms.push(leg);
    }
  }

  // 3. 3 Microphone stands along stage front
  const micCoords: ReadonlyArray<[number, number, number]> = [
    [0.0, -20.50, 0],
    [-1.95, -21.25, 0.12],
    [1.95, -21.25, -0.12],
  ];
  for (const [mx, mz, myaw] of micCoords) {
    const base = new THREE.CylinderGeometry(0.14, 0.16, 0.03, 16);
    makeTransformed(base, [mx, deckY + 0.015, mz]);
    darkGearGeoms.push(base);

    const pole = new THREE.CylinderGeometry(0.012, 0.015, 1.46, 8);
    makeTransformed(pole, [mx, deckY + 0.75, mz]);
    chromeGeoms.push(pole);

    const boom = new THREE.CylinderGeometry(0.008, 0.008, 0.62, 8);
    makeTransformed(boom, [0, 1.48, 0.14], [1.18, 0, 0]);
    makeTransformed(boom, [mx, deckY, mz], [0, myaw, 0]);
    chromeGeoms.push(boom);

    const micCapsule = new THREE.SphereGeometry(0.026, 10, 8);
    makeTransformed(micCapsule, [0, 1.59, 0.41]);
    makeTransformed(micCapsule, [mx, deckY, mz], [0, myaw, 0]);
    chromeGeoms.push(micCapsule);
  }

  const darkGearMat = new THREE.MeshStandardMaterial({
    color: '#16181c',
    roughness: 0.72,
    metalness: 0.15,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#c8cdd6',
    roughness: 0.22,
    metalness: 0.90,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: '#d8b45c',
    roughness: 0.24,
    metalness: 0.88,
  });
  const shellMat = new THREE.MeshStandardMaterial({
    color: '#242938',
    roughness: 0.28,
    metalness: 0.55,
  });
  const whiteMat = new THREE.MeshStandardMaterial({
    color: '#ebe7de',
    roughness: 0.35,
    metalness: 0.05,
  });

  const addMerged = (geoms: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(mergeNormalized(geoms), mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.geometries.push(mesh.geometry);
    disposables.materials.push(mat);
  };

  addMerged(darkGearGeoms, darkGearMat, 'stage-band-riser-bases');
  addMerged(chromeGeoms, chromeMat, 'stage-band-chrome');
  addMerged(brassGeoms, brassMat, 'stage-band-cymbals');
  addMerged(shellGeoms, shellMat, 'stage-band-drums');
  addMerged(whiteKeyGeoms, whiteMat, 'stage-band-keys-drumhead');
}

/**
 * Builds the 18m suspended black box-truss bridge at Z = -19.2m, Y = 7.8m
 * with 10 animated moving-head stage fixtures and soft additive volumetric beam cones.
 */
function buildLightingTrussAndFixtures(
  group: THREE.Group,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; textures: THREE.Texture[] },
): MovingHeadHandle[] {
  const trussZ = -19.20;
  const trussY = 7.80;
  const span = 18.00;
  const boxSize = 0.42;
  const halfBox = boxSize * 0.5;

  const trussGeoms: THREE.BufferGeometry[] = [];
  const yokeGeoms: THREE.BufferGeometry[] = [];

  // 4 longitudinal chords
  for (const dy of [-halfBox, halfBox]) {
    for (const dz of [-halfBox, halfBox]) {
      const chord = new THREE.CylinderGeometry(0.022, 0.022, span, 8);
      makeTransformed(chord, [0, trussY + dy, trussZ + dz], [0, 0, Math.PI / 2]);
      trussGeoms.push(chord);
    }
  }

  // Vertical end frames + diagonal cross lacing every 0.75 m
  const bayStep = 0.75;
  const numBays = Math.round(span / bayStep);
  for (let i = 0; i <= numBays; i++) {
    const x = -span * 0.5 + i * bayStep;
    // Vertical posts
    for (const dz of [-halfBox, halfBox]) {
      const vBar = new THREE.CylinderGeometry(0.012, 0.012, boxSize, 6);
      makeTransformed(vBar, [x, trussY, trussZ + dz]);
      trussGeoms.push(vBar);
    }
    // Horizontal depth bars
    for (const dy of [-halfBox, halfBox]) {
      const hBar = new THREE.CylinderGeometry(0.012, 0.012, boxSize, 6);
      makeTransformed(hBar, [x, trussY + dy, trussZ], [Math.PI / 2, 0, 0]);
      trussGeoms.push(hBar);
    }

    // Diagonal lacing along front/back & top/bottom faces
    if (i < numBays) {
      const xNext = x + bayStep;
      const diagLen = Math.hypot(bayStep, boxSize);
      const diagAngle = Math.atan2(boxSize, bayStep);
      const sign = i % 2 === 0 ? 1 : -1;

      for (const dz of [-halfBox, halfBox]) {
        const diag = new THREE.CylinderGeometry(0.01, 0.01, diagLen, 6);
        makeTransformed(
          diag,
          [(x + xNext) * 0.5, trussY, trussZ + dz],
          [0, 0, Math.PI / 2 - sign * diagAngle],
        );
        trussGeoms.push(diag);
      }
      for (const dy of [-halfBox, halfBox]) {
        const diag = new THREE.CylinderGeometry(0.01, 0.01, diagLen, 6);
        makeTransformed(
          diag,
          [(x + xNext) * 0.5, trussY + dy, trussZ],
          [Math.PI / 2, 0, Math.PI / 2 - sign * diagAngle],
        );
        trussGeoms.push(diag);
      }
    }
  }

  // 4 vertical hoist rigging cables up to Y = 9.80 m
  const cableLen = 9.80 - (trussY + halfBox);
  for (const cx of [-7.6, -2.6, 2.6, 7.6]) {
    const cable = new THREE.CylinderGeometry(0.011, 0.011, cableLen, 6);
    makeTransformed(cable, [cx, trussY + halfBox + cableLen * 0.5, trussZ]);
    trussGeoms.push(cable);
  }

  const trussMat = new THREE.MeshStandardMaterial({
    color: '#16181d',
    roughness: 0.45,
    metalness: 0.78,
  });
  const trussMesh = new THREE.Mesh(mergeNormalized(trussGeoms), trussMat);
  trussMesh.name = 'stage-lighting-truss';
  trussMesh.castShadow = true;
  group.add(trussMesh);

  // 10 moving-head stage fixtures along X = -8.1 .. +8.1 m
  const beamTex = createVolumetricBeamTexture();
  const sharedHeadBodyGeom = new THREE.CylinderGeometry(0.11, 0.13, 0.30, 12);
  const sharedLensGeom = new THREE.CircleGeometry(0.105, 14);
  sharedLensGeom.rotateX(Math.PI / 2); // face -Y when attached at bottom of head
  const beamLength = 7.4;
  const sharedBeamGeom = new THREE.ConeGeometry(1.15, beamLength, 20, 1, true);
  // Shift cone so apex sits at Y = 0 (fixture lens) and opens downward along -Y
  sharedBeamGeom.translate(0, -beamLength * 0.5, 0);

  const headMat = new THREE.MeshStandardMaterial({
    color: '#191b22',
    roughness: 0.38,
    metalness: 0.65,
  });

  const handles: MovingHeadHandle[] = [];
  const fixtureCount = 10;
  const startX = -8.1;
  const stepX = 1.8;

  for (let i = 0; i < fixtureCount; i++) {
    const fx = startX + i * stepX;
    const baseY = trussY - halfBox - 0.05;

    // Base clamp + U-yoke (static geometry merged)
    const clamp = new THREE.BoxGeometry(0.24, 0.07, 0.20);
    makeTransformed(clamp, [fx, baseY + 0.01, trussZ]);
    yokeGeoms.push(clamp);

    const yokeBridge = new THREE.BoxGeometry(0.32, 0.04, 0.08);
    makeTransformed(yokeBridge, [fx, baseY - 0.04, trussZ]);
    yokeGeoms.push(yokeBridge);

    for (const side of [-1, 1] as const) {
      const arm = new THREE.BoxGeometry(0.035, 0.26, 0.07);
      makeTransformed(arm, [fx + side * 0.145, baseY - 0.17, trussZ]);
      yokeGeoms.push(arm);
    }

    // Animated yoke + head + volumetric beam cone
    const yokeGroup = new THREE.Group();
    yokeGroup.position.set(fx, baseY - 0.22, trussZ);

    const headGroup = new THREE.Group();
    const headMesh = new THREE.Mesh(sharedHeadBodyGeom, headMat);
    headGroup.add(headMesh);

    const isCoolAccent = i % 3 === 1;
    const beamColor = isCoolAccent ? '#d6ecff' : '#ffd596';

    const lensMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: new THREE.Color(beamColor),
      emissiveIntensity: MOOD_PRESETS.banquet.lensEmissive,
      roughness: 0.15,
    });
    const lensMesh = new THREE.Mesh(sharedLensGeom, lensMat);
    lensMesh.position.set(0, -0.152, 0);
    headGroup.add(lensMesh);

    const beamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(beamColor),
      map: beamTex,
      transparent: true,
      opacity: MOOD_PRESETS.banquet.beamOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamMesh = new THREE.Mesh(sharedBeamGeom, beamMat);
    beamMesh.position.set(0, -0.15, 0);
    beamMesh.visible = MOOD_PRESETS.banquet.beamVisible;
    headGroup.add(beamMesh);

    const baseTilt = -0.32 + (i % 2 === 0 ? 0.08 : -0.08); // aim slightly toward stage/dancefloor
    headGroup.rotation.x = baseTilt;
    yokeGroup.add(headGroup);
    group.add(yokeGroup);

    handles.push({
      yokeGroup,
      headGroup,
      beamMesh,
      lensMat,
      beamMat,
      index: i,
      baseTilt,
    });

    disposables.materials.push(lensMat, beamMat);
  }

  const yokeMesh = new THREE.Mesh(mergeNormalized(yokeGeoms), trussMat);
  yokeMesh.name = 'stage-fixture-yokes';
  group.add(yokeMesh);

  disposables.geometries.push(
    trussMesh.geometry,
    yokeMesh.geometry,
    sharedHeadBodyGeom,
    sharedLensGeom,
    sharedBeamGeom,
  );
  disposables.materials.push(trussMat, headMat);
  disposables.textures.push(beamTex);

  return handles;
}

/**
 * Builds the complete North Stage (Z = -26.50 .. -18.20, Y = +1.05 m):
 * curved platform & stairs, matte-black acoustic back walls & service doors,
 * 3 giant LED screens, flown line-array speakers & monitors, band gear,
 * and overhead lighting truss with animated volumetric beams.
 */
export function buildStage(scene: THREE.Scene): StageBuildResult {
  const group = new THREE.Group();
  group.name = 'adana-stage';

  const disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    textures: THREE.Texture[];
  } = {
    geometries: [],
    materials: [],
    textures: [],
  };

  const { coveMat, stepLedMat } = buildStagePlatformAndStairs(group, disposables);
  buildStageBackWallsAndDoors(group, disposables);
  const { centerLedMat, sideLedMat } = buildLedScreens(group, disposables);
  buildAudioRig(group, disposables);
  buildBandGear(group, disposables);
  const movingHeads = buildLightingTrussAndFixtures(group, disposables);

  scene.add(group);

  let activeMood: LightingMood = 'banquet';

  const applyMood = (mood: LightingMood) => {
    activeMood = mood;
    const cfg = MOOD_PRESETS[mood];
    centerLedMat.emissiveIntensity = cfg.ledEmissive;
    sideLedMat.emissiveIntensity = cfg.ledEmissive * 0.94;
    coveMat.emissiveIntensity = cfg.coveEmissive;
    stepLedMat.emissiveIntensity = cfg.stepEmissive;

    for (const head of movingHeads) {
      head.lensMat.emissiveIntensity = cfg.lensEmissive;
      head.beamMat.opacity = cfg.beamOpacity;
      head.beamMesh.visible = cfg.beamVisible;
    }
  };

  applyMood(activeMood);

  const update = (elapsedTime: number, _delta: number, mood: LightingMood) => {
    if (mood !== activeMood) {
      applyMood(mood);
    }

    const cfg = MOOD_PRESETS[mood];

    // Subtle living pulse on LED screens & front cove
    const pulse =
      mood === 'concert'
        ? 1 + Math.sin(elapsedTime * 3.1) * 0.14 + Math.cos(elapsedTime * 1.7) * 0.08
        : 1 + Math.sin(elapsedTime * 0.9) * 0.05;

    centerLedMat.emissiveIntensity = cfg.ledEmissive * pulse;
    sideLedMat.emissiveIntensity = cfg.ledEmissive * 0.94 * (1 + Math.sin(elapsedTime * 0.9 + 0.7) * 0.05);
    coveMat.emissiveIntensity = cfg.coveEmissive * (1 + Math.sin(elapsedTime * 1.1) * 0.04);

    // Graceful pan/tilt motion on the 10 moving-head stage fixtures
    for (const head of movingHeads) {
      const phase = elapsedTime * cfg.sweepSpeed + head.index * 0.62;
      const mirror = head.index < 5 ? 1 : -1;
      head.yokeGroup.rotation.y = Math.sin(phase * 0.65) * cfg.sweepAmp * mirror;
      head.headGroup.rotation.x = head.baseTilt + Math.cos(phase) * cfg.sweepAmp * 0.55;

      if (cfg.beamVisible) {
        const beamFlicker = mood === 'concert' ? 0.82 + 0.18 * Math.sin(elapsedTime * 4.2 + head.index) : 1.0;
        head.beamMat.opacity = cfg.beamOpacity * beamFlicker;
      }
    }
  };

  const dispose = () => {
    scene.remove(group);
    for (const g of disposables.geometries) {
      g.dispose();
    }
    for (const m of disposables.materials) {
      m.dispose();
    }
    for (const t of disposables.textures) {
      t.dispose();
    }
  };

  return {
    group,
    update,
    setMood: applyMood,
    dispose,
  };
}
