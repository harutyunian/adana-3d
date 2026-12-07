import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { HALL_DIMS } from '../config/hallSpec';
import type { GeometryMaterialPart, TableAssetBundle, TableShape } from '../types/assets';
import { createTableclothTexture } from '../utils/textures';

interface PlaceSettingSpec {
  x: number;
  z: number;
  /** Yaw angle facing inward toward the table center/axis */
  inwardYaw: number;
}

interface CenterpieceSpec {
  candelabras: Array<{ x: number; z: number; yaw: number }>;
  fruitStands: Array<{ x: number; z: number; yaw: number }>;
}

/**
 * Normalizes a list of geometries and merges them into a single non-indexed BufferGeometry.
 * Ensures matching attributes (`position`, `normal`, `uv`, and optionally `color`) so
 * `BufferGeometryUtils.mergeGeometries` never fails or returns null.
 */
function mergeNormalized(
  geoms: THREE.BufferGeometry[],
  preserveColor = false,
): THREE.BufferGeometry {
  if (geoms.length === 0) {
    throw new Error('mergeNormalized requires at least one BufferGeometry');
  }

  const normalized: THREE.BufferGeometry[] = [];
  const allowed = preserveColor
    ? new Set(['position', 'normal', 'uv', 'color'])
    : new Set(['position', 'normal', 'uv']);

  for (const src of geoms) {
    const g = src.index ? src.toNonIndexed() : src.clone();

    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }

    const posAttr = g.getAttribute('position');
    if (!posAttr) {
      throw new Error('Geometry passed to mergeNormalized is missing position attribute');
    }
    const vertCount = posAttr.count;

    if (!g.getAttribute('uv')) {
      const uvs = new Float32Array(vertCount * 2);
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }

    if (preserveColor) {
      const existingColor = g.getAttribute('color');
      if (!existingColor) {
        const colors = new Float32Array(vertCount * 3);
        colors.fill(1.0);
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      } else if (existingColor.itemSize !== 3) {
        const colors = new Float32Array(vertCount * 3);
        for (let i = 0; i < vertCount; i++) {
          colors[i * 3] = existingColor.getX(i);
          colors[i * 3 + 1] = existingColor.getY(i);
          colors[i * 3 + 2] = existingColor.getZ(i);
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }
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
 * Stamps a uniform linear RGB vertex color across all vertices of a geometry.
 */
function tintGeometry(geom: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const color = new THREE.Color(hex);
  const pos = geom.getAttribute('position');
  const count = pos.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}

function transformGeom(
  geom: THREE.BufferGeometry,
  tx: number,
  ty: number,
  tz: number,
  ry = 0,
  rx = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const mat = new THREE.Matrix4();
  const euler = new THREE.Euler(rx, ry, rz, 'YXZ');
  const quat = new THREE.Quaternion().setFromEuler(euler);
  mat.compose(new THREE.Vector3(tx, ty, tz), quat, new THREE.Vector3(sx, sy, sz));
  geom.applyMatrix4(mat);
  return geom;
}

/**
 * Generates a draped floor-length satin tablecloth geometry using a superellipse footprint
 * with a softly beveled tabletop rim and sinusoidal vertical skirt pleats.
 */
function buildTableclothGeometry(
  rx: number,
  rz: number,
  exponent: number,
  height: number,
  pleatCount: number,
  radialSegs = 96,
): THREE.BufferGeometry {
  const skirtRings = 12;
  const yBase = 0.005;

  interface RingPoint {
    x: number;
    z: number;
    u: number;
  }

  const perimeter: RingPoint[] = [];
  for (let i = 0; i <= radialSegs; i++) {
    const t = (i / radialSegs) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const px = rx * Math.sign(c) * Math.pow(Math.abs(c), 2 / exponent);
    const pz = rz * Math.sign(s) * Math.pow(Math.abs(s), 2 / exponent);
    perimeter.push({ x: px, z: pz, u: (i / radialSegs) * 4.0 });
  }

  // Compute outward horizontal normals along the perimeter
  const normals2D: Array<{ nx: number; nz: number }> = [];
  for (let i = 0; i <= radialSegs; i++) {
    const prev = perimeter[(i - 1 + radialSegs) % radialSegs];
    const next = perimeter[(i + 1) % radialSegs];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    // CCW in (x, z) -> outward normal is (dz, -dx) normalized; verify sign via dot with radial
    let nx = dz;
    let nz = -dx;
    if (nx * perimeter[i].x + nz * perimeter[i].z < 0) {
      nx = -nx;
      nz = -nz;
    }
    const len = Math.hypot(nx, nz) || 1;
    normals2D.push({ nx: nx / len, nz: nz / len });
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Ring layout: inner flat top rings + bevel + skirt
  const topScales = [0.0, 0.45, 0.85, 0.985, 1.0];
  interface RingDesc {
    scale: number;
    y: number;
    outOffset: number;
    pleatAmp: number;
    v: number;
    hemScallop: number;
    isTop: boolean;
  }

  const rings: RingDesc[] = [];
  for (const sc of topScales) {
    rings.push({
      scale: sc,
      y: height,
      outOffset: 0,
      pleatAmp: 0,
      v: 0,
      hemScallop: 0,
      isTop: true,
    });
  }

  // Soft beveled corner drop at rim
  rings.push({
    scale: 1.0,
    y: height - 0.008,
    outOffset: 0.011,
    pleatAmp: 0.002,
    v: 0.03,
    hemScallop: 0,
    isTop: false,
  });
  rings.push({
    scale: 1.0,
    y: height - 0.024,
    outOffset: 0.017,
    pleatAmp: 0.004,
    v: 0.06,
    hemScallop: 0,
    isTop: false,
  });

  // Draped vertical skirt down to floor clearance
  const skirtTopY = height - 0.024;
  for (let k = 1; k <= skirtRings; k++) {
    const frac = k / skirtRings;
    const y = skirtTopY * (1 - frac) + yBase * frac;
    const flare = 0.017 + 0.025 * Math.pow(frac, 1.25);
    const pleatAmp = 0.004 + 0.017 * Math.pow(frac, 0.85);
    const hemScallop = frac > 0.75 ? 0.004 * ((frac - 0.75) / 0.25) : 0;
    rings.push({
      scale: 1.0,
      y,
      outOffset: flare,
      pleatAmp,
      v: 0.06 + frac * 0.94,
      hemScallop,
      isTop: false,
    });
  }

  const stride = radialSegs + 1;
  for (let r = 0; r < rings.length; r++) {
    const desc = rings[r];
    for (let i = 0; i <= radialSegs; i++) {
      const p = perimeter[i];
      const n = normals2D[i];
      const theta = (i / radialSegs) * Math.PI * 2;
      const pleat =
        Math.sin(theta * pleatCount) * 0.65 +
        Math.sin(theta * (pleatCount * 2 + 1) + 0.7) * 0.25 +
        Math.cos(theta * 7 - 0.4) * 0.1;

      const radialDisp = desc.outOffset + desc.pleatAmp * pleat;
      const vx = p.x * desc.scale + n.nx * radialDisp;
      const vz = p.z * desc.scale + n.nz * radialDisp;
      const vy = Math.max(
        yBase,
        desc.y + desc.hemScallop * (0.5 + 0.5 * Math.sin(theta * pleatCount)),
      );

      positions.push(vx, vy, vz);
      if (desc.isTop) {
        uvs.push(vx / (rx * 2) + 0.5, vz / (rz * 2) + 0.5);
      } else {
        uvs.push(p.u, 1.0 - desc.v);
      }
    }
  }

  // Connect adjacent rings with outward-facing CCW triangles
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = r * stride + i;
      const b = r * stride + i + 1;
      const c = (r + 1) * stride + i;
      const d = (r + 1) * stride + i + 1;

      // Perimeter runs CW in (x, z) viewed from +Y, which makes (a, b, c) and (b, d, c) face +Y / outward
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Computes tabletop place setting positions matching the seat distribution of `computeChairSlotsForTable`,
 * pulled cleanly inside the tabletop perimeter so no plates overlap or overhang.
 */
function getPlaceSettingsForShape(shape: TableShape): PlaceSettingSpec[] {
  const settings: PlaceSettingSpec[] = [];

  if (shape === 'rect36') {
    const rx = HALL_DIMS.rect36Width * 0.5; // 0.56
    const rz = HALL_DIMS.rect36Length * 0.5; // 4.40
    const exp = 14;

    for (let i = 0; i < 18; i++) {
      const lz = -4.08 + i * 0.48;
      const edgeX = rx * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(lz) / rz, exp)), 1 / exp);
      const px = edgeX - 0.175;
      settings.push({ x: -px, z: lz, inwardYaw: Math.PI * 0.5 });
      settings.push({ x: px, z: lz, inwardYaw: -Math.PI * 0.5 });
    }
  } else if (shape === 'oval18') {
    const rx = HALL_DIMS.oval18Width * 0.5; // 0.75
    const rz = HALL_DIMS.oval18Length * 0.5; // 1.55
    const exp = 3.4;

    // 7 seats along left & right flanks, subtly distributed to leave clean clearance near ends
    const zSteps = [-1.14, -0.76, -0.38, 0.0, 0.38, 0.76, 1.14];
    for (const lz of zSteps) {
      const edgeX = rx * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(lz) / rz, exp)), 1 / exp);
      const px = edgeX - 0.195;
      const targetZ = lz * 0.62;
      settings.push({
        x: -px,
        z: lz,
        inwardYaw: Math.atan2(px, targetZ - lz),
      });
      settings.push({
        x: px,
        z: lz,
        inwardYaw: Math.atan2(-px, targetZ - lz),
      });
    }

    // 2 seats at top end (-Z) and 2 seats at bottom end (+Z)
    for (const lx of [-0.25, 0.25]) {
      const edgeZ = rz * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(lx) / rx, exp)), 1 / exp);
      const pz = edgeZ - 0.20;
      settings.push({
        x: lx,
        z: -pz,
        inwardYaw: Math.atan2(-lx * 0.35, 0.7),
      });
      settings.push({
        x: lx,
        z: pz,
        inwardYaw: Math.atan2(-lx * 0.35, -0.7),
      });
    }
  } else if (shape === 'oval8') {
    const rx = HALL_DIMS.oval8Width * 0.5; // 1.00
    const rz = HALL_DIMS.oval8Length * 0.5; // 0.60
    const exp = 2.6;

    // 3 top & 3 bottom
    for (const lx of [-0.46, 0.0, 0.46]) {
      const edgeZ = rz * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(lx) / rx, exp)), 1 / exp);
      const pz = edgeZ - 0.18;
      settings.push({
        x: lx,
        z: -pz,
        inwardYaw: Math.atan2(-lx * 0.45, pz),
      });
      settings.push({
        x: lx,
        z: pz,
        inwardYaw: Math.atan2(-lx * 0.45, -pz),
      });
    }

    // 1 left & 1 right
    const px = rx - 0.20;
    settings.push({ x: -px, z: 0, inwardYaw: Math.PI * 0.5 });
    settings.push({ x: px, z: 0, inwardYaw: -Math.PI * 0.5 });
  } else {
    // round12 (diameter 1.80 -> radius 0.90)
    const plateRadius = 0.695;
    const count = 12;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + 0.13;
      const x = Math.cos(angle) * plateRadius;
      const z = Math.sin(angle) * plateRadius;
      settings.push({
        x,
        z,
        inwardYaw: Math.atan2(-x, -z),
      });
    }
  }

  return settings;
}

