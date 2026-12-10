import {
  AnnotationTool,
  BoundingBox,
  FilterPreset,
  ImageAdjustments,
  Point2D,
  RedactStyle,
  StampPlacement
} from '../types';

export const FILTER_PRESETS: Array<{ id: FilterPreset; label: string }> = [
  { id: 'none', label: 'Orijinal' },
  { id: 'document', label: 'Belge Net' },
  { id: 'bw', label: 'Siyah-Beyaz' },
  { id: 'contrast', label: 'Yüksek Kontrast' },
  { id: 'warm', label: 'Sıcak' },
  { id: 'cool', label: 'Soğuk' },
  { id: 'vivid', label: 'Canlı' }
];

export function buildCssFilterString(adj: ImageAdjustments): string {
  const parts: string[] = [];

  let b = 100 + adj.brightness;
  let c = 100 + adj.contrast;
  let s = 100 + adj.saturation;
  let grayscale = 0;
  let sepia = 0;
  let hue = 0;

  switch (adj.preset) {
    case 'document':
      b += 6;
      c += 22;
      s -= 15;
      break;
    case 'bw':
      grayscale = 100;
      c += 12;
      break;
    case 'contrast':
      c += 35;
      break;
    case 'warm':
      sepia = 22;
      s += 12;
      break;
    case 'cool':
      hue = -12;
      s += 8;
      break;
    case 'vivid':
      s += 38;
      c += 10;
      break;
    default:
      break;
  }

  parts.push(`brightness(${Math.max(20, b)}%)`);
  parts.push(`contrast(${Math.max(20, c)}%)`);
  parts.push(`saturate(${Math.max(0, s)}%)`);
  if (grayscale > 0) parts.push(`grayscale(${grayscale}%)`);
  if (sepia > 0) parts.push(`sepia(${sepia}%)`);
  if (hue !== 0) parts.push(`hue-rotate(${hue}deg)`);

  return parts.join(' ');
}

function applyUnsharpMask(
  ctx: CanvasRenderingContext2D,
  amount: number
): void {
  if (amount <= 0) return;
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const src = ctx.getImageData(0, 0, w, h);
  const d = src.data;
  const copy = new Uint8ClampedArray(d);
  const factor = (amount / 100) * 0.9;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[i + c];
        const blur =
          (copy[i - 4 + c] +
            copy[i + 4 + c] +
            copy[i - w * 4 + c] +
            copy[i + w * 4 + c]) *
          0.25;
        const val = center + (center - blur) * factor;
        d[i + c] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
    }
  }
  ctx.putImageData(src, 0, 0);
}

function supportsCanvasFilter(): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const ctx = c.getContext('2d');
    if (!ctx || typeof ctx.filter !== 'string') return false;
    ctx.filter = 'brightness(50%)';
    return ctx.filter === 'brightness(50%)';
  } catch {
    return false;
  }
}

function applyPixelAdjustmentsFallback(
  ctx: CanvasRenderingContext2D,
  adj: ImageAdjustments
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  let b = (100 + adj.brightness) / 100;
  let c = (100 + adj.contrast) / 100;
  let s = (100 + adj.saturation) / 100;
  let grayscale = false;
  let sepia = 0;

  switch (adj.preset) {
    case 'document':
      b += 0.06;
      c += 0.22;
      s -= 0.15;
      break;
    case 'bw':
      grayscale = true;
      c += 0.12;
      break;
    case 'contrast':
      c += 0.35;
      break;
    case 'warm':
      sepia = 0.22;
      s += 0.12;
      break;
    case 'vivid':
      s += 0.38;
      c += 0.1;
      break;
    default:
      break;
  }

  b = Math.max(0.2, b);
  c = Math.max(0.2, c);
  s = Math.max(0, s);

  for (let i = 0; i < d.length; i += 4) {
    let r = ((d[i] * b - 128) * c + 128);
    let g = ((d[i + 1] * b - 128) * c + 128);
    let bl = ((d[i + 2] * b - 128) * c + 128);

    const gray = 0.299 * r + 0.587 * g + 0.114 * bl;
    if (grayscale) {
      r = g = bl = gray;
    } else if (Math.abs(s - 1) > 0.01) {
      r = gray + (r - gray) * s;
      g = gray + (g - gray) * s;
      bl = gray + (bl - gray) * s;
    }
    if (sepia > 0) {
      const sr = r * 0.393 + g * 0.769 + bl * 0.189;
      const sg = r * 0.349 + g * 0.686 + bl * 0.168;
      const sb = r * 0.272 + g * 0.534 + bl * 0.131;
      r = r * (1 - sepia) + sr * sepia;
      g = g * (1 - sepia) + sg * sepia;
      bl = bl * (1 - sepia) + sb * sepia;
    }

    d[i] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
    d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
    d[i + 2] = bl < 0 ? 0 : bl > 255 ? 255 : Math.round(bl);
  }
  ctx.putImageData(imgData, 0, 0);
}

