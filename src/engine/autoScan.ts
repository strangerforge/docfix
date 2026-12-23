import { AutoScanMode, Point2D, QuadCorners } from '../types';
import { loadImage } from './filters';

/**
 * Solves an 8x8 linear system (Gaussian elimination with partial pivoting)
 * to compute a 3x3 projective homography matrix mapping dst(u,v) -> src(x,y).
 */
function computeHomography(
  srcPts: [Point2D, Point2D, Point2D, Point2D],
  dstPts: [Point2D, Point2D, Point2D, Point2D]
): Float64Array | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(A[pivot][col]) < 1e-9) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];

    const div = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= div;
    b[col] /= div;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
      b[row] -= factor * b[col];
    }
  }

  return new Float64Array([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1]);
}

function intersectLines(
  p1: Point2D,
  p2: Point2D,
  q1: Point2D,
  q2: Point2D
): Point2D | null {
  const a1 = p2.y - p1.y;
  const b1 = p1.x - p2.x;
  const c1 = a1 * p1.x + b1 * p1.y;

  const a2 = q2.y - q1.y;
  const b2 = q1.x - q2.x;
  const c2 = a2 * q1.x + b2 * q1.y;

  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-6) return null;
  return {
    x: (b2 * c1 - b1 * c2) / det,
    y: (a1 * c2 - a2 * c1) / det
  };
}

interface FittedEdge {
  line: [Point2D, Point2D];
  slope: number;
  intercept: number;
  inlierRatio: number;
}

function makeEdgeFromSlopeIntercept(
  slope: number,
  intercept: number,
  horizontal: boolean
): [Point2D, Point2D] {
  return horizontal
    ? [
        { x: 0, y: intercept },
        { x: 1000, y: slope * 1000 + intercept }
      ]
    : [
        { x: intercept, y: 0 },
        { x: slope * 1000 + intercept, y: 1000 }
      ];
}

function fitEdgeLine(points: Point2D[], horizontal: boolean): FittedEdge | null {
  if (points.length < 8) return null;
  const n = points.length;

  const getInd = (p: Point2D) => (horizontal ? p.x : p.y);
  const getDep = (p: Point2D) => (horizontal ? p.y : p.x);

  const minInd = getInd(points[0]);
  const maxInd = getInd(points[n - 1]);
  const span = Math.abs(maxInd - minInd);
  if (span < 20) return null;

  const maxSlope = 0.35; // ~19 deg max tilt from axis
  const tol = 2.6;

  let bestInliers = -1;
  let bestScore = Infinity;
  let bestM = 0;
  let bestC = 0;

  // Deterministic RANSAC over evenly-spaced sample indices
  const sampleCount = Math.min(n, 28);
  const step = Math.max(1, Math.floor(n / sampleCount));
  for (let i = 0; i < n; i += step) {
    const x1 = getInd(points[i]);
    const y1 = getDep(points[i]);
    for (let j = i + step; j < n; j += step) {
      const x2 = getInd(points[j]);
      const y2 = getDep(points[j]);
      const dx = x2 - x1;
      if (Math.abs(dx) < span * 0.2) continue;
      const m = (y2 - y1) / dx;
      if (Math.abs(m) > maxSlope) continue;
      const c = y1 - m * x1;

      let inliers = 0;
      let errSum = 0;
      for (let k = 0; k < n; k++) {
        const err = Math.abs(getDep(points[k]) - (m * getInd(points[k]) + c));
        if (err <= tol) {
          inliers++;
          errSum += err;
        }
      }
      if (inliers > bestInliers || (inliers === bestInliers && errSum < bestScore)) {
        bestInliers = inliers;
        bestScore = errSum;
        bestM = m;
        bestC = c;
      }
    }
  }

  if (bestInliers < 6) return null;

  // Refit OLS on consensus inliers
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  let count = 0;
  for (const pt of points) {
    const ind = getInd(pt);
    const dep = getDep(pt);
    if (Math.abs(dep - (bestM * ind + bestC)) <= tol * 1.25) {
      sumX += ind;
      sumY += dep;
      sumXX += ind * ind;
      sumXY += ind * dep;
      count++;
    }
  }
  if (count < 6) return null;
  const denom = count * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-6) return null;
  const m2 = (count * sumXY - sumX * sumY) / denom;
  if (Math.abs(m2) > maxSlope) return null;
  const c2 = (sumY - m2 * sumX) / count;

  return {
    line: makeEdgeFromSlopeIntercept(m2, c2, horizontal),
    slope: m2,
    intercept: c2,
    inlierRatio: count / n
  };
}

function morphOpenMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const eroded = new Uint8Array(w * h);
  const dilated = new Uint8Array(w * h);

  // Erode H then V
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let ok = 1;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k++) {
        if (mask[row + k] === 0) {
          ok = 0;
          break;
        }
      }
      tmp[row + x] = ok;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let ok = 1;
      for (let k = y0; k <= y1; k++) {
        if (tmp[k * w + x] === 0) {
          ok = 0;
          break;
        }
      }
      eroded[y * w + x] = ok;
    }
  }

  // Dilate H then V
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let ok = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k++) {
        if (eroded[row + k] === 1) {
          ok = 1;
          break;
        }
      }
      tmp[row + x] = ok;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let ok = 0;
      for (let k = y0; k <= y1; k++) {
        if (tmp[k * w + x] === 1) {
          ok = 1;
          break;
        }
      }
      dilated[y * w + x] = ok;
    }
  }
  return dilated;
}

function cornerAngleDeg(prev: Point2D, corner: Point2D, next: Point2D): number {
  const ax = prev.x - corner.x;
  const ay = prev.y - corner.y;
  const bx = next.x - corner.x;
  const by = next.y - corner.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-3 || lb < 1e-3) return 0;
  const cosVal = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  return (Math.acos(cosVal) * 180) / Math.PI;
}

/**
 * Detects whether the photo shows a paper document resting on a darker/colored
 * surface (like a desk) and returns its 4 perspective corners [TL, TR, BR, BL]
 * in original image coordinates, or null if the image is already a full-bleed
 * document / PDF page.
 */
function detectDocumentQuad(
  img: HTMLImageElement | HTMLCanvasElement,
  maxSmall: number = 560,
  minAreaRatio: number = 0.25
): [Point2D, Point2D, Point2D, Point2D] | null {
  const srcW = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
  const srcH = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
  if (srcW < 40 || srcH < 40) return null;

  const scale = Math.min(1, maxSmall / Math.max(srcW, srcH));
  const w = Math.max(60, Math.round(srcW * scale));
  const h = Math.max(60, Math.round(srcH * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const scores = new Float32Array(w * h);
  const centerScores: number[] = [];
  const edgeScores: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const score = lum - chroma * 0.9;
      scores[y * w + x] = score;

      if (x > w * 0.25 && x < w * 0.75 && y > h * 0.25 && y < h * 0.75) {
        centerScores.push(score);
      }
      if (x < 6 || x >= w - 6 || y < 6 || y >= h - 6) {
        edgeScores.push(score);
      }
    }
  }

  centerScores.sort((a, b) => a - b);
  edgeScores.sort((a, b) => a - b);
  const centerMedian = centerScores[Math.floor(centerScores.length * 0.5)] ?? 150;
  const edgeLow = edgeScores[Math.floor(edgeScores.length * 0.2)] ?? centerMedian;

  // Require genuine background (desk/table) along AT LEAST 2 full outer borders,
  // AND check outer border strips so full-bleed / two-page framed documents (like open ruhsat)
  // are never falsely cropped.
  let deskBorderCount = 0;
  const borderChecks = [
    // top strip
    () => {
      let dark = 0;
      for (let x = 0; x < w; x += 2) {
        if (scores[2 * w + x] < centerMedian - 28) dark++;
      }
      return dark / (w / 2) > 0.55;
    },
    // bottom strip
    () => {
      let dark = 0;
      for (let x = 0; x < w; x += 2) {
        if (scores[(h - 3) * w + x] < centerMedian - 28) dark++;
      }
      return dark / (w / 2) > 0.55;
    },
    // left strip
    () => {
      let dark = 0;
      for (let y = 0; y < h; y += 2) {
        if (scores[y * w + 2] < centerMedian - 28) dark++;
      }
      return dark / (h / 2) > 0.55;
    },
    // right strip
    () => {
      let dark = 0;
      for (let y = 0; y < h; y += 2) {
        if (scores[y * w + (w - 3)] < centerMedian - 28) dark++;
      }
      return dark / (h / 2) > 0.55;
    }
  ];
  for (const chk of borderChecks) {
    if (chk()) deskBorderCount++;
  }

  if (centerMedian - edgeLow < 26 || deskBorderCount < 2) {
    return null;
  }

  const thresh = (centerMedian + edgeLow) * 0.5;
  const rawMask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    rawMask[i] = scores[i] >= thresh ? 1 : 0;
  }
  const mask = morphOpenMask(rawMask, w, h, 2);

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestPixels: number[] = [];
  let secondBestLen = 0;

  for (let i = 0; i < w * h; i++) {
    if (mask[i] === 0 || visited[i] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    const comp: number[] = [];

    while (head < tail) {
      const cur = queue[head++];
      comp.push(cur);
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (cx > 0 && mask[cur - 1] === 1 && !visited[cur - 1]) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (cx < w - 1 && mask[cur + 1] === 1 && !visited[cur + 1]) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (cy > 0 && mask[cur - w] === 1 && !visited[cur - w]) {
        visited[cur - w] = 1;
        queue[tail++] = cur - w;
      }
      if (cy < h - 1 && mask[cur + w] === 1 && !visited[cur + w]) {
        visited[cur + w] = 1;
        queue[tail++] = cur + w;
      }
    }

    if (comp.length > bestPixels.length) {
      secondBestLen = bestPixels.length;
      bestPixels = comp;
    } else if (comp.length > secondBestLen) {
      secondBestLen = comp.length;
    }
  }

  // If there is a second large paper page (e.g. left & right pages of an open ruhsat/booklet
  // separated by a dark center fold), NEVER crop only one half!
  if (secondBestLen > bestPixels.length * 0.35) {
    return null;
  }

  const areaRatio = bestPixels.length / (w * h);
  if (areaRatio < minAreaRatio || areaRatio > 0.94) {
    return null;
  }

  const paperMask = new Uint8Array(w * h);
  for (const idx of bestPixels) paperMask[idx] = 1;

  const topPts: Point2D[] = [];
  const botPts: Point2D[] = [];
  const leftPts: Point2D[] = [];
  const rightPts: Point2D[] = [];

  for (let x = Math.round(w * 0.14); x <= Math.round(w * 0.86); x += 2) {
    for (let y = 0; y < h; y++) {
      if (paperMask[y * w + x] === 1) {
        topPts.push({ x, y });
        break;
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      if (paperMask[y * w + x] === 1) {
        botPts.push({ x, y });
        break;
      }
    }
  }

  for (let y = Math.round(h * 0.14); y <= Math.round(h * 0.86); y += 2) {
    for (let x = 0; x < w; x++) {
      if (paperMask[y * w + x] === 1) {
        leftPts.push({ x, y });
        break;
      }
    }
    for (let x = w - 1; x >= 0; x--) {
      if (paperMask[y * w + x] === 1) {
        rightPts.push({ x, y });
        break;
      }
    }
  }

  let topFit = fitEdgeLine(topPts, true);
  let botFit = fitEdgeLine(botPts, true);
  let leftFit = fitEdgeLine(leftPts, false);
  let rightFit = fitEdgeLine(rightPts, false);

  if (!topFit || !botFit || !leftFit || !rightFit) return null;

  // If one edge of an opposite pair has poor consensus while the opposite edge is clean,
  // snap the noisy edge's slope to its opposite edge so glare/touching objects cannot skew it.
  const snapWeakEdge = (
    weak: FittedEdge,
    strong: FittedEdge,
    pts: Point2D[],
    horizontal: boolean,
    preferMin: boolean
  ): FittedEdge => {
    const vals = pts
      .map((p) => (horizontal ? p.y - strong.slope * p.x : p.x - strong.slope * p.y))
      .sort((a, b) => a - b);
    const idx = preferMin
      ? Math.floor(vals.length * 0.15)
      : Math.floor(vals.length * 0.85);
    const c = vals[Math.max(0, Math.min(vals.length - 1, idx))];
    return {
      line: makeEdgeFromSlopeIntercept(strong.slope, c, horizontal),
      slope: strong.slope,
      intercept: c,
      inlierRatio: weak.inlierRatio
    };
  };

  if (Math.abs(topFit.slope - botFit.slope) > 0.12) {
    if (topFit.inlierRatio >= 0.65 && botFit.inlierRatio < topFit.inlierRatio - 0.1) {
      botFit = snapWeakEdge(botFit, topFit, botPts, true, false);
    } else if (botFit.inlierRatio >= 0.65 && topFit.inlierRatio < botFit.inlierRatio - 0.1) {
      topFit = snapWeakEdge(topFit, botFit, topPts, true, true);
    }
  }
  if (Math.abs(leftFit.slope - rightFit.slope) > 0.12) {
    if (leftFit.inlierRatio >= 0.65 && rightFit.inlierRatio < leftFit.inlierRatio - 0.1) {
      rightFit = snapWeakEdge(rightFit, leftFit, rightPts, false, false);
    } else if (rightFit.inlierRatio >= 0.65 && leftFit.inlierRatio < rightFit.inlierRatio - 0.1) {
      leftFit = snapWeakEdge(leftFit, rightFit, leftPts, false, true);
    }
  }

  // Opposite edges must still be reasonably parallel
  if (
    Math.abs(topFit.slope - botFit.slope) > 0.16 ||
    Math.abs(leftFit.slope - rightFit.slope) > 0.16
  ) {
    return null;
  }

  const tlRaw = intersectLines(topFit.line[0], topFit.line[1], leftFit.line[0], leftFit.line[1]);
  const trRaw = intersectLines(topFit.line[0], topFit.line[1], rightFit.line[0], rightFit.line[1]);
  const brRaw = intersectLines(botFit.line[0], botFit.line[1], rightFit.line[0], rightFit.line[1]);
  const blRaw = intersectLines(botFit.line[0], botFit.line[1], leftFit.line[0], leftFit.line[1]);

  if (!tlRaw || !trRaw || !brRaw || !blRaw) return null;

  // Reject wildly out-of-bounds intersections before clamping
  const marginX = w * 0.08;
  const marginY = h * 0.08;
  for (const pt of [tlRaw, trRaw, brRaw, blRaw]) {
    if (pt.x < -marginX || pt.x > w + marginX || pt.y < -marginY || pt.y > h + marginY) {
      return null;
    }
  }

  // Strict rectangularity check: all 4 interior angles must be 75°..105°
  const rawQuad = [tlRaw, trRaw, brRaw, blRaw];
  for (let i = 0; i < 4; i++) {
    const prev = rawQuad[(i + 3) % 4];
    const curr = rawQuad[i];
    const next = rawQuad[(i + 1) % 4];
    const ang = cornerAngleDeg(prev, curr, next);
    if (ang < 75 || ang > 105) {
      return null;
    }
  }

  const clampPt = (p: Point2D): Point2D => ({
    x: Math.max(0, Math.min(srcW - 1, p.x / scale)),
    y: Math.max(0, Math.min(srcH - 1, p.y / scale))
  });

  const quad: [Point2D, Point2D, Point2D, Point2D] = [
    clampPt(tlRaw),
    clampPt(trRaw),
    clampPt(brRaw),
    clampPt(blRaw)
  ];

  // Gentle 0.8% inset keeps spacious, symmetric CamScanner-like margins around tables while
  // cleanBorderRimBuffer eliminates any residual outer-edge desk slivers to pure #FFFFFF
  const qCx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const qCy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  for (let i = 0; i < 4; i++) {
    quad[i] = {
      x: quad[i].x + (qCx - quad[i].x) * 0.008,
      y: quad[i].y + (qCy - quad[i].y) * 0.008
    };
  }

  const topW = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
  const botW = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
  const leftH = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
  const rightH = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);

  if (topW < srcW * 0.35 || leftH < srcH * 0.35) return null;
  if (Math.min(topW, botW) / Math.max(topW, botW) < 0.8) return null;
  if (Math.min(leftH, rightH) / Math.max(leftH, rightH) < 0.8) return null;

  return quad;
}

/**
 * Multiplies two 3x3 row-major homography matrices (A * B) and normalizes H[8] = 1.
 */
