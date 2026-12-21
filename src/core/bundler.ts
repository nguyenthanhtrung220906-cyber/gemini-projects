import type { ProjectRecord, SourceRecord } from '../db/database';
import type { SerializedContextFile } from '../shared/types';

export const BUNDLE_FILENAME = 'PROJECT_CONTEXT_BUNDLE.md';
export const WARN_CHAR_THRESHOLD = 120_000;
export const HIGH_CHAR_THRESHOLD = 400_000;

export type SizeWarningLevel = 'none' | 'warn' | 'high';

export interface CompiledProjectContext {
  bundleFilename: string;
  bundleMarkdown: string;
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

/**
 * Deterministically compiles Project Instructions + enabled text/docx Core Docs
 * + enabled text/docx Checkpoints into ONE structured PROJECT_CONTEXT_BUNDLE.md.
 * Active binary files (PDF/images) are returned separately for pass-through injection.
 */
export function compileProjectContext(
  project: ProjectRecord,
  sources: SourceRecord[],
  maxAttachments = 10,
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

  const sections: string[] = [];

  const instructions = project.instructions.trim();
  if (instructions) {
    sections.push(`<project_instructions>\n${instructions}\n</project_instructions>`);
  }

  for (const doc of activeCoreDocs) {
    sections.push(
      `<core_document name="${escapeXmlAttr(doc.name)}">\n${doc.extractedText.trimEnd()}\n</core_document>`,
    );
  }

  // Latest enabled checkpoint is marked "current_state"; older manually re-checked ones are marked "archived_enabled".
  activeCheckpoints.forEach((chk, index) => {
    const isLatest = index === activeCheckpoints.length - 1;
    const status = isLatest ? 'current_state' : 'archived_enabled';
    sections.push(
      `<checkpoint name="${escapeXmlAttr(chk.name)}" status="${status}">\n${chk.extractedText.trimEnd()}\n</checkpoint>`,
    );
  });

  const bundleMarkdown = sections.join('\n\n');
  const hasBundle = bundleMarkdown.length > 0;
  const bundleBytes = hasBundle ? new Blob([bundleMarkdown]).size : 0;
  const totalChars = bundleMarkdown.length;
  const estimatedTokens = Math.ceil(totalChars / 4);

  let sizeWarningLevel: SizeWarningLevel = 'none';
  if (totalChars >= HIGH_CHAR_THRESHOLD) {
    sizeWarningLevel = 'high';
  } else if (totalChars >= WARN_CHAR_THRESHOLD) {
    sizeWarningLevel = 'warn';
  }

  const totalAttachmentCount = (hasBundle ? 1 : 0) + activeBinarySources.length;

  return {
    bundleFilename: BUNDLE_FILENAME,
    bundleMarkdown,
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
 * Serializes the compiled bundle + active binary attachments into IPC-safe payloads
 * for sending from the Side Panel to the Background Service Worker & Content Script.
 */
export async function serializeCompiledContext(
  compiled: CompiledProjectContext,
): Promise<SerializedContextFile[]> {
  const files: SerializedContextFile[] = [];

  if (compiled.hasBundle) {
    files.push({
      name: compiled.bundleFilename,
      mimeType: 'text/markdown;charset=utf-8',
      content: compiled.bundleMarkdown,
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
