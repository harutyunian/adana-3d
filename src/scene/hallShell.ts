import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { COLUMN_POSITIONS, HALL_DIMS, getStageFrontZ } from '../config/hallSpec';
import type { HallShellResult } from '../types/assets';
import {
  createCarpetTexture,
  createCurtainTexture,
  createDancefloorTexture,
} from '../utils/textures';

interface DisposableStore {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
}

/**
 * Normalizes a list of BufferGeometries (non-indexed, normals, uvs) and merges them cleanly.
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
 * Builds the Art Deco carpet floor (Y = 0.00) covering the full 28.40 × 51.50 m hall.
 */
function buildCarpetFloor(
  parent: THREE.Group,
  store: DisposableStore,
): THREE.Mesh {
  const carpetTex = createCarpetTexture();
  // Calibrate repeat so each radiating starburst cell (2 per tile) is ~3.55 × 3.68 m
  carpetTex.repeat.set(4, 7);
  store.textures.push(carpetTex);

  const centerZ = (HALL_DIMS.stageBackZ + HALL_DIMS.rearWallZ) * 0.5; // -0.75 m
  const geom = new THREE.PlaneGeometry(HALL_DIMS.width, HALL_DIMS.totalDepth, 1, 1);
  geom.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshStandardMaterial({
    map: carpetTex,
    roughness: 0.90,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'carpet-floor';
  mesh.position.set(0, HALL_DIMS.floorY, centerZ);
  mesh.receiveShadow = true;

  parent.add(mesh);
  store.geometries.push(geom);
  store.materials.push(mat);
  return mesh;
}

/**
 * Builds the ~307 m² T-shaped marble dancefloor (Y = 0.004) clipped cleanly along the curved stage apron,
 * plus a sleek dark-charcoal and brushed-gold perimeter trim molding.
 */
function buildDancefloor(
  parent: THREE.Group,
  store: DisposableStore,
): THREE.Mesh {
  const runwayHalfW = HALL_DIMS.dancefloorRunwayHalfWidth; // 5.00
  const runwayMaxZ = HALL_DIMS.dancefloorRunwayMaxZ; // +6.80
  const wingOuterX = HALL_DIMS.dancefloorWingOuterX; // 8.00
  const wingMaxZ = HALL_DIMS.dancefloorWingMaxZ; // -13.20

  // Small overlap (0.04 m) tucked neatly under the vertical stage front riser so there is no gap
  const stageMeetZ = (x: number): number => Math.max(HALL_DIMS.dancefloorWingMinZ, getStageFrontZ(x) - 0.04);

  // Build 2D Shape in (x, -z) so rotateX(-PI/2) puts (x, 0, z) with upward +Y normal
  const perimeterXZ: Array<[number, number]> = [];
  const curveSteps = 32;
  for (let i = 0; i <= curveSteps; i++) {
    const t = i / curveSteps;
    const x = -wingOuterX + t * (wingOuterX * 2);
    perimeterXZ.push([x, stageMeetZ(x)]);
  }
  perimeterXZ.push([wingOuterX, wingMaxZ]);
  perimeterXZ.push([runwayHalfW, wingMaxZ]);
  perimeterXZ.push([runwayHalfW, runwayMaxZ]);
  perimeterXZ.push([-runwayHalfW, runwayMaxZ]);
  perimeterXZ.push([-runwayHalfW, wingMaxZ]);
  perimeterXZ.push([-wingOuterX, wingMaxZ]);

  const shape = new THREE.Shape();
  shape.moveTo(perimeterXZ[0][0], -perimeterXZ[0][1]);
  for (let i = 1; i < perimeterXZ.length; i++) {
    shape.lineTo(perimeterXZ[i][0], -perimeterXZ[i][1]);
  }
  shape.closePath();

  const floorGeom = new THREE.ShapeGeometry(shape, 1);
  floorGeom.rotateX(-Math.PI / 2);

  // Normalize UVs smoothly across [-8, +8] × [-20.20, +6.80]
  const posAttr = floorGeom.getAttribute('position');
  const uvArray = new Float32Array(posAttr.count * 2);
  const minZ = -20.20;
  const zSpan = runwayMaxZ - minZ;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    uvArray[i * 2] = THREE.MathUtils.clamp((x + wingOuterX) / (wingOuterX * 2), 0, 1);
    uvArray[i * 2 + 1] = THREE.MathUtils.clamp((runwayMaxZ - z) / zSpan, 0, 1);
  }
  floorGeom.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  floorGeom.computeVertexNormals();
  floorGeom.computeBoundingBox();
  floorGeom.computeBoundingSphere();

  const danceTex = createDancefloorTexture();
  store.textures.push(danceTex);

  const floorMat = new THREE.MeshPhysicalMaterial({
    map: danceTex,
    roughness: 0.07,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.7,
  });

  const floorMesh = new THREE.Mesh(floorGeom, floorMat);
  floorMesh.name = 'dancefloor';
  floorMesh.position.y = HALL_DIMS.dancefloorTopY; // 0.004 m
  floorMesh.receiveShadow = true;

  parent.add(floorMesh);
  store.geometries.push(floorGeom);
  store.materials.push(floorMat);

  // Sleek dark-charcoal & gold perimeter trim molding around the exposed dancefloor edge
  const charcoalTrimGeoms: THREE.BufferGeometry[] = [];
  const goldTrimGeoms: THREE.BufferGeometry[] = [];

  // Exposed edge polyline from (-8, stageMeetZ(-8)) -> (-8, -13.2) -> (-5, -13.2) -> (-5, +6.8) -> (+5, +6.8) -> (+5, -13.2) -> (+8, -13.2) -> (+8, stageMeetZ(8))
  const trimSegments: Array<[[number, number], [number, number]]> = [
    [[-wingOuterX, stageMeetZ(-wingOuterX)], [-wingOuterX, wingMaxZ]],
    [[-wingOuterX, wingMaxZ], [-runwayHalfW, wingMaxZ]],
    [[-runwayHalfW, wingMaxZ], [-runwayHalfW, runwayMaxZ]],
    [[-runwayHalfW, runwayMaxZ], [runwayHalfW, runwayMaxZ]],
    [[runwayHalfW, runwayMaxZ], [runwayHalfW, wingMaxZ]],
    [[runwayHalfW, wingMaxZ], [wingOuterX, wingMaxZ]],
    [[wingOuterX, wingMaxZ], [wingOuterX, stageMeetZ(wingOuterX)]],
  ];

  for (const [[x1, z1], [x2, z2]] of trimSegments) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz) + 0.08;
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;
    const yaw = Math.atan2(dx, dz);

    // Outer charcoal bevel strip
    const darkBar = new THREE.BoxGeometry(0.11, 0.008, len);
    placeGeom(darkBar, [mx, 0.0045, mz], [0, yaw, 0]);
    charcoalTrimGeoms.push(darkBar);

    // Fine brushed-gold inlay strip along inner edge
    const goldBar = new THREE.BoxGeometry(0.025, 0.0095, len - 0.04);
    placeGeom(goldBar, [mx, 0.005, mz], [0, yaw, 0]);
    goldTrimGeoms.push(goldBar);
  }

  const charcoalTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1e1b1a,
    roughness: 0.38,
    metalness: 0.25,
  });
  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xcba562,
    roughness: 0.28,
    metalness: 0.85,
  });

  const charcoalTrimMesh = new THREE.Mesh(mergeNormalized(charcoalTrimGeoms), charcoalTrimMat);
  charcoalTrimMesh.name = 'dancefloor-charcoal-trim';
  charcoalTrimMesh.receiveShadow = true;

  const goldTrimMesh = new THREE.Mesh(mergeNormalized(goldTrimGeoms), goldTrimMat);
  goldTrimMesh.name = 'dancefloor-gold-trim';
  goldTrimMesh.receiveShadow = true;

  parent.add(charcoalTrimMesh, goldTrimMesh);
  store.geometries.push(charcoalTrimMesh.geometry, goldTrimMesh.geometry);
  store.materials.push(charcoalTrimMat, goldTrimMat);

  return floorMesh;
}

