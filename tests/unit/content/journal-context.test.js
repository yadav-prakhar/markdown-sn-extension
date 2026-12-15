import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';
import { buildClassicActivityForm } from '../../fixtures/journal-fixtures.js';

function loc(origin, pathname, search = '') {
  return { origin, pathname, search };
}

describe('MdSnJournalContext', () => {
  let Context;
  let Adapters;

  beforeEach(() => {
    loadSource('content/journal-adapters.js');
    loadSource('content/journal-context.js');
    Context = globalThis.MdSnJournalContext;
    Adapters = globalThis.MdSnJournalAdapters;
  });

  describe('resolveIdentity - sys_id records', () => {
    it('resolves origin/table/sys_id/field with high confidence from URL params', () => {
      const { textarea } = buildClassicActivityForm({ field: 'work_notes' });
      const adapter = Adapters.createAdapter(textarea);
      const identity = Context.resolveIdentity(adapter, {
        location: loc(
          'https://acme.service-now.com',
          '/incident.do',
          '?sys_id=abc123def456&sysparm_record_target=incident&sysparm_record_rows=10&sysparm_record_list=incident_list'
        )
      });

      expect(identity).toEqual({
        origin: 'https://acme.service-now.com',
        table: 'incident',
        recordType: 'sys_id',
        recordId: 'abc123def456',
        field: 'work_notes',
        confidence: 'high'
      });
    });

    it('parses table from /<table>.do path and supports sysparm_sys_id', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const identity = Context.resolveIdentity(adapter, {
        location: 'https://acme.service-now.com/change_request.do?sysparm_sys_id=deadbeef'
      });
      expect(identity.table).toBe('change_request');
      expect(identity.recordId).toBe('deadbeef');
      expect(identity.recordType).toBe('sys_id');
      expect(identity.confidence).toBe('high');
    });

    it('falls back to hidden sys_id input and form#<table>.do id', () => {
      const { textarea } = buildClassicActivityForm({ sysId: 'hidden123' });
      const adapter = Adapters.createAdapter(textarea);
      const identity = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/', '?sysparm_record_rows=20')
      });
      expect(identity.table).toBe('incident');
      expect(identity.recordType).toBe('sys_id');
      expect(identity.recordId).toBe('hidden123');
      expect(identity.confidence).toBe('high');
    });

    it('ignores sys_id=-1 and treats record as new', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const identity = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1&sysparm_record_target=incident'),
        sessionContext: { tabId: 'tab-7' }
      });
      expect(identity.recordType).toBe('new');
      expect(identity.recordId).toBe('tab-7');
      expect(identity.table).toBe('incident');
    });

    it('derives table from hidden sysparm_target input', () => {
      const doc = document;
      const form = doc.createElement('form');
      const hidden = doc.createElement('input');
      hidden.type = 'hidden';
      hidden.name = 'sysparm_target';
      hidden.value = 'problem.do';
      const wrapper = doc.createElement('div');
      const ta = doc.createElement('textarea');
      ta.id = 'incident.work_notes';
      wrapper.appendChild(ta);
      form.appendChild(hidden);
      form.appendChild(wrapper);
      doc.body.appendChild(form);

      const identity = Context.resolveIdentity(ta, { location: loc('https://acme.service-now.com', '/', '') });
      expect(identity.table).toBe('problem');
      expect(identity.recordType).toBe('new');
    });
  });

  describe('resolveIdentity - new records', () => {
    it('marks known table with no record id as new', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const identity = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/incident.do', ''),
        sessionContext: { tabId: 'tab-1' }
      });
      expect(identity.recordType).toBe('new');
      expect(identity.recordId).toBe('tab-1');
      expect(identity.confidence).toBe('high');
      expect(Context.isStable(identity)).toBe(true);
      expect(Context.shouldPersist(identity)).toBe(true);
    });

    it('supports _new.do path and sessionContext formId/frameId/sessionId', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);

      const fromPath = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/incident_new.do', ''),
        sessionContext: { formId: 'form-2' }
      });
      expect(fromPath.table).toBe('incident');
      expect(fromPath.recordType).toBe('new');
      expect(fromPath.recordId).toBe('form-2');

      const fromFrame = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1'),
        sessionContext: { frameId: 'frame-3' }
      });
      expect(fromFrame.recordId).toBe('frame-3');

      const explicit = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1'),
        sessionId: 'explicit-session'
      });
      expect(explicit.recordId).toBe('explicit-session');
    });

    it('uses sessionStorage-backed stable id when no sessionContext is supplied', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const location = loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1');

      const first = Context.resolveIdentity(adapter, { location });
      const second = Context.resolveIdentity(adapter, { location });
      expect(first.recordType).toBe('new');
      expect(first.recordId).toMatch(/^new-/);
      expect(second.recordId).toBe(first.recordId);
    });

    it('getSessionRecordId keys by origin+table+pathname and is storage-safe', () => {
      const store = new Map();
      const storage = {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => { store.set(key, value); }
      };
      const a = Context.getSessionRecordId({
        origin: 'https://acme.service-now.com',
        table: 'incident',
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1'),
        storage
      });
      const b = Context.getSessionRecordId({
        origin: 'https://acme.service-now.com',
        table: 'incident',
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1&x=1'),
        storage
      });
      expect(b).toBe(a);
      expect(store.size).toBe(1);

      const c = Context.getSessionRecordId({
        origin: 'https://acme.service-now.com',
        table: 'problem',
        location: loc('https://acme.service-now.com', '/problem.do', '?sys_id=-1'),
        storage
      });
      expect(c).not.toBe(a);
      expect(store.size).toBe(2);

      const throwingStorage = {
        getItem: () => { throw new Error('denied'); },
        setItem: () => { throw new Error('denied'); }
      };
      const fallback1 = Context.getSessionRecordId({
        origin: 'https://acme.service-now.com',
        table: 'incident',
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1'),
        storage: throwingStorage
      });
      const fallback2 = Context.getSessionRecordId({
        origin: 'https://acme.service-now.com',
        table: 'incident',
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=-1'),
        storage: throwingStorage
      });
      expect(fallback1).toBe(fallback2);
      expect(fallback1).toMatch(/^new-/);
    });
  });

  describe('resolveIdentity - page fallback and volatile params', () => {
    it('returns low-confidence page identity with sanitized pathname when no table exists', () => {
      const doc = document;
      const ta = doc.createElement('textarea');
      ta.id = 'activity-stream-textarea';
      doc.body.appendChild(ta);
      const identity = Context.resolveIdentity(ta, {
        location: loc('https://acme.service-now.com', '/some/Deep Page/', '?sysparm_record_rows=10')
      });
      // No table from path (not .do), no form => page fallback.
      expect(identity.origin).toBe('https://acme.service-now.com');
      expect(identity.table).toBe('unknown');
      expect(identity.recordType).toBe('page');
      expect(identity.recordId).toBe('some-deep-page');
      expect(identity.field).toBe('journal');
      expect(identity.confidence).toBe('low');
      expect(Context.isStable(identity)).toBe(false);
      expect(Context.shouldPersist(identity)).toBe(false);
    });

    it('excludes volatile query params from identity', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = Adapters.createAdapter(textarea);
      const base = Context.resolveIdentity(adapter, {
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=abc123&sysparm_record_target=incident')
      });
      const noisy = Context.resolveIdentity(adapter, {
        location: loc(
          'https://acme.service-now.com',
          '/incident.do',
          '?sys_id=abc123&sysparm_record_target=incident&sysparm_record_rows=15&sysparm_record_list=incident_list&sysparm_query=active%3Dtrue&sysparm_view=default'
        )
      });
      expect(noisy).toEqual(base);
    });

    it('strips volatile params helper only removes known volatile keys', () => {
      const stripped = Context.stripVolatileParams(
        'https://acme.service-now.com/incident.do?sys_id=abc&sysparm_record_rows=10&sysparm_record_list=incident_list&sysparm_record_target=incident'
      );
      expect(stripped.search).toContain('sys_id=abc');
      expect(stripped.search).toContain('sysparm_record_target=incident');
      expect(stripped.search).not.toContain('sysparm_record_rows');
      expect(stripped.search).not.toContain('sysparm_record_list');
    });
  });

  describe('field resolution and live recomputation', () => {
    it('uses adapter fieldName getter so shared activity textarea switch is reflected', () => {
      const { textarea } = buildClassicActivityForm({ field: 'work_notes' });
      const adapter = Adapters.createAdapter(textarea);
      const location = loc('https://acme.service-now.com', '/incident.do', '?sys_id=abc123');

      expect(Context.resolveIdentity(adapter, { location }).field).toBe('work_notes');
      textarea.setAttribute('data-stream-text-input', 'comments');
      textarea.setAttribute('aria-label', 'Additional comments');
      expect(Context.resolveIdentity(adapter, { location }).field).toBe('comments');
    });

    it('derives field from element attributes when given an element', () => {
      const { textarea } = buildClassicActivityForm({ field: 'comments' });
      expect(Context.resolveIdentity(textarea, {
        location: loc('https://acme.service-now.com', '/incident.do', '?sys_id=abc123')
      }).field).toBe('comments');
      expect(Context.getFieldName(textarea)).toBe('comments');
      expect(Context.getFieldName(null)).toBe('journal');
    });
  });

  describe('table parsing helpers', () => {
    it('getTableName handles string/object locations, record_target, and path forms', () => {
      expect(Context.getTableName('https://acme.service-now.com/incident.do?sys_id=abc')).toBe('incident');
      expect(Context.getTableName(loc('https://acme.service-now.com', '/problem.do', ''))).toBe('problem');
      expect(Context.getTableName(loc('https://acme.service-now.com', '/incident_new.do', ''))).toBe('incident');
      expect(Context.getTableName(loc('https://acme.service-now.com', '/x.do', '?sysparm_record_target=change_request'))).toBe('change_request');
      expect(Context.getTableName(loc('https://acme.service-now.com', '/notatable/page', ''))).toBe('unknown');
      expect(Context.getTableName(loc('https://acme.service-now.com', '/nav_to.do', '?uri=incident.do'))).toBe('unknown');
    });

    it('getTableName can use form id context', () => {
      const { textarea } = buildClassicActivityForm();
      expect(Context.getTableName(loc('https://acme.service-now.com', '/', ''), { element: textarea })).toBe('incident');
      expect(Context.getTableName(loc('https://acme.service-now.com', '/', ''), textarea)).toBe('incident');
    });

    it('isStable rejects incomplete identities', () => {
      expect(Context.isStable(null)).toBe(false);
      expect(Context.isStable({ recordType: 'sys_id', recordId: 'abc', origin: 'https://x', table: 'incident' })).toBe(true);
      expect(Context.isStable({ recordType: 'sys_id', recordId: '-1', origin: 'https://x', table: 'incident' })).toBe(false);
      expect(Context.isStable({ recordType: 'sys_id', recordId: '', origin: 'https://x', table: 'incident' })).toBe(false);
      expect(Context.isStable({ recordType: 'page', recordId: 'home', origin: 'https://x', table: 'unknown' })).toBe(false);
      expect(Context.isStable({ recordType: 'new', recordId: 'new-1', origin: 'https://x', table: 'incident' })).toBe(true);
    });
  });
});
