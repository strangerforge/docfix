import { buildXlsxBlob, buildXlsxBytes, XlsxCellValue } from './xlsxExport';

export interface ParsedReceipt {
  id: string;
  sourceName: string;
  date: string;
  merchant: string;
  receiptNo: string;
  category: string;
  vatAmount: number;
  totalAmount: number;
  rawText: string;
}

const CATEGORY_RULES: ReadonlyArray<{ category: string; keywords: RegExp }> = [
  { category: 'Akaryakıt', keywords: /\b(opet|shell|bp|petrol|akaryakit|akaryakıt|benzin|motorin|lpg|totalenergies|aytemiz)\b/i },
  { category: 'Market', keywords: /\b(migros|bim|a101|sok|şok|carrefour|metro|market|bakkal|supermarket|süpermarket|manav)\b/i },
  { category: 'Yemek', keywords: /\b(restoran|restaurant|lokanta|cafe|kafe|kahve|pastane|fırın|firin|kebap|burger|pizza|yemek|starbucks)\b/i },
  { category: 'Eczane / Sağlık', keywords: /\b(eczane|ecza|hastane|klinik|medikal|saglik|sağlık|optik|ilac|ilaç)\b/i },
  { category: 'Ulaşım / Oto', keywords: /\b(otopark|taksi|uber|otobus|otobüs|thy|pegasus|oto\s*yikama|yıkama|lastik|servis|otoyol|hgs)\b/i },
  { category: 'Kırtasiye / Ofis', keywords: /\b(kirtasiye|kırtasiye|kitap|ofis|teknosa|vatan|mediamarkt|baskı|fotokopi)\b/i }
];

/**
 * Parses Turkish (`1.234,56`, `*45,90`, `₺1.399,00`) and US (`1234.56`) currency strings.
 */
export function parseMoneyAmount(raw: string): number | null {
  const cleaned = raw
    .replace(/[₺$€£*+#]/g, '')
    .replace(/\b(TL|TRY|USD|EUR)\b/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned || !/\d/.test(cleaned)) return null;

  // Determine decimal separator
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;
  if (lastComma > lastDot) {
    // Turkish format: 1.234,56 -> 1234.56
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    const decimals = cleaned.length - lastDot - 1;
    if (decimals === 3 && lastComma < 0) {
      // Ambiguous thousands separator like 1.500 -> 1500
      normalized = cleaned.replace(/\./g, '');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma >= 0) {
    normalized = cleaned.replace(',', '.');
  }

  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0 || num > 100_000_000) return null;
  return Math.round(num * 100) / 100;
}

function extractAmountsInLine(line: string): number[] {
  const matches = line.match(/[₺*+]?\s*\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})|[₺*+]?\s*\d+(?:[.,]\d{1,2})?/g);
  if (!matches) return [];
  const nums: number[] = [];
  for (const m of matches) {
    // Skip dates or times accidentally matched
    if (/^\d{2}[./]\d{2}$/.test(m.trim())) continue;
    const val = parseMoneyAmount(m);
    if (val !== null) nums.push(val);
  }
  return nums;
}

function detectCategory(text: string): string {
  const lower = text.toLocaleLowerCase('tr-TR');
  const folded = lower
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c');
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.test(lower) || rule.keywords.test(folded)) return rule.category;
  }
  return 'Diğer';
}

/**
 * Extracts structured expense fields (date, merchant, receipt no, VAT, total, category)
 * from raw Turkish or English receipt/invoice OCR text completely locally.
 */