export async function applyAdjustmentsToDataUrl(
  dataUrl: string,
  adj: ImageAdjustments
): Promise<string> {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return dataUrl;

  if (supportsCanvasFilter()) {
    ctx.filter = buildCssFilterString(adj);
    ctx.drawImage(img, 0, 0);
    ctx.filter = 'none';
  } else {
    ctx.drawImage(img, 0, 0);
    applyPixelAdjustmentsFallback(ctx, adj);
  }

  const effectiveSharpness =
    adj.sharpness + (adj.preset === 'document' ? 28 : 0);
  if (effectiveSharpness > 0) {
    applyUnsharpMask(ctx, Math.min(100, effectiveSharpness));
  }

  return canvas.toDataURL('image/png');
}

export async function cropDataUrl(
  dataUrl: string,
  crop: BoundingBox
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const sx = Math.max(0, Math.round(crop.x));
  const sy = Math.max(0, Math.round(crop.y));
  const sw = Math.max(20, Math.min(img.naturalWidth - sx, Math.round(crop.width)));
  const sh = Math.max(20, Math.min(img.naturalHeight - sy, Math.round(crop.height)));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas oluşturulamadı.');

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: sw,
    height: sh
  };
}

export async function rotateDataUrl90(
  dataUrl: string,
  clockwise: boolean = true
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalHeight;
  canvas.height = img.naturalWidth;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas oluşturulamadı.');

  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(((clockwise ? 90 : -90) * Math.PI) / 180);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height
  };
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Görsel yüklenemedi.'));
    img.src = src;
  });
}

export async function createThumbnail(
  dataUrl: string,
  maxSide: number = 320
): Promise<string> {
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.78);
}

/**
 * Applies irreversible privacy redaction (KVKK / sensitive data masking) on a canvas
 * using pure pixel manipulation so it works identically on every desktop & mobile browser
 * (including iOS Safari where ctx.filter blur can be ignored).
 */
