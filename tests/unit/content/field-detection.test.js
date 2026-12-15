import { describe, it, expect, beforeEach } from 'vitest';
import { setupContent } from './_setup.js';
import {
  buildClassicActivityForm,
  buildWorkspaceTextarea,
  buildContentEditableJournal,
  buildGenericContentEditable,
  buildDescriptionTextarea
} from '../../fixtures/journal-fixtures.js';

describe('Content Script - Field Detection (real discovery/adapter source)', () => {
  let api;

  beforeEach(async () => {
    ({ api } = await setupContent());
  });

  describe('Work Notes Detection', () => {
    it('detects work_notes textarea', () => {
      const textarea = document.createElement('textarea');
      textarea.id = 'incident.work_notes';
      expect(api.isJournalField(textarea)).toBe(true);
    });

    it('detects task and change_request work_notes textareas', () => {
      ['task.work_notes', 'change_request.work_notes', 'problem.work_notes'].forEach(id => {
        const textarea = document.createElement('textarea');
        textarea.id = id;
        expect(api.isJournalField(textarea)).toBe(true);
      });
    });
  });

  describe('Comments Detection', () => {
    it('detects comments textarea with any prefix', () => {
      ['incident.comments', 'task.comments', 'change_request.comments'].forEach(id => {
        const textarea = document.createElement('textarea');
        textarea.id = id;
        expect(api.isJournalField(textarea)).toBe(true);
      });
    });
  });

  describe('Activity Stream Detection', () => {
    it('detects activity-stream textareas by id', () => {
      const ids = [
        'activity-stream-textarea',
        'activity-stream-work_notes-textarea',
        'activity-stream-comments-textarea',
        'activity-stream-custom-field'
      ];
      ids.forEach(id => {
        const textarea = document.createElement('textarea');
        textarea.id = id;
        expect(api.isJournalField(textarea)).toBe(true);
      });
    });
  });

  describe('Workspace UI Detection', () => {
    it('detects journal_input container textarea', () => {
      const { textarea } = buildWorkspaceTextarea();
      expect(api.isJournalField(textarea)).toBe(true);
    });
  });

  describe('Semantic contenteditable detection', () => {
    it('detects semantic contenteditable journal editors (wrapper attribute, class, aria-label, placeholder)', () => {
      const cases = [
        { wrapperAttribute: ['data-type', 'journal_input'], ariaLabel: 'Work notes' },
        { wrapperClass: 'journal_input' },
        { editorClass: 'work_notes-editor' },
        { editorId: 'activity-stream-editor' },
        { ariaLabel: 'Additional comments' },
        { placeholder: 'Work notes' },
        { attrs: { 'data-stream-text-input': 'work_notes' } }
      ];
      cases.forEach((options, index) => {
        const { wrapper, editor } = buildContentEditableJournal(options);
        expect(api.isJournalField(editor), 'case ' + index).toBe(true);
        wrapper.remove();
      });
    });

    it('never detects generic contenteditable / role=textbox editors', () => {
      const { wrapper, editor } = buildGenericContentEditable({ ariaLabel: 'Search notes' });
      expect(api.isJournalField(editor)).toBe(false);
      wrapper.remove();

      const plain = document.createElement('div');
      plain.setAttribute('contenteditable', 'true');
      plain.setAttribute('role', 'textbox');
      document.body.appendChild(plain);
      expect(api.isJournalField(plain)).toBe(false);
      plain.remove();
    });

    it('excludes contenteditable fields inside description-like ancestors', () => {
      const { wrapper, editor } = buildContentEditableJournal({
        wrapperClass: 'short_description-editor',
        ariaLabel: 'Work notes'
      });
      expect(api.isJournalField(editor)).toBe(false);
      wrapper.remove();
    });
  });

  describe('Exclusion Patterns', () => {
    it('excludes description, short_description, resolution_notes, justification', () => {
      ['incident.description', 'incident.short_description', 'incident.resolution_notes',
        'change_request.justification', 'incident.description_work_notes'].forEach(id => {
        const textarea = document.createElement('textarea');
        textarea.id = id;
        expect(api.isJournalField(textarea), id).toBe(false);
      });
    });

    it('excludes field with description in name attribute', () => {
      const textarea = document.createElement('textarea');
      textarea.id = 'incident.work_notes';
      textarea.name = 'sys_description';
      expect(api.isJournalField(textarea)).toBe(false);
    });

    it('excludes description fixture built by shared fixture', () => {
      const { wrapper, textarea } = buildDescriptionTextarea();
      expect(api.isJournalField(textarea)).toBe(false);
      wrapper.remove();
    });

    it('excludes classic activity textarea inside description wrapper', () => {
      const wrap = document.createElement('div');
      wrap.className = 'short_description-wrapper';
      const ta = document.createElement('textarea');
      ta.id = 'activity-stream-textarea';
      wrap.appendChild(ta);
      document.body.appendChild(wrap);
      expect(api.isJournalField(ta)).toBe(false);
      wrap.remove();
    });
  });

  describe('Edge Cases', () => {
    it('returns false for non-textarea elements and null/undefined', () => {
      const input = document.createElement('input');
      input.id = 'incident.work_notes';
      expect(api.isJournalField(input)).toBe(false);
      expect(api.isJournalField(null)).toBe(false);
      expect(api.isJournalField(undefined)).toBe(false);
      expect(api.isJournalField(document.createElement('textarea'))).toBe(false);
      expect(api.isJournalField(document.createElement('div'))).toBe(false);
    });

    it('returns false if already enhanced (legacy guard)', () => {
      const textarea = document.createElement('textarea');
      textarea.id = 'incident.work_notes';
      textarea.dataset.mdSnEnhanced = 'true';
      expect(api.isJournalField(textarea)).toBe(false);
    });

    it('does not match work_notes in the middle of ID', () => {
      const textarea = document.createElement('textarea');
      textarea.id = 'work_notes.something_else';
      expect(api.isJournalField(textarea)).toBe(false);
    });

    it('handles classic activity form fixture', () => {
      const { textarea, form } = buildClassicActivityForm();
      expect(api.isJournalField(textarea)).toBe(true);
      if (form.parentNode) form.parentNode.removeChild(form);
    });
  });

  describe('getAdapter', () => {
    it('returns adapters for textarea and semantic contenteditable fields, null otherwise', () => {
      const { textarea } = buildClassicActivityForm();
      const adapter = api.getAdapter(textarea);
      expect(adapter).not.toBeNull();
      expect(adapter.kind).toBe('textarea');
      expect(adapter.read()).toBe('');

      const { wrapper, editor } = buildContentEditableJournal({ ariaLabel: 'Work notes' });
      const ceAdapter = api.getAdapter(editor);
      expect(ceAdapter).not.toBeNull();
      expect(ceAdapter.kind).toBe('contenteditable');
      expect(ceAdapter.capabilities.postDetection).toBe(false);

      const { editor: generic } = buildGenericContentEditable({ ariaLabel: 'Search' });
      expect(api.getAdapter(generic)).toBeNull();

      expect(api.getAdapter(null)).toBeNull();
      expect(api.getAdapter(document.createElement('div'))).toBeNull();
      formCleanup();
      wrapper.remove();
    });

    function formCleanup() {
      document.querySelectorAll("form").forEach(f => { if (f.parentNode) f.parentNode.removeChild(f); });
    }
  });
});
