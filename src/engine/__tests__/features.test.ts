// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  applyPiiRedactionToRegions,
  detectPiiInPages,
  isValidIban,
  isValidLuhn,
  isValidTcKimlik,
  isValidTrIban
} from '../piiDetector';
import { extractNativePdfTextRegions, parsePageRange } from '../pdfHandler';
import { eraseDarkTableGridLines } from '../ocr';
import {
  buildTakePhotoOptions,
  cleanBorderRimBuffer,
  composeHomography3x3,
  computeLocalInkEnvelope,
  computeSafePhotoSettings,
  pickMaxStreamResolution,
  despeckleIsolatedDustBuffer,
  evalDewarpAxis,
  fitDewarpAxisFromCurves,
  healStrokePinholesBuffer,
  mapLocalInkTone,
  morphCloseChannel
} from '../autoScan';
import {
  detectTableGridFromImageData,
  extractTableFromPage,
  pagesToMarkdown,
  tableToCsv,
  tableToTsv
} from '../tableExtractor';
import { buildXlsxBytes, colIndexToLetter } from '../xlsxExport';
import {
  buildDocxBytes,
  countWordCharacters,
  extractWordPage,
  wordPagesToHtml
} from '../wordExport';
import { DEFAULT_WATERMARK, formatWatermarkLabel } from '../watermark';
import { TRANSLATIONS } from '../../i18n/translations';
import { generateQrDataUrl } from '../qrTools';
import { DocumentPage } from '../../types';

