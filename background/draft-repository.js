/**
 * Background draft repository — storage-backed, per-key serialized operations
 * over the pure protocol in shared/draft-protocol.js.
 *
 * Exposes `globalThis.MdSnDraftRepository`.
 */
(function (root) {
  'use strict';

  const ACTIONS = Object.freeze({
    GET: 'mdsn.draft.get',
    SAVE: 'mdsn.draft.save',
    APPLIED: 'mdsn.draft.applied',
    POSTED: 'mdsn.draft.posted',
    DISCARDED: 'mdsn.draft.discarded',
    FINGERPRINT: 'mdsn.draft.fingerprint',
    CLEAR_ALL: 'mdsn.draft.clearAll'
  });

  const ACTION_SET = new Set(Object.values(ACTIONS));

  function getProtocol() {
    const protocol = root.MdSnDraftProtocol;
    if (!protocol) {
      throw new Error('MdSnDraftProtocol is not loaded');
    }
    return protocol;
  }

  function toErrorMessage(error) {
    if (!error) return 'Unknown error';
    return error.message ? error.message : String(error);
  }

  function errorResult(error, code) {
    const result = {
      status: 'error',
      error: toErrorMessage(error)
    };
    const resolvedCode = code || (error && error.code);
    if (resolvedCode) result.code = resolvedCode;
    return result;
  }

  function isValidKey(key) {
    return typeof key === 'string' && key.length > 0;
  }

  /**
   * Call a chrome-style storage method supporting both callback and Promise
   * implementations. Chrome's runtime.lastError is honored when present.
   */
  function callStorage(storage, methodName, arg) {
    return new Promise((resolve, reject) => {
      if (!storage || typeof storage[methodName] !== 'function') {
        reject(new Error(`Storage method "${methodName}" is not available`));
        return;
      }

      let settled = false;
      const settleResolve = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const settleReject = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };

      const callback = (result) => {
        const chromeRuntime = root.chrome && root.chrome.runtime;
        const lastError = chromeRuntime && chromeRuntime.lastError;
        if (lastError) {
          settleReject(new Error(lastError.message || String(lastError)));
          return;
        }
        settleResolve(result);
      };

      let maybePromise;
      try {
        maybePromise = storage[methodName](arg, callback);
      } catch (error) {
        settleReject(error);
        return;
      }

      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (value) => settleResolve(value),
          (error) => settleReject(error)
        );
      }
    });
  }

  function cloneValue(value) {
    if (value === undefined) return undefined;
    if (typeof root.structuredClone === 'function') {
      try {
        return root.structuredClone(value);
      } catch (_error) {
        // Fall through to JSON clone for non-cloneable test values.
      }
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_error) {
      return value;
    }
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
    const hex = (value) => (value >>> 0).toString(16).padStart(8, '0');
    return 'fallback:' + hex(h1) + hex(h2);
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  /**
   * Create a draft repository.
   *
   * @param {object} [options]
   * @param {object} [options.storage]     storage area (default chrome.storage.local)
   * @param {Function|number} [options.now] clock function/value (default Date.now)
   * @param {object|null} [options.subtleCrypto] default globalThis.crypto.subtle
   */
  function create(options) {
    const opts = options && typeof options === 'object' ? options : {};

    const storage = opts.storage ||
      (root.chrome && root.chrome.storage && root.chrome.storage.local) ||
      null;

    let nowFn;
    if (typeof opts.now === 'function') {
      nowFn = opts.now;
    } else if (typeof opts.now === 'number' && Number.isFinite(opts.now)) {
      nowFn = () => opts.now;
    } else {
      nowFn = () => Date.now();
    }

    const subtleCrypto = opts.subtleCrypto !== undefined
      ? opts.subtleCrypto
      : (root.crypto && root.crypto.subtle) || null;

    const TextEncoderCtor = root.TextEncoder ||
      (typeof TextEncoder !== 'undefined' ? TextEncoder : null);

    // Per-key promise chain queue.
    const queues = new Map();

    function enqueue(key, task) {
      const previous = queues.get(key) || Promise.resolve();
      const run = previous.then(task, task);
      const tail = run.then(
        () => undefined,
        () => undefined
      );
      queues.set(key, tail);
      tail.then(() => {
        if (queues.get(key) === tail) {
          queues.delete(key);
        }
      });
      return run;
    }

    async function readRaw(key) {
      const result = await callStorage(storage, 'get', key);
      if (!result || typeof result !== 'object') return null;
      if (!Object.prototype.hasOwnProperty.call(result, key)) return null;
      const value = result[key];
      return value === undefined ? null : value;
    }

    async function readValidStored(key) {
      const raw = await readRaw(key);
      if (raw === null) return null;
      const protocol = getProtocol();
      return protocol.validateRecord(raw) ? raw : null;
    }

    async function writeRaw(key, record) {
      await callStorage(storage, 'set', { [key]: record });
    }

    async function get(key) {
      if (!isValidKey(key)) {
        return errorResult(new Error('A non-empty string key is required'), 'INVALID_KEY');
      }
      try {
        const raw = await readRaw(key);
        if (raw === null) {
          return { status: 'ok', record: null };
        }
        const protocol = getProtocol();
        if (!protocol.validateRecord(raw)) {
          // Corrupt or future-schema records are treated as absent.
          return { status: 'ok', record: null };
        }
        return { status: 'ok', record: raw };
      } catch (error) {
        return errorResult(error);
      }
    }

    async function save(key, record, saveOptions) {
      if (!isValidKey(key)) {
        return errorResult(new Error('A non-empty string key is required'), 'INVALID_KEY');
      }
      const saveOpts = saveOptions && typeof saveOptions === 'object' ? saveOptions : {};
      const baseEpoch = saveOpts.baseEpoch;
      return enqueue(key, async () => {
        try {
          const protocol = getProtocol();
          const validation = protocol.validateRecordDetailed(record);
          if (!validation.ok) {
            return errorResult(
              new Error('Invalid record: ' + validation.errors.join('; ')),
              'INVALID_RECORD'
            );
          }

          const stored = await readValidStored(key);
          if (stored) {
            if (baseEpoch !== undefined && stored.epoch !== baseEpoch) {
              return { status: 'conflict', record: stored };
            }
            if (record.epoch < stored.epoch) {
              return { status: 'conflict', record: stored };
            }
            if (protocol.isTombstone(stored) && record.epoch <= stored.epoch) {
              return { status: 'conflict', record: stored };
            }
          }

          const nextRecord = cloneValue(record);
          await writeRaw(key, nextRecord);
          return { status: 'ok', record: nextRecord };
        } catch (error) {
          return errorResult(error);
        }
      });
    }

    async function mutateStored(key, mutationOptions, mutate) {
      if (!isValidKey(key)) {
        return errorResult(new Error('A non-empty string key is required'), 'INVALID_KEY');
      }
      const opOpts = mutationOptions && typeof mutationOptions === 'object'
        ? mutationOptions
        : {};
      const baseEpoch = opOpts.baseEpoch;
      return enqueue(key, async () => {
        try {
          const protocol = getProtocol();
          const stored = await readValidStored(key);
          if (!stored) {
            return errorResult(
              new Error(`No draft record found for key "${key}"`),
              'NOT_FOUND'
            );
          }
          if (baseEpoch !== undefined && stored.epoch !== baseEpoch) {
            return { status: 'conflict', record: stored };
          }

          let updated;
          try {
            updated = mutate(protocol, stored, opOpts);
          } catch (error) {
            if (error && error.code === 'TOMBSTONE') {
              return { status: 'conflict', record: stored };
            }
            throw error;
          }

          await writeRaw(key, updated);
          return { status: 'ok', record: updated };
        } catch (error) {
          return errorResult(error);
        }
      });
    }

    function markApplied(key, appliedOptions) {
      const opts = appliedOptions && typeof appliedOptions === 'object'
        ? appliedOptions
        : {};
      return mutateStored(key, opts, (protocol, stored) =>
        protocol.markApplied(stored, {
          outputHash: opts.outputHash,
          outputLength: opts.outputLength,
          editorRevision: opts.editorRevision,
          now: nowFn()
        })
      );
    }

    function markPosted(key, postedOptions) {
      return mutateStored(key, postedOptions, (protocol, stored) =>
        protocol.markPosted(stored, { now: nowFn() })
      );
    }

    function markDiscarded(key, discardedOptions) {
      return mutateStored(key, discardedOptions, (protocol, stored) =>
        protocol.markDiscarded(stored, { now: nowFn() })
      );
    }

    async function fingerprint(text) {
      if (typeof text !== 'string') {
        throw new Error('fingerprint requires a string');
      }
      if (subtleCrypto && typeof subtleCrypto.digest === 'function' && TextEncoderCtor) {
        const bytes = new TextEncoderCtor().encode(text);
        const digest = await subtleCrypto.digest('SHA-256', bytes);
        const view = digest instanceof Uint8Array ? digest : new Uint8Array(digest);
        return bytesToHex(view);
      }
      return fallbackHash(text);
    }

    async function clearAll() {
      return enqueue('__clearAll__', async () => {
        try {
          const protocol = getProtocol();
          const result = await callStorage(storage, 'get', null);
          const keys = result && typeof result === 'object'
            ? Object.keys(result).filter((key) => key.indexOf(protocol.KEY_PREFIX) === 0)
            : [];
          if (keys.length === 0) {
            return { status: 'ok', removed: 0 };
          }
          await callStorage(storage, 'remove', keys);
          return { status: 'ok', removed: keys.length };
        } catch (error) {
          return errorResult(error);
        }
      });
    }

    return {
      get,
      save,
      markApplied,
      markPosted,
      markDiscarded,
      fingerprint,
      clearAll
    };
  }

  function resolveMessageKey(protocol, message) {
    if (typeof message.key === 'string' && message.key.length > 0) {
      return message.key;
    }
    if (message.identity) {
      try {
        return protocol.makeKey(message.identity);
      } catch (_error) {
        return '';
      }
    }
    return '';
  }

  function dispatchMessage(repo, message) {
    const protocol = getProtocol();
    switch (message.action) {
      case ACTIONS.GET:
        return repo.get(resolveMessageKey(protocol, message));
      case ACTIONS.SAVE:
        return repo.save(resolveMessageKey(protocol, message), message.record, {
          baseEpoch: message.baseEpoch
        });
      case ACTIONS.APPLIED:
        return repo.markApplied(resolveMessageKey(protocol, message), {
          baseEpoch: message.baseEpoch,
          outputHash: message.outputHash,
          outputLength: message.outputLength,
          editorRevision: message.editorRevision
        });
      case ACTIONS.POSTED:
        return repo.markPosted(resolveMessageKey(protocol, message), {
          baseEpoch: message.baseEpoch
        });
      case ACTIONS.DISCARDED:
        return repo.markDiscarded(resolveMessageKey(protocol, message), {
          baseEpoch: message.baseEpoch
        });
      case ACTIONS.FINGERPRINT:
        return Promise.resolve(repo.fingerprint(message.text)).then((hash) => ({
          status: 'ok',
          fingerprint: hash
        }));
      case ACTIONS.CLEAR_ALL:
        return repo.clearAll();
      default:
        return undefined;
    }
  }

  /**
   * Create a chrome.runtime.onMessage-compatible handler for draft actions.
   * Returns undefined (and does not respond) for non-draft messages.
   */
  function createMessageHandler(repo) {
    if (!repo) {
      throw new Error('createMessageHandler requires a repository');
    }
    return function handleDraftMessage(message, sender, sendResponse) {
      if (!message || typeof message.action !== 'string' || !ACTION_SET.has(message.action)) {
        return undefined;
      }
      const respond = typeof sendResponse === 'function' ? sendResponse : () => {};
      Promise.resolve()
        .then(() => dispatchMessage(repo, message))
        .then((result) => {
          respond(result);
        })
        .catch((error) => {
          respond(errorResult(error));
        });
      return true;
    };
  }

  let defaultRepo = null;

  function handleMessage(message, sender, sendResponse) {
    if (!defaultRepo) {
      defaultRepo = create();
    }
    return createMessageHandler(defaultRepo)(message, sender, sendResponse);
  }

  function isDraftMessage(message) {
    return Boolean(
      message &&
      typeof message.action === 'string' &&
      ACTION_SET.has(message.action)
    );
  }

  const api = {
    ACTIONS,
    GET: ACTIONS.GET,
    SAVE: ACTIONS.SAVE,
    APPLIED: ACTIONS.APPLIED,
    POSTED: ACTIONS.POSTED,
    DISCARDED: ACTIONS.DISCARDED,
    FINGERPRINT: ACTIONS.FINGERPRINT,
    CLEAR_ALL: ACTIONS.CLEAR_ALL,
    create,
    createMessageHandler,
    handleMessage,
    isDraftMessage
  };

  root.MdSnDraftRepository = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
