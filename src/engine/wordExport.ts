import { DocumentPage } from '../types';
import { createZipBlob, createZipBytes, escapeXml, ZipEntryInput } from './ooxmlZip';
import {
  DetectedTableGrid,
  detectTableGridFromPageImage,
  extractTableFromPage
} from './tableExtractor';

export const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export type WordTextAlign = 'left' | 'center' | 'right';

export type WordBlock =
  | {
      id: string;
      kind: 'heading' | 'paragraph';
      text: string;
      align: WordTextAlign;
    }
  | {
      id: string;
      kind: 'table';
      rows: string[][];
    };

export interface WordPageDoc {
  pageIndex: number;
  blocks: WordBlock[];
}

interface TextLine {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  height: number;
  regionCount: number;
  spanCount: number;
}

const BORDER_ARTIFACT_RE = /^[|¦│┃║─━═┌┐└┘├┤┬┴┼]+$/;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function inferLineAlignment(
  x0: number,
  x1: number,
  refLeft: number,
  refRight: number
): WordTextAlign {
  const refWidth = Math.max(80, refRight - refLeft);
  const lineWidth = x1 - x0;
  // Wide lines spanning most of the page are left-aligned body text
  if (lineWidth >= refWidth * 0.72) return 'left';

  const leftMargin = Math.max(0, x0 - refLeft);
  const rightMargin = Math.max(0, refRight - x1);
  const lineCenter = (x0 + x1) / 2;
  const refCenter = (refLeft + refRight) / 2;

  if (
    Math.abs(lineCenter - refCenter) <= refWidth * 0.12 &&
    leftMargin >= refWidth * 0.08 &&
    rightMargin >= refWidth * 0.08
  ) {
    return 'center';
  }
  if (leftMargin >= refWidth * 0.42 && rightMargin <= refWidth * 0.2) {
    return 'right';
  }
  return 'left';
}

function groupRegionsToLines(page: DocumentPage): TextLine[] {
  const items = page.regions
    .filter((r) => {
      if (r.deleted) return false;
      const t = r.text.trim();
      return t.length > 0 && !BORDER_ARTIFACT_RE.test(t);
    })
    .map((r) => ({
      text: r.text
        .trim()
        .replace(/^[|¦│┃║]+\s+/, '')
        .replace(/\s+[|¦│┃║]+$/, '')
        .trim(),
      x0: r.bbox.x,
      y0: r.bbox.y,
      x1: r.bbox.x + r.bbox.width,
      y1: r.bbox.y + r.bbox.height
    }))
    .filter((it) => it.text.length > 0);

  if (items.length === 0) return [];

  const medH = Math.max(10, median(items.map((it) => Math.max(6, it.y1 - it.y0))));
  const sorted = items.slice().sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);

  const groups: Array<{
    items: typeof items;
    top: number;
    bottom: number;
    avgMidY: number;
  }> = [];

  for (const it of sorted) {
    const midY = (it.y0 + it.y1) / 2;
    const itH = Math.max(6, it.y1 - it.y0);
    let placed = false;

    for (const grp of groups) {
      const grpH = Math.max(6, grp.bottom - grp.top);
      const overlap = Math.min(grp.bottom, it.y1) - Math.max(grp.top, it.y0);
      const tol = Math.max(8, Math.min(medH, itH) * 0.55);
      if (overlap >= Math.min(grpH, itH) * 0.35 || Math.abs(midY - grp.avgMidY) <= tol) {
        grp.items.push(it);
        grp.top = Math.min(grp.top, it.y0);
        grp.bottom = Math.max(grp.bottom, it.y1);
        const n = grp.items.length;
        grp.avgMidY = (grp.avgMidY * (n - 1) + midY) / n;
        placed = true;
        break;
      }
    }
    if (!placed) {
      groups.push({ items: [it], top: it.y0, bottom: it.y1, avgMidY: midY });
    }
  }

  groups.sort((a, b) => a.avgMidY - b.avgMidY);

  return groups.map((grp) => {
    grp.items.sort((a, b) => a.x0 - b.x0);
    // Count logical horizontal column spans (separated by > 1.35 * medH)
    let spanCount = 1;
    for (let i = 1; i < grp.items.length; i++) {
      if (grp.items[i].x0 - grp.items[i - 1].x1 > medH * 1.35) {
        spanCount++;
      }
    }
    return {
      text: grp.items.map((x) => x.text).join(' '),
      x0: Math.min(...grp.items.map((x) => x.x0)),
      x1: Math.max(...grp.items.map((x) => x.x1)),
      y0: grp.top,
      y1: grp.bottom,
      height: Math.max(6, grp.bottom - grp.top),
      regionCount: grp.items.length,
      spanCount
    };
  });
}

