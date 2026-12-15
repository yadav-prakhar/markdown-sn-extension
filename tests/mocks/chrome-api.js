import { vi } from 'vitest';

// ---------------------------------------------------------------------------
// Stateful backing for the Chrome API mocks (fresh per test via reset).
// ---------------------------------------------------------------------------
const storageData = new Map();
const onChangedListeners = new Set();
const onMessageListeners = new Set();

function cloneValue(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (_error) {
      // fall through to JSON clone
    }
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_error) {
    return value;
  }
}

function readStorageKeys(keys) {
  const result = {};
  if (keys === null || keys === undefined) {
    for (const [key, value] of storageData.entries()) {
      result[key] = cloneValue(value);
    }
  } else if (typeof keys === 'string') {
    if (storageData.has(keys)) {
      result[keys] = cloneValue(storageData.get(keys));
    }
  } else if (Array.isArray(keys)) {
    for (const key of keys) {
      if (storageData.has(key)) {
        result[key] = cloneValue(storageData.get(key));
      }
    }
  } else if (typeof keys === 'object') {
    for (const [key, defaultValue] of Object.entries(keys)) {
      result[key] = storageData.has(key)
        ? cloneValue(storageData.get(key))
        : cloneValue(defaultValue);
    }
  }
  return result;
}

function notifyStorageChanged(changes) {
  if (!changes || Object.keys(changes).length === 0) return;
  for (const listener of Array.from(onChangedListeners)) {
    try {
      listener(changes, 'local');
    } catch (error) {
      // Chrome isolates listener errors; keep storage operations succeeding.
      console.error('chrome.storage.onChanged listener error:', error);
    }
  }
}

function storageGetImpl(keys, callback) {
  const result = readStorageKeys(keys);
  if (typeof callback === 'function') {
    callback(result);
    return undefined;
  }
  return Promise.resolve(result);
}

function storageSetImpl(items, callback) {
  const source = items && typeof items === 'object' ? items : {};
  const changes = {};
  for (const [key, value] of Object.entries(source)) {
    const oldValue = storageData.has(key) ? cloneValue(storageData.get(key)) : undefined;
    const newValue = cloneValue(value);
    storageData.set(key, newValue);
    changes[key] = { oldValue, newValue: cloneValue(newValue) };
  }
  notifyStorageChanged(changes);
  if (typeof callback === 'function') {
    callback();
    return undefined;
  }
  return Promise.resolve();
}

function storageRemoveImpl(keys, callback) {
  const list = Array.isArray(keys)
    ? keys
    : (typeof keys === 'string' ? [keys] : []);
  const changes = {};
  for (const key of list) {
    if (storageData.has(key)) {
      changes[key] = {
        oldValue: cloneValue(storageData.get(key)),
        newValue: undefined
      };
      storageData.delete(key);
    }
  }
  notifyStorageChanged(changes);
  if (typeof callback === 'function') {
    callback();
    return undefined;
  }
  return Promise.resolve();
}

function storageClearImpl(callback) {
  const changes = {};
  for (const [key, value] of storageData.entries()) {
    changes[key] = {
      oldValue: cloneValue(value),
      newValue: undefined
    };
  }
  storageData.clear();
  notifyStorageChanged(changes);
  if (typeof callback === 'function') {
    callback();
    return undefined;
  }
  return Promise.resolve();
}

function parseRuntimeSendMessageArgs(args) {
  let message;
  let callback;

  if (typeof args[1] === 'function') {
    message = args[0];
    callback = args[1];
  } else if (typeof args[0] === 'string' && args.length >= 2 && args[1] !== undefined && typeof args[1] !== 'function') {
    // (extensionId, message, callback?)
    message = args[1];
    callback = typeof args[2] === 'function' ? args[2] : undefined;
  } else {
    message = args[0];
    callback = typeof args[1] === 'function' ? args[1] : undefined;
  }

  return { message, callback };
}

