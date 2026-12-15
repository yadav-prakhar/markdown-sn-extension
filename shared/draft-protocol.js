/**
 * Draft protocol — pure, dependency-free draft record schema, key derivation,
 * state transitions and restore decision logic.
 *
 * Works as a classic script (browser content script / importScripts worker) and
 * under Vitest's vm.Script loader. Exposes `globalThis.MdSnDraftProtocol` and has
 * no DOM, chrome, or storage dependencies.
 */
(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const KEY_PREFIX = 'mdsn.drafts.v1.';

  const STATES = Object.freeze({
    DRAFT: 'draft',
    APPLIED: 'applied',
    POSTED: 'posted',
    DISCARDED: 'discarded'
  });
  const VALID_STATES = new Set([
    STATES.DRAFT,
    STATES.APPLIED,
    STATES.POSTED,
    STATES.DISCARDED
  ]);

  const IDENTITY_FIELDS = Object.freeze([
    'origin',
    'table',
    'recordType',
    'recordId',
    'field'
  ]);

  const ACTIVE_STATES = new Set([STATES.DRAFT, STATES.APPLIED]);
  const TOMBSTONE_STATES = new Set([STATES.POSTED, STATES.DISCARDED]);

  function makeError(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isPositiveInteger(value) {
    return Number.isInteger(value) && value > 0;
  }

  function isNonNegativeInteger(value) {
    return Number.isInteger(value) && value >= 0;
  }

  function normalizeIdentity(identity) {
    if (!isPlainObject(identity)) {
      throw makeError('Identity must be an object', 'INVALID_IDENTITY');
    }
    const normalized = {};
    for (const field of IDENTITY_FIELDS) {
      const value = identity[field];
      if (!isNonEmptyString(value)) {
        throw makeError(
          `Identity field "${field}" is required and must be a non-empty string`,
          'INVALID_IDENTITY'
        );
      }
      normalized[field] = value.trim();
    }
    return normalized;
  }

  function hasValidIdentity(identity) {
    if (!isPlainObject(identity)) return false;
    for (const field of IDENTITY_FIELDS) {
      if (!isNonEmptyString(identity[field])) return false;
    }
    return true;
  }

  function normalizeSelection(selection) {
    if (!isPlainObject(selection)) {
      return { start: 0, end: 0 };
    }
    let start = Number.isFinite(selection.start) ? Math.max(0, Math.trunc(selection.start)) : 0;
    let end = Number.isFinite(selection.end) ? Math.max(0, Math.trunc(selection.end)) : start;
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    return { start, end };
  }

  /**
   * Build a stable storage key for an identity.
   * Each component is encodeURIComponent-encoded and joined with ".".
   */
  function makeKey(identity) {
    const normalized = normalizeIdentity(identity);
    const encoded = IDENTITY_FIELDS.map((field) => encodeURIComponent(normalized[field]));
    return KEY_PREFIX + encoded.join('.');
  }

  /**
   * Create a brand new draft record.
   */
  function createRecord(identity, options) {
    const opts = isPlainObject(options) ? options : {};
    const normalizedIdentity = normalizeIdentity(identity);
    const content = opts.content === undefined ? '' : opts.content;
    if (typeof content !== 'string') {
      throw makeError('Record content must be a string', 'INVALID_CONTENT');
    }
    const now = isFiniteNumber(opts.now) ? opts.now : Date.now();
    const writerId = typeof opts.writerId === 'string' ? opts.writerId : '';

    return {
      schemaVersion: SCHEMA_VERSION,
      identity: normalizedIdentity,
      state: STATES.DRAFT,
      content,
      selection: normalizeSelection(opts.selection),
      revision: 1,
      epoch: 1,
      writerId,
      createdAt: now,
      updatedAt: now,
      lastApplied: null
    };
  }

  function validateLastApplied(lastApplied, errors) {
    if (lastApplied === null || lastApplied === undefined) return;
    if (!isPlainObject(lastApplied)) {
      errors.push('lastApplied must be an object or null');
      return;
    }
    if (typeof lastApplied.outputHash !== 'string' || lastApplied.outputHash.length === 0) {
      errors.push('lastApplied.outputHash must be a non-empty string');
    }
    if (!isFiniteNumber(lastApplied.outputLength) || lastApplied.outputLength < 0) {
      errors.push('lastApplied.outputLength must be a non-negative number');
    }
    if (lastApplied.editorRevision !== undefined && !isFiniteNumber(lastApplied.editorRevision)) {
      errors.push('lastApplied.editorRevision must be a number when present');
    }
  }

  /**
   * Detailed validation used internally and exposed for callers that want reasons.
   * @returns {{ok: boolean, errors: string[]}}
   */
  function validateRecordDetailed(record) {
    const errors = [];

    if (!isPlainObject(record)) {
      return { ok: false, errors: ['Record must be an object'] };
    }

    if (record.schemaVersion !== SCHEMA_VERSION) {
      errors.push(
        `Unsupported schemaVersion: ${String(record.schemaVersion)} (expected ${SCHEMA_VERSION})`
      );
    }

    if (!hasValidIdentity(record.identity)) {
      errors.push('Record identity is missing or invalid');
    } else {
      for (const field of IDENTITY_FIELDS) {
        if (record.identity[field] !== record.identity[field].trim()) {
          errors.push(`Identity field "${field}" must not have surrounding whitespace`);
        }
      }
    }

    if (!VALID_STATES.has(record.state)) {
      errors.push(`Invalid state: ${String(record.state)}`);
    }

    if (typeof record.content !== 'string') {
      errors.push('content must be a string');
    }

    if (!isPlainObject(record.selection)) {
      errors.push('selection must be an object');
    } else {
      if (!isNonNegativeInteger(record.selection.start)) {
        errors.push('selection.start must be a non-negative integer');
      }
      if (!isNonNegativeInteger(record.selection.end)) {
        errors.push('selection.end must be a non-negative integer');
      }
      if (
        isNonNegativeInteger(record.selection.start) &&
        isNonNegativeInteger(record.selection.end) &&
        record.selection.end < record.selection.start
      ) {
        errors.push('selection.end must be >= selection.start');
      }
    }

    if (!isPositiveInteger(record.revision)) {
      errors.push('revision must be a positive integer');
    }

    if (!isPositiveInteger(record.epoch)) {
      errors.push('epoch must be a positive integer');
    }

    if (typeof record.writerId !== 'string') {
      errors.push('writerId must be a string');
    }

    if (!isFiniteNumber(record.createdAt)) {
      errors.push('createdAt must be a finite number');
    }

    if (!isFiniteNumber(record.updatedAt)) {
      errors.push('updatedAt must be a finite number');
    }

    validateLastApplied(record.lastApplied, errors);

    if (TOMBSTONE_STATES.has(record.state)) {
      if (record.content !== '') {
        errors.push('Tombstone records must have empty content');
      }
      if (
        isPlainObject(record.selection) &&
        (record.selection.start !== 0 || record.selection.end !== 0)
      ) {
        errors.push('Tombstone records must have a zero selection');
      }
      if (record.lastApplied !== null && record.lastApplied !== undefined) {
        errors.push('Tombstone records must have lastApplied null');
      }
    }

    return { ok: errors.length === 0, errors };
  }

  /**
   * Validate a record. Returns boolean; use validateRecordDetailed for reasons.
   */
  function validateRecord(record) {
    return validateRecordDetailed(record).ok;
  }

  function isValidRecord(record) {
    return validateRecord(record);
  }

  function isTombstone(record) {
    return isPlainObject(record) && TOMBSTONE_STATES.has(record.state);
  }

  function isActive(record) {
    return isPlainObject(record) && ACTIVE_STATES.has(record.state);
  }

  function assertValidRecord(record) {
    const result = validateRecordDetailed(record);
    if (!result.ok) {
      throw makeError(`Invalid draft record: ${result.errors.join('; ')}`, 'INVALID_RECORD');
    }
  }

  function assertNotTombstone(record) {
    if (isTombstone(record)) {
      throw makeError(
        `Cannot mutate tombstone record in state "${record.state}"`,
        'TOMBSTONE'
      );
    }
  }

  function cloneLastApplied(lastApplied) {
    return lastApplied && isPlainObject(lastApplied) ? { ...lastApplied } : null;
  }

  function resolveNow(value, fallback) {
    return isFiniteNumber(value) ? value : fallback;
  }

  /**
   * Record an edit from the modal. Applied -> draft; retains lastApplied so a
   * newer edit after Apply can be detected on restore.
   */
  function markEdited(record, options) {
    assertValidRecord(record);
    assertNotTombstone(record);
    const opts = isPlainObject(options) ? options : {};
    if (typeof opts.content !== 'string') {
      throw makeError('markEdited requires string content', 'INVALID_CONTENT');
    }
    const now = resolveNow(opts.now, Date.now());
    return {
      schemaVersion: SCHEMA_VERSION,
      identity: { ...record.identity },
      state: STATES.DRAFT,
      content: opts.content,
      selection: opts.selection !== undefined
        ? normalizeSelection(opts.selection)
        : { ...record.selection },
      revision: record.revision + 1,
      epoch: record.epoch,
      writerId: typeof opts.writerId === 'string' ? opts.writerId : record.writerId,
      createdAt: record.createdAt,
      updatedAt: now,
      lastApplied: cloneLastApplied(record.lastApplied)
    };
  }

  /**
   * Record that the modal output was applied to the field. Revision unchanged;
   * stores a fingerprint of the applied output in lastApplied.
   */
  function markApplied(record, options) {
    assertValidRecord(record);
    assertNotTombstone(record);
    const opts = isPlainObject(options) ? options : {};
    if (typeof opts.outputHash !== 'string' || opts.outputHash.length === 0) {
      throw makeError('markApplied requires outputHash', 'INVALID_OUTPUT');
    }
    if (!isFiniteNumber(opts.outputLength) || opts.outputLength < 0) {
      throw makeError('markApplied requires non-negative outputLength', 'INVALID_OUTPUT');
    }
    const now = resolveNow(opts.now, Date.now());
    const lastApplied = {
      outputHash: opts.outputHash,
      outputLength: opts.outputLength,
      editorRevision: isFiniteNumber(opts.editorRevision) ? opts.editorRevision : record.revision,
      appliedAt: now
    };
    return {
      schemaVersion: SCHEMA_VERSION,
      identity: { ...record.identity },
      state: STATES.APPLIED,
      content: record.content,
      selection: { ...record.selection },
      revision: record.revision,
      epoch: record.epoch,
      writerId: record.writerId,
      createdAt: record.createdAt,
      updatedAt: now,
      lastApplied
    };
  }

  function markTombstone(record, state, options) {
    assertValidRecord(record);
    assertNotTombstone(record);
    const opts = isPlainObject(options) ? options : {};
    const now = resolveNow(opts.now, Date.now());
    return {
      schemaVersion: SCHEMA_VERSION,
      identity: { ...record.identity },
      state,
      content: '',
      selection: { start: 0, end: 0 },
      revision: record.revision,
      epoch: record.epoch + 1,
      writerId: record.writerId,
      createdAt: record.createdAt,
      updatedAt: now,
      lastApplied: null
    };
  }

  function markPosted(record, options) {
    return markTombstone(record, STATES.POSTED, options);
  }

  function markDiscarded(record, options) {
    return markTombstone(record, STATES.DISCARDED, options);
  }

  function hasText(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function restoreActionFor(record, baseAction) {
    if (record.state === STATES.APPLIED) return 'restore-applied';
    return baseAction || 'restore-draft';
  }

  /**
   * Decide how to initialize the modal from the stored record and current field.
   *
   * Precedence:
   *  1. No valid record (null/corrupt/future schema) -> use-field.
   *  2. Tombstone: empty field -> start-empty; nonempty field -> use-field
   *     (a new note after tombstone, reason: 'new-note-after-tombstone').
   *  3. Active record with empty/whitespace-only content -> use-field.
   *  4. Active record + empty field -> restore-applied / restore-draft.
   *  5. Field equals raw Markdown content -> restore draft/applied.
   *  6. Applied record + field equals applied output -> restore-applied.
   *  7. Draft record that was edited after Apply (lastApplied retained) + field
   *     equals applied output -> restore-newer (reason: 'not-reapplied').
   *     We only store the applied output fingerprint (outputHash), not the
   *     applied Markdown, so state === 'draft' + lastApplied proves an edit
   *     happened after Apply; the field still matching applied means the newer
   *     draft has not been reapplied.
   *  8. Otherwise -> conflict.
   */
  function decideRestore(params) {
    const input = isPlainObject(params) ? params : {};
    const record = input.record;
    const fieldValue = typeof input.fieldValue === 'string' ? input.fieldValue : '';
    const fieldHasContent = hasText(fieldValue);
    const fieldMatchesRaw = input.fieldMatchesRaw === true;
    const fieldMatchesApplied = input.fieldMatchesApplied === true;

    // 1. No valid record.
    if (!validateRecord(record)) {
      return { action: 'use-field', content: fieldValue };
    }

    // 2. Tombstones.
    if (TOMBSTONE_STATES.has(record.state)) {
      if (!fieldHasContent) {
        return { action: 'start-empty' };
      }
      return {
        action: 'use-field',
        content: fieldValue,
        reason: 'new-note-after-tombstone'
      };
    }

    // 3. Active record with empty/whitespace-only content treated as absent.
    if (!hasText(record.content)) {
      return { action: 'use-field', content: fieldValue };
    }

    // 4. Active record and empty field -> restore.
    if (!fieldHasContent) {
      if (record.state === STATES.APPLIED) {
        return { action: 'restore-applied', content: record.content };
      }
      return { action: 'restore-draft', content: record.content };
    }

    // 5. Field equals Markdown content.
    if (fieldMatchesRaw) {
      return {
        action: restoreActionFor(record, 'restore-draft'),
        content: record.content
      };
    }

    // 6. Applied record and field equals applied output.
    if (record.state === STATES.APPLIED && fieldMatchesApplied) {
      return { action: 'restore-applied', content: record.content };
    }

    // 7. Newer draft after Apply, not yet reapplied.
    if (
      record.state === STATES.DRAFT &&
      record.lastApplied &&
      fieldMatchesApplied
    ) {
      return {
        action: 'restore-newer',
        content: record.content,
        reason: 'not-reapplied'
      };
    }

    // 8. Conflict.
    return {
      action: 'conflict',
      saved: {
        content: record.content,
        updatedAt: record.updatedAt
      },
      field: fieldValue
    };
  }

  const api = {
    SCHEMA_VERSION,
    KEY_PREFIX,
    STATES,
    VALID_STATES,
    IDENTITY_FIELDS,
    makeKey,
    normalizeIdentity,
    createRecord,
    validateRecord,
    validateRecordDetailed,
    isValidRecord,
    isTombstone,
    isActive,
    markEdited,
    markApplied,
    markPosted,
    markDiscarded,
    decideRestore
  };

  root.MdSnDraftProtocol = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