describe('DocFix v2 feature engines', () => {
  it('validates T.C. Kimlik No, Turkish IBAN, and Luhn payment card checksums', () => {
    expect(isValidTcKimlik('10000000146')).toBe(true);
    expect(isValidTcKimlik('10000000147')).toBe(false);
    expect(isValidTcKimlik('01234567890')).toBe(false);

    expect(isValidTrIban('TR33 0006 1005 1978 6457 8413 26')).toBe(true);
    expect(isValidTrIban('TR33 0006 1005 1978 6457 8413 99')).toBe(false);

    expect(isValidLuhn('4532 0151 1283 0366')).toBe(true);
    expect(isValidLuhn('4532 0151 1283 0367')).toBe(false);
  });

  it('detects sensitive PII matches across pages with sub-bounding boxes', () => {
    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 1000,
      height: 1400,
      regions: [
        {
          id: 'r1',
          text: 'TC: 10000000146 Tel: 0532 123 45 67',
          bbox: { x: 100, y: 100, width: 600, height: 30 },
          confidence: 95,
          source: 'ocr'
        },
        {
          id: 'r2',
          text: 'IBAN: TR33 0006 1005 1978 6457 8413 26',
          bbox: { x: 100, y: 160, width: 650, height: 30 },
          confidence: 95,
          source: 'ocr'
        },
        {
          id: 'r3',
          text: 'E-posta: test@example.com Plaka: 34 ABC 123',
          bbox: { x: 100, y: 220, width: 650, height: 30 },
          confidence: 95,
          source: 'ocr'
        }
      ]
    };

    const found = detectPiiInPages([page]);
    const cats = new Set(found.map((m) => m.category));
    expect(cats.has('tckn')).toBe(true);
    expect(cats.has('phone')).toBe(true);
    expect(cats.has('iban')).toBe(true);
    expect(cats.has('email')).toBe(true);
    expect(cats.has('plate')).toBe(true);
  });

  it('parses PDF split page ranges cleanly', () => {
    expect(parsePageRange('1-3, 5, 8-7', 10)).toEqual([0, 1, 2, 4, 6, 7]);
    expect(parsePageRange('1, 99, 0, 2-2', 5)).toEqual([0, 1]);
    expect(parsePageRange('', 5)).toEqual([]);
  });

  it('extracts structured rows/columns into TSV, CSV, and Markdown', () => {
    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 1000,
      height: 1000,
      regions: [
        { id: '1', text: 'Ürün', bbox: { x: 50, y: 100, width: 120, height: 24 }, confidence: 99, source: 'ocr' },
        { id: '2', text: 'Tutar', bbox: { x: 420, y: 102, width: 100, height: 24 }, confidence: 99, source: 'ocr' },
        { id: '3', text: 'Kalem', bbox: { x: 52, y: 150, width: 120, height: 24 }, confidence: 99, source: 'ocr' },
        { id: '4', text: '120,00 TL', bbox: { x: 418, y: 148, width: 130, height: 24 }, confidence: 99, source: 'ocr' }
      ]
    };

    const table = extractTableFromPage(page);
    expect(table.columnCount).toBe(2);
    expect(table.rows).toEqual([
      ['Ürün', 'Tutar'],
      ['Kalem', '120,00 TL']
    ]);
    expect(tableToTsv(table)).toBe('Ürün\tTutar\nKalem\t120,00 TL');
    expect(tableToCsv(table)).toContain('"120,00 TL"');
    expect(pagesToMarkdown([page], 'fatura.pdf')).toContain('# fatura');
  });

  it('reconstructs multi-line word-granularity tables cleanly without false columns or border artifacts', () => {
    // Exact word-level OCR coordinates from a 913x415 3-column table with wrapped rows and a misread "|" border
    const words: Array<[string, number, number, number, number]> = [
      ['Adım', 19, 18, 60, 31],
      ['İşlem', 318, 15, 360, 35],
      ['Kim', 617, 18, 646, 31],
      ['yapar', 652, 21, 695, 35],
      ['1', 20, 64, 26, 77],
      ["NetGSM'e", 318, 64, 396, 77],
      ['abone', 402, 64, 450, 77],
      ['olmak', 455, 64, 503, 77],
      ['(Abonelik)', 509, 63, 588, 81],
      ['|', 602, 59, 611, 85],
      ['Şube', 616, 64, 655, 81],
      ['2', 20, 112, 29, 125],
      ['Gönderici', 318, 112, 392, 125],
      ['Adı', 398, 112, 423, 125],
      ['(SMS', 429, 111, 471, 129],
      ['Başlığı)', 477, 111, 535, 129],
      ['ve', 540, 115, 558, 125],
      ['Şube', 616, 112, 655, 129],
      ['SMS', 318, 141, 354, 154],
      ['paketi', 360, 141, 406, 158],
      ['almak', 412, 141, 460, 154],
      ['3', 20, 188, 29, 201],
      ['API', 317, 188, 344, 201],
      ['kullanıcısı', 351, 188, 427, 201],
      ['oluşturmak', 434, 188, 523, 205],
      ['ve', 528, 191, 545, 201],
      ['API', 550, 188, 577, 201],
      ['Şube', 616, 188, 655, 205],
      ['şifresi', 318, 217, 365, 235],
      ['almak', 371, 218, 419, 231],
      ['4', 19, 265, 29, 278],
      ['API', 317, 265, 344, 278],
      ['bilgilerini', 351, 265, 420, 282],
      ['sistemimize', 426, 265, 522, 278],
      ['Şube', 616, 265, 655, 282],
      ['(gerekirse', 661, 264, 739, 282],
      ['bizim', 744, 265, 786, 278],
      ['kaydetmek', 318, 290, 404, 316],
      ['desteğimizle)', 616, 294, 722, 312],
      ['5', 20, 341, 29, 354],
      ['Ödeme', 318, 338, 374, 354],
      ['sırasında', 380, 341, 450, 354],
      ['fişi', 456, 340, 479, 358],
      ['müşteriye', 485, 341, 562, 358],
      ['Şube', 616, 341, 655, 358],
      ['operatörü', 661, 341, 736, 358],
      ['göndermek', 318, 371, 407, 388]
    ];

    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 913,
      height: 415,
      regions: words.map(([text, x0, y0, x1, y1], idx) => ({
        id: `w-${idx}`,
        text,
        bbox: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        confidence: 95,
        source: 'ocr'
      }))
    };

    const table = extractTableFromPage(page);
    expect(table.columnCount).toBe(3);
    expect(table.rows).toEqual([
      ['Adım', 'İşlem', 'Kim yapar'],
      ['1', "NetGSM'e abone olmak (Abonelik)", 'Şube'],
      ['2', 'Gönderici Adı (SMS Başlığı) ve SMS paketi almak', 'Şube'],
      ['3', 'API kullanıcısı oluşturmak ve API şifresi almak', 'Şube'],
      ['4', 'API bilgilerini sistemimize kaydetmek', 'Şube (gerekirse bizim desteğimizle)'],
      ['5', 'Ödeme sırasında fişi müşteriye göndermek', 'Şube operatörü']
    ]);
  });

  it('detects horizontal and vertical grid lines from RGBA pixel buffers and splits bridged cells', () => {
    const width = 300;
    const height = 160;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255); // white background

    const setPx = (x: number, y: number, r: number, g: number, b: number) => {
      const i = (y * width + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    };

    // Draw horizontal borders at y=10, 50, 105, 150
    for (const y of [10, 50, 105, 150]) {
      for (let x = 10; x <= 290; x++) setPx(x, y, 160, 160, 160);
    }
    // Draw vertical borders at x=10, 120, 290
    for (const x of [10, 120, 290]) {
      for (let y = 10; y <= 150; y++) setPx(x, y, 160, 160, 160);
    }

    const grid = detectTableGridFromImageData(rgba, width, height);
    expect(grid.horizontalLines.length).toBeGreaterThanOrEqual(4);
    expect(grid.verticalLines.some((x) => Math.abs(x - 120) <= 2)).toBe(true);

    // Even if OCR merged two columns across x=120 or wrapped text in col 0, grid separates and groups properly
    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width,
      height,
      regions: [
        { id: 'h1', text: 'Alan', bbox: { x: 20, y: 22, width: 45, height: 14 }, confidence: 95, source: 'ocr' },
        { id: 'h2', text: 'Değer', bbox: { x: 132, y: 22, width: 50, height: 14 }, confidence: 95, source: 'ocr' },
        { id: 'r1a', text: 'Uzun Başlık', bbox: { x: 20, y: 60, width: 80, height: 14 }, confidence: 95, source: 'ocr' },
        { id: 'r1b', text: 'Devamı', bbox: { x: 20, y: 80, width: 55, height: 14 }, confidence: 95, source: 'ocr' },
        { id: 'r1v', text: '100 TL', bbox: { x: 132, y: 60, width: 50, height: 14 }, confidence: 95, source: 'ocr' },
        { id: 'r2', text: 'Toplam 250 TL', bbox: { x: 20, y: 120, width: 170, height: 14 }, confidence: 95, source: 'ocr' }
      ]
    };

    const table = extractTableFromPage(page, grid);
    expect(table.columnCount).toBe(2);
    expect(table.rows).toEqual([
      ['Alan', 'Değer'],
      ['Uzun Başlık Devamı', '100 TL'],
      ['Toplam', '250 TL']
    ]);
  });

  it('keeps right-aligned columns aligned and escapes double quotes in TSV for Excel', () => {
    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 600,
      height: 300,
      regions: [
        { id: '1', text: 'Ürün', bbox: { x: 20, y: 20, width: 60, height: 16 }, confidence: 98, source: 'ocr' },
        { id: '2', text: 'Fiyat', bbox: { x: 500, y: 20, width: 50, height: 16 }, confidence: 98, source: 'ocr' },
        { id: '3', text: 'A4 "Klasör"', bbox: { x: 20, y: 60, width: 120, height: 16 }, confidence: 98, source: 'ocr' },
        { id: '4', text: '45,00', bbox: { x: 500, y: 60, width: 50, height: 16 }, confidence: 98, source: 'ocr' },
        { id: '5', text: 'Yazıcı', bbox: { x: 20, y: 100, width: 70, height: 16 }, confidence: 98, source: 'ocr' },
        { id: '6', text: '12.450,00', bbox: { x: 460, y: 100, width: 90, height: 16 }, confidence: 98, source: 'ocr' }
      ]
    };

    const table = extractTableFromPage(page);
    expect(table.columnCount).toBe(2);
    expect(table.rows).toEqual([
      ['Ürün', 'Fiyat'],
      ['A4 "Klasör"', '45,00'],
      ['Yazıcı', '12.450,00']
    ]);
    expect(tableToTsv(table)).toBe('Ürün\tFiyat\n"A4 ""Klasör"""\t45,00\nYazıcı\t12.450,00');
  });

  it('formats watermark labels and keeps TR/EN translation keys in sync', () => {
    const withDate = formatWatermarkLabel({ ...DEFAULT_WATERMARK, text: 'GİZLİ', includeDate: true });
    expect(withDate).toContain('GİZLİ — ');
    const noDate = formatWatermarkLabel({ ...DEFAULT_WATERMARK, text: 'TASLAK', includeDate: false });
    expect(noDate).toBe('TASLAK');

    const trKeys = Object.keys(TRANSLATIONS.tr).sort();
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    expect(enKeys).toEqual(trKeys);
  });

  it('generates offline QR code PNG data URLs', async () => {
    const qr = await generateQrDataUrl('https://belgemetin.vercel.app');
    expect(qr.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(qr.width).toBe(360);
  });

  it('separates tables-only vs all contents for Excel and builds structured Word layouts with headings, tables & totals', () => {
    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 800,
      height: 600,
      regions: [
        { id: 'title', text: 'ZEKİ TİTİZ MASRAFLAR-10.12.2026', bbox: { x: 200, y: 40, width: 400, height: 26 }, confidence: 98, source: 'ocr' },
        { id: 'h1', text: 'TARIH', bbox: { x: 80, y: 110, width: 70, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'h2', text: 'ACIKLAMA', bbox: { x: 240, y: 110, width: 120, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'h3', text: 'TUTAR', bbox: { x: 600, y: 110, width: 80, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'r1a', text: '5.12.2026', bbox: { x: 80, y: 150, width: 90, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'r1b', text: 'ÇINAR ECZANESİ İLAÇ', bbox: { x: 240, y: 150, width: 220, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'r1c', text: '₺1.399,00', bbox: { x: 600, y: 150, width: 95, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'r2a', text: '5.12.2026', bbox: { x: 80, y: 190, width: 90, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'r2b', text: 'SKODA OTO YIKAMA', bbox: { x: 240, y: 190, width: 200, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'r2c', text: '₺700,00', bbox: { x: 600, y: 190, width: 85, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'tot', text: 'TOPLAM ₺2.099,00', bbox: { x: 560, y: 260, width: 160, height: 18 }, confidence: 98, source: 'ocr' }
      ]
    };

    const tablesOnly = extractTableFromPage(page, undefined, 'tables-only');
    expect(tablesOnly.rows).toEqual([
      ['TARIH', 'ACIKLAMA', 'TUTAR'],
      ['5.12.2026', 'ÇINAR ECZANESİ İLAÇ', '₺1.399,00'],
      ['5.12.2026', 'SKODA OTO YIKAMA', '₺700,00']
    ]);

    const allContents = extractTableFromPage(page, undefined, 'all');
    expect(allContents.rows.length).toBe(5);

    const wordDoc = extractWordPage(page, undefined, true);
    expect(wordDoc.blocks.length).toBe(3);
    expect(wordDoc.blocks[0]).toMatchObject({
      kind: 'heading',
      align: 'center',
      text: 'ZEKİ TİTİZ MASRAFLAR-10.12.2026'
    });
    expect(wordDoc.blocks[1]).toMatchObject({
      kind: 'table',
      rows: [
        ['TARIH', 'ACIKLAMA', 'TUTAR'],
        ['5.12.2026', 'ÇINAR ECZANESİ İLAÇ', '₺1.399,00'],
        ['5.12.2026', 'SKODA OTO YIKAMA', '₺700,00']
      ]
    });
    expect(wordDoc.blocks[2]).toMatchObject({
      kind: 'paragraph',
      align: 'right',
      text: 'TOPLAM ₺2.099,00'
    });
    expect(countWordCharacters([wordDoc])).toBeGreaterThan(80);
    expect(wordPagesToHtml([wordDoc])).toContain('<table');

    const plainWord = extractWordPage(page, undefined, false);
    expect(plainWord.blocks.some((b) => b.kind === 'table')).toBe(false);
  });

  it('builds valid offline .xlsx and .docx OOXML ZIP archives with multi-page PDF support', () => {
    expect(colIndexToLetter(0)).toBe('A');
    expect(colIndexToLetter(25)).toBe('Z');
    expect(colIndexToLetter(26)).toBe('AA');

    const xlsxBytes = buildXlsxBytes([
      {
        name: 'Sayfa 1',
        rows: [
          ['Adım', 'İşlem & Detay', 'Kim yapar'],
          ['1', 'NetGSM <Abone>', 'Şube']
        ]
      },
      {
        name: 'Sayfa 2',
        rows: [['Özet', '₺4.496,45']]
      }
    ]);
    // Verify PKZIP local file header (PK\x03\x04) & EOCD (PK\x05\x06)
    expect(xlsxBytes[0]).toBe(0x50);
    expect(xlsxBytes[1]).toBe(0x4b);
    expect(xlsxBytes[2]).toBe(0x03);
    expect(xlsxBytes[3]).toBe(0x04);
    const xlsxText = new TextDecoder().decode(xlsxBytes);
    expect(xlsxText).toContain('xl/worksheets/sheet1.xml');
    expect(xlsxText).toContain('xl/worksheets/sheet2.xml');
    expect(xlsxText).toContain('İşlem &amp; Detay');
    expect(xlsxText).toContain('NetGSM &lt;Abone&gt;');

    const docxBytes = buildDocxBytes([
      {
        pageIndex: 0,
        blocks: [
          { id: 'h1', kind: 'heading', text: 'ZEKİ TİTİZ MASRAFLAR', align: 'center' },
          {
            id: 't1',
            kind: 'table',
            rows: [
              ['TARIH', 'TUTAR'],
              ['5.12.2026', '₺1.399,00']
            ]
          }
        ]
      },
      {
        pageIndex: 1,
        blocks: [{ id: 'p2', kind: 'paragraph', text: 'İkinci sayfa <not>', align: 'left' }]
      }
    ]);
    expect(docxBytes[0]).toBe(0x50);
    expect(docxBytes[1]).toBe(0x4b);
    const docxText = new TextDecoder().decode(docxBytes);
    expect(docxText).toContain('word/document.xml');
    expect(docxText).toContain('<w:tbl>');
    expect(docxText).toContain('<w:br w:type="page"/>');
    expect(docxText).toContain('ZEKİ TİTİZ MASRAFLAR');
    expect(docxText).toContain('İkinci sayfa &lt;not&gt;');
  });

  it('extracts native PDF text layers accurately, erases dark OCR grid borders, and detects compact A4 & 1-col tables', () => {
    // 1. Native PDF text layer extraction (simulating pdfjs viewport transform [2, 0, 0, -2, 0, 1684])
    const vpTransform = [2, 0, 0, -2, 0, 1684];
    const regions = extractNativePdfTextRegions(
      [
        { str: 'Alıcı Adı', transform: [11, 0, 0, 11, 53, 776], width: 45, height: 11 },
        { str: 'Soyadı', transform: [11, 0, 0, 11, 100, 776], width: 35, height: 11 },
        { str: 'IBAN', transform: [11, 0, 0, 11, 271, 776], width: 24, height: 11 },
        { str: 'Tutar', transform: [11, 0, 0, 11, 443, 776], width: 26, height: 11 },
        { str: 'ÖRNEK A.Ş.', transform: [11, 0, 0, 11, 53, 761], width: 62, height: 11 },
        { str: 'TR00 0000 0000 0000 0000 0000 00', transform: [11, 0, 0, 11, 271, 761], width: 160, height: 11 },
        { str: '₺1.250,00', transform: [11, 0, 0, 11, 443, 761], width: 48, height: 11 }
      ],
      vpTransform,
      2,
      0
    );
    expect(regions.map((r) => r.text)).toEqual([
      'Alıcı Adı Soyadı',
      'IBAN',
      'Tutar',
      'ÖRNEK A.Ş.',
      'TR00 0000 0000 0000 0000 0000 00',
      '₺1.250,00'
    ]);

    // 2. Compact 1-col bordered table at top of a tall A4 page with distant footer
    const width = 400;
    const height = 700;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);
    const drawPx = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      rgba[i] = 0;
      rgba[i + 1] = 0;
      rgba[i + 2] = 0;
      rgba[i + 3] = 255;
    };
    // 3 horizontal borders (y=40, 70, 100) and 2 vertical borders (x=30, 300)
    for (const y of [40, 70, 100]) {
      for (let x = 30; x <= 300; x++) drawPx(x, y);
    }
    for (const x of [30, 300]) {
      for (let y = 40; y <= 100; y++) drawPx(x, y);
    }
    // Small dark glyph inside cell (x=60..66, y=50..62)
    for (let y = 50; y <= 62; y++) {
      for (let x = 60; x <= 64; x++) drawPx(x, y);
    }

    const a4Grid = detectTableGridFromImageData(rgba, width, height, {
      left: 35,
      top: 45,
      right: 380,
      bottom: 680 // distant footer!
    });
    expect(a4Grid.horizontalLines.length).toBeGreaterThanOrEqual(3);
    expect(a4Grid.verticalLines.length).toBeGreaterThanOrEqual(2);

    const oneColPage: DocumentPage = {
      index: 1,
      originalDataUrl: '',
      currentDataUrl: '',
      width,
      height,
      regions: [
        { id: 'c1', text: 'Açıklama', bbox: { x: 40, y: 48, width: 70, height: 14 }, confidence: 100, source: 'ocr' },
        { id: 'c2', text: 'FATURA ÖDEMESİ', bbox: { x: 40, y: 78, width: 130, height: 14 }, confidence: 100, source: 'ocr' },
        { id: 'ft', text: 'Hizmete Özel', bbox: { x: 290, y: 650, width: 90, height: 14 }, confidence: 100, source: 'ocr' }
      ]
    };

    const excelOneCol = extractTableFromPage(oneColPage, a4Grid, 'tables-only');
    expect(excelOneCol.rows).toEqual([['Açıklama'], ['FATURA ÖDEMESİ']]);

    const wordOneCol = extractWordPage(oneColPage, a4Grid, true);
    expect(wordOneCol.blocks[0]).toMatchObject({
      kind: 'table',
      rows: [['Açıklama'], ['FATURA ÖDEMESİ']]
    });
    expect(wordOneCol.blocks[1]).toMatchObject({
      kind: 'paragraph',
      align: 'right',
      text: 'Hizmete Özel'
    });

    // 3. OCR dark grid erasure removes long borders while keeping interior text stroke dark
    const copy = new Uint8ClampedArray(rgba);
    expect(eraseDarkTableGridLines(copy, width, height)).toBe(true);
    expect(copy[(40 * width + 150) * 4]).toBe(255); // horizontal border erased
    expect(copy[(70 * width + 30) * 4]).toBe(255); // vertical border erased
    expect(copy[(56 * width + 62) * 4]).toBe(0); // interior text preserved
  });

  it('detects multi-region word-split IBAN tables without false positives and redacts cleanly', () => {
    // Reproduces word-level OCR / PDF boxes where every 4-digit IBAN group is a separate TextRegion
    // adjacent to a Tutar column (synthetic test IBANs only).
    const makeIbanRow = (
      rowIdx: number,
      y: number,
      parts: string[],
      amount: string
    ) => {
      let x = 20;
      const regs = parts.map((text, i) => {
        const w = text.length === 2 ? 22 : 42;
        const reg = {
          id: `r${rowIdx}-p${i}`,
          text,
          bbox: { x, y, width: w, height: 15 },
          confidence: 96,
          source: 'ocr' as const
        };
        x += w + 5;
        return reg;
      });
      regs.push({
        id: `r${rowIdx}-amt`,
        text: amount,
        bbox: { x: 400, y, width: 95, height: 15 },
        confidence: 98,
        source: 'ocr' as const
      });
      return regs;
    };

    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 600,
      height: 300,
      regions: [
        { id: 'hdr1', text: 'IBAN', bbox: { x: 20, y: 15, width: 44, height: 15 }, confidence: 99, source: 'ocr' },
        { id: 'hdr2', text: 'Tutar', bbox: { x: 400, y: 15, width: 46, height: 15 }, confidence: 99, source: 'ocr' },
        // Duplicate valid IBAN across rows 1 & 2, plus another valid IBAN on row 3
        ...makeIbanRow(1, 45, ['TR33', '0006', '1005', '1978', '6457', '8413', '26'], '₺22.860,14'),
        ...makeIbanRow(2, 72, ['TR33', '0006', '1005', '1978', '6457', '8413', '26'], '21624,83'),
        ...makeIbanRow(3, 99, ['TR32', '0010', '0099', '9990', '1234', '5678', '90'], '481181')
      ]
    };

    const matches = detectPiiInPages([page]);
    expect(matches).toHaveLength(3);
    expect(matches.every((m) => m.category === 'iban')).toBe(true);
    expect(matches[0].matchedText).toBe('TR33 0006 1005 1978 6457 8413 26');
    expect(matches[0].verified).toBe(true);
    expect(matches[0].regionIds).toHaveLength(7);
    // Union bbox must span from first chunk (x=20) to last chunk without reaching the Tutar column (x=400)
    expect(matches[0].bbox.x).toBe(20);
    expect(matches[0].bbox.x + matches[0].bbox.width).toBeLessThan(360);

    // Redacting all 3 IBANs marks all 21 IBAN word regions deleted, keeps Tutar intact, and leaves 0 remaining PII
    const updatedRegions = applyPiiRedactionToRegions(page.regions, matches);
    expect(updatedRegions.find((r) => r.id === 'r1-p0')?.deleted).toBe(true);
    expect(updatedRegions.find((r) => r.id === 'r1-p6')?.deleted).toBe(true);
    expect(updatedRegions.find((r) => r.id === 'r1-amt')?.deleted).toBeFalsy();
    expect(detectPiiInPages([{ ...page, regions: updatedRegions }])).toHaveLength(0);
  });

  it('detects all PII categories across word-split boxes, formatting variants, OCR confusions, and partial redaction', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE89 3704 0044 0532 0130 99')).toBe(false);

    const wordRow = (prefix: string, y: number, tokens: string[], gap = 6) => {
      let x = 20;
      return tokens.map((text, idx) => {
        const w = Math.max(12, text.length * 9);
        const reg = {
          id: `${prefix}-${idx}`,
          text,
          bbox: { x, y, width: w, height: 16 },
          confidence: 95,
          source: 'ocr' as const
        };
        x += w + gap;
        return reg;
      });
    };

    const page: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 900,
      height: 700,
      regions: [
        // 1. Spaced T.C. Kimlik No split across 4 word boxes
        ...wordRow('tckn-spaced', 20, ['100', '000', '001', '46']),
        // 2. 11 individual form boxes for T.C. Kimlik No
        ...wordRow('tckn-boxes', 50, ['1', '0', '0', '0', '0', '0', '0', '0', '1', '4', '6']),
        // 3. Labeled T.C. Kimlik No with 1-digit OCR typo (label in left column, value in right column)
        { id: 'tckn-lbl', text: 'T.C. Kimlik No:', bbox: { x: 20, y: 80, width: 120, height: 16 }, confidence: 98, source: 'ocr' },
        { id: 'tckn-typo', text: '10000000147', bbox: { x: 240, y: 80, width: 110, height: 16 }, confidence: 90, source: 'ocr' },
        // 4. OCR O/l/B/G confusion and dot separator in Turkish IBAN (Mod-97 verified after normalization)
        { id: 'iban-ocr', text: 'TR33.OOO6 l005 1978 6457 8413 26', bbox: { x: 20, y: 110, width: 320, height: 16 }, confidence: 88, source: 'ocr' },
        // 5. International EU IBAN (hyphenated)
        { id: 'iban-de', text: 'DE89-3704-0044-0532-0130-00', bbox: { x: 20, y: 140, width: 260, height: 16 }, confidence: 96, source: 'ocr' },
        // 6. Word-split Turkish mobile phone (+90) and no-zero phone
        ...wordRow('phone-intl', 170, ['+90', '(532)', '123', '45', '67']),
        ...wordRow('phone-nozero', 200, ['532', '123', '45', '67']),
        ...wordRow('phone-0850', 230, ['0850', '222', '00', '00']),
        // 7. Word-split credit card (4x4) and 15-digit Amex
        ...wordRow('card-visa', 260, ['4532', '0151', '1283', '0366']),
        ...wordRow('card-amex', 290, ['3782', '822463', '10005']),
        // 8. OCR-split email around "@"
        ...wordRow('email-split', 320, ['ad.soyad', '@', 'kurum.gov.tr']),
        // 9. Word-split Turkish license plate & labeled compact plate
        ...wordRow('plate-word', 350, ['34', 'ABC', '1234']),
        ...wordRow('plate-compact', 380, ['Plaka:', '35XYZ99']),
        // 10. Non-PII noise that MUST NOT trigger false positives
        ...wordRow('noise-currency', 410, ['10', 'TL', '250', '05', 'KG', '100', '10.12.2026']),
        { id: 'noise-row-num', text: '1 2345678901', bbox: { x: 20, y: 440, width: 140, height: 16 }, confidence: 98, source: 'ocr' }
      ]
    };

    const found = detectPiiInPages([page]);
    const byCat = (cat: string) => found.filter((m) => m.category === cat);

    expect(byCat('tckn')).toHaveLength(3);
    expect(byCat('tckn').some((m) => m.matchedText === '100 000 001 46' && m.verified)).toBe(true);
    expect(byCat('tckn').some((m) => m.matchedText === '1 0 0 0 0 0 0 0 1 4 6' && m.verified)).toBe(true);
    expect(byCat('tckn').some((m) => m.matchedText === '10000000147' && !m.verified)).toBe(true);

    expect(byCat('iban')).toHaveLength(2);
    expect(byCat('iban').some((m) => m.matchedText.startsWith('TR33') && m.verified)).toBe(true);
    expect(byCat('iban').some((m) => m.matchedText.startsWith('DE89') && m.verified)).toBe(true);

    expect(byCat('phone')).toHaveLength(3);
    expect(byCat('card')).toHaveLength(2);
    expect(byCat('email')).toHaveLength(1);
    expect(byCat('plate')).toHaveLength(2);

    // Partial redaction: redacting ONLY TCKN from a shared line keeps phone intact & detectable
    const sharedPage: DocumentPage = {
      index: 0,
      originalDataUrl: '',
      currentDataUrl: '',
      width: 800,
      height: 100,
      regions: [
        {
          id: 'shared-line',
          text: 'TC: 10000000146 Tel: 0532 123 45 67',
          bbox: { x: 20, y: 20, width: 420, height: 22 },
          confidence: 97,
          source: 'ocr'
        }
      ]
    };
    const sharedFound = detectPiiInPages([sharedPage]);
    expect(sharedFound.map((m) => m.category).sort()).toEqual(['phone', 'tckn']);
    const onlyTckn = sharedFound.filter((m) => m.category === 'tckn');
    const afterPartial = applyPiiRedactionToRegions(sharedPage.regions, onlyTckn);
    expect(afterPartial[0].deleted).toBeFalsy();
    expect(afterPartial[0].text).toBe('TC: *********** Tel: 0532 123 45 67');
    const remaining = detectPiiInPages([{ ...sharedPage, regions: afterPartial }]);
    expect(remaining.map((m) => m.category)).toEqual(['phone']);
  });

  it('flattens shadow bands via morphological closing, cleans torn rim notches, and composes homographies', () => {
    // 1. Homography composition (translate + scale)
    const hA = new Float64Array([2, 0, 10, 0, 2, 20, 0, 0, 1]);
    const hB = new Float64Array([1, 0, 5, 0, 1, 3, 0, 0, 1]);
    const hC = composeHomography3x3(hA, hB);
    expect(hC[0]).toBeCloseTo(2);
    expect(hC[2]).toBeCloseTo(20); // 2*5 + 10
    expect(hC[5]).toBeCloseTo(26); // 2*3 + 20

    // 2. Morphological closing erases narrow ink strokes while preserving a wider shadow band
    const w = 100;
    const h = 100;
    const plane = new Float32Array(w * h).fill(210);
    // Horizontal grey fold band (18px tall, lum=155)
    for (let y = 10; y < 28; y++) {
      for (let x = 0; x < w; x++) plane[y * w + x] = 155;
    }
    // Thin dark ink line (3px tall, lum=30) inside bright paper
    for (let y = 60; y < 63; y++) {
      for (let x = 20; x < 80; x++) plane[y * w + x] = 30;
    }
    const bg = morphCloseChannel(plane, w, h, 5);
    // Ink stroke is erased in background estimate (~210)
    expect(bg[61 * w + 50]).toBeGreaterThan(200);
    // Grey fold band center retains its darker background (~155) so division turns it pure white
    expect(bg[19 * w + 50]).toBeLessThan(172);

    // 3. Torn rim cleanup removes dark notches touching y=0 while preserving interior dark text
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    // Torn notch at top border (y=0..2, x=40..48)
    for (let y = 0; y <= 2; y++) {
      for (let x = 40; x <= 48; x++) {
        const p = (y * w + x) * 4;
        rgba[p] = rgba[p + 1] = rgba[p + 2] = 20;
      }
    }
    // Interior letter block (y=40..50, x=40..50)
    for (let y = 40; y <= 50; y++) {
      for (let x = 40; x <= 50; x++) {
        const p = (y * w + x) * 4;
        rgba[p] = rgba[p + 1] = rgba[p + 2] = 15;
      }
    }
    const cleaned = cleanBorderRimBuffer(rgba, w, h);
    expect(cleaned).toBeGreaterThan(0);
    expect(rgba[(1 * w + 44) * 4]).toBe(255); // torn notch removed
    expect(rgba[(45 * w + 45) * 4]).toBe(15); // interior ink untouched
  });

  it('fits pincushion dewarp fields accurately, despeckles isolated dust without erasing dark punctuation, and keeps takePhoto aspect ratios valid', () => {
    // 1. Symmetric `)(` pincushion bowing across left (x=20), mid-left (x=200), mid-right (x=540), right (x=700)
    const axisMin = 100;
    const axisMax = 340;
    const axisMid = 220;
    const axisHalf = 120;
    const specs = [
      { base: 20, bow: -4.5, tilt: 0.8 },
      { base: 200, bow: -2.0, tilt: 0.3 },
      { base: 540, bow: 2.0, tilt: -0.3 },
      { base: 700, bow: 4.0, tilt: -0.8 }
    ];
    const curves = specs.map(({ base, bow, tilt }) => {
      const pts: Array<{ along: number; cross: number }> = [];
      for (let y = axisMin; y <= axisMax; y += 6) {
        const t = (y - axisMid) / axisHalf;
        // Inject one perpendicular horizontal-divider outlier that Huber IRLS must ignore
        const outlier = y === 136 ? 9.5 : 0;
        pts.push({ along: y, cross: base + tilt * t + bow * (t * t - 1 / 3) + outlier });
      }
      return pts;
    });
    const model = fitDewarpAxisFromCurves(curves, axisMin, axisMax, 20, 700, 26);
    expect(model).not.toBeNull();
    // Residual error across clean outer-left & outer-right bowed points stays sub-pixel (< 0.25 px)
    for (const s of specs) {
      for (const y of [100, 160, 220, 280, 340]) {
        const t = (y - axisMid) / axisHalf;
        const expected = s.tilt * t + s.bow * (t * t - 1 / 3);
        expect(evalDewarpAxis(model!, y, s.base)).toBeCloseTo(expected, 0);
      }
    }
    // Straight flat lines return null (no unnecessary warping)
    const straight = [20, 700].map((base) =>
      Array.from({ length: 25 }, (_, i) => ({ along: 100 + i * 10, cross: base }))
    );
    expect(fitDewarpAxisFromCurves(straight, 100, 340, 20, 700, 26)).toBeNull();

    // 2. Despeckle clears isolated 1x1 grain and faint 2x2 dust while leaving bold dark 2x2 punctuation untouched
    const w = 24;
    const h = 24;
    const buf = new Uint8ClampedArray(w * h * 4).fill(255);
    const setPx = (x: number, y: number, v: number) => {
      const p = (y * w + x) * 4;
      buf[p] = buf[p + 1] = buf[p + 2] = v;
    };
    setPx(5, 5, 110); // isolated 1x1 speck -> remove
    setPx(10, 10, 150);
    setPx(11, 10, 175); // faint 2x2 dust -> remove
    setPx(18, 18, 15);
    setPx(19, 18, 20);
    setPx(18, 19, 18);
    setPx(19, 19, 25); // solid dark period -> preserve
    const removed = despeckleIsolatedDustBuffer(buf, w, h);
    expect(removed).toBe(3);
    expect(buf[(5 * w + 5) * 4]).toBe(255);
    expect(buf[(10 * w + 10) * 4]).toBe(255);
    expect(buf[(18 * w + 18) * 4]).toBe(15);

    // 3. computeSafePhotoSettings keeps 4:3 aspect ratio and respects step on 50MP sensor (never 4096x4096)
    const safe50 = computeSafePhotoSettings(
      {
        imageWidth: { min: 640, max: 8160, step: 16 },
        imageHeight: { min: 480, max: 6120, step: 16 }
      },
      4096
    );
    expect(safe50).toEqual({ imageWidth: 4096, imageHeight: 3072 });
    expect((safe50!.imageWidth - 640) % 16).toBe(0);
    expect((safe50!.imageHeight - 480) % 16).toBe(0);

    // 3b. pickMaxStreamResolution lifts a 1080p live stream to the sensor max (capped), else null
    expect(
      pickMaxStreamResolution({ width: { max: 4000 }, height: { max: 3000 } }, { width: 1920, height: 1080 })
    ).toEqual({ width: 4000, height: 3000 });
    expect(
      pickMaxStreamResolution({ width: { max: 8160 }, height: { max: 6120 } }, { width: 1920, height: 1080 })
    ).toEqual({ width: 4096, height: 3072 });
    expect(
      pickMaxStreamResolution({ width: { max: 1920 }, height: { max: 1080 } }, { width: 1920, height: 1080 })
    ).toBeNull();
    expect(pickMaxStreamResolution(undefined, { width: 1920, height: 1080 })).toBeNull();

    // 4. buildTakePhotoOptions maps flash modes explicitly and forces 'off' in torch mode
    const supported = ['off', 'auto', 'flash'] as const;
    expect(buildTakePhotoOptions(safe50, 'torch', supported)).toEqual({
      imageWidth: 4096,
      imageHeight: 3072,
      fillLightMode: 'off'
    });
    expect(buildTakePhotoOptions(safe50, 'on', supported)).toEqual({
      imageWidth: 4096,
      imageHeight: 3072,
      fillLightMode: 'flash'
    });
    expect(buildTakePhotoOptions(safe50, 'auto', supported)).toEqual({
      imageWidth: 4096,
      imageHeight: 3072,
      fillLightMode: 'auto'
    });
    expect(buildTakePhotoOptions(safe50, 'off', supported)).toEqual({
      imageWidth: 4096,
      imageHeight: 3072,
      fillLightMode: 'off'
    });
    expect(buildTakePhotoOptions(undefined, 'on', ['off'])).toBeUndefined();
  });

  it('darkens light printed strokes via local ink envelope while keeping paper white and double-border gaps open', () => {
    // 1. Light regular-weight text cores round to solid black while edges stay smoothly anti-aliased in both bw and color
    expect(mapLocalInkTone(0.54, 0.69, 'bw')).toBe(0);
    expect(mapLocalInkTone(0.48, 0.69, 'color')).toBe(0);
    const bwAaEdge = mapLocalInkTone(0.73, 0.69, 'bw');
    expect(bwAaEdge).toBeGreaterThan(15);
    expect(bwAaEdge).toBeLessThan(180);
    const aaEdge = mapLocalInkTone(0.73, 0.69, 'color');
    expect(aaEdge).toBeGreaterThan(20);
    expect(aaEdge).toBeLessThan(180);
    // Thin border core (rel ~0.56) rounds to pure black in bw
    expect(Math.round(mapLocalInkTone(0.56, 0.72, 'bw'))).toBe(0);
    // Heavy headline edges stay unbloated and faint paper shading stays spotless white
    expect(mapLocalInkTone(0.32, 0.3, 'bw')).toBe(0);
    expect(mapLocalInkTone(0.84, 0.3, 'bw')).toBe(255);
    expect(mapLocalInkTone(0.9, 0.78, 'bw')).toBe(255);
    expect(mapLocalInkTone(0.9, 0.78, 'color')).toBe(255);
    // Faint wide paper crease without a genuine ink core nearby must not snap to solid black
    expect(mapLocalInkTone(0.83, 0.825, 'bw')).toBeGreaterThan(200);

    // 2. computeLocalInkEnvelope rejects a single isolated dark pixel but captures a thin 1px line
    const w = 32;
    const h = 32;
    const denL = new Float32Array(w * h).fill(0.99);
    denL[5 * w + 5] = 0.35; // isolated 1px noise dot inside cell
    for (let x = 0; x < w; x++) {
      denL[26 * w + x] = 0.72; // continuous thin horizontal border line
    }
    const env = computeLocalInkEnvelope(denL, w, h, 8, 8);
    expect(env[1 * 8 + 1]).toBeGreaterThan(0.95);
    expect(env[6 * 8 + 4]).toBeCloseTo(0.72, 2);

    // 3. healStrokePinholesBuffer fills bright single-pixel pits inside dark ink without closing 1px double-border seams or tinting color ink
    const pw = 12;
    const ph = 12;
    const rgba = new Uint8ClampedArray(pw * ph * 4).fill(255);
    const fill = (x: number, y: number, r: number, g: number, b: number) => {
      const p = (y * pw + x) * 4;
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
    };
    // 3x3 solid black block with a chalky gray pinhole in the center
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 3; x++) fill(x, y, 0, 0, 0);
    }
    fill(2, 2, 185, 185, 185);
    // Parallel vertical double border (x=7 and x=9) with a 1px pure-white seam at x=8
    for (let y = 1; y <= 6; y++) {
      fill(7, y, 0, 0, 0);
      fill(9, y, 0, 0, 0);
    }
    // Strongly chromatic blue dot surrounded by dark pixels stays untouched
    for (let y = 7; y <= 9; y++) {
      for (let x = 1; x <= 3; x++) fill(x, y, 10, 10, 10);
    }
    fill(2, 8, 20, 70, 220);

    const healed = healStrokePinholesBuffer(rgba, pw, ph);
    expect(healed).toBe(1);
    expect(rgba[(2 * pw + 2) * 4]).toBe(0);
    expect(rgba[(3 * pw + 8) * 4]).toBe(255);
    expect(rgba[(8 * pw + 2) * 4 + 2]).toBe(220);
  });
});