/**
 * Builds a single 3D sinusoidal pleated drapery curtain panel oriented along +Z (facing +Z in local space).
 */
function createPleatedCurtainGeometry(
  width: number,
  height: number,
  xSegs = 56,
  ySegs = 4,
): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(width, height, xSegs, ySegs);
  const pos = geom.getAttribute('position');
  const waves = 14;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const u = x / width + 0.5;
    const v = y / height + 0.5;
    // Cluster pleats subtly like bundled ballroom drapery
    const cluster = 0.72 + 0.28 * Math.cos(u * Math.PI * 6);
    const depth =
      (Math.sin(u * Math.PI * 2 * waves) * 0.055 +
        Math.sin(u * Math.PI * 2 * 3) * 0.025) *
      cluster *
      (0.75 + 0.25 * (1 - v));
    pos.setZ(i, depth);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a stepped annular arc band (used for the Art Deco medallion stepped rings and outer U-brackets).
 */
function createArcBandGeometry(
  innerR: number,
  outerR: number,
  depth: number,
  startAngle: number,
  endAngle: number,
  segments = 48,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, startAngle, endAngle, false);
  const endInX = Math.cos(endAngle) * innerR;
  const endInY = Math.sin(endAngle) * innerR;
  shape.lineTo(endInX, endInY);
  shape.absarc(0, 0, innerR, endAngle, startAngle, true);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: segments,
  });
  return geom;
}

/**
 * Adds one iconic 3D Art Deco Wall Medallion (gold disc Ø1.60m + stepped white rings + outer U-brackets)
 * into the target geometry arrays, facing inward into the hall from wallX.
 */
