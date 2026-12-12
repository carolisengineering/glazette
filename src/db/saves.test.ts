import { resetAppDb } from '../test/appDb'
import { seedGlaze } from '../test/seed'
import { db } from './db'
import * as glazePlan from './glazePlan'
import { createPiece, softDelete } from './ops'
import { savePlan } from './saves'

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
