import { BoundingBox, FontFamilyOption, TextStyle } from '../types';

export interface RegionAnalysis {
  style: TextStyle;
  isDarkText: boolean;
  bgColor: [number, number, number];
  inkColor: [number, number, number];
  inkMask: Uint8Array;
  regionX: number;
  regionY: number;
  regionW: number;
  regionH: number;
  debug?: {
    glyphCount: number;
    capHeight: number;
    estimatedBlur: number;
    serifScore: number;
    stemRatio: number;
    scaleX: number;
    letterSpacing: number;
    topCandidates: Array<{
      family: string;
      weight: string;
      fontSize: number;
      score: number;
      ncc: number;
      massErr: number;
      widthErr: number;
    }>;
  };
}

interface GlyphComponent {
  id: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  subpixelHeight: number;
  subpixelBottom: number;
  area: number;
  cx: number;
  cy: number;
}

const CANDIDATE_FAMILIES: FontFamilyOption[] = [
  '"Times New Roman", Georgia, serif',
  'Arial, Helvetica, sans-serif',
  '"Segoe UI", Roboto, "Helvetica Neue", sans-serif',
  'Tahoma, Geneva, sans-serif',
  '"Courier New", "Liberation Mono", monospace',
  'Verdana, Geneva, sans-serif'
];

// Only 400 (Regular) and 700 (Bold) — Windows DirectWrite snaps 600 straight to 700 bold!
const CANDIDATE_WEIGHTS: Array<'400' | '700'> = ['400', '700'];

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function colorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
}

function percentile(arr: number[], p: number, fallback: number): number {
  if (arr.length === 0) return fallback;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(sorted.length * p)));
  return sorted[idx];
}

function roundHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

/**
 * Estimates sub-pixel 50%-contrast top and bottom edges of an individual glyph
 * component directly from continuous `targetGray`, eliminating the +1px discrete
 * pixel-index inflation that makes small/medium edited fonts slightly taller.
 */
function measureSubpixelVerticalBounds(
  targetGray: Float32Array,
  rw: number,
  rh: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  halfThresh: number
): { subpixelHeight: number; subpixelBottom: number } {
  // Compute max contrast per row inside this glyph's horizontal span
  const rowMax = (y: number): number => {
    if (y < 0 || y >= rh) return 0;
    let m = 0;
    const row = y * rw;
    for (let x = minX; x <= maxX; x++) {
      if (targetGray[row + x] > m) m = targetGray[row + x];
    }
    return m;
  };

  // Interpolate exact top crossing between (minY - 1) and minY
  const topIn = rowMax(minY);
  const topOut = rowMax(minY - 1);
  let topEdge = minY;
  if (topIn > topOut && topIn >= halfThresh && topOut < halfThresh) {
    const frac = (halfThresh - topOut) / (topIn - topOut);
    topEdge = minY - 1 + frac;
  }

  // Interpolate exact bottom crossing between maxY and (maxY + 1)
  const botIn = rowMax(maxY);
  const botOut = rowMax(maxY + 1);
  let bottomEdge = maxY;
  if (botIn > botOut && botIn >= halfThresh && botOut < halfThresh) {
    const frac = (botIn - halfThresh) / (botIn - botOut);
    bottomEdge = maxY + frac;
  }

  const subpixelHeight = Math.max(4, bottomEdge - topEdge);
  return { subpixelHeight, subpixelBottom: bottomEdge };
}

/**
 * 8-connected component labeling on a binary mask inside (rw x rh).
 * Returns cleaned character components with sub-pixel vertical measurements,
 * rejecting horizontal/vertical table borders and tiny noise specks.
 */
function extractGlyphComponents(
  mask: Uint8Array,
  targetGray: Float32Array,
  halfThresh: number,
  rw: number,
  rh: number
): { allComponents: GlyphComponent[]; charGlyphs: GlyphComponent[]; labels: Int32Array } {
  const labels = new Int32Array(rw * rh);
  const allComponents: GlyphComponent[] = [];
  const queue = new Int32Array(rw * rh);
  let nextId = 1;

  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const startIdx = y * rw + x;
      if (mask[startIdx] === 0 || labels[startIdx] !== 0) continue;

      const id = nextId++;
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      labels[startIdx] = id;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % rw;
        const cy = (cur - cx) / rw;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= rh) continue;
          const nRow = ny * rw;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= rw) continue;
            const nIdx = nRow + nx;
            if (mask[nIdx] === 1 && labels[nIdx] === 0) {
              labels[nIdx] = id;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      const width = maxX - minX + 1;
      const height = maxY - minY + 1;

      const isHorizLine = width > rw * 0.72 && width / Math.max(1, height) > 5.0;
      const isVertLine =
        height > rh * 0.88 && height / Math.max(1, width) > 5.5 && area > rh * 1.4;
      if (isHorizLine || isVertLine) continue;

      if (area >= 4) {
        const sub = measureSubpixelVerticalBounds(
          targetGray,
          rw,
          rh,
          minX,
          maxX,
          minY,
          maxY,
          halfThresh
        );
        allComponents.push({
          id,
          minX,
          maxX,
          minY,
          maxY,
          width,
          height,
          subpixelHeight: sub.subpixelHeight,
          subpixelBottom: sub.subpixelBottom,
          area,
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2
        });
      }
    }
  }

  if (allComponents.length === 0) {
    return { allComponents, charGlyphs: [], labels };
  }

  const substantial = allComponents.filter((c) => c.height >= 5 && c.area >= 6);
  const refTallH = percentile(
    substantial.map((c) => c.height),
    0.75,
    rh * 0.65
  );

  const charGlyphs = substantial
    .filter((c) => c.height >= refTallH * 0.5 && c.height <= refTallH * 1.55)
    .sort((a, b) => a.minX - b.minX);

  return { allComponents, charGlyphs, labels };
}

