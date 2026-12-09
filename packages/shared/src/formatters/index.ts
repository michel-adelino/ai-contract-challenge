import type { TransformType } from '../schemas.js';

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

const SCALES = ['', 'Thousand', 'Million', 'Billion'];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function integerToWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  let remaining = Math.floor(Math.abs(n));
  let scaleIdx = 0;

  while (remaining > 0) {
    const chunk = remaining % 1000;
    if (chunk > 0) {
      const chunkWords: string[] = [];
      const hundreds = Math.floor(chunk / 100);
      const rest = chunk % 100;
      if (hundreds > 0) {
        chunkWords.push(`${ONES[hundreds]} Hundred`);
      }
      if (rest > 0) {
        if (rest < 20) {
          chunkWords.push(ONES[rest]);
        } else {
          const ten = Math.floor(rest / 10);
          const one = rest % 10;
          chunkWords.push(one > 0 ? `${TENS[ten]}-${ONES[one]}` : TENS[ten]);
        }
      }
      if (SCALES[scaleIdx]) {
        chunkWords.push(SCALES[scaleIdx]);
      }
      parts.unshift(chunkWords.join(' '));
    }
    remaining = Math.floor(remaining / 1000);
    scaleIdx += 1;
  }

  return parts.join(' ');
}

export function parseUsdNumber(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error(`Invalid currency number: ${input}`);
    return input;
  }
  const cleaned = input.replace(/[$,\s]/g, '');
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid currency value: "${input}"`);
  }
  return parsed;
}

export function numberToUsdWords(input: string | number): string {
  const num = parseUsdNumber(input);
  const rounded = Math.round(num * 100);
  const dollars = Math.floor(rounded / 100);
  const cents = rounded % 100;
  const centsStr = String(cents).padStart(2, '0');
  return `${integerToWords(dollars)} and ${centsStr}/100 Dollars`;
}

export function formatCurrencyUsd(input: string | number): string {
  const num = parseUsdNumber(input);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function parseFlexibleDateToIso(input: string): string {
  const trimmed = input.trim();

  // YYYY-MM-DD
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // MM/DD/YYYY
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const [, m, d, y] = slashMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // Month D, YYYY (e.g. July 13, 2026)
  const longMatch = trimmed.match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  if (longMatch) {
    const [, monthName, d, y] = longMatch;
    const monthIdx = MONTHS.findIndex(
      (m) => m.toLowerCase() === monthName.toLowerCase(),
    );
    if (monthIdx !== -1) {
      return `${y}-${String(monthIdx + 1).padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }

  throw new Error(`Unsupported date format: "${input}"`);
}

export function formatDateLong(input: string): string {
  const iso = parseFlexibleDateToIso(input);
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function formatDateShort(input: string): string {
  const iso = parseFlexibleDateToIso(input);
  const [y, m, d] = iso.split('-');
  return `${m}/${d}/${y}`;
}

export function parsePercentNumber(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error(`Invalid percent: ${input}`);
    return input;
  }
  const match = input.match(/(\d+(?:\.\d+)?)\s*%?/);
  if (!match) {
    throw new Error(`Invalid percent value: "${input}"`);
  }
  return Number(match[1]);
}

export function formatPercentWithWords(input: string | number): string {
  const num = parsePercentNumber(input);
  if (Number.isInteger(num)) {
    const words = integerToWords(num).toLowerCase();
    return `${words} percent (${num}%)`;
  }
  return `${num} percent (${num}%)`;
}

export function toUpperCaseName(input: string): string {
  return input.trim().toUpperCase();
}

export function applyTransform(
  rawValue: string | number,
  transform: TransformType,
): string {
  switch (transform) {
    case 'identity':
      return String(rawValue).trim();
    case 'uppercase':
      return toUpperCaseName(String(rawValue));
    case 'date_long':
      return formatDateLong(String(rawValue));
    case 'date_mmddyyyy':
      return formatDateShort(String(rawValue));
    case 'currency_usd':
      return formatCurrencyUsd(rawValue);
    case 'currency_words':
      return numberToUsdWords(rawValue);
    case 'percent_words_and_num':
      return formatPercentWithWords(rawValue);
  }
}
