# Save Functions in the Data Layer: Design

Date: 2026-12-12. Status: approved


## Why

When a save writes multiple objects, the app groups them so they all succeed or all fail. That
ensures a failed save never leaves a new library glaze behind. The group names every table it will 
write to, and today six screens create that list independently. Each screen has to know which 
tables the functions it calls write to. If one of those functions starts writing to another table, 
every screen's list has to be found and updated independently. A missed table only manifests as a 
failed save when someone taps Save.

The same screens also share a glaze-row model that is defined inside a component file in
`src/capture`, so `src/piece` and `src/glazes` import a data model from a UI folder, and there
is an import cycle between `src/capture` and `src/glazes`.

This design is a refactor. Nothing the user sees changes.

## Today

Transactions opened in components:

| Screen | Where | Tables listed | What it composes |
|---|---|---|---|
| New piece details | `src/capture/NewPieceSheet.tsx:129-160` | glazes, entries, glazeApps, pieces, photos, photoBytes | `resolveGlazes`, then `updatePiece` + `addGlazesToPiece`, or `createPiece` |
| Stage step | `src/capture/StageStrip.tsx:130-153` | the same six | `resolveGlazes`, `addStageEntry` |
| Step sheet | `src/piece/StepSheet.tsx:86-110` | pieces, entries, glazeApps, glazes, settings, photos, photoBytes | `saveStepDetails`, `saveGlazeRows` |
| Edit piece | `src/piece/EditSheet.tsx:58-70` | pieces, clays, entries, glazeApps, glazes, settings | `updatePiece`, `clay.resolve()`, `saveGlazeRows` |
| Plan sheet | `src/piece/PlanSheet.tsx:34-44` | pieces, glazes, settings | deleted-piece check, cone lookup, `resolveGlazes`, `setGlazePlan` |
| Add combos | `src/glazes/AddCombos.tsx:123-131` | combos, glazes, photos, photoBytes | `upsertGlaze`, `saveCombo` |

The glaze-row model:

- `GlazeRow`, `newGlazeRow`, `isBlankRow`, `rowsAreBlank` are in
  `src/capture/GlazeRows.tsx:18-57`, a component file.
- `resolveGlazes`, `loadGlazeRows`, `rowsFromPlan`, `isPlanRow` are in
  `src/capture/resolveGlazes.ts`. They read `db.glazes` and `db.glazeApps`.
- `src/piece/useGlazeRows.ts` has `saveGlazeRows`, which throws unless the caller has opened
  a transaction, and `saved`, a second definition of what a row saves as.
- `src/glazes/pastPieces.ts` imports `GlazeRow` from capture while `GlazeRows.tsx` imports
  from `pastPieces`.

Other things the screens decide that the data layer should:

- The default cone, read four ways with a literal `'6'` fallback (`StageStrip.tsx:142`,
  `NewPieceSheet.tsx:141`, `PlanSheet.tsx:41`, `useGlazeRows.ts:73`) and once from
  `DEFAULT_SETTINGS` (`AddCombos.tsx:91`).
- "Match a glaze by name or create it" (`resolveGlazes.ts:14-38`), with its own
  `trim().toLowerCase()` rather than `nameKey` from `src/db/rowChecks.ts`.
- In `NewPieceSheet`, a typed "+ Other" clay is created before the transaction starts
  (`:127`), so a failed save leaves the new clay behind. `EditSheet` creates it inside.

## Goals

1. No component opens a database transaction or names a table in order to save.
2. Each save is one function in `src/db` that owns its whole transaction.
3. The glaze-row model lives in one non-UI module, with one definition of what a row saves as.
4. `src/piece` and `src/glazes` no longer import a data model from `src/capture`, and the
   capture/glazes import cycle is gone.
5. One place reads the default cone. One place finds or creates a glaze by name.

## Non-Goals

- No change to what any save writes, and no change to any screen's look or flow.
- The existing operations (`createPiece`, `addStageEntry`, `saveStepDetails`, `setStepGlazes`,
  `setGlazePlan`, `saveCombo` and the rest) keep their signatures and stay exported. The new
  functions call them.
- Telemetry stays where it is. `reportSave` in `src/db/ops.ts` still works, because the
  operations still run inside an outer transaction, now opened by the save function.
- Read-only database access from components (`useLiveQuery` for settings, clays and so on) is
  not touched.
- Splitting the `GlazeRows` component, the capture state machine, and the piece screen are
  separate changes.
- The duplicate-name check in `src/glazes/GlazeSheet.tsx` keeps its place; it only switches
  to `nameKey` if that is a one-line change.

## Anti-Goals

- A failed save must still leave nothing behind: no new library glaze, no new clay, no
  half-written step. This is the reason the transactions exist.
- Layers that synced in from another device must not be overwritten by a save that didn't
  change them. The `changed` gate in `useGlazeRows` stays in force.
- No new abstraction layer. No repository classes, no generic "unit of work" helper.

## Approaches