function getCenterpiecesForShape(shape: TableShape): CenterpieceSpec {
  if (shape === 'rect36') {
    return {
      candelabras: [
        { x: 0, z: -3.15, yaw: 0 },
        { x: 0, z: -1.05, yaw: Math.PI * 0.25 },
        { x: 0, z: 1.05, yaw: 0 },
        { x: 0, z: 3.15, yaw: Math.PI * 0.25 },
      ],
      fruitStands: [
        { x: 0, z: -4.00, yaw: 0.3 },
        { x: 0, z: -2.10, yaw: 1.1 },
        { x: 0, z: 0.0, yaw: 1.9 },
        { x: 0, z: 2.10, yaw: 2.7 },
        { x: 0, z: 4.00, yaw: 0.7 },
      ],
    };
  }
  if (shape === 'oval18') {
    return {
      candelabras: [
        { x: 0, z: -0.58, yaw: 0 },
        { x: 0, z: 0.58, yaw: Math.PI * 0.25 },
      ],
      fruitStands: [
        { x: 0, z: 0, yaw: 0.3 },
        { x: 0, z: -1.02, yaw: 1.1 },
        { x: 0, z: 1.02, yaw: 2.2 },
      ],
    };
  }
  if (shape === 'oval8') {
    return {
      candelabras: [{ x: 0, z: 0, yaw: 0 }],
      fruitStands: [
        { x: -0.34, z: 0, yaw: 0.4 },
        { x: 0.34, z: 0, yaw: 2.1 },
      ],
    };
  }
  // round12
  return {
    candelabras: [{ x: 0, z: 0, yaw: 0 }],
    fruitStands: [
      { x: -0.27, z: -0.09, yaw: 0.5 },
      { x: 0.27, z: 0.09, yaw: 2.4 },
    ],
  };
}

