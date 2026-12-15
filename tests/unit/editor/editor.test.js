import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

function loadEditor() {
  delete globalThis.MdSnCommands;
  delete globalThis.MdSnEditor;
  loadSource('editor/commands.js');
  loadSource('editor/editor.js');
  return globalThis.MdSnEditor;
}

function makeParent(useShadow = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  if (useShadow) {
    const root = host.attachShadow({ mode: 'open' });
    const parent = document.createElement('div');
    root.appendChild(parent);
    return { host, root, parent };
  }
  return { host, root: document, parent: host };
}

function typeInto(textarea, value, start = value.length, end = start, inputType) {
  textarea.value = value;
  textarea.setSelectionRange(start, end);
  const event = new Event('input', { bubbles: true });
  if (inputType) event.inputType = inputType;
  textarea.dispatchEvent(event);
}

function keydown(el, init) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init
  });
  el.dispatchEvent(event);
  return event;
}

function createFakeCM(options = {}) {
  const state = {
    value: null,
    start: 0,
    end: 0,
    config: null,
    destroyed: false,
    element: null,
    createdWith: null
  };

  const api = {
    createEditor: vi.fn((config) => {
      state.config = config;
      state.createdWith = {
        parent: config.parent,
        root: config.root,
        value: config.value
      };
      if (options.appendBeforeThrow) {
        const junk = document.createElement('div');
        junk.className = 'cm-partial';
        config.parent.appendChild(junk);
        throw new Error('boom');
      }
      if (options.throwError) throw new Error('boom');
      if (options.invalidAdapter) return {};

      state.value = config.value == null ? '' : String(config.value);
      state.start = state.end = state.value.length;
      const el = document.createElement('div');
      el.className = 'cm-fake-editor';
      config.parent.appendChild(el);
      state.element = el;

      const adapter = {
        mode: 'codemirror',
        getValue: vi.fn(() => state.value),
        setValue: vi.fn((v) => {
          state.value = v == null ? '' : String(v);
          state.start = state.end = state.value.length;
          if (state.config.onChange) {
            state.config.onChange(state.value, { source: 'programmatic', userEvent: null });
          }
        }),
        getSelection: vi.fn(() => ({ start: state.start, end: state.end })),
        setSelection: vi.fn((start, end) => {
          state.start = Math.max(0, Math.min(state.value.length, start));
          state.end = Math.max(state.start, Math.min(state.value.length, end ?? start));
        }),
        undo: vi.fn(() => {
          if (options.undoNoop) return false;
          if (state.config.onChange) {
            state.config.onChange(state.value, { source: 'input', userEvent: 'undo' });
          }
          return true;
        }),
        redo: vi.fn(() => {
          if (state.config.onChange) {
            state.config.onChange(state.value, { source: 'input', userEvent: 'redo' });
          }
          return true;
        }),
        focus: vi.fn(),
        destroy: vi.fn(() => {
          state.destroyed = true;
          if (state.element && state.element.parentNode) {
            state.element.parentNode.removeChild(state.element);
          }
        }),
        getElement: vi.fn(() => state.element)
      };

      if (!options.noReplaceRange) {
        adapter.replaceRange = vi.fn((text, from, to, rangeOptions) => {
          const insert = String(text);
          state.value = state.value.slice(0, from) + insert + state.value.slice(to);
          const caret = from + insert.length;
          state.start = state.end = caret;
          if (rangeOptions && rangeOptions.selection) {
            state.start = rangeOptions.selection.anchor;
            state.end = rangeOptions.selection.head;
          }
          if (state.config.onChange) {
            state.config.onChange(state.value, { source: 'programmatic', userEvent: null });
          }
        });
      }
      if (!options.noReplaceSelection) {
        adapter.replaceSelection = vi.fn((text) => {
          const insert = String(text);
          state.value = state.value.slice(0, state.start) + insert + state.value.slice(state.end);
          const caret = state.start + insert.length;
          state.start = state.end = caret;
          if (state.config.onChange) {
            state.config.onChange(state.value, { source: 'programmatic', userEvent: null });
          }
        });
      }
      return adapter;
    }),
    _state: state
  };

  return api;
}

