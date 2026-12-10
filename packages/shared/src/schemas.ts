import { z } from 'zod';
import {
  parseFlexibleDateToIso,
  parsePercentNumber,
  parseUsdNumber,
} from './formatters/index.js';

export const FieldTypeSchema = z.enum([
  'text',
  'long_text',
  'address',
  'currency',
  'date',
  'percent',
]);
export type FieldType = z.infer<typeof FieldTypeSchema>;

export const TransformTypeSchema = z.enum([
  'identity',
  'uppercase',
  'date_long',
  'date_mmddyyyy',
  'currency_usd',
  'currency_words',
  'percent_words_and_num',
]);
export type TransformType = z.infer<typeof TransformTypeSchema>;

export const SlotRegionSchema = z.enum(['body', 'table', 'header', 'footer']);
export type SlotRegion = z.infer<typeof SlotRegionSchema>;

export const SlotLocationSchema = z.object({
  region: SlotRegionSchema,
  /** 1-based body block ordinal for body paragraphs, or 1-based table ordinal for tables */
  ordinal: z.number().int().positive(),
  nodeId: z.string().optional(),
  /** For table cells */
  rowIndex: z.number().int().nonnegative().optional(),
  columnIndex: z.number().int().nonnegative().optional(),
  /** For header/footer XML parts (e.g. word/header1.xml) */
  partPath: z.string().optional(),
  /** Paragraph index within cell or header/footer */
  paragraphIndex: z.number().int().nonnegative().optional(),
  /** Exact prefix and suffix surrounding this slot in the template text */
  prefixContext: z.string(),
  suffixContext: z.string(),
});
export type SlotLocation = z.infer<typeof SlotLocationSchema>;

export const SlotOccurrenceSchema = z.object({
  occurrenceId: z.string(),
  location: SlotLocationSchema,
  transform: TransformTypeSchema,
  /** Values observed at this exact occurrence across uploaded documents, keyed by doc filename */
  observedByDoc: z.record(z.string(), z.string()),
  /** Value in the base template document (doc[0]) */
  baseValue: z.string(),
});
export type SlotOccurrence = z.infer<typeof SlotOccurrenceSchema>;

export const FieldCandidateSchema = z.object({
  candidateId: z.string(),
  /** Distinct values observed (in canonical/display form) across uploaded docs */
  observedByDoc: z.record(z.string(), z.string()),
  /** Sample surrounding sentence(s) for human & AI context */
  contextSnippets: z.array(z.string()),
  /** Inferred data type from deterministic pattern analysis */
  inferredType: FieldTypeSchema,
  /** All physical occurrences across body, tables, header, footer */
  occurrences: z.array(SlotOccurrenceSchema),
  totalDocs: z.number().int().positive(),
});
export type FieldCandidate = z.infer<typeof FieldCandidateSchema>;

export const LockedBlockSchema = z.object({
  region: SlotRegionSchema,
  ordinal: z.number().int().positive(),
  rowIndex: z.number().int().nonnegative().optional(),
  columnIndex: z.number().int().nonnegative().optional(),
  partPath: z.string().optional(),
  paragraphIndex: z.number().int().nonnegative().optional(),
  /** Static text fragments (with variable slots removed/masked) that MUST stay identical */
  staticSegments: z.array(z.string()),
  /** True if the entire paragraph/cell has zero variable slots */
  fullyLocked: z.boolean(),
  /** Raw text from base doc for display */
  displayText: z.string(),
});
export type LockedBlock = z.infer<typeof LockedBlockSchema>;

export const CatalogFieldSchema = z.object({
  code: z.string(),
  label: z.string(),
  type: FieldTypeSchema,
  description: z.string(),
  isCustom: z.boolean().optional(),
});
export type CatalogField = z.infer<typeof CatalogFieldSchema>;

export const CatalogResponseSchema = z.object({
  merge_fields: z.array(CatalogFieldSchema),
});
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;