/**
 * Appends a single complete place setting (gold charger, porcelain plates, napkin + gold ring,
 * and two crystal goblets) into the respective part geometry lists.
 */
function addPlaceSetting(
  setting: PlaceSettingSpec,
  tableY: number,
  clothGeoms: THREE.BufferGeometry[],
  porcelainGeoms: THREE.BufferGeometry[],
  goldGeoms: THREE.BufferGeometry[],
  glassGeoms: THREE.BufferGeometry[],
): void {
  const { x, z, inwardYaw } = setting;

  // Gold charger plate base + rim
  const chargerProfile = [
    new THREE.Vector2(0.0, 0.002),
    new THREE.Vector2(0.105, 0.002),
    new THREE.Vector2(0.135, 0.006),
    new THREE.Vector2(0.145, 0.009),
    new THREE.Vector2(0.146, 0.005),
    new THREE.Vector2(0.125, 0.0),
    new THREE.Vector2(0.0, 0.0),
  ];
  goldGeoms.push(
    transformGeom(new THREE.LatheGeometry(chargerProfile, 16), x, tableY + 0.001, z, inwardYaw),
  );

  // Porcelain dinner plate + smaller salad plate
  const dinnerProfile = [
    new THREE.Vector2(0.0, 0.005),
    new THREE.Vector2(0.075, 0.005),
    new THREE.Vector2(0.105, 0.012),
    new THREE.Vector2(0.126, 0.015),
    new THREE.Vector2(0.125, 0.010),
    new THREE.Vector2(0.085, 0.002),
    new THREE.Vector2(0.0, 0.002),
  ];
  porcelainGeoms.push(
    transformGeom(new THREE.LatheGeometry(dinnerProfile, 16), x, tableY + 0.002, z, inwardYaw),
  );

  const saladProfile = [
    new THREE.Vector2(0.0, 0.013),
    new THREE.Vector2(0.052, 0.013),
    new THREE.Vector2(0.076, 0.019),
    new THREE.Vector2(0.088, 0.021),
    new THREE.Vector2(0.087, 0.016),
    new THREE.Vector2(0.058, 0.010),
    new THREE.Vector2(0.0, 0.010),
  ];
  porcelainGeoms.push(
    transformGeom(new THREE.LatheGeometry(saladProfile, 14), x, tableY + 0.003, z, inwardYaw),
  );

  // Folded champagne napkin on top of plate + gold napkin ring
  const napkin = new THREE.CylinderGeometry(0.018, 0.022, 0.13, 8);
  clothGeoms.push(
    transformGeom(
      napkin,
      x,
      tableY + 0.032,
      z,
      inwardYaw + 0.18,
      Math.PI * 0.5,
      0,
      1.0,
      1.0,
      0.7,
    ),
  );

  const napkinRing = new THREE.TorusGeometry(0.021, 0.004, 8, 14);
  goldGeoms.push(
    transformGeom(napkinRing, x, tableY + 0.032, z, inwardYaw + 0.18, 0, 0),
  );

  // Local offset helper in setting frame (+Z points inward toward table center, +X is guest's left)
  const sinY = Math.sin(inwardYaw);
  const cosY = Math.cos(inwardYaw);
  const toTableXZ = (lx: number, lz: number): [number, number] => [
    x + lx * cosY + lz * sinY,
    z - lx * sinY + lz * cosY,
  ];

  // Tall wine goblet (slightly forward-right from guest's perspective -> lx = -0.075, lz = +0.155)
  const [wx, wz] = toTableXZ(-0.075, 0.155);
  const wineProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.032, 0.0),
    new THREE.Vector2(0.031, 0.004),
    new THREE.Vector2(0.0045, 0.009),
    new THREE.Vector2(0.0038, 0.095),
    new THREE.Vector2(0.018, 0.105),
    new THREE.Vector2(0.036, 0.138),
    new THREE.Vector2(0.033, 0.185),
    new THREE.Vector2(0.027, 0.210),
    new THREE.Vector2(0.025, 0.210),
    new THREE.Vector2(0.030, 0.184),
    new THREE.Vector2(0.032, 0.138),
    new THREE.Vector2(0.015, 0.108),
    new THREE.Vector2(0.0, 0.102),
  ];
  glassGeoms.push(transformGeom(new THREE.LatheGeometry(wineProfile, 12), wx, tableY, wz));

  // Water goblet beside it (lx = -0.13, lz = +0.115)
  const [gx, gz] = toTableXZ(-0.13, 0.115);
  const waterProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.030, 0.0),
    new THREE.Vector2(0.029, 0.004),
    new THREE.Vector2(0.0045, 0.008),
    new THREE.Vector2(0.004, 0.072),
    new THREE.Vector2(0.022, 0.084),
    new THREE.Vector2(0.038, 0.118),
    new THREE.Vector2(0.034, 0.172),
    new THREE.Vector2(0.031, 0.172),
    new THREE.Vector2(0.034, 0.118),
    new THREE.Vector2(0.018, 0.087),
    new THREE.Vector2(0.0, 0.080),
  ];
  glassGeoms.push(transformGeom(new THREE.LatheGeometry(waterProfile, 12), gx, tableY, gz));
}

