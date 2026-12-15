# CLAUDE.md

Project instructions for Claude Code when working with this repository.

## Project Overview

**Markdown to ServiceNow** is a Chrome Extension (Manifest V3) that converts Markdown to ServiceNow journal field format. It provides three conversion methods:
1. **Popup converter** - Click extension icon, paste markdown, copy output
   - New tab layout for side-by-side input/output
   - Duplicate alert detection warns before creating duplicate custom alerts
   - Popup draft persists under `mdsn.popupDraft.v1` and migrates legacy input
2. **Context menu** - Right-click selected text to convert
3. **In-page buttons + modal editor** - Toolbars on ServiceNow journal fields with Convert, Preview/Editor modal (CodeMirror 6 with native fallback), alert picker, snippets, restore, cheatsheet and draft badge
   - Per-record/field drafts with background draft repository, autosave/restore/conflict/discard/apply, post tracking and draft cleanup
   - Classic + Workspace textarea and semantic contenteditable journal fields (including open shadow roots)

**Version:** 3.3.0
**Library:** markdown-servicenow v2.0.0 (bundled)

## Quick Reference

```bash
# Install dependencies (also installs git hooks)
npm install

# Run tests
npm test

# Run tests with watch mode
npm run test:watch

# Run tests with coverage
npm run test:coverage

# Run only unit tests
npm run test:unit

# Run only integration tests (tests/integration/ not yet created)
# npm run test:integration

# Open Vitest UI (browser-based test runner)
npm run test:ui

# Run specific test file
npm test -- tests/unit/lib/markdown-blockquotes.test.js

# Rebuild / verify the CodeMirror 6 editor bundle
npm run build:editor
npm run check:editor

# Regenerate extension icons
node scripts/generate-icons.js

# Manually install git hooks
bash scripts/install-hooks.sh
```

## Git Hooks

**Pre-push hook** - Automatically runs tests before pushing. Push is blocked if tests fail.

Hooks are installed automatically via `npm install` (prepare script). To reinstall manually:
```bash
bash scripts/install-hooks.sh
```

## Project Structure

```
├── manifest.json              # Chrome Extension manifest (V3, 16 content scripts in order)
├── background/
│   ├── background.js          # Service worker - context menu, message routing
│   └── draft-repository.js    # Storage-backed draft repository (per-key queue)
├── shared/
│   └── draft-protocol.js      # Draft schema, keys, states, restore decision
├── content/
│   ├── content.js             # Composition root: discovery, toolbars, modal wiring, pickers, drafts, post tracking
│   ├── content.css            # Toolbar, badge, notification styles (light DOM)
│   ├── editor-modal.js        # Shadow-DOM modal editor lifecycle
│   ├── editor-modal-styles.js # Modal CSS as classic script
│   ├── journal-adapters.js    # Textarea + semantic contenteditable adapters
│   ├── journal-discovery.js   # Field discovery + MutationObserver across open shadow roots
│   ├── journal-context.js     # Draft identity resolution (origin/table/record/field)
│   ├── journal-toolbar.js     # Safe placement + shadow-isolated toolbar injection
│   ├── post-tracker.js        # Conservative classic Post intent/confirm watcher
│   ├── sanitizer.js           # DOM allowlist sanitizer for preview HTML
│   └── snippet-picker.js      # Search/favorites modal snippet picker
├── editor/
│   ├── commands.js            # Markdown formatting commands/shortcuts
│   ├── codemirror.bundle.js   # Built CodeMirror 6 IIFE (global MdSnCM)
│   ├── editor.js              # Editor controller (CM6 + native fallback)
│   ├── diagnostics.js         # Stats + Markdown lint warnings
│   ├── src/codemirror-entry.js
│   └── README.md
├── popup/
│   ├── popup.html             # Popup UI structure
│   ├── popup.js               # Live conversion with debouncing + popup draft
│   └── popup.css              # Popup styles
├── lib/
│   └── markdown-servicenow.js # Bundled conversion library
├── icons/
│   ├── Icon.svg               # Source SVG
│   └── Icon{16,32,48,64,128}.png
├── scripts/
│   ├── build-editor.mjs       # esbuild CodeMirror bundle + size budget
│   └── generate-icons.js
├── tests/
│   ├── fixtures/              # markdown-samples.js + journal-fixtures.js
│   ├── mocks/                 # Stateful Chrome API mocks
│   ├── setup/                 # Vitest setup and vm.Script loader
│   └── unit/                  # Unit tests (lib, background, content, drafts, editor, popup)
├── vitest.config.js           # Test + coverage configuration
└── package.json               # Test dev dependencies and editor scripts
```

