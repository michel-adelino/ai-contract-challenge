import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  FieldLabelSuggestionSchema,
  parseFlexibleDateToIso,
  parsePercentNumber,
  parseUsdNumber,
  validateFieldValueFormat,
  type CatalogField,
  type ConfirmedField,
  type ExtractResponse,
  type FieldCandidate,
  type FieldType,
  type LabelResponse,
  type ProjectPreset,
  type ProjectReuseSuggestion,
} from '@contract/shared';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export type GeminiJsonCaller = (params: {
  model: string;
  prompt: string;
  responseJsonSchema: Record<string, unknown>;
}) => Promise<unknown>;

function createDefaultCaller(apiKey: string): GeminiJsonCaller {
  const ai = new GoogleGenAI({ apiKey });
  return async ({ model, prompt, responseJsonSchema }) => {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseJsonSchema,
      },
    });
    const text = response.text ?? '{}';
    return JSON.parse(text);
  };
}

const LabelOutputSchema = z.object({
  suggestions: z.array(FieldLabelSuggestionSchema),
});

export async function labelFieldCandidates(params: {
  candidates: FieldCandidate[];
  catalog: CatalogField[];
  apiKey?: string;
  model?: string;
  caller?: GeminiJsonCaller;
}): Promise<LabelResponse> {
  const apiKey = params.apiKey ?? process.env.GEMINI_API_KEY ?? '';
  const model = params.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return {
      aiEnabled: false,
      model: null,
      suggestions: [],
      fallbackReason: 'GEMINI_API_KEY is not set; using manual field labelling.',
    };
  }

  const caller = params.caller ?? createDefaultCaller(apiKey);

  const prompt = [
    'You are helping map variable slots discovered by diffing construction subcontracts to a known merge-field catalog.',
    'For each candidate, pick the best matching code from the catalog if one fits.',
    'If NO catalog field fits (for example: effective_date or retainage_percent), set isCustom=true and propose a clean snake_case code, human label, and type.',
    'Return ONLY JSON matching the schema.',
    '',
    'Catalog:',
    JSON.stringify(params.catalog, null, 2),
    '',
    'Candidates:',
    JSON.stringify(
      params.candidates.map((c) => ({
        candidateId: c.candidateId,
        inferredType: c.inferredType,
        observedValues: Object.values(c.observedByDoc),
        contextSnippets: c.contextSnippets,
      })),
      null,
      2,
    ),
  ].join('\n');

  const responseJsonSchema = {
    type: 'object',
    properties: {
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            candidateId: { type: 'string' },
            code: { type: 'string' },
            label: { type: 'string' },
            type: {
              type: 'string',
              enum: ['text', 'long_text', 'address', 'currency', 'date', 'percent'],
            },
            isCustom: { type: 'boolean' },
            confidence: { type: 'number' },
            reason: { type: 'string' },
          },
          required: ['candidateId', 'code', 'label', 'type', 'isCustom', 'confidence', 'reason'],
        },
      },
    },
    required: ['suggestions'],
  };

  try {
    const raw = await caller({ model, prompt, responseJsonSchema });
    const parsed = LabelOutputSchema.parse(raw);

    const validCandidateIds = new Set(params.candidates.map((c) => c.candidateId));
    const catalogByCode = new Map(params.catalog.map((c) => [c.code, c]));
    const seenCandidates = new Set<string>();
    const seenCodes = new Set<string>();

    const validatedSuggestions = parsed.suggestions.filter((s) => {
      if (!validCandidateIds.has(s.candidateId)) return false;
      if (seenCandidates.has(s.candidateId)) return false;
      if (!s.isCustom) {
        const cat = catalogByCode.get(s.code);
        if (!cat || cat.type !== s.type) return false;
      }
      if (seenCodes.has(s.code)) return false;
      seenCandidates.add(s.candidateId);
      seenCodes.add(s.code);
      return true;
    });

    return {
      aiEnabled: true,
      model,
      suggestions: validatedSuggestions,
    };
  } catch (err) {
    console.error(`[ai] Gemini labelling failed (model=${model}):`, err);
    return {
      aiEnabled: true,
      model,
      suggestions: [],
      fallbackReason: `Gemini labelling failed: ${(err as Error).message}`,
    };
  }
}

const RawExtractItemSchema = z.object({
  code: z.string(),
  value: z.string(),
  quote: z.string(),
  confidence: z.number().min(0).max(1),
});

const RawExtractOutputSchema = z.object({
  extracted: z.array(RawExtractItemSchema),
});

