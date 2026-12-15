# Privacy Policy for Markdown to ServiceNow Extension

**Last Updated:** December 2026

## Overview

The "Markdown to ServiceNow" Chrome extension is committed to protecting your privacy. This policy explains what data the extension accesses and how it is used.

## Data Collection

**This extension does not collect, store, or transmit any personal data.**

### What the extension accesses:

1. **Active Tab Content** - The extension reads text from ServiceNow journal fields only when you explicitly click the convert button or use the context menu. This data is processed locally in your browser.

2. **Clipboard** - When you use the "Copy to Clipboard" feature, the converted text is written to your clipboard. No clipboard data is read or stored.

3. **Local Storage** - The extension uses Chrome's local storage API to save user preferences (custom alerts, snippets, popup draft) and journal drafts keyed by ServiceNow record/field (`mdsn.drafts.v1.*`). Drafts are stored only in your browser's local extension storage and are never uploaded or synced to any remote server. Drafts for records/fields you have not submitted may remain until discarded, posted/cleared, or removed in Settings. Low-confidence page identities keep drafts in memory/session storage for that tab only.

4. **Preview Images** - If your Markdown references remote images (`![alt](https://...)`), the preview tab in the editor may request those images from the URL you supplied. No image data is sent to ServiceNow or to the extension author. Avoid referencing private or tracking URLs in preview if you do not want them loaded.

## Data Processing

- All Markdown-to-ServiceNow conversion happens **entirely within your browser**
- Draft storage and the draft repository stay local (Chrome storage / session storage); there is no remote sync
- No data is sent to external servers by the extension (apart from images you explicitly embed in Markdown preview)
- No analytics or tracking is implemented
- No user accounts or authentication required

## Permissions Explained

| Permission | Purpose |
|------------|---------|
| `activeTab` | Access the current tab to read/modify ServiceNow journal fields |
| `contextMenus` | Add "Convert Markdown" option to right-click menu |
| `clipboardWrite` | Copy converted text to clipboard |
| `storage` | Save user preferences, snippets, custom alerts, popup draft and local journal drafts |
| `host_permissions` for `*.service-now.com` and `*.servicenow.com` | Enable the extension to work on ServiceNow instances |

## Third-Party Services

This extension does not use any third-party services, analytics, or tracking tools.

## Changes to This Policy

Any changes to this privacy policy will be posted here and the "Last Updated" date will be revised.

## Contact

If you have questions about this privacy policy, please open an issue on the [GitHub repository](https://github.com/yadav-prakhar/markdown-sn-extension/issues).

## Open Source

This extension is open source. You can review the complete source code on [GitHub](https://github.com/yadav-prakhar/markdown-sn-extension).
