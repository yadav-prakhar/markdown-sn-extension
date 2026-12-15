/**
 * MD-SN Editor Modal Styles
 * -------------------------
 * CSS for the shadow-DOM modal editor (content/editor-modal.js).
 * Kept as a classic script so it can be listed in manifest.json before
 * editor-modal.js and loaded through the vm.Script test loader.
 *
 * Exposed global: MdSnModalStyles = { css, getStyles() }
 */
(function (global) {
  'use strict';

  const CSS_TEXT = `
:host {
  all: initial;
}

[hidden] {
  display: none !important;
}

.overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 9999998;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  padding: 16px;
}

.container {
  position: relative;
  background: #fff;
  border-radius: 10px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
  width: 90vw;
  max-width: 1100px;
  height: 80vh;
  max-height: 700px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  color: #333;
  box-sizing: border-box;
  outline: none;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid #e0e0e0;
  background: #f8f8f8;
  flex-shrink: 0;
}

.header-title-wrap {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.header h3,
.modal-title {
  margin: 0;
  font-size: 14px;
  color: #222;
  font-weight: 600;
  white-space: nowrap;
}

.header-context {
  font-size: 12px;
  color: #666;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close-btn {
  background: none;
  border: none;
  cursor: pointer;
  font-size: 18px;
  color: #666;
  padding: 2px 6px;
  border-radius: 4px;
  line-height: 1;
  flex-shrink: 0;
}

.close-btn:hover {
  background: #eee;
  color: #222;
}

.editor-toolbar {
  position: sticky;
  top: 0;
  z-index: 12;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-bottom: 1px solid #e0e0e0;
  background: #fbfbfc;
  flex-shrink: 0;
  overflow: visible;
}

.toolbar-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-wrap: wrap;
}

.toolbar-group + .toolbar-group {
  padding-left: 6px;
  margin-left: 2px;
  border-left: 1px solid #e6e6e6;
}

.toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: #333;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
}

.toolbar-btn:hover {
  background: #eef1ff;
  border-color: #d5dcff;
}

.toolbar-btn:active {
  background: #dfe5ff;
}

.toolbar-btn:focus-visible,
.toolbar-select:focus-visible,
.view-tab:focus-visible,
.btn:focus-visible,
.btn-save-snippet:focus-visible,
.btn-banner:focus-visible,
.close-btn:focus-visible,
.popover-insert:focus-visible,
.popover-cancel:focus-visible,
.draft-retry-btn:focus-visible,
.alert-item:focus-visible {
  outline: 2px solid #0066cc;
  outline-offset: 1px;
}

.toolbar-btn.is-active {
  background: #e8f0fe;
  border-color: #b9d2ff;
  color: #0b4ea2;
}

.toolbar-select {
  height: 28px;
  padding: 2px 6px;
  border: 1px solid #d9d9d9;
  border-radius: 5px;
  background: #fff;
  color: #333;
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.toolbar-secondary {
  margin-left: auto;
}

.toolbar-secondary .toolbar-btn {
  font-size: 11px;
  color: #555;
}

.alerts-wrapper {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.alerts-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 40;
  min-width: 190px;
  max-height: 280px;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
  padding: 4px 0;
}

.alert-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 12px;
  border: none;
  background: transparent;
  text-align: left;
  font-family: inherit;
  font-size: 13px;
  color: #333;
  cursor: pointer;
}

.alert-item:hover {
  background: #f5f5f5;
}

.alert-emoji {
  font-size: 15px;
  min-width: 20px;
}

.banners {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
}

.draft-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 12px 0;
  padding: 8px 10px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.4;
}

.draft-banner-text {
  flex: 1 1 220px;
  min-width: 0;
  word-break: break-word;
}

.draft-restore-note {
  font-weight: 600;
}

.draft-restore-banner {
  background: #eef4ff;
  border: 1px solid #c7d9ff;
  color: #1c3d7a;
}

.draft-kept-banner {
  background: #f2f6ff;
  border: 1px solid #d5e2ff;
  color: #284a7a;
}

.draft-warning-banner {
  background: #fff8e1;
  border: 1px solid #f0d98c;
  color: #6b4f1d;
}

.draft-external-notice {
  background: #fff4e5;
  border: 1px solid #ffd59a;
  color: #7a4a00;
}

.apply-error-banner {
  background: #fdecef;
  border: 1px solid #f3b3c2;
  color: #7a1f3d;
}

.close-confirm-banner {
  background: #fdecef;
  border: 1px solid #f3b3c2;
  color: #7a1f3d;
}

.draft-banner-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex-shrink: 0;
}

.btn-banner {
  padding: 4px 9px;
  border-radius: 4px;
  border: 1px solid #c9c9c9;
  background: #fff;
  color: #333;
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.btn-banner:hover {
  background: #f2f2f2;
}

.btn-banner.btn-discard-draft,
.btn-banner.btn-confirm-discard {
  border-color: #e2a4a4;
  color: #a12a2a;
}

.btn-banner.btn-confirm-discard:hover {
  background: #fdecec;
}

.body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.left-panel {
  flex: 1 1 50%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid #e0e0e0;
  overflow: hidden;
  background: #fff;
}

.right-panel {
  flex: 1 1 50%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
}

.panel-label {
  padding: 6px 12px;
  font-size: 11px;
  font-weight: 600;
  color: #888;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  border-bottom: 1px solid #f0f0f0;
  background: #fafafa;
  flex-shrink: 0;
}

.editor-mount {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: #fff;
}

.editor-mount .md-sn-editor-native {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  resize: none;
  border: none;
  outline: none;
  padding: 12px;
  font-size: 13px;
  font-family: 'SF Mono', Consolas, 'Courier New', monospace;
  line-height: 1.5;
  color: #333;
  background: #fff;
  overflow: auto;
  box-sizing: border-box;
}

.editor-mount .cm-editor {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  font-size: 13px;
}

.editor-mount .cm-scroller {
  overflow: auto;
  height: 100%;
  font-family: 'SF Mono', Consolas, 'Courier New', monospace;
  line-height: 1.5;
}

.editor-mount .cm-content {
  padding: 12px;
  min-height: 100%;
  caret-color: #333;
  box-sizing: border-box;
}

.editor-mount .cm-gutters {
  background: #fafafa;
  border-right: 1px solid #eee;
}

.diagnostics {
  flex-shrink: 0;
  max-height: 110px;
  overflow-y: auto;
  border-top: 1px solid #f0d98c;
  background: #fffbea;
  padding: 6px 10px;
  font-size: 12px;
  color: #6b4f1d;
}

.diagnostic-item {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 0;
  line-height: 1.35;
}

.diagnostic-severity {
  font-weight: 600;
  text-transform: uppercase;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
  background: #f6e4a8;
  color: #5c430c;
}

.diagnostic-location {
  font-weight: 600;
  white-space: nowrap;
}

.diagnostic-message {
  min-width: 0;
  word-break: break-word;
}

.right-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 10px 0 0;
  border-bottom: 1px solid #f0f0f0;
  background: #fafafa;
  flex-shrink: 0;
}

.right-header .panel-label {
  border-bottom: none;
  background: transparent;
  padding-left: 12px;
}

.view-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.view-tab {
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: #666;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.view-tab:hover {
  color: #222;
  background: #f0f0f0;
}

.view-tab.active {
  background: #e8f0fe;
  border-color: #b9d2ff;
  color: #0b4ea2;
  font-weight: 600;
}

.preview-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px;
  font-size: 13px;
  line-height: 1.6;
  color: #333;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  word-break: break-word;
}

.preview-content h1 {
  font-size: 1.4em;
  margin: 8px 0 4px;
  border-bottom: 1px solid #eee;
  padding-bottom: 4px;
}

.preview-content h2 {
  font-size: 1.2em;
  margin: 8px 0 4px;
}

.preview-content h3,
.preview-content h4 {
  font-size: 1.05em;
  margin: 6px 0 3px;
}

.preview-content p {
  margin: 4px 0;
}

.preview-content ul,
.preview-content ol {
  margin: 4px 0;
  padding-left: 20px;
}

.preview-content li {
  margin: 2px 0;
}

.preview-content strong {
  font-weight: 600;
}

.preview-content em {
  font-style: italic;
}

.preview-content code {
  background: #f4f4f4;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 12px;
  font-family: monospace;
}

.preview-content pre {
  background: #f4f4f4;
  padding: 8px;
  border-radius: 4px;
  overflow-x: auto;
}

.preview-content table {
  border-collapse: collapse;
  width: 100%;
  margin: 4px 0;
}

.preview-content th,
.preview-content td {
  border: 1px solid #ddd;
  padding: 6px 8px;
  font-size: 12px;
}

.preview-content th {
  background: #f5f5f5;
  font-weight: 600;
}

.preview-content hr {
  border: none;
  border-top: 1px solid #eee;
  margin: 8px 0;
}

.preview-content a {
  color: #0066cc;
}

.output-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  margin: 0;
  padding: 12px 16px;
  background: #fafafa;
  color: #333;
  font-size: 12px;
  line-height: 1.5;
  font-family: 'SF Mono', Consolas, 'Courier New', monospace;
  white-space: pre-wrap;
  word-break: break-word;
}

.status-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 5px 12px;
  border-top: 1px solid #eee;
  background: #fafafa;
  color: #666;
  font-size: 11px;
  flex-shrink: 0;
}

.status-stats {
  white-space: nowrap;
}

.status-mode {
  white-space: nowrap;
  color: #888;
}

.status-draft {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.status-draft.is-error {
  color: #a12a2a;
  font-weight: 600;
}

.status-draft.is-saved {
  color: #1c7a43;
}

.status-draft.is-saving {
  color: #666;
}

.draft-retry-btn {
  padding: 2px 8px;
  border: 1px solid #c9c9c9;
  border-radius: 4px;
  background: #fff;
  color: #333;
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.draft-retry-btn:hover {
  background: #f2f2f2;
}

.footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid #e0e0e0;
  background: #f8f8f8;
  flex-shrink: 0;
}

.footer-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.btn {
  padding: 7px 16px;
  border-radius: 5px;
  border: none;
  cursor: pointer;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
}

.btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.btn-cancel {
  background: #f0f0f0;
  color: #555;
}

.btn-cancel:hover {
  background: #e0e0e0;
}

.btn-apply {
  background: #0066cc;
  color: #fff;
}

.btn-apply:hover {
  background: #0052a3;
}

.btn-save-snippet {
  padding: 7px 14px;
  border-radius: 5px;
  border: 1.5px solid #0066cc;
  background: transparent;
  color: #0066cc;
  cursor: pointer;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
}

.btn-save-snippet:hover {
  background: #e8f0fe;
}

.snippet-name-prompt {
  display: none;
  align-items: center;
  gap: 6px;
}

.snippet-name-prompt input {
  padding: 6px 10px;
  border: 1.5px solid #ddd;
  border-radius: 5px;
  font-size: 13px;
  outline: none;
  width: 180px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.snippet-name-prompt input:focus {
  border-color: #0066cc;
}

.snippet-name-prompt input.error {
  border-color: #e53935;
}

.snippet-name-prompt .confirm-btn {
  padding: 6px 10px;
  border: none;
  border-radius: 5px;
  background: #0066cc;
  color: #fff;
  cursor: pointer;
  font-size: 13px;
  font-family: inherit;
}

.snippet-name-prompt .confirm-btn:hover {
  background: #0052a3;
}

.snippet-name-prompt .confirm-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.snippet-name-prompt .dismiss-btn {
  padding: 6px 8px;
  border: none;
  border-radius: 5px;
  background: #f0f0f0;
  color: #555;
  cursor: pointer;
  font-size: 13px;
  font-family: inherit;
}

.snippet-name-prompt .dismiss-btn:hover {
  background: #e0e0e0;
}

/* Link / image insertion popover */
.link-popover {
  position: absolute;
  top: 100px;
  left: 16px;
  z-index: 35;
  width: 320px;
  max-width: calc(100% - 32px);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 8px;
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.18);
}

.popover-title {
  font-size: 12px;
  font-weight: 600;
  color: #333;
}

.popover-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: #666;
}

.popover-field input {
  padding: 6px 8px;
  border: 1px solid #ddd;
  border-radius: 5px;
  font-family: inherit;
  font-size: 13px;
  color: #333;
  outline: none;
  box-sizing: border-box;
  width: 100%;
}

.popover-field input:focus {
  border-color: #0066cc;
}

.popover-field input.error {
  border-color: #e53935;
}

.popover-error {
  font-size: 12px;
  color: #c62828;
  line-height: 1.3;
}

.popover-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.popover-insert,
.popover-cancel {
  padding: 5px 12px;
  border-radius: 5px;
  border: none;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.popover-insert {
  background: #0066cc;
  color: #fff;
}

.popover-insert:hover {
  background: #0052a3;
}

.popover-cancel {
  background: #f0f0f0;
  color: #555;
}

.popover-cancel:hover {
  background: #e0e0e0;
}

/* Draft conflict chooser (blocks the editor until the user picks) */
.draft-conflict-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  background: rgba(255, 255, 255, 0.97);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow: auto;
  box-sizing: border-box;
}

.conflict-chooser {
  width: 100%;
  max-width: 860px;
  max-height: 100%;
  overflow: auto;
  background: #fff;
  border: 1px solid #e0e0e0;
  border-radius: 10px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.15);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
}

.conflict-chooser h4 {
  margin: 0;
  font-size: 14px;
  color: #222;
}

.conflict-explanation {
  margin: 0;
  font-size: 12px;
  color: #555;
  line-height: 1.45;
}

.conflict-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.conflict-option {
  border: 1px solid #e0e0e0;
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  background: #fcfcfc;
}

.conflict-option-title {
  font-size: 12px;
  font-weight: 600;
  color: #333;
}

.conflict-preview {
  margin: 0;
  padding: 8px;
  background: #f4f4f4;
  border-radius: 4px;
  font-size: 12px;
  line-height: 1.45;
  font-family: 'SF Mono', Consolas, 'Courier New', monospace;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 180px;
  overflow: auto;
  flex: 1 1 auto;
}

.conflict-option .btn {
  align-self: flex-start;
}

.conflict-option .btn-conflict-use-field {
  background: #f0f0f0;
  color: #333;
}

.conflict-option .btn-conflict-use-field:hover {
  background: #e0e0e0;
}

.conflict-option .btn-conflict-restore-saved {
  background: #0066cc;
  color: #fff;
}

.conflict-option .btn-conflict-restore-saved:hover {
  background: #0052a3;
}

.status-draft.is-error {
  cursor: pointer;
}

@media (max-width: 720px) {
  .overlay {
    padding: 8px;
  }

  .container {
    width: 94vw;
    height: 90vh;
    max-height: 90vh;
  }

  .body {
    flex-direction: column;
    overflow-y: auto;
  }

  .left-panel {
    flex: 0 0 auto;
    height: 45%;
    min-height: 170px;
    border-right: none;
    border-bottom: 1px solid #e0e0e0;
  }

  .right-panel {
    flex: 0 0 auto;
    height: 45%;
    min-height: 170px;
  }

  .toolbar-secondary {
    margin-left: 0;
  }

  .conflict-options {
    grid-template-columns: 1fr;
  }

  .link-popover {
    left: 8px;
    right: 8px;
    width: auto;
    max-width: none;
  }

  .status-draft {
    margin-left: 0;
  }
}
`;

  const api = {
    css: CSS_TEXT,
    getStyles: function () {
      return CSS_TEXT;
    }
  };

  global.MdSnModalStyles = api;
})(globalThis);