function appendWallMedallion(
  wallX: number,
  centerZ: number,
  inwardSign: 1 | -1,
  whiteGeoms: THREE.BufferGeometry[],
  goldGeoms: THREE.BufferGeometry[],
  darkRevealGeoms: THREE.BufferGeometry[],
): void {
  const centerY = HALL_DIMS.medallionCenterY; // 4.20 m
  const faceYaw = inwardSign > 0 ? Math.PI / 2 : -Math.PI / 2;

  // 1. Recessed brushed-gold circular disc (Ø 1.60 m -> r = 0.80 m)
  const goldDisc = new THREE.CylinderGeometry(0.80, 0.80, 0.04, 48);
  placeGeom(goldDisc, [wallX + inwardSign * 0.03, centerY, centerZ], [0, 0, Math.PI / 2]);
  goldGeoms.push(goldDisc);

  // Subtle bronze/charcoal shadow reveal ring framing the gold disc
  const revealRing = createArcBandGeometry(0.79, 0.83, 0.05, 0, Math.PI * 2, 48);
  placeGeom(revealRing, [wallX + inwardSign * 0.015, centerY, centerZ], [0, faceYaw, 0]);
  darkRevealGeoms.push(revealRing);

  // 2. Stepped white concentric circular rings (Ø 2.20 m -> r = 0.82 .. 1.10 m)
  const innerWhiteRing = createArcBandGeometry(0.82, 0.96, 0.09, 0, Math.PI * 2, 48);
  placeGeom(innerWhiteRing, [wallX + inwardSign * 0.02, centerY, centerZ], [0, faceYaw, 0]);
  whiteGeoms.push(innerWhiteRing);

  const midWhiteRing = createArcBandGeometry(0.95, 1.10, 0.14, 0, Math.PI * 2, 48);
  placeGeom(midWhiteRing, [wallX + inwardSign * 0.02, centerY, centerZ], [0, faceYaw, 0]);
  whiteGeoms.push(midWhiteRing);

  // 3. Outer sculptural U-shaped / crescent stepped relief brackets (Ø 2.90 .. 3.00 m)
  // Cradles the bottom half from -188° to +8° (open at top, matching interior photo)
  const arcStart = -Math.PI - 0.14;
  const arcEnd = 0.14;

  const outerCrescentInner = createArcBandGeometry(1.13, 1.32, 0.16, arcStart, arcEnd, 44);
  placeGeom(
    outerCrescentInner,
    [wallX + inwardSign * 0.02, centerY, centerZ],
    [0, faceYaw, 0],
  );
  whiteGeoms.push(outerCrescentInner);

  const outerCrescentStep = createArcBandGeometry(1.30, 1.47, 0.21, arcStart + 0.08, arcEnd - 0.08, 44);
  placeGeom(
    outerCrescentStep,
    [wallX + inwardSign * 0.02, centerY, centerZ],
    [0, faceYaw, 0],
  );
  whiteGeoms.push(outerCrescentStep);

  // Horizontal Art Deco stepped wing caps on left & right of the crescent arms
  for (const s of [-1, 1] as const) {
    const cap = new THREE.BoxGeometry(0.24, 0.11, 0.34);
    placeGeom(cap, [wallX + inwardSign * 0.14, centerY + 0.16, centerZ + s * 1.32]);
    whiteGeoms.push(cap);
  }
}

/**
 * Builds both symmetrical side walls (X = ±14.20 m, 8 bays × 6.00 m from Z = -23.00 to +25.00),
 * pilasters, alternating medallion & drapery bays, glowing corner window portals, and rear entrance wall (Z = +25.00).
 */
