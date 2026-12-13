import {
  EXPIRING_KINDS,
  isStubData,
  isSyncRecord,
  RECORD_KINDS,
  type RecordKind,
  type SyncRecord,
} from '../../shared/syncProtocol'
import { changedAt } from '../db/changeTime'
import type { GlazetteDB } from '../db/db'
import { KIND_SPECS } from '../db/kinds'
import { withValidColor } from '../db/rowChecks'
import { hashesHeld } from '../photos/bytes'
import type { DroppedPhoto } from './droppedPhotos'
import { DEVICE_ONLY_FIELDS, quietly, withoutDeviceFields } from './track'

export type Row = Record<string, unknown> & {
  id: string
  updatedAt?: string
  deletedAt?: string
}

/** A row as a sync record, without the fields that stay on this device. */
export function toRecord(kind: RecordKind, row: Row): SyncRecord {
  const data = withoutDeviceFields(row)
  return { kind, id: row.id, changedAt: changedAt(row), data }
}

/**
 * Every row waiting to sync, as records. A row that can't be sent (too big,
 * say) is skipped with a warning and stays dirty.
 */
export async function readDirty(db: GlazetteDB): Promise<SyncRecord[]> {
  const records: SyncRecord[] = []
  for (const kind of RECORD_KINDS) {
    const rows = (await db
      .table(KIND_SPECS[kind].table)
      .where('dirty')
      .equals(1)
      .toArray()) as Row[]
    for (const row of rows) {
      const record = toRecord(kind, row)
      if (isSyncRecord(record)) records.push(record)
      else console.warn(`Not syncing ${kind} ${row.id}: it can't be sent`)
    }
  }
  return records
}

/**
 * Marks every row to be sent, and every photo with bytes here to upload.
 * Change times stay as they are. A purged row is left out: it belongs to the
 * account it was purged from.
 */
export function markAllDirty(db: GlazetteDB): Promise<void> {
  return quietly(db, async () => {
    const held = new Set(await db.photoBytes.toCollection().primaryKeys())
    for (const kind of RECORD_KINDS) {
      await db
        .table(KIND_SPECS[kind].table)
        .filter((row: Row) => !row.purgedAt)
        .modify(
          kind === 'photo'
            ? (row: Row & { hash: string }) => {
                row.dirty = 1
                if (row.blob || held.has(row.hash)) row.needsUpload = 1
              }
            : { dirty: 1 },
        )
    }
  })
}

/** Records grouped by kind, each group in the order given. */
function byKind<T extends { kind: RecordKind }>(
  records: T[],
): Map<RecordKind, T[]> {
  const groups = new Map<RecordKind, T[]>()
  for (const record of records) {
    const group = groups.get(record.kind)
    if (group) group.push(record)
    else groups.set(record.kind, [record])
  }
  return groups
}

/** The stored rows for these records' ids, by id: one read per table. */
async function rowsById(
  db: GlazetteDB,
  kind: RecordKind,
  records: SyncRecord[],
): Promise<Map<string, Row | undefined>> {
  const ids = [...new Set(records.map((r) => r.id))]
  const rows = (await db.table(KIND_SPECS[kind].table).bulkGet(ids)) as (
    | Row
    | undefined
  )[]
  return new Map(ids.map((id, i) => [id, rows[i]]))
}

/**
 * Clears the mark on rows that were pushed, unless the row changed since it
 * was read: a newer edit stays marked for the next sync.
 */
export function clearDirty(
  db: GlazetteDB,
  pushed: SyncRecord[],
): Promise<void> {
  return quietly(db, async () => {
    for (const [kind, group] of byKind(pushed)) {
      const rows = await rowsById(db, kind, group)
      const clean = new Set<string>()
      for (const record of group) {
        const row = rows.get(record.id)
        if (row && changedAt(row) === record.changedAt) clean.add(record.id)
      }
      if (clean.size === 0) continue
      await db
        .table(KIND_SPECS[kind].table)
        .bulkUpdate(
          [...clean].map((key) => ({ key, changes: { dirty: undefined } })),
        )
    }
  })
}

