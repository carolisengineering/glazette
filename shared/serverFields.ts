// The fields inside each record's JSON data that the server reads by name
// (the cleanup job and the deleted-list query). The client checks these
// against its own row types at compile time (src/db/serverFieldsCheck.ts),
// so renaming one there fails the build instead of breaking cleanup.
export interface ServerReads {
  piece: { deletedAt?: string }
  entry: { pieceId: string; photoId?: string; deletedAt?: string }
  glazeApp: { pieceId: string; entryId: string; deletedAt?: string }
  glaze: { swatchPhotoId?: string; deletedAt?: string }
  combo: { swatchPhotoId: string; deletedAt?: string }
  photo: {
    hash: string
    deletedAt?: string
    mergedInto?: string
    swatch?: 1
    lastGlazeId?: string
    lastComboId?: string
  }
}

export type ServerKind = keyof ServerReads
export type ServerField<K extends ServerKind> = keyof ServerReads[K] & string

export interface PhotoHolder {
  kind: ServerKind
  field: string
}

// Records that can still show a photo, and the field that points at it.
export const PHOTO_HOLDERS = [
  { kind: 'entry', field: 'photoId' },
  { kind: 'glaze', field: 'swatchPhotoId' },
  { kind: 'combo', field: 'swatchPhotoId' },
] as const satisfies readonly {
  [K in ServerKind]: { kind: K; field: ServerField<K> }
}[ServerKind][]

export function fieldPath<K extends ServerKind>(
  _kind: K,
  field: ServerField<K>,
): string {
  return `$.${field}`
}
