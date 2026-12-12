import { db } from './db'
import { ensureGlaze } from './glazeLibrary'
import { layerDetails } from './layerDetails'
import type { GlazeInput } from './ops'
import { notDeleted, type PlanLayerView } from './queries'
import { nameKey } from './rowChecks'
import type { GlazeApplication } from './types'

export interface GlazeRow {
  /** Stable React key; not saved. */
  key: string
  glazeId?: string
  name: string
  dips?: number
  method?: GlazeApplication['method']
  note?: string
}

/** A row with no glaze picked and no name typed. */
export const isBlankRow = (row: GlazeRow): boolean =>
  !row.glazeId && !row.name.trim()

/** Whether every row is blank, so a plan can replace them without losing anything. */
export const rowsAreBlank = (rows: GlazeRow[]): boolean =>
  rows.every(isBlankRow)

export const newGlazeRow = (): GlazeRow => ({
  key: crypto.randomUUID(),
  name: '',
})

/** A row's trimmed note, or undefined when there is none. */
const rowNote = (row: GlazeRow): string | undefined =>
  row.note?.trim() || undefined

/** The row's glaze: its id when it has one, otherwise its name ignoring case and spacing. */
const rowGlazeKey = (row: GlazeRow): string => row.glazeId ?? nameKey(row.name)

/**
 * Match each row to a library glaze (by id, then name ignoring case) or create
 * it once. Blank rows are skipped, but a row that already points at a glaze is
 * kept even without a name: its library glaze may not have synced yet.
 */
export async function resolveGlazeRows(rows: GlazeRow[]): Promise<GlazeInput> {
  const out: GlazeInput = []
  for (const row of rows) {
    if (isBlankRow(row)) continue
    out.push({
      glazeId: row.glazeId ?? (await ensureGlaze(row.name)),
      dips: row.dips,
      method: row.method,
      note: rowNote(row),
    })
  }
  return out
}

/** What a set of rows saves as, ignoring keys, blank rows, case and spacing. */
export const savedForm = (rows: GlazeRow[] | undefined): string =>
  JSON.stringify(
    (rows ?? [])
      .filter((r) => !isBlankRow(r))
      .map((r) => [rowGlazeKey(r), r.dips, r.method, rowNote(r)]),
  )

/**
 * The inverse of `resolveGlazeRows`: a step's live layers as editable rows. A
 * layer whose library glaze isn't here yet keeps its glazeId with a blank name.
 */
export async function loadGlazeRows(entryId: string): Promise<GlazeRow[]> {
  const apps = (await db.glazeApps.where('entryId').equals(entryId).toArray())
    .filter(notDeleted)
    .sort((a, b) => a.order - b.order)
  if (apps.length === 0) return [newGlazeRow()]
  const glazes = await db.glazes.bulkGet(apps.map((a) => a.glazeId))
  return apps.map((a, i) => ({
    key: crypto.randomUUID(),
    glazeId: a.glazeId,
    name: glazes[i]?.name ?? '',
    dips: a.dips,
    method: a.method,
    note: a.note,
  }))
}

const PLAN_KEY = 'plan-'

/** Whether a row was filled in from the plan (see `rowsFromPlan`). */
export const isPlanRow = (row: GlazeRow): boolean =>
  row.key.startsWith(PLAN_KEY)

/**
 * A plan as editable rows. Each row keeps its glazeId, so a name that is blank
 * (glaze not synced yet) is only shown, never matched.
 */
export function rowsFromPlan(layers: PlanLayerView[]): GlazeRow[] {
  return layers.map((l, i) => ({
    key: `${PLAN_KEY}${i}`,
    glazeId: l.glazeId,
    name: l.name,
    ...layerDetails(l),
  }))
}