/**
 * Computes exact pixel fontSize directly from sub-pixel FWHM cap-height (or digit/x-height)
 * for a given (fontFamily, fontWeight).
 */
function computeExactFontSize(
  measureCtx: CanvasRenderingContext2D,
  fontFamily: FontFamilyOption,
  fontWeight: '400' | '700',
  targetHeight: number,
  glyphClass: 'caps' | 'digits' | 'lower'
): number {
  const refSize = 100;
  measureCtx.font = `normal ${fontWeight} ${refSize}px ${fontFamily}`;
  const refGlyph =
    glyphClass === 'digits' ? '8' : glyphClass === 'lower' ? 'x' : 'H';
  const m = measureCtx.measureText(refGlyph);
  const refH =
    (m.actualBoundingBoxAscent ||
      refSize * (glyphClass === 'lower' ? 0.52 : 0.69)) +
    (m.actualBoundingBoxDescent || 0);
  const rawSize = (targetHeight / Math.max(10, refH)) * refSize;
  return Math.max(8, Math.min(240, roundHalf(rawSize)));
}

/**
 * Estimates optical camera blur sigma (in px) from the transition width of edges
 * in targetGray (20%..80% peak contrast gradient).
 */
function estimateCameraBlur(
  targetGray: Float32Array,
  effectivePeak: number,
  rw: number,
  rh: number
): number {
  const low = effectivePeak * 0.2;
  const high = effectivePeak * 0.8;
  let edgePixels = 0;
  let gradSum = 0;

  for (let y = 1; y < rh - 1; y++) {
    const row = y * rw;
    for (let x = 1; x < rw - 1; x++) {
      const v = targetGray[row + x];
      if (v >= low && v <= high) {
        const gx = Math.abs(targetGray[row + x + 1] - targetGray[row + x - 1]) * 0.5;
        const gy = Math.abs(targetGray[row + rw + x] - targetGray[row - rw + x]) * 0.5;
        const g = Math.sqrt(gx * gx + gy * gy);
        if (g > 4) {
          gradSum += g;
          edgePixels++;
        }
      }
    }
  }

  if (edgePixels < 10) return 0.55;
  const avgGrad = gradSum / edgePixels;
  const estSigma = effectivePeak / (2.5066 * Math.max(8, avgGrad));
  return Math.max(0.25, Math.min(1.35, estSigma * 0.65));
}

/**
 * Measures intrinsic per-glyph typography features directly from the 50% FWHM coreMask.
 */
