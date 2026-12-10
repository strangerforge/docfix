import { DocumentPage, TextRegion } from '../types';
import { loadImage } from './filters';

export type TableExtractMode = 'all' | 'tables-only';

export interface ExtractedTable {
  rows: string[][];
  columnCount: number;
}

export interface DetectedTableGrid {
  horizontalLines: number[];
  verticalLines: number[];
  bounds?: { left: number; top: number; right: number; bottom: number };
}

interface CleanItem {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface VisualLine {
  items: CleanItem[];
  top: number;
  bottom: number;
  avgMidY: number;
}

interface CellSpan {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface ColumnBand {
  left: number;
  right: number;
  center: number;
}

const BORDER_ARTIFACT_RE = /^[|¦│┃║─━═┌┐└┘├┤┬┴┼]+$/;
const EDGE_PIPE_LEFT_RE = /^[|¦│┃║]+\s+/;
const EDGE_PIPE_RIGHT_RE = /\s+[|¦│┃║]+$/;
const INLINE_PIPE_SPLIT_RE = /\s+[|¦│┃║]+\s+/;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function cluster1DPositions(
  candidates: Array<{ pos: number; weight: number; prefer?: boolean }>,
  maxDist = 5
): number[] {
  if (candidates.length === 0) return [];
  const sorted = candidates.slice().sort((a, b) => a.pos - b.pos);
  const clusters: Array<typeof sorted> = [[sorted[0]]];

  for (let i = 1; i < sorted.length; i++) {
    const prevCluster = clusters[clusters.length - 1];
    const lastPos = prevCluster[prevCluster.length - 1].pos;
    if (sorted[i].pos - lastPos <= maxDist) {
      prevCluster.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }

  return clusters.map((grp) => {
    const preferred = grp.filter((c) => c.prefer);
    const pool = preferred.length > 0 ? preferred : grp;
    let wSum = 0;
    let pSum = 0;
    for (const c of pool) {
      wSum += c.weight;
      pSum += c.pos * c.weight;
    }
    return Math.round(wSum > 0 ? pSum / wSum : pool[0].pos);
  });
}

/**
 * Detects horizontal and vertical table borders / row background transitions
 * directly from an RGBA pixel buffer (works on digital tables, colored headers,
 * zebra-striped tables, dark-mode screenshots, and tables inside larger pages).
 */
export function detectTableGridFromImageData(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  regionBounds?: { left: number; top: number; right: number; bottom: number }
): DetectedTableGrid {
  if (width < 20 || height < 20 || rgba.length < width * height * 4) {
    return { horizontalLines: [], verticalLines: [] };
  }

  const lum = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    lum[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }

  const spanW = regionBounds
    ? Math.max(80, regionBounds.right - regionBounds.left)
    : width;
  const spanH = regionBounds
    ? Math.max(60, regionBounds.bottom - regionBounds.top)
    : height;

  const minHRun = Math.max(40, Math.round(spanW * 0.45));
  const maxGap = 4;

  const hCandidates: Array<{
    pos: number;
    weight: number;
    prefer: boolean;
    start: number;
    end: number;
  }> = [];

  for (let y = 2; y < height - 2; y++) {
    let bestRun = 0;
    let bestStart = 0;
    let bestEnd = 0;
    let bestDark = 0;

    let curRun = 0;
    let curStart = 0;
    let curDark = 0;
    let gap = 0;

    const rowOffset = y * width;
    const aboveOffset = (y - 2) * width;
    const belowOffset = (y + 2) * width;

    for (let x = 0; x < width; x++) {
      const c = lum[rowOffset + x];
      const above = lum[aboveOffset + x];
      const below = lum[belowOffset + x];

      const isThinLine =
        (above - c > 10 && below - c > 10) ||
        (c - above > 10 && c - below > 10);
      const nextX = x + 1 < width ? lum[rowOffset + x + 1] : c;
      const isStepEdge =
        Math.abs(above - below) > 12 && Math.abs(c - nextX) < 12;

      if (isThinLine || isStepEdge) {
        if (curRun === 0) curStart = x;
        curRun += 1 + gap;
        if (isThinLine) curDark++;
        gap = 0;
        if (curRun > bestRun) {
          bestRun = curRun;
          bestStart = curStart;
          bestEnd = x;
          bestDark = curDark;
        }
      } else if (curRun > 0) {
        gap++;
        if (gap > maxGap) {
          curRun = 0;
          curDark = 0;
          gap = 0;
        }
      }
    }

    if (bestRun >= minHRun) {
      hCandidates.push({
        pos: y,
        weight: bestRun,
        prefer: bestDark >= minHRun * 0.6,
        start: bestStart,
        end: bestEnd
      });
    }
  }

  const horizontalLines = cluster1DPositions(hCandidates, 6);

  // Measure vertical minimum run against the detected table's height (not full A4 height)
  // so compact tables at the top of a tall A4 page with a distant footer still detect all vertical borders!
  const tableSpanH =
    horizontalLines.length >= 2
      ? Math.max(45, horizontalLines[horizontalLines.length - 1] - horizontalLines[0])
      : spanH;
  const minVRun = Math.max(
    30,
    Math.min(Math.round(tableSpanH * 0.55), Math.round(spanH * 0.4), 140)
  );

  const vCandidates: Array<{
    pos: number;
    weight: number;
    prefer: boolean;
    start: number;
    end: number;
  }> = [];

  for (let x = 2; x < width - 2; x++) {
    let bestRun = 0;
    let bestStart = 0;
    let bestEnd = 0;
    let bestDark = 0;

    let curRun = 0;
    let curStart = 0;
    let curDark = 0;
    let gap = 0;

    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      const c = lum[idx];
      const left = lum[idx - 2];
      const right = lum[idx + 2];

      const isThinLine =
        (left - c > 10 && right - c > 10) ||
        (c - left > 10 && c - right > 10);
      const nextY = y + 1 < height ? lum[(y + 1) * width + x] : c;
      const isStepEdge =
        Math.abs(left - right) > 16 && Math.abs(c - nextY) < 10;

      if (isThinLine || isStepEdge) {
        if (curRun === 0) curStart = y;
        curRun += 1 + gap;
        if (isThinLine) curDark++;
        gap = 0;
        if (curRun > bestRun) {
          bestRun = curRun;
          bestStart = curStart;
          bestEnd = y;
          bestDark = curDark;
        }
      } else if (curRun > 0) {
        gap++;
        if (gap > maxGap) {
          curRun = 0;
          curDark = 0;
          gap = 0;
        }
      }
    }

    if (bestRun >= minVRun) {
      vCandidates.push({
        pos: x,
        weight: bestRun,
        prefer: bestDark >= minVRun * 0.6,
        start: bestStart,
        end: bestEnd
      });
    }
  }

  const verticalLines = cluster1DPositions(vCandidates, 6);

  const bounds =
    horizontalLines.length >= 2
      ? {
          left:
            verticalLines.length >= 2
              ? verticalLines[0]
              : Math.min(...hCandidates.map((c) => c.start)),
          right:
            verticalLines.length >= 2
              ? verticalLines[verticalLines.length - 1]
              : Math.max(...hCandidates.map((c) => c.end)),
          top: horizontalLines[0],
          bottom: horizontalLines[horizontalLines.length - 1]
        }
      : undefined;

  return { horizontalLines, verticalLines, bounds };
}

function splitItemAtVerticalLines(
  item: CleanItem,
  verticalLines: number[]
): CleanItem[] {
  const width = item.x1 - item.x0;
  if (width < 20 || verticalLines.length === 0) return [item];

  const margin = Math.min(12, width * 0.15);
  const crossing = verticalLines.filter(
    (vx) => vx > item.x0 + margin && vx < item.x1 - margin
  );
  if (crossing.length === 0) return [item];

  // Recursively split on the first crossing vertical line
  const vx = crossing[0];
  const text = item.text;

  // Prefer splitting on an inline "|" border glyph if one exists
  const pipeMatch = text.match(INLINE_PIPE_SPLIT_RE);
  let splitIdx = -1;
  let splitLen = 1;
  if (pipeMatch && pipeMatch.index !== undefined) {
    splitIdx = pipeMatch.index;
    splitLen = pipeMatch[0].length;
  } else {
    const targetIdx = ((vx - item.x0) / width) * text.length;
    let bestDist = Infinity;
    for (let i = 1; i < text.length - 1; i++) {
      if (text[i] === ' ') {
        const d = Math.abs(i - targetIdx);
        if (d < bestDist) {
          bestDist = d;
          splitIdx = i;
        }
      }
    }
  }

  if (splitIdx <= 0) return [item];

  const leftText = text
    .slice(0, splitIdx)
    .replace(EDGE_PIPE_RIGHT_RE, '')
    .trim();
  const rightText = text
    .slice(splitIdx + splitLen)
    .replace(EDGE_PIPE_LEFT_RE, '')
    .trim();

  if (!leftText || !rightText) return [item];

  const leftItem: CleanItem = {
    text: leftText,
    x0: item.x0,
    y0: item.y0,
    x1: Math.max(item.x0 + 4, vx - 2),
    y1: item.y1
  };
  const rightItem: CleanItem = {
    text: rightText,
    x0: Math.min(item.x1 - 4, vx + 2),
    y0: item.y0,
    x1: item.x1,
    y1: item.y1
  };

  return [
    ...splitItemAtVerticalLines(leftItem, crossing.slice(1)),
    ...splitItemAtVerticalLines(rightItem, crossing.slice(1))
  ];
}

function hasDividerBetween(
  dividers: number[],
  a: number,
  b: number,
  pad = 0
): boolean {
  const lo = Math.min(a, b) - pad;
  const hi = Math.max(a, b) + pad;
  for (const d of dividers) {
    if (d > lo && d < hi) return true;
  }
  return false;
}

function detectGeometricColumns(
  lineSpans: CellSpan[][],
  medianH: number
): ColumnBand[] {
  const allSpans = lineSpans.flat();
  if (allSpans.length === 0) return [];

  const multiSpanLines = lineSpans.filter((l) => l.length >= 2);
  // Prefer multi-column lines so a full-width centered title row doesn't collapse columns
  const seedLines = multiSpanLines.length >= 2 ? multiSpanLines : lineSpans;
  const seedSpans = seedLines.flat().sort((a, b) => a.x0 - b.x0);

  if (seedSpans.length === 0) return [];

  const gutterTolerance = Math.max(3, Math.min(8, medianH * 0.3));

  // Merge overlapping X-intervals across seed spans into initial bands
  const rawBands: Array<{ left: number; right: number }> = [];
  for (const s of seedSpans) {
    const last = rawBands[rawBands.length - 1];
    if (last && s.x0 <= last.right + gutterTolerance) {
      last.right = Math.max(last.right, s.x1);
    } else {
      rawBands.push({ left: s.x0, right: s.x1 });
    }
  }

  // Subdivide any band that receives 2+ spans from the same visual line (e.g. slight cross-row x overlap)
  const finalBands: ColumnBand[] = [];
  for (const band of rawBands) {
    const collidingLines = seedLines.filter((line) => {
      const inBand = line.filter(
        (s) => s.x1 > band.left && s.x0 < band.right
      );
      return inBand.length >= 2;
    });

    if (collidingLines.length === 0) {
      finalBands.push({
        left: band.left,
        right: band.right,
        center: (band.left + band.right) / 2
      });
      continue;
    }

    // Collect midpoints of horizontal gaps between colliding spans on the same line
    const gapMids: Array<{ pos: number; weight: number }> = [];
    for (const line of collidingLines) {
      const inBand = line
        .filter((s) => s.x1 > band.left && s.x0 < band.right)
        .sort((a, b) => a.x0 - b.x0);
      for (let i = 1; i < inBand.length; i++) {
        const gStart = inBand[i - 1].x1;
        const gEnd = inBand[i].x0;
        if (gEnd > gStart) {
          gapMids.push({ pos: (gStart + gEnd) / 2, weight: gEnd - gStart });
        }
      }
    }

    const splits = cluster1DPositions(
      gapMids,
      Math.max(16, Math.round(medianH * 1.4))
    ).filter((sx) => sx > band.left + 6 && sx < band.right - 6);

    if (splits.length === 0) {
      finalBands.push({
        left: band.left,
        right: band.right,
        center: (band.left + band.right) / 2
      });
    } else {
      const edges = [band.left, ...splits, band.right];
      for (let i = 0; i < edges.length - 1; i++) {
        finalBands.push({
          left: edges[i],
          right: edges[i + 1],
          center: (edges[i] + edges[i + 1]) / 2
        });
      }
    }
  }

  return finalBands;
}

function assignSpanToColumn(span: CellSpan, bands: ColumnBand[]): number {
  let bestCol = 0;
  let bestOverlap = -1;
  for (let c = 0; c < bands.length; c++) {
    const overlap =
      Math.min(span.x1, bands[c].right) - Math.max(span.x0, bands[c].left);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestCol = c;
    }
  }
  if (bestOverlap > 0) return bestCol;

