import 'fake-indexeddb/auto'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { EPOCH, RECORD_KINDS, type RecordKind } from '../../shared/syncProtocol'
import { comboId } from '../db/combos'
import { db } from '../db/db'
import { type BackupKey, KIND_SPECS } from '../db/kinds'
import { createPiece, ensureDefaults, softDelete } from '../db/ops'
import { DEFAULT_GLAZE_COLOR } from '../db/seed'
import type { Glaze, Photo, Piece, Settings, StageEntry } from '../db/types'
import { sha256 } from '../photos/hash'
import { createTestPhotoServer } from '../sync/testPhotoServer'
import { onLocalChange, quietly } from '../sync/track'
import { transferPhotos } from '../sync/transfer'
import { lenientBytes } from '../test/bytes'
import { realBlobs } from '../test/realBlobs'
import {
  clayRow,
  entryRow,
  glazeRow,
  layerRow,
  photoRow,
  pieceRow,
  settingsRow,
} from '../test/rows'
import { exportZip as exportStrict } from './export'
import type { BackupJson, PhotoMeta } from './format'
import {
  importZip as importStrict,
  NewerBackupError,
  NotABackupError,
} from './import'

// fake-indexeddb loses the bytes of stored Blobs; a restore of an empty file
// would then look empty, so hand the real ones back.
realBlobs().watch(db)

const exportZip = () => exportStrict(new Date(), lenientBytes)
const importZip = (file: Blob) => importStrict(file, lenientBytes)

// Real photo hashes: 64 lowercase hex characters.
const H1 = 'a1'.repeat(32)
const H2 = 'b2'.repeat(32)

const SETTINGS: Settings = {
  id: 'app',
  defaultClayId: 'c1',
  defaultCone: '10',
  bisqueNote: 'Cone 04',
  firedNote: 'Cone 10 reduction',
  studioName: 'Penguin Foot',
}

function backup(over: Partial<BackupJson> = {}): BackupJson {
  return {
    version: 1,
    exportedAt: '2026-11-05T12:00:00.000Z',
    pieces: [],
    entries: [],
    glazeApps: [],
    glazes: [],
    clays: [],
    settings: null,
    photos: [],
    ...over,
  }
}

/** A zip built by hand, with a JPEG pair for each listed hash. */
function zipOf(json: unknown, imageHashes: string[] = []): Blob {
  const files: Record<string, Uint8Array> = {
    'glazette.json': strToU8(JSON.stringify(json)),
  }
  for (const h of imageHashes) {
    files[`photos/${h}.jpg`] = strToU8(`full-${h}`)
    files[`thumbs/${h}.jpg`] = strToU8(`thumb-${h}`)
  }
  return new Blob([zipSync(files) as BlobPart], { type: 'application/zip' })
}

const photoMeta = (id: string, hash: string): PhotoMeta =>
  photoRow(id, hash, {
    width: 10,
    height: 20,
    takenAt: '2026-11-01T10:00:00.000Z',
  })

const T1 = '2026-11-01T09:00:00.000Z'
const T2 = '2026-11-03T09:00:00.000Z'
const T3 = '2026-11-05T09:00:00.000Z'

const photoWithBytes = (
  id: string,
  hash: string,
  deletedAt?: string,
): Photo => ({
  ...photoMeta(id, hash),
  blob: new Blob(['local'], { type: 'image/jpeg' }),
  thumb: new Blob(['local-t'], { type: 'image/jpeg' }),
  ...(deletedAt ? { deletedAt } : {}),
})

const withoutBytes = (photos: Photo[]) =>
  photos.map(({ blob: _b, thumb: _t, ...meta }) => meta)

/**
 * A row without the sync marks every local write gets (see src/sync/track.ts).
 * Not for pieces: their updatedAt is the app's own.
 */
function unmarked<T extends { dirty?: 1; updatedAt?: string }>(row: T) {
  const { dirty: _dirty, updatedAt: _updatedAt, ...rest } = row
  return rest
}

async function snapshot() {
  const out = {} as Record<BackupKey, Record<string, unknown>[]>
  for (const kind of RECORD_KINDS) {
    const { table, backupKey } = KIND_SPECS[kind]
    const rows = await db.table(table).toArray()
    out[backupKey] =
      table === 'pieces'
        ? rows
        : table === 'photos'
          ? withoutBytes(rows)
          : rows.map(unmarked)
  }
  return out
}

async function clearAll() {
  await Promise.all(db.tables.map((t) => t.clear()))
}

async function seedEverything() {
  await db.pieces.bulkAdd([
    { id: 'p1', name: 'Mug', createdAt: 'a', updatedAt: 'b', clayId: 'c1' },
    { id: 'p2', createdAt: 'a', updatedAt: 'a', deletedAt: 'z' },
  ])
  await db.entries.bulkAdd([
    {
      id: 'e1',
      pieceId: 'p1',
      stage: 'thrown',
      photoId: 'ph1',
      date: '2026-11-01',
    },
    { id: 'e2', pieceId: 'p1', stage: 'trimmed' },
    { id: 'e3', pieceId: 'p1', stage: 'glazed', deletedAt: 'z' },
  ])
  await db.glazeApps.add({
    id: 'ga1',
    entryId: 'e3',
    pieceId: 'p1',
    glazeId: 'gl1',
    order: 0,
    dips: 2,
  })
  await db.glazes.add({ id: 'gl1', name: 'Celadon', color: '#9dbbaa' })
  await db.clays.add({ id: 'c1', name: 'Buff' })
  await db.settings.add({ ...SETTINGS }) // a copy: writes mark the object they are given
  await db.photos.bulkAdd([
    { ...photoWithBytes('ph1', H1), needsUpload: 1 },
    { ...photoWithBytes('ph2', H2, '2026-11-03'), needsUpload: 1 },
  ])
}

beforeEach(clearAll)
afterEach(() => {
  vi.restoreAllMocks()
})

test('import into an empty database restores every table and photo', async () => {
  await seedEverything()
  const before = await snapshot()
  const zip = await exportZip()
  await clearAll()

  const result = await importZip(zip)

  // 2 pieces + 3 steps + 1 layer + 1 glaze + 1 clay + 2 photos + settings
  expect(result).toMatchObject({ added: 11, updated: 0 })
  const after = await snapshot()
  for (const key of Object.keys(before) as (keyof typeof before)[]) {
    expect(after[key]).toEqual(before[key])
  }
  const h1 = await db.photoBytes.get(H1)
  expect(h1?.blob).toBeDefined()
  expect(h1?.thumb).toBeDefined()
})

test('importing the same zip twice adds nothing the second time', async () => {
  await seedEverything()
  const zip = await exportZip()
  await clearAll()
  await importZip(zip)
  expect(await importZip(zip)).toMatchObject({ added: 0, updated: 0 })
})

test('restore on a fresh install brings back the studio name and default clay', async () => {
  await ensureDefaults()
  const zip = zipOf(
    backup({ clays: [{ id: 'c1', name: 'Buff' }], settings: SETTINGS }),
  )

  const result = await importZip(zip)

  expect(unmarked((await db.settings.get('app')) as Settings)).toEqual(SETTINGS)
  expect(result).toMatchObject({ added: 1, updated: 1 }) // the clay; the settings
})

test('a default clay the backup does not contain keeps the current one', async () => {
  await ensureDefaults()
  const current = await db.settings.get('app')
  await importZip(
    zipOf(backup({ settings: { ...SETTINGS, defaultClayId: 'missing' } })),
  )
  const after = await db.settings.get('app')
  expect(after?.defaultClayId).toBe(current?.defaultClayId)
  expect(after?.studioName).toBe('Penguin Foot')
})

test('a photo already stored under another id is reused and steps are rewritten', async () => {
  await db.photos.add(photoWithBytes('local-ph', H1))
  const zip = zipOf(
    backup({
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
      photos: [photoMeta('ph1', H1)],
    }),
    [H1],
  )

  const result = await importZip(zip)

  expect((await db.entries.get('e1'))?.photoId).toBe('local-ph')
  expect(await db.photos.get('ph1')).toBeUndefined()
  expect(await db.photos.count()).toBe(1)
  expect(result).toMatchObject({ added: 1, updated: 0 })
})

