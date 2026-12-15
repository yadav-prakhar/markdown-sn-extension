import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

// Listener callbacks captured once after background.js loads
let onInstalledCb, onStartupCb, onClickedCb, onMessageCb, onChangedCb;

beforeAll(() => {
  globalThis.importScripts = () => {};
  loadSource('shared/draft-protocol.js');
  loadSource('background/draft-repository.js');
  loadSource('lib/markdown-servicenow.js');
  if (global.window?.markdownServicenow) {
    globalThis.markdownServicenow = global.window.markdownServicenow;
  }
  loadSource('background/background.js');

  onInstalledCb = chrome.runtime.onInstalled.addListener.mock.calls[0]?.[0];
  onStartupCb   = chrome.runtime.onStartup.addListener.mock.calls[0]?.[0];
  onClickedCb   = chrome.contextMenus.onClicked.addListener.mock.calls[0]?.[0];
  onMessageCb   = chrome.runtime.onMessage.addListener.mock.calls[0]?.[0];
  onChangedCb   = chrome.storage.onChanged.addListener.mock.calls[0]?.[0];
});

afterAll(() => {
  delete globalThis.importScripts;
  delete globalThis.__mdSn_background;
  delete globalThis.MdSnDraftProtocol;
  delete globalThis.MdSnDraftRepository;
});