  // Fallback: closest band edge/center
  const spanMid = (span.x0 + span.x1) / 2;
  let bestDist = Infinity;
  for (let c = 0; c < bands.length; c++) {
    const d = Math.min(
      Math.abs(span.x0 - bands[c].left),
      Math.abs(spanMid - bands[c].center)
    );
    if (d < bestDist) {
      bestDist = d;
      bestCol = c;
    }
  }
  return bestCol;
}

function computeWrapGapThreshold(
  gaps: number[],
  medianLineH: number
): number {
  const positive = gaps.filter((g) => g > 0).sort((a, b) => a - b);
  if (positive.length >= 3) {
    const minG = positive[0];
    const maxG = positive[positive.length - 1];
    if (maxG >= minG * 1.55) {
      // Find largest relative/absolute jump between sorted gaps (bimodal valley)
      let bestScore = -1;
      let splitMid = medianLineH * 0.9;
      for (let i = 0; i < positive.length - 1; i++) {
        const lo = positive[i];
        const hi = positive[i + 1];
        const jump = hi - lo;
        const ratio = hi / Math.max(1, lo);
        const score = jump * Math.min(3, ratio);
        if (score > bestScore) {
          bestScore = score;
          splitMid = (lo + hi) / 2;
        }
      }
      return Math.min(medianLineH * 1.25, splitMid);
    }
  }
  return medianLineH * 0.95;
}

/**
 * Clusters OCR regions into accurate table rows and columns for Excel / CSV export.
 * Works cleanly with both word-level and line-level OCR, multi-line wrapped cells,
 * right-aligned numbers, and optional visual grid lines detected from the image.
 */
export function extractTableFromPage(
  page: DocumentPage,
  grid?: DetectedTableGrid,
  mode: TableExtractMode = 'all'
): ExtractedTable {
  const hDividers = grid?.horizontalLines ?? [];
  const vDividers = grid?.verticalLines ?? [];

  // Stage 0: Filter deleted/empty/border-artifact regions and split bridged cells on vertical grid lines
  let cleanedItems: CleanItem[] = [];
  for (const r of page.regions) {
    if (r.deleted) continue;
    const raw = r.text.trim();
    if (!raw || BORDER_ARTIFACT_RE.test(raw)) continue;
    const text = raw
      .replace(EDGE_PIPE_LEFT_RE, '')
      .replace(EDGE_PIPE_RIGHT_RE, '')
      .trim();
    if (!text || BORDER_ARTIFACT_RE.test(text)) continue;

    const base: CleanItem = {
      text,
      x0: r.bbox.x,
      y0: r.bbox.y,
      x1: r.bbox.x + r.bbox.width,
      y1: r.bbox.y + r.bbox.height
    };
    const pieces = splitItemAtVerticalLines(base, vDividers);
    cleanedItems.push(...pieces);
  }

  if (cleanedItems.length === 0) {
    return { rows: [], columnCount: 0 };
  }

  // In 'tables-only' mode with a detected visual grid, keep only items inside the grid bounds
  if (
    mode === 'tables-only' &&
    grid?.bounds &&
    grid.horizontalLines.length >= 2
  ) {
    const pad = 6;
    const inside = cleanedItems.filter((it) => {
      const cy = (it.y0 + it.y1) / 2;
      const cx = (it.x0 + it.x1) / 2;
      return (
        cy >= grid.bounds!.top - pad &&
        cy <= grid.bounds!.bottom + pad &&
        cx >= grid.bounds!.left - pad &&
        cx <= grid.bounds!.right + pad
      );
    });
    if (inside.length >= 2) {
      cleanedItems = inside;
    }
  }

  const medianH = Math.max(
    10,
    median(cleanedItems.map((it) => Math.max(6, it.y1 - it.y0)))
  );

  // Stage 1: Group into visual horizontal text lines
  const sortedByY = cleanedItems
    .slice()
    .sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);