export function applyRedactionOnCanvas(
  ctx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  style: RedactStyle
): void {
  const rx = Math.max(0, Math.floor(bbox.x));
  const ry = Math.max(0, Math.floor(bbox.y));
  const rw = Math.max(4, Math.min(ctx.canvas.width - rx, Math.ceil(bbox.width)));
  const rh = Math.max(4, Math.min(ctx.canvas.height - ry, Math.ceil(bbox.height)));
  if (rw <= 0 || rh <= 0) return;

  if (style === 'black' || style === 'white') {
    ctx.save();
    ctx.fillStyle = style === 'black' ? '#0b0b0e' : '#ffffff';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.restore();
    return;
  }

  const imgData = ctx.getImageData(rx, ry, rw, rh);
  const d = imgData.data;

  if (style === 'pixelate') {
    const block = Math.max(10, Math.round(Math.min(rw, rh) / 4.2));
    for (let by = 0; by < rh; by += block) {
      const yEnd = Math.min(rh, by + block);
      for (let bx = 0; bx < rw; bx += block) {
        const xEnd = Math.min(rw, bx + block);
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let y = by; y < yEnd; y++) {
          for (let x = bx; x < xEnd; x++) {
            const p = (y * rw + x) * 4;
            sr += d[p];
            sg += d[p + 1];
            sb += d[p + 2];
            cnt++;
          }
        }
        const mr = Math.round(sr / Math.max(1, cnt));
        const mg = Math.round(sg / Math.max(1, cnt));
        const mb = Math.round(sb / Math.max(1, cnt));
        for (let y = by; y < yEnd; y++) {
          for (let x = bx; x < xEnd; x++) {
            const p = (y * rw + x) * 4;
            d[p] = mr;
            d[p + 1] = mg;
            d[p + 2] = mb;
          }
        }
      }
    }
    ctx.putImageData(imgData, rx, ry);
    return;
  }

  // style === 'blur': 3-pass separable strong box blur (irreversible Gaussian equivalent)
  const radius = Math.max(8, Math.min(28, Math.round(Math.min(rw, rh) * 0.36)));
  const src = new Float32Array(rw * rh * 3);
  const tmp = new Float32Array(rw * rh * 3);
  for (let i = 0; i < rw * rh; i++) {
    src[i * 3] = d[i * 4];
    src[i * 3 + 1] = d[i * 4 + 1];
    src[i * 3 + 2] = d[i * 4 + 2];
  }

  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < rh; y++) {
      const row = y * rw;
      for (let x = 0; x < rw; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(rw - 1, x + radius);
        let r = 0;
        let g = 0;
        let b = 0;
        const cnt = x1 - x0 + 1;
        for (let k = x0; k <= x1; k++) {
          const idx = (row + k) * 3;
          r += src[idx];
          g += src[idx + 1];
          b += src[idx + 2];
        }
        const out = (row + x) * 3;
        tmp[out] = r / cnt;
        tmp[out + 1] = g / cnt;
        tmp[out + 2] = b / cnt;
      }
    }
    for (let x = 0; x < rw; x++) {
      for (let y = 0; y < rh; y++) {
        const y0 = Math.max(0, y - radius);
        const y1 = Math.min(rh - 1, y + radius);
        let r = 0;
        let g = 0;
        let b = 0;
        const cnt = y1 - y0 + 1;
        for (let k = y0; k <= y1; k++) {
          const idx = (k * rw + x) * 3;
          r += tmp[idx];
          g += tmp[idx + 1];
          b += tmp[idx + 2];
        }
        const out = (y * rw + x) * 3;
        src[out] = r / cnt;
        src[out + 1] = g / cnt;
        src[out + 2] = b / cnt;
      }
    }
  }

  for (let i = 0; i < rw * rh; i++) {
    d[i * 4] = Math.round(src[i * 3]);
    d[i * 4 + 1] = Math.round(src[i * 3 + 1]);
    d[i * 4 + 2] = Math.round(src[i * 3 + 2]);
  }
  ctx.putImageData(imgData, rx, ry);
}

/**
 * Extracts a clean transparent PNG signature/stamp from a photographed sheet of paper,
 * using a local illumination grid so shadowed photos still strip cleanly to alpha=0.
 */
