// Uniform editor controller for the modal editor.
// Loaded after editor/commands.js and (optionally) editor/codemirror.bundle.js.
// Prefers CodeMirror 6 via the global `MdSnCM` adapter and automatically falls
// back to a plain <textarea> when CodeMirror is unavailable or fails to start.

(function (global) {
  'use strict';

  const HISTORY_LIMIT = 100;
  const HISTORY_MAX_CHARS = 1000000;
  const TYPING_COALESCE_MS = 500;
  const NATIVE_CLASS = 'md-sn-editor-native';

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function getCommands() {
    if (global.MdSnCommands) return global.MdSnCommands;
    if (typeof MdSnCommands !== 'undefined') return MdSnCommands;
    return null;
  }

  function normalizeSnapshot(snapshot) {
    const src = snapshot || {};
    const text = typeof src.text === 'string' ? src.text : '';
    let start = Number.isFinite(src.selectionStart) ? Math.trunc(src.selectionStart) : text.length;
    let end = Number.isFinite(src.selectionEnd) ? Math.trunc(src.selectionEnd) : start;
    start = clamp(start, 0, text.length);
    end = clamp(end, 0, text.length);
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    return { text, selectionStart: start, selectionEnd: end };
  }

  function normalizeSelection(value, start, end) {
    const len = value.length;
    let s = Number.isFinite(start) ? Math.trunc(start) : len;
    let e = end === undefined || end === null || !Number.isFinite(end) ? s : Math.trunc(end);
    s = clamp(s, 0, len);
    e = clamp(e, 0, len);
    if (e < s) {
      const tmp = s;
      s = e;
      e = tmp;
    }
    return { start: s, end: e };
  }

  // Maps a KeyboardEvent to a command/shortcut name, or null.
  // Deliberately does NOT map Mod-s or Mod-Enter.
  function mapShortcut(event) {
    if (!event) return null;
    const mod = !!(event.metaKey || event.ctrlKey);
    if (!mod || event.altKey) return null;
    const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
    const code = event.code || '';
    const shift = !!event.shiftKey;
    const ctrl = !!event.ctrlKey;
    const meta = !!event.metaKey;

    if (shift && (key === 'x' || code === 'KeyX')) return 'strikethrough';
    if (!shift && (key === 'b' || code === 'KeyB')) return 'bold';
    if (!shift && (key === 'i' || code === 'KeyI')) return 'italic';
    if (!shift && (key === 'k' || code === 'KeyK')) return 'link';
    if (!shift && (key === 'e' || code === 'KeyE')) return 'inlineCode';
    if (!shift && (key === 'z' || code === 'KeyZ')) return 'undo';
    if (shift && (key === 'z' || code === 'KeyZ')) return 'redo';
    if (!shift && ctrl && !meta && (key === 'y' || code === 'KeyY')) return 'redo';
    if (!shift && (key === ']' || code === 'BracketRight')) return 'indent';
    if (!shift && (key === '[' || code === 'BracketLeft')) return 'outdent';
    return null;
  }

  function emitInputEvent(textarea) {
    try {
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (err) {
      // ignore environments without Event dispatch support
    }
  }

  // ---------- Native textarea adapter ----------

  function createNativeAdapter({ parent, value, notify, onShortcut }) {
    const textarea = document.createElement('textarea');
    textarea.className = NATIVE_CLASS;
    textarea.value = value;
    if (typeof textarea.setAttribute === 'function') {
      textarea.setAttribute('aria-label', 'Markdown editor');
    }
    parent.appendChild(textarea);
    try {
      textarea.setSelectionRange(value.length, value.length);
    } catch (err) {
      try {
        textarea.selectionStart = value.length;
        textarea.selectionEnd = value.length;
      } catch (err2) {
        // ignore
      }
    }

    const initialSnapshot = {
      text: value,
      selectionStart: value.length,
      selectionEnd: value.length
    };
    let history = [initialSnapshot];
    let historyIndex = 0;
    let lastEditType = null;
    let lastEditTime = 0;
    let composing = false;
    let suppressInputHandling = false;
    let lastKnownValue = value;
    let destroyed = false;

    function readSnapshot() {
      const text = textarea.value;
      const sel = getSelection();
      return { text, selectionStart: sel.start, selectionEnd: sel.end };
    }

    function getValue() {
      return textarea.value;
    }

    function getSelection() {
      const text = textarea.value;
      const rawStart = textarea.selectionStart;
      const rawEnd = textarea.selectionEnd;
      const start = Number.isFinite(rawStart) ? clamp(rawStart, 0, text.length) : 0;
      const end = Number.isFinite(rawEnd) ? clamp(rawEnd, 0, text.length) : start;
      return end < start ? { start: end, end: start } : { start, end };
    }

    function applySelection(start, end) {
      const parsed = normalizeSelection(textarea.value, start, end);
      try {
        textarea.setSelectionRange(parsed.start, parsed.end);
      } catch (err) {
        try {
          textarea.selectionStart = parsed.start;
          textarea.selectionEnd = parsed.end;
        } catch (err2) {
          // ignore
        }
      }
      // Some DOM shims don't reflect setSelectionRange immediately.
      if (textarea.selectionStart !== parsed.start || textarea.selectionEnd !== parsed.end) {
        try {
          textarea.selectionStart = parsed.start;
          textarea.selectionEnd = parsed.end;
        } catch (err3) {
          // ignore
        }
      }
    }

    function breakCoalescing() {
      lastEditType = null;
      lastEditTime = 0;
    }

    function totalHistoryChars() {
      let total = 0;
      for (let i = 0; i < history.length; i++) total += history[i].text.length;
      return total;
    }

    function trimHistory() {
      while (
        historyIndex > 0 &&
        (history.length > HISTORY_LIMIT || totalHistoryChars() > HISTORY_MAX_CHARS)
      ) {
        history.shift();
        historyIndex--;
      }
      while (
        history.length > 1 &&
        historyIndex === history.length - 1 &&
        (history.length > HISTORY_LIMIT || totalHistoryChars() > HISTORY_MAX_CHARS)
      ) {
        history.pop();
      }
    }

    function recordHistory(snapshot, editType) {
      const now = Date.now();
      const current = history[historyIndex];

      if (current && current.text === snapshot.text) {
        current.selectionStart = snapshot.selectionStart;
        current.selectionEnd = snapshot.selectionEnd;
        lastEditType = editType;
        lastEditTime = now;
        return;
      }

      const canCoalesce =
        editType === 'typing' &&
        lastEditType === 'typing' &&
        now - lastEditTime <= TYPING_COALESCE_MS &&
        historyIndex === history.length - 1 &&
        historyIndex > 0;

      if (canCoalesce) {
        history[historyIndex] = snapshot;
      } else {
        history = history.slice(0, historyIndex + 1);
        history.push(snapshot);
        historyIndex = history.length - 1;
        trimHistory();
        if (historyIndex >= history.length) historyIndex = history.length - 1;
      }
      lastEditType = editType;
      lastEditTime = now;
    }

    function emitNative(snapshot, meta) {
      lastKnownValue = snapshot.text;
      notify(snapshot.text, meta);
    }

    // Applies a snapshot to the DOM/history. Used for programmatic edits.
    function applySnapshot(snapshot, options) {
      const opts = options || {};
      const silent = opts.silent === true;
      const editType = opts.editType || null;

      // Remember the pre-edit selection on the current history entry so undo
      // restores the selection the user had before a toolbar command/paste.
      const preSel = opts.previousSelection;
      const currentEntry = history[historyIndex];
      if (
        preSel &&
        currentEntry &&
        currentEntry.text === textarea.value &&
        currentEntry.text !== snapshot.text
      ) {
        currentEntry.selectionStart = clamp(preSel.start, 0, currentEntry.text.length);
        currentEntry.selectionEnd = clamp(preSel.end, 0, currentEntry.text.length);
        if (currentEntry.selectionEnd < currentEntry.selectionStart) {
          const tmp = currentEntry.selectionStart;
          currentEntry.selectionStart = currentEntry.selectionEnd;
          currentEntry.selectionEnd = tmp;
        }
      }

      recordHistory(snapshot, editType);
      textarea.value = snapshot.text;
      lastKnownValue = snapshot.text;
      applySelection(snapshot.selectionStart, snapshot.selectionEnd);

      if (!silent) {
        if (opts.dispatchInput !== false) {
          suppressInputHandling = true;
          try {
            emitInputEvent(textarea);
          } finally {
            suppressInputHandling = false;
          }
        }
        emitNative(snapshot, { source: opts.source || 'programmatic' });
      }
    }

    function restoreFromHistory(source) {
      const snapshot = history[historyIndex];
      textarea.value = snapshot.text;
      lastKnownValue = snapshot.text;
      applySelection(snapshot.selectionStart, snapshot.selectionEnd);
      suppressInputHandling = true;
      try {
        emitInputEvent(textarea);
      } finally {
        suppressInputHandling = false;
      }
      emitNative(snapshot, { source });
    }

    function undo() {
      breakCoalescing();
      if (historyIndex <= 0) return false;
      historyIndex--;
      restoreFromHistory('undo');
      return true;
    }

    function redo() {
      breakCoalescing();
      if (historyIndex >= history.length - 1) return false;
      historyIndex++;
      restoreFromHistory('redo');
      return true;
    }

    function handleInput(event) {
      if (suppressInputHandling || destroyed) return;
      const snapshot = readSnapshot();
      const inputType = (event && event.inputType) || '';
      if (composing) {
        lastKnownValue = snapshot.text;
        notify(snapshot.text, {
          source: 'input',
          inputType: inputType || null,
          composing: true
        });
        return;
      }
      let editType = 'typing';
      if (/Paste|Drop/i.test(inputType) || /^deleteByCut/.test(inputType)) {
        editType = null;
      } else if (/Composition/i.test(inputType)) {
        editType = null;
      }
      recordHistory(snapshot, editType);
      emitNative(snapshot, { source: 'input', inputType: inputType || null });
    }

    function handleKeyDown(event) {
      if (destroyed) return;
      if (event.isComposing || composing) return;

      const shortcut = mapShortcut(event);
      if (shortcut) {
        event.preventDefault();
        onShortcut(shortcut, event);
        return;
      }

      // Enter continuation for lists/quotes (native fallback parity).
      if (
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key === 'Enter' || event.keyCode === 13)
      ) {
        const commands = getCommands();
        if (commands && typeof commands.getEnterBehavior === 'function') {
          const next = commands.getEnterBehavior(readSnapshot());
          if (next) {
            event.preventDefault();
            applySnapshot(next, { source: 'input', editType: null });
          }
        }
      }
    }

    function handleCompositionStart() {
      composing = true;
      breakCoalescing();
    }

    function handleCompositionEnd() {
      composing = false;
      const snapshot = readSnapshot();
      recordHistory(snapshot, null);
      if (snapshot.text !== lastKnownValue) {
        emitNative(snapshot, { source: 'input', compositionEnd: true });
      }
    }

    function handleBlur() {
      breakCoalescing();
    }

    function handlePasteLike() {
      breakCoalescing();
    }

    textarea.addEventListener('input', handleInput);
    textarea.addEventListener('keydown', handleKeyDown);
    textarea.addEventListener('compositionstart', handleCompositionStart);
    textarea.addEventListener('compositionend', handleCompositionEnd);
    textarea.addEventListener('blur', handleBlur);
    textarea.addEventListener('paste', handlePasteLike);
    textarea.addEventListener('cut', handlePasteLike);
    textarea.addEventListener('drop', handlePasteLike);

    function focus() {
      try {
        textarea.focus();
      } catch (err) {
        // ignore
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      textarea.removeEventListener('input', handleInput);
      textarea.removeEventListener('keydown', handleKeyDown);
      textarea.removeEventListener('compositionstart', handleCompositionStart);
      textarea.removeEventListener('compositionend', handleCompositionEnd);
      textarea.removeEventListener('blur', handleBlur);
      textarea.removeEventListener('paste', handlePasteLike);
      textarea.removeEventListener('cut', handlePasteLike);
      textarea.removeEventListener('drop', handlePasteLike);
      if (textarea.parentNode) textarea.parentNode.removeChild(textarea);
      history = [];
      historyIndex = 0;
    }

    return {
      mode: 'native',
      applySnapshot,
      getValue,
      getSelection,
      setSelection(start, end) {
        applySelection(start, end);
      },
      setValue(value) {
        const text = value == null ? '' : String(value);
        applySnapshot(
          { text, selectionStart: text.length, selectionEnd: text.length },
          { source: 'setValue', editType: null }
        );
      },
      replaceSelection(text) {
        const insertion = text == null ? '' : String(text);
        const sel = getSelection();
        const current = textarea.value;
        const snapshot = {
          text: current.slice(0, sel.start) + insertion + current.slice(sel.end),
          selectionStart: sel.start + insertion.length,
          selectionEnd: sel.start + insertion.length
        };
        applySnapshot(snapshot, {
          source: 'replaceSelection',
          editType: null,
          previousSelection: sel
        });
      },
      undo,
      redo,
      focus,
      destroy,
      getElement() {
        return textarea;
      }
    };
  }

  // ---------- Controller ----------

  function create(options) {
    const config = options || {};
    const parent = config.parent;
    if (!parent || typeof parent.appendChild !== 'function') {
      throw new TypeError('MdSnEditor.create requires a parent element');
    }
    const root = config.root || null;
    const userOnChange = typeof config.onChange === 'function' ? config.onChange : null;
    const userOnShortcut = typeof config.onShortcut === 'function' ? config.onShortcut : null;
    const initialValue = config.value == null ? '' : String(config.value);

    let destroyed = false;
    let mode = 'native';
    let adapter = null;
    let suppressAdapterChange = false;

    function emitChange(value, meta) {
      if (destroyed) return;
      if (userOnChange) userOnChange(value, meta || {});
    }

    function handleCmChange(value, meta) {
      if (suppressAdapterChange || destroyed) return;
      const data = meta || {};
      const userEvent = typeof data.userEvent === 'string' ? data.userEvent : '';
      let source = data.source || 'programmatic';
      if (/^undo/.test(userEvent)) source = 'undo';
      else if (/^redo/.test(userEvent)) source = 'redo';
      else if (userEvent) source = 'input';
      emitChange(value, { source, userEvent: userEvent || null });
    }

    function handleBoundShortcut(command, event) {
      if (destroyed) return true;
      if (userOnShortcut) {
        const handled = userOnShortcut(command, event);
        if (handled) return true;
      }
      if (command === 'undo') {
        controller.undo();
        return true;
      }
      if (command === 'redo') {
        controller.redo();
        return true;
      }
      controller.applyCommand({ type: command });
      return true;
    }

    // Try CodeMirror first.
    if (global.MdSnCM && typeof global.MdSnCM.createEditor === 'function') {
      const beforeChildren = Array.prototype.slice.call(parent.childNodes || []);
      try {
        const cmAdapter = global.MdSnCM.createEditor({
          parent,
          root: root || undefined,
          value: initialValue,
          onChange: handleCmChange,
          onShortcut: handleBoundShortcut
        });
        if (
          !cmAdapter ||
          typeof cmAdapter.getValue !== 'function' ||
          typeof cmAdapter.setValue !== 'function' ||
          typeof cmAdapter.getSelection !== 'function' ||
          typeof cmAdapter.setSelection !== 'function'
        ) {
          throw new Error('MdSnCM.createEditor returned an invalid adapter');
        }
        adapter = cmAdapter;
        mode = 'codemirror';
      } catch (err) {
        // Diagnostics should still surface even when loadSource mutes console.warn.
        try {
          console.warn(
            '[MD-SN Editor] CodeMirror initialization failed; using native textarea fallback.',
            err
          );
        } catch (warnErr) {
          // ignore
        }
        const nowChildren = Array.prototype.slice.call(parent.childNodes || []);
        nowChildren.forEach((node) => {
          if (beforeChildren.indexOf(node) === -1) {
            try {
              parent.removeChild(node);
            } catch (removeErr) {
              // ignore
            }
          }
        });
        adapter = null;
        mode = 'native';
      }
    }

    if (!adapter) {
      adapter = createNativeAdapter({
        parent,
        value: initialValue,
        notify: emitChange,
        onShortcut: handleBoundShortcut
      });
      mode = 'native';
    }

    function getValue() {
      if (destroyed || !adapter) return '';
      return adapter.getValue();
    }

    function getSelection() {
      if (destroyed || !adapter) return { start: 0, end: 0 };
      const value = adapter.getValue();
      const raw = adapter.getSelection() || {};
      return normalizeSelection(value, raw.start, raw.end);
    }

    function setSelection(start, end) {
      if (destroyed || !adapter) return;
      const value = adapter.getValue();
      const normalized = normalizeSelection(value, start, end);
      if (mode === 'codemirror') {
        suppressAdapterChange = true;
        try {
          adapter.setSelection(normalized.start, normalized.end);
        } finally {
          suppressAdapterChange = false;
        }
      } else {
        adapter.setSelection(normalized.start, normalized.end);
      }
    }

    function applyCmSnapshot(snapshot, opts) {
      const currentValue = adapter.getValue();
      const currentSel = getSelection();
      const textChanged = currentValue !== snapshot.text;

      if (!textChanged) {
        if (
          currentSel.start !== snapshot.selectionStart ||
          currentSel.end !== snapshot.selectionEnd
        ) {
          suppressAdapterChange = true;
          try {
            adapter.setSelection(snapshot.selectionStart, snapshot.selectionEnd);
          } finally {
            suppressAdapterChange = false;
          }
        }
        return snapshot;
      }

      suppressAdapterChange = true;
      try {
        if (typeof adapter.replaceRange === 'function') {
          adapter.replaceRange(snapshot.text, 0, currentValue.length);
        } else {
          adapter.setValue(snapshot.text);
        }
        adapter.setSelection(snapshot.selectionStart, snapshot.selectionEnd);
      } finally {
        suppressAdapterChange = false;
      }
      if (!opts.silent) {
        emitChange(snapshot.text, { source: opts.source || 'command' });
      }
      return snapshot;
    }

    function applySnapshot(snapshotInput, opts) {
      const options = opts || {};
      const snapshot = normalizeSnapshot(snapshotInput);
      if (mode === 'native') {
        const currentValue = adapter.getValue();
        if (currentValue === snapshot.text) {
          const currentSel = getSelection();
          if (
            currentSel.start !== snapshot.selectionStart ||
            currentSel.end !== snapshot.selectionEnd
          ) {
            adapter.setSelection(snapshot.selectionStart, snapshot.selectionEnd);
          }
          return snapshot;
        }
        const previousSelection = getSelection();
        adapter.applySnapshot(snapshot, {
          source: options.source,
          silent: options.silent,
          editType: options.editType || null,
          previousSelection
        });
        return snapshot;
      }
      return applyCmSnapshot(snapshot, {
        source: options.source,
        silent: options.silent
      });
    }

    function setValue(value, setValueOptions) {
      if (destroyed || !adapter) return;
      const opts = setValueOptions || {};
      const text = value == null ? '' : String(value);
      applySnapshot(
        { text, selectionStart: text.length, selectionEnd: text.length },
        {
          source: 'setValue',
          silent: opts.silent === true,
          editType: null
        }
      );
    }

    function replaceSelection(text) {
      if (destroyed || !adapter) return null;
      const value = adapter.getValue();
      const sel = getSelection();
      const insertion = text == null ? '' : String(text);
      const snapshot = { text: value, selectionStart: sel.start, selectionEnd: sel.end };
      const commands = getCommands();
      let next;
      if (commands && typeof commands.applyMarkdownCommand === 'function') {
        next = commands.applyMarkdownCommand(snapshot, { type: 'insertText', text: insertion });
      } else {
        const caret = sel.start + insertion.length;
        next = {
          text: value.slice(0, sel.start) + insertion + value.slice(sel.end),
          selectionStart: caret,
          selectionEnd: caret
        };
      }
      return applySnapshot(next, { source: 'replaceSelection', editType: null });
    }

    function applyCommand(command) {
      if (destroyed || !adapter) return null;
      const value = adapter.getValue();
      const sel = getSelection();
      const snapshot = { text: value, selectionStart: sel.start, selectionEnd: sel.end };
      const commands = getCommands();
      let next = snapshot;
      if (commands && typeof commands.applyMarkdownCommand === 'function') {
        next = commands.applyMarkdownCommand(snapshot, command);
      } else {
        try {
          console.warn('[MD-SN Editor] MdSnCommands is not loaded; command ignored.');
        } catch (err) {
          // ignore
        }
        return normalizeSnapshot(snapshot);
      }
      return applySnapshot(next, { source: 'command', editType: null });
    }

    function undo() {
      if (destroyed || !adapter) return false;
      return adapter.undo();
    }

    function redo() {
      if (destroyed || !adapter) return false;
      return adapter.redo();
    }

    function focus() {
      if (destroyed || !adapter) return;
      adapter.focus();
    }

    function getElement() {
      if (destroyed || !adapter) return null;
      return adapter.getElement();
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      const current = adapter;
      adapter = null;
      if (current && typeof current.destroy === 'function') {
        try {
          current.destroy();
        } catch (err) {
          // ignore
        }
      }
    }

    const controller = {
      mode,
      getValue,
      setValue,
      getSelection,
      setSelection,
      replaceSelection,
      applyCommand,
      undo,
      redo,
      focus,
      destroy,
      getElement
    };
    Object.defineProperty(controller, 'element', {
      get() {
        return getElement();
      }
    });

    return controller;
  }

  global.MdSnEditor = {
    create,
    mapShortcut,
    HISTORY_LIMIT,
    HISTORY_MAX_CHARS,
    TYPING_COALESCE_MS,
    NATIVE_CLASS
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
