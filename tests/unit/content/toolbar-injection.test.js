import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setupContent } from './_setup.js';
import {
  buildClassicActivityForm,
  buildContentEditableJournal
} from '../../fixtures/journal-fixtures.js';

const BUTTON_CLASS = 'md-sn-convert-btn';
const TOOLBAR_CLASS = 'md-sn-toolbar';

function makeFormFixture(id = 'incident.do', field = 'work_notes', sysId = 'abc123') {
  const form = document.createElement('form');
  form.id = id;
  if (sysId) {
    const hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = 'sys_id';
    hidden.value = sysId;
    form.appendChild(hidden);
  }
  const grandparent = document.createElement('div');
  const parent = document.createElement('div');
  const textarea = document.createElement('textarea');
  textarea.id = field === 'comments' ? 'incident.comments' : 'activity-stream-textarea';
  textarea.setAttribute('data-stream-text-input', field);
  parent.appendChild(textarea);
  grandparent.appendChild(parent);
  form.appendChild(grandparent);
  document.body.appendChild(form);
  return { form, grandparent, parent, textarea };
}

describe('Content Script - Toolbar Injection (real content.js)', () => {
  let api, textarea, repo;

  async function cleanupAsync() {
    if (globalThis.MdSnModal && MdSnModal.isOpen()) {
      try { await MdSnModal.close(); } catch (_) { /* ignore */ }
    }
    document.querySelectorAll(
      '.md-sn-modal-host, .md-sn-alert-host, .md-sn-snippets-host, .md-sn-cheatsheet-host, .md-sn-notification'
    ).forEach(el => el.remove());
    if (typeof window !== 'undefined') delete window.__mdSnModalOpen;
  }

  beforeEach(async () => {
    ({ api, textarea, repo } = await setupContent());
  });

  afterEach(async () => {
    await cleanupAsync();
  });

  describe('button factories', () => {
    it('createConvertButton has class, icon, type, title and uses runtime.getURL', () => {
      chrome.runtime.getURL.mockClear();
      const btn = api.createConvertButton();
      expect(btn.className).toBe(BUTTON_CLASS);
      const img = btn.querySelector('img');
      expect(img).not.toBeNull();
      expect(img.alt).toBe('Convert Markdown');
      expect(btn.type).toBe('button');
      expect(btn.title).toBe('Convert Markdown to ServiceNow format');
      expect(chrome.runtime.getURL).toHaveBeenCalledWith('icons/Icon.svg');
    });

    it('creates preview, alert, restore, snippets, cheatsheet and draft badge buttons', () => {
      const expected = [
        [api.createPreviewButton, 'md-sn-preview-btn', '👁'],
        [api.createAlertPickerButton, 'md-sn-alert-picker-btn', '🔖'],
        [api.createRestoreButton, 'md-sn-restore-btn', '↩️'],
        [api.createSnippetsButton, 'md-sn-snippets-btn', '📋'],
        [api.createCheatsheetButton, 'md-sn-cheatsheet-btn', '?'],
        [api.createDraftBadgeButton, 'md-sn-draft-badge', 'Draft']
      ];
      expected.forEach(([factory, cls, text]) => {
        const btn = factory();
        expect(btn.className).toBe(cls);
        expect(btn.textContent).toBe(text);
        expect(btn.type).toBe('button');
      });
      const badge = api.createDraftBadgeButton();
      expect(badge.style.display).toBe('none');
    });
  });

  describe('createToolbar', () => {
    it('creates div toolbar with all buttons, restore and badge hidden initially', () => {
      const toolbar = api.createToolbar(textarea);
      expect(toolbar.tagName).toBe('DIV');
      expect(toolbar.className).toBe(TOOLBAR_CLASS);
      expect(toolbar.querySelector(`.${BUTTON_CLASS}`)).not.toBeNull();
      expect(toolbar.querySelector('.md-sn-preview-btn')).not.toBeNull();
      expect(toolbar.querySelector('.md-sn-alert-picker-btn')).not.toBeNull();
      expect(toolbar.querySelector('.md-sn-snippets-btn')).not.toBeNull();
      expect(toolbar.querySelector('.md-sn-cheatsheet-btn')).not.toBeNull();
      const restore = toolbar.querySelector('.md-sn-restore-btn');
      expect(restore).not.toBeNull();
      expect(restore.style.display).toBe('none');
      const badge = toolbar.querySelector('.md-sn-draft-badge');
      expect(badge).not.toBeNull();
      expect(badge.style.display).toBe('none');
      expect(toolbar.getAttribute('data-md-sn')).toBe('toolbar');
    });

    it('wires convert and restore buttons to the target field', () => {
      const original = '# Heading';
      textarea.value = original;
      const toolbar = api.createToolbar(textarea);
      document.body.appendChild(toolbar);

      toolbar.querySelector(`.${BUTTON_CLASS}`).click();
      expect(textarea.value).not.toBe(original);
      expect(textarea.value.length).toBeGreaterThan(0);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');

      toolbar.querySelector('.md-sn-restore-btn').click();
      expect(textarea.value).toBe(original);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      toolbar.remove();
    });

    it('wires preview, alert, snippets and cheatsheet buttons', () => {
      textarea.value = 'note';
      const toolbar = api.createToolbar(textarea);
      document.body.appendChild(toolbar);

      toolbar.querySelector('.md-sn-alert-picker-btn').click();
      expect(document.querySelector('.md-sn-alert-host')).not.toBeNull();
      document.querySelector('.md-sn-alert-host').remove();

      toolbar.querySelector('.md-sn-snippets-btn').click();
      expect(document.querySelector('.md-sn-snippets-host')).not.toBeNull();
      document.querySelector('.md-sn-snippets-host').remove();

      toolbar.querySelector('.md-sn-cheatsheet-btn').click();
      expect(document.querySelector('.md-sn-cheatsheet-host')).not.toBeNull();
      document.querySelector('.md-sn-cheatsheet-host').remove();

      toolbar.querySelector('.md-sn-preview-btn').click();
      expect(document.querySelector('.md-sn-modal-host')).not.toBeNull();
      toolbar.remove();
    });
  });

  describe('showNotification', () => {
    it('creates notification element with success class by default', () => {
      api.showNotification('Test message');
      const notification = document.querySelector('.md-sn-notification');
      expect(notification).not.toBeNull();
      expect(notification.textContent).toBe('Test message');
      expect(notification.classList.contains('md-sn-notification-success')).toBe(true);
      expect(notification.parentNode).toBe(document.body);
    });

    it('applies error class and replaces existing notification', () => {
      api.showNotification('First');
      api.showNotification('Error', 'error');
      const notifications = document.querySelectorAll('.md-sn-notification');
      expect(notifications.length).toBe(1);
      expect(notifications[0].textContent).toBe('Error');
      expect(notifications[0].classList.contains('md-sn-notification-error')).toBe(true);
    });
  });

  describe('addToolbarToField / enhanceJournalFields', () => {
    it('adds toolbar after textarea parent wrapper and marks enhanced', () => {
      const { form, grandparent, parent, textarea: ta } = makeFormFixture();
      api.enhanceJournalFields();

      const toolbar = grandparent.querySelector(`.${TOOLBAR_CLASS}`);
      expect(toolbar).not.toBeNull();
      expect(toolbar.previousElementSibling).toBe(parent);
      expect(ta.dataset.mdSnEnhanced).toBe('true');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('addToolbarToField enhances a single field and is idempotent', () => {
      const { form, grandparent, textarea: ta } = makeFormFixture();
      const entry = api.addToolbarToField(ta);
      expect(entry).not.toBeNull();
      expect(ta.dataset.mdSnEnhanced).toBe('true');
      expect(grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`).length).toBe(1);

      api.addToolbarToField(ta);
      api.addToolbarToField(ta);
      expect(grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`).length).toBe(1);
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('does not enhance pre-marked or non-journal elements', () => {
      const { form, grandparent, textarea: ta } = makeFormFixture();
      ta.dataset.mdSnEnhanced = 'true';
      api.addToolbarToField(ta);
      expect(grandparent.querySelector(`.${TOOLBAR_CLASS}`)).toBeNull();

      expect(api.addToolbarToField(document.createElement('div'))).toBeNull();
      expect(api.addToolbarToField(null)).toBeNull();
      expect(api.addToolbarToField(undefined)).toBeNull();

      // Non-journal textarea is ignored by discovery-based enhancement
      const plain = document.createElement('textarea');
      document.body.appendChild(plain);
      api.enhanceJournalFields();
      expect(plain.dataset.mdSnEnhanced).toBeUndefined();
      expect(api.getEnhancedEntry(plain)).toBeNull();
      if (form.parentNode) form.parentNode.removeChild(form);
      plain.remove();
    });

    it('does not enhance hidden or description fields', () => {
      const { form, grandparent, parent, textarea: ta } = makeFormFixture();
      ta.hidden = true;
      api.enhanceJournalFields();
      expect(grandparent.querySelector(`.${TOOLBAR_CLASS}`)).toBeNull();
      expect(ta.dataset.mdSnEnhanced).toBeUndefined();
      ta.hidden = false;

      const desc = document.createElement('textarea');
      desc.id = 'incident.description';
      parent.appendChild(desc);
      api.enhanceJournalFields();
      expect(desc.dataset.mdSnEnhanced).toBeUndefined();

      // default fixture journal field is enhanced
      expect(textarea.dataset.mdSnEnhanced).toBe('true');
      expect(textarea.parentElement.parentElement.querySelector(`.${TOOLBAR_CLASS}`)).not.toBeNull();
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('injects toolbar for semantic contenteditable field outside the editable region', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes',
        text: '**note**'
      });
      api.enhanceJournalFields();
      const entry = api.getEnhancedEntry(editor);
      expect(entry).not.toBeNull();
      const toolbar = entry.toolbar;
      expect(editor.dataset.mdSnEnhanced).toBe('true');
      expect(editor.contains(toolbar)).toBe(false);
      expect(toolbar.isConnected).toBe(true);
      expect(toolbar.className).toBe(TOOLBAR_CLASS);
      wrapper.remove();
    });

    it('injects isolated toolbar inside open shadow root field and conversion works', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const container = document.createElement('div');
      container.setAttribute('data-type', 'journal_input');
      const ta = document.createElement('textarea');
      ta.id = 'incident.work_notes';
      ta.value = '# Shadow Heading';
      container.appendChild(ta);
      shadow.appendChild(container);

      api.enhanceJournalFields();
      expect(ta.dataset.mdSnEnhanced).toBe('true');

      const toolbarHost = shadow.querySelector('.md-sn-toolbar-host');
      expect(toolbarHost).not.toBeNull();
      expect(toolbarHost.shadowRoot).not.toBeNull();
      const style = toolbarHost.shadowRoot.querySelector('style');
      expect(style.textContent).toContain('.md-sn-toolbar');
      const toolbar = toolbarHost.shadowRoot.querySelector(`.${TOOLBAR_CLASS}`);
      expect(toolbar).not.toBeNull();

      toolbar.querySelector(`.${BUTTON_CLASS}`).click();
      expect(ta.value).not.toBe('# Shadow Heading');
      expect(ta.value.length).toBeGreaterThan(0);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');
      host.remove();
    });

    it('allows a contenteditable field to be converted, restored and picker-inserted', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes',
        text: '**editable** note'
      });
      api.enhanceJournalFields();
      const originalMarkdown = editor.textContent;
      const entry = api.getEnhancedEntry(editor);
      const toolbar = entry.toolbar;

      const result = api.convertTextarea(editor, toolbar);
      expect(result.ok).toBe(true);
      expect(editor.textContent).not.toBe(originalMarkdown);

      const restoreBtn = toolbar.querySelector('.md-sn-restore-btn');
      expect(restoreBtn.style.display).toBe('inline-flex');

      api.restoreMarkdown(editor, toolbar);
      expect(editor.textContent).toBe(originalMarkdown);

      api.insertAlertIntoTextarea(editor, 'NOTE', { start: 0, end: 0 });
      expect(editor.textContent).toContain('> [!NOTE]');
      wrapper.remove();
    });

    it('shows toast when converting empty fields or missing adapter/library', () => {
      const { form, textarea: ta } = makeFormFixture();
      api.enhanceJournalFields();
      ta.value = '   ';
      api.convertTextarea(ta, null);
      expect(document.querySelector('.md-sn-notification-error')).not.toBeNull();

      const empty = document.createElement('textarea');
      empty.id = 'incident.comments';
      document.body.appendChild(empty);
      api.convertTextarea(empty, null);
      expect(document.querySelector('.md-sn-notification-error')).not.toBeNull();

      api.convertTextarea(null, null);
      expect(document.querySelector('.md-sn-notification-error').textContent).toContain('unavailable');

      const savedLib = globalThis.markdownServicenow;
      delete globalThis.markdownServicenow;
      try {
        ta.value = '**x**';
        const res = api.convertTextarea(ta, null);
        expect(res.ok).toBe(false);
        expect(document.querySelector('.md-sn-notification-error').textContent).toContain('Library not loaded');
      } finally {
        globalThis.markdownServicenow = savedLib;
      }
      if (form.parentNode) form.parentNode.removeChild(form);
      empty.remove();
    });
  });

  describe('Toolbar Integration', () => {
    it('creates complete toolbar on default fixture without duplicates', () => {
      api.enhanceJournalFields();
      api.enhanceJournalFields();
      const grandparent = textarea.parentElement.parentElement;
      const toolbars = grandparent.querySelectorAll(`.${TOOLBAR_CLASS}`);
      expect(toolbars.length).toBe(1);
      const button = toolbars[0].querySelector(`.${BUTTON_CLASS}`);
      expect(button).not.toBeNull();
      expect(button.querySelector('img')).not.toBeNull();
      expect(button.type).toBe('button');
    });

    it('default textarea is enhanced on setup with working convert button', () => {
      const grandparent = textarea.parentElement.parentElement;
      const toolbar = grandparent.querySelector(`.${TOOLBAR_CLASS}`);
      expect(toolbar).not.toBeNull();
      expect(textarea.dataset.mdSnEnhanced).toBe('true');
      textarea.value = '# Init Convert';
      toolbar.querySelector(`.${BUTTON_CLASS}`).click();
      expect(textarea.value).not.toBe('# Init Convert');
    });
  });
});