let Editor;

beforeEach(() => {
  delete globalThis.MdSnCM;
  Editor = loadEditor();
});

describe('MdSnEditor native fallback', () => {
  it('loads as a plain global and creates a native textarea when MdSnCM is absent', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onChange });

    expect(controller.mode).toBe('native');
    expect(controller.getValue()).toBe('hello');
    expect(controller.element).toBe(controller.getElement());
    const el = controller.getElement();
    expect(el.tagName).toBe('TEXTAREA');
    expect(el.classList.contains('md-sn-editor-native')).toBe(true);
    expect(parent.contains(el)).toBe(true);
    expect(controller.getSelection()).toEqual({ start: 5, end: 5 });
    expect(onChange).not.toHaveBeenCalled();

    controller.destroy();
    expect(parent.contains(el)).toBe(false);
  });

  it('throws when parent is missing', () => {
    expect(() => Editor.create({})).toThrow(/parent/);
  });

  it('reports input changes and selection', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: '', onChange });
    const textarea = controller.getElement();

    typeInto(textarea, 'ab', 2, 2);
    expect(controller.getValue()).toBe('ab');
    expect(controller.getSelection()).toEqual({ start: 2, end: 2 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('ab', expect.objectContaining({ source: 'input' }));

    controller.setSelection(0, 1);
    expect(controller.getSelection()).toEqual({ start: 0, end: 1 });
    // setSelection is clamped and normalized
    controller.setSelection(99, -4);
    expect(controller.getSelection()).toEqual({ start: 0, end: 2 });
    controller.destroy();
  });

  it('applyCommand transforms text/selection and notifies once with command source', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onChange });
    controller.setSelection(0, 5);

    const inputListener = vi.fn();
    controller.getElement().addEventListener('input', inputListener);

    const next = controller.applyCommand('bold');
    expect(next).toEqual({ text: '**hello**', selectionStart: 2, selectionEnd: 7 });
    expect(controller.getValue()).toBe('**hello**');
    expect(controller.getSelection()).toEqual({ start: 2, end: 7 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('**hello**', { source: 'command' });
    expect(inputListener).toHaveBeenCalledTimes(1);

    // Toggling off works through the same path.
    controller.applyCommand('bold');
    expect(controller.getValue()).toBe('hello');
    expect(controller.getSelection()).toEqual({ start: 0, end: 5 });

    // Unchanged command results do not fire onChange.
    const callsBefore = onChange.mock.calls.length;
    controller.applyCommand({ type: 'link', url: 'javascript:alert(1)' });
    expect(controller.getValue()).toBe('hello');
    expect(onChange).toHaveBeenCalledTimes(callsBefore);
    controller.destroy();
  });

  it('replaceSelection replaces selection, updates history and notifies', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'hello world', onChange });
    controller.setSelection(6, 11);

    const next = controller.replaceSelection('there');
    expect(next.text).toBe('hello there');
    expect(controller.getValue()).toBe('hello there');
    expect(controller.getSelection()).toEqual({ start: 11, end: 11 });
    expect(onChange).toHaveBeenLastCalledWith('hello there', { source: 'replaceSelection' });

    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('hello world');
    expect(controller.getSelection()).toEqual({ start: 6, end: 11 });
    controller.destroy();
  });

  it('setValue updates value/selection, notifies by default, and supports silent', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'old', onChange });

    controller.setValue('brand new');
    expect(controller.getValue()).toBe('brand new');
    expect(controller.getSelection()).toEqual({ start: 9, end: 9 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('brand new', { source: 'setValue' });

    controller.setValue('quiet', { silent: true });
    expect(controller.getValue()).toBe('quiet');
    expect(onChange).toHaveBeenCalledTimes(1);

    // Both setValue calls are undoable.
    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('brand new');
    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('old');
    controller.destroy();
  });
});

