import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { quietly } from '../sync/track'
import { resetAppDb } from '../test/appDb'
import { comboRow, entryRow, glazeRow, pieceRow, T1 } from '../test/rows'
import { justAfter } from './changeTime'
import { db } from './db'
import {
  holderTables,
  isPhotoShown,
  repointPhotos,
  shownPhotoIds,
  undeleted,
  undeletePhoto,
  withPhotoHolders,
} from './photoRefs'
import type { Photo } from './types'

beforeEach(async () => {
  await resetAppDb({ defaults: false })
})

const names = (tables: { name: string }[]) => tables.map((t) => t.name)

test('holderTables lists each holder table once, in holder order', () => {
  expect(names(holderTables(db))).toEqual(['entries', 'glazes', 'combos'])
})

test('withPhotoHolders adds the holder tables a list is missing', () => {
  expect(names(withPhotoHolders(db, [db.pieces, db.entries]))).toEqual([
    'pieces',
    'entries',
    'glazes',
    'combos',
  ])
})

const liveRows = async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(entryRow('e1', 'pc', 'bisqued', { photoId: 'p1' }))
  await db.glazes.add(glazeRow('g1', 'Blue', { swatchPhotoId: 'p2' }))
  await db.combos.add(comboRow(['g1', 'g2'], 'p3'))
}

test('shownPhotoIds collects the ids live steps, glazes and combos link', async () => {
  await liveRows()
  expect(await shownPhotoIds(db)).toEqual(new Set(['p1', 'p2', 'p3']))
})

test('deleted holders add nothing', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'p1', deletedAt: T1 }),
  )
  await db.glazes.add(
    glazeRow('g1', 'Blue', { swatchPhotoId: 'p2', deletedAt: T1 }),
  )
  await db.combos.add(comboRow(['g1', 'g2'], 'p3', { deletedAt: T1 }))
  expect((await shownPhotoIds(db)).size).toBe(0)
})

test('a step with no photo and a glaze with no swatch add nothing', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(entryRow('e1', 'pc', 'bisqued'))
  await db.glazes.add(glazeRow('g1', 'Blue'))
  const ids = await shownPhotoIds(db)
  expect(ids.size).toBe(0)
  expect(ids.has(undefined as unknown as string)).toBe(false)
})

test('a step on a deleted piece still counts', async () => {
  await db.pieces.add(pieceRow('pc', { deletedAt: T1 }))
  await db.entries.add(entryRow('e1', 'pc', 'bisqued', { photoId: 'p1' }))
  expect(await shownPhotoIds(db)).toEqual(new Set(['p1']))
  expect(await isPhotoShown(db, 'p1')).toBe(true)
})

test.each([
  [
    'step',
    async () => {
      await db.pieces.add(pieceRow('pc'))
      await db.entries.add(entryRow('e1', 'pc', 'bisqued', { photoId: 'p1' }))
    },
  ],
  [
    'glaze',
    async () => {
      await db.glazes.add(glazeRow('g1', 'Blue', { swatchPhotoId: 'p1' }))
    },
  ],
  [
    'combo',
    async () => {
      await db.combos.add(comboRow(['g1', 'g2'], 'p1'))
    },
  ],
])('isPhotoShown is true for a live %s on its own', async (_name, seed) => {
  await seed()
  expect(await isPhotoShown(db, 'p1')).toBe(true)
})

test('a photo linked by a deleted row and a live row is shown', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'p1', deletedAt: T1 }),
  )
  await db.entries.add(entryRow('e2', 'pc', 'bisqued', { photoId: 'p1' }))
  await db.glazes.add(
    glazeRow('g1', 'Blue', { swatchPhotoId: 'p2', deletedAt: T1 }),
  )
  await db.combos.add(comboRow(['g1', 'g2'], 'p2'))
  expect(await shownPhotoIds(db)).toEqual(new Set(['p1', 'p2']))
  expect(await isPhotoShown(db, 'p1')).toBe(true)
  expect(await isPhotoShown(db, 'p2')).toBe(true)
})

test('isPhotoShown is false when only deleted rows link the photo or nothing does', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'p1', deletedAt: T1 }),
  )
  await db.glazes.add(
    glazeRow('g1', 'Blue', { swatchPhotoId: 'p2', deletedAt: T1 }),
  )
  await db.combos.add(comboRow(['g1', 'g2'], 'p3', { deletedAt: T1 }))
  expect(await isPhotoShown(db, 'p1')).toBe(false)
  expect(await isPhotoShown(db, 'p2')).toBe(false)
  expect(await isPhotoShown(db, 'p3')).toBe(false)
  expect(await isPhotoShown(db, 'nothing')).toBe(false)
})

const repoint = (pairs: [string, string][]) =>
  db.transaction('rw', withPhotoHolders(db, []), () =>
    repointPhotos(db, new Map(pairs)),
  )

test('repointPhotos moves a step, a glaze and a combo to the new photo', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(entryRow('e1', 'pc', 'bisqued', { photoId: 'a' }))
  await db.glazes.add(glazeRow('g1', 'Blue', { swatchPhotoId: 'a' }))
  await db.combos.add(comboRow(['g1', 'g2'], 'a'))
  await repoint([['a', 'b']])
  expect((await db.entries.get('e1'))?.photoId).toBe('b')
  expect((await db.glazes.get('g1'))?.swatchPhotoId).toBe('b')
  expect((await db.combos.toArray())[0].swatchPhotoId).toBe('b')
})

test('repointPhotos moves a deleted step too', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'a', deletedAt: T1 }),
  )
  await repoint([['a', 'b']])
  expect((await db.entries.get('e1'))?.photoId).toBe('b')
})

