import {
  BoundingBox,
  DocumentPage,
  PiiCategory,
  PiiMatch,
  PiiRegionSpan,
  TextRegion
} from '../types';

/**
 * Validates an 11-digit Turkish Identity Number (T.C. Kimlik No) using official
 * 10th and 11th checksum rules.
 */
export function isValidTcKimlik(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 11 || digits[0] === '0') return false;
  const d = Array.from(digits, Number);
  const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
  const evenSum = d[1] + d[3] + d[5] + d[7];
  const check10 = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
  if (check10 !== d[9]) return false;
  const sumFirst10 = d.slice(0, 10).reduce((a, b) => a + b, 0);
  return sumFirst10 % 10 === d[10];
}

const IBAN_COUNTRY_LENGTHS: Record<string, number> = {
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  CH: 21,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  EE: 20,
  ES: 24,
  FI: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GR: 27,
  HR: 21,
  HU: 28,
  IE: 22,
  IT: 27,
  LT: 20,
  LU: 20,
  LV: 21,
  MK: 19,
  MT: 31,
  NL: 18,
  NO: 15,
  PL: 28,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  SA: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  TR: 26,
  UA: 29,
  AE: 23
};

/**
 * Validates any ISO 13616 IBAN using ISO 7064 Mod-97.
 */