describe('MdSnEditor native history', () => {
  it('coalesces rapid typing within 500ms and breaks after the window', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: '', onChange });
    const textarea = controller.getElement();

    let now = 100000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    typeInto(textarea, 'a', 1, 1);
    now += 100;
    typeInto(textarea, 'ab', 2, 2);
    now += 100;
    typeInto(textarea, 'abc', 3, 3);
    now += 600;
    typeInto(textarea, 'abcd', 4, 4);

    expect(onChange).toHaveBeenCalled();
    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('abc');
    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('');
    expect(controller.undo()).toBe(false);
    expect(controller.getValue()).toBe('');

    expect(controller.redo()).toBe(true);
    expect(controller.getValue()).toBe('abc');
    expect(controller.redo()).toBe(true);
    expect(controller.getValue()).toBe('abcd');
    expect(controller.redo()).toBe(false);
    nowSpy.mockRestore();
    controller.destroy();
  });

  it('breaks typing coalescing on command, paste, cut, drop and blur', () => {
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: '' });
    const textarea = controller.getElement();

    typeInto(textarea, 'a', 1, 1);
    textarea.dispatchEvent(new Event('paste', { bubbles: true }));
    typeInto(textarea, 'ab', 2, 2);
    controller.undo();
    expect(controller.getValue()).toBe('a');
    controller.redo();
    expect(controller.getValue()).toBe('ab');

    textarea.dispatchEvent(new Event('blur', { bubbles: true }));
    typeInto(textarea, 'abc', 3, 3);
    controller.undo();
    expect(controller.getValue()).toBe('ab');

    // Non-typing input types never coalesce.
    controller.redo();
    typeInto(textarea, 'abcd', 4, 4, 'insertFromPaste');
    typeInto(textarea, 'abcde', 5, 5, 'insertText');
    controller.undo();
    expect(controller.getValue()).toBe('abcd');
    controller.undo();
    expect(controller.getValue()).toBe('abc');

    // Commands push a new history entry.
    controller.redo(); // -> abcd
    controller.applyCommand({ type: 'insertText', text: '!' });
    controller.undo();
    expect(controller.getValue()).toBe('abcd');
    controller.destroy();
  });

  it('invalidates redo on a new edit and reports undo/redo change sources', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: '', onChange });
    const textarea = controller.getElement();

    typeInto(textarea, 'a', 1, 1);
    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('');
    expect(onChange).toHaveBeenLastCalledWith('', { source: 'undo' });

    const callsBefore = onChange.mock.calls.length;
    typeInto(textarea, 'b', 1, 1);
    expect(controller.redo()).toBe(false);
    expect(controller.getValue()).toBe('b');
    expect(onChange).toHaveBeenCalledTimes(callsBefore + 1);
    controller.destroy();
  });

  it('coalesces IME composition into one history entry', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: '', onChange });
    const textarea = controller.getElement();

    textarea.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    typeInto(textarea, 'a', 1, 1, 'insertCompositionText');
    typeInto(textarea, 'あ', 1, 1, 'insertCompositionText');
    // Intermediate composition changes are surfaced but not yet in history.
    expect(onChange).toHaveBeenLastCalledWith('あ', expect.objectContaining({ source: 'input' }));
    textarea.dispatchEvent(new Event('compositionend', { bubbles: true }));

    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('');
    expect(controller.redo()).toBe(true);
    expect(controller.getValue()).toBe('あ');
    controller.destroy();
  });

  it('restores selection with history entries', () => {
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'hello' });
    controller.setSelection(0, 5);
    controller.applyCommand('italic');
    expect(controller.getSelection()).toEqual({ start: 1, end: 6 });
    controller.undo();
    expect(controller.getValue()).toBe('hello');
    expect(controller.getSelection()).toEqual({ start: 0, end: 5 });
    controller.destroy();
  });

  it('caps history entries', () => {
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: '' });
    const limit = Editor.HISTORY_LIMIT;
    for (let i = 0; i < limit + 20; i++) {
      controller.applyCommand({ type: 'insertText', text: 'x' });
    }
    let undos = 0;
    while (controller.undo()) undos++;
    expect(undos).toBeLessThanOrEqual(limit);
    expect(undos).toBeGreaterThan(0);
    expect(controller.getValue().length).toBe(limit + 20 - undos);
    controller.destroy();
  });

  it('reports revision history size constants', () => {
    expect(Editor.HISTORY_LIMIT).toBe(100);
    expect(Editor.HISTORY_MAX_CHARS).toBe(1000000);
    expect(Editor.TYPING_COALESCE_MS).toBe(500);
    expect(Editor.NATIVE_CLASS).toBe('md-sn-editor-native');
  });
});

