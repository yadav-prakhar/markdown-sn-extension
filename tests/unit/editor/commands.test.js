import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

function loadCommands() {
  delete globalThis.MdSnCommands;
  loadSource('editor/commands.js');
  return globalThis.MdSnCommands;
}

let Cmd;

beforeEach(() => {
  Cmd = loadCommands();
});

function snap(text, selectionStart = text.length, selectionEnd = selectionStart) {
  return { text, selectionStart, selectionEnd };
}

function run(text, selectionStart, selectionEnd, command) {
  return Cmd.applyMarkdownCommand(snap(text, selectionStart, selectionEnd), command);
}

describe('MdSnCommands global', () => {
  it('loads as a plain global script without touching DOM or chrome', () => {
    expect(Cmd).toBeTruthy();
    expect(typeof Cmd.applyMarkdownCommand).toBe('function');
    expect(typeof Cmd.isSafeUrl).toBe('function');
    expect(typeof Cmd.getLineRange).toBe('function');
    expect(typeof Cmd.getEnterBehavior).toBe('function');
    expect(typeof Cmd.SHORTCUT_COMMANDS).toBe('object');
  });

  it('exports expected shortcut map', () => {
    expect(Cmd.SHORTCUT_COMMANDS).toMatchObject({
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
    expect(Object.keys(Cmd.SHORTCUT_COMMANDS)).not.toContain('Mod-s');
    expect(Object.keys(Cmd.SHORTCUT_COMMANDS)).not.toContain('Mod-Enter');
  });

  it('getLineRange returns line bounds', () => {
    expect(Cmd.getLineRange('abc\ndef', 0)).toEqual({ start: 0, end: 3, text: 'abc' });
    expect(Cmd.getLineRange('abc\ndef', 3)).toEqual({ start: 0, end: 3, text: 'abc' });
    expect(Cmd.getLineRange('abc\ndef', 4)).toEqual({ start: 4, end: 7, text: 'def' });
    expect(Cmd.getLineRange('abc\ndef', 7)).toEqual({ start: 4, end: 7, text: 'def' });
    expect(Cmd.getLineRange('abc\n', 4)).toEqual({ start: 4, end: 4, text: '' });
    expect(Cmd.getLineRange('\nabc', 0)).toEqual({ start: 0, end: 0, text: '' });
  });
});

describe('inline formatting commands', () => {
  const inlineCases = [
    { command: 'bold', open: '**', close: '**', placeholder: 'bold' },
    { command: 'italic', open: '*', close: '*', placeholder: 'italic' },
    { command: 'strikethrough', open: '~~', close: '~~', placeholder: 'strikethrough' },
    { command: 'highlight', open: '==', close: '==', placeholder: 'highlight' },
    { command: 'inlineCode', open: '`', close: '`', placeholder: 'code' }
  ];

  for (const { command, open, close, placeholder } of inlineCases) {
    it(`${command}: empty selection inserts and selects placeholder`, () => {
      const out = run('hello ', 6, 6, command);
      expect(out.text).toBe(`hello ${open}${placeholder}${close}`);
      expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe(placeholder);
      expect(out.selectionStart).toBe(6 + open.length);
      expect(out.selectionEnd).toBe(6 + open.length + placeholder.length);
    });

    it(`${command}: wraps selection and keeps inner text selected`, () => {
      const out = run('hello world', 0, 5, command);
      expect(out.text).toBe(`${open}hello${close} world`);
      expect(out.selectionStart).toBe(open.length);
      expect(out.selectionEnd).toBe(open.length + 5);
    });

    it(`${command}: toggles off when selection includes markers`, () => {
      const wrapped = `${open}hello${close}`;
      const out = run(wrapped, 0, wrapped.length, command);
      expect(out.text).toBe('hello');
      expect(out.selectionStart).toBe(0);
      expect(out.selectionEnd).toBe(5);
    });

    it(`${command}: toggles off when selection is inside immediate markers`, () => {
      const wrapped = `${open}hello${close}`;
      const out = run(wrapped, open.length, open.length + 5, command);
      expect(out.text).toBe('hello');
      expect(out.selectionStart).toBe(0);
      expect(out.selectionEnd).toBe(5);
    });
  }

  it('italic unwraps one level of overlapping bold markers', () => {
    const out = run('**hello**', 2, 7, 'italic');
    expect(out.text).toBe('*hello*');
    expect(out.selectionStart).toBe(1);
    expect(out.selectionEnd).toBe(6);
  });

  it('accepts object command descriptors', () => {
    const out = run('hello', 0, 5, { type: 'bold' });
    expect(out.text).toBe('**hello**');
  });

  it('multiline selection applies per line without spanning newlines', () => {
    const text = 'foo\nbar\nbaz';
    const out = run(text, 0, text.length, 'bold');
    expect(out.text).toBe('**foo**\n**bar**\n**baz**');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('**foo**\n**bar**\n**baz**');
  });

  it('multiline selection preserves blank lines', () => {
    const text = 'foo\n\nbar';
    const out = run(text, 0, text.length, 'italic');
    expect(out.text).toBe('*foo*\n\n*bar*');
  });

  it('multiline selection toggles each line independently', () => {
    const text = '**foo**\nbar';
    const out = run(text, 0, text.length, 'bold');
    expect(out.text).toBe('foo\n**bar**');
  });

  it('multiline selection preserves line whitespace around markers', () => {
    const text = '  foo  \n  bar';
    const out = run(text, 0, text.length, 'bold');
    expect(out.text).toBe('  **foo**  \n  **bar**');
  });

  it('multiline selection unwraps outer markers that span newlines', () => {
    const text = '**foo\nbar**';
    const out = run(text, 0, text.length, 'bold');
    expect(out.text).toBe('foo\nbar');
    expect(out.selectionStart).toBe(0);
    expect(out.selectionEnd).toBe(7);
  });

  it('handles unicode/emoji using UTF-16 offsets', () => {
    const text = '😀 hi';
    const out = run(text, 3, 5, 'bold');
    expect(out.text).toBe('😀 **hi**');
    expect(out.selectionStart).toBe(5);
    expect(out.selectionEnd).toBe(7);
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('hi');

    const emoji = run('😀', 0, 2, 'italic');
    expect(emoji.text).toBe('*😀*');
    expect(emoji.text.slice(emoji.selectionStart, emoji.selectionEnd)).toBe('😀');
  });

  it('clamps out-of-range selections and swaps reversed ranges', () => {
    const out = Cmd.applyMarkdownCommand(
      { text: 'abc', selectionStart: 99, selectionEnd: -5 },
      'bold'
    );
    expect(out.text).toBe('**abc**');
    expect(out.selectionStart).toBe(2);
    expect(out.selectionEnd).toBe(5);
  });
});

describe('heading command', () => {
  it('adds a heading to the current line', () => {
    const out = run('hello', 0, 0, { type: 'heading', level: 2 });
    expect(out.text).toBe('## hello');
    expect(out.selectionStart).toBe(0);
    expect(out.selectionEnd).toBe(0);
  });

  it('preserves caret position inside line content', () => {
    const out = run('hello', 2, 2, { type: 'heading', level: 2 });
    expect(out.text).toBe('## hello');
    expect(out.text.slice(0, out.selectionStart)).toBe('## he');
  });

  it('replaces an existing heading level', () => {
    const out = run('### title', 0, 0, { type: 'heading', level: 1 });
    expect(out.text).toBe('# title');
  });

  it('toggles off when all selected nonblank lines already use that level', () => {
    const text = '## a\n## b';
    const out = run(text, 0, text.length, { type: 'heading', level: 2 });
    expect(out.text).toBe('a\nb');
  });

  it('level 0 strips existing heading markers (Normal)', () => {
    const text = '# a\n### b\nplain\n\n#### c';
    const out = run(text, 0, text.length, { type: 'heading', level: 0 });
    expect(out.text).toBe('a\nb\nplain\n\nc');
  });

  it('applies to each nonblank line and preserves blank lines', () => {
    const text = 'a\n\nb';
    const out = run(text, 0, text.length, { type: 'heading', level: 1 });
    expect(out.text).toBe('# a\n\n# b');
  });

  it('supersedes mixed heading levels', () => {
    const text = '# a\n### b';
    const out = run(text, 0, text.length, { type: 'heading', level: 2 });
    expect(out.text).toBe('## a\n## b');
  });

  it('leaves blank-only selections unchanged', () => {
    const out = run('   \n\n', 0, 5, { type: 'heading', level: 2 });
    expect(out.text).toBe('   \n\n');
  });

  it('ignores invalid heading levels', () => {
    expect(run('hi', 0, 2, { type: 'heading', level: 7 }).text).toBe('hi');
    expect(run('hi', 0, 2, { type: 'heading', level: -1 }).text).toBe('hi');
    expect(run('hi', 0, 2, { type: 'heading', level: 1.5 }).text).toBe('hi');
  });
});

describe('list and quote commands', () => {
  it('bulletList adds markers to selected lines, preserving blank lines', () => {
    const text = 'one\n\ntwo';
    const out = run(text, 0, text.length, 'bulletList');
    expect(out.text).toBe('- one\n\n- two');
  });

  it('bulletList toggles off when all lines are already bullet items', () => {
    const text = '- one\n- two';
    const out = run(text, 0, text.length, 'bulletList');
    expect(out.text).toBe('one\ntwo');
  });

  it('bulletList converts ordered items and preserves indentation', () => {
    const text = '1. one\n  * two';
    const out = run(text, 0, text.length, 'bulletList');
    expect(out.text).toBe('- one\n  - two');
  });

  it('bulletList converts mixed bullet/plain lines without doubling markers', () => {
    const text = '- one\ntwo';
    const out = run(text, 0, text.length, 'bulletList');
    expect(out.text).toBe('- one\n- two');
  });

  it('bulletList on caret line', () => {
    const out = run('item', 4, 4, 'bulletList');
    expect(out.text).toBe('- item');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('');
    expect(out.text.slice(0, out.selectionStart)).toBe('- item');
  });

  it('bulletList leaves blank-only selections unchanged', () => {
    expect(run('\n\n', 0, 2, 'bulletList').text).toBe('\n\n');
  });

  it('orderedList sequentially numbers nonblank lines', () => {
    const text = 'a\n\nb\nc';
    const out = run(text, 0, text.length, 'orderedList');
    expect(out.text).toBe('1. a\n\n2. b\n3. c');
  });

  it('orderedList toggles off when all lines are already ordered', () => {
    const text = '1. a\n2. b';
    const out = run(text, 0, text.length, 'orderedList');
    expect(out.text).toBe('a\nb');
  });

  it('orderedList converts bullet items and renumbers from 1', () => {
    const text = '- a\n- b';
    const out = run(text, 0, text.length, 'orderedList');
    expect(out.text).toBe('1. a\n2. b');
  });

  it('orderedList preserves indentation and ignores blank-only selection', () => {
    const out = run('  a\n  b', 0, 7, 'orderedList');
    expect(out.text).toBe('  1. a\n  2. b');
    expect(run('  ', 0, 2, 'orderedList').text).toBe('  ');
  });

  it('quote adds markers to nonblank lines, preserving blank lines', () => {
    const text = 'a\n\nb';
    const out = run(text, 0, text.length, 'quote');
    expect(out.text).toBe('> a\n\n> b');
  });

  it('quote toggles off existing quote markers', () => {
    const text = '> a\n>\n> b';
    const out = run(text, 0, text.length, 'quote');
    expect(out.text).toBe('a\n\nb');
  });

  it('quote does not double-quote already quoted lines in a mixed selection', () => {
    const text = '> a\nb';
    const out = run(text, 0, text.length, 'quote');
    expect(out.text).toBe('> a\n> b');
  });
});

describe('codeBlock command', () => {
  it('wraps selected lines and keeps content selected', () => {
    const out = run('code', 0, 4, 'codeBlock');
    expect(out.text).toBe('```\ncode\n```');
    expect(out.selectionStart).toBe(4);
    expect(out.selectionEnd).toBe(8);
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('code');
  });

  it('expands partial selection to line boundaries', () => {
    const out = run('a\nb\nc', 2, 3, 'codeBlock');
    expect(out.text).toBe('a\n```\nb\n```\nc');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('b');
  });

  it('unwraps when the selected block includes fence lines', () => {
    const out = run('```\ncode\n```', 0, 12, 'codeBlock');
    expect(out.text).toBe('code');
    expect(out.selectionStart).toBe(0);
    expect(out.selectionEnd).toBe(4);
  });

  it('unwraps when selection sits inside immediate fences', () => {
    const out = run('```\ncode\n```', 4, 8, 'codeBlock');
    expect(out.text).toBe('code');
    expect(out.selectionStart).toBe(0);
    expect(out.selectionEnd).toBe(4);
  });

  it('unwraps fenced block with a language hint', () => {
    const out = run('```js\nlet x = 1;\n```', 0, 22, 'codeBlock');
    expect(out.text).toBe('let x = 1;');
  });

  it('round-trips wrap and unwrap', () => {
    const first = run('code', 0, 4, 'codeBlock');
    const second = Cmd.applyMarkdownCommand(first, 'codeBlock');
    expect(second.text).toBe('code');
    expect(second.selectionStart).toBe(0);
    expect(second.selectionEnd).toBe(4);
  });

  it('collapsed caret on blank line inserts fenced template with caret inside', () => {
    const out = run('', 0, 0, 'codeBlock');
    expect(out.text).toBe('```\n\n```');
    expect(out.selectionStart).toBe(4);
    expect(out.selectionEnd).toBe(4);
  });

  it('collapsed caret on nonblank line wraps the line and keeps caret', () => {
    const out = run('foo', 1, 1, 'codeBlock');
    expect(out.text).toBe('```\nfoo\n```');
    expect(out.selectionStart).toBe(5);
    expect(out.selectionEnd).toBe(5);
    expect(out.text.slice(0, out.selectionStart)).toBe('```\nf');
  });

  it('collapsed caret inside surrounding fences unwraps', () => {
    const out = run('```\nfoo\n```', 5, 5, 'codeBlock');
    expect(out.text).toBe('foo');
    expect(out.selectionStart).toBe(1);
    expect(out.selectionEnd).toBe(1);
  });
});

describe('horizontalRule command', () => {
  it('replaces a blank line with ---', () => {
    const out = run('a\n\nb', 2, 2, 'horizontalRule');
    expect(out.text).toBe('a\n---\nb');
    expect(out.selectionStart).toBe(5);
    expect(out.selectionEnd).toBe(5);
  });

  it('on an empty document inserts ---', () => {
    const out = run('', 0, 0, 'horizontalRule');
    expect(out.text).toBe('---');
    expect(out.selectionStart).toBe(3);
  });

  it('inserts a new isolated rule block after a nonblank line', () => {
    const out = run('hello', 2, 2, 'horizontalRule');
    expect(out.text).toBe('hello\n\n---\n');
    expect(out.selectionStart).toBe(10);
  });

  it('separates the rule from following lines', () => {
    const out = run('a\nb', 0, 0, 'horizontalRule');
    expect(out.text).toBe('a\n\n---\n\nb');
  });
});

describe('table command', () => {
  const template =
    '| Column 1 | Column 2 |\n' +
    '|----------|----------|\n' +
    '| Cell 1   | Cell 2   |';

  it('inserts the pipe table template and selects first header cell', () => {
    const out = run('', 0, 0, 'table');
    expect(out.text).toBe(template);
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('Column 1');
  });

  it('adds newlines around inserted table when mid-line', () => {
    const out = run('intro', 5, 5, 'table');
    expect(out.text).toBe('intro\n' + template);
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('Column 1');

    const middle = run('a\nb', 2, 2, 'table');
    expect(middle.text).toBe('a\n' + template + '\nb');
  });

  it('replaces a selection', () => {
    const out = run('before REPLACE after', 7, 14, 'table');
    expect(out.text).toBe('before \n' + template + '\n after');
  });
});

describe('URL validation and link/image commands', () => {
  it('allows http, https, mailto, and relative URLs', () => {
    const allowed = [
      'https://example.com',
      'http://example.com/a?b=1#c',
      'HTTPS://EXAMPLE.COM',
      'mailto:someone@example.com',
      'docs/readme.md',
      './relative',
      '../up',
      '/root/path',
      '#fragment',
      '?query=1'
    ];
    for (const url of allowed) {
      expect(Cmd.isSafeUrl(url), url).toBe(true);
    }
  });

  it('rejects dangerous schemes, control chars, and whitespace tricks', () => {
    const rejected = [
      '',
      null,
      undefined,
      42,
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'java\u0000script:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'ftp://example.com',
      'https://exa mple.com',
      'https://example.com/\u007f'
    ];
    for (const url of rejected) {
      expect(Cmd.isSafeUrl(url), String(url)).toBe(false);
    }
  });

  it('link uses selection as label', () => {
    const out = run('see docs now', 4, 8, { type: 'link', url: 'https://example.com' });
    expect(out.text).toBe('see [docs](https://example.com) now');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('docs');
  });

  it('link with empty selection selects default placeholder', () => {
    const out = run('', 0, 0, { type: 'link', url: 'https://example.com' });
    expect(out.text).toBe('[link text](https://example.com)');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('link text');
  });

  it('link explicit text overrides selection', () => {
    const out = run('old', 0, 3, { type: 'link', text: 'New', url: '/path' });
    expect(out.text).toBe('[New](/path)');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('New');
  });

  it('link returns snapshot unchanged when URL is missing or unsafe', () => {
    expect(run('abc', 0, 3, { type: 'link' })).toEqual(snap('abc', 0, 3));
    expect(run('abc', 0, 3, { type: 'link', url: 'javascript:alert(1)' })).toEqual(
      snap('abc', 0, 3)
    );
  });

  it('image uses selection as alt default and placeholder when empty', () => {
    const withSel = run('see pic', 4, 7, { type: 'image', url: 'img.png' });
    expect(withSel.text).toBe('see ![pic](img.png)');
    expect(withSel.text.slice(withSel.selectionStart, withSel.selectionEnd)).toBe('pic');

    const empty = run('', 0, 0, { type: 'image', url: 'img.png' });
    expect(empty.text).toBe('![alt text](img.png)');
    expect(empty.text.slice(empty.selectionStart, empty.selectionEnd)).toBe('alt text');
  });

  it('image explicit alt overrides selection and unsafe URL is a no-op', () => {
    const out = run('x', 0, 1, { type: 'image', alt: 'Logo', url: 'https://cdn.test/a.png' });
    expect(out.text).toBe('![Logo](https://cdn.test/a.png)');
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe('Logo');
    expect(run('x', 0, 1, { type: 'image', url: 'data:image/png;base64,AAA' }).text).toBe('x');
  });
});

describe('alert, snippet, and insertText commands', () => {
  it('alert inserts marker at line boundary and places caret on quote line', () => {
    const out = run('', 0, 0, { type: 'alert', name: 'warning' });
    const expected = '> [!WARNING]\n> ';
    expect(out.text).toBe(expected);
    expect(out.selectionStart).toBe(expected.length);
    expect(out.selectionEnd).toBe(expected.length);
  });

  it('alert adds a leading newline when needed and uppercases the name', () => {
    const out = run('hello', 5, 5, { type: 'alert', name: 'Note' });
    expect(out.text).toBe('hello\n> [!NOTE]\n> ');
    expect(out.selectionStart).toBe(out.text.length);
  });

  it('alert replaces selected text and returns unchanged on invalid name', () => {
    const out = run('old\nnext', 0, 3, { type: 'alert', name: 'tip' });
    const syntax = '> [!TIP]\n> ';
    expect(out.text).toBe(syntax + '\nnext');
    expect(out.selectionStart).toBe(syntax.length);
    expect(run('abc', 0, 3, { type: 'alert' })).toEqual(snap('abc', 0, 3));
    expect(run('abc', 0, 3, { type: 'alert', name: '  ' })).toEqual(snap('abc', 0, 3));
    expect(run('abc', 0, 3, { type: 'alert', name: 'bad\nname' })).toEqual(snap('abc', 0, 3));
  });

  it('snippet inserts at caret, adds leading newline if needed, and moves caret to end', () => {
    const out = run('abc', 3, 3, { type: 'snippet', content: 'line1\nline2' });
    expect(out.text).toBe('abc\nline1\nline2');
    expect(out.selectionStart).toBe(out.text.length);
    expect(out.selectionEnd).toBe(out.text.length);

    const afterNewline = run('abc\n', 4, 4, { type: 'snippet', content: 'X' });
    expect(afterNewline.text).toBe('abc\nX');
    expect(afterNewline.selectionStart).toBe(5);
  });

  it('snippet replaces selection (adding a leading newline off line start) and ignores empty content', () => {
    const out = run('abc', 1, 2, { type: 'snippet', content: 'XY' });
    expect(out.text).toBe('a\nXYc');
    expect(out.selectionStart).toBe(4);
    expect(run('abc\n', 0, 3, { type: 'snippet', content: 'XY' })).toEqual({
      text: 'XY\n',
      selectionStart: 2,
      selectionEnd: 2
    });
    expect(run('abc', 0, 3, { type: 'snippet', content: '' })).toEqual(snap('abc', 0, 3));
  });

  it('insertText replaces the selection and collapses caret after text', () => {
    const out = run('hello world', 6, 11, { type: 'insertText', text: 'there' });
    expect(out.text).toBe('hello there');
    expect(out.selectionStart).toBe(11);
    expect(out.selectionEnd).toBe(11);
  });

  it('unknown command returns normalized snapshot unchanged', () => {
    expect(run('abc', 0, 3, 'nope')).toEqual(snap('abc', 0, 3));
    expect(Cmd.applyMarkdownCommand(snap('abc'), null)).toEqual(snap('abc'));
  });
});

describe('indent and outdent commands', () => {
  it('indent with collapsed caret inserts two spaces at caret', () => {
    const out = run('foo', 1, 1, 'indent');
    expect(out.text).toBe('f  oo');
    expect(out.selectionStart).toBe(3);
    expect(out.selectionEnd).toBe(3);
  });

  it('indent indents selected nonblank lines, preserving blank lines', () => {
    const text = 'a\n\nb';
    const out = run(text, 0, text.length, 'indent');
    expect(out.text).toBe('  a\n\n  b');
  });

  it('outdent removes up to two leading spaces from selected lines', () => {
    const text = '  a\n   b\nc\n\tfoo';
    const out = run(text, 0, text.length, 'outdent');
    expect(out.text).toBe('a\n b\nc\nfoo');
  });

  it('outdent with collapsed caret strips indentation of current line and maps caret', () => {
    const out = run('  foo', 5, 5, 'outdent');
    expect(out.text).toBe('foo');
    expect(out.selectionStart).toBe(3);
    expect(out.selectionEnd).toBe(3);
  });
});

describe('getEnterBehavior', () => {
  it('continues bullet lists with indentation', () => {
    const out = Cmd.getEnterBehavior(snap('  - foo', 7));
    expect(out.text).toBe('  - foo\n  - ');
    expect(out.selectionStart).toBe(out.text.length);
  });

  it('continues ordered lists and increments the number', () => {
    const out = Cmd.getEnterBehavior(snap('1. foo', 6));
    expect(out.text).toBe('1. foo\n2. ');
    const paren = Cmd.getEnterBehavior(snap('9) foo', 6));
    expect(paren.text).toBe('9) foo\n10) ');
  });

  it('clears an empty list item marker', () => {
    const out = Cmd.getEnterBehavior(snap('- ', 2));
    expect(out.text).toBe('');
    expect(out.selectionStart).toBe(0);
  });

  it('continues blockquotes and clears empty quote lines', () => {
    const out = Cmd.getEnterBehavior(snap('> hello', 7));
    expect(out.text).toBe('> hello\n> ');
    const empty = Cmd.getEnterBehavior(snap('> ', 2));
    expect(empty.text).toBe('');
    expect(empty.selectionStart).toBe(0);
  });

  it('returns null inside fenced code, for plain lines, and non-empty selections', () => {
    expect(Cmd.getEnterBehavior(snap('```\n- item', 11))).toBeNull();
    expect(Cmd.getEnterBehavior(snap('plain', 5))).toBeNull();
    expect(Cmd.getEnterBehavior({ text: 'abc', selectionStart: 0, selectionEnd: 2 })).toBeNull();
  });

  it('returns null when caret is inside the list marker', () => {
    expect(Cmd.getEnterBehavior(snap('- foo', 0))).toBeNull();
  });
});
