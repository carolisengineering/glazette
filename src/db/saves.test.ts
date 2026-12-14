import { resetAppDb } from '../test/appDb'
import { processedPhoto } from '../test/photos'
import { seedGlaze } from '../test/seed'
import * as combos from './combos'
import { comboId } from './combos'
import { db } from './db'
import * as glazePlan from './glazePlan'
import * as ops from './ops'
import { addStageEntry, createPiece, softDelete, toIsoDate } from './ops'
import {
  finishNewPiece,
  logStage,
  savePieceEdit,
  savePlan,
  saveStepEdit,
  saveTileCombo,
} from './saves'
import { DEFAULT_SETTINGS } from './seed'
import * as stepEdits from './stepEdits'

beforeEach(() => resetAppDb())
afterEach(() => vi.restoreAllMocks())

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
  await expect(
    savePlan(pieceId, [{ key: '1', name: 'Tenmoku' }]),
  ).rejects.toThrow('quota')
  expect(await db.glazes.count()).toBe(before)
  expect((await db.glazes.toArray()).some((g) => g.name === 'Tenmoku')).toBe(
    false,
  )
})

test('savePlan with the same plan again reports no change', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const rows = [{ key: '1', name: 'Tenmoku' }]
  await savePlan(pieceId, rows)
  expect(await savePlan(pieceId, rows)).toBe(false)
})

test('logStage adds a Glazed step with a photo, a library glaze and a newly typed one', async () => {
  const celadon = await seedGlaze('Celadon')
  const pieceId = await createPiece({ name: 'Mug' })
  const entryId = await logStage({
    pieceId,
    stage: 'glazed',
    photo: processedPhoto('g'),
    note: 'two coats',
    glazeRows: [
      { key: '1', glazeId: celadon.id, name: 'Celadon' },
      { key: '2', name: 'Tenmoku' },
    ],
  })
  const entry = await db.entries.get(entryId)
  expect(entry).toMatchObject({ pieceId, stage: 'glazed', note: 'two coats' })
  expect(entry?.photoId).toBeDefined()
  const layers = await db.glazeApps
    .where('entryId')
    .equals(entryId)
    .sortBy('order')
  const tenmoku = (await db.glazes.toArray()).find((g) => g.name === 'Tenmoku')
  expect(layers.map((l) => l.glazeId)).toEqual([celadon.id, tenmoku?.id])
})

test('logStage without glaze rows adds the step and no layers', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const entryId = await logStage({
    pieceId,
    stage: 'trimmed',
    date: '2026-11-02T12:00:00.000Z',
  })
  expect(await db.entries.get(entryId)).toMatchObject({
    stage: 'trimmed',
    date: '2026-11-02T12:00:00.000Z',
  })
  expect(await db.glazeApps.count()).toBe(0)
})

test('logStage that fails leaves no step, no photo and no new glaze', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  const before = {
    glazes: await db.glazes.count(),
    entries: await db.entries.count(),
  }
  vi.spyOn(ops, 'addStageEntry').mockRejectedValueOnce(new Error('quota'))
  await expect(
    logStage({
      pieceId,
      stage: 'glazed',
      photo: processedPhoto('g'),
      glazeRows: [{ key: '1', name: 'Tenmoku' }],
    }),
  ).rejects.toThrow('quota')
  expect(await db.glazes.count()).toBe(before.glazes)
  expect(await db.entries.count()).toBe(before.entries)
  expect(await db.photos.count()).toBe(0)
})

async function seedGlazedStep() {
  const celadon = await seedGlaze('Celadon')
  const pieceId = await createPiece({ name: 'Mug' })
  const entryId = await addStageEntry({
    pieceId,
    stage: 'glazed',
    photo: processedPhoto('old'),
    glazes: [{ glazeId: celadon.id }],
  })
  return { pieceId, entryId, celadon }
}

