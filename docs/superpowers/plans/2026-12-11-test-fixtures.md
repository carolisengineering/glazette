# Shared Test Fixtures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the row builders, fake photo, database reset, telemetry recorder and seeding helpers that test files redefine into shared modules, and make six tests that cannot fail able to fail.

**Architecture:** Plain functions in `src/test/` (and `worker/test/harness.ts` for the worker). Each test file swaps its local copy for the shared one, one file per commit. Where a file's local helper had its own defaults, the file keeps a one-line wrapper that passes those defaults, so the data each test builds is unchanged.

**Tech Stack:** TypeScript, Vitest 4 (jsdom for the app, node for the worker), Testing Library, Dexie with fake-indexeddb, TanStack Router memory history.

**Spec:** `docs/superpowers/specs/2026-12-11-test-fixtures-design.md`

## Global Constraints

- **Start only after the `review-bug-fixes` branch has merged.** It edits `import.test.ts`, `transfer.test.ts`, `records.test.ts`, `engine.test.ts`, `useSync.test.ts` and the worker tests. Branch from the main that contains it.
- Branch `test-fixtures`, worktree `.claude/worktrees/test-fixtures`. Run `pnpm test`, `pnpm lint` and `pnpm typecheck` from inside the worktree; from the main checkout the test runner also scans other worktrees.
- No production code changes. `git diff --stat main` may list only `*.test.ts`, `*.test.tsx`, files under `src/test/` and files under `worker/test/`.
- No test is deleted. No assertion changes, except in the six tests of Task 9.
- This plan names tests and helpers, not line numbers: the files have moved since the spec was written.
- A shared builder fills in only what the row type requires. A test that depends on a field passes it.
- The `vi.mock('../photos/process', …)` and `vi.mock('../components/PhotoImg', …)` blocks stay in each file.
- No new dependencies.
- American spelling. Commit messages follow the repo style (`test(fixtures): …`) and end with the session's `Co-Authored-By` line.
- One test file per commit. After each file: run that file and confirm the same number of tests pass as before the change.

## Deviations from the spec (Claude's calls)

- **No generic `seedPiece`.** The spec lists `seedPiece({ stage, photo?, glazes? })`. The two `firedPiece` helpers it would replace write rows directly with fixed dates; rebuilding them on the real operations would change the rows those tests run against. `seedFiredPiece` keeps the direct writes, and no other caller needs `seedPiece`.
- **`seedGlaze` writes the row directly** (`db.glazes.add`), as every local `addGlaze` does today, and returns the `Glaze` it wrote.
- **`recordEvents()` returns the array itself**, since every caller today does `const events = captureEvents()`. The name filter is a separate function, `eventsNamed`.
- **`resetAppDb` takes `{ defaults: false }`** for the files that reset without `ensureDefaults`, and the object-URL stub is also exported on its own as `stubObjectUrls` for files with a custom stub.

## Review Focus

These are the ways this refactor is most likely to go wrong without any test failing. Each is pinned in the task named.

1. **A shared default replaces a local one and a test now passes for a different reason.** Expected: every converted test builds the same rows as before. Pinned by the wrapper rule in Tasks 2, 3, 5 and 6 and the per-file count check.
2. **`processedPhoto()` hands back a shared Blob.** Tests compare Blob identity (`blob === tiles.blob` in `AddCombos.test.tsx`) and resolve promises with a specific object. Expected: every call returns new Blobs. Pinned in Task 4's test.
3. **A file imports the shared `T1` while its local `T1`, `T2` or `T` had another value.** Expected: a file switches only when its constant equals the shared one. Pinned in Tasks 2 and 3.
4. **`resetAppDb()` runs after a file's custom object-URL stub and overwrites it.** Expected: custom stubs are set after the reset. Pinned in Task 6 (`AddCombos`, `glazes`).
5. **A "fixed" test still cannot fail.** Expected: each of the six fails when the code it names is broken. Pinned by the break-it step in Task 9.

---

### Task 1: Row builders

**Files:**
- Create: `src/test/rows.ts`
- Test: `src/test/rows.test.ts`