  const visualLines: VisualLine[] = [];
  for (const it of sortedByY) {
    const midY = (it.y0 + it.y1) / 2;
    const itH = Math.max(6, it.y1 - it.y0);
    let placed = false;

    for (const line of visualLines) {
      if (hasDividerBetween(hDividers, line.avgMidY, midY)) {
        continue;
      }
      const lineH = Math.max(6, line.bottom - line.top);
      const overlapY =
        Math.min(line.bottom, it.y1) - Math.max(line.top, it.y0);
      const minH = Math.min(lineH, itH);
      const tol = Math.max(8, Math.min(medianH, itH) * 0.55);

      if (overlapY >= minH * 0.35 || Math.abs(midY - line.avgMidY) <= tol) {
        line.items.push(it);
        line.top = Math.min(line.top, it.y0);
        line.bottom = Math.max(line.bottom, it.y1);
        const n = line.items.length;
        line.avgMidY = (line.avgMidY * (n - 1) + midY) / n;
        placed = true;
        break;
      }
    }

    if (!placed) {
      visualLines.push({
        items: [it],
        top: it.y0,
        bottom: it.y1,
        avgMidY: midY
      });
    }
  }

  visualLines.sort((a, b) => a.avgMidY - b.avgMidY);
  for (const line of visualLines) {
    line.items.sort((a, b) => a.x0 - b.x0);
  }