## Architecture

### Component Responsibilities

| Component | File | Purpose |
|-----------|------|---------|
| **Background Worker** | `background/background.js` | Context menu, message routing (`convert`, draft actions) |
| **Draft Repository** | `background/draft-repository.js` | Per-key serialized storage ops over draft protocol |
| **Content Composition Root** | `content/content.js` | Discovery via `MdSnJournalDiscovery`, adapter resolution, toolbar injection, centralized verified writes, modal wiring, pickers, draft badge, post tracking, `convertSelection` |
| **Journal Modules** | `content/journal-*.js` | Adapters, identity/context, discovery/observer, toolbar placement/isolation |
| **Modal Editor** | `content/editor-modal.js` + `editor/*` | Shadow-DOM editor, CodeMirror/native editor, commands, shortcuts, diagnostics, preview/output |
| **Draft Support** | `shared/draft-protocol.js`, `content/post-tracker.js`, `content/sanitizer.js` | Draft record schema/transitions, post detection, preview sanitizer |
| **Popup** | `popup/popup.js` | Standalone converter UI, settings, popup draft |
| **Library** | `lib/markdown-servicenow.js` | Core markdown conversion logic |

### Message Flow

```
┌─────────────┐     convertSelection      ┌─────────────────┐
│  Background │ ───────────────────────▶  │  Content Script │
│   Worker    │                           │  (does convert) │
└─────────────┘                           └─────────────────┘

┌─────────────┐   {action:'convert',text}  ┌─────────────────┐
│   Popup     │ ──────────────────────────▶│    Background   │
│             │◀────────────────────────── │  (returns HTML) │
└─────────────┘    {success, result}       └─────────────────┘
```

**Key messages:**
- `{action: 'convertSelection'}` - Background → Content: trigger conversion of selected text
- `{action: 'convert', text}` - Popup → Background: convert text, returns `{success, result}`
- `{action: 'mdsn.draft.get'|'save'|'applied'|'posted'|'discarded'|'fingerprint'|'clearAll', ...}` - Content/modal/popup → Background draft repository; keys use `mdsn.drafts.v1.<origin>.<table>.<recordType>.<recordId>.<field>`

### Content Script Field Detection

Discovery lives in `content/journal-discovery.js` (+ `journal-adapters.js`); `content/content.js` delegates to it.

**Targeted selectors** (journal fields only):
```javascript
const JOURNAL_SELECTORS = [
  'textarea[id$=".work_notes"]',
  'textarea[id$=".comments"]',
  'textarea[id^="activity-stream"]',
  '#activity-stream-textarea',
  '#activity-stream-work_notes-textarea',
  '#activity-stream-comments-textarea',
  '[data-type="journal_input"] textarea'
];
```

**Semantic contenteditable** — editable hosts are enhanced only with explicit journal semantics
(`journal_input` / `work_notes` / `comments` / `activity-stream` in id/class/data-*,
`aria-label`/`placeholder`/`name` such as “Work notes” or “Additional comments”,
or a `[data-type="journal_input"]` ancestor). Generic `contenteditable` / `role="textbox"`
editors are never enhanced. Hidden mirrors and excluded ancestors are skipped.

**Excluded patterns** (not journal fields):
- `description`, `short_description`, `resolution_notes`, `justification`

**Drafts & post tracking:**
- Draft records are keyed by resolved identity (`journal-context.js`); only `sys_id`/`new`
  identities persist to background storage. `page` fallback drafts are session-only.
