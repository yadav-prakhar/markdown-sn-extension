import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

describe('MdSnDiagnostics', () => {
  let analyzeMarkdown;
  let getStats;
  let hasWarnings;

  beforeEach(() => {
    loadSource('editor/diagnostics.js');
    expect(globalThis.MdSnDiagnostics).toBeTruthy();
    ({ analyzeMarkdown, getStats, hasWarnings } = globalThis.MdSnDiagnostics);
  });

  describe('analyzeMarkdown - clean input and robustness', () => {
    it('returns [] for clean markdown', () => {
      const md = [
        '# Heading',
        '',
        'A paragraph with **bold**, *italic*, `inline code`, and a [link](https://example.com).',
        '',
        '- one',
        '- two',
        '',
        '1. first',
        '2. second',
        '',
        '> a quote',
        '',
        '| Name | Age |',
        '| --- | --- |',
        '| Alice | 30 |',
        '',
        '```js',
        'const x = `<div>`;',
        '- [ ] not a task',
        '```',
        '',
        'Autolinks are fine: <https://example.com> and <user@example.com>.'
      ].join('\n');
      expect(analyzeMarkdown(md)).toEqual([]);
      expect(hasWarnings(md)).toBe(false);
    });

    it('never throws on null, undefined, non-string or empty input', () => {
      expect(analyzeMarkdown(null)).toEqual([]);
      expect(analyzeMarkdown(undefined)).toEqual([]);
      expect(analyzeMarkdown(42)).toEqual([]);
      expect(analyzeMarkdown({})).toEqual([]);
      expect(analyzeMarkdown('')).toEqual([]);
      expect(hasWarnings(null)).toBe(false);
    });

    it('handles CRLF line endings and reports accurate line numbers', () => {
      const md = 'line one\r\n<div>raw</div>\r\nline three';
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'raw-html', line: 2 });
    });
  });

  describe('unclosed-code-fence', () => {
    it('warns with the opening fence line when a fence is unclosed', () => {
      const md = '# Title\n```js\nconst a = 1;\nconst b = 2;';
      const warnings = analyzeMarkdown(md);
      const w = warnings.find(x => x.code === 'unclosed-code-fence');
      expect(w).toBeTruthy();
      expect(w.severity).toBe('warning');
      expect(w.line).toBe(2);
      expect(w.message.toLowerCase()).toContain('closed');
    });

    it('does not warn when all fences are closed', () => {
      const md = '```\ncode\n```\n\ntext\n\n```js\nmore\n```';
      expect(analyzeMarkdown(md).filter(w => w.code === 'unclosed-code-fence')).toEqual([]);
    });

    it('reports the last unmatched opening fence line when fence count is odd', () => {
      const md = '```\na\n```\ntext\n```js\nb';
      const w = analyzeMarkdown(md).find(x => x.code === 'unclosed-code-fence');
      expect(w).toBeTruthy();
      expect(w.line).toBe(5);
    });

    it('handles indented fence lines', () => {
      const md = '  ```python\nprint(1)';
      const w = analyzeMarkdown(md).find(x => x.code === 'unclosed-code-fence');
      expect(w.line).toBe(1);
    });
  });

  describe('malformed-table', () => {
    it('warns on an invalid separator row', () => {
      const md = [
        '| A | B |',
        '| --- | nope |',
        '| 1 | 2 |'
      ].join('\n');
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'malformed-table', severity: 'warning', line: 2 });
    });

    it('warns when separator column count differs from header', () => {
      const md = [
        '| A | B |',
        '| --- |',
        '| 1 | 2 |'
      ].join('\n');
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'malformed-table', line: 2 });
      expect(warnings[0].message).toContain('2');
    });

    it('warns on body rows with mismatched column counts', () => {
      const md = [
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |',
        '| 3 |',
        '| 4 | 5 | 6 |'
      ].join('\n');
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toMatchObject({ code: 'malformed-table', line: 4 });
      expect(warnings[1]).toMatchObject({ code: 'malformed-table', line: 5 });
    });

    it('supports tables without outer pipes', () => {
      const valid = 'Name | Age\n--- | ---\nAlice | 30';
      expect(analyzeMarkdown(valid)).toEqual([]);

      // Prose that merely contains pipes should not be flagged as a table.
      const prose = 'Use option a | b\nOr option c | d';
      expect(analyzeMarkdown(prose)).toEqual([]);

      const malformed = 'Name | Age\n--- | nope\nAlice | 30';
      const warnings = analyzeMarkdown(malformed);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'malformed-table', line: 2 });
    });

    it('does not flag valid tables or single pipe lines', () => {
      expect(analyzeMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toEqual([]);
      expect(analyzeMarkdown('| just one line |')).toEqual([]);
      expect(analyzeMarkdown('> quoted | text\nplain | prose')).toEqual([]);
    });

    it('ignores pipes inside inline code when counting columns', () => {
      const md = '| A | B |\n| --- | --- |\n| `a|b` | 2 |';
      expect(analyzeMarkdown(md)).toEqual([]);
    });

    it('ignores pipe tables inside fenced code blocks', () => {
      const md = '```\n| A | B |\n| bad | sep |\n| 1 |\n```';
      expect(analyzeMarkdown(md)).toEqual([]);
    });

    it('only treats contiguous pipe rows as one table block', () => {
      const md = [
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |',
        '',
        '| C | D |',
        '| --- | --- |',
        '| 3 |'
      ].join('\n');
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'malformed-table', line: 7 });
    });
  });

  describe('unsupported-task-list', () => {
    it('warns for - [ ], * [x], + [X] task lines with line numbers', () => {
      const md = '- [ ] todo\n* [x] done\n+ [X] also done\n- normal item';
      const warnings = analyzeMarkdown(md);
      expect(warnings).toEqual([
        expect.objectContaining({ code: 'unsupported-task-list', severity: 'warning', line: 1 }),
        expect.objectContaining({ code: 'unsupported-task-list', severity: 'warning', line: 2 }),
        expect.objectContaining({ code: 'unsupported-task-list', severity: 'warning', line: 3 })
      ]);
      expect(warnings[0].message.toLowerCase()).toContain('task list');
    });

    it('ignores task syntax inside fenced code blocks', () => {
      const md = '```\n- [ ] todo\n- [x] done\n```';
      expect(analyzeMarkdown(md)).toEqual([]);
    });
  });

  describe('raw-html', () => {
    it('warns for raw HTML tags outside code with line info', () => {
      const md = [
        'Hello <div>world</div>',
        'line two',
        '<span class="x">styled</span>',
        '<script>alert(1)</script>'
      ].join('\n');
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(3);
      expect(warnings[0]).toMatchObject({ code: 'raw-html', severity: 'warning', line: 1 });
      expect(warnings[1]).toMatchObject({ code: 'raw-html', line: 3 });
      expect(warnings[2]).toMatchObject({ code: 'raw-html', line: 4 });
      expect(warnings[0].message.toLowerCase()).toContain('raw html');
    });

    it('deduplicates multiple tags on the same line', () => {
      const warnings = analyzeMarkdown('<div><span>hi</span></div>');
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'raw-html', line: 1 });
    });

    it('ignores raw HTML inside fenced and inline code', () => {
      const md = [
        '```html',
        '<div>inside fence</div>',
        '```',
        'Inline `<script>alert(1)</script>` is fine.'
      ].join('\n');
      expect(analyzeMarkdown(md)).toEqual([]);
    });

    it('ignores autolinks', () => {
      const md = 'Visit <https://example.com/a> or mail <foo@example.com> or <mailto:foo@example.com>.';
      expect(analyzeMarkdown(md)).toEqual([]);
    });
  });

  describe('double-converted-code-tag', () => {
    it('warns once on line 1 when a ServiceNow [code] wrapper is present', () => {
      const md = '[code]plain text[/code]';
      const warnings = analyzeMarkdown(md);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'double-converted-code-tag', severity: 'warning', line: 1 });
      expect(warnings[0].message.toLowerCase()).toContain('already');
    });

    it('matches case-insensitively', () => {
      const warnings = analyzeMarkdown('[CODE]plain text[/CODE]');
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ code: 'double-converted-code-tag', line: 1 });
    });

    it('still reports raw HTML inside a [code] wrapper', () => {
      const warnings = analyzeMarkdown('[code]<p>hello</p>[/code]');
      expect(warnings.map(w => w.code)).toContain('double-converted-code-tag');
      expect(warnings.map(w => w.code)).toContain('raw-html');
    });

    it('ignores [code] inside fenced code and inline code', () => {
      const md = [
        '```',
        '[code]<p>example</p>[/code]',
        '```',
        'Inline `[code]` example'
      ].join('\n');
      expect(analyzeMarkdown(md)).toEqual([]);
    });
  });

  describe('warning shape, ordering and deduplication', () => {
    it('returns objects with severity, code, message and line only', () => {
      const warnings = analyzeMarkdown('- [ ] todo');
      expect(warnings).toHaveLength(1);
      expect(Object.keys(warnings[0]).sort()).toEqual(['code', 'line', 'message', 'severity']);
      expect(['warning', 'info']).toContain(warnings[0].severity);
      expect(typeof warnings[0].message).toBe('string');
    });

    it('orders warnings by line and deduplicates code+line', () => {
      const md = [
        '[code]plain[/code]',
        '- [ ] task <div>x</div>',
        '```',
        'unclosed'
      ].join('\n');
      const warnings = analyzeMarkdown(md);
      const lines = warnings.map(w => w.line);
      expect(lines).toEqual([...lines].sort((a, b) => a - b));
      const keys = warnings.map(w => `${w.code}:${w.line}`);
      expect(new Set(keys).size).toBe(keys.length);
      expect(warnings.map(w => w.code)).toEqual([
        'double-converted-code-tag',
        'unsupported-task-list',
        'raw-html',
        'unclosed-code-fence'
      ]);
    });

    it('hasWarnings reflects warning presence', () => {
      expect(hasWarnings('<div>x</div>')).toBe(true);
      expect(hasWarnings('plain text')).toBe(false);
    });
  });

  describe('getStats', () => {
    it('counts words, chars and lines', () => {
      expect(getStats('hello world')).toEqual({ words: 2, chars: 11, lines: 1 });
      expect(getStats('  hello   world \n next ')).toEqual({
        words: 3,
        chars: 23,
        lines: 2
      });
    });

    it('returns zeros for empty or non-string input', () => {
      expect(getStats('')).toEqual({ words: 0, chars: 0, lines: 0 });
      expect(getStats(null)).toEqual({ words: 0, chars: 0, lines: 0 });
      expect(getStats(undefined)).toEqual({ words: 0, chars: 0, lines: 0 });
      expect(getStats(123)).toEqual({ words: 0, chars: 0, lines: 0 });
    });

    it('handles CRLF and multi-line input', () => {
      expect(getStats('a\r\nb\r\nc')).toEqual({ words: 3, chars: 7, lines: 3 });
      expect(getStats('a\nb\n')).toEqual({ words: 2, chars: 4, lines: 3 });
    });

    it('handles unicode and whitespace-only text', () => {
      expect(getStats('héllo 🌍')).toEqual({ words: 2, chars: 8, lines: 1 });
      expect(getStats('   ')).toEqual({ words: 0, chars: 3, lines: 1 });
    });
  });
});
