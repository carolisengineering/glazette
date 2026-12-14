import { resetAppDb } from '../test/appDb'
import {
  comboRow,
  entryRow,
  glazeRow,
  photoRow,
  pieceRow,
  T2,
} from '../test/rows'
import { db } from './db'
import { releasePhoto } from './photoLinks'
import { withPhotoHolders } from './photoRefs'
import { releaseSwatch } from './swatch'

beforeEach(async () => {
  await resetAppDb({ defaults: false })
})

const now = T2

/** Takes the photo off step e1 and releases it, as a step save does. */
async function clearStep(): Promise<void> {
  await db.transaction('rw', withPhotoHolders(db, [db.photos]), async () => {
    const entry = await db.entries.get('e1')
    if (!entry?.photoId) throw new Error('no photo on e1')
    await db.entries.update('e1', { photoId: undefined })
    await releasePhoto(db, { ...entry, photoId: undefined }, entry.photoId, now)
  })
}

async function stepShowing(photoId: string): Promise<void> {
  await db.photos.add(photoRow(photoId, `hash-${photoId}`))
  await db.pieces.add(pieceRow('pc'))
  await db.entries.add(entryRow('e1', 'pc', 'bisqued', { photoId }))
}

test("a step's photo that a live glaze also shows stays", async () => {
  await stepShowing('p1')
  await db.glazes.add(glazeRow('g1', 'Blue', { swatchPhotoId: 'p1' }))
  await clearStep()
  expect((await db.photos.get('p1'))?.deletedAt).toBeUndefined()
})

test("a step's photo that a live combo also shows stays", async () => {
  await stepShowing('p1')
  await db.combos.add(comboRow(['g1', 'g2'], 'p1'))
  await clearStep()
  expect((await db.photos.get('p1'))?.deletedAt).toBeUndefined()
})

test('it goes once the glaze lets go too', async () => {
  await stepShowing('p1')
  await db.glazes.add(glazeRow('g1', 'Blue', { swatchPhotoId: 'p1' }))
  await clearStep()
  const released = await db.transaction(
    'rw',
    withPhotoHolders(db, [db.photos]),
    async () => {
      await db.glazes.update('g1', { swatchPhotoId: undefined })
      return releaseSwatch(db, 'p1', now, { lastGlazeId: 'g1' })
    },
  )
  expect(released).toBe(true)
  const photo = await db.photos.get('p1')
  expect(photo?.deletedAt).toBe(now)
  expect(photo?.lastGlazeId).toBe('g1')
})