/**
 * Builds a tall (~0.85 m above tabletop) 5-arm brushed-gold candelabra with curved arms,
 * white candles, warm glowing flames, and crystal glass hurricane cylinders.
 */
function addCandelabra(
  cx: number,
  cz: number,
  yaw: number,
  tableY: number,
  goldGeoms: THREE.BufferGeometry[],
  glassGeoms: THREE.BufferGeometry[],
  candleGeoms: THREE.BufferGeometry[],
  flameGeoms: THREE.BufferGeometry[],
): void {
  // Stepped turned gold pedestal + slender central column rising to H + 0.76 m
  const columnProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.095, 0.0),
    new THREE.Vector2(0.092, 0.016),
    new THREE.Vector2(0.068, 0.028),
    new THREE.Vector2(0.028, 0.055),
    new THREE.Vector2(0.014, 0.09),
    new THREE.Vector2(0.011, 0.24),
    new THREE.Vector2(0.022, 0.26),
    new THREE.Vector2(0.011, 0.28),
    new THREE.Vector2(0.010, 0.45),
    new THREE.Vector2(0.024, 0.475),
    new THREE.Vector2(0.010, 0.50),
    new THREE.Vector2(0.009, 0.74),
    new THREE.Vector2(0.032, 0.755),
    new THREE.Vector2(0.034, 0.775),
    new THREE.Vector2(0.024, 0.775),
    new THREE.Vector2(0.022, 0.76),
    new THREE.Vector2(0.0, 0.76),
  ];
  goldGeoms.push(transformGeom(new THREE.LatheGeometry(columnProfile, 14), cx, tableY, cz, yaw));

  // Decorative gold collar ring at arm junction
  goldGeoms.push(
    transformGeom(
      new THREE.TorusGeometry(0.020, 0.005, 8, 14),
      cx,
      tableY + 0.475,
      cz,
      0,
      Math.PI * 0.5,
      0,
    ),
  );

  // Helper to place a candle + flame + glass hurricane sleeve at any socket
  const addCandleUnit = (wx: number, wy: number, wz: number, candleH: number, sleeveH: number) => {
    // Gold bobeche saucer
    const cup = new THREE.CylinderGeometry(0.030, 0.015, 0.018, 12);
    goldGeoms.push(transformGeom(cup, wx, wy + 0.006, wz));

    // White wax candle
    const candle = new THREE.CylinderGeometry(0.012, 0.013, candleH, 10);
    candleGeoms.push(transformGeom(candle, wx, wy + 0.015 + candleH * 0.5, wz));

    // Warm flame teardrop
    const flame = new THREE.SphereGeometry(0.0085, 8, 8);
    flameGeoms.push(
      transformGeom(flame, wx, wy + 0.022 + candleH + 0.012, wz, 0, 0, 0, 0.75, 1.9, 0.75),
    );

    // Tall crystal hurricane sleeve (thin hollow cylinder)
    const sleeveProfile = [
      new THREE.Vector2(0.025, 0.0),
      new THREE.Vector2(0.027, 0.0),
      new THREE.Vector2(0.027, sleeveH),
      new THREE.Vector2(0.025, sleeveH),
      new THREE.Vector2(0.025, 0.0),
    ];
    glassGeoms.push(transformGeom(new THREE.LatheGeometry(sleeveProfile, 12), wx, wy + 0.012, wz));
  };

  // Top center candle (reaches Y = tableY + 0.76 + 0.19 = tableY + 0.95 m!)
  addCandleUnit(cx, tableY + 0.765, cz, 0.11, 0.19);

  // 4 graceful S-curved arms
  const armConfigs = [
    { angleOffset: 0, reach: 0.165, tipHeight: 0.62 },
    { angleOffset: Math.PI * 0.5, reach: 0.155, tipHeight: 0.68 },
    { angleOffset: Math.PI, reach: 0.165, tipHeight: 0.62 },
    { angleOffset: Math.PI * 1.5, reach: 0.155, tipHeight: 0.68 },
  ];

  for (const arm of armConfigs) {
    const a = yaw + arm.angleOffset;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const r = arm.reach;
    const hTip = arm.tipHeight;

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(dx * 0.012, 0.47, dz * 0.012),
      new THREE.Vector3(dx * (r * 0.55), 0.43, dz * (r * 0.55)),
      new THREE.Vector3(dx * (r * 1.05), 0.52, dz * (r * 1.05)),
      new THREE.Vector3(dx * r, hTip, dz * r),
    ]);
    const tube = new THREE.TubeGeometry(curve, 12, 0.0052, 6, false);
    goldGeoms.push(transformGeom(tube, cx, tableY, cz));

    addCandleUnit(cx + dx * r, tableY + hTip, cz + dz * r, 0.10, 0.17);
  }
}

