# Shared Test Fixtures: Design

Date: 2026-12-11. Status: approved


## Why

The tests are the strongest part of the codebase: 1,368 tests with 95% coverage, written
against a real database. But every test file builds its own tables, fake photo, database 
reset and telemetry recorder. The same helpers are redefined in more than a dozen files, 
and they have already drifted: one row builder takes its arguments in opposite orders in two files.

When a row type gains a required field, each copy has to be found and fixed. And six tests
would pass even if the code they reference was broken.

This PR changes test code only.

## Today

`src/test/` holds `setup.ts`, `renderRoute.tsx`, `realBlobs.ts`, `bytes.ts` and a stub for the
PWA register module. No row builders.

What is repeated:

| Helper | Where it is redefined |
|---|---|
| Row builders (`piece`, `glaze`, `entry`/`glazedEntry`, `app`/`apps`, `combo`) and fixed times `T1`–`T3` | `src/glazes/combos.test.ts:21-54`, `pastPieces.test.ts:20-51`, `swatch.test.ts:5-33`, `src/sync/engine.test.ts:18-49`, `records.test.ts:32-64` |
| `app` with flipped arguments | `(pieceId, entryId, …)` at `pastPieces.test.ts:38`; `(entryId, pieceId, …)` at `swatch.test.ts:18` |
| A processed photo (`ProcessedImage` literal or `photo(tag)`) | `src/capture/capture.test.tsx:22-29`, `stage-strip.test.tsx:19-26`, `pick.test.tsx:23-30`, `store.test.ts:4-11`, `src/routes/piece.test.tsx:77-86`, `glazes.test.tsx:43`, `src/glazes/AddCombos.test.tsx:34-43`, `ComboSheet.test.tsx:30`, `src/piece/StepSheet.test.tsx:41-50` |
| Photo row builders for sync and backup | `src/backup/import.test.ts:71-84`, `src/sync/transfer.test.ts:20-75`, `useSync.test.ts:73-81` |
| Database reset (delete, open, `ensureDefaults`, stub object URLs) | `capture.test.tsx:38-47`, `stage-strip.test.tsx:28-37`, `pick.test.tsx:39-48`, `piece.test.tsx:48-57` |
| Telemetry recorder (a sink literal and an events array) | `capture.test.tsx:49-56`, `piece.test.tsx:65-75`, `StepSheet.test.tsx:69-79`, `PlanSheet.test.tsx:23` |
| Seeded pieces (`firedPiece` and similar) | `AddCombos.test.tsx:91-120`, `ComboSheet.test.tsx:77` |
| UI helpers (`stageBtn`, upload then "Use photo", `addGlaze`) | `capture.test.tsx:64-75, 362`, `stage-strip.test.tsx:43-55`, `pick.test.tsx:118-126`, `piece.test.tsx:88`, `glazes.test.tsx:54` |
| `SAVE_ERROR` redefined | `piece.test.tsx:399` (imported in `capture.test.tsx:3`) |
| Worker: `addUser`, the R2 stream shim, hash and JPEG helpers | `worker/sync.test.ts:27-35`, `photos.test.ts:22-51`, `cleanup.test.ts:30-59` |

Tests that would pass with the code broken:

| Test | Problem |
|---|---|
| `src/capture/capture.test.tsx:154-164` | Asserts the New piece toggle is hidden after clicking Use photo, when the screen that would show it is already gone. Reads the piece count before any create could land. |
| `capture.test.tsx:193-200`, `stage-strip.test.tsx:253-265` | A "nothing happened" assertion after a fixed 50 ms sleep. |
| `src/routes/piece.test.tsx:982-990` | Advances fake timers when nothing is scheduled, so it shows only that no event fired at mount. |
| `src/db/ops.test.ts:172-176` | Asserts only that a closure is a function. The real check is a `@ts-expect-error`, which the test runner doesn't evaluate. |
| `src/db/ops.test.ts:285-290` | Checks "filtered queries exclude it" with a filter written inside the test. |

## Goals

1. One place for row builders, one for a processed photo, one for resetting the app database,
   one for recording telemetry, one for seeding common pieces.
2. Every test file that redefines one of these uses the shared one.
3. The six tests above can fail.
4. The worker tests share their setup helpers through the existing harness.

## Non-goals

- No production code changes. Not one line under `src/` or `worker/` outside test files and
  the `test/` folders.
- No test is deleted, and no assertion changes, except in the six tests being fixed.
- Moving coverage out of the big route tests into unit tests.
- Regrouping `src/backup/import.test.ts` or splitting long test files.
- Removing class-name assertions, spies on Dexie methods, or assertions on the capture store.
- The `vi.mock('../photos/process', …)` line stays in each file that needs it. Module mocks
  are hoisted per file and can't be shared by import.

