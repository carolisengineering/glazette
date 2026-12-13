import { primaryButton, secondaryButton } from './buttons'

interface Props {
  onCancel: () => void
  onSave: () => void
  /** Disables both buttons. */
  busy?: boolean
  /** Also disables Save. */
  saveDisabled?: boolean
  /** Default "Cancel". */
  cancelLabel?: string
  /** Default "Save". */
  saveLabel?: string
}

/** The Cancel/Save pair at the bottom of a sheet. */
export function SheetActions({
  onCancel,
  onSave,
  busy,
  saveDisabled,
  cancelLabel = 'Cancel',
  saveLabel = 'Save',
}: Props) {
  return (
    <div className="flex gap-3">
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className={`${secondaryButton} flex-1`}
      >
        {cancelLabel}
      </button>
      <button
        type="button"
        onClick={onSave}
        disabled={busy || saveDisabled}
        className={`${primaryButton} flex-1`}
      >
        {saveLabel}
      </button>
    </div>
  )
}