describe('MdSnEditor native shortcuts', () => {
  it('handles Mod+B/I/K/E, Mod+Shift+X, undo/redo, and indent/outdent', () => {
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'hello' });
    const textarea = controller.getElement();

    controller.setSelection(0, 5);
    let event = keydown(textarea, { key: 'b', metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(controller.getValue()).toBe('**hello**');

    // Undo/redo via keyboard restores the previous document and selection.
    keydown(textarea, { key: 'z', metaKey: true });
    expect(controller.getValue()).toBe('hello');
    expect(controller.getSelection()).toEqual({ start: 0, end: 5 });
    keydown(textarea, { key: 'z', metaKey: true, shiftKey: true });
    expect(controller.getValue()).toBe('**hello**');

    controller.setSelection(0, 9);
    keydown(textarea, { key: 'i', metaKey: true });
    expect(controller.getValue()).toBe('*hello*');

    controller.setValue('hello');
    controller.setSelection(0, 5);
    keydown(textarea, { key: 'X', metaKey: true, shiftKey: true });
    expect(controller.getValue()).toBe('~~hello~~');

    controller.setValue('hello');
    controller.setSelection(0, 5);
    keydown(textarea, { key: 'e', metaKey: true });
    expect(controller.getValue()).toBe('`hello`');

    // Ctrl+Z / Ctrl+Y work too (non-Mac Mod + explicit redo).
    controller.setValue('abc');
    keydown(textarea, { key: 'z', ctrlKey: true });
    expect(controller.getValue()).toBe('`hello`');
    keydown(textarea, { key: 'y', ctrlKey: true });
    expect(controller.getValue()).toBe('abc');

    // Indent/outdent on selected lines and at a collapsed caret.
    controller.setValue('foo\nbar');
    controller.setSelection(0, 7);
    keydown(textarea, { key: ']', metaKey: true });
    expect(controller.getValue()).toBe('  foo\n  bar');
    keydown(textarea, { key: '[', metaKey: true });
    expect(controller.getValue()).toBe('foo\nbar');

    controller.setValue('  foo');
    controller.setSelection(5, 5);
    keydown(textarea, { key: '[', metaKey: true });
    expect(controller.getValue()).toBe('foo');

    controller.setValue('foo');
    controller.setSelection(1, 1);
    keydown(textarea, { key: ']', metaKey: true });
    expect(controller.getValue()).toBe('f  oo');
    controller.destroy();
  });

  it('calls onShortcut before default and lets it suppress the default', () => {
    const { parent } = makeParent();
    const onShortcut = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onShortcut });
    const textarea = controller.getElement();
    controller.setSelection(0, 5);

    onShortcut.mockReturnValueOnce(true);
    keydown(textarea, { key: 'b', metaKey: true });
    expect(onShortcut).toHaveBeenCalledWith('bold', expect.any(KeyboardEvent));
    expect(controller.getValue()).toBe('hello');

    onShortcut.mockReturnValueOnce(false);
    keydown(textarea, { key: 'i', metaKey: true });
    expect(onShortcut).toHaveBeenLastCalledWith('italic', expect.any(KeyboardEvent));
    expect(controller.getValue()).toBe('*hello*');

    // Mod+K is routed to onShortcut so the modal can open its link dialog.
    onShortcut.mockReturnValueOnce(true);
    keydown(textarea, { key: 'k', metaKey: true });
    expect(onShortcut).toHaveBeenLastCalledWith('link', expect.any(KeyboardEvent));
    expect(controller.getValue()).toBe('*hello*');
    controller.destroy();
  });

  it('does not bind Mod+S or Mod+Enter', () => {
    const { parent } = makeParent();
    const onShortcut = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onShortcut });
    const textarea = controller.getElement();

    const saveEvent = keydown(textarea, { key: 's', metaKey: true });
    expect(saveEvent.defaultPrevented).toBe(false);
    const enterEvent = keydown(textarea, { key: 'Enter', metaKey: true });
    expect(enterEvent.defaultPrevented).toBe(false);
    expect(controller.getValue()).toBe('hello');
    expect(onShortcut).not.toHaveBeenCalled();
    controller.destroy();
  });

  it('handles Enter continuation for lists in native mode', () => {
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: '- item' });
    const textarea = controller.getElement();
    controller.setSelection(6, 6);

    const event = keydown(textarea, { key: 'Enter' });
    expect(event.defaultPrevented).toBe(true);
    expect(controller.getValue()).toBe('- item\n- ');
    expect(controller.getSelection()).toEqual({ start: 9, end: 9 });

    // Undo restores the snapshot before continuation.
    expect(controller.undo()).toBe(true);
    expect(controller.getValue()).toBe('- item');

    // Shift+Enter is left to the browser.
    const shiftEnter = keydown(textarea, { key: 'Enter', shiftKey: true });
    expect(shiftEnter.defaultPrevented).toBe(false);
    controller.destroy();
  });

  it('mapShortcut maps keys and ignores unbound combos', () => {
    expect(Editor.mapShortcut({ key: 'b', metaKey: true })).toBe('bold');
    expect(Editor.mapShortcut({ key: 'i', ctrlKey: true })).toBe('italic');
    expect(Editor.mapShortcut({ key: 'x', metaKey: true, shiftKey: true })).toBe('strikethrough');
    expect(Editor.mapShortcut({ key: 'y', ctrlKey: true })).toBe('redo');
    expect(Editor.mapShortcut({ key: ']', metaKey: true })).toBe('indent');
    expect(Editor.mapShortcut({ key: '[', metaKey: true })).toBe('outdent');
    expect(Editor.mapShortcut({ key: 's', metaKey: true })).toBeNull();
    expect(Editor.mapShortcut({ key: 'Enter', metaKey: true })).toBeNull();
    expect(Editor.mapShortcut({ key: 'b' })).toBeNull();
    expect(Editor.mapShortcut({ key: 'b', metaKey: true, altKey: true })).toBeNull();
    expect(Editor.mapShortcut({ key: 'y', metaKey: true })).toBeNull();
  });
});