function buildWallsAndArchitecturalRelief(
  parent: THREE.Group,
  store: DisposableStore,
): void {
  const whiteGeoms: THREE.BufferGeometry[] = [];
  const creamGeoms: THREE.BufferGeometry[] = [];
  const goldGeoms: THREE.BufferGeometry[] = [];
  const darkRevealGeoms: THREE.BufferGeometry[] = [];
  const curtainGeoms: THREE.BufferGeometry[] = [];
  const windowPortalGeoms: THREE.BufferGeometry[] = [];
  const doorBronzeGeoms: THREE.BufferGeometry[] = [];
  const blackFasciaGeoms: THREE.BufferGeometry[] = [];
  const sconceGlowGeoms: THREE.BufferGeometry[] = [];

  const wallH = HALL_DIMS.wallHeight; // 8.20 m
  const ceilingH = HALL_DIMS.ceilingY; // 10.20 m
  const halfW = HALL_DIMS.halfWidth; // 14.20 m

  // 1. Structural side wall backing + upper matte-black acoustic fascia (Y = 8.20 .. 10.20 m)
  for (const side of [-1, 1] as const) {
    const backWall = new THREE.BoxGeometry(0.18, wallH + 0.15, HALL_DIMS.mainHallLength);
    placeGeom(backWall, [side * (halfW + 0.09), (wallH + 0.15) * 0.5, 1.00]);
    creamGeoms.push(backWall);

    // Matte-black upper fascia closing wall-to-truss ceiling zone
    const upperFascia = new THREE.BoxGeometry(0.22, ceilingH - wallH + 0.25, HALL_DIMS.totalDepth);
    placeGeom(
      upperFascia,
      [side * (halfW + 0.10), wallH + (ceilingH - wallH) * 0.5, -0.75],
    );
    blackFasciaGeoms.push(upperFascia);

    // Continuous top cornice molding along side wall (Y = 8.08 .. 8.32 m)
    const corniceLower = new THREE.BoxGeometry(0.20, 0.12, HALL_DIMS.mainHallLength);
    placeGeom(corniceLower, [side * (halfW - 0.06), wallH - 0.04, 1.00]);
    whiteGeoms.push(corniceLower);

    const corniceUpper = new THREE.BoxGeometry(0.28, 0.14, HALL_DIMS.mainHallLength);
    placeGeom(corniceUpper, [side * (halfW - 0.10), wallH + 0.09, 1.00]);
    whiteGeoms.push(corniceUpper);

    // Continuous baseboard plinth
    const basePlinth = new THREE.BoxGeometry(0.14, 0.22, HALL_DIMS.mainHallLength);
    placeGeom(basePlinth, [side * (halfW - 0.04), 0.11, 1.00]);
    whiteGeoms.push(basePlinth);
  }

  // 2. Pilasters from COLUMN_POSITIONS (side pilasters + rear arch entry piers)
  for (const col of COLUMN_POSITIONS) {
    if (col.kind === 'stageRear') continue; // Built by stage.ts

    const w = col.kind === 'pilaster' ? 0.55 : col.width;
    const d = col.kind === 'pilaster' ? 0.55 : col.depth;
    const h = col.kind === 'pilaster' ? 8.36 : col.height + 0.20;

    // Main shaft
    const shaft = new THREE.BoxGeometry(w, h, d);
    placeGeom(shaft, [col.x, h * 0.5, col.z]);
    whiteGeoms.push(shaft);

    // Plinth base
    const plinth = new THREE.BoxGeometry(w + 0.10, 0.28, d + 0.10);
    placeGeom(plinth, [col.x, 0.14, col.z]);
    whiteGeoms.push(plinth);

    // Stepped capital collar
    const cap = new THREE.BoxGeometry(w + 0.12, 0.24, d + 0.12);
    placeGeom(cap, [col.x, h - 0.12, col.z]);
    whiteGeoms.push(cap);
  }

  // 3. 8 Symmetrical Bays per side wall (Z = -23.00 .. +25.00, 6.00 m per bay)
  // Bay 0 = Glowing Sheer Window Portal (near stage corner)
  // Bays 1, 3, 5, 7 = Pleated Champagne Drapery Bays
  // Bays 2, 4, 6 = Warm Cream Architectural Panels with 3D Art Deco Wall Medallions
  const bayWidth = 5.45;
  for (const side of [-1, 1] as const) {
    const inwardSign: 1 | -1 = side === -1 ? 1 : -1;
    const wallX = side * halfW;
    const curtainRotY = inwardSign > 0 ? Math.PI / 2 : -Math.PI / 2;

    for (let bayIdx = 0; bayIdx < 8; bayIdx++) {
      const bayCenterZ = HALL_DIMS.prosceniumZ + (bayIdx + 0.5) * 6.0;

      if (bayIdx === 0) {
        // North-West & North-East Tall Glowing Sheer Window Portals (Z ≈ -22 .. -17)
        const windowW = 3.15;
        const windowH = 7.90;
        const winCurtain = createPleatedCurtainGeometry(windowW, windowH, 36, 4);
        placeGeom(winCurtain, [wallX + inwardSign * 0.08, 4.02, bayCenterZ], [0, curtainRotY, 0]);
        windowPortalGeoms.push(winCurtain);

        // Soft glowing window frame reveal
        const winBack = new THREE.BoxGeometry(0.05, windowH, windowW + 0.08);
        placeGeom(winBack, [wallX + inwardSign * 0.02, 4.02, bayCenterZ]);
        windowPortalGeoms.push(winBack);

        // Flanking champagne drapery strips on either side of the glowing window
        for (const endSign of [-1, 1] as const) {
          const sideDrape = createPleatedCurtainGeometry(1.12, 7.98, 16, 4);
          placeGeom(
            sideDrape,
            [wallX + inwardSign * 0.14, 4.04, bayCenterZ + endSign * 2.16],
            [0, curtainRotY, 0],
          );
          curtainGeoms.push(sideDrape);
        }

        // Top valance header
        const valance = new THREE.BoxGeometry(0.22, 0.42, bayWidth);
        placeGeom(valance, [wallX + inwardSign * 0.14, 7.94, bayCenterZ]);
        creamGeoms.push(valance);
      } else if (bayIdx % 2 === 1) {
        // Drapery Bay: full-width sinusoidal pleated champagne/ivory velvet curtains + valance
        const drape = createPleatedCurtainGeometry(bayWidth, 7.96, 60, 4);
        placeGeom(drape, [wallX + inwardSign * 0.12, 4.03, bayCenterZ], [0, curtainRotY, 0]);
        curtainGeoms.push(drape);

        const valance = new THREE.BoxGeometry(0.24, 0.48, bayWidth);
        placeGeom(valance, [wallX + inwardSign * 0.14, 7.92, bayCenterZ]);
        creamGeoms.push(valance);
      } else {
        // Medallion Bay: cream fluted panel + upper drapery swag border + 3D Art Deco Medallion
        const panel = new THREE.BoxGeometry(0.08, 7.95, bayWidth);
        placeGeom(panel, [wallX + inwardSign * 0.02, 4.02, bayCenterZ]);
        creamGeoms.push(panel);

        // Subtle vertical architectural molding trim strips flanking the medallion
        for (const zOff of [-2.40, -1.85, 1.85, 2.40]) {
          const rib = new THREE.BoxGeometry(0.05, 7.80, 0.07);
          placeGeom(rib, [wallX + inwardSign * 0.06, 4.00, bayCenterZ + zOff]);
          whiteGeoms.push(rib);
        }

        // Soft upper valance trim (visible above medallions in photo)
        const upperValance = createPleatedCurtainGeometry(bayWidth, 1.35, 44, 2);
        placeGeom(
          upperValance,
          [wallX + inwardSign * 0.10, 7.38, bayCenterZ],
          [0, curtainRotY, 0],
        );
        curtainGeoms.push(upperValance);

        appendWallMedallion(
          wallX + inwardSign * 0.04,
          bayCenterZ,
          inwardSign,
          whiteGeoms,
          goldGeoms,
          darkRevealGeoms,
        );
      }
    }
  }

  // 4. Rear Entrance Wall (Z = +25.00 m, X = -14.20 .. +14.20 m, Y = 0 .. 8.50 m)
  const rearZ = HALL_DIMS.rearWallZ; // +25.00
  const rearWallH = 8.50;

  const rearBackWall = new THREE.BoxGeometry(HALL_DIMS.width + 0.40, rearWallH, 0.24);
  placeGeom(rearBackWall, [0, rearWallH * 0.5, rearZ + 0.12]);
  creamGeoms.push(rearBackWall);

  // Upper matte-black fascia from Y = 8.50 .. 10.20 m
  const rearBlackFascia = new THREE.BoxGeometry(
    HALL_DIMS.width + 0.40,
    ceilingH - rearWallH + 0.25,
    0.26,
  );
  placeGeom(rearBlackFascia, [0, rearWallH + (ceilingH - rearWallH) * 0.5, rearZ + 0.12]);
  blackFasciaGeoms.push(rearBlackFascia);

  // Rear wall top cornice & baseboard
  const rearCornice = new THREE.BoxGeometry(HALL_DIMS.width, 0.24, 0.30);
  placeGeom(rearCornice, [0, rearWallH - 0.10, rearZ - 0.10]);
  whiteGeoms.push(rearCornice);

  const rearBaseboard = new THREE.BoxGeometry(HALL_DIMS.width, 0.22, 0.14);
  placeGeom(rearBaseboard, [0, 0.11, rearZ - 0.04]);
  whiteGeoms.push(rearBaseboard);

  // Rear architectural pilasters at X = ±9.50 m (aligning with wing aisle & framing grand doors)
  for (const px of [-9.50, 9.50] as const) {
    const rPilaster = new THREE.BoxGeometry(0.55, rearWallH, 0.45);
    placeGeom(rPilaster, [px, rearWallH * 0.5, rearZ - 0.12]);
    whiteGeoms.push(rPilaster);

    const rPlinth = new THREE.BoxGeometry(0.65, 0.28, 0.55);
    placeGeom(rPlinth, [px, 0.14, rearZ - 0.12]);
    whiteGeoms.push(rPlinth);

    const rCap = new THREE.BoxGeometry(0.67, 0.24, 0.57);
    placeGeom(rCap, [px, rearWallH - 0.12, rearZ - 0.12]);
    whiteGeoms.push(rCap);
  }

  // Outer rear bays (X = ±11.85 m): pleated champagne drapery panels
  for (const side of [-1, 1] as const) {
    const outerDrape = createPleatedCurtainGeometry(4.15, 8.05, 44, 4);
    placeGeom(outerDrape, [side * 11.85, 4.10, rearZ - 0.12], [0, Math.PI, 0]);
    curtainGeoms.push(outerDrape);
  }

  // Grand double dark-bronze / champagne entrance doors flanking the semicircular arch zone (X = ±7.225 m)
  for (const side of [-1, 1] as const) {
    const doorX = side * 7.225;
    const doorW = 2.30;
    const doorH = 3.60;

    // Stepped white & gold portal surround
    const frameOuter = new THREE.BoxGeometry(doorW + 0.56, doorH + 0.42, 0.22);
    placeGeom(frameOuter, [doorX, (doorH + 0.42) * 0.5, rearZ - 0.08]);
    whiteGeoms.push(frameOuter);

    const goldPortalTrim = new THREE.BoxGeometry(doorW + 0.22, doorH + 0.16, 0.24);
    placeGeom(goldPortalTrim, [doorX, (doorH + 0.16) * 0.5, rearZ - 0.09]);
    goldGeoms.push(goldPortalTrim);

    // Double dark-bronze door leaves
    for (const leafSide of [-1, 1] as const) {
      const leafX = doorX + leafSide * (doorW * 0.25 + 0.015);
      const leaf = new THREE.BoxGeometry(doorW * 0.48, doorH, 0.12);
      placeGeom(leaf, [leafX, doorH * 0.5, rearZ - 0.15]);
      doorBronzeGeoms.push(leaf);

      // Brushed champagne-gold geometric frame inlay & vertical pull handle
      const inlay = new THREE.BoxGeometry(doorW * 0.34, doorH - 0.55, 0.03);
      placeGeom(inlay, [leafX, doorH * 0.52, rearZ - 0.215]);
      goldGeoms.push(inlay);

      const innerDark = new THREE.BoxGeometry(doorW * 0.28, doorH - 0.72, 0.04);
      placeGeom(innerDark, [leafX, doorH * 0.52, rearZ - 0.225]);
      doorBronzeGeoms.push(innerDark);

      const handle = new THREE.CylinderGeometry(0.018, 0.018, 0.85, 12);
      placeGeom(handle, [doorX + leafSide * 0.14, 1.35, rearZ - 0.26]);
      goldGeoms.push(handle);
    }

    // Transom / pediment cream panel above door (Y = 4.02 .. 8.20 m)
    const upperPanel = new THREE.BoxGeometry(2.80, 3.80, 0.10);
    placeGeom(upperPanel, [doorX, 6.05, rearZ - 0.06]);
    creamGeoms.push(upperPanel);

    // Tall Art Deco entrance wall sconces flanking each grand door
    for (const sconceSide of [-1, 1] as const) {
      const sx = doorX + sconceSide * 1.56;
      const backplate = new THREE.BoxGeometry(0.16, 1.15, 0.06);
      placeGeom(backplate, [sx, 2.75, rearZ - 0.06]);
      goldGeoms.push(backplate);

      const shade = new THREE.CylinderGeometry(0.065, 0.055, 0.92, 14);
      placeGeom(shade, [sx, 2.75, rearZ - 0.14]);
      sconceGlowGeoms.push(shade);
    }
  }

  // Central semicircular arch zone focal wall (X = -4.95 .. +4.95 m, Z = +25.00 m)
  // Framing arch relief & central Art Deco crest behind VIP tables #59-61
  const archCenterPanel = new THREE.BoxGeometry(8.90, 7.90, 0.12);
  placeGeom(archCenterPanel, [0, 4.10, rearZ - 0.04]);
  creamGeoms.push(archCenterPanel);

  // Decorative recessed champagne-gold Art Deco crest & stepped white frame at center rear
  const centerCrestDisc = new THREE.CylinderGeometry(0.95, 0.95, 0.05, 48);
  placeGeom(centerCrestDisc, [0, 4.45, rearZ - 0.11], [Math.PI / 2, 0, 0]);
  goldGeoms.push(centerCrestDisc);

  const centerCrestRing = createArcBandGeometry(0.97, 1.24, 0.12, 0, Math.PI * 2, 48);
  placeGeom(centerCrestRing, [0, 4.45, rearZ - 0.14], [0, Math.PI, 0]);
  whiteGeoms.push(centerCrestRing);

  // Tall sconces on the inner faces of the arch piers (X = ±4.55, Z = +24.82)
  for (const side of [-1, 1] as const) {
    const sx = side * 4.42;
    const backplate = new THREE.BoxGeometry(0.18, 1.25, 0.06);
    placeGeom(backplate, [sx, 2.85, rearZ - 0.08]);
    goldGeoms.push(backplate);

    const shade = new THREE.CylinderGeometry(0.07, 0.058, 0.98, 14);
    placeGeom(shade, [sx, 2.85, rearZ - 0.16]);
    sconceGlowGeoms.push(shade);
  }

  // 5. Merge and create materials for ultra-low draw calls
  const curtainTex = createCurtainTexture();
  curtainTex.repeat.set(3, 1);
  store.textures.push(curtainTex);

  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xf4efe6,
    roughness: 0.62,
    metalness: 0.02,
  });
  const creamMat = new THREE.MeshStandardMaterial({
    color: 0xe5dccf,
    roughness: 0.72,
    metalness: 0.02,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd0a960,
    roughness: 0.30,
    metalness: 0.80,
  });
  const darkRevealMat = new THREE.MeshStandardMaterial({
    color: 0x3b332b,
    roughness: 0.65,
    metalness: 0.25,
  });
  const curtainMat = new THREE.MeshStandardMaterial({
    map: curtainTex,
    color: 0xdfd4c3,
    roughness: 0.84,
    metalness: 0.01,
    side: THREE.DoubleSide,
  });
  const windowPortalMat = new THREE.MeshStandardMaterial({
    map: curtainTex,
    color: 0xfff8ec,
    emissive: 0xfff5e4,
    emissiveIntensity: 0.45,
    roughness: 0.68,
    side: THREE.DoubleSide,
  });
  const doorBronzeMat = new THREE.MeshStandardMaterial({
    color: 0x3a2f27,
    roughness: 0.36,
    metalness: 0.65,
  });
  const blackFasciaMat = new THREE.MeshStandardMaterial({
    color: 0x111113,
    roughness: 0.88,
    metalness: 0.08,
  });
  const sconceGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff4df,
    emissive: 0xffdea6,
    emissiveIntensity: 1.35,
    roughness: 0.32,
  });

  const entries: Array<[string, THREE.BufferGeometry[], THREE.Material, boolean, boolean]> = [
    ['walls-white-pilasters-medallions', whiteGeoms, whiteMat, true, true],
    ['walls-cream-panels', creamGeoms, creamMat, false, true],
    ['walls-gold-medallions-trim', goldGeoms, goldMat, false, true],
    ['walls-dark-reveals', darkRevealGeoms, darkRevealMat, false, true],
    ['walls-pleated-curtains', curtainGeoms, curtainMat, true, true],
    ['walls-glowing-window-portals', windowPortalGeoms, windowPortalMat, false, false],
    ['rear-bronze-entrance-doors', doorBronzeGeoms, doorBronzeMat, true, true],
    ['walls-upper-black-fascia', blackFasciaGeoms, blackFasciaMat, false, false],
    ['rear-entrance-sconces', sconceGlowGeoms, sconceGlowMat, false, false],
  ];

  for (const [name, geoms, mat, castShadow, receiveShadow] of entries) {
    if (geoms.length === 0) continue;
    const merged = mergeNormalized(geoms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    parent.add(mesh);
    store.geometries.push(merged);
    store.materials.push(mat);
  }
}