/** How a record is named across a batch: its kind and id, as `kind/id`. */
export const recordKey = (record: { kind: unknown; id: unknown }) =>
  `${String(record.kind)}/${String(record.id)}`

export interface ApplyResult {
  applied: number
  skipped: number
  /** The `kind/id` of each skipped record that has a kind and id. */
  skippedKeys: Set<string>
  /**
   * How many records failed the envelope check or their row check, so this
   * version can't use them. Records that lost to the local copy aren't here.
   */
  unusable: number
  /** The kinds of the unusable records; 'unknown' when a record has none. */
  unusableKinds: Set<string>
  /**
   * Each photo a step's, glaze's or combo's losing copy showed that the copy
   * kept doesn't, with that step, glaze or combo as its place, or with none
   * when the copy that stays is deleted (see applyRecords and releaseDropped).
   */
  dropped: DroppedPhoto[]
}

/** A photo dropped from a step, placed on the step as `step` has it. */
const droppedFrom = (photoId: string, step: Row): DroppedPhoto => ({
  photoId,
  pieceId: step.pieceId as string,
  entryId: step.id as string,
  stage: step.stage as DroppedPhoto['stage'],
})

/**
 * A swatch dropped from a glaze or combo, placed on the copy that stays. A
 * glaze place keeps the color the losing copy had, when it has one. A copy
 * that stays deleted gives no place: the photo is thrown away with it.
 */
function droppedSwatch(
  kind: 'glaze' | 'combo',
  photoId: string,
  winner: Row,
  loser: Row,
): DroppedPhoto {
  if (winner.deletedAt) return { photoId }
  if (kind === 'combo') return { photoId, comboId: winner.id }
  return typeof loser.color === 'string'
    ? { photoId, glazeId: winner.id, color: loser.color }
    : { photoId, glazeId: winner.id }
}

/** What the server keeps of a purged record of a kind that expires. */
const isStub = (record: SyncRecord) =>
  (EXPIRING_KINDS as readonly string[]).includes(record.kind) &&
  isStubData(record.data)

/**
 * Writes the records that are newer than (or tie with a dirty copy of) the
 * local row, skipping any this version can't use. Written rows end clean.
 * When the two copies of a step, glaze or combo show different photos, the
 * photo on the copy that loses is reported in `dropped`, whichever side lost.
 * Nothing is released here: the caller releases the drops once the whole pull
 * is in, so a photo's own record in it is seen first.
 * A stub always wins, whatever its change time (see stubbedRow).
 * Each table is read once and written once; records for the same row apply
 * in order, each against the row as the one before left it.
 */
