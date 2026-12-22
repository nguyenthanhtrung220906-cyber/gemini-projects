import type { ProjectRecord, SourceRecord } from '../db/database';
import type { SerializedContextFile } from '../shared/types';

export const BUNDLE_FILENAME = 'PROJECT_CONTEXT_BUNDLE.md';
export const MAX_SHARD_BYTES = 160 * 1024; // 160 KB exact UTF-8 byte cap per shard
export const WARN_CHAR_THRESHOLD = 120_000;
export const HIGH_CHAR_THRESHOLD = 400_000;

const UTF8_ENCODER = new TextEncoder();
const MAX_SHARD_HEADER_RESERVE_BYTES = utf8ByteLength(
  '<!-- Gemini Projects Context Bundle — Part 99/99 -->\n\n',
);
const MIN_REMAINING_FOR_SPLIT_START_BYTES = 16 * 1024;

export type SizeWarningLevel = 'none' | 'warn' | 'high';

export interface BundleShard {
  index: number; // 1-based
  total: number;
  filename: string;
  markdown: string;
  bytes: number;
  chars: number;
}

export interface CompiledProjectContext {
  bundleFilename: string;
  bundleMarkdown: string;
  bundleShards: BundleShard[];
  isSharded: boolean;
  hasBundle: boolean;
  bundleBytes: number;
  activeTextSources: SourceRecord[];
  activeBinarySources: SourceRecord[];
  totalActiveFiles: number;
  totalChars: number;
  estimatedTokens: number;
  sizeWarningLevel: SizeWarningLevel;
  totalAttachmentCount: number;
  maxAttachments: number;
  exceedsAttachmentCap: boolean;
}

interface ContextBlockItem {
  tag: 'project_instructions' | 'checkpoint' | 'core_document';
  attrs: string;
  body: string;
}

export function utf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).length;
}

export function formatShardFilename(index: number): string {
  const padded = String(index).padStart(2, '0');
  return `PROJECT_CONTEXT_${padded}.md`;
}

export function formatShardHeader(index: number, total: number): string {
  return `<!-- Gemini Projects Context Bundle — Part ${index}/${total} -->`;
}

/**
 * UTF-8-aware token estimator tuned for Vietnamese + technical Markdown.
 * - Pure ASCII averages ~3.5 chars/token.
 * - Vietnamese diacritics (2-3 UTF-8 bytes/char) naturally pull the estimate
 *   to ~2.5-2.8 chars/token without scanning characters twice.
 */
export function estimateTokens(text: string, utf8Bytes = utf8ByteLength(text)): number {
  if (!text) return 0;
  const chars = text.length;
  const extraBytes = Math.max(0, utf8Bytes - chars);
  return Math.ceil((chars + extraBytes * 1.4) / 3.5);
}

/**
 * Lossless whitespace hygiene outside fenced code blocks:
 * - Normalizes CRLF/CR to LF.
 * - Trims trailing spaces/tabs per line outside fenced code blocks.
 * - Collapses 3+ consecutive newlines (\n{3,}) to \n\n outside fenced code blocks.
 * - Preserves everything inside fenced code blocks (``` or ~~~) verbatim.
 */
