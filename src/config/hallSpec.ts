import type {
  BlackChandelierSpec,
  CameraPreset,
  ChairSlot,
  ChandelierDrumSpec,
  ColumnSpec,
  TableSpec,
} from '../types/assets';

/**
 * Strict real-world dimensions for Adana Banquet Hall (1 unit = 1.00 meter, Y-up).
 */
export const HALL_DIMS = {
  // Horizontal extents (X)
  width: 28.40,
  halfWidth: 14.20,
  leftSeatingWidth: 9.20,
  centerWidth: 10.00,
  rightSeatingWidth: 9.20,

  // Depth extents (Z): Stage at -Z, Entrance/Arch at +Z
  stageBackZ: -26.50,
  prosceniumZ: -23.00,
  stageFrontEdgeZ: -22.80,
  stageApexZ: -18.20,
  stageHalfWidth: 11.80,
  stageWidth: 23.60,
  stageDepth: 8.30,
  stageHeight: 1.05,
  rearWallZ: 25.00,
  mainHallLength: 48.00,
  totalDepth: 51.50,

  // Vertical extents (Y)
  floorY: 0.00,
  dancefloorTopY: 0.004,
  wallHeight: 8.20,
  medallionCenterY: 4.20,
  medallionGoldDiameter: 1.60,
  medallionOuterDiameter: 2.90,
  drumTopY: 7.20,
  drumBottomY: 5.60,
  blackChandelierTopY: 6.80,
  blackChandelierBottomY: 5.50,
  fringeTopY: 9.40,
  fringeBottomMinY: 6.30,
  fringeBottomMaxY: 7.80,
  ribbonMinY: 8.40,
  ribbonMaxY: 9.20,
  trussMinY: 9.60,
  ceilingY: 10.20,

  // Dancefloor (~281 m²)
  dancefloorRunwayHalfWidth: 5.00,
  dancefloorRunwayMinZ: -18.20,
  dancefloorRunwayMaxZ: 6.80,
  dancefloorWingOuterX: 8.00,
  dancefloorWingInnerX: 5.00,
  dancefloorWingMinZ: -22.00,
  dancefloorWingMaxZ: -13.20,
  dancefloorTotalAreaM2: 281,

  // Rear semicircular arch zone
  archHalfWidth: 4.95,
  archStraightStartZ: 25.00,
  archStraightEndZ: 21.20,
  archRadius: 4.95,
  archPeakZ: 16.25,

  // Furniture dimensions
  tableHeight: 0.76,
  rect36Width: 1.12,
  rect36Length: 8.80,
  oval18Width: 1.50,
  oval18Length: 3.10,
  oval8Width: 2.00,
  oval8Length: 1.20,
  round12Diameter: 1.80,
  chairWidth: 0.46,
  chairDepth: 0.50,
  chairSeatY: 0.46,
  chairTopY: 0.94,
} as const;

/**
 * Smooth convex circular arc for the curved stage front apron:
 * sweeps from (±11.80, Z = -22.80) to convex apex (0, Z = -18.20).
 */
export function getStageFrontZ(x: number): number {
  const clampedX = Math.min(Math.abs(x), HALL_DIMS.stageHalfWidth);
  const sagitta = HALL_DIMS.stageApexZ - HALL_DIMS.stageFrontEdgeZ; // 4.60 m
  const radius =
    (HALL_DIMS.stageHalfWidth * HALL_DIMS.stageHalfWidth + sagitta * sagitta) /
    (2 * sagitta);
  const centerZ = HALL_DIMS.stageApexZ - radius;
  return centerZ + Math.sqrt(Math.max(0, radius * radius - clampedX * clampedX));
}

/**
 * Sampled points [x, z] along the curved stage front apron from left (-11.80) to right (+11.80).
 */
export const STAGE_CURVE_POINTS: ReadonlyArray<[number, number]> = Array.from(
  { length: 49 },
  (_, index) => {
    const t = index / 48;
    const x = -HALL_DIMS.stageHalfWidth + t * HALL_DIMS.stageWidth;
    return [Number(x.toFixed(4)), Number(getStageFrontZ(x).toFixed(4))];
  },
);

