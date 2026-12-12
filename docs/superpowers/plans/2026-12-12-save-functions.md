# Save Functions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move each multi-part save out of its screen into one function in the data layer that owns its whole transaction, and move the glaze-row model out of a component file.

**Architecture:** A new `src/db/glazeRows.ts` holds the glaze-row model. A new `src/db/glazeLibrary.ts` holds "read the default cone" and "find or create a glaze by name". A new `src/db/saves.ts` holds six save functions; each opens one transaction, is the only place that lists that save's tables, and calls the existing operations. Screens keep busy state, the error toast, navigation and telemetry.

**Tech Stack:** TypeScript, React 19, Dexie (IndexedDB) with fake-indexeddb in tests, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-12-save-functions-design.md`

## Global Constraints

- Branch `save-functions`, worktree `.claude/worktrees/save-functions`. Run `pnpm test`, `pnpm lint` and `pnpm typecheck` from inside the worktree.
- This is a refactor. Nothing the user sees changes, apart from the two differences the spec lists under Decisions (a failed New piece save leaves no new clay; Add combos reuses an existing glaze of the same name).
- The existing operations keep their signatures and stay exported: `createPiece`, `addStageEntry`, `updatePiece`, `addGlazesToPiece`, `upsertClay`, `upsertGlaze`, `saveStepDetails`, `setStepGlazes`, `setGlazePlan`, `saveCombo`. The save functions call them.
- The save functions live in `src/db/saves.ts` and import the operations from their modules (`./ops`, `./stepEdits`, `./glazePlan`, `./combos`). They must not be moved into `ops.ts`: screen tests spy on `ops.addStageEntry`, `ops.createPiece` and `ops.addGlazesToPiece`, and a spy only works across a module boundary.
- A failed save leaves nothing behind: no new library glaze, no new clay, no half-written step.
- Layers that synced in from another device are not overwritten by a save that didn't change them: `saveStepEdit` and `savePieceEdit` touch layers only when the caller passes `glazes`.
- Telemetry stays where it is. Screens keep their `track('piece_edited', …)` calls.
- No existing component or route test changes an assertion. Import paths and module mock paths may change.
- `src/db` must not import from `src/capture`, `src/glazes`, `src/piece` or `src/components`.
- New tests use the shared fixtures in `src/test/` (`resetAppDb`, the builders in `rows.ts`, `processedPhoto`, `seedGlaze`, `recordEvents`) and add no local copies of them.
- No new dependencies. No repository classes, no generic transaction helper.
- American spelling. Don't rename existing identifiers.
- Commits: one per task unless a task says otherwise, repo style (`refactor(db): …`, `test: …`), ending with the session's `Co-Authored-By` line. The whole PR should land at ten to fifteen commits.

## Review Focus

1. **A save function's table list misses a table that one branch of the save touches.** Dexie rejects the write only when that branch runs, so the save fails for a user on that path alone. Expected: every optional branch of every save function runs in a test (with a photo, with a newly typed glaze name, with a newly typed clay). Pinned in Tasks 3 to 8.
2. **A failure partway through leaves a new library glaze or clay behind.** Expected: nothing is left. Pinned by the failure test in Tasks 3 to 8.
3. **A save that didn't change the layers rewrites them.** Expected: with no `glazes` argument, the step's layer rows are untouched, including their `updatedAt`. Pinned in Tasks 5 and 6.
4. **Find-or-create matches differently from today.** Expected: a name matches ignoring case and surrounding spaces; a deleted glaze is never matched; with two live glazes of the same name the last in id order wins; a row that already has a glaze id is kept even with a blank name. Pinned in Task 2.
5. **A screen hands the function the wrong value at the edges.** Expected: Edit piece with an emptied name clears the name and keeps form `other`; New piece on an existing piece changes only the fields that were filled in. Pinned in Tasks 6 and 7, and by the existing screen tests staying unchanged.

---

### Task 1: Move the glaze-row model to `src/db/glazeRows.ts`

**Files:**
- Create: `src/db/glazeRows.ts`
- Move: `src/capture/resolveGlazes.test.ts` → `src/db/glazeRows.test.ts` (`git mv`)
- Delete: `src/capture/resolveGlazes.ts`
- Modify: `src/capture/GlazeRows.tsx`, `src/capture/GlazeRows.test.tsx`, `src/capture/NewPieceSheet.tsx`, `src/capture/StageStrip.tsx`, `src/glazes/pastPieces.ts`, `src/piece/PlanSheet.tsx`, `src/piece/StartFromPlan.tsx`, `src/piece/useGlazeRows.ts`, and any other importer `grep` finds

**Interfaces:**
- Produces, all exported from `src/db/glazeRows.ts`, bodies moved unchanged:
  - `interface GlazeRow { key: string; glazeId?: string; name: string; dips?: number; method?: GlazeApplication['method']; note?: string }`
  - `newGlazeRow(): GlazeRow`, `isBlankRow(row): boolean`, `rowsAreBlank(rows): boolean`
  - `resolveGlazeRows(rows: GlazeRow[], cone: string): Promise<GlazeInput>` (today's `resolveGlazes`, renamed; the `cone` parameter goes in Task 2)
  - `loadGlazeRows(entryId: string): Promise<GlazeRow[]>`, `isPlanRow(row): boolean`, `rowsFromPlan(layers: PlanLayerView[]): GlazeRow[]`

No logic changes in this task.

- [ ] **Step 1:** Create `src/db/glazeRows.ts` with the model from `src/capture/GlazeRows.tsx` (the interface and the three helpers) and everything from `src/capture/resolveGlazes.ts`. Type the resolver's result with `GlazeInput` from `./ops`.
- [ ] **Step 2:** Remove the model from `GlazeRows.tsx` (the component imports it; no re-export). Delete `resolveGlazes.ts`. `git mv` its test and fix the test's imports and the `resolveGlazes` name.
- [ ] **Step 3:** Fix every importer. `src/glazes/pastPieces.ts` now imports the `GlazeRow` type from `../db/glazeRows`. Find leftovers with `grep -rn "capture/resolveGlazes\|resolveGlazes(" src` and `grep -rn "GlazeRow\b.*from '.*GlazeRows'" src`.
- [ ] **Step 4:** Verify. `grep -rn "from '\.\./capture" src/glazes src/db` prints nothing for the model. `pnpm test && pnpm lint && pnpm typecheck`: all tests still pass, same count as before.
- [ ] **Step 5:** Commit: `refactor(db): move the glaze-row model out of the capture component`

---

### Task 2: Default cone, find-or-create glaze, and one saved form

**Files:**
- Create: `src/db/glazeLibrary.ts`, `src/db/glazeLibrary.test.ts`
- Modify: `src/db/glazeRows.ts`, `src/db/glazeRows.test.ts`, `src/piece/useGlazeRows.ts`, `src/capture/StageStrip.tsx`, `src/capture/NewPieceSheet.tsx`, `src/piece/PlanSheet.tsx`

**Interfaces:**
- Produces:
  - `defaultCone(): Promise<string>` in `glazeLibrary.ts`: the settings row's `defaultCone`, or `DEFAULT_SETTINGS.defaultCone` when there is no row.
  - `ensureGlaze(name: string): Promise<string>` in `glazeLibrary.ts`: trims the name; throws `'Glaze name is required'` if empty; returns the id of the live glaze whose `nameKey` equals the name's `nameKey` (the last such glaze in the table's id order); otherwise creates one with `upsertGlaze({ name: trimmed, cone: await defaultCone(), color: DEFAULT_GLAZE_COLOR })` and returns its id. Reads `db.glazes` and `db.settings`, so a caller's transaction must list both.
  - `resolveGlazeRows(rows: GlazeRow[]): Promise<GlazeInput>`: the `cone` parameter is gone; a row without a glaze id goes through `ensureGlaze`.
  - `savedForm(rows: GlazeRow[] | undefined): string` in `glazeRows.ts`: today's `saved` from `useGlazeRows.ts`, moved. It and `resolveGlazeRows` share one per-row helper for the trimmed note (`note?.trim() || undefined`) and the name key (`nameKey`).

- [ ] **Step 1: Write the failing tests** in `src/db/glazeLibrary.test.ts` (`beforeEach(() => resetAppDb({ defaults: false }))`)

```ts
test('defaultCone reads the setting, and falls back when there is no settings row', async () => {
  expect(await defaultCone()).toBe(DEFAULT_SETTINGS.defaultCone)
  await db.settings.put({ ...DEFAULT_SETTINGS, id: 'app', defaultCone: '10' })
  expect(await defaultCone()).toBe('10')
})

