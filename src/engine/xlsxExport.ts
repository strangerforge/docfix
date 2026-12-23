import { createZipBlob, createZipBytes, escapeXml, ZipEntryInput } from './ooxmlZip';

export const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type XlsxCellValue =
  | string
  | { type: 'number'; value: number; bold?: boolean }
  | { type: 'formula'; formula: string; cachedValue: number; bold?: boolean };

export interface XlsxSheet {
  name: string;
  rows: XlsxCellValue[][];
}

/**
 * Converts a 0-based column index into an Excel column letter (0 -> A, 25 -> Z, 26 -> AA).
 */
export function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function sanitizeSheetName(raw: string, fallbackIndex: number, used: Set<string>): string {
  let base = raw
    .replace(/[\[\]:*?/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 28);
  if (!base) base = `Sayfa ${fallbackIndex + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base.slice(0, 25)} ${suffix++}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function cellDisplayLength(cell: XlsxCellValue | undefined): number {
  if (!cell) return 0;
  if (typeof cell === 'string') return cell.trim().length;
  if (cell.type === 'number') return cell.value.toFixed(2).length + 2;
  return cell.cachedValue.toFixed(2).length + 2;
}

function buildWorksheetXml(rows: XlsxCellValue[][]): string {
  const colCount = Math.max(
    1,
    rows.reduce((max, r) => Math.max(max, r.length), 0)
  );

  // Estimate column widths based on character length so Excel renders columns cleanly
  const colWidths = Array<number>(colCount).fill(10);
  for (const row of rows) {
    for (let c = 0; c < colCount; c++) {
      const len = cellDisplayLength(row[c]);
      colWidths[c] = Math.min(54, Math.max(colWidths[c], len + 4));
    }
  }

  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
    )
    .join('');

  const rowsXml = rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const isHeader = rIdx === 0;
      const isTotalRow =
        !isHeader &&
        row.some((cell) => typeof cell !== 'string' && cell.bold);
      const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
        const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
        const cell = row[cIdx];
        if (cell === undefined || cell === null) {
          const emptyStyle = isHeader || isTotalRow ? 1 : 2;
          return `<c r="${ref}" s="${emptyStyle}"/>`;
        }
        if (typeof cell === 'string') {
          const val = cell.replace(/\r?\n/g, ' ').trim();
          const strStyle = isHeader || isTotalRow ? 1 : 2;
          if (!val) return `<c r="${ref}" s="${strStyle}"/>`;
          // Always emit user/OCR strings as inlineStr so leading '=' never becomes an unintended formula
          return `<c r="${ref}" t="inlineStr" s="${strStyle}"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        }
        if (cell.type === 'number') {
          const numStyle = cell.bold ? 4 : 3;
          const safeNum = Number.isFinite(cell.value) ? cell.value : 0;
          return `<c r="${ref}" s="${numStyle}"><v>${safeNum}</v></c>`;
        }
        // Formula cell with cached <v> value so iOS QuickLook / Android viewers display totals immediately
        const formulaStyle = cell.bold ? 4 : 3;
        const safeCached = Number.isFinite(cell.cachedValue) ? cell.cachedValue : 0;
        return `<c r="${ref}" s="${formulaStyle}"><f>${escapeXml(cell.formula)}</f><v>${safeCached}</v></c>`;
      }).join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0"/></sheetViews>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    `</worksheet>`
  );
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border>` +
    `<left style="thin"><color rgb="FFD1D5DB"/></left>` +
    `<right style="thin"><color rgb="FFD1D5DB"/></right>` +
    `<top style="thin"><color rgb="FFD1D5DB"/></top>` +
    `<bottom style="thin"><color rgb="FFD1D5DB"/></bottom>` +
    `<diagonal/>` +
    `</border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="5">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` +
    `<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>` +
    `<xf numFmtId="4" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    `</cellXfs>` +
    `</styleSheet>`
  );
}

function buildXlsxEntries(sheetsInput: XlsxSheet[]): ZipEntryInput[] {
  const safeSheets =
    sheetsInput.length > 0 ? sheetsInput : [{ name: 'Sayfa 1', rows: [['']] }];
  const usedNames = new Set<string>();
  const normalized = safeSheets.map((s, idx) => ({
    name: sanitizeSheetName(s.name, idx, usedNames),
    rows: s.rows.length > 0 ? s.rows : [['']]
  }));

  const sheetOverrides = normalized
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheetOverrides +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookSheetsXml = normalized
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${workbookSheetsXml}</sheets>` +
    `</workbook>`;

  const sheetRelsXml = normalized
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');

  const styleRelId = normalized.length + 1;
  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheetRelsXml +
    `<Relationship Id="rId${styleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const entries: ZipEntryInput[] = [
    { path: '[Content_Types].xml', data: contentTypesXml },
    { path: '_rels/.rels', data: rootRelsXml },
    { path: 'xl/workbook.xml', data: workbookXml },
    { path: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { path: 'xl/styles.xml', data: buildStylesXml() }
  ];

  normalized.forEach((s, idx) => {
    entries.push({
      path: `xl/worksheets/sheet${idx + 1}.xml`,
      data: buildWorksheetXml(s.rows)
    });
  });

  return entries;
}

export function buildXlsxBytes(sheets: XlsxSheet[]): Uint8Array {
  return createZipBytes(buildXlsxEntries(sheets));
}

export function buildXlsxBlob(sheets: XlsxSheet[]): Blob {
  return createZipBlob(buildXlsxEntries(sheets), XLSX_MIME);
}