const WING_ROWS_Z = [-12.30, -2.10, 8.10, 18.30] as const;
const LEFT_COLS_X = [-12.45, -9.60, -6.75] as const;
const RIGHT_COLS_X = [6.75, 9.60, 12.45] as const;

const CENTER_COLS_X = [-3.75, -1.25, 1.25, 3.75] as const;
const CENTER_ROW_Z = 11.40;

const PHOTO_WING_ROWS_Z = [
  -15.60,
  -10.95,
  -6.30,
  -1.65,
  3.00,
  7.65,
  12.30,
  16.95,
  21.60,
] as const;

function buildPlanLayout(): TableSpec[] {
  const tables: TableSpec[] = [];
  let nextId = 1;

  // Left Wing: 12 × rect36 (4 rows × 3 cols; row 3 has 1 extra south end chair = 37 seats)
  WING_ROWS_Z.forEach((z, rowIdx) => {
    LEFT_COLS_X.forEach((x) => {
      const id = nextId++;
      const isBottomRow = rowIdx === 3;
      tables.push({
        id,
        label: `Стол №${id}`,
        zone: 'left',
        shape: 'rect36',
        x,
        z,
        rotationY: 0,
        seats: isBottomRow ? 37 : 36,
        width: HALL_DIMS.rect36Width,
        length: HALL_DIMS.rect36Length,
        ...(isBottomRow ? { extraEndChair: 'south' as const } : {}),
      });
    });
  });

  // Right Wing: 12 × rect36 (mirror of left wing; row 3 has 1 extra south end chair = 37 seats)
  WING_ROWS_Z.forEach((z, rowIdx) => {
    RIGHT_COLS_X.forEach((x) => {
      const id = nextId++;
      const isBottomRow = rowIdx === 3;
      tables.push({
        id,
        label: `Стол №${id}`,
        zone: 'right',
        shape: 'rect36',
        x,
        z,
        rotationY: 0,
        seats: isBottomRow ? 37 : 36,
        width: HALL_DIMS.rect36Width,
        length: HALL_DIMS.rect36Length,
        ...(isBottomRow ? { extraEndChair: 'south' as const } : {}),
      });
    });
  });

  // Center Zone below dancefloor, above VIP arch: 4 × rect36
  CENTER_COLS_X.forEach((x) => {
    const id = nextId++;
    tables.push({
      id,
      label: `Стол №${id}`,
      zone: 'center',
      shape: 'rect36',
      x,
      z: CENTER_ROW_Z,
      rotationY: 0,
      seats: 36,
      width: HALL_DIMS.rect36Width,
      length: HALL_DIMS.rect36Length,
    });
  });

  // Rear Semicircular Arch Zone: Tables #29 & #30 (oval18) + Table #31 (oval8)
  const archOval18X = [-1.65, 1.65] as const;
  archOval18X.forEach((x) => {
    const id = nextId++;
    tables.push({
      id,
      label: `Стол №${id}`,
      zone: 'arch',
      shape: 'oval18',
      x,
      z: 22.10,
      rotationY: 0,
      seats: 18,
      width: HALL_DIMS.oval18Width,
      length: HALL_DIMS.oval18Length,
    });
  });

  const vipId = nextId++;
  tables.push({
    id: vipId,
    label: `Стол №${vipId} (VIP)`,
    zone: 'arch',
    shape: 'oval8',
    x: 0.00,
    z: 18.25,
    rotationY: 0,
    seats: 8,
    width: HALL_DIMS.oval8Width,
    length: HALL_DIMS.oval8Length,
  });

  return tables;
}

/**
 * Blueprint seating plan: 31 tables (28 × rect36 + 2 × oval18 + 1 × oval8) = 1058 seats.
 */
export const TABLE_LAYOUT_PLAN: readonly TableSpec[] = buildPlanLayout();

if (TABLE_LAYOUT_PLAN.length !== 31) {
  throw new Error(
    `TABLE_LAYOUT_PLAN must contain exactly 31 tables, got ${TABLE_LAYOUT_PLAN.length}`,
  );
}
const planSeatTotal = TABLE_LAYOUT_PLAN.reduce((sum, t) => sum + t.seats, 0);
if (planSeatTotal !== 1058) {
  throw new Error(
    `TABLE_LAYOUT_PLAN must total exactly 1058 seats, got ${planSeatTotal}`,
  );
}

