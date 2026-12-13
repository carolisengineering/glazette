import { CHANGED_AT, EPOCH } from '../../shared/syncProtocol'

function normalized(v: unknown): string {
  if (typeof v !== 'string') return EPOCH
  if (CHANGED_AT.test(v)) return v
  const time = new Date(v).getTime()
  return Number.isNaN(time) ? EPOCH : new Date(time).toISOString()
}

/** A row's change time: the later of updatedAt and deletedAt. */
export function changedAt(row: {
  updatedAt?: string
  deletedAt?: string
}): string {
  const updated = normalized(row.updatedAt)
  const deleted =
    row.deletedAt === undefined ? EPOCH : normalized(row.deletedAt)
  if (deleted > updated) return deleted
  return updated
}

/** The ISO time 1 ms after `time`, a valid change time. */
export const justAfter = (time: string) =>
  new Date(Date.parse(time) + 1).toISOString()

/**
 * The time to date a change to a row: now, or just after the row's last
 * change if the clock that made it is ahead of ours, so the change wins over
 * the copy it changes.
 */
export function changeTime(
  row: { updatedAt?: string; deletedAt?: string },
  now: string,
): string {
  const after = justAfter(changedAt(row))
  return after > now ? after : now
}
