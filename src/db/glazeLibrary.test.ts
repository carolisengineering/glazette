import { resetAppDb } from '../test/appDb'
import { glazeRow, T1 } from '../test/rows'
import { seedGlaze } from '../test/seed'
import { db } from './db'
import { defaultCone, ensureGlaze } from './glazeLibrary'
import { DEFAULT_GLAZE_COLOR, DEFAULT_SETTINGS } from './seed'

beforeEach(() => resetAppDb({ defaults: false }))

test('defaultCone reads the setting, and falls back when there is no settings row', async () => {
  expect(await defaultCone()).toBe(DEFAULT_SETTINGS.defaultCone)
  await db.settings.put({ ...DEFAULT_SETTINGS, id: 'app', defaultCone: '10' })
  expect(await defaultCone()).toBe('10')
})

test('ensureGlaze matches a live glaze ignoring case and surrounding spaces', async () => {
  const celadon = await seedGlaze('Celadon')
  expect(await ensureGlaze('  cELADON ')).toBe(celadon.id)
  expect(await db.glazes.count()).toBe(1)
})

test('ensureGlaze creates the glaze once, with the default cone and color', async () => {
  await db.settings.put({ ...DEFAULT_SETTINGS, id: 'app', defaultCone: '10' })
  const id = await ensureGlaze(' Tenmoku ')
  expect(await ensureGlaze('tenmoku')).toBe(id)
  expect(await db.glazes.get(id)).toMatchObject({
    name: 'Tenmoku',
    cone: '10',
    color: DEFAULT_GLAZE_COLOR,
  })
  expect(await db.glazes.count()).toBe(1)
})

test('ensureGlaze never matches a deleted glaze', async () => {
  const gone = await seedGlaze('Oatmeal', { deletedAt: T1 })
  expect(await ensureGlaze('Oatmeal')).not.toBe(gone.id)
})

test('with two live glazes of one name, the last in id order wins', async () => {
  await db.glazes.bulkAdd([glazeRow('a', 'Shino'), glazeRow('b', 'shino')])
  expect(await ensureGlaze('Shino')).toBe('b')
})

test('ensureGlaze refuses an empty name', async () => {
  await expect(ensureGlaze('   ')).rejects.toThrow('Glaze name is required')
})
