import { useEffect, useMemo, useState } from 'react'
import { type GlazeRow, loadGlazeRows, savedForm } from '../db/glazeRows'

/**
 * A glaze step's layers as editable rows, for Edit piece and the step sheet.
 * `rows` stays undefined until they load (and if loading fails, so the section
 * stays hidden). `changed` says whether the user's edits would save anything
 * different from what loaded; when they wouldn't, Save must leave the layers
 * alone, since they may have synced in from another device since.
 */
export function useGlazeRows(stepId: string | undefined): {
  rows: GlazeRow[] | undefined
  setRows: (rows: GlazeRow[]) => void
  changed: boolean
} {
  const [loaded, setLoaded] = useState<GlazeRow[]>()
  const [rows, setRows] = useState<GlazeRow[]>()

  useEffect(() => {
    if (!stepId) return
    let active = true
    loadGlazeRows(stepId).then(
      (next) => {
        if (!active) return
        setLoaded(next)
        setRows(next)
      },
      () => {},
    )
    return () => {
      active = false
    }
  }, [stepId])

  const changed = useMemo(
    () => rows !== undefined && savedForm(rows) !== savedForm(loaded),
    [rows, loaded],
  )
  return { rows, setRows, changed }
}
