import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CAMERA_PRESETS, HALL_DIMS, getStageFrontZ } from '../config/hallSpec';
import type { CameraPresetId, TableSpec } from '../types/assets';

export type NavMode = 'walk' | 'orbit';

export interface RulerState {
  active: boolean;
  pointA: THREE.Vector3 | null;
  pointB: THREE.Vector3 | null;
  distanceMeters: number | null;
  isPreview: boolean;
}

export interface HallNavigatorOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
  walkableTargets: THREE.Object3D[];
  rulerTargets: THREE.Object3D[];
  getPickables: () => THREE.Object3D[];
  onTableSelect?: (table: TableSpec | null) => void;
  onModeChange?: (mode: NavMode) => void;
  onPresetChange?: (preset: CameraPresetId | null) => void;
  onPointerLockChange?: (locked: boolean) => void;
  onRulerChange?: (state: RulerState) => void;
}

interface CameraTransition {
  active: boolean;
  elapsed: number;
  duration: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startLook: THREE.Vector3;
  endLook: THREE.Vector3;
  startFov: number;
  endFov: number;
  targetMode: NavMode;
  preserveCustomHeight: boolean;
}

const WALK_SPEED = 1.8;
const SPRINT_SPEED = 4.5;
const MIN_EYE_HEIGHT = 1.50;
const MAX_EYE_HEIGHT = 2.00;
const DEFAULT_EYE_HEIGHT = 1.68;
const DEFAULT_WALK_FOV = 55;

const BOUND_MIN_X = -13.6;
const BOUND_MAX_X = 13.6;
const BOUND_MIN_Z = -25.4;
const BOUND_MAX_Z = 24.3;

const MAX_PITCH = THREE.MathUtils.degToRad(76);

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function clampHallXZ(x: number, z: number): [number, number] {
  return [
    THREE.MathUtils.clamp(x, BOUND_MIN_X, BOUND_MAX_X),
    THREE.MathUtils.clamp(z, BOUND_MIN_Z, BOUND_MAX_Z),
  ];
}

/**
 * Returns the floor/stage surface elevation (0.00 m on carpet, 0.004 m on dancefloor,
 * 0..1.05 m on staircases, +1.05 m on the curved stage deck).
 */
export function getGroundHeightAt(x: number, z: number): number {
  const absX = Math.abs(x);

  // Side staircases: X in [9.15, 11.15], Z in [-24.90, -23.00]
  if (absX >= 9.15 && absX <= 11.18 && z >= -24.92 && z <= -22.98) {
    const t = THREE.MathUtils.clamp((11.15 - absX) / 2.0, 0, 1);
    return t * HALL_DIMS.stageHeight;
  }

  // Curved stage platform footprint
  if (z >= HALL_DIMS.stageBackZ && z <= HALL_DIMS.stageApexZ + 0.02 && absX <= HALL_DIMS.stageHalfWidth) {
    const frontZ = getStageFrontZ(x);
    if (z <= frontZ + 0.02) {
      // Narrower rear shoulders behind proscenium line Z = -23.00
      let maxHalfW: number = HALL_DIMS.stageHalfWidth;
      if (z < -24.85) {
        const backT = THREE.MathUtils.clamp((z - HALL_DIMS.stageBackZ) / (-24.85 - HALL_DIMS.stageBackZ), 0, 1);
        maxHalfW = THREE.MathUtils.lerp(7.10, 9.15, backT);
      } else if (z < HALL_DIMS.prosceniumZ) {
        maxHalfW = 9.15;
      } else {
        const wingT = THREE.MathUtils.clamp((z - HALL_DIMS.prosceniumZ) / 0.20, 0, 1);
        maxHalfW = THREE.MathUtils.lerp(9.15, HALL_DIMS.stageHalfWidth, wingT);
      }

      if (absX <= maxHalfW) {
        return HALL_DIMS.stageHeight;
      }
    }
  }

  // Dancefloor top sits at Y = 0.004 m
  const onRunway =
    absX <= HALL_DIMS.dancefloorRunwayHalfWidth &&
    z >= HALL_DIMS.dancefloorRunwayMinZ &&
    z <= HALL_DIMS.dancefloorRunwayMaxZ;
  const onWing =
    absX <= HALL_DIMS.dancefloorWingOuterX &&
    z >= HALL_DIMS.dancefloorWingMinZ &&
    z <= HALL_DIMS.dancefloorWingMaxZ &&
    z > getStageFrontZ(x);

  return onRunway || onWing ? HALL_DIMS.dancefloorTopY : HALL_DIMS.floorY;
}

