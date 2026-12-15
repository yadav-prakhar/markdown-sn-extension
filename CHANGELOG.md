# Changelog

All notable changes to the "Markdown to ServiceNow" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.3.0] - 2026-12-15

### Added

- **Modal Editor** — shadow-DOM editor opened from the toolbar Preview button or the draft badge, with a CodeMirror 6 editor (native textarea fallback when CodeMirror is unavailable), formatting toolbar, keyboard shortcuts, Preview and ServiceNow Output tabs, live diagnostics, responsive layout and exact output copy/download
- **Per-record/field Drafts** — drafts persist through the background draft repository (`mdsn.drafts.v1.*`) with autosave, restore/conflict chooser, discard, apply tracking and a draft badge on journal toolbars
- **Post Detection & Draft Cleanup** — classic activity-stream Post actions clear the applied draft, undo snapshot and badge after a confirmed post; contenteditable/unknown fields never auto-clear and offer a conservative “Posted? Clear draft” two-step confirmation
- **Contenteditable & Workspace Journal Support** — semantic contenteditable journal editors (Workspace / activity stream) are discovered alongside classic textarea fields; toolbars are injected safely outside editable regions and isolated inside open shadow roots
- **Sanitized Preview** — allowlist DOM sanitizer (`MdSnSanitizer`) for preview HTML; custom alerts and diagnostics carried into the modal
- **Snippet Search & Favorites** — modal snippet picker adds search and favorites alongside the in-page snippet dropdown
- **Popup Draft Migration** — popup input persists under `mdsn.popupDraft.v1` and migrates the legacy last-input value without touching journal drafts

### Changed

- Content script is now a composition root built on journal discovery/adapters, centralized verified field writes (`writeJournalValue`), toolbar placement/isolation, draft persistence and post tracking
- Toolbars gain a draft badge (`Draft` / `Posted? Clear draft`) alongside Convert, Preview, Alert, Snippets, Restore and Cheatsheet buttons
- Pretty-printing / exact output verified through the modal output view; popup draft storage separated from journal drafts

### Fixed

- **Editor Undo / Redo** — the CodeMirror editor now registers its history extension, so Mod+Z, Mod+Shift+Z and the toolbar Undo/Redo buttons work in the modal editor (previously no-ops until the native textarea fallback)

### Security

- Preview rendering sanitizes converted HTML through the DOM allowlist sanitizer (scripts, event handlers and `javascript:` URLs removed; unsafe `<style>` blocks dropped)

## [3.2.0] - 2026-04-28

### Added

- **New Tab Layout** — popup now opens in a dedicated side-by-side tab view for more comfortable editing
- **Duplicate Alert Detection** — warns before creating a custom alert with a name that already exists
- Larger popup window and popover for more breathing room

### Fixed

- Success toast z-index corrected so it renders above modals
- Emoji length validation fixed for custom alert names

## [3.1.0] - 2026-04-27

### Added

- **Save as Snippet from Preview** — "Save MD Snippet" and "Save Converted Snippet" buttons in the preview modal footer let you save either the raw markdown or converted output directly as a reusable snippet
- **Delete Snippets from Picker** — each snippet in the snippet picker dropdown now has a delete (🗑) button to remove it without opening the snippets manager
- Refactored snippet item rendering into a shared `makeSnippetItem()` helper; snippet picker min-width increased to 320px for better readability

## [3.0.1] - 2026-04-13

### Fixed

- Protect bare URLs from italic conversion — underscores inside plain URLs (e.g. `https://example.com/foo_bar`) no longer get converted to emphasis characters

## [3.0.0] - 2026-04-08

### Added

- **Preview Modal** — New 👁 button opens a side-by-side live preview of markdown and rendered output before applying changes
- **Alert Picker** — New 🔖 button on journal field toolbars lets you insert any built-in or custom alert type at the cursor position
- **Restore / Undo** — New ↩️ button appears after conversion to restore the original markdown (per-field undo)
- **Snippets Manager** — Save reusable Markdown blocks and insert them with a click; accessible from both the toolbar (📌 button) and popup
- **Markdown Cheatsheet** — Built-in syntax reference (? button on toolbar) with click-to-insert support; also available in popup
- `sanitizeHtml()` helper strips `on*` event handlers and `javascript:` URIs from preview content for XSS safety
- `debounce()` helper for throttled live preview rendering

### Changed

- Toolbar uses `inline-flex` with `align-items: center` for better vertical alignment
- Toolbar styling moved from inline JS to CSS class (`md-sn-toolbar`)
- `createToolbar()` now accepts the textarea reference and wires up all button handlers internally

## [2.0.0] - 2026-01-14

### Added

- **Custom Alert Types** - Create your own alert types with custom names, emojis, and colors
- **Settings Modal** - New settings UI accessible via ⚙️ button in popup
- **Alert Picker** - Quick-insert buttons for all alert types in popup
- **Import/Export** - Save and share custom alert configurations as JSON
- **Chrome Storage Sync** - Custom alerts persist across browser sessions

### Changed

- Refactored alert system from hardcoded to dynamic/extensible architecture
- Library API now accepts `options.customAlerts` parameter for custom alert support
- Built-in alerts restructured with full color configuration (background, text, border)

## [1.1.3] - 2026-01-14

### Fixed

- CSS bloat when using alert blocks - now only includes CSS for alert types actually used in the output instead of all 10 types (Issue #9)
- Context menu reliability issues with service worker lifecycle
- Selection handling in context menu - newlines are now preserved correctly

### Changed

- Refactored message passing: content script now retrieves and converts selection itself
- Improved multi-frame selection handling for ServiceNow pages with iframes
- Added error handling and logging throughout for better debugging

## [1.1.2] - 2026-01-14

### Added

- Support for a new `> [!QUESTION]` alert type with dedicated styling and emoji in both the extension and bundled markdown-servicenow library.

### Changed

- Updated the bundled markdown-servicenow library reference to v1.0.4 and refreshed docs to reflect the new alert support.

## [1.1.1] - 2026-01-14

### Fixed

- Prevent underscores inside markdown links from being converted into emphasis characters so links like `https://example.com/foo_bar` remain intact.


## [1.1.0] - 2026-01-13

### Added

- New alert types: `> [!STATUS]`, `> [!SUCCESS]`, `> [!ATTENTION]`, `> [!BLOCKER]`
- Specific emojis for each alert type (⏳, 📌, ✅, 📝, 💡, 👀, ⚠️, ⛔, 🚫)

### Changed

- Updated color scheme and styling for all alert types
- Improved alert visual consistency with better color contrast and typography
- Updated documentation to list all supported alert types

## [1.0.0] - 2025-12-16

### Added

- Initial release
- Popup converter with live preview
- Context menu integration for selected text conversion
- In-page convert buttons on ServiceNow journal fields (work notes, comments, close notes)
- Keyboard shortcut support (`Cmd+Shift+M` / `Ctrl+Shift+M`)
- Support for common Markdown elements:
  - Headers (H1-H6)
  - Bold, italic, strikethrough, highlight
  - Inline code and code blocks
  - Links and images
  - Ordered and unordered lists
  - Blockquotes and alerts
  - Tables
  - Horizontal rules
