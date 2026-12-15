/**
 * MD-SN Snippet Picker
 * --------------------
 * Standalone snippet picker with search, favorites, live storage updates and
 * shadow-DOM isolation. Used by the modal editor toolbar (Wave 2b) and future
 * snippet UI integrations.
 *
 * Storage shape: chrome.storage.local["snippets"] = [
 *   { id: string, name: string, content: string, favorite?: boolean }
 * ]
 *
 * Exposed global: MdSnSnippets
 */
(function (global) {
  'use strict';

  const DEFAULT_STORAGE_KEY = 'snippets';
  const DROPDOWN_WIDTH = 330;
  const DROPDOWN_HEIGHT = 280;

  function resolveLocalStorage(storage) {
    if (storage && typeof storage.get === 'function') return storage;
    if (storage && storage.local && typeof storage.local.get === 'function') {
      return storage.local;
    }
    const chromeApi = global.chrome;
    if (chromeApi && chromeApi.storage && chromeApi.storage.local &&
        typeof chromeApi.storage.local.get === 'function') {
      return chromeApi.storage.local;
    }
    return null;
  }

  function resolveStorageChangeApi(storage) {
    const chromeApi = global.chrome;
    if (chromeApi && chromeApi.storage && chromeApi.storage.onChanged &&
        typeof chromeApi.storage.onChanged.addListener === 'function') {
      return chromeApi.storage.onChanged;
    }
    if (storage && storage.onChanged &&
        typeof storage.onChanged.addListener === 'function') {
      return storage.onChanged;
    }
    return null;
  }

  /**
   * Filter snippets by case-insensitive substring on name and content.
   * Preserves original order. Invalid input returns [].
   */
  function filterSnippets(snippets, options) {
    if (!Array.isArray(snippets)) return [];
    const opts = options && typeof options === 'object' ? options : {};
    const query = typeof opts.query === 'string' ? opts.query.trim().toLowerCase() : '';
    const favoritesOnly = opts.favoritesOnly === true;

    return snippets.filter(function (snippet) {
      if (!snippet || typeof snippet !== 'object') return false;
      if (favoritesOnly && snippet.favorite !== true) return false;
      if (!query) return true;
      const name = typeof snippet.name === 'string' ? snippet.name.toLowerCase() : '';
      const content = typeof snippet.content === 'string' ? snippet.content.toLowerCase() : '';
      return name.indexOf(query) !== -1 || content.indexOf(query) !== -1;
    });
  }

  /**
   * Return a new array with the matching snippet's favorite flag toggled.
   * Input array and snippet objects are never mutated.
   */
  function toggleFavorite(snippets, id) {
    if (!Array.isArray(snippets)) return [];
    return snippets.map(function (snippet) {
      if (!snippet || typeof snippet !== 'object') return snippet;
      if (snippet.id === id) {
        return Object.assign({}, snippet, { favorite: snippet.favorite !== true });
      }
      return Object.assign({}, snippet);
    });
  }

  /**
   * Load snippets from chrome.storage.local. Supports callback- and
   * Promise-style storage implementations. Resolves [] on failure.
   */
  function loadSnippets(storage) {
    const store = resolveLocalStorage(storage);
    if (!store) return Promise.resolve([]);

    return new Promise(function (resolve) {
      let settled = false;
      function finish(result) {
        if (settled) return;
        settled = true;
        const list = result && Array.isArray(result[DEFAULT_STORAGE_KEY])
          ? result[DEFAULT_STORAGE_KEY]
          : [];
        resolve(list);
      }

      try {
        const maybePromise = store.get([DEFAULT_STORAGE_KEY], function (result) {
          finish(result);
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(finish, function () { finish(null); });
        }
      } catch (_error) {
        finish(null);
      }
    });
  }

  /**
   * Save snippets to chrome.storage.local. Supports callback- and
   * Promise-style storage implementations.
   */
  function saveSnippets(snippets, storage) {
    const store = resolveLocalStorage(storage);
    if (!store || typeof store.set !== 'function') return Promise.resolve();
    const list = Array.isArray(snippets) ? snippets : [];
    const payload = {};
    payload[DEFAULT_STORAGE_KEY] = list;

    return new Promise(function (resolve) {
      let settled = false;
      function finish() {
        if (settled) return;
        settled = true;
        resolve();
      }

      try {
        const maybePromise = store.set(payload, finish);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(finish, finish);
        }
      } catch (_error) {
        finish();
      }
    });
  }

  function getDocument(options, anchor) {
    if (options && options.document && options.document.body) {
      return options.document;
    }
    if (anchor && anchor.ownerDocument && anchor.ownerDocument.body) {
      return anchor.ownerDocument;
    }
    if (global.document) return global.document;
    return null;
  }

  function getRect(anchor) {
    if (anchor && typeof anchor.getBoundingClientRect === 'function') {
      const rect = anchor.getBoundingClientRect();
      if (rect) {
        return {
          top: typeof rect.top === 'number' ? rect.top : 0,
          bottom: typeof rect.bottom === 'number' ? rect.bottom : 0,
          left: typeof rect.left === 'number' ? rect.left : 0
        };
      }
    }
    return { top: 0, bottom: 0, left: 0 };
  }

  function buildStyles() {
    return [
      '.dropdown {',
      '  position: fixed;',
      '  box-sizing: border-box;',
      '  width: ' + DROPDOWN_WIDTH + 'px;',
      '  min-width: ' + DROPDOWN_WIDTH + 'px;',
      '  max-height: ' + DROPDOWN_HEIGHT + 'px;',
      '  display: flex;',
      '  flex-direction: column;',
      '  background: #fff;',
      '  border: 1px solid #ddd;',
      '  border-radius: 6px;',
      '  box-shadow: 0 4px 16px rgba(0,0,0,0.15);',
      '  z-index: 9999999;',
      '  overflow: hidden;',
      '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '  font-size: 13px;',
      '  color: #333;',
      '}',
      '.header {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 6px;',
      '  padding: 8px;',
      '  border-bottom: 1px solid #f0f0f0;',
      '  background: #fff;',
      '}',
      '.search-input {',
      '  width: 100%;',
      '  box-sizing: border-box;',
      '  border: 1px solid #ddd;',
      '  border-radius: 4px;',
      '  padding: 6px 8px;',
      '  font-size: 13px;',
      '  font-family: inherit;',
      '  color: #333;',
      '  background: #fff;',
      '}',
      '.search-input:focus {',
      '  outline: none;',
      '  border-color: #667eea;',
      '}',
      '.filters {',
      '  display: flex;',
      '  gap: 6px;',
      '}',
      '.filter-btn {',
      '  flex: 1;',
      '  border: 1px solid #ddd;',
      '  border-radius: 4px;',
      '  background: #fafafa;',
      '  color: #555;',
      '  font-size: 12px;',
      '  font-family: inherit;',
      '  padding: 4px 8px;',
      '  cursor: pointer;',
      '}',
      '.filter-btn:hover { background: #f0f0f0; color: #333; }',
      '.filter-btn.active {',
      '  background: #eef1ff;',
      '  border-color: #667eea;',
      '  color: #3f51b5;',
      '  font-weight: 600;',
      '}',
      '.list {',
      '  overflow-y: auto;',
      '  flex: 1;',
      '  min-height: 0;',
      '}',
      '.item {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 6px;',
      '  padding: 8px 12px;',
      '  cursor: pointer;',
      '  border-bottom: 1px solid #f0f0f0;',
      '}',
      '.item:last-child { border-bottom: none; }',
      '.item:hover { background: #f5f5f5; }',
      '.item-text {',
      '  flex: 1;',
      '  min-width: 0;',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 2px;',
      '}',
      '.snippet-name {',
      '  font-weight: 500;',
      '  color: #333;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.snippet-preview {',
      '  font-size: 11px;',
      '  color: #888;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.favorite-btn, .delete-btn {',
      '  background: none;',
      '  border: none;',
      '  cursor: pointer;',
      '  font-size: 15px;',
      '  padding: 2px 5px;',
      '  border-radius: 3px;',
      '  line-height: 1;',
      '  flex-shrink: 0;',
      '}',
      '.favorite-btn { color: #b0b0b0; }',
      '.favorite-btn.active { color: #f5a623; }',
      '.favorite-btn:hover { background: #fdf3dc; }',
      '.delete-btn { color: #e53935; }',
      '.delete-btn:hover { background: #fdecea; }',
      '.empty {',
      '  padding: 12px;',
      '  font-size: 13px;',
      '  color: #999;',
      '  font-style: italic;',
      '  text-align: center;',
      '}'
    ].join('\n');
  }

  /**
   * Open the snippet picker anchored to an element.
   *
   * @param {object} options
   * @param {Element} options.anchor
   * @param {Function} options.onInsert       (content, snippet) => void
   * @param {Function} [options.onDelete]     (snippet) => void
   * @param {object} [options.storage]        default chrome.storage.local
   * @param {Document} [options.document]     default anchor.ownerDocument
   */
  function open(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const anchor = opts.anchor || null;
    const onInsert = typeof opts.onInsert === 'function' ? opts.onInsert : null;
    const onDelete = typeof opts.onDelete === 'function' ? opts.onDelete : null;
    const storage = opts.storage;
    const doc = getDocument(opts, anchor);

    if (!doc) {
      throw new Error('MdSnSnippets.open requires a document');
    }

    let closed = false;
    let allSnippets = [];
    let query = '';
    let favoritesOnly = false;
    let outsideListener = null;
    let keydownListener = null;
    let storageListener = null;
    let armTimer = null;
    let storageChangeApi = null;

    const host = doc.createElement('div');
    host.className = 'md-sn-snippets-host';
    host.setAttribute('data-md-sn', 'snippet-picker');

    const shadow = host.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = buildStyles();

    const dropdown = doc.createElement('div');
    dropdown.className = 'dropdown';

    // Header: search + filter tabs
    const header = doc.createElement('div');
    header.className = 'header';

    const searchInput = doc.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'search-input';
    searchInput.placeholder = 'Search snippets...';
    searchInput.setAttribute('autofocus', '');
    searchInput.setAttribute('aria-label', 'Search snippets');

    const filters = doc.createElement('div');
    filters.className = 'filters';

    const allBtn = doc.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'filter-btn filter-all active';
    allBtn.textContent = 'All';
    allBtn.setAttribute('aria-pressed', 'true');

    const favFilterBtn = doc.createElement('button');
    favFilterBtn.type = 'button';
    favFilterBtn.className = 'filter-btn filter-favorites';
    favFilterBtn.textContent = '★ Favorites';
    favFilterBtn.setAttribute('aria-pressed', 'false');

    filters.appendChild(allBtn);
    filters.appendChild(favFilterBtn);
    header.appendChild(searchInput);
    header.appendChild(filters);

    const listEl = doc.createElement('div');
    listEl.className = 'list';

    dropdown.appendChild(header);
    dropdown.appendChild(listEl);

    // Position: fixed below anchor, flip upward near viewport bottom, clamp left.
    const win = doc.defaultView || global.window || null;
    const rect = getRect(anchor);
    const viewportHeight = win && typeof win.innerHeight === 'number' ? win.innerHeight : 0;
    const viewportWidth = win && typeof win.innerWidth === 'number' ? win.innerWidth : 0;
    const top = (rect.bottom + DROPDOWN_HEIGHT > viewportHeight)
      ? Math.max(4, rect.top - DROPDOWN_HEIGHT)
      : rect.bottom + 4;
    const left = Math.max(4, Math.min(rect.left, viewportWidth - DROPDOWN_WIDTH));
    dropdown.style.top = top + 'px';
    dropdown.style.left = left + 'px';

    shadow.appendChild(style);
    shadow.appendChild(dropdown);
    doc.body.appendChild(host);

    function updateFilterButtons() {
      if (favoritesOnly) {
        allBtn.classList.remove('active');
        favFilterBtn.classList.add('active');
        allBtn.setAttribute('aria-pressed', 'false');
        favFilterBtn.setAttribute('aria-pressed', 'true');
      } else {
        favFilterBtn.classList.remove('active');
        allBtn.classList.add('active');
        allBtn.setAttribute('aria-pressed', 'true');
        favFilterBtn.setAttribute('aria-pressed', 'false');
      }
    }

    function firstLinePreview(content) {
      if (typeof content !== 'string') return '';
      const line = content.split(/\r?\n/)[0].trim();
      if (!line) return '';
      return line.length > 80 ? line.slice(0, 80) + '…' : line;
    }

    function makeSnippetItem(snippet) {
      const item = doc.createElement('div');
      item.className = 'item';
      item.setAttribute('role', 'option');
      item.tabIndex = 0;

      const textEl = doc.createElement('div');
      textEl.className = 'item-text';

      const nameEl = doc.createElement('div');
      nameEl.className = 'snippet-name';
      nameEl.textContent = snippet.name || snippet.title || 'Snippet';
      textEl.appendChild(nameEl);

      const previewText = firstLinePreview(snippet.content);
      if (previewText) {
        const previewEl = doc.createElement('div');
        previewEl.className = 'snippet-preview';
        previewEl.textContent = previewText;
        textEl.appendChild(previewEl);
      }

      const isFav = snippet.favorite === true;

      const favBtn = doc.createElement('button');
      favBtn.type = 'button';
      favBtn.className = 'favorite-btn' + (isFav ? ' active' : '');
      favBtn.textContent = isFav ? '★' : '☆';
      favBtn.title = isFav ? 'Remove from favorites' : 'Add to favorites';
      favBtn.setAttribute('aria-label', favBtn.title);
      favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');

      const delBtn = doc.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'delete-btn';
      delBtn.textContent = '🗑';
      delBtn.title = 'Delete snippet';
      delBtn.setAttribute('aria-label', 'Delete snippet');

      item.appendChild(textEl);
      item.appendChild(favBtn);
      item.appendChild(delBtn);

      item.addEventListener('click', function (event) {
        event.stopPropagation();
        if (closed) return;
        try {
          if (onInsert) onInsert(snippet.content, snippet);
        } finally {
          close();
        }
      });

      favBtn.addEventListener('click', function (event) {
        event.stopPropagation();
        event.preventDefault();
        if (closed) return;
        const updated = toggleFavorite(allSnippets, snippet.id);
        allSnippets = updated;
        renderList();
        saveSnippets(updated, storage);
      });

      delBtn.addEventListener('click', function (event) {
        event.stopPropagation();
        event.preventDefault();
        if (closed) return;
        const updated = allSnippets.filter(function (entry) {
          return entry && entry.id !== snippet.id;
        });
        allSnippets = updated;
        renderList();
        saveSnippets(updated, storage);
        if (onDelete) {
          try {
            onDelete(snippet);
          } catch (_error) {
            // ignore callback errors so the picker stays usable
          }
        }
      });

      return item;
    }

    function renderList() {
      if (closed) return;
      const filtered = filterSnippets(allSnippets, {
        query: query,
        favoritesOnly: favoritesOnly
      });

      while (listEl.firstChild) {
        listEl.removeChild(listEl.firstChild);
      }

      if (filtered.length === 0) {
        const emptyEl = doc.createElement('div');
        emptyEl.className = 'empty';
        emptyEl.textContent = allSnippets.length === 0
          ? 'No snippets saved'
          : 'No matching snippets';
        listEl.appendChild(emptyEl);
        return;
      }

      for (let i = 0; i < filtered.length; i += 1) {
        listEl.appendChild(makeSnippetItem(filtered[i]));
      }
    }

    function close() {
      if (closed) return;
      closed = true;

      if (armTimer !== null) {
        clearTimeout(armTimer);
        armTimer = null;
      }
      if (outsideListener) {
        doc.removeEventListener('click', outsideListener, true);
        outsideListener = null;
      }
      if (keydownListener) {
        doc.removeEventListener('keydown', keydownListener, true);
        keydownListener = null;
      }
      if (storageListener && storageChangeApi) {
        try {
          storageChangeApi.removeListener(storageListener);
        } catch (_error) {
          // ignore
        }
      }
      storageListener = null;
      storageChangeApi = null;

      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    }

    searchInput.addEventListener('input', function () {
      query = searchInput.value || '';
      renderList();
    });

    allBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      if (favoritesOnly) {
        favoritesOnly = false;
        updateFilterButtons();
        renderList();
      }
    });

    favFilterBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      if (!favoritesOnly) {
        favoritesOnly = true;
        updateFilterButtons();
        renderList();
      }
    });

    // Escape closes regardless of focus location inside shadow root.
    keydownListener = function (event) {
      if (closed) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        close();
      }
    };
    doc.addEventListener('keydown', keydownListener, true);

    // Close on outside click; deferred so the opening click does not close it.
    armTimer = setTimeout(function () {
      armTimer = null;
      if (closed) return;
      outsideListener = function (event) {
        if (closed) return;
        let path = null;
        if (event && typeof event.composedPath === 'function') {
          try {
            path = event.composedPath();
          } catch (_error) {
            path = null;
          }
        }
        if (path && path.indexOf(host) !== -1) return;
        if (!path && event && event.target && host.contains(event.target)) return;
        close();
      };
      doc.addEventListener('click', outsideListener, true);
    }, 0);

    // Live storage updates; fallback silently when unavailable.
    storageChangeApi = resolveStorageChangeApi(storage);
    if (storageChangeApi) {
      storageListener = function (changes, areaName) {
        if (closed) return;
        if (areaName && areaName !== 'local') return;
        if (!changes || !Object.prototype.hasOwnProperty.call(changes, DEFAULT_STORAGE_KEY)) {
          return;
        }
        const change = changes[DEFAULT_STORAGE_KEY];
        const newValue = change ? change.newValue : undefined;
        allSnippets = Array.isArray(newValue) ? newValue : [];
        renderList();
      };
      try {
        storageChangeApi.addListener(storageListener);
      } catch (_error) {
        storageListener = null;
        storageChangeApi = null;
      }
    }

    function refresh() {
      if (closed) return Promise.resolve([]);
      return loadSnippets(storage).then(function (list) {
        if (closed) return allSnippets;
        allSnippets = list;
        renderList();
        return allSnippets;
      });
    }

    function isOpen() {
      return !closed && host.isConnected !== false;
    }

    // Initial empty render, then load from storage.
    renderList();
    try {
      searchInput.focus();
    } catch (_error) {
      // focus is best-effort
    }
    refresh();

    return {
      close: close,
      refresh: refresh,
      isOpen: isOpen,
      host: host,
      shadowRoot: shadow,
      dropdown: dropdown
    };
  }

  const api = {
    DEFAULT_STORAGE_KEY: DEFAULT_STORAGE_KEY,
    filterSnippets: filterSnippets,
    toggleFavorite: toggleFavorite,
    loadSnippets: loadSnippets,
    saveSnippets: saveSnippets,
    open: open
  };

  global.MdSnSnippets = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
