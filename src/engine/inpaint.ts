import { BoundingBox } from '../types';
import { analyzeTextRegion, RegionAnalysis } from './styleDetector';

export type InpaintStrength = 'natural' | 'strong';

/**
 * Dilates a binary mask by `radius` pixels so anti-aliased text edges / halos
 * are cleanly included in the removal pass without over-erasing background texture.
 */
function dilateMask(
  mask: Uint8Array,
  w: number,
  h: number,
  radius: number
): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 1) {
        const y0 = Math.max(0, y - radius);
        const y1 = Math.min(h - 1, y + radius);
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);
        for (let ny = y0; ny <= y1; ny++) {
          const dy = ny - y;
          for (let nx = x0; nx <= x1; nx++) {
            const dx = nx - x;
            if (dx * dx + dy * dy <= radius * radius + 1) {
              out[ny * w + nx] = 1;
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * Pattern-preserving client-side inpainting engine designed for real photographed
 * documents with patterned backgrounds (e.g. guilloché lines, security textures,
 * gradients, paper grain).
 *
 * Strategy:
 * 1. Extract an ink-only mask (preserving untouched patterned background pixels
 *    between characters and inside letter loops) or full-box mask in 'strong' mode.
 * 2. Compute a smooth directional/harmonic initial fill for masked pixels so patch
 *    matching has a reliable guide.
 * 3. Run exemplar patch matching from the clean surrounding border ring and clean
 *    interior background pixels, filling from outer boundary inward to preserve
 *    fine lines, stripes, and paper texture.
 * 4. Apply subtle edge feathering along the mask boundary for invisible seams.
 */
export function inpaintRegionOnCanvas(
  ctx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  strength: InpaintStrength = 'natural',
  existingAnalysis?: RegionAnalysis
): RegionAnalysis {
  const analysis = existingAnalysis ?? analyzeTextRegion(ctx, bbox);
  const canvasW = ctx.canvas.width;
  const canvasH = ctx.canvas.height;

  const { regionX: rx, regionY: ry, regionW: rw, regionH: rh } = analysis;

  // Include generous clean margin around the box for exemplar patch sourcing
  const margin = Math.max(12, Math.min(36, Math.round(Math.max(rw, rh) * 0.4)));
  const sx = Math.max(0, rx - margin);
  const sy = Math.max(0, ry - margin);
  const sw = Math.min(canvasW - sx, rw + margin * 2);
  const sh = Math.min(canvasH - sy, rh + margin * 2);

  const patchImageData = ctx.getImageData(sx, sy, sw, sh);
  const data = patchImageData.data;

  // Build mask in work-area coordinates (0 = clean source pixel, 1 = needs inpainting)
  const mask = new Uint8Array(sw * sh);
  const ox = rx - sx;
  const oy = ry - sy;

  if (strength === 'strong') {
    // Remove entire interior of bbox (useful for dense stamps / logos / heavy shadows)
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        mask[(oy + y) * sw + (ox + x)] = 1;
      }
    }
  } else {
    // Natural mode: preserve untouched background pattern between letters!
    // Also check a 2px vertical bleed below/above bbox so tiny Turkish cedillas (Ş, Ç)
    // or dots (İ, Ö, Ü) sitting right on the OCR box edge never leave a leftover speck.
    const dilateRadius = Math.max(1, Math.min(3, Math.round(rh / 24)));
    const dilated = dilateMask(analysis.inkMask, rw, rh, dilateRadius);
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (dilated[y * rw + x] === 1) {
          mask[(oy + y) * sw + (ox + x)] = 1;
        }
      }
    }

    // Clean any ink pixel within 3px above/below the bbox that matches the ink polarity
    const bgLum =
      0.299 * analysis.bgColor[0] +
      0.587 * analysis.bgColor[1] +
      0.114 * analysis.bgColor[2];
    const edgePadY = Math.min(3, oy, sh - (oy + rh));
    for (let dy = -edgePadY; dy < rh + edgePadY; dy++) {
      if (dy >= 0 && dy < rh) continue;
      const wy = oy + dy;
      if (wy < 0 || wy >= sh) continue;
      for (let x = 0; x < rw; x++) {
        const wx = ox + x;
        const pIdx = (wy * sw + wx) * 4;
        const pLum =
          0.299 * data[pIdx] + 0.587 * data[pIdx + 1] + 0.114 * data[pIdx + 2];
        const diff = analysis.isDarkText ? bgLum - pLum : pLum - bgLum;
        if (diff > 32) {
          mask[wy * sw + wx] = 1;
          if (wx > 0) mask[wy * sw + wx - 1] = 1;
          if (wx < sw - 1) mask[wy * sw + wx + 1] = 1;
          if (wy > 0) mask[(wy - 1) * sw + wx] = 1;
          if (wy < sh - 1) mask[(wy + 1) * sw + wx] = 1;
        }
      }
    }
  }

  // Keep a copy of the original clean-pixel mask so patch search ONLY samples authentic clean pixels
  const originalMask = Uint8Array.from(mask);
  const work = new Float32Array(sw * sh * 3);
  for (let i = 0; i < sw * sh; i++) {
    work[i * 3] = data[i * 4];
    work[i * 3 + 1] = data[i * 4 + 1];
    work[i * 3 + 2] = data[i * 4 + 2];
  }

  // Step 1: Collect clean candidate anchor pixels in the surrounding clean ring.
  // CRITICAL: Reject pixels that belong to dark table border lines or neighboring text
  // so inpainting NEVER copies a border line or adjacent letter into the cleaned background!
  const [bgR, bgG, bgB] = analysis.bgColor;
  const bgLumRef = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const isCleanPaperPixel = (idx: number): boolean => {
    if (originalMask[idx] === 1) return false;
    const p = idx * 4;
    const pr = data[p];
    const pg = data[p + 1];
    const pb = data[p + 2];
    const pLum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
    const lumDiff = analysis.isDarkText ? bgLumRef - pLum : pLum - bgLumRef;
    // Reject pixels noticeably darker (for dark-on-light docs) than the paper background
    if (lumDiff > 34) return false;
    const dr = pr - bgR;
    const dg = pg - bgG;
    const db = pb - bgB;
    return dr * dr + dg * dg + db * db < 65 * 65;
  };

  const patchRadius = strength === 'strong' ? 3 : 2; // 7x7 or 5x5 patches
  const candidates: Array<{ x: number; y: number }> = [];
  const step = sw * sh > 60000 ? 3 : sw * sh > 25000 ? 2 : 1;

  for (let y = patchRadius; y < sh - patchRadius; y += step) {
    for (let x = patchRadius; x < sw - patchRadius; x += step) {
      // Ensure the entire candidate patch is authentic clean paper background
      let clean = true;
      for (let py = -patchRadius; py <= patchRadius && clean; py++) {
        const row = (y + py) * sw;
        for (let px = -patchRadius; px <= patchRadius; px++) {
          if (!isCleanPaperPixel(row + (x + px))) {
            clean = false;
            break;
          }
        }
      }
      if (clean) {
        candidates.push({ x, y });
      }
    }
  }

  // Step 2: Fast directional harmonic pre-fill (fills inward peel-by-peel so every pixel has a smooth gradient baseline)
  const remaining = Uint8Array.from(mask);
  let remainingCount = 0;
  for (let i = 0; i < remaining.length; i++) {
    if (remaining[i] === 1) remainingCount++;
  }

  // Distance map from clean pixels
  const filledMask = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    filledMask[i] = originalMask[i] === 0 ? 1 : 0;
  }

  const dirs = [
    [-1, 0, 1.0],
    [1, 0, 1.0],
    [0, -1, 1.0],
    [0, 1, 1.0],
    [-1, -1, 0.7],
    [1, -1, 0.7],
    [-1, 1, 0.7],
    [1, 1, 0.7]
  ];

  // Peel-by-peel boundary exemplar synthesis
  const useExemplar = candidates.length >= 12 && remainingCount <= 90000;
  let guard = 0;
  const maxIterations = Math.max(rw, rh) + 10;

  while (remainingCount > 0 && guard < maxIterations) {
    guard++;
    const frontier: number[] = [];

    // Find current boundary pixels (unfilled pixels adjacent to at least one filled pixel)
    for (let y = 1; y < sh - 1; y++) {
      const row = y * sw;
      for (let x = 1; x < sw - 1; x++) {
        const idx = row + x;
        if (filledMask[idx] === 1) continue;
        if (
          filledMask[idx - 1] === 1 ||
          filledMask[idx + 1] === 1 ||
          filledMask[idx - sw] === 1 ||
          filledMask[idx + sw] === 1
        ) {
          frontier.push(idx);
        }
      }
    }

    // Edge fallback (if mask touches canvas edge)
    if (frontier.length === 0) {
      for (let i = 0; i < sw * sh; i++) {
        if (filledMask[i] === 0) frontier.push(i);
      }
      if (frontier.length === 0) break;
    }

    // Fill each frontier pixel using best local exemplar match (or weighted neighbor if no clean patches)
    const updates: Array<{ idx: number; r: number; g: number; b: number }> = [];

    for (let f = 0; f < frontier.length; f++) {
      const idx = frontier[f];
      const fx = idx % sw;
      const fy = (idx - fx) / sw;

      // Neighbor average (always fast & reliable)
      let nr = 0;
      let ng = 0;
      let nb = 0;
      let nw = 0;
      for (let d = 0; d < dirs.length; d++) {
        const nx = fx + dirs[d][0];
        const ny = fy + dirs[d][1];
        if (nx < 0 || nx >= sw || ny < 0 || ny >= sh) continue;
        const nIdx = ny * sw + nx;
        if (filledMask[nIdx] === 1) {
          const w = dirs[d][2];
          nr += work[nIdx * 3] * w;
          ng += work[nIdx * 3 + 1] * w;
          nb += work[nIdx * 3 + 2] * w;
          nw += w;
        }
      }
      const avgR = nw > 0 ? nr / nw : analysis.bgColor[0];
      const avgG = nw > 0 ? ng / nw : analysis.bgColor[1];
      const avgB = nw > 0 ? nb / nw : analysis.bgColor[2];

      if (
        useExemplar &&
        fx >= patchRadius &&
        fx < sw - patchRadius &&
        fy >= patchRadius &&
        fy < sh - patchRadius
      ) {
        // Search nearby clean candidates (prefer spatially close patches for smooth local patterns/gradients)
        let bestScore = Infinity;
        let bestX = -1;
        let bestY = -1;

        // Limit candidate checks per pixel for snappy mobile performance
        const maxChecks = 90;
        const stride = Math.max(1, Math.floor(candidates.length / maxChecks));

        for (let c = 0; c < candidates.length; c += stride) {
          const cand = candidates[c];
          const spatialDist =
            Math.abs(cand.x - fx) + Math.abs(cand.y - fy);
          if (spatialDist > Math.max(rw, rh) * 1.4 + 28) continue;

          let ssd = 0;
          let matched = 0;

          for (let py = -patchRadius; py <= patchRadius; py++) {
            const tRow = (fy + py) * sw;
            const cRow = (cand.y + py) * sw;
            for (let px = -patchRadius; px <= patchRadius; px++) {
              const tIdx = tRow + (fx + px);
              if (filledMask[tIdx] === 0) continue;
              const cIdx = cRow + (cand.x + px);
              const dr = work[tIdx * 3] - work[cIdx * 3];
              const dg = work[tIdx * 3 + 1] - work[cIdx * 3 + 1];
              const db = work[tIdx * 3 + 2] - work[cIdx * 3 + 2];
              ssd += dr * dr + dg * dg + db * db;
              matched++;
            }
          }

          if (matched === 0) continue;
          // Combine patch similarity + slight proximity preference so lighting gradients match seamlessly
          const score = ssd / matched + spatialDist * 2.2;
          if (score < bestScore) {
            bestScore = score;
            bestX = cand.x;
            bestY = cand.y;
          }
        }

        if (bestX >= 0) {
          const bIdx = (bestY * sw + bestX) * 3;
          // Blend 82% exemplar patch texture + 18% smooth neighbor for natural continuity without speckles
          updates.push({
            idx,
            r: work[bIdx] * 0.82 + avgR * 0.18,
            g: work[bIdx + 1] * 0.82 + avgG * 0.18,
            b: work[bIdx + 2] * 0.82 + avgB * 0.18
          });
          continue;
        }
      }

      updates.push({ idx, r: avgR, g: avgG, b: avgB });
    }

    for (let u = 0; u < updates.length; u++) {
      const up = updates[u];
      work[up.idx * 3] = up.r;
      work[up.idx * 3 + 1] = up.g;
      work[up.idx * 3 + 2] = up.b;
      filledMask[up.idx] = 1;
      remainingCount--;
    }
  }

  // Step 3: Gentle 1-pass edge feathering ONLY on masked pixels right next to clean pixels
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const idx = y * sw + x;
      if (originalMask[idx] === 0) continue;
      const isEdge =
        originalMask[idx - 1] === 0 ||
        originalMask[idx + 1] === 0 ||
        originalMask[idx - sw] === 0 ||
        originalMask[idx + sw] === 0;
      if (!isEdge) continue;

      let r = work[idx * 3] * 2;
      let g = work[idx * 3 + 1] * 2;
      let b = work[idx * 3 + 2] * 2;
      const neighbors = [idx - 1, idx + 1, idx - sw, idx + sw];
      for (const n of neighbors) {
        r += work[n * 3];
        g += work[n * 3 + 1];
        b += work[n * 3 + 2];
      }
      work[idx * 3] = r / 6;
      work[idx * 3 + 1] = g / 6;
      work[idx * 3 + 2] = b / 6;
    }
  }

  // Write inpainted pixels back into ImageData
  for (let i = 0; i < sw * sh; i++) {
    if (originalMask[i] === 1) {
      data[i * 4] = Math.max(0, Math.min(255, Math.round(work[i * 3])));
      data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(work[i * 3 + 1])));
      data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(work[i * 3 + 2])));
    }
  }

  ctx.putImageData(patchImageData, sx, sy);
  return analysis;
}