export const ProjectPresetSchema = z.object({
  sourceDoc: z.string(),
  projectName: z.string(),
  /** Effective date ISO string (YYYY-MM-DD) used to find the last contract on the same project */
  effectiveDateIso: z.string().nullable(),
  /** Map from candidateId to observed value in that project's contract */
  valuesByCandidateId: z.record(z.string(), z.string()),
});
export type ProjectPreset = z.infer<typeof ProjectPresetSchema>;

export const RetainageReferenceSchema = z.object({
  sourceDoc: z.string(),
  projectName: z.string(),
  value: z.string(),
  sameProject: z.boolean(),
});
export type RetainageReference = z.infer<typeof RetainageReferenceSchema>;

export const ValidationWarningSchema = z.object({
  code: z.string(),
  message: z.string(),
  severity: z.enum(['warning', 'error']).default('warning'),
});
export type ValidationWarning = z.infer<typeof ValidationWarningSchema>;

export const TemplateAnalysisSchema = z.object({
  templateId: z.string(),
  baseDocName: z.string(),
  documents: z.array(z.string()),
  lockedBlocks: z.array(LockedBlockSchema),
  fieldCandidates: z.array(FieldCandidateSchema),
  projectPresets: z.array(ProjectPresetSchema),
  summary: z.object({
    totalBlocks: z.number().int(),
    fullyLockedBlocks: z.number().int(),
    variableCandidates: z.number().int(),
    totalOccurrences: z.number().int(),
    includesHeadersAndFooters: z.boolean(),
  }),
});
export type TemplateAnalysis = z.infer<typeof TemplateAnalysisSchema>;

export const FieldLabelSuggestionSchema = z.object({
  candidateId: z.string(),
  code: z.string(),
  label: z.string(),
  type: FieldTypeSchema,
  isCustom: z.boolean(),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
});
export type FieldLabelSuggestion = z.infer<typeof FieldLabelSuggestionSchema>;

export const LabelResponseSchema = z.object({
  aiEnabled: z.boolean(),
  model: z.string().nullable(),
  suggestions: z.array(FieldLabelSuggestionSchema),
  fallbackReason: z.string().optional(),
});
export type LabelResponse = z.infer<typeof LabelResponseSchema>;

export const ConfirmedFieldSchema = z.object({
  candidateId: z.string(),
  code: z.string().min(1),
  label: z.string().min(1),
  type: FieldTypeSchema,
  isCustom: z.boolean(),
  required: z.boolean().default(true),
  /** Standard company default (e.g. "10" for retainage_percent) used for deviation alerts */
  standardDefault: z.string().nullable().default(null),
  /** Optional group for UI organization */
  group: z.enum(['subcontractor', 'project', 'scope', 'commercial', 'dates', 'other']).optional(),
});
export type ConfirmedField = z.infer<typeof ConfirmedFieldSchema>;

export const ConfirmTemplateRequestSchema = z.object({
  fields: z.array(ConfirmedFieldSchema).min(1),
});
export type ConfirmTemplateRequest = z.infer<typeof ConfirmTemplateRequestSchema>;

export const ConfirmTemplateResponseSchema = z.object({
  templateId: z.string(),
  confirmed: z.literal(true),
  fields: z.array(ConfirmedFieldSchema),
});
export type ConfirmTemplateResponse = z.infer<typeof ConfirmTemplateResponseSchema>;

export const ExtractedValueSchema = z.object({
  code: z.string(),
  value: z.string(),
  quote: z.string(),
  quoteVerified: z.boolean(),
  confidence: z.number().min(0).max(1),
});
export type ExtractedValue = z.infer<typeof ExtractedValueSchema>;

export const ExtractRequestSchema = z.object({
  sourceText: z.string().min(1),
});
export type ExtractRequest = z.infer<typeof ExtractRequestSchema>;

export const ProjectReuseSuggestionSchema = z.object({
  sourceDoc: z.string(),
  projectName: z.string(),
  valuesByCode: z.record(z.string(), z.string()),
});
export type ProjectReuseSuggestion = z.infer<typeof ProjectReuseSuggestionSchema>;

