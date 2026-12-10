import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { BoundingBox } from '../types';
import { loadImage } from './filters';

export interface DetectedCode {
  id: string;
  format: string;
  text: string;
  bbox: BoundingBox;
}

interface NativeBarcode {
  rawValue?: string;
  format?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface NativeBarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): {
    detect: (source: HTMLCanvasElement) => Promise<NativeBarcode[]>;
  };
}

/**
 * Scans QR codes and (when supported by Chromium/Edge) 1D barcodes 100% locally.
 */
export async function scanCodesInDataUrl(dataUrl: string): Promise<DetectedCode[]> {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(img, 0, 0, w, h);

  const results: DetectedCode[] = [];
  const seen = new Set<string>();

  // 1. Try native BarcodeDetector first if available (supports QR + EAN/Code128/PDF417)
  const BarcodeDetectorCtor = (
    window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
  ).BarcodeDetector;
  if (typeof BarcodeDetectorCtor === 'function') {
    try {
      const detector = new BarcodeDetectorCtor();
      const detected = await detector.detect(canvas);
      for (const item of detected) {
        const text = (item.rawValue || '').trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        const bb = item.boundingBox;
        results.push({
          id: `code-native-${results.length}`,
          format: (item.format || 'barcode').toUpperCase(),
          text,
          bbox: bb
            ? {
                x: Math.max(0, Math.round(bb.x)),
                y: Math.max(0, Math.round(bb.y)),
                width: Math.max(16, Math.round(bb.width)),
                height: Math.max(16, Math.round(bb.height))
              }
            : { x: 0, y: 0, width: Math.round(w * 0.25), height: Math.round(h * 0.25) }
        });
      }
    } catch {
      // Fall back to jsQR below
    }
  }

  // 2. Always run offline jsQR on full image (and if needed, downscaled) so all browsers work
  const tryJsQr = (targetCanvas: HTMLCanvasElement, scaleBack: number) => {
    const tCtx = targetCanvas.getContext('2d', { willReadFrequently: true });
    if (!tCtx) return;
    const imgData = tCtx.getImageData(0, 0, targetCanvas.width, targetCanvas.height);
    const qr = jsQR(imgData.data, imgData.width, imgData.height, {
      inversionAttempts: 'attemptBoth'
    });
    if (qr && qr.data && !seen.has(qr.data.trim())) {
      const text = qr.data.trim();
      seen.add(text);
      const pts = [
        qr.location.topLeftCorner,
        qr.location.topRightCorner,
        qr.location.bottomRightCorner,
        qr.location.bottomLeftCorner
      ];
      const minX = Math.min(...pts.map((p) => p.x)) * scaleBack;
      const minY = Math.min(...pts.map((p) => p.y)) * scaleBack;
      const maxX = Math.max(...pts.map((p) => p.x)) * scaleBack;
      const maxY = Math.max(...pts.map((p) => p.y)) * scaleBack;
      results.push({
        id: `code-jsqr-${results.length}`,
        format: 'QR_CODE',
        text,
        bbox: {
          x: Math.max(0, Math.round(minX - 6)),
          y: Math.max(0, Math.round(minY - 6)),
          width: Math.max(20, Math.round(maxX - minX + 12)),
          height: Math.max(20, Math.round(maxY - minY + 12))
        }
      });
    }
  };

  tryJsQr(canvas, 1);

  if (results.length === 0 && Math.max(w, h) > 1200) {
    const scale = 1000 / Math.max(w, h);
    const small = document.createElement('canvas');
    small.width = Math.round(w * scale);
    small.height = Math.round(h * scale);
    small.getContext('2d')?.drawImage(canvas, 0, 0, small.width, small.height);
    tryJsQr(small, 1 / scale);
  }

  return results;
}

/**
 * Generates a crisp offline PNG QR code data URL.
 */
export async function generateQrDataUrl(
  content: string,
  fgColor: string = '#111827',
  bgColor: string = '#ffffff'
): Promise<{ dataUrl: string; width: number; height: number }> {
  const clean = content.trim();
  if (!clean) throw new Error('QR içeriği boş olamaz.');
  const dataUrl = await QRCode.toDataURL(clean, {
    width: 360,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: fgColor,
      light: bgColor
    }
  });
  return { dataUrl, width: 360, height: 360 };
}
