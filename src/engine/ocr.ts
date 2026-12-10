import { createWorker, OEM, Worker } from 'tesseract.js';
import { OcrLanguage, TextRegion } from '../types';
import { loadImage } from './filters';

export interface OcrProgress {
  status: string;
  progress: number; // 0 to 1
}

let cachedWorker: Worker | null = null;
let cachedLang: OcrLanguage | null = null;
let activeProgressCb: ((p: OcrProgress) => void) | undefined;
let ocrQueue: Promise<unknown> = Promise.resolve();

function mapStatusToTurkish(status: string): string {
  const s = status.toLowerCase();
  if (s.includes('loading tesseract core')) return 'OCR motoru hazırlanıyor...';
  if (s.includes('initializing tesseract')) return 'OCR başlatılıyor...';
  if (s.includes('loading language')) return 'Türkçe / İngilizce dil paketi yükleniyor...';
  if (s.includes('initializing api')) return 'Metin okuyucu hazırlanıyor...';
  if (s.includes('recognizing text')) return 'Fotoğraftaki metinler taranıyor...';
  return 'İşleniyor...';
}

async function getWorker(lang: OcrLanguage): Promise<Worker> {
  if (cachedWorker && cachedLang === lang) {
    return cachedWorker;
  }
  if (cachedWorker) {
    try {
      await cachedWorker.terminate();
    } catch {
      // ignore termination errors
    }
    cachedWorker = null;
    cachedLang = null;
  }

  const origin = window.location.origin;
  const worker = await createWorker(lang, OEM.LSTM_ONLY, {
    workerPath: `${origin}/vendor/tesseract/worker.min.js`,
    corePath: `${origin}/vendor/tesseract`,
    langPath: `${origin}/tessdata`,
    gzip: true,
    logger: (msg) => {
      if (activeProgressCb && typeof msg.progress === 'number') {
        activeProgressCb({
          status: mapStatusToTurkish(msg.status || ''),
          progress: msg.progress
        });
      }
    }
  });

  cachedWorker = worker;
  cachedLang = lang;
  return worker;
}

/**
 * Erases long, thin dark horizontal/vertical table borders in-place on an RGBA buffer
 * solely for OCR preprocessing. Solid black rectangular table grids cause Tesseract's
 * layout analyzer to classify entire tables as non-text graphics and skip cell text.
 * Returns true if a grid was detected and stripped.
 */
export function eraseDarkTableGridLines(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width < 80 || height < 80 || rgba.length < width * height * 4) {
    return false;
  }

  const dark = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const lum = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    if (lum < 145) dark[i] = 1;
  }

  const minHRun = Math.max(70, Math.round(width * 0.14));
  const minVRun = Math.max(55, Math.round(height * 0.06));
  const maxGap = 2;

  const hMask = new Uint8Array(width * height);
  let hLineRows = 0;

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width;
    let x = 0;
    let rowHit = false;
    while (x < width) {
      if (!dark[rowOff + x]) {
        x++;
        continue;
      }
      const start = x;
      let gap = 0;
      let end = x;
      while (x < width) {
        if (dark[rowOff + x]) {
          end = x;
          gap = 0;
        } else {
          gap++;
          if (gap > maxGap) break;
        }
        x++;
      }
      if (end - start + 1 >= minHRun) {
        rowHit = true;
        for (let k = start; k <= end; k++) {
          hMask[rowOff + k] = 1;
        }
      }
    }
    if (rowHit) hLineRows++;
  }

  const vMask = new Uint8Array(width * height);
  let vLineCols = 0;

  for (let x = 1; x < width - 1; x++) {
    let y = 0;
    let colHit = false;
    while (y < height) {
      if (!dark[y * width + x]) {
        y++;
        continue;
      }
      const start = y;
      let gap = 0;
      let end = y;
      while (y < height) {
        if (dark[y * width + x]) {
          end = y;
          gap = 0;
        } else {
          gap++;
          if (gap > maxGap) break;
        }
        y++;
      }
      if (end - start + 1 >= minVRun) {
        colHit = true;
        for (let k = start; k <= end; k++) {
          vMask[k * width + x] = 1;
        }
      }
    }
    if (colHit) vLineCols++;
  }

  // Only erase when both horizontal and vertical table borders are present
  if (hLineRows < 2 || vLineCols < 2) {
    return false;
  }

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x;
      const isH = hMask[idx] === 1;
      const isV = vMask[idx] === 1;
      if (!isH && !isV) continue;

      // Preserve genuine letter strokes crossing a border unless both borders intersect
      if (isH && !isV) {
        const aboveDark = y >= 4 && dark[(y - 4) * width + x] === 1;
        const belowDark = y + 4 < height && dark[(y + 4) * width + x] === 1;
        if (aboveDark && belowDark) continue;
      } else if (isV && !isH) {
        const leftDark = x >= 4 && dark[rowOff + x - 4] === 1;
        const rightDark = x + 4 < width && dark[rowOff + x + 4] === 1;
        if (leftDark && rightDark) continue;
      }

      const o = idx * 4;
      rgba[o] = 255;
      rgba[o + 1] = 255;
      rgba[o + 2] = 255;
      // Also soften 1px anti-aliased fringe along horizontal/vertical borders
      if (isH) {
        for (const dy of [-1, 1]) {
          const ni = (y + dy) * width + x;
          if (!dark[ni]) {
            const no = ni * 4;
            rgba[no] = 255;
            rgba[no + 1] = 255;
            rgba[no + 2] = 255;
          }
        }
      }
      if (isV) {
        for (const dx of [-1, 1]) {
          const ni = rowOff + x + dx;
          if (!dark[ni]) {
            const no = ni * 4;
            rgba[no] = 255;
            rgba[no + 1] = 255;
            rgba[no + 2] = 255;
          }
        }
      }
    }
  }

  return true;
}

