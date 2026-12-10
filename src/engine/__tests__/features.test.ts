// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  detectPiiInPages,
  isValidLuhn,
  isValidTcKimlik,
  isValidTrIban
} from '../piiDetector';
import { parsePageRange } from '../pdfHandler';
import {
  extractTableFromPage,
  pagesToMarkdown,
  tableToCsv,
  tableToTsv
} from '../tableExtractor';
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
});
