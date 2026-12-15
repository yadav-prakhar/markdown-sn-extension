import { describe, it, expect, beforeEach } from 'vitest';
import { loadSource } from '../../setup/load-source.js';

describe('MdSnModalStyles', () => {
  let styles;
  let css;

  beforeEach(() => {
    delete globalThis.MdSnModalStyles;
    loadSource('content/editor-modal-styles.js');
    styles = globalThis.MdSnModalStyles;
    css = styles.getStyles();
  });

  it('exposes css text via css property and getStyles()', () => {
    expect(typeof styles).toBe('object');
    expect(typeof styles.css).toBe('string');
    expect(typeof styles.getStyles).toBe('function');
    expect(styles.getStyles()).toBe(styles.css);
    expect(css.length).toBeGreaterThan(1000);
  });

  it('contains the required modal, pane, footer, snippet and banner classes', () => {
    const required = [
      '.overlay',
      '.container',
      '.header',
      '.close-btn',
      '.body',
      '.left-panel',
      '.right-panel',
      '.panel-label',
      '.preview-content',
      '.footer',
      '.btn',
      '.btn-cancel',
      '.btn-apply',
      '.btn-save-snippet',
      '.snippet-name-prompt',
      '.confirm-btn',
      '.dismiss-btn',
      '.editor-toolbar',
      '.toolbar-group',
      '.toolbar-btn',
      '.toolbar-select',
      '.alerts-wrapper',
      '.alerts-menu',
      '.alert-item',
      '.view-tabs',
      '.view-tab',
      '.output-content',
      '.diagnostics',
      '.diagnostic-item',
      '.status-bar',
      '.status-stats',
      '.status-draft',
      '.draft-retry-btn',
      '.draft-banner',
      '.draft-restore-banner',
      '.draft-kept-banner',
      '.draft-warning-banner',
      '.draft-external-notice',
      '.apply-error-banner',
      '.close-confirm-banner',
      '.draft-conflict-overlay',
      '.conflict-chooser',
      '.conflict-preview',
      '.link-popover',
      '.popover-error',
      '[hidden]'
    ];
    for (const selector of required) {
      expect(css).toContain(selector);
    }
  });

  it('styles both CodeMirror and native fallback editors with full-height scrolling', () => {
    expect(css).toContain('.md-sn-editor-native');
    expect(css).toContain('.cm-editor');
    expect(css).toContain('.cm-scroller');
    expect(css).toContain('.cm-content');
    expect(css).toMatch(/\.cm-scroller\s*\{[^}]*overflow:\s*auto;/s);
    expect(css).toMatch(/\.md-sn-editor-native\s*\{[^}]*font-family:[^;]*monospace/s);
  });

  it('makes the top-level toolbar sticky', () => {
    expect(css).toMatch(/\.editor-toolbar\s*\{[^}]*position:\s*sticky;/s);
    expect(css).toMatch(/\.editor-toolbar\s*\{[^}]*top:\s*0;/s);
  });

  it('keeps the previous modal dimensions (90vw / 1100px, 80vh / 700px)', () => {
    expect(css).toMatch(/\.container\s*\{[^}]*width:\s*90vw;/s);
    expect(css).toMatch(/\.container\s*\{[^}]*max-width:\s*1100px;/s);
    expect(css).toMatch(/\.container\s*\{[^}]*height:\s*80vh;/s);
    expect(css).toMatch(/\.container\s*\{[^}]*max-height:\s*700px;/s);
  });

  it('stacks editor and preview vertically at max-width 720px', () => {
    expect(css).toContain('@media (max-width: 720px)');
    const mediaStart = css.indexOf('@media (max-width: 720px)');
    const mediaCss = css.slice(mediaStart);
    expect(mediaCss).toMatch(/\.body\s*\{[^}]*flex-direction:\s*column;/s);
    expect(mediaCss).toMatch(/\.left-panel\s*\{[^}]*min-height:/s);
    expect(mediaCss).toMatch(/\.right-panel\s*\{[^}]*min-height:/s);
  });
});