export function composeHomography3x3(
  a: Float64Array,
  b: Float64Array
): Float64Array {
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r++) {
    const r3 = r * 3;
    for (let c = 0; c < 3; c++) {
      out[r3 + c] =
        a[r3] * b[c] + a[r3 + 1] * b[3 + c] + a[r3 + 2] * b[6 + c];
    }
  }
  const norm = Math.abs(out[8]) > 1e-12 ? out[8] : 1;
  for (let i = 0; i < 9; i++) out[i] /= norm;
  return out;
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  quad: [Point2D, Point2D, Point2D, Point2D] | null
): { dstW: number; dstH: number; upscaleFactor: number } {
  let rawW = srcW;
  let rawH = srcH;
  if (quad) {
    const [tl, tr, br, bl] = quad;
    const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);
    rawW = Math.max(200, Math.round((topW + botW) / 2));
    rawH = Math.max(200, Math.round((leftH + rightH) / 2));
    // Gently restore true A4 proportion (0.7071) when perspective foreshortening slightly
    // narrows/widens a portrait A4 sheet (leaves narrow receipts <0.63 and wide/landscape untouched)
    const ratio = rawW / rawH;
    if (ratio >= 0.64 && ratio <= 0.76) {
      rawW = Math.round(rawH * 0.7071);
    }
  }

  const minLongEdge = 2480;
  const maxLongEdge = 3300;
  const curLong = Math.max(rawW, rawH);
  const scaleOut =
    curLong < minLongEdge
      ? Math.min(2.6, minLongEdge / curLong)
      : curLong > maxLongEdge
      ? maxLongEdge / curLong
      : 1;

  return {
    dstW: Math.round(rawW * scaleOut),
    dstH: Math.round(rawH * scaleOut),
    upscaleFactor: Math.max(1, scaleOut)
  };
}

export interface DewarpAxisModel {
  axisMid: number;
  axisHalf: number;
  crossMid: number;
  crossHalf: number;
  /** dx (or dy) = (a1 + b1 * nCross) * t + (a2 + b2 * nCross) * (t^2 - 1/3) */
  a1: number;
  b1: number;
  a2: number;
  b2: number;
  maxShift: number;
}

export interface ContentDewarpField {
  x?: DewarpAxisModel;
  y?: DewarpAxisModel;
}

function softClampNorm(t: number, limit: number = 1.18): number {
  const abs = Math.abs(t);
  if (abs <= 1) return t;
  const excess = abs - 1;
  const margin = limit - 1;
  return (t < 0 ? -1 : 1) * (1 + margin * Math.tanh(excess / margin));
}

export function evalDewarpAxis(
  model: DewarpAxisModel,
  alongCoord: number,
  crossCoord: number
): number {
  const t = softClampNorm((alongCoord - model.axisMid) / Math.max(1, model.axisHalf));
  const nc = softClampNorm((crossCoord - model.crossMid) / Math.max(1, model.crossHalf), 1.12);
  const p2 = t * t - 1 / 3;
  const shift = (model.a1 + model.b1 * nc) * t + (model.a2 + model.b2 * nc) * p2;
  if (shift > model.maxShift) return model.maxShift;
  if (shift < -model.maxShift) return -model.maxShift;
  return shift;
}

function solveSmallLinearSystem(mat: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const A = mat.map((r) => r.slice());
  const b = rhs.slice();
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    if (Math.abs(A[pivot][col]) < 1e-9) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    const div = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= div;
    b[col] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = A[row][col];
      for (let j = col; j < n; j++) A[row][j] -= f * A[col][j];
      b[row] -= f * b[col];
    }
  }
  return b;
}

/**
 * Fits a smooth 4-DOF bilinear-quadratic dewarp surface from traced curved table/border lines
 * using iteratively reweighted least squares (Huber loss). Eliminates residual tilt,
 * trapezoidal keystone, pincushion/barrel lens curvature, and gentle paper bowing.
 */
export function fitDewarpAxisFromCurves(
  curves: Array<Array<{ along: number; cross: number }>>,
  axisMin: number,
  axisMax: number,
  crossMin: number,
  crossMax: number,
  maxShift: number,
  minPeakShift: number = 0.55
): DewarpAxisModel | null {
  const axisSpan = axisMax - axisMin;
  const crossSpan = crossMax - crossMin;
  if (axisSpan < 36 || crossSpan < 24) return null;
  const axisMid = (axisMin + axisMax) / 2;
  const axisHalf = axisSpan / 2;
  const crossMid = (crossMin + crossMax) / 2;
  const crossHalf = crossSpan / 2;

  interface ValidCurve {
    refCross: number;
    pts: Array<{ t: number; delta: number }>;
  }
  const valid: ValidCurve[] = [];

  for (const raw of curves) {
    if (raw.length < 14) continue;
    const sampleT = raw.map((p) => (p.along - axisMid) / axisHalf);
    const sampleC = raw.map((p) => p.cross);
    const wts = new Float64Array(raw.length).fill(1);
    let coeffs: number[] | null = null;
    const huberDelta = 0.65;

    for (let iter = 0; iter < 6; iter++) {
      const M = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0]
      ];
      const rhs = [0, 0, 0];
      for (let i = 0; i < raw.length; i++) {
        const w = wts[i];
        const t = sampleT[i];
        const p2 = t * t - 1 / 3;
        const b = [1, t, p2];
        const y = sampleC[i];
        for (let r = 0; r < 3; r++) {
          rhs[r] += w * b[r] * y;
          for (let c = 0; c < 3; c++) M[r][c] += w * b[r] * b[c];
        }
      }
      M[1][1] += 1e-4;
      M[2][2] += 1e-4;
      coeffs = solveSmallLinearSystem(M, rhs);
      if (!coeffs) break;
      for (let i = 0; i < raw.length; i++) {
        const t = sampleT[i];
        const pred = coeffs[0] + coeffs[1] * t + coeffs[2] * (t * t - 1 / 3);
        const err = Math.abs(sampleC[i] - pred);
        wts[i] = err <= huberDelta ? 1 : huberDelta / err;
      }
    }
    if (!coeffs) continue;
    const [c0, c1, c2] = coeffs;
    if (Math.abs(c1) > maxShift * 1.15 || Math.abs(c2) > maxShift * 1.15) continue;

    const inliers: Array<{ t: number; delta: number }> = [];
    let sqErr = 0;
    for (let i = 0; i < raw.length; i++) {
      const t = sampleT[i];
      const pred = c0 + c1 * t + c2 * (t * t - 1 / 3);
      const err = sampleC[i] - pred;
      if (Math.abs(err) <= 1.05) {
        inliers.push({ t, delta: sampleC[i] - c0 });
        sqErr += err * err;
      }
    }
    const inlierRatio = inliers.length / raw.length;
    const rms = inliers.length > 0 ? Math.sqrt(sqErr / inliers.length) : Infinity;
    if (inliers.length >= 12 && inlierRatio >= 0.7 && rms <= 0.78) {
      valid.push({ refCross: c0, pts: inliers });
    }
  }

  if (valid.length === 0) return null;

  let minRef = Infinity;
  let maxRef = -Infinity;
  for (const v of valid) {
    if (v.refCross < minRef) minRef = v.refCross;
    if (v.refCross > maxRef) maxRef = v.refCross;
  }
  const useCrossVariation = valid.length >= 2 && maxRef - minRef >= crossSpan * 0.32;
  if (!useCrossVariation && valid.length === 1 && valid[0].pts.length < 22) {
    return null;
  }

  interface Sample {
    t: number;
    nc: number;
    p2: number;
    delta: number;
    baseW: number;
  }
  const samples: Sample[] = [];
  for (const v of valid) {
    const nc = (v.refCross - crossMid) / crossHalf;
    // Equalize influence per traced line so short/long spacing cannot drown out outer borders
    const baseW = 1 / v.pts.length;
    for (const pt of v.pts) {
      samples.push({ t: pt.t, nc, p2: pt.t * pt.t - 1 / 3, delta: pt.delta, baseW });
    }
  }

  let a1 = 0;
  let b1 = 0;
  let a2 = 0;
  let b2 = 0;
  const rw = new Float64Array(samples.length).fill(1);
  const deltaHuber = 0.65;

  for (let iter = 0; iter < 6; iter++) {
    if (useCrossVariation) {
      const M = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
      const rhs = [0, 0, 0, 0];
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const w = s.baseW * rw[i];
        const phi = [s.t, s.nc * s.t, s.p2, s.nc * s.p2];
        for (let r = 0; r < 4; r++) {
          rhs[r] += w * phi[r] * s.delta;
          for (let c = 0; c < 4; c++) M[r][c] += w * phi[r] * phi[c];
        }
      }
      const reg = 0.0025;
      for (let d = 0; d < 4; d++) M[d][d] += reg;
      const sol = solveSmallLinearSystem(M, rhs);
      if (!sol) return null;
      [a1, b1, a2, b2] = sol;
    } else {
      const M = [
        [0, 0],
        [0, 0]
      ];
      const rhs = [0, 0];
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const w = s.baseW * rw[i];
        const phi = [s.t, s.p2];
        for (let r = 0; r < 2; r++) {
          rhs[r] += w * phi[r] * s.delta;
          for (let c = 0; c < 2; c++) M[r][c] += w * phi[r] * phi[c];
        }
      }
      M[0][0] += 0.0025;
      M[1][1] += 0.0025;
      const sol = solveSmallLinearSystem(M, rhs);
      if (!sol) return null;
      a1 = sol[0];
      a2 = sol[1];
      b1 = 0;
      b2 = 0;
    }

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const pred = (a1 + b1 * s.nc) * s.t + (a2 + b2 * s.nc) * s.p2;
      const err = Math.abs(s.delta - pred);
      rw[i] = err <= deltaHuber ? 1 : deltaHuber / err;
    }
  }

  let beforeSq = 0;
  let afterSq = 0;
  let wSum = 0;
  let peakShift = 0;
  for (const s of samples) {
    const pred = (a1 + b1 * s.nc) * s.t + (a2 + b2 * s.nc) * s.p2;
    beforeSq += s.baseW * s.delta * s.delta;
    const rem = s.delta - pred;
    afterSq += s.baseW * rem * rem;
    wSum += s.baseW;
    if (Math.abs(pred) > peakShift) peakShift = Math.abs(pred);
  }
  const beforeRms = Math.sqrt(beforeSq / Math.max(1e-9, wSum));
  const afterRms = Math.sqrt(afterSq / Math.max(1e-9, wSum));

  if (peakShift < minPeakShift || peakShift > maxShift * 1.15) return null;
  if (afterRms >= beforeRms * 0.84) return null;

  return { axisMid, axisHalf, crossMid, crossHalf, a1, b1, a2, b2, maxShift };
}

/**
 * Warps a source image into `dstW x dstH` via a single 3x3 homography (plus optional
 * smooth non-linear dewarp field) using Catmull-Rom bicubic interpolation for crisp,
 * geometrically straight typography and table lines with zero double-resampling blur.
 */