export function cleanWhitespaceOutsideFences(raw: string): string {
  if (!raw) return '';
  const normalized = raw.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const out: string[] = [];

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let consecutiveBlankLines = 0;

  for (const line of lines) {
    if (fenceChar === null) {
      const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        fenceChar = marker[0] as '`' | '~';
        fenceLen = marker.length;
        consecutiveBlankLines = 0;
        out.push(line);
        continue;
      }

      const trimmedRight = line.replace(/[ \t]+$/g, '');
      if (trimmedRight.length === 0) {
        consecutiveBlankLines += 1;
        if (consecutiveBlankLines <= 1) {
          out.push('');
        }
      } else {
        consecutiveBlankLines = 0;
        out.push(trimmedRight);
      }
    } else {
      out.push(line);
      const closeRegex = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRegex.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }

  // Trim trailing blank lines at the very end of the document.
  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  return out.join('\n');
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function compareDeterministic(a: SourceRecord, b: SourceRecord): number {
  return a.createdAt - b.createdAt || a.name.localeCompare(b.name);
}

function renderXmlBlock(item: ContextBlockItem, partAttr?: string): string {
  const attrs = `${item.attrs}${partAttr ? ` part="${partAttr}"` : ''}`;
  return `<${item.tag}${attrs}>\n${item.body}\n</${item.tag}>`;
}

function renderXmlBlockWithBody(item: ContextBlockItem, body: string, partAttr?: string): string {
  const attrs = `${item.attrs}${partAttr ? ` part="${partAttr}"` : ''}`;
  return `<${item.tag}${attrs}>\n${body}\n</${item.tag}>`;
}

function xmlWrapperReserveBytes(item: ContextBlockItem): number {
  return utf8ByteLength(`<${item.tag}${item.attrs} part="99/99">\n\n</${item.tag}>`);
}

interface TextUnit {
  text: string;
  bytes: number;
  isHeading: boolean;
  isBlank: boolean;
  isFenceBlock: boolean;
}

/**
 * Splits a single oversized line strictly on UTF-8 code-point boundaries (never mid-codepoint),
 * preferring whitespace breaks when available.
 */
function splitOversizedLineByUtf8Bytes(line: string, maxBytes: number): string[] {
  const safeMax = Math.max(64, maxBytes);
  if (utf8ByteLength(line) <= safeMax) {
    return [line];
  }

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  let lastSpaceIndex = -1;

  for (const ch of line) {
    const chBytes = utf8ByteLength(ch);
    if (currentBytes + chBytes > safeMax && current.length > 0) {
      if (lastSpaceIndex > current.length * 0.5) {
        const left = current.slice(0, lastSpaceIndex);
        const right = current.slice(lastSpaceIndex + 1);
        chunks.push(left);
        current = right;
        currentBytes = utf8ByteLength(current);
        lastSpaceIndex = current.lastIndexOf(' ');
        // Re-check if adding ch still overflows
        if (currentBytes + chBytes > safeMax && current.length > 0) {
          chunks.push(current);
          current = '';
          currentBytes = 0;
          lastSpaceIndex = -1;
        }
      } else {
        chunks.push(current);
        current = '';
        currentBytes = 0;
        lastSpaceIndex = -1;
      }
    }

    current += ch;
    currentBytes += chBytes;
    if (ch === ' ') {
      lastSpaceIndex = current.length - 1;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Tokenizes Markdown text into lines while keeping complete fenced code blocks
 * grouped as atomic units whenever they fit within maxUnitBytes.
 */
function tokenizeMarkdownUnits(text: string, maxUnitBytes: number): TextUnit[] {
  const lines = text.split('\n');
  const units: TextUnit[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})/);

    if (openMatch) {
      const marker = openMatch[1];
      const fenceChar = marker[0];
      const fenceLen = marker.length;
      const closeRegex = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);

      let j = i + 1;
      while (j < lines.length && !closeRegex.test(lines[j])) {
        j += 1;
      }
      const endIdx = j < lines.length ? j : lines.length - 1;
      const blockText = lines.slice(i, endIdx + 1).join('\n');
      const blockBytes = utf8ByteLength(blockText);

      if (blockBytes <= maxUnitBytes) {
        units.push({
          text: blockText,
          bytes: blockBytes,
          isHeading: false,
          isBlank: false,
          isFenceBlock: true,
        });
        i = endIdx + 1;
        continue;
      }

      // Extremely rare: single fenced code block exceeds shard budget; fall back to line units.
      for (let k = i; k <= endIdx; k += 1) {
        const subLines = splitOversizedLineByUtf8Bytes(lines[k], maxUnitBytes);
        for (const sub of subLines) {
          units.push({
            text: sub,
            bytes: utf8ByteLength(sub),
            isHeading: false,
            isBlank: sub.length === 0,
            isFenceBlock: false,
          });
        }
      }
      i = endIdx + 1;
      continue;
    }

    const lineBytes = utf8ByteLength(line);
    if (lineBytes > maxUnitBytes) {
      const subLines = splitOversizedLineByUtf8Bytes(line, maxUnitBytes);
      for (const sub of subLines) {
        units.push({
          text: sub,
          bytes: utf8ByteLength(sub),
          isHeading: /^#{1,6} /.test(sub),
          isBlank: sub.length === 0,
          isFenceBlock: false,
        });
      }
    } else {
      units.push({
        text: line,
        bytes: lineBytes,
        isHeading: /^#{1,6} /.test(line),
        isBlank: line.length === 0,
        isFenceBlock: false,
      });
    }
    i += 1;
  }

  return units;
}

