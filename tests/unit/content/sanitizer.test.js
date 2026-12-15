import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

describe('MdSnSanitizer', () => {
  let sanitizeHtml;

  beforeEach(() => {
    loadSource('content/sanitizer.js');
    expect(globalThis.MdSnSanitizer).toBeTruthy();
    sanitizeHtml = globalThis.MdSnSanitizer.sanitizeHtml;
  });

  describe('input handling', () => {
    it('returns empty string for non-string or empty inputs', () => {
      expect(sanitizeHtml(null)).toBe('');
      expect(sanitizeHtml(undefined)).toBe('');
      expect(sanitizeHtml(123)).toBe('');
      expect(sanitizeHtml({})).toBe('');
      expect(sanitizeHtml('')).toBe('');
    });

    it('escapes text content so it remains safe for innerHTML', () => {
      const out = sanitizeHtml('1 < 2 & 3 > 2');
      expect(out).not.toContain('<2');
      expect(out).toContain('&lt;');
      expect(out).toContain('&amp;');
    });
  });

  describe('allowed markup preservation', () => {
    it('preserves headers, paragraphs, lists, tables, code, pre, blockquotes, links, images and classes', () => {
      const input = [
        '<h1>Title</h1>',
        '<p class="note">Hello <strong>bold</strong> <em>italic</em></p>',
        '<ul><li>One</li></ul><ol><li>Two</li></ol>',
        '<table class="tg"><thead><tr><th class="tg-0pky" colspan="2">H</th></tr></thead>',
        '<tbody><tr><td class="tg-0pky" rowspan="1">C</td></tr></tbody></table>',
        '<pre><code>const x = 1;</code></pre>',
        '<blockquote class="blockquote">quote</blockquote>',
        '<p><span class="highlight">hi</span> <a href="https://example.com">link</a></p>',
        '<p><img src="https://example.com/a.png" alt="pic" width="100" height="50%"></p>',
        '<hr>'
      ].join('');

      const out = sanitizeHtml(input);
      expect(out).toContain('<h1>Title</h1>');
      expect(out).toContain('<p class="note">Hello <strong>bold</strong> <em>italic</em></p>');
      expect(out).toContain('<ul><li>One</li></ul>');
      expect(out).toContain('<ol><li>Two</li></ol>');
      expect(out).toContain('<table class="tg">');
      expect(out).toContain('colspan="2"');
      expect(out).toContain('rowspan="1"');
      expect(out).toContain('<pre><code>const x = 1;</code></pre>');
      expect(out).toContain('<blockquote class="blockquote">quote</blockquote>');
      expect(out).toContain('<span class="highlight">hi</span>');
      expect(out).toContain('href="https://example.com"');
      expect(out).toContain('rel="noopener noreferrer"');
      expect(out).toContain('src="https://example.com/a.png"');
      expect(out).toContain('alt="pic"');
      expect(out).toContain('width="100"');
      expect(out).toContain('height="50%"');
      expect(out).toContain('<hr>');
    });

    it('preserves strike/text formatting and title attribute', () => {
      const out = sanitizeHtml('<p title="tip"><strike>old</strike> <b>b</b> <i>i</i></p>');
      expect(out).toContain('title="tip"');
      expect(out).toContain('<strike>old</strike>');
      expect(out).toContain('<b>b</b>');
      expect(out).toContain('<i>i</i>');
    });

    it('unwraps unknown benign wrappers while keeping sanitized children', () => {
      const out = sanitizeHtml('<div class="wrapper"><section><p>Kept</p></section></div>');
      expect(out).not.toContain('<div');
      expect(out).not.toContain('<section');
      expect(out).toContain('<p>Kept</p>');
    });

    it('drops invalid width/height and rowspan/colspan values', () => {
      const out = sanitizeHtml(
        '<img src="https://example.com/a.png" width="100px" height="auto">' +
        '<table><tr><td colspan="0" rowspan="2px">x</td></tr></table>'
      );
      expect(out).not.toContain('width=');
      expect(out).not.toContain('height=');
      expect(out).not.toContain('colspan=');
      expect(out).not.toContain('rowspan=');
    });
  });

  describe('image src sanitization', () => {
    it('retains remote https and http images', () => {
      const out = sanitizeHtml(
        '<img src="https://cdn.example.com/a.png" alt="a">' +
        '<img src="http://cdn.example.com/b.jpg" alt="b">'
      );
      expect(out).toContain('src="https://cdn.example.com/a.png"');
      expect(out).toContain('src="http://cdn.example.com/b.jpg"');
    });

    it('strips data:, javascript:, vbscript:, blob: and relative image sources', () => {
      const inputs = [
        '<img src="data:image/png;base64,AAAA" alt="a">',
        '<img src="data:image/svg+xml,<svg onload=alert(1)>" alt="a">',
        '<img src="javascript:alert(1)" alt="a">',
        '<img src="JavaScript:alert(1)" alt="a">',
        '<img src="  javascript:alert(1)" alt="a">',
        '<img src="java&#x09;script:alert(1)" alt="a">',
        '<img src="vbscript:msgbox(1)" alt="a">',
        '<img src="blob:https://example.com/123" alt="a">',
        '<img src="/relative.png" alt="a">',
        '<img src="//protocol-relative.example/a.png" alt="a">',
        '<img src="https://" alt="a">'
      ];
      for (const input of inputs) {
        const out = sanitizeHtml(input);
        expect(out, input).not.toMatch(/src=/i);
        expect(out, input).not.toContain('javascript');
        expect(out, input).not.toContain('data:');
      }
    });
  });

  describe('link href sanitization', () => {
    it('preserves safe http/https/mailto/tel/relative/hash/query links and adds rel', () => {
      const inputs = [
        ['https://example.com/a?x=1', 'https://example.com/a?x=1'],
        ['http://example.com', 'http://example.com'],
        ['mailto:test@example.com', 'mailto:test@example.com'],
        ['tel:+15551234567', 'tel:+15551234567'],
        ['/docs/page', '/docs/page'],
        ['./relative', './relative'],
        ['#section-1', '#section-1'],
        ['?q=hello', '?q=hello']
      ];
      for (const [href, expected] of inputs) {
        const out = sanitizeHtml(`<a href="${href}">x</a>`);
        expect(out, href).toContain(`href="${expected}"`);
        expect(out, href).toContain('rel="noopener noreferrer"');
      }
    });

    it('strips javascript:, data:, vbscript: and obfuscated links', () => {
      const payloads = [
        'javascript:alert(1)',
        'JaVaScRiPt:alert(1)',
        ' javascript:alert(1)',
        '\tjavascript:alert(1)',
        'java\tscript:alert(1)',
        'java\nscript:alert(1)',
        'java&#x09;script:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'vbscript:msgbox(1)',
        'file:///etc/passwd',
        'blob:https://example.com/abc',
        '\\evil.com'
      ];
      for (const href of payloads) {
        const out = sanitizeHtml(`<a href="${href}">x</a>`);
        expect(out, href).not.toMatch(/href=/i);
        expect(out, href).not.toContain('javascript');
        expect(out, href).not.toContain('data:');
        expect(out, href).not.toContain('vbscript');
      }
    });

    it('drops target while keeping safe href', () => {
      const out = sanitizeHtml('<a href="https://example.com" target="_blank" rel="opener">x</a>');
      expect(out).not.toContain('target=');
      expect(out).not.toContain('rel="opener"');
      expect(out).toContain('rel="noopener noreferrer"');
    });
  });

  describe('dangerous elements and attributes', () => {
    it('strips script tags including their content', () => {
      const out = sanitizeHtml('<p>safe</p><script>alert("xss")</script>');
      expect(out).toContain('<p>safe</p>');
      expect(out).not.toContain('<script');
      expect(out).not.toContain('alert');
    });

    it('strips iframe, object, embed, svg, math, form controls and media elements', () => {
      const input = [
        '<iframe src="https://evil.example" srcdoc="<script>alert(1)</script>"></iframe>',
        '<object data="x.swf"><param name="a" value="b"></object>',
        '<embed src="x.swf">',
        '<svg><circle onload="alert(1)"></circle><script>alert(2)</script></svg>',
        '<math><mi>x</mi></math>',
        '<form action="https://evil.example"><input name="a" value="b"><button>Go</button><textarea>t</textarea><select><option>o</option></select></form>',
        '<template><p>hidden</p></template>',
        '<meta http-equiv="refresh" content="0;url=https://evil.example">',
        '<link rel="stylesheet" href="https://evil.example/x.css">',
        '<base href="https://evil.example/">',
        '<video src="a.mp4"><source src="a.webm"></video>',
        '<audio src="a.mp3"></audio>',
        '<canvas><p>fallback</p></canvas>',
        '<noscript><img src="https://evil.example/x.png"></noscript>'
      ].join('');

      const out = sanitizeHtml(input);
      const forbidden = [
        '<iframe', '<object', '<embed', '<svg', '<math', '<form', '<input', '<button',
        '<textarea', '<select', '<option', '<template', '<meta', '<link', '<base',
        '<video', '<audio', '<source', '<canvas', '<noscript', 'srcdoc', 'evil.example', 'hidden', 'fallback'
      ];
      for (const token of forbidden) {
        expect(out, token).not.toContain(token);
      }
    });

    it('strips event handler attributes (onerror, onclick, onload, etc.)', () => {
      const input =
        '<img src="https://example.com/a.png" onerror="alert(1)" onclick=alert(2) alt="x">' +
        '<p onmouseover="alert(3)" onload="alert(4)">text</p>' +
        '<a href="https://example.com" onclick="alert(5)">link</a>';
      const out = sanitizeHtml(input);
      expect(out).not.toMatch(/\son[a-z]+\s*=/i);
      expect(out).not.toContain('alert(');
      expect(out).toContain('<p>text</p>');
      expect(out).toContain('<a href="https://example.com" rel="noopener noreferrer">link</a>');
    });

    it('strips style, srcdoc and srcset attributes', () => {
      const input =
        '<p style="color:red;background:url(javascript:alert(1))">t</p>' +
        '<img src="https://example.com/a.png" srcset="https://example.com/a2.png 2x" style="width:1px">' +
        '<iframe srcdoc="<script>alert(1)</script>"></iframe>';
      const out = sanitizeHtml(input);
      expect(out).not.toMatch(/\sstyle=/i);
      expect(out).not.toContain('srcdoc');
      expect(out).not.toContain('srcset');
      expect(out).not.toContain('color:red');
      expect(out).not.toContain('javascript');
    });

    it('removes HTML comments', () => {
      const out = sanitizeHtml('<p>before</p><!-- secret comment <script>alert(1)</script> --><p>after</p>');
      expect(out).toContain('<p>before</p>');
      expect(out).toContain('<p>after</p>');
      expect(out).not.toContain('secret');
      expect(out).not.toContain('<!--');
    });

    it('handles malformed HTML without throwing and without dangerous output', () => {
      const inputs = [
        '<div><p>unclosed',
        '<img src="https://example.com/a.png" onerror="alert(1)<p>',
        '<<script>alert(1)</script>',
        '<a href="https://example.com" <img src=x onerror=alert(1)>x</a>',
        '<p title="unterminated>text'
      ];
      for (const input of inputs) {
        const out = sanitizeHtml(input);
        expect(typeof out, input).toBe('string');
        expect(out, input).not.toMatch(/<script/i);
        expect(out, input).not.toMatch(/\son[a-z]+\s*=/i);
      }
    });
  });

  describe('style tag allowlist', () => {
    it('preserves safe converter alert/code/highlight/blockquote/table CSS', () => {
      const inputs = [
        '<style type="text/css">.note { color: #325d7a; background-color: #eaf2f8; border-left: 4px solid #5b8def; display: block; margin: 8px 0; padding: 8px 12px; font-size: 110%; }</style>',
        '<style type="text/css">code { color: crimson; background-color: #f1f1f1; padding-left: 4px; padding-right: 4px; font-size: 110%; }</style>',
        '<style type="text/css">.highlight { background-color: #fff3b0; padding: 2px 4px; }</style>',
        '<style type="text/css">.blockquote { background-color: #f6f8fa; border-left: 4px solid #57606a; padding: 8px 12px; display: block; margin: 8px 0; font-size: 110%; color: #24292f; }</style>',
        '<style type="text/css">\n.tg  {border-collapse:collapse;border-spacing:0;}\n.tg td{border-color:black;border-style:solid;border-width:1px;font-family:Arial, sans-serif;font-size:14px;\n  overflow:hidden;padding:10px 5px;word-break:normal;}\n.tg .tg-0pky{border-color:inherit;text-align:left;vertical-align:top}\n</style>'
      ];
      for (const input of inputs) {
        const out = sanitizeHtml(input);
        expect(out).toMatch(/^<style type="text\/css">/);
        expect(out).toContain('</style>');
      }
      const alertOut = sanitizeHtml(inputs[0]);
      expect(alertOut).toContain('.note');
      expect(alertOut).toContain('color: #325d7a');
      expect(alertOut).toContain('background-color: #eaf2f8');
      expect(alertOut).toContain('border-left: 4px solid #5b8def');
      expect(alertOut).toContain('display: block');
      expect(alertOut).toContain('margin: 8px 0');
      expect(alertOut).toContain('font-size: 110%');
      expect(sanitizeHtml(inputs[4])).toContain('.tg td');
    });

    it('strips malicious CSS blocks (@import, url(javascript:), expression)', () => {
      const payloads = [
        '<style>@import url("https://evil.example/x.css");</style>',
        '<style>.note { background-color: red; background-image: url(javascript:alert(1)); }</style>',
        '<style>.note { color: expression(alert(1)); }</style>',
        '<style>.note { behavior: url(x.htc); }</style>',
        '<style>.note { color: red; position: fixed; top: 0; z-index: 9999; }</style>',
        '<style>.note { color: red; background-color: url(https://evil.example/x); }</style>',
        '<style>/* comment */ .note { color: red; }</style>',
        '<style>.note { color: red; } body { background-color: blue; }</style>',
        '<style>.note { color: red; } .evil\\7b color:red; }</style>',
        '<style>@font-face { font-family: x; }</style>'
      ];
      for (const input of payloads) {
        const out = sanitizeHtml(input);
        expect(out, input).not.toContain('<style');
        expect(out, input).not.toContain('@import');
        expect(out, input).not.toContain('expression');
        expect(out, input).not.toContain('position');
        expect(out, input).not.toContain('z-index');
        expect(out, input).not.toContain('javascript:');
      }
    });

    it('strips a style tag containing a </style> injection attempt and any injected tags', () => {
      const input = '<style>.note { color: red; } </style><script>alert(1)</script><p>after</p>';
      const out = sanitizeHtml(input);
      expect(out).not.toContain('<script');
      expect(out).not.toContain('alert');
      expect(out).toContain('<p>after</p>');

      const tricky = '<style>.note { color: red; content: "</style><img src=x onerror=alert(1)>"; }</style>';
      const out2 = sanitizeHtml(tricky);
      expect(out2).not.toContain('onerror');
      expect(out2).not.toContain('alert(1)');
      expect(out2).not.toContain('<style');
    });

    it('drops all styles when options.allowStyles is false', () => {
      const out = sanitizeHtml('<style>.note { color: red; }</style><p class="note">Hi</p>', { allowStyles: false });
      expect(out).not.toContain('<style');
      expect(out).toContain('<p class="note">Hi</p>');
    });

    it('preserves converter-generated style blocks end to end', () => {
      loadSource('lib/markdown-servicenow.js');
      const converter = window.markdownServicenow;
      expect(converter).toBeTruthy();
      const markdown = [
        '# Heading',
        '',
        '> [!NOTE]',
        '> Alert body',
        '',
        '==highlight== and `inline`',
        '',
        '```',
        'const a = 1;',
        '```',
        '',
        '> plain quote',
        '',
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |'
      ].join('\n');
      const wrapped = converter.convertMarkdownToServiceNow(markdown);
      expect(wrapped).toContain('<style');
      const html = wrapped.replace(/^\[code\]/, '').replace(/\[\/code\]$/, '');
      const out = sanitizeHtml(html);
      expect(out).toContain('<style type="text/css">');
      expect(out).toContain('.note {');
      expect(out).toContain('code {');
      expect(out).toContain('.highlight {');
      expect(out).toContain('.blockquote {');
      expect(out).toContain('.tg td{');
      expect(out).toContain('<p class="note">');
      expect(out).toContain('<table class="tg">');
      expect(out).toContain('<pre><code>');
    });
  });
});