function warpWithHomographyBicubic(
  img: HTMLImageElement,
  H: Float64Array,
  dstW: number,
  dstH: number,
  oobFill: [number, number, number] = [255, 255, 255],
  dewarp?: ContentDewarpField | null,
  upscaleFactor: number = 1
): HTMLCanvasElement {
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0);
  const srcData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height).data;
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = dstW;
  outCanvas.height = dstH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true })!;
  const outImg = outCtx.createImageData(dstW, dstH);
  const dst = outImg.data;

  const h0 = H[0],
    h1 = H[1],
    h2 = H[2],
    h3 = H[3],
    h4 = H[4],
    h5 = H[5],
    h6 = H[6],
    h7 = H[7],
    h8 = H[8];
  const swMax = sw - 1;
  const shMax = sh - 1;
  const fr = oobFill[0];
  const fg = oobFill[1];
  const fb = oobFill[2];

  const dewarpX = dewarp?.x ?? null;
  const dewarpY = dewarp?.y ?? null;

  // Blend smoothly from razor-sharp Catmull-Rom (B=0, C=0.5) at native 1:1 resolution
  // to anti-ringing Mitchell-Netravali (B=0.30, C=0.35, B+2C=1) when upscaling lower-res shots,
  // eliminating periodic stair-step modulation along tilted 1px lines and double borders.
  const uBlend = Math.max(0, Math.min(1, (upscaleFactor - 1.15) / 0.85));
  const bicB = 0.3 * uBlend;
  const bicC = 0.5 - 0.15 * uBlend;
  const p3 = (12 - 9 * bicB - 6 * bicC) / 6;
  const p2 = (-18 + 12 * bicB + 6 * bicC) / 6;
  const p0 = (6 - 2 * bicB) / 6;
  const q3 = (-bicB - 6 * bicC) / 6;
  const q2 = (6 * bicB + 30 * bicC) / 6;
  const q1 = (-12 * bicB - 48 * bicC) / 6;
  const q0 = (8 * bicB + 24 * bicC) / 6;

  for (let v = 0; v < dstH; v++) {
    const vH1 = h1 * v + h2;
    const vH4 = h4 * v + h5;
    const vH7 = h7 * v + h8;
    const rowOff = v * dstW;

    for (let u = 0; u < dstW; u++) {
      let denom: number;
      let sx: number;
      let sy: number;
      if (dewarpX || dewarpY) {
        const uu = dewarpX ? u + evalDewarpAxis(dewarpX, v, u) : u;
        const vv = dewarpY ? v + evalDewarpAxis(dewarpY, u, v) : v;
        denom = h6 * uu + h7 * vv + h8;
        sx = (h0 * uu + h1 * vv + h2) / denom;
        sy = (h3 * uu + h4 * vv + h5) / denom;
      } else {
        denom = h6 * u + vH7;
        sx = (h0 * u + vH1) / denom;
        sy = (h3 * u + vH4) / denom;
      }
      const dIdx = (rowOff + u) * 4;

      if (sx < -0.5 || sx > sw - 0.5 || sy < -0.5 || sy > sh - 0.5) {
        dst[dIdx] = fr;
        dst[dIdx + 1] = fg;
        dst[dIdx + 2] = fb;
        dst[dIdx + 3] = 255;
        continue;
      }

      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      const fx = sx - ix;
      const fy = sy - iy;

      // Scale-adaptive Cardinal / Mitchell-Netravali cubic weights (B + 2C = 1 -> exact sum = 1)
      const dx0 = 1 + fx;
      const dx2 = 1 - fx;
      const dx3 = 2 - fx;
      const wx0 = ((q3 * dx0 + q2) * dx0 + q1) * dx0 + q0;
      const wx1 = (p3 * fx + p2) * fx * fx + p0;
      const wx2 = (p3 * dx2 + p2) * dx2 * dx2 + p0;
      const wx3 = ((q3 * dx3 + q2) * dx3 + q1) * dx3 + q0;

      const dy0 = 1 + fy;
      const dy2 = 1 - fy;
      const dy3 = 2 - fy;
      const wy0 = ((q3 * dy0 + q2) * dy0 + q1) * dy0 + q0;
      const wy1 = (p3 * fy + p2) * fy * fy + p0;
      const wy2 = (p3 * dy2 + p2) * dy2 * dy2 + p0;
      const wy3 = ((q3 * dy3 + q2) * dy3 + q1) * dy3 + q0;

      const x0 = ix - 1 < 0 ? 0 : ix - 1 > swMax ? swMax : ix - 1;
      const x1 = ix < 0 ? 0 : ix > swMax ? swMax : ix;
      const x2 = ix + 1 < 0 ? 0 : ix + 1 > swMax ? swMax : ix + 1;
      const x3 = ix + 2 < 0 ? 0 : ix + 2 > swMax ? swMax : ix + 2;

      const y0 = iy - 1 < 0 ? 0 : iy - 1 > shMax ? shMax : iy - 1;
      const y1 = iy < 0 ? 0 : iy > shMax ? shMax : iy;
      const y2 = iy + 1 < 0 ? 0 : iy + 1 > shMax ? shMax : iy + 1;
      const y3 = iy + 2 < 0 ? 0 : iy + 2 > shMax ? shMax : iy + 2;

      const r0 = y0 * sw;
      const r1 = y1 * sw;
      const r2 = y2 * sw;
      const r3 = y3 * sw;

      const p00 = (r0 + x0) * 4,
        p01 = (r0 + x1) * 4,
        p02 = (r0 + x2) * 4,
        p03 = (r0 + x3) * 4;
      const p10 = (r1 + x0) * 4,
        p11 = (r1 + x1) * 4,
        p12 = (r1 + x2) * 4,
        p13 = (r1 + x3) * 4;
      const p20 = (r2 + x0) * 4,
        p21 = (r2 + x1) * 4,
        p22 = (r2 + x2) * 4,
        p23 = (r2 + x3) * 4;
      const p30 = (r3 + x0) * 4,
        p31 = (r3 + x1) * 4,
        p32 = (r3 + x2) * 4,
        p33 = (r3 + x3) * 4;

      const rVal =
        wy0 * (wx0 * srcData[p00] + wx1 * srcData[p01] + wx2 * srcData[p02] + wx3 * srcData[p03]) +
        wy1 * (wx0 * srcData[p10] + wx1 * srcData[p11] + wx2 * srcData[p12] + wx3 * srcData[p13]) +
        wy2 * (wx0 * srcData[p20] + wx1 * srcData[p21] + wx2 * srcData[p22] + wx3 * srcData[p23]) +
        wy3 * (wx0 * srcData[p30] + wx1 * srcData[p31] + wx2 * srcData[p32] + wx3 * srcData[p33]);

      const gVal =
        wy0 * (wx0 * srcData[p00 + 1] + wx1 * srcData[p01 + 1] + wx2 * srcData[p02 + 1] + wx3 * srcData[p03 + 1]) +
        wy1 * (wx0 * srcData[p10 + 1] + wx1 * srcData[p11 + 1] + wx2 * srcData[p12 + 1] + wx3 * srcData[p13 + 1]) +
        wy2 * (wx0 * srcData[p20 + 1] + wx1 * srcData[p21 + 1] + wx2 * srcData[p22 + 1] + wx3 * srcData[p23 + 1]) +
        wy3 * (wx0 * srcData[p30 + 1] + wx1 * srcData[p31 + 1] + wx2 * srcData[p32 + 1] + wx3 * srcData[p33 + 1]);

      const bVal =
        wy0 * (wx0 * srcData[p00 + 2] + wx1 * srcData[p01 + 2] + wx2 * srcData[p02 + 2] + wx3 * srcData[p03 + 2]) +
        wy1 * (wx0 * srcData[p10 + 2] + wx1 * srcData[p11 + 2] + wx2 * srcData[p12 + 2] + wx3 * srcData[p13 + 2]) +
        wy2 * (wx0 * srcData[p20 + 2] + wx1 * srcData[p21 + 2] + wx2 * srcData[p22 + 2] + wx3 * srcData[p23 + 2]) +
        wy3 * (wx0 * srcData[p30 + 2] + wx1 * srcData[p31 + 2] + wx2 * srcData[p32 + 2] + wx3 * srcData[p33 + 2]);

      dst[dIdx] = rVal < 0 ? 0 : rVal > 255 ? 255 : Math.round(rVal);
      dst[dIdx + 1] = gVal < 0 ? 0 : gVal > 255 ? 255 : Math.round(gVal);
      dst[dIdx + 2] = bVal < 0 ? 0 : bVal > 255 ? 255 : Math.round(bVal);
      dst[dIdx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Warps a perspective document quad into a high-resolution rectangular canvas
 * using Catmull-Rom bicubic sampling for crisp typography.
 */
function warpPerspective(
  img: HTMLImageElement,
  quad: [Point2D, Point2D, Point2D, Point2D]
): HTMLCanvasElement {
  const { dstW, dstH, upscaleFactor } = computeTargetDimensions(img.naturalWidth, img.naturalHeight, quad);
  const H = computeHomography(quad, [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 }
  ]);
  if (!H) {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = dstW;
    outCanvas.height = dstH;
    outCanvas.getContext('2d')?.drawImage(img, 0, 0, dstW, dstH);
    return outCanvas;
  }
  return warpWithHomographyBicubic(img, H, dstW, dstH, [255, 255, 255], null, upscaleFactor);
}

function sampleBorderFillColor(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#ffffff';
  const w = canvas.width;
  const h = canvas.height;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const stepX = Math.max(1, Math.floor(w / 40));
  const stepY = Math.max(1, Math.floor(h / 40));
  const topRow = ctx.getImageData(0, 0, w, 1).data;
  const botRow = ctx.getImageData(0, h - 1, w, 1).data;
  for (let x = 0; x < w; x += stepX) {
    rs.push(topRow[x * 4], botRow[x * 4]);
    gs.push(topRow[x * 4 + 1], botRow[x * 4 + 1]);
    bs.push(topRow[x * 4 + 2], botRow[x * 4 + 2]);
  }
  const leftCol = ctx.getImageData(0, 0, 1, h).data;
  const rightCol = ctx.getImageData(w - 1, 0, 1, h).data;
  for (let y = 0; y < h; y += stepY) {
    rs.push(leftCol[y * 4], rightCol[y * 4]);
    gs.push(leftCol[y * 4 + 1], rightCol[y * 4 + 1]);
    bs.push(leftCol[y * 4 + 2], rightCol[y * 4 + 2]);
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length * 0.65);
  return `rgb(${rs[mid] ?? 255}, ${gs[mid] ?? 255}, ${bs[mid] ?? 255})`;
}

function rotateCanvasLevel(
  canvas: HTMLCanvasElement,
  angleDeg: number,
  fillColor?: string
): HTMLCanvasElement {
  if (Math.abs(angleDeg) < 0.2) return canvas;
  const w = canvas.width;
  const h = canvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const oCtx = out.getContext('2d', { willReadFrequently: true });
  if (!oCtx) return canvas;

  oCtx.fillStyle = fillColor ?? sampleBorderFillColor(canvas);
  oCtx.fillRect(0, 0, w, h);
  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.translate(w / 2, h / 2);
  oCtx.rotate((angleDeg * Math.PI) / 180);
  oCtx.drawImage(canvas, -w / 2, -h / 2);
  return out;
}

/**
 * Separable morphological closing (1D max H -> 1D max V -> 1D min H -> 1D min V)
 * followed by a gentle 2px box smoothing pass. Erases all text/line ink while
 * preserving sharp paper shadow bands & creases so local division flattens them
 * cleanly to pure white.
 */
export function morphCloseChannel(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(w * h);
  const dilated = new Float32Array(w * h);
  const closed = new Float32Array(w * h);

  // 1. Horizontal max
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mx = src[row + x];
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r >= w ? w - 1 : x + r;
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v > mx) mx = v;
      }
      tmp[row + x] = mx;
    }
  }
  // 2. Vertical max
  for (let y = 0; y < h; y++) {
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r >= h ? h - 1 : y + r;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mx = tmp[row + x];
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * w + x];
        if (v > mx) mx = v;
      }
      dilated[row + x] = mx;
    }
  }
  // 3. Horizontal min (exact radius restores original shadow-band boundaries cleanly)
  const rMin = r;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mn = dilated[row + x];
      const x0 = x - rMin < 0 ? 0 : x - rMin;
      const x1 = x + rMin >= w ? w - 1 : x + rMin;
      for (let k = x0; k <= x1; k++) {
        const v = dilated[row + k];
        if (v < mn) mn = v;
      }
      tmp[row + x] = mn;
    }
  }
  // 4. Vertical min
  for (let y = 0; y < h; y++) {
    const y0 = y - rMin < 0 ? 0 : y - rMin;
    const y1 = y + rMin >= h ? h - 1 : y + rMin;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mn = tmp[row + x];
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * w + x];
        if (v < mn) mn = v;
      }
      closed[row + x] = mn;
    }
  }

  // 5. Subtle 2px separable smoothing to avoid hard quantization steps
  const br = 2;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      const x0 = x - br < 0 ? 0 : x - br;
      const x1 = x + br >= w ? w - 1 : x + br;
      for (let k = x0; k <= x1; k++) {
        sum += closed[row + k];
        cnt++;
      }
      tmp[row + x] = sum / cnt;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = y - br < 0 ? 0 : y - br;
    const y1 = y + br >= h ? h - 1 : y + br;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      for (let k = y0; k <= y1; k++) {
        sum += tmp[k * w + x];
        cnt++;
      }
      out[row + x] = sum / cnt;
    }
  }
  return out;
}

/**
 * Removes torn-paper notches and dark desk slivers touching the outer image edges
 * without harming interior text or table lines. Any dark connected component touching
 * the boundary that stays strictly within the outer rim depth (~2.8% of short edge)
 * is whitened to pure `#FFFFFF`. Returns the number of cleaned pixels.
 */
/**
 * Removes isolated single-pixel scanner specks and faint 2x2 JPEG dust clusters surrounded
 * entirely by pure white paper while keeping bold punctuation (periods, commas, accents) intact.
 */
export function despeckleIsolatedDustBuffer(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): number {
  if (w < 6 || h < 6) return 0;
  const lum = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    lum[i] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
  }
  const whiteThresh = 245;
  let removed = 0;

  // Pass 1: isolated 1x1 pixels surrounded by 8 pure-white neighbors
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (lum[i] >= whiteThresh) continue;
      if (
        lum[i - w - 1] >= whiteThresh &&
        lum[i - w] >= whiteThresh &&
        lum[i - w + 1] >= whiteThresh &&
        lum[i - 1] >= whiteThresh &&
        lum[i + 1] >= whiteThresh &&
        lum[i + w - 1] >= whiteThresh &&
        lum[i + w] >= whiteThresh &&
        lum[i + w + 1] >= whiteThresh
      ) {
        const p = i * 4;
        rgba[p] = rgba[p + 1] = rgba[p + 2] = 255;
        lum[i] = 255;
        removed++;
      }
    }
  }

  // Pass 2: faint isolated 2x2 dust clusters (all 12 outer border pixels pure white & min lum >= 95)
  for (let y = 1; y < h - 2; y++) {
    const rM1 = (y - 1) * w;
    const r0 = y * w;
    const r1 = (y + 1) * w;
    const r2 = (y + 2) * w;
    for (let x = 1; x < w - 2; x++) {
      const l00 = lum[r0 + x];
      const l01 = lum[r0 + x + 1];
      const l10 = lum[r1 + x];
      const l11 = lum[r1 + x + 1];
      const minL = Math.min(l00, l01, l10, l11);
      if (minL >= whiteThresh || minL < 95) continue;
      if (
        lum[rM1 + x - 1] >= whiteThresh &&
        lum[rM1 + x] >= whiteThresh &&
        lum[rM1 + x + 1] >= whiteThresh &&
        lum[rM1 + x + 2] >= whiteThresh &&
        lum[r0 + x - 1] >= whiteThresh &&
        lum[r0 + x + 2] >= whiteThresh &&
        lum[r1 + x - 1] >= whiteThresh &&
        lum[r1 + x + 2] >= whiteThresh &&
        lum[r2 + x - 1] >= whiteThresh &&
        lum[r2 + x] >= whiteThresh &&
        lum[r2 + x + 1] >= whiteThresh &&
        lum[r2 + x + 2] >= whiteThresh
      ) {
        for (const idx of [r0 + x, r0 + x + 1, r1 + x, r1 + x + 1]) {
          if (lum[idx] < 255) {
            const p = idx * 4;
            rgba[p] = rgba[p + 1] = rgba[p + 2] = 255;
            lum[idx] = 255;
            removed++;
          }
        }
      }
    }
  }

  return removed;
}

/**
 * Heals isolated bright toner/sensor pinholes trapped completely inside dark ink strokes
 * (at least 7 of 8 neighbors dark <= 60) while strictly preserving 1px horizontal, vertical,
 * and diagonal white gaps between parallel double borders (at most 6 dark neighbors).
 */
export function healStrokePinholesBuffer(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): number {
  if (w < 4 || h < 4) return 0;
  const total = w * h;
  const lum = new Uint8Array(total);
  const neutral = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    lum[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    neutral[i] = maxC - minC <= 24 ? 1 : 0;
  }

  const darkThresh = 60;
  const offsets = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  const fills: Array<{ idx: number; val: number }> = [];
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (lum[i] <= 24 || !neutral[i]) continue;
      let darkCount = 0;
      let darkSum = 0;
      for (let k = 0; k < 8; k++) {
        const nl = lum[i + offsets[k]];
        if (nl <= darkThresh) {
          darkCount++;
          darkSum += nl;
        }
      }
      if (darkCount >= 7) {
        const meanDark = Math.round(darkSum / darkCount);
        fills.push({ idx: i, val: meanDark <= 16 ? 0 : meanDark });
      }
    }
  }

  for (const f of fills) {
    const p = f.idx * 4;
    rgba[p] = f.val;
    rgba[p + 1] = f.val;
    rgba[p + 2] = f.val;
  }
  return fills.length;
}

/**
 * Fast LUT-accelerated 3x3 edge-preserving bilateral denoise on normalized paper-relative
 * luminance. Homogenizes high-ISO camera speckle and draft-toner mottling inside strokes
 * and smooths along thin table borders without blurring across ink-to-paper edges.
 */
function bilateralDenoiseRelL(
  src: Float32Array,
  w: number,
  h: number,
  sigmaR: number,
  centerWeight: number,
  passes: number
): Float32Array {
  const rangeLutSize = 256;
  const rangeLutMax = 0.38;
  const rangeLutScale = (rangeLutSize - 1) / rangeLutMax;
  const invTwoSigmaR2 = 1 / (2 * sigmaR * sigmaR);
  const rangeLut = new Float32Array(rangeLutSize);
  for (let k = 0; k < rangeLutSize; k++) {
    const diff = (k / (rangeLutSize - 1)) * rangeLutMax;
    rangeLut[k] = Math.exp(-diff * diff * invTwoSigmaR2);
  }

  let cur = new Float32Array(src);
  let nxt = new Float32Array(src);
  for (let pass = 0; pass < passes; pass++) {
    if (pass > 0) nxt.set(cur);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const c = cur[i];
        let sum = c * centerWeight;
        let wSum = centerWeight;
        const n0 = cur[i - w - 1];
        const d0 = Math.abs(n0 - c);
        if (d0 < rangeLutMax) { const wt = 0.7 * rangeLut[(d0 * rangeLutScale) | 0]; sum += n0 * wt; wSum += wt; }
        const n1 = cur[i - w];
        const d1 = Math.abs(n1 - c);
        if (d1 < rangeLutMax) { const wt = rangeLut[(d1 * rangeLutScale) | 0]; sum += n1 * wt; wSum += wt; }
        const n2 = cur[i - w + 1];
        const d2 = Math.abs(n2 - c);
        if (d2 < rangeLutMax) { const wt = 0.7 * rangeLut[(d2 * rangeLutScale) | 0]; sum += n2 * wt; wSum += wt; }
        const n3 = cur[i - 1];
        const d3 = Math.abs(n3 - c);
        if (d3 < rangeLutMax) { const wt = rangeLut[(d3 * rangeLutScale) | 0]; sum += n3 * wt; wSum += wt; }
        const n5 = cur[i + 1];
        const d5 = Math.abs(n5 - c);
        if (d5 < rangeLutMax) { const wt = rangeLut[(d5 * rangeLutScale) | 0]; sum += n5 * wt; wSum += wt; }
        const n6 = cur[i + w - 1];
        const d6 = Math.abs(n6 - c);
        if (d6 < rangeLutMax) { const wt = 0.7 * rangeLut[(d6 * rangeLutScale) | 0]; sum += n6 * wt; wSum += wt; }
        const n7 = cur[i + w];
        const d7 = Math.abs(n7 - c);
        if (d7 < rangeLutMax) { const wt = rangeLut[(d7 * rangeLutScale) | 0]; sum += n7 * wt; wSum += wt; }
        const n8 = cur[i + w + 1];
        const d8 = Math.abs(n8 - c);
        if (d8 < rangeLutMax) { const wt = 0.7 * rangeLut[(d8 * rangeLutScale) | 0]; sum += n8 * wt; wSum += wt; }
        nxt[i] = sum / wSum;
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }
  return cur;
}

/**
 * Eliminates sub-Nyquist diagonal moiré braiding and phase dropouts along rectified horizontal
 * and vertical table borders/double-borders when a low-resolution capture is upscaled (`>= 1.38x`).
 * Uses a strict thin-band white-paper flank test (`d1 + d2 <= 16`) so text rows (even small 7px
 * glyphs, which are >= 18px tall after upscaling) are mathematically excluded (0 pixels touched).
 */