test('saveStepEdit saves the note and date, swaps the photo, and replaces the layers', async () => {
  const { entryId } = await seedGlazedStep()
  const oldPhotoId = (await db.entries.get(entryId))?.photoId
  const result = await saveStepEdit({
    entryId,
    note: 'second coat',
    date: '2026-03-04',
    photo: processedPhoto('new'),
    glazes: { stepId: entryId, rows: [{ key: '1', name: 'Tenmoku' }] },
  })
  const entry = await db.entries.get(entryId)
  expect(entry?.note).toBe('second coat')
  expect(entry?.date).toBeDefined()
  expect(entry?.photoId).toBeDefined()
  expect(entry?.photoId).not.toBe(oldPhotoId)
  const tenmoku = (await db.glazes.toArray()).find((g) => g.name === 'Tenmoku')
  const live = (await db.glazeApps.where('entryId').equals(entryId).toArray())
    .filter((a) => !a.deletedAt)
    .map((a) => a.glazeId)
  expect(live).toEqual([tenmoku?.id])
  expect(result.glazesChanged).toBe(true)
  expect(result.swap).toBeDefined()
  expect((await db.photos.get(oldPhotoId as string))?.deletedAt).toBeTruthy()
})

test('saveStepEdit stores the given date', async () => {
  const { entryId } = await seedGlazedStep()
  const before = (await db.entries.get(entryId))?.date
  const date = '2026-03-04'
  await saveStepEdit({ entryId, note: '', date })
  const stored = (await db.entries.get(entryId))?.date
  expect(stored).toBe(toIsoDate(date))
  expect(stored).not.toBe(before)
})

test('saveStepEdit without glazes leaves the layers untouched', async () => {
  const { entryId } = await seedGlazedStep()
  const before = await db.glazeApps.where('entryId').equals(entryId).toArray()
  const result = await saveStepEdit({
    entryId,
    note: 'changed',
    date: undefined,
  })
  expect(result.glazesChanged).toBe(false)
  expect((await db.entries.get(entryId))?.note).toBe('changed')
  expect(await db.glazeApps.where('entryId').equals(entryId).toArray()).toEqual(
    before,
  )
})

test('saveStepEdit that fails leaves the note, the layers and the library as they were', async () => {
  const { entryId } = await seedGlazedStep()
  const glazeCount = await db.glazes.count()
  const layers = await db.glazeApps.where('entryId').equals(entryId).toArray()
  vi.spyOn(stepEdits, 'setStepGlazes').mockRejectedValueOnce(new Error('quota'))
  await expect(
    saveStepEdit({
      entryId,
      note: 'lost',
      date: undefined,
      glazes: { stepId: entryId, rows: [{ key: '1', name: 'Tenmoku' }] },
    }),
  ).rejects.toThrow('quota')
  expect((await db.entries.get(entryId))?.note).toBeUndefined()
  expect(await db.glazes.count()).toBe(glazeCount)
  expect(await db.glazeApps.where('entryId').equals(entryId).toArray()).toEqual(
    layers,
  )
})

test('savePieceEdit sets name, form and an existing clay', async () => {
  const clayId = (await db.clays.toArray())[0].id
  const pieceId = await createPiece({ name: 'Mug' })
  const result = await savePieceEdit({
    pieceId,
    name: 'Tall mug',
    form: 'mug',
    clay: { id: clayId },
  })
  expect(result.glazesChanged).toBe(false)
  expect(await db.pieces.get(pieceId)).toMatchObject({
    name: 'Tall mug',
    form: 'mug',
    clayId,
  })
})

test('savePieceEdit with no name clears the name', async () => {
  const pieceId = await createPiece({ name: 'Mug' })
  await savePieceEdit({ pieceId, name: undefined })
  const piece = await db.pieces.get(pieceId)
  expect(piece?.name).toBeUndefined()
})

test('savePieceEdit creates a typed clay and replaces the layers', async () => {
  const { pieceId, entryId } = await seedGlazedStep()
  const clayCount = await db.clays.count()
  const result = await savePieceEdit({
    pieceId,
    name: 'Mug',
    clay: { newName: ' Porcelain ' },
    glazes: { stepId: entryId, rows: [{ key: '1', name: 'Tenmoku' }] },
  })
  const porcelain = (await db.clays.toArray()).filter(
    (c) => c.name === 'Porcelain',
  )
  expect(porcelain).toHaveLength(1)
  expect(await db.clays.count()).toBe(clayCount + 1)
  expect((await db.pieces.get(pieceId))?.clayId).toBe(porcelain[0].id)
  const tenmoku = (await db.glazes.toArray()).find((g) => g.name === 'Tenmoku')
  const live = (await db.glazeApps.where('entryId').equals(entryId).toArray())
    .filter((a) => !a.deletedAt)
    .map((a) => a.glazeId)
  expect(live).toEqual([tenmoku?.id])
  expect(result.glazesChanged).toBe(true)
})

