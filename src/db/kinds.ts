import { RECORD_KINDS, type RecordKind } from '../../shared/syncProtocol'
import {
  isClayRow,
  isComboRow,
  isEntryRow,
  isGlazeRow,
  isLayerRow,
  isPhotoRow,
  isPieceRow,
  isSettingsRow,
} from './rowChecks'

export interface KindSpec {
  /** The Dexie table that holds the kind's rows. */
  table: string
  /** True for a row of this kind as it travels in a sync record. */
  check: (row: unknown) => boolean
  /** The property the kind's rows live under in a backup file. */
  backupKey: string
}

/**
 * What the app knows about each kind of record. Keys are in RECORD_KINDS
 * order. Data only: this file must not import the database or anything
 * under sync or backup, because the database imports sync.
 */
export const KIND_SPECS = {
  piece: { table: 'pieces', check: isPieceRow, backupKey: 'pieces' },
  entry: { table: 'entries', check: isEntryRow, backupKey: 'entries' },
  glazeApp: { table: 'glazeApps', check: isLayerRow, backupKey: 'glazeApps' },
  glaze: { table: 'glazes', check: isGlazeRow, backupKey: 'glazes' },
  combo: { table: 'combos', check: isComboRow, backupKey: 'combos' },
  clay: { table: 'clays', check: isClayRow, backupKey: 'clays' },
  settings: {
    table: 'settings',
    check: (row: unknown) =>
      isSettingsRow(row) && (row as { id: unknown }).id === 'app',
    backupKey: 'settings',
  },
  photo: { table: 'photos', check: isPhotoRow, backupKey: 'photos' },
} as const satisfies Record<RecordKind, KindSpec>

export type KindTable = (typeof KIND_SPECS)[RecordKind]['table']
export type BackupKey = (typeof KIND_SPECS)[RecordKind]['backupKey']

/**
 * Every kind's table, in RECORD_KINDS order. Photo is last, so a push sends a
 * step's, glaze's or combo's change before the photo's it links.
 */
export const KIND_TABLES: readonly KindTable[] = RECORD_KINDS.map(
  (kind) => KIND_SPECS[kind].table,
)
