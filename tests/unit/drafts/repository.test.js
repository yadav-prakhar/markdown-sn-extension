import { describe, it, expect, beforeEach, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { loadSource } from '../../setup/load-source.js';

const IDENTITY = {
  origin: 'https://acme.service-now.com',
  table: 'incident',
  recordType: 'incident',
  recordId: 'abc123',
  field: 'work_notes'
};

const IDENTITY_2 = { ...IDENTITY, recordId: 'xyz789' };

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function readKeys(data, keys) {
  const result = {};
  if (keys === null || keys === undefined) {
    for (const [key, value] of data.entries()) result[key] = clone(value);
  } else if (typeof keys === 'string') {
    if (data.has(keys)) result[keys] = clone(data.get(keys));
  } else if (Array.isArray(keys)) {
    for (const key of keys) if (data.has(key)) result[key] = clone(data.get(key));
  } else if (keys && typeof keys === 'object') {
    for (const [key, def] of Object.entries(keys)) {
      result[key] = data.has(key) ? clone(data.get(key)) : clone(def);
    }
  }
  return result;
}

function createCallbackStorage() {
  const data = new Map();
  return {
    data,
    get: vi.fn((keys, cb) => {
      cb(readKeys(data, keys));
    }),
    set: vi.fn((items, cb) => {
      for (const [key, value] of Object.entries(items)) data.set(key, clone(value));
      cb();
    }),
    remove: vi.fn((keys, cb) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) data.delete(key);
      cb();
    })
  };
}

function createPromiseStorage() {
  const data = new Map();
  return {
    data,
    get: vi.fn((keys) => Promise.resolve(readKeys(data, keys))),
    set: vi.fn((items) => {
      for (const [key, value] of Object.entries(items)) data.set(key, clone(value));
      return Promise.resolve();
    }),
    remove: vi.fn((keys) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) data.delete(key);
      return Promise.resolve();
    })
  };
}

function createDelayedStorage(log, options = {}) {
  const data = new Map();
  const delay = options.delay ?? 5;
  return {
    data,
    get: vi.fn((keys) => {
      log.push('get');
      return new Promise((resolve) => {
        setTimeout(() => resolve(readKeys(data, keys)), delay);
      });
    }),
    set: vi.fn((items) => {
      log.push('set');
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (options.failSet) {
            reject(options.failSet);
            return;
          }
          for (const [key, value] of Object.entries(items)) data.set(key, clone(value));
          resolve();
        }, delay);
      });
    }),
    remove: vi.fn((keys) => {
      log.push('remove');
      return new Promise((resolve) => {
        setTimeout(() => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const key of list) data.delete(key);
          resolve();
        }, delay);
      });
    })
  };
}