**Interfaces:**
- Produces:
  - `T1 = '2026-01-01T00:00:00.000Z'`, `T2 = '2026-02-01T00:00:00.000Z'`, `T3 = '2026-03-01T00:00:00.000Z'`
  - `pieceRow(id: string, extra?: Partial<Piece>): Piece` → `{ id, createdAt: T1, updatedAt: T1, ...extra }`
  - `entryRow(id: string, pieceId: string, stage: Stage, extra?: Partial<StageEntry>): StageEntry` → `{ id, pieceId, stage, ...extra }`
  - `layerRow(id: string, entryId: string, pieceId: string, glazeId: string, extra?: Partial<GlazeApplication>): GlazeApplication` → `{ id, entryId, pieceId, glazeId, order: 0, ...extra }`
  - `glazeRow(id: string, name: string, extra?: Partial<Glaze>): Glaze` → `{ id, name, color: DEFAULT_GLAZE_COLOR, ...extra }` (`DEFAULT_GLAZE_COLOR` from `src/db/seed.ts`)
  - `comboRow(layers: string[], swatchPhotoId: string, extra?: Partial<Combo>): Combo` → `{ id: comboId(layers), layers, swatchPhotoId, ...extra }`
  - `clayRow(id: string, name: string, extra?: Partial<Clay>): Clay` → `{ id, name, ...extra }`
  - `photoRow(id: string, hash: string, extra?: Partial<Photo>): Photo` → `{ id, hash, width: 1, height: 1, takenAt: T1, ...extra }`

- [ ] **Step 1: Record the baseline.** In the worktree run `pnpm test`. Write the "Tests N passed" count into the PR description draft; every later task compares against it.

- [ ] **Step 2: Write the failing test** in `src/test/rows.test.ts`

```ts
test('each builder returns exactly its required fields', () => {
  expect(pieceRow('p')).toEqual({ id: 'p', createdAt: T1, updatedAt: T1 })
  expect(entryRow('e', 'p', 'glazed')).toEqual({ id: 'e', pieceId: 'p', stage: 'glazed' })
  expect(layerRow('a', 'e', 'p', 'g')).toEqual({
    id: 'a', entryId: 'e', pieceId: 'p', glazeId: 'g', order: 0,
  })
  expect(glazeRow('g', 'Celadon')).toEqual({ id: 'g', name: 'Celadon', color: DEFAULT_GLAZE_COLOR })
  expect(comboRow(['g1', 'g2'], 'ph')).toEqual({
    id: comboId(['g1', 'g2']), layers: ['g1', 'g2'], swatchPhotoId: 'ph',
  })
  expect(clayRow('c', 'Porcelain')).toEqual({ id: 'c', name: 'Porcelain' })
  expect(photoRow('ph', 'h')).toEqual({ id: 'ph', hash: 'h', width: 1, height: 1, takenAt: T1 })
})

test('extra overrides a default and adds fields', () => {
  expect(pieceRow('p', { updatedAt: T2, name: 'Mug' })).toEqual({
    id: 'p', createdAt: T1, updatedAt: T2, name: 'Mug',
  })
  expect(layerRow('a', 'e', 'p', 'g', { order: 2, dips: 3 }).order).toBe(2)
})

test('every row passes the row check sync applies', () => {
  expect(isPieceRow(pieceRow('p'))).toBe(true)
  expect(isEntryRow(entryRow('e', 'p', 'thrown'))).toBe(true)
  expect(isLayerRow(layerRow('a', 'e', 'p', 'g'))).toBe(true)
  expect(isGlazeRow(glazeRow('g', 'Celadon'))).toBe(true)
  expect(isClayRow(clayRow('c', 'Porcelain'))).toBe(true)
  expect(isPhotoRow(photoRow('ph', 'a'.repeat(64)))).toBe(true)
})
```

- [ ] **Step 3: Run it.** `pnpm exec vitest run src/test/rows.test.ts`. Expected: FAIL, `rows` module not found.

- [ ] **Step 4: Implement `src/test/rows.ts`** with the signatures above. No database access, no imports beyond row types, `comboId` and `DEFAULT_GLAZE_COLOR`.

- [ ] **Step 5: Run it.** Expected: PASS. If a row check rejects a builder's output, fix the builder's default, not the test.

