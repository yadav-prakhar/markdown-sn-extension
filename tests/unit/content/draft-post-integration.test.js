import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupContent } from './_setup.js';
import { buildClassicActivityForm, buildContentEditableJournal } from '../../fixtures/journal-fixtures.js';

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

async function flushTicks(tries = 120) {
  for (let i = 0; i < tries; i += 1) {
    await Promise.resolve();
    if (i % 8 === 7) await new Promise(resolve => setImmediate(resolve));
  }
}

async function waitForTicks(check, tries = 120) {
  for (let i = 0; i < tries; i += 1) {
    const result = await check();
    if (result) return result;
    await Promise.resolve();
    if (i % 8 === 7) await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error('waitForTicks timed out');
}

function useSelectiveFakeTimers() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
}

describe('Content Script - Draft / Post integration', () => {
  let api, textarea, repo;

  function makePersistedActivity(options = {}) {
    const fx = buildClassicActivityForm({
      value: options.value || '',
      sysId: 'abc123',
      field: options.field || 'work_notes'
    });
    api.enhanceJournalFields();
    let entry = api.getEnhancedEntry(fx.textarea);
    if (options.entry) {
      // ensure custom contenteditable entry is passed in
      entry = options.entry;
    }
    return { ...fx, entry, toolbar: entry && entry.toolbar };
  }

  function identityKey(ta) {
    const adapter = api.getAdapter(ta);
    const identity = MdSnJournalContext.resolveIdentity(adapter);
    return { identity, key: MdSnDraftProtocol.makeKey(identity) };
  }

  async function convertAndWaitApplied(ta, toolbar, key) {
    api.convertTextarea(ta, toolbar);
    return waitForTicks(async () => {
      const got = await repo.get(key);
      return got.record && got.record.state === 'applied' ? got.record : null;
    });
  }

  async function cleanupModal() {
    try {
      if (globalThis.MdSnModal && MdSnModal.isOpen()) await MdSnModal.close();
    } catch (_) { /* ignore */ }
    document.querySelectorAll(
      '.md-sn-modal-host, .md-sn-alert-host, .md-sn-snippets-host, .md-sn-cheatsheet-host, .md-sn-notification'
    ).forEach(el => el.remove());
    if (typeof window !== 'undefined') delete window.__mdSnModalOpen;
  }

  beforeEach(async () => {
    ({ api, textarea, repo } = await setupContent());
  });

  afterEach(async () => {
    vi.useRealTimers();
    await cleanupModal();
  });

  describe('watcher lifecycle', () => {
    it('attaches a single post watcher per enhanced field and avoids duplicates', () => {
      const { form, textarea: ta, entry } = makePersistedActivity({ value: 'note' });
      expect(entry.postWatcher).not.toBeNull();
      const first = entry.postWatcher;
      expect(first.supportsAutoClear).toBe(true);
      api.enhanceJournalFields();
      api.enhanceJournalFields();
      expect(entry.postWatcher).toBe(first);
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('does not auto-clear drafts on manual field clearing without Post intent', async () => {
      useSelectiveFakeTimers();
      const { form, textarea: ta, button, toolbar, entry } = makePersistedActivity({ value: '# Manual Clear' });
      const { key } = identityKey(ta);
      const applied = await convertAndWaitApplied(ta, toolbar, key);
      const converted = ta.value;

      entry.adapter.write('');
      vi.advanceTimersByTime(1200);
      await flushTicks();

      const after = await repo.get(key);
      expect(after.record.state).toBe('applied');
      expect(after.record.lastApplied.outputHash).toBe(applied.lastApplied.outputHash);
      expect(ta.value).toBe('');
      expect(toolbar.querySelector('.md-sn-draft-badge').style.display).not.toBe('none');
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');
      expect(converted).not.toBe('# Manual Clear');
      button.remove();
      if (form.parentNode) form.parentNode.removeChild(form);
    });
  });

  describe('classic post detection', () => {
    it('clears applied draft, undo and badge after a confirmed post and re-arms watcher', async () => {
      useSelectiveFakeTimers();
      const { form, textarea: ta, button } = makePersistedActivity({ value: '# Posted note' });
      const { key } = identityKey(ta);
      const entry = api.getEnhancedEntry(ta);
      const toolbar = entry.toolbar;
      const applied = await convertAndWaitApplied(ta, toolbar, key);
      const converted = ta.value;
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');

      button.click();
      // Post tracker intent reads field asynchronously (handlePostIntent) and remembers it
      await flushTicks();
      expect(entry.pendingPost).not.toBeNull();
      expect(entry.pendingPost.fieldValueBefore).toBe(converted);

      entry.adapter.write('');
      vi.advanceTimersByTime(700);
      await flushTicks(200);

      const after = await repo.get(key);
      expect(after.record.state).toBe('posted');
      expect(after.record.content).toBe('');
      expect(after.record.epoch).toBe(applied.epoch + 1);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      expect(api.restoreMarkdown(ta, toolbar)).toBe(false);
      const notification = document.querySelector('.md-sn-notification-success');
      expect(notification).not.toBeNull();
      expect(notification.textContent).toContain('Draft cleared after posting');
      await waitForTicks(() => toolbar.querySelector('.md-sn-draft-badge').style.display === 'none');
      // Watcher re-armed after one-shot completion
      expect(entry.postWatcher).not.toBeNull();
      expect(entry.postWatcher.getState().status).toBe('idle');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('keeps the draft when post is attempted but field is not cleared (retain timeout) and re-arms', async () => {
      useSelectiveFakeTimers();
      const { form, textarea: ta, button } = makePersistedActivity({ value: '# Retain Me' });
      const { key } = identityKey(ta);
      const entry = api.getEnhancedEntry(ta);
      const applied = await convertAndWaitApplied(ta, entry.toolbar, key);

      button.click();
      await flushTicks();
      vi.advanceTimersByTime(12500);
      await flushTicks(200);

      const after = await repo.get(key);
      expect(after.record.state).toBe('applied');
      expect(after.record.epoch).toBe(applied.epoch);
      expect(entry.postWatcher.getState().status).toBe('idle');
      expect(entry.toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');
      expect(entry.toolbar.querySelector('.md-sn-draft-badge').style.display).not.toBe('none');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('does not tombstone when fieldValueBefore does not match applied output or raw content', async () => {
      const { form, textarea: ta } = makePersistedActivity({ value: '# Mismatch' });
      const { key } = identityKey(ta);
      const entry = api.getEnhancedEntry(ta);
      await convertAndWaitApplied(ta, entry.toolbar, key);

      const result = await api.handlePostConfirmed(entry, { fieldValueBefore: 'unrelated text' });
      expect(result.outcome).toBe('mismatch');
      const after = await repo.get(key);
      expect(after.record.state).toBe('applied');
      expect(after.record.content).toBe('# Mismatch');
      expect(entry.toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      expect(entry.toolbar.querySelector('.md-sn-draft-badge').style.display).not.toBe('none');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('preserves a newer draft edited after Apply and clears stale lastApplied', async () => {
      const { form, textarea: ta } = makePersistedActivity({ value: '# Original' });
      const { identity, key } = identityKey(ta);
      const entry = api.getEnhancedEntry(ta);
      const output = '<p>applied output</p>';
      const outputHash = await repo.fingerprint(output);
      const base = MdSnDraftProtocol.createRecord(identity, { content: '# Original', writerId: 'seed' });
      const applied = MdSnDraftProtocol.markApplied(base, {
        outputHash,
        outputLength: output.length,
        editorRevision: base.revision,
        now: Date.now()
      });
      const edited = MdSnDraftProtocol.markEdited(applied, {
        content: '# Newer edits',
        selection: { start: 0, end: 0 },
        now: Date.now(),
        writerId: 'modal-test'
      });
      await repo.save(key, edited);

      const result = await api.handlePostConfirmed(entry, { fieldValueBefore: output });
      expect(result.outcome).toBe('kept-newer');
      const after = await repo.get(key);
      expect(after.record.state).toBe('draft');
      expect(after.record.content).toBe('# Newer edits');
      expect(after.record.lastApplied).toBeNull();
      expect(after.record.revision).toBe(edited.revision);
      expect(document.querySelector('.md-sn-notification-success').textContent)
        .toContain('newer draft kept');
      expect(entry.toolbar.querySelector('.md-sn-draft-badge').textContent).toBe('Draft');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('tombstones a raw draft record when posted field matches normalized trimmed content', async () => {
      const { form, textarea: ta } = makePersistedActivity({ value: '' });
      const { identity, key } = identityKey(ta);
      const entry = api.getEnhancedEntry(ta);
      const seed = MdSnDraftProtocol.createRecord(identity, { content: '# Raw Note', writerId: 'seed' });
      await repo.save(key, seed);

      const result = await api.handlePostConfirmed(entry, { fieldValueBefore: '  # Raw Note  ' });
      expect(result.outcome).toBe('cleared');
      const after = await repo.get(key);
      expect(after.record.state).toBe('posted');
      expect(after.record.content).toBe('');
      expect(entry.toolbar.querySelector('.md-sn-draft-badge').style.display).toBe('none');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('clears undo/restore/badge without storage writes when no draft record exists', async () => {
      const toolbar = api.getEnhancedEntry(textarea).toolbar;
      const entry = api.getEnhancedEntry(textarea);
      textarea.value = '# No Draft';
      api.convertTextarea(textarea, toolbar);
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('inline-flex');

      const result = await api.handlePostConfirmed(entry, { fieldValueBefore: textarea.value });
      expect(result.outcome).toBe('no-record');
      expect(toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      expect(api.restoreMarkdown(textarea, toolbar)).toBe(false);
      expect(toolbar.querySelector('.md-sn-draft-badge').style.display).toBe('none');
    });

    it('handles missing entry gracefully', async () => {
      const result = await api.handlePostConfirmed(null, { fieldValueBefore: 'x' });
      expect(result.outcome).toBe('no-entry');
    });

    it('handles repository failure during post cleanup without throwing', async () => {
      const { form, textarea: ta } = makePersistedActivity({ value: '# Error path' });
      const { key } = identityKey(ta);
      const entry = api.getEnhancedEntry(ta);
      await convertAndWaitApplied(ta, entry.toolbar, key);
      const originalSend = chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = vi.fn(async () => { throw new Error('repo down'); });
      try {
        const result = await api.handlePostConfirmed(entry, { fieldValueBefore: ta.value });
        expect(['error', 'no-record']).toContain(result.outcome);
        expect(entry.toolbar.querySelector('.md-sn-restore-btn').style.display).toBe('none');
      } finally {
        chrome.runtime.sendMessage = originalSend;
        if (form.parentNode) form.parentNode.removeChild(form);
      }
    });
  });

  describe('contenteditable / unknown post detection', () => {
    it('never auto-clears, shows Posted? Clear draft badge, and clears via two-step confirmation', async () => {
      const form = document.createElement('form');
      form.id = 'incident.do';
      const hidden = document.createElement('input');
      hidden.type = 'hidden';
      hidden.name = 'sys_id';
      hidden.value = 'abc123';
      form.appendChild(hidden);
      document.body.appendChild(form);

      const { wrapper, editor } = buildContentEditableJournal({
        wrapperAttribute: ['data-type', 'journal_input'],
        ariaLabel: 'Work notes',
        text: '# Editable Note'
      });
      form.appendChild(wrapper);
      api.enhanceJournalFields();

      const entry = api.getEnhancedEntry(editor);
      expect(entry).not.toBeNull();
      expect(entry.supportsAutoClear).toBe(false);
      const { key } = identityKey(editor);
      const adapter = api.getAdapter(editor);
      const identity = MdSnJournalContext.resolveIdentity(adapter);
      expect(MdSnJournalContext.shouldPersist(identity)).toBe(true);

      const convertRes = api.convertTextarea(editor, entry.toolbar);
      expect(convertRes.ok).toBe(true);
      await waitFor(async () => {
        const got = await repo.get(key);
        return got.record && got.record.state === 'applied' ? got.record : null;
      });

      const badge = entry.toolbar.querySelector('.md-sn-draft-badge');
      await waitFor(() => badge.textContent === 'Posted? Clear draft');
      expect(badge.style.display).not.toBe('none');
      expect(badge.classList.contains('md-sn-draft-badge-posted')).toBe(true);

      // First click arms two-step confirmation, does not clear
      badge.click();
      expect(badge.textContent).toBe('Confirm clear draft');
      expect(badge.dataset.mdSnConfirm).toBe('true');
      let got = await repo.get(key);
      expect(got.record.state).toBe('applied');

      // Second click sends posted tombstone
      badge.click();
      await waitFor(async () => {
        const r = await repo.get(key);
        return r.record && r.record.state === 'posted' ? r.record : null;
      });
      got = await repo.get(key);
      expect(got.record.state).toBe('posted');
      expect(badge.style.display).toBe('none');
      expect(document.querySelector('.md-sn-notification-success').textContent).toContain('Draft cleared');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('exposes confirmClearPostedDraft helper for manual posted confirmation', async () => {
      const { form, textarea: ta } = makePersistedActivity({ value: 'note' });
      const { identity, key } = identityKey(ta);
      const seed = MdSnDraftProtocol.createRecord(identity, { content: 'note', writerId: 'seed' });
      const output = '<p>note</p>';
      const applied = MdSnDraftProtocol.markApplied(seed, {
        outputHash: await repo.fingerprint(output),
        outputLength: output.length,
        editorRevision: seed.revision,
        now: Date.now()
      });
      await repo.save(key, applied);

      const cleared = await api.confirmClearPostedDraft(ta);
      expect(cleared).toBe(true);
      const after = await repo.get(key);
      expect(after.record.state).toBe('posted');
      if (form.parentNode) form.parentNode.removeChild(form);
    });
  });

  describe('draft badge', () => {
    it('refreshes on debounced storage.onChanged updates and hides on tombstone', async () => {
      const { form, textarea: ta, toolbar } = makePersistedActivity({ value: '' });
      const { identity, key } = identityKey(ta);
      const badge = toolbar.querySelector('.md-sn-draft-badge');
      expect(badge.style.display).toBe('none');

      const seed = MdSnDraftProtocol.createRecord(identity, { content: '# From Storage', writerId: 'seed' });
      await repo.save(key, seed);

      await waitFor(() => badge.style.display !== 'none' && badge.textContent === 'Draft');
      await repo.markDiscarded(key, { baseEpoch: seed.epoch });
      await waitFor(() => badge.style.display === 'none');
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('clicking Draft badge opens the editor modal', async () => {
      const { form, textarea: ta, toolbar } = makePersistedActivity({ value: '# Badge Draft' });
      const { key } = identityKey(ta);
      const adapter = api.getAdapter(ta);
      const identity = MdSnJournalContext.resolveIdentity(adapter);
      const seed = MdSnDraftProtocol.createRecord(identity, { content: '# Badge Draft', writerId: 'seed' });
      await repo.save(key, seed);
      await api.refreshDraftBadge(ta);
      const badge = toolbar.querySelector('.md-sn-draft-badge');
      await waitForTicks(() => badge.style.display !== 'none');
      expect(badge.textContent).toBe('Draft');

      badge.click();
      await waitFor(() => document.querySelector('.md-sn-modal-host'));
      expect(document.querySelector('.md-sn-modal-host')).not.toBeNull();
      if (form.parentNode) form.parentNode.removeChild(form);
    });

    it('stays hidden for page-fallback identities even when storage has drafts', async () => {
      const entry = api.getEnhancedEntry(textarea);
      await api.refreshDraftBadge(textarea);
      expect(entry.toolbar.querySelector('.md-sn-draft-badge').style.display).toBe('none');
    });
  });
});