/**
 * Splits oversized Markdown content cleanly at:
 * 1. Markdown heading boundaries (^#{1,6} )
 * 2. Paragraph boundaries (blank lines / \n\n)
 * 3. Line boundaries (\n)
 * Never splits mid-line (unless a single line itself exceeds maxBytes) and never
 * splits inside fenced code blocks when the code block fits in a shard.
 */
export function splitMarkdownByByteBudget(
  text: string,
  firstChunkBudget: number,
  nextChunkBudget: number = firstChunkBudget,
): string[] {
  const safeFirst = Math.max(256, firstChunkBudget);
  const safeNext = Math.max(256, nextChunkBudget);

  if (utf8ByteLength(text) <= safeFirst) {
    return [text];
  }

  const units = tokenizeMarkdownUnits(text, safeNext);
  const chunks: string[] = [];

  let cursor = 0;
  while (cursor < units.length) {
    const budget = chunks.length === 0 ? safeFirst : safeNext;
    let end = cursor;
    let accBytes = 0;

    let bestHeadingSplit = -1;
    let bestParagraphSplit = -1;

    while (end < units.length) {
      const unit = units[end];
      const addedBytes = end === cursor ? unit.bytes : 1 + unit.bytes;

      if (accBytes + addedBytes > budget) {
        break;
      }

      // Record preferred clean split points after we have filled a reasonable portion of the shard.
      if (end > cursor) {
        if (unit.isHeading && accBytes >= budget * 0.45) {
          bestHeadingSplit = end;
        }
        if (unit.isBlank && accBytes >= budget * 0.45) {
          bestParagraphSplit = end;
        }
      }

      accBytes += addedBytes;
      end += 1;
    }

    // If the entire remainder fits in this shard, take it all.
    if (end >= units.length) {
      const sliceText = units
        .slice(cursor)
        .map((u) => u.text)
        .join('\n');
      if (sliceText.length > 0) {
        chunks.push(sliceText);
      }
      break;
    }

    // If the very first unit exceeds a tighter firstChunkBudget (e.g. a large fenced code block),
    // split it by lines only if it also exceeds safeNext; otherwise fall back to line splitting for this unit.
    if (end === cursor) {
      const oversizedUnit = units[cursor];
      if (oversizedUnit.bytes > budget) {
        const fallbackUnits = tokenizeMarkdownUnits(oversizedUnit.text, budget);
        units.splice(cursor, 1, ...fallbackUnits);
        continue;
      }
      end = cursor + 1;
    }

    let splitAt = end;
    let skipSeparatorBlank = false;

    if (bestHeadingSplit > cursor) {
      splitAt = bestHeadingSplit;
      // If the unit immediately before the heading is a blank line, drop that trailing blank separator cleanly.
      if (splitAt - 1 > cursor && units[splitAt - 1].isBlank) {
        splitAt -= 1;
        skipSeparatorBlank = true;
      }
    } else if (bestParagraphSplit > cursor) {
      splitAt = bestParagraphSplit;
      skipSeparatorBlank = true;
    }

    const chunkText = units
      .slice(cursor, splitAt)
      .map((u) => u.text)
      .join('\n');
    chunks.push(chunkText);

    cursor = skipSeparatorBlank ? splitAt + 1 : splitAt;
    // Skip redundant leading blank lines at the start of the next chunk if we split on a blank separator.
    while (skipSeparatorBlank && cursor < units.length && units[cursor].isBlank) {
      cursor += 1;
    }
  }

  return chunks;
}

/**
 * Packs logical context items into shards strictly <= maxShardBytes (exact UTF-8 bytes).
 * - If total <= maxShardBytes: 1 shard named PROJECT_CONTEXT_BUNDLE.md (backward compatible).
 * - If total > maxShardBytes: N shards named PROJECT_CONTEXT_01.md .. PROJECT_CONTEXT_0N.md
 *   with a 1-line header at the top of each shard.
 */
