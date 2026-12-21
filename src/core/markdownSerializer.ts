import TurndownService from 'turndown';

const UI_JUNK_SELECTORS = [
  'button',
  '[role="button"]',
  'mat-icon',
  'svg',
  'style',
  'script',
  'noscript',
  'template',
  '.code-block-decoration',
  '.buttons',
  '.buttons-container-v2',
  '.action-buttons',
  '.copy-button',
  '[data-test-id*="copy"]',
  '[data-test-id*="feedback"]',
  '[data-test-id*="action"]',
  'message-actions',
  '.response-footer',
  '.cdk-visually-hidden',
  '.visually-hidden',
  '.sr-only',
  '[aria-hidden="true"]',
  '[data-gp-checkpoint-btn]',
  'source-footnote',
  'sources-carousel',
  'sources-carousel-inline',
  '.citation-chip',
  'sup.citation',
  '[class*="grounding-chip"]',
] as const;

const UI_NOISE_LINE_PATTERNS = [
  /^\s*copy\s+code\s*$/i,
  /^\s*sao\s+chép\s+mã\s*$/i,
  /^\s*content_copy\s*$/i,
  /^\s*code\s+snippet\s*$/i,
];

function extractLanguageFromLabel(raw: string): string {
  const cleaned = raw
    .replace(/copy\s*code/gi, '')
    .replace(/sao\s*chép\s*mã/gi, '')
    .replace(/content_copy/gi, '')
    .trim();

  if (!cleaned) return '';
  const match = cleaned.match(/^[a-zA-Z0-9_+#.-]{1,24}$/);
  return match ? match[0].toLowerCase() : '';
}

function extractLanguageFromClass(el: Element | null): string {
  if (!el) return '';
  const cls = typeof el.className === 'string' ? el.className : '';
  const match = cls.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#.-]+)/i);
  return match ? match[1].toLowerCase() : '';
}

function escapeTableCell(raw: string): string {
  return raw
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function buildFence(code: string): string {
  const matches = code.match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  return '`'.repeat(Math.max(3, maxRun + 1));
}

function preprocessCodeBlocks(root: Element): void {
  const codeBlockWrappers = Array.from(root.querySelectorAll('code-block, .code-block'));
  for (const wrapper of codeBlockWrappers) {
    const pre = wrapper.querySelector('pre');
    if (!pre) continue;

    let lang =
      extractLanguageFromClass(pre.querySelector('code')) ||
      extractLanguageFromClass(pre) ||
      extractLanguageFromClass(wrapper);

    const header = wrapper.querySelector('.code-block-decoration');
    if (header) {
      if (!lang) {
        const spans = Array.from(header.querySelectorAll('span, div'));
        for (const span of spans) {
          const candidate = extractLanguageFromLabel(span.textContent ?? '');
          if (candidate) {
            lang = candidate;
            break;
          }
        }
      }
      if (!lang) {
        lang = extractLanguageFromLabel(header.textContent ?? '');
      }
      header.remove();
    }

    if (lang) {
      pre.setAttribute('data-gp-lang', lang);
    }
  }

  const pres = Array.from(root.querySelectorAll('pre'));
  for (const pre of pres) {
    if (!pre.getAttribute('data-gp-lang')) {
      const lang = extractLanguageFromClass(pre.querySelector('code')) || extractLanguageFromClass(pre);
      if (lang) {
        pre.setAttribute('data-gp-lang', lang);
      }
    }
  }
}

function stripUiJunk(root: Element): void {
  const selector = UI_JUNK_SELECTORS.join(',');
  root.querySelectorAll(selector).forEach((el) => el.remove());
}

function createTurndownService(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  // Compact list formatting with consistent 2-space nesting for child lists.
  service.addRule('compactListItem', {
    filter: 'li',
    replacement: (content, node, options) => {
      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '\n')
        .replace(/\n/gm, '\n  ');

      let prefix = `${options.bulletListMarker} `;
      const parent = node.parentNode as Element | null;
      if (parent && parent.nodeName === 'OL') {
        const startAttr = parent.getAttribute('start');
        const siblings = Array.from(parent.children).filter((c) => c.nodeName === 'LI');
        const index = siblings.indexOf(node as Element);
        const startNum = startAttr ? Number.parseInt(startAttr, 10) : 1;
        const num = (Number.isNaN(startNum) ? 1 : startNum) + Math.max(0, index);
        prefix = `${num}. `;
      }

      const nextLine = node.nextSibling && !/\n$/.test(cleaned) ? '\n' : '';
      return `${prefix}${cleaned}${nextLine}`;
    },
  });

  service.addRule('geminiFencedCodeBlock', {
    filter: (node) => node.nodeName === 'PRE',
    replacement: (_content, node) => {
      const pre = node as HTMLElement;
      const codeEl = pre.querySelector('code');
      const rawCode = (codeEl ? codeEl.textContent : pre.textContent) ?? '';
      const trimmedCode = rawCode.replace(/\r\n/g, '\n').replace(/\n$/, '');
      const lang =
        pre.getAttribute('data-gp-lang') ||
        extractLanguageFromClass(codeEl) ||
        extractLanguageFromClass(pre);
      const fence = buildFence(trimmedCode);
      return `\n\n${fence}${lang}\n${trimmedCode}\n${fence}\n\n`;
    },
  });

  service.addRule('gfmTable', {
    filter: (node) => node.nodeName === 'TABLE',
    replacement: (_content, node) => {
      const table = node as HTMLTableElement;
      const allRows = Array.from(table.querySelectorAll('tr'));
      if (allRows.length === 0) return '';

      const matrix: string[][] = allRows
        .map((row) =>
          Array.from(row.querySelectorAll('th, td')).map((cell) => {
            const cellMarkdown = service.turndown(cell.innerHTML);
            return escapeTableCell(cellMarkdown);
          }),
        )
        .filter((cells) => cells.length > 0);

      if (matrix.length === 0) return '';

      const colCount = Math.max(...matrix.map((r) => r.length));
      const padRow = (cells: string[]) => {
        const padded = [...cells];
        while (padded.length < colCount) padded.push('');
        return `| ${padded.join(' | ')} |`;
      };

      const header = padRow(matrix[0]);
      const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
      const body = matrix.slice(1).map(padRow);

      return `\n\n${[header, separator, ...body].join('\n')}\n\n`;
    },
  });

  service.addRule('stripDecorativeImages', {
    filter: (node) => node.nodeName === 'IMG',
    replacement: (_content, node) => {
      const img = node as HTMLImageElement;
      const alt = img.getAttribute('alt')?.trim();
      const src = img.getAttribute('src')?.trim();
      if (alt && src && /^https?:\/\//i.test(src)) {
        return `![${alt}](${src})`;
      }
      return alt ? `[Hình: ${alt}]` : '';
    },
  });

  return service;
}

function postProcessMarkdown(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let insideFence = false;
  const output: string[] = [];

  for (const rawLine of lines) {
    if (/^\s*`{3,}/.test(rawLine)) {
      insideFence = !insideFence;
      output.push(rawLine);
      continue;
    }

    if (insideFence) {
      output.push(rawLine);
      continue;
    }

    if (UI_NOISE_LINE_PATTERNS.some((pat) => pat.test(rawLine))) {
      continue;
    }

    let line = rawLine;
    // Remove unnecessary Turndown backslash escaping on heading / ordered list numbers (e.g. "## 1\." -> "## 1.").
    line = line.replace(/^(#{1,6}\s+\d+)\\\./, '$1.');
    line = line.replace(/^(\s*\d+)\\\.(\s+)/, '$1.$2');
    // Normalize excess spaces after list markers while preserving leading indentation.
    line = line.replace(/^(\s*)- {2,}/, '$1- ');
    line = line.replace(/^(\s*\d+\.) {2,}/, '$1 ');

    output.push(line);
  }

  return output
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Converts a cloned DOM element (such as a Gemini model-response content node)
 * into clean Markdown without mutating the original live DOM.
 */
export function convertElementToMarkdown(sourceEl: Element): string {
  const clone = sourceEl.cloneNode(true) as Element;
  preprocessCodeBlocks(clone);
  stripUiJunk(clone);

  const turndown = createTurndownService();
  const markdown = turndown.turndown(clone.innerHTML);
  return postProcessMarkdown(markdown);
}

/**
 * Converts an HTML string into clean Markdown using the same Gemini sanitization pipeline.
 */
export function convertHtmlToMarkdown(html: string): string {
  const container = document.createElement('div');
  container.innerHTML = html;
  return convertElementToMarkdown(container);
}