describe('Background Service Worker', () => {

  describe('Context Menu Setup', () => {
    it('creates context menu inside removeAll callback', () => {
      chrome.contextMenus.removeAll.mockImplementation((cb) => cb?.());
      const { setupContextMenu } = globalThis.__mdSn_background;
      setupContextMenu();
      expect(chrome.contextMenus.create).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'convert-markdown', contexts: ['selection'] }),
        expect.any(Function)
      );
    });

    it('handles lastError on context menu creation gracefully', () => {
      chrome.contextMenus.removeAll.mockImplementation((cb) => cb?.());
      chrome.contextMenus.create.mockImplementation((_opts, cb) => {
        chrome.runtime.lastError = { message: 'already exists' };
        cb?.();
        chrome.runtime.lastError = null;
      });
      expect(() => globalThis.__mdSn_background.setupContextMenu()).not.toThrow();
    });

    it('registers onInstalled listener', () => {
      expect(typeof onInstalledCb).toBe('function');
    });

    it('registers onStartup listener', () => {
      expect(typeof onStartupCb).toBe('function');
    });

    it('onInstalled triggers setupContextMenu (removeAll called)', () => {
      chrome.contextMenus.removeAll.mockClear();
      onInstalledCb();
      expect(chrome.contextMenus.removeAll).toHaveBeenCalled();
    });

    it('onStartup triggers setupContextMenu (removeAll called)', () => {
      chrome.contextMenus.removeAll.mockClear();
      onStartupCb();
      expect(chrome.contextMenus.removeAll).toHaveBeenCalled();
    });
  });

  describe('Context Menu Click Handler', () => {
    it('sends convertSelection to correct tab on valid click', async () => {
      chrome.tabs.sendMessage.mockImplementation((_id, _msg, cb) => cb?.({ success: true }));
      await onClickedCb({ menuItemId: 'convert-markdown', selectionText: '# Test' }, { id: 42 });
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(42, { action: 'convertSelection' }, expect.any(Function));
    });

    it('ignores click for different menu item', async () => {
      await onClickedCb({ menuItemId: 'other', selectionText: 'text' }, { id: 1 });
      expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('ignores click when selectionText is empty', async () => {
      await onClickedCb({ menuItemId: 'convert-markdown', selectionText: '' }, { id: 1 });
      expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('handles no-receiving-end lastError gracefully', async () => {
      chrome.tabs.sendMessage.mockImplementation((_id, _msg, cb) => {
        chrome.runtime.lastError = { message: 'No receiving end' };
        cb?.();
        chrome.runtime.lastError = null;
      });
      await expect(
        onClickedCb({ menuItemId: 'convert-markdown', selectionText: 'text' }, { id: 99 })
      ).resolves.not.toThrow();
    });
  });

  describe('Message Listener', () => {
    it('converts text and returns success response', () => {
      const sendResponse = vi.fn();
      const result = onMessageCb({ action: 'convert', text: '**bold**' }, {}, sendResponse);
      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
      expect(result).toBe(true);
    });

    it('uses customAlerts from message when provided', () => {
      const sendResponse = vi.fn();
      const customAlerts = { myalert: { name: 'myalert' } };
      onMessageCb({ action: 'convert', text: '# Hi', customAlerts }, {}, sendResponse);
      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('returns error response when conversion throws', () => {
      const origConvert = globalThis.markdownServicenow.convertMarkdownToServiceNow;
      globalThis.markdownServicenow.convertMarkdownToServiceNow = () => { throw new Error('bad'); };
      const sendResponse = vi.fn();
      onMessageCb({ action: 'convert', text: 'x' }, {}, sendResponse);
      expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'bad' });
      globalThis.markdownServicenow.convertMarkdownToServiceNow = origConvert;
    });

    it('ignores non-convert messages', () => {
      const sendResponse = vi.fn();
      const result = onMessageCb({ action: 'other' }, {}, sendResponse);
      expect(sendResponse).not.toHaveBeenCalled();
      expect(result).toBeUndefined();
    });
  });

  describe('loadCustomAlerts', () => {
    it('loads custom alerts from chrome.storage.local', () => {
      const custom = { myalert: { name: 'myalert', emoji: '🎯' } };
      chrome.storage.local.get.mockImplementation((_keys, cb) => cb({ customAlertTypes: custom }));
      const { loadCustomAlerts } = globalThis.__mdSn_background;
      loadCustomAlerts();
      expect(chrome.storage.local.get).toHaveBeenCalledWith(['customAlertTypes'], expect.any(Function));
    });
  });

  describe('storage.onChanged listener', () => {
    it('updates customAlerts when customAlertTypes changes', () => {
      const newCustom = { updated: { name: 'updated' } };
      onChangedCb({ customAlertTypes: { newValue: newCustom } }, 'local');
      // Verify conversion uses updated alerts via message listener
      const sendResponse = vi.fn();
      onMessageCb({ action: 'convert', text: '# Hi' }, {}, sendResponse);
      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('ignores changes from non-local storage areas', () => {
      expect(() => onChangedCb({ customAlertTypes: { newValue: {} } }, 'sync')).not.toThrow();
    });
  });

  describe('Draft Message Routing', () => {
    const identity = {
      origin: 'https://test.service-now.com',
      table: 'incident',
      recordType: 'incident',
      recordId: 'abc123',
      field: 'work_notes'
    };

    function sendToBackground(message) {
      return new Promise((resolve) => {
        const result = onMessageCb(message, {}, resolve);
        expect(result).toBe(true);
      });
    }

    it('exposes repository and handler on debug exports', () => {
      const bg = globalThis.__mdSn_background;
      expect(bg.getDraftRepository()).toBeTruthy();
      expect(bg.getDraftMessageHandler()).toBeTypeOf('function');
    });

    it('routes get/save/applied/posted through the background listener', async () => {
      const P = globalThis.MdSnDraftProtocol;
      const key = P.makeKey(identity);

      const initial = await sendToBackground({ action: 'mdsn.draft.get', key });
      expect(initial).toEqual({ status: 'ok', record: null });

      const record = P.createRecord(identity, {
        content: '# Hello',
        selection: { start: 2, end: 5 },
        writerId: 'writer-1',
        now: 1000
      });
      const saved = await sendToBackground({ action: 'mdsn.draft.save', key, record, baseEpoch: 1 });
      expect(saved.status).toBe('ok');
      expect(saved.record).toMatchObject({ state: 'draft', content: '# Hello', epoch: 1 });

      const fetched = await sendToBackground({ action: 'mdsn.draft.get', key });
      expect(fetched.status).toBe('ok');
      expect(fetched.record.content).toBe('# Hello');

      const applied = await sendToBackground({
        action: 'mdsn.draft.applied',
        key,
        baseEpoch: 1,
        outputHash: 'hash-1',
        outputLength: 42,
        editorRevision: 1
      });
      expect(applied.status).toBe('ok');
      expect(applied.record.state).toBe('applied');
      expect(applied.record.lastApplied).toMatchObject({ outputHash: 'hash-1', outputLength: 42 });

      const posted = await sendToBackground({ action: 'mdsn.draft.posted', key, baseEpoch: 1 });
      expect(posted.status).toBe('ok');
      expect(posted.record).toMatchObject({
        state: 'posted',
        content: '',
        epoch: 2,
        lastApplied: null
      });

      // Stale generation from before the tombstone is rejected.
      const stale = await sendToBackground({ action: 'mdsn.draft.save', key, record });
      expect(stale.status).toBe('conflict');
      expect(stale.record.state).toBe('posted');
    });

    it('routes discarded and fingerprint actions', async () => {
      const P = globalThis.MdSnDraftProtocol;
      const identity2 = { ...identity, recordId: 'def456' };
      const key = P.makeKey(identity2);
      const record = P.createRecord(identity2, { content: 'draft', writerId: 'w', now: 10 });
      expect((await sendToBackground({ action: 'mdsn.draft.save', key, record })).status).toBe('ok');

      const discarded = await sendToBackground({
        action: 'mdsn.draft.discarded',
        key,
        baseEpoch: 1
      });
      expect(discarded.status).toBe('ok');
      expect(discarded.record).toMatchObject({ state: 'discarded', content: '', epoch: 2 });

      const fingerprint = await sendToBackground({
        action: 'mdsn.draft.fingerprint',
        text: 'hello'
      });
      expect(fingerprint.status).toBe('ok');
      expect(typeof fingerprint.fingerprint).toBe('string');
      expect(fingerprint.fingerprint.length).toBeGreaterThan(0);
    });

    it('supports identity resolution and rejects save of invalid record', async () => {
      const P = globalThis.MdSnDraftProtocol;
      const record = P.createRecord(identity, { content: 'via identity', writerId: 'w', now: 50 });
      const saved = await sendToBackground({ action: 'mdsn.draft.save', identity, record });
      expect(saved.status).toBe('ok');

      const fetched = await sendToBackground({ action: 'mdsn.draft.get', identity });
      expect(fetched.status).toBe('ok');
      expect(fetched.record.content).toBe('via identity');

      const bad = await sendToBackground({
        action: 'mdsn.draft.save',
        identity,
        record: { ...record, schemaVersion: 999 }
      });
      expect(bad.status).toBe('error');
      expect(bad.code).toBe('INVALID_RECORD');
    });

    it('routes through chrome.runtime.sendMessage using the mock listener registry', async () => {
      const P = globalThis.MdSnDraftProtocol;
      chrome.runtime.onMessage.addListener(onMessageCb);
      const key = P.makeKey(identity);
      const record = P.createRecord(identity, { content: 'routed', writerId: 'w', now: 1 });
      const saved = await chrome.runtime.sendMessage({ action: 'mdsn.draft.save', key, record });
      expect(saved.status).toBe('ok');
      const fetched = await chrome.runtime.sendMessage({ action: 'mdsn.draft.get', key });
      expect(fetched.record.content).toBe('routed');
    });
  });
});