function stabilizeUpscaledAxisBorders(
  relL: Float32Array,
  w: number,
  h: number,
  upscaleFactor: number
): { rel: Float32Array; borderMask: Uint8Array } {
  const borderMask = new Uint8Array(w * h);
  if (upscaleFactor < 1.38 || w < 80 || h < 80) {
    return { rel: relL, borderMask };
  }

  const validV = new Uint8Array(w * h);
  const validH = new Uint8Array(w * h);
  const margin = 15;
  const maxBand = Math.min(18, Math.max(13, Math.round(upscaleFactor * 6.2)));
  const maxArm = Math.min(12, Math.max(9, Math.round(upscaleFactor * 4.4)));

  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const i = row + x;
      // Quick skip on clean paper far from any stroke
      if (
        relL[i] > 0.89 &&
        relL[i - 2] > 0.89 &&
        relL[i + 2] > 0.89 &&
        relL[i - 2 * w] > 0.89 &&
        relL[i + 2 * w] > 0.89
      ) {
        continue;
      }

      let minH = relL[i];
      for (let d = 1; d <= 3; d++) {
        if (relL[i - d] < minH) minH = relL[i - d];
        if (relL[i + d] < minH) minH = relL[i + d];
      }
      if (minH < 0.885) {
        let dL = 99;
        for (let d = 3; d <= maxArm; d++) {
          if (relL[i - d] > 0.895 && relL[i - d - 2] > 0.895) {
            dL = d;
            break;
          }
        }
        if (dL <= maxArm) {
          let dR = 99;
          for (let d = 3; d <= maxArm; d++) {
            if (relL[i + d] > 0.895 && relL[i + d + 2] > 0.895) {
              dR = d;
              break;
            }
          }
          if (dL + dR <= maxBand) validV[i] = 1;
        }
      }

      let minV = relL[i];
      for (let d = 1; d <= 3; d++) {
        const dw = d * w;
        if (relL[i - dw] < minV) minV = relL[i - dw];
        if (relL[i + dw] < minV) minV = relL[i + dw];
      }
      if (minV < 0.885) {
        let dU = 99;
        for (let d = 3; d <= maxArm; d++) {
          if (relL[i - d * w] > 0.895 && relL[i - (d + 2) * w] > 0.895) {
            dU = d;
            break;
          }
        }
        if (dU <= maxArm) {
          let dD = 99;
          for (let d = 3; d <= maxArm; d++) {
            if (relL[i + d * w] > 0.895 && relL[i + (d + 2) * w] > 0.895) {
              dD = d;
              break;
            }
          }
          if (dU + dD <= maxBand) validH[i] = 1;
        }
      }
    }
  }

  const out = new Float32Array(relL);
  const walkR = 64;
  const maxBridge = 1;
  const minRun = 54;

  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const i = row + x;
      const vOk = validV[i] === 1;
      const hOk = validH[i] === 1;
      if (!vOk && !hOk) continue;
      if (vOk && hOk) continue; // Keep L/T/+ corner intersections sharp and un-averaged

      if (vOk) {
        let sum = relL[i];
        let cnt = 1;
        let gap = 0;
        const maxUp = Math.min(walkR, y - 2);
        for (let d = 1; d <= maxUp; d++) {
          const idx = i - d * w;
          if (validV[idx]) {
            sum += relL[idx];
            cnt++;
            gap = 0;
          } else if (gap < maxBridge && !validH[idx]) {
            gap++;
          } else {
            break;
          }
        }
        gap = 0;
        const maxDn = Math.min(walkR, h - 3 - y);
        for (let d = 1; d <= maxDn; d++) {
          const idx = i + d * w;
          if (validV[idx]) {
            sum += relL[idx];
            cnt++;
            gap = 0;
          } else if (gap < maxBridge && !validH[idx]) {
            gap++;
          } else {
            break;
          }
        }
        if (cnt >= minRun) {
          out[i] = 0.14 * relL[i] + 0.86 * (sum / cnt);
          borderMask[i] = 1;
        }
      } else {
        let sum = relL[i];
        let cnt = 1;
        let gap = 0;
        const maxLt = Math.min(walkR, x - 2);
        for (let d = 1; d <= maxLt; d++) {
          const idx = i - d;
          if (validH[idx]) {
            sum += relL[idx];
            cnt++;
            gap = 0;
          } else if (gap < maxBridge && !validV[idx]) {
            gap++;
          } else {
            break;
          }
        }
        gap = 0;
        const maxRt = Math.min(walkR, w - 3 - x);
        for (let d = 1; d <= maxRt; d++) {
          const idx = i + d;
          if (validH[idx]) {
            sum += relL[idx];
            cnt++;
            gap = 0;
          } else if (gap < maxBridge && !validV[idx]) {
            gap++;
          } else {
            break;
          }
        }
        if (cnt >= minRun) {
          out[i] = 0.14 * relL[i] + 0.86 * (sum / cnt);
          borderMask[i] = 2;
        }
      }
    }
  }

  return { rel: out, borderMask };
}

/**
 * Scale-aware optical unsharp mask with anti-halo overshoot clamping and true-local-peak
 * double-border seam recovery. Operates at the true optical camera PSF scale (`upscaleFactor`)
 * so upscaled low-res photos never suffer pixel-staircase ringing or erased inner double borders.
 */
function sharpenRelL(
  denL: Float32Array,
  w: number,
  h: number,
  gainOpt: number,
  gainFine: number,
  upscaleFactor: number = 1,
  borderMask?: Uint8Array
): Float32Array {
  const sharpL = new Float32Array(denL);
  const step = Math.max(1, Math.min(3, Math.round(upscaleFactor)));
  const reach = Math.max(3, Math.min(6, Math.round(upscaleFactor * 2.2)));
  const margin = Math.max(3, Math.max(step * 2, reach) + 1);
  if (w <= margin * 2 + 1 || h <= margin * 2 + 1) return sharpL;

  // Fast separable 5-tap Gaussian [1, 4, 6, 4, 1]/16 at optical stride `step`
  const tmpBlur = new Float32Array(w * h);
  const optBlur = new Float32Array(w * h);
  const s2 = step * 2;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm2 = x - s2 < 0 ? 0 : x - s2;
      const xm1 = x - step < 0 ? 0 : x - step;
      const xp1 = x + step >= w ? w - 1 : x + step;
      const xp2 = x + s2 >= w ? w - 1 : x + s2;
      tmpBlur[row + x] =
        (denL[row + xm2] + 4 * denL[row + xm1] + 6 * denL[row + x] + 4 * denL[row + xp1] + denL[row + xp2]) *
        0.0625;
    }
  }
  for (let y = 0; y < h; y++) {
    const ym2 = (y - s2 < 0 ? 0 : y - s2) * w;
    const ym1 = (y - step < 0 ? 0 : y - step) * w;
    const y0 = y * w;
    const yp1 = (y + step >= h ? h - 1 : y + step) * w;
    const yp2 = (y + s2 >= h ? h - 1 : y + s2) * w;
    for (let x = 0; x < w; x++) {
      optBlur[y0 + x] =
        (tmpBlur[ym2 + x] + 4 * tmpBlur[ym1 + x] + 6 * tmpBlur[y0 + x] + 4 * tmpBlur[yp1 + x] + tmpBlur[yp2 + x]) *
        0.0625;
    }
  }

  // Attenuate 1-dst-pixel fine unsharp when upscaled >1.35x so cubic pixel steps are never amplified
  const fineScale = upscaleFactor <= 1.2 ? 1 : Math.max(0.12, 1 - (upscaleFactor - 1.2) * 0.72);
  const effFine = gainFine * fineScale;
  const dzOpt = 0.015;
  const dzFine = 0.02;

  // Strictly fires ONLY at a local brightness maximum (the true white seam center between two dark lines)
  const hSeamRidge = (idx: number): number => {
    const v = denL[idx];
    if (v < denL[idx - 1] - 0.004 || v < denL[idx + 1] - 0.004) return 0;
    let lMin = 1;
    let rMin = 1;
    for (let d = 1; d <= reach; d++) {
      if (denL[idx - d] < lMin) lMin = denL[idx - d];
      if (denL[idx + d] < rMin) rMin = denL[idx + d];
    }
    if (lMin > 0.8 || rMin > 0.8) return 0;
    return Math.min(v - lMin, v - rMin);
  };
  const vSeamRidge = (idx: number): number => {
    const v = denL[idx];
    if (v < denL[idx - w] - 0.004 || v < denL[idx + w] - 0.004) return 0;
    let tMin = 1;
    let bMin = 1;
    for (let d = 1; d <= reach; d++) {
      const dw = d * w;
      if (denL[idx - dw] < tMin) tMin = denL[idx - dw];
      if (denL[idx + dw] < bMin) bMin = denL[idx + dw];
    }
    if (tMin > 0.8 || bMin > 0.8) return 0;
    return Math.min(v - tMin, v - bMin);
  };

  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const i = row + x;
      const c = denL[i];
      const bOpt = optBlur[i];
      const dOpt = c - bOpt;
      const sdOpt = dOpt > dzOpt ? dOpt - dzOpt : dOpt < -dzOpt ? dOpt + dzOpt : 0;

      let delta = sdOpt * gainOpt;
      if (effFine > 0.02) {
        const bFine =
          (denL[i - w - 1] +
            2 * denL[i - w] +
            denL[i - w + 1] +
            2 * denL[i - 1] +
            4 * c +
            2 * denL[i + 1] +
            denL[i + w - 1] +
            2 * denL[i + w] +
            denL[i + w + 1]) *
          0.0625;
        const dFine = c - bFine;
        const sdFine = dFine > dzFine ? dFine - dzFine : dFine < -dzFine ? dFine + dzFine : 0;
        delta += sdFine * effFine;
      }

      // Asymmetric halo restraint: allow crisp darkening of blurred ink cores, but restrain bright
      // halos so dark outer borders never push adjacent fainter parallel inner lines toward white.
      if (delta > 0) {
        delta *= 0.4;
      }
      let sl = c + delta;

      const bKind = borderMask ? borderMask[i] : 0;
      if (upscaleFactor >= 1.38) {
        // On upscaled images, restrict double-border seam opening & stroke deepening strictly to
        // confirmed isolated border bands (`bKind = 1 | 2`) so text glyphs are never sliced.
        if (bKind === 1) {
          if (c >= 0.66 && c < 0.93) {
            const hr = hSeamRidge(i);
            if (hr > 0.022) {
              sl = sl + (0.94 - sl) * Math.min(0.86, (hr - 0.022) * 6.0);
            }
          }
          if (c < 0.79 && c <= denL[i - 1] + 0.008 && c <= denL[i + 1] + 0.008) {
            sl -= 0.055;
          }
        } else if (bKind === 2) {
          if (c >= 0.66 && c < 0.93) {
            const vr = vSeamRidge(i);
            if (vr > 0.022) {
              sl = sl + (0.94 - sl) * Math.min(0.86, (vr - 0.022) * 6.0);
            }
          }
          if (c < 0.79 && c <= denL[i - w] + 0.008 && c <= denL[i + w] + 0.008) {
            sl -= 0.055;
          }
        }
      } else if (c >= 0.68 && c < 0.91) {
        const hr = hSeamRidge(i);
        const hrValid = hr > 0.085 && hSeamRidge(i - w) > 0.055 && hSeamRidge(i + w) > 0.055 ? hr : 0;
        const vr = vSeamRidge(i);
        const vrValid = vr > 0.085 && vSeamRidge(i - 1) > 0.055 && vSeamRidge(i + 1) > 0.055 ? vr : 0;
        const ridge = hrValid > vrValid ? hrValid : vrValid;
        if (ridge > 0.085) {
          const lift = Math.min(0.55, (ridge - 0.085) * 2.8);
          sl = sl + (0.93 - sl) * lift;
        }
      }

      sharpL[i] = sl < 0 ? 0 : sl > 1.15 ? 1.15 : sl;
    }
  }
  return sharpL;
}

/**
 * Computes a smooth local darkest-ink reflectance envelope on a coarse `bw x bh` grid using the
 * 2nd-darkest sample per multi-pixel cell (ignoring isolated 1px dust while keeping thin 1px
 * borders intact). Prevents heavy bold headlines from dragging down the black point of nearby
 * regular-weight text and hairline table borders.
 */
export function computeLocalInkEnvelope(
  denL: Float32Array,
  w: number,
  h: number,
  bw: number,
  bh: number
): Float32Array {
  const size = bw * bh;
  const min1 = new Float32Array(size).fill(1);
  const min2 = new Float32Array(size).fill(1);
  const counts = new Uint16Array(size);

  for (let y = 0; y < h; y++) {
    const gy = Math.min(bh - 1, Math.floor((y * bh) / h));
    const gRow = gy * bw;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(bw - 1, Math.floor((x * bw) / w));
      const gi = gRow + gx;
      const v = denL[row + x];
      counts[gi]++;
      if (v <= min1[gi]) {
        min2[gi] = min1[gi];
        min1[gi] = v;
      } else if (v < min2[gi]) {
        min2[gi] = v;
      }
    }
  }

  const base = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    base[i] = counts[i] >= 4 ? min2[i] : min1[i];
  }

  // Tight separable min-filter (r = 2 cells) + 1px box smooth for seamless transitions
  const r = 2;
  const tmp = new Float32Array(size);
  const minGrid = new Float32Array(size);
  for (let y = 0; y < bh; y++) {
    const row = y * bw;
    for (let x = 0; x < bw; x++) {
      let mn = base[row + x];
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r >= bw ? bw - 1 : x + r;
      for (let k = x0; k <= x1; k++) {
        const v = base[row + k];
        if (v < mn) mn = v;
      }
      tmp[row + x] = mn;
    }
  }
  for (let y = 0; y < bh; y++) {
    const row = y * bw;
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r >= bh ? bh - 1 : y + r;
    for (let x = 0; x < bw; x++) {
      let mn = tmp[row + x];
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * bw + x];
        if (v < mn) mn = v;
      }
      minGrid[row + x] = mn;
    }
  }

  for (let y = 0; y < bh; y++) {
    const row = y * bw;
    for (let x = 0; x < bw; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < bw ? x + 1 : bw - 1;
      let sum = 0;
      for (let k = x0; k <= x1; k++) sum += minGrid[row + k];
      tmp[row + x] = sum / (x1 - x0 + 1);
    }
  }
  const out = new Float32Array(size);
  for (let y = 0; y < bh; y++) {
    const row = y * bw;
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y + 1 < bh ? y + 1 : bh - 1;
    for (let x = 0; x < bw; x++) {
      let sum = 0;
      for (let k = y0; k <= y1; k++) sum += tmp[k * bw + x];
      out[row + x] = sum / (y1 - y0 + 1);
    }
  }
  return out;
}

/**
 * Maps paper-relative luminance `sharpRel` to an anti-aliased print-density gray value [0, 255]
 * adapted to the local stroke darkness `localInk`. Keeps heavy headings unbloated, drives light
 * regular-weight text and hairline borders to crisp solid black, and clips clean paper to 255.
 */
export function mapLocalInkTone(
  sharpRel: number,
  localInk: number,
  preset: 'bw' | 'color'
): number {
  const li = Math.max(0.25, Math.min(0.84, localInk));
  const whiteCeil = preset === 'bw' ? 0.882 : 0.885;
  const whiteFloor = preset === 'bw' ? 0.84 : 0.86;
  const whiteRef = preset === 'bw' ? 0.96 : 0.965;
  const blackCeil = preset === 'bw' ? 0.585 : 0.51;
  const blackFloor = preset === 'bw' ? 0.44 : 0.39;
  const minSpan = preset === 'bw' ? 0.295 : 0.36;
  const blackMix = preset === 'bw' ? 0.28 : 0.22;
  const gamma = preset === 'bw' ? 1.26 : 1.24;

  const rawWhitePt = Math.min(whiteCeil, Math.max(whiteFloor, li + (whiteRef - li) * 0.68));
  const boostedBlackPt = Math.min(blackCeil, rawWhitePt - minSpan, Math.max(blackFloor, li + (rawWhitePt - li) * blackMix));
  // Taper adaptive black-point lift when even the darkest nearby sample is faint paper crease (> 0.775)
  const faintFade = li <= 0.775 ? 1 : Math.max(0, (0.83 - li) / (0.83 - 0.775));
  const whitePt = 0.865 + (rawWhitePt - 0.865) * faintFade;
  const blackPt = blackFloor + (boostedBlackPt - blackFloor) * faintFade;

  if (sharpRel <= blackPt) return 0;
  if (sharpRel >= whitePt) return 255;
  const t = (sharpRel - blackPt) / Math.max(0.12, whitePt - blackPt);
  const s = t * t * (3 - 2 * t);
  return Math.pow(s, gamma) * 255;
}

export function cleanBorderRimBuffer(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): number {
  if (w < 20 || h < 20) return 0;
  const maxDepth = Math.max(8, Math.min(64, Math.round(Math.min(w, h) * 0.038)));
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let cleaned = 0;

  const isDark = (idx: number) => {
    const p = idx * 4;
    return 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2] < 250;
  };

  const seedStrip = 3;
  const seeds: number[] = [];
  for (let d = 0; d < seedStrip; d++) {
    for (let x = 0; x < w; x++) {
      seeds.push(d * w + x);
      seeds.push((h - 1 - d) * w + x);
    }
    for (let y = seedStrip; y < h - seedStrip; y++) {
      seeds.push(y * w + d);
      seeds.push(y * w + (w - 1 - d));
    }
  }

  for (const seed of seeds) {
    if (visited[seed] || !isDark(seed)) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    visited[seed] = 1;
    let escapedInterior = false;
    const comp: number[] = [];

    while (head < tail) {
      const cur = queue[head++];
      comp.push(cur);
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (
        cx >= maxDepth &&
        cx < w - maxDepth &&
        cy >= maxDepth &&
        cy < h - maxDepth
      ) {
        escapedInterior = true;
      }
      // Keep BFS bounded to prevent scanning the entire page when a real line hits the edge
      if (escapedInterior && comp.length > maxDepth * 6) break;

      if (cx > 0 && !visited[cur - 1] && isDark(cur - 1)) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (cx < w - 1 && !visited[cur + 1] && isDark(cur + 1)) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (cy > 0 && !visited[cur - w] && isDark(cur - w)) {
        visited[cur - w] = 1;
        queue[tail++] = cur - w;
      }
      if (cy < h - 1 && !visited[cur + w] && isDark(cur + w)) {
        visited[cur + w] = 1;
        queue[tail++] = cur + w;
      }
    }

    if (!escapedInterior) {
      for (const pix of comp) {
        const cx = pix % w;
        const cy = (pix - cx) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= w) continue;
            const np = (ny * w + nx) * 4;
            rgba[np] = 255;
            rgba[np + 1] = 255;
            rgba[np + 2] = 255;
          }
        }
        cleaned++;
      }
    }
  }

  return cleaned;
}

