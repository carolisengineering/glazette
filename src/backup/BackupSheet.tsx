import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { primaryButton, secondaryButton } from '../components/buttons'
import { Sheet } from '../components/Sheet'
import { SAVE_ERROR, useToast } from '../components/useToast'
import { shortDate } from '../db/dates'
import { db } from '../db/db'
import { setLastBackupAt } from '../db/ops'
import { elapsed, track } from '../telemetry/telemetry'
import { backupFileName, exportZip } from './export'
import { importZip, NewerBackupError, NotABackupError } from './import'
import { saveFile } from './saveFile'

function restoredMessage({ pieces }: { pieces: number }): string {
  if (pieces === 0) return 'Already up to date'
  return pieces === 1 ? 'Restored 1 piece' : `Restored ${pieces} pieces`
}

/** Save everything to one file, or restore from one. */
export function BackupSheet({ onClose }: { onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const lastBackupAt = useLiveQuery(
    () => db.settings.get('app'),
    [],
  )?.lastBackupAt
  const [busy, setBusy] = useState(false)
  // A built zip kept when the share sheet was blocked, so a fresh tap can share it.
  const [ready, setReady] = useState<{ blob: Blob; name: string }>()
  // Closing mid-action would hide the result toast.
  const close = () => {
    if (!busy) onClose()
  }
  const { show: showToast, toast } = useToast()

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (err) {
      showToast(
        err instanceof NotABackupError
          ? "This isn't a Glazette backup"
          : err instanceof NewerBackupError
            ? 'This backup is from a newer version of Glazette'
            : SAVE_ERROR,
      )
    } finally {
      setBusy(false)
    }
  }

  const share = async (blob: Blob, name: string, start: number) => {
    const result = await saveFile(blob, name)
    if (result === 'blocked') {
      setReady({ blob, name })
      showToast('Your backup is ready. Tap Save backup file to save it.')
      return
    }
    if (result === 'canceled') return
    setReady(undefined)
    await setLastBackupAt(new Date().toISOString())
    track('backup_saved', { ms: elapsed(start) })
  }

  const save = () =>
    run(async () => {
      const start = performance.now()
      const now = new Date()
      await share(await exportZip(now), backupFileName(now), start)
    })

  // No awaits before sharing: iOS needs the share to follow the tap directly.
  const saveReady = () => {
    if (ready) {
      const start = performance.now()
      void run(() => share(ready.blob, ready.name, start))
    }
  }

  const restore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Clear so choosing the same file again still fires a change.
    e.target.value = ''
    if (!file) return
    void run(async () => {
      const start = performance.now()
      const result = await importZip(file)
      track('backup_restored', { ms: elapsed(start) })
      showToast(restoredMessage(result))
      setReady(undefined)
    })
  }

  return (
    <Sheet
      title="Backup"
      onClose={close}
      after={toast}
      dismissOnBackdrop
      gap={6}
    >
      <section className="flex flex-col gap-2">
        <button
          type="button"
          onClick={ready ? saveReady : save}
          disabled={busy}
          className={primaryButton}
        >
          {ready ? 'Save backup file' : 'Save a backup'}
        </button>
        <p className="text-[13px] text-muted">
          One file with every piece, glaze and photo. Keep it somewhere safe,
          like iCloud Drive.
        </p>
        <p className="text-[13px] text-muted">
          {lastBackupAt
            ? `Last backup: ${shortDate(lastBackupAt)}`
            : 'No backup yet'}
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className={secondaryButton}
        >
          Restore from a backup
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={restore}
        />
      </section>
      <button type="button" onClick={close} className={secondaryButton}>
        Close
      </button>
    </Sheet>
  )
}