function analyzeGlyphMorphology(
  coreMask: Uint8Array,
  rw: number,
  charGlyphs: GlyphComponent[],
  capH: number
): {
  stemRatio: number;
  serifScore: number;
  isUniformMonospace: boolean;
  isClearlyProportional: boolean;
} {
  const stemRuns: number[] = [];
  const horizBarRuns: number[] = [];
  const flareRatios: number[] = [];

  for (const g of charGlyphs) {
    const isSingle = g.width <= capH * 1.35;

    const yMidStart = Math.round(g.minY + g.height * 0.26);
    const yMidEnd = Math.round(g.maxY - g.height * 0.26);
    for (let y = yMidStart; y <= yMidEnd; y++) {
      let run = 0;
      for (let x = g.minX; x <= g.maxX; x++) {
        if (coreMask[y * rw + x] === 1) {
          run++;
        } else if (run > 0) {
          if (run <= capH * 0.55) stemRuns.push(run);
          run = 0;
        }
      }
      if (run > 0 && run <= capH * 0.55) stemRuns.push(run);
    }

    for (let x = g.minX; x <= g.maxX; x++) {
      let run = 0;
      for (let y = g.minY; y <= g.maxY; y++) {
        if (coreMask[y * rw + x] === 1) {
          run++;
        } else if (run > 0) {
          if (run <= capH * 0.45) horizBarRuns.push(run);
          run = 0;
        }
      }
      if (run > 0 && run <= capH * 0.45) horizBarRuns.push(run);
    }

    if (isSingle && g.width >= 5 && g.height >= 8) {
      const topRow = g.minY;
      const topRow2 = Math.min(g.maxY, g.minY + 1);
      const botRow = g.maxY;
      const botRow2 = Math.max(g.minY, g.maxY - 1);
      const midA = Math.round(g.minY + g.height * 0.42);
      const midB = Math.round(g.minY + g.height * 0.58);
      let edgeSum = 0;
      let midSum = 0;
      for (let x = g.minX; x <= g.maxX; x++) {
        edgeSum +=
          coreMask[topRow * rw + x] +
          coreMask[topRow2 * rw + x] +
          coreMask[botRow * rw + x] +
          coreMask[botRow2 * rw + x];
        midSum += (coreMask[midA * rw + x] + coreMask[midB * rw + x]) * 2;
      }
      if (midSum > 0) flareRatios.push(edgeSum / midSum);
    }
  }

  const medianStem = percentile(stemRuns, 0.55, capH * 0.14);
  const p75Stem = percentile(stemRuns, 0.78, medianStem);
  const p30Horiz = percentile(horizBarRuns, 0.3, medianStem);

  const stemRatio = medianStem / Math.max(6, capH);
  const strokeContrast = p75Stem / Math.max(0.8, p30Horiz);
  const medianFlare = percentile(flareRatios, 0.55, 1.0);

  let serifScore = 0;
  if (strokeContrast > 1.32) {
    serifScore += Math.min(0.65, (strokeContrast - 1.32) * 0.85);
  }
  if (medianFlare > 1.08) {
    serifScore += Math.min(0.55, (medianFlare - 1.08) * 1.4);
  }

  // Center-to-center pitch uniformity check (separates true monospace from proportional)
  const pitches: number[] = [];
  for (let i = 1; i < charGlyphs.length; i++) {
    const gap = charGlyphs[i].minX - charGlyphs[i - 1].maxX;
    if (gap >= -2 && gap <= capH * 0.55) {
      pitches.push(charGlyphs[i].cx - charGlyphs[i - 1].cx);
    }
  }
  const medPitch = percentile(pitches, 0.5, capH * 0.7);
  const minPitch = percentile(pitches, 0.1, medPitch);
  const maxPitch = percentile(pitches, 0.9, medPitch);
  const pitchSpread = (maxPitch - minPitch) / Math.max(4, medPitch);
  const isUniformMonospace = pitches.length >= 4 && pitchSpread < 0.16;
  const isClearlyProportional = pitches.length >= 4 && pitchSpread > 0.34;

  return { stemRatio, serifScore, isUniformMonospace, isClearlyProportional };
}

/**
 * Measures real intra-word letter spacing (tracking) by comparing the observed
 * center-to-center pitch of adjacent glyphs against the natural scaled advance
 * width of the matched font. Captures wide-tracked serial numbers ("6 4 0 9 8 8")
 * while keeping standard words cleanly at 0px.
 */
function measureLetterSpacing(
  measureCtx: CanvasRenderingContext2D,
  charGlyphs: GlyphComponent[],
  capH: number,
  fontFamily: FontFamilyOption,
  fontWeight: '400' | '700',
  fontSize: number,
  scaleX: number,
  textHint?: string
): number {
  if (charGlyphs.length < 3) return 0;

  // Measure horizontal gaps between consecutive glyphs
  const rawGaps: number[] = [];
  for (let i = 1; i < charGlyphs.length; i++) {
    rawGaps.push(charGlyphs[i].minX - charGlyphs[i - 1].maxX);
  }
  const minGap = percentile(rawGaps, 0.2, 0);
  // Intra-word gaps cluster near minGap (up to ~0.85*capH for wide-tracked serial numbers),
  // whereas inter-word spaces are distinctly wider than intra-word gaps.
  const maxIntraGap = Math.min(capH * 0.88, Math.max(capH * 0.32, minGap * 1.65 + 3));

  const pitches: number[] = [];
  const intraGaps: number[] = [];
  for (let i = 1; i < charGlyphs.length; i++) {
    const gap = charGlyphs[i].minX - charGlyphs[i - 1].maxX;
    if (gap >= -2 && gap <= maxIntraGap) {
      pitches.push(charGlyphs[i].cx - charGlyphs[i - 1].cx);
      intraGaps.push(gap);
    }
  }
  if (pitches.length < 2) return 0;

  const medPitch = percentile(pitches, 0.5, 0);
  const medGap = percentile(intraGaps, 0.5, 0);

  // If glyphs are nearly touching / standard tight spacing (gap <= 22% of capH), tracking is normal (0)
  if (medGap <= Math.max(2.5, capH * 0.22)) {
    return 0;
  }

  measureCtx.font = `normal ${fontWeight} ${fontSize}px ${fontFamily}`;
  const cleanChars = (textHint || '').replace(/\s+/g, '');
  const sample = cleanChars.length >= 3 ? cleanChars : '640988';
  const naturalAdvance = (measureCtx.measureText(sample).width / sample.length) * scaleX;

  const extraTracking = medPitch - naturalAdvance;
  if (extraTracking < 1.3) return 0;
  return Math.max(0, Math.min(18, roundHalf(extraTracking)));
}

