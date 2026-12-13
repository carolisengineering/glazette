import type { Table } from 'dexie'
import { changedAt, changeTime, justAfter } from '../db/changeTime'
import { comboId } from '../db/combos'
import type { GlazetteDB } from '../db/db'
import { withPhotoHolders } from '../db/photoRefs'
import { nameKey } from '../db/rowChecks'
import { DEFAULT_GLAZE_COLOR } from '../db/seed'
import { releaseSwatch } from '../db/swatch'
import type { Piece } from '../db/types'
import type { Row } from './records'

/**
 * First sign-in: a live local glaze or clay that isn't the account's, whose
 * name matches a live one that is, becomes that one. Its details carry over to
 * the account's row (see carriedDetails), everything pointing at it moves to
 * the account's id, and the local duplicate is deleted. When both glazes had
 * a swatch, the photo of the one that didn't stay is deleted. Combos move
 * onto the account's glazes too (see moveCombos). A normal tracked write, so
 * the changes sync. A piece that moves to the account's
 * clay changes 1 ms after it last did: past a server copy with the same
 * change time (left by an earlier full sync that stopped partway), still
 * behind any later one, and in the same place on the shelf.
 */
export function mergeByName(
  db: GlazetteDB,
  accountIds: { glaze: Set<string>; clay: Set<string> },
): Promise<void> {
  return db.transaction(
    'rw',
    withPhotoHolders(db, [
      db.glazes,
      db.combos,
      db.clays,
      db.glazeApps,
      db.pieces,
      db.settings,
      db.photos,
    ]),
    async () => {
      const glazes = await joinByName(db, db.glazes, accountIds.glaze)
      const clays = await joinByName(db, db.clays, accountIds.clay)
      if (glazes.size > 0) await moveCombos(db, glazes)
      if (glazes.size > 0) {
        await db.glazeApps
          .filter((a) => glazes.has(a.glazeId))
          .modify((a) => {
            a.glazeId = glazes.get(a.glazeId) as string
          })
      }
      // One write per piece, so a piece with both a joined clay and a joined
      // glaze in its plan keeps both changes.
      const usesJoined = (p: Piece) =>
        (p.clayId !== undefined && clays.has(p.clayId)) ||
        (p.glazePlan?.some((l) => glazes.has(l.glazeId)) ?? false)
      if (clays.size > 0 || glazes.size > 0) {
        await db.pieces.filter(usesJoined).modify((p) => {
          if (p.clayId !== undefined && clays.has(p.clayId)) {
            p.clayId = clays.get(p.clayId)
          }
          if (p.glazePlan) {
            p.glazePlan = p.glazePlan.map((l) => ({
              ...l,
              glazeId: glazes.get(l.glazeId) ?? l.glazeId,
            }))
          }
          p.updatedAt = justAfter(changedAt(p))
        })
      }
      if (clays.size > 0) {
        const settings = await db.settings.get('app')
        const joined = settings?.defaultClayId
          ? clays.get(settings.defaultClayId)
          : undefined
        if (joined) await db.settings.update('app', { defaultClayId: joined })
      }
    },
  )
}

/**
 * Points live combos at the account's glazes: each becomes the combo of its
 * new stack and is deleted under its old id. When the new stack already has a
 * live combo, the one that changed later keeps its photo there (on a tie, the
 * one already there) and the other photo is released, as when two devices
 * make the same stack. A write to an existing row is dated past its last
 * change, so it wins over that copy.
 */
async function moveCombos(
  db: GlazetteDB,
  glazes: Map<string, string>,
): Promise<void> {
  const moving = await db.combos
    .filter((c) => !c.deletedAt && c.layers.some((l) => glazes.has(l)))
    .toArray()
  const now = new Date().toISOString()
  // When a moved combo's photo went onto a stack here, that combo's own
  // change time, so a second combo moving onto the stack is compared fairly.
  const photoTime = new Map<string, string>()
  for (const combo of moving) {
    const layers = combo.layers.map((l) => glazes.get(l) ?? l)
    const id = comboId(layers)
    const existing = await db.combos.get(id)
    await db.combos.update(combo.id, { deletedAt: now })
    const live = existing && !existing.deletedAt
    if (live) {
      const existingTime = photoTime.get(id) ?? changedAt(existing)
      if (changedAt(combo) <= existingTime) {
        await releaseSwatch(db, combo.swatchPhotoId, now)
        continue
      }
    }
    await db.combos.put({
      id,
      layers,
      swatchPhotoId: combo.swatchPhotoId,
      createdAt: existing?.createdAt ?? combo.createdAt ?? now,
      ...(existing ? { updatedAt: changeTime(existing, now) } : {}),
    })
    photoTime.set(id, changedAt(combo))
    if (live && existing.swatchPhotoId !== combo.swatchPhotoId) {
      await releaseSwatch(db, existing.swatchPhotoId, now)
    }
  }
}

