import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createEditor } from '../../../editor/src/codemirror-entry.js';

describe('CodeMirror entry adapter (history)', () => {
  let parent;
  let editor;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    editor = createEditor({ parent, root: document, value: '' });
  });

  afterEach(() => {
    if (editor) editor.destroy();
    if (parent && parent.parentNode) parent.parentNode.removeChild(parent);
  });

  it('records edits in history so undo() reverts and redo() restores', () => {
    editor.replaceSelection('hello');
    expect(editor.getValue()).toBe('hello');

    expect(editor.undo()).toBe(true);
    expect(editor.getValue()).toBe('');

    expect(editor.redo()).toBe(true);
    expect(editor.getValue()).toBe('hello');
  });

  it('undo() returns false when there is nothing to undo', () => {
    expect(editor.undo()).toBe(false);
    expect(editor.redo()).toBe(false);
  });

  it('groups a burst of replaceSelection edits into an undo step', () => {
    editor.replaceSelection('a');
    editor.replaceSelection('b');
    editor.replaceSelection('c');
    expect(editor.getValue()).toBe('abc');

    expect(editor.undo()).toBe(true);
    expect(editor.getValue()).not.toBe('abc');
  });
});
