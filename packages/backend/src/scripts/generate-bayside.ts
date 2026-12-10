import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildRequiredValuesSchema,
  ConfirmTemplateRequestSchema,
} from '@contract/shared';
import { analyzeDocuments } from '../diff/diff-engine.js';
import { generateContract } from '../docx/contract-generator.js';
import { disposeSuperDocClient } from '../docx/superdoc-service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const MAPPING_PATH = path.join(DOCS_DIR, 'bayside-template-mapping.json');
const OUT_PATH = path.join(REPO_ROOT, 'output/subcontract-bayside-concrete.docx');

async function main() {
  try {
    const rawMapping = JSON.parse(await fs.readFile(MAPPING_PATH, 'utf8')) as {
      sourceDocuments: string[];
      fields: unknown;
      values: Record<string, string | number>;
    };

    const parsedFields = ConfirmTemplateRequestSchema.parse({
      fields: rawMapping.fields,
    });
    const parsedValues = buildRequiredValuesSchema(parsedFields.fields).parse(
      rawMapping.values,
    ) as Record<string, string | number>;

    const filePaths = rawMapping.sourceDocuments.map((name) =>
      path.join(DOCS_DIR, name),
    );
    const analysis = await analyzeDocuments(filePaths, rawMapping.sourceDocuments);

    await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
    const result = await generateContract({
      analysis,
      baseDocPath: filePaths[0],
      confirmedFields: parsedFields.fields,
      values: parsedValues,
      outPath: OUT_PATH,
    });

    if (!result.integrityCheck.passed) {
      await fs.rm(OUT_PATH, { force: true });
      throw new Error(
        `Locked legal text integrity check failed with ${result.integrityCheck.mismatches.length} mismatch(es).`,
      );
    }

    console.log(`Generated: ${OUT_PATH}`);
    console.log(
      `Integrity: PASSED (${result.integrityCheck.checkedBlocks} blocks verified, 0 mismatches)`,
    );
    console.log(
      `Compared against: ${result.comparedAgainstDoc} (${result.deviations.length} differing values)`,
    );
  } finally {
    await disposeSuperDocClient();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