describe('Draft Repository', () => {
  let P;
  let R;

  beforeEach(() => {
    delete globalThis.MdSnDraftProtocol;
    delete globalThis.MdSnDraftRepository;
    loadSource('shared/draft-protocol.js');
    loadSource('background/draft-repository.js');
    P = globalThis.MdSnDraftProtocol;
    R = globalThis.MdSnDraftRepository;
  });

  function freshRecord(identity = IDENTITY, overrides = {}) {
    return P.createRecord(identity, {
      content: '# Draft',
      selection: { start: 0, end: 7 },
      writerId: 'writer-1',
      now: 100,
      ...overrides
    });
  }

  describe('constants and exports', () => {
    it('exposes action names and factory functions', () => {
      expect(R.ACTIONS).toEqual({
        GET: 'mdsn.draft.get',
        SAVE: 'mdsn.draft.save',
        APPLIED: 'mdsn.draft.applied',
        POSTED: 'mdsn.draft.posted',
        DISCARDED: 'mdsn.draft.discarded',
        FINGERPRINT: 'mdsn.draft.fingerprint',
        CLEAR_ALL: 'mdsn.draft.clearAll'
      });
      expect(R.GET).toBe('mdsn.draft.get');
      expect(R.SAVE).toBe('mdsn.draft.save');
      expect(R.APPLIED).toBe('mdsn.draft.applied');
      expect(R.POSTED).toBe('mdsn.draft.posted');
      expect(R.DISCARDED).toBe('mdsn.draft.discarded');
      expect(R.FINGERPRINT).toBe('mdsn.draft.fingerprint');
      expect(typeof R.create).toBe('function');
      expect(typeof R.createMessageHandler).toBe('function');
      expect(typeof R.handleMessage).toBe('function');
    });
  });

  describe('get/save and storage validation', () => {
    it('returns ok null for missing, corrupt, or future-schema records', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);

      expect(await repo.get(key)).toEqual({ status: 'ok', record: null });

      storage.data.set(key, { broken: true });
      expect(await repo.get(key)).toEqual({ status: 'ok', record: null });

      storage.data.set(key, { ...freshRecord(), schemaVersion: 2 });
      expect(await repo.get(key)).toEqual({ status: 'ok', record: null });
    });

    it('saves and reads a record using callback-style storage', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const record = freshRecord();

      const saved = await repo.save(key, record, { baseEpoch: 1 });
      expect(saved).toEqual({ status: 'ok', record });
      expect(storage.data.get(key)).toEqual(record);

      const fetched = await repo.get(key);
      expect(fetched).toEqual({ status: 'ok', record });
    });

    it('works with Promise-only storage implementations', async () => {
      const storage = createPromiseStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const record = freshRecord();

      expect((await repo.save(key, record)).status).toBe('ok');
      expect((await repo.get(key)).record).toEqual(record);
      expect((await repo.markApplied(key, {
        baseEpoch: 1,
        outputHash: 'h',
        outputLength: 3,
        editorRevision: 1
      })).record.state).toBe('applied');
    });

    it('rejects invalid record and invalid key', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);

      const invalid = await repo.save(key, { bogus: true });
      expect(invalid.status).toBe('error');
      expect(invalid.code).toBe('INVALID_RECORD');

      const future = await repo.save(key, { ...freshRecord(), schemaVersion: 99 });
      expect(future.status).toBe('error');

      expect((await repo.get('')).status).toBe('error');
      expect((await repo.save(null, freshRecord())).status).toBe('error');
      expect((await repo.markApplied('', {})).status).toBe('error');
    });

    it('rejects baseEpoch mismatch with conflict and old record', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const record = freshRecord();
      await repo.save(key, record);

      const conflict = await repo.save(key, freshRecord(IDENTITY, { content: 'new' }), {
        baseEpoch: 2
      });
      expect(conflict.status).toBe('conflict');
      expect(conflict.record.content).toBe('# Draft');
      expect(storage.data.get(key).content).toBe('# Draft');
    });

    it('rejects stale active save against a tombstone generation', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const record = freshRecord();
      await repo.save(key, record);
      const posted = await repo.markPosted(key, { baseEpoch: 1 });
      expect(posted.status).toBe('ok');
      expect(posted.record.epoch).toBe(2);

      // Re-saving the old epoch-1 active record (even without baseEpoch) conflicts.
      const stale = await repo.save(key, record);
      expect(stale.status).toBe('conflict');
      expect(stale.record).toEqual(posted.record);
      expect(storage.data.get(key).state).toBe('posted');

      // Active record carrying the tombstone's epoch is also stale.
      const sameEpoch = await repo.save(key, { ...record, epoch: 2 });
      expect(sameEpoch.status).toBe('conflict');
      expect(storage.data.get(key).state).toBe('posted');

      // A newer active generation (epoch 3) can be saved.
      const nextGen = await repo.save(key, {
        ...record,
        epoch: 3,
        state: 'draft',
        content: 'new generation'
      }, { baseEpoch: 2 });
      expect(nextGen.status).toBe('ok');
      expect(storage.data.get(key).content).toBe('new generation');
    });

    it('allows existing active record to be overwritten with same or newer epoch', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const record = freshRecord();
      await repo.save(key, record);

      const edited = { ...record, content: 'updated', revision: 2, updatedAt: 200 };
      expect((await repo.save(key, edited)).status).toBe('ok');
      expect((await repo.get(key)).record.content).toBe('updated');

      const lowerEpoch = { ...record, epoch: 0, revision: 3 };
      expect((await repo.save(key, lowerEpoch)).status).toBe('error');
    });

    it('rejects saving a lower epoch over an active record', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const record = freshRecord();
      await repo.save(key, { ...record, epoch: 2 });
      const stale = await repo.save(key, record);
      expect(stale.status).toBe('conflict');
      expect(stale.record.epoch).toBe(2);
    });
  });

  describe('markApplied/markPosted/markDiscarded', () => {
    it('markApplied mutates stored record with epoch check and injected clock', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage, now: () => 555 });
      const key = P.makeKey(IDENTITY);
      await repo.save(key, freshRecord());

      const conflict = await repo.markApplied(key, {
        baseEpoch: 2,
        outputHash: 'h',
        outputLength: 10,
        editorRevision: 1
      });
      expect(conflict.status).toBe('conflict');
      expect(conflict.record.state).toBe('draft');

      const applied = await repo.markApplied(key, {
        baseEpoch: 1,
        outputHash: 'hash-1',
        outputLength: 10,
        editorRevision: 1
      });
      expect(applied.status).toBe('ok');
      expect(applied.record.state).toBe('applied');
      expect(applied.record.revision).toBe(1);
      expect(applied.record.updatedAt).toBe(555);
      expect(applied.record.lastApplied).toEqual({
        outputHash: 'hash-1',
        outputLength: 10,
        editorRevision: 1,
        appliedAt: 555
      });
      expect(storage.data.get(key)).toEqual(applied.record);
    });

    it('markApplied errors when record is missing or invalid payload', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const missing = await repo.markApplied(key, {
        baseEpoch: 1,
        outputHash: 'h',
        outputLength: 1,
        editorRevision: 1
      });
      expect(missing.status).toBe('error');
      expect(missing.code).toBe('NOT_FOUND');

      await repo.save(key, freshRecord());
      const invalid = await repo.markApplied(key, {
        baseEpoch: 1,
        outputHash: '',
        outputLength: 1,
        editorRevision: 1
      });
      expect(invalid.status).toBe('error');
    });

    it('markPosted creates tombstone and rejects further mutations/conflicts', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage, now: () => 900 });
      const key = P.makeKey(IDENTITY);
      await repo.save(key, freshRecord());

      const conflict = await repo.markPosted(key, { baseEpoch: 2 });
      expect(conflict.status).toBe('conflict');
      expect(conflict.record.epoch).toBe(1);

      const posted = await repo.markPosted(key, { baseEpoch: 1 });
      expect(posted.status).toBe('ok');
      expect(posted.record).toMatchObject({
        state: 'posted',
        content: '',
        selection: { start: 0, end: 0 },
        revision: 1,
        epoch: 2,
        lastApplied: null,
        updatedAt: 900
      });

      const again = await repo.markPosted(key, { baseEpoch: 2 });
      expect(again.status).toBe('conflict');
      expect(again.record.state).toBe('posted');

      const applied = await repo.markApplied(key, {
        baseEpoch: 2,
        outputHash: 'h',
        outputLength: 1,
        editorRevision: 1
      });
      expect(applied.status).toBe('conflict');
      expect(storage.data.get(key).state).toBe('posted');
    });

    it('markDiscarded creates tombstone and enforces epoch', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage, now: 42 });
      const key = P.makeKey(IDENTITY);
      await repo.save(key, freshRecord());

      const stale = await repo.markDiscarded(key, { baseEpoch: 7 });
      expect(stale.status).toBe('conflict');

      const discarded = await repo.markDiscarded(key, { baseEpoch: 1 });
      expect(discarded.status).toBe('ok');
      expect(discarded.record).toMatchObject({
        state: 'discarded',
        content: '',
        selection: { start: 0, end: 0 },
        revision: 1,
        epoch: 2,
        lastApplied: null,
        updatedAt: 42
      });
      expect(P.validateRecord(discarded.record)).toBe(true);
    });

    it('markPosted/markDiscarded error when record missing', async () => {
      const repo = R.create({ storage: createCallbackStorage() });
      const key = P.makeKey(IDENTITY);
      expect((await repo.markPosted(key, { baseEpoch: 1 })).code).toBe('NOT_FOUND');
      expect((await repo.markDiscarded(key, { baseEpoch: 1 })).code).toBe('NOT_FOUND');
    });
  });

  describe('serialization', () => {
    it('serializes concurrent mutations per key (get,set,get,set)', async () => {
      const log = [];
      const storage = createDelayedStorage(log, { delay: 5 });
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);
      const first = freshRecord(IDENTITY, { content: 'first' });
      const second = freshRecord(IDENTITY, { content: 'second' });

      const [r1, r2] = await Promise.all([
        repo.save(key, first, { baseEpoch: 1 }),
        repo.save(key, second, { baseEpoch: 1 })
      ]);
      expect(r1.status).toBe('ok');
      expect(r2.status).toBe('ok');
      expect(log).toEqual(['get', 'set', 'get', 'set']);
      expect(storage.data.get(key).content).toBe('second');
    });

    it('does not serialize across different keys', async () => {
      const log = [];
      const storage = createDelayedStorage(log, { delay: 5 });
      const repo = R.create({ storage });
      const key1 = P.makeKey(IDENTITY);
      const key2 = P.makeKey(IDENTITY_2);

      await Promise.all([
        repo.save(key1, freshRecord(IDENTITY)),
        repo.save(key2, freshRecord(IDENTITY_2))
      ]);
      expect(storage.data.get(key1).identity.recordId).toBe(IDENTITY.recordId);
      expect(storage.data.get(key2).identity.recordId).toBe(IDENTITY_2.recordId);
      // Both keys start reading before either delayed get resolves.
      expect(log.slice(0, 2)).toEqual(['get', 'get']);
    });

    it('marks applied after concurrent pending save in order', async () => {
      const log = [];
      const storage = createDelayedStorage(log, { delay: 5 });
      const repo = R.create({ storage });
      const key = P.makeKey(IDENTITY);

      const [saved, applied] = await Promise.all([
        repo.save(key, freshRecord()),
        repo.markApplied(key, {
          baseEpoch: 1,
          outputHash: 'h',
          outputLength: 4,
          editorRevision: 1
        })
      ]);
      expect(saved.status).toBe('ok');
      expect(applied.status).toBe('ok');
      expect(applied.record.state).toBe('applied');
      expect(log).toEqual(['get', 'set', 'get', 'set']);
    });
  });

  describe('fingerprint', () => {
    it('returns deterministic SHA-256 hex with subtle crypto', async () => {
      const repo = R.create({
        storage: createCallbackStorage(),
        subtleCrypto: webcrypto.subtle
      });
      const hash = await repo.fingerprint('hello');
      expect(hash).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
      expect(await repo.fingerprint('hello')).toBe(hash);
      expect(await repo.fingerprint('hello!')).not.toBe(hash);
    });

    it('uses deterministic fallback hash when subtle crypto is unavailable', async () => {
      const repo = R.create({
        storage: createCallbackStorage(),
        subtleCrypto: null
      });
      const hash = await repo.fingerprint('hello');
      expect(hash.startsWith('fallback:')).toBe(true);
      expect(await repo.fingerprint('hello')).toBe(hash);
      expect(await repo.fingerprint('different')).not.toBe(hash);
    });

    it('rejects non-string input and propagates digest errors', async () => {
      const repo = R.create({
        storage: createCallbackStorage(),
        subtleCrypto: webcrypto.subtle
      });
      await expect(repo.fingerprint(42)).rejects.toThrow(/string/i);

      const failing = R.create({
        storage: createCallbackStorage(),
        subtleCrypto: { digest: vi.fn(() => Promise.reject(new Error('digest failed'))) }
      });
      await expect(failing.fingerprint('x')).rejects.toThrow('digest failed');
    });
  });

  describe('error paths', () => {
    it('returns error status when storage.set rejects (quota)', async () => {
      const log = [];
      const storage = createDelayedStorage(log, {
        delay: 1,
        failSet: new Error('QUOTA_BYTES quota exceeded')
      });
      const repo = R.create({ storage });
      const result = await repo.save(P.makeKey(IDENTITY), freshRecord());
      expect(result.status).toBe('error');
      expect(result.error).toContain('QUOTA_BYTES');
    });

    it('returns error status when storage.set throws synchronously', async () => {
      const storage = createCallbackStorage();
      storage.set.mockImplementation(() => {
        throw new Error('storage unavailable');
      });
      const repo = R.create({ storage });
      const result = await repo.save(P.makeKey(IDENTITY), freshRecord());
      expect(result).toEqual({ status: 'error', error: 'storage unavailable' });
    });

    it('returns error status when storage.get rejects', async () => {
      const storage = createPromiseStorage();
      storage.get.mockImplementation(() => Promise.reject(new Error('get failed')));
      const repo = R.create({ storage });
      const result = await repo.get(P.makeKey(IDENTITY));
      expect(result.status).toBe('error');
      expect(result.error).toBe('get failed');
    });

    it('returns error if chrome runtime.lastError is set during callback', async () => {
      const storage = createCallbackStorage();
      storage.get.mockImplementation((keys, cb) => {
        globalThis.chrome.runtime.lastError = { message: 'Quota exceeded' };
        cb({});
        globalThis.chrome.runtime.lastError = null;
      });
      const repo = R.create({ storage });
      const result = await repo.get(P.makeKey(IDENTITY));
      expect(result.status).toBe('error');
      expect(result.error).toContain('Quota exceeded');
    });
  });

  describe('clearAll', () => {
    it('removes only draft-prefixed keys and reports count', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      const key1 = P.makeKey(IDENTITY);
      const key2 = P.makeKey(IDENTITY_2);
      await repo.save(key1, freshRecord(IDENTITY));
      await repo.save(key2, freshRecord(IDENTITY_2));
      storage.data.set('customAlertTypes', { note: {} });
      storage.data.set('mdsn.drafts.v1.other', { arbitrary: true });

      const result = await repo.clearAll();
      expect(result).toEqual({ status: 'ok', removed: 3 });
      expect(storage.data.has(key1)).toBe(false);
      expect(storage.data.has(key2)).toBe(false);
      expect(storage.data.has('mdsn.drafts.v1.other')).toBe(false);
      expect(storage.data.has('customAlertTypes')).toBe(true);
    });

    it('returns removed 0 when nothing matches and errors on storage failure', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({ storage });
      expect(await repo.clearAll()).toEqual({ status: 'ok', removed: 0 });

      storage.get.mockImplementation(() => Promise.reject(new Error('boom')));
      const failed = await repo.clearAll();
      expect(failed.status).toBe('error');
      expect(failed.error).toBe('boom');
    });
  });

  describe('message handler', () => {
    function callHandler(handler, message) {
      return new Promise((resolve) => {
        const returned = handler(message, {}, resolve);
        if (returned === undefined) resolve(undefined);
      });
    }

    it('routes all draft message actions through createMessageHandler', async () => {
      const storage = createCallbackStorage();
      const repo = R.create({
        storage,
        now: () => 1000,
        subtleCrypto: null
      });
      const handler = R.createMessageHandler(repo);
      const key = P.makeKey(IDENTITY);
      const record = freshRecord(IDENTITY, { content: 'via message' });

      expect(await callHandler(handler, { action: R.GET, key })).toEqual({
        status: 'ok',
        record: null
      });
      const saved = await callHandler(handler, { action: R.SAVE, key, record, baseEpoch: 1 });
      expect(saved.status).toBe('ok');
      expect(saved.record.content).toBe('via message');

      const fetched = await callHandler(handler, { action: R.GET, key });
      expect(fetched.record.content).toBe('via message');

      const applied = await callHandler(handler, {
        action: R.APPLIED,
        key,
        baseEpoch: 1,
        outputHash: 'h',
        outputLength: 3,
        editorRevision: 1
      });
      expect(applied.status).toBe('ok');
      expect(applied.record.state).toBe('applied');

      const fingerprint = await callHandler(handler, {
        action: R.FINGERPRINT,
        text: 'hello'
      });
      expect(fingerprint.status).toBe('ok');
      expect(fingerprint.fingerprint.startsWith('fallback:')).toBe(true);

      const posted = await callHandler(handler, { action: R.POSTED, key, baseEpoch: 1 });
      expect(posted.status).toBe('ok');
      expect(posted.record.state).toBe('posted');

      const cleared = await callHandler(handler, { action: R.CLEAR_ALL });
      expect(cleared).toEqual({ status: 'ok', removed: 1 });

      const key2 = P.makeKey(IDENTITY_2);
      await callHandler(handler, {
        action: R.SAVE,
        identity: IDENTITY_2,
        record: freshRecord(IDENTITY_2)
      });
      const discarded = await callHandler(handler, {
        action: R.DISCARDED,
        key: key2,
        baseEpoch: 1
      });
      expect(discarded.status).toBe('ok');
      expect(discarded.record.state).toBe('discarded');
    });

    it('returns true for recognized actions and responds asynchronously', async () => {
      const repo = {
        get: vi.fn(async (key) => ({ status: 'ok', record: null, key }))
      };
      const handler = R.createMessageHandler(repo);
      const sendResponse = vi.fn();
      const returned = handler({ action: R.GET, key: 'k' }, {}, sendResponse);
      expect(returned).toBe(true);
      expect(sendResponse).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(sendResponse).toHaveBeenCalledWith({ status: 'ok', record: null, key: 'k' });
    });

    it('ignores unknown/non-draft messages without responding', () => {
      const repo = R.create({ storage: createCallbackStorage() });
      const handler = R.createMessageHandler(repo);
      const sendResponse = vi.fn();
      expect(handler({ action: 'convert', text: 'x' }, {}, sendResponse)).toBeUndefined();
      expect(handler(null, {}, sendResponse)).toBeUndefined();
      expect(handler({}, {}, sendResponse)).toBeUndefined();
      expect(sendResponse).not.toHaveBeenCalled();
      expect(R.isDraftMessage({ action: R.GET })).toBe(true);
      expect(R.isDraftMessage({ action: 'convert' })).toBe(false);
    });

    it('returns an error response for invalid key or handler errors', async () => {
      const repo = R.create({ storage: createCallbackStorage() });
      const handler = R.createMessageHandler(repo);
      const invalid = await callHandler(handler, { action: R.GET, key: '' });
      expect(invalid.status).toBe('error');
      expect(invalid.code).toBe('INVALID_KEY');
    });

    it('default handleMessage uses chrome.storage.local', async () => {
      const key = P.makeKey(IDENTITY);
      const initial = await callHandler(R.handleMessage, { action: R.GET, key });
      expect(initial).toEqual({ status: 'ok', record: null });

      const record = freshRecord();
      const saved = await callHandler(R.handleMessage, {
        action: R.SAVE,
        key,
        record,
        baseEpoch: 1
      });
      expect(saved.status).toBe('ok');
      const fetched = await callHandler(R.handleMessage, { action: R.GET, key });
      expect(fetched.record.content).toBe('# Draft');
    });
  });
});