- [ ] **Step 6: Commit.** `test(fixtures): shared row builders`

---

### Task 2: Use the row builders in the pure-logic tests

**Files (one commit each):**
- Modify: `src/glazes/combos.test.ts`, `src/glazes/pastPieces.test.ts`, `src/glazes/swatch.test.ts`, `src/sync/engine.test.ts`, `src/sync/records.test.ts`

**Interfaces:**
- Consumes: everything Task 1 produces.

**The wrapper rule (applies to every conversion task).** Replace a local builder's body with a call to the shared builder. If the local builder had defaults the shared one lacks, keep the local name as a one-line wrapper that passes them. Call sites and assertions do not change. Examples from these files:

| File | Local helper today | Becomes |
|---|---|---|
| `combos.test.ts` | `glaze(id, name, extra)` with `color: '#fff'` | `glazeRow(id, name, { color: '#fff', ...extra })` |
| `combos.test.ts` | `combo(layers, extra)` with id `` `combo-${layers.join('-')}` `` and `swatchPhotoId: 'p'` | `comboRow(layers, 'p', { id: \`combo-${layers.join('-')}\`, ...extra })` |
| `combos.test.ts` | `piece(id)` with both times `'2026-10-01T00:00:00Z'` | `pieceRow(id, { createdAt: OCT_1, updatedAt: OCT_1 })` with a local `OCT_1` |
| `combos.test.ts` | `apps(pieceId, ids)` with `dips: 3, method: 'dip'` | maps to `layerRow(\`app-${pieceId}-${order}\`, \`e-${pieceId}\`, pieceId, glazeId, { order, dips: 3, method: 'dip' })` |
| `pastPieces.test.ts` | `app(pieceId, entryId, glazeId, order, extra)` | keeps its name and argument order; body calls `layerRow(\`a-${entryId}-${order}\`, entryId, pieceId, glazeId, { order, ...extra })` plus whatever other fields it sets today |
| `swatch.test.ts` | `app(entryId, pieceId, glazeId)` | body calls `layerRow(\`app-${entryId}-${glazeId}\`, entryId, pieceId, glazeId)` |
| `engine.test.ts`, `records.test.ts` | `T1`, `T2`, `T3`, `piece(id, extra)` | import `T1`–`T3`; `piece` becomes `pieceRow` at call sites or a one-line alias |
| `records.test.ts` | `glaze(id, name, extra)` with `color: '#112233', updatedAt: T1` | `glazeRow(id, name, { color: '#112233', updatedAt: T1, ...extra })` |

Read each local builder in full before replacing it; the table shows the pattern, not every field.

- [ ] **Step 1:** For one file, note its passing test count: `pnpm exec vitest run <file>`.
- [ ] **Step 2:** Apply the wrapper rule. Before importing `T1`–`T3`, confirm the file's own constants have exactly the shared values (Review Focus 3).
- [ ] **Step 3:** Run the file. Expected: the same count passes, no assertion edited.
- [ ] **Step 4:** Commit: `test(fixtures): <file> uses the shared row builders`
- [ ] **Step 5:** Repeat Steps 1–4 for each remaining file.

---

### Task 3: Use `photoRow` in the sync, backup and data tests

**Files (one commit each):**
- Modify: `src/db/putBack.test.ts`, `src/db/putBackSwatch.test.ts`, `src/sync/settlePhotos.test.ts`, `src/sync/deleted.test.ts`, `src/sync/droppedPhotos.test.ts`, `src/sync/photoMerge.test.ts`, `src/sync/track.test.ts`, `src/sync/useWaiting.test.ts`, `src/sync/useSync.test.ts`, `src/account/RecentlyDeleted.test.tsx`, `src/backup/import.test.ts`

**Interfaces:**
- Consumes: `photoRow`, `T1`–`T3` from Task 1.

Each of these files defines `photo(id, extra)` (or `waitingPhoto`, `photoMeta`) as `{ id, hash, width: 1, height: 1, takenAt, ...extra }` with its own hash and time. Apply the wrapper rule:

- `photo(id, extra)` → `photoRow(id, HASH, { takenAt: <the file's time>, ...<the file's other defaults>, ...extra })`. Leave out `takenAt` only when the file's value is the shared `T1`.
- `putBackSwatch.test.ts`'s `photo(id, n, extra)` keeps its three arguments and its `swatch`, `updatedAt` and `blob` defaults.
- `useSync.test.ts`'s `waitingPhoto` keeps `needsDownload: 1` and its own `takenAt`.
- `import.test.ts`: `photoMeta(id, hash)` becomes `photoRow(id, hash, { width: 10, height: 20, takenAt: '2026-11-01T10:00:00.000Z' })`. Its local `photoRow(id, hash, deletedAt?)` is renamed `photoWithBytes` so it does not shadow the import; call sites follow.
- The async builders in `src/sync/transfer.test.ts` (`withBytes`, `withoutBytes`, `stored`) hash real bytes and write to the database. They stay as they are.

- [ ] **Step 1–4 per file:** as in Task 2 (count, convert, run, commit `test(fixtures): <file> uses photoRow`).

---

### Task 4: Photo, database reset and telemetry helpers

**Files:**
- Create: `src/test/photos.ts`, `src/test/appDb.ts`, `src/test/events.ts`
- Test: `src/test/helpers.test.ts`

**Interfaces:**
- Produces:
  - `processedPhoto(tag?: string, extra?: Partial<ProcessedImage>): ProcessedImage`
    - with no tag: `blob` of `'full'`, `thumb` of `'thumb'`, `hash: 'hash-1'`
    - with a tag: `blob` of `tag`, `thumb` of `` `t${tag}` ``, `hash: \`hash-${tag}\``
    - always: both Blobs typed `image/jpeg`, `width: 800`, `height: 600`, `takenAt: '2026-10-30T09:00:00.000Z'`, then `...extra`
    - new Blob objects on every call
  - `photoFile(name = 'pot.jpg'): File` → `new File(['x'], name, { type: 'image/jpeg' })`
  - `resetAppDb(options?: { defaults?: boolean }): Promise<void>`: `db.delete()`, `db.open()`, `ensureDefaults()` unless `defaults === false`, then `stubObjectUrls()`
  - `stubObjectUrls(make?: (blob: Blob) => string): void`: sets `URL.createObjectURL = vi.fn(make ?? (() => \`blob:${crypto.randomUUID()}\`))` and `URL.revokeObjectURL = vi.fn()`
  - `type RecordedEvent = [string, Record<string, unknown>]`
  - `recordEvents(): RecordedEvent[]`: installs a sink with `setSinkForTests` whose `capture` pushes `[name, props]`; the other four sink methods do nothing. Returns the array. The caller's `afterEach` still calls `setSinkForTests(undefined)`.
  - `eventsNamed(events: RecordedEvent[], name: string): RecordedEvent[]`

- [ ] **Step 1: Write the failing test** in `src/test/helpers.test.ts`

```ts
afterEach(() => setSinkForTests(undefined))

test('processedPhoto with no tag is the capture tests photo', () => {
  const p = processedPhoto()
  expect(p).toMatchObject({
    hash: 'hash-1', width: 800, height: 600, takenAt: '2026-10-30T09:00:00.000Z',
  })
  expect(p.blob.type).toBe('image/jpeg')
  expect(p.blob.size).toBe(4) // 'full'
})

test('processedPhoto with a tag derives its hash, and extra overrides', () => {
  expect(processedPhoto('fired').hash).toBe('hash-fired')
  expect(processedPhoto('x', { width: 10 }).width).toBe(10)
})

test('processedPhoto never shares a Blob between calls', () => {
  expect(processedPhoto().blob).not.toBe(processedPhoto().blob)
  expect(processedPhoto('a').thumb).not.toBe(processedPhoto('a').thumb)
})

test('resetAppDb empties the database and seeds defaults', async () => {
  await resetAppDb()
  await db.pieces.add(pieceRow('p'))
  await resetAppDb()
  expect(await db.pieces.count()).toBe(0)
  expect(await db.settings.get('app')).toBeDefined()
  expect(URL.createObjectURL(new Blob(['x']))).toMatch(/^blob:/)
})

test('resetAppDb can skip the defaults', async () => {
  await resetAppDb({ defaults: false })
  expect(await db.settings.count()).toBe(0)
})

test('stubObjectUrls takes a custom url', () => {
  stubObjectUrls(() => 'blob:preview')
  expect(URL.createObjectURL(new Blob(['x']))).toBe('blob:preview')
})

test('recordEvents collects tracked events by name', () => {
  const events = recordEvents()
  track('piece_deleted', {})
  track('put_back', { kind: 'piece' })
  expect(events.map(([n]) => n)).toEqual(['piece_deleted', 'put_back'])
  expect(eventsNamed(events, 'put_back')).toEqual([['put_back', { kind: 'piece' }]])
})
```