test('ensureGlaze matches a live glaze ignoring case and surrounding spaces', async () => {
  const celadon = await seedGlaze('Celadon')
  expect(await ensureGlaze('  cELADON ')).toBe(celadon.id)
  expect(await db.glazes.count()).toBe(1)
})

test('ensureGlaze creates the glaze once, with the default cone and color', async () => {
  await db.settings.put({ ...DEFAULT_SETTINGS, id: 'app', defaultCone: '10' })
  const id = await ensureGlaze(' Tenmoku ')
  expect(await ensureGlaze('tenmoku')).toBe(id)
  expect(await db.glazes.get(id)).toMatchObject({
    name: 'Tenmoku', cone: '10', color: DEFAULT_GLAZE_COLOR,
  })
  expect(await db.glazes.count()).toBe(1)
})

test('ensureGlaze never matches a deleted glaze', async () => {
  const gone = await seedGlaze('Oatmeal', { deletedAt: T1 })
  expect(await ensureGlaze('Oatmeal')).not.toBe(gone.id)
})

test('with two live glazes of one name, the last in id order wins', async () => {
  await db.glazes.bulkAdd([glazeRow('a', 'Shino'), glazeRow('b', 'shino')])
  expect(await ensureGlaze('Shino')).toBe('b')
})

test('ensureGlaze refuses an empty name', async () => {
  await expect(ensureGlaze('   ')).rejects.toThrow('Glaze name is required')
})
```

Add to `src/db/glazeRows.test.ts`:

```ts
test('savedForm ignores keys, blank rows, case and spacing', () => {
  const a = [{ key: '1', name: ' Celadon ', note: ' thick ' }, newGlazeRow()]
  const b = [{ key: '2', name: 'celadon', note: 'thick' }]
  expect(savedForm(a)).toBe(savedForm(b))
  expect(savedForm([{ key: '1', name: 'Celadon', dips: 2 }])).not.toBe(savedForm(b))
  expect(savedForm(undefined)).toBe(savedForm([]))
})