/**
 * Builds a clean 1.75 m tall architectural human silhouette geometry (feet at Y = 0.00, crown at Y = 1.75 m).
 */
function buildHumanSilhouetteGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Ground scale ring
  const ring = new THREE.RingGeometry(0.24, 0.28, 24);
  ring.rotateX(-Math.PI / 2);
  placeGeom(ring, [0, 0.006, 0]);
  parts.push(ring);

  // Legs (Y = 0.00 .. 0.84)
  for (const sx of [-0.085, 0.085]) {
    const leg = new THREE.CylinderGeometry(0.058, 0.044, 0.84, 12);
    placeGeom(leg, [sx, 0.42, 0]);
    parts.push(leg);
  }

  // Pelvis / hips (Y = 0.80 .. 0.96)
  const hips = new THREE.CylinderGeometry(0.145, 0.135, 0.16, 16);
  placeGeom(hips, [0, 0.88, 0], [0, 0, 0], [1.0, 1.0, 0.68]);
  parts.push(hips);

  // Torso (Y = 0.94 .. 1.44)
  const torso = new THREE.CylinderGeometry(0.185, 0.135, 0.50, 16);
  placeGeom(torso, [0, 1.19, 0], [0, 0, 0], [1.0, 1.0, 0.65]);
  parts.push(torso);

  // Soft shoulders cap
  const shoulders = new THREE.SphereGeometry(0.185, 16, 10);
  placeGeom(shoulders, [0, 1.41, 0], [0, 0, 0], [1.06, 0.35, 0.62]);
  parts.push(shoulders);

  // Arms (Y = 0.92 .. 1.41)
  for (const sx of [-0.215, 0.215]) {
    const arm = new THREE.CylinderGeometry(0.044, 0.034, 0.50, 10);
    placeGeom(arm, [sx, 1.16, 0], [0, 0, sx < 0 ? 0.07 : -0.07]);
    parts.push(arm);
  }

  // Neck (Y = 1.44 .. 1.53)
  const neck = new THREE.CylinderGeometry(0.052, 0.058, 0.09, 12);
  placeGeom(neck, [0, 1.485, 0]);
  parts.push(neck);

  // Smooth ovoid head (top exactly at Y = 1.75 m -> center 1.635, radiusY 0.115)
  const head = new THREE.SphereGeometry(0.105, 16, 14);
  placeGeom(head, [0, 1.635, 0], [0, 0, 0], [0.92, 1.095, 0.98]);
  parts.push(head);

  return mergeNormalized(parts);
}

