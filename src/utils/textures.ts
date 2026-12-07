import * as THREE from 'three';

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for procedural texture');
  }
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/**
 * Dark charcoal-espresso carpet with warm champagne-gold radiating Art Deco web lines.
 */
export function createCarpetTexture(): THREE.CanvasTexture {
  const size = 1024;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = seededRand(101);

  ctx.fillStyle = '#201d1b';
  ctx.fillRect(0, 0, size, size);

  // Subtle woven pile variation
  for (let i = 0; i < 16000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 3;
    const h = 1 + rand() * 3;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(46, 40, 36, 0.35)' : 'rgba(18, 15, 13, 0.35)';
    ctx.fillRect(x, y, w, h);
  }

  // Radiating Art Deco geometric sunburst & faceted web lines (tiled seamlessly)
  const hubs: ReadonlyArray<[number, number]> = [
    [0, 0],
    [size, 0],
    [0, size],
    [size, size],
    [size * 0.5, size * 0.5],
    [size * 0.5, 0],
    [size * 0.5, size],
    [0, size * 0.5],
    [size, size * 0.5],
  ];

  ctx.lineCap = 'round';
  hubs.forEach(([hx, hy], hubIdx) => {
    const rayCount = 12;
    const baseAngle = hubIdx * 0.22;
    for (let r = 0; r < rayCount; r++) {
      const a = baseAngle + (r / rayCount) * Math.PI * 2;
      const len = 340 + (r % 3) * 110;
      const ex = hx + Math.cos(a) * len;
      const ey = hy + Math.sin(a) * len;

      ctx.strokeStyle = r % 2 === 0 ? 'rgba(176, 148, 100, 0.72)' : 'rgba(148, 123, 82, 0.55)';
      ctx.lineWidth = r % 2 === 0 ? 4.5 : 2.8;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // Faceted cross-chords
      if (r % 2 === 0) {
        const a2 = a + Math.PI / rayCount;
        const midR1 = len * 0.52;
        const midR2 = len * 0.68;
        ctx.strokeStyle = 'rgba(165, 138, 92, 0.52)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(hx + Math.cos(a) * midR1, hy + Math.sin(a) * midR1);
        ctx.lineTo(hx + Math.cos(a2) * midR2, hy + Math.sin(a2) * midR2);
        ctx.stroke();
      }
    }
  });

  // Long diagonal Art Deco criss-cross beams for macro scale
  const diagonals: ReadonlyArray<[number, number, number, number]> = [
    [0, 180, 1024, 620],
    [0, 620, 1024, 180],
    [200, 0, 740, 1024],
    [740, 0, 200, 1024],
    [0, 410, 512, 0],
    [512, 1024, 1024, 410],
    [0, 820, 620, 1024],
    [620, 0, 1024, 820],
  ];
  ctx.strokeStyle = 'rgba(182, 154, 104, 0.58)';
  ctx.lineWidth = 3.2;
  for (const [x1, y1, x2, y2] of diagonals) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 10);
  tex.anisotropy = 8;
  return tex;
}

/**
 * Glossy ivory-white marble dancefloor with subtle grey veining and sweeping black Art Deco edge ribbons.
 */
