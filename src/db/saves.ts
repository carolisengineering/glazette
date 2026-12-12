import { db } from './db'
import { setGlazePlan } from './glazePlan'
import { type GlazeRow, resolveGlazeRows } from './glazeRows'

/**
 * Saves a piece's glaze plan from editable rows, creating any typed glazes, in
 * one transaction so a failed save leaves no new library glaze behind. Returns
 * whether anything changed: false for a missing or deleted piece (which gets no
 * plan and no glazes), or when the plan is already these rows.
 */
export function savePlan(pieceId: string, rows: GlazeRow[]): Promise<boolean> {
  return db.transaction('rw', [db.pieces, db.glazes, db.settings], async () => {
    const current = await db.pieces.get(pieceId)
    if (!current || current.deletedAt) return false
    return setGlazePlan(pieceId, await resolveGlazeRows(rows))
  })
}
