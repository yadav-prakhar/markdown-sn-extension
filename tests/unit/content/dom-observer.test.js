import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupContent } from './_setup.js';
import { buildContentEditableJournal } from '../../fixtures/journal-fixtures.js';

const TOOLBAR_CLASS = 'md-sn-toolbar';

function tick(ms = 10) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(check, timeout = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await check();
    if (result) return result;
    await tick(15);
  }
  throw new Error('waitFor timed out');
}

function appendJournalTextarea(parent = document.body) {
  const grandparent = document.createElement('div');
  const wrapper = document.createElement('div');
  const ta = document.createElement('textarea');
  ta.id = 'incident.work_notes';
  wrapper.appendChild(ta);
  grandparent.appendChild(wrapper);
  parent.appendChild(grandparent);
  return { grandparent, wrapper, textarea: ta };
}

describe('Content Script - DOM Observer (real discovery)', () => {
  let api, textarea;

  beforeEach(async () => {
    // setupContent() uses setTimeout(r, 0) internally — do NOT use fake timers
    // before it resolves or the promise will never settle.
    ({ api, textarea } = await setupContent());
  });

  describe('enhanceJournalFields', () => {
    it('adds toolbar to a textarea matching a journal selector', () => {
      const { grandparent, textarea: ta } = appendJournalTextarea();
      api.enhanceJournalFields();

      const toolbar = grandparent.querySelector(`.${TOOLBAR_CLASS}`);
      expect(toolbar).not.toBeNull();
      expect(ta.dataset.mdSnEnhanced).toBe('true');

      grandparent.remove();
    });

    it('is idempotent — calling twice does not add two toolbars', () => {
      const { grandparent } = appendJournalTextarea();
      api.enhanceJournalFields();
      api.enhanceJournalFields();
      api.enhanceJournalFields();

      expect(grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`).length).toBe(1);
      grandparent.remove();
    });

    it('skips textareas that do not match journal selectors / are excluded', () => {
      const grandparent = document.createElement('div');
      const wrapper = document.createElement('div');
      const ta = document.createElement('textarea');
      ta.id = 'incident.description';
      wrapper.appendChild(ta);
      grandparent.appendChild(wrapper);
      document.body.appendChild(grandparent);

      api.enhanceJournalFields();

      expect(grandparent.querySelector(`.${TOOLBAR_CLASS}`)).toBeNull();
      expect(ta.dataset.mdSnEnhanced).toBeUndefined();
      grandparent.remove();
    });

    it('skips already-enhanced pre-marked textareas', () => {
      const { grandparent, textarea: ta } = appendJournalTextarea();
      ta.dataset.mdSnEnhanced = 'true';
      api.enhanceJournalFields();

      expect(grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`).length).toBe(0);
      grandparent.remove();
    });

    it('enhances semantic contenteditable fields but skips generic contenteditable', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes'
      });
      const genericHost = document.createElement('div');
      const generic = document.createElement('div');
      generic.setAttribute('contenteditable', 'true');
      generic.setAttribute('role', 'textbox');
      generic.setAttribute('aria-label', 'Search');
      genericHost.appendChild(generic);
      document.body.appendChild(genericHost);

      api.enhanceJournalFields();

      expect(editor.dataset.mdSnEnhanced).toBe('true');
      expect(api.getEnhancedEntry(editor)).not.toBeNull();
      expect(generic.dataset.mdSnEnhanced).toBeUndefined();
      expect(api.getEnhancedEntry(generic)).toBeNull();

      wrapper.remove();
      genericHost.remove();
    });

    it('prunes detached entries and unmarks / stops watchers', async () => {
      const { grandparent, textarea: ta } = appendJournalTextarea();
      api.enhanceJournalFields();
      const entry = api.getEnhancedEntry(ta);
      expect(entry).not.toBeNull();
      const stopSpy = vi.fn();
      const originalStop = entry.postWatcher.stop.bind(entry.postWatcher);
      entry.postWatcher.stop = () => { stopSpy(); originalStop(); };

      grandparent.remove();
      api.enhanceJournalFields();
      expect(api.getEnhancedEntry(ta)).toBeNull();
      expect(stopSpy).toHaveBeenCalled();
      expect(ta.dataset.mdSnEnhanced).toBeUndefined();
    });
  });

  describe('observeDOM', () => {
    it('enhances dynamically added journal fields after a mutation', async () => {
      const { grandparent } = appendJournalTextarea();
      api.observeDOM();

      const trigger = document.createElement('div');
      document.body.appendChild(trigger);

      await waitFor(() => grandparent.querySelector(`.${TOOLBAR_CLASS}`));
      expect(grandparent.querySelector(`.${TOOLBAR_CLASS}`)).not.toBeNull();

      grandparent.remove();
      trigger.remove();
    });

    it('debounces multiple mutations into a single enhancement pass', async () => {
      const { grandparent, textarea: ta } = appendJournalTextarea();
      api.observeDOM();

      for (let i = 0; i < 5; i++) {
        const div = document.createElement('div');
        document.body.appendChild(div);
      }

      await waitFor(() => ta.dataset.mdSnEnhanced === 'true');
      // Allow any late second pass to settle
      await tick(350);
      expect(ta.dataset.mdSnEnhanced).toBe('true');
      expect(grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`).length).toBe(1);
      grandparent.remove();
    });

    it('recovers and re-injects toolbar when ServiceNow rerenders and removes it', async () => {
      const grandparent = textarea.parentElement.parentElement;
      const toolbar = grandparent.querySelector(`.${TOOLBAR_CLASS}`);
      expect(toolbar).not.toBeNull();

      toolbar.parentNode.removeChild(toolbar);
      expect(toolbar.isConnected).toBe(false);

      // Trigger observer scan (removal itself already notifies).
      await waitFor(() => toolbar.isConnected === true);
      expect(grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`).length).toBe(1);
      expect(api.getEnhancedEntry(textarea).toolbar).toBe(toolbar);
    });

    it('recovers shadow-root isolated toolbar if its host wrapper is removed', async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const container = document.createElement('div');
      container.setAttribute('data-type', 'journal_input');
      const ta = document.createElement('textarea');
      ta.id = 'incident.work_notes';
      ta.value = 'x';
      container.appendChild(ta);
      shadow.appendChild(container);

      api.enhanceJournalFields();
      const entry = api.getEnhancedEntry(ta);
      expect(entry).not.toBeNull();
      const firstHost = shadow.querySelector('.md-sn-toolbar-host');
      expect(firstHost).not.toBeNull();

      firstHost.parentNode.removeChild(firstHost);
      await waitFor(() => shadow.querySelector('.md-sn-toolbar-host'));
      expect(api.getEnhancedEntry(ta).toolbar.isConnected).toBe(true);
      host.remove();
    });
  });

  describe('init side effects', () => {
    it('calls chrome.storage.local.get during load (alerts + snippets) and enhances default fixture', () => {
      expect(chrome.storage.local.get).toHaveBeenCalled();
      expect(textarea.dataset.mdSnEnhanced).toBe('true');
    });

    it('wires chrome.runtime.onMessage listeners during load (repo + content)', () => {
      expect(chrome.runtime.onMessage.addListener.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });
});