test('a reused photo that was deleted here comes back for a live incoming step', async () => {
  await db.photos.add(photoWithBytes('local-ph', H1, '2026-11-03'))
  const zip = zipOf(
    backup({
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
      photos: [photoMeta('ph1', H1)],
    }),
    [H1],
  )

  const result = await importZip(zip)

  expect((await db.photos.get('local-ph'))?.deletedAt).toBeUndefined()
  expect(result).toMatchObject({ added: 1, updated: 1 })
})

test('a restored step brings back its photo even when the delete is dated ahead', async () => {
  const FUTURE = '2099-01-01T00:00:00.000Z'
  await db.photos.add({
    ...photoWithBytes('ph1', H1, FUTURE),
    updatedAt: FUTURE,
  })
  await importZip(
    zipOf(
      backup({
        entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
        photos: [photoMeta('ph1', H1)],
      }),
      [H1],
    ),
  )

  const row = await db.photos.get('ph1')
  expect(row?.deletedAt).toBeUndefined()
  expect((row?.updatedAt ?? '') > FUTURE).toBe(true)
})

test('a reused photo that comes back forgets where it was', async () => {
  await db.photos.add({
    ...photoWithBytes('local-ph', H1, '2026-11-03'),
    lastPieceId: 'p0',
    lastEntryId: 'e0',
    lastStage: 'glazed',
  })
  await importZip(
    zipOf(
      backup({
        entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
        photos: [photoMeta('ph1', H1)],
      }),
      [H1],
    ),
  )

  const row = await db.photos.get('local-ph')
  expect(row?.deletedAt).toBeUndefined()
  expect(row?.lastPieceId).toBeUndefined()
  expect(row?.lastEntryId).toBeUndefined()
  expect(row?.lastStage).toBeUndefined()
})

test('an incoming photo whose id is taken by a different photo gets a new id', async () => {
  await db.photos.add(photoWithBytes('ph1', 'other-hash'))
  const zip = zipOf(
    backup({
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
      photos: [photoMeta('ph1', H1)],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.photos.get('ph1'))?.hash).toBe('other-hash')
  const photoId = (await db.entries.get('e1'))?.photoId
  expect(photoId).not.toBe('ph1')
  expect((await db.photos.get(photoId as string))?.hash).toBe(H1)
})

test('two photos with one hash in the zip become one row', async () => {
  const zip = zipOf(
    backup({
      entries: [
        { id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' },
        { id: 'e2', pieceId: 'p1', stage: 'trimmed', photoId: 'ph2' },
      ],
      photos: [photoMeta('ph1', H1), photoMeta('ph2', H1)],
    }),
    [H1],
  )

  const result = await importZip(zip)

  expect(await db.photos.count()).toBe(1)
  expect((await db.entries.get('e2'))?.photoId).toBe('ph1')
  expect(result).toMatchObject({ added: 3, updated: 0 })
})

test('a photo whose image is not in the zip is added with details, waiting to download', async () => {
  const zip = zipOf(
    backup({
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
      photos: [photoMeta('ph1', H1)],
    }),
    [],
  )

  const result = await importZip(zip)

  const row = await db.photos.get('ph1')
  expect(row).toMatchObject({
    id: 'ph1',
    hash: H1,
    width: 10,
    height: 20,
    updatedAt: EPOCH,
    dirty: 1,
    needsDownload: 1,
  })
  expect(row).not.toHaveProperty('needsUpload')
  expect(await db.photoBytes.count()).toBe(0)
  expect((await db.entries.get('e1'))?.photoId).toBe('ph1')
  // The step and the photo.
  expect(result).toMatchObject({ added: 2, updated: 0 })
})

test('a photo added without its image gets it on the next download', async () => {
  const blob = new Blob(['clay one'], { type: 'image/jpeg' })
  const hash = await sha256(blob)
  const server = createTestPhotoServer()
  await server.upload(hash, 'full', blob, hash)
  await server.upload(hash, 'thumb', blob, hash)
  await importZip(
    zipOf(
      backup({
        entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
        photos: [photoMeta('ph1', hash)],
      }),
    ),
  )

  expect(await transferPhotos(db, server)).toBe('done')

  expect((await db.entries.get('e1'))?.photoId).toBe('ph1')
  expect(await db.photoBytes.get(hash)).toBeDefined()
  expect((await db.photos.get('ph1'))?.needsDownload).toBeUndefined()
})

test('a detail-only photo whose id belongs to another photo here gets a fresh id', async () => {
  await db.photos.add(photoWithBytes('ph1', 'other-hash'))
  await importZip(
    zipOf(
      backup({
        entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
        photos: [photoMeta('ph1', H1)],
      }),
    ),
  )
  const photoId = (await db.entries.get('e1'))?.photoId as string
  expect(photoId).not.toBe('ph1')
  expect(await db.photos.get(photoId)).toMatchObject({
    hash: H1,
    needsDownload: 1,
  })
  expect((await db.photos.get('ph1'))?.hash).toBe('other-hash')
})

test('an empty image file in the zip is not stored', async () => {
  const files = {
    'glazette.json': strToU8(
      JSON.stringify(backup({ photos: [photoMeta('ph1', H1)] })),
    ),
    [`photos/${H1}.jpg`]: new Uint8Array(0),
    [`thumbs/${H1}.jpg`]: strToU8('thumb'),
  }
  await importZip(new Blob([zipSync(files) as BlobPart]))
  expect(await db.photoBytes.count()).toBe(0)
  expect(await db.photos.get('ph1')).toMatchObject({ needsDownload: 1 })
})

test('a photo row whose hash is not a photo hash is not added', async () => {
  const zip = zipOf(backup({ photos: [photoMeta('ph1', 'not-a-hash')] }), [
    'not-a-hash',
  ])
  await expect(importZip(zip)).rejects.toBeInstanceOf(NotABackupError)
  expect(await db.photos.count()).toBe(0)
  expect(await db.photoBytes.count()).toBe(0)
})

test('an undated step and a tombstoned piece round-trip unchanged', async () => {
  await db.pieces.add({
    id: 'p1',
    createdAt: 'a',
    updatedAt: 'b',
    deletedAt: '2026-11-04T00:00:00.000Z',
  })
  await db.entries.add({ id: 'e1', pieceId: 'p1', stage: 'bisqued' })
  await db.settings.add({ ...SETTINGS }) // a copy: writes mark the object they are given
  const before = await snapshot()
  const zip = await exportZip()
  await clearAll()

  await importZip(zip)

  const after = await snapshot()
  expect(after.entries[0]).not.toHaveProperty('date')
  expect(after.entries).toStrictEqual(before.entries)
  expect(after.pieces).toStrictEqual(before.pieces)
  expect(after.settings[0].studioName).toBe('Penguin Foot')
})

test('a piece is replaced only by a newer last change', async () => {
  await db.pieces.bulkAdd([
    { id: 'old', name: 'Here', createdAt: 'a', updatedAt: '2026-11-02' },
    { id: 'new', name: 'Here', createdAt: 'a', updatedAt: '2026-11-04' },
    { id: 'same', name: 'Here', createdAt: 'a', updatedAt: '2026-11-03' },
  ])
  const zip = zipOf(
    backup({
      pieces: [
        {
          id: 'old',
          name: 'Backup',
          createdAt: 'a',
          updatedAt: '2026-11-03',
          deletedAt: '2026-11-03T10:00:00.000Z',
        },
        { id: 'new', name: 'Backup', createdAt: 'a', updatedAt: '2026-11-03' },
        { id: 'same', name: 'Backup', createdAt: 'a', updatedAt: '2026-11-03' },
      ],
    }),
  )

  const result = await importZip(zip)

  expect(await db.pieces.get('old')).toMatchObject({
    name: 'Backup',
    deletedAt: '2026-11-03T10:00:00.000Z',
  })
  expect((await db.pieces.get('new'))?.name).toBe('Here')
  expect((await db.pieces.get('same'))?.name).toBe('Here')
  expect(result).toMatchObject({ added: 0, updated: 1 })
})

test('an incoming tombstone deletes an existing live step', async () => {
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    note: 'local',
    updatedAt: T1,
  })
  await db.glazes.add({ id: 'gl1', name: 'Local', color: '#111111' })
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          note: 'backup',
          deletedAt: '2026-11-04T09:00:00.000Z',
        },
      ],
      glazes: [{ id: 'gl1', name: 'Backup', color: '#222222' }],
    }),
  )

  const result = await importZip(zip)

  const step = (await db.entries.get('e1')) as StageEntry
  expect(unmarked(step)).toEqual({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    note: 'local',
    deletedAt: '2026-11-04T09:00:00.000Z',
  })
  expect(step.dirty).toBe(1) // the tombstone is a change to sync
  expect(unmarked((await db.glazes.get('gl1')) as Glaze)).toEqual({
    id: 'gl1',
    name: 'Local',
    color: '#111111',
  })
  expect(result).toMatchObject({ added: 0, updated: 1 })
})

