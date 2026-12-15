/**
 * MD-SN Journal Toolbar
 * ---------------------
 * Placement, isolation and removal for journal toolbars. Wave 3 builds the
 * actual toolbar DOM; this module only decides where it goes and keeps it out
 * of contenteditable editors. When the journal field lives inside a shadow
 * root, the toolbar is wrapped in a `.md-sn-toolbar-host` element with an open
 * shadow root containing a <style> (stylesText) + the toolbar so content.css
 * styling still works.
 *
 * Exposed global: MdSnJournalToolbar
 */
(function (global) {
  'use strict';

  function getDocument(node) {
    if (node && node.ownerDocument) return node.ownerDocument;
    if (node && node.nodeType === 9) return node;
    return global.document || (global.window && global.window.document) || null;
  }

  function getAttribute(element, name) {
    if (!element || typeof element.getAttribute !== 'function') return null;
    try {
      return element.getAttribute(name);
    } catch (_) {
      return null;
    }
  }

  function getElement(adapterOrElement) {
    if (!adapterOrElement) return null;
    if (adapterOrElement.nodeType === 1) return adapterOrElement;
    if (adapterOrElement.element && adapterOrElement.element.nodeType === 1) {
      return adapterOrElement.element;
    }
    return null;
  }

  function isShadowRoot(node) {
    if (!node || node.nodeType !== 11) return false;
    const win = node.ownerDocument && node.ownerDocument.defaultView;
    if (win && win.ShadowRoot && node instanceof win.ShadowRoot) return true;
    return !!node.host;
  }

  function isTruthyEditableValue(value) {
    const v = String(value == null ? '' : value).trim().toLowerCase();
    return v === '' || v === 'true' || v === 'plaintext-only';
  }

  function isExplicitFalseEditable(value) {
    return String(value == null ? '' : value).trim().toLowerCase() === 'false';
  }

  /**
   * True when node is (or is inside) a contenteditable host. Used to make sure
   * the toolbar is never inserted inside an editable region.
   */
  function isInsideContentEditable(node) {
    if (!node || node.nodeType !== 1) return false;
    const doc = getDocument(node);
    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    let current = node;
    let depth = 0;
    while (current && current.nodeType === 1 && depth < 40) {
      if (current !== body && current !== rootEl) {
        const attr = getAttribute(current, 'contenteditable');
        if (attr !== null) {
          if (isExplicitFalseEditable(attr)) return false;
          if (isTruthyEditableValue(attr)) return true;
        }
        const prop = current.contentEditable;
        if (typeof prop === 'string') {
          if (isExplicitFalseEditable(prop)) return false;
          if (isTruthyEditableValue(prop) && prop.toLowerCase() !== 'inherit') return true;
        }
        if (current.isContentEditable === true) return true;
      }
      if (current === body || current === rootEl) break;
      current = current.parentElement;
      depth += 1;
    }
    return false;
  }

  function findJournalContainer(element) {
    const doc = getDocument(element);
    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    let node = element.parentElement;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 12) {
      if (node === body || node === rootEl) break;
      if (node.matches) {
        try {
          if (node.matches('[data-type="journal_input"], [data-stream-text-input], .sn-stream-textarea-container, [class*="journal"], [id*="journal"], [class*="activity-stream"], [id*="activity-stream"]')) {
            return node;
          }
        } catch (_) {
          // ignore
        }
      }
      node = node.parentElement;
      depth += 1;
    }
    return null;
  }

  function isPlacementSafe(placement, element) {
    if (!placement || !placement.parent) return false;
    const parent = placement.parent;
    if (typeof parent.insertBefore !== 'function') return false;
    if (parent === element) return false;
    if (placement.before != null && placement.before.parentNode !== parent) return false;
    if (isInsideContentEditable(parent)) return false;
    return true;
  }

  function fallbackPlacement(element) {
    if (!element) return { parent: null, before: null };
    const doc = getDocument(element);

    let anchor = element;
    const container = element.closest
      ? (() => {
          try {
            return element.closest('[data-type="journal_input"], [data-stream-text-input], .sn-stream-textarea-container, [class*="journal"], [id*="journal"], [class*="activity-stream"], [id*="activity-stream"]');
          } catch (_) {
            return null;
          }
        })()
      : null;
    if (container && container !== element) anchor = container;

    // If the anchor is inside an editable region, escape to the outermost
    // contenteditable host so the toolbar is placed after it, not inside it.
    if (isInsideContentEditable(anchor)) {
      let node = anchor;
      let outerEditable = null;
      let depth = 0;
      while (node && node.nodeType === 1 && depth < 40) {
        const attr = getAttribute(node, 'contenteditable');
        const editable = (attr !== null && !isExplicitFalseEditable(attr) && isTruthyEditableValue(attr)) ||
          (typeof node.contentEditable === 'string' &&
            !isExplicitFalseEditable(node.contentEditable) &&
            isTruthyEditableValue(node.contentEditable) &&
            node.contentEditable.toLowerCase() !== 'inherit') ||
          node.isContentEditable === true;
        if (editable) outerEditable = node;
        node = node.parentElement;
        depth += 1;
      }
      if (outerEditable) anchor = outerEditable;
    }

    const wrapper = anchor.parentNode;
    if (!wrapper || typeof wrapper.insertBefore !== 'function') {
      return { parent: null, before: null };
    }

    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    const isDocRoot = wrapper === body || wrapper === rootEl;
    const wrapperParent = wrapper.parentNode;

    if (!isDocRoot && wrapperParent && typeof wrapperParent.insertBefore === 'function' &&
        !isInsideContentEditable(wrapperParent)) {
      return { parent: wrapperParent, before: wrapper.nextSibling || null };
    }
    if (!isInsideContentEditable(wrapper)) {
      return { parent: wrapper, before: anchor.nextSibling || null };
    }

    // Last resort: walk up from anchor until we find a non-editable parent.
    let node = element.parentElement;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 20) {
      if (!isInsideContentEditable(node)) {
        const parent = node.parentNode;
        if (parent && typeof parent.insertBefore === 'function' && !isInsideContentEditable(parent)) {
          return { parent, before: node.nextSibling || null };
        }
        return { parent: node, before: element.nextSibling || null };
      }
      node = node.parentElement;
      depth += 1;
    }
    return { parent: null, before: null };
  }

  /**
   * Resolve toolbar placement for an adapter, with a safe wrapper fallback
   * that never lands inside an editable element.
   */
  function findPlacement(adapter) {
    const element = getElement(adapter);
    if (!adapter || !element) return { parent: null, before: null };

    if (typeof adapter.toolbarPlacement === 'function') {
      let raw = null;
      try {
        raw = adapter.toolbarPlacement();
      } catch (_) {
        raw = null;
      }
      if (isPlacementSafe(raw, element)) {
        return { parent: raw.parent, before: raw.before || null };
      }
    }

    const fallback = fallbackPlacement(element);
    if (isPlacementSafe(fallback, element)) return fallback;
    return { parent: null, before: null };
  }

  function createIsolatedHost(doc, toolbar, stylesText) {
    const host = doc.createElement('div');
    host.className = 'md-sn-toolbar-host';
    if (!host.attachShadow) return null;
    let innerShadow;
    try {
      innerShadow = host.attachShadow({ mode: 'open' });
    } catch (_) {
      return null;
    }
    const style = doc.createElement('style');
    style.textContent = stylesText == null ? '' : String(stylesText);
    innerShadow.appendChild(style);
    innerShadow.appendChild(toolbar);
    return { host, shadowRoot: innerShadow };
  }

  /**
   * Insert toolbar at the adapter's placement.
   * Options: { stylesText } for shadow-root isolation.
   * Returns { inserted: true, host, isolated, shadowRoot? } or
   *         { inserted: false, reason }.
   */
  function inject(toolbar, adapter, options) {
    if (!toolbar || toolbar.nodeType !== 1) {
      return { inserted: false, reason: 'invalid-toolbar' };
    }
    const element = getElement(adapter);
    if (!adapter || !element) {
      return { inserted: false, reason: 'invalid-adapter' };
    }

    const placement = findPlacement(adapter);
    if (!placement.parent || typeof placement.parent.insertBefore !== 'function') {
      return { inserted: false, reason: 'invalid-placement' };
    }
    if (placement.parent === element || isInsideContentEditable(placement.parent)) {
      return { inserted: false, reason: 'inside-contenteditable' };
    }

    const doc = getDocument(element) || getDocument(placement.parent);
    const parentRoot = typeof placement.parent.getRootNode === 'function'
      ? placement.parent.getRootNode()
      : null;
    const elementRoot = typeof element.getRootNode === 'function' ? element.getRootNode() : null;
    const declaredRoot = adapter.root || null;
    let shadowRoot = null;
    if (isShadowRoot(parentRoot)) shadowRoot = parentRoot;
    else if (isShadowRoot(elementRoot)) shadowRoot = elementRoot;
    else if (isShadowRoot(declaredRoot)) shadowRoot = declaredRoot;

    if (shadowRoot) {
      const isolated = createIsolatedHost(doc, toolbar, options && options.stylesText);
      if (!isolated) return { inserted: false, reason: 'shadow-unavailable' };
      try {
        placement.parent.insertBefore(isolated.host, placement.before || null);
      } catch (error) {
        return {
          inserted: false,
          reason: 'insert-failed',
          error: error && error.message ? error.message : String(error)
        };
      }
      return {
        host: isolated.host,
        inserted: true,
        isolated: true,
        shadowRoot: isolated.shadowRoot
      };
    }

    try {
      placement.parent.insertBefore(toolbar, placement.before || null);
    } catch (error) {
      return {
        inserted: false,
        reason: 'insert-failed',
        error: error && error.message ? error.message : String(error)
      };
    }
    return { host: toolbar, inserted: true, isolated: false };
  }

  function markEnhanced(adapter, value) {
    const element = getElement(adapter);
    if (!element) return false;
    const enable = value !== false && value !== null;
    const str = value === undefined || value === true ? 'true' : String(value);
    try {
      if (!enable) {
        if (element.dataset) delete element.dataset.mdSnEnhanced;
        if (element.removeAttribute) element.removeAttribute('data-md-sn-enhanced');
      } else if (element.dataset) {
        element.dataset.mdSnEnhanced = str;
      } else if (element.setAttribute) {
        element.setAttribute('data-md-sn-enhanced', str);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function isEnhanced(adapter) {
    const element = getElement(adapter);
    if (!element) return false;
    let value = null;
    try {
      value = (element.dataset && element.dataset.mdSnEnhanced !== undefined)
        ? element.dataset.mdSnEnhanced
        : (element.getAttribute ? element.getAttribute('data-md-sn-enhanced') : null);
    } catch (_) {
      value = null;
    }
    return !!value && value !== 'false' && value !== '0';
  }

  /**
   * Remove an injected toolbar or its isolated host wrapper.
   */
  function remove(toolbar) {
    if (!toolbar) return false;
    const rootBefore = typeof toolbar.getRootNode === 'function' ? toolbar.getRootNode() : null;
    const parent = toolbar.parentNode;
    let removed = false;
    if (parent) {
      try {
        parent.removeChild(toolbar);
        removed = true;
      } catch (_) {
        removed = false;
      }
    }
    // If toolbar lived inside our isolated shadow host, remove the wrapper too.
    if (isShadowRoot(rootBefore) && rootBefore.host &&
        rootBefore.host.classList &&
        rootBefore.host.classList.contains('md-sn-toolbar-host')) {
      const host = rootBefore.host;
      if (host.parentNode) {
        try {
          host.parentNode.removeChild(host);
          removed = true;
        } catch (_) {
          // ignore
        }
      }
    }
    return removed;
  }

  const api = {
    findPlacement,
    inject,
    remove,
    markEnhanced,
    isEnhanced,
    isInsideContentEditable
  };

  global.MdSnJournalToolbar = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
