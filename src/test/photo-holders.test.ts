import 'fake-indexeddb/auto'
import { strToU8, zipSync } from 'fflate'
import { beforeEach, describe, expect, test } from 'vitest'
import { PHOTO_HOLDERS } from '../../shared/serverFields'
import type { BackupJson } from '../backup/format'
import { importZip } from '../backup/import'
import { db } from '../db/db'
import { releasePhoto } from '../db/photoLinks'
import { repointPhotos, withPhotoHolders } from '../db/photoRefs'
import { releaseSwatch } from '../db/swatch'
import { releaseDropped } from '../sync/droppedPhotos'
import { settlePhotos } from '../sync/settlePhotos'
import { resetAppDb } from './appDb'
import { lenientBytes } from './bytes'
import { realBlobs } from './realBlobs'
import {
  comboRow,
  entryRow,
  glazeRow,
  photoRow,
  pieceRow,
  T1,
  T2,
} from './rows'

realBlobs().watch(db)

type Kind = (typeof PHOTO_HOLDERS)[number]['kind']

// One live row of each holder kind linking the photo. A new entry in
// PHOTO_HOLDERS without a builder here fails the type check.
const HOLDER_ROWS: Record<
  Kind,
  (photoId: string) => { table: string; row: object }
> = {
  entry: (photoId) => ({
    table: 'entries',
    row: entryRow('holder', 'pc1', 'bisqued', { photoId, updatedAt: T1 }),
  }),
  glaze: (photoId) => ({
    table: 'glazes',
    row: glazeRow('holder', 'Celadon', {
      swatchPhotoId: photoId,
      updatedAt: T1,
    }),
  }),
  combo: (photoId) => ({
    table: 'combos',
    row: comboRow(['g1', 'g2'], photoId, { updatedAt: T1 }),
  }),
}

const HASH = 'a1'.repeat(32)
const NOW = '2026-03-01T00:00:00.000Z'

beforeEach(async () => {
  await resetAppDb({ defaults: false })
})

/** Live photo p1, the piece, and (unless told not to) a live holder row. */
async function seed(kind: Kind, withHolder = true) {
  await db.pieces.add(pieceRow('pc1'))
  await db.photos.add(photoRow('p1', HASH, { updatedAt: T1 }))
  if (withHolder) {
    const { table, row } = HOLDER_ROWS[kind]('p1')
    await db.table(table).add(row)
  }
}

const deletedAt = async (id: string) => (await db.photos.get(id))?.deletedAt

const OTHER_STEP = entryRow('other', 'pc1', 'thrown')

describe.each(PHOTO_HOLDERS)('holder $kind', ({ kind, field }) => {
  test('releasePhoto leaves the photo live', async () => {
    await seed(kind)
    await db.transaction('rw', withPhotoHolders(db, [db.photos]), () =>
      releasePhoto(db, OTHER_STEP, 'p1', NOW),
    )
    expect(await deletedAt('p1')).toBeUndefined()
  })

  test('releasePhoto releases it without the holder row', async () => {
    await seed(kind, false)
    await db.transaction('rw', withPhotoHolders(db, [db.photos]), () =>
      releasePhoto(db, OTHER_STEP, 'p1', NOW),
    )
    expect(await deletedAt('p1')).toBe(NOW)
  })

  test('releaseSwatch returns false and leaves the photo live', async () => {
    await seed(kind)
    const released = await db.transaction(
      'rw',
      withPhotoHolders(db, [db.photos]),
      () => releaseSwatch(db, 'p1', NOW),
    )
    expect(released).toBe(false)
    expect(await deletedAt('p1')).toBeUndefined()
  })

  test('releaseSwatch releases it without the holder row', async () => {
    await seed(kind, false)
    const released = await db.transaction(
      'rw',
      withPhotoHolders(db, [db.photos]),
      () => releaseSwatch(db, 'p1', NOW),
    )
    expect(released).toBe(true)
    expect(await deletedAt('p1')).toBe(NOW)
  })

  test('releaseDropped releases nothing and leaves the photo live', async () => {
    await seed(kind)
    const drop = { photoId: 'p1', pieceId: 'pc1', entryId: 'other' }
    expect(await releaseDropped(db, [drop])).toBe(0)
    expect(await deletedAt('p1')).toBeUndefined()
  })

  test('releaseDropped releases it without the holder row', async () => {
    await seed(kind, false)
    const drop = { photoId: 'p1', pieceId: 'pc1', entryId: 'other' }
    expect(await releaseDropped(db, [drop])).toBe(1)
    expect(await deletedAt('p1')).toBeDefined()
  })

  describe('a backup that deletes the only other step showing the photo', () => {
    const DELETED = '2026-11-04T09:00:00.000Z'
    const run = async (withHolder: boolean) => {
      await seed(kind, withHolder)
      await db.entries.add(
        entryRow('other', 'pc1', 'thrown', { photoId: 'p1', updatedAt: T1 }),
      )
      const json: BackupJson = {
        version: 1,
        exportedAt: '2026-11-05T12:00:00.000Z',
        pieces: [],
        entries: [{ ...OTHER_STEP, photoId: 'p1', deletedAt: DELETED }],
        glazeApps: [],
        glazes: [],
        clays: [],
        settings: null,
        photos: [photoRow('p1', HASH, { width: 10, height: 20 })],
      }
      const zip = zipSync({
        'glazette.json': strToU8(JSON.stringify(json)),
        [`photos/${HASH}.jpg`]: strToU8('full'),
        [`thumbs/${HASH}.jpg`]: strToU8('thumb'),
      })
      await importZip(
        new Blob([zip as BlobPart], { type: 'application/zip' }),
        lenientBytes,
      )
    }

    test('leaves the photo live', async () => {
      await run(true)
      expect((await db.entries.get('other'))?.deletedAt).toBe(DELETED)
      expect(await deletedAt('p1')).toBeUndefined()
    })

    test('releases it without the holder row', async () => {
      await run(false)
      expect(await deletedAt('p1')).toBe(DELETED)
    })
  })

  test('settlePhotos brings back a deleted photo the holder shows', async () => {
    await seed(kind)
    await db.photos.update('p1', { deletedAt: T2, updatedAt: T2 })
    await settlePhotos(db)
    expect(await deletedAt('p1')).toBeUndefined()
  })

  test('re-pointing a merged photo moves the holder row to the survivor', async () => {
    await seed(kind)
    await db.photos.add(photoRow('p2', HASH, { updatedAt: T1 }))
    await db.transaction('rw', withPhotoHolders(db, [db.photos]), () =>
      repointPhotos(db, new Map([['p1', 'p2']])),
    )
    const { table } = HOLDER_ROWS[kind]('p1')
    const [row] = (await db.table(table).toArray()) as Record<string, unknown>[]
    expect(row[field]).toBe('p2')
  })
})
