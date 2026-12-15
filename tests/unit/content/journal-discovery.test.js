import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadSource } from '../../setup/load-source.js';
import {
  buildClassicActivityForm,
  buildWorkspaceTextarea,
  buildContentEditableJournal,
  buildGenericContentEditable,
  buildDescriptionTextarea
} from '../../fixtures/journal-fixtures.js';

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

describe('MdSnJournalDiscovery', () => {
  let Discovery;

  beforeEach(() => {
    loadSource('content/journal-adapters.js');
    loadSource('content/journal-discovery.js');
    Discovery = globalThis.MdSnJournalDiscovery;
  });

  describe('detection helpers', () => {
    it('isExcluded checks element and ancestor metadata', () => {
      const doc = document;
      const wrapper = doc.createElement('div');
      wrapper.className = 'short_description-wrapper';
      const ta = doc.createElement('textarea');
      ta.id = 'activity-stream-textarea';
      wrapper.appendChild(ta);
      doc.body.appendChild(wrapper);
      expect(Discovery.isExcluded(ta)).toBe(true);
      expect(Discovery.isExcluded(doc.body)).toBe(false);
    });

    it('matchesJournalSelector matches classic textarea selectors only, not contenteditable generics', () => {
      const { textarea } = buildClassicActivityForm();
      expect(Discovery.matchesJournalSelector(textarea)).toBe(true);

      const { editor: journalEditor } = buildContentEditableJournal({ ariaLabel: 'Work notes' });
      expect(Discovery.matchesJournalSelector(journalEditor)).toBe(true);

      const { editor: generic } = buildGenericContentEditable();
      expect(Discovery.matchesJournalSelector(generic)).toBe(false);

      const div = document.createElement('div');
      document.body.appendChild(div);
      expect(Discovery.matchesJournalSelector(div)).toBe(false);
    });

    it('isJournalField accepts valid textareas and journal contenteditable, rejects excluded and generic', () => {
      const { textarea } = buildClassicActivityForm();
      expect(Discovery.isJournalField(textarea)).toBe(true);

      const { textarea: description } = buildDescriptionTextarea();
      expect(Discovery.isJournalField(description)).toBe(false);

      const { editor: journalEditor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      expect(Discovery.isJournalField(journalEditor)).toBe(true);

      const { editor: generic } = buildGenericContentEditable();
      expect(Discovery.isJournalField(generic)).toBe(false);
      expect(Discovery.isJournalField(null)).toBe(false);
    });

    it('works for textarea discovery even when only discovery script is loaded', () => {
      buildClassicActivityForm();
      delete globalThis.MdSnJournalAdapters;
      const fields = Discovery.findJournalFields();
      expect(fields.some(el => el.id === 'activity-stream-textarea')).toBe(true);
    });
  });

  describe('findJournalFields', () => {
    it('finds classic activity, .work_notes, and Workspace journal textareas', () => {
      const { textarea: classic } = buildClassicActivityForm();
      const doc = document;
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      doc.body.appendChild(ta);
      const { textarea: workspace } = buildWorkspaceTextarea();

      const fields = Discovery.findJournalFields();
      expect(fields).toContain(classic);
      expect(fields).toContain(ta);
      expect(fields).toContain(workspace);
    });

    it('finds semantic contenteditable but never generic contenteditable', () => {
      const { editor: journalEditor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      const { editor: generic } = buildGenericContentEditable({ ariaLabel: 'Search' });

      const fields = Discovery.findJournalFields();
      expect(fields).toContain(journalEditor);
      expect(fields).not.toContain(generic);
    });

    it('ignores hidden mirrors (hidden attr, display:none, visibility:hidden)', () => {
      const doc = document;
      const hiddenAttr = doc.createElement('textarea');
      hiddenAttr.id = 'incident.work_notes';
      hiddenAttr.hidden = true;
      doc.body.appendChild(hiddenAttr);

      const displayNoneWrapper = doc.createElement('div');
      displayNoneWrapper.style.display = 'none';
      const displayNone = doc.createElement('textarea');
      displayNone.id = 'incident.comments';
      displayNoneWrapper.appendChild(displayNone);
      doc.body.appendChild(displayNoneWrapper);

      const visibilityHidden = doc.createElement('textarea');
      visibilityHidden.id = 'activity-stream-textarea';
      visibilityHidden.style.visibility = 'hidden';
      doc.body.appendChild(visibilityHidden);

      expect(Discovery.findJournalFields()).toEqual([]);
    });

    it('prefers visible target when a journal container has hidden mirror plus visible field', () => {
      const doc = document;
      const container = doc.createElement('div');
      container.setAttribute('data-type', 'journal_input');

      const hiddenMirror = doc.createElement('textarea');
      hiddenMirror.style.display = 'none';
      const visibleEditor = doc.createElement('div');
      visibleEditor.setAttribute('contenteditable', 'true');
      visibleEditor.setAttribute('aria-label', 'Work notes');
      visibleEditor.textContent = 'visible';

      container.appendChild(hiddenMirror);
      container.appendChild(visibleEditor);
      doc.body.appendChild(container);

      const fields = Discovery.findJournalFields();
      expect(fields).toEqual([visibleEditor]);
    });

    it('dedupes by journal container and prefers visible textarea over contenteditable', () => {
      const doc = document;
      const container = doc.createElement('div');
      container.setAttribute('data-type', 'journal_input');

      const editor = doc.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      editor.setAttribute('aria-label', 'Work notes');
      editor.textContent = 'mirror';

      const textarea = doc.createElement('textarea');
      textarea.id = 'workspace-journal';

      container.appendChild(editor);
      container.appendChild(textarea);
      doc.body.appendChild(container);

      const fields = Discovery.findJournalFields();
      expect(fields).toEqual([textarea]);
    });

    it('finds fields inside open shadow roots (recursively)', () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const container = doc.createElement('div');
      container.setAttribute('data-type', 'journal_input');
      const ta = doc.createElement('textarea');
      container.appendChild(ta);
      shadow.appendChild(container);

      const nestedHost = doc.createElement('div');
      shadow.appendChild(nestedHost);
      const nestedShadow = nestedHost.attachShadow({ mode: 'open' });
      const nestedTa = doc.createElement('textarea');
      nestedTa.id = 'incident.comments';
      nestedShadow.appendChild(nestedTa);

      const fields = Discovery.findJournalFields();
      expect(fields).toContain(ta);
      expect(fields).toContain(nestedTa);
    });

    it('returns adapters when asAdapters option is set', () => {
      const { textarea } = buildClassicActivityForm();
      const adapters = Discovery.findJournalFields(document, { asAdapters: true });
      expect(adapters.length).toBe(1);
      expect(adapters[0].kind).toBe('textarea');
      expect(adapters[0].element).toBe(textarea);

      const helperAdapters = Discovery.findJournalAdapters();
      expect(helperAdapters.length).toBe(1);
    });

    it('accepts an Element or ShadowRoot as scan root', () => {
      const { form, textarea } = buildClassicActivityForm();
      const fields = Discovery.findJournalFields(form);
      expect(fields).toContain(textarea);

      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      shadow.appendChild(ta);
      expect(Discovery.findJournalFields(shadow)).toEqual([ta]);
    });
  });

  describe('observeJournalFields', () => {
    it('notifies on new field additions with debounce and includes adapters', async () => {
      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });

      const doc = document;
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      doc.body.appendChild(ta);

      await wait(60);
      expect(callback).toHaveBeenCalledTimes(1);
      const arg = callback.mock.calls[0][0];
      expect(arg.fields).toContain(ta);
      expect(arg.added).toContain(ta);
      expect(arg.addedAdapters.some(a => a.element === ta)).toBe(true);
      watcher.disconnect();
    });

    it('coalesces rapid mutations into one debounced callback', async () => {
      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 30 });
      const doc = document;

      for (let i = 0; i < 5; i += 1) {
        const ta = doc.createElement('textarea');
        ta.id = 'incident.work_notes';
        doc.body.appendChild(ta);
      }

      await wait(90);
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback.mock.calls[0][0].fields.length).toBe(5);
      watcher.disconnect();
    });

    it('observes open shadow roots added after setup and finds fields inside them', async () => {
      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });
      const doc = document;

      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const ta = doc.createElement('textarea');
      ta.id = 'incident.comments';
      shadow.appendChild(ta);

      await wait(60);
      expect(callback).toHaveBeenCalled();
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0];
      expect(latest.fields).toContain(ta);
      expect(latest.added).toContain(ta);
      watcher.disconnect();
    });

    it('reacts to mutations inside an existing open shadow root', async () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });

      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });

      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      shadow.appendChild(ta);

      await wait(60);
      expect(callback).toHaveBeenCalled();
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0];
      expect(latest.fields).toContain(ta);
      watcher.disconnect();
    });

    it('fires callback on toolbar removal so integration can recover', async () => {
      const { outer, textarea } = buildClassicActivityForm();
      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });

      const toolbar = document.createElement('div');
      toolbar.className = 'md-sn-toolbar';
      outer.appendChild(toolbar);
      await wait(60);
      const callsAfterAdd = callback.mock.calls.length;
      expect(callsAfterAdd).toBeGreaterThanOrEqual(1);

      toolbar.remove();
      await wait(60);
      expect(callback.mock.calls.length).toBeGreaterThan(callsAfterAdd);
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0];
      expect(latest.fields).toContain(textarea);
      watcher.disconnect();
    });

    it('rescan() runs immediately and invokes callback; disconnect stops notifications', async () => {
      const { textarea } = buildClassicActivityForm();
      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });

      const result = watcher.rescan();
      expect(result.fields).toContain(textarea);
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback.mock.calls[0][0].reason).toBe('rescan');
      // Existing fields were known from the initial silent scan; newly added
      // fields are reported in `added`.
      const addedTa = document.createElement('textarea');
      addedTa.id = 'incident.comments';
      document.body.appendChild(addedTa);
      watcher.rescan();
      expect(callback).toHaveBeenCalledTimes(2);
      expect(callback.mock.calls[1][0].added).toContain(addedTa);
      expect(callback.mock.calls[1][0].fields).toContain(textarea);

      watcher.disconnect();
      const ta2 = document.createElement('textarea');
      ta2.id = 'incident.work_notes';
      document.body.appendChild(ta2);
      await wait(60);
      expect(callback).toHaveBeenCalledTimes(2);

      expect(watcher.rescan()).toBeNull();
      watcher.disconnect();
    });

    it('does not create duplicate observers for the same root', async () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });

      // Trigger multiple rescans / mutations touching the same shadow root.
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      shadow.appendChild(ta);
      watcher.rescan();
      shadow.appendChild(document.createElement('span'));
      await wait(60);
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0];
      expect(latest.fields.filter(el => el === ta).length).toBe(1);
      watcher.disconnect();
    });

    it('handles detached nodes and shadow hosts cleanly', async () => {
      const doc = document;
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      shadow.appendChild(ta);

      const callback = vi.fn();
      const watcher = Discovery.observeJournalFields(document, callback, { debounceMs: 20 });
      host.remove();
      await wait(60);
      watcher.rescan();
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0];
      expect(latest.fields).toEqual([]);
      watcher.disconnect();
    });

    it('gracefully handles missing MutationObserver', () => {
      const original = global.MutationObserver;
      const originalWin = window.MutationObserver;
      try {
        delete window.MutationObserver;
        global.MutationObserver = undefined;
        const watcher = Discovery.observeJournalFields(document, () => {});
        expect(typeof watcher.disconnect).toBe('function');
        expect(watcher.rescan()).toBeNull();
        watcher.disconnect();
      } finally {
        global.MutationObserver = original;
        window.MutationObserver = originalWin;
      }
    });
  });
});
