import { BoundingBox, TextStyle } from '../types';

export function computeRenderedTextBounds(
  ctx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  text: string,
  style: TextStyle
): BoundingBox {
  if (!text) return { ...bbox };

  ctx.save();
  const fontSpec = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
  ctx.font = fontSpec;

  const scaleX =
    typeof style.scaleX === 'number' && style.scaleX > 0.4 && style.scaleX < 2.2
      ? style.scaleX
      : 1;

  const lines = text.split('\n');
  const lineHeight = style.fontSize * 1.18;

  const sampleMetrics = ctx.measureText(lines[0] || 'H');
  const ascent = sampleMetrics.actualBoundingBoxAscent || style.fontSize * 0.72;
  const descent = sampleMetrics.actualBoundingBoxDescent || style.fontSize * 0.16;

  let firstBaselineY: number;
  if (typeof style.baselineOffset === 'number') {
    firstBaselineY = style.baselineOffset - bbox.height / 2;
  } else {
    const singleLineVisualH = ascent + descent;
    const totalHeight =
      lines.length === 1
        ? singleLineVisualH
        : (lines.length - 1) * lineHeight + singleLineVisualH;
    firstBaselineY = -totalHeight / 2 + ascent;
  }

  let minLocalX = Infinity;
  let maxLocalX = -Infinity;

  for (const line of lines) {
    const chars = Array.from(line);
    const widths = chars.map((ch) => ctx.measureText(ch).width * scaleX);
    const lineW =
      chars.length === 0
        ? 0
        : widths.reduce((a, b) => a + b, 0) +
          Math.max(0, chars.length - 1) * style.letterSpacing;

    let startX = -bbox.width / 2;
    if (style.align === 'center') startX = -lineW / 2;
    if (style.align === 'right') startX = bbox.width / 2 - lineW;

    if (startX < minLocalX) minLocalX = startX;
    if (startX + lineW > maxLocalX) maxLocalX = startX + lineW;
  }

  ctx.restore();

  if (!Number.isFinite(minLocalX) || !Number.isFinite(maxLocalX)) {
    return { ...bbox };
  }

  const minLocalY = firstBaselineY - ascent;
  const maxLocalY = firstBaselineY + (lines.length - 1) * lineHeight + descent;

  const cx = bbox.x + bbox.width / 2 + style.offsetX;
  const cy = bbox.y + bbox.height / 2 + style.offsetY;
  const rad = ((style.rotation || 0) * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const corners = [
    { x: minLocalX, y: minLocalY },
    { x: maxLocalX, y: minLocalY },
    { x: maxLocalX, y: maxLocalY },
    { x: minLocalX, y: maxLocalY }
  ].map((p) => ({
    x: cx + p.x * cosA - p.y * sinA,
    y: cy + p.x * sinA + p.y * cosA
  }));

  const pad = 3;
  const canvasW = ctx.canvas.width || 99999;
  const canvasH = ctx.canvas.height || 99999;

  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x)) - pad));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y)) - pad));
  const x1 = Math.min(canvasW, Math.ceil(Math.max(...corners.map((c) => c.x)) + pad));
  const y1 = Math.min(canvasH, Math.ceil(Math.max(...corners.map((c) => c.y)) + pad));

  return {
    x: x0,
    y: y0,
    width: Math.max(12, x1 - x0),
    height: Math.max(10, y1 - y0)
  };
}

/**
 * Renders replacement text onto the inpainted canvas region while preserving:
 * - Exact detected baseline (single-line and multi-line replacements stay anchored)
 * - Exact horizontal condensation / stretch (`scaleX`, e.g. condensed numbering-press digits)
 * - Exact intra-word tracking (`letterSpacing`, e.g. wide-tracked serial numbers "6 4 0 9 8 8")
 * - Clean natural paper blending (`darken`/`lighten`) without artificial thickening
 * Returns the actual rendered BoundingBox so subsequent re-edits/deletions cover the full new text.
 */
export function renderReplacementText(
  ctx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  text: string,
  style: TextStyle,
  isDarkText: boolean = true
): BoundingBox {
  if (!text) return { ...bbox };

  const renderedBounds = computeRenderedTextBounds(ctx, bbox, text, style);

  ctx.save();

  const cx = bbox.x + bbox.width / 2 + style.offsetX;
  const cy = bbox.y + bbox.height / 2 + style.offsetY;

  ctx.translate(cx, cy);
  if (style.rotation !== 0) {
    ctx.rotate((style.rotation * Math.PI) / 180);
  }

  const fontSpec = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
  ctx.font = fontSpec;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = style.color;

  if (style.naturalBlend) {
    ctx.globalCompositeOperation = isDarkText ? 'darken' : 'lighten';
    ctx.globalAlpha = Math.max(0.1, Math.min(1, style.opacity));
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.max(0.1, Math.min(1, style.opacity));
  }

  const scaleX =
    typeof style.scaleX === 'number' && style.scaleX > 0.4 && style.scaleX < 2.2
      ? style.scaleX
      : 1;

  const lines = text.split('\n');
  const lineHeight = style.fontSize * 1.18;

  let firstBaselineY: number;
  if (typeof style.baselineOffset === 'number') {
    firstBaselineY = style.baselineOffset - bbox.height / 2;
  } else {
    const sampleMetrics = ctx.measureText(lines[0] || 'H');
    const ascent = sampleMetrics.actualBoundingBoxAscent || style.fontSize * 0.7;
    const descent = sampleMetrics.actualBoundingBoxDescent || style.fontSize * 0.08;
    const singleLineVisualH = ascent + descent;
    const totalHeight =
      lines.length === 1
        ? singleLineVisualH
        : (lines.length - 1) * lineHeight + singleLineVisualH;
    firstBaselineY = -totalHeight / 2 + ascent;
  }

  const drawLine = (line: string, baselineY: number) => {
    const hasLetterSpacing = Math.abs(style.letterSpacing) > 0.05;
    const hasScaleX = Math.abs(scaleX - 1) > 0.015;

    if (!hasLetterSpacing && !hasScaleX) {
      ctx.textAlign = style.align;
      let drawX = -bbox.width / 2;
      if (style.align === 'center') drawX = 0;
      if (style.align === 'right') drawX = bbox.width / 2;
      ctx.fillText(line, drawX, baselineY);
      return;
    }

    const chars = Array.from(line);
    const widths = chars.map((ch) => ctx.measureText(ch).width * scaleX);
    const totalW =
      widths.reduce((a, b) => a + b, 0) +
      Math.max(0, chars.length - 1) * style.letterSpacing;

    let cursorX = -bbox.width / 2;
    if (style.align === 'center') cursorX = -totalW / 2;
    if (style.align === 'right') cursorX = bbox.width / 2 - totalW;

    ctx.textAlign = 'left';
    for (let i = 0; i < chars.length; i++) {
      if (hasScaleX) {
        ctx.save();
        ctx.translate(cursorX, baselineY);
        ctx.scale(scaleX, 1);
        ctx.fillText(chars[i], 0, 0);
        ctx.restore();
      } else {
        ctx.fillText(chars[i], cursorX, baselineY);
      }
      cursorX += widths[i] + style.letterSpacing;
    }
  };

  lines.forEach((line, i) => {
    drawLine(line, firstBaselineY + i * lineHeight);
  });

  ctx.restore();
  return renderedBounds;
}