function buildPhotoLayout(): TableSpec[] {
  const tables: TableSpec[] = [];
  let nextId = 1;

  // Left Wing: 1 table in row 1 (outside dancefloor shoulder wing) + 8 rows × 2 = 17 tables
  PHOTO_WING_ROWS_Z.forEach((z, rowIdx) => {
    const cols = rowIdx === 0 ? [-11.50] : [-11.90, -7.70];
    cols.forEach((x) => {
      const id = nextId++;
      tables.push({
        id,
        label: `Стол №${id}`,
        zone: 'left',
        shape: 'round12',
        x,
        z,
        rotationY: 0,
        seats: 12,
        width: HALL_DIMS.round12Diameter,
        length: HALL_DIMS.round12Diameter,
      });
    });
  });

  // Right Wing: mirror of left wing = 17 tables
  PHOTO_WING_ROWS_Z.forEach((z, rowIdx) => {
    const cols = rowIdx === 0 ? [11.50] : [7.70, 11.90];
    cols.forEach((x) => {
      const id = nextId++;
      tables.push({
        id,
        label: `Стол №${id}`,
        zone: 'right',
        shape: 'round12',
        x,
        z,
        rotationY: 0,
        seats: 12,
        width: HALL_DIMS.round12Diameter,
        length: HALL_DIMS.round12Diameter,
      });
    });
  });

  // Center Zone below dancefloor: 2 rows × 3 = 6 tables
  const photoCenterRowsZ = [9.60, 14.10] as const;
  const photoCenterColsX = [-3.40, 0.00, 3.40] as const;
  photoCenterRowsZ.forEach((z) => {
    photoCenterColsX.forEach((x) => {
      const id = nextId++;
      tables.push({
        id,
        label: `Стол №${id}`,
        zone: 'center',
        shape: 'round12',
        x,
        z,
        rotationY: 0,
        seats: 12,
        width: HALL_DIMS.round12Diameter,
        length: HALL_DIMS.round12Diameter,
      });
    });
  });

  // Rear / Arch Zone: 4 round tables inside semicircular arch
  const archCoords: ReadonlyArray<[number, number]> = [
    [-1.90, 18.80],
    [1.90, 18.80],
    [-1.90, 22.40],
    [1.90, 22.40],
  ];
  archCoords.forEach(([x, z]) => {
    const id = nextId++;
    tables.push({
      id,
      label: `Стол №${id}`,
      zone: 'arch',
      shape: 'round12',
      x,
      z,
      rotationY: 0,
      seats: 12,
      width: HALL_DIMS.round12Diameter,
      length: HALL_DIMS.round12Diameter,
    });
  });

  return tables;
}

/**
 * Interior photo banquet mode: 44 round 12-seat tables (528 seats) leaving the curved marble dancefloor open.
 */
export const TABLE_LAYOUT_PHOTO: readonly TableSpec[] = buildPhotoLayout();

/**
 * Deterministic signed hash in [-1, +1] for subtle organic chair variation.
 */
function deterministicUnit(seedA: number, seedB: number): number {
  let h = (seedA * 374761393 + seedB * 668265263) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  h = h ^ (h >>> 16);
  return ((h & 0xffff) / 32767.5) - 1.0;
}

/**
 * Computes deterministic chair slots around any table, facing inward toward the table.
 */
