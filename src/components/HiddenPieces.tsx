import type { ShelfChip } from '../db/queries'

const pill =
  'flex h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-[15px] font-semibold text-ink'

const HIDDEN = [
  { chip: 'fired', word: 'fired' },
  { chip: 'lost', word: 'lost' },
] as const

interface Props {
  counts: Record<ShelfChip, number>
  onPick: (chip: ShelfChip) => void
}

/**
 * What an empty All shelf says when pieces exist but All hides them: fired
 * pieces past their 14 days and lost pieces each get a button to their chip.
 * Counts are the chips' own, so a button always agrees with its chip.
 */
export function HiddenPieces({ counts, onPick }: Props) {
  return (
    <div className="flex flex-col items-center gap-2 py-10">
      <p className="pb-2 text-center text-[16px] text-muted">
        Nothing in progress right now.
      </p>
      {HIDDEN.filter(({ chip }) => counts[chip] > 0).map(({ chip, word }) => (
        <button
          key={chip}
          type="button"
          className={pill}
          onClick={() => onPick(chip)}
        >
          Show {counts[chip]} {word} {counts[chip] === 1 ? 'piece' : 'pieces'}
        </button>
      ))}
    </div>
  )
}
