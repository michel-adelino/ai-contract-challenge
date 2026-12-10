import { describe, it, expect, afterAll } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import JSZip from 'jszip';
import {
  diffStrings,
  analyzeDocuments,
  TemplateStructureMismatchError,
} from '../diff-engine.js';
import { disposeSuperDocClient } from '../../docx/superdoc-service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const SAMPLE_PATHS = [
  path.join(DOCS_DIR, 'subcontract-gulfstream-mechanical.docx'),
  path.join(DOCS_DIR, 'subcontract-palmetto-drywall.docx'),
  path.join(DOCS_DIR, 'subcontract-summit-ridge-electric.docx'),
];

describe('Milestone 1: Deterministic multi-doc diff engine', () => {
  afterAll(async () => {
    await disposeSuperDocClient();
  });

  describe('diffStrings (multi-string token alignment)', () => {
    it('keeps identical strings completely locked with 0 variable slots', () => {
      const res = diffStrings([
        '8.1 This Subcontract is governed by the laws of the State of Florida.',
        '8.1 This Subcontract is governed by the laws of the State of Florida.',
        '8.1 This Subcontract is governed by the laws of the State of Florida.',
      ]);
      expect(res.slots).toHaveLength(0);
      expect(res.staticSegments).toEqual([
        '8.1 This Subcontract is governed by the laws of the State of Florida.',
      ]);
    });

    it('detects a slot when only 1 of 3 documents differs (retainage 10% vs 5%)', () => {
      const res = diffStrings([
        'Progress payments shall be made less retainage of ten percent (10%) of each approved application.',
        'Progress payments shall be made less retainage of five percent (5%) of each approved application.',
        'Progress payments shall be made less retainage of ten percent (10%) of each approved application.',
      ]);
      expect(res.slots).toHaveLength(1);
      expect(res.slots[0].values).toEqual([
        'ten percent (10%)',
        'five percent (5%)',
        'ten percent (10%)',
      ]);
      expect(res.staticSegments).toEqual([
        'Progress payments shall be made less retainage of ',
        ' of each approved application.',
      ]);
    });

    it('separates amount in words and numeric currency while keeping parentheses locked', () => {
      const res = diffStrings([
        'the sum of Nine Hundred Fifty-Six Thousand Two Hundred and 00/100 Dollars ($956,200.00) (the “Contract Sum”)',
        'the sum of Four Hundred Twelve Thousand Seven Hundred Fifty and 00/100 Dollars ($412,750.00) (the “Contract Sum”)',
        'the sum of One Million Two Hundred Eighty-Four Thousand Five Hundred and 00/100 Dollars ($1,284,500.00) (the “Contract Sum”)',
      ]);
      expect(res.slots).toHaveLength(2);
      expect(res.slots[0].values[0]).toBe(
        'Nine Hundred Fifty-Six Thousand Two Hundred and 00/100 Dollars',
      );
      expect(res.slots[1].values[0]).toBe('$956,200.00');
    });

    it('always produces staticSegments of length slots.length + 1 even when a block starts or ends with a slot', () => {
      const startsWithSlot = diffStrings([
        'Palmetto Drywall & Framing Co.\tPage 1 of 1',
        'Gulfstream Mechanical, LLC\tPage 1 of 1',
      ]);
      expect(startsWithSlot.slots).toHaveLength(1);
      expect(startsWithSlot.staticSegments).toHaveLength(2);
      expect(startsWithSlot.staticSegments[0]).toBe('');
      expect(startsWithSlot.staticSegments[1]).toBe('\tPage 1 of 1');

      const endsWithSlot = diffStrings([
        'Project: Lakewood Elementary School Addition',
        'Project: Riverside Medical Office Building',
      ]);
      expect(endsWithSlot.slots).toHaveLength(1);
      expect(endsWithSlot.staticSegments).toHaveLength(2);
      expect(endsWithSlot.staticSegments[0]).toBe('Project: ');
      expect(endsWithSlot.staticSegments[1]).toBe('');
    });
  });

  describe('analyzeDocuments on docs/*.docx', () => {
    it('discovers locked legal text, variable candidates, transforms, headers/footers, and project presets', async () => {
      const analysis = await analyzeDocuments(SAMPLE_PATHS);

      expect(analysis.documents).toHaveLength(3);
      expect(analysis.summary.includesHeadersAndFooters).toBe(true);

      // Articles 1.2, 3.2, 4.2, 5.1, 6.1, 8.1 must be fully locked
      const fullyLockedTexts = analysis.lockedBlocks
        .filter((b) => b.fullyLocked)
        .map((b) => b.displayText);
      expect(fullyLockedTexts.some((t) => t.startsWith('1.2 The Work shall be performed'))).toBe(true);
      expect(fullyLockedTexts.some((t) => t.startsWith('5.1 Before starting the Work'))).toBe(true);
      expect(fullyLockedTexts.some((t) => t.startsWith('6.1 To the fullest extent permitted by law'))).toBe(true);
      expect(fullyLockedTexts.some((t) => t.startsWith('8.1 This Subcontract is governed by the laws'))).toBe(true);

      // Subcontractor name should be grouped across preamble, Art 7.1, signature block (uppercase), and footer
      const subNameCandidate = analysis.fieldCandidates.find((c) =>
        Object.values(c.observedByDoc).includes('Palmetto Drywall & Framing Co.'),
      );
      expect(subNameCandidate).toBeDefined();
      expect(subNameCandidate!.occurrences.length).toBe(4);
      expect(
        subNameCandidate!.occurrences.some((o) => o.transform === 'uppercase'),
      ).toBe(true);
      expect(
        subNameCandidate!.occurrences.some((o) => o.location.region === 'footer'),
      ).toBe(true);

      // Effective date should be grouped across preamble (date_long) and signature table (date_mmddyyyy x2)
      const effDateCandidate = analysis.fieldCandidates.find((c) =>
        Object.values(c.observedByDoc).includes('2026-05-11') ||
        Object.values(c.observedByDoc).includes('May 11, 2026'),
      );
      expect(effDateCandidate).toBeDefined();
      expect(effDateCandidate!.occurrences.length).toBe(3);
      expect(effDateCandidate!.occurrences.some((o) => o.transform === 'date_long')).toBe(true);
      expect(effDateCandidate!.occurrences.some((o) => o.transform === 'date_mmddyyyy')).toBe(true);

      // Contract sum should group currency_words + currency_usd into one candidate
      const amountCandidate = analysis.fieldCandidates.find((c) =>
        c.occurrences.some((o) => o.transform === 'currency_words') &&
        c.occurrences.some((o) => o.transform === 'currency_usd'),
      );
      expect(amountCandidate).toBeDefined();
      expect(amountCandidate!.occurrences.length).toBe(2);

      // Retainage should be detected with percent_words_and_num transform
      const retainageCandidate = analysis.fieldCandidates.find((c) =>
        c.occurrences.some((o) => o.transform === 'percent_words_and_num'),
      );
      expect(retainageCandidate).toBeDefined();

      // Header occurrences for project name and subcontract number
      const headerOccurrences = analysis.fieldCandidates.flatMap((c) =>
        c.occurrences.filter((o) => o.location.region === 'header'),
      );
      expect(headerOccurrences.length).toBeGreaterThanOrEqual(2);

      // Project presets: Lakewood (Palmetto) and Riverside (latest = Gulfstream)
      expect(analysis.projectPresets.some((p) => p.projectName === 'Lakewood Elementary School Addition')).toBe(true);
      expect(analysis.projectPresets.some((p) => p.projectName === 'Riverside Medical Office Building')).toBe(true);
    });

    it('throws TemplateStructureMismatchError when uploaded contracts do not share the same document structure', async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-struct-mismatch-'));
      try {
        const extraParaPath = path.join(tmpDir, 'different-structure.docx');
        const raw = await fs.readFile(SAMPLE_PATHS[1]);
        const zip = await JSZip.loadAsync(raw);
        const docXml = await zip.file('word/document.xml')!.async('string');
        const mutated = docXml.replace(
          '</w:body>',
          '<w:p><w:r><w:t>Extra clause not present in template.</w:t></w:r></w:p></w:body>',
        );
        zip.file('word/document.xml', mutated);
        await fs.writeFile(extraParaPath, await zip.generateAsync({ type: 'nodebuffer' }));

        await expect(
          analyzeDocuments([SAMPLE_PATHS[0], extraParaPath], ['base.docx', 'different-structure.docx']),
        ).rejects.toThrow(TemplateStructureMismatchError);
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
