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
  img: HTMLImageElement
): [Point2D, Point2D, Point2D, Point2D] | null {
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const maxSmall = 560;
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
  if (areaRatio < 0.25 || areaRatio > 0.94) {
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

  // Inset quad by ~1.8% toward center so dark desk / torn paper edges never leak into white paper
  const qCx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const qCy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  for (let i = 0; i < 4; i++) {
    quad[i] = {
      x: quad[i].x + (qCx - quad[i].x) * 0.018,
      y: quad[i].y + (qCy - quad[i].y) * 0.018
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
): { dstW: number; dstH: number } {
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
  }

  const minLongEdge = 2050;
  const maxLongEdge = 2800;
  const curLong = Math.max(rawW, rawH);
  const scaleOut =
    curLong < minLongEdge
      ? Math.min(2.6, minLongEdge / curLong)
      : curLong > maxLongEdge
      ? maxLongEdge / curLong
      : 1;

  return {
    dstW: Math.round(rawW * scaleOut),
    dstH: Math.round(rawH * scaleOut)
  };
}

/**
 * Warps a source image into `dstW x dstH` via a single 3x3 homography using
 * Catmull-Rom bicubic interpolation for crisp, sharp typography and table lines.
 */
function warpWithHomographyBicubic(
  img: HTMLImageElement,
  H: Float64Array,
  dstW: number,
  dstH: number,
  oobFill: [number, number, number] = [255, 255, 255]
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

  for (let v = 0; v < dstH; v++) {
    const vH1 = h1 * v + h2;
    const vH4 = h4 * v + h5;
    const vH7 = h7 * v + h8;
    const rowOff = v * dstW;

    for (let u = 0; u < dstW; u++) {
      const denom = h6 * u + vH7;
      const sx = (h0 * u + vH1) / denom;
      const sy = (h3 * u + vH4) / denom;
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

      // Catmull-Rom cubic weights (a = -0.5)
      const fx2 = fx * fx;
      const fx3 = fx2 * fx;
      const wx0 = -0.5 * fx3 + fx2 - 0.5 * fx;
      const wx1 = 1.5 * fx3 - 2.5 * fx2 + 1.0;
      const wx2 = -1.5 * fx3 + 2.0 * fx2 + 0.5 * fx;
      const wx3 = 0.5 * fx3 - 0.5 * fx2;

      const fy2 = fy * fy;
      const fy3 = fy2 * fy;
      const wy0 = -0.5 * fy3 + fy2 - 0.5 * fy;
      const wy1 = 1.5 * fy3 - 2.5 * fy2 + 1.0;
      const wy2 = -1.5 * fy3 + 2.0 * fy2 + 0.5 * fy;
      const wy3 = 0.5 * fy3 - 0.5 * fy2;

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
  const { dstW, dstH } = computeTargetDimensions(img.naturalWidth, img.naturalHeight, quad);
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
  return warpWithHomographyBicubic(img, H, dstW, dstH);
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
export function cleanBorderRimBuffer(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): number {
  if (w < 20 || h < 20) return 0;
  const maxDepth = Math.max(8, Math.min(48, Math.round(Math.min(w, h) * 0.028)));
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let cleaned = 0;

  const isDark = (idx: number) => {
    const p = idx * 4;
    return 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2] < 232;
  };

  const seeds: number[] = [];
  for (let x = 0; x < w; x++) {
    seeds.push(x);
    seeds.push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    seeds.push(y * w);
    seeds.push(y * w + (w - 1));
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

/**
 * Estimates a corrective homography `H_refine` (in `dstW x dstH` coordinates)
 * by measuring the true slopes of printed horizontal & vertical borders/text lines
 * via directional-gradient Radon projection on a fast low-res probe warp.
 * Straightens BOTH residual tilt AND trapezoidal keystone perspective so tables
 * become dead-level (0.0°) and perfectly symmetric (90.0°) in a single warp pass.
 */
function estimateContentRectificationHomography(
  img: HTMLImageElement,
  quad: [Point2D, Point2D, Point2D, Point2D] | null,
  dstW: number,
  dstH: number
): Float64Array | null {
  const probeLong = 460;
  const scale = Math.min(1, probeLong / Math.max(dstW, dstH));
  const pw = Math.max(80, Math.round(dstW * scale));
  const ph = Math.max(80, Math.round(dstH * scale));

  // Build fast probe canvas warped by initial quad
  const probe = document.createElement('canvas');
  probe.width = pw;
  probe.height = ph;
  const pCtx = probe.getContext('2d', { willReadFrequently: true });
  if (!pCtx) return null;

  if (quad) {
    const Hprobe = computeHomography(quad, [
      { x: 0, y: 0 },
      { x: pw - 1, y: 0 },
      { x: pw - 1, y: ph - 1 },
      { x: 0, y: ph - 1 }
    ]);
    if (!Hprobe) return null;
    const srcC = document.createElement('canvas');
    const srcScale = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
    const sw = Math.max(80, Math.round(img.naturalWidth * srcScale));
    const sh = Math.max(80, Math.round(img.naturalHeight * srcScale));
    srcC.width = sw;
    srcC.height = sh;
    const sCtx = srcC.getContext('2d', { willReadFrequently: true });
    if (!sCtx) return null;
    sCtx.drawImage(img, 0, 0, sw, sh);
    const sData = sCtx.getImageData(0, 0, sw, sh).data;
    const pImg = pCtx.createImageData(pw, ph);
    const pd = pImg.data;
    for (let v = 0; v < ph; v++) {
      for (let u = 0; u < pw; u++) {
        const denom = Hprobe[6] * u + Hprobe[7] * v + Hprobe[8];
        const sx = ((Hprobe[0] * u + Hprobe[1] * v + Hprobe[2]) / denom) * srcScale;
        const sy = ((Hprobe[3] * u + Hprobe[4] * v + Hprobe[5]) / denom) * srcScale;
        const x0 = Math.max(0, Math.min(sw - 2, Math.floor(sx)));
        const y0 = Math.max(0, Math.min(sh - 2, Math.floor(sy)));
        const fx = Math.max(0, Math.min(1, sx - x0));
        const fy = Math.max(0, Math.min(1, sy - y0));
        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        const di = (v * pw + u) * 4;
        pd[di] = Math.round(sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11);
        pd[di + 1] = Math.round(sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11);
        pd[di + 2] = Math.round(sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11);
        pd[di + 3] = 255;
      }
    }
    pCtx.putImageData(pImg, 0, 0);
  } else {
    pCtx.drawImage(img, 0, 0, pw, ph);
  }

  const d = pCtx.getImageData(0, 0, pw, ph).data;
  const lum = new Float32Array(pw * ph);
  for (let i = 0; i < pw * ph; i++) {
    lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }

  // Directional gradient weights + 5-tap continuity filter isolate straight printed
  // horizontal/vertical borders while suppressing curved handwriting strokes
  const hRaw = new Float32Array(pw * ph);
  const vRaw = new Float32Array(pw * ph);
  for (let y = 1; y < ph - 1; y++) {
    const row = y * pw;
    for (let x = 1; x < pw - 1; x++) {
      const gx = Math.abs(lum[row + x + 1] - lum[row + x - 1]);
      const gy = Math.abs(lum[row + pw + x] - lum[row - pw + x]);
      const hw = gy - gx * 0.9;
      const vw = gx - gy * 0.9;
      if (hw > 12) hRaw[row + x] = hw;
      if (vw > 12) vRaw[row + x] = vw;
    }
  }
  const hWeight = new Float32Array(pw * ph);
  const vWeight = new Float32Array(pw * ph);
  for (let y = 2; y < ph - 2; y++) {
    const row = y * pw;
    for (let x = 2; x < pw - 2; x++) {
      const idx = row + x;
      if (hRaw[idx] > 0) {
        const hCont =
          (hRaw[idx - 2] > 0 ? 1 : 0) +
          (hRaw[idx - 1] > 0 ? 1 : 0) +
          1 +
          (hRaw[idx + 1] > 0 ? 1 : 0) +
          (hRaw[idx + 2] > 0 ? 1 : 0);
        if (hCont >= 3) hWeight[idx] = hRaw[idx] * (hCont >= 5 ? 2.4 : 1.0);
      }
      if (vRaw[idx] > 0) {
        const vCont =
          (vRaw[idx - 2 * pw] > 0 ? 1 : 0) +
          (vRaw[idx - pw] > 0 ? 1 : 0) +
          1 +
          (vRaw[idx + pw] > 0 ? 1 : 0) +
          (vRaw[idx + 2 * pw] > 0 ? 1 : 0);
        if (vCont >= 3) vWeight[idx] = vRaw[idx] * (vCont >= 5 ? 2.4 : 1.0);
      }
    }
  }

  const cx = pw / 2;
  const cy = ph / 2;

  const findBestSlope = (
    weights: Float32Array,
    horizontal: boolean,
    x0: number,
    x1: number,
    y0: number,
    y1: number
  ): { deg: number; slope: number; sharpness: number } => {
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
            const b = Math.round(y - slope * (x - cx));
            if (b >= 0 && b < binCount) bins[b] += w;
          }
        }
      } else {
        for (let y = y0; y < y1; y++) {
          const row = y * pw;
          const dy = y - cy;
          for (let x = x0; x < x1; x++) {
            const w = weights[row + x];
            if (w === 0) continue;
            const b = Math.round(x - slope * dy);
            if (b >= 0 && b < binCount) bins[b] += w;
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
    for (let deg = centerDeg - 0.36; deg <= centerDeg + 0.38; deg += 0.06) {
      const e = evalDeg(deg);
      if (e > bestEnergy) {
        bestEnergy = e;
        bestDeg = deg;
      }
    }

    return {
      deg: bestDeg,
      slope: Math.tan((bestDeg * Math.PI) / 180),
      sharpness: bestEnergy / medEnergy
    };
  };

  // Find the actual ink/border content bounding box so documents whose printed table sits
  // only in the top third (e.g. half-filled A4 sheets) still rectify accurately, and scan
  // outer-left / outer-right thirds so center table dividers never mask outer keystone tilt!
  const mx = Math.max(2, Math.round(pw * 0.01));
  const my = Math.max(2, Math.round(ph * 0.015));

  let cX0 = pw - mx;
  let cX1 = mx;
  let cY0 = ph - my;
  let cY1 = my;
  let edgePxCount = 0;
  for (let y = my; y < ph - my; y++) {
    const row = y * pw;
    for (let x = mx; x < pw - mx; x++) {
      if (hWeight[row + x] > 0 || vWeight[row + x] > 0) {
        if (x < cX0) cX0 = x;
        if (x > cX1) cX1 = x;
        if (y < cY0) cY0 = y;
        if (y > cY1) cY1 = y;
        edgePxCount++;
      }
    }
  }
  if (edgePxCount < 40 || cX1 - cX0 < pw * 0.2 || cY1 - cY0 < ph * 0.08) {
    cX0 = mx;
    cX1 = pw - mx;
    cY0 = my;
    cY1 = ph - my;
  }

  const contentW = Math.max(20, cX1 - cX0);
  const contentH = Math.max(20, cY1 - cY0);
  const contentMidY = Math.round((cY0 + cY1) / 2);
  const padY = Math.max(3, Math.round(contentH * 0.06));
  const padX = Math.max(3, Math.round(contentW * 0.04));

  const hx0 = Math.max(mx, cX0 - padX);
  const hx1 = Math.min(pw - mx, cX1 + padX);
  const hy0 = Math.max(my, cY0 - padY);
  const hy1 = Math.min(ph - my, cY1 + padY);

  const topH = findBestSlope(hWeight, true, hx0, hx1, hy0, Math.min(hy1, contentMidY + padY));
  const botH = findBestSlope(hWeight, true, hx0, hx1, Math.max(hy0, contentMidY - padY), hy1);
  const allH = findBestSlope(hWeight, true, hx0, hx1, hy0, hy1);

  // Strictly outer-left 34% and outer-right 34% of content width so center dividers never vote
  const leftEndX = Math.min(pw - mx, Math.round(cX0 + contentW * 0.34));
  const rightStartX = Math.max(mx, Math.round(cX1 - contentW * 0.34));
  const leftV = findBestSlope(vWeight, false, hx0, leftEndX, hy0, hy1);
  const rightV = findBestSlope(vWeight, false, rightStartX, hx1, hy0, hy1);

  let mTop = 0;
  let mBot = 0;
  let hasHoriz = false;
  if (
    contentH >= ph * 0.16 &&
    topH.sharpness >= 1.3 &&
    botH.sharpness >= 1.3 &&
    Math.abs(topH.deg - botH.deg) <= 4.2
  ) {
    mTop = topH.slope;
    mBot = botH.slope;
    hasHoriz = true;
  } else if (allH.sharpness >= 1.25) {
    mTop = allH.slope;
    mBot = allH.slope;
    hasHoriz = true;
  }

  let kLeft = 0;
  let kRight = 0;
  let hasVert = false;
  if (
    leftV.sharpness >= 1.28 &&
    rightV.sharpness >= 1.28 &&
    Math.abs(leftV.deg - rightV.deg) <= 4.5
  ) {
    kLeft = leftV.slope;
    kRight = rightV.slope;
    hasVert = true;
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

  // Skip negligible corrections (< 0.16°)
  const minSlope = Math.tan((0.16 * Math.PI) / 180);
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
  const topLine: [Point2D, Point2D] = [
    { x: 0, y: -mTop * dCx },
    { x: dstW - 1, y: mTop * dCx }
  ];
  const botLine: [Point2D, Point2D] = [
    { x: 0, y: dstH - 1 - mBot * dCx },
    { x: dstW - 1, y: dstH - 1 + mBot * dCx }
  ];
  const leftLine: [Point2D, Point2D] = [
    { x: -kLeft * dCy, y: 0 },
    { x: kLeft * dCy, y: dstH - 1 }
  ];
  const rightLine: [Point2D, Point2D] = [
    { x: dstW - 1 - kRight * dCy, y: 0 },
    { x: dstW - 1 + kRight * dCy, y: dstH - 1 }
  ];

  const pTL = intersectLines(topLine[0], topLine[1], leftLine[0], leftLine[1]);
  const pTR = intersectLines(topLine[0], topLine[1], rightLine[0], rightLine[1]);
  const pBR = intersectLines(botLine[0], botLine[1], rightLine[0], rightLine[1]);
  const pBL = intersectLines(botLine[0], botLine[1], leftLine[0], leftLine[1]);
  if (!pTL || !pTR || !pBR || !pBL) return null;

  // Keep refined corners safely inside the detected paper so dark desk edges never re-enter
  const maxOutX = quad ? dstW * 0.024 : 0;
  const maxOutY = quad ? dstH * 0.024 : 0;
  const pts: [Point2D, Point2D, Point2D, Point2D] = [pTL, pTR, pBR, pBL];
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
  if (shrink < 0.85) return null;
  if (shrink < 1) {
    for (let i = 0; i < 4; i++) {
      pts[i] = {
        x: dCx + (pts[i].x - dCx) * shrink,
        y: dCy + (pts[i].y - dCy) * shrink
      };
    }
  }

  return computeHomography(pts, [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 }
  ]);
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
  mode: AutoScanMode = 'color'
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
    const normLum = new Float32Array(w * h);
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
        const rel = lum / localBg;

        let outVal: number;
        if (rel >= 0.875) {
          outVal = 255;
        } else if (rel <= 0.44) {
          outVal = Math.max(0, (rel / 0.44) * 10);
        } else {
          const t = (rel - 0.44) / (0.875 - 0.44);
          const s = t * t * (3 - 2 * t);
          outVal = 10 + Math.pow(s, 1.65) * 245;
        }
        normLum[row + x] = outVal;
      }
    }

    // 3x3 Gaussian-weighted edge-aware sharpening
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const center = normLum[i];
        const blur =
          (normLum[i - w - 1] +
            2 * normLum[i - w] +
            normLum[i - w + 1] +
            2 * normLum[i - 1] +
            4 * center +
            2 * normLum[i + 1] +
            normLum[i + w - 1] +
            2 * normLum[i + w] +
            normLum[i + w + 1]) /
          16;
        const diff = center - blur;
        const val =
          Math.abs(diff) > 3 && (center < 252 || blur < 252)
            ? center + diff * 0.48
            : center;
        const v = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
        const p = i * 4;
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
      }
    }

    for (let x = 0; x < w; x++) {
      const vTop = Math.round(normLum[x]);
      d[x * 4] = d[x * 4 + 1] = d[x * 4 + 2] = vTop;
      const bi = (h - 1) * w + x;
      const vBot = Math.round(normLum[bi]);
      d[bi * 4] = d[bi * 4 + 1] = d[bi * 4 + 2] = vBot;
    }
    for (let y = 0; y < h; y++) {
      const li = y * w;
      const vLeft = Math.round(normLum[li]);
      d[li * 4] = d[li * 4 + 1] = d[li * 4 + 2] = vLeft;
      const ri = li + (w - 1);
      const vRight = Math.round(normLum[ri]);
      d[ri * 4] = d[ri * 4 + 1] = d[ri * 4 + 2] = vRight;
    }

    cleanBorderRimBuffer(d, w, h);
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  const outRGB = new Float32Array(w * h * 3);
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

      // mode === 'color': CamScanner-grade Crisp Color Document Scan
      if (isColoredPaper) {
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
      } else {
        // White/cream paper: luminance morphological background * coarse 4x4 paper white balance
        // removes all shadows, fold bands, and warm/cool corner casts with ZERO ink halo!
        const nx = x / Math.max(1, w - 1);
        const ny = y / Math.max(1, h - 1);
        const bgL = Math.max(38, sampleBilinear(sL, gx0, gx1, gy0, gy1, wx, wy));
        const bgR = Math.max(34, bgL * sampleWb(wbGridR, nx, ny));
        const bgG = Math.max(34, bgL * sampleWb(wbGridG, nx, ny));
        const bgB = Math.max(34, bgL * sampleWb(wbGridB, nx, ny));

        const nr = Math.min(1.12, r / bgR);
        const ng = Math.min(1.12, g / bgG);
        const nb = Math.min(1.12, b / bgB);
        const relLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        const maxN = nr > ng ? (nr > nb ? nr : nb) : ng > nb ? ng : nb;
        const minN = nr < ng ? (nr < nb ? nr : nb) : ng < nb ? ng : nb;
        const relChroma = maxN - minN;
        const relSat = relChroma / Math.max(0.22, maxN);

        // Spotless snow-white background snap for achromatic paper, grain, fold haze,
        // and warm/cool highlight casts (real ink never sits above relLum >= 0.90)
        if (
          (relLum >= 0.855 && relChroma < 0.09) ||
          (relLum >= 0.895 && relChroma < 0.22)
        ) {
          outRGB[oIdx] = 255;
          outRGB[oIdx + 1] = 255;
          outRGB[oIdx + 2] = 255;
        } else {
          // Crisp achromatic S-curve (jet black text + clean fine dotted lines)
          let targetLum: number;
          if (relLum <= 0.42) {
            targetLum = Math.max(0, (relLum / 0.42) * 10);
          } else if (relLum >= 0.868) {
            targetLum = 255;
          } else {
            const t = (relLum - 0.42) / (0.868 - 0.42);
            const s = t * t * (3 - 2 * t);
            targetLum = 10 + Math.pow(s, 1.5) * 245;
          }

          // Saturation-aware smooth chromatic blend gated out of bright paper highlights
          // so warm paper corners stay pure white while blue pen & red stamps stay vivid
          const colorSignal = Math.max(relChroma, relSat * 0.52);
          const lumInkGate =
            relLum >= 0.88
              ? 0
              : relLum <= 0.78
              ? 1
              : (0.88 - relLum) / (0.88 - 0.78);
          if (colorSignal <= 0.06 || lumInkGate <= 0) {
            outRGB[oIdx] = targetLum;
            outRGB[oIdx + 1] = targetLum;
            outRGB[oIdx + 2] = targetLum;
          } else {
            const ct = Math.min(1, (colorSignal - 0.06) / (0.14 - 0.06));
            const colorWeight = ct * ct * (3 - 2 * ct) * lumInkGate;
            const curLum = relLum * 255;
            const inkDark =
              relLum >= 0.89
                ? 255
                : Math.pow(Math.max(0, relLum / 0.89), 1.48) * 255;
            const chromaBoost = 1.65;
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
  }

  // Edge-aware 3x3 Gaussian-weighted Unsharp Mask (sharp text & lines, zero paper noise)
  const sharpAmt = mode === 'soft' ? 0.22 : 0.52;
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
          Math.abs(diff) > 3 && (center < 252 || blur < 252)
            ? center + diff * sharpAmt
            : center;
        d[p + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      }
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
    cleanBorderRimBuffer(d, w, h);
  }

  ctx.putImageData(imgData, 0, 0);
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

  const { dstW, dstH } = computeTargetDimensions(img.naturalWidth, img.naturalHeight, quad);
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
  const Hrefine = estimateContentRectificationHomography(img, quad, dstW, dstH);
  const Htotal = Hbase && Hrefine ? composeHomography3x3(Hbase, Hrefine) : Hbase;

  const buildSinglePassWarped = (
    sourceImg: HTMLImageElement,
    srcQuadForImg: [Point2D, Point2D, Point2D, Point2D]
  ): HTMLCanvasElement => {
    const Hb = computeHomography(srcQuadForImg, dstRect);
    const Ht = Hb && Hrefine ? composeHomography3x3(Hb, Hrefine) : Hb;
    if (Ht) {
      return warpWithHomographyBicubic(sourceImg, Ht, dstW, dstH);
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
    ? warpWithHomographyBicubic(img, Htotal, dstW, dstH)
    : buildSinglePassWarped(img, srcQuad);

  if (scanMode === 'adaptive') {
    applyAdaptiveShadowCleanOnCanvas(workCanvas);
  } else {
    normalizeIlluminationAndScan(workCanvas, scanMode);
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
 * Local integral-image illumination division + adaptive contrast normalization.
 * Eliminates harsh phone shadows and yellow ambient lighting while preserving crisp ink
 * and colored stamps/signatures on bright white paper.
 */
export function applyAdaptiveShadowCleanOnCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Compute local background on a fast downsampled grid for O(N) speed even at 4K
  const scale = Math.min(1, 320 / Math.max(w, h));
  const sw = Math.max(16, Math.round(w * scale));
  const sh = Math.max(16, Math.round(h * scale));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sCtx = small.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return;
  sCtx.drawImage(canvas, 0, 0, sw, sh);
  const sd = sCtx.getImageData(0, 0, sw, sh).data;

  // Local max-percentile (morphological closing approximation) to estimate paper surface without ink bleed
  const rad = Math.max(6, Math.round(Math.min(sw, sh) * 0.06));
  const stride = sw + 1;
  const intR = new Float64Array((sw + 1) * (sh + 1));
  const intG = new Float64Array((sw + 1) * (sh + 1));
  const intB = new Float64Array((sw + 1) * (sh + 1));

  // First pass: soft highlight bias so dark text strokes contribute less to local paper estimate
  const paperR = new Float32Array(sw * sh);
  const paperG = new Float32Array(sw * sh);
  const paperB = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let maxLum = -1;
      let mr = 240;
      let mg = 240;
      let mb = 240;
      const y0 = Math.max(0, y - 3);
      const y1 = Math.min(sh - 1, y + 3);
      const x0 = Math.max(0, x - 3);
      const x1 = Math.min(sw - 1, x + 3);
      for (let yy = y0; yy <= y1; yy += 2) {
        for (let xx = x0; xx <= x1; xx += 2) {
          const i = (yy * sw + xx) * 4;
          const lum = 0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2];
          if (lum > maxLum) {
            maxLum = lum;
            mr = sd[i];
            mg = sd[i + 1];
            mb = sd[i + 2];
          }
        }
      }
      const pi = y * sw + x;
      paperR[pi] = mr;
      paperG[pi] = mg;
      paperB[pi] = mb;
    }
  }

  // Build integral images of local paper estimate
  for (let y = 1; y <= sh; y++) {
    let rowR = 0;
    let rowG = 0;
    let rowB = 0;
    for (let x = 1; x <= sw; x++) {
      const pi = (y - 1) * sw + (x - 1);
      rowR += paperR[pi];
      rowG += paperG[pi];
      rowB += paperB[pi];
      const idx = y * stride + x;
      intR[idx] = intR[idx - stride] + rowR;
      intG[idx] = intG[idx - stride] + rowG;
      intB[idx] = intB[idx - stride] + rowB;
    }
  }

  // Smooth local background map
  const bgR = new Float32Array(sw * sh);
  const bgG = new Float32Array(sw * sh);
  const bgB = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(sh, y + rad + 1);
    for (let x = 0; x < sw; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(sw, x + rad + 1);
      const area = Math.max(1, (x1 - x0) * (y1 - y0));
      const a = y0 * stride + x0;
      const b = y0 * stride + x1;
      const c = y1 * stride + x0;
      const e = y1 * stride + x1;
      const pi = y * sw + x;
      bgR[pi] = Math.max(40, (intR[e] - intR[b] - intR[c] + intR[a]) / area);
      bgG[pi] = Math.max(40, (intG[e] - intG[b] - intG[c] + intG[a]) / area);
      bgB[pi] = Math.max(40, (intB[e] - intB[b] - intB[c] + intB[a]) / area);
    }
  }

  // Divide full-resolution image by bilinearly interpolated local background
  for (let y = 0; y < h; y++) {
    const fy = (y / Math.max(1, h - 1)) * (sh - 1);
    const iy0 = Math.floor(fy);
    const iy1 = Math.min(sh - 1, iy0 + 1);
    const ty = fy - iy0;
    for (let x = 0; x < w; x++) {
      const fx = (x / Math.max(1, w - 1)) * (sw - 1);
      const ix0 = Math.floor(fx);
      const ix1 = Math.min(sw - 1, ix0 + 1);
      const tx = fx - ix0;

      const i00 = iy0 * sw + ix0;
      const i10 = iy0 * sw + ix1;
      const i01 = iy1 * sw + ix0;
      const i11 = iy1 * sw + ix1;

      const br =
        (bgR[i00] * (1 - tx) + bgR[i10] * tx) * (1 - ty) +
        (bgR[i01] * (1 - tx) + bgR[i11] * tx) * ty;
      const bg =
        (bgG[i00] * (1 - tx) + bgG[i10] * tx) * (1 - ty) +
        (bgG[i01] * (1 - tx) + bgG[i11] * tx) * ty;
      const bb =
        (bgB[i00] * (1 - tx) + bgB[i10] * tx) * (1 - ty) +
        (bgB[i01] * (1 - tx) + bgB[i11] * tx) * ty;

      const idx = (y * w + x) * 4;
      let r = (d[idx] / br) * 252;
      let g = (d[idx + 1] / bg) * 252;
      let b = (d[idx + 2] / bb) * 252;

      // Clean near-white paper & deepen crisp ink while keeping colored stamps intact
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 224 && sat < 24) {
        r = 255;
        g = 255;
        b = 255;
      } else if (lum < 170) {
        const boost = 0.88;
        r *= boost;
        g *= boost;
        b *= boost;
      }

      d[idx] = Math.max(0, Math.min(255, Math.round(r)));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      d[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }

  ctx.putImageData(imgData, 0, 0);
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