test('a row that already has a glaze id is kept even with a blank name', async () => {
  expect(await resolveGlazeRows([{ key: '1', glazeId: 'g-remote', name: '' }])).toEqual([
    { glazeId: 'g-remote', dips: undefined, method: undefined, note: undefined },
  ])
  expect(await db.glazes.count()).toBe(0)
})
```

Update the moved resolver tests for the one-argument `resolveGlazeRows`; where a test passed a cone to assert on the created glaze's cone, set the settings row instead. That is a call-shape change, not an assertion change.

- [ ] **Step 2: Run them.** `pnpm exec vitest run src/db/glazeLibrary.test.ts src/db/glazeRows.test.ts`. Expected: FAIL (module and exports missing).
- [ ] **Step 3: Implement** `glazeLibrary.ts`, change `resolveGlazeRows`, add `savedForm`.
- [ ] **Step 4: Update callers so the suite still passes.**
  - `useGlazeRows.ts`: use `savedForm`; `saveGlazeRows` calls `resolveGlazeRows(rows)` and drops its own cone read.
  - `PlanSheet.tsx`: drop the cone lookup line; call `resolveGlazeRows(rows)`.
  - `StageStrip.tsx` and `NewPieceSheet.tsx`: call `resolveGlazeRows(rows)` and add `db.settings` to their transaction's table list. This is temporary; Tasks 4 and 7 remove those transactions.
- [ ] **Step 5: Verify.** `grep -rn "?? '6'" src` prints nothing. `pnpm test && pnpm lint && pnpm typecheck` pass.
- [ ] **Step 6:** Commit: `refactor(db): one place for the default cone and for finding or creating a glaze`

---

### Task 3: `savePlan`, and Plan sheet uses it

**Files:**
- Create: `src/db/saves.ts`, `src/db/saves.test.ts`
- Modify: `src/piece/PlanSheet.tsx`

**Interfaces:**
- Consumes: `resolveGlazeRows` (Task 2), `setGlazePlan` from `./glazePlan`.
- Produces: `savePlan(pieceId: string, rows: GlazeRow[]): Promise<boolean>`. One `rw` transaction over `pieces`, `glazes`, `settings`. Returns `false` and writes nothing when the piece is missing or deleted; otherwise returns what `setGlazePlan` returns.

Every test file for `saves.ts` starts with `beforeEach(() => resetAppDb())` and `afterEach(() => vi.restoreAllMocks())`.

- [ ] **Step 1: Write the failing tests**

```ts
test('savePlan stores the plan and creates a typed glaze', async () => {
  const celadon = await seedGlaze('Celadon')
  const pieceId = await createPiece({ name: 'Mug' })
  const changed = await savePlan(pieceId, [
    { key: '1', glazeId: celadon.id, name: 'Celadon', dips: 2 },
    { key: '2', name: 'Tenmoku' },
  ])
  expect(changed).toBe(true)
  const tenmoku = (await db.glazes.toArray()).find((g) => g.name === 'Tenmoku')
  expect((await db.pieces.get(pieceId))?.glazePlan).toMatchObject([
    { glazeId: celadon.id, dips: 2 },
    { glazeId: tenmoku?.id },
  ])
})

