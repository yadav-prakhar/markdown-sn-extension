import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

const IDENTITY = {
  origin: 'https://acme.service-now.com',
  table: 'incident',
  recordType: 'incident',
  recordId: '9f8e7d6c5b4a',
  field: 'work_notes'
};

describe('Draft Protocol', () => {
  let P;

  beforeEach(() => {
    delete globalThis.MdSnDraftProtocol;
    loadSource('shared/draft-protocol.js');
    P = globalThis.MdSnDraftProtocol;
  });

  describe('constants', () => {
    it('exports schema version, key prefix, and states', () => {
      expect(P.SCHEMA_VERSION).toBe(1);
      expect(P.KEY_PREFIX).toBe('mdsn.drafts.v1.');
      expect(P.STATES).toEqual({
        DRAFT: 'draft',
        APPLIED: 'applied',
        POSTED: 'posted',
        DISCARDED: 'discarded'
      });
    });
  });

  describe('makeKey', () => {
    it('builds a stable key with five encoded components', () => {
      const key = P.makeKey(IDENTITY);
      const expectedParts = [
        IDENTITY.origin,
        IDENTITY.table,
        IDENTITY.recordType,
        IDENTITY.recordId,
        IDENTITY.field
      ].map(encodeURIComponent);
      expect(key).toBe(P.KEY_PREFIX + expectedParts.join('.'));
      expect(key).toBe(P.makeKey({ ...IDENTITY }));
      // Property order does not matter.
      expect(P.makeKey({
        field: IDENTITY.field,
        recordId: IDENTITY.recordId,
        recordType: IDENTITY.recordType,
        table: IDENTITY.table,
        origin: IDENTITY.origin
      })).toBe(key);
    });

    it('encodes special characters', () => {
      const key = P.makeKey({
        origin: 'https://x.service-now.com',
        table: 'incident',
        recordType: 'incident',
        recordId: 'a/b c?d',
        field: 'work_notes'
      });
      expect(key).toContain(encodeURIComponent('a/b c?d'));
      expect(key.split('.').length).toBeGreaterThanOrEqual(5);
    });

    it('produces distinct keys for each differing identity field', () => {
      const base = P.makeKey(IDENTITY);
      for (const field of ['origin', 'table', 'recordType', 'recordId', 'field']) {
        const variant = { ...IDENTITY, [field]: IDENTITY[field] + '-other' };
        expect(P.makeKey(variant)).not.toBe(base);
      }
    });

    it('throws for missing or blank identity fields', () => {
      for (const field of ['origin', 'table', 'recordType', 'recordId', 'field']) {
        const identity = { ...IDENTITY };
        delete identity[field];
        expect(() => P.makeKey(identity)).toThrow();
        expect(() => P.makeKey({ ...IDENTITY, [field]: '   ' })).toThrow();
      }
      expect(() => P.makeKey(null)).toThrow();
    });
  });

  describe('createRecord', () => {
    it('creates a valid draft record with schema defaults', () => {
      const record = P.createRecord(IDENTITY, {
        content: '# Hello',
        selection: { start: 2, end: 5 },
        writerId: 'writer-1',
        now: 1234
      });
      expect(record).toEqual({
        schemaVersion: 1,
        identity: { ...IDENTITY },
        state: 'draft',
        content: '# Hello',
        selection: { start: 2, end: 5 },
        revision: 1,
        epoch: 1,
        writerId: 'writer-1',
        createdAt: 1234,
        updatedAt: 1234,
        lastApplied: null
      });
      expect(P.validateRecord(record)).toBe(true);
      expect(P.validateRecordDetailed(record)).toEqual({ ok: true, errors: [] });
    });

    it('defaults content, selection, writerId, and now', () => {
      const before = Date.now();
      const record = P.createRecord(IDENTITY, {});
      const after = Date.now();
      expect(record.content).toBe('');
      expect(record.selection).toEqual({ start: 0, end: 0 });
      expect(record.writerId).toBe('');
      expect(record.createdAt).toBeGreaterThanOrEqual(before);
      expect(record.createdAt).toBeLessThanOrEqual(after);
      expect(record.updatedAt).toBe(record.createdAt);
    });

    it('normalizes selection ordering and non-negative ints', () => {
      const record = P.createRecord(IDENTITY, {
        content: 'x',
        selection: { start: 9, end: 3 },
        writerId: 'w',
        now: 1
      });
      expect(record.selection).toEqual({ start: 3, end: 9 });
    });

    it('normalizes identity strings by trimming and clones the identity object', () => {
      const raw = { ...IDENTITY, recordId: '  abc  ' };
      const record = P.createRecord(raw, {
        content: 'x',
        selection: { start: 0, end: 0 },
        writerId: 'w',
        now: 1
      });
      expect(record.identity.recordId).toBe('abc');
      record.identity.table = 'changed';
      expect(raw.table).toBe('incident');
    });

    it('rejects invalid identities and non-string content', () => {
      expect(() => P.createRecord({ ...IDENTITY, table: '' }, {})).toThrow();
      expect(() => P.createRecord(IDENTITY, { content: 42 })).toThrow();
    });
  });

  describe('validateRecord', () => {
    function validRecord() {
      return P.createRecord(IDENTITY, {
        content: 'hello',
        selection: { start: 0, end: 5 },
        writerId: 'w',
        now: 100
      });
    }

    it('rejects null, primitives, arrays, and corrupt shapes', () => {
      expect(P.validateRecord(null)).toBe(false);
      expect(P.validateRecord(undefined)).toBe(false);
      expect(P.validateRecord('x')).toBe(false);
      expect(P.validateRecord([])).toBe(false);
      expect(P.validateRecord({})).toBe(false);

      const badState = { ...validRecord(), state: 'bogus' };
      expect(P.validateRecord(badState)).toBe(false);

      const badIdentity = { ...validRecord(), identity: { ...IDENTITY, origin: '' } };
      expect(P.validateRecord(badIdentity)).toBe(false);

      const badSelection = { ...validRecord(), selection: { start: 5, end: 2 } };
      expect(P.validateRecord(badSelection)).toBe(false);

      const badRevision = { ...validRecord(), revision: 0 };
      expect(P.validateRecord(badRevision)).toBe(false);

      const badEpoch = { ...validRecord(), epoch: -1 };
      expect(P.validateRecord(badEpoch)).toBe(false);

      const badTime = { ...validRecord(), updatedAt: 'now' };
      expect(P.validateRecord(badTime)).toBe(false);
    });

    it('rejects future/unknown schema versions', () => {
      const future = { ...validRecord(), schemaVersion: 2 };
      expect(P.validateRecord(future)).toBe(false);
      const detailed = P.validateRecordDetailed(future);
      expect(detailed.ok).toBe(false);
      expect(detailed.errors.join(' ')).toMatch(/schemaVersion/i);
    });

    it('rejects invalid lastApplied and tombstone invariants', () => {
      const badApplied = {
        ...validRecord(),
        lastApplied: { outputHash: 123, outputLength: -1 }
      };
      expect(P.validateRecord(badApplied)).toBe(false);

      const badTombstone = {
        ...validRecord(),
        state: 'posted',
        content: 'still here',
        selection: { start: 0, end: 0 },
        lastApplied: null
      };
      expect(P.validateRecord(badTombstone)).toBe(false);
    });

    it('exposes errors from validateRecordDetailed', () => {
      const result = P.validateRecordDetailed({});
      expect(result.ok).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });
  });

  describe('transitions', () => {
    function draft(now = 100) {
      return P.createRecord(IDENTITY, {
        content: '# Draft',
        selection: { start: 0, end: 7 },
        writerId: 'writer-1',
        now
      });
    }

    it('markEdited increments revision, sets state draft, preserves createdAt/epoch/lastApplied', () => {
      const applied = P.markApplied(P.markEdited(draft(100), {
        content: '# Edited',
        selection: { start: 1, end: 2 },
        writerId: 'writer-2',
        now: 200
      }), {
        outputHash: 'hash-a',
        outputLength: 20,
        editorRevision: 2,
        now: 300
      });
      expect(applied.state).toBe('applied');
      const original = { ...applied };
      const edited = P.markEdited(applied, {
        content: '# Edited again',
        selection: { start: 3, end: 4 },
        writerId: 'writer-3',
        now: 400
      });
      expect(edited).toEqual({
        schemaVersion: 1,
        identity: { ...IDENTITY },
        state: 'draft',
        content: '# Edited again',
        selection: { start: 3, end: 4 },
        revision: 3,
        epoch: 1,
        writerId: 'writer-3',
        createdAt: 100,
        updatedAt: 400,
        lastApplied: {
          outputHash: 'hash-a',
          outputLength: 20,
          editorRevision: 2,
          appliedAt: 300
        }
      });
      // Original record is not mutated.
      expect(applied).toEqual(original);
    });

    it('markApplied sets state applied, keeps revision, writes lastApplied', () => {
      const record = P.markEdited(draft(100), {
        content: '# Draft 2',
        selection: { start: 0, end: 4 },
        writerId: 'writer-1',
        now: 150
      });
      const applied = P.markApplied(record, {
        outputHash: 'abc123',
        outputLength: 99,
        editorRevision: 2,
        now: 250
      });
      expect(applied.state).toBe('applied');
      expect(applied.revision).toBe(record.revision);
      expect(applied.updatedAt).toBe(250);
      expect(applied.createdAt).toBe(100);
      expect(applied.content).toBe('# Draft 2');
      expect(applied.lastApplied).toEqual({
        outputHash: 'abc123',
        outputLength: 99,
        editorRevision: 2,
        appliedAt: 250
      });
      expect(P.validateRecord(applied)).toBe(true);
    });

    it('markApplied accepts output into an already applied record', () => {
      const once = P.markApplied(draft(), {
        outputHash: 'h1',
        outputLength: 10,
        editorRevision: 1,
        now: 200
      });
      const twice = P.markApplied(once, {
        outputHash: 'h2',
        outputLength: 12,
        editorRevision: 1,
        now: 300
      });
      expect(twice.state).toBe('applied');
      expect(twice.lastApplied.outputHash).toBe('h2');
    });

    it('markPosted creates a posted tombstone and bumps epoch', () => {
      const applied = P.markApplied(draft(100), {
        outputHash: 'h',
        outputLength: 5,
        editorRevision: 1,
        now: 200
      });
      const posted = P.markPosted(applied, { now: 500 });
      expect(posted).toEqual({
        schemaVersion: 1,
        identity: { ...IDENTITY },
        state: 'posted',
        content: '',
        selection: { start: 0, end: 0 },
        revision: applied.revision,
        epoch: applied.epoch + 1,
        writerId: applied.writerId,
        createdAt: 100,
        updatedAt: 500,
        lastApplied: null
      });
      expect(P.validateRecord(posted)).toBe(true);
    });

    it('markDiscarded creates a discarded tombstone and bumps epoch', () => {
      const edited = P.markEdited(draft(100), {
        content: 'changed',
        selection: { start: 0, end: 1 },
        writerId: 'w',
        now: 150
      });
      const discarded = P.markDiscarded(edited, { now: 600 });
      expect(discarded.state).toBe('discarded');
      expect(discarded.content).toBe('');
      expect(discarded.selection).toEqual({ start: 0, end: 0 });
      expect(discarded.lastApplied).toBeNull();
      expect(discarded.epoch).toBe(2);
      expect(discarded.revision).toBe(edited.revision);
      expect(discarded.createdAt).toBe(100);
      expect(discarded.updatedAt).toBe(600);
      expect(P.validateRecord(discarded)).toBe(true);
    });

    it('rejects mutations of tombstones (stale generation)', () => {
      const posted = P.markPosted(draft(), { now: 200 });
      const discarded = P.markDiscarded(draft(), { now: 200 });
      for (const tombstone of [posted, discarded]) {
        expect(() => P.markEdited(tombstone, {
          content: 'x',
          selection: { start: 0, end: 1 },
          writerId: 'w',
          now: 300
        })).toThrow(/tombstone/i);
        expect(() => P.markApplied(tombstone, {
          outputHash: 'h',
          outputLength: 1,
          editorRevision: 1,
          now: 300
        })).toThrow(/tombstone/i);
        expect(() => P.markPosted(tombstone, { now: 300 })).toThrow(/tombstone/i);
        expect(() => P.markDiscarded(tombstone, { now: 300 })).toThrow(/tombstone/i);
      }
    });

    it('rejects transitions on invalid records and invalid apply payloads', () => {
      expect(() => P.markEdited({}, { content: 'x', now: 1 })).toThrow();
      expect(() => P.markEdited(draft(), { content: 7, now: 1 })).toThrow();
      expect(() => P.markApplied(draft(), {
        outputHash: '',
        outputLength: 1,
        editorRevision: 1,
        now: 1
      })).toThrow();
      expect(() => P.markApplied(draft(), {
        outputHash: 'h',
        outputLength: -1,
        editorRevision: 1,
        now: 1
      })).toThrow();
    });
  });

  describe('decideRestore', () => {
    const FIELD = '# Draft';

    function makeRecord(state, overrides = {}) {
      let record = P.createRecord(IDENTITY, {
        content: FIELD,
        selection: { start: 0, end: FIELD.length },
        writerId: 'writer-1',
        now: 100
      });
      if (state === 'applied') {
        record = P.markApplied(record, {
          outputHash: 'hash-1',
          outputLength: 12,
          editorRevision: 1,
          now: 200
        });
      } else if (state === 'posted') {
        record = P.markPosted(record, { now: 200 });
      } else if (state === 'discarded') {
        record = P.markDiscarded(record, { now: 200 });
      }
      return { ...record, ...overrides };
    }

    it('uses field when record is null/corrupt/future schema', () => {
      expect(P.decideRestore({ record: null, fieldValue: FIELD })).toEqual({
        action: 'use-field',
        content: FIELD
      });
      expect(P.decideRestore({ record: null, fieldValue: '' })).toEqual({
        action: 'use-field',
        content: ''
      });
      expect(P.decideRestore({ record: { ...makeRecord('draft'), schemaVersion: 99 }, fieldValue: 'field' })).toEqual({
        action: 'use-field',
        content: 'field'
      });
      expect(P.decideRestore({ record: { broken: true }, fieldValue: 'field' })).toEqual({
        action: 'use-field',
        content: 'field'
      });
    });

    it('tombstones: empty field starts empty; nonempty field is a new note', () => {
      for (const state of ['posted', 'discarded']) {
        const record = makeRecord(state);
        expect(P.decideRestore({ record, fieldValue: '' })).toEqual({
          action: 'start-empty'
        });
        expect(P.decideRestore({ record, fieldValue: '   ' })).toEqual({
          action: 'start-empty'
        });
        expect(P.decideRestore({ record, fieldValue: 'new note' })).toEqual({
          action: 'use-field',
          content: 'new note',
          reason: 'new-note-after-tombstone'
        });
      }
    });

    it('active records with empty or whitespace-only content are treated as absent', () => {
      for (const state of ['draft', 'applied']) {
        for (const content of ['', '   \n\t ']) {
          const record = makeRecord(state, { content });
          expect(P.decideRestore({ record, fieldValue: 'field text' })).toEqual({
            action: 'use-field',
            content: 'field text'
          });
        }
      }
    });

    it('active record with empty field restores draft or applied', () => {
      const draft = makeRecord('draft');
      expect(P.decideRestore({ record: draft, fieldValue: '' })).toEqual({
        action: 'restore-draft',
        content: FIELD
      });
      const applied = makeRecord('applied');
      expect(P.decideRestore({ record: applied, fieldValue: '' })).toEqual({
        action: 'restore-applied',
        content: FIELD
      });
      // Whitespace-only field counts as empty.
      expect(P.decideRestore({ record: draft, fieldValue: '   ' })).toEqual({
        action: 'restore-draft',
        content: FIELD
      });
    });

    it('fieldMatchesRaw restores the draft regardless of field comparison', () => {
      const draft = makeRecord('draft');
      expect(P.decideRestore({
        record: draft,
        fieldValue: FIELD,
        fieldMatchesRaw: true
      })).toEqual({ action: 'restore-draft', content: FIELD });

      const applied = makeRecord('applied');
      expect(P.decideRestore({
        record: applied,
        fieldValue: FIELD,
        fieldMatchesRaw: true
      })).toEqual({ action: 'restore-applied', content: FIELD });

      // Raw match wins even if applied output also matches.
      expect(P.decideRestore({
        record: applied,
        fieldValue: FIELD,
        fieldMatchesRaw: true,
        fieldMatchesApplied: true
      })).toEqual({ action: 'restore-applied', content: FIELD });
    });

    it('applied record with field matching applied output restores applied', () => {
      const applied = makeRecord('applied');
      expect(P.decideRestore({
        record: applied,
        fieldValue: '<p>converted</p>',
        fieldMatchesApplied: true
      })).toEqual({ action: 'restore-applied', content: FIELD });
    });

    it('newer edit after apply restores newer draft when field still matches applied', () => {
      const applied = makeRecord('applied');
      const newer = P.markEdited(applied, {
        content: '# Newer edit',
        selection: { start: 0, end: 5 },
        writerId: 'writer-1',
        now: 300
      });
      expect(newer.state).toBe('draft');
      expect(newer.lastApplied).not.toBeNull();
      expect(P.decideRestore({
        record: newer,
        fieldValue: '<p>old applied output</p>',
        fieldMatchesApplied: true,
        fieldMatchesRaw: false
      })).toEqual({
        action: 'restore-newer',
        content: '# Newer edit',
        reason: 'not-reapplied'
      });
    });

    it('draft with lastApplied conflicts when field matches neither raw nor applied', () => {
      const applied = makeRecord('applied');
      const newer = P.markEdited(applied, {
        content: '# Newer edit',
        selection: { start: 0, end: 1 },
        writerId: 'writer-1',
        now: 300
      });
      expect(P.decideRestore({
        record: newer,
        fieldValue: 'something else',
        fieldMatchesApplied: false,
        fieldMatchesRaw: false
      })).toEqual({
        action: 'conflict',
        saved: { content: '# Newer edit', updatedAt: 300 },
        field: 'something else'
      });
    });

    it('active record with unrelated nonempty field reports conflict', () => {
      const draft = makeRecord('draft');
      expect(P.decideRestore({
        record: draft,
        fieldValue: 'unrelated field content',
        fieldMatchesRaw: false,
        fieldMatchesApplied: false
      })).toEqual({
        action: 'conflict',
        saved: { content: FIELD, updatedAt: 100 },
        field: 'unrelated field content'
      });

      const applied = makeRecord('applied');
      expect(P.decideRestore({
        record: applied,
        fieldValue: 'different',
        fieldMatchesRaw: false,
        fieldMatchesApplied: false
      })).toEqual({
        action: 'conflict',
        saved: { content: FIELD, updatedAt: 200 },
        field: 'different'
      });
    });

    it('handles missing params object defensively', () => {
      expect(P.decideRestore()).toEqual({ action: 'use-field', content: '' });
    });
  });
});
