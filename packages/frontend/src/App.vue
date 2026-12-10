<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type {
  CatalogField,
  ConfirmedField,
  ExtractedValue,
  FieldType,
  GenerateContractResponse,
  HealthResponse,
  ProjectReuseSuggestion,
  TemplateAnalysis,
} from '@contract/shared';
import {
  formatCurrencyUsd,
  formatDateLong,
  formatDateShort,
  formatPercentWithWords,
  numberToUsdWords,
  parseFlexibleDateToIso,
  toUpperCaseName,
} from '@contract/shared';
import {
  analyzeSampleDocs,
  analyzeUploadedDocs,
  confirmTemplateFields,
  extractFromNotes,
  fetchCatalog,
  fetchHealth,
  generateSubcontract,
  requestAiLabels,
} from './api';

const BAYSIDE_BRIEF_TEXT =
  'Bayside Concrete Co. for the Lakewood Elementary School Addition project. Scope: concrete foundations and slab on grade. Contract sum: $638,000. Start: July 13, 2026. Completion: November 20, 2026. Signer: Luis Ferreira, Owner. Address: 5100 Gandy Blvd, Tampa, FL 33611. License: CGC1533310.';

const WORKFLOW_STEPS: Array<{ num: 1 | 2 | 3 | 4; label: string }> = [
  { num: 1, label: 'Upload & Compare' },
  { num: 2, label: 'Confirm Blanks' },
  { num: 3, label: 'Enter Deal Details' },
  { num: 4, label: 'Review & Download' },
];

const step = ref<1 | 2 | 3 | 4>(1);
const stepHeadingRef = ref<HTMLElement | null>(null);

watch(step, async () => {
  await nextTick();
  stepHeadingRef.value?.focus();
});

function goToStep(target: 1 | 2 | 3 | 4) {
  if (target < step.value && !loading.value) {
    step.value = target;
  }
}
type LoadingAction =
  | null
  | 'comparing'
  | 'samples'
  | 'ai-labels'
  | 'confirming'
  | 'extracting'
  | 'generating';

const loadingAction = ref<LoadingAction>(null);
const loading = computed(() => loadingAction.value !== null);
const errorMsg = ref<string | null>(null);

function formatFriendlyError(
  context: 'connect' | 'compare' | 'ai-labels' | 'confirm' | 'extract' | 'generate',
  err: unknown,
): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('econnrefused') ||
    lower.includes('load failed')
  ) {
    return "Couldn't reach the contract service. Make sure the app is running, then try again.";
  }

  if (lower.includes('superdoc') || lower.includes('binary is missing')) {
    return "We couldn't open the Word files right now. Restart the app or check the setup guide, then try again.";
  }

  if (lower.includes('integrity_check_failed') || lower.includes('locked legal')) {
    return "We stopped creating this contract because locked legal wording didn't match your original files. No document was saved. Please review your entries and try again.";
  }

  if (
    lower.includes('template_structure_mismatch') ||
    lower.includes('does not match the structure') ||
    lower.includes('different layout')
  ) {
    return "Those Word files don't share the same layout. Please upload 2 or more contracts created from the same template and try again.";
  }

  switch (context) {
    case 'connect':
      return "Couldn't connect to the app server. Refresh the page in a moment or restart the app.";
    case 'compare':
      return "We couldn't compare those Word files. Make sure you chose at least 2 valid Word (.docx) contracts from the same template, then try again.";
    case 'ai-labels':
      return 'AI suggestions are unavailable right now. You can name the blanks yourself.';
    case 'confirm':
      return "We couldn't save your blank names. Make sure every blank has a name, then try again.";
    case 'extract':
      return "We couldn't read those notes automatically right now. You can still fill in the details below yourself.";
    case 'generate':
      return "We couldn't create the Word contract. Double-check your dates, amounts, and required fields, then try again.";
  }
}

function slugifyLabel(label: string, fallback: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || fallback;
}

const health = ref<HealthResponse | null>(null);
const catalog = ref<CatalogField[]>([]);
const analysis = ref<TemplateAnalysis | null>(null);

