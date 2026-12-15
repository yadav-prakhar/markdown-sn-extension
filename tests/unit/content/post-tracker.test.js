import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadSource } from '../../setup/load-source.js';
import {
  buildClassicActivityForm,
  buildContentEditableJournal
} from '../../fixtures/journal-fixtures.js';

function flushMicrotasks() {
  return Promise.resolve();
}

describe('MdSnPostTracker', () => {
  let PostTracker;
  let Adapters;

  beforeEach(() => {
    loadSource('content/journal-adapters.js');
    loadSource('content/post-tracker.js');
    PostTracker = globalThis.MdSnPostTracker;
    Adapters = globalThis.MdSnJournalAdapters;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete document.execCommand;
  });

  function setupClassic(value = 'Initial note') {
    const fixture = buildClassicActivityForm({ value });
    const adapter = Adapters.createAdapter(fixture.textarea);
    const onIntent = vi.fn();
    const onPosted = vi.fn();
    const onRetained = vi.fn();
    vi.useFakeTimers();
    const tracker = PostTracker.watch(adapter, {
      onIntent,
      onPosted,
      onRetained,
      timeoutMs: 5000,
      quietMs: 200,
      pollMs: 50
    });
    return { ...fixture, adapter, onIntent, onPosted, onRetained, tracker };
  }

  it('confirms on post click + field clear + quiet period', async () => {
    const { button, adapter, onIntent, onPosted, onRetained, tracker } = setupClassic();

    expect(tracker.supportsAutoClear).toBe(true);
    button.click();
    expect(onIntent).toHaveBeenCalledTimes(1);
    expect(onIntent).toHaveBeenCalledWith({ fieldValueBefore: 'Initial note' });

    adapter.write('');
    vi.advanceTimersByTime(400);
    await flushMicrotasks();

    expect(onPosted).toHaveBeenCalledTimes(1);
    expect(onPosted).toHaveBeenCalledWith({
      fieldValueBefore: 'Initial note',
      activityAdded: false
    });
    expect(onRetained).not.toHaveBeenCalled();
    expect(tracker.getState().status).toBe('posted');
    tracker.stop();
  });

  it('does not confirm when field is cleared without a post intent', async () => {
    const { adapter, onPosted, tracker } = setupClassic();
    adapter.write('');
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();
    expect(tracker.getState().status).toBe('idle');
    tracker.stop();
  });

  it('does not confirm when post is clicked but field is not cleared (retains on timeout)', async () => {
    const { button, onIntent, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    expect(onIntent).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();

    vi.advanceTimersByTime(4500);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).toHaveBeenCalledWith({
      reason: 'timeout',
      fieldValueBefore: 'Initial note'
    });
    expect(tracker.getState().status).toBe('retained');
  });

  it('ignores generic form submit / Update / Save controls', async () => {
    const { form, textarea, onIntent, onPosted, tracker } = setupClassic();
    const save = document.createElement('button');
    save.type = 'submit';
    save.id = 'save_button';
    save.textContent = 'Update';
    form.appendChild(save);

    const submitEvent = new window.Event('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(submitEvent, 'submitter', { value: save });
    form.dispatchEvent(submitEvent);
    expect(onIntent).not.toHaveBeenCalled();

    // Bare submit without submitter
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    expect(onIntent).not.toHaveBeenCalled();

    // Generic button click
    save.click();
    expect(onIntent).not.toHaveBeenCalled();

    textarea.value = '';
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();
    tracker.stop();
  });

  it('recognizes journal-specific submit events via event.submitter', async () => {
    const { form, button, adapter, onIntent, onPosted, tracker } = setupClassic();
    const submitEvent = new window.Event('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(submitEvent, 'submitter', { value: button });
    form.dispatchEvent(submitEvent);
    expect(onIntent).toHaveBeenCalledTimes(1);

    adapter.write('');
    vi.advanceTimersByTime(400);
    await flushMicrotasks();
    expect(onPosted).toHaveBeenCalledTimes(1);
    tracker.stop();
  });

  it('ignores journal post control clicks belonging to a different form', async () => {
    const { button, onIntent, tracker } = setupClassic();
    const otherForm = document.createElement('form');
    otherForm.id = 'problem.do';
    otherForm.appendChild(button);
    document.body.appendChild(otherForm);

    button.click();
    expect(onIntent).not.toHaveBeenCalled();
    tracker.stop();
  });

  it('ignores disabled journal post controls and empty field intents', async () => {
    const { button, textarea, onIntent, tracker } = setupClassic('   ');
    button.click();
    expect(onIntent).not.toHaveBeenCalled();

    textarea.value = 'Some note';
    button.disabled = true;
    button.click();
    expect(onIntent).not.toHaveBeenCalled();

    button.disabled = false;
    button.setAttribute('aria-disabled', 'true');
    button.click();
    expect(onIntent).not.toHaveBeenCalled();

    // Restore original control in case close happens after
    tracker.stop();
  });

  it('retains with validation-error when a validation error appears', async () => {
    const { form, button, adapter, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    const error = document.createElement('div');
    error.className = 'sn-stream-input-error';
    error.textContent = 'Required';
    form.appendChild(error);
    adapter.write('');

    vi.advanceTimersByTime(400);
    await flushMicrotasks();

    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).toHaveBeenCalledTimes(1);
    expect(onRetained).toHaveBeenCalledWith({
      reason: 'validation-error',
      fieldValueBefore: 'Initial note'
    });
    tracker.stop();
  });

  it('ignores pre-existing unrelated error nodes in the form', async () => {
    const fixture = buildClassicActivityForm({ value: 'Note' });
    const adapter = Adapters.createAdapter(fixture.textarea);
    const preexisting = document.createElement('div');
    preexisting.className = 'has-error';
    preexisting.textContent = 'Other field error';
    fixture.form.appendChild(preexisting);

    const onPosted = vi.fn();
    const onRetained = vi.fn();
    vi.useFakeTimers();
    const tracker = PostTracker.watch(adapter, {
      onPosted,
      onRetained,
      timeoutMs: 3000,
      quietMs: 150,
      pollMs: 50
    });

    fixture.button.click();
    adapter.write('');
    vi.advanceTimersByTime(300);
    await flushMicrotasks();

    expect(onPosted).toHaveBeenCalledTimes(1);
    expect(onRetained).not.toHaveBeenCalled();
    tracker.stop();
  });

  it('retains with timeout', async () => {
    const { button, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    vi.advanceTimersByTime(5000);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).toHaveBeenCalledWith({
      reason: 'timeout',
      fieldValueBefore: 'Initial note'
    });
    tracker.stop();
  });

  it('does not confirm on activity addition alone', async () => {
    const { button, activityStream, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    const item = document.createElement('div');
    item.className = 'activity-stream-entry';
    item.textContent = 'Entry';
    activityStream.appendChild(item);

    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();
    // Eventually times out without clearing the field.
    vi.advanceTimersByTime(5000);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).toHaveBeenCalledWith(expect.objectContaining({ reason: 'timeout' }));
    tracker.stop();
  });

  it('confirms strongly when field clears together with an activity addition', async () => {
    const { button, activityStream, adapter, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    const item = document.createElement('div');
    item.className = 'activity-stream-entry';
    item.textContent = 'New activity';
    activityStream.appendChild(item);
    adapter.write('');

    // One poll is enough: cleared + activityAdded confirms without waiting quietMs.
    vi.advanceTimersByTime(50);
    await flushMicrotasks();

    expect(onPosted).toHaveBeenCalledTimes(1);
    expect(onPosted).toHaveBeenCalledWith({
      fieldValueBefore: 'Initial note',
      activityAdded: true
    });
    expect(onRetained).not.toHaveBeenCalled();
    tracker.stop();
  });

  it('never auto-confirms for contenteditable adapters', async () => {
    const { editor } = buildContentEditableJournal({
      wrapperAttribute: ['data-type', 'journal_input'],
      ariaLabel: 'Work notes',
      text: 'Draft note'
    });
    const adapter = Adapters.createAdapter(editor);
    const onIntent = vi.fn();
    const onPosted = vi.fn();
    const onRetained = vi.fn();
    vi.useFakeTimers();
    const tracker = PostTracker.watch(adapter, {
      onIntent,
      onPosted,
      onRetained,
      timeoutMs: 500,
      quietMs: 100,
      pollMs: 25
    });

    expect(tracker.supportsAutoClear).toBe(false);
    // Even a classic post button click must not be tracked for contenteditable.
    const button = document.createElement('button');
    button.className = 'activity-submit';
    document.body.appendChild(button);
    button.click();
    editor.textContent = '';
    vi.advanceTimersByTime(2000);
    await flushMicrotasks();

    expect(onIntent).not.toHaveBeenCalled();
    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).not.toHaveBeenCalled();
    tracker.stop();
    expect(tracker.getState().status).toBe('stopped');
  });

  it('supports delayed clear within timeout', async () => {
    const { button, adapter, onPosted, tracker } = setupClassic();
    button.click();
    vi.advanceTimersByTime(100);
    await flushMicrotasks();
    expect(onPosted).not.toHaveBeenCalled();

    adapter.write('');
    vi.advanceTimersByTime(350);
    await flushMicrotasks();
    expect(onPosted).toHaveBeenCalledTimes(1);
    tracker.stop();
  });

  it('retains with field-changed when user edits to different non-empty text before clear', async () => {
    const { button, adapter, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    adapter.write('Different note');
    vi.advanceTimersByTime(50);
    await flushMicrotasks();

    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).toHaveBeenCalledWith({
      reason: 'field-changed',
      fieldValueBefore: 'Initial note'
    });
    tracker.stop();
  });

  it('retains with detached when the field is removed from DOM while pending', async () => {
    const { form, button, adapter, onPosted, onRetained, tracker } = setupClassic();
    button.click();
    // happy-dom's form.remove() misbehaves; remove via parentNode.
    form.parentNode.removeChild(form);
    vi.advanceTimersByTime(50);
    await flushMicrotasks();

    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).toHaveBeenCalledWith({
      reason: 'detached',
      fieldValueBefore: 'Initial note'
    });
    tracker.stop();
  });

  it('stop() removes listeners/timers so later click and clear cannot confirm', async () => {
    const { button, adapter, onIntent, onPosted, onRetained, tracker } = setupClassic();
    tracker.stop();
    button.click();
    adapter.write('');
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onIntent).not.toHaveBeenCalled();
    expect(onPosted).not.toHaveBeenCalled();
    expect(onRetained).not.toHaveBeenCalled();
    expect(tracker.getState().status).toBe('stopped');
    // Safe to call multiple times.
    tracker.stop();
    tracker.stop();
  });

  it('ignores repeat intents while pending', async () => {
    const { button, adapter, onIntent, onPosted, tracker } = setupClassic();
    button.click();
    button.click();
    expect(onIntent).toHaveBeenCalledTimes(1);

    adapter.write('');
    vi.advanceTimersByTime(400);
    await flushMicrotasks();
    expect(onPosted).toHaveBeenCalledTimes(1);

    // Tracker cleans up after terminal state; later posts are ignored.
    button.click();
    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it('uses injectable timers/now for deterministic tests', async () => {
    const fixture = buildClassicActivityForm({ value: 'Inject me' });
    const adapter = Adapters.createAdapter(fixture.textarea);
    const timers = [];
    let timerId = 0;
    const onPosted = vi.fn();
    const tracker = PostTracker.watch(adapter, {
      onPosted,
      quietMs: 100,
      pollMs: 25,
      timeoutMs: 1000,
      now: () => 1000,
      setInterval: (fn, ms) => {
        const id = ++timerId;
        timers.push({ id, type: 'interval', fn, ms, cleared: false });
        return id;
      },
      clearInterval: (id) => {
        const t = timers.find(x => x.id === id);
        if (t) t.cleared = true;
      },
      setTimeout: (fn, ms) => {
        const id = ++timerId;
        timers.push({ id, type: 'timeout', fn, ms, cleared: false });
        return id;
      },
      clearTimeout: (id) => {
        const t = timers.find(x => x.id === id);
        if (t) t.cleared = true;
      }
    });

    fixture.button.click();
    adapter.write('');
    const interval = timers.find(t => t.type === 'interval');
    expect(interval).toBeTruthy();
    expect(interval.ms).toBe(25);
    interval.fn();
    // Quiet timer scheduled with quietMs after first empty poll.
    const quiet = timers.find(t => t.type === 'timeout' && t.ms === 100);
    expect(quiet).toBeTruthy();
    quiet.fn();
    expect(onPosted).toHaveBeenCalledWith({
      fieldValueBefore: 'Inject me',
      activityAdded: false
    });
    // Cleanup marked pending timers cleared.
    const timeout = timers.find(t => t.type === 'timeout' && t.ms !== 100);
    if (timeout) expect(timeout.cleared).toBe(true);
    tracker.stop();
  });

  it('returns supportsAutoClear:false for unsupported adapters', () => {
    const onIntent = vi.fn();
    const tracker = PostTracker.watch(null, { onIntent });
    expect(tracker.supportsAutoClear).toBe(false);
    expect(typeof tracker.stop).toBe('function');
    expect(tracker.getState().status).toBe('unsupported');
    tracker.stop();
    expect(tracker.getState().status).toBe('stopped');
    expect(onIntent).not.toHaveBeenCalled();
  });
});
