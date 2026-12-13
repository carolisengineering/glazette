# Sheet Component Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the thirteen bottom sheets one shared component for their outer markup (backdrop, panel, dialog role, heading, modal behavior) and one shared Cancel/Save pair, with nothing looking or behaving differently.

**Architecture:** A new `src/components/Sheet.tsx` owns the backdrop, the panel, the dialog role and label, the heading and the `useModal` call. A new `src/components/SheetActions.tsx` is the Cancel/Save pair. A new `src/components/buttons.ts` holds the two 56px button styles. Each sheet swaps its outer two `div`s and its `h2` for `<Sheet>`; its body stays as it is.

**Tech Stack:** TypeScript, React 19, Tailwind 4, Vitest with Testing Library (jsdom), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-sheet-component-design.md`

## Global Constraints

- Branch `sheet-component`, worktree `.claude/worktrees/sheet-component`. Run `pnpm test`, `pnpm lint` and `pnpm typecheck` from inside the worktree.
- This is a refactor. No visual change and no behavior change.
- No assertion in an existing test changes. If an existing test fails after a conversion, the conversion is wrong.
- `src/components/useModal.ts` and `src/components/useModal.test.tsx` do not change.
- Out of scope, do not touch: `src/components/ConfirmDialog.tsx`, `src/glazes/CropSwatch.tsx`, `src/capture/NewPieceSheet.tsx`, `src/capture/PickPieceSheet.tsx`, `src/capture/StageStrip.tsx`.
- No focus trap, no scroll lock, no inert background in this PR.
- No new dependencies.
- One sheet per commit. Commit messages follow the repo's style, for example `refactor(ui): the plan sheet uses Sheet`.
- Tailwind class names are written out whole (a lookup table, never string-built), so Tailwind sees them.
- American spelling in code comments, test names and commit messages.
- New tests assert behavior (role, name, focus, calls), not class names.
- Each sheet keeps: where focus starts, whether the backdrop closes it, Escape closing only the topmost sheet, and focus returning to the opener.

## Review Focus

Things no single task's unit test proves, most likely to bite first. Each is pinned by the step named.

1. **A sheet opened over another sheet shows above it.** Stacking can't be seen in jsdom. Pinned by the markup check (levels 40 and 50 must match the baseline) in every conversion task, and by the end-to-end run in Task 7.
2. **A sheet whose close handler changes between renders** (`GlazeSheet`, `ComboSheet`, `AccountSheet` and `BackupSheet` pass a closure that reads state). Escape must call the latest one. Pinned by the test 'Escape calls the latest onClose' in Task 1.
3. **Escape with a confirm box, photo grid or cropper open over a sheet** closes only the one on top. The guarded closures those sheets pass to `useModal` today must be passed to `Sheet` as `onClose` unchanged, and their Cancel buttons keep calling the plain `onClose` prop. Pinned by existing screen tests and by the per-sheet notes in Tasks 3, 4 and 6.
4. **The toast and nested sheets stay outside the panel** (in `after`), so they are not clipped or scrolled with it; `StepSheet`'s hidden file input stays inside. Pinned by the test 'after renders outside the dialog' in Task 1 and the per-sheet notes.
5. **A custom header keeps the label and the focus.** Pinned by the test 'a custom header still labels the dialog and takes focus' in Task 1 and by the markup check, which records the title's classes, `tabindex` and parent.

---

### Before Task 1: Workspace and Markup Check (controller)

- [ ] **Step 1: Create the worktree and branch**, then commit the spec and this plan as `docs: sheet component design and plan`.

- [ ] **Step 2: Create the throwaway markup check.** It lives in `.superpowers/sheet-audit/` inside the worktree, which git and Biome both ignore, so it can't be committed. It records, for every dialog the test suite opens, the sorted classes of the backdrop, the panel and the title, their `tabindex`, whether the backdrop has its hidden close button, and the title's parent.

`.superpowers/sheet-audit/setup.ts`:

```ts
// Throwaway: records the markup of every dialog the test suite opens.
import { appendFileSync } from 'node:fs'
import { afterAll } from 'vitest'

const seen = new Set<string>()
const classes = (el: Element | null) =>
  el ? [...el.classList].sort().join(' ') : '(none)'
const tab = (el: Element | null) => el?.getAttribute('tabindex') ?? '-'