function buildBundleShards(
  items: ContextBlockItem[],
  maxShardBytes = MAX_SHARD_BYTES,
): { shards: BundleShard[]; fullMarkdown: string } {
  if (items.length === 0) {
    return { shards: [], fullMarkdown: '' };
  }

  const singleBlocks = items.map((item) => renderXmlBlock(item));
  const fullMarkdown = singleBlocks.join('\n\n');
  const fullBytes = utf8ByteLength(fullMarkdown);

  if (fullBytes <= maxShardBytes) {
    return {
      fullMarkdown,
      shards: [
        {
          index: 1,
          total: 1,
          filename: BUNDLE_FILENAME,
          markdown: fullMarkdown,
          bytes: fullBytes,
          chars: fullMarkdown.length,
        },
      ],
    };
  }

  const shardBodyBudget = Math.max(1024, maxShardBytes - MAX_SHARD_HEADER_RESERVE_BYTES);
  const rawShardBodies: string[] = [];

  let currentBlocks: string[] = [];
  let currentBytes = 0;

  const flushCurrent = () => {
    if (currentBlocks.length > 0) {
      rawShardBodies.push(currentBlocks.join('\n\n'));
      currentBlocks = [];
      currentBytes = 0;
    }
  };

  for (const item of items) {
    const wholeBlock = renderXmlBlock(item);
    const wholeBytes = utf8ByteLength(wholeBlock);

    if (wholeBytes <= shardBodyBudget) {
      if (currentBlocks.length === 0) {
        currentBlocks.push(wholeBlock);
        currentBytes = wholeBytes;
      } else if (currentBytes + 2 + wholeBytes <= shardBodyBudget) {
        currentBlocks.push(wholeBlock);
        currentBytes += 2 + wholeBytes;
      } else {
        flushCurrent();
        currentBlocks.push(wholeBlock);
        currentBytes = wholeBytes;
      }
      continue;
    }

    // Oversized single document: split cleanly at heading / paragraph / line boundaries.
    const wrapperBytes = xmlWrapperReserveBytes(item);
    const fullChunkBudget = Math.max(256, shardBodyBudget - wrapperBytes);

    let firstChunkBudget = fullChunkBudget;
    if (currentBlocks.length > 0) {
      const remaining = shardBodyBudget - currentBytes - 2;
      if (remaining >= wrapperBytes + MIN_REMAINING_FOR_SPLIT_START_BYTES) {
        firstChunkBudget = remaining - wrapperBytes;
      } else {
        flushCurrent();
      }
    }

    const bodyChunks = splitMarkdownByByteBudget(item.body, firstChunkBudget, fullChunkBudget);
    const totalParts = bodyChunks.length;

    bodyChunks.forEach((chunkBody, idx) => {
      const partLabel = totalParts > 1 ? `${idx + 1}/${totalParts}` : undefined;
      const chunkBlock = renderXmlBlockWithBody(item, chunkBody, partLabel);
      const chunkBlockBytes = utf8ByteLength(chunkBlock);

      if (idx === 0 && currentBlocks.length > 0) {
        if (currentBytes + 2 + chunkBlockBytes <= shardBodyBudget) {
          currentBlocks.push(chunkBlock);
          currentBytes += 2 + chunkBlockBytes;
        } else {
          flushCurrent();
          currentBlocks.push(chunkBlock);
          currentBytes = chunkBlockBytes;
        }
        if (totalParts > 1) {
          flushCurrent();
        }
      } else if (idx < totalParts - 1) {
        flushCurrent();
        rawShardBodies.push(chunkBlock);
      } else {
        flushCurrent();
        currentBlocks.push(chunkBlock);
        currentBytes = chunkBlockBytes;
      }
    });
  }

  flushCurrent();

  const total = rawShardBodies.length;
  const shards: BundleShard[] = rawShardBodies.map((body, idx) => {
    const partIndex = idx + 1;
    const header = formatShardHeader(partIndex, total);
    const markdown = `${header}\n\n${body}`;
    return {
      index: partIndex,
      total,
      filename: formatShardFilename(partIndex),
      markdown,
      bytes: utf8ByteLength(markdown),
      chars: markdown.length,
    };
  });

  return { shards, fullMarkdown };
}

/**
 * Deterministically compiles Project Instructions + active Checkpoints + enabled Core Docs
 * in strict Priority-First order, applying lossless whitespace hygiene outside fenced code
 * blocks and automatically sharding into <= 160 KB UTF-8 files when needed.
 *
 * Priority-First Order:
 * 1. <project_instructions> (if non-empty)
 * 2. Active <checkpoint ... status="current_state"> (latest enabled checkpoint first)
 * 3. Active <core_document ...> items
 * 4. Any manually re-enabled older checkpoints (status="archived_enabled")
 */
