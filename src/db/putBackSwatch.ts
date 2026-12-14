import { changeTime } from './changeTime'
import { db as appDb, type GlazetteDB } from './db'
import { withPhotoHolders } from './photoRefs'
import { bringBack } from './putBack'
import { isHexColor } from './rowChecks'
import { releaseSwatch } from './swatch'
import type { Glaze } from './types'

export type PutBackSwatchResult =
  | { kind: 'glaze'; name: string }
  | { kind: 'combo'; name?: string }

/**
 * Brings a swatch photo lost in a sync conflict back onto its glaze or combo.
 * A deleted glaze or combo (and a combo's deleted glazes) comes back too. A
 * glaze takes the color its dropped copy had when that was saved. A different
 * swatch there goes to Recently Deleted, placed on the same glaze (with the
 * glaze's color before this put back) or combo, so a put back can be undone.
 * It stays as it is when something live still links it, or when it is
 * missing, purged or already deleted (such as a deleted glaze's swatch).
 * Returns what it went back on (a combo has no name when a layer glaze isn't
 * on this device), or undefined (changing nothing) when the photo is missing,
 * live, purged or placeless, or its glaze or combo is gone.
 */
export function putBackSwatch(
  id: string,
  db: GlazetteDB = appDb,
): Promise<PutBackSwatchResult | undefined> {
  return db.transaction(
    'rw',
    withPhotoHolders(db, [db.photos, db.photoBytes, db.glazes, db.combos]),
    async (): Promise<PutBackSwatchResult | undefined> => {
      const photo = await db.photos.get(id)
      if (!photo?.deletedAt || photo.purgedAt) return undefined
      const now = new Date().toISOString()

      if (photo.lastGlazeId) {
        const glaze = await db.glazes.get(photo.lastGlazeId)
        if (!glaze) return undefined
        await bringBack(db, [photo], now)
        await db.glazes.update(glaze.id, {
          swatchPhotoId: id,
          deletedAt: undefined,
          ...(isHexColor(photo.lastColor) ? { color: photo.lastColor } : {}),
          updatedAt: changeTime(glaze, now),
        })
        if (glaze.swatchPhotoId && glaze.swatchPhotoId !== id) {
          await releaseSwatch(db, glaze.swatchPhotoId, now, {
            lastGlazeId: glaze.id,
            ...(typeof glaze.color === 'string'
              ? { lastColor: glaze.color }
              : {}),
          })
        }
        return { kind: 'glaze', name: glaze.name }
      }

      if (photo.lastComboId) {
        const combo = await db.combos.get(photo.lastComboId)
        if (!combo || combo.purgedAt) return undefined
        await bringBack(db, [photo], now)
        await db.combos.update(combo.id, {
          swatchPhotoId: id,
          deletedAt: undefined,
          purgedAt: undefined,
          updatedAt: changeTime(combo, now),
        })
        const layers = await db.glazes.bulkGet(combo.layers)
        const present = layers.filter((g): g is Glaze => !!g)
        for (const g of present) {
          if (!g.deletedAt) continue
          await db.glazes.update(g.id, {
            deletedAt: undefined,
            updatedAt: changeTime(g, now),
          })
        }
        if (combo.swatchPhotoId !== id) {
          await releaseSwatch(db, combo.swatchPhotoId, now, {
            lastComboId: combo.id,
          })
        }
        // A name built from only some of the layers would mislead.
        if (present.length < layers.length) return { kind: 'combo' }
        return {
          kind: 'combo',
          name: present.map((g) => g.name).join(' over '),
        }
      }

      return undefined
    },
  )
}
