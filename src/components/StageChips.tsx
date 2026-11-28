import { useEffect, useRef } from 'react'
import type { ShelfChip } from '../db/queries'
import { STAGES } from '../db/stage'

const LABELS: Record<ShelfChip, string> = {
  all: 'All',
  thrown: 'Thrown',
  trimmed: 'Trimmed',
  bisqued: 'Bisqued',
  glazed: 'Glazed',
  fired: 'Fired',
  lost: 'Lost',
}

interface Props {
  counts: Record<ShelfChip, number>
  active: ShelfChip
  onPick: (chip: ShelfChip) => void
  /**
   * Bumped when a chip is picked from outside the row (the empty shelf's Show
   * buttons). Each bump focuses the active chip and scrolls it into view,
   * since the row scrolls sideways and it may be off screen. Picks in the row
   * itself leave the row where it is.
   */
  reveal?: number
}

export function StageChips({ counts, active, onPick, reveal = 0 }: Props) {
  const chips: ShelfChip[] = [
    'all',
    ...STAGES,
    ...(counts.lost > 0 ? (['lost'] as const) : []),
  ]
  const activeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const chip = activeRef.current
    if (reveal === 0 || !chip) return
    chip.focus({ preventScroll: true })
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    chip.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
      behavior: still?.matches ? 'auto' : 'smooth',
    })
  }, [reveal])
  return (
    <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-0.5">
      {chips.map((chip) => {
        const on = chip === active
        return (
          <button
            key={chip}
            ref={on ? activeRef : undefined}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(chip)}
            className={`flex min-h-11 flex-none cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[15px] font-medium ${
              on
                ? 'bg-ink text-white'
                : 'border border-border bg-surface text-ink'
            }`}
          >
            {LABELS[chip]}
            <span
              className={`text-[13px] ${on ? 'text-white/70' : 'text-muted'}`}
            >
              {counts[chip]}
            </span>
          </button>
        )
      })}
    </div>
  )
}
