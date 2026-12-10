import { BoundingBox, DocumentPage, PiiCategory, PiiMatch } from '../types';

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

/**
 * Validates a Turkish IBAN (TR + 24 digits) using ISO 7064 Mod-97.
 */
export function isValidTrIban(raw: string): boolean {
  const clean = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^TR\d{24}$/.test(clean)) return false;
  const rearranged = clean.slice(4) + '2927' + clean.slice(2, 4); // T=29, R=27
  let rem = 0;
  for (let i = 0; i < rearranged.length; i++) {
    rem = (rem * 10 + (rearranged.charCodeAt(i) - 48)) % 97;
  }
  return rem === 1;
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

interface PatternRule {
  category: PiiCategory;
  regex: RegExp;
  verify?: (match: string) => boolean;
  requireVerified?: boolean;
}

const PII_RULES: PatternRule[] = [
  {
    category: 'iban',
    regex: /\bTR\s?\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/gi,
    verify: isValidTrIban,
    requireVerified: false
  },
  {
    category: 'card',
    regex: /\b(?:\d{4}[\s-]?){3}\d{4}\b/g,
    verify: isValidLuhn,
    requireVerified: true
  },
  {
    category: 'tckn',
    regex: /\b[1-9]\d{10}\b/g,
    verify: isValidTcKimlik,
    requireVerified: true
  },
  {
    category: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
  },
  {
    category: 'phone',
    regex: /(?:\+90|0090|0)\s*\(?\s*[2-5]\d{2}\s*\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}\b/g
  },
  {
    category: 'plate',
    regex: /\b(?:0[1-9]|[1-7]\d|8[01])\s+[A-ZÇĞİÖŞÜ]{1,3}\s+\d{2,4}\b/g
  }
];

/**
 * Scans OCR regions across one or more pages for sensitive personal data (PII)
 * 100% locally with checksum verification for T.C. Kimlik, IBAN, and cards.
 */
export function detectPiiInPages(pages: DocumentPage[]): PiiMatch[] {
  const results: PiiMatch[] = [];
  const seenKeys = new Set<string>();

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    for (const region of page.regions) {
      if (region.deleted || !region.text.trim()) continue;
      const text = region.text;

      for (const rule of PII_RULES) {
        const re = new RegExp(rule.regex.source, rule.regex.flags);
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          const matchedText = m[0].trim();
          const verified = rule.verify ? rule.verify(matchedText) : true;
          if (rule.requireVerified && !verified) continue;

          // Avoid duplicate detection (e.g. a phone/card digit sequence overlapping another rule)
          const dedupKey = `${pageIndex}|${region.id}|${m.index}|${matchedText}`;
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);

          results.push({
            id: `pii-${pageIndex}-${region.id}-${rule.category}-${m.index}`,
            category: rule.category,
            pageIndex,
            regionId: region.id,
            matchedText,
            fullText: text,
            bbox: estimateSubBBox(region.bbox, text, m.index, matchedText.length),
            verified
          });
        }
      }
    }
  }

  return results;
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
