import { createWorker, OEM, Worker } from 'tesseract.js';
import { OcrLanguage, TextRegion } from '../types';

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

    const result = await worker.recognize(
      imageDataUrl,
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
