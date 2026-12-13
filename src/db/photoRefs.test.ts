import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resetAppDb } from '../test/appDb'
import { comboRow, entryRow, glazeRow, pieceRow, T1 } from '../test/rows'
import { db } from './db'
import {
  holderTables,
  isPhotoShown,
  shownPhotoIds,
  withPhotoHolders,
} from './photoRefs'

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

test('isPhotoShown is true for each live holder on its own', async () => {
  await liveRows()
  expect(await isPhotoShown(db, 'p1')).toBe(true)
  expect(await isPhotoShown(db, 'p2')).toBe(true)
  expect(await isPhotoShown(db, 'p3')).toBe(true)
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

test('photoRefs.ts has no runtime import of the database, sync, backup or photos', () => {
  const src = readFileSync(join(__dirname, 'photoRefs.ts'), 'utf8')
  const sources = [
    ...src.matchAll(/^import\s+(?!type\b)[^'"]*['"]([^'"]+)['"]/gm),
  ].map((m) => m[1])
  const all = [...src.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)]
  expect(all.length).toBeGreaterThan(0)
  for (const s of sources) {
    expect(s, s).not.toMatch(/^\.\/db$|^\.\.\/(sync|backup|photos)(\/|$)/)
  }
})
