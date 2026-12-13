import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { Sheet, SheetTitle } from './Sheet'

test('it is a dialog labelled by its title', () => {
  render(
    <Sheet title="Test sheet" onClose={() => {}}>
      body
    </Sheet>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Test sheet' })
  expect(
    within(dialog).getByRole('heading', { level: 2, name: 'Test sheet' }),
  ).toBeInTheDocument()
  expect(within(dialog).getByText('body')).toBeInTheDocument()
})

test('focus starts on the title by default', () => {
  render(
    <Sheet title="Test sheet" onClose={() => {}}>
      body
    </Sheet>,
  )
  expect(screen.getByRole('heading', { name: 'Test sheet' })).toHaveFocus()
})

test("with 'panel', focus starts on the sheet itself and the title is not focusable", () => {
  render(
    <Sheet title="Test sheet" onClose={() => {}} initialFocus="panel">
      body
    </Sheet>,
  )
  expect(screen.getByRole('dialog')).toHaveFocus()
  expect(
    screen.getByRole('heading', { name: 'Test sheet' }),
  ).not.toHaveAttribute('tabindex')
})

function WithField() {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <Sheet title="Test sheet" onClose={() => {}} initialFocus={ref}>
      <input ref={ref} aria-label="Name" />
    </Sheet>
  )
}

test('with a control, focus starts there and the title is not focusable', () => {
  render(<WithField />)
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
  expect(
    screen.getByRole('heading', { name: 'Test sheet' }),
  ).not.toHaveAttribute('tabindex')
})

test('Escape calls onClose', async () => {
  const onClose = vi.fn()
  render(
    <Sheet title="Test sheet" onClose={onClose}>
      body
    </Sheet>,
  )
  await userEvent.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('Escape calls the latest onClose', async () => {
  const first = vi.fn()
  const second = vi.fn()
  const { rerender } = render(
    <Sheet title="Test sheet" onClose={first}>
      body
    </Sheet>,
  )
  rerender(
    <Sheet title="Test sheet" onClose={second}>
      body
    </Sheet>,
  )
  await userEvent.keyboard('{Escape}')
  expect(second).toHaveBeenCalledTimes(1)
  expect(first).not.toHaveBeenCalled()
})

test('with two sheets open, Escape closes only the top one', async () => {
  const outer = vi.fn()
  const inner = vi.fn()
  const { rerender } = render(
    <Sheet title="Test sheet outer" onClose={outer}>
      body
    </Sheet>,
  )
  rerender(
    <Sheet
      title="Test sheet outer"
      onClose={outer}
      after={
        <Sheet title="Test sheet inner" level="over" onClose={inner}>
          inner
        </Sheet>
      }
    >
      body
    </Sheet>,
  )
  await userEvent.keyboard('{Escape}')
  expect(inner).toHaveBeenCalledTimes(1)
  expect(outer).not.toHaveBeenCalled()
})

test('focus returns to the opener on close', () => {
  const { rerender } = render(<button type="button">Open</button>)
  const opener = screen.getByRole('button', { name: 'Open' })
  opener.focus()
  rerender(
    <>
      <button type="button">Open</button>
      <Sheet title="Test sheet" onClose={() => {}}>
        body
      </Sheet>
    </>,
  )
  expect(opener).not.toHaveFocus()
  rerender(<button type="button">Open</button>)
  expect(opener).toHaveFocus()
})

test('with dismissOnBackdrop, a backdrop tap calls onClose', async () => {
  const onClose = vi.fn()
  const { container } = render(
    <Sheet title="Test sheet" onClose={onClose} dismissOnBackdrop>
      body
    </Sheet>,
  )
  const backdrop = container.querySelector('button[aria-hidden="true"]')
  expect(backdrop).not.toBeNull()
  await userEvent.click(backdrop as Element)
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('without dismissOnBackdrop, there is no backdrop button and a tap outside does nothing', async () => {
  const onClose = vi.fn()
  const { container } = render(
    <Sheet title="Test sheet" onClose={onClose}>
      body
    </Sheet>,
  )
  expect(container.querySelector('button[aria-hidden="true"]')).toBeNull()
  await userEvent.click(screen.getByRole('dialog').parentElement as Element)
  expect(onClose).not.toHaveBeenCalled()
})

test('a custom header still labels the dialog and takes focus', () => {
  render(
    <Sheet
      title="Test sheet"
      onClose={() => {}}
      header={(t) => (
        <div>
          <SheetTitle {...t} />
          <p>sub-line</p>
        </div>
      )}
    >
      body
    </Sheet>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Test sheet' })
  expect(within(dialog).getByText('sub-line')).toBeInTheDocument()
  expect(screen.getAllByRole('heading', { name: 'Test sheet' })).toHaveLength(1)
  expect(screen.getByRole('heading', { name: 'Test sheet' })).toHaveFocus()
})

test('after renders outside the dialog', () => {
  render(
    <Sheet title="Test sheet" onClose={() => {}} after={<p>toast</p>}>
      body
    </Sheet>,
  )
  expect(screen.getByText('toast')).toBeInTheDocument()
  expect(within(screen.getByRole('dialog')).queryByText('toast')).toBeNull()
})

test('the panel keeps scrolling inside itself', () => {
  render(
    <Sheet title="Test sheet" onClose={() => {}}>
      body
    </Sheet>,
  )
  expect(screen.getByRole('dialog')).toHaveClass('overscroll-contain')
})

test('Tab loops through the panel and what the sheet renders after it', async () => {
  render(
    <>
      <button type="button">behind</button>
      <Sheet
        title="Test sheet"
        onClose={() => {}}
        after={<button type="button">Undo</button>}
      >
        <button type="button">first</button>
        <button type="button">last</button>
      </Sheet>
    </>,
  )
  screen.getByRole('button', { name: 'last' }).focus()
  await userEvent.tab()
  expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus()
  await userEvent.tab()
  expect(screen.getByRole('button', { name: 'first' })).toHaveFocus()
})