test('savePlan on a deleted piece writes no plan and no glaze', async () => {
  const pieceId = await createPiece({ name: 'Gone' })
  await softDelete('pieces', pieceId)
  const before = await db.glazes.count()
  expect(await savePlan(pieceId, [{ key: '1', name: 'Tenmoku' }])).toBe(false)
  expect(await db.glazes.count()).toBe(before)
})

test('savePlan that fails leaves no new glaze behind', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const before = await db.glazes.count()
  vi.spyOn(glazePlan, 'setGlazePlan').mockRejectedValueOnce(new Error('quota'))
  await expect(savePlan(pieceId, [{ key: '1', name: 'Tenmoku' }])).rejects.toThrow('quota')
  expect(await db.glazes.count()).toBe(before)
})

test('savePlan with the same plan again reports no change', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const rows = [{ key: '1', name: 'Tenmoku' }]
  await savePlan(pieceId, rows)
  expect(await savePlan(pieceId, rows)).toBe(false)
})
```

- [ ] **Step 2: Run.** `pnpm exec vitest run src/db/saves.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `savePlan`** in `src/db/saves.ts`.
- [ ] **Step 4: Switch `PlanSheet.tsx`.** Its save handler becomes: guard, `const changed = await savePlan(piece.id, rows)`, track if changed, close; the catch is unchanged. Remove the `db` import if nothing else uses it.
- [ ] **Step 5: Run.** `pnpm exec vitest run src/db/saves.test.ts src/piece/PlanSheet.test.tsx`. Expected: PASS, with no assertion in `PlanSheet.test.tsx` changed.
- [ ] **Step 6:** Commit: `refactor(db): the plan sheet saves through savePlan`

---

### Task 4: `logStage`, and the stage strip uses it

**Files:**
- Modify: `src/db/saves.ts`, `src/db/saves.test.ts`, `src/capture/StageStrip.tsx`

**Interfaces:**
- Consumes: `resolveGlazeRows`, `addStageEntry` from `./ops`.
- Produces: `logStage(input: { pieceId: string; stage: Stage; photo?: ProcessedImage; date?: string; note?: string; glazeRows?: GlazeRow[] }): Promise<string>`. One `rw` transaction over `glazes`, `settings`, `entries`, `glazeApps`, `pieces`, `photos`, `photoBytes`. Resolves `glazeRows` when given (otherwise passes `glazes: undefined`), calls `addStageEntry` with the fields as given, returns the new step's id.

- [ ] **Step 1: Write the failing tests**