export const ExtractResponseSchema = z.object({
  aiEnabled: z.boolean(),
  model: z.string().nullable(),
  extracted: z.array(ExtractedValueSchema),
  missingFieldCodes: z.array(z.string()),
  projectSuggestion: ProjectReuseSuggestionSchema.nullable(),
  fallbackReason: z.string().optional(),
});
export type ExtractResponse = z.infer<typeof ExtractResponseSchema>;

export const DeviationSchema = z.object({
  code: z.string(),
  label: z.string(),
  standardValue: z.string(),
  actualValue: z.string(),
  message: z.string(),
  highlighted: z.boolean().optional(),
  acknowledged: z.boolean(),
});
export type Deviation = z.infer<typeof DeviationSchema>;

export const IntegrityMismatchSchema = z.object({
  region: SlotRegionSchema,
  ordinal: z.number().int(),
  expected: z.string(),
  actual: z.string(),
});
export type IntegrityMismatch = z.infer<typeof IntegrityMismatchSchema>;

export const IntegrityCheckSchema = z.object({
  passed: z.boolean(),
  checkedBlocks: z.number().int(),
  mismatches: z.array(IntegrityMismatchSchema),
});
export type IntegrityCheck = z.infer<typeof IntegrityCheckSchema>;

export const UpdatedLocationSchema = z.object({
  code: z.string(),
  label: z.string(),
  region: SlotRegionSchema,
  ordinal: z.number().int(),
  transform: TransformTypeSchema,
  previousValue: z.string(),
  newValue: z.string(),
});
export type UpdatedLocation = z.infer<typeof UpdatedLocationSchema>;

export const NonEmptyFieldValueSchema = z.union([
  z.string().trim().min(1, 'Value is required'),
  z.number().finite(),
]);

export const GenerateContractRequestSchema = z.object({
  values: z.record(z.string(), NonEmptyFieldValueSchema),
  acknowledgedDeviations: z.array(z.string()).default([]),
});
export type GenerateContractRequest = z.infer<typeof GenerateContractRequestSchema>;

export function validateFieldValueFormat(
  type: FieldType,
  raw: string | number,
): string | null {
  const text = String(raw).trim();
  if (!text) return 'Value is required';
  try {
    if (type === 'date') {
      parseFlexibleDateToIso(text);
    } else if (type === 'currency') {
      parseUsdNumber(text);
    } else if (type === 'percent') {
      parsePercentNumber(text);
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : `Invalid ${type} value`;
  }
}

export function buildRequiredValuesSchema(confirmedFields: ConfirmedField[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of confirmedFields) {
    if (field.required !== false) {
      shape[field.code] = NonEmptyFieldValueSchema;
    }
  }
  return z
    .object(shape)
    .passthrough()
    .superRefine((vals, ctx) => {
      for (const field of confirmedFields) {
        const raw = (vals as Record<string, unknown>)[field.code];
        if (raw === undefined || raw === null || String(raw).trim() === '') {
          continue;
        }
        const errMsg = validateFieldValueFormat(field.type, raw as string | number);
        if (errMsg) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field.code],
            message: errMsg,
          });
        }
      }
    });
}

export const PreviewBlockSchema = z.object({
  region: SlotRegionSchema,
  ordinal: z.number().int(),
  text: z.string(),
  isTable: z.boolean().optional(),
  rows: z.array(z.array(z.string())).optional(),
});
export type PreviewBlock = z.infer<typeof PreviewBlockSchema>;

export const GenerateContractResponseSchema = z.object({
  contractId: z.string(),
  fileName: z.string(),
  integrityCheck: IntegrityCheckSchema,
  comparedAgainstDoc: z.string().nullable(),
  deviations: z.array(DeviationSchema),
  retainageReferences: z.array(RetainageReferenceSchema),
  validationWarnings: z.array(ValidationWarningSchema),
  updatedLocations: z.array(UpdatedLocationSchema),
  preview: z.object({
    headers: z.array(z.string()),
    body: z.array(PreviewBlockSchema),
    footers: z.array(z.string()),
  }),
  downloadUrl: z.string(),
});
export type GenerateContractResponse = z.infer<typeof GenerateContractResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  aiEnabled: z.boolean(),
  aiModel: z.string().nullable(),
  superdocReady: z.boolean(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