  // Stage 2: Merge horizontally adjacent words within each visual line into logical cell spans
  const allSmallGaps: number[] = [];
  for (const line of visualLines) {
    for (let i = 1; i < line.items.length; i++) {
      const prev = line.items[i - 1];
      const curr = line.items[i];
      const gap = curr.x0 - prev.x1;
      if (
        gap > 0 &&
        gap <= medianH * 1.1 &&
        !hasDividerBetween(vDividers, prev.x1, curr.x0, 3)
      ) {
        allSmallGaps.push(gap);
      }
    }
  }

  const typicalSpace =
    allSmallGaps.length >= 2 ? median(allSmallGaps) : medianH * 0.4;
  const mergeGapThreshold = Math.max(
    medianH * 1.12,
    Math.min(medianH * 1.6, typicalSpace * 2.6)
  );

  const lineSpans: CellSpan[][] = visualLines.map((line) => {
    const spans: CellSpan[] = [];
    for (const it of line.items) {
      const prev = spans[spans.length - 1];
      if (!prev) {
        spans.push({
          text: it.text,
          x0: it.x0,
          x1: it.x1,
          y0: it.y0,
          y1: it.y1
        });
        continue;
      }
      const gap = it.x0 - prev.x1;
      const crossedDivider = hasDividerBetween(vDividers, prev.x1, it.x0, 3);
      if (!crossedDivider && gap <= mergeGapThreshold) {
        prev.text = `${prev.text} ${it.text}`;
        prev.x1 = Math.max(prev.x1, it.x1);
        prev.y0 = Math.min(prev.y0, it.y0);
        prev.y1 = Math.max(prev.y1, it.y1);
      } else {
        spans.push({
          text: it.text,
          x0: it.x0,
          x1: it.x1,
          y0: it.y0,
          y1: it.y1
        });
      }
    }
    return spans;
  });