test('restoring fills in a photo that was waiting to download', async () => {
  await quietly(db, () =>
    db.photos.add({ ...photoMeta('local-ph', H1), needsDownload: 1 }),
  )
  const heard = vi.fn()
  const stop = onLocalChange(db, heard)
  const result = await importZip(
    zipOf(backup({ photos: [photoMeta('ph1', H1)] }), [H1]),
  )
  stop()

  const row = await db.photos.get('local-ph')
  expect(row).not.toHaveProperty('blob')
  expect(row?.needsUpload).toBe(1)
  expect(row?.needsDownload).toBeUndefined()
  // Device-only flags: not a change to sync, but an upload to start.
  expect(row?.dirty).toBeUndefined()
  expect(heard).toHaveBeenCalledTimes(1)
  const entry = await db.photoBytes.get(H1)
  expect(entry?.blob).toBeDefined()
  expect(entry?.thumb).toBeDefined()
  expect(await db.photos.count()).toBe(1)
  expect(result.added).toBe(0)
})

test('a restore puts bytes in the table, not on the row', async () => {
  await importZip(zipOf(backup({ photos: [photoMeta('ph1', H1)] }), [H1]))
  const row = await db.photos.get('ph1')
  expect(row).not.toHaveProperty('blob')
  expect(row).not.toHaveProperty('thumb')
  expect(row).toMatchObject({ dirty: 1, needsUpload: 1 })
  const entry = await db.photoBytes.get(H1)
  expect(entry?.blob).toBeDefined()
  expect(entry?.thumb).toBeDefined()
})

test('a restore never overwrites bytes in the table', async () => {
  const kept = { hash: H1, blob: new Blob(['here first']) }
  await db.photoBytes.add(kept)
  const before = await db.photoBytes.get(H1)
  await db.photos.add({ ...photoMeta('local-ph', H1) })
  await importZip(
    zipOf(backup({ photos: [photoMeta('ph1', H1), photoMeta('ph2', H2)] }), [
      H1,
      H2,
    ]),
  )
  expect(await db.photoBytes.get(H1)).toEqual(before)
  expect((await db.photoBytes.get(H1))?.thumb).toBeUndefined()
  expect(await db.photoBytes.get(H2)).toBeDefined()
  expect((await db.photos.get('local-ph'))?.needsUpload).toBeUndefined()
})

test("a row not moved yet isn't filled from the zip", async () => {
  await db.photos.add(photoWithBytes('local-ph', H1))
  await importZip(zipOf(backup({ photos: [photoMeta('ph1', H1)] }), [H1]))
  expect(await db.photoBytes.count()).toBe(0)
  expect((await db.photos.get('local-ph'))?.blob).toBeDefined()
})

test('a new row uses bytes already in the table when only a merged-away row matches', async () => {
  const kept = { hash: H1, blob: new Blob(['here first']) }
  await db.photoBytes.add(kept)
  const before = await db.photoBytes.get(H1)
  await db.photos.add({
    ...photoMeta('dup', H1),
    deletedAt: '2026-11-04T09:00:00.000Z',
    mergedInto: 'other',
  })
  await importZip(zipOf(backup({ photos: [photoMeta('ph1', H1)] }), [H1]))
  expect(await db.photoBytes.get(H1)).toEqual(before)
  expect((await db.photos.get('ph1'))?.needsUpload).toBe(1)
})

test('fields named for bytes in a backup never reach a row', async () => {
  const meta = { ...photoMeta('ph1', H1), blob: 'junk', thumb: 'junk' }
  await importZip(zipOf(backup({ photos: [meta] }), [H1]))
  const row = await db.photos.get('ph1')
  expect(row).not.toHaveProperty('blob')
  expect(row).not.toHaveProperty('thumb')
})

test('a failed restore leaves no bytes behind', async () => {
  vi.spyOn(db.settings, 'put').mockRejectedValueOnce(new Error('boom'))
  await expect(
    importZip(
      zipOf(backup({ photos: [photoMeta('ph1', H1)], settings: SETTINGS }), [
        H1,
      ]),
    ),
  ).rejects.toThrow()
  expect(await db.photoBytes.count()).toBe(0)
  expect(await db.photos.count()).toBe(0)
})

test("a restored photo keeps the backup's change time", async () => {
  const T = '2026-10-01T09:00:00.000Z'
  await importZip(
    zipOf(
      backup({
        photos: [
          { ...photoMeta('ph1', H1), updatedAt: T },
          photoMeta('ph2', H2),
        ],
      }),
      [H1, H2],
    ),
  )

  expect(await db.photos.get('ph1')).toMatchObject({
    updatedAt: T,
    dirty: 1,
    needsUpload: 1,
  })
  expect(await db.photos.get('ph2')).toMatchObject({
    updatedAt: EPOCH,
    dirty: 1,
    needsUpload: 1,
  })
})

test('a merged duplicate in a backup is ignored', async () => {
  await db.photos.add(photoWithBytes('local-ph', H1))
  const before = await db.photos.get('local-ph')
  await importZip(
    zipOf(
      backup({
        photos: [
          {
            ...photoMeta('dup', H1),
            mergedInto: 'other',
            deletedAt: '2026-11-04T09:00:00.000Z',
          },
        ],
      }),
      [H1],
    ),
  )

  expect(await db.photos.get('local-ph')).toEqual(before)
  expect(await db.photos.get('dup')).toBeUndefined()
})

test("a local merged duplicate isn't matched", async () => {
  await db.photos.add({
    ...photoWithBytes('dup', H1, '2026-11-04T09:00:00.000Z'),
    mergedInto: 'live',
  })
  await db.photos.add(photoWithBytes('live', H1))
  await importZip(
    zipOf(
      backup({
        entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
        photos: [photoMeta('ph1', H1)],
      }),
      [H1],
    ),
  )

  expect((await db.entries.get('e1'))?.photoId).toBe('live')
})

test("a local purged photo isn't matched", async () => {
  await db.photos.add({
    ...photoWithBytes('ph1', H1, '2026-12-01T09:00:00.000Z'),
    purgedAt: '2026-12-01T09:00:00.000Z',
  })
  const before = await db.photos.get('ph1')
  await importZip(
    zipOf(
      backup({
        entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
        photos: [photoMeta('ph1', H1)],
      }),
      [H1],
    ),
  )

  expect(await db.photos.get('ph1')).toEqual(before)
  const photoId = (await db.entries.get('e1'))?.photoId as string
  expect(photoId).not.toBe('ph1')
  const added = await db.photos.get(photoId)
  expect(added).toMatchObject({ hash: H1, needsUpload: 1 })
  expect(added?.deletedAt).toBeUndefined()
  expect(added?.purgedAt).toBeUndefined()
})

