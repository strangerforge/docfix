import { CanvasLayer, DocumentPage } from '../types';
import { drawAnnotationOnCanvas, loadImage } from './filters';
import { drawWatermarkOnCanvas } from './watermark';

/**
 * Renders a single visible CanvasLayer onto a 2D canvas context.
 */
export async function drawLayerOnCanvas(
  ctx: CanvasRenderingContext2D,
  pageWidth: number,
  pageHeight: number,
  layer: CanvasLayer
): Promise<void> {
  if (!layer.visible) return;

  if (layer.kind === 'watermark' && layer.watermark) {
    drawWatermarkOnCanvas(ctx, pageWidth, pageHeight, layer.watermark);
    return;
  }

  if (
    layer.kind === 'annotation' &&
    layer.annotationTool &&
    layer.start &&
    layer.end
  ) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, layer.opacity));
    drawAnnotationOnCanvas(
      ctx,
      layer.annotationTool,
      layer.start,
      layer.end,
      layer.color || '#ef4444',
      layer.strokeWidth || 4
    );
    ctx.restore();
    return;
  }

  if (layer.kind === 'image' && layer.dataUrl) {
    const img = await loadImage(layer.dataUrl);
    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, layer.opacity));
    if (layer.naturalBlend) {
      ctx.globalCompositeOperation = 'multiply';
    }
    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    ctx.translate(cx, cy);
    if (layer.rotation) {
      ctx.rotate((layer.rotation * Math.PI) / 180);
    }
    ctx.drawImage(img, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
    ctx.restore();
    return;
  }

  if (layer.kind === 'text' && layer.text) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, layer.opacity));
    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    ctx.translate(cx, cy);
    if (layer.rotation) {
      ctx.rotate((layer.rotation * Math.PI) / 180);
    }

    if (layer.bgColor && layer.bgColor !== 'transparent') {
      ctx.fillStyle = layer.bgColor;
      ctx.fillRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height);
    }

    const fontSize = Math.max(10, layer.fontSize || Math.round(layer.height * 0.68));
    const weight = layer.fontWeight || '400';
    const family = layer.fontFamily || '"Instrument Sans", Arial, sans-serif';
    ctx.font = `${weight} ${fontSize}px ${family}`;
    ctx.fillStyle = layer.color || '#111827';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const lines = layer.text.split('\n');
    const lineH = fontSize * 1.25;
    const startY = -((lines.length - 1) * lineH) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], -layer.width / 2 + 4, startY + i * lineH);
    }
    ctx.restore();
  }
}

/**
 * Produces a flattened PNG data URL containing the page image + all visible editable layers.
 * If there are no visible layers, returns `page.currentDataUrl` directly with zero overhead.
 */
export async function flattenPageDataUrl(page: DocumentPage): Promise<string> {
  const visibleLayers = (page.layers ?? []).filter((l) => l.visible);
  if (visibleLayers.length === 0) return page.currentDataUrl;

  const baseImg = await loadImage(page.currentDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = baseImg.naturalWidth || page.width;
  canvas.height = baseImg.naturalHeight || page.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return page.currentDataUrl;

  ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
  for (const layer of visibleLayers) {
    await drawLayerOnCanvas(ctx, canvas.width, canvas.height, layer);
  }
  return canvas.toDataURL('image/png');
}
