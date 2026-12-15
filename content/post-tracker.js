/**
 * MD-SN Post Tracker
 * ------------------
 * Conservative post-intent / success observer scoped to a single adapter.
 * Classic activity stream only: watches journal-specific Post controls,
 * requires a non-empty field at intent, then confirms when the field clears
 * and stays quiet (or clears together with an activity-list addition) without
 * a validation error.
 *
 * Adapters whose capabilities.postDetection !== true (contenteditable /
 * unknown UIs) are never auto-cleared: watch() returns supportsAutoClear:false
 * and a no-op stop().
 *
 * Exposed global: MdSnPostTracker
 */
(function (global) {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 12000;
  const DEFAULT_QUIET_MS = 500;
  const DEFAULT_POLL_MS = 150;

  const JOURNAL_CONTROL_SELECTOR = 'button.activity-submit, .activity-submit, [ng-click*="postJournalEntry"]';
  const ERROR_SELECTOR = '.has-error, .sn-stream-input-error, .alert-danger, [class*="error"]';
  const ACTIVITY_ITEM_SELECTOR = '[data-activity-id], .activity-stream-entry, .activity-stream-item, .sn-stream-activity, .sn-stream-activity-item, .activity-entry, li.activity, [class*="activity-stream"] article, [class*="activity-stream"] li';
  const ACTIVITY_LIST_SELECTOR = '[class*="activity-stream"], [id*="activity-stream"], .sn-stream-activity-list, .activity-list';
  const TOOLBAR_OWN_SELECTOR = '.md-sn-toolbar, .md-sn-toolbar-host, .md-sn-notification';

  function getDocument(node) {
    if (node && node.ownerDocument) return node.ownerDocument;
    if (node && node.nodeType === 9) return node;
    return global.document || (global.window && global.window.document) || null;
  }

  function getWindow(node) {
    const doc = getDocument(node);
    return (doc && doc.defaultView) || global.window || global;
  }

  function safeCall(fn, arg) {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (error) {
      console.warn('MD-SN: post tracker callback failed', error);
    }
  }

  function matchesSelector(element, selector) {
    if (!element || typeof element.matches !== 'function') return false;
    try {
      return element.matches(selector);
    } catch (_) {
      return false;
    }
  }

  function closestSelector(element, selector) {
    if (!element || typeof element.closest !== 'function') return null;
    try {
      return element.closest(selector);
    } catch (_) {
      return null;
    }
  }

  function getAttribute(element, name) {
    if (!element || typeof element.getAttribute !== 'function') return null;
    try {
      return element.getAttribute(name);
    } catch (_) {
      return null;
    }
  }

  function isOurNode(node) {
    if (!node) return false;
    const element = node.nodeType === 1 ? node : (node.parentElement || null);
    if (!element) return false;
    return !!closestSelector(element, TOOLBAR_OWN_SELECTOR);
  }

  function isDisabledControl(control) {
    if (!control) return false;
    if (control.disabled === true) return true;
    if (getAttribute(control, 'disabled') !== null) return true;
    if (getAttribute(control, 'aria-disabled') === 'true') return true;
    const cls = getAttribute(control, 'class') || '';
    if (/\bdisabled\b/.test(cls)) return true;
    return false;
  }

  function isHiddenElement(element) {
    if (!element || element.nodeType !== 1) return false;
    if (element.hidden) return true;
    if (closestSelector(element, '[hidden]')) return true;
    if (getAttribute(element, 'aria-hidden') === 'true') return true;
    const cls = getAttribute(element, 'class') || '';
    if (/\bng-hide\b/.test(cls)) return true;

    let current = element;
    let depth = 0;
    while (current && current.nodeType === 1 && depth < 40) {
      const style = current.style;
      if (style) {
        if (style.display === 'none') return true;
        const vis = String(style.visibility || '').toLowerCase();
        if (vis === 'hidden' || vis === 'collapse') return true;
      }
      current = current.parentElement;
      depth += 1;
    }
    return false;
  }

  function matchesErrorSelector(element) {
    return matchesSelector(element, ERROR_SELECTOR);
  }

  function collectErrorElements(scope) {
    const errors = new Set();
    if (!scope) return errors;
    const candidates = [];
    if (scope.nodeType === 1 && matchesErrorSelector(scope)) candidates.push(scope);
    if (typeof scope.querySelectorAll === 'function') {
      let nodes;
      try {
        nodes = scope.querySelectorAll(ERROR_SELECTOR);
      } catch (_) {
        nodes = [];
      }
      for (let i = 0; i < nodes.length; i += 1) candidates.push(nodes[i]);
    }
    for (let i = 0; i < candidates.length; i += 1) {
      const element = candidates[i];
      if (!element || isOurNode(element)) continue;
      if (isHiddenElement(element)) continue;
      errors.add(element);
    }
    return errors;
  }

  function isActivityAddition(node, scope) {
    if (!node || node.nodeType !== 1) return false;
    if (isOurNode(node)) return false;
    if (isHiddenElement(node)) return false;
    if (matchesSelector(node, ACTIVITY_ITEM_SELECTOR)) return true;
    if (typeof node.querySelector === 'function') {
      try {
        if (node.querySelector(ACTIVITY_ITEM_SELECTOR)) return true;
      } catch (_) {
        // ignore
      }
    }
    const listAncestor = closestSelector(node, ACTIVITY_LIST_SELECTOR);
    if (listAncestor && (!scope || scope === listAncestor ||
        (typeof scope.contains === 'function' && scope.contains(listAncestor)))) {
      return true;
    }
    if (matchesSelector(node, ACTIVITY_LIST_SELECTOR)) {
      return !!(node.childNodes && node.childNodes.length);
    }
    return false;
  }

  /**
   * Snapshot activity list state at intent so polling can confirm activity
   * additions even if the MutationObserver callback is delayed/coalesced.
   */
  function snapshotActivity(scope) {
    const items = new Set();
    const listCounts = new Map();
    if (!scope) return { items, listCounts };
    const collect = (selector, callback) => {
      if (scope.nodeType === 1 && matchesSelector(scope, selector)) callback(scope);
      if (typeof scope.querySelectorAll === 'function') {
        let nodes;
        try {
          nodes = scope.querySelectorAll(selector);
        } catch (_) {
          nodes = [];
        }
        for (let i = 0; i < nodes.length; i += 1) callback(nodes[i]);
      }
    };
    collect(ACTIVITY_ITEM_SELECTOR, element => {
      if (!isOurNode(element)) items.add(element);
    });
    collect(ACTIVITY_LIST_SELECTOR, list => {
      if (isOurNode(list)) return;
      listCounts.set(list, list.childNodes ? list.childNodes.length : 0);
    });
    return { items, listCounts };
  }

  function activityChangedSince(snapshot, scope) {
    if (!snapshot || !scope) return false;
    let changed = false;
    const check = (selector, callback) => {
      if (scope.nodeType === 1 && matchesSelector(scope, selector)) callback(scope);
      if (typeof scope.querySelectorAll === 'function') {
        let nodes;
        try {
          nodes = scope.querySelectorAll(selector);
        } catch (_) {
          nodes = [];
        }
        for (let i = 0; i < nodes.length; i += 1) callback(nodes[i]);
      }
    };
    check(ACTIVITY_ITEM_SELECTOR, element => {
      if (changed || isOurNode(element)) return;
      if (!snapshot.items.has(element)) changed = true;
    });
    if (changed) return true;
    check(ACTIVITY_LIST_SELECTOR, list => {
      if (changed || isOurNode(list)) return;
      const count = list.childNodes ? list.childNodes.length : 0;
      if (snapshot.listCounts.has(list)) {
        if (count > snapshot.listCounts.get(list)) changed = true;
      } else if (count > 0) {
        changed = true;
      }
    });
    return changed;
  }

  function isConnectedToDocument(element) {
    if (!element) return false;
    if (typeof element.isConnected === 'boolean') return element.isConnected;
    const doc = getDocument(element);
    return !!(doc && typeof doc.contains === 'function' && doc.contains(element));
  }

  /**
   * Watch one adapter for classic journal post intent + success.
   * Options:
   *   onIntent({fieldValueBefore})            - sync, optional
   *   onPosted({fieldValueBefore, activityAdded}) - confirm, optional
   *   onRetained({reason, fieldValueBefore})  - timeout/validation-error/detached/field-changed/stopped
   *   timeoutMs=12000, quietMs=500, pollMs=150
   *   now, setInterval, clearInterval, setTimeout, clearTimeout, MutationObserver
   */
  function watch(adapter, options) {
    const opts = options || {};
    const element = adapter && adapter.element;
    const supported = !!(
      adapter &&
      adapter.capabilities &&
      adapter.capabilities.postDetection === true &&
      element &&
      typeof adapter.read === 'function'
    );

    if (!supported) {
      let unsupportedStopped = false;
      return {
        supportsAutoClear: false,
        stop() {
          unsupportedStopped = true;
        },
        getState() {
          return {
            status: unsupportedStopped ? 'stopped' : 'unsupported',
            pending: false,
            supportsAutoClear: false,
            fieldValueBefore: null,
            activityAdded: false
          };
        }
      };
    }

    const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
    const quietMs = typeof opts.quietMs === 'number' ? opts.quietMs : DEFAULT_QUIET_MS;
    const pollMs = typeof opts.pollMs === 'number' && opts.pollMs > 0 ? opts.pollMs : DEFAULT_POLL_MS;

    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
    const setIntervalFn = typeof opts.setInterval === 'function'
      ? opts.setInterval
      : (fn, ms) => global.setInterval(fn, ms);
    const clearIntervalFn = typeof opts.clearInterval === 'function'
      ? opts.clearInterval
      : (id) => global.clearInterval(id);
    const setTimeoutFn = typeof opts.setTimeout === 'function'
      ? opts.setTimeout
      : (fn, ms) => global.setTimeout(fn, ms);
    const clearTimeoutFn = typeof opts.clearTimeout === 'function'
      ? opts.clearTimeout
      : (id) => global.clearTimeout(id);

    const doc = getDocument(element);
    const win = getWindow(element);

    const state = {
      status: 'idle',
      pending: false,
      fieldValueBefore: null,
      activityAdded: false
    };

    let settled = false;
    let startedAt = 0;
    let clearedAt = null;
    let sawEmpty = false;
    let quietTimer = null;
    let timeoutTimer = null;
    let pollTimer = null;
    let observer = null;
    let scope = null;
    let baselineErrors = new Set();
    let baselineActivity = null;
    let recordSignature = null;
    let listenersAttached = false;

    function getNow() {
      try {
        const value = nowFn();
        return typeof value === 'number' ? value : Date.now();
      } catch (_) {
        return Date.now();
      }
    }

    function computeRecordSignature() {
      const Context = global.MdSnJournalContext;
      if (!Context || typeof Context.resolveIdentity !== 'function') return null;
      try {
        const identity = Context.resolveIdentity(adapter);
        if (!identity) return null;
        return [identity.origin, identity.table, identity.recordType, identity.recordId].join('|');
      } catch (_) {
        return null;
      }
    }

    function computeScope() {
      let scopeNode = null;
      if (element.closest) {
        try {
          scopeNode = element.closest('form');
        } catch (_) {
          scopeNode = null;
        }
        if (!scopeNode) {
          try {
            scopeNode = element.closest('.sn-stream-textarea-container, [data-type="journal_input"], [class*="activity-stream"], [id*="activity-stream"]');
          } catch (_) {
            scopeNode = null;
          }
        }
      }
      return scopeNode || element.parentElement || element.parentNode || doc;
    }

    function hasNewValidationError() {
      if (!scope) return false;
      const current = collectErrorElements(scope);
      let found = false;
      current.forEach(errorElement => {
        if (!baselineErrors.has(errorElement)) found = true;
      });
      return found;
    }

    function cleanup() {
      if (doc && listenersAttached) {
        try {
          doc.removeEventListener('click', onClickCapture, true);
          doc.removeEventListener('submit', onSubmitCapture, true);
        } catch (_) {
          // ignore
        }
      }
      listenersAttached = false;
      if (pollTimer !== null) {
        try { clearIntervalFn(pollTimer); } catch (_) { /* ignore */ }
        pollTimer = null;
      }
      if (timeoutTimer !== null) {
        try { clearTimeoutFn(timeoutTimer); } catch (_) { /* ignore */ }
        timeoutTimer = null;
      }
      if (quietTimer !== null) {
        try { clearTimeoutFn(quietTimer); } catch (_) { /* ignore */ }
        quietTimer = null;
      }
      if (observer) {
        try { observer.disconnect(); } catch (_) { /* ignore */ }
        observer = null;
      }
    }

    function finalize(status, kind, payload, callback) {
      if (settled) return;
      settled = true;
      state.pending = false;
      state.status = status;
      if (payload && typeof payload.activityAdded === 'boolean') {
        state.activityAdded = payload.activityAdded;
      }
      cleanup();
      safeCall(callback, payload);
    }

    function confirmPosted() {
      if (settled) return;
      const payload = {
        fieldValueBefore: state.fieldValueBefore,
        activityAdded: !!state.activityAdded
      };
      finalize('posted', 'posted', payload, opts.onPosted);
    }

    function retain(reason) {
      if (settled) return;
      const payload = {
        reason,
        fieldValueBefore: state.fieldValueBefore
      };
      finalize('retained', 'retained', payload, opts.onRetained);
    }

    function stop() {
      if (settled) return;
      settled = true;
      state.pending = false;
      state.status = 'stopped';
      cleanup();
    }

    function scheduleQuietTimer() {
      if (quietTimer !== null || settled) return;
      const elapsed = clearedAt === null ? 0 : Math.max(0, getNow() - clearedAt);
      const delay = Math.max(0, quietMs - elapsed);
      quietTimer = setTimeoutFn(() => {
        quietTimer = null;
        if (settled || !state.pending) return;
        evaluate('quiet');
      }, delay);
    }

    function evaluate(trigger) {
      if (settled || !state.pending) return;

      if (!isConnectedToDocument(element)) {
        retain('detached');
        return;
      }

      if (recordSignature) {
        const currentSignature = computeRecordSignature();
        if (currentSignature && currentSignature !== recordSignature) {
          retain('detached');
          return;
        }
      }

      if (hasNewValidationError()) {
        retain('validation-error');
        return;
      }

      if (!state.activityAdded && activityChangedSince(baselineActivity, scope)) {
        state.activityAdded = true;
      }

      let current;
      try {
        current = adapter.read();
      } catch (_) {
        retain('detached');
        return;
      }
      current = current == null ? '' : String(current);
      const before = state.fieldValueBefore == null ? '' : String(state.fieldValueBefore);

      if (current.trim() === '') {
        sawEmpty = true;
        if (clearedAt === null) clearedAt = getNow();
        if (state.activityAdded) {
          confirmPosted();
          return;
        }
        if (trigger === 'quiet' || getNow() - clearedAt >= quietMs) {
          confirmPosted();
          return;
        }
        scheduleQuietTimer();
        return;
      }

      // Field is non-empty again.
      if (sawEmpty) {
        // If the field cleared after intent and the user already began typing
        // a new note, the prior post was still cleared — confirm it.
        confirmPosted();
        return;
      }

      if (current.trim() !== before.trim()) {
        retain('field-changed');
        return;
      }

      if (getNow() - startedAt >= timeoutMs) {
        retain('timeout');
      }
    }

    function onMutation(mutations) {
      if (settled || !state.pending) return;
      let changed = false;
      for (let i = 0; i < mutations.length; i += 1) {
        const mutation = mutations[i];
        if (!mutation || !mutation.addedNodes || !mutation.addedNodes.length) continue;
        for (let j = 0; j < mutation.addedNodes.length; j += 1) {
          const node = mutation.addedNodes[j];
          if (isActivityAddition(node, scope)) {
            state.activityAdded = true;
            changed = true;
          }
        }
      }
      evaluate(changed ? 'mutation-activity' : 'mutation');
    }

    function startObservation() {
      scope = computeScope();
      baselineErrors = collectErrorElements(scope);
      baselineActivity = snapshotActivity(scope);
      recordSignature = computeRecordSignature();

      pollTimer = setIntervalFn(() => {
        if (settled || !state.pending) return;
        evaluate('poll');
      }, pollMs);

      timeoutTimer = setTimeoutFn(() => {
        timeoutTimer = null;
        if (settled || !state.pending) return;
        retain('timeout');
      }, timeoutMs);

      const MutationObserverCtor = opts.MutationObserver ||
        (win && win.MutationObserver) ||
        global.MutationObserver;
      if (MutationObserverCtor && typeof MutationObserverCtor === 'function' && scope) {
        try {
          observer = new MutationObserverCtor(onMutation);
          observer.observe(scope, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'hidden', 'style', 'aria-hidden']
          });
        } catch (_) {
          observer = null;
        }
      }
    }

    function sameContainer(a, b) {
      if (!a || !b) return false;
      if (a === b) return true;
      try {
        if (typeof a.isSameNode === 'function' && a.isSameNode(b)) return true;
      } catch (_) {
        // ignore
      }
      try {
        if (typeof a.contains === 'function' && a.contains(b)) return true;
      } catch (_) {
        // ignore
      }
      try {
        if (typeof b.contains === 'function' && b.contains(a)) return true;
      } catch (_) {
        // ignore
      }
      return false;
    }

    function isControlRelatedToAdapter(control, eventForm) {
      let adapterForm = null;
      if (element.closest) {
        try {
          adapterForm = element.closest('form');
        } catch (_) {
          adapterForm = null;
        }
      }
      let controlForm = eventForm || null;
      if (!controlForm && control.closest) {
        try {
          controlForm = control.closest('form');
        } catch (_) {
          controlForm = null;
        }
      }
      if (adapterForm && controlForm && !sameContainer(adapterForm, controlForm)) return false;
      return true;
    }

    function handleIntent(control, eventForm) {
      if (settled || state.pending) return;
      if (!isConnectedToDocument(element)) return;

      let value;
      try {
        value = adapter.read();
      } catch (_) {
        return;
      }
      value = value == null ? '' : String(value);
      if (value.trim() === '') return;

      state.fieldValueBefore = value;
      state.activityAdded = false;
      state.pending = true;
      state.status = 'pending';
      startedAt = getNow();
      clearedAt = null;
      sawEmpty = false;

      safeCall(opts.onIntent, { fieldValueBefore: value });
      if (settled || !state.pending) return;

      startObservation();
      evaluate('intent');
    }

    function onClickCapture(event) {
      if (settled || state.pending) return;
      const target = event && event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (isOurNode(target)) return;
      const control = closestSelector(target, JOURNAL_CONTROL_SELECTOR);
      if (!control) return;
      if (isDisabledControl(control)) return;
      if (!isControlRelatedToAdapter(control, null)) return;
      handleIntent(control, null);
    }

    function onSubmitCapture(event) {
      if (settled || state.pending) return;
      const submitter = event && event.submitter;
      if (!submitter || typeof submitter.closest !== 'function') return;
      if (isOurNode(submitter)) return;
      const control = closestSelector(submitter, JOURNAL_CONTROL_SELECTOR);
      if (!control) return;
      if (isDisabledControl(control)) return;

      let eventForm = null;
      let formScope = event && event.target;
      if (formScope && typeof formScope.closest === 'function') {
        try {
          eventForm = formScope.tagName && formScope.tagName.toLowerCase() === 'form'
            ? formScope
            : formScope.closest('form');
        } catch (_) {
          eventForm = null;
        }
      }
      if (!isControlRelatedToAdapter(control, eventForm)) return;
      handleIntent(control, eventForm);
    }

    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('click', onClickCapture, true);
      doc.addEventListener('submit', onSubmitCapture, true);
      listenersAttached = true;
    }

    return {
      supportsAutoClear: true,
      stop,
      getState() {
        return {
          status: state.status,
          pending: state.pending,
          supportsAutoClear: true,
          fieldValueBefore: state.fieldValueBefore,
          activityAdded: state.activityAdded
        };
      }
    };
  }

  const api = {
    watch,
    JOURNAL_CONTROL_SELECTOR,
    ERROR_SELECTOR,
    ACTIVITY_ITEM_SELECTOR,
    ACTIVITY_LIST_SELECTOR
  };

  global.MdSnPostTracker = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
