import Dexie, { type EntityTable } from 'dexie'
import { trackChanges } from '../sync/track'
import type {
  Clay,
  Combo,
  Glaze,
  GlazeApplication,
  Photo,
  PhotoBytes,
  Piece,
  Settings,
  StageEntry,
  SyncState,
} from './types'
import { dateOldRows, fillSkippedStages, forgetLastSync } from './upgrade'

export class GlazetteDB extends Dexie {
  pieces!: EntityTable<Piece, 'id'>
  entries!: EntityTable<StageEntry, 'id'>
  glazeApps!: EntityTable<GlazeApplication, 'id'>
  glazes!: EntityTable<Glaze, 'id'>
  combos!: EntityTable<Combo, 'id'>
  clays!: EntityTable<Clay, 'id'>
  photos!: EntityTable<Photo, 'id'>
  photoBytes!: EntityTable<PhotoBytes, 'hash'>
  settings!: EntityTable<Settings, 'id'>
  syncState!: EntityTable<SyncState, 'id'>

  constructor(name = 'glazette') {
    super(name)
    const stores = {
      pieces: 'id, updatedAt, deletedAt',
      entries: 'id, pieceId, [pieceId+date], stage, deletedAt',
      glazeApps: 'id, entryId, pieceId, glazeId',
      glazes: 'id, name, deletedAt',
      clays: 'id, name, deletedAt',
      photos: 'id, hash',
      settings: 'id',
    }
    this.version(1).stores(stores)
    // Same stores: version 2 exists only to run the one-time fill.
    this.version(2).stores(stores).upgrade(fillSkippedStages)
    // Indexing dirty finds the rows waiting to sync. The upgrade dates rows
    // changed before sync; a row still without updatedAt counts as unchanged
    // since 1970.
    this.version(3)
      .stores({
        pieces: 'id, updatedAt, deletedAt, dirty',
        entries: 'id, pieceId, [pieceId+date], stage, deletedAt, dirty',
        glazeApps: 'id, entryId, pieceId, glazeId, dirty',
        glazes: 'id, name, deletedAt, dirty',
        clays: 'id, name, deletedAt, dirty',
        settings: 'id, dirty',
        syncState: 'id',
      })
      .upgrade(dateOldRows)
    // Photos sync as records. The upgrade makes every device's first sync
    // after updating a full one. Bytes move to their own table later, row by
    // row, in moveBytesApart: not here, where a long upgrade could abort.
    this.version(4)
      .stores({
        photos: 'id, hash, dirty, needsUpload, needsDownload',
        photoBytes: 'hash',
      })
      .upgrade(forgetLastSync)
    // Old versions skip combo records they pull, so the first sync after
    // updating must be a full one.
    this.version(5)
      .stores({ combos: 'id, deletedAt, dirty' })
      .upgrade(forgetLastSync)
    trackChanges(this)
  }
}

export const db = new GlazetteDB()

export const newId = (): string => crypto.randomUUID()

/**
 * Clears a swatch place from a photo. A photo deleted with a step place or
 * none writes it, so a stale place an older device left on a live photo can't
 * list it as a swatch lost to sync.
 */
export const NO_SWATCH_PLACE: Readonly<
  Pick<Photo, 'lastGlazeId' | 'lastComboId' | 'lastColor'>
> = Object.freeze({
  lastGlazeId: undefined,
  lastComboId: undefined,
  lastColor: undefined,
})

/** What undeleting a photo changes: it's live again and forgets where it was. */
export const UNDELETE_PHOTO: Readonly<Partial<Photo>> = Object.freeze({
  deletedAt: undefined,
  lastPieceId: undefined,
  lastEntryId: undefined,
  lastStage: undefined,
  lastGlazeId: undefined,
  lastComboId: undefined,
  lastColor: undefined,
})