```ts
test('logStage adds a Glazed step with a photo, a library glaze and a newly typed one', async () => {
  const celadon = await seedGlaze('Celadon')
  const pieceId = await createPiece({ name: 'Mug' })
  const entryId = await logStage({
    pieceId, stage: 'glazed', photo: processedPhoto('g'), note: 'two coats',
    glazeRows: [{ key: '1', glazeId: celadon.id, name: 'Celadon' }, { key: '2', name: 'Tenmoku' }],
  })
  const entry = await db.entries.get(entryId)
  expect(entry).toMatchObject({ pieceId, stage: 'glazed', note: 'two coats' })
  expect(entry?.photoId).toBeDefined()
  const layers = await db.glazeApps.where('entryId').equals(entryId).sortBy('order')
  const tenmoku = (await db.glazes.toArray()).find((g) => g.name === 'Tenmoku')
  expect(layers.map((l) => l.glazeId)).toEqual([celadon.id, tenmoku?.id])
})

test('logStage without glaze rows adds the step and no layers', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const entryId = await logStage({ pieceId, stage: 'trimmed', date: '2026-11-02T12:00:00.000Z' })
  expect(await db.entries.get(entryId)).toMatchObject({ stage: 'trimmed', date: '2026-11-02T12:00:00.000Z' })
  expect(await db.glazeApps.count()).toBe(0)
})

test('logStage that fails leaves no step, no photo and no new glaze', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const before = { glazes: await db.glazes.count(), entries: await db.entries.count() }
  vi.spyOn(ops, 'addStageEntry').mockRejectedValueOnce(new Error('quota'))
  await expect(
    logStage({ pieceId, stage: 'glazed', photo: processedPhoto('g'), glazeRows: [{ key: '1', name: 'Tenmoku' }] }),
  ).rejects.toThrow('quota')
  expect(await db.glazes.count()).toBe(before.glazes)
  expect(await db.entries.count()).toBe(before.entries)
  expect(await db.photos.count()).toBe(0)
})
```

- [ ] **Step 2: Run.** Expected: FAIL, `logStage` not exported.
- [ ] **Step 3: Implement `logStage`.**
- [ ] **Step 4: Switch `StageStrip.tsx`.** The save handler calls `logStage({ pieceId, stage, photo, date: photo ? undefined : fromDateInput(dateValue), note: noteValue.trim() || undefined, glazeRows: showGlazes ? rows : undefined })`. Navigation, the in-flight guard and the catch are unchanged. Remove imports and the settings read that are no longer used.
- [ ] **Step 5: Run.** `pnpm exec vitest run src/db/saves.test.ts src/capture/stage-strip.test.tsx src/capture/capture.test.tsx`. Expected: PASS with no assertion changed; the three `ops.addStageEntry` spies in `stage-strip.test.tsx` still take effect.
- [ ] **Step 6:** Commit: `refactor(db): the stage strip saves through logStage`

---

### Task 5: `saveStepEdit`, and the step sheet uses it

**Files:**
- Modify: `src/db/saves.ts`, `src/db/saves.test.ts`, `src/piece/StepSheet.tsx`

**Interfaces:**
- Consumes: `resolveGlazeRows`, `saveStepDetails` and `setStepGlazes` from `./stepEdits`, type `PhotoSwap`.
- Produces: `saveStepEdit(input: { entryId: string; note: string; date: string | undefined; photo?: ProcessedImage; glazes?: { stepId: string; rows: GlazeRow[] } }): Promise<{ swap: <what saveStepDetails returns>; glazesChanged: boolean }>`. One `rw` transaction over `pieces`, `entries`, `glazeApps`, `glazes`, `settings`, `photos`, `photoBytes`. Calls `saveStepDetails`; then, only if `glazes` is given, `setStepGlazes(glazes.stepId, await resolveGlazeRows(glazes.rows))`. `glazesChanged` is `false` when `glazes` is absent. Match `note` and `date` types to `saveStepDetails`' input as it is in the code.