function linesToTextBlocks(
  lines: TextLine[],
  medH: number,
  refLeft: number,
  refRight: number,
  prefix: string
): WordBlock[] {
  const blocks: WordBlock[] = [];
  let seq = 0;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const align = inferLineAlignment(ln.x0, ln.x1, refLeft, refRight);
    const isHeading =
      ln.height >= medH * 1.22 ||
      (i === 0 && align === 'center' && ln.text.length <= 80);

    // Merge consecutive left-aligned body lines with tight vertical spacing into one paragraph
    const prev = blocks[blocks.length - 1];
    if (
      !isHeading &&
      align === 'left' &&
      prev &&
      prev.kind === 'paragraph' &&
      prev.align === 'left'
    ) {
      const prevLine = lines[i - 1];
      const gap = ln.y0 - prevLine.y1;
      const sameLeft = Math.abs(ln.x0 - prevLine.x0) <= Math.max(24, medH * 1.8);
      if (gap >= -4 && gap <= medH * 0.95 && sameLeft && prevLine.spanCount === 1 && ln.spanCount === 1) {
        prev.text = `${prev.text} ${ln.text}`;
        continue;
      }
    }

    blocks.push({
      id: `${prefix}-t-${++seq}`,
      kind: isHeading ? 'heading' : 'paragraph',
      text: ln.text,
      align
    });
  }

  return blocks;
}

/**
 * Extracts a structured Word page (headings, aligned paragraphs, and bordered tables)
 * from a DocumentPage and optional detected visual grid.
 */
export function extractWordPage(
  page: DocumentPage,
  grid?: DetectedTableGrid,
  recognizeTables = true
): WordPageDoc {
  const activeRegions = page.regions.filter((r) => {
    if (r.deleted) return false;
    const t = r.text.trim();
    return t.length > 0 && !BORDER_ARTIFACT_RE.test(t);
  });

  if (activeRegions.length === 0) {
    return { pageIndex: page.index, blocks: [] };
  }

  const allLines = groupRegionsToLines(page);
  const medH = Math.max(10, median(allLines.map((l) => l.height)));
  const contentLeft = Math.min(...allLines.map((l) => l.x0));
  const contentRight = Math.max(...allLines.map((l) => l.x1));
  const refLeft = grid?.bounds ? Math.min(contentLeft, grid.bounds.left) : Math.min(contentLeft, page.width * 0.08);
  const refRight = grid?.bounds ? Math.max(contentRight, grid.bounds.right) : Math.max(contentRight, page.width * 0.92);

  if (!recognizeTables) {
    return {
      pageIndex: page.index,
      blocks: linesToTextBlocks(allLines, medH, refLeft, refRight, `p${page.index}`)
    };
  }

  // Path A: Visual table grid detected on the page -> cleanly split Above / Table / Below
  if (
    grid?.bounds &&
    grid.horizontalLines.length >= 2 &&
    (grid.verticalLines.length >= 2 || grid.horizontalLines.length >= 3)
  ) {
    const pad = 4;
    const topY = grid.bounds.top - pad;
    const botY = grid.bounds.bottom + pad;

    const aboveRegions = activeRegions.filter((r) => r.bbox.y + r.bbox.height * 0.5 < topY);
    const insideRegions = activeRegions.filter((r) => {
      const cy = r.bbox.y + r.bbox.height * 0.5;
      return cy >= topY && cy <= botY;
    });
    const belowRegions = activeRegions.filter((r) => r.bbox.y + r.bbox.height * 0.5 > botY);

    if (insideRegions.length >= 2) {
      const blocks: WordBlock[] = [];
      if (aboveRegions.length > 0) {
        const aboveLines = groupRegionsToLines({ ...page, regions: aboveRegions });
        blocks.push(...linesToTextBlocks(aboveLines, medH, refLeft, refRight, `p${page.index}-top`));
      }

      const tableData = extractTableFromPage({ ...page, regions: insideRegions }, grid);
      if (tableData.rows.length >= 2 && tableData.columnCount >= 1) {
        blocks.push({
          id: `p${page.index}-tbl-1`,
          kind: 'table',
          rows: tableData.rows
        });
      } else {
        const insideLines = groupRegionsToLines({ ...page, regions: insideRegions });
        blocks.push(...linesToTextBlocks(insideLines, medH, refLeft, refRight, `p${page.index}-mid`));
      }

      if (belowRegions.length > 0) {
        const belowLines = groupRegionsToLines({ ...page, regions: belowRegions });
        blocks.push(...linesToTextBlocks(belowLines, medH, refLeft, refRight, `p${page.index}-bot`));
      }

      return { pageIndex: page.index, blocks };
    }
  }

  // Path B: Borderless layout — detect contiguous multi-column table runs vs surrounding text
  const multiIndices = allLines
    .map((ln, idx) => (ln.spanCount >= 2 ? idx : -1))
    .filter((idx) => idx >= 0);

  if (multiIndices.length >= 2) {
    const tableStart = multiIndices[0];
    let tableEnd = multiIndices[multiIndices.length - 1];
    // Include an immediate wrapped continuation line right below the last multi-span row
    if (
      tableEnd + 1 < allLines.length &&
      allLines[tableEnd + 1].y0 - allLines[tableEnd].y1 <= medH * 1.1 &&
      allLines[tableEnd + 1].x0 > contentLeft + medH * 2
    ) {
      tableEnd++;
    }

    const topCutoff = allLines[tableStart].y0 - 2;
    const botCutoff = allLines[tableEnd].y1 + 2;

    const aboveRegions = activeRegions.filter((r) => r.bbox.y + r.bbox.height * 0.5 < topCutoff);
    const tableRegions = activeRegions.filter((r) => {
      const cy = r.bbox.y + r.bbox.height * 0.5;
      return cy >= topCutoff && cy <= botCutoff;
    });
    const belowRegions = activeRegions.filter((r) => r.bbox.y + r.bbox.height * 0.5 > botCutoff);

    const extracted = extractTableFromPage({ ...page, regions: tableRegions }, grid);
    if (extracted.rows.length >= 2 && extracted.columnCount >= 2) {
      const blocks: WordBlock[] = [];
      if (aboveRegions.length > 0) {
        const aboveLines = groupRegionsToLines({ ...page, regions: aboveRegions });
        blocks.push(...linesToTextBlocks(aboveLines, medH, refLeft, refRight, `p${page.index}-top`));
      }
      blocks.push({
        id: `p${page.index}-tbl-1`,
        kind: 'table',
        rows: extracted.rows
      });
      if (belowRegions.length > 0) {
        const belowLines = groupRegionsToLines({ ...page, regions: belowRegions });
        blocks.push(...linesToTextBlocks(belowLines, medH, refLeft, refRight, `p${page.index}-bot`));
      }
      return { pageIndex: page.index, blocks };
    }
  }

  return {
    pageIndex: page.index,
    blocks: linesToTextBlocks(allLines, medH, refLeft, refRight, `p${page.index}`)
  };
}

