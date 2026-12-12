import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { comboId } from '../db/combos'
import { db } from '../db/db'
import type { Combo, Glaze } from '../db/types'
import type { ProcessedImage } from '../photos/process'
import { processImage } from '../photos/process'
import { storePhoto } from '../photos/store'
import { makeSwatch } from '../photos/swatchImage'
import { resetAppDb, stubObjectUrls } from '../test/appDb'
import { processedPhoto } from '../test/photos'
import { seedFiredPiece, seedGlaze } from '../test/seed'
import { ComboSheet } from './ComboSheet'

vi.mock('../photos/process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../photos/process')>()),
  processImage: vi.fn(),
}))
vi.mock('../photos/swatchImage', () => ({ makeSwatch: vi.fn() }))
vi.mock('../components/PhotoImg', () => ({
  PhotoImg: ({ photoId, alt }: { photoId?: string; alt?: string }) => (
    <img data-photo-id={photoId} alt={alt} />
  ),
}))

const photo = (tag: string): ProcessedImage =>
  processedPhoto(tag, {
    width: 4000,
    height: 3000,
    takenAt: new Date().toISOString(),
  })

beforeEach(async () => {
  await resetAppDb()
  stubObjectUrls(() => 'blob:preview')
  vi.mocked(processImage).mockResolvedValue(photo('new'))
  vi.mocked(makeSwatch).mockResolvedValue({ ...photo('crop'), color: '#abc' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** Celadon over Tenmoku, with a swatch photo. */
async function celadonOverTenmoku() {
  const tenmoku = await seedGlaze('Tenmoku')
  const celadon = await seedGlaze('Celadon')
  const old = await storePhoto(photo('old'))
  await db.photos.update(old, { swatch: 1 })
  const combo: Combo = {
    id: comboId([celadon.id, tenmoku.id]),
    layers: [celadon.id, tenmoku.id],
    swatchPhotoId: old,
  }
  await db.combos.add(combo)
  return { tenmoku, celadon, old, combo }
}

/** A fired piece wearing these glazes, top first, with a photo on this device. */
const firedPiece = (layers: string[], tag: string) =>
  seedFiredPiece(layers, photo(tag))

function setup(combo: Combo, layers: Glaze[]) {
  const onClose = vi.fn()
  render(
    <ComboSheet
      view={{
        combo,
        layers,
        name: layers.map((g) => g.name).join(' over '),
        label: { top: layers[0].name },
        pieces: [],
      }}
      onClose={onClose}
    />,
  )
  return { onClose }
}

test('replace photo keeps the layers', async () => {
  const { tenmoku, celadon, old, combo } = await celadonOverTenmoku()
  const { onClose } = setup(combo, [celadon, tenmoku])
  const sheet = screen.getByRole('dialog', { name: 'Edit combo' })
  expect(within(sheet).getByText('Celadon over Tenmoku')).toBeVisible()
  await userEvent.click(
    within(sheet).getByRole('button', { name: 'Add photo' }),
  )
  fireEvent.change(screen.getByTestId('library-input'), {
    target: { files: [new File(['x'], 'new.jpg', { type: 'image/jpeg' })] },
  })
  const crop = await screen.findByRole('dialog', { name: 'Crop swatch' })
  expect(within(crop).getByRole('button', { name: 'Cancel' })).toBeVisible()
  await userEvent.click(
    within(crop).getByRole('button', { name: 'Use swatch' }),
  )
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  const saved = await db.combos.get(combo.id)
  expect(saved?.layers).toEqual([celadon.id, tenmoku.id])
  expect(saved?.swatchPhotoId).toBeTruthy()
  expect(saved?.swatchPhotoId).not.toBe(old)
  expect((await db.photos.get(old))?.deletedAt).toBeTruthy()
  expect(await db.combos.count()).toBe(1)
})

test('delete asks, then removes the combo', async () => {
  const { tenmoku, celadon, old, combo } = await celadonOverTenmoku()
  const { onClose } = setup(combo, [celadon, tenmoku])
  await userEvent.click(screen.getByRole('button', { name: 'Delete combo' }))
  const ask = screen.getByRole('dialog', {
    name: 'Delete Celadon over Tenmoku?',
  })
  expect(
    within(ask).getByText('Its photo goes too. Pieces keep their glazes.'),
  ).toBeVisible()
  await userEvent.click(within(ask).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect((await db.combos.get(combo.id))?.deletedAt).toBeTruthy()
  expect((await db.photos.get(old))?.deletedAt).toBeTruthy()
})

test('From a piece offers only pieces with this exact stack', async () => {
  const { tenmoku, celadon, combo } = await celadonOverTenmoku()
  const oatmeal = await seedGlaze('Oatmeal')
  const match = await firedPiece([celadon.id, tenmoku.id], 'match')
  await firedPiece([tenmoku.id, celadon.id], 'flipped')
  await firedPiece([celadon.id, tenmoku.id, oatmeal.id], 'three')
  setup(combo, [celadon, tenmoku])
  await userEvent.click(
    await screen.findByRole('button', { name: 'From a piece' }),
  )
  const grid = await screen.findByRole('dialog', {
    name: 'Pieces in Celadon over Tenmoku',
  })
  const tiles = within(grid).getAllByRole('button', { name: /^Photo / })
  expect(tiles).toHaveLength(1)
  expect(within(tiles[0]).getByRole('img', { hidden: true })).toHaveAttribute(
    'data-photo-id',
    match,
  )
})

test('Escape closes only the dialog on top, and not the sheet while it saves', async () => {
  const { tenmoku, celadon, combo } = await celadonOverTenmoku()
  const { onClose } = setup(combo, [celadon, tenmoku])
  await userEvent.click(screen.getByRole('button', { name: 'Delete combo' }))
  screen.getByRole('dialog', { name: 'Delete Celadon over Tenmoku?' })
  await userEvent.keyboard('{Escape}')
  expect(
    screen.queryByRole('dialog', { name: 'Delete Celadon over Tenmoku?' }),
  ).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Edit combo' })).toBeVisible()
  expect(onClose).not.toHaveBeenCalled()

  // Hold the save once the crop hands back its image.
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(db, 'transaction').mockImplementationOnce(
    () => held as ReturnType<typeof db.transaction>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Add photo' }))
  fireEvent.change(screen.getByTestId('library-input'), {
    target: { files: [new File(['x'], 'new.jpg', { type: 'image/jpeg' })] },
  })
  const crop = await screen.findByRole('dialog', { name: 'Crop swatch' })
  await userEvent.click(
    within(crop).getByRole('button', { name: 'Use swatch' }),
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Crop swatch' })).toBeNull(),
  )
  await userEvent.keyboard('{Escape}')
  expect(onClose).not.toHaveBeenCalled()
  release()
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})