export function applyRecords(
  db: GlazetteDB,
  records: unknown[],
): Promise<ApplyResult> {
  return quietly(db, async () => {
    const result: ApplyResult = {
      applied: 0,
      skipped: 0,
      skippedKeys: new Set(),
      unusable: 0,
      unusableKinds: new Set(),
      dropped: [],
    }
    const skip = (record: unknown) => {
      result.skipped++
      const named = record as { kind?: unknown; id?: unknown } | null
      if (typeof named?.kind === 'string' && typeof named.id === 'string') {
        result.skippedKeys.add(recordKey({ kind: named.kind, id: named.id }))
      }
    }
    const usable: SyncRecord[] = []
    for (const record of records) {
      if (
        isSyncRecord(record) &&
        (isStub(record) || KIND_SPECS[record.kind].check(record.data))
      ) {
        usable.push(record)
      } else {
        skip(record)
        result.unusable++
        const kind = (record as { kind?: unknown } | null)?.kind
        result.unusableKinds.add(typeof kind === 'string' ? kind : 'unknown')
      }
    }
    for (const [kind, group] of byKind(usable)) {
      const rows = await rowsById(db, kind, group)
      const held =
        kind === 'photo'
          ? await hashesHeld(
              db,
              group.filter((r) => !isStub(r)).map((r) => r.data.hash as string),
            )
          : new Set<string>()
      const writes = new Map<string, Row>()
      for (const record of group) {
        const mine = rows.get(record.id)
        let row: Row | undefined
        if (isStub(record)) {
          // With no row here there's nothing to mark: neither applied nor
          // skipped.
          if (!mine) continue
          row = stubbedRow(record, mine)
        } else {
          row = winningRow(record, mine, held)
          const swatched = kind === 'glaze' || kind === 'combo'
          if (!row) {
            // This copy stays: the record's photo leaves the step, glaze or
            // combo.
            const theirs = record.data.photoId
            if (
              kind === 'entry' &&
              mine &&
              typeof theirs === 'string' &&
              theirs !== mine.photoId
            ) {
              result.dropped.push(droppedFrom(theirs, mine))
            }
            const theirSwatch = record.data.swatchPhotoId
            if (
              swatched &&
              mine &&
              typeof theirSwatch === 'string' &&
              theirSwatch !== mine.swatchPhotoId
            ) {
              result.dropped.push(
                droppedSwatch(kind, theirSwatch, mine, record.data as Row),
              )
            }
            skip(record)
            continue
          }
          // The record replaces this copy: this copy's photo leaves the step,
          // glaze or combo.
          if (
            kind === 'entry' &&
            typeof mine?.photoId === 'string' &&
            mine.photoId !== row.photoId
          ) {
            result.dropped.push(droppedFrom(mine.photoId, row))
          }
          // Dropped whether or not this copy has unsynced changes: a device
          // can sync whole between the other's pull and push, so a clean copy
          // can hold a swatch the record never saw. A swatch the record
          // replaced on purpose is usually deleted in the same pull, and the
          // release skips it. When it isn't, it shows in Recently Deleted,
          // where putting it back loses nothing.
          if (
            swatched &&
            typeof mine?.swatchPhotoId === 'string' &&
            mine.swatchPhotoId !== row.swatchPhotoId
          ) {
            result.dropped.push(
              droppedSwatch(kind, mine.swatchPhotoId, row, mine),
            )
          }
        }
        rows.set(record.id, row)
        writes.set(record.id, row)
        result.applied++
      }
      if (writes.size > 0) {
        await db.table(KIND_SPECS[kind].table).bulkPut([...writes.values()])
      }
    }
    return result
  })
}

/**
 * The local row once the server has purged its record: deleted (keeping the
 * time it was deleted here, if it was) and purged, with its other fields kept
 * on this device. It's written clean and waits for no transfer. A photo's
 * bytes stay.
 */
function stubbedRow(record: SyncRecord, mine: Row): Row {
  const purgedAt = record.data.purgedAt as string
  const row: Row = { ...mine, deletedAt: mine.deletedAt ?? purgedAt, purgedAt }
  delete row.dirty
  delete row.needsUpload
  delete row.needsDownload
  return row
}

/**
 * The row to write for the record, or undefined when the local row stays.
 * `heldHashes` says which of the photo hashes the bytes table holds.
 */
function winningRow(
  record: SyncRecord,
  mine: Row | undefined,
  heldHashes: Set<string>,
): Row | undefined {
  if (mine) {
    const local = changedAt(mine)
    const wins =
      record.changedAt > local || (record.changedAt === local && mine.dirty)
    if (!wins) return undefined
  }
  let row: Row = { ...record.data } as Row
  delete row.dirty
  if (record.kind === 'glaze')
    row = withValidColor(row as Row & { color?: unknown })
  if ((record.kind === 'settings' || record.kind === 'photo') && mine) {
    // This device's own settings, and a photo's bytes, stay; the row is
    // written clean.
    for (const key of DEVICE_ONLY_FIELDS) {
      if (key === 'dirty') continue
      delete row[key]
      if (mine[key] !== undefined) row[key] = mine[key]
    }
  }
  if (record.kind === 'photo' && !row.deletedAt) {
    // A live photo has no swatch place. An older version's undelete leaves
    // one behind, and a later delete that kept it would list the photo as a
    // swatch lost to sync.
    delete row.lastGlazeId
    delete row.lastComboId
    delete row.lastColor
  }
  if (record.kind === 'photo') {
    // Details without bytes here: the bytes are fetched later.
    const hasBytes = !!row.blob || heldHashes.has(row.hash as string)
    if (!row.deletedAt && !hasBytes) row.needsDownload = 1
    else delete row.needsDownload
  }
  return row
}