/**
 * Deletes the local duplicates in one table, first carrying their details onto
 * the account's rows; returns duplicate id -> account id. A glaze swatch that
 * neither row keeps is released.
 */
async function joinByName(
  db: GlazetteDB,
  table: GlazetteDB['glazes'] | GlazetteDB['clays'],
  accountIds: Set<string>,
): Promise<Map<string, string>> {
  // Read and written as plain rows, so details carry over generically.
  const rows = table as unknown as Table<NamedRow, string>
  const live = await rows.filter((r) => !r.deletedAt).toArray()
  const accountByName = new Map<string, NamedRow>()
  for (const row of live) {
    const key = nameKey(row.name)
    if (accountIds.has(row.id) && !accountByName.has(key)) {
      accountByName.set(key, row)
    }
  }
  const joined = new Map<string, string>()
  const deletedAt = new Date().toISOString()
  for (const row of live) {
    const target = accountByName.get(nameKey(row.name))
    if (accountIds.has(row.id) || !target) continue
    joined.set(row.id, target.id)
    const swatches = [target.swatchPhotoId, row.swatchPhotoId]
    const details = carriedDetails(row, target)
    if (Object.keys(details).length > 0) {
      // Dated past the account copy's last change so the carry wins.
      const updatedAt = changeTime(target, new Date().toISOString())
      await rows.update(target.id, { ...details, updatedAt })
      // As stored now, for a second duplicate of the same name.
      Object.assign(target, details, { updatedAt })
    }
    await rows.update(row.id, { deletedAt })
    for (const photoId of swatches) {
      if (typeof photoId === 'string' && photoId !== target.swatchPhotoId) {
        await releaseSwatch(db, photoId, deletedAt)
      }
    }
  }
  return joined
}

type NamedRow = Row & { name: string }

/** Never carried from a local duplicate onto the account's row. */
const NOT_CARRIED = new Set(['id', 'name', 'deletedAt', 'dirty', 'updatedAt'])

/** On a tie, filled in from the local duplicate when the account's is empty. */
const FILLED_ON_TIE = ['notes', 'cone']

const isBlank = (v: unknown) => v === undefined || v === null || v === ''

const isDefaultColor = (v: unknown) =>
  v === undefined ||
  (typeof v === 'string' &&
    v.toLowerCase() === DEFAULT_GLAZE_COLOR.toLowerCase())

/**
 * What a local duplicate adds to the account's row it merges into: all its
 * details when it changed later; on a tie, only what the account's row lacks
 * (empty notes or cone, the default color); nothing when the account's row
 * changed later. The account's name always stays. A glaze swatch, with its
 * color, carries onto an account glaze without one whatever the times; an
 * account swatch that stays keeps its color.
 */
function carriedDetails(local: Row, account: Row): Record<string, unknown> {
  const localTime = changedAt(local)
  const accountTime = changedAt(account)
  const details: Record<string, unknown> = {}
  if (
    local.swatchPhotoId !== undefined &&
    account.swatchPhotoId === undefined
  ) {
    details.swatchPhotoId = local.swatchPhotoId
    if (local.color !== undefined) details.color = local.color
  }
  if (localTime > accountTime) {
    for (const [key, value] of Object.entries(local)) {
      if (
        !NOT_CARRIED.has(key) &&
        value !== undefined &&
        account[key] !== value
      )
        details[key] = value
    }
  } else if (localTime === accountTime) {
    for (const key of FILLED_ON_TIE) {
      if (isBlank(account[key]) && !isBlank(local[key]))
        details[key] = local[key]
    }
    if (
      'color' in local &&
      isDefaultColor(account.color) &&
      !isDefaultColor(local.color)
    ) {
      details.color = local.color
    }
  }
  // An account swatch that stays keeps its own color.
  if (
    account.swatchPhotoId !== undefined &&
    details.swatchPhotoId === undefined
  ) {
    delete details.color
  }
  return details
}
