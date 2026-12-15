import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeSnippets() {
  return [
    { id: '1', name: 'Signature', content: 'Thanks,\nPrakhar' },
    { id: '2', name: 'Escalation note', content: 'Escalating to the on-call team.', favorite: true },
    { id: '3', name: 'Closing', content: 'Let me know if you have questions.' }
  ];
}

function click(el) {
  el.dispatchEvent(new window.MouseEvent('click', {
    bubbles: true,
    composed: true,
    cancelable: true
  }));
}

function pressEscape(el) {
  el.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    composed: true,
    cancelable: true
  }));
}

function makeAnchor(rect) {
  const btn = document.createElement('button');
  const box = Object.assign({ top: 100, bottom: 130, left: 40 }, rect || {});
  btn.getBoundingClientRect = () => ({
    top: box.top,
    bottom: box.bottom,
    left: box.left,
    right: box.left + 80,
    width: 80,
    height: box.bottom - box.top
  });
  document.body.appendChild(btn);
  return btn;
}

async function seedStorage(snippets) {
  await chrome.storage.local.set({ snippets });
}

function getHosts() {
  return document.querySelectorAll('.md-sn-snippets-host');
}

function getShadow(handle) {
  return handle.shadowRoot;
}

function getRows(handle) {
  return Array.from(getShadow(handle).querySelectorAll('.item'));
}

function getNames(handle) {
  return getRows(handle).map((row) => row.querySelector('.snippet-name').textContent);
}

function typeSearch(handle, value) {
  const input = getShadow(handle).querySelector('.search-input');
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  return input;
}

