import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { loadSource } from '../../setup/load-source.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '../../..');

const manifest = JSON.parse(readFileSync(resolve(ROOT, 'manifest.json'), 'utf8'));
export const CONTENT_SCRIPTS = manifest.content_scripts[0].js.slice();

/**
 * Loads all content-script modules in manifest order plus the background draft
 * repository (registered as a chrome.runtime.onMessage listener so draft
 * persistence works in tests exactly as it does in the extension).
 *
 * Call inside beforeEach with await. Returns { api, textarea, repo, draftHandler }.
 *
 * vitest.setup.js already creates a fresh window per test, so
 * window.__mdSnInitialized is naturally reset between tests.
 */
export async function setupContent(options = {}) {
  // Build minimal SN-like DOM: grandparent > parent > textarea#incident.work_notes
  const grandparent = document.createElement('div');
  const parent = document.createElement('div');
  const textarea = document.createElement('textarea');
  textarea.id = 'incident.work_notes';
  parent.appendChild(textarea);
  grandparent.appendChild(parent);
  document.body.appendChild(grandparent);

  if (typeof options.buildFixture === 'function') {
    options.buildFixture({ document, textarea, parent, grandparent });
  }

  // Explicitly clear any cached export key and early-return guard
  delete globalThis.__mdSn_content;
  if (typeof window !== 'undefined') {
    window.__mdSnInitialized = false;
    delete window.__mdSnModalOpen;
  }

  let repo = null;
  let draftHandler = null;

  for (const script of CONTENT_SCRIPTS) {
    if (script === 'content/content.js') {
      // Load the background draft repository and register its message handler
      // before content.js initializes so draft badge queries are answered.
      loadSource('background/draft-repository.js');
      if (globalThis.MdSnDraftRepository) {
        repo = globalThis.MdSnDraftRepository.create({ storage: chrome.storage.local });
        draftHandler = globalThis.MdSnDraftRepository.createMessageHandler(repo);
        chrome.runtime.onMessage.addListener(draftHandler);
      }
    }

    loadSource(script);

    // Mirror window-attached globals onto globalThis: some modules assign to
    // window (happy-dom Window) while content.js running via runInThisContext
    // resolves bare names on globalThis.
    if (script === 'lib/markdown-servicenow.js' && global.window?.markdownServicenow) {
      globalThis.markdownServicenow = global.window.markdownServicenow;
    }
    if (global.window) {
      for (const key of ['markdownServicenow', 'MdSnSanitizer', 'MdSnModal', 'MdSnDraftProtocol', 'MdSnCM']) {
        if (global.window[key] && !globalThis[key]) {
          globalThis[key] = global.window[key];
        }
      }
    }
  }

  // Flush microtasks so loadCustomAlerts() / loadSnippets() inside init() settle
  // and initial field enhancement runs.
  await new Promise(r => setTimeout(r, 0));

  return { api: globalThis.__mdSn_content, textarea, repo, draftHandler };
}
