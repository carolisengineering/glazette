import { GlazetteDB } from './db'
import { putBackSwatch } from './putBackSwatch'
import type { Combo, Glaze, Photo } from './types'

const T1 = '2026-01-01T00:00:00.000Z'
const T2 = '2026-02-01T00:00:00.000Z'
const FUTURE = '2999-01-01T00:00:00.000Z'

let db: GlazetteDB
beforeEach(async () => {
  db = new GlazetteDB(`swatch-${crypto.randomUUID()}`)
  await db.open()
})
afterEach(() => db.delete())

const glaze = (
  id: string,
  name: string,
  extra: Partial<Glaze> = {},
): Glaze => ({
  id,
  name,
  color: '#111111',
  updatedAt: T1,
  ...extra,
})
const photo = (id: string, n: string, extra: Partial<Photo> = {}): Photo => ({
  id,
  hash: n.repeat(64),
  width: 1,
  height: 1,
  takenAt: T1,
  swatch: 1,
  updatedAt: T1,
  blob: new Blob(['x']),
  ...extra,
})
const combo = (extra: Partial<Combo> = {}): Combo => ({
  id: 'combo-1',
  layers: ['g1', 'g2'],
  swatchPhotoId: 'ph1',
  updatedAt: T1,
  ...extra,
})

/** g1 holds ph1; ph2 was dropped from g1 with color #222222. */
async function droppedOnGlaze(
  g1: Partial<Glaze> = {},
  dropped: Partial<Photo> = {},
) {
  await db.glazes.add(glaze('g1', 'Celadon', { swatchPhotoId: 'ph1', ...g1 }))
  await db.photos.bulkAdd([
    photo('ph1', 'a'),
    photo('ph2', 'b', {
      deletedAt: T2,
      lastGlazeId: 'g1',
      lastColor: '#222222',
      ...dropped,
    }),
  ])
}

test('a swatch goes back on its glaze with its color, and the swatch there goes to Recently Deleted on the glaze', async () => {
  await droppedOnGlaze()

  expect(await putBackSwatch('ph2', db)).toEqual({
    kind: 'glaze',
    name: 'Celadon',
  })

  const g1 = await db.glazes.get('g1')
  expect(g1).toMatchObject({ swatchPhotoId: 'ph2', color: '#222222' })
  const ph2 = await db.photos.get('ph2')
  expect(ph2?.deletedAt).toBeUndefined()
  expect(ph2?.lastGlazeId).toBeUndefined()
  expect(ph2?.lastColor).toBeUndefined()
  const ph1 = await db.photos.get('ph1')
  expect(ph1?.deletedAt).toBeTruthy()
  expect(ph1?.lastGlazeId).toBe('g1')
  expect(ph1?.lastColor).toBe('#111111')
  expect(ph1?.lastComboId).toBeUndefined()
})

test('put back can be undone by putting back the swatch it replaced', async () => {
  await droppedOnGlaze()

  await putBackSwatch('ph2', db)
  expect(await putBackSwatch('ph1', db)).toEqual({
    kind: 'glaze',
    name: 'Celadon',
  })

  expect(await db.glazes.get('g1')).toMatchObject({
    swatchPhotoId: 'ph1',
    color: '#111111',
  })
  const ph1 = await db.photos.get('ph1')
  expect(ph1?.deletedAt).toBeUndefined()
  expect(ph1?.lastGlazeId).toBeUndefined()
  const ph2 = await db.photos.get('ph2')
  expect(ph2?.deletedAt).toBeTruthy()
  expect(ph2?.lastGlazeId).toBe('g1')
  expect(ph2?.lastColor).toBe('#222222')
})

test('a replaced swatch another live glaze still links stays live with no place', async () => {
  await droppedOnGlaze()
  await db.glazes.add(glaze('g3', 'Twin', { swatchPhotoId: 'ph1' }))

  await putBackSwatch('ph2', db)

  const ph1 = await db.photos.get('ph1')
  expect(ph1?.deletedAt).toBeUndefined()
  expect(ph1?.lastGlazeId).toBeUndefined()
  expect(ph1?.lastColor).toBeUndefined()
})

test('a deleted glaze comes back with its swatch', async () => {
  await droppedOnGlaze({ deletedAt: T2, color: '#999999' })

  await putBackSwatch('ph2', db)

  const g1 = await db.glazes.get('g1')
  expect(g1?.deletedAt).toBeUndefined()
  expect(g1?.color).toBe('#222222')
  expect(g1?.swatchPhotoId).toBe('ph2')
})