test('savePieceEdit without glazes leaves the layers untouched', async () => {
  const { pieceId, entryId } = await seedGlazedStep()
  const before = await db.glazeApps.where('entryId').equals(entryId).toArray()
  const result = await savePieceEdit({ pieceId, name: 'Renamed' })
  expect(result.glazesChanged).toBe(false)
  expect((await db.pieces.get(pieceId))?.name).toBe('Renamed')
  expect(await db.glazeApps.where('entryId').equals(entryId).toArray()).toEqual(
    before,
  )
})

test('savePieceEdit that fails leaves the piece, no new clay and no new glaze', async () => {
  const { pieceId, entryId } = await seedGlazedStep()
  const clayCount = await db.clays.count()
  const glazeCount = await db.glazes.count()
  vi.spyOn(stepEdits, 'setStepGlazes').mockRejectedValueOnce(new Error('quota'))
  await expect(
    savePieceEdit({
      pieceId,
      name: 'Lost',
      clay: { newName: 'Porcelain' },
      glazes: { stepId: entryId, rows: [{ key: '1', name: 'Tenmoku' }] },
    }),
  ).rejects.toThrow('quota')
  expect((await db.pieces.get(pieceId))?.name).toBe('Mug')
  expect(await db.clays.count()).toBe(clayCount)
  expect(await db.glazes.count()).toBe(glazeCount)
})

test('finishNewPiece creates a piece at the stage with a typed clay and glazes', async () => {
  const celadon = await seedGlaze('Celadon')
  const clayCount = await db.clays.count()
  const glazeCount = await db.glazes.count()
  const id = await finishNewPiece({
    stage: 'glazed',
    name: ' Bowl ',
    form: 'bowl',
    clay: { newName: 'Porcelain' },
    glazeRows: [
      { key: '1', glazeId: celadon.id, name: 'Celadon' },
      { key: '2', name: 'Tenmoku' },
    ],
  })
  const porcelain = (await db.clays.toArray()).find(
    (c) => c.name === 'Porcelain',
  )
  const tenmoku = (await db.glazes.toArray()).find((g) => g.name === 'Tenmoku')
  expect(await db.pieces.get(id)).toMatchObject({
    name: 'Bowl',
    form: 'bowl',
    clayId: porcelain?.id,
  })
  const step = (await db.entries.where('pieceId').equals(id).toArray()).find(
    (e) => e.stage === 'glazed',
  )
  expect(step).toBeDefined()
  const layers = (
    await db.glazeApps
      .where('entryId')
      .equals(step?.id ?? '')
      .toArray()
  )
    .sort((a, b) => a.order - b.order)
    .map((a) => a.glazeId)
  expect(layers).toEqual([celadon.id, tenmoku?.id])
  expect(await db.clays.count()).toBe(clayCount + 1)
  expect(await db.glazes.count()).toBe(glazeCount + 1)
})

test('finishNewPiece on an existing piece changes only the fields that were given', async () => {
  const pieceId = await createPiece({ name: 'Mug', form: 'mug' })
  const clay = (await db.clays.toArray())[0]
  const id = await finishNewPiece({
    pieceId,
    stage: 'thrown',
    clay: { id: clay.id },
  })
  expect(id).toBe(pieceId)
  expect(await db.pieces.get(pieceId)).toMatchObject({
    name: 'Mug',
    form: 'mug',
    clayId: clay.id,
  })
})

test('finishNewPiece on an existing piece adds the glazes to its glaze step', async () => {
  const celadon = await seedGlaze('Celadon')
  const pieceId = await createPiece({ name: 'Mug', stage: 'glazed' })
  await finishNewPiece({
    pieceId,
    stage: 'glazed',
    glazeRows: [{ key: '1', glazeId: celadon.id, name: 'Celadon' }],
  })
  const apps = await db.glazeApps.where('pieceId').equals(pieceId).toArray()
  expect(apps.map((a) => a.glazeId)).toEqual([celadon.id])
})

test('finishNewPiece with no glaze rows creates the piece and no layers', async () => {
  const id = await finishNewPiece({ stage: 'thrown', name: 'Plain' })
  expect((await db.pieces.get(id))?.name).toBe('Plain')
  expect(await db.glazeApps.where('pieceId').equals(id).count()).toBe(0)
})

