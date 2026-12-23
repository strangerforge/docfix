import { WatermarkConfig } from '../types';
import { applyWatermarkToDataUrl } from './watermark';
import { detectPiiInPages } from './piiDetector';
import { runLocalOcr } from './ocr';

// ISO/IEC 7810 ID-1 card standard: 85.60 mm x 53.98 mm (aspect ratio ~1.5858)
export const ID_CARD_ASPECT = 85.6 / 53.98;

export interface IdCardComposeOptions {
  /** Optional institution / purpose watermark text (e.g. "YALNIZCA X BANKASI İÇİNDİR") */
  watermarkText?: string;
  includeDate?: boolean;
  /** Automatically OCR & blackout detected T.C. No / sensitive PII before applying watermark */
  autoRedactPii?: boolean;
  /** Optional subtle dashed scissor/cut border around each card */
  drawGuideBorder?: boolean;
}

export interface IdCardComposeResult {
  dataUrl: string;
  width: number;
  height: number;
  redactedCount: number;
}

function loadImg(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Kimlik görseli yüklenemedi.'));
    img.src = dataUrl;
  });
}

/**
 * Places front and back ID/driver-license scans onto a single print-ready A4 sheet
 * (1654 x 2339 @ 200 DPI) sized accurately to ISO/IEC 7810 ID-1 physical proportions.
 * Order of operations (critical for OCR accuracy):
 * 1. Compose ID-1 cards onto A4
 * 2. Optional OCR + PII blackout redaction (before watermark so diagonal text never blocks OCR)
 * 3. Optional security watermark stamped on top
 */
export async function composeIdCardA4DataUrl(
  frontDataUrl: string,
  backDataUrl: string | null,
  options: IdCardComposeOptions = {}
): Promise<IdCardComposeResult> {
  const a4W = 1654; // 210 mm @ 200 DPI
  const a4H = 2339; // 297 mm @ 200 DPI
  // Scale ISO ID-1 physical size (85.6mm x 54mm -> ~674x425 px @200 DPI) slightly up (~1.25x = 842x531 px)
  // so small identity numbers remain crystal-clear when printed or shared
  const cardW = 842;
  const cardH = Math.round(cardW / ID_CARD_ASPECT);

  const canvas = document.createElement('canvas');
  canvas.width = a4W;
  canvas.height = a4H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A4 tuvali oluşturulamadı.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, a4W, a4H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const drawCard = async (url: string, centerY: number) => {
    const img = await loadImg(url);
    const x = Math.round((a4W - cardW) / 2);
    const y = Math.round(centerY - cardH / 2);

    // Draw fitted cleanly inside the ISO ID-1 rectangle (preserving aspect without cropping corners)
    const scale = Math.min(cardW / img.naturalWidth, cardH / img.naturalHeight);
    const dw = Math.round(img.naturalWidth * scale);
    const dh = Math.round(img.naturalHeight * scale);
    const dx = Math.round(x + (cardW - dw) / 2);
    const dy = Math.round(y + (cardH - dh) / 2);

    ctx.drawImage(img, dx, dy, dw, dh);

    if (options.drawGuideBorder !== false) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(dx - 2, dy - 2, dw + 4, dh + 4);
      ctx.restore();
    }
  };

  if (backDataUrl) {
    await drawCard(frontDataUrl, Math.round(a4H * 0.31));
    await drawCard(backDataUrl, Math.round(a4H * 0.69));
  } else {
    await drawCard(frontDataUrl, Math.round(a4H * 0.5));
  }

  let currentUrl = canvas.toDataURL('image/png');
  let redactedCount = 0;

  // Step 2: Optional OCR + PII redaction BEFORE applying diagonal security watermark
  if (options.autoRedactPii) {
    try {
      const regions = await runLocalOcr(currentUrl, 'tur+eng', 'word');
      const matches = detectPiiInPages([
        {
          index: 0,
          originalDataUrl: currentUrl,
          currentDataUrl: currentUrl,
          width: a4W,
          height: a4H,
          regions
        }
      ]);
      if (matches.length > 0) {
        ctx.fillStyle = '#09090b';
        for (const m of matches) {
          const pad = 4;
          ctx.fillRect(
            Math.max(0, m.bbox.x - pad),
            Math.max(0, m.bbox.y - pad),
            m.bbox.width + pad * 2,
            m.bbox.height + pad * 2
          );
        }
        redactedCount = matches.length;
        currentUrl = canvas.toDataURL('image/png');
      }
    } catch {
      // Continue gracefully if OCR is unavailable in restricted environments
    }
  }

  // Step 3: Optional diagonal security watermark stamped LAST
  if (options.watermarkText && options.watermarkText.trim().length > 0) {
    const wm: WatermarkConfig = {
      text: options.watermarkText.trim(),
      includeDate: options.includeDate !== false,
      layout: 'tiled',
      angle: -30,
      opacity: 0.22,
      fontSize: 4.5,
      color: '#dc2626'
    };
    currentUrl = await applyWatermarkToDataUrl(currentUrl, wm);
  }

  return {
    dataUrl: currentUrl,
    width: a4W,
    height: a4H,
    redactedCount
  };
}
