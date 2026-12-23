import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AUTO_SCAN_MODES, DocumentPage } from '../../types';
import { md5Bytes, rc4Crypt, saveEncryptedPdfBytes } from '../pdfEncrypt';
import { inspectImageMetadataFromBytes } from '../exifInspector';
import {
  buildExpenseXlsxBytes,
  parseMoneyAmount,
  parseReceiptText
} from '../receiptParser';
import { computeTextDiff } from '../docDiff';
import { ID_CARD_ASPECT } from '../idCardWizard';
import { buildArchiveSearchText } from '../../storage/archiveDb';

function buildSyntheticExifJpeg(withGps: boolean): Uint8Array {
  // Minimal valid JPEG SOI + APP1(Exif\0\0 + little-endian TIFF with Make, Model, DateTime, optional GPS) + EOI
  const makeStr = 'TestCam\0';
  const modelStr = 'Model-X\0';
  const dtStr = '2026:12:23 11:30:00\0';
  const entryCount = withGps ? 4 : 3;
  const ifdSize = 2 + entryCount * 12 + 4;
  const dataStart = 8 + ifdSize;
  const makeOff = dataStart;
  const modelOff = makeOff + makeStr.length;
  const dtOff = modelOff + modelStr.length;
  const gpsOff = dtOff + dtStr.length;
  const tiffLen = gpsOff + (withGps ? 6 : 0);

  const tiff = new Uint8Array(tiffLen);
  const view = new DataView(tiff.buffer);
  // "II" + 42 + IFD0 offset 8
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, entryCount, true);

  let pos = 10;
  const writeEntry = (tag: number, type: number, cnt: number, valOrOff: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, cnt, true);
    view.setUint32(pos + 8, valOrOff, true);
    pos += 12;
  };
  writeEntry(0x010f, 2, makeStr.length, makeOff);
  writeEntry(0x0110, 2, modelStr.length, modelOff);
  writeEntry(0x0132, 2, dtStr.length, dtOff);
  if (withGps) {
    writeEntry(0x8825, 4, 1, gpsOff);
    view.setUint16(gpsOff, 2, true); // 2 GPS entries
  }
  const writeAscii = (s: string, off: number) => {
    for (let i = 0; i < s.length; i++) tiff[off + i] = s.charCodeAt(i);
  };
  writeAscii(makeStr, makeOff);
  writeAscii(modelStr, modelOff);
  writeAscii(dtStr, dtOff);

  const exifHeader = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // Exif\0\0
  const segLen = 2 + exifHeader.length + tiff.length;
  const out = new Uint8Array(2 + 2 + segLen + 2);
  out[0] = 0xff;
  out[1] = 0xd8;
  out[2] = 0xff;
  out[3] = 0xe1;
  out[4] = (segLen >> 8) & 0xff;
  out[5] = segLen & 0xff;
  out.set(exifHeader, 6);
  out.set(tiff, 6 + exifHeader.length);
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}