function record(dialog: Element) {
  const backdrop = dialog.parentElement
  const title = dialog.querySelector('h2')
  const closer = backdrop?.querySelector(':scope > button[aria-hidden="true"]')
  seen.add(
    [
      title?.textContent ?? '(no title)',
      `backdrop: ${classes(backdrop)}`,
      `backdrop button: ${closer ? classes(closer) : 'no'}`,
      `panel: ${classes(dialog)} tabindex=${tab(dialog)}`,
      `title: ${classes(title)} tabindex=${tab(title)}`,
      `title parent: ${title?.parentElement === dialog ? 'panel' : classes(title?.parentElement ?? null)}`,
    ].join(' | '),
  )
}

new MutationObserver((changes) => {
  for (const change of changes)
    for (const node of change.addedNodes) {
      if (!(node instanceof Element)) continue
      if (node.matches('[role="dialog"]')) record(node)
      for (const d of node.querySelectorAll('[role="dialog"]')) record(d)
    }
}).observe(document, { childList: true, subtree: true })

afterAll(() => {
  const out = process.env.SHEET_AUDIT_OUT
  if (out && seen.size) appendFileSync(out, `${[...seen].join('\n')}\n`)
})
```

`.superpowers/sheet-audit/vitest.config.ts`:

```ts
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const root = fileURLToPath(new URL('../..', import.meta.url))

export default defineConfig({
  root,
  plugins: [react()],
  resolve: {
    alias: {
      'virtual:pwa-register/react': `${root}src/test/pwa-register-stub.ts`,
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts', '.superpowers/sheet-audit/setup.ts'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**', 'worker/**', '.claude/**'],
  },
})
```

`.superpowers/sheet-audit/run.sh` (argument: the output file):

```bash
#!/bin/bash
# Usage, from the worktree root: bash .superpowers/sheet-audit/run.sh <output file>
set -e
raw="$(mktemp)"
SHEET_AUDIT_OUT="$raw" pnpm vitest run --config .superpowers/sheet-audit/vitest.config.ts >/dev/null
# The new Sheet tests open dialogs of their own; their titles all start with "Test sheet".
sort -u "$raw" | grep -v '^Test sheet' > "$1"
rm "$raw"
```

- [ ] **Step 3: Record the baseline.**

Run: `bash .superpowers/sheet-audit/run.sh .superpowers/sheet-audit/baseline.txt && wc -l .superpowers/sheet-audit/baseline.txt`
Expected: 32 lines (verified on main at `60e4a10`). All thirteen sheets appear: Account, Backup, Add combos, Add glaze, Edit glaze, Edit combo, Edit piece, Glaze plan, the step sheets, Combos, Past pieces, the past-piece cards (Soup bowl, Bud vase), the photo grids (Pieces in …) and the tile pickers (Which glaze …, Which bucket …).

**The markup check**, used by every conversion task:

Run: `bash .superpowers/sheet-audit/run.sh .superpowers/sheet-audit/now.txt && diff .superpowers/sheet-audit/baseline.txt .superpowers/sheet-audit/now.txt && echo SAME`
Expected: `SAME` and no diff lines. Any diff line is a markup change and must be fixed, not explained.

---

### Task 1: Button Styles and the Sheet Component

**Files:**
- Create: `src/components/buttons.ts`
- Create: `src/components/Sheet.tsx`
- Test: `src/components/Sheet.test.tsx`

**Interfaces:**
- Consumes: `useModal(initialFocus: RefObject<HTMLElement | null>, onClose: () => void)` from `src/components/useModal.ts`, unchanged.
- Produces:

```ts
// src/components/buttons.ts
/** The 56px primary button: accent fill, white text. */
export const primaryButton =
  'h-14 rounded-[28px] bg-accent text-[16px] font-semibold text-white disabled:opacity-50'
/** The 56px secondary button: outlined. */
export const secondaryButton =
  'h-14 rounded-[28px] border border-border bg-surface text-[16px] font-semibold disabled:opacity-50'
```

```ts
// src/components/Sheet.tsx
export interface SheetTitleProps {
  id: string
  /** Present only when the title takes focus on open. */
  ref?: Ref<HTMLHeadingElement>
  /** Present only when the title takes focus on open. */
  tabIndex?: -1
  children: ReactNode
  /** Size and spacing classes. Default 'text-[24px] leading-tight'. */
  className?: string
}
export function SheetTitle(props: SheetTitleProps): JSX.Element