  let activeVisualLines = visualLines;
  let activeLineSpans = lineSpans;

  // In 'tables-only' mode without visual grid bounds, drop standalone single-span
  // title/footer paragraphs above or below the multi-column table block
  if (mode === 'tables-only' && !grid?.bounds) {
    const multiIndices = lineSpans
      .map((spans, idx) => (spans.length >= 2 ? idx : -1))
      .filter((idx) => idx >= 0);

    if (multiIndices.length >= 2) {
      const startIdx = multiIndices[0];
      let endIdx = multiIndices[multiIndices.length - 1];
      // Preserve immediate wrapped continuation line right beneath the final table row
      if (
        endIdx + 1 < visualLines.length &&
        visualLines[endIdx + 1].top - visualLines[endIdx].bottom <= medianH * 1.15
      ) {
        endIdx++;
      }
      activeVisualLines = visualLines.slice(startIdx, endIdx + 1);
      activeLineSpans = lineSpans.slice(startIdx, endIdx + 1);
    }
  }

  // Stage 3: Build column bands (preferring internal visual vertical dividers when present)
  const allSpans = activeLineSpans.flat();
  const minTextX = Math.min(...allSpans.map((s) => s.x0));
  const maxTextX = Math.max(...allSpans.map((s) => s.x1));
  const internalVDividers = vDividers.filter(
    (vx) => vx > minTextX + 8 && vx < maxTextX - 8
  );

