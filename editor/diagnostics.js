// Non-blocking Markdown diagnostics and basic text stats for the editor UI.
// Plain IIFE exposing global MdSnDiagnostics.
(function(root) {
  'use strict';

  const FENCE_LINE = /^\s*```/;
  const TASK_LINE = /^\s*[-*+]\s+\[[ xX]\]/;
  const CODE_WRAPPER = /\[\/?code\]/i;
  const SEPARATOR_CELL = /^:?-+:?$/;
  const RAW_HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;
  const AUTOLINK_HTTP = /^(?:https?|ftp):\/\//i;
  const AUTOLINK_MAILTO = /^mailto:/i;
  const AUTOLINK_EMAIL = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

  function asString(text) {
    return typeof text === 'string' ? text : '';
  }

  // Replace inline code spans with spaces (preserving length) so they do not
  // trigger raw-html / task-list / table checks.
  function maskInlineCode(line) {
    let result = '';
    let i = 0;
    while (i < line.length) {
      if (line[i] === '`') {
        let run = 1;
        while (line[i + run] === '`') run++;
        const fence = '`'.repeat(run);
        const close = line.indexOf(fence, i + run);
        if (close !== -1) {
          result += ' '.repeat(close + run - i);
          i = close + run;
          continue;
        }
        result += line.slice(i, i + run);
        i += run;
      } else {
        result += line[i];
        i++;
      }
    }
    return result;
  }

  function isAutolinkInner(inner) {
    if (AUTOLINK_HTTP.test(inner)) return true;
    if (AUTOLINK_MAILTO.test(inner)) return true;
    if (AUTOLINK_EMAIL.test(inner)) return true;
    return false;
  }

  function containsRawHtml(maskedLine) {
    RAW_HTML_TAG.lastIndex = 0;
    let match;
    while ((match = RAW_HTML_TAG.exec(maskedLine)) !== null) {
      const raw = match[0];
      const bodyStart = raw.slice(0, 2) === '</' ? 2 : 1;
      const inner = raw.slice(bodyStart, -1).trim();
      if (isAutolinkInner(inner)) continue;
      return true;
    }
    return false;
  }

  function splitTableRow(maskedLine) {
    let s = maskedLine.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(cell => cell.trim());
  }

  function isValidSeparatorRow(cells) {
    return cells.length > 0 && cells.every(cell => SEPARATOR_CELL.test(cell));
  }

  function analyzeMarkdown(text) {
    if (typeof text !== 'string' || text === '') return [];

    const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
    const n = rawLines.length;
    const skipLine = new Array(n).fill(false);
    const maskedLines = new Array(n).fill('');

    const events = [];
    let seq = 0;
    function add(severity, code, message, line) {
      events.push({ severity, code, message, line, __seq: seq++ });
    }

    let inFence = false;
    let fenceOpenLine = null;
    for (let i = 0; i < n; i++) {
      const line = rawLines[i];
      if (FENCE_LINE.test(line)) {
        skipLine[i] = true;
        if (!inFence) {
          inFence = true;
          fenceOpenLine = i + 1;
        } else {
          inFence = false;
          fenceOpenLine = null;
        }
        continue;
      }
      if (inFence) {
        skipLine[i] = true;
        continue;
      }
      maskedLines[i] = maskInlineCode(line);
    }

    if (inFence && fenceOpenLine !== null) {
      add('warning', 'unclosed-code-fence',
        'Code fence opened here is never closed; the rest of the document will render as code.',
        fenceOpenLine);
    }

    let doubleCodeWarned = false;

    for (let i = 0; i < n; i++) {
      if (skipLine[i]) continue;
      const masked = maskedLines[i];
      const lineNo = i + 1;

      if (TASK_LINE.test(masked)) {
        add('warning', 'unsupported-task-list',
          'Task lists are not supported by the converter and will not render checkboxes.',
          lineNo);
      }

      if (containsRawHtml(masked)) {
        add('warning', 'raw-html',
          'Raw HTML detected; unsupported or unsafe tags/attributes may be stripped in preview.',
          lineNo);
      }

      if (!doubleCodeWarned && CODE_WRAPPER.test(masked)) {
        doubleCodeWarned = true;
        add('warning', 'double-converted-code-tag',
          'Input contains a ServiceNow [code] wrapper; it may already have been converted.',
          1);
      }
    }

    // Pipe-table analysis over contiguous blocks of pipe-containing lines.
    let i = 0;
    while (i < n) {
      if (skipLine[i] || !maskedLines[i].trim() || maskedLines[i].indexOf('|') === -1) {
        i++;
        continue;
      }
      let j = i;
      while (j < n && !skipLine[j] && maskedLines[j].trim() && maskedLines[j].indexOf('|') !== -1) {
        j++;
      }
      const block = [];
      for (let k = i; k < j; k++) block.push(k);

      if (block.length >= 2) {
        const hasOuterPipe = block.some(idx => {
          const t = maskedLines[idx].trim();
          return t.startsWith('|') || t.endsWith('|');
        });
        const secondCells = splitTableRow(maskedLines[block[1]]);
        const hasSeparatorishCell = secondCells.some(cell => /^:?-{3,}:?$/.test(cell));
        const looksLikeTable = hasOuterPipe || isValidSeparatorRow(secondCells) || hasSeparatorishCell;
        if (looksLikeTable) {
          analyzeTableBlock(block);
        }
      }
      i = j;
    }

    function analyzeTableBlock(block) {
      const headerCells = splitTableRow(maskedLines[block[0]]);
      const expected = headerCells.length;
      const sepIdx = block[1];
      const sepCells = splitTableRow(maskedLines[sepIdx]);

      if (!isValidSeparatorRow(sepCells)) {
        add('warning', 'malformed-table',
          'Table separator row is missing or invalid.',
          sepIdx + 1);
      } else if (sepCells.length !== expected) {
        add('warning', 'malformed-table',
          `Table separator row has ${sepCells.length} column(s); expected ${expected}.`,
          sepIdx + 1);
      }

      for (let b = 2; b < block.length; b++) {
        const idx = block[b];
        const cells = splitTableRow(maskedLines[idx]);
        if (cells.length !== expected) {
          add('warning', 'malformed-table',
            `Table row has ${cells.length} column(s); expected ${expected}.`,
            idx + 1);
        }
      }
    }

    // Deduplicate by code+line and order deterministically by line.
    events.sort((a, b) => (a.line - b.line) || (a.__seq - b.__seq));
    const seen = new Set();
    const warnings = [];
    for (const event of events) {
      const key = `${event.code}:${event.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      warnings.push({
        severity: event.severity,
        code: event.code,
        message: event.message,
        line: event.line
      });
    }
    return warnings;
  }

  function getStats(text) {
    if (typeof text !== 'string' || text.length === 0) {
      return { words: 0, chars: 0, lines: 0 };
    }
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const chars = text.length;
    const lines = text.split(/\r?\n/).length;
    return { words, chars, lines };
  }

  function hasWarnings(text) {
    return analyzeMarkdown(text).some(w => w.severity === 'warning');
  }

  const api = {
    analyzeMarkdown,
    getStats,
    hasWarnings
  };

  root.MdSnDiagnostics = api;
  if (typeof window !== 'undefined' && window && window !== root) {
    window.MdSnDiagnostics = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
