import mammoth from 'mammoth';
import type { SourceKind } from '../db/database';

export const TEXT_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'json',
  'csv',
  'tsv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'cs',
  'py',
  'sql',
  'html',
  'htm',
  'css',
  'scss',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'env',
  'sh',
  'ps1',
  'bat',
  'java',
  'kt',
  'go',
  'rs',
  'cpp',
  'c',
  'h',
  'hpp',
  'php',
  'rb',
  'swift',
  'log',
]);

export const DOCX_EXTENSIONS = new Set(['docx']);

export const BINARY_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'svg',
]);

export const ACCEPT_FILE_ATTRIBUTE = [
  ...Array.from(TEXT_EXTENSIONS, (e) => `.${e}`),
  '.docx',
  '.pdf',
  'image/*',
].join(',');

export interface ParsedSourceSuccess {
  ok: true;
  name: string;
  kind: SourceKind;
  mimeType: string;
  size: number;
  extractedText: string;
  blob: Blob;
  warnings: string[];
}

export interface ParsedSourceError {
  ok: false;
  name: string;
  error: string;
}

export type ParsedSourceResult = ParsedSourceSuccess | ParsedSourceError;

function getExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return '';
  return fileName.slice(dot + 1).toLowerCase();
}

export function classifyFileKind(fileName: string, mimeType = ''): SourceKind | 'unsupported' {
  const ext = getExtension(fileName);
  const lowerMime = mimeType.toLowerCase();

  if (DOCX_EXTENSIONS.has(ext)) {
    return 'docx';
  }
  if (lowerMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return 'docx';
  }
  if (TEXT_EXTENSIONS.has(ext) || lowerMime.startsWith('text/') || lowerMime === 'application/json') {
    return 'text';
  }
  if (BINARY_EXTENSIONS.has(ext) || lowerMime === 'application/pdf' || lowerMime.startsWith('image/')) {
    return 'binary';
  }
  return 'unsupported';
}

function guessMimeType(fileName: string, fallback: string, kind: SourceKind): string {
  if (fallback) return fallback;
  const ext = getExtension(fileName);
  if (kind === 'docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'md' || ext === 'markdown') return 'text/markdown;charset=utf-8';
  if (ext === 'json') return 'application/json;charset=utf-8';
  if (ext === 'csv') return 'text/csv;charset=utf-8';
  return 'text/plain;charset=utf-8';
}

function htmlToCleanMarkdown(html: string): string {
  if (!html.trim()) return '';
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines: string[] = [];

  const inlineText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? '';
    }
    if (!(node instanceof Element)) return '';
    const tag = node.tagName.toLowerCase();
    const inner = Array.from(node.childNodes).map(inlineText).join('');
    if (tag === 'strong' || tag === 'b') return inner ? `**${inner}**` : '';
    if (tag === 'em' || tag === 'i') return inner ? `*${inner}*` : '';
    if (tag === 'code') return inner ? `\`${inner}\`` : '';
    if (tag === 'br') return '\n';
    if (tag === 'a') {
      const href = node.getAttribute('href');
      return href ? `[${inner}](${href})` : inner;
    }
    return inner;
  };

  const walkBlock = (node: Node, listDepth = 0) => {
    if (!(node instanceof Element)) return;
    const tag = node.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = inlineText(node).trim();
      if (text) lines.push(`${'#'.repeat(level)} ${text}`, '');
      return;
    }

    if (tag === 'p') {
      const text = inlineText(node).trim();
      if (text) lines.push(text, '');
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      const isOrdered = tag === 'ol';
      let index = 1;
      Array.from(node.children).forEach((child) => {
        if (child.tagName.toLowerCase() === 'li') {
          const indent = '  '.repeat(listDepth);
          const prefix = isOrdered ? `${index++}. ` : '- ';
          const directParts: string[] = [];
          const nestedLists: Element[] = [];
          child.childNodes.forEach((cn) => {
            if (cn instanceof Element && (cn.tagName.toLowerCase() === 'ul' || cn.tagName.toLowerCase() === 'ol')) {
              nestedLists.push(cn);
            } else {
              directParts.push(inlineText(cn));
            }
          });
          const text = directParts.join('').trim();
          if (text) lines.push(`${indent}${prefix}${text}`);
          nestedLists.forEach((nl) => walkBlock(nl, listDepth + 1));
        }
      });
      if (listDepth === 0) lines.push('');
      return;
    }

    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr'));
      rows.forEach((tr, rowIdx) => {
        const cells = Array.from(tr.querySelectorAll('th, td')).map((c) =>
          (c.textContent ?? '').replace(/\s+/g, ' ').trim(),
        );
        if (cells.length > 0) {
          lines.push(`| ${cells.join(' | ')} |`);
          if (rowIdx === 0) {
            lines.push(`| ${cells.map(() => '---').join(' | ')} |`);
          }
        }
      });
      lines.push('');
      return;
    }

    if (tag === 'pre') {
      const code = node.textContent ?? '';
      lines.push('```', code.trimEnd(), '```', '');
      return;
    }

    if (tag === 'blockquote') {
      const text = (node.textContent ?? '').trim();
      if (text) {
        text.split('\n').forEach((line) => lines.push(`> ${line}`));
        lines.push('');
      }
      return;
    }

    Array.from(node.childNodes).forEach((child) => walkBlock(child, listDepth));
  };

  Array.from(doc.body.childNodes).forEach((child) => walkBlock(child, 0));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function extractDocxToMarkdown(
  arrayBuffer: ArrayBuffer,
): Promise<{ text: string; warnings: string[] }> {
  const warnings: string[] = [];
  const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
  if (Array.isArray(htmlResult.messages)) {
    htmlResult.messages
      .filter((m) => m.type === 'warning')
      .slice(0, 5)
      .forEach((m) => warnings.push(m.message));
  }

  const markdown = htmlToCleanMarkdown(htmlResult.value);
  if (markdown) {
    return { text: markdown, warnings };
  }

  const rawResult = await mammoth.extractRawText({ arrayBuffer });
  return { text: rawResult.value.trim(), warnings };
}