- [ ] **Step 1: Write the failing tests.** Seed with the real operations: `createPiece`, then `addStageEntry({ pieceId, stage: 'glazed', photo: processedPhoto('old'), glazes: [{ glazeId }] })` for a step with a photo and one layer. (`saveStepDetails` returns a swap only when it replaces an existing photo with a different image.)
  - `'saveStepEdit saves the note and date, swaps the photo, and replaces the layers'`: pass `photo: processedPhoto('new')` and `glazes` with a newly typed name. Assert the entry's note, date and a defined `photoId`; the step's live layers are exactly the new glaze; `glazesChanged` is `true`; `swap` is defined.
  - `'saveStepEdit without glazes leaves the layers untouched'`: read the layer rows before; call with a changed note and no `glazes`; assert `glazesChanged` is `false` and the layer rows `toEqual` the rows read before (same ids, same `updatedAt`).
  - `'saveStepEdit that fails leaves the note, the layers and the library as they were'`: `vi.spyOn(stepEdits, 'setStepGlazes').mockRejectedValueOnce(new Error('quota'))`; assert the rejection, the entry's note unchanged, `db.glazes.count()` unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `saveStepEdit`.**
- [ ] **Step 4: Switch `StepSheet.tsx`.** The handler calls `saveStepEdit({ entryId: entry.id, note, date: dateToSave(), photo, glazes: glazesOn && glazes.rows && glazes.changed ? { stepId: glazesOn, rows: glazes.rows } : undefined })`. The two `track` calls, `onSaved(swap)`, `onClose()` and the catch are unchanged.
- [ ] **Step 5: Run.** `pnpm exec vitest run src/db/saves.test.ts src/piece/StepSheet.test.tsx src/routes/piece.test.tsx`. Expected: PASS, no assertion changed.
- [ ] **Step 6:** Commit: `refactor(db): the step sheet saves through saveStepEdit`

---

### Task 6: `savePieceEdit`, and Edit piece uses it

**Files:**
- Modify: `src/db/saves.ts`, `src/db/saves.test.ts`, `src/components/PieceFields.tsx`, `src/piece/EditSheet.tsx`

**Interfaces:**
- Produces:
  - `type ClayChoice = { id: string } | { newName: string }`, exported from `src/db/saves.ts`.
  - `useClayPick(...)` gains `choice(): ClayChoice | undefined`, which writes nothing. It mirrors `resolve()`: "+ Other" closed → the picked or fallback clay as `{ id }`, or `undefined` if none; "+ Other" open with a non-blank name → `{ newName: otherName }`; open and blank → the picked or fallback clay as `{ id }`, or `undefined`. `resolve()` stays until Task 9.
  - `savePieceEdit(input: { pieceId: string; name?: string; form?: Piece['form']; clay?: ClayChoice; glazes?: { stepId: string; rows: GlazeRow[] } }): Promise<{ glazesChanged: boolean }>`. One `rw` transaction over `pieces`, `clays`, `entries`, `glazeApps`, `glazes`, `settings`. Turns `clay` into an id (`upsertClay(newName)` for a new name), then `updatePiece(pieceId, { name, form, clayId })` with all three keys always present, so an absent value clears the field as Edit piece does today. Then layers as in `saveStepEdit`.

- [ ] **Step 1: Write the failing tests**
  - `'savePieceEdit sets name, form and an existing clay'`.
  - `'savePieceEdit with no name clears the name'`: piece created with a name; call with `name: undefined`; assert the stored piece has no `name`.
  - `'savePieceEdit creates a typed clay and replaces the layers'`: `clay: { newName: ' Porcelain ' }` and `glazes` with a newly typed glaze name; assert one clay named `Porcelain`, the piece's `clayId` is its id, layers replaced, `glazesChanged` true.
  - `'savePieceEdit without glazes leaves the layers untouched'`: layer rows `toEqual` before and after.
  - `'savePieceEdit that fails leaves the piece, no new clay and no new glaze'`: spy `stepEdits.setStepGlazes` to reject; pass a new clay name and a new glaze name; assert the piece's name unchanged and the clay and glaze counts unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `ClayChoice`, `choice()` and `savePieceEdit`.