  let columnBands: ColumnBand[];
  if (internalVDividers.length >= 1) {
    const edges = [minTextX - 10, ...internalVDividers, maxTextX + 10];
    const visualBands: ColumnBand[] = [];
    for (let i = 0; i < edges.length - 1; i++) {
      const left = edges[i];
      const right = edges[i + 1];
      // Check if this bordered column actually contains multiple borderless sub-columns
      const subLines = activeLineSpans
        .map((spans) =>
          spans.filter((s) => {
            const mid = (s.x0 + s.x1) / 2;
            return mid >= left && mid < right;
          })
        )
        .filter((spans) => spans.length > 0);
      if (subLines.length === 0) continue;

      const multiInside = subLines.filter((l) => l.length >= 2).length;
      if (multiInside >= 2) {
        visualBands.push(...detectGeometricColumns(subLines, medianH));
      } else {
        visualBands.push({ left, right, center: (left + right) / 2 });
      }
    }
    columnBands =
      visualBands.length > 0
        ? visualBands
        : detectGeometricColumns(activeLineSpans, medianH);
  } else {
    columnBands = detectGeometricColumns(activeLineSpans, medianH);
  }

  const colCount = Math.max(1, columnBands.length);

  // Build aligned visual rows
  interface VisualRow {
    cells: string[];
    top: number;
    bottom: number;
    midY: number;
  }

