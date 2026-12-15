/**
 * MD-SN Journal Adapters
 * ----------------------
 * Creates narrow, defensive adapters around journal inputs:
 *   - Classic / Workspace <textarea> journal fields
 *   - Explicitly semantic contenteditable journal fields
 *
 * Generic contenteditable / role="textbox" elements are NEVER enhanced.
 * Closed shadow roots and proprietary editors are out of scope.
 *
 * Exposed global: MdSnJournalAdapters
 */
(function (global) {
  'use strict';

  // Same selector set as content.js (kept in sync deliberately; discovery owns
  // the canonical scan behavior for the new pipeline).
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

  // id / class / data tokens that count as explicit journal semantics.
  const ANCESTOR_SEMANTIC_RE = /(?:^|[^a-z0-9])(?:journal[_-]?input|work[_-]?notes?|comments?|activity[_-]?stream)(?:[^a-z0-9]|$)/i;
  // aria-label / placeholder / name label matching.
  const LABEL_SEMANTIC_RE = /(?:\bwork[\s_-]*notes?\b)|(?:\badditional\s+comments?\b)|(?:\bcomments?\b)|(?:\bjournal\b)/i;

  function getDocument(element) {
    if (element && element.ownerDocument) return element.ownerDocument;
    return global.document || (global.window && global.window.document) || null;
  }

  function getWindow(element) {
    const doc = getDocument(element);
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

  /** Normalize line endings CRLF / CR -> LF. All other text is preserved. */
  function normalizeText(value) {
    if (value == null) return '';
    return String(value).replace(/\r\n?/g, '\n');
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

  /**
   * Shared exclusion check across the element and its ancestors.
   * Description-like fields never become journal fields.
   */
  function isExcluded(element) {
    if (!element || element.nodeType !== 1) return false;
    const doc = getDocument(element);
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

  /** True when an element itself is a contenteditable editable host. */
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

  /**
   * Explicit journal semantics for contenteditable fields.
   * Checks self + bounded ancestors (never body/html) for:
   *   - [data-type="journal_input"], [data-stream-text-input], data-* attributes
   *   - id/class tokens: journal_input, work_notes, comments, activity-stream
   *   - aria-label/placeholder/name: Work notes / Additional comments / journal
   */
  function hasJournalSemantics(element) {
    if (!element || element.nodeType !== 1) return false;
    const doc = getDocument(element);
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
   * Selector/semantics match (exclusions applied separately by isExcluded /
   * createAdapter). Textareas use the legacy selector list; contenteditable
   * elements must be editable hosts with explicit journal semantics.
   */
  function matchesJournalSelector(element) {
    if (!element || element.nodeType !== 1) return false;
    const tag = element.tagName ? element.tagName.toLowerCase() : '';
    if (tag === 'textarea') return matchesTextareaSelector(element);
    if (isContentEditableElement(element)) return hasJournalSemantics(element);
    return false;
  }

  function fieldFromIdOrName(raw) {
    if (!raw) return null;
    const s = String(raw).toLowerCase();
    if (/work[\s_.-]*notes?/.test(s)) return 'work_notes';
    if (/comments?/.test(s)) return 'comments';
    return null;
  }

  function normalizeFieldToken(raw) {
    if (raw == null) return null;
    const s = String(raw).trim().toLowerCase();
    if (!s) return null;
    if (/work[\s_.-]*notes?/.test(s)) return 'work_notes';
    if (/comments?/.test(s)) return 'comments';
    if (s === 'journal' || /journal[_-]?input/.test(s) || /\bjournal\b/.test(s)) {
      return 'journal';
    }
    return null;
  }

  /**
   * Resolve the current field name from live attributes/metadata.
   * Recomputed on every call so a shared activity textarea that switches
   * between Work notes and Additional comments reports the new field.
   * Default: 'journal'.
   */
  function resolveFieldName(element) {
    if (!element || element.nodeType !== 1) return 'journal';

    // 1. Explicit stream metadata (toggles on classic activity textarea)
    let name = normalizeFieldToken(getAttribute(element, 'data-stream-text-input'));
    if (name) return name;

    // 2. id / name suffix (or embedded token)
    const id = element.id || '';
    const nameAttr = getAttribute(element, 'name') || '';
    name = fieldFromIdOrName(id) || fieldFromIdOrName(nameAttr);
    if (name) return name;

    // 3. aria-label / placeholder / name
    name =
      normalizeFieldToken(getAttribute(element, 'aria-label')) ||
      normalizeFieldToken(getAttribute(element, 'placeholder')) ||
      normalizeFieldToken(nameAttr);
    if (name) return name;

    // 4. Ancestor metadata
    const doc = getDocument(element);
    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    let node = element.parentElement;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 10) {
      if (node === body || node === rootEl) break;
      const candidates = [
        getAttribute(node, 'data-stream-text-input'),
        getAttribute(node, 'data-journal-field'),
        getAttribute(node, 'data-field-name')
      ];
      for (let i = 0; i < candidates.length; i += 1) {
        name = normalizeFieldToken(candidates[i]);
        if (name) return name;
      }
      name =
        fieldFromIdOrName(node.id || '') ||
        fieldFromIdOrName(getAttribute(node, 'class') || '') ||
        normalizeFieldToken(getAttribute(node, 'aria-label') || '');
      if (name) return name;
      node = node.parentElement;
      depth += 1;
    }

    return 'journal';
  }

  // ---------------------------------------------------------------------------
  // Shared DOM event helpers
  // ---------------------------------------------------------------------------

  function dispatchBubblingEvent(win, element, type) {
    const EventCtor = (win && win.Event) || global.Event;
    const event = new EventCtor(type, { bubbles: true, composed: true, cancelable: false });
    element.dispatchEvent(event);
  }

  /**
   * Dispatch input/change/keyup and ensure a classic element.onchange handler
   * runs once (dispatching 'change' invokes property handlers in real DOMs, so
   * we only call it directly when the event did not already reach it).
   */
  function dispatchValueChangeEvents(element) {
    const win = getWindow(element);
    const originalOnChange = typeof element.onchange === 'function' ? element.onchange : null;
    let onChangeInvoked = false;
    let wrapped = null;

    if (originalOnChange) {
      try {
        wrapped = function () {
          onChangeInvoked = true;
          return originalOnChange.apply(this, arguments);
        };
        wrapped.__mdSnWrappedOnChange = true;
        element.onchange = wrapped;
      } catch (_) {
        wrapped = null;
      }
    }

    try {
      ['input', 'change', 'keyup'].forEach(type => {
        try {
          dispatchBubblingEvent(win, element, type);
        } catch (err) {
          console.warn('MD-SN: Failed to dispatch ' + type + ' event', err);
        }
      });
    } finally {
      if (wrapped && element.onchange === wrapped) {
        try {
          element.onchange = originalOnChange;
        } catch (_) {
          // ignore restore failures
        }
      }
    }

    if (originalOnChange && !onChangeInvoked) {
      try {
        originalOnChange.call(element, { type: 'change', target: element });
      } catch (err) {
        console.warn('MD-SN: onchange handler failed', err);
      }
    }
  }

  function setTextareaValue(element, value) {
    const win = getWindow(element);
    const Ctor = (win && win.HTMLTextAreaElement) ||
      (typeof global.HTMLTextAreaElement !== 'undefined' ? global.HTMLTextAreaElement : null);
    let setter = null;
    if (Ctor && Ctor.prototype) {
      const descriptor = Object.getOwnPropertyDescriptor(Ctor.prototype, 'value');
      if (descriptor && typeof descriptor.set === 'function') setter = descriptor.set;
    }
    if (setter) {
      setter.call(element, value);
    } else {
      element.value = value;
    }
  }

  function placementAfterWrapper(anchor, element) {
    const doc = getDocument(element);
    const wrapper = anchor && anchor.parentNode;
    if (!wrapper || typeof wrapper.insertBefore !== 'function') {
      return { parent: null, before: null };
    }
    const body = doc && doc.body;
    const rootEl = doc && doc.documentElement;
    const isDocRoot = wrapper === body || wrapper === rootEl;
    const wrapperParent = wrapper.parentNode;
    if (!isDocRoot && wrapperParent && typeof wrapperParent.insertBefore === 'function') {
      return { parent: wrapperParent, before: wrapper.nextSibling || null };
    }
    return { parent: wrapper, before: anchor.nextSibling || null };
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
          // ignore selector errors
        }
      }
      node = node.parentElement;
      depth += 1;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Textarea adapter
  // ---------------------------------------------------------------------------

  function createTextareaAdapter(element) {
    return {
      kind: 'textarea',
      element,
      get fieldName() {
        return resolveFieldName(element);
      },
      get root() {
        if (typeof element.getRootNode === 'function') {
          try {
            return element.getRootNode() || getDocument(element);
          } catch (_) {
            // fall through
          }
        }
        return getDocument(element);
      },
      capabilities: {
        selection: true,
        persistentDraft: true,
        postDetection: true
      },

      read() {
        return normalizeText(element.value == null ? '' : element.value);
      },

      write(text) {
        const value = normalizeText(text);
        try {
          setTextareaValue(element, value);
          dispatchValueChangeEvents(element);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error && error.message ? error.message : String(error) };
        }
      },

      insert(text) {
        const insertText = normalizeText(text);
        try {
          const current = String(element.value == null ? '' : element.value);
          let start = element.selectionStart;
          let end = element.selectionEnd;
          if (typeof start !== 'number' || typeof end !== 'number' ||
              Number.isNaN(start) || Number.isNaN(end)) {
            start = current.length;
            end = current.length;
          }
          start = Math.max(0, Math.min(Math.floor(start), current.length));
          end = Math.max(start, Math.min(Math.floor(end), current.length));
          const next = current.slice(0, start) + insertText + current.slice(end);
          const caret = start + insertText.length;
          setTextareaValue(element, next);
          if (typeof element.setSelectionRange === 'function') {
            try {
              element.setSelectionRange(caret, caret);
            } catch (_) {
              // ignore selection failures
            }
          }
          dispatchValueChangeEvents(element);
          return { ok: true, caret };
        } catch (error) {
          return { ok: false, error: error && error.message ? error.message : String(error) };
        }
      },

      toolbarPlacement() {
        const wrapper = element.parentNode;
        if (!wrapper || typeof wrapper.insertBefore !== 'function') {
          return { parent: null, before: null };
        }
        return placementAfterWrapper(element, element);
      },

      getSelection() {
        const start = element.selectionStart;
        const end = element.selectionEnd;
        if (typeof start !== 'number' || typeof end !== 'number' ||
            Number.isNaN(start) || Number.isNaN(end)) {
          return null;
        }
        return { start, end };
      },

      setSelection(start, end) {
        const valueLength = String(element.value == null ? '' : element.value).length;
        const s = Math.max(0, Math.min(Math.floor(Number(start) || 0), valueLength));
        const e = Math.max(s, Math.min(Math.floor(end == null ? s : (Number(end) || 0)), valueLength));
        try {
          if (typeof element.setSelectionRange !== 'function') {
            return { ok: false, error: 'setSelectionRange unavailable' };
          }
          element.setSelectionRange(s, e);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error && error.message ? error.message : String(error) };
        }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Contenteditable adapter
  // ---------------------------------------------------------------------------

  function focusElement(element) {
    try {
      if (typeof element.focus === 'function') element.focus({ preventScroll: true });
    } catch (_) {
      try {
        element.focus();
      } catch (__) {
        // ignore
      }
    }
  }

  function getSelectionObject(element) {
    const win = getWindow(element);
    try {
      if (win && typeof win.getSelection === 'function') return win.getSelection();
    } catch (_) {
      // ignore
    }
    return null;
  }

  function getRangeWithin(element) {
    const selection = getSelectionObject(element);
    if (!selection || !selection.rangeCount) return null;
    try {
      const range = selection.getRangeAt(0);
      if (!range) return null;
      if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) {
        return null;
      }
      return typeof range.cloneRange === 'function' ? range.cloneRange() : range;
    } catch (_) {
      return null;
    }
  }

  function setDomSelection(element, range) {
    const selection = getSelectionObject(element);
    if (!selection || !range) return false;
    try {
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    } catch (_) {
      return false;
    }
  }

  function selectAllContents(element) {
    const doc = getDocument(element);
    if (!doc || typeof doc.createRange !== 'function') return null;
    const range = doc.createRange();
    range.selectNodeContents(element);
    setDomSelection(element, range);
    return range;
  }

  function placeCaretAtEnd(element) {
    const doc = getDocument(element);
    if (!doc || typeof doc.createRange !== 'function') return;
    try {
      const range = doc.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
      setDomSelection(element, range);
    } catch (_) {
      // ignore
    }
  }

  function collectTextNodes(node, out) {
    if (!node) return out;
    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child.nodeType === 3) out.push(child);
      else collectTextNodes(child, out);
    }
    return out;
  }

  function rangeOffsets(element, range) {
    const doc = getDocument(element);
    if (!doc || typeof doc.createRange !== 'function' || !range) return null;
    try {
      if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) {
        return null;
      }
      const startRange = doc.createRange();
      startRange.selectNodeContents(element);
      startRange.setEnd(range.startContainer, range.startOffset);
      const endRange = doc.createRange();
      endRange.selectNodeContents(element);
      endRange.setEnd(range.endContainer, range.endOffset);
      return {
        start: startRange.toString().length,
        end: endRange.toString().length
      };
    } catch (_) {
      return null;
    }
  }

  function readEditableText(element) {
    const raw = element.innerText || element.textContent || '';
    return normalizeText(raw);
  }

  /**
   * Attempt document.execCommand('insertText') while watching for naturally
   * produced input/change events so we don't dispatch duplicates.
   */
  function tryExecInsertText(element, text) {
    const doc = getDocument(element);
    if (!doc || typeof doc.execCommand !== 'function') {
      return { attempted: false, succeeded: false, inputSeen: false, changeSeen: false, error: null };
    }
    let inputSeen = false;
    let changeSeen = false;
    const onInput = () => { inputSeen = true; };
    const onChange = () => { changeSeen = true; };
    element.addEventListener('input', onInput, true);
    element.addEventListener('change', onChange, true);
    let succeeded = false;
    let error = null;
    try {
      const result = doc.execCommand('insertText', false, text);
      succeeded = result === true;
    } catch (err) {
      error = err;
      succeeded = false;
    } finally {
      element.removeEventListener('input', onInput, true);
      element.removeEventListener('change', onChange, true);
    }
    return { attempted: true, succeeded, inputSeen, changeSeen, error };
  }

  function dispatchEditableEvents(element, execState) {
    const win = getWindow(element);
    const seen = execState || {};
    try {
      if (!seen.inputSeen) dispatchBubblingEvent(win, element, 'input');
    } catch (err) {
      console.warn('MD-SN: Failed to dispatch input event', err);
    }
    try {
      if (!seen.changeSeen) dispatchBubblingEvent(win, element, 'change');
    } catch (err) {
      console.warn('MD-SN: Failed to dispatch change event', err);
    }
  }

  function createContentEditableAdapter(element) {
    return {
      kind: 'contenteditable',
      element,
      get fieldName() {
        return resolveFieldName(element);
      },
      get root() {
        if (typeof element.getRootNode === 'function') {
          try {
            return element.getRootNode() || getDocument(element);
          } catch (_) {
            // fall through
          }
        }
        return getDocument(element);
      },
      capabilities: {
        selection: true,
        persistentDraft: true,
        postDetection: false
      },

      read() {
        return readEditableText(element);
      },

      write(text) {
        const value = normalizeText(text);
        try {
          focusElement(element);
          selectAllContents(element);
          const execState = tryExecInsertText(element, value);
          let method = 'dom';
          if (execState.succeeded && readEditableText(element) === value) {
            method = 'execCommand';
          } else {
            if (execState.attempted) {
              console.warn(
                'MD-SN: execCommand insertText failed or did not verify; falling back to direct DOM update',
                execState.error || 'verification failed'
              );
            } else {
              console.warn('MD-SN: execCommand unavailable; falling back to direct DOM update');
            }
            element.textContent = value;
            placeCaretAtEnd(element);
          }
          dispatchEditableEvents(element, execState);
          return {
            ok: true,
            verified: readEditableText(element) === value,
            method
          };
        } catch (error) {
          return { ok: false, error: error && error.message ? error.message : String(error) };
        }
      },

      insert(text) {
        const insertText = normalizeText(text);
        try {
          focusElement(element);
          const doc = getDocument(element);
          let savedRange = getRangeWithin(element);
          if (!savedRange && doc && typeof doc.createRange === 'function') {
            try {
              savedRange = doc.createRange();
              savedRange.selectNodeContents(element);
              savedRange.collapse(false);
            } catch (_) {
              savedRange = null;
            }
          }
          if (savedRange) {
            const selectionRange = typeof savedRange.cloneRange === 'function'
              ? savedRange.cloneRange()
              : savedRange;
            setDomSelection(element, selectionRange);
          }

          const before = readEditableText(element);
          const offsets = savedRange ? rangeOffsets(element, savedRange) : null;
          const expected = offsets
            ? before.slice(0, offsets.start) + insertText + before.slice(offsets.end)
            : null;

          const execState = tryExecInsertText(element, insertText);
          const afterExec = readEditableText(element);
          const execVerified = execState.succeeded && (expected !== null
            ? afterExec === expected
            : (insertText === '' || afterExec !== before));

          let method = 'dom';
          let verified = false;
          if (execVerified) {
            method = 'execCommand';
            verified = true;
          } else {
            if (execState.attempted) {
              console.warn(
                'MD-SN: execCommand insertText failed or did not verify; falling back to direct DOM insertion',
                execState.error || 'verification failed'
              );
            } else {
              console.warn('MD-SN: execCommand unavailable; falling back to direct DOM insertion');
            }
            let inserted = false;
            if (savedRange && element.contains(savedRange.startContainer) &&
                element.contains(savedRange.endContainer)) {
              try {
                savedRange.deleteContents();
                if (insertText) {
                  const textNode = doc.createTextNode(insertText);
                  savedRange.insertNode(textNode);
                  const afterRange = doc.createRange();
                  afterRange.setStartAfter(textNode);
                  afterRange.collapse(true);
                  setDomSelection(element, afterRange);
                } else {
                  savedRange.collapse(true);
                  setDomSelection(element, savedRange);
                }
                inserted = true;
              } catch (_) {
                inserted = false;
              }
            }
            if (!inserted) {
              // Last-resort direct text update (never innerHTML).
              element.textContent = before + insertText;
              placeCaretAtEnd(element);
            }
          }
          dispatchEditableEvents(element, execState);
          verified = readEditableText(element) === (expected !== null ? expected : readEditableText(element));
          return { ok: true, verified, method };
        } catch (error) {
          return { ok: false, error: error && error.message ? error.message : String(error) };
        }
      },

      toolbarPlacement() {
        const container = findJournalContainer(element);
        const anchor = container || element;
        return placementAfterWrapper(anchor, element);
      },

      getSelection() {
        const range = getRangeWithin(element);
        if (!range) return null;
        return rangeOffsets(element, range);
      },

      setSelection(start, end) {
        const doc = getDocument(element);
        if (!doc || typeof doc.createRange !== 'function') {
          return { ok: false, error: 'selection unsupported' };
        }
        try {
          const nodes = collectTextNodes(element, []);
          const total = nodes.reduce((sum, node) => sum + String(node.nodeValue || '').length, 0);
          const s = Math.max(0, Math.min(Math.floor(Number(start) || 0), total));
          const e = Math.max(s, Math.min(Math.floor(end == null ? s : (Number(end) || 0)), total));
          if (!nodes.length) {
            const range = doc.createRange();
            range.selectNodeContents(element);
            range.collapse(true);
            setDomSelection(element, range);
            return { ok: true };
          }
          const locate = (offset) => {
            let remaining = offset;
            for (let i = 0; i < nodes.length; i += 1) {
              const len = String(nodes[i].nodeValue || '').length;
              if (remaining <= len) return { node: nodes[i], offset: remaining };
              remaining -= len;
            }
            const last = nodes[nodes.length - 1];
            return { node: last, offset: String(last.nodeValue || '').length };
          };
          const startPos = locate(s);
          const endPos = locate(e);
          const range = doc.createRange();
          range.setStart(startPos.node, startPos.offset);
          range.setEnd(endPos.node, endPos.offset);
          setDomSelection(element, range);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error && error.message ? error.message : String(error) };
        }
      }
    };
  }

  /**
   * Create a journal adapter for an element, or null when the element is not a
   * recognized journal field. Never creates adapters for generic
   * contenteditable / role="textbox" elements.
   */
  function createAdapter(element, options) {
    if (!element || element.nodeType !== 1) return null;
    const tag = element.tagName ? element.tagName.toLowerCase() : '';

    if (tag === 'textarea') {
      if (isExcluded(element)) return null;
      if (!matchesTextareaSelector(element)) return null;
      return createTextareaAdapter(element);
    }

    if (isContentEditableElement(element)) {
      if (isExcluded(element)) return null;
      if (!hasJournalSemantics(element)) return null;
      return createContentEditableAdapter(element);
    }

    return null;
  }

  const api = {
    createAdapter,
    resolveFieldName,
    isExcluded,
    matchesJournalSelector,
    isContentEditableElement,
    hasJournalSemantics,
    normalizeText,
    JOURNAL_SELECTORS,
    EXCLUDED_PATTERNS
  };

  global.MdSnJournalAdapters = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