interface EditableFieldRow {
  candidateId: string;
  code: string;
  label: string;
  type: FieldType;
  isCustom: boolean;
  aiReason?: string;
}

const fieldRows = ref<EditableFieldRow[]>([]);
const confirmedFields = ref<ConfirmedField[]>([]);

// Step 1 state
const fileInputRef = ref<HTMLInputElement | null>(null);
const selectedFiles = ref<File[]>([]);
const skippedFiles = ref<Array<{ name: string; reason: string }>>([]);
const isDragging = ref(false);
let dragDepth = 0;

// Step 3 state
const dealNotes = ref('');
const dealValues = ref<Record<string, string>>({});
const extractedQuotes = ref<Record<string, ExtractedValue>>({});
const aiFilledCodes = ref<string[]>([]);
const missingCodes = ref<string[]>([]);
const projectSuggestion = ref<ProjectReuseSuggestion | null>(null);

// Step 4 state
const generated = ref<GenerateContractResponse | null>(null);
const acknowledgedDeviations = ref<string[]>([]);

onMounted(async () => {
  try {
    const [h, c] = await Promise.all([fetchHealth(), fetchCatalog()]);
    health.value = h;
    catalog.value = c.merge_fields;
  } catch (err) {
    errorMsg.value = formatFriendlyError('connect', err);
  }
});

function initFieldRows(a: TemplateAnalysis) {
  fieldRows.value = a.fieldCandidates.map((cand, index) => ({
    candidateId: cand.candidateId,
    code: cand.candidateId,
    label: `Blank ${index + 1}`,
    type: cand.inferredType,
    isCustom: true,
  }));
}

async function handleLoadSamples() {
  loadingAction.value = 'samples';
  errorMsg.value = null;
  try {
    const res = await analyzeSampleDocs();
    analysis.value = res;
    initFieldRows(res);
    step.value = 2;
  } catch (err) {
    errorMsg.value = formatFriendlyError('compare', err);
  } finally {
    loadingAction.value = null;
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isDocxFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.docx');
}

function addIncomingFiles(incoming: File[]) {
  const skipped: Array<{ name: string; reason: string }> = [];
  const next = [...selectedFiles.value];

  for (const file of incoming) {
    if (!isDocxFile(file)) {
      skipped.push({
        name: file.name,
        reason: 'only Word (.docx) files are supported',
      });
      continue;
    }
    const alreadyAdded = next.some((f) => f.name === file.name && f.size === file.size);
    if (!alreadyAdded) {
      next.push(file);
    }
  }

  selectedFiles.value = next;
  skippedFiles.value = skipped;
  if (next.length >= 2) {
    errorMsg.value = null;
  }
}

function removeSelectedFile(index: number) {
  selectedFiles.value = selectedFiles.value.filter((_, i) => i !== index);
}

function openFilePicker() {
  fileInputRef.value?.click();
}

function handleFileInputChange(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (files.length > 0) {
    addIncomingFiles(files);
  }
  input.value = '';
}

function handleDragEnter() {
  dragDepth += 1;
  isDragging.value = true;
}

function handleDragOver() {
  isDragging.value = true;
}

function handleDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    isDragging.value = false;
  }
}

function handleDrop(ev: DragEvent) {
  dragDepth = 0;
  isDragging.value = false;
  const files = Array.from(ev.dataTransfer?.files ?? []);
  if (files.length > 0) {
    addIncomingFiles(files);
  }
}

async function handleCompareSelected() {
  if (selectedFiles.value.length < 2) {
    errorMsg.value = 'Please add at least 2 Word (.docx) contracts before comparing.';
    return;
  }
  loadingAction.value = 'comparing';
  errorMsg.value = null;
  try {
    const res = await analyzeUploadedDocs(selectedFiles.value);
    analysis.value = res;
    initFieldRows(res);
    step.value = 2;
  } catch (err) {
    errorMsg.value = formatFriendlyError('compare', err);
  } finally {
    loadingAction.value = null;
  }
}