- [ ] **Step 4: Switch `EditSheet.tsx`.** The handler calls `savePieceEdit({ pieceId: piece.id, name: name.trim() || undefined, form: form ?? (piece.form === 'other' ? 'other' : undefined), clay: clay.choice(), glazes: glazedStepId && glazes.rows && glazes.changed ? { stepId: glazedStepId, rows: glazes.rows } : undefined })`. The `track` calls and the catch are unchanged.
- [ ] **Step 5: Run.** `pnpm exec vitest run src/db/saves.test.ts src/routes/piece.test.tsx` plus any test file that renders Edit piece (`grep -rln "Edit piece" src --include='*.test.tsx'`). Expected: PASS, no assertion changed.
- [ ] **Step 6:** Commit: `refactor(db): Edit piece saves through savePieceEdit`

---

### Task 7: `finishNewPiece`, and New piece uses it

**Files:**
- Modify: `src/db/saves.ts`, `src/db/saves.test.ts`, `src/capture/NewPieceSheet.tsx`

**Interfaces:**
- Consumes: `ClayChoice` and `choice()` (Task 6), `createPiece`, `updatePiece`, `addGlazesToPiece` from `./ops`.
- Produces: `finishNewPiece(input: { pieceId?: string; stage: Stage; name?: string; form?: Piece['form']; clay?: ClayChoice; glazeRows?: GlazeRow[] }): Promise<string>`. One `rw` transaction over `glazes`, `settings`, `clays`, `entries`, `glazeApps`, `pieces`, `photos`, `photoBytes`. Turns `clay` into an id inside the transaction. Resolves `glazeRows` when given, otherwise uses an empty list (as the screen does today).
  - With `pieceId`: `updatePiece` with only the keys that have a value (name, form, clayId), then `addGlazesToPiece(pieceId, glazes)`. Returns `pieceId`.
  - Without: `createPiece({ stage, name, form, clayId, glazes })`. Returns the new id.

- [ ] **Step 1: Write the failing tests**
  - `'finishNewPiece creates a piece at the stage with a typed clay and glazes'`: no `pieceId`, `stage: 'glazed'`, `clay: { newName: 'Porcelain' }`, one library glaze row and one typed. Assert the piece's name, form and `clayId`, a Glazed step with two layers in order, one new clay, one new glaze.
  - `'finishNewPiece on an existing piece changes only the fields that were given'`: piece created with name `Mug` and form `mug`; call with `pieceId`, `stage`, and only `clay: { id }`. Assert name and form unchanged, `clayId` set.
  - `'finishNewPiece on an existing piece adds the glazes to its glaze step'`.
  - `'finishNewPiece with no glaze rows creates the piece and no layers'`.
  - `'finishNewPiece that fails leaves no piece, no new clay and no new glaze'`: `vi.spyOn(ops, 'createPiece').mockRejectedValueOnce(new Error('quota'))` with a new clay name and a new glaze name; assert the piece, clay and glaze counts unchanged. This pins the first behavior difference in the spec.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `finishNewPiece`.**
- [ ] **Step 4: Switch `NewPieceSheet.tsx`.** `done` calls `finishNewPiece({ pieceId, stage, name: name.trim() || undefined, form, clay: clay.choice(), glazeRows: showGlazes ? rows : undefined })`. The `clay.resolve()` call before the transaction goes. The guard, `onDone()` and the catch are unchanged.
- [ ] **Step 5: Run.** `pnpm exec vitest run src/db/saves.test.ts src/capture/capture.test.tsx`. Expected: PASS with no assertion changed; the `ops.createPiece` and `ops.addGlazesToPiece` spies still take effect. If a capture test asserted that a typed clay exists after a failed save, stop and report it: that is the behavior the spec changes, and Carol decides how the test should read.
- [ ] **Step 6:** Commit: `refactor(db): New piece saves through finishNewPiece`

---

### Task 8: `saveTileCombo`, and Add combos uses it

**Files:**
- Modify: `src/db/saves.ts`, `src/db/saves.test.ts`, `src/glazes/AddCombos.tsx`

