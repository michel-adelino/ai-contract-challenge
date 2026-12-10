import type {
  ConfirmedField,
  Deviation,
  IntegrityCheck,
  IntegrityMismatch,
  PreviewBlock,
  RetainageReference,
  TemplateAnalysis,
  UpdatedLocation,
  ValidationWarning,
} from '@contract/shared';
import {
  applyTransform,
  formatCurrencyUsd,
  formatDateLong,
  parseFlexibleDateToIso,
  parsePercentNumber,
} from '@contract/shared';
import {
  applyEditsWithSuperDoc,
  extractDocumentWithSuperDoc,
  type ExtractedUnit,
  type TextEdit,
} from './superdoc-service.js';
import { getUnitStructureKey } from '../diff/diff-engine.js';

export class MissingRequiredFieldsError extends Error {
  readonly code = 'MISSING_REQUIRED_FIELDS';
  readonly missingCodes: string[];
  readonly missingLabels: string[];

  constructor(missing: Array<{ code: string; label: string }>) {
    const labels = missing.map((m) => m.label);
    super(`Missing required contract values: ${labels.join(', ')}.`);
    this.name = 'MissingRequiredFieldsError';
    this.missingCodes = missing.map((m) => m.code);
    this.missingLabels = labels;
  }
}

export interface GenerateContractParams {
  analysis: TemplateAnalysis;
  baseDocPath: string;
  confirmedFields: ConfirmedField[];
  values: Record<string, string | number>;
  acknowledgedDeviations?: string[];
  outPath: string;
}

export interface GenerateContractResult {
  outPath: string;
  integrityCheck: IntegrityCheck;
  comparedAgainstDoc: string | null;
  deviations: Deviation[];
  retainageReferences: RetainageReference[];
  validationWarnings: ValidationWarning[];
  updatedLocations: UpdatedLocation[];
  preview: {
    headers: string[];
    body: PreviewBlock[];
    footers: string[];
  };
}

/**
 * Deterministic heuristic mapping for tests / offline defaults.
 * In the app UI, every label is always confirmed by the user.
 */
export function autoMapSampleConfirmedFields(
  analysis: TemplateAnalysis,
): ConfirmedField[] {
  return analysis.fieldCandidates.map((cand) => {
    const firstCtx = cand.contextSnippets.join(' ').toLowerCase();
    const firstOcc = cand.occurrences[0];
    const loc = firstOcc.location;

    const make = (
      code: string,
      label: string,
      type: ConfirmedField['type'],
      isCustom = false,
      group: ConfirmedField['group'] = 'other',
    ): ConfirmedField => ({
      candidateId: cand.candidateId,
      code,
      label,
      type,
      isCustom,
      required: true,
      standardDefault: null,
      group,
    });

    if (cand.occurrences.some((o) => o.transform === 'percent_words_and_num')) {
      return make('retainage_percent', 'Retainage (%)', 'percent', true, 'commercial');
    }
    if (cand.occurrences.some((o) => o.transform === 'currency_usd')) {
      return make('scope_amount', 'Contract Amount', 'currency', false, 'commercial');
    }
    if (cand.occurrences.some((o) => o.transform === 'date_mmddyyyy')) {
      return make('effective_date', 'Effective Date', 'date', true, 'dates');
    }
    if (cand.inferredType === 'date') {
      if (loc.prefixContext.toLowerCase().includes('commence')) {
        return make('project_estimated_start_date', 'Start Date', 'date', false, 'dates');
      }
      return make('project_estimated_end_date', 'Completion Date', 'date', false, 'dates');
    }
    if (cand.occurrences.some((o) => o.location.region === 'footer')) {
      return make('selling_company_name', 'Subcontractor Name', 'text', false, 'subcontractor');
    }
    if (cand.occurrences.some((o) => o.location.region === 'header')) {
      if (firstCtx.includes('subcontract no.')) {
        return make('scope_contract_number', 'Subcontract Number', 'text', false, 'project');
      }
      return make('project_name', 'Project Name', 'text', false, 'project');
    }
    if (loc.region === 'body' && loc.ordinal === 2) {
      return make('scope_name', 'Scope Name', 'text', false, 'scope');
    }
    if (loc.region === 'body' && loc.ordinal === 8) {
      return make('scope_description', 'Scope Description', 'long_text', false, 'scope');
    }
    if (cand.inferredType === 'address') {
      if (firstCtx.includes('located at')) {
        return make('project_location_address', 'Project Address', 'address', false, 'project');
      }
      return make(
        'selling_company_issuing_office_address',
        'Subcontractor Address',
        'address',
        false,
        'subcontractor',
      );
    }
    if (firstCtx.includes('owned by')) {
      return make('project_owner_name', 'Project Owner', 'text', false, 'project');
    }
    if (loc.region === 'table' && loc.ordinal === 1 && loc.rowIndex === 1) {
      return make('project_number', 'Project Number', 'text', false, 'project');
    }
    if (loc.region === 'table' && loc.ordinal === 1 && loc.rowIndex === 5) {
      return make(
        'selling_company_license_number',
        'Subcontractor License Number',
        'text',
        false,
        'subcontractor',
      );
    }
    if (firstCtx.includes('title:')) {
      return make(
        'selling_company_default_signer_title',
        'Subcontractor Signer Title',
        'text',
        false,
        'subcontractor',
      );
    }
    if (firstCtx.includes('name:') || firstCtx.includes('notices to subcontractor')) {
      return make(
        'selling_company_default_signer_name',
        'Subcontractor Signer Name',
        'text',
        false,
        'subcontractor',
      );
    }

    return make(cand.candidateId, cand.candidateId, cand.inferredType, true, 'other');
  });
}

