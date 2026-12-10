import crypto from 'node:crypto';
import type {
  FieldCandidate,
  FieldType,
  LockedBlock,
  ProjectPreset,
  SlotOccurrence,
  TemplateAnalysis,
  TransformType,
} from '@contract/shared';
import {
  numberToUsdWords,
  parseFlexibleDateToIso,
  parsePercentNumber,
  parseUsdNumber,
} from '@contract/shared';
import {
  extractDocumentWithSuperDoc,
  type ExtractedDocument,
  type ExtractedUnit,
} from '../docx/superdoc-service.js';

export class TemplateStructureMismatchError extends Error {
  readonly code = 'TEMPLATE_STRUCTURE_MISMATCH';
  constructor(message: string) {
    super(message);
    this.name = 'TemplateStructureMismatchError';
  }
}

export function getUnitStructureKey(unit: {
  region: string;
  ordinal: number;
  rowIndex?: number;
  columnIndex?: number;
  partPath?: string;
  paragraphIndex?: number;
}): string {
  return [
    unit.region,
    unit.ordinal,
    unit.rowIndex ?? '',
    unit.columnIndex ?? '',
    unit.partPath ?? '',
    unit.paragraphIndex ?? '',
  ].join('|');
}

export interface DiffSlot {
  values: string[];
  prefixContext: string;
  suffixContext: string;
}

export interface StringDiffResult {
  staticSegments: string[];
  slots: DiffSlot[];
}

/**
 * Tokenize preserving whitespace and structural punctuation boundaries
 * so commas, parentheses, periods, and tabs stay locked outside variable slots.
 */
