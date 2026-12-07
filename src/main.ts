import * as THREE from 'three';
import { HallNavigator } from './controls/navigation';
import { buildCeilingAndLights } from './scene/ceilingAndLights';
import { buildHallShell } from './scene/hallShell';
import { buildSeatingLayout } from './scene/seatingLayout';
import { buildStage } from './scene/stage';
import './styles/main.css';
import type {
  CameraPresetId,
  LayoutMode,
  LightingMood,
  TableSpec,
} from './types/assets';
import { HallHud } from './ui/hud';
import { HallMinimap } from './ui/minimap';

export interface AdanaDebugApi {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  setPreset: (id: CameraPresetId, instant?: boolean) => void;
  setLayoutMode: (mode: LayoutMode) => void;
  setLightingMood: (mood: LightingMood) => void;
  setCeilingVisible: (visible: boolean) => void;
  setScaleHelpersVisible: (visible: boolean) => void;
  setDimensionsVisible: (visible: boolean) => void;
  getStats: () => {
    fps: number;
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    programs: number;
    tables: number;
    chairs: number;
    mode: string;
    layoutMode: LayoutMode;
    lightingMood: LightingMood;
    ceilingVisible: boolean;
    scaleHelpersVisible: boolean;
    dimensionsVisible: boolean;
  };
}

declare global {
  interface Window {
    __ADANA__?: AdanaDebugApi;
  }
}

