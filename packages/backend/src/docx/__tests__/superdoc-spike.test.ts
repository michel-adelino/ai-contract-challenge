import { describe, it, expect, afterAll } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import JSZip from 'jszip';
import { SuperDocClient } from '@superdoc/sdk';
import { checkSuperDocBinary, resolveBlockEdits } from '../superdoc-service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');
const SAMPLE_DOC = path.join(REPO_ROOT, 'docs/subcontract-palmetto-drywall.docx');

describe('Milestone 0 Spike: @superdoc/sdk body, tables, and headerFooterPart', () => {
  const client = new SuperDocClient({ user: { name: 'spike-test' } });
  let tempDir: string;

  afterAll(async () => {
    await client.dispose();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('checkSuperDocBinary verifies the current platform binary and reports clear guidance for missing platforms', () => {
    const current = checkSuperDocBinary();
    expect(current.ok).toBe(true);
    expect(current.expectedPackage).toBeTruthy();
    expect(current.binaryPath).toBeTruthy();

    const unsupported = checkSuperDocBinary('freebsd', 'x64');
    expect(unsupported.ok).toBe(false);
    expect(unsupported.message).toContain('freebsd-x64');

    const missingOtherPlatform = checkSuperDocBinary('win32', 'x64');
    expect(missingOtherPlatform.ok).toBe(false);
    expect(missingOtherPlatform.expectedPackage).toBe('@superdoc/sdk-windows-x64');
    expect(missingOtherPlatform.message).toContain('npm install --include=optional');
  });

  it('resolveBlockEdits refuses indexOf fallback, rejects ambiguous matches, and detects overlapping ranges', () => {
    // 1. Must NOT fall back to matching "Owner" inside locked text when prefix/suffix context doesn't match
    const lockedWithDuplicate = 'Owner requires Subcontractor Representative Title: Manager.';
    expect(() =>
      resolveBlockEdits(lockedWithDuplicate, [
        {
          region: 'body',
          nodeId: 'b1',
          find: 'Owner',
          replace: 'Principal',
          prefixContext: 'Signed by Title: ',
          suffixContext: '.',
        },
      ]),
    ).toThrow(/Could not locate exact slot/);

    // 2. Ambiguous repeated match with identical context must fail
    expect(() =>
      resolveBlockEdits('Date: 05/11/2026 | Date: 05/11/2026', [
        {
          region: 'table',
          nodeId: 't1',
          find: '05/11/2026',
          replace: '07/06/2026',
          prefixContext: 'Date: ',
          suffixContext: '',
        },
      ]),
    ).toThrow(/Ambiguous slot match/);

    // 3. Overlapping edits must fail before mutating the document
    expect(() =>
      resolveBlockEdits('Subcontract sum of $412,500.00 total', [
        {
          region: 'body',
          nodeId: 'b2',
          find: 'sum of $412,500.00',
          replace: 'sum of $638,000.00',
          prefixContext: 'Subcontract ',
          suffixContext: ' total',
        },
        {
          region: 'body',
          nodeId: 'b2',
          find: '$412,500.00 total',
          replace: '$638,000.00 total',
          prefixContext: 'sum of ',
          suffixContext: '',
        },
      ]),
    ).toThrow(/Overlapping edits/);

    // 4. Exact context match succeeds and sorts right-to-left
    const resolved = resolveBlockEdits('Owner signed as Title: Owner on 05/11/2026.', [
      {
        region: 'body',
        nodeId: 'b3',
        find: 'Owner',
        replace: 'President',
        prefixContext: 'Title: ',
        suffixContext: ' on ',
      },
      {
        region: 'body',
        nodeId: 'b3',
        find: '05/11/2026',
        replace: '07/06/2026',
        prefixContext: ' on ',
        suffixContext: '.',
      },
    ]);
    expect(resolved).toHaveLength(2);
    expect(resolved[0].edit.find).toBe('05/11/2026');
    expect(resolved[1].edit.find).toBe('Owner');
    expect(resolved[1].start).toBe('Owner signed as Title: '.length);
  });

  it('opens Palmetto Drywall, reads body + headerFooterPart, edits all regions, and saves valid docx', async () => {
    await client.connect();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'superdoc-spike-'));
    const outPath = path.join(tempDir, 'out.docx');

    const doc = await client.open({ doc: SAMPLE_DOC });
    try {
      // 1. Inspect body blocks
      const bodyBlocks = await doc.blocks.list();
      expect(bodyBlocks).toBeDefined();

      // 2. Check doc.info() to discover headerFooterPart refIds / sections
      const info = await doc.info();
      expect(info).toBeDefined();

      // 3. Read header1 and footer1 via storyType: "headerFooterPart"
      // Try reading sections / headerFooterParts
      const hfTextHeader = await doc.getText({
        in: { kind: 'story', storyType: 'headerFooterPart', refId: 'rId1' },
      }).catch(() => null);

      // Find exact refIds from the docx relationships if needed
      const rawBuf = await fs.readFile(SAMPLE_DOC);
      const zip = await JSZip.loadAsync(rawBuf);
      const relsXml = await zip.file('word/_rels/document.xml.rels')!.async('string');
      const headerMatch = relsXml.match(/Id="(rId\d+)"[^>]*Target="header1\.xml"/);
      const footerMatch = relsXml.match(/Id="(rId\d+)"[^>]*Target="footer1\.xml"/);
      expect(headerMatch).not.toBeNull();
      expect(footerMatch).not.toBeNull();
      const headerRefId = headerMatch![1];
      const footerRefId = footerMatch![1];

      const headerText = await doc.getText({
        in: { kind: 'story', storyType: 'headerFooterPart', refId: headerRefId },
      });
      const footerText = await doc.getText({
        in: { kind: 'story', storyType: 'headerFooterPart', refId: footerRefId },
      });

      expect(headerText).toContain('NB-2026-047-SC-005');
      expect(headerText).toContain('Lakewood Elementary School Addition');
      expect(footerText).toContain('Palmetto Drywall');

      // 4. Test editing body text via blocks.findText -> SelectionTarget replace
      const bodyFound = await doc.blocks.findText({
        text: 'Metal Framing and Drywall Work',
      } as any);
      expect(bodyFound.matches.length).toBeGreaterThan(0);
      const m0 = bodyFound.matches[0];
      const idx = m0.preview.indexOf('Metal Framing and Drywall Work');
      await doc.replace({
        target: {
          kind: 'selection',
          start: { kind: 'text', blockId: m0.nodeId, offset: idx },
          end: { kind: 'text', blockId: m0.nodeId, offset: idx + 'Metal Framing and Drywall Work'.length },
        },
        text: 'Concrete Work',
      } as any);

      // 5. Test editing header and footer via storyType: "headerFooterPart"
      const headerBlocks = await doc.blocks.list({
        in: { kind: 'story', storyType: 'headerFooterPart', refId: headerRefId },
      } as any);
      console.log('HEADER BLOCKS:', JSON.stringify(headerBlocks.blocks));
      let superdocEditedHeader = false;
      const hBlock = (headerBlocks.blocks as any[]).find((b) => (b.text ?? b.textPreview ?? '').includes('NB-2026-047-SC-005'));
      if (hBlock) {
        const txt = hBlock.text ?? hBlock.textPreview ?? '';
        const hIdx = txt.indexOf('NB-2026-047-SC-005');
        await doc.replace({
          target: {
            kind: 'selection',
            story: { kind: 'story', storyType: 'headerFooterPart', refId: headerRefId },
            start: { kind: 'text', blockId: hBlock.nodeId, offset: hIdx },
            end: { kind: 'text', blockId: hBlock.nodeId, offset: hIdx + 'NB-2026-047-SC-005'.length },
          },
          text: 'NB-2026-047-SC-006',
        } as any);
        superdocEditedHeader = true;
      }

      const footerBlocks = await doc.blocks.list({
        in: { kind: 'story', storyType: 'headerFooterPart', refId: footerRefId },
      } as any);
      console.log('FOOTER BLOCKS:', JSON.stringify(footerBlocks.blocks));
      let superdocEditedFooter = false;
      const fBlock = (footerBlocks.blocks as any[]).find((b) => (b.text ?? b.textPreview ?? '').includes('Palmetto Drywall & Framing Co.'));
      if (fBlock) {
        const txt = fBlock.text ?? fBlock.textPreview ?? '';
        const fIdx = txt.indexOf('Palmetto Drywall & Framing Co.');
        await doc.replace({
          target: {
            kind: 'selection',
            story: { kind: 'story', storyType: 'headerFooterPart', refId: footerRefId },
            start: { kind: 'text', blockId: fBlock.nodeId, offset: fIdx },
            end: { kind: 'text', blockId: fBlock.nodeId, offset: fIdx + 'Palmetto Drywall & Framing Co.'.length },
          },
          text: 'Bayside Concrete Co.',
        } as any);
        superdocEditedFooter = true;
      }
      expect(superdocEditedHeader).toBe(true);
      expect(superdocEditedFooter).toBe(true);

      // 6. Save and verify XML in output .docx
      await doc.save({ out: outPath } as any);

      const outBuf = await fs.readFile(outPath);
      const outZip = await JSZip.loadAsync(outBuf);
      const outDocXml = await outZip.file('word/document.xml')!.async('string');
      const outHeaderXml = await outZip.file('word/header1.xml')!.async('string');
      const outFooterXml = await outZip.file('word/footer1.xml')!.async('string');

      const stripXml = (xml: string) =>
        xml
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>');

      expect(stripXml(outDocXml)).toContain('Concrete Work');
      expect(stripXml(outHeaderXml)).toContain('NB-2026-047-SC-006');
      expect(stripXml(outFooterXml)).toContain('Bayside Concrete Co.');
      // Preserve PAGE / NUMPAGES fields in footer
      expect(outFooterXml).toContain('PAGE');
      expect(outFooterXml).toContain('NUMPAGES');
      void hfTextHeader;
    } finally {
      await doc.close();
    }
  });
});