describe('MdSnEditor destroy and native safety', () => {
  it('removes listeners and element and makes methods safe after destroy', () => {
    const { parent } = makeParent();
    const onChange = vi.fn();
    const onShortcut = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onChange, onShortcut });
    const textarea = controller.getElement();

    controller.destroy();
    expect(parent.children.length).toBe(0);

    typeInto(textarea, 'ignored', 7, 7);
    keydown(textarea, { key: 'b', metaKey: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(onShortcut).not.toHaveBeenCalled();

    expect(controller.getValue()).toBe('');
    expect(controller.getSelection()).toEqual({ start: 0, end: 0 });
    expect(controller.getElement()).toBeNull();
    expect(controller.element).toBeNull();
    expect(controller.applyCommand('bold')).toBeNull();
    expect(controller.replaceSelection('x')).toBeNull();
    expect(controller.undo()).toBe(false);
    expect(controller.redo()).toBe(false);
    expect(() => controller.setValue('x')).not.toThrow();
    expect(() => controller.setSelection(0, 1)).not.toThrow();
    expect(() => controller.focus()).not.toThrow();
    expect(() => controller.destroy()).not.toThrow();
  });

  it('works with no onChange or onShortcut callbacks', () => {
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'hi' });
    controller.setSelection(0, 2);
    expect(controller.applyCommand('bold').text).toBe('**hi**');
    const event = keydown(controller.getElement(), { key: 'i', metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    controller.destroy();
  });
});

