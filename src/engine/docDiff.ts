export interface TextDiffSegment {
  kind: 'equal' | 'added' | 'removed';
  text: string;
}

export interface TextDiffResult {
  segments: TextDiffSegment[];
  addedWords: number;
  removedWords: number;
  unchangedWords: number;
  similarityPct: number;
}

export interface VisualDiffResult {
  diffDataUrl: string;
  width: number;
  height: number;
  changedPercent: number;
  changedPixels: number;
  totalPixels: number;
}

const MAX_LCS_TOKENS = 900; // Caps DP matrix to ~3.2 MB so mobile tabs never OOM

function tokenizeWords(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function lcsDiffTokens(a: string[], b: string[]): TextDiffSegment[] {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ kind: 'added', text: b.join(' ') }];
  if (m === 0) return [{ kind: 'removed', text: a.join(' ') }];

  // Strip common prefix & suffix first to shrink DP size dramatically
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) start++;
  let endA = n - 1;
  let endB = m - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  const out: TextDiffSegment[] = [];

  if (start > 0) {
    out.push({ kind: 'equal', text: a.slice(0, start).join(' ') });
  }

  if (midA.length === 0 && midB.length > 0) {
    out.push({ kind: 'added', text: midB.join(' ') });
  } else if (midB.length === 0 && midA.length > 0) {
    out.push({ kind: 'removed', text: midA.join(' ') });
  } else if (midA.length > 0 && midB.length > 0) {
    if (midA.length > MAX_LCS_TOKENS || midB.length > MAX_LCS_TOKENS) {
      // Chunked fallback for very long contracts to keep memory strictly bounded
      const bSet = new Set(midB);
      const aSet = new Set(midA);
      let ia = 0;
      let ib = 0;
      while (ia < midA.length || ib < midB.length) {
        if (ia < midA.length && ib < midB.length && midA[ia] === midB[ib]) {
          out.push({ kind: 'equal', text: midA[ia] });
          ia++;
          ib++;
        } else if (ia < midA.length && !bSet.has(midA[ia])) {
          out.push({ kind: 'removed', text: midA[ia] });
          ia++;
        } else if (ib < midB.length && !aSet.has(midB[ib])) {
          out.push({ kind: 'added', text: midB[ib] });
          ib++;
        } else if (ia < midA.length) {
          out.push({ kind: 'removed', text: midA[ia] });
          ia++;
        } else {
          out.push({ kind: 'added', text: midB[ib] });
          ib++;
        }
      }
    } else {
      const r = midA.length;
      const c = midB.length;
      const cols = c + 1;
      const dp = new Int32Array((r + 1) * cols);
      for (let i = r - 1; i >= 0; i--) {
        const rowOff = i * cols;
        const nextRow = (i + 1) * cols;
        for (let j = c - 1; j >= 0; j--) {
          if (midA[i] === midB[j]) {
            dp[rowOff + j] = dp[nextRow + j + 1] + 1;
          } else {
            const down = dp[nextRow + j];
            const right = dp[rowOff + j + 1];
            dp[rowOff + j] = down >= right ? down : right;
          }
        }
      }
      let i = 0;
      let j = 0;
      while (i < r && j < c) {
        if (midA[i] === midB[j]) {
          out.push({ kind: 'equal', text: midA[i] });
          i++;
          j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
          out.push({ kind: 'removed', text: midA[i] });
          i++;
        } else {
          out.push({ kind: 'added', text: midB[j] });
          j++;
        }
      }
      while (i < r) out.push({ kind: 'removed', text: midA[i++] });
      while (j < c) out.push({ kind: 'added', text: midB[j++] });
    }
  }

  if (endA < n - 1) {
    out.push({ kind: 'equal', text: a.slice(endA + 1).join(' ') });
  }

  // Merge adjacent segments of the same kind
  const merged: TextDiffSegment[] = [];
  for (const seg of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === seg.kind) {
      prev.text = `${prev.text} ${seg.text}`;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

/**
 * Computes a memory-bounded word-level diff between two document texts.
 */
export function computeTextDiff(textA: string, textB: string): TextDiffResult {
  const aTokens = tokenizeWords(textA);
  const bTokens = tokenizeWords(textB);
  const segments = lcsDiffTokens(aTokens, bTokens);

  let addedWords = 0;
  let removedWords = 0;
  let unchangedWords = 0;
  for (const seg of segments) {
    const count = seg.text.split(/\s+/).filter(Boolean).length;
    if (seg.kind === 'added') addedWords += count;
    else if (seg.kind === 'removed') removedWords += count;
    else unchangedWords += count;
  }

  const denom = Math.max(1, unchangedWords + Math.max(addedWords, removedWords));
  const similarityPct = Math.round((unchangedWords / denom) * 1000) / 10;

  return {
    segments,
    addedWords,
    removedWords,
    unchangedWords,
    similarityPct
  };
}

function loadImg(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Karşılaştırma görseli yüklenemedi.'));
    img.src = dataUrl;
  });
}

/**
 * Aligns two document page images onto a shared canvas, normalizes brightness so minor
 * lighting shifts are ignored, and highlights removals in red and additions in emerald.
 */
export async function computeVisualDiff(
  dataUrlA: string,
  dataUrlB: string,
  maxEdge: number = 1400,
  threshold: number = 34
): Promise<VisualDiffResult> {
  const [imgA, imgB] = await Promise.all([loadImg(dataUrlA), loadImg(dataUrlB)]);
  const refW = Math.max(imgA.naturalWidth, imgB.naturalWidth);
  const refH = Math.max(imgA.naturalHeight, imgB.naturalHeight);
  const scale = Math.min(1, maxEdge / Math.max(refW, refH, 1));
  const w = Math.max(16, Math.round(refW * scale));
  const h = Math.max(16, Math.round(refH * scale));

  const renderGray = (img: HTMLImageElement) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas oluşturulamadı.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const lum = new Float32Array(w * h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      lum[i] = l;
      sum += l;
    }
    return { lum, mean: sum / Math.max(1, w * h) };
  };

  const a = renderGray(imgA);
  const b = renderGray(imgB);
  const meanShift = b.mean - a.mean;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Canvas oluşturulamadı.');
  const outImg = outCtx.createImageData(w, h);
  const out = outImg.data;

  let changedPixels = 0;
  const totalPixels = w * h;

  for (let i = 0; i < totalPixels; i++) {
    const la = a.lum[i];
    const lb = Math.max(0, Math.min(255, b.lum[i] - meanShift));
    const delta = lb - la;
    const p = i * 4;
    if (Math.abs(delta) >= threshold) {
      changedPixels++;
      if (delta < 0) {
        // B is darker than A -> added ink/content (emerald highlight)
        out[p] = 16;
        out[p + 1] = 185;
        out[p + 2] = 129;
      } else {
        // A is darker than B -> removed ink/content (rose highlight)
        out[p] = 244;
        out[p + 1] = 63;
        out[p + 2] = 94;
      }
      out[p + 3] = 255;
    } else {
      // Muted grayscale context so colored diffs pop clearly
      const ctxGray = Math.round(255 - (255 - Math.min(la, lb)) * 0.45);
      out[p] = ctxGray;
      out[p + 1] = ctxGray;
      out[p + 2] = ctxGray;
      out[p + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return {
    diffDataUrl: outCanvas.toDataURL('image/png'),
    width: w,
    height: h,
    changedPercent: Math.round((changedPixels / Math.max(1, totalPixels)) * 10000) / 100,
    changedPixels,
    totalPixels
  };
}
