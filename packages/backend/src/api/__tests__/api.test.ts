import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../../app.js';
import {
  extractDealValues,
  labelFieldCandidates,
  type GeminiJsonCaller,
} from '../../ai/gemini-service.js';
import { disposeSuperDocClient } from '../../docx/superdoc-service.js';
import type { ConfirmedField, FieldCandidate, CatalogField } from '@contract/shared';

describe('Milestone 3: Gemini adapters & REST API', () => {
  afterAll(async () => {
    await disposeSuperDocClient();
  });

  describe('Gemini adapters (mocked + no-key fallback)', () => {
    const sampleCatalog: CatalogField[] = [
      {
        code: 'selling_company_name',
        label: 'Subcontractor Name',
        type: 'text',
        description: 'Legal name of the subcontractor',
      },
    ];

    const sampleCandidates: FieldCandidate[] = [
      {
        candidateId: 'field_1',
        observedByDoc: {
          'a.docx': 'Gulfstream Mechanical Services, Inc.',
          'b.docx': 'Palmetto Drywall & Framing Co.',
        },
        contextSnippets: ['by and between Northgate Builders, Inc. and Palmetto Drywall & Framing Co.'],
        inferredType: 'text',
        occurrences: [],
        totalDocs: 2,
      },
      {
        candidateId: 'field_2',
        observedByDoc: { 'a.docx': '10', 'b.docx': '5' },
        contextSnippets: ['Progress payments shall be made less retainage of five percent (5%)'],
        inferredType: 'percent',
        occurrences: [],
        totalDocs: 2,
      },
    ];

    it('falls back gracefully when GEMINI_API_KEY is not set', async () => {
      const labelRes = await labelFieldCandidates({
        candidates: sampleCandidates,
        catalog: sampleCatalog,
        apiKey: '',
      });
      expect(labelRes.aiEnabled).toBe(false);
      expect(labelRes.suggestions).toEqual([]);

      const extractRes = await extractDealValues({
        sourceText: 'Bayside Concrete Co. $638,000',
        fields: [],
        projectPresets: [],
        apiKey: '',
      });
      expect(extractRes.aiEnabled).toBe(false);
      expect(extractRes.extracted).toEqual([]);
    });

    it('validates Gemini labelling output with Zod and supports custom fields', async () => {
      const mockCaller: GeminiJsonCaller = async () => ({
        suggestions: [
          {
            candidateId: 'field_1',
            code: 'selling_company_name',
            label: 'Subcontractor Name',
            type: 'text',
            isCustom: false,
            confidence: 0.98,
            reason: 'Matches subcontractor legal name in preamble',
          },
          {
            candidateId: 'field_2',
            code: 'retainage_percent',
            label: 'Retainage (%)',
            type: 'percent',
            isCustom: true,
            confidence: 0.95,
            reason: 'Retainage percentage is not in catalog.json',
          },
        ],
      });

      const res = await labelFieldCandidates({
        candidates: sampleCandidates,
        catalog: sampleCatalog,
        apiKey: 'test-key',
        caller: mockCaller,
      });

      expect(res.aiEnabled).toBe(true);
      expect(res.suggestions).toHaveLength(2);
      expect(res.suggestions[1].isCustom).toBe(true);
      expect(res.suggestions[1].code).toBe('retainage_percent');
    });

    it('verifies verbatim quotes in deal extraction and flags ungrounded quotes', async () => {
      const sourceText =
        'Bayside Concrete Co. for the Lakewood Elementary School Addition project. Contract sum: $638,000.';
      const fields: ConfirmedField[] = [
        {
          candidateId: 'f1',
          code: 'selling_company_name',
          label: 'Subcontractor Name',
          type: 'text',
          isCustom: false,
          required: true,
          standardDefault: null,
        },
        {
          candidateId: 'f2',
          code: 'scope_amount',
          label: 'Contract Amount',
          type: 'currency',
          isCustom: false,
          required: true,
          standardDefault: null,
        },
        {
          candidateId: 'f3',
          code: 'retainage_percent',
          label: 'Retainage (%)',
          type: 'percent',
          isCustom: true,
          required: true,
          standardDefault: null,
        },
      ];

      const mockCaller: GeminiJsonCaller = async () => ({
        extracted: [
          {
            code: 'selling_company_name',
            value: 'Bayside Concrete Co.',
            quote: 'Bayside Concrete Co.',
            confidence: 0.99,
          },
          {
            code: 'scope_amount',
            value: '638000',
            quote: 'hallucinated quote not in source',
            confidence: 0.9,
          },
        ],
      });

      const res = await extractDealValues({
        sourceText,
        fields,
        projectPresets: [],
        apiKey: 'test-key',
        caller: mockCaller,
      });

      expect(res.aiEnabled).toBe(true);
      const sub = res.extracted.find((e) => e.code === 'selling_company_name');
      expect(sub?.quoteVerified).toBe(true);
      const amt = res.extracted.find((e) => e.code === 'scope_amount');
      expect(amt?.quoteVerified).toBe(false);
      expect(res.missingFieldCodes).toContain('retainage_percent');
    });

    it('rejects invalid AI label suggestions (unknown candidateId, invalid catalog code/type, duplicate codes)', async () => {
      const mockCaller: GeminiJsonCaller = async () => ({
        suggestions: [
          // Valid catalog match
          {
            candidateId: 'field_1',
            code: 'selling_company_name',
            label: 'Subcontractor Name',
            type: 'text',
            isCustom: false,
            confidence: 0.99,
            reason: 'Valid match',
          },
          // Unknown candidateId -> must be rejected
          {
            candidateId: 'field_999',
            code: 'other_field',
            label: 'Other',
            type: 'text',
            isCustom: true,
            confidence: 0.9,
            reason: 'Hallucinated candidateId',
          },
          // isCustom=false with non-existent catalog code -> must be rejected
          {
            candidateId: 'field_2',
            code: 'nonexistent_catalog_code',
            label: 'Fake Catalog',
            type: 'percent',
            isCustom: false,
            confidence: 0.9,
            reason: 'Not in catalog',
          },
        ],
      });

      const res = await labelFieldCandidates({
        candidates: sampleCandidates,
        catalog: sampleCatalog,
        apiKey: 'test-key',
        caller: mockCaller,
      });

      expect(res.suggestions).toHaveLength(1);
      expect(res.suggestions[0].candidateId).toBe('field_1');

      // Duplicate code across two candidates -> second must be rejected
      const dupCaller: GeminiJsonCaller = async () => ({
        suggestions: [
          {
            candidateId: 'field_1',
            code: 'selling_company_name',
            label: 'Subcontractor Name',
            type: 'text',
            isCustom: false,
            confidence: 0.99,
            reason: 'First',
          },
          {
            candidateId: 'field_2',
            code: 'selling_company_name',
            label: 'Duplicate',
            type: 'text',
            isCustom: false,
            confidence: 0.8,
            reason: 'Duplicate code',
          },
        ],
      });

      const dupRes = await labelFieldCandidates({
        candidates: sampleCandidates,
        catalog: sampleCatalog,
        apiKey: 'test-key',
        caller: dupCaller,
      });
      expect(dupRes.suggestions).toHaveLength(1);
      expect(dupRes.suggestions[0].candidateId).toBe('field_1');
    });

    it('rejects unknown extraction codes, unparseable typed values, and values that do not match their quote', async () => {
      const sourceText =
        'Bayside Concrete Co. Contract sum: $638,000. Start: July 13, 2026. Retainage: 5%.';
      const fields: ConfirmedField[] = [
        {
          candidateId: 'f1',
          code: 'scope_amount',
          label: 'Contract Amount',
          type: 'currency',
          isCustom: false,
          required: true,
          standardDefault: null,
        },
        {
          candidateId: 'f2',
          code: 'project_estimated_start_date',
          label: 'Start Date',
          type: 'date',
          isCustom: false,
          required: true,
          standardDefault: null,
        },
        {
          candidateId: 'f3',
          code: 'retainage_percent',
          label: 'Retainage (%)',
          type: 'percent',
          isCustom: true,
          required: true,
          standardDefault: null,
        },
      ];

      const mockCaller: GeminiJsonCaller = async () => ({
        extracted: [
          // Unknown field code -> must be dropped
          {
            code: 'invented_field',
            value: 'Bayside Concrete Co.',
            quote: 'Bayside Concrete Co.',
            confidence: 0.9,
          },
          // Real quote in sourceText, but fabricated value ($999,999 != $638,000) -> quoteVerified must be false
          {
            code: 'scope_amount',
            value: '999999',
            quote: 'Contract sum: $638,000',
            confidence: 0.95,
          },
          // Unparseable date -> must be dropped / not verified
          {
            code: 'project_estimated_start_date',
            value: 'next Tuesday',
            quote: 'Start: July 13, 2026',
            confidence: 0.8,
          },
          // Valid percent matching quote -> quoteVerified must be true
          {
            code: 'retainage_percent',
            value: '5',
            quote: 'Retainage: 5%',
            confidence: 0.98,
          },
        ],
      });

      const res = await extractDealValues({
        sourceText,
        fields,
        projectPresets: [],
        apiKey: 'test-key',
        caller: mockCaller,
      });

      expect(res.extracted.find((e) => e.code === 'invented_field')).toBeUndefined();
      expect(res.extracted.find((e) => e.code === 'scope_amount')?.quoteVerified).toBe(false);
      expect(
        res.extracted.find((e) => e.code === 'project_estimated_start_date')?.quoteVerified ?? false,
      ).toBe(false);
      expect(res.extracted.find((e) => e.code === 'retainage_percent')?.quoteVerified).toBe(true);
      expect(res.missingFieldCodes).toContain('scope_amount');
      expect(res.missingFieldCodes).toContain('project_estimated_start_date');
      expect(res.missingFieldCodes).not.toContain('retainage_percent');
    });
  });

  describe('REST API end-to-end (no-key fallback mode)', () => {
    const app = createApp({ apiKey: '' });

    it('serves /api/health, /api/catalog, /api/openapi.json, and runs full analyze -> confirm -> generate -> download flow', async () => {
      const health = await request(app).get('/api/health');
      expect(health.status).toBe(200);
      expect(health.body.status).toBe('ok');
      expect(health.body.aiEnabled).toBe(false);

      const catalog = await request(app).get('/api/catalog');
      expect(catalog.status).toBe(200);
      expect(catalog.body.merge_fields.length).toBeGreaterThan(10);

      const openapi = await request(app).get('/api/openapi.json');
      expect(openapi.status).toBe(200);
      expect(openapi.body.openapi).toBe('3.1.0');

      // 1. Analyze sample docs from docs/
      const analyze = await request(app)
        .post('/api/templates/analyze')
        .send({ useSampleDocs: true });
      expect(analyze.status).toBe(200);
      const templateId = analyze.body.templateId as string;
      expect(templateId).toBeTruthy();
      expect(analyze.body.fieldCandidates.length).toBeGreaterThanOrEqual(15);

      // 2. Label endpoint returns graceful fallback when no API key
      const label = await request(app).post(`/api/templates/${templateId}/label`).send({});
      expect(label.status).toBe(200);
      expect(label.body.aiEnabled).toBe(false);

      // 3. Reject legacy useSuggestedDefaults shortcut — explicit fields are required
      const rejectedConfirm = await request(app)
        .put(`/api/templates/${templateId}/confirm`)
        .send({ useSuggestedDefaults: true });
      expect(rejectedConfirm.status).toBe(400);

      // 3b. Confirm explicit fields from committed docs/bayside-template-mapping.json
      const mappingPath = path.resolve(
        import.meta.dirname,
        '../../../../../docs/bayside-template-mapping.json',
      );
      const mapping = JSON.parse(await fs.readFile(mappingPath, 'utf8'));
      const confirm = await request(app)
        .put(`/api/templates/${templateId}/confirm`)
        .send({ fields: mapping.fields });
      expect(confirm.status).toBe(200);
      expect(confirm.body.confirmed).toBe(true);

      // 4a. Blank retainage must be rejected with HTTP 400
      const blankRetainageGen = await request(app)
        .post(`/api/templates/${templateId}/generate`)
        .send({
          values: { ...mapping.values, retainage_percent: '' },
          acknowledgedDeviations: [],
        });
      expect(blankRetainageGen.status).toBe(400);

      // 4b. Generate Bayside Concrete contract with all required fields
      const gen = await request(app)
        .post(`/api/templates/${templateId}/generate`)
        .send({
          values: mapping.values,
          acknowledgedDeviations: [],
        });

      expect(gen.status).toBe(200);
      expect(gen.body.integrityCheck.passed).toBe(true);
      expect(gen.body.downloadUrl).toMatch(/^\/api\/contracts\/.+\/download$/);

      // 5. Download generated .docx
      const dl = await request(app).get(gen.body.downloadUrl);
      expect(dl.status).toBe(200);
      expect(dl.headers['content-type']).toContain(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      expect(Number(dl.headers['content-length'])).toBeGreaterThan(10000);
    });

    it('blocks contract delivery with HTTP 422, no artifact, and no downloadUrl when integrity check fails', async () => {
      const failingApp = createApp({
        apiKey: '',
        generateContractFn: async (params) => ({
          outPath: params.outPath,
          integrityCheck: {
            passed: false,
            checkedBlocks: 27,
            mismatches: [
              {
                region: 'body',
                ordinal: 5,
                expected: '8.1 Governed by Florida law.',
                actual: '8.1 Altered wording.',
              },
            ],
          },
          comparedAgainstDoc: null,
          deviations: [],
          retainageReferences: [],
          validationWarnings: [],
          updatedLocations: [],
          preview: { headers: [], body: [], footers: [] },
        }),
      });

      const analyze = await request(failingApp)
        .post('/api/templates/analyze')
        .send({ useSampleDocs: true });
      const templateId = analyze.body.templateId as string;

      const fields = analyze.body.fieldCandidates.map((c: any, idx: number) => ({
        candidateId: c.candidateId,
        code: `field_${idx + 1}`,
        label: `Field ${idx + 1}`,
        type: c.inferredType,
        isCustom: true,
        required: true,
        standardDefault: null,
      }));
      const confirm = await request(failingApp)
        .put(`/api/templates/${templateId}/confirm`)
        .send({ fields });
      expect(confirm.status).toBe(200);

      const values: Record<string, string | number> = {};
      for (const f of fields) {
        if (f.type === 'date') values[f.code] = '2026-07-06';
        else if (f.type === 'currency') values[f.code] = 638000;
        else if (f.type === 'percent') values[f.code] = 5;
        else values[f.code] = 'Test Value';
      }

      const gen = await request(failingApp)
        .post(`/api/templates/${templateId}/generate`)
        .send({ values, acknowledgedDeviations: [] });

      expect(gen.status).toBe(422);
      expect(gen.body.error).toBe('INTEGRITY_CHECK_FAILED');
      expect(gen.body.downloadUrl).toBeUndefined();
      expect(gen.body.contractId).toBeUndefined();
      expect(gen.body.integrityCheck.passed).toBe(false);
    });
  });
});