**Interfaces:**
- Consumes: `ensureGlaze` (Task 2), `saveCombo` from `./combos`, type `SwatchImage`.
- Produces: `saveTileCombo(input: { bottomId: string; top: { glazeId: string } | { newName: string }; image: SwatchImage }): Promise<string>`. One `rw` transaction over `combos`, `glazes`, `settings`, `photos`, `photoBytes`. A new name goes through `ensureGlaze`; then `saveCombo([topId, bottomId], image)`. Returns the combo's id. The `top` shape is the picker's `GlazePick`; declare the type in `saves.ts`, since `src/db` must not import from `src/glazes`.

- [ ] **Step 1: Write the failing tests** (the swatch image: `{ ...processedPhoto('crop'), color: '#aabbcc' }`)
  - `'saveTileCombo saves a combo of two library glazes'`: assert the returned id equals `comboId([top.id, bottom.id])` and the combo row's layers.
  - `'saveTileCombo creates a typed top glaze with the default cone'`.
  - `'saveTileCombo reuses a glaze that already has the typed name'`: seed `Celadon`; `top: { newName: 'celadon' }`; assert `db.glazes.count()` unchanged and the combo's top layer is the seeded id. This pins the second behavior difference in the spec.
  - `'saveTileCombo that fails leaves no new glaze and no photo'`: `vi.spyOn(combos, 'saveCombo').mockRejectedValueOnce(new Error('quota'))`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `saveTileCombo`.**
- [ ] **Step 4: Switch `AddCombos.tsx`.** `pickTop` calls `saveTileCombo({ bottomId: bucket.id, top: pick, image })`. `pickBucket` uses `ensureGlaze(pick.newName)` for a new name. The local `addGlaze` helper and its settings read go if nothing else uses them.
- [ ] **Step 5: Run.** `pnpm exec vitest run src/db/saves.test.ts src/glazes/AddCombos.test.tsx src/routes/glazes.test.tsx`. Expected: PASS, no assertion changed. `AddCombos.test.tsx` mocks `track` from the telemetry module; leave that as it is.
- [ ] **Step 6:** Commit: `refactor(db): Add combos saves through saveTileCombo`

---

### Task 9: Remove what is left over, and add the guard test

**Files:**
- Create: `src/test/no-screen-transactions.test.ts`
- Modify: `src/piece/useGlazeRows.ts`, `src/components/PieceFields.tsx`, and anything `grep` shows as unused

- [ ] **Step 1: Write the guard test.** A file scan in the style of `src/test/head.test.ts`: every `.tsx` file under `src/` that is outside `src/db` and is not a test file must not contain the text `db.transaction(`. On failure the message lists the offending files.

```ts
test('no screen opens a database transaction: saves go through src/db', () => {
  expect(offenders).toEqual([])
})
```

- [ ] **Step 2: Run it.** Expected: PASS already, since Tasks 3 to 8 removed all six. Prove it can fail: add `db.transaction(` in a comment in one `.tsx` screen, run, see it FAIL naming that file, then `git checkout -- <file>`.
- [ ] **Step 3: Remove leftovers.** `saveGlazeRows` from `useGlazeRows.ts` (and its `Dexie` import); `resolve()` from `useClayPick` if `grep -rn "\.resolve()" src` shows no caller; unused imports of `db`, `upsertGlaze`, `DEFAULT_SETTINGS`, `useLiveQuery` in the six screens.
- [ ] **Step 4: Final checks.**
  - `grep -rn "db.transaction(" src --include='*.tsx' | grep -v "\.test\."` prints nothing.
  - `grep -rn "from '\.\./capture\|from '\.\./glazes\|from '\.\./piece\|from '\.\./components" src/db --include='*.ts' | grep -v "\.test\."` prints nothing.
  - `grep -rn "?? '6'" src` prints nothing.
  - `git diff main --stat -- '*.test.tsx'` shows only import-path or mock-path changes in existing screen tests; read each hunk to confirm no assertion changed.
  - `pnpm test && pnpm lint && pnpm typecheck && pnpm build` all pass.
- [ ] **Step 5:** Commit: `refactor: remove the old save helpers and guard against transactions in screens`
- [ ] **Step 6:** Per `AGENTS.md`: run `/security-review`, then `/code-review high`, fix real findings, re-run the tests and commit the fixes. Write the PR description in the `AGENTS.md` format; its Notable Behavior section carries the two behavior differences from the spec's Decisions section.
