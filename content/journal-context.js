/**
 * MD-SN Journal Context
 * ---------------------
 * Resolves a lightweight, pure-ish identity for a journal adapter/element:
 *   { origin, table, recordType, recordId, field, confidence }
 *
 * Identity rules:
 *   - sys_id: URL sys_id/sysparm_sys_id or hidden input sys_id (high)
 *   - new: new-record page / sys_id=-1 / known table without record id.
 *          recordId is tab/frame scoped (sessionContext or sessionStorage
 *          helper), stable only within that tab. confidence high for the
 *          session scope.
 *   - page: no table/record identity; recordId is a sanitized pathname (no
 *          query params). Low confidence; shouldPersist() is false.
 *
 * Volatile query params (sysparm_record_rows, sysparm_record_list, etc.) are
 * never part of the identity. Draft keys should be computed by
 * MdSnDraftProtocol.makeKey(identity).
 *
 * Exposed global: MdSnJournalContext
 */
(function (global) {
  'use strict';

  const VOLATILE_PARAMS = [
    'sysparm_record_rows',
    'sysparm_record_list',
    'sysparm_record_columns',
    'sysparm_record_showlist',
    'sysparm_list_search',
    'sysparm_query',
    'sysparm_view',
    'sysparm_stack',
    'sysparm_filter',
    'sysparm_list_ref',
    'sysparm_list_related',
    'sysparm_goto',
    'sysparm_nameofstack'
  ];

  function getDocumentFor(node) {
    if (!node) return global.document || (global.window && global.window.document) || null;
    if (node.nodeType === 9) return node;
    if (node.ownerDocument) return node.ownerDocument;
    return global.document || (global.window && global.window.document) || null;
  }

  function getWindowFor(node) {
    const doc = getDocumentFor(node);
    return (doc && doc.defaultView) || global.window || global;
  }

  function getAttribute(element, name) {
    if (!element || typeof element.getAttribute !== 'function') return null;
    try {
      return element.getAttribute(name);
    } catch (_) {
      return null;
    }
  }

  function parseUrl(raw, base) {
    try {
      const URLCtor = global.URL || URL;
      return new URLCtor(raw, base || 'https://localhost');
    } catch (_) {
      return null;
    }
  }

  function normalizeLocation(location, fallbackNode) {
    let loc = location;
    if (!loc) {
      const doc = getDocumentFor(fallbackNode);
      const win = (doc && doc.defaultView) || global.window;
      loc = (win && win.location) || global.location;
    }
    if (!loc) return { origin: '', pathname: '/', search: '' };

    if (typeof loc === 'string') {
      const parsed = parseUrl(loc, 'https://localhost');
      if (parsed) {
        return { origin: parsed.origin, pathname: parsed.pathname || '/', search: parsed.search || '' };
      }
      const qIndex = loc.indexOf('?');
      return {
        origin: '',
        pathname: qIndex === -1 ? loc : loc.slice(0, qIndex) || '/',
        search: qIndex === -1 ? '' : loc.slice(qIndex)
      };
    }

    let origin = typeof loc.origin === 'string' ? loc.origin : '';
    let pathname = typeof loc.pathname === 'string' ? loc.pathname : '';
    let search = typeof loc.search === 'string' ? loc.search : '';

    if ((!pathname || !origin) && typeof loc.href === 'string') {
      const parsed = parseUrl(loc.href);
      if (parsed) {
        if (!origin) origin = parsed.origin;
        if (!pathname) pathname = parsed.pathname;
        if (!search) search = parsed.search;
      }
    }
    if (search && search.charAt(0) !== '?') search = '?' + search;
    if (!pathname) pathname = '/';
    return { origin, pathname, search };
  }

  function parseParams(search) {
    const params = Object.create(null);
    const raw = String(search || '').replace(/^\?/, '');
    if (!raw) return params;
    const parts = raw.split('&');
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      const eq = part.indexOf('=');
      const rawKey = eq === -1 ? part : part.slice(0, eq);
      const rawVal = eq === -1 ? '' : part.slice(eq + 1);
      const decode = (value) => {
        try {
          return decodeURIComponent(value.replace(/\+/g, ' '));
        } catch (_) {
          return value;
        }
      };
      const key = decode(rawKey);
      if (!(key in params)) params[key] = decode(rawVal);
    }
    return params;
  }

  function normalizeTableName(raw) {
    if (raw == null) return null;
    let value = String(raw).trim().toLowerCase();
    if (!value) return null;
    value = value.replace(/\.do$/i, '');
    value = value.replace(/_new$/i, '');
    if (!value || value === 'nav_to' || value === '-1') return null;
    if (!/^[a-z0-9_]+$/.test(value)) return null;
    return value;
  }

  function tableFromPath(pathname) {
    const path = String(pathname || '');
    const newMatch = /^\/([A-Za-z0-9_]+?)_new\.do$/i.exec(path);
    if (newMatch) return normalizeTableName(newMatch[1]);
    const match = /^\/([A-Za-z0-9_]+)\.do$/i.exec(path);
    if (match) return normalizeTableName(match[1]);
    return null;
  }

  function isNewPath(pathname) {
    return /^\/(?:[A-Za-z0-9_]+_new|.*\/_new)\.do$/i.test(String(pathname || '')) ||
      /_new\.do$/i.test(String(pathname || ''));
  }

  function findFormFor(element, doc) {
    if (element && element.nodeType === 1) {
      if (element.tagName && element.tagName.toLowerCase() === 'form') return element;
      if (element.closest) {
        try {
          const form = element.closest('form');
          if (form) return form;
        } catch (_) {
          // ignore
        }
      }
      if (element.form) return element.form;
    }
    if (doc) {
      try {
        const forms = doc.querySelectorAll('form[id]');
        for (let i = 0; i < forms.length; i += 1) {
          if (/\.do$/i.test(forms[i].id || '')) return forms[i];
        }
      } catch (_) {
        // ignore
      }
    }
    return null;
  }

  function tableFromFormId(form) {
    if (!form) return null;
    const id = String(form.id || '').trim();
    if (!id) return null;
    const newMatch = /^([A-Za-z0-9_]+?)_new\.do$/i.exec(id);
    if (newMatch) return normalizeTableName(newMatch[1]);
    const match = /^([A-Za-z0-9_]+)\.do$/i.exec(id);
    if (match) return normalizeTableName(match[1]);
    return null;
  }

  function queryHiddenValue(scope, selectors) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return null;
    for (let s = 0; s < selectors.length; s += 1) {
      let nodes;
      try {
        nodes = scope.querySelectorAll(selectors[s]);
      } catch (_) {
        nodes = [];
      }
      for (let i = 0; i < nodes.length; i += 1) {
        const value = nodes[i] && nodes[i].value != null ? String(nodes[i].value).trim() : '';
        if (value) return value;
      }
    }
    return null;
  }

  function tableFromHiddenInputs(form, doc) {
    const selectors = [
      'input[name="sysparm_record_target"]',
      'input[id="sysparm_record_target"]',
      'input[name="sysparm_target"]',
      'input[id="sysparm_target"]'
    ];
    const scope = form || doc;
    const value = queryHiddenValue(scope, selectors);
    if (!value) return null;
    const normalized = normalizeTableName(value);
    if (normalized) return normalized;
    // Value may be a full URI like incident.do?sys_id=... or incident_list.do
    const parsed = parseUrl(value, 'https://localhost');
    if (parsed) return tableFromPath(parsed.pathname);
    return null;
  }

  function resolveTable(loc, element, doc) {
    const params = parseParams(loc.search);
    let table = normalizeTableName(params.sysparm_record_target) ||
      normalizeTableName(params.sysparm_target);
    if (table) return table;

    table = tableFromPath(loc.pathname);
    if (table) return table;

    const form = findFormFor(element, doc);
    table = tableFromFormId(form);
    if (table) return table;

    table = tableFromHiddenInputs(form, doc);
    if (table) return table;

    return 'unknown';
  }

  function isValidRecordId(value) {
    if (value == null) return false;
    const s = String(value).trim();
    if (!s) return false;
    if (s === '-1') return false;
    if (s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') return false;
    return true;
  }

  function recordIdFromUrl(params) {
    const candidates = [params.sys_id, params.sysparm_sys_id];
    for (let i = 0; i < candidates.length; i += 1) {
      if (isValidRecordId(candidates[i])) return String(candidates[i]).trim();
    }
    return null;
  }

  function recordIdFromHiddenInputs(form, doc) {
    const selectors = [
      'input[name="sys_id"]',
      'input[id="sys_id"]',
      'input[name="sysparm_sys_id"]',
      'input[id="sysparm_sys_id"]'
    ];
    const scopes = form && doc && form !== doc ? [form, doc] : [form || doc];
    for (let s = 0; s < scopes.length; s += 1) {
      const scope = scopes[s];
      if (!scope || typeof scope.querySelectorAll !== 'function') continue;
      for (let i = 0; i < selectors.length; i += 1) {
        let nodes;
        try {
          nodes = scope.querySelectorAll(selectors[i]);
        } catch (_) {
          nodes = [];
        }
        for (let j = 0; j < nodes.length; j += 1) {
          const value = nodes[j] && nodes[j].value != null ? String(nodes[j].value).trim() : '';
          if (isValidRecordId(value)) return value;
        }
      }
    }
    return null;
  }

  function hashString(value) {
    let hash = 5381;
    const str = String(value || '');
    for (let i = 0; i < str.length; i += 1) {
      hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    }
    return (hash >>> 0).toString(36);
  }

  function getStorage(storage, fallbackNode) {
    if (storage) return storage;
    try {
      const win = getWindowFor(fallbackNode);
      if (win && win.sessionStorage) return win.sessionStorage;
    } catch (_) {
      // access can throw in restricted frames
    }
    try {
      if (global.sessionStorage) return global.sessionStorage;
    } catch (_) {
      // ignore
    }
    return null;
  }

  /**
   * Stable per-tab/per-frame identifier for new-record pages.
   * Keyed by origin + table + pathname (not field, so switching work_notes /
   * comments on the same unsaved record reuses the same identity).
   * Safe when sessionStorage is unavailable: returns a deterministic hash id.
   */
  function getSessionRecordId(options) {
    const opts = options || {};
    const loc = normalizeLocation(opts.location);
    const origin = opts.origin != null ? String(opts.origin) : loc.origin;
    const table = opts.table != null ? String(opts.table) : 'unknown';
    const pathname = opts.location && !opts.pathname ? loc.pathname : (opts.pathname || loc.pathname);
    const storage = getStorage(opts.storage, opts.node);
    const storageKey = 'mdSn:newRecordId:' + origin + '|' + table + '|' + pathname;

    if (storage) {
      try {
        const existing = storage.getItem(storageKey);
        if (existing) return String(existing);
        const generated = 'new-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
        storage.setItem(storageKey, generated);
        return generated;
      } catch (_) {
        // fall through to deterministic fallback
      }
    }
    return 'new-' + hashString(storageKey);
  }

  function resolveFieldNameFromElement(element) {
    const AdapterApi = global.MdSnJournalAdapters;
    if (element && element.nodeType === 1) {
      if (AdapterApi && typeof AdapterApi.resolveFieldName === 'function') {
        return AdapterApi.resolveFieldName(element);
      }
      const stream = getAttribute(element, 'data-stream-text-input');
      const raw = stream || element.id || getAttribute(element, 'aria-label') || getAttribute(element, 'placeholder') || '';
      const s = String(raw).toLowerCase();
      if (/work[\s_.-]*notes?/.test(s)) return 'work_notes';
      if (/comments?/.test(s)) return 'comments';
    }
    return 'journal';
  }

  function getFieldName(adapterOrElement) {
    if (!adapterOrElement) return 'journal';
    if (adapterOrElement.fieldName !== undefined && typeof adapterOrElement.read === 'function') {
      const name = adapterOrElement.fieldName;
      return name || 'journal';
    }
    return resolveFieldNameFromElement(adapterOrElement);
  }

  function sanitizePathForRecord(pathname) {
    const cleaned = String(pathname || '')
      .toLowerCase()
      .replace(/[?#].*$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return cleaned || 'root';
  }

  function extractAdapterAndElement(adapterOrElement) {
    if (!adapterOrElement) return { adapter: null, element: null };
    if (adapterOrElement.nodeType === 1) {
      return { adapter: null, element: adapterOrElement };
    }
    if (adapterOrElement.element && adapterOrElement.element.nodeType === 1) {
      return { adapter: adapterOrElement, element: adapterOrElement.element };
    }
    if (adapterOrElement.nodeType === 9) {
      return { adapter: null, element: adapterOrElement };
    }
    return { adapter: null, element: null };
  }

  /**
   * Resolve identity for an adapter or element.
   * Options: { location, document, sessionContext, sessionId, storage, node }
   */
  function resolveIdentity(adapterOrElement, options) {
    const opts = options || {};
    const extracted = extractAdapterAndElement(adapterOrElement);
    const adapter = extracted.adapter;
    const element = extracted.element;

    let doc = opts.document || null;
    if (!doc) {
      if (adapterOrElement && adapterOrElement.nodeType === 9) doc = adapterOrElement;
      else doc = getDocumentFor(element || adapterOrElement);
    }

    const loc = normalizeLocation(opts.location, element || doc);
    const params = parseParams(loc.search);
    const table = resolveTable(loc, element, doc);
    const field = adapter ? (adapter.fieldName || 'journal') : (element ? getFieldName(element) : 'journal');

    const urlRecordId = recordIdFromUrl(params);
    const form = findFormFor(element, doc);
    const hiddenRecordId = urlRecordId ? null : recordIdFromHiddenInputs(form, doc);
    const sysId = urlRecordId || hiddenRecordId;

    if (sysId) {
      return {
        origin: loc.origin,
        table,
        recordType: 'sys_id',
        recordId: sysId,
        field,
        confidence: loc.origin && table !== 'unknown' ? 'high' : 'low'
      };
    }

    const explicitNew = params.sys_id === '-1' || params.sysparm_sys_id === '-1' || isNewPath(loc.pathname);

    if (table !== 'unknown' && (explicitNew || !sysId)) {
      const context = opts.sessionContext || {};
      const sessionId =
        opts.sessionId ||
        context.tabId ||
        context.formId ||
        context.frameId ||
        getSessionRecordId({
          origin: loc.origin,
          table,
          location: loc,
          storage: opts.storage,
          node: element || doc
        });
      return {
        origin: loc.origin,
        table,
        recordType: 'new',
        recordId: String(sessionId),
        field,
        confidence: loc.origin && table !== 'unknown' && sessionId ? 'high' : 'low'
      };
    }

    // Page fallback: no table identity. recordId is sanitized pathname only
    // (volatile query/session params excluded). Low confidence / session only.
    return {
      origin: loc.origin,
      table: 'unknown',
      recordType: 'page',
      recordId: sanitizePathForRecord(loc.pathname),
      field,
      confidence: 'low'
    };
  }

  function isStable(identity) {
    if (!identity || typeof identity !== 'object') return false;
    if (identity.recordType !== 'sys_id' && identity.recordType !== 'new') return false;
    return isValidRecordId(identity.recordId);
  }

  function shouldPersist(identity) {
    return isStable(identity);
  }

  /**
   * Resolve table name from location, optionally using a form/doc for
   * form#<table>.do / hidden input fallbacks.
   */
  function getTableName(location, context) {
    const ctx = context || {};
    let element = null;
    let doc = ctx.document || null;
    if (ctx.nodeType === 1) element = ctx;
    else if (ctx.nodeType === 9) doc = ctx;
    else if (ctx.element && ctx.element.nodeType === 1) element = ctx.element;
    if (element && !doc) doc = getDocumentFor(element);
    const loc = normalizeLocation(location, element || doc);
    return resolveTable(loc, element, doc);
  }

  /**
   * Test/helper: build variant of location with volatile params stripped.
   * (Identity resolution never reads them, but useful for debugging beacons.)
   */
  function stripVolatileParams(location) {
    const loc = normalizeLocation(location);
    const params = parseParams(loc.search);
    const kept = Object.keys(params).filter(key => VOLATILE_PARAMS.indexOf(key) === -1);
    const search = kept.length
      ? '?' + kept.map(key => encodeURIComponent(key) + '=' + encodeURIComponent(params[key])).join('&')
      : '';
    return { origin: loc.origin, pathname: loc.pathname, search };
  }

  const api = {
    resolveIdentity,
    isStable,
    shouldPersist,
    getTableName,
    getFieldName,
    getSessionRecordId,
    stripVolatileParams,
    VOLATILE_PARAMS
  };

  global.MdSnJournalContext = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
