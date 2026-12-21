import { describe, expect, it } from 'vitest';
import type { ProjectRecord, SourceRecord } from '../../db/database';
import { BUNDLE_FILENAME, compileProjectContext, serializeCompiledContext } from '../bundler';

function makeProject(instructions = 'Always answer concisely in Vietnamese.'): ProjectRecord {
  return {
    id: 'p1',
    name: 'Test Project',
    instructions,
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeSource(overrides: Partial<SourceRecord>): SourceRecord {
  return {
    id: 's1',
    projectId: 'p1',
    name: 'doc.md',
    category: 'core_doc',
    kind: 'text',
    mimeType: 'text/markdown',
    size: 10,
    enabled: true,
    extractedText: 'Sample content',
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

describe('bundler', () => {
  it('compiles instructions, enabled core docs, and checkpoints deterministically with XML tags', () => {
    const project = makeProject();
    const sources: SourceRecord[] = [
      makeSource({ id: 'd2', name: 'B_SPEC.md', extractedText: 'Spec B', createdAt: 20 }),
      makeSource({ id: 'd1', name: 'A"INTRO.md', extractedText: 'Intro A', createdAt: 10 }),
      makeSource({ id: 'd3', name: 'DISABLED.md', extractedText: 'Should skip', enabled: false, createdAt: 5 }),
      makeSource({ id: 'c1', name: 'CHK_OLD.md', category: 'checkpoint', extractedText: 'Old', createdAt: 30 }),
      makeSource({ id: 'c2', name: 'CHK_NEW.md', category: 'checkpoint', extractedText: 'New', createdAt: 40 }),
      makeSource({
        id: 'b1',
        name: 'diagram.png',
        kind: 'binary',
        mimeType: 'image/png',
        extractedText: '',
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        createdAt: 50,
      }),
    ];

    const compiled = compileProjectContext(project, sources, 10);

    expect(compiled.bundleFilename).toBe(BUNDLE_FILENAME);
    expect(compiled.hasBundle).toBe(true);
    expect(compiled.activeBinarySources.map((b) => b.name)).toEqual(['diagram.png']);
    expect(compiled.totalAttachmentCount).toBe(2); // 1 bundle + 1 png
    expect(compiled.exceedsAttachmentCap).toBe(false);

    // Order & escaping checks.
    const md = compiled.bundleMarkdown;
    expect(md).toContain('<project_instructions>\nAlways answer concisely in Vietnamese.\n</project_instructions>');
    expect(md).toContain('<core_document name="A&quot;INTRO.md">\nIntro A\n</core_document>');
    expect(md).toContain('<core_document name="B_SPEC.md">\nSpec B\n</core_document>');
    expect(md).not.toContain('DISABLED.md');
    expect(md).toContain('<checkpoint name="CHK_OLD.md" status="archived_enabled">\nOld\n</checkpoint>');
    expect(md).toContain('<checkpoint name="CHK_NEW.md" status="current_state">\nNew\n</checkpoint>');
    expect(md.indexOf('A&quot;INTRO.md')).toBeLessThan(md.indexOf('B_SPEC.md'));
    expect(md.indexOf('B_SPEC.md')).toBeLessThan(md.indexOf('CHK_OLD.md'));
    expect(md.indexOf('CHK_OLD.md')).toBeLessThan(md.indexOf('CHK_NEW.md'));
  });

  it('flags attachment cap overflow and size warnings accurately', () => {
    const project = makeProject('Big context');
    const sources: SourceRecord[] = [
      makeSource({ id: 'big', name: 'big.txt', extractedText: 'a'.repeat(130_000), createdAt: 1 }),
      makeSource({ id: 'img1', name: '1.png', kind: 'binary', mimeType: 'image/png', extractedText: '', createdAt: 2 }),
      makeSource({ id: 'img2', name: '2.png', kind: 'binary', mimeType: 'image/png', extractedText: '', createdAt: 3 }),
    ];

    const compiled = compileProjectContext(project, sources, 2);
    expect(compiled.sizeWarningLevel).toBe('warn');
    expect(compiled.totalAttachmentCount).toBe(3); // 1 bundle + 2 images
    expect(compiled.exceedsAttachmentCap).toBe(true);
    expect(compiled.estimatedTokens).toBeGreaterThan(30_000);
  });

  it('handles empty instructions and no active text sources cleanly', () => {
    const project = makeProject('   ');
    const compiled = compileProjectContext(project, [], 10);
    expect(compiled.hasBundle).toBe(false);
    expect(compiled.bundleMarkdown).toBe('');
    expect(compiled.totalAttachmentCount).toBe(0);
    expect(compiled.totalChars).toBe(0);
  });

  it('serializes bundle (utf-8) and binary blobs (base64)', async () => {
    const project = makeProject('Rules');
    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    const sources: SourceRecord[] = [
      makeSource({
        id: 'bin',
        name: 'icon.png',
        kind: 'binary',
        mimeType: 'image/png',
        extractedText: '',
        blob: new Blob([pngBytes], { type: 'image/png' }),
      }),
    ];

    const compiled = compileProjectContext(project, sources, 10);
    const serialized = await serializeCompiledContext(compiled);

    expect(serialized).toHaveLength(2);
    expect(serialized[0].name).toBe(BUNDLE_FILENAME);
    expect(serialized[0].encoding).toBe('utf-8');
    expect(serialized[1].name).toBe('icon.png');
    expect(serialized[1].encoding).toBe('base64');
    expect(atob(serialized[1].content)).toBe(String.fromCharCode(...pngBytes));
  });
});
