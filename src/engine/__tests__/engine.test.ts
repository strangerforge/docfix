// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { analyzeTextRegion } from '../styleDetector';
import { inpaintBrushMaskOnCanvas, inpaintRegionOnCanvas } from '../inpaint';
import { computeRenderedTextBounds } from '../textRenderer';
import { applyRedactionOnCanvas, buildCssFilterString, FILTER_PRESETS } from '../filters';
import { runAiOcr, testGeminiConnection } from '../aiService';
import { toWinAnsiSafe } from '../pdfHandler';
import { DEFAULT_ADJUSTMENTS, TextStyle } from '../../types';

/**
 * Lightweight RGBA pixel-buffer CanvasRenderingContext2D mock so real pixel
 * algorithms (styleDetector, inpaint, redaction) run deterministically in jsdom.
 */
function createPixelCanvas(width: number, height: number, fillRgba: [number, number, number, number]) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buf[i * 4] = fillRgba[0];
    buf[i * 4 + 1] = fillRgba[1];
    buf[i * 4 + 2] = fillRgba[2];
    buf[i * 4 + 3] = fillRgba[3];
  }

  const paintRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    rgba: [number, number, number, number]
  ) => {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.ceil(x + w));
    const y1 = Math.min(height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const idx = (py * width + px) * 4;
        buf[idx] = rgba[0];
        buf[idx + 1] = rgba[1];
        buf[idx + 2] = rgba[2];
        buf[idx + 3] = rgba[3];
      }
    }
  };

  let currentFill = '#000000';
  const parseHex = (hex: string): [number, number, number, number] => {
    const clean = hex.replace('#', '');
    if (clean.length === 6) {
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
        255
      ];
    }
    return [0, 0, 0, 255];
  };

  const ctx = {
    canvas: { width, height },
    font: '16px Arial',
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(v: string) {
      currentFill = v;
    },
    save: vi.fn(),
    restore: vi.fn(),
    fillRect(x: number, y: number, w: number, h: number) {
      paintRect(x, y, w, h, parseHex(currentFill));
    },
    measureText(text: string) {
      return {
        width: text.length * 10,
        actualBoundingBoxAscent: 14,
        actualBoundingBoxDescent: 4
      };
    },
    getImageData(sx: number, sy: number, sw: number, sh: number) {
      const out = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const gx = sx + x;
          const gy = sy + y;
          if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
          const srcIdx = (gy * width + gx) * 4;
          const dstIdx = (y * sw + x) * 4;
          out[dstIdx] = buf[srcIdx];
          out[dstIdx + 1] = buf[srcIdx + 1];
          out[dstIdx + 2] = buf[srcIdx + 2];
          out[dstIdx + 3] = buf[srcIdx + 3];
        }
      }
      return { data: out, width: sw, height: sh };
    },
    putImageData(img: { data: Uint8ClampedArray; width: number; height: number }, dx: number, dy: number) {
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++) {
          const gx = dx + x;
          const gy = dy + y;
          if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
          const srcIdx = (y * img.width + x) * 4;
          const dstIdx = (gy * width + gx) * 4;
          buf[dstIdx] = img.data[srcIdx];
          buf[dstIdx + 1] = img.data[srcIdx + 1];
          buf[dstIdx + 2] = img.data[srcIdx + 2];
          buf[dstIdx + 3] = img.data[srcIdx + 3];
        }
      }
    }
  } as unknown as CanvasRenderingContext2D;

  return { ctx, buf, paintRect };
}