export function createDancefloorTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 2048;
  const [canvas, ctx] = makeCanvas(w, h);
  const rand = seededRand(202);

  // Warm ivory marble base
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#f4f2ee');
  grad.addColorStop(0.5, '#efece6');
  grad.addColorStop(1, '#f3f1ed');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle grey marble clouds & diagonal veins
  for (let i = 0; i < 48; i++) {
    const startX = rand() * w;
    const startY = rand() * h;
    ctx.strokeStyle =
      i % 3 === 0 ? 'rgba(170, 166, 159, 0.42)' : 'rgba(196, 192, 185, 0.30)';
    ctx.lineWidth = 1.4 + rand() * 4.2;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    let cx = startX;
    let cy = startY;
    for (let s = 0; s < 6; s++) {
      cx += (rand() - 0.35) * 180;
      cy += (rand() - 0.25) * 260;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Faint marble slab grid lines
  ctx.strokeStyle = 'rgba(190, 186, 179, 0.42)';
  ctx.lineWidth = 1.5;
  const cols = 8;
  const rows = 20;
  for (let c = 1; c < cols; c++) {
    const x = (c / cols) * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    const y = (r / rows) * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Sweeping black Art Deco border ribbons inside the central runway (X in [-5, +5] -> u in [192..832])
  // plus upper wing curves (y < 560 -> X in [-8, +8]) matching the interior reference photo
  const drawRibbonSide = (mirror: boolean) => {
    ctx.save();
    if (mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }

    // Outer dark runway ribbon (sweeping cleanly inside X = ±5.00 edge at x ≈ 204..295)
    ctx.strokeStyle = '#181616';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(64, 140);
    ctx.bezierCurveTo(185, 360, 290, 660, 224, 1080);
    ctx.bezierCurveTo(192, 1380, 315, 1680, 240, 2020);
    ctx.stroke();

    // Inner parallel charcoal ribbon
    ctx.strokeStyle = '#252222';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(106, 140);
    ctx.bezierCurveTo(225, 365, 330, 660, 264, 1080);
    ctx.bezierCurveTo(232, 1380, 355, 1680, 282, 2020);
    ctx.stroke();

    // Fine gold-ivory accent pinstripe between the two dark bands
    ctx.strokeStyle = 'rgba(188, 160, 110, 0.80)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(85, 140);
    ctx.bezierCurveTo(205, 362, 310, 660, 244, 1080);
    ctx.bezierCurveTo(212, 1380, 335, 1680, 261, 2020);
    ctx.stroke();

    // Sweeping bottom-corner Art Deco loop near south runway edge (y = 1760..2038, x = 195..460)
    ctx.strokeStyle = '#171515';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(196, 1730);
    ctx.quadraticCurveTo(335, 1840, 445, 2036);
    ctx.stroke();

    ctx.restore();
  };

  drawRibbonSide(false);
  drawRibbonSide(true);

  // Crisp dark border line along the south runway edge (y = 2038)
  ctx.strokeStyle = '#1c1a1a';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.moveTo(192, 2038);
  ctx.lineTo(w - 192, 2038);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Linear tangent-space normal map for diamond-quilted tufted black/midnight velvet upholstery.
 */
export function createVelvetNormalTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const cells = 3; // 3x3 diamond repeats (6 per UV unit with repeat 2x2)
  const rand = seededRand(307);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells;
      const v = (y / size) * cells;

      // Rotate into diamond coordinates
      const du = u + v;
      const dv = u - v;
      const fu = du - Math.floor(du) - 0.5;
      const fv = dv - Math.floor(dv) - 0.5;

      // Smooth plush pillow dome with crisp pinched stitch creases at diamond edges
      const cu = Math.cos(fu * Math.PI);
      const cv = Math.cos(fv * Math.PI);
      const gDu = -Math.sin(fu * Math.PI) * cv * 1.15;
      const gDv = -cu * Math.sin(fv * Math.PI) * 1.15;

      // Fine velvet pile micro-nap
      const napX = (rand() - 0.5) * 0.08;
      const napY = (rand() - 0.5) * 0.08;

      // Rotate gradient back to (u, v): d/du = d/d(du)+d/d(dv), d/dv = d/d(du)-d/d(dv)
      const nx = (gDu + gDv) * 0.42 + napX;
      const ny = (gDu - gDv) * 0.42 + napY;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  // Linear data texture: keep default NoColorSpace
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Linear roughness map matching the diamond-quilted tufted velvet cushion seams.
 */
export function createVelvetRoughnessTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const cells = 3;
  const rand = seededRand(303);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells;
      const v = (y / size) * cells;
      const du = u + v;
      const dv = u - v;
      const fu = du - Math.floor(du) - 0.5;
      const fv = dv - Math.floor(dv) - 0.5;
      const distEdge = Math.min(0.5 - Math.abs(fu), 0.5 - Math.abs(fv));
      const inSeam = Math.max(0, 1 - distEdge / 0.07);
      const grain = (rand() - 0.5) * 0.06;
      const roughness = Math.min(1, Math.max(0.55, 0.78 + inSeam * 0.18 + grain));
      const byte = Math.round(roughness * 255);

      const idx = (y * size + x) * 4;
      data[idx] = byte;
      data[idx + 1] = byte;
      data[idx + 2] = byte;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Warm champagne/taupe satin weave tablecloth texture with soft vertical fold shading.
 */
export function createTableclothTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = seededRand(404);

  ctx.fillStyle = '#bba992';
  ctx.fillRect(0, 0, size, size);

  // Vertical soft satin drape fold shading
  for (let x = 0; x < size; x++) {
    const wave =
      Math.sin((x / size) * Math.PI * 16) * 10 +
      Math.sin((x / size) * Math.PI * 6) * 6;
    const shade = Math.max(-22, Math.min(22, wave));
    ctx.fillStyle =
      shade >= 0
        ? `rgba(255, 246, 232, ${(shade / 22) * 0.14})`
        : `rgba(60, 48, 36, ${(-shade / 22) * 0.16})`;
    ctx.fillRect(x, 0, 1, size);
  }

  // Fine linen/satin micro-weave
  for (let y = 0; y < size; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(255, 250, 240, 0.04)' : 'rgba(80, 68, 52, 0.04)';
    ctx.fillRect(0, y, size, 1);
  }
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)';
    ctx.fillRect(rand() * size, rand() * size, 2, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Ivory/cream pleated drapery shading for tall wall curtains.
 */
export function createCurtainTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);

  ctx.fillStyle = '#e8dfd0';
  ctx.fillRect(0, 0, size, size);

  // Crisp vertical pleats
  const pleats = 14;
  for (let x = 0; x < size; x++) {
    const phase = (x / size) * Math.PI * 2 * pleats;
    const val = Math.sin(phase);
    if (val >= 0) {
      ctx.fillStyle = `rgba(255, 252, 245, ${val * 0.24})`;
    } else {
      ctx.fillStyle = `rgba(128, 114, 96, ${-val * 0.28})`;
    }
    ctx.fillRect(x, 0, 1, size);
  }

  // Subtle vertical silk sheen gradient top-to-bottom
  const vGrad = ctx.createLinearGradient(0, 0, 0, size);
  vGrad.addColorStop(0, 'rgba(100, 88, 72, 0.14)');
  vGrad.addColorStop(0.25, 'rgba(255, 252, 246, 0.08)');
  vGrad.addColorStop(0.85, 'rgba(110, 96, 80, 0.12)');
  vGrad.addColorStop(1, 'rgba(72, 60, 48, 0.22)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Linear alpha mask of dense vertical gossamer white fringe threads for drum chandeliers and ceiling light rain.
 */
export function createFringeAlphaTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = seededRand(505);

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  // Dense fine vertical strands
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const width = 0.8 + rand() * 1.8;
    const brightness = Math.round(135 + rand() * 120);
    const tipY = size * (0.86 + rand() * 0.14);

    const grad = ctx.createLinearGradient(0, 0, 0, tipY);
    grad.addColorStop(0, `rgb(${brightness},${brightness},${brightness})`);
    grad.addColorStop(0.82, `rgb(${brightness},${brightness},${brightness})`);
    grad.addColorStop(1, 'rgb(0,0,0)');

    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, width, tipY);
  }

  // Solid header band at top where fringe attaches to frame
  const headerGrad = ctx.createLinearGradient(0, 0, 0, size * 0.08);
  headerGrad.addColorStop(0, 'rgba(255,255,255,0.95)');
  headerGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, size, size * 0.08);

  const tex = new THREE.CanvasTexture(canvas);
  // Linear alphaMap: keep NoColorSpace
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Rich dark-gold luxury LED stage backdrop with warm light arcs, bokeh, and optional ADANA emblem.
 */