/**
 * Builds a gold two-tier fruit stand stocked with stylized pineapple, citrus, and grape clusters.
 */
function addFruitStand(
  fx: number,
  fz: number,
  yaw: number,
  tableY: number,
  goldGeoms: THREE.BufferGeometry[],
  decorGeoms: THREE.BufferGeometry[],
): void {
  // Turned gold stand with lower bowl (y = 0.11) and upper tray (y = 0.23)
  const standProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.068, 0.0),
    new THREE.Vector2(0.064, 0.012),
    new THREE.Vector2(0.016, 0.032),
    new THREE.Vector2(0.011, 0.105),
    new THREE.Vector2(0.115, 0.112),
    new THREE.Vector2(0.145, 0.128),
    new THREE.Vector2(0.147, 0.134),
    new THREE.Vector2(0.112, 0.118),
    new THREE.Vector2(0.012, 0.115),
    new THREE.Vector2(0.010, 0.225),
    new THREE.Vector2(0.075, 0.230),
    new THREE.Vector2(0.095, 0.242),
    new THREE.Vector2(0.096, 0.247),
    new THREE.Vector2(0.070, 0.235),
    new THREE.Vector2(0.0, 0.232),
  ];
  goldGeoms.push(transformGeom(new THREE.LatheGeometry(standProfile, 14), fx, tableY, fz, yaw));

  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const placeOffset = (lx: number, ly: number, lz: number): [number, number, number] => [
    fx + lx * cosY + lz * sinY,
    tableY + ly,
    fz - lx * sinY + lz * cosY,
  ];

  // Stylized Pineapple crowning the upper tray (y = 0.24 .. 0.42)
  {
    const [px, py, pz] = placeOffset(0.0, 0.285, 0.0);
    const body = tintGeometry(new THREE.IcosahedronGeometry(0.044, 1), 0xd89328);
    decorGeoms.push(transformGeom(body, px, py, pz, yaw, 0.08, 0, 0.85, 1.35, 0.85));

    // Spiky green crown leaves
    for (let i = 0; i < 6; i++) {
      const la = (i / 6) * Math.PI * 2 + yaw;
      const leaf = tintGeometry(new THREE.ConeGeometry(0.014, 0.068, 4), 0x3b6e35);
      decorGeoms.push(
        transformGeom(
          leaf,
          px + Math.cos(la) * 0.015,
          py + 0.072,
          pz + Math.sin(la) * 0.015,
          la,
          0.35,
          0,
        ),
      );
    }
  }

  // Oranges, apples, and lemons around lower & upper trays
  const fruits: Array<{ lx: number; ly: number; lz: number; r: number; color: number }> = [
    { lx: 0.082, ly: 0.145, lz: 0.030, r: 0.032, color: 0xe87b1e }, // orange
    { lx: -0.075, ly: 0.146, lz: 0.042, r: 0.031, color: 0xb6282a }, // crimson apple
    { lx: 0.015, ly: 0.148, lz: -0.084, r: 0.030, color: 0xebd138 }, // lemon
    { lx: -0.068, ly: 0.145, lz: -0.056, r: 0.031, color: 0xe68422 }, // mandarin
    { lx: 0.065, ly: 0.147, lz: -0.058, r: 0.029, color: 0x7a9a36 }, // green apple
    { lx: 0.048, ly: 0.258, lz: 0.034, r: 0.024, color: 0xe88a20 }, // upper orange
    { lx: -0.046, ly: 0.257, lz: -0.030, r: 0.024, color: 0xc22e30 }, // upper apple
  ];
  for (const fr of fruits) {
    const [ox, oy, oz] = placeOffset(fr.lx, fr.ly, fr.lz);
    const sphere = tintGeometry(new THREE.IcosahedronGeometry(fr.r, 1), fr.color);
    decorGeoms.push(transformGeom(sphere, ox, oy, oz));
  }

  // Grape cluster draping over the lower tray rim
  const grapeOffsets: Array<[number, number, number, number]> = [
    [0.01, 0.148, 0.105, 0x4d224a],
    [-0.015, 0.142, 0.118, 0x5c2957],
    [0.022, 0.136, 0.122, 0x471d45],
    [0.004, 0.122, 0.132, 0x5a2855],
    [0.014, 0.108, 0.138, 0x471d45],
    [-0.012, 0.126, 0.130, 0x622f5e],
  ];
  for (const [lx, ly, lz, col] of grapeOffsets) {
    const [gx, gy, gz] = placeOffset(lx, ly, lz);
    const berry = tintGeometry(new THREE.IcosahedronGeometry(0.014, 0), col);
    decorGeoms.push(transformGeom(berry, gx, gy, gz));
  }

  // Small floral/foliage cluster near lower tray
  const floralOffsets: Array<[number, number, number, number, number]> = [
    [-0.02, 0.168, 0.07, 0.024, 0xf2dcd6],
    [0.03, 0.172, 0.06, 0.022, 0xe8bec4],
    [-0.04, 0.165, 0.03, 0.020, 0x496d42],
  ];
  for (const [lx, ly, lz, rad, col] of floralOffsets) {
    const [fx2, fy2, fz2] = placeOffset(lx, ly, lz);
    const bud = tintGeometry(new THREE.IcosahedronGeometry(rad, 1), col);
    decorGeoms.push(transformGeom(bud, fx2, fy2, fz2));
  }
}

