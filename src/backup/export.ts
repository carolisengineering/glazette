import { type Zippable, zipSync } from 'fflate'
import { RECORD_KINDS, type RecordKind } from '../../shared/syncProtocol'
import { db } from '../db/db'
import { KIND_SPECS, KIND_TABLES } from '../db/kinds'
import type { Photo } from '../db/types'
import { bytesOf } from '../photos/bytes'
import { withoutDeviceFields } from '../sync/track'
import {
  BACKUP_JSON_PATH,
  BACKUP_VERSION,
  type BackupJson,
  photoPath,
  thumbPath,
} from './format'

export type ReadBytes = (blob: Blob) => Promise<Uint8Array>

// Strict on purpose: a photo that isn't a real Blob must fail the export, not
// land in the backup as an empty file.
export const readBlobBytes: ReadBytes = async (blob) => {
  if (!blob || typeof blob.arrayBuffer !== 'function') {
    throw new Error('Cannot export a photo that is not a Blob')
  }
  return new Uint8Array(await blob.arrayBuffer())
}

export function backupFileName(now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `glazette-${y}-${m}-${d}.zip`
}

export async function exportZip(
  now: Date = new Date(),
  readBytes: ReadBytes = readBlobBytes,
): Promise<Blob> {
  const [rows, images] = await db.transaction(
    'r',
    [...KIND_TABLES.map((table) => db.table(table)), db.photoBytes],
    // Must be an async function: Dexie keeps the transaction across native
    // awaits only when the scope function itself is async.
    async () => {
      // Settings is one row; every other kind is a list.
      const rows = Object.fromEntries(
        await Promise.all(
          RECORD_KINDS.map(async (kind) => {
            const table = db.table(KIND_SPECS[kind].table)
            return [
              kind,
              kind === 'settings'
                ? await table.get('app')
                : await table.toArray(),
            ] as const
          }),
        ),
      ) as Record<RecordKind, unknown>
      // By hash, so rows sharing an image share its files. A photo whose
      // bytes haven't downloaded yet has details only.
      const images = new Map<string, { blob: Blob; thumb?: Blob }>()
      for (const photo of rows.photo as Photo[]) {
        if (images.has(photo.hash)) continue
        const bytes = await bytesOf(db, photo)
        if (bytes) images.set(photo.hash, bytes)
      }
      return [rows, images] as const
    },
  )

  const files: Zippable = {}
  for (const [hash, { blob, thumb }] of images) {
    // JPEGs are already compressed, so store them.
    files[photoPath(hash)] = [await readBytes(blob), { level: 0 }]
    if (thumb) files[thumbPath(hash)] = [await readBytes(thumb), { level: 0 }]
  }

  // The rows go in after the three header fields, in RECORD_KINDS order.
  // Photos lose their device-only fields; no settings is null.
  const inBackup = (kind: RecordKind) =>
    kind === 'photo'
      ? (rows.photo as Photo[]).map(withoutDeviceFields)
      : kind === 'settings'
        ? (rows.settings ?? null)
        : rows[kind]
  const json = {
    version: BACKUP_VERSION,
    dbVersion: db.verno,
    exportedAt: now.toISOString(),
    ...Object.fromEntries(
      RECORD_KINDS.map((kind) => [KIND_SPECS[kind].backupKey, inBackup(kind)]),
    ),
  } as BackupJson
  files[BACKUP_JSON_PATH] = new TextEncoder().encode(JSON.stringify(json))

  return new Blob([zipSync(files) as BlobPart], { type: 'application/zip' })
}