describe('MdSnEditor with CodeMirror adapter', () => {
  it('prefers MdSnCM when present and forwards root/value/handlers', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent, root } = makeParent(true);
    const onChange = vi.fn();
    const onShortcut = vi.fn();

    const controller = Editor.create({ parent, root, value: 'hello', onChange, onShortcut });

    expect(controller.mode).toBe('codemirror');
    expect(fake.createEditor).toHaveBeenCalledTimes(1);
    expect(fake._state.createdWith).toEqual({ parent, root, value: 'hello' });
    expect(fake._state.config.onChange).toEqual(expect.any(Function));
    expect(fake._state.config.onShortcut).toEqual(expect.any(Function));
    expect(controller.getValue()).toBe('hello');
    expect(controller.getSelection()).toEqual({ start: 5, end: 5 });
    expect(controller.getElement()).toBe(fake._state.element);
    expect(controller.element).toBe(fake._state.element);
    expect(controller.getElement().classList.contains('cm-fake-editor')).toBe(true);
    expect(parent.querySelector('textarea')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    controller.destroy();
  });

  it('omits root when not provided', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'x' });
    expect(fake._state.createdWith.root).toBeUndefined();
    controller.destroy();
  });

  it('applies commands via MdSnCommands and adapter primitives with a single onChange', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onChange });
    controller.setSelection(0, 5);
    const adapter = fake.createEditor.mock.results[0].value;

    const next = controller.applyCommand('bold');
    expect(next).toEqual({ text: '**hello**', selectionStart: 2, selectionEnd: 7 });
    expect(controller.getValue()).toBe('**hello**');
    expect(controller.getSelection()).toEqual({ start: 2, end: 7 });
    expect(adapter.replaceRange).toHaveBeenCalledWith('**hello**', 0, 5);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('**hello**', { source: 'command' });

    // No doc change -> no onChange.
    const calls = onChange.mock.calls.length;
    controller.applyCommand({ type: 'link', url: 'javascript:alert(1)' });
    expect(onChange).toHaveBeenCalledTimes(calls);

    // replaceSelection goes through the same command/snapshot path.
    controller.setSelection(2, 7);
    controller.replaceSelection('bye');
    expect(controller.getValue()).toBe('**bye**');
    expect(onChange).toHaveBeenLastCalledWith('**bye**', { source: 'replaceSelection' });
    controller.destroy();
  });

  it('uses adapter.setValue when replaceRange is unavailable', () => {
    const fake = createFakeCM({ noReplaceRange: true });
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onChange });
    controller.setSelection(0, 5);
    controller.applyCommand('italic');
    expect(controller.getValue()).toBe('*hello*');
    expect(controller.getSelection()).toEqual({ start: 1, end: 6 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('*hello*', { source: 'command' });
    controller.destroy();
  });

  it('setValue notifies by default and respects silent in CM mode', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'old', onChange });

    controller.setValue('new value');
    expect(controller.getValue()).toBe('new value');
    expect(controller.getSelection()).toEqual({ start: 9, end: 9 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('new value', { source: 'setValue' });

    controller.setValue('silent', { silent: true });
    expect(controller.getValue()).toBe('silent');
    expect(onChange).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('reports typing/undo/redo changes from the adapter', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const onChange = vi.fn();
    const controller = Editor.create({ parent, value: 'abc', onChange });
    const config = fake._state.config;
    const adapter = fake.createEditor.mock.results[0].value;

    config.onChange('abcd', { source: 'input', userEvent: 'input.type' });
    expect(onChange).toHaveBeenLastCalledWith('abcd', { source: 'input', userEvent: 'input.type' });

    config.onChange('abc', { source: 'input', userEvent: 'undo' });
    expect(onChange).toHaveBeenLastCalledWith('abc', { source: 'undo', userEvent: 'undo' });

    config.onChange('abcd', { source: 'input', userEvent: 'redo' });
    expect(onChange).toHaveBeenLastCalledWith('abcd', { source: 'redo', userEvent: 'redo' });

    expect(controller.undo()).toBe(true);
    expect(adapter.undo).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('abc', { source: 'undo', userEvent: 'undo' });
    expect(controller.redo()).toBe(true);
    expect(adapter.redo).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('abc', { source: 'redo', userEvent: 'redo' });
    controller.destroy();
  });

  it('wires CM shortcuts through onShortcut and executes defaults', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const onShortcut = vi.fn();
    const controller = Editor.create({ parent, value: 'hello', onShortcut });
    const config = fake._state.config;
    controller.setSelection(0, 5);

    const event = { key: 'b', metaKey: true };
    let handled = config.onShortcut('bold', event);
    expect(handled).toBe(true);
    expect(onShortcut).toHaveBeenCalledWith('bold', event);
    expect(controller.getValue()).toBe('**hello**');

    onShortcut.mockReturnValueOnce(true);
    handled = config.onShortcut('link', event);
    expect(handled).toBe(true);
    expect(onShortcut).toHaveBeenLastCalledWith('link', event);
    expect(controller.getValue()).toBe('**hello**');

    // Undo/redo shortcut names route to the adapter's undo/redo.
    const adapter = fake.createEditor.mock.results[0].value;
    expect(config.onShortcut('undo', event)).toBe(true);
    expect(adapter.undo).toHaveBeenCalledTimes(1);
    expect(config.onShortcut('redo', event)).toBe(true);
    expect(adapter.redo).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('focus and destroy delegate to the CM adapter', () => {
    const fake = createFakeCM();
    globalThis.MdSnCM = fake;
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'x' });
    const adapter = fake.createEditor.mock.results[0].value;

    controller.focus();
    expect(adapter.focus).toHaveBeenCalledTimes(1);

    controller.destroy();
    expect(adapter.destroy).toHaveBeenCalledTimes(1);
    expect(fake._state.destroyed).toBe(true);
    expect(controller.getElement()).toBeNull();
    expect(controller.applyCommand('bold')).toBeNull();
    controller.destroy();
    expect(adapter.destroy).toHaveBeenCalledTimes(1);
  });
});

