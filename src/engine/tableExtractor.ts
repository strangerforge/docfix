import { DocumentPage, TextRegion } from '../types';

export interface ExtractedTable {
  rows: string[][];
  columnCount: number;
}

/**
 * Clusters OCR regions into rows and aligned columns by x/y geometry so receipts,
 * invoices, and tables can be pasted cleanly into Excel / Google Sheets.
 */
export function extractTableFromPage(page: DocumentPage): ExtractedTable {
  const items = page.regions
    .filter((r) => !r.deleted && r.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.bbox.y - b.bbox.y);

  if (items.length === 0) {
    return { rows: [], columnCount: 0 };
  }

  // Step 1: Group into horizontal rows
  const rowGroups: TextRegion[][] = [];
  for (const r of items) {
    const midY = r.bbox.y + r.bbox.height * 0.5;
    let placed = false;
    for (const grp of rowGroups) {
      const ref = grp[0];
      const refMidY = ref.bbox.y + ref.bbox.height * 0.5;
      const tol = Math.max(10, Math.min(ref.bbox.height, r.bbox.height) * 0.65);
      if (Math.abs(midY - refMidY) <= tol) {
        grp.push(r);
        placed = true;
        break;
      }
    }
    if (!placed) rowGroups.push([r]);
  }

  for (const grp of rowGroups) {
    grp.sort((a, b) => a.bbox.x - b.bbox.x);
  }

  // Step 2: Detect column anchor X positions
  const colAnchors: number[] = [];
  const colTol = Math.max(24, Math.round(page.width * 0.045));

  for (const grp of rowGroups) {
    for (const r of grp) {
      const idx = colAnchors.findIndex((cx) => Math.abs(cx - r.bbox.x) <= colTol);
      if (idx === -1) {
        colAnchors.push(r.bbox.x);
        colAnchors.sort((a, b) => a - b);
      }
    }
  }

  const colCount = Math.max(1, colAnchors.length);
  const rows: string[][] = rowGroups.map((grp) => {
    const row = Array<string>(colCount).fill('');
    for (const r of grp) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < colAnchors.length; c++) {
        const d = Math.abs(colAnchors[c] - r.bbox.x);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol]
        ? `${row[bestCol]} ${r.text.trim()}`
        : r.text.trim();
    }
    return row;
  });

  return { rows, columnCount: colCount };
}

export function tableToTsv(table: ExtractedTable): string {
  return table.rows
    .map((row) => row.map((cell) => cell.replace(/\t|\r|\n/g, ' ')).join('\t'))
    .join('\n');
}

export function tableToCsv(table: ExtractedTable): string {
  const esc = (cell: string) => {
    const clean = cell.replace(/\r?\n/g, ' ');
    if (/[",;\n]/.test(clean)) {
      return `"${clean.replace(/"/g, '""')}"`;
    }
    return clean;
  };
  return '\uFEFF' + table.rows.map((row) => row.map(esc).join(',')).join('\n');
}

export function buildOrderedPageText(page: DocumentPage): string {
  const active = page.regions
    .filter((r) => !r.deleted && r.text.trim().length > 0)
    .slice()
    .sort((a, b) => {
      const rowTol = Math.max(10, Math.min(a.bbox.height, b.bbox.height) * 0.6);
      if (Math.abs(a.bbox.y - b.bbox.y) <= rowTol) {
        return a.bbox.x - b.bbox.x;
      }
      return a.bbox.y - b.bbox.y;
    });

  const lines: string[] = [];
  let curLine: TextRegion[] = [];

  for (const r of active) {
    if (curLine.length === 0) {
      curLine.push(r);
      continue;
    }
    const prev = curLine[curLine.length - 1];
    const tol = Math.max(10, Math.min(prev.bbox.height, r.bbox.height) * 0.6);
    if (Math.abs(r.bbox.y - prev.bbox.y) <= tol) {
      curLine.push(r);
    } else {
      lines.push(curLine.map((x) => x.text).join('   '));
      curLine = [r];
    }
  }
  if (curLine.length > 0) {
    lines.push(curLine.map((x) => x.text).join('   '));
  }
  return lines.join('\n');
}

export function pagesToMarkdown(pages: DocumentPage[], docName: string): string {
  const header = `# ${docName.replace(/\.[^.]+$/, '')}\n\n`;
  if (pages.length === 1) {
    return header + buildOrderedPageText(pages[0]);
  }
  return (
    header +
    pages
      .map((p, i) => `## Sayfa ${i + 1}\n\n${buildOrderedPageText(p)}`)
      .join('\n\n---\n\n')
  );
}