function buildProbeLuminance(
  img: HTMLImageElement,
  HtoSrc: Float64Array | null,
  dstW: number,
  dstH: number,
  probeLong: number = 720
): { pw: number; ph: number; scale: number; lum: Float32Array; hWeight: Float32Array; vWeight: Float32Array; cX0: number; cX1: number; cY0: number; cY1: number } | null {
  const scale = Math.min(1, probeLong / Math.max(dstW, dstH));
  const pw = Math.max(80, Math.round(dstW * scale));
  const ph = Math.max(80, Math.round(dstH * scale));

  const probe = document.createElement('canvas');
  probe.width = pw;
  probe.height = ph;
  const pCtx = probe.getContext('2d', { willReadFrequently: true });
  if (!pCtx) return null;

  if (HtoSrc) {
    const srcScale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const sw = Math.max(80, Math.round(img.naturalWidth * srcScale));
    const sh = Math.max(80, Math.round(img.naturalHeight * srcScale));
    const srcC = document.createElement('canvas');
    srcC.width = sw;
    srcC.height = sh;
    const sCtx = srcC.getContext('2d', { willReadFrequently: true });
    if (!sCtx) return null;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    sCtx.drawImage(img, 0, 0, sw, sh);
    const sData = sCtx.getImageData(0, 0, sw, sh).data;
    const lum = new Float32Array(pw * ph);
    const invScale = 1 / scale;
    const h0 = HtoSrc[0], h1 = HtoSrc[1], h2 = HtoSrc[2];
    const h3 = HtoSrc[3], h4 = HtoSrc[4], h5 = HtoSrc[5];
    const h6 = HtoSrc[6], h7 = HtoSrc[7], h8 = HtoSrc[8];

    for (let v = 0; v < ph; v++) {
      const dv = v * invScale;
      const v1 = h1 * dv + h2;
      const v4 = h4 * dv + h5;
      const v7 = h7 * dv + h8;
      const rowOff = v * pw;
      for (let u = 0; u < pw; u++) {
        const du = u * invScale;
        const denom = h6 * du + v7;
        const sx = ((h0 * du + v1) / denom) * srcScale;
        const sy = ((h3 * du + v4) / denom) * srcScale;
        if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
          lum[rowOff + u] = 255;
          continue;
        }
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;
        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        const r = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11;
        const g = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11;
        const b = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11;
        lum[rowOff + u] = 0.299 * r + 0.587 * g + 0.114 * b;
      }
    }
    return finalizeProbeWeights(lum, pw, ph, scale);
  }

  pCtx.imageSmoothingEnabled = true;
  pCtx.imageSmoothingQuality = 'high';
  pCtx.drawImage(img, 0, 0, pw, ph);
  const d = pCtx.getImageData(0, 0, pw, ph).data;
  const lum = new Float32Array(pw * ph);
  for (let i = 0; i < pw * ph; i++) {
    lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }
  return finalizeProbeWeights(lum, pw, ph, scale);
}

function finalizeProbeWeights(lum: Float32Array, pw: number, ph: number, scale: number) {
  const hRaw = new Float32Array(pw * ph);
  const vRaw = new Float32Array(pw * ph);
  for (let y = 1; y < ph - 1; y++) {
    const row = y * pw;
    for (let x = 1; x < pw - 1; x++) {
      const gx = Math.abs(lum[row + x + 1] - lum[row + x - 1]);
      const gy = Math.abs(lum[row + pw + x] - lum[row - pw + x]);
      const hw = gy - gx * 0.9;
      const vw = gx - gy * 0.9;
      if (hw > 8) hRaw[row + x] = hw;
      if (vw > 8) vRaw[row + x] = vw;
    }
  }
  const hWeight = new Float32Array(pw * ph);
  const vWeight = new Float32Array(pw * ph);
  const rowEnergy = new Float32Array(ph);
  const colEnergy = new Float32Array(pw);
  const mx = Math.max(2, Math.round(pw * 0.01));
  const my = Math.max(2, Math.round(ph * 0.015));

  for (let y = 2; y < ph - 2; y++) {
    const row = y * pw;
    for (let x = 2; x < pw - 2; x++) {
      const idx = row + x;
      let hw = 0;
      let vw = 0;
      if (hRaw[idx] > 0) {
        const hCont =
          (hRaw[idx - 2] > 0 ? 1 : 0) +
          (hRaw[idx - 1] > 0 ? 1 : 0) +
          1 +
          (hRaw[idx + 1] > 0 ? 1 : 0) +
          (hRaw[idx + 2] > 0 ? 1 : 0);
        if (hCont >= 3) hw = hRaw[idx] * (hCont >= 5 ? 2.4 : 1.0);
        hWeight[idx] = hw;
      }
      if (vRaw[idx] > 0) {
        const vCont =
          (vRaw[idx - 2 * pw] > 0 ? 1 : 0) +
          (vRaw[idx - pw] > 0 ? 1 : 0) +
          1 +
          (vRaw[idx + pw] > 0 ? 1 : 0) +
          (vRaw[idx + 2 * pw] > 0 ? 1 : 0);
        if (vCont >= 3) vw = vRaw[idx] * (vCont >= 5 ? 2.4 : 1.0);
        vWeight[idx] = vw;
      }
      if (x >= mx && x < pw - mx && y >= my && y < ph - my) {
        rowEnergy[y] += hw + vw;
        colEnergy[x] += hw + vw;
      }
    }
  }

  // Projection-thresholded content box ignores isolated edge dust or corner shadow specks
  let maxRowE = 0;
  let maxColE = 0;
  for (let y = my; y < ph - my; y++) if (rowEnergy[y] > maxRowE) maxRowE = rowEnergy[y];
  for (let x = mx; x < pw - mx; x++) if (colEnergy[x] > maxColE) maxColE = colEnergy[x];

  const rowTh = maxRowE * 0.06;
  const colTh = maxColE * 0.06;
  let cX0 = pw - mx;
  let cX1 = mx;
  let cY0 = ph - my;
  let cY1 = my;
  if (maxRowE > 0 && maxColE > 0) {
    for (let x = mx; x < pw - mx; x++) {
      if (colEnergy[x] >= colTh) {
        if (x < cX0) cX0 = x;
        if (x > cX1) cX1 = x;
      }
    }
    for (let y = my; y < ph - my; y++) {
      if (rowEnergy[y] >= rowTh) {
        if (y < cY0) cY0 = y;
        if (y > cY1) cY1 = y;
      }
    }
  }
  if (cX1 - cX0 < pw * 0.2 || cY1 - cY0 < ph * 0.08) {
    cX0 = mx;
    cX1 = pw - mx;
    cY0 = my;
    cY1 = ph - my;
  }

  return { pw, ph, scale, lum, hWeight, vWeight, cX0, cX1, cY0, cY1 };
}

/**
 * Estimates a corrective homography `H_refine` (in `dstW x dstH` coordinates)
 * by measuring the true slopes of printed horizontal & vertical borders/text lines
 * via sub-pixel weighted directional-gradient Radon projection on a 720px probe warp.
 */
function estimateContentRectificationHomography(
  img: HTMLImageElement,
  Hbase: Float64Array | null,
  hasQuad: boolean,
  dstW: number,
  dstH: number
): Float64Array | null {
  const probe = buildProbeLuminance(img, hasQuad ? Hbase : null, dstW, dstH, 720);
  if (!probe) return null;
  const { pw, ph, scale, hWeight, vWeight, cX0, cX1, cY0, cY1 } = probe;

  const cx = pw / 2;
  const cy = ph / 2;

  const findBestSlope = (
    weights: Float32Array,
    horizontal: boolean,
    x0: number,
    x1: number,
    y0: number,
    y1: number
  ): { deg: number; slope: number; sharpness: number; peakBin: number } => {
    const binCount = horizontal ? ph : pw;
    const bins = new Float32Array(binCount);

    const evalDeg = (deg: number): number => {
      bins.fill(0);
      const slope = Math.tan((deg * Math.PI) / 180);
      if (horizontal) {
        for (let y = y0; y < y1; y++) {
          const row = y * pw;
          for (let x = x0; x < x1; x++) {
            const w = weights[row + x];
            if (w === 0) continue;
            const pos = y - slope * (x - cx);
            const b0 = Math.floor(pos);
            if (b0 >= 0 && b0 + 1 < binCount) {
              const frac = pos - b0;
              bins[b0] += w * (1 - frac);
              bins[b0 + 1] += w * frac;
            }
          }
        }
      } else {
        for (let y = y0; y < y1; y++) {
          const row = y * pw;
          const dy = y - cy;
          for (let x = x0; x < x1; x++) {
            const w = weights[row + x];
            if (w === 0) continue;
            const pos = x - slope * dy;
            const b0 = Math.floor(pos);
            if (b0 >= 0 && b0 + 1 < binCount) {
              const frac = pos - b0;
              bins[b0] += w * (1 - frac);
              bins[b0 + 1] += w * frac;
            }
          }
        }
      }
      let energy = 0;
      for (let i = 0; i < binCount; i++) {
        const v = bins[i];
        energy += v * v;
      }
      return energy;
    };

    const coarseVals: number[] = [];
    let bestDeg = 0;
    let bestEnergy = -1;
    for (let deg = -5.4; deg <= 5.45; deg += 0.3) {
      const e = evalDeg(deg);
      coarseVals.push(e);
      if (e > bestEnergy) {
        bestEnergy = e;
        bestDeg = deg;
      }
    }
    coarseVals.sort((a, b) => a - b);
    const medEnergy = Math.max(1, coarseVals[Math.floor(coarseVals.length * 0.5)] ?? 1);

    const centerDeg = bestDeg;
    for (let deg = centerDeg - 0.36; deg <= centerDeg + 0.38; deg += 0.04) {
      const e = evalDeg(deg);
      if (e > bestEnergy) {
        bestEnergy = e;
        bestDeg = deg;
      }
    }

    evalDeg(bestDeg);
    let peakBin = Math.round(horizontal ? (y0 + y1) / 2 : (x0 + x1) / 2);
    let peakVal = -1;
    for (let i = 0; i < binCount; i++) {
      if (bins[i] > peakVal) {
        peakVal = bins[i];
        peakBin = i;
      }
    }

    return {
      deg: bestDeg,
      slope: Math.tan((bestDeg * Math.PI) / 180),
      sharpness: bestEnergy / medEnergy,
      peakBin
    };
  };

  const mx = Math.max(2, Math.round(pw * 0.01));
  const my = Math.max(2, Math.round(ph * 0.015));
  const contentW = Math.max(20, cX1 - cX0);
  const contentH = Math.max(20, cY1 - cY0);
  const contentMidY = Math.round((cY0 + cY1) / 2);
  const padY = Math.max(4, Math.round(contentH * 0.06));
  const padX = Math.max(4, Math.round(contentW * 0.04));

  const hx0 = Math.max(mx, cX0 - padX);
  const hx1 = Math.min(pw - mx, cX1 + padX);
  const hy0 = Math.max(my, cY0 - padY);
  const hy1 = Math.min(ph - my, cY1 + padY);

  const topH = findBestSlope(hWeight, true, hx0, hx1, hy0, Math.min(hy1, contentMidY + padY));
  const botH = findBestSlope(hWeight, true, hx0, hx1, Math.max(hy0, contentMidY - padY), hy1);
  const allH = findBestSlope(hWeight, true, hx0, hx1, hy0, hy1);

  // Prefer strictly outer-26% borders so center table dividers never mask outer keystone tilt
  let leftV = findBestSlope(vWeight, false, hx0, Math.min(pw - mx, Math.round(cX0 + contentW * 0.26)), hy0, hy1);
  if (leftV.sharpness < 1.35) {
    leftV = findBestSlope(vWeight, false, hx0, Math.min(pw - mx, Math.round(cX0 + contentW * 0.36)), hy0, hy1);
  }
  let rightV = findBestSlope(vWeight, false, Math.max(mx, Math.round(cX1 - contentW * 0.26)), hx1, hy0, hy1);
  if (rightV.sharpness < 1.35) {
    rightV = findBestSlope(vWeight, false, Math.max(mx, Math.round(cX1 - contentW * 0.36)), hx1, hy0, hy1);
  }

  let mTop = 0;
  let mBot = 0;
  let hasHoriz = false;
  let hasTwoHoriz = false;
  if (
    contentH >= ph * 0.14 &&
    topH.sharpness >= 1.28 &&
    botH.sharpness >= 1.28 &&
    botH.peakBin - topH.peakBin >= ph * 0.12 &&
    Math.abs(topH.deg - botH.deg) <= 4.2
  ) {
    mTop = topH.slope;
    mBot = botH.slope;
    hasHoriz = true;
    hasTwoHoriz = true;
  } else if (allH.sharpness >= 1.25) {
    mTop = allH.slope;
    mBot = allH.slope;
    hasHoriz = true;
  }

  let kLeft = 0;
  let kRight = 0;
  let hasVert = false;
  let hasTwoVert = false;
  if (
    leftV.sharpness >= 1.26 &&
    rightV.sharpness >= 1.26 &&
    rightV.peakBin - leftV.peakBin >= pw * 0.3 &&
    Math.abs(leftV.deg - rightV.deg) <= 4.5
  ) {
    kLeft = leftV.slope;
    kRight = rightV.slope;
    hasVert = true;
    hasTwoVert = true;
  } else if (leftV.sharpness >= 1.45 && leftV.sharpness > rightV.sharpness) {
    kLeft = leftV.slope;
    kRight = leftV.slope;
    hasVert = true;
  } else if (rightV.sharpness >= 1.45) {
    kLeft = rightV.slope;
    kRight = rightV.slope;
    hasVert = true;
  }

  if (!hasHoriz && !hasVert) return null;
  if (hasHoriz && !hasVert) {
    const avgM = (mTop + mBot) / 2;
    kLeft = -avgM;
    kRight = -avgM;
  } else if (hasVert && !hasHoriz) {
    const avgK = (kLeft + kRight) / 2;
    mTop = -avgK;
    mBot = -avgK;
  }

  const minSlope = Math.tan((0.12 * Math.PI) / 180);
  if (
    Math.abs(mTop) < minSlope &&
    Math.abs(mBot) < minSlope &&
    Math.abs(kLeft) < minSlope &&
    Math.abs(kRight) < minSlope
  ) {
    return null;
  }

  const dCx = (dstW - 1) / 2;
  const dCy = (dstH - 1) / 2;
  const yTop = hasTwoHoriz ? topH.peakBin / scale : 0;
  const yBot = hasTwoHoriz ? botH.peakBin / scale : dstH - 1;
  const xLeft = hasTwoVert ? leftV.peakBin / scale : 0;
  const xRight = hasTwoVert ? rightV.peakBin / scale : dstW - 1;

  const topLine: [Point2D, Point2D] = [
    { x: 0, y: yTop - mTop * dCx },
    { x: dstW - 1, y: yTop + mTop * dCx }
  ];
  const botLine: [Point2D, Point2D] = [
    { x: 0, y: yBot - mBot * dCx },
    { x: dstW - 1, y: yBot + mBot * dCx }
  ];
  const leftLine: [Point2D, Point2D] = [
    { x: xLeft - kLeft * dCy, y: 0 },
    { x: xLeft + kLeft * dCy, y: dstH - 1 }
  ];
  const rightLine: [Point2D, Point2D] = [
    { x: xRight - kRight * dCy, y: 0 },
    { x: xRight + kRight * dCy, y: dstH - 1 }
  ];

  const qTL = intersectLines(topLine[0], topLine[1], leftLine[0], leftLine[1]);
  const qTR = intersectLines(topLine[0], topLine[1], rightLine[0], rightLine[1]);
  const qBR = intersectLines(botLine[0], botLine[1], rightLine[0], rightLine[1]);
  const qBL = intersectLines(botLine[0], botLine[1], leftLine[0], leftLine[1]);
  if (!qTL || !qTR || !qBR || !qBL) return null;

  const Hraw = computeHomography(
    [qTL, qTR, qBR, qBL],
    [
      { x: xLeft, y: yTop },
      { x: xRight, y: yTop },
      { x: xRight, y: yBot },
      { x: xLeft, y: yBot }
    ]
  );
  if (!Hraw) return null;

  const projectPt = (H: Float64Array, u: number, v: number): Point2D => {
    const den = H[6] * u + H[7] * v + H[8];
    return {
      x: (H[0] * u + H[1] * v + H[2]) / den,
      y: (H[3] * u + H[4] * v + H[5]) / den
    };
  };
  const pts: [Point2D, Point2D, Point2D, Point2D] = [
    projectPt(Hraw, 0, 0),
    projectPt(Hraw, dstW - 1, 0),
    projectPt(Hraw, dstW - 1, dstH - 1),
    projectPt(Hraw, 0, dstH - 1)
  ];

  for (let i = 0; i < 4; i++) {
    const ang = cornerAngleDeg(pts[(i + 3) % 4], pts[i], pts[(i + 1) % 4]);
    if (ang < 78 || ang > 102) return null;
  }

  const maxOutX = hasQuad ? dstW * 0.028 : 0;
  const maxOutY = hasQuad ? dstH * 0.028 : 0;
  let shrink = 1;
  for (const pt of pts) {
    if (pt.x < -maxOutX) {
      shrink = Math.min(shrink, (dCx + maxOutX) / Math.max(1, dCx - pt.x));
    } else if (pt.x > dstW - 1 + maxOutX) {
      shrink = Math.min(shrink, (dCx + maxOutX) / Math.max(1, pt.x - dCx));
    }
    if (pt.y < -maxOutY) {
      shrink = Math.min(shrink, (dCy + maxOutY) / Math.max(1, dCy - pt.y));
    } else if (pt.y > dstH - 1 + maxOutY) {
      shrink = Math.min(shrink, (dCy + maxOutY) / Math.max(1, pt.y - dCy));
    }
  }
  if (shrink < 0.84) return null;
  if (shrink < 1) {
    for (let i = 0; i < 4; i++) {
      pts[i] = {
        x: dCx + (pts[i].x - dCx) * shrink,
        y: dCy + (pts[i].y - dCy) * shrink
      };
    }
    return computeHomography(pts, [
      { x: 0, y: 0 },
      { x: dstW - 1, y: 0 },
      { x: dstW - 1, y: dstH - 1 },
      { x: 0, y: dstH - 1 }
    ]);
  }

  return Hraw;
}