export function computeChairSlotsForTable(table: TableSpec): ChairSlot[] {
  const localSlots: Array<{ lx: number; lz: number; targetX: number; targetZ: number }> = [];

  if (table.shape === 'rect36') {
    for (let i = 0; i < 18; i++) {
      const lz = -4.08 + i * 0.48;
      localSlots.push({ lx: -0.81, lz, targetX: 0, targetZ: lz });
      localSlots.push({ lx: 0.81, lz, targetX: 0, targetZ: lz });
    }
    if (table.extraEndChair === 'south') {
      localSlots.push({ lx: 0, lz: 4.68, targetX: 0, targetZ: 3.5 });
    }
  } else if (table.shape === 'oval18') {
    const zSteps = [-1.29, -0.86, -0.43, 0.0, 0.43, 0.86, 1.29];
    for (const lz of zSteps) {
      const taper = 0.07 * Math.pow(lz / 1.55, 2);
      const offsetX = 1.02 - taper;
      localSlots.push({ lx: -offsetX, lz, targetX: 0, targetZ: lz * 0.55 });
      localSlots.push({ lx: offsetX, lz, targetX: 0, targetZ: lz * 0.55 });
    }
    for (const lx of [-0.32, 0.32]) {
      localSlots.push({ lx, lz: -1.78, targetX: 0, targetZ: -0.90 });
      localSlots.push({ lx, lz: 1.78, targetX: 0, targetZ: 0.90 });
    }
  } else if (table.shape === 'oval8') {
    for (const lx of [-0.48, 0.0, 0.48]) {
      localSlots.push({ lx, lz: -0.86, targetX: lx * 0.45, targetZ: 0 });
      localSlots.push({ lx, lz: 0.86, targetX: lx * 0.45, targetZ: 0 });
    }
    localSlots.push({ lx: -1.26, lz: 0.0, targetX: 0, targetZ: 0 });
    localSlots.push({ lx: 1.26, lz: 0.0, targetX: 0, targetZ: 0 });
  } else {
    // round12
    const chairRadius = 1.18;
    const count = 12;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + 0.13;
      localSlots.push({
        lx: Math.cos(angle) * chairRadius,
        lz: Math.sin(angle) * chairRadius,
        targetX: 0,
        targetZ: 0,
      });
    }
  }

  const cosR = Math.cos(table.rotationY);
  const sinR = Math.sin(table.rotationY);

  return localSlots.map((slot, idx) => {
    const jx = deterministicUnit(table.id, idx * 3 + 1) * 0.015;
    const jz = deterministicUnit(table.id, idx * 3 + 2) * 0.015;
    const jYaw = deterministicUnit(table.id, idx * 3 + 3) * 0.03;

    const lx = slot.lx + jx;
    const lz = slot.lz + jz;

    const wx = table.x + lx * cosR + lz * sinR;
    const wz = table.z - lx * sinR + lz * cosR;

    const wTargetX = table.x + slot.targetX * cosR + slot.targetZ * sinR;
    const wTargetZ = table.z - slot.targetX * sinR + slot.targetZ * cosR;

    const yaw = Math.atan2(wTargetX - wx, wTargetZ - wz) + jYaw;

    return {
      x: Number(wx.toFixed(4)),
      z: Number(wz.toFixed(4)),
      rotationY: Number(yaw.toFixed(4)),
      tableId: table.id,
    };
  });
}

function buildColumnPositions(): ColumnSpec[] {
  const cols: ColumnSpec[] = [];

  // 9 pilasters per side wall (8 bays × 6.00 m = 48.00 m from Z = -23.00 to +25.00)
  for (let i = 0; i <= 8; i++) {
    const z = HALL_DIMS.prosceniumZ + i * 6.0;
    cols.push({
      id: `pilaster-L-${i}`,
      x: -HALL_DIMS.halfWidth + 0.16,
      z,
      width: 0.48,
      depth: 0.56,
      height: HALL_DIMS.wallHeight,
      kind: 'pilaster',
    });
    cols.push({
      id: `pilaster-R-${i}`,
      x: HALL_DIMS.halfWidth - 0.16,
      z,
      width: 0.48,
      depth: 0.56,
      height: HALL_DIMS.wallHeight,
      kind: 'pilaster',
    });
  }

  // Stage rear structural columns
  const stageRearX = [-10.50, -4.60, 4.60, 10.50] as const;
  stageRearX.forEach((x, idx) => {
    cols.push({
      id: `stage-rear-${idx}`,
      x,
      z: HALL_DIMS.stageBackZ + 0.25,
      width: 0.52,
      depth: 0.52,
      height: HALL_DIMS.ceilingY,
      kind: 'stageRear',
    });
  });

  // Entrance arch piers at rear wall and semicircle spring points
  const archCoords: ReadonlyArray<[string, number, number]> = [
    ['arch-entry-L-rear', -HALL_DIMS.archHalfWidth, HALL_DIMS.rearWallZ - 0.25],
    ['arch-entry-R-rear', HALL_DIMS.archHalfWidth, HALL_DIMS.rearWallZ - 0.25],
    ['arch-entry-L-spring', -HALL_DIMS.archHalfWidth, HALL_DIMS.archStraightEndZ],
    ['arch-entry-R-spring', HALL_DIMS.archHalfWidth, HALL_DIMS.archStraightEndZ],
  ];
  archCoords.forEach(([id, x, z]) => {
    cols.push({
      id,
      x,
      z,
      width: 0.45,
      depth: 0.45,
      height: HALL_DIMS.wallHeight,
      kind: 'archEntry',
    });
  });

  return cols;
}