test('finishNewPiece that fails leaves no piece, no new clay and no new glaze', async () => {
  const pieceCount = await db.pieces.count()
  const clayCount = await db.clays.count()
  const glazeCount = await db.glazes.count()
  vi.spyOn(ops, 'createPiece').mockRejectedValueOnce(new Error('quota'))
  await expect(
    finishNewPiece({
      stage: 'glazed',
      name: 'Lost',
      clay: { newName: 'Porcelain' },
      glazeRows: [{ key: '1', name: 'Tenmoku' }],
    }),
  ).rejects.toThrow('quota')
  expect(await db.pieces.count()).toBe(pieceCount)
  expect(await db.clays.count()).toBe(clayCount)
  expect(await db.glazes.count()).toBe(glazeCount)
})

test('finishNewPiece on an existing piece: a failed save leaves no new clay or glaze', async () => {
  const pieceId = await createPiece({ name: 'Mug', stage: 'glazed' })
  const pieceBefore = await db.pieces.get(pieceId)
  const clayCount = await db.clays.count()
  const glazeCount = await db.glazes.count()
  vi.spyOn(ops, 'addGlazesToPiece').mockRejectedValueOnce(new Error('quota'))
  await expect(
    finishNewPiece({
      pieceId,
      stage: 'glazed',
      clay: { newName: 'Porcelain' },
      glazeRows: [{ key: '1', name: 'Tenmoku' }],
    }),
  ).rejects.toThrow('quota')
  expect(await db.clays.count()).toBe(clayCount)
  expect(await db.glazes.count()).toBe(glazeCount)
  expect(await db.pieces.get(pieceId)).toEqual(pieceBefore)
})

const swatch = () => ({ ...processedPhoto('crop'), color: '#aabbcc' })

test('saveTileCombo saves a combo of two library glazes', async () => {
  const top = await seedGlaze('Celadon')
  const bottom = await seedGlaze('Tenmoku')
  const id = await saveTileCombo({
    bottomId: bottom.id,
    top: { glazeId: top.id },
    image: swatch(),
  })
  expect(id).toBe(comboId([top.id, bottom.id]))
  expect((await db.combos.get(id))?.layers).toEqual([top.id, bottom.id])
})

test('saveTileCombo creates a typed top glaze with the default cone', async () => {
  const bottom = await seedGlaze('Tenmoku')
  const id = await saveTileCombo({
    bottomId: bottom.id,
    top: { newName: 'Shino' },
    image: swatch(),
  })
  const shino = (await db.glazes.toArray()).find((g) => g.name === 'Shino')
  expect(shino?.cone).toBe(DEFAULT_SETTINGS.defaultCone)
  expect((await db.combos.get(id))?.layers).toEqual([shino?.id, bottom.id])
})

test('saveTileCombo reuses a glaze that already has the typed name', async () => {
  const celadon = await seedGlaze('Celadon')
  const bottom = await seedGlaze('Tenmoku')
  const before = await db.glazes.count()
  const id = await saveTileCombo({
    bottomId: bottom.id,
    top: { newName: 'celadon' },
    image: swatch(),
  })
  expect(await db.glazes.count()).toBe(before)
  expect((await db.combos.get(id))?.layers).toEqual([celadon.id, bottom.id])
})

test('saveTileCombo over a saved stack releases the photo it replaces', async () => {
  const top = await seedGlaze('Celadon')
  const bottom = await seedGlaze('Tenmoku')
  const input = { bottomId: bottom.id, top: { glazeId: top.id } }
  const id = await saveTileCombo({ ...input, image: swatch() })
  const oldPhotoId = (await db.combos.get(id))?.swatchPhotoId as string
  await saveTileCombo({
    ...input,
    image: { ...processedPhoto('crop2'), color: '#aabbcc' },
  })
  expect((await db.combos.get(id))?.swatchPhotoId).not.toBe(oldPhotoId)
  expect((await db.photos.get(oldPhotoId))?.deletedAt).toBeTruthy()
})

test('saveTileCombo that fails leaves no new glaze and no photo', async () => {
  const bottom = await seedGlaze('Tenmoku')
  const glazeCount = await db.glazes.count()
  const photoCount = await db.photos.count()
  vi.spyOn(combos, 'saveCombo').mockRejectedValueOnce(new Error('quota'))
  await expect(
    saveTileCombo({
      bottomId: bottom.id,
      top: { newName: 'Shino' },
      image: swatch(),
    }),
  ).rejects.toThrow('quota')
  expect(await db.glazes.count()).toBe(glazeCount)
  expect(await db.photos.count()).toBe(photoCount)
  expect(await db.combos.count()).toBe(0)
})
