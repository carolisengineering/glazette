import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { photoFile } from './photos'

/** Picks a file in the capture screen's photo input. */
export async function choosePhoto(file: File = photoFile()): Promise<void> {
  const input = await screen.findByTestId('capture-input')
  await userEvent.upload(input, file)
}

/** Picks a file in the capture screen, then confirms it with Use photo. */
export async function uploadAndUsePhoto(file?: File): Promise<void> {
  await choosePhoto(file)
  await userEvent.click(
    await screen.findByRole('button', { name: 'Use photo' }),
  )
}

/** The stage button whose name starts with the given stage name. */
export const stageButton = (name: string): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${name}`) })
