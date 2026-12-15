/**
 * Shared DOM fixtures for journal adapter/discovery/context/toolbar/post
 * tracker unit tests. All builders use the current happy-dom document.
 */

export function buildClassicActivityForm(options = {}) {
  const doc = globalThis.document;
  const form = doc.createElement('form');
  form.id = 'incident.do';
  if (options.sysId) {
    const hidden = doc.createElement('input');
    hidden.type = 'hidden';
    hidden.name = 'sys_id';
    hidden.value = options.sysId;
    form.appendChild(hidden);
  }

  const outer = doc.createElement('div');
  outer.className = 'journal-wrapper';

  const streamContainer = doc.createElement('div');
  streamContainer.className = 'sn-stream-textarea-container';

  const textarea = doc.createElement('textarea');
  textarea.id = 'activity-stream-textarea';
  textarea.setAttribute('data-stream-text-input', options.field || 'work_notes');
  textarea.setAttribute('aria-label', options.field === 'comments' ? 'Additional comments' : 'Work notes');
  textarea.setAttribute('ng-model', 'inputTypeValue');
  if (options.value != null) textarea.value = options.value;

  const toggle = doc.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'sn-stream-toggle';

  streamContainer.appendChild(textarea);
  streamContainer.appendChild(toggle);
  outer.appendChild(streamContainer);

  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'activity-submit';
  button.setAttribute('ng-click', 'postJournalEntryForCurrent($event)');
  button.textContent = 'Post';
  outer.appendChild(button);

  const activityStream = doc.createElement('div');
  activityStream.className = 'activity-stream';
  activityStream.id = 'activity-stream';
  outer.appendChild(activityStream);

  form.appendChild(outer);
  doc.body.appendChild(form);

  return { form, outer, streamContainer, textarea, toggle, button, activityStream };
}

export function buildWorkspaceTextarea() {
  const doc = globalThis.document;
  const container = doc.createElement('div');
  container.setAttribute('data-type', 'journal_input');
  const textarea = doc.createElement('textarea');
  textarea.id = 'workspace-journal';
  container.appendChild(textarea);
  doc.body.appendChild(container);
  return { container, textarea };
}

export function buildContentEditableJournal(options = {}) {
  const doc = globalThis.document;
  const wrapper = doc.createElement('div');
  wrapper.className = options.wrapperClass || 'sn-stream-textarea-container';
  if (options.wrapperId) wrapper.id = options.wrapperId;
  if (options.wrapperAttribute) wrapper.setAttribute(options.wrapperAttribute[0], options.wrapperAttribute[1]);

  const editor = doc.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  editor.setAttribute('role', 'textbox');
  if (options.editorClass) editor.className = options.editorClass;
  if (options.editorId) editor.id = options.editorId;
  if (options.ariaLabel) editor.setAttribute('aria-label', options.ariaLabel);
  if (options.placeholder) editor.setAttribute('placeholder', options.placeholder);
  if (options.attrs) {
    Object.keys(options.attrs).forEach((name) => editor.setAttribute(name, options.attrs[name]));
  }
  editor.textContent = options.text || '';
  wrapper.appendChild(editor);
  doc.body.appendChild(wrapper);
  return { wrapper, editor };
}

export function buildGenericContentEditable(options = {}) {
  const doc = globalThis.document;
  const wrapper = doc.createElement('div');
  wrapper.className = options.wrapperClass || 'rich-text-editor';
  const editor = doc.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  editor.setAttribute('role', 'textbox');
  if (options.ariaLabel) editor.setAttribute('aria-label', options.ariaLabel);
  if (options.editorClass) editor.className = options.editorClass;
  editor.textContent = options.text || 'generic';
  wrapper.appendChild(editor);
  doc.body.appendChild(wrapper);
  return { wrapper, editor };
}

export function buildDescriptionTextarea() {
  const doc = globalThis.document;
  const wrapper = doc.createElement('div');
  const textarea = doc.createElement('textarea');
  textarea.id = 'incident.short_description';
  textarea.name = 'incident.short_description';
  wrapper.appendChild(textarea);
  doc.body.appendChild(wrapper);
  return { wrapper, textarea };
}
