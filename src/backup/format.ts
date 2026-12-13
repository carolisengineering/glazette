import type { BackupKey } from '../db/kinds'
import type {
  Clay,
  Combo,
  Glaze,
  GlazeApplication,
  Photo,
  Piece,
  Settings,
  StageEntry,
} from '../db/types'

export const BACKUP_VERSION = 1

export const BACKUP_JSON_PATH = 'glazette.json'

// Photo rows without the binary parts. The bytes live beside the JSON, by hash.
export type PhotoMeta = Omit<Photo, 'blob' | 'thumb'>

export interface BackupJson {
  version: 1
  /** Dexie schema version of the exporting app. Older backups lack it. */
  dbVersion?: number
  exportedAt: string
  pieces: Piece[]
  entries: StageEntry[]
  glazeApps: GlazeApplication[]
  glazes: Glaze[]
  /** Older backups lack it. */
  combos?: Combo[]
  clays: Clay[]
  settings: Settings | null
  photos: PhotoMeta[]
}

// Compile-time tie to the kind table: each kind's backupKey is a key of
// BackupJson, and every row-list key of BackupJson belongs to a kind. If
// either side drifts, BackupKeysMatch becomes `false`, which fails its `true` constraint.
type RowListKey = Exclude<
  keyof BackupJson,
  'version' | 'dbVersion' | 'exportedAt'
>
type Tied<T extends true> = T
export type BackupKeysMatch = Tied<
  [BackupKey] extends [keyof BackupJson]
    ? [RowListKey] extends [BackupKey]
      ? true
      : false
    : false
>

export const photoPath = (hash: string) => `photos/${hash}.jpg`
export const thumbPath = (hash: string) => `thumbs/${hash}.jpg`