export const COLUMN_POSITIONS: readonly ColumnSpec[] = buildColumnPositions();

/**
 * 3 iconic giant circular drum fringe chandeliers along the central axis (X = 0).
 */
export const CHANDELIER_DRUMS: readonly ChandelierDrumSpec[] = [
  {
    id: 'drum-south',
    x: 0.0,
    z: 3.50,
    diameter: 5.60,
    topY: HALL_DIMS.drumTopY,
    bottomY: HALL_DIMS.drumBottomY,
    tiers: 3,
  },
  {
    id: 'drum-center',
    x: 0.0,
    z: -4.50,
    diameter: 5.20,
    topY: HALL_DIMS.drumTopY,
    bottomY: HALL_DIMS.drumBottomY,
    tiers: 3,
  },
  {
    id: 'drum-north',
    x: 0.0,
    z: -12.50,
    diameter: 4.80,
    topY: HALL_DIMS.drumTopY,
    bottomY: HALL_DIMS.drumBottomY,
    tiers: 3,
  },
];

function buildBlackChandelierPositions(): BlackChandelierSpec[] {
  const list: BlackChandelierSpec[] = [];
  let idx = 1;

  const wingZ = [-15.50, -9.80, -4.10, 1.60, 7.30, 13.00, 18.70] as const;
  const wingX = [-11.20, -7.30, 7.30, 11.20] as const;

  for (const x of wingX) {
    for (const z of wingZ) {
      list.push({
        id: `black-chand-${idx++}`,
        x,
        y: 6.15,
        z,
        scale: 1.0,
      });
    }
  }

  // Center-south & perimeter accents (8 more -> 36 total)
  const accentCoords: ReadonlyArray<[number, number, number]> = [
    [-3.40, 6.20, 11.00],
    [3.40, 6.20, 11.00],
    [-3.40, 6.20, 17.50],
    [3.40, 6.20, 17.50],
    [-3.40, 6.20, 22.20],
    [3.40, 6.20, 22.20],
    [-3.60, 6.25, -17.50],
    [3.60, 6.25, -17.50],
  ];

  for (const [x, y, z] of accentCoords) {
    list.push({
      id: `black-chand-${idx++}`,
      x,
      y,
      z,
      scale: 0.96,
    });
  }

  return list;
}

/**
 * 36 black multi-arm candle chandeliers distributed over seating wings & perimeter (Y = 5.50 .. 6.80 m).
 */
export const BLACK_CHANDELIER_POSITIONS: readonly BlackChandelierSpec[] =
  buildBlackChandelierPositions();

/**
 * Curated camera viewpoints for instant tour transitions.
 */
export const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    id: 'photo',
    label: 'Как на фото',
    position: [8.02, 2.20, 19.28],
    target: [-1.50, 2.35, -13.50],
    fov: 56,
    defaultMode: 'orbit',
  },
  {
    id: 'dancefloor',
    label: 'Танцпол',
    position: [0.00, 1.68, 5.50],
    target: [0.00, 2.15, -22.00],
    fov: 56,
    defaultMode: 'walk',
  },
  {
    id: 'stage',
    label: 'Сцена',
    position: [0.00, 2.73, -20.40],
    target: [0.00, 2.00, 15.00],
    fov: 58,
    defaultMode: 'walk',
  },
  {
    id: 'entrance',
    label: 'Вход',
    position: [0.00, 1.68, 24.10],
    target: [0.00, 2.40, -18.00],
    fov: 56,
    defaultMode: 'walk',
  },
  {
    id: 'topPlan',
    label: 'План сверху',
    position: [0.00, 48.00, 0.50],
    target: [0.00, 0.00, -0.75],
    fov: 50,
    defaultMode: 'orbit',
  },
];
