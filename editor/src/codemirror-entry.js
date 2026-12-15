// CodeMirror 6 adapter, bundled into editor/codemirror.bundle.js as the
// global `MdSnCM` by scripts/build-editor.mjs.
//
// This module stays minimal: it wires CodeMirror extensions, keymap shortcuts,
// and primitive document/selection methods. Markdown command semantics live in
// editor/commands.js and are applied by editor/editor.js via MdSnCommands.

import { EditorView, keymap, lineNumbers, drawSelection } from '@codemirror/view';
import { EditorState, EditorSelection } from '@codemirror/state';
import { history, undo, redo } from '@codemirror/commands';
import { LanguageSupport, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function parseRange(length, start, end) {
  let s = Number.isFinite(start) ? Math.trunc(start) : length;
  let e = end === undefined || end === null || !Number.isFinite(end) ? s : Math.trunc(end);
  s = clamp(s, 0, length);
  e = clamp(e, 0, length);
  if (e < s) {
    const tmp = s;
    s = e;
    e = tmp;
  }
  return { start: s, end: e };
}

/**
 * Create a CodeMirror-backed editor.
 *
 * @param {object} config
 * @param {HTMLElement} config.parent - Mount element inside the modal.
 * @param {Document|ShadowRoot} [config.root] - Root used for dynamic styles.
 * @param {string} [config.value] - Initial document; caret starts at end.
 * @param {(value: string, meta: {source: string, userEvent: string|null}) => void} [config.onChange]
 *   Called on document changes only (never on initial creation). user typing
 *   reports source 'input'; programmatic dispatches report 'programmatic'.
 * @param {(command: string, event: KeyboardEvent) => boolean} [config.onShortcut]
 *   Called for bound shortcuts before any default. Returning true consumes the
 *   shortcut. Otherwise built-in undo/redo executes; markdown command execution
 *   is supplied by editor.js through this callback returning true.
 * @returns {object} Adapter with mode, getValue, setValue, getSelection,
 *   setSelection, replaceRange, replaceSelection, undo, redo, focus, destroy,
 *   getElement.
 */
export function createEditor({ parent, root, value = '', onChange, onShortcut } = {}) {
  if (!parent) {
    throw new Error('MdSnCM.createEditor requires a parent element');
  }

  const initial = value == null ? '' : String(value);
  let destroyed = false;

  const updateListener = EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;
    if (typeof onChange !== 'function') return;
    let userEvent = null;
    for (const tr of update.transactions) {
      if (tr.userEvent) {
        userEvent = tr.userEvent;
        break;
      }
    }
    onChange(update.state.doc.toString(), {
      source: userEvent ? 'input' : 'programmatic',
      userEvent
    });
  });

  function runShortcut(name, view, event) {
    if (typeof onShortcut === 'function') {
      const handled = onShortcut(name, event);
      if (handled) return true;
    }
    if (name === 'undo') return undo(view);
    if (name === 'redo') return redo(view);
    // Bound markdown shortcuts are consumed even when nobody handles them.
    return true;
  }

  const shortcutBindings = [
    { key: 'Mod-b', run: (v, e) => runShortcut('bold', v, e), preventDefault: true },
    { key: 'Mod-i', run: (v, e) => runShortcut('italic', v, e), preventDefault: true },
    { key: 'Mod-k', run: (v, e) => runShortcut('link', v, e), preventDefault: true },
    { key: 'Mod-e', run: (v, e) => runShortcut('inlineCode', v, e), preventDefault: true },
    { key: 'Mod-Shift-x', run: (v, e) => runShortcut('strikethrough', v, e), preventDefault: true },
    { key: 'Mod-z', run: (v, e) => runShortcut('undo', v, e), preventDefault: true },
    { key: 'Mod-Shift-z', run: (v, e) => runShortcut('redo', v, e), preventDefault: true },
    { key: 'Ctrl-y', run: (v, e) => runShortcut('redo', v, e), preventDefault: true },
    { key: 'Mod-]', run: (v, e) => runShortcut('indent', v, e), preventDefault: true },
    { key: 'Mod-[', run: (v, e) => runShortcut('outdent', v, e), preventDefault: true }
  ];

  // Only our own shortcut map + markdown Enter/Backspace helpers are installed.
  // defaultKeymap (which binds Mod-Enter/Mod-i/Mod-[/Mod-]) is intentionally
  // excluded, and no Mod-s or Mod-Enter binding exists.
  const extensions = [
    lineNumbers(),
    drawSelection(),
    history(),
    EditorState.tabSize.of(2),
    EditorView.lineWrapping,
    new LanguageSupport(markdownLanguage),
    syntaxHighlighting(defaultHighlightStyle),
    search({ top: true }),
    highlightSelectionMatches(),
    keymap.of([...markdownKeymap, ...searchKeymap, ...shortcutBindings]),
    updateListener
  ];

  const state = EditorState.create({
    doc: initial,
    selection: EditorSelection.cursor(initial.length),
    extensions
  });

  const viewConfig = { parent, state };
  if (root) viewConfig.root = root;
  const view = new EditorView(viewConfig);

  function getValue() {
    return view.state.doc.toString();
  }

  function getSelection() {
    const main = view.state.selection.main;
    return { start: main.from, end: main.to };
  }

  function setSelection(start, end) {
    if (destroyed) return;
    const length = view.state.doc.length;
    const range = parseRange(length, start, end);
    view.dispatch({
      selection: EditorSelection.single(range.start, range.end)
    });
  }

  function setValue(nextValue) {
    if (destroyed) return;
    const text = nextValue == null ? '' : String(nextValue);
    const length = view.state.doc.length;
    view.dispatch({
      changes: { from: 0, to: length, insert: text },
      selection: EditorSelection.cursor(text.length)
    });
  }

  /**
   * Replace [from, to) with text. Selection defaults to a caret after the
   * inserted text; pass options.selection {anchor, head} (or {start, end}) to
   * set it explicitly.
   */
  function replaceRange(text, from, to, options) {
    if (destroyed) return;
    const insert = text == null ? '' : String(text);
    const length = view.state.doc.length;
    let start = clamp(Number.isFinite(from) ? Math.trunc(from) : 0, 0, length);
    let end = clamp(Number.isFinite(to) ? Math.trunc(to) : start, 0, length);
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    const nextLength = length - (end - start) + insert.length;
    let selection;
    const sel = options && options.selection;
    if (sel && typeof sel === 'object') {
      let anchor = Number.isFinite(sel.anchor)
        ? sel.anchor
        : Number.isFinite(sel.start)
          ? sel.start
          : 0;
      let head = Number.isFinite(sel.head)
        ? sel.head
        : Number.isFinite(sel.end)
          ? sel.end
          : anchor;
      anchor = clamp(anchor, 0, nextLength);
      head = clamp(head, 0, nextLength);
      selection = EditorSelection.single(anchor, head);
    } else {
      const caret = clamp(start + insert.length, 0, nextLength);
      selection = EditorSelection.cursor(caret);
    }
    view.dispatch({
      changes: { from: start, to: end, insert },
      selection
    });
  }

  function replaceSelection(text) {
    if (destroyed) return;
    const insert = text == null ? '' : String(text);
    const main = view.state.selection.main;
    const caret = main.from + insert.length;
    view.dispatch({
      changes: { from: main.from, to: main.to, insert },
      selection: EditorSelection.cursor(caret)
    });
  }

  function focus() {
    if (destroyed) return;
    view.focus();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    view.destroy();
  }

  function getElement() {
    return view.dom;
  }

  return {
    mode: 'codemirror',
    getValue,
    setValue,
    getSelection,
    setSelection,
    replaceRange,
    replaceSelection,
    undo() {
      if (destroyed) return false;
      return undo(view);
    },
    redo() {
      if (destroyed) return false;
      return redo(view);
    },
    focus,
    destroy,
    getElement
  };
}