export interface SheetProps {
  title: string
  /** Escape, and a backdrop tap when dismissOnBackdrop is set. */
  onClose: () => void
  children: ReactNode
  /** A control inside the sheet, or 'panel' for the sheet itself. Default: the title. */
  initialFocus?: RefObject<HTMLElement | null> | 'panel'
  /** 'base' sits at z-40, 'over' at z-50. Default 'base'. */
  level?: 'base' | 'over'
  /** Default 5. */
  gap?: 3 | 4 | 5 | 6
  dismissOnBackdrop?: boolean
  /** Replaces the default heading. Spread the argument onto a SheetTitle. */
  header?: (title: SheetTitleProps) => ReactNode
  /** Rendered inside the backdrop, after the panel: toasts and nested sheets. */
  after?: ReactNode
}
export function Sheet(props: SheetProps): JSX.Element
```

Markup `Sheet` must produce (class sets must equal today's; order is free):

- Backdrop `div`: `fixed inset-0 flex items-end justify-center bg-ink/40` plus `z-40` (`base`) or `z-50` (`over`).
- With `dismissOnBackdrop`, first inside the backdrop: `<button type="button" aria-hidden="true" tabIndex={-1} onClick={onClose} className="absolute inset-0 cursor-default" />`, and the panel also gets `relative`.
- Panel `div`: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` the title's id, classes `flex max-h-dvh w-full max-w-[430px] flex-col overflow-y-auto rounded-t-[28px] bg-background px-5 pt-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-ink` plus `gap-3`, `gap-4`, `gap-5` or `gap-6`. With `initialFocus="panel"` it also gets `tabIndex={-1}` (and no `outline-none`, as today).
- `SheetTitle`: an `h2` with `font-serif`, the `className` (default `text-[24px] leading-tight`), and `outline-none` only when `tabIndex` is `-1`.
- The title gets `ref` and `tabIndex={-1}` only when `initialFocus` is absent. With a control or `'panel'`, the `h2` has no `tabindex` attribute.
- Order inside the panel: the header (default `<SheetTitle>` with `title` as children, or `header({...})`), then `children`. `after` comes after the panel, inside the backdrop.
- `Sheet` calls `useModal` once, with the title's ref, the panel's ref or the given ref, and passes `onClose` straight through.

- [ ] **Step 1: Write the failing tests** in `src/components/Sheet.test.tsx`. Every title starts with "Test sheet" (the markup check filters those out).

