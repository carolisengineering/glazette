import { Sheet } from '../components/Sheet'
import { ComboStrips } from '../glazes/ComboStrips'
import type { ComboStrip, ComboView } from '../glazes/combos'

interface Props {
  /** The shown combos' strips, from the caller's read. */
  strips: ComboStrip[]
  onPick: (view: ComboView) => void
  onClose: () => void
}

/** Every shown combo, one sideways strip per bottom glaze. Tapping one picks it. */
export function ComboBrowseSheet({ strips, onPick, onClose }: Props) {
  return (
    <Sheet title="Combos" onClose={onClose}>
      <ComboStrips strips={strips} onSelect={onPick} />
      <button
        type="button"
        onClick={onClose}
        className="h-14 rounded-[28px] border border-border bg-surface text-[16px] font-semibold"
      >
        Close
      </button>
    </Sheet>
  )
}