  const visualRows: VisualRow[] = activeVisualLines.map((line, idx) => {
    const cells = Array<string>(colCount).fill('');
    for (const span of activeLineSpans[idx]) {
      const col = assignSpanToColumn(span, columnBands);
      cells[col] = cells[col] ? `${cells[col]} ${span.text}` : span.text;
    }
    return {
      cells,
      top: line.top,
      bottom: line.bottom,
      midY: line.avgMidY
    };
  });

  // Stage 4: Merge wrapped multi-line cells into logical table rows
  const minTextY = visualRows[0].top;
  const maxTextY = visualRows[visualRows.length - 1].bottom;
  const internalHDividers = hDividers.filter(
    (hy) => hy > minTextY + 4 && hy < maxTextY - 4
  );

  // Use visual horizontal dividers if they separate at least 2 distinct rows of text
  const useVisualRowBands = internalHDividers.length >= 1;

  let mergedRows: string[][];

  if (useVisualRowBands) {
    const logical: VisualRow[] = [{ ...visualRows[0], cells: [...visualRows[0].cells] }];
    const topBound = grid?.bounds?.top ?? -Infinity;
    const bottomBound = grid?.bounds?.bottom ?? Infinity;

    for (let i = 1; i < visualRows.length; i++) {
      const curr = visualRows[i];
      const prev = logical[logical.length - 1];
      const insideGrid =
        prev.midY >= topBound - 6 && curr.midY <= bottomBound + 6;
      const separatedByBorder = hasDividerBetween(
        internalHDividers,
        prev.midY,
        curr.midY
      );

      if (insideGrid && !separatedByBorder) {
        for (let c = 0; c < colCount; c++) {
          if (curr.cells[c]) {
            prev.cells[c] = prev.cells[c]
              ? `${prev.cells[c]} ${curr.cells[c]}`
              : curr.cells[c];
          }
        }
        prev.bottom = Math.max(prev.bottom, curr.bottom);
        prev.midY = (prev.top + prev.bottom) / 2;
      } else {
        logical.push({ ...curr, cells: [...curr.cells] });
      }
    }
    mergedRows = logical.map((r) => r.cells);
  } else if (colCount >= 2 && visualRows.length >= 3) {
    // Borderless pure-geometry continuation-line merging
    const gaps: number[] = [];
    for (let i = 1; i < visualRows.length; i++) {
      gaps.push(visualRows[i].top - visualRows[i - 1].bottom);
    }
    const medianLineH = Math.max(
      10,
      median(visualRows.map((r) => Math.max(8, r.bottom - r.top)))
    );
    const wrapGapThreshold = computeWrapGapThreshold(gaps, medianLineH);

    // Check whether column 0 acts as a row-key anchor across primary rows
    const filledColCounts = visualRows.map(
      (r) => r.cells.filter((c) => c.length > 0).length
    );
    const maxColsFilled = Math.max(...filledColCounts);
    const primaryRows = visualRows.filter(
      (r) =>
        r.cells.filter((c) => c.length > 0).length >=
        Math.max(2, maxColsFilled - 1)
    );
    const col0KeyRate =
      primaryRows.length > 0
        ? primaryRows.filter((r) => r.cells[0].length > 0).length /
          primaryRows.length
        : 0;

    const logical: VisualRow[] = [
      { ...visualRows[0], cells: [...visualRows[0].cells] }
    ];

    for (let i = 1; i < visualRows.length; i++) {
      const curr = visualRows[i];
      const prev = logical[logical.length - 1];
      const gap = curr.top - prev.bottom;

      const currNonEmpty = curr.cells
        .map((v, idx) => (v ? idx : -1))
        .filter((idx) => idx >= 0);
      const prevNonEmptyCount = prev.cells.filter((v) => v.length > 0).length;

      const isSparse = currNonEmpty.length < prevNonEmptyCount;
      const allContinuePrev =
        currNonEmpty.length > 0 &&
        currNonEmpty.every((idx) => prev.cells[idx].length > 0);
      const col0EmptyOnCurr =
        col0KeyRate >= 0.6 && !curr.cells[0] && prev.cells[0].length > 0;
      const isTightGap = gap <= wrapGapThreshold;

      // Never merge a data row into the header unless it's a tight wrap continuation
      const canMerge =
        isSparse &&
        allContinuePrev &&
        (isTightGap || (col0EmptyOnCurr && gap <= medianLineH * 1.25));

      if (canMerge) {
        for (const c of currNonEmpty) {
          prev.cells[c] = `${prev.cells[c]} ${curr.cells[c]}`;
        }
        prev.bottom = Math.max(prev.bottom, curr.bottom);
        prev.midY = (prev.top + prev.bottom) / 2;
      } else {
        logical.push({ ...curr, cells: [...curr.cells] });
      }
    }
    mergedRows = logical.map((r) => r.cells);
  } else {
    mergedRows = visualRows.map((r) => r.cells);
  }