/**
 * Builds the toggleable 6 semi-translucent champagne-pearl 1.75 m architectural human silhouettes.
 */
function buildScaleHumans(
  scaleHumansGroup: THREE.Group,
  store: DisposableStore,
): void {
  const humanGeom = buildHumanSilhouetteGeometry();
  const humanMat = new THREE.MeshPhysicalMaterial({
    color: 0xf2e6cf,
    emissive: 0xd6bd91,
    emissiveIntensity: 0.24,
    roughness: 0.35,
    metalness: 0.08,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });

  // 6 key scale reference points across dancefloor, seating, stage, wall medallion & entrance
  const placements: ReadonlyArray<{ pos: [number, number, number]; rotY: number; name: string }> = [
    { pos: [0.0, 0.0, -4.0], rotY: 0.25, name: 'scale-human-dancefloor' },
    { pos: [-4.5, 0.0, 10.0], rotY: 0.65, name: 'scale-human-foreground-table' },
    { pos: [0.0, HALL_DIMS.stageHeight, -21.5], rotY: 0.0, name: 'scale-human-stage' },
    { pos: [-13.1, 0.0, -2.0], rotY: Math.PI / 2, name: 'scale-human-left-wall' },
    { pos: [0.0, 0.0, 23.5], rotY: Math.PI, name: 'scale-human-entrance' },
    { pos: [-13.1, 0.0, -8.0], rotY: Math.PI / 2, name: 'scale-human-medallion' },
  ];

  const instanced = new THREE.InstancedMesh(humanGeom, humanMat, placements.length);
  instanced.name = 'scale-humans-instanced';
  const dummy = new THREE.Object3D();

  placements.forEach((p, idx) => {
    dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
    dummy.rotation.set(0, p.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    instanced.setMatrixAt(idx, dummy.matrix);
  });

  instanced.instanceMatrix.needsUpdate = true;
  instanced.computeBoundingSphere();

  scaleHumansGroup.add(instanced);
  store.geometries.push(humanGeom);
  store.materials.push(humanMat);
}

/**
 * Creates a crisp high-contrast architectural canvas badge sprite for dimension labels.
 */
function createDimensionLabelSprite(
  text: string,
  scaleX: number,
  scaleY: number,
  store: DisposableStore,
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context for dimension label sprite');
  }

  // Dark glass capsule with brushed-gold border
  const r = 34;
  const pad = 10;
  const w = canvas.width - pad * 2;
  const h = canvas.height - pad * 2;

  ctx.fillStyle = 'rgba(18, 16, 15, 0.86)';
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, r);
  ctx.fill();

  ctx.strokeStyle = 'rgba(222, 186, 118, 0.92)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, r);
  ctx.stroke();

  ctx.fillStyle = '#f8f1e4';
  ctx.font = '600 40px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.5 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  store.textures.push(tex);

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  store.materials.push(mat);

  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scaleX, scaleY, 1);
  sprite.renderOrder = 20;
  return sprite;
}

