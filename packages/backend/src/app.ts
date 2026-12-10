import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import swaggerUi from 'swagger-ui-express';
import {
  buildRequiredValuesSchema,
  CatalogResponseSchema,
  ConfirmTemplateRequestSchema,
  ExtractRequestSchema,
  GenerateContractRequestSchema,
  type CatalogField,
  type ConfirmedField,
  type TemplateAnalysis,
} from '@contract/shared';
import {
  analyzeDocuments,
  TemplateStructureMismatchError,
} from './diff/diff-engine.js';
import {
  generateContract,
  MissingRequiredFieldsError,
} from './docx/contract-generator.js';
import { checkSuperDocBinary } from './docx/superdoc-service.js';
import {
  DEFAULT_GEMINI_MODEL,
  extractDealValues,
  labelFieldCandidates,
} from './ai/gemini-service.js';
import { buildOpenApiDocument } from './openapi.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const CATALOG_PATH = path.join(REPO_ROOT, 'catalog.json');

interface TemplateSession {
  analysis: TemplateAnalysis;
  baseDocPath: string;
  confirmedFields: ConfirmedField[] | null;
}

interface GeneratedArtifact {
  filePath: string;
  fileName: string;
}

export interface CreateAppOptions {
  apiKey?: string;
  model?: string;
  generateContractFn?: typeof generateContract;
}