describe('MdSnEditor CodeMirror failure fallback', () => {
  it('falls back to native textarea when MdSnCM.createEditor throws', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.MdSnCM = createFakeCM({ appendBeforeThrow: true });
    const { parent } = makeParent();
    const onChange = vi.fn();

    const controller = Editor.create({ parent, value: 'fallback', onChange });

    expect(controller.mode).toBe('native');
    expect(parent.querySelector('.cm-partial')).toBeNull();
    const el = controller.getElement();
    expect(el.tagName).toBe('TEXTAREA');
    expect(el.classList.contains('md-sn-editor-native')).toBe(true);
    expect(controller.getValue()).toBe('fallback');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('CodeMirror initialization failed'),
      expect.any(Error)
    );

    controller.setSelection(0, 8);
    controller.applyCommand('bold');
    expect(controller.getValue()).toBe('**fallback**');
    expect(onChange).toHaveBeenLastCalledWith('**fallback**', { source: 'command' });
    controller.destroy();
    warnSpy.mockRestore();
  });

  it('falls back when MdSnCM.createEditor returns an invalid adapter', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.MdSnCM = createFakeCM({ invalidAdapter: true });
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'x' });
    expect(controller.mode).toBe('native');
    expect(controller.getElement().tagName).toBe('TEXTAREA');
    controller.destroy();
    warnSpy.mockRestore();
  });

  it('falls back when MdSnCM has no createEditor function', () => {
    globalThis.MdSnCM = {};
    const { parent } = makeParent();
    const controller = Editor.create({ parent, value: 'x' });
    expect(controller.mode).toBe('native');
    controller.destroy();
  });
});