```tsx
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { Sheet, SheetTitle } from './Sheet'

test('it is a dialog labelled by its title', () => {
  render(<Sheet title="Test sheet" onClose={() => {}}>body</Sheet>)
  const dialog = screen.getByRole('dialog', { name: 'Test sheet' })
  expect(within(dialog).getByRole('heading', { level: 2, name: 'Test sheet' })).toBeInTheDocument()
  expect(within(dialog).getByText('body')).toBeInTheDocument()
})

test('focus starts on the title by default', () => {
  render(<Sheet title="Test sheet" onClose={() => {}}>body</Sheet>)
  expect(screen.getByRole('heading', { name: 'Test sheet' })).toHaveFocus()
})

test("with 'panel', focus starts on the sheet itself and the title is not focusable", () => {
  render(<Sheet title="Test sheet" onClose={() => {}} initialFocus="panel">body</Sheet>)
  expect(screen.getByRole('dialog')).toHaveFocus()
  expect(screen.getByRole('heading', { name: 'Test sheet' })).not.toHaveAttribute('tabindex')
})

function WithField() {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <Sheet title="Test sheet" onClose={() => {}} initialFocus={ref}>
      <input ref={ref} aria-label="Name" />
    </Sheet>
  )
}

test('with a control, focus starts there and the title is not focusable', () => {
  render(<WithField />)
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
  expect(screen.getByRole('heading', { name: 'Test sheet' })).not.toHaveAttribute('tabindex')
})

test('Escape calls onClose', async () => {
  const onClose = vi.fn()
  render(<Sheet title="Test sheet" onClose={onClose}>body</Sheet>)
  await userEvent.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('Escape calls the latest onClose', async () => {
  const first = vi.fn()
  const second = vi.fn()
  const { rerender } = render(<Sheet title="Test sheet" onClose={first}>body</Sheet>)
  rerender(<Sheet title="Test sheet" onClose={second}>body</Sheet>)
  await userEvent.keyboard('{Escape}')
  expect(second).toHaveBeenCalledTimes(1)
  expect(first).not.toHaveBeenCalled()
})

test('with two sheets open, Escape closes only the top one', async () => {
  const outer = vi.fn()
  const inner = vi.fn()
  const { rerender } = render(<Sheet title="Test sheet outer" onClose={outer}>body</Sheet>)
  rerender(
    <Sheet
      title="Test sheet outer"
      onClose={outer}
      after={<Sheet title="Test sheet inner" level="over" onClose={inner}>inner</Sheet>}
    >
      body
    </Sheet>,
  )
  await userEvent.keyboard('{Escape}')
  expect(inner).toHaveBeenCalledTimes(1)
  expect(outer).not.toHaveBeenCalled()
})

test('focus returns to the opener on close', () => {
  const { rerender } = render(<button type="button">Open</button>)
  const opener = screen.getByRole('button', { name: 'Open' })
  opener.focus()
  rerender(
    <>
      <button type="button">Open</button>
      <Sheet title="Test sheet" onClose={() => {}}>body</Sheet>
    </>,
  )
  expect(opener).not.toHaveFocus()
  rerender(<button type="button">Open</button>)
  expect(opener).toHaveFocus()
})

test('with dismissOnBackdrop, a backdrop tap calls onClose', async () => {
  const onClose = vi.fn()
  const { container } = render(
    <Sheet title="Test sheet" onClose={onClose} dismissOnBackdrop>body</Sheet>,
  )
  const backdrop = container.querySelector('button[aria-hidden="true"]')
  expect(backdrop).not.toBeNull()
  await userEvent.click(backdrop as Element)
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('without dismissOnBackdrop, there is no backdrop button and a tap outside does nothing', async () => {
  const onClose = vi.fn()
  const { container } = render(<Sheet title="Test sheet" onClose={onClose}>body</Sheet>)
  expect(container.querySelector('button[aria-hidden="true"]')).toBeNull()
  await userEvent.click(screen.getByRole('dialog').parentElement as Element)
  expect(onClose).not.toHaveBeenCalled()
})

test('a custom header still labels the dialog and takes focus', () => {
  render(
    <Sheet
      title="Test sheet"
      onClose={() => {}}
      header={(t) => (
        <div>
          <SheetTitle {...t} />
          <p>sub-line</p>
        </div>
      )}
    >
      body
    </Sheet>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Test sheet' })
  expect(within(dialog).getByText('sub-line')).toBeInTheDocument()
  expect(screen.getAllByRole('heading', { name: 'Test sheet' })).toHaveLength(1)
  expect(screen.getByRole('heading', { name: 'Test sheet' })).toHaveFocus()
})

test('after renders outside the dialog', () => {
  render(<Sheet title="Test sheet" onClose={() => {}} after={<p>toast</p>}>body</Sheet>)
  expect(screen.getByText('toast')).toBeInTheDocument()
  expect(within(screen.getByRole('dialog')).queryByText('toast')).toBeNull()
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run src/components/Sheet.test.tsx`
Expected: FAIL, cannot resolve `./Sheet`.

- [ ] **Step 3: Create `src/components/buttons.ts`** with the two constants above, exactly.

- [ ] **Step 4: Implement `Sheet` and `SheetTitle` in `src/components/Sheet.tsx`** to the interface and markup above. The level and gap classes come from two lookup objects with the class names written out whole.

- [ ] **Step 5: Run the tests and see them pass**

Run: `pnpm vitest run src/components/Sheet.test.tsx && pnpm lint && pnpm typecheck`
Expected: 12 tests pass; lint and typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add src/components/buttons.ts src/components/Sheet.tsx src/components/Sheet.test.tsx
git commit -m "feat(ui): a Sheet component for bottom sheets and two shared button styles"
```

---

### Task 2: SheetActions, and the Plan Sheet as the First Conversion

**Files:**
- Create: `src/components/SheetActions.tsx`
- Test: `src/components/SheetActions.test.tsx`
- Modify: `src/piece/PlanSheet.tsx`

**Interfaces:**
- Consumes: `Sheet` from Task 1; `primaryButton`, `secondaryButton` from `src/components/buttons.ts`.
- Produces:

```ts
// src/components/SheetActions.tsx
interface Props {
  onCancel: () => void
  onSave: () => void
  /** Disables both buttons. */
  busy?: boolean
  /** Also disables Save. */
  saveDisabled?: boolean
  /** Default "Cancel". */
  cancelLabel?: string
  /** Default "Save". */
  saveLabel?: string
}
export function SheetActions(props: Props): JSX.Element
```

Markup: `<div className="flex gap-3">` holding two `type="button"` buttons. Cancel: `${secondaryButton} flex-1`, `disabled={busy}`. Save: `${primaryButton} flex-1`, `disabled={busy || saveDisabled}`. These class sets equal today's pair in `PlanSheet.tsx`.

- [ ] **Step 1: Write the failing tests** in `src/components/SheetActions.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SheetActions } from './SheetActions'

