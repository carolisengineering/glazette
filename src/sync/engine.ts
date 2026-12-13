import {
  isSyncRecord,
  PUSH_LIMIT,
  PUSH_MAX_BYTES,
  type PullResponse,
  type PushResponse,
  type SyncRecord,
} from '../../shared/syncProtocol'
import type { GlazetteDB } from '../db/db'
import { captureError } from '../telemetry/telemetry'
import { holdDropped, releaseHeld } from './droppedPhotos'
import { mergeByName } from './firstSignIn'
import { mergePhotosByHash } from './photoMerge'
import {
  type ApplyResult,
  applyRecords,
  clearDirty,
  markAllDirty,
  readDirty,
  recordKey,
} from './records'
import { settlePhotos } from './settlePhotos'
import { quietly } from './track'

export type StopReason = 'offline' | 'signed-out' | 'error'

/** A sync that can't go on, and why. Thrown by a transport. */
export class SyncStopped extends Error {
  readonly reason: StopReason

  constructor(reason: StopReason) {
    super(`Sync stopped: ${reason}`)
    this.name = 'SyncStopped'
    this.reason = reason
  }
}

/** How the device talks to the sync server. Either method throws SyncStopped. */
export interface Transport {
  push(records: SyncRecord[]): Promise<PushResponse>
  pull(since: number): Promise<PullResponse>
}

export type SyncOutcome = 'done' | StopReason

/**
 * One sync with the account: pull and apply what changed there, merge
 * same-named glazes and clays on the first sync for this account, merge
 * photos of the same image, send each photo a step's, glaze's or combo's
 * losing copy showed to Recently Deleted, settle photos against the steps that
 * show them, then push what changed here. Never throws.
 *
 * When the sync ends, whatever the outcome, `onUnusable` is called once with
 * how many pulled or rejected records this version couldn't use, and a
 * nonzero count is warned about once.
 */
export async function syncOnce(
  db: GlazetteDB,
  transport: Transport,
  account: string,
  onUnusable?: (count: number) => void,
): Promise<SyncOutcome> {
  const unusable = { count: 0, kinds: new Set<string>() }
  try {
    await run(db, transport, account, unusable)
    return 'done'
  } catch (error) {
    if (error instanceof SyncStopped) return error.reason
    console.error(error)
    captureError(error)
    return 'error'
  } finally {
    // A failure in the report can't change the outcome, and the warning and
    // the callback don't skip each other.
    try {
      if (unusable.count > 0) {
        const kinds = [...unusable.kinds].sort().join(', ')
        console.warn(
          `Skipped ${unusable.count} synced records this version can't use (${kinds}).`,
        )
      }
    } catch (error) {
      captureError(error)
    }
    try {
      onUnusable?.(unusable.count)
    } catch (error) {
      captureError(error)
    }
  }
}

/** Unusable records added up across a sync's pull pages and pushes. */
interface UnusableTotal {
  count: number
  kinds: Set<string>
}

function tally(total: UnusableTotal, result: ApplyResult): void {
  total.count += result.unusable
  for (const kind of result.unusableKinds) total.kinds.add(kind)
}

async function run(
  db: GlazetteDB,
  transport: Transport,
  account: string,
  unusable: UnusableTotal,
): Promise<void> {
  // 1. A device that hasn't finished a sync for this account sends everything.
  const state = await db.syncState.get('state')
  const full = !state || state.account !== account
  if (full) await markAllDirty(db)
  let cursor = full ? 0 : state.cursor

  // 2. Pull every page. An incremental sync keeps its place page by page; a
  // full one starts over until it completes.
  const accountIds = { glaze: new Set<string>(), clay: new Set<string>() }
  for (;;) {
    const page = await transport.pull(cursor)
    if (page.more && page.cursor <= cursor) {
      throw new Error(`Sync pull is stuck at cursor ${cursor}`)
    }
    // The photo a step's, glaze's or combo's losing copy showed is held with
    // the page, so a sync that stops before the release still releases it
    // next time.
    if (full) {
      await quietly(db, async () => {
        const result = await applyRecords(db, page.records)
        tally(unusable, result)
        await holdDropped(db, result.dropped)
      })
      for (const record of page.records) {
        if (
          isSyncRecord(record) &&
          (record.kind === 'glaze' || record.kind === 'clay')
        ) {
          accountIds[record.kind].add(record.id)
        }
      }
    } else {
      await quietly(db, async () => {
        const result = await applyRecords(db, page.records)
        tally(unusable, result)
        await holdDropped(db, result.dropped)
        await db.syncState.update('state', { cursor: page.cursor })
      })
    }
    cursor = page.cursor
    if (!page.more) break
  }

  // 3. The first sync for this account joins same-named glazes and clays.
  if (full) await mergeByName(db, accountIds)

  // The same image under two ids becomes one photo, so its changes are in
  // the push below.
  await mergePhotosByHash(db)
  // A photo that one copy of a step, glaze or combo showed and the kept copy
  // doesn't goes to Recently Deleted, once the whole pull is in so a step,
  // glaze or combo later in it that shows the photo keeps it, and a photo
  // deleted in it stays deleted without a place. After the merge, so the same
  // image under another id is merged rather than deleted.
  await releaseHeld(db)
  // With the whole pull in, each photo follows the steps that show it: a
  // deleted step's photo is deleted, and a photo a live step shows comes back.
  // A purged photo a live step still shows comes back as a new photo, when
  // this device holds its bytes. Steps push before photos, so a removal pulled here arrives with its step's
  // change, and this doesn't undo it.
  await settlePhotos(db)

  // 4. Push what changed here. A row edited while its push is in flight keeps
  // its mark for the next sync. The server's copy is applied before the mark
  // is cleared, so on a tie the server's copy wins over the dirty row. A row
  // whose server copy this version can't use keeps its mark too, so a later
  // version applies that copy.
  for (const chunk of inPushes(await readDirty(db))) {
    const { rejected } = await transport.push(chunk)
    await quietly(db, async () => {
      const result = await applyRecords(db, rejected)
      tally(unusable, result)
      const { skippedKeys, dropped } = result
      await holdDropped(db, dropped)
      await clearDirty(
        db,
        chunk.filter((record) => !skippedKeys.has(recordKey(record))),
      )
    })
    // A rejected step, glaze or combo can drop a photo too. Tracked, so the
    // next sync sends the delete.
    await releaseHeld(db)
  }

  // 5. Done.
  await db.syncState.put({
    id: 'state',
    account,
    cursor,
    lastSyncedAt: new Date().toISOString(),
  })
}

const utf8 = new TextEncoder()

/**
 * Splits records into pushes of at most PUSH_LIMIT records and at most
 * PUSH_MAX_BYTES bytes as UTF-8 JSON, the way the server counts its limit.
 * A record that can be sent always fits on its own.
 */
function inPushes(records: SyncRecord[]): SyncRecord[][] {
  const pushes: SyncRecord[][] = []
  let current: SyncRecord[] = []
  let bytes = 2 // the array's brackets
  for (const record of records) {
    const size = utf8.encode(JSON.stringify(record)).length
    // A comma before every record but the first.
    const full =
      current.length >= PUSH_LIMIT || bytes + 1 + size > PUSH_MAX_BYTES
    if (current.length > 0 && full) {
      pushes.push(current)
      current = []
      bytes = 2
    }
    bytes += (current.length > 0 ? 1 : 0) + size
    current.push(record)
  }
  if (current.length > 0) pushes.push(current)
  return pushes
}
