import { useState } from 'react'
import { Sheet, SheetTitle } from '../components/Sheet'
import { usePhotoUrl } from '../components/usePhotoUrl'
import { nameKey } from '../db/rowChecks'
import type { Glaze } from '../db/types'
import type { ProcessedImage } from '../photos/process'
import type { SwatchImage } from '../photos/swatchImage'
import { GlazeSwatch } from './GlazeSwatch'

export type GlazePick = { glazeId: string } | { newName: string }

/**
 * What the sheet shows above the field: a crop being named, as a small square
 * with a caption, or a whole photo, fitted so nothing is cut off.
 */
export type TilePickerPreview =
  | { kind: 'crop'; photo: SwatchImage; caption: string; sub?: string }
  | { kind: 'photo'; photo: ProcessedImage }

interface Props {
  title: string
  /** A line under the title. */
  sub?: string
  preview?: TilePickerPreview
  /** Every live glaze. */
  glazes: Glaze[]
  /** A glaze id left out of the grid. */
  exclude?: string
  /** Glaze ids shown faded, marked saved, but still pickable. */
  faded?: Set<string>
  onPick: (pick: GlazePick) => void
  onCancel: () => void
}

const input =
  'h-[52px] rounded-2xl border border-border bg-surface px-4 text-[16px] text-ink placeholder:text-[#6b7580]'

/**
 * A sheet for picking one glaze from the tile grid. The name field filters the
 * tiles; a name that matches no glaze offers a last New glaze tile.
 */
export function GlazeTilePicker({
  title,
  sub,
  preview,
  glazes,
  exclude,
  faded,
  onPick,
  onCancel,
}: Props) {
  // The whole photo shows full size, so its handwriting can be read.
  const previewUrl = usePhotoUrl(
    preview?.kind === 'photo' ? preview.photo.blob : preview?.photo.thumb,
  )
  const [name, setName] = useState('')

  const key = nameKey(name)
  const shown = glazes.filter(
    (g) => g.id !== exclude && (!key || nameKey(g.name).includes(key)),
  )
  const isNew = !!key && !glazes.some((g) => nameKey(g.name) === key)

  return (
    <Sheet
      title={title}
      onClose={onCancel}
      level="over"
      gap={4}
      // No initialFocus: the title takes focus, so the keyboard doesn't cover
      // the tiles on open.
      header={(t) => (
        <div className="flex flex-col gap-1">
          <SheetTitle {...t} />
          {sub && preview?.kind !== 'photo' ? (
            <p className="text-[15px] text-muted">{sub}</p>
          ) : null}
        </div>
      )}
    >
      {preview?.kind === 'photo' ? (
        <>
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Your test tiles"
              width={preview.photo.width}
              height={preview.photo.height}
              className="max-h-[40dvh] w-full rounded-[14px] bg-camera object-contain"
            />
          ) : null}
          {sub ? <p className="-mt-1 text-[15px] text-muted">{sub}</p> : null}
        </>
      ) : null}
      {preview?.kind === 'crop' ? (
        <div className="flex items-center gap-3 rounded-[18px] bg-surface p-2.5">
          <div className="size-14 flex-none overflow-hidden rounded-[14px] bg-border">
            {previewUrl ? (
              <img src={previewUrl} alt="" className="size-full object-cover" />
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="font-serif text-[19px] leading-tight">
              {preview.caption}
            </p>
            {preview.sub ? (
              <p className="text-[14px] text-muted">{preview.sub}</p>
            ) : null}
          </div>
        </div>
      ) : null}
      <input
        type="text"
        aria-label="Glaze name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Glaze name"
        className={input}
      />
      <div className="grid grid-cols-3 gap-x-2.5 gap-y-3.5">
        {shown.map((g) => {
          const saved = faded?.has(g.id) ?? false
          return (
            <button
              key={g.id}
              type="button"
              data-saved={saved || undefined}
              onClick={() => onPick({ glazeId: g.id })}
              className={`flex min-w-0 flex-col items-stretch gap-1.5 bg-transparent p-0 text-ink ${
                saved ? 'opacity-40' : ''
              }`}
            >
              <GlazeSwatch
                color={g.color}
                photoId={g.swatchPhotoId}
                className="aspect-square w-full overflow-hidden rounded-[14px]"
              />
              <span className="line-clamp-2 text-center text-[14px] leading-tight font-semibold break-words">
                {g.name}
              </span>
              {saved ? (
                <span className="-mt-1 text-center text-[12px] text-muted">
                  saved
                </span>
              ) : null}
            </button>
          )
        })}
        {isNew ? (
          <button
            type="button"
            onClick={() => onPick({ newName: name.trim() })}
            className="flex min-w-0 flex-col items-stretch gap-1.5 bg-transparent p-0 text-ink"
          >
            <span
              aria-hidden="true"
              className="flex aspect-square w-full items-center justify-center rounded-[14px] border-2 border-dashed border-border text-[26px] text-muted"
            >
              +
            </span>
            <span className="line-clamp-2 text-center text-[14px] leading-tight font-semibold break-words">
              New glaze
            </span>
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="h-14 flex-none rounded-[28px] border border-border bg-surface text-[16px] font-semibold"
      >
        Cancel
      </button>
    </Sheet>
  )
}