async function handleAiLabel() {
  if (!analysis.value) return;
  loadingAction.value = 'ai-labels';
  errorMsg.value = null;
  try {
    const res = await requestAiLabels(analysis.value.templateId);
    if (res.suggestions.length === 0) {
      errorMsg.value =
        'AI suggestions are unavailable right now. You can name the blanks yourself.';
      return;
    }
    const byId = new Map(res.suggestions.map((s) => [s.candidateId, s]));
    fieldRows.value = fieldRows.value.map((row) => {
      const s = byId.get(row.candidateId);
      if (!s) return row;
      return {
        ...row,
        code: s.code,
        label: s.label,
        type: s.type,
        isCustom: s.isCustom,
        aiReason: s.reason,
      };
    });
  } catch (err) {
    errorMsg.value = formatFriendlyError('ai-labels', err);
  } finally {
    loadingAction.value = null;
  }
}

function onCatalogSelect(row: EditableFieldRow, code: string) {
  if (code === '__custom__') {
    row.isCustom = true;
    return;
  }
  const found = catalog.value.find((f) => f.code === code);
  if (found) {
    row.code = found.code;
    row.label = found.label;
    row.type = found.type;
    row.isCustom = false;
  }
}

async function handleConfirmTemplate() {
  if (!analysis.value) return;
  loadingAction.value = 'confirming';
  errorMsg.value = null;
  try {
    const fields: ConfirmedField[] = fieldRows.value.map((r) => ({
      candidateId: r.candidateId,
      code: r.isCustom ? slugifyLabel(r.label, r.candidateId) : r.code.trim(),
      label: r.label.trim() || r.candidateId,
      type: r.type,
      isCustom: r.isCustom,
      required: true,
      standardDefault: null,
    }));
    const res = await confirmTemplateFields(analysis.value.templateId, fields);
    confirmedFields.value = res.fields;
    step.value = 3;
  } catch (err) {
    errorMsg.value = formatFriendlyError('confirm', err);
  } finally {
    loadingAction.value = null;
  }
}

async function handleExtractNotes() {
  if (!analysis.value || !dealNotes.value.trim()) return;
  loadingAction.value = 'extracting';
  errorMsg.value = null;
  try {
    const res = await extractFromNotes(analysis.value.templateId, dealNotes.value);
    if (res.extracted.length === 0 && res.fallbackReason) {
      errorMsg.value =
        "We couldn't read those notes automatically right now. You can still fill in the details below yourself.";
      return;
    }
    const nextQuotes: Record<string, ExtractedValue> = { ...extractedQuotes.value };
    const nextAiFilled = new Set(aiFilledCodes.value);
    for (const item of res.extracted) {
      const existingVal = String(dealValues.value[item.code] ?? '').trim();
      const userAlreadyTyped = existingVal.length > 0 && !nextAiFilled.has(item.code);
      if (userAlreadyTyped) {
        // Never overwrite fields the user has already typed in
        continue;
      }
      nextQuotes[item.code] = item;
      if (item.quoteVerified) {
        dealValues.value[item.code] = item.value;
        nextAiFilled.add(item.code);
      }
    }
    extractedQuotes.value = nextQuotes;
    aiFilledCodes.value = Array.from(nextAiFilled);
    missingCodes.value = res.missingFieldCodes;
    projectSuggestion.value = res.projectSuggestion;
  } catch (err) {
    errorMsg.value = formatFriendlyError('extract', err);
  } finally {
    loadingAction.value = null;
  }
}

function onDealFieldInput(code: string) {
  if (extractedQuotes.value[code]) {
    const next = { ...extractedQuotes.value };
    delete next[code];
    extractedQuotes.value = next;
  }
  if (aiFilledCodes.value.includes(code)) {
    aiFilledCodes.value = aiFilledCodes.value.filter((c) => c !== code);
  }
}

function applyProjectSuggestion() {
  if (!projectSuggestion.value) return;
  for (const [code, val] of Object.entries(projectSuggestion.value.valuesByCode)) {
    dealValues.value[code] = val;
  }
  projectSuggestion.value = null;
}

