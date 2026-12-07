import type * as THREE from 'three';

export type LayoutMode = 'plan' | 'photo';

export type LightingMood = 'reception' | 'banquet' | 'concert';

export type TableShape = 'rect36' | 'oval18' | 'oval8' | 'round12';

export type TableZone = 'left' | 'right' | 'center' | 'arch' | 'rear';

export interface TableSpec {
  id: number;
  label: string;
  zone: TableZone;
  shape: TableShape;
  /** World X coordinate of table center in meters */
  x: number;
  /** World Z coordinate of table center in meters */
  z: number;
  /** Y-axis rotation in radians */
  rotationY: number;
  /** Number of seats at this table */
  seats: number;
  /** Local X-axis width of the tabletop in meters */
  width: number;
  /** Local Z-axis length of the tabletop in meters */
  length: number;
  /** Optional extra chair placed at a table end */
  extraEndChair?: 'south';
}

/**
 * World placement for a single banquet chair.
 * Local chair geometry faces +Z (backrest at -Z, seat front at +Z),
 * so `rotationY = atan2(dx, dz)` points the chair inward toward its table.
 */
export interface ChairSlot {
  x: number;
  z: number;
  rotationY: number;
  tableId: number;
}

export type CameraPresetId = 'photo' | 'dancefloor' | 'stage' | 'entrance' | 'topPlan';

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
  defaultMode?: 'walk' | 'orbit';
}

export interface GeometryMaterialPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  name: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface TableAssetBundle {
  shape: TableShape;
  parts: GeometryMaterialPart[];
  dispose: () => void;
}

export interface ChairAssetBundle {
  velvetGeometry: THREE.BufferGeometry;
  velvetMaterial: THREE.Material;
  goldFrameGeometry: THREE.BufferGeometry;
  goldFrameMaterial: THREE.Material;
  dispose: () => void;
}

export interface StageBuildResult {
  group: THREE.Group;
  update: (elapsedTime: number, delta: number, mood: LightingMood) => void;
  setMood: (mood: LightingMood) => void;
  dispose: () => void;
}

export interface HallShellResult {
  group: THREE.Group;
  floorMeshes: THREE.Object3D[];
  scaleHumansGroup: THREE.Group;
  dimensionsGroup: THREE.Group;
  setShowHumans: (visible: boolean) => void;
  setShowDimensions: (visible: boolean) => void;
  dispose: () => void;
}

export interface CeilingLightsResult {
  group: THREE.Group;
  ceilingGroup: THREE.Group;
  setCeilingVisible: (visible: boolean) => void;
  setMood: (mood: LightingMood) => void;
  setLightingMood: (mood: LightingMood) => void;
  refreshShadows: () => void;
  update: (elapsedTime: number, delta: number) => void;
  dispose: () => void;
}

export interface SeatingLayoutResult {
  group: THREE.Group;
  raycastMeshes: THREE.Object3D[];
  getPickables: () => THREE.Object3D[];
  setLayoutMode: (mode: LayoutMode) => void;
  getLayoutMode: () => LayoutMode;
  getTables: () => TableSpec[];
  getChairCount: () => number;
  getTableById: (id: number) => TableSpec | undefined;
  highlightTable: (id: number | null) => void;
  dispose: () => void;
}

export interface ColumnSpec {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  kind: 'pilaster' | 'stageRear' | 'archEntry';
}

export interface ChandelierDrumSpec {
  id: string;
  x: number;
  z: number;
  diameter: number;
  topY: number;
  bottomY: number;
  tiers: number;
}

export interface BlackChandelierSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  scale: number;
}