/**
 * Computes yaw/pitch from a world look direction vector (Three.js YXZ Euler convention).
 */
function directionToYawPitch(dir: THREE.Vector3): { yaw: number; pitch: number } {
  const norm = dir.clone().normalize();
  const yaw = Math.atan2(-norm.x, -norm.z);
  const pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(norm.y, -1, 1)), -MAX_PITCH, MAX_PITCH);
  return { yaw, pitch };
}

export class HallNavigator {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly walkableTargets: THREE.Object3D[];
  private readonly rulerTargets: THREE.Object3D[];
  private readonly getPickables: () => THREE.Object3D[];

  private readonly onTableSelect?: (table: TableSpec | null) => void;
  private readonly onModeChange?: (mode: NavMode) => void;
  private readonly onPresetChange?: (preset: CameraPresetId | null) => void;
  private readonly onPointerLockChange?: (locked: boolean) => void;
  private readonly onRulerChange?: (state: RulerState) => void;

  private readonly orbitControls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  private mode: NavMode = 'walk';
  private eyeHeight = DEFAULT_EYE_HEIGHT;
  private currentGroundY = 0;
  private preserveCustomHeight = false;

  private yaw = 0;
  private pitch = 0;
  private readonly walkEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private readonly keysDown = new Set<string>();
  private readonly velocityXZ = new THREE.Vector2(0, 0);

  private isPointerDown = false;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private dragDistance = 0;

  private transition: CameraTransition = {
    active: false,
    elapsed: 0,
    duration: 1.0,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startLook: new THREE.Vector3(),
    endLook: new THREE.Vector3(),
    startFov: DEFAULT_WALK_FOV,
    endFov: DEFAULT_WALK_FOV,
    targetMode: 'walk',
    preserveCustomHeight: false,
  };

  // Floor hover reticle
  private readonly reticleGroup: THREE.Group;
  private readonly reticleRingMat: THREE.MeshBasicMaterial;
  private readonly reticleDotMat: THREE.MeshBasicMaterial;

  // 3D Interactive Distance Ruler
  private rulerActive = false;
  private rulerPointA: THREE.Vector3 | null = null;
  private rulerPointB: THREE.Vector3 | null = null;
  private rulerPreviewPoint: THREE.Vector3 | null = null;
  private readonly rulerGroup: THREE.Group;
  private readonly rulerSphereA: THREE.Mesh;
  private readonly rulerSphereB: THREE.Mesh;
  private readonly rulerBeamMesh: THREE.Mesh;
  private readonly rulerLine: THREE.Line;
  private readonly rulerMat: THREE.MeshStandardMaterial;
  private readonly rulerLineMat: THREE.LineBasicMaterial;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private elapsedClock = 0;

  // Reusable scratch vectors
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(options: HallNavigatorOptions) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.domElement = options.domElement;
    this.walkableTargets = options.walkableTargets;
    this.rulerTargets = options.rulerTargets;
    this.getPickables = options.getPickables;
    this.onTableSelect = options.onTableSelect;
    this.onModeChange = options.onModeChange;
    this.onPresetChange = options.onPresetChange;
    this.onPointerLockChange = options.onPointerLockChange;
    this.onRulerChange = options.onRulerChange;

    this.camera.fov = DEFAULT_WALK_FOV;
    this.camera.updateProjectionMatrix();

    // OrbitControls setup (disabled by default in 'walk' mode)
    this.orbitControls = new OrbitControls(this.camera, this.domElement);
    this.orbitControls.enableDamping = true;
    this.orbitControls.dampingFactor = 0.075;
    this.orbitControls.maxPolarAngle = Math.PI * 0.495;
    this.orbitControls.minPolarAngle = 0.02;
    this.orbitControls.minDistance = 1.8;
    this.orbitControls.maxDistance = 72;
    this.orbitControls.panSpeed = 0.85;
    this.orbitControls.rotateSpeed = 0.72;
    this.orbitControls.enabled = false;

