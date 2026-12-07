import type * as THREE from 'three';
import { getStageFrontZ } from '../config/hallSpec';
import type { NavMode, RulerState } from '../controls/navigation';
import type {
  CameraPresetId,
  LayoutMode,
  LightingMood,
  TableSpec,
} from '../types/assets';

export interface HallHudCallbacks {
  onSelectPreset: (id: CameraPresetId) => void;
  onToggleMode: () => void;
  onTogglePointerLock: () => void;
  onChangeLayoutMode: (mode: LayoutMode) => void;
  onChangeLightingMood: (mood: LightingMood) => void;
  onToggleCeiling: (visible: boolean) => void;
  onToggleHumans: (visible: boolean) => void;
  onToggleDimensions: (visible: boolean) => void;
  onToggleRuler: (active: boolean) => void;
  onResetRuler: () => void;
  onChangeEyeHeight: (height: number) => void;
  onClearTableSelection: () => void;
}

export interface HallHudStats {
  fps: number;
  drawCalls: number;
  triangles: number;
}

const PRESET_BUTTONS: ReadonlyArray<{ id: CameraPresetId; label: string }> = [
  { id: 'photo', label: 'Как на фото' },
  { id: 'dancefloor', label: 'Танцпол (1.68 м)' },
  { id: 'stage', label: 'Со сцены' },
  { id: 'entrance', label: 'Вход / Арка' },
  { id: 'topPlan', label: 'План сверху' },
];

const ZONE_LABELS: Record<TableSpec['zone'], string> = {
  left: 'Левое крыло',
  right: 'Правое крыло',
  center: 'Центральная зона',
  arch: 'VIP-арка у входа',
  rear: 'Задняя зона',
};

function formatTableDimensions(table: TableSpec): string {
  if (table.shape === 'rect36') return '8.8 × 1.12 м';
  if (table.shape === 'oval18') return '3.1 × 1.5 м';
  if (table.shape === 'oval8') return '2.0 × 1.2 м';
  return 'Ø 1.8 м';
}

export class HallHud {
  private readonly root: HTMLDivElement;
  private readonly callbacks: HallHudCallbacks;

  private readonly specsEl: HTMLDivElement;
  private readonly coordsEl: HTMLDivElement;
  private readonly lockPillBtn: HTMLButtonElement;

  private readonly presetButtons = new Map<CameraPresetId, HTMLButtonElement>();
  private readonly modeBtn: HTMLButtonElement;

  private readonly panelEl: HTMLDivElement;
  private readonly layoutBtns = new Map<LayoutMode, HTMLButtonElement>();
  private readonly moodBtns = new Map<LightingMood, HTMLButtonElement>();

  private readonly ceilingCheck: HTMLInputElement;
  private readonly humansCheck: HTMLInputElement;
  private readonly dimensionsCheck: HTMLInputElement;
  private readonly rulerCheck: HTMLInputElement;

  private readonly rulerBox: HTMLDivElement;
  private readonly rulerText: HTMLSpanElement;

  private readonly eyeSlider: HTMLInputElement;
  private readonly eyeValueEl: HTMLSpanElement;

  private readonly fpsEl: HTMLSpanElement;
  private readonly drawCallsEl: HTMLSpanElement;
  private readonly trianglesEl: HTMLSpanElement;

  private readonly toastEl: HTMLDivElement;
  private readonly toastTitleEl: HTMLDivElement;
  private readonly toastMetaEl: HTMLDivElement;

  private lastCoordsStamp = '';

