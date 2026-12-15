// Pure markdown editing commands for the modal editor.
// No DOM, chrome.*, or storage access. Loaded as a plain browser script
// (global `MdSnCommands`) before editor/editor.js.
//
// Snapshot shape: { text, selectionStart, selectionEnd }
// Offsets are UTF-16 code unit indexes (same as textarea selectionStart/End
// and CodeMirror document offsets), so emoji/unicode are handled naturally.

(function (global) {
  'use strict';

  const MARKERS = Object.freeze({
    bold: ['**', '**'],
    italic: ['*', '*'],
    strikethrough: ['~~', '~~'],
    highlight: ['==', '=='],
    inlineCode: ['`', '`']
  });

  const PLACEHOLDERS = Object.freeze({
    bold: 'bold',
    italic: 'italic',
    strikethrough: 'strikethrough',
    highlight: 'highlight',
    inlineCode: 'code'
  });

  const TABLE_TEMPLATE =
    '| Column 1 | Column 2 |\n' +
    '|----------|----------|\n' +
    '| Cell 1   | Cell 2   |';

  // Canonical shortcut identifiers. "Mod" = Cmd on macOS, Ctrl elsewhere.
  // undo/redo are controller actions; the others map to command names.
  const SHORTCUT_COMMANDS = Object.freeze({
    'Mod-b': 'bold',
    'Mod-i': 'italic',
    'Mod-k': 'link',
    'Mod-e': 'inlineCode',
    'Mod-Shift-x': 'strikethrough',
    'Mod-z': 'undo',
    'Mod-Shift-z': 'redo',
    'Ctrl-y': 'redo',
    'Mod-]': 'indent',
    'Mod-[': 'outdent'
  });

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function normalizeSnapshot(snapshot) {
    const src = snapshot || {};
    const text = typeof src.text === 'string' ? src.text : '';
    let start = Number.isFinite(src.selectionStart) ? Math.trunc(src.selectionStart) : text.length;
    let end = Number.isFinite(src.selectionEnd) ? Math.trunc(src.selectionEnd) : start;
    start = clamp(start, 0, text.length);
    end = clamp(end, 0, text.length);
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    return { text, selectionStart: start, selectionEnd: end };
  }

  function result(text, selectionStart, selectionEnd) {
    return { text, selectionStart, selectionEnd };
  }

  function unchanged(s) {
    return result(s.text, s.selectionStart, s.selectionEnd);
  }

  // Returns { start, end, text } for the line containing `pos`.
  // `start` is the offset of the first character, `end` the offset of the
  // newline (or text.length). An offset pointing at a newline belongs to the
  // line that ends at that newline.
  function getLineRange(text, pos) {
    const t = typeof text === 'string' ? text : '';
    let p = Number.isFinite(pos) ? Math.trunc(pos) : 0;
    p = clamp(p, 0, t.length);
    const start = p <= 0 ? 0 : t.lastIndexOf('\n', p - 1) + 1;
    const nl = t.indexOf('\n', p);
    const end = nl === -1 ? t.length : nl;
    return { start, end, text: t.slice(start, end) };
  }

  // Selected block of complete lines. A non-empty selection ending exactly at
  // the start of a line does not pull that trailing line in; a selected
  // trailing newline is remembered so mapping preserves it.
  function getSelectedBlock(s) {
    const { text, selectionStart: start, selectionEnd: end } = s;
    const blockStart = getLineRange(text, start).start;
    let effectiveEnd = end;
    const trailingNewlineSelected = end > start && end > 0 && text[end - 1] === '\n';
    if (trailingNewlineSelected) effectiveEnd = end - 1;
    const lastLine = getLineRange(text, effectiveEnd);
    const blockEnd = lastLine.end;
    const blockText = text.slice(blockStart, blockEnd);
    const rawLines = blockText.split('\n');
    const lines = [];
    let offset = blockStart;
    for (let i = 0; i < rawLines.length; i++) {
      const content = rawLines[i];
      lines.push({ start: offset, end: offset + content.length, content });
      offset += content.length + 1;
    }
    return { blockStart, blockEnd, lines, trailingNewlineSelected };
  }

  // Maps an offset inside an old line to the corresponding offset in the
  // transformed line using common prefix/suffix around the change.
  function mapRelativeOffset(oldContent, newContent, rel) {
    if (oldContent === newContent) return rel;
    const oldLen = oldContent.length;
    const newLen = newContent.length;
    let prefix = 0;
    while (prefix < oldLen && prefix < newLen && oldContent[prefix] === newContent[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < oldLen - prefix &&
      suffix < newLen - prefix &&
      oldContent[oldLen - 1 - suffix] === newContent[newLen - 1 - suffix]
    ) {
      suffix++;
    }
    if (rel <= prefix) return rel;
    if (rel >= oldLen - suffix) {
      return clamp(newLen - (oldLen - rel), 0, newLen);
    }
    return clamp(prefix + (rel - prefix), prefix, newLen - suffix);
  }

  function mapBlockResult(s, block, newLines) {
    const newBlock = newLines.join('\n');
    const newText = s.text.slice(0, block.blockStart) + newBlock + s.text.slice(block.blockEnd);
    const newBlockEnd = block.blockStart + newBlock.length;
    const maps = [];
    let offset = 0;
    for (let i = 0; i < block.lines.length; i++) {
      const line = block.lines[i];
      const newContent = newLines[i];
      const newStart = block.blockStart + offset;
      maps.push({
        oldStart: line.start,
        oldEnd: line.end,
        oldContent: line.content,
        newStart,
        newEnd: newStart + newContent.length,
        newContent
      });
      offset += newContent.length + 1;
    }

    function mapPos(pos) {
      if (maps.length === 0) return block.blockStart;
      let chosen = maps[maps.length - 1];
      for (let i = 0; i < maps.length; i++) {
        const m = maps[i];
        if (pos >= m.oldStart && pos <= m.oldEnd) {
          chosen = m;
          break;
        }
      }
      const rel = clamp(pos - chosen.oldStart, 0, chosen.oldContent.length);
      return chosen.newStart + mapRelativeOffset(chosen.oldContent, chosen.newContent, rel);
    }

    const newStart = mapPos(s.selectionStart);
    let newEnd;
    if (block.trailingNewlineSelected && s.selectionEnd > block.blockEnd) {
      newEnd = newBlockEnd + (s.selectionEnd - block.blockEnd);
    } else {
      newEnd = mapPos(s.selectionEnd);
    }
    const safeStart = clamp(newStart, 0, newText.length);
    const safeEnd = clamp(newEnd, safeStart, newText.length);
    return result(newText, safeStart, safeEnd);
  }

  function transformSelectedLines(s, transformLine) {
    const block = getSelectedBlock(s);
    const newLines = block.lines.map((line, index) =>
      transformLine(line.content, index, block.lines)
    );
    return mapBlockResult(s, block, newLines);
  }

  // ---------- Inline formatting ----------

  function wrapSegments(line, open, close) {
    // Preserve leading/trailing whitespace, toggle markers on the core text.
    const leadMatch = /^\s*/.exec(line);
    const lead = leadMatch ? leadMatch[0] : '';
    const rest = line.slice(lead.length);
    const trailMatch = /\s*$/.exec(rest);
    const trail = trailMatch ? trailMatch[0] : '';
    const core = rest.slice(0, rest.length - trail.length);
    if (core === '') return line;
    if (
      core.length >= open.length + close.length &&
      core.startsWith(open) &&
      core.endsWith(close)
    ) {
      return lead + core.slice(open.length, core.length - close.length) + trail;
    }
    return lead + open + core + close + trail;
  }

  function applyInlineCommand(s, key) {
    const markers = MARKERS[key];
    const open = markers[0];
    const close = markers[1];
    const placeholder = PLACEHOLDERS[key];
    const text = s.text;
    const start = s.selectionStart;
    const end = s.selectionEnd;

    if (start === end) {
      const insertion = open + placeholder + close;
      const newText = text.slice(0, start) + insertion + text.slice(end);
      const phStart = start + open.length;
      return result(newText, phStart, phStart + placeholder.length);
    }

    const selected = text.slice(start, end);
    const before = text.slice(0, start);
    const after = text.slice(end);

    if (selected.includes('\n')) {
      // If the entire multiline selection is already wrapped, unwrap the
      // outer markers first.
      if (
        selected.length >= open.length + close.length &&
        selected.startsWith(open) &&
        selected.endsWith(close)
      ) {
        const inner = selected.slice(open.length, selected.length - close.length);
        const newText = before + inner + after;
        return result(newText, start, start + inner.length);
      }
      // Otherwise apply per line so inline formatting never spans newlines.
      const block = getSelectedBlock(s);
      const newLines = block.lines.map((line) => wrapSegments(line.content, open, close));
      return mapBlockResult(s, block, newLines);
    }

    if (
      selected.length >= open.length + close.length &&
      selected.startsWith(open) &&
      selected.endsWith(close)
    ) {
      const inner = selected.slice(open.length, selected.length - close.length);
      return result(before + inner + after, start, start + inner.length);
    }

    if (before.endsWith(open) && after.startsWith(close)) {
      const newBefore = before.slice(0, before.length - open.length);
      const newAfter = after.slice(close.length);
      return result(newBefore + selected + newAfter, start - open.length, end - open.length);
    }

    const wrapped = open + selected + close;
    return result(before + wrapped + after, start + open.length, end + open.length);
  }

  // ---------- Line-based commands ----------

  function stripListPrefix(line) {
    const m = /^([ \t]*)(?:([-*+])|(\d+)([.)]))([ \t]+)(.*)$/.exec(line);
    if (!m) return null;
    return { indent: m[1], marker: m[2] || (m[3] + m[4]), rest: m[6] };
  }

  function applyHeading(s, level) {
    if (!Number.isInteger(level) || level < 0 || level > 6) return unchanged(s);
    const headingRegex = /^(#{1,6})(?=[ \t]|$)/;
    const stripHeading = (line) => line.replace(/^#{1,6}(?:[ \t]+|$)/, '');
    const block = getSelectedBlock(s);
    const nonBlank = block.lines.filter((l) => l.content.trim() !== '');
    if (nonBlank.length === 0) return unchanged(s);

    if (level === 0) {
      return transformSelectedLines(s, (line) =>
        line.trim() === '' ? line : stripHeading(line)
      );
    }

    const allSameLevel = nonBlank.every((l) => {
      const m = headingRegex.exec(l.content);
      return !!m && m[1].length === level;
    });

    if (allSameLevel) {
      return transformSelectedLines(s, (line) =>
        line.trim() === '' ? line : stripHeading(line)
      );
    }

    const prefix = '#'.repeat(level) + ' ';
    return transformSelectedLines(s, (line) => {
      if (line.trim() === '') return line;
      return prefix + stripHeading(line);
    });
  }

  function applyBulletList(s) {
    const block = getSelectedBlock(s);
    const nonBlank = block.lines.filter((l) => l.content.trim() !== '');
    if (nonBlank.length === 0) return unchanged(s);
    const allBullet = nonBlank.every((l) => /^[ \t]*[-*+][ \t]+/.test(l.content));

    return transformSelectedLines(s, (line) => {
      if (line.trim() === '') return line;
      const parsed = stripListPrefix(line);
      const lead = /^[ \t]*/.exec(line)[0];
      const rest = parsed ? parsed.rest : line.slice(lead.length);
      if (allBullet) return (parsed ? parsed.indent : lead) + rest;
      return (parsed ? parsed.indent : lead) + '- ' + rest;
    });
  }

  function applyOrderedList(s) {
    const block = getSelectedBlock(s);
    const nonBlank = block.lines.filter((l) => l.content.trim() !== '');
    if (nonBlank.length === 0) return unchanged(s);
    const allOrdered = nonBlank.every((l) => /^[ \t]*\d+[.)][ \t]+/.test(l.content));
    let counter = 0;

    return transformSelectedLines(s, (line) => {
      if (line.trim() === '') return line;
      const parsed = stripListPrefix(line);
      const lead = /^[ \t]*/.exec(line)[0];
      const indent = parsed ? parsed.indent : lead;
      const rest = parsed ? parsed.rest : line.slice(lead.length);
      if (allOrdered) return indent + rest;
      counter++;
      return indent + counter + '. ' + rest;
    });
  }

  function applyQuote(s) {
    const block = getSelectedBlock(s);
    const nonBlank = block.lines.filter((l) => l.content.trim() !== '');
    if (nonBlank.length === 0) return unchanged(s);
    const allQuote = nonBlank.every((l) => /^[ \t]*>/.test(l.content));

    return transformSelectedLines(s, (line) => {
      if (line.trim() === '') return line;
      if (allQuote) return line.replace(/^([ \t]*)>[ \t]?/, '$1');
      if (/^[ \t]*>/.test(line)) return line;
      return line.replace(/^([ \t]*)/, '$1> ');
    });
  }

  function applyIndent(s, direction) {
    // direction 'indent' | 'outdent'
    if (direction === 'indent' && s.selectionStart === s.selectionEnd) {
      // Collapsed caret: insert two spaces at the caret.
      const at = s.selectionStart;
      const newText = s.text.slice(0, at) + '  ' + s.text.slice(at);
      return result(newText, at + 2, at + 2);
    }
    if (direction === 'indent') {
      return transformSelectedLines(s, (line) =>
        line.length === 0 ? line : '  ' + line
      );
    }
    return transformSelectedLines(s, (line) =>
      line.replace(/^(?: {1,2}|\t)/, '')
    );
  }

  function isFenceLine(line) {
    return /^\s*```/.test(line);
  }

  function previousLine(text, lineStart) {
    if (lineStart <= 0) return null;
    const prevEnd = lineStart - 1;
    const prevStart = prevEnd === 0 ? 0 : text.lastIndexOf('\n', prevEnd - 1) + 1;
    return { start: prevStart, end: prevEnd, text: text.slice(prevStart, prevEnd) };
  }

  function nextLine(text, lineEnd) {
    if (lineEnd >= text.length || text[lineEnd] !== '\n') return null;
    const nextStart = lineEnd + 1;
    if (nextStart > text.length) return null;
    const nl = text.indexOf('\n', nextStart);
    const nextEnd = nl === -1 ? text.length : nl;
    return { start: nextStart, end: nextEnd, text: text.slice(nextStart, nextEnd) };
  }

  function applyCodeBlock(s) {
    const text = s.text;

    if (s.selectionStart === s.selectionEnd) {
      const caret = s.selectionStart;
      const line = getLineRange(text, caret);
      const prev = previousLine(text, line.start);
      const next = nextLine(text, line.end);
      if (prev && next && isFenceLine(prev.text) && isFenceLine(next.text)) {
        const newText = text.slice(0, prev.start) + line.text + text.slice(next.end);
        const newCaret = prev.start + (caret - line.start);
        return result(newText, newCaret, newCaret);
      }
      if (line.text.trim() === '') {
        const block = '```\n\n```';
        const newText = text.slice(0, line.start) + block + text.slice(line.end);
        const newCaret = line.start + 4;
        return result(newText, newCaret, newCaret);
      }
      const open = '```\n';
      const close = '\n```';
      const newText = text.slice(0, line.start) + open + line.text + close + text.slice(line.end);
      const newCaret = caret + open.length;
      return result(newText, newCaret, newCaret);
    }

    const block = getSelectedBlock(s);
    const lineContents = block.lines.map((l) => l.content);

    // Selected block already fenced -> unwrap fences.
    if (
      lineContents.length >= 2 &&
      isFenceLine(lineContents[0]) &&
      isFenceLine(lineContents[lineContents.length - 1])
    ) {
      const firstLine = block.lines[0];
      const lastLine = block.lines[block.lines.length - 1];
      const innerStart = firstLine.end + 1;
      const innerEnd = lastLine.start - 1;
      if (innerStart <= innerEnd) {
        const inner = text.slice(innerStart, innerEnd);
        const newText = text.slice(0, block.blockStart) + inner + text.slice(block.blockEnd);
        return result(newText, block.blockStart, block.blockStart + inner.length);
      }
    }

    // Selected block sits between immediate fence lines -> unwrap them.
    const prev = previousLine(text, block.blockStart);
    const next = nextLine(text, block.blockEnd);
    if (prev && next && isFenceLine(prev.text) && isFenceLine(next.text)) {
      const content = text.slice(block.blockStart, block.blockEnd);
      const newText = text.slice(0, prev.start) + content + text.slice(next.end);
      const removedPrefix = block.blockStart - prev.start;
      const innerEndAbs = prev.start + content.length;
      const newStart = clamp(s.selectionStart - removedPrefix, prev.start, innerEndAbs);
      const newEnd = clamp(s.selectionEnd - removedPrefix, newStart, innerEndAbs);
      return result(newText, newStart, newEnd);
    }

    // Wrap the selected complete lines.
    const open = '```\n';
    const close = '\n```';
    const content = text.slice(block.blockStart, block.blockEnd);
    const newText =
      text.slice(0, block.blockStart) + open + content + close + text.slice(block.blockEnd);
    const contentStart = block.blockStart + open.length;
    const contentEnd = contentStart + content.length;
    const newStart = clamp(s.selectionStart + open.length, contentStart, contentEnd);
    const newEnd = clamp(s.selectionEnd + open.length, newStart, contentEnd);
    return result(newText, newStart, newEnd);
  }

  function applyHorizontalRule(s) {
    const text = s.text;
    const block = getSelectedBlock(s);
    const blockText = text.slice(block.blockStart, block.blockEnd);

    if (block.lines.length === 1 && blockText.trim() === '') {
      // Replace an empty line with the rule.
      const newText = text.slice(0, block.blockStart) + '---' + text.slice(block.blockEnd);
      const caret = block.blockStart + 3;
      return result(newText, caret, caret);
    }

    // Insert a fenced-off rule after the selected block's last line.
    const at = block.blockEnd;
    const insertion = '\n\n---\n';
    const newText = text.slice(0, at) + insertion + text.slice(at);
    const caret = at + 5; // after ---, before the trailing newline
    return result(newText, caret, caret);
  }

  function applyTable(s) {
    const text = s.text;
    const before = text.slice(0, s.selectionStart);
    const after = text.slice(s.selectionEnd);
    const lead = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const trail = after.length > 0 && !after.startsWith('\n') ? '\n' : '';
    const insertion = lead + TABLE_TEMPLATE + trail;
    const newText = before + insertion + after;
    const label = 'Column 1';
    const labelStart = s.selectionStart + lead.length + TABLE_TEMPLATE.indexOf(label);
    return result(newText, labelStart, labelStart + label.length);
  }

  // ---------- Insertions ----------

  function isSafeUrl(url) {
    if (typeof url !== 'string') return false;
    if (url.length === 0) return false;
    // Reject whitespace and control characters (including unicode spaces).
    if (/[\s\u0000-\u001F\u007F]/.test(url)) return false;
    const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      return scheme === 'http' || scheme === 'https' || scheme === 'mailto';
    }
    // Relative path, fragment, query, root-relative path, etc.
    return true;
  }

  function applyLinkOrImage(s, options, isImage) {
    const opts = options || {};
    const url = opts.url;
    if (!isSafeUrl(url)) return unchanged(s);
    const selected = s.text.slice(s.selectionStart, s.selectionEnd);
    const explicit = isImage ? opts.alt : opts.text;
    let label;
    if (typeof explicit === 'string' && explicit.length > 0) {
      label = explicit;
    } else if (selected.length > 0) {
      label = selected;
    } else {
      label = isImage ? 'alt text' : 'link text';
    }
    const prefix = isImage ? '![' : '[';
    const insertion = prefix + label + '](' + url + ')';
    const before = s.text.slice(0, s.selectionStart);
    const after = s.text.slice(s.selectionEnd);
    const newText = before + insertion + after;
    const labelStart = s.selectionStart + prefix.length;
    return result(newText, labelStart, labelStart + label.length);
  }

  function applyAlert(s, name) {
    if (typeof name !== 'string') return unchanged(s);
    const trimmed = name.trim();
    if (trimmed === '' || /[\r\n]/.test(trimmed)) return unchanged(s);
    const upper = trimmed.toUpperCase();
    const syntax = '> [!' + upper + ']\n> ';
    const before = s.text.slice(0, s.selectionStart);
    const after = s.text.slice(s.selectionEnd);
    const lead = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const insertion = lead + syntax;
    const newText = before + insertion + after;
    const caret = s.selectionStart + insertion.length;
    return result(newText, caret, caret);
  }

  function applySnippet(s, content) {
    if (typeof content !== 'string' || content.length === 0) return unchanged(s);
    const before = s.text.slice(0, s.selectionStart);
    const after = s.text.slice(s.selectionEnd);
    const lead = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const insertion = lead + content;
    const newText = before + insertion + after;
    const caret = s.selectionStart + insertion.length;
    return result(newText, caret, caret);
  }

  // ---------- Enter continuation (list/quote) ----------

  // Returns the next snapshot when Enter should continue a list/quote, or
  // null when the browser's native newline behavior should apply.
  function getEnterBehavior(snapshot) {
    const s = normalizeSnapshot(snapshot);
    if (s.selectionStart !== s.selectionEnd) return null;
    const caret = s.selectionStart;
    const text = s.text;
    const line = getLineRange(text, caret);

    const beforeText = text.slice(0, line.start);
    const fenceCount = beforeText
      .split('\n')
      .filter((l) => isFenceLine(l)).length;
    if (fenceCount % 2 === 1) return null;

    const caretOnLine = caret - line.start;

    const listMatch = /^([ \t]*)([-*+]|\d+([.)]))([ \t]+)(.*)$/.exec(line.text);
    if (listMatch) {
      const indent = listMatch[1];
      const marker = listMatch[2];
      const spacing = listMatch[4];
      const rest = listMatch[5];
      const contentOnset = indent.length + marker.length + spacing.length;
      if (caretOnLine < contentOnset) return null;
      if (rest.trim() === '') {
        // Empty item: clear the marker.
        const newText = text.slice(0, line.start) + indent + text.slice(line.end);
        const newCaret = line.start + indent.length;
        return result(newText, newCaret, newCaret);
      }
      let nextMarker = marker;
      if (/^\d+[.)]$/.test(marker)) {
        const digits = parseInt(marker.slice(0, -1), 10);
        nextMarker = (digits + 1) + marker.slice(-1);
      }
      const insertion = '\n' + indent + nextMarker + ' ';
      const newText = text.slice(0, caret) + insertion + text.slice(caret);
      const newCaret = caret + insertion.length;
      return result(newText, newCaret, newCaret);
    }

    const quoteMatch = /^([ \t]*)>[ \t]?(.*)$/.exec(line.text);
    if (quoteMatch) {
      const indent = quoteMatch[1];
      const rest = quoteMatch[2];
      const contentOnset = indent.length + 1 + (line.text[indent.length + 1] === ' ' ? 1 : 0);
      if (caretOnLine < contentOnset) return null;
      if (rest.trim() === '') {
        const newText = text.slice(0, line.start) + indent + text.slice(line.end);
        const newCaret = line.start + indent.length;
        return result(newText, newCaret, newCaret);
      }
      const insertion = '\n' + indent + '> ';
      const newText = text.slice(0, caret) + insertion + text.slice(caret);
      const newCaret = caret + insertion.length;
      return result(newText, newCaret, newCaret);
    }

    return null;
  }

  // ---------- Dispatcher ----------

  function applyMarkdownCommand(snapshot, command) {
    const s = normalizeSnapshot(snapshot);
    if (!command) return unchanged(s);
    const type =
      typeof command === 'string'
        ? command
        : command.type || command.name || command.command;
    const opts = typeof command === 'object' && command !== null ? command : {};

    switch (type) {
      case 'bold':
      case 'italic':
      case 'strikethrough':
      case 'highlight':
      case 'inlineCode':
        return applyInlineCommand(s, type);
      case 'heading': {
        const level = opts.level === undefined ? 1 : Number(opts.level);
        return applyHeading(s, level);
      }
      case 'bulletList':
        return applyBulletList(s);
      case 'orderedList':
        return applyOrderedList(s);
      case 'quote':
        return applyQuote(s);
      case 'codeBlock':
        return applyCodeBlock(s);
      case 'horizontalRule':
        return applyHorizontalRule(s);
      case 'table':
        return applyTable(s);
      case 'link':
        return applyLinkOrImage(s, opts, false);
      case 'image':
        return applyLinkOrImage(s, opts, true);
      case 'alert':
        return applyAlert(s, opts.name);
      case 'snippet':
        return applySnippet(s, opts.content);
      case 'insertText': {
        const insertion = typeof opts.text === 'string' ? opts.text : '';
        const newText =
          s.text.slice(0, s.selectionStart) + insertion + s.text.slice(s.selectionEnd);
        const caret = s.selectionStart + insertion.length;
        return result(newText, caret, caret);
      }
      case 'indent':
        return applyIndent(s, 'indent');
      case 'outdent':
        return applyIndent(s, 'outdent');
      default:
        return unchanged(s);
    }
  }

  global.MdSnCommands = {
    applyMarkdownCommand,
    isSafeUrl,
    getLineRange,
    getEnterBehavior,
    SHORTCUT_COMMANDS,
    PLACEHOLDERS,
    MARKERS,
    TABLE_TEMPLATE
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
