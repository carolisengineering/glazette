import { resetAppDb } from '../test/appDb'
import { db } from './db'
import {
  loadGlazeRows,
  newGlazeRow,
  resolveGlazeRows,
  rowsFromPlan,
  savedForm,
} from './glazeRows'
import { setStepGlazes } from './stepEdits'

beforeEach(async () => {
  await resetAppDb({ defaults: false })
})

const GONE = '2026-01-01T00:00:00.000Z'

test('loadGlazeRows returns layers in order with names, and one empty row when there are none', async () => {
  await db.glazes.bulkAdd([
    { id: 'gA', name: 'Celadon', color: '#aaaaaa' },
    { id: 'gB', name: 'Old Blue', color: '#0000ff', deletedAt: GONE },
  ])
  await db.glazeApps.bulkAdd([
    {
      id: 'a1',
      entryId: 'e1',
      pieceId: 'p1',
      glazeId: 'gB',
      order: 1,
      method: 'brush',
      note: 'rim',
    },
    {
      id: 'a0',
      entryId: 'e1',
      pieceId: 'p1',
      glazeId: 'gA',
      order: 0,
      dips: 2,
    },
    {
      id: 'a2',
      entryId: 'e1',
      pieceId: 'p1',
      glazeId: 'gA',
      order: 2,
      deletedAt: GONE,
    },
  ])
  const rows = await loadGlazeRows('e1')
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({ glazeId: 'gA', name: 'Celadon', dips: 2 })
  expect(rows[1]).toMatchObject({
    glazeId: 'gB',
    name: 'Old Blue',
    method: 'brush',
    note: 'rim',
  })
  expect(rows[0].key).not.toBe(rows[1].key)

  const empty = await loadGlazeRows('nope')
  expect(empty).toHaveLength(1)
  expect(empty[0]).toMatchObject({ name: '' })
  expect(empty[0].glazeId).toBeUndefined()
})

test('a layer whose library glaze has not synced yet survives load, resolve and save', async () => {
  const T = '2026-10-01T12:00:00.000Z'
  await db.pieces.add({ id: 'p1', createdAt: T, updatedAt: T })
  await db.entries.add({ id: 'e1', pieceId: 'p1', stage: 'glazed' })
  await db.glazes.add({ id: 'gA', name: 'Celadon', color: '#aaaaaa' })
  await db.glazeApps.bulkAdd([
    { id: 'a0', entryId: 'e1', pieceId: 'p1', glazeId: 'gA', order: 0 },
    {
      id: 'a1',
      entryId: 'e1',
      pieceId: 'p1',
      glazeId: 'gMissing',
      order: 1,
      dips: 3,
    },
    { id: 'a2', entryId: 'e1', pieceId: 'p1', glazeId: 'gA', order: 2 },
  ])
  const before = await db.glazeApps.toArray()
  const rows = await loadGlazeRows('e1')
  expect(rows[1]).toMatchObject({ glazeId: 'gMissing', name: '' })
  const glazes = await resolveGlazeRows(rows)
  expect(glazes.map((g) => g.glazeId)).toEqual(['gA', 'gMissing', 'gA'])
  expect(await setStepGlazes('e1', glazes)).toBe(false)
  expect(await db.glazeApps.toArray()).toEqual(before)
  // No library glaze is made up for the missing one.
  expect(await db.glazes.count()).toBe(1)
})

test('rowsFromPlan makes editable rows with stable keys', () => {
  const rows = rowsFromPlan([
    {
      glazeId: 'g1',
      name: 'Celadon',
      color: '#000000',
      dips: 2,
      method: 'dip',
      note: 'n',
    },
    { glazeId: 'gone', name: '', color: '#000000' },
    { glazeId: 'g3', name: 'Shino', color: '#000000', retired: true },
  ])
  expect(rows).toEqual([
    {
      key: 'plan-0',
      glazeId: 'g1',
      name: 'Celadon',
      dips: 2,
      method: 'dip',
      note: 'n',
    },
    { key: 'plan-1', glazeId: 'gone', name: '' },
    // A retired glaze's row carries the plain name, so editing it can't mint "Shino (retired)".
    { key: 'plan-2', glazeId: 'g3', name: 'Shino' },
  ])
})

test('rows from a plan with an unsynced glaze resolve back to the same glazeId', async () => {
  const out = await resolveGlazeRows(
    rowsFromPlan([{ glazeId: 'gone', name: '', color: '#000000' }]),
  )
  expect(out).toMatchObject([{ glazeId: 'gone' }])
})

test('savedForm ignores keys, blank rows, case and spacing', () => {
  const a = [{ key: '1', name: ' Celadon ', note: ' thick ' }, newGlazeRow()]
  const b = [{ key: '2', name: 'celadon', note: 'thick' }]
  expect(savedForm(a)).toBe(savedForm(b))
  expect(savedForm([{ key: '1', name: 'Celadon', dips: 2 }])).not.toBe(
    savedForm(b),
  )
  expect(savedForm(undefined)).toBe(savedForm([]))
})

test('a row that already has a glaze id is kept even with a blank name', async () => {
  expect(
    await resolveGlazeRows([{ key: '1', glazeId: 'g-remote', name: '' }]),
  ).toEqual([
    {
      glazeId: 'g-remote',
      dips: undefined,
      method: undefined,
      note: undefined,
    },
  ])
  expect(await db.glazes.count()).toBe(0)
})

test('the same new name in two rows creates one glaze', async () => {
  const resolved = await resolveGlazeRows([
    { key: '1', name: ' Tenmoku ' },
    { key: '2', name: 'tenmoku' },
  ])
  expect(resolved[0].glazeId).toBeDefined()
  expect(resolved[0].glazeId).toBe(resolved[1].glazeId)
  const matches = (await db.glazes.toArray()).filter(
    (g) => g.name.trim().toLowerCase() === 'tenmoku',
  )
  expect(matches).toHaveLength(1)
})