export async function extractDealValues(params: {
  sourceText: string;
  fields: ConfirmedField[];
  projectPresets: ProjectPreset[];
  apiKey?: string;
  model?: string;
  caller?: GeminiJsonCaller;
}): Promise<ExtractResponse> {
  const apiKey = params.apiKey ?? process.env.GEMINI_API_KEY ?? '';
  const model = params.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;

  const requiredCodes = params.fields.filter((f) => f.required).map((f) => f.code);

  if (!apiKey) {
    return {
      aiEnabled: false,
      model: null,
      extracted: [],
      missingFieldCodes: requiredCodes,
      projectSuggestion: null,
      fallbackReason: 'GEMINI_API_KEY is not set; enter deal values in the form.',
    };
  }

  const caller = params.caller ?? createDefaultCaller(apiKey);

  const prompt = [
    'Extract values for the requested subcontract fields from the source text below.',
    'Rules:',
    '- Only extract values explicitly present in the source text. Do NOT invent missing fields.',
    '- For every extracted value, include the exact verbatim substring ("quote") copied directly from the source text.',
    '- Normalize dates to YYYY-MM-DD, currency to plain numbers (e.g. "638000"), and percentages to plain numbers (e.g. "5").',
    '',
    'Fields:',
    JSON.stringify(
      params.fields.map((f) => ({ code: f.code, label: f.label, type: f.type })),
      null,
      2,
    ),
    '',
    'Source text:',
    params.sourceText,
  ].join('\n');

  const responseJsonSchema = {
    type: 'object',
    properties: {
      extracted: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            value: { type: 'string' },
            quote: { type: 'string' },
            confidence: { type: 'number' },
          },
          required: ['code', 'value', 'quote', 'confidence'],
        },
      },
    },
    required: ['extracted'],
  };

function doesValueMatchQuote(
  fieldType: FieldType,
  value: string,
  quote: string,
): boolean {
  try {
    if (fieldType === 'date') {
      const valueIso = parseFlexibleDateToIso(value);
      const dateMatch = quote.match(
        /\b(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})\b/i,
      );
      if (!dateMatch) return false;
      return parseFlexibleDateToIso(dateMatch[1]) === valueIso;
    }
    if (fieldType === 'currency') {
      const valueNum = parseUsdNumber(value);
      const numMatch = quote.match(/\$?\s*[\d,]+(?:\.\d{1,2})?/);
      if (!numMatch) return false;
      return parseUsdNumber(numMatch[0]) === valueNum;
    }
    if (fieldType === 'percent') {
      const valueNum = parsePercentNumber(value);
      const pctMatch = quote.match(/(\d+(?:\.\d+)?)\s*%?/);
      if (!pctMatch) return false;
      return parsePercentNumber(pctMatch[1]) === valueNum;
    }
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
    const nv = norm(value);
    const nq = norm(quote);
    return nv.length > 0 && (nq.includes(nv) || nv.includes(nq));
  } catch {
    return false;
  }
}

  try {
    const raw = await caller({ model, prompt, responseJsonSchema });
    const parsed = RawExtractOutputSchema.parse(raw);

    const fieldByCode = new Map(params.fields.map((f) => [f.code, f]));

    const extracted = parsed.extracted
      .filter((item) => fieldByCode.has(item.code))
      .map((item) => {
        const field = fieldByCode.get(item.code)!;
        const quoteInSource =
          item.quote.trim().length > 0 && params.sourceText.includes(item.quote);
        const formatError = validateFieldValueFormat(field.type, item.value);
        const matchesQuote =
          formatError === null && doesValueMatchQuote(field.type, item.value, item.quote);
        return {
          ...item,
          quoteVerified: quoteInSource && formatError === null && matchesQuote,
        };
      });

    const verifiedCodes = new Set(
      extracted.filter((e) => e.quoteVerified).map((e) => e.code),
    );
    const missingFieldCodes = requiredCodes.filter((code) => !verifiedCodes.has(code));

    // Check if extracted project_name matches a known project preset
    let projectSuggestion: ProjectReuseSuggestion | null = null;
    const extractedProject = extracted.find(
      (e) => e.code === 'project_name' && e.quoteVerified,
    );
    if (extractedProject) {
      const preset = params.projectPresets.find(
        (p) =>
          p.projectName.toLowerCase() === extractedProject.value.trim().toLowerCase(),
      );
      if (preset) {
        const candidateToCode = new Map(
          params.fields.map((f) => [f.candidateId, f.code]),
        );
        const valuesByCode: Record<string, string> = {};
        const projectScopedCodes = new Set([
          'project_number',
          'project_location_address',
          'project_owner_name',
        ]);
        for (const [candId, val] of Object.entries(preset.valuesByCandidateId)) {
          const code = candidateToCode.get(candId);
          if (code && projectScopedCodes.has(code)) {
            valuesByCode[code] = val;
          }
        }
        projectSuggestion = {
          sourceDoc: preset.sourceDoc,
          projectName: preset.projectName,
          valuesByCode,
        };
      }
    }

    return {
      aiEnabled: true,
      model,
      extracted,
      missingFieldCodes,
      projectSuggestion,
    };
  } catch (err) {
    console.error(`[ai] Gemini extraction failed (model=${model}):`, err);
    return {
      aiEnabled: true,
      model,
      extracted: [],
      missingFieldCodes: requiredCodes,
      projectSuggestion: null,
      fallbackReason: `Gemini extraction failed: ${(err as Error).message}`,
    };
  }
}