- In-page Convert/Restore and modal Apply update the same record through
  `mdsn.draft.save` / `mdsn.draft.applied`; applied output is validated with the repository
  fingerprint (`mdsn.draft.fingerprint`).
- `post-tracker.js` watches classic journal Post controls one-shot. On confirmed post
  `content.js` tombstones validated applied/raw drafts (`mdsn.draft.posted`), clears
  in-page undo/restore and refreshes the toolbar badge. Adapters with
  `capabilities.postDetection === false` (contenteditable/unknown) never auto-clear and
  show a two-step `Posted? Clear draft` badge action.

### Library Exports

```javascript
markdownServicenow.convertMarkdownToServiceNow(text, options)
// options: { skipCodeTags: bool, skipPrettyPrint: bool }

// Individual converters (for testing):
markdownServicenow.convertHeaders(text)
markdownServicenow.convertTextFormatting(text)
markdownServicenow.convertCodeBlocks(text)
markdownServicenow.convertInlineCode(text)
markdownServicenow.convertImages(text)
markdownServicenow.convertLinks(text)
markdownServicenow.convertHorizontalRules(text)
markdownServicenow.convertUnorderedLists(text)
markdownServicenow.convertOrderedLists(text)
markdownServicenow.convertBlockquotes(text)
markdownServicenow.convertTables(text)
```

## Supported Markdown

| Element | Syntax |
|---------|--------|
| Headers | `#` through `######` |
| Bold | `**text**` or `__text__` |
| Italic | `*text*` or `_text_` |
| Bold+Italic | `***text***` |
| Strikethrough | `~~text~~` |
| Highlight | `==text==` |
| Inline code | `` `code` `` |
| Code blocks | ` ``` ` fenced |
| Links | `[text](url)` |
| Images | `![alt](url)` |
| Unordered lists | `- item` or `* item` |
| Ordered lists | `1. item` |
| Blockquotes | `> quote` |
| Tables | Pipe-delimited |
| Horizontal rules | `---` or `***` |

### Alert Blocks

All 10 alert types with their colors:

| Alert | Syntax | Background |
|-------|--------|------------|
| STATUS | `> [!STATUS]` | `#f1f3f5` gray |
| IMPORTANT | `> [!IMPORTANT]` | `#f4ecff` purple |
| SUCCESS | `> [!SUCCESS]` | `#e0f2f1` teal |
| NOTE | `> [!NOTE]` | `#eaf2f8` blue |
| TIP | `> [!TIP]` | `#e6fffb` cyan |
| ATTENTION | `> [!ATTENTION]` | `#f6efe3` tan |
| WARNING | `> [!WARNING]` | `#faf3d1` yellow |
| CAUTION | `> [!CAUTION]` | `#fdecef` pink |
| BLOCKER | `> [!BLOCKER]` | `#ede7f6` violet |
| QUESTION | `> [!QUESTION]` | `#f6f4ea` beige |

> Custom alerts can be created via the popup settings with any name, emoji, and color scheme.

## Testing

### Test Structure

```
tests/
├── fixtures/
│   ├── markdown-samples.js         # Input samples for all markdown types
│   └── journal-fixtures.js         # DOM fixtures (classic form, workspace, contenteditable)
├── mocks/chrome-api.js             # Stateful Chrome extension API mocks
├── setup/
│   ├── vitest.setup.js             # Global test setup (fresh happy-dom Window + mock reset)
│   ├── load-source.js              # vm.Script loader for real-source coverage
│   └── test-helpers.js             # Shared test utilities
└── unit/
    ├── lib/                        # Library conversion tests
    ├── background/                 # Service worker + draft repository tests
    ├── content/                    # Content integration + journal module tests
    │   ├── _setup.js               # Loads manifest scripts in order + draft repo listener
    │   ├── editor-modal.test.js    # Wave 2 modal tests (direct MdSnModal)
    │   ├── draft-post-integration.test.js # Badge/post/manual-clear wiring
    │   └── *.test.js               # conversion-flow, preview-modal, toolbar, pickers, discovery, adapters, sanitizer...
    ├── drafts/                     # Protocol + repository tests
    ├── editor/                     # Commands, diagnostics, editor controller tests
    └── popup/                      # Popup UI tests
        └── _setup.js               # Popup DOM + loadSource helper
```

