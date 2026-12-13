import type { Table } from 'dexie'
import { PHOTO_HOLDERS } from '../../shared/serverFields'
import { changedAt, changeTime, justAfter } from './changeTime'
import type { GlazetteDB } from './db'
import { KIND_SPECS } from './kinds'
import type { Photo } from './types'

type HolderRow = { deletedAt?: string } & Record<string, unknown>

const holderTable = (
  db: GlazetteDB,
  holder: (typeof PHOTO_HOLDERS)[number],
): Table<HolderRow> => db.table(KIND_SPECS[holder.kind].table)

// A holder row shows a photo when it is live (its own deletedAt is unset) and
// the field holds an id. Nothing else counts: a step on a deleted piece still
// shows. settlePhotos reads this differently on purpose: there, a step on a
// purged piece counts as deleted; here it still shows. Do not make them match.
const links = (row: HolderRow, field: string): boolean =>
  !row.deletedAt && typeof row[field] === 'string'

/** Each photo holder's table, once, in holder order. */
export function holderTables(db: GlazetteDB): Table[] {
  return PHOTO_HOLDERS.map((h) => holderTable(db, h)).filter(
    (t, i, all) => all.findIndex((o) => o.name === t.name) === i,
  )
}

/** `tables` followed by any holder table it does not already hold. */
export function withPhotoHolders(db: GlazetteDB, tables: Table[]): Table[] {
  const have = new Set(tables.map((t) => t.name))
  return [...tables, ...holderTables(db).filter((t) => !have.has(t.name))]
}

/** The ids of every photo a live holder row links. */
export async function shownPhotoIds(db: GlazetteDB): Promise<Set<string>> {
  const ids = new Set<string>()
  for (const holder of PHOTO_HOLDERS) {
    const rows = await holderTable(db, holder)
      .filter((row) => links(row, holder.field))
      .toArray()
    for (const row of rows) ids.add(row[holder.field] as string)
  }
  return ids
}

/**
 * Whether a live holder row links the photo. Stops at the first holder that
 * does.
 */
export async function isPhotoShown(
  db: GlazetteDB,
  photoId: string,
): Promise<boolean> {
  for (const holder of PHOTO_HOLDERS) {
    const hit = await holderTable(db, holder)
      .filter(
        (row) => links(row, holder.field) && row[holder.field] === photoId,
      )
      .first()
    if (hit) return true
  }
  return false
}

/**
 * Moves every holder row, live or deleted, that links a merged-away photo to
 * the photo it ended up in, following chains to their end. `movedTo` maps a
 * merged-away id to the id it merged into. Each moved row is dated just after
 * its last change; rows that link no moved photo are not written. Call inside
 * a transaction that includes the holders' tables.
 */
export async function repointPhotos(
  db: GlazetteDB,
  movedTo: ReadonlyMap<string, string>,
): Promise<void> {
  const end = (id: string): string => {
    const seen = new Set<string>()
    let at = id
    for (let next = movedTo.get(at); next; next = movedTo.get(at)) {
      if (seen.has(at)) break
      seen.add(at)
      at = next
    }
    return at
  }
  for (const holder of PHOTO_HOLDERS) {
    await holderTable(db, holder)
      .filter((row) => {
        const id = row[holder.field]
        return typeof id === 'string' && movedTo.has(id)
      })
      .modify((row) => {
        row[holder.field] = end(row[holder.field] as string)
        row.updatedAt = justAfter(changedAt(row))
      })
  }
}

/** What undeleting a photo clears: it's live again and forgets where it was. */
const UNDELETE_PHOTO: Readonly<Partial<Photo>> = Object.freeze({
  deletedAt: undefined,
  lastPieceId: undefined,
  lastEntryId: undefined,
  lastStage: undefined,
  lastGlazeId: undefined,
  lastComboId: undefined,
  lastColor: undefined,
})

/**
 * The changes that bring a photo back: the delete and every remembered place
 * cleared, dated past the photo's last change so it wins over the delete even
 * when the clock that made the delete is ahead of ours.
 */
export function undeleted(photo: Photo, now: string): Partial<Photo> {
  return { ...UNDELETE_PHOTO, updatedAt: changeTime(photo, now) }
}

/** Brings a photo back with `undeleted(photo, now)` and any `extra` changes. */
export async function undeletePhoto(
  db: GlazetteDB,
  photo: Photo,
  now: string,
  extra: Partial<Photo> = {},
): Promise<void> {
  await db.photos.update(photo.id, { ...undeleted(photo, now), ...extra })
}
