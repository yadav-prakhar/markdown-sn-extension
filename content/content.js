// Content script for ServiceNow integration
// Composition root: discovers journal fields, wires toolbars, the modal editor,
// in-page pickers, draft repository persistence and post tracking.
(function() {
  'use strict';

  // Skip if already initialized in this frame
  if (window.__mdSnInitialized) return;
  window.__mdSnInitialized = true;

  console.log('MD-SN: Content script loaded in frame:', window.location.href);

  const BUTTON_CLASS = 'md-sn-convert-btn';
  const TOOLBAR_CLASS = 'md-sn-toolbar';
  const DRAFT_BADGE_CLASS = 'md-sn-draft-badge';

  const DRAFT_KEY_PREFIX = (typeof MdSnDraftProtocol !== 'undefined' && MdSnDraftProtocol.KEY_PREFIX)
    ? MdSnDraftProtocol.KEY_PREFIX
    : 'mdsn.drafts.v1.';

  const DRAFT_ACTIONS = (typeof MdSnModal !== 'undefined' && MdSnModal.DRAFT_ACTIONS)
    ? MdSnModal.DRAFT_ACTIONS
    : Object.freeze({
        GET: 'mdsn.draft.get',
        SAVE: 'mdsn.draft.save',
        APPLIED: 'mdsn.draft.applied',
        POSTED: 'mdsn.draft.posted',
        DISCARDED: 'mdsn.draft.discarded',
        FINGERPRINT: 'mdsn.draft.fingerprint'
      });

  const SHADOW_TOOLBAR_STYLES = `
    .md-sn-toolbar {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      margin: 4px 0 12px 4px;
      pointer-events: auto;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .md-sn-convert-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      padding: 0 !important;
      background: transparent;
      border: none;
      cursor: pointer;
      opacity: 0.8;
      overflow: hidden;
    }
    .md-sn-convert-btn img {
      width: 30px;
      height: 30px;
      display: block;
      margin: 0 !important;
    }
    .md-sn-convert-btn:hover { opacity: 1; }
    .md-sn-convert-btn:active { opacity: 0.6; }
    .md-sn-preview-btn,
    .md-sn-alert-picker-btn,
    .md-sn-restore-btn,
    .md-sn-snippets-btn,
    .md-sn-cheatsheet-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 4px 5px !important;
      background: transparent;
      border: none;
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      opacity: 0.8;
    }
    .md-sn-preview-btn:hover,
    .md-sn-alert-picker-btn:hover,
    .md-sn-restore-btn:hover,
    .md-sn-snippets-btn:hover,
    .md-sn-cheatsheet-btn:hover { opacity: 1; }
    .md-sn-preview-btn:active,
    .md-sn-alert-picker-btn:active,
    .md-sn-restore-btn:active,
    .md-sn-snippets-btn:active,
    .md-sn-cheatsheet-btn:active { opacity: 0.6; }
    .md-sn-draft-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px 8px !important;
      border: 1px solid #0066cc;
      border-radius: 999px;
      background: #e8f0fe;
      color: #0052a3;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.4;
      cursor: pointer;
      white-space: nowrap;
      opacity: 1;
    }
    .md-sn-draft-badge:hover { background: #d6e6fd; }
    .md-sn-draft-badge.md-sn-draft-badge-posted {
      border-color: #e65100;
      background: #fff3e0;
      color: #a33b00;
    }
    .md-sn-draft-badge[data-md-sn-confirm="true"] {
      border-color: #c62828;
      background: #ff5252;
      color: #ffffff;
    }
  `;

  // Custom alert types state
  let customAlerts = {};
  let builtInAlerts = {};

  // Snippets state
  let snippets = [];

  // Cheatsheet data
  const CHEATSHEET = [
    { category: 'Text Formatting', items: [
      { label: '**bold**', insert: '**bold**' },
      { label: '*italic*', insert: '*italic*' },
      { label: '~~strikethrough~~', insert: '~~strikethrough~~' },
      { label: '==highlight==', insert: '==highlight==' },
      { label: '***bold italic***', insert: '***bold italic***' },
    ]},
    { category: 'Headers', items: [
      { label: '# H1', insert: '# Heading 1' },
      { label: '## H2', insert: '## Heading 2' },
      { label: '### H3', insert: '### Heading 3' },
    ]},
    { category: 'Lists', items: [
      { label: '- Unordered list', insert: '- Item 1\n- Item 2\n- Item 3' },
      { label: '1. Ordered list', insert: '1. Item 1\n2. Item 2\n3. Item 3' },
    ]},
    { category: 'Code', items: [
      { label: '`inline code`', insert: '`code`' },
      { label: '``` code block ```', insert: '```\ncode here\n```' },
    ]},
    { category: 'Links & Images', items: [
      { label: '[link text](url)', insert: '[link text](https://example.com)' },
      { label: '![alt text](url)', insert: '![alt text](https://example.com/image.png)' },
    ]},
    { category: 'Blockquotes & Rules', items: [
      { label: '> blockquote', insert: '> blockquote text' },
      { label: '--- horizontal rule', insert: '---' },
    ]},
    { category: 'Tables', items: [
      { label: '| table |', insert: '| Column 1 | Column 2 |\n|----------|----------|\n| Cell 1   | Cell 2   |' },
    ]},
    { category: 'Alerts', items: [
      { label: '> [!NOTE]', insert: '> [!NOTE]\n> ' },
      { label: '> [!WARNING]', insert: '> [!WARNING]\n> ' },
      { label: '> [!IMPORTANT]', insert: '> [!IMPORTANT]\n> ' },
      { label: '> [!SUCCESS]', insert: '> [!SUCCESS]\n> ' },
      { label: '> [!CAUTION]', insert: '> [!CAUTION]\n> ' },
    ]},
  ];

  // Undo state: stores original markdown before in-place conversion/apply
  const originalMarkdowns = new WeakMap();

  // Enhanced field entries keyed by element
  // { element, adapter, toolbar, host, isolated, shadowRoot, currentDraftRecord,
  //   currentDraftKey, badgeSignature, postWatcher, supportsAutoClear, ... }
  const enhancedEntries = new Map();

  let discoveryHandle = null;
  let badgeRefreshTimer = null;

  // ==================== Small utilities ====================

  function normalizeText(value) {
    if (value == null) return '';
    return String(value).replace(/\r\n?/g, '\n');
  }

  function errorMessage(error) {
    if (!error) return 'Unknown error';
    return error.message ? error.message : String(error);
  }

  function clamp(value, min, max) {
    const n = Number.isFinite(value) ? Math.trunc(value) : min;
    return Math.max(min, Math.min(n, max));
  }

  function debounce(fn, delay) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
  }

  function isAdapterLike(value) {
    return !!(value && typeof value === 'object' &&
      value.element && value.element.nodeType === 1 &&
      typeof value.read === 'function' &&
      typeof value.write === 'function');
  }

  // ==================== Storage loaders ====================

  // Load custom alerts from storage
  function loadCustomAlerts() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['customAlertTypes'], (result) => {
        customAlerts = (result && result.customAlertTypes) || {};
        console.log('MD-SN: Loaded custom alerts:', Object.keys(customAlerts).length);
        resolve();
      });
    });
  }

  // Load snippets from storage
  function loadSnippets() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['snippets'], (result) => {
        snippets = (result && result.snippets) || [];
        resolve();
      });
    });
  }

  // Listen for storage changes
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes) return;
    if (changes.customAlertTypes) {
      customAlerts = changes.customAlertTypes.newValue || {};
      console.log('MD-SN: Custom alerts updated:', Object.keys(customAlerts).length);
    }
    if (changes.snippets) {
      snippets = changes.snippets.newValue || [];
    }
    const changedKeys = Object.keys(changes);
    if (changedKeys.some(key => key.indexOf(DRAFT_KEY_PREFIX) === 0)) {
      scheduleDraftBadgeRefresh();
    }
  });

  // ==================== Journal field detection ====================

  // Delegates to the canonical discovery module while retaining the legacy
  // "already enhanced" guard.
  function isJournalField(element) {
    if (!element || element.nodeType !== 1) return false;
    if (element.dataset && element.dataset.mdSnEnhanced) return false;
    if (typeof MdSnJournalDiscovery !== 'undefined' && MdSnJournalDiscovery.isJournalField) {
      return MdSnJournalDiscovery.isJournalField(element);
    }
    if (typeof MdSnJournalAdapters !== 'undefined' && MdSnJournalAdapters.createAdapter) {
      return MdSnJournalAdapters.createAdapter(element) !== null;
    }
    return false;
  }

  // Strip on* event handlers and javascript: URIs from HTML (delegates to the
  // allowlist DOM sanitizer when available).
  function sanitizeHtml(html) {
    if (typeof MdSnSanitizer !== 'undefined' && MdSnSanitizer && typeof MdSnSanitizer.sanitizeHtml === 'function') {
      return MdSnSanitizer.sanitizeHtml(html);
    }
    if (typeof html !== 'string') return '';
    let sanitized = html.replace(/\s+on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi, '');
    sanitized = sanitized.replace(/(href|src)\s*=\s*["']?\s*javascript:/gi, '$1="');
    return sanitized;
  }

  // ==================== Adapter resolution ====================

  function createLegacyTextareaAdapter(element) {
    return {
      kind: 'textarea',
      element,
      get fieldName() {
        if (typeof MdSnJournalAdapters !== 'undefined' && MdSnJournalAdapters.resolveFieldName) {
          try { return MdSnJournalAdapters.resolveFieldName(element); } catch (_) { /* ignore */ }
        }
        return 'journal';
      },
      get root() {
        if (typeof element.getRootNode === 'function') {
          try { return element.getRootNode() || element.ownerDocument || document; } catch (_) { /* ignore */ }
        }
        return element.ownerDocument || document;
      },
      capabilities: { selection: true, persistentDraft: true, postDetection: true },
      read() {
        return normalizeText(element.value == null ? '' : element.value);
      },
      write(text) {
        const value = normalizeText(text);
        try {
          const win = (element.ownerDocument && element.ownerDocument.defaultView) || window;
          const Ctor = (win && win.HTMLTextAreaElement) ||
            (typeof HTMLTextAreaElement !== 'undefined' ? HTMLTextAreaElement : null);
          let setter = null;
          if (Ctor && Ctor.prototype) {
            const descriptor = Object.getOwnPropertyDescriptor(Ctor.prototype, 'value');
            if (descriptor && typeof descriptor.set === 'function') setter = descriptor.set;
          }
          if (setter) setter.call(element, value);
          else element.value = value;

          const originalOnChange = typeof element.onchange === 'function' ? element.onchange : null;
          let onChangeInvoked = false;
          let wrapped = null;
          if (originalOnChange) {
            wrapped = function() {
              onChangeInvoked = true;
              return originalOnChange.apply(this, arguments);
            };
            element.onchange = wrapped;
          }
          try {
            const EventCtor = (win && win.Event) || Event;
            ['input', 'change', 'keyup'].forEach((type) => {
              try { element.dispatchEvent(new EventCtor(type, { bubbles: true })); } catch (_) { /* ignore */ }
            });
          } finally {
            if (wrapped && element.onchange === wrapped) element.onchange = originalOnChange;
          }
          if (originalOnChange && !onChangeInvoked) {
            try { originalOnChange.call(element, { type: 'change', target: element }); } catch (_) { /* ignore */ }
          }
          return { ok: true };
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      },
      insert(text) {
        try {
          const current = String(element.value == null ? '' : element.value);
          const start = clamp(element.selectionStart, 0, current.length);
          const end = clamp(element.selectionEnd == null ? start : element.selectionEnd, start, current.length);
          const next = current.slice(0, start) + normalizeText(text) + current.slice(end);
          const res = this.write(next);
          if (res.ok && typeof element.setSelectionRange === 'function') {
            try {
              const caret = start + normalizeText(text).length;
              element.setSelectionRange(caret, caret);
            } catch (_) { /* ignore */ }
          }
          return res;
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      },
      toolbarPlacement() {
        const wrapper = element.parentNode;
        if (!wrapper || typeof wrapper.insertBefore !== 'function') {
          return { parent: null, before: null };
        }
        const doc = element.ownerDocument || document;
        const isDocRoot = wrapper === doc.body || wrapper === doc.documentElement;
        if (!isDocRoot && wrapper.parentNode && typeof wrapper.parentNode.insertBefore === 'function') {
          return { parent: wrapper.parentNode, before: wrapper.nextSibling || null };
        }
        return { parent: wrapper, before: element.nextSibling || null };
      },
      getSelection() {
        const start = element.selectionStart;
        const end = element.selectionEnd;
        if (typeof start !== 'number' || typeof end !== 'number') return null;
        return { start, end };
      },
      setSelection(start, end) {
        try {
          if (typeof element.setSelectionRange !== 'function') return { ok: false, error: 'setSelectionRange unavailable' };
          const len = String(element.value == null ? '' : element.value).length;
          const s = clamp(start, 0, len);
          const e = clamp(end == null ? s : end, s, len);
          element.setSelectionRange(s, e);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      }
    };
  }

  /**
   * Resolve an adapter from an adapter-like object or a DOM element.
   * Enhance entries own the freshest adapter instance for their element.
   */
  function getAdapter(target) {
    if (!target) return null;
    if (isAdapterLike(target)) {
      const entry = enhancedEntries.get(target.element);
      if (entry && entry.adapter) return entry.adapter;
      return target;
    }
    if (target.nodeType === 1) {
      const entry = enhancedEntries.get(target);
      if (entry && entry.adapter) return entry.adapter;
      if (typeof MdSnJournalAdapters !== 'undefined' && MdSnJournalAdapters.createAdapter) {
        let adapter = null;
        try { adapter = MdSnJournalAdapters.createAdapter(target); } catch (_) { adapter = null; }
        if (adapter) return adapter;
      }
      if (String(target.tagName || '').toLowerCase() === 'textarea') {
        return createLegacyTextareaAdapter(target);
      }
    }
    return null;
  }

  function resolveEntry(target) {
    if (!target || typeof target !== 'object') return null;
    if (target.element && target.adapter && target.toolbar &&
        enhancedEntries.get(target.element) === target) {
      return target;
    }
    if (target.nodeType === 1) {
      return enhancedEntries.get(target) || null;
    }
    const adapter = getAdapter(target);
    if (adapter && adapter.element) {
      return enhancedEntries.get(adapter.element) || null;
    }
    return null;
  }

  function resolveEntryContext(adapterOrElement) {
    const adapter = getAdapter(adapterOrElement);
    if (!adapter) {
      return { adapter: null, identity: null, key: null, persist: false };
    }
    let identity = null;
    try {
      if (typeof MdSnJournalContext !== 'undefined' && MdSnJournalContext.resolveIdentity) {
        identity = MdSnJournalContext.resolveIdentity(adapter);
      }
    } catch (_) {
      identity = null;
    }
    let persist = false;
    let key = null;
    try {
      if (identity && typeof MdSnJournalContext !== 'undefined' && MdSnJournalContext.shouldPersist) {
        persist = !!MdSnJournalContext.shouldPersist(identity);
      }
      if (persist && typeof MdSnDraftProtocol !== 'undefined' && MdSnDraftProtocol.makeKey) {
        key = MdSnDraftProtocol.makeKey(identity);
      }
    } catch (_) {
      persist = false;
      key = null;
    }
    return { adapter, identity, key, persist };
  }

  // ==================== Draft repository transport ====================

  function draftRequest(message) {
    return new Promise((resolve) => {
      if (!message) { resolve(undefined); return; }
      const runtime = (typeof chrome !== 'undefined' && chrome.runtime) || null;
      if (!runtime || typeof runtime.sendMessage !== 'function') {
        resolve(undefined);
        return;
      }
      let settled = false;
      const finish = (response) => {
        if (settled) return;
        settled = true;
        resolve(response);
      };
      try {
        const ret = runtime.sendMessage(message, (response) => {
          try {
            if (runtime.lastError) {
              // No listener / repository unavailable — treat as absent.
              finish(undefined);
              return;
            }
          } catch (_) { /* ignore */ }
          finish(response);
        });
        if (ret && typeof ret.then === 'function') {
          ret.then(finish, () => finish(undefined));
        }
      } catch (_) {
        finish(undefined);
      }
    });
  }

  async function getDraftRecord(key) {
    if (!key) return null;
    const res = await draftRequest({ action: DRAFT_ACTIONS.GET, key });
    if (res && res.status === 'ok') return res.record || null;
    return null;
  }

  function saveDraftRecord(key, record, baseEpoch) {
    const message = { action: DRAFT_ACTIONS.SAVE, key, record };
    if (baseEpoch !== undefined) message.baseEpoch = baseEpoch;
    return draftRequest(message);
  }

  function markDraftApplied(key, baseEpoch, outputHash, outputLength, editorRevision) {
    return draftRequest({
      action: DRAFT_ACTIONS.APPLIED,
      key,
      baseEpoch,
      outputHash,
      outputLength,
      editorRevision
    });
  }

  function markDraftPosted(key, baseEpoch) {
    const message = { action: DRAFT_ACTIONS.POSTED, key };
    if (baseEpoch !== undefined) message.baseEpoch = baseEpoch;
    return draftRequest(message);
  }

  function fallbackFingerprint(text) {
    const value = String(text == null ? '' : text);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193 ^ value.length;
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const hex = (v) => (v >>> 0).toString(16).padStart(8, '0');
    return 'fallback:' + hex(h1) + hex(h2);
  }

  async function fingerprintText(text) {
    const res = await draftRequest({ action: DRAFT_ACTIONS.FINGERPRINT, text: String(text == null ? '' : text) });
    if (res && res.status === 'ok' && typeof res.fingerprint === 'string') {
      return res.fingerprint;
    }
    return fallbackFingerprint(text);
  }

  function createFreshRecord(ctx, content, writerId, existingRecord) {
    const protocol = MdSnDraftProtocol;
    const record = protocol.createRecord(ctx.identity, {
      content,
      selection: { start: 0, end: 0 },
      writerId,
      now: Date.now()
    });
    if (existingRecord && protocol.isTombstone(existingRecord)) {
      if (!Number.isInteger(record.epoch) || record.epoch <= existingRecord.epoch) {
        record.epoch = existingRecord.epoch + 1;
      }
    }
    return record;
  }

  // Save content as an active draft record (markEdited for active records so
  // revision increments and lastApplied is retained; fresh record for tombstones).
  async function upsertDraftContent(ctx, content, writerId) {
    const protocol = MdSnDraftProtocol;
    if (!ctx || !ctx.persist || !ctx.key || !protocol) return null;
    const existing = await getDraftRecord(ctx.key);
    let record;
    let baseEpoch;
    if (existing && protocol.isActive(existing)) {
      try {
        record = protocol.markEdited(existing, {
          content,
          selection: { start: 0, end: 0 },
          now: Date.now(),
          writerId
        });
        baseEpoch = existing.epoch;
      } catch (_) {
        record = createFreshRecord(ctx, content, writerId, existing);
        baseEpoch = existing.epoch;
      }
    } else if (existing && protocol.isTombstone(existing)) {
      record = createFreshRecord(ctx, content, writerId, existing);
      baseEpoch = existing.epoch;
    } else {
      record = createFreshRecord(ctx, content, writerId, null);
    }
    const res = await saveDraftRecord(ctx.key, record, baseEpoch);
    if (res && res.status === 'ok') {
      return res.record || record;
    }
    return null;
  }

  // ==================== Centralized writer ====================

  /**
   * Write text through the journal adapter and verify the normalized read-back.
   * Stores originalMarkdown (when supplied) keyed by element for in-page Restore.
   * Returns { ok, verified, error? }.
   */
  function writeJournalValue(adapterOrElement, text, options) {
    const opts = options || {};
    const adapter = getAdapter(adapterOrElement);
    if (!adapter) {
      return { ok: false, verified: false, error: 'Journal field adapter unavailable' };
    }
    const element = adapter.element || (adapterOrElement && adapterOrElement.nodeType === 1 ? adapterOrElement : null);
    if (opts.originalMarkdown !== undefined && element) {
      originalMarkdowns.set(element, opts.originalMarkdown);
    }
    let writeRes;
    try {
      writeRes = adapter.write(text);
    } catch (error) {
      return { ok: false, verified: false, error: errorMessage(error) };
    }
    if (writeRes && writeRes.ok === false) {
      return { ok: false, verified: false, error: writeRes.error || 'Write failed' };
    }
    let actual;
    try {
      actual = normalizeText(adapter.read());
    } catch (error) {
      return { ok: false, verified: false, error: errorMessage(error) };
    }
    const expected = normalizeText(text);
    let verified = actual === expected;
    if (!verified && adapter.kind === 'contenteditable' && adapter.element &&
        typeof adapter.element.textContent === 'string') {
      // innerText is layout-dependent (notably in test DOMs it may drop
      // newlines). The direct DOM write path sets textContent, so verify that
      // exact normalized value as a fallback for contenteditable fields.
      verified = normalizeText(adapter.element.textContent) === expected;
    }
    if (!verified) {
      return { ok: false, verified: false, error: 'Field value did not match after write' };
    }
    return { ok: true, verified: true };
  }

  // ==================== Button factories ====================

  function preventFocusSteal(btn) {
    btn.addEventListener('mousedown', (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
    });
  }

  // Create convert button (existing behavior)
  function createConvertButton() {
    const btn = document.createElement('button');
    btn.className = BUTTON_CLASS;
    let iconUrl = 'icons/Icon.svg';
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
        iconUrl = chrome.runtime.getURL('icons/Icon.svg');
      }
    } catch (_) { /* ignore */ }
    btn.innerHTML = `<img src="${iconUrl}" alt="Convert Markdown">`;
    btn.title = 'Convert Markdown to ServiceNow format';
    btn.type = 'button';
    return btn;
  }

  function createPreviewButton() {
    const btn = document.createElement('button');
    btn.className = 'md-sn-preview-btn';
    btn.textContent = '👁';
    btn.title = 'Preview rendered output';
    btn.type = 'button';
    return btn;
  }

  function createAlertPickerButton() {
    const btn = document.createElement('button');
    btn.className = 'md-sn-alert-picker-btn';
    btn.textContent = '🔖';
    btn.title = 'Insert alert type';
    btn.type = 'button';
    return btn;
  }

  function createRestoreButton() {
    const btn = document.createElement('button');
    btn.className = 'md-sn-restore-btn';
    btn.textContent = '↩️';
    btn.title = 'Restore original markdown';
    btn.type = 'button';
    return btn;
  }

  function createSnippetsButton() {
    const btn = document.createElement('button');
    btn.className = 'md-sn-snippets-btn';
    btn.textContent = '📋';
    btn.title = 'Insert snippet';
    btn.type = 'button';
    return btn;
  }

  function createCheatsheetButton() {
    const btn = document.createElement('button');
    btn.className = 'md-sn-cheatsheet-btn';
    btn.textContent = '?';
    btn.title = 'Markdown cheatsheet';
    btn.type = 'button';
    return btn;
  }

  function createDraftBadgeButton() {
    const btn = document.createElement('button');
    btn.className = DRAFT_BADGE_CLASS;
    btn.textContent = 'Draft';
    btn.title = 'Open saved draft';
    btn.type = 'button';
    btn.style.display = 'none';
    return btn;
  }

  function findToolbarElement(toolbar) {
    if (!toolbar) return null;
    if (toolbar.classList && toolbar.classList.contains(TOOLBAR_CLASS)) return toolbar;
    if (typeof toolbar.querySelector === 'function') {
      try {
        if (toolbar.querySelector(`.${TOOLBAR_CLASS}`)) return toolbar.querySelector(`.${TOOLBAR_CLASS}`);
      } catch (_) { /* ignore */ }
    }
    if (toolbar.shadowRoot && typeof toolbar.shadowRoot.querySelector === 'function') {
      try { return toolbar.shadowRoot.querySelector(`.${TOOLBAR_CLASS}`); } catch (_) { /* ignore */ }
    }
    return toolbar;
  }

  function showRestoreButton(toolbar) {
    const root = findToolbarElement(toolbar);
    if (!root || typeof root.querySelector !== 'function') return;
    const btn = root.querySelector('.md-sn-restore-btn');
    if (btn) btn.style.display = 'inline-flex';
  }

  function hideRestoreButton(toolbar) {
    const root = findToolbarElement(toolbar);
    if (!root || typeof root.querySelector !== 'function') return;
    const btn = root.querySelector('.md-sn-restore-btn');
    if (btn) btn.style.display = 'none';
  }

  // ==================== Toolbar ====================

  function createToolbar(target) {
    const toolbar = document.createElement('div');
    toolbar.className = TOOLBAR_CLASS;
    toolbar.setAttribute('data-md-sn', 'toolbar');

    // Button 1: Convert
    const convertBtn = createConvertButton();
    convertBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      convertTextarea(target, toolbar);
    });

    // Button 2: Preview / Editor modal
    const previewBtn = createPreviewButton();
    previewBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPreviewModal(target, toolbar);
    });

    // Button 3: Alert Picker
    const alertBtn = createAlertPickerButton();
    alertBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openAlertPicker(target, alertBtn);
    });

    // Button 4: Snippets
    const snippetsBtn = createSnippetsButton();
    snippetsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSnippetPicker(target, snippetsBtn);
    });

    // Button 5: Restore (hidden initially)
    const restoreBtn = createRestoreButton();
    restoreBtn.style.display = 'none';
    restoreBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      restoreMarkdown(target, toolbar);
    });

    // Button 6: Cheatsheet
    const cheatsheetBtn = createCheatsheetButton();
    cheatsheetBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCheatsheet(target, cheatsheetBtn);
    });

    // Button 7: Draft badge (hidden until an active draft exists)
    const draftBadge = createDraftBadgeButton();
    draftBadge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleDraftBadgeClick(target, toolbar, draftBadge);
    });

    [convertBtn, previewBtn, alertBtn, snippetsBtn, restoreBtn, cheatsheetBtn].forEach((btn) => {
      preventFocusSteal(btn);
    });

    toolbar.appendChild(convertBtn);
    toolbar.appendChild(previewBtn);
    toolbar.appendChild(alertBtn);
    toolbar.appendChild(snippetsBtn);
    toolbar.appendChild(restoreBtn);
    toolbar.appendChild(cheatsheetBtn);
    toolbar.appendChild(draftBadge);

    return toolbar;
  }

  // ==================== Convert & Restore ====================

  // Persist applied draft state after an in-page convert (persisted identities only).
  async function persistAppliedDraftAfterConvert(adapter, originalMarkdown, output) {
    const ctx = resolveEntryContext(adapter);
    if (!ctx.persist || !ctx.key) return;
    const entry = enhancedEntries.get(ctx.adapter.element) || null;
    try {
      const saved = await upsertDraftContent(ctx, originalMarkdown, 'content-convert');
      if (!saved) {
        console.warn('MD-SN: Draft could not be saved for applied conversion');
        if (entry) await refreshDraftBadge(entry);
        return;
      }
      const outputHash = await fingerprintText(output);
      const res = await markDraftApplied(
        ctx.key,
        saved.epoch,
        outputHash,
        output.length,
        saved.revision
      );
      if (res && res.status === 'ok') {
        if (entry) entry.lastAppliedRecord = res.record || null;
        if (entry) await refreshDraftBadge(entry);
      } else {
        console.warn('MD-SN: Could not mark draft applied', res && res.error);
        if (entry) await refreshDraftBadge(entry);
      }
    } catch (error) {
      console.warn('MD-SN: Draft persistence failed after conversion', error);
      if (entry) {
        try { await refreshDraftBadge(entry); } catch (_) { /* ignore */ }
      }
    }
  }

  // Transition a stored draft back to 'draft' state after in-page Restore.
  async function persistRestoredDraft(adapter, originalMarkdown) {
    const ctx = resolveEntryContext(adapter);
    if (!ctx.persist || !ctx.key) return;
    const entry = enhancedEntries.get(ctx.adapter.element) || null;
    try {
      await upsertDraftContent(ctx, originalMarkdown, 'content-restore');
      if (entry) await refreshDraftBadge(entry);
    } catch (error) {
      console.warn('MD-SN: Could not update draft after restore', error);
    }
  }

  // Convert markdown in textarea/adapter (toolbar ref needed to show restore button)
  function convertTextarea(target, toolbar) {
    const adapter = getAdapter(target);
    if (!adapter) {
      showNotification('Journal field unavailable', 'error');
      return { ok: false };
    }
    const original = adapter.read();
    const text = original.trim();
    if (!text) {
      showNotification('No text to convert', 'error');
      return { ok: false };
    }

    try {
      // Use the library directly (injected via manifest)
      if (typeof markdownServicenow === 'undefined') {
        console.error('MD-SN: Library not loaded');
        showNotification('Library not loaded', 'error');
        return { ok: false };
      }

      const result = markdownServicenow.convertMarkdownToServiceNow(text, { customAlerts });
      const writeRes = writeJournalValue(adapter, result, {
        originalMarkdown: original,
        reason: 'convert'
      });
      if (!writeRes.ok) {
        showNotification('Conversion error: ' + (writeRes.error || 'Write failed'), 'error');
        return { ok: false, error: writeRes.error };
      }

      // Show restore button if toolbar ref available
      if (toolbar) showRestoreButton(toolbar);

      // Persist applied draft state without blocking the conversion UI
      persistAppliedDraftAfterConvert(adapter, original, result).catch(() => {});

      showNotification('Converted successfully!', 'success');
      console.log('MD-SN: Conversion complete');
      return { ok: true, result };
    } catch (error) {
      console.error('MD-SN: Conversion error', error);
      showNotification('Conversion error: ' + errorMessage(error), 'error');
      return { ok: false, error: errorMessage(error) };
    }
  }

  function restoreMarkdown(target, toolbar) {
    const adapter = getAdapter(target);
    if (!adapter) return false;
    const element = adapter.element;
    const original = originalMarkdowns.get(element);
    if (original === undefined) return false;
    const res = writeJournalValue(adapter, original, { reason: 'restore' });
    if (!res.ok) {
      showNotification('Restore error: ' + (res.error || 'Write failed'), 'error');
      return false;
    }
    originalMarkdowns.delete(element);
    const entry = enhancedEntries.get(element) || null;
    hideRestoreButton(toolbar || (entry && entry.toolbar));
    showNotification('Markdown restored', 'success');
    persistRestoredDraft(adapter, original).catch(() => {});
    return true;
  }

  // ==================== Notifications ====================

  // Show inline notification
  function showNotification(message, type = 'success') {
    const existing = document.querySelector('.md-sn-notification');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    const notification = document.createElement('div');
    notification.className = `md-sn-notification md-sn-notification-${type}`;
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => {
      notification.classList.add('md-sn-notification-hide');
      setTimeout(() => {
        if (notification.parentNode) notification.parentNode.removeChild(notification);
      }, 300);
    }, 2000);
  }

  // ==================== Preview / Editor Modal ====================

  function openPreviewModal(target, toolbar) {
    const adapter = getAdapter(target);
    if (!adapter) {
      showNotification('Journal field unavailable', 'error');
      return null;
    }
    if (typeof MdSnModal === 'undefined' || !MdSnModal || typeof MdSnModal.open !== 'function') {
      showNotification('Editor modal is not available', 'error');
      return null;
    }
    const element = adapter.element;
    const entry = enhancedEntries.get(element) || null;
    const trigger = (toolbar && toolbar.querySelector && toolbar.querySelector('.md-sn-preview-btn')) ||
      (element && typeof element.focus === 'function' ? null : null);

    try {
      return MdSnModal.open({
        adapter,
        trigger: trigger || element,
        toolbar,
        customAlerts,
        showNotification,
        markdownServicenow: typeof markdownServicenow !== 'undefined' ? markdownServicenow : null,
        applyField: async (markdown, converted) => {
          const res = writeJournalValue(adapter, converted, {
            originalMarkdown: markdown,
            reason: 'apply'
          });
          if (!res.ok) {
            return { ok: false, error: res.error || 'Write failed' };
          }
          if (toolbar) showRestoreButton(toolbar);
          if (entry) {
            try { await refreshDraftBadge(entry); } catch (_) { /* ignore */ }
          }
          return { ok: true, converted };
        },
        onApply: ({ record }) => {
          if (entry) {
            entry.lastAppliedRecord = record || entry.lastAppliedRecord || null;
            refreshDraftBadge(entry).catch(() => {});
          }
        },
        onClose: ({ reason, applied, discarded, key }) => {
          if (entry) {
            refreshDraftBadge(entry).catch(() => {});
            if (applied) {
              // Re-arm post watcher after Apply; status reflects current field.
              if (entry.element && entry.element.isConnected) armPostWatcher(entry);
            }
            if (discarded) {
              entry.lastAppliedRecord = null;
            }
          }
          if (reason === 'discarded' && key) {
            reportDiscardedDraftKey(key);
          }
        }
      });
    } catch (error) {
      console.error('MD-SN: Could not open editor modal', error);
      showNotification('Could not open editor: ' + errorMessage(error), 'error');
      return null;
    }
  }

  // When a draft is discarded in the modal, hide Restore if it matches this entry.
  function reportDiscardedDraftKey() {
    // Badge refresh is handled via refreshDraftBadge in onClose/storage events.
    scheduleDraftBadgeRefresh();
  }

  // ==================== Draft badge ====================

  function scheduleDraftBadgeRefresh() {
    if (badgeRefreshTimer !== null) return;
    badgeRefreshTimer = setTimeout(() => {
      badgeRefreshTimer = null;
      refreshAllDraftBadges().catch(() => {});
    }, 75);
  }

  async function refreshAllDraftBadges() {
    pruneDetachedEntries();
    const entries = Array.from(enhancedEntries.values());
    await Promise.all(entries.map(entry => refreshDraftBadge(entry).catch(() => {})));
  }

  function getBadgeForEntry(entry) {
    if (!entry || !entry.toolbar) return null;
    try {
      return entry.toolbar.querySelector(`.${DRAFT_BADGE_CLASS}`);
    } catch (_) {
      return null;
    }
  }

  function resetBadgeConfirm(entry, badge) {
    if (entry && entry.confirmTimer !== null) {
      clearTimeout(entry.confirmTimer);
      entry.confirmTimer = null;
    }
    if (badge) {
      delete badge.dataset.mdSnConfirm;
      badge.title = 'Open saved draft';
    }
  }

  function applyBadgeState(entry, record) {
    const badge = getBadgeForEntry(entry);
    if (!badge) return;
    const isActive = !!(record && typeof MdSnDraftProtocol !== 'undefined' &&
      MdSnDraftProtocol.isActive(record) &&
      ((typeof record.content === 'string' && record.content.trim().length > 0) || record.lastApplied));
    if (!isActive) {
      resetBadgeConfirm(entry, badge);
      badge.style.display = 'none';
      badge.textContent = 'Draft';
      badge.classList.remove('md-sn-draft-badge-posted');
      delete badge.dataset.mdSnState;
      return;
    }

    const signature = [
      record.state,
      record.epoch,
      record.revision,
      record.updatedAt,
      record.content,
      entry.currentDraftKey || ''
    ].join('|');
    if (entry.badgeSignature !== signature) {
      resetBadgeConfirm(entry, badge);
      entry.badgeSignature = signature;
    }

    const supportsAutoClear = entry.supportsAutoClear !== false;
    const manualPosted = record.state === 'applied' && !supportsAutoClear;
    badge.style.display = 'inline-flex';
    if (manualPosted) {
      badge.classList.add('md-sn-draft-badge-posted');
      badge.dataset.mdSnState = 'posted-confirm';
      if (badge.dataset.mdSnConfirm === 'true') {
        badge.textContent = 'Confirm clear draft';
        badge.title = 'Click again to confirm this draft was posted';
      } else {
        badge.textContent = 'Posted? Clear draft';
        badge.title = 'ServiceNow did not clear automatically — click to clear this draft once posted';
      }
    } else {
      badge.classList.remove('md-sn-draft-badge-posted');
      badge.dataset.mdSnState = record.state;
      badge.textContent = 'Draft';
      badge.title = 'Open saved draft editor';
    }
  }

  async function refreshDraftBadge(entryOrTarget) {
    let entries;
    if (!entryOrTarget) {
      entries = Array.from(enhancedEntries.values());
    } else {
      const entry = resolveEntry(entryOrTarget);
      if (entry) entries = [entry];
      else {
        // Adapter/element not enhanced yet: attempt a one-off resolve for badge.
        entries = [];
      }
    }
    if (!entries.length) return;

    await Promise.all(entries.map(async (entry) => {
      if (!entry || !entry.toolbar) return;
      if (!entry.element || !entry.element.isConnected) {
        applyBadgeState(entry, null);
        return;
      }
      const ctx = resolveEntryContext(entry.adapter);
      if (!ctx.persist || !ctx.key) {
        entry.currentDraftRecord = null;
        entry.currentDraftKey = null;
        applyBadgeState(entry, null);
        return;
      }
      let record = null;
      try {
        record = await getDraftRecord(ctx.key);
      } catch (_) {
        record = null;
      }
      // Entry may have been pruned while awaiting.
      if (enhancedEntries.get(entry.element) !== entry) return;
      const protocol = MdSnDraftProtocol;
      const active = !!(record && protocol && protocol.isActive(record));
      entry.currentDraftKey = ctx.key;
      entry.currentDraftRecord = active ? record : null;
      if (active && record.state === 'applied') {
        entry.lastAppliedRecord = record;
      }
      applyBadgeState(entry, active ? record : null);
    }));
  }

  async function handleDraftBadgeClick(target, toolbar, badge) {
    const adapter = getAdapter(target);
    const entry = adapter ? enhancedEntries.get(adapter.element) : null;
    const record = entry && entry.currentDraftRecord;
    const supportsAutoClear = !entry || entry.supportsAutoClear !== false;
    if (record && record.state === 'applied' && !supportsAutoClear) {
      if (badge && badge.dataset.mdSnConfirm === 'true') {
        resetBadgeConfirm(entry, badge);
        await confirmClearPostedDraft(entry, record);
        return;
      }
      if (badge) {
        badge.dataset.mdSnConfirm = 'true';
        badge.textContent = 'Confirm clear draft';
        badge.title = 'Click again to confirm this draft was posted';
        if (entry) {
          if (entry.confirmTimer !== null) clearTimeout(entry.confirmTimer);
          entry.confirmTimer = setTimeout(() => {
            entry.confirmTimer = null;
            if (badge && badge.dataset.mdSnConfirm === 'true') {
              resetBadgeConfirm(entry, badge);
              applyBadgeState(entry, entry.currentDraftRecord);
            }
          }, 4000);
        }
      }
      return;
    }
    openPreviewModal(adapter || target, toolbar);
  }

  // Conservative manual "Posted? Clear draft" tombstone path for adapters
  // without auto post detection (contenteditable / unknown UIs).
  async function confirmClearPostedDraft(entryOrTarget, recordOverride) {
    const entry = resolveEntry(entryOrTarget) ||
      (isAdapterLike(entryOrTarget) ? enhancedEntries.get(entryOrTarget.element) || null : null);
    if (!entry) return false;
    const ctx = resolveEntryContext(entry.adapter);
    if (!ctx.persist || !ctx.key) return false;
    let record = recordOverride || entry.currentDraftRecord;
    if (!record) {
      record = await getDraftRecord(ctx.key);
    }
    if (!record || typeof MdSnDraftProtocol === 'undefined' || !MdSnDraftProtocol.isActive(record)) {
      await refreshDraftBadge(entry);
      return false;
    }
    try {
      const res = await markDraftPosted(ctx.key, record.epoch);
      if (res && (res.status === 'ok' || (res.status === 'error' && res.code === 'NOT_FOUND'))) {
        originalMarkdowns.delete(entry.element);
        hideRestoreButton(entry.toolbar);
        entry.lastAppliedRecord = null;
        showNotification('Draft cleared', 'success');
        await refreshDraftBadge(entry);
        return true;
      }
      if (res && res.status === 'conflict') {
        showNotification('Draft changed in another tab — not cleared', 'error');
      } else {
        showNotification('Could not clear draft', 'error');
      }
      await refreshDraftBadge(entry);
      return false;
    } catch (error) {
      console.warn('MD-SN: Could not clear posted draft', error);
      await refreshDraftBadge(entry);
      return false;
    }
  }

  // ==================== Post tracking ====================

  function armPostWatcher(entry) {
    if (!entry || !entry.adapter) return;
    if (typeof MdSnPostTracker === 'undefined' || !MdSnPostTracker || typeof MdSnPostTracker.watch !== 'function') {
      entry.supportsAutoClear = !!(entry.adapter.capabilities && entry.adapter.capabilities.postDetection === true);
      return;
    }
    // Avoid duplicate watchers on the same element.
    if (entry.postWatcher) {
      try { entry.postWatcher.stop(); } catch (_) { /* ignore */ }
      entry.postWatcher = null;
    }
    entry.pendingPost = null;

    const watcher = MdSnPostTracker.watch(entry.adapter, {
      onIntent: (info) => {
        handlePostIntent(entry, info).catch(() => {});
      },
      onPosted: (info) => {
        Promise.resolve(handlePostConfirmed(entry, info))
          .catch(() => {})
          .finally(() => {
            if (enhancedEntries.get(entry.element) === entry &&
                entry.element && entry.element.isConnected) {
              armPostWatcher(entry);
            }
          });
      },
      onRetained: () => {
        entry.pendingPost = null;
        if (enhancedEntries.get(entry.element) === entry &&
            entry.element && entry.element.isConnected) {
          armPostWatcher(entry);
        }
      }
    });
    entry.postWatcher = watcher;
    entry.supportsAutoClear = !!(watcher && watcher.supportsAutoClear);
    // Re-apply badge state in case the capability changed.
    if (entry.currentDraftRecord) applyBadgeState(entry, entry.currentDraftRecord);
  }

  async function handlePostIntent(entry, info) {
    if (!entry) return;
    const token = (entry.postIntentToken || 0) + 1;
    entry.postIntentToken = token;
    const fieldValueBefore = info && typeof info.fieldValueBefore === 'string'
      ? info.fieldValueBefore
      : '';
    const ctx = resolveEntryContext(entry.adapter);
    const pending = {
      token,
      key: ctx.key,
      identity: ctx.identity,
      persist: ctx.persist,
      fieldValueBefore,
      epoch: null,
      revision: null,
      loaded: !ctx.persist
    };
    entry.pendingPost = pending;
    if (!ctx.persist || !ctx.key) return;
    try {
      const record = await getDraftRecord(ctx.key);
      if (entry.pendingPost !== pending) return;
      if (record) {
        pending.epoch = record.epoch;
        pending.revision = record.revision;
      }
      pending.loaded = true;
    } catch (_) {
      pending.loaded = true;
    }
  }

  function clearInPageRestore(entry) {
    if (!entry) return;
    originalMarkdowns.delete(entry.element);
    hideRestoreButton(entry.toolbar);
  }

  /**
   * Validate and clear/tombstone the draft after a confirmed classic post.
   * Exposed for tests / debugging.
   */
  async function handlePostConfirmed(entryOrTarget, info) {
    const entry = resolveEntry(entryOrTarget) ||
      (isAdapterLike(entryOrTarget) ? enhancedEntries.get(entryOrTarget.element) || null : null);
    if (!entry) return { outcome: 'no-entry' };
    const fieldValueBefore = info && typeof info.fieldValueBefore === 'string'
      ? info.fieldValueBefore
      : '';
    const ctx = resolveEntryContext(entry.adapter);
    entry.pendingPost = null;

    let outcome = 'no-record';
    try {
      if (ctx.persist && ctx.key && typeof MdSnDraftProtocol !== 'undefined') {
        const protocol = MdSnDraftProtocol;
        const record = await getDraftRecord(ctx.key);
        if (record && protocol.isActive(record)) {
          const fieldNorm = normalizeText(fieldValueBefore).trim();
          const contentNorm = normalizeText(record.content).trim();
          const rawMatch = fieldNorm.length > 0 && contentNorm === fieldNorm;
          let appliedMatch = false;
          if (record.lastApplied && typeof record.lastApplied.outputHash === 'string' && fieldValueBefore !== '') {
            try {
              const hash = await fingerprintText(fieldValueBefore);
              appliedMatch = typeof hash === 'string' && hash === record.lastApplied.outputHash;
            } catch (_) {
              appliedMatch = false;
            }
          }

          if (record.state === 'applied') {
            if (appliedMatch || rawMatch) {
              const res = await markDraftPosted(ctx.key, record.epoch);
              if (res && (res.status === 'ok' || (res.status === 'error' && res.code === 'NOT_FOUND'))) {
                outcome = 'cleared';
                entry.lastAppliedRecord = null;
              } else if (res && res.status === 'conflict') {
                outcome = 'conflict';
              } else {
                outcome = 'error';
              }
            } else {
              outcome = 'mismatch';
            }
          } else if (record.state === 'draft') {
            if (record.lastApplied && appliedMatch) {
              // Newer edits exist after Apply: preserve the newer draft, clear
              // the stale applied fingerprint.
              const updated = Object.assign({}, record, {
                lastApplied: null,
                updatedAt: Date.now()
              });
              const saved = await saveDraftRecord(ctx.key, updated, record.epoch);
              if (saved && saved.status === 'ok') {
                outcome = 'kept-newer';
                entry.lastAppliedRecord = null;
              } else {
                outcome = 'kept-newer-unsaved';
              }
            } else if (rawMatch) {
              const res = await markDraftPosted(ctx.key, record.epoch);
              if (res && (res.status === 'ok' || (res.status === 'error' && res.code === 'NOT_FOUND'))) {
                outcome = 'cleared';
                entry.lastAppliedRecord = null;
              } else if (res && res.status === 'conflict') {
                outcome = 'conflict';
              } else {
                outcome = 'error';
              }
            } else {
              outcome = 'mismatch';
            }
          } else {
            outcome = 'inactive';
          }
        }
      }
    } catch (error) {
      console.warn('MD-SN: Post confirmation draft cleanup failed', error);
      outcome = 'error';
    }

    // A confirmed post means the field was cleared; drop the in-page undo
    // snapshot and restore affordance regardless of storage outcome.
    clearInPageRestore(entry);

    if (outcome === 'cleared') {
      showNotification('Draft cleared after posting', 'success');
    } else if (outcome === 'kept-newer') {
      showNotification('Posted — newer draft kept', 'success');
    } else if (outcome === 'conflict') {
      showNotification('Draft changed in another tab — not cleared', 'error');
    }

    await refreshDraftBadge(entry).catch(() => {});
    return { outcome };
  }

  // ==================== Alert Picker ====================

  function getSelectionCursor(adapter) {
    let length = 0;
    try {
      length = normalizeText(adapter && typeof adapter.read === 'function' ? adapter.read() : '').length;
    } catch (_) {
      length = 0;
    }
    let sel = null;
    try {
      if (adapter && typeof adapter.getSelection === 'function') sel = adapter.getSelection();
    } catch (_) {
      sel = null;
    }
    if (!sel || typeof sel.start !== 'number') {
      return { start: length, end: length };
    }
    const start = clamp(sel.start, 0, length);
    const end = clamp(sel.end == null ? start : sel.end, start, length);
    return { start, end };
  }

  function openAlertPicker(target, anchorBtn) {
    // Toggle: close dropdown if already open
    const existing = document.querySelector('.md-sn-alert-host');
    if (existing) {
      existing.remove();
      return;
    }

    const adapter = getAdapter(target);
    if (!adapter) return;

    // Save cursor position before field loses focus from click
    const savedCursor = getSelectionCursor(adapter);

    // Shadow host for CSS isolation
    const host = document.createElement('div');
    host.className = 'md-sn-alert-host';
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });

    // Position: fixed, below anchor button; flip upward if near viewport bottom
    const rect = anchorBtn && typeof anchorBtn.getBoundingClientRect === 'function'
      ? anchorBtn.getBoundingClientRect()
      : { top: 0, bottom: 0, left: 0 };
    const DROPDOWN_HEIGHT = 280;
    const top = (rect.bottom + DROPDOWN_HEIGHT > window.innerHeight)
      ? Math.max(4, rect.top - DROPDOWN_HEIGHT)
      : rect.bottom + 4;
    const left = Math.min(rect.left, window.innerWidth - 200);

    // Build merged alert list (built-in + custom overrides)
    const allAlerts = { ...builtInAlerts };
    for (const [name, alert] of Object.entries(customAlerts)) {
      allAlerts[name] = allAlerts[name]
        ? { ...allAlerts[name], ...alert }
        : { ...alert, name };
    }

    const style = document.createElement('style');
    style.textContent = `
      .dropdown {
        position: fixed;
        top: ${top}px;
        left: ${left}px;
        background: #fff;
        border: 1px solid #ddd;
        border-radius: 6px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.15);
        z-index: 9999999;
        min-width: 180px;
        max-height: 280px;
        overflow-y: auto;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      .item {
        display: flex; align-items: center; gap: 8px;
        padding: 8px 12px; cursor: pointer;
        font-size: 13px; color: #333;
        border-bottom: 1px solid #f0f0f0;
      }
      .item:last-child { border-bottom: none; }
      .item:hover { background: #f5f5f5; }
      .emoji { font-size: 16px; min-width: 20px; }
      .name { font-weight: 500; }
    `;

    const dropdown = document.createElement('div');
    dropdown.className = 'dropdown';

    let closeListener;
    for (const [name, alert] of Object.entries(allAlerts)) {
      const item = document.createElement('div');
      item.className = 'item';
      const emojiEl = document.createElement('span');
      emojiEl.className = 'emoji';
      emojiEl.textContent = alert.emoji || '';
      const nameEl = document.createElement('span');
      nameEl.className = 'name';
      nameEl.textContent = alert.displayName || name.toUpperCase();
      item.appendChild(emojiEl);
      item.appendChild(nameEl);

      item.addEventListener('click', (e) => {
        e.stopPropagation();
        insertAlertIntoTextarea(adapter, name, savedCursor);
        host.remove();
        document.removeEventListener('click', closeListener, { capture: true });
      });

      dropdown.appendChild(item);
    }

    shadow.appendChild(style);
    shadow.appendChild(dropdown);

    // Close on click outside (capture phase to catch SN event handling)
    // composedPath() correctly resolves clicks inside the Shadow DOM
    closeListener = (e) => {
      if (!e.composedPath().includes(host)) {
        host.remove();
        document.removeEventListener('click', closeListener, { capture: true });
      }
    };
    // Defer to avoid the triggering click immediately closing the dropdown
    setTimeout(() => document.addEventListener('click', closeListener, { capture: true }), 0);
  }

  function insertTextAtTarget(target, content, savedCursor, options) {
    const adapter = getAdapter(target);
    if (!adapter) return { ok: false, error: 'Journal field adapter unavailable' };
    const opts = options || {};
    const current = adapter.read();
    const cursor = savedCursor || getSelectionCursor(adapter);
    const start = clamp(cursor.start, 0, current.length);
    const end = clamp(cursor.end == null ? start : cursor.end, start, current.length);
    const textBefore = current.substring(0, start);
    const textAfter = current.substring(end);
    const needsNewline = opts.addNewline !== false && textBefore.length > 0 && !textBefore.endsWith('\n');
    const body = normalizeText(content);
    const insertion = (needsNewline ? '\n' : '') + body;
    const next = textBefore + insertion + textAfter;
    const res = adapter.write(next);
    if (!res || res.ok === false) {
      return res || { ok: false, error: 'Write failed' };
    }
    const caret = start + insertion.length;
    try {
      if (typeof adapter.setSelection === 'function') adapter.setSelection(caret, caret);
    } catch (_) { /* ignore */ }
    try {
      if (adapter.element && typeof adapter.element.focus === 'function') adapter.element.focus();
    } catch (_) { /* ignore */ }
    return res;
  }

  function insertAlertIntoTextarea(target, alertName, savedCursor) {
    const syntax = `> [!${String(alertName).toUpperCase()}]\n> `;
    return insertTextAtTarget(target, syntax, savedCursor, { addNewline: true });
  }

  // ==================== Snippet Picker ====================

  function insertSnippetIntoTextarea(target, content, savedCursor) {
    return insertTextAtTarget(target, content, savedCursor, { addNewline: true });
  }

  function openSnippetPicker(target, anchorBtn) {
    // Toggle: close dropdown if already open
    const existing = document.querySelector('.md-sn-snippets-host');
    if (existing) {
      existing.remove();
      return;
    }

    const adapter = getAdapter(target);
    if (!adapter) return;

    // Save cursor position before field loses focus from click
    const savedCursor = getSelectionCursor(adapter);

    // Shadow host for CSS isolation
    const host = document.createElement('div');
    host.className = 'md-sn-snippets-host';
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });

    // Position: fixed, below anchor button; flip upward if near viewport bottom
    const rect = anchorBtn && typeof anchorBtn.getBoundingClientRect === 'function'
      ? anchorBtn.getBoundingClientRect()
      : { top: 0, bottom: 0, left: 0 };
    const DROPDOWN_HEIGHT = 280;
    const top = (rect.bottom + DROPDOWN_HEIGHT > window.innerHeight)
      ? Math.max(4, rect.top - DROPDOWN_HEIGHT)
      : rect.bottom + 4;
    const left = Math.min(rect.left, window.innerWidth - 330);

    const style = document.createElement('style');
    style.textContent = `
      .dropdown {
        position: fixed;
        top: ${top}px;
        left: ${left}px;
        background: #fff;
        border: 1px solid #ddd;
        border-radius: 6px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.15);
        z-index: 9999999;
        min-width: 320px;
        max-height: 280px;
        overflow-y: auto;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      .item {
        display: flex; align-items: center; justify-content: space-between;
        padding: 8px 12px; cursor: pointer;
        font-size: 13px; color: #333;
        border-bottom: 1px solid #f0f0f0;
      }
      .item:last-child { border-bottom: none; }
      .item:hover { background: #f5f5f5; }
      .snippet-name { font-weight: 500; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .delete-btn {
        background: none; border: none; cursor: pointer;
        color: #e53935; font-size: 15px; padding: 2px 5px;
        border-radius: 3px; line-height: 1; flex-shrink: 0; margin-left: 8px;
      }
      .delete-btn:hover { background: #fdecea; }
      .empty {
        padding: 12px; font-size: 13px; color: #999;
        font-style: italic; text-align: center;
      }
      .add-btn {
        display: flex; align-items: center; gap: 6px;
        padding: 8px 12px; cursor: pointer;
        font-size: 13px; color: #666;
        border-top: 1px solid #e8e8e8;
        background: #fafafa;
        border-radius: 0 0 6px 6px;
      }
      .add-btn:hover { background: #f0f0f0; color: #333; }
      .add-form {
        display: none; flex-direction: column; gap: 8px;
        padding: 10px 12px;
        border-top: 1px solid #e8e8e8;
        background: #fafafa;
        border-radius: 0 0 6px 6px;
      }
      .add-form input, .add-form textarea {
        width: 100%; box-sizing: border-box;
        border: 1px solid #ddd; border-radius: 4px;
        padding: 6px 8px; font-size: 12px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        color: #333; background: #fff;
      }
      .add-form input:focus, .add-form textarea:focus {
        outline: none; border-color: #667eea;
      }
      .add-form textarea { resize: vertical; min-height: 60px; max-height: 120px; }
      .add-form-row { display: flex; gap: 6px; }
      .add-form .save-btn {
        flex: 1; padding: 5px 10px; border: none; border-radius: 4px;
        background: #667eea; color: #fff; cursor: pointer; font-size: 12px;
      }
      .add-form .save-btn:hover { background: #5a6fd8; }
      .add-form .cancel-btn {
        flex: 1; padding: 5px 10px; border: none; border-radius: 4px;
        background: #e0e0e0; color: #555; cursor: pointer; font-size: 12px;
      }
      .add-form .cancel-btn:hover { background: #ccc; }
      .add-form .error { border-color: #e74c3c !important; }
    `;

    const dropdown = document.createElement('div');
    dropdown.className = 'dropdown';

    let closeListener;

    function makeSnippetItem(snippet) {
      const item = document.createElement('div');
      item.className = 'item';

      const nameEl = document.createElement('span');
      nameEl.className = 'snippet-name';
      nameEl.textContent = snippet.name || snippet.title || 'Snippet';

      const delBtn = document.createElement('button');
      delBtn.className = 'delete-btn';
      delBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M9 3v1H4v2h1v13a2 2 0 002 2h10a2 2 0 002-2V6h1V4h-5V3H9zm0 5h2v9H9V8zm4 0h2v9h-2V8z"/></svg>';
      delBtn.title = 'Delete snippet';

      item.appendChild(nameEl);
      item.appendChild(delBtn);

      item.addEventListener('click', (e) => {
        e.stopPropagation();
        insertSnippetIntoTextarea(adapter, snippet.content, savedCursor);
        host.remove();
        document.removeEventListener('click', closeListener, { capture: true });
      });

      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        chrome.storage.local.get(['snippets'], (res) => {
          const updated = ((res && res.snippets) || []).filter(s => s.id !== snippet.id);
          chrome.storage.local.set({ snippets: updated }, () => {
            item.remove();
            const remaining = dropdown.querySelectorAll('.item');
            if (remaining.length === 0) {
              const emptyEl = document.createElement('div');
              emptyEl.className = 'empty';
              emptyEl.textContent = 'No snippets saved';
              dropdown.insertBefore(emptyEl, addBtn);
            }
          });
        });
      });

      return item;
    }

    if (snippets.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'empty';
      emptyEl.textContent = 'No snippets saved';
      dropdown.appendChild(emptyEl);
    } else {
      for (const snippet of snippets) {
        dropdown.appendChild(makeSnippetItem(snippet));
      }
    }

    // Add new snippet section
    const addBtn = document.createElement('div');
    addBtn.className = 'add-btn';
    addBtn.innerHTML = '<span>＋</span><span>Add new snippet</span>';

    const addForm = document.createElement('div');
    addForm.className = 'add-form';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Snippet name...';
    nameInput.maxLength = 40;

    const contentInput = document.createElement('textarea');
    contentInput.placeholder = 'Snippet content...';
    try { contentInput.value = adapter.read(); } catch (_) { contentInput.value = ''; }

    const formRow = document.createElement('div');
    formRow.className = 'add-form-row';

    const saveBtn = document.createElement('button');
    saveBtn.className = 'save-btn';
    saveBtn.textContent = 'Save';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'cancel-btn';
    cancelBtn.textContent = 'Cancel';

    formRow.appendChild(saveBtn);
    formRow.appendChild(cancelBtn);
    addForm.appendChild(nameInput);
    addForm.appendChild(contentInput);
    addForm.appendChild(formRow);

    dropdown.appendChild(addBtn);
    dropdown.appendChild(addForm);

    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      addBtn.style.display = 'none';
      addForm.style.display = 'flex';
      nameInput.focus();
    });

    cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      addForm.style.display = 'none';
      addBtn.style.display = '';
      nameInput.value = '';
      nameInput.classList.remove('error');
    });

    saveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.classList.add('error');
        nameInput.focus();
        return;
      }
      const content = contentInput.value;
      const newSnippet = { id: Date.now().toString(), name, content };

      chrome.storage.local.get(['snippets'], (result) => {
        const updated = (result && result.snippets) || [];
        updated.push(newSnippet);
        chrome.storage.local.set({ snippets: updated }, () => {
          // Remove empty state if present
          const emptyEl = dropdown.querySelector('.empty');
          if (emptyEl) emptyEl.remove();

          // Add new item to list before the add section
          dropdown.insertBefore(makeSnippetItem(newSnippet), addBtn);

          // Reset form, show add button.
          // Intentionally keep picker open so user can immediately insert the new snippet.
          addForm.style.display = 'none';
          addBtn.style.display = '';
          nameInput.value = '';
          nameInput.classList.remove('error');
        });
      });
    });

    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveBtn.click();
      if (e.key === 'Escape') cancelBtn.click();
    });

    shadow.appendChild(style);
    shadow.appendChild(dropdown);

    // Close on click outside
    closeListener = (e) => {
      if (!e.composedPath().includes(host)) {
        host.remove();
        document.removeEventListener('click', closeListener, { capture: true });
      }
    };
    setTimeout(() => document.addEventListener('click', closeListener, { capture: true }), 0);
  }

  // ==================== Cheatsheet Panel ====================

  function openCheatsheet(target, anchorBtn) {
    // Toggle: close panel if already open
    const existing = document.querySelector('.md-sn-cheatsheet-host');
    if (existing) {
      existing.remove();
      return;
    }

    const adapter = getAdapter(target);
    if (!adapter) return;

    // Save cursor position before field loses focus from click
    const savedCursor = getSelectionCursor(adapter);

    // Shadow host for CSS isolation
    const host = document.createElement('div');
    host.className = 'md-sn-cheatsheet-host';
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });

    // Position: fixed, below anchor button; flip upward if near viewport bottom
    const rect = anchorBtn && typeof anchorBtn.getBoundingClientRect === 'function'
      ? anchorBtn.getBoundingClientRect()
      : { top: 0, bottom: 0, left: 0 };
    const PANEL_HEIGHT = 420;
    const top = (rect.bottom + PANEL_HEIGHT > window.innerHeight)
      ? Math.max(4, rect.top - PANEL_HEIGHT)
      : rect.bottom + 4;
    const left = Math.min(rect.left, window.innerWidth - 320);

    const style = document.createElement('style');
    style.textContent = `
      .panel {
        position: fixed;
        top: ${top}px;
        left: ${left}px;
        background: #fff;
        border: 1px solid #ddd;
        border-radius: 8px;
        box-shadow: 0 4px 20px rgba(0,0,0,0.15);
        z-index: 9999999;
        width: 300px;
        max-height: 420px;
        display: flex;
        flex-direction: column;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      .panel-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 8px 12px;
        border-bottom: 1px solid #eee;
        background: #f8f8f8;
        border-radius: 8px 8px 0 0;
        flex-shrink: 0;
      }
      .panel-header span {
        font-size: 12px; font-weight: 600; color: #555;
        text-transform: uppercase; letter-spacing: 0.5px;
      }
      .close-btn {
        background: none; border: none; cursor: pointer;
        font-size: 14px; color: #999; padding: 0 2px; line-height: 1;
      }
      .close-btn:hover { color: #333; }
      .panel-body { overflow-y: auto; flex: 1; padding: 4px 0; }
      .category-header {
        padding: 6px 12px 3px;
        font-size: 10px; font-weight: 600; color: #999;
        text-transform: uppercase; letter-spacing: 0.5px;
      }
      .item {
        padding: 5px 12px; cursor: pointer;
        border-bottom: 1px solid #f5f5f5;
      }
      .item:last-of-type { border-bottom: none; }
      .item:hover { background: #f0f7ff; }
      .item-code {
        font-family: 'SF Mono', Consolas, 'Courier New', monospace;
        font-size: 12px; color: #333;
      }
    `;

    const panel = document.createElement('div');
    panel.className = 'panel';

    // Header
    const panelHeader = document.createElement('div');
    panelHeader.className = 'panel-header';
    const headerSpan = document.createElement('span');
    headerSpan.textContent = 'Markdown Cheatsheet';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'close-btn';
    closeBtn.textContent = '✕';
    panelHeader.appendChild(headerSpan);
    panelHeader.appendChild(closeBtn);

    // Body
    const panelBody = document.createElement('div');
    panelBody.className = 'panel-body';

    let closeListener;
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        host.remove();
        document.removeEventListener('keydown', onEsc);
        document.removeEventListener('click', closeListener, { capture: true });
      }
    };

    for (const section of CHEATSHEET) {
      const catHeader = document.createElement('div');
      catHeader.className = 'category-header';
      catHeader.textContent = section.category;
      panelBody.appendChild(catHeader);

      for (const cheatItem of section.items) {
        const itemEl = document.createElement('div');
        itemEl.className = 'item';
        const codeEl = document.createElement('span');
        codeEl.className = 'item-code';
        codeEl.textContent = cheatItem.label;
        itemEl.appendChild(codeEl);

        itemEl.addEventListener('click', (e) => {
          e.stopPropagation();
          insertSnippetIntoTextarea(adapter, cheatItem.insert, savedCursor);
          host.remove();
          document.removeEventListener('keydown', onEsc);
          document.removeEventListener('click', closeListener, { capture: true });
        });

        panelBody.appendChild(itemEl);
      }
    }

    panel.appendChild(panelHeader);
    panel.appendChild(panelBody);
    shadow.appendChild(style);
    shadow.appendChild(panel);

    // Close helpers
    closeListener = (e) => {
      if (!e.composedPath().includes(host)) {
        host.remove();
        document.removeEventListener('keydown', onEsc);
        document.removeEventListener('click', closeListener, { capture: true });
      }
    };

    closeBtn.addEventListener('click', () => {
      host.remove();
      document.removeEventListener('keydown', onEsc);
      document.removeEventListener('click', closeListener, { capture: true });
    });

    document.addEventListener('keydown', onEsc);
    setTimeout(() => document.addEventListener('click', closeListener, { capture: true }), 0);
  }

  // ==================== Field discovery & injection ====================

  function isEntryToolbarConnected(entry) {
    if (!entry || !entry.toolbar) return false;
    if (entry.isolated) {
      return !!(entry.host && entry.host.isConnected && entry.toolbar.isConnected);
    }
    return !!entry.toolbar.isConnected;
  }

  function pruneEntry(entry) {
    if (!entry) return;
    if (entry.confirmTimer !== null) {
      clearTimeout(entry.confirmTimer);
      entry.confirmTimer = null;
    }
    if (entry.postWatcher) {
      try { entry.postWatcher.stop(); } catch (_) { /* ignore */ }
      entry.postWatcher = null;
    }
    try {
      if (entry.toolbar && typeof MdSnJournalToolbar !== 'undefined') {
        MdSnJournalToolbar.remove(entry.toolbar);
      }
    } catch (_) { /* ignore */ }
    try {
      if (entry.adapter && typeof MdSnJournalToolbar !== 'undefined' && MdSnJournalToolbar.markEnhanced) {
        MdSnJournalToolbar.markEnhanced(entry.adapter, false);
      }
    } catch (_) { /* ignore */ }
    enhancedEntries.delete(entry.element);
    originalMarkdowns.delete(entry.element);
  }

  function pruneDetachedEntries() {
    for (const entry of Array.from(enhancedEntries.values())) {
      if (!entry.element || !entry.element.isConnected) {
        pruneEntry(entry);
      }
    }
  }

  function enhanceAdapter(adapter) {
    if (!adapter || !adapter.element) return null;
    const element = adapter.element;
    const existing = enhancedEntries.get(element);
    if (existing) {
      if (!element.isConnected) {
        pruneEntry(existing);
        return null;
      }
      existing.adapter = adapter;
      if (isEntryToolbarConnected(existing)) {
        return existing;
      }
      // ServiceNow rerendered and removed our toolbar: re-inject / recover.
      try {
        if (typeof MdSnJournalToolbar !== 'undefined') {
          MdSnJournalToolbar.remove(existing.toolbar);
        }
      } catch (_) { /* ignore */ }
      let res;
      try {
        res = typeof MdSnJournalToolbar !== 'undefined'
          ? MdSnJournalToolbar.inject(existing.toolbar, adapter, { stylesText: SHADOW_TOOLBAR_STYLES })
          : { inserted: false, reason: 'toolbar-module-missing' };
      } catch (error) {
        res = { inserted: false, reason: 'insert-failed', error: errorMessage(error) };
      }
      if (!res || !res.inserted) {
        return existing;
      }
      existing.host = res.host || existing.toolbar;
      existing.isolated = !!res.isolated;
      existing.shadowRoot = res.shadowRoot || null;
      try {
        if (typeof MdSnJournalToolbar !== 'undefined') MdSnJournalToolbar.markEnhanced(adapter);
      } catch (_) { /* ignore */ }
      refreshDraftBadge(existing).catch(() => {});
      return existing;
    }

    // Externally pre-marked elements are left alone (legacy behavior).
    if (element.dataset && element.dataset.mdSnEnhanced) return null;

    const toolbar = createToolbar(adapter);
    let injectRes;
    try {
      injectRes = typeof MdSnJournalToolbar !== 'undefined'
        ? MdSnJournalToolbar.inject(toolbar, adapter, { stylesText: SHADOW_TOOLBAR_STYLES })
        : { inserted: false, reason: 'toolbar-module-missing' };
    } catch (error) {
      injectRes = { inserted: false, reason: 'insert-failed', error: errorMessage(error) };
    }
    if (!injectRes || !injectRes.inserted) {
      console.warn('MD-SN: Could not inject toolbar', injectRes && (injectRes.reason || injectRes.error));
      return null;
    }

    // Only mark enhanced after insertion succeeds.
    try {
      if (typeof MdSnJournalToolbar !== 'undefined') MdSnJournalToolbar.markEnhanced(adapter);
    } catch (_) { /* ignore */ }

    const entry = {
      element,
      adapter,
      toolbar,
      host: injectRes.host || toolbar,
      isolated: !!injectRes.isolated,
      shadowRoot: injectRes.shadowRoot || null,
      currentDraftRecord: null,
      currentDraftKey: null,
      badgeSignature: null,
      postWatcher: null,
      supportsAutoClear: !!(adapter.capabilities && adapter.capabilities.postDetection === true),
      pendingPost: null,
      postIntentToken: 0,
      confirmTimer: null,
      lastAppliedRecord: null
    };
    enhancedEntries.set(element, entry);

    armPostWatcher(entry);
    refreshDraftBadge(entry).catch(() => {});
    return entry;
  }

  // Add toolbar to journal field
  function addToolbarToField(target) {
    const adapter = getAdapter(target);
    if (!adapter) return null;
    return enhanceAdapter(adapter);
  }

  // Find and enhance all journal fields
  function enhanceJournalFields(root) {
    pruneDetachedEntries();
    let adapters = [];
    try {
      if (typeof MdSnJournalDiscovery !== 'undefined' && MdSnJournalDiscovery.findJournalAdapters) {
        adapters = MdSnJournalDiscovery.findJournalAdapters(root || document) || [];
      } else if (typeof MdSnJournalAdapters !== 'undefined' && MdSnJournalAdapters.createAdapter) {
        const selectors = (MdSnJournalAdapters.JOURNAL_SELECTORS || []).join(', ');
        if (selectors) {
          const fields = (root || document).querySelectorAll(selectors);
          for (let i = 0; i < fields.length; i += 1) {
            const adapter = MdSnJournalAdapters.createAdapter(fields[i]);
            if (adapter) adapters.push(adapter);
          }
        }
      }
    } catch (error) {
      console.warn('MD-SN: Field discovery failed', error);
    }
    for (const adapter of adapters) {
      try {
        enhanceAdapter(adapter);
      } catch (error) {
        console.warn('MD-SN: Failed to enhance journal field', error);
      }
    }
    return adapters;
  }

  // Watch for dynamically added fields / rerendered toolbars
  function observeDOM(root) {
    if (discoveryHandle && !root) return discoveryHandle;
    if (typeof MdSnJournalDiscovery === 'undefined' || !MdSnJournalDiscovery.observeJournalFields) {
      // Minimal fallback observer when discovery module is unavailable.
      const observer = new MutationObserver((mutations) => {
        let shouldEnhance = false;
        for (const mutation of mutations) {
          if (mutation.addedNodes && mutation.addedNodes.length > 0) {
            shouldEnhance = true;
            break;
          }
        }
        if (shouldEnhance) {
          clearTimeout(observer.timeout);
          observer.timeout = setTimeout(() => enhanceJournalFields(root), 300);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      return {
        disconnect() { observer.disconnect(); },
        rescan() { enhanceJournalFields(root); return null; }
      };
    }
    const handle = MdSnJournalDiscovery.observeJournalFields(root || document, (result) => {
      pruneDetachedEntries();
      const adapters = result && Array.isArray(result.adapters) ? result.adapters : [];
      for (const adapter of adapters) {
        try {
          if (adapter && adapter.element && adapter.element.isConnected) {
            enhanceAdapter(adapter);
          }
        } catch (error) {
          console.warn('MD-SN: Failed to enhance discovered field', error);
        }
      }
    }, { debounceMs: 300 });
    if (!root) discoveryHandle = handle;
    return handle;
  }

  // Handle messages from background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.action !== 'convertSelection') return;
    const respond = typeof sendResponse === 'function' ? sendResponse : () => {};

    const activeElement = document.activeElement;
    let selectedText = '';
    let isTextarea = false;

    // Check textarea/input selection first (window.getSelection doesn't work for these)
    if (activeElement && (activeElement.tagName === 'TEXTAREA' || activeElement.tagName === 'INPUT')) {
      const start = activeElement.selectionStart;
      const end = activeElement.selectionEnd;
      if (start !== end && typeof start === 'number' && typeof end === 'number') {
        selectedText = activeElement.value.substring(start, end);
        isTextarea = true;
      }
    }

    // Fall back to DOM selection
    if (!selectedText) {
      const selection = window.getSelection();
      selectedText = selection && typeof selection.toString === 'function' ? selection.toString() : '';
    }

    selectedText = selectedText.trim();

    // If no selection in this frame, don't respond - let another frame handle it
    if (!selectedText) {
      return false;
    }

    try {
      // Convert the markdown
      if (typeof markdownServicenow === 'undefined') {
        console.error('MD-SN: Library not loaded');
        showNotification('Library not loaded', 'error');
        respond({ success: false, error: 'Library not loaded' });
        return true;
      }

      const converted = markdownServicenow.convertMarkdownToServiceNow(selectedText, { customAlerts });

      if (isTextarea) {
        // Replace selection in textarea/input
        const start = activeElement.selectionStart;
        const end = activeElement.selectionEnd;
        const text = activeElement.value;

        activeElement.value = text.substring(0, start) + converted + text.substring(end);
        activeElement.dispatchEvent(new Event('input', { bubbles: true }));
        activeElement.dispatchEvent(new Event('change', { bubbles: true }));

        showNotification('Converted successfully!', 'success');
        respond({ success: true });
      } else {
        // Try selected text inside a semantic contenteditable journal editor
        let handled = false;
        try {
          const selection = window.getSelection();
          if (selection && selection.rangeCount > 0) {
            const range = selection.getRangeAt(0);
            const anchorNode = range.commonAncestorContainer || selection.anchorNode;
            const anchorEl = anchorNode && anchorNode.nodeType === 1
              ? anchorNode
              : (anchorNode && anchorNode.parentElement) || null;
            let editableHost = null;
            if (anchorEl && typeof anchorEl.closest === 'function') {
              editableHost = anchorEl.closest(
                '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]'
              );
            }
            if (editableHost) {
              const adapter = getAdapter(editableHost);
              if (adapter && adapter.kind === 'contenteditable' && typeof adapter.insert === 'function') {
                const res = adapter.insert(converted);
                if (res && res.ok) {
                  showNotification('Converted successfully!', 'success');
                  respond({ success: true });
                  handled = true;
                }
              }
            }
          }
        } catch (_) {
          handled = false;
        }

        if (!handled) {
          // Not in an editable field, copy to clipboard
          navigator.clipboard.writeText(converted).then(() => {
            showNotification('Converted and copied to clipboard!', 'success');
            respond({ success: true });
          }).catch((error) => {
            console.error('MD-SN: Clipboard error', error);
            showNotification('Conversion succeeded, clipboard failed', 'error');
            respond({ success: false, error: 'Clipboard error' });
          });
        }
      }
    } catch (error) {
      console.error('MD-SN: Conversion error', error);
      showNotification('Conversion error: ' + errorMessage(error), 'error');
      respond({ success: false, error: errorMessage(error) });
    }

    return true;
  });

  // Initialize
  async function init() {
    // Load custom alerts and snippets first
    await loadCustomAlerts();
    await loadSnippets();

    // Load built-in alerts from library for alert picker
    if (typeof markdownServicenow !== 'undefined' && markdownServicenow.getBuiltInAlerts) {
      builtInAlerts = markdownServicenow.getBuiltInAlerts();
      console.log('MD-SN: Loaded built-in alerts:', Object.keys(builtInAlerts).length);
    }

    // Wait for page to be ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        enhanceJournalFields();
        observeDOM();
      });
    } else {
      enhanceJournalFields();
      observeDOM();
    }
  }

  init();

  if (typeof globalThis !== 'undefined') {
    globalThis.__mdSn_content = {
      isJournalField,
      sanitizeHtml,
      debounce,
      createConvertButton,
      createPreviewButton,
      createAlertPickerButton,
      createRestoreButton,
      createSnippetsButton,
      createCheatsheetButton,
      createDraftBadgeButton,
      createToolbar,
      showRestoreButton,
      hideRestoreButton,
      convertTextarea,
      restoreMarkdown,
      showNotification,
      openPreviewModal,
      openAlertPicker,
      openSnippetPicker,
      openCheatsheet,
      insertAlertIntoTextarea,
      insertSnippetIntoTextarea,
      addToolbarToField,
      enhanceJournalFields,
      observeDOM,
      writeJournalValue,
      refreshDraftBadge,
      handlePostConfirmed,
      confirmClearPostedDraft,
      getAdapter,
      getEnhancedEntry: resolveEntry
    };
  }
})();
