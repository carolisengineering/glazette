import type { ProcessedImage } from '../photos/process'
import { db } from './db'
import { setGlazePlan } from './glazePlan'
import { type GlazeRow, resolveGlazeRows } from './glazeRows'
import { addStageEntry, updatePiece, upsertClay } from './ops'
import {
  type PhotoSwap,
  type StepDetails,
  saveStepDetails,
  setStepGlazes,
} from './stepEdits'
import type { Piece, Stage } from './types'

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

/**
 * Logs a new stage on a piece, creating any typed glazes, in one transaction so
 * a failed save leaves no new library glaze, photo or half-written step. Glaze
 * layers are only written when glazeRows is given. Returns the new step's id.
 */
export function logStage(input: {
  pieceId: string
  stage: Stage
  photo?: ProcessedImage
  date?: string
  note?: string
  glazeRows?: GlazeRow[]
}): Promise<string> {
  return db.transaction(
    'rw',
    [
      db.glazes,
      db.settings,
      db.entries,
      db.glazeApps,
      db.pieces,
      db.photos,
      db.photoBytes,
    ],
    async () => {
      const glazes = input.glazeRows
        ? await resolveGlazeRows(input.glazeRows)
        : undefined
      return addStageEntry({
        pieceId: input.pieceId,
        stage: input.stage,
        photo: input.photo,
        date: input.date,
        note: input.note,
        glazes,
      })
    },
  )
}

/**
 * Saves a step's note, date and photo, and (only when `glazes` is given) the
 * glaze layers of the piece's glaze step, creating any typed glazes, in one
 * transaction so a failed save leaves nothing behind. Returns the photo swap, if
 * the photo replaced another, and whether the layers changed.
 */
export function saveStepEdit(
  input: Pick<StepDetails, 'entryId' | 'note' | 'date' | 'photo'> & {
    glazes?: { stepId: string; rows: GlazeRow[] }
  },
): Promise<{ swap: PhotoSwap | undefined; glazesChanged: boolean }> {
  return db.transaction(
    'rw',
    [
      db.pieces,
      db.entries,
      db.glazeApps,
      db.glazes,
      db.settings,
      db.photos,
      db.photoBytes,
    ],
    async () => {
      const { glazes, ...details } = input
      const swap = await saveStepDetails(details)
      const glazesChanged = glazes
        ? await setStepGlazes(
            glazes.stepId,
            await resolveGlazeRows(glazes.rows),
          )
        : false
      return { swap, glazesChanged }
    },
  )
}

/** A clay the user chose: an existing one, or a newly typed name to create. */
export type ClayChoice = { id: string } | { newName: string }

/**
 * Saves a piece's name, form and clay, and (only when `glazes` is given) the
 * glaze layers of its glaze step, creating any typed clay or glazes, in one
 * transaction so a failed save leaves nothing behind. An absent name, form or
 * clay clears that field. Returns whether the layers changed.
 */
export function savePieceEdit(input: {
  pieceId: string
  name?: string
  form?: Piece['form']
  clay?: ClayChoice
  glazes?: { stepId: string; rows: GlazeRow[] }
}): Promise<{ glazesChanged: boolean }> {
  return db.transaction(
    'rw',
    [db.pieces, db.clays, db.entries, db.glazeApps, db.glazes, db.settings],
    async () => {
      const { clay, glazes } = input
      const clayId = !clay
        ? undefined
        : 'id' in clay
          ? clay.id
          : await upsertClay(clay.newName)
      await updatePiece(input.pieceId, {
        name: input.name,
        form: input.form,
        clayId,
      })
      const glazesChanged = glazes
        ? await setStepGlazes(
            glazes.stepId,
            await resolveGlazeRows(glazes.rows),
          )
        : false
      return { glazesChanged }
    },
  )
}
