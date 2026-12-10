import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import App from '../App.vue';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch as any;

function setupDefaultMocks() {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes('/api/health')) {
      return {
        ok: true,
        json: async () => ({
          status: 'ok',
          aiEnabled: false,
          aiModel: null,
          superdocReady: true,
        }),
      };
    }
    if (url.includes('/api/catalog')) {
      return {
        ok: true,
        json: async () => ({
          merge_fields: [
            {
              code: 'selling_company_name',
              label: 'Subcontractor Name',
              type: 'text',
              description: 'Legal name',
            },
          ],
        }),
      };
    }
    if (url.includes('/api/templates/analyze')) {
      return {
        ok: true,
        json: async () => ({
          templateId: 'tpl_123',
          baseDocName: 'subcontract-gulfstream-mechanical.docx',
          documents: ['a.docx', 'b.docx'],
          lockedBlocks: [
            {
              region: 'body',
              ordinal: 25,
              staticSegments: ['8.1 This Subcontract is governed by the laws of the State of Florida.'],
              fullyLocked: true,
              displayText: '8.1 This Subcontract is governed by the laws of the State of Florida.',
            },
          ],
          fieldCandidates: [
            {
              candidateId: 'field_1',
              observedByDoc: { 'a.docx': 'Gulfstream', 'b.docx': 'Palmetto' },
              contextSnippets: ['between Northgate and Palmetto'],
              inferredType: 'text',
              occurrences: [
                {
                  occurrenceId: 'occ_1',
                  location: {
                    region: 'body',
                    ordinal: 3,
                    prefixContext: '',
                    suffixContext: '',
                  },
                  transform: 'identity',
                  observedByDoc: { 'a.docx': 'Gulfstream', 'b.docx': 'Palmetto' },
                  baseValue: 'Gulfstream',
                },
              ],
              totalDocs: 2,
            },
          ],
          projectPresets: [],
          summary: {
            totalBlocks: 27,
            fullyLockedBlocks: 12,
            variableCandidates: 1,
            totalOccurrences: 1,
            includesHeadersAndFooters: true,
          },
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  });
}

describe('Milestone 4: Vue 3 4-step workflow', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    setupDefaultMocks();
  });

  it('renders Step 1 in manual mode when GEMINI_API_KEY is not set and loads sample contracts', async () => {
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('AI help: off');
    expect(wrapper.text()).not.toContain('GEMINI_API_KEY');
    expect(wrapper.text()).toContain('Drag your past subcontracts here, or click to choose files');
    expect(wrapper.text()).toContain('Load Northgate sample contracts');

    const loadBtn = wrapper.find('[data-testid="load-samples-btn"]');
    expect(loadBtn.classes()).not.toContain('primary');
    await loadBtn.trigger('click');
    await flushPromises();

    // Should advance to Step 2 (Confirm Blanks)
    expect(wrapper.text()).toContain('Confirm what changes');
    expect(wrapper.text()).toContain('Locked legal wording');
  });

  it('shows "AI help: on" with the model name in a tooltip and displays plain-language errors', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            aiEnabled: true,
            aiModel: 'gemini-3.8-flash',
            superdocReady: true,
          }),
        };
      }
      if (url.includes('/api/catalog')) {
        return { ok: true, json: async () => ({ merge_fields: [] }) };
      }
      if (url.includes('/api/templates/analyze')) {
        throw new Error('Failed to fetch');
      }
      return { ok: true, json: async () => ({}) };
    });

    const wrapper = mount(App);
    await flushPromises();

    const badge = wrapper.find('[data-testid="ai-status-badge"]');
    expect(badge.text()).toBe('AI help: on');
    expect(badge.attributes('title')).toContain('gemini-3.8-flash');

    // Triggering a network failure shows a plain-language message, never raw "Failed to fetch"
    await wrapper.find('[data-testid="load-samples-btn"]').trigger('click');
    await flushPromises();

    const banner = wrapper.find('.banner.danger');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain("Couldn't reach the contract service");
    expect(banner.text()).not.toContain('Failed to fetch');
  });

  it('supports drag-and-drop highlight, keyboard activation, skips non-.docx files, lists chosen files with remove, and enables Compare at >= 2 files', async () => {
    const wrapper = mount(App);
    await flushPromises();

    const dropzone = wrapper.find('[data-testid="dropzone"]');
    const compareBtn = wrapper.find('[data-testid="compare-btn"]');
    const fileInput = wrapper.find('[data-testid="file-input"]');

    // Compare disabled initially
    expect((compareBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Keyboard activation (Enter & Space) clicks the file input
    const clickSpy = vi.spyOn(fileInput.element as HTMLInputElement, 'click');
    await dropzone.trigger('keydown.enter');
    await dropzone.trigger('keydown.space');
    expect(clickSpy).toHaveBeenCalledTimes(2);

    // Drag enter / leave toggles highlight class
    await dropzone.trigger('dragenter');
    expect(dropzone.classes()).toContain('drag-over');
    await dropzone.trigger('dragleave');
    expect(dropzone.classes()).not.toContain('drag-over');

    // Drop 1 valid .docx + 1 invalid .pdf
    const docx1 = new File([new Uint8Array(2048)], 'contract-a.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const pdfFile = new File([new Uint8Array(1024)], 'notes.pdf', {
      type: 'application/pdf',
    });

    await dropzone.trigger('drop', {
      dataTransfer: { files: [docx1, pdfFile] },
    });

    // Plain-language skip notice names the skipped file and why
    const skippedNotice = wrapper.find('[data-testid="skipped-files-notice"]');
    expect(skippedNotice.exists()).toBe(true);
    expect(skippedNotice.text()).toContain('notes.pdf');
    expect(skippedNotice.text()).toContain('only Word (.docx) files are supported');

    // File list shows name and formatted size; Compare still disabled with 1 file
    const list = wrapper.find('[data-testid="selected-files-list"]');
    expect(list.text()).toContain('contract-a.docx');
    expect(list.text()).toContain('2.0 KB');
    expect((compareBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Drop a second .docx file -> Compare becomes enabled
    const docx2 = new File([new Uint8Array(4096)], 'contract-b.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    await dropzone.trigger('drop', {
      dataTransfer: { files: [docx2] },
    });

    expect(wrapper.find('[data-testid="selected-files-list"]').text()).toContain('contract-b.docx');
    expect(wrapper.find('[data-testid="selected-files-list"]').text()).toContain('4.0 KB');
    expect((compareBtn.element as HTMLButtonElement).disabled).toBe(false);

    // Removing one file disables Compare again
    await wrapper.find('[data-testid="remove-file-0"]').trigger('click');
    expect(wrapper.find('[data-testid="selected-files-list"]').text()).not.toContain('contract-a.docx');
    expect((compareBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Re-add contract-a.docx and click Compare -> advances to Step 2
    await dropzone.trigger('drop', {
      dataTransfer: { files: [docx1] },
    });
    expect((compareBtn.element as HTMLButtonElement).disabled).toBe(false);
    await compareBtn.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Confirm what changes');
  });

  it('renders a real 4-step stepper with numbered circles, checkmarks on completed steps, disabled future steps, and one primary button per screen', async () => {
    const wrapper = mount(App);
    await flushPromises();

    // Step 1: only 1 primary button
    expect(wrapper.findAll('.btn.primary').length).toBe(1);

    const step1Btn = wrapper.find('[data-testid="step-btn-1"]');
    const step2Btn = wrapper.find('[data-testid="step-btn-2"]');
    const step3Btn = wrapper.find('[data-testid="step-btn-3"]');
    const step4Btn = wrapper.find('[data-testid="step-btn-4"]');

    expect(step1Btn.attributes('aria-current')).toBe('step');
    expect(step1Btn.text()).toContain('1');
    expect((step2Btn.element as HTMLButtonElement).disabled).toBe(true);
    expect((step3Btn.element as HTMLButtonElement).disabled).toBe(true);
    expect((step4Btn.element as HTMLButtonElement).disabled).toBe(true);

    // Advance to Step 2
    await wrapper.find('[data-testid="load-samples-btn"]').trigger('click');
    await flushPromises();

    // Step 2: only 1 primary button, Step 1 now completed with checkmark and clickable, Steps 3 & 4 still disabled
    expect(wrapper.findAll('.btn.primary').length).toBe(1);
    expect(step1Btn.text()).toContain('✓');
    expect((step1Btn.element as HTMLButtonElement).disabled).toBe(false);
    expect(step2Btn.attributes('aria-current')).toBe('step');
    expect((step3Btn.element as HTMLButtonElement).disabled).toBe(true);
    expect((step4Btn.element as HTMLButtonElement).disabled).toBe(true);

    // Clicking completed Step 1 navigates back to Step 1
    await step1Btn.trigger('click');
    expect(step1Btn.attributes('aria-current')).toBe('step');
    expect(wrapper.find('[data-testid="dropzone"]').exists()).toBe(true);
  });

  it('applies recorded Gemini label suggestions to the correct rows by span/candidate ID and shows loading & failure states', async () => {
    const RECORDED_GEMINI_LABEL_FIXTURE = {
      aiEnabled: true,
      model: 'gemini-3.5-flash-lite',
      // Deliberately out of order relative to fieldCandidates to verify ID-based matching
      suggestions: [
        {
          candidateId: 'field_3',
          code: 'retainage_percent',
          label: 'Retainage Percentage',
          type: 'percent',
          isCustom: true,
          confidence: 0.96,
          reason: 'Percent withheld from progress payments; not in standard catalog.',
        },
        {
          candidateId: 'field_1',
          code: 'selling_company_name',
          label: 'Subcontractor Name',
          type: 'text',
          isCustom: false,
          confidence: 0.99,
          reason: 'Matches subcontractor legal company names across documents.',
        },
        {
          candidateId: 'field_2',
          code: 'scope_amount',
          label: 'Contract Sum',
          type: 'currency',
          isCustom: false,
          confidence: 0.98,
          reason: 'Matches total subcontract dollar amounts.',
        },
      ],
    };

    let resolveLabelCall: ((value: any) => void) | null = null;
    let labelCallCount = 0;

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            aiEnabled: true,
            aiModel: 'gemini-3.5-flash-lite',
            superdocReady: true,
          }),
        };
      }
      if (url.includes('/api/catalog')) {
        return {
          ok: true,
          json: async () => ({
            merge_fields: [
              { code: 'selling_company_name', label: 'Subcontractor Name', type: 'text', description: 'Legal name' },
              { code: 'scope_amount', label: 'Contract Sum', type: 'currency', description: 'Total value' },
            ],
          }),
        };
      }
      if (url.includes('/api/templates/analyze')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_fixture',
            baseDocName: 'a.docx',
            documents: ['a.docx', 'b.docx'],
            lockedBlocks: [],
            fieldCandidates: [
              {
                candidateId: 'field_1',
                observedByDoc: { 'a.docx': 'Gulfstream Mechanical, LLC', 'b.docx': 'Palmetto Drywall & Framing Co.' },
                contextSnippets: ['between Northgate and Gulfstream'],
                inferredType: 'text',
                occurrences: [],
                totalDocs: 2,
              },
              {
                candidateId: 'field_2',
                observedByDoc: { 'a.docx': '$1,245,000.00', 'b.docx': '$412,500.00' },
                contextSnippets: ['Subcontract Sum of $1,245,000.00'],
                inferredType: 'currency',
                occurrences: [],
                totalDocs: 2,
              },
              {
                candidateId: 'field_3',
                observedByDoc: { 'a.docx': 'five percent (5%)', 'b.docx': 'ten percent (10%)' },
                contextSnippets: ['retainage of five percent (5%)'],
                inferredType: 'percent',
                occurrences: [],
                totalDocs: 2,
              },
            ],
            projectPresets: [],
            summary: {
              totalBlocks: 10,
              fullyLockedBlocks: 7,
              variableCandidates: 3,
              totalOccurrences: 3,
              includesHeadersAndFooters: true,
            },
          }),
        };
      }
      if (url.includes('/api/templates/tpl_fixture/label')) {
        labelCallCount += 1;
        if (labelCallCount === 1) {
          return new Promise((resolve) => {
            resolveLabelCall = resolve;
          });
        }
        // Second call simulates backend HTTP 200 fallback when Gemini returns an error
        return {
          ok: true,
          json: async () => ({
            aiEnabled: true,
            model: 'gemini-3.5-flash-lite',
            suggestions: [],
            fallbackReason: 'Gemini labelling failed: 404 model not found',
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    const wrapper = mount(App);
    await flushPromises();

    // Advance to Step 2
    await wrapper.find('[data-testid="load-samples-btn"]').trigger('click');
    await flushPromises();

    // Click "Suggest names with AI" -> loading state visible while pending
    const aiBtn = wrapper.find('[data-testid="ai-label-btn"]');
    await aiBtn.trigger('click');
    expect(aiBtn.text()).toContain('Suggesting blank names...');
    expect((aiBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Resolve with recorded Gemini fixture
    resolveLabelCall!({ ok: true, json: async () => RECORDED_GEMINI_LABEL_FIXTURE });
    await flushPromises();

    // Verify each row was updated by matching candidateId (span ID), NOT array position
    const row1 = wrapper.find('[data-testid="field-row-field_1"]');
    const row2 = wrapper.find('[data-testid="field-row-field_2"]');
    const row3 = wrapper.find('[data-testid="field-row-field_3"]');

    expect(row1.text()).toContain('Subcontractor Name');
    expect((row1.find('select').element as HTMLSelectElement).value).toBe('selling_company_name');
    expect(row2.text()).toContain('Contract Sum');
    expect((row2.find('select').element as HTMLSelectElement).value).toBe('scope_amount');
    expect(row3.text()).toContain('Retainage Percentage');
    expect((row3.find('select').element as HTMLSelectElement).value).toBe('__custom__');
    expect((row3.find('input[type="text"]').element as HTMLInputElement).value).toBe('Retainage Percentage');

    // Second click returns empty suggestions + fallbackReason -> plain-language error shown
    await aiBtn.trigger('click');
    await flushPromises();

    const banner = wrapper.find('.banner.danger');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('AI suggestions are unavailable right now. You can name the blanks yourself.');
  });

  it('disables Create & Check Contract on Step 3 until all required fields (including retainage) are filled', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({ status: 'ok', aiEnabled: false, aiModel: null, superdocReady: true }),
        };
      }
      if (url.includes('/api/catalog')) {
        return { ok: true, json: async () => ({ merge_fields: [] }) };
      }
      if (url.includes('/api/templates/analyze')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_req',
            baseDocName: 'a.docx',
            documents: ['a.docx', 'b.docx'],
            lockedBlocks: [],
            fieldCandidates: [
              {
                candidateId: 'field_1',
                observedByDoc: { 'a.docx': 'Gulfstream', 'b.docx': 'Palmetto' },
                contextSnippets: [],
                inferredType: 'text',
                occurrences: [],
                totalDocs: 2,
              },
              {
                candidateId: 'field_2',
                observedByDoc: { 'a.docx': '10', 'b.docx': '5' },
                contextSnippets: [],
                inferredType: 'percent',
                occurrences: [],
                totalDocs: 2,
              },
            ],
            projectPresets: [],
            summary: {
              totalBlocks: 2,
              fullyLockedBlocks: 0,
              variableCandidates: 2,
              totalOccurrences: 2,
              includesHeadersAndFooters: true,
            },
          }),
        };
      }
      if (url.includes('/api/templates/tpl_req/confirm')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_req',
            confirmed: true,
            fields: [
              {
                candidateId: 'field_1',
                code: 'selling_company_name',
                label: 'Subcontractor Name',
                type: 'text',
                isCustom: false,
                required: true,
                standardDefault: null,
              },
              {
                candidateId: 'field_2',
                code: 'retainage_percent',
                label: 'Retainage (%)',
                type: 'percent',
                isCustom: true,
                required: true,
                standardDefault: null,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    const wrapper = mount(App);
    await flushPromises();

    // Step 1 -> Step 2 -> Step 3
    await wrapper.find('[data-testid="load-samples-btn"]').trigger('click');
    await flushPromises();
    await wrapper.find('.btn.primary').trigger('click');
    await flushPromises();

    const createBtn = wrapper.find('[data-testid="create-contract-btn"]');
    expect(createBtn.exists()).toBe(true);
    expect((createBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Fill subcontractor name only — retainage still blank -> button must remain disabled
    await wrapper.find('#field-selling_company_name').setValue('Bayside Concrete Co.');
    expect((createBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Fill retainage -> all required fields filled -> button enabled
    await wrapper.find('#field-retainage_percent').setValue('5');
    expect((createBtn.element as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows a plain-language message and blocks download when /generate returns 422 INTEGRITY_CHECK_FAILED', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({ status: 'ok', aiEnabled: false, aiModel: null, superdocReady: true }),
        };
      }
      if (url.includes('/api/catalog')) {
        return { ok: true, json: async () => ({ merge_fields: [] }) };
      }
      if (url.includes('/api/templates/analyze')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_422',
            baseDocName: 'a.docx',
            documents: ['a.docx', 'b.docx'],
            lockedBlocks: [],
            fieldCandidates: [
              {
                candidateId: 'field_1',
                observedByDoc: { 'a.docx': 'A', 'b.docx': 'B' },
                contextSnippets: [],
                inferredType: 'text',
                occurrences: [],
                totalDocs: 2,
              },
            ],
            projectPresets: [],
            summary: {
              totalBlocks: 1,
              fullyLockedBlocks: 0,
              variableCandidates: 1,
              totalOccurrences: 1,
              includesHeadersAndFooters: true,
            },
          }),
        };
      }
      if (url.includes('/api/templates/tpl_422/confirm')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_422',
            confirmed: true,
            fields: [
              {
                candidateId: 'field_1',
                code: 'selling_company_name',
                label: 'Subcontractor Name',
                type: 'text',
                isCustom: false,
                required: true,
                standardDefault: null,
              },
            ],
          }),
        };
      }
      if (url.includes('/api/templates/tpl_422/generate')) {
        return {
          ok: false,
          status: 422,
          statusText: 'Unprocessable Entity',
          json: async () => ({
            error: 'INTEGRITY_CHECK_FAILED',
            message: 'Locked legal text did not match the template.',
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    const wrapper = mount(App);
    await flushPromises();

    await wrapper.find('[data-testid="load-samples-btn"]').trigger('click');
    await flushPromises();
    await wrapper.find('.btn.primary').trigger('click');
    await flushPromises();
    await wrapper.find('#field-selling_company_name').setValue('Bayside Concrete Co.');
    await wrapper.find('[data-testid="create-contract-btn"]').trigger('click');
    await flushPromises();

    const banner = wrapper.find('.banner.danger');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('locked legal wording');
    expect(banner.text()).not.toContain('INTEGRITY_CHECK_FAILED');
    expect(wrapper.find('a[download]').exists()).toBe(false);
  });

  it('does not overwrite user-typed fields on AI extract, marks AI-filled fields "Check this", and clears source chip on edit', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            aiEnabled: true,
            aiModel: 'gemini-3.5-flash-lite',
            superdocReady: true,
          }),
        };
      }
      if (url.includes('/api/catalog')) {
        return { ok: true, json: async () => ({ merge_fields: [] }) };
      }
      if (url.includes('/api/templates/analyze')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_ext',
            baseDocName: 'a.docx',
            documents: ['a.docx', 'b.docx'],
            lockedBlocks: [],
            fieldCandidates: [
              {
                candidateId: 'field_1',
                observedByDoc: { 'a.docx': 'A', 'b.docx': 'B' },
                contextSnippets: [],
                inferredType: 'text',
                occurrences: [],
                totalDocs: 2,
              },
              {
                candidateId: 'field_2',
                observedByDoc: { 'a.docx': '100', 'b.docx': '200' },
                contextSnippets: [],
                inferredType: 'currency',
                occurrences: [],
                totalDocs: 2,
              },
            ],
            projectPresets: [],
            summary: {
              totalBlocks: 2,
              fullyLockedBlocks: 0,
              variableCandidates: 2,
              totalOccurrences: 2,
              includesHeadersAndFooters: true,
            },
          }),
        };
      }
      if (url.includes('/api/templates/tpl_ext/confirm')) {
        return {
          ok: true,
          json: async () => ({
            templateId: 'tpl_ext',
            confirmed: true,
            fields: [
              {
                candidateId: 'field_1',
                code: 'selling_company_name',
                label: 'Subcontractor Name',
                type: 'text',
                isCustom: false,
                required: true,
                standardDefault: null,
              },
              {
                candidateId: 'field_2',
                code: 'scope_amount',
                label: 'Contract Amount',
                type: 'currency',
                isCustom: false,
                required: true,
                standardDefault: null,
              },
            ],
          }),
        };
      }
      if (url.includes('/api/templates/tpl_ext/extract')) {
        return {
          ok: true,
          json: async () => ({
            aiEnabled: true,
            model: 'gemini-3.5-flash-lite',
            extracted: [
              {
                code: 'selling_company_name',
                value: 'Bayside Concrete Co.',
                quote: 'Bayside Concrete Co.',
                quoteVerified: true,
                confidence: 0.99,
              },
              {
                code: 'scope_amount',
                value: '638000',
                quote: '$638,000',
                quoteVerified: true,
                confidence: 0.98,
              },
            ],
            missingFieldCodes: [],
            projectSuggestion: null,
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    const wrapper = mount(App);
    await flushPromises();

    // Advance to Step 3
    await wrapper.find('[data-testid="load-samples-btn"]').trigger('click');
    await flushPromises();
    await wrapper.find('.btn.primary').trigger('click');
    await flushPromises();

    // User types subcontractor name manually BEFORE running AI extract
    const subInput = wrapper.find('#field-selling_company_name');
    await subInput.setValue('Manual Subcontractor LLC');

    // Paste notes & click "Fill blanks from notes"
    await wrapper.find('textarea[aria-label="Deal notes or email text"]').setValue(
      'Bayside Concrete Co. Contract sum: $638,000.',
    );
    await wrapper.find('[data-testid="extract-notes-btn"]').trigger('click');
    await flushPromises();

    // 1. User-typed field MUST NOT be overwritten
    expect((subInput.element as HTMLInputElement).value).toBe('Manual Subcontractor LLC');

    // 2. Blank field (scope_amount) IS filled by AI, marked "Check this", and shows source chip
    const amtInput = wrapper.find('#field-scope_amount');
    expect((amtInput.element as HTMLInputElement).value).toBe('638000');
    expect(wrapper.text()).toContain('Check this');
    expect(wrapper.text()).toContain('From your notes: "$638,000"');

    // 3. Editing the AI-filled field clears both "Check this" and the source chip
    await amtInput.setValue('640000');
    expect(wrapper.text()).not.toContain('Check this');
    expect(wrapper.text()).not.toContain('From your notes: "$638,000"');
  });
});