test('a bad stored color leaves the glaze color', async () => {
  await droppedOnGlaze({}, { lastColor: 'red' })

  await putBackSwatch('ph2', db)

  expect(await db.glazes.get('g1')).toMatchObject({
    swatchPhotoId: 'ph2',
    color: '#111111',
  })
})

test('a combo photo goes back on its combo, bringing back the combo and its deleted glazes', async () => {
  await db.glazes.bulkAdd([
    glaze('g1', 'Celadon'),
    glaze('g2', 'Tenmoku', { deletedAt: T2 }),
  ])
  await db.combos.add(combo({ deletedAt: T2 }))
  await db.photos.bulkAdd([
    photo('ph1', 'a', { deletedAt: T2 }),
    photo('ph2', 'b', { deletedAt: T2, lastComboId: 'combo-1' }),
  ])

  expect(await putBackSwatch('ph2', db)).toEqual({
    kind: 'combo',
    name: 'Celadon over Tenmoku',
  })

  const c = await db.combos.get('combo-1')
  expect(c?.deletedAt).toBeUndefined()
  expect(c?.swatchPhotoId).toBe('ph2')
  expect((await db.glazes.get('g2'))?.deletedAt).toBeUndefined()
  expect((await db.photos.get('ph2'))?.deletedAt).toBeUndefined()
})

test('the photo a combo photo replaces goes to Recently Deleted on the combo', async () => {
  await db.glazes.bulkAdd([glaze('g1', 'Celadon'), glaze('g2', 'Tenmoku')])
  await db.combos.add(combo())
  await db.photos.bulkAdd([
    photo('ph1', 'a'),
    photo('ph2', 'b', { deletedAt: T2, lastComboId: 'combo-1' }),
  ])

  await putBackSwatch('ph2', db)

  expect((await db.combos.get('combo-1'))?.swatchPhotoId).toBe('ph2')
  const ph1 = await db.photos.get('ph1')
  expect(ph1?.deletedAt).toBeTruthy()
  expect(ph1?.lastComboId).toBe('combo-1')
  expect(ph1?.lastGlazeId).toBeUndefined()
  expect(ph1?.lastColor).toBeUndefined()
})

test('a combo with a layer glaze missing from this device is put back with no name', async () => {
  await db.glazes.add(glaze('g1', 'Celadon'))
  await db.combos.add(combo({ deletedAt: T2 }))
  await db.photos.bulkAdd([
    photo('ph1', 'a', { deletedAt: T2 }),
    photo('ph2', 'b', { deletedAt: T2, lastComboId: 'combo-1' }),
  ])

  expect(await putBackSwatch('ph2', db)).toEqual({ kind: 'combo' })
  expect((await db.combos.get('combo-1'))?.swatchPhotoId).toBe('ph2')
})

test("each write is dated past the row's last change", async () => {
  await db.glazes.bulkAdd([
    glaze('g1', 'Celadon', { updatedAt: FUTURE }),
    glaze('g2', 'Tenmoku', { deletedAt: T2, updatedAt: FUTURE }),
  ])
  await db.combos.add(combo({ deletedAt: T2, updatedAt: FUTURE }))
  await db.photos.bulkAdd([
    photo('ph1', 'a', { updatedAt: FUTURE }),
    photo('ph2', 'b', {
      deletedAt: T2,
      lastComboId: 'combo-1',
      updatedAt: FUTURE,
    }),
  ])

  await putBackSwatch('ph2', db)

  const written = [
    await db.combos.get('combo-1'),
    await db.glazes.get('g2'),
    await db.photos.get('ph2'),
    await db.photos.get('ph1'),
  ]
  for (const row of written) expect((row?.updatedAt ?? '') > FUTURE).toBe(true)
})

test('nothing happens for a live, purged or placeless photo, or a missing glaze', async () => {
  await db.glazes.add(glaze('g1', 'Celadon'))
  await db.photos.bulkAdd([
    photo('live', 'a', { lastGlazeId: 'g1' }),
    photo('purged', 'b', { deletedAt: T2, purgedAt: T2, lastGlazeId: 'g1' }),
    photo('placeless', 'c', { deletedAt: T2 }),
    photo('orphan', 'd', { deletedAt: T2, lastGlazeId: 'gone' }),
  ])
  const before = {
    photos: await db.photos.toArray(),
    glazes: await db.glazes.toArray(),
  }

  for (const id of ['live', 'purged', 'placeless', 'orphan', 'nope']) {
    expect(await putBackSwatch(id, db)).toBeUndefined()
  }

  expect(await db.photos.toArray()).toEqual(before.photos)
  expect(await db.glazes.toArray()).toEqual(before.glazes)
})
