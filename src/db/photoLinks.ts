import { changeTime } from './changeTime'
import { type GlazetteDB, NO_SWATCH_PLACE } from './db'
import { isPhotoShown } from './photoRefs'
import type { StageEntry } from './types'

/**
 * Sends a photo that `entry` no longer shows to Recently Deleted, unless a
 * live step, glaze or combo still shows it (identical photos share one row).
 * The caller has already moved `photoId` off `entry`. Does nothing when the
 * photo is missing, purged or already deleted. Any old swatch place is
 * cleared. Call inside a transaction that includes the photo holders' tables
 * and `db.photos`.
 */
export async function releasePhoto(
  db: GlazetteDB,
  entry: StageEntry,
  photoId: string,
  now: string,
): Promise<void> {
  const photo = await db.photos.get(photoId)
  if (!photo || photo.deletedAt || photo.purgedAt) return
  if (await isPhotoShown(db, photoId)) return
  await db.photos.update(photoId, {
    deletedAt: now,
    lastPieceId: entry.pieceId,
    lastEntryId: entry.id,
    lastStage: entry.stage,
    ...NO_SWATCH_PLACE,
    updatedAt: changeTime(photo, now),
  })
}
