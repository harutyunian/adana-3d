import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { buildChairAssetBundle } from '../assets/chairs';
import { buildTableAssetBundles, buildWelcomeFloralTable } from '../assets/tables';
import {
  HALL_DIMS,
  TABLE_LAYOUT_PHOTO,
  TABLE_LAYOUT_PLAN,
  computeChairSlotsForTable,
} from '../config/hallSpec';
import type {
  ChairAssetBundle,
  ChairSlot,
  LayoutMode,
  SeatingLayoutResult,
  TableAssetBundle,
  TableShape,
  TableSpec,
} from '../types/assets';

interface DisposableRegistry {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  instancedMeshes: THREE.InstancedMesh[];
}

interface ModeBuildOutput {
  group: THREE.Group;
  pickables: THREE.Object3D[];
  tableMap: Map<number, TableSpec>;
  chairCount: number;
}

/**
 * Normalizes and merges a list of geometries into a single non-indexed BufferGeometry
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
 * Builds a U-shaped rectangular strip along the rear VIP entrance arch:
 * straight legs from `straightStartZ` to `straightEndZ` at `X = ±radius`,
 * joined by a smooth semicircle of `radius` centered at `(0, straightEndZ)`.
 */
function buildUPathStripGeometry(
  centerRadius: number,
  halfWidth: number,
  yBottom: number,
  yTop: number,
  straightStartZ: number,
  straightEndZ: number,
  arcSegments = 64,
): THREE.BufferGeometry {
  const pathPoints: Array<{ x: number; z: number; nx: number; nz: number; dist: number }> = [];
  let accumDist = 0;

  const pushPoint = (x: number, z: number, nx: number, nz: number) => {
    if (pathPoints.length > 0) {
      const prev = pathPoints[pathPoints.length - 1];
      accumDist += Math.hypot(x - prev.x, z - prev.z);
    }
    pathPoints.push({ x, z, nx, nz, dist: accumDist });
  };

  // Left straight leg: rear wall -> spring point
  const legSteps = 6;
  for (let i = 0; i <= legSteps; i++) {
    const t = i / legSteps;
    const z = THREE.MathUtils.lerp(straightStartZ, straightEndZ, t);
    pushPoint(-centerRadius, z, -1, 0);
  }

  // Semicircular arc: (-R, springZ) -> (0, springZ - R) -> (+R, springZ)
  for (let i = 1; i < arcSegments; i++) {
    const theta = Math.PI + (i / arcSegments) * Math.PI;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    pushPoint(centerRadius * c, straightEndZ + centerRadius * s, c, s);
  }

  // Right straight leg: spring point -> rear wall
  for (let i = 0; i <= legSteps; i++) {
    const t = i / legSteps;
    const z = THREE.MathUtils.lerp(straightEndZ, straightStartZ, t);
    pushPoint(centerRadius, z, 1, 0);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    u0: number,
    u1: number,
  ) => {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    uvs.push(u0, 0, u1, 0, u0, 1, u1, 1);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };

  for (let i = 0; i < pathPoints.length - 1; i++) {
    const p0 = pathPoints[i];
    const p1 = pathPoints[i + 1];

    const p0InX = p0.x - p0.nx * halfWidth;
    const p0InZ = p0.z - p0.nz * halfWidth;
    const p0OutX = p0.x + p0.nx * halfWidth;
    const p0OutZ = p0.z + p0.nz * halfWidth;

    const p1InX = p1.x - p1.nx * halfWidth;
    const p1InZ = p1.z - p1.nz * halfWidth;
    const p1OutX = p1.x + p1.nx * halfWidth;
    const p1OutZ = p1.z + p1.nz * halfWidth;

    const u0 = p0.dist * 0.5;
    const u1 = p1.dist * 0.5;

    // Top face (+Y)
    pushQuad(
      [p0InX, yTop, p0InZ],
      [p0OutX, yTop, p0OutZ],
      [p1InX, yTop, p1InZ],
      [p1OutX, yTop, p1OutZ],
      u0,
      u1,
    );

    // Outer wall
    pushQuad(
      [p0OutX, yTop, p0OutZ],
      [p0OutX, yBottom, p0OutZ],
      [p1OutX, yTop, p1OutZ],
      [p1OutX, yBottom, p1OutZ],
      u0,
      u1,
    );

    // Inner wall
    pushQuad(
      [p0InX, yBottom, p0InZ],
      [p0InX, yTop, p0InZ],
      [p1InX, yBottom, p1InZ],
      [p1InX, yTop, p1InZ],
      u0,
      u1,
    );
  }

  // End caps at Z = straightStartZ
  const first = pathPoints[0];
  pushQuad(
    [first.x - first.nx * halfWidth, yBottom, first.z - first.nz * halfWidth],
    [first.x + first.nx * halfWidth, yBottom, first.z + first.nz * halfWidth],
    [first.x - first.nx * halfWidth, yTop, first.z - first.nz * halfWidth],
    [first.x + first.nx * halfWidth, yTop, first.z + first.nz * halfWidth],
    0,
    1,
  );

  const last = pathPoints[pathPoints.length - 1];
  pushQuad(
    [last.x + last.nx * halfWidth, yBottom, last.z + last.nz * halfWidth],
    [last.x - last.nx * halfWidth, yBottom, last.z - last.nz * halfWidth],
    [last.x + last.nx * halfWidth, yTop, last.z + last.nz * halfWidth],
    [last.x - last.nx * halfWidth, yTop, last.z - last.nz * halfWidth],
    0,
    1,
  );

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the crisp double semicircular VIP arch floor border in ivory marble + brushed gold
 * matching the architectural floor plan (`X = ±4.95 m` from `Z = +25.00` to `+21.20`,
 * semicircular apex at `Z = +16.25`).
 */
function buildVipArchFloorTrim(
  parent: THREE.Group,
  disposables: DisposableRegistry,
): void {
  const archGroup = new THREE.Group();
  archGroup.name = 'vip-arch-floor-trim';

  const ivoryMarbleMat = new THREE.MeshStandardMaterial({
    color: 0xece6da,
    roughness: 0.24,
    metalness: 0.04,
  });

  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xcba662,
    roughness: 0.26,
    metalness: 0.86,
  });

  disposables.materials.push(ivoryMarbleMat, goldTrimMat);

  const straightStartZ = HALL_DIMS.archStraightStartZ; // 25.00
  const straightEndZ = HALL_DIMS.archStraightEndZ; // 21.20
  const outerR = HALL_DIMS.archRadius; // 4.95 (peaks at Z = 16.25)
  const innerR = 4.42; // concentric inner band (peaks at Z = 16.78)

  const marbleGeoms: THREE.BufferGeometry[] = [
    // Outer ivory marble arch band
    buildUPathStripGeometry(outerR, 0.10, 0.004, 0.014, straightStartZ, straightEndZ, 72),
    // Inner ivory marble arch band
    buildUPathStripGeometry(innerR, 0.08, 0.004, 0.014, straightStartZ, straightEndZ, 68),
  ];

  // Subtle threshold marble sill linking the legs at the rear entrance doorway
  const sillGeom = new THREE.BoxGeometry(outerR * 2 + 0.24, 0.009, 0.22);
  sillGeom.translate(0, 0.0085, straightStartZ - 0.11);
  marbleGeoms.push(sillGeom);

  const mergedMarble = mergeNormalized(marbleGeoms);
  disposables.geometries.push(mergedMarble);

  const marbleMesh = new THREE.Mesh(mergedMarble, ivoryMarbleMat);
  marbleMesh.name = 'vip-arch-ivory-marble';
  marbleMesh.receiveShadow = true;
  marbleMesh.castShadow = false;
  archGroup.add(marbleMesh);

  // Crisp brushed-gold edge rails flanking both marble bands
  const goldGeoms: THREE.BufferGeometry[] = [
    buildUPathStripGeometry(outerR + 0.112, 0.012, 0.004, 0.017, straightStartZ, straightEndZ, 72),
    buildUPathStripGeometry(outerR - 0.112, 0.012, 0.004, 0.017, straightStartZ, straightEndZ, 72),
    buildUPathStripGeometry(innerR + 0.092, 0.012, 0.004, 0.017, straightStartZ, straightEndZ, 68),
    buildUPathStripGeometry(innerR - 0.092, 0.012, 0.004, 0.017, straightStartZ, straightEndZ, 68),
  ];

  // Brushed gold threshold strip along the entrance sill
  const sillGoldGeom = new THREE.BoxGeometry(innerR * 2 - 0.20, 0.011, 0.024);
  sillGoldGeom.translate(0, 0.0095, straightStartZ - 0.21);
  goldGeoms.push(sillGoldGeom);

  const mergedGold = mergeNormalized(goldGeoms);
  disposables.geometries.push(mergedGold);

  const goldMesh = new THREE.Mesh(mergedGold, goldTrimMat);
  goldMesh.name = 'vip-arch-gold-trim';
  goldMesh.receiveShadow = true;
  goldMesh.castShadow = false;
  archGroup.add(goldMesh);

  parent.add(archGroup);
}