/**
 * Builds 3D dimension guide lines, end-ticks, and floating Russian metric labels.
 */
function buildDimensionsOverlay(
  dimensionsGroup: THREE.Group,
  store: DisposableStore,
): void {
  const linePoints: number[] = [];

  const addSegmentWithTicks = (
    a: [number, number, number],
    b: [number, number, number],
    tickDir: [number, number, number],
    tickLen = 0.38,
  ) => {
    linePoints.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    // Start & end ticks
    linePoints.push(
      a[0] - tickDir[0] * tickLen,
      a[1] - tickDir[1] * tickLen,
      a[2] - tickDir[2] * tickLen,
      a[0] + tickDir[0] * tickLen,
      a[1] + tickDir[1] * tickLen,
      a[2] + tickDir[2] * tickLen,
    );
    linePoints.push(
      b[0] - tickDir[0] * tickLen,
      b[1] - tickDir[1] * tickLen,
      b[2] - tickDir[2] * tickLen,
      b[0] + tickDir[0] * tickLen,
      b[1] + tickDir[1] * tickLen,
      b[2] + tickDir[2] * tickLen,
    );
  };

  // 1. Hall width: 28.4 м (X = -14.20 .. +14.20 at Y = 0.25, Z = +1.50)
  addSegmentWithTicks([-14.20, 0.25, 1.50], [14.20, 0.25, 1.50], [0, 0, 1], 0.45);
  const widthLabel = createDimensionLabelSprite('28.4 м (ширина зала)', 4.2, 0.95, store);
  widthLabel.position.set(0, 0.95, 1.50);
  dimensionsGroup.add(widthLabel);

  // 2. Main hall length: 48.0 м (Z = -23.00 .. +25.00 at Y = 0.25, X = -5.35)
  addSegmentWithTicks([-5.35, 0.25, -23.00], [-5.35, 0.25, 25.00], [1, 0, 0], 0.45);
  const lengthLabel = createDimensionLabelSprite('48.0 м (основной зал)', 4.3, 0.95, store);
  lengthLabel.position.set(-5.35, 0.95, 1.00);
  dimensionsGroup.add(lengthLabel);

  // 3. Ceiling height: 10.2 м (Y = 0.00 .. 10.20 at X = -13.55, Z = -5.00)
  addSegmentWithTicks([-13.55, 0.02, -5.00], [-13.55, 10.20, -5.00], [0, 0, 1], 0.40);
  const heightLabel = createDimensionLabelSprite('10.2 м (высота потолка)', 4.4, 0.96, store);
  heightLabel.position.set(-12.20, 5.10, -5.00);
  dimensionsGroup.add(heightLabel);

  // 4. Dancefloor area badge: Танцпол ~307 м²
  addSegmentWithTicks([-5.00, 0.06, -6.00], [5.00, 0.06, -6.00], [0, 0, 1], 0.28);
  const danceLabel = createDimensionLabelSprite('Танцпол ~307 м²', 3.7, 0.85, store);
  danceLabel.position.set(0, 1.35, -6.00);
  dimensionsGroup.add(danceLabel);

  // 5. Stage height: Сцена +1.05 м at front apex (0, 0..1.05, -18.12)
  addSegmentWithTicks([0, 0.02, -18.12], [0, 1.05, -18.12], [1, 0, 0], 0.32);
  const stageLabel = createDimensionLabelSprite('Сцена +1.05 м', 3.4, 0.80, store);
  stageLabel.position.set(0, 1.55, -17.65);
  dimensionsGroup.add(stageLabel);

  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePoints, 3));
  lineGeom.computeBoundingSphere();

  const lineMat = new THREE.LineBasicMaterial({
    color: 0xf1cc82,
    transparent: true,
    opacity: 0.92,
  });

  const lines = new THREE.LineSegments(lineGeom, lineMat);
  lines.name = 'dimensions-lines';
  lines.renderOrder = 15;

  dimensionsGroup.add(lines);
  store.geometries.push(lineGeom);
  store.materials.push(lineMat);
}