    // Floor hover reticle
    this.reticleGroup = new THREE.Group();
    this.reticleGroup.name = 'walk-floor-reticle';
    this.reticleGroup.visible = false;

    const ringGeom = new THREE.RingGeometry(0.18, 0.25, 36);
    ringGeom.rotateX(-Math.PI / 2);
    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: 0xf4cf7b,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(ringGeom, this.reticleRingMat);
    ringMesh.renderOrder = 20;

    const dotGeom = new THREE.CircleGeometry(0.055, 24);
    dotGeom.rotateX(-Math.PI / 2);
    this.reticleDotMat = new THREE.MeshBasicMaterial({
      color: 0xfff2cc,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const dotMesh = new THREE.Mesh(dotGeom, this.reticleDotMat);
    dotMesh.renderOrder = 21;

    this.reticleGroup.add(ringMesh, dotMesh);
    this.scene.add(this.reticleGroup);
    this.disposables.push(ringGeom, this.reticleRingMat, dotGeom, this.reticleDotMat);

    // 3D Ruler visual objects
    this.rulerGroup = new THREE.Group();
    this.rulerGroup.name = 'distance-ruler-3d';

    const sphereGeom = new THREE.SphereGeometry(0.075, 20, 16);
    this.rulerMat = new THREE.MeshStandardMaterial({
      color: 0xf7d682,
      emissive: 0xd9a134,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.85,
    });

    this.rulerSphereA = new THREE.Mesh(sphereGeom, this.rulerMat);
    this.rulerSphereA.visible = false;
    this.rulerSphereA.renderOrder = 25;

    this.rulerSphereB = new THREE.Mesh(sphereGeom, this.rulerMat);
    this.rulerSphereB.visible = false;
    this.rulerSphereB.renderOrder = 25;

    const beamGeom = new THREE.CylinderGeometry(0.018, 0.018, 1.0, 10);
    this.rulerBeamMesh = new THREE.Mesh(beamGeom, this.rulerMat);
    this.rulerBeamMesh.visible = false;
    this.rulerBeamMesh.renderOrder = 24;

    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
    this.rulerLineMat = new THREE.LineBasicMaterial({
      color: 0xffe49e,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    this.rulerLine = new THREE.Line(lineGeom, this.rulerLineMat);
    this.rulerLine.visible = false;
    this.rulerLine.renderOrder = 26;

    this.rulerGroup.add(this.rulerSphereA, this.rulerSphereB, this.rulerBeamMesh, this.rulerLine);
    this.scene.add(this.rulerGroup);
    this.disposables.push(sphereGeom, beamGeom, lineGeom, this.rulerMat, this.rulerLineMat);

    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);

    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('pointerleave', this.handlePointerLeave);
  }

  private unbindEvents(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);

    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
  }

  private readonly handleBlur = (): void => {
    this.keysDown.clear();
    this.isPointerDown = false;
  };

  private readonly handlePointerLockChange = (): void => {
    const locked = this.isPointerLocked();
    if (locked) {
      this.reticleGroup.visible = false;
    }
    this.onPointerLockChange?.(locked);
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.type !== 'range' &&
      active.type !== 'checkbox'
    ) {
      return;
    }
    if (active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) {
      return;
    }

    if (e.code === 'KeyL' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (this.mode === 'walk') {
        this.togglePointerLock();
      }
      return;
    }

    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'KeyW' ||
      e.code === 'KeyA' ||
      e.code === 'KeyS' ||
      e.code === 'KeyD' ||
      e.code === 'ShiftLeft' ||
      e.code === 'ShiftRight'
    ) {
      if (this.mode === 'walk' && e.code.startsWith('Arrow')) {
        e.preventDefault();
      }
      this.keysDown.add(e.code);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (this.isPointerLocked()) {
      // In pointer-lock FPS mode, clicking can place ruler point or pick center screen
      this.handleClickAtClient(
        this.domElement.getBoundingClientRect().left + this.domElement.clientWidth * 0.5,
        this.domElement.getBoundingClientRect().top + this.domElement.clientHeight * 0.5,
      );
      return;
    }

    this.isPointerDown = true;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragDistance = 0;
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.isPointerLocked()) {
      if (this.mode === 'walk') {
        const sensitivity = 0.0022;
        this.yaw -= e.movementX * sensitivity;
        this.pitch = THREE.MathUtils.clamp(
          this.pitch - e.movementY * sensitivity,
          -MAX_PITCH,
          MAX_PITCH,
        );
        this.transition.active = false;
        this.applyWalkOrientation();
      }
      return;
    }

