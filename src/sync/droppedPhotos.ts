import { changeTime } from '../db/changeTime'
import { type GlazetteDB, NO_SWATCH_PLACE } from '../db/db'
import type { Photo, Stage } from '../db/types'

/**
 * A photo that one copy of a record showed and the copy sync kept doesn't, and
 * the place it was. A drop carries a step place, a glaze place, a combo place
 * or none.
 */
export interface DroppedPhoto {
  photoId: string
  // A step place.
  pieceId?: string
  entryId?: string
  stage?: Stage
  // A glaze place, with the color the copy that lost had.
  glazeId?: string
  color?: string
  // A combo place.
  comboId?: string
}

/**
 * The photo fields that remember a drop's place. Every drop clears the swatch
 * fields its place doesn't set, so a stale one an older device left can't
 * linger. A swatch place leaves the step fields as they were.
 */
function placeOf(drop: DroppedPhoto): Partial<Photo> {
  if (drop.pieceId !== undefined) {
    return {
      lastPieceId: drop.pieceId,
      lastEntryId: drop.entryId,
      lastStage: drop.stage,
      ...NO_SWATCH_PLACE,
    }
  }
  if (drop.glazeId !== undefined) {
    return {
      lastGlazeId: drop.glazeId,
      lastComboId: undefined,
      lastColor: drop.color,
    }
  }
  if (drop.comboId !== undefined) {
    return {
      lastComboId: drop.comboId,
      lastGlazeId: undefined,
      lastColor: undefined,
    }
  }
  return { ...NO_SWATCH_PLACE }
}

/**
 * Sends each dropped photo to Recently Deleted, remembering the step, glaze or
 * combo it was dropped from, so Put back can return it there. A drop with no
 * place throws the photo away without one, like a deliberate release.
 *
 * Sync keeps the last-changed copy of a step whole. When one device swaps or
 * adds a step's photo and another edits the same step before they sync, the
 * photo on the copy that loses would otherwise end up on no step, where
 * nothing can reach it.
 *
 * A photo that a live step, a live glaze's swatch or a live combo's swatch
 * still shows stays. So does a photo that's missing, already deleted, purged
 * or merged into another. A photo dropped more than once takes its place from
 * the first drop. Each release is dated past the photo's last change and is a
 * normal tracked write, so it syncs. Returns how many photos it released.
 */
export function releaseDropped(
  db: GlazetteDB,
  dropped: DroppedPhoto[],
): Promise<number> {
  if (dropped.length === 0) return Promise.resolve(0)
  return db.transaction(
    'rw',
    [db.photos, db.entries, db.glazes, db.combos],
    async () => {
      const firstDrop = new Map<string, DroppedPhoto>()
      for (const drop of dropped) {
        if (!firstDrop.has(drop.photoId)) firstDrop.set(drop.photoId, drop)
      }
      const photos = (await db.photos.bulkGet([...firstDrop.keys()])).filter(
        (p): p is Photo => !!p && !p.deletedAt && !p.purgedAt && !p.mergedInto,
      )
      if (photos.length === 0) return 0

      const shown = new Set<string>()
      await db.entries
        .filter((e) => !e.deletedAt && e.photoId !== undefined)
        .each((e) => {
          shown.add(e.photoId as string)
        })
      await db.glazes
        .filter((g) => !g.deletedAt && g.swatchPhotoId !== undefined)
        .each((g) => {
          shown.add(g.swatchPhotoId as string)
        })
      await db.combos
        .filter((c) => !c.deletedAt)
        .each((c) => {
          shown.add(c.swatchPhotoId)
        })

      const now = new Date().toISOString()
      const changes: { key: string; changes: Partial<Photo> }[] = []
      for (const photo of photos) {
        if (shown.has(photo.id)) continue
        const drop = firstDrop.get(photo.id) as DroppedPhoto
        changes.push({
          key: photo.id,
          changes: {
            deletedAt: now,
            ...placeOf(drop),
            updatedAt: changeTime(photo, now),
          },
        })
      }
      if (changes.length > 0) await db.photos.bulkUpdate(changes)
      return changes.length
    },
  )
}

/** Where dropped photos wait for their release: a row beside the sync state. */
const HELD = 'dropped'

interface HeldDrops {
  id: typeof HELD
  photos: DroppedPhoto[]
}

const heldTable = (db: GlazetteDB) => db.table<HeldDrops, string>('syncState')

/**
 * Keeps dropped photos on this device until releaseHeld runs. Call it in the
 * same transaction that saves the records that dropped them, so a sync that
 * stops before the release still releases them next time.
 */
export async function holdDropped(
  db: GlazetteDB,
  dropped: DroppedPhoto[],
): Promise<void> {
  if (dropped.length === 0) return
  const held = await heldTable(db).get(HELD)
  await heldTable(db).put({
    id: HELD,
    photos: [...(held?.photos ?? []), ...dropped],
  })
}

/**
 * Releases every held dropped photo (see releaseDropped) and forgets them, in
 * one transaction. Returns how many photos it released.
 */
export function releaseHeld(db: GlazetteDB): Promise<number> {
  return db.transaction(
    'rw',
    [db.syncState, db.photos, db.entries, db.glazes, db.combos],
    async () => {
      const held = await heldTable(db).get(HELD)
      if (!held) return 0
      const released = await releaseDropped(db, held.photos)
      await heldTable(db).delete(HELD)
      return released
    },
  )
}
