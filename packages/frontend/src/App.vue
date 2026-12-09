<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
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

function goToStep(target: 1 | 2 | 3 | 4) {
  if (target < step.value && !loading.value) {
    step.value = target;
  }
}
const loading = ref(false);
const errorMsg = ref<string | null>(null);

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
    errorMsg.value = (err as Error).message;
  }
});

function initFieldRows(a: TemplateAnalysis) {
  fieldRows.value = a.fieldCandidates.map((cand) => ({
    candidateId: cand.candidateId,
    code: cand.candidateId,
    label: cand.candidateId.replace('_', ' '),
    type: cand.inferredType,
    isCustom: true,
  }));
}

async function handleLoadSamples() {
  loading.value = true;
  errorMsg.value = null;
  try {
    const res = await analyzeSampleDocs();
    analysis.value = res;
    initFieldRows(res);
    step.value = 2;
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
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
    errorMsg.value = 'Please add at least 2 Word (.docx) contracts to compare.';
    return;
  }
  loading.value = true;
  errorMsg.value = null;
  try {
    const res = await analyzeUploadedDocs(selectedFiles.value);
    analysis.value = res;
    initFieldRows(res);
    step.value = 2;
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function handleAiLabel() {
  if (!analysis.value) return;
  loading.value = true;
  errorMsg.value = null;
  try {
    const res = await requestAiLabels(analysis.value.templateId);
    if (res.suggestions.length > 0) {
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
    }
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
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
  loading.value = true;
  errorMsg.value = null;
  try {
    const fields: ConfirmedField[] = fieldRows.value.map((r) => ({
      candidateId: r.candidateId,
      code: r.code.trim(),
      label: r.label.trim(),
      type: r.type,
      isCustom: r.isCustom,
      required: true,
      standardDefault: null,
    }));
    const res = await confirmTemplateFields(analysis.value.templateId, fields);
    confirmedFields.value = res.fields;
    step.value = 3;
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function handleExtractNotes() {
  if (!analysis.value || !dealNotes.value.trim()) return;
  loading.value = true;
  errorMsg.value = null;
  try {
    const res = await extractFromNotes(analysis.value.templateId, dealNotes.value);
    const quoteMap: Record<string, ExtractedValue> = {};
    for (const item of res.extracted) {
      quoteMap[item.code] = item;
      if (item.quoteVerified) {
        dealValues.value[item.code] = item.value;
      }
    }
    extractedQuotes.value = quoteMap;
    missingCodes.value = res.missingFieldCodes;
    projectSuggestion.value = res.projectSuggestion;
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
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
        label: 'Effective date (preamble / signature)',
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

async function handleGenerate() {
  if (!analysis.value) return;
  loading.value = true;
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
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="container">
    <header class="header">
      <div>
        <h1>First Subcontract in 10 Minutes</h1>
        <p>Turn your existing Word subcontracts into a verified, ready-to-send contract.</p>
      </div>
      <div>
        <span v-if="health?.aiEnabled" class="pill ok">
          AI Assist On ({{ health.aiModel }})
        </span>
        <span v-else class="pill warn">
          Manual Mode (No GEMINI_API_KEY)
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

    <div v-if="errorMsg" class="banner danger">{{ errorMsg }}</div>

    <!-- STEP 1 -->
    <section v-if="step === 1" class="card">
      <h2>Upload 2 or more past subcontracts</h2>
      <p class="muted">
        We compare your Word files directly — no AI touches your legal language. Text that stays the
        same across all files is locked; text that changes becomes a blank you fill in.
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

      <div class="actions" style="margin-top: 16px">
        <button
          data-testid="compare-btn"
          class="btn primary"
          :disabled="loading || selectedFiles.length < 2"
          @click="handleCompareSelected"
        >
          {{ loading ? 'Comparing contracts...' : 'Compare' }}
        </button>
        <span v-if="selectedFiles.length === 1" class="muted" style="font-size: 0.85rem">
          Add 1 more .docx file to enable Compare.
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
          {{ loading ? 'Comparing contracts...' : 'Load Northgate sample contracts' }}
        </button>
      </div>
    </section>

    <!-- STEP 2 -->
    <section v-if="step === 2 && analysis">
      <div class="card">
        <h2>Confirm what changes ({{ analysis.summary.variableCandidates }} blanks found)</h2>
        <p class="muted">
          Found across {{ analysis.documents.length }} contracts (including headers &amp; footers).
          {{ analysis.summary.fullyLockedBlocks }} legal paragraphs are completely locked.
        </p>

        <div class="actions" style="margin-bottom: 14px">
          <button
            v-if="health?.aiEnabled"
            class="btn"
            :disabled="loading"
            @click="handleAiLabel"
          >
            {{ loading ? 'Suggesting names...' : 'Suggest names with AI' }}
          </button>
        </div>

        <div v-for="row in fieldRows" :key="row.candidateId" class="field-row">
          <div>
            <strong>{{ row.label }}</strong>
            <div class="muted" style="font-size: 0.8rem">
              Examples:
              {{
                Object.values(
                  analysis.fieldCandidates.find((c) => c.candidateId === row.candidateId)
                    ?.observedByDoc ?? {},
                ).join(' | ')
              }}
            </div>
            <div v-if="row.aiReason" class="quote-chip">AI: {{ row.aiReason }}</div>
          </div>

          <div>
            <select
              :value="row.isCustom ? '__custom__' : row.code"
              @change="onCatalogSelect(row, ($event.target as HTMLSelectElement).value)"
            >
              <option value="__custom__">Custom field (not in catalog)</option>
              <option v-for="cf in catalog" :key="cf.code" :value="cf.code">
                {{ cf.label }} ({{ cf.code }})
              </option>
            </select>
          </div>

          <div v-if="row.isCustom">
            <input v-model="row.label" type="text" placeholder="Field label" />
            <input
              v-model="row.code"
              type="text"
              placeholder="field_code"
              style="margin-top: 6px; font-family: monospace"
            />
          </div>
          <div v-else class="muted" style="padding-top: 6px">
            Matched: <code>{{ row.code }}</code>
          </div>
        </div>

        <div class="actions">
          <button class="btn" @click="step = 1">Back</button>
          <button class="btn primary" :disabled="loading" @click="handleConfirmTemplate">
            Confirm &amp; Lock Template
          </button>
        </div>
      </div>

      <div class="card">
        <h2>Locked legal text (protected)</h2>
        <p class="muted">
          These clauses are identical across all uploaded contracts and will never be altered.
        </p>
        <ul class="muted" style="padding-left: 18px">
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
        <h2>Paste deal notes (optional)</h2>
        <p class="muted">
          Paste an email or summary and AI will pre-fill matching blanks with exact source quotes.
          You review and confirm every value.
        </p>
        <textarea v-model="dealNotes" placeholder="Paste deal details here..." />
        <div class="actions">
          <button class="btn" @click="dealNotes = BAYSIDE_BRIEF_TEXT">
            Paste Bayside Concrete brief
          </button>
          <button
            class="btn"
            :disabled="loading || !dealNotes.trim()"
            @click="handleExtractNotes"
          >
            {{ loading ? 'Extracting...' : 'Extract values with quotes' }}
          </button>
        </div>
      </div>

      <div v-if="projectSuggestion" class="banner ok">
        <strong>Matching project found:</strong> {{ projectSuggestion.projectName }} (from
        <code>{{ projectSuggestion.sourceDoc }}</code>).
        <button class="btn" style="margin-left: 10px" @click="applyProjectSuggestion">
          Reuse project number, address &amp; owner
        </button>
      </div>

      <div v-if="dateWarning" class="banner warn">
        <strong>Date warning:</strong> {{ dateWarning }}
      </div>

      <div class="card">
        <h2>Enter new subcontract details</h2>
        <div class="form-grid">
          <div
            v-for="f in confirmedFields"
            :key="f.code"
            :class="{ full: f.type === 'long_text' || f.type === 'address' }"
          >
            <label style="display: block; font-weight: 600; font-size: 0.88rem; margin-bottom: 4px">
              {{ f.label }}
              <span v-if="missingCodes.includes(f.code)" class="pill warn" style="margin-left: 6px">
                Needs input
              </span>
            </label>

            <textarea v-if="f.type === 'long_text'" v-model="dealValues[f.code]" />
            <input
              v-else-if="f.type === 'date'"
              v-model="dealValues[f.code]"
              type="date"
            />
            <input
              v-else-if="f.type === 'currency' || f.type === 'percent'"
              v-model="dealValues[f.code]"
              type="number"
              :placeholder="f.type === 'percent' ? 'Enter % (e.g. 5 or 10)' : 'e.g. 638000'"
            />
            <input v-else v-model="dealValues[f.code]" type="text" />

            <div v-if="extractedQuotes[f.code]" class="quote-chip">
              <span v-if="extractedQuotes[f.code].quoteVerified">
                Quoted: "{{ extractedQuotes[f.code].quote }}"
              </span>
              <span v-else style="color: var(--danger-text)">
                Unverified quote — please check manually
              </span>
            </div>

            <div
              v-if="f.type === 'percent' && retainageReferences.length > 0"
              class="muted"
              style="font-size: 0.8rem; margin-top: 6px"
            >
              <strong>Reference only (not a default):</strong>
              <span v-for="(r, idx) in retainageReferences" :key="r.doc">
                {{ idx > 0 ? ' · ' : ' ' }}
                {{ r.projectName }}: <strong>{{ r.value }}%</strong>
                <em v-if="r.sameProject"> (this project)</em>
              </span>
            </div>
          </div>
        </div>

        <div v-if="derivedPreview.length > 0" class="card" style="margin-top: 18px; background: #fafbfc">
          <strong style="font-size: 0.9rem">Computed deterministically by code (never AI):</strong>
          <ul class="muted" style="margin: 8px 0 0; padding-left: 18px">
            <li v-for="item in derivedPreview" :key="item.label">
              <strong>{{ item.label }}:</strong> {{ item.value }}
            </li>
          </ul>
        </div>

        <div class="actions">
          <button class="btn" @click="step = 2">Back</button>
          <button class="btn primary" :disabled="loading" @click="handleGenerate">
            {{ loading ? 'Generating & verifying...' : 'Generate & Check Contract' }}
          </button>
        </div>
      </div>
    </section>

    <!-- STEP 4 -->
    <section v-if="step === 4 && generated">
      <div class="banner" :class="generated.integrityCheck.passed ? 'ok' : 'danger'">
        <strong v-if="generated.integrityCheck.passed">
          Legal Integrity Verified:
        </strong>
        <strong v-else>Legal Integrity Warning:</strong>
        {{ generated.integrityCheck.checkedBlocks }} blocks checked —
        {{ generated.integrityCheck.mismatches.length }} mismatches in locked legal text.
      </div>

      <div v-if="generated.validationWarnings.length > 0" class="banner warn">
        <div v-for="w in generated.validationWarnings" :key="w.code">
          <strong>Warning:</strong> {{ w.message }}
        </div>
      </div>

      <div class="card">
        <h2>Comparison vs last contract on this project</h2>
        <p v-if="generated.comparedAgainstDoc" class="muted">
          Compared against <code>{{ generated.comparedAgainstDoc }}</code>.
        </p>
        <p v-else class="muted">No previous contract found for this project.</p>

        <div v-if="generated.deviations.length === 0" class="pill ok">
          No deviations from the last contract on this project
        </div>
        <div v-else>
          <div v-for="d in generated.deviations" :key="d.code" class="banner warn">
            {{ d.message }}
          </div>
        </div>

        <div class="actions">
          <a :href="generated.downloadUrl" class="btn primary" download>
            Download {{ generated.fileName }}
          </a>
          <button class="btn" @click="step = 3">Edit Deal Details</button>
        </div>
      </div>

      <div class="card">
        <h2>Document Preview (Header, Body &amp; Footer)</h2>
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
            <p v-else-if="blk.text.trim()" style="margin: 0 0 10px">{{ blk.text }}</p>
          </div>

          <div class="doc-footer">
            <div v-for="(f, i) in generated.preview.footers" :key="i">{{ f }}</div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