  return { rows: mergedRows, columnCount: colCount };
}

/**
 * Inspects a page's rendered image on an off-screen canvas and returns detected
 * horizontal/vertical table borders scaled back into page coordinates.
 */
export async function detectTableGridFromPageImage(
  page: DocumentPage
): Promise<DetectedTableGrid | undefined> {
  if (!page.currentDataUrl || page.regions.length === 0) {
    return undefined;
  }

  try {
    const img = await loadImage(page.currentDataUrl);
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height, 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);

    const active = page.regions.filter((r) => !r.deleted && r.text.trim().length > 0);
    const sx = w / Math.max(1, page.width || img.width);
    const sy = h / Math.max(1, page.height || img.height);

    const regionBounds =
      active.length > 0
        ? {
            left: Math.min(...active.map((r) => r.bbox.x)) * sx,
            top: Math.min(...active.map((r) => r.bbox.y)) * sy,
            right: Math.max(...active.map((r) => r.bbox.x + r.bbox.width)) * sx,
            bottom: Math.max(...active.map((r) => r.bbox.y + r.bbox.height)) * sy
          }
        : undefined;

    const scaledGrid = detectTableGridFromImageData(
      imgData.data,
      w,
      h,
      regionBounds
    );

    const invX = (page.width || img.width) / w;
    const invY = (page.height || img.height) / h;

    return {
      horizontalLines: scaledGrid.horizontalLines.map((y) => Math.round(y * invY)),
      verticalLines: scaledGrid.verticalLines.map((x) => Math.round(x * invX)),
      bounds: scaledGrid.bounds
        ? {
            left: Math.round(scaledGrid.bounds.left * invX),
            top: Math.round(scaledGrid.bounds.top * invY),
            right: Math.round(scaledGrid.bounds.right * invX),
            bottom: Math.round(scaledGrid.bounds.bottom * invY)
          }
        : undefined
    };
  } catch {
    return undefined;
  }
}

/**
 * Browser-aware table extractor that also inspects `page.currentDataUrl` for
 * visible horizontal/vertical table borders and row shading before aligning OCR text.
 * Falls back cleanly to pure geometry when no image or canvas is available.
 */
export async function extractTableFromPageAsync(
  page: DocumentPage,
  mode: TableExtractMode = 'all'
): Promise<ExtractedTable> {
  if (!page.currentDataUrl || page.regions.length === 0) {
    return extractTableFromPage(page, undefined, mode);
  }
  const grid = await detectTableGridFromPageImage(page);
  return extractTableFromPage(page, grid, mode);
}

export function tableToTsv(table: ExtractedTable): string {
  const esc = (cell: string) => {
    const clean = cell.replace(/\t|\r|\n/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (clean.includes('"')) {
      return `"${clean.replace(/"/g, '""')}"`;
    }
    return clean;
  };
  return table.rows.map((row) => row.map(esc).join('\t')).join('\n');
}

export function tableToCsv(table: ExtractedTable): string {
  const esc = (cell: string) => {
    const clean = cell.replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ').trim();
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
