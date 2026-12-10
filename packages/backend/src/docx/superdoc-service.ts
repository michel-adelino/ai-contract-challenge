import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import JSZip from 'jszip';
import { SuperDocClient, type SuperDocDocument } from '@superdoc/sdk';
import type { SlotRegion } from '@contract/shared';

const require = createRequire(import.meta.url);

const PLATFORM_PACKAGES: Record<string, { pkg: string; bin: string }> = {
  'darwin-arm64': { pkg: '@superdoc/sdk-darwin-arm64', bin: 'bin/superdoc' },
  'darwin-x64': { pkg: '@superdoc/sdk-darwin-x64', bin: 'bin/superdoc' },
  'linux-x64': { pkg: '@superdoc/sdk-linux-x64', bin: 'bin/superdoc' },
  'linux-arm64': { pkg: '@superdoc/sdk-linux-arm64', bin: 'bin/superdoc' },
  'win32-x64': { pkg: '@superdoc/sdk-windows-x64', bin: 'bin/superdoc.exe' },
};

export interface SuperDocBinaryStatus {
  ok: boolean;
  platformKey: string;
  expectedPackage: string | null;
  binaryPath: string | null;
  message: string;
}

export function checkSuperDocBinary(
  platform: string = process.platform,
  arch: string = process.arch,
): SuperDocBinaryStatus {
  const platformKey = `${platform}-${arch}`;
  const spec = PLATFORM_PACKAGES[platformKey];
  if (!spec) {
    return {
      ok: false,
      platformKey,
      expectedPackage: null,
      binaryPath: null,
      message: `SuperDoc CLI does not ship a prebuilt binary for ${platformKey}. Supported platforms: ${Object.keys(PLATFORM_PACKAGES).join(', ')}.`,
    };
  }

  try {
    const pkgJsonPath = require.resolve(`${spec.pkg}/package.json`);
    const binaryPath = path.join(path.dirname(pkgJsonPath), spec.bin);
    if (fsSync.existsSync(binaryPath)) {
      return {
        ok: true,
        platformKey,
        expectedPackage: spec.pkg,
        binaryPath,
        message: `SuperDoc CLI binary ready (${spec.pkg})`,
      };
    }
    return {
      ok: false,
      platformKey,
      expectedPackage: spec.pkg,
      binaryPath,
      message: `SuperDoc package ${spec.pkg} is installed, but the binary at ${binaryPath} is missing. Reinstall with: npm install --include=optional`,
    };
  } catch {
    return {
      ok: false,
      platformKey,
      expectedPackage: spec.pkg,
      binaryPath: null,
      message: `Missing optional package ${spec.pkg} for ${platformKey}. Ensure optional dependencies are enabled (do not use --omit=optional) and you have ~200 MB free disk space, then run: npm install --include=optional`,
    };
  }
}

export interface ExtractedUnit {
  region: SlotRegion;
  /** 1-based ordinal within region (body block ordinal, table ordinal, or header/footer part index) */
  ordinal: number;
  nodeId: string;
  rowIndex?: number;
  columnIndex?: number;
  partPath?: string;
  refId?: string;
  paragraphIndex?: number;
  text: string;
}

export interface ExtractedDocument {
  fileName: string;
  filePath: string;
  units: ExtractedUnit[];
  headerRefIds: Array<{ partPath: string; refId: string }>;
  footerRefIds: Array<{ partPath: string; refId: string }>;
}

export interface TextEdit {
  region: SlotRegion;
  nodeId: string;
  refId?: string;
  find: string;
  replace: string;
  /** Exact prefix context to locate the slot unambiguously */
  prefixContext?: string;
  /** Exact suffix context to locate the slot unambiguously */
  suffixContext?: string;
}

export interface ResolvedBlockEdit {
  edit: TextEdit;
  start: number;
  end: number;
}

export function resolveBlockEdits(
  currentText: string,
  blockEdits: TextEdit[],
): ResolvedBlockEdit[] {
  const resolved: ResolvedBlockEdit[] = [];

  for (const edit of blockEdits) {
    const prefixAnchor = (edit.prefixContext ?? '').slice(-48);
    const suffixAnchor = (edit.suffixContext ?? '').slice(0, 48);

    if (prefixAnchor.length === 0 && suffixAnchor.length === 0) {
      if (currentText !== edit.find) {
        throw new Error(
          `Could not locate exact slot "${edit.find}" in block ${edit.nodeId} (${edit.region}).`,
        );
      }
      resolved.push({ edit, start: 0, end: edit.find.length });
      continue;
    }

    const needle = `${prefixAnchor}${edit.find}${suffixAnchor}`;
    const matchPositions: number[] = [];
    let searchFrom = 0;
    while (searchFrom <= currentText.length - needle.length) {
      const found = currentText.indexOf(needle, searchFrom);
      if (found === -1) break;
      matchPositions.push(found);
      searchFrom = found + 1;
    }

    if (matchPositions.length === 0) {
      throw new Error(
        `Could not locate exact slot "${edit.find}" in block ${edit.nodeId} (${edit.region}).`,
      );
    }
    if (matchPositions.length > 1) {
      throw new Error(
        `Ambiguous slot match (${matchPositions.length} occurrences) for "${edit.find}" in block ${edit.nodeId} (${edit.region}).`,
      );
    }

    const start = matchPositions[0] + prefixAnchor.length;
    resolved.push({ edit, start, end: start + edit.find.length });
  }

  // Check for overlapping edit intervals before mutating the document
  const ascending = [...resolved].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < ascending.length; i++) {
    const prev = ascending[i - 1];
    const curr = ascending[i];
    if (prev.end > curr.start) {
      throw new Error(
        `Overlapping edits detected in block ${curr.edit.nodeId} (${curr.edit.region}): "${prev.edit.find}" [${prev.start},${prev.end}) overlaps "${curr.edit.find}" [${curr.start},${curr.end}).`,
      );
    }
  }

  // Return right-to-left order so earlier offsets stay valid during replacement
  return ascending.sort((a, b) => b.start - a.start);
}