test('a bad glaze color becomes the default color', async () => {
  const zip = zipOf(
    backup({
      glazes: [
        { id: 'bad', name: 'X', color: 'red; background-image:url(x)' },
        { id: 'short', name: 'Y', color: '#abc' },
        { id: 'good', name: 'Z', color: '#A1b2C3' },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.glazes.get('bad'))?.color).toBe(DEFAULT_GLAZE_COLOR)
  expect((await db.glazes.get('short'))?.color).toBe(DEFAULT_GLAZE_COLOR)
  expect((await db.glazes.get('good'))?.color).toBe('#A1b2C3')
})

test('a zip without glazette.json throws NotABackupError and writes nothing', async () => {
  await ensureDefaults()
  const before = await snapshot()
  const noJson = new Blob([zipSync({ 'other.txt': strToU8('hi') }) as BlobPart])

  await expect(importZip(noJson)).rejects.toBeInstanceOf(NotABackupError)
  await expect(
    importZip(new Blob(['not a zip at all'])),
  ).rejects.toBeInstanceOf(NotABackupError)
  await expect(
    importZip(zipOf({ ...backup(), version: 2 })),
  ).rejects.toBeInstanceOf(NotABackupError)
  await expect(
    importZip(zipOf({ ...backup(), pieces: 'nope' })),
  ).rejects.toBeInstanceOf(NotABackupError)
  const garbled = zipSync({ 'glazette.json': strToU8('{not json') })
  await expect(
    importZip(new Blob([garbled as BlobPart])),
  ).rejects.toBeInstanceOf(NotABackupError)

  expect(await snapshot()).toEqual(before)
})

test('a failure mid-import writes nothing', async () => {
  await seedEverything()
  const zip = await exportZip()
  await clearAll()
  await ensureDefaults()
  const before = await snapshot()
  // Steps are written after clays, glazes, pieces and photos.
  vi.spyOn(db.entries, 'bulkPut').mockRejectedValueOnce(new Error('disk full'))

  await expect(importZip(zip)).rejects.toThrow('disk full')
  expect(db.entries.bulkPut).toHaveBeenCalled()
  expect(await snapshot()).toEqual(before)
})

test('restore on a fresh install leaves one White stoneware that pieces and settings use', async () => {
  await ensureDefaults()
  const localClayId = (await db.settings.get('app'))?.defaultClayId
  const zip = zipOf(
    backup({
      clays: [{ id: 'w', name: 'White Stoneware ' }],
      pieces: [{ id: 'p1', createdAt: 'a', updatedAt: 'a', clayId: 'w' }],
      settings: { ...SETTINGS, defaultClayId: 'w' },
    }),
  )

  const result = await importZip(zip)

  const live = (await db.clays.toArray()).filter((c) => !c.deletedAt)
  expect(live).toHaveLength(1)
  expect(live[0].id).toBe(localClayId)
  expect((await db.pieces.get('p1'))?.clayId).toBe(localClayId)
  expect((await db.settings.get('app'))?.defaultClayId).toBe(localClayId)
  expect(result).toMatchObject({ added: 1, updated: 1 }) // the piece; the settings
  expect(await importZip(zip)).toMatchObject({ added: 0, updated: 0 })
})

test('a glaze made on both devices becomes one glaze that the layers use', async () => {
  await db.glazes.add({ id: 'local-gl', name: 'Celadon', color: '#111111' })
  const zip = zipOf(
    backup({
      glazes: [{ id: 'b-gl', name: 'celadon', color: '#222222' }],
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'glazed' }],
      glazeApps: [
        { id: 'ga1', entryId: 'e1', pieceId: 'p1', glazeId: 'b-gl', order: 0 },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.glazes.toArray()).map(unmarked)).toEqual([
    { id: 'local-gl', name: 'Celadon', color: '#111111' },
  ])
  expect((await db.glazeApps.get('ga1'))?.glazeId).toBe('local-gl')
})

test("a restored piece's plan points at the local glaze with the same name", async () => {
  await db.glazes.add({ id: 'local-cel', name: 'Celadon', color: '#111111' })
  const zip = zipOf(
    backup({
      glazes: [{ id: 'backup-cel', name: 'celadon ', color: '#222222' }],
      pieces: [
        {
          id: 'p1',
          createdAt: 'a',
          updatedAt: 'a',
          glazePlan: [{ glazeId: 'backup-cel', dips: 1 }],
        },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.pieces.get('p1'))?.glazePlan).toEqual([
    { glazeId: 'local-cel', dips: 1 },
  ])
})

test('a backup without plans still restores', async () => {
  const zip = zipOf(
    backup({
      pieces: [{ id: 'p1', createdAt: 'a', updatedAt: 'a' }],
    }),
  )

  expect(await importZip(zip)).toMatchObject({ pieces: 1 })
  expect((await db.pieces.get('p1'))?.glazePlan).toBeUndefined()
})

test("restored rows keep the backup's change time", async () => {
  const T = '2026-10-01T09:00:00.000Z'
  const zip = zipOf(
    backup({
      entries: [
        { id: 'e1', pieceId: 'p1', stage: 'glazed', updatedAt: T },
        { id: 'e2', pieceId: 'p1', stage: 'thrown' },
      ],
      glazeApps: [
        { id: 'ga1', entryId: 'e1', pieceId: 'p1', glazeId: 'gl1', order: 0 },
      ],
      glazes: [{ id: 'gl1', name: 'Celadon', color: '#9dbbaa', updatedAt: T }],
      clays: [{ id: 'c1', name: 'Buff' }],
      settings: { ...SETTINGS },
    }),
  )

  await importZip(zip)

  const rows = [
    [await db.entries.get('e1'), T],
    [await db.entries.get('e2'), EPOCH],
    [await db.glazeApps.get('ga1'), EPOCH],
    [await db.glazes.get('gl1'), T],
    [await db.clays.get('c1'), EPOCH],
    [await db.settings.get('app'), EPOCH],
  ] as const
  for (const [row, time] of rows) {
    expect(row).toMatchObject({ updatedAt: time, dirty: 1 })
  }
})

test("a stale backup can't bring back a deleted step", async () => {
  const T1 = '2026-11-01T09:00:00.000Z'
  const T2 = '2026-11-03T09:00:00.000Z'
  const tombstone: StageEntry = {
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    updatedAt: T1,
    deletedAt: T2,
  }
  await quietly(db, () => db.entries.add({ ...tombstone }))
  const zip = zipOf(
    backup({
      entries: [
        { id: 'e1', pieceId: 'p1', stage: 'thrown', updatedAt: T1 },
        { id: 'e2', pieceId: 'p1', stage: 'trimmed', updatedAt: T1 },
      ],
    }),
  )

  await importZip(zip)

  expect(await db.entries.get('e1')).toEqual(tombstone)
  // The later of updatedAt and deletedAt, as sync compares them.
  const changedAt = (r: StageEntry) =>
    r.deletedAt && r.deletedAt > (r.updatedAt ?? EPOCH)
      ? r.deletedAt
      : (r.updatedAt ?? EPOCH)
  const added = (await db.entries.get('e2')) as StageEntry
  expect(changedAt(added)).toBe(T1)
  expect(added.dirty).toBe(1)
})

test('glaze layers come in only with a step this import adds', async () => {
  await db.entries.add({ id: 'local-step', pieceId: 'p1', stage: 'glazed' })
  const layer = (id: string, entryId: string) => ({
    id,
    entryId,
    pieceId: 'p1',
    glazeId: 'gl1',
    order: 0,
  })
  const zip = zipOf(
    backup({
      entries: [
        { id: 'local-step', pieceId: 'p1', stage: 'glazed' },
        { id: 'new-step', pieceId: 'p1', stage: 'glazed' },
      ],
      glazeApps: [
        layer('old-layer', 'local-step'),
        layer('new-layer', 'new-step'),
      ],
    }),
  )

  const result = await importZip(zip)

  expect(await db.glazeApps.get('old-layer')).toBeUndefined()
  expect(await db.glazeApps.get('new-layer')).toBeDefined()
  expect(result).toMatchObject({ added: 2, updated: 0 }) // new step + its layer
})

test('the later lastBackupAt wins', async () => {
  await db.clays.add({ id: 'c1', name: 'Buff' })
  await db.settings.add({
    ...SETTINGS,
    lastBackupAt: '2026-11-04T00:00:00.000Z',
  })
  const older = zipOf(
    backup({
      settings: { ...SETTINGS, lastBackupAt: '2026-11-01T00:00:00.000Z' },
    }),
  )
  expect(await importZip(older)).toMatchObject({ added: 0, updated: 0 })
  expect(await db.settings.get('app')).toMatchObject({
    lastBackupAt: '2026-11-04T00:00:00.000Z',
  })

  const newer = zipOf(
    backup({
      settings: { ...SETTINGS, lastBackupAt: '2026-11-05T00:00:00.000Z' },
    }),
  )
  expect(await importZip(newer)).toMatchObject({ added: 0, updated: 1 })
  expect(await importZip(newer)).toMatchObject({ added: 0, updated: 0 })
  expect(await db.settings.get('app')).toMatchObject({
    lastBackupAt: '2026-11-05T00:00:00.000Z',
  })
})

test('a backup cannot set persistRequested', async () => {
  await importZip(
    zipOf(backup({ settings: { ...SETTINGS, persistRequested: true } })),
  )
  expect(await db.settings.get('app')).not.toHaveProperty('persistRequested')
})

test('an old local persistRequested flag does not count as a settings change', async () => {
  await db.clays.add({ id: 'c1', name: 'Buff' })
  await db.settings.add({ ...SETTINGS, persistRequested: true })
  expect(await importZip(zipOf(backup({ settings: SETTINGS })))).toMatchObject({
    added: 0,
    updated: 0,
  })
})

test('a tombstoned default clay keeps the current one', async () => {
  await ensureDefaults()
  const current = (await db.settings.get('app'))?.defaultClayId
  await importZip(
    zipOf(
      backup({
        clays: [{ id: 'c1', name: 'Buff', deletedAt: 'z' }],
        settings: SETTINGS,
      }),
    ),
  )
  expect((await db.settings.get('app'))?.defaultClayId).toBe(current)
})

test('a photo without its image whose id belongs to another photo here is added under a fresh id', async () => {
  await db.photos.add(photoWithBytes('ph1', 'other-hash'))
  const zip = zipOf(
    backup({
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1' }],
      photos: [photoMeta('ph1', H1)],
    }),
    [],
  )

  await importZip(zip)

  const photoId = (await db.entries.get('e1'))?.photoId
  expect(photoId).toBeDefined()
  expect(photoId).not.toBe('ph1')
  expect(await db.photos.get(photoId as string)).toMatchObject({
    hash: H1,
    needsDownload: 1,
  })
  expect(await db.photos.count()).toBe(2)
})

test('malformed rows and settings are not a backup', async () => {
  const bad: unknown[] = [
    { ...backup(), clays: [{ id: 'c1', name: 7 }] },
    { ...backup(), glazes: [{ id: 'g1', color: '#111111' }] },
    { ...backup(), entries: [{ id: 'e1', stage: 'thrown', deletedAt: null }] },
    { ...backup(), pieces: [{ id: 'p1', updatedAt: 'a', deletedAt: 5 }] },
    { ...backup(), settings: { ...SETTINGS, bisqueNote: undefined } },
    { ...backup(), settings: { ...SETTINGS, studioName: 5 } },
    { ...backup(), settings: { ...SETTINGS, defaultClayId: ['c1'] } },
  ]
  for (const json of bad) {
    await expect(importZip(zipOf(json))).rejects.toBeInstanceOf(NotABackupError)
  }
  expect(await db.clays.count()).toBe(0)
  expect(await db.settings.count()).toBe(0)
})

test('a file without the zip signature is not a backup', async () => {
  const bytes = await lenientBytes(zipOf(backup({ settings: SETTINGS })))
  bytes[0] = 0x58
  bytes[1] = 0x58
  await expect(importZip(new Blob([bytes as BlobPart]))).rejects.toBeInstanceOf(
    NotABackupError,
  )
  expect(await db.settings.count()).toBe(0)
})

test('a piece deleted here stays deleted when the backup copy is live and not newer', async () => {
  const id = await createPiece({ name: 'Mug' })
  const created = (await db.pieces.get(id))?.updatedAt as string
  await softDelete('pieces', id)
  const zip = zipOf(
    backup({
      pieces: [{ id, name: 'Mug', createdAt: created, updatedAt: created }],
    }),
  )

  const result = await importZip(zip)

  expect((await db.pieces.get(id))?.deletedAt).toBeTruthy()
  expect(result).toMatchObject({ added: 0, updated: 0 })
})

test('a piece deleted with the app in the backup deletes the live local copy', async () => {
  const id = await createPiece({ name: 'Mug' })
  const live = (await db.pieces.get(id)) as Piece
  const deletedAt = new Date(Date.parse(live.updatedAt) + 60_000).toISOString()
  const zip = zipOf(backup({ pieces: [{ ...live, deletedAt }] }))

  const result = await importZip(zip)

  expect((await db.pieces.get(id))?.deletedAt).toBe(deletedAt)
  expect(result).toMatchObject({ added: 0, updated: 1 })
})

test('an incoming step tombstone releases its photo when no other live step uses it', async () => {
  await db.photos.add(photoWithBytes('ph1', H1))
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    photoId: 'ph1',
    updatedAt: T1,
  })
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          photoId: 'ph1',
          deletedAt: '2026-11-04T09:00:00.000Z',
        },
      ],
      photos: [photoMeta('ph1', H1)],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.photos.get('ph1'))?.deletedAt).toBe(
    '2026-11-04T09:00:00.000Z',
  )
})