/**
 * Traces continuous printed vertical & horizontal table/frame borders on the homography-warped
 * probe and fits a smooth low-DOF dewarp field (in `dstW x dstH` coordinates) so lens pincushion
 * / barrel bowing (`)(` or `()`) and curved paper edges straighten completely in the single warp.
 */
function estimateContentDewarpField(
  img: HTMLImageElement,
  Htotal: Float64Array | null,
  dstW: number,
  dstH: number
): ContentDewarpField | null {
  const probe = buildProbeLuminance(img, Htotal, dstW, dstH, 720);
  if (!probe) return null;
  const { pw, ph, scale, lum, hWeight, vWeight, cX0, cX1, cY0, cY1 } = probe;

  const traceAxis = (vertical: boolean): DewarpAxisModel | null => {
    const alongMin = vertical ? cY0 : cX0;
    const alongMax = vertical ? cY1 : cX1;
    const crossMin = vertical ? cX0 : cY0;
    const crossMax = vertical ? cX1 : cY1;
    const alongSpan = alongMax - alongMin;
    const crossSpan = crossMax - crossMin;
    const crossLimit = vertical ? pw : ph;
    const alongLimit = vertical ? ph : pw;
    if (alongSpan < 44 || crossSpan < 36) return null;

    const weights = vertical ? vWeight : hWeight;
    const prof = new Float32Array(crossLimit);
    const padC = Math.max(4, Math.round(crossSpan * 0.04));
    const cStart = Math.max(2, crossMin - padC);
    const cEnd = Math.min(crossLimit - 3, crossMax + padC);
    for (let c = cStart; c <= cEnd; c++) {
      let sum = 0;
      for (let a = alongMin; a <= alongMax; a++) {
        sum += vertical ? weights[a * pw + c] : weights[c * pw + a];
      }
      prof[c] = sum;
    }

    // Light 5-tap smooth so double borders merge into one peak and curved edges accumulate cleanly
    const smooth = new Float32Array(crossLimit);
    let maxProf = 0;
    for (let c = cStart; c <= cEnd; c++) {
      let s = 0;
      for (let k = -4; k <= 4; k++) {
        const idx = c + k;
        if (idx >= 0 && idx < crossLimit) s += prof[idx] * (5 - Math.abs(k));
      }
      smooth[c] = s;
      if (s > maxProf) maxProf = s;
    }
    if (maxProf <= 0) return null;

    const minSep = Math.max(14, Math.round(crossSpan * 0.085));
    const peaks: Array<{ c: number; val: number }> = [];
    for (let c = cStart + 1; c < cEnd; c++) {
      const v = smooth[c];
      if (v < maxProf * 0.24) continue;
      if (v >= smooth[c - 1] && v >= smooth[c + 1]) {
        peaks.push({ c, val: v });
      }
    }
    peaks.sort((a, b) => b.val - a.val);
    const seeds: number[] = [];
    for (const pk of peaks) {
      if (seeds.every((s) => Math.abs(s - pk.c) >= minSep)) {
        seeds.push(pk.c);
        if (seeds.length >= 8) break;
      }
    }

    const readLum = (a: number, c: number) => (vertical ? lum[a * pw + c] : lum[c * pw + a]);
    const readWt = (a: number, c: number) => (vertical ? weights[a * pw + c] : weights[c * pw + a]);

    const measureSlice = (a: number, centerC: number): number | null => {
      const ci = Math.round(centerC);
      const bgSamples: number[] = [];
      for (const off of [-11, -9, -7, 7, 9, 11]) {
        const cc = ci + off;
        if (cc >= 0 && cc < crossLimit) bgSamples.push(readLum(a, cc));
      }
      if (bgSamples.length < 3) return null;
      bgSamples.sort((x, y) => x - y);
      const localBg = bgSamples[Math.floor(bgSamples.length * 0.72)];
      if (localBg < 70) return null;

      // Reject perpendicular border intersections & touching text fills using flank ink luminance
      const leftFlank = ci - 6 >= 0 ? localBg - readLum(a, ci - 6) : 0;
      const rightFlank = ci + 6 < crossLimit ? localBg - readLum(a, ci + 6) : 0;

      const win = 5;
      let peakInk = 0;
      let peakC = ci;
      for (let dc = -win; dc <= win; dc++) {
        const cc = ci + dc;
        if (cc < 1 || cc >= crossLimit - 1) continue;
        const ink = localBg - readLum(a, cc);
        if (ink > peakInk) {
          peakInk = ink;
          peakC = cc;
        }
      }
      const minContrast = Math.max(24, localBg * 0.14);
      if (peakInk < minContrast) return null;
      if (leftFlank > peakInk * 0.42 || rightFlank > peakInk * 0.42) return null;

      // Also reject wide horizontal ink spans (e.g. text glyphs crossing the column)
      const inkTh = peakInk * 0.34;
      let wSum = 0;
      let cSum = 0;
      let minHit = peakC;
      let maxHit = peakC;
      const cWin = 4;
      for (let dc = -cWin; dc <= cWin; dc++) {
        const cc = peakC + dc;
        if (cc < 0 || cc >= crossLimit) continue;
        const ink = localBg - readLum(a, cc);
        if (ink >= inkTh) {
          wSum += ink;
          cSum += cc * ink;
          if (cc < minHit) minHit = cc;
          if (cc > maxHit) maxHit = cc;
        }
      }
      if (wSum <= 0 || maxHit - minHit > 6) return null;
      return cSum / wSum;
    };

    const curves: Array<Array<{ along: number; cross: number }>> = [];
    const stepA = Math.max(2, Math.round(alongSpan / 95));
    const minCurveSpan = Math.max(40, alongSpan * 0.46);
    const maxGap = Math.max(16, Math.round(alongSpan * 0.14));

    for (const seedC of seeds) {
      // Locate strongest clean slice near the middle of the border band to start tracing outward
      const midA = Math.round((alongMin + alongMax) / 2);
      let startA = -1;
      let startC = seedC;
      let bestScore = -1;
      for (let a = Math.max(2, alongMin + 4); a <= Math.min(alongLimit - 3, alongMax - 4); a += stepA) {
        let localW = 0;
        let localC = seedC;
        for (let dc = -5; dc <= 5; dc++) {
          const cc = seedC + dc;
          if (cc >= 0 && cc < crossLimit) {
            const w = readWt(a, cc);
            if (w > localW) {
              localW = w;
              localC = cc;
            }
          }
        }
        if (localW <= 0) continue;
        const m = measureSlice(a, localC);
        if (m === null) continue;
        const centerPref = 1 - 0.35 * (Math.abs(a - midA) / Math.max(1, alongSpan * 0.5));
        const score = localW * centerPref;
        if (score > bestScore) {
          bestScore = score;
          startA = a;
          startC = m;
        }
      }
      if (startA < 0) continue;

      const pts: Array<{ along: number; cross: number }> = [{ along: startA, cross: startC }];
      for (const dir of [-1, 1]) {
        let curC = startC;
        let gap = 0;
        const padA = Math.max(4, Math.round(alongSpan * 0.04));
        for (
          let a = startA + dir * stepA;
          dir < 0 ? a >= Math.max(2, alongMin - padA) : a <= Math.min(alongLimit - 3, alongMax + padA);
          a += dir * stepA
        ) {
          const m = measureSlice(a, curC);
          if (m !== null && Math.abs(m - curC) <= 3.2) {
            pts.push({ along: a, cross: m });
            curC = curC * 0.65 + m * 0.35;
            gap = 0;
          } else {
            gap += stepA;
            if (gap > maxGap) break;
          }
        }
      }
      pts.sort((p1, p2) => p1.along - p2.along);
      if (pts.length >= 14 && pts[pts.length - 1].along - pts[0].along >= minCurveSpan) {
        curves.push(pts);
      }
    }

    const maxShiftProbe = crossLimit * 0.036;
    const fitted = fitDewarpAxisFromCurves(
      curves,
      alongMin,
      alongMax,
      crossMin,
      crossMax,
      maxShiftProbe,
      0.52
    );
    if (!fitted) return null;

    const invScale = 1 / scale;
    return {
      axisMid: fitted.axisMid * invScale,
      axisHalf: fitted.axisHalf * invScale,
      crossMid: fitted.crossMid * invScale,
      crossHalf: fitted.crossHalf * invScale,
      a1: fitted.a1 * invScale,
      b1: fitted.b1 * invScale,
      a2: fitted.a2 * invScale,
      b2: fitted.b2 * invScale,
      maxShift: fitted.maxShift * invScale
    };
  };

  const xModel = traceAxis(true);
  const yModel = traceAxis(false);
  if (!xModel && !yModel) return null;
  return { x: xModel ?? undefined, y: yModel ?? undefined };
}

/**
 * Estimates smooth local paper illumination via morphological closing (eliminating
 * both broad diagonal shadows and sharp horizontal fold bands), removes torn-edge
 * rim specks, preserves vivid colored ink (blue pen, red stamps), and sharpens text:
 * - 'color': Pure white paper, jet-black printed text, vivid blue/red ink, crisp edges.
 * - 'bw': High-contrast anti-aliased black & white document scan.
 * - 'soft': Gentle shadow removal preserving natural paper grain and soft tones.
 */