function tokenize(text: string): string[] {
  return (
    text.match(/\$[\d,]+(?:\.\d{2})?|[A-Za-z0-9$./&'\u2019%-]+|\s+|[^\sA-Za-z0-9]/g) ?? []
  );
}

/**
 * Compute LCS token sequence between two token arrays.
 */
function lcsTwo(a: string[], b: string[]): string[] {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }
  const result: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push(a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return result;
}

/**
 * Deterministically align N strings into alternating locked static segments and variable slots.
 * Any span where not all N documents agree becomes a variable slot.
 */
export function diffStrings(strings: string[]): StringDiffResult {
  if (strings.length === 0) {
    return { staticSegments: [''], slots: [] };
  }
  const unique = new Set(strings);
  if (unique.size === 1) {
    return { staticSegments: [strings[0]], slots: [] };
  }

  const tokenized = strings.map(tokenize);

  // Common backbone across all N documents via iterative LCS
  let common = tokenized[0];
  for (let d = 1; d < tokenized.length; d++) {
    common = lcsTwo(common, tokenized[d]);
  }

  // Filter out tiny isolated common tokens (like single spaces or single words like "and" / "of" / ",")
  // that accidentally appear inside completely different phrases (e.g. scope descriptions or street addresses).
  // Walk each doc against `common` to find the variable gaps between consecutive common tokens.
  const positions: number[][] = tokenized.map((tokens) => {
    const pos: number[] = [];
    let cursor = 0;
    for (const cTok of common) {
      while (cursor < tokens.length && tokens[cursor] !== cTok) {
        cursor++;
      }
      pos.push(cursor);
      cursor++;
    }
    return pos;
  });

  // Build alternating static runs and variable gaps
  const rawSegments: Array<{ isStatic: boolean; text?: string; values?: string[] }> = [];

  for (let k = 0; k <= common.length; k++) {
    const gapValues = tokenized.map((tokens, d) => {
      const start = k === 0 ? 0 : positions[d][k - 1] + 1;
      const end = k === common.length ? tokens.length : positions[d][k];
      return tokens.slice(start, end).join('');
    });

    if (gapValues.some((v) => v.length > 0)) {
      rawSegments.push({ isStatic: false, values: gapValues });
    }
    if (k < common.length) {
      rawSegments.push({ isStatic: true, text: common[k] });
    }
  }

  // Merge adjacent static segments
  const merged: Array<{ isStatic: boolean; text?: string; values?: string[] }> = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (seg.isStatic && prev?.isStatic) {
      prev.text = (prev.text ?? '') + (seg.text ?? '');
    } else if (!seg.isStatic && prev && !prev.isStatic) {
      prev.values = prev.values!.map((v, idx) => v + seg.values![idx]);
    } else {
      merged.push(seg);
    }
  }

  // Absorb tiny static bridges (e.g., " ", ",", " and ", "00/100 Dollars" inside currency words,
  // or ", FL " inside addresses, or " percent (" inside retainage) when flanked by variable slots
  // and shorter than 4 chars (or known phrase-internal connectors)
  const isInternalBridge = (s: string): boolean => {
    if (s === ' ') return true;
    if (s === ' and ' || s === ' of ') return true;
    if (/^,?\s*FL\s*$/.test(s)) return true;
    if (/^ percent \($/.test(s)) return true;
    if (/^ and 00\/100 $/.test(s)) return true;
    // Number words shared across different dollar amounts (e.g. "Hundred", "Thousand")
    if (/^\s*(Hundred|Thousand|Million|Billion|Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety|One|Two|Three|Four|Five|Six|Seven|Eight|Nine)\s*$/i.test(s)) {
      return true;
    }
    return false;
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < merged.length - 1; i++) {
      const prev = merged[i - 1];
      const curr = merged[i];
      const next = merged[i + 1];
      if (!prev.isStatic && curr.isStatic && !next.isStatic && isInternalBridge(curr.text ?? '')) {
        const combinedValues = prev.values!.map(
          (v, idx) => v + (curr.text ?? '') + next.values![idx],
        );
        merged.splice(i - 1, 3, { isStatic: false, values: combinedValues });
        changed = true;
        break;
      }
    }
  }

  // Merge "Month D" + ", " + "YYYY" into a single date slot (when years differ across docs, e.g. 2027 vs 2026)
  for (let i = 1; i < merged.length - 1; i++) {
    const prev = merged[i - 1];
    const curr = merged[i];
    const next = merged[i + 1];
    if (
      !prev.isStatic &&
      curr.isStatic &&
      curr.text === ', ' &&
      !next.isStatic &&
      prev.values!.every((v) =>
        /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}$/.test(
          v.trim(),
        ),
      ) &&
      next.values!.every((v) => /^\d{4}\.?$/.test(v.trim()))
    ) {
      const combined = prev.values!.map((v, idx) => `${v}, ${next.values![idx]}`);
      merged.splice(i - 1, 3, { isStatic: false, values: combined });
      i--;
    }
  }

  // Merge street (including multi-comma like "Unit B") + ", " + "City, ST ZIP" into a single address slot
  let addrChanged = true;
  while (addrChanged) {
    addrChanged = false;
    for (let i = 1; i < merged.length - 1; i++) {
      const prev = merged[i - 1];
      const curr = merged[i];
      const next = merged[i + 1];
      if (
        !prev.isStatic &&
        curr.isStatic &&
        curr.text === ', ' &&
        !next.isStatic &&
        next.values!.every((v) => /\b[A-Z]{2}\s+\d{5}\.?$/.test(v.trim())) &&
        !prev.values!.some((v) => /\b(Inc\.|LLC|Co\.|Corp\.)/.test(v))
      ) {
        const combined = prev.values!.map((v, idx) => `${v}, ${next.values![idx]}`);
        merged.splice(i - 1, 3, { isStatic: false, values: combined });
        addrChanged = true;
        break;
      }
    }
  }

  // If a paragraph is predominantly variable (>65% varying text across docs and >80 chars,
  // e.g. a free-form Scope Description paragraph), collapse it to a single whole-paragraph slot
  // so no stray commas or "as shown on drawings ... through ..." fragments leak into new contracts.
  const totalLen = strings[0].length;
  const staticLen = merged
    .filter((m) => m.isStatic)
    .reduce((acc, m) => acc + (m.text?.length ?? 0), 0);
  if (totalLen > 80 && merged.filter((m) => !m.isStatic).length >= 3 && staticLen / totalLen < 0.35) {
    return {
      staticSegments: ['', ''],
      slots: [
        {
          values: strings,
          prefixContext: '',
          suffixContext: '',
        },
      ],
    };
  }
  // absorb it into the currency-in-words slot so formatters produce the whole phrase cleanly.
  for (let i = 0; i < merged.length - 1; i++) {
    const curr = merged[i];
    const next = merged[i + 1];
    const mDollars = next.isStatic ? next.text?.match(/^(\s*and 00\/100 Dollars)/) : null;
    if (!curr.isStatic && mDollars) {
      const suffix = mDollars[1];
      curr.values = curr.values!.map((v) => v + suffix);
      next.text = next.text!.slice(suffix.length);
    }
    // Absorb trailing ", YYYY" into a "Month D" date slot when all docs share the same year
    const mYear = next.isStatic ? next.text?.match(/^(,\s*\d{4})\b/) : null;
    if (
      !curr.isStatic &&
      mYear &&
      curr.values!.every((v) =>
        /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}$/.test(
          v.trim(),
        ),
      )
    ) {
      curr.values = curr.values!.map((v) => v + mYear[1]);
      next.text = next.text!.slice(mYear[1].length);
    }
    if (
      !curr.isStatic &&
      next.isStatic &&
      next.text?.startsWith(')') &&
      curr.values!.every((v) => /\bpercent \(\d+(?:\.\d+)?%$/.test(v))
    ) {
      curr.values = curr.values!.map((v) => v + ')');
      next.text = next.text.slice(1);
    } else if (
      !curr.isStatic &&
      next.isStatic &&
      next.text?.startsWith('%)') &&
      curr.values!.every((v) => /\bpercent \(\d+(?:\.\d+)?$/.test(v))
    ) {
      curr.values = curr.values!.map((v) => v + '%)');
      next.text = next.text.slice(2);
    }
  }

  // Trim leading/trailing whitespace from variable slots back into adjacent static segments
  for (let i = 0; i < merged.length; i++) {
    const seg = merged[i];
    if (seg.isStatic || !seg.values) continue;

    // Leading space common to all values
    while (seg.values.every((v) => v.startsWith(' '))) {
      seg.values = seg.values.map((v) => v.slice(1));
      if (i > 0 && merged[i - 1].isStatic) {
        merged[i - 1].text = (merged[i - 1].text ?? '') + ' ';
      } else {
        merged.splice(i, 0, { isStatic: true, text: ' ' });
        i++;
      }
    }
    // Trailing space common to all values
    while (seg.values.every((v) => v.endsWith(' '))) {
      seg.values = seg.values.map((v) => v.slice(0, -1));
      if (i < merged.length - 1 && merged[i + 1].isStatic) {
        merged[i + 1].text = ' ' + (merged[i + 1].text ?? '');
      } else {
        merged.splice(i + 1, 0, { isStatic: true, text: ' ' });
      }
    }
    // Trailing period common to all values (e.g. end of sentence) unless it's "Inc." / "Co." / "LLC"
    if (
      seg.values.every((v) => v.endsWith('.')) &&
      !seg.values.some((v) => /\b(Inc|Co|Ltd|Corp|LLC|Jr|Sr)\.$/.test(v))
    ) {
      seg.values = seg.values.map((v) => v.slice(0, -1));
      if (i < merged.length - 1 && merged[i + 1].isStatic) {
        merged[i + 1].text = '.' + (merged[i + 1].text ?? '');
      } else {
        merged.splice(i + 1, 0, { isStatic: true, text: '.' });
      }
    }
    // Trailing comma common to all values
    if (seg.values.every((v) => v.endsWith(','))) {
      seg.values = seg.values.map((v) => v.slice(0, -1));
      if (i < merged.length - 1 && merged[i + 1].isStatic) {
        merged[i + 1].text = ',' + (merged[i + 1].text ?? '');
      } else {
        merged.splice(i + 1, 0, { isStatic: true, text: ',' });
      }
    }
  }

  // Extract alternating staticSegments and slots so staticSegments.length === slots.length + 1
  const staticSegments: string[] = [];
  const slots: DiffSlot[] = [];

  if (merged.length === 0) {
    return { staticSegments: [''], slots: [] };
  }

  // Ensure we always start with a static segment (possibly empty string)
  if (!merged[0].isStatic) {
    staticSegments.push('');
  }

  for (let i = 0; i < merged.length; i++) {
    const seg = merged[i];
    if (seg.isStatic) {
      staticSegments.push(seg.text ?? '');
    } else {
      const prefixContext = i > 0 && merged[i - 1].isStatic ? (merged[i - 1].text ?? '') : '';
      const suffixContext =
        i < merged.length - 1 && merged[i + 1].isStatic ? (merged[i + 1].text ?? '') : '';
      slots.push({
        values: seg.values!,
        prefixContext,
        suffixContext,
      });
      // If two slots were somehow adjacent or this is the final segment, pad empty static segment
      if (i === merged.length - 1 || !merged[i + 1].isStatic) {
        staticSegments.push('');
      }
    }
  }

  return { staticSegments, slots };
}

interface NormalizedSignature {
  groupKey: string;
  transform: TransformType;
  inferredType: FieldType;
  canonicalValues: string[];
}

function classifySlotValues(values: string[]): NormalizedSignature {
  // 1. Check MM/DD/YYYY dates
  if (values.every((v) => /^\d{2}\/\d{2}\/\d{4}$/.test(v.trim()))) {
    const isos = values.map((v) => parseFlexibleDateToIso(v));
    return {
      groupKey: `date::${isos.join('|')}`,
      transform: 'date_mmddyyyy',
      inferredType: 'date',
      canonicalValues: isos,
    };
  }

  // 2. Check long US dates (e.g. March 9, 2026)
  if (values.every((v) => /^[A-Z][a-z]+\s+\d{1,2},\s*\d{4}$/.test(v.trim()))) {
    const isos = values.map((v) => parseFlexibleDateToIso(v));
    return {
      groupKey: `date::${isos.join('|')}`,
      transform: 'date_long',
      inferredType: 'date',
      canonicalValues: isos,
    };
  }

  // 3. Check numeric USD currency (e.g. $956,200.00)
  if (values.every((v) => /^\$[\d,]+(?:\.\d{2})?$/.test(v.trim()))) {
    const nums = values.map((v) => String(parseUsdNumber(v)));
    return {
      groupKey: `currency::${nums.join('|')}`,
      transform: 'currency_usd',
      inferredType: 'currency',
      canonicalValues: nums,
    };
  }

  // 4. Check USD amount in words (e.g. "... and 00/100 Dollars")
  if (values.every((v) => /and \d{2}\/100 Dollars$/i.test(v.trim()))) {
    return {
      groupKey: `currency_words::${values.join('|')}`,
      transform: 'currency_words',
      inferredType: 'currency',
      canonicalValues: values,
    };
  }

  // 5. Check retainage percent phrase (e.g. "ten percent (10%)")
  if (values.every((v) => /\bpercent\s*\(\d+(?:\.\d+)?%\)$/i.test(v.trim()))) {
    const nums = values.map((v) => String(parsePercentNumber(v)));
    return {
      groupKey: `percent::${nums.join('|')}`,
      transform: 'percent_words_and_num',
      inferredType: 'percent',
      canonicalValues: nums,
    };
  }

  // 6. Check ALL CAPS text (e.g. signature block company name)
  if (values.every((v) => v === v.toUpperCase() && /[A-Z]/.test(v) && v.length > 3)) {
    const lower = values.map((v) => v.toLowerCase());
    return {
      groupKey: `text::${lower.join('|')}`,
      transform: 'uppercase',
      inferredType: 'text',
      canonicalValues: values,
    };
  }

  // 7. Infer address / long_text / text
  let inferredType: FieldType = 'text';
  if (values.every((v) => /,\s*[A-Z]{2}\s+\d{5}/.test(v))) {
    inferredType = 'address';
  } else if (values.some((v) => v.length > 80)) {
    inferredType = 'long_text';
  }

  const lower = values.map((v) => v.toLowerCase());
  return {
    groupKey: `text::${lower.join('|')}`,
    transform: 'identity',
    inferredType,
    canonicalValues: values,
  };
}

export async function analyzeDocuments(
  filePaths: string[],
  displayNames?: string[],
): Promise<TemplateAnalysis> {
  if (filePaths.length < 2) {
    throw new Error('At least 2 contracts are required to discover template fields.');
  }

  const docs: ExtractedDocument[] = [];
  for (let i = 0; i < filePaths.length; i++) {
    docs.push(await extractDocumentWithSuperDoc(filePaths[i], displayNames?.[i]));
  }

  const baseDoc = docs[0];
  const docNames = docs.map((d) => d.fileName);

  // Enforce exact structural alignment across all uploaded documents (never truncate with Math.min)
  const expectedCount = baseDoc.units.length;
  for (let d = 1; d < docs.length; d++) {
    const doc = docs[d];
    if (doc.units.length !== expectedCount) {
      throw new TemplateStructureMismatchError(
        `"${doc.fileName}" does not match the structure of "${baseDoc.fileName}" (${doc.units.length} blocks vs ${expectedCount}). Please upload contracts created from the same Word template.`,
      );
    }
    for (let u = 0; u < expectedCount; u++) {
      const baseKey = getUnitStructureKey(baseDoc.units[u]);
      const docKey = getUnitStructureKey(doc.units[u]);
      if (baseKey !== docKey) {
        throw new TemplateStructureMismatchError(
          `"${doc.fileName}" has a different layout than "${baseDoc.fileName}" at block ${u + 1} (${doc.units[u].region} vs ${baseDoc.units[u].region}). Please upload contracts created from the same Word template.`,
        );
      }
    }
  }

  const unitCount = expectedCount;
  const lockedBlocks: LockedBlock[] = [];
  const rawOccurrences: Array<{
    occurrence: SlotOccurrence;
    sig: NormalizedSignature;
    contextSnippet: string;
  }> = [];

  let occCounter = 0;

  for (let u = 0; u < unitCount; u++) {
    const unitAcrossDocs: ExtractedUnit[] = docs.map((d) => d.units[u]);
    const baseUnit = unitAcrossDocs[0];
    const texts = unitAcrossDocs.map((x) => x.text);

    const diff = diffStrings(texts);

    lockedBlocks.push({
      region: baseUnit.region,
      ordinal: baseUnit.ordinal,
      rowIndex: baseUnit.rowIndex,
      columnIndex: baseUnit.columnIndex,
      partPath: baseUnit.partPath,
      paragraphIndex: baseUnit.paragraphIndex,
      staticSegments: diff.staticSegments,
      fullyLocked: diff.slots.length === 0,
      displayText: baseUnit.text,
    });

    for (const slot of diff.slots) {
      occCounter += 1;
      const sig = classifySlotValues(slot.values);
      const observedByDoc: Record<string, string> = {};
      for (let d = 0; d < docNames.length; d++) {
        observedByDoc[docNames[d]] = slot.values[d];
      }

      rawOccurrences.push({
        occurrence: {
          occurrenceId: `occ_${occCounter}`,
          location: {
            region: baseUnit.region,
            ordinal: baseUnit.ordinal,
            nodeId: baseUnit.nodeId,
            rowIndex: baseUnit.rowIndex,
            columnIndex: baseUnit.columnIndex,
            partPath: baseUnit.partPath,
            paragraphIndex: baseUnit.paragraphIndex,
            prefixContext: slot.prefixContext,
            suffixContext: slot.suffixContext,
          },
          transform: sig.transform,
          observedByDoc,
          baseValue: slot.values[0],
        },
        sig,
        contextSnippet: baseUnit.text.slice(0, 360),
      });
    }
  }

  // Merge currency_words occurrences into their matching currency_usd group
  const currencyUsdGroups = new Map<string, string>();
  for (const item of rawOccurrences) {
    if (item.sig.transform === 'currency_usd') {
      const expectedWords = item.sig.canonicalValues
        .map((n) => numberToUsdWords(Number(n)))
        .join('|');
      currencyUsdGroups.set(expectedWords, item.sig.groupKey);
    }
  }
  for (const item of rawOccurrences) {
    if (item.sig.transform === 'currency_words') {
      const wordsKey = item.sig.canonicalValues.join('|');
      const matchedUsdKey = currencyUsdGroups.get(wordsKey);
      if (matchedUsdKey) {
        item.sig.groupKey = matchedUsdKey;
      }
    }
  }

  // Group occurrences by groupKey into FieldCandidates
  const candidateMap = new Map<
    string,
    {
      inferredType: FieldType;
      observedByDoc: Record<string, string>;
      contextSnippets: Set<string>;
      occurrences: SlotOccurrence[];
    }
  >();

  for (const item of rawOccurrences) {
    const existing = candidateMap.get(item.sig.groupKey);
    if (!existing) {
      const observedByDoc: Record<string, string> = {};
      for (let d = 0; d < docNames.length; d++) {
        observedByDoc[docNames[d]] = item.sig.canonicalValues[d];
      }
      candidateMap.set(item.sig.groupKey, {
        inferredType: item.sig.inferredType,
        observedByDoc,
        contextSnippets: new Set([item.contextSnippet]),
        occurrences: [item.occurrence],
      });
    } else {
      // Prefer non-uppercase display values as canonical observedByDoc
      if (item.sig.transform === 'identity' || item.sig.transform === 'currency_usd') {
        for (let d = 0; d < docNames.length; d++) {
          existing.observedByDoc[docNames[d]] = item.sig.canonicalValues[d];
        }
      }
      if (item.sig.inferredType === 'address' || item.sig.inferredType === 'currency') {
        existing.inferredType = item.sig.inferredType;
      }
      existing.contextSnippets.add(item.contextSnippet);
      existing.occurrences.push(item.occurrence);
    }
  }

  const fieldCandidates: FieldCandidate[] = [];
  let candIdx = 0;
  for (const [, entry] of candidateMap) {
    candIdx += 1;
    fieldCandidates.push({
      candidateId: `field_${candIdx}`,
      observedByDoc: entry.observedByDoc,
      contextSnippets: Array.from(entry.contextSnippets).slice(0, 3),
      inferredType: entry.inferredType,
      occurrences: entry.occurrences,
      totalDocs: docNames.length,
    });
  }

  // Build ProjectPresets (latest contract per project ordered by effective date)
  const projectCandidate = fieldCandidates.find((c) =>
    c.occurrences.some(
      (o) =>
        o.location.region === 'header' &&
        o.location.prefixContext.toLowerCase().includes('project:'),
    ),
  );
  const effDateCandidate = fieldCandidates.find(
    (c) =>
      c.inferredType === 'date' &&
      c.occurrences.some((o) => o.transform === 'date_mmddyyyy'),
  );

  const presetsByProject = new Map<string, ProjectPreset>();
  if (projectCandidate) {
    for (const docName of docNames) {
      const projectName = projectCandidate.observedByDoc[docName];
      if (!projectName) continue;
      const effDate = effDateCandidate?.observedByDoc[docName] ?? null;
      const valuesByCandidateId: Record<string, string> = {};
      for (const c of fieldCandidates) {
        valuesByCandidateId[c.candidateId] = c.observedByDoc[docName];
      }

      const existing = presetsByProject.get(projectName);
      if (
        !existing ||
        (effDate && (!existing.effectiveDateIso || effDate > existing.effectiveDateIso))
      ) {
        presetsByProject.set(projectName, {
          sourceDoc: docName,
          projectName,
          effectiveDateIso: effDate,
          valuesByCandidateId,
        });
      }
    }
  }

  const hasHeader = lockedBlocks.some((b) => b.region === 'header');
  const hasFooter = lockedBlocks.some((b) => b.region === 'footer');

  return {
    templateId: `tpl_${crypto.randomBytes(6).toString('hex')}`,
    baseDocName: baseDoc.fileName,
    documents: docNames,
    lockedBlocks,
    fieldCandidates,
    projectPresets: Array.from(presetsByProject.values()),
    summary: {
      totalBlocks: lockedBlocks.length,
      fullyLockedBlocks: lockedBlocks.filter((b) => b.fullyLocked).length,
      variableCandidates: fieldCandidates.length,
      totalOccurrences: rawOccurrences.length,
      includesHeadersAndFooters: hasHeader && hasFooter,
    },
  };
}