- **A. One save function per screen save, in `src/db` (recommended).** The function takes
  plain data, opens the transaction, and calls the existing operations. Screens keep only
  busy state, the error toast and telemetry. Six small functions, each testable without
  rendering.
- **B. A shared `inSaveTransaction(fn)` helper that always lists every table.** Removes the
  hand-written lists with a few lines, but the composition, the cone lookup and the
  deleted-piece check stay in components, and every save locks every table.
- **C. Repository objects per record type with a unit-of-work wrapper.** The textbook
  object-oriented shape. It would mean rewriting the data layer in a style the codebase
  doesn't use, for no behavior gain.

A fixes the cause (the screen composes the save); B hides one symptom.

## Design

### Glaze-Row Model: `src/db/glazeRows.ts`

It lives in `src/db` because the resolver and loader read tables and the save functions need
it; `src/db` must not import from `src/glazes` or `src/capture`.

Moves here, unchanged in behavior:

- `GlazeRow`, `newGlazeRow`, `isBlankRow`, `rowsAreBlank` (from `capture/GlazeRows.tsx`).
- `resolveGlazes` (renamed `resolveGlazeRows`), `loadGlazeRows`, `rowsFromPlan`, `isPlanRow`
  (from `capture/resolveGlazes.ts`, which is deleted).
- `savedForm(rows)`: what the rows save as, ignoring keys, blank rows and spacing. This
  replaces `saved` in `piece/useGlazeRows.ts`, and `resolveGlazeRows` uses the same
  per-row normalization (trimmed name, trimmed note or none) so the two cannot drift.

`resolveGlazeRows` no longer takes a cone. It calls `ensureGlaze`.

`rowsFromPastPiece` stays in `src/glazes/pastPieces.ts` and imports the type from
`src/db/glazeRows`. That breaks the cycle.

`src/capture/GlazeRows.tsx` keeps the component and imports the model. Whether it re-exports
the model names for a transition is the builder's call; the end state is that nothing imports
the model from a component file.

### Small Helpers in `src/db`

- `defaultCone()`: reads the settings row and falls back to `DEFAULT_SETTINGS.defaultCone`.
  The literal `'6'` fallbacks go.
- `ensureGlaze(name)`: finds a live glaze whose `nameKey` matches, or creates one with the
  default cone and color. Returns its id. Used by `resolveGlazeRows` and by Add combos.
  `upsertGlaze` stays for now for its other callers and tests.

`nameKey` is `name.trim().toLowerCase()` (`src/db/rowChecks.ts:132`), the same expression the
resolver uses today (`resolveGlazes.ts:16` and `:23`), so matching does not change. When two live glazes share a name, which
sync can produce, today's resolver picks the last one in the table's id order; `ensureGlaze`
keeps that tie-break.

### Save Functions

In a new module, `src/db/saves.ts` (or several files by subject), not in `src/db/ops.ts`.
Screen tests spy on the operations through the `ops` module: `stage-strip.test.tsx` on
`ops.addStageEntry` (three tests), `capture.test.tsx` on `ops.createPiece` and
`ops.addGlazesToPiece`. A spy only takes effect when the caller reaches the operation across
a module boundary, so `logStage` and `finishNewPiece` must import these from `ops` and not
sit beside them. Each function opens one `rw` transaction,
and is the only place that lists that save's tables.

Because the default cone is now read inside the transaction, `logStage`, `finishNewPiece` and
`saveTileCombo` list `settings`, which their screens don't list today. `finishNewPiece` also
lists `clays`.

| Function | Replaces | Takes | Returns |
|---|---|---|---|
| `logStage` | `StageStrip` save | `pieceId`, `stage`, `photo?`, `date?`, `note?`, `glazeRows?` | the new step's id |
| `finishNewPiece` | `NewPieceSheet` done | `pieceId?`, `stage`, `name?`, `form?`, `clay?`, `glazeRows?` | the piece's id |
| `saveStepEdit` | `StepSheet` save | `entryId`, `note`, `date`, `photo?`, `glazes?: { stepId, rows }` | `{ swap, glazesChanged }` |
| `savePieceEdit` | `EditSheet` save | `pieceId`, `name?`, `form?`, `clay?`, `glazes?: { stepId, rows }` | `{ glazesChanged }` |
| `savePlan` | `PlanSheet` save | `pieceId`, `rows` | whether the plan changed |
| `saveTileCombo` | `AddCombos` `pickTop` | `bottomId`, `top` (a glaze id or a new name), `image` | the combo's id |

Rules each one carries over from its screen:

- `logStage`: `glazeRows` is passed only when the screen shows glaze rows (the `showGlazes`
  rule stays in `StageStrip` for now). Rows are resolved inside the transaction.
- `finishNewPiece`: with a `pieceId` it patches only the fields that were given and adds the
  glazes to the piece's glaze step; without one it creates the piece at `stage`. This is the
  branch at `NewPieceSheet.tsx:143-158`.