test('repointPhotos follows a chain to its end', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(entryRow('e1', 'pc', 'bisqued', { photoId: 'a' }))
  await repoint([
    ['a', 'b'],
    ['b', 'c'],
  ])
  expect((await db.entries.get('e1'))?.photoId).toBe('c')
})

test('repointPhotos returns on a loop and lands where the walk first repeats', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.bulkAdd([
    entryRow('e1', 'pc', 'bisqued', { photoId: 'x' }),
    entryRow('e2', 'pc', 'bisqued', { photoId: 'a' }),
    entryRow('e3', 'pc', 'bisqued', { photoId: 'b' }),
  ])
  await repoint([
    ['x', 'a'],
    ['a', 'b'],
    ['b', 'a'],
  ])
  expect((await db.entries.get('e1'))?.photoId).toBe('a')
  expect((await db.entries.get('e2'))?.photoId).toBe('a')
  expect((await db.entries.get('e3'))?.photoId).toBe('b')
})

test('repointPhotos dates each moved row just after its earlier change', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'a', updatedAt: T1 }),
  )
  await db.glazes.add(
    glazeRow('g1', 'Blue', { swatchPhotoId: 'a', updatedAt: T1 }),
  )
  await db.combos.add(comboRow(['g1', 'g2'], 'a', { updatedAt: T1 }))
  await repoint([['a', 'b']])
  expect((await db.entries.get('e1'))?.updatedAt).toBe(justAfter(T1))
  expect((await db.glazes.get('g1'))?.updatedAt).toBe(justAfter(T1))
  expect((await db.combos.toArray())[0].updatedAt).toBe(justAfter(T1))
})

test('repointPhotos leaves a row that links another photo untouched', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'a', updatedAt: T1 }),
  )
  await db.entries.add(
    entryRow('e2', 'pc', 'bisqued', { photoId: 'z', updatedAt: T1 }),
  )
  await db.entries.toCollection().modify((e) => {
    delete e.dirty
  })
  await repoint([['a', 'b']])
  const moved = await db.entries.get('e1')
  const same = await db.entries.get('e2')
  expect(moved?.dirty).toBe(1)
  expect(same?.photoId).toBe('z')
  expect(same?.updatedAt).toBe(T1)
  expect(same?.dirty).toBeUndefined()
})

test('repointPhotos does not write a glaze or combo that links another photo', async () => {
  await quietly(db, async () => {
    await db.glazes.add(
      glazeRow('g1', 'Blue', { swatchPhotoId: 'z', updatedAt: T1 }),
    )
    await db.combos.add(comboRow(['g1', 'g2'], 'z', { updatedAt: T1 }))
  })
  await repoint([['a', 'b']])
  const glaze = await db.glazes.get('g1')
  const [combo] = await db.combos.toArray()
  expect(glaze?.swatchPhotoId).toBe('z')
  expect(glaze?.updatedAt).toBe(T1)
  expect(glaze?.dirty).toBeUndefined()
  expect(combo.swatchPhotoId).toBe('z')
  expect(combo.updatedAt).toBe(T1)
  expect(combo.dirty).toBeUndefined()
})

test('repointPhotos with an empty map changes nothing', async () => {
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(
    entryRow('e1', 'pc', 'bisqued', { photoId: 'a', updatedAt: T1 }),
  )
  await db.entries.toCollection().modify((e) => {
    delete e.dirty
  })
  await repoint([])
  const row = await db.entries.get('e1')
  expect(row?.photoId).toBe('a')
  expect(row?.updatedAt).toBe(T1)
  expect(row?.dirty).toBeUndefined()
})

test('photoRefs.ts has no runtime import of the database, sync, backup or photos', () => {
  const src = readFileSync(join(__dirname, 'photoRefs.ts'), 'utf8')
  const sources = [
    ...src.matchAll(/^import\s+(?!type\b)[^'"]*['"]([^'"]+)['"]/gm),
  ].map((m) => m[1])
  expect(sources.length).toBeGreaterThan(0)
  for (const s of sources) {
    expect(s, s).not.toMatch(/^\.\/db$|^\.\.\/(sync|backup|photos)(\/|$)/)
  }
})

describe('undeleted', () => {
  const T2 = '2026-11-03T09:00:00.000Z'
  const FUTURE = '2099-01-01T00:00:00.000Z'
  const gone = (updatedAt: string): Photo => ({
    id: 'p1',
    hash: 'h',
    takenAt: T1,
    width: 1,
    height: 1,
    updatedAt,
    deletedAt: T1,
    lastPieceId: 'pc',
    lastEntryId: 'e1',
    lastStage: 'glazed',
    lastGlazeId: 'g1',
    lastComboId: 'c1',
    lastColor: '#111111',
  })

  test('clears the delete and every remembered place, dated now', () => {
    const changes = undeleted(gone(T1), T2)
    for (const key of [
      'deletedAt',
      'lastPieceId',
      'lastEntryId',
      'lastStage',
      'lastGlazeId',
      'lastComboId',
      'lastColor',
    ]) {
      expect(changes).toHaveProperty(key, undefined)
    }
    expect(changes.updatedAt).toBe(T2)
  })

  test('is dated past a delete that is ahead of the clock', () => {
    expect((undeleted(gone(FUTURE), T2).updatedAt ?? '') > FUTURE).toBe(true)
  })

  test('undeletePhoto brings the photo back dated past its delete', async () => {
    await db.photos.add(gone(FUTURE))
    await undeletePhoto(db, gone(FUTURE), T2)
    const row = await db.photos.get('p1')
    expect(row?.deletedAt).toBeUndefined()
    expect((row?.updatedAt ?? '') > FUTURE).toBe(true)
  })
})
