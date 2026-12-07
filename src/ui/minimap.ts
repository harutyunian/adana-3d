import * as THREE from 'three';
import { HALL_DIMS, STAGE_CURVE_POINTS, getStageFrontZ } from '../config/hallSpec';
import type { TableSpec } from '../types/assets';

export interface HallMinimapOptions {
  container: HTMLElement;
  onTeleport: (worldX: number, worldZ: number) => void;
}

const CSS_WIDTH = 160;
const CSS_HEIGHT = 258;
const PADDING = 8;

export class HallMinimap {
  private readonly wrapper: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onTeleport: (worldX: number, worldZ: number) => void;

  private tables: readonly TableSpec[] = [];
  private selectedTableId: number | null = null;
  private cameraX = 0;
  private cameraZ = 0;
  private cameraAngle = -Math.PI / 2;
  private cameraFovDeg = 55;

  private pingX: number | null = null;
  private pingZ: number | null = null;
  private pingLife = 0;

  private readonly scale: number;
  private readonly originX: number;
  private readonly originY: number;

  private readonly forwardVec = new THREE.Vector3();

  constructor(options: HallMinimapOptions) {
    this.onTeleport = options.onTeleport;

    this.wrapper = document.createElement('div');
    this.wrapper.className = 'adana-minimap';
    this.wrapper.title = 'Кликните на план, чтобы перейти в любую точку зала';

    const header = document.createElement('div');
    header.className = 'adana-minimap__header';
    header.innerHTML = '<span>ПЛАН ЗАЛА</span><span class="adana-minimap__sub">клик — переход</span>';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'adana-minimap__canvas';
    this.canvas.width = CSS_WIDTH * Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.height = CSS_HEIGHT * Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${CSS_WIDTH}px`;
    this.canvas.style.height = `${CSS_HEIGHT}px`;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create 2D context for HallMinimap');
    }
    this.ctx = ctx;

    const dpr = this.canvas.width / CSS_WIDTH;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.wrapper.append(header, this.canvas);
    options.container.appendChild(this.wrapper);

    const usableW = CSS_WIDTH - PADDING * 2;
    const usableH = CSS_HEIGHT - PADDING * 2 - 14;
    this.scale = Math.min(usableW / HALL_DIMS.width, usableH / HALL_DIMS.totalDepth);

    const planW = HALL_DIMS.width * this.scale;
    const planH = HALL_DIMS.totalDepth * this.scale;
    this.originX = (CSS_WIDTH - planW) * 0.5 + HALL_DIMS.halfWidth * this.scale;
    this.originY = (CSS_HEIGHT - planH) * 0.5 + 2;

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
  }

  private worldToCanvas(x: number, z: number): [number, number] {
    const px = this.originX + x * this.scale;
    const py = this.originY + (z - HALL_DIMS.stageBackZ) * this.scale;
    return [px, py];
  }

  private canvasToWorld(px: number, py: number): [number, number] {
    const x = (px - this.originX) / this.scale;
    const z = HALL_DIMS.stageBackZ + (py - this.originY) / this.scale;
    return [
      THREE.MathUtils.clamp(x, -13.6, 13.6),
      THREE.MathUtils.clamp(z, -25.4, 24.3),
    ];
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    e.stopPropagation();
    const rect = this.canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * CSS_WIDTH;
    const py = ((e.clientY - rect.top) / rect.height) * CSS_HEIGHT;
    const [wx, wz] = this.canvasToWorld(px, py);

    this.pingX = wx;
    this.pingZ = wz;
    this.pingLife = 1.0;

    this.onTeleport(wx, wz);
  };

  public setTables(tables: readonly TableSpec[]): void {
    this.tables = tables;
    this.draw();
  }

  public setSelectedTableId(id: number | null): void {
    this.selectedTableId = id;
    this.draw();
  }

  public update(camera: THREE.PerspectiveCamera, delta = 0.016): void {
    this.cameraX = camera.position.x;
    this.cameraZ = camera.position.z;
    this.cameraFovDeg = camera.fov;

    camera.getWorldDirection(this.forwardVec);
    if (Math.hypot(this.forwardVec.x, this.forwardVec.z) > 0.01) {
      this.cameraAngle = Math.atan2(this.forwardVec.z, this.forwardVec.x);
    }

    if (this.pingLife > 0) {
      this.pingLife = Math.max(0, this.pingLife - delta * 1.8);
      if (this.pingLife === 0) {
        this.pingX = null;
        this.pingZ = null;
      }
    }

    this.draw();
  }

  private draw(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, CSS_WIDTH, CSS_HEIGHT);

    // 1. Hall interior footprint
    const [leftPx, topPx] = this.worldToCanvas(-HALL_DIMS.halfWidth, HALL_DIMS.stageBackZ);
    const hallW = HALL_DIMS.width * this.scale;
    const hallH = HALL_DIMS.totalDepth * this.scale;

    ctx.fillStyle = '#171514';
    ctx.fillRect(leftPx, topPx, hallW, hallH);

    // Subtle carpet grid lines
    ctx.strokeStyle = 'rgba(214, 178, 108, 0.08)';
    ctx.lineWidth = 0.6;
    for (let z = -18; z <= 22; z += 6) {
      const [, gy] = this.worldToCanvas(0, z);
      ctx.beginPath();
      ctx.moveTo(leftPx, gy);
      ctx.lineTo(leftPx + hallW, gy);
      ctx.stroke();
    }

    // 2. ~307 m² T-shaped Dancefloor
    ctx.beginPath();
    const wingX = HALL_DIMS.dancefloorWingOuterX;
    const runwayX = HALL_DIMS.dancefloorRunwayHalfWidth;
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const wx = -wingX + (i / steps) * wingX * 2;
      const wz = Math.max(HALL_DIMS.dancefloorWingMinZ, getStageFrontZ(wx));
      const [px, py] = this.worldToCanvas(wx, wz);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    const pts: Array<[number, number]> = [
      [wingX, HALL_DIMS.dancefloorWingMaxZ],
      [runwayX, HALL_DIMS.dancefloorWingMaxZ],
      [runwayX, HALL_DIMS.dancefloorRunwayMaxZ],
      [-runwayX, HALL_DIMS.dancefloorRunwayMaxZ],
      [-runwayX, HALL_DIMS.dancefloorWingMaxZ],
      [-wingX, HALL_DIMS.dancefloorWingMaxZ],
    ];
    for (const [wx, wz] of pts) {
      const [px, py] = this.worldToCanvas(wx, wz);
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(232, 226, 214, 0.19)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(240, 228, 200, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // 3. Curved Stage Platform
    ctx.beginPath();
    const stageOutline: Array<[number, number]> = [
      [-7.10, HALL_DIMS.stageBackZ],
      [7.10, HALL_DIMS.stageBackZ],
      [9.15, -24.85],
      [9.15, HALL_DIMS.prosceniumZ],
      [HALL_DIMS.stageHalfWidth, HALL_DIMS.stageFrontEdgeZ],
    ];
    stageOutline.forEach(([wx, wz], idx) => {
      const [px, py] = this.worldToCanvas(wx, wz);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    for (let i = STAGE_CURVE_POINTS.length - 1; i >= 0; i--) {
      const [wx, wz] = STAGE_CURVE_POINTS[i];
      const [px, py] = this.worldToCanvas(wx, wz);
      ctx.lineTo(px, py);
    }
    const leftWing: Array<[number, number]> = [
      [-HALL_DIMS.stageHalfWidth, HALL_DIMS.stageFrontEdgeZ],
      [-9.15, HALL_DIMS.prosceniumZ],
      [-9.15, -24.85],
    ];
    for (const [wx, wz] of leftWing) {
      const [px, py] = this.worldToCanvas(wx, wz);
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#2d3039';
    ctx.fill();
    ctx.strokeStyle = '#e5be74';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 4. Rear VIP Semicircular Arch trim
    const [archLX, archStartY] = this.worldToCanvas(-HALL_DIMS.archHalfWidth, HALL_DIMS.archStraightStartZ);
    const [archRX] = this.worldToCanvas(HALL_DIMS.archHalfWidth, HALL_DIMS.archStraightStartZ);
    const [archCenterX, archSpringY] = this.worldToCanvas(0, HALL_DIMS.archStraightEndZ);
    const archR = HALL_DIMS.archRadius * this.scale;
    ctx.beginPath();
    ctx.moveTo(archLX, archStartY);
    ctx.lineTo(archLX, archSpringY);
    ctx.arc(archCenterX, archSpringY, archR, Math.PI, 0, false);
    ctx.lineTo(archRX, archStartY);
    ctx.strokeStyle = 'rgba(229, 190, 116, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // 5. All Tables
    for (const table of this.tables) {
      const [tx, ty] = this.worldToCanvas(table.x, table.z);
      const isSelected = table.id === this.selectedTableId;
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(-table.rotationY);

      const rw = (table.width * this.scale) * 0.5;
      const rl = (table.length * this.scale) * 0.5;

      ctx.beginPath();
      if (table.shape === 'round12') {
        ctx.arc(0, 0, rw, 0, Math.PI * 2);
      } else {
        ctx.ellipse(0, 0, rw, rl, 0, 0, Math.PI * 2);
      }

      ctx.fillStyle = isSelected ? '#f6d47d' : 'rgba(218, 196, 158, 0.62)';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#fff3cc' : 'rgba(32, 36, 52, 0.75)';
      ctx.lineWidth = isSelected ? 1.4 : 0.6;
      ctx.stroke();
      ctx.restore();
    }

    // 6. Outer hall walls border
    ctx.strokeStyle = 'rgba(229, 190, 116, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(leftPx, topPx, hallW, hallH);

    // Micro-labels: СЦЕНА & ВХОД
    ctx.fillStyle = 'rgba(244, 217, 160, 0.72)';
    ctx.font = '600 8px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    const [midX, stageLabelY] = this.worldToCanvas(0, -22.2);
    ctx.fillText('СЦЕНА', midX, stageLabelY);
    const [, entranceLabelY] = this.worldToCanvas(0, 24.4);
    ctx.fillText('ВХОД', midX, entranceLabelY);

    // 7. Teleport click ripple ping
    if (this.pingX !== null && this.pingZ !== null && this.pingLife > 0) {
      const [px, py] = this.worldToCanvas(this.pingX, this.pingZ);
      const r = (1 - this.pingLife) * 14 + 3;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(247, 214, 130, ${this.pingLife.toFixed(2)})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 8. Live camera FOV cone + position dot
    const [camPx, camPy] = this.worldToCanvas(this.cameraX, this.cameraZ);
    const halfFovRad = THREE.MathUtils.degToRad(this.cameraFovDeg * 0.5);
    const coneLen = 28;

    const grad = ctx.createRadialGradient(camPx, camPy, 1, camPx, camPy, coneLen);
    grad.addColorStop(0, 'rgba(247, 214, 130, 0.52)');
    grad.addColorStop(1, 'rgba(247, 214, 130, 0.0)');

    ctx.beginPath();
    ctx.moveTo(camPx, camPy);
    ctx.arc(
      camPx,
      camPy,
      coneLen,
      this.cameraAngle - halfFovRad,
      this.cameraAngle + halfFovRad,
    );
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Camera dot
    ctx.beginPath();
    ctx.arc(camPx, camPy, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = '#f8d882';
    ctx.fill();
    ctx.strokeStyle = '#121318';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  public dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.wrapper.remove();
  }
}