describe('styleDetector.analyzeTextRegion', () => {
  it('detects dark ink strokes on light paper and returns valid style metrics', () => {
    const { ctx, paintRect } = createPixelCanvas(160, 80, [242, 240, 235, 255]);
    // Draw synthetic letter-like dark bars inside bbox (30, 20, 80, 28)
    paintRect(38, 24, 6, 20, [22, 28, 36, 255]);
    paintRect(52, 24, 6, 20, [22, 28, 36, 255]);
    paintRect(66, 24, 18, 5, [22, 28, 36, 255]);
    paintRect(72, 24, 6, 20, [22, 28, 36, 255]);

    const analysis = analyzeTextRegion(ctx, { x: 30, y: 20, width: 80, height: 28 }, 'TEST');
    expect(analysis.regionW).toBe(80);
    expect(analysis.regionH).toBe(28);
    expect(analysis.inkMask.length).toBe(80 * 28);
    expect(analysis.inkMask.some((v) => v === 1)).toBe(true);
    expect(analysis.style.fontSize).toBeGreaterThanOrEqual(8);
    expect(analysis.style.color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('detects light ink strokes on dark background', () => {
    const { ctx, paintRect } = createPixelCanvas(140, 70, [20, 24, 30, 255]);
    paintRect(40, 22, 8, 22, [245, 245, 245, 255]);
    paintRect(58, 22, 8, 22, [245, 245, 245, 255]);

    const analysis = analyzeTextRegion(ctx, { x: 30, y: 18, width: 60, height: 30 }, 'HI');
    expect(analysis.inkMask.some((v) => v === 1)).toBe(true);
    expect(analysis.style.color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('inpaint engine', () => {
  it('replaces dark ink pixels with surrounding paper color in natural mode', () => {
    const { ctx, buf, paintRect } = createPixelCanvas(140, 80, [238, 244, 240, 255]);
    paintRect(50, 30, 24, 14, [15, 20, 25, 255]);

    const beforeCenterIdx = (37 * 140 + 62) * 4;
    expect(buf[beforeCenterIdx]).toBeLessThan(30);

    inpaintRegionOnCanvas(ctx, { x: 46, y: 26, width: 32, height: 22 }, 'natural');

    const afterR = buf[beforeCenterIdx];
    const afterG = buf[beforeCenterIdx + 1];
    expect(afterR).toBeGreaterThan(200);
    expect(afterG).toBeGreaterThan(200);
  });

  it('clears dense blocks completely in strong mode', () => {
    const { ctx, buf, paintRect } = createPixelCanvas(140, 80, [245, 245, 245, 255]);
    paintRect(50, 28, 30, 18, [10, 10, 10, 255]);

    inpaintRegionOnCanvas(ctx, { x: 48, y: 26, width: 34, height: 22 }, 'strong');

    const centerIdx = (36 * 140 + 64) * 4;
    expect(buf[centerIdx]).toBeGreaterThan(210);
  });

  it('handles brush-mask inpainting without mutating outside margin', () => {
    const { ctx, buf, paintRect } = createPixelCanvas(120, 80, [240, 240, 240, 255]);
    // Put a dark mark to erase inside mask and an unrelated corner pixel outside
    paintRect(50, 35, 10, 8, [12, 12, 12, 255]);
    paintRect(2, 2, 4, 4, [200, 10, 10, 255]);

    const mask = new Uint8Array(12 * 10).fill(1);

    inpaintBrushMaskOnCanvas(ctx, mask, { x: 49, y: 34, width: 12, height: 10 });
    // Erased center matches light paper
    expect(buf[(38 * 120 + 54) * 4]).toBeGreaterThan(200);
    // Distant pixel untouched
    expect(buf[(3 * 120 + 3) * 4]).toBe(200);
    expect(buf[(3 * 120 + 3) * 4 + 1]).toBe(10);
  });
});

describe('filters & redaction engine', () => {
  it('exposes all documented filter presets and applies black redaction', () => {
    expect(FILTER_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(buildCssFilterString({ ...DEFAULT_ADJUSTMENTS, preset: 'contrast' })).toContain(
      'contrast('
    );

    const { ctx, buf } = createPixelCanvas(100, 60, [240, 240, 240, 255]);
    applyRedactionOnCanvas(ctx, { x: 20, y: 15, width: 30, height: 20 }, 'black');
    const insideIdx = (25 * 100 + 35) * 4;
    expect(buf[insideIdx]).toBeLessThan(25);
    expect(buf[insideIdx + 1]).toBeLessThan(25);
    expect(buf[insideIdx + 2]).toBeLessThan(25);
  });

  it('applies pixelate redaction without throwing on edge boxes', () => {
    const { ctx, paintRect } = createPixelCanvas(80, 60, [255, 255, 255, 255]);
    paintRect(10, 10, 20, 20, [0, 0, 0, 255]);
    expect(() =>
      applyRedactionOnCanvas(ctx, { x: 5, y: 5, width: 30, height: 30 }, 'pixelate')
    ).not.toThrow();
  });
});

describe('textRenderer.computeRenderedTextBounds', () => {
  const baseStyle: TextStyle = {
    fontFamily: 'Arial, Helvetica, sans-serif',
    fontSize: 20,
    fontWeight: '700',
    fontStyle: 'normal',
    color: '#111111',
    letterSpacing: 0,
    opacity: 1,
    align: 'left',
    rotation: 0,
    offsetX: 0,
    offsetY: 0,
    naturalBlend: true
  };

  it('returns original bbox for empty text', () => {
    const { ctx } = createPixelCanvas(200, 100, [255, 255, 255, 255]);
    const bbox = { x: 10, y: 20, width: 80, height: 24 };
    expect(computeRenderedTextBounds(ctx, bbox, '', baseStyle)).toEqual(bbox);
  });

  it('computes expanded bounds for multi-line replacement text', () => {
    const { ctx } = createPixelCanvas(400, 200, [255, 255, 255, 255]);
    const bbox = { x: 20, y: 30, width: 60, height: 22 };
    const out = computeRenderedTextBounds(ctx, bbox, 'First line\nSecond longer line', baseStyle);
    expect(out.width).toBeGreaterThan(bbox.width);
    expect(out.height).toBeGreaterThan(bbox.height);
  });
});

describe('aiService safety guards', () => {
  it('rejects empty API key without making any network call', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await testGeminiConnection('   ');
    expect(res.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(runAiOcr('data:image/png;base64,AA==', 'tur+eng', '')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('sends API key strictly in x-goog-api-key header, never in URL query', async () => {
    const seenUrls: string[] = [];
    const seenHeaders: Array<Record<string, string>> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seenUrls.push(String(input));
      seenHeaders.push((init?.headers as Record<string, string>) || {});
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    });

    const dummyKey = 'AIza' + 'DummyTestKey12345678901234567890';
    await testGeminiConnection(dummyKey);
    expect(seenUrls.length).toBeGreaterThan(0);
    for (const u of seenUrls) {
      expect(u).not.toContain('DummyTestKey');
      expect(u).not.toContain('key=');
    }
    expect(seenHeaders[0]['x-goog-api-key']).toBe(dummyKey);
    fetchSpy.mockRestore();
  });
});

describe('pdfHandler.toWinAnsiSafe edge cases', () => {
  it('handles empty strings and pure ASCII cleanly', () => {
    expect(toWinAnsiSafe('')).toBe('');
    expect(toWinAnsiSafe('DocFix v1.0.0')).toBe('DocFix v1.0.0');
  });
});
