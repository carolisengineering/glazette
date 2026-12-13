# One sheet component: design

Date: 2026-12-12
Status: approved


## Why

Thirteen bottom sheets each write out the same scaffold: the dimmed backdrop, the rounded
panel, the dialog role and label, the heading, and the call to `useModal`. Stacking is a
hand-picked number per file. Any change to how a sheet looks or behaves is a thirteen-file
change.

One such change is already waiting: every sheet says `aria-modal="true"`, but keyboard focus
can leave the sheet and the page behind it can scroll, because `useModal` only moves focus in
and handles Escape. With no shared component there is no one place to fix that.

This PR is a refactor. Nothing should look or behave differently.

## Today

Files with `role="dialog"`:

| File | Level | Gap | Focus starts on | Notes |
|---|---|---|---|---|
| `src/piece/StepSheet.tsx` | 40 | 5 | the photo control | Cancel/Save pair |
| `src/piece/EditSheet.tsx` | 40 | 5 | the name field | Cancel/Save pair |
| `src/piece/PlanSheet.tsx` | 40 | 5 | the panel itself | Cancel/Save pair |
| `src/glazes/GlazeSheet.tsx` | 40 | 5 | the name field | Cancel/Save pair; Save also waits on the name |
| `src/glazes/ComboSheet.tsx` | 40 | 5 | the title | |
| `src/glazes/AddCombos.tsx` (`ChooseSheet`) | 40 | 3 | the title | extra space under the title |
| `src/glazes/GlazeTilePicker.tsx` | 50 | 4 | the title | a sub-line under the title in one mode |
| `src/glazes/PiecePhotoGrid.tsx` | 50 | 4 | the Cancel button | a sub-line under the title |
| `src/capture/ComboBrowseSheet.tsx` | 40 | 5 | the title | |
| `src/capture/PastPiecesSheet.tsx` | 40 | 4 | the title | |
| `src/capture/PastPieceCard.tsx` | 50 | 4 | the title | a photo above the title; 28px title |
| `src/account/AccountSheet.tsx` | 40 | 6 | the title | tapping the backdrop closes it |
| `src/backup/BackupSheet.tsx` | 40 | 6 | the title | tapping the backdrop closes it |
| `src/glazes/CropSwatch.tsx` | 60 | n/a | its Cancel button | a full-screen cropper with its own dark layout, not a bottom sheet |
| `src/components/ConfirmDialog.tsx` | 50 | n/a | its Cancel button | centered card, not a bottom sheet |

Across `src` there are ten backdrops at level 40, four at 50 and one at 60 (the cropper).

The repeated scaffold, from `src/piece/EditSheet.tsx:77-86`:

```
<div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40">
  <div role="dialog" aria-modal="true" aria-labelledby={titleId}
       className="flex max-h-dvh w-full max-w-[430px] flex-col gap-5 overflow-y-auto
                  rounded-t-[28px] bg-background px-5 pt-6
                  pb-[max(1.75rem,env(safe-area-inset-bottom))] text-ink">
    <h2 id={titleId} className="font-serif text-[24px] leading-tight">Edit piece</h2>
```

What differs between sheets: the level, the gap (3, 4, 5 or 6), where focus starts (the
title, with `tabIndex={-1}` and `outline-none`; the panel, in `PlanSheet`; or a control inside
the sheet), whether the backdrop closes the sheet, and what sits above or under the title in
four of them.

The Cancel/Save pair is the same markup in four sheets (its Cancel button is at
`StepSheet.tsx:231`, `EditSheet.tsx:128`, `PlanSheet.tsx:62` and `GlazeSheet.tsx:307`).

Since the save-function PR, `StepSheet`, `EditSheet`, `PlanSheet` and `AddCombos` no longer
hold their own database writes, so each is mostly layout and a call to one save function.
That makes them simpler to convert; it doesn't change this design.

`src/components/useModal.ts` holds the shared behavior: focus in on open, Escape closes the
topmost modal, focus back on close.

`src/capture/NewPieceSheet.tsx`, `PickPieceSheet.tsx` and `StageStrip.tsx` use a similar
rounded panel but are full-screen steps, not dialogs. They are out of scope, and so is
`CropSwatch`, which opens over a sheet at level 60 and stays above both sheet levels.

## Goals

1. One component owns the backdrop, the panel, the dialog role and label, the heading and the
   `useModal` call.
2. Every bottom sheet uses it.
3. Stacking is a named level, not a number chosen per file.
4. The Cancel/Save pair and the two button styles exist once.

## Non-Goals

- No visual change and no behavior change.
- Focus trapping, making the background inert, and scroll lock are not in this PR. After it,
  they are a change to one file. See Decisions.
- `ConfirmDialog` keeps its own centered layout. It may share the backdrop piece if that falls
  out naturally, but it is not rebuilt on the sheet.
- The three full-screen capture steps and their shared layout.
- A general button or form-field component library. Only what the sheets repeat.
- The toast host. Each sheet keeps rendering its own toast as it does today.

## Anti-Goals

- No sheet may lose something it does today: where focus starts, whether the backdrop closes
  it, Escape closing only the topmost sheet, focus returning to the opener.
- A sheet opened over another sheet must still appear above it.
- The component must not grow a prop for every difference. If a sheet doesn't fit, it gets a
  slot, not a flag.

