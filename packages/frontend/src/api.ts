import type {
  CatalogResponse,
  ConfirmedField,
  ConfirmTemplateResponse,
  ExtractResponse,
  GenerateContractResponse,
  HealthResponse,
  LabelResponse,
  TemplateAnalysis,
} from '@contract/shared';

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return handleJson(await fetch('/api/health'));
}

export async function fetchCatalog(): Promise<CatalogResponse> {
  return handleJson(await fetch('/api/catalog'));
}

export async function analyzeSampleDocs(): Promise<TemplateAnalysis> {
  return handleJson(
    await fetch('/api/templates/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useSampleDocs: true }),
    }),
  );
}

export async function analyzeUploadedDocs(files: File[]): Promise<TemplateAnalysis> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  return handleJson(
    await fetch('/api/templates/analyze', {
      method: 'POST',
      body: form,
    }),
  );
}

export async function requestAiLabels(templateId: string): Promise<LabelResponse> {
  return handleJson(
    await fetch(`/api/templates/${templateId}/label`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }),
  );
}

export async function confirmTemplateFields(
  templateId: string,
  fields: ConfirmedField[],
): Promise<ConfirmTemplateResponse> {
  return handleJson(
    await fetch(`/api/templates/${templateId}/confirm`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    }),
  );
}

export async function extractFromNotes(
  templateId: string,
  sourceText: string,
): Promise<ExtractResponse> {
  return handleJson(
    await fetch(`/api/templates/${templateId}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceText }),
    }),
  );
}

export async function generateSubcontract(
  templateId: string,
  values: Record<string, string | number>,
  acknowledgedDeviations: string[],
): Promise<GenerateContractResponse> {
  return handleJson(
    await fetch(`/api/templates/${templateId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values, acknowledgedDeviations }),
    }),
  );
}
