import { type RefObject, useEffect, useRef } from 'react'

/** Open modals, oldest first. Only the last one answers Escape. */
const openModals: symbol[] = []

const CONTROLS = 'a[href], button, input, select, textarea, [tabindex]'

/** Controls inside `container` that Tab can reach, in document order. */
function tabbable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(CONTROLS)).filter(
    (el) =>
      !(el as HTMLButtonElement).disabled &&
      el.tabIndex >= 0 &&
      !el.matches('input[type="hidden"]') &&
      !el.closest('[hidden]') &&
      !(typeof el.checkVisibility === 'function' && !el.checkVisibility()),
  )
}

/**
 * Modal behavior: focus moves to `initialFocus` on open, Escape calls `onClose`,
 * and focus returns to whatever had it before when the modal unmounts. While it
 * is the topmost modal, Tab and Shift+Tab wrap at the ends of `container` (the
 * modal's outermost element) instead of leaving it, and focus that lands outside
 * it comes back in. The page behind does not scroll while any modal is open.
 */
export function useModal(
  initialFocus: RefObject<HTMLElement | null>,
  onClose: () => void,
  container: RefObject<HTMLElement | null>,
) {
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const id = Symbol('modal')
    // A child modal mounted in the same commit as its parent lands below it
    // here, since React runs child effects first.
    openModals.push(id)
    document.documentElement.style.overflow = 'hidden'
    const opener = document.activeElement
    initialFocus.current?.focus()
    let pending: ReturnType<typeof setTimeout> | undefined
    const onKey = (e: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== id) return
      if (e.key === 'Escape') close.current()
      if (e.key !== 'Tab' || !container.current) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const controls = tabbable(container.current)
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (!first || !last) {
        e.preventDefault()
        return
      }
      const here = document.activeElement
      // With focus on <body> (a control vanished, or a tap on blank space) the
      // browser continues from where focus was lost.
      const outside =
        here !== document.body && !controls.includes(here as HTMLElement)
      if (e.shiftKey ? here === first || outside : here === last || outside) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
        return
      }
      // WebKit's Tab skips buttons, so from a field before a button it can
      // land on <body>, where no focusin fires. Check once the browser has
      // moved focus, and pull it back in.
      const backwards = e.shiftKey
      clearTimeout(pending)
      pending = setTimeout(() => {
        const box = container.current
        if (openModals[openModals.length - 1] !== id || !box) return
        if (box.contains(document.activeElement)) return
        const now = tabbable(box)
        const target = backwards ? now[now.length - 1] : now[0]
        ;(target ?? initialFocus.current)?.focus()
      }, 0)
    }
    document.addEventListener('keydown', onKey)
    // Focus that lands outside the topmost modal (not by Tab) is pulled back in.
    const onFocusIn = (e: FocusEvent) => {
      const box = container.current
      if (openModals[openModals.length - 1] !== id || !box) return
      if (e.target instanceof Node && box.contains(e.target)) return
      ;(tabbable(box)[0] ?? initialFocus.current)?.focus()
    }
    document.addEventListener('focusin', onFocusIn)
    return () => {
      clearTimeout(pending)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocusIn)
      openModals.splice(openModals.indexOf(id), 1)
      if (openModals.length === 0) document.documentElement.style.overflow = ''
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [initialFocus, container])
}
