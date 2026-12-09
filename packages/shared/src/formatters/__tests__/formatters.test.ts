import { describe, it, expect } from 'vitest';
import {
  numberToUsdWords,
  formatCurrencyUsd,
  formatDateLong,
  formatDateShort,
  formatPercentWithWords,
  toUpperCaseName,
  applyTransform,
  parseUsdNumber,
  parseFlexibleDateToIso,
  parsePercentNumber,
} from '../index.js';

describe('deterministic formatters', () => {
  describe('numberToUsdWords', () => {
    it('formats Bayside Concrete contract sum ($638,000)', () => {
      expect(numberToUsdWords(638000)).toBe(
        'Six Hundred Thirty-Eight Thousand and 00/100 Dollars',
      );
    });

    it('matches all three sample contracts in docs/', () => {
      expect(numberToUsdWords(956200)).toBe(
        'Nine Hundred Fifty-Six Thousand Two Hundred and 00/100 Dollars',
      );
      expect(numberToUsdWords(412750)).toBe(
        'Four Hundred Twelve Thousand Seven Hundred Fifty and 00/100 Dollars',
      );
      expect(numberToUsdWords(1284500)).toBe(
        'One Million Two Hundred Eighty-Four Thousand Five Hundred and 00/100 Dollars',
      );
    });

    it('handles cents and edge numbers', () => {
      expect(numberToUsdWords(1000.5)).toBe(
        'One Thousand and 50/100 Dollars',
      );
      expect(numberToUsdWords(42.09)).toBe('Forty-Two and 09/100 Dollars');
      expect(numberToUsdWords(0)).toBe('Zero and 00/100 Dollars');
    });
  });

  describe('formatCurrencyUsd & parseUsdNumber', () => {
    it('formats numeric and string amounts into USD currency', () => {
      expect(formatCurrencyUsd(638000)).toBe('$638,000.00');
      expect(formatCurrencyUsd('956200')).toBe('$956,200.00');
      expect(formatCurrencyUsd('$1,284,500.00')).toBe('$1,284,500.00');
    });

    it('parses formatted USD strings back to numbers', () => {
      expect(parseUsdNumber('$638,000')).toBe(638000);
      expect(parseUsdNumber('$412,750.00')).toBe(412750);
    });
  });

  describe('date formatters & parser', () => {
    it('formats ISO date to long US date and MM/DD/YYYY', () => {
      expect(formatDateLong('2026-07-13')).toBe('July 13, 2026');
      expect(formatDateShort('2026-07-13')).toBe('07/13/2026');
      expect(formatDateLong('2026-03-09')).toBe('March 9, 2026');
      expect(formatDateShort('2026-03-09')).toBe('03/09/2026');
    });

    it('accepts long US date or MM/DD/YYYY and normalizes to ISO', () => {
      expect(parseFlexibleDateToIso('July 13, 2026')).toBe('2026-07-13');
      expect(parseFlexibleDateToIso('05/11/2026')).toBe('2026-05-11');
      expect(parseFlexibleDateToIso('2026-11-20')).toBe('2026-11-20');
      expect(parseFlexibleDateToIso('March 2, 2026')).toBe('2026-03-02');
    });
  });

  describe('retainage percent formatter', () => {
    it('formats integer percentages in legal words + numeral form', () => {
      expect(formatPercentWithWords(5)).toBe('five percent (5%)');
      expect(formatPercentWithWords(10)).toBe('ten percent (10%)');
      expect(formatPercentWithWords('15%')).toBe('fifteen percent (15%)');
    });

    it('extracts percentage number from legal strings or numbers', () => {
      expect(parsePercentNumber('ten percent (10%)')).toBe(10);
      expect(parsePercentNumber('five percent (5%)')).toBe(5);
      expect(parsePercentNumber('7.5%')).toBe(7.5);
    });
  });

  describe('toUpperCaseName & applyTransform', () => {
    it('uppercases subcontractor name for signature block', () => {
      expect(toUpperCaseName('Bayside Concrete Co.')).toBe(
        'BAYSIDE CONCRETE CO.',
      );
    });

    it('dispatches all transforms deterministically', () => {
      expect(applyTransform('Bayside Concrete Co.', 'uppercase')).toBe(
        'BAYSIDE CONCRETE CO.',
      );
      expect(applyTransform('638000', 'currency_usd')).toBe('$638,000.00');
      expect(applyTransform('638000', 'currency_words')).toBe(
        'Six Hundred Thirty-Eight Thousand and 00/100 Dollars',
      );
      expect(applyTransform('2026-07-13', 'date_long')).toBe('July 13, 2026');
      expect(applyTransform('2026-07-13', 'date_mmddyyyy')).toBe('07/13/2026');
      expect(applyTransform('5', 'percent_words_and_num')).toBe(
        'five percent (5%)',
      );
      expect(applyTransform('Concrete Work', 'identity')).toBe('Concrete Work');
    });
  });
});