### Writing Tests

```javascript
// Import samples and library
import { markdownSamples } from '../../fixtures/markdown-samples.js';
import * as markdownServicenow from '../../../lib/markdown-servicenow.js';

// Helper to skip [code] wrapper
const convert = (input) =>
  markdownServicenow.convertMarkdownToServiceNow(input, { skipCodeTags: true });

// Test pattern
it('should convert X to Y', () => {
  const input = markdownSamples.someInput;
  const output = convert(input);
  expect(output).toContain('<expected>');
});
```

#### background / content / popup tests (real-source coverage)

`background.js`, `content.js`, and `popup.js` are not ES modules — use `loadSource` to evaluate them via `vm.Script.runInThisContext` so v8 attributes coverage to the real file.

```javascript
import { loadSource } from '../../setup/load-source.js';
// For content/popup tests use the shared helpers:
import { setupContent } from './_setup.js';  // returns { api, textarea, repo, draftHandler }
import { setupPopup }   from './_setup.js';  // returns api (globalThis.__mdSn_popup)
```

`setupContent()` parses `manifest.json` content_scripts and evaluates every script in manifest
order via `loadSource`, creating the background draft repository handler before `content.js`
initializes. Keep manifest order in sync with module dependencies.

**Critical gotchas:**
- `vi.useFakeTimers()` must be called **after** `await setupContent()` / `await setupPopup()` — both helpers use `setTimeout(r, 0)` to flush microtasks, which blocks under fake timers.
- In content tests, cryptographic fingerprint calls (`crypto.subtle.digest`) need real event-loop turns. Either use real timers + `waitFor`, or `vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','setInterval','clearInterval'] })` and yield with `setImmediate` in async polling.
- The lib exports to `window.markdownServicenow` (happy-dom Window), not `globalThis`. After `loadSource('lib/…')`, mirror it: `if (global.window?.markdownServicenow) globalThis.markdownServicenow = global.window.markdownServicenow;`
- `vi.spyOn(api, 'fn')` cannot intercept direct closure calls inside an IIFE — test DOM side-effects instead (e.g. `document.querySelector('.md-sn-notification-error')`).
- content.js IIFE guard: `window.__mdSnInitialized = false` before reloading per test (handled by `_setup.js`).
- happy-dom's `form.remove()` can throw `DOMException`; remove forms via `form.parentNode.removeChild(form)`.
- Each source file exposes internals via `globalThis.__mdSn_background`, `__mdSn_popup`, `__mdSn_content` debug-export footers. Do not remove these.

### Coverage Thresholds

```javascript
// vitest.config.js
thresholds: {
  lines: 80,
  functions: 80,
  branches: 75,
  statements: 80
}
```

`docs/**` is excluded from coverage (`docs/lib/markdown-servicenow.js` is a docs copy — including it pulls overall below threshold).

## Development Workflow

### Loading the Extension

1. Go to `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the extension root directory

**Keyboard shortcut:** `Ctrl+Shift+M` / `Cmd+Shift+M` opens the popup directly.

### After Code Changes

1. Make changes to JS/CSS/HTML files
2. Go to `chrome://extensions/`
3. Click reload icon on the extension
4. Test on a ServiceNow instance

### Debugging

| Component | How to Debug |
|-----------|--------------|
| Background worker | `chrome://extensions/` → Click "service worker" link |
| Content script | DevTools on ServiceNow page, filter console by `MD-SN:` |
| Popup | Right-click extension icon → Inspect popup |

## Implementation Notes

### Content Script Injection Order

