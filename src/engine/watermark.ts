import { WatermarkConfig } from '../types';
import { loadImage } from './filters';

export const DEFAULT_WATERMARK: WatermarkConfig = {
  text: 'SADECE BİLGİ AMAÇLIDIR',
  includeDate: true,
  layout: 'tiled',
  angle: -32,
  opacity: 0.22,
  fontSize: 4.2,
  color: '#b91c1c'
};

export function formatWatermarkLabel(cfg: WatermarkConfig): string {
  const base = cfg.text.trim() || 'DOCFIX';
  if (!cfg.includeDate) return base;
  const dateStr = new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(new Date());
  return `${base} — ${dateStr}`;
}

/**
 * Draws a tiled or centered diagonal security watermark onto any Canvas 2D context.
 */
export function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: WatermarkConfig
): void {
  const label = formatWatermarkLabel(cfg);
  if (!label) return;

  const minEdge = Math.min(width, height);
  const pxSize = Math.max(14, Math.round((minEdge * cfg.fontSize) / 100));
  const rad = (cfg.angle * Math.PI) / 180;

  ctx.save();
  ctx.globalAlpha = Math.max(0.05, Math.min(0.85, cfg.opacity));
  ctx.fillStyle = cfg.color;
  ctx.font = `700 ${pxSize}px "Instrument Sans", Arial, Helvetica, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (cfg.layout === 'single') {
    ctx.translate(width / 2, height / 2);
    ctx.rotate(rad);
    ctx.fillText(label, 0, 0);
  } else {
    const metrics = ctx.measureText(label);
    const stepX = Math.max(pxSize * 5.5, metrics.width + pxSize * 2.6);
    const stepY = Math.max(pxSize * 3.8, pxSize * 4.5);
    const diag = Math.hypot(width, height);

    ctx.translate(width / 2, height / 2);
    ctx.rotate(rad);

    let row = 0;
    for (let y = -diag * 0.65; y <= diag * 0.65; y += stepY) {
      const stagger = row % 2 === 0 ? 0 : stepX * 0.5;
      for (let x = -diag * 0.65; x <= diag * 0.65; x += stepX) {
        ctx.fillText(label, x + stagger, y);
      }
      row++;
    }
  }

  ctx.restore();
}

export async function applyWatermarkToDataUrl(
  dataUrl: string,
  cfg: WatermarkConfig
): Promise<string> {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas oluşturulamadı.');

  ctx.drawImage(img, 0, 0);
  drawWatermarkOnCanvas(ctx, canvas.width, canvas.height, cfg);
  return canvas.toDataURL('image/png');
}
