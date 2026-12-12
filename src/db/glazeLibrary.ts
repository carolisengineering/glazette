import { db } from './db'
import { upsertGlaze } from './ops'
import { notDeleted } from './queries'
import { nameKey } from './rowChecks'
import { DEFAULT_GLAZE_COLOR, DEFAULT_SETTINGS } from './seed'

/** The cone new glazes start with: the setting, or the app default when there is no settings row. */
export async function defaultCone(): Promise<string> {
  return (
    (await db.settings.get('app'))?.defaultCone ?? DEFAULT_SETTINGS.defaultCone
  )
}

/**
 * The id of the live library glaze with this name (ignoring case and
 * surrounding spaces), creating it if there is none. Reads glazes and settings,
 * so a caller's transaction must list both.
 */
export async function ensureGlaze(name: string): Promise<string> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Glaze name is required')
  const key = nameKey(trimmed)
  let found: string | undefined
  for (const g of await db.glazes.toArray()) {
    if (notDeleted(g) && nameKey(g.name) === key) found = g.id
  }
  return (
    found ??
    upsertGlaze({
      name: trimmed,
      cone: await defaultCone(),
      color: DEFAULT_GLAZE_COLOR,
    })
  )
}