  constructor(container: HTMLElement, callbacks: HallHudCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'adana-hud-root';

    // ── 1. Top-left Badge ──
    const badge = document.createElement('div');
    badge.className = 'adana-badge';

    const titleRow = document.createElement('div');
    titleRow.className = 'adana-badge__title-row';

    const title = document.createElement('div');
    title.className = 'adana-badge__title';
    title.textContent = 'ADANA HALL · 3D ТУР';

    this.lockPillBtn = document.createElement('button');
    this.lockPillBtn.type = 'button';
    this.lockPillBtn.className = 'adana-badge__lock-pill';
    this.lockPillBtn.textContent = 'Обзор: L';
    this.lockPillBtn.title = 'Включить / выключить захват курсора (клавиша L)';
    this.lockPillBtn.addEventListener('click', () => this.callbacks.onTogglePointerLock());

    titleRow.append(title, this.lockPillBtn);

    this.specsEl = document.createElement('div');
    this.specsEl.className = 'adana-badge__specs';
    this.specsEl.textContent = '28.4 × 51.5 × 10.2 м · 1058 мест · Танцпол ~281 м²';

    this.coordsEl = document.createElement('div');
    this.coordsEl.className = 'adana-badge__coords';
    this.coordsEl.textContent = 'X: +8.4 м · Z: +17.0 м · До сцены: 35.2 м';

    const hint = document.createElement('div');
    hint.className = 'adana-badge__hint';
    hint.textContent = 'WASD / Стрелки · Клик по полу — идти · Перетащите — обзор';

    badge.append(titleRow, this.specsEl, this.coordsEl, hint);

    // ── 2. Top-right Collapsible Settings Panel ──
    this.panelEl = document.createElement('div');
    this.panelEl.className = 'adana-hud-panel';

    const panelHeader = document.createElement('button');
    panelHeader.type = 'button';
    panelHeader.className = 'adana-panel__header';
    panelHeader.innerHTML = '<span>Настройки зала</span><span class="adana-panel__chevron">▾</span>';
    panelHeader.addEventListener('click', () => {
      this.panelEl.classList.toggle('is-collapsed');
    });

    const panelBody = document.createElement('div');
    panelBody.className = 'adana-panel__body';

    // Seating Layout
    const layoutSection = document.createElement('div');
    layoutSection.className = 'adana-section';
    const layoutLabel = document.createElement('div');
    layoutLabel.className = 'adana-section__label';
    layoutLabel.textContent = 'Рассадка';
    const layoutGroup = document.createElement('div');
    layoutGroup.className = 'adana-segmented';

    const layoutOptions: ReadonlyArray<{ mode: LayoutMode; label: string }> = [
      { mode: 'plan', label: 'План (31 стол / 1058 мест)' },
      { mode: 'photo', label: 'Как на фото (круглые)' },
    ];
    for (const opt of layoutOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'adana-seg-btn';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => this.callbacks.onChangeLayoutMode(opt.mode));
      this.layoutBtns.set(opt.mode, btn);
      layoutGroup.appendChild(btn);
    }
    layoutSection.append(layoutLabel, layoutGroup);

    // Lighting Mood
    const moodSection = document.createElement('div');
    moodSection.className = 'adana-section';
    const moodLabel = document.createElement('div');
    moodLabel.className = 'adana-section__label';
    moodLabel.textContent = 'Освещение';
    const moodGroup = document.createElement('div');
    moodGroup.className = 'adana-segmented adana-segmented--3';