## Anti-goals

- A shared builder must not hide what a test depends on. A test that cares about a field
  passes it. Builders fill in only what the type requires.
- No fixture file that every test imports and that seeds a world. Each test still sets up what
  it needs.
- The suite must not get slower.

## Approaches

- **A. Plain builder functions in `src/test/` (recommended).** Functions that return a valid
  row from an id and optional overrides, plus a few setup helpers. No new dependency. Matches
  what each file already does locally.
- **B. A factory library (fishery, or similar).** Sequences and traits for free, but a new
  dependency and a new vocabulary for about ten small builders.
- **C. Leave the builders and fix only the six weak tests.** The smallest change, but the next
  required field still costs a dozen edits.

## Design

### New files in `src/test/`

**`rows.ts`**: pure builders, no database access.

- `T1`, `T2`, `T3`: the fixed ISO times the sync tests use.
- `pieceRow(id, extra?)`, `entryRow(id, pieceId, stage, extra?)`,
  `layerRow(id, entryId, pieceId, glazeId, extra?)`, `glazeRow(id, name, extra?)`,
  `comboRow(layers, extra?)`, `clayRow(id, name, extra?)`, `photoRow(id, hash, extra?)`.
- Every builder takes ids first, in one fixed order, and `extra` last. The flipped-argument
  `app` builders both become `layerRow`.
- Each returns exactly the fields its type requires plus `extra`. Defaults that some files
  add today (for example `dips: 3, method: 'dip'` in `combos.test.ts`) are passed by those
  tests, not baked in.

**`photos.ts`**:

- `processedPhoto(tag?)`: a `ProcessedImage` with distinct blobs and a hash derived from the
  tag. With no tag it returns the values the capture tests use today.
- `photoFile()`: the `File` that tests upload.

**`appDb.ts`**:

- `resetAppDb()`: deletes and reopens the app database, runs `ensureDefaults`, and stubs
  `URL.createObjectURL` and `revokeObjectURL`. Called from a file's own `beforeEach`.

**`events.ts`**:

- `recordEvents()`: installs a telemetry sink and returns the array of `[name, props]` it
  fills, plus a small `named(name)` filter. The caller's `afterEach` still clears the sink.

**`seed.ts`**: database seeding through the real operations (`createPiece`, `addStageEntry`
and so on), so seeded data is what the app would write.

- `seedPiece({ stage, photo?, glazes? })` and a `seedFiredPiece` shortcut, replacing the
  local `firedPiece` helpers.
- `seedGlaze(name, extra?)`, replacing the local `addGlaze` helpers.

**`ui.ts`** (only if at least three files share a helper after the move): `stageButton(name)`
and `uploadAndUsePhoto()`.

### Worker

`addUser`, the R2 stream shim and the hash and JPEG helpers move into
`worker/test/harness.ts` (or a file beside it) and the three test files import them.

The worker tests keep their own record builders for now. The review bug-fix PR types those
with the shared server-field types; whichever PR lands second adapts.

### Converting the files

One test file per commit. For each: replace the local helper with the shared one, run that
file, and confirm the same number of tests pass. Where a local builder had different
defaults, pass them explicitly so the test's data is byte-for-byte what it was.

Files whose local builder is used once, or differs in a way that makes the shared one
awkward, keep their own. The goal is to remove copies, not to force every test through one
helper.

### The six tests

| Test | Fix |
|---|---|
| `capture.test.tsx:154-164` | Assert the toggle is absent while Review is still showing, before the click. After the click, wait for the next screen, then assert the piece count. |
| `capture.test.tsx:193-200`, `stage-strip.test.tsx:253-265` | Wait for a positive sign that the action finished (the next screen, or the router's location), then assert what didn't happen. |
| `piece.test.tsx:982-990` | Assert on what the test's name claims. If nothing is ever scheduled in that case, rename the test to say what it shows. |
| `ops.test.ts:172-176` | Delete the runtime assertion and keep the type check where `pnpm typecheck` covers it, or replace it with a real runtime check of the same rule. |
| `ops.test.ts:285-290` | Assert through a real query (`buildPieceViews` or the function the app uses), not a filter written in the test. |

If fixing one of these exposes a real bug, stop and report it. The fix for the bug is not
part of this PR.

## How it is checked

- `pnpm test` passes with the same test count as before, plus or minus only the six.
- Coverage does not drop.
- `pnpm lint` and `pnpm typecheck` are clean.
- `git diff --stat` shows only test files and files under `src/test/` and `worker/test/`.

