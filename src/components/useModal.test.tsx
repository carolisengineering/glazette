import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { onTestFinished } from 'vitest'
import { useModal } from './useModal'

function Modal({
  onClose,
  children,
}: {
  onClose: () => void
  children?: React.ReactNode
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const container = useRef<HTMLDivElement>(null)
  useModal(ref, onClose, container)
  return (
    <div ref={container}>
      <button type="button" ref={ref}>
        x
      </button>
      {children}
    </div>
  )
}

test('Escape closes only the topmost modal, then the one below', async () => {
  const outer = vi.fn()
  const inner = vi.fn()
  const { rerender } = render(<Modal onClose={outer} />)
  rerender(
    <Modal onClose={outer}>
      <Modal onClose={inner} />
    </Modal>,
  )
  await userEvent.keyboard('{Escape}')
  expect(inner).toHaveBeenCalledTimes(1)
  expect(outer).not.toHaveBeenCalled()
  rerender(<Modal onClose={outer} />)
  await userEvent.keyboard('{Escape}')
  expect(outer).toHaveBeenCalledTimes(1)
  expect(inner).toHaveBeenCalledTimes(1)
})

function Popup({
  onClose = () => {},
  children,
}: {
  onClose?: () => void
  children?: React.ReactNode
}) {
  const container = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useModal(title, onClose, container)
  return (
    <div ref={container}>
      <h2 ref={title} tabIndex={-1}>
        Title
      </h2>
      {children}
    </div>
  )
}

const button = (name: string) => screen.getByRole('button', { name })

function renderWithPage(popup: React.ReactNode) {
  return render(
    <>
      <button type="button">behind</button>
      {popup}
      <button type="button">after</button>
    </>,
  )
}

test('Tab from the last control goes to the first', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  button('two').focus()
  await userEvent.tab()
  expect(button('one')).toHaveFocus()
})

test('Shift+Tab from the first control goes to the last', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  button('one').focus()
  await userEvent.tab({ shift: true })
  expect(button('two')).toHaveFocus()
})

test('from the title, Tab goes to the first control and Shift+Tab to the last', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  expect(screen.getByRole('heading')).toHaveFocus()
  await userEvent.tab()
  expect(button('one')).toHaveFocus()
  screen.getByRole('heading').focus()
  await userEvent.tab({ shift: true })
  expect(button('two')).toHaveFocus()
})

test('Tab between controls in the middle is left to the browser', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
      <button type="button">three</button>
    </Popup>,
  )
  button('one').focus()
  await userEvent.tab()
  expect(button('two')).toHaveFocus()
})

test('disabled and hidden controls are skipped', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
      <button type="button" disabled>
        off
      </button>
      <input type="file" hidden aria-label="file" />
      <div hidden>
        <button type="button">inside hidden</button>
      </div>
      <button type="button" tabIndex={-1}>
        not in tab order
      </button>
    </Popup>,
  )
  button('two').focus()
  await userEvent.tab()
  expect(button('one')).toHaveFocus()
})

test('Tab does nothing when no control can take it', async () => {
  renderWithPage(
    <Popup>
      <button type="button" disabled>
        off
      </button>
    </Popup>,
  )
  await userEvent.tab()
  expect(screen.getByRole('heading')).toHaveFocus()
})

test('with two pop-ups open Tab stays in the top one, then in the one below', async () => {
  const { rerender } = renderWithPage(
    <Popup>
      <button type="button">lower</button>
    </Popup>,
  )
  const both = (
    <>
      <button type="button">behind</button>
      <Popup>
        <button type="button">lower</button>
      </Popup>
      <Popup>
        <button type="button">upper one</button>
        <button type="button">upper two</button>
      </Popup>
      <button type="button">after</button>
    </>
  )
  rerender(both)
  button('upper two').focus()
  await userEvent.tab()
  expect(button('upper one')).toHaveFocus()
  rerender(
    <>
      <button type="button">behind</button>
      <Popup>
        <button type="button">lower</button>
      </Popup>
      <button type="button">after</button>
    </>,
  )
  button('lower').focus()
  await userEvent.tab()
  expect(button('lower')).toHaveFocus()
})

test('focus that lands outside the pop-up comes back to its first control', () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  button('behind').focus()
  expect(button('one')).toHaveFocus()
})

test('focus that lands outside comes back to where the pop-up started when it has no control', () => {
  renderWithPage(<Popup />)
  button('behind').focus()
  expect(screen.getByRole('heading')).toHaveFocus()
})

test('only the top pop-up pulls focus back', () => {
  renderWithPage(
    <>
      <Popup>
        <button type="button">lower</button>
      </Popup>
      <Popup>
        <button type="button">upper</button>
      </Popup>
    </>,
  )
  button('lower').focus()
  expect(button('upper')).toHaveFocus()
})

test('closing a pop-up puts focus back on what opened it', () => {
  const { rerender } = render(<button type="button">opener</button>)
  button('opener').focus()
  rerender(
    <>
      <button type="button">opener</button>
      <Popup>
        <button type="button">one</button>
      </Popup>
    </>,
  )
  rerender(<button type="button">opener</button>)
  expect(button('opener')).toHaveFocus()
})

const pageOverflow = () => document.documentElement.style.overflow

test('the page does not scroll while a pop-up is open', () => {
  const { rerender } = render(<Popup />)
  expect(pageOverflow()).toBe('hidden')
  rerender(<div />)
  expect(pageOverflow()).toBe('')
})

test('with two pop-ups, scrolling stays off until both are gone', () => {
  const { rerender } = render(
    <>
      <Popup key="a" />
      <Popup key="b" />
    </>,
  )
  rerender(<Popup key="a" />)
  expect(pageOverflow()).toBe('hidden')
  rerender(<div />)
  expect(pageOverflow()).toBe('')
})