test('Cancel and Save call their handlers', async () => {
  const onCancel = vi.fn()
  const onSave = vi.fn()
  render(<SheetActions onCancel={onCancel} onSave={onSave} />)
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(onCancel).toHaveBeenCalledTimes(1)
  expect(onSave).toHaveBeenCalledTimes(1)
})

test('busy disables both buttons', () => {
  render(<SheetActions onCancel={() => {}} onSave={() => {}} busy />)
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('saveDisabled disables only Save', () => {
  render(<SheetActions onCancel={() => {}} onSave={() => {}} saveDisabled />)
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('the labels can be changed', () => {
  render(
    <SheetActions onCancel={() => {}} onSave={() => {}} cancelLabel="Back" saveLabel="Done" />,
  )
  expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run src/components/SheetActions.test.tsx`
Expected: FAIL, cannot resolve `./SheetActions`.

- [ ] **Step 3: Implement `SheetActions`** to the interface and markup above.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run src/components/SheetActions.test.tsx && pnpm lint && pnpm typecheck`
Expected: 4 tests pass; lint and typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/components/SheetActions.tsx src/components/SheetActions.test.tsx
git commit -m "feat(ui): a shared Cancel/Save pair for sheets"
```

- [ ] **Step 6: Convert `src/piece/PlanSheet.tsx`.** Replace the backdrop `div`, the panel `div` and the `h2` with:

```tsx
<Sheet title="Glaze plan" onClose={onClose} initialFocus="panel" after={toast}>
  <GlazeRows value={rows} onChange={setRows} pieceId={piece.id} />
  <SheetActions onCancel={onClose} onSave={save} busy={saving} />
</Sheet>
```

Remove `titleId`, `dialogRef`, the `useModal` call and the imports that are no longer used.

- [ ] **Step 7: Run the full checks and the markup check**

Run: `pnpm test && pnpm lint && pnpm typecheck`
Expected: all pass, no existing assertion changed.
Then run the markup check (see "Before Task 1"). Expected: `SAME`.

- [ ] **Step 8: Commit**

```bash
git add src/piece/PlanSheet.tsx
git commit -m "refactor(ui): the plan sheet uses Sheet"
```

---

### Task 3: The Other Three Cancel/Save Sheets

**Files:**
- Modify: `src/piece/EditSheet.tsx`
- Modify: `src/piece/StepSheet.tsx`
- Modify: `src/glazes/GlazeSheet.tsx`

**Interfaces:**
- Consumes: `Sheet` (Task 1), `SheetActions` (Task 2).

For each file: replace the backdrop `div`, the panel `div` and the `h2` with `<Sheet>`; replace the Cancel/Save `div` with `<SheetActions>`; remove `titleId`, the `useModal` call and unused imports. Everything else in the body stays where it is, in the same order. One commit per file. After each file: `pnpm test && pnpm lint && pnpm typecheck` all pass, and the markup check prints `SAME`.

- [ ] **Step 1: `EditSheet.tsx`**

`<Sheet title="Edit piece" onClose={onClose} initialFocus={nameRef} after={toast}>`
`<SheetActions onCancel={onClose} onSave={save} busy={saving} />`

Commit: `refactor(ui): the edit piece sheet uses Sheet`

- [ ] **Step 2: `StepSheet.tsx`**

``<Sheet title={`${STAGE_LABEL[entry.stage]} step`} onClose={onClose} initialFocus={photoRef} after={toast}>``
`<SheetActions onCancel={onClose} onSave={save} busy={saving} saveDisabled={picker.processing} />`

Today Cancel is disabled while saving and Save while saving or while a photo is processing; the props above keep that. `{picker.input}` stays the last child inside the sheet, after the actions.

Commit: `refactor(ui): the step sheet uses Sheet`

- [ ] **Step 3: `GlazeSheet.tsx`**

`Sheet` gets `title={glaze ? 'Edit glaze' : 'Add glaze'}`, `initialFocus={nameRef}`, and as `onClose` the same guarded closure `useModal` gets today:

```tsx
onClose={() => {
  if (!confirming && !cropping && !choosingPiece) onClose()
}}
```

Keep the comment that explains the guard. `after` holds, in today's order, the confirm dialog, the piece photo grid, the cropper and the toast (the four things now rendered after the panel). The actions:

`<SheetActions onCancel={onClose} onSave={save} busy={busy} saveDisabled={!canSave} />`

Cancel keeps calling the plain `onClose` prop, not the guarded closure. The Delete button under the actions stays where it is.

Commit: `refactor(ui): the glaze sheet uses Sheet`

---

### Task 4: The Three Plain Title-Focused Sheets

**Files:**
- Modify: `src/glazes/ComboSheet.tsx`
- Modify: `src/capture/ComboBrowseSheet.tsx`
- Modify: `src/capture/PastPiecesSheet.tsx`

**Interfaces:**
- Consumes: `Sheet` (Task 1).

Same recipe as Task 3 without `SheetActions`: these sheets' own buttons (Close and others) stay as they are, class strings included. Remove `titleId`, `titleRef`, the `useModal` call and unused imports. No `initialFocus` (the title takes focus). One commit per file; after each, `pnpm test && pnpm lint && pnpm typecheck` pass and the markup check prints `SAME`.

- [ ] **Step 1: `ComboSheet.tsx`**

`title="Edit combo"`, and as `onClose` the guarded closure `useModal` gets today (`() => { if (!busy) onClose() }`), with its comment. `after` holds everything now rendered after the panel, in today's order, ending with the toast.

Commit: `refactor(ui): the combo sheet uses Sheet`

- [ ] **Step 2: `ComboBrowseSheet.tsx`**

`<Sheet title="Combos" onClose={onClose}>`

Commit: `refactor(ui): the combo browse sheet uses Sheet`

- [ ] **Step 3: `PastPiecesSheet.tsx`**

`<Sheet title="Past pieces" onClose={onClose} gap={4}>`. The `PastPieceCard` rendered beside the backdrop in the fragment stays where it is.

Commit: `refactor(ui): the past pieces sheet uses Sheet`

---

### Task 5: The Four Sheets with Their Own Header

**Files:**
- Modify: `src/glazes/PiecePhotoGrid.tsx`
- Modify: `src/glazes/GlazeTilePicker.tsx`
- Modify: `src/capture/PastPieceCard.tsx`
- Modify: `src/glazes/AddCombos.tsx` (the `ChooseSheet` function only)

**Interfaces:**
- Consumes: `Sheet`, `SheetTitle`, `SheetTitleProps` (Task 1).

Same recipe; each of these passes `header`. The header's wrapper elements and sub-lines keep today's markup and classes exactly. One commit per file; after each, `pnpm test && pnpm lint && pnpm typecheck` pass and the markup check prints `SAME` (it compares the title's classes, `tabindex` and parent).

- [ ] **Step 1: `PiecePhotoGrid.tsx`**

```tsx
<Sheet
  title={title}
  onClose={onCancel}
  level="over"
  gap={4}
  initialFocus={cancelRef}
  header={(t) => (
    <div className="flex flex-col gap-1">
      <SheetTitle {...t} />
      {sub ? <p className="text-[14px] text-muted">{sub}</p> : null}
    </div>
  )}
>
```

Commit: `refactor(ui): the piece photo grid uses Sheet`

- [ ] **Step 2: `GlazeTilePicker.tsx`**

`title={title}`, `onClose={onCancel}`, `level="over"`, `gap={4}`, no `initialFocus`. The header is the same wrapper as Step 1 with this file's own sub-line (its condition and its `text-[15px] text-muted` paragraph, unchanged). Keep the comment about why the title takes focus.

Commit: `refactor(ui): the glaze tile picker uses Sheet`

- [ ] **Step 3: `PastPieceCard.tsx`**

```tsx
<Sheet
  title={piece.name}
  onClose={onBack}
  level="over"
  gap={4}
  header={(t) => (
    <>
      <PhotoImg
        photoId={piece.photoId}
        alt=""
        className="aspect-[4/3] w-full flex-none overflow-hidden rounded-[18px] bg-border object-cover"
      />
      <div className="flex flex-col gap-0.5">
        <SheetTitle {...t} className="text-[28px] leading-[1.05]" />
        {fired ? <p className="text-[14px] text-muted">{fired}</p> : null}
      </div>
    </>
  )}
>
```

Commit: `refactor(ui): the past piece card uses Sheet`

- [ ] **Step 4: `ChooseSheet` in `AddCombos.tsx`**

```tsx
<Sheet
  title="Add combos"
  onClose={onCancel}
  gap={3}
  header={(t) => <SheetTitle {...t} className="pb-1 text-[24px] leading-tight" />}
>
```

Only `ChooseSheet` changes; the `AddCombos` function is untouched.

Commit: `refactor(ui): the add combos sheet uses Sheet`

---

### Task 6: Account and Backup

**Files:**
- Modify: `src/account/AccountSheet.tsx`
- Modify: `src/backup/BackupSheet.tsx`

**Interfaces:**
- Consumes: `Sheet` (Task 1); `primaryButton`, `secondaryButton` (Task 1).

Same recipe, with `dismissOnBackdrop` and `gap={6}`. Each file's hand-written backdrop `button` goes (`Sheet` renders it). Each file's local `secondary` and `primary` constants are identical to the shared ones: delete them and import `secondaryButton` and `primaryButton` instead. One commit per file; after each, `pnpm test && pnpm lint && pnpm typecheck` pass and the markup check prints `SAME`.

- [ ] **Step 1: `AccountSheet.tsx`**

`title={showDeleted ? 'Recently deleted' : 'Account'}`, and as `onClose` the guarded closure `useModal` gets today (`() => { if (!warning) onClose() }`), with its comment. The Close button keeps calling the plain `onClose` prop. The confirm dialog stays inside the sheet's children, where it is today.

Note for the reviewer: today the backdrop button calls the plain `onClose` and only Escape is guarded. After this step both go through the guard. That is not a behavior change: the guard only applies while the sign-out confirm box is open, and that box's own backdrop covers the whole screen, so the sheet's backdrop can't be tapped then.

The local `field` constant (the 56px text input) is not a button style and stays.

Commit: `refactor(ui): the account sheet uses Sheet`

- [ ] **Step 2: `BackupSheet.tsx`**

`title="Backup"`, `onClose={close}` (the existing guarded `close`, used today by both Escape and the backdrop), `after={toast}`. The inline primary button class string on "Save a backup" equals `primaryButton`; use the constant.

Commit: `refactor(ui): the backup sheet uses Sheet`

---

### Task 7: Final Checks

**Files:** none modified, unless a check fails.

- [ ] **Step 1: No sheet scaffold is left outside `Sheet`**

Run: `grep -rln 'role="dialog"' src --include='*.tsx'`
Expected, exactly: `src/components/Sheet.tsx`, `src/components/ConfirmDialog.tsx`, `src/glazes/CropSwatch.tsx`.

Run: `grep -rln 'useModal(' src --include='*.tsx' | grep -v test`
Expected, exactly: the same three files.

Run: `grep -rn 'rounded-t-\[28px\]' src --include='*.tsx' | grep -v test`
Expected: `Sheet.tsx` plus only the out-of-scope full-screen steps (`NewPieceSheet.tsx`, `PickPieceSheet.tsx`, `StageStrip.tsx`), if they use it.

- [ ] **Step 2: No existing test file changed**

Run: `git diff main --stat -- '*.test.ts' '*.test.tsx'`
Expected: only the two new files, `Sheet.test.tsx` and `SheetActions.test.tsx`.

- [ ] **Step 3: Full checks**

Run: `pnpm test && pnpm lint && pnpm typecheck && pnpm build`
Expected: all pass. The test count is the baseline plus 16.

- [ ] **Step 4: The markup check one last time**

Expected: `SAME`.

- [ ] **Step 5: End-to-end, both browsers**

Run: `pnpm exec playwright test`
Expected: all specs pass in chromium and webkit.

- [ ] **Step 6: Remove the throwaway check**

Run: `rm -rf .superpowers/sheet-audit && git status --short`
Expected: a clean working tree.

After this task, the controller runs `/security-review` and `/code-review high` as AGENTS.md requires, and looks at each sheet at phone width in the running app before the PR goes up.