let sharedClient: SuperDocClient | null = null;
let clientConnecting: Promise<SuperDocClient> | null = null;

export async function getSuperDocClient(): Promise<SuperDocClient> {
  if (sharedClient) return sharedClient;
  if (clientConnecting) return clientConnecting;
  clientConnecting = (async () => {
    try {
      const client = new SuperDocClient({ user: { name: 'contracts-connected' } });
      await client.connect();
      sharedClient = client;
      return client;
    } catch (err) {
      clientConnecting = null;
      throw err;
    }
  })();
  return clientConnecting;
}

export async function disposeSuperDocClient(): Promise<void> {
  if (sharedClient) {
    const c = sharedClient;
    sharedClient = null;
    clientConnecting = null;
    await c.dispose();
  }
}

async function discoverHeaderFooterRefs(filePath: string): Promise<{
  headers: Array<{ partPath: string; refId: string }>;
  footers: Array<{ partPath: string; refId: string }>;
}> {
  const buf = await fs.readFile(filePath);
  const zip = await JSZip.loadAsync(buf);
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (!relsFile) return { headers: [], footers: [] };
  const relsXml = await relsFile.async('string');

  const headers: Array<{ partPath: string; refId: string }> = [];
  const footers: Array<{ partPath: string; refId: string }> = [];

  const regex = /<Relationship\b[^>]*>/g;
  for (const match of relsXml.matchAll(regex)) {
    const tag = match[0];
    const idMatch = tag.match(/\bId="([^"]+)"/);
    const targetMatch = tag.match(/\bTarget="([^"]+)"/);
    if (!idMatch || !targetMatch) continue;
    const refId = idMatch[1];
    const target = targetMatch[1];
    if (/^header\d+\.xml$/i.test(target)) {
      headers.push({ partPath: `word/${target}`, refId });
    } else if (/^footer\d+\.xml$/i.test(target)) {
      footers.push({ partPath: `word/${target}`, refId });
    }
  }

  headers.sort((a, b) => a.partPath.localeCompare(b.partPath));
  footers.sort((a, b) => a.partPath.localeCompare(b.partPath));
  return { headers, footers };
}

function extractTextFromInlines(inlines: any[] | undefined): string {
  if (!Array.isArray(inlines)) return '';
  let out = '';
  for (const item of inlines) {
    if (!item) continue;
    if (item.kind === 'run' && typeof item.run?.text === 'string') {
      out += item.run.text;
    } else if (item.kind === 'tab' || item.type === 'tab') {
      out += '\t';
    } else if (item.kind === 'field' && typeof item.field?.result === 'string') {
      out += item.field.result;
    } else if (typeof item.text === 'string') {
      out += item.text;
    }
  }
  return out;
}

function extractTextFromNode(node: any): string {
  if (!node) return '';
  if (node.paragraph?.inlines) {
    return extractTextFromInlines(node.paragraph.inlines);
  }
  if (node.node) {
    return extractTextFromNode(node.node);
  }
  if (typeof node.text === 'string') return node.text;
  if (Array.isArray(node.content)) {
    return node.content.map(extractTextFromNode).join('');
  }
  return '';
}

async function getBlockFullText(
  doc: SuperDocDocument,
  nodeId: string,
  story?: { kind: 'story'; storyType: 'headerFooterPart'; refId: string },
): Promise<string> {
  const res = (await doc.getNodeById({
    id: nodeId,
    ...(story ? { in: story } : {}),
  } as any)) as any;
  return extractTextFromNode(res);
}

