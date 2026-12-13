import type { Table } from 'dexie'
import { PHOTO_HOLDERS } from '../../shared/serverFields'
import type { GlazetteDB } from './db'
import { KIND_SPECS } from './kinds'

type HolderRow = { deletedAt?: string } & Record<string, unknown>

const holderTable = (
  db: GlazetteDB,
  holder: (typeof PHOTO_HOLDERS)[number],
): Table<HolderRow> => db.table(KIND_SPECS[holder.kind].table)

// A holder row shows a photo when it is live (its own deletedAt is unset) and
// the field holds an id. Nothing else counts: a step on a deleted piece still shows.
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

/** Whether a live holder row links the photo. Stops at the first holder that does. */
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
