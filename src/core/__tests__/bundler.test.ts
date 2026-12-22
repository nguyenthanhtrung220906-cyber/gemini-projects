import { describe, expect, it } from 'vitest';
import type { ProjectRecord, SourceRecord } from '../../db/database';
import {
  BUNDLE_FILENAME,
  cleanWhitespaceOutsideFences,
  compileProjectContext,
  estimateTokens,
  MAX_SHARD_BYTES,
  serializeCompiledContext,
  utf8ByteLength,
} from '../bundler';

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
  it('compiles in Priority-First order (instructions -> current_state checkpoint -> core docs -> archived checkpoints)', () => {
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
    expect(compiled.isSharded).toBe(false);
    expect(compiled.bundleShards).toHaveLength(1);
    expect(compiled.bundleShards[0].filename).toBe(BUNDLE_FILENAME);
    expect(compiled.hasBundle).toBe(true);
    expect(compiled.activeBinarySources.map((b) => b.name)).toEqual(['diagram.png']);
    expect(compiled.totalAttachmentCount).toBe(2); // 1 bundle + 1 png
    expect(compiled.exceedsAttachmentCap).toBe(false);

    // Priority-First ordering & XML attribute escaping checks.
    const md = compiled.bundleMarkdown;
    expect(md).toContain('<project_instructions>\nAlways answer concisely in Vietnamese.\n</project_instructions>');
    expect(md).toContain('<checkpoint name="CHK_NEW.md" status="current_state">\nNew\n</checkpoint>');
    expect(md).toContain('<core_document name="A&quot;INTRO.md">\nIntro A\n</core_document>');
    expect(md).toContain('<core_document name="B_SPEC.md">\nSpec B\n</core_document>');
    expect(md).toContain('<checkpoint name="CHK_OLD.md" status="archived_enabled">\nOld\n</checkpoint>');
    expect(md).not.toContain('DISABLED.md');

    const idxInst = md.indexOf('<project_instructions>');
    const idxCurrentChk = md.indexOf('CHK_NEW.md');
    const idxDocA = md.indexOf('A&quot;INTRO.md');
    const idxDocB = md.indexOf('B_SPEC.md');
    const idxOldChk = md.indexOf('CHK_OLD.md');

    expect(idxInst).toBeLessThan(idxCurrentChk);
    expect(idxCurrentChk).toBeLessThan(idxDocA);
    expect(idxDocA).toBeLessThan(idxDocB);
    expect(idxDocB).toBeLessThan(idxOldChk);
  });

  it('applies lossless whitespace hygiene outside fenced code blocks while preserving fences verbatim', () => {
    const raw = [
      'Line one   ',
      '',
      '',
      '',
      'Line two\t\t',
      '',
      '```ts',
      'const a = 1;   ',
      '',
      '',
      '',
      'const b = 2;  ',
      '```',
      '',
      '',
      '',
      'After fence   ',
      '',
      '',
    ].join('\n');

    const cleaned = cleanWhitespaceOutsideFences(raw);
    expect(cleaned).toBe(
      [
        'Line one',
        '',
        'Line two',
        '',
        '```ts',
        'const a = 1;   ',
        '',
        '',
        '',
        'const b = 2;  ',
        '```',
        '',
        'After fence',
      ].join('\n'),
    );
  });

  it('keeps single PROJECT_CONTEXT_BUNDLE.md when UTF-8 size is <= 250 KB', () => {
    const project = makeProject('Rules');
    // ~230 KB of Vietnamese UTF-8 text (above old 160 KB, safely under 250 KB cap).
    const vnLine = 'Lập trình mạng: giao thức TCP/IP và kiểm soát tắc nghẽn.\n';
    const text = vnLine.repeat(3100);
    expect(utf8ByteLength(text)).toBeGreaterThan(200 * 1024);
    expect(utf8ByteLength(text)).toBeLessThan(MAX_SHARD_BYTES - 1024);

    const compiled = compileProjectContext(project, [makeSource({ name: 'vn.md', extractedText: text })], 10);
    expect(compiled.isSharded).toBe(false);
    expect(compiled.bundleShards).toHaveLength(1);
    expect(compiled.bundleFilename).toBe(BUNDLE_FILENAME);
    expect(compiled.bundleShards[0].bytes).toBeLessThanOrEqual(MAX_SHARD_BYTES);
    expect(compiled.bundleShards[0].markdown).not.toContain('<!-- Gemini Projects Context Bundle');
  });

  it('auto-shards > 250 KB UTF-8 bundles into PROJECT_CONTEXT_0x.md with every shard <= 250 KB UTF-8 bytes (~390 KB -> 2 shards)', () => {
    const project = makeProject('Hướng dẫn môn Lập Trình Mạng.');
    const vnParagraph =
      'Tầng giao vận TCP đảm bảo truyền dữ liệu tin cậy theo thứ tự với cơ chế bắt tay ba bước và cửa sổ trượt.\n\n';
    // Create 5 Vietnamese docs (~78 KB UTF-8 each -> ~390 KB total -> exactly 2 shards)
    const docs: SourceRecord[] = Array.from({ length: 5 }, (_, i) =>
      makeSource({
        id: `doc-${i + 1}`,
        name: `CHUONG_0${i + 1}.md`,
        extractedText: `# Chương ${i + 1}\n\n` + vnParagraph.repeat(550) + `FINAL_MARKER_${i + 1}`,
        createdAt: (i + 1) * 10,
      }),
    );

    const compiled = compileProjectContext(project, docs, 10);

    expect(compiled.isSharded).toBe(true);
    expect(compiled.bundleShards).toHaveLength(2);
    expect(compiled.bundleBytes).toBeGreaterThan(360 * 1024);
    expect(compiled.bundleBytes).toBeLessThan(430 * 1024);
    expect(compiled.totalAttachmentCount).toBe(2);

    compiled.bundleShards.forEach((shard, idx) => {
      const part = idx + 1;
      expect(shard.filename).toBe(`PROJECT_CONTEXT_0${part}.md`);
      expect(shard.markdown.startsWith(`<!-- Gemini Projects Context Bundle — Part ${part}/${compiled.bundleShards.length} -->`)).toBe(true);
      expect(utf8ByteLength(shard.markdown)).toBe(shard.bytes);
      expect(shard.bytes).toBeLessThanOrEqual(MAX_SHARD_BYTES);
    });

    // Verify all 5 final markers exist across shards in exact order (lossless).
    const joined = compiled.bundleShards.map((s) => s.markdown).join('\n');
    for (let i = 1; i <= 5; i++) {
      expect(joined).toContain(`FINAL_MARKER_${i}`);
    }
  });

  it('splits an oversized single document cleanly at headings/paragraphs without breaking fenced code blocks and preserves all content', () => {
    const project = makeProject('System prompt');
    const sections: string[] = [];
    for (let i = 1; i <= 25; i++) {
      const codeBlock = [
        '```c',
        `// Section ${i} socket server`,
        `int handle_section_${i}(int fd) {`,
        `  return fd + ${i};`,
        '}',
        '```',
      ].join('\n');
      const body = `Đoạn văn bản tiếng Việt chi tiết cho mục §${i}.1 và §${i}.2 về lập trình socket và đa luồng.\n\n`.repeat(
        200,
      );
      sections.push(`## Mục §${i} — Kiến thức trọng tâm\n\n${body}${codeBlock}\n\nDòng chốt §${i}.4`);
    }
    const oversizedDoc = sections.join('\n\n');
    expect(utf8ByteLength(oversizedDoc)).toBeGreaterThan(MAX_SHARD_BYTES * 2);

    const compiled = compileProjectContext(
      project,
      [makeSource({ id: 'master', name: 'MASTER_CONTEXT.md', extractedText: oversizedDoc, createdAt: 10 })],
      10,
    );

    expect(compiled.isSharded).toBe(true);
    expect(compiled.bundleShards.length).toBeGreaterThanOrEqual(2);

    const extractedBodies: string[] = [];
    for (const shard of compiled.bundleShards) {
      expect(shard.bytes).toBeLessThanOrEqual(MAX_SHARD_BYTES);

      // Every shard must have balanced ``` fences (never split inside a fenced code block!).
      const fenceMatches = shard.markdown.match(/^```/gm) ?? [];
      expect(fenceMatches.length % 2).toBe(0);

      // Collect inner content of split core_document parts.
      const match = shard.markdown.match(
        /<core_document name="MASTER_CONTEXT\.md" part="(\d+)\/(\d+)">\n([\s\S]*?)\n<\/core_document>/,
      );
      if (match) {
        extractedBodies.push(match[3]);
      }
    }

    expect(extractedBodies.length).toBeGreaterThanOrEqual(2);
    // Verify lossless content reassembly: every single section heading, code block, and §k.4 marker is preserved.
    const reassembled = extractedBodies.join('\n\n');
    for (let i = 1; i <= 25; i++) {
      expect(reassembled).toContain(`## Mục §${i} — Kiến thức trọng tâm`);
      expect(reassembled).toContain(`int handle_section_${i}(int fd)`);
      expect(reassembled).toContain(`Dòng chốt §${i}.4`);
    }
  });

  it('flags attachment cap overflow (> 10 total shards + binaries) without dropping files or violating 250 KB cap', async () => {
    const project = makeProject('Big context');
    const vnBlock = 'Nội dung ngữ cảnh tiếng Việt rất dài cho dự án kỹ thuật.\n'.repeat(3000);
    const sources: SourceRecord[] = [
      makeSource({ id: 'big1', name: 'big1.md', extractedText: vnBlock, createdAt: 1 }),
      makeSource({ id: 'big2', name: 'big2.md', extractedText: vnBlock, createdAt: 2 }),
      ...Array.from({ length: 9 }, (_, i) =>
        makeSource({
          id: `img-${i}`,
          name: `img_${i}.png`,
          kind: 'binary',
          mimeType: 'image/png',
          extractedText: '',
          blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
          createdAt: 10 + i,
        }),
      ),
    ];

    const compiled = compileProjectContext(project, sources, 10);
    expect(compiled.bundleShards.length).toBeGreaterThanOrEqual(2);
    expect(compiled.totalAttachmentCount).toBe(compiled.bundleShards.length + 9);
    expect(compiled.exceedsAttachmentCap).toBe(true);

    // Every shard still strictly obeys MAX_SHARD_BYTES and nothing is silently dropped on serialize.
    for (const shard of compiled.bundleShards) {
      expect(shard.bytes).toBeLessThanOrEqual(MAX_SHARD_BYTES);
    }
    const serialized = await serializeCompiledContext(compiled);
    expect(serialized).toHaveLength(compiled.bundleShards.length + 9);
  });

  it('estimates Vietnamese tokens higher than pure ASCII for the same character count', () => {
    const ascii = 'a'.repeat(1000);
    const vietnamese = 'Tiếng Việt có dấu rất phong phú và rõ ràng. '.repeat(23).slice(0, 1000);
    expect(estimateTokens(vietnamese)).toBeGreaterThan(estimateTokens(ascii));
    // Roughly ~2.5-3.0 chars/token for Vietnamese prose.
    expect(estimateTokens(vietnamese)).toBeGreaterThan(330);
    expect(estimateTokens(vietnamese)).toBeLessThan(450);
  });

  it('handles empty instructions and no active text sources cleanly', () => {
    const project = makeProject('   ');
    const compiled = compileProjectContext(project, [], 10);
    expect(compiled.hasBundle).toBe(false);
    expect(compiled.isSharded).toBe(false);
    expect(compiled.bundleShards).toEqual([]);
    expect(compiled.bundleMarkdown).toBe('');
    expect(compiled.totalAttachmentCount).toBe(0);
    expect(compiled.totalChars).toBe(0);
    expect(compiled.estimatedTokens).toBe(0);
  });

  it('serializes multi-shard bundles (utf-8) and binary blobs (base64)', async () => {
    const project = makeProject('Rules');
    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    const bigText = 'Line of context data.\n'.repeat(15_000); // ~330 KB -> 2 shards (<= 250 KB each)
    const sources: SourceRecord[] = [
      makeSource({ id: 'txt', name: 'big.md', extractedText: bigText, createdAt: 1 }),
      makeSource({
        id: 'bin',
        name: 'icon.png',
        kind: 'binary',
        mimeType: 'image/png',
        extractedText: '',
        blob: new Blob([pngBytes], { type: 'image/png' }),
        createdAt: 2,
      }),
    ];

    const compiled = compileProjectContext(project, sources, 10);
    const serialized = await serializeCompiledContext(compiled);

    expect(compiled.bundleShards).toHaveLength(2);
    expect(serialized).toHaveLength(3);
    expect(serialized[0].name).toBe('PROJECT_CONTEXT_01.md');
    expect(serialized[0].encoding).toBe('utf-8');
    expect(serialized[1].name).toBe('PROJECT_CONTEXT_02.md');
    expect(serialized[1].encoding).toBe('utf-8');
    expect(serialized[2].name).toBe('icon.png');
    expect(serialized[2].encoding).toBe('base64');
    expect(atob(serialized[2].content)).toBe(String.fromCharCode(...pngBytes));
  });
});