## Approaches

- **A. A `Sheet` component with a title prop and a few slots (recommended).** Covers nine
  sheets with `title`, `onClose` and children. The four with unusual headers use a slot.
- **B. Compound parts: `Sheet`, `SheetTitle`, `SheetBody`, `SheetActions`.** More flexible,
  but each sheet still assembles the scaffold from parts, so a sheet can still forget the
  title or its label. More to learn for thirteen call sites that are nearly the same.
- **C. Shared class-name constants and a `useSheet()` hook.** Removes the repeated strings but
  leaves the markup, the role and the label in every file, so there is still no one place to
  add a focus trap.
- **D. A dialog library (Radix, Headless UI) or the native `<dialog>` element.** Gets focus
  trapping for free, but it is a new dependency or a behavior change across every sheet, and
  the nested-sheet and iOS file-picker cases would each need re-testing. Worth a look when
  focus trapping is taken up, not in a no-change refactor.

## Design

### `src/components/Sheet.tsx`

Props:

- `title`: the heading text. Rendered as the serif `h2`, labelled for the dialog.
- `onClose`: called on Escape, and on a backdrop tap when `dismissOnBackdrop` is set.
- `children`: the sheet's content, below the heading.
- `initialFocus?`: where focus goes on open. A ref to a control inside the sheet, or
  `'panel'` for the sheet itself (`PlanSheet` does this today). When absent, the title takes
  focus (it gets `tabIndex={-1}` and `outline-none`, as `ComboSheet` does today).
- `level?`: `'base'` (today's 40) or `'over'` (today's 50), default `'base'`. The cropper
  keeps its level 60, above both.
- `gap?`: `3`, `4`, `5` or `6`, default `5`. Mapped to fixed class names, not built by string
  concatenation, so Tailwind sees them.
- `dismissOnBackdrop?`: renders the hidden full-size backdrop button that `AccountSheet` and
  `BackupSheet` have today.
- `header?`: replaces the default heading for the four sheets that need more than a title
  (`PastPieceCard`'s photo and 28px title, the sub-lines in `GlazeTilePicker` and
  `PiecePhotoGrid`, `AddCombos`' extra space under the title). It is a function
  that receives the title's id and ref so the label and focus still work.
- `after?`: content rendered inside the backdrop but outside the panel, where sheets put
  their toast and their nested sheets today.

The component calls `useModal` itself. `useModal` does not change.

A sheet that sets `initialFocus` and one that doesn't produce the same heading markup as
today for their case. `EditSheet`'s heading has no `tabIndex`; `ComboSheet`'s has; in
`PlanSheet` the panel has it and the heading doesn't. All three must come out as they are
now.

### `src/components/SheetActions.tsx`

The Cancel/Save pair: `onCancel`, `onSave`, `busy`, and optional labels (default "Cancel"
and "Save"), plus `saveDisabled` for `GlazeSheet`, whose Save also waits on a valid name. Used by the four sheets that have the identical pair.

### Button Styles

Two constants beside `src/components/pill.ts`, which already holds "the app's secondary
button" as a class string: the 56px primary (accent, white text) and the 56px secondary
(outlined). `SheetActions` uses them. Other files that repeat the same strings may switch,
but that is not required here.

### Converting the Sheets

Each sheet's outer two `div`s and its `h2` are replaced by `<Sheet …>`. Its `useId`,
`titleRef` and `useModal` lines go. Its body is unchanged.

Convert one sheet per commit, starting with the simplest (`PlanSheet`), then the Cancel/Save
group, then the level-50 sheets, then the four with a `header`, then `AccountSheet` and
`BackupSheet`. That is about sixteen commits with the new components and their tests, inside
the size we agreed a PR should stay under.

## How "No change" is Checked

- Every existing component and route test passes without changing an assertion. These tests
  find sheets by role and name, check where focus starts and returns, and press Escape, so
  they cover the behavior.
- The existing end-to-end specs pass in both browsers.
- For each converted sheet, the rendered class list of the backdrop, the panel and the
  heading is the same as before. The builder checks this once per sheet while converting (a
  throwaway snapshot is fine); it is not kept as a test, since class-name assertions are a
  finding of the same review.
- A look at each sheet on a phone-width screen before the PR goes up.

## Tests

New tests for `Sheet` itself, by behavior:

- it is a dialog labelled by its title;
- focus starts on the title, on the panel with `'panel'`, or on the given control;
- Escape calls `onClose`, and with two sheets open only the top one closes;
- focus returns to the opener on close;
- with `dismissOnBackdrop`, a backdrop tap calls `onClose`; without it, it doesn't.

`src/components/useModal.test.tsx` stays as it is.

## Size

Medium and mechanical. Two or three new files, thirteen sheets touched, about 150 lines
removed net.

## Left to the Builder

- The names of the levels.
- Whether `header` is a render function or `Sheet` exports a small `SheetTitle` for it.
- Whether `ConfirmDialog` shares a backdrop piece.

## Decisions

1. **Focus stays inside an open sheet: follow-up or not at all?** Today, with a keyboard,
   Tab can move to buttons behind an open sheet, and the page behind can scroll. On a phone
   this is mostly invisible; on the laptop it is noticeable. Claude's recommendation is a
   separate small PR after this one, because it changes behavior and needs its own testing of
   nested sheets and the file pickers.