    if (this.isPointerDown) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.dragDistance += Math.hypot(dx, dy);
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.mode === 'walk') {
        const sensitivity = 0.0032;
        this.yaw += dx * sensitivity;
        this.pitch = THREE.MathUtils.clamp(
          this.pitch + dy * sensitivity,
          -MAX_PITCH,
          MAX_PITCH,
        );
        this.transition.active = false;
        this.applyWalkOrientation();
        this.domElement.style.cursor = 'grabbing';
        this.reticleGroup.visible = false;
      }
      return;
    }

    // Hover feedback (reticle, table pointer cursor, or ruler preview)
    this.updateHover(e.clientX, e.clientY);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;

    if (this.mode === 'walk') {
      this.domElement.style.cursor = this.rulerActive ? 'crosshair' : 'grab';
    }

    const totalMoved = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
    if (totalMoved < 5 && this.dragDistance < 8 && e.button === 0) {
      this.handleClickAtClient(e.clientX, e.clientY);
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.reticleGroup.visible = false;
  };

  private setRaycasterFromClient(clientX: number, clientY: number): boolean {
    const rect = this.domElement.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return false;
    }

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    return true;
  }

  private raycastRulerPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    if (!this.setRaycasterFromClient(clientX, clientY)) return null;
    this.raycaster.layers.set(0);
    const hits = this.raycaster.intersectObjects(this.rulerTargets, true);
    for (const hit of hits) {
      if (!hit.object.visible) continue;
      // Ignore invisible picking proxies, scale helpers, dimension lines, or volumetric light cones
      if (hit.object.name.includes('beam')) continue;
      if (hit.object instanceof THREE.Mesh) {
        const mat = Array.isArray(hit.object.material) ? hit.object.material[0] : hit.object.material;
        if (mat && mat.transparent && !mat.depthWrite) continue;
        return hit.point.clone();
      }
    }
    return null;
  }

  private raycastWalkableFloor(clientX: number, clientY: number): THREE.Vector3 | null {
    if (!this.setRaycasterFromClient(clientX, clientY)) return null;
    this.raycaster.layers.set(0);
    const hits = this.raycaster.intersectObjects(this.walkableTargets, false);
    if (hits.length === 0) return null;
    return hits[0].point.clone();
  }

  private raycastTableProxy(clientX: number, clientY: number): TableSpec | null {
    if (!this.setRaycasterFromClient(clientX, clientY)) return null;
    this.raycaster.layers.set(1);
    const hits = this.raycaster.intersectObjects(this.getPickables(), false);
    if (hits.length === 0) return null;
    const tableSpec = hits[0].object.userData.tableSpec as TableSpec | undefined;
    return tableSpec ?? null;
  }

  private updateHover(clientX: number, clientY: number): void {
    if (this.rulerActive) {
      this.domElement.style.cursor = 'crosshair';
      const pt = this.raycastRulerPoint(clientX, clientY);
      if (pt) {
        this.reticleGroup.position.set(pt.x, pt.y + 0.015, pt.z);
        this.reticleGroup.visible = true;
        if (this.rulerPointA && !this.rulerPointB) {
          this.rulerPreviewPoint = pt;
          this.syncRulerVisuals();
          this.emitRulerState(true);
        }
      } else {
        this.reticleGroup.visible = false;
      }
      return;
    }

    const hoveredTable = this.raycastTableProxy(clientX, clientY);
    if (hoveredTable) {
      this.domElement.style.cursor = 'pointer';
      this.reticleGroup.visible = false;
      return;
    }

    if (this.mode === 'walk') {
      const floorHit = this.raycastWalkableFloor(clientX, clientY);
      if (floorHit) {
        const [cx, cz] = clampHallXZ(floorHit.x, floorHit.z);
        const gy = getGroundHeightAt(cx, cz);
        this.reticleGroup.position.set(cx, gy + 0.015, cz);
        this.reticleGroup.visible = true;
        this.domElement.style.cursor = 'pointer';
        return;
      }
      this.domElement.style.cursor = 'grab';
      this.reticleGroup.visible = false;
    } else {
      this.domElement.style.cursor = 'grab';
      this.reticleGroup.visible = false;
    }
  }

  private handleClickAtClient(clientX: number, clientY: number): void {
    if (this.rulerActive) {
      const pt = this.raycastRulerPoint(clientX, clientY);
      if (!pt) return;

      if (!this.rulerPointA || (this.rulerPointA && this.rulerPointB)) {
        this.rulerPointA = pt;
        this.rulerPointB = null;
        this.rulerPreviewPoint = null;
        this.syncRulerVisuals();
        this.emitRulerState(false);
      } else {
        this.rulerPointB = pt;
        this.rulerPreviewPoint = null;
        this.syncRulerVisuals();
        this.emitRulerState(false);
      }
      return;
    }

    // 1. Check table selection on layer 1
    const pickedTable = this.raycastTableProxy(clientX, clientY);
    if (pickedTable) {
      this.onTableSelect?.(pickedTable);
      return;
    }

    // 2. Click-on-floor smooth teleport/glide in walk mode
    if (this.mode === 'walk') {
      const floorHit = this.raycastWalkableFloor(clientX, clientY);
      if (floorHit) {
        this.onTableSelect?.(null);
        this.teleportTo(floorHit.x, floorHit.z);
      }
    }
  }

  private applyWalkOrientation(): void {
    this.walkEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.walkEuler);
  }

  private syncRulerVisuals(): void {
    if (!this.rulerPointA) {
      this.rulerSphereA.visible = false;
      this.rulerSphereB.visible = false;
      this.rulerBeamMesh.visible = false;
      this.rulerLine.visible = false;
      return;
    }

    this.rulerSphereA.position.copy(this.rulerPointA);
    this.rulerSphereA.visible = true;

    const endPt = this.rulerPointB ?? this.rulerPreviewPoint;
    if (!endPt) {
      this.rulerSphereB.visible = false;
      this.rulerBeamMesh.visible = false;
      this.rulerLine.visible = false;
      return;
    }

    this.rulerSphereB.position.copy(endPt);
    this.rulerSphereB.visible = true;

    const dist = this.rulerPointA.distanceTo(endPt);
    if (dist > 0.001) {
      const mid = new THREE.Vector3().addVectors(this.rulerPointA, endPt).multiplyScalar(0.5);
      const dir = new THREE.Vector3().subVectors(endPt, this.rulerPointA).normalize();
      this.rulerBeamMesh.position.copy(mid);
      this.rulerBeamMesh.scale.set(1, dist, 1);
      this.rulerBeamMesh.quaternion.setFromUnitVectors(this.tmpUp, dir);
      this.rulerBeamMesh.visible = true;

      const posAttr = this.rulerLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, this.rulerPointA.x, this.rulerPointA.y, this.rulerPointA.z);
      posAttr.setXYZ(1, endPt.x, endPt.y, endPt.z);
      posAttr.needsUpdate = true;
      this.rulerLine.geometry.computeBoundingSphere();
      this.rulerLine.visible = true;
    } else {
      this.rulerBeamMesh.visible = false;
      this.rulerLine.visible = false;
    }
  }

  private emitRulerState(isPreview: boolean): void {
    const endPt = this.rulerPointB ?? this.rulerPreviewPoint;
    const distanceMeters =
      this.rulerPointA && endPt ? this.rulerPointA.distanceTo(endPt) : null;
    this.onRulerChange?.({
      active: this.rulerActive,
      pointA: this.rulerPointA ? this.rulerPointA.clone() : null,
      pointB: this.rulerPointB ? this.rulerPointB.clone() : null,
      distanceMeters,
      isPreview,
    });
  }

  public getMode(): NavMode {
    return this.mode;
  }

  public setMode(mode: NavMode): void {
    if (this.mode === mode) return;
    this.transition.active = false;
    this.mode = mode;

    if (mode === 'orbit') {
      if (this.isPointerLocked()) {
        document.exitPointerLock();
      }
      this.reticleGroup.visible = false;
      this.camera.getWorldDirection(this.tmpForward);
      this.orbitControls.target
        .copy(this.camera.position)
        .addScaledVector(this.tmpForward, 8.0);
      this.orbitControls.target.x = THREE.MathUtils.clamp(this.orbitControls.target.x, -14, 14);
      this.orbitControls.target.y = THREE.MathUtils.clamp(this.orbitControls.target.y, 0.2, 8.0);
      this.orbitControls.target.z = THREE.MathUtils.clamp(this.orbitControls.target.z, -26, 25);
      this.orbitControls.enabled = true;
      this.orbitControls.update();
      this.domElement.style.cursor = this.rulerActive ? 'crosshair' : 'grab';
    } else {
      this.orbitControls.enabled = false;
      const [cx, cz] = clampHallXZ(this.camera.position.x, this.camera.position.z);
      this.camera.position.x = cx;
      this.camera.position.z = cz;
      this.currentGroundY = getGroundHeightAt(cx, cz);
      this.preserveCustomHeight = false;

      this.camera.getWorldDirection(this.tmpForward);
      const { yaw, pitch } = directionToYawPitch(this.tmpForward);
      this.yaw = yaw;
      this.pitch = pitch;
      this.applyWalkOrientation();
      this.domElement.style.cursor = this.rulerActive ? 'crosshair' : 'grab';
    }

    this.onModeChange?.(mode);
  }

  public toggleMode(): NavMode {
    const next: NavMode = this.mode === 'walk' ? 'orbit' : 'walk';
    this.setMode(next);
    return next;
  }

  public getEyeHeight(): number {
    return this.eyeHeight;
  }

  public setEyeHeight(h: number): void {
    this.eyeHeight = THREE.MathUtils.clamp(h, MIN_EYE_HEIGHT, MAX_EYE_HEIGHT);
    this.preserveCustomHeight = false;
    if (this.mode === 'walk' && !this.transition.active) {
      this.currentGroundY = getGroundHeightAt(this.camera.position.x, this.camera.position.z);
      this.camera.position.y = this.currentGroundY + this.eyeHeight;
    }
  }

  public isPointerLocked(): boolean {
    return document.pointerLockElement === this.domElement;
  }

  public setPointerLock(enabled: boolean): void {
    if (enabled) {
      if (this.mode !== 'walk') {
        this.setMode('walk');
      }
      if (!this.isPointerLocked()) {
        void this.domElement.requestPointerLock?.();
      }
    } else if (this.isPointerLocked()) {
      document.exitPointerLock();
    }
  }

  public togglePointerLock(): void {
    this.setPointerLock(!this.isPointerLocked());
  }

  public isRulerActive(): boolean {
    return this.rulerActive;
  }

  public setRulerActive(active: boolean): void {
    this.rulerActive = active;
    if (!active) {
      this.clearRuler();
      this.reticleGroup.visible = false;
      this.domElement.style.cursor = 'grab';
    } else {
      if (this.isPointerLocked()) {
        document.exitPointerLock();
      }
      this.domElement.style.cursor = 'crosshair';
      this.emitRulerState(false);
    }
  }

  public clearRuler(): void {
    this.rulerPointA = null;
    this.rulerPointB = null;
    this.rulerPreviewPoint = null;
    this.syncRulerVisuals();
    this.emitRulerState(false);
  }

  /**
   * Smoothly glides the camera in Walk Mode to world coordinate (x, z) while keeping current look angle.
   */
  public teleportTo(x: number, z: number): void {
    const [cx, cz] = clampHallXZ(x, z);
    const groundY = getGroundHeightAt(cx, cz);

    if (this.mode === 'orbit') {
      // Shift both camera and orbit target horizontally to center on clicked minimap point
      const dx = cx - this.orbitControls.target.x;
      const dz = cz - this.orbitControls.target.z;
      const endPos = this.camera.position.clone().add(new THREE.Vector3(dx, 0, dz));
      const endLook = new THREE.Vector3(cx, groundY + 0.8, cz);
      this.startTransition(endPos, endLook, this.camera.fov, 'orbit', 0.65, false);
      return;
    }

    this.camera.getWorldDirection(this.tmpForward);
    const endPos = new THREE.Vector3(cx, groundY + this.eyeHeight, cz);
    const endLook = endPos.clone().addScaledVector(this.tmpForward, 10);

    this.preserveCustomHeight = false;
    this.startTransition(endPos, endLook, this.camera.fov, 'walk', 0.65, false);
    this.onPresetChange?.(null);
  }

  public goToPreset(id: CameraPresetId, instant = false): void {
    const preset = CAMERA_PRESETS.find((p) => p.id === id);
    if (!preset) return;

    const targetMode: NavMode = id === 'topPlan' ? 'orbit' : 'walk';
    const endPos = new THREE.Vector3(...preset.position);
    const endLook = new THREE.Vector3(...preset.target);
    const endFov = preset.fov ?? DEFAULT_WALK_FOV;

    // For 'photo' starting view, keep its elevated Y = 2.20 m until user walks/teleports
    const preserveCustomHeight = id === 'photo';
    if (targetMode === 'walk' && !preserveCustomHeight) {
      const groundY = getGroundHeightAt(endPos.x, endPos.z);
      endPos.y = groundY + this.eyeHeight;
    }

    if (instant) {
      this.transition.active = false;
      this.mode = targetMode;
      this.preserveCustomHeight = preserveCustomHeight;
      this.orbitControls.enabled = targetMode === 'orbit';
      this.camera.position.copy(endPos);
      this.camera.fov = endFov;
      this.camera.updateProjectionMatrix();

      if (targetMode === 'orbit') {
        this.orbitControls.target.copy(endLook);
        this.orbitControls.update();
      } else {
        const dir = new THREE.Vector3().subVectors(endLook, endPos).normalize();
        const { yaw, pitch } = directionToYawPitch(dir);
        this.yaw = yaw;
        this.pitch = pitch;
        this.applyWalkOrientation();
        this.currentGroundY = getGroundHeightAt(endPos.x, endPos.z);
      }

      this.onModeChange?.(targetMode);
      this.onPresetChange?.(id);
      return;
    }

    this.startTransition(endPos, endLook, endFov, targetMode, 1.05, preserveCustomHeight);
    this.onPresetChange?.(id);
  }

  private startTransition(
    endPos: THREE.Vector3,
    endLook: THREE.Vector3,
    endFov: number,
    targetMode: NavMode,
    duration: number,
    preserveCustomHeight: boolean,
  ): void {
    if (targetMode === 'orbit' && this.isPointerLocked()) {
      document.exitPointerLock();
    }

    this.camera.getWorldDirection(this.tmpForward);
    const startLook =
      this.mode === 'orbit'
        ? this.orbitControls.target.clone()
        : this.camera.position.clone().addScaledVector(this.tmpForward, 10);

    this.orbitControls.enabled = false;

    this.transition = {
      active: true,
      elapsed: 0,
      duration,
      startPos: this.camera.position.clone(),
      endPos,
      startLook,
      endLook,
      startFov: this.camera.fov,
      endFov,
      targetMode,
      preserveCustomHeight,
    };

    if (this.mode !== targetMode) {
      this.mode = targetMode;
      this.onModeChange?.(targetMode);
    }
  }

  public update(delta: number): void {
    const dt = Math.min(delta, 0.1);
    this.elapsedClock += dt;

    // Gentle pulse on floor reticle
    if (this.reticleGroup.visible) {
      const pulse = 1 + Math.sin(this.elapsedClock * 5.0) * 0.08;
      this.reticleGroup.scale.set(pulse, 1, pulse);
    }

    // 1. Active smooth camera glide/preset transition
    if (this.transition.active) {
      this.transition.elapsed += dt;
      const rawT = Math.min(1, this.transition.elapsed / this.transition.duration);
      const t = easeInOutCubic(rawT);

      this.camera.position.lerpVectors(this.transition.startPos, this.transition.endPos, t);
      this.tmpLookTarget.lerpVectors(this.transition.startLook, this.transition.endLook, t);
      this.camera.lookAt(this.tmpLookTarget);

      const nextFov = THREE.MathUtils.lerp(this.transition.startFov, this.transition.endFov, t);
      if (Math.abs(nextFov - this.camera.fov) > 0.01) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }

      if (rawT >= 1) {
        this.transition.active = false;
        this.preserveCustomHeight = this.transition.preserveCustomHeight;

        if (this.mode === 'orbit') {
          this.orbitControls.target.copy(this.transition.endLook);
          this.orbitControls.enabled = true;
          this.orbitControls.update();
        } else {
          const dir = new THREE.Vector3().subVectors(this.transition.endLook, this.camera.position).normalize();
          const { yaw, pitch } = directionToYawPitch(dir);
          this.yaw = yaw;
          this.pitch = pitch;
          this.applyWalkOrientation();
          this.currentGroundY = getGroundHeightAt(this.camera.position.x, this.camera.position.z);
        }
      }
      return;
    }

    // 2. Orbit mode update
    if (this.mode === 'orbit') {
      this.orbitControls.update();
      this.orbitControls.target.x = THREE.MathUtils.clamp(this.orbitControls.target.x, -14.2, 14.2);
      this.orbitControls.target.y = THREE.MathUtils.clamp(this.orbitControls.target.y, 0.0, 9.5);
      this.orbitControls.target.z = THREE.MathUtils.clamp(this.orbitControls.target.z, -26.5, 25.0);
      return;
    }

    // 3. Walk mode WASD / Arrow movement + automatic stage elevation
    let moveForward = 0;
    let moveRight = 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) moveForward += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) moveForward -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) moveRight += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) moveRight -= 1;

    const isMoving = moveForward !== 0 || moveRight !== 0;
    const isSprinting = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const maxSpeed = isSprinting ? SPRINT_SPEED : WALK_SPEED;

    let targetVx = 0;
    let targetVz = 0;

    if (isMoving) {
      this.preserveCustomHeight = false;
      this.onPresetChange?.(null);

      // Horizontal forward (-sin(yaw), 0, -cos(yaw)) and right (cos(yaw), 0, -sin(yaw))
      this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
      this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize();

      const wish = new THREE.Vector2(
        this.tmpForward.x * moveForward + this.tmpRight.x * moveRight,
        this.tmpForward.z * moveForward + this.tmpRight.z * moveRight,
      );
      if (wish.lengthSq() > 0) {
        wish.normalize().multiplyScalar(maxSpeed);
        targetVx = wish.x;
        targetVz = wish.y;
      }
    }

    const damping = 1 - Math.exp(-14 * dt);
    this.velocityXZ.x = THREE.MathUtils.lerp(this.velocityXZ.x, targetVx, damping);
    this.velocityXZ.y = THREE.MathUtils.lerp(this.velocityXZ.y, targetVz, damping);

    if (this.velocityXZ.lengthSq() > 1e-6) {
      const nextX = this.camera.position.x + this.velocityXZ.x * dt;
      const nextZ = this.camera.position.z + this.velocityXZ.y * dt;
      const [cx, cz] = clampHallXZ(nextX, nextZ);
      this.camera.position.x = cx;
      this.camera.position.z = cz;
    }

    if (!this.preserveCustomHeight) {
      const targetGroundY = getGroundHeightAt(this.camera.position.x, this.camera.position.z);
      const yDamping = 1 - Math.exp(-10 * dt);
      this.currentGroundY = THREE.MathUtils.lerp(this.currentGroundY, targetGroundY, yDamping);
      this.camera.position.y = this.currentGroundY + this.eyeHeight;
    }
  }

  public dispose(): void {
    this.unbindEvents();
    if (this.isPointerLocked()) {
      document.exitPointerLock();
    }
    this.orbitControls.dispose();
    this.scene.remove(this.reticleGroup);
    this.scene.remove(this.rulerGroup);
    for (const item of this.disposables) {
      item.dispose();
    }
  }
}