test('a backup row with an empty delete date deletes nothing', async () => {
  await db.photos.add(photoWithBytes('ph1', H1))
  await quietly(db, () =>
    db.entries.add({
      id: 'e1',
      pieceId: 'p1',
      stage: 'thrown',
      photoId: 'ph1',
      updatedAt: T1,
    }),
  )
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          photoId: 'ph1',
          updatedAt: T3,
          deletedAt: '',
        },
      ],
      photos: [photoMeta('ph1', H1)],
    }),
    [H1],
  )

  await importZip(zip)

  const step = await db.entries.get('e1')
  expect(step?.deletedAt).toBeUndefined()
  expect(step?.dirty).toBeUndefined()
  expect((await db.photos.get('ph1'))?.deletedAt).toBeUndefined()
})

test('an incoming step tombstone keeps a photo another live step still uses', async () => {
  await db.photos.add(photoWithBytes('ph1', H1))
  await db.entries.bulkAdd([
    { id: 'e1', pieceId: 'p1', stage: 'thrown', photoId: 'ph1', updatedAt: T1 },
    { id: 'e2', pieceId: 'p1', stage: 'trimmed', photoId: 'ph1' },
  ])
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          photoId: 'ph1',
          deletedAt: '2026-11-04T09:00:00.000Z',
        },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.entries.get('e1'))?.deletedAt).toBe(
    '2026-11-04T09:00:00.000Z',
  )
  expect((await db.photos.get('ph1'))?.deletedAt).toBeUndefined()
})

