import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { classifyFileKind, parseUploadedFile } from '../fileParser';

async function buildMinimalDocxBuffer(paragraphText: string): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>${paragraphText}</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`,
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

describe('fileParser', () => {
  it('classifies text, docx, binary, and unsupported files', () => {
    expect(classifyFileKind('README.md')).toBe('text');
    expect(classifyFileKind('app.ts')).toBe('text');
    expect(classifyFileKind('schema.sql')).toBe('text');
    expect(classifyFileKind('spec.docx')).toBe('docx');
    expect(classifyFileKind('report.pdf')).toBe('binary');
    expect(classifyFileKind('shot.png')).toBe('binary');
    expect(classifyFileKind('archive.zip')).toBe('unsupported');
  });

  it('parses text files and extracts content', async () => {
    const file = new File(['console.log("hi");'], 'index.js', { type: 'text/javascript' });
    const result = await parseUploadedFile(file);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.kind).toBe('text');
      expect(result.extractedText).toBe('console.log("hi");');
    }
  });

  it('extracts text from a valid .docx file locally via mammoth', async () => {
    const buf = await buildMinimalDocxBuffer('Xin chao tu tai lieu Word DOCX');
    const file = new File([buf], 'TaiLieu.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const result = await parseUploadedFile(file);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.kind).toBe('docx');
      expect(result.extractedText).toContain('Xin chao tu tai lieu Word DOCX');
    }
  });

  it('returns clear Vietnamese error for corrupted .docx files', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4, 5])], 'broken.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const result = await parseUploadedFile(file);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('broken.docx');
    }
  });

  it('passes through PDF and image files as binary sources', async () => {
    const pdf = new File([new Uint8Array([37, 80, 68, 70])], 'contract.pdf', {
      type: 'application/pdf',
    });
    const result = await parseUploadedFile(pdf);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.kind).toBe('binary');
      expect(result.extractedText).toBe('');
      expect(result.blob).toBeDefined();
    }
  });
});