const dateWarning = computed(() => {
  const eff = dealValues.value['effective_date'];
  const start = dealValues.value['project_estimated_start_date'];
  if (!eff || !start) return null;
  try {
    const effIso = parseFlexibleDateToIso(eff);
    const startIso = parseFlexibleDateToIso(start);
    if (startIso < effIso) {
      return `Start date (${startIso}) is before the effective date (${effIso}).`;
    }
  } catch {
    return null;
  }
  return null;
});

const retainageReferences = computed(() => {
  if (!analysis.value) return [];
  const retField = confirmedFields.value.find((f) => f.type === 'percent');
  if (!retField) return [];
  const cand = analysis.value.fieldCandidates.find(
    (c) => c.candidateId === retField.candidateId,
  );
  if (!cand) return [];
  const projField = confirmedFields.value.find((f) => f.code === 'project_name');
  const projCand = projField
    ? analysis.value.fieldCandidates.find((c) => c.candidateId === projField.candidateId)
    : undefined;
  const currentProj = (dealValues.value['project_name'] ?? '').trim().toLowerCase();

  return analysis.value.documents.map((doc) => {
    const docProj = projCand?.observedByDoc[doc] ?? 'Unknown Project';
    return {
      doc,
      projectName: docProj,
      value: cand.observedByDoc[doc] ?? '',
      sameProject: currentProj.length > 0 && docProj.toLowerCase() === currentProj,
    };
  });
});

const derivedPreview = computed(() => {
  const items: Array<{ label: string; value: string }> = [];
  const amt = dealValues.value['scope_amount'];
  if (amt) {
    try {
      items.push({ label: 'Amount (figures)', value: formatCurrencyUsd(amt) });
      items.push({ label: 'Amount (words)', value: numberToUsdWords(amt) });
    } catch {
      /* ignore partial input */
    }
  }
  const sub = dealValues.value['selling_company_name'];
  if (sub) {
    items.push({ label: 'Signature block name', value: toUpperCaseName(sub) });
  }
  const eff = dealValues.value['effective_date'];
  if (eff) {
    try {
      items.push({
        label: 'Effective date (opening / signature)',
        value: `${formatDateLong(eff)} / ${formatDateShort(eff)}`,
      });
    } catch {
      /* ignore partial input */
    }
  }
  const ret = dealValues.value['retainage_percent'];
  if (ret) {
    try {
      items.push({ label: 'Retainage clause', value: formatPercentWithWords(ret) });
    } catch {
      /* ignore partial input */
    }
  }
  return items;
});

const missingRequiredFields = computed(() =>
  confirmedFields.value.filter((f) => {
    if (f.required === false) return false;
    const val = dealValues.value[f.code];
    return val === undefined || val === null || String(val).trim() === '';
  }),
);

async function handleGenerate() {
  if (!analysis.value || missingRequiredFields.value.length > 0) return;
  loadingAction.value = 'generating';
  errorMsg.value = null;
  try {
    const res = await generateSubcontract(
      analysis.value.templateId,
      dealValues.value,
      acknowledgedDeviations.value,
    );
    generated.value = res;
    step.value = 4;
  } catch (err) {
    errorMsg.value = formatFriendlyError('generate', err);
  } finally {
    loadingAction.value = null;
  }
}
</script>