describe('MdSnSnippets', () => {
  let Snippets;
  let openHandles;

  beforeEach(() => {
    loadSource('content/snippet-picker.js');
    Snippets = globalThis.MdSnSnippets;
    openHandles = [];
  });

  afterEach(() => {
    for (const handle of openHandles) {
      try { handle.close(); } catch (_error) { /* ignore */ }
    }
    // Close any handles created directly without tracking.
    for (const host of Array.from(getHosts())) {
      host.remove();
    }
  });

  function openPicker(options) {
    const handle = Snippets.open(options);
    openHandles.push(handle);
    return handle;
  }

  describe('api surface', () => {
    it('exposes DEFAULT_STORAGE_KEY and functions', () => {
      expect(Snippets.DEFAULT_STORAGE_KEY).toBe('snippets');
      expect(typeof Snippets.filterSnippets).toBe('function');
      expect(typeof Snippets.toggleFavorite).toBe('function');
      expect(typeof Snippets.loadSnippets).toBe('function');
      expect(typeof Snippets.saveSnippets).toBe('function');
      expect(typeof Snippets.open).toBe('function');
    });
  });

  describe('filterSnippets', () => {
    it('returns [] for invalid input', () => {
      expect(Snippets.filterSnippets(null)).toEqual([]);
      expect(Snippets.filterSnippets(undefined)).toEqual([]);
      expect(Snippets.filterSnippets('nope')).toEqual([]);
      expect(Snippets.filterSnippets({})).toEqual([]);
    });

    it('matches name case-insensitively', () => {
      const snippets = makeSnippets();
      const result = Snippets.filterSnippets(snippets, { query: 'SIGNATURE' });
      expect(result.map((s) => s.id)).toEqual(['1']);
    });

    it('matches content case-insensitively', () => {
      const snippets = makeSnippets();
      const result = Snippets.filterSnippets(snippets, { query: 'ON-CALL' });
      expect(result.map((s) => s.id)).toEqual(['2']);
    });

    it('trims query and treats blank query as all snippets', () => {
      const snippets = makeSnippets();
      expect(Snippets.filterSnippets(snippets, { query: '   closing  ' }).map((s) => s.id))
        .toEqual(['3']);
      expect(Snippets.filterSnippets(snippets, { query: '   ' })).toHaveLength(3);
      expect(Snippets.filterSnippets(snippets, {})).toHaveLength(3);
    });

    it('filters favorites only when favorite === true', () => {
      const snippets = makeSnippets().concat([
        { id: '4', name: 'Truthy', content: 'x', favorite: 'yes' }
      ]);
      const result = Snippets.filterSnippets(snippets, { favoritesOnly: true });
      expect(result.map((s) => s.id)).toEqual(['2']);
    });

    it('combines query and favoritesOnly while preserving order', () => {
      const snippets = [
        { id: 'a', name: 'Alpha note', content: 'body', favorite: true },
        { id: 'b', name: 'Beta note', content: 'body', favorite: false },
        { id: 'c', name: 'Alpha two', content: 'body', favorite: true }
      ];
      const result = Snippets.filterSnippets(snippets, {
        query: 'alpha',
        favoritesOnly: true
      });
      expect(result.map((s) => s.id)).toEqual(['a', 'c']);
    });

    it('ignores null entries and missing fields safely', () => {
      const snippets = [null, { id: '1' }, { id: '2', name: 'Good' }];
      expect(Snippets.filterSnippets(snippets, { query: 'good' }).map((s) => s.id))
        .toEqual(['2']);
    });
  });

  describe('toggleFavorite', () => {
    it('toggles favorite on and off without mutating input', () => {
      const snippets = makeSnippets();
      const snapshot = JSON.parse(JSON.stringify(snippets));

      const toggledOn = Snippets.toggleFavorite(snippets, '1');
      expect(toggledOn).not.toBe(snippets);
      expect(toggledOn.find((s) => s.id === '1').favorite).toBe(true);
      expect(toggledOn.find((s) => s.id === '2').favorite).toBe(true);
      expect(toggledOn.find((s) => s.id === '3').favorite).toBeUndefined();
      // Original untouched
      expect(snippets).toEqual(snapshot);
      expect(snippets[0].favorite).toBeUndefined();

      const toggledOff = Snippets.toggleFavorite(toggledOn, '2');
      expect(toggledOff.find((s) => s.id === '2').favorite).toBe(false);
      expect(toggledOn.find((s) => s.id === '2').favorite).toBe(true);
    });

    it('returns a copy unchanged for unknown id', () => {
      const snippets = makeSnippets();
      const result = Snippets.toggleFavorite(snippets, 'missing');
      expect(result).not.toBe(snippets);
      expect(result).toEqual(snippets);
      expect(result[0]).not.toBe(snippets[0]);
    });

    it('returns [] for invalid input', () => {
      expect(Snippets.toggleFavorite(null, '1')).toEqual([]);
      expect(Snippets.toggleFavorite(undefined, '1')).toEqual([]);
    });
  });

  describe('loadSnippets / saveSnippets', () => {
    it('loads from chrome.storage.local and defaults to []', async () => {
      expect(await Snippets.loadSnippets()).toEqual([]);
      const snippets = makeSnippets();
      await seedStorage(snippets);
      expect(await Snippets.loadSnippets()).toEqual(snippets);
    });

    it('supports callback-style storage object', async () => {
      const data = { snippets: makeSnippets() };
      const storage = {
        get(keys, callback) {
          callback({ snippets: data.snippets });
        }
      };
      expect(await Snippets.loadSnippets(storage)).toEqual(data.snippets);
    });

    it('supports promise-style storage object', async () => {
      const data = { snippets: makeSnippets() };
      const storage = {
        get() {
          return Promise.resolve({ snippets: data.snippets });
        },
        set(payload) {
          data.snippets = payload.snippets;
          return Promise.resolve();
        }
      };
      expect(await Snippets.loadSnippets(storage)).toEqual(data.snippets);
      const updated = [data.snippets[0]];
      await Snippets.saveSnippets(updated, storage);
      expect(data.snippets).toEqual(updated);
    });

    it('saves to chrome.storage.local under the snippets key', async () => {
      const snippets = makeSnippets();
      await Snippets.saveSnippets(snippets);
      expect(await Snippets.loadSnippets()).toEqual(snippets);
      const raw = await chrome.storage.local.get(['snippets']);
      expect(raw.snippets).toEqual(snippets);
    });

    it('loadSnippets resolves [] when storage is unavailable', async () => {
      const originalChrome = globalThis.chrome;
      try {
        globalThis.chrome = undefined;
        expect(await Snippets.loadSnippets()).toEqual([]);
        await expect(Snippets.saveSnippets([{ id: '1' }])).resolves.toBeUndefined();
      } finally {
        globalThis.chrome = originalChrome;
      }
    });
  });

  describe('open: rendering and positioning', () => {
    it('creates a shadow-DOM host in the document body and lists snippets', async () => {
      await seedStorage(makeSnippets());
      const anchor = makeAnchor();
      const handle = openPicker({ anchor, onInsert: vi.fn() });
      await flush();

      expect(handle.isOpen()).toBe(true);
      expect(handle.host.parentNode).toBe(document.body);
      expect(handle.shadowRoot).toBe(handle.host.shadowRoot);
      expect(handle.shadowRoot.mode).toBe('open');
      expect(getHosts()).toHaveLength(1);
      expect(handle.shadowRoot.querySelector('style').textContent).toContain('position: fixed');
      expect(getNames(handle)).toEqual(['Signature', 'Escalation note', 'Closing']);

      const input = handle.shadowRoot.querySelector('.search-input');
      expect(input.placeholder).toBe('Search snippets...');
      expect(input.getAttribute('autofocus')).toBe('');
      expect(handle.shadowRoot.querySelector('.filter-all').textContent).toBe('All');
      expect(handle.shadowRoot.querySelector('.filter-favorites').textContent).toBe('★ Favorites');
      expect(handle.shadowRoot.querySelector('.filter-all').classList.contains('active')).toBe(true);
    });

    it('positions below the anchor by default and clamps left to viewport', async () => {
      const anchor = makeAnchor({ top: 100, bottom: 130, left: 40 });
      const handle = openPicker({ anchor, onInsert: vi.fn() });
      await flush();
      const dropdown = handle.shadowRoot.querySelector('.dropdown');
      expect(dropdown.style.top).toBe('134px');
      expect(dropdown.style.left).toBe('40px');

      handle.close();
      const rightAnchor = makeAnchor({ top: 100, bottom: 130, left: 5000 });
      const rightHandle = openPicker({ anchor: rightAnchor, onInsert: vi.fn() });
      await flush();
      const rightDropdown = rightHandle.shadowRoot.querySelector('.dropdown');
      const expectedLeft = Math.max(4, window.innerWidth - 330);
      expect(rightDropdown.style.left).toBe(`${expectedLeft}px`);
    });

    it('flips upward when near the viewport bottom', async () => {
      const anchor = makeAnchor({ top: 700, bottom: 730, left: 40 });
      const handle = openPicker({ anchor, onInsert: vi.fn() });
      await flush();
      const dropdown = handle.shadowRoot.querySelector('.dropdown');
      expect(dropdown.style.top).toBe(`${700 - 280}px`);
    });

    it('renders snippet preview from first content line', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      const preview = handle.shadowRoot.querySelector('.snippet-preview');
      expect(preview.textContent).toBe('Thanks,');
    });
  });

  describe('open: search and favorites filter', () => {
    it('filters rows by search query on name and content', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();

      const input = typeSearch(handle, '  ON-CALL ');
      expect(getNames(handle)).toEqual(['Escalation note']);

      typeSearch(handle, 'signature');
      expect(getNames(handle)).toEqual(['Signature']);

      typeSearch(handle, '');
      expect(getNames(handle)).toHaveLength(3);
      expect(input.value).toBe('');
    });

    it('filter toggle shows only favorites and All restores', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();

      const favBtn = handle.shadowRoot.querySelector('.filter-favorites');
      click(favBtn);
      expect(getNames(handle)).toEqual(['Escalation note']);
      expect(favBtn.classList.contains('active')).toBe(true);
      expect(favBtn.getAttribute('aria-pressed')).toBe('true');
      expect(handle.shadowRoot.querySelector('.filter-all').getAttribute('aria-pressed')).toBe('false');

      click(handle.shadowRoot.querySelector('.filter-all'));
      expect(getNames(handle)).toHaveLength(3);
      expect(favBtn.classList.contains('active')).toBe(false);
    });

    it('shows empty state for no snippets saved', async () => {
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      const empty = handle.shadowRoot.querySelector('.empty');
      expect(empty).not.toBeNull();
      expect(empty.textContent).toBe('No snippets saved');
    });

    it('shows no matching snippets when filtered to empty', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();

      typeSearch(handle, 'zzzz-no-match');
      expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No matching snippets');

      typeSearch(handle, '');
      click(handle.shadowRoot.querySelector('.filter-favorites'));
      expect(getNames(handle)).toEqual(['Escalation note']);

      // Removing favorites filter match falls back to matching state
      const star = handle.shadowRoot.querySelector('.favorite-btn');
      click(star);
      expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No matching snippets');
    });
  });

  describe('open: insert, favorite, delete', () => {
    it('clicking a row inserts content and snippet then closes', async () => {
      const snippets = makeSnippets();
      await seedStorage(snippets);
      const onInsert = vi.fn();
      const handle = openPicker({ anchor: makeAnchor(), onInsert });
      await flush();

      click(getRows(handle)[0]);

      expect(onInsert).toHaveBeenCalledTimes(1);
      expect(onInsert).toHaveBeenCalledWith(snippets[0].content, snippets[0]);
      expect(handle.isOpen()).toBe(false);
      expect(getHosts()).toHaveLength(0);
      expect(handle.host.isConnected).toBe(false);
    });

    it('star button toggles favorite, persists while preserving fields, and keeps picker open', async () => {
      const snippets = makeSnippets();
      await seedStorage(snippets);
      const onInsert = vi.fn();
      const handle = openPicker({ anchor: makeAnchor(), onInsert });
      await flush();

      const input = typeSearch(handle, 'sig');
      const searchValueBefore = input.value;
      const row = getRows(handle)[0];
      click(row.querySelector('.favorite-btn'));
      await flush();

      expect(onInsert).not.toHaveBeenCalled();
      expect(handle.isOpen()).toBe(true);
      const stored = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(stored.find((s) => s.id === '1')).toEqual({
        id: '1',
        name: 'Signature',
        content: 'Thanks,\nPrakhar',
        favorite: true
      });
      // Other snippets preserved
      expect(stored.find((s) => s.id === '2')).toEqual(snippets[1]);
      expect(stored.find((s) => s.id === '3')).toEqual(snippets[2]);
      // Search input preserved across re-render
      expect(getShadow(handle).querySelector('.search-input').value).toBe(searchValueBefore);

      // Toggle back off
      click(getRows(handle)[0].querySelector('.favorite-btn'));
      await flush();
      const storedAgain = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(storedAgain.find((s) => s.id === '1').favorite).toBe(false);
      expect(storedAgain.find((s) => s.id === '1').content).toBe('Thanks,\nPrakhar');
    });

    it('favorite star inside favorites filter updates list immediately', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      click(handle.shadowRoot.querySelector('.filter-favorites'));
      expect(getNames(handle)).toEqual(['Escalation note']);

      click(getRows(handle)[0].querySelector('.favorite-btn'));
      await flush();
      expect(getNames(handle)).toEqual([]);
      expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No matching snippets');
    });

    it('delete button removes snippet from storage, re-renders and calls onDelete', async () => {
      const snippets = makeSnippets();
      await seedStorage(snippets);
      const onInsert = vi.fn();
      const onDelete = vi.fn();
      const handle = openPicker({ anchor: makeAnchor(), onInsert, onDelete });
      await flush();

      const input = typeSearch(handle, '');
      input.value = '';
      click(getRows(handle)[1].querySelector('.delete-btn'));
      await flush();

      expect(onInsert).not.toHaveBeenCalled();
      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(onDelete).toHaveBeenCalledWith(snippets[1]);
      expect(getNames(handle)).toEqual(['Signature', 'Closing']);
      const stored = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(stored.map((s) => s.id)).toEqual(['1', '3']);

      // Delete remaining rows -> empty state
      click(getRows(handle)[0].querySelector('.delete-btn'));
      await flush();
      click(getRows(handle)[0].querySelector('.delete-btn'));
      await flush();
      expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No snippets saved');
    });

    it('deleting the last match while searching shows no matching snippets', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      typeSearch(handle, 'signature');
      click(getRows(handle)[0].querySelector('.delete-btn'));
      await flush();
      expect(getNames(handle)).toEqual([]);
      expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No matching snippets');
    });

    it('handles onInsert missing gracefully', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor() });
      await flush();
      expect(() => click(getRows(handle)[0])).not.toThrow();
      expect(handle.isOpen()).toBe(false);
    });
  });

  describe('open: close behavior and cleanup', () => {
    it('closes on Escape and stops propagation', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();

      const bodyListener = vi.fn();
      document.body.addEventListener('keydown', bodyListener);
      const input = getShadow(handle).querySelector('.search-input');
      pressEscape(input);

      expect(handle.isOpen()).toBe(false);
      expect(getHosts()).toHaveLength(0);
      expect(bodyListener).not.toHaveBeenCalled();
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
    });

    it('closes on click outside but not on click inside or the opening click', async () => {
      await seedStorage(makeSnippets());
      const anchor = makeAnchor();
      const handle = openPicker({ anchor, onInsert: vi.fn() });

      // Before the deferred listener is armed, outside clicks do not close.
      click(document.body);
      expect(handle.isOpen()).toBe(true);

      await flush();
      expect(handle.isOpen()).toBe(true);

      // Click inside shadow DOM does not close.
      click(getShadow(handle).querySelector('.search-input'));
      expect(handle.isOpen()).toBe(true);
      click(handle.host);
      expect(handle.isOpen()).toBe(true);

      click(document.body);
      expect(handle.isOpen()).toBe(false);
      expect(getHosts()).toHaveLength(0);
    });

    it('close is idempotent and removes listeners exactly once', async () => {
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      handle.close();
      handle.close();
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
      expect(handle.isOpen()).toBe(false);
    });

    it('closing before the deferred click listener is armed adds no outside listener', async () => {
      const doc = document;
      const addSpy = vi.spyOn(doc, 'addEventListener');
      const removeSpy = vi.spyOn(doc, 'removeEventListener');

      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      handle.close();
      await flush();

      const clickAdds = addSpy.mock.calls.filter(([type]) => type === 'click');
      const clickRemoves = removeSpy.mock.calls.filter(([type]) => type === 'click');
      expect(clickAdds).toHaveLength(0);
      expect(clickRemoves).toHaveLength(0);
      expect(handle.isOpen()).toBe(false);
    });

    it('repeated open/close cycles leave no duplicate document or storage listeners', async () => {
      await seedStorage(makeSnippets());
      const doc = document;
      const addSpy = vi.spyOn(doc, 'addEventListener');
      const removeSpy = vi.spyOn(doc, 'removeEventListener');

      for (let i = 0; i < 3; i += 1) {
        const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
        await flush();
        if (i % 2 === 0) {
          pressEscape(getShadow(handle).querySelector('.search-input'));
        } else {
          click(document.body);
        }
        expect(handle.isOpen()).toBe(false);
      }

      for (const type of ['click', 'keydown']) {
        const adds = addSpy.mock.calls.filter(([t]) => t === type).length;
        const removes = removeSpy.mock.calls.filter(([t]) => t === type).length;
        expect(adds).toBeGreaterThan(0);
        expect(removes).toBe(adds);
      }
      expect(chrome.storage.onChanged.addListener).toHaveBeenCalledTimes(3);
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(3);
      expect(getHosts()).toHaveLength(0);
    });
  });

  describe('open: storage updates, refresh, fallback', () => {
    it('updates list live when chrome.storage changes snippets', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      expect(getNames(handle)).toHaveLength(3);

      await chrome.storage.local.set({
        snippets: [{ id: '9', name: 'New snippet', content: 'Fresh body' }]
      });
      expect(getNames(handle)).toEqual(['New snippet']);

      await chrome.storage.local.remove(['snippets']);
      expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No snippets saved');
    });

    it('ignores storage changes for unrelated keys and preserves active search', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      typeSearch(handle, 'note');

      await chrome.storage.local.set({ otherKey: 123 });
      expect(getNames(handle)).toEqual(['Escalation note']);

      await chrome.storage.local.set({
        snippets: makeSnippets().concat([
          { id: '4', name: 'Note two', content: 'More text' }
        ])
      });
      expect(getNames(handle)).toEqual(['Escalation note', 'Note two']);
      expect(getShadow(handle).querySelector('.search-input').value).toBe('note');
    });

    it('does not react to storage changes after close', async () => {
      await seedStorage(makeSnippets());
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      handle.close();

      await expect(chrome.storage.local.set({
        snippets: [{ id: 'x', name: 'Later', content: 'x' }]
      })).resolves.toBeUndefined();
      expect(getHosts()).toHaveLength(0);
      expect(chrome.storage.onChanged.hasListener).toBeDefined();
    });

    it('refresh reloads snippets from storage', async () => {
      let data = { snippets: makeSnippets() };
      const storage = {
        get(keys, callback) {
          callback({ snippets: data.snippets });
        },
        set(payload, callback) {
          data = payload;
          if (callback) callback();
        }
      };
      const handle = openPicker({
        anchor: makeAnchor(),
        onInsert: vi.fn(),
        storage
      });
      await flush();
      expect(getNames(handle)).toHaveLength(3);

      data = { snippets: [{ id: '7', name: 'Refreshed', content: 'Reloaded' }] };
      await handle.refresh();
      expect(getNames(handle)).toEqual(['Refreshed']);

      handle.close();
      const afterClose = await handle.refresh();
      expect(afterClose).toEqual([]);
      expect(getHosts()).toHaveLength(0);
    });

    it('falls back cleanly when chrome.storage.onChanged is unavailable', async () => {
      await seedStorage(makeSnippets());
      const originalAdd = chrome.storage.onChanged.addListener;
      chrome.storage.onChanged.addListener = undefined;
      try {
        const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
        await flush();
        expect(getNames(handle)).toHaveLength(3);
        expect(() => handle.close()).not.toThrow();
        expect(handle.isOpen()).toBe(false);
      } finally {
        chrome.storage.onChanged.addListener = originalAdd;
      }
    });

    it('falls back cleanly when chrome storage is completely unavailable', async () => {
      const originalChrome = globalThis.chrome;
      try {
        globalThis.chrome = undefined;
        const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
        await flush();
        expect(handle.shadowRoot.querySelector('.empty').textContent).toBe('No snippets saved');
        expect(handle.isOpen()).toBe(true);
        handle.close();
        expect(handle.isOpen()).toBe(false);
      } finally {
        globalThis.chrome = originalChrome;
      }
    });
  });

  describe('security: snippet content rendered as text only', () => {
    it('renders HTML-like names and content as text, not elements', async () => {
      const maliciousName = '<img src=x onerror="window.__pwned=1">';
      const maliciousContent = '<script>window.__pwned=2</script><b>bold</b>';
      await seedStorage([
        { id: 'x', name: maliciousName, content: maliciousContent, favorite: true }
      ]);
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();

      const shadow = getShadow(handle);
      expect(shadow.querySelector('img')).toBeNull();
      expect(shadow.querySelector('script')).toBeNull();
      expect(shadow.querySelector('b')).toBeNull();
      expect(shadow.querySelector('.snippet-name').textContent).toBe(maliciousName);
      expect(shadow.querySelector('.snippet-preview').textContent).toBe(maliciousContent);
      expect(window.__pwned).toBeUndefined();
      expect(document.body.querySelector('img')).toBeNull();
    });

    it('uses textContent for names on re-render after search', async () => {
      await seedStorage([
        { id: 'x', name: '<svg onload=alert(1)>', content: 'plain <i>text</i>' }
      ]);
      const handle = openPicker({ anchor: makeAnchor(), onInsert: vi.fn() });
      await flush();
      typeSearch(handle, 'plain');
      const shadow = getShadow(handle);
      expect(shadow.querySelector('svg')).toBeNull();
      expect(shadow.querySelector('i')).toBeNull();
      expect(shadow.querySelector('.snippet-name').textContent).toBe('<svg onload=alert(1)>');
    });
  });
});
