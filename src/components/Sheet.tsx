import { type ReactNode, type Ref, type RefObject, useId, useRef } from 'react'
import { useModal } from './useModal'

const LEVEL = {
  base: 'z-40',
  over: 'z-50',
}

const GAP = {
  3: 'gap-3',
  4: 'gap-4',
  5: 'gap-5',
  6: 'gap-6',
}

export interface SheetTitleProps {
  id: string
  /** Present only when the title takes focus on open. */
  ref?: Ref<HTMLHeadingElement>
  /** Present only when the title takes focus on open. */
  tabIndex?: -1
  children: ReactNode
  /** Size and spacing classes. Default 'text-[24px] leading-tight'. */
  className?: string
}

/** The heading that labels a sheet. */
export function SheetTitle({
  id,
  ref,
  tabIndex,
  children,
  className = 'text-[24px] leading-tight',
}: SheetTitleProps) {
  return (
    <h2
      id={id}
      ref={ref}
      tabIndex={tabIndex}
      className={`font-serif ${className}${tabIndex === -1 ? ' outline-none' : ''}`}
    >
      {children}
    </h2>
  )
}

export interface SheetProps {
  title: string
  /** Escape, and a backdrop tap when dismissOnBackdrop is set. */
  onClose: () => void
  children: ReactNode
  /** A control inside the sheet, or 'panel' for the sheet itself. Default: the title. */
  initialFocus?: RefObject<HTMLElement | null> | 'panel'
  /** 'base' sits at z-40, 'over' at z-50. Default 'base'. */
  level?: 'base' | 'over'
  /** Default 5. */
  gap?: 3 | 4 | 5 | 6
  dismissOnBackdrop?: boolean
  /** Replaces the default heading. Spread the argument onto a SheetTitle. */
  header?: (title: SheetTitleProps) => ReactNode
  /** Rendered inside the backdrop, after the panel: toasts and nested sheets. */
  after?: ReactNode
}

/**
 * A bottom sheet: a dimmed backdrop, a dialog panel and its heading. Focus,
 * Escape and focus restoring come from useModal.
 */
export function Sheet({
  title,
  onClose,
  children,
  initialFocus,
  level = 'base',
  gap = 5,
  dismissOnBackdrop,
  header,
  after,
}: SheetProps) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const focusTitle = initialFocus === undefined
  const focusPanel = initialFocus === 'panel'
  useModal(
    focusPanel ? panelRef : (initialFocus ?? titleRef),
    onClose,
    containerRef,
  )

  const titleProps: SheetTitleProps = {
    id: titleId,
    children: title,
    ...(focusTitle ? { ref: titleRef, tabIndex: -1 } : {}),
  }

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 flex items-end justify-center bg-ink/40 ${LEVEL[level]}`}
    >
      {dismissOnBackdrop && (
        <button
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          onClick={onClose}
          className="absolute inset-0 cursor-default"
        />
      )}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={focusPanel ? -1 : undefined}
        className={`flex max-h-dvh w-full max-w-[430px] flex-col overflow-y-auto overscroll-contain rounded-t-[28px] bg-background px-5 pt-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-ink ${GAP[gap]}${dismissOnBackdrop ? ' relative' : ''}`}
      >
        {header ? header(titleProps) : <SheetTitle {...titleProps} />}
        {children}
      </div>
      {after}
    </div>
  )
}