The two event names in the last test are placeholders: use two real names from the telemetry event list, with props that type-check.

- [ ] **Step 2: Run it.** `pnpm exec vitest run src/test/helpers.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** the three files with the signatures above.
- [ ] **Step 4: Run it.** Expected: PASS. If `track` needs telemetry started before the sink receives events, do in the test what `src/db/ops.test.ts` does today before its `captureEvents()` assertions; do not change `telemetry.ts`.
- [ ] **Step 5: Commit.** `test(fixtures): shared photo, database reset and telemetry helpers`

---

### Task 5: Convert the capture tests

**Files:**
- Create: `src/test/ui.ts`
- Modify (one commit each): `src/capture/capture.test.tsx`, `src/capture/stage-strip.test.tsx`, `src/capture/pick.test.tsx`, `src/capture/store.test.ts`

**Interfaces:**
- Consumes: `processedPhoto`, `photoFile`, `resetAppDb`, `recordEvents`, `eventsNamed` from Task 4.
- Produces (in `src/test/ui.ts`):
  - `choosePhoto(file: File = photoFile()): Promise<void>`: uploads to the element with test id `capture-input`
  - `uploadAndUsePhoto(file?: File): Promise<void>`: `choosePhoto`, then clicks the button named `Use photo`
  - `stageButton(name: string): HTMLElement`: `screen.getByRole('button', { name: new RegExp(\`^${name}\`) })`

Per file:

- `capture.test.tsx`: `processed` becomes `const processed = processedPhoto()` (keep the name: tests resolve promises with it). The `beforeEach` trio and URL stubs become `await resetAppDb()`. The sink literal becomes `events = recordEvents()`. `pieceLogged` uses `eventsNamed`. `chooseFile` becomes `choosePhoto`. `stageBtn` becomes `stageButton`. The capture-store reset, the `processImage` mock setup and `clickSpy` stay.
- `stage-strip.test.tsx`: `processed`, the reset and `stageBtn` as above. `openStrip` keeps its name and its `renderRoute`, and calls `uploadAndUsePhoto(photoFile('a.jpg'))`.
- `pick.test.tsx`: `processed` and the reset as above. `useUpdatePhoto` becomes `uploadAndUsePhoto(photoFile('a.jpg'))`. `seed(name, updatedAt, clayName?)` stays.
- `store.test.ts`: its `photo` literal is 10×10 with hash `'h'` and untyped Blobs. Replace with `processedPhoto('h', { hash: 'h', width: 10, height: 10, takenAt: '2026-11-01T10:00:00.000Z' })` only if every assertion still passes unchanged; otherwise leave the file alone and say so in the PR description.

- [ ] **Step 1:** Write `src/test/ui.ts`.
- [ ] **Step 2–5 per file:** count, convert, run, commit (`test(fixtures): <file> uses the shared helpers`). The first commit includes `ui.ts`.

---

### Task 6: Seeding helpers, and the piece, glaze and route tests

**Files:**
- Create: `src/test/seed.ts`
- Modify (one commit each): `src/glazes/AddCombos.test.tsx`, `src/glazes/ComboSheet.test.tsx`, `src/piece/StepSheet.test.tsx`, `src/piece/PlanSheet.test.tsx`, `src/routes/piece.test.tsx`, `src/routes/glazes.test.tsx`, `src/routes/shelf.test.tsx`, `src/db/ops.test.ts`, `src/db/stepEdits.test.ts`, `src/photos/processPickedPhoto.test.ts`, `src/sync/useSync.test.ts`

**Interfaces:**
- Consumes: Task 4's helpers.
- Produces (in `src/test/seed.ts`):
  - `seedGlaze(name: string, extra?: Partial<Glaze>): Promise<Glaze>`: adds `{ id: newId(), name, color: '#D8C7A6', ...extra }` with `db.glazes.add` and returns that object
  - `seedFiredPiece(layers: string[], photo: ProcessedImage): Promise<string>`: the body of today's `firedPiece` in `AddCombos.test.tsx` (a piece, a Glazed step dated `'2026-10-01'`, one layer per glaze in order, the photo stored with `storePhoto`, a Fired step dated `'2026-10-10'` showing it). Returns the photo's id.

Before writing `seedFiredPiece`, diff the two `firedPiece` bodies (`AddCombos.test.tsx`, `ComboSheet.test.tsx`). If they differ in anything but the default tag, stop and report the difference rather than pick one.

Per file:

- `AddCombos.test.tsx`, `ComboSheet.test.tsx`: `photo(tag)` becomes a one-line wrapper over `processedPhoto(tag, { width: 4000, height: 3000, takenAt: new Date().toISOString() })`. `addGlaze` becomes `seedGlaze` (`AddCombos` takes `.id`; `ComboSheet` uses the object). `firedPiece(layers, tag)` becomes `seedFiredPiece(layers, photo(tag))`. The reset becomes `await resetAppDb()` **followed by** the file's own stub: `stubObjectUrls((blob) => (blob === tiles.blob ? 'blob:tiles' : 'blob:preview'))` in `AddCombos`, `stubObjectUrls(() => 'blob:preview')` in `ComboSheet` (Review Focus 4).
- `StepSheet.test.tsx`: `picked` becomes `processedPhoto('new', { width: 10, height: 10, takenAt: '2026-11-04T10:00:00.000Z' })`; check its thumb text was `'tnew'`, which the tag gives. `photo(tag)` wraps `processedPhoto` with `width: 10, height: 10, takenAt: '2026-10-21T12:00:00.000Z'`. Reset and `captureEvents` → `resetAppDb`, `recordEvents`.
- `PlanSheet.test.tsx`: reset → `resetAppDb()`. Its `captureEvents` records names only (`string[]`) and its assertions compare against names, so it stays.
- `routes/piece.test.tsx`: `picked` and `photo(tag)` as in `StepSheet` but with `takenAt: new Date().toISOString()` for `photo`. Reset, `captureEvents` → shared. `addGlaze(name, cone?)` → `(await seedGlaze(name, { cone })).id`. Its `firedPiece()` and `glazedPiece()` use the real operations with specific names and dates; they stay. The local `SAVE_ERROR` string stays: it checks the copy.
- `routes/glazes.test.tsx`: `photo(tag)` wrapper (10×10, now), `addGlaze(name, extra)` → `(await seedGlaze(name, extra)).id`, reset → `resetAppDb()` followed by `stubObjectUrls(() => 'blob:preview')`. `glazedPiece` stays.
- `routes/shelf.test.tsx`: the two inline sink literals (in "reports startup once" and "reports no startup when the page first loaded on another screen") → `const events = recordEvents()`. Reset → `resetAppDb` with whatever defaults setting matches today's `beforeEach`.
- `db/ops.test.ts`: `captureEvents` → `recordEvents`. Reset → `resetAppDb({ defaults: false })`. `photo(hash)` → wrapper over `processedPhoto` only if its untyped Blobs and 10×20 size can be passed without any assertion changing; otherwise it stays.
- `db/stepEdits.test.ts`: `photo(hash)` and reset, on the same condition.
- `photos/processPickedPhoto.test.ts`, `sync/useSync.test.ts`: `captureEvents` → `recordEvents`.

- [ ] **Step 1:** Write `src/test/seed.ts`.
- [ ] **Step 2–5 per file:** count, convert, run, commit.

---

### Task 7: The remaining database resets

**Files (one commit for the group, since each is a two-line change):**
- Modify: every app test file whose `beforeEach` resets the shared `db` with `await db.delete()` then `await db.open()` and that Tasks 5 and 6 did not already convert. Find them with `grep -rln "await db.delete()" src --include='*.test.ts' --include='*.test.tsx'`.

**Interfaces:**
- Consumes: `resetAppDb` from Task 4.

Rules:

- `delete`, `open`, `ensureDefaults` → `await resetAppDb()`.
- `delete`, `open` only → `await resetAppDb({ defaults: false })`.
- A file that sets its own object-URL stub calls `stubObjectUrls(...)` after the reset.
- Leave alone: files that create their own `GlazetteDB` instance (`engine`, `records`, `transfer` and similar), `src/db/db.test.ts` and `src/db/upgrade.test.ts` (opening the database is what they test), and any file where the delete is inside a single test rather than `beforeEach`.

- [ ] **Step 1:** List the files and sort each into one of the three rules or "leave alone".
- [ ] **Step 2:** Convert them.
- [ ] **Step 3:** Run `pnpm test`. Expected: the baseline count from Task 1 plus the tests Tasks 1 and 4 added.
- [ ] **Step 4:** Commit: `test(fixtures): tests reset the app database through resetAppDb`

---

### Task 8: Worker test helpers

**Files:**
- Modify: `worker/test/harness.ts`, `worker/sync.test.ts`, `worker/photos.test.ts`, `worker/cleanup.test.ts`

**Interfaces:**
- Produces (in `worker/test/harness.ts`):
  - `addUser(env: Env, id: string, email: string): Promise<string>`: inserts the user row, creates a session with `createSession`, returns the token
  - `sessionCookie(token: string): string` → `` `__Host-session_token=${token}` ``
  - `bufferedBucket(bucket: R2Bucket): R2Bucket`: the shim from `cleanup.test.ts` (reads a `ReadableStream` body into bytes before `put`; passes `get`, `head` and `delete` through). Keep its comment about Node request bodies.
  - `sha(bytes: Uint8Array): string`: hex SHA-256
  - `jpegBytes(seed: number, length = 64): Uint8Array`: the bytes `photos.test.ts` calls `photo` and `cleanup.test.ts` calls `jpeg`

Per file:

- `sync.test.ts`: its `addUser` returns a token already; use the shared one and `sessionCookie`.
- `photos.test.ts`: `addUser` → `sessionCookie(await addUser(env, …))`; the inline bucket shim → `env = { ...env, PHOTOS: bufferedBucket(env.PHOTOS) }`; `sha` and `photo` → `sha`, `jpegBytes` (keep `photo` as a local alias if that avoids touching call sites).
- `cleanup.test.ts`: the same, keeping its `bucket = env.PHOTOS` handle to the real bucket.
- Record builders in these files stay.

- [ ] **Step 1:** Note the passing count: `pnpm exec vitest run worker`.
- [ ] **Step 2:** Add the helpers to the harness.
- [ ] **Step 3:** Convert the three files, one commit each, running `pnpm exec vitest run <file>` after each. Expected: the same count.

---

### Task 9: The six tests that cannot fail

**Files:**
- Modify: `src/capture/capture.test.tsx`, `src/capture/stage-strip.test.tsx`, `src/routes/piece.test.tsx`, `src/db/ops.test.ts`

For each test below: make the change, run the test (PASS), then **break the named code by hand, run the test and see it FAIL, and restore the code** (`git checkout -- <source file>`). Do not commit the break. If a rewritten test fails against unbroken code, that is a real bug: stop and report it. Fixing it is not part of this plan.

- [ ] **Step 1: `capture.test.tsx`, "with a pieceId the toggle is hidden and Use photo creates no piece".** Assert the toggle while Review is showing, and the count after the next screen appears:

```ts
renderRoute('/capture?pieceId=abc')
await choosePhoto()
const use = await screen.findByRole('button', { name: 'Use photo' })
expect(screen.queryByRole('button', { name: 'New piece' })).not.toBeInTheDocument()
await userEvent.click(use)
expect(await screen.findByText("This piece isn't on your shelf anymore.")).toBeVisible()
expect(await db.pieces.count()).toBe(0)
```

Break to see it fail: in `src/capture/Review.tsx` (or wherever the mode toggle is hidden for a `pieceId`), show the toggle always.

- [ ] **Step 2: `capture.test.tsx`, "Done on the new-piece sheet replaces the capture entry, so Back does not return to it".** Replace the `history.back()`, the 50 ms sleep and the negative assertion with:

```ts
await waitFor(() => expect(router.state.location.pathname).toBe('/'))
expect(router.history.canGoBack()).toBe(false)
```

Break: remove `replace: true` from the Done navigation in `src/routes/capture.tsx`.

- [ ] **Step 3: `stage-strip.test.tsx`, "Back after saving does not return to the capture screen".** The same replacement after the wait for `/piece/${id}`. Break: remove `replace: true` from the save navigation in `src/capture/StageStrip.tsx`.

If `canGoBack()` is true in the unbroken app because the memory history starts with more than one entry, assert `router.history.length` is unchanged from its value before the save instead, and say so in the PR description.

- [ ] **Step 4: `routes/piece.test.tsx`, "piece_opened is not sent when the hero photo never loads".** Drop the fake timers. Wait for the photo to mount, never report it shown, leave the screen, then assert:

```ts
const events = recordEvents()
const id = await createPiece({ name: 'Stuck', photo: photo('x') })
const router = renderRoute(`/piece/${id}`)
await screen.findByRole('heading', { name: 'Stuck' })
await waitFor(() => expect(shown.length).toBeGreaterThan(0))
await act(() => router.navigate({ to: '/' }))
expect(eventsNamed(events, 'piece_opened')).toEqual([])
```

Break: in `src/routes/piece.tsx`, send `piece_opened` from the open-time effect's cleanup.

- [ ] **Step 5: `db/ops.test.ts`, "the generic soft delete takes no glazes: deleteGlaze also releases the swatch".** `pnpm typecheck` covers test files, so the `@ts-expect-error` is the real check; the runtime assertion proves nothing. Replace the body with a type assertion and say where it is checked:

```ts
// Checked by `pnpm typecheck`, not at run time.
expectTypeOf(softDelete).parameter(0).toEqualTypeOf<'pieces' | 'entries' | 'clays'>()
```

Break: add `'glazes'` to `softDelete`'s table union in `src/db/ops.ts` and run `pnpm typecheck`. Expected: a type error in this test.

- [ ] **Step 6: `db/ops.test.ts`, "softDelete sets deletedAt and filtered queries exclude it".** Assert through the function the shelf uses:

```ts
const id = await createPiece({ name: 'Gone' })
await softDelete('pieces', id)
expect((await db.pieces.get(id))?.deletedAt).toBeTruthy()
const views = buildPieceViews(
  await db.pieces.toArray(),
  await db.entries.toArray(),
  await db.glazeApps.toArray(),
  await db.glazes.toArray(),
  await db.clays.toArray(),
)
expect(views.map((v) => v.id)).not.toContain(id)
```

Break: remove the deleted-piece filter in `buildPieceViews` (`src/db/queries.ts`).

- [ ] **Step 7: Commit** each test separately: `test: <test name, shortened> can fail`.

The other fixed 50 ms sleeps in `capture.test.tsx` and `GlazeRows.test.tsx` are outside the spec's six. Leave them and list them in the PR description as follow-up.

---

### Task 10: Final check

- [ ] **Step 1:** `pnpm test`. Expected: baseline count plus the tests added in Tasks 1 and 4. The six rewritten tests still count as six.
- [ ] **Step 2:** `pnpm exec vitest run --coverage --coverage.include='src/**' --coverage.include='worker/**' --coverage.include='shared/**'`. Expected: statement coverage not below the figure on main (95.35% at the time of the review; re-measure main first).
- [ ] **Step 3:** `pnpm lint && pnpm typecheck`. Expected: clean.
- [ ] **Step 4:** `git diff --stat main`. Expected: only test files, `src/test/` and `worker/test/`.
- [ ] **Step 5:** `grep -rn "capture: (n, p) => events.push" src` and `grep -rn "function firedPiece\|const stageBtn" src`. Expected: only the files this plan says keep their own (`PlanSheet.test.tsx`'s names-only recorder, `routes/piece.test.tsx`'s `firedPiece`).
- [ ] **Step 6:** Write the PR description per `AGENTS.md`. Under Notable Behavior, list every file that kept a local helper and why, and the follow-up sleeps from Task 9.
