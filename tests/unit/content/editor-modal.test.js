import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

let testRepo = null;

function tick(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, options = {}) {
  const timeout = options.timeout || 1500;
  const interval = options.interval || 5;
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await tick(interval);
  }
  if (lastError) throw lastError;
  throw new Error('waitFor timed out');
}

function loadAll() {
  loadSource('shared/draft-protocol.js');
  loadSource('lib/markdown-servicenow.js');
  if (window?.markdownServicenow) {
    globalThis.markdownServicenow = window.markdownServicenow;
  }
  loadSource('editor/commands.js');
  loadSource('editor/editor.js');
  loadSource('content/sanitizer.js');
  loadSource('editor/diagnostics.js');
  loadSource('content/journal-adapters.js');
  loadSource('content/journal-context.js');
  loadSource('content/snippet-picker.js');
  loadSource('content/editor-modal-styles.js');
  loadSource('content/editor-modal.js');
  loadSource('background/draft-repository.js');
}

function makeFixture(options = {}) {
  const fieldValue = options.fieldValue || '';
  const field = options.field || 'work_notes';
  let textarea = document.createElement('textarea');
  textarea.id = 'activity-stream-textarea';
  textarea.setAttribute('data-stream-text-input', field);
  textarea.value = fieldValue;

  if (options.withIdentity !== false) {
    const form = document.createElement('form');
    form.id = (options.table || 'incident') + '.do';
    const hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = 'sys_id';
    hidden.value = options.sysId || 'abc123';
    form.appendChild(hidden);
    form.appendChild(textarea);
    document.body.appendChild(form);
  } else {
    const wrap = document.createElement('div');
    wrap.appendChild(textarea);
    document.body.appendChild(wrap);
  }

  const adapter = globalThis.MdSnJournalAdapters.createAdapter(textarea);
  return { textarea, adapter };
}

function makeTrigger() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'md-sn-preview-btn';
  btn.textContent = 'Preview';
  document.body.appendChild(btn);
  return btn;
}

function keydown(target, init) {
  const event = new window.KeyboardEvent('keydown', {
    bubbles: true,
    composed: true,
    cancelable: true,
    ...init
  });
  target.dispatchEvent(event);
  return event;
}

function getHost() {
  return document.querySelector('.md-sn-modal-host');
}

function getShadow(handleOrHost) {
  const host = handleOrHost && handleOrHost.shadowRoot ? handleOrHost : getHost();
  return host ? host.shadowRoot : null;
}

function q(handleOrHost, selector) {
  const shadow = getShadow(handleOrHost);
  return shadow ? shadow.querySelector(selector) : null;
}

function qa(handleOrHost, selector) {
  const shadow = getShadow(handleOrHost);
  return shadow ? Array.from(shadow.querySelectorAll(selector)) : [];
}

async function openModal(overrides = {}) {
  const fixture = overrides.fixture || makeFixture();
  const trigger = overrides.trigger || makeTrigger();
  const showNotification = overrides.showNotification || vi.fn();
  const applyField = overrides.applyField || vi.fn(async () => ({ ok: true }));
  const timings = Object.assign(
    { previewDebounceMs: 5, autosaveDebounceMs: 15, autosaveMaxWaitMs: 40 },
    overrides.timings || {}
  );
  const options = Object.assign(
    {
      adapter: fixture.adapter,
      trigger,
      customAlerts: overrides.customAlerts || {},
      showNotification,
      applyField,
      markdownServicenow: globalThis.markdownServicenow,
      previewDebounceMs: timings.previewDebounceMs,
      autosaveDebounceMs: timings.autosaveDebounceMs,
      autosaveMaxWaitMs: timings.autosaveMaxWaitMs
    },
    overrides.options || {}
  );
  if (overrides.timings) options.timings = overrides.timings;
  const raw = globalThis.MdSnModal.open(options);
  const handle = overrides.noAwait ? raw : await raw;
  return { handle, raw, fixture, textarea: fixture.textarea, adapter: fixture.adapter, trigger, showNotification, applyField, options };
}

async function seedDraft(fixture, content, options = {}) {
  const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
  const key = globalThis.MdSnDraftProtocol.makeKey(identity);
  const record = globalThis.MdSnDraftProtocol.createRecord(identity, {
    content,
    selection: options.selection || { start: 0, end: 0 },
    writerId: options.writerId || 'seed-writer',
    now: options.now || 1700000000000
  });
  const saved = await testRepo.save(key, record);
  expect(saved.status).toBe('ok');
  return { identity, key, record: saved.record };
}