interface SharedTableMaterials {
  cloth: THREE.MeshStandardMaterial;
  porcelain: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  candles: THREE.MeshStandardMaterial;
  flames: THREE.MeshStandardMaterial;
  decor: THREE.MeshStandardMaterial;
  disposeAll: () => void;
}

function createSharedTableMaterials(): SharedTableMaterials {
  const clothTexture = createTableclothTexture();

  const cloth = new THREE.MeshStandardMaterial({
    color: 0xbba890,
    map: clothTexture,
    roughness: 0.56,
    metalness: 0.04,
  });

  const porcelain = new THREE.MeshStandardMaterial({
    color: 0xf6f4f0,
    roughness: 0.18,
    metalness: 0.02,
  });

  const gold = new THREE.MeshStandardMaterial({
    color: 0xcaa668,
    roughness: 0.25,
    metalness: 0.85,
  });

  // Avoid transmission > 0 so we do not trigger a full-scene transmission double-render pass
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xeef5ff,
    roughness: 0.06,
    metalness: 0.05,
    transparent: true,
    opacity: 0.42,
    envMapIntensity: 1.8,
    depthWrite: false,
  });

  const candles = new THREE.MeshStandardMaterial({
    color: 0xfbf7ee,
    roughness: 0.65,
    metalness: 0.0,
  });

  const flames = new THREE.MeshStandardMaterial({
    color: 0xffdd88,
    emissive: 0xffcc66,
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.0,
  });

  const decor = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.44,
    metalness: 0.06,
  });

  return {
    cloth,
    porcelain,
    gold,
    glass,
    candles,
    flames,
    decor,
    disposeAll: () => {
      clothTexture.dispose();
      cloth.dispose();
      porcelain.dispose();
      gold.dispose();
      glass.dispose();
      candles.dispose();
      flames.dispose();
      decor.dispose();
    },
  };
}

