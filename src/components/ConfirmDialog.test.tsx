import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfirmDialog } from './ConfirmDialog'

test('Tab from the last button goes to the first, not to the page behind', async () => {
  render(
    <>
      <button type="button">behind</button>
      <ConfirmDialog
        title="Delete?"
        confirmLabel="Delete"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    </>,
  )
  screen.getByRole('button', { name: 'Delete' }).focus()
  await userEvent.tab()
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
})