    const moodOptions: ReadonlyArray<{ mood: LightingMood; label: string }> = [
      { mood: 'reception', label: 'Приём гостей' },
      { mood: 'banquet', label: 'Банкет' },
      { mood: 'concert', label: 'Шоу' },
    ];
    for (const opt of moodOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'adana-seg-btn';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => this.callbacks.onChangeLightingMood(opt.mood));
      this.moodBtns.set(opt.mood, btn);
      moodGroup.appendChild(btn);
    }
    moodSection.append(moodLabel, moodGroup);

    // Toggles
    const togglesSection = document.createElement('div');
    togglesSection.className = 'adana-section adana-toggles';

    const makeToggle = (
      labelText: string,
      checked: boolean,
      onChange: (val: boolean) => void,
    ): HTMLInputElement => {
      const row = document.createElement('label');
      row.className = 'adana-toggle-row';
      const span = document.createElement('span');
      span.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change', () => onChange(input.checked));
      row.append(span, input);
      togglesSection.appendChild(row);
      return input;
    };

    this.ceilingCheck = makeToggle('Потолок и люстры', true, (v) =>
      this.callbacks.onToggleCeiling(v),
    );
    this.humansCheck = makeToggle('Люди для масштаба (1.75 м)', false, (v) =>
      this.callbacks.onToggleHumans(v),
    );
    this.dimensionsCheck = makeToggle('Линии размеров', false, (v) =>
      this.callbacks.onToggleDimensions(v),
    );
    this.rulerCheck = makeToggle('3D-рулетка (A → B)', false, (v) =>
      this.callbacks.onToggleRuler(v),
    );

    // Ruler measurement live readout box
    this.rulerBox = document.createElement('div');
    this.rulerBox.className = 'adana-ruler-box is-hidden';
    this.rulerText = document.createElement('span');
    this.rulerText.textContent = 'Кликните точку A';
    const rulerResetBtn = document.createElement('button');
    rulerResetBtn.type = 'button';
    rulerResetBtn.className = 'adana-ruler-reset';
    rulerResetBtn.textContent = 'Сброс';
    rulerResetBtn.addEventListener('click', () => this.callbacks.onResetRuler());
    this.rulerBox.append(this.rulerText, rulerResetBtn);

    // Eye height slider
    const sliderSection = document.createElement('div');
    sliderSection.className = 'adana-slider-row';
    const sliderHeader = document.createElement('div');
    sliderHeader.className = 'adana-slider-header';
    const sliderTitle = document.createElement('span');
    sliderTitle.textContent = 'Рост наблюдателя';
    this.eyeValueEl = document.createElement('span');
    this.eyeValueEl.className = 'adana-slider-val';
    this.eyeValueEl.textContent = '1.68 м';
    sliderHeader.append(sliderTitle, this.eyeValueEl);

    this.eyeSlider = document.createElement('input');
    this.eyeSlider.type = 'range';
    this.eyeSlider.className = 'adana-slider';
    this.eyeSlider.min = '1.55';
    this.eyeSlider.max = '2.00';
    this.eyeSlider.step = '0.01';
    this.eyeSlider.value = '1.68';
    this.eyeSlider.addEventListener('input', () => {
      const val = Number.parseFloat(this.eyeSlider.value);
      this.eyeValueEl.textContent = `${val.toFixed(2)} м`;
      this.callbacks.onChangeEyeHeight(val);
    });
    sliderSection.append(sliderHeader, this.eyeSlider);

    // Telemetry line
    const telemetry = document.createElement('div');
    telemetry.className = 'adana-telemetry';
    this.fpsEl = document.createElement('span');
    this.fpsEl.textContent = 'FPS: --';
    this.drawCallsEl = document.createElement('span');
    this.drawCallsEl.textContent = 'Draw calls: --';
    this.trianglesEl = document.createElement('span');
    this.trianglesEl.textContent = 'Треугольники: --';
    telemetry.append(this.fpsEl, this.drawCallsEl, this.trianglesEl);

    panelBody.append(
      layoutSection,
      moodSection,
      togglesSection,
      this.rulerBox,
      sliderSection,
      telemetry,
    );
    this.panelEl.append(panelHeader, panelBody);

    // ── 3. Bottom-center Preset Bar ──
    const presetBar = document.createElement('div');
    presetBar.className = 'adana-preset-bar';

    for (const p of PRESET_BUTTONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'adana-preset-btn';
      btn.textContent = p.label;
      btn.addEventListener('click', () => this.callbacks.onSelectPreset(p.id));
      this.presetButtons.set(p.id, btn);
      presetBar.appendChild(btn);
    }

    const divider = document.createElement('div');
    divider.className = 'adana-preset-divider';

    this.modeBtn = document.createElement('button');
    this.modeBtn.type = 'button';
    this.modeBtn.className = 'adana-mode-btn';
    this.modeBtn.textContent = 'Прогулка / Орбита';
    this.modeBtn.addEventListener('click', () => this.callbacks.onToggleMode());

    presetBar.append(divider, this.modeBtn);

    // ── 4. Table Inspector Toast ──
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'adana-table-toast is-hidden';

    const toastBody = document.createElement('div');
    this.toastTitleEl = document.createElement('div');
    this.toastTitleEl.className = 'adana-table-toast__title';
    this.toastMetaEl = document.createElement('div');
    this.toastMetaEl.className = 'adana-table-toast__meta';
    toastBody.append(this.toastTitleEl, this.toastMetaEl);

    const toastClose = document.createElement('button');
    toastClose.type = 'button';
    toastClose.className = 'adana-table-toast__close';
    toastClose.textContent = '×';
    toastClose.title = 'Закрыть';
    toastClose.addEventListener('click', () => {
      this.showTableToast(null);
      this.callbacks.onClearTableSelection();
    });

    this.toastEl.append(toastBody, toastClose);

    this.root.append(badge, this.panelEl, presetBar, this.toastEl);
    container.appendChild(this.root);
  }

  public setActivePreset(id: CameraPresetId | null): void {
    this.presetButtons.forEach((btn, key) => {
      btn.classList.toggle('is-active', key === id);
    });
  }

  public setNavMode(mode: NavMode): void {
    this.modeBtn.textContent = mode === 'walk' ? 'Режим: Прогулка' : 'Режим: Орбита';
    this.lockPillBtn.style.display = mode === 'walk' ? 'inline-block' : 'none';
  }

  public setPointerLocked(locked: boolean): void {
    this.lockPillBtn.classList.toggle('is-locked', locked);
    this.lockPillBtn.textContent = locked ? 'Курсор захвачен (Esc)' : 'Обзор: L';
  }

  public setLayoutMode(mode: LayoutMode): void {
    this.layoutBtns.forEach((btn, key) => {
      btn.classList.toggle('is-active', key === mode);
    });
    this.specsEl.textContent =
      mode === 'plan'
        ? '28.4 × 51.5 × 10.2 м · 1058 мест · Танцпол ~281 м²'
        : '28.4 × 51.5 × 10.2 м · 44 стола / 528 мест · Танцпол ~281 м²';
  }

  public setLightingMood(mood: LightingMood): void {
    this.moodBtns.forEach((btn, key) => {
      btn.classList.toggle('is-active', key === mood);
    });
  }

  public setCeilingVisible(visible: boolean): void {
    this.ceilingCheck.checked = visible;
  }

  public setScaleHumansVisible(visible: boolean): void {
    this.humansCheck.checked = visible;
  }

  public setDimensionsVisible(visible: boolean): void {
    this.dimensionsCheck.checked = visible;
  }

  public setRulerState(state: RulerState): void {
    this.rulerCheck.checked = state.active;
    this.rulerBox.classList.toggle('is-hidden', !state.active);
    if (!state.active) return;

    if (!state.pointA) {
      this.rulerText.textContent = 'Кликните точку A в 3D-сцене';
    } else if (state.distanceMeters !== null) {
      const prefix = state.isPreview ? 'До курсора: ' : 'Расстояние: ';
      this.rulerText.textContent = `${prefix}${state.distanceMeters.toFixed(2)} м`;
    } else {
      this.rulerText.textContent = 'Выберите точку B';
    }
  }

  public showTableToast(table: TableSpec | null): void {
    if (!table) {
      this.toastEl.classList.add('is-hidden');
      return;
    }

    const zoneName = ZONE_LABELS[table.zone];
    const dims = formatTableDimensions(table);
    const stageFrontZ = getStageFrontZ(table.x);
    const distToStage = Math.max(0, table.z - stageFrontZ);

    this.toastTitleEl.textContent = `${table.label} · ${zoneName}`;
    this.toastMetaEl.textContent = `${table.seats} мест (${dims}) · Расстояние до сцены: ${distToStage.toFixed(1)} м`;
    this.toastEl.classList.remove('is-hidden');
  }

  public updateCoordinates(camera: THREE.PerspectiveCamera): void {
    const x = camera.position.x;
    const y = camera.position.y;
    const z = camera.position.z;
    const distToStage = Math.max(0, z - getStageFrontZ(x));

    const stamp = `${x.toFixed(1)}|${y.toFixed(2)}|${z.toFixed(1)}|${distToStage.toFixed(1)}`;
    if (stamp === this.lastCoordsStamp) return;
    this.lastCoordsStamp = stamp;

    const signX = x >= 0 ? '+' : '';
    const signZ = z >= 0 ? '+' : '';
    const stageLabel =
      distToStage < 0.05 && Math.abs(x) <= 11.8
        ? 'На сцене'
        : `До сцены: ${distToStage.toFixed(1)} м`;

    this.coordsEl.textContent = `X: ${signX}${x.toFixed(1)} м · Z: ${signZ}${z.toFixed(1)} м · Y: ${y.toFixed(2)} м · ${stageLabel}`;
  }

  public updateStats(stats: HallHudStats): void {
    this.fpsEl.textContent = `FPS: ${Math.round(stats.fps)}`;
    this.drawCallsEl.textContent = `Draw: ${stats.drawCalls}`;
    this.trianglesEl.textContent = `Треуг: ${(stats.triangles / 1000).toFixed(0)}k`;
  }

  public dispose(): void {
    this.root.remove();
  }
}