export async function extractDocumentWithSuperDoc(
  filePath: string,
  displayName?: string,
): Promise<ExtractedDocument> {
  const client = await getSuperDocClient();
  const { headers, footers } = await discoverHeaderFooterRefs(filePath);
  const doc = await client.open({ doc: filePath });

  try {
    const units: ExtractedUnit[] = [];

    // 1. Body blocks (paragraphs & tables)
    const blockList = (await doc.blocks.list({ limit: 500 } as any)) as any;
    const blocks: any[] = blockList.blocks ?? [];
    let tableOrdinal = 0;

    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const ordinal = i + 1;
      if (b.nodeType === 'table') {
        tableOrdinal += 1;
        // Inspect table node to get every cell's paragraphs & paraIds
        const tblNode = (await doc.getNodeById({ id: b.nodeId } as any)) as any;
        const rows: any[] = tblNode?.node?.table?.rows ?? [];
        for (let r = 0; r < rows.length; r++) {
          const cells: any[] = rows[r]?.cells ?? [];
          for (let c = 0; c < cells.length; c++) {
            const cell = cells[c];
            const cellParagraphs: any[] = cell?.content ?? [];
            for (let p = 0; p < cellParagraphs.length; p++) {
              const para = cellParagraphs[p];
              const pNodeId =
                para?.paragraphIds?.paraId ?? para?.nodeId ?? b.nodeId;
              const text = extractTextFromNode(para);
              units.push({
                region: 'table',
                ordinal: tableOrdinal,
                nodeId: pNodeId,
                rowIndex: r,
                columnIndex: c,
                paragraphIndex: p,
                text,
              });
            }
          }
        }
      } else {
        const fullText = await getBlockFullText(doc, b.nodeId);
        units.push({
          region: 'body',
          ordinal,
          nodeId: b.nodeId,
          text: fullText || b.textPreview || '',
        });
      }
    }

    // 2. Headers via storyType: "headerFooterPart"
    for (let hIdx = 0; hIdx < headers.length; hIdx++) {
      const h = headers[hIdx];
      const story = { kind: 'story' as const, storyType: 'headerFooterPart' as const, refId: h.refId };
      const hBlocks = (await doc.blocks.list({ in: story } as any)) as any;
      const list: any[] = hBlocks.blocks ?? [];
      for (let p = 0; p < list.length; p++) {
        const blk = list[p];
        const fullText = (await getBlockFullText(doc, blk.nodeId, story)) || blk.textPreview || '';
        units.push({
          region: 'header',
          ordinal: hIdx + 1,
          nodeId: blk.nodeId,
          partPath: h.partPath,
          refId: h.refId,
          paragraphIndex: p,
          text: fullText,
        });
      }
    }

    // 3. Footers via storyType: "headerFooterPart"
    for (let fIdx = 0; fIdx < footers.length; fIdx++) {
      const f = footers[fIdx];
      const story = { kind: 'story' as const, storyType: 'headerFooterPart' as const, refId: f.refId };
      const fBlocks = (await doc.blocks.list({ in: story } as any)) as any;
      const list: any[] = fBlocks.blocks ?? [];
      for (let p = 0; p < list.length; p++) {
        const blk = list[p];
        const fullText = (await getBlockFullText(doc, blk.nodeId, story)) || blk.textPreview || '';
        units.push({
          region: 'footer',
          ordinal: fIdx + 1,
          nodeId: blk.nodeId,
          partPath: f.partPath,
          refId: f.refId,
          paragraphIndex: p,
          text: fullText,
        });
      }
    }

    return {
      fileName: displayName ?? path.basename(filePath),
      filePath,
      units,
      headerRefIds: headers,
      footerRefIds: footers,
    };
  } finally {
    await doc.close();
  }
}

export async function applyEditsWithSuperDoc(
  baseFilePath: string,
  outFilePath: string,
  edits: TextEdit[],
): Promise<void> {
  const client = await getSuperDocClient();
  const doc = await client.open({ doc: baseFilePath });

  try {
    // Group edits by (nodeId, refId) so we can resolve exact offsets and apply right-to-left
    const byBlock = new Map<string, TextEdit[]>();
    for (const edit of edits) {
      if (edit.find === edit.replace) continue;
      const key = `${edit.refId ?? 'body'}::${edit.nodeId}`;
      const arr = byBlock.get(key) ?? [];
      arr.push(edit);
      byBlock.set(key, arr);
    }

    for (const [, blockEdits] of byBlock) {
      const first = blockEdits[0];
      const story =
        first.refId
          ? { kind: 'story' as const, storyType: 'headerFooterPart' as const, refId: first.refId }
          : undefined;

      // Read current block text so offsets are exact
      let currentText = await getBlockFullText(doc, first.nodeId, story);
      if (!currentText && story) {
        const bl = (await doc.blocks.list({ in: story } as any)) as any;
        const found = (bl.blocks ?? []).find((b: any) => b.nodeId === first.nodeId);
        currentText = found?.textPreview ?? '';
      }

      // Resolve exact offsets strictly (no indexOf fallback) and reject overlaps before mutating
      const resolved = resolveBlockEdits(currentText, blockEdits);

      for (const { edit, start, end } of resolved) {
        await doc.replace({
          target: {
            kind: 'selection',
            ...(story ? { story } : {}),
            start: { kind: 'text', blockId: edit.nodeId, offset: start },
            end: { kind: 'text', blockId: edit.nodeId, offset: end },
          },
          text: edit.replace,
        } as any);
      }
    }

    await fs.rm(outFilePath, { force: true }).catch(() => {});
    await doc.save({ out: outFilePath } as any);
  } finally {
    await doc.close({ discard: true } as any).catch(() => {});
  }
}