function buildBundleForShape(
  shape: TableShape,
  materials: SharedTableMaterials,
  onDisposeBundle: () => void,
): TableAssetBundle {
  const H = HALL_DIMS.tableHeight;

  let rx: number;
  let rz: number;
  let exponent: number;
  let pleatCount: number;
  let radialSegs = 96;

  if (shape === 'rect36') {
    rx = HALL_DIMS.rect36Width * 0.5;
    rz = HALL_DIMS.rect36Length * 0.5;
    exponent = 14;
    pleatCount = 64;
    radialSegs = 128;
  } else if (shape === 'oval18') {
    rx = HALL_DIMS.oval18Width * 0.5;
    rz = HALL_DIMS.oval18Length * 0.5;
    exponent = 3.4;
    pleatCount = 34;
  } else if (shape === 'oval8') {
    rx = HALL_DIMS.oval8Width * 0.5;
    rz = HALL_DIMS.oval8Length * 0.5;
    exponent = 2.6;
    pleatCount = 26;
  } else {
    rx = HALL_DIMS.round12Diameter * 0.5;
    rz = HALL_DIMS.round12Diameter * 0.5;
    exponent = 2.0;
    pleatCount = 28;
  }

  const clothGeoms: THREE.BufferGeometry[] = [
    buildTableclothGeometry(rx, rz, exponent, H, pleatCount, radialSegs),
  ];
  const porcelainGeoms: THREE.BufferGeometry[] = [];
  const goldGeoms: THREE.BufferGeometry[] = [];
  const glassGeoms: THREE.BufferGeometry[] = [];
  const candleGeoms: THREE.BufferGeometry[] = [];
  const flameGeoms: THREE.BufferGeometry[] = [];
  const decorGeoms: THREE.BufferGeometry[] = [];

  const settings = getPlaceSettingsForShape(shape);
  for (const setting of settings) {
    addPlaceSetting(setting, H, clothGeoms, porcelainGeoms, goldGeoms, glassGeoms);
  }

  const center = getCenterpiecesForShape(shape);
  for (const cand of center.candelabras) {
    addCandelabra(
      cand.x,
      cand.z,
      cand.yaw,
      H,
      goldGeoms,
      glassGeoms,
      candleGeoms,
      flameGeoms,
    );
  }
  for (const stand of center.fruitStands) {
    addFruitStand(stand.x, stand.z, stand.yaw, H, goldGeoms, decorGeoms);
  }

  const parts: GeometryMaterialPart[] = [
    {
      name: 'cloth',
      geometry: mergeNormalized(clothGeoms),
      material: materials.cloth,
      castShadow: true,
      receiveShadow: true,
    },
    {
      name: 'porcelain',
      geometry: mergeNormalized(porcelainGeoms),
      material: materials.porcelain,
      castShadow: true,
      receiveShadow: true,
    },
    {
      name: 'gold',
      geometry: mergeNormalized(goldGeoms),
      material: materials.gold,
      castShadow: true,
      receiveShadow: true,
    },
    {
      name: 'glass',
      geometry: mergeNormalized(glassGeoms),
      material: materials.glass,
      castShadow: false,
      receiveShadow: false,
    },
    {
      name: 'candles',
      geometry: mergeNormalized(candleGeoms),
      material: materials.candles,
      castShadow: true,
      receiveShadow: false,
    },
    {
      name: 'flames',
      geometry: mergeNormalized(flameGeoms),
      material: materials.flames,
      castShadow: false,
      receiveShadow: false,
    },
    {
      name: 'decor',
      geometry: mergeNormalized(decorGeoms, true),
      material: materials.decor,
      castShadow: true,
      receiveShadow: true,
    },
  ];

  return {
    shape,
    parts,
    dispose: () => {
      for (const part of parts) {
        part.geometry.dispose();
      }
      onDisposeBundle();
    },
  };
}

/**
 * Builds instancing-ready geometry + material bundles for all four banquet table shapes:
 * `rect36` (8.80 × 1.12 × 0.76 m), `oval18` (3.10 × 1.50 × 0.76 m), `oval8` (2.00 × 1.20 × 0.76 m), and `round12` (Ø 1.80 × 0.76 m).
 * Each bundle merges sub-parts by material into 7 parts (~7 draw calls total per shape when instanced).
 */
export function buildTableAssetBundles(): Record<TableShape, TableAssetBundle> {
  const materials = createSharedTableMaterials();
  let remainingDisposes = 4;
  const onDisposeBundle = () => {
    remainingDisposes -= 1;
    if (remainingDisposes <= 0) {
      materials.disposeAll();
    }
  };

  return {
    rect36: buildBundleForShape('rect36', materials, onDisposeBundle),
    oval18: buildBundleForShape('oval18', materials, onDisposeBundle),
    oval8: buildBundleForShape('oval8', materials, onDisposeBundle),
    round12: buildBundleForShape('round12', materials, onDisposeBundle),
  };
}

/**
 * Builds the mirrored/acrylic foreground welcome table with a lush cascading pink-and-white
 * floral arrangement (matching the bottom-left foreground table in the reference interior photo).
 */
