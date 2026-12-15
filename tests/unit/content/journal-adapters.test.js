import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadSource } from '../../setup/load-source.js';
import {
  buildClassicActivityForm,
  buildWorkspaceTextarea,
  buildContentEditableJournal,
  buildGenericContentEditable,
  buildDescriptionTextarea
} from '../../fixtures/journal-fixtures.js';

describe('MdSnJournalAdapters', () => {
  let Adapters;

  beforeEach(() => {
    loadSource('content/journal-adapters.js');
    Adapters = globalThis.MdSnJournalAdapters;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('detection and creation', () => {
    it('creates adapter for classic activity-stream textarea', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      expect(adapter).not.toBeNull();
      expect(adapter.kind).toBe('textarea');
      expect(adapter.element).toBe(textarea);
      expect(adapter.capabilities).toEqual({
        selection: true,
        persistentDraft: true,
        postDetection: true
      });
    });

    it('creates adapter for .work_notes and .comments textareas', () => {
      const doc = document;
      const ta1 = doc.createElement('textarea');
      ta1.id = 'task.work_notes';
      doc.body.appendChild(ta1);
      const ta2 = doc.createElement('textarea');
      ta2.id = 'task.comments';
      doc.body.appendChild(ta2);

      const a1 = Adapters.createAdapter(ta1);
      const a2 = Adapters.createAdapter(ta2);
      expect(a1).not.toBeNull();
      expect(a2).not.toBeNull();
      expect(a1.fieldName).toBe('work_notes');
      expect(a2.fieldName).toBe('comments');
    });

    it('creates adapter for Workspace journal_input textarea', () => {
      const { textarea } = buildWorkspaceTextarea();
      const adapter = Adapters.createAdapter(textarea);
      expect(adapter).not.toBeNull();
      expect(adapter.kind).toBe('textarea');
    });

    it('rejects description-like textareas', () => {
      const { textarea } = buildDescriptionTextarea();
      expect(Adapters.createAdapter(textarea)).toBeNull();

      const doc = document;
      const justification = doc.createElement('textarea');
      justification.id = 'incident.justification';
      doc.body.appendChild(justification);
      expect(Adapters.createAdapter(justification)).toBeNull();
    });

    it('rejects generic contenteditable and role=textbox elements', () => {
      const { editor } = buildGenericContentEditable({ text: 'hello' });
      expect(Adapters.createAdapter(editor)).toBeNull();

      const genericInsideForm = document.createElement('div');
      genericInsideForm.setAttribute('contenteditable', 'true');
      genericInsideForm.setAttribute('role', 'textbox');
      const form = document.createElement('form');
      form.id = 'incident.do';
      form.appendChild(genericInsideForm);
      document.body.appendChild(form);
      expect(Adapters.createAdapter(genericInsideForm)).toBeNull();
    });

    it('rejects contenteditable inside an excluded/description ancestor', () => {
      const { editor } = buildGenericContentEditable({ text: 'x' });
      const wrapper = editor.parentElement;
      wrapper.setAttribute('data-type', 'journal_input');
      wrapper.classList.add('description-panel');
      expect(Adapters.createAdapter(editor)).toBeNull();
    });

    it('creates contenteditable adapter inside explicit journal semantics', () => {
      const { editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      const adapter = Adapters.createAdapter(editor);
      expect(adapter).not.toBeNull();
      expect(adapter.kind).toBe('contenteditable');
      expect(adapter.capabilities.postDetection).toBe(false);
      expect(adapter.capabilities.persistentDraft).toBe(true);
      expect(adapter.fieldName).toBe('work_notes');
    });

    it('accepts contenteditable identified only by journal aria-label', () => {
      const doc = document;
      const wrapper = doc.createElement('div');
      const editor = doc.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      editor.setAttribute('aria-label', 'Additional comments');
      wrapper.appendChild(editor);
      doc.body.appendChild(wrapper);
      const adapter = Adapters.createAdapter(editor);
      expect(adapter).not.toBeNull();
      expect(adapter.fieldName).toBe('comments');
    });

    it('accepts contenteditable identified by ancestor activity-stream class', () => {
      const { editor } = buildContentEditableJournal({
        editorId: 'journal-editor',
        editorClass: 'activity-stream-input',
        wrapperClass: 'sn-activity-stream-panel'
      });
      const adapter = Adapters.createAdapter(editor);
      expect(adapter).not.toBeNull();
    });

    it('isExcluded checks id/name/class/aria-label on element and ancestors', () => {
      const doc = document;
      const outer = doc.createElement('div');
      outer.setAttribute('aria-label', 'short_description field');
      const inner = doc.createElement('div');
      outer.appendChild(inner);
      doc.body.appendChild(outer);
      expect(Adapters.isExcluded(inner)).toBe(true);
      expect(Adapters.isExcluded(doc.body)).toBe(false);
    });

    it('returns null for non-elements and unsupported inputs', () => {
      expect(Adapters.createAdapter(null)).toBeNull();
      expect(Adapters.createAdapter(document.createTextNode('x'))).toBeNull();
      const input = document.createElement('input');
      input.id = 'incident.work_notes';
      document.body.appendChild(input);
      expect(Adapters.createAdapter(input)).toBeNull();
    });
  });

  describe('fieldName resolution and recomputation', () => {
    it('recomputes fieldName when shared activity textarea switches fields', () => {
      const { textarea } = buildClassicActivityForm({ field: 'work_notes' });
      const adapter = Adapters.createAdapter(textarea);
      expect(adapter.fieldName).toBe('work_notes');

      textarea.setAttribute('data-stream-text-input', 'comments');
      textarea.setAttribute('aria-label', 'Additional comments');
      expect(adapter.fieldName).toBe('comments');

      textarea.setAttribute('data-stream-text-input', 'work_notes');
      textarea.setAttribute('aria-label', 'Work notes');
      expect(adapter.fieldName).toBe('work_notes');
    });

    it('resolves from id/name suffix, placeholder, and ancestor metadata', () => {
      const doc = document;
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      doc.body.appendChild(ta);
      expect(Adapters.resolveFieldName(ta)).toBe('work_notes');

      const ta2 = doc.createElement('textarea');
      ta2.name = 'incident.comments';
      doc.body.appendChild(ta2);
      expect(Adapters.resolveFieldName(ta2)).toBe('comments');

      const container = doc.createElement('div');
      container.setAttribute('data-type', 'journal_input');
      container.setAttribute('data-field-name', 'comments');
      const ta3 = doc.createElement('textarea');
      ta3.placeholder = 'Write here';
      container.appendChild(ta3);
      doc.body.appendChild(container);
      expect(Adapters.resolveFieldName(ta3)).toBe('comments');

      const plain = doc.createElement('div');
      doc.body.appendChild(plain);
      expect(Adapters.resolveFieldName(plain)).toBe('journal');
      expect(Adapters.resolveFieldName(null)).toBe('journal');
    });

    it('exposes fieldName as a live getter', () => {
      const { textarea } = buildClassicActivityForm({ field: 'work_notes' });
      const adapter = Adapters.createAdapter(textarea);
      const descriptor = Object.getOwnPropertyDescriptor(adapter, 'fieldName');
      expect(typeof descriptor.get).toBe('function');
    });
  });

  describe('textarea adapter', () => {
    it('read() normalizes CRLF and CR to LF', () => {
      const { textarea } = buildClassicActivityForm();
      textarea.value = 'one\r\ntwo\rthree';
      const adapter = Adapters.createAdapter(textarea);
      expect(adapter.read()).toBe('one\ntwo\nthree');
    });

    it('write() uses native value setter and dispatches composed bubbling events', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const received = [];
      ['input', 'change', 'keyup'].forEach(type => {
        textarea.addEventListener(type, event => {
          received.push({ type, bubbles: event.bubbles, composed: event.composed });
        });
      });

      const result = adapter.write('**hello**\r\nworld');
      expect(result).toEqual({ ok: true });
      expect(textarea.value).toBe('**hello**\nworld');

      expect(received.map(r => r.type)).toEqual(['input', 'change', 'keyup']);
      received.forEach(r => {
        expect(r.bubbles).toBe(true);
        expect(r.composed).toBe(true);
      });
    });

    it('write() calls classic element.onchange exactly once', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const onchange = vi.fn();
      textarea.onchange = onchange;

      adapter.write('note');
      expect(onchange).toHaveBeenCalledTimes(1);
      expect(textarea.onchange).toBe(onchange);
    });

    it('write() returns error result instead of throwing when native setter fails', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const proto = window.HTMLTextAreaElement.prototype;
      const original = Object.getOwnPropertyDescriptor(proto, 'value');
      try {
        Object.defineProperty(proto, 'value', {
          configurable: true,
          get: original.get,
          set: () => { throw new Error('setter boom'); }
        });
        const result = adapter.write('x');
        expect(result).toEqual({ ok: false, error: 'setter boom' });
      } finally {
        Object.defineProperty(proto, 'value', original);
      }
    });

    it('write() swallows dispatch failures after setting value but reports ok', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        textarea.dispatchEvent = () => { throw new Error('dispatch boom'); };
        const result = adapter.write('x');
        expect(result).toEqual({ ok: true });
        expect(textarea.value).toBe('x');
        expect(warnSpy).toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('insert() replaces current selection and moves caret', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      adapter.write('hello world');
      adapter.setSelection(6, 11);
      expect(adapter.getSelection()).toEqual({ start: 6, end: 11 });

      const result = adapter.insert('there');
      expect(result).toEqual({ ok: true, caret: 11 });
      expect(textarea.value).toBe('hello there');
      expect(textarea.selectionStart).toBe(11);
      expect(textarea.selectionEnd).toBe(11);
    });

    it('insert() appends when selection info is unavailable', () => {
      const { textarea } = buildClassicActivityForm();
      textarea.value = 'start';
      const adapter = Adapters.createAdapter(textarea);
      Object.defineProperty(textarea, 'selectionStart', { configurable: true, value: null });
      Object.defineProperty(textarea, 'selectionEnd', { configurable: true, value: null });

      const result = adapter.insert(' end');
      expect(result.ok).toBe(true);
      expect(textarea.value).toBe('start end');
    });

    it('toolbarPlacement() places toolbar after the textarea parent wrapper', () => {
      const { outer, streamContainer, textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const placement = adapter.toolbarPlacement();
      expect(placement.parent).toBe(outer);
      expect(placement.before).toBe(streamContainer.nextSibling);
      expect(placement.parent).not.toBe(textarea);
    });

    it('toolbarPlacement() falls back to textarea parent when wrapped directly in body', () => {
      const doc = document;
      const textarea = doc.createElement('textarea');
      textarea.id = 'incident.comments';
      doc.body.appendChild(textarea);
      const adapter = Adapters.createAdapter(textarea);
      const placement = adapter.toolbarPlacement();
      expect(placement.parent).toBe(doc.body);
      expect(placement.before).toBe(textarea.nextSibling);
    });

    it('root points at document or shadow root', () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const container = doc.createElement('div');
      container.setAttribute('data-type', 'journal_input');
      const textarea = doc.createElement('textarea');
      container.appendChild(textarea);
      shadow.appendChild(container);
      const adapter = Adapters.createAdapter(textarea);
      expect(adapter.root).toBe(shadow);
      expect(adapter.toolbarPlacement().parent).toBe(shadow);
    });
  });

  describe('contenteditable adapter', () => {
    let warnSpy;

    beforeEach(() => {
      warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      warnSpy.mockRestore();
    });

    it('read() normalizes innerText/textContent line endings', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'a\r\nb' });
      const adapter = Adapters.createAdapter(editor);
      expect(adapter.read()).toBe('a\nb');
    });

    it('write() falls back to direct textContent with warning when execCommand is unavailable', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'old' });
      const adapter = Adapters.createAdapter(editor);
      const events = [];
      ['input', 'change'].forEach(type => editor.addEventListener(type, e => {
        events.push({ type, bubbles: e.bubbles, composed: e.composed });
      }));

      const result = adapter.write('new text');
      expect(result.ok).toBe(true);
      expect(result.method).toBe('dom');
      expect(result.verified).toBe(true);
      expect(editor.textContent).toBe('new text');
      expect(warnSpy).toHaveBeenCalled();
      expect(events.map(e => e.type)).toEqual(['input', 'change']);
      events.forEach(e => {
        expect(e.bubbles).toBe(true);
        expect(e.composed).toBe(true);
      });
    });

    it('write() prefers document.execCommand when available and verified', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'old' });
      const adapter = Adapters.createAdapter(editor);
      const execCommand = vi.fn((command, showUi, text) => {
        expect(command).toBe('insertText');
        expect(showUi).toBe(false);
        editor.textContent = text;
        return true;
      });
      document.execCommand = execCommand;

      const result = adapter.write('via exec');
      expect(execCommand).toHaveBeenCalledWith('insertText', false, 'via exec');
      expect(result.ok).toBe(true);
      expect(result.method).toBe('execCommand');
      expect(result.verified).toBe(true);
      expect(editor.textContent).toBe('via exec');
      // no natural events produced by mock -> adapter dispatches them
      expect(editor.textContent).toBe('via exec');
      delete document.execCommand;
    });

    it('write() falls back with warning when execCommand returns false', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'old' });
      const adapter = Adapters.createAdapter(editor);
      document.execCommand = vi.fn(() => false);

      const result = adapter.write('fallback');
      expect(result.ok).toBe(true);
      expect(result.method).toBe('dom');
      expect(editor.textContent).toBe('fallback');
      expect(warnSpy).toHaveBeenCalled();
      delete document.execCommand;
    });

    it('write() falls back with warning when execCommand throws', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'old' });
      const adapter = Adapters.createAdapter(editor);
      document.execCommand = vi.fn(() => { throw new Error('exec denied'); });

      const result = adapter.write('after throw');
      expect(result.ok).toBe(true);
      expect(result.method).toBe('dom');
      expect(editor.textContent).toBe('after throw');
      expect(warnSpy).toHaveBeenCalled();
      document.execCommand.mockRestore();
      delete document.execCommand;
    });

    it('write() falls back when execCommand claims success without changing content', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'old' });
      const adapter = Adapters.createAdapter(editor);
      document.execCommand = vi.fn(() => true);

      const result = adapter.write('expected');
      expect(result.ok).toBe(true);
      expect(result.method).toBe('dom');
      expect(editor.textContent).toBe('expected');
      expect(warnSpy).toHaveBeenCalled();
      delete document.execCommand;
    });

    it('insert() uses execCommand when available and verified', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'abc' });
      const adapter = Adapters.createAdapter(editor);
      const textNode = editor.firstChild;
      const range = document.createRange();
      range.setStart(textNode, 1);
      range.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);

      document.execCommand = vi.fn((command, showUi, text) => {
        if (command !== 'insertText') return false;
        const sel = window.getSelection();
        const currentRange = sel.getRangeAt(0);
        currentRange.deleteContents();
        const node = document.createTextNode(text);
        currentRange.insertNode(node);
        return true;
      });

      const result = adapter.insert('X');
      expect(result.ok).toBe(true);
      expect(result.method).toBe('execCommand');
      expect(result.verified).toBe(true);
      expect(editor.textContent).toBe('aXbc');
      expect(warnSpy).not.toHaveBeenCalled();
      delete document.execCommand;
    });

    it('insert() with empty string via fallback removes selection', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'abcdef' });
      const adapter = Adapters.createAdapter(editor);
      adapter.setSelection(1, 4);
      const result = adapter.insert('');
      expect(result.ok).toBe(true);
      expect(editor.textContent).toBe('aef');
    });

    it('setSelection() handles an empty editor and getSelection() returns null when selection is outside', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: '' });
      const adapter = Adapters.createAdapter(editor);
      expect(adapter.setSelection(0, 0)).toEqual({ ok: true });
      expect(adapter.getSelection()).toEqual({ start: 0, end: 0 });

      const outside = document.createElement('div');
      outside.textContent = 'outside';
      document.body.appendChild(outside);
      const range = document.createRange();
      range.selectNodeContents(outside);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      expect(adapter.getSelection()).toBeNull();
    });

    it('insert() inserts at saved DOM selection via fallback and collapses caret', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'hello world' });
      const adapter = Adapters.createAdapter(editor);
      const textNode = editor.firstChild;
      const range = document.createRange();
      range.setStart(textNode, 5);
      range.setEnd(textNode, 11);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);

      const result = adapter.insert(' there');
      expect(result.ok).toBe(true);
      expect(editor.textContent).toBe('hello there');
      expect(warnSpy).toHaveBeenCalled();
      expect(adapter.getSelection()).toEqual({ start: 11, end: 11 });
    });

    it('insert() appends at end when no selection exists inside editor', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'abc' });
      const adapter = Adapters.createAdapter(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();

      const result = adapter.insert('def');
      expect(result.ok).toBe(true);
      expect(editor.textContent).toBe('abcdef');
    });

    it('getSelection()/setSelection() work on contenteditable text', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes', text: 'abcdef' });
      const adapter = Adapters.createAdapter(editor);
      expect(adapter.setSelection(2, 5)).toEqual({ ok: true });
      expect(adapter.getSelection()).toEqual({ start: 2, end: 5 });
    });

    it('toolbarPlacement() lands after journal container and never inside editor', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      const adapter = Adapters.createAdapter(editor);
      const placement = adapter.toolbarPlacement();
      expect(placement.parent).toBe(document.body);
      expect(placement.before).toBe(wrapper.nextSibling);
      expect(placement.parent).not.toBe(editor);
      expect(editor.contains(placement.parent)).toBe(false);
    });

    it('contenteditable adapter is never marked postDetection', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes' });
      const adapter = Adapters.createAdapter(editor);
      expect(adapter.capabilities.postDetection).toBe(false);
    });
  });
});
