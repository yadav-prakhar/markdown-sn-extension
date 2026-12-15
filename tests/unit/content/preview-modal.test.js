import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupContent } from './_setup.js';
import { getChromeStorageData } from '../../mocks/chrome-api.js';

function tick(ms = 5) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(check, timeout = 2000) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await tick();
  }
  if (lastError) throw lastError;
  throw new Error('waitFor timed out');
}

function getHost() {
  return document.querySelector('.md-sn-modal-host');
}

function getShadow() {
  const host = getHost();
  return host ? host.shadowRoot : null;
}

function q(selector) {
  const shadow = getShadow();
  return shadow ? shadow.querySelector(selector) : null;
}

function keydown(target, init) {
  const event = new window.KeyboardEvent('keydown', {
    bubbles: true,
    composed: true,
    cancelable: true,
    ...init
  });
  target.dispatchEvent(event);
  return event;
}

describe('Content Script - Preview/Editor Modal integration', () => {
  let api, textarea, repo;

  function makePersistedTextarea(options = {}) {
    const form = document.createElement('form');
    form.id = (options.table || 'incident') + '.do';
    const hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = 'sys_id';
    hidden.value = options.sysId || 'abc123';
    form.appendChild(hidden);
    const grandparent = document.createElement('div');
    const parent = document.createElement('div');
    const ta = document.createElement('textarea');
    ta.id = 'activity-stream-textarea';
    ta.setAttribute('data-stream-text-input', 'work_notes');
    ta.value = options.value || '';
    parent.appendChild(ta);
    grandparent.appendChild(parent);
    form.appendChild(grandparent);
    document.body.appendChild(form);
    api.enhanceJournalFields();
    const entry = api.getEnhancedEntry(ta);
    return { form, grandparent, parent, textarea: ta, toolbar: entry && entry.toolbar, entry };
  }

  function identityKey(ta) {
    const adapter = api.getAdapter(ta);
    const identity = MdSnJournalContext.resolveIdentity(adapter);
    return MdSnDraftProtocol.makeKey(identity);
  }

  async function cleanupModal() {
    try {
      if (globalThis.MdSnModal && MdSnModal.isOpen()) {
        await MdSnModal.close();
      }
    } catch (_) { /* ignore */ }
    document.querySelectorAll(
      '.md-sn-modal-host, .md-sn-alert-host, .md-sn-snippets-host, .md-sn-cheatsheet-host, .md-sn-notification'
    ).forEach(el => el.remove());
    if (typeof window !== 'undefined') delete window.__mdSnModalOpen;
  }

  beforeEach(async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      writable: true,
      configurable: true
    });
    ({ api, textarea, repo } = await setupContent());
    textarea.value = '# Hello';
  });

  afterEach(async () => {
    await cleanupModal();
  });

  // ==================== Modal lifecycle ====================

  describe('modal lifecycle', () => {
    it('appends a .md-sn-modal-host element to document.body', async () => {
      const handle = api.openPreviewModal(textarea, null);
      expect(handle).toBeTruthy();
      const host = getHost();
      expect(host).not.toBeNull();
      expect(document.body.contains(host)).toBe(true);
      expect(window.__mdSnModalOpen).toBeTruthy();
      await handle;
    });

    it('is a no-op when a modal is already open (no second host appended)', async () => {
      const first = api.openPreviewModal(textarea, null);
      const second = api.openPreviewModal(textarea, null);
      expect(second).toBeNull();
      expect(document.querySelectorAll('.md-sn-modal-host').length).toBe(1);
      await first;
    });

    it('opens from the toolbar preview button', async () => {
      const toolbar = api.getEnhancedEntry(textarea).toolbar;
      toolbar.querySelector('.md-sn-preview-btn').click();
      expect(getHost()).not.toBeNull();
    });

    it('reports error for unavailable field/adapter', () => {
      api.openPreviewModal(null, null);
      expect(getHost()).toBeNull();
      expect(document.querySelector('.md-sn-notification-error').textContent).toContain('unavailable');
    });
  });

  // ==================== Shadow DOM structure ====================

  describe('shadow DOM structure', () => {
    it('creates a shadow root with overlay, toolbar, panels and footer buttons', async () => {
      const handle = api.openPreviewModal(textarea, null);
      const host = getHost();
      expect(host.shadowRoot).not.toBeNull();
      const shadow = host.shadowRoot;
      expect(shadow.querySelector('.overlay')).not.toBeNull();
      expect(shadow.querySelector('.container')).not.toBeNull();
      expect(shadow.querySelector('.editor-toolbar')).not.toBeNull();
      expect(shadow.querySelector('.preview-content')).not.toBeNull();
      expect(shadow.querySelector('.output-content')).not.toBeNull();
      expect(shadow.querySelector('.btn-apply')).not.toBeNull();
      expect(shadow.querySelector('.btn-cancel')).not.toBeNull();
      expect(shadow.querySelector('.close-btn')).not.toBeNull();
      await handle;
    });

    it('renders initial field value in the editor and converted preview', async () => {
      textarea.value = '# Hello World';
      const handle = await api.openPreviewModal(textarea, null);
      expect(handle.editor.getValue()).toBe('# Hello World');
      await waitFor(() => {
        const preview = q('.preview-content');
        return preview && preview.innerHTML !== '' && !preview.innerHTML.includes('# Hello World');
      });
      expect(q('.preview-content').innerHTML).toContain('Hello World');
    });

    it('keeps a ServiceNow Output view tab with converted output', async () => {
      textarea.value = '**bold** text';
      const handle = await api.openPreviewModal(textarea, null);
      const outputTab = q('.view-tab[data-view="output"]');
      expect(outputTab).not.toBeNull();
      outputTab.click();
      await waitFor(() => !q('.output-content').hidden);
      expect(q('.output-content').textContent).toContain('<strong>bold</strong>');
      expect(handle.getState().activeView).toBe('output');
    });
  });

  // ==================== Close paths ====================

  describe('closing the modal', () => {
    it('clicking the close button removes the modal host and clears the guard', async () => {
      const handle = await api.openPreviewModal(textarea, null);
      expect(getHost()).not.toBeNull();
      q('.close-btn').click();
      await waitFor(() => !getHost());
      expect(window.__mdSnModalOpen).toBeFalsy();
      expect(handle.getState().closed).toBe(true);
    });

    it('clicking the cancel/Close button removes the modal host', async () => {
      await api.openPreviewModal(textarea, null);
      q('.btn-cancel').click();
      await waitFor(() => !getHost());
    });

    it('Escape key closes the modal', async () => {
      await api.openPreviewModal(textarea, null);
      expect(getHost()).not.toBeNull();
      keydown(document, { key: 'Escape' });
      await waitFor(() => !getHost());
      expect(window.__mdSnModalOpen).toBeFalsy();
    });

    it('clicking the overlay closes the modal', async () => {
      await api.openPreviewModal(textarea, null);
      const overlay = q('.overlay');
      overlay.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await waitFor(() => !getHost());
    });

    it('closing keeps the saved draft and refreshes badge', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '# Keep Draft' });
      const key = identityKey(ta);
      const handle = await api.openPreviewModal(ta, toolbar);
      handle.editor.setValue('# Edited Draft');
      const record = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.content === '# Edited Draft' ? got.record : null;
      });
      expect(record.state).toBe('draft');

      q('.close-btn').click();
      await waitFor(() => !getHost());
      const after = await repo.get(key);
      expect(after.record.state).toBe('draft');
      expect(after.record.content).toBe('# Edited Draft');
      await waitFor(() => {
        const badge = toolbar.querySelector('.md-sn-draft-badge');
        return badge.style.display !== 'none' && badge.textContent === 'Draft';
      });
      if (form.parentNode) form.parentNode.removeChild(form);
    });
  });

  // ==================== Save snippet flow ====================

  describe('save as snippet flow', () => {
    it('Save MD Snippet shows the name prompt, validates, and saves via storage', async () => {
      await api.openPreviewModal(textarea, null);
      const saveMdBtn = q('.btn-save-snippet[data-snippet-kind="markdown"]');
      expect(saveMdBtn).not.toBeNull();
      saveMdBtn.click();
      const namePrompt = q('.snippet-name-prompt');
      expect(namePrompt.style.display).toBe('flex');

      const nameInput = q('.snippet-name-prompt input');
      nameInput.value = '';
      q('.snippet-name-prompt .confirm-btn').click();
      expect(nameInput.classList.contains('error')).toBe(true);

      nameInput.value = 'My Snippet';
      q('.snippet-name-prompt .confirm-btn').click();
      await waitFor(() => {
        const snippets = getChromeStorageData().get('snippets');
        return Array.isArray(snippets) && snippets.some(s => s.name === 'My Snippet');
      });
      const snippets = getChromeStorageData().get('snippets');
      expect(snippets[snippets.length - 1].content).toBe('# Hello');
      expect(namePrompt.style.display).toBe('none');
    });

    it('dismiss button hides the name-prompt panel', async () => {
      await api.openPreviewModal(textarea, null);
      q('.btn-save-snippet[data-snippet-kind="markdown"]').click();
      const namePrompt = q('.snippet-name-prompt');
      expect(namePrompt.style.display).toBe('flex');
      q('.snippet-name-prompt .dismiss-btn').click();
      expect(namePrompt.style.display).toBe('none');
    });

    it('Save Converted Snippet saves converted output and handles snapshot without storage', async () => {
      await api.openPreviewModal(textarea, null);
      q('.btn-save-snippet[data-snippet-kind="converted"]').click();
      const nameInput = q('.snippet-name-prompt input');
      nameInput.value = 'Converted Snippet';
      q('.snippet-name-prompt .confirm-btn').click();
      await waitFor(() => {
        const snippets = getChromeStorageData().get('snippets');
        return Array.isArray(snippets) && snippets.some(s => s.name === 'Converted Snippet');
      });
      const snippets = getChromeStorageData().get('snippets');
      expect(snippets[snippets.length - 1].content).toContain('<h1>');
    });
  });

  // ==================== Apply button / wiring ====================

  describe('apply button', () => {
    it('writes converted output to field, shows Restore, persists applied draft and refreshes badge', async () => {
      const { form, textarea: ta, toolbar, entry } = makePersistedTextarea({ value: '# Initial Field' });
      const key = identityKey(ta);
      const handle = await api.openPreviewModal(ta, toolbar);
      // Make an edit so the modal autosaves a draft record (which Apply marks applied)
      handle.editor.setValue('# Apply Test');

      const applyBtn = q('.btn-apply');
      expect(applyBtn).not.toBeNull();
      applyBtn.click();

      await waitFor(() => !getHost());
      expect(ta.value).not.toBe('# Apply Test');
      expect(ta.value.length).toBeGreaterThan(0);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');

      const record = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'applied' ? got.record : null;
      });
      expect(record.content).toBe('# Apply Test');
      expect(record.lastApplied.outputHash).toBe(await repo.fingerprint(ta.value));
      expect(entry.lastAppliedRecord).not.toBeNull();
      expect(handle.getState().closed).toBe(true);

      await waitFor(() => {
        const badge = toolbar.querySelector('.md-sn-draft-badge');
        return badge.style.display !== 'none' && badge.textContent === 'Draft';
      });
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('applies to page-fallback fields without persisting a draft', async () => {
      const toolbar = api.getEnhancedEntry(textarea).toolbar;
      const handle = await api.openPreviewModal(textarea, toolbar);
      q('.btn-apply').click();
      await waitFor(() => !getHost());
      expect(textarea.value).not.toBe('# Hello');
      expect(textarea.value.length).toBeGreaterThan(0);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');
      expect(handle.getState().closed).toBe(true);
      expect(toolbar.querySelector('.md-sn-draft-badge').style.display).toBe('none');
    });

    it('keeps the modal open and shows an error banner when field write fails', async () => {
      const { form, textarea: ta, toolbar, entry } = makePersistedTextarea({ value: '# Fail Apply' });
      const originalWrite = entry.adapter.write;
      entry.adapter.write = () => ({ ok: false, error: 'boom write' });
      try {
        await api.openPreviewModal(ta, toolbar);
        q('.btn-apply').click();
        await waitFor(() => !q('.apply-error-banner').hidden);
        expect(q('.apply-error-banner').textContent).toContain('boom write');
        expect(getHost()).not.toBeNull();
        expect(ta.value).toBe('# Fail Apply');
        expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      } finally {
        entry.adapter.write = originalWrite;
        if (form.parentNode) form.parentNode.removeChild(form);
      }
    });

    it('discard from restored draft banner tombstones record and hides badge', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '# Saved Draft' });
      const key = identityKey(ta);
      const adapter = api.getAdapter(ta);
      const identity = MdSnJournalContext.resolveIdentity(adapter);
      const seed = MdSnDraftProtocol.createRecord(identity, { content: '# Saved Draft', writerId: 'seed' });
      await repo.save(key, seed);

      await api.openPreviewModal(ta, toolbar);
      await waitFor(() => !q('.draft-restore-banner').hidden);
      q('.btn-discard-draft').click();
      q('.btn-confirm-discard').click();
      await waitFor(() => !getHost());

      const after = await repo.get(key);
      expect(after.record.state).toBe('discarded');
      await waitFor(() => toolbar.querySelector('.md-sn-draft-badge').style.display === 'none');
      expect(ta.value).toBe('# Saved Draft');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('toolbar preview button applies field through modal end-to-end', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '**Toolbar** apply' });
      toolbar.querySelector('.md-sn-preview-btn').click();
      await waitFor(() => getHost());
      q('.btn-apply').click();
      await waitFor(() => !getHost());
      expect(ta.value).toContain('<strong>Toolbar</strong>');
      if (form.parentNode) form.parentNode.removeChild(form);
    });
  });
});