async function readFileAsText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file as text'));
    reader.readAsText(file, 'utf-8');
  });
}

async function readFileAsArrayBuffer(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file as ArrayBuffer'));
    reader.readAsArrayBuffer(file);
  });
}

export async function parseUploadedFile(file: File): Promise<ParsedSourceResult> {
  const kind = classifyFileKind(file.name, file.type);
  if (kind === 'unsupported') {
    return {
      ok: false,
      name: file.name,
      error: `Định dạng file "${file.name}" chưa được hỗ trợ. Hỗ trợ: .md, .txt, .docx, mã nguồn, .pdf, ảnh.`,
    };
  }

  const mimeType = guessMimeType(file.name, file.type, kind);

  if (kind === 'text') {
    try {
      const text = await readFileAsText(file);
      return {
        ok: true,
        name: file.name,
        kind: 'text',
        mimeType,
        size: file.size,
        extractedText: text,
        blob: file,
        warnings: [],
      };
    } catch (err) {
      return {
        ok: false,
        name: file.name,
        error: `Không thể đọc file văn bản "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (kind === 'docx') {
    try {
      const buffer = await readFileAsArrayBuffer(file);
      const { text, warnings } = await extractDocxToMarkdown(buffer);
      if (!text) {
        return {
          ok: false,
          name: file.name,
          error: `File Word "${file.name}" không có nội dung văn bản trích xuất được.`,
        };
      }
      return {
        ok: true,
        name: file.name,
        kind: 'docx',
        mimeType,
        size: file.size,
        extractedText: text,
        blob: file,
        warnings,
      };
    } catch (err) {
      return {
        ok: false,
        name: file.name,
        error: `Không thể đọc file .docx "${file.name}" (file có thể bị hỏng hoặc đặt mật khẩu): ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // Binary pass-through (PDF / images)
  return {
    ok: true,
    name: file.name,
    kind: 'binary',
    mimeType,
    size: file.size,
    extractedText: '',
    blob: file,
    warnings: [],
  };
}
