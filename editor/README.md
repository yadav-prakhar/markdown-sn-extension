# Modal Editor (Wave 1 Package B)

No runtime dependencies in the extension. CodeMirror 6 is bundled at build time
into `editor/codemirror.bundle.js` and committed as a plain IIFE global.

## Load order

In the modal page / content context, load these classic scripts in order:

1. `editor/commands.js` → global `MdSnCommands`
2. `editor/codemirror.bundle.js` → global `MdSnCM` (optional; editor falls back to a native `<textarea>` if absent or if construction throws)
3. `editor/editor.js` → global `MdSnEditor`

## Build

```bash
npm run build:editor   # esbuild → editor/codemirror.bundle.js (prints min/gzip sizes)
npm run check:editor   # rebuilds and runs git diff --exit-code on the bundle
```

Budget: 450 KB minified / 150 KB gzip. The build writes to a temp file first and
only replaces the committed bundle after a successful build within budget.
Current bundle includes `@codemirror/search` and is ~332 KB min / ~108 KB gzip.

## `MdSnCommands` (pure, no DOM/chrome/storage)

Snapshot: `{ text, selectionStart, selectionEnd }` — UTF-16 code unit offsets
(identical to textarea and CodeMirror offsets).

- `applyMarkdownCommand(snapshot, command)` → new snapshot. `command` is a string
  name or object `{ type, ... }`.
  - Inline: `bold`, `italic`, `strikethrough`, `highlight`, `inlineCode`
    - Empty selection inserts markers + placeholder and selects the placeholder
      (`bold`, `italic`, `strikethrough`, `highlight`, `code`).
    - Toggles off if selection includes markers or is immediately inside them.
    - Multiline selections apply per line (never span newlines); blank lines stay.
  - Block/line: `heading` `{ level: 0..6 }` (`0` = Normal/strip; applying the
    same level to all nonblank selected lines toggles off), `bulletList`,
    `orderedList` (sequential `1.` renumbering; toggles off when all selected
    lines are already ordered), `quote`, `codeBlock` (fence toggle on selected
    lines; collapsed caret inserts/wraps/unwraps), `horizontalRule`, `table`,
    `indent` / `outdent` (2 spaces; collapsed indent inserts at caret, collapsed
    outdent strips line indentation).
  - Insertions: `link { text?, url? }`, `image { alt?, url? }` (unsafe/missing
    URL returns unchanged snapshot; label selection covers inserted label),
    `alert { name }` (`> [!NAME]\n> `, uppercase, caret after), `snippet
    { content }` (adds leading newline when needed, caret at end), `insertText
    { text }` (replaces selection, caret after text).
  - Unknown commands return a normalized copy unchanged.
- `isSafeUrl(url)` → boolean. Allows `http:`, `https:`, `mailto:` and
  relative/`/`/`#`/`?` URLs; rejects other schemes (`javascript:`, `data:`,
  `vbscript:`, etc.), whitespace, and control characters.
- `getLineRange(text, pos)` → `{ start, end, text }`.
- `getEnterBehavior(snapshot)` → next snapshot for list/quote continuation (and
  empty-item marker clearing), or `null` when native newline should apply
  (inside fences, plain lines, non-collapsed selections).
- `SHORTCUT_COMMANDS` — canonical key → command name map (`Mod-b`, `Mod-i`,
  `Mod-k`, `Mod-e`, `Mod-Shift-x`, `Mod-z`, `Mod-Shift-z`, `Ctrl-y`, `Mod-]`,
  `Mod-[`).
- Also exports `PLACEHOLDERS`, `MARKERS`, `TABLE_TEMPLATE`.

## `MdSnEditor`

```js
const editor = MdSnEditor.create({
  parent,              // HTMLElement mount point in the modal
  root,                // optional ShadowRoot/Document for CodeMirror styles
  value,               // optional initial value; caret starts at end
  onChange(value, meta), // meta: { source: 'input'|'command'|'setValue'|'replaceSelection'|'undo'|'redo' }
  onShortcut(command, event) // called before built-in shortcut; return true to suppress default
});
```

`mode` is `'codemirror'` or `'native'` (automatic fallback with
`console.warn('[MD-SN Editor] CodeMirror initialization failed; ...')`).

Controller methods:

- `getValue()` / `setValue(value, { silent = false })` — `setValue` places caret
  at end, records an undoable history entry, fires `onChange(..., { source:
  'setValue' })` by default; `{ silent: true }` suppresses `onChange` and the
  native synthetic input event. Initial `create` never fires `onChange`.
- `getSelection()` → `{ start, end }`; `setSelection(start, end)` clamps/normalizes.
- `replaceSelection(text)` — replaces current selection via `insertText` logic,
  caret after inserted text, emits `{ source: 'replaceSelection' }`.
- `applyCommand(command)` — runs `MdSnCommands.applyMarkdownCommand` on the
  current snapshot, updates text + selection, emits `{ source: 'command' }` only
  if the document actually changed, returns the new snapshot.
- `undo()` / `redo()` → boolean. Native history: snapshot stack, typing coalesced
  within 500 ms, broken by commands/paste/cut/drop/blur/composition, IME
  composition grouped into one entry, max 100 entries / 1,000,000 chars, redo
  invalidated by new edits, restores pre-edit selection.
- `focus()`, `destroy()`, `getElement()`, `element` (alias getter).
- `mode`.

Native fallback creates a `<textarea class="md-sn-editor-native">` and dispatches
a bubbling `input` event on programmatic edits (suppressed from its own listener)
in addition to `onChange`.

Shortcuts (native keydown + CM keymap): `Mod-b` bold, `Mod-i` italic, `Mod-k`
link (modal can intercept via `onShortcut` to open its link dialog), `Mod-e`
inline code, `Mod-Shift-x` strikethrough, `Mod-z` undo, `Mod-Shift-z` / `Ctrl-y`
redo, `Mod-]` / `Mod-[` indent/outdent. No `Mod-s` or `Mod-Enter` binding.
`Mod` = Cmd or Ctrl. For CM, the keymap installer is our own list (plus
`markdownKeymap` Enter/Backspace and filtered search keymap), not
`defaultKeymap`/`basicSetup`.

## CodeMirror adapter shape (`MdSnCM.createEditor`)

The bundle is intentionally minimal: it does not import `MdSnCommands`. It
accepts:

```js
MdSnCM.createEditor({
  parent, root, value,
  onChange(value, { source: 'input'|'programmatic', userEvent }),
  onShortcut(command, event) // return true to consume
})
```

and returns:

- `mode: 'codemirror'`
- `getValue()`, `setValue(value)` (caret end)
- `getSelection()` → `{ start, end }`, `setSelection(start, end)`
- `replaceRange(text, from, to, { selection?: { anchor, head } })` (default caret
  after insert)
- `replaceSelection(text)`
- `undo()`, `redo()` (CodeMirror history)
- `focus()`, `destroy()`, `getElement()`

`applyCommand(command)` lives on the `MdSnEditor` controller for both modes: it
reads the adapter snapshot, calls `MdSnCommands`, and writes back through
`replaceRange` + `setSelection` while suppressing the adapter's change listener
so `onChange` fires once with `{ source: 'command' }`. CodeMirror style modules
are mounted with `EditorView({ parent, root })`; when `root` is a `ShadowRoot`,
CM mounts its `StyleSheet` into `root.adoptedStyleSheets` (verified against
`@codemirror/view` 6.44.3). Custom editor layout CSS stays in modal CSS; no large
CSS copy is shipped.
