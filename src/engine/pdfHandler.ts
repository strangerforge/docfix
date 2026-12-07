import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { DocumentPage, PdfExportQuality, PdfExportSettings } from '../types';
import { loadImage } from './filters';

// Point PDF.js to our locally hosted worker for 100% offline PWA functionality
pdfjsLib.GlobalWorkerOptions.workerSrc = `${window.location.origin}/vendor/pdfjs/pdf.worker.min.mjs`;

/**
 * Renders every page of a user-selected PDF file into memory-efficient high-DPI
 * data URLs so multi-page PDFs open smoothly on mobile without exhausting RAM.
 */
export async function loadPdfPages(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<DocumentPage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pages: DocumentPage[] = [];

  for (let i = 1; i <= totalPages; i++) {
    onProgress?.(i, totalPages);
    await new Promise((r) => setTimeout(r, 0));

    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxTargetEdge = totalPages > 12 ? 1750 : 2050;
    const targetScale = Math.min(
      2.2,
      Math.max(1.35, maxTargetEdge / Math.max(baseViewport.width, baseViewport.height))
    );
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport
    }).promise;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.93);
    page.cleanup();

    pages.push({
      index: i - 1,
      originalDataUrl: dataUrl,
      currentDataUrl: dataUrl,
      width: canvas.width,
      height: canvas.height,
      regions: []
    });
  }

  return pages;
}

async function renderPageBytesForPdf(
  dataUrl: string,
  maxLongEdge: number,
  jpegQuality: number
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const img = await loadImage(dataUrl);

  const curLong = Math.max(img.naturalWidth, img.naturalHeight);
  const scale = curLong > maxLongEdge ? maxLongEdge / curLong : 1;
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PDF sayfası hazırlanamadı.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('PDF görseli sıkıştırılamadı.'))),
      'image/jpeg',
      jpegQuality
    );
  });

  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: w,
    height: h
  };
}

/**
 * Safely maps non-WinAnsi characters (like Turkish ğ/ş/ı/İ) so invisible OCR
 * search text layers never crash pdf-lib's StandardFonts encoder offline.
 */
export function toWinAnsiSafe(text: string): string {
  return text
    .replace(/ğ/g, 'g')
    .replace(/Ğ/g, 'G')
    .replace(/ş/g, 's')
    .replace(/Ş/g, 'S')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/[^\x20-\xFF]/g, ' ');
}

async function buildPdfOnce(
  pages: DocumentPage[],
  maxLongEdge: number,
  jpegQuality: number,
  searchable: boolean
): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const searchFont = searchable
    ? await pdfDoc.embedFont(StandardFonts.Helvetica)
    : null;

  for (const page of pages) {
    const encoded = await renderPageBytesForPdf(
      page.currentDataUrl,
      maxLongEdge,
      jpegQuality
    );
    const embedded = await pdfDoc.embedJpg(encoded.bytes);

    const scale = Math.min(1, 595 / embedded.width);
    const pageW = embedded.width * scale;
    const pageH = embedded.height * scale;

    const pdfPage = pdfDoc.addPage([pageW, pageH]);
    pdfPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: pageW,
      height: pageH
    });

    if (searchFont && page.regions.length > 0) {
      const sx = pageW / Math.max(1, page.width);
      const sy = pageH / Math.max(1, page.height);
      for (const r of page.regions) {
        if (r.deleted || !r.text.trim()) continue;
        const safe = toWinAnsiSafe(r.text.trim());
        if (!safe.trim()) continue;
        const fontSize = Math.max(4, Math.min(48, r.bbox.height * sy * 0.85));
        const x = Math.max(0, r.bbox.x * sx);
        const y = Math.max(0, pageH - (r.bbox.y + r.bbox.height) * sy);
        try {
          pdfPage.drawText(safe, {
            x,
            y,
            size: fontSize,
            font: searchFont,
            opacity: 0
          });
        } catch {
          // skip unencodable glyph cleanly
        }
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  return new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

/**
 * Exports one or multiple edited DocumentPages into a clean, print-ready PDF Blob
 * supporting compact/high tiers, invisible searchable OCR text layer, and target
 * file-size compression (e.g. <2MB for e-Devlet / email limits).
 */
export async function exportPagesToPdfBlob(
  pages: DocumentPage[],
  options: PdfExportQuality | PdfExportSettings = 'compact'
): Promise<Blob> {
  const opts: PdfExportSettings =
    typeof options === 'string' ? { quality: options } : options;

  let maxLongEdge = opts.quality === 'compact' ? 1600 : 2800;
  let jpegQuality =
    opts.jpegQualityOverride ?? (opts.quality === 'compact' ? 0.8 : 0.95);
  const searchable = Boolean(opts.searchable);

  let blob = await buildPdfOnce(pages, maxLongEdge, jpegQuality, searchable);

  // Iteratively compress down to fit under target maxBytes (e.g. <2MB or <5MB)
  if (opts.maxBytes && blob.size > opts.maxBytes) {
    const steps: Array<[number, number]> = [
      [1400, 0.7],
      [1150, 0.58],
      [960, 0.46]
    ];
    for (const [edge, q] of steps) {
      if (blob.size <= opts.maxBytes) break;
      maxLongEdge = Math.min(maxLongEdge, edge);
      jpegQuality = Math.min(jpegQuality, q);
      blob = await buildPdfOnce(pages, maxLongEdge, jpegQuality, searchable);
    }
  }

  return blob;
}