<template>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <div class="container">
    <header class="header">
      <div>
        <h1>First Subcontract in 10 Minutes</h1>
        <p>Turn your existing Word subcontracts into a verified, ready-to-send contract.</p>
      </div>
      <div>
        <span
          v-if="health?.aiEnabled"
          data-testid="ai-status-badge"
          class="pill ok"
          :title="`Using model: ${health.aiModel}`"
        >
          AI help: on
        </span>
        <span
          v-else
          data-testid="ai-status-badge"
          class="pill warn"
          title="Running without AI — you can still compare files and fill in every blank yourself."
        >
          AI help: off
        </span>
      </div>
    </header>

    <nav class="stepper" aria-label="Contract workflow steps">
      <ol class="stepper-list">
        <li
          v-for="s in WORKFLOW_STEPS"
          :key="s.num"
          class="stepper-item"
          :class="{
            active: step === s.num,
            done: step > s.num,
            future: step < s.num,
          }"
        >
          <button
            type="button"
            class="stepper-btn"
            :data-testid="`step-btn-${s.num}`"
            :disabled="step <= s.num"
            :aria-current="step === s.num ? 'step' : undefined"
            @click="goToStep(s.num)"
          >
            <span class="stepper-circle" aria-hidden="true">
              <span v-if="step > s.num" class="stepper-check">✓</span>
              <span v-else>{{ s.num }}</span>
            </span>
            <span class="stepper-label">{{ s.label }}</span>
          </button>
        </li>
      </ol>
    </nav>

    <main id="main-content">
    <div v-if="errorMsg" class="banner danger" role="alert">{{ errorMsg }}</div>

    <!-- STEP 1 -->
    <section v-if="step === 1" class="card">
      <h2 ref="stepHeadingRef" tabindex="-1" class="step-heading">Upload 2 or more past subcontracts</h2>
      <p class="step-subtitle">
        Upload past Word subcontracts so we can find what changes between deals and lock all other wording.
      </p>

      <input
        ref="fileInputRef"
        data-testid="file-input"
        type="file"
        accept=".docx"
        multiple
        style="display: none"
        @change="handleFileInputChange"
      />
      <div
        data-testid="dropzone"
        class="dropzone"
        :class="{ 'drag-over': isDragging }"
        role="button"
        tabindex="0"
        aria-label="Drag your past subcontracts here, or click to choose files"
        @click="openFilePicker"
        @keydown.enter.prevent="openFilePicker"
        @keydown.space.prevent="openFilePicker"
        @dragenter.prevent="handleDragEnter"
        @dragover.prevent="handleDragOver"
        @dragleave.prevent="handleDragLeave"
        @drop.prevent="handleDrop"
      >
        <p class="dropzone-title">
          Drag your past subcontracts here, or click to choose files
        </p>
        <p class="dropzone-hint">
          Word (.docx) files only — add at least 2 files to compare
        </p>
      </div>

      <div
        v-if="skippedFiles.length > 0"
        data-testid="skipped-files-notice"
        class="banner warn"
        role="alert"
        style="margin-top: 12px"
      >
        <strong>Some files were skipped:</strong>
        <ul class="skipped-list">
          <li v-for="item in skippedFiles" :key="item.name">
            <code>{{ item.name }}</code> — {{ item.reason }}.
          </li>
        </ul>
      </div>

      <ul
        v-if="selectedFiles.length > 0"
        data-testid="selected-files-list"
        class="file-list"
      >
        <li
          v-for="(file, idx) in selectedFiles"
          :key="`${file.name}-${file.size}`"
          class="file-item"
        >
          <div class="file-meta">
            <span class="file-name">{{ file.name }}</span>
            <span class="file-size">{{ formatFileSize(file.size) }}</span>
          </div>
          <button
            type="button"
            class="btn file-remove-btn"
            :data-testid="`remove-file-${idx}`"
            :aria-label="`Remove ${file.name}`"
            @click="removeSelectedFile(idx)"
          >
            Remove
          </button>
        </li>
      </ul>

      <div class="actions">
        <button
          data-testid="compare-btn"
          class="btn primary"
          :disabled="loading || selectedFiles.length < 2"
          @click="handleCompareSelected"
        >
          <span v-if="loadingAction === 'comparing'" class="spinner" aria-hidden="true" />
          {{ loadingAction === 'comparing' ? 'Comparing your contracts...' : 'Compare' }}
        </button>
        <span v-if="selectedFiles.length === 1" class="muted">
          Add 1 more Word (.docx) file to compare.
        </span>
      </div>

      <div class="secondary-option">
        <span class="muted">Want to try it right away without your own files?</span>
        <button
          data-testid="load-samples-btn"
          class="btn"
          :disabled="loading"
          @click="handleLoadSamples"
        >
          <span v-if="loadingAction === 'samples'" class="spinner" aria-hidden="true" />
          {{ loadingAction === 'samples' ? 'Loading sample contracts...' : 'Load Northgate sample contracts' }}
        </button>
      </div>
    </section>

    <!-- STEP 2 -->
    <section v-if="step === 2 && analysis">
      <div class="card">
        <h2 ref="stepHeadingRef" tabindex="-1" class="step-heading">Confirm what changes ({{ analysis.summary.variableCandidates }} blanks found)</h2>
        <p class="step-subtitle">
          Check each blank we found across your {{ analysis.documents.length }} Word files (including headers and footers) and give it a clear name.
        </p>

        <div v-if="health?.aiEnabled" class="actions" style="margin-bottom: 16px">
          <button
            data-testid="ai-label-btn"
            class="btn"
            :disabled="loading"
            @click="handleAiLabel"
          >
            <span v-if="loadingAction === 'ai-labels'" class="spinner" aria-hidden="true" />
            {{ loadingAction === 'ai-labels' ? 'Suggesting blank names...' : 'Suggest names with AI' }}
          </button>
        </div>

        <div
          v-for="row in fieldRows"
          :key="row.candidateId"
          :data-testid="`field-row-${row.candidateId}`"
          class="field-row"
        >
          <div>
            <strong>{{ row.label }}</strong>
            <div class="muted" style="font-size: var(--text-xs)">
              Seen in your files:
              {{
                Object.values(
                  analysis.fieldCandidates.find((c) => c.candidateId === row.candidateId)
                    ?.observedByDoc ?? {},
                ).join(' | ')
              }}
            </div>
            <div v-if="row.aiReason" class="quote-chip">AI note: {{ row.aiReason }}</div>
          </div>

          <div>
            <select
              :aria-label="`Choose standard blank for ${row.label}`"
              :value="row.isCustom ? '__custom__' : row.code"
              @change="onCatalogSelect(row, ($event.target as HTMLSelectElement).value)"
            >
              <option value="__custom__">Custom blank (name it yourself)</option>
              <option v-for="cf in catalog" :key="cf.code" :value="cf.code">
                {{ cf.label }}
              </option>
            </select>
          </div>

          <div v-if="row.isCustom">
            <input
              v-model="row.label"
              type="text"
              :aria-label="`Custom name for ${row.label}`"
              placeholder="Enter a clear name"
            />
          </div>
          <div v-else class="muted" style="padding-top: 8px">
            Standard blank
          </div>
        </div>

        <div class="actions">
          <button class="btn" :disabled="loading" @click="step = 1">Back</button>
          <button class="btn primary" :disabled="loading" @click="handleConfirmTemplate">
            <span v-if="loadingAction === 'confirming'" class="spinner" aria-hidden="true" />
            {{ loadingAction === 'confirming' ? 'Saving your blanks...' : 'Confirm & Lock Wording' }}
          </button>
        </div>
      </div>

      <div class="card">
        <h2>Locked legal wording ({{ analysis.summary.fullyLockedBlocks }} paragraphs)</h2>
        <p class="muted">
          These paragraphs are identical across all uploaded contracts and will never be altered.
        </p>
        <ul class="muted" style="padding-left: 24px">
          <li
            v-for="b in analysis.lockedBlocks.filter((x) => x.fullyLocked && x.displayText.trim()).slice(0, 8)"
            :key="`${b.region}-${b.ordinal}`"
          >
            {{ b.displayText.slice(0, 140) }}{{ b.displayText.length > 140 ? '…' : '' }}
          </li>
        </ul>
      </div>
    </section>

    <!-- STEP 3 -->
    <section v-if="step === 3">
      <div v-if="health?.aiEnabled" class="card">
        <h2>Paste deal notes or email (optional)</h2>
        <p class="step-subtitle">
          Paste an email or brief and we'll pre-fill matching blanks using exact quotes for you to check.
        </p>
        <textarea
          v-model="dealNotes"
          aria-label="Deal notes or email text"
          placeholder="Paste deal details here..."
        />
        <div class="actions">
          <button class="btn" :disabled="loading" @click="dealNotes = BAYSIDE_BRIEF_TEXT">
            Paste Bayside Concrete brief
          </button>
          <button
            data-testid="extract-notes-btn"
            class="btn"
            :disabled="loading || !dealNotes.trim()"
            @click="handleExtractNotes"
          >
            <span v-if="loadingAction === 'extracting'" class="spinner" aria-hidden="true" />
            {{ loadingAction === 'extracting' ? 'Reading your notes...' : 'Fill blanks from notes' }}
          </button>
        </div>
      </div>

      <div v-if="projectSuggestion" class="banner ok">
        <strong>Matching project found:</strong> {{ projectSuggestion.projectName }} (from
        <code>{{ projectSuggestion.sourceDoc }}</code>).
        <button class="btn" style="margin-left: 8px" @click="applyProjectSuggestion">
          Reuse project number, address &amp; owner
        </button>
      </div>

      <div v-if="dateWarning" class="banner warn">
        <strong>Date check:</strong> {{ dateWarning }}
      </div>

      <div class="card">
        <h2 ref="stepHeadingRef" tabindex="-1" class="step-heading">Enter new subcontract details</h2>
        <p class="step-subtitle">
          Fill in the details for this deal — dollar amounts, dates, and names are formatted automatically for Word.
        </p>
        <div class="form-grid">
          <div
            v-for="f in confirmedFields"
            :key="f.code"
            :class="{ full: f.type === 'long_text' || f.type === 'address' }"
          >
            <label
              :for="`field-${f.code}`"
              style="display: block; font-weight: 600; font-size: var(--text-sm); margin-bottom: 4px"
            >
              {{ f.label }}
              <span v-if="aiFilledCodes.includes(f.code)" class="pill ok" style="margin-left: 8px">
                Check this
              </span>
              <span v-else-if="missingCodes.includes(f.code)" class="pill warn" style="margin-left: 8px">
                Needs input
              </span>
            </label>

            <textarea
              v-if="f.type === 'long_text'"
              :id="`field-${f.code}`"
              v-model="dealValues[f.code]"
              @input="onDealFieldInput(f.code)"
            />
            <input
              v-else-if="f.type === 'date'"
              :id="`field-${f.code}`"
              v-model="dealValues[f.code]"
              type="date"
              @input="onDealFieldInput(f.code)"
            />
            <input
              v-else-if="f.type === 'currency' || f.type === 'percent'"
              :id="`field-${f.code}`"
              v-model="dealValues[f.code]"
              type="number"
              :placeholder="f.type === 'percent' ? 'Enter % (e.g. 5 or 10)' : 'e.g. 638000'"
              @input="onDealFieldInput(f.code)"
            />
            <input
              v-else
              :id="`field-${f.code}`"
              v-model="dealValues[f.code]"
              type="text"
              @input="onDealFieldInput(f.code)"
            />

            <div v-if="extractedQuotes[f.code]" class="quote-chip">
              <span v-if="extractedQuotes[f.code].quoteVerified">
                From your notes: "{{ extractedQuotes[f.code].quote }}"
              </span>
              <span v-else style="color: var(--danger-text)">
                Couldn't confirm this from your notes — please double-check
              </span>
            </div>

            <div
              v-if="f.type === 'percent' && retainageReferences.length > 0"
              class="muted"
              style="font-size: var(--text-xs); margin-top: 8px"
            >
              <strong>Used on past contracts (not filled in automatically):</strong>
              <span v-for="(r, idx) in retainageReferences" :key="r.doc">
                {{ idx > 0 ? ' · ' : ' ' }}
                {{ r.projectName }}: <strong>{{ r.value }}%</strong>
                <em v-if="r.sameProject"> (this project)</em>
              </span>
            </div>
          </div>
        </div>

        <div v-if="derivedPreview.length > 0" class="card" style="margin-top: 24px; background: var(--surface-subtle)">
          <strong style="font-size: var(--text-sm)">Formatted automatically for Word:</strong>
          <ul class="muted" style="margin: 8px 0 0; padding-left: 24px">
            <li v-for="item in derivedPreview" :key="item.label">
              <strong>{{ item.label }}:</strong> {{ item.value }}
            </li>
          </ul>
        </div>

        <div class="actions">
          <button class="btn" :disabled="loading" @click="step = 2">Back</button>
          <button
            data-testid="create-contract-btn"
            class="btn primary"
            :disabled="loading || missingRequiredFields.length > 0"
            @click="handleGenerate"
          >
            <span v-if="loadingAction === 'generating'" class="spinner" aria-hidden="true" />
            {{ loadingAction === 'generating' ? 'Creating & checking contract...' : 'Create & Check Contract' }}
          </button>
          <span v-if="missingRequiredFields.length > 0" class="muted">
            Fill in {{ missingRequiredFields.length }} remaining
            {{ missingRequiredFields.length === 1 ? 'blank' : 'blanks' }} to create the contract.
          </span>
        </div>
      </div>
    </section>

    <!-- STEP 4 -->
    <section v-if="step === 4 && generated">
      <div class="card">
        <h2 ref="stepHeadingRef" tabindex="-1" class="step-heading">Review &amp; download your contract</h2>
        <p class="step-subtitle">
          Check that locked legal wording stayed intact, review any changes from your last contract on this project, and download your Word file.
        </p>

        <div class="banner" :class="generated.integrityCheck.passed ? 'ok' : 'danger'" style="margin-top: 16px">
          <strong v-if="generated.integrityCheck.passed">
            Legal wording verified:
          </strong>
          <strong v-else>Legal wording check found a difference:</strong>
          {{ generated.integrityCheck.checkedBlocks }} locked paragraphs checked —
          {{ generated.integrityCheck.mismatches.length === 0
            ? 'every word matches your original contracts.'
            : `${generated.integrityCheck.mismatches.length} difference(s) found.` }}
        </div>

        <div v-if="generated.validationWarnings.length > 0" class="banner warn">
          <div v-for="w in generated.validationWarnings" :key="w.code">
            <strong>Please check:</strong> {{ w.message }}
          </div>
        </div>

        <h3 style="margin: 24px 0 8px; font-size: var(--text-base)">
          Changes compared to your last contract on this project
        </h3>
        <p v-if="generated.comparedAgainstDoc" class="muted">
          Compared against <code>{{ generated.comparedAgainstDoc }}</code>.
        </p>
        <p v-else class="muted">No previous contract found for this project.</p>

        <div v-if="generated.deviations.length === 0" class="pill ok">
          Matches your last contract on this project
        </div>
        <div v-else>
          <div
            v-for="d in generated.deviations"
            :key="d.code"
            class="banner"
            :class="d.highlighted ? 'danger' : 'warn'"
          >
            <strong v-if="d.highlighted">Retainage change: </strong>{{ d.message }}
          </div>
        </div>

        <div class="actions">
          <a :href="generated.downloadUrl" class="btn primary" download>
            Download {{ generated.fileName }}
          </a>
          <button class="btn" @click="step = 3">Back to deal details</button>
        </div>
      </div>

      <div class="card">
        <h2>Contract preview (header, body &amp; footer)</h2>
        <div class="doc-paper">
          <div class="doc-header">
            <div v-for="(h, i) in generated.preview.headers" :key="i">{{ h }}</div>
          </div>

          <div v-for="blk in generated.preview.body" :key="`${blk.region}-${blk.ordinal}`">
            <table v-if="blk.isTable && blk.rows" class="doc-table">
              <tr v-for="(row, rIdx) in blk.rows" :key="rIdx">
                <td v-for="(cell, cIdx) in row" :key="cIdx" style="white-space: pre-line">
                  {{ cell }}
                </td>
              </tr>
            </table>
            <p v-else-if="blk.text.trim()" style="margin: 0 0 8px">{{ blk.text }}</p>
          </div>

          <div class="doc-footer">
            <div v-for="(f, i) in generated.preview.footers" :key="i">{{ f }}</div>
          </div>
        </div>
      </div>
    </section>
    </main>
  </div>
</template>