function normalizeIlluminationAndScan(
  canvas: HTMLCanvasElement,
  mode: AutoScanMode = 'color',
  upscaleFactor: number = 1
): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Compute morphological closing background on a fast downsampled surface (~520px long edge)
  const bgScale = Math.min(1, 520 / Math.max(w, h));
  const bw = Math.max(24, Math.round(w * bgScale));
  const bh = Math.max(24, Math.round(h * bgScale));

  const small = document.createElement('canvas');
  small.width = bw;
  small.height = bh;
  const sCtx = small.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return;
  sCtx.drawImage(canvas, 0, 0, bw, bh);
  const sd = sCtx.getImageData(0, 0, bw, bh).data;

  const rawL = new Float32Array(bw * bh);
  const sampleChromas: number[] = [];
  const rawLums: number[] = [];

  for (let i = 0; i < bw * bh; i++) {
    const r = sd[i * 4];
    const g = sd[i * 4 + 1];
    const b = sd[i * 4 + 2];
    // Blend luminance with max-channel so blue/red pen strokes don't depress paper estimate
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    rawL[i] = lum * 0.65 + maxC * 0.35;
    if (i % 4 === 0) {
      rawLums.push(lum);
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      sampleChromas.push(maxC - minC);
    }
  }

  // Radius wide enough to bridge bold printed headings yet narrow enough to follow fold bands
  const closeRad = Math.max(5, Math.min(10, Math.round(Math.min(bw, bh) * 0.018)));
  const sL = morphCloseChannel(rawL, bw, bh, closeRad);

  sampleChromas.sort((a, b) => a - b);
  rawLums.sort((a, b) => a - b);
  const medPaperChroma = sampleChromas[Math.floor(sampleChromas.length * 0.5)] ?? 0;
  const globalRefLum = Math.max(195, rawLums[Math.floor(rawLums.length * 0.85)] ?? 230);
  const isColoredPaper = medPaperChroma >= 42;

  const medianOf = (arr: number[], fallback: number): number => {
    if (arr.length === 0) return fallback;
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length * 0.5)] ?? fallback;
  };

  // Coarse 4x4 paper-only white balance grid: removes spatially varying warm/cool lighting
  // casts (e.g. warm desk reflection in one corner) with ZERO color halo around blue/red ink!
  const wbCols = 4;
  const wbRows = 4;
  const wbGridR = new Float32Array(wbCols * wbRows);
  const wbGridG = new Float32Array(wbCols * wbRows);
  const wbGridB = new Float32Array(wbCols * wbRows);

  const globalPaperR: number[] = [];
  const globalPaperG: number[] = [];
  const globalPaperB: number[] = [];
  const globalBrightThresh = rawLums[Math.floor(rawLums.length * 0.6)] ?? 150;
  const globalChromaThresh = Math.max(24, medPaperChroma * 1.8);
  for (let i = 0; i < bw * bh; i += 2) {
    const r = sd[i * 4];
    const g = sd[i * 4 + 1];
    const b = sd[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const ch = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum >= globalBrightThresh && ch <= globalChromaThresh) {
      globalPaperR.push(r / Math.max(30, lum));
      globalPaperG.push(g / Math.max(30, lum));
      globalPaperB.push(b / Math.max(30, lum));
    }
  }
  const gWbR = medianOf(globalPaperR, 1);
  const gWbG = medianOf(globalPaperG, 1);
  const gWbB = medianOf(globalPaperB, 1);

  for (let ry = 0; ry < wbRows; ry++) {
    const cy0 = Math.floor((ry * bh) / wbRows);
    const cy1 = Math.floor(((ry + 1) * bh) / wbRows);
    for (let rx = 0; rx < wbCols; rx++) {
      const cx0 = Math.floor((rx * bw) / wbCols);
      const cx1 = Math.floor(((rx + 1) * bw) / wbCols);
      const cLums: number[] = [];
      const cChs: number[] = [];
      for (let y = cy0; y < cy1; y += 2) {
        const row = y * bw;
        for (let x = cx0; x < cx1; x += 2) {
          const p = (row + x) * 4;
          const r = sd[p], g = sd[p + 1], b = sd[p + 2];
          cLums.push(0.299 * r + 0.587 * g + 0.114 * b);
          cChs.push(Math.max(r, g, b) - Math.min(r, g, b));
        }
      }
      cLums.sort((a, b) => a - b);
      cChs.sort((a, b) => a - b);
      const cLumMin = cLums[Math.floor(cLums.length * 0.55)] ?? globalBrightThresh;
      const cChMax = Math.max(26, (cChs[Math.floor(cChs.length * 0.55)] ?? 18) * 1.45);

      const cr: number[] = [];
      const cg: number[] = [];
      const cb: number[] = [];
      for (let y = cy0; y < cy1; y += 2) {
        const row = y * bw;
        for (let x = cx0; x < cx1; x += 2) {
          const p = (row + x) * 4;
          const r = sd[p], g = sd[p + 1], b = sd[p + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const ch = Math.max(r, g, b) - Math.min(r, g, b);
          if (lum >= cLumMin && ch <= cChMax) {
            const invL = 1 / Math.max(30, lum);
            cr.push(r * invL);
            cg.push(g * invL);
            cb.push(b * invL);
          }
        }
      }
      const ci = ry * wbCols + rx;
      wbGridR[ci] = cr.length >= 16 ? medianOf(cr, gWbR) : gWbR;
      wbGridG[ci] = cg.length >= 16 ? medianOf(cg, gWbG) : gWbG;
      wbGridB[ci] = cb.length >= 16 ? medianOf(cb, gWbB) : gWbB;
    }
  }

  const sampleWb = (grid: Float32Array, nx: number, ny: number): number => {
    const fx = Math.max(0, Math.min(wbCols - 1.0001, nx * wbCols - 0.5));
    const fy = Math.max(0, Math.min(wbRows - 1.0001, ny * wbRows - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = x0 + 1 < wbCols ? x0 + 1 : wbCols - 1;
    const y1 = y0 + 1 < wbRows ? y0 + 1 : wbRows - 1;
    const tx = fx - x0;
    const ty = fy - y0;
    return (
      (grid[y0 * wbCols + x0] * (1 - tx) + grid[y0 * wbCols + x1] * tx) * (1 - ty) +
      (grid[y1 * wbCols + x0] * (1 - tx) + grid[y1 * wbCols + x1] * tx) * ty
    );
  };

  const sampleBilinear = (grid: Float32Array, gx0: number, gx1: number, gy0: number, gy1: number, wx: number, wy: number) => {
    const r0 = gy0 * bw;
    const r1 = gy1 * bw;
    return (
      (grid[r0 + gx0] * (1 - wx) + grid[r0 + gx1] * wx) * (1 - wy) +
      (grid[r1 + gx0] * (1 - wx) + grid[r1 + gx1] * wx) * wy
    );
  };

  if (mode === 'bw') {
    const relL = new Float32Array(w * h);
    const scaleX = (bw - 1) / Math.max(1, w - 1);
    const scaleY = (bh - 1) / Math.max(1, h - 1);

    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const gx0 = Math.floor(fx);
        const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
        const wx = fx - gx0;

        const localBg = Math.max(36, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
        const idx = (row + x) * 4;
        const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        relL[row + x] = Math.min(1.12, lum / localBg);
      }
    }

    // Scale-aware axis-border anti-moiré + bilateral denoise + optical unsharp + anti-aliased curve
    const isUpscaledBw = upscaleFactor > 1.35;
    const stabBw = stabilizeUpscaledAxisBorders(relL, w, h, upscaleFactor);
    const denL = bilateralDenoiseRelL(
      stabBw.rel,
      w,
      h,
      isUpscaledBw ? 0.048 : 0.088,
      isUpscaledBw ? 2.0 : 1.25,
      isUpscaledBw ? 1 : 2
    );
    const sharpL = sharpenRelL(denL, w, h, 0.75, 0.28, upscaleFactor, stabBw.borderMask);
    const localInkGrid = computeLocalInkEnvelope(denL, w, h, bw, bh);

    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const gx0 = Math.floor(fx);
        const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
        const wx = fx - gx0;

        const i = row + x;
        const localInk = sampleBilinear(localInkGrid, gx0, gx1, gy0, gy1, wx, wy);
        const v = Math.round(mapLocalInkTone(sharpL[i], localInk, 'bw'));
        const p = i * 4;
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
      }
    }

    healStrokePinholesBuffer(d, w, h);
    despeckleIsolatedDustBuffer(d, w, h);
    cleanBorderRimBuffer(d, w, h);
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  if (mode === 'pencil') {
    const total = w * h;
    const relL = new Float32Array(total);
    const scaleX = (bw - 1) / Math.max(1, w - 1);
    const scaleY = (bh - 1) / Math.max(1, h - 1);

    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const gx0 = Math.floor(fx);
        const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
        const wx = fx - gx0;
        const bgL = Math.max(38, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
        const i = row + x;
        const p = i * 4;
        const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
        relL[i] = Math.min(1.08, lum / bgL);
      }
    }

    const denL = bilateralDenoiseRelL(relL, w, h, 0.05, 1.1, 1);
    const sharpL = sharpenRelL(denL, w, h, 0.85, 0.24, upscaleFactor);
    for (let i = 0; i < total; i++) {
      const sl = sharpL[i];
      let v: number;
      if (sl >= 0.945) {
        v = 255;
      } else if (sl <= 0.42) {
        v = 12;
      } else {
        const t = (sl - 0.42) / (0.945 - 0.42);
        v = Math.round(12 + Math.pow(t, 1.9) * 243);
      }
      const p = i * 4;
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
    }
    cleanBorderRimBuffer(d, w, h);
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  if (mode === 'whiteboard') {
    const scaleX = (bw - 1) / Math.max(1, w - 1);
    const scaleY = (bh - 1) / Math.max(1, h - 1);
    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const ny = y / Math.max(1, h - 1);
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const gx0 = Math.floor(fx);
        const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
        const wx = fx - gx0;
        const nx = x / Math.max(1, w - 1);
        const bgL = Math.max(40, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
        const bgR = Math.max(36, bgL * sampleWb(wbGridR, nx, ny));
        const bgG = Math.max(36, bgL * sampleWb(wbGridG, nx, ny));
        const bgB = Math.max(36, bgL * sampleWb(wbGridB, nx, ny));
        const p = (row + x) * 4;
        const nr = Math.min(1.12, d[p] / bgR);
        const ng = Math.min(1.12, d[p + 1] / bgG);
        const nb = Math.min(1.12, d[p + 2] / bgB);
        const relLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        const maxN = Math.max(nr, ng, nb);
        const minN = Math.min(nr, ng, nb);
        const chroma = maxN - minN;
        if (relLum >= 0.87 && chroma < 0.085) {
          d[p] = 255;
          d[p + 1] = 255;
          d[p + 2] = 255;
        } else {
          const t = Math.max(0, Math.min(1, (relLum - 0.32) / (0.87 - 0.32)));
          const baseLum = Math.pow(t, 1.55) * 255;
          const boost = chroma > 0.08 ? 2.35 : 1.15;
          const curLum = relLum * 255;
          d[p] = Math.max(0, Math.min(255, Math.round(baseLum + (nr * 255 - curLum) * boost)));
          d[p + 1] = Math.max(0, Math.min(255, Math.round(baseLum + (ng * 255 - curLum) * boost)));
          d[p + 2] = Math.max(0, Math.min(255, Math.round(baseLum + (nb * 255 - curLum) * boost)));
        }
      }
    }
    despeckleIsolatedDustBuffer(d, w, h);
    cleanBorderRimBuffer(d, w, h);
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  const outRGB = new Float32Array(w * h * 3);
  const scaleX = (bw - 1) / Math.max(1, w - 1);
  const scaleY = (bh - 1) / Math.max(1, h - 1);

  if (mode === 'color' && !isColoredPaper) {
    // Pass 1: Linear paper-surface division with coarse 4x4 paper-only white balance
    const total = w * h;
    const relR = new Float32Array(total);
    const relG = new Float32Array(total);
    const relB = new Float32Array(total);
    const relL = new Float32Array(total);

    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const ny = y / Math.max(1, h - 1);
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const gx0 = Math.floor(fx);
        const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
        const wx = fx - gx0;
        const nx = x / Math.max(1, w - 1);

        const bgL = Math.max(38, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
        const bgR = Math.max(34, bgL * sampleWb(wbGridR, nx, ny));
        const bgG = Math.max(34, bgL * sampleWb(wbGridG, nx, ny));
        const bgB = Math.max(34, bgL * sampleWb(wbGridB, nx, ny));

        const i = row + x;
        const p = i * 4;
        const nr = Math.min(1.12, d[p] / bgR);
        const ng = Math.min(1.12, d[p + 1] / bgG);
        const nb = Math.min(1.12, d[p + 2] / bgB);
        relR[i] = nr;
        relG[i] = ng;
        relB[i] = nb;
        relL[i] = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      }
    }

    // Pass 1.5 & 2: Axis-border anti-moiré + bilateral denoise + optical unsharp + CamScanner curve
    const isUpscaledCol = upscaleFactor > 1.35;
    const stabCol = stabilizeUpscaledAxisBorders(relL, w, h, upscaleFactor);
    const denL = bilateralDenoiseRelL(
      stabCol.rel,
      w,
      h,
      isUpscaledCol ? 0.045 : 0.082,
      isUpscaledCol ? 2.2 : 1.35,
      isUpscaledCol ? 1 : 2
    );
    const sharpL = sharpenRelL(denL, w, h, 0.56, 0.22, upscaleFactor, stabCol.borderMask);
    const localInkGrid = computeLocalInkEnvelope(denL, w, h, bw, bh);

    // Pass 3: Local-adaptive print-ready anti-aliased curve + genuine chromatic ink preservation
    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const i = row + x;
        const nr = relR[i];
        const ng = relG[i];
        const nb = relB[i];
        const sl = sharpL[i];
        const maxN = nr > ng ? (nr > nb ? nr : nb) : ng > nb ? ng : nb;
        const minN = nr < ng ? (nr < nb ? nr : nb) : ng < nb ? ng : nb;
        const relChroma = maxN - minN;
        const relSat = relChroma / Math.max(0.22, maxN);
        const oIdx = i * 3;

        if (
          (sl >= 0.885 && relChroma < 0.1) ||
          (sl >= 0.905 && relChroma < 0.24)
        ) {
          outRGB[oIdx] = 255;
          outRGB[oIdx + 1] = 255;
          outRGB[oIdx + 2] = 255;
        } else {
          const fx = x * scaleX;
          const gx0 = Math.floor(fx);
          const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
          const wx = fx - gx0;
          const localInk = sampleBilinear(localInkGrid, gx0, gx1, gy0, gy1, wx, wy);
          const targetLum = mapLocalInkTone(sl, localInk, 'color');

          const lumInkGate =
            sl >= 0.88 ? 0 : sl <= 0.78 ? 1 : (0.88 - sl) / (0.88 - 0.78);
          // Reject warm yellow/brown lighting glare on black printed ink while preserving vivid blue/red inks
          const isWarmBlackCast =
            nr >= ng && ng >= nb && nr - ng < relChroma * 0.62 && relSat < 0.48;
          if (isWarmBlackCast || lumInkGate <= 0 || relChroma <= 0.1 || relSat <= 0.24) {
            outRGB[oIdx] = targetLum;
            outRGB[oIdx + 1] = targetLum;
            outRGB[oIdx + 2] = targetLum;
          } else {
            const ct = Math.min(1, (relChroma - 0.1) / (0.155 - 0.1));
            const st = Math.min(1, (relSat - 0.24) / (0.32 - 0.24));
            const colorWeight =
              ct * ct * (3 - 2 * ct) * (st * st * (3 - 2 * st)) * lumInkGate;
            const curLum = relL[i] * 255;
            const inkDark =
              sl >= 0.88 ? 255 : Math.pow(Math.max(0, sl / 0.88), 1.55) * 255;
            const chromaBoost = 1.75;
            const colR = Math.max(
              0,
              Math.min(255, inkDark + (nr * 255 - curLum) * chromaBoost)
            );
            const colG = Math.max(
              0,
              Math.min(255, inkDark + (ng * 255 - curLum) * chromaBoost)
            );
            const colB = Math.max(
              0,
              Math.min(255, inkDark + (nb * 255 - curLum) * chromaBoost)
            );
            const invW = 1 - colorWeight;
            outRGB[oIdx] = targetLum * invW + colR * colorWeight;
            outRGB[oIdx + 1] = targetLum * invW + colG * colorWeight;
            outRGB[oIdx + 2] = targetLum * invW + colB * colorWeight;
          }
        }
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const gy0 = Math.floor(fy);
      const gy1 = gy0 + 1 < bh ? gy0 + 1 : bh - 1;
      const wy = fy - gy0;
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const gx0 = Math.floor(fx);
        const gx1 = gx0 + 1 < bw ? gx0 + 1 : bw - 1;
        const wx = fx - gx0;

        const idx = (row + x) * 4;
        const r = d[idx];
        const g = d[idx + 1];
        const b = d[idx + 2];
        const oIdx = (row + x) * 3;

        if (mode === 'soft') {
          const bgL = Math.max(42, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
          const targetBg = isColoredPaper ? globalRefLum : 250;
          const gain = Math.min(2.3, targetBg / bgL);
          let nr = Math.min(255, r * gain);
          let ng = Math.min(255, g * gain);
          let nb = Math.min(255, b * gain);
          const nLum = (0.299 * nr + 0.587 * ng + 0.114 * nb) / 255;
          if (nLum < 0.78) {
            const factor = 0.86 + 0.14 * (nLum / 0.78);
            nr *= factor;
            ng *= factor;
            nb *= factor;
          }
          outRGB[oIdx] = nr;
          outRGB[oIdx + 1] = ng;
          outRGB[oIdx + 2] = nb;
          continue;
        }

        // Colored security paper (e.g. blue/green ruhsat)
        const bgL = Math.max(42, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
        const gain = Math.min(2.4, globalRefLum / bgL);
        let nr = Math.min(255, r * gain);
        let ng = Math.min(255, g * gain);
        let nb = Math.min(255, b * gain);
        const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        if (lum < globalRefLum * 0.76) {
          const rel = lum / globalRefLum;
          const darken = Math.max(0.28, Math.pow(rel / 0.76, 1.35));
          nr *= darken;
          ng *= darken;
          nb *= darken;
        }
        outRGB[oIdx] = nr;
        outRGB[oIdx + 1] = ng;
        outRGB[oIdx + 2] = nb;
      }
    }
  }

  // Restraint post-curve edge polish only for tonal modes (white-paper 'color' already uses
  // pre-curve sharpening + tight anti-aliased curve so skipping prevents speckle re-amplification)
  const sharpAmt = mode === 'soft' ? 0.18 : isColoredPaper ? 0.14 : 0;
  if (sharpAmt > 0) {
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const o = i * 3;
        const p = i * 4;
        const tl = (i - w - 1) * 3;
        const tc = (i - w) * 3;
        const tr = (i - w + 1) * 3;
        const ml = (i - 1) * 3;
        const mr = (i + 1) * 3;
        const bl = (i + w - 1) * 3;
        const bc = (i + w) * 3;
        const br = (i + w + 1) * 3;

        for (let c = 0; c < 3; c++) {
          const center = outRGB[o + c];
          const blur =
            (outRGB[tl + c] +
              2 * outRGB[tc + c] +
              outRGB[tr + c] +
              2 * outRGB[ml + c] +
              4 * center +
              2 * outRGB[mr + c] +
              outRGB[bl + c] +
              2 * outRGB[bc + c] +
              outRGB[br + c]) /
            16;
          const diff = center - blur;
          const v =
            Math.abs(diff) > 10 && (center < 250 || blur < 250)
              ? center + diff * sharpAmt
              : center;
          d[p + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
        }
      }
    }
  } else {
    const total = w * h;
    for (let i = 0; i < total; i++) {
      const o = i * 3;
      const p = i * 4;
      const r = outRGB[o];
      const g = outRGB[o + 1];
      const b = outRGB[o + 2];
      d[p] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
      d[p + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
      d[p + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
    }
  }

  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      d[x * 4 + c] = Math.round(outRGB[x * 3 + c]);
      const bi = (h - 1) * w + x;
      d[bi * 4 + c] = Math.round(outRGB[bi * 3 + c]);
    }
  }
  for (let y = 0; y < h; y++) {
    const li = y * w;
    const ri = li + (w - 1);
    for (let c = 0; c < 3; c++) {
      d[li * 4 + c] = Math.round(outRGB[li * 3 + c]);
      d[ri * 4 + c] = Math.round(outRGB[ri * 3 + c]);
    }
  }

  if (!isColoredPaper && mode === 'color') {
    healStrokePinholesBuffer(d, w, h);
    despeckleIsolatedDustBuffer(d, w, h);
    cleanBorderRimBuffer(d, w, h);
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Lightweight live-camera quad detector running on a downscaled canvas (default 320px).
 * Returns 4 page corners in the canvas's pixel coordinates, or `null` when no clear sheet is found.
 */
export function detectDocumentQuadOnCanvas(
  canvas: HTMLCanvasElement,
  maxSmall: number = 320,
  minAreaRatio: number = 0.22
): QuadCorners | null {
  return detectDocumentQuad(canvas, maxSmall, minAreaRatio);
}

/**
 * Detects the center spine gutter (within 40%–60% X) of an open book/notebook spread
 * and splits it into two separate cleaned A4-ready pages (left page, then right page).
 */
export async function splitBookSpreadDataUrl(
  dataUrl: string,
  options: { splitRatio?: number; cleanSpineShadow?: boolean } = {}
): Promise<{
  left: { dataUrl: string; width: number; height: number };
  right: { dataUrl: string; width: number; height: number };
  splitRatio: number;
}> {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w < 40 || h < 20) {
    throw new Error('Çift sayfa bölmek için görüntü çok küçük.');
  }

  let splitRatio = options.splitRatio ?? 0.5;
  if (options.splitRatio === undefined) {
    const pw = Math.min(480, w);
    const ph = Math.max(40, Math.round((h / w) * pw));
    const pc = document.createElement('canvas');
    pc.width = pw;
    pc.height = ph;
    const pctx = pc.getContext('2d', { willReadFrequently: true });
    if (pctx) {
      pctx.drawImage(img, 0, 0, pw, ph);
      const pd = pctx.getImageData(0, 0, pw, ph).data;
      const xStart = Math.round(pw * 0.42);
      const xEnd = Math.round(pw * 0.58);
      const yStart = Math.round(ph * 0.08);
      const yEnd = Math.round(ph * 0.92);
      let bestX = Math.round(pw * 0.5);
      let bestScore = Number.POSITIVE_INFINITY;
      for (let x = xStart; x <= xEnd; x++) {
        let lumSum = 0;
        let gradSum = 0;
        let cnt = 0;
        for (let y = yStart; y < yEnd; y++) {
          const i = (y * pw + x) * 4;
          const lum = 0.299 * pd[i] + 0.587 * pd[i + 1] + 0.114 * pd[i + 2];
          lumSum += lum;
          if (x > 0 && x < pw - 1) {
            const il = (y * pw + x - 1) * 4;
            const ir = (y * pw + x + 1) * 4;
            const ll = 0.299 * pd[il] + 0.587 * pd[il + 1] + 0.114 * pd[il + 2];
            const lr = 0.299 * pd[ir] + 0.587 * pd[ir + 1] + 0.114 * pd[ir + 2];
            gradSum += Math.abs(lr - ll);
          }
          cnt++;
        }
        const avgLum = lumSum / Math.max(1, cnt);
        const avgGrad = gradSum / Math.max(1, cnt);
        const centerBias = Math.abs(x / pw - 0.5) * 45;
        const score = avgLum * 0.8 + avgGrad * 1.4 + centerBias;
        if (score < bestScore) {
          bestScore = score;
          bestX = x;
        }
      }
      splitRatio = Math.max(0.4, Math.min(0.6, bestX / pw));
    }
  }

  const splitX = Math.max(10, Math.min(w - 10, Math.round(w * splitRatio)));
  const trimMargin = Math.min(12, Math.round(w * 0.004));

  const renderHalf = (sx: number, sw: number) => {
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Sayfa tuvali oluşturulamadı.');
    ctx.drawImage(img, sx, 0, sw, h, 0, 0, sw, h);
    if (options.cleanSpineShadow !== false) {
      normalizeIlluminationAndScan(c, 'soft', 1);
    }
    return {
      dataUrl: c.toDataURL('image/png'),
      width: sw,
      height: h
    };
  };

  const leftW = Math.max(16, splitX - trimMargin);
  const rightX = Math.min(w - 16, splitX + trimMargin);
  const rightW = Math.max(16, w - rightX);

  return {
    left: renderHalf(0, leftW),
    right: renderHalf(rightX, rightW),
    splitRatio
  };
}

