<div align="center">
  <img src="icons/Icon128.png" alt="Markdown to ServiceNow" width="128" height="128">

  <h1 align="center">Markdown to ServiceNow</h1>

[Outputs](#output) • [Installation](#installation) • [Usage](#usage) • [Support](#support)

  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a> &nbsp; <a href="https://github.com/yadav-prakhar/markdown-sn-extension/releases"><img src="https://img.shields.io/badge/version-3.3.0-blue.svg" alt="Version: 3.3.0"></a> &nbsp; <a href="https://www.producthunt.com/products/markdown-to-servicenow?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-markdown-to-servicenow" target="_blank" rel="noopener noreferrer"><img alt="Markdown to ServiceNow - Write Markdown in ServiceNow journal fields | Product Hunt" width="100" height="34" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1051297&amp;theme=light&amp;t=1765978521182"></a>
</div>

Convert Markdown to ServiceNow journal field format directly in your browser. Write in Markdown, convert with one click, and paste into ServiceNow.


## Features

- **📝 Popup Converter** — Click the extension icon, paste markdown, get ServiceNow-ready output; popup draft persists and migrates legacy input
- **🖱️ Context Menu** — Right-click selected text to convert in place
- **⚡ ServiceNow Integration** — Adds a toolbar directly on journal fields with convert, preview/editor, alert picker, snippets, restore and cheatsheet
- **🧩 Modal Editor** — Formatting toolbar, CodeMirror 6 with native fallback, keyboard shortcuts, Preview + ServiceNow Output views, diagnostics, snippet search/favorites
- **💾 Journal Drafts** — Per-record/field local drafts with autosave, restore/conflict handling, apply tracking and a toolbar draft badge
- **✅ Post Detection** — Clearing/posting a classic activity entry cleans up the applied draft; contenteditable/unknown fields offer a manual “Posted? Clear draft” confirmation
- **🧱 Contenteditable & Workspace** — Semantic contenteditable journal editors are discovered alongside classic and Workspace textareas, including open shadow DOM
- **⌨️ Keyboard Shortcut** — `Cmd+Shift+M` (Mac) / `Ctrl+Shift+M` (Windows/Linux)
- **🎨 Custom Alerts** — Create personalized alert types with custom colors and emojis
- **🔒 Privacy-First** — Conversion and draft storage happen locally, no data sent to servers (draft storage is never synced remotely)

### Output

| <img width="600" alt="Popup Converter" src="docs/screenshots/ss-popup.png" /> | <img width="600" alt="In-Page Toolbar" src="docs/screenshots/ss-toolbar.png" /> |
| -- | -- |
| <img width="600" alt="Preview Modal" src="docs/screenshots/ss-preview.png" /> | <img width="600" alt="Settings & Custom Alerts" src="docs/screenshots/ss-settings.png" /> |


## Installation

1. **Download** the latest release from [GitHub Releases](https://github.com/yadav-prakhar/markdown-sn-extension/releases) or clone the repository:
   ```bash
   git clone https://github.com/yadav-prakhar/markdown-sn-extension.git
   ```
2. Open Chrome and go to `chrome://extensions/`
3. Enable **Developer mode** (toggle in top-right)
4. Click **Load unpacked**
5. Select the `markdown-sn-extension` folder
6. Pin the extension to your toolbar for easy access

## Usage

### Popup

1. Click the extension icon in the toolbar
2. Paste your Markdown in the input area
3. Click **Copy to Clipboard**
4. Paste into ServiceNow journal field

| <img width="600" alt="Screenshot 2026-01-14 at 8 52 40 PM" src="https://github.com/user-attachments/assets/cec1e431-58ed-4d85-9768-4f2f67a73b7d" /> |
| -- |


### Context Menu

1. Select text on any webpage
2. Right-click → **Convert Markdown to ServiceNow**
3. Converted text is copied to clipboard

| <img width="800" alt="convert through context menu" src="https://github.com/user-attachments/assets/f036e076-16fd-48b2-af1b-523d7ea0f742" /> |
| -- |

### On ServiceNow

1. Look for the &nbsp; <img src="./icons/Icon.svg" alt="Markdown ServiceNow extension icon" width="23"> &nbsp; toolbar near journal/comment fields
2. Write markdown in the field and click Convert (↩️ restores the original Markdown), or open the 👁 editor modal for toolbar formatting, live preview, exact ServiceNow output and diagnostics
3. Use 🔖 alerts, 📋 snippets and `?` cheatsheet to insert Markdown at the cursor
4. The toolbar **Draft** badge reopens an autosaved draft; when a classic Post clears the field the applied draft is cleaned up automatically, while contenteditable/unknown fields show **Posted? Clear draft** for manual confirmation

| <img width="500" alt="convert through button" src="https://github.com/user-attachments/assets/ff1b108b-efe0-43bd-bf84-0f8c3c3eeaff" /> |
| -- |

## Supported Markdown

| Element | Syntax |
|---------|--------|
| Headers | `#`, `##`, `###`, etc. |
| Bold | `**text**` or `__text__` |
| Italic | `*text*` or `_text_` |
| Bold + Italic | `***text***` |
| Strikethrough | `~~text~~` |
| Highlight | `==text==` |
| Inline code | `` `code` `` |
| Code blocks | ` ``` ` fenced blocks |
| Links | `[text](url)` |
| Images | `![alt](url)` |
| Unordered lists | `- item` or `* item` |
| Ordered lists | `1. item` |
| Blockquotes | `> quote` |
| Alerts | `> [!STATUS]`, `> [!NOTE]`, etc. (10 built-in + custom) |
| Tables | Pipe-delimited tables |
| Horizontal rules | `---` or `***` |

## Custom Alert Types

Create your own alert types with custom styling:

1. Click the **⚙️** (settings) button in the popup
2. Click **Add Custom Alert**
3. Configure name, emoji, and colors
4. Use in markdown as `> [!YOUR_ALERT_NAME]`

| Instant access to presets | Add custom alerts |
| -- | -- |
| <img width="400" alt="Screenshot 2026-01-14 at 8 19 40 PM" src="https://github.com/user-attachments/assets/3ab9bd90-2fc6-4f19-8706-20d78776618e" /> | <img width="400" alt="Screenshot 2026-01-14 at 8 20 48 PM" src="https://github.com/user-attachments/assets/b81a7898-ded5-43f0-aad0-98b6eca51bce" /> |


### Modify Presets

You can modify & reset the existing alert presets by clicking the **✏️** (edit) button in the popup.

| Modify existing alerts | Reset if you miss defaults |
| -- | -- |
| <img width="400" alt="Screenshot 2026-01-14 at 8 21 58 PM" src="https://github.com/user-attachments/assets/f4364d6c-3446-40be-bd53-42ff996df1ed" /> | <img width="400" alt="Screenshot 2026-01-14 at 8 22 11 PM" src="https://github.com/user-attachments/assets/53d3c640-5046-4d60-a58c-f09057bfd97b" /> |


### Import/Export

Share your custom alerts with others:
- **Export**: Download your custom alerts as a JSON file
- **Import**: Load custom alerts from a JSON file

| Import & Export your presets | Share with others |
| -- | -- |
| <img width="400" alt="import-export" src="https://github.com/user-attachments/assets/9cba0505-dec0-4678-9c8b-972d9f2cc791" /> | <img width="400" alt="Screenshot 2026-01-14 at 8 35 08 PM" src="https://github.com/user-attachments/assets/f7cd5553-d0c5-417b-bf6d-7c0c5bff21d1" /> |



## Project Structure

```
markdown-sn-extension/
├── manifest.json        # Chrome Extension manifest (V3)
├── popup/               # Popup UI (converter, settings, drafts)
├── background/          # Service worker (context menu, draft repository)
├── content/             # Content script composition root, toolbars, modal, adapters, discovery, sanitizer, post tracker
├── editor/              # Modal editor controller, commands, diagnostics, CodeMirror 6 bundle
├── shared/              # Draft protocol (keys/records/transitions)
├── lib/                 # Bundled markdown-servicenow library
├── icons/               # Extension icons
└── tests/               # Vitest unit/integration tests (real-source vm loader)
```

## Privacy

This extension processes all data locally in your browser. Conversion never leaves your browser; journal drafts are stored locally in Chrome storage (`mdsn.drafts.v1.*`) with no remote sync, and low-confidence page drafts stay in tab session storage. Remote images embedded in Markdown may be requested by the preview tab from the URL you supplied. See our [Privacy Policy](./PRIVACY_POLICY.md) for details.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## Development

```bash
# Clone the repository
git clone https://github.com/yadav-prakhar/markdown-sn-extension.git

# Install dev dependencies (tests + editor bundle build)
npm install

# Run tests / coverage
npm test
npm run test:coverage

# Rebuild the CodeMirror bundle after editing editor/src
npm run build:editor
npm run check:editor

# Build the Chrome Web Store zip (markdown-to-servicenow-v<version>.zip)
npm run package

# Load in Chrome
# 1. Go to chrome://extensions/
# 2. Enable Developer mode
# 3. Click "Load unpacked"
# 4. Select the extension folder
```

## Credits

Uses the [markdown-servicenow](https://www.npmjs.com/package/markdown-servicenow) library for conversion.

## License

MIT License - see [LICENSE](./LICENSE) for details.

## Support

- 🐛 [Report a bug](https://github.com/yadav-prakhar/markdown-sn-extension/issues/new?labels=bug)
- 💡 [Request a feature](https://github.com/yadav-prakhar/markdown-sn-extension/issues/new?labels=enhancement)
- ⭐ Star this repo if you find it useful!