export function parseReceiptText(
  rawText: string,
  sourceName: string = 'Fiş',
  id: string = `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
): ParsedReceipt {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // 1. Date extraction (DD.MM.YYYY, DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD)
  let date = '';
  const dateMatch = rawText.match(
    /\b((?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:20\d{2}|\d{2})|(?:20\d{2})[./-](?:0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12]\d|3[01]))\b/
  );
  if (dateMatch) {
    date = dateMatch[1].replace(/[/-]/g, '.');
  }

  // 2. Receipt / Invoice number
  let receiptNo = '';
  const noMatch = rawText.match(
    /(?:F[İI]Ş\s*NO|FIS\s*NO|FATURA\s*NO|BELGE\s*NO|NO)\s*[:#.]?\s*([A-Z0-9-]{2,20})/i
  );
  if (noMatch) {
    receiptNo = noMatch[1].trim();
  }

  // 3. Merchant name: first meaningful header line that isn't a generic fiscal header / phone / date / VKN
  let merchant = '';
  for (const line of lines.slice(0, 7)) {
    const clean = line.trim();
    if (clean.length < 3) continue;
    if (/^(TEŞEKKÜR|TESEKKUR|MALİ|MALI|TARİH|TARIH|SAAT|FİŞ|FIS|VD|V\.D|VKN|TCKN|TEL|MERSİS|E-ARŞİV)/i.test(clean)) {
      continue;
    }
    if (/^\d[\d\s./:-]+$/.test(clean)) continue;
    merchant = clean.slice(0, 60);
    break;
  }
  if (!merchant) merchant = sourceName.replace(/\.[^.]+$/, '');

  // 4. VAT (KDV) & Total extraction
  let vatAmount = 0;
  let totalAmount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const upper = line.toLocaleUpperCase('tr-TR');

    if (/(TOPKDV|TOP\s*KDV|KDV\s*TOPLAM|TOPLAM\s*KDV|\bKDV\b)/i.test(upper)) {
      const nums = extractAmountsInLine(line);
      // Prefer the last number on the line (skipping tax rate percentages like 10 or 20 if multiple)
      const filtered = nums.filter((n) => !(line.includes(`%${n}`) && nums.length > 1));
      const pick = (filtered.length > 0 ? filtered : nums).pop();
      if (pick !== undefined && pick > 0) {
        vatAmount = Math.max(vatAmount, pick);
      } else if (i + 1 < lines.length) {
        const nextNums = extractAmountsInLine(lines[i + 1]);
        if (nextNums.length > 0) vatAmount = Math.max(vatAmount, nextNums[nextNums.length - 1]);
      }
    }

    if (
      /(GENEL\s*TOPLAM|ÖDENECEK|ODENECEK|TOPLAM\s*TUTAR|\bTOPLAM\b|\bTOPL\b|\bTOTAL\b)/i.test(upper) &&
      !/(TOPKDV|KDV\s*TOPLAM|ARA\s*TOPLAM|SUBTOTAL)/i.test(upper)
    ) {
      const nums = extractAmountsInLine(line);
      if (nums.length > 0) {
        totalAmount = Math.max(totalAmount, nums[nums.length - 1]);
      } else if (i + 1 < lines.length) {
        const nextNums = extractAmountsInLine(lines[i + 1]);
        if (nextNums.length > 0) totalAmount = Math.max(totalAmount, nextNums[nextNums.length - 1]);
      }
    }
  }

  // Fallback: if no explicit TOPLAM label matched, pick the largest monetary value with decimals
  if (totalAmount === 0) {
    const allMoney: number[] = [];
    for (const line of lines) {
      if (/(VKN|TCKN|MERSİS|TEL|NO\s*:)/i.test(line)) continue;
      const m = line.match(/\d{1,3}(?:[.,]\d{3})*[.,]\d{2}/g);
      if (m) {
        for (const s of m) {
          const v = parseMoneyAmount(s);
          if (v !== null && v < 1_000_000) allMoney.push(v);
        }
      }
    }
    if (allMoney.length > 0) totalAmount = Math.max(...allMoney);
  }

  // Guard: VAT cannot exceed total
  if (totalAmount > 0 && vatAmount >= totalAmount) {
    vatAmount = 0;
  }

  return {
    id,
    sourceName,
    date,
    merchant,
    receiptNo,
    category: detectCategory(rawText),
    vatAmount,
    totalAmount,
    rawText
  };
}

export function buildExpenseSheetRows(items: ParsedReceipt[]): XlsxCellValue[][] {
  const rows: XlsxCellValue[][] = [
    ['Tarih', 'İşletme / Satıcı', 'Fiş / Fatura No', 'Kategori', 'KDV (TL)', 'Toplam (TL)']
  ];

  let sumVat = 0;
  let sumTotal = 0;
  for (const item of items) {
    const vat = Math.round((Number(item.vatAmount) || 0) * 100) / 100;
    const total = Math.round((Number(item.totalAmount) || 0) * 100) / 100;
    sumVat += vat;
    sumTotal += total;
    rows.push([
      item.date || '',
      item.merchant || '',
      item.receiptNo || '',
      item.category || 'Diğer',
      { type: 'number', value: vat },
      { type: 'number', value: total }
    ]);
  }

  const lastDataRow = Math.max(2, items.length + 1);
  rows.push([
    'GENEL TOPLAM',
    `${items.length} Fiş`,
    '',
    '',
    {
      type: 'formula',
      formula: items.length > 0 ? `SUM(E2:E${lastDataRow})` : '0',
      cachedValue: Math.round(sumVat * 100) / 100,
      bold: true
    },
    {
      type: 'formula',
      formula: items.length > 0 ? `SUM(F2:F${lastDataRow})` : '0',
      cachedValue: Math.round(sumTotal * 100) / 100,
      bold: true
    }
  ]);

  return rows;
}

export function buildExpenseXlsxBytes(items: ParsedReceipt[]): Uint8Array {
  return buildXlsxBytes([{ name: 'Masraf Raporu', rows: buildExpenseSheetRows(items) }]);
}

export function buildExpenseXlsxBlob(items: ParsedReceipt[]): Blob {
  return buildXlsxBlob([{ name: 'Masraf Raporu', rows: buildExpenseSheetRows(items) }]);
}