export function isValidIban(raw: string): boolean {
  const clean = raw.replace(/[\s.-]+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) return false;
  const expectedLen = IBAN_COUNTRY_LENGTHS[clean.slice(0, 2)];
  if (!expectedLen || clean.length !== expectedLen) return false;
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let rem = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      rem = (rem * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55; // A=10 .. Z=35
      rem = (rem * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return rem === 1;
}

/**
 * Validates a Turkish IBAN (TR + 24 digits) using ISO 7064 Mod-97.
 */
export function isValidTrIban(raw: string): boolean {
  const clean = raw.replace(/[\s.-]+/g, '').toUpperCase();
  if (!/^TR\d{24}$/.test(clean)) return false;
  return isValidIban(clean);
}

/**
 * Validates a 13–19 digit payment card number using the Luhn checksum algorithm.
 */
export function isValidLuhn(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function normalizeOcrDigits(raw: string): string {
  return raw
    .replace(/[Oo]/g, '0')
    .replace(/[Il]/g, '1')
    .replace(/B/g, '8')
    .replace(/S/g, '5')
    .replace(/G/g, '6')
    .replace(/Z/g, '2');
}

function estimateSubBBox(
  fullBBox: BoundingBox,
  fullText: string,
  matchStart: number,
  matchLen: number
): BoundingBox {
  const totalLen = Math.max(1, fullText.length);
  if (matchStart <= 0 && matchLen >= totalLen - 1) {
    return { ...fullBBox };
  }
  const startRatio = Math.max(0, Math.min(0.95, matchStart / totalLen));
  const lenRatio = Math.max(0.08, Math.min(1 - startRatio, matchLen / totalLen));
  const padX = Math.max(4, Math.round(fullBBox.height * 0.15));
  const x = Math.max(0, Math.round(fullBBox.x + fullBBox.width * startRatio - padX));
  const width = Math.min(
    fullBBox.x + fullBBox.width - x + padX,
    Math.max(18, Math.round(fullBBox.width * lenRatio + padX * 2))
  );
  return {
    x,
    y: fullBBox.y,
    width,
    height: fullBBox.height
  };
}

interface SegmentPiece {
  region: TextRegion;
  start: number;
  end: number;
  leadOffset: number;
}

interface LineSegment {
  text: string;
  pieces: SegmentPiece[];
  precedingLineText: string;
}

/**
 * Reconstructs contiguous horizontal text segments from `TextRegion[]` so PII values
 * split across multiple word-level OCR or PDF text boxes (such as 4-digit IBAN groups,
 * spaced phone numbers, credit cards, license plates, or T.C. Kimlik boxes) are
 * detected as unified entities with exact union bounding boxes.
 */
function buildLineSegments(regions: TextRegion[]): LineSegment[] {
  const active = regions.filter((r) => !r.deleted && r.text.trim().length > 0);
  if (active.length === 0) return [];

  const sorted = [...active].sort(
    (a, b) =>
      a.bbox.y + a.bbox.height / 2 - (b.bbox.y + b.bbox.height / 2) ||
      a.bbox.x - b.bbox.x
  );

  // 1. Cluster into visual horizontal lines while preventing stacked rows from merging
  const lines: TextRegion[][] = [];
  for (const r of sorted) {
    const rY0 = r.bbox.y;
    const rY1 = r.bbox.y + r.bbox.height;
    const rMidY = (rY0 + rY1) / 2;
    const rX0 = r.bbox.x;
    const rX1 = r.bbox.x + r.bbox.width;

    let bestLine: TextRegion[] | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const line of lines) {
      // Never put horizontally overlapping boxes on the same line (stacked rows)
      let overlapsX = false;

      for (const existing of line) {
        const eX0 = existing.bbox.x;
        const eX1 = existing.bbox.x + existing.bbox.width;
        const xOverlap = Math.min(rX1, eX1) - Math.max(rX0, eX0);
        const minW = Math.min(r.bbox.width, existing.bbox.width);
        if (minW > 0 && xOverlap > minW * 0.45) {
          overlapsX = true;
          break;
        }
      }
      if (overlapsX) continue;

      const lineY0 =
        line.reduce((acc, item) => acc + item.bbox.y, 0) / line.length;
      const lineY1 =
        line.reduce((acc, item) => acc + item.bbox.y + item.bbox.height, 0) /
        line.length;
      const lineMidY = (lineY0 + lineY1) / 2;
      const lineH = Math.max(6, lineY1 - lineY0);
      const minH = Math.max(6, Math.min(r.bbox.height, lineH));
      const maxH = Math.max(r.bbox.height, lineH);
      if (maxH > minH * 2.4) continue;

      const yOverlap = Math.min(rY1, lineY1) - Math.max(rY0, lineY0);
      const midDiff = Math.abs(rMidY - lineMidY);
      if (yOverlap >= minH * 0.45 && midDiff <= minH * 0.5) {
        if (midDiff < bestScore) {
          bestScore = midDiff;
          bestLine = line;
        }
      }
    }

    if (bestLine) {
      bestLine.push(r);
    } else {
      lines.push([r]);
    }
  }

  // 2. Sort each line left-to-right and split into contiguous segments across column gaps
  const segments: LineSegment[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.bbox.x - b.bbox.x);

    const groups: TextRegion[][] = [];
    let currentGroup: TextRegion[] = [line[0]];

    for (let i = 1; i < line.length; i++) {
      const prev = line[i - 1];
      const curr = line[i];
      const avgH = Math.max(8, (prev.bbox.height + curr.bbox.height) / 2);
      const gap = curr.bbox.x - (prev.bbox.x + prev.bbox.width);
      if (gap <= Math.max(14, avgH * 1.8)) {
        currentGroup.push(curr);
      } else {
        groups.push(currentGroup);
        currentGroup = [curr];
      }
    }
    groups.push(currentGroup);

    let linePrefix = '';
    for (const group of groups) {
      let text = '';
      const pieces: SegmentPiece[] = [];
      for (let i = 0; i < group.length; i++) {
        const reg = group[i];
        const trimmed = reg.text.trim();
        const leadOffset = reg.text.indexOf(trimmed);
        if (i > 0) {
          const prev = group[i - 1];
          const avgH = Math.max(8, (prev.bbox.height + reg.bbox.height) / 2);
          const gap = reg.bbox.x - (prev.bbox.x + prev.bbox.width);
          if (gap > avgH * 0.14) {
            text += ' ';
          }
        }
        const start = text.length;
        text += trimmed;
        const end = text.length;
        pieces.push({
          region: reg,
          start,
          end,
          leadOffset: Math.max(0, leadOffset)
        });
      }

      segments.push({
        text,
        pieces,
        precedingLineText: linePrefix
      });
      linePrefix = linePrefix ? `${linePrefix} ${text}` : text;
    }
  }

  return segments;
}

const NON_PLATE_WORDS = new Set([
  'TL',
  'TRY',
  'USD',
  'EUR',
  'GBP',
  'KG',
  'GR',
  'LT',
  'ML',
  'CM',
  'MM',
  'KM',
  'AD',
  'NO',
  'NU',
  'KDV',
  'VD',
  'TC',
  'SK',
  'CD',
  'MH',
  'APT',
  'KAT',
  'SAY',
  'AY',
  'YIL',
  'GUN',
  'DK',
  'SN',
  'ST',
  'PK'
]);

const TCKN_LABEL_RE =
  /(?:T\.?\s*C\.?\s*(?:K[İI]ML[İI]K)?\s*(?:NO|NUMARASI|NU)?|TCKN|TCK\s*NO|K[İI]ML[İI]K\s*NO)\s*[:.\-#]?\s*$/i;
const PHONE_LABEL_RE =
  /(?:TEL(?:EFON)?|GSM|CEP|MOB(?:[İI]L)?|FAKS|FAX|PHONE)\s*[:.\-#]?\s*$/i;
const PLATE_LABEL_RE = /(?:ARA[ÇC]\s*)?PLAKA(?:SI)?\s*(?:NO)?\s*[:.\-#]?\s*$/i;

function isPlausibleSpacedTckn(raw: string): boolean {
  if (/^\d{11}$/.test(raw)) return true;
  const groups = raw.split(/[\s-]+/).filter(Boolean);
  if (groups.every((g) => g.length === 1)) return true; // 11 individual form boxes
  if (groups[0].length === 1 && groups.some((g) => g.length >= 6)) return false;
  return true;
}

function isValidPlateLetterDigitPair(letters: string, digits: string): boolean {
  if (letters.length === 1) return digits.length === 4;
  if (letters.length === 2) return digits.length === 3 || digits.length === 4;
  if (letters.length === 3) return digits.length >= 2 && digits.length <= 4;
  return false;
}

interface RawSegmentMatch {
  category: PiiCategory;
  start: number;
  end: number;
  matchedText: string;
  verified: boolean;
}

function overlapsAny(
  start: number,
  end: number,
  claimed: Array<[number, number]>
): boolean {
  for (const [cStart, cEnd] of claimed) {
    if (start < cEnd && end > cStart) return true;
  }
  return false;
}

function scanSegmentForPii(segment: LineSegment): RawSegmentMatch[] {
  const text = segment.text;
  const matches: RawSegmentMatch[] = [];
  const claimed: Array<[number, number]> = [];

  const accept = (
    category: PiiCategory,
    start: number,
    end: number,
    matchedText: string,
    verified: boolean
  ) => {
    if (overlapsAny(start, end, claimed)) return;
    claimed.push([start, end]);
    matches.push({ category, start, end, matchedText, verified });
  };

  const contextBefore = (idx: number): string => {
    const localBefore = text.slice(0, idx);
    if (localBefore.trim().length > 0) return localBefore;
    return segment.precedingLineText;
  };

  // 1a. Turkish IBAN (TR + 24 digits with any spacing, dots, or hyphenation)
  const trIbanRe = /(?<![A-Za-z0-9ÇĞİÖŞÜçğıöşü])TR(?:[\s.-]*\d){24}(?!\d)/gi;
  let m: RegExpExecArray | null;
  while ((m = trIbanRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    accept('iban', start, start + raw.length, raw, isValidTrIban(raw));
  }

  // 1b. Turkish IBAN with OCR letter/digit confusion (O/o->0, I/l->1, B->8, S->5, G->6, Z->2)
  const trIbanOcrRe =
    /(?<![A-Za-z0-9ÇĞİÖŞÜçğıöşü])TR(?:[\s.-]*[\dOolIBSGZ]){24}(?![\dA-Za-z])/gi;
  while ((m = trIbanOcrRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    const body = raw.slice(2).replace(/[\s.-]+/g, '');
    const digitCount = (body.match(/\d/g) ?? []).length;
    if (digitCount < 20) continue;
    const normalized = `TR${normalizeOcrDigits(body)}`;
    accept('iban', start, end, raw, isValidTrIban(normalized));
  }

  // 1c. International ISO 13616 IBAN (strict country length + Mod-97 verified)
  const intlIbanRe =
    /(?<![A-Za-z0-9ÇĞİÖŞÜçğıöşü])[A-Z]{2}\s?\d{2}(?:[\s-]*[A-Z0-9]){11,30}(?![A-Za-z0-9])/g;
  while ((m = intlIbanRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (isValidIban(raw)) {
      accept('iban', start, end, raw, true);
    }
  }

  // 2. Email addresses (including OCR spaces around @)
  const emailRe =
    /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]*\s?@\s?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,12}(?![A-Za-z0-9])/g;
  while ((m = emailRe.exec(text)) !== null) {
    const raw = m[0].trim();
    if (raw.includes('..')) continue;
    const start = m.index + m[0].indexOf(raw);
    accept('email', start, start + raw.length, raw, true);
  }

  // 3. Payment / Credit Cards (Visa, Mastercard, Amex, Troy, Discover; Luhn verified)
  const cardRe =
    /(?<!\d)(?:[234569]\d{3}(?:[\s-]+\d{4}){3}|[234569]\d{15}|3[47]\d{2}[\s-]?\d{6}[\s-]?\d{5})(?!\d)/g;
  while ((m = cardRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (isValidLuhn(raw)) {
      accept('card', start, end, raw, true);
    }
  }

  // 4a. Turkish Phone Numbers with prefix (+90, 0090, 90, or leading 0 / (0xxx))
  const trPhonePrefixRe =
    /(?<!\d)(?:(?:\+\s*|00\s*)90[\s./-]*\(?\s*(?:[2-5]\d{2}|8[05]0)\s*\)?|90[\s./-]+\(?\s*(?:[2-5]\d{2}|8[05]0)\s*\)?|\(\s*0\s*(?:[2-5]\d{2}|8[05]0)\s*\)|0[\s./-]*\(?\s*(?:[2-5]\d{2}|8[05]0)\s*\)?)[\s./-]*(?:\d{3}[\s./-]?\d{2}[\s./-]?\d{2}|\d{3}[\s./-]?\d{4}|\d{2}[\s./-]?\d{2}[\s./-]?\d{3})(?!\d)/g;
  while ((m = trPhonePrefixRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    accept('phone', start, start + raw.length, raw, true);
  }

  // 4b. Turkish Phone Numbers without leading 0 (formatted 5xx or parenthesized (2xx-5xx))
  const trPhoneNoZeroRe =
    /(?<!\d)(?:\(\s*[2-5]\d{2}\s*\)[\s./-]*|5\d{2}[\s./-]+)(?:\d{3}[\s./-]?\d{2}[\s./-]?\d{2}|\d{3}[\s./-]?\d{4})(?!\d)/g;
  while ((m = trPhoneNoZeroRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    accept('phone', start, start + raw.length, raw, true);
  }

  // 4c. Bare 10-digit mobile (5xxxxxxxxx) when explicitly preceded by a phone label
  const trPhoneBareRe = /(?<!\d)5\d{9}(?!\d)/g;
  while ((m = trPhoneBareRe.exec(text)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (PHONE_LABEL_RE.test(contextBefore(start))) {
      accept('phone', start, end, raw, true);
    }
  }

  // 5a. T.C. Kimlik No — continuous 11 digits (checksum verified)
  const tcknCompactRe = /(?<!\d)[1-9]\d{10}(?!\d)/g;
  while ((m = tcknCompactRe.exec(text)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (isValidTcKimlik(raw)) {
      accept('tckn', start, end, raw, true);
    }
  }

  // 5b. T.C. Kimlik No — spaced/hyphenated or 11 single-digit boxes (checksum verified)
  const tcknSpacedRe = /(?<!\d)[1-9](?:[\s-]?\d){10}(?!\d)/g;
  while ((m = tcknSpacedRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (isPlausibleSpacedTckn(raw) && isValidTcKimlik(raw)) {
      accept('tckn', start, end, raw, true);
    }
  }

  // 5c. T.C. Kimlik No — OCR digit confusion (1-2 O/o/I/l chars) verified by checksum
  const tcknOcrRe = /(?<![A-Za-z0-9])[1-9IloO](?:[\s-]?[\dOolI]){10}(?![A-Za-z0-9])/g;
  while ((m = tcknOcrRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    const digitCount = (raw.match(/\d/g) ?? []).length;
    if (digitCount < 9) continue;
    const normalized = normalizeOcrDigits(raw);
    if (isPlausibleSpacedTckn(normalized) && isValidTcKimlik(normalized)) {
      accept('tckn', start, end, raw, true);
    }
  }

  // 5d. Labeled T.C. Kimlik No (catches 11-digit IDs after TC/TCKN label even if OCR misread 1 digit)
  const tcknLabeledRe = /(?<!\d)[1-9](?:[\s-]?\d){10}(?!\d)/g;
  while ((m = tcknLabeledRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (isPlausibleSpacedTckn(raw) && TCKN_LABEL_RE.test(contextBefore(start))) {
      accept('tckn', start, end, raw, isValidTcKimlik(raw));
    }
  }

  // 6a. Turkish Vehicle License Plates (spaced or hyphenated: 34 ABC 123, 06-AB-1234, 34 ABC123)
  const plateRe =
    /(?<![A-Za-z0-9ÇĞİÖŞÜçğıöşü])(?:0[1-9]|[1-7]\d|8[01])(?:[\s-]+([A-ZÇĞİÖŞÜ]{1,3})[\s-]+(\d{2,4})|[\s-]+([A-Z]{1,3})(\d{2,4})|([A-Z]{1,3})[\s-]+(\d{2,4}))(?![A-Za-z0-9ÇĞİÖŞÜçğıöşü])/g;
  while ((m = plateRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const start = m.index + m[0].indexOf(raw);
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    const letters = (m[1] || m[3] || m[5] || '').toUpperCase();
    const digits = m[2] || m[4] || m[6] || '';
    const hasLabel = PLATE_LABEL_RE.test(contextBefore(start));
    if (!hasLabel && NON_PLATE_WORDS.has(letters)) continue;
    if (!m[1] && !hasLabel && !isValidPlateLetterDigitPair(letters, digits)) continue;
    accept('plate', start, end, raw, true);
  }

  // 6b. Compact Turkish License Plate without spaces (e.g. 34ABC123) when preceded by a plate label
  const plateCompactRe =
    /(?<![A-Za-z0-9ÇĞİÖŞÜçğıöşü])(?:0[1-9]|[1-7]\d|8[01])([A-Z]{1,3})(\d{2,4})(?![A-Za-z0-9ÇĞİÖŞÜçğıöşü])/g;
  while ((m = plateCompactRe.exec(text)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (overlapsAny(start, end, claimed)) continue;
    if (
      PLATE_LABEL_RE.test(contextBefore(start)) &&
      isValidPlateLetterDigitPair(m[1], m[2])
    ) {
      accept('plate', start, end, raw, true);
    }
  }

  return matches;
}

function mapMatchToRegions(
  segment: LineSegment,
  matchStart: number,
  matchEnd: number
): { bbox: BoundingBox; regionIds: string[]; regionSpans: PiiRegionSpan[] } | null {
  const overlapping = segment.pieces.filter(
    (p) => p.end > matchStart && p.start < matchEnd
  );
  if (overlapping.length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const regionIds: string[] = [];
  const regionSpans: PiiRegionSpan[] = [];

  for (const piece of overlapping) {
    const trimmedLen = piece.end - piece.start;
    const relStart = Math.max(0, matchStart - piece.start);
    const relEnd = Math.min(trimmedLen, matchEnd - piece.start);
    const localStart = piece.leadOffset + relStart;
    const localEnd = piece.leadOffset + relEnd;
    const fullRegion = relStart <= 0 && relEnd >= trimmedLen;

    const subBox = fullRegion
      ? { ...piece.region.bbox }
      : estimateSubBBox(
          piece.region.bbox,
          piece.region.text,
          localStart,
          Math.max(1, localEnd - localStart)
        );

    minX = Math.min(minX, subBox.x);
    minY = Math.min(minY, subBox.y);
    maxX = Math.max(maxX, subBox.x + subBox.width);
    maxY = Math.max(maxY, subBox.y + subBox.height);

    regionIds.push(piece.region.id);
    regionSpans.push({
      regionId: piece.region.id,
      start: localStart,
      end: localEnd,
      fullRegion
    });
  }

  return {
    bbox: {
      x: Math.max(0, Math.round(minX)),
      y: Math.max(0, Math.round(minY)),
      width: Math.max(8, Math.round(maxX - minX)),
      height: Math.max(8, Math.round(maxY - minY))
    },
    regionIds,
    regionSpans
  };
}

/**
 * Scans OCR and native PDF text regions across one or more pages for sensitive
 * personal data (PII) 100% locally. Reconstructs horizontal text segments so
 * multi-token values (e.g., word-level IBAN groups, phones, cards, plates, and
 * spaced T.C. Kimlik numbers) are accurately matched and redacted.
 */
export function detectPiiInPages(pages: DocumentPage[]): PiiMatch[] {
  const results: PiiMatch[] = [];
  const seenKeys = new Set<string>();

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const segments = buildLineSegments(page.regions);

    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      const segment = segments[segIdx];
      const segMatches = scanSegmentForPii(segment);

      for (const sm of segMatches) {
        const mapped = mapMatchToRegions(segment, sm.start, sm.end);
        if (!mapped || mapped.regionIds.length === 0) continue;

        const primaryRegionId = mapped.regionIds[0];
        const dedupKey = `${pageIndex}|${mapped.regionIds.join(',')}|${sm.start}|${sm.end}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        results.push({
          id: `pii-${pageIndex}-${segIdx}-${primaryRegionId}-${sm.category}-${sm.start}`,
          category: sm.category,
          pageIndex,
          regionId: primaryRegionId,
          regionIds: mapped.regionIds,
          regionSpans: mapped.regionSpans,
          matchedText: sm.matchedText,
          fullText: segment.text,
          bbox: mapped.bbox,
          verified: sm.verified
        });
      }
    }
  }

  return results;
}

/**
 * Updates a page's TextRegions after selected PII matches have been permanently
 * redacted on the canvas: fully covered regions are marked deleted, while
 * partially covered line regions have only their redacted character spans masked
 * so unredacted neighbors on the same line remain editable and detectable.
 */
export function applyPiiRedactionToRegions(
  regions: TextRegion[],
  matches: PiiMatch[]
): TextRegion[] {
  const fullyDeleted = new Set<string>();
  const partialMasks = new Map<string, Array<{ start: number; end: number }>>();

  for (const m of matches) {
    if (m.regionSpans && m.regionSpans.length > 0) {
      for (const sp of m.regionSpans) {
        if (sp.fullRegion) {
          fullyDeleted.add(sp.regionId);
        } else {
          const list = partialMasks.get(sp.regionId) ?? [];
          list.push({ start: sp.start, end: sp.end });
          partialMasks.set(sp.regionId, list);
        }
      }
    } else {
      const ids = m.regionIds && m.regionIds.length > 0 ? m.regionIds : [m.regionId];
      for (const id of ids) fullyDeleted.add(id);
    }
  }

  return regions.map((r) => {
    if (fullyDeleted.has(r.id)) {
      return { ...r, deleted: true };
    }
    const spans = partialMasks.get(r.id);
    if (!spans || spans.length === 0) return r;

    const chars = r.text.split('');
    for (const sp of spans) {
      const s = Math.max(0, Math.min(chars.length, sp.start));
      const e = Math.max(s, Math.min(chars.length, sp.end));
      for (let i = s; i < e; i++) {
        if (!/\s/.test(chars[i])) chars[i] = '*';
      }
    }
    const maskedText = chars.join('');
    if (!/[A-Za-z0-9ÇĞİÖŞÜçğıöşü]/.test(maskedText)) {
      return { ...r, text: maskedText, deleted: true };
    }
    return { ...r, text: maskedText };
  });
}

export const PII_CATEGORY_LABELS: Record<
  PiiCategory,
  { tr: string; en: string; badgeClass: string }
> = {
  tckn: {
    tr: 'T.C. Kimlik No',
    en: 'National ID (TCKN)',
    badgeClass: 'bg-rose-500/15 text-rose-500 border-rose-500/30'
  },
  iban: {
    tr: 'IBAN',
    en: 'IBAN',
    badgeClass: 'bg-amber-500/15 text-amber-500 border-amber-500/30'
  },
  card: {
    tr: 'Kart Numarası',
    en: 'Card Number',
    badgeClass: 'bg-red-500/15 text-red-500 border-red-500/30'
  },
  phone: {
    tr: 'Telefon',
    en: 'Phone',
    badgeClass: 'bg-sky-500/15 text-sky-500 border-sky-500/30'
  },
  email: {
    tr: 'E-posta',
    en: 'Email',
    badgeClass: 'bg-indigo-500/15 text-indigo-500 border-indigo-500/30'
  },
  plate: {
    tr: 'Araç Plakası',
    en: 'License Plate',
    badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
  }
};