export function compileProjectContext(
  project: ProjectRecord,
  sources: SourceRecord[],
  maxAttachments = 10,
  maxShardBytes = MAX_SHARD_BYTES,
): CompiledProjectContext {
  const safeCap = Math.max(1, Math.floor(maxAttachments));
  const enabled = sources.filter((s) => s.enabled);

  const activeTextSources = enabled
    .filter((s) => s.kind === 'text' || s.kind === 'docx')
    .sort(compareDeterministic);

  const activeCoreDocs = activeTextSources.filter((s) => s.category === 'core_doc');
  const activeCheckpoints = activeTextSources.filter((s) => s.category === 'checkpoint');

  const activeBinarySources = enabled
    .filter((s) => s.kind === 'binary')
    .sort(compareDeterministic);

  const items: ContextBlockItem[] = [];

  // 1. Project Instructions (highest priority)
  const cleanedInstructions = cleanWhitespaceOutsideFences(project.instructions).trim();
  if (cleanedInstructions) {
    items.push({
      tag: 'project_instructions',
      attrs: '',
      body: cleanedInstructions,
    });
  }

  // 2. Latest active checkpoint (current_state) immediately after instructions
  const latestCheckpoint =
    activeCheckpoints.length > 0 ? activeCheckpoints[activeCheckpoints.length - 1] : null;
  const archivedEnabledCheckpoints =
    activeCheckpoints.length > 1 ? activeCheckpoints.slice(0, -1) : [];

  if (latestCheckpoint) {
    items.push({
      tag: 'checkpoint',
      attrs: ` name="${escapeXmlAttr(latestCheckpoint.name)}" status="current_state"`,
      body: cleanWhitespaceOutsideFences(latestCheckpoint.extractedText),
    });
  }

  // 3. Enabled core documents
  for (const doc of activeCoreDocs) {
    items.push({
      tag: 'core_document',
      attrs: ` name="${escapeXmlAttr(doc.name)}"`,
      body: cleanWhitespaceOutsideFences(doc.extractedText),
    });
  }

  // 4. Any manually re-enabled older checkpoints
  for (const chk of archivedEnabledCheckpoints) {
    items.push({
      tag: 'checkpoint',
      attrs: ` name="${escapeXmlAttr(chk.name)}" status="archived_enabled"`,
      body: cleanWhitespaceOutsideFences(chk.extractedText),
    });
  }

  const { shards, fullMarkdown } = buildBundleShards(items, maxShardBytes);
  const hasBundle = shards.length > 0;
  const isSharded = shards.length > 1;
  const bundleBytes = shards.reduce((sum, s) => sum + s.bytes, 0);
  const totalChars = shards.reduce((sum, s) => sum + s.chars, 0);
  const estimatedTokens = hasBundle
    ? estimateTokens(
        shards.map((s) => s.markdown).join('\n'),
        bundleBytes,
      )
    : 0;

  let sizeWarningLevel: SizeWarningLevel = 'none';
  if (totalChars >= HIGH_CHAR_THRESHOLD) {
    sizeWarningLevel = 'high';
  } else if (totalChars >= WARN_CHAR_THRESHOLD) {
    sizeWarningLevel = 'warn';
  }

  const totalAttachmentCount = shards.length + activeBinarySources.length;

  return {
    bundleFilename: shards[0]?.filename ?? BUNDLE_FILENAME,
    bundleMarkdown: fullMarkdown,
    bundleShards: shards,
    isSharded,
    hasBundle,
    bundleBytes,
    activeTextSources,
    activeBinarySources,
    totalActiveFiles: activeTextSources.length + activeBinarySources.length,
    totalChars,
    estimatedTokens,
    sizeWarningLevel,
    totalAttachmentCount,
    maxAttachments: safeCap,
    exceedsAttachmentCap: totalAttachmentCount > safeCap,
  };
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsArrayBuffer(blob);
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Serializes all compiled bundle shards + active binary attachments into IPC-safe payloads
 * for sending from the Side Panel to the Background Service Worker & Content Script.
 */
export async function serializeCompiledContext(
  compiled: CompiledProjectContext,
): Promise<SerializedContextFile[]> {
  const files: SerializedContextFile[] = [];

  for (const shard of compiled.bundleShards) {
    files.push({
      name: shard.filename,
      mimeType: 'text/markdown;charset=utf-8',
      content: shard.markdown,
      encoding: 'utf-8',
    });
  }

  for (const bin of compiled.activeBinarySources) {
    if (!bin.blob) {
      continue;
    }
    const buffer = await readBlobAsArrayBuffer(bin.blob);
    files.push({
      name: bin.name,
      mimeType: bin.mimeType || 'application/octet-stream',
      content: arrayBufferToBase64(buffer),
      encoding: 'base64',
    });
  }

  return files;
}
