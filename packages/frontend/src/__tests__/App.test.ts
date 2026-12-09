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
});