In `manifest.json`, content scripts MUST load in this order:
```json
"js": [
  "lib/markdown-servicenow.js",
  "shared/draft-protocol.js",
  "editor/commands.js",
  "editor/codemirror.bundle.js",
  "editor/editor.js",
  "editor/diagnostics.js",
  "content/sanitizer.js",
  "content/journal-adapters.js",
  "content/journal-context.js",
  "content/journal-discovery.js",
  "content/journal-toolbar.js",
  "content/post-tracker.js",
  "content/snippet-picker.js",
  "content/editor-modal-styles.js",
  "content/editor-modal.js",
  "content/content.js"
]
```
`content/content.js` is the composition root and assumes all globals above are loaded.
`background/background.js` importScripts the converter library, `shared/draft-protocol.js`
and `background/draft-repository.js`.

### Toolbar Positioning

Toolbars are injected through `MdSnJournalToolbar.inject(toolbar, adapter, { stylesText })`:
- Classic/Workspace textareas: after the field's wrapper parent (outside ServiceNow's DOM manipulations).
- Semantic contenteditable: outside the editable host (never inside `contenteditable`).
- Fields in open shadow roots: wrapped in `.md-sn-toolbar-host` with an open shadow root
  containing a `<style>` (`SHADOW_TOOLBAR_STYLES`) + toolbar.
`markEnhanced` is only called after insertion succeeds; discovery rescans recover/re-inject
toolbars removed by ServiceNow rerenders.

### Centralized Field Writes & Events

Use `writeJournalValue(target, text, { originalMarkdown })`: resolves the adapter, writes via
`adapter.write` (native textarea setter + input/change/keyup + classic `onchange`, or
contenteditable execCommand/DOM fallback), stores `originalMarkdown` keyed by element for
in-page Restore, then re-reads/verifies normalized equality. For contenteditable `innerText`
layout quirks, direct DOM `textContent` normalized equality is accepted as verification
fallback. All Convert/Restore/modal Apply flows go through this helper.

### Security & Utility Helpers

`sanitizeHtml(html)` — delegates to `MdSnSanitizer.sanitizeHtml` (inert-DOMParser DOM allowlist:
strips scripts/event handlers/`javascript:` URLs/unsafe `<style>` blocks) for preview HTML;
legacy regex fallback if sanitizer is not loaded.

`debounce(fn, delay)` — used internally to throttle live preview rendering / badge refresh.

### Protection System

The library protects certain content from text formatting:
1. Code blocks, inline code, images, links are replaced with placeholders
2. Text formatting (bold/italic) is applied
3. Placeholders are restored
4. Then code/images/links are converted to HTML

## Common Tasks

### Adding a New Built-in Alert Type

1. Add alert config to `BUILT_IN_ALERTS` object in `lib/markdown-servicenow.js`:
   ```javascript
   NEWALERT: {
     name: 'NEWALERT',
     displayName: 'New Alert',
     emoji: '🔔',
     textColor: '#333333',
     backgroundColor: '#f0f0f0',
     borderColor: '#cccccc'
   }
   ```
2. Add test sample in `tests/fixtures/markdown-samples.js`
3. Add test cases in `tests/unit/lib/markdown-blockquotes.test.js`

### Custom Alerts (User-Created)

Users can create custom alerts via the popup settings UI. Custom alerts are:
- Stored in Chrome storage (`chrome.storage.local`)
- Synced across popup, background worker, and content script
- Passed to conversion via `options.customAlerts` parameter

### Adding a New Field Selector

1. Add selector to `JOURNAL_SELECTORS` in `content/journal-adapters.js` and `content/journal-discovery.js`
2. Keep `content/content.js` delegating to discovery (no duplicate selector list)
3. Add test cases in `tests/unit/content/field-detection.test.js` and `journal-discovery.test.js`

### Updating the Library Version

1. Update `lib/markdown-servicenow.js` (port changes from npm package)
2. Update version comment at top of file
3. Run tests to verify: `npm test`

## Extension Permissions

| Permission | Purpose |
|------------|---------|
| `activeTab` | Access active tab for context menu |
| `contextMenus` | Create right-click menu |
| `clipboardWrite` | Copy converted text |
| `storage` | Persist popup input/draft, snippets, custom alerts and local journal drafts |
| Host: `*.service-now.com/*` | Inject content script |
| Host: `*.servicenow.com/*` | Inject content script |
