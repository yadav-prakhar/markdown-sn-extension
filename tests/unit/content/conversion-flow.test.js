import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupContent } from './_setup.js';
import { getChromeStorageData } from '../../mocks/chrome-api.js';
import { buildContentEditableJournal } from '../../fixtures/journal-fixtures.js';

function tick(ms = 5) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(check, timeout = 1500) {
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

async function flushMicrotasks(n = 20) {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
}

describe('Content Script - Conversion Flow', () => {
  let api, textarea, repo;

  function makePersistedTextarea(options = {}) {
    const form = document.createElement('form');
    form.id = (options.table || 'incident') + '.do';
    if (options.sysId !== null) {
      const hidden = document.createElement('input');
      hidden.type = 'hidden';
      hidden.name = 'sys_id';
      hidden.value = options.sysId || 'abc123';
      form.appendChild(hidden);
    }
    const grandparent = document.createElement('div');
    const parent = document.createElement('div');
    const ta = document.createElement('textarea');
    ta.id = options.id || 'activity-stream-textarea';
    ta.setAttribute('data-stream-text-input', options.field || 'work_notes');
    if (options.value != null) ta.value = options.value;
    parent.appendChild(ta);
    grandparent.appendChild(parent);
    form.appendChild(grandparent);
    document.body.appendChild(form);
    api.enhanceJournalFields();
    const entry = api.getEnhancedEntry(ta);
    return { form, grandparent, parent, textarea: ta, toolbar: entry && entry.toolbar, entry };
  }

  function identityFor(ta) {
    const adapter = api.getAdapter(ta);
    const identity = MdSnJournalContext.resolveIdentity(adapter);
    const key = MdSnDraftProtocol.makeKey(identity);
    return { adapter, identity, key };
  }

  beforeEach(async () => {
    ({ api, textarea, repo } = await setupContent());
  });

  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll(
      '.md-sn-modal-host, .md-sn-alert-host, .md-sn-snippets-host, .md-sn-cheatsheet-host, .md-sn-notification'
    ).forEach(el => el.remove());
    if (typeof window !== 'undefined') delete window.__mdSnModalOpen;
  });

  // ==================== sanitizeHtml ====================

  describe('sanitizeHtml', () => {
    it('delegates to MdSnSanitizer', () => {
      const input = '<strong>bold</strong> <em>italic</em> <p>paragraph</p>';
      expect(api.sanitizeHtml(input)).toBe(MdSnSanitizer.sanitizeHtml(input));
    });

    it('strips onclick/onerror attributes', () => {
      const onclick = api.sanitizeHtml('<button onclick="alert(1)">click</button>');
      expect(onclick).not.toContain('onclick');
      expect(onclick).not.toContain('<button');
      const onerror = api.sanitizeHtml("<img src='x' onerror='alert(1)'>");
      expect(onerror).not.toContain('onerror');
      expect(onerror).not.toContain('javascript:');
    });

    it('removes javascript: href/src values', () => {
      const href = api.sanitizeHtml('<a href="javascript:void(0)">link</a>');
      expect(href).not.toContain('javascript:');
      expect(href).toContain('link');
      const src = api.sanitizeHtml('<img src="javascript:alert(1)">');
      expect(src).not.toContain('javascript:');
    });

    it('preserves benign HTML tags', () => {
      const result = api.sanitizeHtml('<strong>bold</strong> <em>italic</em> <p>paragraph</p>');
      expect(result).toContain('<strong>bold</strong>');
      expect(result).toContain('<em>italic</em>');
      expect(result).toContain('<p>paragraph</p>');
    });

    it('falls back to regex stripping when MdSnSanitizer is unavailable', () => {
      const saved = globalThis.MdSnSanitizer;
      delete globalThis.MdSnSanitizer;
      try {
        const result = api.sanitizeHtml('<a href="javascript:x" onclick="y">ok</a>');
        expect(result).not.toContain('onclick');
        expect(result).not.toContain('javascript:');
        expect(result).toContain('ok');
        expect(api.sanitizeHtml('<div></div>')).toContain('<div>');
      } finally {
        globalThis.MdSnSanitizer = saved;
      }
    });
  });

  // ==================== debounce ====================

  describe('debounce', () => {
    it('delays function execution until after the delay', () => {
      vi.useFakeTimers();
      const fn = vi.fn();
      const debounced = api.debounce(fn, 300);

      debounced();
      expect(fn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(300);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('cancels previous call when invoked again quickly', () => {
      vi.useFakeTimers();
      const fn = vi.fn();
      const debounced = api.debounce(fn, 300);

      debounced();
      vi.advanceTimersByTime(100);
      debounced();
      vi.advanceTimersByTime(300);

      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('passes arguments through to the wrapped function', () => {
      vi.useFakeTimers();
      const fn = vi.fn();
      const debounced = api.debounce(fn, 100);

      debounced('hello', 42);
      vi.advanceTimersByTime(100);

      expect(fn).toHaveBeenCalledWith('hello', 42);
    });
  });

  // ==================== writeJournalValue ====================

  describe('writeJournalValue', () => {
    it('writes through the adapter, verifies read-back and stores originalMarkdown', () => {
      textarea.value = '# Hello';
      const res = api.writeJournalValue(textarea, '<p>Hello</p>', { originalMarkdown: '# Hello' });
      expect(res).toEqual({ ok: true, verified: true });
      expect(textarea.value).toBe('<p>Hello</p>');

      const toolbar = api.createToolbar(textarea);
      document.body.appendChild(toolbar);
      const restored = api.restoreMarkdown(textarea, toolbar);
      expect(restored).toBe(true);
      expect(textarea.value).toBe('# Hello');
      toolbar.remove();
    });

    it('accepts an adapter object and normalizes CRLF', () => {
      textarea.value = '';
      const adapter = api.getAdapter(textarea);
      const res = api.writeJournalValue(adapter, 'line1\r\nline2');
      expect(res.ok).toBe(true);
      expect(res.verified).toBe(true);
      expect(textarea.value).toBe('line1\nline2');
    });

    it('returns error for missing adapter', () => {
      const res = api.writeJournalValue(null, 'x');
      expect(res.ok).toBe(false);
      expect(res.verified).toBe(false);
      expect(res.error).toBeTruthy();
    });

    it('returns error when adapter write fails, throws, or read verification fails', () => {
      const detached = document.createElement('div');
      const failing = {
        element: detached,
        read: () => 'x',
        write: () => ({ ok: false, error: 'nope' })
      };
      expect(api.writeJournalValue(failing, 'x')).toEqual({ ok: false, verified: false, error: 'nope' });

      const throwing = {
        element: detached,
        read: () => 'x',
        write: () => { throw new Error('boom'); }
      };
      const thrown = api.writeJournalValue(throwing, 'x');
      expect(thrown.ok).toBe(false);
      expect(thrown.error).toContain('boom');

      const mismatch = {
        element: detached,
        read: () => 'other',
        write: () => ({ ok: true })
      };
      const mismatched = api.writeJournalValue(mismatch, 'expected');
      expect(mismatched.ok).toBe(false);
      expect(mismatched.verified).toBe(false);
      expect(mismatched.error).toContain('did not match');

      const readThrows = {
        element: detached,
        read: () => { throw new Error('read boom'); },
        write: () => ({ ok: true })
      };
      const readErr = api.writeJournalValue(readThrows, 'x');
      expect(readErr.ok).toBe(false);
      expect(readErr.error).toContain('read boom');
    });
  });

  // ==================== convertTextarea ====================

  describe('convertTextarea', () => {
    it('changes textarea value from markdown to HTML on success', () => {
      textarea.value = '# Hello';
      api.convertTextarea(textarea, null);
      expect(textarea.value).not.toBe('# Hello');
      expect(textarea.value.length).toBeGreaterThan(0);
    });

    it('allows restoreMarkdown to recover the original value', () => {
      const original = '# Hello World';
      textarea.value = original;
      const toolbar = api.createToolbar(textarea);

      api.convertTextarea(textarea, toolbar);
      expect(textarea.value).not.toBe(original);

      api.restoreMarkdown(textarea, toolbar);
      expect(textarea.value).toBe(original);
    });

    it('dispatches input, change, keyup and onchange once after conversion', () => {
      textarea.value = '# Hello';
      const inputSpy = vi.fn();
      const changeSpy = vi.fn();
      const keyupSpy = vi.fn();
      const onchangeSpy = vi.fn();
      textarea.addEventListener('input', inputSpy);
      textarea.addEventListener('change', changeSpy);
      textarea.addEventListener('keyup', keyupSpy);
      textarea.onchange = onchangeSpy;

      api.convertTextarea(textarea, null);

      expect(inputSpy).toHaveBeenCalled();
      expect(changeSpy).toHaveBeenCalled();
      expect(keyupSpy).toHaveBeenCalled();
      expect(onchangeSpy).toHaveBeenCalledTimes(1);
      textarea.onchange = null;
    });

    it('shows error notification when textarea is empty', () => {
      textarea.value = '';
      api.convertTextarea(textarea, null);
      const notification = document.querySelector('.md-sn-notification-error');
      expect(notification).not.toBeNull();
    });

    it('shows restore button on toolbar after conversion', () => {
      textarea.value = '# Hello';
      const toolbar = api.createToolbar(textarea);
      document.body.appendChild(toolbar);

      api.convertTextarea(textarea, toolbar);

      const restoreBtn = toolbar.querySelector('.md-sn-restore-btn');
      expect(restoreBtn).not.toBeNull();
      expect(restoreBtn.style.display).not.toBe('none');
      toolbar.remove();
    });

    it('shows error notification when library is missing or conversion throws', () => {
      const savedLib = globalThis.markdownServicenow;
      delete globalThis.markdownServicenow;
      try {
        textarea.value = '# Hello';
        const res = api.convertTextarea(textarea, null);
        expect(res.ok).toBe(false);
        expect(document.querySelector('.md-sn-notification-error').textContent).toContain('Library not loaded');
      } finally {
        globalThis.markdownServicenow = savedLib;
      }

      const spy = vi.spyOn(globalThis.markdownServicenow, 'convertMarkdownToServiceNow')
        .mockImplementation(() => { throw new Error('convert exploded'); });
      try {
        textarea.value = '# Hello';
        const res = api.convertTextarea(textarea, null);
        expect(res.ok).toBe(false);
        expect(document.querySelector('.md-sn-notification-error').textContent).toContain('convert exploded');
      } finally {
        spy.mockRestore();
      }
    });

    it('shows error notification and leaves field unchanged when adapter write fails', () => {
      const { form, textarea: ta, entry } = makePersistedTextarea({ value: '# Write fail' });
      const originalWrite = entry.adapter.write;
      entry.adapter.write = () => ({ ok: false, error: 'write boom' });
      try {
        const res = api.convertTextarea(ta, entry.toolbar);
        expect(res.ok).toBe(false);
        expect(ta.value).toBe('# Write fail');
        expect(document.querySelector('.md-sn-notification-error').textContent).toContain('write boom');
      } finally {
        entry.adapter.write = originalWrite;
        if (form.parentNode) form.parentNode.removeChild(form);
      }
    });

    it('converts a contenteditable journal field and restores the original markdown', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes',
        text: '**editable** note'
      });
      api.enhanceJournalFields();
      const entry = api.getEnhancedEntry(editor);
      const original = editor.textContent;

      const res = api.convertTextarea(editor, entry.toolbar);
      expect(res.ok).toBe(true);
      expect(editor.textContent).not.toBe(original);
      expect(entry.toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');

      const restoreRes = api.restoreMarkdown(editor, entry.toolbar);
      expect(restoreRes).toBe(true);
      expect(editor.textContent).toBe(original);
      wrapper.remove();
    });
  });

  // ==================== Draft persistence on conversion/restore ====================

  describe('in-page convert/restore draft persistence', () => {
    it('persists applied draft state with original markdown and output fingerprint', async () => {
      const { form, textarea: ta, toolbar, entry } = makePersistedTextarea({ value: '# Persist Note' });
      const { key } = identityFor(ta);

      const res = api.convertTextarea(ta, toolbar);
      expect(res.ok).toBe(true);
      const converted = ta.value;

      const record = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'applied' ? got.record : null;
      });
      expect(record.content).toBe('# Persist Note');
      expect(record.lastApplied.outputHash).toBe(await repo.fingerprint(converted));
      expect(record.lastApplied.outputLength).toBe(converted.length);
      expect(record.lastApplied.editorRevision).toBe(record.revision);
      expect(entry.lastAppliedRecord).not.toBeNull();
      await waitFor(() => {
        const badge = toolbar.querySelector('.md-sn-draft-badge');
        return badge.style.display !== 'none' && badge.textContent === 'Draft';
      });
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('does not persist drafts for page-fallback (low-confidence) identities', async () => {
      // default fixture has no table/record identity
      textarea.value = '# Page Only';
      api.convertTextarea(textarea, null);
      await flushMicrotasks();
      const identity = MdSnJournalContext.resolveIdentity(api.getAdapter(textarea));
      expect(MdSnJournalContext.shouldPersist(identity)).toBe(false);
      const keys = Array.from(getChromeStorageData().keys());
      expect(keys.some(k => k.startsWith(MdSnDraftProtocol.KEY_PREFIX))).toBe(false);
    });

    it('bumps epoch when converting after a tombstone record', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '# After Tombstone' });
      const { identity, key } = identityFor(ta);
      const old = MdSnDraftProtocol.createRecord(identity, { content: '', writerId: 'seed' });
      old.lastApplied = null;
      const tombstone = MdSnDraftProtocol.markDiscarded(old, { now: Date.now() });
      // validate tombstone saved fine
      const saved = await repo.save(key, tombstone);
      expect(saved.status).toBe('ok');

      api.convertTextarea(ta, toolbar);
      const record = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'applied' ? got.record : null;
      });
      expect(record.epoch).toBeGreaterThan(tombstone.epoch);
      expect(record.content).toBe('# After Tombstone');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('updates an existing active draft record when converting again', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '# First' });
      const { identity, key } = identityFor(ta);
      const seed = MdSnDraftProtocol.createRecord(identity, { content: 'old draft', writerId: 'seed' });
      await repo.save(key, seed);

      api.convertTextarea(ta, toolbar);
      const record = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'applied' && got.record.content === '# First' ? got.record : null;
      });
      expect(record.revision).toBe(seed.revision + 1);
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('handles draft persistence failures gracefully without blocking conversion', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '# Resilient' });
      const originalSend = chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = vi.fn(async () => ({ status: 'error', error: 'storage down' }));
      try {
        const res = api.convertTextarea(ta, toolbar);
        expect(res.ok).toBe(true);
        expect(ta.value).not.toBe('# Resilient');
        expect(document.querySelector('.md-sn-notification-success')).not.toBeNull();
        await flushMicrotasks();
      } finally {
        chrome.runtime.sendMessage = originalSend;
        if (form.parentNode) form.parentNode.removeChild(form);
      }
    });

    it('restore transitions stored applied draft back to draft state and keeps persistence', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '# Restore Me' });
      const { key } = identityFor(ta);
      api.convertTextarea(ta, toolbar);
      const applied = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'applied' ? got.record : null;
      });
      const appliedHash = applied.lastApplied.outputHash;

      const restored = api.restoreMarkdown(ta, toolbar);
      expect(restored).toBe(true);
      expect(ta.value).toBe('# Restore Me');
      expect(document.querySelector('.md-sn-notification-success').textContent).toContain('Markdown restored');

      const draftRecord = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'draft' ? got.record : null;
      });
      expect(draftRecord.content).toBe('# Restore Me');
      expect(draftRecord.revision).toBe(applied.revision + 1);
      expect(draftRecord.lastApplied.outputHash).toBe(appliedHash);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      await waitFor(() => toolbar.querySelector('.md-sn-draft-badge').textContent === 'Draft');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('restore creates a draft record when none existed', async () => {
      const { form, textarea: ta, toolbar } = makePersistedTextarea({ value: '' });
      const { key } = identityFor(ta);
      api.writeJournalValue(ta, '<p>converted</p>', { originalMarkdown: '# Manual Original' });
      api.restoreMarkdown(ta, toolbar);

      const record = await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'draft' ? got.record : null;
      });
      expect(record.content).toBe('# Manual Original');
      expect(record.revision).toBe(1);
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('restore is a no-op without a stored original and reports write failures', () => {
      textarea.value = 'no conversion';
      const toolbar = api.createToolbar(textarea);
      expect(api.restoreMarkdown(textarea, toolbar)).toBe(false);
      expect(textarea.value).toBe('no conversion');

      const { form, textarea: ta, entry } = makePersistedTextarea({ value: '# Keep Me' });
      api.writeJournalValue(ta, '<p>converted</p>', { originalMarkdown: '# Keep Me' });
      const originalWrite = entry.adapter.write;
      entry.adapter.write = () => ({ ok: false, error: 'restore write fail' });
      try {
        expect(api.restoreMarkdown(ta, entry.toolbar)).toBe(false);
        expect(ta.value).toBe('<p>converted</p>');
        expect(document.querySelector('.md-sn-notification-error').textContent).toContain('restore write fail');
        // original preserved -> can retry successfully
        entry.adapter.write = originalWrite;
        expect(api.restoreMarkdown(ta, entry.toolbar)).toBe(true);
        expect(ta.value).toBe('# Keep Me');
      } finally {
        entry.adapter.write = originalWrite;
        toolbar.remove();
        if (form.parentNode) form.parentNode.removeChild(form);
      }
    });
  });

  // ==================== insertAlertIntoTextarea ====================

  describe('insertAlertIntoTextarea', () => {
    it('inserts alert syntax at cursor position in mid-text', () => {
      textarea.value = 'before\nafter';
      const savedCursor = { start: 7, end: 7 };
      api.insertAlertIntoTextarea(textarea, 'NOTE', savedCursor);
      expect(textarea.value).toContain('> [!NOTE]\n> ');
    });

    it('adds leading newline when text before cursor does not end with newline', () => {
      textarea.value = 'some text';
      const savedCursor = { start: 9, end: 9 };
      api.insertAlertIntoTextarea(textarea, 'WARNING', savedCursor);
      expect(textarea.value).toContain('\n> [!WARNING]\n> ');
    });

    it('does not add leading newline when textarea is empty', () => {
      textarea.value = '';
      api.insertAlertIntoTextarea(textarea, 'TIP', { start: 0, end: 0 });
      expect(textarea.value).toBe('> [!TIP]\n> ');
    });

    it('does not add leading newline when text before cursor ends with newline', () => {
      textarea.value = 'line one\n';
      api.insertAlertIntoTextarea(textarea, 'NOTE', { start: 9, end: 9 });
      expect(textarea.value).toBe('line one\n> [!NOTE]\n> ');
    });

    it('inserts at end when cursor is at end of text and replaces selection', () => {
      textarea.value = 'text';
      api.insertAlertIntoTextarea(textarea, 'IMPORTANT', { start: 4, end: 4 });
      expect(textarea.value).toContain('> [!IMPORTANT]\n> ');
      expect(textarea.value.startsWith('text')).toBe(true);

      textarea.value = 'abcdef';
      api.insertAlertIntoTextarea(textarea, 'note', { start: 1, end: 4 });
      expect(textarea.value).toBe('a\n> [!NOTE]\n> ef');
    });

    it('works on a contenteditable adapter and returns error for invalid target', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes',
        text: 'hello'
      });
      api.enhanceJournalFields();
      const res = api.insertAlertIntoTextarea(editor, 'NOTE', { start: 5, end: 5 });
      expect(res.ok).toBe(true);
      expect(editor.textContent).toContain('hello\n> [!NOTE]\n> ');

      const bad = api.insertAlertIntoTextarea(null, 'NOTE', { start: 0, end: 0 });
      expect(bad.ok).toBe(false);
      wrapper.remove();
    });
  });

  // ==================== insertSnippetIntoTextarea ====================

  describe('insertSnippetIntoTextarea', () => {
    it('inserts snippet content at cursor position', () => {
      textarea.value = '';
      api.insertSnippetIntoTextarea(textarea, 'Hello snippet', { start: 0, end: 0 });
      expect(textarea.value).toBe('Hello snippet');
    });

    it('adds leading newline when text before cursor does not end with newline', () => {
      textarea.value = 'existing text';
      api.insertSnippetIntoTextarea(textarea, 'new snippet', { start: 13, end: 13 });
      expect(textarea.value).toBe('existing text\nnew snippet');
    });

    it('does not add leading newline when textarea is empty', () => {
      textarea.value = '';
      api.insertSnippetIntoTextarea(textarea, 'snippet', { start: 0, end: 0 });
      expect(textarea.value).toBe('snippet');
    });
  });

  // ==================== convertSelection message handler ====================

  describe('convertSelection message handler', () => {
    it('replaces selection in a focused textarea and dispatches input/change', async () => {
      textarea.value = 'hello **bold** world';
      document.body.appendChild(textarea);
      textarea.focus();
      if (document.activeElement !== textarea) {
        Object.defineProperty(document, 'activeElement', { value: textarea, configurable: true });
      }
      textarea.setSelectionRange(6, 14);
      const inputSpy = vi.fn();
      const changeSpy = vi.fn();
      textarea.addEventListener('input', inputSpy);
      textarea.addEventListener('change', changeSpy);

      const response = await chrome.runtime.sendMessage({ action: 'convertSelection' });
      expect(response).toEqual({ success: true });
      expect(textarea.value).toContain('<strong>bold</strong>');
      expect(textarea.value.startsWith('hello ')).toBe(true);
      expect(textarea.value.endsWith(' world')).toBe(true);
      expect(inputSpy).toHaveBeenCalled();
      expect(changeSpy).toHaveBeenCalled();
      expect(document.querySelector('.md-sn-notification-success')).not.toBeNull();
    });

    it('copies converted DOM selection to clipboard when not in an editable field', async () => {
      const savedSelection = window.getSelection;
      window.getSelection = () => ({ toString: () => '**clip**' });
      const writeText = vi.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, writable: true, configurable: true });
      const origActive = document.activeElement;
      try {
        const response = await chrome.runtime.sendMessage({ action: 'convertSelection' });
        expect(response).toEqual({ success: true });
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('<strong>clip</strong>'));
        expect(document.querySelector('.md-sn-notification-success').textContent).toContain('copied to clipboard');
      } finally {
        window.getSelection = savedSelection;
      }
    });

    it('reports clipboard failure', async () => {
      const savedSelection = window.getSelection;
      window.getSelection = () => ({ toString: () => '**clip**' });
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn(() => Promise.reject(new Error('denied'))) },
        writable: true,
        configurable: true
      });
      try {
        const response = await chrome.runtime.sendMessage({ action: 'convertSelection' });
        expect(response).toEqual({ success: false, error: 'Clipboard error' });
        expect(document.querySelector('.md-sn-notification-error')).not.toBeNull();
      } finally {
        window.getSelection = savedSelection;
      }
    });

    it('returns no response when there is no selection in this frame', async () => {
      const savedSelection = window.getSelection;
      window.getSelection = () => ({ toString: () => '' });
      try {
        const response = await chrome.runtime.sendMessage({ action: 'convertSelection' });
        expect(response).toBeUndefined();
      } finally {
        window.getSelection = savedSelection;
      }
    });

    it('handles missing library and conversion errors', async () => {
      const savedSelection = window.getSelection;
      window.getSelection = () => ({ toString: () => '**x**' });
      const savedLib = globalThis.markdownServicenow;
      try {
        delete globalThis.markdownServicenow;
        let response = await chrome.runtime.sendMessage({ action: 'convertSelection' });
        expect(response).toEqual({ success: false, error: 'Library not loaded' });

        globalThis.markdownServicenow = {
          convertMarkdownToServiceNow: () => { throw new Error('sel boom'); }
        };
        response = await chrome.runtime.sendMessage({ action: 'convertSelection' });
        expect(response).toEqual({ success: false, error: 'sel boom' });
      } finally {
        window.getSelection = savedSelection;
        globalThis.markdownServicenow = savedLib;
      }
    });

    it('ignores non-convertSelection messages', async () => {
      const response = await chrome.runtime.sendMessage({ action: 'somethingElse' });
      expect(response).toBeUndefined();
    });
  });
});