export function createStageLedTexture(
  variant: 'center' | 'side',
  timePhase = 0,
): THREE.CanvasTexture {
  const w = variant === 'center' ? 1024 : 512;
  const h = 512;
  const [canvas, ctx] = makeCanvas(w, h);
  const rand = seededRand(variant === 'center' ? 606 : 707);

  // Deep espresso-gold backdrop
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, w * 0.65);
  bg.addColorStop(0, '#2a1d0f');
  bg.addColorStop(0.55, '#140e08');
  bg.addColorStop(1, '#070504');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Sweeping golden light waves
  for (let i = 0; i < 6; i++) {
    const phase = timePhase + i * 0.7;
    const yBase = h * (0.28 + i * 0.1);
    ctx.strokeStyle =
      i % 2 === 0 ? 'rgba(226, 178, 92, 0.32)' : 'rgba(255, 218, 142, 0.18)';
    ctx.lineWidth = 2 + (i % 3) * 1.5;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 24) {
      const y =
        yBase +
        Math.sin((x / w) * Math.PI * 2 + phase) * 28 +
        Math.cos((x / w) * Math.PI * 3 - phase * 0.6) * 14;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Warm golden bokeh particles
  for (let i = 0; i < 75; i++) {
    const bx = rand() * w;
    const by = rand() * h;
    const br = 2 + rand() * 14;
    const alpha = 0.08 + rand() * 0.25;
    const bGrad = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    bGrad.addColorStop(0, `rgba(255, 224, 152, ${alpha})`);
    bGrad.addColorStop(1, 'rgba(255, 195, 95, 0)');
    ctx.fillStyle = bGrad;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  if (variant === 'center') {
    // Subtle Art Deco radial crest & ADANA lettering
    ctx.save();
    ctx.translate(w * 0.5, h * 0.48);

    ctx.strokeStyle = 'rgba(218, 176, 98, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 128, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(218, 176, 98, 0.25)';
    ctx.beginPath();
    ctx.arc(0, 0, 144, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(246, 214, 150, 0.92)';
    ctx.font = '600 64px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(255, 200, 100, 0.55)';
    ctx.shadowBlur = 18;
    ctx.fillText('A D A N A', 0, -4);

    ctx.fillStyle = 'rgba(215, 176, 110, 0.72)';
    ctx.font = '400 18px Georgia, "Times New Roman", serif';
    ctx.shadowBlur = 0;
    ctx.fillText('BANQUET HALL', 0, 42);

    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
