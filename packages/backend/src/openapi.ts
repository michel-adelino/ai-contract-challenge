import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  CatalogResponseSchema,
  ConfirmTemplateRequestSchema,
  ConfirmTemplateResponseSchema,
  ExtractRequestSchema,
  ExtractResponseSchema,
  GenerateContractRequestSchema,
  GenerateContractResponseSchema,
  HealthResponseSchema,
  LabelResponseSchema,
  TemplateAnalysisSchema,
} from '@contract/shared';

extendZodWithOpenApi(z);

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  registry.registerPath({
    method: 'get',
    path: '/api/health',
    summary: 'Health check and AI/SuperDoc readiness',
    responses: {
      200: {
        description: 'Service status',
        content: { 'application/json': { schema: HealthResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/catalog',
    summary: 'List platform merge fields from catalog.json',
    responses: {
      200: {
        description: 'Catalog merge fields',
        content: { 'application/json': { schema: CatalogResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/templates/analyze',
    summary: 'Deterministically compare 2+ .docx contracts (no AI)',
    responses: {
      200: {
        description: 'Template analysis with locked blocks and variable candidates',
        content: { 'application/json': { schema: TemplateAnalysisSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/templates/{id}/label',
    summary: 'AI Step 1: Propose catalog labels and custom fields (optional)',
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: {
        description: 'Label suggestions or graceful fallback',
        content: { 'application/json': { schema: LabelResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/templates/{id}/confirm',
    summary: 'Confirm field labels and lock template',
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { 'application/json': { schema: ConfirmTemplateRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Confirmed template fields',
        content: { 'application/json': { schema: ConfirmTemplateResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/templates/{id}/extract',
    summary: 'AI Step 2: Extract deal values with verified verbatim quotes (optional)',
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { 'application/json': { schema: ExtractRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Extracted values with quote verification',
        content: { 'application/json': { schema: ExtractResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/templates/{id}/generate',
    summary: 'Deterministically generate verified .docx subcontract',
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { 'application/json': { schema: GenerateContractRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Generated contract metadata, integrity check, deviations, and download URL',
        content: { 'application/json': { schema: GenerateContractResponseSchema } },
      },
      400: {
        description: 'Missing or invalid required contract values',
      },
      422: {
        description: 'Locked legal text integrity check failed; no artifact stored',
      },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Contracts Connected — First Contract API',
      version: '1.0.0',
      description: 'Deterministic template discovery, optional Gemini labelling/extraction, and verified .docx generation.',
    },
  });
}