/**
 * Detects document corners on a dataUrl for pre-filling the interactive 4-corner
 * perspective crop tool. Returns detected corners or a clean 6% inset quad fallback.
 */
export async function detectDocumentQuadForDataUrl(
  dataUrl: string
): Promise<{ quad: QuadCorners; detected: boolean }> {
  const img = await loadImage(dataUrl);
  const detected = detectDocumentQuad(img);
  if (detected) {
    return { quad: detected, detected: true };
  }
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const mx = Math.round(w * 0.06);
  const my = Math.round(h * 0.06);
  return {
    quad: [
      { x: mx, y: my },
      { x: w - mx, y: my },
      { x: w - mx, y: h - my },
      { x: mx, y: h - my }
    ],
    detected: false
  };
}

/**
 * Applies manual 4-corner perspective rectification to a dataUrl (and optionally a
 * companion originalDataUrl so Before/After comparison stays 100% aligned).
 */
export async function warpPerspectiveDataUrl(
  dataUrl: string,
  quad: QuadCorners,
  companionOriginalDataUrl?: string
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  warpedOriginalDataUrl?: string;
}> {
  const img = await loadImage(dataUrl);
  const outCanvas = warpPerspective(img, quad);
  let warpedOriginalDataUrl: string | undefined;

  if (companionOriginalDataUrl) {
    try {
      const origImg = await loadImage(companionOriginalDataUrl);
      if (
        origImg.naturalWidth === img.naturalWidth &&
        origImg.naturalHeight === img.naturalHeight
      ) {
        warpedOriginalDataUrl = warpPerspective(origImg, quad).toDataURL('image/jpeg', 0.92);
      } else {
        const scaledQuad: QuadCorners = quad.map((pt) => ({
          x: (pt.x / img.naturalWidth) * origImg.naturalWidth,
          y: (pt.y / img.naturalHeight) * origImg.naturalHeight
        })) as QuadCorners;
        const origWarped = warpPerspective(origImg, scaledQuad);
        if (origWarped.width !== outCanvas.width || origWarped.height !== outCanvas.height) {
          const fit = document.createElement('canvas');
          fit.width = outCanvas.width;
          fit.height = outCanvas.height;
          fit.getContext('2d')?.drawImage(origWarped, 0, 0, fit.width, fit.height);
          warpedOriginalDataUrl = fit.toDataURL('image/jpeg', 0.92);
        } else {
          warpedOriginalDataUrl = origWarped.toDataURL('image/jpeg', 0.92);
        }
      }
    } catch {
      // keep existing original if companion warp fails
    }
  }

  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    width: outCanvas.width,
    height: outCanvas.height,
    warpedOriginalDataUrl
  };
}

/**
 * One-click "Otomatik Düzelt" pipeline:
 * 1. Detects paper sheet on desk/background and estimates printed content/table geometry
 *    rectification (fixing both tilt and residual perspective keystone).
 * 2. Executes ONE single Catmull-Rom bicubic warp directly from the full-res original
 *    (eliminating double-resampling blur).
 * 3. Applies morphological illumination normalization, vivid color-ink preservation,
 *    edge-aware sharpening, and torn-border rim cleanup ('color' | 'bw' | 'soft').
 * 4. Optionally warps `originalToSyncDataUrl` with the exact same composed homography
 *    so Before/After comparison aligns 1:1.
 */
export async function autoEnhanceDocumentDataUrl(
  dataUrl: string,
  options?: {
    skipCrop?: boolean;
    mode?: AutoScanMode;
    originalToSyncDataUrl?: string;
  }
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  cropped: boolean;
  syncedOriginalDataUrl?: string;
}> {
  const img = await loadImage(dataUrl);
  const quad = options?.skipCrop ? null : detectDocumentQuad(img);
  const scanMode: AutoScanMode = options?.mode ?? 'color';
  const cropped = Boolean(quad);

  const { dstW, dstH, upscaleFactor } = computeTargetDimensions(img.naturalWidth, img.naturalHeight, quad);
  const dstRect: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 }
  ];
  const srcQuad: [Point2D, Point2D, Point2D, Point2D] = quad ?? [
    { x: 0, y: 0 },
    { x: img.naturalWidth - 1, y: 0 },
    { x: img.naturalWidth - 1, y: img.naturalHeight - 1 },
    { x: 0, y: img.naturalHeight - 1 }
  ];

  const Hbase = computeHomography(srcQuad, dstRect);
  const Hrefine = estimateContentRectificationHomography(img, Hbase, cropped, dstW, dstH);
  const Htotal = Hbase && Hrefine ? composeHomography3x3(Hbase, Hrefine) : Hbase;
  const dewarpField = estimateContentDewarpField(img, Htotal, dstW, dstH);

  const buildSinglePassWarped = (
    sourceImg: HTMLImageElement,
    srcQuadForImg: [Point2D, Point2D, Point2D, Point2D]
  ): HTMLCanvasElement => {
    const Hb = computeHomography(srcQuadForImg, dstRect);
    const Ht = Hb && Hrefine ? composeHomography3x3(Hb, Hrefine) : Hb;
    if (Ht) {
      return warpWithHomographyBicubic(sourceImg, Ht, dstW, dstH, [255, 255, 255], dewarpField, upscaleFactor);
    }
    const c = document.createElement('canvas');
    c.width = dstW;
    c.height = dstH;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sourceImg, 0, 0, dstW, dstH);
    }
    return c;
  };

  const workCanvas = Htotal
    ? warpWithHomographyBicubic(img, Htotal, dstW, dstH, [255, 255, 255], dewarpField, upscaleFactor)
    : buildSinglePassWarped(img, srcQuad);

  if (scanMode === 'adaptive') {
    applyAdaptiveShadowCleanOnCanvas(workCanvas);
  } else {
    normalizeIlluminationAndScan(workCanvas, scanMode, upscaleFactor);
  }

  let syncedOriginalDataUrl: string | undefined;
  if (options?.originalToSyncDataUrl) {
    try {
      const origImg = await loadImage(options.originalToSyncDataUrl);
      const mappedSrcQuad: [Point2D, Point2D, Point2D, Point2D] =
        origImg.naturalWidth !== img.naturalWidth ||
        origImg.naturalHeight !== img.naturalHeight
          ? (srcQuad.map((pt) => ({
              x: (pt.x / img.naturalWidth) * origImg.naturalWidth,
              y: (pt.y / img.naturalHeight) * origImg.naturalHeight
            })) as [Point2D, Point2D, Point2D, Point2D])
          : srcQuad;
      const origWarped = buildSinglePassWarped(origImg, mappedSrcQuad);
      syncedOriginalDataUrl = origWarped.toDataURL('image/jpeg', 0.92);
    } catch {
      // ignore fallback
    }
  }

  return {
    dataUrl: workCanvas.toDataURL('image/png'),
    width: workCanvas.width,
    height: workCanvas.height,
    cropped,
    syncedOriginalDataUrl
  };
}

/**
 * Fine manual angle deskew (-15°..+15°) with border-matched paper background fill.
 */
export async function rotateDataUrlByAngle(
  dataUrl: string,
  angleDeg: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const src = document.createElement('canvas');
  src.width = img.naturalWidth;
  src.height = img.naturalHeight;
  src.getContext('2d')?.drawImage(img, 0, 0);
  const out = rotateCanvasLevel(src, angleDeg);
  return {
    dataUrl: out.toDataURL('image/png'),
    width: out.width,
    height: out.height
  };
}

/**
 * Flips an image horizontally ('h') or vertically ('v').
 */
export async function flipDataUrl(
  dataUrl: string,
  axis: 'h' | 'v'
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas oluşturulamadı.');
  ctx.save();
  if (axis === 'h') {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  } else {
    ctx.translate(0, canvas.height);
    ctx.scale(1, -1);
  }
  ctx.drawImage(img, 0, 0);
  ctx.restore();
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height
  };
}

/**
 * Combines two images (e.g. front & back of an ID card / vehicle registration)
 * neatly stacked and centered on a crisp A4 portrait page (1654x2339 @ 200 DPI).
 */
export async function combineTwoPagesToA4(
  topDataUrl: string,
  bottomDataUrl: string
): Promise<{ dataUrl: string; width: number; height: number }> {
  const [img1, img2] = await Promise.all([
    loadImage(topDataUrl),
    loadImage(bottomDataUrl)
  ]);

  const a4W = 1654;
  const a4H = 2339;
  const marginX = 110;
  const marginY = 110;
  const gapY = 70;
  const slotW = a4W - marginX * 2;
  const slotH = Math.floor((a4H - marginY * 2 - gapY) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = a4W;
  canvas.height = a4H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A4 sayfası oluşturulamadı.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, a4W, a4H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const drawSlot = (img: HTMLImageElement, topY: number) => {
    const scale = Math.min(slotW / img.naturalWidth, slotH / img.naturalHeight);
    const dw = Math.round(img.naturalWidth * scale);
    const dh = Math.round(img.naturalHeight * scale);
    const dx = Math.round((a4W - dw) / 2);
    const dy = Math.round(topY + (slotH - dh) / 2);
    ctx.drawImage(img, dx, dy, dw, dh);
  };

  drawSlot(img1, marginY);
  drawSlot(img2, marginY + slotH + gapY);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: a4W,
    height: a4H
  };
}

/**
 * Adaptive shadow & lighting cleaner powered by morphological paper-surface closing,
 * coarse 4x4 paper white balance, vivid color-ink preservation, and edge-aware sharpening.
 */
export function applyAdaptiveShadowCleanOnCanvas(canvas: HTMLCanvasElement): void {
  normalizeIlluminationAndScan(canvas, 'color');
}

export async function adaptiveShadowCleanDataUrl(
  dataUrl: string
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas oluşturulamadı.');
  ctx.drawImage(img, 0, 0);
  applyAdaptiveShadowCleanOnCanvas(canvas);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height
  };
}

export interface PhotoDimensionCapability {
  min?: number;
  max?: number;
  step?: number;
}

/**
 * Computes aspect-ratio-preserving, step-aligned `ImageCapture.takePhoto` dimensions
 * capped at `maxEdge`. Prevents sending invalid square pairs (e.g. 4096x4096 on an
 * 8160x6120 4:3 sensor) that cause mobile Camera2 HAL to reject `takePhoto` and drop
 * silently to blurry video-preview frames.
 */
export function computeSafePhotoSettings(
  caps: {
    imageWidth?: PhotoDimensionCapability;
    imageHeight?: PhotoDimensionCapability;
  } | null | undefined,
  maxEdge: number = 4096
): { imageWidth: number; imageHeight: number } | undefined {
  const maxW = caps?.imageWidth?.max;
  const maxH = caps?.imageHeight?.max;
  if (!maxW || !maxH || maxW <= 0 || maxH <= 0) return undefined;
  const scale = Math.min(1, maxEdge / Math.max(maxW, maxH));
  const align = (val: number, cap?: PhotoDimensionCapability): number => {
    const min = cap?.min && cap.min > 0 ? cap.min : 1;
    const max = cap?.max && cap.max >= min ? cap.max : val;
    const step = cap?.step && cap.step > 0 ? cap.step : 1;
    const clamped = Math.max(min, Math.min(max, val));
    const aligned = min + Math.floor((clamped - min + step * 0.001) / step) * step;
    return Math.round(Math.max(min, Math.min(max, aligned)));
  };
  return {
    imageWidth: align(maxW * scale, caps?.imageWidth),
    imageHeight: align(maxH * scale, caps?.imageHeight)
  };
}

/**
 * Picks the highest live-stream resolution a camera track exposes (capped at `maxEdge`) when it is
 * larger than what the stream is currently delivering. Returns `null` when no lift is possible.
 */
export function pickMaxStreamResolution(
  caps: { width?: { max?: number }; height?: { max?: number } } | null | undefined,
  settings: { width?: number; height?: number } | null | undefined,
  maxEdge: number = 4096
): { width: number; height: number } | null {
  const maxW = caps?.width?.max;
  const maxH = caps?.height?.max;
  if (!maxW || !maxH || maxW <= 0 || maxH <= 0) return null;
  const scale = Math.min(1, maxEdge / Math.max(maxW, maxH));
  const width = Math.round(maxW * scale);
  const height = Math.round(maxH * scale);
  const curArea = (settings?.width || 0) * (settings?.height || 0);
  return width * height > curArea ? { width, height } : null;
}

export type CameraFlashMode = 'on' | 'off' | 'auto' | 'torch';
export type FillLightMode = 'auto' | 'off' | 'flash';

/**
 * Merges the selected flash mode into `ImageCapture.takePhoto` options.
 * Maps `'torch'` and `'off'` to `'off'` so Camera2 HAL never falls back to its default
 * auto-flash strobe when `fillLightMode` is left undefined.
 */
export function buildTakePhotoOptions(
  baseSettings: { imageWidth: number; imageHeight: number } | undefined,
  flashMode: CameraFlashMode,
  supportedFillLightModes?: readonly FillLightMode[]
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = baseSettings ? { ...baseSettings } : {};
  if (supportedFillLightModes && supportedFillLightModes.length > 0) {
    const mapped: FillLightMode =
      flashMode === 'on' ? 'flash' : flashMode === 'torch' ? 'off' : flashMode;
    if (supportedFillLightModes.includes(mapped)) {
      out.fillLightMode = mapped;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Centers and fits any image cleanly on a print-ready white A4 page (1654x2339 @ 200 DPI).
 */
export async function fitImageToA4DataUrl(
  dataUrl: string
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const a4W = 1654;
  const a4H = 2339;
  const margin = 96;
  const slotW = a4W - margin * 2;
  const slotH = a4H - margin * 2;

  const canvas = document.createElement('canvas');
  canvas.width = a4W;
  canvas.height = a4H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A4 sayfası oluşturulamadı.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, a4W, a4H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const scale = Math.min(slotW / img.naturalWidth, slotH / img.naturalHeight);
  const dw = Math.round(img.naturalWidth * scale);
  const dh = Math.round(img.naturalHeight * scale);
  const dx = Math.round((a4W - dw) / 2);
  const dy = Math.round((a4H - dh) / 2);
  ctx.drawImage(img, dx, dy, dw, dh);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: a4W,
    height: a4H
  };
}
