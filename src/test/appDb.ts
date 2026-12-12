import { db } from '../db/db'
import { ensureDefaults } from '../db/ops'

export function stubObjectUrls(
  make: (blob: Blob) => string = () => `blob:${crypto.randomUUID()}`,
): void {
  URL.createObjectURL = vi.fn(make)
  URL.revokeObjectURL = vi.fn()
}

/** Empties the app database, seeds the defaults (unless told not to) and stubs object URLs. */
export async function resetAppDb(
  options: { defaults?: boolean } = {},
): Promise<void> {
  await db.delete()
  await db.open()
  if (options.defaults !== false) await ensureDefaults()
  stubObjectUrls()
}