async function prepareImageForOcr(imageDataUrl: string): Promise<string> {
  if (typeof document === 'undefined') return imageDataUrl;
  try {
    const img = await loadImage(imageDataUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w < 80 || h < 80) return imageDataUrl;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return imageDataUrl;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const modified = eraseDarkTableGridLines(imgData.data, w, h);
    if (!modified) return imageDataUrl;

    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return imageDataUrl;
  }
}

/**
 * Runs 100% on-device offline OCR (Turkish & English only) on a data URL
 * and returns clickable TextRegion boxes at either line or word granularity.
 * Serializes concurrent calls to prevent singleton worker race conditions.
 */
export function runLocalOcr(
  imageDataUrl: string,
  lang: OcrLanguage,
  granularity: 'line' | 'word' = 'line',
  onProgress?: (p: OcrProgress) => void
): Promise<TextRegion[]> {
  const job = ocrQueue.then(async () => {
    activeProgressCb = onProgress;
    const worker = await getWorker(lang);
    const ocrInputUrl = await prepareImageForOcr(imageDataUrl);

    const result = await worker.recognize(
      ocrInputUrl,
      {},
      { blocks: true, text: true }
    );

  const regions: TextRegion[] = [];
  const blocks = result.data.blocks ?? [];
  let seq = 0;

  const BORDER_ARTIFACT_RE = /^[|¦│┃║─━═┌┐└┘├┤┬┴┼]+$/;

  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        if (granularity === 'word') {
          for (const word of line.words ?? []) {
            const cleaned = (word.text || '').trim();
            if (!cleaned || word.confidence < 25 || BORDER_ARTIFACT_RE.test(cleaned)) continue;
            const b = word.bbox;
            const w = b.x1 - b.x0;
            const h = b.y1 - b.y0;
            if (w < 6 || h < 6) continue;
            regions.push({
              id: `ocr-w-${++seq}-${Date.now()}`,
              text: cleaned,
              bbox: { x: b.x0, y: b.y0, width: w, height: h },
              confidence: Math.round(word.confidence),
              source: 'ocr'
            });
          }
        } else {
          // Split a single OCR line into separate logical phrases when there is a large horizontal gap
          // (very common on forms / vehicle registration certificates with label + value columns!)
          // Strip standalone table-border artifacts ("|", "│") first so borders never bridge two columns.
          const words = (line.words ?? []).filter((w) => {
            const t = (w.text || '').trim();
            return t.length > 0 && w.confidence >= 22 && !BORDER_ARTIFACT_RE.test(t);
          });
          if (words.length === 0) continue;

          const groups: Array<typeof words> = [];
          let currentGroup: typeof words = [words[0]];

          for (let i = 1; i < words.length; i++) {
            const prev = words[i - 1];
            const curr = words[i];
            const avgH = Math.max(
              10,
              ((prev.bbox.y1 - prev.bbox.y0) + (curr.bbox.y1 - curr.bbox.y0)) / 2
            );
            const gap = curr.bbox.x0 - prev.bbox.x1;
            if (gap > avgH * 1.45) {
              groups.push(currentGroup);
              currentGroup = [curr];
            } else {
              currentGroup.push(curr);
            }
          }
          groups.push(currentGroup);

          for (const grp of groups) {
            const text = grp
              .map((w) => w.text.trim())
              .join(' ')
              .trim();
            if (!text) continue;
            const x0 = Math.min(...grp.map((w) => w.bbox.x0));
            const y0 = Math.min(...grp.map((w) => w.bbox.y0));
            const x1 = Math.max(...grp.map((w) => w.bbox.x1));
            const y1 = Math.max(...grp.map((w) => w.bbox.y1));
            const avgConf =
              grp.reduce((acc, w) => acc + w.confidence, 0) / grp.length;
            if (x1 - x0 < 6 || y1 - y0 < 6) continue;

            regions.push({
              id: `ocr-l-${++seq}-${Date.now()}`,
              text,
              bbox: {
                x: x0,
                y: y0,
                width: x1 - x0,
                height: y1 - y0
              },
              confidence: Math.round(avgConf),
              source: 'ocr'
            });
          }
        }
      }
    }
  }

    return regions;
  });
  ocrQueue = job.catch(() => {});
  return job;
}
