/**
 * MD-SN Journal Discovery
 * -----------------------
 * Discovers journal fields across the light DOM and open shadow roots,
 * filters hidden mirrors and description-like fields, and observes DOM
 * mutations (including newly added open shadow roots) to keep discovery live.
 *
 * Works standalone or with MdSnJournalAdapters. When adapters are available,
 * findJournalAdapters()/observe callback include adapter objects.
 *
 * Exposed global: MdSnJournalDiscovery
 */
(function (global) {
  'use strict';

  const JOURNAL_SELECTORS = [
    'textarea[id$=".work_notes"]',
    'textarea[id$=".comments"]',
    'textarea[id^="activity-stream"]',
    '#activity-stream-textarea',
    '#activity-stream-work_notes-textarea',
    '#activity-stream-comments-textarea',
    '[data-type="journal_input"] textarea'
  ];

  const EXCLUDED_PATTERNS = [
    'description',
    'short_description',
    'resolution_notes',
    'justification'
  ];

  const ANCESTOR_SEMANTIC_RE = /(?:^|[^a-z0-9])(?:journal[_-]?input|work[_-]?notes?|comments?|activity[_-]?stream)(?:[^a-z0-9]|$)/i;
  const LABEL_SEMANTIC_RE = /(?:\bwork[\s_-]*notes?\b)|(?:\badditional\s+comments?\b)|(?:\bcomments?\b)|(?:\bjournal\b)/i;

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

  function exclusionTextFor(node) {
    if (!node || node.nodeType !== 1) return '';
    return [
      node.id || '',
      getAttribute(node, 'name') || '',
      getAttribute(node, 'class') || '',
      getAttribute(node, 'aria-label') || ''
    ].join(' ').toLowerCase();
  }

  /** Shared exclusion check over element + ancestors. */
  function isExcluded(element) {
    if (!element || element.nodeType !== 1) return false;
    const doc = getDocumentFor(element);
    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    let node = element;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 40) {
      if (node !== body && node !== rootEl) {
        const text = exclusionTextFor(node);
        if (text && EXCLUDED_PATTERNS.some(pattern => text.includes(pattern))) {
          return true;
        }
      }
      if (node === body || node === rootEl) break;
      node = node.parentElement;
      depth += 1;
    }
    return false;
  }

  function matchesTextareaSelector(element) {
    if (!element || !element.tagName || element.tagName.toLowerCase() !== 'textarea') {
      return false;
    }
    return JOURNAL_SELECTORS.some(selector => {
      try {
        return element.matches(selector);
      } catch (_) {
        return false;
      }
    });
  }

  function isContentEditableElement(element) {
    if (!element || element.nodeType !== 1) return false;
    const attr = getAttribute(element, 'contenteditable');
    if (attr !== null) {
      const normalized = String(attr).trim().toLowerCase();
      if (normalized === 'false') return false;
      if (normalized === '' || normalized === 'true' || normalized === 'plaintext-only') {
        return true;
      }
    }
    const prop = element.contentEditable;
    if (typeof prop === 'string') {
      const p = prop.trim().toLowerCase();
      if (p === 'true' || p === 'plaintext-only') return true;
      if (p === 'false') return false;
    }
    return element.isContentEditable === true;
  }

  function hasJournalSemantics(element) {
    if (!element || element.nodeType !== 1) return false;
    const doc = getDocumentFor(element);
    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    let node = element;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 12) {
      if (node === body || node === rootEl) break;

      const id = node.id || '';
      const cls = getAttribute(node, 'class') || '';
      if (ANCESTOR_SEMANTIC_RE.test(id) || ANCESTOR_SEMANTIC_RE.test(cls)) return true;

      if (node.attributes && node.attributes.length) {
        for (let i = 0; i < node.attributes.length; i += 1) {
          const attr = node.attributes[i];
          const attrName = String((attr && attr.name) || '').toLowerCase();
          const attrValue = String((attr && attr.value) || '');
          if (attrName.indexOf('data-') === 0) {
            if (ANCESTOR_SEMANTIC_RE.test(attrName) || ANCESTOR_SEMANTIC_RE.test(attrValue)) {
              return true;
            }
          }
        }
      }

      const aria = getAttribute(node, 'aria-label') || '';
      if (aria && LABEL_SEMANTIC_RE.test(aria)) return true;

      if (node === element) {
        const placeholder = getAttribute(node, 'placeholder') || '';
        const name = getAttribute(node, 'name') || '';
        if (LABEL_SEMANTIC_RE.test(placeholder) || LABEL_SEMANTIC_RE.test(name)) return true;
      }

      node = node.parentElement;
      depth += 1;
    }
    return false;
  }

  /**
   * True when the element matches journal selector/semantics (exclusions are
   * checked by isJournalField/findJournalFields).
   */
  function matchesJournalSelector(element) {
    if (!element || element.nodeType !== 1) return false;
    const tag = element.tagName ? element.tagName.toLowerCase() : '';
    if (tag === 'textarea') return matchesTextareaSelector(element);
    if (isContentEditableElement(element)) return hasJournalSemantics(element);
    return false;
  }

  /**
   * True when element is a recognized journal textarea or valid semantic
   * contenteditable journal field, and is not excluded (element or ancestor).
   */
  function isJournalField(element) {
    if (!element || element.nodeType !== 1) return false;
    if (isExcluded(element)) return false;
    const tag = element.tagName ? element.tagName.toLowerCase() : '';
    if (tag === 'textarea') return matchesTextareaSelector(element);
    if (isContentEditableElement(element)) {
      if (!hasJournalSemantics(element)) return false;
      const Adapters = global.MdSnJournalAdapters;
      if (Adapters && typeof Adapters.createAdapter === 'function') {
        return Adapters.createAdapter(element) !== null;
      }
      return true;
    }
    return false;
  }

  /**
   * Visibility check. In browsers uses layout metrics; in happy-dom (which
   * reports zero layout sizes for visible elements) falls back to explicit
   * hidden attributes / display:none / visibility:hidden checks.
   */
  function isVisible(element) {
    if (!element) return false;
    if (typeof element.isConnected === 'boolean' && !element.isConnected) return false;
    if (element.hidden) return false;
    if (element.closest) {
      try {
        if (element.closest('[hidden]')) return false;
      } catch (_) {
        // ignore
      }
    }

    const inlineStyle = element.style || {};
    if (inlineStyle.display === 'none') return false;
    const inlineVis = String(inlineStyle.visibility || '').toLowerCase();
    if (inlineVis === 'hidden' || inlineVis === 'collapse') return false;

    let ancestor = element.parentElement;
    let depth = 0;
    while (ancestor && depth < 40) {
      if (ancestor.hidden) return false;
      const style = ancestor.style || {};
      if (style.display === 'none') return false;
      const vis = String(style.visibility || '').toLowerCase();
      if (vis === 'hidden' || vis === 'collapse') return false;
      ancestor = ancestor.parentElement;
      depth += 1;
    }

    const win = getWindowFor(element);
    if (win && typeof win.getComputedStyle === 'function') {
      try {
        const computed = win.getComputedStyle(element);
        if (computed) {
          if (computed.display === 'none') return false;
          const cv = String(computed.visibility || '').toLowerCase();
          if (cv === 'hidden' || cv === 'collapse') return false;
        }
      } catch (_) {
        // ignore computed-style failures
      }
    }

    const ua = (win && win.navigator && win.navigator.userAgent) || '';
    const isHappyDom = !!(win && win.happyDOM) || /HappyDOM/i.test(ua);
    if (isHappyDom) return true;

    if (element.offsetWidth || element.offsetHeight) return true;
    if (typeof element.getClientRects === 'function') {
      try {
        if (element.getClientRects().length) return true;
      } catch (_) {
        // ignore
      }
    }
    return false;
  }

  function isShadowRoot(node) {
    if (!node) return false;
    if (node.nodeType !== 11) return false;
    const win = getWindowFor(node);
    if (win && win.ShadowRoot && node instanceof win.ShadowRoot) return true;
    return !!node.host;
  }

  function journalContainerFor(element) {
    if (!element || !element.closest) return null;
    try {
      return element.closest('[data-type="journal_input"], [data-stream-text-input]');
    } catch (_) {
      return null;
    }
  }

  /**
   * Collect open shadow roots nested under root (including root itself if it is
   * an Element with an open shadow root or a ShadowRoot).
   */
  function collectOpenShadowRoots(root, out, visited) {
    const roots = out || [];
    const seen = visited || new Set();
    if (!root) return roots;

    if (isShadowRoot(root)) {
      if (!seen.has(root)) {
        seen.add(root);
        roots.push(root);
      }
    }

    const elements = [];
    if (root.nodeType === 1) elements.push(root);
    if (typeof root.querySelectorAll === 'function') {
      const queried = root.querySelectorAll('*');
      for (let i = 0; i < queried.length; i += 1) elements.push(queried[i]);
    }

    for (let i = 0; i < elements.length; i += 1) {
      const el = elements[i];
      if (!el) continue;
      if (el.shadowRoot && !seen.has(el.shadowRoot)) {
        seen.add(el.shadowRoot);
        roots.push(el.shadowRoot);
        collectOpenShadowRoots(el.shadowRoot, roots, seen);
      }
      // ShadowRoot nodes themselves can contain hosts; if we got a ShadowRoot
      // in the elements list (only when root is an element? no), handled below.
    }

    if (isShadowRoot(root)) {
      const queried = root.querySelectorAll('*');
      for (let i = 0; i < queried.length; i += 1) {
        const el = queried[i];
        if (el && el.shadowRoot && !seen.has(el.shadowRoot)) {
          seen.add(el.shadowRoot);
          roots.push(el.shadowRoot);
          collectOpenShadowRoots(el.shadowRoot, roots, seen);
        }
      }
    }

    return roots;
  }

  /**
   * Find visible journal field elements across root and open shadow roots.
   * Options:
   *   { asAdapters: boolean, adapters: boolean } -> return adapters instead of elements
   *
   * Hidden mirrors are skipped; when multiple candidates share an explicit
   * journal container, a textarea is preferred over a contenteditable target.
   */
  function findJournalFields(root, options) {
    const scanRoot = root || global.document || (global.window && global.window.document);
    const opts = options || {};
    if (!scanRoot) return [];

    const candidates = [];
    const seen = new Set();

    const addCandidate = (element) => {
      if (!element || seen.has(element)) return;
      seen.add(element);
      candidates.push(element);
    };

    // Walk light DOM / root + recursive open shadow roots in document order.
    const walkRoot = (scope) => {
      if (!scope) return;
      if (scope.nodeType === 1) addCandidate(scope);
      if (typeof scope.querySelectorAll !== 'function') return;
      let all;
      try {
        all = scope.querySelectorAll('*');
      } catch (_) {
        return;
      }
      for (let i = 0; i < all.length; i += 1) {
        const el = all[i];
        const tag = el.tagName ? el.tagName.toLowerCase() : '';
        const attr = getAttribute(el, 'contenteditable');
        if (tag === 'textarea' || attr !== null || (typeof el.contentEditable === 'string' && el.contentEditable !== 'inherit')) {
          addCandidate(el);
        }
        if (el.shadowRoot) walkRoot(el.shadowRoot);
      }
    };

    walkRoot(scanRoot);

    const fields = [];
    const byContainer = new Map();

    for (let i = 0; i < candidates.length; i += 1) {
      const element = candidates[i];
      if (!isJournalField(element)) continue;
      if (!isVisible(element)) continue;

      const container = journalContainerFor(element);
      const key = container || element;
      const tag = element.tagName ? element.tagName.toLowerCase() : '';
      const priority = tag === 'textarea' ? 2 : 1;

      if (!byContainer.has(key)) {
        byContainer.set(key, { element, priority });
        fields.push(element);
      } else {
        const existing = byContainer.get(key);
        if (priority > existing.priority) {
          // Replace existing entry in-place to preserve order.
          const idx = fields.indexOf(existing.element);
          if (idx !== -1) fields[idx] = element;
          byContainer.set(key, { element, priority });
        }
      }
    }

    const wantAdapters = !!(opts.asAdapters || opts.adapters);
    if (!wantAdapters) return fields;

    const AdapterApi = global.MdSnJournalAdapters;
    if (!AdapterApi || typeof AdapterApi.createAdapter !== 'function') {
      return [];
    }
    return fields
      .map(element => AdapterApi.createAdapter(element))
      .filter(Boolean);
  }

  function findJournalAdapters(root) {
    return findJournalFields(root, { asAdapters: true });
  }

  function createDebounceTimer(win, fn, delay) {
    const setTimeoutFn = (typeof global.setTimeout === 'function')
      ? global.setTimeout.bind(global)
      : win.setTimeout.bind(win);
    const clearTimeoutFn = (typeof global.clearTimeout === 'function')
      ? global.clearTimeout.bind(global)
      : win.clearTimeout.bind(win);
    let timer = null;
    return {
      schedule() {
        if (timer !== null) clearTimeoutFn(timer);
        timer = setTimeoutFn(() => {
          timer = null;
          fn();
        }, delay);
      },
      cancel() {
        if (timer !== null) {
          clearTimeoutFn(timer);
          timer = null;
        }
      }
    };
  }

  /**
   * Observe document body + discovered open shadow roots for changes.
   * Debounced callback receives:
   *   { fields, adapters, added, addedAdapters, root }
   * Returns { disconnect(), rescan() }.
   */
  function observeJournalFields(root, callback, options) {
    const scanRoot = root || global.document || (global.window && global.window.document);
    const opts = options || {};
    const debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : 350;
    const doc = getDocumentFor(scanRoot);
    const win = getWindowFor(scanRoot);
    const MutationObserverCtor = opts.MutationObserver ||
      (win && win.MutationObserver) ||
      global.MutationObserver;

    if (!MutationObserverCtor || typeof MutationObserverCtor !== 'function') {
      return {
        disconnect() {},
        rescan() { return null; }
      };
    }

    const observers = new Map(); // root node -> MutationObserver
    const known = new Set();
    let debounced = null;
    let disconnected = false;

    const debounce = createDebounceTimer(win, () => {
      if (disconnected) return;
      runScan(true);
    }, debounceMs);

    function isNodeConnected(node) {
      if (!node) return false;
      if (typeof node.isConnected === 'boolean') return node.isConnected;
      const nodeDoc = getDocumentFor(node);
      return !!(nodeDoc && nodeDoc.contains && nodeDoc.contains(node));
    }

    function pruneDetachedObservers() {
      observers.forEach((observer, target) => {
        // Document / body targets are never pruned this way.
        if (isShadowRoot(target) && target.host && !isNodeConnected(target.host)) {
          try {
            observer.disconnect();
          } catch (_) {
            // ignore
          }
          observers.delete(target);
        }
      });
    }

    function ensureObserver(target) {
      if (!target || disconnected) return;
      if (observers.has(target)) return;
      let observer;
      observer = new MutationObserverCtor((mutations) => {
        if (disconnected) return;
        handleMutations(mutations);
      });
      try {
        observer.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-type', 'data-stream-text-input', 'contenteditable', 'hidden']
        });
      } catch (_) {
        return;
      }
      observers.set(target, observer);
    }

    function attachShadowObservers() {
      // Always observe document body when available.
      if (doc && doc.body) ensureObserver(doc.body);
      else if (doc && doc.documentElement) ensureObserver(doc.documentElement);

      if (isShadowRoot(scanRoot)) ensureObserver(scanRoot);

      const shadowRoots = collectOpenShadowRoots(scanRoot);
      for (let i = 0; i < shadowRoots.length; i += 1) {
        ensureObserver(shadowRoots[i]);
      }
    }

    function handleMutations(mutations) {
      pruneDetachedObservers();

      // Attach observers to newly added open shadow hosts promptly.
      for (let i = 0; i < mutations.length; i += 1) {
        const mutation = mutations[i];
        if (!mutation || !mutation.addedNodes) continue;
        for (let j = 0; j < mutation.addedNodes.length; j += 1) {
          const node = mutation.addedNodes[j];
          if (!node) continue;
          if (node.nodeType === 1) {
            if (node.shadowRoot) ensureObserver(node.shadowRoot);
            if (typeof node.querySelectorAll === 'function') {
              const hosts = node.querySelectorAll('*');
              for (let k = 0; k < hosts.length; k += 1) {
                if (hosts[k] && hosts[k].shadowRoot) ensureObserver(hosts[k].shadowRoot);
              }
            }
          }
        }
      }

      attachShadowObservers();
      debounce.schedule();
    }

    function invokeCallback(result, reason) {
      if (typeof callback !== 'function') return;
      try {
        callback(Object.assign({}, result, { reason }));
      } catch (error) {
        console.error('MD-SN: observeJournalFields callback failed', error);
      }
    }

    function buildResult() {
      const fields = findJournalFields(scanRoot);
      const AdapterApi = global.MdSnJournalAdapters;
      const adapters = AdapterApi && typeof AdapterApi.createAdapter === 'function'
        ? fields.map(element => AdapterApi.createAdapter(element)).filter(Boolean)
        : [];
      const added = [];
      const addedAdapters = [];
      const adapterByElement = new Map();
      adapters.forEach(adapter => {
        if (adapter && adapter.element) adapterByElement.set(adapter.element, adapter);
      });

      fields.forEach(element => {
        if (!known.has(element)) {
          added.push(element);
          if (adapterByElement.has(element)) addedAdapters.push(adapterByElement.get(element));
        }
      });

      // Update known set: add new fields, prune disconnected elements.
      fields.forEach(element => known.add(element));
      known.forEach(element => {
        if (!isNodeConnected(element)) known.delete(element);
      });

      return { fields, adapters, added, addedAdapters, root: scanRoot };
    }

    function runScan(notify) {
      pruneDetachedObservers();
      attachShadowObservers();
      const result = buildResult();
      if (notify) invokeCallback(result, 'mutation');
      return result;
    }

    // Initial silent scan: populate known fields and attach observers to
    // existing open shadow roots without firing the callback.
    runScan(false);

    return {
      disconnect() {
        if (disconnected) return;
        disconnected = true;
        debounce.cancel();
        observers.forEach(observer => {
          try {
            observer.disconnect();
          } catch (_) {
            // ignore
          }
        });
        observers.clear();
      },
      rescan() {
        if (disconnected) return null;
        debounce.cancel();
        const result = runScan(false);
        invokeCallback(result, 'rescan');
        return result;
      }
    };
  }

  const api = {
    isExcluded,
    matchesJournalSelector,
    isJournalField,
    isVisible,
    findJournalFields,
    findJournalAdapters,
    observeJournalFields,
    collectOpenShadowRoots,
    JOURNAL_SELECTORS,
    EXCLUDED_PATTERNS
  };

  global.MdSnJournalDiscovery = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
