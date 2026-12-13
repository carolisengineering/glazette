import { changedAt } from '../db/changeTime'
import { GlazetteDB } from '../db/db'
import { DEFAULT_GLAZE_COLOR } from '../db/seed'
import type { Glaze, Photo } from '../db/types'
import { glazeRow, pieceRow, T1, T2, T3 } from '../test/rows'
import { mergeByName } from './firstSignIn'
import { quietly } from './track'

let db: GlazetteDB

beforeEach(async () => {
  db = new GlazetteDB(`first-sign-in-${crypto.randomUUID()}`)
  await db.open()
})

afterEach(async () => {
  await db.delete()
})

const piece = pieceRow
const glaze = (id: string, name: string, extra: Partial<Glaze> = {}): Glaze =>
  glazeRow(id, name, { color: '#112233', updatedAt: T1, ...extra })

describe('mergeByName', () => {
  // The account's rows are already stored here (a pull wrote them) when the
  // merge runs; accountIds says which rows came from the account.
  test('joins same-named glazes and clays', async () => {
    await quietly(db, async () => {
      await db.clays.bulkAdd([
        { id: 'lc', name: 'White stoneware', updatedAt: T1 },
        { id: 'ac', name: 'White stoneware', updatedAt: T2 },
        { id: 'lc2', name: 'Red', updatedAt: T1 },
      ])
      await db.glazes.bulkAdd([
        glaze('lg', ' shino'),
        glaze('ag', 'Shino', { updatedAt: T2 }),
        glaze('lg2', 'Celadon'),
      ])
      await db.pieces.bulkAdd([
        piece('p1', { clayId: 'lc' }),
        piece('p2', { clayId: 'lc2' }),
      ])
      await db.glazeApps.bulkAdd([
        {
          id: 'a1',
          entryId: 'e1',
          pieceId: 'p1',
          glazeId: 'lg',
          order: 0,
          updatedAt: T1,
        },
        {
          id: 'a2',
          entryId: 'e1',
          pieceId: 'p1',
          glazeId: 'lg2',
          order: 1,
          updatedAt: T1,
        },
      ])
      await db.settings.add({
        id: 'app',
        defaultCone: '6',
        bisqueNote: 'b',
        firedNote: 'f',
        defaultClayId: 'lc',
        updatedAt: T1,
      })
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set(['ac']) })

    expect(await db.pieces.get('p1')).toMatchObject({
      clayId: 'ac',
      updatedAt: '2026-01-01T00:00:00.001Z',
      dirty: 1,
    })
    expect(await db.pieces.get('p2')).toMatchObject({
      clayId: 'lc2',
      updatedAt: T1,
    })
    expect(await db.glazeApps.get('a1')).toMatchObject({
      glazeId: 'ag',
      dirty: 1,
    })
    expect((await db.glazeApps.get('a2'))?.glazeId).toBe('lg2')
    expect(await db.settings.get('app')).toMatchObject({
      defaultClayId: 'ac',
      dirty: 1,
    })
    for (const [table, id] of [
      [db.clays, 'lc'],
      [db.glazes, 'lg'],
    ] as const) {
      const row = await table.get(id)
      expect(row?.deletedAt).toBeTruthy()
      expect(row?.dirty).toBe(1)
    }
    expect((await db.clays.get('ac'))?.deletedAt).toBeUndefined()
    expect((await db.glazes.get('lg2'))?.deletedAt).toBeUndefined()
  })

  test('a moved piece changes 1 ms after its last change, deleted or not', async () => {
    await quietly(db, async () => {
      await db.clays.bulkAdd([
        { id: 'lc', name: 'Porcelain', updatedAt: T1 },
        { id: 'ac', name: 'Porcelain', updatedAt: T1 },
      ])
      await db.pieces.bulkAdd([
        piece('no-time', { clayId: 'lc', updatedAt: undefined }),
        piece('garbled', { clayId: 'lc', updatedAt: 'garbage' }),
        piece('deleted', { clayId: 'lc', updatedAt: T1, deletedAt: T2 }),
      ])
    })

    await mergeByName(db, { glaze: new Set(), clay: new Set(['ac']) })

    expect(await db.pieces.get('no-time')).toMatchObject({
      clayId: 'ac',
      updatedAt: '1970-01-01T00:00:00.001Z',
    })
    expect((await db.pieces.get('garbled'))?.updatedAt).toBe(
      '1970-01-01T00:00:00.001Z',
    )
    const deleted = await db.pieces.get('deleted')
    expect(deleted).toMatchObject({ clayId: 'ac', deletedAt: T2 })
    expect(changedAt(deleted ?? {})).toBe('2026-02-01T00:00:00.001Z')
  })

  test('leaves a deleted account row alone', async () => {
    await quietly(db, async () => {
      await db.glazes.bulkAdd([
        glaze('lg', 'Shino'),
        glaze('ag', 'Shino', { updatedAt: T2, deletedAt: T2 }),
      ])
    })
    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })
    expect((await db.glazes.get('lg'))?.deletedAt).toBeUndefined()
  })

  const details = { color: '#aa0000', cone: '10', notes: 'Runs on verticals' }

  test("the merge keeps this device's later glaze details", async () => {
    await quietly(db, async () => {
      await db.glazes.bulkAdd([
        glaze('lg', ' shino', { ...details, updatedAt: T3 }),
        glaze('ag', 'Shino', {
          color: DEFAULT_GLAZE_COLOR,
          cone: '6',
          updatedAt: T2,
        }),
      ])
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })

    const merged = await db.glazes.get('ag')
    expect(merged).toMatchObject({ name: 'Shino', ...details, dirty: 1 })
    expect(merged?.deletedAt).toBeUndefined()
    expect(changedAt(merged ?? {}) > T3).toBe(true)
    expect((await db.glazes.get('lg'))?.deletedAt).toBeTruthy()
  })

  test('on a tie the merge fills in what the account glaze lacks', async () => {
    await quietly(db, async () => {
      await db.glazes.bulkAdd([
        glaze('lg', 'shino', { ...details, updatedAt: T2 }),
        glaze('ag', 'Shino', {
          color: DEFAULT_GLAZE_COLOR,
          cone: '6',
          updatedAt: T2,
        }),
        glaze('lg2', 'Celadon', { ...details, updatedAt: T2 }),
        glaze('ag2', 'Celadon', { color: '#00aa00', notes: '', updatedAt: T2 }),
      ])
    })

    await mergeByName(db, {
      glaze: new Set(['ag', 'ag2']),
      clay: new Set(),
    })

    // Its own cone stays; the default color and missing notes are filled.
    expect(await db.glazes.get('ag')).toMatchObject({
      name: 'Shino',
      color: '#aa0000',
      cone: '6',
      notes: 'Runs on verticals',
      dirty: 1,
    })
    // Its own color stays; the missing cone and empty notes are filled.
    expect(await db.glazes.get('ag2')).toMatchObject({
      name: 'Celadon',
      color: '#00aa00',
      cone: '10',
      notes: 'Runs on verticals',
      dirty: 1,
    })
  })

  test('the merge keeps the account glaze when it changed later', async () => {
    const account = glaze('ag', 'Shino', {
      color: DEFAULT_GLAZE_COLOR,
      updatedAt: T3,
    })
    await quietly(db, async () => {
      await db.glazes.bulkAdd([
        glaze('lg', 'Shino', { ...details, updatedAt: T2 }),
        account,
      ])
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })

    expect(await db.glazes.get('ag')).toEqual(account)
    expect((await db.glazes.get('lg'))?.deletedAt).toBeTruthy()
  })

  const swatchPhoto = (id: string): Photo => ({
    id,
    hash: id.padEnd(64, '0'),
    width: 600,
    height: 600,
    takenAt: T1,
    swatch: 1,
    updatedAt: T1,
  })

  test('mergeByName carries a local swatch onto an account glaze that has none, even when the account glaze changed later', async () => {
    await quietly(db, async () => {
      await db.photos.add(swatchPhoto('sw1'))
      await db.glazes.bulkAdd([
        glaze('lg', 'Shino', {
          ...details,
          swatchPhotoId: 'sw1',
          updatedAt: T2,
        }),
        glaze('ag', 'Shino', {
          color: '#00aa00',
          cone: '6',
          updatedAt: T3,
        }),
      ])
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })

    // The swatch and its color come over; the account's other details stay.
    const merged = await db.glazes.get('ag')
    expect(merged).toMatchObject({
      swatchPhotoId: 'sw1',
      color: '#aa0000',
      cone: '6',
      dirty: 1,
    })
    expect(merged?.notes).toBeUndefined()
    expect((await db.glazes.get('lg'))?.deletedAt).toBeTruthy()
    expect((await db.photos.get('sw1'))?.deletedAt).toBeUndefined()
  })

  test('mergeByName dates a carried swatch past an account glaze dated in the future', async () => {
    const future = '2099-01-01T00:00:00.000Z'
    await quietly(db, async () => {
      await db.photos.add(swatchPhoto('sw1'))
      await db.glazes.bulkAdd([
        glaze('lg', 'Shino', {
          ...details,
          swatchPhotoId: 'sw1',
          updatedAt: T2,
        }),
        glaze('ag', 'Shino', {
          color: '#00aa00',
          cone: '6',
          updatedAt: future,
        }),
      ])
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })

    const merged = await db.glazes.get('ag')
    expect(merged?.swatchPhotoId).toBe('sw1')
    expect((merged?.updatedAt ?? '') > future).toBe(true)
  })

  test("mergeByName keeps an account glaze's swatch and its color when the newer local glaze has none", async () => {
    await quietly(db, async () => {
      await db.photos.add(swatchPhoto('asw'))
      await db.glazes.bulkAdd([
        glaze('lg', 'Shino', { ...details, updatedAt: T3 }),
        glaze('ag', 'Shino', {
          color: '#00aa00',
          swatchPhotoId: 'asw',
          updatedAt: T2,
        }),
      ])
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })

    // Its other details still come from the newer local glaze.
    expect(await db.glazes.get('ag')).toMatchObject({
      swatchPhotoId: 'asw',
      color: '#00aa00',
      cone: '10',
      notes: 'Runs on verticals',
    })
    expect((await db.photos.get('asw'))?.deletedAt).toBeUndefined()
  })

  test("mergeByName with swatches on both keeps the newer and deletes the other's photo", async () => {
    await quietly(db, async () => {
      await db.photos.bulkAdd([
        swatchPhoto('lsw'),
        swatchPhoto('asw'),
        swatchPhoto('lsw2'),
        swatchPhoto('asw2'),
      ])
      await db.glazes.bulkAdd([
        // This device's changed later.
        glaze('lg', 'Shino', {
          color: '#aa0000',
          swatchPhotoId: 'lsw',
          updatedAt: T3,
        }),
        glaze('ag', 'Shino', {
          color: '#00aa00',
          swatchPhotoId: 'asw',
          updatedAt: T2,
        }),
        // The account's changed later.
        glaze('lg2', 'Celadon', {
          color: '#aa0000',
          swatchPhotoId: 'lsw2',
          updatedAt: T2,
        }),
        glaze('ag2', 'Celadon', {
          color: '#00aa00',
          swatchPhotoId: 'asw2',
          updatedAt: T3,
        }),
      ])
    })

    await mergeByName(db, {
      glaze: new Set(['ag', 'ag2']),
      clay: new Set(),
    })

    expect(await db.glazes.get('ag')).toMatchObject({
      swatchPhotoId: 'lsw',
      color: '#aa0000',
    })
    expect(await db.glazes.get('ag2')).toMatchObject({
      swatchPhotoId: 'asw2',
      color: '#00aa00',
    })
    for (const id of ['lsw', 'asw2']) {
      expect((await db.photos.get(id))?.deletedAt).toBeUndefined()
    }
    for (const id of ['asw', 'lsw2']) {
      const row = await db.photos.get(id)
      expect(row?.deletedAt).toBeTruthy()
      expect(row?.dirty).toBe(1)
    }
  })

  test("a piece's plan moves to the account's glaze too", async () => {
    await quietly(db, async () => {
      await db.glazes.bulkAdd([
        glaze('lg', ' shino'),
        glaze('ag', 'Shino', { updatedAt: T2 }),
      ])
      await db.pieces.add(
        piece('p', {
          glazePlan: [{ glazeId: 'lg', dips: 2 }, { glazeId: 'other' }],
        }),
      )
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set() })

    const row = await db.pieces.get('p')
    expect(row?.glazePlan).toEqual([
      { glazeId: 'ag', dips: 2 },
      { glazeId: 'other' },
    ])
    expect(row?.updatedAt).toBe('2026-01-01T00:00:00.001Z')
    expect(row?.dirty).toBe(1)
  })

  test('a piece needing both a clay and a plan rewrite keeps both', async () => {
    await quietly(db, async () => {
      await db.clays.bulkAdd([
        { id: 'lc', name: 'Red', updatedAt: T1 },
        { id: 'ac', name: 'Red', updatedAt: T2 },
      ])
      await db.glazes.bulkAdd([
        glaze('lg', 'Shino'),
        glaze('ag', 'Shino', { updatedAt: T2 }),
      ])
      await db.pieces.add(
        piece('p', { clayId: 'lc', glazePlan: [{ glazeId: 'lg' }] }),
      )
    })

    await mergeByName(db, { glaze: new Set(['ag']), clay: new Set(['ac']) })

    expect(await db.pieces.get('p')).toMatchObject({
      clayId: 'ac',
      glazePlan: [{ glazeId: 'ag' }],
      updatedAt: '2026-01-01T00:00:00.001Z',
      dirty: 1,
    })
  })
})