export function buildWelcomeFloralTable(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'welcome-floral-table';

  const width = 1.44;
  const depth = 0.76;
  const height = 0.78;
  const topThickness = 0.045;

  const mirrorMat = new THREE.MeshStandardMaterial({
    color: 0xe6ecf2,
    metalness: 0.92,
    roughness: 0.06,
    envMapIntensity: 1.6,
  });

  const acrylicMat = new THREE.MeshPhysicalMaterial({
    color: 0xeef5fc,
    roughness: 0.05,
    metalness: 0.08,
    transparent: true,
    opacity: 0.46,
    envMapIntensity: 1.7,
    depthWrite: false,
  });

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xcaa668,
    metalness: 0.85,
    roughness: 0.24,
  });

  const planterMat = new THREE.MeshStandardMaterial({
    color: 0xc29e74,
    roughness: 0.58,
    metalness: 0.08,
  });

  const floralMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.02,
  });

  // Mirrored top slab & apron
  const mirrorGeoms: THREE.BufferGeometry[] = [
    transformGeom(
      new THREE.BoxGeometry(width, topThickness, depth),
      0,
      height - topThickness * 0.5,
      0,
    ),
    transformGeom(
      new THREE.BoxGeometry(width - 0.16, 0.04, depth - 0.16),
      0,
      0.02,
      0,
    ),
  ];
  const mirrorMesh = new THREE.Mesh(mergeNormalized(mirrorGeoms), mirrorMat);
  mirrorMesh.name = 'welcome-mirror-top';
  mirrorMesh.castShadow = true;
  mirrorMesh.receiveShadow = true;
  group.add(mirrorMesh);

  // Clear acrylic legs & decorative cross-rails
  const acrylicGeoms: THREE.BufferGeometry[] = [];
  const legH = height - topThickness - 0.04;
  const legY = 0.04 + legH * 0.5;
  const legOffsets: Array<[number, number]> = [
    [-width * 0.5 + 0.10, -depth * 0.5 + 0.10],
    [width * 0.5 - 0.10, -depth * 0.5 + 0.10],
    [-width * 0.5 + 0.10, depth * 0.5 - 0.10],
    [width * 0.5 - 0.10, depth * 0.5 - 0.10],
  ];
  for (const [lx, lz] of legOffsets) {
    acrylicGeoms.push(transformGeom(new THREE.BoxGeometry(0.065, legH, 0.065), lx, legY, lz));
  }
  // Acrylic apron skirt panels
  acrylicGeoms.push(
    transformGeom(
      new THREE.BoxGeometry(width - 0.20, 0.08, 0.025),
      0,
      height - topThickness - 0.04,
      depth * 0.5 - 0.09,
    ),
    transformGeom(
      new THREE.BoxGeometry(width - 0.20, 0.08, 0.025),
      0,
      height - topThickness - 0.04,
      -depth * 0.5 + 0.09,
    ),
  );
  const acrylicMesh = new THREE.Mesh(mergeNormalized(acrylicGeoms), acrylicMat);
  acrylicMesh.name = 'welcome-acrylic-frame';
  group.add(acrylicMesh);

  // Brushed gold perimeter trim around mirrored top
  const goldGeoms: THREE.BufferGeometry[] = [
    transformGeom(
      new THREE.BoxGeometry(width + 0.012, 0.012, 0.012),
      0,
      height - 0.008,
      depth * 0.5 + 0.002,
    ),
    transformGeom(
      new THREE.BoxGeometry(width + 0.012, 0.012, 0.012),
      0,
      height - 0.008,
      -depth * 0.5 - 0.002,
    ),
    transformGeom(
      new THREE.BoxGeometry(0.012, 0.012, depth + 0.012),
      -width * 0.5 - 0.002,
      height - 0.008,
      0,
    ),
    transformGeom(
      new THREE.BoxGeometry(0.012, 0.012, depth + 0.012),
      width * 0.5 + 0.002,
      height - 0.008,
      0,
    ),
  ];
  const goldMesh = new THREE.Mesh(mergeNormalized(goldGeoms), goldMat);
  goldMesh.name = 'welcome-gold-trim';
  goldMesh.castShadow = true;
  group.add(goldMesh);

  // Natural champagne-wood floral planter box resting on top
  const planterGeom = transformGeom(
    new THREE.BoxGeometry(0.56, 0.14, 0.34),
    -0.12,
    height + 0.07,
    0,
  );
  const planterMesh = new THREE.Mesh(mergeNormalized([planterGeom]), planterMat);
  planterMesh.name = 'welcome-floral-box';
  planterMesh.castShadow = true;
  planterMesh.receiveShadow = true;
  group.add(planterMesh);

  // Abundant cascading pink-and-white floral arrangement + sage greenery
  const floralGeoms: THREE.BufferGeometry[] = [];
  const palette = [0xf6eef0, 0xf2cfd7, 0xe8b4c2, 0xf8f3ed, 0xdfb2bd];

  // Deterministic pseudo-random cluster forming a lush mound peaking on left-center and trailing right
  let seed = 7719;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) | 0;
    return ((seed >>> 0) % 100000) / 100000;
  };

  // Main rose & hydrangea blossoms
  for (let i = 0; i < 64; i++) {
    const t = i / 63;
    const u = (nextRand() - 0.5) * 0.95;
    const v = (nextRand() - 0.5) * 0.52;
    const bx = -0.18 + t * 0.52 + u * 0.32;
    const mound = Math.max(0, 1 - Math.pow((bx + 0.14) / 0.55, 2));
    const by = height + 0.14 + mound * 0.42 * nextRand() + (1 - t) * 0.12;
    const bz = v * (0.45 + mound * 0.55);
    const radius = 0.036 + nextRand() * 0.042;
    const col = palette[i % palette.length];

    const blossom = tintGeometry(new THREE.IcosahedronGeometry(radius, 1), col);
    floralGeoms.push(
      transformGeom(
        blossom,
        bx,
        by,
        bz,
        nextRand() * Math.PI,
        nextRand() * 0.5,
        0,
        1.0,
        0.85,
        1.0,
      ),
    );
  }

  // Trailing greenery & eucalyptus stems cascading down the front edge
  for (let i = 0; i < 36; i++) {
    const angle = nextRand() * Math.PI * 2;
    const lx = -0.12 + (nextRand() - 0.35) * 0.90;
    const lz = (nextRand() - 0.5) * 0.62;
    const spill = Math.abs(lz) > 0.24 || lx > 0.22 ? -0.10 * nextRand() : 0.08 * nextRand();
    const ly = height + 0.12 + spill + nextRand() * 0.28;
    const col = i % 2 === 0 ? 0x4f6d4a : 0x6b845f;

    const leaf = tintGeometry(new THREE.IcosahedronGeometry(0.032 + nextRand() * 0.025, 0), col);
    floralGeoms.push(transformGeom(leaf, lx, ly, lz, angle, 0.3, 0, 1.5, 0.45, 0.8));
  }

  const floralMesh = new THREE.Mesh(mergeNormalized(floralGeoms, true), floralMat);
  floralMesh.name = 'welcome-floral-arrangement';
  floralMesh.castShadow = true;
  floralMesh.receiveShadow = true;
  group.add(floralMesh);

  return group;
}
