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

  // Inset quad by ~1.3% toward center so dark desk border never leaks into white paper
  const qCx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const qCy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  for (let i = 0; i < 4; i++) {
    quad[i] = {
      x: quad[i].x + (qCx - quad[i].x) * 0.013,
      y: quad[i].y + (qCy - quad[i].y) * 0.013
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
 * Warps a perspective document quad into a high-resolution rectangular canvas
 * (minimum 1600px on the long edge for crisp zoomable typography).
 */
function warpPerspective(
  img: HTMLImageElement,
  quad: [Point2D, Point2D, Point2D, Point2D]
): HTMLCanvasElement {
  const [tl, tr, br, bl] = quad;
  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  const rawW = Math.max(200, Math.round((topW + botW) / 2));
  const rawH = Math.max(200, Math.round((leftH + rightH) / 2));

  // Upsample cleanly during perspective warp so diagonal lines & characters stay smooth on zoom
  const minLongEdge = 1750;
  const maxLongEdge = 2600;
  const curLong = Math.max(rawW, rawH);
  const scaleOut =
    curLong < minLongEdge
      ? Math.min(2.4, minLongEdge / curLong)
      : curLong > maxLongEdge
      ? maxLongEdge / curLong
      : 1;

  const dstW = Math.round(rawW * scaleOut);
  const dstH = Math.round(rawH * scaleOut);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0);
  const srcData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height).data;
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;

  const H = computeHomography(quad, [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 }
  ]);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = dstW;
  outCanvas.height = dstH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true })!;

  if (!H) {
    outCtx.drawImage(img, 0, 0, dstW, dstH);
    return outCanvas;
  }

  const outImg = outCtx.createImageData(dstW, dstH);
  const dst = outImg.data;

  for (let v = 0; v < dstH; v++) {
    for (let u = 0; u < dstW; u++) {
      const denom = H[6] * u + H[7] * v + H[8];
      const sx = (H[0] * u + H[1] * v + H[2]) / denom;
      const sy = (H[3] * u + H[4] * v + H[5]) / denom;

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

      const dIdx = (v * dstW + u) * 4;
      dst[dIdx] = Math.round(
        srcData[i00] * w00 +
          srcData[i10] * w10 +
          srcData[i01] * w01 +
          srcData[i11] * w11
      );
      dst[dIdx + 1] = Math.round(
        srcData[i00 + 1] * w00 +
          srcData[i10 + 1] * w10 +
          srcData[i01 + 1] * w01 +
          srcData[i11 + 1] * w11
      );
      dst[dIdx + 2] = Math.round(
        srcData[i00 + 2] * w00 +
          srcData[i10 + 2] * w10 +
          srcData[i01 + 2] * w01 +
          srcData[i11 + 2] * w11
      );
      dst[dIdx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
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
 * Measures the true residual skew angle (-5°..+5°) of printed text lines & table
 * borders using horizontal projection variance, then rotates cleanly with white
 * background fill so tables and lines become dead-level (0.0°).
 */
function deskewByContentLines(
  canvas: HTMLCanvasElement
): { canvas: HTMLCanvasElement; angleDeg: number } {
  const w = canvas.width;
  const h = canvas.height;
  const probeSize = 420;
  const scale = Math.min(1, probeSize / Math.max(w, h));
  const pw = Math.max(80, Math.round(w * scale));
  const ph = Math.max(80, Math.round(h * scale));

  const probe = document.createElement('canvas');
  probe.width = pw;
  probe.height = ph;
  const pCtx = probe.getContext('2d', { willReadFrequently: true });
  if (!pCtx) return { canvas, angleDeg: 0 };
  pCtx.drawImage(canvas, 0, 0, pw, ph);
  const d = pCtx.getImageData(0, 0, pw, ph).data;

  // Adaptive ink threshold so colored security paper (e.g. blue ruhsat) is not treated as ink
  const lums = new Float32Array(pw * ph);
  const sampleLums: number[] = [];
  for (let i = 0; i < pw * ph; i++) {
    const lum = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    lums[i] = lum;
    if (i % 4 === 0) sampleLums.push(lum);
  }
  sampleLums.sort((a, b) => a - b);
  const paperLum = sampleLums[Math.floor(sampleLums.length * 0.78)] ?? 240;
  const inkThresh = Math.max(40, Math.min(210, paperLum - 32));

  const ink = new Uint8Array(pw * ph);
  let inkCount = 0;
  for (let i = 0; i < pw * ph; i++) {
    if (lums[i] < inkThresh) {
      ink[i] = 1;
      inkCount++;
    }
  }
  if (inkCount < 40) return { canvas, angleDeg: 0 };

  const evalAngle = (deg: number): number => {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const cx = pw / 2;
    const cy = ph / 2;
    const rowBins = new Int32Array(ph);

    const x0 = Math.round(pw * 0.05);
    const x1 = Math.round(pw * 0.95);
    const y0 = Math.round(ph * 0.05);
    const y1 = Math.round(ph * 0.95);

    for (let y = y0; y < y1; y++) {
      const dy = y - cy;
      const row = y * pw;
      for (let x = x0; x < x1; x++) {
        if (ink[row + x] === 0) continue;
        const ry = Math.round((x - cx) * sinA + dy * cosA + cy);
        if (ry >= 0 && ry < ph) {
          rowBins[ry]++;
        }
      }
    }

    let energy = 0;
    for (let y = 0; y < ph; y++) {
      const c = rowBins[y];
      energy += c * c;
    }
    return energy;
  };

  let bestAngle = 0;
  let bestEnergy = evalAngle(0);
  for (let deg = -5.0; deg <= 5.05; deg += 0.5) {
    const e = evalAngle(deg);
    if (e > bestEnergy) {
      bestEnergy = e;
      bestAngle = deg;
    }
  }
  const coarseBest = bestAngle;
  for (let deg = coarseBest - 0.6; deg <= coarseBest + 0.65; deg += 0.1) {
    const e = evalAngle(deg);
    if (e > bestEnergy) {
      bestEnergy = e;
      bestAngle = deg;
    }
  }

  if (Math.abs(bestAngle) < 0.2) {
    return { canvas, angleDeg: 0 };
  }

  return { canvas: rotateCanvasLevel(canvas, bestAngle), angleDeg: bestAngle };
}

/**
 * Estimates smooth local paper illumination, removes diagonal shadows completely,
 * and supports three scan modes:
 * - 'color': Preserves blue signatures, red stamps/numbers, and colored document frames
 *            while making shadowed white paper pure white and sharpening text.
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

  const cell = Math.max(18, Math.min(48, Math.round(Math.min(w, h) / 34)));
  const gw = Math.max(2, Math.ceil(w / cell));
  const gh = Math.max(2, Math.ceil(h / cell));

  const gridR = new Float32Array(gw * gh);
  const gridG = new Float32Array(gw * gh);
  const gridB = new Float32Array(gw * gh);
  const gridL = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const y0 = gy * cell;
    const y1 = Math.min(h, y0 + cell);
    for (let gx = 0; gx < gw; gx++) {
      const x0 = gx * cell;
      const x1 = Math.min(w, x0 + cell);
      const rs: number[] = [];
      const gs: number[] = [];
      const bs: number[] = [];
      const ls: number[] = [];
      const step = w > 1200 ? 2 : 1;
      for (let y = y0; y < y1; y += step) {
        const row = y * w;
        for (let x = x0; x < x1; x += step) {
          const i = (row + x) * 4;
          rs.push(d[i]);
          gs.push(d[i + 1]);
          bs.push(d[i + 2]);
          ls.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
        }
      }
      rs.sort((a, b) => a - b);
      gs.sort((a, b) => a - b);
      bs.sort((a, b) => a - b);
      ls.sort((a, b) => a - b);
      const p88 = Math.floor(ls.length * 0.88);
      gridR[gy * gw + gx] = rs[p88] ?? 200;
      gridG[gy * gw + gx] = gs[p88] ?? 200;
      gridB[gy * gw + gx] = bs[p88] ?? 200;
      gridL[gy * gw + gx] = ls[p88] ?? 200;
    }
  }

  const smooth3x3 = (src: Float32Array): Float32Array => {
    const out = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= gw) continue;
            sum += src[ny * gw + nx];
            cnt++;
          }
        }
        out[gy * gw + gx] = sum / cnt;
      }
    }
    return out;
  };

  const sR = smooth3x3(gridR);
  const sG = smooth3x3(gridG);
  const sB = smooth3x3(gridB);
  const sL = smooth3x3(gridL);

  if (mode === 'bw') {
    const normLum = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / cell - 0.5));
      const gy0 = Math.floor(fy);
      const gy1 = Math.min(gh - 1, gy0 + 1);
      const wy = fy - gy0;

      for (let x = 0; x < w; x++) {
        const fx = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / cell - 0.5));
        const gx0 = Math.floor(fx);
        const gx1 = Math.min(gw - 1, gx0 + 1);
        const wx = fx - gx0;

        const localBg = Math.max(
          36,
          sL[gy0 * gw + gx0] * (1 - wx) * (1 - wy) +
            sL[gy0 * gw + gx1] * wx * (1 - wy) +
            sL[gy1 * gw + gx0] * (1 - wx) * wy +
            sL[gy1 * gw + gx1] * wx * wy
        );

        const idx = (y * w + x) * 4;
        const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        const rel = lum / localBg;

        let outVal: number;
        if (rel >= 0.915) {
          outVal = 255;
        } else if (rel <= 0.56) {
          outVal = Math.max(0, (rel / 0.56) * 14);
        } else {
          const t = (rel - 0.56) / (0.915 - 0.56);
          const s = t * t * (3 - 2 * t);
          outVal = 14 + Math.pow(s, 1.95) * 241;
        }
        normLum[y * w + x] = outVal;
      }
    }

    const sharpened = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const center = normLum[i];
        const blur =
          (normLum[i - 1] + normLum[i + 1] + normLum[i - w] + normLum[i + w]) * 0.25;
        sharpened[i] = Math.max(0, Math.min(255, center + (center - blur) * 0.22));
      }
    }

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const c = sharpened[i];
        let finalVal = c;
        if (c > 20 && c < 238) {
          const avg8 =
            (sharpened[i - 1] +
              sharpened[i + 1] +
              sharpened[i - w] +
              sharpened[i + w] +
              sharpened[i - w - 1] +
              sharpened[i - w + 1] +
              sharpened[i + w - 1] +
              sharpened[i + w + 1]) /
            8;
          finalVal = c * 0.65 + avg8 * 0.35;
        }
        const v = Math.max(0, Math.min(255, Math.round(finalVal)));
        const p = i * 4;
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
      }
    }

    for (let x = 0; x < w; x++) {
      const vTop = Math.round(normLum[x]);
      d[x * 4] = d[x * 4 + 1] = d[x * 4 + 2] = vTop;
      const bIdx = ((h - 1) * w + x) * 4;
      const vBot = Math.round(normLum[(h - 1) * w + x]);
      d[bIdx] = d[bIdx + 1] = d[bIdx + 2] = vBot;
    }
    for (let y = 0; y < h; y++) {
      const lIdx = y * w;
      const vLeft = Math.round(normLum[lIdx]);
      d[lIdx * 4] = d[lIdx * 4 + 1] = d[lIdx * 4 + 2] = vLeft;
      const rIdx = lIdx + (w - 1);
      const vRight = Math.round(normLum[rIdx]);
      d[rIdx * 4] = d[rIdx * 4 + 1] = d[rIdx * 4 + 2] = vRight;
    }

    ctx.putImageData(imgData, 0, 0);
    return;
  }

  // Detect whether the document itself is printed on colored security paper (e.g. blue/green ruhsat)
  const cellChromas: number[] = [];
  const cellLums: number[] = [];
  for (let i = 0; i < gw * gh; i++) {
    const mx = Math.max(sR[i], sG[i], sB[i]);
    const mn = Math.min(sR[i], sG[i], sB[i]);
    cellChromas.push(mx - mn);
    cellLums.push(sL[i]);
  }
  cellChromas.sort((a, b) => a - b);
  cellLums.sort((a, b) => a - b);
  const medPaperChroma = cellChromas[Math.floor(cellChromas.length * 0.5)] ?? 0;
  const globalRefLum = Math.max(195, cellLums[Math.floor(cellLums.length * 0.85)] ?? 230);
  const isColoredPaper = medPaperChroma >= 42;

  const outRGB = new Float32Array(w * h * 3);

  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / cell - 0.5));
    const gy0 = Math.floor(fy);
    const gy1 = Math.min(gh - 1, gy0 + 1);
    const wy = fy - gy0;

    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / cell - 0.5));
      const gx0 = Math.floor(fx);
      const gx1 = Math.min(gw - 1, gx0 + 1);
      const wx = fx - gx0;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;
      const c00 = gy0 * gw + gx0;
      const c10 = gy0 * gw + gx1;
      const c01 = gy1 * gw + gx0;
      const c11 = gy1 * gw + gx1;

      const idx = (y * w + x) * 4;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const oIdx = (y * w + x) * 3;

      if (mode === 'soft') {
        // Gentle shadow removal preserving paper texture, colored backgrounds & soft pencil strokes
        const bgL = Math.max(
          42,
          sL[c00] * w00 + sL[c10] * w10 + sL[c01] * w01 + sL[c11] * w11
        );
        const targetBg = isColoredPaper ? globalRefLum : 247;
        const gain = Math.min(2.3, targetBg / bgL);
        let nr = Math.min(255, r * gain);
        let ng = Math.min(255, g * gain);
        let nb = Math.min(255, b * gain);
        // Subtle S-curve contrast boost on dark strokes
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

      // mode === 'color': Crisp Color Document Scan
      if (isColoredPaper) {
        const bgL = Math.max(
          42,
          sL[c00] * w00 + sL[c10] * w10 + sL[c01] * w01 + sL[c11] * w11
        );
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
        // White/cream paper: local white-balance removes warm cast + shadows while keeping colored ink!
        const bgR = Math.max(
          38,
          sR[c00] * w00 + sR[c10] * w10 + sR[c01] * w01 + sR[c11] * w11
        );
        const bgG = Math.max(
          38,
          sG[c00] * w00 + sG[c10] * w10 + sG[c01] * w01 + sG[c11] * w11
        );
        const bgB = Math.max(
          38,
          sB[c00] * w00 + sB[c10] * w10 + sB[c01] * w01 + sB[c11] * w11
        );

        const nr = Math.min(1.12, r / bgR);
        const ng = Math.min(1.12, g / bgG);
        const nb = Math.min(1.12, b / bgB);
        const relLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        const relChroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);

        if (relLum >= 0.912 && relChroma < 0.13) {
          outRGB[oIdx] = 255;
          outRGB[oIdx + 1] = 255;
          outRGB[oIdx + 2] = 255;
        } else {
          let targetLum: number;
          if (relLum <= 0.55) {
            targetLum = Math.max(0, (relLum / 0.55) * 16);
          } else if (relLum >= 0.925) {
            targetLum = 255;
          } else {
            const t = (relLum - 0.55) / (0.925 - 0.55);
            const s = t * t * (3 - 2 * t);
            targetLum = 16 + Math.pow(s, 1.75) * 239;
          }

          if (relChroma < 0.115) {
            outRGB[oIdx] = targetLum;
            outRGB[oIdx + 1] = targetLum;
            outRGB[oIdx + 2] = targetLum;
          } else {
            // Vivid chromatic ink (blue signature, red stamp/number, colored border)
            const cur255R = nr * 255;
            const cur255G = ng * 255;
            const cur255B = nb * 255;
            const curLum = relLum * 255;
            const chromaBoost = 1.26;
            const baseL = Math.min(curLum * 0.94, Math.max(targetLum, curLum * 0.68));
            outRGB[oIdx] = Math.max(
              0,
              Math.min(255, baseL + (cur255R - curLum) * chromaBoost)
            );
            outRGB[oIdx + 1] = Math.max(
              0,
              Math.min(255, baseL + (cur255G - curLum) * chromaBoost)
            );
            outRGB[oIdx + 2] = Math.max(
              0,
              Math.min(255, baseL + (cur255B - curLum) * chromaBoost)
            );
          }
        }
      }
    }
  }

  // Subtle crisp unsharp pass across RGB channels
  const sharpAmt = mode === 'soft' ? 0.14 : 0.2;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const o = i * 3;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        const center = outRGB[o + c];
        const blur =
          (outRGB[(i - 1) * 3 + c] +
            outRGB[(i + 1) * 3 + c] +
            outRGB[(i - w) * 3 + c] +
            outRGB[(i + w) * 3 + c]) *
          0.25;
        d[p + c] = Math.max(
          0,
          Math.min(255, Math.round(center + (center - blur) * sharpAmt))
        );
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
 * 1. Detects paper sheet on desk/background and warps to high-DPI rectangle.
 * 2. Normalizes illumination & removes diagonal shadows ('color' | 'bw' | 'soft').
 * 3. Measures true content/table-line skew and straightens to 0.0° level.
 * 4. Optionally warps & deskews `originalToSyncDataUrl` identically so Compare aligns 1:1.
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

  let workCanvas: HTMLCanvasElement;
  let cropped = false;

  const buildUnfilteredWarped = (sourceImg: HTMLImageElement, srcQuad: QuadCorners | null) => {
    if (srcQuad) {
      return warpPerspective(sourceImg, srcQuad);
    }
    const srcW = sourceImg.naturalWidth;
    const srcH = sourceImg.naturalHeight;
    const minLongEdge = 1750;
    const curLong = Math.max(srcW, srcH);
    const scaleOut = curLong < minLongEdge ? Math.min(2.2, minLongEdge / curLong) : 1;

    const c = document.createElement('canvas');
    c.width = Math.round(srcW * scaleOut);
    c.height = Math.round(srcH * scaleOut);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sourceImg, 0, 0, c.width, c.height);
    }
    return c;
  };

  workCanvas = buildUnfilteredWarped(img, quad);
  cropped = Boolean(quad);

  if (scanMode === 'adaptive') {
    applyAdaptiveShadowCleanOnCanvas(workCanvas);
  } else {
    normalizeIlluminationAndScan(workCanvas, scanMode);
  }

  const { canvas: leveledCanvas, angleDeg } = deskewByContentLines(workCanvas);

  let syncedOriginalDataUrl: string | undefined;
  if (options?.originalToSyncDataUrl) {
    try {
      const origImg = await loadImage(options.originalToSyncDataUrl);
      const mappedQuad =
        quad &&
        (origImg.naturalWidth !== img.naturalWidth ||
          origImg.naturalHeight !== img.naturalHeight)
          ? (quad.map((pt) => ({
              x: (pt.x / img.naturalWidth) * origImg.naturalWidth,
              y: (pt.y / img.naturalHeight) * origImg.naturalHeight
            })) as QuadCorners)
          : quad;
      const origWarped = buildUnfilteredWarped(origImg, mappedQuad);
      const origLeveled = rotateCanvasLevel(origWarped, angleDeg);
      if (
        origLeveled.width !== leveledCanvas.width ||
        origLeveled.height !== leveledCanvas.height
      ) {
        const fit = document.createElement('canvas');
        fit.width = leveledCanvas.width;
        fit.height = leveledCanvas.height;
        fit.getContext('2d')?.drawImage(origLeveled, 0, 0, fit.width, fit.height);
        syncedOriginalDataUrl = fit.toDataURL('image/jpeg', 0.92);
      } else {
        syncedOriginalDataUrl = origLeveled.toDataURL('image/jpeg', 0.92);
      }
    } catch {
      // ignore fallback
    }
  }

  return {
    dataUrl: leveledCanvas.toDataURL('image/png'),
    width: leveledCanvas.width,
    height: leveledCanvas.height,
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