async function bootstrap(): Promise<void> {
  const appContainer = document.getElementById('app');
  if (!appContainer) {
    throw new Error('Root element #app not found');
  }

  // 1. Renderer & Scene Setup
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.className = 'adana-webgl-canvas';
  appContainer.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0d11');

  const camera = new THREE.PerspectiveCamera(
    55,
    window.innerWidth / window.innerHeight,
    0.1,
    140,
  );

  // 2. Build Architectural Scene Modules
  const stage = buildStage(scene);
  const hallShell = buildHallShell(scene);
  const seatingLayout = buildSeatingLayout(scene);
  const ceilingAndLights = buildCeilingAndLights(scene, renderer);

  // Collect walkable floor & stage surfaces for click-to-walk reticle
  const walkableTargets: THREE.Object3D[] = [...hallShell.floorMeshes];
  const stageDeck = stage.group.getObjectByName('stage-deck-top');
  const stageStairs = stage.group.getObjectByName('stage-stairs');
  if (stageDeck) walkableTargets.push(stageDeck);
  if (stageStairs) walkableTargets.push(stageStairs);

  // Collect solid architectural & furniture targets for the 3D distance ruler
  const rulerTargets: THREE.Object3D[] = [stage.group, seatingLayout.group];
  for (const child of hallShell.group.children) {
    if (child !== hallShell.scaleHumansGroup && child !== hallShell.dimensionsGroup) {
      rulerTargets.push(child);
    }
  }

  // 3. Shared Application State
  let layoutMode: LayoutMode = 'plan';
  let lightingMood: LightingMood = 'reception';
  let ceilingVisible = true;
  let ceilingAutoHiddenByTopPlan = false;
  let scaleHelpersVisible = false;
  let dimensionsVisible = false;
  let currentFps = 60;

  stage.setMood(lightingMood);
  ceilingAndLights.setLightingMood(lightingMood);

  // 4. UI Components (Minimap & HUD)
  let navigator!: HallNavigator;

  const minimap = new HallMinimap({
    container: appContainer,
    onTeleport: (worldX, worldZ) => {
      navigator.teleportTo(worldX, worldZ);
    },
  });

  const handleTableSelect = (table: TableSpec | null): void => {
    seatingLayout.highlightTable(table ? table.id : null);
    minimap.setSelectedTableId(table ? table.id : null);
    hud.showTableToast(table);
  };

  const setCeilingVisible = (visible: boolean, manual = true): void => {
    if (manual) {
      ceilingAutoHiddenByTopPlan = false;
    }
    ceilingVisible = visible;
    ceilingAndLights.setCeilingVisible(visible);
    ceilingAndLights.refreshShadows();
    hud.setCeilingVisible(visible);
  };

  const setLayoutMode = (mode: LayoutMode): void => {
    layoutMode = mode;
    seatingLayout.setLayoutMode(mode);
    ceilingAndLights.refreshShadows();
    minimap.setTables(seatingLayout.getTables());
    minimap.setSelectedTableId(null);
    hud.setLayoutMode(mode);
    hud.showTableToast(null);
  };

  const setLightingMood = (mood: LightingMood): void => {
    lightingMood = mood;
    ceilingAndLights.setLightingMood(mood);
    stage.setMood(mood);
    hud.setLightingMood(mood);
  };

  const setScaleHelpersVisible = (visible: boolean): void => {
    scaleHelpersVisible = visible;
    hallShell.setShowHumans(visible);
    hud.setScaleHumansVisible(visible);
  };

  const setDimensionsVisible = (visible: boolean): void => {
    dimensionsVisible = visible;
    hallShell.setShowDimensions(visible);
    hud.setDimensionsVisible(visible);
  };

  const setPreset = (id: CameraPresetId, instant = false): void => {
    if (id === 'topPlan') {
      if (ceilingVisible) {
        ceilingAutoHiddenByTopPlan = true;
        setCeilingVisible(false, false);
      }
    } else if (ceilingAutoHiddenByTopPlan) {
      ceilingAutoHiddenByTopPlan = false;
      setCeilingVisible(true, false);
    }
    navigator.goToPreset(id, instant);
  };

  const hud = new HallHud(appContainer, {
    onSelectPreset: (id) => setPreset(id, false),
    onToggleMode: () => navigator.toggleMode(),
    onTogglePointerLock: () => navigator.togglePointerLock(),
    onChangeLayoutMode: setLayoutMode,
    onChangeLightingMood: setLightingMood,
    onToggleCeiling: (v) => setCeilingVisible(v, true),
    onToggleHumans: setScaleHelpersVisible,
    onToggleDimensions: setDimensionsVisible,
    onToggleRuler: (active) => navigator.setRulerActive(active),
    onResetRuler: () => navigator.clearRuler(),
    onChangeEyeHeight: (h) => navigator.setEyeHeight(h),
    onClearTableSelection: () => handleTableSelect(null),
  });

  // 5. Navigation Controller
  navigator = new HallNavigator({
    scene,
    camera,
    domElement: renderer.domElement,
    walkableTargets,
    rulerTargets,
    getPickables: seatingLayout.getPickables,
    onTableSelect: handleTableSelect,
    onModeChange: (mode) => hud.setNavMode(mode),
    onPresetChange: (preset) => hud.setActivePreset(preset),
    onPointerLockChange: (locked) => hud.setPointerLocked(locked),
    onRulerChange: (state) => hud.setRulerState(state),
  });

  // Initialize default states & default 'photo' view in 'walk' mode
  minimap.setTables(seatingLayout.getTables());
  hud.setLayoutMode(layoutMode);
  hud.setLightingMood(lightingMood);
  hud.setCeilingVisible(ceilingVisible);
  hud.setScaleHumansVisible(scaleHelpersVisible);
  hud.setDimensionsVisible(dimensionsVisible);
  hud.setNavMode(navigator.getMode());
  navigator.goToPreset('photo', true);

  // 6. Diagnostics API on window.__ADANA__
  const getStats = () => ({
    fps: currentFps,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    programs: renderer.info.programs?.length ?? 0,
    tables: seatingLayout.getTables().length,
    chairs: seatingLayout.getChairCount(),
    mode: navigator.getMode(),
    layoutMode,
    lightingMood,
    ceilingVisible,
    scaleHelpersVisible,
    dimensionsVisible,
  });

  window.__ADANA__ = {
    renderer,
    scene,
    camera,
    setPreset,
    setLayoutMode,
    setLightingMood,
    setCeilingVisible: (v: boolean) => setCeilingVisible(v, true),
    setScaleHelpersVisible,
    setDimensionsVisible,
    getStats,
  };

  // 7. Resize Handler
  const handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', handleResize);

  // 8. Pre-compile shaders & render loop with THREE.Timer
  await renderer.compileAsync(scene, camera);

  const timer = new THREE.Timer();
  timer.connect(document);

  let frameCounter = 0;
  let fpsTimer = 0;

  renderer.setAnimationLoop((timestamp: number) => {
    timer.update(timestamp);
    const delta = timer.getDelta();
    const elapsed = timer.getElapsed();

    navigator.update(delta);
    stage.update(elapsed, delta, lightingMood);
    ceilingAndLights.update(elapsed, delta);
    minimap.update(camera, delta);
    hud.updateCoordinates(camera);

    renderer.render(scene, camera);

    frameCounter += 1;
    fpsTimer += delta;
    if (fpsTimer >= 0.25) {
      currentFps = frameCounter / fpsTimer;
      frameCounter = 0;
      fpsTimer = 0;
      hud.updateStats({
        fps: currentFps,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      });
    }
  });

  const cleanup = (): void => {
    renderer.setAnimationLoop(null);
    window.removeEventListener('resize', handleResize);
    timer.dispose();
    navigator.dispose();
    minimap.dispose();
    hud.dispose();
    ceilingAndLights.dispose();
    seatingLayout.dispose();
    hallShell.dispose();
    stage.dispose();
    renderer.dispose();
  };

  window.addEventListener('beforeunload', cleanup, { once: true });
}

void bootstrap().catch((err) => {
  console.error('[Adana3D] Failed to initialize application:', err);
});