test('scrolling stays off when the lower of two pop-ups goes first', () => {
  const { rerender } = render(
    <>
      <Popup key="a" />
      <Popup key="b" />
    </>,
  )
  rerender(<Popup key="b" />)
  expect(pageOverflow()).toBe('hidden')
  rerender(<div />)
  expect(pageOverflow()).toBe('')
})

test('scrolling comes back when the screen holding a pop-up is removed', () => {
  const { unmount } = render(<Popup />)
  unmount()
  expect(pageOverflow()).toBe('')
})

// Stands in for WebKit, which skips buttons on Tab and can leave focus on <body>.
// It listens after the hook does, so the hook sees the press with focus still
// on a middle control and does not handle it itself.
function renderDropping() {
  const result = renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
      <button type="button">three</button>
    </Popup>,
  )
  const drop = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    ;(document.activeElement as HTMLElement).blur()
  }
  document.addEventListener('keydown', drop)
  onTestFinished(() => document.removeEventListener('keydown', drop))
  return result
}

test('Tab that drops focus on the page body comes back to the first control', async () => {
  renderDropping()
  button('two').focus()
  await userEvent.tab()
  await waitFor(() => expect(button('one')).toHaveFocus())
})

test('Shift+Tab that drops focus on the page body comes back to the last control', async () => {
  renderDropping()
  button('two').focus()
  await userEvent.tab({ shift: true })
  await waitFor(() => expect(button('three')).toHaveFocus())
})

test('a pop-up closed before the deferred check runs leaves no check behind', () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { rerender } = renderDropping()
  button('two').focus()
  const before = vi.getTimerCount()
  // fireEvent returns at once, so the hook's timer is still pending here.
  fireEvent.keyDown(button('two'), { key: 'Tab' })
  expect(vi.getTimerCount()).toBe(before + 1)
  rerender(
    <>
      <button type="button">behind</button>
      <button type="button">after</button>
    </>,
  )
  expect(vi.getTimerCount()).toBe(before)
  vi.runAllTimers()
  expect(document.body).toHaveFocus()
})

test('Tab with focus on the page body is left to the browser', () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  button('two').focus()
  ;(document.activeElement as HTMLElement).blur()
  expect(document.body).toHaveFocus()
  expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(true)
  expect(fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true })).toBe(
    true,
  )
  expect(document.body).toHaveFocus()
})

test('Ctrl and Meta with Tab are not treated as Tab', () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  button('two').focus()
  for (const mod of ['ctrlKey', 'metaKey']) {
    expect(fireEvent.keyDown(button('two'), { key: 'Tab', [mod]: true })).toBe(
      true,
    )
  }
  expect(button('two')).toHaveFocus()
})

test('Alt+Tab wraps like Tab, Shift+Alt+Tab like Shift+Tab (Safari reaches buttons with Option)', () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
    </Popup>,
  )
  button('two').focus()
  expect(fireEvent.keyDown(button('two'), { key: 'Tab', altKey: true })).toBe(
    false,
  )
  expect(button('one')).toHaveFocus()
  expect(
    fireEvent.keyDown(button('one'), {
      key: 'Tab',
      altKey: true,
      shiftKey: true,
    }),
  ).toBe(false)
  expect(button('two')).toHaveFocus()
})

// Stands in for a browser that, on a Tab the hook leaves alone, moves focus to
// the "behind" button outside the pop-up.
function renderEscaping() {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
      <button type="button">three</button>
    </Popup>,
  )
  const stray = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    button('behind').focus()
  }
  document.addEventListener('keydown', stray)
  onTestFinished(() => document.removeEventListener('keydown', stray))
}

test('focus that a backward Tab sends outside comes back to the last control', () => {
  renderEscaping()
  button('two').focus()
  fireEvent.keyDown(button('two'), { key: 'Tab', shiftKey: true })
  expect(button('three')).toHaveFocus()
})

test('focus that a forward Tab sends outside comes back to the first control', () => {
  renderEscaping()
  button('two').focus()
  fireEvent.keyDown(button('two'), { key: 'Tab' })
  expect(button('one')).toHaveFocus()
})

test('a focusable non-control in the middle is left to the browser', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
      <div tabIndex={-1} data-testid="middle" />
      <button type="button">three</button>
      <button type="button">four</button>
    </Popup>,
  )
  const middle = screen.getByTestId('middle')
  middle.focus()
  expect(fireEvent.keyDown(middle, { key: 'Tab' })).toBe(true)
  expect(fireEvent.keyDown(middle, { key: 'Tab', shiftKey: true })).toBe(true)
  await userEvent.tab()
  expect(button('three')).toHaveFocus()
})

test('Shift+Tab from a focusable wrapper around the controls goes to the last control', async () => {
  renderWithPage(
    <Popup>
      <div tabIndex={-1} data-testid="wrapper">
        <button type="button">one</button>
        <button type="button">two</button>
      </div>
    </Popup>,
  )
  const wrapper = screen.getByTestId('wrapper')
  wrapper.focus()
  expect(fireEvent.keyDown(wrapper, { key: 'Tab' })).toBe(true)
  await userEvent.tab({ shift: true })
  expect(button('two')).toHaveFocus()
})

test('Tab from a focusable non-control after the last control goes to the first', async () => {
  renderWithPage(
    <Popup>
      <button type="button">one</button>
      <button type="button">two</button>
      <div tabIndex={-1} data-testid="tail" />
    </Popup>,
  )
  screen.getByTestId('tail').focus()
  await userEvent.tab()
  expect(button('one')).toHaveFocus()
})