export async function extractWordPageAsync(
  page: DocumentPage,
  recognizeTables = true
): Promise<WordPageDoc> {
  if (!recognizeTables) {
    return extractWordPage(page, undefined, false);
  }
  const grid = await detectTableGridFromPageImage(page);
  return extractWordPage(page, grid, true);
}

export function countWordCharacters(pages: WordPageDoc[]): number {
  let total = 0;
  for (const p of pages) {
    for (const b of p.blocks) {
      if (b.kind === 'table') {
        for (const row of b.rows) {
          for (const cell of row) total += cell.trim().length;
        }
      } else {
        total += b.text.trim().length;
      }
    }
  }
  return total;
}

export function wordPagesToPlainText(pages: WordPageDoc[]): string {
  return pages
    .map((p) =>
      p.blocks
        .map((b) => {
          if (b.kind === 'table') {
            return b.rows.map((r) => r.join('\t')).join('\n');
          }
          return b.text;
        })
        .join('\n\n')
    )
    .filter((s) => s.trim().length > 0)
    .join('\n\n---\n\n');
}

export function wordPagesToHtml(pages: WordPageDoc[]): string {
  const parts = pages.map((p) =>
    p.blocks
      .map((b) => {
        if (b.kind !== 'table') {
          if (b.kind === 'heading') {
            return `<h2 style="text-align:${b.align};font-weight:700;margin:0 0 10px 0;">${escapeXml(b.text)}</h2>`;
          }
          return `<p style="text-align:${b.align};margin:6px 0;">${escapeXml(b.text)}</p>`;
        }
        const trs = b.rows
          .map((row, rIdx) => {
            const cells = row
              .map(
                (cell) =>
                  `<td style="border:1px solid #9ca3af;padding:6px 8px;${
                    rIdx === 0 ? 'background:#f3f4f6;font-weight:700;' : ''
                  }">${escapeXml(cell)}</td>`
              )
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('');
        return `<table style="border-collapse:collapse;width:100%;margin:10px 0;">${trs}</table>`;
      })
      .join('')
  );
  return `<!DOCTYPE html><html><body style="font-family:Calibri,Arial,sans-serif;font-size:11pt;">${parts.join('<hr/>')}</body></html>`;
}

function buildDocxParagraphXml(
  text: string,
  align: WordTextAlign,
  isHeading: boolean
): string {
  const jc = `<w:jc w:val="${align}"/>`;
  const spacing = isHeading
    ? `<w:spacing w:before="120" w:after="140"/>`
    : `<w:spacing w:before="60" w:after="100"/>`;
  const rPr = isHeading
    ? `<w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>`
    : `<w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>`;

  const lines = text.split(/\r?\n/);
  const runs = lines
    .map((ln, idx) => {
      const br = idx > 0 ? '<w:br/>' : '';
      return `<w:r>${rPr}${br}<w:t xml:space="preserve">${escapeXml(ln)}</w:t></w:r>`;
    })
    .join('');

  return `<w:p><w:pPr>${jc}${spacing}</w:pPr>${runs}</w:p>`;
}

function buildDocxTableXml(rows: string[][]): string {
  const colCount = Math.max(
    1,
    rows.reduce((max, r) => Math.max(max, r.length), 0)
  );
  const colWidthDxa = Math.max(900, Math.floor(9638 / colCount)); // A4 usable width ~9638 twips

  const gridCols = Array.from(
    { length: colCount },
    () => `<w:gridCol w:w="${colWidthDxa}"/>`
  ).join('');

  const tblPr =
    `<w:tblPr>` +
    `<w:tblW w:w="5000" w:type="pct"/>` +
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="6" w:space="0" w:color="9CA3AF"/>` +
    `<w:left w:val="single" w:sz="6" w:space="0" w:color="9CA3AF"/>` +
    `<w:bottom w:val="single" w:sz="6" w:space="0" w:color="9CA3AF"/>` +
    `<w:right w:val="single" w:sz="6" w:space="0" w:color="9CA3AF"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>` +
    `</w:tblBorders>` +
    `<w:tblCellMar>` +
    `<w:top w:w="80" w:type="dxa"/>` +
    `<w:left w:w="110" w:type="dxa"/>` +
    `<w:bottom w:w="80" w:type="dxa"/>` +
    `<w:right w:w="110" w:type="dxa"/>` +
    `</w:tblCellMar>` +
    `</w:tblPr>`;

  const trsXml = rows
    .map((row, rIdx) => {
      const isHeader = rIdx === 0;
      const tcs = Array.from({ length: colCount }, (_, cIdx) => {
        const val = (row[cIdx] ?? '').trim();
        const shd = isHeader
          ? `<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>`
          : '';
        const rPr = isHeader
          ? `<w:rPr><w:b/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>`
          : `<w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>`;
        return (
          `<w:tc>` +
          `<w:tcPr><w:tcW w:w="${colWidthDxa}" w:type="dxa"/>${shd}</w:tcPr>` +
          `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr>` +
          `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(val)}</w:t></w:r>` +
          `</w:p>` +
          `</w:tc>`
        );
      }).join('');
      const trPr = isHeader ? '<w:trPr><w:tblHeader/></w:trPr>' : '';
      return `<w:tr>${trPr}${tcs}</w:tr>`;
    })
    .join('');

  return `<w:tbl>${tblPr}<w:tblGrid>${gridCols}</w:tblGrid>${trsXml}</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="80"/></w:pPr></w:p>`;
}

function buildDocxEntries(pages: WordPageDoc[]): ZipEntryInput[] {
  const safePages = pages.length > 0 ? pages : [{ pageIndex: 0, blocks: [] }];

  const bodyParts: string[] = [];
  safePages.forEach((p, idx) => {
    if (idx > 0) {
      bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    }
    for (const block of p.blocks) {
      if (block.kind === 'table') {
        if (block.rows.length > 0) {
          bodyParts.push(buildDocxTableXml(block.rows));
        }
      } else {
        bodyParts.push(
          buildDocxParagraphXml(block.text, block.align, block.kind === 'heading')
        );
      }
    }
  });

  if (bodyParts.length === 0) {
    bodyParts.push('<w:p/>');
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>` +
    bodyParts.join('') +
    `<w:sectPr>` +
    `<w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>` +
    `</w:sectPr>` +
    `</w:body>` +
    `</w:document>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults>` +
    `<w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>` +
    `<w:sz w:val="22"/><w:szCs w:val="22"/>` +
    `</w:rPr></w:rPrDefault>` +
    `</w:docDefaults>` +
    `</w:styles>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const wordRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  return [
    { path: '[Content_Types].xml', data: contentTypesXml },
    { path: '_rels/.rels', data: rootRelsXml },
    { path: 'word/_rels/document.xml.rels', data: wordRelsXml },
    { path: 'word/styles.xml', data: stylesXml },
    { path: 'word/document.xml', data: documentXml }
  ];
}

export function buildDocxBytes(pages: WordPageDoc[]): Uint8Array {
  return createZipBytes(buildDocxEntries(pages));
}

export function buildDocxBlob(pages: WordPageDoc[]): Blob {
  return createZipBlob(buildDocxEntries(pages), DOCX_MIME);
}