/**
 * Matches real extracted character glyphs ONE BY ONE against rendered single characters
 * of every candidate (fontFamily, fontWeight), then computes exact horizontal condensation
 * (`scaleX`) and intra-word tracking (`letterSpacing`).
 */
function matchTypographyPerGlyph(
  targetGray: Float32Array,
  effectivePeak: number,
  coreMask: Uint8Array,
  rw: number,
  rh: number,
  charGlyphs: GlyphComponent[],
  capH: number,
  glyphClass: 'caps' | 'digits' | 'lower',
  estimatedBlur: number,
  textHint?: string
): {
  fontFamily: FontFamilyOption;
  fontWeight: '400' | '700';
  fontSize: number;
  scaleX: number;
  letterSpacing: number;
  serifScore: number;
  stemRatio: number;
  topCandidates: Array<{
    family: string;
    weight: string;
    fontSize: number;
    score: number;
    ncc: number;
    massErr: number;
    widthErr: number;
  }>;
} {
  const morph = analyzeGlyphMorphology(coreMask, rw, charGlyphs, capH);

  const rawChars = Array.from((textHint || '').replace(/\s+/g, '')).filter(
    (ch) => !/^[.,:'"`\-_~]$/.test(ch)
  );

  const singleGlyphs = charGlyphs.filter(
    (g) => g.width <= capH * 1.32 && g.width >= 2 && g.height >= capH * 0.55
  );

  const pairs: Array<{ glyph: GlyphComponent; ch: string }> = [];

  if (rawChars.length >= 2 && singleGlyphs.length >= 2) {
    if (charGlyphs.length === rawChars.length) {
      for (let i = 0; i < rawChars.length; i++) {
        const g = charGlyphs[i];
        if (g.width <= capH * 1.32) {
          pairs.push({ glyph: g, ch: rawChars[i] });
        }
      }
    } else if (Math.abs(charGlyphs.length - rawChars.length) <= 3) {
      const totalSpan = Math.max(
        1,
        charGlyphs[charGlyphs.length - 1].maxX - charGlyphs[0].minX
      );
      const baseLeft = charGlyphs[0].minX;
      for (let i = 0; i < rawChars.length; i++) {
        const expectedRelX = (i + 0.5) / rawChars.length;
        let bestG: GlyphComponent | null = null;
        let bestDist = Infinity;
        for (const g of singleGlyphs) {
          const gRelX = (g.cx - baseLeft) / totalSpan;
          const d = Math.abs(gRelX - expectedRelX);
          if (d < bestDist) {
            bestDist = d;
            bestG = g;
          }
        }
        if (bestG && bestDist < 1.2 / rawChars.length) {
          pairs.push({ glyph: bestG, ch: rawChars[i] });
        }
      }
    }
  }

  const evalPairs: Array<{ glyph: GlyphComponent; ch: string }> = [];
  if (pairs.length <= 12) {
    evalPairs.push(...pairs);
  } else {
    for (let k = 0; k < 12; k++) {
      const idx = Math.floor((k * pairs.length) / 12);
      evalPairs.push(pairs[idx]);
    }
  }

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 160;
  measureCanvas.height = 160;
  const mCtx = measureCanvas.getContext('2d', { willReadFrequently: true });

  const fallbackFamily: FontFamilyOption =
    morph.serifScore >= 0.22
      ? '"Times New Roman", Georgia, serif'
      : 'Arial, Helvetica, sans-serif';
  const fallbackWeight: '400' | '700' = morph.stemRatio >= 0.175 ? '700' : '400';

  if (!mCtx || evalPairs.length < 2) {
    const fSize = mCtx
      ? computeExactFontSize(mCtx, fallbackFamily, fallbackWeight, capH, glyphClass)
      : Math.max(10, Math.round(capH * 1.4));
    const sp = mCtx
      ? measureLetterSpacing(
          mCtx,
          charGlyphs,
          capH,
          fallbackFamily,
          fallbackWeight,
          fSize,
          1,
          textHint
        )
      : 0;
    return {
      fontFamily: fallbackFamily,
      fontWeight: fallbackWeight,
      fontSize: fSize,
      scaleX: 1,
      letterSpacing: sp,
      serifScore: morph.serifScore,
      stemRatio: morph.stemRatio,
      topCandidates: []
    };
  }

  const pad = 3;
  const realPatches = evalPairs.map(({ glyph, ch }) => {
    const pw = glyph.width + pad * 2;
    const ph = glyph.height + pad * 2;
    const raw = new Float32Array(pw * ph);
    for (let py = 0; py < ph; py++) {
      const sy = glyph.minY - pad + py;
      const validY = sy >= 0 && sy < rh;
      for (let px = 0; px < pw; px++) {
        const sx = glyph.minX - pad + px;
        raw[py * pw + px] =
          validY && sx >= 0 && sx < rw ? targetGray[sy * rw + sx] : 0;
      }
    }

    const sortedRaw = Float32Array.from(raw).sort();
    const localFloor = sortedRaw[Math.floor(sortedRaw.length * 0.15)] || 0;
    const localPeak = Math.max(
      localFloor + 22,
      Math.max(
        effectivePeak * 0.72,
        sortedRaw[Math.floor(sortedRaw.length * 0.98)] || effectivePeak
      )
    );
    const localSpan = Math.max(20, localPeak - localFloor);

    const patch = new Float32Array(pw * ph);
    let sum = 0;
    for (let i = 0; i < raw.length; i++) {
      const val = Math.max(0, Math.min(1, (raw[i] - localFloor) / localSpan));
      patch[i] = val;
      sum += val;
    }
    const mean = sum / (pw * ph);
    let vSum = 0;
    for (let i = 0; i < patch.length; i++) {
      const d = patch[i] - mean;
      vSum += d * d;
    }
    const norm = Math.sqrt(Math.max(1e-6, vSum));
    return { glyph, ch, pw, ph, patch, sum, mean, norm };
  });

  const shifts: Array<[number, number]> = [
    [0, 0],
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1]
  ];

  const candidateResults: Array<{
    family: FontFamilyOption;
    weight: '400' | '700';
    fontSize: number;
    scaleX: number;
    score: number;
    ncc: number;
    massErr: number;
    widthErr: number;
  }> = [];

  for (const family of CANDIDATE_FAMILIES) {
    const isSerif = family.includes('serif') && !family.includes('sans-serif');
    const isMono = family.includes('monospace');

    for (const weight of CANDIDATE_WEIGHTS) {
      const fontSize = computeExactFontSize(
        mCtx,
        family,
        weight,
        capH,
        glyphClass
      );

      const glyphScores: Array<{
        ncc: number;
        massErr: number;
        widthErr: number;
        wRatio: number;
      }> = [];

      for (const rp of realPatches) {
        const { pw, ph, ch, glyph } = rp;
        if (measureCanvas.width < pw) measureCanvas.width = pw + 16;
        if (measureCanvas.height < ph) measureCanvas.height = ph + 16;

        mCtx.clearRect(0, 0, pw, ph);
        mCtx.filter = `blur(${estimatedBlur.toFixed(2)}px)`;
        mCtx.fillStyle = '#000000';
        mCtx.font = `normal ${weight} ${fontSize}px ${family}`;
        mCtx.textAlign = 'left';
        mCtx.textBaseline = 'alphabetic';

        const cm = mCtx.measureText(ch);
        const cAscent = cm.actualBoundingBoxAscent || fontSize * 0.7;
        const cDescent = cm.actualBoundingBoxDescent || 0;
        const cLeft = cm.actualBoundingBoxLeft || 0;
        const cRight = cm.actualBoundingBoxRight || cm.width;
        const cVisualW = Math.max(1, cLeft + cRight);
        const cVisualH = Math.max(1, cAscent + cDescent);

        const drawX = (pw - cVisualW) / 2 + cLeft;
        const drawY = (ph - cVisualH) / 2 + cAscent;
        mCtx.fillText(ch, drawX, drawY);
        mCtx.filter = 'none';

        const cImg = mCtx.getImageData(0, 0, pw, ph).data;
        const cand = new Float32Array(pw * ph);
        let cSum = 0;
        let cPeak = 0.01;
        for (let i = 0; i < pw * ph; i++) {
          const v = cImg[i * 4 + 3] / 255;
          cand[i] = v;
          cSum += v;
          if (v > cPeak) cPeak = v;
        }

        const cFwhm = cPeak * 0.46;
        let cMinX = pw;
        let cMaxX = -1;
        for (let y = 0; y < ph; y++) {
          const row = y * pw;
          for (let x = 0; x < pw; x++) {
            if (cand[row + x] >= cFwhm) {
              if (x < cMinX) cMinX = x;
              if (x > cMaxX) cMaxX = x;
            }
          }
        }
        const candFwhmW = cMaxX >= cMinX ? cMaxX - cMinX + 1 : cVisualW;

        const cMean = cSum / (pw * ph);
        let cVar = 0;
        for (let i = 0; i < cand.length; i++) {
          const d = cand[i] - cMean;
          cVar += d * d;
        }
        const cNorm = Math.sqrt(Math.max(1e-6, cVar));

        let bestNcc = -1;
        for (const [dx, dy] of shifts) {
          let dot = 0;
          for (let y = 0; y < ph; y++) {
            const cy = y - dy;
            const validY = cy >= 0 && cy < ph;
            const rRow = y * pw;
            const cRow = cy * pw;
            for (let x = 0; x < pw; x++) {
              const cx = x - dx;
              const cv = validY && cx >= 0 && cx < pw ? cand[cRow + cx] : 0;
              dot += (rp.patch[rRow + x] - rp.mean) * (cv - cMean);
            }
          }
          const ncc = dot / (rp.norm * cNorm);
          if (ncc > bestNcc) bestNcc = ncc;
        }

        const massErr = Math.abs(Math.log(Math.max(0.2, cSum / Math.max(1, rp.sum))));
        const widthErr = Math.abs(
          Math.log(Math.max(0.25, candFwhmW / Math.max(2, glyph.width)))
        );
        const wRatio = glyph.width / Math.max(2, candFwhmW);

        glyphScores.push({ ncc: bestNcc, massErr, widthErr, wRatio });
      }

      glyphScores.sort(
        (a, b) =>
          b.ncc - b.widthErr * 0.5 - b.massErr * 0.5 -
          (a.ncc - a.widthErr * 0.5 - a.massErr * 0.5)
      );
      const keepCount = Math.max(1, Math.ceil(glyphScores.length * 0.8));
      let sumNcc = 0;
      let sumMass = 0;
      let sumWidth = 0;
      const keptRatios: number[] = [];
      for (let i = 0; i < keepCount; i++) {
        sumNcc += glyphScores[i].ncc;
        sumMass += glyphScores[i].massErr;
        sumWidth += glyphScores[i].widthErr;
        keptRatios.push(glyphScores[i].wRatio);
      }
      const avgNcc = sumNcc / keepCount;
      const avgMass = sumMass / keepCount;
      const avgWidth = sumWidth / keepCount;

      // Exact horizontal width ratio (detects condensed numbering fonts like 640988 -> ~0.84)
      const rawScaleX = percentile(keptRatios, 0.5, 1.0);
      const snappedScaleX =
        rawScaleX >= 0.92 && rawScaleX <= 1.08
          ? 1
          : Number(Math.max(0.72, Math.min(1.28, rawScaleX)).toFixed(2));

      const monoAdjust = isMono
        ? morph.isUniformMonospace
          ? 0.08
          : morph.isClearlyProportional
          ? -0.22
          : -0.04
        : 0;
      const verdanaPenalty = family.includes('Verdana') ? 0.03 : 0;

      // For tiny <=10.5px text where 1px serifs are sub-pixel, use measured serif morphology
      const tinySerifPrior =
        capH <= 10.5 && morph.serifScore >= 0.78
          ? isSerif
            ? 0.16
            : -0.04
          : 0;

      // Physical stem-thickness calibration normalized by horizontal condensation `scaleX`
      // (a condensed 0.84x bold digit has 0.84x narrower stems than an uncondensed bold digit)
      const effectiveStemRatio = morph.stemRatio / Math.max(0.7, snappedScaleX);
      const weightPrior =
        effectiveStemRatio < 0.175
          ? weight === '400'
            ? 0.08
            : -0.04
          : effectiveStemRatio >= 0.195
          ? weight === '700'
            ? 0.05
            : -0.02
          : 0;

      const score =
        avgNcc * 2.5 -
        avgWidth * 1.15 -
        avgMass * 1.25 +
        monoAdjust +
        tinySerifPrior +
        weightPrior -
        verdanaPenalty;

      candidateResults.push({
        family,
        weight,
        fontSize,
        scaleX: snappedScaleX,
        score,
        ncc: Number(avgNcc.toFixed(3)),
        massErr: Number(avgMass.toFixed(3)),
        widthErr: Number(avgWidth.toFixed(3))
      });
    }
  }

  candidateResults.sort((a, b) => b.score - a.score);
  const winner = candidateResults[0];

  const letterSpacing = measureLetterSpacing(
    mCtx,
    charGlyphs,
    capH,
    winner.family,
    winner.weight,
    winner.fontSize,
    winner.scaleX,
    textHint
  );

  return {
    fontFamily: winner.family,
    fontWeight: winner.weight,
    fontSize: winner.fontSize,
    scaleX: winner.scaleX,
    letterSpacing,
    serifScore: morph.serifScore,
    stemRatio: morph.stemRatio,
    topCandidates: candidateResults.slice(0, 5)
  };
}

