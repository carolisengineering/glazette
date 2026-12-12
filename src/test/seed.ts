import { db, newId } from '../db/db'
import type { Glaze } from '../db/types'
import type { ProcessedImage } from '../photos/process'
import { storePhoto } from '../photos/store'

export async function seedGlaze(
  name: string,
  extra: Partial<Glaze> = {},
): Promise<Glaze> {
  const glaze: Glaze = { id: newId(), name, color: '#D8C7A6', ...extra }
  await db.glazes.add(glaze)
  return glaze
}

/** A fired piece wearing these glazes, top first, with this photo stored on the device. Returns the photo's id. */
export async function seedFiredPiece(
  layers: string[],
  photo: ProcessedImage,
): Promise<string> {
  const pieceId = newId()
  const now = new Date().toISOString()
  await db.pieces.add({ id: pieceId, createdAt: now, updatedAt: now })
  const glazedId = newId()
  await db.entries.add({
    id: glazedId,
    pieceId,
    stage: 'glazed',
    date: '2026-10-01',
  })
  await db.glazeApps.bulkAdd(
    layers.map((glazeId, order) => ({
      id: newId(),
      entryId: glazedId,
      pieceId,
      glazeId,
      order,
    })),
  )
  const photoId = await storePhoto(photo)
  await db.entries.add({
    id: newId(),
    pieceId,
    stage: 'fired',
    date: '2026-10-10',
    photoId,
  })
  return photoId
}