export function createApp(options: CreateAppOptions = {}) {
  const runGenerateContract = options.generateContractFn ?? generateContract;
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  const upload = multer({ storage: multer.memoryStorage() });
  const templates = new Map<string, TemplateSession>();
  const contracts = new Map<string, GeneratedArtifact>();

  const getApiKey = () =>
    options.apiKey !== undefined ? options.apiKey : (process.env.GEMINI_API_KEY ?? '');
  const getModel = () =>
    options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;

  let cachedCatalog: CatalogField[] | null = null;
  async function loadCatalog(): Promise<CatalogField[]> {
    if (cachedCatalog) return cachedCatalog;
    const raw = JSON.parse(await fs.readFile(CATALOG_PATH, 'utf8'));
    const parsed = CatalogResponseSchema.parse(raw);
    cachedCatalog = parsed.merge_fields;
    return cachedCatalog;
  }

  // OpenAPI docs
  const openApiDoc = buildOpenApiDocument();
  app.get('/api/openapi.json', (_req, res) => {
    res.json(openApiDoc);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDoc));

  // Health
  app.get('/api/health', (_req, res) => {
    const apiKey = getApiKey();
    const binaryStatus = checkSuperDocBinary();
    res.json({
      status: 'ok',
      aiEnabled: Boolean(apiKey),
      aiModel: apiKey ? getModel() : null,
      superdocReady: binaryStatus.ok,
    });
  });

  // Catalog
  app.get('/api/catalog', async (_req, res, next) => {
    try {
      const merge_fields = await loadCatalog();
      res.json({ merge_fields });
    } catch (err) {
      next(err);
    }
  });

  // Step 1: Deterministic multi-doc diff (NO AI)
  app.post('/api/templates/analyze', upload.array('files', 10), async (req, res, next) => {
    try {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      let filePaths: string[] = [];
      let displayNames: string[] = [];

      if (files.length >= 2) {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-upload-'));
        for (const f of files) {
          const dest = path.join(tmpDir, f.originalname);
          await fs.writeFile(dest, f.buffer);
          filePaths.push(dest);
          displayNames.push(f.originalname);
        }
      } else if (req.body?.useSampleDocs) {
        const entries = (await fs.readdir(DOCS_DIR))
          .filter((name) => name.endsWith('.docx'))
          .sort();
        filePaths = entries.map((name) => path.join(DOCS_DIR, name));
        displayNames = entries;
      } else {
        res.status(400).json({
          error: 'Upload at least 2 .docx files or pass { useSampleDocs: true }.',
        });
        return;
      }

      const analysis = await analyzeDocuments(filePaths, displayNames);
      templates.set(analysis.templateId, {
        analysis,
        baseDocPath: filePaths[0],
        confirmedFields: null,
      });

      res.json(analysis);
    } catch (err) {
      if (err instanceof TemplateStructureMismatchError) {
        res.status(400).json({ error: err.code, message: err.message });
        return;
      }
      next(err);
    }
  });

  // Step 2 (AI): Propose catalog labels / custom fields
  app.post('/api/templates/:id/label', async (req, res, next) => {
    try {
      const session = templates.get(req.params.id);
      if (!session) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      const catalog = await loadCatalog();
      const result = await labelFieldCandidates({
        candidates: session.analysis.fieldCandidates,
        catalog,
        apiKey: getApiKey(),
        model: getModel(),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Step 2 (Human): Confirm field labels & lock template
  app.put('/api/templates/:id/confirm', async (req, res, next) => {
    try {
      const session = templates.get(req.params.id);
      if (!session) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }

      const parsed = ConfirmTemplateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid fields', details: parsed.error.flatten() });
        return;
      }
      const fields = parsed.data.fields;

      session.confirmedFields = fields;
      res.json({
        templateId: session.analysis.templateId,
        confirmed: true,
        fields,
      });
    } catch (err) {
      next(err);
    }
  });

  // Step 3 (AI): Extract deal values with verbatim quotes
  app.post('/api/templates/:id/extract', async (req, res, next) => {
    try {
      const session = templates.get(req.params.id);
      if (!session || !session.confirmedFields) {
        res.status(404).json({ error: 'Confirmed template not found' });
        return;
      }
      const parsed = ExtractRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'sourceText is required' });
        return;
      }

      const result = await extractDealValues({
        sourceText: parsed.data.sourceText,
        fields: session.confirmedFields,
        projectPresets: session.analysis.projectPresets,
        apiKey: getApiKey(),
        model: getModel(),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Step 4: Deterministic contract generation + integrity check + deviations
  app.post('/api/templates/:id/generate', async (req, res, next) => {
    try {
      const session = templates.get(req.params.id);
      if (!session || !session.confirmedFields) {
        res.status(404).json({ error: 'Confirmed template not found' });
        return;
      }
      const parsed = GenerateContractRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid generate payload', details: parsed.error.flatten() });
        return;
      }

      const requiredCheck = buildRequiredValuesSchema(session.confirmedFields).safeParse(
        parsed.data.values,
      );
      if (!requiredCheck.success) {
        res.status(400).json({
          error: 'MISSING_REQUIRED_FIELDS',
          message: 'Please fill in all required contract fields before generating.',
          details: requiredCheck.error.flatten(),
        });
        return;
      }

      const contractId = `ctr_${crypto.randomBytes(6).toString('hex')}`;
      const subName = String(parsed.data.values['selling_company_name'] ?? 'subcontract')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const fileName = `subcontract-${subName || contractId}.docx`;
      const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-out-'));
      const outPath = path.join(outDir, fileName);

      const gen = await runGenerateContract({
        analysis: session.analysis,
        baseDocPath: session.baseDocPath,
        confirmedFields: session.confirmedFields,
        values: parsed.data.values,
        acknowledgedDeviations: parsed.data.acknowledgedDeviations,
        outPath,
      });

      if (!gen.integrityCheck.passed) {
        await fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
        res.status(422).json({
          error: 'INTEGRITY_CHECK_FAILED',
          message:
            'Locked legal text did not match the original template. No contract was saved.',
          integrityCheck: gen.integrityCheck,
        });
        return;
      }

      contracts.set(contractId, { filePath: outPath, fileName });

      res.json({
        contractId,
        fileName,
        integrityCheck: gen.integrityCheck,
        comparedAgainstDoc: gen.comparedAgainstDoc,
        deviations: gen.deviations,
        retainageReferences: gen.retainageReferences,
        validationWarnings: gen.validationWarnings,
        updatedLocations: gen.updatedLocations,
        preview: gen.preview,
        downloadUrl: `/api/contracts/${contractId}/download`,
      });
    } catch (err) {
      if (err instanceof MissingRequiredFieldsError) {
        res.status(400).json({
          error: err.code,
          message: err.message,
          missingCodes: err.missingCodes,
          missingLabels: err.missingLabels,
        });
        return;
      }
      next(err);
    }
  });

  // Download generated .docx
  app.get('/api/contracts/:id/download', async (req, res, next) => {
    try {
      const artifact = contracts.get(req.params.id);
      if (!artifact) {
        res.status(404).json({ error: 'Contract not found' });
        return;
      }
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${artifact.fileName}"`,
      );
      const buf = await fs.readFile(artifact.filePath);
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  // Error handler
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      console.error(err);
      res.status(500).json({ error: err.message || 'Internal server error' });
    },
  );

  return app;
}
