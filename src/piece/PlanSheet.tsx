import { useState } from 'react'
import { GlazeRows } from '../capture/GlazeRows'
import { Sheet } from '../components/Sheet'
import { SheetActions } from '../components/SheetActions'
import { SAVE_ERROR, useToast } from '../components/useToast'
import { type GlazeRow, newGlazeRow, rowsFromPlan } from '../db/glazeRows'
import type { PlanLayerView } from '../db/queries'
import { savePlan } from '../db/saves'
import type { Piece } from '../db/types'
import { track } from '../telemetry/telemetry'

interface Props {
  piece: Piece
  planLayers: PlanLayerView[]
  onClose: () => void
}

/** Edit the glazes planned for a piece, with the same rows used when logging glazes. */
export function PlanSheet({ piece, planLayers, onClose }: Props) {
  const [rows, setRows] = useState<GlazeRow[]>(() =>
    planLayers.length > 0 ? rowsFromPlan(planLayers) : [newGlazeRow()],
  )
  const [saving, setSaving] = useState(false)
  const { show: showToast, toast } = useToast()

  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      const changed = await savePlan(piece.id, rows)
      if (changed) track('piece_edited', { part: 'plan' })
      onClose()
    } catch {
      showToast(SAVE_ERROR)
      setSaving(false)
    }
  }

  return (
    <Sheet
      title="Glaze plan"
      onClose={onClose}
      initialFocus="panel"
      after={toast}
    >
      <GlazeRows value={rows} onChange={setRows} pieceId={piece.id} />
      <SheetActions onCancel={onClose} onSave={save} busy={saving} />
    </Sheet>
  )
}
