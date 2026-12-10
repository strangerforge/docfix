import { loadImage } from './filters';

export interface LocalEngineCapabilities {
  webgpu: boolean;
  webgl2: boolean;
  wasmSimd: boolean;
  hardwareConcurrency: number;
}

export interface LocalOnnxModelMeta {
  name: string;
  sizeBytes: number;
  savedAt: number;
}

const ONNX_META_KEY = 'docfix-local-onnx-meta-v1';

export function detectLocalEngineCapabilities(): LocalEngineCapabilities {
  const hasWebGpu =
    typeof navigator !== 'undefined' &&
    'gpu' in navigator &&
    Boolean((navigator as unknown as { gpu?: unknown }).gpu);

  let hasWebGl2 = false;
  try {
    const c = document.createElement('canvas');
    hasWebGl2 = Boolean(c.getContext('webgl2'));
  } catch {
    hasWebGl2 = false;
  }

  let hasWasmSimd = false;
  try {
    // Minimal valid WASM SIMD probe module
    hasWasmSimd = WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0,
        65, 0, 253, 15, 253, 98, 11
      ])
    );
  } catch {
    hasWasmSimd = false;
  }

  return {
    webgpu: hasWebGpu,
    webgl2: hasWebGl2,
    wasmSimd: hasWasmSimd,
    hardwareConcurrency:
      typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  };
}

export function getSavedLocalOnnxMeta(): LocalOnnxModelMeta | null {
  try {
    const raw = localStorage.getItem(ONNX_META_KEY);
    return raw ? (JSON.parse(raw) as LocalOnnxModelMeta) : null;
  } catch {
    return null;
  }
}

/**
 * Validates and registers a user-provided local `.onnx` file (protobuf header check)
 * with zero network transfer.
 */
export async function validateAndRegisterLocalOnnx(
  file: File
): Promise<LocalOnnxModelMeta> {
  if (!file.name.toLowerCase().endsWith('.onnx')) {
    throw new Error('Lütfen geçerli bir .onnx model dosyası seçin.');
  }
  if (file.size < 64 || file.size > 150 * 1024 * 1024) {
    throw new Error('ONNX dosya boyutu 64 B – 150 MB aralığında olmalıdır.');
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  // ONNX protobuf files start with field tag 0x08 (ir_version varint) or 0x12 (producer_name)
  if (head[0] !== 0x08 && head[0] !== 0x12 && head[0] !== 0x3a) {
    throw new Error('Dosya geçerli bir ONNX protobuf başlığı taşımıyor.');
  }
  const meta: LocalOnnxModelMeta = {
    name: file.name,
    sizeBytes: file.size,
    savedAt: Date.now()
  };
  try {
    localStorage.setItem(ONNX_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota
  }
  return meta;
}

export function clearSavedLocalOnnxMeta(): void {
  try {
    localStorage.removeItem(ONNX_META_KEY);
  } catch {
    // ignore
  }
}

/**
 * Local 2x edge-preserving super-resolution & text crispness enhancer.
 * Upscales low-resolution blurry document photos up to 2800px max edge and applies
 * multi-radius unsharp masking + edge-aware micro-contrast without any cloud calls.
 */
export async function superResolveDocumentDataUrl(
  dataUrl: string,
  strength: number = 0.75
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const maxEdge = 2800;
  const curMax = Math.max(srcW, srcH);
  const factor = curMax < 1400 ? Math.min(2, maxEdge / curMax) : Math.min(1.5, maxEdge / curMax);
  const w = Math.max(1, Math.round(srcW * factor));
  const h = Math.max(1, Math.round(srcH * factor));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas oluşturulamadı.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;

  const amount = Math.max(0.25, Math.min(1.4, strength * 1.15));
  const threshold = 6;

  // 3x3 Gaussian-weighted unsharp mask with thresholded edge sharpening (avoids amplifying paper noise)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = (row + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        const blur =
          (src[((y - 1) * w + (x - 1)) * 4 + c] +
            2 * src[((y - 1) * w + x) * 4 + c] +
            src[((y - 1) * w + (x + 1)) * 4 + c] +
            2 * src[(row + (x - 1)) * 4 + c] +
            4 * center +
            2 * src[(row + (x + 1)) * 4 + c] +
            src[((y + 1) * w + (x - 1)) * 4 + c] +
            2 * src[((y + 1) * w + x) * 4 + c] +
            src[((y + 1) * w + (x + 1)) * 4 + c]) /
          16;

        const diff = center - blur;
        if (Math.abs(diff) > threshold) {
          dst[idx + c] = Math.max(0, Math.min(255, Math.round(center + diff * amount)));
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: w,
    height: h
  };
}

/**
 * Edge-preserving local bilateral denoise to suppress camera sensor grain & JPEG
 * artifacts while keeping document letters sharp.
 */
export async function denoiseDocumentDataUrl(
  dataUrl: string
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas oluşturulamadı.');
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;

  const sigmaRange = 28;
  const invTwoSigma2 = 1 / (2 * sigmaRange * sigmaRange);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      const cr = src[idx];
      const cg = src[idx + 1];
      const cb = src[idx + 2];

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumW = 0;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nIdx = ((y + dy) * w + (x + dx)) * 4;
          const dr = src[nIdx] - cr;
          const dg = src[nIdx + 1] - cg;
          const db = src[nIdx + 2] - cb;
          const dist2 = (dr * dr + dg * dg + db * db) / 3;
          const spatial = dx === 0 && dy === 0 ? 1.5 : dx === 0 || dy === 0 ? 1.0 : 0.7;
          const weight = spatial * Math.exp(-dist2 * invTwoSigma2);
          sumR += src[nIdx] * weight;
          sumG += src[nIdx + 1] * weight;
          sumB += src[nIdx + 2] * weight;
          sumW += weight;
        }
      }

      dst[idx] = Math.round(sumR / sumW);
      dst[idx + 1] = Math.round(sumG / sumW);
      dst[idx + 2] = Math.round(sumB / sumW);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: w,
    height: h
  };
}