/**
 * Freehand brush inpainting for irregular curved signatures, stamps, staple marks,
 * or stray handwritten notes without erasing untouched pixels around the stroke.
 * `strokeMask` has dimensions `(bounds.width x bounds.height)` with `1` on painted pixels.
 */
export function inpaintBrushMaskOnCanvas(
  ctx: CanvasRenderingContext2D,
  strokeMask: Uint8Array,
  bounds: BoundingBox
): void {
  const canvasW = ctx.canvas.width;
  const canvasH = ctx.canvas.height;
  const rx = Math.max(0, Math.floor(bounds.x));
  const ry = Math.max(0, Math.floor(bounds.y));
  const rw = Math.max(4, Math.min(canvasW - rx, Math.round(bounds.width)));
  const rh = Math.max(4, Math.min(canvasH - ry, Math.round(bounds.height)));

  const margin = Math.max(16, Math.min(40, Math.round(Math.max(rw, rh) * 0.25)));
  const sx = Math.max(0, rx - margin);
  const sy = Math.max(0, ry - margin);
  const sw = Math.min(canvasW - sx, rw + margin * 2);
  const sh = Math.min(canvasH - sy, rh + margin * 2);

  const patchImageData = ctx.getImageData(sx, sy, sw, sh);
  const data = patchImageData.data;

  const rawMask = new Uint8Array(sw * sh);
  const ox = rx - sx;
  const oy = ry - sy;

  for (let y = 0; y < rh; y++) {
    const srcRow = y * Math.round(bounds.width);
    const dstRow = (oy + y) * sw;
    for (let x = 0; x < rw; x++) {
      if (strokeMask[srcRow + x] === 1) {
        rawMask[dstRow + (ox + x)] = 1;
      }
    }
  }

  const originalMask = dilateMask(rawMask, sw, sh, 2);

  // Estimate surrounding paper color from unmasked pixels
  const lumSamples: Array<{ lum: number; r: number; g: number; b: number }> = [];
  const sampleStep = sw * sh > 50000 ? 3 : 1;
  for (let i = 0; i < sw * sh; i += sampleStep) {
    if (originalMask[i] === 1) continue;
    const p = i * 4;
    lumSamples.push({
      lum: 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2],
      r: data[p],
      g: data[p + 1],
      b: data[p + 2]
    });
  }
  lumSamples.sort((a, b) => a.lum - b.lum);
  const bgSample = lumSamples[Math.floor(lumSamples.length * 0.7)] ?? {
    lum: 240,
    r: 240,
    g: 240,
    b: 240
  };

  const isCleanPaper = (idx: number): boolean => {
    if (originalMask[idx] === 1) return false;
    const p = idx * 4;
    const dr = data[p] - bgSample.r;
    const dg = data[p + 1] - bgSample.g;
    const db = data[p + 2] - bgSample.b;
    return dr * dr + dg * dg + db * db < 70 * 70;
  };

  const patchRadius = 2;
  const candidates: Array<{ x: number; y: number }> = [];
  const candStep = sw * sh > 80000 ? 4 : sw * sh > 30000 ? 3 : 2;
  for (let y = patchRadius; y < sh - patchRadius; y += candStep) {
    for (let x = patchRadius; x < sw - patchRadius; x += candStep) {
      let clean = true;
      for (let py = -patchRadius; py <= patchRadius && clean; py++) {
        const row = (y + py) * sw;
        for (let px = -patchRadius; px <= patchRadius; px++) {
          if (!isCleanPaper(row + (x + px))) {
            clean = false;
            break;
          }
        }
      }
      if (clean) candidates.push({ x, y });
    }
  }

  const work = new Float32Array(sw * sh * 3);
  const filledMask = new Uint8Array(sw * sh);
  let remainingCount = 0;
  for (let i = 0; i < sw * sh; i++) {
    work[i * 3] = data[i * 4];
    work[i * 3 + 1] = data[i * 4 + 1];
    work[i * 3 + 2] = data[i * 4 + 2];
    if (originalMask[i] === 0) {
      filledMask[i] = 1;
    } else {
      remainingCount++;
    }
  }

  const dirs = [
    [-1, 0, 1.0],
    [1, 0, 1.0],
    [0, -1, 1.0],
    [0, 1, 1.0],
    [-1, -1, 0.7],
    [1, -1, 0.7],
    [-1, 1, 0.7],
    [1, 1, 0.7]
  ];

  const useExemplar = candidates.length >= 10 && remainingCount <= 110000;
  let guard = 0;
  const maxIter = Math.max(sw, sh) + 12;

  while (remainingCount > 0 && guard < maxIter) {
    guard++;
    const frontier: number[] = [];
    for (let y = 1; y < sh - 1; y++) {
      const row = y * sw;
      for (let x = 1; x < sw - 1; x++) {
        const idx = row + x;
        if (filledMask[idx] === 1) continue;
        if (
          filledMask[idx - 1] === 1 ||
          filledMask[idx + 1] === 1 ||
          filledMask[idx - sw] === 1 ||
          filledMask[idx + sw] === 1
        ) {
          frontier.push(idx);
        }
      }
    }
    if (frontier.length === 0) {
      for (let i = 0; i < sw * sh; i++) {
        if (filledMask[i] === 0) frontier.push(i);
      }
      if (frontier.length === 0) break;
    }

    const updates: Array<{ idx: number; r: number; g: number; b: number }> = [];
    for (let f = 0; f < frontier.length; f++) {
      const idx = frontier[f];
      const fx = idx % sw;
      const fy = (idx - fx) / sw;

      let nr = 0;
      let ng = 0;
      let nb = 0;
      let nw = 0;
      for (let d = 0; d < dirs.length; d++) {
        const nx = fx + dirs[d][0];
        const ny = fy + dirs[d][1];
        if (nx < 0 || nx >= sw || ny < 0 || ny >= sh) continue;
        const nIdx = ny * sw + nx;
        if (filledMask[nIdx] === 1) {
          const w = dirs[d][2];
          nr += work[nIdx * 3] * w;
          ng += work[nIdx * 3 + 1] * w;
          nb += work[nIdx * 3 + 2] * w;
          nw += w;
        }
      }
      const avgR = nw > 0 ? nr / nw : bgSample.r;
      const avgG = nw > 0 ? ng / nw : bgSample.g;
      const avgB = nw > 0 ? nb / nw : bgSample.b;

      if (
        useExemplar &&
        fx >= patchRadius &&
        fx < sw - patchRadius &&
        fy >= patchRadius &&
        fy < sh - patchRadius
      ) {
        let bestScore = Infinity;
        let bestX = -1;
        let bestY = -1;
        const stride = Math.max(1, Math.floor(candidates.length / 72));
        for (let c = 0; c < candidates.length; c += stride) {
          const cand = candidates[c];
          const dist = Math.abs(cand.x - fx) + Math.abs(cand.y - fy);
          if (dist > 140) continue;
          let ssd = 0;
          let matched = 0;
          for (let py = -patchRadius; py <= patchRadius; py++) {
            const tRow = (fy + py) * sw;
            const cRow = (cand.y + py) * sw;
            for (let px = -patchRadius; px <= patchRadius; px++) {
              const tIdx = tRow + (fx + px);
              if (filledMask[tIdx] === 0) continue;
              const cIdx = cRow + (cand.x + px);
              const dr = work[tIdx * 3] - work[cIdx * 3];
              const dg = work[tIdx * 3 + 1] - work[cIdx * 3 + 1];
              const db = work[tIdx * 3 + 2] - work[cIdx * 3 + 2];
              ssd += dr * dr + dg * dg + db * db;
              matched++;
            }
          }
          if (matched === 0) continue;
          const score = ssd / matched + dist * 2.0;
          if (score < bestScore) {
            bestScore = score;
            bestX = cand.x;
            bestY = cand.y;
          }
        }
        if (bestX >= 0) {
          const bIdx = (bestY * sw + bestX) * 3;
          updates.push({
            idx,
            r: work[bIdx] * 0.78 + avgR * 0.22,
            g: work[bIdx + 1] * 0.78 + avgG * 0.22,
            b: work[bIdx + 2] * 0.78 + avgB * 0.22
          });
          continue;
        }
      }

      updates.push({ idx, r: avgR, g: avgG, b: avgB });
    }

    for (const up of updates) {
      work[up.idx * 3] = up.r;
      work[up.idx * 3 + 1] = up.g;
      work[up.idx * 3 + 2] = up.b;
      filledMask[up.idx] = 1;
      remainingCount--;
    }
  }

  for (let i = 0; i < sw * sh; i++) {
    if (originalMask[i] === 1) {
      data[i * 4] = Math.max(0, Math.min(255, Math.round(work[i * 3])));
      data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(work[i * 3 + 1])));
      data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(work[i * 3 + 2])));
    }
  }

  ctx.putImageData(patchImageData, sx, sy);
}
