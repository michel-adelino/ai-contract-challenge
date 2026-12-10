import { describe, it, expect, afterAll } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { analyzeDocuments } from '../../diff/diff-engine.js';
import {
  generateContract,
  autoMapSampleConfirmedFields,
  MissingRequiredFieldsError,
  verifyExtractedDocumentIntegrity,
} from '../contract-generator.js';
import { buildRequiredValuesSchema } from '@contract/shared';
import {
  extractDocumentWithSuperDoc,
  disposeSuperDocClient,
} from '../superdoc-service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const SAMPLE_PATHS = [
  path.join(DOCS_DIR, 'subcontract-gulfstream-mechanical.docx'),
  path.join(DOCS_DIR, 'subcontract-palmetto-drywall.docx'),
  path.join(DOCS_DIR, 'subcontract-summit-ridge-electric.docx'),
];

describe('Milestone 2: Deterministic .docx generator, legal integrity verifier & deviations', () => {
  let tempDir: string;

  afterAll(async () => {
    await disposeSuperDocClient();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('generates Bayside Concrete .docx with 100% locked legal text integrity, updated headers/footers, and zero leftover sample strings', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'contract-gen-'));
    const analysis = await analyzeDocuments(SAMPLE_PATHS);
    const confirmedFields = autoMapSampleConfirmedFields(analysis);

    const outPath = path.join(tempDir, 'subcontract-bayside-concrete.docx');
    const result = await generateContract({
      analysis,
      baseDocPath: SAMPLE_PATHS[0],
      confirmedFields,
      values: {
        scope_name: 'Concrete',
        effective_date: '2026-07-06',
        selling_company_name: 'Bayside Concrete Co.',
        selling_company_issuing_office_address: '5100 Gandy Blvd, Tampa, FL 33611',
        project_name: 'Lakewood Elementary School Addition',
        project_number: 'NB-2026-047',
        project_location_address: '8800 Lakewood Ranch Road, Sarasota, FL 34240',
        project_owner_name: 'Coastal County School Board',
        scope_contract_number: 'NB-2026-047-SC-006',
        selling_company_license_number: 'CGC1533310',
        scope_description: 'Concrete foundations and slab on grade',
        scope_amount: 638000,
        project_estimated_start_date: '2026-07-13',
        project_estimated_end_date: '2026-11-20',
        retainage_percent: 5,
        selling_company_default_signer_name: 'Luis Ferreira',
        selling_company_default_signer_title: 'Owner',
      },
      outPath,
    });

    // 1. Legal integrity MUST pass with 0 mismatches
    expect(result.integrityCheck.mismatches).toEqual([]);
    expect(result.integrityCheck.passed).toBe(true);

    // 2. Compared against last contract on same project (Palmetto Drywall)
    expect(result.comparedAgainstDoc).toBe('subcontract-palmetto-drywall.docx');

    // 2b. Review lists every value that differs from Palmetto Drywall (subcontractor, amount, dates, etc.)
    const diffCodes = result.deviations.map((d) => d.code);
    expect(diffCodes).toContain('selling_company_name');
    expect(diffCodes).toContain('scope_amount');
    expect(diffCodes).toContain('effective_date');
    expect(diffCodes).toContain('project_estimated_start_date');
    expect(diffCodes).toContain('project_estimated_end_date');
    // Identical project-level values (project_number, retainage 5%) should not be listed as differing
    expect(diffCodes).not.toContain('project_number');
    expect(diffCodes).not.toContain('retainage_percent');

    // 3. Retainage references show this project (5%) and other projects (10%)
    expect(result.retainageReferences.some((r) => r.sameProject && r.value === '5')).toBe(true);
    expect(result.retainageReferences.some((r) => !r.sameProject && r.value === '10')).toBe(true);

    // 4. No date warning since start (July 13) >= effective (July 6)
    expect(result.validationWarnings).toHaveLength(0);

    // 5. Re-read generated .docx and verify all regions
    const extracted = await extractDocumentWithSuperDoc(outPath);
    const allText = extracted.units.map((u) => u.text).join('\n');

    expect(allText).toContain('Bayside Concrete Co.');
    expect(allText).toContain('BAYSIDE CONCRETE CO.');
    expect(allText).toContain('Six Hundred Thirty-Eight Thousand and 00/100 Dollars');
    expect(allText).toContain('$638,000.00');
    expect(allText).toContain('July 6, 2026');
    expect(allText).toContain('07/06/2026');
    expect(allText).toContain('July 13, 2026');
    expect(allText).toContain('November 20, 2026');
    expect(allText).toContain('five percent (5%)');
    expect(allText).toContain('Luis Ferreira');
    expect(allText).toContain('CGC1533310');
    expect(allText).toContain('NB-2026-047-SC-006');

    // Verify header and footer specifically
    const headerText = extracted.units
      .filter((u) => u.region === 'header')
      .map((u) => u.text)
      .join(' ');
    const footerText = extracted.units
      .filter((u) => u.region === 'footer')
      .map((u) => u.text)
      .join(' ');

    expect(headerText).toContain('NB-2026-047-SC-006');
    expect(headerText).toContain('Lakewood Elementary School Addition');
    expect(footerText).toContain('Bayside Concrete Co.');

    // Zero leftover strings from base doc (Gulfstream)
    expect(allText).not.toContain('Gulfstream');
    expect(allText).not.toContain('GULFSTREAM');
    expect(allText).not.toContain('NB-2026-031-SC-022');
    expect(allText).not.toContain('Oyelaran');
  });

  it('emits a validation warning when start date is before effective date', async () => {
    const analysis = await analyzeDocuments(SAMPLE_PATHS);
    const confirmedFields = autoMapSampleConfirmedFields(analysis);
    const outPath = path.join(tempDir, 'subcontract-date-warn.docx');

    const result = await generateContract({
      analysis,
      baseDocPath: SAMPLE_PATHS[0],
      confirmedFields,
      values: {
        scope_name: 'Concrete',
        effective_date: '2026-07-20',
        selling_company_name: 'Bayside Concrete Co.',
        selling_company_issuing_office_address: '5100 Gandy Blvd, Tampa, FL 33611',
        project_name: 'Lakewood Elementary School Addition',
        project_number: 'NB-2026-047',
        project_location_address: '8800 Lakewood Ranch Road, Sarasota, FL 34240',
        project_owner_name: 'Coastal County School Board',
        scope_contract_number: 'NB-2026-047-SC-006',
        selling_company_license_number: 'CGC1533310',
        scope_description: 'Concrete foundations and slab on grade',
        scope_amount: 638000,
        project_estimated_start_date: '2026-07-13',
        project_estimated_end_date: '2026-11-20',
        retainage_percent: 10,
        selling_company_default_signer_name: 'Luis Ferreira',
        selling_company_default_signer_title: 'Owner',
      },
      outPath,
    });

    expect(
      result.validationWarnings.some((w) => w.code === 'START_BEFORE_EFFECTIVE_DATE'),
    ).toBe(true);
    // Comparing against Palmetto Drywall (5% retainage on Lakewood), 10% should surface as a highlighted deviation first
    const retainageDiff = result.deviations.find((d) => d.code === 'retainage_percent');
    expect(retainageDiff).toBeDefined();
    expect(retainageDiff?.highlighted).toBe(true);
    expect(result.deviations[0].code).toBe('retainage_percent');
  });

  it('blocks generation when retainage (or any required field) is blank in Zod schema and generateContract()', async () => {
    const analysis = await analyzeDocuments(SAMPLE_PATHS);
    const confirmedFields = autoMapSampleConfirmedFields(analysis);
    const outPath = path.join(tempDir, 'subcontract-blank-retainage.docx');

    const incompleteValues: Record<string, string | number> = {
      scope_name: 'Concrete',
      effective_date: '2026-07-06',
      selling_company_name: 'Bayside Concrete Co.',
      selling_company_issuing_office_address: '5100 Gandy Blvd, Tampa, FL 33611',
      project_name: 'Lakewood Elementary School Addition',
      project_number: 'NB-2026-047',
      project_location_address: '8800 Lakewood Ranch Road, Sarasota, FL 34240',
      project_owner_name: 'Coastal County School Board',
      scope_contract_number: 'NB-2026-047-SC-006',
      selling_company_license_number: 'CGC1533310',
      scope_description: 'Concrete foundations and slab on grade',
      scope_amount: 638000,
      project_estimated_start_date: '2026-07-13',
      project_estimated_end_date: '2026-11-20',
      retainage_percent: '',
      selling_company_default_signer_name: 'Luis Ferreira',
      selling_company_default_signer_title: 'Owner',
    };

    const zodResult = buildRequiredValuesSchema(confirmedFields).safeParse(incompleteValues);
    expect(zodResult.success).toBe(false);

    await expect(
      generateContract({
        analysis,
        baseDocPath: SAMPLE_PATHS[0],
        confirmedFields,
        values: incompleteValues,
        outPath,
      }),
    ).rejects.toThrow(MissingRequiredFieldsError);
  });

  it('verifyExtractedDocumentIntegrity catches extra text in mixed blocks, block count mismatches, and missing/reordered region-ordinal blocks', () => {
    const miniAnalysis: any = {
      templateId: 'tpl_v',
      baseDocName: 'a.docx',
      documents: ['a.docx', 'b.docx'],
      lockedBlocks: [
        {
          region: 'body',
          ordinal: 1,
          staticSegments: ['Progress payments less retainage of ', ' of each invoice.'],
          fullyLocked: false,
          displayText: 'Progress payments less retainage of ten percent (10%) of each invoice.',
        },
        {
          region: 'body',
          ordinal: 2,
          staticSegments: ['8.1 Governed by Florida law.'],
          fullyLocked: true,
          displayText: '8.1 Governed by Florida law.',
        },
      ],
      fieldCandidates: [
        {
          candidateId: 'field_1',
          observedByDoc: { 'a.docx': '10', 'b.docx': '5' },
          contextSnippets: [],
          inferredType: 'percent',
          totalDocs: 2,
          occurrences: [
            {
              occurrenceId: 'occ_1',
              location: {
                region: 'body',
                ordinal: 1,
                prefixContext: 'Progress payments less retainage of ',
                suffixContext: ' of each invoice.',
              },
              transform: 'percent_words_and_num',
              observedByDoc: { 'a.docx': 'ten percent (10%)', 'b.docx': 'five percent (5%)' },
              baseValue: 'ten percent (10%)',
            },
          ],
        },
      ],
      projectPresets: [],
      summary: {
        totalBlocks: 2,
        fullyLockedBlocks: 1,
        variableCandidates: 1,
        totalOccurrences: 1,
        includesHeadersAndFooters: false,
      },
    };
    const confirmedFields: any[] = [
      {
        candidateId: 'field_1',
        code: 'retainage_percent',
        label: 'Retainage (%)',
        type: 'percent',
        isCustom: true,
        required: true,
        standardDefault: null,
      },
    ];
    const values = { retainage_percent: 5 };

    // 1. Exact rebuilt text passes (even if generated units array order differs, paired by region+ordinal)
    const exactPass = verifyExtractedDocumentIntegrity(
      miniAnalysis,
      [
        { region: 'body', ordinal: 2, nodeId: 'n2', text: '8.1 Governed by Florida law.' },
        {
          region: 'body',
          ordinal: 1,
          nodeId: 'n1',
          text: 'Progress payments less retainage of five percent (5%) of each invoice.',
        },
      ],
      confirmedFields,
      values,
    );
    expect(exactPass.passed).toBe(true);
    expect(exactPass.mismatches).toEqual([]);

    // 2. Extra injected wording inside a mixed block MUST fail (old substring check missed this!)
    const injectedInMixed = verifyExtractedDocumentIntegrity(
      miniAnalysis,
      [
        {
          region: 'body',
          ordinal: 1,
          nodeId: 'n1',
          text: 'UNAPPROVED PREFIX Progress payments less retainage of five percent (5%) EXTRA of each invoice.',
        },
        { region: 'body', ordinal: 2, nodeId: 'n2', text: '8.1 Governed by Florida law.' },
      ],
      confirmedFields,
      values,
    );
    expect(injectedInMixed.passed).toBe(false);
    expect(injectedInMixed.mismatches.length).toBeGreaterThan(0);

    // 3. Block count mismatch (extra trailing paragraph) MUST fail
    const extraBlock = verifyExtractedDocumentIntegrity(
      miniAnalysis,
      [
        {
          region: 'body',
          ordinal: 1,
          nodeId: 'n1',
          text: 'Progress payments less retainage of five percent (5%) of each invoice.',
        },
        { region: 'body', ordinal: 2, nodeId: 'n2', text: '8.1 Governed by Florida law.' },
        { region: 'body', ordinal: 3, nodeId: 'n3', text: '9.1 Surprise extra clause.' },
      ],
      confirmedFields,
      values,
    );
    expect(extraBlock.passed).toBe(false);

    // 4. Region/ordinal mismatch (same text in wrong ordinal) MUST fail
    const wrongOrdinal = verifyExtractedDocumentIntegrity(
      miniAnalysis,
      [
        {
          region: 'body',
          ordinal: 1,
          nodeId: 'n1',
          text: 'Progress payments less retainage of five percent (5%) of each invoice.',
        },
        { region: 'footer', ordinal: 1, nodeId: 'n2', text: '8.1 Governed by Florida law.' },
      ],
      confirmedFields,
      values,
    );
    expect(wrongOrdinal.passed).toBe(false);
  });
});
