/**
 * MD-SN Editor Modal (Wave 2b)
 * ----------------------------
 * Shadow-DOM modal editor with a sticky formatting toolbar, CodeMirror/native
 * editor, sanitized preview + exact ServiceNow output tabs, diagnostics,
 * snippets, and the full draft lifecycle (restore / autosave / conflict /
 * apply / discard).
 *
 * Loaded after: shared/draft-protocol.js, editor/commands.js,
 * editor/editor.js, editor/diagnostics.js, content/sanitizer.js,
 * content/journal-adapters.js, content/journal-context.js,
 * content/snippet-picker.js, content/editor-modal-styles.js.
 *
 * Exposed global: MdSnModal
 *   open(options) -> thenable handle | null   (see README notes / final report)
 *   close() -> Promise<boolean>
 *   isOpen() -> boolean
 */
(function (global) {
  'use strict';

  const HOST_CLASS = 'md-sn-modal-host';
  const SESSION_PREFIX = 'mdSn_session_draft:';
  const DRAFT_ACTIONS = Object.freeze({
    GET: 'mdsn.draft.get',
    SAVE: 'mdsn.draft.save',
    APPLIED: 'mdsn.draft.applied',
    POSTED: 'mdsn.draft.posted',
    DISCARDED: 'mdsn.draft.discarded',
    FINGERPRINT: 'mdsn.draft.fingerprint'
  });

  const DEFAULT_TIMINGS = Object.freeze({
    previewDebounceMs: 150,
    autosaveDebounceMs: 400,
    autosaveMaxWaitMs: 1500
  });

  const FALLBACK_BUILT_IN_ALERTS = {
    status: { name: 'status', displayName: 'STATUS', emoji: '⏳' },
    important: { name: 'important', displayName: 'IMPORTANT', emoji: '📌' },
    success: { name: 'success', displayName: 'SUCCESS', emoji: '✅' },
    note: { name: 'note', displayName: 'NOTE', emoji: '📝' },
    tip: { name: 'tip', displayName: 'TIP', emoji: '💡' },
    attention: { name: 'attention', displayName: 'ATTENTION', emoji: '👀' },
    warning: { name: 'warning', displayName: 'WARNING', emoji: '⚠️' },
    caution: { name: 'caution', displayName: 'CAUTION', emoji: '⛔' },
    blocker: { name: 'blocker', displayName: 'BLOCKER', emoji: '🚫' },
    question: { name: 'question', displayName: 'QUESTION', emoji: '❓' }
  };

  let activeInstance = null;

  // ---------------------------------------------------------------------------
  // Small pure helpers
  // ---------------------------------------------------------------------------

  function hasText(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function normalizeText(value) {
    if (value == null) return '';
    return String(value).replace(/\r\n?/g, '\n');
  }

  function errorMessage(error) {
    if (!error) return 'Unknown error';
    return error.message ? error.message : String(error);
  }

  function cloneRecord(record) {
    if (!record || typeof record !== 'object') return record;
    try {
      return JSON.parse(JSON.stringify(record));
    } catch (_error) {
      return record;
    }
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatTime(timestamp) {
    const ts = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : Date.now();
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '--:--';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatFileStamp(timestamp) {
    const ts = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : Date.now();
    const d = new Date(ts);
    return String(d.getFullYear()) + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
  }

  function formatFieldLabel(field) {
    const name = field == null ? '' : String(field);
    if (name === 'work_notes') return 'Work notes';
    if (name === 'comments') return 'Comments';
    if (name === 'journal' || name === '') return 'Journal';
    return name.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, function (c) {
      return c.toUpperCase();
    });
  }

  function slugify(value) {
    return String(value || 'journal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'journal';
  }

  function clampSelection(selection, length) {
    const max = Math.max(0, Number.isFinite(length) ? Math.trunc(length) : 0);
    const src = selection && typeof selection === 'object' ? selection : null;
    let start = src && Number.isFinite(src.start) ? Math.trunc(src.start) : max;
    let end = src && Number.isFinite(src.end) ? Math.trunc(src.end) : start;
    start = Math.max(0, Math.min(start, max));
    end = Math.max(0, Math.min(end, max));
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    return { start: start, end: end };
  }

  function recordSignature(record) {
    if (!record || typeof record !== 'object') return '';
    const sel = record.selection && typeof record.selection === 'object' ? record.selection : {};
    const applied = record.lastApplied && typeof record.lastApplied === 'object'
      ? (record.lastApplied.outputHash || '')
      : '';
    return [
      record.state,
      record.epoch,
      record.revision,
      record.updatedAt,
      record.writerId,
      record.content,
      sel.start,
      sel.end,
      applied
    ].join('|');
  }

  function pickNonNegativeNumber() {
    for (let i = 0; i < arguments.length; i += 1) {
      const value = arguments[i];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    }
    return null;
  }

  function resolveTimings(options) {
    const t = options.timings && typeof options.timings === 'object' ? options.timings : {};
    const preview = pickNonNegativeNumber(
      options.previewDebounceMs, t.previewDebounceMs,
      DEFAULT_TIMINGS.previewDebounceMs
    );
    const autosave = pickNonNegativeNumber(
      options.autosaveDebounceMs, t.autosaveDebounceMs, options.debounceMs, t.debounceMs,
      DEFAULT_TIMINGS.autosaveDebounceMs
    );
    const maxWait = pickNonNegativeNumber(
      options.autosaveMaxWaitMs, t.autosaveMaxWaitMs, options.maxWaitMs, t.maxWaitMs,
      DEFAULT_TIMINGS.autosaveMaxWaitMs
    );
    return {
      previewDebounceMs: preview == null ? DEFAULT_TIMINGS.previewDebounceMs : preview,
      autosaveDebounceMs: autosave == null ? DEFAULT_TIMINGS.autosaveDebounceMs : autosave,
      autosaveMaxWaitMs: maxWait == null ? DEFAULT_TIMINGS.autosaveMaxWaitMs : maxWait
    };
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  function fallbackHash(text) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193 ^ text.length;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const hex = function (value) {
      return (value >>> 0).toString(16).padStart(8, '0');
    };
    return 'fallback:' + hex(h1) + hex(h2);
  }

  async function localFingerprint(text, win) {
    const cryptoObj = (win && win.crypto) || global.crypto;
    const Encoder = global.TextEncoder || (typeof TextEncoder !== 'undefined' ? TextEncoder : null);
    if (cryptoObj && cryptoObj.subtle && typeof cryptoObj.subtle.digest === 'function' && Encoder) {
      try {
        const bytes = new Encoder().encode(text);
        const digest = await cryptoObj.subtle.digest('SHA-256', bytes);
        const view = digest instanceof Uint8Array ? digest : new Uint8Array(digest);
        return bytesToHex(view);
      } catch (_error) {
        // fall through to the deterministic fallback hash
      }
    }
    return fallbackHash(text);
  }

  function normalizeApplyResult(result) {
    if (result === undefined || result === null || result === true) return { ok: true };
    if (result === false) return { ok: false, error: 'Apply failed' };
    if (typeof result === 'object') {
      if (result.ok === false) {
        return { ok: false, error: result.error || 'Apply failed' };
      }
      return {
        ok: true,
        converted: result.converted,
        outputHash: result.outputHash,
        error: result.error
      };
    }
    return { ok: true };
  }

  function createFallbackTextareaAdapter(textarea) {
    return {
      kind: 'textarea',
      element: textarea,
      get fieldName() {
        const adapters = global.MdSnJournalAdapters;
        if (adapters && typeof adapters.resolveFieldName === 'function') {
          try {
            return adapters.resolveFieldName(textarea);
          } catch (_error) {
            // ignore
          }
        }
        return 'journal';
      },
      get root() {
        if (typeof textarea.getRootNode === 'function') {
          try {
            return textarea.getRootNode() || textarea.ownerDocument || null;
          } catch (_error) {
            // ignore
          }
        }
        return textarea.ownerDocument || null;
      },
      capabilities: { selection: true, persistentDraft: true, postDetection: true },
      read() {
        return normalizeText(textarea.value == null ? '' : textarea.value);
      },
      write(text) {
        try {
          textarea.value = normalizeText(text);
          const textWin = (textarea.ownerDocument && textarea.ownerDocument.defaultView) ||
            global.window || null;
          const EventCtor = (textWin && textWin.Event) ||
            global.Event ||
            (typeof Event !== 'undefined' ? Event : null);
          if (EventCtor && typeof textarea.dispatchEvent === 'function') {
            textarea.dispatchEvent(new EventCtor('input', { bubbles: true }));
            textarea.dispatchEvent(new EventCtor('change', { bubbles: true }));
          }
          return { ok: true };
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      },
      insert(text) {
        const current = String(textarea.value == null ? '' : textarea.value);
        const next = current + normalizeText(text);
        const result = this.write(next);
        return result;
      },
      toolbarPlacement() {
        return { parent: textarea.parentNode || null, before: textarea.nextSibling || null };
      },
      getSelection() {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        if (typeof start !== 'number' || typeof end !== 'number') return null;
        return { start: start, end: end };
      },
      setSelection(start, end) {
        try {
          if (typeof textarea.setSelectionRange === 'function') {
            textarea.setSelectionRange(Number(start) || 0, Number(end == null ? start : end) || 0);
          }
          return { ok: true };
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      }
    };
  }

  function resolveAdapter(options, doc) {
    if (options.adapter) return options.adapter;
    const textarea = options.textarea || null;
    if (textarea && textarea.nodeType === 1) {
      const adapters = global.MdSnJournalAdapters;
      if (adapters && typeof adapters.createAdapter === 'function') {
        try {
          const created = adapters.createAdapter(textarea);
          if (created) return created;
        } catch (_error) {
          // fall through to a minimal adapter
        }
      }
      return createFallbackTextareaAdapter(textarea);
    }
    return null;
  }

  function resolveIdentitySafe(adapter, ctx, win, doc) {
    try {
      if (ctx && typeof ctx.resolveIdentity === 'function') {
        const identity = ctx.resolveIdentity(adapter);
        if (identity && typeof identity === 'object') return identity;
      }
    } catch (_error) {
      // fall through to page fallback
    }
    let origin = 'unknown-origin';
    try {
      if (win && win.location && win.location.origin) origin = win.location.origin;
    } catch (_error) {
      // ignore
    }
    let field = 'journal';
    try {
      field = (adapter && adapter.fieldName) || 'journal';
    } catch (_error) {
      // ignore
    }
    return {
      origin: origin,
      table: 'unknown',
      recordType: 'page',
      recordId: 'unknown',
      field: field,
      confidence: 'low'
    };
  }

  function shouldPersistIdentity(ctx, identity) {
    try {
      if (ctx && typeof ctx.shouldPersist === 'function') return !!ctx.shouldPersist(identity);
    } catch (_error) {
      // fall through
    }
    return identity && (identity.recordType === 'sys_id' || identity.recordType === 'new');
  }

  function createSessionStore(win, key, protocol, nowFn) {
    const storageKey = SESSION_PREFIX + key;
    const memory = new Map();

    function getSessionStorage() {
      try {
        if (win && win.sessionStorage) return win.sessionStorage;
      } catch (_error) {
        // access can throw in restricted contexts
      }
      return null;
    }

    function readRaw() {
      try {
        const ss = getSessionStorage();
        if (ss) return ss.getItem(storageKey);
      } catch (_error) {
        // fall through to memory
      }
      return memory.has(storageKey) ? memory.get(storageKey) : null;
    }

    function writeRaw(value) {
      try {
        const ss = getSessionStorage();
        if (ss) {
          ss.setItem(storageKey, value);
          return;
        }
      } catch (_error) {
        // fall through to memory
      }
      memory.set(storageKey, value);
    }

    function readValid() {
      const raw = readRaw();
      if (raw == null) return null;
      try {
        const parsed = JSON.parse(raw);
        return protocol.validateRecord(parsed) ? parsed : null;
      } catch (_error) {
        return null;
      }
    }

    return {
      storageKey: storageKey,
      get: function () {
        const record = readValid();
        return record ? cloneRecord(record) : null;
      },
      save: function (record, baseEpoch) {
        try {
          const stored = readValid();
          if (stored) {
            if (baseEpoch !== undefined && stored.epoch !== baseEpoch) {
              return { status: 'conflict', record: cloneRecord(stored) };
            }
            if (record.epoch < stored.epoch) {
              return { status: 'conflict', record: cloneRecord(stored) };
            }
            if (protocol.isTombstone(stored) && record.epoch <= stored.epoch) {
              return { status: 'conflict', record: cloneRecord(stored) };
            }
          }
          const next = cloneRecord(record);
          writeRaw(JSON.stringify(next));
          return { status: 'ok', record: next };
        } catch (error) {
          return { status: 'error', error: errorMessage(error) };
        }
      },
      applied: function (opts) {
        try {
          const stored = readValid();
          if (!stored) {
            return { status: 'error', error: 'No draft record found', code: 'NOT_FOUND' };
          }
          if (opts.baseEpoch !== undefined && stored.epoch !== opts.baseEpoch) {
            return { status: 'conflict', record: cloneRecord(stored) };
          }
          const updated = protocol.markApplied(stored, {
            outputHash: opts.outputHash,
            outputLength: opts.outputLength,
            editorRevision: opts.editorRevision,
            now: nowFn()
          });
          writeRaw(JSON.stringify(updated));
          return { status: 'ok', record: cloneRecord(updated) };
        } catch (error) {
          return { status: 'error', error: errorMessage(error) };
        }
      },
      discarded: function (opts) {
        try {
          const stored = readValid();
          if (!stored) {
            return { status: 'error', error: 'No draft record found', code: 'NOT_FOUND' };
          }
          if (opts.baseEpoch !== undefined && stored.epoch !== opts.baseEpoch) {
            return { status: 'conflict', record: cloneRecord(stored) };
          }
          let updated;
          try {
            updated = protocol.markDiscarded(stored, { now: nowFn() });
          } catch (error) {
            if (error && error.code === 'TOMBSTONE') {
              return { status: 'conflict', record: cloneRecord(stored) };
            }
            throw error;
          }
          writeRaw(JSON.stringify(updated));
          return { status: 'ok', record: cloneRecord(updated) };
        } catch (error) {
          return { status: 'error', error: errorMessage(error) };
        }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // open(options)
  // ---------------------------------------------------------------------------

  function open(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const doc = opts.document || global.document;
    const win = opts.window || (doc && doc.defaultView) || global.window || global;
    if (!doc || !doc.body) {
      throw new Error('MdSnModal.open requires a document with a body');
    }
    if (activeInstance && (!activeInstance.host || activeInstance.host.isConnected === false)) {
      activeInstance = null;
    }
    if (activeInstance || win.__mdSnModalOpen) return null;

    const adapter = resolveAdapter(opts, doc);
    if (!adapter) {
      throw new TypeError('MdSnModal.open requires options.adapter (or options.textarea)');
    }

    const protocol = global.MdSnDraftProtocol;
    if (!protocol) throw new Error('MdSnDraftProtocol is not loaded');
    const editorFactory = global.MdSnEditor;
    if (!editorFactory || typeof editorFactory.create !== 'function') {
      throw new Error('MdSnEditor is not loaded');
    }
    const contextApi = global.MdSnJournalContext || null;
    const commandsApi = global.MdSnCommands || null;
    const diagnosticsApi = global.MdSnDiagnostics || null;
    const sanitizerApi = global.MdSnSanitizer || null;
    const snippetsApi = global.MdSnSnippets || null;
    const stylesApi = global.MdSnModalStyles || null;
    const chromeApi = opts.chrome || global.chrome || null;
    const nowFn = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    const timings = resolveTimings(opts);
    const snippetsStorage = opts.snippetsStorage || opts.storage ||
      (chromeApi && chromeApi.storage && chromeApi.storage.local) || null;

    const identity = resolveIdentitySafe(adapter, contextApi, win, doc);
    const fieldName = identity.field || (adapter && adapter.fieldName) || 'journal';
    const fieldLabel = formatFieldLabel(fieldName);
    const key = protocol.makeKey(identity);
    const persist = shouldPersistIdentity(contextApi, identity);
    const sessionStore = createSessionStore(win, key, protocol, nowFn);
    const writerId = 'modal-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

    function readInitialFieldValue() {
      try {
        if (adapter && typeof adapter.read === 'function') return normalizeText(adapter.read());
      } catch (_error) {
        // ignore
      }
      return '';
    }

    const initialFieldValue = readInitialFieldValue();
    const trigger = opts.trigger ||
      (opts.toolbar && typeof opts.toolbar.querySelector === 'function'
        ? opts.toolbar.querySelector('.md-sn-preview-btn')
        : null) ||
      opts.toolbar ||
      (adapter && adapter.element) ||
      null;

    const state = {
      closed: false,
      closing: false,
      closingPromise: null,
      applying: false,
      discardInProgress: false,
      token: 0,
      pendingMutations: 0,
      identity: identity,
      key: key,
      persist: persist,
      fieldLabel: fieldLabel,
      fieldValue: initialFieldValue,
      customAlerts: opts.customAlerts && typeof opts.customAlerts === 'object' ? opts.customAlerts : {},
      currentRecord: null,
      baseEpoch: undefined,
      epochContext: { epoch: 0, isTombstone: false },
      lastSavedContent: initialFieldValue,
      hasUnsavedChanges: false,
      dirty: false,
      saveFailed: false,
      savePromise: null,
      editSeq: 0,
      debounceTimer: null,
      maxWaitTimer: null,
      previewTimer: null,
      conflictPending: false,
      conflictRecord: null,
      keptDraftRecord: null,
      bannerState: null,
      discardConfirming: false,
      externalNoticeRecord: null,
      lastLocalWriteSig: null,
      activeView: 'preview',
      linkPopover: null,
      alertsOpen: false,
      snippetPickerHandle: null,
      snippetOpenedAt: 0,
      closeConfirmReason: null,
      suppressFlushOnClose: false,
      loadError: null,
      suppressEditorChange: false
    };

    // -----------------------------------------------------------------------
    // Draft transport
    // -----------------------------------------------------------------------

    function draftRequest(message) {
      return new Promise(function (resolve, reject) {
        const runtime = chromeApi && chromeApi.runtime;
        if (!runtime || typeof runtime.sendMessage !== 'function') {
          reject(new Error('Draft repository is unavailable'));
          return;
        }
        let settled = false;
        const settleResolve = function (value) {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        const settleReject = function (error) {
          if (settled) return;
          settled = true;
          reject(error);
        };
        const callback = function (response) {
          if (settled) return;
          const lastError = runtime.lastError;
          if (lastError) {
            settleReject(new Error(lastError.message || String(lastError)));
            return;
          }
          settleResolve(response);
        };
        let ret;
        try {
          ret = runtime.sendMessage(message, callback);
        } catch (error) {
          settleReject(error);
          return;
        }
        if (ret && typeof ret.then === 'function') {
          ret.then(function (response) {
            settleResolve(response);
          }, function (error) {
            settleReject(error);
          });
        }
      });
    }

    async function fingerprintText(text) {
      if (state.persist) {
        try {
          const res = await draftRequest({ action: DRAFT_ACTIONS.FINGERPRINT, text: text });
          if (res && res.status === 'ok' && typeof res.fingerprint === 'string') {
            return res.fingerprint;
          }
        } catch (_error) {
          // fall back to the local implementation
        }
      }
      return localFingerprint(text, win);
    }

    function persistSave(record, baseEpoch) {
      if (state.persist) {
        const message = { action: DRAFT_ACTIONS.SAVE, key: state.key, record: record };
        if (baseEpoch !== undefined) message.baseEpoch = baseEpoch;
        return draftRequest(message);
      }
      return Promise.resolve(sessionStore.save(record, baseEpoch));
    }

    function persistApplied(record, opts) {
      if (state.persist) {
        return draftRequest({
          action: DRAFT_ACTIONS.APPLIED,
          key: state.key,
          baseEpoch: opts.baseEpoch,
          outputHash: opts.outputHash,
          outputLength: opts.outputLength,
          editorRevision: opts.editorRevision
        });
      }
      return Promise.resolve(sessionStore.applied(opts));
    }

    function persistDiscarded(record, baseEpoch) {
      if (state.persist) {
        return draftRequest({
          action: DRAFT_ACTIONS.DISCARDED,
          key: state.key,
          baseEpoch: baseEpoch
        });
      }
      return Promise.resolve(sessionStore.discarded({ baseEpoch: baseEpoch }));
    }

    async function readStoredRecord() {
      if (state.persist) {
        try {
          const res = await draftRequest({ action: DRAFT_ACTIONS.GET, key: state.key });
          if (res && res.status === 'ok') {
            return { ok: true, record: res.record || null };
          }
          return { ok: false, record: null, error: (res && res.error) || 'Draft load failed' };
        } catch (error) {
          return { ok: false, record: null, error: errorMessage(error) };
        }
      }
      return { ok: true, record: sessionStore.get() };
    }

    // -----------------------------------------------------------------------
    // DOM construction
    // -----------------------------------------------------------------------

    const host = doc.createElement('div');
    host.className = HOST_CLASS;
    host.setAttribute('data-md-sn', 'editor-modal');
    const shadow = host.attachShadow({ mode: 'open' });
    const styleEl = doc.createElement('style');
    styleEl.textContent = stylesApi && typeof stylesApi.getStyles === 'function'
      ? stylesApi.getStyles()
      : (stylesApi && stylesApi.css) || '';
    shadow.appendChild(styleEl);

    const overlay = doc.createElement('div');
    overlay.className = 'overlay';

    const container = doc.createElement('div');
    container.className = 'container';
    container.setAttribute('role', 'dialog');
    container.setAttribute('aria-modal', 'true');
    container.setAttribute('aria-labelledby', 'md-sn-modal-title');
    container.tabIndex = -1;

    // Header
    const header = doc.createElement('div');
    header.className = 'header';
    const headerTitleWrap = doc.createElement('div');
    headerTitleWrap.className = 'header-title-wrap';
    const headerTitle = doc.createElement('h3');
    headerTitle.id = 'md-sn-modal-title';
    headerTitle.className = 'modal-title';
    headerTitle.textContent = 'Markdown Editor';
    const headerContext = doc.createElement('span');
    headerContext.className = 'header-context';
    const tableLabel = identity.table && identity.table !== 'unknown' ? identity.table : 'Page';
    headerContext.textContent = tableLabel + ' · ' + fieldLabel;
    headerTitleWrap.appendChild(headerTitle);
    headerTitleWrap.appendChild(headerContext);
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-btn';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Close (Esc)';
    closeBtn.setAttribute('aria-label', 'Close editor');
    header.appendChild(headerTitleWrap);
    header.appendChild(closeBtn);

    // Toolbar
    const toolbarEl = doc.createElement('div');
    toolbarEl.className = 'editor-toolbar';
    toolbarEl.setAttribute('role', 'toolbar');
    toolbarEl.setAttribute('aria-label', 'Markdown formatting');

    function preventFocusSteal(btn) {
      const prevent = function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
      };
      btn.addEventListener('pointerdown', prevent);
      btn.addEventListener('mousedown', prevent);
    }

    function makeToolbarButton(config) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'toolbar-btn' + (config.className ? ' ' + config.className : '');
      btn.textContent = config.text;
      btn.setAttribute('aria-label', config.ariaLabel);
      if (config.title) {
        btn.title = config.title;
        btn.setAttribute('title', config.title);
      }
      if (config.action) btn.setAttribute('data-action', config.action);
      if (config.command) btn.setAttribute('data-command', config.command);
      preventFocusSteal(btn);
      btn.addEventListener('click', function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (state.closed || state.conflictPending) return;
        config.onClick(event);
      });
      return btn;
    }

    function makeGroup(className) {
      const group = doc.createElement('div');
      group.className = 'toolbar-group' + (className ? ' ' + className : '');
      return group;
    }

    // History group
    const historyGroup = makeGroup();
    const undoBtn = makeToolbarButton({
      text: '↶',
      ariaLabel: 'Undo',
      title: 'Undo (Cmd/Ctrl+Z)',
      action: 'undo',
      onClick: function () {
        if (editor.undo()) editor.focus();
      }
    });
    const redoBtn = makeToolbarButton({
      text: '↷',
      ariaLabel: 'Redo',
      title: 'Redo (Cmd/Ctrl+Shift+Z)',
      action: 'redo',
      onClick: function () {
        if (editor.redo()) editor.focus();
      }
    });
    historyGroup.appendChild(undoBtn);
    historyGroup.appendChild(redoBtn);
    toolbarEl.appendChild(historyGroup);

    // Heading group
    const headingGroup = makeGroup();
    const headingSelect = doc.createElement('select');
    headingSelect.className = 'toolbar-select heading-select';
    headingSelect.setAttribute('aria-label', 'Heading level');
    headingSelect.title = 'Heading level';
    headingSelect.setAttribute('data-action', 'heading');
    const headingOptions = [
      ['0', 'Normal'],
      ['1', 'Heading 1'],
      ['2', 'Heading 2'],
      ['3', 'Heading 3'],
      ['4', 'Heading 4'],
      ['5', 'Heading 5'],
      ['6', 'Heading 6']
    ];
    for (let i = 0; i < headingOptions.length; i += 1) {
      const opt = doc.createElement('option');
      opt.value = headingOptions[i][0];
      opt.textContent = headingOptions[i][1];
      headingSelect.appendChild(opt);
    }
    headingSelect.addEventListener('change', function () {
      if (state.closed || state.conflictPending) return;
      const level = Number(headingSelect.value);
      runCommand({ type: 'heading', level: level });
    });
    headingGroup.appendChild(headingSelect);
    toolbarEl.appendChild(headingGroup);

    // List / quote group
    const blockGroup = makeGroup();
    blockGroup.appendChild(makeToolbarButton({
      text: '• List',
      ariaLabel: 'Bullet list',
      title: 'Bullet list',
      command: 'bulletList',
      onClick: function () { runCommand({ type: 'bulletList' }); }
    }));
    blockGroup.appendChild(makeToolbarButton({
      text: '1. List',
      ariaLabel: 'Ordered list',
      title: 'Ordered list',
      command: 'orderedList',
      onClick: function () { runCommand({ type: 'orderedList' }); }
    }));
    blockGroup.appendChild(makeToolbarButton({
      text: '❝ Quote',
      ariaLabel: 'Blockquote',
      title: 'Blockquote',
      command: 'quote',
      onClick: function () { runCommand({ type: 'quote' }); }
    }));
    toolbarEl.appendChild(blockGroup);

    // Inline formatting group
    const inlineGroup = makeGroup();
    inlineGroup.appendChild(makeToolbarButton({
      text: 'B',
      ariaLabel: 'Bold',
      title: 'Bold (Cmd/Ctrl+B)',
      command: 'bold',
      onClick: function () { runCommand({ type: 'bold' }); }
    }));
    inlineGroup.appendChild(makeToolbarButton({
      text: 'I',
      ariaLabel: 'Italic',
      title: 'Italic (Cmd/Ctrl+I)',
      command: 'italic',
      onClick: function () { runCommand({ type: 'italic' }); }
    }));
    inlineGroup.appendChild(makeToolbarButton({
      text: 'S̶',
      ariaLabel: 'Strikethrough',
      title: 'Strikethrough (Cmd/Ctrl+Shift+X)',
      command: 'strikethrough',
      onClick: function () { runCommand({ type: 'strikethrough' }); }
    }));
    inlineGroup.appendChild(makeToolbarButton({
      text: 'H',
      ariaLabel: 'Highlight',
      title: 'Highlight',
      command: 'highlight',
      onClick: function () { runCommand({ type: 'highlight' }); }
    }));
    inlineGroup.appendChild(makeToolbarButton({
      text: '</>',
      ariaLabel: 'Inline code',
      title: 'Inline code (Cmd/Ctrl+E)',
      command: 'inlineCode',
      onClick: function () { runCommand({ type: 'inlineCode' }); }
    }));
    toolbarEl.appendChild(inlineGroup);

    // Insert group
    const insertGroup = makeGroup();
    insertGroup.appendChild(makeToolbarButton({
      text: '{ }',
      ariaLabel: 'Code block',
      title: 'Code block',
      command: 'codeBlock',
      onClick: function () { runCommand({ type: 'codeBlock' }); }
    }));
    insertGroup.appendChild(makeToolbarButton({
      text: 'Link',
      ariaLabel: 'Insert link',
      title: 'Insert link (Cmd/Ctrl+K)',
      action: 'link',
      onClick: function () { openLinkPopover('link'); }
    }));
    insertGroup.appendChild(makeToolbarButton({
      text: 'Image',
      ariaLabel: 'Insert image',
      title: 'Insert image',
      action: 'image',
      onClick: function () { openLinkPopover('image'); }
    }));
    insertGroup.appendChild(makeToolbarButton({
      text: 'Table',
      ariaLabel: 'Table',
      title: 'Insert table',
      command: 'table',
      onClick: function () { runCommand({ type: 'table' }); }
    }));
    insertGroup.appendChild(makeToolbarButton({
      text: '―',
      ariaLabel: 'Horizontal rule',
      title: 'Horizontal rule',
      command: 'horizontalRule',
      onClick: function () { runCommand({ type: 'horizontalRule' }); }
    }));
    toolbarEl.appendChild(insertGroup);

    // Alerts group
    const alertsGroup = makeGroup();
    const alertsWrapper = doc.createElement('div');
    alertsWrapper.className = 'alerts-wrapper';
    const alertsBtn = makeToolbarButton({
      text: '⚠ Alerts ▾',
      ariaLabel: 'Insert alert',
      title: 'Insert alert',
      action: 'alerts',
      onClick: function () { toggleAlertsMenu(); }
    });
    alertsBtn.setAttribute('aria-haspopup', 'menu');
    alertsBtn.setAttribute('aria-expanded', 'false');
    const alertsMenu = doc.createElement('div');
    alertsMenu.className = 'alerts-menu';
    alertsMenu.setAttribute('role', 'menu');
    alertsMenu.setAttribute('aria-label', 'Alert types');
    alertsMenu.hidden = true;

    const snippetsBtn = makeToolbarButton({
      text: 'Snippets',
      ariaLabel: 'Insert snippet',
      title: 'Insert snippet',
      action: 'snippets',
      onClick: function () { toggleSnippetPicker(snippetsBtn); }
    });
    alertsWrapper.appendChild(alertsBtn);
    alertsWrapper.appendChild(alertsMenu);
    alertsGroup.appendChild(alertsWrapper);
    alertsGroup.appendChild(snippetsBtn);
    toolbarEl.appendChild(alertsGroup);

    // Secondary actions group
    const secondaryGroup = makeGroup('toolbar-secondary');
    secondaryGroup.appendChild(makeToolbarButton({
      text: 'Copy Markdown',
      ariaLabel: 'Copy Markdown',
      title: 'Copy Markdown to clipboard',
      action: 'copy-markdown',
      onClick: function () { handleCopy('markdown'); }
    }));
    secondaryGroup.appendChild(makeToolbarButton({
      text: 'Copy Converted',
      ariaLabel: 'Copy Converted',
      title: 'Copy converted ServiceNow output to clipboard',
      action: 'copy-converted',
      onClick: function () { handleCopy('converted'); }
    }));
    secondaryGroup.appendChild(makeToolbarButton({
      text: 'Download Markdown',
      ariaLabel: 'Download Markdown',
      title: 'Download Markdown file',
      action: 'download-markdown',
      onClick: function () { handleDownload('markdown'); }
    }));
    secondaryGroup.appendChild(makeToolbarButton({
      text: 'Download Converted',
      ariaLabel: 'Download Converted',
      title: 'Download converted ServiceNow output file',
      action: 'download-converted',
      onClick: function () { handleDownload('converted'); }
    }));
    toolbarEl.appendChild(secondaryGroup);

    // Banners container
    const bannersEl = doc.createElement('div');
    bannersEl.className = 'banners';

    const sessionBannerEl = doc.createElement('div');
    sessionBannerEl.className = 'draft-banner draft-warning-banner';
    sessionBannerEl.setAttribute('role', 'status');
    sessionBannerEl.hidden = true;
    {
      const txt = doc.createElement('span');
      txt.className = 'draft-banner-text';
      txt.textContent = 'Low-confidence page identity — this draft is kept in this tab only (session-only).';
      sessionBannerEl.appendChild(txt);
    }
    bannersEl.appendChild(sessionBannerEl);

    const bannerEl = doc.createElement('div');
    bannerEl.className = 'draft-banner draft-restore-banner';
    bannerEl.hidden = true;
    bannersEl.appendChild(bannerEl);

    const externalBannerEl = doc.createElement('div');
    externalBannerEl.className = 'draft-banner draft-external-notice';
    externalBannerEl.setAttribute('role', 'status');
    externalBannerEl.hidden = true;
    bannersEl.appendChild(externalBannerEl);

    const applyErrorBannerEl = doc.createElement('div');
    applyErrorBannerEl.className = 'draft-banner apply-error-banner';
    applyErrorBannerEl.setAttribute('role', 'alert');
    applyErrorBannerEl.hidden = true;
    bannersEl.appendChild(applyErrorBannerEl);

    const closeConfirmBannerEl = doc.createElement('div');
    closeConfirmBannerEl.className = 'draft-banner close-confirm-banner';
    closeConfirmBannerEl.setAttribute('role', 'alert');
    closeConfirmBannerEl.hidden = true;
    bannersEl.appendChild(closeConfirmBannerEl);

    // Body
    const body = doc.createElement('div');
    body.className = 'body';

    // Left panel: editor + diagnostics
    const leftPanel = doc.createElement('div');
    leftPanel.className = 'left-panel';
    const leftLabel = doc.createElement('div');
    leftLabel.className = 'panel-label';
    leftLabel.textContent = 'Markdown';
    const editorMount = doc.createElement('div');
    editorMount.className = 'editor-mount';
    const diagnosticsEl = doc.createElement('div');
    diagnosticsEl.className = 'diagnostics';
    diagnosticsEl.setAttribute('role', 'status');
    diagnosticsEl.setAttribute('aria-live', 'polite');
    diagnosticsEl.setAttribute('aria-label', 'Markdown diagnostics');
    diagnosticsEl.hidden = true;
    leftPanel.appendChild(leftLabel);
    leftPanel.appendChild(editorMount);
    leftPanel.appendChild(diagnosticsEl);

    // Right panel: tabs + preview / output
    const rightPanel = doc.createElement('div');
    rightPanel.className = 'right-panel';
    const rightHeader = doc.createElement('div');
    rightHeader.className = 'right-header';
    const rightPanelLabel = doc.createElement('div');
    rightPanelLabel.className = 'panel-label';
    rightPanelLabel.textContent = 'Preview';
    const viewTabs = doc.createElement('div');
    viewTabs.className = 'view-tabs';
    viewTabs.setAttribute('role', 'tablist');
    viewTabs.setAttribute('aria-label', 'Output view');
    const previewTab = doc.createElement('button');
    previewTab.type = 'button';
    previewTab.className = 'view-tab active';
    previewTab.textContent = 'Preview';
    previewTab.setAttribute('role', 'tab');
    previewTab.setAttribute('aria-selected', 'true');
    previewTab.setAttribute('aria-controls', 'md-sn-preview-panel');
    previewTab.setAttribute('data-view', 'preview');
    const outputTab = doc.createElement('button');
    outputTab.type = 'button';
    outputTab.className = 'view-tab';
    outputTab.textContent = 'ServiceNow Output';
    outputTab.setAttribute('role', 'tab');
    outputTab.setAttribute('aria-selected', 'false');
    outputTab.setAttribute('aria-controls', 'md-sn-output-panel');
    outputTab.setAttribute('data-view', 'output');
    viewTabs.appendChild(previewTab);
    viewTabs.appendChild(outputTab);
    rightHeader.appendChild(rightPanelLabel);
    rightHeader.appendChild(viewTabs);

    const previewContent = doc.createElement('div');
    previewContent.id = 'md-sn-preview-panel';
    previewContent.className = 'preview-content';
    previewContent.setAttribute('role', 'tabpanel');
    previewContent.setAttribute('aria-label', 'Preview');
    const outputContent = doc.createElement('pre');
    outputContent.id = 'md-sn-output-panel';
    outputContent.className = 'output-content';
    outputContent.setAttribute('role', 'tabpanel');
    outputContent.setAttribute('aria-label', 'ServiceNow Output');
    outputContent.hidden = true;

    rightPanel.appendChild(rightHeader);
    rightPanel.appendChild(previewContent);
    rightPanel.appendChild(outputContent);

    body.appendChild(leftPanel);
    body.appendChild(rightPanel);

    // Status bar
    const statusBar = doc.createElement('div');
    statusBar.className = 'status-bar';
    const statsEl = doc.createElement('span');
    statsEl.className = 'status-stats';
    const statusModeEl = doc.createElement('span');
    statusModeEl.className = 'status-mode';
    const statusDraftEl = doc.createElement('span');
    statusDraftEl.className = 'status-draft';
    statusDraftEl.setAttribute('role', 'status');
    statusDraftEl.setAttribute('aria-live', 'polite');
    statusDraftEl.textContent = 'No changes yet';
    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'draft-retry-btn';
    retryBtn.textContent = '';
    retryBtn.hidden = true;
    retryBtn.setAttribute('aria-label', 'Retry saving draft');
    retryBtn.title = 'Retry saving draft';
    statusBar.appendChild(statsEl);
    statusBar.appendChild(statusModeEl);
    statusBar.appendChild(statusDraftEl);
    statusBar.appendChild(retryBtn);

    // Footer
    const footer = doc.createElement('div');
    footer.className = 'footer';
    const footerLeft = doc.createElement('div');
    footerLeft.className = 'footer-left';
    const saveMdBtn = doc.createElement('button');
    saveMdBtn.type = 'button';
    saveMdBtn.className = 'btn-save-snippet';
    saveMdBtn.textContent = 'Save MD Snippet';
    saveMdBtn.setAttribute('aria-label', 'Save MD Snippet');
    saveMdBtn.setAttribute('data-snippet-kind', 'markdown');
    const saveConvertedBtn = doc.createElement('button');
    saveConvertedBtn.type = 'button';
    saveConvertedBtn.className = 'btn-save-snippet';
    saveConvertedBtn.textContent = 'Save Converted Snippet';
    saveConvertedBtn.setAttribute('aria-label', 'Save Converted Snippet');
    saveConvertedBtn.setAttribute('data-snippet-kind', 'converted');
    const namePrompt = doc.createElement('div');
    namePrompt.className = 'snippet-name-prompt';
    const namePromptInput = doc.createElement('input');
    namePromptInput.type = 'text';
    namePromptInput.placeholder = 'Snippet name...';
    namePromptInput.maxLength = 40;
    namePromptInput.setAttribute('aria-label', 'Snippet name');
    const confirmSnippetBtn = doc.createElement('button');
    confirmSnippetBtn.type = 'button';
    confirmSnippetBtn.className = 'confirm-btn';
    confirmSnippetBtn.textContent = '✓';
    confirmSnippetBtn.title = 'Save snippet';
    confirmSnippetBtn.setAttribute('aria-label', 'Confirm save snippet');
    const dismissSnippetBtn = doc.createElement('button');
    dismissSnippetBtn.type = 'button';
    dismissSnippetBtn.className = 'dismiss-btn';
    dismissSnippetBtn.textContent = '✗';
    dismissSnippetBtn.title = 'Cancel';
    dismissSnippetBtn.setAttribute('aria-label', 'Cancel save snippet');
    namePrompt.appendChild(namePromptInput);
    namePrompt.appendChild(confirmSnippetBtn);
    namePrompt.appendChild(dismissSnippetBtn);
    footerLeft.appendChild(saveMdBtn);
    footerLeft.appendChild(saveConvertedBtn);
    footerLeft.appendChild(namePrompt);
    const footerRight = doc.createElement('div');
    footerRight.className = 'footer-right';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-cancel';
    cancelBtn.textContent = 'Close';
    const applyBtn = doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-apply';
    applyBtn.textContent = 'Apply';
    footerRight.appendChild(cancelBtn);
    footerRight.appendChild(applyBtn);
    footer.appendChild(footerLeft);
    footer.appendChild(footerRight);

    // Link/image popover
    const linkPopover = doc.createElement('div');
    linkPopover.className = 'link-popover';
    linkPopover.setAttribute('role', 'dialog');
    linkPopover.setAttribute('aria-label', 'Insert link');
    linkPopover.hidden = true;
    const popoverTitle = doc.createElement('div');
    popoverTitle.className = 'popover-title';
    popoverTitle.textContent = 'Insert link';
    const popoverLabelField = doc.createElement('label');
    popoverLabelField.className = 'popover-field';
    const popoverLabelCaption = doc.createElement('span');
    popoverLabelCaption.className = 'popover-label-caption';
    popoverLabelCaption.textContent = 'Text';
    const popoverLabelInput = doc.createElement('input');
    popoverLabelInput.type = 'text';
    popoverLabelInput.className = 'popover-label-input';
    popoverLabelInput.setAttribute('aria-label', 'Link text');
    popoverLabelInput.placeholder = 'Link text (optional)';
    popoverLabelField.appendChild(popoverLabelCaption);
    popoverLabelField.appendChild(popoverLabelInput);
    const popoverUrlField = doc.createElement('label');
    popoverUrlField.className = 'popover-field';
    const popoverUrlCaption = doc.createElement('span');
    popoverUrlCaption.className = 'popover-url-caption';
    popoverUrlCaption.textContent = 'URL';
    const popoverUrlInput = doc.createElement('input');
    popoverUrlInput.type = 'text';
    popoverUrlInput.className = 'popover-url-input';
    popoverUrlInput.setAttribute('aria-label', 'Link URL');
    popoverUrlInput.setAttribute('inputmode', 'url');
    popoverUrlInput.placeholder = 'https://example.com';
    popoverUrlField.appendChild(popoverUrlCaption);
    popoverUrlField.appendChild(popoverUrlInput);
    const popoverError = doc.createElement('div');
    popoverError.className = 'popover-error';
    popoverError.setAttribute('role', 'alert');
    popoverError.hidden = true;
    const popoverActions = doc.createElement('div');
    popoverActions.className = 'popover-actions';
    const popoverCancel = doc.createElement('button');
    popoverCancel.type = 'button';
    popoverCancel.className = 'popover-cancel';
    popoverCancel.textContent = 'Cancel';
    const popoverInsert = doc.createElement('button');
    popoverInsert.type = 'button';
    popoverInsert.className = 'popover-insert';
    popoverInsert.textContent = 'Insert';
    popoverActions.appendChild(popoverCancel);
    popoverActions.appendChild(popoverInsert);
    linkPopover.appendChild(popoverTitle);
    linkPopover.appendChild(popoverLabelField);
    linkPopover.appendChild(popoverUrlField);
    linkPopover.appendChild(popoverError);
    linkPopover.appendChild(popoverActions);

    // Conflict chooser overlay
    const conflictOverlay = doc.createElement('div');
    conflictOverlay.className = 'draft-conflict-overlay';
    conflictOverlay.hidden = true;
    const conflictChooser = doc.createElement('div');
    conflictChooser.className = 'conflict-chooser';
    conflictChooser.setAttribute('role', 'alertdialog');
    conflictChooser.setAttribute('aria-modal', 'true');
    conflictChooser.setAttribute('aria-labelledby', 'md-sn-conflict-title');
    conflictChooser.setAttribute('aria-describedby', 'md-sn-conflict-desc');
    const conflictTitle = doc.createElement('h4');
    conflictTitle.id = 'md-sn-conflict-title';
    conflictTitle.textContent = 'Draft conflict';
    const conflictDesc = doc.createElement('p');
    conflictDesc.id = 'md-sn-conflict-desc';
    conflictDesc.className = 'conflict-explanation';
    conflictDesc.textContent = 'This draft and the current field text differ. Choose which text to edit in the modal. Nothing has been written to the field.';
    const conflictOptions = doc.createElement('div');
    conflictOptions.className = 'conflict-options';

    const conflictFieldOption = doc.createElement('div');
    conflictFieldOption.className = 'conflict-option conflict-option-field';
    const conflictFieldTitle = doc.createElement('div');
    conflictFieldTitle.className = 'conflict-option-title';
    conflictFieldTitle.textContent = 'Current field text';
    const conflictFieldPreview = doc.createElement('pre');
    conflictFieldPreview.className = 'conflict-preview conflict-field-preview';
    const conflictFieldBtn = doc.createElement('button');
    conflictFieldBtn.type = 'button';
    conflictFieldBtn.className = 'btn btn-conflict-use-field';
    conflictFieldBtn.textContent = 'Use current field text';
    conflictFieldOption.appendChild(conflictFieldTitle);
    conflictFieldOption.appendChild(conflictFieldPreview);
    conflictFieldOption.appendChild(conflictFieldBtn);

    const conflictSavedOption = doc.createElement('div');
    conflictSavedOption.className = 'conflict-option conflict-option-saved';
    const conflictSavedTitle = doc.createElement('div');
    conflictSavedTitle.className = 'conflict-option-title conflict-saved-title';
    conflictSavedTitle.textContent = 'Saved Markdown';
    const conflictSavedPreview = doc.createElement('pre');
    conflictSavedPreview.className = 'conflict-preview conflict-saved-preview';
    const conflictSavedBtn = doc.createElement('button');
    conflictSavedBtn.type = 'button';
    conflictSavedBtn.className = 'btn btn-conflict-restore-saved';
    conflictSavedBtn.textContent = 'Restore saved Markdown';
    conflictSavedOption.appendChild(conflictSavedTitle);
    conflictSavedOption.appendChild(conflictSavedPreview);
    conflictSavedOption.appendChild(conflictSavedBtn);

    conflictOptions.appendChild(conflictFieldOption);
    conflictOptions.appendChild(conflictSavedOption);
    conflictChooser.appendChild(conflictTitle);
    conflictChooser.appendChild(conflictDesc);
    conflictChooser.appendChild(conflictOptions);
    conflictOverlay.appendChild(conflictChooser);

    container.appendChild(header);
    container.appendChild(toolbarEl);
    container.appendChild(bannersEl);
    container.appendChild(body);
    container.appendChild(statusBar);
    container.appendChild(footer);
    container.appendChild(linkPopover);
    container.appendChild(conflictOverlay);
    overlay.appendChild(container);
    shadow.appendChild(overlay);

    // -----------------------------------------------------------------------
    // Core UI helpers
    // -----------------------------------------------------------------------

    function clearEl(el) {
      while (el && el.firstChild) el.removeChild(el.firstChild);
    }

    function makeActionButton(text, className, onClick) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = className;
      btn.textContent = text;
      btn.addEventListener('click', function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (state.closed) return;
        onClick(event);
      });
      return btn;
    }

    function notify(message, type) {
      if (typeof opts.showNotification === 'function') {
        try {
          opts.showNotification(message, type);
        } catch (_error) {
          // notification failures must never break the modal
        }
      }
    }

    function setStatusText(text, className, showRetry) {
      statusDraftEl.textContent = text;
      statusDraftEl.className = 'status-draft' + (className ? ' ' + className : '');
      if (showRetry) statusDraftEl.title = 'Click to retry saving';
      else statusDraftEl.removeAttribute('title');
      retryBtn.hidden = !showRetry;
      retryBtn.textContent = showRetry ? 'Retry' : '';
    }

    function setInitialStatus() {
      setStatusText('No changes yet', '', false);
    }

    function setStatusSaving() {
      setStatusText('Saving…', 'is-saving', false);
    }

    function setStatusSaved(timestamp) {
      setStatusText('Draft saved · ' + formatTime(timestamp), 'is-saved', false);
    }

    function setStatusSaveFailed() {
      setStatusText('Not saved — Retry', 'is-error', true);
    }

    function setStatusConflict() {
      setStatusText('Draft changed in another tab', 'is-error', false);
    }

    function getMarkdownLib() {
      return opts.markdownServicenow ||
        global.markdownServicenow ||
        (win && win.markdownServicenow) ||
        null;
    }

    function convertMarkdown(markdown, skipCodeTags) {
      const lib = getMarkdownLib();
      if (!lib || typeof lib.convertMarkdownToServiceNow !== 'function') {
        throw new Error('markdown-servicenow library not loaded');
      }
      const convertOptions = { customAlerts: state.customAlerts };
      if (skipCodeTags) convertOptions.skipCodeTags = true;
      return lib.convertMarkdownToServiceNow(markdown, convertOptions);
    }

    function getAlertList() {
      const lib = getMarkdownLib();
      let builtIns = null;
      if (lib && typeof lib.getBuiltInAlerts === 'function') {
        try {
          builtIns = lib.getBuiltInAlerts();
        } catch (_error) {
          builtIns = null;
        }
      }
      if (!builtIns || typeof builtIns !== 'object' || Object.keys(builtIns).length === 0) {
        builtIns = FALLBACK_BUILT_IN_ALERTS;
      }
      const merged = {};
      const baseNames = Object.keys(builtIns);
      for (let i = 0; i < baseNames.length; i += 1) {
        const name = baseNames[i];
        merged[name] = Object.assign({}, builtIns[name]);
      }
      const customNames = Object.keys(state.customAlerts || {});
      for (let i = 0; i < customNames.length; i += 1) {
        const name = customNames[i];
        const alert = state.customAlerts[name];
        if (!alert || typeof alert !== 'object') continue;
        merged[name] = merged[name]
          ? Object.assign({}, merged[name], alert)
          : Object.assign({}, alert, { name: name });
      }
      return merged;
    }

    function buildAlertsMenu() {
      clearEl(alertsMenu);
      const alerts = getAlertList();
      const names = Object.keys(alerts);
      for (let i = 0; i < names.length; i += 1) {
        const name = names[i];
        const alert = alerts[name] || {};
        const item = doc.createElement('button');
        item.type = 'button';
        item.className = 'alert-item';
        item.setAttribute('role', 'menuitem');
        item.setAttribute('data-alert-name', name);
        item.setAttribute('aria-label', 'Insert ' + (alert.displayName || name) + ' alert');
        const emojiEl = doc.createElement('span');
        emojiEl.className = 'alert-emoji';
        emojiEl.textContent = alert.emoji || '';
        const nameEl = doc.createElement('span');
        nameEl.className = 'alert-name';
        nameEl.textContent = alert.displayName || name.toUpperCase();
        item.appendChild(emojiEl);
        item.appendChild(nameEl);
        preventFocusSteal(item);
        item.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          closeAlertsMenu();
          if (state.closed || state.conflictPending) return;
          runCommand({ type: 'alert', name: name });
        });
        alertsMenu.appendChild(item);
      }
    }

    function closeAlertsMenu() {
      if (!state.alertsOpen && alertsMenu.hidden) return;
      state.alertsOpen = false;
      alertsMenu.hidden = true;
      alertsBtn.setAttribute('aria-expanded', 'false');
      alertsBtn.classList.remove('is-active');
    }

    function toggleAlertsMenu() {
      if (state.closed || state.conflictPending) return;
      closeLinkPopover(false);
      if (state.alertsOpen) {
        closeAlertsMenu();
        return;
      }
      buildAlertsMenu();
      state.alertsOpen = true;
      alertsMenu.hidden = false;
      alertsBtn.setAttribute('aria-expanded', 'true');
      alertsBtn.classList.add('is-active');
    }

    // Link / image popover ----------------------------------------------------

    function openLinkPopover(kind) {
      if (state.closed || state.conflictPending) return;
      closeAlertsMenu();
      const value = editor.getValue();
      const sel = clampSelection(editor.getSelection(), value.length);
      const selectedText = value.slice(sel.start, sel.end);
      const isImage = kind === 'image';
      state.linkPopover = {
        kind: isImage ? 'image' : 'link',
        savedSelection: sel
      };
      linkPopover.setAttribute('aria-label', isImage ? 'Insert image' : 'Insert link');
      popoverTitle.textContent = isImage ? 'Insert image' : 'Insert link';
      popoverLabelCaption.textContent = isImage ? 'Alt text' : 'Text';
      popoverLabelInput.setAttribute('aria-label', isImage ? 'Image alt text' : 'Link text');
      popoverLabelInput.placeholder = isImage ? 'Alt text (optional)' : 'Link text (optional)';
      popoverUrlInput.setAttribute('aria-label', isImage ? 'Image URL' : 'Link URL');
      popoverUrlInput.placeholder = isImage ? 'https://example.com/image.png' : 'https://example.com';
      popoverLabelInput.value = selectedText;
      popoverUrlInput.value = '';
      popoverLabelInput.classList.remove('error');
      popoverUrlInput.classList.remove('error');
      popoverError.textContent = '';
      popoverError.hidden = true;
      linkPopover.hidden = false;
      try {
        if (selectedText) popoverUrlInput.focus();
        else popoverLabelInput.focus();
      } catch (_error) {
        // focus best-effort
      }
    }

    function closeLinkPopover(restoreEditorFocus) {
      if (linkPopover.hidden && !state.linkPopover) return;
      linkPopover.hidden = true;
      state.linkPopover = null;
      popoverError.textContent = '';
      popoverError.hidden = true;
      popoverUrlInput.classList.remove('error');
      if (restoreEditorFocus && !state.closed && !state.conflictPending) {
        try {
          editor.focus();
        } catch (_error) {
          // ignore
        }
      }
    }

    function showPopoverError(message) {
      popoverError.textContent = message;
      popoverError.hidden = false;
      popoverUrlInput.classList.add('error');
      try {
        popoverUrlInput.focus();
      } catch (_error) {
        // ignore
      }
    }

    function handlePopoverInsert() {
      if (state.closed || !state.linkPopover || state.conflictPending) return;
      const kind = state.linkPopover.kind;
      const url = String(popoverUrlInput.value || '').trim();
      const label = String(popoverLabelInput.value || '');
      if (!url) {
        showPopoverError('URL is required.');
        return;
      }
      const commands = global.MdSnCommands || commandsApi;
      if (commands && typeof commands.isSafeUrl === 'function' && !commands.isSafeUrl(url)) {
        showPopoverError('Unsafe URL. Use http(s), mailto, or a relative path.');
        return;
      }
      const savedSel = state.linkPopover.savedSelection;
      closeLinkPopover(false);
      if (savedSel && typeof editor.setSelection === 'function') {
        editor.setSelection(savedSel.start, savedSel.end);
      }
      if (kind === 'image') {
        runCommand({ type: 'image', url: url, alt: label });
      } else {
        runCommand({ type: 'link', url: url, text: label });
      }
    }

    popoverInsert.addEventListener('click', function (event) {
      event.preventDefault();
      handlePopoverInsert();
    });
    popoverCancel.addEventListener('click', function (event) {
      event.preventDefault();
      closeLinkPopover(true);
    });
    popoverUrlInput.addEventListener('input', function () {
      popoverUrlInput.classList.remove('error');
      popoverError.textContent = '';
      popoverError.hidden = true;
    });
    function handlePopoverKeydown(event) {
      if (!event) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        handlePopoverInsert();
      } else if (event.key === 'Escape' || event.key === 'Esc') {
        event.preventDefault();
        event.stopPropagation();
        closeLinkPopover(true);
      }
    }
    popoverLabelInput.addEventListener('keydown', handlePopoverKeydown);
    popoverUrlInput.addEventListener('keydown', handlePopoverKeydown);

    // View tabs -----------------------------------------------------------------

    function setActiveView(view) {
      state.activeView = view === 'output' ? 'output' : 'preview';
      const isPreview = state.activeView === 'preview';
      previewTab.classList.toggle('active', isPreview);
      outputTab.classList.toggle('active', !isPreview);
      previewTab.setAttribute('aria-selected', isPreview ? 'true' : 'false');
      outputTab.setAttribute('aria-selected', isPreview ? 'false' : 'true');
      previewContent.hidden = !isPreview;
      outputContent.hidden = isPreview;
      rightPanelLabel.textContent = isPreview ? 'Preview' : 'ServiceNow Output';
    }
    previewTab.addEventListener('click', function () { setActiveView('preview'); });
    outputTab.addEventListener('click', function () { setActiveView('output'); });

    // Rendering -----------------------------------------------------------------

    function renderPreviewAndOutput() {
      const markdown = editor.getValue();
      let previewConverted = null;
      let outputConverted = null;
      try {
        previewConverted = convertMarkdown(markdown, true);
      } catch (_error) {
        previewConverted = null;
      }
      try {
        outputConverted = convertMarkdown(markdown, false);
      } catch (_error) {
        outputConverted = null;
      }
      if (previewConverted === null) {
        previewContent.textContent = 'Preview unavailable';
      } else if (sanitizerApi && typeof sanitizerApi.sanitizeHtml === 'function') {
        try {
          previewContent.innerHTML = sanitizerApi.sanitizeHtml(previewConverted);
        } catch (_error) {
          previewContent.textContent = 'Preview unavailable';
        }
      } else {
        // No sanitizer loaded: never inject unsanitized HTML.
        previewContent.textContent = previewConverted;
      }
      outputContent.textContent = outputConverted === null ? '' : outputConverted;
    }

    function updateStatsAndDiagnostics(text) {
      const value = typeof text === 'string' ? text : editor.getValue();
      let stats = { words: 0, chars: 0, lines: 0 };
      if (diagnosticsApi && typeof diagnosticsApi.getStats === 'function') {
        try {
          stats = diagnosticsApi.getStats(value) || stats;
        } catch (_error) {
          // keep zeroed stats
        }
      }
      const words = Number.isFinite(stats.words) ? stats.words : 0;
      const chars = Number.isFinite(stats.chars) ? stats.chars : 0;
      const lines = Number.isFinite(stats.lines) ? stats.lines : 0;
      statsEl.textContent = words + ' words · ' + chars + ' chars · ' + lines + ' lines';

      let warnings = [];
      if (diagnosticsApi && typeof diagnosticsApi.analyzeMarkdown === 'function') {
        try {
          warnings = diagnosticsApi.analyzeMarkdown(value) || [];
        } catch (_error) {
          warnings = [];
        }
      }
      clearEl(diagnosticsEl);
      if (!warnings.length) {
        diagnosticsEl.hidden = true;
        return;
      }
      diagnosticsEl.hidden = false;
      for (let i = 0; i < warnings.length; i += 1) {
        const warning = warnings[i] || {};
        const item = doc.createElement('div');
        item.className = 'diagnostic-item diagnostic-' + (warning.severity || 'warning');
        const severity = doc.createElement('span');
        severity.className = 'diagnostic-severity';
        severity.textContent = warning.severity || 'warning';
        item.appendChild(severity);
        if (warning.line != null) {
          const location = doc.createElement('span');
          location.className = 'diagnostic-location';
          location.textContent = 'Line ' + warning.line;
          item.appendChild(location);
        }
        const message = doc.createElement('span');
        message.className = 'diagnostic-message';
        message.textContent = warning.message || warning.code || 'Markdown warning';
        item.appendChild(message);
        diagnosticsEl.appendChild(item);
      }
    }

    function refreshDerived() {
      updateStatsAndDiagnostics(editor.getValue());
      renderPreviewAndOutput();
    }

    function schedulePreviewRender() {
      if (state.previewTimer !== null) {
        clearTimeout(state.previewTimer);
        state.previewTimer = null;
      }
      state.previewTimer = setTimeout(function () {
        state.previewTimer = null;
        if (state.closed) return;
        renderPreviewAndOutput();
      }, timings.previewDebounceMs);
    }

    // Read field fresh (used for reset paths)
    function readFieldValue() {
      try {
        if (adapter && typeof adapter.read === 'function') return normalizeText(adapter.read());
      } catch (_error) {
        // ignore
      }
      return normalizeText(state.fieldValue);
    }

    // Editor creation -----------------------------------------------------------

    const editor = editorFactory.create({
      parent: editorMount,
      root: shadow,
      value: initialFieldValue,
      onChange: handleEditorChange,
      onShortcut: handleShortcut
    });
    statusModeEl.textContent = 'Editor: ' + (editor.mode === 'codemirror' ? 'CodeMirror' : 'Native');

    function handleShortcut(command, event) {
      if (state.closed) return false;
      if (command === 'link') {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (state.conflictPending) return true;
        openLinkPopover('link');
        return true;
      }
      return false;
    }

    function runCommand(command) {
      if (state.closed || state.conflictPending) return;
      editor.applyCommand(command);
      try {
        editor.focus();
      } catch (_error) {
        // ignore
      }
    }

    function setEditorContentSilently(content, selection) {
      const text = typeof content === 'string' ? content : '';
      state.suppressEditorChange = true;
      try {
        editor.setValue(text, { silent: true });
      } finally {
        state.suppressEditorChange = false;
      }
      const sel = clampSelection(selection, text.length);
      try {
        editor.setSelection(sel.start, sel.end);
      } catch (_error) {
        // ignore
      }
    }

    // -------------------------------------------------------------------------
    // Draft autosave + lifecycle
    // -------------------------------------------------------------------------

    function clearAutosaveTimers() {
      if (state.debounceTimer !== null) {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
      }
      if (state.maxWaitTimer !== null) {
        clearTimeout(state.maxWaitTimer);
        state.maxWaitTimer = null;
      }
    }

    function clearAllTimers() {
      clearAutosaveTimers();
      if (state.previewTimer !== null) {
        clearTimeout(state.previewTimer);
        state.previewTimer = null;
      }
    }

    function scheduleAutosave() {
      if (state.debounceTimer !== null) {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
      }
      state.debounceTimer = setTimeout(function () {
        state.debounceTimer = null;
        flushDraft('autosave');
      }, timings.autosaveDebounceMs);
      if (state.maxWaitTimer === null) {
        state.maxWaitTimer = setTimeout(function () {
          state.maxWaitTimer = null;
          flushDraft('maxwait');
        }, timings.autosaveMaxWaitMs);
      }
    }

    function hasPendingDraft() {
      return state.hasUnsavedChanges || state.dirty || state.saveFailed ||
        state.debounceTimer !== null || state.maxWaitTimer !== null ||
        state.savePromise !== null;
    }

    function epochContextFromRecord(record) {
      if (!record || typeof record !== 'object') return { epoch: 0, isTombstone: false };
      const isTomb = protocol.isTombstone(record);
      return {
        epoch: Number.isInteger(record.epoch) ? record.epoch : 0,
        isTombstone: isTomb
      };
    }

    function buildFreshRecord(content, selection) {
      const record = protocol.createRecord(state.identity, {
        content: content,
        selection: selection,
        writerId: writerId,
        now: nowFn()
      });
      const ctx = state.epochContext || { epoch: 0, isTombstone: false };
      if (ctx.isTombstone) {
        if (record.epoch <= ctx.epoch) record.epoch = ctx.epoch + 1;
      } else if (ctx.epoch > record.epoch) {
        record.epoch = ctx.epoch;
      }
      return record;
    }

    function handleEditorChange(value, meta) {
      if (state.closed || state.suppressEditorChange) return;
      if (state.conflictPending) return;
      const text = typeof value === 'string' ? value : editor.getValue();
      state.editSeq += 1;
      state.hasUnsavedChanges = true;
      state.dirty = true;
      state.saveFailed = false;
      hideApplyError();
      updateStatsAndDiagnostics(text);
      schedulePreviewRender();
      setStatusSaving();
      scheduleAutosave();
    }

    async function performSave() {
      if (state.closed || state.conflictPending || state.discardInProgress) {
        return { ok: true, skipped: true };
      }
      const value = editor.getValue();
      if (!state.hasUnsavedChanges && !state.saveFailed) {
        if (!state.currentRecord || state.currentRecord.content === value) {
          return { ok: true, skipped: true };
        }
      }
      const selection = clampSelection(editor.getSelection(), value.length);
      let record;
      if (state.saveFailed && state.currentRecord && state.currentRecord.content === value) {
        record = cloneRecord(state.currentRecord);
        record.selection = selection;
      } else if (state.currentRecord) {
        record = protocol.markEdited(state.currentRecord, {
          content: value,
          selection: selection,
          now: nowFn(),
          writerId: writerId
        });
      } else {
        record = buildFreshRecord(value, selection);
      }
      const seq = state.editSeq;
      const token = state.token;
      const baseEpoch = state.baseEpoch;

      setStatusSaving();
      state.pendingMutations += 1;
      let res;
      try {
        res = await persistSave(record, baseEpoch);
      } catch (error) {
        res = { status: 'error', error: errorMessage(error) };
      } finally {
        state.pendingMutations = Math.max(0, state.pendingMutations - 1);
      }
      if (state.closed || state.token !== token) return { ok: false, stale: true };

      if (res && res.status === 'ok') {
        const saved = res.record && typeof res.record === 'object' ? res.record : record;
        state.lastLocalWriteSig = recordSignature(saved);
        state.currentRecord = cloneRecord(saved);
        state.baseEpoch = saved.epoch;
        state.epochContext = { epoch: saved.epoch, isTombstone: false };
        state.lastSavedContent = saved.content;
        state.saveFailed = false;
        hideExternalNotice();
        hideCloseConfirm();
        if (state.editSeq === seq) {
          state.hasUnsavedChanges = false;
          state.dirty = false;
          setStatusSaved(nowFn());
          if (state.bannerState && state.bannerState.kind === 'kept') hideBanner();
          if (state.externalNoticeRecord) hideExternalNotice();
        } else {
          state.hasUnsavedChanges = true;
          state.dirty = true;
          if (state.debounceTimer === null && state.maxWaitTimer === null) scheduleAutosave();
        }
        return { ok: true, record: state.currentRecord };
      }

      if (res && res.status === 'conflict') {
        state.currentRecord = cloneRecord(record);
        state.hasUnsavedChanges = true;
        state.dirty = true;
        state.saveFailed = false;
        setStatusConflict();
        state.externalNoticeRecord = res.record ? cloneRecord(res.record) : null;
        showExternalNotice(state.externalNoticeRecord, { reason: 'save-conflict' });
        return { ok: false, conflict: true, record: res.record || null };
      }

      state.currentRecord = cloneRecord(record);
      state.hasUnsavedChanges = true;
      state.dirty = true;
      state.saveFailed = true;
      setStatusSaveFailed();
      return { ok: false, error: (res && res.error) || 'Save failed' };
    }

    function flushDraft(reason) {
      clearAutosaveTimers();
      if (state.closed || state.conflictPending || state.discardInProgress || state.suppressFlushOnClose) {
        return Promise.resolve({ ok: true, skipped: true });
      }
      const prior = state.savePromise ? state.savePromise.catch(function () { return { ok: false }; }) : Promise.resolve();
      const run = prior.then(function () {
        return performSave(reason);
      }, function () {
        return performSave(reason);
      });
      const wrapped = run.then(function (result) {
        return result;
      }, function (error) {
        return { ok: false, error: errorMessage(error) };
      });
      state.savePromise = wrapped;
      wrapped.then(function () {
        if (state.savePromise === wrapped) state.savePromise = null;
      });
      return wrapped;
    }

    // -------------------------------------------------------------------------
    // Banners (restore / kept / discard confirm / external / errors)
    // -------------------------------------------------------------------------

    function hideBanner() {
      state.bannerState = null;
      state.discardConfirming = false;
      clearEl(bannerEl);
      bannerEl.hidden = true;
    }

    function renderBanner() {
      clearEl(bannerEl);
      const bs = state.bannerState;
      if (!bs) {
        bannerEl.hidden = true;
        return;
      }
      bannerEl.hidden = false;
      const record = bs.record || {};
      const savedTime = formatTime(record.updatedAt);

      if (bs.kind === 'kept') {
        bannerEl.className = 'draft-banner draft-kept-banner';
        if (state.discardConfirming) {
          const text = doc.createElement('span');
          text.className = 'draft-banner-text';
          text.textContent = 'Discard this draft? The ServiceNow field will not be changed.';
          bannerEl.appendChild(text);
          const actions = doc.createElement('span');
          actions.className = 'draft-banner-actions';
          actions.appendChild(makeActionButton('Discard draft', 'btn-banner btn-confirm-discard', confirmDiscard));
          actions.appendChild(makeActionButton('Cancel', 'btn-banner btn-cancel-discard', cancelDiscardConfirm));
          bannerEl.appendChild(actions);
          return;
        }
        const text = doc.createElement('span');
        text.className = 'draft-banner-text';
        text.textContent = 'Saved draft kept in storage · saved ' + savedTime;
        bannerEl.appendChild(text);
        const actions = doc.createElement('span');
        actions.className = 'draft-banner-actions';
        actions.appendChild(makeActionButton('Discard draft', 'btn-banner btn-discard-draft', beginDiscardConfirm));
        bannerEl.appendChild(actions);
        return;
      }

      bannerEl.className = 'draft-banner draft-restore-banner';
      if (state.discardConfirming) {
        const text = doc.createElement('span');
        text.className = 'draft-banner-text';
        text.textContent = 'Discard this draft? The ServiceNow field will not be changed.';
        bannerEl.appendChild(text);
        const actions = doc.createElement('span');
        actions.className = 'draft-banner-actions';
        actions.appendChild(makeActionButton('Discard draft', 'btn-banner btn-confirm-discard', confirmDiscard));
        actions.appendChild(makeActionButton('Cancel', 'btn-banner btn-cancel-discard', cancelDiscardConfirm));
        bannerEl.appendChild(actions);
        return;
      }

      const text = doc.createElement('span');
      text.className = 'draft-banner-text';
      text.appendChild(doc.createTextNode(
        'Unposted ' + state.fieldLabel + ' draft restored · saved ' + savedTime
      ));
      if (bs.reason === 'not-reapplied') {
        const note = doc.createElement('span');
        note.className = 'draft-restore-note';
        note.textContent = ' · Not yet reapplied to the field';
        text.appendChild(note);
      } else if (bs.action === 'restore-applied' && bs.fieldMatchesApplied) {
        const note = doc.createElement('span');
        note.className = 'draft-restore-note';
        note.textContent = ' · Last applied output matches the field';
        text.appendChild(note);
      }
      bannerEl.appendChild(text);

      const actions = doc.createElement('span');
      actions.className = 'draft-banner-actions';
      if (hasText(state.fieldValue) && normalizeText(state.fieldValue) !== normalizeText(record.content)) {
        actions.appendChild(makeActionButton(
          'Use field text instead',
          'btn-banner btn-use-field',
          handleUseFieldInstead
        ));
      }
      actions.appendChild(makeActionButton('Discard draft', 'btn-banner btn-discard-draft', beginDiscardConfirm));
      bannerEl.appendChild(actions);
    }

    function showRestoreBanner(record, action, reason, fieldMatchesApplied) {
      state.bannerState = {
        kind: 'restore',
        record: cloneRecord(record),
        action: action || 'restore-draft',
        reason: reason || null,
        fieldMatchesApplied: fieldMatchesApplied === true
      };
      state.discardConfirming = false;
      renderBanner();
    }

    function showKeptDraftBanner(record) {
      state.bannerState = {
        kind: 'kept',
        record: cloneRecord(record)
      };
      state.discardConfirming = false;
      renderBanner();
    }

    function beginDiscardConfirm() {
      if (!state.bannerState) return;
      state.discardConfirming = true;
      renderBanner();
    }

    function cancelDiscardConfirm() {
      state.discardConfirming = false;
      renderBanner();
    }

    function handleUseFieldInstead() {
      if (state.closed || state.conflictPending) return;
      const bs = state.bannerState;
      const record = bs ? bs.record : null;
      clearAutosaveTimers();
      state.token += 1;
      const fieldText = readFieldValue();
      state.fieldValue = fieldText;
      state.currentRecord = null;
      state.baseEpoch = undefined;
      state.epochContext = epochContextFromRecord(record);
      state.lastSavedContent = fieldText;
      state.hasUnsavedChanges = false;
      state.dirty = false;
      state.saveFailed = false;
      setEditorContentSilently(fieldText);
      refreshDerived();
      if (record) {
        state.keptDraftRecord = cloneRecord(record);
        state.bannerState = { kind: 'kept', record: cloneRecord(record) };
        state.discardConfirming = false;
        renderBanner();
      } else {
        hideBanner();
      }
      setInitialStatus();
      try {
        editor.focus();
      } catch (_error) {
        // ignore
      }
    }

    async function confirmDiscard() {
      if (state.closed || state.discardInProgress) return;
      const bs = state.bannerState;
      const record = (bs && bs.record) || state.currentRecord;
      clearAutosaveTimers();
      state.token += 1;
      state.discardInProgress = true;
      state.pendingMutations += 1;
      let res;
      try {
        res = await persistDiscarded(record, record ? record.epoch : undefined);
      } catch (error) {
        res = { status: 'error', error: errorMessage(error) };
      } finally {
        state.pendingMutations = Math.max(0, state.pendingMutations - 1);
      }
      if (state.closed) return;
      state.discardInProgress = false;
      const ok = res && res.status === 'ok';
      const notFound = res && res.status === 'error' && res.code === 'NOT_FOUND';
      if (!ok && !notFound) {
        if (res && res.status === 'conflict' && res.record) {
          state.externalNoticeRecord = cloneRecord(res.record);
          setStatusConflict();
          showExternalNotice(state.externalNoticeRecord, { reason: 'save-conflict' });
          notify('Draft changed in another tab — reload before discarding', 'error');
        } else {
          state.saveFailed = true;
          setStatusSaveFailed();
          notify('Could not discard draft: ' + ((res && res.error) || 'Unknown error'), 'error');
        }
        return;
      }
      state.currentRecord = null;
      state.conflictRecord = null;
      state.keptDraftRecord = null;
      state.bannerState = null;
      state.discardConfirming = false;
      state.hasUnsavedChanges = false;
      state.dirty = false;
      state.saveFailed = false;
      state.suppressFlushOnClose = true;
      clearEl(bannerEl);
      bannerEl.hidden = true;
      notify('Draft discarded — ServiceNow field unchanged', 'success');
      finalizeClose('discarded');
    }

    // Apply error / close confirm / external notices ----------------------------

    function showApplyError(message) {
      clearEl(applyErrorBannerEl);
      applyErrorBannerEl.hidden = false;
      const text = doc.createElement('span');
      text.className = 'draft-banner-text';
      text.textContent = message;
      applyErrorBannerEl.appendChild(text);
      const actions = doc.createElement('span');
      actions.className = 'draft-banner-actions';
      actions.appendChild(makeActionButton('Dismiss', 'btn-banner btn-dismiss-apply-error', hideApplyError));
      applyErrorBannerEl.appendChild(actions);
    }

    function hideApplyError() {
      clearEl(applyErrorBannerEl);
      applyErrorBannerEl.hidden = true;
    }

    function hideCloseConfirm() {
      clearEl(closeConfirmBannerEl);
      closeConfirmBannerEl.hidden = true;
    }

    function showCloseConfirm(reason) {
      state.closeConfirmReason = reason || 'close';
      clearEl(closeConfirmBannerEl);
      closeConfirmBannerEl.hidden = false;
      const text = doc.createElement('span');
      text.className = 'draft-banner-text';
      text.textContent = "Couldn't save your draft before closing.";
      closeConfirmBannerEl.appendChild(text);
      const actions = doc.createElement('span');
      actions.className = 'draft-banner-actions';
      actions.appendChild(makeActionButton('Retry', 'btn-banner btn-retry-close', function () { retryClose(); }));
      actions.appendChild(makeActionButton('Close without saving', 'btn-banner btn-close-without-saving', function () {
        const finalReason = state.closeConfirmReason || 'close';
        state.suppressFlushOnClose = true;
        finalizeClose(finalReason);
      }));
      closeConfirmBannerEl.appendChild(actions);
    }

    async function retryClose() {
      if (state.closed || state.closing) return;
      state.closing = true;
      let result;
      try {
        result = await flushDraft('close');
      } finally {
        state.closing = false;
      }
      if (state.closed) return;
      if (result && (result.ok || result.skipped || result.stale)) {
        finalizeClose(state.closeConfirmReason || 'close');
      } else {
        showCloseConfirm(state.closeConfirmReason || 'close');
      }
    }

    function hideExternalNotice() {
      clearEl(externalBannerEl);
      externalBannerEl.hidden = true;
      state.externalNoticeRecord = null;
    }

    function showExternalNotice(record, info) {
      const reason = info && info.reason ? info.reason : 'external-dirty';
      clearEl(externalBannerEl);
      externalBannerEl.hidden = false;
      const text = doc.createElement('span');
      text.className = 'draft-banner-text';
      const actions = doc.createElement('span');
      actions.className = 'draft-banner-actions';

      if (reason === 'external-dirty') {
        text.textContent = 'Draft changed in another tab. You have unsaved edits in this tab.';
        actions.appendChild(makeActionButton('Reload draft', 'btn-banner btn-reload-draft', function () { handleReloadDraft(); }));
        actions.appendChild(makeActionButton('Keep mine', 'btn-banner btn-keep-mine', function () { handleKeepMine(); }));
      } else if (reason === 'save-conflict') {
        text.textContent = 'Draft changed in another tab. Your latest edit was not saved.';
        actions.appendChild(makeActionButton('Reload draft', 'btn-banner btn-reload-draft', function () { handleReloadDraft(); }));
        actions.appendChild(makeActionButton('Keep mine', 'btn-banner btn-keep-mine', function () { handleKeepMine(); }));
      } else if (reason === 'external-reloaded') {
        text.textContent = 'Draft changed in another tab — reloaded.';
        actions.appendChild(makeActionButton('Dismiss', 'btn-banner btn-dismiss-notice', hideExternalNotice));
      } else if (reason === 'external-cleared') {
        text.textContent = 'Draft was cleared in another tab.';
        actions.appendChild(makeActionButton('Dismiss', 'btn-banner btn-dismiss-notice', hideExternalNotice));
      } else {
        text.textContent = 'Draft changed in another tab.';
        actions.appendChild(makeActionButton('Dismiss', 'btn-banner btn-dismiss-notice', hideExternalNotice));
      }
      externalBannerEl.appendChild(text);
      externalBannerEl.appendChild(actions);
    }

    // -------------------------------------------------------------------------
    // Restore decision + conflict chooser
    // -------------------------------------------------------------------------

    function showConflictChooser(record, fieldText) {
      state.conflictPending = true;
      state.conflictRecord = cloneRecord(record);
      conflictFieldPreview.textContent = hasText(fieldText) ? fieldText : '(empty)';
      conflictSavedPreview.textContent = hasText(record.content) ? record.content : '(empty)';
      const savedTime = formatTime(record.updatedAt);
      conflictSavedTitle.textContent = 'Saved Markdown · saved ' + savedTime;
      conflictSavedBtn.textContent = 'Restore saved Markdown from ' + savedTime;
      conflictOverlay.hidden = false;
      applyBtn.disabled = true;
      try {
        conflictFieldBtn.focus();
      } catch (_error) {
        // ignore
      }
    }

    function resolveConflictFieldText() {
      if (!state.conflictPending || state.closed) return;
      const stored = state.conflictRecord;
      state.conflictPending = false;
      conflictOverlay.hidden = true;
      applyBtn.disabled = false;
      const fieldText = state.fieldValue;
      state.currentRecord = null;
      state.baseEpoch = undefined;
      state.epochContext = epochContextFromRecord(stored);
      state.lastSavedContent = fieldText;
      state.hasUnsavedChanges = false;
      state.dirty = false;
      state.saveFailed = false;
      setEditorContentSilently(fieldText);
      refreshDerived();
      if (stored) {
        // Keep the stored draft untouched until the user edits (overwrites) or discards.
        state.keptDraftRecord = cloneRecord(stored);
        state.bannerState = { kind: 'kept', record: cloneRecord(stored) };
        state.discardConfirming = false;
        renderBanner();
      } else {
        hideBanner();
      }
      setInitialStatus();
      try {
        editor.focus();
      } catch (_error) {
        // ignore
      }
    }

    function resolveConflictRestoreSaved() {
      if (!state.conflictPending || state.closed) return;
      const stored = state.conflictRecord;
      state.conflictPending = false;
      conflictOverlay.hidden = true;
      applyBtn.disabled = false;
      if (!stored) return;
      state.currentRecord = cloneRecord(stored);
      state.baseEpoch = stored.epoch;
      state.epochContext = { epoch: stored.epoch, isTombstone: false };
      state.lastSavedContent = stored.content;
      state.hasUnsavedChanges = false;
      state.dirty = false;
      state.saveFailed = false;
      setEditorContentSilently(stored.content, stored.selection);
      refreshDerived();
      showRestoreBanner(stored, 'restore-draft', null, false);
      setInitialStatus();
      try {
        editor.focus();
      } catch (_error) {
        // ignore
      }
    }

    conflictFieldBtn.addEventListener('click', function (event) {
      event.preventDefault();
      resolveConflictFieldText();
    });
    conflictSavedBtn.addEventListener('click', function (event) {
      event.preventDefault();
      resolveConflictRestoreSaved();
    });

    function applyRestoreDecision(decision, record, fieldMatchesApplied) {
      const action = decision && decision.action ? decision.action : 'use-field';
      if (action === 'start-empty') {
        state.currentRecord = null;
        state.baseEpoch = undefined;
        state.epochContext = epochContextFromRecord(record);
        state.keptDraftRecord = null;
        state.lastSavedContent = '';
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        setEditorContentSilently('');
        refreshDerived();
        hideBanner();
        setInitialStatus();
        return;
      }
      if (action === 'use-field') {
        const fieldText = state.fieldValue;
        state.currentRecord = null;
        state.baseEpoch = undefined;
        state.epochContext = epochContextFromRecord(record);
        state.keptDraftRecord = null;
        state.lastSavedContent = fieldText;
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        setEditorContentSilently(fieldText);
        refreshDerived();
        hideBanner();
        setInitialStatus();
        return;
      }
      if (action === 'conflict') {
        state.currentRecord = null;
        state.baseEpoch = undefined;
        state.epochContext = epochContextFromRecord(record);
        state.keptDraftRecord = null;
        state.lastSavedContent = state.fieldValue;
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        // Editor already holds field text; keep it as the default while the chooser blocks.
        setEditorContentSilently(state.fieldValue);
        refreshDerived();
        hideBanner();
        setInitialStatus();
        showConflictChooser(record, state.fieldValue);
        return;
      }
      if (action === 'restore-draft' || action === 'restore-applied' || action === 'restore-newer') {
        state.currentRecord = cloneRecord(record);
        state.baseEpoch = record.epoch;
        state.epochContext = { epoch: record.epoch, isTombstone: false };
        state.keptDraftRecord = null;
        state.lastSavedContent = record.content;
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        setEditorContentSilently(record.content, record.selection);
        refreshDerived();
        showRestoreBanner(record, action, decision.reason || null, fieldMatchesApplied);
        setInitialStatus();
        return;
      }
      // Unknown action: fall back to field text.
      state.currentRecord = null;
      state.baseEpoch = undefined;
      state.lastSavedContent = state.fieldValue;
      setEditorContentSilently(state.fieldValue);
      refreshDerived();
      hideBanner();
      setInitialStatus();
    }

    async function initializeDraft() {
      const startToken = state.token;
      let record = null;
      let loadError = null;
      if (state.persist) {
        let loaded;
        try {
          loaded = await draftRequest({ action: DRAFT_ACTIONS.GET, key: state.key });
        } catch (error) {
          loaded = { status: 'error', error: errorMessage(error) };
        }
        if (state.closed || state.token !== startToken) return;
        if (loaded && loaded.status === 'ok') {
          record = loaded.record || null;
        } else {
          loadError = (loaded && loaded.error) || 'Draft load failed';
        }
      } else {
        record = sessionStore.get();
      }
      if (state.closed || state.token !== startToken) return;
      if (record && !protocol.validateRecord(record)) record = null;
      const fieldValue = state.fieldValue;
      const fieldMatchesRaw = normalizeText(fieldValue) === normalizeText(record ? record.content : '');
      let fieldMatchesApplied = false;
      if (record && record.lastApplied && typeof record.lastApplied.outputHash === 'string' && hasText(fieldValue)) {
        let hash = null;
        try {
          hash = await fingerprintText(fieldValue);
        } catch (_error) {
          hash = null;
        }
        if (state.closed || state.token !== startToken) return;
        fieldMatchesApplied = typeof hash === 'string' && hash === record.lastApplied.outputHash;
      }
      const decision = protocol.decideRestore({
        record: record,
        fieldValue: fieldValue,
        fieldMatchesApplied: fieldMatchesApplied,
        fieldMatchesRaw: fieldMatchesRaw
      });
      applyRestoreDecision(decision, record, fieldMatchesApplied);
      state.loadError = loadError;
      if (loadError && !state.conflictPending) {
        setStatusText('Draft unavailable — changes kept in memory', 'is-error', false);
      }
    }

    // -------------------------------------------------------------------------
    // Reload / Keep mine (external change resolution)
    // -------------------------------------------------------------------------

    async function handleReloadDraft() {
      if (state.closed) return;
      clearAutosaveTimers();
      state.token += 1;
      hideExternalNotice();
      hideCloseConfirm();
      let loaded = null;
      try {
        const result = await readStoredRecord();
        if (result && result.ok) loaded = result.record || null;
      } catch (_error) {
        loaded = null;
      }
      if (state.closed) return;
      if (loaded && protocol.validateRecord(loaded)) {
        adoptExternalRecord(loaded);
        // The user explicitly chose Reload draft, so the conflict notice is resolved.
        hideExternalNotice();
      } else {
        const fieldText = readFieldValue();
        state.fieldValue = fieldText;
        state.currentRecord = null;
        state.baseEpoch = undefined;
        state.epochContext = { epoch: 0, isTombstone: false };
        state.lastSavedContent = fieldText;
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        setEditorContentSilently(fieldText);
        refreshDerived();
        hideBanner();
        setInitialStatus();
      }
      try {
        editor.focus();
      } catch (_error) {
        // ignore
      }
    }

    function adoptExternalRecord(incoming) {
      const isTomb = protocol.isTombstone(incoming);
      clearAutosaveTimers();
      if (!isTomb && hasText(incoming.content)) {
        state.currentRecord = cloneRecord(incoming);
        state.baseEpoch = incoming.epoch;
        state.epochContext = { epoch: incoming.epoch, isTombstone: false };
        state.lastSavedContent = incoming.content;
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        setEditorContentSilently(incoming.content, incoming.selection);
        refreshDerived();
        hideBanner();
        state.externalNoticeRecord = cloneRecord(incoming);
        showExternalNotice(state.externalNoticeRecord, { reason: 'external-reloaded' });
        setStatusSaved(incoming.updatedAt);
      } else {
        const fieldText = readFieldValue();
        state.fieldValue = fieldText;
        state.currentRecord = null;
        state.baseEpoch = undefined;
        state.epochContext = epochContextFromRecord(incoming);
        state.lastSavedContent = fieldText;
        state.hasUnsavedChanges = false;
        state.dirty = false;
        state.saveFailed = false;
        if (editor.getValue() !== fieldText || state.keptDraftRecord) {
          setEditorContentSilently(fieldText);
          refreshDerived();
        }
        hideBanner();
        state.externalNoticeRecord = cloneRecord(incoming);
        showExternalNotice(state.externalNoticeRecord, { reason: 'external-cleared' });
        setInitialStatus();
      }
    }

    async function handleKeepMine() {
      if (state.closed) return;
      const stored = state.externalNoticeRecord ? cloneRecord(state.externalNoticeRecord) : null;
      hideExternalNotice();
      if (stored) {
        const storedIsTomb = protocol.isTombstone(stored);
        state.baseEpoch = stored.epoch;
        if (state.currentRecord) {
          const nextEpoch = storedIsTomb
            ? Math.max(state.currentRecord.epoch, stored.epoch + 1)
            : Math.max(state.currentRecord.epoch, stored.epoch);
          if (nextEpoch !== state.currentRecord.epoch) {
            state.currentRecord = Object.assign({}, state.currentRecord, { epoch: nextEpoch });
          }
        } else {
          state.epochContext = {
            epoch: Number.isInteger(stored.epoch) ? stored.epoch : 0,
            isTombstone: storedIsTomb
          };
        }
      }
      state.saveFailed = false;
      state.hasUnsavedChanges = true;
      await flushDraft('keep-mine');
      if (!state.closed) {
        try {
          editor.focus();
        } catch (_error) {
          // ignore
        }
      }
    }

    // Storage change listener (external writers) --------------------------------

    function handleStorageChanged(changes, areaName) {
      if (state.closed) return;
      if (areaName && areaName !== 'local') return;
      if (!changes || !Object.prototype.hasOwnProperty.call(changes, state.key)) return;
      if (state.pendingMutations > 0) return;
      const change = changes[state.key];
      const incoming = change ? change.newValue : undefined;
      if (!incoming) return;
      if (!protocol.validateRecord(incoming)) return;
      const sig = recordSignature(incoming);
      if (sig === state.lastLocalWriteSig) return;
      if (state.currentRecord && recordSignature(state.currentRecord) === sig) return;
      if (state.conflictPending || state.discardInProgress) return;
      if (state.externalNoticeRecord && recordSignature(state.externalNoticeRecord) === sig) return;
      if (state.hasUnsavedChanges || state.dirty || state.saveFailed || state.savePromise) {
        state.externalNoticeRecord = cloneRecord(incoming);
        showExternalNotice(state.externalNoticeRecord, { reason: 'external-dirty' });
        return;
      }
      adoptExternalRecord(incoming);
    }

    // -------------------------------------------------------------------------
    // Copy / download / snippets
    // -------------------------------------------------------------------------

    async function copyText(text) {
      let copied = false;
      try {
        const nav = (win && win.navigator) || global.navigator;
        if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
          await nav.clipboard.writeText(text);
          copied = true;
        }
      } catch (_error) {
        copied = false;
      }
      if (!copied) {
        try {
          const temp = doc.createElement('textarea');
          temp.value = text;
          temp.setAttribute('readonly', '');
          temp.style.position = 'fixed';
          temp.style.left = '-9999px';
          temp.style.top = '0';
          doc.body.appendChild(temp);
          try {
            if (typeof temp.select === 'function') temp.select();
            if (typeof doc.execCommand === 'function') copied = doc.execCommand('copy') === true;
          } finally {
            if (temp.parentNode) temp.parentNode.removeChild(temp);
          }
        } catch (_error) {
          copied = false;
        }
      }
      return copied;
    }

    async function handleCopy(kind) {
      if (state.closed) return;
      let text;
      if (kind === 'markdown') {
        text = editor.getValue();
      } else {
        try {
          text = convertMarkdown(editor.getValue(), false);
        } catch (error) {
          notify('Conversion error: ' + errorMessage(error), 'error');
          return;
        }
      }
      const copied = await copyText(text);
      if (copied) {
        notify(kind === 'markdown' ? 'Markdown copied' : 'Converted output copied', 'success');
      } else {
        notify('Copy failed', 'error');
      }
    }

    function handleDownload(kind) {
      if (state.closed) return;
      let text;
      let ext;
      let mime;
      if (kind === 'markdown') {
        text = editor.getValue();
        ext = 'md';
        mime = 'text/markdown;charset=utf-8';
      } else {
        try {
          text = convertMarkdown(editor.getValue(), false);
        } catch (error) {
          notify('Conversion error: ' + errorMessage(error), 'error');
          return;
        }
        ext = 'html';
        mime = 'text/html;charset=utf-8';
      }
      const filename = 'mdsn-' + slugify(fieldName) + '-' + formatFileStamp(nowFn()) + '.' + ext;
      try {
        const BlobCtor = (win && win.Blob) || global.Blob || (typeof Blob !== 'undefined' ? Blob : null);
        if (!BlobCtor) throw new Error('Blob unavailable');
        const blob = new BlobCtor([text], { type: mime });
        const urlCandidates = [global.URL, win && win.URL, typeof URL !== 'undefined' ? URL : null];
        let UrlApi = null;
        for (let i = 0; i < urlCandidates.length; i += 1) {
          const candidate = urlCandidates[i];
          if (candidate && typeof candidate.createObjectURL === 'function') {
            UrlApi = candidate;
            break;
          }
        }
        if (!UrlApi) throw new Error('Object URLs unavailable');
        const url = UrlApi.createObjectURL(blob);
        const link = doc.createElement('a');
        link.href = url;
        link.download = filename;
        link.style.display = 'none';
        doc.body.appendChild(link);
        try {
          if (typeof link.click === 'function') link.click();
        } finally {
          if (link.parentNode) link.parentNode.removeChild(link);
        }
        const revoke = function () {
          try {
            if (UrlApi && typeof UrlApi.revokeObjectURL === 'function') UrlApi.revokeObjectURL(url);
          } catch (_error) {
            // ignore
          }
        };
        const setT = (win && typeof win.setTimeout === 'function') ? win.setTimeout : setTimeout;
        setT(revoke, 0);
        notify('Download started', 'success');
      } catch (error) {
        notify('Download failed: ' + errorMessage(error), 'error');
      }
    }

    // Snippets ------------------------------------------------------------------

    let pendingSnippetContent = null;

    function showNamePrompt(content) {
      if (state.closed) return;
      pendingSnippetContent = content;
      saveMdBtn.style.display = 'none';
      saveConvertedBtn.style.display = 'none';
      namePrompt.style.display = 'flex';
      namePromptInput.value = '';
      namePromptInput.classList.remove('error');
      confirmSnippetBtn.disabled = false;
      try {
        namePromptInput.focus();
      } catch (_error) {
        // ignore
      }
    }

    function hideNamePrompt() {
      namePrompt.style.display = 'none';
      saveMdBtn.style.display = '';
      saveConvertedBtn.style.display = '';
      pendingSnippetContent = null;
      namePromptInput.classList.remove('error');
      confirmSnippetBtn.disabled = false;
    }

    function storageGet(keys) {
      return new Promise(function (resolve) {
        if (!snippetsStorage || typeof snippetsStorage.get !== 'function') {
          resolve({});
          return;
        }
        let settled = false;
        const finish = function (result) {
          if (settled) return;
          settled = true;
          resolve(result && typeof result === 'object' ? result : {});
        };
        try {
          const maybe = snippetsStorage.get(keys, finish);
          if (maybe && typeof maybe.then === 'function') {
            maybe.then(finish, function () { finish({}); });
          }
        } catch (_error) {
          finish({});
        }
      });
    }

    function storageSet(items) {
      return new Promise(function (resolve) {
        if (!snippetsStorage || typeof snippetsStorage.set !== 'function') {
          resolve(false);
          return;
        }
        let settled = false;
        const finish = function (ok) {
          if (settled) return;
          settled = true;
          resolve(ok === undefined ? true : !!ok);
        };
        try {
          const maybe = snippetsStorage.set(items, function () { finish(true); });
          if (maybe && typeof maybe.then === 'function') {
            maybe.then(function () { finish(true); }, function () { finish(false); });
          }
        } catch (_error) {
          finish(false);
        }
      });
    }

    async function saveSnippetFromPrompt() {
      if (state.closed) return;
      const name = String(namePromptInput.value || '').trim();
      if (!name) {
        namePromptInput.classList.add('error');
        try {
          namePromptInput.focus();
        } catch (_error) {
          // ignore
        }
        return;
      }
      if (confirmSnippetBtn.disabled) return;
      confirmSnippetBtn.disabled = true;
      const result = await storageGet(['snippets']);
      const updated = Array.isArray(result.snippets) ? result.snippets.slice() : [];
      let id = String(Date.now());
      let suffix = 0;
      while (updated.some(function (entry) { return entry && entry.id === id; })) {
        suffix += 1;
        id = Date.now() + '-' + suffix;
      }
      updated.push({ id: id, name: name, content: pendingSnippetContent });
      const ok = await storageSet({ snippets: updated });
      if (state.closed) return;
      if (!ok) {
        confirmSnippetBtn.disabled = false;
        notify('Failed to save snippet', 'error');
        return;
      }
      notify('Snippet saved!', 'success');
      hideNamePrompt();
    }

    saveMdBtn.addEventListener('click', function () {
      if (state.closed || state.conflictPending) return;
      showNamePrompt(editor.getValue());
    });

    saveConvertedBtn.addEventListener('click', function () {
      if (state.closed || state.conflictPending) return;
      let content = editor.getValue();
      try {
        content = convertMarkdown(editor.getValue(), false);
      } catch (_error) {
        // fall back to raw markdown
      }
      showNamePrompt(content);
    });

    confirmSnippetBtn.addEventListener('click', function () {
      saveSnippetFromPrompt();
    });
    dismissSnippetBtn.addEventListener('click', function () {
      hideNamePrompt();
      try {
        editor.focus();
      } catch (_error) {
        // ignore
      }
    });
    namePromptInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        saveSnippetFromPrompt();
      } else if (event.key === 'Escape' || event.key === 'Esc') {
        event.preventDefault();
        event.stopPropagation();
        hideNamePrompt();
        try {
          editor.focus();
        } catch (_error) {
          // ignore
        }
      }
    });

    function isPickerOpen() {
      const handle = state.snippetPickerHandle;
      if (!handle) return false;
      if (typeof handle.isOpen === 'function') {
        try {
          return !!handle.isOpen();
        } catch (_error) {
          return false;
        }
      }
      return true;
    }

    function closePickerHandle() {
      const handle = state.snippetPickerHandle;
      state.snippetPickerHandle = null;
      if (!handle || typeof handle.close !== 'function') return;
      try {
        handle.close();
      } catch (_error) {
        // ignore
      }
    }

    function toggleSnippetPicker(anchor) {
      if (state.closed || state.conflictPending) return;
      if (isPickerOpen()) {
        closePickerHandle();
        return;
      }
      closeAlertsMenu();
      closeLinkPopover(false);
      if (!snippetsApi || typeof snippetsApi.open !== 'function') {
        notify('Snippet picker unavailable', 'error');
        return;
      }
      state.snippetOpenedAt = Date.now();
      try {
        state.snippetPickerHandle = snippetsApi.open({
          anchor: anchor,
          onInsert: function (content) {
            state.snippetPickerHandle = null;
            runCommand({ type: 'snippet', content: content });
          },
          onDelete: function () {},
          storage: snippetsStorage || undefined,
          document: doc
        });
      } catch (error) {
        state.snippetPickerHandle = null;
        notify('Could not open snippets: ' + errorMessage(error), 'error');
      }
    }

    // -------------------------------------------------------------------------
    // Apply
    // -------------------------------------------------------------------------

    async function handleApply() {
      if (state.closed || state.applying || state.conflictPending) return;
      state.applying = true;
      applyBtn.disabled = true;
      hideApplyError();
      try {
        let saveResult = { ok: true };
        if (hasPendingDraft()) {
          saveResult = await flushDraft('apply');
        }
        if (state.closed) return;
        if (state.conflictPending) return;
        if (saveResult && saveResult.conflict) return;
        const markdown = editor.getValue();
        let converted;
        try {
          converted = convertMarkdown(markdown, false);
        } catch (error) {
          showApplyError('Conversion failed: ' + errorMessage(error));
          notify('Error: ' + errorMessage(error), 'error');
          return;
        }

        let rawResult;
        if (typeof opts.applyField === 'function') {
          try {
            rawResult = await opts.applyField(markdown, converted);
          } catch (error) {
            rawResult = { ok: false, error: errorMessage(error) };
          }
        } else if (adapter && typeof adapter.write === 'function') {
          try {
            rawResult = await adapter.write(converted);
          } catch (error) {
            rawResult = { ok: false, error: errorMessage(error) };
          }
        } else {
          rawResult = { ok: false, error: 'No apply handler configured' };
        }
        if (state.closed) return;
        const normalized = normalizeApplyResult(rawResult);
        if (!normalized.ok) {
          const message = normalized.error || 'Unknown error';
          showApplyError('Apply failed: ' + message);
          notify('Error: ' + message, 'error');
          return;
        }

        const outputText = typeof normalized.converted === 'string'
          ? normalized.converted
          : converted;
        let outputHash = typeof normalized.outputHash === 'string' && normalized.outputHash
          ? normalized.outputHash
          : null;
        if (!outputHash) {
          try {
            outputHash = await fingerprintText(outputText);
          } catch (_error) {
            outputHash = await localFingerprint(outputText, win);
          }
        }
        if (state.closed) return;

        // If there is no draft record at all (e.g. applying the field text
        // unchanged with no edits), there is nothing to mark applied.
        let draftStateOk = false;
        const recordForApply = state.currentRecord;
        if (!recordForApply) {
          draftStateOk = true;
        } else if (!protocol.isTombstone(recordForApply)) {
          const tokenBefore = state.token;
          state.pendingMutations += 1;
          let res;
          try {
            res = await persistApplied(recordForApply, {
              baseEpoch: recordForApply.epoch,
              outputHash: outputHash,
              outputLength: outputText.length,
              editorRevision: recordForApply.revision
            });
          } catch (error) {
            res = { status: 'error', error: errorMessage(error) };
          } finally {
            state.pendingMutations = Math.max(0, state.pendingMutations - 1);
          }
          if (!state.closed && state.token === tokenBefore && res && res.status === 'ok' && res.record) {
            state.currentRecord = cloneRecord(res.record);
            state.baseEpoch = res.record.epoch;
            state.currentRecord.lastApplied = res.record.lastApplied || state.currentRecord.lastApplied;
            state.lastLocalWriteSig = recordSignature(state.currentRecord);
            state.hasUnsavedChanges = false;
            state.dirty = false;
            state.saveFailed = false;
            draftStateOk = true;
          }
        }

        if (typeof opts.onApply === 'function') {
          try {
            opts.onApply({
              markdown: markdown,
              converted: outputText,
              outputHash: outputHash,
              record: state.currentRecord ? cloneRecord(state.currentRecord) : null,
              result: rawResult
            });
          } catch (_callbackError) {
            // callback failures must not turn a successful field write into an error
          }
        }
        state.suppressFlushOnClose = true;
        state.applying = false;
        if (draftStateOk) notify('Applied!', 'success');
        else notify('Applied to field, but draft status could not be updated', 'error');
        finalizeClose('applied');
      } finally {
        if (!state.closed) {
          state.applying = false;
          applyBtn.disabled = false;
        }
      }
    }

    // -------------------------------------------------------------------------
    // Close / cleanup
    // -------------------------------------------------------------------------

    function finalizeClose(reason) {
      if (state.closed) return;
      state.closed = true;
      state.token += 1;
      clearAllTimers();
      closeLinkPopover(false);
      closeAlertsMenu();
      closePickerHandle();
      hideApplyError();
      removeListeners();
      try {
        editor.destroy();
      } catch (_error) {
        // ignore
      }
      if (host.parentNode) host.parentNode.removeChild(host);
      if (activeInstance === instance) activeInstance = null;
      try {
        if (win.__mdSnModalOpen === true || win.__mdSnModalOpen === instance) {
          delete win.__mdSnModalOpen;
        }
      } catch (_error) {
        try {
          win.__mdSnModalOpen = false;
        } catch (__error) {
          // ignore
        }
      }
      if (trigger && typeof trigger.focus === 'function') {
        try {
          trigger.focus();
        } catch (_error) {
          // ignore
        }
      }
      if (typeof opts.onClose === 'function') {
        try {
          opts.onClose({
            reason: reason || 'close',
            applied: reason === 'applied',
            discarded: reason === 'discarded',
            key: state.key
          });
        } catch (_error) {
          // ignore
        }
      }
    }

    function requestClose(reason, closeOptions) {
      const co = closeOptions || {};
      if (state.closed) return Promise.resolve(false);
      if (state.closing && state.closingPromise) return state.closingPromise;
      if (co.skipFlush || state.suppressFlushOnClose) {
        finalizeClose(reason);
        return Promise.resolve(true);
      }
      if (state.conflictPending) {
        // Nothing was edited; the stored draft is untouched.
        finalizeClose(reason);
        return Promise.resolve(true);
      }
      if (!hasPendingDraft()) {
        finalizeClose(reason);
        return Promise.resolve(true);
      }
      state.closing = true;
      const promise = (async function () {
        let result;
        try {
          result = await flushDraft('close');
        } finally {
          state.closing = false;
          state.closingPromise = null;
        }
        if (state.closed) return true;
        if (result && (result.ok || result.skipped || result.stale)) {
          finalizeClose(reason);
          return true;
        }
        showCloseConfirm(reason);
        return false;
      })();
      state.closingPromise = promise;
      return promise;
    }

    // -------------------------------------------------------------------------
    // Listeners
    // -------------------------------------------------------------------------

    const handledKeyEvents = typeof WeakSet === 'function' ? new WeakSet() : null;

    function getDeepActiveElement() {
      let active = doc.activeElement || null;
      if (active === host) {
        try {
          if (shadow.activeElement) active = shadow.activeElement;
        } catch (_error) {
          // ignore
        }
      }
      if (!active || active === host) {
        try {
          if (shadow.activeElement) active = shadow.activeElement;
        } catch (_error) {
          // ignore
        }
      }
      return active;
    }

    function isElementVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      let node = el;
      let depth = 0;
      while (node && depth < 50) {
        if (node.nodeType === 1) {
          if (node.hidden) return false;
          if (node.getAttribute && node.getAttribute('hidden') !== null) return false;
          if (node.disabled) return false;
          if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return false;
          const style = node.style;
          if (style) {
            const display = String(style.display || '').toLowerCase();
            const visibility = String(style.visibility || '').toLowerCase();
            if (display === 'none' || visibility === 'hidden') return false;
          }
        }
        if (node === shadow) break;
        node = node.parentNode || null;
        depth += 1;
      }
      return true;
    }

    function getFocusableElements(scope) {
      const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), .cm-content';
      let nodes = [];
      try {
        nodes = Array.prototype.slice.call(scope.querySelectorAll(selector));
      } catch (_error) {
        nodes = [];
      }
      const result = [];
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (!el) continue;
        if (el.type === 'hidden') continue;
        if (el.getAttribute && el.getAttribute('tabindex') === '-1') continue;
        if (!isElementVisible(el)) continue;
        result.push(el);
      }
      return result;
    }

    function handleFocusTrap(event) {
      const scope = state.conflictPending ? conflictOverlay : shadow;
      const focusables = getFocusableElements(scope);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const active = getDeepActiveElement();
      const index = focusables.indexOf(active);
      if (event.shiftKey) {
        if (index <= 0) {
          event.preventDefault();
          try { focusables[focusables.length - 1].focus(); } catch (_error) { /* ignore */ }
        }
      } else if (index === -1 || index === focusables.length - 1) {
        event.preventDefault();
        try { focusables[0].focus(); } catch (_error) { /* ignore */ }
      }
    }

    function handleKeydown(event) {
      if (state.closed || !event) return;
      if (handledKeyEvents) {
        if (handledKeyEvents.has(event)) return;
        handledKeyEvents.add(event);
      }
      const key = event.key;
      if (key === 'Escape' || key === 'Esc') {
        if (!linkPopover.hidden || state.linkPopover) {
          event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          closeLinkPopover(true);
          return;
        }
        if (state.alertsOpen) {
          event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          closeAlertsMenu();
          return;
        }
        if (isPickerOpen()) {
          event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          closePickerHandle();
          return;
        }
        if (namePrompt.style.display === 'flex') {
          event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          hideNamePrompt();
          return;
        }
        if (state.discardConfirming) {
          event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          cancelDiscardConfirm();
          return;
        }
        if (typeof event.preventDefault === 'function') event.preventDefault();
        requestClose('escape');
        return;
      }
      if (key === 'Tab') {
        handleFocusTrap(event);
      }
    }

    function handleShadowClick(event) {
      if (state.closed) return;
      const target = event && event.target;
      if (state.alertsOpen && target && !alertsWrapper.contains(target)) {
        closeAlertsMenu();
      }
      if (!linkPopover.hidden && target && !linkPopover.contains(target)) {
        let onTrigger = false;
        if (target.closest) {
          try {
            onTrigger = !!target.closest('[data-action="link"], [data-action="image"]');
          } catch (_error) {
            onTrigger = false;
          }
        }
        if (!onTrigger) closeLinkPopover(false);
      }
    }

    // Toolbar interactions
    closeBtn.addEventListener('click', function () { requestClose('close-button'); });
    cancelBtn.addEventListener('click', function () { requestClose('close-button'); });
    applyBtn.addEventListener('click', function () { handleApply(); });
    overlay.addEventListener('click', function (event) {
      if (event && event.target === overlay) requestClose('overlay');
    });
    shadow.addEventListener('click', handleShadowClick);
    shadow.addEventListener('keydown', handleKeydown, false);
    doc.addEventListener('keydown', handleKeydown, false);
    stateDraftEvents();

    const storageChangeApi = chromeApi && chromeApi.storage && chromeApi.storage.onChanged;
    const hasStorageListener = !!(state.persist && storageChangeApi &&
      typeof storageChangeApi.addListener === 'function');
    if (hasStorageListener) {
      try {
        storageChangeApi.addListener(handleStorageChanged);
      } catch (_error) {
        // ignore
      }
    }

    function onVisibilityChange() {
      if (state.closed) return;
      let vis = '';
      try { vis = doc.visibilityState || ''; } catch (_error) { vis = ''; }
      if (vis === 'hidden') flushDraft('visibility');
    }
    function onPageHide() {
      if (state.closed) return;
      flushDraft('pagehide');
    }
    doc.addEventListener('visibilitychange', onVisibilityChange);
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('pagehide', onPageHide);
    }

    function removeListeners() {
      try {
        shadow.removeEventListener('click', handleShadowClick);
        shadow.removeEventListener('keydown', handleKeydown, false);
        doc.removeEventListener('keydown', handleKeydown, false);
        doc.removeEventListener('visibilitychange', onVisibilityChange);
        if (win && typeof win.removeEventListener === 'function') {
          win.removeEventListener('pagehide', onPageHide);
        }
        if (hasStorageListener) storageChangeApi.removeListener(handleStorageChanged);
      } catch (_error) {
        // ignore
      }
    }

    function stateDraftEvents() {
      statusDraftEl.addEventListener('click', function () {
        if (state.closed || state.closing || state.conflictPending) return;
        if (state.saveFailed) flushDraft('retry');
      });
      retryBtn.addEventListener('click', function () {
        if (state.closed || state.closing || state.conflictPending) return;
        flushDraft('retry');
      });
    }

    // Initial banner for session-only / low-confidence identities
    if (!state.persist) {
      sessionBannerEl.hidden = false;
    }
    setActiveView('preview');

    // Expose to page guard + active instance BEFORE async init.
    win.__mdSnModalOpen = true;

    // Attach to DOM, initialize editor-derived UI.
    doc.body.appendChild(host);

    refreshDerived();
    setInitialStatus();

    const handle = {
      host: host,
      shadowRoot: shadow,
      editor: editor,
      key: key,
      identity: cloneRecord(identity),
      persist: persist,
      close: function (reason) { return requestClose(reason || 'api'); },
      flushDraft: function (reason) { return flushDraft(reason || 'manual'); },
      getRecord: function () { return state.currentRecord ? cloneRecord(state.currentRecord) : null; },
      getState: function () {
        return {
          closed: state.closed,
          conflictPending: state.conflictPending,
          hasUnsavedChanges: state.hasUnsavedChanges,
          persist: state.persist,
          key: state.key,
          activeView: state.activeView,
          record: state.currentRecord ? cloneRecord(state.currentRecord) : null
        };
      }
    };

    const instance = {
      host: host,
      shadowRoot: shadow,
      editor: editor,
      requestClose: requestClose,
      flushDraft: flushDraft,
      finalizeClose: finalizeClose,
      getRecord: handle.getRecord,
      getState: handle.getState,
      key: key,
      persist: persist
    };
    activeInstance = instance;

    // Focus the editor without stealing focus on later async restore invalidations.
    try {
      editor.focus();
    } catch (_error) {
      // ignore
    }

    const readyPromise = initializeDraft().then(function () {
      return handle;
    }, function (error) {
      try { console.warn('[MD-SN Modal] Draft initialization failed:', error); } catch (_e) { /* ignore */ }
      if (!state.closed) {
        setStatusText('Draft unavailable — changes kept in memory', 'is-error', false);
      }
      return handle;
    });

    handle.ready = readyPromise;
    // Decorate the promise with handle members so sync callers can use
    // `const modal = MdSnModal.open(...); modal.close()` and async callers can
    // `const handle = await MdSnModal.open(...)` to wait for restore.
    const hybrid = readyPromise;
    Object.keys(handle).forEach(function (k) {
      if (k === 'ready') return;
      try {
        hybrid[k] = handle[k];
      } catch (_error) {
        // ignore read-only promise props
      }
    });
    hybrid.ready = hybrid;
    return hybrid;
  }

  const api = {
    open: open,
    close: function () {
      if (!activeInstance) return Promise.resolve(false);
      return activeInstance.requestClose('api');
    },
    isOpen: function () {
      return !!activeInstance;
    },
    HOST_CLASS: HOST_CLASS,
    SESSION_PREFIX: SESSION_PREFIX,
    DRAFT_ACTIONS: DRAFT_ACTIONS,
    DEFAULT_TIMINGS: DEFAULT_TIMINGS
  };

  global.MdSnModal = api;
  if (typeof window !== 'undefined' && window && window !== global) {
    window.MdSnModal = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
