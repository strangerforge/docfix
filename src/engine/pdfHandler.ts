import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { DocumentPage, PdfExportQuality, PdfExportSettings } from '../types';
import { loadImage } from './filters';
import { flattenPageDataUrl } from './layers';

// Point PDF.js to our locally hosted worker for 100% offline PWA functionality
pdfjsLib.GlobalWorkerOptions.workerSrc = `${window.location.origin}/vendor/pdfjs/pdf.worker.min.mjs`;

export class PdfPasswordRequiredError extends Error {
  readonly reason: 'needed' | 'incorrect';
  constructor(reason: 'needed' | 'incorrect') {
    super(
      reason === 'incorrect'
        ? 'PDF şifresi hatalı.'
        : 'Bu PDF dosyası şifre ile korunuyor.'
    );
    this.name = 'PdfPasswordRequiredError';
    this.reason = reason;
  }
}

/**
 * Parses a human page range string such as "1-3, 5, 7-8" into sorted, unique 0-based indices.
 */
export function parsePageRange(input: string, maxPages: number): number[] {
  const result = new Set<number>();
  const parts = input.split(/[,;]+/);
  for (const raw of parts) {
    const token = raw.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(maxPages, Number(rangeMatch[1])));
      const b = Math.max(1, Math.min(maxPages, Number(rangeMatch[2])));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let i = lo; i <= hi; i++) result.add(i - 1);
    } else if (/^\d+$/.test(token)) {
      const n = Number(token);
      if (n >= 1 && n <= maxPages) result.add(n - 1);
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

/**
 * Renders every page of a user-selected PDF file into memory-efficient high-DPI
 * data URLs, supporting password-protected PDFs 100% locally.
 */
export async function loadPdfPages(
  file: File,
  onProgress?: (current: number, total: number) => void,
  password?: string
): Promise<DocumentPage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: arrayBuffer,
    password: password || undefined
  });

  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    pdf = await loadingTask.promise;
  } catch (err: unknown) {
    const anyErr = err as { name?: string; code?: number };
    if (anyErr?.name === 'PasswordException') {
      const reason = anyErr.code === 2 ? 'incorrect' : 'needed';
      throw new PdfPasswordRequiredError(reason);
    }
    throw err;
  }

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
      regions: [],
      layers: []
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
 * search text layers and PDF footers never crash pdf-lib's StandardFonts encoder offline.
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
  opts: PdfExportSettings
): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  // Strip identifying PDF metadata for privacy
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator('DocFix');
  pdfDoc.setProducer('DocFix');

  const needsFont =
    Boolean(opts.searchable) ||
    Boolean(opts.footerPageNumbers) ||
    Boolean(opts.footerDate);
  const stdFont = needsFont ? await pdfDoc.embedFont(StandardFonts.Helvetica) : null;

  const dateText = opts.footerDate
    ? new Intl.DateTimeFormat('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      }).format(new Date())
    : '';

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const flattenedUrl = await flattenPageDataUrl(page);
    const encoded = await renderPageBytesForPdf(
      flattenedUrl,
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

    if (opts.searchable && stdFont && page.regions.length > 0) {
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
            font: stdFont,
            opacity: 0
          });
        } catch {
          // skip unencodable glyph cleanly
        }
      }
    }

    if ((opts.footerPageNumbers || opts.footerDate) && stdFont) {
      const parts: string[] = [];
      if (opts.footerDate && dateText) parts.push(dateText);
      if (opts.footerPageNumbers) parts.push(`${pIdx + 1} / ${pages.length}`);
      const footerStr = toWinAnsiSafe(parts.join('  •  '));
      if (footerStr) {
        const fSize = 9;
        const textWidth = stdFont.widthOfTextAtSize(footerStr, fSize);
        const x =
          opts.footerPosition === 'bottom-right'
            ? Math.max(12, pageW - textWidth - 18)
            : Math.max(12, (pageW - textWidth) / 2);
        const y = 10;
        // Soft subtle translucent white pill behind footer text so it stays readable
        pdfPage.drawRectangle({
          x: x - 6,
          y: y - 3,
          width: textWidth + 12,
          height: fSize + 6,
          color: rgb(1, 1, 1),
          opacity: 0.78
        });
        pdfPage.drawText(footerStr, {
          x,
          y,
          size: fSize,
          font: stdFont,
          color: rgb(0.22, 0.25, 0.32),
          opacity: 0.92
        });
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  return new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

/**
 * Exports one or multiple edited DocumentPages into a clean, print-ready PDF Blob
 * supporting compact/high tiers, invisible searchable OCR text layer, target
 * file-size compression, editable layers flattening, metadata stripping, and footers.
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

  let blob = await buildPdfOnce(pages, maxLongEdge, jpegQuality, opts);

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
      blob = await buildPdfOnce(pages, maxLongEdge, jpegQuality, opts);
    }
  }

  return blob;
}