function occurrenceSortOrder(occurrenceId: string): number {
  const match = occurrenceId.match(/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

export function verifyExtractedDocumentIntegrity(
  analysis: TemplateAnalysis,
  generatedUnits: ExtractedUnit[],
  confirmedFields: ConfirmedField[],
  values: Record<string, string | number>,
): IntegrityCheck {
  const mismatches: IntegrityMismatch[] = [];
  const fieldByCandidateId = new Map(
    confirmedFields.map((f) => [f.candidateId, f]),
  );

  // Build ordered list of formatted slot values per structural block key
  const slotsByBlockKey = new Map<string, Array<{ order: number; formatted: string }>>();
  for (const cand of analysis.fieldCandidates) {
    const field = fieldByCandidateId.get(cand.candidateId);
    if (!field) continue;
    const rawVal = values[field.code];
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
      continue;
    }
    for (const occ of cand.occurrences) {
      const key = getUnitStructureKey(occ.location);
      const arr = slotsByBlockKey.get(key) ?? [];
      arr.push({
        order: occurrenceSortOrder(occ.occurrenceId),
        formatted: applyTransform(rawVal, occ.transform),
      });
      slotsByBlockKey.set(key, arr);
    }
  }
  for (const arr of slotsByBlockKey.values()) {
    arr.sort((a, b) => a.order - b.order);
  }

  // Exact block count check
  if (generatedUnits.length !== analysis.lockedBlocks.length) {
    mismatches.push({
      region: 'body',
      ordinal: 1,
      expected: `${analysis.lockedBlocks.length} document blocks`,
      actual: `${generatedUnits.length} document blocks`,
    });
  }

  // Pair blocks strictly by structural key (region, ordinal, rowIndex, columnIndex, partPath, paragraphIndex)
  const generatedByKey = new Map<string, ExtractedUnit>();
  for (const unit of generatedUnits) {
    const key = getUnitStructureKey(unit);
    if (generatedByKey.has(key)) {
      mismatches.push({
        region: unit.region,
        ordinal: unit.ordinal,
        expected: `Unique block key ${key}`,
        actual: `Duplicate block key ${key}`,
      });
    } else {
      generatedByKey.set(key, unit);
    }
  }

  const expectedKeys = new Set<string>();
  for (const locked of analysis.lockedBlocks) {
    const key = getUnitStructureKey(locked);
    expectedKeys.add(key);

    let expectedText: string;
    if (locked.fullyLocked) {
      expectedText = locked.displayText;
    } else {
      const blockSlots = slotsByBlockKey.get(key) ?? [];
      if (locked.staticSegments.length !== blockSlots.length + 1) {
        mismatches.push({
          region: locked.region,
          ordinal: locked.ordinal,
          expected: `${locked.staticSegments.length - 1} slot value(s) for block ${key}`,
          actual: `${blockSlots.length} slot value(s) found`,
        });
        continue;
      }
      expectedText = '';
      for (let i = 0; i < locked.staticSegments.length; i++) {
        expectedText += locked.staticSegments[i];
        if (i < blockSlots.length) {
          expectedText += blockSlots[i].formatted;
        }
      }
    }

    const actualUnit = generatedByKey.get(key);
    if (!actualUnit) {
      mismatches.push({
        region: locked.region,
        ordinal: locked.ordinal,
        expected: expectedText,
        actual: `<missing block ${key}>`,
      });
      continue;
    }

    if (actualUnit.text !== expectedText) {
      mismatches.push({
        region: locked.region,
        ordinal: locked.ordinal,
        expected: expectedText,
        actual: actualUnit.text,
      });
    }
  }

  // Flag any unexpected extra blocks present in generated document
  for (const [key, unit] of generatedByKey) {
    if (!expectedKeys.has(key)) {
      mismatches.push({
        region: unit.region,
        ordinal: unit.ordinal,
        expected: '<no block>',
        actual: unit.text,
      });
    }
  }

  return {
    passed: mismatches.length === 0,
    checkedBlocks: analysis.lockedBlocks.length,
    mismatches,
  };
}

export async function verifyLockedTextIntegrity(
  analysis: TemplateAnalysis,
  generatedDocPath: string,
  confirmedFields: ConfirmedField[],
  values: Record<string, string | number>,
): Promise<IntegrityCheck> {
  const generated = await extractDocumentWithSuperDoc(generatedDocPath);
  return verifyExtractedDocumentIntegrity(
    analysis,
    generated.units,
    confirmedFields,
    values,
  );
}

export async function generateContract(
  params: GenerateContractParams,
): Promise<GenerateContractResult> {
  const {
    analysis,
    baseDocPath,
    confirmedFields,
    values,
    acknowledgedDeviations = [],
    outPath,
  } = params;

  const baseExtracted = await extractDocumentWithSuperDoc(baseDocPath);
  const headerRefByPath = new Map(
    baseExtracted.headerRefIds.map((h) => [h.partPath, h.refId]),
  );
  const footerRefByPath = new Map(
    baseExtracted.footerRefIds.map((f) => [f.partPath, f.refId]),
  );

  const fieldByCandidateId = new Map(
    confirmedFields.map((f) => [f.candidateId, f]),
  );

  // Enforce all required fields up front — never silently skip and leave stale base-doc values
  const missingFields: Array<{ code: string; label: string }> = [];
  for (const field of confirmedFields) {
    if (field.required === false) continue;
    const rawVal = values[field.code];
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
      missingFields.push({ code: field.code, label: field.label });
    }
  }
  if (missingFields.length > 0) {
    throw new MissingRequiredFieldsError(missingFields);
  }

  const edits: TextEdit[] = [];
  const updatedLocations: UpdatedLocation[] = [];

  for (const cand of analysis.fieldCandidates) {
    const field = fieldByCandidateId.get(cand.candidateId);
    if (!field) {
      throw new MissingRequiredFieldsError([
        { code: cand.candidateId, label: cand.candidateId },
      ]);
    }
    const rawVal = values[field.code];
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
      throw new MissingRequiredFieldsError([{ code: field.code, label: field.label }]);
    }

    for (const occ of cand.occurrences) {
      const formatted = applyTransform(rawVal, occ.transform);
      const refId =
        occ.location.region === 'header'
          ? headerRefByPath.get(occ.location.partPath ?? '')
          : occ.location.region === 'footer'
            ? footerRefByPath.get(occ.location.partPath ?? '')
            : undefined;

      edits.push({
        region: occ.location.region,
        nodeId: occ.location.nodeId!,
        refId,
        find: occ.baseValue,
        replace: formatted,
        prefixContext: occ.location.prefixContext,
        suffixContext: occ.location.suffixContext,
      });

      updatedLocations.push({
        code: field.code,
        label: field.label,
        region: occ.location.region,
        ordinal: occ.location.ordinal,
        transform: occ.transform,
        previousValue: occ.baseValue,
        newValue: formatted,
      });
    }
  }

  await applyEditsWithSuperDoc(baseDocPath, outPath, edits);

  const integrityCheck = await verifyLockedTextIntegrity(
    analysis,
    outPath,
    confirmedFields,
    values,
  );

  // Compare against the LAST contract on the same project (no majority baseline!)
  const projectNameVal = String(values['project_name'] ?? '').trim();
  const matchingPreset = analysis.projectPresets.find(
    (p) => p.projectName.toLowerCase() === projectNameVal.toLowerCase(),
  );
  const comparedAgainstDoc = matchingPreset?.sourceDoc ?? null;

  const deviations: Deviation[] = [];
  if (matchingPreset) {
    const normalizeForCompare = (fieldType: ConfirmedField['type'], raw: string | number) => {
      const text = String(raw).trim();
      try {
        if (fieldType === 'percent') {
          const n = String(parsePercentNumber(text));
          return { key: n, display: `${n}%` };
        }
        if (fieldType === 'currency') {
          const formatted = formatCurrencyUsd(text);
          return { key: formatted, display: formatted };
        }
        if (fieldType === 'date') {
          const iso = parseFlexibleDateToIso(text);
          return { key: iso, display: formatDateLong(iso) };
        }
      } catch {
        // Fall back to trimmed string comparison
      }
      return { key: text, display: text };
    };

    for (const field of confirmedFields) {
      const prevVal = matchingPreset.valuesByCandidateId[field.candidateId];
      const rawActual = values[field.code];
      if (prevVal === undefined || rawActual === undefined) continue;

      const prev = normalizeForCompare(field.type, prevVal);
      const actual = normalizeForCompare(field.type, rawActual);

      if (prev.key !== actual.key) {
        const isRetainage =
          field.type === 'percent' || field.code === 'retainage_percent';
        deviations.push({
          code: field.code,
          label: field.label,
          standardValue: prev.display,
          actualValue: actual.display,
          message: `${field.label} is ${actual.display} vs ${prev.display} on the last ${matchingPreset.projectName} contract (${matchingPreset.sourceDoc}).`,
          highlighted: isRetainage,
          acknowledged: acknowledgedDeviations.includes(field.code),
        });
      }
    }

    // Highlighted items (retainage) appear first in the review list
    deviations.sort((a, b) => Number(Boolean(b.highlighted)) - Number(Boolean(a.highlighted)));
  }

  // Retainage references across all uploaded docs (reference only, never a default)
  const retainageField = confirmedFields.find((f) => f.type === 'percent');
  const retainageCand = retainageField
    ? analysis.fieldCandidates.find((c) => c.candidateId === retainageField.candidateId)
    : undefined;
  const projectField = confirmedFields.find((f) => f.code === 'project_name');
  const projectCand = projectField
    ? analysis.fieldCandidates.find((c) => c.candidateId === projectField.candidateId)
    : undefined;

  const retainageReferences: RetainageReference[] = [];
  if (retainageCand) {
    for (const docName of analysis.documents) {
      const val = retainageCand.observedByDoc[docName];
      const docProject = projectCand?.observedByDoc[docName] ?? 'Unknown Project';
      if (val !== undefined) {
        retainageReferences.push({
          sourceDoc: docName,
          projectName: docProject,
          value: val,
          sameProject:
            projectNameVal.length > 0 &&
            docProject.toLowerCase() === projectNameVal.toLowerCase(),
        });
      }
    }
  }

  // Validation warnings: start date before effective date
  const validationWarnings: ValidationWarning[] = [];
  const rawEff = values['effective_date'];
  const rawStart = values['project_estimated_start_date'];
  if (rawEff && rawStart) {
    try {
      const effIso = parseFlexibleDateToIso(String(rawEff));
      const startIso = parseFlexibleDateToIso(String(rawStart));
      if (startIso < effIso) {
        validationWarnings.push({
          code: 'START_BEFORE_EFFECTIVE_DATE',
          message: `Start date (${startIso}) is before the effective date (${effIso}).`,
          severity: 'warning',
        });
      }
    } catch {
      // Ignore unparseable dates here; schema validation catches them
    }
  }

  // Build structured preview from generated .docx
  const generated = await extractDocumentWithSuperDoc(outPath);
  const headers = generated.units
    .filter((u) => u.region === 'header')
    .map((u) => u.text);
  const footers = generated.units
    .filter((u) => u.region === 'footer')
    .map((u) => u.text);

  const body: PreviewBlock[] = [];
  const tablesByOrdinal = new Map<number, Map<number, Map<number, string[]>>>();
  for (const u of generated.units) {
    if (u.region === 'body') {
      body.push({ region: 'body', ordinal: u.ordinal, text: u.text });
    } else if (u.region === 'table') {
      if (!tablesByOrdinal.has(u.ordinal)) {
        tablesByOrdinal.set(u.ordinal, new Map());
        body.push({
          region: 'table',
          ordinal: u.ordinal,
          text: '',
          isTable: true,
          rows: [],
        });
      }
      const rowMap = tablesByOrdinal.get(u.ordinal)!;
      const r = u.rowIndex ?? 0;
      const c = u.columnIndex ?? 0;
      if (!rowMap.has(r)) rowMap.set(r, new Map());
      const colMap = rowMap.get(r)!;
      const cellLines = colMap.get(c) ?? [];
      cellLines.push(u.text);
      colMap.set(c, cellLines);
    }
  }

  for (const blk of body) {
    if (blk.isTable) {
      const rowMap = tablesByOrdinal.get(blk.ordinal)!;
      const sortedRows = Array.from(rowMap.keys()).sort((a, b) => a - b);
      blk.rows = sortedRows.map((r) => {
        const colMap = rowMap.get(r)!;
        const sortedCols = Array.from(colMap.keys()).sort((a, b) => a - b);
        return sortedCols.map((c) => (colMap.get(c) ?? []).join('\n'));
      });
    }
  }

  return {
    outPath,
    integrityCheck,
    comparedAgainstDoc,
    deviations,
    retainageReferences,
    validationWarnings,
    updatedLocations,
    preview: { headers, body, footers },
  };
}
