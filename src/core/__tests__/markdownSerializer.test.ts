import { describe, expect, it } from 'vitest';
import { convertElementToMarkdown, convertHtmlToMarkdown } from '../markdownSerializer';

describe('markdownSerializer', () => {
  it('preserves headings, tight lists, nested list indentation, formatting, blockquotes, and links without excess escaping', () => {
    const html = `
      <h1>Tóm tắt phiên làm việc</h1>
      <h2>1. Trạng thái hiện tại</h2>
      <p>Hệ thống đang <strong>ổn định</strong> và <em>sẵn sàng</em>. Xem <a href="https://example.com">tài liệu</a>.</p>
      <ul>
        <li>Mục một</li>
        <li>Mục hai
          <ol>
            <li>Bước con 1</li>
            <li>Bước con 2</li>
          </ol>
        </li>
      </ul>
      <ol>
        <li>Việc đầu tiên</li>
        <li>Việc thứ hai</li>
      </ol>
      <blockquote>Ghi chú quan trọng</blockquote>
    `;

    const md = convertHtmlToMarkdown(html);
    expect(md).toContain('# Tóm tắt phiên làm việc');
    expect(md).toContain('## 1. Trạng thái hiện tại');
    expect(md).not.toContain('## 1\\.');
    expect(md).not.toContain('1\\.');
    expect(md).toContain('**ổn định**');
    expect(md).toContain('*sẵn sàng*');
    expect(md).toContain('[tài liệu](https://example.com)');
    // Single space after '-' and clean 2-space nested indentation.
    expect(md).toContain('- Mục một');
    expect(md).not.toContain('-   Mục một');
    expect(md).toContain('  1. Bước con 1');
    expect(md).toContain('  2. Bước con 2');
    expect(md).toContain('1. Việc đầu tiên');
    expect(md).toContain('2. Việc thứ hai');
    expect(md).toContain('> Ghi chú quan trọng');
  });

  it('regression: strips inline Gemini citation chips such as PROJECT_CONTEXT_BUN... cleanly', () => {
    const html = `
      <p>Theo tài liệu cấu hình <source-footnote>PROJECT_CONTEXT_BUN...</source-footnote> và <span class="citation-chip">PROJECT_CONTEXT_BUN...</span>, bước này đã xong.<sources-carousel-inline><span>PROJECT_CONTEXT_BUN...</span></sources-carousel-inline></p>
      <p>Tham khảo thêm <sup class="citation">[2]</sup> <span class="grounding-chip-wrapper">PROJECT_CONTEXT_BUN...</span>.</p>
    `;

    const md = convertHtmlToMarkdown(html);
    expect(md).not.toContain('PROJECT_CONTEXT_BUN');
    expect(md).not.toContain('[2]');
    expect(md).toContain('Theo tài liệu cấu hình');
    expect(md).toContain('bước này đã xong');
  });

  it('converts HTML tables to clean GFM Markdown tables with pipe escaping', () => {
    const html = `
      <table>
        <thead>
          <tr><th>Hạng mục</th><th>Trạng thái</th><th>Ghi chú</th></tr>
        </thead>
        <tbody>
          <tr><td>Bundler</td><td>PASS</td><td>A | B</td></tr>
          <tr><td>DOCX</td><td>PASS</td><td><strong>Sạch</strong></td></tr>
        </tbody>
      </table>
    `;

    const md = convertHtmlToMarkdown(html);
    expect(md).toContain('| Hạng mục | Trạng thái | Ghi chú |');
    expect(md).toContain('| --- | --- | --- |');
    expect(md).toContain('| Bundler | PASS | A \\| B |');
    expect(md).toContain('| DOCX | PASS | **Sạch** |');
  });

  it('converts Gemini code-block with language header and strips Copy code UI junk', () => {
    const html = `
      <p>Đoạn mã mẫu:</p>
      <code-block>
        <div class="code-block">
          <div class="code-block-decoration">
            <span>typescript</span>
            <div class="buttons">
              <button aria-label="Copy code"><mat-icon>content_copy</mat-icon>Copy code</button>
            </div>
          </div>
          <pre><code>const x = 1;
console.log(x);
// keep 1\\. inside code untouched
</code></pre>
        </div>
      </code-block>
      <p>Sao chép mã</p>
      <source-footnote>[1]</source-footnote>
      <sources-carousel><div>Source Card Noise</div></sources-carousel>
      <message-actions>
        <button aria-label="Good response">Like</button>
        <button aria-label="Copy">Copy</button>
      </message-actions>
    `;

    const md = convertHtmlToMarkdown(html);
    expect(md).toContain('```typescript\nconst x = 1;\nconsole.log(x);\n// keep 1\\. inside code untouched\n```');
    expect(md).not.toContain('Copy code');
    expect(md).not.toContain('Sao chép mã');
    expect(md).not.toContain('content_copy');
    expect(md).not.toContain('Source Card Noise');
    expect(md).not.toContain('Good response');
  });

  it('does not mutate the live source DOM element', () => {
    const el = document.createElement('div');
    el.innerHTML = `
      <div class="code-block-decoration"><span>python</span><button>Copy code</button></div>
      <p>Keep original DOM intact</p>
      <button aria-label="Copy">Copy</button>
    `;
    const beforeHtml = el.innerHTML;

    const md = convertElementToMarkdown(el);
    expect(md).toContain('Keep original DOM intact');
    expect(el.innerHTML).toBe(beforeHtml);
    expect(el.querySelector('button')).not.toBeNull();
  });
});
