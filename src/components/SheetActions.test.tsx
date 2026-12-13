import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SheetActions } from './SheetActions'

test('Cancel and Save call their handlers', async () => {
  const onCancel = vi.fn()
  const onSave = vi.fn()
  render(<SheetActions onCancel={onCancel} onSave={onSave} />)
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(onCancel).toHaveBeenCalledTimes(1)
  expect(onSave).toHaveBeenCalledTimes(1)
})

test('busy disables both buttons', () => {
  render(<SheetActions onCancel={() => {}} onSave={() => {}} busy />)
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('saveDisabled disables only Save', () => {
  render(<SheetActions onCancel={() => {}} onSave={() => {}} saveDisabled />)
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('the labels can be changed', () => {
  render(
    <SheetActions
      onCancel={() => {}}
      onSave={() => {}}
      cancelLabel="Back"
      saveLabel="Done"
    />,
  )
  expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()
})
