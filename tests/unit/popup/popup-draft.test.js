import { describe, it, expect, afterEach, vi } from 'vitest';
import { setupPopup } from './_setup.js';
import { getChromeStorageData } from '../../mocks/chrome-api.js';

const DRAFT_KEY = 'mdsn.popupDraft.v1';
const LEGACY_KEY = 'lastInput';

async function flushMicrotasks(times = 10) {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
}

describe('Popup draft persistence', () => {
  let api;
  let inputEl;
  let outputEl;

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  async function boot() {
    api = await setupPopup();
    inputEl = document.getElementById('input');
    outputEl = document.getElementById('output');
  }

  async function seed(items) {
    await chrome.storage.local.set(items);
  }

  // ── Load / restore ────────────────────────────────────────────────────────

  it('starts with an empty input and no stored draft on a fresh popup', async () => {
    await boot();

    expect(inputEl.value).toBe('');
    expect(outputEl.value).toBe('');
    const storage = getChromeStorageData();
    expect(storage.has(DRAFT_KEY)).toBe(false);
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('restores a valid mdsn.popupDraft.v1 record and converts it', async () => {
    const content = '# Restored title\n\n**Bold** text';
    await seed({
      [DRAFT_KEY]: {
        schemaVersion: 1,
        content,
        updatedAt: 1700000000000
      }
    });

    await boot();

    expect(inputEl.value).toBe(content);
    expect(outputEl.value).not.toBe('');
    expect(outputEl.value).toContain('Restored title');
    expect(chrome.storage.local.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ [LEGACY_KEY]: expect.anything() })
    );
  });

  it('ignores an invalid new draft record when no legacy data exists', async () => {
    await seed({
      [DRAFT_KEY]: {
        schemaVersion: 2,
        content: '# Wrong schema',
        updatedAt: 1700000000000
      }
    });

    await boot();

    expect(inputEl.value).toBe('');
  });

  // ── Legacy migration ──────────────────────────────────────────────────────

  it('migrates legacy lastInput to the new key and removes legacy only after write', async () => {
    const content = '# Legacy content';
    const journalKey = 'mdsn.drafts.v1.journal-123';
    await seed({
      [LEGACY_KEY]: content,
      [journalKey]: { schemaVersion: 1, content: 'journal draft' }
    });

    await boot();

    expect(inputEl.value).toBe(content);
    expect(outputEl.value).not.toBe('');

    const storage = getChromeStorageData();
    expect([...storage.keys()].filter(k => k.startsWith('mdsn.drafts.v1.'))).toEqual([journalKey]);
    expect(storage.get(journalKey)).toEqual({ schemaVersion: 1, content: 'journal draft' });
  });

  it('writes the new record fields and removes lastInput during migration', async () => {
    const content = '# Legacy content';
    await seed({ [LEGACY_KEY]: content });

    await boot();

    const storage = getChromeStorageData();
    const record = storage.get(DRAFT_KEY);
    expect(record).toEqual({
      schemaVersion: 1,
      content,
      updatedAt: expect.any(Number)
    });
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('leaves legacy lastInput intact and still uses its content when the migration write fails', async () => {
    const content = '# Legacy must survive';
    await seed({ [LEGACY_KEY]: content });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    chrome.storage.local.set = vi.fn((_items, callback) => {
      chrome.runtime.lastError = { message: 'quota exceeded' };
      try {
        callback && callback();
      } finally {
        chrome.runtime.lastError = null;
      }
      return undefined;
    });

    await boot();

    expect(inputEl.value).toBe(content);
    expect(outputEl.value).not.toBe('');

    const storage = getChromeStorageData();
    expect(storage.has(DRAFT_KEY)).toBe(false);
    expect(storage.get(LEGACY_KEY)).toBe(content);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('prefers the new record over legacy lastInput and removes stale legacy', async () => {
    await seed({
      [DRAFT_KEY]: {
        schemaVersion: 1,
        content: '# New wins',
        updatedAt: 1700000000000
      },
      [LEGACY_KEY]: '# Old legacy'
    });

    await boot();

    expect(inputEl.value).toBe('# New wins');
    expect(outputEl.value).toContain('New wins');
    const storage = getChromeStorageData();
    expect(storage.get(DRAFT_KEY).content).toBe('# New wins');
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('treats an intentional empty new record as authoritative over legacy', async () => {
    await seed({
      [DRAFT_KEY]: {
        schemaVersion: 1,
        content: '',
        updatedAt: 1700000000000
      },
      [LEGACY_KEY]: '# Old legacy'
    });

    await boot();

    expect(inputEl.value).toBe('');
    expect(getChromeStorageData().has(LEGACY_KEY)).toBe(false);
  });

  it('migrates legacy lastInput when the new record is invalid', async () => {
    const content = '# Legacy fallback';
    await seed({
      [DRAFT_KEY]: { schemaVersion: 99, content: 'corrupt', updatedAt: 1 },
      [LEGACY_KEY]: content
    });

    await boot();

    expect(inputEl.value).toBe(content);
    const storage = getChromeStorageData();
    expect(storage.get(DRAFT_KEY)).toMatchObject({ schemaVersion: 1, content });
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  // ── Save behavior ─────────────────────────────────────────────────────────

  it('debounces input saves (~300ms) to the new key only', async () => {
    await boot();
    vi.useFakeTimers();

    inputEl.value = '# Debounced';
    inputEl.dispatchEvent(new window.Event('input', { bubbles: true }));

    expect(chrome.storage.local.set).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(299);
    expect(getChromeStorageData().has(DRAFT_KEY)).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    const storage = getChromeStorageData();
    expect(storage.get(DRAFT_KEY)).toEqual({
      schemaVersion: 1,
      content: '# Debounced',
      updatedAt: expect.any(Number)
    });
    expect(storage.has(LEGACY_KEY)).toBe(false);
    const setCalls = chrome.storage.local.set.mock.calls;
    for (const [items] of setCalls) {
      expect(Object.keys(items)).not.toContain(LEGACY_KEY);
    }
  });

  it('flushes the current input immediately on window blur', async () => {
    await boot();

    inputEl.value = '# Saved on blur';
    window.dispatchEvent(new window.Event('blur'));
    await flushMicrotasks();

    const storage = getChromeStorageData();
    expect(storage.get(DRAFT_KEY)).toEqual({
      schemaVersion: 1,
      content: '# Saved on blur',
      updatedAt: expect.any(Number)
    });
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('flushes the current input immediately on pagehide', async () => {
    await boot();

    inputEl.value = '# Saved on pagehide';
    window.dispatchEvent(new window.Event('pagehide'));
    await flushMicrotasks();

    expect(getChromeStorageData().get(DRAFT_KEY)).toMatchObject({
      schemaVersion: 1,
      content: '# Saved on pagehide'
    });
  });

  it('flushes the current input when visibility becomes hidden', async () => {
    await boot();
    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      configurable: true
    });

    inputEl.value = '# Saved on hide';
    document.dispatchEvent(new window.Event('visibilitychange'));
    await flushMicrotasks();

    expect(getChromeStorageData().get(DRAFT_KEY)).toMatchObject({
      schemaVersion: 1,
      content: '# Saved on hide'
    });
  });

  it('removes the stored draft when input becomes empty or whitespace-only', async () => {
    await seed({
      [DRAFT_KEY]: {
        schemaVersion: 1,
        content: '# Existing',
        updatedAt: 1700000000000
      }
    });
    await boot();
    vi.useFakeTimers();

    inputEl.value = '   \n\t ';
    inputEl.dispatchEvent(new window.Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(300);

    expect(getChromeStorageData().has(DRAFT_KEY)).toBe(false);
    expect(getChromeStorageData().has(LEGACY_KEY)).toBe(false);
  });

  it('savePopupDraft removes both keys for empty content', async () => {
    await seed({
      [DRAFT_KEY]: { schemaVersion: 1, content: '# Existing', updatedAt: 1 },
      [LEGACY_KEY]: 'stale legacy'
    });
    await boot();

    await api.savePopupDraft('');

    expect(getChromeStorageData().has(DRAFT_KEY)).toBe(false);
    expect(getChromeStorageData().has(LEGACY_KEY)).toBe(false);
  });

  // ── Clear All ─────────────────────────────────────────────────────────────

  it('Clear All removes persisted draft and legacy key', async () => {
    await seed({
      [DRAFT_KEY]: { schemaVersion: 1, content: '# Clear me', updatedAt: 1 },
      [LEGACY_KEY]: '# legacy'
    });
    await boot();
    expect(inputEl.value).toBe('# Clear me');

    api.clearAll();
    await flushMicrotasks();

    expect(inputEl.value).toBe('');
    expect(outputEl.value).toBe('');
    const storage = getChromeStorageData();
    expect(storage.has(DRAFT_KEY)).toBe(false);
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('Clear All cancels a pending debounced save so old content is not resurrected', async () => {
    await boot();
    vi.useFakeTimers();

    inputEl.value = '# Pending unsaved';
    inputEl.dispatchEvent(new window.Event('input', { bubbles: true }));

    api.clearAll();
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(1000);

    expect(inputEl.value).toBe('');
    const storage = getChromeStorageData();
    expect(storage.has(DRAFT_KEY)).toBe(false);
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('Clear All during an in-flight save does not leave a resurrected draft behind', async () => {
    const content = '# Slow save to clear';
    await seed({
      [DRAFT_KEY]: { schemaVersion: 1, content, updatedAt: 1 }
    });
    await boot();
    vi.useFakeTimers();

    const storage = getChromeStorageData();
    chrome.storage.local.set = vi.fn((items, callback) => {
      setTimeout(() => {
        for (const [key, value] of Object.entries(items)) {
          storage.set(key, value);
        }
        callback && callback();
      }, 10);
    });

    const pendingSave = api.savePopupDraft(content);
    api.clearAll();
    await vi.advanceTimersByTimeAsync(10);
    await pendingSave;
    await flushMicrotasks();

    expect(storage.has(DRAFT_KEY)).toBe(false);
    expect(storage.has(LEGACY_KEY)).toBe(false);
  });

  it('Clear All does not touch snippets, custom alerts, or journal drafts', async () => {
    const journalKey = 'mdsn.drafts.v1.keep-me';
    await seed({
      [DRAFT_KEY]: { schemaVersion: 1, content: '# popup draft', updatedAt: 1 },
      [LEGACY_KEY]: 'legacy',
      snippets: [{ id: '1', name: 'Keep snippet', content: '<p>keep</p>' }],
      customAlertTypes: { keep: { displayName: 'Keep', emoji: '✅' } },
      [journalKey]: { schemaVersion: 1, content: 'journal content' }
    });
    await boot();

    api.clearAll();
    await flushMicrotasks();

    const storage = getChromeStorageData();
    expect(storage.has(DRAFT_KEY)).toBe(false);
    expect(storage.has(LEGACY_KEY)).toBe(false);
    expect(storage.get('snippets')).toEqual([
      { id: '1', name: 'Keep snippet', content: '<p>keep</p>' }
    ]);
    expect(storage.get('customAlertTypes')).toEqual({
      keep: { displayName: 'Keep', emoji: '✅' }
    });
    expect(storage.get(journalKey)).toEqual({ schemaVersion: 1, content: 'journal content' });
  });

  // ── Error handling ────────────────────────────────────────────────────────

  it('does not throw when saving fails and keeps the UI usable', async () => {
    await boot();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    chrome.storage.local.set = vi.fn(() => {
      throw new Error('storage unavailable');
    });

    inputEl.value = '# Still works';
    api.convert();

    await expect(api.savePopupDraft(inputEl.value)).resolves.toBe(false);
    expect(outputEl.value).not.toBe('');
    expect(inputEl.value).toBe('# Still works');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('loadPopupDraft returns empty string and warns when storage read fails', async () => {
    await boot();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    chrome.storage.local.get = vi.fn((_keys, callback) => {
      chrome.runtime.lastError = { message: 'read failed' };
      try {
        callback && callback();
      } finally {
        chrome.runtime.lastError = null;
      }
      return undefined;
    });

    await expect(api.loadPopupDraft()).resolves.toBe('');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('does not crash init when loading the draft fails', async () => {
    const content = '# Legacy survives init failure';
    await seed({ [LEGACY_KEY]: content });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const originalGet = chrome.storage.local.get;
    let draftReadAttempted = false;
    chrome.storage.local.get = vi.fn((keys, callback) => {
      const keyList = Array.isArray(keys) ? keys : [keys];
      if (keyList.includes(DRAFT_KEY)) {
        draftReadAttempted = true;
        throw new Error('draft read exploded');
      }
      return originalGet(keys, callback);
    });

    await boot();

    expect(draftReadAttempted).toBe(true);
    expect(inputEl.value).toBe('');
    expect(inputEl.focus).toBeTruthy();
    expect(globalThis.__mdSn_popup).toBeTruthy();
  });
});
