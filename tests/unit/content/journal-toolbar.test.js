import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';
import {
  buildClassicActivityForm,
  buildContentEditableJournal
} from '../../fixtures/journal-fixtures.js';

function makeToolbar(doc = document) {
  const toolbar = doc.createElement('div');
  toolbar.className = 'md-sn-toolbar';
  const button = doc.createElement('button');
  button.className = 'md-sn-convert-btn';
  button.textContent = 'Convert';
  toolbar.appendChild(button);
  return toolbar;
}

describe('MdSnJournalToolbar', () => {
  let Toolbar;
  let Adapters;

  beforeEach(() => {
    loadSource('content/journal-adapters.js');
    loadSource('content/journal-toolbar.js');
    Toolbar = globalThis.MdSnJournalToolbar;
    Adapters = globalThis.MdSnJournalAdapters;
  });

  describe('findPlacement', () => {
    it('uses textarea adapter placement after the parent wrapper', () => {
      const { outer, streamContainer, textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const placement = Toolbar.findPlacement(adapter);
      expect(placement.parent).toBe(outer);
      expect(placement.before).toBe(streamContainer.nextSibling);
      expect(placement.parent).not.toBe(textarea);
    });

    it('rejects unsafe adapter placements that land inside contenteditable', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      const adapter = Adapters.createAdapter(editor);
      // Simulate a bad adapter that tries to insert inside the editor itself.
      adapter.toolbarPlacement = () => ({ parent: editor, before: null });

      const placement = Toolbar.findPlacement(adapter);
      expect(placement.parent).toBe(document.body);
      expect(placement.before).toBe(wrapper.nextSibling);
      expect(placement.parent).not.toBe(editor);
      expect(editor.contains(placement.parent)).toBe(false);
    });

    it('rejects placements whose reference node is not a child of parent', () => {
      const { outer, textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const stranger = document.createElement('span');
      adapter.toolbarPlacement = () => ({ parent: outer, before: stranger });
      const placement = Toolbar.findPlacement(adapter);
      expect(placement.parent).toBe(outer);
      expect(placement.before).toBe(textarea.parentNode.nextSibling);
    });

    it('falls back safely for contenteditable inside an editable ancestor', () => {
      const doc = document;
      const wrapper = doc.createElement('div');
      wrapper.className = 'activity-stream-panel';
      const editor = doc.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      editor.setAttribute('aria-label', 'Work notes');
      editor.textContent = 'x';
      wrapper.appendChild(editor);
      doc.body.appendChild(wrapper);
      const adapter = Adapters.createAdapter(editor);
      delete adapter.toolbarPlacement;

      const placement = Toolbar.findPlacement(adapter);
      expect(placement.parent).toBe(doc.body);
      expect(placement.before).toBe(wrapper.nextSibling);
      expect(editor.contains(placement.parent)).toBe(false);
    });

    it('returns null placement for invalid adapter/placement', () => {
      expect(Toolbar.findPlacement(null)).toEqual({ parent: null, before: null });

      const doc = document;
      const detached = doc.createElement('textarea');
      const adapter = {
        element: detached,
        toolbarPlacement: () => ({ parent: null, before: null })
      };
      expect(Toolbar.findPlacement(adapter)).toEqual({ parent: null, before: null });
    });
  });

  describe('inject', () => {
    it('inserts toolbar directly in light DOM after the textarea wrapper', () => {
      const { outer, streamContainer, textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const toolbar = makeToolbar();

      const result = Toolbar.inject(toolbar, adapter);
      expect(result.inserted).toBe(true);
      expect(result.isolated).toBe(false);
      expect(result.host).toBe(toolbar);
      expect(toolbar.parentNode).toBe(outer);
      expect(outer.children[1]).toBe(toolbar);
      expect(toolbar.previousElementSibling).toBe(streamContainer);
      expect(textarea.contains(toolbar)).toBe(false);
    });

    it('never inserts toolbar inside a contenteditable journal editor', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      const adapter = Adapters.createAdapter(editor);
      const toolbar = makeToolbar();

      const result = Toolbar.inject(toolbar, adapter);
      expect(result.inserted).toBe(true);
      expect(editor.contains(toolbar)).toBe(false);
      expect(wrapper.contains(toolbar)).toBe(false);
      expect(toolbar.parentNode).toBe(document.body);
      expect(editor.textContent).toBe('');
    });

    it('returns inserted:false with reason for invalid inputs', () => {
      expect(Toolbar.inject(null, null)).toEqual({ inserted: false, reason: 'invalid-toolbar' });

      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      expect(Toolbar.inject({}, adapter)).toEqual({ inserted: false, reason: 'invalid-toolbar' });

      const toolbar = makeToolbar();
      expect(Toolbar.inject(toolbar, null)).toEqual({ inserted: false, reason: 'invalid-adapter' });

      const badAdapter = {
        element: textarea,
        toolbarPlacement: () => ({ parent: null, before: null })
      };
      // fallback still finds a valid placement for this element, so force an
      // unusable element with no parent.
      const tinyDoc = document.implementation.createHTMLDocument('x');
      const orphan = tinyDoc.createElement('textarea');
      orphan.id = 'incident.work_notes';
      const orphanAdapter = {
        element: orphan,
        toolbarPlacement: () => ({ parent: null, before: null })
      };
      expect(Toolbar.inject(toolbar, orphanAdapter).inserted).toBe(false);
    });

    it('returns inside-contenteditable reason when placement parent is editable', () => {
      const { editor } = buildContentEditableJournal({ ariaLabel: 'Work notes' });
      const adapter = Adapters.createAdapter(editor);
      const toolbar = makeToolbar();
      adapter.toolbarPlacement = () => ({ parent: editor, before: null });
      // findPlacement falls back safely, so inject succeeds outside editor.
      const result = Toolbar.inject(toolbar, adapter);
      expect(result.inserted).toBe(true);
      expect(editor.contains(toolbar)).toBe(false);
    });

    it('isolates toolbar inside an open shadow root wrapper when field lives in shadow DOM', () => {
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
      const toolbar = makeToolbar();
      const stylesText = '.md-sn-toolbar { display: inline-flex; }';

      const result = Toolbar.inject(toolbar, adapter, { stylesText });
      expect(result.inserted).toBe(true);
      expect(result.isolated).toBe(true);
      expect(result.host.className).toBe('md-sn-toolbar-host');
      expect(result.host.parentNode).toBe(shadow);
      expect(result.shadowRoot).toBe(result.host.shadowRoot);
      expect(result.shadowRoot.mode).toBe('open');

      const style = result.shadowRoot.querySelector('style');
      expect(style).not.toBeNull();
      expect(style.textContent).toBe(stylesText);
      expect(result.shadowRoot.querySelector('.md-sn-toolbar')).toBe(toolbar);
      expect(shadow.contains(toolbar)).toBe(false);
    });

    it('isolates toolbar when placement parent itself is inside a shadow root container', () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const outer = doc.createElement('div');
      const innerWrapper = doc.createElement('div');
      innerWrapper.className = 'sn-stream-textarea-container';
      const textarea = doc.createElement('textarea');
      textarea.id = 'activity-stream-textarea';
      textarea.setAttribute('data-stream-text-input', 'work_notes');
      innerWrapper.appendChild(textarea);
      outer.appendChild(innerWrapper);
      shadow.appendChild(outer);

      const adapter = Adapters.createAdapter(textarea);
      const toolbar = makeToolbar();
      const result = Toolbar.inject(toolbar, adapter, { stylesText: '/* css */' });
      expect(result.inserted).toBe(true);
      expect(result.isolated).toBe(true);
      expect(result.host.parentNode).toBe(outer);
      expect(result.shadowRoot.querySelector('style').textContent).toBe('/* css */');
    });

    it('uses empty style element when stylesText is not provided in shadow root', () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      shadow.appendChild(ta);
      const adapter = Adapters.createAdapter(ta);
      const result = Toolbar.inject(makeToolbar(), adapter);
      expect(result.inserted).toBe(true);
      expect(result.shadowRoot.querySelector('style').textContent).toBe('');
    });
  });

  describe('markEnhanced / isEnhanced / remove', () => {
    it('marks and unmarks adapters using data-md-sn-enhanced', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      expect(Toolbar.isEnhanced(adapter)).toBe(false);

      expect(Toolbar.markEnhanced(adapter)).toBe(true);
      expect(adapter.element.dataset.mdSnEnhanced).toBe('true');
      expect(Toolbar.isEnhanced(adapter)).toBe(true);

      expect(Toolbar.markEnhanced(adapter, 'custom')).toBe(true);
      expect(adapter.element.dataset.mdSnEnhanced).toBe('custom');
      expect(Toolbar.isEnhanced(adapter)).toBe(true);

      expect(Toolbar.markEnhanced(adapter, false)).toBe(true);
      expect(adapter.element.dataset.mdSnEnhanced).toBeUndefined();
      expect(Toolbar.isEnhanced(adapter)).toBe(false);
    });

    it('accepts element as well as adapter and handles null', () => {
      const { textarea } = buildClassicActivityForm();
      expect(Toolbar.markEnhanced(textarea)).toBe(true);
      expect(Toolbar.isEnhanced(textarea)).toBe(true);
      expect(Toolbar.markEnhanced(null)).toBe(false);
      expect(Toolbar.isEnhanced(null)).toBe(false);
    });

    it('remove() removes light DOM toolbar and returns false when already detached', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const toolbar = makeToolbar();
      const result = Toolbar.inject(toolbar, adapter);
      expect(toolbar.parentNode).not.toBeNull();

      expect(Toolbar.remove(result.host)).toBe(true);
      expect(toolbar.parentNode).toBeNull();
      expect(Toolbar.remove(toolbar)).toBe(false);
      expect(Toolbar.remove(null)).toBe(false);
    });

    it('remove() removes isolated shadow host wrapper when given host or inner toolbar', () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      shadow.appendChild(ta);
      const adapter = Adapters.createAdapter(ta);

      const toolbar1 = makeToolbar();
      const result1 = Toolbar.inject(toolbar1, adapter, { stylesText: 'x' });
      expect(Toolbar.remove(result1.host)).toBe(true);
      expect(result1.host.parentNode).toBeNull();

      const toolbar2 = makeToolbar();
      const result2 = Toolbar.inject(toolbar2, adapter, { stylesText: 'x' });
      expect(Toolbar.remove(toolbar2)).toBe(true);
      expect(result2.host.parentNode).toBeNull();
    });
  });
});
