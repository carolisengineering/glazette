import { PHOTO_HASH } from '../../shared/photoProtocol'
import { DEFAULT_GLAZE_COLOR } from './seed'
import { STAGES } from './stage'

// Checks for a row as it travels: in a backup or in a sync record. Unknown
// fields (and device-only ones such as dirty) are allowed.

const HEX_COLOR = /^#[0-9a-f]{6}$/i

/** A color written as #rrggbb. */
export const isHexColor = (v: unknown): v is string =>
  typeof v === 'string' && HEX_COLOR.test(v)

/** A stack is 2 or 3 glaze ids, none empty. */
export function isValidStack(layers: string[]): boolean {
  return (
    (layers.length === 2 || layers.length === 3) && layers.every((l) => !!l)
  )
}

/** A plain object: not null and not an array. */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isStringOrAbsent = (v: unknown) =>
  v === undefined || typeof v === 'string'

/**
 * A row is an object with a string id and the other listed string keys, and
 * `deletedAt` is a string or absent.
 */
export function isRow(
  row: unknown,
  stringKeys: string[] = [],
  extra: (row: Record<string, unknown>) => boolean = () => true,
): boolean {
  return (
    isObject(row) &&
    ['id', ...stringKeys].every((k) => typeof row[k] === 'string') &&
    isStringOrAbsent(row.deletedAt) &&
    extra(row)
  )
}

const isPlannedLayer = (l: unknown) =>
  isObject(l) &&
  typeof l.glazeId === 'string' &&
  // null is what JSON makes of an infinite number; read it as absent.
  (l.dips == null || typeof l.dips === 'number') &&
  isStringOrAbsent(l.method) &&
  isStringOrAbsent(l.note)

export const isPieceRow = (row: unknown) =>
  isRow(
    row,
    ['updatedAt', 'createdAt'],
    (r) =>
      r.glazePlan === undefined ||
      (Array.isArray(r.glazePlan) && r.glazePlan.every(isPlannedLayer)),
  )

export const isEntryRow = (row: unknown) =>
  isRow(
    row,
    ['pieceId'],
    (r) =>
      STAGES.includes(r.stage as never) &&
      ['photoId', 'date', 'note'].every((k) => isStringOrAbsent(r[k])),
  )

export const isLayerRow = (row: unknown) =>
  isRow(
    row,
    ['entryId', 'pieceId', 'glazeId'],
    (r) => typeof r.order === 'number',
  )

export const isGlazeRow = (row: unknown) =>
  isRow(row, ['name'], (r) => isStringOrAbsent(r.swatchPhotoId))

/** A combo: 2-3 glaze ids, top layer first, and its swatch photo. */
export const isComboRow = (row: unknown) =>
  isRow(
    row,
    ['swatchPhotoId'],
    (r) =>
      Array.isArray(r.layers) &&
      r.layers.every((l) => typeof l === 'string') &&
      isValidStack(r.layers as string[]),
  )

export const isClayRow = (row: unknown) => isRow(row, ['name'])

const isPositive = (v: unknown) => typeof v === 'number' && v > 0

/** A photo as a record: details only, so blob and thumb are absent. */
export const isPhotoRow = (row: unknown) =>
  isRow(
    row,
    ['hash', 'takenAt'],
    (r) =>
      PHOTO_HASH.test(r.hash as string) &&
      isPositive(r.width) &&
      isPositive(r.height) &&
      r.blob === undefined &&
      r.thumb === undefined &&
      isStringOrAbsent(r.updatedAt) &&
      isStringOrAbsent(r.mergedInto) &&
      (r.swatch === undefined || r.swatch === 1),
  )

export function isSettingsRow(row: unknown): boolean {
  return (
    isObject(row) &&
    ['defaultCone', 'bisqueNote', 'firedNote'].every(
      (k) => typeof row[k] === 'string',
    ) &&
    ['studioName', 'defaultClayId', 'lastBackupAt'].every((k) =>
      isStringOrAbsent(row[k]),
    )
  )
}

/** The glaze with a usable swatch color: anything but #rrggbb gets the default. */
export function withValidColor<T extends { color?: unknown }>(glaze: T): T {
  return isHexColor(glaze.color)
    ? glaze
    : { ...glaze, color: DEFAULT_GLAZE_COLOR }
}

/** How clays and glazes match by name: ignoring case and surrounding spaces. */
export const nameKey = (name: string) => name.trim().toLowerCase()