async function dispatchRuntimeMessage(message) {
  const listeners = Array.from(onMessageListeners);
  if (listeners.length === 0) return undefined;

  return new Promise((resolve, reject) => {
    let settled = false;
    let hasAsyncListener = false;
    const finish = (response) => {
      if (settled) return;
      settled = true;
      resolve(response);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const sender = { id: 'test-extension-id' };

    for (const listener of listeners) {
      let returned;
      try {
        returned = listener(message, sender, finish);
      } catch (error) {
        fail(error);
        return;
      }
      if (returned === true) {
        hasAsyncListener = true;
      }
    }

    if (!hasAsyncListener && !settled) {
      finish(undefined);
    }
  });
}

function runtimeSendMessageImpl(...args) {
  const { message, callback } = parseRuntimeSendMessageArgs(args);
  const responsePromise = dispatchRuntimeMessage(message);
  if (typeof callback === 'function') {
    responsePromise.then(
      (response) => callback(response),
      () => callback(undefined)
    );
  }
  return responsePromise;
}

// ---------------------------------------------------------------------------
// Canonical vi.fn mocks (implementations restored on every reset).
// ---------------------------------------------------------------------------
const mocks = {
  runtimeOnInstalledAddListener: vi.fn(),
  runtimeOnStartupAddListener: vi.fn(),
  runtimeOnMessageAddListener: vi.fn((listener) => {
    if (typeof listener === 'function') onMessageListeners.add(listener);
  }),
  runtimeOnMessageRemoveListener: vi.fn((listener) => {
    onMessageListeners.delete(listener);
  }),
  runtimeOnMessageHasListener: vi.fn((listener) => onMessageListeners.has(listener)),
  runtimeGetURL: vi.fn((path) => `chrome-extension://test-id/${path}`),
  runtimeSendMessage: vi.fn(runtimeSendMessageImpl),

  contextMenusCreate: vi.fn(),
  contextMenusRemoveAll: vi.fn((cb) => { if (cb) cb(); }),
  contextMenusOnClickedAddListener: vi.fn(),

  storageGet: vi.fn(storageGetImpl),
  storageSet: vi.fn(storageSetImpl),
  storageRemove: vi.fn(storageRemoveImpl),
  storageClear: vi.fn(storageClearImpl),
  storageOnChangedAddListener: vi.fn((listener) => {
    if (typeof listener === 'function') onChangedListeners.add(listener);
  }),
  storageOnChangedRemoveListener: vi.fn((listener) => {
    onChangedListeners.delete(listener);
  }),
  storageOnChangedHasListener: vi.fn((listener) => onChangedListeners.has(listener)),

  tabsSendMessage: vi.fn((tabId, msg, callback) => {
    if (callback) callback({ success: true });
    return Promise.resolve({ success: true });
  }),
  tabsQuery: vi.fn((query, callback) => {
    if (callback) callback([]);
    return Promise.resolve([]);
  }),

  notificationsCreate: vi.fn()
};

const mockImplementations = {
  runtimeOnInstalledAddListener: undefined,
  runtimeOnStartupAddListener: undefined,
  runtimeOnMessageAddListener: (listener) => {
    if (typeof listener === 'function') onMessageListeners.add(listener);
  },
  runtimeOnMessageRemoveListener: (listener) => {
    onMessageListeners.delete(listener);
  },
  runtimeOnMessageHasListener: (listener) => onMessageListeners.has(listener),
  runtimeGetURL: (path) => `chrome-extension://test-id/${path}`,
  runtimeSendMessage: runtimeSendMessageImpl,
  contextMenusCreate: undefined,
  contextMenusRemoveAll: (cb) => { if (cb) cb(); },
  contextMenusOnClickedAddListener: undefined,
  storageGet: storageGetImpl,
  storageSet: storageSetImpl,
  storageRemove: storageRemoveImpl,
  storageClear: storageClearImpl,
  storageOnChangedAddListener: (listener) => {
    if (typeof listener === 'function') onChangedListeners.add(listener);
  },
  storageOnChangedRemoveListener: (listener) => {
    onChangedListeners.delete(listener);
  },
  storageOnChangedHasListener: (listener) => onChangedListeners.has(listener),
  tabsSendMessage: (tabId, msg, callback) => {
    if (callback) callback({ success: true });
    return Promise.resolve({ success: true });
  },
  tabsQuery: (query, callback) => {
    if (callback) callback([]);
    return Promise.resolve([]);
  },
  notificationsCreate: undefined
};

export const mockChrome = {
  runtime: {
    onInstalled: { addListener: mocks.runtimeOnInstalledAddListener },
    onStartup: { addListener: mocks.runtimeOnStartupAddListener },
    onMessage: {
      addListener: mocks.runtimeOnMessageAddListener,
      removeListener: mocks.runtimeOnMessageRemoveListener,
      hasListener: mocks.runtimeOnMessageHasListener
    },
    getURL: mocks.runtimeGetURL,
    lastError: null,
    sendMessage: mocks.runtimeSendMessage
  },
  contextMenus: {
    create: mocks.contextMenusCreate,
    removeAll: mocks.contextMenusRemoveAll,
    onClicked: { addListener: mocks.contextMenusOnClickedAddListener }
  },
  storage: {
    local: {
      get: mocks.storageGet,
      set: mocks.storageSet,
      remove: mocks.storageRemove,
      clear: mocks.storageClear
    },
    onChanged: {
      addListener: mocks.storageOnChangedAddListener,
      removeListener: mocks.storageOnChangedRemoveListener,
      hasListener: mocks.storageOnChangedHasListener
    }
  },
  tabs: {
    sendMessage: mocks.tabsSendMessage,
    query: mocks.tabsQuery
  },
  notifications: {
    create: mocks.notificationsCreate
  }
};

function installDefaultImplementations() {
  // Reattach canonical mock functions in case a test replaced a property.
  mockChrome.runtime.onInstalled.addListener = mocks.runtimeOnInstalledAddListener;
  mockChrome.runtime.onStartup.addListener = mocks.runtimeOnStartupAddListener;
  mockChrome.runtime.onMessage.addListener = mocks.runtimeOnMessageAddListener;
  mockChrome.runtime.onMessage.removeListener = mocks.runtimeOnMessageRemoveListener;
  mockChrome.runtime.onMessage.hasListener = mocks.runtimeOnMessageHasListener;
  mockChrome.runtime.getURL = mocks.runtimeGetURL;
  mockChrome.runtime.sendMessage = mocks.runtimeSendMessage;
  mockChrome.runtime.lastError = null;

  mockChrome.contextMenus.create = mocks.contextMenusCreate;
  mockChrome.contextMenus.removeAll = mocks.contextMenusRemoveAll;
  mockChrome.contextMenus.onClicked.addListener = mocks.contextMenusOnClickedAddListener;

  mockChrome.storage.local.get = mocks.storageGet;
  mockChrome.storage.local.set = mocks.storageSet;
  mockChrome.storage.local.remove = mocks.storageRemove;
  mockChrome.storage.local.clear = mocks.storageClear;
  mockChrome.storage.onChanged.addListener = mocks.storageOnChangedAddListener;
  mockChrome.storage.onChanged.removeListener = mocks.storageOnChangedRemoveListener;
  mockChrome.storage.onChanged.hasListener = mocks.storageOnChangedHasListener;

  mockChrome.tabs.sendMessage = mocks.tabsSendMessage;
  mockChrome.tabs.query = mocks.tabsQuery;
  mockChrome.notifications.create = mocks.notificationsCreate;

  for (const [name, mockFn] of Object.entries(mocks)) {
    mockFn.mockReset();
    const impl = mockImplementations[name];
    if (impl) mockFn.mockImplementation(impl);
  }
}

export function setupChromeMocks() {
  installDefaultImplementations();
  if (typeof globalThis !== 'undefined') {
    globalThis.chrome = mockChrome;
  }
  if (typeof global !== 'undefined') {
    global.chrome = mockChrome;
  }
}

export function resetChromeMocks() {
  storageData.clear();
  onChangedListeners.clear();
  onMessageListeners.clear();
  installDefaultImplementations();
}

// Test helpers for inspecting/controlling stateful mock internals.
export function resetChromeStorage() {
  storageData.clear();
}

export function getChromeStorageData() {
  return storageData;
}
