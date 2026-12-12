// Compile-time only: no runtime code. Fails the typecheck if a client row
// type renames or retypes a field the server reads (see shared/serverFields.ts).
import type { ServerReads } from '../../shared/serverFields.ts'
import type {
  Combo,
  Glaze,
  GlazeApplication,
  Photo,
  Piece,
  StageEntry,
} from './types.ts'

// Plain assignability isn't enough: a row missing an optional field still
// assigns. So check key by key and name each field that is missing or retyped.
export type Mismatch<Row, Reads> = {
  [F in keyof Reads]-?: F extends keyof Row
    ? NonNullable<Row[F]> extends NonNullable<Reads[F]>
      ? never
      : F
    : F
}[keyof Reads]
export type Expect<T extends never> = T

export type PieceReadsMatch = Expect<Mismatch<Piece, ServerReads['piece']>>
export type EntryReadsMatch = Expect<Mismatch<StageEntry, ServerReads['entry']>>
export type GlazeAppReadsMatch = Expect<
  Mismatch<GlazeApplication, ServerReads['glazeApp']>
>
export type GlazeReadsMatch = Expect<Mismatch<Glaze, ServerReads['glaze']>>
export type ComboReadsMatch = Expect<Mismatch<Combo, ServerReads['combo']>>
export type PhotoReadsMatch = Expect<Mismatch<Photo, ServerReads['photo']>>

// A renamed field must fail.
export type RenamedFieldFails = Expect<
  // @ts-expect-error a renamed field fails
  Mismatch<
    Omit<StageEntry, 'photoId'> & { photoID?: string },
    ServerReads['entry']
  >
>