test('an incoming photo tombstone applies to a local photo with the same hash that no live step uses', async () => {
  await db.photos.add(photoWithBytes('local-ph', H1))
  const zip = zipOf(
    backup({
      photos: [
        { ...photoMeta('ph1', H1), deletedAt: '2026-11-04T09:00:00.000Z' },
      ],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.photos.get('local-ph'))?.deletedAt).toBe(
    '2026-11-04T09:00:00.000Z',
  )
})

test('an incoming photo tombstone clears an old swatch place on the local photo', async () => {
  await db.photos.add({
    ...photoWithBytes('local-ph', H1),
    lastGlazeId: 'g1',
    lastComboId: 'c1',
    lastColor: '#112233',
  })
  const zip = zipOf(
    backup({
      photos: [
        { ...photoMeta('ph1', H1), deletedAt: '2026-11-04T09:00:00.000Z' },
      ],
    }),
    [H1],
  )

  await importZip(zip)

  const row = await db.photos.get('local-ph')
  expect(row?.deletedAt).toBe('2026-11-04T09:00:00.000Z')
  expect(row?.lastGlazeId).toBeUndefined()
  expect(row?.lastComboId).toBeUndefined()
  expect(row?.lastColor).toBeUndefined()
})

test('a restored live photo drops an old swatch place and keeps its step place', async () => {
  const zip = zipOf(
    backup({
      photos: [
        {
          ...photoMeta('ph1', H1),
          lastPieceId: 'p1',
          lastEntryId: 'e1',
          lastStage: 'thrown',
          lastGlazeId: 'g1',
          lastComboId: 'c1',
          lastColor: '#112233',
        },
      ],
    }),
    [H1],
  )

  await importZip(zip)

  const row = await db.photos.get('ph1')
  expect(row?.deletedAt).toBeUndefined()
  expect(row).toMatchObject({
    lastPieceId: 'p1',
    lastEntryId: 'e1',
    lastStage: 'thrown',
  })
  expect(row?.lastGlazeId).toBeUndefined()
  expect(row?.lastComboId).toBeUndefined()
  expect(row?.lastColor).toBeUndefined()
})

test('an incoming photo tombstone does not delete a local photo a live step uses', async () => {
  await db.photos.add(photoWithBytes('local-ph', H1))
  await db.entries.add({
    id: 'e9',
    pieceId: 'p1',
    stage: 'thrown',
    photoId: 'local-ph',
  })
  const zip = zipOf(
    backup({
      photos: [{ ...photoMeta('ph1', H1), deletedAt: 'z' }],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.photos.get('local-ph'))?.deletedAt).toBeUndefined()
})

const swatchGlaze = (swatchPhotoId: string): Glaze => ({
  id: 'gl1',
  name: 'Celadon',
  color: '#9dbbaa',
  swatchPhotoId,
})

test('restoring a glaze with a swatch links the restored photo', async () => {
  await db.glazes.add(swatchGlaze('sw1'))
  await db.photos.add({ ...photoWithBytes('sw1', H1), swatch: 1 })
  const zip = await exportZip()
  await clearAll()

  await importZip(zip)

  expect((await db.glazes.get('gl1'))?.swatchPhotoId).toBe('sw1')
  const photo = await db.photos.get('sw1')
  expect(photo?.swatch).toBe(1)
  expect(photo?.deletedAt).toBeUndefined()
  expect(await db.photoBytes.get(H1)).toBeDefined()
})

test('a swatch matched by content to a local photo with another id follows that id', async () => {
  await db.photos.add({ ...photoWithBytes('local-sw', H1), swatch: 1 })
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  const glaze = await db.glazes.get('gl1')
  expect(glaze?.swatchPhotoId).toBe('local-sw')
  // Repointing the link isn't a change of its own: the backup's time stays.
  expect(glaze?.updatedAt).toBe(EPOCH)
  expect(await db.photos.get('sw1')).toBeUndefined()
  expect(await db.photos.count()).toBe(1)
})

test('a swatch matched to a locally deleted photo brings it back', async () => {
  await db.photos.add({
    ...photoWithBytes('local-sw', H1, '2026-11-03'),
    swatch: 1,
  })
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  const result = await importZip(zip)

  expect((await db.glazes.get('gl1'))?.swatchPhotoId).toBe('local-sw')
  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
  expect(result).toMatchObject({ added: 1, updated: 1 })
})

test("an incoming tombstone for the same image doesn't delete a photo a live glaze links", async () => {
  await db.photos.add({ ...photoWithBytes('local-sw', H1), swatch: 1 })
  await db.glazes.add(swatchGlaze('local-sw'))
  const zip = zipOf(
    backup({
      photos: [
        { ...photoMeta('ph1', H1), deletedAt: '2026-11-04T09:00:00.000Z' },
      ],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
})

test("a backup that deleted a glaze releases that glaze's swatch here", async () => {
  await db.photos.add({ ...photoWithBytes('sw1', H1), swatch: 1 })
  await db.glazes.add({ ...swatchGlaze('sw1'), updatedAt: T1 })
  const zip = zipOf(
    backup({
      glazes: [
        { ...swatchGlaze('sw1'), deletedAt: '2026-11-10T09:00:00.000Z' },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.glazes.get('gl1'))?.deletedAt).toBe(
    '2026-11-10T09:00:00.000Z',
  )
  expect((await db.photos.get('sw1'))?.deletedAt).toBe(
    '2026-11-10T09:00:00.000Z',
  )
})

test('a deleted glaze in a backup keeps a swatch another live glaze here shares', async () => {
  await db.photos.add({ ...photoWithBytes('sw1', H1), swatch: 1 })
  await db.glazes.bulkAdd([
    { ...swatchGlaze('sw1'), updatedAt: T1 },
    { ...swatchGlaze('sw1'), id: 'gl2', name: 'Tenmoku' },
  ])
  const zip = zipOf(
    backup({
      glazes: [
        { ...swatchGlaze('sw1'), deletedAt: '2026-11-10T09:00:00.000Z' },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.glazes.get('gl1'))?.deletedAt).toBeDefined()
  expect((await db.photos.get('sw1'))?.deletedAt).toBeUndefined()
})

test('a backup glaze with a swatch gives it to the same-named glaze here that has none', async () => {
  // Changed "later" by a clock ahead of ours: the carry must still win.
  await db.glazes.add({
    id: 'local-cel',
    name: 'Celadon',
    color: '#111111',
    updatedAt: '2999-01-01T00:00:00.000Z',
  })
  const zip = zipOf(
    backup({
      glazes: [{ ...swatchGlaze('sw1'), name: 'celadon ' }],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  expect(await db.glazes.count()).toBe(1)
  const glaze = await db.glazes.get('local-cel')
  expect(glaze).toMatchObject({
    swatchPhotoId: 'sw1',
    color: '#9dbbaa',
    updatedAt: '2999-01-01T00:00:00.001Z',
    dirty: 1,
  })
  expect((await db.photos.get('sw1'))?.deletedAt).toBeUndefined()
})

test('a backup glaze matched by name to a glaze here with a swatch releases its own swatch', async () => {
  await db.photos.add({ ...photoWithBytes('local-sw', H2), swatch: 1 })
  await db.glazes.add({
    id: 'local-cel',
    name: 'Celadon',
    color: '#111111',
    swatchPhotoId: 'local-sw',
  })
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  expect(await db.glazes.get('local-cel')).toMatchObject({
    swatchPhotoId: 'local-sw',
    color: '#111111',
  })
  expect((await db.photos.get('sw1'))?.deletedAt).toBeDefined()
  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
})

test('a backup copy of a glaze here releases its other swatch', async () => {
  await db.photos.add({ ...photoWithBytes('local-sw', H2), swatch: 1 })
  await db.glazes.add(swatchGlaze('local-sw'))
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.glazes.get('gl1'))?.swatchPhotoId).toBe('local-sw')
  expect((await db.photos.get('sw1'))?.deletedAt).toBeDefined()
  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
})

test('a backup copy of a glaze here without a swatch releases the backup swatch, not carries it', async () => {
  await db.glazes.add({ id: 'gl1', name: 'Celadon', color: '#111111' })
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  const glaze = await db.glazes.get('gl1')
  expect(glaze?.swatchPhotoId).toBeUndefined()
  expect(glaze?.color).toBe('#111111')
  expect((await db.photos.get('sw1'))?.deletedAt).toBeDefined()
})

test('a released photo is dated past its last change', async () => {
  await db.photos.add({
    ...photoWithBytes('local-sw', H2),
    swatch: 1,
    updatedAt: '2999-01-01T00:00:00.000Z',
  })
  await db.glazes.add({ ...swatchGlaze('local-sw'), updatedAt: T1 })
  const zip = zipOf(
    backup({
      glazes: [
        { ...swatchGlaze('local-sw'), deletedAt: '2026-11-10T09:00:00.000Z' },
      ],
    }),
  )

  await importZip(zip)

  expect(await db.photos.get('local-sw')).toMatchObject({
    deletedAt: '2026-11-10T09:00:00.000Z',
    updatedAt: '2999-01-01T00:00:00.001Z',
  })
})

test('a backup copy of a glaze here with the same swatch keeps it', async () => {
  await db.photos.add({ ...photoWithBytes('sw1', H1), swatch: 1 })
  await db.glazes.add(swatchGlaze('sw1'))
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.glazes.get('gl1'))?.swatchPhotoId).toBe('sw1')
  expect((await db.photos.get('sw1'))?.deletedAt).toBeUndefined()
})

test("a backup glaze matched by name keeps a swatch that is the same image as the local glaze's", async () => {
  await db.photos.add({ ...photoWithBytes('local-sw', H1), swatch: 1 })
  await db.glazes.add({
    id: 'local-cel',
    name: 'Celadon',
    color: '#111111',
    swatchPhotoId: 'local-sw',
  })
  const zip = zipOf(
    backup({
      glazes: [swatchGlaze('sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.glazes.get('local-cel'))?.swatchPhotoId).toBe('local-sw')
  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
  expect(await db.photos.count()).toBe(1)
})

test('a backup from a newer database version is refused and writes nothing', async () => {
  await ensureDefaults()
  const before = await snapshot()
  await expect(
    importZip(zipOf({ ...backup(), dbVersion: db.verno + 1 })),
  ).rejects.toBeInstanceOf(NewerBackupError)
  expect(await snapshot()).toEqual(before)
  await expect(
    importZip(zipOf({ ...backup(), dbVersion: db.verno })),
  ).resolves.toBeDefined()
})

test.each([
  ['an entry without pieceId', { entries: [{ id: 'e', stage: 'thrown' }] }],
  [
    'an entry with an unknown stage',
    { entries: [{ id: 'e', pieceId: 'p', stage: 'baked' }] },
  ],
  [
    'an entry with a numeric note',
    { entries: [{ id: 'e', pieceId: 'p', stage: 'thrown', note: 5 }] },
  ],
  [
    'an entry with a numeric date',
    { entries: [{ id: 'e', pieceId: 'p', stage: 'thrown', date: 5 }] },
  ],
  [
    'an entry with a numeric photoId',
    { entries: [{ id: 'e', pieceId: 'p', stage: 'thrown', photoId: 5 }] },
  ],
  [
    'a layer without entryId',
    { glazeApps: [{ id: 'a', pieceId: 'p', glazeId: 'g', order: 0 }] },
  ],
  [
    'a layer without pieceId',
    { glazeApps: [{ id: 'a', entryId: 'e', glazeId: 'g', order: 0 }] },
  ],
  [
    'a layer without glazeId',
    { glazeApps: [{ id: 'a', entryId: 'e', pieceId: 'p', order: 0 }] },
  ],
  [
    'a layer with a non-numeric order',
    {
      glazeApps: [
        { id: 'a', entryId: 'e', pieceId: 'p', glazeId: 'g', order: '0' },
      ],
    },
  ],
  ['a piece without createdAt', { pieces: [{ id: 'p', updatedAt: 'a' }] }],
])('a backup with %s is not a backup', async (_name, over) => {
  await ensureDefaults()
  const before = await snapshot()
  await expect(importZip(zipOf(backup(over as never)))).rejects.toBeInstanceOf(
    NotABackupError,
  )
  expect(await snapshot()).toEqual(before)
})

test('the result counts pieces added, replaced and newly deleted, not other rows', async () => {
  await db.pieces.bulkAdd([
    { id: 'old', createdAt: 'a', updatedAt: '2026-11-02' },
    { id: 'same', createdAt: 'a', updatedAt: '2026-11-03' },
  ])
  const zip = zipOf(
    backup({
      pieces: [
        { id: 'old', createdAt: 'a', updatedAt: '2026-11-03' },
        { id: 'same', createdAt: 'a', updatedAt: '2026-11-03' },
        { id: 'new', createdAt: 'a', updatedAt: '2026-11-03' },
      ],
      entries: [
        { id: 'e1', pieceId: 'new', stage: 'thrown' },
        { id: 'e2', pieceId: 'new', stage: 'trimmed' },
      ],
      clays: [{ id: 'c1', name: 'Buff' }],
    }),
  )
  const result = await importZip(zip)
  expect(result.pieces).toBe(2)
  expect(result.added).toBe(4)
  expect((await importZip(zip)).pieces).toBe(0)
})

const comboGlaze = (id: string, name: string): Glaze => ({
  id,
  name,
  color: '#9dbbaa',
})

const comboRow = (layers: string[], swatchPhotoId: string, over = {}) => ({
  id: comboId(layers),
  layers,
  swatchPhotoId,
  ...over,
})

test('restoring adds combos with their layers on the matched glazes', async () => {
  await db.glazes.add(comboGlaze('L1', 'tenmoku'))
  await db.glazes.add(comboGlaze('L2', 'Celadon'))
  await db.photos.add({ ...photoWithBytes('local-sw', H1), swatch: 1 })
  const zip = zipOf(
    backup({
      glazes: [comboGlaze('B1', 'Tenmoku'), comboGlaze('L2', 'Celadon')],
      combos: [comboRow(['B1', 'L2'], 'sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  const combos = await db.combos.toArray()
  expect(combos).toHaveLength(1)
  expect(combos[0].layers).toEqual(['L1', 'L2'])
  expect(combos[0].id).toBe(comboId(['L1', 'L2']))
  expect(combos[0].swatchPhotoId).toBe('local-sw')
})

test('a backup without combos still restores', async () => {
  const json = backup({ glazes: [comboGlaze('g1', 'Celadon')] })
  await importZip(zipOf(json))
  expect(await db.glazes.count()).toBe(1)
  expect(await db.combos.count()).toBe(0)
})

test("a combo already here keeps its photo and the backup's is released", async () => {
  await db.photos.add({ ...photoWithBytes('local-sw', H1), swatch: 1 })
  await db.combos.add(comboRow(['g1', 'g2'], 'local-sw'))
  const zip = zipOf(
    backup({
      combos: [comboRow(['g1', 'g2'], 'sw2')],
      photos: [{ ...photoMeta('sw2', H2), swatch: 1 }],
    }),
    [H2],
  )

  await importZip(zip)

  expect((await db.combos.get(comboId(['g1', 'g2'])))?.swatchPhotoId).toBe(
    'local-sw',
  )
  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
  expect((await db.photos.get('sw2'))?.deletedAt).toBeDefined()
})

test('a deleted combo in the backup deletes the live one here', async () => {
  await db.photos.add({ ...photoWithBytes('sw1', H1), swatch: 1 })
  await db.combos.add(comboRow(['g1', 'g2'], 'sw1', { updatedAt: T1 }))
  const zip = zipOf(
    backup({
      combos: [
        comboRow(['g1', 'g2'], 'sw1', {
          deletedAt: '2026-11-10T09:00:00.000Z',
        }),
      ],
    }),
  )

  await importZip(zip)

  expect((await db.combos.get(comboId(['g1', 'g2'])))?.deletedAt).toBe(
    '2026-11-10T09:00:00.000Z',
  )
  expect((await db.photos.get('sw1'))?.deletedAt).toBe(
    '2026-11-10T09:00:00.000Z',
  )
})

test('a backup combo whose swatch is a photo deleted here brings the photo back', async () => {
  await db.photos.add({
    ...photoWithBytes('local-sw', H1, '2026-11-02T09:00:00.000Z'),
    swatch: 1,
  })
  const zip = zipOf(
    backup({
      combos: [comboRow(['g1', 'g2'], 'sw1')],
      photos: [{ ...photoMeta('sw1', H1), swatch: 1 }],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.combos.get(comboId(['g1', 'g2'])))?.swatchPhotoId).toBe(
    'local-sw',
  )
  expect((await db.photos.get('local-sw'))?.deletedAt).toBeUndefined()
})

test("restoring rejects a combo row that isn't valid", async () => {
  const bad = [
    [{ id: 'x', layers: ['g1'], swatchPhotoId: 'sw1' }],
    [{ id: 'x', layers: ['g1', 'g2'] }],
    [{ id: 'x', layers: 'g1', swatchPhotoId: 'sw1' }],
  ]
  for (const combos of bad) {
    await expect(
      importZip(zipOf({ ...backup(), combos })),
    ).rejects.toBeInstanceOf(NotABackupError)
  }
  expect(await db.combos.count()).toBe(0)
})

test('a lost swatch restored onto a glaze matched by name points at the local glaze', async () => {
  await db.glazes.add(comboGlaze('g1', 'Tenmoku'))
  const zip = zipOf(
    backup({
      glazes: [comboGlaze('bg1', 'Tenmoku')],
      photos: [
        {
          ...photoMeta('ph1', H1),
          swatch: 1,
          deletedAt: '2026-11-30T10:00:00.000Z',
          lastGlazeId: 'bg1',
          lastColor: '#222222',
        },
      ],
    }),
    [H1],
  )

  await importZip(zip)

  expect(await db.photos.get('ph1')).toMatchObject({
    lastGlazeId: 'g1',
    lastColor: '#222222',
  })
})

test('a lost combo photo restored points at the combo rebuilt from local glazes', async () => {
  await db.glazes.bulkAdd([
    comboGlaze('g1', 'Tenmoku'),
    comboGlaze('g2', 'Celadon'),
  ])
  const zip = zipOf(
    backup({
      glazes: [comboGlaze('bg1', 'Tenmoku'), comboGlaze('g2', 'Celadon')],
      combos: [comboRow(['bg1', 'g2'], 'sw0', { deletedAt: '2026-11-30' })],
      photos: [
        {
          ...photoMeta('ph1', H1),
          swatch: 1,
          deletedAt: '2026-11-30T10:00:00.000Z',
          lastComboId: comboId(['bg1', 'g2']),
        },
      ],
    }),
    [H1],
  )

  await importZip(zip)

  expect((await db.photos.get('ph1'))?.lastComboId).toBe(comboId(['g1', 'g2']))
})

test('a combo saved again after the backup deleted it stays live and keeps its swatch', async () => {
  await db.photos.add({ ...photoWithBytes('ph1', H1), swatch: 1 })
  await db.combos.add(comboRow(['g1', 'g2'], 'ph1', { updatedAt: T3 }))
  const zip = zipOf(
    backup({
      combos: [comboRow(['g1', 'g2'], 'ph1', { deletedAt: T2, updatedAt: T2 })],
    }),
  )

  await importZip(zip)

  const combo = await db.combos.get(comboId(['g1', 'g2']))
  expect(combo?.deletedAt).toBeUndefined()
  expect(combo?.swatchPhotoId).toBe('ph1')
  expect((await db.photos.get('ph1'))?.deletedAt).toBeUndefined()
})

test('a step changed here after the backup deleted it stays live and keeps its photo', async () => {
  await db.photos.add(photoWithBytes('ph1', H1))
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    photoId: 'ph1',
    updatedAt: T3,
  })
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          photoId: 'ph1',
          updatedAt: T2,
          deletedAt: T2,
        },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.entries.get('e1'))?.deletedAt).toBeUndefined()
  expect((await db.photos.get('ph1'))?.deletedAt).toBeUndefined()
})

test('a glaze renamed here after the backup deleted it stays live and keeps its swatch', async () => {
  await db.photos.add({ ...photoWithBytes('sw1', H1), swatch: 1 })
  await db.glazes.add({ ...swatchGlaze('sw1'), name: 'Renamed', updatedAt: T3 })
  const zip = zipOf(
    backup({
      glazes: [{ ...swatchGlaze('sw1'), deletedAt: T2, updatedAt: T2 }],
    }),
  )

  await importZip(zip)

  const glaze = await db.glazes.get('gl1')
  expect(glaze?.deletedAt).toBeUndefined()
  expect(glaze?.swatchPhotoId).toBe('sw1')
  expect((await db.photos.get('sw1'))?.deletedAt).toBeUndefined()
})

test('a backup delete later than the last change here still deletes and releases the photo', async () => {
  await db.photos.add(photoWithBytes('ph1', H1))
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    photoId: 'ph1',
    updatedAt: T1,
  })
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          photoId: 'ph1',
          updatedAt: T1,
          deletedAt: T2,
        },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.entries.get('e1'))?.deletedAt).toBe(T2)
  expect((await db.photos.get('ph1'))?.deletedAt).toBe(T2)
})

test('a backup row deleted long ago but changed later than the row here deletes it', async () => {
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    updatedAt: T2,
  })
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          deletedAt: T1,
          updatedAt: T3,
        },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.entries.get('e1'))?.deletedAt).toBe(T1)
})

test('a backup delete at the same moment as the last change here keeps the row', async () => {
  await db.photos.add(photoWithBytes('ph1', H1))
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    photoId: 'ph1',
    updatedAt: T2,
  })
  const zip = zipOf(
    backup({
      entries: [
        {
          id: 'e1',
          pieceId: 'p1',
          stage: 'thrown',
          photoId: 'ph1',
          updatedAt: T1,
          deletedAt: T2,
        },
      ],
    }),
  )

  await importZip(zip)

  expect((await db.entries.get('e1'))?.deletedAt).toBeUndefined()
  expect((await db.photos.get('ph1'))?.deletedAt).toBeUndefined()
})

test('a backup delete still applies to an undated row here', async () => {
  await quietly(db, () =>
    db.entries.add({ id: 'e1', pieceId: 'p1', stage: 'thrown' }),
  )
  const zip = zipOf(
    backup({
      entries: [{ id: 'e1', pieceId: 'p1', stage: 'thrown', deletedAt: T1 }],
    }),
  )

  await importZip(zip)

  expect((await db.entries.get('e1'))?.deletedAt).toBe(T1)
})

test.each(['pieces', 'entries', 'glazeApps', 'glazes', 'combos', 'clays'])(
  'a backup whose %s holds something that is not a row is refused',
  async (key) => {
    await expect(
      importZip(zipOf({ ...backup(), [key]: [42] })),
    ).rejects.toBeInstanceOf(NotABackupError)
  },
)

test.each(['pieces', 'entries', 'glazeApps', 'glazes', 'clays', 'photos'])(
  'a backup without %s is refused',
  async (key) => {
    const json: Record<string, unknown> = { ...backup() }
    delete json[key]
    await expect(importZip(zipOf(json))).rejects.toBeInstanceOf(NotABackupError)
  },
)

test('a photo in a backup needs only a valid hash', async () => {
  await importZip(zipOf(backup({ photos: [{ id: 'p', hash: H1 } as never] })))
  expect(await db.photos.get('p')).toBeDefined()
  await expect(
    importZip(zipOf(backup({ photos: [{ id: 'q', hash: 'nope' } as never] }))),
  ).rejects.toBeInstanceOf(NotABackupError)
})

test('settings in a backup may be null or absent, and need not be the app row', async () => {
  await expect(
    importZip(zipOf(backup({ settings: null }))),
  ).resolves.toBeDefined()
  expect(await db.settings.count()).toBe(0)
  const other = { ...SETTINGS, id: 'other' } as unknown as Settings
  await expect(
    importZip(zipOf(backup({ settings: other }))),
  ).resolves.toBeDefined()
  await db.settings.clear()
  const absent: Record<string, unknown> = { ...backup() }
  delete absent.settings
  await expect(importZip(zipOf(absent))).resolves.toBeDefined()
  expect(await db.settings.count()).toBe(0)
  await expect(
    importZip(zipOf({ ...backup(), settings: 42 })),
  ).rejects.toBeInstanceOf(NotABackupError)
  await importZip(zipOf(backup({ settings: other })))
  // Accepted, and merged as the app row: the id is replaced.
  expect(await db.settings.toArray()).toMatchObject([
    { id: 'app', studioName: 'Penguin Foot' },
  ])
})

// One builder per kind. Typed by kind, so a new kind without a builder fails the type check.
const ONE_OF_EACH: Record<RecordKind, () => { id: string }> = {
  piece: () => pieceRow('p1'),
  entry: () => entryRow('e1', 'p1', 'glazed'),
  glazeApp: () => layerRow('a1', 'e1', 'p1', 'g1'),
  glaze: () => glazeRow('g1', 'Celadon'),
  combo: () => comboRow(['g1', 'g2'], 'ph1'),
  clay: () => clayRow('c1', 'Buff'),
  photo: () => ({ ...photoWithBytes('ph1', H1), swatch: 1 as const }),
  settings: () => settingsRow(),
}

test('one row of every kind survives export and import into an empty database', async () => {
  for (const kind of RECORD_KINDS) {
    await db.table(KIND_SPECS[kind].table).put(ONE_OF_EACH[kind]())
  }
  const zip = await exportZip()
  await clearAll()
  await importZip(zip)
  for (const kind of RECORD_KINDS) {
    expect(
      await db.table(KIND_SPECS[kind].table).get(ONE_OF_EACH[kind]().id),
      kind,
    ).toBeDefined()
  }
})
