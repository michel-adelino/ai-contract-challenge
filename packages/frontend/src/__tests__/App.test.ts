import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import App from '../App.vue';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch as any;

describe('Milestone 4: Vue 3 4-step workflow', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('renders Step 1 in manual mode when GEMINI_API_KEY is not set and loads sample contracts', async () => {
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
            documents: ['a.docx', 'b.docx', 'c.docx'],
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
                totalDocs: 3,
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

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Manual Mode');
    expect(wrapper.text()).toContain('Load Northgate sample contracts');

    const loadBtn = wrapper.find('[data-testid="load-samples-btn"]');
    await loadBtn.trigger('click');
    await flushPromises();

    // Should advance to Step 2 (Confirm Blanks)
    expect(wrapper.text()).toContain('Confirm what changes');
    expect(wrapper.text()).toContain('Locked legal text');
  });
});