describe('DocFix v3.0 features', () => {
  it('encrypts PDF with RC4-128 so pdfjs-dist rejects missing/wrong password and opens with correct password', async () => {
    // Verify MD5 & RC4 primitives against RFC 1321 test vector
    const md5Hex = Array.from(md5Bytes(new TextEncoder().encode('abc')))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    expect(md5Hex).toBe('900150983cd24fb0d6963f7d28e17f72');
    const key = new TextEncoder().encode('Key');
    const plain = new TextEncoder().encode('Plaintext');
    expect(rc4Crypt(key, rc4Crypt(key, plain))).toEqual(plain);

    // Build a real PDF document and encrypt it
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([400, 300]);
    page.drawText('DOCFIX-SECRET-123', { x: 40, y: 200, size: 18, font });

    const encBytes = await saveEncryptedPdfBytes(pdfDoc, 'sifre2026');
    const asciiPreview = new TextDecoder('latin1').decode(encBytes);
    expect(asciiPreview).toContain('/Encrypt');
    expect(asciiPreview).toContain('/ID');
    expect(asciiPreview).not.toContain('DOCFIX-SECRET-123');

    // 1. Opening without password must fail with PasswordException
    await expect(
      pdfjsLib.getDocument({ data: encBytes.slice() }).promise
    ).rejects.toMatchObject({ name: 'PasswordException' });

    // 2. Opening with wrong password must fail
    await expect(
      pdfjsLib.getDocument({ data: encBytes.slice(), password: 'wrong-password' }).promise
    ).rejects.toMatchObject({ name: 'PasswordException' });

    // 3. Opening with correct password must succeed and decode the exact text
    const opened = await pdfjsLib.getDocument({
      data: encBytes.slice(),
      password: 'sifre2026'
    }).promise;
    expect(opened.numPages).toBe(1);
    const p1 = await opened.getPage(1);
    const content = await p1.getTextContent();
    const extracted = content.items
      .map((it) => ('str' in it ? it.str : ''))
      .join(' ');
    expect(extracted).toContain('DOCFIX-SECRET-123');
    await opened.destroy();
  });

  it('detects EXIF, device model, date and GPS in raw JPEG and reports clean for stripped buffers', () => {
    const withGps = inspectImageMetadataFromBytes(buildSyntheticExifJpeg(true));
    expect(withGps.hasExif).toBe(true);
    expect(withGps.hasGps).toBe(true);
    expect(withGps.cameraMake).toBe('TestCam');
    expect(withGps.cameraModel).toBe('Model-X');
    expect(withGps.dateTime).toBe('2026:12:23 11:30:00');
    expect(withGps.detectedFields.some((f) => f.includes('GPS'))).toBe(true);

    const noGps = inspectImageMetadataFromBytes(buildSyntheticExifJpeg(false));
    expect(noGps.hasExif).toBe(true);
    expect(noGps.hasGps).toBe(false);

    // Stripped JPEG (SOI + EOI only) -> zero metadata
    const clean = inspectImageMetadataFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    expect(clean.hasExif).toBe(false);
    expect(clean.hasGps).toBe(false);
    expect(clean.detectedFields).toEqual([]);
  });

  it('parses Turkish receipts accurately and exports formula-backed .xlsx with cached totals and safe strings', () => {
    expect(parseMoneyAmount('₺1.399,50 TL')).toBe(1399.5);
    expect(parseMoneyAmount('*245,00')).toBe(245);
    expect(parseMoneyAmount('1234.56')).toBe(1234.56);

    const r1 = parseReceiptText(
      [
        'MİGROS TİCARET A.Ş.',
        'TARİH: 15.12.2026',
        'FİŞ NO: 0042',
        'SÜT 45,00',
        'TOPKDV *38,18',
        'TOPLAM *420,00'
      ].join('\n'),
      'fis1.jpg'
    );
    expect(r1.date).toBe('15.12.2026');
    expect(r1.merchant).toContain('MİGROS');
    expect(r1.receiptNo).toBe('0042');
    expect(r1.category).toBe('Market');
    expect(r1.vatAmount).toBe(38.18);
    expect(r1.totalAmount).toBe(420);

    const r2 = parseReceiptText(
      [
        '=MALICIOUS_MERCHANT',
        '16/12/2026',
        'SHELL AKARYAKIT',
        'KDV %20 200,00',
        'GENEL TOPLAM 1.200,00 TL'
      ].join('\n'),
      'fis2.jpg'
    );
    expect(r2.date).toBe('16.12.2026');
    expect(r2.category).toBe('Akaryakıt');
    expect(r2.vatAmount).toBe(200);
    expect(r2.totalAmount).toBe(1200);

    const xlsxBytes = buildExpenseXlsxBytes([r1, r2]);
    // Uncompressed ZIP entries let us inspect sheet XML directly
    const xmlDump = new TextDecoder('utf-8').decode(xlsxBytes);
    expect(xmlDump).toContain('<f>SUM(E2:E3)</f><v>238.18</v>');
    expect(xmlDump).toContain('<f>SUM(F2:F3)</f><v>1620</v>');
    // Leading '=' in merchant name must stay inside inlineStr, NEVER emitted as <f>
    expect(xmlDump).toContain('t="inlineStr"');
    expect(xmlDump).not.toContain('<f>=MALICIOUS_MERCHANT');
  });

  it('computes word-level document diff accurately and stays bounded on large documents', () => {
    const diff = computeTextDiff(
      'Kira bedeli aylık 15.000 TL olup her ayın 5 inde ödenir.',
      'Kira bedeli aylık 22.500 TL olup her ayın 10 unda ödenir.'
    );
    expect(diff.removedWords).toBeGreaterThanOrEqual(2);
    expect(diff.addedWords).toBeGreaterThanOrEqual(2);
    expect(diff.segments.some((s) => s.kind === 'removed' && s.text.includes('15.000'))).toBe(true);
    expect(diff.segments.some((s) => s.kind === 'added' && s.text.includes('22.500'))).toBe(true);
    expect(diff.similarityPct).toBeGreaterThan(50);

    // Large document (> MAX_LCS_TOKENS) completes swiftly without OOM
    const bigA = Array.from({ length: 1400 }, (_, i) => `kelime${i}`).join(' ');
    const bigB = bigA.replace('kelime500', 'DEGISTI');
    const bigDiff = computeTextDiff(bigA, bigB);
    expect(bigDiff.addedWords).toBe(1);
    expect(bigDiff.removedWords).toBe(1);
  });

  it('exposes pencil & whiteboard scan modes, ISO ID-1 aspect, archive search text & multi-share SW', () => {
    const modeIds = AUTO_SCAN_MODES.map((m) => m.id);
    expect(modeIds).toContain('pencil');
    expect(modeIds).toContain('whiteboard');
    expect(ID_CARD_ASPECT).toBeCloseTo(1.586, 2);

    const pages: DocumentPage[] = [
      {
        index: 0,
        originalDataUrl: '',
        currentDataUrl: '',
        width: 100,
        height: 100,
        regions: [
          {
            id: 'r1',
            text: 'Kira Sözleşmesi 2026',
            bbox: { x: 0, y: 0, width: 10, height: 10 },
            confidence: 95,
            source: 'ocr'
          },
          {
            id: 'r2',
            text: 'Silinmiş Gizli Satır',
            bbox: { x: 0, y: 20, width: 10, height: 10 },
            confidence: 95,
            source: 'ocr',
            deleted: true
          }
        ]
      }
    ];
    const searchText = buildArchiveSearchText(pages);
    expect(searchText).toContain('Kira Sözleşmesi 2026');
    expect(searchText).not.toContain('Silinmiş Gizli Satır');

    const swPath = path.resolve(process.cwd(), 'public', 'sw-share.js');
    const sw = fs.readFileSync(swPath, 'utf8');
    expect(sw).toContain("formData.getAll('media')");
    expect(sw).toContain('/__shared_manifest__');
    expect(sw).toContain('existingKeys');
  });
});