export async function extractTransparentSignatureFromImage(
  dataUrl: string,
  inkColorOverride?: 'original' | 'blue' | 'black' | 'red',
  sensitivity: number = 0.5
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const maxSide = 900;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(32, Math.round(img.naturalWidth * scale));
  const h = Math.max(32, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas oluşturulamadı.');
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Check if already mostly transparent PNG
  let opaquePixels = 0;
  for (let i = 0; i < w * h; i += 2) {
    if (d[i * 4 + 3] >= 30) opaquePixels++;
  }
  const alreadyTransparent = opaquePixels < (w * h) / 2 * 0.28;

  // Build local illumination grid (~12-18 cells) so uneven shadows are removed evenly
  const cell = Math.max(24, Math.min(72, Math.round(Math.min(w, h) / 10)));
  const gw = Math.max(2, Math.ceil(w / cell));
  const gh = Math.max(2, Math.ceil(h / cell));
  const grid = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const y0 = gy * cell;
    const y1 = Math.min(h, y0 + cell);
    for (let gx = 0; gx < gw; gx++) {
      const x0 = gx * cell;
      const x1 = Math.min(w, x0 + cell);
      const samples: number[] = [];
      for (let y = y0; y < y1; y += 2) {
        const row = y * w;
        for (let x = x0; x < x1; x += 2) {
          const p = (row + x) * 4;
          if (d[p + 3] < 30) continue;
          samples.push(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
        }
      }
      samples.sort((a, b) => a - b);
      grid[gy * gw + gx] = samples.length > 4 ? samples[Math.floor(samples.length * 0.85)] : 235;
    }
  }

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / cell - 0.5));
    const gy0 = Math.floor(fy);
    const gy1 = Math.min(gh - 1, gy0 + 1);
    const wy = fy - gy0;

    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const origA = d[p + 3] / 255;
      if (origA < 0.05) {
        d[p + 3] = 0;
        continue;
      }

      const fx = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / cell - 0.5));
      const gx0 = Math.floor(fx);
      const gx1 = Math.min(gw - 1, gx0 + 1);
      const wx = fx - gx0;

      const localBg =
        grid[gy0 * gw + gx0] * (1 - wx) * (1 - wy) +
        grid[gy0 * gw + gx1] * wx * (1 - wy) +
        grid[gy1 * gw + gx0] * (1 - wx) * wy +
        grid[gy1 * gw + gx1] * wx * wy;

      const r = d[p];
      const g = d[p + 1];
      const b = d[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      const darkness = Math.max(0, localBg - lum) + chroma * 0.48;
      const clampedSens = Math.max(0.1, Math.min(0.95, sensitivity));
      const low = Math.round(10 + clampedSens * 34); // default 0.5 -> ~27
      const high = Math.max(low + 26, Math.round(localBg * (0.28 + clampedSens * 0.34)));

      let alpha = 0;
      if (alreadyTransparent && origA > 0.15) {
        alpha = origA;
      } else if (darkness > low) {
        alpha = Math.min(1, (darkness - low) / Math.max(18, high - low));
        alpha = alpha * alpha * (3 - 2 * alpha);
      }

      const finalA = Math.round(alpha * origA * 255);
      d[p + 3] = finalA;

      if (finalA > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        if (inkColorOverride === 'blue') {
          d[p] = 20;
          d[p + 1] = 62;
          d[p + 2] = 168;
        } else if (inkColorOverride === 'black') {
          d[p] = 18;
          d[p + 1] = 20;
          d[p + 2] = 26;
        } else if (inkColorOverride === 'red') {
          d[p] = 185;
          d[p + 1] = 28;
          d[p + 2] = 28;
        } else {
          // Deepen ink slightly so washed-out gray edges disappear
          d[p] = Math.max(0, Math.round(r * 0.85));
          d[p + 1] = Math.max(0, Math.round(g * 0.85));
          d[p + 2] = Math.max(0, Math.round(b * 0.85));
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  if (maxX < minX || maxY < minY) {
    return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
  }

  const pad = 8;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(w - cx, maxX - minX + 1 + pad * 2);
  const ch = Math.min(h - cy, maxY - minY + 1 + pad * 2);

  const cropped = document.createElement('canvas');
  cropped.width = cw;
  cropped.height = ch;
  const cCtx = cropped.getContext('2d')!;
  cCtx.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);

  return {
    dataUrl: cropped.toDataURL('image/png'),
    width: cw,
    height: ch
  };
}

/**
 * Composites a transparent signature or stamp onto a document page dataUrl.
 */
export async function compositeStampOntoDataUrl(
  pageDataUrl: string,
  stamp: StampPlacement
): Promise<string> {
  const [bgImg, stampImg] = await Promise.all([
    loadImage(pageDataUrl),
    loadImage(stamp.dataUrl)
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = bgImg.naturalWidth;
  canvas.height = bgImg.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return pageDataUrl;

  ctx.drawImage(bgImg, 0, 0);

  ctx.save();
  const cx = stamp.x + stamp.width / 2;
  const cy = stamp.y + stamp.height / 2;
  ctx.translate(cx, cy);
  if (stamp.rotation !== 0) {
    ctx.rotate((stamp.rotation * Math.PI) / 180);
  }
  ctx.globalAlpha = Math.max(0.1, Math.min(1, stamp.opacity));
  ctx.globalCompositeOperation = stamp.naturalBlend ? 'multiply' : 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(stampImg, -stamp.width / 2, -stamp.height / 2, stamp.width, stamp.height);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

/**
 * Draws crisp form annotations (check, cross, highlighter, circle, line, arrow) onto a canvas.
 */
export function drawAnnotationOnCanvas(
  ctx: CanvasRenderingContext2D,
  tool: AnnotationTool,
  start: Point2D,
  end: Point2D,
  color: string,
  strokeWidth: number
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const x0 = Math.min(start.x, end.x);
  const y0 = Math.min(start.y, end.y);
  const w = Math.max(18, Math.abs(end.x - start.x));
  const h = Math.max(18, Math.abs(end.y - start.y));

  if (tool === 'highlight') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.36;
    ctx.fillRect(x0, y0, Math.max(12, Math.abs(end.x - start.x)), Math.max(12, Math.abs(end.y - start.y)));
  } else if (tool === 'check') {
    const size = Math.max(24, Math.min(w, h));
    const cx = start.x;
    const cy = start.y;
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.42, cy + size * 0.02);
    ctx.lineTo(cx - size * 0.12, cy + size * 0.36);
    ctx.lineTo(cx + size * 0.46, cy - size * 0.36);
    ctx.stroke();
  } else if (tool === 'cross') {
    const r = Math.max(12, Math.min(w, h) * 0.42);
    const cx = start.x;
    const cy = start.y;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - r);
    ctx.lineTo(cx + r, cy + r);
    ctx.moveTo(cx + r, cy - r);
    ctx.lineTo(cx - r, cy + r);
    ctx.stroke();
  } else if (tool === 'circle') {
    const cx = (start.x + end.x) / 2;
    const cy = (start.y + end.y) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(10, Math.abs(end.x - start.x) / 2), Math.max(10, Math.abs(end.y - start.y) / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (tool === 'line') {
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
  } else if (tool === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const headLen = Math.max(14, strokeWidth * 4.2);
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(
      end.x - headLen * Math.cos(angle - Math.PI / 6),
      end.y - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(
      end.x - headLen * Math.cos(angle + Math.PI / 6),
      end.y - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Generates a crisp transparent PNG rubber-stamp (e.g. ÖDENDİ, ONAYLANDI, ASLI GİBİDİR)
 * with optional date subtitle and double official border.
 */
export function generateTextStampDataUrl(
  label: string,
  subDate: string,
  color: string,
  bordered: boolean = true
): { dataUrl: string; width: number; height: number } {
  const title = (label.trim() || 'ONAYLANDI').toLocaleUpperCase('tr-TR');
  const sub = subDate.trim();
  const canvas = document.createElement('canvas');
  const tmp = canvas.getContext('2d')!;
  tmp.font = '700 44px Arial, Helvetica, sans-serif';
  const titleW = tmp.measureText(title).width;
  tmp.font = '600 22px "JetBrains Mono", monospace';
  const subW = sub ? tmp.measureText(sub).width : 0;

  const padX = 36;
  const width = Math.max(220, Math.ceil(Math.max(titleW, subW) + padX * 2));
  const height = sub ? 128 : 96;
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (bordered) {
    ctx.lineWidth = 5;
    ctx.strokeRect(6, 6, width - 12, height - 12);
    ctx.lineWidth = 1.8;
    ctx.strokeRect(14, 14, width - 28, height - 28);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 44px Arial, Helvetica, sans-serif';
  ctx.fillText(title, width / 2, sub ? height * 0.4 : height * 0.52);

  if (sub) {
    ctx.font = '600 22px "JetBrains Mono", monospace';
    ctx.fillText(sub, width / 2, height * 0.74);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height
  };
}

/**
 * Copies a soft-feathered circular patch from `srcCenter` onto `dstCenter` for
 * patterned background clone-stamping.
 */
export function applyCloneStampStroke(
  ctx: CanvasRenderingContext2D,
  srcCenter: Point2D,
  dstCenter: Point2D,
  radius: number
): void {
  const r = Math.max(4, Math.round(radius));
  const d = r * 2;
  const sx = Math.round(srcCenter.x - r);
  const sy = Math.round(srcCenter.y - r);
  const dx = Math.round(dstCenter.x - r);
  const dy = Math.round(dstCenter.y - r);

  const patch = document.createElement('canvas');
  patch.width = d;
  patch.height = d;
  const pCtx = patch.getContext('2d');
  if (!pCtx) return;

  pCtx.drawImage(ctx.canvas, sx, sy, d, d, 0, 0, d, d);
  pCtx.globalCompositeOperation = 'destination-in';
  const grad = pCtx.createRadialGradient(r, r, r * 0.55, r, r, r);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  pCtx.fillStyle = grad;
  pCtx.fillRect(0, 0, d, d);

  ctx.drawImage(patch, dx, dy);
}