/**
 * Extracts clean paper background model, segments individual printed characters
 * via 50% FWHM connected components with sub-pixel height measurement, and matches
 * font family, font weight, exact font size, horizontal condensation (scaleX),
 * intra-word tracking (letterSpacing), core ink color, exact baseline, and paper tilt.
 */
export function analyzeTextRegion(
  ctx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  textHint?: string
): RegionAnalysis {
  const canvasW = ctx.canvas.width;
  const canvasH = ctx.canvas.height;

  const rx = Math.max(0, Math.floor(bbox.x));
  const ry = Math.max(0, Math.floor(bbox.y));
  const rw = Math.max(4, Math.min(canvasW - rx, Math.ceil(bbox.width)));
  const rh = Math.max(4, Math.min(canvasH - ry, Math.ceil(bbox.height)));

  const pad = Math.max(4, Math.min(12, Math.round(Math.min(rw, rh) * 0.25)));
  const sx = Math.max(0, rx - pad);
  const sy = Math.max(0, ry - pad);
  const sw = Math.min(canvasW - sx, rw + pad * 2);
  const sh = Math.min(canvasH - sy, rh + pad * 2);

  const surround = ctx.getImageData(sx, sy, sw, sh).data;
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const borderLum: number[] = [];

  for (let y = 0; y < sh; y++) {
    const gy = sy + y;
    const insideY = gy >= ry && gy < ry + rh;
    for (let x = 0; x < sw; x++) {
      const px = sx + x;
      const insideX = px >= rx && px < rx + rw;
      if (insideX && insideY) continue;
      const idx = (y * sw + x) * 4;
      borderR.push(surround[idx]);
      borderG.push(surround[idx + 1]);
      borderB.push(surround[idx + 2]);
      borderLum.push(luminance(surround[idx], surround[idx + 1], surround[idx + 2]));
    }
  }

  const rawBgLum = percentile(borderLum, 0.5, 230);
  const inner = ctx.getImageData(rx, ry, rw, rh).data;
  const lumList = new Float32Array(rw * rh);
  let darkCount = 0;
  let lightCount = 0;

  for (let i = 0; i < rw * rh; i++) {
    const idx = i * 4;
    const l = luminance(inner[idx], inner[idx + 1], inner[idx + 2]);
    lumList[i] = l;
    if (l < rawBgLum - 25) darkCount++;
    if (l > rawBgLum + 25) lightCount++;
  }
  const isDarkText = darkCount >= lightCount;

  const paperPct = isDarkText ? 0.65 : 0.35;
  const bgR = percentile(borderR, paperPct, 235);
  const bgG = percentile(borderG, paperPct, 235);
  const bgB = percentile(borderB, paperPct, 235);
  const bgLum = percentile(borderLum, paperPct, 235);

  let lumVar = 0;
  for (let i = 0; i < borderLum.length; i++) {
    const d = borderLum[i] - bgLum;
    lumVar += d * d;
  }
  const bgStd = borderLum.length > 0 ? Math.sqrt(lumVar / borderLum.length) : 10;

  const targetGray = new Float32Array(rw * rh);
  const diffs = new Float32Array(rw * rh);
  for (let i = 0; i < rw * rh; i++) {
    const idx = i * 4;
    const lumDiff = isDarkText ? bgLum - lumList[i] : lumList[i] - bgLum;
    const dist = colorDist(inner[idx], inner[idx + 1], inner[idx + 2], bgR, bgG, bgB);
    targetGray[i] = Math.max(0, lumDiff);
    diffs[i] = Math.max(lumDiff, dist * 0.85);
  }

  const sortedGray = Float32Array.from(targetGray).sort();
  const effectivePeak = Math.max(
    28,
    sortedGray[Math.floor(sortedGray.length * 0.98)] || 120
  );

  const inpaintThreshold = Math.max(
    20,
    Math.min(72, effectivePeak * 0.27, Math.max(24, bgStd * 1.65))
  );
  const inkMask = new Uint8Array(rw * rh);

  const fwhmThreshold = Math.max(22, effectivePeak * 0.46);
  const coreMask = new Uint8Array(rw * rh);

  for (let i = 0; i < rw * rh; i++) {
    if (diffs[i] >= inpaintThreshold) inkMask[i] = 1;
    if (targetGray[i] >= fwhmThreshold) coreMask[i] = 1;
  }

  const { allComponents, charGlyphs, labels } = extractGlyphComponents(
    coreMask,
    targetGray,
    fwhmThreshold,
    rw,
    rh
  );

  const validIds = new Set(allComponents.map((c) => c.id));
  const inkR: number[] = [];
  const inkG: number[] = [];
  const inkB: number[] = [];
  for (let i = 0; i < rw * rh; i++) {
    if (coreMask[i] === 1 && validIds.has(labels[i])) {
      const idx = i * 4;
      inkR.push(inner[idx]);
      inkG.push(inner[idx + 1]);
      inkB.push(inner[idx + 2]);
    }
  }

  if (inkR.length < 6) {
    for (let i = 0; i < rw * rh; i++) {
      if (inkMask[i] === 1) {
        const idx = i * 4;
        inkR.push(inner[idx]);
        inkG.push(inner[idx + 1]);
        inkB.push(inner[idx + 2]);
      }
    }
  }

  const inkPct = isDarkText ? 0.15 : 0.85;
  const finalInkR = percentile(inkR, inkPct, isDarkText ? 26 : 240);
  const finalInkG = percentile(inkG, inkPct, isDarkText ? 28 : 240);
  const finalInkB = percentile(inkB, inkPct, isDarkText ? 32 : 240);

  const cleanText = (textHint || '').trim();
  const isDigitsOnly =
    cleanText.length > 0 && /^[0-9\s.,\-/:]+$/.test(cleanText) && /[0-9]/.test(cleanText);
  const hasCapsOrDigits =
    cleanText.length === 0 || /[A-ZÇĞİÖŞÜ0-9]/.test(cleanText);
  const hasLowercase = /[a-zçğıöşü]/.test(cleanText);
  const isLowercaseOnly = cleanText.length > 0 && !hasCapsOrDigits && hasLowercase;
  const glyphClass: 'caps' | 'digits' | 'lower' = isDigitsOnly
    ? 'digits'
    : isLowercaseOnly
    ? 'lower'
    : 'caps';

  let capH = Math.max(8, rh * 0.68);
  let baselineOffset = Math.round(rh * 0.82);
  let offsetX = 0;
  let rotation = 0;

  if (charGlyphs.length >= 1) {
    const bodyGlyphs = charGlyphs.filter(
      (g) => !(g.width / Math.max(1, g.height) < 0.32 && g.height > rh * 0.72)
    );
    const heightSource = bodyGlyphs.length >= 2 ? bodyGlyphs : charGlyphs;
    // Use exact sub-pixel FWHM heights so +1px discrete rounding never inflates font size!
    const heights = heightSource.map((g) => g.subpixelHeight);

    const heightPct = hasCapsOrDigits && hasLowercase ? 0.8 : 0.5;
    capH = Math.max(7, percentile(heights, heightPct, rh * 0.68));

    offsetX = Math.max(-20, Math.min(20, Math.round(charGlyphs[0].minX)));

    const normalBottoms = heightSource.map((g) => g.subpixelBottom);
    const medianBottom = percentile(normalBottoms, 0.5, rh * 0.82);
    const baselineGlyphs = heightSource.filter(
      (g) => Math.abs(g.subpixelBottom - medianBottom) <= Math.max(2.5, capH * 0.16)
    );
    const blSrc = baselineGlyphs.length >= 2 ? baselineGlyphs : heightSource;

    const slopes: number[] = [];
    for (let i = 0; i < blSrc.length; i++) {
      for (let j = i + 1; j < blSrc.length; j++) {
        const dx = blSrc[j].cx - blSrc[i].cx;
        if (dx >= Math.max(capH * 1.2, 16)) {
          slopes.push((blSrc[j].subpixelBottom - blSrc[i].subpixelBottom) / dx);
        }
      }
    }
    const medianSlope = slopes.length >= 2 ? percentile(slopes, 0.5, 0) : 0;
    const rawAngle = (Math.atan(medianSlope) * 180) / Math.PI;
    rotation =
      Math.abs(rawAngle) >= 0.55
        ? Math.max(-8, Math.min(8, roundHalf(rawAngle)))
        : 0;

    const effectiveSlope = Math.tan((rotation * Math.PI) / 180);
    const centerBaselines = blSrc.map(
      (g) => g.subpixelBottom - effectiveSlope * (g.cx - rw / 2)
    );
    baselineOffset = Math.round(percentile(centerBaselines, 0.5, medianBottom));
  }

  const estimatedBlur = estimateCameraBlur(targetGray, effectivePeak, rw, rh);

  const matched = matchTypographyPerGlyph(
    targetGray,
    effectivePeak,
    coreMask,
    rw,
    rh,
    charGlyphs,
    capH,
    glyphClass,
    estimatedBlur,
    textHint
  );

  return {
    style: {
      fontFamily: matched.fontFamily,
      fontSize: matched.fontSize,
      fontWeight: matched.fontWeight,
      fontStyle: 'normal',
      color: rgbToHex(finalInkR, finalInkG, finalInkB),
      letterSpacing: matched.letterSpacing,
      scaleX: matched.scaleX,
      align: 'left',
      rotation,
      offsetX,
      offsetY: 0,
      baselineOffset,
      opacity: 0.98,
      naturalBlend: true
    },
    isDarkText,
    bgColor: [bgR, bgG, bgB],
    inkColor: [finalInkR, finalInkG, finalInkB],
    inkMask,
    regionX: rx,
    regionY: ry,
    regionW: rw,
    regionH: rh,
    debug: {
      glyphCount: charGlyphs.length,
      capHeight: Number(capH.toFixed(2)),
      estimatedBlur: Number(estimatedBlur.toFixed(2)),
      serifScore: Number(matched.serifScore.toFixed(3)),
      stemRatio: Number(matched.stemRatio.toFixed(3)),
      scaleX: matched.scaleX,
      letterSpacing: matched.letterSpacing,
      topCandidates: matched.topCandidates
    }
  };
}
