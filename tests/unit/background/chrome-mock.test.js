import { describe, it, expect, vi } from 'vitest';

describe('Chrome API mock — stateful storage and messaging', () => {
  describe('storage.local', () => {
    it('starts empty each test and supports string/array/object/null get', async () => {
      expect(await chrome.storage.local.get('missing')).toEqual({});

      await chrome.storage.local.set({ a: 1, b: { nested: true } });

      expect(await chrome.storage.local.get('a')).toEqual({ a: 1 });
      expect(await chrome.storage.local.get(['a', 'missing'])).toEqual({ a: 1 });
      expect(await chrome.storage.local.get({ a: 0, missing: 'default' })).toEqual({
        a: 1,
        missing: 'default'
      });
      expect(await chrome.storage.local.get(null)).toEqual({
        a: 1,
        b: { nested: true }
      });
      expect(await chrome.storage.local.get()).toEqual({
        a: 1,
        b: { nested: true }
      });
    });

    it('supports callback style get and set', () => {
      const setCallback = vi.fn();
      chrome.storage.local.set({ x: 'value' }, setCallback);
      expect(setCallback).toHaveBeenCalledTimes(1);
      expect(chrome.storage.local.set).toHaveBeenCalledWith({ x: 'value' }, setCallback);

      const getCallback = vi.fn();
      chrome.storage.local.get('x', getCallback);
      expect(getCallback).toHaveBeenCalledWith({ x: 'value' });
    });

    it('merges set and dispatches onChanged with old/new values', async () => {
      const listener = vi.fn();
      chrome.storage.onChanged.addListener(listener);

      await chrome.storage.local.set({ a: 1 });
      expect(listener).toHaveBeenLastCalledWith(
        { a: { oldValue: undefined, newValue: 1 } },
        'local'
      );

      await chrome.storage.local.set({ a: 2, b: 3 });
      expect(listener).toHaveBeenLastCalledWith(
        {
          a: { oldValue: 1, newValue: 2 },
          b: { oldValue: undefined, newValue: 3 }
        },
        'local'
      );

      chrome.storage.onChanged.removeListener(listener);
      await chrome.storage.local.set({ a: 4 });
      expect(listener).toHaveBeenCalledTimes(2);
    });

    it('remove deletes keys and dispatches changes; supports callback + promise', async () => {
      const listener = vi.fn();
      chrome.storage.onChanged.addListener(listener);
      await chrome.storage.local.set({ a: 1, b: 2 });

      const cb = vi.fn();
      chrome.storage.local.remove('a', cb);
      expect(cb).toHaveBeenCalled();
      expect(await chrome.storage.local.get(null)).toEqual({ b: 2 });
      expect(listener).toHaveBeenLastCalledWith(
        { a: { oldValue: 1, newValue: undefined } },
        'local'
      );

      await chrome.storage.local.remove(['b', 'missing']);
      expect(await chrome.storage.local.get(null)).toEqual({});
    });

    it('clear removes everything and dispatches changes', async () => {
      const listener = vi.fn();
      chrome.storage.onChanged.addListener(listener);
      await chrome.storage.local.set({ a: 1, b: 2 });

      const cb = vi.fn();
      await new Promise((resolve) => {
        chrome.storage.local.clear(() => {
          cb();
          resolve();
        });
      });
      expect(cb).toHaveBeenCalled();
      expect(await chrome.storage.local.get(null)).toEqual({});
      expect(listener).toHaveBeenLastCalledWith(
        {
          a: { oldValue: 1, newValue: undefined },
          b: { oldValue: 2, newValue: undefined }
        },
        'local'
      );
    });

    it('isolates fresh storage state between tests', async () => {
      expect(await chrome.storage.local.get(null)).toEqual({});
    });

    it('has fresh storage when tests override and later reset', async () => {
      expect(await chrome.storage.local.get(null)).toEqual({});
    });
  });

  describe('runtime.onMessage / sendMessage', () => {
    it('routes messages to registered listeners and supports async sendResponse', async () => {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'echo') {
          setTimeout(() => sendResponse({ echoed: message.value }), 5);
          return true;
        }
        return false;
      });

      const response = await chrome.runtime.sendMessage({ action: 'echo', value: 42 });
      expect(response).toEqual({ echoed: 42 });
    });

    it('supports callback style and ignores non-matching async listeners', async () => {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action !== 'sync') return undefined;
        sendResponse({ ok: true });
      });

      const response = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: 'sync' }, resolve);
      });
      expect(response).toEqual({ ok: true });
    });

    it('supports removeListener and returns undefined when no listener responds', async () => {
      const listener = vi.fn((message, sender, sendResponse) => {
        sendResponse({ nope: true });
      });
      chrome.runtime.onMessage.addListener(listener);
      expect(await chrome.runtime.sendMessage({ action: 'x' })).toEqual({ nope: true });

      chrome.runtime.onMessage.removeListener(listener);
      expect(await chrome.runtime.sendMessage({ action: 'x' })).toBeUndefined();
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('supports extensionId-style sendMessage signature', async () => {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        sendResponse({ got: message });
      });
      const response = await chrome.runtime.sendMessage('ext-id', { action: 'ping' });
      expect(response).toEqual({ got: { action: 'ping' } });
    });

    it('rejects when a listener throws', async () => {
      chrome.runtime.onMessage.addListener(() => {
        throw new Error('listener boom');
      });
      await expect(chrome.runtime.sendMessage({ action: 'x' })).rejects.toThrow('listener boom');
    });
  });
});
