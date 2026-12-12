// The rule "a live holder shows this photo", as SQL, in the three shapes the
// cleanup job needs. A holder is live when it is unpurged and has no deletedAt.
// Built from the shared list of holders, once at module load.
import {
  fieldPath,
  PHOTO_HOLDERS,
  type PhotoHolder,
  type ServerKind,
} from '../shared/serverFields'

export interface HolderSql {
  // An EXISTS test that a live holder of the same user shows r.id. `r` is the
  // row being tested.
  exists: string
  // The kind, id and photo_id of each live holder of user ?1 that shows any of
  // the photo ids in ?2 (a JSON array).
  shownBy: string
  // The photo ids that live holders of user ?1 show, never null.
  held: string
}

// Kinds and fields go into the SQL as text, so they must be plain names.
const NAME = /^[A-Za-z]+$/

export function buildHolderSql(holders: readonly PhotoHolder[]): HolderSql {
  if (holders.length === 0) throw new Error('No photo holders')
  // Holders that share a field go in one clause: kind IN (...).
  const byField = new Map<string, ServerKind[]>()
  for (const { kind, field } of holders) {
    if (!NAME.test(kind) || !NAME.test(field)) {
      throw new Error(`Bad photo holder: ${kind}/${field}`)
    }
    byField.set(field, [...(byField.get(field) ?? []), kind])
  }
  const groups = [...byField].map(([field, kinds]) => ({
    // Each holder's field is checked against ServerReads by PHOTO_HOLDERS'
    // type, so its path is built here the way fieldPath builds it.
    path: `$.${field}`,
    deletedAt: fieldPath(kinds[0], 'deletedAt'),
    kinds:
      kinds.length === 1
        ? `= '${kinds[0]}'`
        : `IN (${kinds.map((k) => `'${k}'`).join(', ')})`,
  }))

  const exists = groups
    .map(
      (g) => `EXISTS (SELECT 1 FROM records s
    WHERE s.user_id = r.user_id AND s.kind ${g.kinds} AND s.purged_at IS NULL
      AND json_extract(s.data, '${g.deletedAt}') IS NULL
      AND json_extract(s.data, '${g.path}') = r.id)`,
    )
    .join('\n  OR ')

  const shownBy = groups
    .map(
      (g) => `SELECT kind, id, json_extract(data, '${g.path}') AS photo_id
  FROM records
  WHERE user_id = ?1 AND kind ${g.kinds} AND purged_at IS NULL
    AND json_extract(data, '${g.deletedAt}') IS NULL
    AND json_extract(data, '${g.path}') IN (SELECT value FROM json_each(?2))`,
    )
    .join('\n  UNION ALL\n  ')

  const held = groups
    .map(
      (g) => `SELECT json_extract(s.data, '${g.path}') FROM records s
      WHERE s.user_id = ?1 AND s.kind ${g.kinds} AND s.purged_at IS NULL
        AND json_extract(s.data, '${g.deletedAt}') IS NULL
        AND json_extract(s.data, '${g.path}') IS NOT NULL`,
    )
    .join('\n      UNION ALL\n      ')

  return { exists: `(${exists})`, shownBy, held }
}

export const HOLDER_SQL: HolderSql = buildHolderSql(PHOTO_HOLDERS)
