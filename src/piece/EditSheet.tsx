import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { GlazeRows } from '../capture/GlazeRows'
import {
  ClayChips,
  type Form,
  FormChips,
  fieldLabel,
  useClayPick,
  useOrderedClays,
} from '../components/PieceFields'
import { Sheet } from '../components/Sheet'
import { SheetActions } from '../components/SheetActions'
import { SAVE_ERROR, useToast } from '../components/useToast'
import { db } from '../db/db'
import type { PlanLayerView } from '../db/queries'
import { savePieceEdit } from '../db/saves'
import type { Piece } from '../db/types'
import { track } from '../telemetry/telemetry'
import { StartFromPlan } from './StartFromPlan'
import { useGlazeRows } from './useGlazeRows'

interface Props {
  piece: Piece
  /** The piece's glaze step (see `glazeStep`), once it has one; its glazes can be edited here. */
  glazedStepId?: string
  /**
   * The piece's planned glazes, offered as "Start from plan" when no glazes
   * are used yet. Nothing fills in until the user taps it.
   */
  plan?: PlanLayerView[]
  onClose: () => void
}

/** Edit a piece's name, form, clay and (once Glazed) glazes. */
export function EditSheet({ piece, glazedStepId, plan, onClose }: Props) {
  const nameRef = useRef<HTMLInputElement>(null)
  const clays = useOrderedClays()
  const current = useLiveQuery(
    () => (piece.clayId ? db.clays.get(piece.clayId) : undefined),
    [piece.clayId],
  )
  const [name, setName] = useState(piece.name ?? '')
  const [form, setForm] = useState<Form | undefined>(
    piece.form === 'other' ? undefined : piece.form,
  )
  const clay = useClayPick(piece.clayId)
  const glazes = useGlazeRows(glazedStepId)
  const [saving, setSaving] = useState(false)
  const { show: showToast, toast } = useToast()

  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      const { glazesChanged } = await savePieceEdit({
        pieceId: piece.id,
        name: name.trim() || undefined,
        form: form ?? (piece.form === 'other' ? 'other' : undefined),
        clay: clay.choice(),
        glazes:
          glazedStepId && glazes.rows && glazes.changed
            ? { stepId: glazedStepId, rows: glazes.rows }
            : undefined,
      })
      track('piece_edited', { part: 'details' })
      if (glazesChanged) track('piece_edited', { part: 'glazes' })
      onClose()
    } catch {
      showToast(SAVE_ERROR)
      setSaving(false)
    }
  }

  return (
    <Sheet
      title="Edit piece"
      onClose={onClose}
      initialFocus={nameRef}
      after={toast}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="editName" className={fieldLabel}>
          Name
        </label>
        <input
          id="editName"
          ref={nameRef}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name it later"
          className="h-[52px] rounded-2xl border border-border bg-surface px-4 font-serif text-[22px] text-ink placeholder:text-[#6b7580]"
        />
      </div>
      <FormChips form={form} onChange={setForm} />
      <ClayChips
        clays={clays}
        retired={current?.deletedAt ? current : undefined}
        pick={clay}
      />
      {glazedStepId && glazes.rows ? (
        <div className="flex flex-col gap-1">
          <StartFromPlan
            plan={plan}
            rows={glazes.rows}
            setRows={glazes.setRows}
          />
          <GlazeRows
            value={glazes.rows}
            onChange={glazes.setRows}
            pieceId={piece.id}
          />
        </div>
      ) : null}
      <SheetActions onCancel={onClose} onSave={save} busy={saving} />
    </Sheet>
  )
}