- `savePieceEdit` writes name, form and clay the way `EditSheet` does today: an empty name
  clears the name, and the form and clay are set to what the sheet holds
  (`EditSheet.tsx:62-66`). `finishNewPiece` is different: it leaves out fields that weren't
  given. Each keeps its screen's behavior.
- `saveStepEdit` and `savePieceEdit`: `glazes` is passed only when the rows loaded and
  `changed` is true. The component still makes that call from `useGlazeRows`. When `glazes`
  is absent the layers are not touched.
- `savePlan`: a piece deleted in the meantime gets no plan and no new library glazes; returns
  false. This is the check at `PlanSheet.tsx:39-40`.
- `saveTileCombo`: a new top glaze and its combo save together or neither does.

The clay pick goes in as data: an existing clay id, or a new name to create. The function
creates the clay inside its transaction. `useClayPick` gains a way to hand that value over
without writing (its `resolve()` stays until its last caller is gone). For New piece this
moves the clay creation inside the transaction, so a failed save no longer leaves a new clay
behind. That is the one behavior difference in this PR, and it is in the safe direction.

`AddCombos.pickBucket` creates a bucket glaze on its own (`AddCombos.tsx:104`), outside any
combined save. It switches from `upsertGlaze` to `ensureGlaze` and otherwise stays.

Today Add combos always creates a glaze for a new name (`upsertGlaze` with no id adds a row).
The picker only offers "new" when no live glaze has that name
(`GlazeTilePicker.tsx:66`), so in practice nothing is duplicated. With `ensureGlaze`, if a
glaze with that name arrived between the picker drawing and the tap (a sync, or the same name
typed twice quickly), the existing glaze is used where today a second one with the same name
would be created. This is the second behavior difference, also in the safe direction.

### Screen Responsibilities

Busy flags, double-tap guards, the error toast, navigation, and their `track('piece_edited', …)`
calls. Each save handler becomes: guard, call one function, report, close.

`saveGlazeRows` is removed from `src/piece/useGlazeRows.ts`. The hook keeps loading rows and
computing `changed`, now with `savedForm`.

### Guard Test

One test in `src/test/` that fails if any `.tsx` file under `src/` outside `src/db` contains
`db.transaction(`. It is a plain file scan, like the existing `build-output` and `head` tests.
(Claude's call: cheap, and it states the rule where the next change will meet it.)

## Tests

The shared fixtures in `src/test/` are on main now. New tests use them and add no local
copies: `resetAppDb` for the database, the row builders in `rows.ts`, `processedPhoto` for a
photo, `seedGlaze` for a library glaze, and `recordEvents` where a save reports telemetry.

- New unit tests for each save function against the real fake-IndexedDB database:
  - the happy path writes the same rows the screen test asserts today;
  - a failure partway (for example a failing write to `glazeApps`) leaves no new glaze, no
    new clay and no step;
  - `savePlan` on a deleted piece writes nothing;
  - `saveStepEdit` and `savePieceEdit` without `glazes` leave existing layers alone.
- Unit tests for `ensureGlaze` (matches ignoring case and spacing, creates once, skips a
  deleted glaze) and `savedForm`.
- The resolver's and loader's existing tests (`src/capture/resolveGlazes.test.ts`) move with
  them to `src/db`.
- `finishNewPiece` with a typed new clay and a failing write leaves no clay behind. This is
  the test for the first behavior difference.
- `ensureGlaze` called twice with the same name returns the same id. This is the test for
  the second.
- Every existing component and route test passes without changing an assertion. Tests that
  spy on `resolveGlazes` or mock its module path need the new path.

## Order

1. Move the model to `src/db/glazeRows.ts` and fix imports. No logic change; all tests still pass.
2. Add `defaultCone` and `ensureGlaze`; point the resolver at them.
3. Add the save functions with their tests, one at a time, switching each screen as its
   function lands: Plan sheet, Stage step, Step sheet, Edit piece, New piece, Add combos.
4. Remove `saveGlazeRows`, delete `src/capture/resolveGlazes.ts`, add the guard test.

All tests pass after each step, so the PR can be reviewed commit by commit.

## Next Steps

This design can start from main. The sheet component and the record-kind registry come after
it; the registry design assumes these save functions exist.

## Size

Medium. About ten source files change and two are added. Most of the diff is new tests.

Plan it as roughly ten to fifteen commits: one for the model move, one for the helpers, one
per save function with its screen, one for the cleanup and guard test.

## Left to the Builder

- One `saves.ts` or several files by subject.
- The exact type for the clay pick and how `useClayPick` exposes it.
- Whether `src/capture/GlazeRows.tsx` re-exports the model during the move.
- Whether `GlazeSheet`'s duplicate check switches to `nameKey` here.

## Decisions

Two things to know, neither changes what gets built: 

1. New piece will stop leaving a typed "+ Other" clay behind when the save fails.
2. Add combos checks the library again when you tap a new glaze name. If a glaze with that
   name was added in the moment since the picker appeared (by a sync from another device, or
   a quick double tap), it uses that glaze. Today it would create a second glaze with the
   same name.
