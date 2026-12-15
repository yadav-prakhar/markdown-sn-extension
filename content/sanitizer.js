// DOM allowlist sanitizer for preview HTML.
// Parses untrusted HTML with DOMParser (inert document), walks the resulting
// tree and rebuilds a clean subtree using an explicit element/attribute
// allowlist. Converter-generated <style> blocks are preserved only when their
// CSS passes a strict allowlist validation; otherwise the entire style tag is
// dropped (conservative policy: one unsafe rule rejects the whole block).
(function(root) {
  'use strict';

  // Elements that are safe to keep in preview HTML.
  // (Converter-generated output uses these tags; common inline structure is
  // included for hand-authored markdown HTML that survives sanitization.)
  const ALLOWED_TAGS = new Set([
    'p', 'br', 'hr',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'mark',
    'code', 'pre', 'span',
    'blockquote',
    'ul', 'ol', 'li',
    'a', 'img',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    'style'
  ]);

  // Dangerous or unsupported elements: remove the element AND its contents.
  // Unknown non-listed elements (e.g. <div>, <section>) are unwrapped instead,
  // preserving their sanitized children.
  const DROP_WITH_CONTENT = new Set([
    'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
    'svg', 'math',
    'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup',
    'fieldset', 'legend', 'label', 'datalist', 'output', 'progress', 'meter',
    'template', 'meta', 'link', 'base', 'title', 'head',
    'video', 'audio', 'source', 'track', 'canvas', 'noscript',
    'noembed', 'noframes', 'xmp', 'plaintext', 'portal', 'marquee'
  ]);

  // Attributes accepted on every allowed non-void element.
  const GLOBAL_ATTRS = new Set(['class', 'title']);

  // Per-element attribute allowlist (excluding global attrs).
  const ELEMENT_ATTRS = {
    a: new Set(['href']),
    img: new Set(['src', 'alt', 'width', 'height']),
    td: new Set(['colspan', 'rowspan']),
    th: new Set(['colspan', 'rowspan']),
    ol: new Set(['start'])
  };

  // Even if an attr slips into an allowlist, these are always rejected.
  const BLOCKED_ATTRS = new Set(['style', 'srcdoc', 'srcset', 'target', 'formaction', 'action']);

  const ALLOWED_CSS_PROPERTIES = new Set([
    'color', 'background-color',
    'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
    'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
    'border-left', 'border-color', 'border-style', 'border-width',
    'border-collapse', 'border-spacing', 'border-radius',
    'display', 'font-size', 'font-family', 'font-weight',
    'text-align', 'vertical-align', 'text-decoration',
    'width', 'height', 'overflow', 'word-break', 'line-height', 'white-space'
  ]);

  const ALLOWED_SELECTOR_TAGS = new Set([
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'strong', 'b', 'em', 'i', 'u', 's', 'strike',
    'code', 'pre', 'span', 'blockquote',
    'ul', 'ol', 'li', 'a', 'img',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'div'
  ]);

  // Reject CSS containing anything that could load external resources, execute
  // script, escape the style context, or use layout/scripting hazards.
  const FORBIDDEN_CSS_PATTERN = /@|\\|\/\*|\*\/|<\/?|url\s*\(|expression\s*\(|behavior\s*:|javascript\s*:|vbscript\s*:|data\s*:|-moz-binding|binding\s*:|var\s*\(|attr\s*\(|image-set\s*\(|element\s*\(|content\s*:|filter\s*:|position\s*:|z-index\s*:/i;

  // Conservative CSS value charset (converter uses colors, lengths, keywords,
  // percentages and simple font stacks: "Arial, sans-serif").
  const SAFE_CSS_VALUE = /^[a-zA-Z0-9#%.,\-\s_]+$/;

  function getDOMParser() {
    if (typeof window !== 'undefined' && window && typeof window.DOMParser === 'function') {
      return window.DOMParser;
    }
    if (typeof DOMParser !== 'undefined' && typeof DOMParser === 'function') {
      return DOMParser;
    }
    return null;
  }

  function escapeHtmlText(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // Returns a safe normalized URL string, or null if the URL must be dropped.
  // mode === 'image': only absolute http/https URLs are allowed.
  // mode === 'link': http/https/mailto/tel/relative/hash/query are allowed.
  function sanitizeUrl(value, mode) {
    if (value == null) return null;
    const trimmed = String(value).trim();
    if (!trimmed) return null;
    // Reject embedded control characters (obfuscation vector: "java\tscript:").
    if (/[\u0000-\u001F\u007F-\u009F]/.test(trimmed)) return null;

    // Whitespace-stripped, lowercased probe for scheme detection; catches
    // leading/embedded whitespace obfuscation such as " javascript:".
    const probe = trimmed.replace(/\s+/g, '').toLowerCase();

    if (mode === 'image') {
      // Remote http/https images are explicitly allowed; data:, blob:,
      // javascript:, vbscript:, relative and protocol-relative URLs are not.
      if (!/^https?:\/\/[^/\s]+/i.test(probe)) return null;
      return trimmed;
    }

    // Link URLs.
    const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(probe);
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      if (scheme === 'http' || scheme === 'https' || scheme === 'mailto' || scheme === 'tel') {
        return trimmed;
      }
      return null;
    }
    // No scheme: relative path, hash, or query string. Reject backslash tricks
    // that some browsers normalize into protocol-relative URLs.
    if (trimmed.indexOf('\\') !== -1) return null;
    return trimmed;
  }

  function sanitizeDimension(value) {
    const v = String(value == null ? '' : value).trim();
    if (!/^\d+(?:\.\d+)?%?$/.test(v)) return null;
    return v;
  }

  function sanitizePositiveInt(value) {
    const v = String(value == null ? '' : value).trim();
    if (!/^\d+$/.test(v)) return null;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 1 || n > 1000) return null;
    return String(n);
  }

  function isAllowedSimpleSelector(token) {
    const match = /^([a-zA-Z][a-zA-Z0-9]*)?((?:\.[A-Za-z0-9_-]+)+)?$/.exec(token);
    if (!match) return false;
    const tag = match[1];
    const classes = match[2];
    if (!tag && !classes) return false;
    if (tag && !ALLOWED_SELECTOR_TAGS.has(tag.toLowerCase())) return false;
    return true;
  }

  function isAllowedSelector(selector) {
    if (!selector) return false;
    const normalized = selector.replace(/\s*([>+~])\s*/g, ' $1 ').trim();
    if (!normalized) return false;
    const tokens = normalized.split(/\s+/);
    let expectingSimple = true;
    for (const token of tokens) {
      if (token === '>' || token === '+' || token === '~') {
        if (expectingSimple) return false;
        expectingSimple = true;
      } else {
        if (!isAllowedSimpleSelector(token)) return false;
        expectingSimple = false;
      }
    }
    return !expectingSimple;
  }

  function isAllowedSelectorList(selectorText) {
    const selectors = selectorText.split(',');
    if (selectors.length === 0) return false;
    return selectors.every(sel => isAllowedSelector(sel.trim()));
  }

  function validateDeclarations(text) {
    const rawParts = text.split(';');
    const declarations = [];
    for (const raw of rawParts) {
      const part = raw.trim();
      if (!part) continue;
      const colon = part.indexOf(':');
      if (colon <= 0) return null;
      const prop = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();
      if (!ALLOWED_CSS_PROPERTIES.has(prop)) return null;
      if (!value || !SAFE_CSS_VALUE.test(value)) return null;
      if (FORBIDDEN_CSS_PATTERN.test(value)) return null;
      declarations.push(`${prop}: ${value}`);
    }
    if (declarations.length === 0) return null;
    return declarations;
  }

  // Validates converter-style CSS. Returns the safe CSS text (trimmed original)
  // or null if the whole stylesheet must be discarded.
  function validateCss(css) {
    if (typeof css !== 'string') return null;
    const trimmed = css.trim();
    if (!trimmed) return null;
    if (FORBIDDEN_CSS_PATTERN.test(trimmed)) return null;

    const ruleRegex = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    let lastIndex = 0;
    let ruleCount = 0;
    while ((match = ruleRegex.exec(trimmed)) !== null) {
      if (trimmed.slice(lastIndex, match.index).trim() !== '') return null;
      lastIndex = ruleRegex.lastIndex;
      const selectorText = match[1].trim();
      const declarationsText = match[2].trim();
      if (!isAllowedSelectorList(selectorText)) return null;
      if (validateDeclarations(declarationsText) === null) return null;
      ruleCount++;
    }
    if (ruleCount === 0) return null;
    if (trimmed.slice(lastIndex).trim() !== '') return null;
    return trimmed;
  }

  function copyAllowedAttributes(source, target, tag) {
    const attrs = source.attributes;
    if (!attrs || attrs.length === 0) return;
    const perTag = ELEMENT_ATTRS[tag];
    let hasHref = false;

    for (let i = 0; i < attrs.length; i++) {
      const attr = attrs[i];
      const rawName = attr.name || '';
      const name = rawName.toLowerCase();
      if (!name) continue;
      if (name.indexOf('on') === 0) continue;
      if (BLOCKED_ATTRS.has(name)) continue;

      const value = attr.value == null ? '' : String(attr.value);

      if (name === 'class' || name === 'title') {
        target.setAttribute(name, value);
        continue;
      }
      if (!perTag || !perTag.has(name)) continue;

      if (tag === 'a' && name === 'href') {
        const safe = sanitizeUrl(value, 'link');
        if (safe) {
          target.setAttribute('href', safe);
          hasHref = true;
        }
      } else if (tag === 'img' && name === 'src') {
        const safe = sanitizeUrl(value, 'image');
        if (safe) target.setAttribute('src', safe);
      } else if (tag === 'img' && (name === 'width' || name === 'height')) {
        const safe = sanitizeDimension(value);
        if (safe) target.setAttribute(name, safe);
      } else if (tag === 'img' && name === 'alt') {
        target.setAttribute('alt', value);
      } else if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan')) {
        const safe = sanitizePositiveInt(value);
        if (safe) target.setAttribute(name, safe);
      } else if (tag === 'ol' && name === 'start') {
        const safe = sanitizePositiveInt(value);
        if (safe) target.setAttribute(name, safe);
      }
    }

    if (tag === 'a' && hasHref) {
      target.setAttribute('rel', 'noopener noreferrer');
    }
  }

  function sanitizeChildren(sourceParent, targetParent, outDoc, allowStyles) {
    const children = sourceParent.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      const nodeType = node.nodeType;

      if (nodeType === 3) {
        // Text node (escaped automatically when serialized).
        targetParent.appendChild(outDoc.createTextNode(node.nodeValue || ''));
        continue;
      }
      if (nodeType !== 1) {
        // Drop comments, processing instructions, CDATA, etc.
        continue;
      }

      const tag = String(node.localName || node.tagName || '').toLowerCase();
      if (!tag) continue;

      if (tag === 'style') {
        if (!allowStyles) continue;
        const safeCss = validateCss(node.textContent || '');
        if (safeCss) {
          const styleEl = outDoc.createElement('style');
          styleEl.setAttribute('type', 'text/css');
          styleEl.appendChild(outDoc.createTextNode(safeCss));
          targetParent.appendChild(styleEl);
        }
        continue;
      }

      if (DROP_WITH_CONTENT.has(tag)) continue;

      if (!ALLOWED_TAGS.has(tag)) {
        // Unknown harmless wrapper: keep its sanitized children only.
        sanitizeChildren(node, targetParent, outDoc, allowStyles);
        continue;
      }

      const clean = outDoc.createElement(tag);
      copyAllowedAttributes(node, clean, tag);
      targetParent.appendChild(clean);
      sanitizeChildren(node, clean, outDoc, allowStyles);
    }
  }

  function sanitizeHtml(html, options) {
    if (typeof html !== 'string' || html.length === 0) return '';
    const allowStyles = !options || options.allowStyles !== false;

    const Parser = getDOMParser();
    if (!Parser) {
      // No DOM parser available: safest fallback is plain escaped text.
      return escapeHtmlText(html);
    }

    // <link> is always dropped; removing it before parsing also avoids
    // inert-document stylesheet loading side effects in test/DOM shims.
    const preparse = html.replace(/<link\b[^>]*>/gi, '');

    let doc;
    try {
      doc = new Parser().parseFromString(preparse, 'text/html');
    } catch (err) {
      return escapeHtmlText(html);
    }
    if (!doc || !doc.body) return escapeHtmlText(html);

    const container = doc.createElement('div');
    sanitizeChildren(doc.body, container, doc, allowStyles);
    return container.innerHTML;
  }

  const api = {
    sanitizeHtml
  };

  root.MdSnSanitizer = api;
  if (typeof window !== 'undefined' && window && window !== root) {
    window.MdSnSanitizer = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