/**
 * Builds the architectural shell of Adana Banquet Hall:
 * Art Deco carpet, ~307 m² glossy marble dancefloor, symmetrical side walls with pilasters,
 * 3D Art Deco medallions, pleated velvet curtains, glowing corner window portals, rear entrance wall,
 * plus toggleable 1.75 m human silhouettes and 3D dimension lines.
 */
export function buildHallShell(scene: THREE.Scene): HallShellResult {
  const group = new THREE.Group();
  group.name = 'adana-hall-shell';

  const scaleHumansGroup = new THREE.Group();
  scaleHumansGroup.name = 'scale-humans-group';
  scaleHumansGroup.visible = false;

  const dimensionsGroup = new THREE.Group();
  dimensionsGroup.name = 'dimensions-group';
  dimensionsGroup.visible = false;

  const store: DisposableStore = {
    geometries: [],
    materials: [],
    textures: [],
  };

  const carpetMesh = buildCarpetFloor(group, store);
  const dancefloorMesh = buildDancefloor(group, store);
  buildWallsAndArchitecturalRelief(group, store);
  buildScaleHumans(scaleHumansGroup, store);
  buildDimensionsOverlay(dimensionsGroup, store);

  group.add(scaleHumansGroup, dimensionsGroup);
  scene.add(group);

  const floorMeshes: THREE.Object3D[] = [carpetMesh, dancefloorMesh];

  const setShowHumans = (visible: boolean): void => {
    scaleHumansGroup.visible = visible;
  };

  const setShowDimensions = (visible: boolean): void => {
    dimensionsGroup.visible = visible;
  };

  const dispose = (): void => {
    scene.remove(group);
    for (const g of store.geometries) g.dispose();
    for (const m of store.materials) m.dispose();
    for (const t of store.textures) t.dispose();
  };

  return {
    group,
    floorMeshes,
    scaleHumansGroup,
    dimensionsGroup,
    setShowHumans,
    setShowDimensions,
    dispose,
  };
}