describe('MdSnModal (Wave 2b)', () => {
  let repo;
  let handler;
  let originalUrlCreate;
  let originalUrlRevoke;
  let hadUrlCreate;
  let hadUrlRevoke;

  beforeEach(() => {
    loadAll();
    repo = globalThis.MdSnDraftRepository.create({ storage: chrome.storage.local });
    testRepo = repo;
    handler = globalThis.MdSnDraftRepository.createMessageHandler(repo);
    chrome.runtime.onMessage.addListener(handler);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      writable: true,
      configurable: true
    });
    hadUrlCreate = Object.prototype.hasOwnProperty.call(URL, 'createObjectURL');
    hadUrlRevoke = Object.prototype.hasOwnProperty.call(URL, 'revokeObjectURL');
    originalUrlCreate = URL.createObjectURL;
    originalUrlRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:md-sn-test');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    try {
      if (globalThis.MdSnModal && MdSnModal.isOpen()) {
        const host = getHost();
        const shadow = host && host.shadowRoot;
        // If a modal is stuck on a failed save, close without saving.
        if (shadow) {
          const closeWithout = shadow.querySelector('.btn-close-without-saving');
          if (closeWithout) {
            closeWithout.click();
            await tick(0);
          }
        }
        if (MdSnModal.isOpen()) {
          await MdSnModal.close();
          await tick(0);
        }
      }
    } catch (_error) {
      // ignore cleanup errors
    }
    document.querySelectorAll('.md-sn-modal-host, .md-sn-snippets-host').forEach((el) => el.remove());
    if (window) delete window.__mdSnModalOpen;
    try {
      chrome.runtime.onMessage.removeListener(handler);
    } catch (_error) {
      // ignore
    }
    if (hadUrlCreate) URL.createObjectURL = originalUrlCreate;
    else delete URL.createObjectURL;
    if (hadUrlRevoke) URL.revokeObjectURL = originalUrlRevoke;
    else delete URL.revokeObjectURL;
    try {
      window.sessionStorage.clear();
    } catch (_error) {
      // ignore
    }
  });

  describe('structure, layout and rendering', () => {
    it('opens a shadow-DOM modal with required classes, toolbar and native editor fallback', async () => {
      const fixture = makeFixture({ fieldValue: '# Hello' });
      const trigger = makeTrigger();
      const raw = globalThis.MdSnModal.open({
        adapter: fixture.adapter,
        trigger,
        markdownServicenow: globalThis.markdownServicenow,
        showNotification: vi.fn(),
        applyField: vi.fn(async () => ({ ok: true })),
        previewDebounceMs: 5,
        autosaveDebounceMs: 30
      });
      expect(raw).toBeTruthy();
      // DOM exists synchronously after open()
      const host = getHost();
      expect(host).not.toBeNull();
      expect(document.body.contains(host)).toBe(true);
      expect(host.className).toBe('md-sn-modal-host');
      expect(window.__mdSnModalOpen).toBeTruthy();

      const handle = await raw;
      const shadow = handle.shadowRoot;
      expect(shadow).toBeTruthy();
      expect(q(handle, '.overlay')).not.toBeNull();
      expect(q(handle, '.container')).not.toBeNull();
      expect(q(handle, '.header')).not.toBeNull();
      expect(q(handle, '.close-btn')).not.toBeNull();
      expect(q(handle, '.editor-toolbar')).not.toBeNull();
      expect(q(handle, '.editor-toolbar').getAttribute('role')).toBe('toolbar');
      expect(q(handle, '.body')).not.toBeNull();
      expect(q(handle, '.left-panel')).not.toBeNull();
      expect(q(handle, '.right-panel')).not.toBeNull();
      expect(qa(handle, '.panel-label').length).toBeGreaterThanOrEqual(2);
      expect(q(handle, '.preview-content')).not.toBeNull();
      expect(q(handle, '.output-content').tagName).toBe('PRE');
      expect(q(handle, '.footer')).not.toBeNull();
      expect(q(handle, '.btn-cancel').textContent).toBe('Close');
      expect(q(handle, '.btn-apply').textContent).toBe('Apply');
      expect(qa(handle, '.btn-save-snippet').length).toBe(2);
      expect(q(handle, '.snippet-name-prompt')).not.toBeNull();
      expect(q(handle, '.snippet-name-prompt .confirm-btn')).not.toBeNull();
      expect(q(handle, '.snippet-name-prompt .dismiss-btn')).not.toBeNull();
      expect(q(handle, '.diagnostics')).not.toBeNull();
      expect(q(handle, '.status-bar')).not.toBeNull();
      expect(q(handle, '.status-stats')).not.toBeNull();
      expect(q(handle, '.status-draft')).not.toBeNull();
      expect(q(handle, '.header-context').textContent).toContain('incident');
      expect(q(handle, '.header-context').textContent).toContain('Work notes');

      // Toolbar sits between header and panes.
      const toolbar = q(handle, '.editor-toolbar');
      const body = q(handle, '.body');
      expect(toolbar.compareDocumentPosition(body) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      // Native fallback textarea (no MdSnCM in tests)
      expect(handle.editor.mode).toBe('native');
      const native = q(handle, '.left-panel textarea.md-sn-editor-native');
      expect(native).not.toBeNull();
      expect(native.value).toBe('# Hello');
      expect(q(handle, '.status-mode').textContent).toContain('Native');

      // Duplicate open is a no-op.
      const second = globalThis.MdSnModal.open({ adapter: fixture.adapter });
      expect(second).toBeNull();
      expect(document.querySelectorAll('.md-sn-modal-host').length).toBe(1);

      // Close button closes cleanly, clears guard and restores focus.
      q(handle, '.close-btn').click();
      expect(getHost()).toBeNull();
      expect(window.__mdSnModalOpen).toBeFalsy();
      expect(globalThis.MdSnModal.isOpen()).toBe(false);
      expect(document.activeElement).toBe(trigger);
      expect(await globalThis.MdSnModal.close()).toBe(false);
    });

    it('renders sanitized preview HTML and exact ServiceNow output in the output tab', async () => {
      const fixture = makeFixture({ fieldValue: '# Title\n\n**bold** text' });
      const { handle } = await openModal({ fixture });
      const preview = q(handle, '.preview-content');
      const output = q(handle, '.output-content');
      expect(preview.innerHTML).toContain('<h1>Title</h1>');
      expect(preview.innerHTML).toContain('<strong>bold</strong>');
      expect(preview.hidden).toBe(false);
      expect(output.hidden).toBe(true);
      expect(output.textContent).toContain('[code]');
      expect(output.textContent).toContain('<h1>Title</h1>');
      expect(output.textContent).toContain('[/code]');
      expect(output.innerHTML).not.toContain('<h1>');

      const previewTab = q(handle, '.view-tab[data-view="preview"]');
      const outputTab = q(handle, '.view-tab[data-view="output"]');
      expect(previewTab.getAttribute('aria-selected')).toBe('true');

      outputTab.click();
      expect(preview.hidden).toBe(true);
      expect(output.hidden).toBe(false);
      expect(outputTab.getAttribute('aria-selected')).toBe('true');
      expect(previewTab.getAttribute('aria-selected')).toBe('false');
      expect(q(handle, '.right-header .panel-label').textContent).toBe('ServiceNow Output');
      expect(preview.innerHTML).toContain('<h1>Title</h1>');

      previewTab.click();
      expect(preview.hidden).toBe(false);
      expect(output.hidden).toBe(true);
      expect(q(handle, '.right-header .panel-label').textContent).toBe('Preview');

      await globalThis.MdSnModal.close();
    });

    it('sanitizes unsafe HTML in preview while keeping escaped output as text', async () => {
      const fixture = makeFixture({
        fieldValue: '# Safe\n\n<script>window.__xss = 1</script>\n\n<img src="x" onerror="window.__xss = 2">'
      });
      const { handle } = await openModal({ fixture });
      const preview = q(handle, '.preview-content');
      const output = q(handle, '.output-content');
      expect(preview.innerHTML).not.toContain('<script');
      expect(preview.innerHTML).not.toContain('onerror');
      expect(output.querySelector('script')).toBeNull();
      expect(output.querySelector('img')).toBeNull();
      expect(output.textContent).toContain('[code]');
      await globalThis.MdSnModal.close();
    });

    it('updates stats immediately, preview after debounce, and shows diagnostics warnings', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({ fixture, timings: { previewDebounceMs: 10, autosaveDebounceMs: 200 } });
      const stats = q(handle, '.status-stats');
      const diagnostics = q(handle, '.diagnostics');
      const preview = q(handle, '.preview-content');
      expect(stats.textContent).toContain('0 words');
      expect(diagnostics.hidden).toBe(true);

      const value = '# Hello world\n\n- [ ] task';
      handle.editor.setValue(value);
      expect(q(handle, '.status-stats').textContent).toContain(value.length + ' chars');
      expect(q(handle, '.status-stats').textContent).toContain('3 lines');
      expect(q(handle, '.status-stats').textContent).toContain('words');
      expect(diagnostics.hidden).toBe(false);
      expect(diagnostics.textContent).toContain('warning');
      expect(diagnostics.textContent).toContain('Line 3');
      expect(diagnostics.textContent).toContain('Task lists are not supported');
      expect(q(handle, '.status-draft').textContent).toBe('Saving…');

      await tick(25);
      expect(preview.innerHTML).toContain('<h1>Hello world</h1>');

      handle.editor.setValue('# Clean');
      await tick(25);
      expect(q(handle, '.diagnostics').hidden).toBe(true);
      expect(q(handle, '.diagnostics').textContent).toBe('');
      expect(preview.innerHTML).toContain('<h1>Clean</h1>');
      await globalThis.MdSnModal.close();
    });

    it('rejects a missing adapter and returns null when a modal is already open', () => {
      expect(() => globalThis.MdSnModal.open({})).toThrow();
      const fixture = makeFixture();
      const h1 = globalThis.MdSnModal.open({ adapter: fixture.adapter, markdownServicenow: globalThis.markdownServicenow });
      expect(h1).toBeTruthy();
      expect(globalThis.MdSnModal.open({ adapter: fixture.adapter })).toBeNull();
      h1.close();
    });
  });

  describe('toolbar, alerts, snippets and overlays', () => {
    it('applies formatting commands, undo/redo, heading and alerts, and updates preview', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({
        fixture,
        customAlerts: { deploy: { name: 'deploy', displayName: 'DEPLOY', emoji: '🚀' } },
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 200 }
      });
      const boldBtn = q(handle, '[data-command="bold"]');
      expect(boldBtn.type).toBe('button');
      expect(boldBtn.getAttribute('aria-label')).toBe('Bold');
      expect(boldBtn.title).toContain('Cmd/Ctrl+B');

      const pointerEvent = new window.Event('pointerdown', { bubbles: true, cancelable: true });
      boldBtn.dispatchEvent(pointerEvent);
      expect(pointerEvent.defaultPrevented).toBe(true);

      boldBtn.click();
      expect(handle.editor.getValue()).toBe('**bold**');
      await tick(20);
      expect(q(handle, '.preview-content').innerHTML).toContain('<strong>bold</strong>');

      const heading = q(handle, '.heading-select');
      heading.value = '2';
      heading.dispatchEvent(new window.Event('change', { bubbles: true }));
      expect(handle.editor.getValue()).toContain('## ');

      q(handle, '[data-command="quote"]').click();
      expect(handle.editor.getValue()).toContain('> ');

      q(handle, '[data-action="undo"]').click();
      expect(handle.editor.getValue()).not.toContain('> ');
      q(handle, '[data-action="redo"]').click();
      expect(handle.editor.getValue()).toContain('> ');

      // Alerts menu: all built-ins + custom alerts merged.
      const alertsBtn = q(handle, '[data-action="alerts"]');
      alertsBtn.click();
      const menu = q(handle, '.alerts-menu');
      expect(menu.hidden).toBe(false);
      expect(alertsBtn.getAttribute('aria-expanded')).toBe('true');
      const alertItems = qa(handle, '.alert-item');
      expect(alertItems.length).toBeGreaterThanOrEqual(11);
      expect(alertItems.some((el) => el.getAttribute('data-alert-name') === 'warning')).toBe(true);
      expect(alertItems.some((el) => el.getAttribute('data-alert-name') === 'deploy')).toBe(true);
      const deployItem = q(handle, '.alert-item[data-alert-name="deploy"]');
      expect(deployItem.textContent).toContain('DEPLOY');
      deployItem.click();
      expect(menu.hidden).toBe(true);
      expect(alertsBtn.getAttribute('aria-expanded')).toBe('false');
      expect(handle.editor.getValue()).toContain('> [!DEPLOY]\n> ');
      await tick(20);
      expect(q(handle, '.preview-content').innerHTML).toContain('DEPLOY');
      await globalThis.MdSnModal.close();
    });

    it('validates link URLs, defaults text from selection and inserts links/images', async () => {
      const fixture = makeFixture({ fieldValue: 'docs' });
      const { handle } = await openModal({ fixture });
      handle.editor.setSelection(0, 4);
      q(handle, '[data-action="link"]').click();
      const popover = q(handle, '.link-popover');
      expect(popover.hidden).toBe(false);
      const labelInput = q(handle, '.popover-label-input');
      const urlInput = q(handle, '.popover-url-input');
      const error = q(handle, '.popover-error');
      expect(labelInput.value).toBe('docs');

      urlInput.value = 'javascript:alert(1)';
      q(handle, '.popover-insert').click();
      expect(error.hidden).toBe(false);
      expect(error.textContent).toContain('Unsafe URL');
      expect(popover.hidden).toBe(false);
      expect(handle.editor.getValue()).toBe('docs');

      urlInput.value = 'https://example.com';
      q(handle, '.popover-insert').click();
      expect(popover.hidden).toBe(true);
      expect(handle.editor.getValue()).toBe('[docs](https://example.com)');
      await tick(20);
      expect(q(handle, '.preview-content').innerHTML).toContain('<a href="https://example.com"');

      // Empty URL is rejected.
      handle.editor.setValue('');
      q(handle, '[data-action="link"]').click();
      q(handle, '.popover-url-input').value = '';
      q(handle, '.popover-insert').click();
      expect(q(handle, '.popover-error').hidden).toBe(false);
      expect(q(handle, '.popover-error').textContent).toContain('URL is required');
      q(handle, '.popover-cancel').click();
      expect(q(handle, '.link-popover').hidden).toBe(true);

      // Image insertion
      q(handle, '[data-action="image"]').click();
      expect(q(handle, '.popover-title').textContent).toBe('Insert image');
      q(handle, '.popover-label-input').value = 'Logo';
      q(handle, '.popover-url-input').value = 'https://example.com/logo.png';
      q(handle, '.popover-insert').click();
      expect(handle.editor.getValue()).toBe('![Logo](https://example.com/logo.png)');
      await globalThis.MdSnModal.close();
    });

    it('opens the link popover with Mod+K and does not bind Mod+S / Mod+Enter', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({ fixture });
      const native = q(handle, '.left-panel textarea');
      native.focus();

      const modS = keydown(native, { key: 's', metaKey: true });
      expect(modS.defaultPrevented).toBe(false);
      expect(q(handle, '.link-popover').hidden).toBe(true);

      const modEnter = keydown(native, { key: 'Enter', metaKey: true });
      expect(modEnter.defaultPrevented).toBe(false);
      expect(q(handle, '.link-popover').hidden).toBe(true);

      const modK = keydown(native, { key: 'k', metaKey: true });
      expect(modK.defaultPrevented).toBe(true);
      expect(q(handle, '.link-popover').hidden).toBe(false);
      expect(q(handle, '.popover-title').textContent).toBe('Insert link');
      await globalThis.MdSnModal.close();
    });

    it('opens the snippet picker and inserts a snippet into the editor', async () => {
      await chrome.storage.local.set({
        snippets: [{ id: '1', name: 'Thanks', content: 'Thanks for the update!' }]
      });
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({ fixture, timings: { previewDebounceMs: 5, autosaveDebounceMs: 200 } });
      q(handle, '[data-action="snippets"]').click();
      const pickerHost = document.querySelector('.md-sn-snippets-host');
      expect(pickerHost).not.toBeNull();
      const pickerShadow = pickerHost.shadowRoot;
      await waitFor(() => pickerShadow.querySelectorAll('.item').length === 1);
      pickerShadow.querySelector('.item').click();
      expect(handle.editor.getValue()).toBe('Thanks for the update!');
      expect(document.querySelector('.md-sn-snippets-host')).toBeNull();
      await globalThis.MdSnModal.close();
    });

    it('closes nested overlays on Escape before closing the modal', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({ fixture });
      const docEscape = () => {
        const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        document.dispatchEvent(event);
        return event;
      };

      // Alerts menu first
      q(handle, '[data-action="alerts"]').click();
      expect(q(handle, '.alerts-menu').hidden).toBe(false);
      docEscape();
      expect(q(handle, '.alerts-menu').hidden).toBe(true);
      expect(getHost()).not.toBeNull();

      // Link popover next
      q(handle, '[data-action="link"]').click();
      expect(q(handle, '.link-popover').hidden).toBe(false);
      const popoverEsc = keydown(q(handle, '.popover-url-input'), { key: 'Escape' });
      expect(popoverEsc.defaultPrevented).toBe(true);
      expect(q(handle, '.link-popover').hidden).toBe(true);
      expect(getHost()).not.toBeNull();

      // Escape dispatched on document also closes the popover only
      q(handle, '[data-action="link"]').click();
      docEscape();
      expect(q(handle, '.link-popover').hidden).toBe(true);
      expect(getHost()).not.toBeNull();

      // Snippet picker
      q(handle, '[data-action="snippets"]').click();
      expect(document.querySelector('.md-sn-snippets-host')).not.toBeNull();
      docEscape();
      expect(document.querySelector('.md-sn-snippets-host')).toBeNull();
      expect(getHost()).not.toBeNull();

      // Final Escape closes the modal
      docEscape();
      expect(getHost()).toBeNull();
    });

    it('saves Markdown and Converted snippets with name validation and Enter/Escape handling', async () => {
      await chrome.storage.local.set({
        snippets: [{ id: 'old', name: 'Existing', content: 'old content', favorite: true }]
      });
      const fixture = makeFixture({ fieldValue: '# Hi' });
      const { handle, showNotification } = await openModal({ fixture });
      const saveMd = q(handle, '.btn-save-snippet[data-snippet-kind="markdown"]');
      const saveConverted = q(handle, '.btn-save-snippet[data-snippet-kind="converted"]');
      const prompt = q(handle, '.snippet-name-prompt');
      const input = q(handle, '.snippet-name-prompt input');
      const confirmBtn = q(handle, '.confirm-btn');
      const dismissBtn = q(handle, '.dismiss-btn');

      saveMd.click();
      expect(prompt.style.display).toBe('flex');
      expect(saveMd.style.display).toBe('none');
      expect(saveConverted.style.display).toBe('none');

      // Empty name validation
      confirmBtn.click();
      expect(input.classList.contains('error')).toBe(true);
      let stored = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(stored.length).toBe(1);

      // Enter confirms
      input.value = 'My MD Snippet';
      keydown(input, { key: 'Enter' });
      await waitFor(() => prompt.style.display === 'none');
      stored = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(stored.length).toBe(2);
      expect(stored[0]).toEqual({ id: 'old', name: 'Existing', content: 'old content', favorite: true });
      expect(stored[1].name).toBe('My MD Snippet');
      expect(stored[1].content).toBe('# Hi');
      expect(showNotification).toHaveBeenCalledWith('Snippet saved!', 'success');

      // Save Converted Snippet
      saveConverted.click();
      expect(prompt.style.display).toBe('flex');
      input.value = 'Converted Snippet';
      confirmBtn.click();
      await waitFor(() => prompt.style.display === 'none');
      stored = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(stored.length).toBe(3);
      expect(stored[2].name).toBe('Converted Snippet');
      expect(stored[2].content).toContain('[code]');
      expect(stored[2].content).toContain('<h1>Hi</h1>');

      // Escape dismisses the name prompt without closing the modal
      saveMd.click();
      expect(prompt.style.display).toBe('flex');
      keydown(input, { key: 'Escape' });
      expect(prompt.style.display).toBe('none');
      expect(getHost()).not.toBeNull();

      dismissBtn.click();
      expect(prompt.style.display).toBe('none');
      await globalThis.MdSnModal.close();
    });

    it('copies and downloads Markdown and converted output', async () => {
      const fixture = makeFixture({ fieldValue: '**x**' });
      const { handle, showNotification } = await openModal({ fixture });
      const clipboard = navigator.clipboard.writeText;

      q(handle, '[data-action="copy-markdown"]').click();
      await waitFor(() => clipboard.mock.calls.length >= 1);
      expect(clipboard).toHaveBeenCalledWith('**x**');

      q(handle, '[data-action="copy-converted"]').click();
      await waitFor(() => clipboard.mock.calls.length >= 2);
      expect(clipboard.mock.calls[1][0]).toContain('[code]');
      expect(clipboard.mock.calls[1][0]).toContain('<strong>x</strong>');

      const originalCreate = document.createElement.bind(document);
      const anchors = [];
      const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag) => {
        const el = originalCreate(tag);
        if (String(tag).toLowerCase() === 'a') {
          el.click = vi.fn();
          anchors.push(el);
        }
        return el;
      });
      q(handle, '[data-action="download-markdown"]').click();
      q(handle, '[data-action="download-converted"]').click();
      createSpy.mockRestore();
      expect(URL.createObjectURL).toHaveBeenCalled();
      expect(anchors.length).toBe(2);
      expect(anchors[0].download).toMatch(/\.md$/);
      expect(anchors[1].download).toMatch(/\.html$/);
      expect(anchors[0].click).toHaveBeenCalled();
      expect(anchors[1].click).toHaveBeenCalled();
      await tick(5);
      expect(URL.revokeObjectURL).toHaveBeenCalled();
      expect(showNotification).toHaveBeenCalledWith('Download started', 'success');
      await globalThis.MdSnModal.close();
    });
  });

  describe('draft restore lifecycle', () => {
    it('restores a saved draft, selection, banner actions and leaves field untouched', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { key, record } = await seedDraft(fixture, '# Saved draft\n\nBody', {
        selection: { start: 2, end: 5 },
        now: 1700000000000
      });
      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('# Saved draft\n\nBody');
      expect(handle.editor.getSelection()).toEqual({ start: 2, end: 5 });
      const banner = q(handle, '.draft-restore-banner');
      expect(banner.hidden).toBe(false);
      expect(banner.textContent).toMatch(/Unposted Work notes draft restored · saved \d\d:\d\d/);
      expect(q(handle, '.btn-discard-draft')).not.toBeNull();
      // Field is empty -> no "use field text instead"
      expect(q(handle, '.btn-use-field')).toBeNull();
      expect(fixture.textarea.value).toBe('');
      // Restored draft is not re-written to the field.
      expect(fixture.textarea.value).toBe('');
      // Stored record is still the restored draft.
      const stored = await repo.get(key);
      expect(stored.record.content).toBe(record.content);
      expect(stored.record.state).toBe('draft');
      await globalThis.MdSnModal.close();
    });

    it('clamps an out-of-range saved selection on restore', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      await seedDraft(fixture, 'short', { selection: { start: 0, end: 0 } });
      // Force a selection larger than content via direct repo write.
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const stored = (await repo.get(key)).record;
      stored.selection = { start: 2, end: 50 };
      await repo.save(key, stored);
      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('short');
      expect(handle.editor.getSelection()).toEqual({ start: 2, end: 5 });
      await globalThis.MdSnModal.close();
    });

    it('uses field text when active draft content is whitespace-only', async () => {
      const fixture = makeFixture({ fieldValue: 'Current field text' });
      await seedDraft(fixture, '   \n  ');
      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('Current field text');
      expect(q(handle, '.draft-restore-banner').hidden).toBe(true);
      expect(q(handle, '.draft-conflict-overlay').hidden).toBe(true);
      await globalThis.MdSnModal.close();
    });

    it('starts clean after a posted tombstone and starts a new generation on edit', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { key } = await seedDraft(fixture, '# Old draft');
      const posted = await repo.markPosted(key, { baseEpoch: 1 });
      expect(posted.status).toBe('ok');
      expect(posted.record.epoch).toBe(2);

      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('');
      expect(q(handle, '.draft-restore-banner').hidden).toBe(true);

      handle.editor.setValue('# New note');
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.state === 'draft' && res.record.content === '# New note';
      });
      const res = await repo.get(key);
      expect(res.record.epoch).toBeGreaterThan(2);
      await globalThis.MdSnModal.close();
    });

    it('treats a non-empty field after a posted tombstone as a new note', async () => {
      const fixture = makeFixture({ fieldValue: 'Fresh field note' });
      const { key } = await seedDraft(fixture, '# Old draft');
      await repo.markPosted(key, { baseEpoch: 1 });
      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('Fresh field note');
      expect(q(handle, '.draft-restore-banner').hidden).toBe(true);
      await globalThis.MdSnModal.close();
    });

    it('restores an applied draft when the field matches the applied output fingerprint', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const markdown = '# Applied markdown';
      const { key, record } = await seedDraft(fixture, markdown, { selection: { start: 2, end: 9 } });
      const converted = globalThis.markdownServicenow.convertMarkdownToServiceNow(markdown, { customAlerts: {} });
      fixture.textarea.value = converted;
      const hash = await repo.fingerprint(converted);
      const applied = await repo.markApplied(key, {
        baseEpoch: record.epoch,
        outputHash: hash,
        outputLength: converted.length,
        editorRevision: record.revision
      });
      expect(applied.status).toBe('ok');

      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe(markdown);
      expect(handle.editor.getSelection()).toEqual({ start: 2, end: 9 });
      expect(q(handle, '.draft-restore-banner').hidden).toBe(false);
      expect(q(handle, '.draft-restore-banner').textContent).toMatch(/Unposted Work notes draft restored/);
      expect(q(handle, '.draft-restore-banner').textContent).toContain('Last applied output matches the field');
      // Field still holds converted output and modal did not rewrite it.
      expect(fixture.textarea.value).toBe(converted);
      await globalThis.MdSnModal.close();
    });

    it('restores a newer draft after apply and notes it is not yet reapplied', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const markdown = '# Applied markdown';
      const { key, record } = await seedDraft(fixture, markdown);
      const converted = globalThis.markdownServicenow.convertMarkdownToServiceNow(markdown, { customAlerts: {} });
      fixture.textarea.value = converted;
      const hash = await repo.fingerprint(converted);
      const appliedRes = await repo.markApplied(key, {
        baseEpoch: record.epoch,
        outputHash: hash,
        outputLength: converted.length,
        editorRevision: record.revision
      });
      const newer = globalThis.MdSnDraftProtocol.markEdited(appliedRes.record, {
        content: '# Newer draft edit',
        selection: { start: 0, end: 3 },
        now: 1700000005000
      });
      const saved = await repo.save(key, newer, { baseEpoch: appliedRes.record.epoch });
      expect(saved.status).toBe('ok');

      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('# Newer draft edit');
      expect(q(handle, '.draft-restore-banner').hidden).toBe(false);
      expect(q(handle, '.draft-restore-banner').textContent).toContain('Not yet reapplied to the field');
      await globalThis.MdSnModal.close();
    });

    it('restores a draft when the field matches the raw Markdown content', async () => {
      const fixture = makeFixture({ fieldValue: '# Same markdown' });
      await seedDraft(fixture, '# Same markdown');
      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('# Same markdown');
      expect(q(handle, '.draft-restore-banner').hidden).toBe(false);
      expect(q(handle, '.draft-conflict-overlay').hidden).toBe(true);
      await globalThis.MdSnModal.close();
    });
  });

  describe('conflict chooser', () => {
    async function openConflict() {
      const fixture = makeFixture({ fieldValue: 'Current field text' });
      const { key } = await seedDraft(fixture, 'Saved markdown content', { now: 1700000000000 });
      const result = await openModal({ fixture });
      return { ...result, key };
    }

    it('shows a blocking chooser with previews and preserves both texts', async () => {
      const { handle, key, fixture } = await openConflict();
      const overlay = q(handle, '.draft-conflict-overlay');
      expect(overlay.hidden).toBe(false);
      expect(q(handle, '.conflict-field-preview').textContent).toBe('Current field text');
      expect(q(handle, '.conflict-saved-preview').textContent).toBe('Saved markdown content');
      expect(q(handle, '.btn-conflict-use-field').textContent).toBe('Use current field text');
      expect(q(handle, '.btn-conflict-restore-saved').textContent).toMatch(/^Restore saved Markdown from \d\d:\d\d$/);
      expect(handle.editor.getValue()).toBe('Current field text');
      expect(q(handle, '.btn-apply').disabled).toBe(true);
      // Closing while the chooser is pending keeps stored draft and field unchanged.
      const stored = await repo.get(key);
      expect(stored.record.content).toBe('Saved markdown content');
      expect(stored.record.state).toBe('draft');
      expect(fixture.textarea.value).toBe('Current field text');
      await globalThis.MdSnModal.close();
      expect(getHost()).toBeNull();
    });

    it('Restore saved Markdown loads the saved draft and shows the restored banner', async () => {
      const { handle, key, fixture } = await openConflict();
      q(handle, '.btn-conflict-restore-saved').click();
      expect(q(handle, '.draft-conflict-overlay').hidden).toBe(true);
      expect(handle.editor.getValue()).toBe('Saved markdown content');
      expect(q(handle, '.btn-apply').disabled).toBe(false);
      expect(q(handle, '.draft-restore-banner').hidden).toBe(false);
      expect(q(handle, '.btn-use-field')).not.toBeNull();
      expect(q(handle, '.btn-discard-draft')).not.toBeNull();
      expect(fixture.textarea.value).toBe('Current field text');
      const stored = await repo.get(key);
      expect(stored.record.content).toBe('Saved markdown content');
      await globalThis.MdSnModal.close();
    });

    it('Use current field text loads field text, keeps stored draft untouched until an edit', async () => {
      const { handle, key, fixture } = await openConflict();
      q(handle, '.btn-conflict-use-field').click();
      expect(q(handle, '.draft-conflict-overlay').hidden).toBe(true);
      expect(handle.editor.getValue()).toBe('Current field text');
      expect(q(handle, '.draft-kept-banner').hidden).toBe(false);
      expect(q(handle, '.draft-kept-banner').textContent).toContain('Saved draft kept in storage');
      expect(q(handle, '.btn-apply').disabled).toBe(false);
      let stored = await repo.get(key);
      expect(stored.record.content).toBe('Saved markdown content');
      expect(fixture.textarea.value).toBe('Current field text');

      // Editing overwrites the old draft via autosave.
      handle.editor.setValue('Edited field text');
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === 'Edited field text';
      });
      stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');
      expect(stored.record.content).toBe('Edited field text');
      await globalThis.MdSnModal.close();
    });
  });

  describe('page fallback (session-only drafts)', () => {
    it('uses sessionStorage and never writes draft records to chrome.storage', async () => {
      const fixture = makeFixture({ fieldValue: '', withIdentity: false });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      expect(identity.recordType).toBe('page');
      expect(globalThis.MdSnJournalContext.shouldPersist(identity)).toBe(false);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const sessionKey = 'mdSn_session_draft:' + key;

      const { handle } = await openModal({ fixture, timings: { previewDebounceMs: 5, autosaveDebounceMs: 10, autosaveMaxWaitMs: 30 } });
      expect(handle.persist).toBe(false);
      const warning = q(handle, '.draft-warning-banner');
      expect(warning.hidden).toBe(false);
      expect(warning.textContent).toMatch(/this tab only|session-only/i);

      handle.editor.setValue('# Session note');
      await waitFor(() => q(handle, '.status-draft').textContent.indexOf('Draft saved · ') === 0);

      const allStorage = await chrome.storage.local.get(null);
      const chromeKeys = Object.keys(allStorage).filter((k) => k.indexOf('mdsn.drafts.v1.') === 0);
      expect(chromeKeys.length).toBe(0);
      const raw = window.sessionStorage.getItem(sessionKey);
      expect(raw).toBeTruthy();
      const parsed = JSON.parse(raw);
      expect(globalThis.MdSnDraftProtocol.validateRecord(parsed)).toBe(true);
      expect(parsed.content).toBe('# Session note');

      await globalThis.MdSnModal.close();
      expect(getHost()).toBeNull();

      // Re-open restores the session-only draft.
      const second = await openModal({ fixture });
      expect(second.handle.editor.getValue()).toBe('# Session note');
      expect(q(second.handle, '.draft-restore-banner').hidden).toBe(false);
      expect(q(second.handle, '.draft-warning-banner').hidden).toBe(false);
      await globalThis.MdSnModal.close();
    });

    it('marks session-only drafts applied after apply and restores them when the field matches converted output', async () => {
      const fixture = makeFixture({ fieldValue: '', withIdentity: false });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const sessionKey = 'mdSn_session_draft:' + key;
      const applyField = vi.fn(async (markdown, converted) => {
        fixture.textarea.value = converted;
        return { ok: true };
      });
      const opened = await openModal({ fixture, applyField });
      const { handle, showNotification } = opened;
      handle.editor.setValue('# Applied session note');
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      expect(applyField).toHaveBeenCalledTimes(1);
      expect(showNotification).toHaveBeenCalledWith('Applied!', 'success');
      const raw = JSON.parse(window.sessionStorage.getItem(sessionKey));
      expect(raw.state).toBe('applied');
      expect(raw.content).toBe('# Applied session note');
      expect(raw.lastApplied.outputHash).toBeTruthy();
      const allStorage = await chrome.storage.local.get(null);
      expect(Object.keys(allStorage).filter((k) => k.indexOf('mdsn.drafts.v1.') === 0).length).toBe(0);

      // Reopen with field containing converted output -> restore-applied.
      const reopened = await openModal({ fixture });
      expect(reopened.handle.editor.getValue()).toBe('# Applied session note');
      expect(q(reopened.handle, '.draft-restore-banner').hidden).toBe(false);
      expect(q(reopened.handle, '.draft-restore-banner').textContent).toContain('Last applied output matches the field');
      await globalThis.MdSnModal.close();
    });
  });

  describe('autosave and close paths', () => {
    it('autosaves after debounce, shows saved status and survives close/reopen', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle, key } = await (async () => {
        const opened = await openModal({ fixture });
        const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
        return { ...opened, key: globalThis.MdSnDraftProtocol.makeKey(identity) };
      })();

      handle.editor.setValue('# Autosaved');
      expect(q(handle, '.status-draft').textContent).toBe('Saving…');
      const immediate = await repo.get(key);
      expect(immediate.record).toBeNull();

      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === '# Autosaved';
      });
      await waitFor(() => /^Draft saved · \d\d:\d\d$/.test(q(handle, '.status-draft').textContent));
      expect(q(handle, '.status-draft').classList.contains('is-saved')).toBe(true);

      handle.editor.setValue('# Autosaved second');
      q(handle, '.btn-cancel').click();
      await waitFor(() => getHost() === null);
      const afterClose = await repo.get(key);
      expect(afterClose.record.state).toBe('draft');
      expect(afterClose.record.content).toBe('# Autosaved second');

      const reopened = await openModal({ fixture });
      expect(reopened.handle.editor.getValue()).toBe('# Autosaved second');
      expect(q(reopened.handle, '.draft-restore-banner').hidden).toBe(false);
      await globalThis.MdSnModal.close();
    });

    it('honors maxWaitMs during continuous typing', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle, key } = await (async () => {
        const opened = await openModal({
          fixture,
          timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 25 }
        });
        const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
        return { ...opened, key: globalThis.MdSnDraftProtocol.makeKey(identity) };
      })();
      handle.editor.setValue('# Rapid 1');
      await tick(10);
      handle.editor.setValue('# Rapid 2');
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === '# Rapid 2';
      }, { timeout: 300 });
      await globalThis.MdSnModal.close();
    });

    it('flushes pending edits on X, Close, Escape, and overlay click without discarding', async () => {
      const paths = ['x', 'close', 'escape', 'overlay'];
      for (const path of paths) {
        const fixture = makeFixture({ fieldValue: '' });
        const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
        const key = globalThis.MdSnDraftProtocol.makeKey(identity);
        const { handle } = await openModal({
          fixture,
          timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
        });
        const content = '# Flushed via ' + path;
        handle.editor.setValue(content);
        if (path === 'x') q(handle, '.close-btn').click();
        else if (path === 'close') q(handle, '.btn-cancel').click();
        else if (path === 'escape') {
          document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        } else {
          q(handle, '.overlay').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
        }
        await waitFor(() => !document.querySelector('.md-sn-modal-host'));
        const stored = await repo.get(key);
        expect(stored.record).not.toBeNull();
        expect(stored.record.state).toBe('draft');
        expect(stored.record.content).toBe(content);
        expect(window.__mdSnModalOpen).toBeFalsy();
        await tick(0);
      }
      // Remove fixtures from this test; modal closes each loop.
      document.body.innerHTML = '';
    });

    it('flushes pending edits on pagehide and visibilitychange (best effort)', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });
      handle.editor.setValue('# Pagehide draft');
      window.dispatchEvent(new window.Event('pagehide'));
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === '# Pagehide draft';
      });
      // Closing after the pagehide flush still works; no duplicate record errors.
      await globalThis.MdSnModal.close();
      expect(getHost()).toBeNull();
    });

    it('retries a failed close-save from the inline confirm bar', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const originalSend = chrome.runtime.sendMessage.getMockImplementation();
      let failSaves = true;
      chrome.runtime.sendMessage.mockImplementation((message, cb) => {
        if (failSaves && message && message.action === 'mdsn.draft.save') {
          const response = { status: 'error', error: 'temporary failure' };
          if (typeof cb === 'function') cb(response);
          return Promise.resolve(response);
        }
        return originalSend(message, cb);
      });
      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });
      handle.editor.setValue('# Retry close draft');
      q(handle, '.close-btn').click();
      await waitFor(() => q(handle, '.close-confirm-banner').hidden === false);
      expect(getHost()).not.toBeNull();
      failSaves = false;
      q(handle, '.btn-retry-close').click();
      await waitFor(() => getHost() === null);
      const stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');
      expect(stored.record.content).toBe('# Retry close draft');
      chrome.runtime.sendMessage.mockImplementation(originalSend);
    });

    it('saves empty content as an active empty edit state, not a tombstone', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const { handle } = await openModal({ fixture, timings: { previewDebounceMs: 5, autosaveDebounceMs: 500 } });
      handle.editor.setValue('# temp');
      await handle.flushDraft('test');
      handle.editor.setValue('');
      await handle.flushDraft('test');
      const stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');
      expect(stored.record.content).toBe('');
      expect(globalThis.MdSnDraftProtocol.isTombstone(stored.record)).toBe(false);
      await globalThis.MdSnModal.close();

      const reopened = await openModal({ fixture });
      expect(reopened.handle.editor.getValue()).toBe('');
      expect(q(reopened.handle, '.draft-restore-banner').hidden).toBe(true);
      await globalThis.MdSnModal.close();
    });

    it('shows Not saved — Retry on failure, retries without data loss, and offers close without saving', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const originalSend = chrome.runtime.sendMessage.getMockImplementation();
      let failSaves = true;
      chrome.runtime.sendMessage.mockImplementation((message, cb) => {
        if (failSaves && message && message.action === 'mdsn.draft.save') {
          const response = { status: 'error', error: 'storage full' };
          if (typeof cb === 'function') cb(response);
          return Promise.resolve(response);
        }
        return originalSend(message, cb);
      });

      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 10, autosaveMaxWaitMs: 30 }
      });
      handle.editor.setValue('# Unsaved edit');
      await waitFor(() => q(handle, '.status-draft').textContent === 'Not saved — Retry');
      expect(q(handle, '.status-draft').classList.contains('is-error')).toBe(true);
      const retryBtn = q(handle, '.draft-retry-btn');
      expect(retryBtn.hidden).toBe(false);
      expect(handle.editor.getValue()).toBe('# Unsaved edit');
      let stored = await repo.get(key);
      expect(stored.record).toBeNull();

      // Retry after storage recovers.
      failSaves = false;
      retryBtn.click();
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === '# Unsaved edit';
      });
      await waitFor(() => /^Draft saved · \d\d:\d\d$/.test(q(handle, '.status-draft').textContent));
      expect(retryBtn.hidden).toBe(true);

      // Close-time failure keeps the modal open with choices.
      failSaves = true;
      handle.editor.setValue('# Close fails');
      q(handle, '.btn-cancel').click();
      await waitFor(() => q(handle, '.close-confirm-banner').hidden === false);
      expect(getHost()).not.toBeNull();
      expect(q(handle, '.close-confirm-banner').textContent).toContain("Couldn't save your draft before closing.");
      expect(q(handle, '.btn-retry-close')).not.toBeNull();
      expect(q(handle, '.btn-close-without-saving')).not.toBeNull();
      expect(handle.editor.getValue()).toBe('# Close fails');

      q(handle, '.btn-close-without-saving').click();
      expect(getHost()).toBeNull();
      stored = await repo.get(key);
      expect(stored.record.content).toBe('# Unsaved edit');
      expect(stored.record.state).toBe('draft');
      chrome.runtime.sendMessage.mockImplementation(originalSend);
    });
  });

  describe('apply', () => {
    it('flushes, calls applyField with markdown + converted output, marks applied and closes', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const writeSpy = vi.spyOn(fixture.adapter, 'write');
      const applyField = vi.fn(async () => ({ ok: true }));
      const onApply = vi.fn();
      const opened = await openModal({
        fixture,
        applyField,
        options: { onApply },
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });
      const { handle, showNotification } = opened;
      const markdown = '# Hi\n\n**bold**';
      handle.editor.setValue(markdown);
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);

      expect(applyField).toHaveBeenCalledTimes(1);
      const expectedConverted = globalThis.markdownServicenow.convertMarkdownToServiceNow(markdown, { customAlerts: {} });
      expect(applyField).toHaveBeenCalledWith(markdown, expectedConverted);
      expect(expectedConverted).toContain('[code]');
      expect(writeSpy).not.toHaveBeenCalled();
      expect(fixture.textarea.value).toBe('');

      const stored = await repo.get(key);
      expect(stored.record).not.toBeNull();
      expect(stored.record.state).toBe('applied');
      expect(stored.record.content).toBe(markdown);
      const hash = await repo.fingerprint(expectedConverted);
      expect(stored.record.lastApplied.outputHash).toBe(hash);
      expect(stored.record.lastApplied.outputLength).toBe(expectedConverted.length);
      expect(stored.record.lastApplied.editorRevision).toBe(stored.record.revision);
      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onApply.mock.calls[0][0].markdown).toBe(markdown);
      expect(onApply.mock.calls[0][0].converted).toBe(expectedConverted);
      expect(onApply.mock.calls[0][0].outputHash).toBe(hash);
      expect(onApply.mock.calls[0][0].record.state).toBe('applied');
      expect(showNotification).toHaveBeenCalledWith('Applied!', 'success');
      expect(window.__mdSnModalOpen).toBeFalsy();
    });

    it('applies without creating a draft when nothing changed and there is no draft record', async () => {
      const fixture = makeFixture({ fieldValue: '# Existing field' });
      const applyField = vi.fn(async () => ({ ok: true }));
      const { handle, showNotification } = await openModal({ fixture, applyField });
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      expect(applyField).toHaveBeenCalledTimes(1);
      expect(applyField.mock.calls[0][0]).toBe('# Existing field');
      expect(showNotification).toHaveBeenCalledWith('Applied!', 'success');
    });

    it('keeps the modal open and shows an error banner when applyField fails, then allows retry', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const applyField = vi.fn()
        .mockResolvedValueOnce({ ok: false, error: 'Field is read-only' })
        .mockResolvedValue({ ok: true });
      const showNotification = vi.fn();
      const { handle } = await openModal({
        fixture,
        applyField,
        showNotification,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500 }
      });
      handle.editor.setValue('# Hi');
      q(handle, '.btn-apply').click();
      await waitFor(() => q(handle, '.apply-error-banner').hidden === false);
      expect(q(handle, '.apply-error-banner').textContent).toContain('Apply failed: Field is read-only');
      expect(getHost()).not.toBeNull();
      expect(handle.editor.getValue()).toBe('# Hi');
      expect(q(handle, '.btn-apply').disabled).toBe(false);
      expect(showNotification).toHaveBeenCalledWith('Error: Field is read-only', 'error');
      let stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');
      expect(stored.record.lastApplied).toBeNull();

      // Retry succeeds and closes.
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      stored = await repo.get(key);
      expect(stored.record.state).toBe('applied');
      expect(showNotification).toHaveBeenCalledWith('Applied!', 'success');
    });

    it('treats a rejected applyField promise as a failed apply', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const applyField = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ ok: true });
      const { handle, showNotification } = await openModal({ fixture, applyField });
      handle.editor.setValue('# Hi');
      q(handle, '.btn-apply').click();
      await waitFor(() => q(handle, '.apply-error-banner').hidden === false);
      expect(q(handle, '.apply-error-banner').textContent).toContain('Apply failed: boom');
      expect(getHost()).not.toBeNull();
      expect(showNotification).toHaveBeenCalledWith('Error: boom', 'error');
      await globalThis.MdSnModal.close();
    });

    it('still applies the field when saving the draft fails, warns and closes', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const originalSend = chrome.runtime.sendMessage.getMockImplementation();
      chrome.runtime.sendMessage.mockImplementation((message, cb) => {
        if (message && (message.action === 'mdsn.draft.save' || message.action === 'mdsn.draft.applied')) {
          const response = { status: 'error', error: 'storage unavailable' };
          if (typeof cb === 'function') cb(response);
          return Promise.resolve(response);
        }
        return originalSend(message, cb);
      });
      const applyField = vi.fn(async () => ({ ok: true }));
      const showNotification = vi.fn();
      const { handle } = await openModal({
        fixture,
        applyField,
        showNotification,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });
      handle.editor.setValue('# Apply even if save fails');
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      expect(applyField).toHaveBeenCalledTimes(1);
      expect(showNotification).toHaveBeenCalledWith(
        'Applied to field, but draft status could not be updated',
        'error'
      );
      chrome.runtime.sendMessage.mockImplementation(originalSend);
    });
  });

  describe('discard draft', () => {
    it('requires inline confirmation, tombstones the draft, leaves the field unchanged and closes', async () => {
      const fixture = makeFixture({ fieldValue: '# Same text' });
      const { key } = await seedDraft(fixture, '# Same text', { now: 1700000000000 });
      const { handle, showNotification } = await openModal({ fixture });
      expect(q(handle, '.draft-restore-banner').hidden).toBe(false);
      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();

      q(handle, '.btn-discard-draft').click();
      expect(q(handle, '.draft-restore-banner').textContent).toContain('Discard this draft?');
      expect(q(handle, '.btn-confirm-discard')).not.toBeNull();
      // Cancel keeps the banner and draft.
      q(handle, '.btn-cancel-discard').click();
      expect(q(handle, '.btn-discard-draft')).not.toBeNull();
      let stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');

      q(handle, '.btn-discard-draft').click();
      q(handle, '.btn-confirm-discard').click();
      await waitFor(() => getHost() === null);
      stored = await repo.get(key);
      expect(stored.record.state).toBe('discarded');
      expect(stored.record.content).toBe('');
      expect(stored.record.epoch).toBeGreaterThan(1);
      expect(fixture.textarea.value).toBe('# Same text');
      expect(showNotification).toHaveBeenCalledWith('Draft discarded — ServiceNow field unchanged', 'success');

      // Re-open starts fresh from the field text without restoring the discarded draft.
      const reopened = await openModal({ fixture });
      expect(reopened.handle.editor.getValue()).toBe('# Same text');
      expect(q(reopened.handle, '.draft-restore-banner').hidden).toBe(true);
      await globalThis.MdSnModal.close();
    });

    it('cancels discard confirmation with Escape without closing the modal', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      await seedDraft(fixture, '# Saved draft');
      const { handle } = await openModal({ fixture });
      q(handle, '.btn-discard-draft').click();
      expect(q(handle, '.btn-confirm-discard')).not.toBeNull();
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(q(handle, '.btn-confirm-discard')).toBeNull();
      expect(q(handle, '.btn-discard-draft')).not.toBeNull();
      expect(getHost()).not.toBeNull();
      await globalThis.MdSnModal.close();
    });
  });

  describe('external draft changes', () => {
    it('reloads a clean editor when another tab writes the draft', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });
      const other = globalThis.MdSnDraftProtocol.createRecord(identity, {
        content: '# From another tab',
        selection: { start: 0, end: 0 },
        writerId: 'other-tab',
        now: 1700000001000
      });
      await chrome.storage.local.set({ [key]: other });
      await waitFor(() => handle.editor.getValue() === '# From another tab');
      const notice = q(handle, '.draft-external-notice');
      expect(notice.hidden).toBe(false);
      expect(notice.textContent).toContain('Draft changed in another tab');
      expect(notice.textContent).toContain('reloaded');
      await globalThis.MdSnModal.close();
    });

    it('does not silently overwrite unsaved edits and supports Reload draft / Keep mine', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const { handle, showNotification } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });
      handle.editor.setValue('My local edit');
      const external = globalThis.MdSnDraftProtocol.createRecord(identity, {
        content: '# External draft',
        selection: { start: 0, end: 0 },
        writerId: 'other-tab',
        now: 1700000002000
      });
      await chrome.storage.local.set({ [key]: external });
      await waitFor(() => q(handle, '.draft-external-notice').hidden === false);
      expect(q(handle, '.draft-external-notice').textContent).toContain('Draft changed in another tab');
      expect(q(handle, '.draft-external-notice').textContent).toContain('unsaved edits');
      expect(handle.editor.getValue()).toBe('My local edit');
      let stored = await repo.get(key);
      expect(stored.record.content).toBe('# External draft');

      // Reload draft loads external content and dismisses the conflict notice.
      q(handle, '.btn-reload-draft').click();
      await waitFor(() => handle.editor.getValue() === '# External draft');
      expect(q(handle, '.draft-external-notice').hidden).toBe(true);
      expect(q(handle, '.status-draft').textContent).toContain('Draft saved ·');

      // Dirty again, external change, then Keep mine overwrites storage.
      handle.editor.setValue('My newer local edit');
      const newer = globalThis.MdSnDraftProtocol.markEdited(stored.record, {
        content: '# External third',
        selection: { start: 0, end: 0 },
        writerId: 'other-tab',
        now: 1700000003000
      });
      await repo.save(key, newer, { baseEpoch: stored.record.epoch });
      await waitFor(() => q(handle, '.draft-external-notice').hidden === false);
      expect(q(handle, '.draft-external-notice').textContent).toContain('unsaved edits');
      q(handle, '.btn-keep-mine').click();
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === 'My newer local edit';
      });
      expect(handle.editor.getValue()).toBe('My newer local edit');
      expect(q(handle, '.draft-external-notice').hidden).toBe(true);
      expect(showNotification).not.toHaveBeenCalledWith('Error: Unknown error', 'error');
      await globalThis.MdSnModal.close();
    });

    it('shows a conflict notice when a save response reports a conflict and supports Reload draft', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const originalSend = chrome.runtime.sendMessage.getMockImplementation();
      const conflicting = globalThis.MdSnDraftProtocol.createRecord(identity, {
        content: '# Storage winner',
        selection: { start: 0, end: 0 },
        writerId: 'other-tab',
        now: 1700000004000
      });
      conflicting.epoch = 2;
      let conflictOnce = true;
      chrome.runtime.sendMessage.mockImplementation((message, cb) => {
        if (conflictOnce && message && message.action === 'mdsn.draft.save') {
          conflictOnce = false;
          const response = { status: 'conflict', record: conflicting };
          if (typeof cb === 'function') cb(response);
          return Promise.resolve(response);
        }
        return originalSend(message, cb);
      });
      await chrome.storage.local.set({ [key]: conflicting });

      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 10, autosaveMaxWaitMs: 30 }
      });
      handle.editor.setValue('# Mine');
      await waitFor(() => q(handle, '.status-draft').textContent === 'Draft changed in another tab');
      expect(q(handle, '.draft-external-notice').hidden).toBe(false);
      expect(q(handle, '.draft-external-notice').textContent).toContain('latest edit was not saved');
      expect(handle.editor.getValue()).toBe('# Mine');

      q(handle, '.btn-reload-draft').click();
      await waitFor(() => handle.editor.getValue() === '# Storage winner');
      expect(q(handle, '.status-draft').textContent).toContain('Draft saved ·');
      chrome.runtime.sendMessage.mockImplementation(originalSend);
      await globalThis.MdSnModal.close();
    });
  });

  describe('fallbacks, edge cases and error paths', () => {
    it('supports legacy options.textarea with a fallback adapter and default applyField via adapter.write', async () => {
      const textarea = document.createElement('textarea');
      textarea.id = 'plain-legacy-field';
      textarea.value = '';
      document.body.appendChild(textarea);
      const inputEvents = vi.fn();
      const changeEvents = vi.fn();
      textarea.addEventListener('input', inputEvents);
      textarea.addEventListener('change', changeEvents);

      // Minimal options: no adapter, no applyField, no showNotification, no markdownServicenow option.
      const raw = globalThis.MdSnModal.open({
        textarea,
        previewDebounceMs: 5,
        autosaveDebounceMs: 500,
        autosaveMaxWaitMs: 1000
      });
      const handle = await raw;
      expect(handle.editor.getValue()).toBe('');
      handle.editor.setValue('# Legacy');
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      expect(textarea.value).toContain('[code]');
      expect(textarea.value).toContain('<h1>Legacy</h1>');
      expect(inputEvents).toHaveBeenCalled();
      expect(changeEvents).toHaveBeenCalled();
      // Session-only page fallback had no warning callback; modal still closed cleanly.
      expect(window.__mdSnModalOpen).toBeFalsy();

      // Recognized journal textarea via options.textarea uses MdSnJournalAdapters.createAdapter.
      const fixture = makeFixture({ fieldValue: 'Journal text' });
      const recognized = await globalThis.MdSnModal.open({
        textarea: fixture.textarea,
        previewDebounceMs: 5,
        autosaveDebounceMs: 500
      });
      expect(recognized.editor.getValue()).toBe('Journal text');
      await globalThis.MdSnModal.close();
    });

    it('handles a missing/broken Markdown library in preview, output, snippet save and apply', async () => {
      const fixture = makeFixture({ fieldValue: '# Title' });
      const applyField = vi.fn(async () => ({ ok: true }));
      const { handle, showNotification } = await openModal({
        fixture,
        applyField,
        options: { markdownServicenow: {} }
      });
      expect(q(handle, '.preview-content').textContent).toBe('Preview unavailable');
      expect(q(handle, '.output-content').textContent).toBe('');

      // Save Converted Snippet falls back to the raw Markdown.
      q(handle, '.btn-save-snippet[data-snippet-kind="converted"]').click();
      const input = q(handle, '.snippet-name-prompt input');
      input.value = 'Raw fallback';
      keydown(input, { key: 'Enter' });
      await waitFor(() => q(handle, '.snippet-name-prompt').style.display === 'none');
      const stored = (await chrome.storage.local.get(['snippets'])).snippets;
      expect(stored[0].name).toBe('Raw fallback');
      expect(stored[0].content).toBe('# Title');

      q(handle, '.btn-apply').click();
      await waitFor(() => q(handle, '.apply-error-banner').hidden === false);
      expect(q(handle, '.apply-error-banner').textContent).toContain('Conversion failed');
      expect(showNotification).toHaveBeenCalledWith('Error: markdown-servicenow library not loaded', 'error');
      expect(applyField).not.toHaveBeenCalled();
      expect(getHost()).not.toBeNull();

      // Copy/Download Converted also surface conversion errors.
      q(handle, '[data-action="copy-converted"]').click();
      q(handle, '[data-action="download-converted"]').click();
      await waitFor(() => showNotification.mock.calls.filter((c) => c[0].indexOf('Conversion error') === 0).length >= 2);
      q(handle, '.close-btn').click();
      expect(getHost()).toBeNull();
    });

    it('Use field text instead on an applied draft keeps the stored draft, then Discard removes it', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const markdown = '# Applied markdown';
      const { key, record } = await seedDraft(fixture, markdown);
      const converted = globalThis.markdownServicenow.convertMarkdownToServiceNow(markdown, { customAlerts: {} });
      fixture.textarea.value = converted;
      const hash = await repo.fingerprint(converted);
      await repo.markApplied(key, {
        baseEpoch: record.epoch,
        outputHash: hash,
        outputLength: converted.length,
        editorRevision: record.revision
      });

      const { handle, showNotification } = await openModal({ fixture });
      expect(q(handle, '.btn-use-field')).not.toBeNull();
      q(handle, '.btn-use-field').click();
      expect(handle.editor.getValue()).toBe(converted);
      expect(q(handle, '.draft-kept-banner').hidden).toBe(false);
      expect(q(handle, '.draft-kept-banner').classList.contains('draft-restore-banner')).toBe(false);
      let stored = await repo.get(key);
      expect(stored.record.state).toBe('applied');
      expect(stored.record.content).toBe(markdown);
      expect(fixture.textarea.value).toBe(converted);

      q(handle, '.btn-discard-draft').click();
      expect(q(handle, '.draft-kept-banner').textContent).toContain('Discard this draft?');
      q(handle, '.btn-confirm-discard').click();
      await waitFor(() => getHost() === null);
      stored = await repo.get(key);
      expect(stored.record.state).toBe('discarded');
      expect(fixture.textarea.value).toBe(converted);
      expect(showNotification).toHaveBeenCalledWith('Draft discarded — ServiceNow field unchanged', 'success');
    });

    it('reports discard failures and conflicts without closing or changing the field', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { key } = await seedDraft(fixture, '# Draft to discard');
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const originalSend = chrome.runtime.sendMessage.getMockImplementation();
      let mode = 'error';
      const otherRecord = globalThis.MdSnDraftProtocol.createRecord(identity, {
        content: '# Other tab draft',
        now: 1700000000000
      });
      chrome.runtime.sendMessage.mockImplementation((message, cb) => {
        if (message && message.action === 'mdsn.draft.discarded') {
          const response = mode === 'error'
            ? { status: 'error', error: 'repository down' }
            : { status: 'conflict', record: otherRecord };
          if (typeof cb === 'function') cb(response);
          return Promise.resolve(response);
        }
        return originalSend(message, cb);
      });
      const { handle, showNotification } = await openModal({ fixture });
      q(handle, '.btn-discard-draft').click();
      q(handle, '.btn-confirm-discard').click();
      await waitFor(() => q(handle, '.status-draft').textContent === 'Not saved — Retry');
      expect(showNotification).toHaveBeenCalledWith('Could not discard draft: repository down', 'error');
      expect(getHost()).not.toBeNull();
      let stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');

      mode = 'conflict';
      q(handle, '.btn-confirm-discard').click();
      await waitFor(() => q(handle, '.draft-external-notice').hidden === false);
      expect(q(handle, '.draft-external-notice').textContent).toContain('latest edit was not saved');
      expect(showNotification).toHaveBeenCalledWith('Draft changed in another tab — reload before discarding', 'error');
      expect(fixture.textarea.value).toBe('');
      chrome.runtime.sendMessage.mockImplementation(originalSend);
      await globalThis.MdSnModal.close();
      await waitFor(() => getHost() === null);
    });

    it('shows a load-failure status, keeps working in memory and can recover on save', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const originalSend = chrome.runtime.sendMessage.getMockImplementation();
      chrome.runtime.sendMessage.mockImplementation((message, cb) => {
        if (message && message.action === 'mdsn.draft.get') {
          return Promise.reject(new Error('repository unavailable'));
        }
        return originalSend(message, cb);
      });
      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 10, autosaveMaxWaitMs: 30 }
      });
      expect(q(handle, '.status-draft').textContent).toBe('Draft unavailable — changes kept in memory');
      expect(handle.editor.getValue()).toBe('');
      chrome.runtime.sendMessage.mockImplementation(originalSend);
      handle.editor.setValue('# Recovered draft');
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === '# Recovered draft';
      });
      await globalThis.MdSnModal.close();
    });

    it('ignores irrelevant/invalid storage changes and reloads when another tab clears the draft', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const { key: seededKey, record: seededRecord } = await seedDraft(fixture, '# Existing draft');
      expect(seededKey).toBe(key);
      const { handle } = await openModal({ fixture });
      expect(handle.editor.getValue()).toBe('# Existing draft');

      // Irrelevant key and invalid record are ignored.
      await chrome.storage.local.set({ someOtherKey: 123 });
      await chrome.storage.local.set({ [key]: { not: 'a record' } });
      await tick(10);
      expect(handle.editor.getValue()).toBe('# Existing draft');
      expect(q(handle, '.draft-external-notice').hidden).toBe(true);

      // Valid tombstone written by another tab clears the clean editor back to field text.
      const tombstone = globalThis.MdSnDraftProtocol.markDiscarded(seededRecord);
      await chrome.storage.local.set({ [key]: tombstone });
      await waitFor(() => handle.editor.getValue() === '');
      const notice = q(handle, '.draft-external-notice');
      expect(notice.hidden).toBe(false);
      expect(notice.textContent).toContain('Draft was cleared in another tab');
      expect(q(handle, '.status-draft').textContent).toBe('No changes yet');
      q(handle, '.btn-dismiss-notice').click();
      expect(notice.hidden).toBe(true);

      // Removing the key (undefined newValue) is ignored.
      await chrome.storage.local.remove(key);
      await tick(10);
      expect(handle.editor.getValue()).toBe('');
      await globalThis.MdSnModal.close();
    });

    it('Keep mine saves a fresh draft when no in-memory record exists, and can overwrite an external tombstone', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const { handle } = await openModal({
        fixture,
        timings: { previewDebounceMs: 5, autosaveDebounceMs: 500, autosaveMaxWaitMs: 1000 }
      });

      handle.editor.setValue('My first edit');
      const external = globalThis.MdSnDraftProtocol.createRecord(identity, {
        content: '# External draft',
        now: 1700000002000
      });
      await chrome.storage.local.set({ [key]: external });
      await waitFor(() => q(handle, '.draft-external-notice').hidden === false);
      q(handle, '.btn-keep-mine').click();
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === 'My first edit';
      });
      expect(q(handle, '.draft-external-notice').hidden).toBe(true);

      // External tombstone with a higher epoch while local edits exist.
      const saved = await repo.get(key);
      const tombstone = globalThis.MdSnDraftProtocol.markDiscarded(saved.record);
      expect(tombstone.epoch).toBeGreaterThan(1);
      handle.editor.setValue('Mine after tombstone');
      await chrome.storage.local.set({ [key]: tombstone });
      await waitFor(() => q(handle, '.draft-external-notice').hidden === false);
      q(handle, '.btn-keep-mine').click();
      await waitFor(async () => {
        const res = await repo.get(key);
        return res.record && res.record.content === 'Mine after tombstone';
      });
      const stored = await repo.get(key);
      expect(stored.record.state).toBe('draft');
      expect(stored.record.epoch).toBeGreaterThan(tombstone.epoch);
      await globalThis.MdSnModal.close();
    });

    it('uses converted/outputHash returned by applyField and handles false/undefined results', async () => {
      // Returned converted + outputHash are used for the applied record.
      const fixture = makeFixture({ fieldValue: '' });
      const applyField = vi.fn(async () => ({
        ok: true,
        converted: '<code>custom output</code>',
        outputHash: 'hash-from-apply'
      }));
      const { handle } = await openModal({ fixture, applyField });
      handle.editor.setValue('# Custom');
      q(handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const key = globalThis.MdSnDraftProtocol.makeKey(identity);
      const stored = await repo.get(key);
      expect(stored.record.state).toBe('applied');
      expect(stored.record.lastApplied.outputHash).toBe('hash-from-apply');
      expect(stored.record.lastApplied.outputLength).toBe('<code>custom output</code>'.length);

      // false -> failure; then undefined -> success.
      const fixture2 = makeFixture({ fieldValue: '# Existing', sysId: 'other-record-2' });
      const applyField2 = vi.fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(undefined);
      const opened = await openModal({ fixture: fixture2, applyField: applyField2 });
      q(opened.handle, '.btn-apply').click();
      await waitFor(() => q(opened.handle, '.apply-error-banner').hidden === false);
      expect(q(opened.handle, '.apply-error-banner').textContent).toContain('Apply failed: Apply failed');
      expect(opened.showNotification).toHaveBeenCalledWith('Error: Apply failed', 'error');
      expect(getHost()).not.toBeNull();
      q(opened.handle, '.btn-apply').click();
      await waitFor(() => getHost() === null);
      expect(opened.showNotification).toHaveBeenCalledWith('Applied!', 'success');
    });

    it('ignores toolbar, snippets, heading and Mod+K shortcuts while the conflict chooser is pending', async () => {
      const fixture = makeFixture({ fieldValue: 'Current field text' });
      await seedDraft(fixture, 'Saved markdown content');
      const { handle, showNotification } = await openModal({ fixture });
      expect(q(handle, '.draft-conflict-overlay').hidden).toBe(false);

      q(handle, '[data-command="bold"]').click();
      q(handle, '[data-action="link"]').click();
      q(handle, '[data-action="image"]').click();
      q(handle, '[data-action="alerts"]').click();
      q(handle, '[data-action="snippets"]').click();
      q(handle, '.btn-save-snippet[data-snippet-kind="markdown"]').click();
      q(handle, '.btn-save-snippet[data-snippet-kind="converted"]').click();
      const heading = q(handle, '.heading-select');
      heading.value = '1';
      heading.dispatchEvent(new window.Event('change', { bubbles: true }));

      const native = q(handle, '.left-panel textarea');
      const modK = keydown(native, { key: 'k', metaKey: true });
      expect(modK.defaultPrevented).toBe(true);

      expect(handle.editor.getValue()).toBe('Current field text');
      expect(q(handle, '.link-popover').hidden).toBe(true);
      expect(q(handle, '.alerts-menu').hidden).toBe(true);
      expect(document.querySelector('.md-sn-snippets-host')).toBeNull();
      expect(q(handle, '.snippet-name-prompt').style.display).not.toBe('flex');
      expect(q(handle, '.draft-conflict-overlay').hidden).toBe(false);
      expect(showNotification).not.toHaveBeenCalled();
      await globalThis.MdSnModal.close();
      expect(getHost()).toBeNull();
    });

    it('handles popover Enter, clears validation errors on input, and closes popovers/menus on outside click', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({
        fixture,
        customAlerts: { warning: { displayName: 'WARN CUSTOM' } }
      });

      // Custom alert overrides a built-in label.
      q(handle, '[data-action="alerts"]').click();
      const warningItem = q(handle, '.alert-item[data-alert-name="warning"]');
      expect(warningItem.textContent).toContain('WARN CUSTOM');
      // Clicking outside the widget closes the alerts menu.
      q(handle, '.preview-content').click();
      expect(q(handle, '.alerts-menu').hidden).toBe(true);

      // Link popover: validation error clears on input, Enter inserts.
      q(handle, '[data-action="link"]').click();
      const url = q(handle, '.popover-url-input');
      const label = q(handle, '.popover-label-input');
      url.value = 'javascript:1';
      q(handle, '.popover-insert').click();
      expect(q(handle, '.popover-error').hidden).toBe(false);
      url.value = 'https://valid.test';
      url.dispatchEvent(new window.Event('input', { bubbles: true }));
      expect(q(handle, '.popover-error').hidden).toBe(true);
      label.value = 'Valid';
      keydown(label, { key: 'Enter' });
      expect(q(handle, '.link-popover').hidden).toBe(true);
      expect(handle.editor.getValue()).toBe('[Valid](https://valid.test)');

      // Clicking outside an open image popover closes it without inserting.
      q(handle, '[data-action="image"]').click();
      expect(q(handle, '.link-popover').hidden).toBe(false);
      q(handle, '.preview-content').click();
      expect(q(handle, '.link-popover').hidden).toBe(true);
      expect(handle.editor.getValue()).toBe('[Valid](https://valid.test)');
      await globalThis.MdSnModal.close();
    });

    it('traps Tab focus inside the modal and wraps at both ends', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const { handle } = await openModal({ fixture });
      const apply = q(handle, '.btn-apply');
      apply.focus();
      const forward = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true });
      apply.dispatchEvent(forward);
      expect(forward.defaultPrevented).toBe(true);
      const close = q(handle, '.close-btn');
      close.focus();
      const backward = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, composed: true, cancelable: true });
      close.dispatchEvent(backward);
      expect(backward.defaultPrevented).toBe(true);
      await globalThis.MdSnModal.close();
    });

    it('pulls focus into the modal when Tab is pressed from outside and handles non-link shortcuts', async () => {
      const fixture = makeFixture({ fieldValue: '' });
      const trigger = makeTrigger();
      trigger.focus();
      const { handle } = await openModal({ fixture, trigger });
      const native = q(handle, '.left-panel textarea');
      native.focus();
      // Mod+b falls through onShortcut to the editor's default bold command.
      const modB = keydown(native, { key: 'b', metaKey: true });
      expect(modB.defaultPrevented).toBe(true);
      expect(handle.editor.getValue()).toContain('**bold**');
      // Move focus outside the modal and press Tab: trap routes it back inside.
      trigger.focus();
      const outsideTab = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.dispatchEvent(outsideTab);
      expect(outsideTab.defaultPrevented).toBe(true);
      await globalThis.MdSnModal.close();
    });

    it('supports comments/custom field labels, toolbar trigger restoration and onClose callbacks', async () => {
      const fixture = makeFixture({ fieldValue: '', field: 'comments' });
      const toolbar = document.createElement('div');
      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'md-sn-preview-btn';
      toolbar.appendChild(previewBtn);
      document.body.appendChild(toolbar);
      const onClose = vi.fn();
      const nowFn = vi.fn(() => 1700000000000);
      const raw = globalThis.MdSnModal.open({
        adapter: fixture.adapter,
        toolbar,
        markdownServicenow: globalThis.markdownServicenow,
        showNotification: vi.fn(),
        applyField: vi.fn(async () => ({ ok: true })),
        onClose,
        now: nowFn,
        previewDebounceMs: 5,
        autosaveDebounceMs: 500
      });
      const handle = await raw;
      expect(q(handle, '.header-context').textContent).toContain('Comments');
      q(handle, '.close-btn').click();
      expect(getHost()).toBeNull();
      expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ reason: 'close-button', applied: false, discarded: false }));
      expect(document.activeElement).toBe(previewBtn);
      expect(handle.getState().closed).toBe(true);
      expect(handle.getRecord()).toBeNull();

      const fixture2 = makeFixture({ fieldValue: '' });
      const customAdapter = Object.assign({}, fixture2.adapter, { fieldName: 'custom_field' });
      const opened = await openModal({
        fixture: fixture2,
        options: { adapter: customAdapter }
      });
      expect(q(opened.handle, '.header-context').textContent).toContain('Custom Field');
      await globalThis.MdSnModal.close();
    });

    it('handles corrupt sessionStorage records and blocked sessionStorage without throwing', async () => {
      const fixture = makeFixture({ fieldValue: '', withIdentity: false });
      const identity = globalThis.MdSnJournalContext.resolveIdentity(fixture.adapter);
      const sessionKey = 'mdSn_session_draft:' + globalThis.MdSnDraftProtocol.makeKey(identity);

      window.sessionStorage.setItem(sessionKey, '{not json');
      let opened = await openModal({ fixture });
      expect(opened.handle.editor.getValue()).toBe('');
      expect(q(opened.handle, '.draft-restore-banner').hidden).toBe(true);
      await globalThis.MdSnModal.close();

      window.sessionStorage.setItem(sessionKey, JSON.stringify({ not: 'a record' }));
      opened = await openModal({ fixture });
      expect(opened.handle.editor.getValue()).toBe('');
      expect(q(opened.handle, '.draft-restore-banner').hidden).toBe(true);
      await globalThis.MdSnModal.close();

      // Blocked sessionStorage falls back to an in-memory store for the modal session.
      const descriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
      let blocked = false;
      try {
        Object.defineProperty(window, 'sessionStorage', {
          configurable: true,
          get() { throw new Error('sessionStorage blocked'); }
        });
        blocked = true;
      } catch (_error) {
        blocked = false;
      }
      try {
        if (blocked) {
          const fixture2 = makeFixture({ fieldValue: '', withIdentity: false });
          const handle = await (globalThis.MdSnModal.open({
            adapter: fixture2.adapter,
            markdownServicenow: globalThis.markdownServicenow,
            showNotification: vi.fn(),
            applyField: vi.fn(async () => ({ ok: true })),
            previewDebounceMs: 5,
            autosaveDebounceMs: 500
          }));
          handle.editor.setValue('# Blocked storage still works');
          const result = await handle.flushDraft('test');
          expect(result.ok).toBe(true);
          expect(handle.getRecord().content).toBe('# Blocked storage still works');
          await globalThis.MdSnModal.close();
        }
      } finally {
        if (descriptor) Object.defineProperty(window, 'sessionStorage', descriptor);
      }
    });

    it('works without diagnostics/sanitizer globals and handles custom alert edge cases', async () => {
      const originalDiagnostics = globalThis.MdSnDiagnostics;
      const originalSanitizer = globalThis.MdSnSanitizer;
      delete globalThis.MdSnDiagnostics;
      delete globalThis.MdSnSanitizer;
      try {
        const fixture = makeFixture({ fieldValue: '# Raw preview' });
        const { handle } = await openModal({
          fixture,
          customAlerts: { weird: null, minimal: {} }
        });
        expect(q(handle, '.status-stats').textContent).toBe('0 words · 0 chars · 0 lines');
        expect(q(handle, '.diagnostics').hidden).toBe(true);
        // Without a sanitizer the converted output is inserted as escaped text only.
        expect(q(handle, '.preview-content').innerHTML).not.toContain('<h1>');
        expect(q(handle, '.preview-content').textContent).toContain('<h1>Raw preview</h1>');

        q(handle, '[data-action="alerts"]').click();
        const items = qa(handle, '.alert-item');
        expect(items.some((el) => el.getAttribute('data-alert-name') === 'weird')).toBe(false);
        const minimal = q(handle, '.alert-item[data-alert-name="minimal"]');
        expect(minimal).not.toBeNull();
        expect(minimal.textContent).toContain('MINIMAL');
        expect(minimal.getAttribute('aria-label')).toBe('Insert minimal alert');
        // Clicking the alerts trigger again closes the open menu.
        q(handle, '[data-action="alerts"]').click();
        expect(q(handle, '.alerts-menu').hidden).toBe(true);
        await globalThis.MdSnModal.close();
      } finally {
        globalThis.MdSnDiagnostics = originalDiagnostics;
        globalThis.MdSnSanitizer = originalSanitizer;
      }
    });

    it('handles missing and callback-style snippet storage (including failures)', async () => {
      // Missing storage: save reports failure and keeps the modal open.
      const fixture = makeFixture({ fieldValue: '', withIdentity: false });
      const missingStorageChrome = { runtime: chrome.runtime, storage: {} };
      const opened = await openModal({
        fixture,
        options: { snippetsStorage: null, chrome: missingStorageChrome }
      });
      q(opened.handle, '.btn-save-snippet[data-snippet-kind="markdown"]').click();
      let input = q(opened.handle, '.snippet-name-prompt input');
      input.value = 'No storage';
      q(opened.handle, '.confirm-btn').click();
      await waitFor(() => opened.showNotification.mock.calls.some((c) => c[0] === 'Failed to save snippet'));
      expect(opened.showNotification).toHaveBeenCalledWith('Failed to save snippet', 'error');
      expect(getHost()).not.toBeNull();
      expect(q(opened.handle, '.confirm-btn').disabled).toBe(false);
      q(opened.handle, '.dismiss-btn').click();
      await globalThis.MdSnModal.close();

      // Callback-style storage returning null data still saves a new snippet array.
      const callbackStorage = {
        get: vi.fn((keys, cb) => { cb(null); }),
        set: vi.fn((items, cb) => { cb(); })
      };
      const fixture2 = makeFixture({ fieldValue: '# Callback storage', withIdentity: false });
      const opened2 = await openModal({
        fixture: fixture2,
        options: { snippetsStorage: callbackStorage }
      });
      q(opened2.handle, '.btn-save-snippet[data-snippet-kind="markdown"]').click();
      input = q(opened2.handle, '.snippet-name-prompt input');
      input.value = 'Callback Snippet';
      q(opened2.handle, '.confirm-btn').click();
      await waitFor(() => callbackStorage.set.mock.calls.length >= 1);
      const saved = callbackStorage.set.mock.calls[0][0].snippets;
      expect(saved.length).toBe(1);
      expect(saved[0].name).toBe('Callback Snippet');
      expect(opened2.showNotification).toHaveBeenCalledWith('Snippet saved!', 'success');
      await globalThis.MdSnModal.close();
    });

    it('reports clipboard failures and missing object URL support', async () => {
      const fixture = makeFixture({ fieldValue: '# Copy me' });
      navigator.clipboard.writeText = vi.fn(async () => { throw new Error('denied'); });
      const { handle, showNotification } = await openModal({ fixture });
      q(handle, '[data-action="copy-markdown"]').click();
      await waitFor(() => showNotification.mock.calls.some((c) => c[0] === 'Copy failed' || c[0] === 'Markdown copied'));
      expect(showNotification).toHaveBeenCalledWith('Copy failed', 'error');

      const winUrl = window.URL;
      const savedWinCreate = winUrl ? winUrl.createObjectURL : undefined;
      const savedGlobalCreate = URL.createObjectURL;
      try {
        URL.createObjectURL = undefined;
        if (winUrl) {
          try { winUrl.createObjectURL = undefined; } catch (_error) { /* ignore */ }
        }
        q(handle, '[data-action="download-markdown"]').click();
        await waitFor(() => showNotification.mock.calls.some((c) => /^Download failed/.test(c[0])));
        expect(showNotification).toHaveBeenCalledWith('Download failed: Object URLs unavailable', 'error');
      } finally {
        URL.createObjectURL = savedGlobalCreate;
        if (winUrl && savedWinCreate !== undefined) {
          try { winUrl.createObjectURL = savedWinCreate; } catch (_error) { /* ignore */ }
        }
      }
      await globalThis.MdSnModal.close();
    });

    it('toggles the snippet picker closed, saves snippets with promise-style storage, and handles a missing picker', async () => {
      const promiseStorage = {
        get: vi.fn(async () => ({ snippets: [{ id: 'existing', name: 'Keep me', content: 'old' }] })),
        set: vi.fn(async () => {})
      };
      const fixture = makeFixture({ fieldValue: '# Promise snippet' });
      const { handle, showNotification } = await openModal({
        fixture,
        options: { snippetsStorage: promiseStorage }
      });
      // Open then toggle closed with a second click.
      q(handle, '[data-action="snippets"]').click();
      expect(document.querySelector('.md-sn-snippets-host')).not.toBeNull();
      q(handle, '[data-action="snippets"]').click();
      expect(document.querySelector('.md-sn-snippets-host')).toBeNull();

      q(handle, '.btn-save-snippet[data-snippet-kind="markdown"]').click();
      const input = q(handle, '.snippet-name-prompt input');
      input.value = 'Promise Snippet';
      q(handle, '.confirm-btn').click();
      await waitFor(() => q(handle, '.snippet-name-prompt').style.display === 'none');
      expect(promiseStorage.set).toHaveBeenCalledTimes(1);
      const saved = promiseStorage.set.mock.calls[0][0].snippets;
      expect(saved.length).toBe(2);
      expect(saved[0]).toEqual({ id: 'existing', name: 'Keep me', content: 'old' });
      expect(saved[1].name).toBe('Promise Snippet');
      expect(saved[1].content).toBe('# Promise snippet');
      expect(showNotification).toHaveBeenCalledWith('Snippet saved!', 'success');
      await globalThis.MdSnModal.close();

      // Missing snippet picker module.
      const originalSnippets = globalThis.MdSnSnippets;
      delete globalThis.MdSnSnippets;
      const fixture2 = makeFixture({ fieldValue: '' });
      const opened = await openModal({ fixture: fixture2 });
      q(opened.handle, '[data-action="snippets"]').click();
      expect(opened.showNotification).toHaveBeenCalledWith('Snippet picker unavailable', 'error');
      globalThis.MdSnSnippets = originalSnippets;
      await globalThis.MdSnModal.close();
    });
  });
});