/**
 * Builds a constant-width flat superellipse ring geometry in the XZ plane for table selection highlights.
 */
function buildSuperellipseRingGeometry(
  rx: number,
  rz: number,
  exponent: number,
  bandWidth: number,
  segments = 72,
): THREE.BufferGeometry {
  const outerPts: Array<{ x: number; z: number }> = [];
  const innerPts: Array<{ x: number; z: number }> = [];

  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const px = rx * Math.sign(c) * Math.pow(Math.abs(c), 2 / exponent);
    const pz = rz * Math.sign(s) * Math.pow(Math.abs(s), 2 / exponent);

    // Outward 2D normal computed by central difference along curve
    const dt = 0.002;
    const c1 = Math.cos(theta - dt);
    const s1 = Math.sin(theta - dt);
    const x1 = rx * Math.sign(c1) * Math.pow(Math.abs(c1), 2 / exponent);
    const z1 = rz * Math.sign(s1) * Math.pow(Math.abs(s1), 2 / exponent);

    const c2 = Math.cos(theta + dt);
    const s2 = Math.sin(theta + dt);
    const x2 = rx * Math.sign(c2) * Math.pow(Math.abs(c2), 2 / exponent);
    const z2 = rz * Math.sign(s2) * Math.pow(Math.abs(s2), 2 / exponent);

    let nx = z2 - z1;
    let nz = -(x2 - x1);
    if (nx * px + nz * pz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;

    const half = bandWidth * 0.5;
    outerPts.push({ x: px + nx * half, z: pz + nz * half });
    innerPts.push({ x: px - nx * half, z: pz - nz * half });
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    positions.push(innerPts[i].x, 0, innerPts[i].z);
    positions.push(outerPts[i].x, 0, outerPts[i].z);
    uvs.push(u, 0, u, 1);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Instantiates all tables (grouped by shape) and chairs (2 InstancedMeshes total),
 * plus layer-1 raycast proxy meshes for a seating layout mode.
 */
function buildLayoutModeGroup(
  mode: LayoutMode,
  tables: readonly TableSpec[],
  tableBundles: Record<TableShape, TableAssetBundle>,
  chairBundle: ChairAssetBundle,
  proxyGeometry: THREE.BufferGeometry,
  proxyMaterial: THREE.Material,
  disposables: DisposableRegistry,
): ModeBuildOutput {
  const modeGroup = new THREE.Group();
  modeGroup.name = `seating-${mode}-group`;

  const byShape: Record<TableShape, TableSpec[]> = {
    rect36: [],
    oval18: [],
    oval8: [],
    round12: [],
  };
  const tableMap = new Map<number, TableSpec>();
  const allChairSlots: ChairSlot[] = [];

  for (const table of tables) {
    byShape[table.shape].push(table);
    tableMap.set(table.id, table);
    const slots = computeChairSlotsForTable(table);
    for (const slot of slots) {
      allChairSlots.push(slot);
    }
  }

  const dummyMatrix = new THREE.Matrix4();
  const posVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scaleVec = new THREE.Vector3(1, 1, 1);

  // 1. Instance all table parts per TableShape
  const shapes: TableShape[] = ['rect36', 'oval18', 'oval8', 'round12'];
  for (const shape of shapes) {
    const shapeTables = byShape[shape];
    if (shapeTables.length === 0) {
      continue;
    }

    const bundle = tableBundles[shape];
    for (const part of bundle.parts) {
      const inst = new THREE.InstancedMesh(part.geometry, part.material, shapeTables.length);
      inst.name = `${mode}-${shape}-${part.name}`;
      inst.castShadow = part.castShadow ?? true;
      inst.receiveShadow = part.receiveShadow ?? true;

      for (let i = 0; i < shapeTables.length; i++) {
        const t = shapeTables[i];
        posVec.set(t.x, 0, t.z);
        euler.set(0, t.rotationY, 0);
        quat.setFromEuler(euler);
        dummyMatrix.compose(posVec, quat, scaleVec);
        inst.setMatrixAt(i, dummyMatrix);
      }

      inst.instanceMatrix.needsUpdate = true;
      inst.updateMatrix();
      inst.computeBoundingSphere();

      disposables.instancedMeshes.push(inst);
      modeGroup.add(inst);
    }
  }

  // 2. Instance all chairs across strictly 2 InstancedMesh calls (velvet + goldFrame)
  const velvetInstanced = new THREE.InstancedMesh(
    chairBundle.velvetGeometry,
    chairBundle.velvetMaterial,
    allChairSlots.length,
  );
  velvetInstanced.name = `${mode}-chairs-velvet`;
  velvetInstanced.castShadow = true;
  velvetInstanced.receiveShadow = true;

  const goldInstanced = new THREE.InstancedMesh(
    chairBundle.goldFrameGeometry,
    chairBundle.goldFrameMaterial,
    allChairSlots.length,
  );
  goldInstanced.name = `${mode}-chairs-gold`;
  goldInstanced.castShadow = true;
  goldInstanced.receiveShadow = true;

  for (let i = 0; i < allChairSlots.length; i++) {
    const slot = allChairSlots[i];
    posVec.set(slot.x, 0, slot.z);
    euler.set(0, slot.rotationY, 0);
    quat.setFromEuler(euler);
    dummyMatrix.compose(posVec, quat, scaleVec);
    velvetInstanced.setMatrixAt(i, dummyMatrix);
    goldInstanced.setMatrixAt(i, dummyMatrix);
  }

  velvetInstanced.instanceMatrix.needsUpdate = true;
  velvetInstanced.updateMatrix();
  velvetInstanced.computeBoundingSphere();

  goldInstanced.instanceMatrix.needsUpdate = true;
  goldInstanced.updateMatrix();
  goldInstanced.computeBoundingSphere();

  disposables.instancedMeshes.push(velvetInstanced, goldInstanced);
  modeGroup.add(velvetInstanced, goldInstanced);

  // 3. Create lightweight raycast proxy meshes on picking layer 1
  const pickables: THREE.Object3D[] = [];
  for (const table of tables) {
    const proxy = new THREE.Mesh(proxyGeometry, proxyMaterial);
    proxy.name = `${mode}-table-proxy-${table.id}`;
    proxy.position.set(table.x, 0.55, table.z);
    proxy.rotation.y = table.rotationY;
    proxy.scale.set(table.width * 1.06, 1.10, table.length * 1.06);
    proxy.layers.set(1);
    proxy.castShadow = false;
    proxy.receiveShadow = false;
    proxy.userData.tableSpec = table;
    proxy.updateMatrix();
    modeGroup.add(proxy);
    pickables.push(proxy);
  }

  return {
    group: modeGroup,
    pickables,
    tableMap,
    chairCount: allChairSlots.length,
  };
}

/**
 * Builds and assembles the full Adana Banquet Hall seating layout:
 * - Plan mode (`planGroup`, default): 31 tables (28 rect36 + 2 oval18 + 1 oval8) and 1,058 chairs
 * - Photo mode (`photoGroup`, toggleable): 44 round12 tables and 528 chairs
 * - Rear semicircular VIP arch marble & gold floor trim
 * - Foreground/entrance welcome floral table
 * - Layer-1 raycast proxy meshes and glowing gold selection ring
 */
export function buildSeatingLayout(scene: THREE.Scene): SeatingLayoutResult {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'adana-seating-layout';

  const disposables: DisposableRegistry = {
    geometries: [],
    materials: [],
    instancedMeshes: [],
  };

  const tableBundles = buildTableAssetBundles();
  const chairBundle = buildChairAssetBundle();

  // Shared layer-1 picking geometry & invisible material
  const proxyGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1.0, 14);
  const proxyMaterial = new THREE.MeshBasicMaterial({
    visible: false,
  });
  disposables.geometries.push(proxyGeometry);
  disposables.materials.push(proxyMaterial);

  // Build both layout groups
  const planOutput = buildLayoutModeGroup(
    'plan',
    TABLE_LAYOUT_PLAN,
    tableBundles,
    chairBundle,
    proxyGeometry,
    proxyMaterial,
    disposables,
  );
  const photoOutput = buildLayoutModeGroup(
    'photo',
    TABLE_LAYOUT_PHOTO,
    tableBundles,
    chairBundle,
    proxyGeometry,
    proxyMaterial,
    disposables,
  );

  // Strict programmatic verification of blueprint counts
  if (TABLE_LAYOUT_PLAN.length !== 31 || planOutput.chairCount !== 1058) {
    throw new Error(
      `Seating layout verification failed: expected 31 tables & 1058 chairs in plan mode, got ${TABLE_LAYOUT_PLAN.length} tables & ${planOutput.chairCount} chairs.`,
    );
  }
  console.info(
    `[Adana3D] Seating layout verified: plan=${TABLE_LAYOUT_PLAN.length} tables / ${planOutput.chairCount} chairs, photo=${TABLE_LAYOUT_PHOTO.length} tables / ${photoOutput.chairCount} chairs`,
  );

  photoOutput.group.visible = false;
  rootGroup.add(planOutput.group, photoOutput.group);

  // Rear semicircular VIP arch marble + brushed-gold floor border
  buildVipArchFloorTrim(rootGroup, disposables);

  // Welcome mirrored/acrylic floral table positioned cleanly per layout mode
  const welcomeTable = buildWelcomeFloralTable();
  const applyWelcomePlacement = (mode: LayoutMode) => {
    if (mode === 'plan') {
      // Tucked cleanly inside the left VIP arch entrance without overlapping Table #59
      welcomeTable.position.set(-3.75, 0, 24.10);
      welcomeTable.rotation.set(0, 0.35, 0);
    } else {
      // Lower-left foreground of the 'photo' camera preset matching reference interior photo
      welcomeTable.position.set(5.50, 0, 12.00);
      welcomeTable.rotation.set(0, -0.32, 0);
    }
  };
  applyWelcomePlacement('plan');
  rootGroup.add(welcomeTable);

  // Sleek glowing gold highlight outline ring for selected table
  const ringCoreGeoms: Record<TableShape, THREE.BufferGeometry> = {
    rect36: buildSuperellipseRingGeometry(
      HALL_DIMS.rect36Width * 0.5 + 0.58,
      HALL_DIMS.rect36Length * 0.5 + 0.58,
      14,
      0.06,
      96,
    ),
    oval18: buildSuperellipseRingGeometry(
      HALL_DIMS.oval18Width * 0.5 + 0.58,
      HALL_DIMS.oval18Length * 0.5 + 0.58,
      3.4,
      0.06,
      72,
    ),
    oval8: buildSuperellipseRingGeometry(
      HALL_DIMS.oval8Width * 0.5 + 0.58,
      HALL_DIMS.oval8Length * 0.5 + 0.58,
      2.6,
      0.06,
      64,
    ),
    round12: buildSuperellipseRingGeometry(
      HALL_DIMS.round12Diameter * 0.5 + 0.58,
      HALL_DIMS.round12Diameter * 0.5 + 0.58,
      2.0,
      0.06,
      64,
    ),
  };

  const ringHaloGeoms: Record<TableShape, THREE.BufferGeometry> = {
    rect36: buildSuperellipseRingGeometry(
      HALL_DIMS.rect36Width * 0.5 + 0.58,
      HALL_DIMS.rect36Length * 0.5 + 0.58,
      14,
      0.20,
      96,
    ),
    oval18: buildSuperellipseRingGeometry(
      HALL_DIMS.oval18Width * 0.5 + 0.58,
      HALL_DIMS.oval18Length * 0.5 + 0.58,
      3.4,
      0.20,
      72,
    ),
    oval8: buildSuperellipseRingGeometry(
      HALL_DIMS.oval8Width * 0.5 + 0.58,
      HALL_DIMS.oval8Length * 0.5 + 0.58,
      2.6,
      0.20,
      64,
    ),
    round12: buildSuperellipseRingGeometry(
      HALL_DIMS.round12Diameter * 0.5 + 0.58,
      HALL_DIMS.round12Diameter * 0.5 + 0.58,
      2.0,
      0.20,
      64,
    ),
  };

  disposables.geometries.push(
    ...Object.values(ringCoreGeoms),
    ...Object.values(ringHaloGeoms),
  );

  const ringCoreMat = new THREE.MeshStandardMaterial({
    color: 0xf6d884,
    emissive: 0xd9a438,
    emissiveIntensity: 1.65,
    roughness: 0.22,
    metalness: 0.85,
    side: THREE.DoubleSide,
  });

  const ringHaloMat = new THREE.MeshBasicMaterial({
    color: 0xffdc78,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  disposables.materials.push(ringCoreMat, ringHaloMat);

  const highlightGroup = new THREE.Group();
  highlightGroup.name = 'selected-table-highlight';
  highlightGroup.visible = false;

  const ringCoreMesh = new THREE.Mesh(ringCoreGeoms.oval18, ringCoreMat);
  ringCoreMesh.renderOrder = 3;
  ringCoreMesh.castShadow = false;
  ringCoreMesh.receiveShadow = false;

  const ringHaloMesh = new THREE.Mesh(ringHaloGeoms.oval18, ringHaloMat);
  ringHaloMesh.position.y = -0.002;
  ringHaloMesh.renderOrder = 2;
  ringHaloMesh.castShadow = false;
  ringHaloMesh.receiveShadow = false;

  highlightGroup.add(ringHaloMesh, ringCoreMesh);
  rootGroup.add(highlightGroup);

  scene.add(rootGroup);

  let activeMode: LayoutMode = 'plan';
  const raycastMeshes: THREE.Object3D[] = [...planOutput.pickables];

  const getActiveOutput = (): ModeBuildOutput =>
    activeMode === 'plan' ? planOutput : photoOutput;

  const getPickables = (): THREE.Object3D[] => getActiveOutput().pickables;

  const getTableById = (id: number): TableSpec | undefined =>
    getActiveOutput().tableMap.get(id);

  const highlightTable = (id: number | null): void => {
    if (id === null) {
      highlightGroup.visible = false;
      return;
    }

    const table = getTableById(id);
    if (!table) {
      highlightGroup.visible = false;
      return;
    }

    ringCoreMesh.geometry = ringCoreGeoms[table.shape];
    ringHaloMesh.geometry = ringHaloGeoms[table.shape];
    highlightGroup.position.set(table.x, 0.016, table.z);
    highlightGroup.rotation.set(0, table.rotationY, 0);
    highlightGroup.visible = true;
  };

  const setLayoutMode = (mode: LayoutMode): void => {
    if (mode === activeMode) {
      return;
    }
    activeMode = mode;
    planOutput.group.visible = mode === 'plan';
    photoOutput.group.visible = mode === 'photo';

    raycastMeshes.length = 0;
    raycastMeshes.push(...getActiveOutput().pickables);

    applyWelcomePlacement(mode);
    highlightTable(null);
  };

  const dispose = (): void => {
    scene.remove(rootGroup);

    for (const inst of disposables.instancedMeshes) {
      inst.dispose();
    }
    for (const geom of disposables.geometries) {
      geom.dispose();
    }
    for (const mat of disposables.materials) {
      mat.dispose();
    }

    tableBundles.rect36.dispose();
    tableBundles.oval18.dispose();
    tableBundles.oval8.dispose();
    tableBundles.round12.dispose();
    chairBundle.dispose();

    welcomeTable.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  };

  return {
    group: rootGroup,
    raycastMeshes,
    getPickables,
    setLayoutMode,
    getLayoutMode: () => activeMode,
    getTables: () =>
      activeMode === 'plan' ? [...TABLE_LAYOUT_PLAN] : [...TABLE_LAYOUT_PHOTO],
    getChairCount: () => getActiveOutput().chairCount,
    getTableById,
    highlightTable,
    dispose,
  };
}
